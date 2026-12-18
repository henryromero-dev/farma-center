import type { INestApplication } from '@nestjs/common';
import { createApp, createProduct, registerTenant, type Tenant } from '../helpers/app.js';

let app: INestApplication;
let t: Tenant;
const ids: Record<string, string> = {};

beforeAll(async () => {
  app = await createApp();
  t = await registerTenant(app);
  const { product, unit } = await createProduct(t);
  ids.product = product.id;
  ids.presentation = unit.id;
  ids.ingredient = (await t.api.post('/active-ingredients', { name: 'Ibuprofen' })).id;
});
afterAll(() => app.close());

const resources: [string, () => object, object][] = [
  ['categories', () => ({ name: 'Painkillers' }), { name: 'Anti-inflammatories' }],
  ['laboratories', () => ({ name: 'Genfar' }), { name: 'Genfar SA' }],
  ['active-ingredients', () => ({ name: 'Paracetamol' }), { name: 'Acetaminophen' }],
  ['taxes', () => ({ name: 'Exempt', rate: 0 }), { rate: '0.10' }],
  ['products', () => ({ sku: 'A-1', name: 'Alcohol', base_unit: 'bottle', dispense_type: 'otc', requires_lot: false }), { name: 'Alcohol 70' }],
  ['product-ingredients', () => ({ product_id: ids.product, active_ingredient_id: ids.ingredient }), { strength: '400mg' }],
  ['product-presentations', () => ({ product_id: ids.product, name: 'Blister', units_per_presentation: 4, sale_price: 3 }), { sale_price: '3.50' }],
  ['branch-products', () => ({ branch_id: t.branch_id, product_id: ids.product, min_stock: 5 }), { shelf_location: 'A3' }],
  ['branch-prices', () => ({ branch_id: t.branch_id, presentation_id: ids.presentation, sale_price: '1.20' }), { sale_price: '1.30' }],
  ['suppliers', () => ({ name: 'Central Wholesale' }), { phone: '555' }],
  ['customers', () => ({ full_name: 'Mary Perez', birth_date: '1990-05-01' }), { credit_limit: '100' }],
];

describe.each(resources)('/%s', (path, body, change) => {
  it('creates, lists, reads, updates and deletes', async () => {
    const created = await t.api.post(`/${path}`, body());
    const list = await t.api.get(`/${path}?limit=100`);
    expect(list.data.map((r: any) => r.id)).toContain(created.id);
    expect((await t.api.get(`/${path}/${created.id}`)).id).toBe(created.id);
    await t.api.patch(`/${path}/${created.id}`, change);
    await t.api.delete(`/${path}/${created.id}`);
    await t.api.get(`/${path}/${created.id}`, 404);
  });

  it('rejects unknown fields, including tenant_id', async () => {
    await t.api.post(`/${path}`, { ...body(), tenant_id: t.tenant_id }, 400);
  });
});

describe('catalog rules', () => {
  it('paginates with a cursor', async () => {
    for (const name of ['one', 'two', 'three']) await t.api.post('/laboratories', { name });
    const first = await t.api.get('/laboratories?limit=2');
    const second = await t.api.get(`/laboratories?limit=2&cursor=${first.next_cursor}`);
    expect(first.data).toHaveLength(2);
    expect(second.data).toHaveLength(1);
    expect(second.next_cursor).toBeNull();
  });

  it('prevents category cycles and duplicate SKUs', async () => {
    const parent = await t.api.post('/categories', { name: 'Parent' });
    const child = await t.api.post('/categories', { name: 'Child', parent_id: parent.id });
    await t.api.patch(`/categories/${parent.id}`, { parent_id: child.id }, 400);
    await t.api.delete(`/categories/${parent.id}`, 409);
    const product = { sku: 'DUP', name: 'X', base_unit: 'u', dispense_type: 'otc' };
    await t.api.post('/products', product);
    await t.api.post('/products', product, 409);
  });
});
