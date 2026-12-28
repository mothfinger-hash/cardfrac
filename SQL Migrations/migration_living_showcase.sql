-- Phase 14. Snapshot only catalog fields, never collection notes, cost, or photos.
begin;
create table if not exists public.pb_cases(
 owner uuid primary key references auth.users(id) on delete cascade,
 title text not null, memory text not null, audience text not null check(audience in ('private','friends','public')),
 cards jsonb not null, flex text not null
);
create table if not exists public.pb_capsules(
 owner uuid references auth.users(id) on delete cascade, sealed timestamptz default now(),
 opens timestamptz not null, title text not null, cards jsonb not null, note text not null,
 primary key(owner,sealed)
);
create table if not exists public.pb_battles(
 id uuid primary key default gen_random_uuid(), host uuid not null references auth.users(id) on delete cascade,
 guest uuid not null references auth.users(id) on delete cascade, prompt text not null,
 first_cards jsonb not null, second_cards jsonb, flip boolean not null default (random()<0.5),
 created timestamptz default now(), deadline timestamptz not null, check(host<>guest)
);
create index if not exists pb_battle_guest on public.pb_battles(guest,created);
create index if not exists pb_battle_host on public.pb_battles(host,created);
create index if not exists pb_battle_deadline on public.pb_battles(deadline);
create table if not exists public.pb_ballots(
 battle uuid references public.pb_battles(id) on delete cascade,
 voter uuid references auth.users(id) on delete cascade, choice text not null check(choice in ('A','B')),
 primary key(battle,voter)
);
alter table public.pb_cases enable row level security;
alter table public.pb_capsules enable row level security;
alter table public.pb_battles enable row level security;
alter table public.pb_ballots enable row level security;
revoke all on public.pb_cases,public.pb_capsules,public.pb_battles,public.pb_ballots from public,anon,authenticated;

create or replace function public.pb_case_friend(a uuid,b uuid) returns boolean
language sql stable set search_path=pg_catalog,public as $$
 select a<>b and exists(select from public.profiles where id=a and not is_deleted)
 and exists(select from public.profiles where id=b and not is_deleted)
 and exists(select from public.follows where follower_id=a and followed_id=b)
 and exists(select from public.follows where follower_id=b and followed_id=a)
 and not exists(select from public.blocked_users where (blocker_id,blocked_id) in ((a,b),(b,a)))
$$;
revoke all on function public.pb_case_friend(uuid,uuid) from public,anon,authenticated;

