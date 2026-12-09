// =========================================================
// PathBinder — The Last Five (shareable missing-card hunts) · MVP
// Lazy-loaded module (the pb-callit.js / pb-mastery.js pattern).
//
// Two surfaces:
//   • OWNER create flow — PBHunt.start(ctx) takes the set's missing printings,
//     calls create_hunt(), and shows a shareable link.
//   • VISITOR public page — PBHunt.openPublic(token) reads get_public_hunt()
//     (anon-safe, token-gated) and lets a friend reply "I have this" /
//     "I spotted one" via submit_hunt_offer().
//
// The owner "offers inbox" + confirm-fills-the-slot is the next increment.
// Schema + RLS + RPCs: SQL Migrations/migration_hunts.sql.
//
// Reaches pb-app.js globals: sb, currentUser, showToast, openModal.
// =========================================================

(function () {
  'use strict';
  if (window.PBHunt) return;

  // ── tiny helpers ────────────────────────────────────────────────
  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function huntUrl(token) {
    return window.location.origin + window.location.pathname + '?hunt=' + encodeURIComponent(token);
  }
  function signedIn() { return typeof currentUser !== 'undefined' && !!currentUser; }

  // Current public token (so rendered onclick handlers stay short).
  var _token = null;
  // Hunt id currently open in the owner manage view (for _resolve / _revoke / _manage).
  var _manageHuntId = null;
  // Options for the open manage view (e.g. { fromList:true } to show a back link).
  var _manageOpts = {};
  // Wants of the open manage view, keyed by id — lets a filled slot's
  // "Add to binder" button hand the exact card to the add-to-collection flow.
  var _manageWants = {};

  // ── styles ──────────────────────────────────────────────────────
  function injectStyles() {
    if (el('pb-hunt-styles')) return;
    var css = [
      '.pbh-ov{position:fixed;inset:0;z-index:9000;background:rgba(4,8,10,.86);' +
        'backdrop-filter:blur(4px);overflow-y:auto;display:flex;align-items:flex-start;' +
        'justify-content:center;padding:28px 14px 60px}',
      '.pbh-card{width:100%;max-width:560px;background:var(--surface);border:1px solid var(--surface2);' +
        "border-radius:18px;padding:22px;font-family:'Space Mono','Share Tech Mono',monospace;color:var(--text);" +
        'box-shadow:0 20px 60px rgba(0,0,0,.5);position:relative}',
      '.pbh-x{position:absolute;top:12px;right:14px;background:none;border:none;color:var(--muted);' +
        'font-size:22px;line-height:1;cursor:pointer;padding:2px 6px}',
      '.pbh-eyebrow{color:var(--copper);letter-spacing:.22em;font-size:11px;font-weight:700}',
      ".pbh-title{font-family:'Orbitron',monospace;font-weight:800;font-size:clamp(19px,4.6vw,26px);" +
        'margin:6px 0 4px;color:var(--text);line-height:1.15}',
      '.pbh-sub{color:var(--muted);font-size:13px;line-height:1.5;margin:0 0 16px}',
      '.pbh-sub strong{color:var(--text)}',

      // share link row
      '.pbh-linkrow{display:flex;gap:8px;margin:4px 0 18px}',
      '.pbh-link{flex:1;min-width:0;background:var(--surface2);border:1px solid var(--surface2);' +
        'border-radius:10px;padding:11px 12px;color:var(--text);font-size:12px;font-family:inherit;' +
        'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pbh-copy{flex:0 0 auto;border:none;border-radius:10px;padding:11px 16px;cursor:pointer;' +
        "font-family:'Orbitron',monospace;font-weight:800;font-size:12px;letter-spacing:.06em;" +
        'background:var(--accent);color:#04120e}',
      '.pbh-copy.done{background:var(--green,#1ac7a0)}',

      // want list
      '.pbh-wants{display:flex;flex-direction:column;gap:8px;margin-top:6px}',
      '.pbh-want{display:flex;align-items:center;gap:12px;padding:9px 10px;border-radius:12px;' +
        'border:1px solid var(--surface2);background:var(--surface2)}',
      '.pbh-want.filled{opacity:.55}',
      '.pbh-want img{width:40px;height:56px;object-fit:cover;border-radius:6px;background:var(--surface);flex:0 0 auto}',
      '.pbh-want .wi{flex:1;min-width:0}',
      '.pbh-want .wn{font-weight:700;font-size:13px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.pbh-want .wm{font-size:11px;color:var(--muted);margin-top:2px}',
      '.pbh-varbadge{display:inline-block;font-size:10px;font-weight:700;letter-spacing:.04em;' +
        'padding:1px 6px;border-radius:5px;background:rgba(200,127,74,.18);color:var(--copper);margin-left:4px}',
      '.pbh-acts{display:flex;flex-direction:column;gap:5px;flex:0 0 auto}',
      '.pbh-btn{border:1px solid var(--surface2);background:var(--surface);color:var(--text);' +
        'border-radius:8px;padding:6px 10px;font-size:11px;font-family:inherit;cursor:pointer;white-space:nowrap}',
      '.pbh-btn.have{border-color:var(--accent);color:var(--accent)}',
      '.pbh-btn:active{transform:scale(.97)}',
      '.pbh-btn[disabled]{opacity:.5;cursor:default}',
      '.pbh-offered{font-size:11px;color:var(--green,#1ac7a0);letter-spacing:.04em;white-space:nowrap}',
      '.pbh-done-tick{color:var(--green,#1ac7a0);font-size:14px}',

      // public page chrome
      '.pbh-owner{display:flex;align-items:center;gap:11px;margin-bottom:14px}',
      '.pbh-av{width:44px;height:44px;border-radius:50%;object-fit:cover;background:var(--surface2);' +
        'border:1px solid var(--surface2);flex:0 0 auto}',
      '.pbh-footer{margin-top:18px;padding-top:14px;border-top:1px solid var(--surface2);' +
        'text-align:center;color:var(--muted);font-size:12px}',
      '.pbh-footer a,.pbh-cta{color:var(--accent);cursor:pointer;text-decoration:none;font-weight:700}',
      '.pbh-load{padding:40px 10px;text-align:center;color:var(--muted);font-size:14px}',
      '.pbh-empty{text-align:center;padding:30px 14px;color:var(--muted);font-size:13px}',
      '.pbh-empty img{width:88px;height:88px;object-fit:contain;opacity:.9;margin-bottom:8px}',

      // owner manage view — slots + offers + confirm/decline/revoke
      '.pbh-slot{border:1px solid var(--surface2);background:var(--surface2);border-radius:12px;' +
        'padding:10px 12px;margin-bottom:8px}',
      '.pbh-slot.filled{opacity:.6}',
      '.pbh-slot-head{display:flex;align-items:center;gap:10px}',
      '.pbh-slot-head .wi{flex:1;min-width:0}',
      '.pbh-slot-head .wn{font-weight:700;font-size:13px;color:var(--text)}',
      '.pbh-slot-head .wm{font-size:11px;color:var(--muted);margin-top:2px}',
      '.pbh-offer{display:flex;align-items:center;gap:10px;margin-top:8px;padding:8px 10px;' +
        'border-radius:9px;background:var(--surface);border:1px solid var(--surface2)}',
      '.pbh-offer .oi{flex:1;min-width:0}',
      '.pbh-offer .on{font-size:12px;font-weight:700;color:var(--text)}',
      '.pbh-offer .on .ok{color:var(--accent);font-weight:700}',
      '.pbh-offer .om{font-size:11px;color:var(--muted);margin-top:2px;white-space:pre-wrap;word-break:break-word}',
      '.pbh-confirm{flex:0 0 auto;border:none;border-radius:8px;padding:6px 11px;cursor:pointer;' +
        "font-family:inherit;font-size:11px;font-weight:700;background:var(--accent);color:#04120e}",
      '.pbh-decline{flex:0 0 auto;border:1px solid var(--surface2);background:var(--surface);' +
        'color:var(--muted);border-radius:8px;padding:6px 10px;cursor:pointer;font-family:inherit;font-size:11px}',
      '.pbh-confirm:active,.pbh-decline:active{transform:scale(.97)}',
      '.pbh-nooffers{font-size:11px;color:var(--muted);margin-top:6px;font-style:italic}',
      '.pbh-slot-done{display:flex;align-items:center;gap:8px;flex:0 0 auto}',
      '.pbh-addbtn{flex:0 0 auto;border:1px solid var(--accent);background:none;color:var(--accent);' +
        'border-radius:8px;padding:5px 10px;cursor:pointer;font-family:inherit;font-size:11px;' +
        'font-weight:700;white-space:nowrap;letter-spacing:.02em}',
      '.pbh-addbtn:active{transform:scale(.97)}',
      '.pbh-revoke{flex:0 0 auto;background:none;border:1px solid var(--surface2);color:var(--muted);' +
        'border-radius:8px;padding:7px 12px;cursor:pointer;font-family:inherit;font-size:11px}',
      '.pbh-revoke.arm{border-color:var(--red);color:var(--red)}',
      '.pbh-back{background:none;border:none;color:var(--accent);cursor:pointer;font-family:inherit;' +
        'font-size:12px;font-weight:700;padding:0;margin-bottom:8px;letter-spacing:.02em}',

      // owner "My Hunts" list rows
      '.pbh-hrow{display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:12px;' +
        'border:1px solid var(--surface2);background:var(--surface2);margin-bottom:8px;cursor:pointer}',
      '.pbh-hrow:active{transform:scale(.995)}',
      '.pbh-hrow .hi{flex:1;min-width:0}',
      '.pbh-hrow .hn{font-weight:700;font-size:13px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.pbh-hrow .hm{font-size:11px;color:var(--muted);margin-top:3px}',
      '.pbh-pill{flex:0 0 auto;font-size:10px;font-weight:700;letter-spacing:.04em;padding:2px 8px;border-radius:999px;' +
        'background:var(--surface);color:var(--muted);border:1px solid var(--surface2)}',
      '.pbh-pill.active{color:var(--accent);border-color:var(--accent)}',
      '.pbh-pill.done{color:var(--green,#1ac7a0);border-color:var(--green,#1ac7a0)}',
      '.pbh-obadge{flex:0 0 auto;font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;' +
        'background:var(--accent);color:#04120e;white-space:nowrap}',
      '.pbh-chev{flex:0 0 auto;color:var(--muted);font-size:16px}',

      // owner "Start a hunt" entry button (injected into the set progress bar)
      '.pbh-start{flex:0 0 auto;display:flex;align-items:center;gap:7px;background:var(--surface);' +
        'border:1px solid var(--copper);border-radius:12px;padding:8px 12px;cursor:pointer;' +
        "font-family:'Space Mono',monospace;font-size:.72rem;font-weight:700;color:var(--copper);" +
        'letter-spacing:.03em}',
      '.pbh-start:active{transform:scale(.98)}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'pb-hunt-styles';
    st.textContent = css;
    document.head.appendChild(st);
  }

  // ── overlay plumbing ────────────────────────────────────────────
  function _overlay(innerHtml) {
    var ov = el('pbHuntOverlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'pbHuntOverlay';
      ov.className = 'pbh-ov';
      ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
      document.body.appendChild(ov);
    }
    ov.innerHTML = '<div class="pbh-card">' +
      '<button type="button" class="pbh-x" aria-label="Close" onclick="PBHunt._close()">&times;</button>' +
      innerHtml + '</div>';
    return ov;
  }
  function close() {
    var ov = el('pbHuntOverlay');
    if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
  }

  // ── want row markup ─────────────────────────────────────────────
  function wantRowHtml(w, opts) {
    opts = opts || {};
    var filled = !!w.filled;
    var vb = (w.variant && w.variant !== 'normal')
      ? '<span class="pbh-varbadge">' + esc(String(w.variant).replace(/_/g, ' ')) + '</span>' : '';
    var acts = '';
    if (opts.offerable && !filled) {
      acts = '<div class="pbh-acts" id="pbhActs_' + esc(w.id) + '">' +
        '<button type="button" class="pbh-btn have" onclick="PBHunt._offer(\'' + esc(w.id) +
          '\',\'have\')">I have this</button>' +
        '<button type="button" class="pbh-btn" onclick="PBHunt._offer(\'' + esc(w.id) +
          '\',\'spotted\')">I spotted one</button>' +
      '</div>';
    } else if (filled) {
      acts = '<div class="pbh-acts"><span class="pbh-done-tick">✓ found</span></div>';
    }
    return '<div class="pbh-want' + (filled ? ' filled' : '') + '">' +
      (w.image_url
        ? '<img src="' + esc(w.image_url) + '" alt="" onerror="this.style.visibility=\'hidden\'">'
        : '<img alt="" style="visibility:hidden">') +
      '<div class="wi">' +
        '<div class="wn">' + esc(w.card_name || w.api_card_id || 'Card') + vb + '</div>' +
        '<div class="wm">' + esc(w.set_name || '') +
          (w.card_number ? ' · ' + esc(w.card_number) : '') + '</div>' +
      '</div>' + acts +
    '</div>';
  }

  // ── OWNER: create a hunt ────────────────────────────────────────
  async function start(ctx) {
    ctx = ctx || {};
    if (!signedIn()) { if (window.openModal) openModal('loginModal'); return; }
    var wants = (ctx.wants || []).slice(0, 50);
    if (!wants.length) {
      if (window.showToast) showToast('Nothing missing to hunt here', 'error');
      return;
    }
    injectStyles();
    _overlay('<div class="pbh-load">Starting your hunt…</div>');
    try {
      var res = await sb.rpc('create_hunt', {
        p_scope_type: 'set',
        p_scope_key: ctx.setId || null,
        p_title: ctx.setName ? (ctx.setName + ' — The Last Five') : 'My hunt',
        p_game_type: ctx.game || null,
        p_wants: wants
      });
      if (!res || res.error || !res.data) {
        var msg = (res && res.error && res.error.message) ? res.error.message.replace(/^.*?:\s*/, '') : 'Could not start the hunt.';
        _overlay('<div class="pbh-empty">' + esc(msg) + '</div>');
        return;
      }
      var hunt = Array.isArray(res.data) ? res.data[0] : res.data;
      _renderCreated(hunt, wants, ctx);
      // Collector quest: Set the hunt. Guarded window hook (self-contained).
      if (typeof window._pbCompleteQuest === 'function') {
        try { window._pbCompleteQuest('set_the_hunt'); } catch (_) {}
      }
    } catch (e) {
      _overlay('<div class="pbh-empty">Could not start the hunt. Try again.</div>');
    }
  }

  function _renderCreated(hunt, wants, ctx) {
    _token = hunt.token;
    _manageHuntId = hunt.id;
    // Register in the owner-hunts cache so returning to the set shows "View hunt".
    try { if (window._pbRegisterHunt) window._pbRegisterHunt(ctx && ctx.setId, hunt.id, hunt.token); } catch (_) {}
    var url = huntUrl(hunt.token);
    var list = wants.map(function (w) {
      return wantRowHtml({
        id: w.api_card_id, card_name: w.card_name, set_name: w.set_name,
        card_number: w.card_number, image_url: w.image_url, variant: w.variant, filled: false
      }, { offerable: false });
    }).join('');
    _overlay(
      '<div class="pbh-eyebrow">◈ THE LAST FIVE</div>' +
      '<h2 class="pbh-title">Hunt started</h2>' +
      '<p class="pbh-sub">Share this link. Friends see <strong>exactly</strong> which ' +
        (wants.length === 1 ? 'card' : wants.length + ' cards') + ' you still need — ' +
        'and can tell you if they have one.</p>' +
      '<div class="pbh-linkrow">' +
        '<div class="pbh-link" id="pbhLink">' + esc(url) + '</div>' +
        '<button type="button" class="pbh-copy" id="pbhCopyBtn" onclick="PBHunt._copy()">COPY</button>' +
      '</div>' +
      '<div class="pbh-wants">' + list + '</div>' +
      '<div class="pbh-footer">Offers show up in your hunt — ' +
        '<span class="pbh-cta" onclick="PBHunt._manage()">view offers</span> and confirm one to fill the slot.</div>'
    );
  }

  function copyLink() {
    if (!_token) return;
    var url = huntUrl(_token);
    var done = function () {
      var b = el('pbhCopyBtn');
      if (b) { b.textContent = 'COPIED'; b.classList.add('done'); }
      if (window.showToast) showToast('Link copied', 'success');
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done, function () { _copyFallback(url, done); });
      } else { _copyFallback(url, done); }
    } catch (_) { _copyFallback(url, done); }
  }
  function _copyFallback(url, done) {
    try {
      var ta = document.createElement('textarea');
      ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); document.body.removeChild(ta);
      done();
    } catch (_) { if (window.showToast) showToast('Copy failed — long-press the link', 'error'); }
  }

  // ── VISITOR: public hunt page ───────────────────────────────────
  async function openPublic(token) {
    if (!token) return;
    _token = token;
    injectStyles();
    _overlay('<div class="pbh-load">Loading hunt…</div>');
    try {
      var res = await sb.rpc('get_public_hunt', { p_token: token });
      var h = (res && !res.error) ? res.data : null;
      if (!h || !h.id) {
        _overlay(
          '<div class="pbh-empty">' +
            '<img src="/sprites/moth-sleep.webp" alt="" onerror="this.style.display=\'none\'">' +
            '<div>This hunt link is no longer active.</div>' +
          '</div>' +
          '<div class="pbh-footer"><span class="pbh-cta" onclick="PBHunt._close()">Close</span></div>'
        );
        return;
      }
      _renderPublic(h);
    } catch (e) {
      _overlay('<div class="pbh-empty">Could not load this hunt.</div>' +
        '<div class="pbh-footer"><span class="pbh-cta" onclick="PBHunt._close()">Close</span></div>');
    }
  }

  function _renderPublic(h) {
    var wants = h.wants || [];
    var remaining = (h.remaining != null) ? h.remaining : wants.filter(function (w) { return !w.filled; }).length;
    var owner = h.owner_username || h.owner_name || 'A collector';
    var avatar = h.owner_avatar
      ? '<img class="pbh-av" src="' + esc(h.owner_avatar) + '" alt="" onerror="this.style.visibility=\'hidden\'">'
      : '<div class="pbh-av"></div>';
    var done = (h.status === 'completed') || remaining === 0;
    var rows = wants.map(function (w) { return wantRowHtml(w, { offerable: !done }); }).join('');

    _overlay(
      '<div class="pbh-eyebrow">◈ THE LAST FIVE</div>' +
      '<div class="pbh-owner">' + avatar +
        '<div><div class="pbh-title" style="font-size:19px;margin:0">' + esc(owner) + '</div>' +
        '<div class="pbh-sub" style="margin:2px 0 0">' +
          (done
            ? 'completed this hunt — nice.'
            : 'needs <strong>' + remaining + '</strong> ' + (remaining === 1 ? 'card' : 'cards') +
              ' to finish ' + esc(h.title || 'this set')) +
        '</div></div>' +
      '</div>' +
      (done ? '' : '<p class="pbh-sub">Recognize one in your binder? Tap <strong>I have this</strong> ' +
        'and ' + esc(owner.split(' ')[0] || owner) + ' will see it.</p>') +
      '<div class="pbh-wants">' + rows + '</div>' +
      '<div class="pbh-footer">Powered by <span class="pbh-cta" onclick="PBHunt._close()">PathBinder</span> ' +
        '— track your own collection free.</div>'
    );
  }

  async function offer(wantId, kind) {
    if (!_token) return;
    if (!signedIn()) {
      if (window.showToast) showToast('Sign in to offer help', 'error');
      if (window.openModal) openModal('loginModal');
      return;
    }
    var slot = el('pbhActs_' + wantId);
    if (slot) slot.innerHTML = '<span class="pbh-offered">sending…</span>';
    try {
      var name = (signedIn() && (currentUser.username || currentUser.name)) || null;
      var res = await sb.rpc('submit_hunt_offer', {
        p_token: _token, p_want_id: wantId, p_api_card_id: null,
        p_variant: null, p_kind: (kind === 'spotted' ? 'spotted' : 'have'),
        p_note: null, p_name: name
      });
      if (res && res.error) {
        var msg = (res.error.message || 'Could not send that.').replace(/^.*?:\s*/, '');
        if (slot) slot.innerHTML = '<button type="button" class="pbh-btn have" onclick="PBHunt._offer(\'' +
          esc(wantId) + '\',\'have\')">Try again</button>';
        if (window.showToast) showToast(msg, 'error');
        return;
      }
      if (slot) slot.innerHTML = '<span class="pbh-offered">✓ ' +
        (kind === 'spotted' ? 'lead sent' : 'offered') + '</span>';
      if (window.showToast) showToast('Thanks — they have been notified', 'success');
      // Collector quest: Lend a hand. Guarded window hook (self-contained).
      if (typeof window._pbCompleteQuest === 'function') {
        try { window._pbCompleteQuest('lend_hand'); } catch (_) {}
      }
    } catch (e) {
      if (slot) slot.innerHTML = '<span class="pbh-offered">failed</span>';
      if (window.showToast) showToast('Could not send that.', 'error');
    }
  }

  // ── OWNER: manage a hunt (offers inbox + confirm/decline/revoke) ──
  // Reads the owner's own hunt/wants/offers directly (owner-only RLS lets the
  // signed-in owner select their rows — no RPC needed). Confirm/decline go
  // through resolve_hunt_offer(); revoke is a direct owner update to
  // status='revoked', which get_public_hunt() already excludes.
  function _kindLabel(k) { return k === 'spotted' ? 'spotted one' : 'has it'; }

  async function manage(huntId, opts) {
    if (!huntId) return;
    if (!signedIn()) { if (window.openModal) openModal('loginModal'); return; }
    _manageOpts = opts || {};
    injectStyles();
    _overlay('<div class="pbh-load">Loading your hunt…</div>');
    try {
      var hres = await sb.from('hunts').select('*').eq('id', huntId).maybeSingle();
      var hunt = hres && !hres.error ? hres.data : null;
      if (!hunt) {
        _overlay('<div class="pbh-empty">This hunt no longer exists.</div>' +
          '<div class="pbh-footer"><span class="pbh-cta" onclick="PBHunt._close()">Close</span></div>');
        return;
      }
      var wres = await sb.from('hunt_wants').select('*').eq('hunt_id', huntId);
      var ores = await sb.from('hunt_offers').select('*').eq('hunt_id', huntId)
        .eq('status', 'open').order('created_at', { ascending: true });
      _renderManage(hunt, (wres && wres.data) || [], (ores && ores.data) || []);
    } catch (e) {
      _overlay('<div class="pbh-empty">Could not load your hunt.</div>' +
        '<div class="pbh-footer"><span class="pbh-cta" onclick="PBHunt._close()">Close</span></div>');
    }
  }

  function _renderManage(hunt, wants, offers) {
    _manageHuntId = hunt.id;
    _token = hunt.token;
    _manageWants = {};
    wants.forEach(function (w) { _manageWants[w.id] = w; });
    var byWant = {};
    offers.forEach(function (o) { var k = o.want_id || '_'; (byWant[k] = byWant[k] || []).push(o); });
    var remaining = wants.filter(function (w) { return !w.filled; }).length;
    // Only count offers that are still actionable — i.e. on a slot that is NOT
    // yet filled. A sibling offer on an already-filled want stays 'open' in the
    // DB but is no longer shown, so it must not inflate "offers to review".
    var _filledWant = {};
    wants.forEach(function (w) { if (w.filled) _filledWant[w.id] = true; });
    var openCount = offers.filter(function (o) { return o.want_id && !_filledWant[o.want_id]; }).length;
    var url = huntUrl(hunt.token);

    var slots = wants.slice().sort(function (a, b) {
      return (a.filled === b.filled) ? 0 : (a.filled ? 1 : -1);
    }).map(function (w) {
      var vb = (w.variant && w.variant !== 'normal')
        ? '<span class="pbh-varbadge">' + esc(String(w.variant).replace(/_/g, ' ')) + '</span>' : '';
      var head = '<div class="pbh-slot-head">' +
        '<div class="wi"><div class="wn">' + esc(w.card_name || w.api_card_id || 'Card') + vb + '</div>' +
        '<div class="wm">' + esc(w.set_name || '') + (w.card_number ? ' · ' + esc(w.card_number) : '') + '</div></div>' +
        (w.filled
          ? '<div class="pbh-slot-done"><span class="pbh-done-tick">✓ filled</span>' +
              (w.api_card_id ? '<button type="button" class="pbh-addbtn" onclick="PBHunt._addWant(\'' + esc(w.id) + '\')">+ Add to binder</button>' : '') +
            '</div>'
          : '') + '</div>';
      var body = '';
      if (!w.filled) {
        var os = byWant[w.id] || [];
        if (!os.length) {
          body = '<div class="pbh-nooffers">No offers yet</div>';
        } else {
          body = os.map(function (o) {
            return '<div class="pbh-offer">' +
              '<div class="oi"><div class="on">' + esc(o.offerer_name || 'A collector') +
                ' <span class="ok">' + _kindLabel(o.kind) + '</span></div>' +
              (o.note ? '<div class="om">' + esc(o.note) + '</div>' : '') + '</div>' +
              '<button type="button" class="pbh-confirm" onclick="PBHunt._resolve(\'' + esc(o.id) + '\',true)">Confirm</button>' +
              '<button type="button" class="pbh-decline" onclick="PBHunt._resolve(\'' + esc(o.id) + '\',false)">Decline</button>' +
            '</div>';
          }).join('');
        }
      }
      return '<div class="pbh-slot' + (w.filled ? ' filled' : '') + '">' + head + body + '</div>';
    }).join('');

    var done = hunt.status === 'completed' || remaining === 0;
    var sub = done
      ? 'Every slot is filled — nice work.'
      : '<strong>' + remaining + '</strong> ' + (remaining === 1 ? 'slot' : 'slots') + ' left' +
        (openCount ? ' · <strong>' + openCount + '</strong> ' + (openCount === 1 ? 'offer' : 'offers') + ' to review' : '');

    _overlay(
      (_manageOpts.fromList ? '<button type="button" class="pbh-back" onclick="PBHunt.list()">&lsaquo; My Hunts</button>' : '') +
      '<div class="pbh-eyebrow">◈ THE LAST FIVE</div>' +
      '<h2 class="pbh-title">' + (done ? 'Hunt complete' : 'Your hunt') + '</h2>' +
      '<p class="pbh-sub">' + sub + '</p>' +
      '<div class="pbh-linkrow">' +
        '<div class="pbh-link" id="pbhLink">' + esc(url) + '</div>' +
        '<button type="button" class="pbh-copy" id="pbhCopyBtn" onclick="PBHunt._copy()">COPY</button>' +
      '</div>' +
      '<div>' + slots + '</div>' +
      '<div class="pbh-footer" style="display:flex;align-items:center;justify-content:space-between;gap:10px;text-align:left">' +
        '<span style="color:var(--muted)">Confirm an offer, then tap Add to binder when the card lands.</span>' +
        '<button type="button" class="pbh-revoke" id="pbhRevokeBtn" onclick="PBHunt._revoke()">Revoke link</button>' +
      '</div>'
    );
  }

  async function resolve(offerId, accept) {
    if (!offerId || !_manageHuntId) return;
    var btnMsg = accept ? 'Confirmed — tap Add to binder when it lands' : 'Offer declined';
    try {
      var res = await sb.rpc('resolve_hunt_offer', { p_offer_id: offerId, p_accept: !!accept });
      if (res && res.error) {
        if (window.showToast) showToast((res.error.message || 'Could not update that.').replace(/^.*?:\s*/, ''), 'error');
        return;
      }
      if (window.showToast) showToast(btnMsg, accept ? 'success' : '');
      // Collector Progression XP — confirming an offer fills a hunt slot (a
      // fellow collector helped finish the set). Guarded window hook so this
      // lazy module stays self-contained + works if pb-app lacks it.
      if (accept && typeof window._pbAwardXp === 'function') {
        try { window._pbAwardXp(25, 'hunt_slot_filled'); } catch (_) {}
      }
      manage(_manageHuntId, _manageOpts); // refresh the inbox (keep the back link)
    } catch (e) {
      if (window.showToast) showToast('Could not update that.', 'error');
    }
  }

  function revoke() {
    var b = el('pbhRevokeBtn');
    if (!b) return;
    if (b.getAttribute('data-arm') !== '1') {
      b.setAttribute('data-arm', '1');
      b.classList.add('arm');
      b.textContent = 'Really revoke?';
      setTimeout(function () {
        var bb = el('pbhRevokeBtn');
        if (bb && bb.getAttribute('data-arm') === '1') {
          bb.setAttribute('data-arm', '0'); bb.classList.remove('arm'); bb.textContent = 'Revoke link';
        }
      }, 4000);
      return;
    }
    _doRevoke();
  }

  async function _doRevoke() {
    if (!_manageHuntId) return;
    var id = _manageHuntId;
    try {
      var res = await sb.from('hunts')
        .update({ status: 'revoked', updated_at: new Date().toISOString() })
        .eq('id', id);
      if (res && res.error) { if (window.showToast) showToast('Could not revoke the link.', 'error'); return; }
      // Drop it from the owner cache so set-detail reverts to "Start a hunt".
      try {
        if (window._myHuntScopes && window._myHuntScopes.forEach) {
          var kill = [];
          window._myHuntScopes.forEach(function (v, k) { if (v && v.id === id) kill.push(k); });
          kill.forEach(function (k) { window._myHuntScopes.delete(k); });
        }
      } catch (_) {}
      if (window.showToast) showToast('Hunt link revoked', 'success');
      // Back to the list if we came from it (it re-queries, so the revoked hunt
      // drops off); otherwise just close.
      if (_manageOpts.fromList) { list(); } else { close(); }
    } catch (e) {
      if (window.showToast) showToast('Could not revoke the link.', 'error');
    }
  }

  // ── OWNER: My Hunts list (all non-revoked hunts → tap into manage) ──
  // A global entry point (avatar menu) so a hunt is reachable even when the set
  // it is scoped to is no longer in the "1–5 left" window. Three queries total
  // (hunts, then wants + open offers by id) — never N+1 per hunt.
  async function list() {
    if (!signedIn()) { if (window.openModal) openModal('loginModal'); return; }
    injectStyles();
    _overlay('<div class="pbh-load">Loading your hunts…</div>');
    try {
      var hres = await sb.from('hunts').select('*')
        .eq('owner_id', currentUser.id).neq('status', 'revoked')
        .order('created_at', { ascending: false });
      var hunts = (hres && !hres.error ? hres.data : null) || [];
      if (!hunts.length) {
        _overlay(
          '<div class="pbh-eyebrow">◈ THE LAST FIVE</div>' +
          '<h2 class="pbh-title">Your hunts</h2>' +
          '<div class="pbh-empty"><div>No hunts yet.</div>' +
            '<div style="margin-top:6px;font-size:12px">Open a set you are 1–5 cards from ' +
            'finishing and tap <strong>Start a hunt</strong>.</div></div>' +
          '<div class="pbh-footer"><span class="pbh-cta" onclick="PBHunt._close()">Close</span></div>'
        );
        return;
      }
      var ids = hunts.map(function (h) { return h.id; });
      var wres = await sb.from('hunt_wants').select('id,hunt_id,filled').in('hunt_id', ids);
      var ores = await sb.from('hunt_offers').select('hunt_id,want_id,status')
        .in('hunt_id', ids).eq('status', 'open');
      var wants = (wres && wres.data) || [];
      var offers = (ores && ores.data) || [];
      var tot = {}, rem = {}, filledWant = {};
      wants.forEach(function (w) {
        tot[w.hunt_id] = (tot[w.hunt_id] || 0) + 1;
        if (w.filled) filledWant[w.id] = true;
        else rem[w.hunt_id] = (rem[w.hunt_id] || 0) + 1;
      });
      var off = {};
      offers.forEach(function (o) {
        if (o.want_id && !filledWant[o.want_id]) off[o.hunt_id] = (off[o.hunt_id] || 0) + 1;
      });
      _renderList(hunts, tot, rem, off);
    } catch (e) {
      _overlay('<div class="pbh-empty">Could not load your hunts.</div>' +
        '<div class="pbh-footer"><span class="pbh-cta" onclick="PBHunt._close()">Close</span></div>');
    }
  }

  function _renderList(hunts, tot, rem, off) {
    var rows = hunts.map(function (h) {
      var done = h.status === 'completed';
      var left = rem[h.id] || 0;
      var offers = off[h.id] || 0;
      var total = tot[h.id] || 0;
      var pill = done
        ? '<span class="pbh-pill done">Complete</span>'
        : '<span class="pbh-pill active">' + left + ' left</span>';
      var badge = (!done && offers)
        ? '<span class="pbh-obadge">' + offers + ' offer' + (offers === 1 ? '' : 's') + '</span>' : '';
      return '<div class="pbh-hrow" onclick="PBHunt._manageFromList(\'' + esc(h.id) + '\')">' +
        '<div class="hi"><div class="hn">' + esc(h.title || 'Hunt') + '</div>' +
        '<div class="hm">' + total + ' card' + (total === 1 ? '' : 's') + '</div></div>' +
        badge + pill + '<span class="pbh-chev">&rsaquo;</span>' +
      '</div>';
    }).join('');
    _overlay(
      '<div class="pbh-eyebrow">◈ THE LAST FIVE</div>' +
      '<h2 class="pbh-title">Your hunts</h2>' +
      '<p class="pbh-sub">Tap a hunt to review offers, confirm, or revoke the link.</p>' +
      '<div>' + rows + '</div>' +
      '<div class="pbh-footer"><span class="pbh-cta" onclick="PBHunt._close()">Close</span></div>'
    );
  }

  window.PBHunt = {
    start: start,
    openPublic: openPublic,
    manage: manage,
    list: list,
    _offer: offer,
    _resolve: resolve,
    _revoke: revoke,
    _manage: function () { if (_manageHuntId) manage(_manageHuntId, _manageOpts); },
    _manageFromList: function (id) { return manage(id, { fromList: true }); },
    _addWant: function (id) {
      var w = _manageWants[id];
      if (w && window._pbAddWantToBinder) window._pbAddWantToBinder(w);
    },
    _copy: copyLink,
    _close: close
  };
})();
