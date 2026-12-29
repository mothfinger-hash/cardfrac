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

const {preview} = require('./_lib/binder-preview');

function page({ title, description, image, redirect, canonical=redirect }) {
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
<meta property="og:url" content="${esc(canonical)}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${esc(title)}" />
<meta name="twitter:image:alt" content="${esc(title)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(image)}" />
<link rel="canonical" href="${esc(canonical)}" />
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
      const data = await preview(u,b,view).catch(()=>null);
      const params = new URLSearchParams();
      if (b) params.set('b',b);
      if (view) params.set('view',view);
      const canonical = ORIGIN+'/b/'+encodeURIComponent(u)+(params.size?'?'+params:'');
      const redirect = ORIGIN+'/?binder='+encodeURIComponent(u)+(params.size?'&'+params:'');
      const count = data?.count;
      out = page({
        title: data ? data.title+' by '+data.handle+' · PathBinder' : 'Explore a binder on PathBinder',
        description: data ? [count!=null ? count.toLocaleString('en-US')+(count===1?' card':' cards') : null,
          data.paged ? data.cols+' × '+data.cols+' binder' : 'Collection','Open on PathBinder'].filter(Boolean).join(' · ') :
          'Open the shared collection on PathBinder.',
        image: ORIGIN+'/api/og?'+new URLSearchParams({type:'collection',u,...Object.fromEntries(params),v:'4'}),
        canonical, redirect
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