-- Anonymous callers only see explicitly public pages. Return the same null for absent or hidden.
create or replace function public.pb_view_case(target uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
 select to_jsonb(c)-'owner' from public.pb_cases c where owner=target and exists(select from public.profiles where id=target and not is_deleted) and
 (target=auth.uid() or (audience='friends' and public.pb_case_friend(auth.uid(),target))
 or (audience='public' and not exists(select from public.blocked_users where
 (blocker_id,blocked_id) in ((auth.uid(),target),(target,auth.uid())))))
$$;
revoke all on function public.pb_view_case(uuid) from public;
grant execute on function public.pb_view_case(uuid) to anon,authenticated;

create or replace function public.pb_studio(action text default 'read', payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,public set timezone='UTC' as $$
declare
 me uuid:=auth.uid(); other_id uuid; picked jsonb; n int; topic text;
 match_row public.pb_battles%rowtype; mine public.pb_cases%rowtype;
begin
 if me is null or not exists(select from public.profiles where id=me and not is_deleted) then raise exception 'Sign in first'; end if;
 if action<>'read' then perform pg_advisory_xact_lock(14701,hashtext(me::text)); end if;
 select * into mine from public.pb_cases where owner=me;
 if action='save' then
   n:=jsonb_array_length(payload->'cards');
   if n is null or n not between 1 and 9 then raise exception 'Choose one to nine cards'; end if;
   select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'set',c.set_name,'number',c.card_number,
     'image',c.image_url,'ghost',coalesce(i.is_ghost,false)) order by x.pos)
   into picked from jsonb_array_elements_text(payload->'cards') with ordinality x(item,pos)
   join public.collection_items i on i.id=x.item::uuid and i.user_id=me and not coalesce(i.sold_offline,false)
   join public.catalog c on c.id=i.api_card_id
   having count(distinct c.id)=n;
   if picked is null then raise exception 'Choose distinct catalog cards still in your binder'; end if;
   insert into public.pb_cases values(me,coalesce(nullif(left(trim(payload->>'title'),32),''),'My showcase'),
     left(coalesce(payload->>'memory',''),220),coalesce(payload->>'audience','private'),picked,
     left(coalesce(payload->>'flex',''),80))
   on conflict(owner) do update set title=excluded.title,memory=excluded.memory,audience=excluded.audience,
     cards=excluded.cards,flex=excluded.flex;
 elsif action='hide' then
   update public.pb_cases set audience='private' where owner=me;
 elsif action='seal' then
   if mine.owner is null then raise exception 'Save a page first'; end if;
   if exists(select from public.pb_capsules where owner=me and opens>now()) then raise exception 'A capsule is still sealed'; end if;
   insert into public.pb_capsules(owner,opens,title,cards,note)
    values(me,now()+interval '6 months',mine.title,mine.cards,left(coalesce(payload->>'note',''),220));
 elsif action in ('invite','accept') then
   if jsonb_array_length(payload->'cards') is distinct from 3 then raise exception 'Choose three cards'; end if;
   select jsonb_agg(c-'ghost' order by x.pos) into picked
    from jsonb_array_elements_text(payload->'cards') with ordinality x(item,pos)
    join jsonb_array_elements(mine.cards) c on c->>'id'=x.item and c->>'ghost'='false'
    where exists(select from public.collection_items i where user_id=me and i.api_card_id=x.item
      and not coalesce(is_ghost,false) and not coalesce(sold_offline,false))
    having count(distinct x.item)=3;
   if picked is null then raise exception 'Choose three owned cards from your saved showcase'; end if;
   if action='invite' then
     other_id:=(payload->>'friend')::uuid;
     topic:=payload->>'prompt';
     if not public.pb_case_friend(me,other_id) or topic is null or topic not in ('Above the clouds','After dark','Wildest evolution') then
       raise exception 'Choose a friend and a prompt';
     end if;
     if (select count(*) from public.pb_battles where host=me and deadline>now())>=10 then
       raise exception 'Ten battles already in progress';
     end if;
     perform pg_advisory_xact_lock(14702,hashtext(least(me,other_id)::text));
     if exists(select from public.pb_battles where deadline>now() and
       (host,guest) in ((me,other_id),(other_id,me))) then raise exception 'Battle already in progress'; end if;
     insert into public.pb_battles(host,guest,prompt,first_cards,deadline) values(me,other_id,topic,picked,now()+interval '24 hours');
   else
     update public.pb_battles set second_cards=picked,deadline=now()+interval '24 hours'
      where id=(payload->>'battle')::uuid and guest=me and public.pb_case_friend(host,me)
       and deadline>clock_timestamp() and second_cards is null;
     if not found then raise exception 'Invitation unavailable'; end if;
   end if;
 elsif action='dismiss' then
   delete from public.pb_battles where id=(payload->>'battle')::uuid and me in(host,guest) and second_cards is null;
 elsif action='vote' then
   select * into match_row from public.pb_battles where id=(payload->>'battle')::uuid;
   if match_row.second_cards is null or match_row.deadline<=clock_timestamp()
     or not public.pb_case_friend(me,match_row.host) or not public.pb_case_friend(me,match_row.guest)
     or not public.pb_case_friend(match_row.host,match_row.guest) then raise exception 'Ballot unavailable'; end if;
   insert into public.pb_ballots values(match_row.id,me,payload->>'choice');
 elsif action is distinct from 'read' then raise exception 'Unknown studio action';
 end if;
 return jsonb_build_object('page',public.pb_view_case(me),
  'friends',(select jsonb_agg(jsonb_build_object('id',f.followed_id,'name',p.username) order by p.username)
    from public.follows f join public.public_profiles_display p on p.id=f.followed_id
    where f.follower_id=me and public.pb_case_friend(me,f.followed_id)),
  'capsules',(select jsonb_agg(jsonb_build_object('title',title,'opens',opens,'sealed',sealed,
    'cards',case when opens<=now() then cards end,'note',case when opens<=now() then note end) order by sealed desc)
    from public.pb_capsules where owner=me),
  'battles',(select jsonb_agg(info order by created desc) from (
    select b.created,jsonb_build_object('id',b.id,'prompt',b.prompt,'deadline',deadline,
      'role',case when host=me then 'host' when guest=me then 'guest' else 'voter' end,
      'opponent',case when me=host then g.username when me=guest then h.username end,
      'closed',deadline<=now(),'vote',(select choice from public.pb_ballots where battle=b.id and voter=me),
      'a',case when second_cards is not null then case when flip then second_cards else first_cards end end,
      'b',case when second_cards is not null then case when flip then first_cards else second_cards end end,
      'results',case when deadline<=now() and second_cards is not null then
        (select jsonb_build_object('A',case when flip then g.username else h.username end,
          'B',case when flip then h.username else g.username end,
          'countA',count(*) filter(where choice='A'),'countB',count(*) filter(where choice='B'))
          from public.pb_ballots where battle=b.id) end) info
    from public.pb_battles b left join public.public_profiles_display h on h.id=host
    left join public.public_profiles_display g on g.id=guest
    where deadline>now()-interval '30 days' and public.pb_case_friend(host,guest) and
      (me in(host,guest) or (second_cards is not null and public.pb_case_friend(me,host) and public.pb_case_friend(me,guest)))
    order by (deadline>now()) desc,b.created desc limit 50
  ) recent));
end $$;
revoke all on function public.pb_studio(text,jsonb) from public,anon;
grant execute on function public.pb_studio(text,jsonb) to authenticated;
commit;
