import {
  ArgumentsHost,
  CallHandler,
  CanActivate,
  Catch,
  ConflictException,
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  NestInterceptor,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { BaseExceptionFilter, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { z } from 'zod';
import { Auth, db, PrismaService } from './db.js';
import { allows, Decimal } from './domain.js';

interface Access {
  permission?: string;
  anyBranch?: boolean;
}
export const Public = () => SetMetadata('public', true);
export const Authenticated = () => SetMetadata('access', {} satisfies Access);
export const Perm = (permission: string, options: { anyBranch?: boolean } = {}) =>
  SetMetadata('access', { permission, ...options } satisfies Access);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>('public', targets)) return true;

    const request = context.switchToHttp().getRequest();
    const [scheme, token] = String(request.headers.authorization ?? '').split(' ');
    let payload: { sub: string; tid: string };
    try {
      if (scheme !== 'Bearer') throw new Error('missing token');
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const user = await this.prisma.tenantTx(payload.tid, (tx) =>
      tx.users.findFirst({
        where: { id: payload.sub, is_active: true, deleted_at: null },
        include: {
          tenants: { select: { status: true } },
          user_roles: { where: { deleted_at: null, roles: { deleted_at: null } }, include: { roles: true } },
        },
      }),
    );
    if (!user || !['trial', 'active'].includes(user.tenants.status)) {
      throw new UnauthorizedException('Inactive user or account');
    }

    const authContext: Auth = {
      userId: user.id,
      tenantId: user.tenant_id,
      grants: user.user_roles.map((r) => ({
        branchId: r.branch_id,
        permissions: r.roles.permissions as string[],
      })),
    };
    request.auth = authContext;

    const access = this.reflector.getAllAndOverride<Access>('access', targets);
    if (!access) throw new ForbiddenException('Route has no access policy');
    if (access.permission) {
      authContext.permission = access.permission;
      const ok = authContext.grants.some(
        (g) => (access.anyBranch || g.branchId === null) && allows(g.permissions, access.permission!),
      );
      if (!ok) throw new ForbiddenException(`Missing permission ${access.permission}`);
    }
    return true;
  }
}

const SECRET_KEY = /password|token/i;

@Injectable()
export class TenantInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();
    const authContext: Auth | undefined = request.auth;
    if (!authContext) return next.handle();

    return from(
      this.prisma.runAs(authContext, async () => {
        const result: any = await lastValueFrom(next.handle());
        const path: string = request.route?.path ?? request.path;
        const entity = path.split('/').filter(Boolean)[0];
        if (request.method !== 'GET' || entity === 'prescriptions') {
          const body = request.body && Object.keys(request.body).length ? request.body : undefined;
          await db().audit_logs.create({
            data: {
              tenant_id: authContext.tenantId,
              user_id: authContext.userId,
              action: `${request.method} ${path}`,
              entity,
              entity_id: request.params?.id ?? result?.id ?? null,
              changes: body && JSON.parse(JSON.stringify(body, (k, v) => (SECRET_KEY.test(k) ? '***' : v))),
              ip: request.ip,
            },
          });
        }
        return result;
      }),
    );
  }
}

@Catch()
export class ErrorFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    super.catch(exception instanceof HttpException ? exception : (translate(exception) ?? exception), host);
  }
}

function translate(error: any): HttpException | undefined {
  const code: string = error?.code ?? '';
  const detail = `${code} ${error?.message ?? ''} ${JSON.stringify(error?.meta ?? {})} ${error?.cause?.originalCode ?? ''}`;
  if (code === 'P2002' || detail.includes('23505')) return new ConflictException('The record already exists');
  if (code === 'P2025') return new NotFoundException('Not found');
  if (code === 'P2003' || detail.includes('23503')) return new BadRequestException('Invalid reference');
  if (code === 'P2020' || detail.includes('22003')) return new BadRequestException('Number out of range');
  if (detail.includes('23514')) return new ConflictException('The operation violates a data constraint');
  if (code === 'P2034' || detail.includes('40P01')) {
    return new ConflictException('Concurrency conflict, please retry');
  }
  return undefined;
}

export const id = z.uuid();
export const text = z.string().trim().min(1).max(500);
export const date = z.iso.date().transform((v) => new Date(v));

const number = (decimals: number) =>
  z
    .union([z.number(), z.string().regex(/^-?\d{1,11}(\.\d+)?$/)])
    .transform((v) => new Decimal(v))
    .refine((v) => v.decimalPlaces() <= decimals && v.abs().lt(1e10), `At most ${decimals} decimals`);

export const money = number(4).refine((v) => v.gte(0), 'Cannot be negative');
export const amount = number(2).refine((v) => v.gte(0), 'Cannot be negative');
export const signedAmount = number(2).refine((v) => !v.isZero(), 'Cannot be zero');
export const quantity = number(3).refine((v) => v.gt(0), 'Must be greater than zero');
export const signedQuantity = number(3).refine((v) => !v.isZero(), 'Cannot be zero');

export const paging = {
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: id.optional(),
};
