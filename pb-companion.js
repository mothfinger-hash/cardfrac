// ─────────────────────────────────────────────────────────────────────────
// pb-companion.js — Collector Progression, Phase 1 (presentation layer).
//
// The shared COMPANION REACTION component + the XP / level panel. Lazy-loaded
// the same way as pb-mastery.js / pb-callit.js (injected by _ensureCompanion in
// pb-app.js). Self-contained: it reaches pb-app ONLY through window hooks —
//   window._pbGetProgression()   -> { xp, level, intoLevel, perLevel, muted }
//   window._pbReactionsMuted()    -> bool
//   window._pbSetReactionsMuted(b)
// — and never touches pb-app internals. pb-app owns all persistence (XP +
// mute mirror to profiles). This module only renders.
//
// Roadmap §5: rewards are earned/optional/permanent; reactions are mutable and
// animations respect prefers-reduced-motion ("let people mute reactions and
// skip animations"). One reaction primitive — react() — that every trigger in
// the roadmap's companion table maps onto.
// ─────────────────────────────────────────────────────────────────────────
(function () {
  "use strict";
  if (window.PBCompanion) return; // idempotent against double-injection races

  var SPRITES = "/sprites/";
  var MASCOT_KEY = "pb_mastery_mascot"; // shared with pb-mastery so the pick is one choice

  // Moth has 12 poses, Duffalo 6 — keep react() callers to poses that exist.
  var DUFFALO_POSES = { celebrate: 1, inspect: 1, point: 1, reward: 1, sleep: 1, wave: 1 };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function muted() {
    try { return typeof window._pbReactionsMuted === "function" ? !!window._pbReactionsMuted() : false; }
    catch (_) { return false; }
  }
  function progression() {
    try {
      if (typeof window._pbGetProgression === "function") return window._pbGetProgression() || {};
    } catch (_) {}
    return { xp: 0, level: 1, intoLevel: 0, perLevel: 100, muted: false };
  }
  function reduceMotion() {
    try { return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
    catch (_) { return false; }
  }
  function mascot() {
    try { var m = localStorage.getItem(MASCOT_KEY); return (m === "moth" || m === "duffalo") ? m : "duffalo"; }
    catch (_) { return "duffalo"; }
  }
  function spriteFor(who, pose) {
    var w = (who === "moth" || who === "duffalo") ? who : "duffalo";
    if (w === "duffalo" && !DUFFALO_POSES[pose]) pose = "point"; // Duffalo lacks some Moth poses
    return SPRITES + w + "-" + (pose || "wave") + ".webp";
  }

  // ---- CSS (injected once) ------------------------------------------------
  function injectCss() {
    if (document.getElementById("pbc-css")) return;
    var noMo = reduceMotion();
    var s = document.createElement("style");
    s.id = "pbc-css";
    s.textContent = [
      ".pbc-bubble{position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:9000;",
      "  width:min(420px,calc(100vw - 28px));display:flex;gap:12px;align-items:flex-start;",
      "  background:var(--surface2);border:1px solid var(--copper);border-radius:14px;",
      "  padding:12px 14px;box-shadow:0 10px 34px rgba(0,0,0,.5);font-family:'Space Mono','Share Tech Mono',monospace}",
      noMo ? "" : ".pbc-bubble{animation:pbcIn .22s ease}",
      "@keyframes pbcIn{from{opacity:0;transform:translate(-50%,10px)}to{opacity:1;transform:translate(-50%,0)}}",
      ".pbc-bubble.pbc-out{opacity:0;transition:opacity .2s ease}",
      ".pbc-sprite{width:62px;height:62px;object-fit:contain;flex-shrink:0;image-rendering:auto}",
      ".pbc-body{flex:1;min-width:0}",
      ".pbc-who{font-size:.6rem;letter-spacing:.12em;text-transform:uppercase;color:var(--copper);margin-bottom:3px}",
      ".pbc-line{font-size:.82rem;color:var(--text);line-height:1.4}",
      ".pbc-act{margin-top:9px;padding:7px 14px;border:1px solid var(--accent);background:rgba(var(--accent-rgb),.1);",
      "  color:var(--accent);font-family:inherit;font-size:.74rem;cursor:pointer;border-radius:8px;letter-spacing:.03em}",
      ".pbc-act:hover{box-shadow:0 0 10px rgba(var(--accent-rgb),.22)}",
      ".pbc-x{position:absolute;top:6px;right:9px;background:none;border:none;color:var(--muted);font-size:1rem;cursor:pointer;line-height:1;padding:2px}",
      // XP / level panel
      ".pbc-panel{display:flex;flex-direction:column;gap:12px}",
      ".pbc-xp-top{display:flex;align-items:baseline;justify-content:space-between;gap:10px}",
      ".pbc-lvl{font-family:'Orbitron',monospace;font-weight:700;font-size:1.05rem;color:var(--accent);letter-spacing:.04em}",
      ".pbc-xp-num{font-size:.66rem;color:var(--muted)}",
      ".pbc-bar{height:12px;background:var(--surface);border:1px solid var(--border);border-radius:7px;overflow:hidden}",
      ".pbc-bar-fill{height:100%;background:linear-gradient(90deg,var(--copper),var(--accent));" + (noMo ? "" : "transition:width .5s ease;") + "}",
      ".pbc-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}",
      ".pbc-pick{display:flex;gap:8px}",
      ".pbc-chip{display:flex;align-items:center;gap:6px;padding:6px 11px;border:1px solid var(--border);background:var(--surface);",
      "  color:var(--muted);font-family:inherit;font-size:.72rem;cursor:pointer;border-radius:9px}",
      ".pbc-chip img{width:20px;height:20px;object-fit:contain}",
      ".pbc-chip.pbc-on{border-color:var(--accent);color:var(--accent);background:rgba(var(--accent-rgb),.08)}",
      ".pbc-mute{display:flex;align-items:center;gap:7px;font-size:.72rem;color:var(--muted);cursor:pointer;user-select:none}",
      ".pbc-mute input{accent-color:var(--accent)}",
      // quests
      ".pbc-quests{display:flex;flex-direction:column;gap:8px}",
      ".pbc-quests-h{font-size:.62rem;letter-spacing:.12em;text-transform:uppercase;color:var(--copper);margin-bottom:2px}",
      ".pbc-quest{display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border:1px solid var(--border);border-radius:10px;background:var(--surface)}",
      ".pbc-quest.done{opacity:.6;border-color:rgba(var(--accent-rgb),.4)}",
      ".pbc-q-ico{flex:0 0 auto;font-size:.95rem;line-height:1.3;color:var(--muted)}",
      ".pbc-quest.done .pbc-q-ico{color:var(--accent)}",
      ".pbc-q-tx{flex:1;min-width:0}",
      ".pbc-q-tx b{display:block;font-size:.78rem;color:var(--text);font-weight:700}",
      ".pbc-q-tx span{display:block;font-size:.68rem;color:var(--muted);margin-top:2px;line-height:1.35}",
      ".pbc-q-xp{flex:0 0 auto;font-size:.64rem;color:var(--accent);letter-spacing:.04em;white-space:nowrap;align-self:center}",
      // frames (cosmetics)
      ".pbc-frames{display:flex;flex-direction:column;gap:8px}",
      ".pbc-frames-h{font-size:.62rem;letter-spacing:.12em;text-transform:uppercase;color:var(--copper);margin-bottom:2px}",
      ".pbc-frame-grid{display:flex;flex-wrap:wrap;gap:10px}",
      ".pbc-frame{display:flex;flex-direction:column;align-items:center;gap:6px;width:78px;padding:10px 4px;border:1px solid var(--border);border-radius:10px;background:var(--surface);cursor:pointer}",
      ".pbc-frame.locked{opacity:.5;cursor:default}",
      ".pbc-frame.active{border-color:var(--accent);background:rgba(var(--accent-rgb),.08)}",
      ".pbc-frame-dot{width:30px;height:30px;border-radius:50%;background:var(--surface2)}",
      ".pbc-frame-nm{font-size:.6rem;color:var(--text);text-align:center;line-height:1.2}",
      ".pbc-frame-rq{font-size:.56rem;color:var(--muted)}"
    ].join("\n");
    document.head.appendChild(s);
  }

  // ---- reaction bubble ----------------------------------------------------
  var _curTimer = null;
  function dismiss() {
    var el = document.getElementById("pbcBubble");
    if (!el) return;
    if (_curTimer) { clearTimeout(_curTimer); _curTimer = null; }
    el.classList.add("pbc-out");
    setTimeout(function () { if (el && el.parentNode) el.parentNode.removeChild(el); }, 220);
  }

  // react({ who, pose, line, actionLabel, onAction, ttl }) — the single
  // "companion speaks" primitive. No-ops when reactions are muted. Shows at
  // most ONE action button (roadmap: one relevant action per appearance).
  function react(opts) {
    opts = opts || {};
    if (muted()) return false;
    injectCss();
    dismiss(); // only ever one companion on screen

    var who = (opts.who === "moth" || opts.who === "duffalo") ? opts.who : mascot();
    var label = who === "moth" ? "Moth" : "Duffalo";
    var wrap = document.createElement("div");
    wrap.className = "pbc-bubble";
    wrap.id = "pbcBubble";
    wrap.setAttribute("role", "status");
    wrap.innerHTML =
      '<button class="pbc-x" aria-label="Dismiss" id="pbcX">&times;</button>' +
      '<img class="pbc-sprite" src="' + esc(spriteFor(who, opts.pose)) + '" alt="" onerror="this.style.display=\'none\'">' +
      '<div class="pbc-body">' +
        '<div class="pbc-who">' + esc(label) + '</div>' +
        '<div class="pbc-line">' + esc(opts.line || "") + '</div>' +
        (opts.actionLabel ? '<button class="pbc-act" id="pbcAct">' + esc(opts.actionLabel) + '</button>' : '') +
      '</div>';
    document.body.appendChild(wrap);

    var x = wrap.querySelector("#pbcX");
    if (x) x.onclick = dismiss;
    var act = wrap.querySelector("#pbcAct");
    if (act) act.onclick = function () {
      dismiss();
      if (typeof opts.onAction === "function") { try { opts.onAction(); } catch (_) {} }
    };
    // Pause auto-dismiss while hovered so the action stays reachable.
    var ttl = (typeof opts.ttl === "number" && opts.ttl > 0) ? opts.ttl : 9000;
    _curTimer = setTimeout(dismiss, ttl);
    wrap.addEventListener("mouseenter", function () { if (_curTimer) { clearTimeout(_curTimer); _curTimer = null; } });
    wrap.addEventListener("mouseleave", function () { if (!_curTimer) _curTimer = setTimeout(dismiss, 3500); });
    return true;
  }

  // ---- quests section (reads the pb-app window hook) ----------------------
  function quests() {
    try { if (typeof window._pbGetQuests === "function") return window._pbGetQuests() || []; }
    catch (_) {}
    return [];
  }
  function questsHtml() {
    var qs = quests();
    if (!qs.length) return "";
    var rows = qs.map(function (q) {
      // Palette glyphs only: filled diamond = done, open diamond = open.
      var ico = q.done ? "◆" : "◇";
      return '<div class="pbc-quest' + (q.done ? " done" : "") + '">' +
        '<span class="pbc-q-ico">' + ico + '</span>' +
        '<span class="pbc-q-tx"><b>' + esc(q.title) + '</b><span>' + esc(q.desc) + '</span></span>' +
        '<span class="pbc-q-xp">' + (q.done ? "✓ " : "+") + esc(q.xp) + (q.done ? "" : " XP") + '</span>' +
        '</div>';
    }).join("");
    return '<div class="pbc-quests"><div class="pbc-quests-h">Quests</div>' + rows + '</div>';
  }

  // ---- frames / cosmetics section (reads the pb-app window hook) ----------
  function cosmetics() {
    try { if (typeof window._pbGetCosmetics === "function") return window._pbGetCosmetics(); }
    catch (_) {}
    return null;
  }
  function cosmeticsHtml() {
    var c = cosmetics();
    if (!c || !c.items || !c.items.length) return "";
    var none = '<div class="pbc-frame' + (c.equipped === "none" ? " active" : "") + '" onclick="window._pbEquipCosmetic(\'none\')">' +
      '<span class="pbc-frame-dot" style="background:transparent;border:1px dashed var(--border)"></span>' +
      '<span class="pbc-frame-nm">None</span></div>';
    var tiles = c.items.map(function (it) {
      if (it.unlocked) {
        var active = (it.id === c.activeId && c.equipped !== "none");
        // DNA cosmetics (it.asset) preview as the SVG art; ring frames as a box-shadow dot.
        var dot = it.asset
          ? '<span class="pbc-frame-dot" style="background:transparent;overflow:visible"><img src="' + esc(it.asset) + '" alt="" style="width:30px;height:30px;object-fit:contain;display:block"></span>'
          : '<span class="pbc-frame-dot" style="box-shadow:' + it.ring + '"></span>';
        return '<div class="pbc-frame' + (active ? " active" : "") + '" title="' + esc(it.title) + '" onclick="window._pbEquipCosmetic(\'' + it.id + '\')">' +
          dot +
          '<span class="pbc-frame-nm">' + esc(it.title) + '</span></div>';
      }
      return '<div class="pbc-frame locked" title="Reach level ' + it.levelReq + '">' +
        '<span class="pbc-frame-dot"></span>' +
        '<span class="pbc-frame-nm">' + esc(it.title) + '</span>' +
        '<span class="pbc-frame-rq">Lvl ' + it.levelReq + '</span></div>';
    }).join("");
    return '<div class="pbc-frames"><div class="pbc-frames-h">Frames</div><div class="pbc-frame-grid">' + none + tiles + '</div></div>';
  }

  // ---- XP / level panel (mounts beside the Gym Badges gallery) ------------
  function renderPanel(el) {
    if (!el) el = document.getElementById("collectorProgressPanel");
    if (!el) return;
    injectCss();
    var p = progression();
    var per = p.perLevel || 100;
    var into = Math.max(0, Math.min(per, p.intoLevel == null ? (p.xp % per) : p.intoLevel));
    var pct = per > 0 ? Math.round((into / per) * 100) : 0;
    var who = mascot();
    var isMuted = !!p.muted;

    el.innerHTML =
      '<div class="pbc-panel">' +
        '<div>' +
          '<div class="pbc-xp-top"><span class="pbc-lvl">LVL ' + (p.level || 1) + '</span>' +
            '<span class="pbc-xp-num">' + into + ' / ' + per + ' XP to next</span></div>' +
          '<div class="pbc-bar"><div class="pbc-bar-fill" style="width:' + pct + '%"></div></div>' +
          '<div class="pbc-xp-num" style="margin-top:6px">' + (p.xp || 0) + ' XP earned total</div>' +
        '</div>' +
        questsHtml() +
        cosmeticsHtml() +
        '<div class="pbc-row">' +
          '<div>' +
            '<div class="pbc-xp-num" style="margin-bottom:6px">Companion</div>' +
            '<div class="pbc-pick">' +
              '<button class="pbc-chip ' + (who === "duffalo" ? "pbc-on" : "") + '" data-who="duffalo">' +
                '<img src="' + SPRITES + 'duffalo-wave.webp" alt="">Duffalo</button>' +
              '<button class="pbc-chip ' + (who === "moth" ? "pbc-on" : "") + '" data-who="moth">' +
                '<img src="' + SPRITES + 'moth-wave.webp" alt="">Moth</button>' +
            '</div>' +
          '</div>' +
          '<label class="pbc-mute"><input type="checkbox" id="pbcMute" ' + (isMuted ? "checked" : "") + '> Mute reactions</label>' +
        '</div>' +
      '</div>';

    el.querySelectorAll(".pbc-chip").forEach(function (b) {
      b.onclick = function () {
        try { localStorage.setItem(MASCOT_KEY, b.getAttribute("data-who")); } catch (_) {}
        renderPanel(el);
      };
    });
    var mu = el.querySelector("#pbcMute");
    if (mu) mu.onchange = function () {
      try { if (typeof window._pbSetReactionsMuted === "function") window._pbSetReactionsMuted(mu.checked); } catch (_) {}
      if (mu.checked) dismiss(); // silence anything on screen immediately
    };
  }

  window.PBCompanion = { react: react, dismiss: dismiss, renderPanel: renderPanel };
})();
