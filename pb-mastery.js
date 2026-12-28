/* pb-mastery.js — "Set Mastered" celebration + shareable flex card.
 *
 * Lazy-loaded by pb-app.js (_ensureMastery) the first time a set detail
 * opens, so it never touches initial load. Fully self-contained: injects
 * its own CSS, owns its overlay DOM, builds the flex card on a 2D <canvas>
 * with a preview before native share or download. Recaps use owner-scoped
 * collection data supplied by pb-app.
 *
 * Contract (the ONLY surface pb-app depends on):
 *   window.PBMastery.onSetProgress({ key, name, game, baseOwned, baseTotal,
 *                                    rhOwned, rhTotal, handle, progEl, fromAdd })
 *   window.PBMastery.celebrate(info)   // manual replay
 *
 * "Mastered" = base complete AND (no reverse-holo slots OR all RH owned).
 * Auto-fires once per set (localStorage seen-guard) and only on the add that
 * completes it (fromAdd). The Flex button is shown whenever a mastered set is
 * viewed, so pre-existing completions can still flex. No emoji — only the
 * project's geometric palette (◈ ◆ ✓).
 */
(function () {
  "use strict";
  if (window.PBMastery) return; // idempotent against double-injection races


  var SEEN_KEY = "pb_mastered_celebrated"; // [key,...] already auto-celebrated
  var SHOW_KEY = "pb_showcase_sets";       // [{key,name,game,ts},...] pinned
  var MASCOT_KEY = "pb_mastery_mascot";    // "duffalo" | "moth"
  var RECAP_KEY  = "pb_set_recaps";        // { key: recapSnapshot } cached for cold opens

  function readArr(key) { try { return JSON.parse(localStorage.getItem(key) || "[]"); } catch (_) { return []; } }
  function writeArr(key, arr) { try { localStorage.setItem(key, JSON.stringify(arr)); } catch (_) {} }
  function readObj(key) { try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch (_) { return {}; } }
  function writeObj(key, obj) { try { localStorage.setItem(key, JSON.stringify(obj)); } catch (_) {} }
  // Recap snapshot cache — lets a cold re-open from the showcase (after a
  // reload, when pb-app's in-memory set context is gone) still show the journey.
  function _loadCachedRecap(k) { if (!k) return null; var m = readObj(RECAP_KEY); return (m && m[k]) ? m[k] : null; }
  function _cacheRecap(k, recap) {
    if (!k || !recap) return;
    var m = readObj(RECAP_KEY);
    m[k] = recap;
    var keys = Object.keys(m);
    if (keys.length > 60) delete m[keys[0]]; // cap — cannot grow without bound
    writeObj(RECAP_KEY, m);
  }
  function toast(msg) { if (typeof window.showToast === "function") { try { window.showToast(msg); return; } catch (_) {} } }

  function mascot() { var m; try { m=localStorage.getItem(MASCOT_KEY); }catch(_){} return (m === "moth" || m === "duffalo") ? m : "duffalo"; }
  function setMascot(m) { try { localStorage.setItem(MASCOT_KEY, m); } catch (_) {} }

  function isMastered(p) {
    return p && p.baseTotal > 0 && p.baseOwned >= p.baseTotal &&
           (!p.rhTotal || p.rhOwned >= p.rhTotal);
  }

  function gameLabel(g) {
    var map = { "pokemon-en": "Pokémon", "pokemon-jp": "Pokémon · JP", mtg: "Magic", ygo: "Yu-Gi-Oh!", op: "One Piece" };
    return map[g] || "Trading cards";
  }

  function addToShowcase(info, btn) {
    var uid = window._pbMasteryUser?.();
    if (!uid) return;
    var arr = readArr(SHOW_KEY);
    if (!arr.some(function (x) { return x.uid === uid && x.key === info.key; })) {
      arr.unshift({ uid: uid, key: info.key, name: info.name, game: info.game, base: info.baseTotal, rh: info.rhTotal || 0, ts: Date.now() });
      writeArr(SHOW_KEY, arr.slice(0, 50));
    }
    if (btn) { btn.textContent = "✓ In showcase"; btn.disabled = true; btn.style.opacity = ".7"; }
    toast("Added to your showcase");
  }

  // Set journey model. Never return note text, locations, prices or helper IDs.
  function setJourney(rows, completed) {
    const slots=new Map(), counts={pulled:0,traded:0,bought:0,gift:0,unknown:0};
    let longest=null, tracked=null;
    const day=value=> {
      const d=String(value||'').slice(0,10);
      if(!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(Date.parse(d)))return null;
      return new Date(d).toISOString().slice(0,10)===d?d:null;
    };
    for(const r of rows){
      if(r.is_ghost||r.sold_offline||!r.slot)continue;
      const start=day(r.created_at),won=day(r.became_owned_at);
      if(start && (!tracked||start<tracked))tracked=start;
      const at=day(r.acquired_date)||day(r.purchase_date)||won||(!r.imported&&!r.trackingOnly&&!r.became_owned_at?start:null);
      if(at && completed && at>completed)continue;
      const prev=slots.get(r.slot);
      if(prev && (!at||prev.at && prev.at<=at))continue;
      slots.set(r.slot,{name:r.card_name,at,source:r.source==='marketplace'?'bought':r.source,
        chase:won && start && won>=start&&!r.imported?(Date.parse(won)-Date.parse(start))/86400000:null});
    }
    const cards=[...slots.values()].sort((a,b)=>String(a.at).localeCompare(String(b.at)));
    for(const r of cards){
      counts[Object.hasOwn(counts,r.source)?r.source:'unknown']++;
      if(r.chase!=null&&(!longest||r.chase>longest.days))longest={name:r.name,days:r.chase};
    }
    const known=cards.length>0&&cards.every(c=>c.at);
    const end=i=>known&&cards.filter(c=>c.at===cards.at(i).at).length===1?{name:cards.at(i).name,at:cards.at(i).at}:null;
    return {tracked,completed:known?cards.at(-1).at:null,first:end(0),final:end(-1),longest,counts,days:known?(Date.parse(cards.at(-1).at)-Date.parse(cards[0].at))/86400000:null};
  }
  function injectCss() {
    if(document.getElementById('pbm-css'))return;
    const css=document.createElement('style');
    css.id='pbm-css';
    css.textContent=`
      #pbmFlexBtn{flex:0 0 auto;border:0;cursor:pointer;font:bold 11px monospace;padding:12px;border-radius:9px;text-transform:uppercase;background:linear-gradient(#5affd8,#2bbfa7);color:#06231f}
      #pbmOverlay{margin:auto;box-sizing:border-box;width:min(96vw,450px);max-height:95dvh;overscroll-behavior:contain;overflow:auto;background:#06111b;color:#eafafa;padding:12px;border:1px solid #205453;border-radius:18px;font:14px system-ui}
      #pbmOverlay::backdrop{background:#020912ed;backdrop-filter:blur(7px)}
      #pbmOverlay .pbm-row{display:flex;align-items:center;gap:7px;margin-top:9px;justify-content:space-between}
      #pbmOverlay :is(button,select,a){box-sizing:border-box;flex:1;min-width:0;min-height:44px;padding:6px;border-radius:9px;font:600 14px system-ui;letter-spacing:normal;color:#eafafa;background:#0b202c;border:1px solid #265057;text-transform:none;cursor:pointer;text-align:center}
      #pbmOverlay :is(button,select,a):focus-visible{outline:2px solid #ffbc84}
      #pbmOverlay :disabled{opacity:.65;cursor:default}
      #pbmOverlay #pbmCard{display:block;width:100%;padding:0;border:none;background:none;min-height:0}
      #pbmOverlay .pbm-row select{font:600 14px system-ui;padding:4px}
      #pbmOverlay canvas{display:block;width:100%;border-radius:4.5%}
      #pbmOverlay .pbm-top{margin:0 0 6px;color:#66f8d9;font:bold 13px monospace}
      #pbmOverlay .pbm-top button{flex:0 0 44px;font-size:20px}
      #pbmOverlay #pbmShare,#pbmOverlay a{background:#54e7cd;color:#03221e}
      #pbmOverlay a{line-height:30px;text-decoration:none}
      #pbmOverlay [hidden]{display:none!important}
      #pbmOverlay p{font-size:13px;color:#bad1da;line-height:1.4;margin:10px 0}
    `;
    document.head.appendChild(css);
  }

  // The card itself is the export surface. Its state belongs to one dialog.
  async function celebrate(info){
    if(!info)return;
    injectCss();
    const previous=document.getElementById('pbmOverlay');
    if(previous){previous.close();previous.remove();}
    const uid=window._pbMasteryUser?.()||'';
    const key=uid && info.key ? JSON.stringify([uid,info.key]) : null;
    const dlg=document.createElement('dialog');
    dlg.id='pbmOverlay';
    dlg.setAttribute('aria-label','Set mastered');
    dlg.innerHTML=`<div class="pbm-row pbm-top">◈ PATHBINDER <button aria-label="Close" id="pbmClose">×</button></div>
      <button id="pbmCard" aria-label="Flip achievement card"><canvas width="1080" height="1350"></canvas></button>
      <div id="pbmMain">
        <div class="pbm-row"><button id="pbmFlip">View recap</button><button id="pbmShare">Share card ↗</button></div>
        <div class="pbm-row"><select aria-label="Card finish" id="pbmFinish"><option>Aurora foil</option><option>Copper foil</option></select>
        <select aria-label="Lead companion" id="pbmLead"><option value="duffalo">Duffalo</option><option value="moth">Moth</option></select></div>
        <div class="pbm-row"><button id="pbmShow">Add to showcase</button><button id="pbmReplay">↺ Replay</button></div>
      </div>
      <div id="pbmExport" hidden><p>Only the card above will be shared. Your notes, prices and other collectors’ names stay private.</p>
        <div class="pbm-row"><button id="pbmBack">Back</button><a download>Save PNG</a><button id="pbmSend" hidden>Share…</button></div>
      </div><div role="status"></div>`;
    const $=s=>dlg.querySelector(s),card=$('#pbmCard'),canvas=$('canvas'),g=canvas.getContext('2d');
    const active=()=>dlg.open && uid===(window._pbMasteryUser?.()||'');
    let back=false,copper=false,turning=false,frame,imgs=[],ready=false,journey=_loadCachedRecap(key),loading=true;
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    const base=Number(info.baseTotal),rh=Number(info.rhTotal)||0,total=base+rh;
    const title=info.name||'Master set',game=gameLabel(info.game);
    const date=d=>new Date(d+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
    const sources=['pulled','traded','bought','gift','unknown'];
    const mint='#68f8db',gold='#ffb276',white='#f2fcf9',gray='#a7bfcb',ink='#07131e';
    const handle=info.handle?'@'+String(info.handle).replace(/^@/,''):'Collector';
    const show=$('#pbmShow');
    if(readArr(SHOW_KEY).some(s=>s.uid===uid && s.key===info.key)){
      show.textContent='✓ In showcase';show.disabled=true;
    }
    show.onclick=()=>{if(active())addToShowcase(info,show)};
    $('#pbmClose').onclick=()=>dlg.close();
    dlg.onkeydown=e=>e.stopPropagation();
    dlg.onclose=()=>{cancelAnimationFrame(frame);dlg.remove();};
    document.body.appendChild(dlg);
    dlg.showModal();
    $('#pbmLead').value=mascot();
    const status=$('[role=status]');
    const lead=()=>$('#pbmLead').value==='moth';
    const pinned=()=>!$('#pbmExport').hidden;
    const muted=()=>reduce.matches||window._pbReactionsMuted?.();
    function box(x,y,w,h,r,fill,stroke,l=1){
      g.beginPath();g.roundRect(x,y,w,h,r);
      if(fill){g.fillStyle=fill;g.fill()}if(stroke){g.lineWidth=l;g.strokeStyle=stroke;g.stroke()}
    }
    function label(str,x,y,size,color=white,weight=700,align='center',mono=false,max=328){
      g.fillStyle=color;g.font=weight+' '+size+'px '+(mono?'monospace':'system-ui, sans-serif');g.textAlign=align;g.textBaseline='middle';g.fillText(str,x,y,max)
    }
    function poly(pts,color,stroke,width=1){
      g.beginPath();pts.forEach(([x,y])=>g.lineTo(x,y));g.closePath();g.fillStyle=color;g.fill();
      if(stroke){g.strokeStyle=stroke;g.lineWidth=width;g.stroke()}
    }
    function grad(stops,x=0,y=0,X=0,Y=500){
     const f=g.createLinearGradient(x,y,X,Y);stops.forEach((v,i)=>f.addColorStop(i/(stops.length-1),v));return f
    }
    function badge(accent,p){
     g.save();g.translate(200,161-12*(1-p));g.scale(.72+.28*p,.72+.28*p);
     for(const sign of [-1,1]){
     g.save();g.scale(sign,1);
     for(let k=0;k<3;k++){
     const y=-24+k*14;poly([[34,y+6],[82-k*10,y-6],[72-k*10,y+7],[34,y+15]],k===1?white:accent,ink,2);
     }g.restore()}
     for(const [radius,fill] of [[51,white],[48,accent],[44,ink],[39,accent],[37,'#0e2932']]){
     poly(Array.from({length:8},(_,i)=>[radius*Math.cos((i+.5)*Math.PI/4),radius*Math.sin((i+.5)*Math.PI/4)]),fill)}
     g.shadowColor=accent;g.shadowBlur=12;
     poly([[3,-28],[-19,4],[-3,4],[-11,29],[20,-6],[4,-6],[14,-28]],grad([white,accent],0,-20,0,22));g.restore()
    }
    function cover(img,x,y,w,h){
     if(!img)return;
     const scale=Math.max(w/img.width,h/img.height);
     g.save();g.beginPath();g.rect(x,y,w,h);g.clip();g.drawImage(img,x+(w-img.width*scale)/2,y+(h-img.height*scale)/2,img.width*scale,img.height*scale);g.restore()
    }
    function sprite(img,x,y,size){
     if(!img)return;
     const scale=size/Math.max(img.width,img.height);g.drawImage(img,x-img.width*scale/2,y-img.height*scale,img.width*scale,img.height*scale)
    }
    function paint(t=1){
     const a=copper?gold:mint,b=copper?mint:gold;
     g.setTransform(2.7,0,0,2.7,0,0);g.clearRect(0,0,400,500);
     const foil=grad([a,white,'#346577',b,'#274954',a],0,0,400,500);
     box(0,0,400,500,19,foil);box(3,3,394,494,17,ink);
     g.save();g.beginPath();g.roundRect(8,8,384,484,13);g.clip();
     cover(imgs[0],8,8,384,back?150:300);
     box(8,8,384,back?154:305,0,grad(back?['#05101aab',ink]:['#041422e8','#03141c33','#02111b11',ink],0,0,0,back?153:306));
     label('◈ PATHBINDER',24,30,12,a,800,'left',true);
     label(game.toUpperCase(),376,30,11,white,700,'right',true,175);
     if(!back){
      label('SET MASTERED',200,73,37,white,950);
      box(131,90,138,20,6,'#05101be6');
      label('✦   '+(copper?'COPPER':'AURORA')+'  FOIL   ✦',200,100,10,a,800,'center',true);
      badge(a,Math.min(1,t*3));
      const jump=t<.7?Math.abs(Math.sin(t/.7*Math.PI*2))*(1-t/.7)*31:0;
      sprite(imgs[lead()?2:1],80,274-jump,123);sprite(imgs[lead()?1:2],320,274-jump*.8,128);
      for(let i=0;i<42;i++){
       const x=200+Math.cos(i*2.399)*(42+i*4)*t,y=159+Math.sin(i*2.399)*(30+i*2)*t+25*t*t;
       if(y<110||y>245||Math.hypot(x-200,y-157)<49)continue;
       g.globalAlpha=.9-.5*t;box(x,y,i%3+1,i%3+2,0,[a,b,white][i%3]);g.globalAlpha=1;
      }
      const words=title.split(/\s+/);
      let split=1;
      for(let i=2;i<words.length;i++){
       const width=j=>Math.max(words.slice(0,j).join(' ').length,words.slice(j).join(' ').length);
       if(width(i)<width(split))split=i;
      }
      const two=title.length>11 && words.length>1;
      box(110,222,180,60,12,'#041222bd');
      label(two?words.slice(0,split).join(' '):title,200,two?239:252,22,white,850,'center',false,168);
      if(two)label(words.slice(split).join(' '),200,264,21,b,800,'center',false,168);
      label(total+' / '+total,200,321,35,a,850);label('ALL SLOTS FILLED',200,348,11,gray,700,'center',true);
      const bars=rh?[[26,'Base set',base,165],[209,'Reverse holo',rh,165]]:[[26,'Base set',base,348]];
      for(const [x,name,num,w] of bars){
       label(name,x,383,13,white,600,'left');label(num+'/'+num,x+w,383,12,a,800,'right',true);
       for(let i=0;i<12;i++)box(x+i*w/12,400,w/12-2,6,1,a);
      }
     }else{
      label('Your set story',24,73,29,white,850,'left');
      label(title,25,104,14,a,800,'left',false,265);
      sprite(imgs[lead()?3:4],336,112,73);
      if(!journey){
       label(loading?'Loading history…':'History unavailable',200,194,22,a);
       label('Open this set in Sets to refresh your recap.',200,235,14,gray);
       sprite(imgs[4],200,390,98);
      }else if(journey.days==null && !journey.longest &&
          !sources.some(k=>k!=='unknown' && journey.counts[k])){
       label(journey.tracked?'Tracked since':'Set complete',200,174,14,gray);
       label(journey.tracked?date(journey.tracked):title,200,209,26,a);
       label(total+' slots filled',200,249,16,white);
       label('Acquisition history is incomplete.',200,284,14,gray);
       label('Add memories in The Archivist to fill in the story.',200,307,13,gray);
       sprite(imgs[lead()?4:3],200,412,87);
      }else{
       const r=journey;
       label(r.days!=null?r.days+(r.days===1?' day':' days')+' to complete':
         r.tracked?'Tracked since '+date(r.tracked):'Collection history',25,142,19,b,800,'left');
       [[r.first,'FIRST CARD'],[r.final,'FINAL CARD'],[r.longest,'LONGEST GHOST HUNT']].forEach(([entry,k],i)=>{
        const y=181+54*i;
        box(25,y,6,6,1,a);label(k,42,y+3,10,gray,700,'left',true);
        label(entry?.name||'—',42,y+23,16,white,700,'left',false,205);
        if(entry)label(i===2?entry.days+(entry.days===1?' day':' days'):date(entry.at),374,y+23,13,a,700,'right',true,119);
       });
       label('HOW YOU GOT THEM',25,348,11,gray,700,'left',true);
       const keys=sources.filter(k=>r.counts[k]>0);
       const count=Object.values(r.counts).reduce((sum,n)=>sum+n,0);
       let x=25;
       keys.forEach((k,i)=>{
        const n=r.counts[k],w=n/count*350,color=[a,b,'#a2c6ee','#ececce',gray][i],col=25+i*350/keys.length;
        box(x,365,Math.max(.5,w-2),8,1,color);x+=w;
        label(n,col,393,16,color,800,'left');label(({pulled:'Pulled',traded:'Traded',bought:'Bought',gift:'Gifted',unknown:'Unknown'})[k],col,411,12,white,500,'left');
       });
      }
     }
     box(24,433,352,1,0,'#2a464e');
     label(handle,25,455,14,white,750,'left',false,163);
     const earned=journey?.completed;
     label(earned?'Earned '+date(earned):journey?.tracked?'Tracked since '+date(journey.tracked):'Set complete',375,455,12,white,600,'right',false,181);
     label('PATHBINDER.GG',25,476,10,a,700,'left',true);label(back?'SET RECAP':'SET MASTERED',375,476,10,gray,700,'right',true);
     if(t<1){const x=-180+760*t;box(8,8,384,484,0,grad(['#ffffff00','#ffffff32','#ffffff00'],x-80,0,x+80,60))}
     g.restore();box(8,8,384,484,13,null,foil,.8);
    }
    function render(){
      cancelAnimationFrame(frame);frame=null;
      if(!active())return;
      paint();
      $('#pbmFlip').textContent=back?'↻ View front':'↻ View recap';
      $('#pbmShare').textContent=back?'Share recap ↗':'Share card ↗';
      $('#pbmShare').disabled=!ready || (back && (!journey||loading));
      card.setAttribute('aria-label',(back?'Recap for ':'Set mastered · ')+title+'. '+total+' slots. Flip card.');
      status.textContent=back&&loading?'Loading history…':'';
    }
    function replay(){
      back=false;render();
      if(muted())return;
      const start=performance.now();
      function draw(now){
        if(!active())return;
        const t=Math.max(0,Math.min(1,(now-start)/1550));
        paint(t);
        if(t<1)frame=requestAnimationFrame(draw);else frame=null;
      }
      frame=requestAnimationFrame(draw);
    }
    $('#pbmReplay').onclick=replay;
    $('#pbmFinish').onchange=e=>{copper=!!e.target.selectedIndex;render();};
    $('#pbmLead').onchange=e=>{setMascot(e.target.value);render();};
    card.onclick=$('#pbmFlip').onclick=async()=>{
      if(turning||pinned())return;
      turning=true;
      const rotate=(from,to)=>card.animate([from,to].map(n=>({transform:'perspective(850px) rotateY('+n+'deg)'})),145).finished;
      try {
        if(!muted() && card.animate)await rotate(0,90);
        if(!active()||pinned())return;
        back=!back;render();
        if(!muted() && card.animate)await rotate(-90,0);
      }finally{turning=false;}
    };
    $('#pbmBack').onclick=()=>{
      $('#pbmExport').hidden=true;$('#pbmMain').hidden=false;
      render();$('#pbmShare').focus();
    };
    $('#pbmShare').onclick=()=>{
      if(!active()||turning||!ready)return;
      render();
      const link=$('a'),send=$('#pbmSend');
      link.download='pathbinder-'+(title.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,56))+(back?'-recap':'-mastered')+'.png';
      link.href=canvas.toDataURL('image/png');
      $('#pbmExport').hidden=false;$('#pbmMain').hidden=true;send.hidden=true;
      $('#pbmBack').focus();
      if(navigator.canShare && navigator.share)canvas.toBlob(blob=>{
        if(!blob||!active()||!pinned())return;
        const files=[new File([blob],link.download,{type:'image/png'})];
        if(!navigator.canShare({files}))return;
        send.hidden=false;
        send.onclick=async()=>{
          try { await navigator.share({files}); }
          catch(e){ if(e.name!=='AbortError')status.textContent='Use Save PNG to download the card.'; }
        };
      });
      window.logEvent?.('set_mastered_share',{game:info.game,face:back?'recap':'front'});
    };
    render();
    try { if(!muted())window._pbHaptic?.(); } catch (_) {}
    window._pbComputeSetRecap?.(info,rows=>{
      if(!active())return;
      if(rows?.length){
        journey=setJourney(rows);
        _cacheRecap(key,journey);
      }
      loading=false;
      if(!pinned() && !frame)render();
    });
    if(!window._pbComputeSetRecap)loading=false;
    try{window.logEvent?.('set_mastered_view',{game:info.game,base});}catch(_){}
    imgs=await Promise.all(['neo-tokyo','sprites/moth-celebrate','sprites/duffalo-celebrate','sprites/moth-inspect','sprites/duffalo-inspect'].map(async name=>{
      const img=new Image();img.src='/'+name+'.webp';
      try{await img.decode();return img;}catch(_){return null;}
    }));
    ready=true;
    if(active()&&!pinned()){if(back)render();else replay();}
  }
  // ---- progress hook (pb-app calls this from _setsDetailRenderProgress) ---
  function onSetProgress(p) {
    if (!p || !p.progEl) return;
    injectCss();
    var mastered = isMastered(p);

    // Flex button lives inside the progress row; rebuild idempotently.
    var existing = p.progEl.querySelector("#pbmFlexBtn");
    if (existing) existing.remove();
    if (mastered) {
      var btn = document.createElement("button");
      btn.id = "pbmFlexBtn";
      btn.textContent = "◆ Mastered — Flex";
      btn._info = p;
      btn.onclick = function () { celebrate(btn._info); };
      p.progEl.appendChild(btn);
    }

    if (mastered && p.fromAdd) {
      var seen = readArr(SEEN_KEY);
      if (seen.indexOf(p.key) === -1) {
        seen.push(p.key); writeArr(SEEN_KEY, seen.slice(-500));
        // Let the list/bar settle first, then drop the moment.
        setTimeout(function () { celebrate(p); }, 420);
      }
    }
  }

  window.PBMastery = {
    onSetProgress: onSetProgress,
    celebrate: celebrate,
    isMastered: isMastered,
    // Debug helper for verification without a real completed set.
    _demo: function () {
      celebrate({ key: "demo:sv8", name: "Surging Sparks", game: "pokemon-en",
        baseOwned: 252, baseTotal: 252, rhOwned: 69, rhTotal: 69, handle: "cardfrac" });
    }
  };

  injectCss();
})();
