import type { ApiService, Params, Row } from '../core/api/api.service';

export type Values = Record<string, unknown>;

export interface Lookup {
  path: string;
  label: (row: Row) => string;
  value?: (row: Row) => string;
  filter?: (row: Row) => boolean;
  /** Returns null while the form lacks what the query needs. */
  params?: (form: Values) => Params | null;
}

export type FieldType =
  | 'text' | 'textarea' | 'email' | 'password' | 'decimal' | 'integer' | 'date'
  | 'boolean' | 'select' | 'multiselect' | 'lookup' | 'lines' | 'hidden';

export interface Field {
  key: string;
  type: FieldType;
  label?: string;
  required?: boolean;
  readonly?: boolean;
  options?: readonly string[];
  lookup?: Lookup;
  fields?: Field[];
}

export interface Column {
  /** Dot path inside the row, e.g. `customers.full_name`. */
  key: string;
  label?: string;
  type?: 'text' | 'money' | 'number' | 'date' | 'datetime' | 'boolean' | 'enum';
}

export interface FormSpec {
  fields: Field[];
  value?: Values;
}

export interface DetailSpec {
  summary: Column[];
  record: Values;
  tables: { title: string; columns: Column[]; rows: Values[] }[];
}

export interface Context {
  api: ApiService;
  branchId: string;
}

export interface Action {
  id: string;
  icon: string;
  permission: string;
  /** Needs a role that is not limited to one branch. */
  global?: boolean;
  danger?: boolean;
  visible?: (row: Row) => boolean;
  /** Without a form the user only confirms. */
  form?: (context: Context, row: Row) => FormSpec | Promise<FormSpec>;
  run?: (context: Context, values: Values, row: Row) => Promise<unknown>;
  /** Opens a dedicated screen instead. */
  screen?: string;
  /** Read-only view instead of a command. */
  show?: (context: Context, row: Row) => Promise<DetailSpec>;
}

export interface Resource {
  id: string;
  endpoint: string;
  columns: Column[];
  search?: boolean;
  params?: (context: Context) => Params;
  actions?: Action[];
  rowActions?: Action[];
}
