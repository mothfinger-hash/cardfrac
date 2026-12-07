-- ============================================================
-- PathBinder — The Last Five (shareable missing-card hunts) · MVP
-- Run in: Supabase Dashboard → SQL Editor → New query
-- Idempotent (CREATE TABLE IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS).
--
-- First feature of the Collector gamification roadmap. A collector near the end
-- of a set (1–5 slots left) starts a "hunt": a shareable page listing the exact
-- missing printings. Friends open the link and reply "I have this" / "I spotted
-- one". The owner confirms an offer, the slot is marked filled, and the owner
-- adds the card to their binder through the EXISTING scan/add flow (this schema
-- never writes collection_items — ownership stays in the normal path).
--
-- MVP = a live, shareable missing-card page with manual confirmation + a
-- revocable link. No automatic matching, no chat. (Those are Ghost Hunter, a
-- later feature.)
--
-- PRIVACY MODEL (the load-bearing part — a public share link):
--   • Base tables are OWNER-ONLY under RLS. There is NO permissive public SELECT
--     policy, so a visitor can never enumerate hunts, wants, offers, or PII.
--   • The public hunt page reads through ONE token-gated SECURITY DEFINER RPC,
--     get_public_hunt(token), which returns only a safe projection (title, the
--     owner's already-public display name/avatar via public_profiles_display,
--     and the want list) for the ONE hunt whose exact unguessable token is
--     presented. No token → nothing. Same spirit as the Call It leaderboard /
--     public_profiles_display pattern (see CLAUDE.md + the profiles-pii rule):
--     a function/view that projects safe columns, never a row-level grant.
--   • All writes (create, offer, resolve) go through SECURITY DEFINER RPCs that
--     re-check auth.uid() and ownership. With no INSERT policies, a direct
--     client insert is denied by RLS.
--
-- No money, nothing here touches Stripe.
-- ============================================================

-- ---- Tables --------------------------------------------------

