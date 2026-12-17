# Community Layouts — Design Proposal

*Michi Method P3, feature #3 (the last one). Status: proposal — needs product
decisions before any code. Drafted 2026-12-16.*

## 1. What this is

The Michi in-page editor lets a collector design a binder page: carve pockets
into **art regions**, drop in images, set a background, arrange cards around the
art. **Community layouts** closes the social loop: a collector can **share** a
layout they designed, and other collectors can **browse** a gallery and **apply**
one to their own page in a single tap.

It is the user-generated extension of the **Starter layouts** shipped in #52
(`_INART_TEMPLATES`): a starter layout is a hard-coded shape; a community layout
is a shape (and maybe more) contributed by a real collector.

**Why it's an epic, not a one-PR feature:** unlike Templates/Export (pure client
code), this needs a new table, cross-user reads, RLS, an abuse/moderation story,
and a genuine product decision about *what* gets shared. So this is a design pass
first, then a multi-PR track.

## 2. The one decision everything hangs on: what gets shared?

A designed page (`_paState` / `binders.page_art`) has two very different kinds of
content:

| Part | Example | Risk if shared |
| --- | --- | --- |
| **Structure** | which pockets are art regions, `bleed`/`fit`, background **color**, blank reservations | ~none — it's geometry + a color string |
| **Images** | the uploaded **art** in each region, an uploaded **background image** (`bgUrl`) | copyright, hosting/storage, content moderation (user uploads can be anything) |

The card images themselves are catalog stock — not a concern either way, and a
shared layout should **never** carry another user's actual cards.

### Option A — Structure only (recommended for v1)

Share just the shape: pocket geometry + `bleed`/`fit` per region + background
**color**. The applier brings their own art and cards. This is literally a
user-contributed `_INART_TEMPLATES` entry.

- **Pros:** almost nothing to moderate (no images → the only free-text field is
  the title); tiny payload; dead-simple schema + RLS; reuses the exact
  `_inartApplyTemplate` apply path; ships fast and safe.
- **Cons:** a gallery of wireframes is *useful* (arrangement ideas) but not a
  *showcase* — the thrill of Michi is the art, and structure-only hides it.

### Option B — Structure + images

Share the full designed page including the uploaded art and background image.

