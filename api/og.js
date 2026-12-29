// api/og.js — dynamic Open Graph / Twitter card images (Node.js runtime).
//
// Renders the branded preview image that shows up when a PathBinder link is
// pasted into Discord / iMessage / Twitter / Facebook. Three variants:
//   /api/og?type=collection&u=<username>   — public binder preview
//   /api/og?type=giveaway                  — the current open/scheduled giveaway
//   /api/og?type=invite[&by=<username>]    — a friend-invite card
//
// Pairs with api/share.js (which emits the per-URL <meta> tags that point here)
// and the OG tags baked into giveaway.html. The in-app PNG share card
// (_renderCollectionShareCanvas in pb-app.js) is unchanged — this is the
// server-rendered twin so that a pasted LINK unfurls, not just a shared file.
//
// Binder previews use public permissions only (see _lib/binder-preview).

// Runs on the Vercel Node.js runtime (the default for a plain /api/*.js
// function) — intentionally NOT the edge runtime. A standalone Edge Function
// outside Next.js can't bundle @vercel/og ("referencing unsupported modules").
//
// @vercel/og is loaded with a DYNAMIC import() (see ensureOg), not a static
// `import`. Vercel compiles this function from ESM to CommonJS, and @vercel/og
// ships its Node build as an ES module ("type":"module"), so a compiled static
// import becomes require() of an ESM file and throws at runtime:
//   Error [ERR_REQUIRE_ESM]: require() of ES Module .../@vercel/og/dist/index.node.js
// A dynamic import() loads the ESM correctly from the CommonJS function. The
// package is also pinned to 1.0.1 in package.json (1.0.2+ pulls in harfbuzzjs,
// whose module-init require('fs') breaks the same ESM/CJS boundary).
//
// The handler buffers the ImageResponse and writes it to `res` (Node style)
// instead of returning a Response (edge style).
let ImageResponse;
async function ensureOg() {
  if (!ImageResponse) ({ ImageResponse } = await import('@vercel/og'));
}

// Brand palette (the copper/teal hologram theme). Kept in sync with the app's
// CSS vars by hand — these are the resolved hex values.
const C = {
  bg:     '#0F0D0A',
  surf:   '#1C1810',
  accent: '#FF5C00',
  copper: '#B87333',
  text:   '#F2ECD8',
  muted:  '#8B7A60',
  teal:   '#1AC7A0',
};

// Tiny hyperscript so we don't need a JSX build step for an /api/*.js file.
function h(type, props, ...children) {
  // 0 children -> undefined (NOT an empty array): satori treats an array-typed
  // `children` as a multi-child node and then demands display:flex, so a
  // childless decorative div like the frame border throws
  // "Expected <div> to have explicit display: flex ...".
  const kids = children.length === 0 ? undefined
             : children.length === 1 ? children[0]
             : children;
  return { type, props: { ...(props || {}), children: kids } };
}

function errImage(msg) {
  return new ImageResponse(
    h('div', {
      style: {
        width: '100%', height: '100%', display: 'flex', alignItems: 'center',
        justifyContent: 'center', background: C.bg, color: C.muted,
        fontSize: 40, fontFamily: 'sans-serif',
      },
    }, msg || 'PathBinder'),
    { width: 1200, height: 630 }
  );
}

async function sb(path) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!base || !key) return null;
  const r = await fetch(base + '/rest/v1/' + path, {
    headers: { apikey: key, Authorization: 'Bearer ' + key },
  });
  if (!r.ok) return null;
  return r.json();
}

// Shared chrome: dark ground, accent frame, wordmark. `eyebrow` is the small
// label under PATHBINDER; `body` is the element tree for the card's middle.
function frame(eyebrow, body) {
  return h('div', {
    style: {
      width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
      background: 'linear-gradient(135deg, ' + C.surf + ' 0%, ' + C.bg + ' 100%)',
      padding: '56px', position: 'relative', fontFamily: 'sans-serif',
    },
  },
    h('div', { style: {
      position: 'absolute', top: 28, left: 28, right: 28, bottom: 28,
      border: '3px solid rgba(255,92,0,0.5)', borderRadius: 10,
    } }),
    h('div', { style: { display: 'flex', flexDirection: 'column' } },
      h('div', { style: { color: C.accent, fontSize: 40, fontWeight: 800, letterSpacing: 2, display: 'flex' } }, 'PATHBINDER'),
      h('div', { style: { color: C.muted, fontSize: 22, letterSpacing: 4, marginTop: 6, display: 'flex' } }, eyebrow)
    ),
    body
  );
}