create table if not exists public.hunts (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users(id) on delete cascade,
  -- Unguessable share token (128 bits of UUID entropy, hex, no dashes).
  token       text not null unique default replace(gen_random_uuid()::text, '-', ''),
  scope_type  text not null default 'set' check (scope_type in ('set','custom')),
  scope_key   text,                                  -- set id/prefix for 'set' hunts
  title       text,
  game_type   text,
  status      text not null default 'active' check (status in ('active','revoked','completed')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.hunt_wants (
  id          uuid primary key default gen_random_uuid(),
  hunt_id     uuid not null references public.hunts(id) on delete cascade,
  api_card_id text,                                  -- catalog.id of the printing
  variant     text not null default 'normal',
  card_name   text,
  set_name    text,
  card_number text,
  image_url   text,                                  -- snapshot so the page is stable
  filled      boolean not null default false,
  filled_at   timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists public.hunt_offers (
  id           uuid primary key default gen_random_uuid(),
  hunt_id      uuid not null references public.hunts(id) on delete cascade,
  want_id      uuid references public.hunt_wants(id) on delete set null,
  offerer_id   uuid references auth.users(id) on delete set null,  -- nullable: anon offers later
  offerer_name text,
  api_card_id  text,
  variant      text default 'normal',
  kind         text not null default 'have' check (kind in ('have','spotted')),
  note         text,
  status       text not null default 'open' check (status in ('open','accepted','declined')),
  created_at   timestamptz not null default now()
);

create index if not exists idx_hunts_owner_status on public.hunts (owner_id, status);
create index if not exists idx_hunt_wants_hunt on public.hunt_wants (hunt_id);
create unique index if not exists uq_hunt_wants_card
  on public.hunt_wants (hunt_id, api_card_id, variant);
create index if not exists idx_hunt_offers_hunt_status on public.hunt_offers (hunt_id, status);

-- ---- RLS: owner-only on every base table --------------------
alter table public.hunts       enable row level security;
alter table public.hunt_wants  enable row level security;
alter table public.hunt_offers enable row level security;

-- hunts: the owner can read/manage their own. No public SELECT policy — the
-- public page reads via get_public_hunt() only. No INSERT policy — create_hunt()
-- (SECURITY DEFINER) is the only way in.
drop policy if exists hunts_select_own on public.hunts;
create policy hunts_select_own on public.hunts
  for select using (auth.uid() = owner_id);
drop policy if exists hunts_update_own on public.hunts;
create policy hunts_update_own on public.hunts
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists hunts_delete_own on public.hunts;
create policy hunts_delete_own on public.hunts
  for delete using (auth.uid() = owner_id);

-- hunt_wants: owner (via parent hunt) reads/manages. Insert via create_hunt().
drop policy if exists hunt_wants_select_own on public.hunt_wants;
create policy hunt_wants_select_own on public.hunt_wants
  for select using (exists (
    select 1 from public.hunts h
    where h.id = hunt_wants.hunt_id and h.owner_id = auth.uid()));
drop policy if exists hunt_wants_update_own on public.hunt_wants;
create policy hunt_wants_update_own on public.hunt_wants
  for update using (exists (
    select 1 from public.hunts h
    where h.id = hunt_wants.hunt_id and h.owner_id = auth.uid()));
drop policy if exists hunt_wants_delete_own on public.hunt_wants;
create policy hunt_wants_delete_own on public.hunt_wants
  for delete using (exists (
    select 1 from public.hunts h
    where h.id = hunt_wants.hunt_id and h.owner_id = auth.uid()));

-- hunt_offers: owner (via parent hunt) reads/updates. Insert via submit_hunt_offer().
drop policy if exists hunt_offers_select_own on public.hunt_offers;
create policy hunt_offers_select_own on public.hunt_offers
  for select using (exists (
    select 1 from public.hunts h
    where h.id = hunt_offers.hunt_id and h.owner_id = auth.uid()));
drop policy if exists hunt_offers_update_own on public.hunt_offers;
create policy hunt_offers_update_own on public.hunt_offers
  for update using (exists (
    select 1 from public.hunts h
    where h.id = hunt_offers.hunt_id and h.owner_id = auth.uid()));

-- ---- RPC: create a hunt (owner, atomic hunt + wants) ---------
-- p_wants is a JSON array of {api_card_id, variant, card_name, set_name,
-- card_number, image_url}. The token is auto-generated by the column default.
create or replace function public.create_hunt(
  p_scope_type text,
  p_scope_key  text,
  p_title      text,
  p_game_type  text,
  p_wants      jsonb
) returns public.hunts
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_hunt public.hunts;
begin
  if v_uid is null then raise exception 'Must be signed in'; end if;
  if p_wants is null or jsonb_typeof(p_wants) <> 'array'
     or jsonb_array_length(p_wants) = 0 then
    raise exception 'A hunt needs at least one card';
  end if;
  if jsonb_array_length(p_wants) > 50 then
    raise exception 'A hunt can have at most 50 cards';
  end if;

  insert into public.hunts (owner_id, scope_type, scope_key, title, game_type)
  values (
    v_uid,
    coalesce(nullif(p_scope_type, ''), 'set'),
    p_scope_key,
    coalesce(nullif(p_title, ''), 'My hunt'),
    p_game_type
  )
  returning * into v_hunt;

  insert into public.hunt_wants
    (hunt_id, api_card_id, variant, card_name, set_name, card_number, image_url)
  select
    v_hunt.id,
    w->>'api_card_id',
    coalesce(nullif(w->>'variant', ''), 'normal'),
    w->>'card_name',
    w->>'set_name',
    w->>'card_number',
    w->>'image_url'
  from jsonb_array_elements(p_wants) as w
  where coalesce(w->>'api_card_id', '') <> ''
  on conflict (hunt_id, api_card_id, variant) do nothing;

  return v_hunt;
end $$;

-- ---- RPC: public read by token (anon-safe) ------------------
-- Returns NULL for an unknown or revoked token. Projects ONLY safe columns;
-- never exposes owner_id or any PII beyond the already-public display identity.
create or replace function public.get_public_hunt(p_token text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id',             h.id,
    'title',          h.title,
    'game_type',      h.game_type,
    'scope_type',     h.scope_type,
    'status',         h.status,
    'created_at',     h.created_at,
    'owner_name',     coalesce(pd.name, pd.username, 'A collector'),
    'owner_username', pd.username,
    'owner_avatar',   pd.avatar_url,
    'total',          (select count(*) from public.hunt_wants w where w.hunt_id = h.id),
    'remaining',      (select count(*) from public.hunt_wants w where w.hunt_id = h.id and not w.filled),
    'wants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',          w.id,
        'api_card_id', w.api_card_id,
        'variant',     w.variant,
        'card_name',   w.card_name,
        'set_name',    w.set_name,
        'card_number', w.card_number,
        'image_url',   w.image_url,
        'filled',      w.filled
      ) order by w.filled, w.card_number, w.card_name)
      from public.hunt_wants w where w.hunt_id = h.id
    ), '[]'::jsonb)
  )
  from public.hunts h
  left join public.public_profiles_display pd on pd.id = h.owner_id
  where h.token = p_token and h.status <> 'revoked';
