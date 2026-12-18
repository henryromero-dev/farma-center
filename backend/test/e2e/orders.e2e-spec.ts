import type { INestApplication } from '@nestjs/common';
import { addStock, client, createApp, createProduct, inDays, PASSWORD, registerTenant, type Tenant } from '../helpers/app.js';

let app: INestApplication;
let t: Tenant;
let buyer: ReturnType<typeof client>;
let other: ReturnType<typeof client>;
let pharmacist: ReturnType<typeof client>;
let productId: string;
let unitId: string;

async function signUp(roleName: string, email: string) {
  const role = (await t.api.get('/roles')).data.find((r: any) => r.name === roleName);
  await t.api.post('/users', { email, password: PASSWORD, full_name: email, roles: [{ role_id: role.id, branch_id: t.branch_id }] });
  const session = await client(app).post('/auth/login', { tenant: t.slug, email, password: PASSWORD }, 200);
  return client(app, session.access_token);
}

beforeAll(async () => {
  app = await createApp();
  t = await registerTenant(app);
  const created = await createProduct(t);
  [productId, unitId] = [created.product.id, created.unit.id];
  await addStock(t, productId, 20, 'L1', inDays(300));
  buyer = await signUp('Client', 'buyer@x.test');
  other = await signUp('Client', 'other@x.test');
  pharmacist = await signUp('Pharmacist', 'pharma@x.test');
});
afterAll(() => app.close());

const request = (quantity: number) =>
  buyer.post('/orders', { branch_id: t.branch_id, items: [{ presentation_id: unitId, quantity }] });
const available = async () => Number((await t.api.get(`/stock?product_id=${productId}`)).data[0].quantity);

describe('client sale requests', () => {
  it('creates a request without payment or stock movement, visible only to its owner', async () => {
    const order = await request(2);
    expect([order.status, Number(order.total)]).toEqual(['draft', 2.36]);
    expect(await available()).toBe(20);
    expect((await buyer.get('/orders')).data).toHaveLength(1);
    await buyer.get(`/orders/${order.id}`);
    expect((await other.get('/orders')).data).toHaveLength(0);
    await other.get(`/orders/${order.id}`, 404);
  });

  it('does not let a client charge, edit, cancel or read sales and customers', async () => {
    const order = await request(1);
    await buyer.get('/sales', 403);
    await buyer.get('/customers', 403);
    await buyer.post('/sales', { branch_id: t.branch_id, draft: true, items: [{ presentation_id: unitId, quantity: 1 }] }, 403);
    await buyer.patch(`/sales/${order.id}`, { items: [{ presentation_id: unitId, quantity: 5 }] }, 403);
    await buyer.post(`/sales/${order.id}/cancel`, undefined, 403);
    await buyer.post(`/sales/${order.id}/complete`, { payments: [] }, 403);
    await buyer.post('/orders', { branch_id: t.branch_id, items: [{ presentation_id: unitId, quantity: 1, discount: '1' }] }, 400);
  });

  it('lets the pharmacist edit and approve it', async () => {
    const order = await request(2);
    const pending = (await pharmacist.get('/sales?is_request=true&status=draft')).data;
    expect(pending.map((s: any) => s.id)).toContain(order.id);

    const edited = await pharmacist.patch(`/sales/${order.id}`, { items: [{ presentation_id: unitId, quantity: 3 }] });
    expect([edited.sale_items.length, Number(edited.total)]).toEqual([1, 3.54]);

    const move = (status: string, expected = 200) => pharmacist.post(`/sales/${order.id}/status`, { status }, expected);
    await pharmacist.post(`/sales/${order.id}/complete`, { payments: [{ method: 'card', amount: '3.54' }] }, 409);
    await move('ready', 409);
    await move('in_review');
    await move('approved');
    await pharmacist.patch(`/sales/${order.id}`, { items: [{ presentation_id: unitId, quantity: 3 }] });
    await move('approved');
    await move('ready');
    await buyer.post(`/sales/${order.id}/status`, { status: 'approved' }, 403);

    const session = await pharmacist.post('/cash-sessions', { cash_register_id: t.registerId, opening_amount: 0 });
    await pharmacist.post(`/sales/${order.id}/complete`, { cash_session_id: session.id, payments: [{ method: 'cash', amount: '3.54' }] }, 200);
    expect(await available()).toBe(17);

    const seen = await buyer.get(`/orders/${order.id}`);
    expect(seen.status).toBe('completed');
    expect(seen.order_status).toBe('completed');
    expect(seen.order_status_history.map((h: any) => [h.status, h.users.full_name])).toEqual([
      ['requested', 'buyer@x.test'],
      ...['in_review', 'approved', 'in_review', 'approved', 'ready', 'completed'].map((s) => [s, 'pharma@x.test']),
    ]);
    expect(seen.order_status_history.every((h: any) => !Number.isNaN(Date.parse(h.created_at)))).toBe(true);
    expect(JSON.stringify(seen)).not.toContain('unit_cost');
    await pharmacist.patch(`/sales/${order.id}`, { items: [{ presentation_id: unitId, quantity: 1 }] }, 409);
    await pharmacist.post(`/sales/${order.id}/cancel`, undefined, 409);
  });

  it('lets the pharmacist cancel it', async () => {
    const order = await request(1);
    expect((await pharmacist.post(`/sales/${order.id}/cancel`, undefined, 200)).status).toBe('voided');
    const seen = await buyer.get(`/orders/${order.id}`);
    expect([seen.status, seen.order_status]).toEqual(['voided', 'cancelled']);
    expect(seen.order_status_history.at(-1).users.full_name).toBe('pharma@x.test');
    await pharmacist.post(`/sales/${order.id}/complete`, { payments: [] }, 409);
  });
});
