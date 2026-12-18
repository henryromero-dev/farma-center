import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { assertBranch, auth, branchWhere, db, must, nextNumber, page } from '../common/db.js';
import { Decimal } from '../common/domain.js';
import { amount, date, id, paging, Perm, quantity, signedAmount, text } from '../common/http.js';
import { fullName, nameOnly, presentationInfo, statusHistory } from '../common/includes.js';
import { InventoryModule } from './inventory.js';
import { SalesService } from './sales.service.js';

const prescriptionSchema = z.strictObject({
  customer_id: id,
  doctor_name: text,
  doctor_license: text,
  number: text.nullish(),
  issued_at: date,
  expires_at: date.nullish(),
  attachment_url: z.url().nullish(),
  items: z
    .array(z.strictObject({ product_id: id, quantity_prescribed: quantity, instructions: text.nullish() }))
    .min(1)
    .max(50),
});

const loadPrescription = (prescriptionId: string) =>
  db().prescriptions.findFirstOrThrow({
    where: { id: prescriptionId },
    include: { customers: fullName, prescription_items: { where: { deleted_at: null }, include: { products: nameOnly } } },
  });

@Controller('prescriptions')
class PrescriptionsController {
  @Perm('prescriptions:read', { anyBranch: true })
  @Get()
  list(@Query({ schema: z.object({ ...paging, customer_id: id.optional() }) }) q: any) {
    return page('prescriptions', { deleted_at: null, customer_id: q.customer_id }, q, { include: { customers: fullName } });
  }

  @Perm('prescriptions:read', { anyBranch: true })
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) prescriptionId: string) {
    await must('prescriptions', prescriptionId);
    return loadPrescription(prescriptionId);
  }

  @Perm('prescriptions:write', { anyBranch: true })
  @Post()
  async create(@Body({ schema: prescriptionSchema }) body: z.infer<typeof prescriptionSchema>) {
    await must('customers', body.customer_id, true);
    const tenant_id = auth().tenantId;
    const { items, ...data } = body;
    const prescription = await db().prescriptions.create({ data: { ...data, tenant_id } });
    for (const item of items) {
      await must('products', item.product_id, true);
      await db().prescription_items.create({ data: { ...item, tenant_id, prescription_id: prescription.id } });
    }
    return loadPrescription(prescription.id);
  }

  @Perm('prescriptions:write', { anyBranch: true })
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) prescriptionId: string) {
    await must('prescriptions', prescriptionId);
    if (await db().prescription_items.count({ where: { prescription_id: prescriptionId, quantity_dispensed: { gt: 0 } } })) {
      throw new ConflictException('The prescription already has dispensed products');
    }
    await db().prescriptions.update({ where: { id: prescriptionId }, data: { deleted_at: new Date() } });
  }
}

const openSchema = z.strictObject({ cash_register_id: id, opening_amount: amount });
const movementSchema = z.strictObject({ amount: signedAmount, reason: text });
const closeSchema = z.strictObject({ counted_amount: amount });

async function sessionBranch(sessionId: string) {
  const session = await must('cash_sessions', sessionId);
  const register = await db().cash_registers.findFirstOrThrow({ where: { id: session.cash_register_id } });
  assertBranch(register.branch_id);
  return session;
}

async function expectedAmount(sessionId: string, opening: Decimal) {
  const sales = await db().payments.aggregate({
    where: { method: 'cash', sales: { cash_session_id: sessionId, status: { not: 'voided' } } },
    _sum: { amount: true },
  });
  const moves = await db().cash_movements.aggregate({ where: { cash_session_id: sessionId }, _sum: { amount: true } });
  const refunds = await db().sale_returns.aggregate({ where: { cash_session_id: sessionId }, _sum: { total: true } });
  return opening
    .plus(sales._sum.amount ?? 0)
    .plus(moves._sum.amount ?? 0)
    .minus(refunds._sum.total ?? 0);
}

async function sessionDetail(sessionId: string) {
  const session = await db().cash_sessions.findFirstOrThrow({
    where: { id: sessionId },
    include: {
      cash_movements: { include: { users: fullName } },
      cash_registers: { select: { name: true, branch_id: true, branches: nameOnly } },
      opened_by_user: fullName,
    },
  });
  if (session.status === 'open') session.expected_amount = await expectedAmount(sessionId, session.opening_amount);
  return session;
}

