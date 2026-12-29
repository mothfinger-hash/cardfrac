-- ============================================================
-- PathBinder — eBay PUSH (cross-listing) — schema addition
-- Run in: Supabase Dashboard -> SQL Editor -> New query. Idempotent.
--
-- Adds the PathBinder-listing -> eBay-item link so a listing PathBinder pushes to
-- eBay can be found again by:
--   * the forward delist webhook  (api/ebay-on-listing-change.js, on listings UPDATE)
--   * the reverse reconcile cron  (api/ebay-reconcile-cron.js)
-- Pull-created rows (api/ebay-sync-listings.js) leave listing_id NULL; push-created
-- rows (api/ebay-push-listing.js) set it.
--
-- Depends on migration_ebay_integration.sql (ebay_listing_links).
--
-- AFTER running this, register two Supabase Database Webhooks (Database -> Webhooks):
--   * table public.listings  event UPDATE  -> POST .../api/ebay-on-listing-change
--     header x-push-secret: <PUSH_SEND_SECRET>
--   (the reconcile cron is wired in vercel.json; no webhook needed for it)
-- ============================================================

ALTER TABLE public.ebay_listing_links
  ADD COLUMN IF NOT EXISTS listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ebay_links_listing
  ON public.ebay_listing_links(listing_id)
  WHERE listing_id IS NOT NULL;

-- Verify:
--   SELECT column_name FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'ebay_listing_links'
--      AND column_name = 'listing_id';
