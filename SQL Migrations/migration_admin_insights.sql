-- Admin insights. UTC calendar days. No images, card IDs, search terms or OCR.
begin;
create table if not exists public.pb_activity_days (
  account uuid references public.profiles(id) on delete cascade,
  day date not null,
  primary key(day,account)
);
create table if not exists public.pb_scan_metrics (
  recorded timestamptz not null default now(),
  mode text not null check(mode in ('single','batch','spread')),
  slots int not null check(slots between 0 and 500),
  suggested int not null check(suggested between 0 and slots),
  elapsed int not null check(elapsed between 0 and 3600000),
  ocr int not null check(ocr between 0 and suggested),
  visual int not null check(visual between 0 and suggested-ocr),
  check(slots>0 or elapsed=0)
);
create index if not exists pb_scan_metrics_by_time on public.pb_scan_metrics(recorded);
alter table public.pb_activity_days enable row level security;
alter table public.pb_scan_metrics enable row level security;
revoke all on public.pb_activity_days, public.pb_scan_metrics from public, anon, authenticated;

-- Daily visit or one completed recognition run. Zero slots = a replacement action.
create or replace function public.pb_measure(p_mode text,p_slots int default 0,p_suggested int default 0,
  p_elapsed int default 0,p_ocr int default 0,p_visual int default 0)
returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
  if u is null then raise exception 'login required'; end if;
  if p_mode='visit' then
    insert into public.pb_activity_days values (u,(now() at time zone 'UTC')::date) on conflict do nothing;
  else
    insert into public.pb_scan_metrics(mode,slots,suggested,elapsed,ocr,visual)
    values(p_mode,p_slots,p_suggested,p_elapsed,p_ocr,p_visual);
  end if;
end $$;
revoke all on function public.pb_measure(text,int,int,int,int,int) from public,anon;
grant execute on function public.pb_measure(text,int,int,int,int,int) to authenticated;

create or replace function public.pb_admin_insights(p_days int default 7)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  today date:=(now() at time zone 'UTC')::date;
  first_day date:=today-p_days+1;
  since_day date;
  result jsonb;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and is_admin is true)
    then raise exception 'admin only'; end if;
  if p_days is null or p_days not in (1,7,30,90) then raise exception 'invalid period'; end if;
  select min(day) into since_day from public.pb_activity_days;
  with people as (
    select id,(created_at at time zone 'UTC')::date as joined from public.profiles
    where created_at >= ((first_day-greatest(p_days,31))::timestamp at time zone 'UTC')
  ), cohort as (
    select id,exists(select 1 from public.collection_items c where c.user_id=p.id and not coalesce(c.is_ghost,false)) as owns
    from people p where joined between first_day and today
  ), retention as (
    -- Return on exact day N. Only completed UTC return days in the trailing N-day observation window.
    select n,count(p.id) as eligible,count(a.account) as returned
    from (values (7),(30)) as horizon(n)
    left join people p on p.joined+n between first_day-1 and today-1 and p.joined>=since_day
    left join public.pb_activity_days a on a.account=p.id and a.day=p.joined+n
    group by n
  ), daily as (
    select d, (select count(*) from people where joined=d) as signups,
      case when d>=since_day then (select count(*) from public.pb_activity_days where day=d) end as active
    from (select first_day+i d from generate_series(0,p_days-1)i) days
  ), scans as (
    select mode,count(*) filter(where slots>0) runs,sum(slots) slots,sum(suggested) suggested,
      sum(ocr) ocr,sum(visual) visual,count(*) filter(where slots=0) replacements,
      round(avg(elapsed) filter(where slots>0)) mean_ms,
      percentile_disc(.95) within group(order by elapsed) filter(where slots>0) p95_ms
    from public.pb_scan_metrics where recorded >= (first_day::timestamp at time zone 'UTC')
    group by mode
  )
  select jsonb_build_object(
    'since',since_day,'daily',(select jsonb_agg(daily order by d) from daily),
    'signups',(select count(*) from cohort),'owners',(select count(*) from cohort where owns),
    'previous',(select count(*) from people where joined>=first_day-p_days and joined<first_day),
    'active',(select count(distinct account) from public.pb_activity_days where day>=first_day),
    'dau',(select count(*) from public.pb_activity_days where day=today),
    'mau',(select count(distinct account) from public.pb_activity_days where day>=today-29),
    'retention',(select jsonb_agg(retention order by n) from retention),
    'scans',coalesce((select jsonb_agg(scans order by mode) from scans),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.pb_admin_insights(int) from public,anon;
grant execute on function public.pb_admin_insights(int) to authenticated;
commit;
