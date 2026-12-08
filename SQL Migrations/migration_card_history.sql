-- ============================================================
-- PathBinder — Card History (how did you get this card?) + ghost-chase timing
-- Run in: Supabase Dashboard → SQL Editor → New query
-- Idempotent (CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS /
--             DROP POLICY IF EXISTS + CREATE POLICY).
--
-- Stage 1 of the Collector roadmap, final piece ("Finish a hunt"). Gives each
-- owned card a small provenance memory, and records when a wishlist "ghost"
-- card finally converted to owned so the Set Mastered recap can show the
-- longest chase.
--
-- PRIVACY: card_memories is OWNER-ONLY under RLS. There is no public/cross-user
-- read path — a card memory is a private note on your own collection row. Same
-- owner-only spirit as the hunts base tables (see migration_hunts.sql) and the
-- profiles-pii rule in CLAUDE.md.
--
-- No money, nothing here touches Stripe.
-- ============================================================

-- ---- 1. card_memories --------------------------------------
-- One row per collection item (unique index → the app upserts on
-- collection_item_id). source is a small closed vocabulary; note / acquired_date
-- are optional. Marketplace purchases write source='marketplace' automatically
-- (see markOrderReceived); everything else is user-entered from the card detail.

create table if not exists public.card_memories (
  id                 uuid primary key default gen_random_uuid(),
  collection_item_id uuid not null references public.collection_items(id) on delete cascade,
  user_id            uuid not null references auth.users(id) on delete cascade,
  source             text not null default 'other'
                       check (source in ('pulled','traded','gift','bought','marketplace','other')),
  note               text,
  acquired_date      date,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Bring older installs up to spec (idempotent).
alter table public.card_memories drop constraint if exists card_memories_source_check;
alter table public.card_memories add constraint card_memories_source_check
  check (source in ('pulled','traded','gift','bought','marketplace','other'));

-- One memory per card → upsert target.
create unique index if not exists card_memories_item_uniq
  on public.card_memories(collection_item_id);
create index if not exists card_memories_user_idx
  on public.card_memories(user_id);

alter table public.card_memories enable row level security;

-- Owner-only. No public/cross-user policy by design.
drop policy if exists card_memories_sel on public.card_memories;
create policy card_memories_sel on public.card_memories
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists card_memories_ins on public.card_memories;
create policy card_memories_ins on public.card_memories
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists card_memories_upd on public.card_memories;
create policy card_memories_upd on public.card_memories
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists card_memories_del on public.card_memories;
create policy card_memories_del on public.card_memories
  for delete to authenticated using (auth.uid() = user_id);

-- ---- 2. collection_items.became_owned_at -------------------
-- Stamped by convertGhostToOwned when a wishlist/ghost card converts to owned.
-- Nullable: pre-existing conversions and direct (never-ghost) adds stay NULL and
-- simply do not contribute to the "longest chase" recap stat. Chase duration =
-- became_owned_at - created_at (created_at is when the ghost row was first made).

alter table public.collection_items add column if not exists became_owned_at timestamptz;
