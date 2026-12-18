import type { Row } from '../../core/api/api.service';
import type { Context, DetailSpec, Field, Resource, Values } from '../../shared/model';
import { read } from '../../shared/values';
import { column, crud, field, lookups, reference, required } from './common';

export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'insurance', 'credit', 'other'] as const;

export async function saleDetail({ api }: Context, row: Row): Promise<DetailSpec> {
  const record = await api.get<Row>(`/sales/${row.id}`);
  return {
    record,
    summary: [
      column('number'), column('created_at', 'datetime'), column('branches.name', 'text', 'branch'),
      column('customers.full_name', 'text', 'customer'), column('users.full_name', 'text', 'user'),
      column('subtotal', 'money'), column('discount_total', 'money'), column('tax_total', 'money'), column('total', 'money'),
    ],
    tables: [
      {
        title: 'items',
        columns: [
          column('product_presentations.products.name', 'text', 'product'),
          column('product_presentations.name', 'text', 'presentation'),
          column('quantity', 'number'), column('unit_price', 'money'), column('total', 'money'),
        ],
        rows: record['sale_items'] as Values[],
      },
      { title: 'payments', columns: [column('method', 'enum'), column('amount', 'money')], rows: record['payments'] as Values[] },
    ],
  };
}

const paymentLines: Field = required('payments', 'lines', {
  fields: [required('method', 'select', { options: PAYMENT_METHODS }), required('amount', 'decimal'), field('reference')],
});

const is = (...statuses: string[]) => (row: Row) => statuses.includes(String(row['status']));

const orderStep = (id: string, icon: string, status: string, from: string[]) => ({
  id,
  icon,
  permission: 'sales:write',
  visible: (row: Row) => row['status'] === 'draft' && from.includes(String(row['order_status'])),
  run: ({ api }: Context, _: Values, row: Row) => api.post(`/sales/${row.id}/status`, { status }),
});

const orderSteps = [
  orderStep('start_review', 'manage_search', 'in_review', ['requested']),
  orderStep('approve', 'thumb_up', 'approved', ['requested', 'in_review']),
  orderStep('mark_ready', 'shopping_bag', 'ready', ['approved']),
];

/** A customer order can only be charged once it has been approved. */
const chargeable = (row: Row) =>
  row['status'] === 'draft' && (!row['is_request'] || ['approved', 'ready'].includes(String(row['order_status'])));

export const sales: Resource = {
  id: 'sales',
  endpoint: '/sales',
  params: ({ branchId }) => ({ branch_id: branchId }),
  columns: [
    column('number'), column('created_at', 'datetime'), column('customers.full_name', 'text', 'customer'),
    column('users.full_name', 'text', 'user'), column('total', 'money'), column('status', 'enum'), column('order_status', 'enum'),
  ],
  rowActions: [
    { id: 'view', icon: 'visibility', permission: 'sales:read', show: saleDetail },
    ...orderSteps,
    {
      id: 'complete',
      icon: 'payments',
      permission: 'sales:write',
      visible: chargeable,
      form: ({ branchId }, row) => ({
        fields: [reference('cash_session_id', lookups.openSession(branchId), { required: false, label: 'cash_session' }), paymentLines],
        value: { payments: [{ method: 'cash', amount: Number(row['total']).toFixed(2) }] },
      }),
      run: ({ api }, values, row) => api.post(`/sales/${row.id}/complete`, values),
    },
    {
      id: 'return',
      icon: 'assignment_return',
      permission: 'sales:return',
      visible: is('completed', 'partially_returned'),
      form: async ({ api, branchId }, row) => {
        const sale = await api.get<Row>(`/sales/${row.id}`);
        return {
          fields: [
            required('reason'),
            reference('cash_session_id', lookups.openSession(branchId), { required: false, label: 'refund_register' }),
            required('items', 'lines', {
              fields: [
                field('sale_item_lot_id', 'hidden'),
                field('product', 'text', { readonly: true }),
                required('quantity', 'decimal', { label: 'units' }),
                field('restock', 'boolean'),
              ],
            }),
          ],
          value: {
            items: (sale['sale_items'] as Row[]).flatMap((item) =>
              (item['sale_item_lots'] as Row[]).map((lot) => ({
                sale_item_lot_id: lot.id,
                product: `${read(item, 'product_presentations.products.name')} · ${read(lot, 'product_lots.lot_number') ?? '—'}`,
                quantity: lot['quantity'],
                restock: true,
              })),
            ),
          },
        };
      },
      run: ({ api }, values, row) =>
        api.post(`/sales/${row.id}/returns`, {
          ...values,
          items: (values['items'] as Values[]).map(({ product: _, ...line }) => line),
        }),
    },
    {
      id: 'invoice',
      icon: 'receipt_long',
      permission: 'invoices:write',
      visible: is('completed', 'partially_returned', 'returned'),
      form: () => ({ fields: [required('document_type'), field('series')] }),
      run: ({ api }, values, row) => api.post('/invoices', { ...values, sale_id: row.id, fiscal_data: {} }),
    },
    {
      id: 'void',
      icon: 'block',
      permission: 'sales:void',
      danger: true,
      visible: is('draft', 'completed'),
      run: ({ api }, _, row) => api.post(`/sales/${row.id}/void`),
    },
  ],
};

