import type { INestApplication } from '@nestjs/common';
import { addStock, createApp, createProduct, inDays, registerTenant, type Tenant } from '../helpers/app.js';

let app: INestApplication;
let t: Tenant;

beforeAll(async () => {
  app = await createApp();
  t = await registerTenant(app);
});
afterAll(() => app.close());

describe('point of sale and reports', () => {
  it('searches by name or barcode with branch price and sellable stock', async () => {
    const { product, unit, box } = await createProduct(t, { name: 'Amoxicillin' });
    await addStock(t, product.id, 30, 'A1', inDays(100));
    await addStock(t, product.id, 5, 'OLD', inDays(-1));
    await t.api.patch(`/product-presentations/${box.id}`, { barcode: '7501234' });
    await t.api.post('/branch-prices', { branch_id: t.branch_id, presentation_id: unit.id, sale_price: '1.50' });

    const byName = await t.api.get(`/pos/products?branch_id=${t.branch_id}&q=amox`);
    expect(byName.map((r: any) => [r.presentation, Number(r.price), Number(r.available)])).toEqual([
      ['Unit', 1.5, 30],
      ['Box x 10', 8, 30],
    ]);
    const byCode = await t.api.get(`/pos/products?branch_id=${t.branch_id}&q=7501234`);
    expect(byCode[0].presentation_id).toBe(box.id);
    expect(await t.api.get(`/pos/products?branch_id=${t.branch_id}&q=%25`)).toEqual([]);
  });

  it('summarizes the sales of the period', async () => {
    const { product, unit } = await createProduct(t, { name: 'Cetirizine' });
    await addStock(t, product.id, 10, 'C1', inDays(100));
    await t.api.post('/sales', {
      branch_id: t.branch_id,
      items: [{ presentation_id: unit.id, quantity: 2 }],
      payments: [{ method: 'card', amount: '2.36' }],
    });
    const summary = await t.api.get('/reports/summary');
    expect([summary.sales_count, summary.sales_total]).toEqual([1, '2.36']);
    expect(summary.by_method).toEqual([{ method: 'card', total: '2.3600' }]);
    expect(summary.top_products[0].name).toBe('Cetirizine');
  });
});
