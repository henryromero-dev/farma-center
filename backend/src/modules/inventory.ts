import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { assertBranch, auth, branchWhere, db, must, page } from '../common/db.js';
import { Decimal } from '../common/domain.js';
import { date, id, money, paging, Perm, quantity, signedQuantity, text } from '../common/http.js';
import { fullName, lotInfo, nameOnly } from '../common/includes.js';
import { StockService } from './stock.service.js';

const lotShape = {
  lot_id: id.nullish(),
  lot_number: text.nullish(),
  expiry_date: date.nullish(),
};

const adjustmentSchema = z.strictObject({
  branch_id: id,
  product_id: id,
  ...lotShape,
  quantity: signedQuantity,
  type: z.enum(['adjustment', 'damage', 'expiry', 'purchase_return']),
  unit_cost: money.optional(),
  reason: text,
});

const stockQuery = z.object({ ...paging, branch_id: id.optional(), product_id: id.optional() });
const alertQuery = z.object({ branch_id: id.optional(), days: z.coerce.number().int().min(0).max(730).optional() });

@Controller()
class StockController {
  constructor(private readonly stock: StockService) {}

  @Perm('inventory:read', { anyBranch: true })
  @Get('stock')
  list(@Query({ schema: stockQuery }) q: z.infer<typeof stockQuery>) {
    return page(
      'stock',
      { branch_id: branchWhere(q.branch_id), product_id: q.product_id, quantity: { gt: 0 } },
      q,
      { include: { product_lots: true, branches: nameOnly, products: { select: { name: true, sku: true, base_unit: true } } } },
    );
  }

  @Perm('inventory:read', { anyBranch: true })
  @Get('stock/movements')
  movements(@Query({ schema: stockQuery }) q: z.infer<typeof stockQuery>) {
    return page('stock_movements', { branch_id: branchWhere(q.branch_id), product_id: q.product_id }, q, {
      include: { products: nameOnly, branches: nameOnly, users: fullName, product_lots: lotInfo },
    });
  }

  @Perm('inventory:read', { anyBranch: true })
  @Get('stock/alerts')
  async alerts(@Query({ schema: alertQuery }) q: z.infer<typeof alertQuery>) {
    const branch_id = branchWhere(q.branch_id);
    const today = await this.stock.today();
    const limit = new Date(today.getTime() + (q.days ?? 90) * 86_400_000);

    const expiring = await db().stock.findMany({
      where: { branch_id, quantity: { gt: 0 }, product_lots: { expiry_date: { lte: limit } } },
      include: { product_lots: true, branches: nameOnly, products: { select: { name: true, sku: true } } },
      orderBy: { product_lots: { expiry_date: 'asc' } },
    });

    const minimums = await db().branch_products.findMany({
      where: { branch_id, deleted_at: null, min_stock: { gt: 0 }, products: { deleted_at: null } },
      include: { branches: nameOnly, products: { select: { name: true, sku: true } } },
    });
    const sums = await db().stock.groupBy({
      by: ['branch_id', 'product_id'],
      where: { branch_id, OR: [{ lot_id: null }, { product_lots: { OR: [{ expiry_date: null }, { expiry_date: { gte: today } }] } }] },
      _sum: { quantity: true },
    });
    const available = new Map(sums.map((s) => [`${s.branch_id}:${s.product_id}`, s._sum.quantity]));
    const low_stock = minimums
      .map((m) => ({
        branch_id: m.branch_id,
        product_id: m.product_id,
        product: m.products,
        branch: m.branches,
        min_stock: m.min_stock,
        quantity: available.get(`${m.branch_id}:${m.product_id}`) ?? new Decimal(0),
      }))
      .filter((m) => m.quantity.lt(m.min_stock));

    return { low_stock, expiring: expiring.map((e) => ({ ...e, expired: e.product_lots!.expiry_date! < today })) };
  }

  @Perm('inventory:read', { anyBranch: true })
  @Get('product-lots')
  lots(@Query({ schema: z.object({ ...paging, product_id: id.optional() }) }) q: any) {
    return page('product_lots', { product_id: q.product_id }, q, { include: { products: nameOnly } });
  }

