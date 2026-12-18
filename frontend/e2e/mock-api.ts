import type { Page, Route } from '@playwright/test';

const branch = { id: 'b1', code: 'MAIN', name: 'Main' };

export const profile = {
  id: 'u1',
  email: 'admin@example.com',
  full_name: 'Ada Admin',
  tenant: { id: 't1', name: 'Demo', slug: 'demo', currency: 'PEN', timezone: 'America/Lima', country_code: 'PE' },
  branches: [branch, { id: 'b2', code: 'SOUTH', name: 'South' }],
  user_roles: [{ branch_id: null, roles: { id: 'r1', name: 'Administrator', permissions: ['*'] } }],
};

const product = {
  presentation_id: 'pp1', presentation: 'Box x 10', product_id: 'p1', name: 'Paracetamol', sku: 'PAR', barcode: '750',
  units_per_presentation: '10', dispense_type: 'otc', price: '8.0000', tax_rate: '0.1800', available: '90', next_expiry: null,
};

const sale = {
  id: 's1', number: 'V-000001', created_at: '2026-01-01T12:00:00Z', subtotal: '8', discount_total: '0', tax_total: '1.44',
  total: '9.44', status: 'completed', sale_items: [], payments: [{ method: 'cash', amount: '9.44' }],
};

const list = (data: unknown[] = []) => ({ data, next_cursor: null });

/** Stands in for the backend so the interface can be tested on its own. */
export async function mockApi(page: Page) {
  const posted: { path: string; body: unknown }[] = [];
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api/, '');
    const reply = (json: unknown) => route.fulfill({ json });

    if (request.method() !== 'GET') {
      if (path === '/auth/refresh' || path === '/auth/login') return reply({ access_token: 'token' });
      posted.push({ path, body: request.postDataJSON() });
      return reply(path === '/sales' ? sale : { id: 'new' });
    }
    if (path === '/auth/me') return reply(profile);
    if (path === '/pos/products') return reply([product]);
    if (path === '/sales/s1') return reply(sale);
    if (path === '/cash-sessions') return reply(list([{ id: 'c1', status: 'open' }]));
    if (path === '/stock/alerts') {
      return reply({
        low_stock: [{ product: { name: 'Ibuprofen 400' }, quantity: '4', min_stock: '40' }, { product: { name: 'Amoxicillin 500' }, quantity: '12', min_stock: '30' }],
        expiring: [{ products: { name: 'Loratadine 10' }, product_lots: { lot_number: 'L-204', expiry_date: '2026-02-01' }, quantity: '18', expired: false }],
      });
    }
    if (path === '/reports/summary') {
      const days = Array.from({ length: 30 }, (_, i) => ({
        day: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
        sales: 8 + ((i * 7) % 13),
        total: String(420 + ((i * 137) % 610) + i * 9),
      }));
      return reply({
        from: '2026-01-01T00:00:00.000Z', to: '2026-01-30T00:00:00.000Z',
        sales_count: 412, sales_total: '23845.60', refunds_total: '182.40', by_day: days,
        by_method: [{ method: 'cash', total: '12410.10' }, { method: 'card', total: '8935.50' }, { method: 'insurance', total: '2500.00' }],
        top_products: [
          { name: 'Paracetamol 500', units: '1240', total: '3120.00' }, { name: 'Amoxicillin 500', units: '610', total: '2440.00' },
          { name: 'Ibuprofen 400', units: '780', total: '1872.00' }, { name: 'Loratadine 10', units: '395', total: '987.50' },
          { name: 'Omeprazole 20', units: '310', total: '930.00' },
        ],
      });
    }
    if (path === '/categories') return reply(list([{ id: 'k1', name: 'Painkillers' }]));
    return reply(list());
  });
  return posted;
}
