import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  if (process.env.CORS_ORIGINS) app.enableCors({ origin: process.env.CORS_ORIGINS.split(',') });
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
