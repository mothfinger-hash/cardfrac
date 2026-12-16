-- ============================================================
-- PathBinder — fix dual-edition finish mis-pricing (WotC unlimited cards)
-- Run in: Supabase Dashboard → SQL Editor → New query
--
-- WHY
-- ---
-- Base/Jungle/Fossil/Team Rocket/Gym/Neo products carry TWO TCGplayer sub-types:
-- a premium "1st Edition Holofoil" and a common "Unlimited Holofoil". The price
-- sync (sync_tcgcsv.py) wrote the FIRST match from its finish-priority list as
-- the headline source='tcgplayer' row — and that list put "1st Edition Holofoil"
-- BEFORE "Unlimited Holofoil". So the headline (and, after the reseat,
-- catalog.current_value) captured the 1st-Edition price on the UNLIMITED card.
--
-- Symptom (Dec-2026 audit): unlimited Fossil Gengar #5 (base3-5) read $725.00
-- (its 1st-Edition finish) in the card detail while the grid/binder showed its
-- ~$223 unlimited market; Haunter #6 (base3-6) read $185.89 vs ~$50. The
-- unlimited finish was still stored, but as a secondary
-- 'tcgplayer_unlimited_holo' row — so the fix is to re-point the headline to it.
--
-- SCOPE: WotC-era catalog rows (id prefixes base1-5 / gym1-2 / neo1-4 — the only
-- sets TCGplayer splits into 1st-Edition vs Unlimited) that have a headline
-- source='tcgplayer' row AND a source='tcgplayer_unlimited_holo' finish row
-- where the headline is HIGHER than the unlimited finish (i.e. the headline is
-- the mis-picked 1st-Edition price). Verified 146 rows. Tiny, so one scoped
-- UPDATE is safe. Idempotent: after the fix headline == unlimited, so a re-run
-- matches nothing.
--
-- DELIBERATELY EXCLUDED — a SEPARATE pre-existing bug, do NOT "fix" it here:
-- 15 Burning Shadows commons (sm3-1 … sm3-16, e.g. Araquanid, Metapod) ALSO
-- carry a 'tcgplayer_unlimited_holo' row with absurd $200–$2200 values. Modern
-- sets have NO unlimited/1st-Edition finish (pokemontcg.io shows only
-- normal/reverseHolofoil, market ~$0.23), so those rows are spurious — the cards
-- are linked to a WRONG tcgplayer_product_id (a WotC product's prices leaked in).
-- Reseating them to "unlimited" would just swap one wrong number for another and
-- mask the linkage bug. The id-prefix scope below excludes them; the mis-linkage
-- needs its own tcgplayer_product_id re-link pass (tracked separately).
--
-- PAIRING (ship together):
--   • sync_tcgcsv.py  _BASE_SUBTYPE_PRIORITY — Unlimited now ranks BEFORE 1st
--     Edition, so the nightly stops re-introducing this. (Also
--     sync_tcgplayer_via_free_apis.py finish list.)
--   • pb-app.js  _bestTcgMarket — every client surface (detail/add/wishlist/
--     trade) reads unlimited-before-1st-Ed from the LIVE pokemontcg.io feed, so
--     the DISPLAY is already correct for WotC AND for the mis-linked sm3 cards
--     (pokemontcg.io has their true ~$0.23 market). This migration only repairs
--     the STORED current_value for the genuine WotC dual-edition rows.
--
-- NOTE: once the paired sync fix runs nightly, unlimited becomes the headline
-- and the 1st-Edition finish repopulates as its own labelled
-- 'tcgplayer_1st_edition_holo' row — so this migration becomes a no-op and the
-- 1st-Ed price is never lost (it is also always live on pokemontcg.io).
-- ============================================================

-- ── DRY RUN (writes nothing — run this block ALONE first) ───────────────────
--   WITH unl AS (
--     SELECT DISTINCT ON (catalog_id) catalog_id, value
--     FROM public.card_prices
--     WHERE source IN ('tcgplayer_unlimited_holo','tcgplayer_unlimited') AND value > 0
--     ORDER BY catalog_id, (source = 'tcgplayer_unlimited_holo') DESC, recorded_at DESC
--   )
--   SELECT base.catalog_id, c.name, c.set_name,
--          base.value       AS headline_now,
--          unl.value        AS unlimited_market,
--          c.current_value  AS current_value_now
--   FROM public.card_prices base
--   JOIN unl              ON unl.catalog_id = base.catalog_id
--   JOIN public.catalog c ON c.id          = base.catalog_id
--   WHERE base.source = 'tcgplayer'
--     AND base.value > unl.value
--     AND base.catalog_id ~ '^(base[1-5]|gym[12]|neo[1-4])-'
--   ORDER BY base.value - unl.value DESC;

-- ── APPLY ───────────────────────────────────────────────────────────────────
-- One statement: a data-modifying CTE re-points the headline 'tcgplayer' row to
-- the unlimited finish, then its RETURNING set drives the current_value reseat
-- for the same (tcgplayer-spine) rows. Runs in one transaction.
WITH unl AS (
  SELECT DISTINCT ON (catalog_id) catalog_id, value
  FROM public.card_prices
  WHERE source IN ('tcgplayer_unlimited_holo','tcgplayer_unlimited') AND value > 0
  ORDER BY catalog_id, (source = 'tcgplayer_unlimited_holo') DESC, recorded_at DESC
),
corrected AS (
  UPDATE public.card_prices base
  SET value = unl.value, recorded_at = now()
  FROM unl
  WHERE base.source       = 'tcgplayer'
    AND base.catalog_id   = unl.catalog_id
    AND base.value        > unl.value                          -- headline is the pricier 1st-Ed finish
    AND base.catalog_id   ~ '^(base[1-5]|gym[12]|neo[1-4])-'   -- genuine WotC dual-edition sets only
  RETURNING base.catalog_id, unl.value AS new_val
)
UPDATE public.catalog c
SET current_value          = corrected.new_val,
    market_price_updated_at = now()
FROM corrected
WHERE c.id = corrected.catalog_id
  AND c.market_price_source = 'tcgplayer';

-- Verify (the two audit cards):
--   SELECT c.id, c.name, c.current_value,
--          cp.value AS headline_tcgplayer
--   FROM public.catalog c
--   JOIN public.card_prices cp ON cp.catalog_id = c.id AND cp.source = 'tcgplayer'
--   WHERE c.id IN ('base3-5','base3-6');
--   -- Expect: Gengar #5 ~ $217 (was $725), Haunter #6 ~ $50 (was $185.89).
-- ============================================================
