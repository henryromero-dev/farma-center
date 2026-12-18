CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE tenant_status AS ENUM ('trial', 'active', 'suspended', 'cancelled');
CREATE TYPE dispense_type AS ENUM ('otc', 'prescription', 'controlled');
CREATE TYPE movement_type AS ENUM ('purchase', 'sale', 'sale_return', 'purchase_return', 'transfer_out', 'transfer_in', 'adjustment', 'expiry', 'damage');
CREATE TYPE purchase_status AS ENUM ('draft', 'sent', 'partial', 'received', 'cancelled');
CREATE TYPE sale_status AS ENUM ('draft', 'completed', 'voided', 'partially_returned', 'returned');
CREATE TYPE transfer_status AS ENUM ('draft', 'in_transit', 'received', 'cancelled');
CREATE TYPE cash_session_status AS ENUM ('open', 'closed');
CREATE TYPE payment_method AS ENUM ('cash', 'card', 'bank_transfer', 'insurance', 'credit', 'other');
CREATE TYPE invoice_status AS ENUM ('pending', 'issued', 'rejected', 'voided');

CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  max_branches integer NOT NULL,
  max_users integer NOT NULL,
  monthly_price numeric(14,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE TRIGGER plans_updated_at BEFORE UPDATE ON plans FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  name text NOT NULL,
  slug text NOT NULL,
  legal_name text,
  tax_id text,
  country_code char(2) NOT NULL,
  currency char(3) NOT NULL,
  timezone text NOT NULL,
  status tenant_status NOT NULL DEFAULT 'trial',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE TRIGGER tenants_updated_at BEFORE UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  address text,
  phone text,
  health_license text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER branches_updated_at BEFORE UPDATE ON branches FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE cash_registers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER cash_registers_updated_at BEFORE UPDATE ON cash_registers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  email citext NOT NULL,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  professional_license text,
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  permissions jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER roles_updated_at BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role_id uuid NOT NULL,
  branch_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER user_roles_updated_at BEFORE UPDATE ON user_roles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  parent_id uuid,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER categories_updated_at BEFORE UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE laboratories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER laboratories_updated_at BEFORE UPDATE ON laboratories FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE active_ingredients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER active_ingredients_updated_at BEFORE UPDATE ON active_ingredients FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE taxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  rate numeric(6,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER taxes_updated_at BEFORE UPDATE ON taxes FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  category_id uuid,
  laboratory_id uuid,
  tax_id uuid,
  sku text NOT NULL,
  name text NOT NULL,
  description text,
  pharmaceutical_form text,
  concentration text,
  health_registration text,
  base_unit text NOT NULL,
  dispense_type dispense_type NOT NULL,
  requires_lot boolean NOT NULL DEFAULT true,
  requires_cold_chain boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER products_updated_at BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE product_ingredients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  active_ingredient_id uuid NOT NULL,
  strength text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER product_ingredients_updated_at BEFORE UPDATE ON product_ingredients FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE product_presentations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL,
  units_per_presentation numeric(14,3) NOT NULL,
  barcode text,
  sale_price numeric(14,4) NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER product_presentations_updated_at BEFORE UPDATE ON product_presentations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE branch_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  product_id uuid NOT NULL,
  min_stock numeric(14,3) NOT NULL DEFAULT 0,
  max_stock numeric(14,3),
  shelf_location text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER branch_products_updated_at BEFORE UPDATE ON branch_products FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE branch_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  presentation_id uuid NOT NULL,
  sale_price numeric(14,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER branch_prices_updated_at BEFORE UPDATE ON branch_prices FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE product_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  lot_number text NOT NULL,
  expiry_date date,
  manufacture_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER product_lots_updated_at BEFORE UPDATE ON product_lots FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE stock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  product_id uuid NOT NULL,
  lot_id uuid,
  quantity numeric(14,3) NOT NULL,
  avg_cost numeric(14,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER stock_updated_at BEFORE UPDATE ON stock FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  product_id uuid NOT NULL,
  lot_id uuid,
  user_id uuid NOT NULL,
  type movement_type NOT NULL,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(14,4),
  reference_type text,
  reference_id uuid,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE TABLE stock_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  from_branch_id uuid NOT NULL,
  to_branch_id uuid NOT NULL,
  created_by uuid NOT NULL,
  received_by uuid,
  status transfer_status NOT NULL DEFAULT 'draft',
  sent_at timestamptz,
  received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER stock_transfers_updated_at BEFORE UPDATE ON stock_transfers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE stock_transfer_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  transfer_id uuid NOT NULL,
  product_id uuid NOT NULL,
  lot_id uuid,
  quantity_sent numeric(14,3) NOT NULL,
  quantity_received numeric(14,3),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER stock_transfer_items_updated_at BEFORE UPDATE ON stock_transfer_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  tax_id text,
  contact_name text,
  email text,
  phone text,
  address text,
  payment_terms_days integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER suppliers_updated_at BEFORE UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  created_by uuid NOT NULL,
  number text NOT NULL,
  status purchase_status NOT NULL DEFAULT 'draft',
  expected_date date,
  total numeric(14,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER purchase_orders_updated_at BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  purchase_order_id uuid NOT NULL,
  presentation_id uuid NOT NULL,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(14,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER purchase_order_items_updated_at BEFORE UPDATE ON purchase_order_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE goods_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  purchase_order_id uuid,
  received_by uuid NOT NULL,
  supplier_invoice_number text,
  received_at timestamptz NOT NULL,
  total numeric(14,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER goods_receipts_updated_at BEFORE UPDATE ON goods_receipts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE goods_receipt_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  goods_receipt_id uuid NOT NULL,
  purchase_order_item_id uuid,
  presentation_id uuid NOT NULL,
  lot_id uuid,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(14,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER goods_receipt_items_updated_at BEFORE UPDATE ON goods_receipt_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  full_name text NOT NULL,
  document_type text,
  document_number text,
  tax_id text,
  email text,
  phone text,
  address text,
  birth_date date,
  credit_limit numeric(14,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER customers_updated_at BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  doctor_name text NOT NULL,
  doctor_license text NOT NULL,
  number text,
  issued_at date NOT NULL,
  expires_at date,
  attachment_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER prescriptions_updated_at BEFORE UPDATE ON prescriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE prescription_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  prescription_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity_prescribed numeric(14,3) NOT NULL,
  quantity_dispensed numeric(14,3) NOT NULL DEFAULT 0,
  instructions text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER prescription_items_updated_at BEFORE UPDATE ON prescription_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE cash_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  cash_register_id uuid NOT NULL,
  opened_by uuid NOT NULL,
  closed_by uuid,
  status cash_session_status NOT NULL DEFAULT 'open',
  opening_amount numeric(14,4) NOT NULL,
  expected_amount numeric(14,4),
  counted_amount numeric(14,4),
  opened_at timestamptz NOT NULL,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER cash_sessions_updated_at BEFORE UPDATE ON cash_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE cash_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  cash_session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  amount numeric(14,4) NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER cash_movements_updated_at BEFORE UPDATE ON cash_movements FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  cash_session_id uuid,
  customer_id uuid,
  user_id uuid NOT NULL,
  number text NOT NULL,
  status sale_status NOT NULL DEFAULT 'draft',
  subtotal numeric(14,4) NOT NULL DEFAULT 0,
  discount_total numeric(14,4) NOT NULL DEFAULT 0,
  tax_total numeric(14,4) NOT NULL DEFAULT 0,
  total numeric(14,4) NOT NULL DEFAULT 0,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER sales_updated_at BEFORE UPDATE ON sales FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  presentation_id uuid NOT NULL,
  prescription_item_id uuid,
  quantity numeric(14,3) NOT NULL,
  unit_price numeric(14,4) NOT NULL,
  discount numeric(14,4) NOT NULL DEFAULT 0,
  tax_rate numeric(6,4) NOT NULL,
  total numeric(14,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER sale_items_updated_at BEFORE UPDATE ON sale_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE sale_item_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_item_id uuid NOT NULL,
  lot_id uuid,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(14,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER sale_item_lots_updated_at BEFORE UPDATE ON sale_item_lots FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  method payment_method NOT NULL,
  amount numeric(14,4) NOT NULL,
  reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER payments_updated_at BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE sale_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  cash_session_id uuid,
  user_id uuid NOT NULL,
  reason text NOT NULL,
  total numeric(14,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER sale_returns_updated_at BEFORE UPDATE ON sale_returns FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE sale_return_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_return_id uuid NOT NULL,
  sale_item_lot_id uuid NOT NULL,
  quantity numeric(14,3) NOT NULL,
  amount numeric(14,4) NOT NULL,
  restock boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER sale_return_items_updated_at BEFORE UPDATE ON sale_return_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  sale_return_id uuid,
  document_type text NOT NULL,
  series text,
  number text NOT NULL,
  status invoice_status NOT NULL DEFAULT 'pending',
  fiscal_data jsonb NOT NULL,
  issued_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TRIGGER invoices_updated_at BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid,
  branch_id uuid,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid,
  changes jsonb,
  ip inet,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

ALTER TABLE tenants ADD FOREIGN KEY (plan_id) REFERENCES plans (id);
ALTER TABLE branches ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE cash_registers ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE cash_registers ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE users ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE roles ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE user_roles ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE user_roles ADD FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);
ALTER TABLE user_roles ADD FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id);
ALTER TABLE user_roles ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE categories ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE categories ADD FOREIGN KEY (tenant_id, parent_id) REFERENCES categories (tenant_id, id);
ALTER TABLE laboratories ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE active_ingredients ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE taxes ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE products ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE products ADD FOREIGN KEY (tenant_id, category_id) REFERENCES categories (tenant_id, id);
ALTER TABLE products ADD FOREIGN KEY (tenant_id, laboratory_id) REFERENCES laboratories (tenant_id, id);
ALTER TABLE products ADD FOREIGN KEY (tenant_id, tax_id) REFERENCES taxes (tenant_id, id);
ALTER TABLE product_ingredients ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE product_ingredients ADD FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id);
ALTER TABLE product_ingredients ADD FOREIGN KEY (tenant_id, active_ingredient_id) REFERENCES active_ingredients (tenant_id, id);
ALTER TABLE product_presentations ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE product_presentations ADD FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id);
ALTER TABLE branch_products ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE branch_products ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE branch_products ADD FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id);
ALTER TABLE branch_prices ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE branch_prices ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE branch_prices ADD FOREIGN KEY (tenant_id, presentation_id) REFERENCES product_presentations (tenant_id, id);
ALTER TABLE product_lots ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE product_lots ADD FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id);
ALTER TABLE stock ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE stock ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE stock ADD FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id);
ALTER TABLE stock ADD FOREIGN KEY (tenant_id, lot_id) REFERENCES product_lots (tenant_id, id);
ALTER TABLE stock_movements ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE stock_movements ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE stock_movements ADD FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id);
ALTER TABLE stock_movements ADD FOREIGN KEY (tenant_id, lot_id) REFERENCES product_lots (tenant_id, id);
ALTER TABLE stock_movements ADD FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);
ALTER TABLE stock_transfers ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE stock_transfers ADD FOREIGN KEY (tenant_id, from_branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE stock_transfers ADD FOREIGN KEY (tenant_id, to_branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE stock_transfers ADD FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id);
ALTER TABLE stock_transfers ADD FOREIGN KEY (tenant_id, received_by) REFERENCES users (tenant_id, id);
ALTER TABLE stock_transfer_items ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE stock_transfer_items ADD FOREIGN KEY (tenant_id, transfer_id) REFERENCES stock_transfers (tenant_id, id);
ALTER TABLE stock_transfer_items ADD FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id);
ALTER TABLE stock_transfer_items ADD FOREIGN KEY (tenant_id, lot_id) REFERENCES product_lots (tenant_id, id);
ALTER TABLE suppliers ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE purchase_orders ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE purchase_orders ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE purchase_orders ADD FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id);
ALTER TABLE purchase_orders ADD FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id);
ALTER TABLE purchase_order_items ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE purchase_order_items ADD FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders (tenant_id, id);
ALTER TABLE purchase_order_items ADD FOREIGN KEY (tenant_id, presentation_id) REFERENCES product_presentations (tenant_id, id);
ALTER TABLE goods_receipts ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE goods_receipts ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE goods_receipts ADD FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id);
ALTER TABLE goods_receipts ADD FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders (tenant_id, id);
ALTER TABLE goods_receipts ADD FOREIGN KEY (tenant_id, received_by) REFERENCES users (tenant_id, id);
ALTER TABLE goods_receipt_items ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE goods_receipt_items ADD FOREIGN KEY (tenant_id, goods_receipt_id) REFERENCES goods_receipts (tenant_id, id);
ALTER TABLE goods_receipt_items ADD FOREIGN KEY (tenant_id, purchase_order_item_id) REFERENCES purchase_order_items (tenant_id, id);
ALTER TABLE goods_receipt_items ADD FOREIGN KEY (tenant_id, presentation_id) REFERENCES product_presentations (tenant_id, id);
ALTER TABLE goods_receipt_items ADD FOREIGN KEY (tenant_id, lot_id) REFERENCES product_lots (tenant_id, id);
ALTER TABLE customers ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE prescriptions ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE prescriptions ADD FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id);
ALTER TABLE prescription_items ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE prescription_items ADD FOREIGN KEY (tenant_id, prescription_id) REFERENCES prescriptions (tenant_id, id);
ALTER TABLE prescription_items ADD FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id);
ALTER TABLE cash_sessions ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE cash_sessions ADD FOREIGN KEY (tenant_id, cash_register_id) REFERENCES cash_registers (tenant_id, id);
ALTER TABLE cash_sessions ADD FOREIGN KEY (tenant_id, opened_by) REFERENCES users (tenant_id, id);
ALTER TABLE cash_sessions ADD FOREIGN KEY (tenant_id, closed_by) REFERENCES users (tenant_id, id);
ALTER TABLE cash_movements ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE cash_movements ADD FOREIGN KEY (tenant_id, cash_session_id) REFERENCES cash_sessions (tenant_id, id);
ALTER TABLE cash_movements ADD FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);
ALTER TABLE sales ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE sales ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE sales ADD FOREIGN KEY (tenant_id, cash_session_id) REFERENCES cash_sessions (tenant_id, id);
ALTER TABLE sales ADD FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id);
ALTER TABLE sales ADD FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);
ALTER TABLE sale_items ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE sale_items ADD FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id);
ALTER TABLE sale_items ADD FOREIGN KEY (tenant_id, presentation_id) REFERENCES product_presentations (tenant_id, id);
ALTER TABLE sale_items ADD FOREIGN KEY (tenant_id, prescription_item_id) REFERENCES prescription_items (tenant_id, id);
ALTER TABLE sale_item_lots ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE sale_item_lots ADD FOREIGN KEY (tenant_id, sale_item_id) REFERENCES sale_items (tenant_id, id);
ALTER TABLE sale_item_lots ADD FOREIGN KEY (tenant_id, lot_id) REFERENCES product_lots (tenant_id, id);
ALTER TABLE payments ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE payments ADD FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id);
ALTER TABLE sale_returns ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE sale_returns ADD FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id);
ALTER TABLE sale_returns ADD FOREIGN KEY (tenant_id, cash_session_id) REFERENCES cash_sessions (tenant_id, id);
ALTER TABLE sale_returns ADD FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);
ALTER TABLE sale_return_items ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE sale_return_items ADD FOREIGN KEY (tenant_id, sale_return_id) REFERENCES sale_returns (tenant_id, id);
ALTER TABLE sale_return_items ADD FOREIGN KEY (tenant_id, sale_item_lot_id) REFERENCES sale_item_lots (tenant_id, id);
ALTER TABLE invoices ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE invoices ADD FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id);
ALTER TABLE invoices ADD FOREIGN KEY (tenant_id, sale_return_id) REFERENCES sale_returns (tenant_id, id);
ALTER TABLE audit_logs ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id);
ALTER TABLE audit_logs ADD FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);
ALTER TABLE audit_logs ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);

