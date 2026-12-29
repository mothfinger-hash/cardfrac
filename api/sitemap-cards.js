// api/sitemap-cards.js — dynamic sitemap for the programmatic card pages.
// Served at /sitemap-cards.xml (vercel rewrite) and linked from robots.txt.
// One <loc> per >$50 linkable single, generated live via api/cards.js so it never
// drifts from the pages. Per-game failures are isolated; total failure still emits
// a valid (empty) urlset with 200 so Search Console never sees a 5xx.

const cards = require('./cards.js');
const ORIGIN = 'https://pathbinder.gg';

module.exports = async (req, res) => {
  const { fetchHighValueCards, GAME_ORDER } = cards._internal;
  try {
    const urls = [];
    const perGame = await Promise.all(GAME_ORDER.map((k) =>
      fetchHighValueCards(k).then((cs) => ({ k, cs })).catch(() => ({ k, cs: [] }))));
    for (const { k, cs } of perGame) {
      for (const c of cs) urls.push('/cards/' + k + '/' + c.setSlug + '/' + c.cardSlug);
    }
    const body = urls.map((u) =>
      '  <url><loc>' + ORIGIN + u + '</loc><changefreq>weekly</changefreq></url>').join('\n');
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + body + '\n</urlset>';
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=86400, stale-while-revalidate=172800');
    return res.status(200).send(xml);
  } catch (e) {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    return res.status(200).send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>');
  }
};
