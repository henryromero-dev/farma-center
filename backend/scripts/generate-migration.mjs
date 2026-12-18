import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const schema = JSON.parse(readFileSync(join(root, '..', 'schema.json'), 'utf8'));

const APPEND_ONLY = ['stock_movements', 'audit_logs'];
const TYPES = { money: 'numeric(14,4)', quantity: 'numeric(14,3)', bool: 'boolean', int: 'integer' };
const DEFAULTS = {
  is_active: 'true',
  is_default: 'false',
  requires_lot: 'true',
  requires_cold_chain: 'false',
  restock: 'true',
  discount: '0',
  discount_total: '0',
  tax_total: '0',
  subtotal: '0',
  total: '0',
  credit_limit: '0',
  min_stock: '0',
  avg_cost: '0',
  payment_terms_days: '0',
  quantity_dispensed: '0',
};
const STATUS_DEFAULTS = {
  tenants: 'trial',
  purchase_orders: 'draft',
  stock_transfers: 'draft',
  cash_sessions: 'open',
  sales: 'draft',
  invoices: 'pending',
};

const out = ['CREATE EXTENSION IF NOT EXISTS citext;', ''];
for (const [name, values] of Object.entries(schema.enums)) {
  out.push(`CREATE TYPE ${name} AS ENUM (${values.map((v) => `'${v}'`).join(', ')});`);
}

out.push(`
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
`);

const foreignKeys = [];
const indexes = [];

for (const [table, def] of Object.entries(schema.tables)) {
  const tenantScoped = 'tenant_id' in def.columns;
  const softDelete = !APPEND_ONLY.includes(table);
  const lines = ['id uuid PRIMARY KEY DEFAULT gen_random_uuid()'];
  const uniques = [];

  for (const [column, spec] of Object.entries(def.columns)) {
    const [, rawType, rest] = spec.match(/^(\S+)(.*)$/);
    const type = TYPES[rawType] ?? rawType;
    const nullable = /\bnull\b/.test(rest);
    const ref = rest.match(/-> (\w+)/)?.[1];
    let line = `${column} ${type}${nullable ? '' : ' NOT NULL'}`;
    if (column === 'status' && STATUS_DEFAULTS[table]) line += ` DEFAULT '${STATUS_DEFAULTS[table]}'`;
    else if (column in DEFAULTS) line += ` DEFAULT ${DEFAULTS[column]}`;
    else if (column === 'created_at') line += ' DEFAULT now()';
    lines.push(line);

    if (/\bunique\b/.test(rest)) uniques.push(tenantScoped ? ['tenant_id', column] : [column]);

    if (ref) {
      const composite = tenantScoped && 'tenant_id' in schema.tables[ref].columns;
      const cols = composite ? `tenant_id, ${column}` : column;
      const target = composite ? 'tenant_id, id' : 'id';
      foreignKeys.push(`ALTER TABLE ${table} ADD FOREIGN KEY (${cols}) REFERENCES ${ref} (${target});`);
      if (column !== 'tenant_id') indexes.push(`CREATE INDEX ON ${table} (${cols});`);
    }
  }

  if (softDelete) {
    if (!('created_at' in def.columns)) lines.push('created_at timestamptz NOT NULL DEFAULT now()');
    lines.push('updated_at timestamptz NOT NULL DEFAULT now()', 'deleted_at timestamptz');
  }
  if (tenantScoped) lines.push('UNIQUE (tenant_id, id)');

  out.push(`CREATE TABLE ${table} (\n  ${lines.join(',\n  ')}\n);`);
  if (softDelete) {
    out.push(`CREATE TRIGGER ${table}_updated_at BEFORE UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION set_updated_at();`);
  }

  for (const cols of [...uniques, ...(def.unique ?? [])]) {
    const nulls = table === 'stock' ? ' NULLS NOT DISTINCT' : '';
    const where = ['stock', 'product_lots'].includes(table) || !softDelete ? '' : ' WHERE deleted_at IS NULL';
    indexes.push(`CREATE UNIQUE INDEX ON ${table} (${cols.join(', ')})${nulls}${where};`);
  }
}

out.push(
  '',
  ...foreignKeys,
  '',
  ...indexes,
  '',
  "CREATE UNIQUE INDEX ON cash_sessions (tenant_id, cash_register_id) WHERE status = 'open';",
  'ALTER TABLE stock ADD CHECK (quantity >= 0);',
  'ALTER TABLE product_presentations ADD CHECK (units_per_presentation > 0), ADD CHECK (sale_price >= 0);',
  'ALTER TABLE payments ADD CHECK (amount > 0);',
  'CREATE INDEX ON stock_movements (tenant_id, created_at);',
  'CREATE INDEX ON audit_logs (tenant_id, created_at);',
  '',
  `
CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  user_id uuid NOT NULL,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX ON refresh_tokens (token_hash);
`,
);

out.push('GRANT USAGE ON SCHEMA public TO farmacenter_app;');
out.push('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO farmacenter_app;');
out.push('REVOKE INSERT, UPDATE, DELETE ON plans FROM farmacenter_app;');
for (const t of APPEND_ONLY) out.push(`REVOKE UPDATE, DELETE ON ${t} FROM farmacenter_app;`);

for (const [table, def] of Object.entries({ ...schema.tables, refresh_tokens: { columns: { tenant_id: 1 } } })) {
  if (!('tenant_id' in def.columns)) continue;
  const match = `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`;
  out.push(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
  out.push(`CREATE POLICY tenant_isolation ON ${table} USING (${match}) WITH CHECK (${match});`);
}

out.push(`
INSERT INTO plans (name, max_branches, max_users, monthly_price) VALUES
  ('basic', 2, 5, 0),
  ('pro', 10, 50, 49),
  ('enterprise', 1000, 10000, 199);
`);

writeFileSync(join(root, 'db', 'migrations', '001_init.sql'), out.join('\n'));
console.log('db/migrations/001_init.sql generated');
