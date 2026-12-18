import type { Row } from '../../core/api/api.service';
import { read } from '../../shared/values';

export interface Presentation {
  id: string;
  name: string;
  units: number;
}

export interface Item {
  productId: string;
  name: string;
  stock: number;
  minimum: number;
  /** Cost of one base unit, from the average cost of what is on the shelf. */
  unitCost: number;
  presentations: Presentation[];
  preferred: Presentation;
  /** Presentations to order to get back to the target level; 0 when stock is fine. */
  suggested: number;
}

export function buildCatalog(presentations: Row[], stock: Row[], settings: Row[]): Item[] {
  const products = new Map<string, { name: string; list: (Presentation & { preferred: boolean })[] }>();
  for (const row of presentations) {
    const id = String(row['product_id']);
    const entry = products.get(id) ?? { name: String(read(row, 'products.name')), list: [] };
    entry.list.push({ id: row.id, name: String(row['name']), units: Number(row['units_per_presentation']), preferred: !!row['is_default'] });
    products.set(id, entry);
  }

  return [...products].map(([productId, { name, list }]) => {
    const lots = stock.filter((s) => s['product_id'] === productId);
    const onHand = lots.reduce((sum, s) => sum + Number(s['quantity']), 0);
    const value = lots.reduce((sum, s) => sum + Number(s['quantity']) * Number(s['avg_cost']), 0);
    const setting = settings.find((s) => s['product_id'] === productId);
    const minimum = Number(setting?.['min_stock'] ?? 0);
    const target = Number(setting?.['max_stock'] ?? 0) || minimum * 2;
    const preferred = list.find((p) => p.preferred) ?? [...list].sort((a, b) => b.units - a.units)[0];
    return {
      productId,
      name,
      stock: onHand,
      minimum,
      unitCost: onHand > 0 ? value / onHand : 0,
      presentations: list,
      preferred,
      suggested: onHand < minimum ? Math.ceil((target - onHand) / preferred.units) : 0,
    };
  });
}

/** Most urgent first: the emptier the shelf relative to its minimum, the higher. */
export const byUrgency = (a: Item, b: Item) => {
  const level = (i: Item) => (i.minimum ? i.stock / i.minimum : Number.MAX_SAFE_INTEGER);
  return level(a) - level(b) || a.name.localeCompare(b.name);
};

export const suggestedCost = (item: Item, presentation: Presentation) =>
  item.unitCost ? (item.unitCost * presentation.units).toFixed(2) : '';
