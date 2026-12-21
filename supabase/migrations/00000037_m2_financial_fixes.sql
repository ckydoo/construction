-- Exported unchanged from the live migration history: 202610150037 m2_financial_fixes.
-- Migration: 202610150037_m2_financial_fixes.sql
-- Description: Fix audit event correlation_id null constraints and nested aggregation in financial summary

-- 1. Fix rpc_private.create_cost_code
create or replace function rpc_private.create_cost_code(
  p_tenant_id uuid,
  p_code text,
  p_name text,
  p_category text,
  p_description text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_record finance.cost_codes;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.manage_budget') then
    raise exception 'Permission finance.manage_budget required' using errcode = '42501';
  end if;

  if exists (select 1 from finance.cost_codes where tenant_id = p_tenant_id and code = trim(p_code)) then
    raise exception 'Cost code % already exists', trim(p_code) using errcode = '23505';
  end if;

  insert into finance.cost_codes (
    tenant_id,
    code,
    name,
    category,
    description
  ) values (
    p_tenant_id,
    trim(p_code),
    trim(p_name),
    trim(p_category),
    trim(p_description)
  )
  returning * into v_record;

  -- Record audit event with non-null correlation_id
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'create_cost_code', 'cost_code', v_record.id, 'success',
    jsonb_build_object('code', v_record.code, 'name', v_record.name, 'category', v_record.category)
  );

  return jsonb_build_object(
    'id', v_record.id,
    'tenant_id', v_record.tenant_id,
    'code', v_record.code,
    'name', v_record.name,
    'category', v_record.category,
    'description', v_record.description,
    'is_active', v_record.is_active,
    'created_at', v_record.created_at
  );
end;
$$;
alter function rpc_private.create_cost_code owner to m2_finance_owner;
-- 2. Fix rpc_private.create_project_budget
create or replace function rpc_private.create_project_budget(
  p_tenant_id uuid,
  p_project_id uuid,
  p_budget_code text,
  p_title text,
  p_currency text default 'USD',
  p_contingency_amount numeric default 0.00,
  p_notes text default null,
  p_lines jsonb default '[]'::jsonb,
  p_request_id uuid default null,
  p_correlation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_budget finance.project_budgets;
  v_line jsonb;
  v_cost_code_id uuid;
  v_line_amount numeric(15, 2);
  v_line_desc text;
  v_total_baseline numeric(15, 2) := 0.00;
  v_version integer := 1;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.manage_budget') then
    raise exception 'Permission finance.manage_budget required' using errcode = '42501';
  end if;

  if not exists (select 1 from projects.projects where id = p_project_id and tenant_id = p_tenant_id) then
    raise exception 'Project not found in current tenant' using errcode = 'P0002';
  end if;

  if exists (select 1 from finance.project_budgets where tenant_id = p_tenant_id and budget_code = trim(p_budget_code)) then
    raise exception 'Budget code % already exists', trim(p_budget_code) using errcode = '23505';
  end if;

  select coalesce(max(version), 0) + 1 into v_version
  from finance.project_budgets
  where tenant_id = p_tenant_id and project_id = p_project_id;

  insert into finance.project_budgets (
    tenant_id,
    project_id,
    budget_code,
    title,
    currency,
    baseline_amount,
    revised_amount,
    contingency_amount,
    status,
    version,
    notes,
    created_by_user_id
  ) values (
    p_tenant_id,
    p_project_id,
    trim(p_budget_code),
    trim(p_title),
    upper(trim(coalesce(p_currency, 'USD'))),
    0.00,
    0.00,
    greatest(coalesce(p_contingency_amount, 0.00), 0.00),
    'draft',
    v_version,
    trim(p_notes),
    v_user_id
  )
  returning * into v_budget;

  for v_line in select * from jsonb_array_elements(p_lines)
  loop
    v_cost_code_id := (v_line->>'cost_code_id')::uuid;
    if v_cost_code_id is null then
      v_cost_code_id := (v_line->>'costCodeId')::uuid;
    end if;

    v_line_amount := coalesce((v_line->>'original_amount')::numeric, (v_line->>'originalAmount')::numeric, 0.00);
    v_line_desc := coalesce(v_line->>'description', '');

    if v_cost_code_id is not null and v_line_amount >= 0 then
      insert into finance.budget_lines (
        tenant_id,
        budget_id,
        cost_code_id,
        description,
        original_amount,
        revised_amount,
        committed_amount,
        actual_amount
      ) values (
        p_tenant_id,
        v_budget.id,
        v_cost_code_id,
        v_line_desc,
        v_line_amount,
        v_line_amount,
        0.00,
        0.00
      );
      v_total_baseline := v_total_baseline + v_line_amount;
    end if;
  end loop;

  update finance.project_budgets
  set baseline_amount = v_total_baseline,
      revised_amount = v_total_baseline + contingency_amount,
      updated_at = clock_timestamp()
  where id = v_budget.id
  returning * into v_budget;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'create_project_budget', 'project_budget', v_budget.id, 'success',
    jsonb_build_object(
      'budget_code', v_budget.budget_code,
      'project_id', p_project_id,
      'baseline_amount', v_total_baseline,
      'lines_count', jsonb_array_length(p_lines)
    )
  );

  return jsonb_build_object(
    'id', v_budget.id,
    'tenant_id', v_budget.tenant_id,
    'project_id', v_budget.project_id,
    'budget_code', v_budget.budget_code,
    'title', v_budget.title,
    'currency', v_budget.currency,
    'baseline_amount', v_budget.baseline_amount,
    'revised_amount', v_budget.revised_amount,
    'contingency_amount', v_budget.contingency_amount,
    'status', v_budget.status,
    'version', v_budget.version,
    'notes', v_budget.notes,
    'created_at', v_budget.created_at
  );
