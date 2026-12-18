import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { auth, db, hasPermission, must, nextNumber } from '../common/db.js';
import { Decimal, lineTotals, round2 } from '../common/domain.js';
import { fullName, lotInfo, nameOnly, presentationInfo, statusHistory } from '../common/includes.js';
import { StockService } from './stock.service.js';

export interface SaleInput {
  branch_id: string;
  customer_id?: string | null;
  cash_session_id?: string | null;
  items: { presentation_id: string; quantity: Decimal; discount?: Decimal; prescription_item_id?: string | null }[];
}
export interface PaymentInput {
  method: 'cash' | 'card' | 'bank_transfer' | 'insurance' | 'credit' | 'other';
  amount: Decimal;
  reference?: string | null;
}

export type OrderStatus = 'requested' | 'in_review' | 'approved' | 'ready' | 'completed' | 'cancelled';
/** Manual steps of a request and the states each one can come from. */
export const ORDER_STEPS: Record<'in_review' | 'approved' | 'ready', OrderStatus[]> = {
  in_review: ['requested'],
  approved: ['requested', 'in_review'],
  ready: ['approved'],
};

const zero = () => new Decimal(0);
const sum = (values: Decimal[]) => values.reduce((a, b) => a.plus(b), zero());

@Injectable()
export class SalesService {
  constructor(private readonly stock: StockService) {}

  load(saleId: string) {
    return db().sales.findFirstOrThrow({
      where: { id: saleId },
      include: {
        branches: nameOnly,
        customers: fullName,
        users: fullName,
        payments: true,
        order_status_history: statusHistory,
        sale_items: {
          include: { product_presentations: presentationInfo, sale_item_lots: { include: { product_lots: lotInfo } } },
        },
      },
    });
  }

  async createDraft(input: SaleInput, isRequest = false) {
    const { tenantId, userId } = auth();
    await must('branches', input.branch_id, true);
    if (input.customer_id) await must('customers', input.customer_id, true);
    if (input.cash_session_id) await this.openSession(input.cash_session_id, input.branch_id);
    const { lines, totals } = await this.priceLines(input.branch_id, input.items);

    const number = await nextNumber('sales', { branch_id: input.branch_id }, 'V', `sales:${input.branch_id}`);
    const sale = await db().sales.create({
      data: {
        tenant_id: tenantId,
        user_id: userId,
        branch_id: input.branch_id,
        customer_id: input.customer_id ?? null,
        cash_session_id: input.cash_session_id ?? null,
        number,
        is_request: isRequest,
        ...totals,
      },
    });
    for (const line of lines) await db().sale_items.create({ data: { ...line, sale_id: sale.id } });
    if (isRequest) await this.record(sale.id, 'requested');
    return sale.id;
  }

  async updateDraft(saleId: string, input: { customer_id?: string | null; items: SaleInput['items'] }) {
    // Locks the row, so an edit cannot interleave with an approval of the same draft.
    const locked = await db().sales.updateMany({ where: { id: saleId, status: 'draft' }, data: { updated_at: new Date() } });
    if (!locked.count) throw new ConflictException('Only draft sales can be edited');
    if (input.customer_id) await must('customers', input.customer_id, true);
    const sale = await db().sales.findFirstOrThrow({ where: { id: saleId } });
    const { lines, totals } = await this.priceLines(sale.branch_id, input.items);

    // Hard delete: a draft has no stock, lots or payments hanging from its lines.
    await db().sale_items.deleteMany({ where: { sale_id: saleId } });
    for (const line of lines) await db().sale_items.create({ data: { ...line, sale_id: saleId } });
    await db().sales.update({ where: { id: saleId }, data: { customer_id: input.customer_id, ...totals } });
    // An approval covers the lines that were reviewed: editing them sends the request back to review.
    if (sale.order_status === 'approved' || sale.order_status === 'ready') await this.record(saleId, 'in_review');
  }

  async cancelDraft(saleId: string) {
    const cancelled = await db().sales.updateMany({ where: { id: saleId, status: 'draft' }, data: { status: 'voided' } });
    if (!cancelled.count) throw new ConflictException('Only draft sales can be cancelled');
    await this.recordCancellation(saleId);
  }

