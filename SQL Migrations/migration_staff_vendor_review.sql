-- PathBinder D4. Install after the staff directory. Run this entire script.
begin;
do $check$
begin
  if to_regclass('public.pb_staff_history') is null then raise exception 'Install staff directory first'; end if;
  perform id,user_id,submitted_at,status,reviewed_at,reviewer_notes from public.vendor_applications limit 0;
  perform id,is_admin,is_deleted,is_banned,is_vendor from public.profiles limit 0;
end;
$check$;

create or replace function public.pb_review_vendor(
  p_application text, p_user uuid, p_submitted timestamptz, p_decision text, p_note text default null
) returns text language plpgsql security definer set search_path='' set timezone='UTC' as $review$
declare
  actor uuid:=auth.uid();
  next_status public.vendor_applications.status%type;
  note text:=nullif(btrim(p_note),'');
begin
  if actor is null or actor=p_user or not exists (
    select 1 from public.profiles where id=actor and is_admin is true
      and is_deleted is not true and is_banned is not true
  ) then raise exception 'Access denied'; end if;
  if p_decision is null or p_decision not in ('approved','rejected') or length(note)>400
    then raise exception 'Invalid decision or note'; end if;
  -- Compare the submission timestamp because an applicant can reapply using the same row.
  next_status:=p_decision;
  update public.vendor_applications set status=next_status,
    reviewed_at=now(), reviewer_notes=case when p_decision='rejected' then note end
  where id::text=p_application and user_id=p_user and status='pending'
    and submitted_at=p_submitted;
  if not found then raise exception 'Application changed. Refresh and review it again.'; end if;
  if p_decision='approved' then
    update public.profiles set is_vendor=true where id=p_user
      and is_deleted is not true and is_banned is not true;
    if not found then raise exception 'Applicant unavailable'; end if;
  end if;
  insert into public.pb_staff_history(subject,actor,action,detail)
  values(p_user,actor,'note','Vendor application '||p_decision||
    case when p_decision='rejected' and note is not null then ' · '||note else '' end);
  return p_decision;
end;
$review$;
revoke all on function public.pb_review_vendor(text,uuid,timestamptz,text,text) from public,anon;
grant execute on function public.pb_review_vendor(text,uuid,timestamptz,text,text) to authenticated;
commit;
select has_function_privilege('authenticated','public.pb_review_vendor(text,uuid,timestamptz,text,text)','execute') as signed_in_access,
  not has_function_privilege('anon','public.pb_review_vendor(text,uuid,timestamptz,text,text)','execute') as guest_blocked,
  to_regclass('public.pb_staff_history') is not null as history_ready;
-- END PATHBINDER D4
