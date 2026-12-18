import type { Row } from '../../core/api/api.service';
import type { Field, Resource, Values } from '../../shared/model';
import { read } from '../../shared/values';
import { column, crud, field, lookups, reference, required } from './common';

export const PERMISSIONS = [
  '*', 'tenant:write', 'branches:read', 'branches:write', 'users:read', 'users:write', 'catalog:read', 'catalog:write',
  'inventory:read', 'inventory:write', 'purchases:read', 'purchases:write', 'customers:read', 'customers:write',
  'prescriptions:read', 'prescriptions:write', 'sales:read', 'sales:write', 'sales:discount', 'sales:void',
  'sales:return', 'orders:read', 'orders:write', 'cash:read', 'cash:write', 'invoices:read', 'invoices:write', 'audit:read',
] as const;

export const branches = crud({
  id: 'branches',
  endpoint: '/branches',
  permission: 'branches',
  search: true,
  columns: [column('code'), column('name'), column('address'), column('phone'), column('is_active', 'boolean')],
  fields: [required('code'), required('name'), field('address'), field('phone'), field('health_license'), field('is_active', 'boolean')],
});

export const registers = crud({
  id: 'registers',
  endpoint: '/cash-registers',
  permission: 'branches',
  global: false,
  branchScoped: true,
  columns: [column('name'), column('branches.name', 'text', 'branch'), column('is_active', 'boolean')],
  fields: [required('name'), field('is_active', 'boolean')],
});

export const roles = crud({
  id: 'roles',
  endpoint: '/roles',
  permission: 'users',
  columns: [column('name'), column('permissions')],
  fields: [required('name'), required('permissions', 'multiselect', { options: PERMISSIONS })],
});

const roleLines: Field = required('roles', 'lines', {
  fields: [reference('role_id', lookups.role), reference('branch_id', lookups.branch, { required: false, label: 'branch_or_all' })],
});

const assigned = (user: Row) => (user['user_roles'] as Values[] | undefined) ?? [];

export const users: Resource = {
  id: 'users',
  endpoint: '/users',
  columns: [column('full_name'), column('email'), column('is_active', 'boolean'), column('last_login_at', 'datetime')],
  actions: [
    {
      id: 'create',
      icon: 'add',
      permission: 'users:write',
      global: true,
      form: () => ({
        fields: [
          required('full_name'), required('email', 'email'), required('password', 'password'),
          field('professional_license'), roleLines,
        ],
      }),
      run: ({ api }, values) => api.post('/users', values),
    },
  ],
  rowActions: [
    {
      id: 'view',
      icon: 'visibility',
      permission: 'users:read',
      global: true,
      show: async (_, row) => ({
        record: row,
        summary: [column('full_name'), column('email'), column('professional_license')],
        tables: [
          {
            title: 'roles',
            columns: [column('roles.name', 'text', 'role'), column('branches.name', 'text', 'branch')],
            rows: assigned(row).map((r) => ({ ...r, branches: { name: read(r, 'branches.name') ?? '*' } })),
          },
        ],
      }),
    },
    {
      id: 'edit',
      icon: 'edit',
      permission: 'users:write',
      global: true,
      form: (_, row) => ({
        fields: [required('full_name'), field('professional_license'), field('password', 'password', { label: 'new_password' }), field('is_active', 'boolean')],
        value: row,
      }),
      run: ({ api }, values, row) => api.patch(`/users/${row.id}`, values),
    },
    {
      id: 'set_roles',
      icon: 'admin_panel_settings',
      permission: 'users:write',
      global: true,
      form: (_, row) => ({ fields: [roleLines], value: { roles: assigned(row) } }),
      run: ({ api }, values, row) => api.put(`/users/${row.id}/roles`, values),
    },
    {
      id: 'delete',
      icon: 'delete',
      permission: 'users:write',
      global: true,
      danger: true,
      run: ({ api }, _, row) => api.delete(`/users/${row.id}`),
    },
  ],
};

export const audit: Resource = {
  id: 'audit',
  endpoint: '/audit-logs',
  columns: [column('created_at', 'datetime'), column('users.full_name', 'text', 'user'), column('action'), column('entity')],
};
