// Offline checks for the lazy admin bundle and buyer rating controls.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const read = file => fs.readFileSync(require.resolve('../'+file),'utf8');
const admin = read('pb-admin.js');
const app = read('pb-app.js');
function section(code,start,end) {
  const a=code.indexOf(start), b=code.indexOf(end,a+1);
  assert.ok(a>=0 && b>a,start);
  return code.slice(a,b);
}
const {window} = new JSDOM('<div id="adminPage"></div>', {runScripts:'outside-only'});
const doc=window.document;
window.HTMLElement.prototype.scrollIntoView=function(){};
window.eval(section(admin,'function _pbInjectAdminMarkup','    async function loadVendorApplications')+
  section(admin,'function switchAdminTab','// ── Giveaways admin')+
  section(admin,'function openAdminQueue','// ── Price Mismatch Audit'));
window._pbInjectAdminMarkup();
window._pbInjectAdminMarkup();
const tabs=doc.querySelectorAll('.admin-tab');
assert.equal(tabs.length,6);
assert.equal(doc.querySelectorAll('.admin-layout > .admin-panel').length,6);
for(const t of tabs){
  window.switchAdminTab(t.dataset.tab);
  assert.equal(doc.querySelectorAll('.admin-panel.active').length,1);
  assert.equal(doc.querySelector('.admin-panel.active').id,t.dataset.tab);
  assert.equal(doc.querySelector('[aria-pressed=true]').dataset.tab,t.dataset.tab);
  assert.equal(doc.querySelector('#adminSectionTitle').textContent,t.textContent);
}
const targets=['adminDisputesPanel','adminSuspendedList','adminContributionQueue','adminCardReportsList','adminContentReportsPanel'];
const routes=[];
window.adminLoadCardReports=filter=>routes.push(filter);
doc.getElementById('reportView').value='recent';
for(const id of targets){
  window.switchAdminTab('adminOverview');
  window.openAdminQueue(id);
  assert.ok(doc.getElementById(id).closest('.admin-panel.active'),id);
  assert.ok(doc.activeElement.contains(doc.getElementById(id)),id);
}
assert.deepEqual(routes,['open']);
assert.equal(doc.getElementById('reportView').value,'open');
const ctx={window:{},currentUser:{id:'buyer'}};
vm.runInNewContext(section(app,'function publicSellerScore','function renderBrowse()')+
 section(app,'function canRateOrder','function openRateSellerModal'),ctx);
const order={buyer_id:'buyer',seller_id:'shop',status:'completed'};
assert.ok(ctx.canRateOrder(order));
for(const change of [{buyer_id:'other'},{seller_id:'buyer'},{seller_id:null},{status:'shipped'},{rating_submitted:true}]){
  assert.equal(ctx.canRateOrder({...order,...change}),false);
}
for(const v of [null,undefined,0,6,'bad',-1]) assert.equal(ctx.sellerScoreBadge(ctx.publicSellerScore({sellerRating:v})),'');
ctx.window._browseSellerCache={shop:{seller_rating:'4.82'}};
assert.match(ctx.sellerScoreBadge(ctx.publicSellerScore({sellerId:'shop'})),/★ 4.8/);
console.log('Admin sections, queue destinations, rating eligibility and score display passed');
window.eval(section(admin,'let pbMarketTicket','async function renderAdminOverview'));
const health=doc.getElementById('pbMarketHealth');
const metrics={volume:310.25,orders:5,average:62.05,sellers:3,shop:0,fees:null,timed:0,waiting:7,aged:2,returns:0,disputes:1};
window.paintMarketHealth(health,metrics);
assert.match(health.textContent,/\$310.25/);
assert.ok(health.querySelector('button[data-queue="adminDisputesPanel"]'));
assert.match(health.textContent,/No eligible search data/);
assert.match(health.textContent,/—Platform fees/);
window.paintMarketHealth(health,{...metrics,searches:{empty:3,total:7,terms:[{term:'<img src=x>',collectors:3}]}});
assert.equal(health.querySelector('.pb-demand img'),null);
assert.equal(health.querySelector('.pb-demand b').textContent,'<img src=x>');
