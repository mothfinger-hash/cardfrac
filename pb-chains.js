// Private, read-only suggestions. The only write is the caller's own opt-in.
(() => {
  const css=`
*{box-sizing:border-box}dialog{margin:0;background:radial-gradient(ellipse at top,#132d36,transparent 540px),#060a10;color:#eefaff;font:14px/1.45 system-ui;--mint:#60f6d2;--gold:#ffb17a;--line:#26394a}
main{width:94%;margin:auto;padding:15px 0 40px}header,.row,.link,footer{display:flex;align-items:center;justify-content:space-between;gap:7px}
small,header,.cap{color:var(--mint);font:700 11px/1.5 ui-monospace,monospace;text-transform:uppercase;letter-spacing:1px}
header{font-size:16px;margin-bottom:14px}.gold,header small{color:var(--gold)}
.hero,.box,nav,details{background:#0c1521;border-radius:15px;border:1px solid var(--line);margin-bottom:12px;padding:14px}
.hero{position:relative;background:linear-gradient(90deg,#09121afc,#09121a99 66%,#09121a33),url(/neo-tokyo.webp) center/cover;padding:21px 14px}
.hero img{position:absolute;right:0;bottom:2%;width:29%;height:96%;object-fit:contain}
h1{font-size:27px;line-height:1.15;margin:4px 0;letter-spacing:-.9px}
p{margin:4px 0;color:#a8bcd0;font-size:13px}.hero p{color:white;font-size:12px}
button,summary{cursor:pointer;font:bold 13px system-ui;color:inherit}
button{background:#111e2c;border:1px solid var(--line);padding:9px 6px;border-radius:10px;min-height:43px;flex:1}
.trade{display:grid;grid-template-columns:minmax(0,1fr) 28px minmax(0,1fr);align-items:center;margin-top:12px;text-align:center}
.trade img{width:100%;aspect-ratio: .716;display:block;border-radius:7%;margin:7px auto 8px}
.arrow{font-size:24px;color:var(--mint)}
.trade b{display:block;font-size:15px}.trade p{font-size:12px}
h2{font-size:16px;margin:0}.link{border-top:1px solid var(--line);margin-top:10px;padding-top:10px;font-size:13px}.link img{width:30px;border-radius:3px}.link div{flex:1}.link span{color:var(--mint)}.link p{margin:0;font-size:12px}
footer{margin:12px 0}footer button{color:var(--gold)}.expired{opacity:.5}.warn{color:var(--gold)}summary{padding:4px}
dialog{width:min(448px,100%);max-width:100%;max-height:94vh;max-height:94dvh;margin:auto;padding:0;overflow-wrap:anywhere;border-radius:16px;border:1px solid var(--line);overscroll-behavior:contain}
dialog::backdrop{background:#02060de8}
header{position:sticky;top:0;z-index:2;background:#0a111e;padding:6px 0}
header button{flex:0 0 76px}
input,select{background:#0d1826;color:white;font:16px system-ui;display:block;width:100%;min-height:46px;padding:8px;border:1px solid var(--line);border-radius:8px;margin:5px 0}
label{display:block;margin:12px 0 4px}img[hidden]{display:none!important}
button{width:100%;cursor:pointer}
.primary{color:#06201e;background:var(--mint)}
button:disabled{opacity:.55}
.link div{min-width:0}
.hero p{max-width:70%}
[role=alert]{color:var(--gold)}
`
  const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
  const when=v=>new Date(v).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
  const desc=c=>[c.set,c.number?'#'+c.number:'',c.language||'EN',c.variant||'normal'].filter(Boolean).join(' · ')
  const art=c=>/^https:\/\//i.test(c.image||'')?`<img alt="${esc(c.name)}" referrerpolicy="no-referrer" src="${esc(c.image)}">`:''
  const title=c=>[c.card_name,desc({set:c.set_name,number:c.card_number,language:c.language,variant:c.variant})].join(' · ')
  window.pbChains=({sb,uid,user,items})=>{
    window.pbCloseChains?.()
    const host=document.createElement('div')
    document.body.append(host)
    const root=host.attachShadow({mode:'open'})
    root.innerHTML=`<style>${css}</style><dialog aria-label="Trade Chains"><main>
      <header>◈ PATHBINDER<button>Close ×</button></header>
      <div class="hero"><img src="/sprites/duffalo-point.webp" alt=""><small class="gold">Local · In person</small>
        <h1>Trade Chains</h1><p>Three collectors. Three wishlist hits.</p></div>
      <div role="alert"></div><section>Checking availability…</section>
      </main></dialog>`
    const $=s=>root.querySelector(s)
    const dlg=$('dialog'), body=$('section'), error=$('[role=alert]')
    let timer,busy=false,data,editing=false,index=0,previous=false
    function close(){
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',resume)
      if(dlg.open)dlg.close()
      host.remove()
      if(window.pbCloseChains===close)delete window.pbCloseChains
    }
    window.pbCloseChains=close
    $('header button').onclick=close
    dlg.onclose=close
    dlg.onkeydown=e=>e.stopPropagation()
    root.addEventListener('error',e=>{
      if(e.target.tagName==='IMG')e.target.hidden=true
    },true)
    dlg.showModal()
    const active=()=>dlg.open&&uid===user()
    function resume(){
      if(!document.hidden&&active()&&!editing)sync()
    }
    document.addEventListener('visibilitychange',resume)
    function refreshLater(){
      clearTimeout(timer)
      if(data?.state!=='active'||editing)return
      const end=Math.min(...[data,...data.matches].map(x=>Date.parse(x.expires)))
      timer=setTimeout(resume,Math.max(1000,Math.min(60000,end-Date.now()+250)))
    }
    async function sync(action='read',fields={}){
      if(!active()||busy)return
      clearTimeout(timer)
      busy=true
      body.inert=true
      error.textContent=''
      try{
        const result=await sb.rpc('pb_trade_chains',{p_action:action,...fields})
        if(!active())return
        if(result.error||!result.data)throw result.error
        previous=action==='read'&&!!data?.matches?.length&&!result.data.matches?.length
        data=result.data
        index=Math.min(index,Math.max(0,(data.matches?.length||0)-1))
        editing=false
        show()
        if(action!=='read')dlg.scrollTop=0
      }catch(e){
        if(!active())return
        if(action==='join'&&e?.message?.startsWith('Choose two')){
          error.textContent='Choose two different available catalog prints. Check for active listings or shop inventory.'
        }else{
          editing=false
          error.textContent='Availability could not be confirmed. Refresh before trading.'
          body.innerHTML='<button id="refresh">Try again</button>'
          $('#refresh').onclick=()=>sync()
          data=null
        }
        dlg.scrollTop=0
      }finally{
        busy=false
        body.inert=false
        if(active())refreshLater()
      }
    }
    function setup(){
      clearTimeout(timer)
      editing=true
      const eligible=items().filter(c=>c.user_id===uid&&c.api_card_id&&!c.sold_offline&&
        (!c.product_type||c.product_type==='single')&&(!c.condition||c.condition==='raw')&&
        (c.is_ghost||Number(c.quantity)>Number(c.on_shelf_qty||0)+Number(c.listed_online_qty||0)))
      body.innerHTML=`<div class="box"><h2>Match at a meetup</h2>
        <p>All three people must follow one another and use the same code. Only a complete match reveals your username and these two prints to the other two people.</p>
        <form>
        <label>Meetup code<input required name="room" autocomplete="off" pattern="[A-Za-z0-9]{6,16}" minlength="6" maxlength="16" placeholder="6–16 letters or numbers" value="${esc(data.room)}"></label>
        <p>Agree on a code in person. Don’t use an address or password. You can leave anytime.</p>
        <label>I can give<select required name="offer"></select></label>
        <label>I want<select required name="want"></select></label>
        <p>Choose an ungraded single and a Ghost Card. Listed prints and committed shop copies are excluded. Match by game, print, language and finish.</p>
        <footer><button type="button" id="cancel">Cancel</button><button class="primary" type="submit">Opt in for 24h</button></footer>
        </form></div>`
      const form=$('form')
      for(const name of ['offer','want']){
        const pool=eligible.filter(c=>!!c.is_ghost===(name==='want'))
        const select=form.elements[name]
        const choices=pool.map(c=>({id:c.id,label:title(c)})).sort((a,b)=>a.label.localeCompare(b.label))
        const filter=document.createElement('input')
        filter.type='search'
        filter.placeholder='Filter by name, set or number'
        filter.setAttribute('aria-label',name==='offer'?'Search available cards':'Search Ghost Cards')
        function populate(){
          const query=filter.value.trim().toLowerCase()
          const visible=query?choices.filter(c=>c.label.toLowerCase().includes(query)):choices
          select.replaceChildren()
          if(!visible.length&&pool.length){
            select.add(new Option('No matching cards',''))
            return
          }
          select.add(new Option(pool.length?'Choose a card':name==='want'?'Add a Ghost Card first':'No available singles',''))
          const fragment=document.createDocumentFragment()
          for(const c of visible)fragment.append(new Option(c.label,c.id,false,!query&&c.id===data[name]))
          select.append(fragment)
        }
        if(pool.length>12){
          const label=select.parentElement
          select.id='chain-'+name
          label.htmlFor=select.id
          label.after(filter,select)
          filter.oninput=populate
          filter.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();select.focus()}}
        }
        populate()
        if(!pool.length)$('button[type=submit]').disabled=true
      }
      $('#cancel').onclick=()=>{editing=false;sync()}
      form.onsubmit=e=>{
        e.preventDefault()
        const f=form.elements
        sync('join',{p_room:f.room.value,p_offer:f.offer.value,p_want:f.want.value})
      }
      dlg.scrollTop=0
    }
    function matchView(match){
      const legs=match.legs
      const side=(c,label,who)=>`<div><small class="${label==='Give'?'gold':''}">${label}</small>
        ${art(c)}<b>${esc(c.name)}</b><p>${esc(desc(c))}</p><p>${esc(who)}</p></div>`
      return `<div class="box"><div class="row"><h2>Your exchange</h2><small>3 / 3 available</small></div>
        <p>Until ${esc(when(match.expires))} · Check condition in person</p>
        <div class="trade">${side(legs[0],'Give','To '+legs[1].person)}<span class="arrow">⇄</span>${side(legs[2],'Receive','From '+legs[2].person)}</div></div>
        <div class="box"><div class="row"><h2>Full chain</h2><small class="gold">In person</small></div>
        ${legs.map((c,i)=>`<div class="link">${art(c)}<div><b>${i?esc(c.person):'You'} <span>→</span> ${i===2?'You':esc(legs[i+1].person)}</b>
          <p>${esc(c.name)} · ${esc(desc(c))}</p></div></div>`).join('')}</div>
        <details><summary>Why this match?</summary><p>Each selected card fills the next person’s Ghost slot. This suggestion doesn’t imply equal value. Confirm the three prints, condition and value with everyone before trading.</p></details>`
    }
    function show(){
      const joined=data.state==='active'
      const match=data.matches?.[index]
      const label=id=>{const card=items().find(c=>c.id===id&&c.user_id===uid);return card?esc(title(card)):'Refresh your binder'}
      body.innerHTML=(match?matchView(match):`<div class="box">
        <h2>${previous?'Chain no longer available':joined?'Waiting for a full chain':data.state==='expired'?'Match expired':'Find a three-way trade'}</h2>
        <p>${joined?'Both other collectors need the same code, mutual follows and matching prints.':"Pick a card you’d trade and a Ghost Card you want. Match with two friends at the same meetup."}</p>
        ${joined?'<p>Give · '+label(data.offer)+'</p><p>Receive · '+label(data.want)+'</p>':''}</div>`)+
        (data.matches?.length>1?`<button id="next">Next suggestion · ${index+1}/${data.matches.length}</button>`:'')+
        (joined?`<p>Code ${esc(data.room)} · Ends ${esc(when(data.expires))}</p>
          <footer><button id="refresh">Refresh</button><button id="edit">Change</button><button id="leave">Leave</button></footer>`:
          '<button class="primary" id="edit">Choose cards</button>'+
          (data.state==='expired'?'<footer><button id="leave">Clear previous opt-in</button></footer>':''))+
        '<p>Suggestions only. No cards are reserved or moved. Agree on the full exchange together.</p>'
      $('#edit').onclick=setup
      if($('#refresh'))$('#refresh').onclick=()=>sync()
      if($('#leave'))$('#leave').onclick=()=>sync('leave')
      if($('#next'))$('#next').onclick=()=>{index=(index+1)%data.matches.length;show();dlg.scrollTop=0}
    }
    sync()
  }
})()