  async advance(saleId: string, status: keyof typeof ORDER_STEPS) {
    const moved = await db().sales.updateMany({
      where: { id: saleId, status: 'draft', order_status: { in: ORDER_STEPS[status] } },
      data: { updated_at: new Date() },
    });
    if (!moved.count) throw new ConflictException(`The sale is not a request that can move to ${status}`);
    await this.record(saleId, status);
  }

  private async record(saleId: string, status: OrderStatus) {
    await db().sales.update({ where: { id: saleId }, data: { order_status: status } });
    await db().order_status_history.create({
      data: { tenant_id: auth().tenantId, sale_id: saleId, status, changed_by: auth().userId },
    });
  }

  private async recordCancellation(saleId: string) {
    const sale = await db().sales.findFirstOrThrow({ where: { id: saleId } });
    if (sale.is_request) await this.record(saleId, 'cancelled');
  }

  private async priceLines(branchId: string, requested: SaleInput['items']) {
    const { tenantId } = auth();
    const lines = [];
    for (const item of requested) {
      const presentation = await must('product_presentations', item.presentation_id, true);
      const product = await must('products', presentation.product_id, true);
      if (!product.is_active) throw new ConflictException(`${product.name} is inactive`);
      const override = await db().branch_prices.findFirst({
        where: { branch_id: branchId, presentation_id: presentation.id, deleted_at: null },
      });
      const tax = product.tax_id ? await db().taxes.findFirst({ where: { id: product.tax_id } }) : null;
      const unitPrice: Decimal = override?.sale_price ?? presentation.sale_price;
      const discount = item.discount ?? zero();
      if (discount.gt(0) && !hasPermission('sales:discount', branchId)) {
        throw new ForbiddenException('You are not allowed to apply discounts');
      }
      const rate = tax?.rate ?? zero();
      const totals = lineTotals(unitPrice, item.quantity, discount, rate);
      if (totals.net.lt(0)) throw new BadRequestException('The discount exceeds the line amount');
      lines.push({
        ...totals,
        discount,
        data: {
          tenant_id: tenantId,
          presentation_id: presentation.id,
          prescription_item_id: item.prescription_item_id ?? null,
          quantity: item.quantity,
          unit_price: unitPrice,
          discount,
          tax_rate: rate,
          total: totals.total,
        },
      });
    }

    return {
      lines: lines.map((l) => l.data),
      totals: {
        subtotal: sum(lines.map((l) => l.gross)),
        discount_total: sum(lines.map((l) => l.discount)),
        tax_total: sum(lines.map((l) => l.tax)),
        total: sum(lines.map((l) => l.total)),
      },
    };
  }

  async complete(saleId: string, payments: PaymentInput[], cashSessionId?: string | null) {
    const locked = await db().sales.updateMany({
      where: { id: saleId, status: 'draft' },
      data: { status: 'completed', completed_at: new Date(), ...(cashSessionId && { cash_session_id: cashSessionId }) },
    });
    if (!locked.count) throw new ConflictException('Only draft sales can be completed');
    const sale = await this.load(saleId);
    if (sale.is_request && sale.order_status !== 'approved' && sale.order_status !== 'ready') {
      throw new ConflictException('The request must be approved before charging it');
    }

    if (!sum(payments.map((p) => p.amount)).equals(sale.total)) {
      throw new BadRequestException(`Payments must add up to ${sale.total.toFixed(2)}`);
    }
    if (sale.cash_session_id) await this.openSession(sale.cash_session_id, sale.branch_id);
    else if (payments.some((p) => p.method === 'cash')) {
      throw new BadRequestException('Cash payments require an open register');
    }
    await this.checkCredit(sale.customer_id, payments);

    const items = [];
    for (const item of sale.sale_items) {
      const presentation = await must('product_presentations', item.presentation_id, true);
      const product = await must('products', presentation.product_id, true);
      items.push({ item, product, units: item.quantity.mul(presentation.units_per_presentation) });
    }
    items.sort((a, b) => a.product.id.localeCompare(b.product.id));

    for (const { item, product, units } of items) {
      if (product.dispense_type !== 'otc' && !item.prescription_item_id) {
        throw new BadRequestException(`${product.name} requires a prescription`);
      }
      if (item.prescription_item_id) {
        await this.dispense(item.prescription_item_id, product.id, sale.customer_id, units);
      }
      const picks = await this.stock.removeFefo({
        branchId: sale.branch_id,
        productId: product.id,
        quantity: units,
        type: 'sale',
        referenceType: 'sale',
        referenceId: sale.id,
      });
      for (const pick of picks) {
        await db().sale_item_lots.create({
          data: {
            tenant_id: auth().tenantId,
            sale_item_id: item.id,
            lot_id: pick.lotId,
            quantity: pick.quantity,
            unit_cost: pick.unitCost,
          },
        });
      }
    }
    for (const payment of payments) {
      await db().payments.create({ data: { ...payment, sale_id: sale.id, tenant_id: auth().tenantId } });
    }
    if (sale.is_request) await this.record(sale.id, 'completed');
  }

