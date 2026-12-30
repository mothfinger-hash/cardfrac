// Exercise the actual admin markup and handlers without contacting Supabase.
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const source=require('node:fs').readFileSync(require.resolve('../pb-admin.js'),'utf8');
function part(a,b){
  const i=source.indexOf(a),j=source.indexOf(b,i+1);
  assert.ok(i>=0 && j>i,a);
  return source.slice(i,j);
}
const {window:w}=new JSDOM('<main id="adminPage"></main>',{runScripts:'dangerously'});
const get=id=>w.document.getElementById(id);
const tick=()=>new Promise(setImmediate);
const calls=[],messages=[];
let failed=false;
const rows={
  card_reports:[{id:1,api_card_id:'abc',description:'<img>',status:'dismissed'}],
  catalog_image_contributions:[{id:2,catalog:{name:'A',image_url:'https://example.com/a'},image_url:'https://example.com/b'}],
  card_prices:[{catalog_id:1,value:10},{catalog_id:2,value:100}],
  catalog:[{id:1,name:'Ratio',current_value:100,pricecharting_id:3},{id:2,name:'Gap',current_value:500,pricecharting_id:4}]
};
const sb={
  rpc(name,args){calls.push({name,args});return {data:true};},
  from(table){
    const call={table,where:{}};
    const q={
      select(){return q},order(){return q},limit(){return q},in(){return q},range(){return q},gt(){return q},
      eq(k,v){call.where[k]=v;return q},is(k,v){return q.eq(k,v)},
      update(){call.write=true;return q},upsert(){call.save=true;return q},maybeSingle(){return {data:null}},
      then(ok,bad){
        calls.push(call);
        const data=call.write?[]:call.save?[{}]:rows[table];
        return Promise.resolve(failed?{error:Error('offline')}:{data}).then(ok,bad);
      }
    };
    return q;
  }
};
Object.assign(w,{sb,currentUser:{id:'admin',is_admin:true},showToast:t=>messages.push(t),
  _escHtml:String,_setProcessingText:(n,t)=>n.textContent=t,confirm:()=>false,prompt:()=> '  ',fetch:async()=>({ok:false})});
w.HTMLElement.prototype.scrollIntoView=function(){};
w.eval(part('function _pbInjectAdminMarkup','    async function loadVendorApplications')+
  part('function switchAdminTab','// ── Giveaways admin')+part('function openAdminQueue','let pbInsightTicket')+
  part('    let photoTicket','    // ─── Community Layout Reports')+part('    var _adminCardReportsCache','let reportTicket'));
w._pbInjectAdminMarkup();
(async()=>{
  await w.adminLoadCardReports('dismissed');
  assert.equal(calls.at(-1).where.status,'dismissed');
  assert.match(get('adminCardReportsList').textContent,/Reopen/);
  assert.equal(get('adminCardReportsList').querySelector('img'),null);
  await w.adminOpenCardOverrideEditor('abc',1);
  get('ovName').value='Correct name';
  get('cdSave').click();await tick();
  assert.match(messages.at(-1),/Report update unconfirmed/);
  assert.equal(calls.find(c=>c.write).where.status,'open');
  w.openAdminQueue('adminContributionQueue');await tick();
  const photos=get('adminContributionQueue');
  assert.equal(photos.closest('[data-card-pane]').hidden,false);
  assert.equal(photos.querySelectorAll('img').length,2);
  const [replace,reject]=photos.querySelectorAll('button');
  replace.click();reject.click();await tick();
  assert.ok(!calls.some(c=>c.name));
  w.prompt=()=> '  glare  ';reject.click();await tick();
  assert.equal(calls.find(c=>c.name).args.p_reason,'glare');
  w.cardDataView('prices');
  await w.renderAdminPriceMismatch();
  const box=get('adminPriceMismatchList'),count=calls.length;
  assert.equal(box.querySelector('strong').textContent,'Ratio');
  get('cdSort').value='gap';w.paintPriceAudit();
  assert.equal(box.querySelector('strong').textContent,'Gap');
  get('adminPmThreshold').value='6';w.paintPriceAudit();
  assert.equal(box.querySelectorAll('article').length,1);
  box.querySelector('button').click();await tick();
  assert.equal(calls.length,count);
  w.confirm=()=>true;box.querySelector('button').click();await tick();
  assert.equal(calls.at(-1).where.current_value,100);
  assert.match(messages.at(-1),/unconfirmed/);
  assert.ok(box.querySelector('article'));
  failed=true;await w.renderAdminPriceMismatch();
  assert.match(box.textContent,/Check incomplete/);
  assert.equal(get('cdRun').disabled,false);
  console.log('Admin card data passed');
})().catch(e=>{console.error(e);process.exitCode=1});
