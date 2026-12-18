import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { hashPassword, password } from '../auth/auth.js';
import { crudController } from '../common/crud.js';
import { auth, db, must, page, PrismaService } from '../common/db.js';
import { covers, PERMISSIONS, type Grant } from '../common/domain.js';
import { id, paging, Perm, Public, Authenticated, text } from '../common/http.js';

async function tenantWithPlan() {
  return db().tenants.findFirstOrThrow({ where: { id: auth().tenantId }, include: { plans: true } });
}

async function assertLimit(model: 'branches' | 'users') {
  await db().$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${auth().tenantId}:limit:${model}`}, 0))`;
  const { plans } = await tenantWithPlan();
  const max = model === 'branches' ? plans.max_branches : plans.max_users;
  const count = await (db() as any)[model].count({ where: { deleted_at: null } });
  if (count >= max) throw new ConflictException(`The ${plans.name} plan allows at most ${max} ${model}`);
}

const BranchesController = crudController({
  path: 'branches',
  model: 'branches',
  permission: 'branches',
  shape: {
    code: text,
    name: text,
    address: text.nullish(),
    phone: text.nullish(),
    health_license: text.nullish(),
    is_active: z.boolean().optional(),
  },
  search: ['name', 'code'],
  beforeCreate: () => assertLimit('branches'),
  beforeDelete: async (branch) => {
    const stock = await db().stock.count({ where: { branch_id: branch.id, quantity: { gt: 0 } } });
    if (stock) throw new ConflictException('The branch still has stock');
  },
});

const CashRegistersController = crudController({
  path: 'cash-registers',
  model: 'cash_registers',
  permission: 'branches',
  branchScoped: true,
  shape: { branch_id: id, name: text, is_active: z.boolean().optional() },
  filters: ['branch_id'],
  include: { branches: { select: { name: true } } },
  refs: { branch_id: 'branches' },
});

const tenantSchema = z
  .strictObject({ name: text, legal_name: text.nullable(), tax_id: text.nullable(), timezone: text })
  .partial();

@Controller()
class TenantController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('plans')
  plans() {
    return this.prisma.plans.findMany({ where: { deleted_at: null }, orderBy: { monthly_price: 'asc' } });
  }

  @Authenticated()
  @Get('tenant')
  get() {
    return tenantWithPlan();
  }

  @Perm('tenant:write')
  @Patch('tenant')
  update(@Body({ schema: tenantSchema }) data: z.infer<typeof tenantSchema>) {
    return db().tenants.update({ where: { id: auth().tenantId }, data });
  }
}

function assertCovers(target: Grant) {
  if (!covers(auth().grants, target)) {
    throw new ForbiddenException('You cannot manage permissions you do not have');
  }
}

async function assertAdminRemains() {
  const admins = await db().user_roles.findMany({
    where: { deleted_at: null, branch_id: null, users: { is_active: true, deleted_at: null }, roles: { deleted_at: null } },
    include: { roles: true },
  });
  if (!admins.some((a) => (a.roles.permissions as string[]).includes('*'))) {
    throw new ConflictException('At least one active administrator must remain');
  }
}

const roleSchema = z.strictObject({ name: text, permissions: z.array(z.enum([...PERMISSIONS, '*'])).min(1) });
const roleUpdateSchema = roleSchema.partial();

@Controller('roles')
class RolesController {
  @Perm('users:read')
  @Get()
  list(@Query({ schema: z.object(paging) }) query: any) {
    return page('roles', { deleted_at: null }, query);
  }

  @Perm('users:read')
  @Get('permissions')
  permissions() {
    return PERMISSIONS;
  }

  @Perm('users:read')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) roleId: string) {
    return must('roles', roleId);
  }

  @Perm('users:write')
  @Post()
  create(@Body({ schema: roleSchema }) data: z.infer<typeof roleSchema>) {
    assertCovers({ branchId: null, permissions: data.permissions });
    return db().roles.create({ data: { ...data, tenant_id: auth().tenantId } });
  }

  @Perm('users:write')
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) roleId: string, @Body({ schema: roleUpdateSchema }) data: z.infer<typeof roleUpdateSchema>) {
    const role = await must('roles', roleId);
    assertCovers({ branchId: null, permissions: [...role.permissions, ...(data.permissions ?? [])] });
    const updated = await db().roles.update({ where: { id: roleId }, data });
    await assertAdminRemains();
    return updated;
  }

  @Perm('users:write')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) roleId: string) {
    const role = await must('roles', roleId);
    assertCovers({ branchId: null, permissions: role.permissions });
    if (await db().user_roles.count({ where: { role_id: roleId, deleted_at: null } })) {
      throw new ConflictException('The role is assigned to users');
    }
    await db().roles.update({ where: { id: roleId }, data: { deleted_at: new Date() } });
  }
}

