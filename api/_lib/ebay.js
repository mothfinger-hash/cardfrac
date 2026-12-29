// api/_lib/ebay.js
// Shared eBay OAuth + config for the PathBinder <-> eBay integration.
//
// Env (Vercel):
//   EBAY_APP_ID   — App ID (OAuth client_id)
//   EBAY_CERT_ID  — Cert ID (OAuth client_secret)
//   EBAY_RU_NAME  — the RuName (redirect URL *name*, NOT the literal URL — eBay
//                   passes this as redirect_uri and maps it to the accepted URL
//                   you configured in the developer portal → /api/ebay-callback)
//   EBAY_ENV      — 'sandbox' (default here for testing) or 'production'
//
// Sandbox and production have SEPARATE keysets + RuNames, so flip EBAY_ENV and
// the three values together when moving to production.

const ENV        = (process.env.EBAY_ENV || 'sandbox').toLowerCase();
const IS_SANDBOX = ENV !== 'production';

const HOSTS = IS_SANDBOX
  ? { auth: 'https://auth.sandbox.ebay.com', api: 'https://api.sandbox.ebay.com' }
  : { auth: 'https://auth.ebay.com',          api: 'https://api.ebay.com' };

// Scopes for reading + managing a seller's listings and reading their orders.
const SCOPES = [
  'https://api.ebay.com/oauth/api_scope',
  'https://api.ebay.com/oauth/api_scope/sell.inventory',
  'https://api.ebay.com/oauth/api_scope/sell.fulfillment',
  'https://api.ebay.com/oauth/api_scope/sell.account',
].join(' ');

function config() {
  return {
    appId:  process.env.EBAY_APP_ID,
    certId: process.env.EBAY_CERT_ID,
    ruName: process.env.EBAY_RU_NAME,
    env: ENV, isSandbox: IS_SANDBOX,
  };
}

function isConfigured() {
  const c = config();
  return !!(c.appId && c.certId && c.ruName);
}

// The consent URL the seller is sent to. eBay uses the RuName as redirect_uri.
function authorizeUrl(state) {
  const c = config();
  const params = new URLSearchParams({
    client_id: c.appId,
    redirect_uri: c.ruName,
    response_type: 'code',
    scope: SCOPES,
    state: state,
  });
  return HOSTS.auth + '/oauth2/authorize?' + params.toString();
}

function _basicAuth() {
  const c = config();
  return 'Basic ' + Buffer.from(c.appId + ':' + c.certId).toString('base64');
}

async function _tokenRequest(bodyParams) {
  const r = await fetch(HOSTS.api + '/identity/v1/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: _basicAuth() },
    body: new URLSearchParams(bodyParams).toString(),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

// One-time: trade the authorization code for the refresh + access tokens.
async function exchangeCodeForToken(code) {
  const c = config();
  return _tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: c.ruName });
}

// Mint a fresh access token from the long-lived refresh token (used by the
// sync worker; access tokens live ~2h, refresh ~18 months).
async function refreshUserToken(refreshToken) {
  return _tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken, scope: SCOPES });
}

// Return a valid access token for a connected user, refreshing (and caching the
// new access token on the row) if the cached one is missing or within 2 min of
// expiry. `sb` is a service-role Supabase client. Returns { token } or { error }.
async function getValidAccessToken(sb, userId) {
  const { data: conn, error } = await sb.from('ebay_connections')
    .select('refresh_token, access_token, token_expires_at').eq('user_id', userId).maybeSingle();
  if (error || !conn) return { error: 'not_connected' };

  const now = Date.now();
  if (conn.access_token && conn.token_expires_at
      && new Date(conn.token_expires_at).getTime() - now > 120000) {
    return { token: conn.access_token };
  }
  const r = await refreshUserToken(conn.refresh_token);
  if (!r.ok || !r.data || !r.data.access_token) {
    await sb.from('ebay_connections')
      .update({ status: 'error', last_error: 'refresh_failed', updated_at: new Date().toISOString() })
      .eq('user_id', userId);
    return { error: 'refresh_failed', detail: r.data };
  }
  const accessExp = new Date(now + (Number(r.data.expires_in || 7200) * 1000)).toISOString();
  await sb.from('ebay_connections').update({
    access_token: r.data.access_token,
    token_expires_at: accessExp,
    status: 'active', last_error: null,
    updated_at: new Date().toISOString(),
  }).eq('user_id', userId);
  return { token: r.data.access_token };
}