const invoiceStatus = (id: string, icon: string, status: string, from: string[]) => ({
  id,
  icon,
  permission: 'invoices:write',
  danger: status !== 'issued',
  visible: is(...from),
  run: ({ api }: Context, _: Values, row: Row) => api.patch(`/invoices/${row.id}/status`, { status }),
});

export const invoices: Resource = {
  id: 'invoices',
  endpoint: '/invoices',
  columns: [
    column('number'), column('sales.number', 'text', 'sale'), column('document_type'),
    column('status', 'enum'), column('issued_at', 'datetime'),
  ],
  rowActions: [
    invoiceStatus('issue', 'check_circle', 'issued', ['pending']),
    invoiceStatus('reject', 'cancel', 'rejected', ['pending']),
    invoiceStatus('void', 'block', 'voided', ['pending', 'issued']),
  ],
};

export const customers = crud({
  id: 'customers',
  endpoint: '/customers',
  permission: 'customers',
  global: false,
  search: true,
  columns: [column('full_name'), column('document_number'), column('phone'), column('credit_limit', 'money')],
  fields: [
    required('full_name'), field('document_type'), field('document_number'), field('tax_id'), field('email', 'email'),
    field('phone'), field('address'), field('birth_date', 'date'), field('credit_limit', 'decimal'),
  ],
});

export const prescriptions: Resource = {
  id: 'prescriptions',
  endpoint: '/prescriptions',
  columns: [
    column('customers.full_name', 'text', 'customer'), column('doctor_name'), column('number'),
    column('issued_at', 'date'), column('expires_at', 'date'),
  ],
  actions: [
    {
      id: 'create',
      icon: 'add',
      permission: 'prescriptions:write',
      form: () => ({
        fields: [
          reference('customer_id', lookups.customer),
          required('doctor_name'),
          required('doctor_license'),
          field('number'),
          required('issued_at', 'date'),
          field('expires_at', 'date'),
          required('items', 'lines', {
            fields: [reference('product_id', lookups.product), required('quantity_prescribed', 'decimal'), field('instructions')],
          }),
        ],
      }),
      run: ({ api }, values) => api.post('/prescriptions', values),
    },
  ],
  rowActions: [
    {
      id: 'view',
      icon: 'visibility',
      permission: 'prescriptions:read',
      show: async ({ api }, row) => {
        const record = await api.get<Row>(`/prescriptions/${row.id}`);
        return {
          record,
          summary: [column('customers.full_name', 'text', 'customer'), column('doctor_name'), column('doctor_license'), column('expires_at', 'date')],
          tables: [
            {
              title: 'items',
              columns: [
                column('products.name', 'text', 'product'), column('quantity_prescribed', 'number'),
                column('quantity_dispensed', 'number'), column('instructions'),
              ],
              rows: record['prescription_items'] as Values[],
            },
          ],
        };
      },
    },
    {
      id: 'delete',
      icon: 'delete',
      permission: 'prescriptions:write',
      danger: true,
      run: ({ api }, _, row) => api.delete(`/prescriptions/${row.id}`),
    },
  ],
};

