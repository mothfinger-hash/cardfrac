const {JSDOM}=require('jsdom'),assert=require('node:assert/strict'),fs=require('node:fs');
const read=n=>fs.readFileSync(require.resolve('../'+n),'utf8');
const part=(src,a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)+1));
const {window:w}=new JSDOM('<div id="adminPage"></div>',{runScripts:'dangerously'});
const d=w.document,id=s=>d.getElementById(s),tick=()=>new Promise(setImmediate);
const when=days=>new Date(Date.now()+days*86400000).toISOString();
const grants=[{tier:'founding',user_id:'founder'},{tier:'shop',user_id:'soon',expires_at:when(3)},
 {tier:'vendor',user_id:'lapsed',expires_at:when(-1)},{tier:'enthusiast',invited_email:'test@example.com',invite_code:'private'}];
const apps=[{id:'old',user_id:'a',shop_name:'<img src=x>',shop_website:'javascript:bad()',submitted_at:when(-4),status:'pending'},
 {id:'new',user_id:'b',shop_name:'Harbor',submitted_at:when(-2),status:'pending'}];
const sets={profiles:[],vendor_applications:apps,beta_testers:grants,subsidiary_invites:[{claimed_at:when(-2),revoked_at:when(-1),code:'demo'}]};
let calls=0,fail=false,invites=0;
Object.assign(w,{currentUser:{id:'staff',is_admin:true},vendorApplications:[],showToast(){},confirm:()=>false,prompt:()=>null,
 adminInviteBetaTester:async()=>invites++,sb:{from(table){
  const q={select(){return q},is(){return q},in(){return q},order(){return q},limit(){return q},then(cb){return Promise.resolve(cb(fail?{error:{}}:{data:sets[table]}))}};
  return q;
 },async rpc(name,p){assert.equal(name,'pb_review_vendor');calls++;await tick();return {error:{code:'PGRST202'}}}
}});
w.eval(part(read('pb-app.js'),'var _BETA_TIER_SUFFIX','function _fmtBetaDate')+
 part(read('pb-admin.js'),'function _pbInjectAdminMarkup','    function renderAdmin()'));
(async()=>{
 w._pbInjectAdminMarkup();w.refreshVendorAccess();await tick();
 const panel=id('vendorApplicationsPanel');
 assert.equal(panel.querySelector('strong').textContent,'<img src=x>');
 assert(!panel.querySelector('img,a'));
 assert.deepEqual([...id('vaMetrics').querySelectorAll('strong')].map(n=>n.textContent),['2','2','1','1']);
 assert.match(id('adminSubsidiaryInvitesList').textContent,/Unclaimed 0 · Claimed 0 · Revoked 1/);
 panel.querySelector('.va-danger').click();panel.querySelector('.va-primary').click();assert.equal(calls,0);
 w.confirm=()=>true;panel.querySelector('.va-primary').click();panel.querySelector('.va-primary').click();
 await tick();await tick();assert.equal(calls,1);assert.equal(apps[0].status,'pending');
 id('vaMetrics').querySelector('[data-state=ending]').click();
 assert.match(id('vaGrantList').textContent,/soon/);assert.doesNotMatch(id('vaGrantList').textContent,/founder|lapsed/);
 w.vendorView('access','permanent');assert.match(id('vaGrantList').textContent,/founder/);
 w.vendorView('access','pending');assert.doesNotMatch(id('vaGrantList').textContent,/private/);
 id('vaSearch').value='no match';w.paintVendorAccess();assert.match(id('vaFeedback').textContent,/No matching/);
 w.confirm=()=>false;id('betaInviteEmailShop').value='draft@example.test';
 id('betaBodyShop').querySelector('button').click();assert.equal(invites,0);
 w.vendorView('applications','pending');fail=true;w.refreshVendorAccess();await tick();
 assert.match(id('vaFeedback').textContent,/unavailable/);assert.equal(id('betaInviteEmailShop').value,'draft@example.test');
 console.log('Vendor review, cancel, duplicate click, expired access, invite counts, search, errors and drafts passed');
})().catch(e=>{console.error(e);process.exitCode=1});
