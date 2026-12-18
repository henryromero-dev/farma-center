ALTER TABLE sales ADD COLUMN is_request boolean NOT NULL DEFAULT false;

-- The Cashier role is replaced by Client. Users who had it become clients.
UPDATE roles
SET name = 'Client', permissions = '["branches:read", "catalog:read", "orders:read", "orders:write"]'
WHERE name IN ('Cashier', 'Cajero');
