// Offline scanner contract tests. Real Multi Scan orchestration with a fixed
// recognizer output. No credentials, camera, OCR requests or database needed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const read=file=>fs.readFileSync(require.resolve('../'+file),'utf8');
const scanner=read('pb-scanner.js'), app=read('pb-app.js'), html=read('index.html');
function part(source,start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i+1);
  assert.ok(i>=0 && j>i,start);
  return source.slice(i,j);
}
const core=app.slice(app.indexOf('// Multi Scan session review.'));
assert.ok(core.includes('function pbReviewDraft'));
assert.doesNotMatch(core,/\b(?:runMatch|captureAndMatch|incrementUsage|fetch|scanFromAddCard)\s*\(/);
assert.equal((core.match(/sb\.from\(/g)||[]).length,1);
assert.match(html,/id="msAddBtn" onclick="bulkAddMultiScan\(\)"/);
assert.match(html,/id="acMobScanInput"[^>]+onchange="scanFromAddCard\(this\)"/);
assert.match(html,/onclick="openMultiScan\(\)">Multi Scan/);
assert.match(html,/onclick="openManualAddModal\(\)">Manual/);
const nodeMap=new Map();
const document={getElementById(id){
  if (!nodeMap.has(id)) nodeMap.set(id,{style:{},value:''});
  return nodeMap.get(id);
}};
let opened=0, bulk=0, scans=0, badges=0, allowed=false, limit=1;
const a=Object.freeze({id:'A',name:'First',_exact:true,game_type:'pokemon',has_reverse_holo:true});
const b=Object.freeze({id:'B',name:'Second',similarity:0.91,game_type:'mtg'});
const c=Object.freeze({id:'C',name:'Third',_ocr:true});
const outputs=[Object.freeze([a,b,c]),Object.freeze([b,c]),Object.freeze([]),Object.freeze([a])];
const ctx=vm.createContext({
  currentUser:{id:'review'},currentBinderId:'shelf',document,
  tierAtLeast:()=>allowed,bulkSessionLimit:()=>limit,getUsageCount:()=>bulk,
  openPricingModalWithPromo(){},openModal(id){assert.equal(id,'multiScanModal');opened++},openPricingModal(){},openShopIntake(){},showToast(){},populateBinderDropdown(){},
  applyOverrideToInsertRow:r=>r,checkBadge_scanner(){badges++},
  async pbScanQuota(type,use){assert.equal(type,'bulk');if(use)bulk++;return true;},
  async runMatch(index,opts){scans++;assert.equal(opts.silent,true);return outputs[index];},
  setTimeout,clearTimeout
});
vm.runInContext(part(scanner,'let _multiScanResults','async function bulkAddMultiScan')+
  part(core,'function pbReviewDraft','(function mountScanReview')+
  part(app,'function pbStageAdd','async function pbInsertCopy')+
  'this.results=()=>_multiScanResults;',ctx);
async function run(){
  ctx.openMultiScan();
  assert.equal(scans,0);
  assert.equal(bulk,0);
  assert.equal(opened,0);
  allowed=true;
  limit=0;
  ctx.openMultiScan();
  assert.equal(opened,0);
  limit=1;
  ctx.openMultiScan();
  assert.equal(opened,1);
  await ctx.startMultiScanProcessing([0,1,2,3]);
  const matches=ctx.results();
  const drafts=matches.map(r=>ctx.pbReviewDraft(r));
  for (let i=0;i<4;i++){
    assert.equal(matches[i].matches,outputs[i]);
    assert.equal(drafts[i].match,outputs[i][0]||null);
  }
  assert.equal(scans,4);assert.equal(bulk,1);assert.equal(badges,4);
  const collection=[{api_card_id:'A',quantity:2,current_value:10},
    {api_card_id:'A',quantity:4,is_ghost:true},{api_card_id:'A',sold_offline:true}];
  drafts[0].qty=3;
  drafts[0].binder='other';
  drafts[1].ghost=true;
  drafts[1].qty=0;
  let summary=ctx.pbReviewSummary(drafts,collection);
  assert.equal(summary.value,40);
  assert.equal(summary.lines[3].existing,2);
  assert.equal(summary.lines[3].copies,3);
  assert.equal(summary.unmatched,1);
  assert.equal(summary.ghosts,1);
  drafts[0].variant='reverse_holo';
  summary=ctx.pbReviewSummary(drafts,collection);
  assert.equal(summary.missing,3);
  assert.equal(summary.lines[3].copies,0);
  const binders=[{id:'shelf'},{id:'other'}];
  const rows=ctx.pbReviewRows(drafts,'review','shelf',binders);
  assert.equal(rows.length,3);
  assert.equal(rows[0].binder_id,'other');
  assert.equal(rows[0].variant,'reverse_holo');
  assert.equal(rows[0].quantity,3);
  assert.equal(rows[1].is_ghost,true);
  assert.equal(rows[1].quantity,1);
  assert.equal(rows[1].binder_id,'shelf');
  assert.throws(()=>ctx.pbReviewRows(drafts,'review','shelf',[]),/binder/);
  assert.throws(()=>ctx.pbReviewRows([{...drafts[0],qty:0}],'review','',binders),/copies/);
  ctx.confirmMsSheetPick(0,1,'scan');
  const changed=ctx.pbReviewDraft(matches[0],drafts[0]);
  assert.equal(changed.match,b);
  assert.equal(changed.qty,3);
  assert.equal(changed.binder,'other');
  assert.equal(changed.variant,'normal');
  assert.equal(matches[0].matches,outputs[0]);
  matches[2]._searchResults=[c];
  ctx.confirmMsSheetPick(2,0,'search');
  assert.equal(matches[2].selectedMatch,c);
  ctx.renderMultiScanReview();
  assert.equal(scans,4);assert.equal(bulk,1);assert.equal(badges,4);
  let writes=0;
  const job=ctx.pbStageAdd(async()=>writes++,()=>{});
  job.cancel();await job.commit();assert.equal(writes,0);
  const job2=ctx.pbStageAdd(async()=>writes++,()=>{});
  await Promise.all([job2.commit(),job2.commit()]);assert.equal(writes,1);
  console.log('Passed scan counts, ranked alternatives, manual corrections, duplicates, value, save payload and undo.');
}
run().catch(err=>{console.error(err);process.exitCode=1;});
