# RUNBOOK — SEO / organic growth

Status as of 2026-12-28. Owner-run, Claude-assisted. Companion to the
"SEO comparison cluster" and "Growth & activation" notes.

## TL;DR

PathBinder is crawlable and has a decent on-page foundation (landing +
~11 keyword pages, correct robots/sitemap/canonicals, FAQPage +
BreadcrumbList schema, server-rendered share pages via `api/share.js`).
The bottleneck is **not** crawlability or thin content — it is (a) almost
no domain authority and (b) the homepage linked to none of the keyword
pages, so Google throttled indexation of the templated cluster. The scale
opportunity is the `catalog`: hundreds of thousands of cards/sets that
today produce **zero** indexable pages.

## Verified baseline — Google Search Console (last 3 months, GSC data to 2026-12-24)

- 26 clicks, 1.66K impressions, avg position ~17, CTR 1.6%.
- Clicks are almost entirely the brand term (`pathbinder` / `path binder`).
  Non-brand organic discovery is ~nil.
- Indexed: 12 pages. Not indexed: 16.
  - Benign (9): `llms.txt`, `delete-account`, 6 "alternate page with
    proper canonical" dupes, 1 redirect.
  - **Money pages NOT indexed (7):** `pokemon-collection-tracker`,
    `best-collection-tracker`, `yugioh-collection-tracker`,
    `collx-alternative`, `how-to-price-trading-cards` (crawled, not
    indexed); `collectr-alternative`, `tcgplayer-alternative` (discovered,
    not yet crawled).
- Top impression pages: `magic-collection-tracker` 704 impr / 1 click,
  `manabox-alternative` 271, `one-piece-tcg-tracker` 269,
  `card-scanner-app` 239. High impressions + ~1 click = a **position**
  problem (ranking ~page 2), not a title problem — the titles are already
  good.

## Diagnosis

The keyword pages are well-built: unique per-app content, comparison
tables, FAQPage + BreadcrumbList schema, correct canonical/robots. Google
is withholding indexation because it's a templated cluster on a
low-authority domain and the pages had weak internal-link signals (the
homepage linked to none of them). Classic new-site programmatic
throttling — Google indexes a few representatives and parks the rest until
the site earns trust.

Levers, in order:
1. **Internal-link signals** (cheap, on-site) — done in P0.
2. **Off-site authority** (backlinks, brand, engagement) — the real,
   ongoing work. Nothing lifts off position ~17 without it.
3. **Scale crawlable content from the catalog** (sets, then cards) — the
   big long-tail opportunity, gated on 1+2 proving the cluster can index.

## P0 — shipped (branch `feat/seo-indexation`)

- **Homepage now links to all 12 guide/tracker pages** via a crawlable
  "Guides & Comparisons" nav in the landing footer (`index.html`). This
  was the single biggest on-site gap — the homepage is the
  highest-authority page on the domain and linked none of them, so the
  cluster was discovered only via the sitemap (which Google deprioritizes).
- **`noindex` on 7 public dev artifacts** (`scrape_debug*`, `*-mockup`,
  `*-preview`) that were returning HTTP 200 and diluting site-wide quality.
- No service-worker bump needed — marketing/debug pages are network-only;
  only `offline.html` / `404.html` are precached.

Deliberately NOT changed:
- **Titles/metas** — already strong; low CTR is position-bound, so
  rewriting them is not the lever.
- **FAQ/schema** — already present on the pages; adding more would
  duplicate the existing FAQPage block.
- **Page-to-page mesh** — already ≤2 hops via the `best-collection-tracker`
  hub (which links to all 11); not worth churning 11 files now that the
  homepage links them all.

## P0 — manual follow-up (owner, in GSC — Claude cannot do these)

1. URL Inspection → **Request Indexing** for the 2 "discovered, not
   crawled" pages: `/collectr-alternative`, `/tcgplayer-alternative`.
2. After deploy, open the **"Crawled - currently not indexed"** report and
   click **Validate Fix** (nudges a recrawl now that the homepage links
   them).
3. Re-check the indexed count in ~2–3 weeks. Target: the 7 money pages
   move into the index.

## P1 — programmatic SET pages (SHIPPED, branch `feat/set-pages`)

