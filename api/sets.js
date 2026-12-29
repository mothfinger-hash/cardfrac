// api/sets.js — programmatic, server-rendered TCG set pages for SEO / GEO.
//
// The app is a SPA, so set/card data is invisible to search + AI crawlers
// (they don't run JS). These routes render REAL crawlable HTML straight from
// the `catalog` table — a set's card list, market values, and live PathBinder
// marketplace listings — so the long tail of "<set> card list / prices" queries
// has a page to land on. Unlike api/share.js these pages do NOT redirect a human
// into the SPA; they are standalone content with CTAs into the app.
//
//   /sets                 -> hub: the games we cover            (/api/sets)
//   /sets/:game           -> every set in a game (crawl hub)    (/api/sets?game=)
//   /sets/:game/:set      -> one set: cards, values, listings   (/api/sets?game=&set=)
//
// Data layer (verified; no migration):
//   - catalog_sets_summary(p_prefix) RPC -> [{set_code,set_name,total}] per game.
//   - catalog?game_type=&set_code=ilike.&id=ilike.<prefix>* -> a set's singles.
//   - listings?status=active&api_card_id=ilike.<idprefix>*  -> live singles for sale.

const ORIGIN = 'https://pathbinder.gg';

// url slug -> { gt: catalog.game_type, prefix: catalog id prefix, label }
// prefix differs from game_type (magic->mtg, onepiece->op); see get_id_prefix()
// in pokedata_sync.py. Pokemon uses the English 'en-' spine for v1.
const GAME_MAP = {
  'pokemon':   { gt: 'pokemon',  prefix: 'en-',  label: 'Pok\u00e9mon' },
  'magic':     { gt: 'magic',    prefix: 'mtg-', label: 'Magic: The Gathering' },
  'yugioh':    { gt: 'yugioh',   prefix: 'ygo-', label: 'Yu-Gi-Oh!' },
  'one-piece': { gt: 'onepiece', prefix: 'op-',  label: 'One Piece Card Game' },
  'lorcana':   { gt: 'lorcana',  prefix: 'lor-', label: 'Disney Lorcana' },
  'digimon':   { gt: 'digimon',  prefix: 'dgm-', label: 'Digimon Card Game' },
  'gundam':    { gt: 'gundam',   prefix: 'gun-', label: 'Gundam Card Game' },
};
const GAME_ORDER = ['pokemon', 'magic', 'yugioh', 'one-piece', 'lorcana', 'digimon', 'gundam'];

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function fmtUSD(n) {
  const v = Number(n);
  if (!isFinite(v) || v <= 0) return null;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// set_code -> url slug. Only codes that round-trip (no spaces / exotic chars)
// are ever emitted as links, so slug === set_code.toLowerCase().
function slugify(code) {
  return String(code || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function urlSafeCode(code) { return /^[a-z0-9-]+$/i.test(String(code || '')); }

// ---- Supabase REST helpers (anon/service key from env, same as api/share.js) --
function sbEnv() {
  return {
    base: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_KEY,
  };
}
async function sbGet(path, { count } = {}) {
  const { base, key } = sbEnv();
  if (!base || !key) return { rows: [], total: null };
  const headers = { apikey: key, Authorization: 'Bearer ' + key };
  if (count) headers.Prefer = 'count=exact';
  const r = await fetch(base + '/rest/v1/' + path, { headers });
  if (!r.ok) return { rows: [], total: null };
  const rows = await r.json();
  let total = null;
  const cr = r.headers.get('content-range');
  if (cr && cr.indexOf('/') >= 0) { const t = parseInt(cr.split('/')[1], 10); if (isFinite(t)) total = t; }
  return { rows: Array.isArray(rows) ? rows : [], total };
}
async function sbRpc(fn, body) {
  const { base, key } = sbEnv();
  if (!base || !key) return [];
  const r = await fetch(base + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  if (!r.ok) return [];
  const rows = await r.json();
  return Array.isArray(rows) ? rows : [];
}

// ---- data ---------------------------------------------------------------------
async function fetchGameSets(gameKey) {
  const g = GAME_MAP[gameKey];
  if (!g) return [];
  const rows = await sbRpc('catalog_sets_summary', { p_prefix: g.prefix });
  return rows
    .filter((s) => s && s.set_code && urlSafeCode(s.set_code) && (Number(s.total) || 0) >= 1)
    .map((s) => ({ code: s.set_code, slug: slugify(s.set_code), name: s.set_name || s.set_code, total: Number(s.total) || 0 }))
    .filter((s) => s.slug)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function fetchSetDetail(gameKey, setSlug) {
  const g = GAME_MAP[gameKey];
  const slug = slugify(setSlug);
  if (!g || !slug) return null;
  const sel = 'id,name,card_number,current_value,image_url,rarity,has_reverse_holo,set_name,release_date,market_price_source';
  const q = 'catalog?game_type=eq.' + encodeURIComponent(g.gt) +
    '&set_code=ilike.' + encodeURIComponent(slug) +
    '&id=ilike.' + encodeURIComponent(g.prefix + '*') +
    '&product_type=in.(single,tcg_single)' +
    '&select=' + sel + '&order=current_value.desc.nullslast&limit=800';
  const { rows: cards, total } = await sbGet(q, { count: true });
  if (!cards.length) return null;

  // live listings for this set, matched by the cards' shared id prefix
  // (e.g. 'en-svi-' -> ilike 'en-svi-*'). Best-effort; older listings with a
  // null api_card_id simply don't appear.
  let listings = [];
  const idPre = String(cards[0].id || '').replace(/-[^-]*$/, '-');
  if (idPre && idPre.indexOf('-') > 0) {
    const lq = 'listings?status=eq.active&api_card_id=ilike.' + encodeURIComponent(idPre + '*') +
      '&select=id,value,api_card_id,card_number,variant,seller_name,shipping_price&order=value.desc&limit=24';
    const { rows } = await sbGet(lq);
    listings = rows;
  }

  const setName = cards[0].set_name || slug.toUpperCase();
  const release = cards[0].release_date || null;
  const trackedValue = cards.reduce((a, c) => a + (Number(c.current_value) || 0), 0);
  return { g, gameKey, slug, setName, release, total: total || cards.length, cards, listings, trackedValue };
}

// ---- shared layout ------------------------------------------------------------
const STYLE = `
:root{--bg:#0F0D0A;--surface:#1A1610;--surface2:#231E16;--border:#3A3020;--text:#F2ECD8;--muted:#9C8A6E;--accent:#FF5C00;--copper:#B87333;--green:#36d07a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:'Space Mono',ui-monospace,Menlo,monospace;line-height:1.5}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1040px;margin:0 auto;padding:0 20px}
header.site{border-bottom:1px solid var(--border);padding:16px 0}
header.site .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px}
.brand{font-weight:700;letter-spacing:.04em;color:var(--text);font-size:1.05rem}
.brand b{color:var(--accent)}
nav.top a{color:var(--muted);font-size:.8rem;margin-left:18px}
.crumbs{font-size:.76rem;color:var(--muted);padding:18px 0 0}
.crumbs a{color:var(--muted)}.crumbs a:hover{color:var(--accent)}
h1{font-family:'Orbitron',sans-serif;font-weight:900;font-size:1.9rem;letter-spacing:.01em;margin:10px 0 6px;text-wrap:balance}
.sub{color:var(--muted);font-size:.9rem;margin:0 0 18px}
.stats{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 22px}
.stat{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:10px 14px;min-width:120px}
.stat .k{font-size:.68rem;letter-spacing:.09em;text-transform:uppercase;color:var(--muted)}
.stat .v{font-family:'Orbitron',sans-serif;font-weight:700;font-size:1.15rem;margin-top:3px}
.cta{display:inline-block;background:var(--accent);color:#120a04;font-weight:700;padding:11px 20px;border-radius:9px;letter-spacing:.03em;margin:4px 0 26px}
.cta:hover{text-decoration:none;filter:brightness(1.08)}
h2{font-family:'Orbitron',sans-serif;font-size:1.05rem;letter-spacing:.06em;text-transform:uppercase;color:var(--copper);margin:30px 0 14px;border-top:1px solid var(--border);padding-top:22px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:14px}
.cc{background:var(--surface);border:1px solid var(--border);border-radius:10px;overflow:hidden;display:block;color:var(--text)}
.cc:hover{border-color:var(--accent);text-decoration:none}
.cc .ph{aspect-ratio:245/342;background:var(--surface2);display:block;width:100%;object-fit:cover}
.cc .m{padding:8px 9px}
.cc .nm{font-size:.76rem;line-height:1.3;max-height:2.6em;overflow:hidden}
.cc .pr{font-family:'Orbitron',sans-serif;font-weight:700;color:var(--accent);font-size:.84rem;margin-top:4px}
.cc .pr.na{color:var(--muted);font-weight:400}
table.cards{width:100%;border-collapse:collapse;font-size:.82rem}
table.cards th,table.cards td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--border)}
table.cards th{color:var(--muted);font-size:.7rem;text-transform:uppercase;letter-spacing:.07em}
table.cards td.n{color:var(--muted);white-space:nowrap}
table.cards td.v{font-family:'Orbitron',sans-serif;text-align:right;white-space:nowrap}
.badge{display:inline-block;background:rgba(54,208,122,.14);color:var(--green);font-size:.66rem;padding:1px 6px;border-radius:5px;margin-left:7px;vertical-align:middle}
.listrow{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--border);font-size:.84rem}
.setlist{columns:3;column-gap:26px}
.setlist a{display:block;padding:4px 0;font-size:.82rem;break-inside:avoid}
.setlist .ct{color:var(--muted);font-size:.72rem}
.gamegrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px;margin:8px 0 10px}
.gc{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px 18px;display:block}
.gc:hover{border-color:var(--accent);text-decoration:none}
.gc .t{font-family:'Orbitron',sans-serif;font-weight:700;font-size:1rem;color:var(--text)}
.gc .d{color:var(--muted);font-size:.78rem;margin-top:5px}
.note{color:var(--muted);font-size:.76rem;margin:12px 0}
footer.site{border-top:1px solid var(--border);margin-top:40px;padding:26px 0;color:var(--muted);font-size:.78rem}
footer.site a{color:var(--muted);margin-right:16px}
@media(max-width:640px){.setlist{columns:2}h1{font-size:1.5rem}}
.hero{display:flex;gap:22px;flex-wrap:wrap;margin:6px 0 20px}
.hero .img{flex:0 0 240px;max-width:240px;width:100%}
.hero .img img,.hero .img .ph{width:100%;aspect-ratio:245/342;object-fit:contain;background:var(--surface2);border:1px solid var(--border);border-radius:12px;display:block}
.hero .info{flex:1 1 300px;min-width:260px}
.pricebig{font-family:'Orbitron',sans-serif;font-weight:900;font-size:2.1rem;color:var(--accent);margin:2px 0}
.pricesub{color:var(--muted);font-size:.78rem;margin:0 0 14px}
.kv .row{display:flex;justify-content:space-between;border-bottom:1px solid var(--border);padding:7px 0;font-size:.84rem}
.kv .row .k{color:var(--muted)}
@media(max-width:560px){.hero .img{flex-basis:160px;max-width:160px}.pricebig{font-size:1.7rem}}
`;

function layout({ title, desc, canonical, ogImage, jsonLd, body }) {
  const img = ogImage || (ORIGIN + '/icons/icon-512.png');
  const ld = (jsonLd || []).map((o) => '<script type="application/ld+json">' + JSON.stringify(o) + '</script>').join('');
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}" />
<link rel="canonical" href="${esc(canonical)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="PathBinder" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:image" content="${esc(img)}" />
<meta property="og:url" content="${esc(canonical)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(desc)}" />
<meta name="twitter:image" content="${esc(img)}" />
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@700;900&family=Space+Mono:wght@400;700&display=swap" rel="stylesheet">
<style>${STYLE}</style>
${ld}
</head>
<body>
<header class="site"><div class="wrap">
  <a class="brand" href="/">Path<b>Binder</b></a>
  <nav class="top"><a href="/sets">Sets</a><a href="/best-collection-tracker">Trackers</a><a href="/">Open app</a></nav>
</div></header>
<main class="wrap">
${body}
</main>
<footer class="site"><div class="wrap">
  <a href="/">Home</a><a href="/sets">All sets</a><a href="/best-collection-tracker">Best collection tracker</a><a href="/sell-trading-cards-online">Sell cards</a>
  <p>PathBinder — scan, track, value and trade your trading cards. Prices are indicative market values, updated regularly.</p>
</div></footer>
</body></html>`;
}

function breadcrumbLd(parts) {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: parts.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.name, item: ORIGIN + p.path })),
  };
}

// ---- renderers ----------------------------------------------------------------
function renderHub() {
  const cards = GAME_ORDER.map((k) => {
    const g = GAME_MAP[k];
    return `<a class="gc" href="/sets/${k}"><div class="t">${esc(g.label)}</div><div class="d">Browse every set &mdash; card lists, market values &amp; live listings.</div></a>`;
  }).join('');
  const body = `
  <nav class="crumbs"><a href="/">Home</a> / Sets</nav>
  <h1>TCG Set Lists &amp; Card Prices</h1>
  <p class="sub">Full card lists, up-to-date market values, and live marketplace listings for every set we track. Pick a game to start.</p>
  <div class="gamegrid">${cards}</div>
  <p class="note">Tracking a set? <a href="/">Open PathBinder</a> to scan your cards, watch set completion, and buy or sell singles with 6&ndash;8% seller fees.</p>`;
  return layout({
    title: 'TCG Set Lists & Card Prices by Game | PathBinder',
    desc: 'Browse Pok\u00e9mon, Magic, Yu-Gi-Oh!, One Piece, Lorcana and more — full set card lists with live market values and marketplace listings.',
    canonical: ORIGIN + '/sets',
    jsonLd: [breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Sets', path: '/sets' }])],
    body,
  });
}

function renderGameIndex(gameKey, sets) {
  const g = GAME_MAP[gameKey];
  const items = sets.map((s) =>
    `<a href="/sets/${gameKey}/${esc(s.slug)}">${esc(s.name)} <span class="ct">(${s.total})</span></a>`).join('');
  const body = `
  <nav class="crumbs"><a href="/">Home</a> / <a href="/sets">Sets</a> / ${esc(g.label)}</nav>
  <h1>${esc(g.label)} Sets</h1>
  <p class="sub">${sets.length} ${esc(g.label)} sets with full card lists and current market values. Pick a set for its complete card list and live listings.</p>
  <div class="setlist">${items || '<p class="note">No sets available yet.</p>'}</div>`;
  return layout({
    title: g.label + ' Sets — Full Card Lists & Prices | PathBinder',
    desc: 'Every ' + g.label + ' set with its complete card list and up-to-date market values on PathBinder. Track your collection and set completion free.',
    canonical: ORIGIN + '/sets/' + gameKey,
    jsonLd: [breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Sets', path: '/sets' }, { name: g.label, path: '/sets/' + gameKey }])],
    body,
  });
}

function renderSetDetail(d, siblings) {
  const g = d.g;
  const base = '/sets/' + d.gameKey + '/' + d.slug;
  const canonical = ORIGIN + base;
  const listedNums = new Set(d.listings.map((l) => String(l.card_number || '')));
  // Link each >$50 card to its own /cards/ detail page. Same slug rule as
  // api/cards.js: slugify(number + '-' + name). Cheaper cards stay plain text so
  // every emitted link matches a sitemap'd, crawlable card page (no orphan links).
  const cSlug = (c) => slugify((c.card_number || '') + '-' + (c.name || ''));
  const cHref = (c) => (Number(c.current_value) > 50 && cSlug(c)) ? ('/cards/' + d.gameKey + '/' + d.slug + '/' + cSlug(c)) : null;
  const topCard = d.cards[0];
  const ogImage = (topCard && topCard.image_url) || null;

  const topN = d.cards.slice(0, 18);
  const topGrid = topN.map((c) => {
    const pr = fmtUSD(c.current_value);
    const img = c.image_url ? `<img class="ph" loading="lazy" alt="${esc(c.name)}" src="${esc(c.image_url)}">` : `<span class="ph"></span>`;
    return `<a class="cc" href="${cHref(c) || '/'}">${img}<div class="m"><div class="nm">${esc(c.name)}</div><div class="pr${pr ? '' : ' na'}">${pr || 'No price yet'}</div></div></a>`;
  }).join('');

  // Full list reads best in card-number order (natural sort: "2" before "10"),
  // leaving the value-sorted copy for the "most valuable" grid + stats.
  const numKey = (c) => String(c.card_number || '~').replace(/\d+/g, (m) => m.padStart(6, '0')).toLowerCase();
  const byNumber = d.cards.slice().sort((a, b) => { const ka = numKey(a), kb = numKey(b); return ka < kb ? -1 : ka > kb ? 1 : 0; });
  const rows = byNumber.map((c) => {
    const pr = fmtUSD(c.current_value);
    const listed = listedNums.has(String(c.card_number || '')) ? '<span class="badge">For sale</span>' : '';
    const _h = cHref(c);
    const nm = _h ? `<a href="${_h}">${esc(c.name)}</a>` : esc(c.name);
    return `<tr><td class="n">${esc(c.card_number || '')}</td><td>${nm}${c.has_reverse_holo ? ' <span class="ct" style="color:var(--muted);font-size:.7rem">+ reverse holo</span>' : ''}${listed}</td><td class="v">${pr || '&mdash;'}</td></tr>`;
  }).join('');

  let listingsBlock = '';
  if (d.listings.length) {
    const rowsL = d.listings.slice(0, 12).map((l) => {
      const pr = fmtUSD(l.value) || '';
      const ship = Number(l.shipping_price) > 0 ? ` + ${fmtUSD(l.shipping_price)} ship` : ' · free ship';
      const vlabel = l.variant && l.variant !== 'normal' ? ' (' + esc(String(l.variant).replace(/_/g, ' ')) + ')' : '';
      return `<div class="listrow"><span>#${esc(l.card_number || '?')}${vlabel} &middot; <span style="color:var(--muted)">${esc(l.seller_name || 'Seller')}</span></span><span><b style="color:var(--accent)">${pr}</b><span style="color:var(--muted)">${ship}</span></span></div>`;
    }).join('');
    listingsBlock = `<h2>Live listings in this set</h2>
    <p class="sub">${d.listings.length} single${d.listings.length === 1 ? '' : 's'} from ${esc(d.setName)} currently for sale on PathBinder.</p>
    ${rowsL}
    <p class="note"><a href="/">Open the marketplace</a> to see photos, conditions and checkout — 6&ndash;8% seller fees, no custodial holds.</p>`;
  }

  const topPr = fmtUSD(topCard && topCard.current_value);
  const trackedPr = fmtUSD(d.trackedValue);
  const stats = [
    `<div class="stat"><div class="k">Cards</div><div class="v">${d.total}</div></div>`,
    topPr ? `<div class="stat"><div class="k">Top card</div><div class="v">${topPr}</div></div>` : '',
    trackedPr ? `<div class="stat"><div class="k">Set value (tracked)</div><div class="v">${trackedPr}</div></div>` : '',
    d.release ? `<div class="stat"><div class="k">Released</div><div class="v" style="font-size:.95rem">${esc(d.release)}</div></div>` : '',
    d.listings.length ? `<div class="stat"><div class="k">For sale now</div><div class="v">${d.listings.length}</div></div>` : '',
  ].filter(Boolean).join('');

  const sibs = (siblings || []).filter((s) => s.slug !== d.slug).slice(0, 10)
    .map((s) => `<a href="/sets/${d.gameKey}/${esc(s.slug)}">${esc(s.name)}</a>`).join('');

  const body = `
  <nav class="crumbs"><a href="/">Home</a> / <a href="/sets">Sets</a> / <a href="/sets/${d.gameKey}">${esc(g.label)}</a> / ${esc(d.setName)}</nav>
  <h1>${esc(d.setName)} &mdash; Card List &amp; Prices</h1>
  <p class="sub">${esc(g.label)} &middot; ${d.total} cards${d.release ? ' &middot; released ' + esc(d.release) : ''}. Market values updated regularly.</p>
  <div class="stats">${stats}</div>
  <a class="cta" href="/">Track your ${esc(d.setName)} set free</a>
  <h2>Most valuable cards</h2>
  <div class="grid">${topGrid}</div>
  ${listingsBlock}
  <h2>Full card list (${d.total})</h2>
  <table class="cards"><thead><tr><th>#</th><th>Card</th><th style="text-align:right">Market value</th></tr></thead><tbody>${rows}</tbody></table>
  ${d.cards.length < d.total ? `<p class="note">Showing the top ${d.cards.length} of ${d.total} cards by value.</p>` : ''}
  ${sibs ? `<h2>More ${esc(g.label)} sets</h2><div class="setlist">${sibs}</div>` : ''}`;

  const jsonLd = [
    breadcrumbLd([
      { name: 'Home', path: '/' }, { name: 'Sets', path: '/sets' },
      { name: g.label, path: '/sets/' + d.gameKey }, { name: d.setName, path: base },
    ]),
    {
      '@context': 'https://schema.org', '@type': 'CollectionPage',
      name: d.setName + ' card list & prices', url: canonical,
      about: { '@type': 'Thing', name: d.setName + ' (' + g.label + ')' },
      mainEntity: {
        '@type': 'ItemList', numberOfItems: d.total,
        itemListElement: topN.map((c, i) => ({
          '@type': 'ListItem', position: i + 1,
          name: c.name + (c.card_number ? ' #' + c.card_number : ''),
          image: c.image_url || undefined,
        })),
      },
    },
  ];
  const desc = d.setName + ' full card list for ' + g.label + ': all ' + d.total + ' cards with up-to-date market values' +
    (d.listings.length ? ' and ' + d.listings.length + ' live listings' : '') + ' on PathBinder. Track your set completion free.';
  return layout({
    title: d.setName + ' Card List & Prices (' + g.label + ') | PathBinder',
    desc, canonical, ogImage, jsonLd, body,
  });
}

function notFound(res) {
  const body = `<nav class="crumbs"><a href="/">Home</a> / <a href="/sets">Sets</a></nav>
  <h1>Set not found</h1>
  <p class="sub">We couldn't find that set. Browse all the games and sets we track:</p>
  <div class="gamegrid">${GAME_ORDER.map((k) => `<a class="gc" href="/sets/${k}"><div class="t">${esc(GAME_MAP[k].label)}</div></a>`).join('')}</div>`;
  const html = layout({ title: 'Set not found | PathBinder', desc: 'Browse TCG set lists and card prices on PathBinder.', canonical: ORIGIN + '/sets', body });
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

    // Hub: /sets
    if (!game) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=86400, stale-while-revalidate=172800');
      return res.status(200).send(renderHub());
    }
    if (!GAME_MAP[game]) return notFound(res);

    // Set detail: /sets/:game/:set
    if (set) {
      const d = await fetchSetDetail(game, set);
      if (!d) return notFound(res);
      let siblings = [];
      try { siblings = await fetchGameSets(game); } catch (_) {}
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
      return res.status(200).send(renderSetDetail(d, siblings));
    }

    // Game index: /sets/:game
    const sets = await fetchGameSets(game);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400');
    return res.status(200).send(renderGameIndex(game, sets));
  } catch (e) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex');
    return res.status(200).send(layout({
      title: 'TCG Sets | PathBinder', desc: 'Browse TCG set lists and card prices on PathBinder.',
      canonical: ORIGIN + '/sets', body: '<h1>Sets</h1><p class="sub">Something went wrong loading this page. <a href="/sets">Browse all sets</a>.</p>',
    }));
  }
};

// exported for the local test harness (not used by Vercel)
module.exports._internal = { fetchSetDetail, fetchGameSets, renderHub, renderGameIndex, renderSetDetail, GAME_MAP, GAME_ORDER, slugify, esc, fmtUSD, STYLE, layout, breadcrumbLd, sbGet, ORIGIN };