// Low-level Trading API (XML) call. eBay accepts the OAuth user token via the
// X-EBAY-API-IAF-TOKEN header, so both REST and Trading run off one consent.
async function tradingCall(accessToken, callName, innerXml) {
  const body = '<?xml version="1.0" encoding="utf-8"?>'
    + '<' + callName + 'Request xmlns="urn:ebay:apis:eBLBaseComponents">'
    + (innerXml || '')
    + '</' + callName + 'Request>';
  const r = await fetch(HOSTS.api + '/ws/api.dll', {
    method: 'POST',
    headers: {
      'X-EBAY-API-CALL-NAME': callName,
      'X-EBAY-API-SITEID': '0',                    // 0 = eBay US
      'X-EBAY-API-COMPATIBILITY-LEVEL': '1193',
      'X-EBAY-API-IAF-TOKEN': accessToken,
      'Content-Type': 'text/xml',
    },
    body,
  });
  const text = await r.text();
  return { ok: r.ok, status: r.status, text };
}

// End a fixed-price listing outright (Trading EndFixedPriceItem). eBay's
// ReviseInventoryStatus rejects a Quantity of 0 with "Quantity is not valid", so a
// sold-out / removed listing must be ENDED, not revised to zero.
async function endListing(accessToken, itemId, reason) {
  const inner = '<ErrorLanguage>en_US</ErrorLanguage><WarningLevel>High</WarningLevel>'
    + '<ItemID>' + itemId + '</ItemID>'
    + '<EndingReason>' + (reason || 'NotAvailable') + '</EndingReason>';
  return tradingCall(accessToken, 'EndFixedPriceItem', inner);
}

// Set a listing's absolute available quantity (Trading ReviseInventoryStatus).
// A target of 0 means "end the listing", but eBay rejects ReviseInventoryStatus with
// Quantity 0 ("Quantity is not valid"), so that case is routed to EndFixedPriceItem.
// Keyed on ItemID.
async function reviseListingQuantity(accessToken, itemId, newQty) {
  const q = Math.max(0, parseInt(newQty, 10) || 0);
  if (q === 0) return endListing(accessToken, itemId, 'NotAvailable');
  const inner = '<ErrorLanguage>en_US</ErrorLanguage><WarningLevel>High</WarningLevel>'
    + '<InventoryStatus>'
    +   '<ItemID>' + itemId + '</ItemID>'
    +   '<Quantity>' + q + '</Quantity>'
    + '</InventoryStatus>';
  return tradingCall(accessToken, 'ReviseInventoryStatus', inner);
}

// ---------------------------------------------------------------------------
// PathBinder -> eBay push (listing creation) + reverse-sync reconciliation.
// ---------------------------------------------------------------------------

function _xmlEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Pull human-readable error messages out of a Trading API XML response.
function collectTradingErrors(xml) {
  const out = [];
  const re = /<Errors>([\s\S]*?)<\/Errors>/g;
  let m;
  while ((m = re.exec(xml || '')) !== null) {
    const shortMsg = (m[1].match(/<ShortMessage>([^<]*)<\/ShortMessage>/) || [])[1];
    const longMsg  = (m[1].match(/<LongMessage>([^<]*)<\/LongMessage>/) || [])[1];
    const sev      = (m[1].match(/<SeverityCode>([^<]*)<\/SeverityCode>/) || [])[1];
    if (shortMsg || longMsg) out.push((sev ? sev + ': ' : '') + (longMsg || shortMsg));
  }
  return out;
}

// eBay leaf category for a PathBinder game_type. 183454 = "CCG Individual Cards",
// a valid catch-all for TCG singles (proven by the sandbox test listing). Per-game
// leaves are refined during the production tuning loop via GetCategorySpecifics.
const EBAY_CATEGORY_BY_GAME = { default: '183454' };
function ebayCategoryForGame(game) {
  const k = String(game || '').toLowerCase();
  return EBAY_CATEGORY_BY_GAME[k] || EBAY_CATEGORY_BY_GAME.default;
}

