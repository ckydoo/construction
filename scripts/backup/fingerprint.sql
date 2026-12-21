-- Fingerprint of a database: one line per fact, in a stable order, so that a
-- plain diff between the source and the restored copy shows anything lost or
-- changed. Reads only. Holds hashes and counts, never row contents.
-- Needs the psql variable :schemas (comma-separated schema names).
\pset format unaligned
\pset tuples_only on
\pset fieldsep '|'
set search_path = '';
set timezone = 'UTC';
set datestyle = 'ISO, YMD';
set intervalstyle = 'postgres';
set extra_float_digits = 1;
set bytea_output = 'hex';

-- Every row of every table: count, plus an order-independent hash of contents.
select format(
  'select ''table'', %L, count(*), coalesce(sum(pg_catalog.hashtextextended(t::text, 0)::numeric), 0) from %I.%I t',
  n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname = any (string_to_array(:'schemas', ','))
order by n.nspname collate "C", c.relname collate "C"
\gexec

-- Counters continue from the same number, so new records cannot collide.
select format('select ''sequence'', %L, last_value, is_called from %I.%I',
  n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'S' and n.nspname = any (string_to_array(:'schemas', ','))
order by n.nspname collate "C", c.relname collate "C"
\gexec

-- Structure and access rules.
select * from (
  select 'rls' as kind, n.nspname || '.' || c.relname as name,
         c.relrowsecurity::text || '/' || c.relforcerowsecurity::text as value
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and n.nspname = any (string_to_array(:'schemas', ','))
  union all
  select 'policy', schemaname || '.' || tablename || '.' || policyname,
         md5(concat_ws('|', permissive, array_to_string(roles, ','), cmd, qual, with_check))
  from pg_catalog.pg_policies where schemaname = any (string_to_array(:'schemas', ','))
  union all
  select 'function', p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where p.prokind in ('f', 'p') and n.nspname = any (string_to_array(:'schemas', ','))
  union all
  select 'trigger', n.nspname || '.' || c.relname || '.' || t.tgname,
         md5(pg_get_triggerdef(t.oid) || t.tgenabled::text)
  from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where not t.tgisinternal and n.nspname = any (string_to_array(:'schemas', ','))
  union all
  select 'constraint', n.nspname || '.' || c.relname || '.' || k.conname, md5(pg_get_constraintdef(k.oid))
  from pg_catalog.pg_constraint k join pg_catalog.pg_class c on c.oid = k.conrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = any (string_to_array(:'schemas', ','))
  union all
  select 'index', schemaname || '.' || indexname, md5(indexdef)
  from pg_catalog.pg_indexes where schemaname = any (string_to_array(:'schemas', ','))
  union all
  select 'view', schemaname || '.' || viewname, md5(definition)
  from pg_catalog.pg_views where schemaname = any (string_to_array(:'schemas', ','))
  union all
  select 'table access', r.rolname || ' ' || n.nspname || '.' || c.relname,
         concat_ws(',',
           case when has_table_privilege(r.oid, c.oid, 'SELECT') then 'select' end,
           case when has_table_privilege(r.oid, c.oid, 'INSERT') then 'insert' end,
           case when has_table_privilege(r.oid, c.oid, 'UPDATE') then 'update' end,
           case when has_table_privilege(r.oid, c.oid, 'DELETE') then 'delete' end)
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join pg_catalog.pg_roles r
  where c.relkind in ('r', 'v') and r.rolname in ('anon', 'authenticated', 'service_role')
    and n.nspname = any (string_to_array(:'schemas', ','))
  union all
  select 'function access', r.rolname || ' ' || p.oid::regprocedure::text,
         has_function_privilege(r.oid, p.oid, 'EXECUTE')::text
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  cross join pg_catalog.pg_roles r
  where r.rolname in ('anon', 'authenticated', 'service_role')
    and n.nspname = any (string_to_array(:'schemas', ','))
) facts
order by kind collate "C", name collate "C", value collate "C";
