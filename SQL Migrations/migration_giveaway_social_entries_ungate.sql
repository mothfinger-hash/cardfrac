-- ============================================================
-- PathBinder — Giveaway: ungate the social free entries
-- Run in: Supabase Dashboard -> SQL Editor (SERVICE key). Idempotent.
--
-- Problem: the anti-sock gate in migration_giveaway_starting_soon_and_antisock.
-- sql applied the ">10 owned cards" requirement to EVERY free source
-- (free_base AND social_follow/share/like). So a brand-new user tapping any of
-- the three dashboard entry buttons got "Add more than 10 cards" and could not
-- enter at all — they had nothing to do until activated. (Reports: new users
-- "can't find / can't enter" the giveaway.)
--
-- Fix: the card gate now applies ONLY to the plain free entry (free_base). The
-- social entries (follow / share / like) are available to everyone, so new
-- users have an immediate way in. free_base still requires an activated
-- collection (>10 owned cards) — the main free-sock lever — and paying
-- subscribers + admins still skip the gate entirely.
--
-- Integrity note: a sockpuppet can now claim the 2 honor-system social entries
-- without any cards. They stay capped at 1 each by the (giveaway,user,source)
-- unique index, and the admin shared-IP review (giveaway_ip_clusters /
-- giveaway_disqualify) still removes rings before the draw.
--
-- Supersedes the giveaway_enter_free definition in
-- migration_giveaway_starting_soon_and_antisock.sql (re-run-safe).
-- ============================================================

create or replace function public.giveaway_enter_free(p_giveaway_id uuid, p_source text default 'free_base')
returns table(ok boolean, total int)
language plpgsql security definer set search_path = public as $$
declare
  v_status   text;
  v_src      text;
  v_is_sub   boolean;
  v_is_admin boolean;
  v_cards    int;
begin
  if auth.uid() is null then raise exception 'sign in to enter'; end if;
  v_src := lower(coalesce(p_source, 'free_base'));
  if v_src not in ('free_base','social_follow','social_share','social_like') then
    raise exception 'invalid entry source';
  end if;

  select status into v_status from public.giveaways where id = p_giveaway_id;
  if v_status is null then raise exception 'giveaway not found'; end if;
  if v_status <> 'open' then raise exception 'this giveaway is not open for entry'; end if;

  -- Anti-sock gate: ONLY the plain free entry (free_base) requires an activated
  -- collection (>10 owned cards). Social entries are open to everyone so new
  -- users can participate immediately. Subscribers + admins skip the gate.
  -- Owned = non-ghost, non-sold (same filter as claim_activation_trial).
  if v_src = 'free_base' then
    select (p.stripe_subscription_id is not null), coalesce(p.is_admin,false)
      into v_is_sub, v_is_admin
      from public.profiles p where p.id = auth.uid();
    if not coalesce(v_is_sub,false) and not coalesce(v_is_admin,false) then
      select count(*) into v_cards from public.collection_items ci
        where ci.user_id = auth.uid()
          and coalesce(ci.is_ghost,false) = false
          and coalesce(ci.sold_offline,false) = false;
      if coalesce(v_cards,0) <= 10 then
        raise exception 'Add more than 10 cards to your collection to unlock your free entry.';
      end if;
    end if;
  end if;

  insert into public.giveaway_entries (giveaway_id, user_id, source, entries, note)
    values (p_giveaway_id, auth.uid(), v_src, 1, 'free entry')
    on conflict do nothing;

  return query
    select true,
           coalesce((select sum(entries)::int from public.giveaway_entries
                     where giveaway_id = p_giveaway_id and user_id = auth.uid()), 0);
end $$;

grant  execute on function public.giveaway_enter_free(uuid, text) to authenticated;
revoke execute on function public.giveaway_enter_free(uuid, text) from public, anon;

-- ============================================================
-- Verify:
--   -- as a new free user (<=10 cards):
--   --   select * from public.giveaway_enter_free('<open id>','social_follow'); -- {t,1}
--   --   select * from public.giveaway_enter_free('<open id>','free_base');     -- raises "Add more than 10 cards"
-- ============================================================