// Does this grade denote a PROFESSIONAL grade (PSA/BGS/CGC...) vs a raw condition?
// Professional grades always carry a numeric score ("PSA 10", "BGS 9.5", "10"); raw
// condition codes (NM, LP, MP, HP, DMG, ...) do not. Treating a raw condition as graded
// makes eBay's card category demand Professional Grader / Grade specifics it can't satisfy
// ("NM" is not a valid grader or grade) and rejects the listing with a "required field" error.
function isGraded(grade) {
  const g = String(grade || '').trim().toLowerCase();
  if (!g || g === 'raw' || g === 'ungraded' || g === 'none' || g === 'n/a') return false;
  return /\d/.test(g);
}
// eBay ConditionID: graded -> 2750 ("Graded"), raw -> 4000 ("Ungraded").
function ebayConditionId(grade) {
  return isGraded(grade) ? '2750' : '4000';
}

// eBay Condition Descriptor value IDs (Trading API: numeric IDs passed as strings).
// Trading-card categories require a <ConditionDescriptors> container: ungraded cards need
// Card Condition (name 40001); graded cards need Grader (27501) + Grade (27502).
// Card Condition values below are the set VALID for category 183454 (CCG Individual Cards) —
// eBay rejects the 400011/400012/400013 values used by the sports/non-sport card categories.
function ebayCardConditionValue(grade) {
  const g = String(grade || '').trim().toLowerCase();
  if (g === 'lp' || g === 'ex' || g === 'excellent' || g.indexOf('light') === 0) return '400015'; // Lightly Played (Excellent)
  if (g === 'mp' || g === 'vg' || g === 'good' || g.indexOf('moder') === 0)      return '400016'; // Moderately Played (Very Good)
  if (g === 'hp' || g === 'dmg' || g === 'damaged' || g === 'poor' || g === 'played'
      || g.indexOf('heav') === 0)                                                return '400017'; // Heavily Played (Poor) — 183454 has no "Damaged"
  return '400010';                                                                                 // Near Mint or Better (NM/M/Mint + safe default)
}
// eBay "Professional Grader" (27501) value IDs for 183454.
function ebayGraderValue(grade) {
  const g = String(grade || '').toUpperCase();
  if (g.indexOf('PSA') >= 0) return '275010';
  if (g.indexOf('BCCG') >= 0) return '275011';
  if (g.indexOf('BVG') >= 0) return '275012';
  if (g.indexOf('BGS') >= 0 || g.indexOf('BECKETT') >= 0) return '275013';
  if (g.indexOf('CGC') >= 0) return '275015';
  if (g.indexOf('SGC') >= 0) return '275016';
  if (g.indexOf('CGA') >= 0) return '2750120';
  if (g.indexOf('TAG') >= 0) return '2750115';
  if (g.indexOf('ACE') >= 0) return '2750119';
  return '2750123'; // Other
}
// eBay "Grade" (27502) value IDs for 183454 — parse the numeric score out of e.g. "PSA 10".
function ebayGradeValue(grade) {
  const m = String(grade || '').match(/(\d+(?:\.\d+)?)/);
  const MAP = {
    '10':'275020','9.5':'275021','9':'275022','8.5':'275023','8':'275024',
    '7.5':'275025','7':'275026','6.5':'275027','6':'275028','5.5':'275029',
    '5':'2750210','4.5':'2750211','4':'2750212','3.5':'2750213','3':'2750214',
    '2.5':'2750215','2':'2750216','1.5':'2750217','1':'2750218',
  };
  if (m && MAP[m[1]]) return MAP[m[1]];
  if (/auth/i.test(String(grade || ''))) return '2750219'; // Authentic
  return null;
}

