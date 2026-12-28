const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../pb-app.js'), 'utf8');
function part(a,b) {
  const i=source.indexOf(a), j=source.indexOf(b,i);
  assert.ok(i>=0 && j>i,a);
  return source.slice(i,j);
}
const rules = part('const _PB_XP_PER_LEVEL', '// Best-effort server write') +
  part('let _pbXpSyncTimer', '// Set-mastery XP') +
  part('const QUEST_DEFS', 'window._pbCompleteQuest = _pbCompleteQuest;');
const storage=new Map(), opened=[];
const ctx={
  currentUser:{id:'sample'}, collectionItems:[],
  window:{location:{origin:'https://pathbinder.gg'},PBHunt:{openPublic:t=>opened.push(t)}},
  localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
  _ensureHunt:fn=>fn(),pbOpenArchive:()=>opened.push('archive'),
  showPage:p=>opened.push(p),setMobileNav:()=>{},URL,
  _pbCompanionReact:()=>{},_pbRenderCollectorPanel:()=>{},setTimeout:()=>0
};
vm.runInNewContext(rules,ctx);
const start=ctx._pbStartQuest;
assert.match(start('tell_story'),/Add a card/);
ctx.collectionItems.push({user_id:'sample',id:'1'});
start('tell_story');
start('set_the_hunt');
for(const bad of ['invalid','https://pathbinder.gg.invalid/?hunt=1','https://pathbinder.gg/?hunt=','javascript:alert(1)'])
  assert.match(start('lend_hand',bad),/Paste/);
start('lend_hand','https://pathbinder.gg/?hunt=friend123');
assert.deepEqual(opened,['archive','sets','friend123']);
assert.equal(ctx._pbLocalXp(),0);
ctx._pbSetLocalXp(360);
for(const q of ctx._pbGetQuests()){
  assert.ok(q.who && q.pose && !q.done);
  ctx._pbCompleteQuest(q.id);
  ctx._pbCompleteQuest(q.id);
  assert.match(start(q.id),/already complete/);
}
assert.equal(ctx._pbLocalXp(),460);
assert.equal(ctx._pbGetProgression().level,5);
assert.ok(ctx._pbGetQuests().every(q=>q.done));
ctx.currentUser={id:'another'};
assert.equal(ctx._pbLocalXp(),0);
assert.ok(ctx._pbGetQuests().every(q=>!q.done));
console.log('Quest actions, one-time XP, level and account isolation passed');
