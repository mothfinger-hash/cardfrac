-- ============================================================
-- PathBinder — Giveaway: "list a card for sale" earns entries
-- Run in: Supabase Dashboard → SQL Editor (SERVICE key). Idempotent.
--
-- Feature: while a giveaway is OPEN, each distinct card a user lists for sale
-- grants 1 giveaway entry, capped at 3 per user per giveaway. The entry rewards
-- the ACT of listing (free), not a sale — so "No purchase necessary" still holds
-- and nobody pays anything to earn or keep an entry.
--
-- Claw-back (anti-junk): if a credited listing is TAKEN DOWN without ever having
-- sold — the seller cancels/deactivates it, or an admin removes it as junk — the
-- entry it earned is released automatically. If the listing SOLD (a paid order
-- exists against it), the entry STAYS: a buyer purchasing is not the seller's
-- fault, and we reward the listing, not the sale.
--
-- Decisions baked in (change the constants / predicates to adjust):
--   * 1 entry per listed card, cap 3 per user per giveaway (c_cap below).
--   * Any ACTIVE listing qualifies (no photo gate). Cap + claw-back contain junk.
--   * "Sold" = an orders row for the listing with status in
--     ('paid','shipped','completed'). Refunded/cancelled orders do NOT count as
--     sold, so a taken-down listing whose only order was refunded is clawed back.
--
-- Model (why a side table): giveaway_entries has a partial unique index on
-- (giveaway_id, user_id, source) that the referral/social/free upserts' ON
-- CONFLICT clauses depend on, so we CANNOT store one row per listing there.
-- Instead, giveaway_listing_credits records exactly which listing earned an
-- entry (one row per listing), and the single aggregate giveaway_entries
-- 'list_card' row's `entries` is kept equal to that user's live credit count
-- (0–3) by a recompute helper. Self-healing: grant and claw-back both just
-- re-derive the count, so the ledger can't drift.
--
-- Schema facts this relies on (verified in code):
--   listings(id, seller_id uuid = auth.users.id, status text default 'active')
--   orders(listing_id uuid, status text; created 'paid' → 'shipped' → 'completed')
--   giveaway_entries(giveaway_id,user_id,source,entries,note) + partial unique
--     index giveaway_entries_user_src_uq (giveaway_id,user_id,source)
--     where user_id is not null and source <> 'manual'.
--
-- Depends on: migration_giveaway_tracker.sql.
-- Remember to surface the new method + claw-back warning in the giveaway rules
-- and landing page (done in giveaway.html / pb-app.js alongside this migration).
-- ============================================================

-- 1. Schema ------------------------------------------------------------------

