-- Exported unchanged from the live migration history: 202610150023 m2_procurement_po_columns.
-- M2 Procurement: Add created_at and updated_at to procurement.purchase_orders
-- Migration 0023: Adds audit timestamp columns to purchase_orders

grant m2_procurement_owner to postgres;
alter table procurement.purchase_orders
  add column if not exists created_at timestamptz not null default statement_timestamp(),
  add column if not exists updated_at timestamptz not null default statement_timestamp();
revoke m2_procurement_owner from postgres;
