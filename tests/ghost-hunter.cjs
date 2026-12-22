const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
const listing={id:'a',name:'Moth',apiCardId:'m',variant:'foil',condition:'LP',list_price:25,status:'active',seller_id:'other'};
const item={card_name:'Moth',api_card_id:'m',variant:'foil'};
const rows=[listing,...[{variant:'normal'},{seller_id:'me'},{status:'sold'}].map((x,i)=>({...listing,id:i+1,...x}))];
const ctx=vm.createContext({window:{_followingIds:new Set(['friend'])},currentUser:{id:'me'},listings:[],mapListing:r=>r,
  sb:{from(){return this},select(){return this},eq(){return this},in(){return this},neq(){return {data:rows}}}});
vm.runInContext(src.slice(src.indexOf('function _ghGhostAgeDays'),src.indexOf('window.openGhostHunter =')),ctx);
(async()=>{
  const state={};
  assert.deepEqual(Array.from(await ctx._ghFindMatches(item,state)),[listing]);
  assert(!state.cached);
  ctx.sb.neq=()=>({error:true});
  assert.equal((await ctx._ghFindMatches(item,state)).length,1);
  assert(state.cached);
  const fallback={};
  await ctx._ghFindMatches({card_name:'Moth'},fallback);
  assert(fallback.cached);
  await assert.rejects(ctx._ghFindFollowedOwners(item),/Cannot check/);
  const offers=[listing,{...listing,list_price:0},{...listing,condition:'NM',list_price:30}];
  assert.deepEqual(ctx._ghFilterOffers(offers,'25','LP'),[listing]);
  assert.equal(ctx._ghFilterOffers(offers,'24.99','').length,0);
  assert.equal(ctx._ghFilterOffers(offers,'','NM').length,1);
  assert.equal(ctx._ghFilterOffers(offers,'','').length,3);
  assert.equal(ctx._ghFilterOffers([{condition:'NM',conditionUnknown:true}],'','NM').length,0);
  console.log('Ghost Hunter checks passed');
})().catch(e=>{console.error(e);process.exitCode=1});
