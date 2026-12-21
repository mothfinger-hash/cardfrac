// Run from patched app root. Only uses synthetic data.
const assert=require('node:assert/strict'),vm=require('node:vm');
const src=require('node:fs').readFileSync('pb-app.js','utf8');
let writes=[],timer,events=0,result={data:{id:'new'}};
const mock={
 currentUser:{id:'u'},binders:[{id:'b'}],navigator:{onLine:true},collectionItems:[{id:'existing',quantity:3}],
 canAddMoreCards:()=>true,applyOverrideToInsertRow(){},Event,
 setTimeout(fn,ms){assert.equal(ms,7000);timer=fn;},clearTimeout(){timer=null;},
 document:{getElementById:()=>({dispatchEvent(){events++}})},
 sb:{from(table){return {select(){return this},eq(){return this},maybeSingle(){return {}},
 insert(row){assert.equal(table,'collection_items');writes.push(row);return this},single(){return result}}}}
};
vm.runInNewContext(src.slice(src.indexOf('function pbFinishBook'),src.indexOf('function pbMobileDetail')),mock);
const book=mock.pbFinishBook({},'pokemon',[
 {source:'tcgplayer',value:'2.50'},{source:'tcgplayer_1st_edition_holo',value:700},
 {source:'tcgplayer_holo',value:215,recorded_at:'2026-05-01'},
 {source:'tcgplayer_holo',value:199,recorded_at:'2026-04-01'}],true);
assert.equal(book.get('reverse_holo').value,null);
assert.equal(book.get('normal').value,2.5);
assert.equal(book.get('holo').value,215);
assert.equal(book.get('1st_edition_holo').value,700);
assert.equal(mock.pbFinishBook({prices:{usd_foil:'12'}},'magic',[]).get('foil').value,12);
const d={cardName:'Sample',apiCardId:'test',language:'KR',gameType:'pokemon'};
const insert=()=>mock.pbInsertCopy(d,'u','b','reverse_holo',2);
(async()=>{
 let state;
 const begin=()=>mock.pbStageAdd(insert,s=>state=s);
 let job=begin();
 job.cancel();await job.commit();assert.equal(state,'cancelled');assert.equal(writes.length,0);
 job=begin();await Promise.all([timer(),job.commit()]);assert.equal(job.cancel(),false);
 assert.equal(writes.length,1);assert.equal(state,'saved');assert.equal(events,1);
 assert.equal(mock.collectionItems[0].quantity,3);
 const row=writes[0];
 assert.equal(row.language,'KR');assert.equal(row.quantity,2);assert.equal(row.binder_id,'b');assert.equal(row.variant,'reverse_holo');
 mock.navigator.onLine=false;await begin().commit();assert.equal(state,'failed');
 mock.navigator.onLine=true;mock.currentUser.id='changed';await begin().commit();assert.equal(state,'failed');
 assert.equal(writes.length,1);mock.currentUser.id='u';
 result={status:403,error:{}};await begin().commit();assert.equal(state,'failed');
 result={status:0,error:{}};await begin().commit();assert.equal(state,'unknown');
 assert.equal(mock.collectionItems.length,2);assert.equal(events,1);
 console.log('Passed finish separation, timer, Undo, double submit, session, offline and failed writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