export const cashSessions: Resource = {
  id: 'cash_sessions',
  endpoint: '/cash-sessions',
  params: ({ branchId }) => ({ branch_id: branchId }),
  columns: [
    column('cash_registers.name', 'text', 'cash_register'), column('opened_by_user.full_name', 'text', 'user'),
    column('status', 'enum'), column('opened_at', 'datetime'), column('opening_amount', 'money'),
    column('expected_amount', 'money'), column('counted_amount', 'money'),
  ],
  actions: [
    {
      id: 'open_register',
      icon: 'point_of_sale',
      permission: 'cash:write',
      form: ({ branchId }) => ({
        fields: [reference('cash_register_id', lookups.register(branchId), { label: 'cash_register' }), required('opening_amount', 'decimal')],
      }),
      run: ({ api }, values) => api.post('/cash-sessions', values),
    },
  ],
  rowActions: [
    {
      id: 'view',
      icon: 'visibility',
      permission: 'cash:read',
      show: async ({ api }, row) => {
        const record = await api.get<Row>(`/cash-sessions/${row.id}`);
        return {
          record,
          summary: [column('opening_amount', 'money'), column('expected_amount', 'money'), column('counted_amount', 'money'), column('status', 'enum')],
          tables: [
            {
              title: 'cash_movements',
              columns: [column('created_at', 'datetime'), column('amount', 'money'), column('reason'), column('users.full_name', 'text', 'user')],
              rows: record['cash_movements'] as Values[],
            },
          ],
        };
      },
    },
    {
      id: 'cash_movement',
      icon: 'swap_vert',
      permission: 'cash:write',
      visible: is('open'),
      form: () => ({ fields: [required('amount', 'decimal', { label: 'signed_amount' }), required('reason')] }),
      run: ({ api }, values, row) => api.post(`/cash-sessions/${row.id}/movements`, values),
    },
    {
      id: 'close_register',
      icon: 'lock',
      permission: 'cash:write',
      visible: is('open'),
      form: () => ({ fields: [required('counted_amount', 'decimal')] }),
      run: ({ api }, values, row) => api.post(`/cash-sessions/${row.id}/close`, values),
    },
  ],
};

/** Orders placed by customers: no stock moves and nothing is paid until they are collected. */
export const orderRequests: Resource = {
  id: 'order_requests',
  endpoint: '/sales',
  params: ({ branchId }) => ({ branch_id: branchId, is_request: 'true' }),
  columns: [
    column('number'), column('created_at', 'datetime'), column('users.full_name', 'text', 'customer'),
    column('total', 'money'), column('order_status', 'enum'),
  ],
  rowActions: [
    { id: 'view', icon: 'visibility', permission: 'sales:read', show: saleDetail },
    ...orderSteps,
    {
      id: 'collect',
      icon: 'payments',
      permission: 'sales:write',
      visible: (row) => row['status'] === 'draft' && ['approved', 'ready'].includes(String(row['order_status'])),
      form: ({ branchId }, row) => ({
        fields: [reference('cash_session_id', lookups.openSession(branchId), { required: false, label: 'cash_session' }), paymentLines],
        value: { payments: [{ method: 'cash', amount: Number(row['total']).toFixed(2) }] },
      }),
      run: ({ api }, values, row) => api.post(`/sales/${row.id}/complete`, values),
    },
    {
      id: 'cancel_order',
      icon: 'block',
      permission: 'sales:write',
      danger: true,
      visible: (row) => row['status'] === 'draft',
      run: ({ api }, _, row) => api.post(`/sales/${row.id}/cancel`),
    },
  ],
};
