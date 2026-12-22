// Exercise the shared session using the shipped adapters and fixed card data.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const read=file=>fs.readFileSync(require.resolve('../'+file),'utf8');
const app=read('pb-app.js'),html=read('index.html');
const helpers=app.slice(app.indexOf('function pbReviewDraft'),app.indexOf('(function mountScanReview'));
const ctx=vm.createContext({applyOverrideToInsertRow:r=>r});
vm.runInContext(app.slice(app.indexOf('function pbFinishBook'),app.indexOf('function pbStageAdd'))+helpers,ctx);
const card=Object.freeze({id:'en-1',name:'Night Shift',set:{name:'Night City',id:'n'},
  number:'001',rarity:'Rare',images:{small:'/night.webp'},
  tcgplayer:{prices:{normal:{market:15},reverseHolofoil:{market:22}}}});
const book=ctx.pbFinishBook(card,'pokemon',[],true);
const entry=ctx.pbQueueCatalog(card,{game:'pokemon',lang:'EN'},book);
const scan=Object.freeze({id:card.id,name:card.name,game_type:'pokemon',
  image_url:'data:image/jpeg;base64,private',matches:[card],thumb:'camera',_scanCapturedDataUrl:'private'});
const single=ctx.pbQueueItem(scan,'Scan');
const multi=ctx.pbQueueItem(scan,'Multi Scan',{qty:3,binder:'other'});
const manual=ctx.pbQueueItem({name:'Custom',game_type:'magic'},'Manual',{ghost:true});
const drafts=[entry,single,multi,manual];
assert.doesNotMatch(JSON.stringify(drafts),/camera|private|matches/);
const owned=[{api_card_id:card.id,quantity:2,language:'EN'},{api_card_id:card.id,quantity:7,language:'JA'}];
let s=ctx.pbReviewSummary(drafts,owned);
assert.equal(s.count,5);
assert.equal(s.ghosts,1);
assert.equal(s.value,15);
assert.equal(s.missing,4);
assert.equal(s.lines[2].copies,2);
assert.equal(s.lines[2].existing,2);
entry.variant='reverse_holo';
single.included=false;
s=ctx.pbReviewSummary(drafts,owned);
assert.equal(s.lines[2].copies,0);
assert.equal(s.lines[0].existing,0);
assert.equal(s.value,22);
const binders=[{id:'base'},{id:'other'}];
const rows=ctx.pbReviewRows(drafts,'owner','base',binders);
assert.equal(rows.length,3);
assert.equal(rows[0].language,'EN');
assert.equal(rows[0].rarity,'Rare');
assert.equal(rows[0].set_code,'n');
assert.equal(rows[0].binder_id,'base');
assert.equal(rows[1].binder_id,'other');
assert.equal(rows[1].quantity,3);
assert.equal(rows[2].api_card_id,null);
assert.equal(rows[2].language,'EN');
assert.deepEqual(Object.keys(rows[0]),Object.keys(rows[2]));
assert.equal(rows[2].is_ghost,true);
assert.ok(rows.every(r=>r.user_id==='owner'));
entry.condition='psa';
assert.throws(()=>ctx.pbReviewRows(drafts,'owner','base',binders),/grade/);
entry.grade='9.5';
assert.equal(ctx.pbReviewRows(drafts,'owner','base',binders)[0].grade_value,9.5);
assert.equal(ctx.pbReviewSummary(drafts,owned).value,0);
for(const id of ['pbSession','pbBatch','pbBatchManual','pbBatchQuick','pbBatchManualButton','aqList','aqSummary','aqActions'])
  assert.equal(html.split('id="'+id+'"').length,2,id);
console.log('Passed mixed session metadata, capture exclusions, pricing, duplicates, languages, grades and selected-only rows.');