@Controller('cash-sessions')
class CashController {
  @Perm('cash:read', { anyBranch: true })
  @Get()
  list(@Query({ schema: z.object({ ...paging, branch_id: id.optional() }) }) q: any) {
    return page('cash_sessions', { deleted_at: null, cash_registers: { branch_id: branchWhere(q.branch_id) } }, q, {
      include: { cash_registers: { select: { name: true, branch_id: true, branches: nameOnly } }, opened_by_user: fullName },
    });
  }

  @Perm('cash:read', { anyBranch: true })
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) sessionId: string) {
    await sessionBranch(sessionId);
    return sessionDetail(sessionId);
  }

  @Perm('cash:write', { anyBranch: true })
  @Post()
  async open(@Body({ schema: openSchema }) body: z.infer<typeof openSchema>) {
    const register = await must('cash_registers', body.cash_register_id, true);
    assertBranch(register.branch_id);
    if (!register.is_active) throw new ConflictException('The register is inactive');
    if (await db().cash_sessions.count({ where: { cash_register_id: register.id, status: 'open' } })) {
      throw new ConflictException('The register already has an open session');
    }
    return db().cash_sessions.create({
      data: { ...body, tenant_id: auth().tenantId, opened_by: auth().userId, opened_at: new Date() },
    });
  }

  @Perm('cash:write', { anyBranch: true })
  @Post(':id/movements')
  async move(@Param('id', ParseUUIDPipe) sessionId: string, @Body({ schema: movementSchema }) body: z.infer<typeof movementSchema>) {
    const session = await sessionBranch(sessionId);
    const open = await db().cash_sessions.updateMany({ where: { id: sessionId, status: 'open' }, data: { updated_at: new Date() } });
    if (!open.count) throw new ConflictException('The register is closed');
    if ((await expectedAmount(sessionId, session.opening_amount)).plus(body.amount).lt(0)) {
      throw new ConflictException('Not enough cash in the register');
    }
    return db().cash_movements.create({
      data: { ...body, tenant_id: auth().tenantId, cash_session_id: sessionId, user_id: auth().userId },
    });
  }

  @Perm('cash:write', { anyBranch: true })
  @Post(':id/close')
  @HttpCode(200)
  async close(@Param('id', ParseUUIDPipe) sessionId: string, @Body({ schema: closeSchema }) body: z.infer<typeof closeSchema>) {
    const session = await sessionBranch(sessionId);
    const closed = await db().cash_sessions.updateMany({
      where: { id: sessionId, status: 'open' },
      data: { status: 'closed', closed_at: new Date(), closed_by: auth().userId, counted_amount: body.counted_amount },
    });
    if (!closed.count) throw new ConflictException('The register is already closed');
    await db().cash_sessions.update({
      where: { id: sessionId },
      data: { expected_amount: await expectedAmount(sessionId, session.opening_amount) },
    });
    return sessionDetail(sessionId);
  }
}

const payment = z.strictObject({
  method: z.enum(['cash', 'card', 'bank_transfer', 'insurance', 'credit', 'other']),
  amount: amount.refine((v) => v.gt(0), 'Must be greater than zero'),
  reference: text.nullish(),
});
const saleSchema = z.strictObject({
  branch_id: id,
  customer_id: id.nullish(),
  cash_session_id: id.nullish(),
  draft: z.boolean().optional(),
  items: z
    .array(
      z.strictObject({
        presentation_id: id,
        quantity,
        discount: amount.optional(),
        prescription_item_id: id.nullish(),
      }),
    )
    .min(1)
    .max(100),
  payments: z.array(payment).max(10).optional(),
});
const draftUpdateSchema = saleSchema.pick({ customer_id: true, items: true });
const orderStatusSchema = z.strictObject({ status: z.enum(['in_review', 'approved', 'ready']) });
const orderSchema = z.strictObject({
  branch_id: id,
  items: z.array(z.strictObject({ presentation_id: id, quantity })).min(1).max(100),
});
const completeSchema = z.strictObject({ cash_session_id: id.nullish(), payments: z.array(payment).max(10) });
const returnSchema = z.strictObject({
  reason: text,
  cash_session_id: id.nullish(),
  items: z
    .array(z.strictObject({ sale_item_lot_id: id, quantity, restock: z.boolean() }))
    .min(1)
    .max(100),
});
const saleQuery = z.object({
  ...paging,
  branch_id: id.optional(),
  customer_id: id.optional(),
  status: z.enum(['draft', 'completed', 'voided', 'partially_returned', 'returned']).optional(),
  is_request: z.stringbool().optional(),
  order_status: z.enum(['requested', 'in_review', 'approved', 'ready', 'completed', 'cancelled']).optional(),
});
// Explicit columns: clients must not see lots or unit costs.
const orderSelect = {
  id: true,
  number: true,
  status: true,
  order_status: true,
  order_status_history: statusHistory,
  branch_id: true,
  subtotal: true,
  discount_total: true,
  tax_total: true,
  total: true,
  created_at: true,
  completed_at: true,
  branches: nameOnly,
  sale_items: {
    select: {
      presentation_id: true,
      quantity: true,
      unit_price: true,
      tax_rate: true,
      total: true,
      product_presentations: presentationInfo,
    },
  },
};
const ownOrders = () => ({ user_id: auth().userId, is_request: true, deleted_at: null });

