const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const source=require('node:fs').readFileSync(require.resolve('../pb-admin.js'),'utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)+1));
const {window:w}=new JSDOM('<div id="adminPage"></div>',{runScripts:'outside-only'});
w.eval(part('function _pbInjectAdminMarkup','    async function loadVendorApplications')+
  part('function switchAdminTab','// ── Giveaways admin'));
w._pbInjectAdminMarkup();
const el=id=>w.document.getElementById(id);
const ago=min=>new Date(Date.now()-min*60000).toISOString();
let down=false,requests=0;
w.currentUser={id:1,is_admin:true};
w.fetch=async path=>{
  requests++;
  return {ok:!down,status:503,json:async()=>({ok:true,service:'pathbinder-discord-bot'})};
};
w.sb={
  from(table){
    const q={select(){return q},order(){return q},eq(){return q},limit(){return q},
      abortSignal(){return {data:[{recorded_at:ago(table==='card_prices'?3000:60)}]}}};
    return q;
  },
  rpc(){return {abortSignal:()=>down?{error:{}}:{data:[
    {job:'ebay-reconcile',finished_at:ago(40),outcome:'ok'},
    {job:'resolve-calls',finished_at:ago(10),outcome:'failed'},
    {job:'expire-grants',finished_at:ago(20),outcome:'partial'},
    {job:'discord-movers',finished_at:ago(15),outcome:'skipped'}
  ]}}}
};
(async()=>{
 w.switchAdminTab('adminSystem');await new Promise(setImmediate);
 assert.equal(requests,2);
 assert.equal(w.document.querySelectorAll('#phResults article').length,9);
 assert.equal(el('adminClearCollectionUsers').closest('details').open,false);
 assert.match(el('phStatus').textContent,/4 need attention · 1 unknown/);
 assert.match(el('phResults').textContent,/Overdue/);
 assert.match(el('phResults').textContent,/Skipped/);
 down=true;await w.loadSystemHealth();
 assert.match(el('phResults').textContent,/HTTP 503/);
 assert.match(el('phResults').textContent,/D6 migration/);
 assert.equal(el('phRun').disabled,false);
 const pending=w.loadSystemHealth();w.currentUser=null;await pending;
 assert.equal(el('phResults').textContent,'');
 await w.loadSystemHealth();assert.equal(requests,6);
 const record=require('../api/_lib/job-health');
 for(const [code,body,outcome] of [[200,{ok:true},'ok'],[200,{ok:true,errors:3},'partial'],
   [200,{ok:false,error:'private'},'failed'],[200,{ok:true,skipped:'none'},'skipped'],[502,{},'failed']]){
   let args,status;
   const finish=record({rpc:(name,p)=>{args=p;return {abortSignal:()=>({})}}},
     {status(c){status=c;return {json:data=>data}}},'resolve-calls');
   assert.equal(await finish(code,body),body);
   assert.equal(status,code);
   assert.deepEqual(args,{p_job:'resolve-calls',p_outcome:outcome});
 }
 const fallback=record({rpc(){throw Error('offline')}},{status:()=>({json:b=>b})},'expire-grants');
 assert.equal((await fallback(200,{ok:true})).ok,true);
 console.log('System health checks passed');
})().catch(e=>{console.error(e);process.exitCode=1});
