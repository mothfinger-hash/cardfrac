-- ============================================================
-- PathBinder — Call It (market prediction game) · Phase 2
-- Run in: Supabase Dashboard → SQL Editor → New query
--   (AFTER migration_call_it.sql — this builds on card_calls.)
-- Idempotent (CREATE OR REPLACE / DROP ... IF EXISTS / CREATE ... IF NOT EXISTS).
--
-- Phase 1 shipped the ledger (card_calls) + the server-authoritative
-- place_card_call() insert. Phase 2 makes the calls pay off:
--
--   • resolve_due_card_calls() — SECURITY DEFINER resolver. For every OPEN
--     call whose 7-day resolve_at has passed, it reads the LIVE catalog price,
--     compares it to the server-stamped entry_price, marks the call
--     won / lost / void, and awards points. Invoked by the daily
--     /api/resolve-calls-cron (service role ONLY — a client can never trigger
--     a mass resolve; that is the anti-cheat boundary, same spirit as
--     place_card_call stamping the entry price server-side).
--
--   • call_it_leaderboard — PUBLIC, season-scoped AGGREGATE view. It exposes
--     ONLY rollups (points, W-L, win %, rank) joined to public_profiles_display
--     for display identity. It NEVER exposes a raw card_calls row: individual
--     bets stay private under Phase 1's own-row RLS. The view aggregates with
--     its owner's rights (card_calls RLS is enabled but NOT forced), exactly
--     like public_profiles_display bypasses profiles RLS. Per CLAUDE.md /
--     the profiles-pii pattern: a public aggregate VIEW, never a permissive
--     row-level SELECT policy.
--
-- SCORING — a call is a WAGER on the stamped entry price:
--     won  → +points_stake   (points_stake = 120 * conviction)
--     lost → -points_stake
--     void →  0              (card has no live price, or price was dead flat)
--   Conviction (1–3) is therefore real risk/reward, and the leaderboard is a
--   net-skill ranking. To make losses cost nothing instead, change the `lost`
--   branch's points_awarded from `-r.points_stake` to `0`.
--
-- Known v1 limitation: the resolver compares catalog.current_value now vs the
-- entry_price (also a catalog.current_value snapshot). If a card's price
-- SOURCE flips (TCGplayer <-> PriceCharting) mid-window the comparison can be
-- cross-source — see the movers-RPC source-consistency note in CLAUDE.md. Rare
-- for the movers-sourced featured pool; Phase 2.1 can stamp the entry source
-- on card_calls and void a call whose source changed.
--
-- "Points, not payouts." This is a FREE game. No money, ever — see the Stripe
-- ToS section in CLAUDE.md. Nothing here touches Stripe or balances.
-- ============================================================

-- Speeds up both the resolver sweep and the leaderboard aggregate.
create index if not exists idx_card_calls_season_status
  on public.card_calls (season, status);

-- ---- Resolver ------------------------------------------------
-- Returns a one-row summary of the sweep so the cron can log it.
create or replace function public.resolve_due_card_calls()
returns table(resolved int, won int, lost int, voided int)
language plpgsql
security definer
set search_path = public
as $$
declare
  r        public.card_calls;
  v_price  numeric;
  v_win    boolean;
  c_res  int := 0;
  c_won  int := 0;
  c_lost int := 0;
  c_void int := 0;
begin
  for r in
    select * from public.card_calls
    where status = 'open' and resolve_at <= now()
    order by resolve_at
    for update skip locked
  loop
    select current_value into v_price from public.catalog where id = r.api_card_id;

    if v_price is null or v_price <= 0 or v_price = r.entry_price then
      -- no live price, or dead flat: neither bull nor bear was right -> void
      update public.card_calls
         set status = 'void', resolved_price = v_price,
             resolved_at = now(), points_awarded = 0
       where id = r.id;
      c_void := c_void + 1;
    else
      v_win := (r.side = 'bull' and v_price > r.entry_price)
            or (r.side = 'bear' and v_price < r.entry_price);
      update public.card_calls
         set status = case when v_win then 'won' else 'lost' end,
             resolved_price = v_price,
             resolved_at = now(),
             points_awarded = case when v_win then r.points_stake
                                   else -r.points_stake end
       where id = r.id;
      if v_win then c_won := c_won + 1; else c_lost := c_lost + 1; end if;
    end if;

    c_res := c_res + 1;
  end loop;

  return query select c_res, c_won, c_lost, c_void;
end
$$;

-- Service role (the cron) ONLY. A client must never run a mass resolve.
revoke all on function public.resolve_due_card_calls() from public;
revoke all on function public.resolve_due_card_calls() from anon;
revoke all on function public.resolve_due_card_calls() from authenticated;
grant execute on function public.resolve_due_card_calls() to service_role;

-- ---- Leaderboard (public, season-scoped aggregate view) ------
-- Owner-rights view (no security_invoker) so it reads across all users'
-- card_calls despite own-row RLS, but projects ONLY aggregates. Resolved
-- calls (won/lost) count toward the board; open/void do not.
drop view if exists public.call_it_leaderboard;
create view public.call_it_leaderboard as
select
  c.season,
  c.user_id,
  pd.name                                                        as display_name,
  pd.username,
  pd.avatar_url,
  count(*)                                                       as resolved_calls,
  count(*) filter (where c.status = 'won')                       as wins,
  count(*) filter (where c.status = 'lost')                      as losses,
  coalesce(sum(c.points_awarded), 0)::int                        as points,
  round(100.0 * count(*) filter (where c.status = 'won')
        / nullif(count(*), 0), 1)                                as win_pct,
  rank() over (
    partition by c.season
    order by coalesce(sum(c.points_awarded), 0) desc
  )                                                              as rank
from public.card_calls c
left join public.public_profiles_display pd on pd.id = c.user_id
where c.status in ('won', 'lost')
group by c.season, c.user_id, pd.name, pd.username, pd.avatar_url;

grant select on public.call_it_leaderboard to anon, authenticated;

-- ---- Verify --------------------------------------------------
--   -- resolver is service-role only:
--   select proname, proacl from pg_proc where proname = 'resolve_due_card_calls';
--   -- dry sweep (safe to run; resolves anything already due):
--   select * from public.resolve_due_card_calls();
--   -- leaderboard for the current season:
--   select rank, display_name, points, wins, losses, win_pct
--     from public.call_it_leaderboard
--     where season = public.call_it_season()
--     order by rank limit 25;
