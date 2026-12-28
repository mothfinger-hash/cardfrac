process.env.TZ='America/New_York';
// Exercise the production renderers without a seller account or real orders.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../pb-app.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + 1);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const fields = { salesExport: {}, salesContent: {}, myListingsContent: {} };
const order = { listing_id: 4, shipped_at: "2026-07-14T16:10:00Z", created_at: '2026-06-24T16:10:00Z', amount: 300, seller_payout: 276 };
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
  section('function exportSalesCsv()', '// Purchases ='),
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
  assert.match(sales, /Jun 24, 2026/);
  assert.match(sales, /\$276\.00/);
  assert.match(sales, /\$300\.00/);
  assert.equal(fields.salesExport.disabled,false);
  let blob;
  Object.assign(ctx,{Blob,URL:{createObjectURL:b=>{blob=b;return 'test'}},setTimeout(){}});
  ctx.document.createElement=()=>({click(){},remove(){}});
  ctx.document.body={appendChild(){}};
  ctx.exportSalesCsv();
  assert.match(await blob.text(),/"2026-06-24 .*"300.00","card","","276.00"/);
  ctx._fetchMarketplaceSales=async()=>[{...order,seller_payout:0}];
  await ctx.renderSales();
  ctx.exportSalesCsv();
  assert.match(await blob.text(),/"300.00","card","","0.00"/);
  ctx._fetchMarketplaceSales=async()=>{throw Error('Unavailable')};
  await ctx.renderSales();
  assert.match(fields.salesContent.innerHTML,/Retry/);
  assert.equal(fields.salesExport.disabled,true);
  let resolve;
  ctx._fetchMarketplaceSales = () => new Promise(done => { resolve = done; });
  const pending = ctx.renderSales();
  assert.equal(fields.salesExport.disabled,true);
  assert.equal(vm.runInContext('_salesCachedRows.length',ctx),0);
  ctx._fetchMarketplaceSales = async () => [{ ...order, listing_name: 'Snapshot' }];
  await ctx.renderSales();
  resolve([order]);
  await pending;
  assert.match(fields.salesContent.innerHTML, /Snapshot/);
  console.log('Passed seller actions, sales dates, name fallback and out-of-order responses.');
}
test().catch(error => { console.error(error); process.exitCode = 1; });

// Both the initial render and panel resize use this tile.
vm.runInContext([
  section('function dashCardTile(', 'function renderDashboard()'),
  section('function _renderGlobalMovers(', 'async function _loadPriceHistorySnapshot'),
  section('function pbGhostAmounts(', 'const pbGhostUndo'),
  section('function _renderGhostFundRow(', 'function _refreshGhostFundList'),
  section('function setDashDisclosure(', 'function dashToggleCollapse(')
].join('\n'), ctx);
const tile = ctx.dashCardTile({ id: 4, card_name: 'One & Two', quantity: 2, current_value: 22 });
assert.match(tile, /×2/);
assert.match(tile, /\$44.00/);
assert.match(tile, /One &amp; Two/);
assert.match(tile, /<button.*data-card="4"/);
ctx._moversDirection = 'up';
ctx._escJsAttr = String;
const market = ctx._renderGlobalMovers({ period: 7, down: [], up: [
  { id: 'one', name: 'A & B', set_name: '<Rare>', delta: 2, deltaPct: 10 }
] });
assert.match(market, /A &amp; B/);
assert.match(market, /&lt;Rare&gt;/);
assert.match(ctx._renderGhostFundRow({ id: 8, amount_saved: 12, current_value: 24 }), /50%/);
const body = {};
const panel = { querySelector: selector => selector === '.ndash-panel-body' ? body : { textContent: 'Alerts' } };
const toggle = { closest: () => panel, setAttribute(key, value) { this[key] = value; } };
for (const closed of [true, false]) {
  ctx.setDashDisclosure(toggle, closed);
  assert.equal(body.inert, closed);
  assert.equal(toggle['aria-expanded'], String(!closed));
  assert.equal(toggle['aria-label'], closed ? 'Expand Alerts' : 'Collapse Alerts');
}

assert.match(ctx._renderGhostFundRow({id:9,amount_saved:230,current_value:392.96,savings_goal:250}),/59%/);
assert.equal(ctx.pbGhostAmounts({amount_saved:99.99,current_value:100}).percent,99);
assert.equal(ctx.pbGhostAmounts({amount_saved:100,current_value:100}).percent,100);
