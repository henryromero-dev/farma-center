import type { Row } from '../../core/api/api.service';
import type { Action, Column, Field, FieldType, Lookup, Resource } from '../../shared/model';
import { read } from '../../shared/values';

export const field = (key: string, type: FieldType = 'text', extra: Partial<Field> = {}): Field => ({ key, type, ...extra });
export const required = (key: string, type: FieldType = 'text', extra: Partial<Field> = {}) =>
  field(key, type, { required: true, ...extra });

export const column = (key: string, type?: Column['type'], label?: string): Column => ({ key, type, label });

const join = (row: Row, ...paths: string[]) =>
  paths.map((p) => read(row, p)).filter(Boolean).join(' · ');

const named = (path: string): Lookup => ({ path, label: (row) => join(row, 'name') });

export const lookups = {
  branch: named('/branches'),
  category: named('/categories'),
  laboratory: named('/laboratories'),
  tax: named('/taxes'),
  product: { path: '/products', label: (row: Row) => join(row, 'name', 'sku') },
  ingredient: named('/active-ingredients'),
  supplier: named('/suppliers'),
  role: named('/roles'),
  customer: { path: '/customers', label: (row: Row) => join(row, 'full_name', 'document_number') },
  presentation: { path: '/product-presentations', label: (row: Row) => join(row, 'products.name', 'name') },
  register: (branchId: string): Lookup => ({ ...named('/cash-registers'), params: () => ({ branch_id: branchId }) }),
  openSession: (branchId: string): Lookup => ({
    path: '/cash-sessions',
    params: () => ({ branch_id: branchId }),
    filter: (row) => row['status'] === 'open',
    label: (row) => join(row, 'cash_registers.name', 'opened_by_user.full_name'),
  }),
};

export const reference = (key: string, lookup: Lookup, extra: Partial<Field> = {}) =>
  field(key, 'lookup', { lookup, required: true, label: key.replace(/_id$/, ''), ...extra });

interface CrudOptions {
  id: string;
  endpoint: string;
  permission: string;
  columns: Column[];
  fields: Field[];
  search?: boolean;
  /** Writes need a role that covers every branch. */
  global?: boolean;
  /** Sends the active branch with new records and filters the list by it. */
  branchScoped?: boolean;
  rowActions?: Action[];
}

export function crud(options: CrudOptions): Resource {
  const { endpoint, fields, branchScoped } = options;
  const permission = `${options.permission}:write`;
  const global = options.global ?? true;
  return {
    id: options.id,
    endpoint,
    columns: options.columns,
    search: options.search,
    params: branchScoped ? ({ branchId }) => ({ branch_id: branchId }) : undefined,
    actions: [
      {
        id: 'create',
        icon: 'add',
        permission,
        global,
        form: () => ({ fields }),
        run: ({ api, branchId }, values) => api.post(endpoint, branchScoped ? { ...values, branch_id: branchId } : values),
      },
    ],
    rowActions: [
      ...(options.rowActions ?? []),
      {
        id: 'edit',
        icon: 'edit',
        permission,
        global,
        form: (_, row) => ({ fields, value: row }),
        run: ({ api }, values, row) => api.patch(`${endpoint}/${row.id}`, values),
      },
      {
        id: 'delete',
        icon: 'delete',
        permission,
        global,
        danger: true,
        run: ({ api }, _, row) => api.delete(`${endpoint}/${row.id}`),
      },
    ],
  };
}
