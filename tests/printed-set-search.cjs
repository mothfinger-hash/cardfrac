const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const rows=[
  ['en-ex-47','Feraligatr','47','EX','Expedition'],
  ['ecard1-47','Feraligatr','47','ecard1','Expedition Base Set'],
  ['en-mew-047','Parasect','047','MEW','Pokemon Card 151'],
  ['en-bkt-047','Frogadier','047','BKT','BREAKthrough'],
  ['en-xyz-47','Unknown','47','XYZ','Unmapped'],
  ['en-other-47','Printed','047/086','Q','Other'],
  ['en-mew-199','Secret','199','MEW','Pokemon Card 151']
].map(([id,name,card_number,set_code,set_name])=>({id,name,card_number,set_code,set_name}));
const sets=[['ecard1','Expedition Base Set',165,165],['sv3pt5','151',165,207],['xy8','BREAKthrough',162,165]]
  .map(([id,name,printed_total,total])=>({id,name,printed_total,total}));
const aliases=[['ecard1','EX'],['sv3pt5','MEW'],['xy8','BKT']].map(([ptcg_code,pd_code])=>({ptcg_code,pd_code}));
let calls=0;
const ctx={window:{},navigator:{onLine:true},document:{getElementById:()=>null},_pokemonENOrFilter:()=>'',sb:{
  from(table){
    if(table==='set_metadata'){calls++;return {select:()=>({eq:()=>({data:sets})})};}
    if(table==='set_map')return {select:()=>({data:aliases})};
    assert.equal(table,'catalog');
    return {select(){return this},in(k,v){this.data=rows.filter(r=>v.includes(r[k]));return this},
      or(){return this},limit(){return this},ilike(){this.data=this.data.filter(r=>r.id.startsWith('en-'));return this}};
  },
  rpc(){throw Error('Unexpected name fallback')}
}};
vm.runInNewContext(part('function _pbDetectCardNumber','async function ftSearch')+
 part('function _catalogRowToApiShape','// ── External fallback')+
 part('function pbEnFraction','// ── Image lightbox'),ctx);
(async()=>{
  const ids=async q=>Array.from(await ctx.searchPokemonCards(q),c=>c.id);
  for(const q of ['47/165','#047 / 165','47 / 165'])assert.deepEqual(await ids(q),['en-ex-47','en-mew-047']);
  assert.deepEqual(await ids('Feraligatr #47/165'),['en-ex-47']);
  assert.deepEqual(await ids('47/999'),[]);
  assert.deepEqual(await ids('47/162'),['en-bkt-047']);
  assert.deepEqual(await ids('199/165'),['en-mew-199']);
  assert.deepEqual(await ids('47/86'),['en-other-47']);
  assert.equal(calls,1);
  assert.deepEqual(await ids('47'),['en-ex-47','en-mew-047','en-bkt-047','en-xyz-47']);
  const [card]=await ctx.searchPokemonCards('47/165');
  assert.equal(card.number,'47');assert.equal(card.printedNumber,'47/165');
  vm.runInNewContext(part('function binderCardMatches','const binderPicker')+
    part('async function ftSearch','function ftAddCard'),ctx);
  await new Promise(resolve=>ctx.pbLoadBinderSizes(resolve));
  const ghost={api_card_id:'en-ex-47',card_name:'Feraligatr',card_number:'47',set_name:'Expedition',is_ghost:true};
  assert(ctx.binderCardMatches(ghost,'Feraligatr #047 / 165'));
  assert(!ctx.binderCardMatches(ghost,'47/162'));
  assert(!ctx.binderCardMatches({...ghost,language:'JP'},'47/165'));
  assert(ctx.binderCardMatches({...ghost,card_number:'047/165'},'47/165'));
  Object.assign(ctx,{_ftSearchGame:{},_ftGame:()=>({}),_escHtml:String});
  for(const side of ['A','B']){
    const found=[];
    const fields={['ftSearch'+side]:{value:'47/165'},['ftResults'+side]:{
      style:{},appendChild:node=>found.push(JSON.parse(node.dataset.ftCard).id)}};
    ctx.document={getElementById:id=>fields[id],createElement:()=>({style:{},dataset:{},setAttribute(){},addEventListener(){}})};
    await ctx.ftSearch(side);
    assert.deepEqual(found,['en-ex-47','en-mew-047']);
  }
  console.log('English Pokémon Add Card, Binder and Trade Analyzer fraction checks passed');
})().catch(err=>{console.error(err);process.exitCode=1});
