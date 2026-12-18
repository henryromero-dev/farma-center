import { Prisma } from '../generated/prisma/client.js';

export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;

export const PERMISSIONS = [
  'tenant:write',
  'branches:read',
  'branches:write',
  'users:read',
  'users:write',
  'catalog:read',
  'catalog:write',
  'inventory:read',
  'inventory:write',
  'purchases:read',
  'purchases:write',
  'customers:read',
  'customers:write',
  'prescriptions:read',
  'prescriptions:write',
  'sales:read',
  'sales:write',
  'sales:discount',
  'sales:void',
  'sales:return',
  'orders:read',
  'orders:write',
  'cash:read',
  'cash:write',
  'invoices:read',
  'invoices:write',
  'audit:read',
] as const;

export interface Grant {
  branchId: string | null;
  permissions: string[];
}

export const allows = (permissions: string[], needed: string) =>
  permissions.includes('*') || permissions.includes(needed);

export function covers(actor: Grant[], target: Grant): boolean {
  const mine = actor.filter((g) => g.branchId === null || g.branchId === target.branchId);
  return target.permissions.every((p) => mine.some((g) => allows(g.permissions, p)));
}

export const round2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export function lineTotals(unitPrice: Decimal, quantity: Decimal, discount: Decimal, taxRate: Decimal) {
  const gross = round2(unitPrice.mul(quantity));
  const net = gross.minus(discount);
  const tax = round2(net.mul(taxRate));
  return { gross, net, tax, total: net.plus(tax) };
}

export function allocate<T extends { quantity: Decimal }>(lots: T[], needed: Decimal) {
  const picks: { lot: T; take: Decimal }[] = [];
  let pending = needed;
  for (const lot of lots) {
    if (pending.lte(0)) break;
    const take = Decimal.min(lot.quantity, pending);
    if (take.lte(0)) continue;
    picks.push({ lot, take });
    pending = pending.minus(take);
  }
  return pending.gt(0) ? null : picks;
}

export function todayIn(timeZone: string, now = new Date()) {
  return new Date(new Intl.DateTimeFormat('en-CA', { timeZone }).format(now));
}
