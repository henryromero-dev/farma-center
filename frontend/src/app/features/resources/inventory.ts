import type { Row } from '../../core/api/api.service';
import type { Action, Context, DetailSpec, Resource, Values } from '../../shared/model';
import { read } from '../../shared/values';
import { column, field, lookups, reference, required } from './common';

const byBranch = ({ branchId }: Context) => ({ branch_id: branchId });

export const stock: Resource = {
  id: 'stock',
  endpoint: '/stock',
  params: byBranch,
  columns: [
    column('products.name', 'text', 'product'), column('products.sku', 'text', 'sku'),
    column('product_lots.lot_number'), column('product_lots.expiry_date', 'date'),
    column('quantity', 'number'), column('products.base_unit', 'text', 'base_unit'), column('avg_cost', 'money'),
  ],
  actions: [
    {
      id: 'adjust',
      icon: 'tune',
      permission: 'inventory:write',
      form: () => ({
        fields: [
          reference('product_id', lookups.product),
          required('type', 'select', { options: ['adjustment', 'damage', 'expiry', 'purchase_return'] }),
          reference('lot_id', {
            path: '/product-lots',
            params: (form) => (form['product_id'] ? { product_id: String(form['product_id']) } : null),
            label: (row) => `${row['lot_number']} · ${String(row['expiry_date'] ?? '').slice(0, 10)}`,
          }, { required: false }),
          field('lot_number', 'text', { label: 'new_lot_number' }),
          field('expiry_date', 'date'),
          required('quantity', 'decimal', { label: 'signed_quantity' }),
          field('unit_cost', 'decimal'),
          required('reason'),
        ],
      }),
      run: ({ api, branchId }, values) => api.post('/stock/adjustments', { ...values, branch_id: branchId }),
    },
  ],
};

export const movements: Resource = {
  id: 'movements',
  endpoint: '/stock/movements',
  params: byBranch,
  columns: [
    column('created_at', 'datetime'), column('products.name', 'text', 'product'), column('product_lots.lot_number'),
    column('type', 'enum'), column('quantity', 'number'), column('unit_cost', 'money'),
    column('users.full_name', 'text', 'user'), column('reason'),
  ],
};

export const lots: Resource = {
  id: 'lots',
  endpoint: '/product-lots',
  columns: [column('products.name', 'text', 'product'), column('lot_number'), column('expiry_date', 'date'), column('manufacture_date', 'date')],
};

async function transferDetail({ api }: Context, row: Row): Promise<DetailSpec> {
  const record = await api.get<Row>(`/stock-transfers/${row.id}`);
  return {
    record,
    summary: [column('from_branch.name', 'text', 'from_branch'), column('to_branch.name', 'text', 'to_branch'), column('status', 'enum')],
    tables: [
      {
        title: 'items',
        columns: [
          column('products.name', 'text', 'product'), column('product_lots.lot_number'),
          column('quantity_sent', 'number'), column('quantity_received', 'number'),
        ],
        rows: record['stock_transfer_items'] as Values[],
      },
    ],
  };
}

const step = (id: string, icon: string, from: string[], extra: Partial<Action> = {}): Action => ({
  id,
  icon,
  permission: 'inventory:write',
  visible: (row) => from.includes(String(row['status'])),
  run: ({ api }, _, row) => api.post(`/stock-transfers/${row.id}/${id}`),
  ...extra,
});

export const transfers: Resource = {
  id: 'transfers',
  endpoint: '/stock-transfers',
  columns: [
    column('created_at', 'datetime'), column('from_branch.name', 'text', 'from_branch'),
    column('to_branch.name', 'text', 'to_branch'), column('status', 'enum'),
  ],
  actions: [
    {
      id: 'create',
      icon: 'add',
      permission: 'inventory:write',
      form: ({ branchId }) => ({
        fields: [
          reference('to_branch_id', lookups.branch, { label: 'to_branch' }),
          required('items', 'lines', {
            fields: [
              reference('stock', {
                path: '/stock',
                params: () => ({ branch_id: branchId }),
                value: (row) => `${row['product_id']}|${row['lot_id'] ?? ''}`,
                label: (row) => `${read(row, 'products.name')} · ${read(row, 'product_lots.lot_number') ?? '—'} (${row['quantity']})`,
              }),
              required('quantity', 'decimal'),
            ],
          }),
        ],
      }),
      run: ({ api, branchId }, values) =>
        api.post('/stock-transfers', {
          from_branch_id: branchId,
          to_branch_id: values['to_branch_id'],
          items: (values['items'] as Values[]).map((line) => {
            const [product_id, lot_id] = String(line['stock']).split('|');
            return { product_id, lot_id: lot_id || null, quantity: line['quantity'] };
          }),
        }),
    },
  ],
  rowActions: [
    { id: 'view', icon: 'visibility', permission: 'inventory:read', show: transferDetail },
    step('send', 'local_shipping', ['draft']),
    step('receive', 'inventory', ['in_transit'], {
      form: async ({ api }, row) => {
        const record = await api.get<Row>(`/stock-transfers/${row.id}`);
        return {
          fields: [
            required('items', 'lines', {
              fields: [
                field('item_id', 'hidden'),
                field('product', 'text', { readonly: true }),
                required('quantity_received', 'decimal'),
              ],
            }),
          ],
          value: {
            items: (record['stock_transfer_items'] as Row[]).map((item) => ({
              item_id: item.id,
              product: read(item, 'products.name'),
              quantity_received: item['quantity_sent'],
            })),
          },
        };
      },
      run: ({ api }, values, row) =>
        api.post(`/stock-transfers/${row.id}/receive`, {
          items: (values['items'] as Values[]).map(({ item_id, quantity_received }) => ({ item_id, quantity_received })),
        }),
    }),
    step('cancel', 'block', ['draft', 'in_transit'], { danger: true }),
  ],
};
