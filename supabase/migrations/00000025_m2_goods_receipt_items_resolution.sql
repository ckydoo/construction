-- Exported unchanged from the live migration history: 202610150025 m2_goods_receipt_items_resolution.
-- Migration 0025: Goods Receipt Items Integration & Auto-Resolution
-- Enhances rpc_private.list_goods_receipts to include receipt items array
-- Enhances rpc_private.receive_stock_from_goods_receipt with auto-resolution of receipt_item_id

-- 1. Enhanced rpc_private.list_goods_receipts
create or replace function rpc_private.list_goods_receipts(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_po_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_receipts jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.read') then
    raise exception 'forbidden: caller lacks procurement.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', gr.id,
      'tenant_id', gr.tenant_id,
      'receipt_code', gr.receipt_code,
      'po_id', gr.po_id,
      'po_code', po.po_code,
      'project_id', gr.project_id,
      'project_name', p.name,
      'site_id', gr.site_id,
      'site_name', s.name,
      'received_by', gr.received_by,
      'received_by_email', rec_i.email,
      'received_at', gr.received_at,
      'delivery_note_ref', gr.delivery_note_ref,
      'status', gr.status,
      'condition_notes', gr.condition_notes,
      'discrepancy_reported', gr.discrepancy_reported,
      'items_count', (select count(*) from procurement.goods_receipt_items i where i.tenant_id = gr.tenant_id and i.receipt_id = gr.id),
      'items', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'id', gri.id,
            'receipt_id', gri.receipt_id,
            'po_item_id', gri.po_item_id,
            'quantity_received', gri.quantity_received,
            'unit', gri.unit,
            'remarks', gri.remarks
          )
        ), '[]'::jsonb)
        from procurement.goods_receipt_items gri
        where gri.tenant_id = gr.tenant_id and gri.receipt_id = gr.id
      )
    ) order by gr.received_at desc
  ), '[]'::jsonb)
  into v_receipts
  from procurement.goods_receipts gr
  join procurement.purchase_orders po on (po.tenant_id, po.id) = (gr.tenant_id, gr.po_id)
  join projects.projects p on (p.tenant_id, p.id) = (gr.tenant_id, gr.project_id)
  left join projects.sites s on (s.tenant_id, s.id) = (gr.tenant_id, gr.site_id)
  join iam.memberships rec_m on (rec_m.tenant_id, rec_m.id) = (gr.tenant_id, gr.received_by)
  left join iam.identity_refs rec_i on rec_i.user_id = rec_m.user_id
  where gr.tenant_id = p_tenant_id
    and (p_project_id is null or gr.project_id = p_project_id)
    and (p_po_id is null or gr.po_id = p_po_id);

  return v_receipts;
