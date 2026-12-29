// api/ebay-on-listing-change.js
// Forward sync (PathBinder -> eBay) for MARKETPLACE sales + manual edits. Wired as
// a Supabase Database Webhook on public.listings UPDATE (header x-push-secret,
// reusing the db-hook secret). When a cross-listed PathBinder listing's offered
// quantity changes (a sale drops it; a deactivation flips status), mirror the new
// quantity onto the eBay listing so the two offers stay in step — eBay ends the
// listing when quantity hits 0.
//
// Convergence guard: ebay_listing_links.quantity is the shared anchor. We act only
// when the target (listings.quantity, or 0 when not active) differs from it, so a
// change the REVERSE reconciler just wrote (it sets link.quantity first) is a no-op
// here and the two directions converge instead of ping-ponging.
//
// Always returns 200 (best-effort; the reverse reconciler is the backstop).
// Env: PUSH_SEND_SECRET, SUPABASE_URL, SUPABASE_SERVICE_KEY, EBAY_*.

const { createClient } = require('@supabase/supabase-js');
const ebay = require('./_lib/ebay');

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.PUSH_SEND_SECRET || req.headers['x-push-secret'] !== process.env.PUSH_SEND_SECRET) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (!ebay.isConfigured()) return res.status(200).json({ ok: true, skipped: 'ebay_not_configured' });

  const evt = (typeof req.body === 'string' ? _safeParse(req.body) : req.body) || {};
  const { table, type, record } = evt;
  if (table !== 'listings' || type !== 'UPDATE' || !record || !record.id) {
    return res.status(200).json({ ok: true, skipped: 'not a listings update' });
  }

  try {
    // Only act on listings that are cross-listed to eBay.
    const { data: link } = await sb.from('ebay_listing_links')
      .select('ebay_item_id, quantity')
      .eq('listing_id', record.id).not('ebay_item_id', 'is', null)
      .limit(1).maybeSingle();
    if (!link || !link.ebay_item_id) return res.status(200).json({ ok: true, skipped: 'listing not cross-listed' });

    // Target eBay quantity: 0 if the PathBinder listing is no longer active, else
    // the PathBinder offered quantity.
    const target = (record.status && record.status !== 'active')
      ? 0
      : Math.max(0, parseInt(record.quantity, 10) || 0);

    if (Number(link.quantity) === target) {
      return res.status(200).json({ ok: true, skipped: 'already in sync', target });
    }

    const tok = await ebay.getValidAccessToken(sb, record.seller_id);
    if (tok.error) { console.warn('[ebay-on-listing-change] token', tok.error); return res.status(200).json({ ok: true, skipped: 'token_' + tok.error }); }

    const call = await ebay.reviseListingQuantity(tok.token, link.ebay_item_id, target);
    const ack = (call.text.match(/<Ack>([^<]*)<\/Ack>/) || [])[1] || 'Unknown';
    if (ack === 'Failure') {
      const msg = (call.text.match(/<ShortMessage>([^<]*)<\/ShortMessage>/) || [])[1] || 'unknown';
      console.error('[ebay-on-listing-change] revise failed:', link.ebay_item_id, msg);
      return res.status(200).json({ ok: false, ack, error: msg });   // 200 -> no retry storm; reconciler backstops
    }

    await sb.from('ebay_listing_links')
      .update({ quantity: target, last_synced_at: new Date().toISOString() })
      .eq('listing_id', record.id).eq('ebay_item_id', link.ebay_item_id);

    return res.status(200).json({ ok: true, itemId: link.ebay_item_id, target });
  } catch (e) {
    console.error('[ebay-on-listing-change] exception:', e && e.message);
    return res.status(200).json({ ok: false, error: String((e && e.message) || e) });
  }
};

function _safeParse(s) { try { return JSON.parse(s); } catch (_) { return null; } }
