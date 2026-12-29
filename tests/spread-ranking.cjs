// Offline spread recognition contracts. No photo, live OCR, or account access.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const src=require('node:fs').readFileSync(require.resolve('../pb-scanner.js'),'utf8');
const ctx=vm.createContext({console:{log(){},warn(){},error(e){throw e}},navigator:{onLine:true},
  currentUser:{id:'test'},window:{},_stitchForOcr:async s=>s,ocrCardText:async s=>s});
const rows=[];
function card(game_type,set_code,card_number,name){
  const item={game_type,set_code,card_number,name,id:set_code+'-'+card_number,image_url:'test'};
  rows.push(item);return item;
}
const base=['Alakazam','Blastoise','Chansey','Charizard','Clefairy','Gyarados','Hitmonchan','Machamp','Magneton'];
const originals=base.map((name,i)=>card('pokemon','base1',String(i+1),name));
const other=card('pokemon','base4','9','Magneton');
const wrong=card('pokemon','jungle','9','Pinsir');
const newer=card('pokemon','modern','030','Clefairy');
const mech=card('gundam','GD04','GD04-034','Gundam Kyrios Holofoil');
const op=card('onepiece','OP13','OP13-023','Uta');
const elf=card('yugioh','LTGY','LTGY-EN085','Ghost Fairy Elfobia 1st Edition');
const duck=card('pokemon','M2a','199','Psyduck');
duck.id='pd-M2a-199';
let scope;
ctx.sb={
  from(table){
    assert.equal(table,'catalog');
    let data=rows.slice();
    return {
      select(){return this},in(k,v){data=data.filter(m=>v.includes(m[k]));return this},
      eq(k,v){data=data.filter(m=>m[k]===v);return this},
      ilike(k,v){data=data.filter(m=>m[k].toLowerCase().includes(v.toLowerCase().replaceAll('%','')));return this},
      or(){return this},limit(n){data=data.slice(0,n);return this},
      then(fn){return Promise.resolve(fn({data}))}
    };
  },
  rpc:async(name,args)=>{
    if(name!=='match_cards_v2')return {data:[]};
    scope=args.p_game_type;
    return {data:[{...wrong,similarity:.84}]};
  }
};
vm.runInContext(src.slice(src.indexOf('function normalizeOcr('),src.indexOf('// ── MULTI-SCAN'))+
  src.slice(src.indexOf('function spreadIdentity('),src.indexOf('function spreadPipeline(')),ctx);
const pipeline={isCurrent:()=>true,catalog:async()=>()=>{},embed:async()=>[],
  printed:async()=>m=>({printed_total:m.set_code==='base1'?102:130})};
async function pocket(text){
  const evidence={};
  const matches=await ctx.runMatch(text,{silent:true,pipeline,evidence});
  return {evidence,matches,selectedMatch:matches[0],included:!!evidence.verified};
}
async function test(){
  for(const [text,expected] of [
    ['GD04-034\nGundam Kyrios\nGN-003',mech],
    ['CHARACTER\nUta\nOP 13-023',op],
    ['GHOST FAIRY ELFOBIA\nLTGY-EN085\nATK/900 DEF/500',elf],
    ['コダック\nたね\nM2a 199/193\nしめりけ',duck],
    ['Magneton\n9/102',originals[8]],['Magneton\n9/130',other]
  ]){
    const result=await pocket(text);
    assert.equal(result.selectedMatch?.id,expected.id,text);
    assert.equal(scope,expected.game_type);
  }
  assert((await pocket('Magneton\n9/102')).included);
  assert(!(await pocket('Magneton\n9/999')).included);
  assert(!(await pocket('SAMPLE\nCHARACTER\nUta\nOP13-023')).included);
  assert.equal((await pocket("GEM MINT 10\n#022\nMORTY'S HYPNO")).selectedMatch,undefined);
  assert.equal(ctx.spreadIdentity('ST07-007\nPILOT').game,'gundam');
  assert.equal(ctx.spreadIdentity('ST07-007\nCHARACTER').game,'onepiece');
  assert(!(await pocket('')).included);
  assert.equal(scope,null);
  const page=await Promise.all([...base.slice(0,8),''].map(pocket));
  assert.equal(ctx.spreadRun(page).code,'base1');
  assert.equal(ctx.spreadRun(page.slice(0,2)),null);
  assert.equal(ctx.spreadRun([...page.slice(0,2),await pocket(base[2]+'\n3/999')]),null);
  assert.equal(page[8].selectedMatch.id,wrong.id);
  const noise=Uint8Array.from({length:48*66},(_,i)=>i*i%251);
  assert(ctx.spreadArtScore(noise,noise)>.99);
  assert.equal(ctx.spreadArtScore(noise,new Uint8Array(noise.length)),0);
  ctx.spreadCompare=async()=>0;
  await ctx.refineSpread(page,()=>true);
  assert.equal(page[8].selectedMatch.id,wrong.id);
  ctx.spreadCompare=async()=>.61;
  await ctx.refineSpread(page,()=>true);
  assert.equal(page[8].selectedMatch.id,originals[8].id);
  assert(!page[8].included);
  assert(page[4].matches.some(m=>m.id===newer.id));
  assert(!page[4].included);
  console.log('Passed printed codes, language, set sizes, slab, mixed games, visual checks and conservative selection');
}
test().catch(e=>{console.error(e);process.exitCode=1});
