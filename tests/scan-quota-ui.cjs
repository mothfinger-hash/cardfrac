const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{JSDOM}=require('jsdom');
const read=name=>fs.readFileSync(require.resolve('../'+name),'utf8');
const part=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const app=read('pb-app.js'),admin=read('pb-admin.js'),scanner=read('pb-scanner.js');
const {window:w}=new JSDOM('<section></section><div id="msSpreadPicker"></div><div id="msProgressView"></div><div id="msProgressStatus"></div><div id="msProgressBar"></div><div id="msProgressList"></div>',{runScripts:'outside-only'});
const document=w.document,host=document.querySelector('section');
const calls=[],ctx=vm.createContext({document,currentUser:{id:'a'},crypto:w.crypto,showToast(){},
 sb:{async rpc(name,p){
  calls.push({...p});
  if(calls.length===1)throw Error('lost response');
  return {data:{remaining:0,accepted:true}};
 }}});
vm.runInContext(part(app,'function pbReceiptId','// ── Per-tier limits')+part(scanner,'let _multiScanResults','// ── Candidate sheet'),ctx);
(async()=>{
 assert.equal(await ctx.pbScanQuota('scan',true,'a',assert.fail),true);
 assert.equal(calls.length,2);
 assert.ok(calls[0].p_request);assert.equal(calls[0].p_request,calls[1].p_request);
 assert.equal(await ctx.pbScanQuota('scan',false,'a',()=>{}),false);
 ctx.sb.rpc=async()=>({error:{code:'42501'}});
 assert.equal(await ctx.pbScanQuota('bulk',true,'a',()=>{}),false);
 vm.runInContext("_msSpreadDataURL='photo';cropImageGrid=async()=>[1,2,3]",ctx);
 await ctx.processSpreadGrid(3,3);
 assert.equal(document.querySelector('#msSpreadPicker').style.display,'block');
 assert.equal(document.querySelector('#msProgressView').style.display,'none');
 ctx.sb.rpc=async()=>{ctx.currentUser.id='b';return {data:{remaining:99,accepted:true}}};
 assert.equal(await ctx.pbScanQuota('scan',true,'a',assert.fail),false);
 let saved=0,refreshed=0;
 Object.assign(w,{currentUser:{id:'admin',is_admin:true},confirm:()=>false,showToast(){},pbReceiptId:()=>w.crypto.randomUUID(),
   sb:{async rpc(name,p){
    assert.equal(p.p_account,'a');
    if(!p.p_op)return {data:{kind:p.p_kind,base:p.p_kind==='scan'?100:0,remaining:5,bonus:0,used:95,period:'2026-12-01',resets:'2027-01-01'}};
    assert.equal(p.p_op,'reset');assert.equal(p.p_expected,95);assert.equal(p.p_amount,0);
    saved++;return {data:{accepted:true,remaining:100}};
   }}});
 w.eval(part(admin,'let directoryRequest','function resetDirectory'));
 await w.loadStaffScans(host,{id:'a'},'Fern',0,(parent,tag,text)=>{
  const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;
 },()=>refreshed++);
 assert.match(host.textContent,/High usage/);
 assert.equal(host.querySelectorAll('form').length,1);
 const form=host.querySelector('form'),select=form.querySelector('select');
 select.value='reset';select.onchange();
 form.querySelector('input[placeholder]').value='Support case';
 form.requestSubmit();assert.equal(saved,0);
 w.confirm=()=>true;form.requestSubmit();form.requestSubmit();
 await new Promise(setImmediate);
 assert.equal(saved,1);assert.equal(refreshed,1);
 console.log('Passed receipt retry, cap, failed crop debit, account switch and staff confirmations');
})().catch(e=>{console.error(e);process.exitCode=1});
