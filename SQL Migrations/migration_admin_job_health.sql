-- PathBinder D6. Run the complete script once. Safe to repeat.
begin;
create table if not exists public.pb_job_health (
  job text primary key check(job in ('discord-movers','spike-alerts','expire-grants','resolve-calls','ebay-reconcile')),
  finished_at timestamptz not null,
  outcome text not null check(outcome in ('ok','partial','failed','skipped')),
  last_issue timestamptz
);
alter table public.pb_job_health enable row level security;
revoke all on public.pb_job_health from public,anon,authenticated;
grant select,insert,update on public.pb_job_health to service_role;

create or replace function public.pb_record_job(p_job text,p_outcome text)
returns void language sql security invoker set search_path='' as $record$
  insert into public.pb_job_health as j(job,finished_at,outcome,last_issue)
  values(p_job,now(),p_outcome,case when p_outcome in ('partial','failed') then now() end)
  on conflict(job) do update set finished_at=excluded.finished_at,outcome=excluded.outcome,
    last_issue=coalesce(excluded.last_issue,j.last_issue)
  where excluded.finished_at>=j.finished_at;
$record$;
revoke all on function public.pb_record_job(text,text) from public,anon,authenticated;
grant execute on function public.pb_record_job(text,text) to service_role;

create or replace function public.pb_admin_job_health()
returns setof public.pb_job_health language plpgsql stable security definer set search_path='' as $read$
begin
  if not exists (select 1 from public.profiles where id=auth.uid() and is_admin is true
      and is_banned is not true and is_deleted is not true)
    then raise exception 'Access denied'; end if;
  return query select * from public.pb_job_health;
end;
$read$;
revoke all on function public.pb_admin_job_health() from public,anon;
grant execute on function public.pb_admin_job_health() to authenticated;
commit;

select
 (select relrowsecurity from pg_class where oid='public.pb_job_health'::regclass) as rls_enabled,
 not has_table_privilege('authenticated','public.pb_job_health','select') as direct_reads_blocked,
 not has_function_privilege('anon','public.pb_admin_job_health()','execute') as guests_blocked,
 has_function_privilege('authenticated','public.pb_admin_job_health()','execute') as admin_check_available,
 not has_function_privilege('authenticated','public.pb_record_job(text,text)','execute') as client_writes_blocked,
 has_function_privilege('service_role','public.pb_record_job(text,text)','execute') as recorder_available;