-- 1a. Allow 'list_card' as a giveaway_entries.source. Drop whatever check
-- currently constrains `source` (identified by mentioning an existing value)
-- and re-add it with the new value, so re-running is safe.
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
    where conrelid = 'public.giveaway_entries'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%free_base%'
  loop
    execute format('alter table public.giveaway_entries drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.giveaway_entries
  add constraint giveaway_entries_source_check
  check (source in (
    'subscriber','loyalty','never_won','referral',
    'social_follow','social_like','social_share',
    'free_base','manual','list_card'));

-- 1b. One row per listing that earned an entry. unique(giveaway_id, listing_id)
-- makes a repeat grant for the same listing a no-op.
create table if not exists public.giveaway_listing_credits (
  id          uuid primary key default gen_random_uuid(),
  giveaway_id uuid not null references public.giveaways(id) on delete cascade,
  user_id     uuid not null references auth.users(id)       on delete cascade,
  listing_id  uuid not null,
  created_at  timestamptz not null default now(),
  unique (giveaway_id, listing_id)
);
create index if not exists giveaway_listing_credits_gu_idx
  on public.giveaway_listing_credits (giveaway_id, user_id);
create index if not exists giveaway_listing_credits_listing_idx
  on public.giveaway_listing_credits (listing_id);

-- RLS: owners read their own credits; admins manage all. Writes happen only via
-- the SECURITY DEFINER triggers below (which bypass RLS), so no insert policy.
alter table public.giveaway_listing_credits enable row level security;
drop policy if exists glc_own_read on public.giveaway_listing_credits;
create policy glc_own_read on public.giveaway_listing_credits
  for select using (user_id = auth.uid());
drop policy if exists glc_admin_all on public.giveaway_listing_credits;
create policy glc_admin_all on public.giveaway_listing_credits
  for all
  using (exists (select 1 from public.profiles p
                 where p.id = auth.uid() and coalesce(p.is_admin,false)))
  with check (exists (select 1 from public.profiles p
                 where p.id = auth.uid() and coalesce(p.is_admin,false)));

-- 2. Recompute helper --------------------------------------------------------
-- Sets the aggregate giveaway_entries 'list_card' row for (giveaway,user) equal
-- to the live credit count (0–3). Deletes the aggregate row when the count is 0.
-- SECURITY DEFINER so it writes past giveaway_entries RLS; not granted to
-- anyone — reachable only from the triggers below (same owner).
create or replace function public.giveaway_sync_list_entries(p_gid uuid, p_uid uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_n int;
begin
  if p_gid is null or p_uid is null then return; end if;

  select count(*) into v_n
    from public.giveaway_listing_credits
    where giveaway_id = p_gid and user_id = p_uid;

  if v_n > 0 then
    insert into public.giveaway_entries (giveaway_id, user_id, source, entries, note)
      values (p_gid, p_uid, 'list_card', v_n, 'listed cards for sale')
    on conflict (giveaway_id, user_id, source)
      where user_id is not null and source <> 'manual'
    do update set entries = excluded.entries, note = excluded.note;
  else
    delete from public.giveaway_entries
      where giveaway_id = p_gid and user_id = p_uid and source = 'list_card';
  end if;
end $$;
revoke execute on function public.giveaway_sync_list_entries(uuid, uuid) from public, anon, authenticated;

-- 3. Grant on listing creation ----------------------------------------------
-- AFTER INSERT on listings: if a giveaway is open and the new (active) listing's
-- seller is under the per-giveaway cap, record a credit and sync the entry.
-- Fully defensive: a giveaway hiccup must never block a real listing insert.
create or replace function public.giveaway_grant_listing_entry()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c_cap  int := 3;          -- max listing entries per user per giveaway
  v_gid  uuid;
  v_have int;
  v_ins  int;
begin
  begin
    if new.seller_id is null then return new; end if;
    if coalesce(new.status, 'active') = 'inactive' then return new; end if;

    -- The single open giveaway (soonest to close if several). None → no-op.
    select id into v_gid
      from public.giveaways
      where status = 'open'
      order by closes_at asc nulls last
      limit 1;
    if v_gid is null then return new; end if;

    -- Cap check against existing credits for this (giveaway, seller).
    select count(*) into v_have
      from public.giveaway_listing_credits
      where giveaway_id = v_gid and user_id = new.seller_id;
    if v_have >= c_cap then return new; end if;

    -- Record the credit (one per listing). Skip if already credited.
    insert into public.giveaway_listing_credits (giveaway_id, user_id, listing_id)
      values (v_gid, new.seller_id, new.id)
    on conflict (giveaway_id, listing_id) do nothing;
    get diagnostics v_ins = row_count;

    if v_ins > 0 then
      perform public.giveaway_sync_list_entries(v_gid, new.seller_id);
    end if;
  exception when others then
    -- Never let giveaway bookkeeping break a marketplace listing.
    return new;
  end;
  return new;
end $$;

drop trigger if exists trg_giveaway_grant_listing_entry on public.listings;
create trigger trg_giveaway_grant_listing_entry
  after insert on public.listings
  for each row execute function public.giveaway_grant_listing_entry();

-- 4. Claw-back on takedown (but not on a real sale) --------------------------
-- Fires when a listing is deleted, or when its status transitions INTO
-- 'inactive'. If the listing sold (a paid/shipped/completed order exists), the
-- entry is kept; otherwise the credit is removed and the entry re-synced down.
create or replace function public.giveaway_revoke_listing_entry()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_lid  uuid;
  v_sold boolean;
  r      record;
begin
  begin
    v_lid := case when tg_op = 'DELETE' then old.id else new.id end;
    if v_lid is null then
      return case when tg_op = 'DELETE' then old else new end;
    end if;

    -- Did this listing ever actually sell?
    select exists (
      select 1 from public.orders o
      where o.listing_id = v_lid
        and o.status in ('paid','shipped','completed')
    ) into v_sold;

    if v_sold then
      -- Reward the listing; a completed sale is not the seller's fault. Keep it.
      return case when tg_op = 'DELETE' then old else new end;
    end if;

    -- Not sold → release each credit this listing earned and re-sync the user.
    for r in
      select giveaway_id, user_id
        from public.giveaway_listing_credits
        where listing_id = v_lid
    loop
      delete from public.giveaway_listing_credits
        where listing_id = v_lid and giveaway_id = r.giveaway_id;
      perform public.giveaway_sync_list_entries(r.giveaway_id, r.user_id);
    end loop;
  exception when others then
    return case when tg_op = 'DELETE' then old else new end;
  end;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists trg_giveaway_revoke_listing_entry_del on public.listings;
create trigger trg_giveaway_revoke_listing_entry_del
  after delete on public.listings
  for each row execute function public.giveaway_revoke_listing_entry();

drop trigger if exists trg_giveaway_revoke_listing_entry_upd on public.listings;
create trigger trg_giveaway_revoke_listing_entry_upd
  after update of status on public.listings
  for each row
  when (old.status is distinct from new.status and new.status = 'inactive')
  execute function public.giveaway_revoke_listing_entry();

-- ============================================================
-- Verify:
--   -- open a giveaway, then as a user list a card → one credit + aggregate row:
--   --   select source, entries from public.giveaway_entries
--   --     where giveaway_id='<open id>' and user_id='<uid>' and source='list_card'; -- entries=1
--   --   select count(*) from public.giveaway_listing_credits
--   --     where giveaway_id='<open id>' and user_id='<uid>';                        -- 1
--   -- list 3 more → entries caps at 3 (4th listing adds no credit).
--   -- deactivate an UNSOLD credited listing (status→inactive) → entries drops by 1.
--   -- a listing with a paid order keeps its entry when it goes inactive.
-- ============================================================
