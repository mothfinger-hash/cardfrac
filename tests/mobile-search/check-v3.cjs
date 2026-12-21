// Synthetic records. No API connection.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync('pb-app.js','utf8');
const row={user_id:'user',id:'copy',binder_id:'main',game_type:'pokemon',language:'EN',api_card_id:'f5',variant:'normal',quantity:2,condition:'raw',is_ghost:false,sold_offline:false};
const d={apiCardId:'f5',gameType:'pokemon',language:'EN'};
let server={...row},writes=0,events=0;
const context={currentUser:{id:'user'},collectionItems:[{...row}],navigator:{onLine:true},canAddMoreCards:()=>true,
 Event,document:{getElementById:()=>({dispatchEvent(){events++}})},sb:{from(table){
 assert.equal(table,'collection_items');const filters={};
 return {update(v){this.changes=v;return this},eq(k,val){filters[k]=val;return this},is(k,val){filters[k]=val;return this},select(){return this},
 maybeSingle(){assert.equal(filters.user_id,'user');assert.equal(filters.id,'copy');
 if(Object.keys(filters).some(k=>(server[k]??null)!==filters[k]))return {data:null};
 Object.assign(server,this.changes);writes++;return {data:{id:'copy'}}}}}}};
vm.runInNewContext(src.slice(src.indexOf('function pbEligibleStack'),src.indexOf('function pbHistory(')),context);
const match=patch=>context.pbEligibleStack({...row,...patch},d,'user','main','normal');
assert(match({}));
for(const patch of [{language:'KR'},{condition:'PSA'},{grade_value:9},{cert_number:'123'},{is_ghost:true},
 {variant:'holo'},{purchase_price:1},{purchase_date:'2024-01-01'},{sold_offline:true},{binder_id:'b'},{user_id:'other'},{api_card_id:'f6'},{quantity:999}])assert(!match(patch));
const points=context.pbHistoryPoints([{recorded_at:'2026-01-01',recorded_value:12},{recorded_at:'bad',recorded_value:37},{recorded_at:'2026-01-15',recorded_value:2},{recorded_at:'2026-01-14',recorded_value:5},{recorded_at:'2026-01-13',recorded_value:null}],7,Date.parse('2026-01-16'));
assert.equal(points.length,2);assert.equal(points[0].y,5);
(async()=>{
 const inc=()=>context.pbIncreaseCopy(d,'user','main','normal',3,row);
 await inc();assert.equal(server.quantity,5);assert.equal(context.collectionItems[0].quantity,5);
 await assert.rejects(inc());assert.equal(writes,1);assert.equal(events,1);
 server={...row,is_ghost:true,amount_saved:12,savings_goal:50};
 const original={...server};
 const edit=changes=>context.pbPatchCopy('user',original,changes,['is_ghost','amount_saved','savings_goal']);
 await edit({amount_saved:26});assert.equal(server.amount_saved,26);
 await assert.rejects(edit({is_ghost:false,amount_saved:0}));assert.equal(server.is_ghost,true);
 context.currentUser.id='other';await assert.rejects(inc());assert.equal(writes,2);
 console.log('Passed stack eligibility, stale quantity and savings conflicts, session change and history range tests.');
})().catch(err=>{console.error(err);process.exitCode=1});
assert(src.includes("qty=form.querySelector('input[type=number]').valueAsNumber"));
