// Offline geometry and scheduler regressions. No collector photos or API calls.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const src=require('node:fs').readFileSync(require.resolve('../pb-scanner.js'),'utf8');
const elements=new Map();
const document={getElementById(id){
  if(!elements.has(id))elements.set(id,{style:{},replaceChildren(){}});
  return elements.get(id);
}};
let slots=0, peak=0, sessions=0, reviews=0, badges=0;
const active=new Map();
const ctx=vm.createContext({
  document,
  currentUser:{id:'test'},showToast(){},async pbScanQuota(type,use){assert.equal(type,'bulk');if(use)sessions++;return true},
  checkBadge_scanner(){badges++},
  renderMultiScanReview(){reviews++},
  runMatch(i,opts){
    assert.equal(opts.silent,true);
    peak=Math.max(peak,++slots);
    return new Promise((resolve,reject)=>active.set(i,()=>{
      active.delete(i); slots--;
      if(i===4)reject(Error('transient'));
      else resolve([{name:'Card '+i,id:i}]);
    }));
  }
});
vm.runInContext(src.slice(src.indexOf('let _multiScanResults'),src.indexOf('// ── Candidate sheet'))+
  'this.results=()=>_multiScanResults;',ctx);
const w=650,h=804,rgba=new Uint8Array(w*h*4);
// Approximate sleeve margins, glare and perspective with blank synthetic frames.
const boxes=[[59,32,222,248],[236,34,399,249],[409,34,578,250],
  [51,270,222,500],[241,267,405,495],[417,267,589,497],
  [42,520,220,772],[234,517,414,773],[424,518,603,767]];
const detect=()=>ctx.spreadFrames(rgba,w,h,3,3);
assert.equal(detect(),null);
for(const [l,t,r,b] of boxes) {
  for(let y=t;y<b;y++)for(let x=l;x<r;x++) {
    if(x<60 && y>265 && y<366)continue;
    if(Math.min(x-l,r-x,y-t,b-y)<10)rgba.set([200,164,70,255],4*(y*w+x));
  }
}
const frames=detect();
assert.equal(frames?.length,9);
boxes.forEach(([l,t,r,b],i)=>{
  const [x,y,u,v]=frames[i];
  assert(x<=l && y<=t && u>=r && v>=b && u-x<r-l+18 && v-y<b-t+18);
});
assert.equal(ctx.spreadFrames(rgba,w,h,2,3),null);
rgba.fill(0,0,260*w*4);
assert.equal(detect(),null);
async function test(){
  const job=ctx.startMultiScanProcessing(boxes.map((_,i)=>i));
  await new Promise(setImmediate);
  assert.deepEqual([...active.keys()],[0,1,2]);
  for(const i of [1,3,4,0,6,7,5,8,2]){
    assert(active.has(i),'next slot should start before slow peer completes');
    active.get(i)();
    await new Promise(setImmediate);
  }
  await job;
  assert.equal(peak,3);assert.equal(sessions,1);assert.equal(reviews,1);assert.equal(badges,9);
  ctx.results().forEach((row,i)=>assert.equal(row.selectedMatch?.id,i===4?undefined:i));
  assert.equal(elements.get('msProgressBar').style.width,'100%');
  console.log('Passed 3x3 frames, fallback, rolling concurrency, failure isolation and review order');
}
test().catch(e=>{console.error(e);process.exitCode=1});

// Non-yellow gallery. Vary the backing and use high-contrast internal art
// so a detector that follows only the printed frame will miss the corners.
for(const bordered of [true,false]){
  for(let i=0;i<w*h;i++){
    const v=30+Math.floor((i%w)*.07);
    rgba.set([v,v,v,255],4*i);
  }
  boxes.forEach(([l,t,r,b],idx)=>{
    for(let y=t;y<b;y++)for(let x=l;x<r;x++){
      const edge=Math.min(x-l,r-x,y-t,b-y);
      const frame=[[8,8,8],[240,245,249],[16,138,220]][idx%3];
      const art=[135+(x+y)%100,180+(x%64),160+y%60];
      rgba.set(bordered && edge<8 ? frame : art,4*(y*w+x));
    }
  });
  const tiles=detect();
  assert.equal(tiles?.length,9);
  tiles.forEach(([x,y,u,v],i)=>{
    const [l,t,r,b]=boxes[i];
    assert(x<=l && y<=t && u>=r && v>=b,'crop covers slot '+i);
    assert(u-x<(r-l)*1.3 && v-y<(b-t)*1.25);
  });
}
