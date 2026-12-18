-- Demo data for the tenant "farmacia-demo". Safe to run twice: it stops if the demo products exist.
DO $$
DECLARE
  t uuid; admin uuid; main uuid; south uuid; reg uuid; open_session uuid; old_session uuid;
  vat uuid; exempt uuid; receipt uuid; receipt_south uuid;
  r record; v uuid; pid uuid; unit_id uuid; box_id uuid; lot_a uuid; lot_b uuid;
  i int; n int; d int; qty numeric; price numeric; cost numeric; rate numeric; sub numeric; tax numeric;
  sale uuid; item uuid; lot uuid; cust uuid; sold_at timestamptz; method payment_method; session uuid;
  subtotal numeric; taxes_sum numeric; po uuid; rx uuid; transfer uuid; seq int;
BEGIN
  SELECT id INTO t FROM tenants WHERE slug = 'farmacia-demo';
  IF t IS NULL THEN RAISE EXCEPTION 'Tenant farmacia-demo not found'; END IF;
  IF EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND sku LIKE 'DEMO-%') THEN
    RAISE NOTICE 'Demo data already loaded'; RETURN;
  END IF;

  SELECT u.id INTO admin FROM users u WHERE u.tenant_id = t AND u.email = 'admin@demo.com';
  SELECT id INTO main FROM branches WHERE tenant_id = t AND code = 'MAIN';
  INSERT INTO branches (tenant_id, code, name, address, phone) VALUES (t, 'SOUTH', 'South', '210 Harbor Ave', '555-0102')
    RETURNING id INTO south;
  SELECT id INTO reg FROM cash_registers WHERE tenant_id = t AND branch_id = main AND deleted_at IS NULL LIMIT 1;
  INSERT INTO cash_registers (tenant_id, branch_id, name) VALUES (t, south, 'South register');

  INSERT INTO taxes (tenant_id, name, rate) VALUES (t, 'VAT 18%', 0.18) RETURNING id INTO vat;
  INSERT INTO taxes (tenant_id, name, rate) VALUES (t, 'Tax exempt', 0) RETURNING id INTO exempt;

  INSERT INTO categories (tenant_id, name)
    SELECT t, x FROM unnest(ARRAY['Pain relief','Antibiotics','Allergy','Digestive','Vitamins','Cardiovascular','Respiratory','Skin care','First aid','Controlled']) x
    WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.tenant_id = t AND c.name = x);
  INSERT INTO laboratories (tenant_id, name)
    SELECT t, x FROM unnest(ARRAY['Bayer','Pfizer','Genfar','Sanofi','Abbott','Medifarma']) x
    WHERE NOT EXISTS (SELECT 1 FROM laboratories l WHERE l.tenant_id = t AND l.name = x);

  INSERT INTO suppliers (tenant_id, name, tax_id, contact_name, email, phone, payment_terms_days) VALUES
    (t, 'Central Wholesale', '20100100101', 'Laura Gomez', 'orders@central.test', '555-0201', 30),
    (t, 'MedSupply Co', '20100100102', 'Peter Diaz', 'sales@medsupply.test', '555-0202', 15),
    (t, 'Pharma Direct', '20100100103', 'Ana Torres', 'hello@pharmadirect.test', '555-0203', 45),
    (t, 'Andes Distribution', '20100100104', 'Luis Vega', 'contact@andes.test', '555-0204', 0);

  INSERT INTO customers (tenant_id, full_name, document_type, document_number, phone, email, credit_limit)
    SELECT t, x.name, 'ID', x.doc, x.phone, lower(replace(x.name, ' ', '.')) || '@mail.test', x.credit
    FROM (VALUES ('Maria Lopez','40111222','555-1001',200), ('John Carter','40222333','555-1002',0), ('Lucia Ramos','40333444','555-1003',150),
                 ('David Kim','40444555','555-1004',0), ('Sofia Herrera','40555666','555-1005',300), ('Carlos Mendez','40666777','555-1006',100),
                 ('Emma Wilson','40777888','555-1007',0), ('Diego Salas','40888999','555-1008',50)) AS x(name, doc, phone, credit);

  INSERT INTO goods_receipts (tenant_id, branch_id, supplier_id, received_by, supplier_invoice_number, received_at)
    VALUES (t, main, (SELECT id FROM suppliers WHERE tenant_id = t AND name = 'Central Wholesale'), admin, 'F001-1001', now() - interval '65 days')
    RETURNING id INTO receipt;
  INSERT INTO goods_receipts (tenant_id, branch_id, supplier_id, received_by, supplier_invoice_number, received_at)
    VALUES (t, south, (SELECT id FROM suppliers WHERE tenant_id = t AND name = 'MedSupply Co'), admin, 'F002-2001', now() - interval '40 days')
    RETURNING id INTO receipt_south;

  i := 0;
  FOR r IN SELECT * FROM (VALUES
    ('Paracetamol 500mg','Pain relief','Genfar','tablet','500mg','otc',0.30,10,'Paracetamol',400,60),
    ('Ibuprofen 400mg','Pain relief','Genfar','tablet','400mg','otc',0.40,10,'Ibuprofen',25,80),
    ('Aspirin 100mg','Cardiovascular','Bayer','tablet','100mg','otc',0.25,30,'Acetylsalicylic acid',350,50),
    ('Naproxen 550mg','Pain relief','Medifarma','tablet','550mg','otc',0.80,10,'Naproxen',180,30),
    ('Amoxicillin 500mg','Antibiotics','Pfizer','capsule','500mg','prescription',0.90,21,'Amoxicillin',18,60),
    ('Azithromycin 500mg','Antibiotics','Pfizer','tablet','500mg','prescription',3.20,3,'Azithromycin',90,15),
    ('Loratadine 10mg','Allergy','Sanofi','tablet','10mg','otc',0.50,10,'Loratadine',220,40),
    ('Cetirizine 10mg','Allergy','Medifarma','tablet','10mg','otc',0.55,10,'Cetirizine',160,40),
    ('Omeprazole 20mg','Digestive','Genfar','capsule','20mg','otc',0.45,14,'Omeprazole',300,56),
    ('Antacid suspension','Digestive','Abbott','bottle','150ml','otc',9.50,1,'Magnesium hydroxide',35,10),
    ('Vitamin C 1g','Vitamins','Bayer','tablet','1g','otc',0.70,30,'Ascorbic acid',420,60),
    ('Vitamin D3 2000IU','Vitamins','Abbott','capsule','2000IU','otc',0.60,30,'Cholecalciferol',8,45),
    ('Losartan 50mg','Cardiovascular','Sanofi','tablet','50mg','prescription',0.65,30,'Losartan',240,60),
    ('Atorvastatin 20mg','Cardiovascular','Pfizer','tablet','20mg','prescription',1.10,30,'Atorvastatin',150,30),
    ('Salbutamol inhaler','Respiratory','Medifarma','inhaler','100mcg','prescription',14.00,1,'Salbutamol',22,8),
    ('Cough syrup','Respiratory','Abbott','bottle','120ml','otc',11.00,1,'Dextromethorphan',6,12),
    ('Hydrocortisone cream','Skin care','Bayer','tube','1%','otc',8.00,1,'Hydrocortisone',45,10),
    ('Sunscreen SPF 50','Skin care','Sanofi','tube','60ml','otc',28.00,1,NULL,30,6),
    ('Elastic bandage','First aid','Medifarma','unit','10cm','otc',3.50,1,NULL,75,15),
    ('Tramadol 50mg','Controlled','Genfar','capsule','50mg','controlled',1.40,10,'Tramadol',60,20)
  ) AS x(name, category, lab, unit, strength, dispense, price, box, ingredient, stock, minimum)
  LOOP
    i := i + 1;
    INSERT INTO products (tenant_id, category_id, laboratory_id, tax_id, sku, name, base_unit, concentration, dispense_type, requires_cold_chain)
      VALUES (t,
        (SELECT id FROM categories WHERE tenant_id = t AND name = r.category AND deleted_at IS NULL LIMIT 1),
        (SELECT id FROM laboratories WHERE tenant_id = t AND name = r.lab AND deleted_at IS NULL LIMIT 1),
        CASE WHEN r.dispense = 'otc' THEN vat ELSE exempt END,
        'DEMO-' || lpad(i::text, 3, '0'), r.name, r.unit, r.strength, r.dispense::dispense_type, false)
      RETURNING id INTO pid;

    INSERT INTO product_presentations (tenant_id, product_id, name, units_per_presentation, barcode, sale_price, is_default)
      VALUES (t, pid, 'Unit', 1, '775000' || lpad(i::text, 4, '0') || '1', r.price, r.box = 1) RETURNING id INTO unit_id;
    IF r.box > 1 THEN
      INSERT INTO product_presentations (tenant_id, product_id, name, units_per_presentation, barcode, sale_price, is_default)
        VALUES (t, pid, 'Box x ' || r.box, r.box, '775000' || lpad(i::text, 4, '0') || '2', round(r.price * r.box * 0.85, 2), true)
        RETURNING id INTO box_id;
    END IF;

    IF r.ingredient IS NOT NULL THEN
      SELECT id INTO v FROM active_ingredients WHERE tenant_id = t AND name = r.ingredient AND deleted_at IS NULL;
      IF v IS NULL THEN INSERT INTO active_ingredients (tenant_id, name) VALUES (t, r.ingredient) RETURNING id INTO v; END IF;
      INSERT INTO product_ingredients (tenant_id, product_id, active_ingredient_id, strength) VALUES (t, pid, v, r.strength);
    END IF;

    INSERT INTO branch_products (tenant_id, branch_id, product_id, min_stock, max_stock, shelf_location)
      VALUES (t, main, pid, r.minimum, r.minimum * 8, chr(65 + (i % 5)) || '-' || (1 + i % 4));
    IF i % 6 = 0 THEN
      INSERT INTO branch_prices (tenant_id, branch_id, presentation_id, sale_price) VALUES (t, south, unit_id, round(r.price * 1.1, 2));
    END IF;

    cost := round(r.price * 0.6, 4);
    INSERT INTO product_lots (tenant_id, product_id, lot_number, expiry_date, manufacture_date)
      VALUES (t, pid, 'L' || lpad(i::text, 3, '0') || 'A',
        current_date + CASE WHEN i = 7 THEN -10 WHEN i IN (2, 9) THEN 20 WHEN i IN (11, 16) THEN 48 WHEN i = 17 THEN 80 ELSE 200 + i * 15 END,
        current_date - 200)
      RETURNING id INTO lot_a;
    INSERT INTO stock (tenant_id, branch_id, product_id, lot_id, quantity, avg_cost) VALUES (t, main, pid, lot_a, r.stock, cost);
    INSERT INTO stock_movements (tenant_id, branch_id, product_id, lot_id, user_id, type, quantity, unit_cost, reference_type, reference_id, created_at)
      VALUES (t, main, pid, lot_a, admin, 'purchase', r.stock, cost, 'goods_receipt', receipt, now() - interval '65 days');
    INSERT INTO goods_receipt_items (tenant_id, goods_receipt_id, presentation_id, lot_id, quantity, unit_cost)
      VALUES (t, receipt, unit_id, lot_a, r.stock, cost);

    IF i <= 10 THEN
      INSERT INTO product_lots (tenant_id, product_id, lot_number, expiry_date) VALUES (t, pid, 'L' || lpad(i::text, 3, '0') || 'B', current_date + 500)
        RETURNING id INTO lot_b;
      INSERT INTO stock (tenant_id, branch_id, product_id, lot_id, quantity, avg_cost) VALUES (t, south, pid, lot_b, 40 + i * 5, cost);
      INSERT INTO stock_movements (tenant_id, branch_id, product_id, lot_id, user_id, type, quantity, unit_cost, reference_type, reference_id, created_at)
        VALUES (t, south, pid, lot_b, admin, 'purchase', 40 + i * 5, cost, 'goods_receipt', receipt_south, now() - interval '40 days');
      INSERT INTO goods_receipt_items (tenant_id, goods_receipt_id, presentation_id, lot_id, quantity, unit_cost)
        VALUES (t, receipt_south, unit_id, lot_b, 40 + i * 5, cost);
    END IF;
  END LOOP;

  UPDATE goods_receipts g SET total = (SELECT round(sum(quantity * unit_cost), 2) FROM goods_receipt_items WHERE goods_receipt_id = g.id)
    WHERE g.id IN (receipt, receipt_south);

  SELECT id INTO open_session FROM cash_sessions WHERE tenant_id = t AND cash_register_id = reg AND status = 'open';
  INSERT INTO cash_sessions (tenant_id, cash_register_id, opened_by, closed_by, status, opening_amount, expected_amount, counted_amount, opened_at, closed_at)
    VALUES (t, reg, admin, admin, 'closed', 100, 100, 100, now() - interval '60 days', now() - interval '1 day') RETURNING id INTO old_session;
  IF open_session IS NULL THEN
    INSERT INTO cash_sessions (tenant_id, cash_register_id, opened_by, status, opening_amount, opened_at)
      VALUES (t, reg, admin, 'open', 150, date_trunc('day', now())) RETURNING id INTO open_session;
  END IF;
  INSERT INTO cash_movements (tenant_id, cash_session_id, user_id, amount, reason)
    VALUES (t, open_session, admin, -20, 'Delivery payment'), (t, open_session, admin, 50, 'Change from the bank');

  -- 140 sales across the last 60 days, most of them in the recent half.
  SELECT count(*) INTO seq FROM sales WHERE tenant_id = t AND branch_id = main;
  FOR n IN 1..140 LOOP
    d := CASE WHEN n <= 55 THEN 30 + (n * 7) % 30 ELSE (n * 11) % 30 END;
    sold_at := date_trunc('day', now()) - make_interval(days => d) + make_interval(hours => 9 + n % 10, mins => (n * 13) % 60);
    IF sold_at > now() THEN sold_at := now() - make_interval(mins => n % 90); END IF;
    session := CASE WHEN d = 0 THEN open_session ELSE old_session END;
    cust := CASE WHEN n % 3 = 0 THEN (SELECT id FROM customers WHERE tenant_id = t ORDER BY document_number OFFSET n % 8 LIMIT 1) END;
    seq := seq + 1;
    INSERT INTO sales (tenant_id, branch_id, cash_session_id, customer_id, user_id, number, status, completed_at, created_at)
      VALUES (t, main, session, cust, admin, 'V-' || lpad(seq::text, 6, '0'), 'completed', sold_at, sold_at) RETURNING id INTO sale;
    subtotal := 0; taxes_sum := 0;
    FOR i IN 0..(n % 3) LOOP
      SELECT p.id AS product, pp.id AS presentation, pp.sale_price, pp.units_per_presentation AS units, x.rate, s.lot_id, s.avg_cost
        INTO r
        FROM products p
        JOIN product_presentations pp ON pp.product_id = p.id AND pp.name = 'Unit'
        JOIN taxes x ON x.id = p.tax_id
        JOIN stock s ON s.product_id = p.id AND s.branch_id = main AND s.quantity > 60
        JOIN product_lots l ON l.id = s.lot_id AND l.expiry_date > current_date
        WHERE p.tenant_id = t AND p.sku LIKE 'DEMO-%' AND p.dispense_type = 'otc'
        ORDER BY md5(p.sku || n::text || i::text) LIMIT 1;
      EXIT WHEN r.product IS NULL;
      qty := 1 + (n + i) % 4;
      sub := round(r.sale_price * qty, 2); tax := round(sub * r.rate, 2);
      INSERT INTO sale_items (tenant_id, sale_id, presentation_id, quantity, unit_price, tax_rate, total)
        VALUES (t, sale, r.presentation, qty, r.sale_price, r.rate, sub + tax) RETURNING id INTO item;
      INSERT INTO sale_item_lots (tenant_id, sale_item_id, lot_id, quantity, unit_cost) VALUES (t, item, r.lot_id, qty, r.avg_cost);
      UPDATE stock SET quantity = quantity - qty WHERE tenant_id = t AND branch_id = main AND product_id = r.product AND lot_id = r.lot_id;
      UPDATE stock_movements SET quantity = quantity WHERE false;
      INSERT INTO stock_movements (tenant_id, branch_id, product_id, lot_id, user_id, type, quantity, unit_cost, reference_type, reference_id, created_at)
        VALUES (t, main, r.product, r.lot_id, admin, 'sale', -qty, r.avg_cost, 'sale', sale, sold_at);
      subtotal := subtotal + sub; taxes_sum := taxes_sum + tax;
    END LOOP;
    UPDATE sales SET subtotal = sales_sub.a, tax_total = sales_sub.b, total = sales_sub.a + sales_sub.b
      FROM (SELECT subtotal AS a, taxes_sum AS b) sales_sub WHERE sales.id = sale;
    method := (ARRAY['cash','cash','cash','card','card','insurance','bank_transfer'])[1 + n % 7]::payment_method;
    INSERT INTO payments (tenant_id, sale_id, method, amount, created_at) VALUES (t, sale, method, subtotal + taxes_sum, sold_at);
    IF n % 6 = 0 THEN
      INSERT INTO invoices (tenant_id, sale_id, document_type, series, number, status, fiscal_data, issued_at, created_at)
        VALUES (t, sale, 'receipt', 'B001', 'B001-' || lpad((n / 6)::text, 6, '0'),
          CASE WHEN n % 24 = 0 THEN 'pending' ELSE 'issued' END::invoice_status, '{}',
          CASE WHEN n % 24 = 0 THEN NULL ELSE sold_at END, sold_at);
    END IF;
  END LOOP;

  -- Purchase orders in several states.
  SELECT count(*) INTO seq FROM purchase_orders WHERE tenant_id = t;
  n := 0;
  FOR r IN SELECT id, row_number() OVER (ORDER BY name) AS k FROM suppliers WHERE tenant_id = t AND deleted_at IS NULL ORDER BY name LIMIT 4 LOOP
    seq := seq + 1;
    INSERT INTO purchase_orders (tenant_id, branch_id, supplier_id, created_by, number, status, expected_date)
      VALUES (t, main, r.id, admin, 'PO-' || lpad(seq::text, 6, '0'),
        (ARRAY['draft','sent','sent','cancelled'])[r.k]::purchase_status, current_date + (r.k * 4)::int)
      RETURNING id INTO po;
    INSERT INTO purchase_order_items (tenant_id, purchase_order_id, presentation_id, quantity, unit_cost)
      SELECT t, po, pp.id, 20 + r.k * 10, round(pp.sale_price * 0.6, 4)
      FROM product_presentations pp JOIN products p ON p.id = pp.product_id
      WHERE p.tenant_id = t AND p.sku LIKE 'DEMO-%' AND pp.name = 'Unit' ORDER BY md5(p.sku || r.k::text) LIMIT 4;
    UPDATE purchase_orders SET total = (SELECT round(sum(quantity * unit_cost), 2) FROM purchase_order_items WHERE purchase_order_id = po) WHERE id = po;
  END LOOP;

  -- Transfers: one waiting to be sent and one already received.
  INSERT INTO stock_transfers (tenant_id, from_branch_id, to_branch_id, created_by, status) VALUES (t, main, south, admin, 'draft')
    RETURNING id INTO transfer;
  INSERT INTO stock_transfer_items (tenant_id, transfer_id, product_id, lot_id, quantity_sent)
    SELECT t, transfer, s.product_id, s.lot_id, 10 FROM stock s WHERE s.tenant_id = t AND s.branch_id = main AND s.quantity > 100 LIMIT 3;
  INSERT INTO stock_transfers (tenant_id, from_branch_id, to_branch_id, created_by, received_by, status, sent_at, received_at)
    VALUES (t, south, main, admin, admin, 'received', now() - interval '12 days', now() - interval '11 days') RETURNING id INTO transfer;
  INSERT INTO stock_transfer_items (tenant_id, transfer_id, product_id, lot_id, quantity_sent, quantity_received)
    SELECT t, transfer, s.product_id, s.lot_id, 5, 5 FROM stock s WHERE s.tenant_id = t AND s.branch_id = south LIMIT 2;

  FOR r IN SELECT c.id, row_number() OVER (ORDER BY c.document_number) AS k FROM customers c WHERE c.tenant_id = t ORDER BY c.document_number LIMIT 6 LOOP
    INSERT INTO prescriptions (tenant_id, customer_id, doctor_name, doctor_license, number, issued_at, expires_at)
      VALUES (t, r.id, (ARRAY['Dr. Rivera','Dr. Chen','Dr. Morales'])[1 + r.k % 3], 'MD-' || (1000 + r.k), 'RX-' || (500 + r.k),
        current_date - (r.k * 3)::int, current_date + 30)
      RETURNING id INTO rx;
    INSERT INTO prescription_items (tenant_id, prescription_id, product_id, quantity_prescribed, instructions)
      SELECT t, rx, p.id, 30, 'One every 12 hours' FROM products p
      WHERE p.tenant_id = t AND p.sku LIKE 'DEMO-%' AND p.dispense_type <> 'otc' ORDER BY md5(p.sku || r.k::text) LIMIT 1;
  END LOOP;

  INSERT INTO audit_logs (tenant_id, user_id, branch_id, action, entity, created_at)
    SELECT t, admin, main, x.action, x.entity, now() - make_interval(hours => x.ago)
    FROM (VALUES ('POST /products','products',2), ('POST /sales','sales',3), ('PATCH /customers/:id','customers',8),
                 ('POST /goods-receipts','goods-receipts',26), ('POST /stock/adjustments','stock',50), ('POST /purchase-orders','purchase-orders',74)
    ) AS x(action, entity, ago);