- **Pros:** visually rich — a real "layout pack" gallery people want to browse.
- **Cons:** every hard part at once — copy images into a public, moderated bucket
  (can't hotlink a private per-user bucket); image content moderation; copyright
  takedowns; much heavier schema + storage policies. This is the catalog-image-
  contribution problem again, at a larger scale.

### Recommendation

**Ship Option A first, design the table so Option B is an additive Phase 2.**
Structure-sharing proves the browse/apply loop with near-zero moderation load; the
image bundle is a clean follow-on that layers the already-proven catalog-image-
contribution moderation model (trust tiers + strikes + admin queue;
`user_can_contribute_image` and friends) on top. If you'd rather lead with the
visual splash, we do Option B — but then the first shippable PR is weeks of
moderation plumbing, not days.

## 3. Model (v1 = structure only)

### Views & shape

Page-art views are `1x1` / `2x2` / `3x3` (`_viewCols`), pockets = cols². A layout
stores its `view`, its `cols` (for filtering), and a `shape`:

```jsonc
{
  "view": "3x3",
  "cols": 3,
  "regions": [
    { "pockets": [0,1,2], "bleed": true,  "fit": "cover"   },
    { "pockets": [6,7,8], "bleed": true,  "fit": "contain" }
  ],
  "bg": "#0b0e14"           // background COLOR only in v1; no bgUrl, no region urls
}
```

Applying it = exactly `_inartApplyTemplate`: replace `_paState.regions` with the
shape (url/newBlob null), set `_paState.bg`, re-render. The user then fills the
art and arranges cards. No images cross between users.

### Schema — `migration_community_layouts.sql` (idempotent, Print-SQL button)

```sql
create table if not exists public.community_layouts (
  id           uuid primary key default gen_random_uuid(),
  creator_id   uuid not null references auth.users(id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 60),
  view         text not null check (view in ('1x1','2x2','3x3')),
  cols         int  not null check (cols between 1 and 3),
  shape        jsonb not null,            -- validated server-side (see §5)
  bg           text,                      -- color string only in v1
  status       text not null default 'approved'   -- approved|flagged|pending|rejected|removed
                 check (status in ('approved','flagged','pending','rejected','removed')),
  apply_count  int  not null default 0,
  report_count int  not null default 0,
  created_at   timestamptz not null default now()
);
create index if not exists community_layouts_browse_idx
  on public.community_layouts (status, cols, apply_count desc, created_at desc);
create index if not exists community_layouts_creator_idx
  on public.community_layouts (creator_id);
```

### RLS

- **SELECT:** anyone (even anon) may read `status = 'approved'` rows → public
  gallery. A creator may read their own rows at any status (so they can see it's
  under review). Admin reads all. Every non-`approved` status
  (`flagged`/`pending`/`rejected`/`removed`) is therefore **out of the public
  gallery by construction** — no separate "hide" flag needed.
- **INSERT:** authenticated, `creator_id = auth.uid()`, gated on eligibility
  (§4). Row forced to the caller's own id.
- **DELETE:** creator deletes own; admin deletes any.
- **No client UPDATE.** `apply_count`, `report_count`, and `status` move only
  through `SECURITY DEFINER` RPCs so they can't be gamed or spoofed:
  - `apply_community_layout(p_id)` → bumps `apply_count`, returns the validated
    shape (this is the browse→apply call).
  - `report_community_layout(p_id, p_reason)` → inserts a report row (unique per
    `(layout, reporter)`, so one user can't pile on), recomputes `report_count`
    as the **distinct-reporter** count, and when that count crosses a threshold
    (default 3) **auto-flips an `approved` layout to `flagged`** — removing it
    from the public gallery that instant, pending moderator review. A backing
    `community_layout_reports` table (layout_id, reporter_id, reason, created_at)
    enforces the uniqueness and is what the admin queue reads.
  - `moderate_community_layout(p_id, p_status)` → admin-gated on `auth.uid()`
    (same shape as `admin_invite_beta`); resolves a `flagged` item by restoring
    (`approved`) or taking it down (`removed`/`rejected`).

**Cross-user attribution** (creator handle/avatar in the gallery) joins
`public_profiles_display` **only** — never a raw `profiles` SELECT (that table
holds email/address/Stripe/Shippo PII; see the Profiles PII RLS rule).

## 4. Who can publish? (decision)

Reactive-moderation v1 wants a light spam gate, not a paywall on a delight
feature. Candidates:

1. **Activated users** — `_ownedCardCount() >= 10` (the exact gate already used
   for Invite Friends and the DNA card). **Recommended:** keeps brand-new/throwaway
   accounts out with zero new concepts, doesn't paywall.
2. **Any signed-in user** — simplest, highest spam surface.
3. **Enthusiast+ tier** — monetizes, but walls off a feature whose value is
   *network density* (you want lots of layouts to browse).

Applying a layout is **free for everyone** regardless — that's the consumption
side and should have no gate.

## 5. Security — a community layout is untrusted cross-user content

Treat every field of a fetched layout as **data, never markup or code** (same
posture as the instruction-source-boundary rules):

- **On insert (server, in the RPC/trigger):** validate `shape` — every `pockets`
  entry is an int in `[0, cols²)`, no duplicates across regions, `fit` ∈
  {`cover`,`contain`}, `bleed` boolean, `bg` matches a strict color pattern
  (`#hex` or an allow-listed `--var`), `title` length-bounded. Reject otherwise.
  This stops a crafted row from carrying a payload the client would later render.
- **On apply (client):** re-clamp pockets to range and re-check `fit`/`bg`
  before writing into `_paState`; escape `title` with `_escHtml` everywhere it
  renders. Never `innerHTML` a layout's title/bg raw.

## 6. Render surfaces

- **Publish:** a **"Share this layout"** button in the editor bar (next to
  "Export image"). Captures `_paState` → strips region `url`/`newBlob` and
  `bgUrl` (structure + color only) → title prompt → insert. Re-entrancy-guarded
  like the bulk-list flow.
- **Manage:** a "My shared layouts" list (in the editor's Layouts row or the
  Account page) to delete your own.
- **Browse/apply:** a **Community Layouts** gallery (modal), filterable by view
  size, sortable by popular/recent, each card showing a small SVG preview of the
  shape + creator handle (→ their public profile) + an **Apply** button that
  calls `apply_community_layout` and routes through the `_inartApplyTemplate`
  path. Entry points: the editor "Starter layouts" row ("Browse community…") and
  the Design/Sets page.
- **Moderation:** a **Report** link on each gallery card → `report_community_layout`;
  an admin queue (reusing the catalog-contribution admin-queue pattern) to
  remove/approve.

## 7. Phasing (reviewable PRs, each off fresh main)

1. **PR 1 — schema.** `migration_community_layouts.sql`: table + RLS + the three
   RPCs + indexes + reports table. Idempotent, Print-SQL button. Server-side
   shape validation. No UI (or a hidden dev entry).
2. **PR 2 — publish + manage.** "Share this layout" capture/insert from the
   editor; "My shared layouts" delete. Client shape-strip + validation.
3. **PR 3 — browse + apply.** Gallery modal, filter/sort, SVG shape previews,
   attribution via `public_profiles_display`, one-tap apply + `apply_count`.
4. **PR 4 — moderation.** Report button + admin queue + `report`/`moderate`
   RPCs wired; auto-pending threshold.
5. **Phase 2 (separate epic) — image bundles (Option B).** Public
   `community-layouts` bucket + copy-on-publish, trust-tier **proactive** queue
   (catalog-contribution model), copyright/takedown handling.

Each PR: `node --check` + the index inline-script pipeline, `sw.js` bump, a logic
harness for the pure parts (shape serialize/strip/validate/clamp round-trips),
and live prod verification post-merge (local dev is Supabase-gated). Never
auto-merge; never poll CI.

## 8. Decisions — LOCKED 2026-12-16

1. **Scope of v1 → Structure only.** Share pocket geometry + `bleed`/`fit` +
   background color; no images. Images are a separate Phase 2 (Option B).
2. **Who can publish → Activated users, `_ownedCardCount() >= 10`.** Applying a
   layout is free for everyone.
3. **Moderation → Reactive, with report-driven auto-hide.** A layout (default
   `status='approved'`) appears immediately. Reports are counted by **distinct
   reporter** (one per user); once they cross a threshold (default 3) an
   `approved` layout **auto-flips to `flagged`** and leaves the public gallery
   that instant, pending moderator review (restore or take down). No pre-publish
   approval queue in v1. (The schema also carries `pending`/`rejected` so Phase 2
   image bundles can switch to proactive without a migration.)

Consequences baked into the schema above: `status` defaults to `'approved'`
(reactive), `shape`/`bg` carry structure + color only, and the insert RPC gates
on the `>=10` owned-card check.

## 9. Open items to confirm during build

- **Is the Michi designer itself tier-gated?** If entering the editor is gated,
  publish eligibility should be at least that strict. (Confirm the caller of
  `enterInlineArtEdit` — I didn't find a gate on the function itself.)
- Exact admin-queue renderer to reuse (the catalog-contribution queue; confirm
  the current function name in pb-app.js).
- Whether "Starter layouts" (#52) is merged yet — the apply path mirrors
  `_inartApplyTemplate`, which lands with that PR.
