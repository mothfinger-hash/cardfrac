// Run the same functions used by the UI with a fixed local day and no network.
const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
function part(a,b){
  const i=src.indexOf(a), j=src.indexOf(b,i+1);
  assert(i>=0 && j>i,a);
  return src.slice(i,j);
}
const fields={setsSearch:{},setsListInner:{},setsAcList:{style:{},replaceChildren(...items){this.items=items}}};
const ctx=vm.createContext({
  document:{getElementById:id=>fields[id],createElement:()=>({style:{}})},
  _setsCache:{sets:[{name:'Expedition Base Set'},{name:'Collector’s "Choice"'}]},_renderSetRow:s=>s.name,
  _moversPeriod:1,_moversProductType:'single',_moversScope:'personal',_moversSort:'percent',
  _moversGame:'pokemon',_moversDirection:'up',_priceHistorySnapshots:{},_priceHistoryLoading:{},
  _globalMoversCache:{},_globalMoversLoading:true,currentUser:null,_escHtml:String
});
vm.runInContext(part('function pbHistoryDay','// ── Price Alerts for Ghost Cards')+
  part('function filterSetsPage','// Shared tab header HTML')+
  part('function pbJoinPrintingIds','function pbSetFilter')+
  part('function salesNextDay','async function renderSales'),ctx);
for(const s of ctx._setsCache.sets){
  ctx.filterSetsPage(s.name.slice(0,4));
  const button=fields.setsAcList.items[0];
  assert.equal(button.textContent,s.name);
  button.onclick();
  assert.equal(fields.setsSearch.value,s.name);
  assert.equal(fields.setsAcList.style.display,'none');
}
const card={id:'test',card_name:'Test',current_value:100,purchase_price:50};
assert.match(ctx.buildMovers([card]),/No comparison/);
card.price_history_log=[{date:ctx.pbHistoryDay(7),value:80},{date:ctx.pbHistoryDay(1),value:100}];
assert.match(ctx.buildMovers([card]),/No price movement/);
ctx._moversPeriod=7;
assert.match(ctx.buildMovers([card]),/25.0%/);
assert.equal(ctx.pbHistoryBaseline(card,new Map([['test',{date:ctx.pbHistoryDay(7),value:100}]]),ctx.pbHistoryDay(7)),100);
const legacy={id:'ecard1-47',name:'Feraligatr',number:'47',current_value:44.51};
const modern={...legacy,id:'en-ex-47',number:'047',current_value:45.39};
const joined=ctx.pbJoinPrintingIds([legacy],[modern]);
assert.equal(joined[0].id,modern.id);
const ghost={user_id:'me',api_card_id:modern.id,is_ghost:true};
for(const api_card_id of [modern.id,legacy.id]){
  const view=ctx.pbSetView(joined,{},[{...ghost,api_card_id}],'me');
  assert.equal(view.counts.Ghosts,1);
  assert.equal(view.estimate,'$45.39 estimated');
}
for(const change of [{language:'JP'},{game_type:'magic'},{sold_offline:true},{user_id:'other'}]){
  assert.equal(ctx.pbSetView(joined,{},[{...ghost,api_card_id:legacy.id,...change}],'me').counts.Ghosts,0);
}
for(const change of [{name:'Other'},{number:'TG47'},{_gameType:'magic'}]){
  assert.equal(ctx.pbJoinPrintingIds([legacy],[{...modern,...change}])[0].legacyId,undefined);
}
assert.equal(ctx.pbJoinPrintingIds([legacy],[modern,modern])[0].legacyId,undefined);
process.env.TZ='America/New_York';
assert.equal(ctx.salesNextDay('2026-06-30'),'2026-07-01T04:00:00.000Z');
assert.equal(ctx.salesNextDay('2026-03-08'),'2026-03-09T04:00:00.000Z');
assert.equal(ctx.salesLocalTime('2026-07-01T03:59:59.500Z'),'2026-06-30 23:59:59');
assert.equal(ctx.salesLocalTime('2026-06-24'),'2026-06-24');
console.log('Passed period baselines, set suggestions, printing identity, and local sales boundaries.');
vm.runInContext(part('async function salesPages','// ── Unified Sales tab')+
  part('function buildPriceAlerts','function renderMyListings'),ctx);
ctx.currentUser={id:'me'};
ctx.collectionItems=[card];
ctx._moversPeriod=1;
assert.equal(ctx.buildPriceAlerts([]).length,0);
ctx._moversPeriod=7;
assert.match(ctx.buildPriceAlerts([]),/25% \(7d\)/);
const pages=[];
ctx.sb={from:()=>({
  select(){return this},eq(){return this},in(){return this},order(){return this},
  gte(field,value){assert.equal(field,'created_at');return this},
  lt(field,value){assert.equal(field,'created_at');assert.equal(value,'2026-07-01T04:00:00.000Z');return this},
  range(start,end){
    pages.push(start);
    return {data:Array.from({length:Math.min(end+1,2001)-start},(_,i)=>start+i)};
  }
})};
ctx.salesPages('orders','seller_id','created_at','2026-06-01T04:00:00.000Z',ctx.salesNextDay('2026-06-30'))
  .then(rows=>{
    assert.deepEqual(pages,[0,500,1000,1500,2000]);
    assert.equal(rows.length,2001);
    console.log('Passed spike alert and sales pagination checks.');
  }).catch(e=>{console.error(e);process.exitCode=1});