  async void(saleId: string) {
    const sale = await this.load(saleId);
    if (!['draft', 'completed'].includes(sale.status)) {
      throw new ConflictException('The sale cannot be voided (already voided or has returns)');
    }
    const locked = await db().sales.updateMany({ where: { id: saleId, status: sale.status }, data: { status: 'voided' } });
    if (!locked.count) throw new ConflictException('The sale changed, please retry');
    await this.recordCancellation(saleId);
    if (sale.status === 'draft') return;

    if (await db().invoices.count({ where: { sale_id: saleId, status: 'issued' } })) {
      throw new ConflictException('Void the issued invoice first');
    }
    if (sale.cash_session_id) {
      const open = await db().cash_sessions.updateMany({
        where: { id: sale.cash_session_id, status: 'open' },
        data: { updated_at: new Date() },
      });
      if (!open.count) throw new ConflictException('The register is closed: create a return instead');
    }
    for (const item of sale.sale_items) {
      const presentation = await db().product_presentations.findFirstOrThrow({ where: { id: item.presentation_id } });
      for (const lot of item.sale_item_lots) {
        await this.stock.add(
          {
            branchId: sale.branch_id,
            productId: presentation.product_id,
            lotId: lot.lot_id,
            quantity: lot.quantity,
            type: 'sale_return',
            referenceType: 'sale',
            referenceId: saleId,
            reason: 'Void',
          },
          lot.unit_cost,
        );
      }
      if (item.prescription_item_id) {
        await db().prescription_items.update({
          where: { id: item.prescription_item_id },
          data: { quantity_dispensed: { decrement: sum(item.sale_item_lots.map((l) => l.quantity)) } },
        });
      }
    }
    await db().invoices.updateMany({ where: { sale_id: saleId, status: 'pending' }, data: { status: 'voided' } });
  }

