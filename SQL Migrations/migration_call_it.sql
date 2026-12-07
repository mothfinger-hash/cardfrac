-- ============================================================
-- PathBinder — Call It (market prediction game) · Phase 1
-- Run in: Supabase Dashboard → SQL Editor → New query
-- Idempotent (CREATE TABLE IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS).
--
-- Phase 1 ships the durable FOUNDATION:
--   • card_calls         — a per-user predictions ledger
--   • place_card_call()  — a SERVER-AUTHORITATIVE insert RPC that stamps the
--                          entry price from catalog.current_value. The client
--                          NEVER sets the price it is betting against — this is
--                          the anti-cheat cornerstone.
--
-- Phase 2 (not here): a resolver cron that, after resolve_at, compares the live
-- price to entry_price, marks won/lost, and awards points; plus a public
-- leaderboard aggregate view and season management.
--
-- "Points, not payouts." This is a FREE prediction game. No money, ever — see
-- the Stripe ToS section in CLAUDE.md. Nothing here touches Stripe or balances.
-- ============================================================

create table if not exists public.card_calls (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  api_card_id    text not null,                       -- catalog.id the call is on
  card_name      text,
  set_name       text,
  game_type      text,
  variant        text not null default 'normal',
  side           text not null check (side in ('bull','bear')),
  conviction     int  not null default 1 check (conviction between 1 and 3),
  entry_price    numeric not null,                    -- server-stamped at call time
  entry_at       timestamptz not null default now(),
  resolve_at     timestamptz not null,                -- entry_at + 7 days
  status         text not null default 'open' check (status in ('open','won','lost','void')),
  points_stake   int  not null,                       -- 120 * conviction
  points_awarded int  not null default 0,             -- filled by the Phase 2 resolver
  resolved_price numeric,
  resolved_at    timestamptz,
  season         text,
  created_at     timestamptz not null default now()
);

-- One OPEN call per user per card+variant (you can call it again once it resolves).
create unique index if not exists uq_card_calls_open
  on public.card_calls (user_id, api_card_id, variant)
  where status = 'open';
create index if not exists idx_card_calls_user_status
  on public.card_calls (user_id, status);
create index if not exists idx_card_calls_resolve
  on public.card_calls (resolve_at) where status = 'open';

alter table public.card_calls enable row level security;

-- Own-row read only. (Phase 2 adds a public aggregate VIEW for the leaderboard —
-- never a permissive row-level SELECT, so raw calls stay private.)
drop policy if exists card_calls_select_own on public.card_calls;
create policy card_calls_select_own on public.card_calls
  for select using (auth.uid() = user_id);

-- Deliberately NO insert/update/delete policy: every write goes through the
-- SECURITY DEFINER RPC below so the entry price is stamped server-side. With no
-- INSERT policy, a direct client insert is denied by RLS.

-- Season id — simple quarterly season (e.g. '2026-Q4'). Stable, needs no table.
create or replace function public.call_it_season(p_ts timestamptz default now())
returns text language sql immutable as $$
  select to_char(p_ts, 'YYYY') || '-Q' || to_char(p_ts, 'Q')
$$;

-- Place a call. Server-authoritative: reads the live entry price from catalog,
-- rejects cards with no price, blocks a duplicate open call, and stamps the
-- 7-day resolve window + staked points (120 * conviction).
create or replace function public.place_card_call(
  p_api_card_id text,
  p_side        text,
  p_conviction  int  default 1,
  p_variant     text default 'normal'
)
returns public.card_calls
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_cat   public.catalog;
  v_conv  int  := greatest(1, least(3, coalesce(p_conviction, 1)));
  v_var   text := coalesce(p_variant, 'normal');
  v_row   public.card_calls;
begin
  if v_uid is null then
    raise exception 'Must be signed in';
  end if;
  if p_side not in ('bull','bear') then
    raise exception 'Side must be bull or bear';
  end if;

  select * into v_cat from public.catalog where id = p_api_card_id;
  if not found then
    raise exception 'Card not found';
  end if;
  if v_cat.current_value is null or v_cat.current_value <= 0 then
    raise exception 'No market price for this card yet';
  end if;

  if exists (
    select 1 from public.card_calls
    where user_id = v_uid and api_card_id = p_api_card_id
      and variant = v_var and status = 'open'
  ) then
    raise exception 'You already have an open call on this card';
  end if;

  insert into public.card_calls (
    user_id, api_card_id, card_name, set_name, game_type, variant,
    side, conviction, entry_price, resolve_at, points_stake, season
  ) values (
    v_uid, p_api_card_id, v_cat.name, v_cat.set_name, v_cat.game_type,
    v_var, p_side, v_conv, v_cat.current_value,
    now() + interval '7 days', 120 * v_conv, public.call_it_season()
  )
  returning * into v_row;

  return v_row;
end $$;

grant execute on function public.call_it_season(timestamptz) to authenticated, anon;
grant execute on function public.place_card_call(text, text, int, text) to authenticated;

-- Verify:
--   select proname from pg_proc where proname in ('place_card_call','call_it_season');
--   -- a test call (swap in a real catalog id that has a current_value):
--   -- select * from public.place_card_call('en-sv8-161', 'bull', 2, 'normal');
--   -- select id, card_name, side, conviction, entry_price, resolve_at, points_stake
--   --   from public.card_calls where user_id = auth.uid();
