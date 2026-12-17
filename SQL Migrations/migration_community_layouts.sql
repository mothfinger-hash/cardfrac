-- ============================================================
-- PathBinder — Community Layouts · v1 (structure-only) · SCHEMA
-- Run in: Supabase Dashboard → SQL Editor → New query
-- Idempotent (CREATE TABLE IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS).
--
-- Michi Method P3, feature #3. A collector shares a binder-page LAYOUT they
-- designed; other collectors browse a gallery and apply it in one tap. v1 shares
-- STRUCTURE ONLY — pocket geometry + bleed/fit + a background COLOR — never the
-- uploaded art images or anyone's actual cards. (Image bundles are a later
-- Phase 2 that layers the catalog-image-contribution moderation model on top.)
-- A community layout is effectively a user-contributed _INART_TEMPLATES entry.
--
-- SECURITY / PRIVACY MODEL (the load-bearing part — cross-user UGC):
--   • A community layout is UNTRUSTED content. The base table has NO INSERT and
--     NO UPDATE policy, so every write goes through a SECURITY DEFINER RPC that
--     re-checks auth.uid(). publish_community_layout() validates the shape
--     server-side (pockets are ints in [0, cols²), no pocket in two regions,
--     fit ∈ cover/contain, bleed boolean, bg a safe color string) — defence in
--     depth with the client, which also clamps on apply and _escHtml's the title.
--   • Public gallery reads ONLY status='approved' (RLS). Every other status
--     (flagged/pending/rejected/removed) is OUT of the public gallery by
--     construction — no separate "hide" flag. The creator may read their own
--     rows at any status; admins read all.
--   • Reactive moderation with report-driven auto-hide: report_community_layout()
--     records one report per (layout, reporter) — one user can't pile on — and
--     when the DISTINCT-reporter count crosses a threshold (3) an 'approved'
--     layout AUTO-FLIPS to 'flagged', leaving the public gallery that instant,
--     pending moderator review. moderate_community_layout() (admin-gated on
--     profiles.is_admin, same shape as the catalog-contribution RPCs) restores
--     ('approved', slate wiped) or takes down ('removed'/'rejected').
--   • Publishing is gated to activated users (≥10 owned cards, non-ghost /
--     non-sold-offline — the same count the app's _ownedCardCount() uses) or
--     admins. APPLYING is free for everyone.
--   • Attribution (creator handle/avatar in the gallery) joins
--     public_profiles_display ONLY — never a raw profiles SELECT (PII). Same
--     posture as get_public_hunt / the profiles-pii rule.
--
-- No money, nothing here touches Stripe.
-- ============================================================

-- ---- Tables --------------------------------------------------

create table if not exists public.community_layouts (
  id           uuid primary key default gen_random_uuid(),
  creator_id   uuid not null references auth.users(id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 60),
  view         text not null check (view in ('1x1','2x2','3x3')),
  cols         int  not null check (cols between 1 and 3),
  shape        jsonb not null,                         -- {regions:[{pockets:[int],bleed:bool,fit:'cover'|'contain'}]}
  bg           text,                                   -- background COLOR only in v1 (no bgUrl, no region urls)
  status       text not null default 'approved'        -- approved|flagged|pending|rejected|removed
                 check (status in ('approved','flagged','pending','rejected','removed')),
  apply_count  int  not null default 0,
  report_count int  not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- One report per (layout, reporter) — enforces distinct-reporter counting and
-- stops a single actor from mass-reporting a layout out of view. Admin-read only.
create table if not exists public.community_layout_reports (
  id          uuid primary key default gen_random_uuid(),
  layout_id   uuid not null references public.community_layouts(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason      text check (reason is null or char_length(reason) <= 300),
  created_at  timestamptz not null default now(),
  unique (layout_id, reporter_id)
);

create index if not exists idx_community_layouts_browse
  on public.community_layouts (status, cols, apply_count desc, created_at desc);
create index if not exists idx_community_layouts_creator
  on public.community_layouts (creator_id);
create index if not exists idx_community_layout_reports_layout
  on public.community_layout_reports (layout_id);

-- ---- RLS -----------------------------------------------------
alter table public.community_layouts        enable row level security;
alter table public.community_layout_reports enable row level security;

-- community_layouts: public reads approved; creator reads own (any status);
-- admin reads all. Delete by creator or admin. NO insert/update policy — the
-- SECURITY DEFINER RPCs below are the only write path.
drop policy if exists community_layouts_select on public.community_layouts;
create policy community_layouts_select on public.community_layouts
  for select using (
    status = 'approved'
    or auth.uid() = creator_id
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin = true)
  );
drop policy if exists community_layouts_delete on public.community_layouts;
create policy community_layouts_delete on public.community_layouts
  for delete using (
    auth.uid() = creator_id
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin = true)
  );

-- community_layout_reports: admin-read only (the moderation queue). Inserts go
-- through report_community_layout() only; no client select of who reported what.
drop policy if exists community_layout_reports_select_admin on public.community_layout_reports;
create policy community_layout_reports_select_admin on public.community_layout_reports
  for select using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin = true)
  );

