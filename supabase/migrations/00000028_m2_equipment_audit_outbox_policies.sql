-- Exported unchanged from the live migration history: 202610150028 m2_equipment_audit_outbox_policies.
-- Migration 0028: M2-004 Equipment & Fleet Management Audit and Outbox Policies
-- Schema: operations
-- Roles: m2_equipment_owner

create policy equipment_owner_audit_events on operations.audit_events
  for all to m2_equipment_owner using (true) with check (true);
create policy equipment_owner_outbox_events on operations.outbox_events
  for all to m2_equipment_owner using (true) with check (true);
