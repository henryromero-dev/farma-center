import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { auth, db, must } from '../common/db.js';
import { allocate, Decimal, todayIn } from '../common/domain.js';
import type { movement_type } from '../generated/prisma/enums.js';

export interface Movement {
  branchId: string;
  productId: string;
  lotId: string | null;
  quantity: Decimal;
  type: movement_type;
  referenceType?: string;
  referenceId?: string;
  reason?: string;
}

export interface LotInput {
  lot_number?: string | null;
  expiry_date?: Date | null;
  manufacture_date?: Date | null;
}

@Injectable()
export class StockService {
  async today() {
    const tenant = await db().tenants.findFirstOrThrow({ where: { id: auth().tenantId } });
    return todayIn(tenant.timezone);
  }

  async resolveLot(productId: string, input: LotInput): Promise<string | null> {
    const product = await must('products', productId, true);
    if (!input.lot_number) {
      if (product.requires_lot) throw new BadRequestException(`${product.name} requires a lot number`);
      return null;
    }
    const key = { tenant_id: auth().tenantId, product_id: productId, lot_number: input.lot_number };
    await db().product_lots.createMany({
      data: [{ ...key, expiry_date: input.expiry_date ?? null, manufacture_date: input.manufacture_date ?? null }],
      skipDuplicates: true,
    });
    const lot = await db().product_lots.findFirstOrThrow({ where: key });
    if (input.expiry_date && lot.expiry_date?.getTime() !== input.expiry_date.getTime()) {
      throw new ConflictException(`Lot ${input.lot_number} already exists with a different expiry date`);
    }
    return lot.id;
  }

  async add(movement: Movement, unitCost: Decimal) {
    const { tenantId } = auth();
    const { branchId, productId, lotId, quantity } = movement;
    await db().$executeRaw`
      INSERT INTO stock (tenant_id, branch_id, product_id, lot_id, quantity, avg_cost)
      VALUES (${tenantId}::uuid, ${branchId}::uuid, ${productId}::uuid, ${lotId}::uuid,
              ${quantity.toString()}::numeric, ${unitCost.toFixed(4)}::numeric)
      ON CONFLICT (tenant_id, branch_id, product_id, lot_id) DO UPDATE SET
        avg_cost = (stock.quantity * stock.avg_cost + EXCLUDED.quantity * EXCLUDED.avg_cost)
                   / (stock.quantity + EXCLUDED.quantity),
        quantity = stock.quantity + EXCLUDED.quantity`;
    await this.record(movement, quantity, unitCost);
  }

  async remove(movement: Movement): Promise<Decimal> {
    const where = {
      branch_id: movement.branchId,
      product_id: movement.productId,
      lot_id: movement.lotId,
    };
    const updated = await db().stock.updateMany({
      where: { ...where, quantity: { gte: movement.quantity } },
      data: { quantity: { decrement: movement.quantity } },
    });
    if (!updated.count) throw new ConflictException('Not enough stock');
    const { avg_cost } = await db().stock.findFirstOrThrow({ where });
    await this.record(movement, movement.quantity.negated(), avg_cost);
    return avg_cost;
  }

  async removeFefo(movement: Omit<Movement, 'lotId'>) {
    const { branchId, productId, quantity } = movement;
    const rows = await db().$queryRaw<{ lot_id: string | null; quantity: string }[]>`
      SELECT s.lot_id, s.quantity::text AS quantity
      FROM stock s LEFT JOIN product_lots l ON l.id = s.lot_id
      WHERE s.branch_id = ${branchId}::uuid AND s.product_id = ${productId}::uuid AND s.quantity > 0
        AND (l.expiry_date IS NULL OR l.expiry_date >= ${await this.today()}::date)
      ORDER BY l.expiry_date ASC NULLS LAST, l.created_at ASC
      FOR UPDATE OF s`;
    const picks = allocate(
      rows.map((r) => ({ lotId: r.lot_id, quantity: new Decimal(r.quantity) })),
      quantity,
    );
    if (!picks) {
      const product = await must('products', productId);
      throw new ConflictException(`Not enough stock of ${product.name}`);
    }
    const result: { lotId: string | null; quantity: Decimal; unitCost: Decimal }[] = [];
    for (const { lot, take } of picks) {
      const unitCost = await this.remove({ ...movement, lotId: lot.lotId, quantity: take });
      result.push({ lotId: lot.lotId, quantity: take, unitCost });
    }
    return result;
  }

  private async record(movement: Movement, signed: Decimal, unitCost: Decimal) {
    await db().stock_movements.create({
      data: {
        tenant_id: auth().tenantId,
        user_id: auth().userId,
        branch_id: movement.branchId,
        product_id: movement.productId,
        lot_id: movement.lotId,
        type: movement.type,
        quantity: signed,
        unit_cost: unitCost,
        reference_type: movement.referenceType,
        reference_id: movement.referenceId,
        reason: movement.reason,
      },
    });
  }
}
