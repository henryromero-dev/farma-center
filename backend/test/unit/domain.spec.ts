import { allocate, covers, Decimal, lineTotals, todayIn } from '../../src/common/domain.js';

const d = (v: string | number) => new Decimal(v);

describe('lineTotals', () => {
  it('applies the discount before tax and rounds to 2 decimals', () => {
    const t = lineTotals(d('0.333'), d(3), d('0.10'), d('0.18'));
    expect([t.gross, t.net, t.tax, t.total].map(String)).toEqual(['1', '0.9', '0.16', '1.06']);
  });
});

describe('allocate', () => {
  const lots = [{ id: 'a', quantity: d(5) }, { id: 'b', quantity: d(10) }];

  it('consumes lots in the given order', () => {
    expect(allocate(lots, d(7))!.map((p) => [p.lot.id, p.take.toNumber()])).toEqual([['a', 5], ['b', 2]]);
  });
  it('returns null when there is not enough', () => {
    expect(allocate(lots, d('15.001'))).toBeNull();
  });
});

describe('covers', () => {
  const branchManager = [{ branchId: 'b1', permissions: ['sales:write', 'users:write'] }];

  it('blocks grants outside the branch or beyond own permissions', () => {
    expect(covers(branchManager, { branchId: 'b1', permissions: ['sales:write'] })).toBe(true);
    expect(covers(branchManager, { branchId: 'b2', permissions: ['sales:write'] })).toBe(false);
    expect(covers(branchManager, { branchId: null, permissions: ['sales:write'] })).toBe(false);
    expect(covers(branchManager, { branchId: 'b1', permissions: ['*'] })).toBe(false);
  });
  it('the wildcard covers everything', () => {
    expect(covers([{ branchId: null, permissions: ['*'] }], { branchId: 'b9', permissions: ['*'] })).toBe(true);
  });
});

describe('todayIn', () => {
  it('uses the tenant local date', () => {
    expect(todayIn('America/Lima', new Date('2026-03-01T02:00:00Z')).toISOString().slice(0, 10)).toBe('2026-02-28');
  });
});
