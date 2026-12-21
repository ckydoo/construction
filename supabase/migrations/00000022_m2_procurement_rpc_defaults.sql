-- Exported unchanged from the live migration history: 202610150022 m2_procurement_rpc_defaults.
-- M2 Procurement: Default parameters for RPC signatures
-- Migration 0022: Adds default null/default values for optional parameters in procurement RPCs

grant m2_procurement_owner to postgres;
--------------------------------------------------------------------------------
-- 1. create_material_request
--------------------------------------------------------------------------------
create or replace function rpc_private.create_material_request(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_request_code text default null,
  p_title text default null,
  p_urgency text default 'medium',
  p_notes text default null,
  p_items jsonb default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_req record;
  v_code text;
  v_item record;
  v_total numeric(14,2) := 0;
  v_audit_id uuid;
  v_item_id uuid;
  v_line_total numeric(14,2);
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.request') then
    raise exception 'forbidden: caller lacks procurement.request permission' using errcode = '42501';
  end if;

  if p_project_id is null or not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  if p_site_id is not null and not exists (
    select 1 from projects.sites where tenant_id = p_tenant_id and id = p_site_id and project_id = p_project_id
  ) then
    perform set_config('response.status', '404', true);
    raise exception 'site not found in project' using errcode = 'P0002';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'at least one request item is required' using errcode = '22023';
  end if;

  v_code := upper(btrim(p_request_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    raise exception 'invalid request code' using errcode = '22023';
  end if;

  if exists (select 1 from procurement.material_requests where tenant_id = p_tenant_id and request_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'request code % already exists', v_code using errcode = '23505';
  end if;

  for v_item in select * from jsonb_to_recordset(p_items) as x(
    item_description text, quantity numeric, unit text, estimated_unit_price numeric, notes text
  ) loop
    v_line_total := round(v_item.quantity * coalesce(v_item.estimated_unit_price, 0), 2);
    v_total := v_total + v_line_total;
  end loop;

  insert into procurement.material_requests (
    tenant_id, project_id, site_id, request_code, title, urgency,
    status, estimated_total, currency, requested_by, notes
  ) values (
    p_tenant_id, p_project_id, p_site_id, v_code, btrim(p_title),
    coalesce(p_urgency, 'medium'), 'submitted', v_total, 'USD', v_membership_id, p_notes
  ) returning * into v_req;

  for v_item in select * from jsonb_to_recordset(p_items) as x(
    item_description text, quantity numeric, unit text, estimated_unit_price numeric, notes text
  ) loop
    v_item_id := gen_random_uuid();
    v_line_total := round(v_item.quantity * coalesce(v_item.estimated_unit_price, 0), 2);

    insert into procurement.material_request_items (
      id, tenant_id, request_id, item_description, quantity, unit, estimated_unit_price, line_total, notes
    ) values (
      v_item_id, p_tenant_id, v_req.id, btrim(v_item.item_description), v_item.quantity, btrim(v_item.unit),
      coalesce(v_item.estimated_unit_price, 0), v_line_total, v_item.notes
    );
  end loop;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'material_request.created', 'material_request', v_req.id::text, 'succeeded',
    jsonb_build_object('request_code', v_req.request_code, 'estimated_total', v_total, 'project_id', p_project_id)
  );

  return rpc_private.get_material_request(p_tenant_id, v_req.id);
end;
$$;
alter function rpc_private.create_material_request(uuid, uuid, uuid, text, text, text, text, jsonb, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.create_material_request(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_request_code text default null,
  p_title text default null,
  p_urgency text default 'medium',
  p_notes text default null,
  p_items jsonb default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.create_material_request(
    p_tenant_id, p_project_id, p_site_id, p_request_code, p_title, p_urgency, p_notes, p_items, p_request_id, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 2. create_purchase_order
--------------------------------------------------------------------------------
create or replace function rpc_private.create_purchase_order(
  p_tenant_id uuid,
  p_po_code text,
  p_project_id uuid,
  p_site_id uuid default null,
  p_supplier_id uuid default null,
  p_request_id uuid default null,
  p_expected_delivery_date date default null,
  p_delivery_address text default null,
  p_notes text default null,
  p_items jsonb default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_po record;
  v_code text;
  v_item record;
  v_total numeric(14,2) := 0;
  v_audit_id uuid;
  v_po_item_id uuid;
  v_line_total numeric(14,2);
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.po') then
    raise exception 'forbidden: caller lacks procurement.po permission' using errcode = '42501';
  end if;

  if p_project_id is null or not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  if p_supplier_id is null or not exists (select 1 from procurement.suppliers where tenant_id = p_tenant_id and id = p_supplier_id and status = 'active') then
    perform set_config('response.status', '404', true);
    raise exception 'active supplier not found in tenant' using errcode = 'P0002';
  end if;

  if p_request_id is not null and not exists (
    select 1 from procurement.material_requests where tenant_id = p_tenant_id and id = p_request_id and status = 'approved'
  ) then
    perform set_config('response.status', '400', true);
    raise exception 'material request must be in approved status to generate purchase order' using errcode = '22023';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'at least one purchase order item is required' using errcode = '22023';
  end if;

  v_code := upper(btrim(p_po_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    raise exception 'invalid purchase order code' using errcode = '22023';
  end if;

  if exists (select 1 from procurement.purchase_orders where tenant_id = p_tenant_id and po_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'purchase order code % already exists', v_code using errcode = '23505';
  end if;

  for v_item in select * from jsonb_to_recordset(p_items) as x(
    item_description text, quantity numeric, unit text, unit_price numeric
  ) loop
    v_line_total := round(v_item.quantity * v_item.unit_price, 2);
    v_total := v_total + v_line_total;
  end loop;

  insert into procurement.purchase_orders (
    tenant_id, po_code, project_id, site_id, supplier_id, request_id,
    status, total_amount, currency, issued_by, expected_delivery_date, delivery_address, notes
  ) values (
    p_tenant_id, v_code, p_project_id, p_site_id, p_supplier_id, p_request_id,
    'issued', v_total, 'USD', v_membership_id, p_expected_delivery_date, p_delivery_address, p_notes
  ) returning * into v_po;

  for v_item in select * from jsonb_to_recordset(p_items) as x(
    item_description text, quantity numeric, unit text, unit_price numeric
  ) loop
    v_po_item_id := gen_random_uuid();
    v_line_total := round(v_item.quantity * v_item.unit_price, 2);

    insert into procurement.purchase_order_items (
      id, tenant_id, po_id, item_description, quantity, unit, unit_price, line_total, received_quantity
    ) values (
      v_po_item_id, p_tenant_id, v_po.id, btrim(v_item.item_description), v_item.quantity, btrim(v_item.unit),
      v_item.unit_price, v_line_total, 0
    );
  end loop;

  if p_request_id is not null then
    update procurement.material_requests
    set status = 'ordered', updated_at = clock_timestamp()
    where tenant_id = p_tenant_id and id = p_request_id;
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id_audit, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'purchase_order.issued', 'purchase_order', v_po.id::text, 'succeeded',
    jsonb_build_object('po_code', v_po.po_code, 'total_amount', v_total, 'supplier_id', p_supplier_id, 'request_id', p_request_id)
  );

  return rpc_private.get_purchase_order(p_tenant_id, v_po.id);
end;
$$;
alter function rpc_private.create_purchase_order(uuid, text, uuid, uuid, uuid, uuid, date, text, text, jsonb, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.create_purchase_order(
  p_tenant_id uuid,
  p_po_code text,
  p_project_id uuid,
  p_site_id uuid default null,
  p_supplier_id uuid default null,
  p_request_id uuid default null,
  p_expected_delivery_date date default null,
  p_delivery_address text default null,
  p_notes text default null,
  p_items jsonb default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.create_purchase_order(
    p_tenant_id, p_po_code, p_project_id, p_site_id, p_supplier_id, p_request_id,
    p_expected_delivery_date, p_delivery_address, p_notes, p_items, p_request_id_audit, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 3. confirm_goods_receipt
--------------------------------------------------------------------------------
create or replace function rpc_private.confirm_goods_receipt(
  p_tenant_id uuid,
  p_po_id uuid,
  p_receipt_code text,
  p_delivery_note_ref text default null,
  p_condition_notes text default null,
  p_discrepancy_reported boolean default false,
  p_items jsonb default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_po record;
  v_code text;
  v_receipt record;
  v_item record;
  v_po_item record;
  v_receipt_item_id uuid;
  v_all_delivered boolean := true;
  v_any_received boolean := false;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.receive') then
    raise exception 'forbidden: caller lacks procurement.receive permission' using errcode = '42501';
  end if;

  select * into v_po from procurement.purchase_orders
  where tenant_id = p_tenant_id and id = p_po_id
  for update;

  if v_po.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'purchase order not found' using errcode = 'P0002';
  end if;

  if v_po.status not in ('issued', 'partially_delivered') then
    perform set_config('response.status', '400', true);
    raise exception 'purchase order is already % and cannot accept new receipts', v_po.status using errcode = '22023';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'at least one received item is required' using errcode = '22023';
  end if;

  v_code := upper(btrim(p_receipt_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    raise exception 'invalid receipt code' using errcode = '22023';
  end if;

  if exists (select 1 from procurement.goods_receipts where tenant_id = p_tenant_id and receipt_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'receipt code % already exists', v_code using errcode = '23505';
  end if;

  insert into procurement.goods_receipts (
    tenant_id, receipt_code, po_id, project_id, site_id, received_by,
    delivery_note_ref, status, condition_notes, discrepancy_reported
  ) values (
    p_tenant_id, v_code, p_po_id, v_po.project_id, v_po.site_id, v_membership_id,
    p_delivery_note_ref, 'confirmed', p_condition_notes, coalesce(p_discrepancy_reported, false)
  ) returning * into v_receipt;

  for v_item in select * from jsonb_to_recordset(p_items) as x(
    po_item_id uuid, quantity_received numeric, unit text, remarks text
  ) loop
    if v_item.quantity_received <= 0 then
      raise exception 'received quantity must be positive' using errcode = '22023';
    end if;

    select * into v_po_item from procurement.purchase_order_items
    where tenant_id = p_tenant_id and po_id = p_po_id and id = v_item.po_item_id
    for update;

    if v_po_item.id is null then
      raise exception 'item % not found in purchase order', v_item.po_item_id using errcode = '22023';
    end if;

    v_receipt_item_id := gen_random_uuid();
    insert into procurement.goods_receipt_items (
      id, tenant_id, receipt_id, po_item_id, quantity_received, unit, remarks
    ) values (
      v_receipt_item_id, p_tenant_id, v_receipt.id, v_item.po_item_id, v_item.quantity_received, btrim(v_item.unit), v_item.remarks
    );

    update procurement.purchase_order_items
    set received_quantity = received_quantity + v_item.quantity_received
    where tenant_id = p_tenant_id and id = v_item.po_item_id;
  end loop;

  for v_po_item in select * from procurement.purchase_order_items where tenant_id = p_tenant_id and po_id = p_po_id loop
    if v_po_item.received_quantity < v_po_item.quantity then
      v_all_delivered := false;
    end if;
    if v_po_item.received_quantity > 0 then
      v_any_received := true;
    end if;
  end loop;

  update procurement.purchase_orders
  set status = case when v_all_delivered then 'delivered' else 'partially_delivered' end,
      updated_at = clock_timestamp(),
      version = version + 1
  where tenant_id = p_tenant_id and id = p_po_id;

  if v_all_delivered and v_po.request_id is not null then
    update procurement.material_requests
    set status = 'fulfilled', updated_at = clock_timestamp()
    where tenant_id = p_tenant_id and id = v_po.request_id;
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id_audit, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'goods_receipt.confirmed', 'goods_receipt', v_receipt.id::text, 'succeeded',
    jsonb_build_object('receipt_code', v_receipt.receipt_code, 'po_id', p_po_id, 'all_delivered', v_all_delivered)
  );

  return jsonb_build_object(
    'id', v_receipt.id,
    'tenant_id', v_receipt.tenant_id,
    'receipt_code', v_receipt.receipt_code,
    'po_id', v_receipt.po_id,
    'project_id', v_receipt.project_id,
    'site_id', v_receipt.site_id,
    'received_by', v_receipt.received_by,
    'received_at', v_receipt.received_at,
    'delivery_note_ref', v_receipt.delivery_note_ref,
    'status', v_receipt.status,
    'condition_notes', v_receipt.condition_notes,
    'discrepancy_reported', v_receipt.discrepancy_reported,
    'po_status', case when v_all_delivered then 'delivered' else 'partially_delivered' end
  );
end;
$$;
alter function rpc_private.confirm_goods_receipt(uuid, uuid, text, text, text, boolean, jsonb, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.confirm_goods_receipt(
  p_tenant_id uuid,
  p_po_id uuid,
  p_receipt_code text,
  p_delivery_note_ref text default null,
  p_condition_notes text default null,
  p_discrepancy_reported boolean default false,
  p_items jsonb default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.confirm_goods_receipt(
    p_tenant_id, p_po_id, p_receipt_code, p_delivery_note_ref,
    p_condition_notes, p_discrepancy_reported, p_items, p_request_id_audit, p_correlation_id
  );
end;
$$;
revoke m2_procurement_owner from postgres;
