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
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { assertBranch, auth, branchWhere, db, must, nextNumber, page } from '../common/db.js';
import { Decimal, round2 } from '../common/domain.js';
import { date, id, money, paging, Perm, quantity, text } from '../common/http.js';
import { fullName, lotInfo, nameOnly, presentationInfo } from '../common/includes.js';
import { InventoryModule } from './inventory.js';
import { StockService } from './stock.service.js';

const orderItem = z.strictObject({ presentation_id: id, quantity, unit_cost: money });
const orderSchema = z.strictObject({
  branch_id: id,
  supplier_id: id,
  expected_date: date.nullish(),
  items: z.array(orderItem).min(1).max(200),
});
const orderUpdateSchema = z
  .strictObject({ supplier_id: id, expected_date: date.nullable(), items: z.array(orderItem).min(1).max(200) })
  .partial();
const receiptSchema = z.strictObject({
  branch_id: id,
  supplier_id: id,
  purchase_order_id: id.nullish(),
  supplier_invoice_number: text.nullish(),
  items: z
    .array(
      z.strictObject({
        presentation_id: id,
        purchase_order_item_id: id.nullish(),
        quantity,
        unit_cost: money,
        lot_number: text.nullish(),
        expiry_date: date.nullish(),
        manufacture_date: date.nullish(),
      }),
    )
    .min(1)
    .max(200),
});
const listQuery = z.object({ ...paging, branch_id: id.optional(), supplier_id: id.optional() });

const total = (items: { quantity: Decimal; unit_cost: Decimal }[]) =>
  items.reduce((sum, i) => sum.plus(round2(i.quantity.mul(i.unit_cost))), new Decimal(0));

async function replaceItems(orderId: string, items: z.infer<typeof orderItem>[]) {
  await db().purchase_order_items.updateMany({
    where: { purchase_order_id: orderId, deleted_at: null },
    data: { deleted_at: new Date() },
  });
  for (const item of items) {
    await must('product_presentations', item.presentation_id, true);
    await db().purchase_order_items.create({
      data: { ...item, purchase_order_id: orderId, tenant_id: auth().tenantId },
    });
  }
}

const loadOrder = (orderId: string) =>
  db().purchase_orders.findFirstOrThrow({
    where: { id: orderId },
    include: {
      suppliers: nameOnly,
      branches: nameOnly,
      purchase_order_items: { where: { deleted_at: null }, include: { product_presentations: presentationInfo } },
    },
  });

@Controller('purchase-orders')
class PurchaseOrdersController {
  @Perm('purchases:read', { anyBranch: true })
  @Get()
  list(@Query({ schema: listQuery }) q: z.infer<typeof listQuery>) {
    return page('purchase_orders', { deleted_at: null, branch_id: branchWhere(q.branch_id), supplier_id: q.supplier_id }, q, {
      include: { suppliers: nameOnly, branches: nameOnly },
    });
  }

  @Perm('purchases:read', { anyBranch: true })
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) orderId: string) {
    assertBranch((await must('purchase_orders', orderId)).branch_id);
    return loadOrder(orderId);
  }

  @Perm('purchases:write', { anyBranch: true })
  @Post()
  async create(@Body({ schema: orderSchema }) body: z.infer<typeof orderSchema>) {
    assertBranch(body.branch_id);
    await must('branches', body.branch_id, true);
    await must('suppliers', body.supplier_id, true);
    const number = await nextNumber('purchase_orders', {}, 'PO', 'purchase_orders');
    const { items, ...data } = body;
    const order = await db().purchase_orders.create({
      data: { ...data, number, total: total(items), created_by: auth().userId, tenant_id: auth().tenantId },
    });
    await replaceItems(order.id, items);
    return loadOrder(order.id);
  }

  @Perm('purchases:write', { anyBranch: true })
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) orderId: string, @Body({ schema: orderUpdateSchema }) body: z.infer<typeof orderUpdateSchema>) {
    assertBranch((await must('purchase_orders', orderId)).branch_id);
    if (body.supplier_id) await must('suppliers', body.supplier_id, true);
    const { items, ...data } = body;
    const changed = await db().purchase_orders.updateMany({
      where: { id: orderId, status: 'draft' },
      data: { ...data, ...(items && { total: total(items) }) },
    });
    if (!changed.count) throw new ConflictException('Only draft orders can be edited');
    if (items) await replaceItems(orderId, items);
    return loadOrder(orderId);
  }

  @Perm('purchases:write', { anyBranch: true })
  @Post(':id/send')
  @HttpCode(200)
  send(@Param('id', ParseUUIDPipe) orderId: string) {
    return this.transition(orderId, ['draft'], 'sent');
  }

  @Perm('purchases:write', { anyBranch: true })
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) orderId: string) {
    return this.transition(orderId, ['draft', 'sent'], 'cancelled');
  }

  private async transition(orderId: string, from: ('draft' | 'sent')[], status: 'sent' | 'cancelled') {
    assertBranch((await must('purchase_orders', orderId)).branch_id);
    const changed = await db().purchase_orders.updateMany({ where: { id: orderId, status: { in: from } }, data: { status } });
    if (!changed.count) throw new ConflictException('The order is not in a valid state for this action');
    return loadOrder(orderId);
  }
}

