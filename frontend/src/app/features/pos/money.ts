// Exact decimal arithmetic matching the API, so the amount to pay never differs by a cent.

/** "12.5" with 4 decimals -> 125000n */
export function toScaled(value: string | number, decimals: number): bigint {
  const [whole, fraction = ''] = String(value).trim().split('.');
  const negative = whole.startsWith('-');
  const digits = BigInt(`${whole.replace('-', '') || '0'}${fraction.slice(0, decimals).padEnd(decimals, '0')}`);
  return negative ? -digits : digits;
}

/** Division rounding half away from zero. */
function divide(value: bigint, divisor: bigint): bigint {
  const half = divisor / 2n;
  return value >= 0n ? (value + half) / divisor : -((-value + half) / divisor);
}

export interface LineInput {
  price: string;
  quantity: string;
  discount: string;
  taxRate: string;
}

export interface Totals {
  subtotal: bigint;
  discount: bigint;
  tax: bigint;
  total: bigint;
}

/** Amounts in cents. Prices exclude tax. */
export function lineTotals(line: LineInput): Totals {
  const subtotal = divide(toScaled(line.price, 4) * toScaled(line.quantity, 3), 100_000n);
  const discount = toScaled(line.discount || '0', 2);
  const net = subtotal - discount;
  const tax = divide(net * toScaled(line.taxRate, 4), 10_000n);
  return { subtotal, discount, tax, total: net + tax };
}

export function cartTotals(lines: LineInput[]): Totals {
  return lines.map(lineTotals).reduce(
    (sum, line) => ({
      subtotal: sum.subtotal + line.subtotal,
      discount: sum.discount + line.discount,
      tax: sum.tax + line.tax,
      total: sum.total + line.total,
    }),
    { subtotal: 0n, discount: 0n, tax: 0n, total: 0n },
  );
}

export function fromCents(cents: bigint): string {
  const absolute = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}