const assignment = z.strictObject({ role_id: id, branch_id: id.nullish() });
const userSchema = z.strictObject({
  email: z.email().max(200),
  password,
  full_name: text,
  professional_license: text.nullish(),
  roles: z.array(assignment).min(1),
});
const userUpdateSchema = z
  .strictObject({ full_name: text, professional_license: text.nullable(), is_active: z.boolean(), password })
  .partial();
const rolesSchema = z.strictObject({ roles: z.array(assignment).min(1) });

const userSelect = {
  id: true,
  email: true,
  full_name: true,
  professional_license: true,
  is_active: true,
  last_login_at: true,
  created_at: true,
  user_roles: {
    where: { deleted_at: null },
    select: { role_id: true, branch_id: true, roles: { select: { name: true } }, branches: { select: { name: true } } },
  },
};

async function assignRoles(userId: string, roles: z.infer<typeof assignment>[]) {
  for (const { role_id, branch_id } of roles) {
    const role = await must('roles', role_id, true);
    if (branch_id) await must('branches', branch_id, true);
    assertCovers({ branchId: branch_id ?? null, permissions: role.permissions });
    await db().user_roles.create({
      data: { tenant_id: auth().tenantId, user_id: userId, role_id, branch_id: branch_id ?? null },
    });
  }
}

async function loadManageableUser(userId: string) {
  await must('users', userId);
  const roles = await db().user_roles.findMany({ where: { user_id: userId, deleted_at: null }, include: { roles: true } });
  for (const r of roles) assertCovers({ branchId: r.branch_id, permissions: r.roles.permissions as string[] });
}

const getUser = (userId: string) => db().users.findFirst({ where: { id: userId, deleted_at: null }, select: userSelect });

const revokeSessions = (userId: string) =>
  db().refresh_tokens.updateMany({ where: { user_id: userId, revoked_at: null }, data: { revoked_at: new Date() } });

@Controller('users')
class UsersController {
  @Perm('users:read')
  @Get()
  list(@Query({ schema: z.object(paging) }) query: any) {
    return page('users', { deleted_at: null }, query, { select: userSelect });
  }

  @Perm('users:read')
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) userId: string) {
    await must('users', userId);
    return getUser(userId);
  }

  @Perm('users:write')
  @Post()
  async create(@Body({ schema: userSchema }) body: z.infer<typeof userSchema>) {
    await assertLimit('users');
    const { roles, password: plain, ...data } = body;
    const user = await db().users.create({
      data: { ...data, tenant_id: auth().tenantId, password_hash: await hashPassword(plain) },
    });
    await assignRoles(user.id, roles);
    return getUser(user.id);
  }

  @Perm('users:write')
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) userId: string, @Body({ schema: userUpdateSchema }) body: z.infer<typeof userUpdateSchema>) {
    await loadManageableUser(userId);
    const { password: plain, ...data } = body;
    await db().users.update({
      where: { id: userId },
      data: { ...data, ...(plain && { password_hash: await hashPassword(plain) }) },
    });
    if (plain || data.is_active === false) await revokeSessions(userId);
    await assertAdminRemains();
    return getUser(userId);
  }

  @Perm('users:write')
  @Put(':id/roles')
  async setRoles(@Param('id', ParseUUIDPipe) userId: string, @Body({ schema: rolesSchema }) body: z.infer<typeof rolesSchema>) {
    await loadManageableUser(userId);
    await db().user_roles.updateMany({ where: { user_id: userId, deleted_at: null }, data: { deleted_at: new Date() } });
    await assignRoles(userId, body.roles);
    await assertAdminRemains();
    return getUser(userId);
  }

  @Perm('users:write')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) userId: string) {
    await loadManageableUser(userId);
    await db().users.update({ where: { id: userId }, data: { deleted_at: new Date(), is_active: false } });
    await revokeSessions(userId);
    await assertAdminRemains();
  }
}

const auditQuery = z.object({ ...paging, entity: text.optional(), entity_id: id.optional(), user_id: id.optional() });

@Controller('audit-logs')
class AuditController {
  @Perm('audit:read')
  @Get()
  list(@Query({ schema: auditQuery }) query: z.infer<typeof auditQuery>) {
    const { limit, cursor, ...where } = query;
    return page('audit_logs', where, { limit, cursor }, { include: { users: { select: { full_name: true } } } });
  }
}

@Module({
  controllers: [BranchesController, CashRegistersController, TenantController, RolesController, UsersController, AuditController],
})
export class AdminModule {}
