/* ============================================================
   🧱 벽돌 깨기 — 파스텔 수채화 벽돌깨기 (v1.7.25)
   · 손가락 드래그 · 마우스 · ←→ 키로 패들을 움직여요
   · 알록달록 파스텔 블록(내구도 1~2칸) + 떨어지는 아이템 5종
     (넓은 패들 · 멀티볼 · 불꽃 공 · 점수 2배 · 느린 공)
   · 콤보 보너스 · 스테이지 클리어 → 다음 레벨 · 하트 3개
   · 게임 오버 → 최고 점수 · 가족 랭킹 Top 10
   ============================================================ */
(function () {
  'use strict';

  var MAX_BALLS = 5;
  var LIVES = 3;
  var ITEM_TYPES = [
    { key: 'wide', emoji: '🪄', name: '넓은 패들', color: '#ffd7a8', deep: '#e9a35e' },
    { key: 'multi', emoji: '🔮', name: '멀티볼', color: '#d9d0f7', deep: '#a48ad6' },
    { key: 'fire', emoji: '🔥', name: '불꽃 공', color: '#ffd5c6', deep: '#e8795c' },
    { key: 'double', emoji: '✨', name: '점수 2배', color: '#fff0bf', deep: '#dfb545' },
    { key: 'slow', emoji: '🐢', name: '느린 공', color: '#d6f0e4', deep: '#63b28c' }
  ];
  var PALETTE = {
    r: { fill: '#ffd3dc', deep: '#f79bb0', emoji: '❤️' },
    y: { fill: '#fdf0bd', deep: '#e8c65a', emoji: '⭐' },
    g: { fill: '#d8f1df', deep: '#8ccfa5', emoji: '🍀' },
    b: { fill: '#d7ebf9', deep: '#93c3e6', emoji: '💎' },
    p: { fill: '#e8ddf7', deep: '#b79ee0', emoji: '🍇' },
    o: { fill: '#ffe4cb', deep: '#f5b175', emoji: '🍑' }
  };

  /* 스테이지별 벽돌 배치 — 소문자 1칸, 대문자 2칸 내구도 */
  var LAYOUTS = [
    [
      'rrrrrrrr',
      'yyyyyyyy',
      'gggggggg',
      'bbbbbbbb',
      'oooooooo'
    ],
    [
      '.rrrrrr.',
      'ryyyyyyr',
      'rggggggr',
      'rbbbbbbr',
      '.pppppp.'
    ],
    [
      'rRrRrRrR',
      'yYyYyYyY',
      'gGgGgGgG',
      'bBbBbBbB'
    ],
    [
      '..rrrr..',
      '.ryyyyr.',
      'rryyyyrr',
      'ggGBBGgg',
      '.bbbbbb.',
      '..oooo..'
    ],
    [
      'RRRRRRRR',
      'PPPPPPPP',
      'YYYYYYYY',
      'GGGGGGGG',
      'BBBBBBBB'
    ]
  ];

  var W = 0, H = 0, dpr = 1;
  var canvas, ctx, shell, hint;
  var raf = 0, lastTs = 0;
  var G = {
    phase: 'idle',          // idle | playing | clear | over
    score: 0, lives: LIVES, maxLives: LIVES,
    stage: 1, combo: 0, maxCombo: 0,
    speedBase: 250, best: 0,
    registered: false, dropCounter: 0, startedAt: 0
  };
  var paddle = { x: 0, y: 0, w: 86, baseW: 86, h: 13 };
  /* v1.7.26 — 손가락이 가리키는 자리. 여기로 '순간이동'하지 않고 부드럽게 따라가요 */
  var paddleTargetX = null;
  var balls = [];
  var bricks = [];
  var items = [];
  var parts = [];
  var texts = [];
  var fx = { wide: 0, fire: 0, double: 0, slow: 0 };
  var geom = { cols: 8, rows: 4, pad: 8, gap: 4, bw: 36, bh: 18, top: 10 };
  var keys = { left: false, right: false };

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function alive() {
    var n = 0;
    for (var i = 0; i < bricks.length; i++) if (bricks[i].alive) n++;
    return n;
  }

  /* ---------------- 초기화 ---------------- */
  function init() {
    canvas = $('bkCanvas');
    shell = $('bkShell');
    hint = $('bkHint');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    G.best = window.Store ? Store.best() : 0;
    measure();
    buildStage(1, true);
    bindInput();
    if (window.ResizeObserver && shell) {
      try { new ResizeObserver(function () { measure(); relayout(); draw(); }).observe(shell); }
      catch (e) { /* noop */ }
    }
    window.addEventListener('resize', function () { measure(); relayout(); draw(); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { lastTs = 0; }
      else if (G.phase === 'playing' && !raf) startLoop();
    });
    updateHud();
    updateIdleNote();
    draw();
  }

  function measure() {
    if (!canvas || !shell) return;
    var r = shell.getBoundingClientRect();
    W = Math.max(220, Math.round(r.width));
    H = Math.max(240, Math.round(r.height));
    dpr = Math.min(2.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paddle.baseW = clamp(W * 0.245, 62, 104);
    paddle.w = effPaddleW();
    paddle.y = H - 30;
    paddle.x = clamp(paddle.x || W / 2, paddle.w / 2, W - paddle.w / 2);
    if (!balls.length) { /* 다음 공은 시작할 때 만들어요 */ }
  }

  function computeGeom(rows, cols) {
    var pad = Math.max(6, Math.round(W * 0.022));
    var gap = Math.max(3, Math.round(W * 0.012));
    var bw = (W - pad * 2 - gap * (cols - 1)) / cols;
    var bh = clamp(bw * 0.5, 15, 32);
    geom = { cols: cols, rows: rows, pad: pad, gap: gap, bw: bw, bh: bh, top: Math.max(6, Math.round(H * 0.02)) };
    return geom;
  }

  function relayout() {
    if (!geom.cols) return;
    computeGeom(geom.rows, geom.cols);
    bricks.forEach(function (b) {
      b.w = geom.bw; b.h = geom.bh;
      b.x = geom.pad + b.col * (geom.bw + geom.gap);
      b.y = geom.top + b.row * (geom.bh + geom.gap);
    });
    items.forEach(function (it) { it.x = clamp(it.x, 14, W - 14); });
    paddle.w = effPaddleW();
    paddle.y = H - 30;
    paddle.x = clamp(paddle.x, paddle.w / 2, W - paddle.w / 2);
  }

  /* ---------------- 스테이지 ---------------- */
  function buildStage(stage, quiet) {
    var layout = LAYOUTS[(Math.max(1, stage) - 1) % LAYOUTS.length];
    var rows = layout.length;
    var cols = 0;
    layout.forEach(function (line) { cols = Math.max(cols, line.length); });
    computeGeom(rows, cols);
    bricks = [];
    for (var r = 0; r < rows; r++) {
      var line = layout[r];
      for (var c = 0; c < cols; c++) {
        var ch = line.charAt(c) || '.';
        if (!ch || ch === '.' || ch === ' ') continue;
        var lower = ch.toLowerCase();
        if (!PALETTE[lower]) continue;
        bricks.push({
          row: r, col: c,
          x: geom.pad + c * (geom.bw + geom.gap),
          y: geom.top + r * (geom.bh + geom.gap),
          w: geom.bw, h: geom.bh,
          color: lower,
          hp: ch === lower ? 1 : 2,
          maxHp: ch === lower ? 1 : 2,
          alive: true, hitAt: 0
        });
      }
    }
    G.stage = Math.max(1, stage);
    G.speedBase = Math.min(430, 246 + (G.stage - 1) * 18);
    G.dropCounter = 0;
    items = [];
    parts = [];
    texts = [];
    fx = { wide: 0, fire: 0, double: 0, slow: 0 };
    paddle.w = effPaddleW();
    paddle.x = clamp(paddle.x || W / 2, paddle.w / 2, W - paddle.w / 2);
    newBall();
    updateHud();
    if (!quiet) {
      if (window.Sfx) Sfx.win();
    }
  }

  function newBall() {
    balls = [{
      x: paddle.x,
      y: paddle.y - 9,
      r: Math.max(6, Math.min(8.5, W * 0.021)),
      vx: 0, vy: 0, stuck: true, dead: false
    }];
    paddle.w = effPaddleW();
    updateHud();
  }

  function effPaddleW() {
    return paddle.baseW * (fx.wide > 0 ? 1.6 : 1);
  }

  function ballSpeedValue() {
    return G.speedBase * (fx.slow > 0 ? 0.78 : 1);
  }

  /* ---------------- 시작 / 끝 ---------------- */
  function start() {
    G.phase = 'playing';
    G.score = 0;
    G.lives = LIVES;
    G.maxLives = LIVES;
    G.combo = 0;
    G.maxCombo = 0;
    G.registered = false;
    G.recordedScore = 0;
    G.flushT = 0;
    G.startedAt = Date.now();
    G.best = window.Store ? Store.best() : 0;
    hideOverlays();
    buildStage(1, true);
    if (hint) hint.classList.remove('is-hidden');
    if (window.GameStats) GameStats.recordPlay();
    if (window.Sfx) Sfx.start();
    updateHud();
    startLoop();
  }

  function toIdle() {
    G.phase = 'idle';
    stopLoop();
    registerScoreOnce();
    buildStage(1, true);
    var ov = $('bkOverlay');
    if (ov) ov.hidden = false;
    var go = $('bkGameover');
    if (go) go.hidden = true;
    var cl = $('bkClear');
    if (cl) cl.hidden = true;
    if (hint) hint.classList.remove('is-hidden');
    updateIdleNote();
    updateHud();
    draw();
  }

  function hideOverlays() {
    ['bkOverlay', 'bkGameover', 'bkClear'].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = true;
    });
  }

  function nextStage() {
    if (G.phase !== 'clear') return;
    var next = G.stage + 1;
    hideOverlays();
    G.phase = 'playing';
    buildStage(next, true);
    if (hint) hint.classList.add('is-hidden');
    updateHud();
    startLoop();
  }

  function stageClear() {
    if (G.phase !== 'playing') return;
    G.phase = 'clear';
    stopLoop();
    var bonus = 200 + G.lives * 50 + G.stage * 40;
    G.score += bonus;
    if (window.Store) Store.setStage(G.stage);
    if (window.GameStats) { GameStats.recordStage(G.stage); GameStats.recordScore(G.score); }
    if (window.Sfx) Sfx.win();
    var t = $('bkClearTitle');
    var s = $('bkClearScore');
    var n = $('bkClearNote');
    if (t) t.textContent = '스테이지 ' + G.stage + ' 클리어!';
    if (s) s.textContent = G.score.toLocaleString('ko-KR') + '점';
    if (n) n.textContent = '보너스 +' + bonus + '점 · 다음 스테이지는 조금 더 빨라요';
    var cl = $('bkClear');
    if (cl) cl.hidden = false;
    var btn = $('bkNextBtn');
    if (btn) btn.textContent = '스테이지 ' + (G.stage + 1) + ' 시작';
    updateHud();
    draw();
  }

  function gameOver() {
    if (G.phase === 'over') return;
    G.phase = 'over';
    stopLoop();
    registerScoreOnce();
    if (window.Store) { Store.setBest(G.score); Store.setStage(G.stage); }
    G.best = window.Store ? Store.best() : Math.max(G.best, G.score);
    if (window.GameStats) { GameStats.recordScore(G.score); GameStats.recordStage(G.stage); }
    if (window.Sfx) Sfx.over();
    var fs = $('bkFinalScore');
    var bn = $('bkBestNote');
    var sn = $('bkStageNote');
    var rp = $('bkResultPlayer');
    var left = window.Store ? Store.remaining() : 0;
    if (fs) fs.textContent = G.score.toLocaleString('ko-KR');
    if (bn) bn.textContent = '최고 기록 ' + Math.max(G.best, G.score).toLocaleString('ko-KR') + '점 · 최고 콤보 x' + Math.max(1, G.maxCombo);
    if (sn) sn.textContent = '스테이지 ' + G.stage + '까지 왔어요';
    if (rp && window.Store) rp.textContent = Store.player();
    var note = $('bkRetryNote');
    if (note) note.textContent = left > 0 ? ('오늘 남은 횟수 ' + left + '회') : '오늘 횟수를 다 썼어요 · 문제를 풀면 +1회';
    var go = $('bkGameover');
    if (go) go.hidden = false;
    if (window.Confetti && G.score > 0) window.Confetti(22);
    updateHud();
    draw();
  }

  function registerScoreOnce() {
    if (G.registered) return;
    G.registered = true;
    if (G.score > 0 && window.App && App.registerScore) App.registerScore('brick', G.score);
  }

  /* ---------------- 입력 ---------------- */
  function bindInput() {
    function px(e) {
      var r = canvas.getBoundingClientRect();
      return clamp(e.clientX - r.left, 0, W);
    }
    function aim(e) {
      paddleTargetX = px(e);
      /* 놀이 중이 아니면(시작 전)에는 바로 자리를 잡아도 괜찮아요 */
      if (G.phase !== 'playing') { movePaddle(paddleTargetX); paddleTargetX = null; }
    }
    canvas.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
      aim(e);
      if (G.phase === 'playing' && balls.some(function (b) { return b.stuck; })) launch();
    }, { passive: false });
    canvas.addEventListener('pointermove', function (e) {
      if (G.phase !== 'playing') return;
      aim(e);
    }, { passive: true });
    canvas.addEventListener('pointercancel', function () { });
    canvas.addEventListener('pointerup', function (e) {
      if (hint) hint.classList.add('is-hidden');
    });
    document.addEventListener('keydown', function (e) {
      if (G.phase !== 'playing') return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { keys.left = true; e.preventDefault(); }
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { keys.right = true; e.preventDefault(); }
      else if (e.key === ' ' || e.key === 'Enter') {
        if (balls.some(function (b) { return b.stuck; })) { launch(); e.preventDefault(); }
      }
    });
    document.addEventListener('keyup', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
    });
  }

  function movePaddle(x) {
    paddle.w = effPaddleW();
    paddle.x = clamp(x, paddle.w / 2, W - paddle.w / 2);
    if (G.phase !== 'playing') draw();
  }

  function launch() {
    var b = balls[0];
    if (!b || !b.stuck) return;
    var ang = rand(-0.42, 0.42);
    var sp = ballSpeedValue();
    b.stuck = false;
    b.vx = Math.sin(ang) * sp;
    b.vy = -Math.cos(ang) * sp;
    b.y = paddle.y - b.r - 1;
    if (hint) hint.classList.add('is-hidden');
    if (window.Sfx) Sfx.pop();
  }

  /* ---------------- 루프 ---------------- */
  function startLoop() {
    if (raf) return;
    lastTs = 0;
    raf = requestAnimationFrame(loop);
  }
  function stopLoop() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    lastTs = 0;
  }
  function loop(ts) {
    if (!lastTs) lastTs = ts;
    var dt = Math.min(48, ts - lastTs);
    lastTs = ts;
    if (G.phase !== 'playing') { raf = 0; draw(); return; }
    update(dt / 1000);
    draw();
    if (G.phase !== 'playing') { raf = 0; updateHud(); return; }
    raf = requestAnimationFrame(loop);
  }

  function update(dt) {
    /* 효과 시간 */
    ['wide', 'fire', 'double', 'slow'].forEach(function (k) {
      if (fx[k] > 0) fx[k] = Math.max(0, fx[k] - dt * 1000);
    });
    if (fx.wide === 0) paddle.w = Math.max(paddle.baseW, paddle.w - 320 * dt);
    else paddle.w = effPaddleW();
    paddle.w = Math.max(paddle.baseW, paddle.w);

    /* 패들 — 키보드는 그대로, 손가락은 최고 속도 + 부드러운 감속으로 따라가요 */
    if (keys.left || keys.right) {
      paddleTargetX = null;                       /* 키를 쓰면 손가락 목표는 놓아요 */
      if (keys.left) paddle.x -= 420 * dt;
      if (keys.right) paddle.x += 420 * dt;
    } else if (paddleTargetX != null) {
      var vmax = Math.max(520, W * 2.5);          /* 초당 화면 폭의 2.5배까지만 */
      var want = (paddleTargetX - paddle.x) * 13; /* 가까워질수록 천천히 (감속) */
      want = clamp(want, -vmax, vmax);
      var step = want * dt;
      if (Math.abs(paddleTargetX - paddle.x) <= Math.abs(step)) paddle.x = paddleTargetX;
      else paddle.x += step;
    }
    paddle.x = clamp(paddle.x, paddle.w / 2, W - paddle.w / 2);

    /* 공 — 잘게 나눠 충돌을 놓치지 않게 */
    var steps = Math.max(1, Math.ceil(dt / 0.008));
    var sdt = dt / steps;
    for (var s = 0; s < steps; s++) {
      for (var i = 0; i < balls.length; i++) {
        if (!balls[i].dead) stepBall(balls[i], sdt);
      }
    }
    var before = balls.length;
    balls = balls.filter(function (b) { return !b.dead; });
    if (before !== balls.length && !balls.length) {
      loseLife();
      if (G.phase !== 'playing') return;
    }

    /* 아이템 */
    for (var j = items.length - 1; j >= 0; j--) {
      var it = items[j];
      it.y += it.vy * dt;
      it.t = (it.t || 0) + dt;
      if (it.y > H + 20) { items.splice(j, 1); continue; }
      if (it.y + it.h / 2 >= paddle.y && it.y - it.h / 2 <= paddle.y + paddle.h &&
        Math.abs(it.x - paddle.x) <= paddle.w / 2 + it.w / 2) {
        applyItem(it.type);
        items.splice(j, 1);
      }
    }

    /* 점수는 놀이 중에도 2초에 한 번 가족 기록에 올려요 (엄마·아빠 폰에서 바로 보이게) */
    G.flushT = (G.flushT || 0) + dt * 1000;
    if (G.flushT > 900) {
      G.flushT = 0;
      if (G.score > (G.recordedScore || 0)) {
        G.recordedScore = G.score;
        if (window.GameStats) GameStats.recordScore(G.score);
        if (window.Store) Store.setBest(G.score);
        G.best = Math.max(G.best, G.score);
      }
    }

    /* 조각·글자 */
    for (var p = parts.length - 1; p >= 0; p--) {
      var pt = parts[p];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 420 * dt;
      pt.life -= dt;
      if (pt.life <= 0) parts.splice(p, 1);
    }
    for (var t = texts.length - 1; t >= 0; t--) {
      var tx = texts[t];
      tx.y -= 34 * dt;
      tx.life -= dt;
      if (tx.life <= 0) texts.splice(t, 1);
    }
    updateHud();
  }

  function stepBall(b, dt) {
    if (b.stuck) {
      b.x = paddle.x;
      b.y = paddle.y - b.r - 2;
      return;
    }
    var sp = ballSpeedValue();
    var len = Math.sqrt(b.vx * b.vx + b.vy * b.vy) || 1;
    b.vx = (b.vx / len) * sp;
    b.vy = (b.vy / len) * sp;
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    if (b.x - b.r < 0) { b.x = b.r; b.vx = Math.abs(b.vx); }
    if (b.x + b.r > W) { b.x = W - b.r; b.vx = -Math.abs(b.vx); }
    if (b.y - b.r < 0) { b.y = b.r; b.vy = Math.abs(b.vy); }

    /* 패들 */
    if (b.vy > 0 && b.y + b.r >= paddle.y && b.y - b.r <= paddle.y + paddle.h &&
      Math.abs(b.x - paddle.x) <= paddle.w / 2 + b.r) {
      bouncePaddle(b);
    }

    /* 벽돌 */
    collideBricks(b);

    if (b.y - b.r > H + 12) b.dead = true;
  }

  function bouncePaddle(b) {
    var rel = clamp((b.x - paddle.x) / (paddle.w / 2), -1, 1);
    var ang = rel * 1.02;
    var sp = ballSpeedValue();
    b.vx = Math.sin(ang) * sp;
    b.vy = -Math.cos(ang) * sp;
    b.y = paddle.y - b.r - 0.5;
    G.combo = 0;
    if (window.Sfx) Sfx.block();
    updateHud();
  }

  function collideBricks(b) {
    for (var i = 0; i < bricks.length; i++) {
      var br = bricks[i];
      if (!br.alive) continue;
      var nx = clamp(b.x, br.x, br.x + br.w);
      var ny = clamp(b.y, br.y, br.y + br.h);
      var dx = b.x - nx;
      var dy = b.y - ny;
      if (dx * dx + dy * dy > b.r * b.r) continue;
      var fire = fx.fire > 0;
      if (!fire) {
        if (Math.abs(dx) > Math.abs(dy)) {
          b.vx = dx >= 0 ? Math.abs(b.vx) : -Math.abs(b.vx);
          b.x = clamp(dx >= 0 ? br.x + br.w + b.r + 0.2 : br.x - b.r - 0.2, b.r, W - b.r);
        } else {
          b.vy = dy >= 0 ? Math.abs(b.vy) : -Math.abs(b.vy);
          b.y = clamp(dy >= 0 ? br.y + br.h + b.r + 0.2 : br.y - b.r - 0.2, b.r, H);
        }
      }
      damageBrick(br);
      if (!fire) break;
    }
  }

  function damageBrick(br) {
    br.hp -= 1;
    br.hitAt = performance.now();
    if (br.hp > 0) {
      if (window.Sfx) Sfx.tap();
      sparks(br, 3, '#fff5e6');
      return;
    }
    br.alive = false;
    G.combo += 1;
    G.maxCombo = Math.max(G.maxCombo, G.combo);
    var mult = 1 + Math.min(9, G.combo - 1) * 0.2;
    var base = br.maxHp > 1 ? 20 : 10;
    var val = Math.round(base * mult * (fx.double > 0 ? 2 : 1));
    G.score += val;
    texts.push({ x: br.x + br.w / 2, y: br.y + br.h / 2, text: '+' + val, life: 0.75, color: '#2c7c55' });
    sparks(br, 8, PALETTE[br.color].deep);
    if (window.Sfx) Sfx.blast(1, Math.min(5, G.combo));
    maybeDrop(br);
    updateHud();
    if (alive() === 0) stageClear();
  }

  function sparks(br, n, color) {
    for (var i = 0; i < n; i++) {
      parts.push({
        x: br.x + br.w / 2, y: br.y + br.h / 2,
        vx: rand(-90, 90), vy: rand(-130, 40),
        r: rand(1.6, 3.4), color: color || '#fff', life: rand(0.28, 0.6), max: 0.6
      });
    }
  }

  function maybeDrop(br) {
    G.dropCounter += 1;
    if (Math.random() > 0.15 && G.dropCounter % 7 !== 0) return;
    var type = pick(ITEM_TYPES);
    items.push({ type: type.key, x: br.x + br.w / 2, y: br.y + br.h / 2, w: 30, h: 20, vy: 104, t: 0 });
    if (window.Sfx) Sfx.pop();
  }

  function applyItem(type) {
    var meta = ITEM_TYPES.filter(function (t) { return t.key === type; })[0];
    var label = meta ? meta.name : '아이템';
    if (type === 'wide') {
      fx.wide = 12000;
      paddle.w = effPaddleW();
      paddle.x = clamp(paddle.x, paddle.w / 2, W - paddle.w / 2);
    } else if (type === 'multi') {
      var src = balls[0];
      if (src) {
        var base = Math.atan2(src.vy || -1, src.vx || 0);
        for (var i = 0; i < 2 && balls.length < MAX_BALLS; i++) {
          var ang = base + (i === 0 ? 0.5 : -0.5);
          var sp = ballSpeedValue();
          balls.push({ x: src.x, y: src.y, r: src.r, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, stuck: false, dead: false });
        }
      }
    } else if (type === 'fire') {
      fx.fire = 8000;
    } else if (type === 'double') {
      fx.double = 10000;
    } else if (type === 'slow') {
      fx.slow = 9000;
    }
    texts.push({ x: paddle.x, y: paddle.y - 26, text: label + '!', life: 1.1, color: '#7a4c86' });
    if (window.Sfx) Sfx.charge();
    if (window.Toast) Toast(meta ? meta.emoji + ' ' + label + '!' : label, 1200);
    updateHud();
  }

  function loseLife() {
    G.lives = Math.max(0, G.lives - 1);
    G.combo = 0;
    if (window.Sfx) Sfx.drop();
    if (G.lives <= 0) {
      gameOver();
      return;
    }
    fx = { wide: 0, fire: 0, double: 0, slow: 0 };
    if (window.GameStats && G.score > (G.recordedScore || 0)) {
      G.recordedScore = G.score;
      GameStats.recordScore(G.score);
      if (window.Store) Store.setBest(G.score);
    }
    newBall();
    if (hint) hint.classList.remove('is-hidden');
    updateHud();
  }

  /* ---------------- HUD ---------------- */
  function updateHud() {
    var s = $('bkScore');
    var c = $('bkCombo');
    var l = $('bkLives');
    var b = $('bkBest');
    var st = $('bkStage');
    if (s) s.textContent = G.score.toLocaleString('ko-KR');
    if (c) c.textContent = 'x' + Math.max(1, Math.min(10, G.combo));
    if (l) {
      var hearts = '';
      for (var i = 0; i < G.maxLives; i++) hearts += i < G.lives ? '❤️' : '🖤';
      l.textContent = hearts;
    }
    if (b) b.textContent = Math.max(G.best, G.score).toLocaleString('ko-KR');
    if (st) st.textContent = String(G.stage);
  }

  function updateIdleNote() {
    var left = window.Store ? Store.remaining() : 0;
    var n = $('bkOverlayNote');
    if (n) n.textContent = left > 0 ? ('오늘 남은 횟수 ' + left + '회') : '오늘 횟수를 다 썼어요 · 문제를 풀면 +1회';
  }

  /* ---------------- 그리기 ---------------- */
  function roundRect(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  var WASH = [
    [0.16, 0.16, '#ffe4cd'], [0.86, 0.10, '#e2effc'], [0.74, 0.52, '#e6f6e8'],
    [0.20, 0.64, '#fff2d6'], [0.52, 0.34, '#f5ecff'], [0.90, 0.86, '#ffe9ef']
  ];

  /* 수채화 번짐 — 놀이판이 허전하지 않게 아주 옅은 파스텔 물감 자국 */
  function drawWash() {
    var rad = Math.max(W, H) * 0.34;
    WASH.forEach(function (sp) {
      var g = ctx.createRadialGradient(sp[0] * W, sp[1] * H, rad * 0.05, sp[0] * W, sp[1] * H, rad);
      g.addColorStop(0, sp[2]);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    });
  }

  function draw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    drawWash();
    drawBricks();
    drawItems();
    drawPaddle();
    drawBalls();
    drawParts();
    drawTexts();
    drawGuide();
  }

  function drawBricks() {
    var fs = Math.max(11, Math.round(geom.bh * 0.66));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (var i = 0; i < bricks.length; i++) {
      var br = bricks[i];
      if (!br.alive) continue;
      var p = PALETTE[br.color] || PALETTE.r;
      var rad = Math.min(9, br.h * 0.36);
      ctx.fillStyle = 'rgba(170,125,80,.10)';
      roundRect(br.x + 0.5, br.y + 2, br.w, br.h, rad);
      ctx.fill();
      var grd = ctx.createLinearGradient(0, br.y, 0, br.y + br.h);
      grd.addColorStop(0, 'rgba(255,255,255,.72)');
      grd.addColorStop(0.5, p.fill);
      grd.addColorStop(1, p.fill);
      ctx.fillStyle = grd;
      roundRect(br.x, br.y, br.w, br.h, rad);
      ctx.fill();
      ctx.strokeStyle = p.deep;
      ctx.lineWidth = br.maxHp > 1 ? 2 : 1.2;
      roundRect(br.x + 0.6, br.y + 0.6, br.w - 1.2, br.h - 1.2, rad);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.5)';
      roundRect(br.x + 2.5, br.y + 2, br.w - 5, Math.max(2, br.h * 0.2), 2);
      ctx.fill();
      if (br.maxHp > 1) {
        ctx.fillStyle = 'rgba(255,255,255,.85)';
        ctx.beginPath();
        ctx.arc(br.x + br.w - 5, br.y + 5, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
      if (fs >= 9) {
        ctx.font = fs + 'px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
        ctx.globalAlpha = 1;
        ctx.fillText(p.emoji, br.x + br.w / 2, br.y + br.h / 2 + 1);
        ctx.globalAlpha = 1;
      }
    }
  }

  function drawPaddle() {
    var x = paddle.x - paddle.w / 2;
    var y = paddle.y;
    var g = ctx.createLinearGradient(0, y, 0, y + paddle.h);
    g.addColorStop(0, '#fffaf0');
    g.addColorStop(0.55, '#ffe6bd');
    g.addColorStop(1, '#f7c992');
    ctx.save();
    ctx.shadowColor = 'rgba(190,130,60,.28)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = g;
    roundRect(x, y, paddle.w, paddle.h, paddle.h / 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = fx.wide > 0 ? '#e2a45a' : '#e8c191';
    ctx.lineWidth = fx.wide > 0 ? 2 : 1.2;
    roundRect(x + 0.5, y + 0.5, paddle.w - 1, paddle.h - 1, paddle.h / 2);
    ctx.stroke();
    /* 작은 손잡이 점 */
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    for (var i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.arc(paddle.x + i * 10, y + paddle.h / 2, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawItems() {
    items.forEach(function (it) {
      var meta = ITEM_TYPES.filter(function (t) { return t.key === it.type; })[0] || ITEM_TYPES[0];
      var bob = Math.sin((it.t || 0) * 6) * 1.6;
      ctx.save();
      ctx.translate(it.x, it.y + bob);
      ctx.shadowColor = 'rgba(140,100,60,.25)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = meta.color;
      roundRect(-it.w / 2, -it.h / 2, it.w, it.h, it.h / 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = meta.deep;
      ctx.lineWidth = 1.4;
      roundRect(it.x - it.w / 2, it.y - it.h / 2 + bob, it.w, it.h, it.h / 2);
      ctx.stroke();
      ctx.font = '11px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(meta.emoji, it.x, it.y + bob + 0.5);
    });
  }

  function drawBalls() {
    balls.forEach(function (b) {
      var fire = fx.fire > 0;
      var g = ctx.createRadialGradient(b.x - b.r * 0.3, b.y - b.r * 0.3, b.r * 0.2, b.x, b.y, b.r);
      if (fire) {
        g.addColorStop(0, '#fff6df');
        g.addColorStop(0.5, '#ffc86b');
        g.addColorStop(1, '#f0784a');
      } else {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.55, '#fff2d6');
        g.addColorStop(1, '#ffcf8f');
      }
      ctx.save();
      ctx.shadowColor = fire ? 'rgba(240,110,60,.55)' : 'rgba(200,150,90,.35)';
      ctx.shadowBlur = fire ? 14 : 6;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  function drawParts() {
    parts.forEach(function (p) {
      ctx.globalAlpha = Math.max(0, p.life / (p.max || 0.6));
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    });
  }

  function drawTexts() {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    texts.forEach(function (t) {
      ctx.globalAlpha = Math.max(0, Math.min(1, t.life / 0.6));
      ctx.fillStyle = t.color || '#2c7c55';
      ctx.font = '700 13px "Jua","Apple SD Gothic Neo",system-ui,sans-serif';
      ctx.fillText(t.text, t.x, t.y);
      ctx.globalAlpha = 1;
    });
  }

  function drawGuide() {
    var b = balls[0];
    if (!b || !b.stuck || G.phase !== 'playing') return;
    ctx.save();
    ctx.strokeStyle = 'rgba(120,150,180,.35)';
    ctx.lineWidth = 2;
    if (ctx.setLineDash) ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y - b.r - 3);
    ctx.lineTo(b.x, b.y - b.r - 60);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- 검사·디버그용 ---------------- */
  function state() {
    return {
      phase: G.phase, score: G.score, lives: G.lives, stage: G.stage,
      combo: G.combo, maxCombo: G.maxCombo, best: G.best,
      playing: G.phase === 'playing',
      paddle: { x: Math.round(paddle.x), w: Math.round(paddle.w), y: Math.round(paddle.y) },
      paddleTarget: paddleTargetX == null ? null : Math.round(paddleTargetX),
      balls: balls.map(function (b) {
        return { x: Math.round(b.x), y: Math.round(b.y), r: Math.round(b.r), stuck: !!b.stuck, vx: Math.round(b.vx), vy: Math.round(b.vy) };
      }),
      bricksTotal: bricks.length,
      bricksAlive: alive(),
      items: items.map(function (it) { return { type: it.type, x: Math.round(it.x), y: Math.round(it.y) }; }),
      fx: { wide: Math.round(fx.wide), fire: Math.round(fx.fire), double: Math.round(fx.double), slow: Math.round(fx.slow) },
      speed: Math.round(ballSpeedValue()),
      W: W, H: H,
      canvas: { w: canvas ? canvas.clientWidth : 0, h: canvas ? canvas.clientHeight : 0 },
      itemTypes: ITEM_TYPES.map(function (t) { return t.key; })
    };
  }

  window.BrickGame = {
    init: init,
    start: start,
    toIdle: toIdle,
    nextStage: nextStage,
    updateIdleNote: updateIdleNote,
    state: state,
    /* 검사용 */
    _state: state,
    _launch: function () { launch(); return state(); },
    _movePaddle: function (x) { movePaddle(Number(x) || 0); return state(); },
    _advance: function (ms) {
      var left = Math.max(0, Number(ms) || 0);
      while (left > 0 && G.phase === 'playing') {
        var dt = Math.min(16, left) / 1000;
        update(dt);
        left -= 16;
      }
      draw();
      return state();
    },
    _spawnItem: function (type) {
      var t = ITEM_TYPES.filter(function (x) { return x.key === type; })[0];
      if (!t) return null;
      items.push({ type: t.key, x: paddle.x, y: paddle.y - 110, w: 30, h: 20, vy: 160, t: 0 });
      return state();
    },
    _dropItemHere: function (type) {
      var t = ITEM_TYPES.filter(function (x) { return x.key === type; })[0];
      if (!t) return null;
      items.push({ type: t.key, x: paddle.x, y: paddle.y - 16, w: 30, h: 20, vy: 40, t: 0 });
      return state();
    },
    _bricks: function () {
      return bricks.map(function (b) {
        return { row: b.row, col: b.col, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), hp: b.hp, alive: b.alive };
      });
    },
    _clearStage: function () {
      bricks.forEach(function (b) { b.alive = false; });
      stageClear();
      return state();
    },
    _loseLife: function () {
      balls.forEach(function (b) { b.dead = true; });
      balls = [];
      loseLife();
      return state();
    },
    _itemMeta: function () { return ITEM_TYPES.map(function (t) { return { key: t.key, name: t.name, emoji: t.emoji }; }); },
    _geom: function () { return geom; }
  };
})();