  async createReturn(
    saleId: string,
    input: { reason: string; cash_session_id?: string | null; items: { sale_item_lot_id: string; quantity: Decimal; restock: boolean }[] },
  ) {
    const sale = await this.load(saleId);
    const locked = await db().sales.updateMany({
      where: { id: saleId, status: { in: ['completed', 'partially_returned'] } },
      data: { updated_at: new Date() },
    });
    if (!locked.count) throw new ConflictException('The sale does not accept returns');
    if (input.cash_session_id) await this.openSession(input.cash_session_id, sale.branch_id);

    const { tenantId, userId } = auth();
    const header = await db().sale_returns.create({
      data: {
        tenant_id: tenantId,
        user_id: userId,
        sale_id: saleId,
        cash_session_id: input.cash_session_id ?? null,
        reason: input.reason,
        total: zero(),
      },
    });
    const today = await this.stock.today();
    let total = zero();

    for (const request of input.items) {
      const item = sale.sale_items.find((i) => i.sale_item_lots.some((l) => l.id === request.sale_item_lot_id));
      const lot = item?.sale_item_lots.find((l) => l.id === request.sale_item_lot_id);
      if (!item || !lot) throw new BadRequestException('The lot does not belong to the sale');

      const previous = await db().sale_return_items.findMany({
        where: { sale_item_lot_id: { in: item.sale_item_lots.map((l) => l.id) } },
      });
      const returnedOfLot = sum(previous.filter((p) => p.sale_item_lot_id === lot.id).map((p) => p.quantity));
      if (returnedOfLot.plus(request.quantity).gt(lot.quantity)) {
        throw new ConflictException('Returning more than was sold');
      }
      const sold = sum(item.sale_item_lots.map((l) => l.quantity));
      const returnedUnits = sum(previous.map((p) => p.quantity));
      const refunded = sum(previous.map((p) => p.amount));
      const refund = returnedUnits.plus(request.quantity).equals(sold)
        ? item.total.minus(refunded)
        : round2(item.total.mul(request.quantity).div(sold));

      await db().sale_return_items.create({
        data: {
          tenant_id: tenantId,
          sale_return_id: header.id,
          sale_item_lot_id: lot.id,
          quantity: request.quantity,
          amount: refund,
          restock: request.restock,
        },
      });
      total = total.plus(refund);

      if (request.restock) {
        const presentation = await db().product_presentations.findFirstOrThrow({ where: { id: item.presentation_id } });
        const batch = lot.lot_id ? await db().product_lots.findFirst({ where: { id: lot.lot_id } }) : null;
        if (batch?.expiry_date && batch.expiry_date < today) {
          throw new ConflictException('The lot expired: return with restock=false');
        }
        await this.stock.add(
          {
            branchId: sale.branch_id,
            productId: presentation.product_id,
            lotId: lot.lot_id,
            quantity: request.quantity,
            type: 'sale_return',
            referenceType: 'sale_return',
            referenceId: header.id,
          },
          lot.unit_cost,
        );
      }
    }

    await db().sale_returns.update({ where: { id: header.id }, data: { total } });
    const allReturned = await db().sale_return_items.aggregate({
      where: { sale_returns: { sale_id: saleId } },
      _sum: { quantity: true },
    });
    const allSold = sum(sale.sale_items.flatMap((i) => i.sale_item_lots.map((l) => l.quantity)));
    await db().sales.update({
      where: { id: saleId },
      data: { status: allReturned._sum.quantity!.equals(allSold) ? 'returned' : 'partially_returned' },
    });
    return db().sale_returns.findFirstOrThrow({ where: { id: header.id }, include: { sale_return_items: true } });
  }

  async openSession(sessionId: string, branchId: string) {
    const session = await must('cash_sessions', sessionId, true);
    const register = await db().cash_registers.findFirstOrThrow({ where: { id: session.cash_register_id } });
    if (register.branch_id !== branchId) throw new BadRequestException('The register belongs to another branch');
    const open = await db().cash_sessions.updateMany({
      where: { id: sessionId, status: 'open' },
      data: { updated_at: new Date() },
    });
    if (!open.count) throw new ConflictException('The register is closed');
  }

  private async dispense(itemId: string, productId: string, customerId: string | null, units: Decimal) {
    const item = await must('prescription_items', itemId, true);
    const prescription = await must('prescriptions', item.prescription_id, true);
    if (item.product_id !== productId) throw new BadRequestException('The prescription is for another product');
    if (!customerId || prescription.customer_id !== customerId) {
      throw new BadRequestException('The prescription must belong to the sale customer');
    }
    if (prescription.expires_at && prescription.expires_at < (await this.stock.today())) {
      throw new ConflictException('The prescription has expired');
    }
    const updated = await db().prescription_items.updateMany({
      where: { id: itemId, quantity_dispensed: { lte: item.quantity_prescribed.minus(units) } },
      data: { quantity_dispensed: { increment: units } },
    });
    if (!updated.count) throw new ConflictException('The quantity exceeds what is left on the prescription');
  }

  private async checkCredit(customerId: string | null, payments: PaymentInput[]) {
    const requested = sum(payments.filter((p) => p.method === 'credit').map((p) => p.amount));
    if (requested.isZero()) return;
    if (!customerId) throw new BadRequestException('Credit sales require a customer');
    await db().customers.updateMany({ where: { id: customerId }, data: { updated_at: new Date() } });
    const customer = await must('customers', customerId);
    const used = await db().payments.aggregate({
      where: { method: 'credit', sales: { customer_id: customerId, status: { in: ['completed', 'partially_returned'] } } },
      _sum: { amount: true },
    });
    if ((used._sum.amount ?? zero()).plus(requested).gt(customer.credit_limit)) {
      throw new ConflictException('Exceeds the customer credit limit');
    }
  }
}
