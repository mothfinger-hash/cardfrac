-- Read-only marketplace aggregates for the Admin overview. Independent of scanner analytics.
begin;
create or replace function public.pb_admin_market_health(p_days int default 7)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  start_at timestamptz;
  summary jsonb;
  demand jsonb;
  shop_volume numeric;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and is_admin is true)
    then raise exception 'admin only'; end if;
  if p_days is null or p_days not in (1,7,30,90) then raise exception 'invalid period'; end if;
  start_at := (((now() at time zone 'UTC')::date-p_days+1)::timestamp at time zone 'UTC');

  with sold as (
    select o.amount,o.platform_fee,o.seller_id,o.created_at,l.created_at as listed_at
    from public.orders o left join public.listings l on l.id=o.listing_id
    where o.created_at between start_at and now()
      and o.status in ('paid','shipped','completed','delivered')
  )
  select jsonb_build_object(
    'orders',count(*),'sellers',count(distinct seller_id),
    'volume',case when count(amount)=count(*) then coalesce(sum(amount),0) end,
    'fees',case when count(platform_fee)=count(*) then coalesce(sum(platform_fee),0) end,
    'average',case when count(amount)=count(*) then round(avg(amount)::numeric,2) end,
    'median_hours',round((percentile_cont(0.5) within group(order by extract(epoch from created_at-listed_at)/3600)
       filter(where created_at>=listed_at))::numeric,1),
    'timed',count(*) filter(where created_at>=listed_at)
  ) into summary from sold;

  -- Backlog is intentionally independent of the selected sales period.
  select summary || jsonb_build_object(
    'waiting',count(*) filter(where status='paid'),
    'aged',count(*) filter(where status='paid' and created_at <= now()-interval '48 hours'),
    'returns',count(*) filter(where status='return_requested'),
    'disputes',count(*) filter(where status='disputed')
  ) into summary from public.orders where status in ('paid','return_requested','disputed');

  if to_regclass('public.shop_sales') is not null then
    select coalesce(sum(total_price),0) into shop_volume from public.shop_sales where sold_at between start_at and now();
  end if;
  if to_regclass('public.marketplace_searches') is not null then
    -- Suppress one-offs, anonymous searches, handles and email-like queries.
    with searches as (
      select lower(trim(query)) term,user_id,result_count from public.marketplace_searches
      where created_at between start_at and now() and user_id is not null
        and result_count >= 0 and length(trim(query)) between 2 and 64 and query not like '%@%'
    ), misses as (
      select term,count(distinct user_id) collectors from searches where result_count=0
      group by term having count(distinct user_id)>=3 order by collectors desc,term limit 5
    )
    select jsonb_build_object('total',count(*),'empty',count(*) filter(where result_count=0),
      'terms',coalesce((select jsonb_agg(misses order by collectors desc,term) from misses),'[]'::jsonb))
    into demand from searches;
  end if;
  return summary || jsonb_build_object('shop',shop_volume,'searches',demand);
end $$;
revoke all on function public.pb_admin_market_health(int) from public,anon;
grant execute on function public.pb_admin_market_health(int) to authenticated;
commit;

select to_regprocedure('public.pb_admin_market_health(integer)') is not null as installed,
 has_function_privilege('authenticated','public.pb_admin_market_health(integer)','execute') as signed_in_can_call,
 not has_function_privilege('anon','public.pb_admin_market_health(integer)','execute') as anonymous_blocked;