async function collectionCard(params) {
  const {preview} = require('./_lib/binder-preview');
  const {binderImage} = require('./_lib/binder-image');
  const data = await preview(params.get('u'), params.get('b'), params.get('view'), true);
  return binderImage(data || {title:'My binder',handle:'PathBinder',cards:[],cols:3},h,ImageResponse);
}

async function giveawayCard() {
  const rows = await sb("giveaways?status=in.(open,scheduled)&select=name,prize,num_winners,closes_at,status&order=created_at.desc&limit=1");
  const g = rows && rows[0];
  const prize = (g && (g.prize || g.name)) || 'Sealed TCG product';
  const open = g && g.status === 'open';
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', flex: 1, justifyContent: 'center' } },
    h('div', { style: { color: C.copper, fontSize: 28, letterSpacing: 3, display: 'flex' } }, open ? 'ENTER TO WIN' : 'COMING SOON'),
    h('div', { style: { color: C.text, fontSize: 84, fontWeight: 800, lineHeight: 1.05, marginTop: 12, display: 'flex', maxWidth: 1040 } }, String(prize)),
    h('div', { style: { color: C.accent, fontSize: 30, marginTop: 22, display: 'flex' } },
      (g && g.num_winners ? g.num_winners + (g.num_winners === 1 ? ' winner' : ' winners') + '  ·  ' : '') + 'No purchase necessary')
  );
  return new ImageResponse(frame('PATHBINDER GIVEAWAY', body), { width: 1200, height: 630 });
}

function inviteCard(by) {
  const who = by ? (String(by) + ' invited you') : 'You are invited';
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', flex: 1, justifyContent: 'center' } },
    h('div', { style: { color: C.teal, fontSize: 28, letterSpacing: 3, display: 'flex' } }, who.toUpperCase()),
    h('div', { style: { color: C.text, fontSize: 76, fontWeight: 800, lineHeight: 1.1, marginTop: 14, display: 'flex', maxWidth: 1040 } }, 'A free month of Enthusiast'),
    h('div', { style: { color: C.muted, fontSize: 30, marginTop: 20, display: 'flex' } }, 'Scan, track, value and trade your cards — tap to join.')
  );
  return new ImageResponse(frame('PATHBINDER INVITE', body), { width: 1200, height: 630 });
}

module.exports = async function handler(req, res) {
  // Build the ImageResponse (a Web Response). On Node we can't return it
  // directly — buffer its bytes and write them to `res`.
  try {
    await ensureOg();
  } catch (e) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/plain');
    res.end('og image module load error');
    return;
  }
  let image, collection=false;
  try {
    // On the Node runtime req.url is a path like "/api/og?type=giveaway",
    // so give URL() a base to parse the query against.
    const url = new URL(req.url, 'http://localhost');
    const type = (url.searchParams.get('type') || 'giveaway').toLowerCase();
    collection = type === 'collection';
    if (collection)      image = await collectionCard(url.searchParams);
    else if (type === 'invite')     image = inviteCard(url.searchParams.get('by'));
    else                            image = await giveawayCard();
  } catch (e) {
    if (collection) {
      console.error('Binder preview failed', e.name, e.code);
      res.setHeader('X-Binder-Preview', 'fallback');
      collection = false;
      // Avoid persisting temporary rendering failures in the CDN.
      res.setHeader('Cache-Control', 'no-store');
    }
    image = errImage('PathBinder');
  }

  try {
    const buf = Buffer.from(await image.arrayBuffer());
    res.setHeader('Content-Type', 'image/png');
    // Cache hard at the CDN — these cards change rarely; unfurlers re-fetch often.
    if (!res.hasHeader?.('Cache-Control')) res.setHeader('Cache-Control', collection ? 'public, max-age=300, s-maxage=600' : 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    res.statusCode = 200;
    res.end(buf);
  } catch (e) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/plain');
    res.end('og image error');
  }
}
