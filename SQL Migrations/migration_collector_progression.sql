-- ── PathBinder Collector Progression (Phase 1) ───────────────────────────
-- XP spine + companion-reaction mute preference.
--
-- Run once in the Supabase SQL editor. Idempotent (safe to re-run). Both
-- columns are additive; the existing profiles RLS (own-row read/write + admin)
-- already governs who can update them, so no new policy is required.
--
-- The client mirrors these in localStorage and treats the server copy as the
-- source of truth (progress is cross-device and not farmable by clearing
-- localStorage). Writes degrade gracefully when this migration has not run:
-- XP keeps accumulating locally and the app prints this SQL to the console
-- (printCollectorProgressionSQL()) on the first failed write.
--
-- Phase 2 (quest_state jsonb) and Phase 3 (cosmetics_unlocked text[]) land in
-- their own migrations when those phases ship.

alter table public.profiles
  add column if not exists collector_xp integer not null default 0;

alter table public.profiles
  add column if not exists reactions_muted boolean not null default false;