  @Perm('inventory:write', { anyBranch: true })
  @Post('stock/adjustments')
  async adjust(@Body({ schema: adjustmentSchema }) body: z.infer<typeof adjustmentSchema>) {
    assertBranch(body.branch_id);
    await must('branches', body.branch_id, true);
    const product = await must('products', body.product_id, true);
    const entry = body.quantity.gt(0);
    if (entry && body.type !== 'adjustment') {
      throw new BadRequestException('Damage, expiry and returns must be negative quantities');
    }

    let lotId: string | null = null;
    if (body.lot_id) {
      const lot = await must('product_lots', body.lot_id, true);
      if (lot.product_id !== product.id) throw new BadRequestException('The lot belongs to another product');
      lotId = lot.id;
    } else if (entry || body.lot_number) {
      lotId = await this.stock.resolveLot(product.id, body);
    } else if (product.requires_lot) {
      throw new BadRequestException('Select the lot to deduct from');
    }

    const movement = {
      branchId: body.branch_id,
      productId: product.id,
      lotId,
      quantity: body.quantity.abs(),
      type: body.type,
      reason: body.reason,
    };
    if (entry) await this.stock.add(movement, body.unit_cost ?? new Decimal(0));
    else await this.stock.remove(movement);
    return db().stock.findFirst({ where: { branch_id: body.branch_id, product_id: product.id, lot_id: lotId } });
  }
}

const transferSchema = z.strictObject({
  from_branch_id: id,
  to_branch_id: id,
  items: z.array(z.strictObject({ product_id: id, lot_id: id.nullish(), quantity })).min(1).max(200),
});
const receiveSchema = z.strictObject({
  items: z.array(z.strictObject({ item_id: id, quantity_received: quantity.or(z.literal(0).transform(() => new Decimal(0))) })).optional(),
});

const loadTransfer = (transferId: string) =>
  db().stock_transfers.findFirstOrThrow({
    where: { id: transferId },
    include: {
      from_branch: nameOnly,
      to_branch: nameOnly,
      stock_transfer_items: { orderBy: { product_id: 'asc' }, include: { products: nameOnly, product_lots: lotInfo } },
    },
  });

async function transition(transferId: string, from: 'draft' | 'in_transit', data: object) {
  const changed = await db().stock_transfers.updateMany({ where: { id: transferId, status: from }, data });
  if (!changed.count) throw new ConflictException('The transfer is not in a valid state for this action');
}

@Controller('stock-transfers')
class TransfersController {
  constructor(private readonly stock: StockService) {}

  @Perm('inventory:read', { anyBranch: true })
  @Get()
  list(@Query({ schema: z.object(paging) }) q: any) {
    const allowed = branchWhere();
    return page(
      'stock_transfers',
      { deleted_at: null, ...(allowed && { OR: [{ from_branch_id: allowed }, { to_branch_id: allowed }] }) },
      q,
      { include: { from_branch: nameOnly, to_branch: nameOnly } },
    );
  }

