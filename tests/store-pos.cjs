const assert = require('node:assert/strict'), fs = require('fs'), vm = require('vm');
const read = name => fs.readFileSync(require.resolve('../'+name),'utf8');
function fn(src, name) {
  const start = src.indexOf('function '+name+'(');
  assert(start >= 0);
  return src.slice(start,src.indexOf('\n    }',start)+6);
}
const row = (id, key, variant, stock=1) => ({
  id, api_card_id:key,variant,card_name:id,quantity:stock,on_shelf_qty:stock
});
let sale;
const ctx=vm.createContext({currentUser:{id:'me'},window:{},document:{getElementById:()=>null},
  collectionItems:[row('foil-copy','card-1','holo'),row('regular-copy','card-1','normal'),row('other-copy','card-2','normal')],
  openMarkSoldModal:id=>sale=id,showToast:msg=>sale=msg});
vm.runInContext(fn(read('pb-app.js'),'mapListing')+'\nasync '+fn(read('pb-scanner.js'),'_posSaleFromMatch'),ctx);
const store=read('pb-store.js');
vm.runInContext(store.slice(store.indexOf('  function _buildStoreEntries'),store.indexOf('  // ── Renderer')),ctx);
function listing(id,api_card_id,variant,value,seller_id='me',status='active',quantity=1){
  return ctx.mapListing({id,api_card_id,variant,value,seller_id,status,quantity,created_at:'2026-12-0'+id});
}
ctx.listings=[listing(1,'card-1','holo',10,'other'),listing(2,'card-1','normal',20),listing(3,'card-1','holo',35),listing(4,'card-1','normal',100,'me','sold')];
(async()=>{
  await ctx._posSaleFromMatch('card-1','Test');
  assert.equal(sale,'regular-copy');
  ctx.collectionItems[1].on_shelf_qty=0;
  await ctx._posSaleFromMatch('card-1','Test');
  assert.equal(sale,'foil-copy');
  await ctx._posSaleFromMatch('unknown','Test');
  assert.match(sale,/Not in your inventory/);
  console.log('POS verified: catalog match opens the in-stock collection row by row ID.');
  const entries=ctx._buildStoreEntries();
  assert.deepEqual(Array.from(entries,e=>e.listedValue),[35,20,null]);
  assert.equal(entries[0].collection_item_id,'foil-copy');
  assert.equal(entries[0].listingId,3);
  const order = sort => Array.from(ctx.sortStoreRows(entries,sort),e=>e.collection_item_id);
  assert.deepEqual(order('value_asc'),['regular-copy','foil-copy','other-copy']);
  assert.deepEqual(order('value_desc'),['foil-copy','regular-copy','other-copy']);
  assert.deepEqual(order('name_asc'),['foil-copy','other-copy','regular-copy']);
  assert.deepEqual(order('recent'),['foil-copy','regular-copy','other-copy']);
  assert.equal(order('stock').pop(),'regular-copy');
  ctx.collectionItems[2].current_value=24;
  ctx.listings.push(listing(5,'card-1','normal',15,'me','available',2));
  ctx.collectionItems.push(row('second-copy','card-1','normal'));
  const more=ctx._buildStoreEntries();
  assert.equal(more[2].sortPrice,24);
  assert.equal(more[1].listedValue,15);
  assert.equal(ctx.sortStoreRows(more,'recent')[0].collection_item_id,'regular-copy');
  const totals=ctx.storeTotals(more);
  assert.equal(totals.listed,4);
  assert.equal(totals.value,85);
  console.log('Store verified: five sorts, own listings, variants, quantities, estimates and deduplicated totals.');
})().catch(e=>{console.error(e);process.exitCode=1});
