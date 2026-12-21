const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync('pb-app.js','utf8');
let calls=0;
const ctx={sb:{rpc(_,params){
 calls++;
 assert.equal(params.p_prefix,'en-');
 return {select(){return this},limit(){return {data:[{id:'a'},{id:'b'}],count:params.p_set_code==='partial'?3:2}}}
}}};
vm.runInNewContext(src.slice(src.indexOf('function pbSetCounts'),src.indexOf('function pbEligibleStack')),ctx);
const row={user_id:'a',api_card_id:'a',id:'1',quantity:4};
const items=[row,{...row,variant:'holo'},{...row,is_ghost:true},{...row,api_card_id:'b',is_ghost:true},
 {...row,user_id:'other',api_card_id:'b'},{...row,language:'JA',api_card_id:'b'},{...row,api_card_id:'c',sold_offline:true},
 {...row,api_card_id:'c',game_type:'magic'},{...row,api_card_id:'c',product_type:'sealed'},{...row,api_card_id:'x'}];
assert.deepEqual({...ctx.pbSetCounts(['a','b','c','a'],items,'a','pokemon','EN')},{owned:1,wanted:1,total:3});
const payload=(uid,r=row)=>ctx.pbMemoryPayload(r,uid,'traded','  Weekend trade  ','2026-12-20');
assert.equal(payload('a').note,'Weekend trade');assert.equal(payload('a').acquired_date,'2026-12-20');
assert.equal(payload('b'),null);assert.equal(payload('a',{...row,is_ghost:true}),null);
const card={apiCardId:'a',setCode:'ABC',gameType:'pokemon',language:'EN'};
(async()=>{
 const [a,b]=await Promise.all([ctx.pbSetIds(card),ctx.pbSetIds(card)]);
 assert.equal(a.length,2);assert.equal(b.length,2);assert.equal(calls,1);
 assert.equal((await ctx.pbSetIds({...card,setCode:'partial'})).length,0);
 console.log('Passed set deduplication, wishlist overlap, account boundaries, memory payloads and incomplete set checks.');
})().catch(e=>{console.error(e);process.exitCode=1});
