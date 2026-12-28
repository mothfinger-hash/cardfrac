// Invoke with database.cjs --ui and jsdom installed.
const {JSDOM}=require('jsdom')
const assert=require('node:assert/strict')
module.exports=async({db,call,users,ids,admin,asUser})=>{
 const dom=new JSDOM('<body></body>',{url:'https://localhost/',runScripts:'outside-only'})
 const w=dom.window
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false}
 w.eval(require('node:fs').readFileSync(require.resolve('../../pb-chains.js'),'utf8'))
 const uid=users[0]
 await asUser(0)
 await call('leave')
 const items=[]
 ids[0].forEach((id,j)=>items.push({id,user_id:uid,card_name:'Card'+(j+1),api_card_id:String(j+1),quantity:1,is_ghost:j>=2}))
 items.push({...items[0],card_name:'Private',user_id:users[3]},{...items[0],card_name:'Sold',sold_offline:true})
 for(let i=0;i<15;i++)items.push({...items[0],id:'extra'+i,card_name:'Example '+i})
 let pending
 const sb={rpc(name,p){
   assert.equal(name,'pb_trade_chains')
   pending=call(p.p_action,p.p_room,p.p_offer,p.p_want)
   return pending.then(data=>({data}))
 }}
 const ready=async()=>{await pending;await new Promise(resolve=>setImmediate(resolve))}
 w.pbChains({sb,uid,user:()=>uid,items:()=>items})
 const root=w.document.body.lastChild.shadowRoot
 const get=s=>root.querySelector(s)
 const click=async s=>{get(s).click();await ready()}
 await ready()
 await click('#edit')
 assert.doesNotMatch(get('form').textContent,/Private|Sold/)
 const f=get('form').elements
 const filter=get('input[type=search]')
 filter.value='Card1';filter.dispatchEvent(new w.Event('input'))
 assert.equal(f.offer.options.length,2)
 f.room.value='pbmeet';f.offer.value=ids[0][0];f.want.value=ids[0][2]
 await click('button[type=submit]')
 assert.match(get('section').textContent,/Your exchange/)
 assert.equal(root.querySelectorAll('.link').length,3)
 assert.equal(get('.trade b').textContent,'Card1')
 assert.equal(root.querySelectorAll('.trade b')[1].textContent,'Card3')
 await click('#edit');assert.equal(get('form').elements.offer.value,ids[0][0])
 await click('#cancel')
 await admin("update collection_items set sold_offline=true where id='"+ids[2][2]+"'")
 await asUser(0)
 await click('#refresh')
 assert.match(get('section').textContent,/no longer available/)
 assert.doesNotMatch(get('section').textContent,/Player/)
 await admin("update collection_items set sold_offline=false where id='"+ids[2][2]+"'")
 await asUser(0)
 await click('#leave')
 assert.equal((await call()).state,'off')
 w.pbCloseChains();assert.equal(w.document.body.children.length,0)
 dom.window.close()
 console.log('Trade Chains opt-in, perspective, refresh, leave and cleanup passed')
}
