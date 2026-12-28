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
      `
      .pbc-board{border:1px solid #33505a;border-radius:16px;overflow:hidden;background:#0c1722;color:#f2faff;font:14px/1.45 system-ui,sans-serif;container-type:inline-size}
      .pbc-board :is(small,b,[data-start]){font:700 11px/1.4 'Space Mono',monospace;letter-spacing:.6px;text-transform:uppercase;color:#50efd0}
      .pbc-board b{color:#ffb678}
      .pbc-board img{image-rendering:pixelated;object-fit:contain}
      .pbc-city{display:flex;align-items:center;min-height:176px;justify-content:space-between;padding:16px;background:linear-gradient(0deg,#0c1722,transparent 85%),linear-gradient(90deg,#06101bf5,transparent 95%),url(/neo-tokyo.webp) center 54%/cover}
      .pbc-city img{width:40%;max-width:154px;filter:drop-shadow(0 6px 5px #0009)}
      .pbc-city h3{font:800 clamp(23px,8cqw,34px)/1.08 system-ui,sans-serif;letter-spacing:-1px;color:#f2faff;margin:9px 0;text-transform:none}
      .pbc-city p{color:#cadae5;margin:0;max-width:37ch;font:14px/1.45 system-ui,sans-serif}
      .pbc-action{padding:0 16px 14px}
      .pbc-action input,.pbc-action button{display:block;width:100%;box-sizing:border-box;border:1px solid #33505a;border-radius:8px;min-height:44px}
      .pbc-action input{background:#07111a;color:#fff;margin:5px 0 10px;padding:8px;font-size:16px}
      .pbc-action button[data-start]{background:#50efd0;color:#062523;cursor:pointer}
      .pbc-action [role=status]:not(:empty){color:#ffb678;padding-top:8px}
      .pbc-progress{padding:14px 16px;background:#101f2d;color:#bfd1dd;font-size:12px;border-block:1px solid #2b404d}
      .pbc-progress .pbc-bar{height:8px;background:#243747;border:0;margin:9px 0;border-radius:2px}
      .pbc-progress .pbc-bar-fill{background:repeating-linear-gradient(90deg,transparent 0 calc(5% - 2px),#101f2d calc(5% - 2px) 5%),#50efd0}
      .pbc-quests{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:14px 16px}
      .pbc-quest{display:flex;align-items:center;gap:10px;text-align:left;color:#f2faff;padding:6px 10px;background:#101e2b;border:1px solid #2b404d;border-radius:10px;font:650 14px system-ui,sans-serif;cursor:pointer}
      .pbc-quest[aria-pressed=true]{border-color:#50efd0;background:#0d2d31}
      .pbc-quest:disabled{color:#a9bcc9;cursor:default}
      .pbc-quest img{width:40px;height:42px}
      .pbc-quest small{margin-left:auto;white-space:nowrap;letter-spacing:0}
      @container(max-width:300px){.pbc-city,.pbc-quests,.pbc-action,.pbc-progress{padding-inline:10px}.pbc-quest{gap:6px;padding-inline:6px}.pbc-city img{width:35%}}
      @container(min-width:680px){.pbc-quests{grid-template-columns:repeat(3,minmax(0,1fr))}.pbc-quests .pbc-xp-top{grid-column:1/-1}.pbc-city{justify-content:space-around}}
      `,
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
  function dismiss(immediate) {
    var el = document.getElementById("pbcBubble");
    if (!el) return;
    if (_curTimer) { clearTimeout(_curTimer); _curTimer = null; }
    // A single save can fire quest, level and frame reactions in one turn.
    // Remove the old ID before mounting a replacement, even during a fade.
    if (immediate === true) { el.remove(); return; }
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
    dismiss(true); // only ever one companion on screen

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
    wrap.addEventListener("mouseleave", function () { if (!_curTimer && wrap.isConnected && !wrap.classList.contains("pbc-out")) _curTimer = setTimeout(dismiss, 3500); });
    return true;
  }

  // ---- quests section (reads the pb-app window hook) ----------------------
  function quests() {
    try { if (typeof window._pbGetQuests === "function") return window._pbGetQuests() || []; }
    catch (_) {}
    return [];
  }
  // A selection changes the preview only. Completion belongs to the actual
  // memory save, hunt creation or offer submission.
  const actions = {
    tell_story: ["Which card would you keep forever? Add a memory in The Archivist.", "Choose a card"],
    set_the_hunt: ["Find a set with one to five cards left, then start a hunt.", "Browse sets"],
    lend_hand: ["Got a friend's hunt link? Offer a missing card or send a lead.", "Open a hunt"]
  };

  function questBoard(qs, selected, p, per, into, pct) {
    const active = qs.find(q => !q.done && q.id === selected) || qs.find(q => !q.done);
    const [line, label] = active ? actions[active.id] || [active.desc, ""] : ["Every quest is complete. Your rewards are yours to keep.", ""];
    const who = active ? active.who : mascot();
    const pose = !active ? (p.muted ? "wave" : "celebrate") : active.id === "lend_hand" ? "inspect" : active.pose;
    const next = cosmetics()?.items?.find(it => !it.unlocked && it.levelReq);
    const remaining = next ? (next.levelReq - 1) * per - p.xp : 0;
    const rows = qs.map(q => `
      <button type="button" class="pbc-quest" data-quest="${esc(q.id)}"
        aria-pressed="${q === active}" ${q.done ? "disabled" : ""}>
        <img src="${spriteFor(q.who,q.pose)}" alt="">
        <span>${esc(q.title)}</span><small>${q.done ? "✓ Done" : "+" + q.xp + " XP"}</small>
      </button>`).join("");
    return `<div class="pbc-board">
      <div class="pbc-city" aria-live="polite">
        <div><b>${esc(who)} / ${active ? active.xp + " XP" : "Complete"}</b>
          <h3>${active ? esc(active.title) : "All clear!"}</h3><p>${esc(line)}</p></div>
        <img alt="" src="${spriteFor(who,pose)}">
      </div>
      ${label ? `<div class="pbc-action">
        ${active.id === "lend_hand" ? '<label>Shared hunt link<input type="url" required placeholder="https://pathbinder.gg/?hunt=…" autocomplete="off"></label>' : ""}
        <button type="button" data-start="${active.id}">${esc(label)} →</button>
        <div role="status"></div></div>` : ""}
      <div class="pbc-progress">
        <div class="pbc-xp-top"><small>Level ${p.level || 1}</small><b>${into} / ${per} XP</b></div>
        <div class="pbc-bar"><div class="pbc-bar-fill" style="width:${pct}%"></div></div>
        <div>${p.xp || 0} XP total · ${next ? remaining + " XP to unlock the " + esc(next.title) + " frame" : "All level frames unlocked"}</div>
      </div>
      <div class="pbc-quests">
        <div class="pbc-xp-top"><b>Companion quests</b><small>${qs.filter(q=>q.done).length} / ${qs.length}</small></div>
        ${rows}
      </div></div>`;
  }

  function bindBoard(el) {
    el.querySelectorAll("[data-quest]").forEach(btn => {
      btn.onclick = () => {
        el.dataset.quest = btn.dataset.quest;
        renderPanel(el);
        const target = el.querySelector(".pbc-action input, [data-start]");
        if (target) {
          target.focus({preventScroll:true});
          target.scrollIntoView({block:"nearest"});
        }
      };
    });
    const start = el.querySelector("[data-start]");
    if (!start) return;
    const input = el.querySelector(".pbc-action input");
    start.onclick = () => {
      const error = window._pbStartQuest(start.dataset.start, input?.value.trim());
      el.querySelector(".pbc-action [role=status]").textContent = error || "";
      if (error && input) input.focus();
    };
    if (input) input.onkeydown = e => {
      if (e.key === "Enter") { e.preventDefault(); start.click(); }
    };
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
        questBoard(quests(), el.dataset.quest, p, per, into, pct) +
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
        cosmeticsHtml() +
      '</div>';

    bindBoard(el);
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