end;
$$;
alter function rpc_private.create_project_budget owner to m2_finance_owner;
-- 3. Fix rpc_private.approve_project_budget
create or replace function rpc_private.approve_project_budget(
  p_tenant_id uuid,
  p_budget_id uuid,
  p_request_id uuid default null,
  p_correlation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_budget finance.project_budgets;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.approve_budget') then
    raise exception 'Permission finance.approve_budget required' using errcode = '42501';
  end if;

  select * into v_budget
  from finance.project_budgets
  where id = p_budget_id and tenant_id = p_tenant_id;

  if v_budget.id is null then
    raise exception 'Budget not found' using errcode = 'P0002';
  end if;

  if v_budget.status = 'approved' then
    raise exception 'Budget is already approved' using errcode = '22000';
  end if;

  update finance.project_budgets
  set status = 'superseded',
      updated_at = clock_timestamp()
  where tenant_id = p_tenant_id
    and project_id = v_budget.project_id
    and status = 'approved';

  update finance.project_budgets
  set status = 'approved',
      approved_by_user_id = v_user_id,
      approved_at = clock_timestamp(),
      updated_at = clock_timestamp()
  where id = p_budget_id
  returning * into v_budget;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'approve_project_budget', 'project_budget', v_budget.id, 'success',
    jsonb_build_object('budget_code', v_budget.budget_code, 'version', v_budget.version)
  );

  return jsonb_build_object(
    'id', v_budget.id,
    'tenant_id', v_budget.tenant_id,
    'project_id', v_budget.project_id,
    'budget_code', v_budget.budget_code,
    'title', v_budget.title,
    'status', v_budget.status,
    'version', v_budget.version,
    'baseline_amount', v_budget.baseline_amount,
    'revised_amount', v_budget.revised_amount,
    'approved_at', v_budget.approved_at
  );
end;
$$;
alter function rpc_private.approve_project_budget owner to m2_finance_owner;
-- 4. Fix rpc_private.record_actual_cost
create or replace function rpc_private.record_actual_cost(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_cost_code_id uuid default null,
  p_cost_source text default 'direct_expense',
  p_source_reference_id uuid default null,
  p_source_reference_code text default null,
  p_amount numeric default 0.00,
  p_currency text default 'USD',
  p_date date default current_date,
  p_description text default 'Cost Recognized',
  p_request_id uuid default null,
  p_correlation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_cost finance.actual_costs;
  v_active_budget_id uuid;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.record_cost') then
    raise exception 'Permission finance.record_cost required' using errcode = '42501';
  end if;

  if p_amount <= 0 then
    raise exception 'Cost amount must be greater than zero' using errcode = '22000';
  end if;

  insert into finance.actual_costs (
    tenant_id,
    project_id,
    site_id,
    cost_code_id,
    cost_source,
    source_reference_id,
    source_reference_code,
    amount,
    currency,
    date,
    description,
    created_by_user_id
  ) values (
    p_tenant_id,
    p_project_id,
    p_site_id,
    p_cost_code_id,
    p_cost_source,
    p_source_reference_id,
    p_source_reference_code,
    p_amount,
    upper(coalesce(p_currency, 'USD')),
    coalesce(p_date, current_date),
    trim(p_description),
    v_user_id
  )
  returning * into v_cost;

  if p_cost_code_id is not null then
    select id into v_active_budget_id
    from finance.project_budgets
    where tenant_id = p_tenant_id and project_id = p_project_id and status = 'approved'
    order by version desc limit 1;

    if v_active_budget_id is not null then
      update finance.budget_lines
      set actual_amount = actual_amount + p_amount,
          updated_at = clock_timestamp()
      where budget_id = v_active_budget_id and cost_code_id = p_cost_code_id;
    end if;
  end if;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'record_actual_cost', 'actual_cost', v_cost.id, 'success',
    jsonb_build_object(
      'project_id', p_project_id,
      'amount', p_amount,
      'cost_source', p_cost_source,
      'source_code', p_source_reference_code
    )
  );

  return jsonb_build_object(
    'id', v_cost.id,
    'tenant_id', v_cost.tenant_id,
    'project_id', v_cost.project_id,
    'cost_code_id', v_cost.cost_code_id,
    'cost_source', v_cost.cost_source,
    'amount', v_cost.amount,
    'currency', v_cost.currency,
    'date', v_cost.date,
    'description', v_cost.description,
    'created_at', v_cost.created_at
  );
