const assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const admin=fs.readFileSync(require.resolve('../pb-admin.js'),'utf8');
const section=(a,b)=>admin.slice(admin.indexOf(a),admin.indexOf(b,admin.indexOf(a)+1));
const {window:w}=new JSDOM('<div id="adminPage"></div>',{runScripts:'outside-only'});
const doc=w.document,el=id=>doc.getElementById(id);
const calls=[],user={id:'001',username:'<b>collector</b>',email:'fern@example.test'};
let finish;
Object.assign(w,{currentUser:{id:'admin',is_admin:true},confirm:()=>false,showToast(){},sb:{async rpc(name,args){
 if(name==='pb_scan_allowance') return {error:{code:'PGRST202'}};
 calls.push([name,args]);
 if(args.p_query==='old')return new Promise(resolve=>{finish=resolve});
 if(args.p_query)return {data:[user]};
 if(args.p_action)return {data:null};
 return {data:{cards:2,binders:1,listings:3,sales:1,history:[{detail:'<img src=x>',author:'A',action:'note',recorded:Date.now()}]}};
}}});
w.HTMLElement.prototype.scrollIntoView=function(){};
w.eval(section('function _pbInjectAdminMarkup','    async function loadVendorApplications')+
 section('function switchAdminTab','// ── Giveaways admin')+
 section('function openAdminQueue','// ── Price Mismatch Audit')+
 section('let directoryRequest','// ─── Admin: Suspended listings'));
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
(async()=>{
 w._pbInjectAdminMarkup();w.openAdminQueue('staffDirectory');
 assert.ok(el('adminModeration').classList.contains('active'));
 const field=el('adminUserSearch'),results=el('adminUserResults');
 field.value='old';const pending=w.searchAdminUsers();field.value='fern';await w.searchAdminUsers();
 finish({data:[]});await pending;
 assert.equal(results.querySelector('summary strong').textContent,'@'+user.username);
 results.querySelector('details').open=true;await tick();
 assert.equal(results.querySelectorAll('img,b').length,0);
 const invite=el('betaInviteEmailEnthusiast');
 invite.value='another@example.test';results.querySelector('.staff-profile button').click();
 assert.equal(invite.value,'another@example.test');
 results.querySelector('textarea').value='test note';results.querySelector('.staff-danger').click();
 assert.equal(calls.length,3);
 results.querySelector('.staff-actions button').click();await tick();
 assert.equal(calls[3][1].p_action,'note');
 w.confirm=()=>true;results.querySelector('.staff-profile button').click();assert.equal(invite.value,user.email);
 w.resetDirectory();assert.equal(invite.value,'');assert.equal(results.textContent,'');
 let fallbackCalls=0,moderated=null;
 w.sb.from=table=>{assert.equal(table,'profiles');fallbackCalls++;return {
   select(){return this},or(filter){assert.ok(filter.includes('username.ilike."%fern%"'));return this},
   limit(){return {data:[user]}}
 }};
 field.value='fern';w.sb.rpc=async()=>({error:{code:'42501'}});
 await w.searchAdminUsers();assert.equal(fallbackCalls,0);
 w.sb.rpc=async(name,args)=>{
   if(name==='pb_staff_directory')return {error:{code:'PGRST202'}};
   moderated={name,...args};return {};
 };
 w.loadSuspendedListings=()=>{};
 await w.searchAdminUsers();assert.equal(fallbackCalls,1);
 results.querySelector('details').open=true;await tick();
 assert.equal(results.querySelectorAll('.staff-actions button').length,1);
 assert.ok(!results.textContent.includes('Save private note'));
 results.querySelector('textarea').value='example reason';results.querySelector('.staff-danger').click();await tick();
 assert.deepEqual(moderated,{name:'admin_set_user_banned',p_user_id:'001',p_banned:true,p_reason:'example reason'});
 user.is_banned=true;await w.searchAdminUsers();
 results.querySelector('details').open=true;await tick();
 results.querySelector('textarea').value='example appeal';results.querySelector('.staff-danger').click();await tick();
 assert.equal(moderated.p_banned,false);assert.equal(moderated.p_reason,null);
 w.close();console.log('Directory search races, safe text, notes, cancel, invite draft and cleanup passed');
})().catch(e=>{console.error(e);process.exit(1)});