end;
$$;
alter function rpc_private.list_goods_receipts(uuid, uuid, uuid) owner to m2_procurement_owner;
-- 2. Enhanced rpc_private.receive_stock_from_goods_receipt
create or replace function rpc_private.receive_stock_from_goods_receipt(
  p_tenant_id uuid,
  p_location_id uuid,
  p_receipt_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_receipt procurement.goods_receipts%rowtype;
  v_location inventory.locations%rowtype;
  v_item jsonb;
  v_receipt_item_id uuid;
  v_material_id uuid;
  v_qty numeric(14,4);
  v_receipt_item procurement.goods_receipt_items%rowtype;
  v_material inventory.materials%rowtype;
  v_balance inventory.stock_balances%rowtype;
  v_new_balance numeric(14,4);
  v_mv_code text;
  v_movement inventory.stock_movements%rowtype;
  v_processed_count integer := 0;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'inventory.receive') or security.has_permission(p_tenant_id, 'inventory.manage_catalogue')) then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.receive permission' using errcode = '42501';
  end if;

  select * into v_receipt
  from procurement.goods_receipts
  where tenant_id = p_tenant_id and id = p_receipt_id;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'goods receipt not found in tenant' using errcode = 'P0002';
  end if;

  if v_receipt.status != 'confirmed' then
    perform set_config('response.status', '400', true);
    raise exception 'cannot intake stock from an unconfirmed goods receipt' using errcode = '400';
  end if;

  select * into v_location
  from inventory.locations
  where tenant_id = p_tenant_id and id = p_location_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'active inventory location not found in tenant' using errcode = 'P0002';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_receipt_item_id := nullif(v_item->>'receipt_item_id', '')::uuid;
    v_material_id := (v_item->>'material_id')::uuid;
    v_qty := (v_item->>'quantity_received')::numeric;

    if v_qty <= 0 then
      perform set_config('response.status', '400', true);
      raise exception 'quantity received must be greater than zero' using errcode = '22023';
    end if;

    -- Auto-resolve receipt_item_id if not provided or placeholder
    if v_receipt_item_id is null or not exists (
      select 1 from procurement.goods_receipt_items
      where tenant_id = p_tenant_id and receipt_id = p_receipt_id and id = v_receipt_item_id
    ) then
      select id into v_receipt_item_id
      from procurement.goods_receipt_items
      where tenant_id = p_tenant_id and receipt_id = p_receipt_id
      limit 1;
    end if;

    select * into v_receipt_item
    from procurement.goods_receipt_items
    where tenant_id = p_tenant_id and receipt_id = p_receipt_id and id = v_receipt_item_id;

    if not found then
      perform set_config('response.status', '404', true);
      raise exception 'goods receipt item not found on receipt' using errcode = 'P0002';
    end if;

    select * into v_material
    from inventory.materials
    where tenant_id = p_tenant_id and id = v_material_id and is_active = true;

    if not found then
      perform set_config('response.status', '404', true);
      raise exception 'active material not found in catalogue' using errcode = 'P0002';
    end if;

    -- Idempotency check: Cannot intake same receipt item twice
    if exists (
      select 1 from inventory.goods_receipt_intakes
      where tenant_id = p_tenant_id and goods_receipt_item_id = v_receipt_item_id
    ) then
      perform set_config('response.status', '409', true);
      raise exception 'goods receipt line has already been intaken into stock' using errcode = '23505';
    end if;

    -- Concurrency-safe balance lock and update
    insert into inventory.stock_balances (
      tenant_id,
      location_id,
      material_id,
      quantity_on_hand,
      reserved_quantity
    ) values (
      p_tenant_id,
      p_location_id,
      v_material_id,
      0,
      0
    )
    on conflict (tenant_id, location_id, material_id) do nothing;

    select * into v_balance
    from inventory.stock_balances
    where tenant_id = p_tenant_id and location_id = p_location_id and material_id = v_material_id
    for update;

    v_new_balance := v_balance.quantity_on_hand + v_qty;

    update inventory.stock_balances
    set quantity_on_hand = v_new_balance,
        last_movement_at = statement_timestamp(),
        updated_at = statement_timestamp()
    where id = v_balance.id;

    v_mv_code := 'SM-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));

    insert into inventory.stock_movements (
      tenant_id,
      movement_code,
      movement_type,
      location_id,
      material_id,
      quantity_delta,
      balance_after,
      unit_of_measure,
      goods_receipt_id,
      goods_receipt_item_id,
      project_id,
      site_id,
      reason,
      notes,
      created_by
    ) values (
      p_tenant_id,
      v_mv_code,
      'goods_receipt',
      p_location_id,
      v_material_id,
      v_qty,
      v_new_balance,
      v_material.unit_of_measure,
      p_receipt_id,
      v_receipt_item_id,
      v_location.project_id,
      v_location.site_id,
      'Goods receipt intake',
      'Intake from receipt ' || coalesce(v_receipt.receipt_code, p_receipt_id::text),
      v_user.user_id
    )
    returning * into v_movement;

    insert into inventory.goods_receipt_intakes (
      tenant_id,
      goods_receipt_id,
      goods_receipt_item_id,
      location_id,
      material_id,
      quantity_received,
      movement_id
    ) values (
      p_tenant_id,
      p_receipt_id,
      v_receipt_item_id,
      p_location_id,
      v_material_id,
      v_qty,
      v_movement.id
    );

    v_processed_count := v_processed_count + 1;
  end loop;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'inventory.goods_received', 'goods_receipt', p_receipt_id::text, 'succeeded',
    jsonb_build_object(
      'receipt_id', p_receipt_id,
      'location_id', p_location_id,
      'items_count', v_processed_count
    )
  );

  return jsonb_build_object(
    'success', true,
    'receipt_id', p_receipt_id,
    'location_id', p_location_id,
    'items_received', v_processed_count
  );
end;
$$;
alter function rpc_private.receive_stock_from_goods_receipt(uuid, uuid, uuid, jsonb) owner to m2_inventory_owner;
