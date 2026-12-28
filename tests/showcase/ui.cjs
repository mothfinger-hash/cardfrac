// Run via database.cjs --ui with jsdom and @electric-sql/pglite.
const {JSDOM}=require('jsdom')
const assert=require('node:assert/strict')
const fs=require('node:fs')
module.exports=async ({users,ids,rpc,view,as,admin})=>{
 const dom=new JSDOM('<body></body>',{url:'https://localhost/',runScripts:'outside-only'})
 const w=dom.window
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false}
 w.eval(fs.readFileSync(require.resolve('../../pb-studio.js'),'utf8'))
 let root,pending,uid
 const sb={rpc(name,args){
   pending=name==='pb_view_case'?view():rpc(args.action,args.payload)
   return pending.then(data=>({data}))
 }}
 async function ready(){
   await pending;await new Promise(resolve=>setImmediate(resolve))
 }
 async function open(i,target){
   await as(i)
   uid=users[i]
   w.pbStudio({uid,target,user:()=>uid,sb,items:()=>ids[i].map((id,j)=>({
     id,user_id:uid,api_card_id:String(j+1),card_name:'Card'+(j+1),is_ghost:j===3
   }))})
   root=w.document.body.lastChild.shadowRoot
   await ready()
 }
 const click=async label=>{
   const b=[...root.querySelectorAll('button')].find(x=>x.textContent.startsWith(label))
   assert.ok(b&&!b.disabled,label+' missing: '+root.querySelector('main').textContent)
   b.click();await ready()
 }
 await open(0)
 await click('Build my showcase');await click('+ Choose')
 for(const name of ['Card3','Card2','Card1','Card4'])await click(name)
 await click('← Done')
 const input=root.querySelector('textarea')
 input.value='<img onerror=bad> Memory'
 input.dispatchEvent(new w.Event('input',{bubbles:true}))
 await click('Save showcase')
 assert.equal(root.querySelectorAll('.grid .card').length,4)
 assert.equal(root.querySelector('[onerror]'),null)
 assert.equal((await rpc()).page.audience,'private')
 await click('Card3');await click('← Back')
 await click('Capsules');await click('Seal current');await click('Seal for six')
 assert.match(root.querySelector('main').textContent,/Sealed/)
 await click('Showcase');await click('Edit showcase');await click('Card3');await click('Card1');await click('Save showcase')
 assert.equal((await rpc()).page.cards[0].id,'1')
 await admin("update pb_capsules set opens=now()-interval '1 minute'")
 await open(0);await click('Capsules');await click('My showcase');await click('Now')
 assert.equal(root.querySelector('.card b').textContent,'Card3')
 assert.equal(root.querySelectorAll('.card span')[3].textContent,'Still hunting')
 await click('← Capsules');await click('Battles');await click('Challenge')
 for(const name of ['Card1','Card2','Card3'])await click(name)
 await click('Invite & lock')
 await open(1);await rpc('save',{cards:ids[1]});await open(1)
 await click('Battles');await click('Above the clouds');await click('Choose my three')
 for(const name of ['Card1','Card2','Card3'])await click(name)
 await click('Accept & lock')
 await open(2);await click('Battles');await click('Above the clouds')
 assert.doesNotMatch(root.querySelector('main').textContent,/Player/)
 await click('Vote for B')
 assert.equal((await rpc()).battles[0].vote,'B')
 await open(1,users[0]);assert.match(root.querySelector('main').textContent,/unavailable/)
 w.pbCloseStudio();assert.equal(w.document.body.childElementCount,0)
 dom.window.close()
 console.log('Integrated editor, snapshot, invitation, acceptance, ballot and private visitor passed')
}