@Controller('sales')
class SalesController {
  constructor(private readonly sales: SalesService) {}

  private async guard(saleId: string) {
    assertBranch((await must('sales', saleId)).branch_id);
  }

  @Perm('sales:read', { anyBranch: true })
  @Get()
  list(@Query({ schema: saleQuery }) q: z.infer<typeof saleQuery>) {
    return page(
      'sales',
      {
        deleted_at: null,
        branch_id: branchWhere(q.branch_id),
        customer_id: q.customer_id,
        status: q.status,
        is_request: q.is_request,
        order_status: q.order_status,
      },
      q,
      { include: { branches: nameOnly, customers: fullName, users: fullName } },
    );
  }

  @Perm('sales:read', { anyBranch: true })
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) saleId: string) {
    await this.guard(saleId);
    return this.sales.load(saleId);
  }

  @Perm('sales:write', { anyBranch: true })
  @Post()
  async create(@Body({ schema: saleSchema }) body: z.infer<typeof saleSchema>) {
    assertBranch(body.branch_id);
    const { draft, payments, ...input } = body;
    if (draft && payments?.length) throw new BadRequestException('A draft takes no payments');
    const saleId = await this.sales.createDraft(input);
    if (!draft) await this.sales.complete(saleId, payments ?? []);
    return this.sales.load(saleId);
  }

  @Perm('sales:write', { anyBranch: true })
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) saleId: string, @Body({ schema: draftUpdateSchema }) body: z.infer<typeof draftUpdateSchema>) {
    await this.guard(saleId);
    await this.sales.updateDraft(saleId, body);
    return this.sales.load(saleId);
  }

  @Perm('sales:write', { anyBranch: true })
  @Post(':id/status')
  @HttpCode(200)
  async setStatus(@Param('id', ParseUUIDPipe) saleId: string, @Body({ schema: orderStatusSchema }) body: z.infer<typeof orderStatusSchema>) {
    await this.guard(saleId);
    await this.sales.advance(saleId, body.status);
    return this.sales.load(saleId);
  }

  @Perm('sales:write', { anyBranch: true })
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param('id', ParseUUIDPipe) saleId: string) {
    await this.guard(saleId);
    await this.sales.cancelDraft(saleId);
    return this.sales.load(saleId);
  }

  @Perm('sales:write', { anyBranch: true })
  @Post(':id/complete')
  @HttpCode(200)
  async complete(@Param('id', ParseUUIDPipe) saleId: string, @Body({ schema: completeSchema }) body: z.infer<typeof completeSchema>) {
    await this.guard(saleId);
    await this.sales.complete(saleId, body.payments, body.cash_session_id);
    return this.sales.load(saleId);
  }

  @Perm('sales:void', { anyBranch: true })
  @Post(':id/void')
  @HttpCode(200)
  async void(@Param('id', ParseUUIDPipe) saleId: string) {
    await this.guard(saleId);
    await this.sales.void(saleId);
    return this.sales.load(saleId);
  }

  @Perm('sales:read', { anyBranch: true })
  @Get(':id/returns')
  async returns(@Param('id', ParseUUIDPipe) saleId: string) {
    await this.guard(saleId);
    return db().sale_returns.findMany({ where: { sale_id: saleId }, include: { sale_return_items: true } });
  }

  @Perm('sales:return', { anyBranch: true })
  @Post(':id/returns')
  async createReturn(@Param('id', ParseUUIDPipe) saleId: string, @Body({ schema: returnSchema }) body: z.infer<typeof returnSchema>) {
    await this.guard(saleId);
    return this.sales.createReturn(saleId, body);
  }
}

