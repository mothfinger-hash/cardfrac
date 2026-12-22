// Run with node tests/mobile-binder.cjs. No login or backend needed.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const src = require('node:fs').readFileSync(require.resolve('../pb-app.js'), 'utf8');
const section = (start,end) => src.slice(src.indexOf(start), src.indexOf(end,src.indexOf(start)));
function element(){
  const children = [], fields = new Map();
  return {
    children, style:{setProperty(){}}, focus(){}, setPointerCapture(){}, replaceWith(){},
    setAttribute(k,v){this[k]=v}, getAttribute(k){return this[k]},
    replaceChildren(){children.length=0}, append(...items){children.push(...items)},
    querySelector(k){
      if (!fields.has(k)) fields.set(k,element());
      return fields.get(k);
    }
  };
}
const root = element(), media = {matches:true,addEventListener(){}};
let cap = 3, timer, edited;
const ctx = vm.createContext({
  document:{body:{classList:{toggle(){}}},getElementById:()=>root,createElement:element},
  matchMedia:()=>media,currentUser:{id:'a'},currentBinderId:null,binderView:'3x3',binderPage:0,
  binders:[{id:'1',name:'One'},{id:'2',name:'Two'}],getMaxBinders:()=>cap,
  _allCardsCoverUrl:()=>null,_flipping:false,setTimeout:f=>timer=f,clearTimeout:()=>timer=null,
  openEditBinder:id=>edited=id,renderBinderTabs:()=>ctx.shelf.refresh(),renderBinder(){}
});
vm.runInContext(section('function _binderMonogram','function renderBinderTabs')+
  section('const phoneBinders =','// Deep-link into the binder')+';this.shelf=phoneBinders;',ctx);
const {shelf} = ctx;
shelf.refresh();
const header=root.querySelector('.switcher'), rack=root.querySelector('.rack');
const pick = i => { header.onclick({detail:0}); rack.children[i].onclick({detail:0}); };
assert.equal(rack.children.length,4);
cap=2;
shelf.refresh();
assert.equal(rack.children.length,3);
pick(1);
ctx.binderPage=4;
pick(2);
assert.equal(ctx.binderPage,0);
pick(1);
assert.equal(ctx.binderPage,4);
assert.equal(header['aria-expanded'],'false');
assert.equal(shelf.pageForView('2x2'),0);
shelf.totals([{quantity:2,current_value:5},{is_ghost:true,current_value:500}]);
assert.equal(root.querySelector('.totals').textContent,'2 owned · 1 ghost · $10.00');
function press(){
  header.onpointerdown({isPrimary:true,button:0,target:{closest:()=>true},clientX:100,clientY:100});
}
function swipe(clientX,clientY){
  press();
  header.onpointermove({clientX,clientY});
  header.onpointerup({clientX,clientY});
  header.onclick({detail:1});
  assert.equal(header['aria-expanded'],'false');
  assert.equal(timer,null);
}
swipe(20,210);
assert.equal(ctx.currentBinderId,'1');
swipe(20,105);
assert.equal(ctx.currentBinderId,'2');
press();
timer();
header.onclick({detail:1});
assert.equal(edited,'2');
assert.equal(header['aria-expanded'],'false');
ctx.currentUser={id:'b'};
shelf.refresh();
pick(1);
assert.equal(ctx.binderPage,0);
media.matches=false;
shelf.refresh();
assert.equal(root.hidden,true);
console.log('Mobile binder checks passed');
