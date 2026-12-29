// api/cards.js — programmatic, server-rendered single-card price pages (SEO/GEO).
//
// The P2 layer under the set pages (api/sets.js). One page per high-value single
// so "<card> price / value" queries have a real crawlable landing page the SPA
// can't expose. Served at /cards/:game/:set/:card (vercel rewrite).
//
// PILOT SCOPE (verified; no migration): singles with current_value > $50 whose
// set already has a set page — i.e. game_type in GAME_MAP, catalog id on the
// game's spine prefix (en-/mtg-/op-/...), and a URL-safe set_code. That keeps
// every card page reachable from its set page (homepage -> sets -> game -> set ->
// card), so none are crawl orphans. ~3.3k cards across 6 games. Japanese/promo
// spines (jp-/cn-/ex-) are a later wave once their set pages exist.
//
// Resolution: the slug is slugify(number + '-' + name); the resolver MATCHES it
// against the set's regenerated slugs (never parses it), so odd numbers like
// '106/160' or 'OP05-119' and (number,name) reprints all round-trip. Reuses
// api/sets.js fetchSetDetail so card, value-rank, siblings and listings come
// from one already-tested query path.

const sets = require('./sets.js');
const {
  GAME_MAP, GAME_ORDER, slugify, fetchSetDetail,
  esc, fmtUSD, layout, breadcrumbLd, sbGet, ORIGIN,
} = sets._internal;

// Shared slug rule — MUST match the /cards link rule inlined in sets.js renderSetDetail.
const cardSlug = (c) => slugify((c.card_number || '') + '-' + (c.name || ''));

// ---- data ---------------------------------------------------------------------
async function fetchCardDetail(gameKey, setSlug, cardParam) {
  const want = slugify(cardParam);
  if (!GAME_MAP[gameKey] || !want) return null;
  const d = await fetchSetDetail(gameKey, setSlug);
  if (!d) return null;
  let idx = -1;
  for (let i = 0; i < d.cards.length; i++) {
    if (cardSlug(d.cards[i]) === want) { idx = i; break; }
  }
  if (idx < 0) return null;
  const card = d.cards[idx];
  // d.cards is value-desc and every un-fetched card is cheaper, so idx+1 is the
  // card's true value rank across the whole set.
  const rank = idx + 1;
  const cardListings = (d.listings || []).filter((l) =>
    String(l.api_card_id || '').toLowerCase() === String(card.id || '').toLowerCase());
  const sibs = d.cards.filter((c, i) => i !== idx && Number(c.current_value) > 50).slice(0, 12);
  return { d, card, rank, cardListings, sibs };
}

// Every >$50 linkable card for a game, as {setSlug, cardSlug} — drives the sitemap.
// Same filters as the pilot scope; paged because a game can exceed the row cap.
async function fetchHighValueCards(gameKey) {
  const g = GAME_MAP[gameKey];
  if (!g) return [];
  const out = [];
  const seen = new Set();
  const pageSize = 1000;
  for (let offset = 0; offset < 50000; offset += pageSize) {
    const q = 'catalog?game_type=eq.' + encodeURIComponent(g.gt) +
      '&current_value=gt.50&product_type=in.(single,tcg_single)' +
      '&id=ilike.' + encodeURIComponent(g.prefix + '*') +
      '&select=set_code,card_number,name&order=set_code.asc&limit=' + pageSize + '&offset=' + offset;
    const { rows } = await sbGet(q);
    if (!rows.length) break;
    for (const r of rows) {
      if (!r.set_code || !/^[a-z0-9-]+$/i.test(r.set_code)) continue;
      const setSlug = slugify(r.set_code);
      const cSlug = slugify((r.card_number || '') + '-' + (r.name || ''));
      if (!setSlug || !cSlug) continue;
      const key = setSlug + '/' + cSlug;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ setSlug, cardSlug: cSlug });
    }
    if (rows.length < pageSize) break;
  }
  return out;
}

