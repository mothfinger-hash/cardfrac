const assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../pb-app.js'),'utf8');
function part(start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i+1);
  assert.ok(i>=0 && j>i);
  return source.slice(i,j);
}
const calls=[];
let mode='timeout',running=0,peak=0;
const tick=()=>new Promise(setImmediate);
const env=vm.createContext({window:{},console:{warn(){}},currentUser:null,_priceHistorySnapshots:{},_priceHistoryLoading:{},
  pbHistoryDay:()=>1,_renderGlobalMovers:g=>g.up.length?'Results':'',
  sb:{async rpc(name,args){
    calls.push(args);running++;peak=Math.max(running,peak);
    await tick();running--;
    if(mode==='timeout'||mode==='partial'&&args.p_game_type==='pokemon')return {error:{code:'57014'}};
    return {data:mode==='empty'?[]:[{catalog_id:'a',delta:2,delta_pct:5,direction:'up'}]};
  }}
});
let html;
env.renderDashboard=()=>{html=env.buildMovers([])};
vm.runInContext(part('    let _globalMovers = null','    // Smart click-handler for Price Movers')+
  part('    function buildMovers(cards)','    // ── Price Alerts for Ghost Cards'),env);
(async()=>{
  env.renderDashboard();
  assert.equal(calls.length,0);
  env.window.setMoversPeriod(7);
  env.window.setMoversScope('global');
  assert.match(html,/Loading/);await tick();
  assert.equal(calls[0].p_days_back,7);
  assert.match(html,/unavailable.*Retry/);
  env.renderDashboard();assert.equal(calls.length,1);
  mode='empty';env.window.retryMarketMovers();await tick();
  assert.match(html,/No market movement/);
  mode='partial';env.window.setMoversGame('all');
  for(let i=0;i<6;i++)await tick();
  assert.equal(peak,2);assert.match(html,/Partial results.*Retry.*Results/);
  mode='ok';env.window.retryMarketMovers();
  env.window.setMoversGame('magic');
  for(let i=0;i<4;i++)await tick();
  assert.equal(calls.at(-1).p_game_type,'magic');
  assert.equal(html,'Results');
  console.log('Movers scope, timeout, retry, empty, partial and rapid game switches passed');
})().catch(e=>{console.error(e);process.exitCode=1});
