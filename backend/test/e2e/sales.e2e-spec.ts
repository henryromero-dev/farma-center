import type { INestApplication } from '@nestjs/common';
import { addStock, createApp, createProduct, inDays, registerTenant, type Tenant } from '../helpers/app.js';

let app: INestApplication;
let t: Tenant;
let productId: string;
let unitId: string;
let boxId: string;
let sessionId: string;
let customerId: string;

beforeAll(async () => {
  app = await createApp();
  t = await registerTenant(app);
  const created = await createProduct(t);
  [productId, unitId, boxId] = [created.product.id, created.unit.id, created.box.id];
  await addStock(t, productId, 10, 'EXPIRES-FIRST', inDays(60));
  await addStock(t, productId, 100, 'EXPIRES-LATER', inDays(600));
  await addStock(t, productId, 50, 'EXPIRED', inDays(-5));
  customerId = (await t.api.post('/customers', { full_name: 'John', credit_limit: 10 })).id;
  sessionId = (await t.api.post('/cash-sessions', { cash_register_id: t.registerId, opening_amount: 100 })).id;
});
afterAll(() => app.close());

const sale = (items: object[], total: string, extra: object = {}, status = 201) =>
  t.api.post('/sales', { branch_id: t.branch_id, cash_session_id: sessionId, items, payments: [{ method: 'cash', amount: total }], ...extra }, status);

const stockByLot = async () =>
  Object.fromEntries(
    (await t.api.get(`/stock?product_id=${productId}`)).data.map((r: any) => [r.product_lots.lot_number, Number(r.quantity)]),
  );