// ---- renderer -----------------------------------------------------------------
function renderCardDetail({ d, card, rank, cardListings, sibs }) {
  const g = d.g;
  const base = '/cards/' + d.gameKey + '/' + d.slug + '/' + cardSlug(card);
  const canonical = ORIGIN + base;
  const price = fmtUSD(card.current_value);
  const img = card.image_url || null;
  const num = card.card_number ? '#' + card.card_number : '';
  const rarity = card.rarity || null;
  const setLink = '/sets/' + d.gameKey + '/' + esc(d.slug);

  const kv = [
    ['Set', `<a href="${setLink}">${esc(d.setName)}</a>`],
    card.card_number ? ['Card number', esc(card.card_number)] : null,
    rarity ? ['Rarity', esc(rarity)] : null,
    ['Game', esc(g.label)],
    rank ? ['Value rank in set', '#' + rank + ' of ' + d.total] : null,
    card.has_reverse_holo ? ['Variants', 'Normal + Reverse Holo'] : null,
    d.release ? ['Set released', esc(d.release)] : null,
  ].filter(Boolean)
    .map(([k, v]) => `<div class="row"><span class="k">${k}</span><span>${v}</span></div>`).join('');

  const imgHtml = img
    ? `<img alt="${esc(card.name)} ${esc(num)}" src="${esc(img)}">`
    : `<span class="ph"></span>`;

  let listingsBlock;
  if (cardListings.length) {
    const rowsL = cardListings.slice(0, 8).map((l) => {
      const pr = fmtUSD(l.value) || '';
      const ship = Number(l.shipping_price) > 0 ? ` + ${fmtUSD(l.shipping_price)} ship` : ' \u00b7 free ship';
      const vlabel = l.variant && l.variant !== 'normal' ? ' (' + esc(String(l.variant).replace(/_/g, ' ')) + ')' : '';
      return `<div class="listrow"><span><span style="color:var(--muted)">${esc(l.seller_name || 'Seller')}</span>${vlabel}</span><span><b style="color:var(--accent)">${pr}</b><span style="color:var(--muted)">${ship}</span></span></div>`;
    }).join('');
    listingsBlock = `<h2>For sale on PathBinder</h2>${rowsL}
    <p class="note"><a href="/">Open the marketplace</a> for photos, condition and checkout &mdash; 6&ndash;8% seller fees, no custodial holds.</p>`;
  } else {
    listingsBlock = `<h2>For sale on PathBinder</h2>
    <p class="sub">No ${esc(card.name)} listings right now. <a href="/">List yours</a> or set a price alert in the app.</p>`;
  }

  const sibGrid = sibs.map((c) => {
    const pr = fmtUSD(c.current_value);
    const im = c.image_url ? `<img class="ph" loading="lazy" alt="${esc(c.name)}" src="${esc(c.image_url)}">` : `<span class="ph"></span>`;
    const href = '/cards/' + d.gameKey + '/' + d.slug + '/' + cardSlug(c);
    return `<a class="cc" href="${href}">${im}<div class="m"><div class="nm">${esc(c.name)}</div><div class="pr${pr ? '' : ' na'}">${pr || ''}</div></div></a>`;
  }).join('');

  const descSentence = `${card.name}${num ? ' ' + num : ''} is ${rarity ? 'a ' + rarity + ' card' : 'a card'} from ${d.setName} (${g.label})` +
    `${d.release ? ', released ' + d.release : ''}. ` +
    (price
      ? `Its current market value is about ${price}` + (rank ? `, the #${rank} most valuable card of ${d.total} tracked in the set.` : '.')
      : 'Track its market value and variants on PathBinder.');

  const body = `
  <nav class="crumbs"><a href="/">Home</a> / <a href="/sets">Sets</a> / <a href="/sets/${d.gameKey}">${esc(g.label)}</a> / <a href="${setLink}">${esc(d.setName)}</a> / ${esc(card.name)}</nav>
  <h1>${esc(card.name)}${num ? ' ' + esc(num) : ''} &mdash; Price &amp; Value</h1>
  <div class="hero">
    <div class="img">${imgHtml}</div>
    <div class="info">
      <div class="pricebig">${price || 'No price yet'}</div>
      <div class="pricesub">${price ? 'Indicative market value' + (card.market_price_source ? ' \u00b7 ' + esc(card.market_price_source) : '') + ', updated regularly' : 'We don\u2019t have a market value for this card yet'}</div>
      <div class="kv">${kv}</div>
      <a class="cta" href="/">Add ${esc(card.name)} to your collection</a>
    </div>
  </div>
  <p class="sub">${esc(descSentence)}</p>
  ${listingsBlock}
  ${sibGrid ? `<h2>Other valuable cards in ${esc(d.setName)}</h2><div class="grid">${sibGrid}</div>` : ''}
  <p class="note"><a href="${setLink}">See all ${d.total} cards in ${esc(d.setName)} &rarr;</a></p>`;

  const lows = cardListings.map((l) => Number(l.value) || 0).filter((n) => n > 0);
  const productLd = {
    '@context': 'https://schema.org', '@type': 'Product',
    name: card.name + (card.card_number ? ' ' + card.card_number : '') + ' (' + d.setName + ')',
    category: g.label + ' Trading Card', url: canonical,
  };
  if (img) productLd.image = img;
  if (lows.length) {
    productLd.offers = {
      '@type': 'AggregateOffer', priceCurrency: 'USD',
      lowPrice: Math.min.apply(null, lows), offerCount: cardListings.length,
      availability: 'https://schema.org/InStock', url: canonical,
    };
  }
  const jsonLd = [
    breadcrumbLd([
      { name: 'Home', path: '/' }, { name: 'Sets', path: '/sets' },
      { name: g.label, path: '/sets/' + d.gameKey }, { name: d.setName, path: '/sets/' + d.gameKey + '/' + d.slug },
      { name: card.name, path: base },
    ]),
    productLd,
  ];

  const desc = `${card.name}${num ? ' ' + num : ''} ${d.setName} (${g.label}) price and value` +
    (price ? `: current market value about ${price}.` : '.') + ' See variants, value rank and live listings on PathBinder.';
  return layout({
    title: `${card.name}${num ? ' ' + num : ''} Price & Value \u2014 ${d.setName} (${g.label}) | PathBinder`,
    desc, canonical, ogImage: img, jsonLd, body,
  });
}

