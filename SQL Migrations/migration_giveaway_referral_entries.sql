-- ============================================================
-- PathBinder — Giveaway referral entries (invite → bonus entries)
-- Run in: Supabase Dashboard → SQL Editor (SERVICE key). Idempotent.
--
-- Growth loop: when a friend redeems a user's subsidiary invite, award the
-- INVITER bonus entries in the currently-open giveaway. 'referral' is already a
-- valid giveaway_entries.source (see migration_giveaway_tracker.sql), so this
-- adds NO schema — just a SECURITY DEFINER award helper and a one-line hook in
-- claim_subsidiary_invite.
--
-- Economics (tunable constants below):
--   +10 entries per referred friend who redeems, capped at +30 per giveaway
--   (≈ the default 3-invite quota). The single 'referral' row is incremented,
--   not duplicated — the (giveaway,user,source) partial unique index enforces
--   one row per source, so repeat awards upsert-increment and stay capped.
--
-- The FRIEND gets nothing extra here (they already receive the 1-month
-- Enthusiast trial from claim_subsidiary_invite) — deliberately, to keep the
-- sockpuppet surface closed. Friends earn their own entries the normal way
-- (giveaway_enter_free gated on >10 owned cards).
--
-- Anti-farm: the award is capped by the inviter's invite quota (3), entries are
-- lottery tickets (not cash), self-claim is already blocked in
-- claim_subsidiary_invite, and the existing admin IP-cluster review
-- (giveaway_ip_clusters / giveaway_disqualify, migration_giveaway_starting_
-- soon_and_antisock.sql) catches shared-IP rings. A later hardening step could
-- defer the award until the friend crosses the >10-card activation bar.
--
-- Legal: referral bonus entries are a standard sweepstakes mechanic and a free
-- AMOE path already exists (giveaway_enter_free), so "no purchase necessary"
-- still holds. Make sure the official giveaway rules mention referral entries.
--
-- Depends on: migration_giveaway_tracker.sql, migration_subsidiary_invites.sql
--   (claim_subsidiary_invite, tier_rank), migration_open_subsidiary_invites_to_
--   all.sql (current claim semantics are unchanged by that file).
-- ============================================================

-- 1. Award helper -------------------------------------------------------------
-- SECURITY DEFINER so it writes past giveaway_entries RLS. NOT granted to
-- authenticated/anon — reachable only from inside claim_subsidiary_invite
-- (same owner), so a user can't call it to award themselves.
create or replace function public.giveaway_award_referral_entries(p_inviter uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  c_per_referral int := 10;   -- entries granted per successful referral
  c_cap          int := 30;   -- max total referral entries per giveaway
  v_gid          uuid;
  v_current      int;
  v_add          int;
begin
  if p_inviter is null then return; end if;

  -- The single giveaway currently accepting entries. If several are open,
  -- the soonest to close (most urgent). None open → award nothing.
  select id into v_gid
    from public.giveaways
    where status = 'open'
    order by closes_at asc nulls last
    limit 1;
  if v_gid is null then return; end if;

  -- Inviter's current referral total in this giveaway (cap check).
  select coalesce(sum(entries), 0)::int into v_current
    from public.giveaway_entries
    where giveaway_id = v_gid and user_id = p_inviter and source = 'referral';

  if v_current >= c_cap then return; end if;              -- already capped
  v_add := least(c_per_referral, c_cap - v_current);      -- clamp to the cap

  -- Upsert-increment the single 'referral' row (partial unique index on
  -- (giveaway_id, user_id, source) where user_id is not null and source<>'manual').
  insert into public.giveaway_entries (giveaway_id, user_id, source, entries, note)
    values (v_gid, p_inviter, 'referral', v_add, 'referred a friend')
  on conflict (giveaway_id, user_id, source)
    where user_id is not null and source <> 'manual'
  do update set entries = giveaway_entries.entries + excluded.entries,
                note    = 'referred friends';
end $$;

revoke execute on function public.giveaway_award_referral_entries(uuid) from public, anon, authenticated;
grant  execute on function public.giveaway_award_referral_entries(uuid) to service_role;

-- 2. Hook the award into invite redemption ------------------------------------
-- Reproduces the CURRENT claim_subsidiary_invite (migration_subsidiary_invites.
-- sql; untouched by the open-to-all migration) and adds ONE line: the referral
-- award to the inviter, after the friend's tier grant, before RETURN QUERY.
-- A code is single-use (claimed_at guard), so each successful claim awards once.
create or replace function public.claim_subsidiary_invite(p_code text)
returns table(
  granted_tier text,
  expires_at timestamptz
)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.subsidiary_invites%ROWTYPE;
  v_expires timestamptz;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  if p_code is null or length(trim(p_code)) = 0 then
    raise exception 'invite code required';
  end if;

  select * into v_invite
    from public.subsidiary_invites
    where code = upper(trim(p_code))
    for update;
  if not found then
    raise exception 'invite code not found';
  end if;
  if v_invite.revoked_at is not null then
    raise exception 'invite code has been revoked';
  end if;
  if v_invite.claimed_at is not null then
    raise exception 'invite code already claimed';
  end if;
  if v_invite.inviter_id = v_uid then
    raise exception 'cannot claim your own invite';
  end if;

  v_expires := now() + (v_invite.duration_months || ' months')::interval;

  update public.subsidiary_invites
    set claimed_at = now(),
        claimed_by = v_uid,
        expires_at = v_expires
    where id = v_invite.id;

  -- Promote the caller's profile. Set the granted_tier + expiry, but DON'T
  -- clear an existing higher tier (someone already paying for vendor doesn't
  -- need a temporary enthusiast grant).
  update public.profiles p
    set subscription_tier        = v_invite.granted_tier,
        granted_tier_expires_at  = v_expires,
        granted_tier_source      = 'subsidiary_invite'
    where p.id = v_uid
      and public.tier_rank(coalesce(p.subscription_tier, 'free'))
          < public.tier_rank(v_invite.granted_tier);

  -- NEW: reward the inviter with referral giveaway entries (no-op if no
  -- giveaway is currently open). Runs as the definer owner, so it can write
  -- the inviter's giveaway_entries row past RLS.
  perform public.giveaway_award_referral_entries(v_invite.inviter_id);

  return query select v_invite.granted_tier, v_expires;
end;
$$;
grant execute on function public.claim_subsidiary_invite(text) to authenticated;

-- ============================================================
-- Verify:
--   -- award is a no-op with no open giveaway (expect: no new 'referral' row):
--   --   select public.giveaway_award_referral_entries('<some user id>');
--   -- after a friend claims during an OPEN giveaway, the inviter has a
--   -- 'referral' row of 10 (then 20, 30, capped):
--   --   select source, entries from public.giveaway_entries
--   --    where giveaway_id = '<open id>' and user_id = '<inviter id>';
--   -- a user still cannot call the award helper directly (expect: permission denied):
--   --   select public.giveaway_award_referral_entries(auth.uid());  -- as authenticated
-- ============================================================
