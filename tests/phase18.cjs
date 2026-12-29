// Run with node tests/phase18.cjs and jsdom. No network or real accounts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const read = file => fs.readFileSync(require.resolve('../'+file),'utf8');
const html = read('index.html'), src = read('pb-app.js');
function part(start,end,source=src) {
  const i=source.indexOf(start), j=source.indexOf(end,i+1);
  assert(i>=0 && j>i,start);
  return source.slice(i,j);
}
const {window:w}=new JSDOM(html,{url:'https://test.invalid',runScripts:'outside-only',pretendToBeVisual:true});
const doc=w.document, byId=id=>doc.getElementById(id);
const pause=()=>new Promise(resolve=>setTimeout(resolve,510));
const routes=[], messages=[];
let registrations=0;
Object.assign(w,{
  currentUser:null,collectionItems:[],binders:[],orders:[],
  _giveawayWinBanner:()=>'',_giveawayBanner:()=>'',tierAtLeast:()=>false,
  matchMedia:()=>({matches:true}),showToast:t=>messages.push(t),
  showPage:id=>routes.push(id),setMobileNav:()=>{},
  sb:{auth:{signUp:async()=>{registrations++;return {data:{user:{id:'new'},session:null}}}}}
});
w.eval([
  part('async function handleRegister(e)','function updateAuthUI()'),
  part('function canAddMoreCards','function canAddCardFund'),
  part('function scannerLimit','function bulkSessionLimit'),
  part('function _escHtml(str)','function _escAttr(str)'),
  part('function pbWelcomeDashboard','// ── Subsidiary beta invites'),
  part('let pbAddTicket','function showPage(pageId)'),
  'window.tapAdd=()=>pbLaunchAddCard(++pbAddTicket);',
  part('window.PBTour=(function(){','</script>',html)
].join('\n'));
async function test(){
  byId('regEmail').value='tester@example.invalid';
  byId('regAgree').checked=true;
  byId('regPassword').value='synthetic';
  const submit=()=>w.handleRegister({preventDefault(){},target:byId('regName').closest('form')});
  await submit();
  assert.equal(registrations,0);
  byId('regConfirm').value='synthetic';
  await submit();
  assert.equal(registrations,1);
  assert.equal(byId('regConfirmEmailSlot').textContent,byId('regEmail').value);
  assert.equal(w.localStorage.getItem('pb-tour-pending:new'),'1');
  const content=byId('dashboardContent');
  const welcome=(ready=true,failed=false,listings=0)=>w.pbWelcomeDashboard(content,ready,failed,listings);
  assert(!welcome());
  w.currentUser={id:'other',name:'<img> Test'};
  byId('accountPage').classList.add('active');
  assert(!welcome(false)); assert(!welcome(true,true)); assert(!welcome(true,false,1));
  for(const key of ['collectionItems','orders','binders']){
    w[key].push({}); assert(!welcome());w[key].pop();
  }
  assert(welcome());
  assert.equal(byId('pbStartTitle').textContent,'Welcome, <img>!');
  assert.match(content.textContent,/Unlimited cards · 100 scans/);
  assert.equal(content.querySelectorAll('.pb-start-add').length,1);
  await pause();
  assert(!byId('pbTourBox'));
  w.currentUser.id='new';
  byId('registerModal').classList.add('open');
  welcome(); await pause(); assert(!byId('pbTourBox'));
  byId('registerModal').classList.remove('open');
  welcome();welcome();await pause();
  const press=label=>{
    const button=[...doc.querySelectorAll('#pbTourBox button')].find(b=>b.textContent===label);
    assert(button,label);button.click();
  };
  assert.equal(doc.querySelectorAll('#pbTourBox').length,1);
  press('START TOUR');press('NEXT');press('BACK');
  for(let i=0;i<6;i++)press('NEXT');
  press('ADD CARD');
  assert.deepEqual(routes.slice(-5),['sets','browse','fairTrade','account','addCard']);
  assert(!byId('pbTourBox'));
  welcome();await pause();assert(!byId('pbTourBox'));
  w.startOnboardingTour();
  assert(byId('pbTourBox'));
  doc.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}));
  assert(!byId('pbTourBlocker'));
  byId('pbCollectorHelp').showModal=function(){this.open=true};
  w.pbOpenCollectorHelp();assert(byId('pbCollectorHelp').open);
  byId('pbCollectorHelp').open=false;
  w._ensureScanner=async()=>{throw Error('offline')};
  await w.tapAdd();assert.match(messages.at(-1),/try again/);
  let loaded;
  w._ensureScanner=()=>new Promise(resolve=>{loaded=resolve});
  const pending=w.tapAdd();
  w.currentUser.id='other';
  w.eval(part('function openAddCardOverlay()', 'function openScanCard()',read('pb-scanner.js')));
  loaded();await pending;
  assert(!byId('addCardPage').classList.contains('pb-overlay'));
  await w.tapAdd();await w.tapAdd();
  assert.equal(doc.querySelectorAll('.pb-addcard-overlay-close').length,1);
  doc.querySelector('.pb-addcard-overlay-close').click();
  assert(!doc.body.classList.contains('pb-addcard-overlay'));
  w.collectionItems=Array.from({length:201},()=>({}));
  assert(w.canAddMoreCards());assert(w.canAddGhostCard());
  w.collectionItems.push(...Array(5).fill({is_ghost:true}));
  assert(!w.canAddGhostCard());
  console.log('Phase 18 signup, first collection, tour, help and Add Card passed');
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>w.close());
