/* pb-mastery.js — "Set Mastered" celebration + shareable flex card.
 *
 * Lazy-loaded by pb-app.js (_ensureMastery) the first time a set detail
 * opens, so it never touches initial load. Fully self-contained: injects
 * its own CSS, owns its overlay DOM, builds the flex card on a 2D <canvas>
 * (mirrors pb-app's _renderCollectionShareCanvas), and reuses the native
 * share -> preview-overlay fallback pattern. No pb-app internals are called.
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
 * project's geometric palette (◈ ◆ ✓). Theme-driven via CSS vars.
 */
(function () {
  "use strict";
  if (window.PBMastery) return; // idempotent against double-injection races

  var SPRITES  = "/sprites/";
  var SEEN_KEY = "pb_mastered_celebrated"; // [key,...] already auto-celebrated
  var SHOW_KEY = "pb_showcase_sets";       // [{key,name,game,ts},...] pinned
  var MASCOT_KEY = "pb_mastery_mascot";    // "duffalo" | "moth"
  var RECAP_KEY  = "pb_set_recaps";        // { key: recapSnapshot } cached for cold opens

  // Current overlay state (the overlay is rebuilt fresh per celebrate()).
  var _curInfo = null, _curMascot = "duffalo", _flipped = false, _curRecap = null;

  var LINES = {
    duffalo: [
      "Full set. Not one card short. Respect earned.",
      "Every slot filled. That is how it is done.",
      "No gaps, no excuses. That is a mastered set."
    ],
    moth: [
      "Every last slot filled — hunted and framed. Art.",
      "Complete. Each one placed with intention.",
      "Start to finish, the whole set. Immaculate."
    ]
  };
  function line(m) { var a = LINES[m] || LINES.duffalo; return a[Math.floor(Math.random() * a.length)]; }

  // ---- tiny helpers -------------------------------------------------------
  function cv(name, fb) {
    try { var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return v || fb; }
    catch (_) { return fb; }
  }
  function rgba(hex, a) {
    hex = String(hex || "").replace("#", "");
    if (hex.length === 3) hex = hex.split("").map(function (c) { return c + c; }).join("");
    var n = parseInt(hex || "54ebd0", 16);
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
  }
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
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function toast(msg) { if (typeof window.showToast === "function") { try { window.showToast(msg); return; } catch (_) {} } }

  function mascot() { var m = localStorage.getItem(MASCOT_KEY); return (m === "moth" || m === "duffalo") ? m : "duffalo"; }
  function setMascot(m) { try { localStorage.setItem(MASCOT_KEY, m); } catch (_) {} }

  function isMastered(p) {
    return p && p.baseTotal > 0 && p.baseOwned >= p.baseTotal &&
           (!p.rhTotal || p.rhOwned >= p.rhTotal);
  }

  // ---- CSS (injected once) ------------------------------------------------
  function injectCss() {
    if (document.getElementById("pbm-css")) return;
    var s = document.createElement("style");
    s.id = "pbm-css";
    s.textContent = [
      "#pbmOverlay{position:fixed;inset:0;z-index:100050;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;",
      "overflow-y:auto;padding:max(24px,5vh) 18px 32px;background:radial-gradient(120% 70% at 50% -10%,rgba(10,38,48,.96),rgba(4,8,10,.97) 62%);",
      "backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);animation:pbmFade .3s ease}",
      "#pbmOverlay *{box-sizing:border-box}",
      ".pbm-eyebrow{font-family:'Space Mono',monospace;font-size:.62rem;letter-spacing:.34em;color:var(--copper,#efa467);text-transform:uppercase;margin-top:6px}",
      ".pbm-title{font-family:'Orbitron',monospace;font-weight:900;font-size:clamp(34px,11vw,58px);line-height:.9;margin:8px 0 2px;color:#eafffb;text-align:center;",
      "letter-spacing:.02em;text-shadow:0 0 22px var(--accent,#54ebd0),0 3px 0 rgba(10,59,55,.6),0 6px 16px #000}",
      ".pbm-setname{font-family:'Orbitron',monospace;font-weight:700;font-size:clamp(17px,5.2vw,24px);color:var(--accent,#54ebd0);text-align:center;margin:2px 0 14px}",
      ".pbm-card{width:min(330px,88vw);border:1px solid var(--accent,#54ebd0);border-radius:16px;padding:16px 16px 12px;position:relative;overflow:hidden;",
      "background:linear-gradient(160deg,rgba(14,52,59,.85),rgba(8,24,30,.9));box-shadow:0 20px 50px #000a,inset 0 0 0 1px rgba(84,235,208,.16);animation:pbmPop .5s cubic-bezier(.2,.9,.25,1.35)}",
      ".pbm-card .pbm-hdr{font-family:'Orbitron',monospace;font-weight:700;font-size:.56rem;letter-spacing:.2em;color:var(--copper,#efa467);text-transform:uppercase;text-align:center}",
      ".pbm-card .pbm-nm{font-family:'Orbitron',monospace;font-weight:800;font-size:1.15rem;color:#eafffb;text-align:center;margin:3px 0 1px;line-height:1.05}",
      ".pbm-card .pbm-sub{font-family:'Space Mono',monospace;font-size:.58rem;letter-spacing:.1em;color:var(--muted,#6f9b97);text-transform:uppercase;text-align:center;margin-bottom:12px}",
      ".pbm-ring{width:130px;height:130px;margin:6px auto 14px;border-radius:50%;position:relative;display:grid;place-items:center;",
      "background:conic-gradient(var(--accent,#54ebd0) 0 100%);padding:5px;box-shadow:0 0 22px rgba(84,235,208,.4);animation:pbmSpin 14s linear infinite}",
      ".pbm-ring:before{content:'';position:absolute;inset:5px;border-radius:50%;background:#071a20}",
      ".pbm-ring .chk{position:relative;font-size:58px;font-weight:700;color:var(--accent,#54ebd0);line-height:1;text-shadow:0 0 18px var(--accent,#54ebd0)}",
      ".pbm-ring .lab{position:relative;font-family:'Space Mono',monospace;font-size:.5rem;letter-spacing:.22em;color:var(--muted,#6f9b97);margin-top:3px;text-transform:uppercase}",
      ".pbm-rows{font-family:'Space Mono',monospace;font-size:.72rem;color:var(--text,#dcefe9)}",
      ".pbm-row{display:flex;justify-content:space-between;padding:4px 2px;border-top:1px solid rgba(84,235,208,.12)}",
      ".pbm-row b{color:var(--accent,#54ebd0);font-weight:700;font-variant-numeric:tabular-nums}",
      ".pbm-row.tot b{color:var(--green,#49e39b)}",
      ".pbm-foot{display:flex;justify-content:space-between;align-items:center;margin-top:9px;font-family:'Space Mono',monospace;font-size:.56rem;letter-spacing:.06em;color:var(--muted,#6f9b97)}",
      ".pbm-foot .pb{font-family:'Orbitron',monospace;font-weight:900;color:var(--accent,#54ebd0);letter-spacing:.04em}",
      ".pbm-mascotrow{display:flex;align-items:center;gap:10px;width:min(330px,88vw);margin:16px 0 4px}",
      ".pbm-mascot{position:relative;flex:0 0 92px;width:92px;height:108px}",
      ".pbm-mascot img{width:100%;height:100%;object-fit:contain;object-position:bottom;filter:drop-shadow(0 6px 8px #000b) drop-shadow(0 0 14px rgba(84,235,208,.22));animation:pbmPop .55s cubic-bezier(.2,.9,.25,1.35) .15s backwards}",
      ".pbm-mascot:after{content:'';position:absolute;left:50%;bottom:2px;width:60px;height:11px;transform:translateX(-50%);border-radius:50%;background:radial-gradient(closest-side,rgba(84,235,208,.3),transparent);filter:blur(2px);z-index:-1}",
      ".pbm-bubble{flex:1;background:rgba(6,24,28,.9);border:1px solid rgba(84,235,208,.3);border-radius:12px;padding:9px 11px;font-family:'Space Mono',monospace;font-size:.76rem;line-height:1.35;color:#d7efe9;animation:pbmFade .5s ease .35s backwards}",
      ".pbm-bubble b{display:block;font-family:'Orbitron',monospace;font-weight:700;font-size:.52rem;letter-spacing:.16em;color:var(--copper,#efa467);text-transform:uppercase;margin-bottom:3px}",
      ".pbm-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;width:min(330px,88vw);margin-top:16px}",
      ".pbm-btn{flex:1 1 140px;border:0;cursor:pointer;font-family:'Space Mono',monospace;font-weight:700;font-size:.76rem;letter-spacing:.06em;padding:12px 14px;border-radius:11px;text-transform:uppercase}",
      ".pbm-btn.pri{background:linear-gradient(#5affd8,#2bbfa7);color:#06231f;box-shadow:0 0 16px rgba(84,235,208,.3)}",
      ".pbm-btn.sec{background:rgba(10,34,40,.9);color:var(--accent,#54ebd0);box-shadow:inset 0 0 0 1px rgba(84,235,208,.4)}",
      ".pbm-mini{display:flex;gap:10px;justify-content:center;align-items:center;margin-top:14px}",
      ".pbm-mini button{background:none;border:0;cursor:pointer;font-family:'Space Mono',monospace;font-size:.72rem;color:var(--muted,#6f9b97);padding:6px 8px}",
      ".pbm-toggle{display:inline-flex;border:1px solid rgba(84,235,208,.28);border-radius:999px;padding:3px;gap:3px}",
      ".pbm-toggle button{border:0;background:none;cursor:pointer;font-family:'Space Mono',monospace;font-weight:700;font-size:.68rem;color:#8fb6b2;padding:5px 12px;border-radius:999px;text-transform:uppercase}",
      ".pbm-toggle button[aria-pressed=true]{color:#06231f;background:linear-gradient(#5affd8,#2bbfa7)}",
      ".pbm-close{position:fixed;top:14px;right:16px;z-index:2;background:rgba(10,34,40,.85);border:1px solid rgba(84,235,208,.3);color:var(--accent,#54ebd0);width:38px;height:38px;border-radius:50%;cursor:pointer;font-size:18px;line-height:1}",
      "#pbmFlexBtn{flex:0 0 auto;border:0;cursor:pointer;font-family:'Orbitron',monospace;font-weight:700;font-size:.58rem;letter-spacing:.1em;padding:8px 12px;border-radius:9px;text-transform:uppercase;",
      "background:linear-gradient(#5affd8,#2bbfa7);color:#06231f;box-shadow:0 0 14px rgba(84,235,208,.3);white-space:nowrap}",
      ".pbm-card{transition:transform .16s ease}",
      ".pbm-row .rc-val{max-width:62%;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".pbm-recap-cap{font-family:'Space Mono',monospace;font-size:.58rem;color:var(--muted,#6f9b97);text-align:center;margin-top:10px;font-style:italic;line-height:1.45}",
      ".pbm-confetti{position:fixed;z-index:100051;pointer-events:none}",
      ".pbm-confetti i{position:absolute;width:8px;height:8px;opacity:0;animation:pbmShard 1s ease-out forwards}",
      "@keyframes pbmFade{from{opacity:0}to{opacity:1}}",
      "@keyframes pbmPop{0%{opacity:0;transform:translateY(16px) scale(.9)}60%{opacity:1;transform:translateY(-3px) scale(1.03)}100%{opacity:1;transform:none}}",
      "@keyframes pbmSpin{to{transform:rotate(360deg)}}",
      "@keyframes pbmShard{0%{opacity:1;transform:translate(0,0) rotate(0)}100%{opacity:0;transform:translate(var(--dx),var(--dy)) rotate(var(--r))}}",
      "@media(prefers-reduced-motion:reduce){#pbmOverlay,.pbm-card,.pbm-mascot img,.pbm-bubble{animation:none!important}.pbm-ring{animation:none!important}.pbm-confetti{display:none!important}}"
    ].join("");
    document.head.appendChild(s);
  }

  // ---- reaction overlay (live DOM) ---------------------------------------
  function closeOverlay() {
    var o = document.getElementById("pbmOverlay"); if (o) o.remove();
    var c = document.getElementById("pbmConfetti"); if (c) c.remove();
  }

  function cardInnerHtml(info, m) {
    var rhRow = info.rhTotal > 0
      ? '<div class="pbm-row"><span>Reverse Holo</span><b>' + info.rhOwned + " / " + info.rhTotal + "</b></div>"
      : "";
    var handle = info.handle ? "@" + esc(info.handle) : "pathbinder.gg";
    return '' +
      '<div class="pbm-hdr">◈ Set Mastered</div>' +
      '<div class="pbm-nm">' + esc(info.name || "This set") + "</div>" +
      '<div class="pbm-sub">' + esc(info.sub || gameLabel(info.game)) + "</div>" +
      '<div class="pbm-ring"><span class="chk">✓</span></div>' +
      '<div class="pbm-rows">' +
        '<div class="pbm-row"><span>Base set</span><b>' + info.baseOwned + " / " + info.baseTotal + "</b></div>" +
        rhRow +
        '<div class="pbm-row tot"><span>Master set</span><b>Complete</b></div>' +
      "</div>" +
      '<div class="pbm-foot"><span>' + handle + '</span><span class="pb">PB</span></div>';
  }

  // Recap (flip-side) inner HTML. Reuses the card classes so it sits on the
  // same styled face. recap may be null/partial — every field degrades to a
  // dash so the layout stays stable while the real numbers load.
  function recapInnerHtml(info, recap) {
    var handle = info.handle ? "@" + esc(info.handle) : "pathbinder.gg";
    function fmtDate(at) {
      if (!at) return "";
      try { var d = new Date(at); if (isNaN(d.getTime())) return ""; return d.toLocaleDateString(undefined, { year: "numeric", month: "short" }); }
      catch (_) { return ""; }
    }
    function row(lab, val) {
      return '<div class="pbm-row"><span>' + esc(lab) + '</span><b class="rc-val">' + esc(val) + "</b></div>";
    }
    var r = recap || {};
    var firstVal = (r.first && r.first.name) ? (r.first.name + (fmtDate(r.first.at) ? "  ·  " + fmtDate(r.first.at) : "")) : "—";
    var finalVal = (r.final && r.final.name) ? (r.final.name + (fmtDate(r.final.at) ? "  ·  " + fmtDate(r.final.at) : "")) : "—";
    var daysVal  = (r.days != null) ? (r.days === 0 ? "Same day" : r.days + (r.days === 1 ? " day" : " days")) : "—";
    var chaseVal = r.longest ? (r.longest.days + (r.longest.days === 1 ? " day" : " days") + (r.longest.name ? "  ·  " + r.longest.name : "")) : "—";
    var helpers  = (r.helpers && r.helpers.length)
      ? r.helpers.map(function (h) { return h.charAt(0) === "@" ? h : "@" + h; }).join(", ")
      : "";
    return '' +
      '<div class="pbm-hdr">◈ Your Journey</div>' +
      '<div class="pbm-nm">' + esc(info.name || "This set") + "</div>" +
      '<div class="pbm-sub">Set recap</div>' +
      '<div class="pbm-rows">' +
        row("First card", firstVal) +
        row("Completed", finalVal) +
        row("Days to master", daysVal) +
        row("Longest chase", chaseVal) +
        (helpers ? row("Helped by", helpers) : "") +
      "</div>" +
      '<div class="pbm-recap-cap">The story of one finished set.</div>' +
      '<div class="pbm-foot"><span>' + handle + '</span><span class="pb">PB</span></div>';
  }

  function gameLabel(g) {
    var map = { "pokemon-en": "Pokémon", "pokemon-jp": "Pokémon · JP", mtg: "Magic", ygo: "Yu-Gi-Oh!", op: "One Piece" };
    return map[g] || "Trading cards";
  }

  function celebrate(info) {
    if (!info) return;
    injectCss();
    closeOverlay();
    var m = mascot();
    // Reset flip state for this showing. Seed the recap from the snapshot cache
    // so a cold re-open from the showcase can flip instantly; a live context
    // (fresh completion this session) recomputes on first flip.
    _curInfo = info; _curMascot = m; _flipped = false;
    _curRecap = _loadCachedRecap(info.key) || null;

    var ov = document.createElement("div");
    ov.id = "pbmOverlay";
    ov.innerHTML =
      '<button class="pbm-close" aria-label="Close">×</button>' +
      '<div class="pbm-eyebrow">◈ Achievement unlocked</div>' +
      '<div class="pbm-title">SET<br>MASTERED</div>' +
      '<div class="pbm-setname">' + esc(info.name || "") + "</div>" +
      '<div class="pbm-card" id="pbmCard">' + cardInnerHtml(info, m) + "</div>" +
      '<div class="pbm-mascotrow">' +
        '<div class="pbm-mascot"><img id="pbmMascotImg" alt="PathBinder mascot" src="' + SPRITES + m + '-celebrate.webp"></div>' +
        '<div class="pbm-bubble"><b id="pbmWho">' + (m === "moth" ? "Moth" : "Duffalo") + '</b><span id="pbmLine">' + esc(line(m)) + "</span></div>" +
      "</div>" +
      '<div class="pbm-actions">' +
        '<button class="pbm-btn pri" id="pbmShare">Share flex</button>' +
        '<button class="pbm-btn sec" id="pbmShow">Add to showcase</button>' +
      "</div>" +
      '<div class="pbm-mini">' +
        '<button id="pbmFlip">◆ Your journey</button>' +
        '<button id="pbmReplay">▶ Replay</button>' +
        '<span class="pbm-toggle"><button data-m="duffalo" aria-pressed="' + (m === "duffalo") + '">Duffalo</button>' +
        '<button data-m="moth" aria-pressed="' + (m === "moth") + '">Moth</button></span>' +
      "</div>";
    document.body.appendChild(ov);

    ov.querySelector(".pbm-close").onclick = closeOverlay;
    ov.onclick = function (e) { if (e.target === ov) closeOverlay(); };
    ov.querySelector("#pbmShare").onclick = function () { shareFlex(info); };
    ov.querySelector("#pbmShow").onclick = function (e) { addToShowcase(info, e.currentTarget); };
    ov.querySelector("#pbmReplay").onclick = function () { confettiBurst(); var im = document.getElementById("pbmMascotImg"); if (im) { im.style.animation = "none"; void im.offsetWidth; im.style.animation = ""; } };
    var _flipBtn = ov.querySelector("#pbmFlip"); if (_flipBtn) _flipBtn.onclick = toggleFlip;
    ov.querySelectorAll(".pbm-toggle button").forEach(function (b) {
      b.onclick = function () {
        var nm = b.dataset.m; setMascot(nm);
        ov.querySelectorAll(".pbm-toggle button").forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
        var im = document.getElementById("pbmMascotImg"); if (im) { im.src = SPRITES + nm + "-celebrate.webp"; im.style.animation = "none"; void im.offsetWidth; im.style.animation = ""; }
        var who = document.getElementById("pbmWho"); if (who) who.textContent = nm === "moth" ? "Moth" : "Duffalo";
        var ln = document.getElementById("pbmLine"); if (ln) ln.textContent = line(nm);
      };
    });

    try { if (typeof window._pbHaptic === "function") window._pbHaptic(); } catch (_) {}
    confettiBurst();
    setTimeout(confettiBurst, 260); // second pop for a fuller moment
    try { if (typeof window.logEvent === "function") window.logEvent("set_mastered_view", { game: info.game || "", base: info.baseTotal || 0 }); } catch (_) {}
  }

  function confettiBurst() {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches) return;
    var old = document.getElementById("pbmConfetti"); if (old) old.remove();
    var c = document.createElement("div"); c.id = "pbmConfetti"; c.className = "pbm-confetti";
    c.style.left = "50%"; c.style.top = "28%";
    var cols = [cv("--accent", "#54ebd0"), cv("--copper", "#efa467"), "#5affd8", cv("--gold", "#f4d26a"), "#49e39b"];
    for (var k = 0; k < 26; k++) {
      var i = document.createElement("i");
      var a = Math.PI * 2 * k / 26 + Math.random() * 0.4, dist = 70 + Math.random() * 150;
      i.style.setProperty("--dx", (Math.cos(a) * dist).toFixed(0) + "px");
      i.style.setProperty("--dy", (Math.sin(a) * dist - 20).toFixed(0) + "px");
      i.style.setProperty("--r", (Math.random() * 540 - 270) + "deg");
      i.style.background = cols[k % cols.length];
      if (k % 3 === 0) i.style.borderRadius = "50%";
      i.style.animationDelay = (Math.random() * 0.12).toFixed(2) + "s";
      c.appendChild(i);
    }
    document.body.appendChild(c);
    setTimeout(function () { if (c.parentNode) c.remove(); }, 1400);
  }

  function addToShowcase(info, btn) {
    var arr = readArr(SHOW_KEY);
    if (!arr.some(function (x) { return x.key === info.key; })) {
      arr.unshift({ key: info.key, name: info.name, game: info.game, base: info.baseTotal, rh: info.rhTotal || 0, ts: Date.now() });
      writeArr(SHOW_KEY, arr.slice(0, 50));
    }
    if (btn) { btn.textContent = "✓ In showcase"; btn.disabled = true; btn.style.opacity = ".7"; }
    toast("Added to your showcase");
  }

  // ---- flip to the recap (journey) face ----------------------------------
  // A rotateY swap rather than a true two-face flip — the card is auto-height,
  // so swapping innerHTML at the edge-on midpoint reads as a flip without the
  // equal-height absolute-face layout a 3D flip would force.
  function toggleFlip() {
    var card = document.getElementById("pbmCard");
    var btn = document.getElementById("pbmFlip");
    if (!card) return;
    _flipped = !_flipped;
    if (btn) btn.textContent = _flipped ? "◆ Front" : "◆ Your journey";
    card.style.transform = "rotateY(90deg)";
    setTimeout(function () {
      if (_flipped) {
        card.innerHTML = recapInnerHtml(_curInfo, _curRecap); // dashes if not loaded yet
        if (!_curRecap) _loadRecapInto(card);
      } else {
        card.innerHTML = cardInnerHtml(_curInfo, _curMascot);
      }
      card.style.transform = "rotateY(0deg)";
    }, 160);
  }

  // Pull the recap from pb-app's lazy hook (or the snapshot cache), then fill
  // the already-flipped back face. No-ops cleanly if the user flipped back or
  // celebrated a different set before it resolves.
  function _loadRecapInto(card) {
    var want = _curInfo;
    function apply(recap) {
      if (_curInfo !== want || !recap) return;
      _curRecap = recap;
      _cacheRecap(want.key, recap);
      if (_flipped && card && document.body.contains(card)) card.innerHTML = recapInnerHtml(want, recap);
    }
    if (typeof window._pbComputeSetRecap !== "function") {
      apply(_loadCachedRecap(want && want.key));
      return;
    }
    try {
      window._pbComputeSetRecap(want, function (recap) {
        apply(recap || _loadCachedRecap(want && want.key));
      });
    } catch (_) {
      apply(_loadCachedRecap(want && want.key));
    }
  }

  // ---- flex card on canvas (share) ---------------------------------------
  function renderCard(info, cb) {
    var W = 1080, H = 1350;
    var canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext("2d");

    var accent = cv("--accent", "#54ebd0"), copper = cv("--copper", "#efa467");
    var text = cv("--text", "#dcefe9"), muted = cv("--muted", "#6f9b97");
    var surf = cv("--surface", "#0a2027"), bgCol = cv("--bg", "#040f15"), green = cv("--green", "#49e39b");

    var bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, surf); bg.addColorStop(1, bgCol);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = rgba(accent, 0.5); ctx.lineWidth = 4; ctx.strokeRect(42, 42, W - 84, H - 84);

    // header
    ctx.textAlign = "center";
    ctx.fillStyle = copper; ctx.font = "700 32px 'Orbitron', monospace";
    ctx.fillText("◈  SET MASTERED  ◈", W / 2, 132);

    // set name — auto-fit to one line; wrap only if still too wide at min size.
    ctx.fillStyle = text;
    var name = String(info.name || "This set").toUpperCase();
    var size = 92;
    ctx.font = "800 " + size + "px 'Orbitron', monospace";
    while (size > 46 && ctx.measureText(name).width > W - 170) { size -= 6; ctx.font = "800 " + size + "px 'Orbitron', monospace"; }
    wrapText(ctx, name, W / 2, 238, W - 170, size + 12);

    ctx.fillStyle = muted; ctx.font = "400 30px 'Space Mono', monospace";
    ctx.fillText(gameLabel(info.game).toUpperCase(), W / 2, 306);

    // mastered ring — centered and clean. The mascot is drawn lower-left so
    // the check mark is never covered (the v1 bug this rework fixes).
    var cx = W / 2, cy = 470, r = 112;
    ctx.save();
    ctx.shadowColor = rgba(accent, 0.55); ctx.shadowBlur = 30;
    ctx.strokeStyle = accent; ctx.lineWidth = 13;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = accent; ctx.lineWidth = 18; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(cx - 48, cy + 2); ctx.lineTo(cx - 12, cy + 40); ctx.lineTo(cx + 54, cy - 42); ctx.stroke();
    ctx.lineCap = "butt";
    ctx.textAlign = "center"; ctx.fillStyle = copper; ctx.font = "700 24px 'Orbitron', monospace";
    ctx.fillText("MASTERED", cx, cy + r + 48);

    // counts block
    var rows = [["BASE SET", info.baseOwned + " / " + info.baseTotal, text]];
    if (info.rhTotal > 0) rows.push(["REVERSE HOLO", info.rhOwned + " / " + info.rhTotal, accent]);
    rows.push(["MASTER SET", "COMPLETE", green]);
    var ry = 702;
    rows.forEach(function (rw) {
      ctx.textAlign = "left"; ctx.fillStyle = muted; ctx.font = "400 30px 'Space Mono', monospace";
      ctx.fillText(rw[0], 150, ry);
      ctx.textAlign = "right"; ctx.fillStyle = rw[2]; ctx.font = "700 36px 'Orbitron', monospace";
      ctx.fillText(rw[1], W - 150, ry);
      ctx.strokeStyle = rgba(muted, 0.25); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(150, ry + 22); ctx.lineTo(W - 150, ry + 22); ctx.stroke();
      ry += 76;
    });

    // signature band (right): handle + PB mark. Footer centered.
    ctx.textAlign = "right";
    ctx.fillStyle = text; ctx.font = "400 34px 'Space Mono', monospace";
    ctx.fillText(info.handle ? "@" + info.handle : "Mastered on PathBinder", W - 150, H - 236);
    ctx.fillStyle = accent; ctx.font = "900 78px 'Orbitron', monospace";
    ctx.fillText("PB", W - 150, H - 150);
    ctx.textAlign = "center"; ctx.fillStyle = muted; ctx.font = "400 28px 'Space Mono', monospace";
    ctx.fillText("Track yours free at pathbinder.gg", W / 2, H - 78);

    // mascot sprite — bottom-left, clear of the ring and the signature.
    var m = mascot();
    var img = new Image();
    img.onload = function () {
      var dh = 332, dw = dh * ((img.naturalWidth / img.naturalHeight) || 1);
      ctx.save(); ctx.shadowColor = rgba(accent, 0.28); ctx.shadowBlur = 22;
      ctx.drawImage(img, 96, H - 104 - dh, dw, dh);
      ctx.restore();
      cb(canvas);
    };
    img.onerror = function () { cb(canvas); };
    img.src = SPRITES + m + "-celebrate.webp";
  }

  // Flip-side (recap) share image. Mirrors renderCard's frame / header /
  // signature; swaps the ring + counts for the journey rows. recap is the
  // snapshot object (same shape recapInnerHtml renders).
  function renderCardBack(info, recap, cb) {
    var W = 1080, H = 1350;
    var canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext("2d");

    var accent = cv("--accent", "#54ebd0"), copper = cv("--copper", "#efa467");
    var text = cv("--text", "#dcefe9"), muted = cv("--muted", "#6f9b97");
    var surf = cv("--surface", "#0a2027"), bgCol = cv("--bg", "#040f15");

    var bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, surf); bg.addColorStop(1, bgCol);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = rgba(accent, 0.5); ctx.lineWidth = 4; ctx.strokeRect(42, 42, W - 84, H - 84);

    ctx.textAlign = "center";
    ctx.fillStyle = copper; ctx.font = "700 32px 'Orbitron', monospace";
    ctx.fillText("◈  YOUR JOURNEY  ◈", W / 2, 132);

    ctx.fillStyle = text;
    var name = String(info.name || "This set").toUpperCase();
    var size = 92;
    ctx.font = "800 " + size + "px 'Orbitron', monospace";
    while (size > 46 && ctx.measureText(name).width > W - 170) { size -= 6; ctx.font = "800 " + size + "px 'Orbitron', monospace"; }
    wrapText(ctx, name, W / 2, 238, W - 170, size + 12);

    ctx.fillStyle = muted; ctx.font = "400 30px 'Space Mono', monospace";
    ctx.fillText("SET RECAP", W / 2, 306);

    var r = recap || {};
    function fmtDate(at) { if (!at) return ""; try { var d = new Date(at); if (isNaN(d.getTime())) return ""; return d.toLocaleDateString(undefined, { year: "numeric", month: "short" }); } catch (_) { return ""; } }
    function clip(s, max) { s = String(s == null ? "" : s); return s.length > max ? s.slice(0, max - 1) + "…" : s; }
    var firstVal = (r.first && r.first.name) ? clip(r.first.name, 22) : "—";
    var firstSub = (r.first && fmtDate(r.first.at)) ? fmtDate(r.first.at) : "";
    var finalVal = (r.final && r.final.name) ? clip(r.final.name, 22) : "—";
    var finalSub = (r.final && fmtDate(r.final.at)) ? fmtDate(r.final.at) : "";
    var daysVal  = (r.days != null) ? (r.days === 0 ? "Same day" : r.days + (r.days === 1 ? " day" : " days")) : "—";
    var chaseVal = r.longest ? (r.longest.days + (r.longest.days === 1 ? " day" : " days")) : "—";
    var helpers  = (r.helpers && r.helpers.length)
      ? clip(r.helpers.map(function (h) { return h.charAt(0) === "@" ? h : "@" + h; }).join(", "), 28) : "—";

    var rows = [
      ["FIRST CARD", firstVal, firstSub],
      ["COMPLETED", finalVal, finalSub],
      ["DAYS TO MASTER", daysVal, ""],
      ["LONGEST CHASE", chaseVal, ""],
      ["HELPED BY", helpers, ""]
    ];
    var ry = 452;
    rows.forEach(function (rw) {
      ctx.textAlign = "left"; ctx.fillStyle = muted; ctx.font = "400 28px 'Space Mono', monospace";
      ctx.fillText(rw[0], 150, ry);
      ctx.textAlign = "right"; ctx.fillStyle = accent; ctx.font = "700 34px 'Orbitron', monospace";
      ctx.fillText(rw[1], W - 150, ry);
      if (rw[2]) { ctx.textAlign = "right"; ctx.fillStyle = muted; ctx.font = "400 22px 'Space Mono', monospace"; ctx.fillText(rw[2], W - 150, ry + 30); }
      ctx.strokeStyle = rgba(muted, 0.25); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(150, ry + 50); ctx.lineTo(W - 150, ry + 50); ctx.stroke();
      ry += 104;
    });

    ctx.textAlign = "right";
    ctx.fillStyle = text; ctx.font = "400 34px 'Space Mono', monospace";
    ctx.fillText(info.handle ? "@" + info.handle : "Mastered on PathBinder", W - 150, H - 236);
    ctx.fillStyle = accent; ctx.font = "900 78px 'Orbitron', monospace";
    ctx.fillText("PB", W - 150, H - 150);
    ctx.textAlign = "center"; ctx.fillStyle = muted; ctx.font = "400 28px 'Space Mono', monospace";
    ctx.fillText("Track yours free at pathbinder.gg", W / 2, H - 78);

    var m = mascot();
    var img = new Image();
    img.onload = function () {
      var dh = 300, dw = dh * ((img.naturalWidth / img.naturalHeight) || 1);
      ctx.save(); ctx.shadowColor = rgba(accent, 0.28); ctx.shadowBlur = 22;
      ctx.drawImage(img, 96, H - 104 - dh, dw, dh);
      ctx.restore();
      cb(canvas);
    };
    img.onerror = function () { cb(canvas); };
    img.src = SPRITES + m + "-celebrate.webp";
  }

  function wrapText(ctx, str, x, y, maxW, lh) {
    var words = str.split(" "), line = "", lines = [];
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + " " + words[i] : words[i];
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = words[i]; }
      else line = test;
    }
    if (line) lines.push(line);
    var startY = y - (lines.length - 1) * lh / 2;
    lines.forEach(function (ln, i) { ctx.fillText(ln, x, startY + i * lh); });
  }

  async function shareFlex(info) {
    toast("Building your flex card…");
    try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_) {}
    // Share whichever face is showing — the celebration card, or the recap
    // if the user flipped to their journey.
    if (_flipped && _curRecap) {
      renderCardBack(info, _curRecap, function (canvas) { shareOrPreview(canvas, info); });
    } else {
      renderCard(info, function (canvas) { shareOrPreview(canvas, info); });
    }
    try { if (typeof window.logEvent === "function") window.logEvent("set_mastered_share", { game: info.game || "", face: (_flipped && _curRecap) ? "recap" : "front" }); } catch (_) {}
  }

  async function shareOrPreview(canvas, info) {
    var fname = "pathbinder-" + String(info.name || "set").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-mastered.png";
    var shareText = "I mastered " + (info.name || "a full set") + " on PathBinder — track yours free at pathbinder.gg";
    try {
      var blob = await new Promise(function (res) { canvas.toBlob(res, "image/png"); });
      if (blob && navigator.canShare) {
        var file = new File([blob], fname, { type: "image/png" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: "Set Mastered — PathBinder", text: shareText });
          return;
        }
      }
    } catch (_) { /* cancelled / unsupported -> preview */ }
    previewOverlay(canvas.toDataURL("image/png"), fname);
  }

  function previewOverlay(dataUrl, fname) {
    var old = document.getElementById("pbmPreview"); if (old) old.remove();
    var ov = document.createElement("div");
    ov.id = "pbmPreview";
    ov.style.cssText = "position:fixed;inset:0;z-index:100060;background:rgba(0,0,0,.88);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:20px";
    ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    var img = document.createElement("img");
    img.src = dataUrl; img.alt = "Set Mastered card";
    img.style.cssText = "max-width:min(400px,84vw);max-height:66vh;border:1px solid var(--accent,#54ebd0);border-radius:10px";
    var hint = document.createElement("div");
    hint.style.cssText = "color:var(--muted,#6f9b97);font-family:'Space Mono',monospace;font-size:.78rem;text-align:center;max-width:400px";
    hint.textContent = "Press and hold to save, or tap Download — then post it anywhere.";
    var row = document.createElement("div"); row.style.cssText = "display:flex;gap:12px";
    var dl = document.createElement("a");
    dl.href = dataUrl; dl.download = fname; dl.textContent = "Download";
    dl.style.cssText = "padding:11px 24px;background:var(--accent,#54ebd0);color:#06231f;text-decoration:none;font-family:'Space Mono',monospace;font-weight:700;font-size:.8rem;border-radius:6px";
    var cl = document.createElement("button");
    cl.textContent = "Close";
    cl.style.cssText = "padding:11px 24px;background:transparent;border:1px solid var(--border,#1c4a4e);color:var(--muted,#6f9b97);font-family:'Space Mono',monospace;font-size:.8rem;border-radius:6px;cursor:pointer";
    cl.onclick = function () { ov.remove(); };
    row.appendChild(dl); row.appendChild(cl);
    ov.appendChild(img); ov.appendChild(hint); ov.appendChild(row);
    document.body.appendChild(ov);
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