describe('sales', () => {
  it('charges tax, deducts by FEFO and skips expired lots', async () => {
    const result = await sale([{ presentation_id: boxId, quantity: 2 }], '18.88');
    expect([result.status, result.number, Number(result.total)]).toEqual(['completed', 'V-000001', 18.88]);
    expect(result.sale_items[0].sale_item_lots.map((l: any) => Number(l.quantity))).toEqual([10, 10]);
    expect(await stockByLot()).toEqual({ 'EXPIRES-LATER': 90, EXPIRED: 50 });
  });

  it('leaves no trace on failure: wrong payments or no stock', async () => {
    await sale([{ presentation_id: unitId, quantity: 1 }], '1.00', {}, 400);
    await sale([{ presentation_id: boxId, quantity: 10 }], '94.40', {}, 409);
    expect(await stockByLot()).toEqual({ 'EXPIRES-LATER': 90, EXPIRED: 50 });
    expect((await t.api.get('/sales')).data).toHaveLength(1);
  });

  it('completes a draft and voids it restoring stock', async () => {
    const draft = await t.api.post('/sales', { branch_id: t.branch_id, draft: true, items: [{ presentation_id: unitId, quantity: 5 }] });
    expect(draft.status).toBe('draft');
    await t.api.post(`/sales/${draft.id}/complete`, { cash_session_id: sessionId, payments: [{ method: 'cash', amount: '5.90' }] }, 200);
    expect((await stockByLot())['EXPIRES-LATER']).toBe(85);
    expect((await t.api.post(`/sales/${draft.id}/void`, undefined, 200)).status).toBe('voided');
    expect((await stockByLot())['EXPIRES-LATER']).toBe(90);
    await t.api.post(`/sales/${draft.id}/void`, undefined, 409);
    await t.api.get(`/sales/${draft.id}`);
  });

  it('enforces the credit limit', async () => {
    const credit = (quantity: number, amount: string, status = 201) =>
      t.api.post('/sales', { branch_id: t.branch_id, customer_id: customerId, items: [{ presentation_id: unitId, quantity }], payments: [{ method: 'credit', amount }] }, status);
    await credit(5, '5.90');
    await credit(5, '5.90', 409);
  });

  it('two concurrent sales cannot sell the same stock', async () => {
    const other = await createProduct(t, { name: 'Unique' });
    await addStock(t, other.product.id, 1, 'L1', inDays(100));
    const body = { branch_id: t.branch_id, cash_session_id: sessionId, items: [{ presentation_id: other.unit.id, quantity: 1 }], payments: [{ method: 'cash', amount: '1.18' }] };
    const results = await Promise.allSettled([t.api.post('/sales', body), t.api.post('/sales', body)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });
});

describe('returns and invoices', () => {
  it('returns partially and fully, refunding the exact amount', async () => {
    const sold = await sale([{ presentation_id: unitId, quantity: 3 }], '3.54');
    const lotId = sold.sale_items[0].sale_item_lots[0].id;
    const back = (quantity: number, restock = true, status = 201) =>
      t.api.post(`/sales/${sold.id}/returns`, { reason: 'Mistake', cash_session_id: sessionId, items: [{ sale_item_lot_id: lotId, quantity, restock }] }, status);

    await back(4, true, 409);
    expect(Number((await back(1)).total)).toBe(1.18);
    expect((await t.api.get(`/sales/${sold.id}`)).status).toBe('partially_returned');
    await t.api.post(`/sales/${sold.id}/void`, undefined, 409);
    expect(Number((await back(2, false)).total)).toBe(2.36);
    expect((await t.api.get(`/sales/${sold.id}`)).status).toBe('returned');
    expect(await t.api.get(`/sales/${sold.id}/returns`)).toHaveLength(2);
  });

  it('handles the invoice lifecycle', async () => {
    const sold = await sale([{ presentation_id: unitId, quantity: 1 }], '1.18');
    const invoice = await t.api.post('/invoices', { sale_id: sold.id, document_type: 'receipt', series: 'B001', fiscal_data: {} });
    expect(invoice.number).toBe('B001-000001');
    await t.api.post('/invoices', { sale_id: sold.id, document_type: 'receipt', fiscal_data: {} }, 409);
    expect((await t.api.get('/invoices')).data).toHaveLength(1);
    await t.api.get(`/invoices/${invoice.id}`);
    await t.api.patch(`/invoices/${invoice.id}/status`, { status: 'issued' });
    await t.api.post(`/sales/${sold.id}/void`, undefined, 409);
    await t.api.patch(`/invoices/${invoice.id}/status`, { status: 'voided' });
    await t.api.post(`/sales/${sold.id}/void`, undefined, 200);
  });
});

describe('prescriptions and cash', () => {
  it('requires the customer prescription and tracks the remaining quantity', async () => {
    const controlled = await createProduct(t, { name: 'Tramadol', dispense_type: 'controlled' });
    await addStock(t, controlled.product.id, 30, 'T1', inDays(300));
    const prescription = await t.api.post('/prescriptions', {
      customer_id: customerId,
      doctor_name: 'Dr. Ruiz',
      doctor_license: 'CMP-123',
      issued_at: inDays(0),
      expires_at: inDays(30),
      items: [{ product_id: controlled.product.id, quantity_prescribed: 10 }],
    });
    const item = { presentation_id: controlled.unit.id, quantity: 8 };
    await sale([item], '9.44', { customer_id: customerId }, 400);
    const withRecipe = { ...item, prescription_item_id: prescription.prescription_items[0].id };
    await sale([withRecipe], '9.44', {}, 400);
    await sale([withRecipe], '9.44', { customer_id: customerId });
    await sale([withRecipe], '9.44', { customer_id: customerId }, 409);

    expect((await t.api.get('/prescriptions')).data).toHaveLength(1);
    expect(Number((await t.api.get(`/prescriptions/${prescription.id}`)).prescription_items[0].quantity_dispensed)).toBe(8);
    await t.api.delete(`/prescriptions/${prescription.id}`, 409);
    const unused = await t.api.post('/prescriptions', {
      customer_id: customerId,
      doctor_name: 'Dr. Paz',
      doctor_license: 'CMP-9',
      issued_at: inDays(0),
      items: [{ product_id: controlled.product.id, quantity_prescribed: 1 }],
    });
    await t.api.delete(`/prescriptions/${unused.id}`);
  });

  it('balances the register and blocks operations after closing', async () => {
    await t.api.post('/cash-sessions', { cash_register_id: t.registerId, opening_amount: 0 }, 409);
    const before = Number((await t.api.get(`/cash-sessions/${sessionId}`)).expected_amount);
    await t.api.post(`/cash-sessions/${sessionId}/movements`, { amount: -20, reason: 'Delivery payment' });
    await t.api.post(`/cash-sessions/${sessionId}/movements`, { amount: -5000, reason: 'Too much' }, 409);
    const closed = await t.api.post(`/cash-sessions/${sessionId}/close`, { counted_amount: 100 }, 200);
    expect(Number(closed.expected_amount)).toBeCloseTo(before - 20, 2);
    expect((await t.api.get('/cash-sessions')).data).toHaveLength(1);
    await sale([{ presentation_id: unitId, quantity: 1 }], '1.18', {}, 409);
  });
});
