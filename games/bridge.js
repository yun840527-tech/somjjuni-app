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
      return JSON.stringify({ a: s.app, p: s.player, t: s.today, w: (s.week || s.days || []).length, tt: s.totals });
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

  /* 고른 아이 나이(5~13세)로 문제 난이도를 맞춰요 */
  function setAge(n) {
    var age = Math.round(Number(n) || 0);
    if (!age) return;
    age = Math.max(5, Math.min(13, age));
    try { if (window.CoaMeta && CoaMeta.setAge) CoaMeta.setAge(age); } catch (e) { }
    try { if (window.Store && Store.updateSettings) Store.updateSettings({ age: age }); } catch (e) { }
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
      var b = document.querySelector('.tab[data-tab="' + name + '"]') || document.getElementById('tabMatching');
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
    if (p) setPlayer(p);
    if (qs('game') === 'matching') tab('matching');
    if (qs('quiz')) setTimeout(openQuiz, 450);
    try { parent.postMessage({ type: 'coa:ready' }, '*'); } catch (e) { }
    post();
    setInterval(post, 2000);
  }
  if (document.readyState === 'complete') setTimeout(apply, 250);
  else window.addEventListener('load', function () { setTimeout(apply, 250); });
})();
