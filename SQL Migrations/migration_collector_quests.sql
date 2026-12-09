-- ── PathBinder Collector Progression (Phase 2 — quests) ──────────────────
-- Per-quest progress / completion, keyed by quest id.
--
-- Run once in the Supabase SQL editor. Idempotent (safe to re-run). Additive;
-- the existing profiles RLS (own-row read/write + admin) already governs who
-- can update it, so no new policy is required.
--
-- Shape (client-managed): { "<quest_id>": { "status": "completed",
--   "completed_at": "<iso8601>" }, ... }. The client mirrors it in
-- localStorage and treats the server copy as source of truth, unioning
-- completions on load (a completed quest never un-completes). Writes degrade
-- gracefully when this migration has not run — quests still complete locally
-- and the app prints this SQL to the console (printCollectorQuestsSQL()) on
-- the first failed write. Kept separate from the Phase 1 collector_xp /
-- reactions_muted sync so a missing migration never cascades.

alter table public.profiles
  add column if not exists quest_state jsonb not null default '{}'::jsonb;
