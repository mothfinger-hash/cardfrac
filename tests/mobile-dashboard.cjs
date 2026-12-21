// Exercise the production renderers without a seller account or real orders.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../pb-app.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + 1);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const fields = { salesContent: {}, myListingsContent: {} };
const order = { listing_id: 4, created_at: '2026-06-24T16:10:00Z', seller_payout: 276 };
const ctx = vm.createContext({
  document: { getElementById: id => fields[id] },
  currentUser: { id: 'seller' }, tierAtLeast: () => true,
  listings: [
    { id: '4', seller_id: 'seller', name: 'Pikachu & Co', status: 'sold' },
    { id: '5', seller_id: 'seller', name: 'Izo', grade: 'PSA 10', status: 'active' }
  ],
  listingCap: () => Infinity, activeListingCount: () => 1,
  collectionItems: [], _fetchSalesLog: async () => [],
  _fetchMarketplaceSales: async () => [order]
});
vm.runInContext([
  section('function renderMyListings()', 'function renderOrders()'),
  section('function _invSummaryTile', '// ── Shop inventory'),
  section('let _salesActiveSource', '// Marketplace order fetch'),
  section('function _escHtml(str)', 'function _escAttr(str)')
].join('\n'), ctx);

async function test() {
  ctx.renderMyListings();
  const html = fields.myListingsContent.innerHTML;
  assert.match(html, /PSA 10/);
  assert.match(html, /NEEDS PHOTO/);
  assert.equal((html.match(/>Remove</g) || []).length, 1);
  assert.match(html, /deactivateListing\('5'\)/);
  assert.equal(ctx.salesDateLabel('2026-05-07'), 'May 7, 2026');
  assert.equal(ctx.salesDateLabel('invalid'), '—');
  await ctx.renderSales();
  const sales = fields.salesContent.innerHTML;
  assert.match(sales, /Pikachu &amp; Co/);
  assert.match(sales, /Jun \d+, 2026/);
  assert.match(sales, /\$276\.00/);
  let resolve;
  ctx._fetchMarketplaceSales = () => new Promise(done => { resolve = done; });
  const pending = ctx.renderSales();
  ctx._fetchMarketplaceSales = async () => [{ ...order, listing_name: 'Snapshot' }];
  await ctx.renderSales();
  resolve([order]);
  await pending;
  assert.match(fields.salesContent.innerHTML, /Snapshot/);
  console.log('Passed seller actions, sales dates, name fallback and out-of-order responses.');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
