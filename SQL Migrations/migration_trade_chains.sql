-- Requires migration_living_showcase.sql (mutual follows and block checks).
-- One short-lived opt-in per account. No transfers or writes to collection_items.
begin;
create table if not exists public.pb_chain_entries (
  owner uuid primary key references auth.users(id) on delete cascade,
  room text not null check(room ~ '^[A-Z0-9]{6,16}$'),
  offered uuid not null references public.collection_items(id) on delete cascade,
  wanted uuid not null references public.collection_items(id) on delete cascade,
  give_key jsonb not null, want_key jsonb not null,
  expires timestamptz not null,
  check (offered<>wanted and give_key<>want_key)
);
create index if not exists pb_chain_lookup on public.pb_chain_entries(room,want_key,expires);
create index if not exists pb_chain_offered on public.pb_chain_entries(offered);
create index if not exists pb_chain_wanted on public.pb_chain_entries(wanted);
alter table public.pb_chain_entries enable row level security;
revoke all on public.pb_chain_entries from public,anon,authenticated;

-- Recheck the actual row, including outstanding shop and marketplace commitments.
create or replace function public.pb_chain_key(person uuid,item uuid,ghost boolean)
returns jsonb language sql stable set search_path=pg_catalog,public as $$
 select jsonb_build_array(i.api_card_id,coalesce(i.game_type,'pokemon'),
   upper(coalesce(i.language,'EN')),coalesce(i.variant,'normal'))
 from public.collection_items i join public.catalog c on c.id=i.api_card_id
 where i.id=item and i.user_id=person and coalesce(i.is_ghost,false)=ghost
 and not coalesce(i.sold_offline,false) and coalesce(i.product_type,'single')='single'
 and coalesce(i.condition,'raw')='raw'
 and (ghost or (i.quantity>coalesce(i.on_shelf_qty,0)+coalesce(i.listed_online_qty,0)
   and not exists(select from public.listings l where l.seller_id=person
     and l.api_card_id=i.api_card_id and l.status='active')))
$$;
revoke all on function public.pb_chain_key(uuid,uuid,boolean) from public,anon,authenticated;

create or replace function public.pb_trade_chains(
 p_action text default 'read',p_room text default null,p_offer uuid default null,p_want uuid default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 me uuid:=auth.uid(); mine public.pb_chain_entries%rowtype;
 g jsonb; w jsonb; matches jsonb;
begin
 if me is null or not exists(select from public.profiles where id=me and not is_deleted) then
   raise exception 'Sign in first';
 end if;
 if p_action='leave' then
   delete from public.pb_chain_entries where owner=me;
   return jsonb_build_object('state','off');
 elsif p_action='join' then
   p_room:=upper(trim(p_room));
   if p_room is null or p_room !~ '^[A-Z0-9]{6,16}$' then raise exception 'Invalid meetup code'; end if;
   g:=public.pb_chain_key(me,p_offer,false);
   w:=public.pb_chain_key(me,p_want,true);
   if g is null or w is null or g=w then raise exception 'Choose two different available catalog cards'; end if;
   insert into public.pb_chain_entries(owner,room,offered,wanted,give_key,want_key,expires)
   values(me,p_room,p_offer,p_want,g,w,now()+interval '24 hours')
   on conflict(owner) do update set room=excluded.room,offered=excluded.offered,wanted=excluded.wanted,
     give_key=excluded.give_key,want_key=excluded.want_key,expires=excluded.expires;
 elsif p_action is distinct from 'read' then raise exception 'Unknown action';
 end if;
 select * into mine from public.pb_chain_entries where owner=me;
 if not found then return jsonb_build_object('state','off'); end if;
 if mine.expires<=now() or public.pb_chain_key(me,mine.offered,false) is distinct from mine.give_key
    or public.pb_chain_key(me,mine.wanted,true) is distinct from mine.want_key then
   return jsonb_build_object('state','expired');
 end if;
 -- Only a complete, eligible cycle discloses names and catalog prints.
 with cycles as (
   select b.owner second_id,c.owner third_id,b.give_key middle_key,
     least(mine.expires,b.expires,c.expires) until_time
   from public.pb_chain_entries b join public.pb_chain_entries c
    on c.room=b.room and c.want_key=b.give_key
   where b.room=mine.room and b.want_key=mine.give_key and c.give_key=mine.want_key
    and b.expires>now() and c.expires>now()
    and public.pb_case_friend(me,b.owner) and public.pb_case_friend(me,c.owner)
    and public.pb_case_friend(b.owner,c.owner)
    and public.pb_chain_key(b.owner,b.offered,false)=b.give_key
    and public.pb_chain_key(b.owner,b.wanted,true)=b.want_key
    and public.pb_chain_key(c.owner,c.offered,false)=c.give_key
    and public.pb_chain_key(c.owner,c.wanted,true)=c.want_key
   order by until_time desc,b.owner,c.owner limit 10
 )
 select jsonb_agg(jsonb_build_object('expires',until_time,'legs',(
   select jsonb_agg(jsonb_build_object('person',coalesce(nullif(p.username,''),'Collector'),
     'name',cat.name,'number',cat.card_number,'set',cat.set_name,'image',cat.image_url,
     'language',leg.k->>2,'variant',leg.k->>3) order by leg.pos)
   from (values (1,me,mine.give_key),(2,second_id,middle_key),(3,third_id,mine.want_key)) leg(pos,person,k)
   join public.catalog cat on cat.id=leg.k->>0
   left join public.public_profiles_display p on p.id=leg.person
 )) order by until_time desc,second_id,third_id) into matches from cycles;
 return jsonb_build_object('state','active','expires',mine.expires,'room',mine.room,
   'offer',mine.offered,'want',mine.wanted,'matches',coalesce(matches,'[]'::jsonb));
end $$;
revoke all on function public.pb_trade_chains(text,text,uuid,uuid) from public,anon;
grant execute on function public.pb_trade_chains(text,text,uuid,uuid) to authenticated;
commit;
