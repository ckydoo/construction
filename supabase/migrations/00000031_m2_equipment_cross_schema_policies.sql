-- Exported unchanged from the live migration history: 202610150031 m2_equipment_cross_schema_policies.
-- Migration 0031: M2-004 Equipment Cross-Schema RLS Read Policies
-- Grants SELECT RLS policies to m2_equipment_owner on referenced domain tables

create policy equipment_owner_projects on projects.projects
  for select to m2_equipment_owner using (true);
create policy equipment_owner_sites on projects.sites
  for select to m2_equipment_owner using (true);
create policy equipment_owner_tasks on projects.tasks
  for select to m2_equipment_owner using (true);
create policy equipment_owner_memberships on iam.memberships
  for select to m2_equipment_owner using (true);
create policy equipment_owner_identity_refs on iam.identity_refs
  for select to m2_equipment_owner using (true);
create policy equipment_owner_suppliers on procurement.suppliers
  for select to m2_equipment_owner using (true);
create policy equipment_owner_tenants on platform.tenants
  for select to m2_equipment_owner using (true);