CREATE UNIQUE INDEX ON plans (name) WHERE deleted_at IS NULL;
CREATE INDEX ON tenants (plan_id);
CREATE UNIQUE INDEX ON tenants (slug) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX ON branches (tenant_id, code) WHERE deleted_at IS NULL;
CREATE INDEX ON cash_registers (tenant_id, branch_id);
CREATE UNIQUE INDEX ON users (tenant_id, email) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX ON roles (tenant_id, name) WHERE deleted_at IS NULL;
CREATE INDEX ON user_roles (tenant_id, user_id);
CREATE INDEX ON user_roles (tenant_id, role_id);
CREATE INDEX ON user_roles (tenant_id, branch_id);
CREATE INDEX ON categories (tenant_id, parent_id);
CREATE UNIQUE INDEX ON laboratories (tenant_id, name) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX ON active_ingredients (tenant_id, name) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX ON taxes (tenant_id, name) WHERE deleted_at IS NULL;
CREATE INDEX ON products (tenant_id, category_id);
CREATE INDEX ON products (tenant_id, laboratory_id);
CREATE INDEX ON products (tenant_id, tax_id);
CREATE UNIQUE INDEX ON products (tenant_id, sku) WHERE deleted_at IS NULL;
CREATE INDEX ON product_ingredients (tenant_id, product_id);
CREATE INDEX ON product_ingredients (tenant_id, active_ingredient_id);
CREATE INDEX ON product_presentations (tenant_id, product_id);
CREATE UNIQUE INDEX ON product_presentations (tenant_id, barcode) WHERE deleted_at IS NULL;
CREATE INDEX ON branch_products (tenant_id, branch_id);
CREATE INDEX ON branch_products (tenant_id, product_id);
CREATE UNIQUE INDEX ON branch_products (tenant_id, branch_id, product_id) WHERE deleted_at IS NULL;
CREATE INDEX ON branch_prices (tenant_id, branch_id);
CREATE INDEX ON branch_prices (tenant_id, presentation_id);
CREATE UNIQUE INDEX ON branch_prices (tenant_id, branch_id, presentation_id) WHERE deleted_at IS NULL;
CREATE INDEX ON product_lots (tenant_id, product_id);
CREATE UNIQUE INDEX ON product_lots (tenant_id, product_id, lot_number);
CREATE INDEX ON stock (tenant_id, branch_id);
CREATE INDEX ON stock (tenant_id, product_id);
CREATE INDEX ON stock (tenant_id, lot_id);
CREATE UNIQUE INDEX ON stock (tenant_id, branch_id, product_id, lot_id) NULLS NOT DISTINCT;
CREATE INDEX ON stock_movements (tenant_id, branch_id);
CREATE INDEX ON stock_movements (tenant_id, product_id);
CREATE INDEX ON stock_movements (tenant_id, lot_id);
CREATE INDEX ON stock_movements (tenant_id, user_id);
CREATE INDEX ON stock_transfers (tenant_id, from_branch_id);
CREATE INDEX ON stock_transfers (tenant_id, to_branch_id);
CREATE INDEX ON stock_transfers (tenant_id, created_by);
CREATE INDEX ON stock_transfers (tenant_id, received_by);
CREATE INDEX ON stock_transfer_items (tenant_id, transfer_id);
CREATE INDEX ON stock_transfer_items (tenant_id, product_id);
CREATE INDEX ON stock_transfer_items (tenant_id, lot_id);
CREATE INDEX ON purchase_orders (tenant_id, branch_id);
CREATE INDEX ON purchase_orders (tenant_id, supplier_id);
CREATE INDEX ON purchase_orders (tenant_id, created_by);
CREATE UNIQUE INDEX ON purchase_orders (tenant_id, number) WHERE deleted_at IS NULL;
CREATE INDEX ON purchase_order_items (tenant_id, purchase_order_id);
CREATE INDEX ON purchase_order_items (tenant_id, presentation_id);
CREATE INDEX ON goods_receipts (tenant_id, branch_id);
CREATE INDEX ON goods_receipts (tenant_id, supplier_id);
CREATE INDEX ON goods_receipts (tenant_id, purchase_order_id);
CREATE INDEX ON goods_receipts (tenant_id, received_by);
CREATE INDEX ON goods_receipt_items (tenant_id, goods_receipt_id);
CREATE INDEX ON goods_receipt_items (tenant_id, purchase_order_item_id);
CREATE INDEX ON goods_receipt_items (tenant_id, presentation_id);
CREATE INDEX ON goods_receipt_items (tenant_id, lot_id);
CREATE INDEX ON prescriptions (tenant_id, customer_id);
CREATE INDEX ON prescription_items (tenant_id, prescription_id);
CREATE INDEX ON prescription_items (tenant_id, product_id);
CREATE INDEX ON cash_sessions (tenant_id, cash_register_id);
CREATE INDEX ON cash_sessions (tenant_id, opened_by);
CREATE INDEX ON cash_sessions (tenant_id, closed_by);
CREATE INDEX ON cash_movements (tenant_id, cash_session_id);
CREATE INDEX ON cash_movements (tenant_id, user_id);
CREATE INDEX ON sales (tenant_id, branch_id);
CREATE INDEX ON sales (tenant_id, cash_session_id);
CREATE INDEX ON sales (tenant_id, customer_id);
CREATE INDEX ON sales (tenant_id, user_id);
CREATE UNIQUE INDEX ON sales (tenant_id, branch_id, number) WHERE deleted_at IS NULL;
CREATE INDEX ON sale_items (tenant_id, sale_id);
CREATE INDEX ON sale_items (tenant_id, presentation_id);
CREATE INDEX ON sale_items (tenant_id, prescription_item_id);
CREATE INDEX ON sale_item_lots (tenant_id, sale_item_id);
CREATE INDEX ON sale_item_lots (tenant_id, lot_id);
CREATE INDEX ON payments (tenant_id, sale_id);
CREATE INDEX ON sale_returns (tenant_id, sale_id);
CREATE INDEX ON sale_returns (tenant_id, cash_session_id);
CREATE INDEX ON sale_returns (tenant_id, user_id);
CREATE INDEX ON sale_return_items (tenant_id, sale_return_id);
CREATE INDEX ON sale_return_items (tenant_id, sale_item_lot_id);
CREATE INDEX ON invoices (tenant_id, sale_id);
CREATE INDEX ON invoices (tenant_id, sale_return_id);
CREATE INDEX ON audit_logs (tenant_id, user_id);
CREATE INDEX ON audit_logs (tenant_id, branch_id);

