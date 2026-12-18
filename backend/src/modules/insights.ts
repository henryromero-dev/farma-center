import { Controller, Get, Module, Query } from '@nestjs/common';
import { z } from 'zod';
import { allowedBranches, assertBranch, auth, db } from '../common/db.js';
import { date, id, Perm } from '../common/http.js';
import { InventoryModule } from './inventory.js';
import { StockService } from './stock.service.js';

const productQuery = z.object({ branch_id: id, q: z.string().trim().min(1).max(100) });
const summaryQuery = z.object({ branch_id: id.optional(), from: date.optional(), to: date.optional() });

@Controller('pos')
class PosController {
  constructor(private readonly stock: StockService) {}

  @Perm('sales:write', { anyBranch: true })
  @Get('products')
  async products(@Query({ schema: productQuery }) query: z.infer<typeof productQuery>) {
    assertBranch(query.branch_id);
    const like = '%' + query.q.replace(/[\\%_]/g, '\\$&') + '%';
    return db().$queryRaw`
      SELECT pp.id AS presentation_id, pp.name AS presentation, pp.barcode,
             pp.units_per_presentation::text AS units_per_presentation,
             p.id AS product_id, p.name, p.sku, p.dispense_type,
             coalesce(bp.sale_price, pp.sale_price)::text AS price,
             coalesce(t.rate, 0)::text AS tax_rate,
             coalesce(s.available, 0)::text AS available,
             s.next_expiry
      FROM product_presentations pp
      JOIN products p ON p.id = pp.product_id AND p.deleted_at IS NULL AND p.is_active
      LEFT JOIN branch_prices bp
        ON bp.presentation_id = pp.id AND bp.branch_id = ${query.branch_id}::uuid AND bp.deleted_at IS NULL
      LEFT JOIN taxes t ON t.id = p.tax_id
      LEFT JOIN LATERAL (
        SELECT sum(st.quantity) AS available, min(l.expiry_date) AS next_expiry
        FROM stock st LEFT JOIN product_lots l ON l.id = st.lot_id
        WHERE st.product_id = p.id AND st.branch_id = ${query.branch_id}::uuid AND st.quantity > 0
          AND (l.expiry_date IS NULL OR l.expiry_date >= ${await this.stock.today()}::date)
      ) s ON true
      WHERE pp.deleted_at IS NULL
        AND (pp.barcode = ${query.q} OR p.name ILIKE ${like} OR p.sku ILIKE ${like})
      ORDER BY coalesce(pp.barcode = ${query.q}, false) DESC, p.name, pp.units_per_presentation
      LIMIT 30`;
  }
}

@Controller('reports')
class ReportsController {
  constructor(private readonly stock: StockService) {}

  @Perm('sales:read', { anyBranch: true })
  @Get('summary')
  async summary(@Query({ schema: summaryQuery }) query: z.infer<typeof summaryQuery>) {
    if (query.branch_id) assertBranch(query.branch_id);
    const branches = query.branch_id ? [query.branch_id] : (allowedBranches() ?? null);
    const to = query.to ?? (await this.stock.today());
    const from = query.from ?? new Date(to.getTime() - 29 * 86_400_000);
    const tenant = await db().tenants.findFirstOrThrow({ where: { id: auth().tenantId }, select: { timezone: true } });
    const zone = tenant.timezone;

    const byDay = await db().$queryRaw<{ day: string; sales: number; total: string }[]>`
      SELECT to_char(s.completed_at AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS day,
             count(*)::int AS sales, sum(s.total)::text AS total
      FROM sales s
      WHERE s.status IN ('completed', 'partially_returned', 'returned')
        AND (${branches}::uuid[] IS NULL OR s.branch_id = ANY(${branches}::uuid[]))
        AND (s.completed_at AT TIME ZONE ${zone})::date BETWEEN ${from}::date AND ${to}::date
      GROUP BY 1 ORDER BY 1`;

    const byMethod = await db().$queryRaw<{ method: string; total: string }[]>`
      SELECT pay.method::text AS method, sum(pay.amount)::text AS total
      FROM payments pay JOIN sales s ON s.id = pay.sale_id
      WHERE s.status IN ('completed', 'partially_returned', 'returned')
        AND (${branches}::uuid[] IS NULL OR s.branch_id = ANY(${branches}::uuid[]))
        AND (s.completed_at AT TIME ZONE ${zone})::date BETWEEN ${from}::date AND ${to}::date
      GROUP BY 1 ORDER BY 1`;

    const topProducts = await db().$queryRaw<{ name: string; units: string; total: string }[]>`
      SELECT p.name, sum(i.quantity * pp.units_per_presentation)::text AS units, sum(i.total)::text AS total
      FROM sale_items i
      JOIN sales s ON s.id = i.sale_id
      JOIN product_presentations pp ON pp.id = i.presentation_id
      JOIN products p ON p.id = pp.product_id
      WHERE s.status IN ('completed', 'partially_returned', 'returned')
        AND (${branches}::uuid[] IS NULL OR s.branch_id = ANY(${branches}::uuid[]))
        AND (s.completed_at AT TIME ZONE ${zone})::date BETWEEN ${from}::date AND ${to}::date
      GROUP BY p.id, p.name ORDER BY sum(i.total) DESC LIMIT 10`;

    const [refunds] = await db().$queryRaw<{ total: string }[]>`
      SELECT coalesce(sum(r.total), 0)::text AS total
      FROM sale_returns r JOIN sales s ON s.id = r.sale_id
      WHERE (${branches}::uuid[] IS NULL OR s.branch_id = ANY(${branches}::uuid[]))
        AND (r.created_at AT TIME ZONE ${zone})::date BETWEEN ${from}::date AND ${to}::date`;

    const sum = (values: string[]) => values.reduce((a, b) => a + Number(b), 0).toFixed(2);
    return {
      from,
      to,
      sales_count: byDay.reduce((a, d) => a + d.sales, 0),
      sales_total: sum(byDay.map((d) => d.total)),
      refunds_total: Number(refunds.total).toFixed(2),
      by_day: byDay,
      by_method: byMethod,
      top_products: topProducts,
    };
  }
}

@Module({ imports: [InventoryModule], controllers: [PosController, ReportsController] })
export class InsightsModule {}
