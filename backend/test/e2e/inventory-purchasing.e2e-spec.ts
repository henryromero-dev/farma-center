import type { INestApplication } from '@nestjs/common';
import { addStock, createApp, createProduct, inDays, registerTenant, type Tenant } from '../helpers/app.js';

let app: INestApplication;
let t: Tenant;
let productId: string;
let boxId: string;
let supplierId: string;
let southId: string;

beforeAll(async () => {
  app = await createApp();
  t = await registerTenant(app);
  const created = await createProduct(t);
  productId = created.product.id;
  boxId = created.box.id;
  supplierId = (await t.api.post('/suppliers', { name: 'Supplier' })).id;
  southId = (await t.api.post('/branches', { code: 'SOUTH', name: 'South' })).id;
});
afterAll(() => app.close());

const quantityIn = async (branch: string) =>
  (await t.api.get(`/stock?branch_id=${branch}&product_id=${productId}`)).data.reduce((s: number, r: any) => s + Number(r.quantity), 0);

describe('purchasing', () => {
  it('orders, receives in two parts and updates stock in base units', async () => {
    const order = await t.api.post('/purchase-orders', {
      branch_id: t.branch_id,
      supplier_id: supplierId,
      items: [{ presentation_id: boxId, quantity: 4, unit_cost: '5.00' }],
    });
    expect([order.number, Number(order.total)]).toEqual(['PO-000001', 20]);
    await t.api.get(`/purchase-orders/${order.id}`);
    expect((await t.api.get('/purchase-orders')).data).toHaveLength(1);
    const edited = await t.api.patch(`/purchase-orders/${order.id}`, { items: [{ presentation_id: boxId, quantity: 5, unit_cost: '5.00' }] });
    const item = edited.purchase_order_items[0];

    const receive = (quantity: number, status = 201) =>
      t.api.post(
        '/goods-receipts',
        {
          branch_id: t.branch_id,
          supplier_id: supplierId,
          purchase_order_id: order.id,
          items: [{ presentation_id: boxId, purchase_order_item_id: item.id, quantity, unit_cost: '5.00', lot_number: 'C1', expiry_date: inDays(400) }],
        },
        status,
      );

    await receive(1, 409);
    await t.api.post(`/purchase-orders/${order.id}/send`, undefined, 200);
    const receipt = await receive(2);
    expect((await t.api.get(`/purchase-orders/${order.id}`)).status).toBe('partial');
    await receive(4, 409);
    expect(await quantityIn(t.branch_id)).toBe(20);
    await receive(3);
    expect((await t.api.get(`/purchase-orders/${order.id}`)).status).toBe('received');
    expect(await quantityIn(t.branch_id)).toBe(50);

    await t.api.get(`/goods-receipts/${receipt.id}`);
    expect((await t.api.get('/goods-receipts')).data).toHaveLength(2);
    expect((await t.api.get('/product-lots')).data[0].lot_number).toBe('C1');
  });

  it('cancels an order', async () => {
    const order = await t.api.post('/purchase-orders', {
      branch_id: t.branch_id,
      supplier_id: supplierId,
      items: [{ presentation_id: boxId, quantity: 1, unit_cost: 5 }],
    });
    expect((await t.api.post(`/purchase-orders/${order.id}/cancel`, undefined, 200)).status).toBe('cancelled');
    await t.api.post(`/purchase-orders/${order.id}/send`, undefined, 409);
  });
});

describe('stock and transfers', () => {
  it('adjusts, blocks negative balances and keeps the ledger', async () => {
    const lot = (await t.api.get('/product-lots')).data[0];
    const base = { branch_id: t.branch_id, product_id: productId, lot_id: lot.id, reason: 'Broken' };
    await t.api.post('/stock/adjustments', { ...base, quantity: -5, type: 'damage' });
    await t.api.post('/stock/adjustments', { ...base, quantity: -500, type: 'damage' }, 409);
    await t.api.post('/stock/adjustments', { ...base, quantity: 5, type: 'damage' }, 400);
    expect(await quantityIn(t.branch_id)).toBe(45);
    const kardex = (await t.api.get(`/stock/movements?product_id=${productId}`)).data;
    expect(kardex.reduce((s: number, m: any) => s + Number(m.quantity), 0)).toBe(45);
  });

  it('reports low stock and expiring lots', async () => {
    await t.api.post('/branch-products', { branch_id: t.branch_id, product_id: productId, min_stock: 100 });
    await addStock(t, productId, 2, 'SOON', inDays(10));
    const alerts = await t.api.get('/stock/alerts?days=30');
    expect(alerts.low_stock).toHaveLength(1);
    expect(alerts.expiring.map((e: any) => e.product_lots.lot_number)).toEqual(['SOON']);
  });

  it('transfers between branches with partial receipt and cancel', async () => {
    const lot = (await t.api.get('/product-lots')).data.find((l: any) => l.lot_number === 'C1');
    const body = { from_branch_id: t.branch_id, to_branch_id: southId, items: [{ product_id: productId, lot_id: lot.id, quantity: 10 }] };

    const transfer = await t.api.post('/stock-transfers', body);
    await t.api.post(`/stock-transfers/${transfer.id}/receive`, {}, 409);
    await t.api.post(`/stock-transfers/${transfer.id}/send`, undefined, 200);
    expect(await quantityIn(t.branch_id)).toBe(37);
    const itemId = transfer.stock_transfer_items[0].id;
    await t.api.post(`/stock-transfers/${transfer.id}/receive`, { items: [{ item_id: itemId, quantity_received: 8 }] }, 200);
    expect(await quantityIn(southId)).toBe(8);
    expect((await t.api.get(`/stock-transfers/${transfer.id}`)).status).toBe('received');
    expect((await t.api.get('/stock-transfers')).data).toHaveLength(1);

    const second = await t.api.post('/stock-transfers', body);
    await t.api.post(`/stock-transfers/${second.id}/send`, undefined, 200);
    await t.api.post(`/stock-transfers/${second.id}/cancel`, undefined, 200);
    expect(await quantityIn(t.branch_id)).toBe(37);
  });
});
