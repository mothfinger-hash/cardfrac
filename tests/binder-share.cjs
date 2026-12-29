const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm');
const {preview,slots}=require('../api/_lib/binder-preview');
const share=require('../api/share');
const id='2ff44592-b3aa-44aa-b54f-1959694a3c98';
const queries=[];
process.env.SUPABASE_URL='https://example.invalid';
process.env.SUPABASE_ANON_KEY='anon';
process.env.SUPABASE_SERVICE_KEY='private';
global.fetch=async(url,opts)=>{
  const path=new URL(url), q=path.searchParams;
  queries.push(path);
  assert.equal(opts.headers.apikey,'anon');
  const table=path.pathname.split('/').pop();
  let result;
  if(table==='public_profiles_display')result=[{id:'owner',username:'moth'}];
  if(table==='binders'){
    assert.equal(q.get('user_id'),'eq.owner');
    result=q.get('id')==='eq.'+id?[{name:'Found & <friends>',page_art:{'2x2:1':{
      regions:[{pockets:[0,1],url:'art'}],blanks:[3]}}}]:[];
  }
  if(table==='collection_items'){
    assert.equal(q.get('user_id'),'eq.owner');assert.equal(q.get('is_ghost'),'eq.false');
    assert(!q.get('select').includes('price'));
    result=[{card_image_url:'first'}];
  }
  return Response.json(result,{headers:{'content-range':'0-0/9'}});
};
async function page(query){
  let html;
  await share({url:'/api/share?'+query},{setHeader(){},status(){return this},send(body){html=body}});
  return html;
}
async function run(){
  const query='type=collection&u=moth&b='+id+'&view=3x3';
  const html=await page(query);
  assert(html.includes('Found &amp; &lt;friends&gt; by @moth'));
  assert(html.includes('9 cards · 3 × 3 binder'));
  assert(html.includes('https://pathbinder.gg/b/moth?b='+id+'&amp;view=3x3'));
  assert(html.includes('location.replace("https://pathbinder.gg/?binder=moth&b='+id+'&view=3x3")'));
  const image=html.match(/property="og:image" content="([^"]+)"/)[1];
  assert(html.includes('name="twitter:image" content="'+image+'"'));
  const params=new URL(image.replaceAll('&amp;','&')).searchParams;
  assert.equal(params.get('b'),id);assert.equal(params.get('view'),'3x3');
  const data=await preview('moth',id,'2x2',true);
  assert.deepEqual(slots(data).map(s=>s.src),['art','art','first',undefined]);
  const cards=queries.at(-1).searchParams;
  assert.equal(cards.get('limit'),'4');assert.equal(cards.get('binder_id'),'eq.'+id);
  assert.equal(cards.get('order'),'sort_order.asc.nullslast,created_at.asc');
  assert.equal(slots(await preview('moth',id,'1x1',true)).length,1);
  assert.equal(await preview('moth',id.replace(/^2/,'3'),'3x3'),null);
  const seen=queries.length;
  assert.equal(await preview('moth','bad-id','3x3'),null);
  assert((await page('type=invite&code=abc')).includes('/?invite=abc'));
  assert.equal(queries.length,seen);
  assert((await page('type=collection&u=moth')).includes('Collection by @moth'));
  global.fetch=async()=>{throw Error('offline')};
  assert((await page(query)).includes('/?binder=moth&b='+id+'&view=3x3'));
  const src=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
  for(const variable of ['SUPABASE_ANON_KEY','SUPABASE_PUBLISHABLE_KEY','VITE_SUPABASE_ANON_KEY'])delete process.env[variable];
  let requests=0;
  global.fetch=async(url,{headers})=>{
    requests++;
    assert.equal(headers.apikey,src.match(/const SUPABASE_ANON_KEY = '(sb_publishable_[^']+)'/)[1]);
    assert(src.includes(new URL(url).origin));
    return {ok:false};
  };
  await preview('moth',id,'3x3');
  assert.equal(requests,0); // Never forward the public fallback to a different project.
  delete process.env.SUPABASE_URL;
  await preview('moth',id,'3x3');
  assert.equal(requests,1);
  const start=src.indexOf('function getShareUsername()');
  const ctx={window:{location:{origin:'capacitor://localhost'}},currentUser:{username:'moth'},
    binders:[{id,name:'Found'}],currentBinderId:id,binderView:'3x3',_isNativeApp:()=>true,
    _pbShare:payload=>{ctx.sent=payload}};
  vm.runInNewContext(src.slice(start,src.indexOf('// ── Public binder renderer',start)),ctx);
  ctx.copyShareLink();
  assert.equal(ctx.sent.url,'https://pathbinder.gg/b/moth?b='+id+'&view=3x3');
  assert.equal(ctx.sent.text,undefined);
  console.log('Passed binder share metadata, ownership, art slots, routing, native link and fallback');
}
run().catch(e=>{console.error(e);process.exitCode=1});
