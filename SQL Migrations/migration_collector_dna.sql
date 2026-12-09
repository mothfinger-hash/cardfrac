-- ── PathBinder Collector DNA (roadmap #4) ────────────────────────────
-- Run once in your Supabase SQL editor. Idempotent.
--
-- Collector DNA names a collector's "collecting style" on the dashboard.
-- The style itself is recomputed live client-side each load (always fresh,
-- transparent, and never farmable) — the ONLY thing persisted is the user's
-- preference: which style they pinned as a favorite, and whether they hid
-- the result. One small jsonb column holds both.
--
--   collector_dna = { "pinned": "<styleId>" | null, "hidden": <bool> }
--
-- Owner-only, like every other profiles preference column — no new RLS policy
-- and no cross-user view in Phase 1 (the card is self-only on the dashboard).

alter table public.profiles
  add column if not exists collector_dna jsonb not null default '{}'::jsonb;