// Build the AddFixedPriceItem inner XML (ErrorLanguage + WarningLevel + Item)
// from a normalized card. tradingCall() adds the request wrapper.
//   card = { title, description, game, cardName, setName, cardNumber, rarity,
//            grade, price, quantity, sku, pictureUrls[], shippingPrice,
//            location, postalCode }
function buildAddFixedPriceItemXml(card) {
  const c = card || {};
  const title  = _xmlEscape(String(c.title || c.cardName || 'Trading Card').slice(0, 80));
  const price  = Number(c.price);
  const qty    = Math.max(1, parseInt(c.quantity, 10) || 1);
  const graded = isGraded(c.grade);

  const pics = (Array.isArray(c.pictureUrls) ? c.pictureUrls : [])
    .filter(function (u) { return u && /^https:\/\//i.test(u); })
    .slice(0, 24);
  const picXml = pics.length
    ? '<PictureDetails>' + pics.map(function (u) { return '<PictureURL>' + _xmlEscape(u) + '</PictureURL>'; }).join('') + '</PictureDetails>'
    : '';

  const specifics = [];
  function spec(name, value) {
    if (value == null || value === '') return;
    specifics.push('<NameValueList><Name>' + _xmlEscape(name) + '</Name><Value>' + _xmlEscape(value) + '</Value></NameValueList>');
  }
  spec('Game', c.game);
  spec('Card Name', c.cardName);
  spec('Set', c.setName);
  spec('Card Number', c.cardNumber);
  spec('Rarity', c.rarity);
  const specXml = specifics.length ? '<ItemSpecifics>' + specifics.join('') + '</ItemSpecifics>' : '';

  // eBay Condition Descriptors (required for trading-card categories; numeric name/value
  // IDs, NOT item specifics). Graded -> Grader (27501) + Grade (27502); ungraded -> Card
  // Condition (40001). Omitting these fails with "<field> is a required field".
  const condDesc = [];
  function cdesc(name, value) {
    if (!value) return;
    condDesc.push('<ConditionDescriptor><Name>' + name + '</Name><Value>' + value + '</Value></ConditionDescriptor>');
  }
  if (graded) {
    cdesc('27501', ebayGraderValue(c.grade));
    cdesc('27502', ebayGradeValue(c.grade));
  } else {
    cdesc('40001', ebayCardConditionValue(c.grade));
  }
  const condDescXml = condDesc.length ? '<ConditionDescriptors>' + condDesc.join('') + '</ConditionDescriptors>' : '';

  const shipCost = Number(c.shippingPrice);
  const shipXml = '<ShippingDetails>'
    + '<ShippingType>Flat</ShippingType>'
    + '<ShippingServiceOptions>'
    +   '<ShippingServicePriority>1</ShippingServicePriority>'
    +   '<ShippingService>USPSFirstClass</ShippingService>'
    +   '<ShippingServiceCost>' + (Number.isFinite(shipCost) ? shipCost.toFixed(2) : '0.00') + '</ShippingServiceCost>'
    + '</ShippingServiceOptions>'
    + '</ShippingDetails>';

  // eBay requires an item location (PostalCode or Location). Prefer the seller's postal
  // code (EBAY_DEFAULT_POSTAL) for accurate shipping estimates; otherwise always fall back
  // to a textual Location so AddFixedPriceItem never fails with "Item.location was not filled in".
  const locParts = [];
  if (c.postalCode) locParts.push('<PostalCode>' + _xmlEscape(c.postalCode) + '</PostalCode>');
  if (c.location)   locParts.push('<Location>' + _xmlEscape(c.location) + '</Location>');
  if (!locParts.length) locParts.push('<Location>United States</Location>');
  const locXml = locParts.join('');

  const desc = _xmlEscape(c.description || (c.cardName ? (c.cardName + (c.setName ? ' - ' + c.setName : '')) : String(c.title || 'Trading card')));

  return ''
    + '<ErrorLanguage>en_US</ErrorLanguage>'
    + '<WarningLevel>High</WarningLevel>'
    + '<Item>'
    +   '<Title>' + title + '</Title>'
    +   '<Description>' + desc + '</Description>'
    +   '<PrimaryCategory><CategoryID>' + _xmlEscape(ebayCategoryForGame(c.game)) + '</CategoryID></PrimaryCategory>'
    +   '<StartPrice>' + (Number.isFinite(price) ? price.toFixed(2) : '0.00') + '</StartPrice>'
    +   '<ConditionID>' + ebayConditionId(c.grade) + '</ConditionID>'
    +   condDescXml
    +   '<Country>US</Country>'
    +   '<Currency>USD</Currency>'
    +   '<DispatchTimeMax>3</DispatchTimeMax>'
    +   '<ListingDuration>GTC</ListingDuration>'
    +   '<ListingType>FixedPriceItem</ListingType>'
    +   '<Quantity>' + qty + '</Quantity>'
    +   (c.sku ? '<SKU>' + _xmlEscape(c.sku) + '</SKU>' : '')
    +   locXml
    +   picXml
    +   specXml
    +   '<ReturnPolicy>'
    +     '<ReturnsAcceptedOption>ReturnsAccepted</ReturnsAcceptedOption>'
    +     '<RefundOption>MoneyBack</RefundOption>'
    +     '<ReturnsWithinOption>Days_30</ReturnsWithinOption>'
    +     '<ShippingCostPaidByOption>Buyer</ShippingCostPaidByOption>'
    +   '</ReturnPolicy>'
    +   shipXml
    + '</Item>';
}

// Create one fixed-price listing. Returns { ok, ack, itemId, errors, raw }.
async function addFixedPriceItem(accessToken, card) {
  const inner  = buildAddFixedPriceItemXml(card);
  const call   = await tradingCall(accessToken, 'AddFixedPriceItem', inner);
  const ack    = (call.text.match(/<Ack>([^<]*)<\/Ack>/) || [])[1] || 'Unknown';
  const itemId = (call.text.match(/<ItemID>([^<]*)<\/ItemID>/) || [])[1] || null;
  const errors = collectTradingErrors(call.text);
  return {
    ok: call.ok && ack !== 'Failure' && !!itemId,
    ack, itemId, errors, raw: (call.text || '').slice(0, 2000),
  };
}

// Snapshot the seller's ACTIVE eBay listings as { itemId: availableQty }, for the
// reverse-sync reconciler. Idempotent by construction (a snapshot, not a delta).
// `complete` is false only if paging exceeded the cap OR a page errored — the
// caller must then NOT infer "ended" (sold out) from an item's absence.
async function getActiveListingQuantities(accessToken) {
  const out = {};
  const MAX_PAGES = 10;
  let page = 1, complete = false;
  while (page <= MAX_PAGES) {
    const inner = '<ActiveList><Include>true</Include>'
      + '<Pagination><EntriesPerPage>200</EntriesPerPage><PageNumber>' + page + '</PageNumber></Pagination>'
      + '</ActiveList>';
    const call = await tradingCall(accessToken, 'GetMyeBaySelling', inner);
    const ack  = (call.text.match(/<Ack>([^<]*)<\/Ack>/) || [])[1] || 'Unknown';
    if (!call.ok || ack === 'Failure') {
      return { ok: false, ack, error: (call.text.match(/<ShortMessage>([^<]*)<\/ShortMessage>/) || [])[1] || 'error', quantities: out, complete: false };
    }
    const active = call.text.match(/<ActiveList>[\s\S]*?<\/ActiveList>/);
    const scope  = active ? active[0] : call.text;
    const re = /<Item>([\s\S]*?)<\/Item>/g;
    let m, found = 0;
    while ((m = re.exec(scope)) !== null) {
      const b = m[1];
      const idm = b.match(/<ItemID>([^<]*)<\/ItemID>/);
      if (!idm) continue;
      const qa = b.match(/<QuantityAvailable>([^<]*)<\/QuantityAvailable>/);
      const q  = b.match(/<Quantity>([^<]*)<\/Quantity>/);
      const qty = qa ? parseInt(qa[1], 10) : (q ? parseInt(q[1], 10) : null);
      out[idm[1]] = Number.isFinite(qty) ? qty : null;
      found++;
    }
    const tp = call.text.match(/<TotalNumberOfPages>([^<]*)<\/TotalNumberOfPages>/);
    const totalPages = tp ? parseInt(tp[1], 10) : 1;
    if (found === 0 || page >= totalPages) { complete = true; break; }
    page++;
  }
  return { ok: true, quantities: out, complete };
}

module.exports = {
  HOSTS, SCOPES, config, isConfigured, authorizeUrl,
  exchangeCodeForToken, refreshUserToken, getValidAccessToken, tradingCall,
  reviseListingQuantity, endListing,
  // push + reconcile
  collectTradingErrors, ebayCategoryForGame, ebayConditionId, isGraded,
  ebayCardConditionValue, ebayGraderValue, ebayGradeValue,
  buildAddFixedPriceItemXml, addFixedPriceItem, getActiveListingQuantities,
};
