// Exercise the same page mapping, card matching and canvas assembly as the app.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../pb-app.js'),'utf8');
function section(start,end) {
  const a = source.indexOf(start), b = source.indexOf(end,a+1);
  assert.ok(a>=0 && b>a,start);
  return source.slice(a,b);
}
const binder = { id:'abc', page_art:{
  1:{regions:[{pockets:[0,1],url:'cover'}],blanks:[1,4]},
  3:{regions:[{pockets:[5],url:'art'}]},
  '2x2:1':{blanks:[1]}
}};
const items = Array.from({length:8},(_,i)=>({
  card_name:'Test '+i, set_name:'Night City', card_number:String(i), binder_id:'abc',
  card_image_url:'card-'+i
}));
const draws = [], status = [];
const canvas = {
  getContext:()=>({
    fillRect(){},save(){},restore(){},beginPath(){},clip(){},rect(){},
    drawImage(img){draws.push(img.url)}
  }),
  toBlob:fn=>fn({})
};
const ctx = vm.createContext({
  binders:[binder],currentBinderId:'abc',collectionItems:items,
  _paState:{cols:3,page:1,view:'3x3',regions:[{pockets:[0,1],bleed:false,url:'cover'}]},
  _INART_EXPORT:{CW:100,CH:140,G:4},_inartExLoad:async url=>({url,naturalWidth:100,naturalHeight:140}),
  document:{createElement:tag=>tag==='canvas'?canvas:{click(){}},body:{appendChild(){}}},
  showToast:msg=>status.push(msg),pbConfirm:async()=>false,URL:{createObjectURL:()=>''},setTimeout(){}
});
vm.runInContext(section('function _pageOpenPockets','function _pbViewDims') +
  section('function binderPageInfo','const binderPicker') +
  section('function _inartExCell','function _inartExLoad') +
  section('function _inartExportCardsByPocket','function _inartRenderBar'),ctx);
const layout = ctx._pageFlowLayout(items,9,ctx._blanksByView(binder,'3x3'));
const model = {items,layout,binder,size:9,view:'3x3'};
assert.equal(ctx._maxArtPageForView(binder,'3x3'),3);
for(const [page,filled,free] of [[0,6,0],[1,2,7],[2,0,8]]) {
  const info = ctx.binderPageInfo(model,page);
  assert.equal(info.filled,filled);
  assert.equal(info.free,free);
}
assert.equal(ctx.binderPageInfo(model,1).cards[0],items[6]);
assert.equal(ctx.binderPageInfo({...model,layout:null,size:1,view:'1x1'},4).cards[0],items[4]);
assert.equal(ctx.binderCardMatches(null,'Test'),false);
assert.equal(ctx.binderCardMatches(items[6],'nIGht #6'),true);
assert.equal(ctx.binderCardMatches(items[6],'Missing'),false);
const clips = ctx._inartExClipRects(ctx._paState.regions[0],3,100,140,4);
assert.equal(clips[0].w,100);
assert.equal(clips[1].x,104);
ctx._inartExportImage().then(()=>{
  assert.equal(status.at(-1),'Image saved');
  assert.deepEqual(draws,['cover',...items.slice(0,6).map(card=>card.card_image_url)]);
  console.log('Passed pocket counts, search, art-only pages and mocked canvas export.');
}).catch(e=>{console.error(e);process.exitCode=1});

// The mobile layout selector must remain usable before page data arrives.
const options = [];
const trigger = {
  dataset:{mode:'organize'},querySelector(){return this;},
  setAttribute(key,value){this[key]=value;}
};
const tools = {querySelectorAll:()=>[trigger]};
const body = {replaceChildren(){options.length=0;},append(btn){options.push(btn);}};
const dialog = {
  querySelector:selector=>selector==='.bp-body'?body:{},
  showModal(){this.open=true;},close(){this.open=false;}
};
const mobile = vm.createContext({
  currentUser:{id:'owner'},currentBinderId:'abc',binderView:'3x3',_flipping:false,
  closeBinderPops(){},setBinderView(view){mobile.binderView=view;},
  document:{
    getElementById:id=>id==='binderPicker'?dialog:tools,
    createElement:()=>({setAttribute:trigger.setAttribute})
  }
});
const picker=vm.runInContext(section('const binderPicker =','function renderBinder()')+'binderPicker',mobile);
for(const [index,view] of [[1,'2x2'],[2,'1x1'],[0,'3x3']]){
  picker.update(null);
  assert.equal(tools.hidden,false);
  assert.equal(trigger.disabled,false);
  picker.open('organize');
  assert.equal(options.length,4);
  assert.equal(options.filter(b=>b['aria-pressed']==='true').length,1);
  options[index].onclick();
  picker.update(null);
  assert.equal(mobile.binderView,view);
  assert.equal(trigger.textContent,view.replace('x','×')+' ▾');
}
mobile.currentBinderId=null;
picker.update(null);
assert.equal(tools.hidden,true);
console.log('Passed mobile layout labels, switching and All Cards visibility.');
