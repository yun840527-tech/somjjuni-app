/* ============================================================
   🧱 벽돌 깨기 — 앱 부트스트랩 (횟수·관리자·퀴즈·랭킹·토스트)
   ============================================================ */
(function () {
  'use strict';

  var adminUnlocked = false;
  var pinBuf = '';
  var toastTimer = null;
  var lastEntry = null;
  var App = {};

  function $(id) { return document.getElementById(id); }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  /* ---------------- 플레이어 & 랭킹 ---------------- */
  function playerNames() {
    var cur = window.Store ? Store.player() : '솜이';
    var names = (window.Ranking ? Ranking.players : ['솜이', '쭈니', '엄마', '아빠']).slice();
    if (names.indexOf(cur) < 0) names.push(cur);
    return { names: names, current: cur };
  }

  function renderPlayers() {
    if (!window.Store) return;
    var p = playerNames();
    Array.prototype.forEach.call(document.querySelectorAll('[data-picker]'), function (box) {
      box.innerHTML = '';
      p.names.forEach(function (n) {
        var b = document.createElement('button');
        b.type = 'button';
        b.dataset.name = n;
        b.textContent = n;
        if (n === p.current) b.className = 'is-on';
        b.addEventListener('click', function () { selectPlayer(n); });
        box.appendChild(b);
      });
      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'chip-add';
      add.textContent = '✏️ 직접';
      add.addEventListener('click', openPlayerSheet);
      box.appendChild(add);
    });
    var rp = $('bkResultPlayer');
    if (rp) rp.textContent = p.current;
    renderPlayerSheet();
  }

  function renderPlayerSheet() {
    var box = $('playerSheetChips');
    if (!box || !window.Store) return;
    var p = playerNames();
    box.innerHTML = '';
    p.names.forEach(function (n) {
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.name = n;
      b.textContent = n;
      if (n === p.current) b.className = 'is-on';
      b.addEventListener('click', function () {
        selectPlayer(n);
        hideSheet('playerSheet');
      });
      box.appendChild(b);
    });
  }

  function selectPlayer(name) {
    if (!window.Store) return;
    var nm = Store.setPlayer(name);
    renderPlayers();
    if (window.Sfx) Sfx.tap();
    if (lastEntry && window.Ranking) Ranking.rename(lastEntry.id, nm);
    var input = $('playerInput');
    if (input) input.value = '';
    Toast('이번엔 ' + nm + '!');
  }

  function openPlayerSheet() {
    hideSheet('limitSheet');
    renderPlayerSheet();
    var s = $('playerSheet');
    if (s) s.hidden = false;
  }

  function openRank() {
    hideSheet('limitSheet');
    hideSheet('playerSheet');
    renderRank();
    var s = $('rankSheet');
    if (s) s.hidden = false;
    if (window.Sfx) Sfx.tap();
  }

  function renderRank() {
    var listEl = $('rankList');
    var emptyEl = $('rankEmpty');
    if (!listEl || !window.Ranking) return;
    var rows = Ranking.top(10);
    listEl.innerHTML = '';
    if (!rows.length) {
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    var medals = ['🥇', '🥈', '🥉'];
    rows.forEach(function (r) {
      var li = document.createElement('li');
      li.className = 'rank-item r' + r.rank;
      var p = r.date.split('-');
      li.innerHTML =
        '<span class="rank-no">' + (medals[r.rank - 1] || r.rank) + '</span>' +
        '<span class="rank-body"><span class="rank-name">' + escapeHTML(r.name) + '</span>' +
        '<span class="rank-date">' + (p[1] || '') + '/' + (p[2] || '') + ' 기록</span></span>' +
        '<span class="rank-score">' + r.score.toLocaleString('ko-KR') + '<small>점</small></span>';
      listEl.appendChild(li);
    });
  }

  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function registerScore(game, score) {
    if (!window.Ranking || !window.Store) return null;
    var e = Ranking.add(Store.player(), score);
    if (e) lastEntry = e;
    return e;
  }
  App.registerScore = registerScore;

  /* ---------------- 토스트 / 컨페티 ---------------- */
  function Toast(msg, ms) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, ms || 1900);
  }
  window.Toast = Toast;

  function Confetti(n) {
    var layer = $('confetti');
    if (!layer) return;
    var colors = ['#ffd166', '#ff8fa3', '#6ecf9b', '#7cb8e8', '#ffa23a', '#c9a7f0'];
    n = n || 24;
    for (var i = 0; i < n; i++) {
      var piece = document.createElement('i');
      piece.className = 'confetti';
      piece.style.left = (Math.random() * 100) + '%';
      piece.style.top = '0';
      piece.style.background = colors[Math.floor(Math.random() * colors.length)];
      piece.style.setProperty('--dur', (1.1 + Math.random() * 1.2).toFixed(2) + 's');
      piece.style.setProperty('--delay', (Math.random() * 0.25).toFixed(2) + 's');
      piece.style.setProperty('--drift', (Math.random() * 120 - 60).toFixed(0) + 'px');
      piece.style.setProperty('--spin', (Math.random() * 900 - 200).toFixed(0) + 'deg');
      piece.style.width = (6 + Math.random() * 6).toFixed(0) + 'px';
      piece.style.height = (9 + Math.random() * 8).toFixed(0) + 'px';
      layer.appendChild(piece);
      (function (p) { setTimeout(function () { p.remove(); }, 2800); })(piece);
    }
  }
  window.Confetti = Confetti;

  /* ---------------- 횟수 ---------------- */
  function refresh() {
    var left = window.Store ? Store.remaining() : 0;
    var daily = window.Store ? Store.daily() : 3;
    var pl = $('playsLeft');
    var po = $('playsOf');
    var chip = $('playsChip');
    if (pl) pl.textContent = String(left);
    if (po) po.textContent = '/ ' + daily;
    if (chip) chip.classList.toggle('is-empty', left <= 0);
    if (window.BrickGame) BrickGame.updateIdleNote();
    var statUsed = $('statUsed');
    var statLeft = $('statLeft');
    if (statUsed) statUsed.textContent = (window.Store ? Store.used() : 0) + '회';
    if (statLeft) statLeft.textContent = left + '회';
  }
  App.refresh = refresh;

  function updateMuteBtn() {
    var btn = $('btnMute');
    if (!btn) return;
    var on = (window.Store ? Store.sound() : 'on') !== 'off';
    btn.textContent = on ? '🔊' : '🔇';
    btn.dataset.sound = on ? 'on' : 'off';
    btn.setAttribute('aria-label', on ? '소리 끄기' : '소리 켜기');
    btn.setAttribute('aria-pressed', on ? 'false' : 'true');
    btn.title = on ? '소리 켜짐 · 누르면 끄기' : '소리 꺼짐 · 누르면 켜기';
  }

  function showLimit() {
    var s = $('limitSheet');
    if (!s) return;
    if (window.Sfx) Sfx.wrong();
    var d = $('limitDesc');
    if (d) {
      d.textContent = Store.remaining() > 0 ? '한 번 더 놀 수 있어요!' : '문제를 풀면 한 번 더 놀 수 있어요!';
    }
    s.hidden = false;
  }

  function requestStart() {
    if (!window.Store) return false;
    if (Store.remaining() <= 0) { showLimit(); return false; }
    if (!Store.consume()) { showLimit(); return false; }
    hideSheet('limitSheet');
    if (window.BrickGame) BrickGame.start();
    refresh();
    return true;
  }
  App.requestStart = requestStart;

  /* ---------------- 시트 ---------------- */
  function hideSheet(id) {
    var el = $(id);
    if (el) el.hidden = true;
  }

  /* ---------------- 관리자 ---------------- */
  function openAdmin() {
    adminUnlocked = false;
    pinBuf = '';
    var pad = $('adminPinPad');
    var body = $('adminBody');
    if (pad) pad.hidden = false;
    if (body) body.hidden = true;
    paintDots('adminPinDots', 0);
    var msg = $('adminPinMsg');
    if (msg) { msg.textContent = 'PIN 4자리를 눌러 주세요'; msg.className = 'pin-msg'; }
    hideSheet('limitSheet');
    var sheet = $('adminSheet');
    if (sheet) sheet.hidden = false;
  }

  function paintDots(id, n) {
    var dots = $(id);
    if (!dots) return;
    Array.prototype.forEach.call(dots.children, function (d, i) {
      d.classList.toggle('on', i < n);
    });
  }

  function pressAdminKey(key) {
    var msg = $('adminPinMsg');
    if (key === 'clear') { pinBuf = ''; paintDots('adminPinDots', 0); return; }
    if (key === 'back') { pinBuf = pinBuf.slice(0, -1); paintDots('adminPinDots', pinBuf.length); return; }
    if (!/^\d$/.test(key)) return;
    if (pinBuf.length >= 4) return;
    pinBuf += key;
    paintDots('adminPinDots', pinBuf.length);
    if (pinBuf.length === 4) {
      setTimeout(function () {
        if (window.Store && Store.checkPin(pinBuf)) {
          if (window.Sfx) Sfx.correct();
          adminUnlocked = true;
          pinBuf = '';
          var pad = $('adminPinPad');
          var body = $('adminBody');
          if (pad) pad.hidden = true;
          if (body) body.hidden = false;
          syncAdmin();
        } else {
          if (window.Sfx) Sfx.wrong();
          if (msg) { msg.textContent = 'PIN이 맞지 않아요. 다시 눌러 주세요'; msg.className = 'pin-msg bad'; }
          pinBuf = '';
          paintDots('adminPinDots', 0);
        }
      }, 120);
    }
  }

  function syncAdmin() {
    if (!window.Store) return;
    var s = Store.settings();
    var d = $('setDaily');
    var used = $('statUsed');
    var left = $('statLeft');
    if (d) d.textContent = String(s.daily);
    if (used) used.textContent = Store.used() + '회';
    if (left) left.textContent = Store.remaining() + '회';
    refresh();
  }

  function bumpDaily(delta) {
    if (!window.Store) return;
    var s = Store.settings();
    var v = clamp(s.daily + delta, 1, 20);
    if (v === s.daily) return;
    Store.setDaily(v);
    if (window.Sfx) Sfx.tap();
    syncAdmin();
  }

  /* ---------------- 이벤트 연결 ---------------- */
  function wire() {
    var map = {
      bkStartBtn: requestStart,
      bkRetryBtn: requestStart,
      bkHomeBtn: function () { BrickGame.toIdle(); refresh(); },
      bkClearHomeBtn: function () { BrickGame.toIdle(); refresh(); },
      bkNextBtn: function () { if (window.BrickGame) BrickGame.nextStage(); refresh(); },
      btnQuiz: function () { if (window.Quiz) Quiz.open(); },
      quizDoneBtn: function () { if (window.Quiz) Quiz.close(); refresh(); },
      adminDoneBtn: function () { hideSheet('adminSheet'); adminUnlocked = false; },
      adminResetBtn: function () {
        Store.resetToday();
        if (window.Sfx) Sfx.pop();
        Toast('오늘 횟수를 초기화했어요');
        syncAdmin();
      },
      adminChargeBtn: function () {
        Store.addBonus(1);
        if (window.Sfx) Sfx.charge();
        Toast('1회 충전! 🎉');
        syncAdmin();
      },
      limitQuizBtn: function () { hideSheet('limitSheet'); if (window.Quiz) Quiz.open(); },
      limitAdminBtn: function () { hideSheet('limitSheet'); openAdmin(); }
    };
    Object.keys(map).forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('click', function () { if (window.Sfx) Sfx.tap(); map[id](); });
    });

    var btnAdmin = $('btnAdmin');
    if (btnAdmin) btnAdmin.addEventListener('click', function () { if (window.Sfx) Sfx.tap(); openAdmin(); });
    var btnRank = $('btnRank');
    if (btnRank) btnRank.addEventListener('click', function () { openRank(); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-open-rank]'), function (b) {
      b.addEventListener('click', function () { if (window.Sfx) Sfx.tap(); openRank(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-change-player]'), function (b) {
      b.addEventListener('click', function () { openPlayerSheet(); });
    });

    var playerSave = $('playerSaveBtn');
    if (playerSave) playerSave.addEventListener('click', function () {
      var input = $('playerInput');
      var v = input ? input.value.trim() : '';
      if (!v) { if (input) input.focus(); return; }
      selectPlayer(v);
      hideSheet('playerSheet');
    });
    var playerInput = $('playerInput');
    if (playerInput) {
      playerInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); if (playerSave) playerSave.click(); }
      });
    }

    var btnMute = $('btnMute');
    if (btnMute) btnMute.addEventListener('click', function () {
      var next = (window.Store ? Store.sound() : 'on') === 'off' ? 'on' : 'off';
      if (window.Store) Store.setSound(next);
      if (window.Sfx) Sfx.setMode(next);
      if (next === 'off' && window.Speech) Speech.cancel();
      updateMuteBtn();
      if (next === 'on' && window.Sfx) { Sfx.pop(); Sfx.unlock(); }
      Toast(next === 'on' ? '🔊 소리 켬' : '🔇 소리 끔', 1200);
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (el) {
      el.addEventListener('click', function () {
        var which = el.dataset.close;
        if (which === 'quiz') { if (window.Quiz) Quiz.close(); refresh(); }
        else if (which === 'admin') { hideSheet('adminSheet'); adminUnlocked = false; pinBuf = ''; }
        else if (which === 'limit') hideSheet('limitSheet');
        else if (which === 'rank') hideSheet('rankSheet');
        else if (which === 'player') hideSheet('playerSheet');
      });
    });

    var keys = $('adminKeys');
    if (keys) {
      Array.prototype.forEach.call(keys.querySelectorAll('button'), function (b) {
        b.addEventListener('click', function () {
          if (window.Sfx) Sfx.tap();
          pressAdminKey(b.dataset.key);
        });
      });
    }

    Array.prototype.forEach.call(document.querySelectorAll('[data-stepper] button'), function (b) {
      b.addEventListener('click', function () {
        bumpDaily(Number(b.dataset.step));
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      ['quizSheet', 'adminSheet', 'limitSheet', 'rankSheet', 'playerSheet'].forEach(hideSheet);
      if (window.Quiz && Quiz.isOpen()) Quiz.close();
      adminUnlocked = false;
    });

    document.addEventListener('pointerdown', function once() {
      if (window.Sfx) { Sfx.setMode(Store.sound()); Sfx.unlock(); }
      document.removeEventListener('pointerdown', once);
    });

    document.addEventListener('visibilitychange', function () {
      if (!window.Sfx) return;
      if (document.hidden) Sfx.stopBgm(0.2);
      else if (Store.sound() !== 'off') Sfx.startBgm();
    });

    window.addEventListener('coa:state-updated', function () { refresh(); });
    window.addEventListener('coa:ranking-updated', function () {
      var s = $('rankSheet');
      if (s && !s.hidden) renderRank();
    });
  }

  /* ---------------- 부트 ---------------- */
  function boot() {
    if (window.Sfx) Sfx.setMode(Store.sound(), { noStart: true });
    updateMuteBtn();
    if (window.Sfx) Sfx.setBgmVariant('arcade');
    if (window.BrickGame) BrickGame.init();
    if (window.Quiz) Quiz.init();
    wire();
    renderPlayers();
    refresh();
  }

  window.App = App;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
