// Account dashboard. Runs after pb-app.js has built the existing widgets.
// Keep edits local to this view. Never award XP or request new permissions.
(() => {
  let reaction, active;
  const money = n => n.toLocaleString('en-US',{style:'currency',currency:'USD'});
  function navigate(page) {
    showPage(page);
    setMobileNav(page);
    window.scrollTo(0,0);
  }
  function allCards() {
    const field = document.getElementById('binderListSearch');
    if (field) field.value = '';
    navigate('collection');
    selectBinder(null);
  }
  function accountMenu() {
    const area = document.querySelector('#accountPage > .account-tabs');
    if (!area || area.querySelector('.nc-menu')) return;
    const menu = document.createElement('select');
    menu.className = 'nc-menu';
    menu.setAttribute('aria-label','Account sections');
    const refresh = () => {
      const choices = [...area.querySelectorAll('button.account-tab')].filter(b=>b.style.display!=='none' && !b.hidden);
      menu.replaceChildren(...choices.map((b,i)=>{
        const option = new Option(b.textContent.trim().replace(/(\D)(\d+)$/, '$1 ($2)'), String(i));
        option.selected = b.classList.contains('active');
        option.disabled = b.disabled;
        return option;
      }));
      menu.onchange = () => choices[menu.selectedIndex]?.click();
    };
    area.prepend(menu);
    const observer = new MutationObserver(events=>{
      if(events.some(e=>!menu.contains(e.target))) refresh();
    });
    observer.observe(area,{subtree:true,childList:true,attributes:true,characterData:true,attributeFilter:['class','style','hidden']});
    refresh();
  }
  function mount({content,ownedCards=[],totalCost=0,totalValue,totalCards,ghostCards,activeSales,snapshots,ready,failed}) {
    if (!currentUser || !content.querySelector('.ndash-ribbon-wrap')) return;
    const uid = currentUser.id;
    // Collection readiness (item 2): callers before this change omit `ready`,
    // so treat undefined as ready. Until the first load settles we show
    // placeholders, never a $0 flash; a hard load failure shows a retry.
    const dataReady = ready!==false && !failed;
    const key = 'pb_night_v3_'+uid;
    const get = k=>{try{return localStorage.getItem(key+k)}catch{return null}};
    const put = (k,v)=>{try{localStorage.setItem(key+k,v)}catch{}};
    const host = document.createElement('div');
    host.className='nc-host';
    const root = host.attachShadow({mode:'open'});
    root.innerHTML = `<style>:host{display:block;--mint:var(--accent,#64f4c9);--peach:var(--copper,#ffb176);--street:url(/pb-night.webp);font:14px 'Space Mono',monospace;color:var(--text,#eefbf8)}
*{box-sizing:border-box}[hidden]{display:none!important}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.spread{justify-content:space-between}
button,select{font:600 12px 'Space Mono',monospace;cursor:pointer;background:var(--surface2,#123034);border:1px solid var(--border,#315053);color:inherit;border-radius:6px;padding:8px 10px}
button:focus-visible,button:hover,button[aria-pressed=true]{border-color:var(--mint);color:var(--mint)}
button:disabled{opacity:.55;cursor:default}.primary{background:var(--mint);color:var(--text-on-accent,#032521)}.primary:hover{color:var(--text-on-accent,#032521)}
.hero{border:1px solid var(--border,#245458);border-radius:9px;display:flex;align-items:center;isolation:isolate;overflow:hidden;position:relative;margin:0 0 16px}
.hero .actions{margin-top:16px}.primary,.actions button{font-size:12px}.chev{margin-left:auto}
#overview{display:grid;grid-template-columns:1.34fr 1fr;gap:16px;margin:0 0 16px}
#overview.solo{grid-template-columns:1fr}
section,dialog{border:1px solid var(--border,#295054);border-radius:10px;background:var(--surface,#091e22);padding:16px;color:inherit}
section{display:flex;flex-direction:column;gap:10px;min-width:0}
small{font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--peach)}
#value{font:800 clamp(24px,4vw,41px) 'Orbitron',sans-serif;overflow-wrap:anywhere}
#ranges button{padding:5px;font-size:11px}
#plot{width:100%;height:130px;color:var(--mint)}#change,#page{font-size:12px}
.stats{border-top:1px solid var(--border,#275050);margin-top:auto;padding-top:12px}
.stats b{display:block;font-size:19px}
/* clickable collection counts (item 2): native buttons, >=44px target, teal hover/press, visible focus; inactive until data loads */
.nc-count{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:2px;min-height:44px;padding:4px 6px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background .12s,color .12s}
.nc-count:hover:not(:disabled),.nc-count:hover:not(:disabled) small{color:var(--mint)}
.nc-count:hover:not(:disabled){background:var(--border,#163b3b)}
.nc-count:active:not(:disabled){background:#123b3d}
.nc-count:focus-visible{outline:2px solid var(--mint);outline-offset:2px}
.nc-count:disabled{cursor:default}
.stage{background:linear-gradient(#00161988,#03181999),var(--street) center 50%/cover;padding:9px;border-radius:8px;flex-wrap:nowrap}
#board{display:grid;position:relative;grid-gap:4px;width:min(62%,165px);aspect-ratio:245/342;background-size:cover;background-position:center;overflow:hidden;touch-action:pan-y}
#board>div{min-width:0;min-height:0}.slot{overflow:hidden;position:relative;font-size:10px;background:var(--surface,#042124);border-radius:4px;overflow-wrap:anywhere}
.slot img{display:block;width:100%;height:100%;object-fit:contain}
#books{flex:1;min-width:0}dialog{width:min(92vw,480px)}dialog::backdrop{background:#031314dc}#card{width:100%;margin:12px 0}
#weather{background:repeating-linear-gradient(transparent 0 14px,#adfff925 14px 20px) 20% 0/1px 96px no-repeat}
#weather:before,#weather:after{content:"";position:absolute;inset:-80px 0;background:radial-gradient(ellipse 1px 5px at 10px 14px,#abfff95c,transparent) 0 0/57px 71px;animation:rain 1s linear infinite}
#weather:after{left:24px;animation-duration:.75s;opacity:.55}
@keyframes rain{to{background-position:0 71px}}
:host(.paused) *,:host(.offscreen) *,:host(.offscreen) #weather:before,:host(.offscreen) #weather:after{animation-play-state:paused!important}
:host(.paused) #weather{display:none}
@media(max-width:850px){#overview{grid-template-columns:1fr;gap:12px}section{padding:12px}.actions{position:absolute;bottom:12px;left:12px;right:12px;flex-wrap:nowrap}.actions button{flex:1;padding:10px 1px;font-size:11px}#plot{height:100px}#overview .stats{order:1}#overview .chartwrap{order:2}}
.hero{height:277px;padding:24px 30px;background:#031b1e}.hero:before{display:none}.scene,#sky,#weather{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.scene{z-index:-1;overflow:hidden}.scene:after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#041719 1%,#041719fa 24%,#04171900 65%),linear-gradient(0deg,#04171994,transparent 30%)}#sky{background:var(--street) right 50%/76% auto no-repeat;image-rendering:pixelated;filter:brightness(1.22)}.morning #sky{filter:brightness(1.42) saturate(.9)}.dusk #sky{filter:sepia(.42) saturate(1.65)}.train{position:absolute;top:31%;width:28%;height:10px;background:repeating-linear-gradient(90deg,#f5b27d 0 7px,#163638 7px 11px,#ffd8a4 11px 16px,#102e32 16px 22px);border-block:2px solid #11555b;box-shadow:0 3px #041819;animation:cross 17s linear infinite;opacity:.8;left:110%}@keyframes cross{0%,36%{left:110%}72%,100%{left:14%}}
.identity{position:relative;z-index:1;width:355px}#passport{display:flex;align-items:center;gap:16px;color:var(--text,#effff7);text-align:left;background:none;border:0;padding:0}#passport small,#place{color:var(--peach);letter-spacing:1.3px;font:bold 11px monospace}.handle{display:block;font-size:39px;line-height:1.14;letter-spacing:-1.6px;font-weight:850}.rank,.progress{color:var(--mint);font:700 12px monospace}.portrait{display:grid;place-items:center;width:86px;aspect-ratio:1;background:linear-gradient(135deg,#188981,#133038 63%,#835a39);border:2px solid #70dbbd;box-shadow:inset 0 0 0 4px #052025;clip-path:polygon(9% 0,91% 0,100% 9%,100% 91%,91% 100%,9% 100%,0 91%,0 9%)}.portrait img{width:96%;image-rendering:pixelated}#passport:hover .portrait{border-color:#ffb579}.progress{margin:17px 0;color:#bad3cf;font-size:11px;max-width:329px}.track{height:8px;background:#20393d;margin-top:6px;mask-image:repeating-linear-gradient(to right,black 0 8px,transparent 8px 10px)}#bar{width:74%;height:100%;background:linear-gradient(90deg,#209d93,#8affe1);transition:width .4s}.actions{margin:0}#place{position:absolute;top:12px;right:15px;display:flex;align-items:center;gap:12px;background:#021414cb;padding:3px 4px 3px 10px}#clock{color:var(--text,#fff)}#motion{font:13px monospace;padding:4px 7px;background:#0a2829}#duo{position:absolute;bottom:52px;right:7%;display:flex;align-items:end;justify-content:center;width:36%;height:67%;background:none;border:none;padding:0;filter:drop-shadow(0 7px 3px #001416aa)}#duo img{height:98%;max-width:54%;object-fit:contain;object-position:bottom;image-rendering:pixelated;animation:idle 2.7s steps(2) infinite}#duo img+img{animation-delay:-1.35s;height:86%;margin-left:-7%}@keyframes idle{0%,100%{translate:0 0}50%{translate:0 -4px}}#speech{position:absolute;bottom:13px;right:2%;width:46%;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;background:#041819ef;text-align:left;border:1px solid #70bda7;color:var(--text,#fff);font:600 13px/1.4 monospace;box-shadow:inset 0 0 0 3px #112d30,0 3px #031012}#speech b,.chev{color:var(--peach)}.chev{font-size:17px}#passcard{display:block;width:100%;margin:16px 0;border:1px solid #508c80;border-radius:8px}.paused *{animation-play-state:paused!important;transition:none!important}.paused #weather{display:none}
@media(max-width:850px){.hero{height:257px;padding:16px;align-items:start}.identity{width:100%;position:static}.scene:after{background:linear-gradient(90deg,#041719f7,#041719be 29%,transparent 75%),linear-gradient(0deg,#031518 0 19%,transparent 66%)}#sky{background-size:cover;background-position:center 47%}#passport{gap:8px;flex-wrap:wrap;max-width:49%}.portrait{width:54px}.handle{font-size:28px}#passport small{font-size:9px;letter-spacing:.3px}.rank{font-size:10px}.progress{width:41%;margin:12px 0;font-size:10px}#place{top:12px;right:9px;font-size:9px;gap:6px;letter-spacing:0}#duo{height:48%;width:49%;right:2%;bottom:112px}#speech{bottom:61px;left:12px;right:12px;width:calc(100% - 24px);font-size:12px;padding:6px 10px;min-height:44px}.actions{bottom:12px}.hero .identity{width:100%}}
@media(max-width:524px){.hero{padding:13px;height:282px}#passport{display:block}#passport small{display:block;margin-top:5px}.portrait{width:46px}.handle{font-size:25px}.progress{margin-top:7px;width:45%}#duo{width:58%;right:-2%}#next{display:none}#place{gap:4px}#motion{padding:6px 8px}.train{height:7px;top:23%}}
@media(max-width:359px){#place span{display:none}#speech{font-size:11px}}

.handle{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:215px}
#passport{min-width:0}.hero #passport>span:last-child{min-width:0}.hero .actions{flex-wrap:nowrap}
@media(max-width:850px){.handle{max-width:140px}.hero .actions button{font-size:11px}.identity{position:static}}
@media(max-width:524px){.hero{height:290px}#place{font-size:8px}#speech{font-size:11px}#passport{max-width:48%}}
button.progress{appearance:none;-webkit-appearance:none;background:none;border:0;padding:0;text-align:left;cursor:pointer;display:block}
button.progress:focus-visible,.slot.tappable:focus-visible{outline:2px solid var(--mint);outline-offset:2px}
.slot.tappable{cursor:pointer}
#ranges{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:3px;flex:1 1 240px}
#ranges button{min-height:38px;padding:4px 0}
#ranges button[aria-pressed=true]{background:rgba(var(--accent-rgb),.1)}
#overview .expanded{grid-column:1/-1}
#overview:has(.expanded){grid-template-columns:1fr}
#overview:has(.expanded) #feature{width:100%;max-width:500px;justify-self:center}
#expand{display:flex;align-items:center;gap:8px;flex-wrap:wrap;text-align:left;padding:0;border:0;background:none;max-width:100%;min-height:44px}
#expand:disabled{opacity:1}
#expand:enabled:after{content:'Inspect ↗';color:var(--mint);font-size:12px}
.expanded #expand:after{content:'Close ×'}
.expanded #plot{height:clamp(170px,32vh,320px);cursor:crosshair;touch-action:pan-y}
#sample{width:100%;min-height:44px;accent-color:var(--mint);margin:0}
#point{display:block;color:var(--mint);font-weight:bold}
#costs{max-height:85dvh;overscroll-behavior:contain}
#costRows button{display:flex;width:100%;justify-content:space-between;align-items:center;gap:8px;min-height:48px;text-align:left;margin:6px 0}
#costRows span{min-width:0;overflow-wrap:anywhere}
#costRows b{color:var(--mint)}
#costRows small{display:block;text-transform:none;letter-spacing:0;color:var(--muted)}
#costs button{min-height:44px}
#costs h2{font-size:16px;margin:0;color:var(--peach)}
@media(max-width:760px){
  #overview .expanded .chartwrap{order:0}
  .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:stretch;gap:4px}
  .nc-count{justify-content:space-between;padding:6px 2px;overflow-wrap:anywhere}
  .stats small{font-size:10px;letter-spacing:0}
  .hero .actions button,#feature button,#feature select,#ranges button{min-height:44px}
  .hero .actions button{padding-inline:4px;flex:1;white-space:nowrap}
  .hero .actions{gap:4px}
}
</style><div class=hero>
<div class=scene aria-hidden=true><div id=sky></div><div class=train></div><div id=weather></div></div>
<div class=identity><button id=passport aria-label="Open collector passport"><span class=portrait><img id=avatar src="/sprites/moth-wave.webp" alt=""></span><span><small>COLLECTOR PASSPORT</small><span class=handle></span><span class=rank><span id=dna>Collector</span> &nbsp; · &nbsp; LV <span id=level></span></span></span></button>
<button id=xpbtn type=button class=progress aria-label="Open badges and progression"><div class="row spread"><span id=xp></span><span id=next></span></div><div class=track><div id=bar></div></div></button>
<div class="row actions"><button class=primary data-go="Scan card">Scan card</button><button data-go="Add card">Add card</button><button data-go="My binder">My binder</button></div></div>
<button id=duo aria-label="Talk to Moth and Duffalo"><img id=duff src="/pb-pull.webp" alt="Duffalo"><img id=moth src="/sprites/moth-suspicious.webp" alt="Moth"></button>
<div id=place><span>NIGHT CITY</span> <time id=clock></time><button id=motion aria-label="Pause animation">Pause</button></div>
<button id=speech aria-label="Next dialogue"><span id=line aria-live=polite><b id=speaker></b><span id=quote></span></span><span class=chev>▸</span></button>
</div>
<div id="overview">
<section><div class="row spread"><small>Collection value</small><div id="ranges"><button data-days="1">1D</button><button data-days="7">7D</button><button data-days="30">1M</button><button data-days="90">3M</button><button data-days="365">1Y</button><button data-days="100000">All</button></div></div>
<button id="expand" disabled aria-expanded="false" aria-controls="inspection"><strong id="value"></strong></button><div id="change"></div><div class="chartwrap"><svg viewBox="0 0 600 150" id="plot" role="img" aria-label="Portfolio value over time" preserveAspectRatio="none"></svg><small id="dates"></small><div hidden id="inspection"><output id="point"></output><input type="range" id="sample" min="0" step="1" aria-label="Snapshot date"></div></div>
<div class="row spread stats"><button type="button" class="nc-count" id="ownedBtn"><small>Owned copies</small><b id="owned"></b></button><button type="button" class="nc-count" id="wishBtn"><small>Ghost cards</small><b id="wish"></b></button><button type="button" class="nc-count" id="listedBtn"><small>Listings</small><b id="listed"></b></button></div></section>
<section id="feature"><div class="row spread"><small>Featured binder</small><button id="pin">Pin page</button></div>
<div class="row"><select id="books" aria-label="Binder"></select><select id="layout" aria-label="Page layout"><option value="3x3">3×3</option><option value="2x2">2×2</option><option value="1x1">1×1</option></select></div>
<div class="row spread stage"><button id="prev" aria-label="Previous page">‹</button><div id="board"></div><button id="nextPage" aria-label="Next page">›</button></div>
<div class="row spread"><span id="page"></span><button id="open">View page</button></div></section>
</div>
<dialog id="costs" aria-labelledby="costTitle">
<div class="row spread"><h2 id="costTitle">Cost basis</h2><button id="closeCosts">Close</button></div>
<p id="costInfo"></p><div id="costRows"></div><button id="moreCosts">Show more</button></dialog>
<dialog id="pass"><div class="row spread">Collector passport <button id="closePass">Close</button></div><img id="city" hidden alt=""><canvas width="900" height="570" id="card"></canvas><div class="row spread"><button id="badges">Badges</button><button class="primary" id="download">Save PNG</button></div></dialog>
`;
    const $ = s=>root.querySelector('#'+s);
    const ring = content.querySelector('.ndash-ribbon-wrap');
    const controls = root.querySelectorAll('[data-go]');
    controls[0].onclick=()=>openScanCard();
    controls[1].onclick=()=>navigate('addCard');
    controls[2].onclick=allCards;
    const user = currentUser.username || 'Collector';
    root.querySelector('.handle').textContent=user;
    const progress = _pbGetProgression();
    $('level').textContent=progress.level;
    $('next').textContent='LV '+(progress.level+1);
    $('bar').style.width=100*progress.intoLevel/progress.perLevel+'%';
    $('xp').textContent=progress.intoLevel+' / '+progress.perLevel+' XP';
    $('owned').textContent=dataReady?totalCards.toLocaleString():'—';
    $('wish').textContent=dataReady?ghostCards.length:'—';
    $('listed').textContent=dataReady?activeSales:'—';
    // Clickable counts (item 2): active only once data is ready, each opening the
    // records behind the number. Owned/Ghost reuse the binder's is_ghost filter so
    // the count and the list it opens always agree; Listings opens My Listings.
    [['ownedBtn',()=>window.openBinderFiltered&&window.openBinderFiltered('owned')],
     ['wishBtn', ()=>window.openBinderFiltered&&window.openBinderFiltered('ghost')],
     ['listedBtn',()=>window.switchAccountTab&&window.switchAccountTab('myListings')]].forEach(([id,fn])=>{
      const b=$(id); if(!b)return;
      b.disabled=!dataReady; b.setAttribute('aria-disabled',String(!dataReady));
      b.onclick=dataReady?fn:null;
    });
    const muted=progress.muted||document.documentElement.classList.contains('no-frills');
    const lines=[['Moth','We came here for sleeves.','inspect','suspicious'],['Duffalo','Exactly. These cards need sleeves.','point','confused'],['Moth','One more card. Then we go home.','wave','wave']];
    let line=0;
    function say([speaker,text,d,m]){
      $('speaker').textContent=speaker.toUpperCase()+' ';
      $('quote').textContent=text;
      $('duff').src=d==='pull'?'/pb-pull.webp':'/sprites/duffalo-'+d+'.webp';
      $('moth').src='/sprites/moth-'+m+'.webp';
    }
    function next(){say(lines[line++%lines.length])}
    if(muted){
      $('speech').hidden=true;
      $('duo').disabled=true;
    } else if(reaction?.uid===uid && Date.now()-reaction.at<120000) say(reaction.line);
    else next();
    $('speech').onclick=$('duo').onclick=next;
    let pause=muted||matchMedia('(prefers-reduced-motion: reduce)').matches||get('_pause')==='1';
    let timer;
    function motion(){
      host.classList.toggle('paused',pause);
      $('motion').textContent=pause?'Play':'Pause';
      $('motion').setAttribute('aria-label',pause?'Play animation':'Pause animation');
    }
    $('motion').onclick=()=>{pause=!pause;put('_pause',pause?'1':'0');motion()};
    motion();
    function tick(){
      const d=new Date(),h=d.getHours();
      $('clock').textContent=d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false});
      $('sky').parentElement.className='scene '+(h>=6&&h<16?'morning':h>=16&&h<20?'dusk':'night');
    }
    tick();
    function passport(){
      const dialog=$('pass');
      const canvas=$('card'),g=canvas.getContext('2d');
      const write=(text,x,y,n,col='#e5fff4',max=790)=>{
        g.fillStyle=col;g.font='bold '+n+'px monospace';g.fillText(text,x,y,max);
      };
      const badges=BADGE_DEFS.filter(b=>_hasBadge(b.id)).slice(-3);
      function draw(){
        g.fillStyle='#052025';g.fillRect(0,0,900,570);
        const bg=$('city');
        if(bg.naturalWidth)g.drawImage(bg,0,605,941,596,0,0,900,570);
        g.fillStyle='#011417c9';g.fillRect(0,0,900,570);
        g.strokeStyle='#8ceccc';g.lineWidth=3;g.strokeRect(18,18,864,534);
        write('PATHBINDER  /  COLLECTOR PASSPORT',48,72,28,'#ffbf81');
        const avatar=$('avatar');
        if(avatar.naturalWidth)g.drawImage(avatar,46,110,269,269);
        write(user,337,190,64,'#effff7',498);
        write($('dna').textContent,337,250,34,'#73ffce',498);
        write('LV '+progress.level+'   /   '+progress.xp+' XP',337,317,31,'#eafff7',498);
        write(totalCards.toLocaleString()+' CARDS',337,372,28,'#cdeee3',498);
        // Badges: single row when names fit; two wider rows when any name is
        // long, so long names keep their size instead of being squeezed into a
        // narrow cell. Applies to both the on-screen card and the exported PNG.
        if(badges.length){
          g.font='bold 28px monospace';
          const wide=badges.some(b=>g.measureText(b.name).width>240);
          if(!wide)badges.forEach((b,i)=>write(b.name,54+i*275,486,28,'#ffce94',250));
          else badges.forEach((b,i)=>write(b.name,i===2?54:54+(i%2)*416,i<2?470:512,26,'#ffce94',i===2?812:400));
        }else write('COLLECTION IN PROGRESS',54,486,24,'#ffbf81');
      }
      $('city').onload=$('avatar').onload=draw;
      $('city').src='/pb-night.webp';
      draw();
      dialog.showModal();
      $('download').onclick=()=>{
        draw();
        const a=document.createElement('a');
        a.href=canvas.toDataURL('image/png');a.download='PathBinder-Passport.png';a.click();
      };
    }
    $('passport').onclick=passport;
    // XP/progress bar opens Badges + progression (the passport portrait/name
    // stay linked to the passport dialog above — they are a separate button).
    { const _xpb=$('xpbtn'); if(_xpb) _xpb.onclick=()=>{try{switchAccountTab('badges')}catch(_){}}; }
    $('closePass').onclick=()=>$('pass').close();
    $('badges').onclick=()=>{$('pass').close();switchAccountTab('badges')};
    // Snapshot data is daily. Show actual endpoints and never interpolate missing history.
    $('value').textContent=failed?'Unavailable':(dataReady?money(totalValue):'—');
    const today=new Date().toISOString().slice(0,10);
    const points=new Map();
    if(dataReady&&hasPriceTracking()) for(const row of snapshots||[]){
      const date=row.snapshot_date,amount=Number(row.total_value);
      if(row.total_value!=null&&Number.isFinite(amount)&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&date<today)points.set(date,amount);
    }
    if(dataReady)points.set(today,totalValue); // add today's point only once the value is confirmed
    const expand=$('expand'), sample=$('sample'), plot=$('plot');
    const valuePanel=expand.closest('section');
    function expandChart(open){
      valuePanel.classList.toggle('expanded',open);
      expand.setAttribute('aria-expanded',String(open));
      $('inspection').hidden=!open;
      plot.querySelector('#marker')?.remove();
      if(open) sample.oninput();
    }
    expand.onclick=()=>expandChart($('inspection').hidden);
    valuePanel.onkeydown=e=>{
      if(e.key==='Escape'&&!$('inspection').hidden){expandChart(false);expand.focus()}
    };
    function chart(days){

      const start=Date.parse(today)-days*86400000;
      const data=[...points].filter(([d])=>Date.parse(d)>=start).sort(([a],[b])=>a.localeCompare(b));
      root.querySelectorAll('[data-days]').forEach(b=>b.setAttribute('aria-pressed',Number(b.dataset.days)===days));
      $('plot').replaceChildren();
      $('dates').textContent='';
      expand.disabled=data.length<2;
      if(data.length<2){
        expandChart(false);
        $('change').style.color='';
        $('change').textContent=hasPriceTracking()?'History needs two snapshots in this range.':'Portfolio history is available with price tracking.';
        $('plot').setAttribute('hidden','');return;
      }
      $('plot').removeAttribute('hidden');
      const amounts=data.map(x=>x[1]),min=Math.min(...amounts),max=Math.max(...amounts);
      const first=Date.parse(data[0][0]),span=Date.parse(today)-first;
      const xy=data.map(([d,y])=>[600*(Date.parse(d)-first)/span,max===min?70:130-118*(y-min)/(max-min)]);
      const gain=totalValue-amounts[0];
      $('change').textContent=(gain>0?'+':'')+money(gain)+' since '+data[0][0];
      $('change').style.color=gain<0?'var(--red)':'var(--accent)';
      $('dates').textContent=data[0][0]+'  —  '+today;
      $('plot').innerHTML='<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".35"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="M'+xy.join(' L')+' L600 150H0Z" fill="url(#fade)"/><polyline points="'+xy.join(' ')+'" stroke="currentColor" stroke-width="3" fill="none"/>';
      sample.max=String(data.length-1);
      sample.value=sample.max;
      sample.oninput=()=>{
        const i=Number(sample.value), [date,amount]=data[i], [x,y]=xy[i];
        const label=date+' · '+money(amount);
        $('point').textContent=label;
        sample.setAttribute('aria-valuetext',label);
        let marker=plot.querySelector('#marker');
        if(!marker){
          marker=document.createElementNS('http://www.w3.org/2000/svg','path');
          marker.id='marker';
          marker.setAttribute('stroke','var(--peach)');
          marker.setAttribute('stroke-width','3');
          plot.append(marker);
        }
        marker.setAttribute('d','M'+x+' 0V150 M'+(x-7)+' '+y+'h14');
      };
      function inspect(e){
        if($('inspection').hidden)return;
        const rect=plot.getBoundingClientRect(), x=600*(e.clientX-rect.left)/rect.width;
        const nearest=xy.reduce((best,p,i)=>Math.abs(p[0]-x)<Math.abs(xy[best][0]-x)?i:best,0);
        if(Number(sample.value)!==nearest){sample.value=nearest;sample.oninput()}
      }
      plot.onpointerdown=plot.onpointermove=inspect;
      if(!$('inspection').hidden)sample.oninput();
    }
    root.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{put('_range',b.dataset.days);chart(Number(b.dataset.days))});
    if(failed){
      // Load error (online, no cache): surface a retry, never a $0 balance.
      const c=$('change');c.textContent='Couldn’t load your collection. ';c.style.color='var(--red)';
      const retry=document.createElement('button');retry.textContent='Retry';retry.className='primary';retry.style.cssText='margin-left:8px;padding:3px 10px;font-size:11px';
      retry.onclick=()=>{try{const p=(typeof loadCollection==='function')?loadCollection():null;if(p&&p.then)p.then(()=>{try{renderDashboard()}catch(_){}},()=>{try{renderDashboard()}catch(_){}});else if(typeof renderDashboard==='function')renderDashboard();}catch(_){}};
      c.appendChild(retry);$('plot').setAttribute('hidden','');$('dates').textContent='';$('ranges').hidden=true;
    }else if(!dataReady){
      // Still loading: reserve the space, no chart, no $0 flash.
      $('change').textContent='';$('plot').setAttribute('hidden','');$('dates').textContent='';$('ranges').hidden=true;
    }else{
      $('ranges').hidden=!hasPriceTracking();
      const savedDays=Number(get('_range'));
      chart([1,7,30,90,365,100000].includes(savedDays)?savedDays:30);
    }
    // Use the same unsold, owned rows as the summary, including manually entered prices.
    const costCell=content.querySelector('[data-cost-basis]');
    if(costCell && dataReady){
      const trigger=document.createElement('button');
      trigger.type='button';
      trigger.className='ndash-sum-row ndash-sum-link';
      trigger.setAttribute('aria-haspopup','dialog');
      trigger.append(...costCell.childNodes);
      costCell.replaceWith(trigger);
      $('closeCosts').onclick=()=>$('costs').close();
      trigger.onclick=()=>{
        const rows=ownedCards.filter(c=>Number(c.purchase_price));
        $('costInfo').textContent=money(totalCost)+' across '+rows.length+' priced '+(rows.length===1?'entry':'entries')+'. Includes manual costs. Ghost and sold cards are excluded.';
        const list=$('costRows');
        list.replaceChildren();
        let offset=0;
        function more(){
          for(const c of rows.slice(offset,offset+25)){
            const button=document.createElement('button'), name=document.createElement('span');
            const detail=document.createElement('small'), amount=document.createElement('b');
            const qty=c.quantity||1;
            name.textContent=c.card_name||'Unknown card';
            detail.textContent=[c.set_name,qty+' × '+money(Number(c.purchase_price))].filter(Boolean).join(' · ');
            amount.textContent=money(qty*c.purchase_price);
            name.append(detail);
            button.append(name,amount);
            button.onclick=()=>{$('costs').close();openBinderCardDetail(c.id)};
            list.append(button);
          }
          offset+=25;
          $('moreCosts').hidden=offset>=rows.length;
        }
        $('moreCosts').onclick=more;
        more();
        $('costs').showModal();
        $('costs').scrollTop=0;
      };
    }
    const groups=new Map();
    for(const c of collectionItems){
      if(c.sold_offline||c.binder_id==null)continue;
      const id=String(c.binder_id);
      if(!groups.has(id))groups.set(id,[]);
      groups.get(id).push(c);
    }
    const choices=binders.filter(b=>groups.has(String(b.id)));
    let pin;
    try{pin=JSON.parse(get('_pin'))}catch{}
    const match=choices.find(b=>String(b.id)===pin?.id);
    let selected=match||choices.find(b=>Object.keys(b.page_art||{}).length)||choices[0];
    let index=match?Number(pin.index)||0:0,view=match&&['1x1','2x2','3x3'].includes(pin.view)?pin.view:'3x3';
    let pages,count,cols,swiping=false;
    function safeUrl(raw){
      if(!raw)return '';
      try{const u=new URL(raw,location.origin);return (u.protocol==='https:'||u.origin===location.origin)?u.href:''}catch{return ''}
    }
    function paint(){
      const board=$('board');
      board.replaceChildren();
      board.style.cssText='';
      board.style.gridTemplateColumns='repeat('+cols+',1fr)';
      board.style.gridTemplateRows='repeat('+cols+',1fr)';
      const entry=_artEntry(selected,view,index+1);
      const art=_pageRegions(entry).map(r=>({...r,url:safeUrl(r.url)}));
      if(entry?.bg)board.style.backgroundColor=entry.bg;
      if(safeUrl(entry?.bgUrl))board.style.backgroundImage='url("'+safeUrl(entry.bgUrl)+'")';
      if(entry?.bg||entry?.bgUrl)board.style.padding='6%';
      board.innerHTML=_pbRegionBg(art,cols);
      for(let i=0;i<cols*cols;i++){
        const card=pages[index]?.[i];
        if(!card){board.insertAdjacentHTML('beforeend',_pbRegionCell(art,i,cols,4,false));continue}
        const slot=document.createElement('div');
        slot.className='slot';
        slot.textContent=card.card_name||'Card';
        if(safeUrl(card.card_image_url)){
          const img=new Image();img.alt=slot.textContent;img.src=safeUrl(card.card_image_url);
          slot.replaceChildren(img);
        }
        if(card.id!=null){
          const cid=card.id;
          slot.classList.add('tappable');
          slot.setAttribute('role','button');
          slot.tabIndex=0;
          slot.setAttribute('aria-label',(card.card_name||'Card')+' details');
          // Tap opens the card's detail; a horizontal swipe (which flips the
          // page) sets `swiping` so the synthesized click is ignored. View Page
          // (#open) still navigates to the exact binder/layout/page.
          slot.onclick=()=>{if(swiping)return;try{openBinderCardDetail(cid)}catch(_){}};
          slot.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();try{openBinderCardDetail(cid)}catch(_){}}};
        }
        board.append(slot);
      }
      $('page').textContent='Page '+(index+1)+' of '+count;
      $('prev').disabled=index===0;
      $('nextPage').disabled=index===count-1;
      $('pin').textContent=pin?.id===String(selected.id)&&pin.view===view&&index===pin.index?'Pinned':'Pin page';
    }
    function build(){
      cols=_viewCols(view);
      pages=_pageFlowLayout(groups.get(String(selected.id)),cols*cols,_blanksByView(selected,view));
      count=Math.max(pages.length,_maxArtPageForView(selected,view));
      index=Math.max(0,Math.min(count-1,Math.floor(index)));
      paint();
    }
    if(selected){
      choices.forEach(b=>$('books').add(new Option(b.name||'Binder',String(b.id))));
      $('books').value=String(selected.id);
      $('layout').value=view;
      $('books').onchange=()=>{selected=choices[$('books').selectedIndex];index=0;build()};
      $('layout').onchange=()=>{view=$('layout').value;index=0;build()};
      $('prev').onclick=()=>{if(index>0){index--;paint()}};
      $('nextPage').onclick=()=>{if(index<count-1){index++;paint()}};
      $('pin').onclick=()=>{
        pin={id:String(selected.id),view,index};put('_pin',JSON.stringify(pin));paint();
        if(!muted)say(['Moth','Page '+(index+1)+' is in the spotlight.','point','wave']);
      };
      $('open').onclick=()=>{
        navigate('collection');selectBinder(selected.id);setBinderView(view);binderPage=index;renderBinder();
      };
      const board=$('board'); let start;
      board.ontouchstart=e=>{start=e.touches[0]};
      board.ontouchend=e=>{
        if(!start)return;
        const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY;
        if(Math.abs(dx)>Math.max(50,Math.abs(dy))){swiping=true;setTimeout(()=>{swiping=false;},350);$(dx<0?'nextPage':'prev').click();}
        start=null;
      };
      build();
    }else{
      $('feature').hidden=true;
      $('overview').classList.add('solo');
    }
    // Mount only after successful rendering so the original ribbon remains a fallback.
    ring.before(host);
    ring.hidden=true;
    ring.style.display='none';
    // Dedup: the hero already shows collection value + the portfolio chart, so
    // the light-DOM "Portfolio Value" chart panel and the Value Summary
    // "Portfolio" row below repeat the same figure. Suppress them only now that
    // the hero has rendered — if mount had bailed earlier they stay as fallback.
    try{
      content.querySelectorAll('[data-panel-id="portfolio"]').forEach(el=>{el.style.display='none';});
      content.querySelectorAll('[data-panel-id="value-summary"] .ndash-sum-row').forEach(row=>{
        const l=row.querySelector('.ndash-sum-l');
        if(l&&l.textContent.trim().toLowerCase()==='portfolio')row.style.display='none';
      });
      // The hero's first control IS Scan Card, so the lower "Scan Card" panel
      // just repeats it. Hide it (kept as fallback if mount bailed above). The
      // separate vendor+ "Scan Product" panel is distinct and stays.
      content.querySelectorAll('[data-panel-id="scan-cta"]').forEach(el=>{el.style.display='none';});
    }catch(_){}
    const promotions=content.querySelector('.nc-promos');
    if(promotions)promotions.hidden=!promotions.querySelector('div,section,article');
    const body=content.querySelector('.ndash-wrap');
    const dna=content.querySelector('#collectorDnaCard');
    if(dna)body.append(dna);
    const old=content.querySelector('[data-panel-id="binder"] .ndash-panel-link:last-of-type');
    if(old&&old.textContent.includes('VIEW ALL'))old.onclick=allCards;
    active={host,uid,root};
    const observer=new IntersectionObserver(([e])=>{
      clearInterval(timer);
      host.classList.toggle('offscreen',!e.isIntersecting);
      if(e.isIntersecting){tick();timer=setInterval(tick,30000)}
    });
    observer.observe(host);
    const clean=new MutationObserver(()=>{
      if(host.isConnected)return;
      observer.disconnect();clean.disconnect();clearInterval(timer);
      if(active?.host===host)active=null;
    });
    clean.observe(content,{childList:true,subtree:true});
    accountMenu();
  }
  window.PBNight={
    mount,
    dna(el,label){
      if(active?.uid===currentUser?.id&&el.isConnected&&active.host.isConnected)
        active.root.querySelector('#dna').textContent=label||'Collector';
    },
    added(row){
      if(!currentUser||!row||row.is_ghost)return;
      const duplicate=collectionItems.some(c=>!c.is_ghost&&!c.sold_offline&&
        row.api_card_id&&c.api_card_id===row.api_card_id&&
        (c.variant||'normal')===(row.variant||'normal')&&(c.language||'EN')===(row.language||'EN'));
      reaction={uid:currentUser.id,at:Date.now(),line:duplicate?
        ['Moth','Another copy? Better centering, right?','inspect','suspicious']:
        ['Duffalo','New card! I saved you a pocket.','pull','celebrate']};
    }
  };
})();
