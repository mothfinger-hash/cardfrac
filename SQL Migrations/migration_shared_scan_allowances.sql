-- START PATHBINDER D2. Run the full file in a new SQL Editor tab.
-- New counters start at zero. Device-local counts are never added together.
begin;
do $check$
begin
 if to_regclass('public.pb_staff_history') is null then raise exception 'Install Directory first'; end if;
end;
$check$;
create table if not exists public.pb_scan_balances (
 account uuid references public.profiles(id) on delete cascade,
 period date not null,
 kind text not null check(kind in ('scan','bulk')),
 used integer not null default 0 check(used>=0),
 bonus integer not null default 0 check(bonus between 0 and 10000),
 primary key(account,period,kind)
);
create table if not exists public.pb_scan_receipts (
 account uuid references public.profiles(id) on delete cascade,
 request_id uuid not null,
 actor uuid references public.profiles(id) on delete set null,
 period date not null,
 kind text not null,
 operation text not null,
 quantity integer not null,
 created_at timestamptz not null default now(),
 primary key(account,request_id)
);
create index if not exists pb_scan_receipts_period on public.pb_scan_receipts(period,account,kind);
alter table public.pb_scan_balances enable row level security;
alter table public.pb_scan_receipts enable row level security;
revoke all on public.pb_scan_balances,public.pb_scan_receipts from public,anon,authenticated;

create or replace function public.pb_scan_allowance(
 p_kind text, p_op text default 'status', p_account uuid default null, p_request uuid default null,
 p_amount int default 0, p_reason text default null, p_period date default null, p_expected int default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 caller uuid:=auth.uid();
 target uuid:=coalesce(p_account,caller);
 month_start date:=date_trunc('month',now() at time zone 'UTC')::date;
 staff boolean;
 profile public.profiles%rowtype;
 balance public.pb_scan_balances%rowtype;
 prior public.pb_scan_receipts%rowtype;
 cap int;
 plan text;
 adjustment boolean:=p_op in ('bonus','promo','reset');
 accepted boolean:=true;
 repeated boolean:=false;
begin
 if caller is null or p_kind is null or p_kind not in ('scan','bulk') or p_op is null
   or p_op not in ('status','use','bonus','promo','reset') then raise exception 'Invalid scan request'; end if;
 staff := (select coalesce(is_admin,false) from public.profiles where id=caller and not coalesce(is_deleted,false) and not coalesce(is_banned,false));
 if staff is null or ((adjustment or target<>caller) and not staff) or (p_op='use' and target<>caller)
   then raise exception 'Access denied'; end if;
 profile := (select p from public.profiles p where p.id=target);
 if profile.id is null or profile.is_deleted or (profile.is_banned and p_op<>'status') then raise exception 'Unavailable account'; end if;
 plan:=profile.subscription_tier;
 if plan is null or plan not in ('free','enthusiast','vendor','shop') then
   plan:=case when profile.is_admin then 'shop'
     when to_jsonb(profile)->>'is_vendor'='true' or to_jsonb(profile)->>'is_premium'='true'
     or to_jsonb(profile)->>'membershipActive'='true' then 'enthusiast' else 'free' end;
 end if;
 cap:=case when plan='shop' then null when plan in ('vendor','enthusiast') then 1000
      when p_kind='scan' then 100 else 0 end;
 if p_op<>'status' then
   if p_request is null or p_amount is null then raise exception 'Request ID required'; end if;
   if adjustment and (target=caller or cap is null or cap=0 or p_period is distinct from month_start
      or p_reason is null or length(btrim(p_reason)) not between 5 and 400
      or (p_op='reset' and p_amount<>0) or (p_op<>'reset' and p_amount not between 1 and 1000))
      then raise exception 'Check the plan, month, amount and reason'; end if;
   if p_op='use' and p_amount<>0 then raise exception 'Invalid usage'; end if;
   insert into public.pb_scan_balances(account,period,kind) values(target,month_start,p_kind) on conflict do nothing;
 end if;
 -- Serialize changes for one account, pool and month, including concurrent last-slot requests.
 if p_op='status' then
   balance:=(select b from public.pb_scan_balances b where account=target and period=month_start and kind=p_kind);
 else
   balance:=(select b from public.pb_scan_balances b where account=target and period=month_start and kind=p_kind for update);
   prior:=(select r from public.pb_scan_receipts r where account=target and request_id=p_request);
   if prior.request_id is not null then
     if prior.actor is distinct from caller or prior.kind<>p_kind or prior.operation<>p_op or prior.quantity<>p_amount
       then raise exception 'Conflicting request'; end if;
     repeated:=true;
   elsif p_op='use' and cap is not null and (cap=0 or balance.used>=cap+balance.bonus) then
     accepted:=false;
   else
     if p_op='reset' and (p_expected is distinct from balance.used or balance.used=0) then
       raise exception 'Usage changed. Refresh the account.'; end if;
     if adjustment then
       insert into public.pb_staff_history(subject,actor,action,detail) values(target,caller,'note',
         format('Scan allowance · %s · %s · %s · %s',month_start,p_kind,
          case when p_op='reset' then 'reset from '||balance.used else p_op||' +'||p_amount end,btrim(p_reason)));
     end if;
     insert into public.pb_scan_receipts(account,request_id,actor,period,kind,operation,quantity)
       values(target,p_request,caller,month_start,p_kind,p_op,p_amount);
     update public.pb_scan_balances set
       used=case when p_op='reset' then 0 when p_op='use' then used+1 else used end,
       bonus=bonus+p_amount
       where account=target and period=month_start and kind=p_kind;
     balance:=(select b from public.pb_scan_balances b where account=target and period=month_start and kind=p_kind);
   end if;
 end if;
 return (case when staff and p_op='status' then jsonb_build_object(
   'activity',(select coalesce(jsonb_agg(day_counts order by day desc),'[]'::jsonb) from (
     select (created_at at time zone 'UTC')::date as day,count(*) as scans
     from public.pb_scan_receipts where account=target and kind=p_kind and period=month_start and operation='use'
     group by 1 order by 1 desc limit 7
   ) day_counts)) else '{}'::jsonb end) || jsonb_build_object('accepted',accepted,'repeated',repeated,'period',month_start,
   'resets',(month_start+interval '1 month')::date,'kind',p_kind,'base',cap,'used',coalesce(balance.used,0),
   'bonus',case when cap=0 then 0 else coalesce(balance.bonus,0) end,
   'remaining',case when cap is null then null when cap=0 then 0 else greatest(0,cap+coalesce(balance.bonus,0)-coalesce(balance.used,0)) end);
end;
$$;
revoke all on function public.pb_scan_allowance(text,text,uuid,uuid,int,text,date,int) from public,anon;
grant execute on function public.pb_scan_allowance(text,text,uuid,uuid,int,text,date,int) to authenticated;
commit;

select
 has_function_privilege('authenticated','public.pb_scan_allowance(text,text,uuid,uuid,int,text,date,int)','execute') as signed_in_access,
 not has_function_privilege('anon','public.pb_scan_allowance(text,text,uuid,uuid,int,text,date,int)','execute') as guest_blocked,
 (select bool_and(relrowsecurity) from pg_class where oid in ('public.pb_scan_balances'::regclass,'public.pb_scan_receipts'::regclass)) as rls_enabled,
 not has_table_privilege('authenticated','public.pb_scan_balances','select,insert,update,delete') as balances_private,
 not has_table_privilege('authenticated','public.pb_scan_receipts','select,insert,update,delete') as receipts_private;
-- END PATHBINDER D2
