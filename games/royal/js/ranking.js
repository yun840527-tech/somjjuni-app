/* ============================================================
   🏆 가족 랭킹 — 게임별 Top 10
   · 이 폰 기록은 localStorage 에, 가족 전체 기록은 Firebase
     `/hub/royalRank` 와 합쳐서 보여 줘요 (v1.7.30)
   · 예전에는 이 폰에 쌓인 기록만 보여서 "내 것만 나오는" 문제가 있었어요.
   ============================================================ */
(function () {
  'use strict';

  var KEY = 'coa-royal-rankings-v1';
  var KEEP = 20;
  var GAMES = ['royal'];
  var DEFAULT_PLAYERS = ['솜이', '쭈니', '엄마', '아빠'];

  function pad(n) { return String(n).padStart(2, '0'); }
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function clean(name) {
    return String(name || '').replace(/[<>&"]/g, '').trim().slice(0, 8);
  }

  var data = load();

  function load() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { raw = null; }
    var d = { royal: [] };
    if (raw && typeof raw === 'object') {
      GAMES.forEach(function (g) {
        if (Array.isArray(raw[g])) {
          d[g] = raw[g]
            .filter(function (e) { return e && Number.isFinite(+e.score); })
            .map(function (e) {
              return {
                id: String(e.id || (Math.random().toString(36).slice(2) + Date.now())),
                name: clean(e.name) || '이름없음',
                score: Math.max(0, Math.round(+e.score)),
                date: typeof e.date === 'string' ? e.date : todayKey(),
                ts: Number(e.ts) || Date.now()
              };
            });
        }
      });
    }
    return d;
  }

  function save() {
    GAMES.forEach(function (g) {
      data[g].sort(function (a, b) {
        return b.score - a.score || a.ts - b.ts;
      });
      if (data[g].length > KEEP) data[g] = data[g].slice(0, KEEP);
    });
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* noop */ }
    try {
      window.dispatchEvent(new CustomEvent('coa:ranking-updated'));
    } catch (e) { /* noop */ }
  }

  function add(game, name, score) {
    if (GAMES.indexOf(game) < 0) return null;
    var s = Math.max(0, Math.round(score || 0));
    if (s <= 0) return null;
    var entry = {
      id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
      name: clean(name) || '이름없음',
      score: s,
      date: todayKey(),
      ts: Date.now()
    };
    data[game].push(entry);
    save();
    /* ☁️ 가족 폰에도 이 기록을 올려요 (인터넷이 없으면 이 폰 기록으로만 남아요) */
    try { if (window.FamilyRank) window.FamilyRank.push(entry); } catch (e) { /* noop */ }
    return entry;
  }

  function rename(game, id, name) {
    if (!data[game]) return false;
    var e = data[game].filter(function (x) { return x.id === id; })[0];
    if (!e) return false;
    e.name = clean(name) || e.name;
    save();
    try { if (window.FamilyRank) window.FamilyRank.push(e); } catch (err) { /* noop */ }
    return true;
  }

  /** 이 폰 기록 + 가족 서버 기록 (같은 id 는 이 폰 것을 우선) */
  function merged(game) {
    var mine = (data[game] || []).slice();
    var seen = {};
    mine.forEach(function (e) { seen[e.id] = true; });
    var out = mine.slice();
    try {
      if (window.FamilyRank) {
        window.FamilyRank.all().forEach(function (e) {
          if (!e || seen[e.id]) return;
          seen[e.id] = true;
          out.push({ id: e.id, name: e.name, score: e.score, date: e.date, ts: e.ts || 0, remote: true });
        });
      }
    } catch (e) { /* noop */ }
    return out;
  }

  function top(game, n) {
    return merged(game).sort(function (a, b) {
      return b.score - a.score || (a.ts || 0) - (b.ts || 0);
    }).slice(0, n || 10).map(function (e, i) {
      return { rank: i + 1, id: e.id, name: e.name, score: e.score, date: e.date, remote: !!e.remote };
    });
  }

  function hasAny(game) {
    return !!(data[game] && data[game].length) || !!(window.FamilyRank && window.FamilyRank.count());
  }

  window.Ranking = {
    KEY: KEY,
    players: DEFAULT_PLAYERS,
    games: GAMES.slice(),
    add: add,
    rename: rename,
    top: top,
    hasAny: hasAny,
    all: function () {
      return { royal: top('royal', 10) };
    },
    clear: function (game) {
      if (game) data[game] = [];
      else GAMES.forEach(function (g) { data[g] = []; });
      save();
    },
    /** ☁️ 가족 기록 새로 받아 오기 */
    sync: function (force) {
      try {
        if (window.FamilyRank) return window.FamilyRank.sync(force);
      } catch (e) { /* noop */ }
      return Promise.resolve([]);
    },
    familyState: function () {
      try { return window.FamilyRank ? window.FamilyRank.state() : 'off'; } catch (e) { return 'off'; }
    },
    familyCount: function () {
      try { return window.FamilyRank ? window.FamilyRank.count() : 0; } catch (e) { return 0; }
    }
  };
})();
