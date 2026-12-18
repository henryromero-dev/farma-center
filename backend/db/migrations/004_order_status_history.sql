ALTER TABLE sales ADD COLUMN order_status text
  CHECK (order_status IN ('requested', 'in_review', 'approved', 'ready', 'completed', 'cancelled'));

CREATE TABLE order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('requested', 'in_review', 'approved', 'ready', 'completed', 'cancelled')),
  changed_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id) REFERENCES tenants (id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, changed_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX ON order_status_history (tenant_id, sale_id);
ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON order_status_history USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
-- Append-only for the application, like audit_logs.
GRANT SELECT, INSERT ON order_status_history TO farmacenter_app;

-- Existing requests: only their creation is known for certain.
UPDATE sales SET order_status = CASE status WHEN 'draft' THEN 'requested' WHEN 'voided' THEN 'cancelled' ELSE 'completed' END
WHERE is_request;
INSERT INTO order_status_history (tenant_id, sale_id, status, changed_by, created_at)
SELECT tenant_id, id, 'requested', user_id, created_at FROM sales WHERE is_request;
