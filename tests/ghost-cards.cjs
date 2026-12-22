// Synthetic collection + PostgREST response double. Never contacts a real account.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
const section=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
const item={id:'card',user_id:'me',api_card_id:'p',variant:'foil',is_ghost:true,
  amount_saved:12.5,current_value:125,savings_goal:60,quantity:1,binder_id:'book',sold_offline:false};
let db={...item},error=null,writes=0,limit=false;
const ctx=vm.createContext({
  currentUser:{id:'me'},collectionItems:[{...item}],navigator:{onLine:true},document:{getElementById:()=>null},
  canAddGhostCard:()=>!limit,sb:{from(table){
    assert.equal(table,'collection_items');
    const filters={};
    return {update(changes){this.changes=changes;return this},eq(k,v){filters[k]=v;return this},
      is(k,v){filters[k]=v;return this},select(){return this},maybeSingle(){
        assert.equal(filters.user_id,'me');assert.equal(filters.id,'card');
        if(error){const e=error;error=null;return {error:e};}
        if(Object.keys(filters).some(k=>(db[k]??null)!==filters[k]))return {data:null};
        Object.assign(db,this.changes);writes++;return {data:{id:db.id}};
      }};
  }}
});
vm.runInContext(section('function _cardMemoryColumnMissing','function convertGhostToOwned')+
  section('async function pbPatchCopy','async function pbIncreaseCopy'),ctx);
assert.equal(ctx.pbGhostAmounts(item).left,11250);
assert.equal(ctx.pbGhostAmounts({...item,current_value:null}).left,4750);
assert.equal(ctx.pbGhostAmounts({...item,current_value:0,savings_goal:null}).percent,0);
assert.equal(ctx.pbGhostAmounts({...item,amount_saved:130}).percent,100);
assert(ctx.pbDuplicateGhost({apiCardId:'p',variant:'foil'}));
for(const change of [{variant:'normal'},{language:'JA'},{game_type:'magic'},{api_card_id:'q'}])
  assert(!ctx.pbDuplicateGhost({...item,...change}));
for(const change of [{sold_offline:true},{user_id:'other'},{is_ghost:false}])
  assert(!ctx.pbDuplicateGhost(item,[{...item,...change}]));
assert(ctx.pbDuplicateGhost({cardName:'  Moth '},[{user_id:'me',card_name:'moth',is_ghost:true}]));
const convert=()=>({is_ghost:false,amount_saved:0,savings_goal:0,became_owned_at:'2026-12-22T01:00:00Z'});
(async()=>{
  const write=ctx.pbGhostWrite;
  db.amount_saved=99;
  await assert.rejects(write(item,convert()));
  db={...item};error={code:'42501'};
  await assert.rejects(write(item,convert()));
  assert.equal(writes,0);
  await write(item,{amount_saved:125});
  assert.equal(db.is_ghost,true);
  await write({...db},convert());
  assert.equal(db.is_ghost,false);
  const {before,after}=vm.runInContext("pbGhostUndo.get('card')",ctx);
  const undo=()=>write(after,{is_ghost:true,amount_saved:before.amount_saved,savings_goal:before.savings_goal,became_owned_at:null});
  limit=true;await assert.rejects(undo());limit=false;
  db.quantity=2;await assert.rejects(undo());db.quantity=1;
  await undo();assert.equal(db.amount_saved,125);assert.equal(db.savings_goal,60);assert.equal(db.binder_id,'book');
  error={code:'PGRST204',message:'became_owned_at missing'};
  await write({...db},convert());
  assert.equal(db.is_ghost,false);assert.equal(db.became_owned_at,null);
  ctx.currentUser.id='other';await assert.rejects(write(item,convert()));
  assert.equal(writes,4);
  console.log('Ghost Cards passed identity, funding, conflict, ownership, undo, limit and legacy schema checks.');
})().catch(e=>{console.error(e);process.exitCode=1});

// The dialog redraws on confirmation. Keep draft amounts separate from the saved row.
{
  const field=()=>({value:'',get valueAsNumber(){return Number(this.value)}});
  let form;
  const meter={};
  const dialog={
    showModal(){this.open=true},
    set innerHTML(html){
      this.html=html;
      form=html.includes('<form>') ? {saved:field(),goal:field(),reportValidity:()=>true} : null;
    },
    querySelector(selector){
      if(selector==='form')return form;
      if(selector==='#gcMeter')return meter;
      return {focus(){}};
    }
  };
  const review={currentUser:{id:'me'},listings:[],document:{getElementById:()=>dialog},
    _ghGhostAgeDays:()=>1,_escHtml:String};
  vm.runInNewContext(section('function pbGhostAmounts','const pbGhostUndo')+
    section('function openGhostCards','// ══ GHOST HUNTER'),review);
  review.openGhostCards(item,'edit');
  const click=action=>dialog.onclick({target:{closest:()=>({dataset:{do:action},closest:()=>null})}});
  form.saved.value='17.50';
  form.goal.value='55.25';
  click('ask');
  assert.match(dialog.html,/discards unsaved edits/);
  assert.match(dialog.html,/\$12.50 in tracked savings/);
  click('edit');
  assert.equal(form.saved.value,'17.50');
  assert.equal(form.goal.value,'55.25');
  assert.match(meter.innerHTML,/\$107.50 left/);
  assert.equal(item.amount_saved,12.50);
  assert.equal(item.savings_goal,60);
}