const loadReceipt = (receiptId: string) =>
  db().goods_receipts.findFirstOrThrow({
    where: { id: receiptId },
    include: {
      suppliers: nameOnly,
      branches: nameOnly,
      users: fullName,
      goods_receipt_items: { include: { product_lots: lotInfo, product_presentations: presentationInfo } },
    },
  });

@Controller('goods-receipts')
class GoodsReceiptsController {
  constructor(private readonly stock: StockService) {}

  @Perm('purchases:read', { anyBranch: true })
  @Get()
  list(@Query({ schema: listQuery }) q: z.infer<typeof listQuery>) {
    return page('goods_receipts', { deleted_at: null, branch_id: branchWhere(q.branch_id), supplier_id: q.supplier_id }, q, {
      include: { suppliers: nameOnly, branches: nameOnly, users: fullName },
    });
  }

  @Perm('purchases:read', { anyBranch: true })
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) receiptId: string) {
    assertBranch((await must('goods_receipts', receiptId)).branch_id);
    return loadReceipt(receiptId);
  }

  @Perm('purchases:write', { anyBranch: true })
  @Post()
  async create(@Body({ schema: receiptSchema }) body: z.infer<typeof receiptSchema>) {
    assertBranch(body.branch_id);
    await must('branches', body.branch_id, true);
    await must('suppliers', body.supplier_id, true);
    const tenant_id = auth().tenantId;

    if (body.purchase_order_id) {
      const order = await must('purchase_orders', body.purchase_order_id, true);
      if (order.branch_id !== body.branch_id || order.supplier_id !== body.supplier_id) {
        throw new BadRequestException('The order belongs to another branch or supplier');
      }
      const locked = await db().purchase_orders.updateMany({
        where: { id: order.id, status: { in: ['sent', 'partial'] } },
        data: { updated_at: new Date() },
      });
      if (!locked.count) throw new ConflictException('The order does not accept receipts');
    }

    const { items, ...header } = body;
    const receipt = await db().goods_receipts.create({
      data: { ...header, tenant_id, received_by: auth().userId, received_at: new Date(), total: total(items) },
    });
    const today = await this.stock.today();

    for (const item of [...items].sort((a, b) => a.presentation_id.localeCompare(b.presentation_id))) {
      const presentation = await must('product_presentations', item.presentation_id, true);
      if (item.expiry_date && item.expiry_date < today) throw new BadRequestException('Cannot receive an expired lot');
      if (item.purchase_order_item_id) {
        const ordered = await must('purchase_order_items', item.purchase_order_item_id, true);
        if (ordered.purchase_order_id !== body.purchase_order_id || ordered.presentation_id !== item.presentation_id) {
          throw new BadRequestException('The item does not match the purchase order');
        }
      } else if (body.purchase_order_id) {
        throw new BadRequestException('Provide purchase_order_item_id on every order item');
      }

      const lotId = await this.stock.resolveLot(presentation.product_id, item);
      await db().goods_receipt_items.create({
        data: {
          tenant_id,
          goods_receipt_id: receipt.id,
          presentation_id: presentation.id,
          purchase_order_item_id: item.purchase_order_item_id ?? null,
          lot_id: lotId,
          quantity: item.quantity,
          unit_cost: item.unit_cost,
        },
      });
      const units = item.quantity.mul(presentation.units_per_presentation);
      await this.stock.add(
        {
          branchId: body.branch_id,
          productId: presentation.product_id,
          lotId,
          quantity: units,
          type: 'purchase',
          referenceType: 'goods_receipt',
          referenceId: receipt.id,
        },
        item.unit_cost.div(presentation.units_per_presentation),
      );
    }

    if (body.purchase_order_id) await this.updateOrderStatus(body.purchase_order_id);
    return loadReceipt(receipt.id);
  }

  private async updateOrderStatus(orderId: string) {
    const ordered = await db().purchase_order_items.findMany({
      where: { purchase_order_id: orderId, deleted_at: null },
      include: { goods_receipt_items: { where: { deleted_at: null } } },
    });
    let complete = true;
    for (const item of ordered) {
      const received = item.goods_receipt_items.reduce((s, r) => s.plus(r.quantity), new Decimal(0));
      if (received.gt(item.quantity)) throw new ConflictException('Receiving more than was ordered');
      if (received.lt(item.quantity)) complete = false;
    }
    await db().purchase_orders.update({ where: { id: orderId }, data: { status: complete ? 'received' : 'partial' } });
  }
}

@Module({ imports: [InventoryModule], controllers: [PurchaseOrdersController, GoodsReceiptsController] })
export class PurchasingModule {}
