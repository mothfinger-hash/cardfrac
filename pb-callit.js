// =========================================================
// PathBinder — Call It (market prediction game) · Phase 1
// Lazy-loaded module (the pb-store.js / pb-mastery.js pattern).
//
// What Phase 1 ships:
//   • The Call It page UI (injects its own CSS, mounts into #callItPage)
//   • A featured-card queue built from the LIVE movers RPC
//     (get_global_price_movers) — the biggest 7-day movers are the
//     cards worth calling.
//   • Placing a call PERSISTS server-side via the place_card_call RPC,
//     which stamps the entry price from catalog.current_value (the
//     client never sets the price it is betting against).
//   • "Your open calls" list (reads card_calls; RLS scopes to the user).
//
// NOT here (Phase 2): resolution/scoring after 7 days, the points
// ledger, the leaderboard, win/loss mascot reactions. Migration:
// SQL Migrations/migration_call_it.sql.
//
// "Points, not payouts." No money, ever — nothing here touches Stripe.
//
// Reaches pb-app.js globals: sb, currentUser, showToast, openModal,
// _pbHaptic, _userPhotoAspectFit (all top-level/global in pb-app.js).
// =========================================================

(function () {
  'use strict';
  if (window.PBCallIt) return;

  var SPRITES = '/sprites/';
  var GAME = 'pokemon';          // Phase 1 featured pool: Pokemon (largest catalog)
  var STAKES = [
    { conv: 1, label: 'Hunch',     pts: 120 },
    { conv: 2, label: 'Confident', pts: 240 },
    { conv: 3, label: 'All-in',    pts: 360 }
  ];

  // Mascot lines (moth = the market analyst). No emojis — plain text.
  var LINES = [
    'Read the tape. What happens next?',
    'This one is moving. Which way from here?',
    'Trust the chart or fade it?',
    'Seven days. Make your call.',
    'The market is watching. So am I.'
  ];

  // ── state ───────────────────────────────────────────────────────
  var _queue = [];        // featured mover candidates not yet called
  var _qi = 0;            // index into _queue
  var _open = [];         // the user's open calls (card_calls rows)
  var _side = null;       // 'bull' | 'bear'
  var _conv = 1;          // conviction 1..3
  var _loading = false;
  var _loadError = false;  // movers load failed (vs a genuinely quiet market) → offer Retry
  var _submitting = false;
  var _booted = false;
  // ── Phase 2 state ───────────────────────────────────────────────
  var _view = 'play';     // 'play' | 'rivals' | 'board'
  var _recent = [];       // the user's recently resolved calls (won/lost/void)
  var _board = [];        // leaderboard rows for the current season
  var _my = null;         // the current user's leaderboard row (rank/points/record)
  var _boardLoading = false;
  var _resultBanner = null; // one-shot win/loss reaction for newly-resolved calls

  // ── tiny helpers ────────────────────────────────────────────────
  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function pct(p) {
    var v = Number(p);
    if (!isFinite(v)) return '0%';
    return (v > 0 ? '+' : '') + v.toFixed(1) + '%';
  }
  function season(ts) {
    var d = ts ? new Date(ts) : new Date();
    return d.getFullYear() + '-Q' + (Math.floor(d.getMonth() / 3) + 1);
  }
  function daysLeft(iso) {
    var ms = new Date(iso).getTime() - Date.now();
    if (!isFinite(ms)) return null;
    return Math.max(0, Math.ceil(ms / 86400000));
  }
  function spriteImg(pose, cls) {
    return '<img class="' + cls + '" src="' + SPRITES + 'moth-' + pose + '.webp" alt="" ' +
      'draggable="false" onerror="this.style.display=\'none\'">';
  }
  // inline SVG arrows (no emoji); inherit button text color via currentColor
  var ARROW_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  var ARROW_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg>';

  // ── mascot reactions ────────────────────────────────────────────
  // Selection reactions: the stage mascot + prompt react to the call being
  // composed. Pose + line depend on BOTH side (bull/bear) and conviction
  // (Hunch/Confident/All-in), so picking different options feels different.
  // All poses below exist in /sprites/ (moth-<pose>.webp).
  var REACT = {
    bull: [
      { pose: 'point',     line: 'A hunch it climbs? Noted.' },
      { pose: 'point',     line: 'Confident it rises — I see it too.' },
      { pose: 'celebrate', line: 'All-in on the moon. Bold.' }
    ],
    bear: [
      { pose: 'confused',   line: 'A hunch it dips? Interesting.' },
      { pose: 'suspicious', line: 'Fading the move. Respect.' },
      { pose: 'suspicious', line: 'All-in on the fall. Ice cold.' }
    ]
  };
  function reactionFor(side, conv) {
    if (side !== 'bull' && side !== 'bear') {
      return { pose: 'inspect', line: LINES[Math.floor(Math.random() * LINES.length)] };
    }
    var i = Math.min(Math.max(conv | 0, 1), 3) - 1;
    return REACT[side][i];
  }

  // ── styles ──────────────────────────────────────────────────────
  function injectStyles() {
    if (el('pb-callit-styles')) return;
    var css = [
      '.pbci-wrap{max-width:760px;margin:0 auto;padding:20px 16px 120px;' +
        "font-family:'Space Mono','Share Tech Mono',monospace;color:var(--text)}",
      '.pbci-head{text-align:center;margin:6px 0 20px;position:relative}',
      '.pbci-eyebrow{color:var(--copper);letter-spacing:.22em;font-size:12px;font-weight:700}',
      ".pbci-title{font-family:'Orbitron',monospace;font-weight:800;font-size:clamp(22px,5vw,32px);" +
        'margin:6px 0 4px;color:var(--text);letter-spacing:.02em}',
      '.pbci-sub{color:var(--muted);font-size:13px;max-width:460px;margin:0 auto;line-height:1.5}',
      '.pbci-season{display:inline-block;margin-top:10px;padding:3px 10px;border:1px solid var(--copper-dim,#7a4a22);' +
        'border-radius:999px;color:var(--copper);font-size:11px;letter-spacing:.14em}',

      // stage = featured card + call box
      '.pbci-stage{position:relative;border:1px solid var(--surface2);background:var(--surface);' +
        'border-radius:18px;padding:18px;margin-bottom:26px;overflow:hidden}',
      '.pbci-stage::before{content:"";position:absolute;inset:0;pointer-events:none;' +
        'background:radial-gradient(120% 90% at 50% -10%,rgba(60,187,155,.10),transparent 60%)}',
      '.pbci-grid{display:flex;gap:18px;align-items:stretch;position:relative}',
      '@media(max-width:560px){.pbci-grid{flex-direction:column;align-items:center}}',

      // featured card
      '.pbci-card{flex:0 0 168px;width:168px}',
      '.pbci-thumb{position:relative;width:168px;height:234px;border-radius:12px;overflow:hidden;' +
        'background:var(--surface2);border:1px solid var(--surface2);box-shadow:0 8px 26px rgba(0,0,0,.35)}',
      '.pbci-thumb img{width:100%;height:100%;object-fit:cover;object-position:center}',
      '.pbci-deltapill{position:absolute;top:8px;left:8px;padding:4px 9px;border-radius:999px;' +
        'font-size:12px;font-weight:700;letter-spacing:.02em;backdrop-filter:blur(3px)}',
      '.pbci-deltapill.up{background:rgba(26,199,160,.18);color:var(--green,#1ac7a0);border:1px solid rgba(26,199,160,.5)}',
      '.pbci-deltapill.down{background:rgba(255,99,99,.16);color:var(--red,#ff6363);border:1px solid rgba(255,99,99,.5)}',
      '.pbci-cardmeta{margin-top:10px;text-align:center}',
      '.pbci-cname{font-weight:700;font-size:14px;line-height:1.25;color:var(--text);' +
        'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.pbci-cset{color:var(--muted);font-size:11px;margin-top:2px;' +
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.pbci-cprice{margin-top:6px;font-size:18px;font-weight:800;color:var(--text)}',
      '.pbci-cprice small{display:block;font-size:10px;font-weight:400;color:var(--muted);letter-spacing:.12em}',

      // call box
      '.pbci-callbox{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:12px}',
      '.pbci-prompt{font-size:13px;color:var(--muted);min-height:18px}',
      '.pbci-sides{display:flex;gap:10px}',
      '.pbci-side{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;padding:14px 8px;' +
        'border-radius:12px;border:1.5px solid var(--surface2);background:var(--surface2);cursor:pointer;' +
        'transition:transform .08s ease,border-color .12s ease,background .12s ease;color:var(--text)}',
      '.pbci-side:active{transform:scale(.97)}',
      '.pbci-side svg{width:26px;height:26px}',
      '.pbci-side b{font-size:13px;letter-spacing:.08em}',
      '.pbci-side small{font-size:10px;color:var(--muted)}',
      '.pbci-side.bull.sel{border-color:var(--green,#1ac7a0);background:rgba(26,199,160,.14);color:var(--green,#1ac7a0)}',
      '.pbci-side.bear.sel{border-color:var(--red,#ff6363);background:rgba(255,99,99,.12);color:var(--red,#ff6363)}',
      '.pbci-side.bull svg{color:var(--green,#1ac7a0)}',
      '.pbci-side.bear svg{color:var(--red,#ff6363)}',

      '.pbci-convlabel{font-size:11px;letter-spacing:.14em;color:var(--muted);text-transform:uppercase}',
      '.pbci-convs{display:flex;gap:8px}',
      '.pbci-conv{flex:1;padding:9px 6px;border-radius:10px;border:1px solid var(--surface2);' +
        'background:transparent;cursor:pointer;text-align:center;color:var(--text);transition:border-color .12s,background .12s}',
      '.pbci-conv b{display:block;font-size:12px}',
      '.pbci-conv small{font-size:10px;color:var(--muted)}',
      '.pbci-conv.sel{border-color:var(--accent);background:rgba(60,187,155,.12)}',
      '.pbci-conv.sel small{color:var(--accent)}',

      '.pbci-lock{width:100%;padding:14px;border:none;border-radius:12px;cursor:pointer;' +
        "font-family:'Orbitron',monospace;font-weight:800;font-size:14px;letter-spacing:.08em;" +
        'background:var(--accent);color:#04120e;transition:opacity .12s,transform .08s}',
      '.pbci-lock:active{transform:scale(.99)}',
      '.pbci-lock[disabled]{opacity:.4;cursor:not-allowed}',
      '.pbci-fine{font-size:11px;color:var(--muted);text-align:center;min-height:15px}',
      '.pbci-skip{display:block;margin:2px auto 0;background:none;border:none;color:var(--muted);' +
        'font-size:11px;letter-spacing:.1em;cursor:pointer;text-decoration:underline;font-family:inherit}',

      // mascot
      '.pbci-mascot{position:absolute;right:10px;bottom:-6px;width:92px;height:92px;object-fit:contain;' +
        'pointer-events:none;opacity:.95;filter:drop-shadow(0 6px 14px rgba(0,0,0,.4));z-index:2}',
      '@media(max-width:560px){.pbci-mascot{width:70px;height:70px;right:4px;bottom:-4px}}',

      // open calls
      '.pbci-open h2{font-family:\'Orbitron\',monospace;font-size:15px;letter-spacing:.04em;' +
        'color:var(--text);margin:0 0 12px;display:flex;align-items:center;gap:8px}',
      '.pbci-open h2 .c{color:var(--accent);font-size:12px;font-weight:400}',
      '.pbci-calls{display:flex;flex-direction:column;gap:8px}',
      '.pbci-call{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;' +
        'border:1px solid var(--surface2);background:var(--surface)}',
      '.pbci-call img{width:38px;height:53px;object-fit:cover;border-radius:6px;background:var(--surface2);flex:0 0 auto}',
      '.pbci-call .cc{flex:1;min-width:0}',
      '.pbci-call .cn{font-weight:700;font-size:13px;color:var(--text);' +
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.pbci-call .cm{font-size:11px;color:var(--muted);margin-top:2px}',
      '.pbci-sidebadge{font-size:11px;font-weight:700;letter-spacing:.06em;padding:2px 7px;border-radius:6px}',
      '.pbci-sidebadge.bull{color:var(--green,#1ac7a0);background:rgba(26,199,160,.14)}',
      '.pbci-sidebadge.bear{color:var(--red,#ff6363);background:rgba(255,99,99,.12)}',
      '.pbci-call .cr{text-align:right;flex:0 0 auto}',
      '.pbci-call .cr .d{font-size:12px;color:var(--text);font-weight:700}',
      '.pbci-call .cr .s{font-size:10px;color:var(--muted);letter-spacing:.06em}',
      '.pbci-locked{color:var(--accent);font-size:11px;letter-spacing:.08em}',

      '.pbci-empty{text-align:center;padding:26px 16px;color:var(--muted);font-size:13px;' +
        'border:1px dashed var(--surface2);border-radius:12px}',
      '.pbci-empty img{width:84px;height:84px;object-fit:contain;opacity:.9;margin-bottom:6px}',
      '.pbci-skeleton{height:280px;border-radius:14px;background:' +
        'linear-gradient(90deg,var(--surface) 25%,var(--surface2) 37%,var(--surface) 63%);' +
        'background-size:400% 100%;animation:pbciShimmer 1.4s ease infinite}',
      '@keyframes pbciShimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}',
      '@keyframes pbciPop{0%{transform:scale(.6);opacity:0}60%{transform:scale(1.12)}100%{transform:scale(1);opacity:1}}',
      '.pbci-pop{animation:pbciPop .4s ease}',

      // ── Phase 2: tabs / stats strip / recent results / leaderboard ──
      '.pbci-tabs{display:flex;gap:6px;max-width:420px;margin:0 auto 22px;padding:5px;' +
        'border:1px solid var(--surface2);border-radius:999px;background:var(--surface)}',
      ".pbci-tab{flex:1 1 auto;min-height:44px;padding:9px 4px;border:none;border-radius:999px;background:transparent;" +
        "cursor:pointer;color:var(--muted);font-family:'Orbitron',monospace;font-weight:700;" +
        "font-size:clamp(9px,2.5vw,12px);letter-spacing:.04em;transition:color .12s,background .12s}",
      '.pbci-tab.sel{background:var(--accent);color:#04120e}',

      '.pbci-strip{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:22px}',
      '.pbci-stat{padding:12px 8px;border:1px solid var(--surface2);background:var(--surface);' +
        'border-radius:12px;text-align:center}',
      ".pbci-stat b{display:block;font-family:'Orbitron',monospace;font-size:18px;font-weight:800;" +
        'color:var(--text);line-height:1.1}',
      '.pbci-stat small{display:block;margin-top:4px;font-size:10px;letter-spacing:.08em;' +
        'color:var(--muted);text-transform:uppercase}',
      '.pbci-stat.pos b{color:var(--green,#1ac7a0)}',
      '.pbci-stat.neg b{color:var(--red,#ff6363)}',
      '@media(max-width:420px){.pbci-stat b{font-size:16px}.pbci-stat small{font-size:9px}}',

      '.pbci-reshead{margin:16px 0 8px;font-size:11px;letter-spacing:.14em;text-transform:uppercase;' +
        'color:var(--muted);border-top:1px solid var(--surface2);padding-top:14px}',
      '.pbci-res{font-size:11px;font-weight:800;letter-spacing:.08em;padding:3px 8px;' +
        'border-radius:6px;display:inline-block}',
      '.pbci-res.won{color:var(--green,#1ac7a0);background:rgba(26,199,160,.14)}',
      '.pbci-res.lost{color:var(--red,#ff6363);background:rgba(255,99,99,.12)}',
      '.pbci-res.void{color:var(--muted);background:var(--surface2)}',

      '.pbci-lb{display:flex;flex-direction:column;gap:7px}',
      '.pbci-lbrow{display:flex;align-items:center;gap:12px;padding:9px 12px;' +
        'border:1px solid var(--surface2);background:var(--surface);border-radius:12px}',
      '.pbci-lbrow.me{border-color:var(--accent);background:rgba(60,187,155,.10)}',
      ".pbci-lbrank{flex:0 0 28px;text-align:center;font-family:'Orbitron',monospace;" +
        'font-weight:800;font-size:15px;color:var(--muted)}',
      '.pbci-lbrow.top .pbci-lbrank{color:var(--copper)}',
      '.pbci-lbav{flex:0 0 auto;width:34px;height:34px;border-radius:50%;object-fit:cover;' +
        'background:var(--surface2);border:1px solid var(--surface2)}',
      '.pbci-lbname{flex:1;min-width:0;font-weight:700;font-size:13px;color:var(--text);' +
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.pbci-lbname small{display:block;font-weight:400;font-size:10px;color:var(--muted);' +
        'letter-spacing:.04em;margin-top:1px}',
      ".pbci-lbpts{flex:0 0 auto;text-align:right;font-family:'Orbitron',monospace;" +
        'font-weight:800;font-size:15px;color:var(--text)}',
      ".pbci-lbpts small{display:block;font-family:'Space Mono',monospace;font-weight:400;" +
        'font-size:10px;color:var(--muted);letter-spacing:.02em;margin-top:1px}',

      // ── Phase 2.1: win/loss result banner + free-loss tag ──
      '.pbci-result{display:flex;align-items:center;gap:12px;padding:12px 14px;margin-bottom:18px;' +
        'border:1px solid var(--surface2);background:var(--surface);border-radius:14px;' +
        'position:relative;animation:pbciPop .4s ease}',
      '.pbci-result.win{border-color:rgba(26,199,160,.5);background:rgba(26,199,160,.08)}',
      '.pbci-result.loss{border-color:rgba(255,99,99,.45);background:rgba(255,99,99,.07)}',
      '.pbci-result-m{width:52px;height:52px;object-fit:contain;flex:0 0 auto}',
      '.pbci-result-tx{flex:1;min-width:0}',
      ".pbci-result-tx b{display:block;font-family:'Orbitron',monospace;font-size:14px;" +
        'color:var(--text);line-height:1.2}',
      '.pbci-result-tx span{display:block;font-size:12px;color:var(--muted);margin-top:3px}',
      '.pbci-result-x{position:absolute;top:6px;right:9px;background:none;border:none;' +
        'color:var(--muted);font-size:18px;line-height:1;cursor:pointer;padding:0 2px}',
      '.pbci-free{color:var(--accent);font-weight:700;letter-spacing:.08em}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'pb-callit-styles';
    st.textContent = css;
    document.head.appendChild(st);
  }

  // ── data ────────────────────────────────────────────────────────
  async function loadMovers() {
    try {
      var res = await sb.rpc('get_global_price_movers', {
        p_game_type: GAME, p_days_back: 7, p_top_n: 12,
        p_min_pct: 2, p_sort: 'percent', p_product_type: 'single', p_max_pct: 500
      });
      if (!res || res.error || !Array.isArray(res.data)) { _loadError = true; return []; }
      // Interleave biggest gainers and losers — both are callable.
      var rows = res.data.map(function (r) {
        return {
          id: r.catalog_id, name: r.name, set_name: r.set_name,
          image_url: r.image_url, game_type: GAME, variant: 'normal',
          current: Number(r.current_value), deltaPct: Number(r.delta_pct),
          direction: r.direction
        };
      }).filter(function (r) { return r.id && isFinite(r.current) && r.current > 0; });
      rows.sort(function (a, b) { return Math.abs(b.deltaPct) - Math.abs(a.deltaPct); });
      return rows;
    } catch (_) { _loadError = true; return []; }
  }

  async function loadOpenCalls() {
    try {
      var res = await sb.from('card_calls')
        .select('id,api_card_id,card_name,set_name,game_type,variant,side,conviction,entry_price,resolve_at,points_stake,status')
        .eq('status', 'open')
        .order('entry_at', { ascending: false });
      if (!res || res.error || !Array.isArray(res.data)) return [];
      return res.data;
    } catch (_) { return []; }
  }

  async function placeCall(card, side, conv) {
    return await sb.rpc('place_card_call', {
      p_api_card_id: card.id,
      p_side: side,
      p_conviction: conv,
      p_variant: card.variant || 'normal'
    });
  }

  // Phase 2: the user's recently resolved calls (won/lost/void).
  async function loadRecentResolved() {
    try {
      var res = await sb.from('card_calls')
        .select('id,api_card_id,card_name,side,entry_price,resolved_price,status,points_awarded,resolved_at')
        .in('status', ['won', 'lost', 'void'])
        .order('resolved_at', { ascending: false })
        .limit(8);
      if (!res || res.error || !Array.isArray(res.data)) return [];
      return res.data;
    } catch (_) { return []; }
  }

  // Phase 2: season-scoped public leaderboard (aggregate view — rollups only).
  async function loadLeaderboard(seasonStr) {
    try {
      var res = await sb.from('call_it_leaderboard')
        .select('user_id,display_name,username,avatar_url,points,wins,losses,win_pct,rank')
        .eq('season', seasonStr)
        .order('rank', { ascending: true })
        .limit(50);
      if (!res || res.error || !Array.isArray(res.data)) return [];
      return res.data;
    } catch (_) { return []; }
  }

  // Phase 2: just this user's leaderboard row (so their rank shows even below
  // the top 50). Null until they have a resolved call this season.
  async function loadMyStats(seasonStr) {
    try {
      if (typeof currentUser === 'undefined' || !currentUser) return null;
      var res = await sb.from('call_it_leaderboard')
        .select('points,wins,losses,win_pct,rank')
        .eq('season', seasonStr).eq('user_id', currentUser.id).maybeSingle();
      if (!res || res.error) return null;
      return res.data || null;
    } catch (_) { return null; }
  }

  // ── win/loss reaction (newly-resolved calls since last visit) ────
  var SEEN_KEY = 'pb_callit_seen_resolved';
  function newlyResolved() {
    var last = '';
    try { last = localStorage.getItem(SEEN_KEY) || ''; } catch (_) {}
    return _recent.filter(function (c) {
      return c.resolved_at && String(c.resolved_at) > last;
    });
  }
  function markResolvedSeen() {
    try {
      var max = '';
      _recent.forEach(function (c) {
        if (c.resolved_at && String(c.resolved_at) > max) max = String(c.resolved_at);
      });
      if (max) localStorage.setItem(SEEN_KEY, max);
    } catch (_) {}
  }
  // Build the one-shot reaction from the batch of newly-resolved calls.
  // Pose varies with the outcome so wins and losses feel different, and
  // a weekly freebie (forgiven loss) gets its own relieved beat.
  function buildResultReaction() {
    var news = newlyResolved();
    if (!news.length) return null;
    var net = 0, wins = 0, losses = 0, voids = 0, freebies = 0, best = 0;
    news.forEach(function (c) {
      var pa = Number(c.points_awarded) || 0;
      net += pa;
      if (c.status === 'won') { wins++; if (pa > best) best = pa; }
      else if (c.status === 'lost') { losses++; if (pa === 0) freebies++; }
      else voids++;
    });
    if (wins && net > 0) {
      return {
        tone: 'win',
        pose: best >= 300 ? 'rare-pull' : (wins > 1 ? 'celebrate' : 'reward'),
        head: wins > 1 ? ('You called ' + wins + ' right!') : 'You called it!',
        sub: '+' + net + ' pts' + (losses ? ' · ' + losses + ' miss' + (losses > 1 ? 'es' : '') : '')
      };
    }
    if (net < 0) {
      var lossPoses = ['crying', 'frustrated', 'embarrassed'];
      return {
        tone: 'loss',
        pose: lossPoses[Math.min(Math.max(losses, 1), lossPoses.length) - 1] || 'frustrated',
        head: 'The market fought back.',
        sub: net + ' pts' + (freebies ? ' · ' + freebies + ' freebie used' : '')
      };
    }
    // net is zero: a saved freebie, a pure-void batch, or wins and losses that cancel.
    if (freebies) {
      return { tone: 'neutral', pose: 'embarrassed', head: 'Saved by your free loss.',
               sub: '0 pts — weekly freebie used' };
    }
    if (voids && !wins && !losses) {
      return { tone: 'neutral', pose: 'confused', head: 'No read this time.',
               sub: 'Prices held — no points moved' };
    }
    return { tone: 'neutral', pose: 'inspect', head: 'Called it even.', sub: '0 pts' };
  }

  // Collector Progression XP — credit newly-resolved WINNING calls once each.
  // Runs in the same one-shot batch as the win reaction, BEFORE
  // markResolvedSeen() advances the SEEN_KEY cursor, so each win is counted
  // exactly once (same idempotency the win banner relies on). Guarded window
  // hook keeps this lazy module self-contained + a no-op if pb-app lacks it.
  function _awardCallWinXp() {
    if (typeof window._pbAwardXp !== 'function') return;
    try {
      var wins = newlyResolved().filter(function (c) { return c.status === 'won'; }).length;
      if (wins > 0) window._pbAwardXp(15 * wins, 'callit_win');
    } catch (_) {}
  }

  // ── derived ─────────────────────────────────────────────────────
  function openIdSet() {
    var s = {};
    _open.forEach(function (c) { s[(c.api_card_id || '') + '|' + (c.variant || 'normal')] = true; });
    return s;
  }
  function rebuildQueue(movers) {
    var seen = openIdSet();
    _queue = movers.filter(function (m) { return !seen[m.id + '|' + (m.variant || 'normal')]; });
    if (_qi >= _queue.length) _qi = 0;
  }
  function current() { return _queue[_qi] || null; }

  // ── render ──────────────────────────────────────────────────────
  // Rivals is isolated from the solo queue, stats and card_calls.
  function renderRivals(host) {
    const root = host.appendChild(document.createElement('div')).attachShadow({mode:'open'});
    const uid = currentUser.id;
    const live = () => root.host.isConnected && currentUser?.id === uid;
    let timer, busy = false;
    const $ = id => root.getElementById(id);
    const dayAt = (day,n=0) => new Date(Date.parse(day+'T00:00:00Z')+n*86400000);
    const date = (day,n=0) => dayAt(day,n).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
    const quarter = day => day.slice(0,4)+'-Q'+Math.ceil(Number(day.slice(5,7))/3);
    const invite = () => window._pbRivalInvite || '';
    const code = value => {
      const match = value.trim().match(/^(?:https:\/\/(?:www\.)?pathbinder\.gg\/\?page=callIt#rival=)?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i);
      return match ? match[1] : null;
    };
    async function load(params={}) {
      if(busy || !live())return;
      busy=true;
      clearInterval(timer);
      const prev=$('message');
      if(prev)prev.textContent='Checking the round…';
      else root.textContent='Loading Rivals…';
      try {
        const {data,error}=await Promise.resolve(sb.rpc('pb_rivals',params)).catch(error=>({error}));
        if(!live())return;
        if(error || !data) {
          const msg=error?.message || '';
          const note=msg.includes('Invite unavailable')?'That invite is expired, already paired or yours. Check the link or play without it.':
            error?.code==='23505'?'Your call is already locked. Refresh to see it.':
            msg.includes('Round closed')?'The entry window closed. Refresh for today’s card.':
            'Could not confirm the round. Refresh before trying again.';
          if(prev)prev.textContent=note;
          else {
            root.textContent=note+' ';
            const retry=document.createElement('button');
            retry.textContent='Retry';retry.onclick=()=>load();root.append(retry);
          }
          return;
        }
        if(params.p_invite || data.round?.rival && data.round.day===data.today)window._pbRivalInvite='';
        draw(data);
      } finally {busy=false}
    }
    function draw({round:r,history,today}) {
      root.innerHTML=`<style>

*{box-sizing:border-box}
:host{--mint:#5bf4d3;--gold:#ffb272;--dim:#aec1d1;--line:#294150;color-scheme:dark}
 :host{display:block;color:#f0faff;font:14px/1.45 system-ui,sans-serif;text-align:left;overflow-wrap:anywhere}
main{max-width:440px;margin:auto}
header,.row,.line{display:flex;justify-content:space-between;align-items:center;gap:8px}
header,small,b,button,label{font:700 11px/1.45 ui-monospace,monospace;letter-spacing:1px;text-transform:uppercase;color:var(--mint)}
header{margin:0 3px 12px;font-size:13px}
b,.bear{color:var(--gold)}
small,label{color:var(--dim)}
section{overflow:hidden;border:1px solid #335362;border-radius:17px;background:#0b1520;box-shadow:0 20px 64px #0006}
.hero{position:relative;display:flex;align-items:center;justify-content:space-between;background:linear-gradient(0deg,#0b1520,transparent 76%),linear-gradient(90deg,#07121bf2,#08182642),url(/neo-tokyo.webp) center 53%/cover;padding:19px 18px 14px;min-height:173px}
h1,h2,p{margin:0}
h1{font-size:clamp(24px,7vw,31px);line-height:1.08;letter-spacing:-1.6px;margin:6px 0}
h2{font-size:21px;letter-spacing:-.5px}
img{image-rendering:pixelated;object-fit:contain}
.card{width:33%;max-width:118px;flex:none;transform:rotate(5deg);border-radius:7px;image-rendering:auto;box-shadow:0 5px 16px #0008}
.hero>div{min-width:0;max-width:63%}
#history{display:grid;gap:6px;margin:8px 0}
#message,#replay,#past,#season{margin-top:12px}
button{padding:7px 10px}
#copy{margin-bottom:14px}
#past button{font-size:11px}
.pick b{color:var(--mint)}.pick.down b{color:var(--gold)}
.price{display:block;font-size:27px;letter-spacing:-1px;color:var(--mint);margin-top:6px}
.pad{padding:14px 16px}
.line{justify-content:flex-start;background:#112332;border-block:1px solid var(--line);padding:10px 14px;font-size:13px}
.line img{width:51px;height:56px}
p{color:#c7d9e7;overflow-wrap:anywhere}
button,input{border-radius:9px;border:1px solid #334a5c;background:#101f2f;min-height:44px;cursor:pointer;letter-spacing:.4px}
button:hover,button[aria-pressed=true]{border-color:currentColor;background:#153936}
button.bear[aria-pressed=true]{background:#402b21}
button:disabled{opacity:.48;cursor:default}
.choice{display:flex;gap:8px;margin:8px 0 14px}
.choice button{flex:1;min-width:0;padding:8px 2px;font-size:12px}
.choice button span{display:block;font:12px system-ui;text-transform:none;color:#c2d5e3;margin-top:2px}
#sides button{font-size:16px}
input{display:block;width:100%;padding:10px;cursor:text;font:16px system-ui;margin:6px 0 12px}
.primary{display:block;width:100%;background:var(--mint);color:#042024;border:none;font-size:13px;margin-top:12px;min-height:48px}
.primary:hover{background:#86ffe6}
footer{font-size:11px;margin:5px 2px}
footer button{background:none;border:0;color:var(--dim)}
.rules{font-size:12px;color:var(--dim);margin:6px 0}
summary{cursor:pointer;color:var(--gold);padding:6px 0}
.pick{border-left:3px solid var(--mint);padding:10px 12px;background:#112230;margin:10px 0}
.pick.down{border-color:var(--gold)}
.pick p{margin-top:5px}
.track{height:8px;background:var(--gold);margin:8px 0 13px;border-radius:3px}
.track div{height:100%;background:var(--mint)}
svg{width:100%;background:repeating-linear-gradient(0deg,transparent 0 29px,#213346 29px 30px),#0c1c29;border-radius:8px;margin:10px 0}
#scrub{accent-color:var(--mint);padding:0;margin:0}
#result{margin:9px 0}
#save{width:100%;margin-top:10px}
[hidden]{display:none!important}
@media(max-width:355px){.pad,.hero{padding-inline:12px}.choice button{font-size:10px}.hero{min-height:150px}small,b,label{font-size:10px}}
dialog{width:min(94%,390px);padding:12px;border:1px solid var(--line);border-radius:12px;background:#0b1520}
dialog::backdrop{background:#030811de}
dialog img{width:100%;max-height:70vh;image-rendering:auto}
a{color:var(--mint);font-weight:700}


      </style>
      <main>
      <header>◈ Rivals <button id="refresh">Refresh ↻</button></header>
      <section id="round"></section>
      <p id="message" role="status"></p>
      <section class="pad" id="past"><div class="row"><b>Your rounds</b><button id="today">Today</button></div>
      <div id="history"></div><button id="more" hidden>Show more</button></section>
      <section id="season" class="pad">
        <b id="seasonLabel"></b><h2 id="accuracy"></h2><p id="best"></p>
        <button id="save">Preview recap PNG →</button>
        <dialog><img id="print" alt="PathBinder season recap"><div class="row"><a download="PathBinder-Call-It.png" id="png">Download PNG ↓</a><button id="close">Close</button></div></dialog>
      </section></main>`;
      $('refresh').onclick=()=>load(r && r.day!==today?{p_day:r.day}:{});
      $('today').onclick=async()=>{await load();if(live())$('round').scrollIntoView({block:'start'})};
      $('today').hidden=!r || r.day===today;
      let limit=0;
      function more(){
        for(const h of history.slice(limit,limit+7)){
          const btn=document.createElement('button');
          btn.textContent=date(h.day)+' · '+h.card_name+' · '+h.status+(h.points?' '+(h.points>0?'+':'')+h.points:'');
          btn.onclick=async()=>{await load({p_day:h.day});if(live())$('round').scrollIntoView({block:'start'})};
          $('history').append(btn);
        }
        limit+=7;
        $('more').hidden=limit>=history.length;
      }
      more();
      $('more').onclick=more;
      $('past').hidden=!history.length;
      recap(history,quarter(r?.day||today));
      if(!r){
        $('round').innerHTML='<div class="pad">No verified price for today’s matchup yet. Check back after the next catalog update.</div>';
        return;
      }
      const row=history.find(h=>h.day===r.day);
      $('round').innerHTML=`
      <div class="hero"><div><b>Seven days · ${date(r.day)}</b>
        <h1>${esc(r.card_name)}</h1><p>${esc(r.set_name)} · #${esc(r.card_number)}<br>${esc(r.catalog_id)} · Catalog base</p>
        <strong class="price">${money(r.entry)}</strong></div>
        <img class="card" alt="" id="art"></div>
      <div class="line"><img id="sprite" alt="" src="/sprites/duffalo-point.webp"><div><b id="who">Duffalo</b><p id="quip">Pick first to see the crowd. Pair with a friend to compare calls.</p></div></div>
      <div class="pad">
        <div class="rules">TCGplayer · ${date(r.day)} to ${date(r.day,7)} at 00:00 UTC<br>
        ${r.day===today?'Lock and pair by '+date(r.day,1)+' at 00:00 UTC.':''} Flat or missing closes void the round.
        <details><summary>Scoring &amp; privacy</summary>Daily rounds use the previous UTC day’s closing catalog snapshot. Win or lose your selected points. Your first Rivals loss each UTC week costs zero. Rivals scores are separate from solo play. Your reason and public username are shared only with your paired rival. Pairing is final.</details></div>
        <div id="body"></div>
      </div>`;
      $('art').onerror=()=>{$('art').src=SPRITES+'moth-inspect.webp';$('art').onerror=null};
      $('art').src=/^https:\/\//i.test(r.image_url)?r.image_url:SPRITES+'moth-inspect.webp';
      if(!r.mine)play(r);
      else reveal(r,row);
    }

    function play(r){
      $('body').innerHTML=`
<label>Pick a direction</label>
<div class="choice" id="sides"><button aria-pressed="false">↗ Bull<span>Above ${money(r.entry)}</span></button><button class="bear" aria-pressed="false">↘ Bear<span>Below ${money(r.entry)}</span></button></div>
<label>Conviction</label>
<div class="choice" id="stakes"><button aria-pressed="true">Hunch<span>120 pts</span></button><button aria-pressed="false">Confident<span>240 pts</span></button><button aria-pressed="false">All-in<span>360 pts</span></button></div>
<label for="reason">Your reason · optional</label><input maxlength="90" placeholder="What’s your read?" id="reason" autocomplete="off">

        <div id="incoming" hidden><p>Locking pairs you with the link’s creator and shares your username and reason. Pairing is final.</p>
          <button id="ignore">Play without invite</button></div>
        <button class="primary" id="lock" disabled>Pick a side</button>`;
      $('incoming').hidden=!invite();
      $('ignore').onclick=()=>{
        window._pbRivalInvite='';
        $('incoming').hidden=true;
        if(side)$('lock').textContent='Lock '+side+' · '+120*conviction+' pts';
      };
      let side=null,conviction=1;
      function choices(id,select){
        const buttons=[...$(id).children];
        buttons.forEach((btn,i)=>btn.onclick=()=>{
          buttons.forEach(b=>b.setAttribute('aria-pressed',b===btn));
          select(i);
          $('lock').disabled=!side;
          if(side)$('lock').textContent=(invite()?'Lock & pair':'Lock '+side)+' · '+120*conviction+' pts';
        });
      }
      choices('sides',i=>side=i?'bear':'bull');
      choices('stakes',i=>conviction=i+1);
      $('lock').onclick=()=>load({p_day:r.day,p_side:side,p_conviction:conviction,p_reason:$('reason').value.trim(),p_invite:invite()||null});
    }

    function reveal(r,row){
      const paired=!!r.rival;
      const hero=(name,pick)=>`<div class="pick ${pick.side==='bear'?'down':''}">
        <div class="row"><strong>${esc(name)}</strong><b>${esc(pick.side)} · ${120*pick.conviction} pts</b></div>
        <p>${esc(pick.reason||'No reason added.')}</p></div>`;
      const split=Math.round(100*r.crowd.bull/r.crowd.total);
      $('who').textContent='Moth';
      $('sprite').src=SPRITES+'moth-suspicious.webp';
      $('quip').textContent=paired?(r.mine.side===r.rival.side?'Same call. Compare your reasons.':'Split decision. You picked opposite sides.'):
        r.mine.invite?'Your pick is locked. Share your link privately or join a friend.':'Your pick is locked.';
      $('body').innerHTML=hero('You',r.mine)+(paired?hero(r.rival.name,r.rival):'')+`
        <div class="row"><small>${split}% Bull</small><small>${r.crowd.total} locked</small><b>${100-split}% Bear</b></div>
        <div class="track"><div style="width:${split}%"></div></div>
        <div id="pair"></div><div id="replay"></div>`;
      if(!paired && r.mine.invite){
        $('pair').innerHTML=`<p>First collector to accept sees your pick and reason. Refresh to see their call.</p>
          <button class="primary" id="copy">Copy challenge link</button>
          <label for="link">Or join a rival</label><input id="link" placeholder="Paste their link or code" autocomplete="off">
          <button id="join">Pair &amp; reveal</button>`;
        const url='https://pathbinder.gg/?page=callIt#rival='+r.mine.invite;
        $('copy').onclick=async()=>{
          try{await navigator.clipboard.writeText(url);$('copy').textContent='Link copied ✓'}
          catch(_){window.prompt('Copy your private challenge link',url)}
        };
        $('link').value=invite();
        $('join').onclick=()=>{
          const token=code($('link').value);
          if(!token){$('message').textContent='Paste a PathBinder challenge link or code.';return}
          load({p_day:r.day,p_invite:token});
        };
      }
      if(!r.closed){
        $('replay').textContent='Replay opens '+date(r.day,7)+' at 00:00 UTC.';
        return;
      }
      replay(r,row);
    }
    function replay(r,row){
      const prices=r.prices;
      const deltas=prices.map(v=>v==null?null:v-r.entry);
      const scale=59/Math.max(.01,...deltas.map(Math.abs));
      const flip=deltas.findIndex((d,i)=>d!=null && d!==0 && deltas.slice(1,i).some(x=>x*d<0));
      const verdict=row.status==='void'?'Void · Flat or missing close':row.status==='won'?'Won · +'+row.points+' pts':
        row.points===0?'Lost · Weekly free loss':'Lost · '+row.points+' pts';
      $('replay').innerHTML=`
        <div class="row"><h2 id="price"></h2><b id="day"></b></div>
        <svg viewBox="0 0 320 150" role="img" aria-label="Daily prices against entry">
          <path d="M12 75H308" stroke="#a1b4c5" stroke-dasharray="4 5"/>
          <g id="plot"></g></svg>
        <div class="row"><small>${date(r.day)}</small><small>Entry ${money(r.entry)}</small><small>${date(r.day,7)}</small></div>
        <input id="scrub" aria-label="Replay day" type="range" min="0" max="7" value="7">
        <p id="result"></p><button id="again" class="primary">Replay the week</button>`;
      function frame(i){
        $('scrub').value=i;
        $('price').textContent=prices[i]==null?'No snapshot':money(prices[i]);
        $('day').textContent=i?'Day '+i+' / 7':'Entry';
        const path=[],dots=[];
        deltas.slice(0,i+1).forEach((d,j)=>{
          if(d==null)return;
          const x=12+296*j/7,y=75-d*scale;
          path.push((deltas[j-1]==null?'M':'L')+x+' '+y);
          dots.push(`<circle cx="${x}" cy="${y}" r="${i===j?5:2.5}" fill="#ffb478"/>`);
        });
        $('plot').innerHTML='<path fill="none" stroke="#58efd0" stroke-width="3" d="'+path.join(' ')+'"/>'+dots.join('');
        $('result').textContent=i===7?verdict:prices[i]==null?'No price recorded.':deltas[i]===0?'At entry':deltas[i]>0?'Above entry · Bull leads':'Below entry · Bear leads';
        $('quip').textContent=flip>0 && i>=flip?'The lead switched by day '+flip+'.':'Watch the dashed line. That’s the entry price.';
        $('again').textContent=i===7?'Replay the week':'Skip to close';
      }
      frame(7);
      $('scrub').oninput=e=>{clearInterval(timer);frame(+e.target.value)};
      $('again').onclick=()=>{
        clearInterval(timer);
        if($('scrub').value!=='7')return frame(7);
        let i=0;
        frame(i);
        if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
        timer=setInterval(()=>{
          if(!live())return clearInterval(timer);
          frame(++i);
          if(i===7)clearInterval(timer);
        },570);
      };
    }

    function recap(history,seasonId){
      const calls=history.filter(h=>quarter(h.day)===seasonId && ['won','lost'].includes(h.status));
      if(!calls.length){$('season').hidden=true;return}
      const wins=calls.filter(h=>h.status==='won');
      const best=wins.filter(h=>h.share<50).sort((a,b)=>a.share-b.share)[0];
      $('seasonLabel').textContent='Rivals · '+seasonId+' · '+calls.reduce((n,h)=>n+h.points,0)+' pts';
      $('accuracy').textContent=Math.round(100*wins.length/calls.length)+'% accuracy · '+calls.length+' resolved';
      $('best').textContent=best?'Best contrarian win · '+best.card_name+' · '+best.share+'% '+best.side:wins.length+' wins';
      $('close').onclick=()=>$('close').closest('dialog').close();
      $('save').onclick=async()=>{
        try {
          const canvas=document.createElement('canvas'),c=canvas.getContext('2d');
          canvas.width=1080;canvas.height=1350;
          const city=new Image(),moth=new Image();
          city.src='/neo-tokyo.webp';moth.src=SPRITES+'moth-rare-pull.webp';
          await Promise.all([city.decode(),moth.decode()]);
          if(!live())return;
          c.drawImage(city,0,0,1080,1350);
          const shade=c.createLinearGradient(0,0,0,1350);
          shade.addColorStop(0,'#06121aaa');shade.addColorStop(.55,'#07131eaa');shade.addColorStop(1,'#03101b');
          c.fillStyle=shade;c.fillRect(0,0,1080,1350);
          c.strokeStyle='#55efd1';c.lineWidth=4;c.strokeRect(46,46,988,1258);
          function line(s,y,size,color='#effaff'){c.fillStyle=color;c.font='bold '+size+'px system-ui';c.fillText(s,95,y,890)}
          line('PATHBINDER   /   CALL IT',150,48,'#55efd1');
          line('Season recap',290,104);
          c.imageSmoothingEnabled=false;c.drawImage(moth,275,320,530,530);
          line($('accuracy').textContent,955,65);
          line($('best').textContent,1045,40,'#ffb272');
          line('pathbinder.gg   ·   '+$('seasonLabel').textContent,1230,37,'#55efd1');
          $('print').src=$('png').href=canvas.toDataURL('image/png');
          $('close').closest('dialog').showModal();
        } catch(_){$('message').textContent='Could not prepare the recap. Try again.'}
      };
    }
    load();
  }

  function render() {
    var mount = el('callItPage');
    if (!mount) return;
    mount.innerHTML =
      '<div class="pbci-wrap">' +
        '<header class="pbci-head"' + (_view === 'rivals' ? ' hidden' : '') + '>' +
          '<div class="pbci-eyebrow">◈ CALL IT</div>' +
          '<h1 class="pbci-title">Predict the Market</h1>' +
          '<p class="pbci-sub">Bull or bear? Lock a 7-day call on a card that is moving. ' +
            'Points, not payouts — bragging rights only.</p>' +
          '<span class="pbci-season">SEASON ' + esc(season()) + '</span>' +
        '</header>' +
        '<div class="pbci-tabs">' +
          '<button type="button" class="pbci-tab' + (_view === 'play' ? ' sel' : '') +
            '" onclick="PBCallIt._tab(\'play\')">PLAY</button>' +
          '<button type="button" class="pbci-tab' + (_view === 'rivals' ? ' sel' : '') +
            '" onclick="PBCallIt._tab(\'rivals\')">RIVALS</button>' +
          '<button type="button" class="pbci-tab' + (_view === 'board' ? ' sel' : '') +
            '" onclick="PBCallIt._tab(\'board\')">LEADERBOARD</button>' +
        '</div>' +
        '<div id="pbciView"></div>' +
      '</div>';
    renderView();
  }

  function renderView() {
    var host = el('pbciView');
    if (!host) return;
    if (_view === 'rivals') return renderRivals(host);
    if (_view === 'board') {
      host.innerHTML = '<section class="pbci-lb" id="pbciBoard"></section>';
      renderBoard();
      return;
    }
    var rr = _resultBanner;
    _resultBanner = null;   // one-shot: show on the first PLAY render after open()
    host.innerHTML =
      (rr
        ? '<div class="pbci-result ' + rr.tone + '" id="pbciResult">' +
            spriteImg(rr.pose, 'pbci-result-m') +
            '<div class="pbci-result-tx"><b>' + esc(rr.head) + '</b>' +
              '<span>' + esc(rr.sub) + '</span></div>' +
            '<button type="button" class="pbci-result-x" onclick="PBCallIt._seenResult()" ' +
              'aria-label="Dismiss">&times;</button>' +
          '</div>'
        : '') +
      '<div id="pbciStatsStrip"></div>' +
      '<section class="pbci-stage" id="pbciStage"></section>' +
      '<section class="pbci-open">' +
        '<h2>Your calls <span class="c" id="pbciOpenCount"></span></h2>' +
        '<div class="pbci-calls" id="pbciCalls"></div>' +
      '</section>';
    renderStatsStrip();
    renderStage();
    renderOpen();
  }

  // Your season rollup (shown on PLAY once you have a resolved call).
  function renderStatsStrip() {
    var host = el('pbciStatsStrip');
    if (!host) return;
    var m = _my;
    if (!m || (!m.wins && !m.losses)) { host.innerHTML = ''; return; }
    var pts = m.points || 0;
    var ptsCls = pts > 0 ? ' pos' : (pts < 0 ? ' neg' : '');
    host.innerHTML =
      '<div class="pbci-strip">' +
        '<div class="pbci-stat"><b>#' + (m.rank || '—') + '</b><small>Season rank</small></div>' +
        '<div class="pbci-stat' + ptsCls + '"><b>' + (pts > 0 ? '+' : '') + pts + '</b><small>Points</small></div>' +
        '<div class="pbci-stat"><b>' + (m.wins || 0) + '–' + (m.losses || 0) + '</b><small>Record</small></div>' +
        '<div class="pbci-stat"><b>' + (m.win_pct != null ? m.win_pct + '%' : '—') + '</b><small>Win rate</small></div>' +
      '</div>';
  }

  // Season-scoped leaderboard (current season).
  function renderBoard() {
    var host = el('pbciBoard');
    if (!host) return;
    if (_boardLoading) { host.innerHTML = '<div class="pbci-skeleton" style="height:220px"></div>'; return; }
    if (!_board.length) {
      host.innerHTML =
        '<div class="pbci-empty">' +
          '<img src="' + SPRITES + 'moth-sleep.webp" alt="" onerror="this.style.display=\'none\'">' +
          '<div>No ranked callers yet this season. Lock some calls — once they resolve after 7 days, ' +
          'the board fills in.</div>' +
        '</div>';
      return;
    }
    var myId = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null;
    host.innerHTML = _board.map(function (r) {
      var me = myId && r.user_id === myId;
      var top = (r.rank || 99) <= 3;
      var name = r.display_name || r.username || 'Caller';
      var pts = r.points || 0;
      return '<div class="pbci-lbrow' + (me ? ' me' : '') + (top ? ' top' : '') + '">' +
        '<div class="pbci-lbrank">' + r.rank + '</div>' +
        (r.avatar_url
          ? '<img class="pbci-lbav" src="' + esc(r.avatar_url) + '" alt="" onerror="this.style.visibility=\'hidden\'">'
          : '<div class="pbci-lbav"></div>') +
        '<div class="pbci-lbname">' + esc(name) +
          '<small>' + (me ? 'you · ' : '') + (r.wins || 0) + 'W · ' + (r.losses || 0) + 'L</small>' +
        '</div>' +
        '<div class="pbci-lbpts">' + (pts > 0 ? '+' : '') + pts +
          '<small>' + (r.win_pct != null ? r.win_pct + '% win' : '') + '</small></div>' +
      '</div>';
    }).join('');
  }

  function renderStage() {
    var stage = el('pbciStage');
    if (!stage) return;

    if (_loading) { stage.innerHTML = '<div class="pbci-skeleton"></div>'; return; }

    var card = current();
    if (!card) {
      stage.innerHTML = _loadError
        ? '<div class="pbci-empty">' +
            spriteImg('inspect', 'pbci-m2') +
            '<div>Could not load the market right now. Check your connection and try again.</div>' +
            '<button type="button" class="pbci-lock" style="max-width:200px;margin:14px auto 0" ' +
              'onclick="if(window.PBCallIt)window.PBCallIt.open()">RETRY</button>' +
          '</div>'
        : '<div class="pbci-empty">' +
          spriteImg('point', 'pbci-m2') +
          '<div>No cards to call right now — the market is quiet. ' +
          'Check back as prices move, or revisit your open calls below.</div>' +
        '</div>';
      // strip the list-only class the empty sprite reused
      var m2 = stage.querySelector('.pbci-m2');
      if (m2) { m2.className = ''; m2.style.cssText = 'width:84px;height:84px;object-fit:contain;opacity:.9;margin-bottom:6px'; }
      return;
    }

    var up = card.direction === 'up';
    var react = reactionFor(_side, _conv);
    var line = react.line;
    var stake = STAKES.find(function (s) { return s.conv === _conv; }) || STAKES[0];

    stage.innerHTML =
      '<div class="pbci-grid">' +
        '<div class="pbci-card">' +
          '<div class="pbci-thumb">' +
            (card.image_url
              ? '<img src="' + esc(card.image_url) + '" alt="' + esc(card.name) + '" ' +
                'onload="if(window._userPhotoAspectFit)_userPhotoAspectFit(this)">'
              : '') +
            '<span class="pbci-deltapill ' + (up ? 'up' : 'down') + '">' + pct(card.deltaPct) + ' 7d</span>' +
          '</div>' +
          '<div class="pbci-cardmeta">' +
            '<div class="pbci-cname">' + esc(card.name || 'Card') + '</div>' +
            '<div class="pbci-cset">' + esc(card.set_name || '') + '</div>' +
            '<div class="pbci-cprice">' + money(card.current) + '<small>CURRENT PRICE</small></div>' +
          '</div>' +
        '</div>' +
        '<div class="pbci-callbox">' +
          '<div class="pbci-prompt">' + esc(line) + '</div>' +
          '<div class="pbci-sides">' +
            '<button type="button" class="pbci-side bull' + (_side === 'bull' ? ' sel' : '') +
              '" onclick="PBCallIt._side(\'bull\')">' + ARROW_UP +
              '<b>BULLISH</b><small>price rises</small></button>' +
            '<button type="button" class="pbci-side bear' + (_side === 'bear' ? ' sel' : '') +
              '" onclick="PBCallIt._side(\'bear\')">' + ARROW_DOWN +
              '<b>BEARISH</b><small>price falls</small></button>' +
          '</div>' +
          '<div class="pbci-convlabel">Conviction</div>' +
          '<div class="pbci-convs">' +
            STAKES.map(function (s) {
              return '<button type="button" class="pbci-conv' + (_conv === s.conv ? ' sel' : '') +
                '" onclick="PBCallIt._conv(' + s.conv + ')"><b>' + esc(s.label) +
                '</b><small>' + s.pts + ' pts</small></button>';
            }).join('') +
          '</div>' +
          '<button type="button" class="pbci-lock" id="pbciLock"' + (_side ? '' : ' disabled') +
            ' onclick="PBCallIt._lock()">' +
            (_submitting ? 'LOCKING…' : 'LOCK CALL · ' + stake.pts + ' PTS') + '</button>' +
          '<div class="pbci-fine">' + (_side
            ? 'Entry locks at ' + money(card.current) + ' · resolves in 7 days'
            : 'Pick a side to lock your call') + '</div>' +
          '<button type="button" class="pbci-skip" onclick="PBCallIt._skip()">Skip this card ›</button>' +
        '</div>' +
      '</div>' +
      spriteImg(react.pose, 'pbci-mascot' + (_side ? ' pbci-pop' : ''));
  }

  function renderOpen() {
    var wrap = el('pbciCalls');
    var cnt = el('pbciOpenCount');
    if (!wrap) return;
    if (cnt) cnt.textContent = _open.length ? '(' + _open.length + ')' : '';

    var html = '';

    if (_open.length) {
      html += _open.map(function (c) {
        var d = daysLeft(c.resolve_at);
        var bull = c.side === 'bull';
        return '<div class="pbci-call">' +
          '<img src="" alt="" data-cid="' + esc(c.api_card_id) + '" onerror="this.style.visibility=\'hidden\'">' +
          '<div class="cc">' +
            '<div class="cn">' + esc(c.card_name || c.api_card_id) + '</div>' +
            '<div class="cm">' +
              '<span class="pbci-sidebadge ' + (bull ? 'bull' : 'bear') + '">' +
                (bull ? 'BULL' : 'BEAR') + '</span> ' +
              'entry ' + money(c.entry_price) + ' · ' + (c.points_stake || 0) + ' pts' +
            '</div>' +
          '</div>' +
          '<div class="cr">' +
            '<div class="d">' + (d === 0 ? 'Resolving' : d + 'd') + '</div>' +
            '<div class="s pbci-locked">✓ LOCKED</div>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    if (_recent.length) {
      html += '<div class="pbci-reshead">Recent results</div>';
      html += _recent.map(function (c) {
        var bull = c.side === 'bull';
        var r = c.status;   // 'won' | 'lost' | 'void'
        var pa = c.points_awarded || 0;
        return '<div class="pbci-call">' +
          '<img src="" alt="" data-cid="' + esc(c.api_card_id) + '" onerror="this.style.visibility=\'hidden\'">' +
          '<div class="cc">' +
            '<div class="cn">' + esc(c.card_name || c.api_card_id) + '</div>' +
            '<div class="cm">' +
              '<span class="pbci-sidebadge ' + (bull ? 'bull' : 'bear') + '">' +
                (bull ? 'BULL' : 'BEAR') + '</span> ' +
              money(c.entry_price) + ' &rarr; ' + money(c.resolved_price) +
            '</div>' +
          '</div>' +
          '<div class="cr">' +
            '<div class="pbci-res ' + r + '">' +
              (r === 'won' ? 'WON' : r === 'lost' ? 'LOST' : 'VOID') + '</div>' +
            '<div class="s' + (r === 'lost' && pa === 0 ? ' pbci-free' : '') + '">' +
              (r === 'lost' && pa === 0 ? 'FREE' : (pa > 0 ? '+' + pa : pa) + ' pts') + '</div>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    if (!html) {
      wrap.innerHTML =
        '<div class="pbci-empty">' +
          '<img src="' + SPRITES + 'moth-point.webp" alt="" onerror="this.style.display=\'none\'">' +
          '<div>No calls yet — make your first prediction above.</div>' +
        '</div>';
      return;
    }
    wrap.innerHTML = html;

    // Fill thumbnails from the featured pool when we have the image handy
    // (avoids an extra catalog round-trip for Phase 1). Cards not in the
    // pool just keep the neutral placeholder.
    var imgByCardId = {};
    _queue.forEach(function (m) { if (m.image_url) imgByCardId[m.id] = m.image_url; });
    Array.prototype.forEach.call(wrap.querySelectorAll('img[data-cid]'), function (img) {
      var u = imgByCardId[img.getAttribute('data-cid')];
      if (u) { img.src = u; } else { img.style.visibility = 'hidden'; }
    });
  }

  // ── actions (exposed) ───────────────────────────────────────────
  function pickSide(s) {
    _side = (_side === s ? null : s);
    if (typeof _pbHaptic === 'function') _pbHaptic('light');
    renderStage();
  }
  function pickConv(c) {
    _conv = c;
    if (typeof _pbHaptic === 'function') _pbHaptic('light');
    renderStage();
  }
  function skip() {
    if (!_queue.length) return;
    _qi = (_qi + 1) % _queue.length;
    _side = null;
    renderStage();
  }
  function seenResult() {
    var b = el('pbciResult');
    if (b && b.parentNode) b.parentNode.removeChild(b);
  }

  function tab(v) {
    _view = ['board','rivals'].includes(v) ? v : 'play';
    if (typeof _pbHaptic === 'function') _pbHaptic('light');
    render();
    // Lazy-load the board the first time it is opened.
    if (_view === 'board' && !_board.length && !_boardLoading) {
      _boardLoading = true;
      renderBoard();
      loadLeaderboard(season()).then(function (rows) {
        _board = rows || [];
        _boardLoading = false;
        if (_view === 'board') renderBoard();
      });
    }
  }

  async function lock() {
    var card = current();
    if (!card || !_side || _submitting) return;
    _submitting = true;
    renderStage();
    try {
      var res = await placeCall(card, _side, _conv);
      if (res && res.error) {
        var msg = (res.error.message || 'Could not place that call.')
          .replace(/^.*?:\s*/, '');   // strip "… function place_card_call… : " prefix noise
        if (typeof showToast === 'function') showToast(msg, 'error');
        _submitting = false;
        renderStage();
        return;
      }
      var row = res && res.data ? (Array.isArray(res.data) ? res.data[0] : res.data) : null;
      if (typeof _pbHaptic === 'function') _pbHaptic('success');
      if (typeof showToast === 'function') {
        showToast((_side === 'bull' ? 'Bullish' : 'Bearish') + ' call locked · ' +
          (row ? row.points_stake : STAKES[_conv - 1].pts) + ' pts staked', 'success');
      }
      // Prepend to open calls (so it shows immediately), advance queue.
      if (row) { _open.unshift(row); }
      _queue.splice(_qi, 1);
      if (_qi >= _queue.length) _qi = 0;
      _side = null;
      _submitting = false;
      // brief celebrate flash on the mascot
      render();
      flashMascot();
    } catch (e) {
      _submitting = false;
      if (typeof showToast === 'function') showToast('Could not place that call.', 'error');
      renderStage();
    }
  }

  function flashMascot() {
    var m = document.querySelector('.pbci-mascot');
    if (!m) return;
    m.src = SPRITES + 'moth-celebrate.webp';
    m.classList.add('pbci-pop');
    setTimeout(function () {
      var mm = document.querySelector('.pbci-mascot');
      if (mm) { mm.src = SPRITES + 'moth-inspect.webp'; mm.classList.remove('pbci-pop'); }
    }, 2200);
  }

  // ── entry point ─────────────────────────────────────────────────
  async function open() {
    injectStyles();
    var mount = el('callItPage');
    if (!mount) return;

    if (typeof currentUser === 'undefined' || !currentUser) {
      mount.innerHTML =
        '<div class="pbci-wrap"><div class="pbci-empty" style="margin-top:40px">' +
          '<img src="' + SPRITES + 'moth-inspect.webp" alt="" onerror="this.style.display=\'none\'" ' +
            'style="width:96px;height:96px;object-fit:contain;margin-bottom:8px">' +
          '<div style="font-size:15px;color:var(--text);margin-bottom:4px">Call It</div>' +
          (window._pbRivalInvite ? '<div>Sign in, then open Call It to accept your challenge.</div>' : '<div>Sign in to predict the market and track your calls.</div>') +
          '<button type="button" class="pbci-lock" style="max-width:220px;margin:16px auto 0" ' +
            'onclick="if(window.openModal)openModal(\'loginModal\')">SIGN IN</button>' +
        '</div></div>';
      injectStyles();
      return;
    }

    if (window._pbRivalInvite) _view='rivals';
    // Always re-render the shell; refresh data each open so prices/calls are live.
    _loading = true;
    _loadError = false;
    _side = null;
    render();

    var results = await Promise.all([
      loadMovers(), loadOpenCalls(), loadRecentResolved(), loadMyStats(season())
    ]);
    var movers = results[0] || [];
    _open = results[1] || [];
    _recent = results[2] || [];
    _my = results[3] || null;
    _resultBanner = buildResultReaction();   // one-shot win/loss reaction
    _awardCallWinXp();                        // Collector XP — before the cursor advances
    markResolvedSeen();                       // mark this batch seen (once per batch)
    rebuildQueue(movers);
    _loading = false;
    _booted = true;
    if (_view !== 'rivals') render();
  }

  window.PBCallIt = {
    open: open,
    _side: pickSide,
    _conv: pickConv,
    _skip: skip,
    _lock: lock,
    _tab: tab,
    _seenResult: seenResult
  };
})();