  @Perm('inventory:read', { anyBranch: true })
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) transferId: string) {
    const transfer = await must('stock_transfers', transferId);
    const allowed = branchWhere();
    if (allowed && typeof allowed !== 'string') {
      if (!allowed.in.includes(transfer.from_branch_id)) assertBranch(transfer.to_branch_id);
    }
    return loadTransfer(transferId);
  }

  @Perm('inventory:write', { anyBranch: true })
  @Post()
  async create(@Body({ schema: transferSchema }) body: z.infer<typeof transferSchema>) {
    assertBranch(body.from_branch_id);
    if (body.from_branch_id === body.to_branch_id) throw new BadRequestException('Branches must be different');
    await must('branches', body.from_branch_id, true);
    await must('branches', body.to_branch_id, true);

    const tenant_id = auth().tenantId;
    const transfer = await db().stock_transfers.create({
      data: {
        tenant_id,
        from_branch_id: body.from_branch_id,
        to_branch_id: body.to_branch_id,
        created_by: auth().userId,
      },
    });
    for (const item of body.items) {
      const product = await must('products', item.product_id, true);
      if (product.requires_lot && !item.lot_id) throw new BadRequestException(`${product.name} requires a lot`);
      if (item.lot_id && (await must('product_lots', item.lot_id, true)).product_id !== product.id) {
        throw new BadRequestException('The lot belongs to another product');
      }
      await db().stock_transfer_items.create({
        data: {
          tenant_id,
          transfer_id: transfer.id,
          product_id: product.id,
          lot_id: item.lot_id ?? null,
          quantity_sent: item.quantity,
        },
      });
    }
    return loadTransfer(transfer.id);
  }

  @Perm('inventory:write', { anyBranch: true })
  @Post(':id/send')
  @HttpCode(200)
  async send(@Param('id', ParseUUIDPipe) transferId: string) {
    const transfer = await must('stock_transfers', transferId);
    assertBranch(transfer.from_branch_id);
    await transition(transferId, 'draft', { status: 'in_transit', sent_at: new Date() });
    for (const item of (await loadTransfer(transferId)).stock_transfer_items) {
      await this.stock.remove({
        branchId: transfer.from_branch_id,
        productId: item.product_id,
        lotId: item.lot_id,
        quantity: item.quantity_sent,
        type: 'transfer_out',
        referenceType: 'stock_transfer',
        referenceId: transferId,
      });
    }
    return loadTransfer(transferId);
  }

  @Perm('inventory:write', { anyBranch: true })
  @Post(':id/receive')
  @HttpCode(200)
  async receive(@Param('id', ParseUUIDPipe) transferId: string, @Body({ schema: receiveSchema }) body: z.infer<typeof receiveSchema>) {
    const transfer = await must('stock_transfers', transferId);
    assertBranch(transfer.to_branch_id);
    await transition(transferId, 'in_transit', { status: 'received', received_at: new Date(), received_by: auth().userId });
    const { stock_transfer_items: items } = await loadTransfer(transferId);
    const received = new Map(body.items?.map((i) => [i.item_id, i.quantity_received]));
    for (const key of received.keys()) {
      if (!items.some((i) => i.id === key)) throw new BadRequestException('The item does not belong to the transfer');
    }
    for (const item of items) {
      const amount = received.get(item.id) ?? item.quantity_sent;
      if (amount.gt(item.quantity_sent)) throw new BadRequestException('Cannot receive more than was sent');
      await db().stock_transfer_items.update({ where: { id: item.id }, data: { quantity_received: amount } });
      if (amount.isZero()) continue;
      await this.stock.add(
        {
          branchId: transfer.to_branch_id,
          productId: item.product_id,
          lotId: item.lot_id,
          quantity: amount,
          type: 'transfer_in',
          referenceType: 'stock_transfer',
          referenceId: transferId,
        },
        await this.sentCost(transferId, item),
      );
    }
    return loadTransfer(transferId);
  }

  @Perm('inventory:write', { anyBranch: true })
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param('id', ParseUUIDPipe) transferId: string) {
    const transfer = await must('stock_transfers', transferId);
    assertBranch(transfer.from_branch_id);
    if (transfer.status !== 'in_transit') {
      await transition(transferId, 'draft', { status: 'cancelled' });
      return loadTransfer(transferId);
    }
    await transition(transferId, 'in_transit', { status: 'cancelled' });
    for (const item of (await loadTransfer(transferId)).stock_transfer_items) {
      await this.stock.add(
        {
          branchId: transfer.from_branch_id,
          productId: item.product_id,
          lotId: item.lot_id,
          quantity: item.quantity_sent,
          type: 'transfer_in',
          referenceType: 'stock_transfer',
          referenceId: transferId,
          reason: 'Transfer cancelled',
        },
        await this.sentCost(transferId, item),
      );
    }
    return loadTransfer(transferId);
  }

  private async sentCost(transferId: string, item: { product_id: string; lot_id: string | null }) {
    const out = await db().stock_movements.findFirst({
      where: { reference_id: transferId, type: 'transfer_out', product_id: item.product_id, lot_id: item.lot_id },
    });
    return out?.unit_cost ?? new Decimal(0);
  }
}

@Module({ controllers: [StockController, TransfersController], providers: [StockService], exports: [StockService] })
export class InventoryModule {}
