// Run against both production tile builders with no external services.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
function part(a,b){
  const i=src.indexOf(a),j=src.indexOf(b,i);
  assert(i>=0 && j>i,a);
  return src.slice(i,j);
}
const grid={},ctx=vm.createContext({window:{innerWidth:390,_cardBackFor:()=>''},
  document:{getElementById:id=>id==='addCardPage'?null:grid,querySelectorAll:()=>[]},_escHtml:String,_pickThumbVariant:String,
  _setMaSel:new Set(),_updateSetMaBar(){},_catalogSetDetailSort:'number',_catalogSetOwnedFirst:false});
vm.runInContext(part('function _bestTcgMarket','// Computes a single')+
  part('var _setsDetailSort','function _attachSetsObserver')+
  part('function _renderCatalogCardRow','function _attachCatalogSetObserver')+
  part('function _setMaSelectAllMissing','async function submitSetMultiAdd'),ctx);
const cards=Array.from({length:25},(_,i)=>({id:'c'+i,name:'Card '+i,number:String(i),card_number:String(i)}));
cards[23].current_value=4.25;
cards[22].tcgplayer={prices:{normal:{market:5.75}}};
const owned={c0:{item:{quantity:5}}};
const ghost={user_id:'me',is_ghost:true,api_card_id:'c23'};
const rows=[ghost,{...ghost,variant:'foil'},{...ghost,api_card_id:'c0'},
  {...ghost,api_card_id:'c1',sold_offline:true},{...ghost,api_card_id:'c2',user_id:'other'}];
const view=ctx.pbSetView(cards,owned,rows,'me');
assert.deepEqual({...view.counts},{Missing:24,Ghosts:1,Owned:1,All:25});
assert.equal(view.estimate,'$10.00 estimated · 2/24 priced');
assert.equal(ctx.pbSetPercent(249,250),99);
assert.equal(ctx.pbSetPercent(250,250),100);
assert.equal(ctx.pbSetPercent(0,0),0);
ctx.window._setsDetailCards=cards;
ctx._setsDetailOwnedMap=owned;
const model={cards,owned,gridId:'grid'};
ctx._setMaCtx=()=>model;
grid.setView={ctx:model,view,filter:'Ghosts',query:''};
for(const build of [()=>ctx._buildSetCardRows(cards,owned,'rarity-desc',false),
    ()=>ctx._buildCatalogSetCardRows(cards,owned,'openJpSetCardDetail')]){
  const html=build();
  assert.match(html,/data-set-idx="23"/);
  assert.match(html,/♡ Ghost/);
  assert.equal((html.match(/data-set-idx/g)||[]).length,1);
}
grid.setView.filter='Missing';
grid.setView.query='#22';
ctx._setMaSelectAllMissing();
assert.deepEqual([...ctx._setMaSel],['22']);
assert.equal(ctx._buildSetCardRows(cards,owned,'number',false).includes('data-set-idx="22"'),true);
grid.setView.query='absent';
assert.match(ctx._buildSetCardRows(cards,owned,'number',false),/No cards match/);
assert.equal(cards.length,25);
console.log('Set filters, prices, duplicate finishes, original indices and scoped multi-add passed.');