end;
$$;
alter function rpc_private.record_actual_cost owner to m2_finance_owner;
-- 5. Fix rpc_private.create_progress_claim
create or replace function rpc_private.create_progress_claim(
  p_tenant_id uuid,
  p_project_id uuid,
  p_claim_number text,
  p_claim_period_start date,
  p_claim_period_end date,
  p_gross_amount numeric,
  p_retention_rate numeric default 0.05,
  p_notes text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_claim finance.progress_claims;
  v_retention_amt numeric(15, 2);
  v_net_amt numeric(15, 2);
  v_rate numeric(5, 4);
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.manage_claims') then
    raise exception 'Permission finance.manage_claims required' using errcode = '42501';
  end if;

  if p_gross_amount <= 0 then
    raise exception 'Claim gross amount must be greater than zero' using errcode = '22000';
  end if;

  if p_claim_period_end < p_claim_period_start then
    raise exception 'Claim period end date cannot precede start date' using errcode = '22000';
  end if;

  if exists (select 1 from finance.progress_claims where tenant_id = p_tenant_id and claim_number = trim(p_claim_number)) then
    raise exception 'Claim number % already exists', trim(p_claim_number) using errcode = '23505';
  end if;

  v_rate := coalesce(p_retention_rate, 0.0500);
  v_retention_amt := round(p_gross_amount * v_rate, 2);
  v_net_amt := p_gross_amount - v_retention_amt;

  insert into finance.progress_claims (
    tenant_id,
    project_id,
    claim_number,
    claim_period_start,
    claim_period_end,
    gross_amount,
    retention_rate,
    retention_amount,
    net_claimed_amount,
    certified_amount,
    paid_amount,
    status,
    notes,
    created_by_user_id
  ) values (
    p_tenant_id,
    p_project_id,
    trim(p_claim_number),
    p_claim_period_start,
    p_claim_period_end,
    p_gross_amount,
    v_rate,
    v_retention_amt,
    v_net_amt,
    null,
    0.00,
    'draft',
    trim(p_notes),
    v_user_id
  )
  returning * into v_claim;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'create_progress_claim', 'progress_claim', v_claim.id, 'success',
    jsonb_build_object(
      'claim_number', v_claim.claim_number,
      'gross_amount', p_gross_amount,
      'net_amount', v_net_amt,
      'retention_amount', v_retention_amt
    )
  );

  return jsonb_build_object(
    'id', v_claim.id,
    'tenant_id', v_claim.tenant_id,
    'project_id', v_claim.project_id,
    'claim_number', v_claim.claim_number,
    'claim_period_start', v_claim.claim_period_start,
    'claim_period_end', v_claim.claim_period_end,
    'gross_amount', v_claim.gross_amount,
    'retention_rate', v_claim.retention_rate,
    'retention_amount', v_claim.retention_amount,
    'net_claimed_amount', v_claim.net_claimed_amount,
    'certified_amount', v_claim.certified_amount,
    'paid_amount', v_claim.paid_amount,
    'status', v_claim.status,
    'notes', v_claim.notes,
    'created_at', v_claim.created_at
  );
