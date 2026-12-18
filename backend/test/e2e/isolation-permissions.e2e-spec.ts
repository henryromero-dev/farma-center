import type { INestApplication } from '@nestjs/common';
import { addStock, client, createApp, createProduct, inDays, PASSWORD, registerTenant, type Tenant } from '../helpers/app.js';

let app: INestApplication;
let a: Tenant;
let b: Tenant;
let productA: Awaited<ReturnType<typeof createProduct>>;

beforeAll(async () => {
  app = await createApp();
  [a, b] = [await registerTenant(app), await registerTenant(app)];
  productA = await createProduct(a);
});
afterAll(() => app.close());

describe('tenant isolation', () => {
  it("a tenant cannot see, change or reference another tenant's data", async () => {
    const id = productA.product.id;
    expect((await b.api.get('/products')).data).toHaveLength(0);
    await b.api.get(`/products/${id}`, 404);
    await b.api.patch(`/products/${id}`, { name: 'hack' }, 404);
    await b.api.delete(`/products/${id}`, 404);
    await b.api.post('/product-presentations', { product_id: id, name: 'x', units_per_presentation: 1, sale_price: 1 }, 400);
    await b.api.post('/sales', { branch_id: b.branch_id, draft: true, items: [{ presentation_id: productA.unit.id, quantity: 1 }] }, 400);
    await b.api.post('/sales', { branch_id: a.branch_id, draft: true, items: [{ presentation_id: productA.unit.id, quantity: 1 }] }, 400);
  });
});

describe('branch permissions', () => {
  it('a pharmacist only works in their branch and cannot administer', async () => {
    const south = (await a.api.post('/branches', { code: 'SOUTH', name: 'South' })).id;
    await addStock(a, productA.product.id, 10, 'N1', inDays(90));
    await addStock(a, productA.product.id, 10, 'N1', inDays(90), south);
    const role = (await a.api.get('/roles')).data.find((r: any) => r.name === 'Pharmacist');
    await a.api.post('/users', { email: 'pharmacist@a.test', password: PASSWORD, full_name: 'C', roles: [{ role_id: role.id, branch_id: a.branch_id }] });
    const session = await client(app).post('/auth/login', { tenant: a.slug, email: 'pharmacist@a.test', password: PASSWORD }, 200);
    const pharmacist = client(app, session.access_token);

    const items = [{ presentation_id: productA.unit.id, quantity: 1 }];
    await pharmacist.post('/sales', { branch_id: a.branch_id, draft: true, items });
    await pharmacist.post('/sales', { branch_id: south, draft: true, items }, 403);
    await pharmacist.post('/sales', { branch_id: a.branch_id, draft: true, items: [{ ...items[0], discount: '0.50' }] }, 403);
    expect((await pharmacist.get('/stock')).data).toHaveLength(1);
    await pharmacist.get(`/stock?branch_id=${south}`, 403);
    await pharmacist.get('/products');
    await pharmacist.post('/products', { sku: 'z', name: 'z', base_unit: 'u', dispense_type: 'otc' }, 403);
    await pharmacist.get('/users', 403);
    await pharmacist.get('/audit-logs', 403);
  });

  it('nobody can grant permissions they do not hold', async () => {
    const hr = await b.api.post('/roles', { name: 'HR', permissions: ['users:read', 'users:write'] });
    await b.api.post('/users', { email: 'hr@b.test', password: PASSWORD, full_name: 'R', roles: [{ role_id: hr.id }] });
    const session = await client(app).post('/auth/login', { tenant: b.slug, email: 'hr@b.test', password: PASSWORD }, 200);
    const limited = client(app, session.access_token);
    const admin = (await b.api.get('/roles')).data.find((r: any) => r.name === 'Administrator');

    await limited.post('/roles', { name: 'super', permissions: ['*'] }, 403);
    await limited.post('/users', { email: 'x@b.test', password: PASSWORD, full_name: 'X', roles: [{ role_id: admin.id }] }, 403);
    await limited.patch(`/users/${b.user_id}`, { password: 'stolen-12345' }, 403);
  });
});
