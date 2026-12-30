// api/ebay-reconcile-cron.js
// Reverse sync (eBay -> PathBinder). Vercel cron. For each connected seller, snapshot
// their ACTIVE eBay listings and, for every listing PathBinder pushed to eBay, mirror
// eBay's remaining availability back onto the PathBinder offer: a card that sold on
// eBay (available qty dropped, or the listing ended) has its PathBinder listing
// quantity lowered / deactivated, so a PathBinder buyer can't grab the already-sold
// copy. This is the "other direction" of the closed loop.
//
// Snapshot-based => idempotent (re-running changes nothing once in sync). Converges
// with the forward webhook via the shared ebay_listing_links.quantity anchor: we set
// link.quantity BEFORE the listings write, so the forward webhook that write triggers
// sees "already in sync" and does not bounce the quantity back to eBay.
//
// v1 scope = the OFFER only (the oversell safeguard). Decrementing owned stock and
// writing a sales-ledger row for eBay sales are deferred: a snapshot can't tell a
// genuine sale from a manual eBay qty edit, so recording revenue/stock from it would
// corrupt the books. That needs GetOrders (a later phase).
//
// Protected by Vercel CRON_SECRET (Authorization: Bearer <CRON_SECRET>).
// Env: CRON_SECRET, SUPABASE_URL, SUPABASE_SERVICE_KEY, EBAY_*.

const { createClient } = require('@supabase/supabase-js');
const ebay = require('./_lib/ebay');

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const jobResponse = require('./_lib/job-health');
module.exports = async function handler(req, res) {
  const finish = jobResponse(sb,res,'ebay-reconcile');
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.CRON_SECRET && req.headers.authorization !== 'Bearer ' + process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  return reconcile(finish).catch(() => finish(500, { ok:false, error:'Reconciliation failed' }));
};

async function reconcile(finish) {
  if (!ebay.isConfigured()) return finish(200, { ok: true, skipped: 'ebay_not_configured' });

  const { data: conns, error: cErr } = await sb.from('ebay_connections')
    .select('user_id').eq('status', 'active').limit(500);
  if (cErr) return finish(200, { ok: false, error: cErr.message });

  let sellers = 0, checked = 0, changed = 0, deactivated = 0, errors = 0;

  for (const conn of (conns || [])) {
    const userId = conn.user_id;
    const tok = await ebay.getValidAccessToken(sb, userId);
    if (tok.error) { errors++; continue; }

    const snap = await ebay.getActiveListingQuantities(tok.token);
    if (!snap.ok) { errors++; continue; }
    sellers++;

    // Only PathBinder-PUSHED listings (listing_id present) are reverse-managed; a
    // pull-only link has no PathBinder listing to adjust.
    const { data: links, error: linksError } = await sb.from('ebay_listing_links')
      .select('id, listing_id, ebay_item_id, quantity')
      .eq('user_id', userId)
      .not('listing_id', 'is', null).not('ebay_item_id', 'is', null);

    if (linksError) { errors++; continue; }
    for (const link of (links || [])) {
      checked++;
      const present = Object.prototype.hasOwnProperty.call(snap.quantities, link.ebay_item_id);
      let target;
      if (present) {
        const avail = snap.quantities[link.ebay_item_id];
        if (avail == null) continue;              // couldn't parse qty — leave it
        target = Math.max(0, avail);
      } else {
        if (!snap.complete) continue;             // list may be paged/partial — don't infer "ended"
        target = 0;                               // absent from a complete ActiveList => ended / sold out
      }
      if (Number(link.quantity) === target) continue;   // already in sync

      // Anchor first, so the forward webhook the listings write triggers is a no-op.
      const anchor = await sb.from('ebay_listing_links')
        .update({ quantity: target, last_synced_at: new Date().toISOString() })
        .eq('id', link.id);

      if (anchor.error) errors++;
      const patch = (target <= 0) ? { status: 'inactive', quantity: 0 } : { quantity: target };
      const upd = await sb.from('listings').update(patch).eq('id', link.listing_id);
      if (upd.error) { errors++; continue; }
      changed++;
      if (target <= 0) deactivated++;
    }
  }

  return finish(200, { ok: true, sellers, checked, changed, deactivated, errors });
};
