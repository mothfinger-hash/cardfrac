-- Phase D. Requires the existing moderation RPC and Admin Insights.
begin;
do $preflight$
begin
  if to_regprocedure('public.admin_set_user_banned(uuid,boolean,text)') is null
     or to_regclass('public.pb_activity_days') is null then
    raise exception 'Install the existing moderation and Admin Insights migrations first';
  end if;
end;
$preflight$;
create table if not exists public.pb_staff_history (
  id bigint generated always as identity primary key,
  subject uuid not null references public.profiles(id) on delete cascade,
  actor uuid references public.profiles(id) on delete set null,
  action text not null check(action in ('note','ban','unban')),
  detail text not null check(length(detail) between 1 and 1000),
  recorded timestamptz not null default now()
);
create index if not exists pb_staff_subject on public.pb_staff_history(subject,id desc);
alter table public.pb_staff_history enable row level security;
revoke all on public.pb_staff_history from public,anon,authenticated;

create or replace function public.pb_staff_directory(p_query text default null,p_subject uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare q text:=lower(btrim(p_query));
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and is_admin is true
    and not coalesce(is_banned,false) and not coalesce(is_deleted,false)) then raise exception 'admin only'; end if;
  if p_subject is null then
    if q is null or length(q) not between 2 and 120 then raise exception 'Enter 2 to 120 characters'; end if;
    return (select coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) from (
      select id,username,name,email,subscription_tier,is_admin,is_banned,is_deleted,created_at
      from public.profiles
      where id::text=q or strpos(lower(username),q)>0 or strpos(lower(email),q)>0 or strpos(lower(name),q)>0
      order by (id::text=q or lower(username)=q or lower(email)=q) desc nulls last,username,id limit 21
    ) s);
  end if;
  return (select jsonb_build_object(
    'cards',(select count(*) from public.collection_items where user_id=p.id and not coalesce(is_ghost,false)),
    'binders',(select count(*) from public.binders where user_id=p.id),
    'listings',(select count(*) from public.listings where seller_id=p.id and status in ('active','available')),
    'sales',(select count(*) from public.orders where seller_id=p.id and status in ('completed','delivered')),
    'last_day',(select max(day) from public.pb_activity_days where account=p.id),
    'grant_source',to_jsonb(p)->>'granted_tier_source','grant_end',to_jsonb(p)->>'granted_tier_expires_at',
    'reason',case when p.is_banned then p.banned_reason end,
    'history',(select coalesce(jsonb_agg(h order by h.id desc),'[]'::jsonb) from (
      select a.id,a.action,a.detail,a.recorded,coalesce(staff.username,a.actor::text,'Former staff') author
      from public.pb_staff_history a left join public.profiles staff on staff.id=a.actor
      where subject=p.id order by a.id desc limit 25) h)
  ) from public.profiles p where p.id=p_subject);
end;
$$;

-- A change made through the directory and its audit entry commit together.
create or replace function public.pb_staff_action(p_subject uuid,p_action text,p_detail text)
returns void language plpgsql security definer set search_path='' as $$
declare target public.profiles%rowtype;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and is_admin is true
    and not coalesce(is_banned,false) and not coalesce(is_deleted,false)) then raise exception 'admin only'; end if;
  if p_action is null or p_action not in ('note','ban','unban') or p_detail is null
    or length(btrim(p_detail)) not between 1 and 1000 then raise exception 'Invalid action or reason'; end if;
  target := (select p from public.profiles p where p.id=p_subject for update);
  if target.id is null or target.is_deleted then raise exception 'Account unavailable'; end if;
  if p_action <> 'note' then
    if target.is_admin or target.id=auth.uid() or length(btrim(p_detail))<5 then raise exception 'Invalid moderation request'; end if;
    if coalesce(target.is_banned,false)=(p_action='ban') then raise exception 'Account status changed. Refresh and retry.'; end if;
    perform public.admin_set_user_banned(p_subject,p_action='ban',case when p_action='ban' then btrim(p_detail) end);
  end if;
  insert into public.pb_staff_history(subject,actor,action,detail) values(p_subject,auth.uid(),p_action,btrim(p_detail));
end;
$$;
revoke all on function public.pb_staff_directory(text,uuid),public.pb_staff_action(uuid,text,text) from public,anon;
grant execute on function public.pb_staff_directory(text,uuid),public.pb_staff_action(uuid,text,text) to authenticated;
commit;
