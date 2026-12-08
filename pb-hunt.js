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
    } catch (e) {
      _overlay('<div class="pbh-empty">Could not start the hunt. Try again.</div>');
    }
  }

  function _renderCreated(hunt, wants, ctx) {
    _token = hunt.token;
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
      '<div class="pbh-footer">Offers will show up in your hunt — confirm one and the slot fills.</div>'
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
    var owner = h.owner_name || 'A collector';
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
    } catch (e) {
      if (slot) slot.innerHTML = '<span class="pbh-offered">failed</span>';
      if (window.showToast) showToast('Could not send that.', 'error');
    }
  }

  window.PBHunt = {
    start: start,
    openPublic: openPublic,
    _offer: offer,
    _copy: copyLink,
    _close: close
  };
})();
