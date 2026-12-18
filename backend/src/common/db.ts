import { AsyncLocalStorage } from 'node:async_hooks';
import {
  BadRequestException,
  ForbiddenException,
  Global,
  Injectable,
  InternalServerErrorException,
  Module,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { allows, type Grant } from './domain.js';

export type Tx = Prisma.TransactionClient;

export interface Auth {
  userId: string;
  tenantId: string;
  grants: Grant[];
  permission?: string;
}

const storage = new AsyncLocalStorage<{ tx: Tx; auth: Auth }>();

function store() {
  const current = storage.getStore();
  if (!current) throw new InternalServerErrorException('Missing tenant context');
  return current;
}

export const db = (): Tx => store().tx;
export const auth = (): Auth => store().auth;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  }

  tenantTx<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        return fn(tx);
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  }

  runAs<T>(context: Auth, fn: () => Promise<T>): Promise<T> {
    return this.tenantTx(context.tenantId, (tx) => storage.run({ tx, auth: context }, fn));
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}

export function allowedBranches(permission = auth().permission): string[] | undefined {
  const grants = auth().grants.filter((g) => !permission || allows(g.permissions, permission));
  if (grants.some((g) => g.branchId === null)) return undefined;
  return grants.map((g) => g.branchId as string);
}

export function assertBranch(branchId: string, permission = auth().permission) {
  const allowed = allowedBranches(permission);
  if (allowed && !allowed.includes(branchId)) throw new ForbiddenException('No permission for that branch');
}

export function branchWhere(requested?: string) {
  if (requested) {
    assertBranch(requested);
    return requested;
  }
  const allowed = allowedBranches();
  return allowed ? { in: allowed } : undefined;
}

export function hasPermission(permission: string, branchId?: string) {
  return auth().grants.some(
    (g) => (g.branchId === null || g.branchId === branchId) && allows(g.permissions, permission),
  );
}

export async function must<T = any>(model: string, id: string, asReference = false): Promise<T> {
  const softDelete = model !== 'stock_movements' && model !== 'audit_logs';
  const row = await (db() as any)[model].findFirst({
    where: { id, ...(softDelete && { deleted_at: null }) },
  });
  if (row) return row;
  if (asReference) throw new BadRequestException(`Invalid reference: ${model} ${id}`);
  throw new NotFoundException('Not found');
}

export async function page(
  model: string,
  where: object,
  query: { limit?: number; cursor?: string },
  extra: object = {},
) {
  const limit = query.limit ?? 50;
  const rows = await (db() as any)[model].findMany({
    where,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(query.cursor && { cursor: { id: query.cursor }, skip: 1 }),
    ...extra,
  });
  const data = rows.slice(0, limit);
  return { data, next_cursor: rows.length > limit ? (data.at(-1).id as string) : null };
}

export async function nextNumber(model: string, where: object, prefix: string, key: string) {
  await db().$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${auth().tenantId}:${key}`}, 0))`;
  const count: number = await (db() as any)[model].count({ where });
  return `${prefix}-${String(count + 1).padStart(6, '0')}`;
}
