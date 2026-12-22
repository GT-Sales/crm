-- The restore drill's checks on the restored copy (scripts/restore-drill/drill.sh).
-- Run as the target's postgres login. Prints counts, table names and
-- timestamps only, never a row value.
\pset footer off
\pset format unaligned
\pset fieldsep '|'
\pset tuples_only on

\echo '## roles'
select string_agg(rolname, ',' order by rolname)
from pg_roles where rolname in ('app_runtime', 'backup_reader');

\echo '## migrations (drizzle | supabase)'
select (select count(*) from drizzle.__drizzle_migrations),
  (select case when to_regclass('supabase_migrations.schema_migrations') is null then -1
    else (xpath('/row/n/text()', query_to_xml(
      'select count(*) as n from supabase_migrations.schema_migrations', false, true, '')))[1]::text::bigint
    end);

\echo '## tables (table | rows | newest created_at UTC)'
select t.table_schema || '.' || t.table_name,
  (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I',
    t.table_schema, t.table_name), false, true, '')))[1]::text,
  coalesce((xpath('/row/m/text()', query_to_xml(format(
    'select to_char(max(created_at) at time zone ''UTC'', ''YYYY-MM-DD"T"HH24:MI:SS"Z"'') as m from %I.%I',
    t.table_schema, t.table_name), false, true, '')))[1]::text, '-')
from information_schema.tables t
where t.table_schema in ('app', 'public') and t.table_type = 'BASE TABLE'
  and exists (select 1 from information_schema.columns c
    where c.table_schema = t.table_schema and c.table_name = t.table_name
      and c.column_name = 'created_at')
order by 1;