CREATE UNIQUE INDEX ON cash_sessions (tenant_id, cash_register_id) WHERE status = 'open';
ALTER TABLE stock ADD CHECK (quantity >= 0);
ALTER TABLE product_presentations ADD CHECK (units_per_presentation > 0), ADD CHECK (sale_price >= 0);
ALTER TABLE payments ADD CHECK (amount > 0);
CREATE INDEX ON stock_movements (tenant_id, created_at);
CREATE INDEX ON audit_logs (tenant_id, created_at);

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

GRANT USAGE ON SCHEMA public TO farmacenter_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO farmacenter_app;
REVOKE INSERT, UPDATE, DELETE ON plans FROM farmacenter_app;
REVOKE UPDATE, DELETE ON stock_movements FROM farmacenter_app;
REVOKE UPDATE, DELETE ON audit_logs FROM farmacenter_app;
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON branches USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE cash_registers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cash_registers USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON roles USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE user_roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_roles USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON categories USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE laboratories ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON laboratories USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE active_ingredients ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON active_ingredients USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE taxes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON taxes USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON products USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE product_ingredients ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_ingredients USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE product_presentations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_presentations USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE branch_products ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON branch_products USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE branch_prices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON branch_prices USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE product_lots ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_lots USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE stock ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_movements USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE stock_transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_transfers USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE stock_transfer_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_transfer_items USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON suppliers USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_orders USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE purchase_order_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_order_items USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE goods_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON goods_receipts USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE goods_receipt_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON goods_receipt_items USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON customers USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE prescriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON prescriptions USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE prescription_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON prescription_items USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE cash_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cash_sessions USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE cash_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cash_movements USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE sale_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_items USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE sale_item_lots ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_item_lots USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payments USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE sale_returns ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_returns USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE sale_return_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_return_items USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_logs USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON refresh_tokens USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

INSERT INTO plans (name, max_branches, max_users, monthly_price) VALUES
  ('basic', 2, 5, 0),
  ('pro', 10, 50, 49),
  ('enterprise', 1000, 10000, 199);
