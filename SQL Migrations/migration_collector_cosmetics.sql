-- ── PathBinder Collector Progression (Phase 3 — cosmetics) ───────────────
-- Earned, optional, permanent cosmetics. v1 ships collector frames + titles
-- (NON-avatar — the frame rings the existing avatar; no avatar compositing).
--
-- Run once in the Supabase SQL editor. Idempotent (safe to re-run). Additive;
-- the existing profiles RLS (own-row read/write + admin) governs the two new
-- columns, so no new profiles policy is required.
--
--   cosmetics_unlocked  text[]  -- ids the collector has unlocked (auto by level)
--   cosmetic_equipped   text    -- the frame id the collector chose to display
--                                  (null = auto-show the highest unlocked)
--
-- Client mirrors both in localStorage; server is source of truth. Writes
-- degrade gracefully pre-migration (cosmetics work locally; the app prints this
-- SQL once on the first failed write). Kept in their OWN best-effort sync,
-- separate from collector_xp / reactions_muted / quest_state, so a missing
-- migration never cascades into the earlier phases' hydration.

alter table public.profiles
  add column if not exists cosmetics_unlocked text[] not null default '{}'::text[];

alter table public.profiles
  add column if not exists cosmetic_equipped text;

-- Cross-user read surface. A collector's frame/title must be visible to OTHERS
-- on their public seller profile. Per the PII rule, cross-user reads go through
-- a dedicated public view — never a permissive SELECT policy on profiles, and
-- NOT by widening the big public_profiles_display (its masking is built in a
-- fragile dynamic block). This tiny view exposes only the two non-PII cosmetic
-- fields + collector_xp (level is derived from it), masked for deleted users.
create or replace view public.public_collector_display as
  select
    p.id,
    case when coalesce(p.is_deleted, false) then 0    else coalesce(p.collector_xp, 0) end as collector_xp,
    case when coalesce(p.is_deleted, false) then null else p.cosmetic_equipped          end as cosmetic_equipped
  from public.profiles p;

grant select on public.public_collector_display to authenticated, anon;

-- Verify (as a regular user):
--   select id, collector_xp, cosmetic_equipped
--     from public.public_collector_display limit 5;