function notFound(res) {
  const body = `<nav class="crumbs"><a href="/">Home</a> / <a href="/sets">Sets</a></nav>
  <h1>Card not found</h1>
  <p class="sub">We couldn't find that card. Browse set lists and card prices:</p>
  <div class="gamegrid">${GAME_ORDER.map((k) => `<a class="gc" href="/sets/${k}"><div class="t">${esc(GAME_MAP[k].label)}</div></a>`).join('')}</div>`;
  const html = layout({ title: 'Card not found | PathBinder', desc: 'Browse TCG card prices on PathBinder.', canonical: ORIGIN + '/sets', body });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.status(404).send(html);
}

// ---- handler ------------------------------------------------------------------
module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, ORIGIN);
    const game = (url.searchParams.get('game') || '').toLowerCase().trim();
    const set = (url.searchParams.get('set') || '').toLowerCase().trim();
    const card = (url.searchParams.get('card') || '').toLowerCase().trim();
    if (!GAME_MAP[game] || !set || !card) return notFound(res);
    const x = await fetchCardDetail(game, set, card);
    if (!x) return notFound(res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).send(renderCardDetail(x));
  } catch (e) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex');
    return res.status(200).send(layout({
      title: 'Card | PathBinder', desc: 'TCG card prices on PathBinder.',
      canonical: ORIGIN + '/sets', body: '<h1>Card</h1><p class="sub">Something went wrong. <a href="/sets">Browse sets</a>.</p>',
    }));
  }
};

// exported for the sitemap + the local test harness (not used directly by Vercel)
module.exports._internal = { fetchCardDetail, fetchHighValueCards, renderCardDetail, cardSlug, GAME_ORDER, GAME_MAP };