Server-rendered set pages, mirroring the `api/share.js` SSR pattern.
`api/sets.js` is one serverless function serving three routes (vercel
rewrites): `/sets` (hub → the 7 games), `/sets/:game` (every set in a game,
the crawl-distribution hub), `/sets/:game/:set` (the money page). Unlike
`api/share.js` these do **not** redirect a human into the SPA — they're
standalone content.

Detail page content: H1 + card count + release date + top-card/tracked-set
value stats, a "most valuable cards" image grid, the unique hook — **live
PathBinder marketplace listings** for the set (honest 6–8% fee / no-custodial
copy), and the full card list in natural card-number order. Schema:
`BreadcrumbList` + `CollectionPage`/`ItemList` (Offer schema deferred to keep
prices honest — only the visible listings section claims anything is for sale).

Data layer — **no migration**: reuses the existing `catalog_sets_summary(p_prefix)`
RPC for distinct sets (set_code/set_name/total) + direct `catalog` queries
(`game_type` + `set_code` ilike + id-prefix) for a set's singles + `listings`
(`status=active`, matched by the cards' shared id-prefix via ilike). Anon key
only; `embedding` column never selected. Only URL-safe set codes (`[a-z0-9-]`,
so the slug round-trips) are linked; space/exotic codes (some OP release events)
are deferred. Games live in `GAME_MAP` (pokemon EN spine, magic, yugioh,
one-piece, lorcana, digimon, gundam — extensible).

`api/sitemap-sets.js` → `/sitemap-sets.xml` (robots.txt references it as a 2nd
`Sitemap:`) emits ~1,264 URLs today, generated live from the same RPC so it
never drifts. Homepage P0 section links `/sets`. No sw bump (api = not
precached; HTML/robots network-only). Verified with a Node harness against the
live API (28 assertions) + visual preview. **Next: watch GSC indexation of
`/sets/*` the same way as the P0 pages.**

## P2 — programmatic CARD pages (PILOT SHIPPED, branch `feat/card-pages`)

`/cards/:game/:set/:card` — single-card price pages, server-rendered under the
set pages. `api/cards.js` reuses `api/sets.js` `fetchSetDetail` (card +
value-rank-in-set + siblings + listings from one tested query). `api/sitemap-cards.js`
-> `/sitemap-cards.xml` (robots.txt 3rd Sitemap). Set pages now **link** their
>$50 cards to the card pages, and each card page cross-links the set's other
valuable cards -> crawl path home -> /sets -> game -> set -> card -> siblings is
fully closed (no orphans). NO migration, NO sw bump.

**Deliberately a PILOT, not the 100K long tail:** scope = singles with
`current_value > $50` whose set already has a set page (game in GAME_MAP, catalog
id on the game's spine prefix `en-/mtg-/op-/...`, URL-safe set_code). ~3,353 cards,
6 games. This tests whether *linked* programmatic card pages index before betting
on scale. **Do not widen scope until GSC shows /cards/* indexing** (watch Index ->
Pages the same as /sets/*). Only then drop the $50 floor / add the deferred
Japanese + promo spines (`jp-/cn-/ex-/pokemon_topps/dbfusion/dbz`), which need
their *set* pages built first.

Decisions baked in: slug = `slugify(number + '-' + name)`, resolver MATCHES
regenerated slugs (never parses) so `106/160`, `OP05-119` and (number,name)
reprints round-trip; value used only to pick which cards get a page + the "rank
in set" line, never as a fabricated claim. **Price history deferred** — many
>$50 cards are `market_price_source != tcgplayer`, exactly where the
source-splicing trap (see CLAUDE.md movers) fabricates spikes; add it in v2 with
the same-source filter. Product JSON-LD emits `offers` ONLY when a real active
listing exists (0 right now, so none do).

- Start light backlink / brand work in parallel — position ~17 won't lift
  on content alone.

## Guardrails

- Thin/duplicate programmatic pages at scale → "crawled - currently not
  indexed" (proven on this domain's own cluster). Every generated page
  must carry unique data (prices, listings, card lists), be linked from a
  hub, and ship in monitored waves.
- Any catalog page that deltas `current_value` vs `catalog_price_history`
  MUST apply the `source='tcgplayer'` filter (see CLAUDE.md movers
  section) or it will fabricate price spikes.
