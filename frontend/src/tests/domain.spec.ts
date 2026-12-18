import { buildCatalog, suggestedCost } from '../app/features/purchasing/order.data';
import { calendarWeeks, change, expiryBuckets, fillDays, previousPeriod } from '../app/features/dashboard/dashboard.data';
import { hasPermission } from '../app/core/auth/permissions';
import { TabsStore } from '../app/core/workspace/tabs.store';
import { cartTotals, fromCents, lineTotals } from '../app/features/pos/money';
import type { Field } from '../app/shared/model';
import { toPayload } from '../app/shared/values';

describe('money', () => {
  it('rounds like the API: discount before tax, two decimals', () => {
    const totals = lineTotals({ price: '0.333', quantity: '3', discount: '0.10', taxRate: '0.18' });
    expect([totals.subtotal, totals.tax, totals.total].map(fromCents)).toEqual(['1.00', '0.16', '1.06']);
  });

  it('adds lines without floating point drift', () => {
    const line = { price: '0.10', quantity: '1', discount: '0', taxRate: '0' };
    expect(fromCents(cartTotals([line, line, line]).total)).toBe('0.30');
  });
});

describe('toPayload', () => {
  const fields: Field[] = [
    { key: 'name', type: 'text' },
    { key: 'note', type: 'text' },
    { key: 'days', type: 'integer' },
  ];

  it('omits empty values and converts integers', () => {
    expect(toPayload(fields, { name: ' A ', note: '', days: '5' })).toEqual({ name: 'A', days: 5 });
  });

  it('sends null for a value cleared while editing', () => {
    expect(toPayload(fields, { name: 'A', note: '', days: '' }, { note: 'old' })).toEqual({ name: 'A', note: null });
  });
});

describe('hasPermission', () => {
  const grants = [{ branch_id: 'b1', roles: { id: 'r', name: 'Cashier', permissions: ['sales:write'] } }];

  it('limits a branch role to its branch', () => {
    expect(hasPermission(grants, 'sales:write', 'b1')).toBe(true);
    expect(hasPermission(grants, 'sales:write', 'b2')).toBe(false);
    expect(hasPermission(grants, 'sales:write', 'b1', true)).toBe(false);
  });
});

describe('TabsStore', () => {
  it('activates the neighbour of a closed tab', () => {
    const store = new TabsStore();
    ['pos', 'stock', 'sales'].forEach((id) => store.open(id));
    store.open('stock');
    expect(store.close('stock')).toBe('sales');
    expect(store.tabs()).toEqual(['pos', 'sales']);
  });
});

describe('dashboard data', () => {
  it('lays days out in weeks that start on Monday', () => {
    const weeks = calendarWeeks(fillDays('2026-01-01', '2026-01-05', []));
    expect(weeks.map((w) => w.map((d) => d?.day.slice(8) ?? null))).toEqual([
      [null, null, null, '01', '02', '03', '04'],
      ['05', null, null, null, null, null, null],
    ]);
  });

  it('compares with the period just before', () => {
    expect(previousPeriod('2026-01-31', '2026-03-01')).toEqual({ from: '2026-01-01', to: '2026-01-30' });
    expect([change(150, 100), change(5, 0)]).toEqual([50, null]);
  });

  it('groups lots by how soon they expire', () => {
    const lot = (expiry: string) => ({ name: 'x', lot: expiry, expiry, quantity: 2 });
    const buckets = expiryBuckets([lot('2025-12-31'), lot('2026-01-01'), lot('2026-03-15')], '2026-01-01');
    expect(buckets.map((b) => b.lots)).toEqual([1, 1, 0, 1]);
  });
});

describe('restock catalog', () => {
  it('suggests whole presentations up to the target and ignores healthy shelves', () => {
    const presentations = [
      { id: 'u', product_id: 'p', name: 'Unit', units_per_presentation: '1', products: { name: 'A' } },
      { id: 'b', product_id: 'p', name: 'Box', units_per_presentation: '10', is_default: true, products: { name: 'A' } },
    ];
    const stock = [{ id: 's', product_id: 'p', quantity: '15', avg_cost: '0.50' }];
    const [low] = buildCatalog(presentations, stock, [{ id: 'm', product_id: 'p', min_stock: '40', max_stock: null }]);
    expect([low.preferred.name, low.suggested, suggestedCost(low, low.preferred)]).toEqual(['Box', 7, '5.00']);
    expect(buildCatalog(presentations, stock, [])[0].suggested).toBe(0);
  });
});
