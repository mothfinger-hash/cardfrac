const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../pb-mastery.js'),'utf8');
const ctx={};
vm.runInNewContext(source.slice(source.indexOf('function setJourney'),source.indexOf('function injectCss')),ctx);
const recap=ctx.setJourney;
const rows=[{slot:1,card_name:'First',created_at:'2026-05-01',source:'pulled',note:'PRIVATE'},
 {slot:2,card_name:'Last',created_at:'2026-04-01',became_owned_at:'2026-05-11',source:'marketplace',price:'PRIVATE'},
 {slot:1,created_at:'2026-05-21',source:'gift'},{slot:3,is_ghost:true},{slot:4,sold_offline:true}];
const r=recap(rows);
assert.equal(r.first.name,'First');assert.equal(r.final.name,'Last');assert.equal(r.days,10);
assert.equal(r.longest.days,40);assert.equal(r.counts.bought,1);assert.equal(r.counts.gift,0);
assert(!JSON.stringify(r).includes('PRIVATE'));
assert.equal(recap(rows.map(c=>({...c,imported:true}))).days,null);
assert.equal(recap([...rows,{slot:5,created_at:'2026-05-01'}]).first,null);
assert.equal(recap([{slot:1,created_at:'2026-02-31'}]).days,null);
console.log('Completion dates, Ghost timing, imports, ties, duplicate slots and privacy passed');
const app=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
const uid='owner',item={api_card_id:'A',card_name:'Ace',user_id:uid,created_at:'2025-01-01'};
const db={window:{},currentUser:{id:uid},_pbMasteryCtx:{set:{uid,cardIds:['A'],reverseIds:['A']}},
  collectionItems:[{...item,id:1},{...item,id:2,variant:'reverse_holo',became_owned_at:'2025-02-01'},
    {...item,id:3,user_id:'other'},{...item,id:4,is_ghost:true},{...item,id:5,sold_offline:true}],
  sb:{from(t){assert.equal(t,'card_memories');return this},
    select(fields){assert.equal(fields,'collection_item_id,source,acquired_date');return this},
    eq(k,v){assert.equal(k,'user_id');assert.equal(v,uid);return this},
    in(k,ids){assert.deepEqual(Array.from(ids),[1,2]);return {data:[{collection_item_id:1,source:'gift',acquired_date:'2025-01-04'}]}}}};
vm.runInNewContext(app.slice(app.indexOf('window._pbMasteryUser ='),app.indexOf('    // Catalog sets (JP')),db);
(async()=>{
  const read=()=>new Promise(resolve=>db.window._pbComputeSetRecap({key:'set'},resolve));
  const data=await read();
  assert.equal(data.length,2);
  assert.equal(recap(data).days,28);
  assert.equal(recap(data).longest.days,31);
  assert.equal(recap(data).counts.gift,1);
  const imported=recap([{slot:1,trackingOnly:true,created_at:'2025-01-01'}]);
  assert.equal(imported.first,null);assert.equal(imported.tracked,'2025-01-01');
  db.currentUser.id='other';assert.equal(await read(),null);
  console.log('Scoped memory lookup, reverse holo slots, tracked dates and account isolation passed');
})().catch(e=>{console.error(e);process.exitCode=1});
