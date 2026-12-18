export interface Day {
  day: string;
  sales: number;
  total: number;
}

const DAY = 86_400_000;
const parse = (value: string) => Date.parse(value.slice(0, 10));
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The API only returns days with sales; the calendar needs every day of the period. */
export function fillDays(from: string, to: string, rows: { day: string; sales: number; total: string }[]): Day[] {
  const found = new Map(rows.map((row) => [row.day, row]));
  const days: Day[] = [];
  for (let time = parse(from); time <= parse(to); time += DAY) {
    const row = found.get(iso(time));
    days.push({ day: iso(time), sales: row?.sales ?? 0, total: Number(row?.total ?? 0) });
  }
  return days;
}

/** The period of the same length that ends the day before `from`. */
export function previousPeriod(from: string, to: string) {
  const length = parse(to) - parse(from) + DAY;
  return { from: iso(parse(from) - length), to: iso(parse(from) - DAY) };
}

/** Percentage change, or null when there is nothing to compare with. */
export const change = (current: number, previous: number) =>
  previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;

export const share = (value: number, max: number) => (max > 0 ? (value / max) * 100 : 0);

/** Weeks starting on Monday; positions outside the period are null. */
export function calendarWeeks(days: Day[]): (Day | null)[][] {
  if (!days.length) return [];
  const lead = (new Date(parse(days[0].day)).getUTCDay() + 6) % 7;
  const cells: (Day | null)[] = [...Array<null>(lead).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/** Color step of a calendar day: 0 (no sales) to 4 (best days). */
export const heat = (value: number, max: number) => (value > 0 && max > 0 ? Math.ceil((value / max) * 4) : 0);

export interface Lot {
  name: string;
  lot: string;
  expiry: string;
  quantity: number;
}

export function expiryBuckets(lots: Lot[], today: string) {
  const buckets = [
    { id: 'expired', max: -1 },
    { id: 'within_30', max: 30 },
    { id: 'within_60', max: 60 },
    { id: 'within_90', max: 90 },
  ].map((bucket) => ({ ...bucket, lots: 0, units: 0 }));
  for (const lot of lots) {
    const left = Math.round((parse(lot.expiry) - parse(today)) / DAY);
    const bucket = buckets.find((b) => left <= b.max);
    if (bucket) {
      bucket.lots += 1;
      bucket.units += lot.quantity;
    }
  }
  return buckets;
}
