// api/ebay-push-listing.js
// PathBinder -> eBay PUSH. Create an eBay fixed-price listing from one of the
// seller's own PathBinder marketplace listings, and record the link so the
// forward delist (listings UPDATE) and the reverse reconciler keep the two
// offers in step. POST, Supabase JWT.
//
//   Body:    { listingId }
//   Returns: { ok, itemId, ack, errors }           on create
//            { ok:true, already:true, itemId }      if already pushed
//            4xx/5xx with eBay's own errors[] on failure (tuning aid)
//
// Eligibility is effectively vendor+: only the seller's own ACTIVE, photo-bearing,
// catalog-linked (TCG single) listing can be pushed, and a push needs a live eBay
// connection (vendor+-gated at connect time). Env: SUPABASE_URL,
// SUPABASE_SERVICE_KEY, EBAY_* (+ optional EBAY_DEFAULT_POSTAL for item location).

const { createClient } = require('@supabase/supabase-js');
const ebay = require('./_lib/ebay');

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!ebay.isConfigured()) return res.status(503).json({ error: 'eBay not configured', code: 'NOT_CONFIGURED' });

  const jwt = (req.headers.authorization || '').replace('Bearer ', '');
  if (!jwt) return res.status(401).json({ error: 'Authentication required' });
  const { data: { user }, error: authErr } = await sb.auth.getUser(jwt);
  if (authErr || !user) return res.status(401).json({ error: 'Invalid session' });

  const body = (typeof req.body === 'string' ? _safeParse(req.body) : req.body) || {};
  const listingId = body.listingId || body.listing_id;
  if (!listingId) return res.status(400).json({ error: 'listingId required' });

  // 1. Load the listing; verify ownership + eligibility.
  const { data: listing, error: lErr } = await sb.from('listings')
    .select('id, seller_id, status, name, game_type, grade, value, shipping_price, quantity, photos, variant, api_card_id, card_number, product_type')
    .eq('id', listingId).maybeSingle();
  if (lErr || !listing) return res.status(404).json({ error: 'Listing not found' });
  if (listing.seller_id !== user.id) return res.status(403).json({ error: 'Not your listing' });
  if (listing.status !== 'active') return res.status(400).json({ error: 'Listing is not active', code: 'NOT_ACTIVE' });

  const photos = Array.isArray(listing.photos) ? listing.photos.filter(Boolean) : [];
  if (!photos.length) return res.status(400).json({ error: 'eBay requires at least one photo on the listing', code: 'NO_PHOTO' });
  if (!listing.api_card_id) return res.status(400).json({ error: 'Only catalog-linked TCG singles can be pushed to eBay in this version', code: 'NO_CATALOG_LINK' });

  // 2. Idempotency — already pushed for this listing?
  const { data: existing } = await sb.from('ebay_listing_links')
    .select('ebay_item_id').eq('user_id', user.id).eq('listing_id', listingId)
    .not('ebay_item_id', 'is', null).maybeSingle();
  if (existing && existing.ebay_item_id) {
    return res.status(200).json({ ok: true, already: true, itemId: existing.ebay_item_id });
  }

  // 3. Enrich from the catalog row (set, rarity, canonical name/number).
  let cat = null;
  try {
    const { data } = await sb.from('catalog')
      .select('name, set_name, rarity, card_number').eq('id', listing.api_card_id).maybeSingle();
    cat = data || null;
  } catch (_) {}

  const cardName = listing.name || (cat && cat.name) || 'Trading Card';
  const setName  = cat && cat.set_name ? cat.set_name : null;
  const number   = listing.card_number || (cat && cat.card_number) || null;
  const rarity   = cat && cat.rarity ? cat.rarity : null;
  const graded   = ebay.isGraded(listing.grade);

  const titleBits = [cardName];
  if (number) titleBits.push('#' + String(number).replace(/^#/, ''));
  if (setName) titleBits.push(setName);
  if (graded)  titleBits.push(String(listing.grade));
  const title = titleBits.join(' ').slice(0, 80);

  const tok = await ebay.getValidAccessToken(sb, user.id);
  if (tok.error) return res.status(400).json({ error: 'eBay not connected', code: tok.error });

  // 4. Build + create the eBay listing.
  const card = {
    title,
    description: [cardName, setName, number ? ('No. ' + number) : null, rarity,
                  graded ? ('Graded ' + listing.grade) : 'Ungraded']
      .filter(Boolean).join(' - ') + '. Listed via PathBinder.',
    game: listing.game_type,
    cardName, setName, cardNumber: number, rarity,
    grade: listing.grade,
    price: listing.value,
    quantity: listing.quantity || 1,
    sku: 'PB-' + listingId,
    pictureUrls: photos,
    shippingPrice: listing.shipping_price,
    postalCode: process.env.EBAY_DEFAULT_POSTAL || null,
  };
  const result = await ebay.addFixedPriceItem(tok.token, card);
  if (!result.ok) {
    console.error('[ebay-push] failed', result.ack, result.errors);
    return res.status(502).json({ error: 'eBay could not create the listing', ack: result.ack, errors: result.errors, raw: result.raw });
  }

  // 5. Resolve the seller's matching collection_item (so the POS delist path also
  //    covers this card), then record the link (service role).
  let collectionItemId = null;
  try {
    const { data: ci } = await sb.from('collection_items')
      .select('id').eq('user_id', user.id).eq('api_card_id', listing.api_card_id)
      .eq('variant', listing.variant || 'normal').limit(1).maybeSingle();
    collectionItemId = ci ? ci.id : null;
  } catch (_) {}

  const linkRow = {
    user_id:            user.id,
    listing_id:         listingId,
    collection_item_id: collectionItemId,
    api_card_id:        listing.api_card_id,
    variant:            listing.variant || 'normal',
    ebay_item_id:       result.itemId,
    ebay_sku:           card.sku,
    ebay_title:         title,
    quantity:           card.quantity,
    last_synced_at:     new Date().toISOString(),
  };
  const ins = await sb.from('ebay_listing_links').upsert(linkRow, { onConflict: 'user_id,ebay_item_id' });
  if (ins.error) console.warn('[ebay-push] link upsert error:', ins.error.message);

  return res.status(200).json({ ok: true, itemId: result.itemId, ack: result.ack, errors: result.errors });
};

function _safeParse(s) { try { return JSON.parse(s); } catch (_) { return null; } }
