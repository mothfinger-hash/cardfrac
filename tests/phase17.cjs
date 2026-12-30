// Run with jsdom, as for the Showcase and Chains UI suites.
const {JSDOM}=require('jsdom');
const assert=require('node:assert/strict'), fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
// An older worker still controls the first navigation after deployment.
// Both the preload and no-script fallback must miss its unversioned CSS.
const worker=fs.readFileSync(require.resolve('../sw.js'),'utf8');
const urls=Array.from(html.matchAll(/href="(\/pb-styles\.css[^"]*)"/g),m=>m[1]);
assert.equal(urls.length,2);
assert.match(urls[0],/^\/pb-styles\.css\?v=\d+$/);
assert.equal(urls[0],urls[1]);
assert(worker.includes("'"+urls[0]+"'"));
const part=(a,b)=>{
  const i=src.indexOf(a),j=src.indexOf(b,i+1);
  assert(i>=0 && j>i,a);
  return src.slice(i,j);
};
const {window:w}=new JSDOM(html,{runScripts:'outside-only'});
const doc=w.document;
Object.assign(w,{currentUser:{id:'me'},tierAtLeast:()=>true,listings:[],
  orders:[{buyer_id:'me',id:'abcd1234',card_name:'A & B <rare>',amount:25,status:'paid',created_at:'2026-06-24'},
    {seller_id:'me',id:'efgh5678',seller_payout:0,status:'shipped',created_at:'2026-06-24'}],
  collectionItems:[{sold_offline:true,offline_sale_price:72,purchase_price:74,card_name:'Test'}],
  switchAccountTab:tab=>assert.equal(tab,'myOrders'),activeOrdersTab:'buying',
  _ftSearchGame:{}, matchMedia:()=>({matches:true})});
w.HTMLElement.prototype.scrollIntoView=function(){};
w.eval(part('function _escHtml(str)','function _escAttr(str)')+
  part('function salesDateLabel','let salesRequest')+
  part('function openRatingFromPurchase','function openRateSellerModal')+
  part('function renderHistory()','// ─── Marketplace actions')+
  part('function renderPurchases()','async function renderSalesLog')+
  part('function pbReceiptTitle','function renderWatchlist')+
  part('function switchOrdersTab','function updateOrderNotification')+
  part('var _FT_GAMES','function ftSetSearchGame')+
  part('function ftOpenHoloModal','// Side-panel SCAN'));
w.renderPurchases();
const host=doc.getElementById('purchasesContent');
assert.equal(host.querySelectorAll('.pb-receipts').length,3);
assert.equal(host.querySelector('.pb-receipt'),null);
assert.match(host.textContent,/A & B <rare>/);
assert.match(host.textContent,/Order #EFGH5678/);
assert.match(host.textContent,/−\$2.00/);
for(const b of host.querySelectorAll('.pb-order-link')){
  w.pbGoToReceipt(b);
  assert.equal(w.activeOrdersTab,b.dataset.side);
  assert.equal(doc.activeElement.dataset.receipt,b.dataset.order);
}
w.tierAtLeast=()=>false;
w.renderPurchases();
assert.equal(host.querySelectorAll('table').length,1);
assert.equal(host.querySelector('.rate-later'),null);
Object.assign(w.orders[0],{status:'completed',seller_id:'shop'});
w.renderPurchases();
assert.equal(host.querySelector('.rate-later').dataset.order,'abcd1234');
w.openRateSellerModal=(id,seller)=>assert.deepEqual([id,seller],['abcd1234','shop']);
w.openRatingFromPurchase('abcd1234');
w.orders[0].rating_submitted=true;
w.renderPurchases();
assert.equal(host.querySelector('.rate-later'),null);
for(const side of ['A','B']){
  const modal=doc.getElementById('ftHoloModal'+side);
  modal.showModal=()=>{modal.open=true};
  modal.close=()=>{modal.open=false};
  w.ftOpenHoloModal(side,'search');
  assert.equal(modal.open,true);
  assert.equal(doc.activeElement.id,'ftSearch'+side);
  w.ftCloseHoloModal(side);
  assert.equal(modal.open,false);
  assert.equal(modal.style.display,'none');
}
w.close();
console.log('Passed purchase history, order navigation, tier visibility and mobile trade sheets.');
