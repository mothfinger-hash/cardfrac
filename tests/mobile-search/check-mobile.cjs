// Run with Node from the patched PathBinder checkout. No network or writes.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const src = fs.readFileSync('pb-app.js','utf8');
const html = fs.readFileSync('index.html','utf8');
const part = (a,b) => {
  const i=src.indexOf(a),j=src.indexOf(b,i+1);
  assert(i>=0 && j>i,a);
  return src.slice(i,j);
};
for(const id of ['acMobInput','pbLayout','pbSearchForm','acMobGrid','pbFilters','pbSet','pbRarity','acMobGame','acMobLangSelect']){
  assert.equal(html.split('id="'+id+'"').length,2,id);
}
const row = {id:'kr-sample-1',name:'Test',set_name:'Sample',card_number:'193',image_url:'https://example.invalid/test.png'};
const state = {
  console,window:{},currentUser:{id:'qa'},binders:[],navigator:{onLine:true},
  collectionItems:[{api_card_id:row.id,language:'KR',quantity:2},{api_card_id:row.id,language:'KR',quantity:4,sold_offline:true}],
  sb:{rpc:async()=>({data:[row]}),from:()=>({select:()=>({ilike:()=>({or:()=>({limit:()=>({data:[row]})})})})})},
  document:{getElementById:()=>null,createElement:()=>({style:{},dataset:{},setAttribute(){},addEventListener(){},querySelector:()=>({insertBefore(){},setAttribute(){},focus(){}})}),body:{appendChild(){}}},
  MutationObserver:class{observe(){}},_escHtml:String,_renderSetsModalExtrasPlaceholder:()=>'',_acLastSearchCards:[]
};
vm.createContext(state);
vm.runInContext(part('function pbPrintingStatus','function initPocketSearch')+
  part('function _bestTcgMarket','// Computes a single')+
  part('async function searchNonEnglishCatalog','async function _fetchMagicPrices')+
  part('async function searchOtherTcgCards','async function addSearchCardFromDetail'),state);
state.pbMobileDetail=()=>{}; // Payload checks only. Sheet logic is tested separately.
(async()=>{
  const [kr]=await state.searchNonEnglishCatalog('Test','KR',true);
  const [en]=await state.searchPokemonCards('Test');
  const [op]=await state.searchOtherTcgCards('onepiece','Test');
  assert.equal(en.number,'193');
  assert.equal(state.pbPrintingStatus(kr,'pokemon','KR'),'Owned ×2');
  assert.equal(state.pbPrintingStatus(en,'pokemon','EN'),'');
  for(const [card,game,lang] of [[kr,'pokemon','KR'],[en,'pokemon','EN'],[op,'onepiece','EN']]){
    await state.openSearchCardDetail(0,lang!=='EN',{card,game,lang,user:'qa',tile:{getClientRects:()=>[{}]}});
    const data=state.window._searchCardDetailData;
    assert.equal(data.apiCardId,row.id);
    assert.equal(data.language,lang);
    assert.equal(data.gameType,game);
  }
  console.log('Passed markup, sample searches, ownership and detail payload checks.');
})().catch(e=>{console.error(e);process.exitCode=1});

const worker=fs.readFileSync('sw.js','utf8');
for(const [celebrate,pose] of [[false,'inspect'],[true,'celebrate']]){
  const sprite=state.pbDuffalo(celebrate);
  assert.equal(sprite.src,'/sprites/duffalo-'+pose+'.webp');
  assert.equal(sprite.alt,'');
  assert.ok(fs.existsSync('.'+sprite.src));
  assert.ok(worker.includes(sprite.src));
}
assert(!src.includes('pbMoth('));