@Controller('orders')
class OrdersController {
  constructor(private readonly sales: SalesService) {}

  private load(saleId: string) {
    return db().sales.findFirst({ where: { id: saleId, ...ownOrders() }, select: orderSelect });
  }

  @Perm('orders:read', { anyBranch: true })
  @Get()
  list(@Query({ schema: z.object(paging) }) q: any) {
    return page('sales', ownOrders(), q, { select: orderSelect });
  }

  @Perm('orders:read', { anyBranch: true })
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) saleId: string) {
    const order = await this.load(saleId);
    if (!order) throw new NotFoundException('Not found');
    return order;
  }

  @Perm('orders:write', { anyBranch: true })
  @Post()
  async create(@Body({ schema: orderSchema }) body: z.infer<typeof orderSchema>) {
    assertBranch(body.branch_id);
    return this.load(await this.sales.createDraft(body, true));
  }
}

const invoiceSchema = z.strictObject({
  sale_id: id,
  sale_return_id: id.nullish(),
  document_type: text,
  series: text.nullish(),
  fiscal_data: z.record(z.string(), z.json()),
});
const invoiceStatusSchema = z.strictObject({ status: z.enum(['issued', 'rejected', 'voided']) });
const NEXT: Record<string, string[]> = { pending: ['issued', 'rejected', 'voided'], issued: ['voided'], rejected: [], voided: [] };

@Controller('invoices')
class InvoicesController {
  private async load(invoiceId: string) {
    const invoice = await must('invoices', invoiceId);
    assertBranch((await db().sales.findFirstOrThrow({ where: { id: invoice.sale_id } })).branch_id);
    return invoice;
  }

  @Perm('invoices:read', { anyBranch: true })
  @Get()
  list(@Query({ schema: z.object({ ...paging, sale_id: id.optional() }) }) q: any) {
    return page('invoices', { deleted_at: null, sale_id: q.sale_id, sales: { branch_id: branchWhere() } }, q, {
      include: { sales: { select: { number: true, total: true } } },
    });
  }

  @Perm('invoices:read', { anyBranch: true })
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) invoiceId: string) {
    return this.load(invoiceId);
  }

  @Perm('invoices:write', { anyBranch: true })
  @Post()
  async create(@Body({ schema: invoiceSchema }) body: z.infer<typeof invoiceSchema>) {
    const sale = await must('sales', body.sale_id, true);
    assertBranch(sale.branch_id);
    if (['draft', 'voided'].includes(sale.status)) throw new ConflictException('The sale cannot be invoiced');
    if (body.sale_return_id && (await must('sale_returns', body.sale_return_id, true)).sale_id !== sale.id) {
      throw new BadRequestException('The return belongs to another sale');
    }
    const series = body.series ?? null;
    const number = await nextNumber('invoices', { series }, series ?? 'DOC', `invoices:${series}`);
    const duplicate = await db().invoices.count({
      where: { sale_id: sale.id, sale_return_id: body.sale_return_id ?? null, status: { in: ['pending', 'issued'] } },
    });
    if (duplicate) throw new ConflictException('An active invoice already exists');
    return db().invoices.create({
      data: { ...body, series, number, fiscal_data: body.fiscal_data as object, tenant_id: auth().tenantId },
    });
  }

  @Perm('invoices:write', { anyBranch: true })
  @Patch(':id/status')
  async setStatus(@Param('id', ParseUUIDPipe) invoiceId: string, @Body({ schema: invoiceStatusSchema }) body: z.infer<typeof invoiceStatusSchema>) {
    const invoice = await this.load(invoiceId);
    if (!NEXT[invoice.status].includes(body.status)) throw new ConflictException('Status change not allowed');
    const changed = await db().invoices.updateMany({
      where: { id: invoiceId, status: invoice.status },
      data: { status: body.status, ...(body.status === 'issued' && { issued_at: new Date() }) },
    });
    if (!changed.count) throw new ConflictException('The invoice changed, please retry');
    return this.load(invoiceId);
  }
}

@Module({
  imports: [InventoryModule],
  controllers: [PrescriptionsController, CashController, SalesController, OrdersController, InvoicesController],
  providers: [SalesService],
})
export class SalesModule {}
