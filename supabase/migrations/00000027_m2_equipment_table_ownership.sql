-- Exported unchanged from the live migration history: 202610150027 m2_equipment_table_ownership.
-- Migration 0027: M2-004 Equipment & Fleet Management Table Ownership and Permissions Resolution
-- Schema: equipment
-- Owner: m2_equipment_owner

alter table equipment.equipment owner to m2_equipment_owner;
alter table equipment.allocations owner to m2_equipment_owner;
alter table equipment.usage_logs owner to m2_equipment_owner;
alter table equipment.fuel_logs owner to m2_equipment_owner;
alter table equipment.maintenance_schedules owner to m2_equipment_owner;
alter table equipment.maintenance_work_orders owner to m2_equipment_owner;
grant select, insert, update, delete on all tables in schema equipment to m2_equipment_owner;
grant select on all tables in schema equipment to postgres, m1_iam_owner;
-- Also ensure public wrapper functions have proper grants
grant execute on function public.create_equipment to authenticated, service_role;
grant execute on function public.list_equipment to authenticated, service_role;
grant execute on function public.allocate_equipment to authenticated, service_role;
grant execute on function public.return_equipment to authenticated, service_role;
grant execute on function public.record_equipment_usage to authenticated, service_role;
grant execute on function public.record_equipment_fuel to authenticated, service_role;
grant execute on function public.create_maintenance_work_order to authenticated, service_role;
grant execute on function public.complete_maintenance_work_order to authenticated, service_role;
grant execute on function public.get_equipment_summary to authenticated, service_role;