end;
$$;
alter function rpc_private.create_progress_claim owner to m2_finance_owner;
-- 6. Fix rpc_private.certify_progress_claim
create or replace function rpc_private.certify_progress_claim(
  p_tenant_id uuid,
  p_claim_id uuid,
  p_certified_amount numeric,
  p_status text default 'certified',
  p_notes text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_claim finance.progress_claims;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.certify_claims') then
    raise exception 'Permission finance.certify_claims required' using errcode = '42501';
  end if;

  select * into v_claim
  from finance.progress_claims
  where id = p_claim_id and tenant_id = p_tenant_id;

  if v_claim.id is null then
    raise exception 'Progress claim not found' using errcode = 'P0002';
  end if;

  if p_certified_amount < 0 then
    raise exception 'Certified amount cannot be negative' using errcode = '22000';
  end if;

  update finance.progress_claims
  set certified_amount = p_certified_amount,
      status = case
        when p_status in ('certified', 'paid', 'disputed') then p_status
        else 'certified'
      end,
      certified_at = clock_timestamp(),
      paid_at = case when p_status = 'paid' then clock_timestamp() else paid_at end,
      paid_amount = case when p_status = 'paid' then p_certified_amount else paid_amount end,
      notes = coalesce(trim(p_notes), notes),
      updated_at = clock_timestamp()
  where id = p_claim_id
  returning * into v_claim;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'certify_progress_claim', 'progress_claim', v_claim.id, 'success',
    jsonb_build_object(
      'claim_number', v_claim.claim_number,
      'certified_amount', p_certified_amount,
      'new_status', v_claim.status
    )
  );

  return jsonb_build_object(
    'id', v_claim.id,
    'tenant_id', v_claim.tenant_id,
    'project_id', v_claim.project_id,
    'claim_number', v_claim.claim_number,
    'gross_amount', v_claim.gross_amount,
    'certified_amount', v_claim.certified_amount,
    'status', v_claim.status,
    'certified_at', v_claim.certified_at
  );
end;
$$;
alter function rpc_private.certify_progress_claim owner to m2_finance_owner;
-- 7. Fix rpc_private.get_project_financial_summary (subquery for category aggregation)
create or replace function rpc_private.get_project_financial_summary(
  p_tenant_id uuid,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_total_budget numeric(15, 2) := 0.00;
  v_total_contingency numeric(15, 2) := 0.00;
  v_total_committed numeric(15, 2) := 0.00;
  v_total_actual numeric(15, 2) := 0.00;
  v_total_claimed numeric(15, 2) := 0.00;
  v_total_certified numeric(15, 2) := 0.00;
  v_total_retention numeric(15, 2) := 0.00;
  v_categories jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.read') then
    raise exception 'Permission finance.read required' using errcode = '42501';
  end if;

  select
    coalesce(sum(baseline_amount), 0.00),
    coalesce(sum(contingency_amount), 0.00)
  into v_total_budget, v_total_contingency
  from finance.project_budgets
  where tenant_id = p_tenant_id
    and (p_project_id is null or project_id = p_project_id)
    and status in ('approved', 'draft');

  select coalesce(sum(amount), 0.00) into v_total_committed
  from finance.cost_commitments
  where tenant_id = p_tenant_id
    and (p_project_id is null or project_id = p_project_id)
    and status != 'cancelled';

  select coalesce(sum(amount), 0.00) into v_total_actual
  from finance.actual_costs
  where tenant_id = p_tenant_id
    and (p_project_id is null or project_id = p_project_id);

  select
    coalesce(sum(gross_amount), 0.00),
    coalesce(sum(certified_amount), 0.00),
    coalesce(sum(retention_amount), 0.00)
  into v_total_claimed, v_total_certified, v_total_retention
  from finance.progress_claims
  where tenant_id = p_tenant_id
    and (p_project_id is null or project_id = p_project_id);

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'category', cat.category,
      'budgeted', cat.budgeted,
      'actual', cat.actual
    )
  ), '[]'::jsonb) into v_categories
  from (
    select
      cc.category,
      coalesce(sum(l.original_amount), 0.00) as budgeted,
      coalesce(sum(l.actual_amount), 0.00) as actual
    from finance.cost_codes cc
    left join finance.budget_lines l on l.cost_code_id = cc.id and l.tenant_id = p_tenant_id
    where cc.tenant_id = p_tenant_id
    group by cc.category
  ) cat;

  return jsonb_build_object(
    'total_budget', v_total_budget,
    'total_contingency', v_total_contingency,
    'revised_budget', (v_total_budget + v_total_contingency),
    'total_committed', v_total_committed,
    'total_actual', v_total_actual,
    'variance', ((v_total_budget + v_total_contingency) - v_total_actual),
    'total_claimed', v_total_claimed,
    'total_certified', v_total_certified,
    'total_retention_withheld', v_total_retention,
    'cost_categories', v_categories
  );
end;
$$;
alter function rpc_private.get_project_financial_summary owner to m2_finance_owner;
