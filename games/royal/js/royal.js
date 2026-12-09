/* ============================================================
   👑 코아 킹덤 — 8×8 3매치 퍼즐 엔진
   - 스와이프 / 탭-탭 교환, 매치 안 되면 부드럽게 원위치
   - 4개 → 로켓, L·T → 폭탄, 2×2 정사각형 → 🚁 프로펠러, 5개 → 무지개
   - 프로펠러는 목표(얼음·상자·모을 보석)를 향해 곡선으로 날아가 터뜨린다
   - 라운드마다 다른 미션: 보석 모으기 · ❄️ 얼음 · 📦 나무 상자 · 🥚 황금알 · 🚀 특수 블록
   - 부드러운 모션: 가속 낙하 + 착지 스쿼시, 소거 팝, 로켓 빔, 폭탄 충격파, 프로펠러 비행
   ============================================================ */
(function () {
  'use strict';

  var ROWS = 8, COLS = 8;
  var BASE = 60;               // 보석 하나 점수
  var CASCADE_MAX = 5;         // 콤보 배수 상한
  var HINT_DELAY = 3600;       // 힌트까지 조용한 시간
  var SWAP_MS = 195;           // 스왑 애니메이션 (부드러운 easeInOutCubic)
  var HINT_TEXT = '보석·황금알을 밀거나 두 번 눌러 바꿔요 · 특수 블록은 한 번 누르면 발동!';
  var EASE_SWAP = 'cubic-bezier(0.645, 0.045, 0.355, 1)';   // easeInOutCubic
  var EASE_OUT = 'cubic-bezier(0.215, 0.61, 0.355, 1)';     // easeOutCubic
  var EASE_SOFT = EASE_OUT;
  var EASE_BACK = 'cubic-bezier(0.34, 1.28, 0.5, 1)';

  /* ============================================================
     미션 · 레벨
     ============================================================ */
  function cellsWhere(fn) {
    var out = [];
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) if (fn(r, c)) out.push([r, c]);
    }
    return out;
  }

  var PATTERNS = {
    /** 중앙 십자 */
    cross: function () {
      return cellsWhere(function (r, c) {
        return (r >= 3 && r <= 4 && c >= 1 && c <= 6) || (c >= 3 && c <= 4 && r >= 1 && r <= 6);
      });
    },
    /** 네 모서리 2×2 */
    corners: function () {
      return cellsWhere(function (r, c) { return (r < 2 || r > 5) && (c < 2 || c > 5); });
    },
    /** 대각선 X */
    diagonal: function () {
      return cellsWhere(function (r, c) { return r === c || r + c === 7; });
    },
    /** 아래 두 줄 */
    bottom: function () {
      return cellsWhere(function (r) { return r >= 6; });
    },
    /** 가운데 체크무늬 */
    checker: function () {
      return cellsWhere(function (r, c) { return (r + c) % 2 === 0 && r >= 2 && r <= 5; });
    },
    /** 가운데 고리 */
    ring: function () {
      return cellsWhere(function (r, c) {
        return r >= 2 && r <= 5 && c >= 2 && c <= 5 && (r === 2 || r === 5 || c === 2 || c === 5);
      });
    },
    /** 세로 줄무늬 */
    stripes: function () {
      return cellsWhere(function (r, c) { return c % 3 === 1 && r >= 2 && r <= 6; });
    },
    /** 위쪽 띠 */
    topband: function () {
      return cellsWhere(function (r) { return r >= 1 && r <= 2; });
    },
    /** 모래시계 */
    hourglass: function () {
      return cellsWhere(function (r, c) {
        return (r <= 2 && Math.abs(c - 3.5) <= 2 - r) || (r >= 5 && Math.abs(c - 3.5) <= r - 5);
      });
    },
    /** 아래 모서리 + 가운데 한 점 */
    lowcorners: function () {
      return cellsWhere(function (r, c) {
        return (r >= 6 && (c <= 1 || c >= 6)) || (r === 4 && (c === 3 || c === 4));
      });
    }
  };

  /* ---------- 배치 무작위화 ----------
     예전에는 레벨마다 salt 가 고정이라 판을 새로 깔아도 미션(얼음·상자·황금알)이
     늘 같은 자리에 나왔다. 이제 판을 만들 때마다 8가지 회전·뒤집기 중 하나를
     고르고 시작점도 무작위로 돌려서, 모양은 알아보되 자리는 매 판 달라진다. */
  var DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  var TRANSFORMS = [
    function (r, c) { return [r, c]; },
    function (r, c) { return [ROWS - 1 - r, c]; },
    function (r, c) { return [r, COLS - 1 - c]; },
    function (r, c) { return [ROWS - 1 - r, COLS - 1 - c]; },
    function (r, c) { return [c, r]; },
    function (r, c) { return [COLS - 1 - c, ROWS - 1 - r]; },
    function (r, c) { return [c, ROWS - 1 - r]; },
    function (r, c) { return [COLS - 1 - c, r]; }
  ];

  function shuffleList(list) {
    var a = (list || []).slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = rnd(i + 1);
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /** 패턴에서 n칸 고르기 — 매번 다른 방향·다른 시작점 */
  function pat(name, n, salt) {
    var base = (PATTERNS[name] || PATTERNS.bottom)();
    var tf = TRANSFORMS[rnd(TRANSFORMS.length)];
    var cells = uniqCells(base.map(function (p) { return tf(p[0], p[1]); }));
    if (!cells.length) cells = uniqCells(base);
    var start = rnd(Math.max(1, cells.length));
    cells = cells.slice(start).concat(cells.slice(0, start));
    var out = cells.slice(0, Math.min(n, cells.length));
    /* 패턴 칸이 모자라면 옆 칸으로 자연스럽게 늘린다 */
    var guard = 0;
    while (out.length < n && guard++ < 160) {
      var from = out[rnd(out.length)];
      var d = DIRS4[rnd(4)];
      var nr = from[0] + d[0], nc = from[1] + d[1];
      if (!inB(nr, nc)) continue;
      var dup = false;
      for (var i = 0; i < out.length; i++) if (out[i][0] === nr && out[i][1] === nc) { dup = true; break; }
      if (dup) continue;
      out.push([nr, nc]);
    }
    return shuffleList(out);
  }

  /** 걸러 낸 뒤 칸 수가 모자라면 조건에 맞는 다른 칸으로 채운다 */
  function fillCells(list, want, ok) {
    var out = uniqCells(list);
    var guard = 0;
    while (out.length < want && guard++ < 220) {
      var r = rnd(ROWS), c = rnd(COLS);
      if (!ok(r, c)) continue;
      var dup = false;
      for (var i = 0; i < out.length; i++) if (out[i][0] === r && out[i][1] === c) { dup = true; break; }
      if (dup) continue;
      out.push([r, c]);
    }
    return out;
  }

  function uniqCells(list) {
    var seen = {};
    var out = [];
    (list || []).forEach(function (p) {
      if (!p || !inB(p[0], p[1])) return;
      var k = keyOf(p[0], p[1]);
      if (seen[k]) return;
      seen[k] = true;
      out.push([p[0], p[1]]);
    });
    return out;
  }

  /* 레벨 표는 판을 깔 때마다 새로 만든다 — pat() 이 그때그때 다른 자리를 굴리도록 */
  var LEVEL_COUNT = 15;
  function levelTable() {
    return [
    /* v1.7.46 — 얼음 고정·알 5수 규칙으로 판이 굳는 느낌이 없게 목표를 조금 낮췄다(이동 수는 그대로) */
    { name: '하트 모으기', moves: 25, score: 1100, goals: [{ k: 'gem', t: 0, n: 12 }] },
    { name: '별과 물방울', moves: 24, score: 1400, goals: [{ k: 'gem', t: 2, n: 8 }, { k: 'gem', t: 1, n: 8 }] },
    { name: '나무 상자 부수기', moves: 24, score: 1400, goals: [{ k: 'crate' }, { k: 'gem', t: 3, n: 8 }], crates: pat('bottom', 4, 0) },
    { name: '얼음 판 깨기', moves: 23, score: 1500, goals: [{ k: 'ice' }, { k: 'gem', t: 4, n: 8 }], ice: pat('checker', 1, 0) },
    {
      /* v1.7.46 — 23수에 상자·얼음·보석 셋은 빡빡해 상자 6→4 · 얼음 6→4 · 보석 10→8 */
      name: '얼음과 상자', moves: 23, score: 1600,
      goals: [{ k: 'crate' }, { k: 'ice' }],              /* 이름 그대로 '얼음과 상자' 두 목표로 */
      crates: pat('corners', 4, 1), ice: pat('cross', 2, 3)
    },
    {
      name: '세 색 창고', moves: 22, score: 1700,
      goals: [{ k: 'gem', t: 0, n: 7 }, { k: 'gem', t: 2, n: 7 }, { k: 'gem', t: 4, n: 7 }],
      ice: pat('stripes', 8, 2)
    },
    {
      name: '황금알을 내려요', moves: 24, score: 1600,
      goals: [{ k: 'egg', n: 1 }, { k: 'gem', t: 1, n: 8 }],   /* v1.7.46 — 보석 10→8 */
      eggs: [[5, 3]], crates: pat('bottom', 4, 4)
    },
    {
      name: '프로펠러 학교', moves: 24, score: 1700,
      goals: [{ k: 'special', s: 'propeller', n: 2 }, { k: 'gem', t: 3, n: 6 }]
    },
    {
      /* v1.7.46 — 얼음 고정·알 5수 규칙 뒤에도 아이들이 3수 이상 남기고 깨도록 상자 8→6 */
      name: '상자 미로', moves: 23, score: 1800,
      goals: [{ k: 'crate' }, { k: 'ice' }],
      crates: pat('diagonal', 4, 1), ice: pat('ring', 2, 0)
    },
    {
      name: '보물 두 개', moves: 24, score: 1700,
      goals: [{ k: 'egg', n: 2 }, { k: 'gem', t: 0, n: 6 }],   /* v1.7.46 — 8→6 (아이들 난이도) */
      eggs: [[5, 2], [5, 6]], crates: pat('corners', 4, 6)      /* v1.7.46 — 알을 바닥 쪽으로 4→5행 */
    },
    {
      /* v1.7.45 — L·T 폭탄 '만들기' 미션을 없애고, 로열킹덤식 '특수 블록 발동' 미션으로 */
      name: '얼음 폭풍', moves: 24, score: 1900,
      goals: [{ k: 'ice' }, { k: 'specialUse', n: 1 }],     /* v1.7.46 — 특수 발동 2→1 */
      ice: pat('checker', 2, 1)                                  /* v1.7.46 — 7→2 */
    },
    {
      name: '로켓 두 발', moves: 22, score: 1900,
      goals: [{ k: 'special', s: 'rocket', n: 2 }, { k: 'gem', t: 2, n: 6 }],
      crates: pat('stripes', 5, 2)
    },
    {
      /* v1.7.46 — 알이 스스로 아래를 비키는 데 5수가 걸려 상자 6→4 · 보석 8→6 */
      name: '황금알과 상자', moves: 22, score: 2000,
      goals: [{ k: 'egg', n: 1 }, { k: 'crate' }, { k: 'gem', t: 4, n: 4 }],
      eggs: [[5, 4]], crates: pat('bottom', 2, 2)                /* v1.7.46 — 알 1개(5행), 상자 2 */
    },
    {
      /* v1.7.46 — 19수에 세 가지 목표는 아이들에게 빡빡해 보석 목표를 빼고 얼음 2 · 상자 2로 */
      name: '얼음 성벽', moves: 19, score: 2100,
      goals: [{ k: 'ice' }, { k: 'crate' }],
      ice: [[4, 4]], crates: pat('bottom', 1, 3)                  /* 19수 — 얼음 가운데 1칸 · 상자 1개 */
    },
    {
      name: '왕관 보물 찾기', moves: 24, score: 2100,
      goals: [{ k: 'egg', n: 2 }, { k: 'specialUse', n: 1 }, { k: 'gem', t: 5, n: 3 }],
      eggs: [[5, 3], [5, 5]], ice: pat('diagonal', 3, 2)       /* v1.7.46 — 4→5행, 얼음 4→3 */
    }
    ];
  }

  var GEN_PATS = ['cross', 'corners', 'diagonal', 'bottom', 'checker', 'ring', 'stripes', 'hourglass', 'lowcorners'];
  var GEN_NAMES = ['얼음 창고', '상자 마을', '황금알 여행', '특수 공방', '왕관 광산'];
  var PAT_LABEL = {
    cross: '십자', corners: '네 모서리', diagonal: '대각선', bottom: '아래줄', checker: '체크',
    ring: '고리', stripes: '줄무늬', hourglass: '모래시계', lowcorners: '모서리'
  };

  /** 16레벨 이후 — 미션 템플릿 5종 × 배치 패턴이 겹치지 않게 돌아간다 */
  function generatedLevel(n) {
    var k = n - LEVEL_COUNT - 1;              // 0부터
    var kind = k % 5;
    var p1 = GEN_PATS[(k * 2) % GEN_PATS.length];
    var p2 = GEN_PATS[(k * 2 + 3) % GEN_PATS.length];
    var c1 = (k * 2) % 6, c2 = (c1 + 2) % 6, c3 = (c1 + 4) % 6;
    var moves = Math.max(18, 22 - Math.floor(k / 5));
    var score = 1900 + k * 90;
    var extra = Math.floor(k / 5);
    var suffix = ' · ' + (PAT_LABEL[p1] || '무늬');
    if (kind === 0) {
      return {
        name: GEN_NAMES[0] + suffix, moves: moves, score: score,
        goals: [{ k: 'ice' }, { k: 'gem', t: c1, n: 9 }, { k: 'gem', t: c2, n: 8 }],
        ice: pat(p1, 3 + Math.min(2, extra * 2), k)
      };
    }
    if (kind === 1) {
      return {
        name: GEN_NAMES[1] + ' · ' + (PAT_LABEL[p2] || '무늬'), moves: moves, score: score,
        goals: [{ k: 'crate' }, { k: 'gem', t: c2, n: 9 }, { k: 'specialUse', n: 2 }],
        crates: pat(p2, 6 + Math.min(4, extra), k)
      };
    }
    if (kind === 2) {
      return {
        name: GEN_NAMES[2] + suffix, moves: moves + 3, score: score,
        goals: [{ k: 'egg', n: 2 }, { k: 'ice' }, { k: 'gem', t: c3, n: 8 }],
        eggs: (function () {                         /* v1.7.46 — 알 시작을 5행으로, 두 알이 같은 칸이 되지 않게 */
          var e1 = 2 + (k % 4), e2 = 4 + (k % 3);
          if (e2 === e1) e2 = Math.min(COLS - 2, e1 + 1);
          return [[5, e1], [5, e2]];
        })(),
        ice: pat(p1, 3 + Math.min(2, extra), k + 1)
      };
    }
    if (kind === 3) {
      /* v1.7.45 — 폭탄(L·T) '만들기' 대신 특수 블록 '발동' 미션 */
      return {
        name: GEN_NAMES[3] + ' · ' + (PAT_LABEL[p2] || '무늬'), moves: moves, score: score,
        goals: [{ k: 'specialUse', n: 2 + (extra > 1 ? 1 : 0) }, { k: 'gem', t: c1, n: 8 }, { k: 'gem', t: c2, n: 8 }],
        crates: pat(p2, 5, k)
      };
    }
    return {
      name: GEN_NAMES[4] + suffix, moves: moves + 2, score: score,
      goals: [{ k: 'egg', n: 2 }, { k: 'crate' }, { k: 'ice' }, { k: 'gem', t: c1, n: 8 }],
      eggs: [[5, 3], [5, 5]],                               /* v1.7.46 — 알 시작을 5행으로 */
      crates: pat(p2, 5, k + 2),
      ice: pat(p1, 3, k + 3)
    };
  }

  function cloneGoals(list) {
    return (list || []).map(function (g) {
      return { k: g.k || 'gem', t: g.t, s: g.s, need: g.n || 0, got: 0 };
    });
  }

  /**
   * 얼음이 갇혀서 깰 수 없게 되는 자리를 바로잡는다 (v1.7.45 규칙 기준).
   * 이제 얼음은 '그 칸의 보석이 줄 매치나 특수 효과로 직접 지워질 때'만 깨진다.
   * 그런데 얼음 칸의 보석은 스와이프로 움직이지 않으므로, 그 보석이 낄 수 있는
   * 줄 매치는 옆 칸 두 개가 보석을 가진 빈 칸(상자·알·얼음이 아님)이어야만 만들 수 있다.
   * → 가로 한 방향 또는 세로 한 방향이라도 그런 짝이 있어야 '깰 수 있는 얼음'이다.
   * 나쁜 칸은 버리는 대신 '다른 빈칸'으로 옮기고, 그래도 안 되면 뺀다(개수 유지).
   */
  function iceBad(set, r, c, blocked) {
    blocked = blocked || {};
    function open(rr, cc) {
      return inB(rr, cc) && !set[keyOf(rr, cc)] && !blocked[keyOf(rr, cc)];
    }
    var h = open(r, c - 1) && open(r, c + 1);
    var v = open(r - 1, c) && open(r + 1, c);
    return !(h || v);
  }

  function sanitizeIce(list, avoid) {
    avoid = avoid || {};
    var cur = uniqCells(list);
    var guard = 0;
    while (guard++ < 120) {
      var set = {};
      cur.forEach(function (p) { set[keyOf(p[0], p[1])] = true; });
      var bad = -1;
      for (var i = 0; i < cur.length; i++) {
        if (iceBad(set, cur[i][0], cur[i][1], avoid)) { bad = i; break; }
      }
      if (bad < 0) break;
      var placed = false;
      for (var t = 0; t < 60 && !placed; t++) {
        var nr = rnd(ROWS), nc = rnd(COLS), k = keyOf(nr, nc);
        if (set[k] || avoid[k]) continue;
        cur[bad] = [nr, nc];
        var set2 = {};
        cur.forEach(function (p) { set2[keyOf(p[0], p[1])] = true; });
        var ok = true;
        for (var j = 0; j < cur.length; j++) {
          if (iceBad(set2, cur[j][0], cur[j][1], avoid)) { ok = false; break; }
        }
        if (ok) placed = true;
      }
      if (!placed) cur.splice(bad, 1);        /* 옮길 곳이 없으면 한 칸 뺀다 */
    }
    return uniqCells(cur);
  }

  /**
   * 얼음을 원하는 개수까지 '깰 수 있는 자리'에만 채운다 (v1.7.45).
   * 옛 규칙에서는 옆 칸 매치로도 깨져서 얼음이 촘촘해도 됐지만, 이제는 그 칸의 보석이
   * 직접 지워져야 하므로 줄 매치가 가능한 자리만 골라 놓는다.
   */
  function growIce(list, want, blocked) {
    blocked = blocked || {};
    var out = uniqCells(list);
    var guard = 0;
    while (out.length < want && guard++ < 500) {
      var r = rnd(ROWS), c = rnd(COLS), k = keyOf(r, c);
      if (blocked[k]) continue;
      var dup = false;
      for (var i = 0; i < out.length; i++) if (out[i][0] === r && out[i][1] === c) { dup = true; break; }
      if (dup) continue;
      var set = {};
      out.forEach(function (p) { set[keyOf(p[0], p[1])] = true; });
      set[k] = true;
      if (iceBad(set, r, c, blocked)) continue;
      var ok = true;
      for (var j = 0; j < out.length; j++) {
        if (iceBad(set, out[j][0], out[j][1], blocked)) { ok = false; break; }
      }
      if (!ok) continue;
      out.push([r, c]);
    }
    return out;
  }

  /** 황금알 자리 — 매 판 좌우로 조금씩 흔들어 다른 자리에 나오게 한다 */
  function rollEggs(raw) {
    var base = uniqCells(raw.eggs).filter(function (p) { return p[0] >= 1 && p[0] <= 5; });
    var used = {};
    var out = [];
    base.forEach(function (p) {
      var r = p[0] + rnd(3) - 1;
      r = clamp(r, 2, 5);
      var c = p[1] + rnd(5) - 2;
      c = clamp(c, 1, COLS - 2);
      var guard = 0;
      while ((used[keyOf(r, c)] || used['col' + c]) && guard++ < 12) {
        c = clamp(p[1] + rnd(5) - 2, 1, COLS - 2);
        r = clamp(p[0] + rnd(3) - 1, 2, 5);
      }
      used[keyOf(r, c)] = true;
      used['col' + c] = true;                 /* 두 알이 한 줄에 겹치지 않게 */
      out.push([r, c]);
    });
    return out;
  }

  /**
   * 보드 한 판의 배치(얼음·상자·황금알)를 새로 굴린다.
   * 판을 깔 때마다 불러서 매번 다른 자리에 나오게 하고,
   * 아래 규칙으로 '깰 수 없는 판' 이 생기지 않게 막는다.
   *  · 맨 윗줄에는 상자를 놓지 않는다 (새 보석이 들어올 자리)
   *  · 황금알이 있는 세로줄에는 상자를 놓지 않는다 (알이 바닥까지 내려갈 길)
   *  · 상자·황금알과 얼음은 같은 칸에 겹치지 않는다
   *  · 얼음은 2×2 덩어리·사방이 막힌 칸을 만들지 않는다
   *  · ❄️ v1.7.46 — 얼음은 행·열 어디에나 놓인다(알 세로줄 포함).
   *    얼음은 그 칸 보석을 맞추면 항상 깰 수 있으므로, 알 길을 막으면 플레이어가 얼음을 깬다.
   */
  function rollLayout(raw, cfg) {
    var wantCrate = uniqCells(raw.crates).length;
    var wantIce = uniqCells(raw.ice).length;

    var eggList = rollEggs(raw);
    var eggCols = {};
    eggList.forEach(function (p) { eggCols[p[1]] = true; });

    var crateList = uniqCells(raw.crates).filter(function (p) { return p[0] > 0 && !eggCols[p[1]]; });
    crateList = fillCells(crateList, Math.min(wantCrate, ROWS * COLS - 8), function (r, c) {
      return r > 0 && !eggCols[c];
    });
    var crateSet = {};
    crateList.forEach(function (p) { crateSet[keyOf(p[0], p[1])] = true; });

    eggList = eggList.filter(function (p) { return !crateSet[keyOf(p[0], p[1])]; });
    var eggSet = {};
    eggList.forEach(function (p) { eggSet[keyOf(p[0], p[1])] = true; });
    /* ❄️ v1.7.46 — 얼음은 알 세로줄에도 놓는다. 알은 얼음 앞에서 기다리고,
       플레이어가 그 칸 보석을 맞춰 얼음을 깨면 길이 열린다 (배치 제약 없음) */
    var iceList = uniqCells(raw.ice).filter(function (p) {
      return !crateSet[keyOf(p[0], p[1])] && !eggSet[keyOf(p[0], p[1])];
    });
    var taken = {};
    crateList.forEach(function (p2) { taken[keyOf(p2[0], p2[1])] = true; });
    eggList.forEach(function (p2) { taken[keyOf(p2[0], p2[1])] = true; });
    iceList = fillCells(iceList, wantIce, function (r, c) { return !taken[keyOf(r, c)]; });
    iceList = sanitizeIce(iceList, taken);
    if (iceList.length < wantIce) iceList = growIce(iceList, wantIce, taken);

    cfg.crates = crateList;
    cfg.eggs = eggList;
    cfg.ice = iceList;
    return cfg;
  }

  function levelConfig(n) {
    var raw = n <= LEVEL_COUNT ? levelTable()[n - 1] : generatedLevel(n);
    var cfg = {
      name: raw.name,
      moves: raw.moves,
      score: raw.score,
      goals: cloneGoals(raw.goals)
    };
    /* 배치는 캐시하지 않고 판마다 새로 굴린다 (매번 다른 미션 자리) */
    rollLayout(raw, cfg);

    // 장애물 미션인데 보드에 하나도 못 놓은 경우 — 기본 배치로 채운다
    var wants = function (k) {
      for (var i = 0; i < cfg.goals.length; i++) if (cfg.goals[i].k === k) return cfg.goals[i];
      return null;
    };
    if (wants('crate') && !cfg.crates.length) {
      var eggCols2 = {};
      cfg.eggs.forEach(function (p) { eggCols2[p[1]] = true; });
      cfg.crates = fillCells([], 5, function (r, c) { return r > 1 && !eggCols2[c]; });
    }
    if (wants('ice') && !cfg.ice.length) {
      var blocked = {};
      cfg.crates.forEach(function (p) { blocked[keyOf(p[0], p[1])] = true; });
      cfg.eggs.forEach(function (p) { blocked[keyOf(p[0], p[1])] = true; });
      /* v1.7.46 — 얼음은 알 세로줄에 놓아도 된다 (알은 얼음 앞에서 기다린다) */
      cfg.ice = sanitizeIce(fillCells([], 8, function (r, c) {
        return !blocked[keyOf(r, c)];
      }), blocked);
    }
    if (wants('egg') && !cfg.eggs.length) {
      cfg.eggs = [[4, 3]];
    }

    // 장애물 미션의 개수는 실제 배치 칸 수로 맞춘다
    cfg.goals.forEach(function (g) {
      if (!g.need) {
        if (g.k === 'ice') g.need = cfg.ice.length;
        else if (g.k === 'crate') g.need = cfg.crates.length;
        else if (g.k === 'egg') g.need = cfg.eggs.length;
        else if (g.k === 'special') g.need = 2;
        else if (g.k === 'specialUse') g.need = 3;
      }
    });
    return cfg;
  }

  /* ============================================================
     상태
     ============================================================ */
  var G = {
    phase: 'idle',     // idle | playing | clear | over
    level: 1,
    levelName: '',
    score: 0,
    levelStartScore: 0,
    movesLeft: 0,
    goals: [],
    scoreTarget: 0,
    busy: false,
    cascade: 1,
    runGems: 0,
    runSpecials: 0,
    runLevels: 0,
    bestCombo: 1,
    runSaved: false,
    rankId: '',        /* 이번 판의 가족 랭킹 기록 id (v1.7.47 — 한 판 = 한 행) */
    lastSwap: null,
    paused: false,
    stage: 'idle',
    specialUse: { rocket: 0, bomb: 0, propeller: 0, rainbow: 0 }
  };

  var grid = [];       // grid[r][c] = gem | null
  var crate = [];      // crate[r][c] = true | null
  var ice = [];        // ice[r][c] = true | false
  var fxFast = false;
  var SPEED = 1;                  // QA용 시간 배율 (_speed) — 실제 플레이에서는 1
  var FLY_MS = 440;      // 프로펠러 비행 시간 (검증용으로 늘릴 수 있다)
  var gen = 0;
  function bumpGen() { return ++gen; }
  var uid = 0;

  var el = {};
  var drag = null;
  var selected = null;
  var hintTimer = null;
  var hintCells = [];
  var hintOn = false;
  var watchdogTimer = null;
  var lastStage = '';
  var lastStageAt = 0;
  var missionTimer = null;
  var missionOutTimer = null;

  /** 무지개 구슬은 type='rainbow' 로 표현되므로 특수 종류를 한 곳에서 판별한다 */
  function specOf(g) {
    if (!g) return '';
    if (g.type === 'rainbow') return 'rainbow';
    return g.special || '';
  }

  var SPECIAL_CHEER = {
    rainbow: '무지개 완성! 한 번 누르면 그 색을 모두 지워요',
    bomb: '폭탄 완성! 한 번 누르면 주변 3×3을 날려요',
    propeller: '프로펠러 완성! 한 번 누르면 목표로 날아가요',
    rocketH: '로켓 완성! 한 번 누르면 한 줄이 사라져요',
    rocketV: '로켓 완성! 한 번 누르면 한 줄이 사라져요'
  };
  var SPECIAL_POP = { rainbow: '무지개!', bomb: '폭탄!', propeller: '프로펠러!', rocketH: '로켓!', rocketV: '로켓!' };

  function $(id) { return document.getElementById(id); }
  function wait(ms) { return new Promise(function (res) { setTimeout(res, Math.max(0, ms * SPEED)); }); }
  function rnd(n) { return Math.floor(Math.random() * n); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function inB(r, c) { return r >= 0 && r < ROWS && c >= 0 && c < COLS; }
  function keyOf(r, c) { return r + ',' + c; }
  function emptyGrid(val) {
    var out = [];
    for (var r = 0; r < ROWS; r++) {
      var row = [];
      for (var c = 0; c < COLS; c++) row.push(val === undefined ? null : val);
      out.push(row);
    }
    return out;
  }
  function countGrid(arr) {
    var n = 0;
    for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) if (arr[r] && arr[r][c]) n++;
    return n;
  }
  function countEggs() {
    var n = 0;
    for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
      var g = grid[r][c];
      if (g && g.type === 'egg') n++;
    }
    return n;
  }

  /* ============================================================
     보석 만들기 / 그리기
     ============================================================ */
  function makeGem(type, special) {
    if (type === 'rainbow') special = 'rainbow';
    var g = { id: ++uid, type: type, special: special || '' };
    var node = document.createElement('div');
    node.className = 'gem';
    node.dataset.type = String(type);
    if (special) node.dataset.special = special;
    node.innerHTML = Gems.art(type, special);
    g.el = node;
    return g;
  }

  function paint(g) {
    if (g.type === 'rainbow') g.special = 'rainbow';
    g.el.dataset.type = String(g.type);
    if (g.special) g.el.dataset.special = g.special;
    else delete g.el.dataset.special;
    g.el.innerHTML = Gems.art(g.type, g.special);
    if (g.special || g.type === 'rainbow' || g.type === 'egg') {
      g.el.classList.add('is-special');
      g.el.classList.remove('is-born');
      void g.el.offsetWidth;
      g.el.classList.add('is-born');
      setTimeout(function () { g.el.classList.remove('is-born'); }, 460);
    } else {
      g.el.classList.remove('is-special');
    }
  }

  /** % 단위 위치 (보석 한 칸 = 100%) */
  function posOf(r, c) {
    return 'translate3d(' + (c * 100) + '%,' + (r * 100) + '%,0)';
  }

  /* ---------- 모션 엔진 ----------
     보석의 모든 이동(스왑·낙하·스냅백)을 하나의 requestAnimationFrame 루프에서
     프레임 보간한다. CSS transition 을 섞지 않으므로 화면과 논리 위치가 어긋나
     '순간이동'하거나 단계 사이에서 멈칫하지 않는다.
     · dt 는 48ms 로 잘라 백그라운드 복귀·일시적 렉 뒤에도 튀지 않게
     · 프레임마다 각 보석의 transform 을 한 번만 기록 → 보드 전체 리렌더 없음
     · offsetWidth 읽기(강제 리플로우) 없이 이어 붙인다 */
  var EASE_FN = {
    outCubic: function (t) { return 1 - Math.pow(1 - t, 3); },
    inOutCubic: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    backOut: function (t) { var c1 = 1.24, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
    quadIn: function (t) { return t * t; },
    linear: function (t) { return t; }
  };
  var EASE_ALIAS = {
    'cubic-bezier(0.645, 0.045, 0.355, 1)': 'inOutCubic',
    'cubic-bezier(0.215, 0.61, 0.355, 1)': 'outCubic',
    'cubic-bezier(0.22, 1, 0.36, 1)': 'outCubic',
    'cubic-bezier(0.34, 1.28, 0.5, 1)': 'backOut',
    'cubic-bezier(0.45, 0, 0.88, 0.55)': 'quadIn'
  };
  var motions = [];          // { node, t, dur, step(p), done() }
  var motionRaf = 0;
  var motionPrev = 0;

  function easeFn(ease) {
    if (typeof ease === 'function') return ease;
    return EASE_FN[EASE_ALIAS[ease] || ease] || EASE_FN.outCubic;
  }

  function pct(v) { return Math.round(v * 10000) / 100; }

  function writeT(node, x, y, sx, sy) {
    node.style.transform = (sx === 1 && sy === 1)
      ? 'translate3d(' + pct(x) + '%,' + pct(y) + '%,0)'
      : 'translate3d(' + pct(x) + '%,' + pct(y) + '%,0) scale(' + (Math.round(sx * 1000) / 1000) + ',' + (Math.round(sy * 1000) / 1000) + ')';
  }

  /** 지금 화면에 보이는 위치(칸 단위) — 우리가 쓴 인라인 transform 을 그대로 읽는다 */
  function visualOf(node) {
    var tr = node.style.transform || '';
    var m = /translate3d\(\s*(-?[\d.]+)%\s*,\s*(-?[\d.]+)%/.exec(tr);
    var s = /scale\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/.exec(tr);
    return {
      x: m ? parseFloat(m[1]) / 100 : 0,
      y: m ? parseFloat(m[2]) / 100 : 0,
      sx: s ? parseFloat(s[1]) : 1,
      sy: s ? parseFloat(s[2]) : 1
    };
  }

  function cancelMotion(node) {
    for (var i = 0; i < motions.length; i++) {
      if (motions[i].node === node) {
        var mo = motions.splice(i, 1)[0];
        if (mo.done) mo.done();
        return;
      }
    }
  }

  /** 진행 중인 모션을 모두 버린다 (복구용 — 기다리던 체인은 그대로 멈춘다) */
  function clearMotions() {
    motions = [];
    if (motionRaf) { try { cancelAnimationFrame(motionRaf); } catch (err) { /* noop */ } }
    motionRaf = 0;
    motionPrev = 0;
  }

  function motionKick() {
    if (motionRaf) return;
    motionPrev = 0;
    motionRaf = requestAnimationFrame(motionFrame);
  }

  function motionFrame(now) {
    var dt = motionPrev ? (now - motionPrev) : 16.7;
    motionPrev = now;
    if (!(dt > 0)) dt = 16.7;
    dt = Math.min(dt, 48);                  // 끊긴 뒤에도 순간이동하지 않게
    var alive = [], i, mo, p;
    for (i = 0; i < motions.length; i++) {
      mo = motions[i];
      mo.t += dt;
      p = mo.dur > 0 ? Math.min(1, mo.t / mo.dur) : 1;
      mo.step(p);
      if (p < 1) alive.push(mo);
      else if (mo.done) mo.done();
    }
    motions = alive;
    if (alive.length) {
      motionRaf = requestAnimationFrame(motionFrame);
    } else {
      motionRaf = 0;
      motionPrev = 0;
    }
  }

  function pushMotion(node, dur, step, done) {
    motions.push({ node: node, t: 0, dur: Math.max(0, dur * SPEED), step: step, done: done });
    motionKick();
  }

  /** 보석을 (r,c) 칸으로 부드럽게 옮긴다 — dur 0 이면 즉시 (리플로우 없음) */
  function place(g, r, c, dur, ease) {
    var node = g.el;
    cancelMotion(node);
    var from = visualOf(node);
    if (!dur) {
      writeT(node, c, r, 1, 1);
      return Promise.resolve();
    }
    var fn = easeFn(ease);
    var sx0 = from.sx, sy0 = from.sy;
    return new Promise(function (res) {
      pushMotion(node, dur, function (p) {
        var e = fn(p);
        writeT(node,
          from.x + (c - from.x) * e,
          from.y + (r - from.y) * e,
          1 + (sx0 - 1) * (1 - e),
          1 + (sy0 - 1) * (1 - e));
      }, function () {
        writeT(node, c, r, 1, 1);
        res();
      });
    });
  }

  function cellPx() {
    var m = boardMetrics();
    return m ? m.cw : 0;
  }

  /** 보드를 화면에 맞는 정사각형으로 (가로·세로 중 짧은 쪽) */
  function fitBoard() {
    var wrap = el.board.parentElement;
    if (!wrap) return;
    var rect = wrap.getBoundingClientRect();
    var size = Math.floor(Math.min(rect.width, rect.height));
    if (!size || size < 60) return;
    el.board.style.width = size + 'px';
    el.board.style.height = size + 'px';
  }

  /** 중력 낙하 — 가속 + 착지 스쿼시(살짝 눌렸다 복원), 한 프레임도 튀지 않게 */
  function fallDur(dist) {
    return Math.max(165, Math.min(460, 130 + Math.sqrt(Math.max(1, dist)) * 88));
  }

  function animateFall(g, c, fromRow, toRow, dur) {
    var span = toRow - fromRow;
    if (!span) return Promise.resolve();
    dur = dur || fallDur(Math.abs(span));
    var node = g.el;
    cancelMotion(node);
    var v = visualOf(node);                // 드래그·이전 모션 위치에서 이어서 떨어진다
    var x0 = v.x, y0 = v.y;
    var x1 = c, y1 = toRow;
    var settle = 150;                      // 착지 쿠션(눌렸다 복원)
    return new Promise(function (res) {
      pushMotion(node, dur + settle, function (p) {
        var t = p * (dur + settle);
        var x, y, sx = 1, sy = 1;
        if (t < dur) {
          var k = t / dur;
          x = x0 + (x1 - x0) * k;
          y = y0 + (y1 - y0) * k * k;      // 등가속도 낙하
          if (k > 0.78) {                  // 떨어지는 동안 살짝 늘어남
            var s = (k - 0.78) / 0.22;
            sy = 1 + 0.075 * s * s;
            sx = 1 - 0.045 * s * s;
          }
        } else {
          var st = Math.min(1, (t - dur) / settle);
          x = x1; y = y1;
          var press = Math.sin(st * Math.PI);   // 착지 → 눌림 → 복원
          sy = 1 - 0.10 * press;
          sx = 1 + 0.085 * press;
        }
        writeT(node, x, y, sx, sy);
      }, function () {
        writeT(node, x1, y1, 1, 1);
        res();
      });
    });
  }

  /* ============================================================
     보드 만들기 / 장애물 층
     ============================================================ */
  function clearBoardDom() {
    el.gems.innerHTML = '';
    el.fx.innerHTML = '';
    if (el.ice) el.ice.innerHTML = '';
    if (el.blocks) el.blocks.innerHTML = '';
  }

  function buildCellsDom() {
    if (el.cells.childElementCount) return;
    var html = '';
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        html += '<i class="cell' + (((r + c) % 2) ? ' alt' : '') + '"></i>';
      }
    }
    el.cells.innerHTML = html;
  }

  function buildLayersDom() {
    var i, html = '';
    for (i = 0; i < ROWS * COLS; i++) html += '<i></i>';
    if (el.ice) el.ice.innerHTML = html;
    if (el.blocks) el.blocks.innerHTML = html;
  }

  function syncLayers() {
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var i = r * COLS + c;
        if (el.ice && el.ice.children[i]) el.ice.children[i].className = ice[r][c] ? 'is-on' : '';
        if (el.blocks && el.blocks.children[i]) el.blocks.children[i].className = crate[r][c] ? 'is-on' : '';
      }
    }
  }

  /** 얼음에 갇힌 보석에 서리 표시를 입힌다 (움직이지 않는다는 걸 눈으로 알게) */
  function syncIceGems() {
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var g = grid[r] && grid[r][c];
        if (!g || !g.el) continue;
        if (ice[r] && ice[r][c]) { if (!g.el.classList.contains('is-iced')) g.el.classList.add('is-iced'); }
        else if (g.el.classList.contains('is-iced')) g.el.classList.remove('is-iced');
      }
    }
  }

  function layerCell(layer, r, c) {
    var root = layer === 'ice' ? el.ice : el.blocks;
    if (!root) return null;
    return root.children[r * COLS + c] || null;
  }

  function newBoard(config) {
    var cfg = config || levelConfig(G.level);
    clearBoardDom();
    buildCellsDom();
    buildLayersDom();

    grid = emptyGrid(null);
    crate = emptyGrid(null);
    ice = emptyGrid(false);

    (cfg.crates || []).forEach(function (p) {
      if (inB(p[0], p[1]) && p[0] > 0) crate[p[0]][p[1]] = true;
    });
    (cfg.ice || []).forEach(function (p) {
      if (inB(p[0], p[1]) && !crate[p[0]][p[1]]) ice[p[0]][p[1]] = true;
    });
    syncLayers();

    var tries = 0;
    do {
      el.gems.innerHTML = '';
      grid = emptyGrid(null);
      for (var r = 0; r < ROWS; r++) {
        for (var c = 0; c < COLS; c++) {
          if (crate[r][c]) continue;
          var t, guard = 0;
          do { t = rnd(6); guard++; } while (guard < 40 && (makesMatchAt(r, c, t) || makesSquareAt(r, c, t)));
          var g = makeGem(t, '');
          grid[r][c] = g;
          el.gems.appendChild(g.el);
          place(g, r, c, 0);
        }
      }
      (cfg.eggs || []).forEach(function (p) {
        var r = p[0], c = p[1];
        if (!inB(r, c) || crate[r][c] || !grid[r][c]) return;
        var old = grid[r][c];
        if (old.el.parentNode) old.el.parentNode.removeChild(old.el);
        var egg = makeGem('egg', '');
        grid[r][c] = egg;
        el.gems.appendChild(egg.el);
        place(egg, r, c, 0);
      });
      tries++;
    } while (tries < 30 && !hasMove());
    syncIceGems();
    selected = null;
  }

  /** (r,c) 자리에 t 색을 놓았을 때 이미 3개가 되는지 */
  function makesMatchAt(r, c, t) {
    var n = 0;
    for (var i = c - 1; i >= 0 && grid[r][i] && grid[r][i].type === t; i--) n++;
    if (n >= 2) return true;
    n = 0;
    for (var j = r - 1; j >= 0 && grid[j] && grid[j][c] && grid[j][c].type === t; j--) n++;
    return n >= 2;
  }

  /** 채워 넣는 중 2×2 정사각형이 완성되는지 (왼쪽 위 칸이 기준) */
  function makesSquareAt(r, c, t) {
    if (r > 0 && c > 0) {
      var a = grid[r - 1][c - 1], b = grid[r - 1][c], d = grid[r][c - 1];
      if (a && b && d && a.type === t && b.type === t && d.type === t) return true;
    }
    return false;
  }

  /* ============================================================
     매치 찾기 — 줄(run) + 2×2 정사각형
     ============================================================ */
  function runsOf(gr) {
    gr = gr || grid;
    var runs = [];
    var r, c, t, end;
    for (r = 0; r < ROWS; r++) {
      c = 0;
      while (c < COLS) {
        var g = gr[r][c];
        t = (g && typeof g.type === 'number') ? g.type : null;
        if (t === null) { c++; continue; }
        end = c;
        while (end + 1 < COLS && gr[r][end + 1] && gr[r][end + 1].type === t) end++;
        if (end - c + 1 >= 3) runs.push({ dir: 'h', r: r, c0: c, c1: end, len: end - c + 1, type: t });
        c = end + 1;
      }
    }
    for (c = 0; c < COLS; c++) {
      r = 0;
      while (r < ROWS) {
        var g2 = gr[r][c];
        t = (g2 && typeof g2.type === 'number') ? g2.type : null;
        if (t === null) { r++; continue; }
        end = r;
        while (end + 1 < ROWS && gr[end + 1][c] && gr[end + 1][c].type === t) end++;
        if (end - r + 1 >= 3) runs.push({ dir: 'v', c: c, r0: r, r1: end, len: end - r + 1, type: t });
        r = end + 1;
      }
    }
    return runs;
  }

  function runCells(run) {
    var out = [];
    if (run.dir === 'h') {
      for (var c = run.c0; c <= run.c1; c++) out.push({ r: run.r, c: c });
    } else {
      for (var r = run.r0; r <= run.r1; r++) out.push({ r: r, c: run.c });
    }
    return out;
  }

  /** 2×2 정사각형 목록 */
  function squaresOf(gr) {
    gr = gr || grid;
    var out = [];
    for (var r = 0; r < ROWS - 1; r++) {
      for (var c = 0; c < COLS - 1; c++) {
        var a = gr[r][c], b = gr[r][c + 1], d = gr[r + 1][c], e = gr[r + 1][c + 1];
        if (!a || !b || !d || !e) continue;
        if (typeof a.type !== 'number') continue;
        if (a.type === b.type && b.type === d.type && d.type === e.type) {
          out.push({ type: a.type, cells: [{ r: r, c: c }, { r: r, c: c + 1 }, { r: r + 1, c: c }, { r: r + 1, c: c + 1 }] });
        }
      }
    }
    return out;
  }

  function findGroups() {
    var runs = runsOf();
    var squares = squaresOf();
    if (!runs.length && !squares.length) return [];

    var units = [];
    runs.forEach(function (run) {
      units.push({ kind: 'run', type: run.type, run: run, cells: runCells(run) });
    });
    squares.forEach(function (sq) {
      units.push({ kind: 'square', type: sq.type, cells: sq.cells });
    });

    var parent = units.map(function (_, i) { return i; });
    function find(i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; }
    function union(a, b) { a = find(a); b = find(b); if (a !== b) parent[b] = a; }

    var cellOwner = {};
    units.forEach(function (u, i) {
      u.cells.forEach(function (p) {
        var k = keyOf(p.r, p.c);
        if (cellOwner[k] === undefined) cellOwner[k] = i;
        else union(cellOwner[k], i);
      });
    });

    var groups = {};
    units.forEach(function (u, i) {
      var root = find(i);
      if (!groups[root]) groups[root] = { type: u.type, runs: [], squares: [], cells: {} };
      if (u.kind === 'run') groups[root].runs.push(u.run);
      else groups[root].squares.push(u.cells);
      u.cells.forEach(function (p) { groups[root].cells[keyOf(p.r, p.c)] = p; });
    });

    return Object.keys(groups).map(function (k) {
      var grp = groups[k];
      var cells = Object.keys(grp.cells).map(function (kk) { return grp.cells[kk]; });
      var maxH = 0, maxV = 0, hasH = false, hasV = false;
      grp.runs.forEach(function (run) {
        if (run.dir === 'h') { hasH = true; maxH = Math.max(maxH, run.len); }
        else { hasV = true; maxV = Math.max(maxV, run.len); }
      });
      var special = '';
      // 우선순위: 5개 일렬 > L·T > 2×2 정사각형 > 4개 일렬 > 3개
      if (maxH >= 5 || maxV >= 5) special = 'rainbow';
      else if (hasH && hasV && cells.length >= 5) special = 'bomb';
      else if (grp.squares.length) special = 'propeller';
      else if (maxH === 4) special = 'rocketH';
      else if (maxV === 4) special = 'rocketV';
      return {
        type: grp.type, cells: cells, runs: grp.runs, squares: grp.squares,
        special: special, maxH: maxH, maxV: maxV
      };
    });
  }

  function specialPosFor(group) {
    var i, p;
    if (G.lastSwap) {
      for (i = 0; i < G.lastSwap.length; i++) {
        p = G.lastSwap[i];
        if (group.cells.some(function (q) { return q.r === p.r && q.c === p.c; })) return p;
      }
    }
    if (group.special === 'bomb') {
      var hs = {}, vs = {}, k;
      group.runs.forEach(function (run) {
        if (run.dir === 'h') { for (var c = run.c0; c <= run.c1; c++) hs[keyOf(run.r, c)] = true; }
        else { for (var r = run.r0; r <= run.r1; r++) vs[keyOf(r, run.c)] = true; }
      });
      for (k in hs) if (vs[k]) { var parts = k.split(','); return { r: +parts[0], c: +parts[1] }; }
    }
    if (group.special === 'propeller' && group.squares.length) {
      var sq = group.squares[0];
      return sq[sq.length - 1];   // 사각형 오른쪽 아래 칸
    }
    // 가장 긴 줄의 가운데
    if (!group.runs.length) return group.cells[0];
    var best = group.runs.slice().sort(function (a, b) { return b.len - a.len; })[0];
    if (best.dir === 'h') return { r: best.r, c: Math.floor((best.c0 + best.c1) / 2) };
    return { r: Math.floor((best.r0 + best.r1) / 2), c: best.c };
  }

  /* ============================================================
     특수 블록 폭발 범위
     ============================================================ */
  function mostCommonType() {
    var count = [0, 0, 0, 0, 0, 0];
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var g = grid[r][c];
        if (g && typeof g.type === 'number') count[g.type]++;
      }
    }
    var best = 0;
    for (var i = 1; i < 6; i++) if (count[i] > count[best]) best = i;
    return best;
  }

  function blastArea(g, r, c) {
    var out = [];
    var i;
    var sp = specOf(g);
    if (sp === 'rocketH') {
      for (i = 0; i < COLS; i++) out.push({ r: r, c: i });
    } else if (sp === 'rocketV') {
      for (i = 0; i < ROWS; i++) out.push({ r: i, c: c });
    } else if (sp === 'bomb') {
      for (var dr = -1; dr <= 1; dr++) {
        for (var dc = -1; dc <= 1; dc++) {
          if (inB(r + dr, c + dc)) out.push({ r: r + dr, c: c + dc });
        }
      }
    } else if (sp === 'propeller') {
      // 자기 자리 + 십자 4칸을 살짝 터뜨리고, 날아가서 목표 한 칸을 더 터뜨린다
      out.push({ r: r, c: c });
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        if (inB(r + d[0], c + d[1])) out.push({ r: r + d[0], c: c + d[1] });
      });
    } else if (sp === 'rainbow') {
      var target = mostCommonType();
      for (var rr = 0; rr < ROWS; rr++) {
        for (var cc = 0; cc < COLS; cc++) {
          var q = grid[rr][cc];
          if (q && q.type === target) out.push({ r: rr, c: cc });
        }
      }
      out.push({ r: r, c: c });
    }
    return out;
  }

  /** clearSet 안의 특수 블록을 연쇄 폭발시켜 범위를 넓힌다 */
  function expandSpecials(set, triggers) {
    var queue = Object.keys(set);
    var guard = 0;
    while (queue.length && guard++ < 900) {
      var k = queue.shift();
      var p = set[k];
      if (!p) continue;
      var g = grid[p.r] && grid[p.r][p.c];
      if (!g || !specOf(g) || triggers[k]) continue;
      triggers[k] = true;
      blastArea(g, p.r, p.c).forEach(function (q) {
        if (!inB(q.r, q.c)) return;
        var kk = keyOf(q.r, q.c);
        if (!set[kk]) { set[kk] = q; queue.push(kk); }
      });
    }
  }

  /** 특수 블록 하나만 터뜨리기 (그 칸은 남긴다 — 새 특수 블록이 들어갈 자리) */
  function detonateAt(r, c, set, triggers) {
    var g = grid[r][c];
    if (!g || !specOf(g) || triggers[keyOf(r, c)]) return;
    triggers[keyOf(r, c)] = true;
    blastArea(g, r, c).forEach(function (q) {
      if (!inB(q.r, q.c)) return;
      if (q.r === r && q.c === c) return;
      set[keyOf(q.r, q.c)] = q;
    });
  }

  /* ============================================================
     프로펠러 — 목표를 골라 곡선으로 날아간다
     ============================================================ */
  function adjacentCrate(r, c) {
    var d = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (var i = 0; i < d.length; i++) {
      if (inB(r + d[i][0], c + d[i][1]) && crate[r + d[i][0]][c + d[i][1]]) return true;
    }
    return false;
  }

  function goalWants(k, s) {
    for (var i = 0; i < G.goals.length; i++) {
      var g = G.goals[i];
      if (g.k === k && g.got < g.need && (s === undefined || g.s === s)) return true;
    }
    return false;
  }

  function pickTargets(count, set) {
    set = set || {};
    var wantIce = goalWants('ice');
    var wantCrate = goalWants('crate');
    var cand = [];
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var k = keyOf(r, c);
        if (set[k]) continue;
        var g = grid[r][c];
        if (g && g.type === 'egg') continue;
        var s = Math.random() * 10;
        if (wantIce && ice[r] && ice[r][c]) s += 150;
        if (wantCrate) {
          if (crate[r][c]) s += 135;
          else if (adjacentCrate(r, c)) s += 55;
        }
        if (g && typeof g.type === 'number') {
          for (var i = 0; i < G.goals.length; i++) {
            var gl = G.goals[i];
            if (gl.k === 'gem' && gl.t === g.type && gl.got < gl.need) s += 55;
          }
          if (g.special) s += 25;
        }
        cand.push({ r: r, c: c, s: s });
      }
    }
    cand.sort(function (a, b) { return b.s - a.s; });
    var out = cand.slice(0, count);
    while (out.length < count) {
      out.push(cand.length ? cand[rnd(cand.length)] : { r: rnd(ROWS), c: rnd(COLS) });
    }
    return out;
  }

  function flyTile(fromR, fromC, toR, toC, opts) {
    opts = opts || {};
    return new Promise(function (res) {
      var d = document.createElement('div');
      d.className = 'ry-flyer';
      d.innerHTML = Gems.flyer(opts.carry);
      el.fx.appendChild(d);
      var dur = opts.dur || FLY_MS;
      var t0 = performance.now();
      var arc = opts.arc == null ? 1.15 : opts.arc;
      var ctrl = {
        r: (fromR + toR) / 2 - arc - Math.abs(toC - fromC) * 0.22,
        c: (fromC + toC) / 2 + (toC - fromC) * 0.12
      };
      var lastTrail = 0;
      var WIND = 0.17;                       // 제자리 회전 예열 (전체 시간의 17%)
      function frame(now) {
        var t = Math.min(1, (now - t0) / dur);
        var r, c, sc, deg;
        if (t < WIND) {
          var w = t / WIND;
          var lift = Math.sin(w * Math.PI * 0.5) * 0.34;   // 살짝 떠올랐다 날아간다
          r = fromR - lift;
          c = fromC;
          sc = 1 + 0.05 * w;
          deg = -10 * w;
        } else {
          var p = (t - WIND) / (1 - WIND);
          var e = p < 0.5 ? 2 * p * p : -1 + (4 - 2 * p) * p;   // easeInOutQuad
          var mt = 1 - e;
          r = mt * mt * fromR + 2 * mt * e * ctrl.r + e * e * toR;
          c = mt * mt * fromC + 2 * mt * e * ctrl.c + e * e * toC;
          sc = 1.04 + Math.sin(p * Math.PI) * 0.16;
          deg = (e * 26) - 13;
        }
        d.style.transform = 'translate3d(' + (c * 100) + '%,' + (r * 100) + '%,0) scale(' + sc + ') rotate(' + deg + 'deg)';
        if (now - lastTrail > 58 && t > WIND && t < 0.94) {
          lastTrail = now;
          trailAt(c, r);
        }
        if (t < 1) requestAnimationFrame(frame);
        else { d.remove(); res(); }
      }
      requestAnimationFrame(frame);
    });
  }

  /** 프로펠러 여러 대를 날려 목표 칸을 터뜨린다 */
  async function flyPropellers(set, cfg) {
    cfg = cfg || {};
    var list = [];
    Object.keys(set).forEach(function (k) {
      var p = set[k];
      var g = grid[p.r] && grid[p.r][p.c];
      if (g && specOf(g) === 'propeller') list.push({ r: p.r, c: p.c });
    });
    if (!list.length) return 0;
    var want = Math.max(list.length, cfg.count || list.length);
    if (cfg.mass) want = Math.min(want, 6);
    var targets = pickTargets(want, set);
    var flights = [];
    var shown = 0;
    for (var i = 0; i < want; i++) {
      var from = list[i] || list[(i - 1) % list.length];
      if (shown < 5) {
        flights.push(flyTile(from.r, from.c, targets[i].r, targets[i].c, { carry: cfg.carry }));
        if (window.Sfx) Sfx.propeller();
        shown++;
      }
      (function (t) {
        setTimeout(function () {
          ringAt(t.r, t.c, 'is-fly');
          sparks(t.r, t.c, '#ffe28a');
          if (window.Sfx) Sfx.propellerHit();
        }, 430);
      })(targets[i]);
    }
    await Promise.all(flights);
    // 착지 지점 폭발 + 목표 칸을 clearSet 에 넣는다
    var i2;
    for (i2 = 0; i2 < want; i2++) addTargetBlast(set, targets[i2], cfg.carry);
    return want;
  }

  function addTargetBlast(set, t, carry) {
    if (!inB(t.r, t.c)) return;
    if (!carry) {
      set[keyOf(t.r, t.c)] = { r: t.r, c: t.c };
      return;
    }
    var i;
    if (carry === 'bomb') {
      for (var dr = -1; dr <= 1; dr++) {
        for (var dc = -1; dc <= 1; dc++) {
          if (inB(t.r + dr, t.c + dc)) set[keyOf(t.r + dr, t.c + dc)] = { r: t.r + dr, c: t.c + dc };
        }
      }
      shockAt(t.r, t.c);
      if (window.Sfx) Sfx.bomb();
    } else if (carry === 'rocketH') {
      for (i = 0; i < COLS; i++) set[keyOf(t.r, i)] = { r: t.r, c: i };
      beamAt(t.r, t.c, 'row');
      if (window.Sfx) Sfx.rocket();
    } else {
      for (i = 0; i < ROWS; i++) set[keyOf(i, t.c)] = { r: i, c: t.c };
      beamAt(t.r, t.c, 'col');
      if (window.Sfx) Sfx.rocket();
    }
  }

  /* ============================================================
     점수·효과
     ============================================================ */
  function addScore(points, r, c, label) {
    points = Math.round(points);
    if (points <= 0) return;
    G.score += points;
    updateHud();
    if (label) popText(r, c, label);
  }

  function popText(r, c, text, cls) {
    var d = document.createElement('div');
    d.className = 'ry-pop' + (cls ? ' ' + cls : '');
    d.textContent = text;
    d.style.left = ((c + 0.5) / COLS * 100) + '%';
    d.style.top = ((r + 0.5) / ROWS * 100) + '%';
    el.fx.appendChild(d);
    setTimeout(function () { d.remove(); }, 950);
  }

  function sparks(r, c, color) {
    var n = 4;
    for (var i = 0; i < n; i++) {
      var p = document.createElement('i');
      p.className = 'ry-part';
      p.style.left = ((c + 0.5) / COLS * 100) + '%';
      p.style.top = ((r + 0.5) / ROWS * 100) + '%';
      p.style.background = color || '#ffd166';
      p.style.setProperty('--dx', (rnd(70) - 35) + 'px');
      p.style.setProperty('--dy', (rnd(70) - 50) + 'px');
      p.style.setProperty('--rot', (rnd(360) - 180) + 'deg');
      el.fx.appendChild(p);
      (function (node) { setTimeout(function () { node.remove(); }, 640); })(p);
    }
  }

  function trailAt(c, r) {
    var t = document.createElement('i');
    t.className = 'ry-trail';
    t.style.left = ((c + 0.5) / COLS * 100) + '%';
    t.style.top = ((r + 0.5) / ROWS * 100) + '%';
    el.fx.appendChild(t);
    setTimeout(function () { t.remove(); }, 420);
  }

  function ringAt(r, c, cls) {
    var d = document.createElement('i');
    d.className = 'ry-ring' + (cls ? ' ' + cls : '');
    d.style.left = ((c + 0.5) / COLS * 100) + '%';
    d.style.top = ((r + 0.5) / ROWS * 100) + '%';
    el.fx.appendChild(d);
    setTimeout(function () { d.remove(); }, 620);
  }

  function beamAt(r, c, dir) {
    var b = document.createElement('i');
    b.className = 'ry-beam is-' + dir;
    if (dir === 'row') {
      b.style.left = '0%';
      b.style.top = ((r + 0.5) / ROWS * 100) + '%';
    } else {
      b.style.left = ((c + 0.5) / COLS * 100) + '%';
      b.style.top = '0%';
    }
    el.fx.appendChild(b);
    setTimeout(function () { b.remove(); }, 520);
  }

  function shockAt(r, c) {
    ringAt(r, c, 'is-shock');
  }

  function setCheer(text) {
    if (el.cheerText) el.cheerText.innerHTML = text;
  }

  function comboBadge(n) {
    if (!el.combo) return;
    if (!n || n < 2) { el.combo.hidden = true; return; }
    el.combo.hidden = false;
    el.combo.textContent = '콤보 x' + n;
    el.combo.classList.remove('is-on');
    void el.combo.offsetWidth;
    el.combo.classList.add('is-on');
  }

  /* ============================================================
     목표 / 미션
     ============================================================ */
  function goalIcon(g) {
    if (g.k === 'gem') return Gems.icon(g.t);
    if (g.k === 'ice') return '<span class="m-ico" aria-hidden="true">❄️</span>';
    if (g.k === 'crate') return '<span class="m-ico" aria-hidden="true">📦</span>';
    if (g.k === 'egg') return '<span class="m-ico" aria-hidden="true">🥚</span>';
    if (g.k === 'special') {
      var map = { propeller: '🚁', rocket: '🚀', bomb: '💣', rainbow: '🌈' };
      return '<span class="m-ico" aria-hidden="true">' + (map[g.s] || '✨') + '</span>';
    }
    if (g.k === 'specialUse') return '<span class="m-ico" aria-hidden="true">✨</span>';
    return '<span class="m-ico" aria-hidden="true">✨</span>';
  }

  function goalLabel(g) {
    if (g.k === 'gem') return Gems.name(g.t) + ' 보석';
    if (g.k === 'ice') return '얼음 깨기';
    if (g.k === 'crate') return '상자 부수기';
    if (g.k === 'egg') return '황금알 내리기';
    if (g.k === 'special') {
      return { propeller: '프로펠러 발동', rocket: '로켓 발동', bomb: '폭탄 발동', rainbow: '무지개 발동' }[g.s] || '특수 발동';
    }
    if (g.k === 'specialUse') return '특수 블록 발동';
    return '목표';
  }

  /** HUD 칩에 쓰는 짧은 이름 (아이콘 옆에 바로 보인다) */
  function goalName(g) {
    if (g.k === 'gem') return Gems.name(g.t);
    if (g.k === 'ice') return '얼음';
    if (g.k === 'crate') return '상자';
    if (g.k === 'egg') return '황금알';
    if (g.k === 'special') {
      return { propeller: '프로펠러', rocket: '로켓', bomb: '폭탄', rainbow: '무지개' }[g.s] || '특수';
    }
    if (g.k === 'specialUse') return '특수 발동';
    return '목표';
  }

  /** 미션 배너에 쓰는 한 줄 설명 */
  function goalMission(g) {
    var n = g.need;
    if (g.k === 'gem') return Gems.name(g.t) + ' 보석 ' + n + '개 모으기';
    if (g.k === 'ice') return '얼음 ' + n + '칸 깨기';
    if (g.k === 'crate') return '나무 상자 ' + n + '개 부수기';
    if (g.k === 'egg') return '황금알 ' + n + '개 바닥으로 내리기';
    if (g.k === 'special') {
      var nm = { propeller: '프로펠러', rocket: '로켓', bomb: '폭탄', rainbow: '무지개' }[g.s] || '특수 블록';
      return nm + ' ' + n + '번 터뜨리기';
    }
    if (g.k === 'specialUse') return '특수 블록 ' + n + '번 터뜨리기';
    return '목표 ' + n + '개';
  }

  /* ============================================================
     라운드 시작 미션 배너 — 잠깐 떴다가 사라지고, 터치하면 바로 닫힌다
     (터치를 막지 않는다: pointer-events: none)
     ============================================================ */
  function showMission(cfg) {
    if (!el.mission || !cfg) return;
    clearTimeout(missionTimer);
    clearTimeout(missionOutTimer);
    if (el.missionLv) el.missionLv.textContent = '레벨 ' + G.level;
    if (el.missionName) el.missionName.textContent = cfg.name || '';
    var html = '';
    (cfg.goals || []).forEach(function (g) {
      html += '<li>' + goalIcon(g) + '<span>' + goalMission(g) + '</span></li>';
    });
    html += '<li class="is-score"><span class="m-ico" aria-hidden="true">⭐</span><span>' +
      G.scoreTarget.toLocaleString('ko-KR') + '점 넘기</span></li>';
    if (el.missionList) el.missionList.innerHTML = html;
    el.mission.hidden = false;
    el.mission.classList.remove('is-out');
    missionTimer = setTimeout(hideMission, 1900);
  }

  function hideMission() {
    if (!el.mission || el.mission.hidden) return;
    clearTimeout(missionTimer);
    el.mission.classList.add('is-out');
    clearTimeout(missionOutTimer);
    missionOutTimer = setTimeout(function () {
      if (el.mission) el.mission.hidden = true;
    }, 240);
  }

  function collect(g) {
    if (g && typeof g.type === 'number') {
      for (var i = 0; i < G.goals.length; i++) {
        var gl = G.goals[i];
        if (gl.k === 'gem' && gl.t === g.type) gl.got++;
      }
    }
  }

  function noteGoal(k, s) {
    var hit = false;
    for (var i = 0; i < G.goals.length; i++) {
      var g = G.goals[i];
      if (g.k === k && g.got < g.need && (s === undefined || g.s === s)) { g.got++; hit = true; break; }
    }
    if (hit) updateGoals();
    return hit;
  }

  function noteSpecial(special) {
    if (!special) return;
    var key = (special === 'rocketH' || special === 'rocketV') ? 'rocket' : special;
    G.specialUse[key] = (G.specialUse[key] || 0) + 1;
    var hit = false;
    for (var i = 0; i < G.goals.length; i++) {
      var g = G.goals[i];
      if (g.k === 'special' && g.s === key && g.got < g.need) { g.got++; hit = true; }
      /* v1.7.45 — 어떤 특수 블록이든 '발동'하면 세는 미션 */
      else if (g.k === 'specialUse' && g.got < g.need) { g.got++; hit = true; }
    }
    if (hit) {
      updateGoals();
      setCheer({ propeller: '프로펠러가 목표를 향해 날아갔어요!', rocket: '로켓 발사!', bomb: '폭탄이 터졌어요!', rainbow: '무지개가 빛났어요!' }[key] || '특수 블록 발동!');
    }
  }

  /** 얼음에 갇힌 칸인가 — 이 칸의 보석은 스와이프로 움직이지 않는다 (v1.7.30) */
  function iceOn(r, c) { return !!(ice[r] && ice[r][c]); }

  function breakIce(r, c) {
    if (!ice[r] || !ice[r][c]) return false;
    ice[r][c] = false;
    var cell = layerCell('ice', r, c);
    if (cell) {
      cell.className = 'is-on is-breaking';
      setTimeout(function () { cell.className = ''; }, 320);
    }
    syncIceGems();
    noteGoal('ice');
    addScore(60);
    sparks(r, c, '#bfe7ff');
    if (window.Sfx) Sfx.ice();
    return true;
  }

  function damageCrate(r, c) {
    if (!crate[r] || !crate[r][c]) return false;
    crate[r][c] = null;
    var cell = layerCell('crate', r, c);
    if (cell) {
      cell.className = 'is-on is-breaking';
      setTimeout(function () { cell.className = ''; }, 360);
    }
    noteGoal('crate');
    addScore(90);
    popText(r, c, '📦', 'is-special');
    sparks(r, c, '#d8a45c');
    if (window.Sfx) Sfx.crate();
    return true;
  }

  /** 황금알을 한 칸에 놓는다 */
  function placeEggAt(r, c) {
    if (!inB(r, c) || !grid[r] || !grid[r][c] || crate[r][c]) return false;
    var old = grid[r][c];
    if (old.el && old.el.parentNode) old.el.parentNode.removeChild(old.el);
    var egg = makeGem('egg', '');
    grid[r][c] = egg;
    el.gems.appendChild(egg.el);
    place(egg, r, c, 0);
    return true;
  }

  /**
   * 미션 목표가 어떤 이유로 사라졌다면 다시 보충한다.
   * (알이 폭발에 날아갔거나, 상자·얼음이 목표보다 적게 남아 달성 불가능해지는 것 방지)
   */
  function topUpMission() {
    if (G.phase !== 'playing' || !G.goals.length) return;
    for (var i = 0; i < G.goals.length; i++) {
      var g = G.goals[i];
      var left = g.need - g.got;
      if (left <= 0) continue;

      if (g.k === 'egg') {
        var missing = left - countEggs();
        var placed = 0;
        while (missing > 0) {
          var spot = null;
          /* 알이 내려올 세로줄에 상자가 있으면 고르지 않는다 (알이 갇히는 자리 방지) */
          for (var c = 1; c < COLS - 1 && !spot; c++) {
            var colBlocked = false;
            /* 얼음도 알을 막는다(밀지 않으므로) — 얼음·상자가 있는 세로줄은 피한다 */
            for (var rr2 = 0; rr2 < ROWS; rr2++) if (crate[rr2][c] || ice[rr2][c]) { colBlocked = true; break; }
            if (colBlocked) continue;
            for (var r = 1; r <= 2 && !spot; r++) {
              if (grid[r] && grid[r][c] && !crate[r][c] && !ice[r][c] && grid[r][c].type !== 'egg') spot = { r: r, c: c };
            }
          }
          if (!spot || !placeEggAt(spot.r, spot.c)) break;
          missing--;
          placed++;
        }
        if (placed && window.Toast) Toast('🥚 황금알이 다시 내려왔어요');
      } else if (g.k === 'ice') {
        var have = countGrid(ice);
        var add = left - have;
        var blockedIce = {};
        for (var br = 0; br < ROWS; br++) {
          for (var bc = 0; bc < COLS; bc++) {
            if (crate[br][bc]) blockedIce[keyOf(br, bc)] = true;
            if (grid[br][bc] && grid[br][bc].type === 'egg') blockedIce[keyOf(br, bc)] = true;
          }
        }
        for (var guard = 0; guard < 60 && add > 0; guard++) {
          var rr = 2 + rnd(ROWS - 2), cc = rnd(COLS);
          if (ice[rr][cc] || crate[rr][cc] || !grid[rr][cc]) continue;
          /* v1.7.46 — 알 세로줄에도 얼음을 놓을 수 있다 (알은 얼음 앞에서 기다린다) */
          /* 새로 넣는 얼음이 '깰 수 없는 자리'를 만들면 넣지 않는다 */
          var tmp = {};
          for (var ir = 0; ir < ROWS; ir++) for (var ic = 0; ic < COLS; ic++) if (ice[ir][ic]) tmp[keyOf(ir, ic)] = true;
          tmp[keyOf(rr, cc)] = true;
          if (iceBad(tmp, rr, cc, blockedIce)) continue;
          ice[rr][cc] = true;
          add--;
        }
        if (add <= 0) syncLayers();
      } else if (g.k === 'crate') {
        var haveC = countGrid(crate);
        var addC = left - haveC;
        for (var guard2 = 0; guard2 < 40 && addC > 0; guard2++) {
          var r2 = 4 + rnd(ROWS - 4), c2 = rnd(COLS);
          if (crate[r2][c2] || ice[r2][c2] || !grid[r2][c2]) continue;
          if (grid[r2][c2].type === 'egg' || specOf(grid[r2][c2])) continue;
          /* 황금알이 내려오는 세로줄 아래에는 상자를 새로 깔지 않는다 */
          var eggAbove = false;
          for (var er = 0; er < r2; er++) if (grid[er][c2] && grid[er][c2].type === 'egg') eggAbove = true;
          if (eggAbove) continue;
          if (grid[r2][c2].el && grid[r2][c2].el.parentNode) grid[r2][c2].el.parentNode.removeChild(grid[r2][c2].el);
          grid[r2][c2] = null;
          crate[r2][c2] = true;
          addC--;
        }
        if (addC <= 0) syncLayers();
      }
    }
  }

  function collectEgg(r, c) {
    var g = grid[r] && grid[r][c];
    if (!g || g.type !== 'egg') return false;
    noteGoal('egg');
    popText(r, c, '🥚 보물!', 'is-special');
    ringAt(r, c, 'is-fly');
    if (window.Sfx) Sfx.egg();
    g.el.classList.add('is-clearing');
    grid[r][c] = null;
    setTimeout(function () {
      if (g.el.parentNode) g.el.parentNode.removeChild(g.el);
    }, 220);
    if (window.Confetti) window.Confetti(12);
    return true;
  }

  /** 바닥까지 내려온 황금알을 거둔다 */
  async function settleEggs() {
    var guard = 0;
    while (guard++ < 8) {
      var found = [];
      for (var c = 0; c < COLS; c++) {
        var g = grid[ROWS - 1][c];
        if (g && g.type === 'egg') found.push(c);
      }
      if (!found.length) return;
      found.forEach(function (c) { collectEgg(ROWS - 1, c); });
      await wait(280);
      await refill();
    }
  }

  /** 🥚 알이 아래 칸을 비키고 내려오기까지 기다리는 수 (v1.7.46 — 3수 체감 → 5수) */
  var EGG_PUSH_TURNS = 5;

  /**
   * 🥚 황금알이 움직이는 네 가지 길 (v1.7.46)
   * · 아래가 비면 중력으로 내려온다 (refill)
   * · 플레이어가 매치가 되는 스왑을 하면 그 방향으로 한 칸 움직인다 (attemptSwap)
   * · 바닥(맨 아랫줄)에 닿으면 거둔다 (settleEggs)
   * · EGG_PUSH_TURNS(5)수 연속으로 못 내려오면 아래 칸을 한 칸만 비키고 내려온다 (여기)
   *   → 알이 움직이면(스왑·중력·발동) 카운터는 0으로 돌아간다. 한 번에 한 칸만 움직인다.
   *   → ❄️ 얼음은 밀지 않는다(발동을 건너뛰고 다음 5수 뒤 다시 시도). 얼음 속 보석을 맞춰 깨면 길이 열린다.
   * 반환값: 이번 수에 길을 열어 내려온 알 수
   */
  async function descendEggs() {
    var moved = 0;
    for (var c = 0; c < COLS; c++) {
      for (var r = ROWS - 2; r >= 0; r--) {
        var g = grid[r][c];
        if (!g || g.type !== 'egg') continue;
        if (typeof g.lastRow === 'number' && g.lastRow !== r) g.stuck = 0;   /* 실제로 내려왔으면 대기 초기화 */
        g.lastRow = r;
        var belowCrate = !!(crate[r + 1][c]);
        var below = grid[r + 1][c];
        if (!belowCrate && !below) { g.stuck = 0; continue; }   /* 아래가 비면 refill 이 내려 준다 */
        if (below && below.type === 'egg') continue;             /* 아래 알이 먼저 */
        if (iceOn(r + 1, c)) { g.stuck = 0; continue; }          /* 얼음은 밀지 않는다 — 얼음 속 보석을 맞춰 길을 낸다 */
        g.stuck = (g.stuck || 0) + 1;
        if (g.stuck < EGG_PUSH_TURNS) continue;
        g.stuck = 0;
        if (belowCrate) { if (damageCrate(r + 1, c)) moved++; continue; }
        collect(below);
        addScore(BASE * 0.5);
        popText(r + 1, c, '⬇', 'is-special');
        below.el.classList.add('is-clearing');
        sparks(r + 1, c, colorOf(below));
        grid[r + 1][c] = null;
        (function (node) {
          setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 220);
        })(below.el);
        moved++;
      }
    }
    if (!moved) return 0;
    if (window.Sfx) { Sfx.pop(); setTimeout(function () { if (window.Sfx) Sfx.ice(); }, 120); }
    setCheer('🥚 5수 동안 못 내려와서 아래를 비키고 내려왔어요! 바닥에 닿으면 보물이에요');
    await wait(fxFast ? 120 : 240);
    await refill();
    await settleEggs();
    return moved;
  }

  /* ============================================================
     지우기 → 낙하 → 연쇄
     ============================================================ */
  function colorOf(g) {
    if (!g) return '#ffd166';
    if (g.type === 'rainbow') return '#ffb3d9';
    if (g.type === 'egg') return '#ffd166';
    return (Gems.COLORS[g.type] || {}).hex || '#ffd166';
  }

  /** 셀 집합을 실제로 지운다 (점수·수집·애니메이션) */
  async function clearCells(set, opts) {
    opts = opts || {};
    var keys = Object.keys(set);
    if (!keys.length) return 0;
    var mult = clamp(opts.mult || 1, 1, CASCADE_MAX);
    var kept = {};
    (opts.keep || []).forEach(function (k) { kept[keyOf(k.r, k.c)] = true; });

    var audioKind = '';
    var gems = 0, sumR = 0, sumC = 0, count = 0;
    var sparkBudget = keys.length > 20 ? 14 : 26;
    var iceHits = 0, crateHits = 0;

    keys.forEach(function (k) {
      var p = set[k];
      if (!p || !inB(p.r, p.c)) return;
      if (crate[p.r][p.c]) { if (damageCrate(p.r, p.c)) crateHits++; return; }
      var g = grid[p.r][p.c];
      if (!g) {
        if (ice[p.r][p.c] && breakIce(p.r, p.c)) iceHits++;
        return;
      }
      if (g.type === 'egg') return;                 // 보물은 폭발에 살아남는다
      collect(g);
      noteSpecial(specOf(g));
      gems++;
      sumR += p.r; sumC += p.c; count++;
      if (ice[p.r][p.c] && breakIce(p.r, p.c)) iceHits++;

      // 옆 칸 나무 상자도 함께 부서진다
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        if (inB(p.r + d[0], p.c + d[1]) && crate[p.r + d[0]][p.c + d[1]]) {
          if (damageCrate(p.r + d[0], p.c + d[1])) crateHits++;
        }
      });

      // ❄️ (v1.7.45) 옆 칸 얼음은 더 이상 함께 깨지지 않는다 —
      //    얼음은 '그 칸의 보석'이 줄 매치·특수 효과로 직접 지워질 때만 깨진다.
      //    (바로 옆 칸에서 터뜨려도 얼음 속 보석이 지워지지 않았으면 그대로 남는다)

      var sp = specOf(g);
      if (sp === 'rainbow') audioKind = 'rainbow';
      else if (sp === 'bomb' && audioKind !== 'rainbow') audioKind = 'bomb';
      else if (sp && audioKind === '') audioKind = 'rocket';
      if (sp === 'rocketH') beamAt(p.r, p.c, 'row');
      if (sp === 'rocketV') beamAt(p.r, p.c, 'col');
      if (sp === 'bomb') shockAt(p.r, p.c);

      if (kept[k]) return;
      g.el.classList.add('is-clearing');
      if (sparkBudget > 0) { sparks(p.r, p.c, colorOf(g)); sparkBudget--; }
    });

    var points = gems * BASE * mult + (opts.bonus || 0);
    if (count) {
      addScore(points, sumR / count, sumC / count, '+' + Math.round(points).toLocaleString('ko-KR'), mult > 1 ? 'is-combo' : '');
    } else {
      addScore(points);
    }
    G.runGems += gems;

    if (window.Sfx) {
      if (audioKind === 'rainbow') Sfx.rainbow();
      else if (audioKind === 'bomb') Sfx.bomb();
      else if (audioKind === 'rocket') Sfx.rocket();
      else if (gems > 0) {
        if (mult >= 2) { Sfx.cascade(mult); Sfx.blast(gems, mult); }
        else Sfx.match(1);
      }
    }

    await wait(fxFast ? 90 : 195);

    keys.forEach(function (k) {
      var p = set[k];
      var g = grid[p.r] && grid[p.r][p.c];
      if (!g) return;
      if (kept[k]) return;
      if (g.type === 'egg') return;
      if (g.el.parentNode) g.el.parentNode.removeChild(g.el);
      grid[p.r][p.c] = null;
    });
    return gems;
  }

  /**
   * 빈 칸 채우기 — 중력 + 새 보석 (상자·얼음은 낙하를 막는다)
   * ❄️ v1.7.46 — 얼음 칸도 상자처럼 '낙하 장벽'이다. 얼음 속 보석은 스와이프뿐 아니라
   *   중력으로도 움직이지 않는다(고정). 그래서 얼음 아래가 비면 그 구간만 따로 채워지고,
   *   얼음 위쪽 보석은 얼음 바로 위 칸에서 멈춘다.
   */
  function refill() {
    var jobs = [], pops = [];
    for (var c = 0; c < COLS; c++) {
      var r = ROWS - 1;
      while (r >= 0) {
        if (crate[r][c] || iceOn(r, c)) { r--; continue; }        /* 상자·얼음 칸은 통과하지 않는다 */
        var bottom = r, top = r;
        while (top - 1 >= 0 && !crate[top - 1][c] && !iceOn(top - 1, c)) top--;

        var write = bottom;
        for (var rr = bottom; rr >= top; rr--) {
          var g = grid[rr][c];
          if (!g) continue;
          if (write !== rr) {
            grid[write][c] = g;
            grid[rr][c] = null;
            if (g.type === 'egg') { g.stuck = 0; g.lastRow = write; }
            jobs.push({ g: g, from: rr, to: write, c: c });
          }
          write--;
        }
        var missing = write - top + 1;
        /* 구간 위가 얼음이면 새 보석이 얼음 칸을 통과해 떨어질 수 없다 → 그 자리에서 나타난다 */
        var cappedByIce = top > 0 && iceOn(top - 1, c);
        for (var i = 0; i < missing; i++) {
          var nr = write - i;
          var ng = makeGem(rnd(6), '');
          el.gems.appendChild(ng.el);
          if (cappedByIce) {
            place(ng, nr, c, 0);
            grid[nr][c] = ng;
            pops.push(ng);
          } else {
            place(ng, nr - missing - 1, c, 0);
            grid[nr][c] = ng;
            jobs.push({ g: ng, from: nr - missing, to: nr, c: c });
          }
        }
        r = top - 1;
      }
    }
    if (!jobs.length && !pops.length) return Promise.resolve();

    // 모든 낙하를 하나의 모션 루프에서 처리 (CSS 전환·강제 리플로우 없음)
    var anims = jobs.map(function (j) {
      var dist = Math.abs(j.to - j.from);
      var dur = fallDur(dist) * (j.g.type === 'egg' ? 0.9 : 1);
      return animateFall(j.g, j.c, j.from, j.to, dur);
    });
    // 얼음 밑에서 새로 생긴 보석은 얼음 칸을 지나지 않고 그 자리에서 살짝 커지며 나타난다
    pops.forEach(function (g) {
      var node = g.el;
      var v = visualOf(node);
      node.style.opacity = '0';
      anims.push(new Promise(function (res) {
        pushMotion(node, 170, function (p) {
          var e = Math.min(1, p * 1.5), sc = 0.84 + 0.16 * e;
          node.style.opacity = String(e);
          writeT(node, v.x, v.y, sc, sc);
        }, function () {
          node.style.opacity = '';
          writeT(node, v.x, v.y, 1, 1);
          res();
        });
      }));
    });
    return Promise.all(anims).then(function () { syncIceGems(); });
  }

  /* ============================================================
     한 수 처리
     ============================================================ */
  async function resolveCascades(startAt) {
    var cascade = startAt || 1;
    var t0 = Date.now();
    var myGen = gen;
    G.stage = 'cascade-' + cascade;
    while (true) {
      if (myGen !== gen) return;
      var groups = findGroups();
      if (!groups.length) break;

      var set = {};
      var keep = [];
      var created = 0;
      groups.forEach(function (grp) {
        var pos = grp.special ? specialPosFor(grp) : null;
        // 이미 특수 블록이 서 있는 칸은 '새 특수 자리'로 쓰지 않는다.
        // (스와이프로 옮긴 특수 블록이 매치에 묻혀 사라지지 않고 도착 칸에서 터지게)
        if (pos) {
          var at = grid[pos.r] && grid[pos.r][pos.c];
          if (at && specOf(at)) pos = null;
        }
        grp.cells.forEach(function (p) {
          if (pos && p.r === pos.r && p.c === pos.c) return;
          set[keyOf(p.r, p.c)] = p;
        });
        if (grp.special && pos) {
          var type = (grp.special === 'rainbow') ? 'rainbow' : grp.type;
          keep.push({ r: pos.r, c: pos.c, type: type, special: grp.special === 'rainbow' ? 'rainbow' : grp.special });
          created++;
        }
      });

      var triggers = {};
      expandSpecials(set, triggers);
      keep.forEach(function (k) {
        var g = grid[k.r][k.c];
        if (g && g.special) detonateAt(k.r, k.c, set, triggers);
      });

      G.stage = 'propel-' + cascade;
      await flyPropellers(set, null);
      expandSpecials(set, triggers);

      var bonus = 0;
      keep.forEach(function (k) {
        bonus += (k.special === 'rainbow') ? 300 : 150;
      });

      G.cascade = cascade;
      fxFast = cascade >= 6;
      G.bestCombo = Math.max(G.bestCombo, cascade);
      if (cascade >= 2) {
        comboBadge(cascade);
        setCheer('연쇄 콤보 x' + cascade + '! 멈추지 않아요');
      }

      G.stage = 'clear-' + cascade + '-' + Object.keys(set).length;
      await clearCells(set, { mult: cascade, keep: keep, bonus: bonus });
      G.stage = 'cleared-' + cascade;

      // 새 특수 블록 자리 만들기
      keep.forEach(function (k) {
        var g = grid[k.r][k.c];
        if (!g) {
          g = makeGem(k.type, k.special);
          el.gems.appendChild(g.el);
          place(g, k.r, k.c, 0);
          grid[k.r][k.c] = g;
        } else {
          g.type = k.type;
          g.special = k.special;
          paint(g);
        }
        G.runSpecials++;
        setCheer(SPECIAL_CHEER[k.special] || '특수 블록 완성! 한 번 누르면 발동해요');
        if (window.Sfx) Sfx.sparkle();
        popText(k.r, k.c, SPECIAL_POP[k.special] || '특수!', 'is-special');
      });

      await wait(keep.length ? 120 : 0);
      G.stage = 'refill-' + cascade;
      await refill();
      await settleEggs();
      G.stage = 'refilled-' + cascade;
      cascade++;
      if (Date.now() - t0 > 5200) fxFast = true;
      if (cascade > 12 || Date.now() - t0 > 10000) break;
    }
    comboBadge(0);
    G.cascade = 1;
    fxFast = false;
  }

  /** 두 칸을 맞바꾼 뒤 벌어지는 일 (콤보 포함) */
  /**
   * 두 칸을 맞바꾼다.
   * 반환값: true = 이 수를 처리했다(스왑·되돌리기 애니메이션까지 맡음)
   *          false = 아무것도 하지 않았다(잠금·빈 칸·얼음) → 드래그 쪽이 제자리로 돌린다
   * 🥚 v1.7.46 — 황금알도 스와이프 방향대로 움직인다. 단 매치가 생겨야만 성립하고(일반 보석과 같은 규칙),
   *   매치가 없으면 제자리로 돌아오며 이동 수를 쓰지 않는다.
   */
  async function attemptSwap(r1, c1, r2, c2) {
    if (G.busy || G.phase !== 'playing') return false;
    if (!inB(r1, c1) || !inB(r2, c2)) return false;
    if (Math.abs(r1 - r2) + Math.abs(c1 - c2) !== 1) return false;

    var a0 = grid[r1][c1];
    var b0 = grid[r2][c2];
    if (!a0 || !b0) return false;
    /* ❄️ 얼음에 갇힌 보석은 스와이프로 움직이지 않는다(알 포함) — 얼음 속 보석을 맞춰야 깨진다 */
    if (iceOn(r1, c1) || iceOn(r2, c2)) {
      shakeSwap(r1, c1, r2, c2);
      if (window.Sfx) Sfx.block();
      setCheer('❄️ 얼음에 갇힌 보석은 움직이지 않아요 · 얼음 속 보석을 맞추면 깨져요');
      return false;
    }
    var eggSwap = (a0.type === 'egg' || b0.type === 'egg');

    G.busy = true;
    var myGen = gen;
    G.stage = 'swap-start';
    stopHint();
    deselect();
    G.lastSwap = [{ r: r1, c: c1 }, { r: r2, c: c2 }];

    var a = grid[r1][c1];
    var b = grid[r2][c2];

    grid[r1][c1] = b;
    grid[r2][c2] = a;
    [a, b].forEach(function (g) {
      g.el.classList.add('is-swapping');
      setTimeout(function () { g.el.classList.remove('is-swapping'); }, SWAP_MS + 60);
    });
    if (window.Sfx) Sfx.swipe();
    G.stage = 'swap-anim';
    // 두 보석이 실제로 도착할 때까지 기다린다 (고정 대기 → 화면과 논리가 어긋나지 않게)
    await Promise.all([
      place(a, r2, c2, SWAP_MS, EASE_SWAP),
      place(b, r1, c1, SWAP_MS, EASE_SWAP)
    ]);
    if (myGen !== gen) return true;
    G.stage = 'swap-done';
    /* 🥚 스왑으로 알이 실제로 움직였으면 '못 내려온 수' 카운터를 0으로 */
    if (eggSwap) {
      [a, b].forEach(function (g) {
        if (g && g.type === 'egg') { g.stuck = 0; g.lastRow = (g === a ? r2 : r1); }
      });
    }

    var sa = specOf(a), sb = specOf(b);
    var aPos = { r: r2, c: c2 };          // 스왑 뒤 a 가 도착한 칸
    var bPos = { r: r1, c: c1 };          // 스왑 뒤 b 가 도착한 칸

    // ---- 특수 블록 조합 ----
    if (sa || sb) {
      var comboSet = comboPlan(a, b, aPos, bPos);
      if (comboSet) {
        G.movesLeft--;
        updateHud();
        G.stage = 'combo-plan';
        if (comboSet.convert) convertColor(comboSet.convert.type, comboSet.convert.special);
        G.stage = 'combo-converted';
        var trig = {};
        expandSpecials(comboSet.set, trig);
        if (comboSet.propeller) {
          G.stage = 'combo-fly';
          await flyPropellers(comboSet.set, comboSet.propeller);
          expandSpecials(comboSet.set, trig);
        }
        await clearCells(comboSet.set, { mult: 1, bonus: comboSet.bonus || 0 });
        if (myGen !== gen) return true;
        G.stage = 'combo-cleared';
        await wait(90);
        await refill();
        await settleEggs();
        if (myGen !== gen) return true;
        G.stage = 'combo-refilled';
        await resolveCascades(2);
        if (myGen !== gen) return true;
        G.stage = 'combo-cascaded';
        await afterMove();
        G.stage = 'combo-after';
        return true;
      }
    }

    // ---- 특수 블록을 다른 블록 쪽으로 스와이프: 매치가 안 생겨도 '도착한 칸'에서 발동 ----
    if ((sa || sb) && !eggSwap && !findGroups().length) {
      G.movesLeft--;
      updateHud();
      var spot = sa ? aPos : bPos;
      G.stage = 'swap-fire';
      await dischargeSpecial(spot.r, spot.c, { bonus: 90 });
      if (myGen !== gen) return true;
      G.stage = 'swap-fired';
      await afterMove();
      return true;
    }

    // ---- 일반 매치 ----
    if (!findGroups().length) {
      // 되돌리기 — 부드러운 스냅백
      grid[r1][c1] = a;
      grid[r2][c2] = b;
      if (window.Sfx) Sfx.wrong();
      shakeSwap(r1, c1, r2, c2);
      if (eggSwap) setCheer('🥚 알과 바꿔 줄 매치가 없어요 · 세 개가 나란히 맞아야 알이 움직여요');
      await Promise.all([
        place(a, r1, c1, 215, EASE_BACK),
        place(b, r2, c2, 215, EASE_BACK)
      ]);
      G.lastSwap = null;
      G.busy = false;
      scheduleHint();
      return true;                  // 되돌리기 애니메이션까지 처리했으니 드래그는 손대지 않는다
    }

    G.movesLeft--;
    updateHud();
    await resolveCascades(1);
    if (myGen !== gen) return true;
    await afterMove();
    return true;
  }

  function shakeSwap(r1, c1, r2, c2) {
    [grid[r1][c1], grid[r2][c2]].forEach(function (g) {
      if (!g) return;
      g.el.classList.add('is-wrong');
      setTimeout(function () { g.el.classList.remove('is-wrong'); }, 400);
    });
  }

  /** 특수 블록 두 개를 맞바꿨을 때의 폭발 계획 */
  function comboPlan(a, b, aPos, bPos) {
    var set = {};
    var bonus = 400;
    var convert = null;
    var propeller = null;
    function add(r, c) { if (inB(r, c)) set[keyOf(r, c)] = { r: r, c: c }; }
    function addRow(r) { for (var c = 0; c < COLS; c++) add(r, c); }
    function addCol(c) { for (var r = 0; r < ROWS; r++) add(r, c); }

    var sa = specOf(a), sb = specOf(b);

    // ---- 프로펠러 조합 ----
    if (sa === 'propeller' || sb === 'propeller') {
      // 프로펠러 + 프로펠러 → 3대가 목표 3곳으로
      if (sa === 'propeller' && sb === 'propeller') {
        add(aPos.r, aPos.c);
        add(bPos.r, bPos.c);
        return { set: set, bonus: 900, propeller: { count: 3 } };
      }
      // 무지개 + 프로펠러 → 그 색 전부가 프로펠러로 변해 함께 날아간다
      if (sa === 'rainbow' || sb === 'rainbow') {
        var propGem = sa === 'propeller' ? a : b;
        var rainbowPos = sa === 'rainbow' ? aPos : bPos;
        var propPos = sa === 'propeller' ? aPos : bPos;
        convert = { type: propGem.type, special: 'propeller' };
        for (var rr = 0; rr < ROWS; rr++) {
          for (var cc = 0; cc < COLS; cc++) {
            var g = grid[rr][cc];
            if (g && g.type === propGem.type && !specOf(g)) add(rr, cc);
          }
        }
        add(rainbowPos.r, rainbowPos.c);
        add(propPos.r, propPos.c);
        return { set: set, bonus: 1300, convert: convert, propeller: { count: 6, mass: true } };
      }
      // 프로펠러 + 로켓/폭탄 → 목표 칸으로 날아가 그 자리에서 터뜨린다
      var other = sa === 'propeller' ? b : a;
      var otherPos = sa === 'propeller' ? bPos : aPos;
      var pulse = sa === 'propeller' ? aPos : bPos;
      if (isRocket(other.special) || other.special === 'bomb') {
        add(pulse.r, pulse.c);
        add(otherPos.r, otherPos.c);
        return {
          set: set, bonus: 850,
          propeller: { count: 1, carry: other.special }
        };
      }
    }

    // 무지개 + 무지개 → 보드 전체
    if (sa === 'rainbow' && sb === 'rainbow') {
      for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) add(r, c);
      add(aPos.r, aPos.c); add(bPos.r, bPos.c);
      return { set: set, bonus: 1500 };
    }

    // 무지개 + (로켓/폭탄) → 그 색 전부를 그 특수 블록으로
    if (sa === 'rainbow' || sb === 'rainbow') {
      var other2 = sa === 'rainbow' ? b : a;
      var otherPos2 = sa === 'rainbow' ? bPos : aPos;
      var rainbowPos2 = sa === 'rainbow' ? aPos : bPos;
      if (isRocket(specOf(other2)) || specOf(other2) === 'bomb') {
        convert = { type: other2.type, special: specOf(other2) };
        for (var r2 = 0; r2 < ROWS; r2++) {
          for (var c2 = 0; c2 < COLS; c2++) {
            var g2 = grid[r2][c2];
            if (g2 && g2.type === other2.type) add(r2, c2);
          }
        }
        add(rainbowPos2.r, rainbowPos2.c);
        add(otherPos2.r, otherPos2.c);
        return { set: set, bonus: 1200, convert: convert };
      }
      // 무지개 + 일반 보석 → 그 색 전부
      var target = other2.type;
      if (typeof target === 'number') {
        for (var r3 = 0; r3 < ROWS; r3++) {
          for (var c3 = 0; c3 < COLS; c3++) {
            var g3 = grid[r3][c3];
            if (g3 && g3.type === target) add(r3, c3);
          }
        }
        add(rainbowPos2.r, rainbowPos2.c);
        add(otherPos2.r, otherPos2.c);
        return { set: set, bonus: 500 };
      }
      return null;
    }

    if (sa && sb) {
      // 로켓 + 로켓 → 십자
      if (isRocket(sa) && isRocket(sb)) {
        addRow(aPos.r); addCol(aPos.c);
        add(bPos.r, bPos.c);
        return { set: set, bonus: 600 };
      }
      // 폭탄 + 폭탄 → 5×5
      if (sa === 'bomb' && sb === 'bomb') {
        for (var dr = -2; dr <= 2; dr++) {
          for (var dc = -2; dc <= 2; dc++) add(aPos.r + dr, aPos.c + dc);
        }
        return { set: set, bonus: 700 };
      }
      // 로켓 + 폭탄 → 3줄 가로 + 3줄 세로
      if ((isRocket(sa) && sb === 'bomb') || (sa === 'bomb' && isRocket(sb))) {
        for (var k = -1; k <= 1; k++) {
          addRow(aPos.r + k);
          addCol(aPos.c + k);
        }
        add(bPos.r, bPos.c);
        return { set: set, bonus: 800 };
      }
    }
    return null;
  }

  function isRocket(s) { return s === 'rocketH' || s === 'rocketV'; }

  function convertColor(type, special) {
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var g = grid[r][c];
        if (g && g.type === type && !specOf(g)) {
          g.special = special;
          paint(g);
        }
      }
    }
    if (window.Sfx) Sfx.charge();
  }

  /* ============================================================
     한 수가 끝난 뒤 — 목표 확인 / 게임오버 / 셔플
     ============================================================ */
  async function afterMove() {
    G.lastSwap = null;
    G.stage = 'after-move';
    var myGen = gen;
    await wait(100);
    if (myGen !== gen) return;
    /* 🥚 바닥에 닿은 알을 거두고, 5수 동안 못 내려온 알은 아래를 한 칸 비키고 내려온다 (v1.7.46) */
    await settleEggs();
    if (myGen !== gen) return;
    await descendEggs();
    if (myGen !== gen) return;
    updateGoals();
    topUpMission();

    if (goalsMet()) {
      await levelClear();
      return;
    }
    if (G.movesLeft <= 0) {
      gameOver();
      return;
    }
    if (!hasMove()) {
      G.stage = 'shuffle';
      await shuffleBoard();
    }
    G.stage = 'after-done';
    G.busy = false;
    scheduleHint();
  }

  function goalsMet() {
    if (G.score - G.levelStartScore < G.scoreTarget) return false;
    for (var i = 0; i < G.goals.length; i++) {
      if (G.goals[i].got < G.goals[i].need) return false;
    }
    return true;
  }

  async function levelClear() {
    G.stage = 'level-clear';
    G.phase = 'clear';
    var myGen = gen;
    stopHint();
    var stars = G.movesLeft >= 5 ? 3 : (G.movesLeft >= 2 ? 2 : 1);
    var shots = Math.min(8, G.movesLeft);
    await fever();
    if (myGen !== gen) return;
    saveRun();
    if (window.GameStats) GameStats.recordLevelClear();
    if (window.App) App.onLevelClear(G);
    if (window.Sfx) { Sfx.clear(); setTimeout(function () { Sfx.win(); }, 260); }
    if (window.Confetti) window.Confetti(40);

    if (el.clearTitle) el.clearTitle.textContent = '레벨 ' + G.level + ' 클리어!';
    if (el.clearScore) el.clearScore.textContent = G.score.toLocaleString('ko-KR');
    if (el.clearNote) {
      el.clearNote.textContent = shots > 0
        ? '남은 이동 ' + shots + '번으로 로켓 피버!'
        : '딱 맞춰 클리어했어요!';
    }
    if (el.stars) {
      el.stars.innerHTML = '★★★'.split('').map(function (s, i) {
        return '<span class="' + (i < stars ? 'on' : 'off') + '">★</span>';
      }).join('');
    }
    if (el.clear) el.clear.hidden = false;
    G.runLevels++;
    G.busy = true;
  }

  /** 남은 이동만큼 로켓을 쏘는 피버 타임 */
  async function fever() {
    G.stage = 'fever';
    var myGen = gen;
    var shots = Math.min(8, G.movesLeft);
    if (shots <= 0) return;
    var set = {};
    for (var i = 0; i < shots; i++) {
      if (myGen !== gen) return;
      if (G.movesLeft <= 0) break;
      G.movesLeft--;
      updateHud();
      G.stage = 'fever-' + i;
      var horizontal = Math.random() < 0.5;
      var r = rnd(ROWS), c = rnd(COLS);
      await flyRocket(horizontal, r, c);
      for (var k = 0; k < (horizontal ? COLS : ROWS); k++) {
        if (horizontal) { if (grid[r][k]) set[keyOf(r, k)] = { r: r, c: k }; }
        else { if (grid[k][c]) set[keyOf(k, c)] = { r: k, c: c }; }
      }
      if (window.Sfx) Sfx.rocket();
    }
    var trig = {};
    expandSpecials(set, trig);
    await clearCells(set, { mult: 2, bonus: 0 });
    if (myGen !== gen) return;
    await refill();
    await settleEggs();
    comboBadge(0);
  }

  function flyRocket(horizontal, r, c) {
    return new Promise(function (res) {
      var d = document.createElement('div');
      d.className = 'ry-rocket' + (horizontal ? ' is-h' : ' is-v');
      d.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true"><use href="#ovRocket"></use></svg>';
      if (horizontal) {
        d.style.left = '-12.5%';
        d.style.top = (r * 12.5) + '%';
      } else {
        d.style.left = (c * 12.5) + '%';
        d.style.top = '-12.5%';
      }
      el.fx.appendChild(d);
      setTimeout(function () { d.remove(); res(); }, 380);
    });
  }

  function gameOver() {
    G.phase = 'over';
    stopHint();
    saveRun();
    if (window.App) App.finishRun(G);
    if (window.Sfx) Sfx.over();
    if (el.finalScore) el.finalScore.textContent = G.score.toLocaleString('ko-KR');
    if (el.bestNote) {
      var best = window.Store ? Store.best('royal') : 0;
      el.bestNote.textContent = '최고 기록 ' + Math.max(best, G.score).toLocaleString('ko-KR') + '점';
    }
    if (el.runNote) el.runNote.textContent = '레벨 ' + G.level + ' · 보석 ' + G.runGems.toLocaleString('ko-KR') + '개 · 최고 콤보 x' + G.bestCombo;
    if (el.over) el.over.hidden = false;
    G.busy = true;
  }

  function saveRun() {
    if (window.GameStats) {
      GameStats.recordScore('royal', G.score);
      if (G.runGems) GameStats.recordGems(G.runGems);
      if (G.runSpecials) GameStats.recordSpecials(G.runSpecials);
    }
  }

  /* ============================================================
     가능한 수 / 힌트 / 셔플
     ============================================================ */
  function matchAround(r, c) {
    var g = grid[r] && grid[r][c];
    if (!g || typeof g.type !== 'number') return false;
    var n = 1, i;
    for (i = c - 1; i >= 0 && grid[r][i] && grid[r][i].type === g.type; i--) n++;
    for (i = c + 1; i < COLS && grid[r][i] && grid[r][i].type === g.type; i++) n++;
    if (n >= 3) return true;
    n = 1;
    for (i = r - 1; i >= 0 && grid[i][c] && grid[i][c].type === g.type; i--) n++;
    for (i = r + 1; i < ROWS && grid[i][c] && grid[i][c].type === g.type; i++) n++;
    return n >= 3;
  }

  /** (r,c) 를 지나는 2×2 정사각형이 있는지 */
  function squareAround(r, c) {
    for (var dr = -1; dr <= 0; dr++) {
      for (var dc = -1; dc <= 0; dc++) {
        var r0 = r + dr, c0 = c + dc;
        if (r0 < 0 || c0 < 0 || r0 + 1 >= ROWS || c0 + 1 >= COLS) continue;
        var a = grid[r0][c0], b = grid[r0][c0 + 1], d = grid[r0 + 1][c0], e = grid[r0 + 1][c0 + 1];
        if (!a || !b || !d || !e) continue;
        if (typeof a.type !== 'number') continue;
        if (a.type === b.type && b.type === d.type && d.type === e.type) return true;
      }
    }
    return false;
  }

  function swapCreatesMatch(r1, c1, r2, c2) {
    var a = grid[r1][c1], b = grid[r2][c2];
    if (!a || !b) return false;
    if (iceOn(r1, c1) || iceOn(r2, c2)) return false;   /* 얼음에 갇힌 보석은 교환 불가 */
    /* 🥚 v1.7.46 — 황금알도 보석과 맞바꿀 수 있다. 알은 색이 없으니
       '알 칸으로 들어간 보석'이 줄·네모 매치를 만들 때만 성립한다 */
    var aEgg = a.type === 'egg', bEgg = b.type === 'egg';
    if (aEgg && bEgg) return false;
    grid[r1][c1] = b; grid[r2][c2] = a;
    var ok;
    if (aEgg) ok = matchAround(r1, c1) || squareAround(r1, c1);
    else if (bEgg) ok = matchAround(r2, c2) || squareAround(r2, c2);
    else ok = matchAround(r1, c1) || matchAround(r2, c2) || squareAround(r1, c1) || squareAround(r2, c2);
    grid[r1][c1] = a; grid[r2][c2] = b;
    return ok;
  }

  function findMove() {
    var r, c, g;
    // 특수 블록을 살릴 수 있는 수를 먼저 (힌트가 특수 블록을 짚어 준다)
    for (r = 0; r < ROWS; r++) {
      for (c = 0; c < COLS; c++) {
        g = grid[r][c];
        if (!g || !specOf(g) || iceOn(r, c)) continue;
        var dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
        for (var d = 0; d < dirs.length; d++) {
          var rr = r + dirs[d][0], cc = c + dirs[d][1];
          if (!inB(rr, cc) || !grid[rr][cc] || iceOn(rr, cc)) continue;
          if (specOf(grid[rr][cc])) return [{ r: r, c: c }, { r: rr, c: cc }];
          if (swapCreatesMatch(r, c, rr, cc)) return [{ r: r, c: c }, { r: rr, c: cc }];
        }
      }
    }
    // 황금알 목표 — 알 아래쪽을 지우는 수를 먼저 보여 준다
    var eggGoal = false;
    for (var gi = 0; gi < G.goals.length; gi++) {
      if (G.goals[gi].k === 'egg' && G.goals[gi].got < G.goals[gi].need) eggGoal = true;
    }
    if (eggGoal) {
      var eggRow = {};
      for (r = 0; r < ROWS; r++) {
        for (c = 0; c < COLS; c++) {
          g = grid[r][c];
          if (g && g.type === 'egg') eggRow[c] = r;
        }
      }
      for (r = 0; r < ROWS; r++) {
        for (c = 0; c < COLS; c++) {
          if (eggRow[c] === undefined || r <= eggRow[c]) continue;
          if (c + 1 < COLS && swapCreatesMatch(r, c, r, c + 1)) return [{ r: r, c: c }, { r: r, c: c + 1 }];
          if (r + 1 < ROWS && swapCreatesMatch(r, c, r + 1, c)) return [{ r: r, c: c }, { r: r + 1, c: c }];
          if (r > 0 && swapCreatesMatch(r, c, r - 1, c)) return [{ r: r, c: c }, { r: r - 1, c: c }];
        }
      }
    }
    for (r = 0; r < ROWS; r++) {
      for (c = 0; c < COLS; c++) {
        g = grid[r][c];
        if (!g) continue;
        if (iceOn(r, c)) continue;                      /* 얼음에 갇힌 보석은 옮길 수 없다 */
        if (specOf(g) === 'rainbow') {
          if (c + 1 < COLS && grid[r][c + 1] && !iceOn(r, c + 1)) return [{ r: r, c: c }, { r: r, c: c + 1 }];
          if (c > 0 && grid[r][c - 1] && !iceOn(r, c - 1)) return [{ r: r, c: c }, { r: r, c: c - 1 }];
          if (r + 1 < ROWS && grid[r + 1][c] && !iceOn(r + 1, c)) return [{ r: r, c: c }, { r: r + 1, c: c }];
          if (r > 0 && grid[r - 1][c] && !iceOn(r - 1, c)) return [{ r: r, c: c }, { r: r - 1, c: c }];
        }
        if (c + 1 < COLS && swapCreatesMatch(r, c, r, c + 1)) {
          return [{ r: r, c: c }, { r: r, c: c + 1 }];
        }
        if (r + 1 < ROWS && swapCreatesMatch(r, c, r + 1, c)) {
          return [{ r: r, c: c }, { r: r + 1, c: c }];
        }
      }
    }
    return null;
  }

  function hasMove() { return !!findMove(); }

  async function shuffleBoard() {
    if (window.Toast) Toast('움직일 수 있는 수가 없어서 섞었어요');
    if (window.Sfx) Sfx.pop();
    var guard = 0;
    do {
      var slots = [];
      for (var r = 0; r < ROWS; r++) {
        for (var c = 0; c < COLS; c++) {
          var g = grid[r][c];
          /* 얼음에 갇힌 보석·황금알·특수 블록은 제자리에 둔 채 나머지만 섞는다 */
          if (g && typeof g.type === 'number' && !g.special && !iceOn(r, c)) slots.push({ r: r, c: c });
        }
      }
      if (slots.length < 4) break;
      var types = slots.map(function (s) { return grid[s.r][s.c].type; });
      for (var i = types.length - 1; i > 0; i--) {
        var j = rnd(i + 1);
        var t = types[i]; types[i] = types[j]; types[j] = t;
      }
      slots.forEach(function (s, k) {
        var gem = grid[s.r][s.c];
        if (gem.type === types[k]) return;
        gem.type = types[k];
        paint(gem);
        gem.el.classList.add('is-spin');
        (function (node) { setTimeout(function () { node.classList.remove('is-spin'); }, 500); })(gem.el);
      });
      guard++;
    } while (guard < 80 && (runsOf().length || squaresOf().length || !hasMove()));
    /* 얼음 때문에 아무 수도 둘 수 없는 판이면 — 얼음 한 칸을 살짝 깨서 길을 낸다 */
    if (!hasMove() && countGrid(ice) > 0) {
      for (var rr = 0; rr < ROWS && !hasMove(); rr++) {
        for (var cc = 0; cc < COLS && !hasMove(); cc++) {
          if (ice[rr][cc] && !crate[rr][cc] && grid[rr][cc]) {
            ice[rr][cc] = false;
            syncLayers();
            noteGoal('ice');
            if (window.Toast) Toast('❄️ 얼음 한 칸이 녹아 길이 열렸어요');
          }
        }
      }
    }
    /* v1.7.46 — 그래도 둘 수 있는 수가 없으면(얼음 고정으로 판이 굳는 경우) 로켓 하나를 놓아 길을 낸다 */
    if (!hasMove()) {
      for (var r3 = ROWS - 1; r3 >= 0 && !hasMove(); r3--) {
        for (var c3 = 0; c3 < COLS && !hasMove(); c3++) {
          var g3 = grid[r3][c3];
          if (!g3 || typeof g3.type !== 'number' || specOf(g3)) continue;
          if (iceOn(r3, c3) || crate[r3][c3]) continue;
          g3.special = 'rocketH';
          paint(g3);
          if (window.Toast) Toast('🚀 길이 막혀 로켓 하나를 드렸어요 · 눌러서 길을 열어요');
        }
      }
    }
    await wait(500);
  }

  function scheduleHint() {
    stopHint();
    if (G.phase !== 'playing') return;
    hintTimer = setTimeout(function () {
      if (G.busy || G.phase !== 'playing') return;
      var mv = findMove();
      if (!mv) return;
      hintCells = mv;
      hintCells.forEach(function (p) {
        var g = grid[p.r][p.c];
        if (g) g.el.classList.add('is-hint');
      });
      hintOn = true;
      if (el.hint) el.hint.textContent = '이 두 보석을 바꿔 볼까요?';
    }, HINT_DELAY);
  }

  function stopHint() {
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
    if (hintOn) {
      hintCells.forEach(function (p) {
        var g = grid[p.r] && grid[p.r][p.c];
        if (g) g.el.classList.remove('is-hint');
      });
      hintOn = false;
      hintCells = [];
      if (el.hint) el.hint.textContent = HINT_TEXT;
    }
  }

  /* ============================================================
     안전장치 — 어떤 기기에서 예외가 나도 보드가 잠기지 않게
     ============================================================ */
  /** 비동기 한 수 처리에서 예외가 나면 잠금을 풀고 보드를 제자리로 되돌린다 */
  function runGuarded(p) {
    if (!p || typeof p.then !== 'function') return p;
    return p.then(null, function (err) {
      onRunError(err);
    });
  }

  function onRunError(err) {
    var msg = (err && (err.message || err)) || 'unknown';
    if (window.console && console.warn) console.warn('[royal]', msg);
    if (window.CoaDiagNote) window.CoaDiagNote('game', msg);
    recoverFromHang('error');
  }

  /** 애니메이션·드래그가 어떤 이유로 멈춰도 입력을 다시 받을 수 있게 푼다 */
  function recoverFromHang(reason) {
    G.busy = false;
    G.stage = 'recovered:' + reason;
    drag = null;
    stopHint();
    clearMotions();
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var g = grid[r] && grid[r][c];
        if (!g || !g.el) continue;
        writeT(g.el, c, r, 1, 1);
        g.el.classList.remove('is-clearing', 'is-swapping');
        g.el.classList.remove('is-selected');
        g.el.classList.remove('is-dragging');
      }
    }
    if (el.fx) el.fx.innerHTML = '';
    updateHud();
    if (G.phase === 'playing') scheduleHint();
  }

  /** 일정 시간 동안 상태가 전혀 움직이지 않으면 자동으로 풀어 준다 */
  function startWatchdog() {
    if (watchdogTimer) return;
    watchdogTimer = setInterval(function () {
      if (G.phase !== 'playing') { lastStage = ''; return; }
      var now = Date.now();
      if (G.stage !== lastStage) { lastStage = G.stage; lastStageAt = now; return; }
      if (G.busy && now - lastStageAt > 7000) recoverFromHang('watchdog');
    }, 1000);
  }

  /* ============================================================
     입력 — 스와이프 & 탭-탭
     · Pointer Events 를 먼저 쓰고, 포인터 이벤트가 없는 브라우저
       (구형 안드로이드 웹뷰 · iOS 12 이하 · 일부 인앱 브라우저)는
       Touch Events 로 그대로 이어받는다. 한 기기에서 둘이 겹쳐
       두 번 처리되는 일은 없다(포인터가 터치를 처리하면 터치 경로를 끈다).
     · setPointerCapture 실패 · pointercancel · 예외로 드래그가 끊겨도
       상태가 잠기지 않는다.
     ============================================================ */
  var pointerTouchSeen = false;   // 이 브라우저의 포인터 이벤트가 터치까지 처리한다

  /* ---- 보드 좌표 ----
     v1.7.45: 좌표는 '보석 레이어(#ryGems)' 기준으로 잰다.
     보석은 inset:3px 레이어 안에서 12.5% 칸으로 그려지므로, 테두리를 포함한 보드
     사각형으로 계산하면 가장자리에서 최대 3px(한 칸의 약 7%)씩 어긋나 다른 칸을
     집을 수 있었다. 레이어가 아직 0 크기면 fitBoard() 로 한 번 더 시도한다. */
  function boardMetrics() {
    var node = el.gems || el.board;
    var rect = node ? node.getBoundingClientRect() : null;
    if (!rect || !rect.width || !rect.height) {
      fitBoard();
      node = el.gems || el.board;
      rect = node ? node.getBoundingClientRect() : null;
    }
    if (!rect || !rect.width || !rect.height) {
      var w = (el.board && (el.board.offsetWidth || el.board.clientWidth)) || 0;
      var h = (el.board && (el.board.offsetHeight || el.board.clientHeight)) || 0;
      if (!w || !h) return null;
      rect = { left: 0, top: 0, width: w, height: h };
    }
    return {
      left: rect.left, top: rect.top, width: rect.width, height: rect.height,
      cw: rect.width / COLS, ch: rect.height / ROWS
    };
  }

  function cellFromPoint(clientX, clientY, m) {
    m = m || boardMetrics();
    if (!m || !m.width || !m.height) return null;
    if (clientX < m.left || clientY < m.top || clientX > m.left + m.width || clientY > m.top + m.height) return null;
    var c = Math.min(COLS - 1, Math.floor((clientX - m.left) / m.width * COLS));
    var r = Math.min(ROWS - 1, Math.floor((clientY - m.top) / m.height * ROWS));
    return { r: r, c: c };
  }

  function select(r, c) {
    deselect();
    var g = grid[r] && grid[r][c];
    if (!g) return;
    selected = { r: r, c: c };
    g.el.classList.add('is-selected');
  }

  function deselect() {
    if (!selected) return;
    var g = grid[selected.r] && grid[selected.r][selected.c];
    if (g) g.el.classList.remove('is-selected');
    selected = null;
  }

  /* ---- 드래그 상태 기계 (포인터·터치·마우스가 함께 쓴다) ----
     v1.7.45 '부드러움' 개선
     · 방향 판정 문턱 3px (예전 max(4px, 한 칸의 14%)) → 손가락이 거의 바로 따라온다
     · 방향을 정하는 순간 두 보석의 진행 중 모션을 취소해 낙하·복귀 애니메이션과 싸우지 않는다
     · 한 칸의 32% 이상 끌면 교환, 16% 이상 + 빠른 플릭(0.55px/ms)도 교환
     · 0.42칸 미만이면 더 우세한 축으로 바꿀 수 있다 (축 재선택)
     · 칸 크기·보드 위치는 드래그 시작 때 한 번만 읽는다 (프레임마다 레이아웃 계산 X)
     · 교환이 거절되면(알·얼음·빈 칸·잠금) 반드시 제자리로 되돌린다
   */
  var DRAG_DIR_PX = 3;
  var DRAG_STEAL = 0.42;
  var COMMIT_RATIO = 0.32;
  var FLICK_RATIO = 0.16;
  var FLICK_SPEED = 0.55;

  function nowMs() {
    return (window.performance && window.performance.now) ? window.performance.now() : Date.now();
  }

  function dragStart(x, y, id) {
    if (drag) return false;                       // 두 번째 손가락은 무시
    if (G.phase !== 'playing' || G.busy) return false;
    var m = boardMetrics();
    var p = cellFromPoint(x, y, m);
    if (!p) return false;
    var g = grid[p.r] && grid[p.r][p.c];
    if (!g) return false;                         // 빈 칸(상자·알이 빠진 칸)에서는 시작하지 않는다
    var t = nowMs();
    drag = {
      id: id, r: p.r, c: p.c, m: m,
      x0: x, y0: y, dir: null, dx: 0, dy: 0, nr: p.r, nc: p.c,
      lx: x, ly: y, lt: t, vx: 0, vy: 0, warned: false,
      a: null, b: null, br: p.r, bc: p.c
    };
    stopHint();
    hideMission();                               // 미션 배너는 첫 터치에 바로 닫힌다 (게임은 계속)
    return true;
  }

  function dragWarn(d, nr, nc, msg) {
    shakeSwap(d.r, d.c, nr, nc);
    if (window.Sfx) Sfx.block();
    setCheer(msg);
    d.warned = true;
  }

  /** 지금 움직일 방향축을 고른다 — 옮길 수 없는 대상(얼음·빈 칸)이면 null
   *  🥚 v1.7.46 — 황금알도 일반 보석처럼 끌어 볼 수 있다(매치가 생겨야 교환 성립) */
  function dragAxis(d, dx, dy) {
    var dir = Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v';
    var nr = d.r + (dir === 'v' ? (dy > 0 ? 1 : -1) : 0);
    var nc = d.c + (dir === 'h' ? (dx > 0 ? 1 : -1) : 0);
    if (!inB(nr, nc)) return null;
    var a = grid[d.r] && grid[d.r][d.c];
    var b = grid[nr] && grid[nr][nc];
    if (!a || !b) return null;
    if (iceOn(d.r, d.c) || iceOn(nr, nc)) {
      if (!d.warned) dragWarn(d, nr, nc, '❄️ 얼음에 갇힌 보석은 움직이지 않아요 · 얼음 속 보석을 맞추면 깨져요');
      return null;
    }
    return { dir: dir, nr: nr, nc: nc, a: a, b: b };
  }

  /** 고른 축에 두 보석을 붙인다 (축을 바꾸면 예전 상대는 제자리로) */
  function dragAttach(d, ax) {
    if (d.b && d.b !== ax.b) place(d.b, d.br, d.bc, 0);
    d.dir = ax.dir; d.nr = ax.nr; d.nc = ax.nc;
    d.a = ax.a; d.b = ax.b; d.br = ax.nr; d.bc = ax.nc;
    cancelMotion(d.a.el);                        // 진행 중이던 낙하·복귀와 싸우지 않게
    cancelMotion(d.b.el);
    d.a.el.classList.remove('is-selected');
    d.a.el.classList.add('is-dragging');
    deselect();
  }

  function dragDetach(d) {
    if (d && d.a && d.a.el) d.a.el.classList.remove('is-dragging');
  }

  function dragMove(x, y) {
    if (!drag) return false;
    var d = drag;
    var m = d.m || boardMetrics();
    if (!m || !m.cw) return false;
    var px = m.cw;
    var dx = x - d.x0, dy = y - d.y0;

    var t = nowMs();
    var dt = Math.max(1, t - d.lt);
    d.vx = (x - d.lx) / dt;                      // px/ms — 손을 뗄 때 플릭 판정에 쓴다
    d.vy = (y - d.ly) / dt;
    d.lx = x; d.ly = y; d.lt = t;

    if (!d.dir) {
      if (Math.abs(dx) < DRAG_DIR_PX && Math.abs(dy) < DRAG_DIR_PX) return false;
      var ax = dragAxis(d, dx, dy);
      if (!ax) return false;
      dragAttach(d, ax);
    } else if (Math.abs(d.dx) < px * DRAG_STEAL && Math.abs(d.dy) < px * DRAG_STEAL) {
      /* 아직 많이 끌지 않았으면 더 우세한 축으로 바꿀 수 있다 */
      var along0 = d.dir === 'h' ? dx : dy;
      var cross = d.dir === 'h' ? dy : dx;
      if (Math.abs(cross) > Math.abs(along0) + 3) {
        var ax2 = dragAxis(d, dx, dy);
        if (ax2 && (ax2.dir !== d.dir || ax2.nr !== d.nr || ax2.nc !== d.nc)) dragAttach(d, ax2);
      }
    }
    if (!d.dir) return false;

    var along = d.dir === 'h' ? dx : dy;
    along = clamp(along, -px, px);
    d.dx = d.dir === 'h' ? along : 0;
    d.dy = d.dir === 'v' ? along : 0;

    var ax3 = (d.dx / px) * 100;
    var ay3 = (d.dy / px) * 100;
    d.a.el.style.transform = 'translate3d(' + (d.c * 100 + ax3) + '%,' + (d.r * 100 + ay3) + '%,0)';
    d.b.el.style.transform = 'translate3d(' + (d.nc * 100 - ax3) + '%,' + (d.nr * 100 - ay3) + '%,0)';
    return true;
  }

  function dragSnapBack(d) {
    if (!d) return;
    if (d.a) place(d.a, d.r, d.c, 170, EASE_OUT);
    if (d.b) place(d.b, d.br, d.bc, 170, EASE_OUT);
  }

  /** 드래그로 고른 두 칸을 교환한다 — 거절되면 반드시 제자리로 */
  function dragCommit(d, r2, c2) {
    var done = attemptSwap(d.r, d.c, r2, c2);
    if (done && typeof done.then === 'function') {
      runGuarded(done.then(function (ok) { if (!ok) dragSnapBack(d); }));
      return;
    }
    if (!done) dragSnapBack(d);
  }

  function dragEnd(x, y, cancelled) {
    if (!drag) return;
    var d = drag;
    drag = null;
    dragDetach(d);
    if (cancelled) {
      dragSnapBack(d);
      scheduleHint();
      return;
    }

    if (!d.dir) {
      // 움직임 이벤트가 한 번도 없었어도, 손을 뗀 칸이 이웃이면 스와이프로 인정
      var up = (typeof x === 'number') ? cellFromPoint(x, y, d.m) : null;
      if (up && (up.r !== d.r || up.c !== d.c) && Math.abs(up.r - d.r) + Math.abs(up.c - d.c) === 1) {
        dragCommit(d, up.r, up.c);
        return;
      }
      handleTap(d.r, d.c);
      return;
    }
    var px = (d.m && d.m.cw) || cellPx();
    var along = d.dir === 'h' ? d.dx : d.dy;
    var speed = Math.abs(d.dir === 'h' ? d.vx : d.vy);
    var far = Math.abs(along) > px * COMMIT_RATIO;
    var flick = Math.abs(along) > px * FLICK_RATIO && speed > FLICK_SPEED;
    if (far || flick) dragCommit(d, d.nr, d.nc);
    else dragSnapBack(d);
  }

  /* ---- Pointer Events ---- */
  function onPointerDown(e) {
    if (e && e.pointerType === 'touch') pointerTouchSeen = true;
    if (!dragStart(e.clientX, e.clientY, e.pointerId)) return;
    try { el.board.setPointerCapture(e.pointerId); } catch (err) { /* 캡처 실패해도 보드 리스너로 계속 받는다 */ }
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (dragMove(e.clientX, e.clientY) && e.cancelable) {
      try { e.preventDefault(); } catch (err) { /* noop */ }
    }
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    try { el.board.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
    dragEnd(e.clientX, e.clientY, false);
  }

  function onPointerCancel(e) {
    if (!drag) return;
    if (e && e.pointerId !== undefined && e.pointerId !== drag.id) return;
    dragEnd(undefined, undefined, true);
  }

  /* ---- Touch Events 폴백 (포인터 이벤트가 없는 브라우저) ---- */
  function touchOf(e) {
    var t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
    return t ? { x: t.clientX, y: t.clientY } : null;
  }

  function onTouchStart(e) {
    if (pointerTouchSeen) return;
    var p = touchOf(e);
    if (!p) return;
    if (dragStart(p.x, p.y, 'touch')) {
      if (e.cancelable) { try { e.preventDefault(); } catch (err) { /* noop */ } }
    }
  }

  function onTouchMove(e) {
    if (pointerTouchSeen || !drag) return;
    var p = touchOf(e);
    if (!p) return;
    dragMove(p.x, p.y);
    if (e.cancelable) { try { e.preventDefault(); } catch (err) { /* noop */ } }
  }

  function onTouchEnd(e) {
    if (pointerTouchSeen || !drag) return;
    var p = touchOf(e);
    dragEnd(p ? p.x : undefined, p ? p.y : undefined, false);
    if (e.cancelable) { try { e.preventDefault(); } catch (err) { /* noop */ } }
  }

  function onTouchCancel() {
    if (pointerTouchSeen || !drag) return;
    dragEnd(undefined, undefined, true);
  }

  /* ---- 마우스 폴백 ---- */
  function onMouseDown(e) {
    if (pointerTouchSeen) return;
    if (window.PointerEvent) return;
    if (dragStart(e.clientX, e.clientY, 'mouse')) { try { e.preventDefault(); } catch (err) { /* noop */ } }
  }
  function onMouseMove(e) {
    if (window.PointerEvent || !drag || drag.id !== 'mouse') return;
    dragMove(e.clientX, e.clientY);
  }
  function onMouseUp(e) {
    if (window.PointerEvent || !drag || drag.id !== 'mouse') return;
    dragEnd(e.clientX, e.clientY, false);
  }

  /** 탭 — 특수 블록은 한 번만 눌러도 바로 발동, 일반 보석·황금알은 두 번 눌러 교환 */
  function handleTap(r, c) {
    var g = grid[r] && grid[r][c];
    if (!g) { deselect(); return; }               /* 빈 칸(상자·알이 빠진 칸)은 아무 일도 하지 않는다 */
    if (iceOn(r, c)) {                            /* 얼음 속 보석은 움직이지 않는다 */
      deselect();
      shakeSwap(r, c, r, c);
      if (window.Sfx) Sfx.block();
      setCheer('❄️ 얼음에 갇힌 보석은 움직이지 않아요 · 얼음 속 보석을 맞추면 깨져요');
      return;
    }
    var sp = specOf(g);
    if (selected) {
      if (selected.r === r && selected.c === c) {
        deselect();
        if (sp) runGuarded(tapSpecial(r, c));
        return;
      }
      if (Math.abs(selected.r - r) + Math.abs(selected.c - c) === 1) {
        var s = selected;
        deselect();
        runGuarded(attemptSwap(s.r, s.c, r, c));
        return;
      }
      deselect();
      if (sp) { runGuarded(tapSpecial(r, c)); return; }
      select(r, c);
      return;
    }
    if (sp) { runGuarded(tapSpecial(r, c)); return; }
    select(r, c);
    if (window.Sfx) Sfx.tap();
  }

  /** 특수 블록 단독 탭 — 스왑 없이 그 자리에서 바로 터뜨린다 (이동 1회) */
  async function tapSpecial(r, c) {
    if (G.busy || G.phase !== 'playing') return;
    var g = grid[r] && grid[r][c];
    var sp = specOf(g);
    if (!sp) return;

    G.busy = true;
    var myGen = gen;
    G.lastSwap = null;
    stopHint();
    deselect();
    G.movesLeft--;
    updateHud();

    await dischargeSpecial(r, c, { bonus: 160 });
    if (myGen !== gen) return;
    await afterMove();
  }

  /**
   * (r,c) 칸에 있는 특수 블록을 그 자리에서 발동한다.
   * 탭 발동과 '스와이프로 옮긴 뒤 도착한 칸 발동'이 같은 경로를 쓰므로
   * 폭발 무대 좌표가 출발 칸으로 되돌아가는 일이 없다.
   */
  async function dischargeSpecial(r, c, opts) {
    opts = opts || {};
    var myGen = gen;
    var g = grid[r] && grid[r][c];
    var sp = specOf(g);
    if (!sp) return;

    G.stage = 'tap-' + sp;
    var set = {};
    var trig = {};
    set[keyOf(r, c)] = { r: r, c: c };

    if (sp === 'rainbow') {
      // 보드에서 가장 많은 색을 골라 그 색 전부를 지운다
      var target = mostCommonType();
      for (var rr = 0; rr < ROWS; rr++) {
        for (var cc = 0; cc < COLS; cc++) {
          var q = grid[rr][cc];
          if (q && q.type === target) set[keyOf(rr, cc)] = { r: rr, c: cc };
        }
      }
      ringAt(r, c, 'is-fly');
      popText(r, c, '무지개!', 'is-special');
      setCheer('무지개 구슬! ' + Gems.name(target) + ' 보석을 모두 지워요');
      if (window.Sfx) Sfx.rainbow();
    } else if (sp === 'propeller') {
      // 목표 우선 타겟으로 날아가 터뜨린다
      if (window.Sfx) Sfx.charge();
      G.stage = 'tap-fly';
      await flyPropellers(set, { count: 1 });
      if (myGen !== gen) return;
    } else {
      // 로켓·폭탄 — 그 자리에서 바로 터진다 (빔·충격파는 clearCells 가 그린다)
      detonateAt(r, c, set, trig);
      popText(r, c, SPECIAL_POP[sp] || '특수!', 'is-special');
    }

    G.stage = 'tap-clear';
    expandSpecials(set, trig);
    await clearCells(set, { mult: 1, bonus: opts.bonus == null ? 160 : opts.bonus });
    if (myGen !== gen) return;
    await wait(60);
    await refill();
    await settleEggs();
    if (myGen !== gen) return;
    G.stage = 'tap-cascade';
    await resolveCascades(2);
  }

  /* ============================================================
     화면 갱신
     ============================================================ */
  function updateHud() {
    if (el.level) el.level.textContent = String(G.level);
    if (el.score) el.score.textContent = G.score.toLocaleString('ko-KR');
    if (el.moves) el.moves.textContent = (G.phase === 'idle') ? '–' : String(Math.max(0, G.movesLeft));
    if (el.movesCell) el.movesCell.classList.toggle('is-low', G.movesLeft <= 3);
    updateGoals();
  }

  function updateGoals() {
    if (!el.goals) return;
    if (G.phase === 'idle' || !G.goals.length) { el.goals.innerHTML = ''; return; }
    var html = '';
    var levelScore = Math.max(0, G.score - G.levelStartScore);
    G.goals.forEach(function (g) {
      var done = g.got >= g.need;
      var pct = g.need > 0 ? Math.min(100, Math.max(0, Math.round(g.got / g.need * 100))) : 100;
      html += '<div class="goal-chip goal-k-' + g.k + (done ? ' is-done' : '') + '"' +
        ' style="--p:' + pct + '%" title="' + goalLabel(g) + ' ' + Math.min(g.got, g.need) + '/' + g.need + '">' +
        goalIcon(g) +
        '<span class="goal-body">' +
          '<span class="goal-name">' + goalName(g) + '</span>' +
          '<b class="goal-num">' + Math.min(g.got, g.need) + '<span>/' + g.need + '</span></b>' +
        '</span>' +
        (done ? '<span class="chip-check">✓</span>' : '') +
        '</div>';
    });
    var scoreDone = levelScore >= G.scoreTarget;
    var spct = G.scoreTarget > 0 ? Math.min(100, Math.round(levelScore / G.scoreTarget * 100)) : 100;
    html += '<div class="goal-chip goal-score' + (scoreDone ? ' is-done' : '') + '" style="--p:' + spct + '%">' +
      '<span class="m-ico" aria-hidden="true">⭐</span>' +
      '<span class="goal-body">' +
        '<span class="goal-name">점수</span>' +
        '<b class="goal-num">' + Math.min(levelScore, G.scoreTarget).toLocaleString('ko-KR') +
        '<span>/' + G.scoreTarget.toLocaleString('ko-KR') + '</span></b>' +
      '</span>' +
      (scoreDone ? '<span class="chip-check">✓</span>' : '') +
      '</div>';
    el.goals.innerHTML = html;
  }

  function updateIdleNote() {
    if (!el.note) return;
    var left = window.Store ? Store.remaining() : 0;
    el.note.textContent = '오늘 남은 횟수 ' + left + '회';
  }

  /* ============================================================
     시작 / 정지
     ============================================================ */
  function startLevel(n) {
    bumpGen();
    G.level = n;
    G.phase = 'playing';
    G.busy = true;
    stopHint();
    hideOverlays();
    var cfg = levelConfig(n);
    G.levelName = cfg.name;
    G.goals = cfg.goals.map(function (g) { return { k: g.k, t: g.t, s: g.s, need: g.need, got: 0 }; });
    G.scoreTarget = cfg.score;
    G.levelStartScore = G.score;
    G.movesLeft = cfg.moves;
    G.cascade = 1;
    G.specialUse = { rocket: 0, bomb: 0, propeller: 0, rainbow: 0 };
    comboBadge(0);
    updateHud();
    try {
      newBoard(cfg);
    } catch (err) {
      if (window.console && console.warn) console.warn('[royal] newBoard', err);
      if (window.CoaDiagNote) window.CoaDiagNote('board', (err && err.message) || err);
    }
    G.busy = false;
    scheduleHint();
    setCheer('레벨 ' + n + ' · ' + cfg.name + '! ' +
      (cfg.ice.length ? '❄️ 얼음 ' + cfg.ice.length + '칸 ' : '') +
      (cfg.crates.length ? '📦 상자 ' + cfg.crates.length + '개 ' : '') +
      (cfg.eggs.length ? '🥚 보물 ' + cfg.eggs.length + '개 ' : '') +
      (cfg.eggs.length ? '· 알은 5수 동안 못 내려오면 아래를 비켜요' : ''));
    showMission(cfg);
    if (window.Sfx) Sfx.start();
  }

  function start() {
    G.score = 0;
    G.levelStartScore = 0;
    G.runGems = 0;
    G.runSpecials = 0;
    G.runLevels = 0;
    G.bestCombo = 1;
    G.runSaved = false;
    G.rankId = '';
    G.lastSwap = null;
    startLevel(1);
  }

  function hideOverlays() {
    if (el.idle) el.idle.hidden = true;
    if (el.clear) el.clear.hidden = true;
    if (el.over) el.over.hidden = true;
  }

  function toIdle() {
    bumpGen();
    var wasRun = (G.phase === 'playing' || G.phase === 'clear');
    if (wasRun) saveRun();
    if (wasRun && window.App && App.finishRun) App.finishRun(G);
    G.phase = 'idle';
    G.busy = false;
    stopHint();
    deselect();
    hideMission();
    hideOverlays();
    if (el.idle) el.idle.hidden = false;
    updateHud();
    updateIdleNote();
  }

  function nextLevel() {
    if (el.clear) el.clear.hidden = true;
    // 다음 레벨도 같은 판(같은 놀이 횟수)에서 이어진다
    scoreRound();
    G.phase = 'playing';
    G.busy = false;
    startLevel(G.level + 1);
  }

  function scoreRound() {
    if (window.GameStats) GameStats.recordScore('royal', G.score);
  }

  function pause() { G.paused = true; stopHint(); }
  function resume() { G.paused = false; if (G.phase === 'playing' && !G.busy) scheduleHint(); }

  /* ============================================================
     초기화
     ============================================================ */
  function init() {
    el.board = $('ryBoard');
    el.cells = $('ryCells');
    el.gems = $('ryGems');
    el.ice = $('ryIce');
    el.blocks = $('ryBlocks');
    el.fx = $('ryFx');
    el.goals = $('ryGoals');
    el.level = $('ryLevel');
    el.score = $('ryScore');
    el.moves = $('ryMoves');
    el.movesCell = $('ryMovesCell');
    el.combo = $('ryCombo');
    el.hint = $('ryHint');
    el.note = $('ryNote');
    el.cheerText = $('ryCheerText');
    el.idle = $('ryIdle');
    el.mission = $('ryMission');
    el.missionLv = $('ryMissionLv');
    el.missionName = $('ryMissionName');
    el.missionList = $('ryMissionList');
    el.clear = $('ryLevelClear');
    el.clearTitle = $('ryClearTitle');
    el.clearScore = $('ryClearScore');
    el.clearNote = $('ryClearNote');
    el.stars = $('ryStars');
    el.over = $('ryGameOver');
    el.finalScore = $('ryFinalScore');
    el.bestNote = $('ryBestNote');
    el.runNote = $('ryRunNote');
    el.resultPlayer = $('ryResultPlayer');

    if (window.Gems) { try { Gems.install(); } catch (err) { if (window.CoaDiagNote) window.CoaDiagNote('gems', (err && err.message) || err); } }
    buildCellsDom();

    fitBoard();
    requestAnimationFrame(function () { fitBoard(); });
    window.addEventListener('resize', fitBoard);
    window.addEventListener('orientationchange', function () { setTimeout(fitBoard, 120); });

    if (el.board) {
      var listen = function (node, type, fn, opts) {
        try { node.addEventListener(type, fn, opts); } catch (err) { node.addEventListener(type, fn, false); }
      };
      // 1) Pointer Events — 이벤트가 있으면 최우선
      listen(el.board, 'pointerdown', onPointerDown, false);
      listen(el.board, 'pointermove', onPointerMove, false);
      listen(el.board, 'pointerup', onPointerUp, false);
      listen(el.board, 'pointercancel', onPointerCancel, false);
      listen(el.board, 'lostpointercapture', onPointerCancel, false);
      // 2) Touch Events — 포인터가 없거나 터치를 못 받는 브라우저용
      listen(el.board, 'touchstart', onTouchStart, { passive: false });
      listen(el.board, 'touchmove', onTouchMove, { passive: false });
      listen(el.board, 'touchend', onTouchEnd, { passive: false });
      listen(el.board, 'touchcancel', onTouchCancel, { passive: false });
      // 3) 마우스 — 아주 오래된 데스크톱 브라우저
      listen(el.board, 'mousedown', onMouseDown, false);
      listen(el.board, 'mousemove', onMouseMove, false);
      listen(el.board, 'mouseup', onMouseUp, false);
      listen(el.board, 'mouseleave', function () { if (drag && drag.id === 'mouse') dragEnd(undefined, undefined, true); }, false);
      listen(el.board, 'contextmenu', function (e) { try { e.preventDefault(); } catch (err) { /* noop */ } }, false);
      listen(el.board, 'dragstart', function (e) { try { e.preventDefault(); } catch (err) { /* noop */ } }, false);
      // 창을 벗어나면 손을 떼도 이벤트가 오지 않는다 — 잠금이 남지 않게 정리
      listen(window, 'blur', function () { if (drag) dragEnd(undefined, undefined, true); }, false);
    }
    startWatchdog();
    // 시작 화면에도 보드가 보이도록 빈 보드를 한 번 깔아 둔다
    try { newBoard(levelConfig(1)); } catch (err) {
      if (window.console && console.warn) console.warn('[royal] init board', err);
      if (window.CoaDiagNote) window.CoaDiagNote('init', (err && err.message) || err);
    }
    updateHud();
    updateIdleNote();
  }

  window.Royal = {
    init: init,
    start: start,
    nextLevel: nextLevel,
    toIdle: toIdle,
    pause: pause,
    resume: resume,
    updateIdleNote: updateIdleNote,
    refresh: updateHud,
    /** 이번 판의 랭킹 기록 id — 앱(app.js)이 판을 시작할 때 넣어 준다 (v1.7.47) */
    setRankId: function (id) { G.rankId = String(id || ''); return G.rankId; },
    /** 앱이 닫히기 전에 진행 중인 판의 점수를 한 번 더 올릴 때 쓴다 */
    currentRun: function () {
      return { phase: G.phase, score: G.score, level: G.level, rankId: G.rankId || '' };
    },
    /* ---- 검증·디버그용 ---- */
    _state: function () {
      return {
        phase: G.phase, level: G.level, levelName: G.levelName, score: G.score, movesLeft: G.movesLeft,
        goals: G.goals.map(function (g) { return { k: g.k, t: g.t, s: g.s, need: g.need, got: g.got }; }),
        scoreTarget: G.scoreTarget, busy: G.busy, stage: G.stage, runGems: G.runGems,
        bestCombo: G.bestCombo, ice: countGrid(ice), crates: countGrid(crate), eggs: countEggs(),
        specialUse: { rocket: G.specialUse.rocket, bomb: G.specialUse.bomb, propeller: G.specialUse.propeller, rainbow: G.specialUse.rainbow }
      };
    },
    _board: function () {
      return grid.map(function (row, r) {
        return row.map(function (g, c) {
          if (!g) return null;
          return { type: g.type, special: g.special, ice: !!(ice[r] && ice[r][c]) };
        });
      });
    },
    _crates: function () {
      var out = [];
      for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) if (crate[r][c]) out.push([r, c]);
      return out;
    },
    _ice: function () {
      var out = [];
      for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) if (ice[r][c]) out.push([r, c]);
      return out;
    },
    /** QA용: 황금알 자리와 막힘 카운터 */
    _eggs: function () {
      var out = [];
      for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
        var g = grid[r][c];
        if (g && g.type === 'egg') out.push({ r: r, c: c, stuck: g.stuck || 0 });
      }
      return out;
    },
    /** QA용: 얼음 규칙에 맞는 합법 수(힌트) */
    _legalSwap: function (r1, c1, r2, c2) {
      if (iceOn(r1, c1) || iceOn(r2, c2)) return false;
      return swapCreatesMatch(r1, c1, r2, c2);
    },
    _config: function (n) {
      var cfg = levelConfig(n || G.level);
      return { name: cfg.name, moves: cfg.moves, score: cfg.score, goals: cfg.goals, ice: cfg.ice, crates: cfg.crates, eggs: cfg.eggs };
    },
    _loadLevel: function (n) { startLevel(n); },
    _findMove: findMove,
    _hasMove: hasMove,
    _groups: function () {
      return findGroups().map(function (g) {
        return { type: g.type, cells: g.cells.length, special: g.special };
      });
    },
    _squares: function () { return squaresOf().length; },
    _swap: function (r1, c1, r2, c2) { return attemptSwap(r1, c1, r2, c2); },
    _hintNow: function () {
      stopHint();
      var mv = findMove();
      if (mv) {
        hintCells = mv;
        mv.forEach(function (p) { var g = grid[p.r][p.c]; if (g) g.el.classList.add('is-hint'); });
        hintOn = true;
      }
      return mv;
    },
    /** 테스트용: 숫자 배열(또는 'r'/'e')로 보드를 새로 깐다 */
    _setBoard: function (rows, opts) {
      bumpGen();
      clearBoardDom();
      buildLayersDom();
      opts = opts || {};
      grid = emptyGrid(null);
      crate = emptyGrid(null);
      ice = emptyGrid(false);
      (opts.crates || []).forEach(function (p) { if (inB(p[0], p[1])) crate[p[0]][p[1]] = true; });
      (opts.ice || []).forEach(function (p) { if (inB(p[0], p[1])) ice[p[0]][p[1]] = true; });
      syncLayers();
      for (var r = 0; r < ROWS; r++) {
        for (var c = 0; c < COLS; c++) {
          if (crate[r][c]) continue;
          var v = rows[r] ? rows[r][c] : undefined;
          var type, sp = '';
          if (v && typeof v === 'object') {
            type = (v.t === 'rainbow' || v.type === 'rainbow' || v.t === 'egg' || v.type === 'egg')
              ? (v.t === 'egg' || v.type === 'egg' ? 'egg' : 'rainbow')
              : (typeof v.t === 'number' ? v.t : (typeof v.type === 'number' ? v.type : rnd(6)));
            sp = v.s || v.special || '';
          } else if (v === 'r' || v === 'R') {
            type = 'rainbow';
          } else if (v === 'e' || v === 'E') {
            type = 'egg';
          } else {
            type = (typeof v === 'number') ? v : rnd(6);
          }
          var g = makeGem(type, sp);
          grid[r][c] = g;
          el.gems.appendChild(g.el);
          place(g, r, c, 0);
        }
      }
      G.busy = false;
      G.phase = 'playing';
      hideOverlays();
      updateHud();
      syncIceGems();
      scheduleHint();
    },
    _setSpecial: function (r, c, special) {
      if (!grid[r] || !grid[r][c]) return;
      var g = grid[r][c];
      if (special === 'rainbow') g.type = 'rainbow';
      g.special = special;
      paint(g);
    },
    _placeEgg: function (r, c) { placeEggAt(r, c); },
    _setIce: function () {
      var list = Array.prototype.slice.call(arguments);
      if (list.length === 1 && Array.isArray(list[0])) list = list[0];
      ice = emptyGrid(false);
      list.forEach(function (p) { if (inB(p[0], p[1])) ice[p[0]][p[1]] = true; });
      syncLayers();
      syncIceGems();
    },
    _setCrates: function () {
      var list = Array.prototype.slice.call(arguments);
      if (list.length === 1 && Array.isArray(list[0])) list = list[0];
      crate = emptyGrid(null);
      list.forEach(function (p) {
        if (inB(p[0], p[1])) { crate[p[0]][p[1]] = true; if (grid[p[0]][p[1]]) { grid[p[0]][p[1]].el.remove(); grid[p[0]][p[1]] = null; } }
      });
      syncLayers();
    },
    _setGoals: function (list) {
      G.goals = (list || []).map(function (g) {
        return { k: g.k || 'gem', t: g.t, s: g.s, need: g.n || g.need || 0, got: 0 };
      });
      updateGoals();
    },
    _setMoves: function (n) { G.movesLeft = n; updateHud(); },
    /** 테스트용: 목표를 거의 다 채운 상태로 */
    _clearReady: function () {
      G.goals.forEach(function (g) { g.got = g.need; });
      G.score = Math.max(G.score, G.levelStartScore + G.scoreTarget);
      updateHud();
    },
    _forceShuffle: function () { return shuffleBoard(); },
    _newBoard: function () {
      bumpGen();
      newBoard(levelConfig(G.level));
      G.busy = false;
      G.phase = 'playing';
      hideOverlays();
      updateHud();
      scheduleHint();
    },
    /** 테스트용: 이동 소모 없이 보드에 생긴 매치만 정리 */
    _resolveOnly: function () {
      G.busy = true;
      return resolveCascades(1).then(function () { G.busy = false; updateHud(); });
    },
    _fever: function () { return fever(); },
    _topUp: function () { topUpMission(); return { eggs: countEggs(), ice: countGrid(ice), crates: countGrid(crate) }; },
    /** QA용: 알 내려오기 보조를 한 번 돌린다 */
    _settleEggs: function () { return settleEggs(); },
    _descendEggs: function () { return descendEggs(); },
    /** QA용: 얼음·상자 상태를 직접 넣는다 */
    _setIceLock: function (r, c, on) { if (inB(r, c)) { ice[r][c] = !!on; syncLayers(); syncIceGems(); } },
    _flyMs: function (ms) { if (ms) FLY_MS = ms; return FLY_MS; },
    /** QA용: 애니메이션·대기 시간 배율 (0.15~1). 실제 플레이에서는 1 */
    _speed: function (v) { if (v) SPEED = clamp(v, 0.12, 1); return SPEED; },
    /** QA용: 화면 좌표 → 칸 (보석 레이어 기준) */
    _cellAt: function (x, y) { return cellFromPoint(x, y); },
    /** QA용: 보석 레이어의 위치·칸 크기 */
    _metrics: function () { return boardMetrics(); },
    _phase: function () { return G.phase; }
  };
})();
