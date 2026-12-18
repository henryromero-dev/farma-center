import type { Row } from '../../core/api/api.service';
import type { Context, DetailSpec, Field, Resource, Values } from '../../shared/model';
import { read } from '../../shared/values';
import { column, crud, field, lookups, reference, required } from './common';

export const suppliers = crud({
  id: 'suppliers',
  endpoint: '/suppliers',
  permission: 'purchases',
  search: true,
  columns: [column('name'), column('tax_id'), column('contact_name'), column('phone'), column('is_active', 'boolean')],
  fields: [
    required('name'), field('tax_id'), field('contact_name'), field('email', 'email'), field('phone'),
    field('address'), field('payment_terms_days', 'integer'), field('is_active', 'boolean'),
  ],
});

const orderLines: Field = required('items', 'lines', {
  fields: [reference('presentation_id', lookups.presentation), required('quantity', 'decimal'), required('unit_cost', 'decimal')],
});

const itemName = (item: Row) => `${read(item, 'product_presentations.products.name')} · ${read(item, 'product_presentations.name')}`;

async function detail(endpoint: string, itemsKey: string, { api }: Context, row: Row): Promise<DetailSpec> {
  const record = await api.get<Row>(`${endpoint}/${row.id}`);
  return {
    record,
    summary: [column('suppliers.name', 'text', 'supplier'), column('branches.name', 'text', 'branch'), column('total', 'money')],
    tables: [
      {
        title: 'items',
        columns: [
          column('product_presentations.products.name', 'text', 'product'),
          column('product_presentations.name', 'text', 'presentation'),
          column('quantity', 'number'),
          column('unit_cost', 'money'),
        ],
        rows: record[itemsKey] as Values[],
      },
    ],
  };
}

export const purchaseOrders: Resource = {
  id: 'purchase_orders',
  endpoint: '/purchase-orders',
  params: ({ branchId }) => ({ branch_id: branchId }),
  columns: [
    column('number'), column('suppliers.name', 'text', 'supplier'), column('status', 'enum'),
    column('expected_date', 'date'), column('total', 'money'),
  ],
  actions: [
    {
      id: 'create',
      icon: 'add',
      permission: 'purchases:write',
      screen: 'new_purchase_order',
    },
  ],
  rowActions: [
    { id: 'view', icon: 'visibility', permission: 'purchases:read', show: (c, row) => detail('/purchase-orders', 'purchase_order_items', c, row) },
    {
      id: 'edit',
      icon: 'edit',
      permission: 'purchases:write',
      visible: (row) => row['status'] === 'draft',
      form: async ({ api }, row) => {
        const order = await api.get<Row>(`/purchase-orders/${row.id}`);
        return {
          fields: [reference('supplier_id', lookups.supplier), field('expected_date', 'date'), orderLines],
          value: { ...order, items: order['purchase_order_items'] },
        };
      },
      run: ({ api }, values, row) => api.patch(`/purchase-orders/${row.id}`, values),
    },
    {
      id: 'send',
      icon: 'send',
      permission: 'purchases:write',
      visible: (row) => row['status'] === 'draft',
      run: ({ api }, _, row) => api.post(`/purchase-orders/${row.id}/send`),
    },
    {
      id: 'receive',
      icon: 'inventory',
      permission: 'purchases:write',
      visible: (row) => ['sent', 'partial'].includes(String(row['status'])),
      form: async ({ api }, row) => {
        const order = await api.get<Row>(`/purchase-orders/${row.id}`);
        return {
          fields: [
            field('supplier_invoice_number'),
            required('items', 'lines', {
              fields: [
                field('purchase_order_item_id', 'hidden'),
                field('presentation_id', 'hidden'),
                field('product', 'text', { readonly: true }),
                required('quantity', 'decimal'),
                required('unit_cost', 'decimal'),
                field('lot_number'),
                field('expiry_date', 'date'),
              ],
            }),
          ],
          value: {
            items: (order['purchase_order_items'] as Row[]).map((item) => ({
              purchase_order_item_id: item.id,
              presentation_id: item['presentation_id'],
              product: itemName(item),
              quantity: item['quantity'],
              unit_cost: item['unit_cost'],
            })),
          },
        };
      },
      run: ({ api }, values, row) =>
        api.post('/goods-receipts', {
          ...values,
          branch_id: row['branch_id'],
          supplier_id: row['supplier_id'],
          purchase_order_id: row.id,
          items: (values['items'] as Values[]).map(({ product: _, ...line }) => line),
        }),
    },
    {
      id: 'cancel',
      icon: 'block',
      permission: 'purchases:write',
      danger: true,
      visible: (row) => ['draft', 'sent'].includes(String(row['status'])),
      run: ({ api }, _, row) => api.post(`/purchase-orders/${row.id}/cancel`),
    },
  ],
};

export const receipts: Resource = {
  id: 'receipts',
  endpoint: '/goods-receipts',
  params: ({ branchId }) => ({ branch_id: branchId }),
  columns: [
    column('received_at', 'datetime'), column('suppliers.name', 'text', 'supplier'), column('supplier_invoice_number'),
    column('users.full_name', 'text', 'user'), column('total', 'money'),
  ],
  actions: [
    {
      id: 'create',
      icon: 'add',
      permission: 'purchases:write',
      form: () => ({
        fields: [
          reference('supplier_id', lookups.supplier),
          field('supplier_invoice_number'),
          required('items', 'lines', {
            fields: [
              reference('presentation_id', lookups.presentation),
              required('quantity', 'decimal'),
              required('unit_cost', 'decimal'),
              field('lot_number'),
              field('expiry_date', 'date'),
            ],
          }),
        ],
      }),
      run: ({ api, branchId }, values) => api.post('/goods-receipts', { ...values, branch_id: branchId }),
    },
  ],
  rowActions: [
    { id: 'view', icon: 'visibility', permission: 'purchases:read', show: (c, row) => detail('/goods-receipts', 'goods_receipt_items', c, row) },
  ],
};
