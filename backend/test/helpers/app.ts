import { randomUUID } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { COVERAGE_DIR } from './global-setup.js';

export async function createApp() {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = module.createNestApplication();

  const log = join(COVERAGE_DIR, `${randomUUID()}.log`);
  app.use((req: any, res: any, next: () => void) => {
    res.on('finish', () => {
      if (req.route && res.statusCode < 400) appendFileSync(log, `${req.method} ${req.route.path}\n`);
    });
    next();
  });
  await app.init();

  const router = (app.getHttpAdapter().getInstance() as any).router;
  const routes = router.stack
    .filter((layer: any) => layer.route)
    .flatMap((layer: any) => Object.keys(layer.route.methods).map((m) => `${m.toUpperCase()} ${layer.route.path}`));
  writeFileSync(join(COVERAGE_DIR, 'routes.json'), JSON.stringify([...new Set(routes)]));
  return app;
}

export function client(app: INestApplication, token?: string, cookie?: string) {
  const send = async (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string, status: number, body?: object) => {
    let req = request(app.getHttpServer())[method](url);
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    if (cookie) req = req.set('Cookie', cookie);
    const res = await (body ? req.send(body) : req);
    if (res.status !== status) {
      throw new Error(`${method.toUpperCase()} ${url}: expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res.body;
  };
  return {
    get: (url: string, status = 200) => send('get', url, status),
    post: (url: string, body?: object, status = 201) => send('post', url, status, body),
    patch: (url: string, body: object, status = 200) => send('patch', url, status, body),
    put: (url: string, body: object, status = 200) => send('put', url, status, body),
    delete: (url: string, status = 204) => send('delete', url, status),
  };
}

export const cookieOf = (res: request.Response) => String(res.headers['set-cookie']).split(';')[0];

export const PASSWORD = 'secure-pass-123';

export async function registerTenant(app: INestApplication) {
  const slug = `farmacia-${randomUUID().slice(0, 8)}`;
  const email = `admin@${slug}.test`;
  const res = await request(app.getHttpServer()).post('/auth/register').send({
    tenant_name: slug,
    slug,
    country_code: 'PE',
    currency: 'PEN',
    timezone: 'America/Lima',
    full_name: 'Admin',
    email,
    password: PASSWORD,
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  const account = res.body;
  const cookie = cookieOf(res);
  const api = client(app, account.access_token, cookie);
  const register = (await api.get('/cash-registers')).data[0];
  return { ...account, slug, email, api, cookie, registerId: register.id as string };
}

export type Tenant = Awaited<ReturnType<typeof registerTenant>>;

export async function createProduct(tenant: Tenant, overrides: object = {}) {
  const { api } = tenant;
  const tax = await api.post('/taxes', { name: `IGV ${randomUUID().slice(0, 6)}`, rate: '0.18' });
  const product = await api.post('/products', {
    sku: randomUUID().slice(0, 10),
    name: 'Paracetamol 500mg',
    base_unit: 'tablet',
    dispense_type: 'otc',
    tax_id: tax.id,
    ...overrides,
  });
  const unit = await api.post('/product-presentations', {
    product_id: product.id,
    name: 'Unit',
    units_per_presentation: 1,
    sale_price: '1.00',
  });
  const box = await api.post('/product-presentations', {
    product_id: product.id,
    name: 'Box x 10',
    units_per_presentation: 10,
    sale_price: '8.00',
  });
  return { product, unit, box, tax };
}

export const addStock = (tenant: Tenant, productId: string, quantity: number, lot: string, expiry: string, branch = tenant.branch_id) =>
  tenant.api.post('/stock/adjustments', {
    branch_id: branch,
    product_id: productId,
    quantity,
    type: 'adjustment',
    lot_number: lot,
    expiry_date: expiry,
    unit_cost: '0.50',
    reason: 'Opening stock',
  });

export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
