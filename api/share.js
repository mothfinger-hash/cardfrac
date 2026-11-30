// api/share.js — crawlable share landing pages with per-URL OG meta.
//
// The app is a single-page app, so a pasted link to ?binder=<user> or an
// invite only ever carries index.html's generic OG tags. These routes give a
// crawler (Discord / iMessage / Twitter / Facebook unfurlers) a real per-URL
// preview, then bounce a human visitor into the SPA.
//
//   /b/<username>   -> /api/share?type=collection&u=<username>  (vercel rewrite)
//   /i/<code>       -> /api/share?type=invite&code=<code>       (vercel rewrite)
//
// The og:image points at api/og.js (the dynamic card). Bots read the <meta>
// before running JS; humans hit the <script> redirect into the SPA, where the
// ?invite= handler / ?binder= loader take over. Text unfurl still works even if
// the image endpoint fails, so this degrades gracefully.

const ORIGIN = 'https://pathbinder.gg';

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Username lookup for a friendlier collection title. Anon/public — same source
// as the public ?binder= view. Best-effort; never blocks the response.
async function displayNameFor(username) {
  try {
    const base = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_KEY;
    if (!base || !key) return null;
    const r = await fetch(base + '/rest/v1/public_profiles_display?username=eq.' +
      encodeURIComponent(username) + '&select=name,shop_name,username&limit=1',
      { headers: { apikey: key, Authorization: 'Bearer ' + key } });
    if (!r.ok) return null;
    const rows = await r.json();
    const p = rows && rows[0];
    return p ? (p.shop_name || p.name || p.username || null) : null;
  } catch (_) { return null; }
}

function page({ title, description, image, redirect }) {
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="PathBinder" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${esc(image)}" />
<meta property="og:url" content="${esc(redirect)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(image)}" />
<link rel="canonical" href="${esc(redirect)}" />
</head><body style="background:#0F0D0A;color:#F2ECD8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-align:center;padding:60px 20px">
<p>Opening PathBinder…</p>
<p><a href="${esc(redirect)}" style="color:#FF5C00">Continue to PathBinder</a></p>
<script>location.replace(${JSON.stringify(redirect)});</script>
</body></html>`;
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, ORIGIN);
    const type = (url.searchParams.get('type') || '').toLowerCase();

    let out;
    if (type === 'invite') {
      const code = (url.searchParams.get('code') || '').trim();
      out = page({
        title: 'Join me on PathBinder',
        description: 'Scan, track, value and trade your trading cards. Use my link for a free month of Enthusiast.',
        image: ORIGIN + '/api/og?type=invite',
        redirect: ORIGIN + '/?invite=' + encodeURIComponent(code),
      });
    } else {
      // collection (default)
      const u = (url.searchParams.get('u') || '').trim();
      const b = (url.searchParams.get('b') || '').trim();
      const view = (url.searchParams.get('view') || '').trim();
      const name = await displayNameFor(u);
      const owner = name || (u ? u : 'A collector');
      // Forward the specific-binder / view params so the shared view opens the
      // same binder the owner meant (the /b/:username rewrite preserves them).
      let redirect = ORIGIN + '/?binder=' + encodeURIComponent(u);
      if (b) redirect += '&b=' + encodeURIComponent(b);
      if (view) redirect += '&view=' + encodeURIComponent(view);
      out = page({
        title: owner + "'s trading card collection — PathBinder",
        description: 'See the collection value and top cards. Track yours free at pathbinder.gg.',
        image: ORIGIN + '/api/og?type=collection&u=' + encodeURIComponent(u),
        redirect: redirect,
      });
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Let unfurlers cache the preview briefly; humans just get redirected.
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
    res.status(200).send(out);
  } catch (e) {
    res.status(200).send(page({
      title: 'PathBinder',
      description: 'Scan, track, value and trade your trading cards.',
      image: ORIGIN + '/icons/icon-512.png',
      redirect: ORIGIN + '/',
    }));
  }
};