$$;

-- ---- RPC: submit an offer (token-gated) ---------------------
-- MVP policy: anyone can VIEW a hunt, but you must be SIGNED IN to offer help
-- (keeps spam near zero; most helpers are PathBinder users). To allow anonymous
-- offers later, drop the auth.uid() guard and require p_name instead, and grant
-- execute to anon.
create or replace function public.submit_hunt_offer(
  p_token       text,
  p_want_id     uuid,
  p_api_card_id text,
  p_variant     text,
  p_kind        text,
  p_note        text,
  p_name        text
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_hunt public.hunts;
begin
  select * into v_hunt from public.hunts where token = p_token and status = 'active';
  if not found then raise exception 'This hunt is not available'; end if;
  if v_uid is null then raise exception 'Sign in to offer help'; end if;
  if v_uid = v_hunt.owner_id then raise exception 'This is your own hunt'; end if;
  if coalesce(p_kind, 'have') not in ('have','spotted') then
    raise exception 'Invalid offer type';
  end if;
  -- One open offer per user per want (idempotent-ish; re-offering updates nothing).
  if p_want_id is not null and exists (
    select 1 from public.hunt_offers o
    where o.want_id = p_want_id and o.offerer_id = v_uid and o.status = 'open'
  ) then
    return true;
  end if;

  insert into public.hunt_offers
    (hunt_id, want_id, offerer_id, offerer_name, api_card_id, variant, kind, note)
  values (
    v_hunt.id, p_want_id, v_uid, nullif(p_name, ''),
    nullif(p_api_card_id, ''),
    coalesce(nullif(p_variant, ''), 'normal'),
    coalesce(nullif(p_kind, ''), 'have'),
    nullif(p_note, '')
  );
  return true;
end $$;

-- ---- RPC: owner resolves an offer (accept fills the slot) ----
-- Accepting marks the want filled and auto-completes the hunt when the last
-- slot fills. It does NOT touch collection_items — the owner adds the real card
-- via the normal scan/add flow (doc step 4), which is where ownership belongs.
create or replace function public.resolve_hunt_offer(
  p_offer_id uuid,
  p_accept   boolean
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_offer public.hunt_offers;
  v_owner uuid;
begin
  if v_uid is null then raise exception 'Must be signed in'; end if;
  select * into v_offer from public.hunt_offers where id = p_offer_id;
  if not found then raise exception 'Offer not found'; end if;
  select owner_id into v_owner from public.hunts where id = v_offer.hunt_id;
  if v_owner is distinct from v_uid then raise exception 'Not your hunt'; end if;

  update public.hunt_offers
     set status = case when p_accept then 'accepted' else 'declined' end
   where id = p_offer_id;

  if p_accept and v_offer.want_id is not null then
    update public.hunt_wants
       set filled = true, filled_at = now()
     where id = v_offer.want_id and hunt_id = v_offer.hunt_id;

    update public.hunts
       set status = 'completed', updated_at = now()
     where id = v_offer.hunt_id
       and status = 'active'
       and not exists (
         select 1 from public.hunt_wants w
         where w.hunt_id = v_offer.hunt_id and not w.filled
       );
  end if;
  return true;
end $$;

-- ---- Grants --------------------------------------------------
grant execute on function public.get_public_hunt(text) to anon, authenticated;
grant execute on function public.create_hunt(text, text, text, text, jsonb) to authenticated;
grant execute on function public.submit_hunt_offer(text, uuid, text, text, text, text, text) to authenticated;
grant execute on function public.resolve_hunt_offer(uuid, boolean) to authenticated;

-- ---- Verify --------------------------------------------------
--   -- functions exist:
--   select proname from pg_proc
--     where proname in ('create_hunt','get_public_hunt','submit_hunt_offer','resolve_hunt_offer');
--   -- create a test hunt (run as a signed-in user):
--   -- select * from public.create_hunt('set','en-sv8','Surging Sparks — The Last Five','pokemon',
--   --   '[{"api_card_id":"en-sv8-001","variant":"normal","card_name":"X","card_number":"1/191"}]'::jsonb);
--   -- read it back by token (works for anon):
--   -- select public.get_public_hunt('<token from above>');
--   -- enumeration check (should be denied / empty for a non-owner):
--   -- select * from public.hunts;           -- RLS: only your own rows
-- ============================================================
