import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Module,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';
import { ThrottlerGuard } from '@nestjs/throttler';
import { z } from 'zod';
import { auth, db, must, PrismaService, type Tx } from '../common/db.js';
import { Authenticated, id, Public, text } from '../common/http.js';

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}

const DUMMY_HASH = `${Buffer.alloc(16).toString('base64')}:${Buffer.alloc(64).toString('base64')}`;

export async function verifyPassword(password: string, stored = DUMMY_HASH) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'base64')), Buffer.from(hash, 'base64'));
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export const password = z.string().min(10).max(128);
const email = z.email().max(200);

const registerSchema = z.strictObject({
  tenant_name: text,
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{2,40}$/),
  country_code: z.string().regex(/^[A-Z]{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  timezone: z.string().refine((tz) => Intl.supportedValuesOf('timeZone').includes(tz) || tz === 'UTC', 'Invalid time zone'),
  full_name: text,
  email,
  password,
});
const loginSchema = z.strictObject({ tenant: text, email, password: z.string().max(128) });
const changeSchema = z.strictObject({ current_password: z.string().max(128), new_password: password });

const ROLE_TEMPLATES = {
  Administrator: ['*'],
  Pharmacist: [
    'branches:read', 'catalog:read', 'catalog:write', 'inventory:read', 'inventory:write', 'purchases:read', 'purchases:write',
    'customers:read', 'customers:write', 'prescriptions:read', 'prescriptions:write',
    'sales:read', 'sales:write', 'cash:read', 'cash:write',
  ],
  Client: ['branches:read', 'catalog:read', 'orders:read', 'orders:write'],
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  private async session(tx: Tx, tenantId: string, userId: string) {
    const refresh = `${tenantId}.${randomBytes(32).toString('base64url')}`;
    await tx.refresh_tokens.create({
      data: {
        tenant_id: tenantId,
        user_id: userId,
        token_hash: sha256(refresh),
        expires_at: new Date(Date.now() + 30 * 24 * 3600_000),
      },
    });
    return {
      access_token: await this.jwt.signAsync({ sub: userId, tid: tenantId }),
      refresh_token: refresh,
    };
  }

  async register(input: z.infer<typeof registerSchema>) {
    const plan = await this.prisma.plans.findFirstOrThrow({ where: { name: 'basic' } });
    if (await this.prisma.tenants.findFirst({ where: { slug: input.slug, deleted_at: null } })) {
      throw new ConflictException('That identifier is already taken');
    }
    const passwordHash = await hashPassword(input.password);
    const tenantId = randomUUID();

    return this.prisma.tenantTx(tenantId, async (tx) => {
      await tx.tenants.create({
        data: {
          id: tenantId,
          plan_id: plan.id,
          name: input.tenant_name,
          slug: input.slug,
          country_code: input.country_code,
          currency: input.currency,
          timezone: input.timezone,
        },
      });
      const tenant_id = tenantId;
      const branch = await tx.branches.create({ data: { tenant_id, code: 'MAIN', name: 'Main' } });
      await tx.cash_registers.create({ data: { tenant_id, branch_id: branch.id, name: 'Register 1' } });
      const user = await tx.users.create({
        data: { tenant_id, email: input.email, full_name: input.full_name, password_hash: passwordHash },
      });
      for (const [name, permissions] of Object.entries(ROLE_TEMPLATES)) {
        const role = await tx.roles.create({ data: { tenant_id, name, permissions } });
        if (name === 'Administrator') {
          await tx.user_roles.create({ data: { tenant_id, user_id: user.id, role_id: role.id } });
        }
      }
      return { tenant_id, branch_id: branch.id, user_id: user.id, ...(await this.session(tx, tenant_id, user.id)) };
    });
  }

  async login(input: z.infer<typeof loginSchema>) {
    const tenant = await this.prisma.tenants.findFirst({ where: { slug: input.tenant, deleted_at: null } });
    const user =
      tenant &&
      (await this.prisma.tenantTx(tenant.id, (tx) =>
        tx.users.findFirst({ where: { email: input.email, is_active: true, deleted_at: null } }),
      ));
    const valid = await verifyPassword(input.password, user?.password_hash);
    if (!tenant || !user || !valid || !['trial', 'active'].includes(tenant.status)) {
      throw new UnauthorizedException('Invalid credentials');
    }
    return this.prisma.tenantTx(tenant.id, async (tx) => {
      await tx.users.update({ where: { id: user.id }, data: { last_login_at: new Date() } });
      return this.session(tx, tenant.id, user.id);
    });
  }

  async refresh(token: string) {
    const tenantId = token.split('.')[0];
    if (!id.safeParse(tenantId).success) throw new UnauthorizedException();

    const session = await this.prisma.tenantTx(tenantId, async (tx) => {
      const found = await tx.refresh_tokens.findFirst({
        where: { token_hash: sha256(token) },
        include: { users: true },
      });
      if (!found || found.expires_at < new Date()) return null;
      const spent = await tx.refresh_tokens.updateMany({
        where: { id: found.id, revoked_at: null },
        data: { revoked_at: new Date() },
      });
      if (!spent.count) {
        await tx.refresh_tokens.updateMany({
          where: { user_id: found.user_id, revoked_at: null },
          data: { revoked_at: new Date() },
        });
        return null;
      }
      if (!found.users.is_active || found.users.deleted_at) return null;
      return this.session(tx, tenantId, found.user_id);
    });
    if (!session) throw new UnauthorizedException('Invalid session');
    return session;
  }

  async logout(token: string) {
    await db().refresh_tokens.updateMany({
      where: { token_hash: sha256(token), user_id: auth().userId },
      data: { revoked_at: new Date() },
    });
  }

  async me() {
    const user = await db().users.findFirstOrThrow({
      where: { id: auth().userId },
      select: {
        id: true,
        email: true,
        full_name: true,
        tenants: { select: { id: true, name: true, slug: true, currency: true, timezone: true, country_code: true } },
        user_roles: {
          where: { deleted_at: null, roles: { deleted_at: null } },
          select: { branch_id: true, roles: { select: { id: true, name: true, permissions: true } } },
        },
      },
    });
    const global = user.user_roles.some((r) => r.branch_id === null);
    const branches = await db().branches.findMany({
      where: {
        deleted_at: null,
        is_active: true,
        ...(!global && { id: { in: user.user_roles.map((r) => r.branch_id as string) } }),
      },
      select: { id: true, code: true, name: true },
      orderBy: { created_at: 'asc' },
    });
    const { tenants: tenant, ...profile } = user;
    return { ...profile, tenant, branches };
  }

  async changePassword(input: z.infer<typeof changeSchema>) {
    const user = await must('users', auth().userId);
    if (!(await verifyPassword(input.current_password, user.password_hash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    await db().users.update({ where: { id: user.id }, data: { password_hash: await hashPassword(input.new_password) } });
    await db().refresh_tokens.updateMany({ where: { user_id: user.id, revoked_at: null }, data: { revoked_at: new Date() } });
  }
}

const COOKIE = 'refresh_token';
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
});

function readCookie(req: Request) {
  const entry = req.headers.cookie?.split(';').find((c) => c.trim().startsWith(`${COOKIE}=`));
  return entry ? decodeURIComponent(entry.trim().slice(COOKIE.length + 1)) : '';
}

/** Moves the refresh token out of the body and into an httpOnly cookie. */
function setSession<T extends { refresh_token: string }>(res: Response, session: T) {
  const { refresh_token, ...body } = session;
  res.cookie(COOKIE, refresh_token, { ...cookieOptions(), maxAge: 30 * 24 * 3600_000 });
  return body;
}

@Controller('auth')
class AuthController {
  constructor(private readonly service: AuthService) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('register')
  async register(@Body({ schema: registerSchema }) body: z.infer<typeof registerSchema>, @Res({ passthrough: true }) res: Response) {
    return setSession(res, await this.service.register(body));
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('login')
  @HttpCode(200)
  async login(@Body({ schema: loginSchema }) body: z.infer<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    return setSession(res, await this.service.login(body));
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return setSession(res, await this.service.refresh(readCookie(req)));
  }

  @Authenticated()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.service.logout(readCookie(req));
    res.clearCookie(COOKIE, cookieOptions());
  }

  @Authenticated()
  @Get('me')
  me() {
    return this.service.me();
  }

  @Authenticated()
  @Post('change-password')
  @HttpCode(204)
  async changePassword(@Body({ schema: changeSchema }) body: z.infer<typeof changeSchema>) {
    await this.service.changePassword(body);
  }
}

@Module({ controllers: [AuthController], providers: [AuthService] })
export class AuthModule {}
