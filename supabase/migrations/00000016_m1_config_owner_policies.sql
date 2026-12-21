-- Exported unchanged from the live migration history: 202610150016 m1_config_owner_policies.
-- M1-005: RLS Policies for m1_config_owner
-- Migration 0016: Enables m1_config_owner to manage configuration tables under FORCE ROW LEVEL SECURITY

grant m1_platform_owner, m1_operations_owner, m1_config_owner to postgres;
-- 1. Policies for m1_config_owner on platform module tables
drop policy if exists config_owner_module_definitions on platform.module_definitions;
create policy config_owner_module_definitions on platform.module_definitions to m1_config_owner using (true) with check (true);
drop policy if exists config_owner_module_dependencies on platform.module_dependencies;
create policy config_owner_module_dependencies on platform.module_dependencies to m1_config_owner using (true) with check (true);
-- 2. Policies for m1_config_owner on tenant_config tables
drop policy if exists config_owner_tenant_entitlements on tenant_config.tenant_entitlements;
create policy config_owner_tenant_entitlements on tenant_config.tenant_entitlements to m1_config_owner using (true) with check (true);
drop policy if exists config_owner_tenant_modules on tenant_config.tenant_modules;
create policy config_owner_tenant_modules on tenant_config.tenant_modules to m1_config_owner using (true) with check (true);
drop policy if exists config_owner_setting_definitions on tenant_config.setting_definitions;
create policy config_owner_setting_definitions on tenant_config.setting_definitions to m1_config_owner using (true) with check (true);
drop policy if exists config_owner_setting_versions on tenant_config.setting_versions;
create policy config_owner_setting_versions on tenant_config.setting_versions to m1_config_owner using (true) with check (true);
drop policy if exists config_owner_setting_heads on tenant_config.setting_heads;
create policy config_owner_setting_heads on tenant_config.setting_heads to m1_config_owner using (true) with check (true);
drop policy if exists config_owner_setting_values on tenant_config.setting_values;
create policy config_owner_setting_values on tenant_config.setting_values to m1_config_owner using (true) with check (true);
-- 3. Policies for m1_config_owner on operations tables
drop policy if exists config_owner_audit_insert on operations.audit_events;
create policy config_owner_audit_insert on operations.audit_events for insert to m1_config_owner with check (true);
drop policy if exists config_owner_outbox_insert on operations.outbox_events;
create policy config_owner_outbox_insert on operations.outbox_events for insert to m1_config_owner with check (true);
drop policy if exists config_owner_idempotency on operations.idempotency_records;
create policy config_owner_idempotency on operations.idempotency_records to m1_config_owner using (true) with check (true);
revoke m1_platform_owner, m1_operations_owner, m1_config_owner from postgres;
