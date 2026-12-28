// api/sitemap-sets.js — dynamic sitemap for the programmatic set pages.
// Served at /sitemap-sets.xml (vercel rewrite) and linked from robots.txt.
// Lists the hub, each per-game index, and every set-detail URL, generated live
// from catalog_sets_summary via api/sets.js so it never drifts from the pages.

const sets = require('./sets.js');
const ORIGIN = 'https://pathbinder.gg';

module.exports = async (req, res) => {
  const { fetchGameSets, GAME_ORDER } = sets._internal;
  try {
    const urls = ['/sets'];
    const perGame = await Promise.all(GAME_ORDER.map((k) =>
      fetchGameSets(k).then((ss) => ({ k, ss })).catch(() => ({ k, ss: [] }))));
    for (const { k, ss } of perGame) {
      urls.push('/sets/' + k);
      for (const s of ss) urls.push('/sets/' + k + '/' + s.slug);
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
