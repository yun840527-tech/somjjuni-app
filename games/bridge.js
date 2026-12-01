/* ============================================================
   솜이쭈니 가족 앱 ↔ 미니게임 연동 브리지 (v1.7.14)
   · 주소의 ?player=이름 · ?game=matching · ?quiz=1 을 게임에 전달해요.
   · 게임이 바뀔 때마다 활동 기록(window.CoaGameStats)을 부모 앱으로 보내요.
   · 부모 앱은 같은 주소(같은 출처)라서 iframe 안의 함수를 바로 읽을 수도 있어요.
   ============================================================ */
(function () {
  'use strict';

  function qs(key) {
    try { return new URLSearchParams(location.search).get(key); } catch (e) { return null; }
  }
  function stats() {
    try {
      if (window.CoaGameStats && typeof window.CoaGameStats.get === 'function') return window.CoaGameStats.get();
    } catch (e) { }
    return null;
  }
  function remaining() {
    try { if (window.CoaMeta && typeof CoaMeta.remaining === 'function') return CoaMeta.remaining(); } catch (e) { }
    try { if (window.Store && typeof Store.remaining === 'function') return Store.remaining(); } catch (e) { }
    return null;
  }
  function sig() {
    var s = stats();
    if (!s) return '';
    try {
      var wb = Array.isArray(s.wrongBank) ? s.wrongBank : [];
      return JSON.stringify({ a: s.app, p: s.player, t: s.today, w: (s.week || s.days || []).length, tt: s.totals,
        wb: wb.map(function (e) { return String(e && e.id || '') + ':' + (Number(e && e.n) || 1); }).join(',') });
    } catch (e) { return ''; }
  }

  var lastSig = null;
  function post() {
    var s = sig();
    if (s === lastSig) return;
    lastSig = s;
    try {
      parent.postMessage({ type: 'coa:stats', stats: stats(), remaining: remaining(), sig: s }, '*');
    } catch (e) { }
  }

  function setPlayer(name) {
    var nm = String(name || '').trim().slice(0, 10);
    if (!nm) return;
    try { if (window.CoaMeta && CoaMeta.setPlayer) CoaMeta.setPlayer(nm); } catch (e) { }
    try { if (window.Store && Store.setPlayer) Store.setPlayer(nm); } catch (e) { }
    /* 이미 그려진 선택 칩을 눌러 화면 표시까지 맞춰요 */
    try {
      var chips = document.querySelectorAll('[data-picker] button');
      for (var i = 0; i < chips.length; i++) {
        if (chips[i].dataset && chips[i].dataset.name === nm) { chips[i].click(); break; }
      }
    } catch (e) { }
    setTimeout(post, 80);
  }

  /* 이 폰에 로그인한 한 사람으로 고정 (?lock=1) — 다른 가족으로 바꾸는 칩을 감춰요 (v1.7.15) */
  var locked = false;
  function injectLockCss() {
    if (document.getElementById('coaLockCss')) return;
    var st = document.createElement('style');
    st.id = 'coaLockCss';
    st.textContent = '.coa-locked .who-picks,.coa-locked .who-input,.coa-locked [data-change-player],'
      + '.coa-locked .chip-add{display:none!important}'
      + '.coa-locked .player-chips{display:none!important}'
      + '.coa-locked .result-player .link-btn{display:none!important}';
    (document.head || document.documentElement).appendChild(st);
  }
  function lockPlayer(name) {
    var nm = String(name || '').trim().slice(0, 10);
    if (!nm) return;
    locked = true;
    document.documentElement.classList.add('coa-locked');
    injectLockCss();
    setPlayer(nm);
    /* 화면에는 애칭으로: '록이님으로 놀이 중' (받침에 따라 로·으로) */
    var nick = String(qs('nick') || nm).trim().slice(0, 16) || nm;
    var c = nick.charCodeAt(nick.length - 1);
    var ro = (c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28) ? '으로' : '로';
    var label = nick + ro + ' 놀이 중';
    /* '누가 할까요?' 자리를 한 줄로 바꿔요 */
    var i, ks = document.querySelectorAll('.who .who-k');
    for (i = 0; i < ks.length; i++) ks[i].textContent = label;
    var ls = document.querySelectorAll('.player-pick-label');
    for (i = 0; i < ls.length; i++) ls[i].textContent = label;
  }
  /* 칩이 남아 있어도 눌러서 다른 사람으로 바뀌지 않도록 한 번 더 막아요 */
  document.addEventListener('click', function (ev) {
    if (!locked) return;
    var t = ev.target;
    if (!t || !t.closest) return;
    if (t.closest('[data-player],[data-change-player],.chip-add')) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  }, true);

  /* 고른 아이 나이(5~17세)로 문제 난이도를 맞춰요 */
  function setAge(n) {
    var age = Math.round(Number(n) || 0);
    if (!age) return;
    age = Math.max(5, Math.min(17, age));
    try { if (window.CoaMeta && CoaMeta.setAge) CoaMeta.setAge(age); } catch (e) { }
    try { if (window.Store && Store.updateSettings) Store.updateSettings({ age: age }); } catch (e) { }
  }

  /* 가족 앱 관리자 모드에서 정한 하루 판수 (?limit=1~20) */
  function setLimit(n) {
    var v = Math.round(Number(n));
    if (!isFinite(v)) return;
    v = Math.max(1, Math.min(20, v));
    try { if (window.CoaMeta && CoaMeta.setDaily) CoaMeta.setDaily(v); } catch (e) { }
    try { if (window.Store && Store.setDaily) Store.setDaily(v); } catch (e) { }
    setTimeout(post, 80);
  }

  function openQuiz() {
    try {
      if (window.CoaMeta && typeof CoaMeta.openQuiz === 'function') { CoaMeta.openQuiz(); return; }
      var b = document.getElementById('btnQuiz');
      if (b) b.click();
    } catch (e) { }
  }

  function tab(name) {
    try {
      /* 게임 주소의 이름(match·matching)과 화면 탭 이름을 맞춰요 — 퍼즐 블라스트(v1.7.16)도 같은 길로 */
      var nm = name === 'match' ? 'matching' : name;
      var b = document.querySelector('.tab[data-tab="' + nm + '"]') || document.getElementById('tabMatching');
      if (b) b.click();
    } catch (e) { }
  }

  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'coa:setPlayer') setPlayer(d.name);
    else if (d.type === 'coa:openQuiz') openQuiz();
    else if (d.type === 'coa:tab') tab(d.tab);
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) post(); });

  function apply() {
    var ag = qs('age');
    if (ag) setAge(ag);
    var p = qs('player');
    if (qs('lock') === '1' && p) lockPlayer(p);
    else if (p) setPlayer(p);
    var lm = qs('limit');
    if (lm !== null) setLimit(lm);
    var gm = qs('game');
    if (gm) tab(gm);
    if (qs('quiz')) setTimeout(openQuiz, 450);
    try { parent.postMessage({ type: 'coa:ready' }, '*'); } catch (e) { }
    post();
    setInterval(post, 2000);
  }
  if (document.readyState === 'complete') setTimeout(apply, 250);
  else window.addEventListener('load', function () { setTimeout(apply, 250); });
})();
