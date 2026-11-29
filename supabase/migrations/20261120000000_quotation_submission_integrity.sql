-- Pending rollout: no historical backfill or invented review confirmations.
-- Invoker trigger complements API checks and does not change grants or RLS.
create or replace function public.app_validate_quotation_submission()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  s text := upper(coalesce(new.status, 'DRAFT'));
  ds text := upper(coalesce(new.data->>'status', ''));
  quoted date;
  expiry date;
  amount numeric;
begin
  if new.resource <> 'estimates' then return new; end if;
  if new.deleted_at is not null then return new; end if;
  if ds <> '' and ds <> s then
    raise exception 'Quotation status must match the record data.' using errcode='23514';
  end if;
  if s not in ('SUBMITTED','AWARDED') then return new; end if;
  begin
    if coalesce(new.data->>'submittedDate','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad date'; end if;
    quoted := (new.data->>'submittedDate')::date;
  exception when others then
    raise exception 'Enter a valid quotation date before submission.' using errcode='23514';
  end;
  if new.data->'noExpiry' = 'true'::jsonb then
    if nullif(new.data->>'validUntil','') is not null then
      raise exception 'Choose either a validity date or no expiry, not both.' using errcode='23514';
    end if;
  else
    begin
      if coalesce(new.data->>'validUntil','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad date'; end if;
      expiry := (new.data->>'validUntil')::date;
    exception when others then
      raise exception 'Set a valid validity date or explicitly choose no expiry.' using errcode='23514';
    end;
    if expiry < quoted then
      raise exception 'Validity cannot end before the quotation date.' using errcode='23514';
    end if;
  end if;
  if new.data->'submissionReviewed' is distinct from 'true'::jsonb then
    raise exception 'Confirm that you reviewed the scope and quotation amount.' using errcode='23514';
  end if;
  if nullif(btrim(new.data->>'scope'),'') is null then
    raise exception 'Describe the reviewed work included and excluded before submission.' using errcode='23514';
  end if;
  begin
    if nullif(new.data->>'total','') is null then raise exception 'missing total'; end if;
    amount := (new.data->>'total')::numeric;
    if amount::text in ('NaN','Infinity','-Infinity') or amount < 0 then raise exception 'bad total'; end if;
  exception when others then
    raise exception 'Enter a valid reviewed quotation amount.' using errcode='23514';
  end;
  return new;
end;
$$;
drop trigger if exists records_quotation_submission_integrity on public.records;
create trigger records_quotation_submission_integrity before insert or update on public.records
for each row execute function public.app_validate_quotation_submission();
