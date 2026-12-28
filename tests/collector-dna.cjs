const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../pb-app.js'), 'utf8');
const part = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
const rules = part('const DNA_COSMETIC_DEFS', 'function _dnaCheckCosmeticUnlocks') +
  part('function _dnaCheckCosmeticUnlocks', '    // ── Badge check functions');
const el = { isConnected:true };
const stored = new Map();
const unlocked = [];
let equipped = 'existing';
const ctx = {
  window:{}, currentUser:{id:'one'}, document:{getElementById:()=>el},
  _pbUid:()=> 'one', _ownedCardCount:()=>ctx.collectionItems.length,
  localStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v)},
  _pbGetUnlockedCosmetics:()=>unlocked, _pbSetUnlockedCosmetics:()=>{},
  _pbGetEquippedCosmetic:()=>equipped, _pbSetEquippedCosmetic:id=>{equipped=id},
  _pbReactionsMuted:()=>true, _escHtml:s=>s,
  collectionItems:Array.from({length:14},()=>({card_name:'Feraligatr',set_code:'one'}))
};
vm.runInNewContext(rules,ctx);
async function test() {
  await ctx._dnaHydrate();
  assert.match(el.innerHTML,/Add 1 more owned card to/);
  ctx.collectionItems.push({...ctx.collectionItems[0]});
  await ctx._dnaHydrate();
  assert.match(el.innerHTML,/You have enough cards/);
  ctx.collectionItems[0].set_code='two';
  Object.assign(ctx.collectionItems[1],{created_at:'2026-01-01',became_owned_at:'2026-01-31'});
  await ctx._dnaHydrate();
  assert.match(el.innerHTML,/<h3>Treasure Hunter/);
  assert.match(el.innerHTML,/30 days count twice/);
  assert.equal(el.innerHTML.match(/role="meter"/g).length,6);
  assert.deepEqual(unlocked,['dna_treasure']);
  assert.equal(equipped,'existing');
  for(const style of ctx._dnaCompute(await ctx._dnaGatherContext()).scores)
    assert.ok(fs.existsSync(__dirname+'/..'+ctx._dnaCosmeticForStyle(style.id).asset));
  equipped=null;
  ctx._dnaPinStyle('loyalist');
  await ctx._dnaHydrate();
  assert.match(el.innerHTML,/<h3>Loyalist/);
  assert.equal(equipped,'dna_loyalist');
  ctx._dnaPinStyle('loyalist');
  await ctx._dnaHydrate();
  assert.match(el.innerHTML,/<h3>Treasure Hunter/);
  assert.equal(unlocked.length,2);
  const pending=ctx._dnaHydrate();
  ctx._dnaToggleHidden();
  await pending;
  assert.doesNotMatch(el.innerHTML,/Treasure Hunter/);
  assert.match(el.innerHTML,/>Show</);
  console.log('Collector DNA passed');
}
if(require.main===module) test().catch(e=>{console.error(e);process.exitCode=1});
