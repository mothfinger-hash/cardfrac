// Living Showcase. Isolate dialog styles from the binder and seller profile.
(() => {
  const style = `
*{box-sizing:border-box}
:host{color-scheme:dark;--mint:#57f3ce;--orange:#ffb273;--line:#263949;--soft:#adbecf}
dialog{background:radial-gradient(ellipse at top,#103036,transparent 520px),#060910;color:#f2f6ff;margin:0;font:15px/1.42 system-ui;padding:0}
main{width:min(418px,94%);margin:auto;overflow-wrap:anywhere}
button,input,textarea,select{font:inherit;color:inherit;background:#101b28;border:1px solid var(--line);border-radius:10px;padding:10px;min-width:0}
button{cursor:pointer;font-weight:650;font-size:13px}
button:focus-visible,button:hover{outline:2px solid var(--mint)}
button:disabled{opacity:.5;cursor:auto}
nav,.row{display:flex;align-items:center;justify-content:space-between;gap:6px}
nav{padding:5px;background:#0d1420;border:1px solid var(--line);border-radius:14px;margin-bottom:12px}
nav button,.row.actions button{flex:1;padding:11px 3px}
nav button,.card{border:0;background:none;padding:0}
nav button{padding:11px 2px;color:var(--soft)}
nav [aria-current=true]{color:var(--mint);background:#103033;box-shadow:inset 0 0 0 1px #23605c}
small,.tag{font: bold 11px/1.4 ui-monospace,monospace;letter-spacing:1px;text-transform:uppercase;color:var(--mint)}
header{padding:15px 2px 11px}
header b{font:bold 16px monospace;letter-spacing:1px;color:var(--mint)}
.tag{color:var(--orange)}
.hero{position:relative;isolation:isolate;padding:19px 14px 14px;min-height:113px;border-radius:14px;border:1px solid #325051;background:linear-gradient(90deg,#08111bf7,#09131da6 55%,#0c18252b),url(/neo-tokyo.webp) center 55%/cover}
.hero img{position:absolute;right:0;bottom:2px;width:31%;height:100%;object-fit:contain;z-index:-1}
h1{font-size:clamp(21px,6.6vw,28px);line-height:1.14;margin:4px 0;letter-spacing:-.7px}
.hero>div{width:73%}
p{margin:6px 0 0;color:var(--soft);font-size:14px}
.hero p{color:#e8f4ff;font-size:13px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:10px 0}
.card{position:relative;display:block}
.card img{display:block;width:100%;aspect-ratio: .716;object-fit:cover;border-radius:6%;box-shadow:0 3px 9px #0007}
.chosen img{outline:2px solid var(--mint)}
.card span{position:absolute;bottom:5px;left:4px;background:#060d18ef;color:var(--mint);font:bold 11px monospace;padding:5px;border-radius:5px}
.ghost img{opacity:.42;filter:grayscale(1)}
.panel{padding:14px;background:#0d1622;border:1px solid var(--line);border-radius:14px;margin:10px 0}
.panel b{font-size:14px}
.primary{background:var(--mint);color:#042326;border:0}
.wide{width:100%;margin-top:9px;min-height:44px}
dialog{width:min(448px,100%);max-width:100%;margin:auto;max-height:94vh;max-height:94dvh;border:1px solid var(--line);border-radius:16px;overscroll-behavior:contain}
dialog::backdrop{background:#02060de8}
label{display:block;margin:12px 0;color:var(--soft)}
input:not([type=checkbox]),textarea,select{display:block;width:100%;margin-top:4px;font-size:16px}
h2{margin:0;font-size:18px}
.large img{width:100%;border-radius:6%}
.large{width:62%;display:block;margin:14px auto;border-radius:10px}
main{padding-bottom:18px}
header{position:sticky;top:0;background:#0a111e;z-index:2;padding:8px 0}
.card{border-radius:6%;overflow:hidden;aspect-ratio:.716;background:#152736}
.card span{max-width:95%}
.chosen{box-shadow:0 0 0 2px var(--mint)}
[role=alert]{color:#ffbd92;padding:8px 0}
[role=alert]:empty{display:none}
button{min-height:42px}
`
  const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
  const date=value=>new Date(value).toLocaleDateString(undefined,{dateStyle:'medium'})
  const prompts=['Above the clouds','After dark','Wildest evolution']
  const labels=['Showcase','Battles','Capsules']
  const option=(value,label,current)=>`<option value="${esc(value)}" ${value===current?'selected':''}>${esc(label)}</option>`
  const art=c=>/^https:\/\//i.test(c.image||'')
    ? `<img loading="lazy" referrerpolicy="no-referrer" alt="${esc(c.name)}" src="${esc(c.image)}">`
    : `<b>${esc(c.name)}</b>`

  window.pbStudio=({sb,target,uid,user,items})=>{
    window.pbCloseStudio?.()
    const host=document.createElement('div')
    document.body.append(host)
    const root=host.attachShadow({mode:'open'})
    root.innerHTML=`<style>${style}</style><dialog aria-label="Living Showcase"><main>
      <header class="row"><b>◈ PATHBINDER</b><button type="button">Close ×</button></header>
      <div role="alert"></div><section>Loading showcase…</section></main></dialog>`
    const $=selector=>root.querySelector(selector)
    const dlg=$('dialog'), body=$('section'), error=$('[role=alert]')
    const close=()=>{if(dlg.open)dlg.close();host.remove();if(window.pbCloseStudio===close)delete window.pbCloseStudio}
    window.pbCloseStudio=close
    dlg.onkeydown=e=>e.stopPropagation()
    dlg.onclose=close
    $('header button').onclick=close
    dlg.showModal()
    const active=()=>dlg.open && user()===uid
    let data={},tab=0,busy=false,handlers=[],draft,preview=false
    root.addEventListener('error',e=>{
      if(e.target.tagName==='IMG'&&e.target.alt)e.target.replaceWith(document.createTextNode(e.target.alt))
    },true)
    const library=new Map()
    if(!target)for(const c of items()){
      if(c.user_id!==uid||!c.api_card_id||c.sold_offline)continue
      const id=c.api_card_id
      if(!library.has(id)||library.get(id).ghost)library.set(id,{id,item:c.id,name:c.card_name,
        set:c.set_name,number:c.card_number,image:c.card_image_url,ghost:!!c.is_ghost})
    }
    const report=text=>{error.textContent=text;dlg.scrollTop=0}
    async function send(action='read',payload={}){
      if(busy||!active())return
      busy=true
      body.inert=true
      report(action==='read'?'Loading…':'Saving…')
      try{
        const result=target?await sb.rpc('pb_view_case',{target}):await sb.rpc('pb_studio',{action,payload})
        if(!active())return
        if(result.error)throw result.error
        data=target?{page:result.data}:result.data
        render()
        if(action==='save')report('Showcase saved.')
      }catch(e){
        if(!active())return
        if(action==='read')body.innerHTML=button('Try again',()=>send(),'wide')
        report(/^(Choose |A capsule |Ten battles |Battle already|Invitation unavailable|Ballot unavailable)/.test(e.message)
          ?e.message:'Unable to sync. Check your connection and try again.')
      }finally{busy=false;body.inert=false}
    }
    function button(label,fn,cls='',disabled=false){
      return `<button type="button" class="${cls}" data-do="${handlers.push(fn)-1}" ${disabled?'disabled':''}>${label}</button>`
    }
    body.onclick=e=>{
      const el=e.target.closest('[data-do]')
      if(el&&!busy&&active())handlers[el.dataset.do]?.()
    }
    function screen(){
      handlers=[]
      report('')
      body.oninput=null
    }
    function hero(label,title,sub){
      const sprite=['moth-rare-pull','duffalo-point','duffalo-sleep'][tab]
      return `<div class="hero"><img alt="" src="/sprites/${sprite}.webp"><div>
        <small class="tag">${esc(label)}</small><h1>${esc(title)}</h1><p>${esc(sub)}</p></div></div>`
    }
    function grid(cards,fn,badge=c=>c.ghost?'Ghost':''){
      return '<div class="grid">'+cards.map((c,i)=>{
        const tag=badge(c,i),cls='card '+(c.ghost?'ghost':tag?'chosen':'')
        const html=art(c)+(tag?'<span>'+esc(tag)+'</span>':'')
        return fn?button(html,()=>fn(c,i),cls):`<div class="${cls}">${html}</div>`
      }).join('')+'</div>'
    }
    function render(){
      screen()
      const nav=target?'':'<nav>'+labels.map((name,i)=>button(name,()=>{tab=i;preview=false;render()},tab===i?'active':'')).join('')+'</nav>'
      body.innerHTML=nav+[showcase,battles,capsules][tab]()
      if(!target)$('nav .active').setAttribute('aria-current','true')
    }
    function inspect(c,back){
      screen()
      body.innerHTML=button('← Back',back)+'<h2>'+esc(c.name)+'</h2><div class="large">'+art(c)+'</div><p>'+
        esc([c.set,c.number].filter(Boolean).join(' · '))+'</p>'
    }
    function showcase(){
      const p=data.page
      if(!p)return target?'<p>This showcase is unavailable.</p>':
        hero('Living showcase','Your first page','Pick up to nine cards and a favorite memory.')+
        (library.size?button('Build my showcase',()=>edit(true),'wide primary'):'<p>Add a catalog card to your binder to get started.</p>')
      return hero('Living showcase',p.title,({friends:'Friends only',private:'Private',public:'Public'})[p.audience]+' · '+p.cards.length+' cards')+
        grid(p.cards,c=>inspect(c,render))+
        (target?'':preview?button('Exit visitor preview',()=>{preview=false;render()},'wide'):
          '<div class="row actions">'+button('Edit showcase',()=>edit(true),'primary')+button('View as visitor',()=>{preview=true;render()})+'</div>')+
        (p.memory?'<div class="panel"><small>Favorite memory</small><p>'+esc(p.memory)+'</p></div>':'')+
        (p.flex?'<div class="panel"><small class="tag">✦ Favorite set</small><p>'+esc(p.flex)+'</p></div>':'')+
        (!target&&!preview&&p.audience!=='private'?button('Make private',()=>send('hide'),'wide'):'')
    }
    function edit(start=false){
      screen()
      if(start){
        const p=data.page||{cards:[],title:'My showcase',audience:'private',memory:'',flex:''}
        draft={...p,cards:p.cards.map(c=>library.get(c.id)||c)}
      }
      let sets=[]
      try{sets=JSON.parse(localStorage.getItem('pb_showcase_sets')||'[]').filter(s=>s.uid===uid).map(s=>s.name)}catch{}
      if(draft.flex)sets.push(draft.flex)
      const missing=draft.cards.some(c=>!c.item)
      body.innerHTML='<div class="row"><h2>Edit showcase</h2>'+button('Cancel',render)+'</div>'+
        grid(draft.cards,(_,i)=>arrange(i),c=>!c.item?'Remove':c.ghost?'Ghost':'')+
        (draft.cards.length<9?button('+ Choose cards · '+draft.cards.length+'/9',()=>picker(),'wide'):'')+
        '<p>'+(missing?'Remove cards no longer in your binder.':'Tap a card to move, replace or remove it.')+'</p>'+
        `<label>Page name<input name="title" maxlength="32" value="${esc(draft.title)}"></label>
        <label>Visibility<select name="audience">${['private','friends','public'].map((v,i)=>option(v,['Only me','Mutual follows','Everyone, including signed-out visitors'][i],draft.audience)).join('')}</select></label>
        <label>Favorite memory<textarea name="memory" rows="3" maxlength="220">${esc(draft.memory)}</textarea></label>`+
        (sets.length?'<label>Pin a mastered set<select name="flex"><option value="">None</option>'+[...new Set(sets)].map(v=>option(v,v,draft.flex)).join('')+'</select></label>':'')+
        '<p>Sharing includes the cards, ghost labels, memory and pinned set. Prices and binder notes stay private.</p>'+
        button('Save showcase',()=>send('save',{...draft,cards:draft.cards.map(c=>c.item)}),'wide primary',!draft.cards.length||missing)
      body.oninput=e=>{if(e.target.name)draft[e.target.name]=e.target.value}
    }
    function arrange(i){
      screen()
      const cards=draft.cards
      body.innerHTML=button('← Edit page',()=>edit())+'<h2>'+esc(cards[i].name)+'</h2><p>Tap another card to swap positions.</p>'+
        grid(cards,(_,j)=>{[cards[i],cards[j]]=[cards[j],cards[i]];edit()},(_,j)=>i===j?'From':'')+
        button('Replace card',()=>picker(i),'wide primary')+button('Remove from page',()=>{cards.splice(i,1);edit()},'wide')
    }
    function picker(slot){
      screen()
      body.innerHTML=button('← Done',()=>edit())+'<label>Search your binder<input type="search" placeholder="Name, set or number"></label><div id="pool"></div>'
      const fixed=handlers.length
      function filter(offset=0){
        handlers.length=fixed
        const query=$('input').value.trim().toLowerCase()
        const cards=[...library.values()].filter(c=>!draft.cards.some(d=>d.id===c.id)&&
          [c.name,c.set,c.number].join(' ').toLowerCase().includes(query))
        $('#pool').innerHTML='<small>'+draft.cards.length+' / 9 selected · '+cards.length+' available</small>'+
          grid(cards.slice(offset,offset+18),c=>{
            if(slot!=null){draft.cards[slot]=c;edit();return}
            draft.cards.push(c)
            if(draft.cards.length===9)edit()
            else filter(Math.max(0,offset>=cards.length-1?offset-18:offset))
          })+'<div class="row">'+(offset?button('Previous',()=>{filter(offset-18);dlg.scrollTop=0}):'')+
          (offset+18<cards.length?button('Next',()=>{filter(offset+18);dlg.scrollTop=0}):'')+'</div>'
      }
      $('input').oninput=()=>filter()
      filter()
    }
    function battles(){
      return hero('Friends only','Binder battles','Three cards per entry. Shared friends vote blind for 24 hours.')+
        button('Challenge a friend',()=>entry(),'wide primary')+
        button('Refresh battles',()=>send(),'wide')+
        (data.battles||[]).map(b=>{
          const state=b.closed?(b.results?'Results':'Expired'):b.a?(b.vote?'Voted':'Voting open'):b.role==='guest'?'Your turn':'Waiting'
          return button(esc(b.prompt)+' · '+state+(b.opponent?'<br>'+esc(b.opponent):''),()=>battle(b),'wide')
        }).join('')
    }
    function entry(invite){
      screen()
      let picks=[]
      const cards=(data.page?.cards||[]).filter(c=>!c.ghost&&library.has(c.id)&&!library.get(c.id).ghost)
      const friends=data.friends||[]
      body.innerHTML=button('← Battles',render)+'<h2>'+esc(invite?.prompt||'Challenge a friend')+'</h2>'
      if(cards.length<3||!friends.length){
        body.innerHTML+='<p>Save at least three owned cards in your showcase and follow a collector who follows you back.</p>'
        return
      }
      if(!invite)body.innerHTML+='<label>Friend<select id="friend">'+friends.map(f=>option(f.id,f.name||'Collector')).join('')+
        '</select></label><label>Theme<select id="theme">'+prompts.map(t=>option(t,t)).join('')+'</select></label>'
      body.innerHTML+='<p>Your friend has 24 hours to join. Both entries will be visible to shared friends. Names appear when voting closes.</p><div id="picks"></div>'
      const fixed=handlers.length
      function choose(){
        handlers.length=fixed
        $('#picks').innerHTML=grid(cards,c=>{
          if(picks.includes(c.id))picks=picks.filter(id=>id!==c.id)
          else if(picks.length<3)picks.push(c.id)
          choose()
        },c=>picks.indexOf(c.id)+1||'')+button((invite?'Accept & lock':'Invite & lock')+' · '+picks.length+'/3',
          ()=>invite?send('accept',{battle:invite.id,cards:picks}):send('invite',{friend:$('#friend').value,prompt:$('#theme').value,cards:picks}),
          'primary wide',picks.length!==3)
      }
      choose()
    }
    function battle(b){
      screen()
      const r=b.results
      body.innerHTML=button('← Battles',render)+hero('Binder battle',b.prompt,
        (b.closed?'Closed ':'Until ')+new Date(b.deadline).toLocaleString())+
        (!b.a?(b.closed?'<p>Invitation expired.</p>':
          '<p>'+esc(b.opponent||'Collector')+'</p>'+(b.role==='guest'?button('Choose my three',()=>entry(b),'primary wide'):'<p>Waiting for your friend.</p>')+
          button(b.role==='guest'?'Decline':'Cancel invitation',()=>send('dismiss',{battle:b.id}),'wide')):
          (r?'<p>'+(r.countA===r.countB?'Tie':r.countA>r.countB?'Entry A wins':'Entry B wins')+'</p>':
          '<p>'+(b.role==='voter'?(b.vote?'Vote locked · '+b.vote:'One vote. Your choice is final.'):'Only shared friends can vote.')+'</p>')+
          ['A','B'].map(side=>'<div class="panel"><small>Entry '+side+'</small>'+
            (r?'<p>'+esc(r[side]||'Collector')+' · '+r['count'+side]+' votes</p>':'')+
            grid(b[side.toLowerCase()],c=>inspect(c,()=>battle(b)))+
            (!b.closed&&!b.vote&&b.role==='voter'?button('Vote for '+side,()=>send('vote',{choice:side,battle:b.id}),'wide primary'):'')+'</div>').join(''))
    }
    function capsules(){
      const list=data.capsules||[]
      return hero('Private · Time capsules','Six months later','Save your page and a note for your future self.')+
        (!list.some(s=>!s.cards)?data.page?button('Seal current showcase',seal,'wide primary'):'<p>Save your showcase first.</p>':'')+
        list.map(s=>s.cards?button(esc(s.title)+' · Open '+date(s.sealed),()=>compare(s),'wide'):
          '<div class="panel"><small>Sealed · Opens '+date(s.opens)+'</small><p>'+esc(s.title)+'</p></div>').join('')+
        button('Refresh capsules',()=>send(),'wide')
    }
    function seal(){
      screen()
      body.innerHTML=button('← Capsules',render)+grid(data.page.cards)+
        '<label>Private note<textarea maxlength="220" rows="3"></textarea></label><p>You can seal one page at a time. It stays locked for six months, even if you edit the original.</p>'+
        button('Seal for six months',()=>send('seal',{note:$('textarea').value}),'primary wide')
    }
    function compare(s,now=false){
      screen()
      body.innerHTML=button('← Capsules',render)+hero('Private · '+date(s.sealed),s.title,'Compared with your current binder')+
        '<div class="panel">'+esc(s.note)+'</div><div class="row actions">'+
        button('Then',()=>compare(s),now?'':'primary')+button('Now',()=>compare(s,true),now?'primary':'')+'</div>'+
        grid(s.cards.map(c=>now?{...c,ghost:!library.has(c.id)||library.get(c.id).ghost}:c),(_,i)=>inspect(s.cards[i],()=>compare(s,now)),(_,i)=>{
          const c=s.cards[i]
          if(!now)return c.ghost?'Ghost':''
          const current=library.get(c.id)
          if(current&&!current.ghost)return c.ghost?'Found':'Kept'
          return c.ghost?(current?'Still hunting':'Off wishlist'):'Moved on'
        })
    }
    send()
  }
})()