END $$;

UPDATE cash_sessions c SET expected_amount = c.opening_amount + p.cash, counted_amount = c.opening_amount + p.cash
FROM (SELECT s.cash_session_id AS id, sum(pay.amount) AS cash FROM payments pay JOIN sales s ON s.id = pay.sale_id
      WHERE pay.method = 'cash' AND s.status <> 'voided' GROUP BY 1) p
WHERE p.id = c.id AND c.status = 'closed' AND c.tenant_id = (SELECT id FROM tenants WHERE slug = 'farmacia-demo');
SELECT 'products' AS table, count(*) FROM products p JOIN tenants t ON t.id = p.tenant_id WHERE t.slug = 'farmacia-demo'
UNION ALL SELECT 'categories', count(*) FROM categories c JOIN tenants t ON t.id = c.tenant_id WHERE t.slug = 'farmacia-demo'
UNION ALL SELECT 'sales', count(*) FROM sales s JOIN tenants t ON t.id = s.tenant_id WHERE t.slug = 'farmacia-demo'
UNION ALL SELECT 'stock rows', count(*) FROM stock s JOIN tenants t ON t.id = s.tenant_id WHERE t.slug = 'farmacia-demo'
UNION ALL SELECT 'invoices', count(*) FROM invoices i JOIN tenants t ON t.id = i.tenant_id WHERE t.slug = 'farmacia-demo';
