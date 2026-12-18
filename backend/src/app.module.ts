import { Controller, Get, Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.js';
import { PrismaModule, PrismaService } from './common/db.js';
import { AuthGuard, ErrorFilter, Public, TenantInterceptor } from './common/http.js';
import { AdminModule } from './modules/admin.js';
import { CatalogModule } from './modules/catalog.js';
import { InsightsModule } from './modules/insights.js';
import { InventoryModule } from './modules/inventory.js';
import { PurchasingModule } from './modules/purchasing.js';
import { SalesModule } from './modules/sales.js';

@Controller('health')
class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }
}

function requireEnv(name: string, minLength = 1) {
  const value = process.env[name];
  if (!value || value.length < minLength) throw new Error(`Environment variable ${name} is missing or too short`);
  return value;
}

@Module({
  imports: [
    PrismaModule,
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: requireEnv('JWT_SECRET', 32),
        signOptions: { expiresIn: '15m', algorithm: 'HS256' },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
    ThrottlerModule.forRootAsync({
      useFactory: () => [{ ttl: 60_000, limit: Number(process.env.AUTH_RATE_LIMIT ?? 10) }],
    }),
    AuthModule,
    AdminModule,
    CatalogModule,
    InventoryModule,
    PurchasingModule,
    SalesModule,
    InsightsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: TenantInterceptor },
    { provide: APP_FILTER, useClass: ErrorFilter },
    { provide: APP_PIPE, useFactory: () => new StandardSchemaValidationPipe() },
  ],
})
export class AppModule {}