-- ---- Shape validator (the untrusted-content boundary) --------
-- True only when p_shape is {regions:[...]} with every pocket an integer in
-- [0, cols²), no pocket reused across regions, fit absent or cover/contain, and
-- bleed absent or boolean. Pure (touches no tables).
create or replace function public.community_layout_shape_valid(p_shape jsonb, p_cols int)
returns boolean
language plpgsql immutable as $$
declare
  v_max     int := p_cols * p_cols;
  v_regions jsonb;
  v_region  jsonb;
  v_pockets jsonb;
  v_p       jsonb;
  v_num     numeric;
  v_pi      int;
  v_seen    int[] := array[]::int[];
  v_fit     text;
begin
  if p_cols is null or p_cols < 1 or p_cols > 3 then return false; end if;
  if p_shape is null or jsonb_typeof(p_shape) <> 'object' then return false; end if;
  v_regions := p_shape->'regions';
  if v_regions is null or jsonb_typeof(v_regions) <> 'array' then return false; end if;
  -- can't have more regions than pockets
  if jsonb_array_length(v_regions) > v_max then return false; end if;

  for v_region in select value from jsonb_array_elements(v_regions) as t(value) loop
    if jsonb_typeof(v_region) <> 'object' then return false; end if;

    v_fit := v_region->>'fit';
    if v_fit is not null and v_fit not in ('cover','contain') then return false; end if;
    if (v_region ? 'bleed') and jsonb_typeof(v_region->'bleed') <> 'boolean' then return false; end if;

    v_pockets := v_region->'pockets';
    if v_pockets is null or jsonb_typeof(v_pockets) <> 'array'
       or jsonb_array_length(v_pockets) = 0 then
      return false;
    end if;

    for v_p in select value from jsonb_array_elements(v_pockets) as t(value) loop
      if jsonb_typeof(v_p) <> 'number' then return false; end if;
      v_num := (v_p #>> '{}')::numeric;
      if v_num <> trunc(v_num) then return false; end if;   -- integers only
      v_pi := v_num::int;
      if v_pi < 0 or v_pi >= v_max then return false; end if;
      if v_pi = any(v_seen) then return false; end if;       -- a pocket belongs to one region
      v_seen := array_append(v_seen, v_pi);
    end loop;
  end loop;

  return true;
end $$;

-- ---- RPC: publish (gated, validated, atomic) -----------------
create or replace function public.publish_community_layout(
  p_title text,
  p_view  text,
  p_shape jsonb,
  p_bg    text
) returns public.community_layouts
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_admin boolean;
  v_count int;
  v_cols  int;
  v_title text;
  v_bg    text;
  v_row   public.community_layouts;
begin
  if v_uid is null then raise exception 'Must be signed in'; end if;

  if p_view not in ('1x1','2x2','3x3') then raise exception 'Unknown layout size'; end if;
  v_cols := case p_view when '1x1' then 1 when '2x2' then 2 else 3 end;

  v_title := nullif(btrim(coalesce(p_title, '')), '');
  if v_title is null then raise exception 'Give your layout a title'; end if;
  if char_length(v_title) > 60 then v_title := left(v_title, 60); end if;

  if not public.community_layout_shape_valid(p_shape, v_cols) then
    raise exception 'That layout could not be shared (invalid shape)';
  end if;

  -- Eligibility: admins always pass; everyone else needs ≥10 owned cards
  -- (non-ghost, non-sold-offline — same as the app's _ownedCardCount()).
  select coalesce(is_admin, false) into v_admin from public.profiles where id = v_uid;
  if not coalesce(v_admin, false) then
    select count(*) into v_count
      from public.collection_items
      where user_id = v_uid
        and coalesce(is_ghost, false) = false
        and coalesce(sold_offline, false) = false;
    if coalesce(v_count, 0) < 10 then
      raise exception 'You need at least 10 cards in your collection to share a layout';
    end if;
  end if;

  -- Sanitize bg to a safe color token; silently drop anything unrecognized.
  v_bg := nullif(btrim(coalesce(p_bg, '')), '');
  if v_bg is not null and v_bg !~ '^(#[0-9a-fA-F]{3,8}|var\(--[a-z0-9-]+\)|rgba?\([0-9.,%[:space:]]+\)|[a-z]{3,20})$' then
    v_bg := null;
  end if;

  insert into public.community_layouts (creator_id, title, view, cols, shape, bg)
  values (v_uid, v_title, p_view, v_cols, p_shape, v_bg)
  returning * into v_row;
  return v_row;
end $$;

-- ---- RPC: apply (public read projection + popularity bump) ----
-- Returns the structure to load into the editor; only approved layouts apply.
create or replace function public.apply_community_layout(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_row public.community_layouts;
begin
  select * into v_row from public.community_layouts where id = p_id and status = 'approved';
  if not found then raise exception 'This layout is not available'; end if;

  update public.community_layouts
     set apply_count = apply_count + 1, updated_at = now()
   where id = p_id;

  return jsonb_build_object(
    'id',    v_row.id,
    'title', v_row.title,
    'view',  v_row.view,
    'cols',  v_row.cols,
    'shape', v_row.shape,
    'bg',    v_row.bg
  );
end $$;

-- ---- RPC: browse (anon-safe gallery, attribution via public view) ----
create or replace function public.browse_community_layouts(
  p_cols   int  default null,
  p_sort   text default 'popular',
  p_limit  int  default 40,
  p_offset int  default 0
) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row), '[]'::jsonb) from (
    select jsonb_build_object(
      'id',               l.id,
      'title',            l.title,
      'view',             l.view,
      'cols',             l.cols,
      'shape',            l.shape,
      'bg',               l.bg,
      'apply_count',      l.apply_count,
      'created_at',       l.created_at,
      'creator_name',     coalesce(pd.name, pd.username, 'A collector'),
      'creator_username', pd.username,
      'creator_avatar',   pd.avatar_url
    ) as row
    from public.community_layouts l
    left join public.public_profiles_display pd on pd.id = l.creator_id
    where l.status = 'approved'
      and (p_cols is null or l.cols = p_cols)
    order by
      case when coalesce(p_sort,'popular') = 'recent' then 0 else l.apply_count end desc,
      l.created_at desc
    limit  least(greatest(coalesce(p_limit, 40), 1), 60)
    offset greatest(coalesce(p_offset, 0), 0)
  ) s;
$$;

-- ---- RPC: report (unique per reporter → distinct-reporter auto-flag) ----
create or replace function public.report_community_layout(p_id uuid, p_reason text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_creator uuid;
  v_status  text;
  v_count   int;
begin
  if v_uid is null then raise exception 'Sign in to report'; end if;
  select creator_id, status into v_creator, v_status
    from public.community_layouts where id = p_id;
  if not found then raise exception 'Layout not found'; end if;
  if v_creator = v_uid then return true; end if;             -- reporting your own is a no-op
  if v_status in ('removed','rejected') then return true; end if;  -- already gone

  insert into public.community_layout_reports (layout_id, reporter_id, reason)
  values (p_id, v_uid, nullif(btrim(coalesce(p_reason, '')), ''))
  on conflict (layout_id, reporter_id) do nothing;

  select count(*) into v_count
    from public.community_layout_reports where layout_id = p_id;  -- = distinct reporters (unique)

  -- Report-driven auto-hide: 3+ distinct reporters pulls an approved layout out
  -- of the public gallery (→ 'flagged') until a moderator reviews it.
  if v_status = 'approved' and v_count >= 3 then
    update public.community_layouts
       set report_count = v_count, status = 'flagged', updated_at = now()
     where id = p_id;
  else
    update public.community_layouts
       set report_count = v_count, updated_at = now()
     where id = p_id;
  end if;
  return true;
end $$;

-- ---- RPC: moderate (admin-gated: restore or take down) -------
create or replace function public.moderate_community_layout(p_id uuid, p_status text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_admin boolean;
begin
  if v_uid is null then raise exception 'Must be signed in'; end if;
  select coalesce(is_admin, false) into v_admin from public.profiles where id = v_uid;
  if not coalesce(v_admin, false) then raise exception 'Admins only'; end if;
  if p_status not in ('approved','removed','rejected') then
    raise exception 'Invalid moderation status';
  end if;

  update public.community_layouts
     set status = p_status, updated_at = now()
   where id = p_id;

  -- Restoring wipes the slate: the adjudicated reports are cleared so stale
  -- reports can't instantly re-flag it (3 NEW distinct reporters would be
  -- needed again). Take-downs are terminal and keep their report rows.
  if p_status = 'approved' then
    delete from public.community_layout_reports where layout_id = p_id;
    update public.community_layouts set report_count = 0, updated_at = now() where id = p_id;
  end if;
  return true;
end $$;

-- ---- Grants --------------------------------------------------
grant execute on function public.browse_community_layouts(int, text, int, int) to anon, authenticated;
grant execute on function public.publish_community_layout(text, text, jsonb, text) to authenticated;
grant execute on function public.apply_community_layout(uuid) to authenticated;
grant execute on function public.report_community_layout(uuid, text) to authenticated;
grant execute on function public.moderate_community_layout(uuid, text) to authenticated;

-- ---- Verify --------------------------------------------------
--   -- functions exist:
--   select proname from pg_proc where proname in
--     ('publish_community_layout','apply_community_layout','browse_community_layouts',
--      'report_community_layout','moderate_community_layout','community_layout_shape_valid');
--   -- shape validator (3x3 → cols 3, pockets 0..8):
--   select public.community_layout_shape_valid('{"regions":[{"pockets":[0,1,2],"bleed":true,"fit":"cover"}]}'::jsonb, 3);  -- t
--   select public.community_layout_shape_valid('{"regions":[{"pockets":[0,9]}]}'::jsonb, 3);                                -- f (9 out of range)
--   select public.community_layout_shape_valid('{"regions":[{"pockets":[0]},{"pockets":[0]}]}'::jsonb, 3);                  -- f (pocket reused)
--   -- publish (run as a signed-in user with ≥10 cards):
--   -- select * from public.publish_community_layout('Top banner','3x3',
--   --   '{"regions":[{"pockets":[0,1,2],"bleed":true,"fit":"cover"}]}'::jsonb, '#0b0e14');
--   -- browse (works for anon): select public.browse_community_layouts(3, 'popular', 40, 0);
--   -- enumeration check (non-owner, non-admin): select * from public.community_layouts;  -- RLS: only approved + own
-- ============================================================
