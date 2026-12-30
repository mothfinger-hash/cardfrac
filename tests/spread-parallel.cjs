// Run offline with Node. Exercise production OCR fan-out, inference permits,
// catalog gating, and review ordering with deterministic service delays.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const read=file=>require('node:fs').readFileSync(require.resolve('../'+file),'utf8');
const src=read('pb-scanner.js'), html=read('index.html');
function part(source,from,to){
  const a=source.indexOf(from),b=source.indexOf(to,a);
  assert(a>=0 && b>a,from);return source.slice(a,b);
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const ids=Array.from({length:9},(_,i)=>i);
async function simulate(spread,cores,fail=false){
  const counts=[0,0,0],peak=[0,0,0];
  let reviews=0,usage=0;
  async function service(stage,id,delay){
    peak[stage]=Math.max(peak[stage],++counts[stage]);
    await wait(delay);
    counts[stage]--;
    if(fail && ((stage===1 && id===1)||(stage===2 && id===3)))throw Error('test failure');
    return id;
  }
  const ctx=vm.createContext({
    setTimeout,clearTimeout,document:{getElementById:()=>({style:{}})},navigator:{onLine:true,hardwareConcurrency:cores},
    currentUser:{id:'test'},window:{_getClipEmbedding:id=>service(1,id,35)},
    _stitchForOcr:async id=>id,ocrCardText:id=>service(0,id,id%3===0?300:100),
    async lookup(id){await service(2,id,50);return [{id,name:'Test '+id}]},
    showToast(){},async pbScanQuota(type,use){assert.equal(type,'bulk');if(use)usage++;return true},checkBadge_scanner(){},renderMultiScanReview(){reviews++}
  });
  // Replace parsing/ranking and network only. Retain the actual finally block.
  vm.runInContext(part(src,'async function runMatch(dataURL, opts)','// Count the scan only now')+
    'return await lookup(dataURL);'+part(src,'} catch(err) {\n        console.error(\'[Scanner]\', err);\n        if (!silent)','// ── MULTI-SCAN')+
    part(src,'let _multiScanResults','// ── Candidate sheet')+'this.rows=()=>_multiScanResults;',ctx);
  const t=Date.now();
  await ctx.startMultiScanProcessing(ids,spread);
  const elapsed=Date.now()-t;
  assert.equal(usage,1);assert.equal(reviews,1);
  assert.equal(peak[0],spread?9:3);
  assert(peak[1]<=(spread?(cores>=8?3:cores>=4?2:1):3));
  assert(peak[2]<=3);
  assert.deepEqual(counts,[0,0,0]);
  ctx.rows().forEach((row,i)=>assert.equal(row.selectedMatch?.id,fail && (i===1||i===3)?undefined:i));
  if(spread)assert.equal(ctx.window._lastSpreadTimings.candidates,fail?7:9);
  console.log({spread,cores,fail,peak,elapsed,first:ctx.window._lastSpreadTimings?.firstMatchMs});
}
async function coldStart(){
  let attempts=0;
  const ctx=vm.createContext({
    setScanStatus(){},AutoProcessor:{async from_pretrained(){return {}}},
    CLIPVisionModelWithProjection:{async from_pretrained(){if(++attempts===1)throw Error('offline');return {}}}
  });
  vm.runInContext(part(html,'let clipProcessor = null;', 'async function getEmbedding(dataURL)'),ctx);
  const initial=await Promise.allSettled(ids.map(()=>ctx.loadClip()));
  assert(initial.every(r=>r.status==='rejected'));assert.equal(attempts,1);
  await Promise.all(ids.map(()=>ctx.loadClip()));assert.equal(attempts,2);
}
(async()=>{
  await coldStart();
  await simulate(false,4);
  await simulate(true,4);
  await simulate(true,2,true);
  await simulate(true,8);
})().catch(error=>{console.error(error);process.exitCode=1});
