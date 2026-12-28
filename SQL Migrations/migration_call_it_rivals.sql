-- One shared TCGplayer print per UTC day. No grants on the underlying
-- tables. This mode never reads or modifies private solo card_calls.
begin;
create table if not exists public.pb_rival_rounds (
  day date primary key, catalog_id text not null, card_name text not null,
  set_name text, card_number text, image_url text, entry numeric not null check(entry>0),
  prices jsonb, closed boolean not null default false
);
create table if not exists public.pb_rival_picks (
  day date references public.pb_rival_rounds(day), player uuid references auth.users(id) on delete cascade,
  side text not null check(side in ('bull','bear')), conviction int not null check(conviction between 1 and 3),
  reason text not null check(length(reason)<=90), invite uuid unique not null default gen_random_uuid(),
  pair uuid, primary key(day,player)
);
create index if not exists pb_rival_player on public.pb_rival_picks(player,day);
create index if not exists pb_rival_pair on public.pb_rival_picks(pair) where pair is not null;
alter table public.pb_rival_rounds enable row level security;
alter table public.pb_rival_picks enable row level security;
revoke all on public.pb_rival_rounds,public.pb_rival_picks from public,anon,authenticated;

-- The first viewer creates today's card. Each date uses the last complete
-- UTC day's snapshot. Freeze finished paths so retention cannot change results.
create or replace function public.pb_rivals(p_day date default null,
 p_side text default null,p_conviction int default 1,p_reason text default '',
 p_invite uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public
set timezone='UTC' as $$
declare
 me uuid:=auth.uid(); today date:=current_date; target date:=coalesce(p_day,today);
 first_day date:=(date_trunc('quarter',today::timestamp)-interval '3 months')::date;
 opponent uuid; link uuid; result jsonb; history jsonb;
begin
 if me is null then raise exception 'Sign in to play'; end if;
 if not exists(select 1 from public.pb_rival_rounds where day=today) then
   perform pg_advisory_xact_lock(173904, today-date '2026-01-01');
 end if;
 if target>today or target<first_day then raise exception 'Round unavailable'; end if;
 if not exists(select 1 from public.pb_rival_rounds where day=today) then
   insert into public.pb_rival_rounds(day,catalog_id,card_name,set_name,card_number,image_url,entry)
   select today,c.id,c.name,c.set_name,c.card_number,c.image_url,h.recorded_value
   from public.get_global_price_movers(p_game_type:='pokemon',p_days_back:=7,p_top_n:=50,
     p_min_pct:=2,p_sort:='percent',p_product_type:='single',p_max_pct:=35) m
   join public.catalog c on c.id=m.catalog_id
   join public.catalog_price_history h on h.catalog_id=c.id and h.recorded_at=today-1
   where c.market_price_source='tcgplayer' and h.source='tcgplayer' and h.recorded_value between 5 and 250
     and c.market_price_updated_at >= today - 7
     and c.name is not null and c.card_number is not null and c.set_name is not null
   order by exists(select 1 from public.pb_rival_rounds old where old.day>today-15 and old.catalog_id=c.id),
     abs(m.delta_pct) desc,c.id limit 1 on conflict(day) do nothing;
 end if;
 if p_side is not null or p_invite is not null then
   if target<>today or p_day is null then raise exception 'Round closed'; end if;
   if p_side is not null then
     insert into public.pb_rival_picks(day,player,side,conviction,reason)
     values(today,me,p_side,p_conviction,btrim(coalesce(p_reason,'')));
   end if;
   if p_invite is not null then
     select player into opponent from public.pb_rival_picks
       where day=today and invite=p_invite and player<>me and pair is null;
     if opponent is null then raise exception 'Invite unavailable'; end if;
     -- Acquire both locks in the same order even for reciprocal requests.
     perform 1 from public.pb_rival_picks where day=today and player in (me,opponent)
       order by player for update;
     link:=gen_random_uuid();
     update public.pb_rival_picks set pair=link
       where day=today and player in (me,opponent) and pair is null;
     if (select count(*) from public.pb_rival_picks where pair=link)<>2 then
       raise exception 'Invite unavailable';
     end if;
   end if;
 end if;

 -- Preserve gaps as null. Never substitute another date or a different price feed.
 update public.pb_rival_rounds r set closed=true,prices=(
   select jsonb_agg(case when n=0 then r.entry when h.recorded_value>0 then h.recorded_value end order by n)
   from generate_series(0,7) n left join public.catalog_price_history h
     on h.catalog_id=r.catalog_id and h.recorded_at=r.day+n-1 and h.source='tcgplayer'
 ) where not r.closed and r.day+7<=today;
 select (to_jsonb(r)-'prices') || jsonb_build_object(
   'mine',case when a.player is not null then jsonb_build_object('side',a.side,'conviction',a.conviction,
     'reason',a.reason,'invite',case when a.pair is null and r.day=today then a.invite end) end,
   'rival',case when b.player is not null then jsonb_build_object('side',b.side,'conviction',b.conviction,
     'reason',b.reason,'name',coalesce(nullif(pd.username,''),'Rival')) end,
   'crowd',case when a.player is not null then (select jsonb_build_object('total',count(*),
     'bull',count(*) filter(where side='bull')) from public.pb_rival_picks where day=target) end,
   'prices',case when a.player is not null then r.prices end)
 into result from public.pb_rival_rounds r
 left join public.pb_rival_picks a on a.day=r.day and a.player=me
 left join public.pb_rival_picks b on b.day=r.day and b.pair=a.pair and b.player<>me
 left join public.public_profiles_display pd on pd.id=b.player
 where r.day=target and (r.day=today or a.player is not null);

 -- One forgiven Rivals loss per UTC close week, independent of solo scores.
 with calls as (
   select r.day,r.card_name,r.entry,p.side,p.conviction,(r.prices->>7)::numeric as finish,
     (select round(100.0*count(*) filter(where q.side=p.side)/count(*)) from public.pb_rival_picks q where q.day=r.day) as share
   from public.pb_rival_picks p join public.pb_rival_rounds r on r.day=p.day
   where p.player=me and r.day>=first_day-7
 ), outcomes as (
   select *,case when day+7>today then 'open' when finish is null or finish=entry then 'void'
     when (finish>entry)=(side='bull') then 'won' else 'lost' end as status from calls
 ), scored as (
   select *,case when status='won' then 120*conviction
    when status='lost' and count(*) filter(where status='lost') over
     (partition by date_trunc('week',(day+7)::timestamp) order by day)>1 then -120*conviction
    else 0 end as points from outcomes
 ) select jsonb_agg(to_jsonb(scored) order by day desc) into history from scored where day>=first_day;
 return jsonb_build_object('today',today,'round',result,'history',coalesce(history,'[]'::jsonb));
end $$;
revoke all on function public.pb_rivals(date,text,int,text,uuid) from public,anon;
grant execute on function public.pb_rivals(date,text,int,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
