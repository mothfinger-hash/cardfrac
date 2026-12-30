// Run the handlers with no network, side effects or real credentials.
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const jobs=require('../vercel.json').crons.filter(c=>c.path.endsWith('-cron'));
(async()=>{
 assert.equal(jobs.length,5);
 for(const {path} of jobs){
   const job=path.slice(5,-5);
   let written=[],status;
   const sb={rpc(name,args){
     if(name==='pb_record_job')return {abortSignal(){written.push(args);return {}}};
     return Promise.resolve({data:[]});
   }};
   const modules={
     '@supabase/supabase-js':{createClient:()=>sb},
     './_lib/ebay':{isConfigured:()=>false},
     './_lib/push':{},
     './_lib/job-health':require('../api/_lib/job-health')
   };
   const context={module:{exports:{}},require:id=>modules[id],console,
     process:{env:{CRON_SECRET:'test',MOVERS_CRON_SECRET:'test',DISCORD_MOVERS_WEBHOOK_URL:'mock'}}};
   vm.runInNewContext(fs.readFileSync(require.resolve('..'+path+'.js'),'utf8'),context);
   const res={setHeader(){},status(n){status=n;return this},json(body){return body}};
   const run=context.module.exports;
   await run({headers:{},query:{}},res);
   assert.equal(status,401,job);assert.equal(written.length,0);
   const body=await run({headers:{authorization:'Bearer test'},query:{secret:'test'}},res);
   assert.equal(status,200,job);assert.equal(body.ok,true,job);
   assert.deepEqual(written,[{p_job:job,p_outcome:body.skipped?'skipped':'ok'}]);
 }
 console.log('All scheduled job handlers passed');
})().catch(e=>{console.error(e);process.exitCode=1});
