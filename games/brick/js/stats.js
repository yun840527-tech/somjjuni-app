/* ============================================================
   🧱 벽돌 깨기 활동 기록 (localStorage)
   · 하루 판수 · 최고 점수 · 도달 스테이지 · 문제 푼 수/정답 수
   · 가족 앱(솜이쭈니)이 읽어 갈 수 있도록 window.CoaGameStats 제공
     app: 'coa-brick'  → /hub games/{사람}.brick · bestBrick 으로 모여요
   ============================================================ */
(function () {
  'use strict';

  var KEY = 'coa-brick-stats-v1';
  var MAX_DAYS = 60;
  var VERSION = 1;

  function pad(n) { return String(n).padStart(2, '0'); }
  function dateKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function addDays(key, delta) {
    var p = key.split('-');
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    d.setDate(d.getDate() + delta);
    return dateKey(d);
  }
  function emptyDay() {
    return {
      bk: { plays: 0, best: 0, stages: 0 },
      quiz: { asked: 0, correct: 0, bonus: 0, langs: {} }
    };
  }
  function normalizeDay(raw) {
    var d = emptyDay();
    if (!raw || typeof raw !== 'object') return d;
    ['plays', 'best', 'stages'].forEach(function (k) {
      if (raw.bk && Number.isFinite(+raw.bk[k])) d.bk[k] = +raw.bk[k];
    });
    ['asked', 'correct', 'bonus'].forEach(function (k) {
      if (raw.quiz && Number.isFinite(+raw.quiz[k])) d.quiz[k] = +raw.quiz[k];
    });
    if (raw.quiz && raw.quiz.langs && typeof raw.quiz.langs === 'object') {
      Object.keys(raw.quiz.langs).forEach(function (code) {
        var v = raw.quiz.langs[code];
        if (!v || typeof v !== 'object') return;
        d.quiz.langs[code] = { ask: +v.ask || 0, ok: +v.ok || 0 };
      });
    }
    return d;
  }

  var data;
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { data = null; }
  if (!data || typeof data !== 'object' || !data.days) data = { v: VERSION, days: {} };
  if (!data.days || typeof data.days !== 'object') data.days = {};

  function save() {
    var keys = Object.keys(data.days).sort();
    while (keys.length > MAX_DAYS) delete data.days[keys.shift()];
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* noop */ }
  }

  function day(key) {
    key = key || dateKey();
    return data.days[key] ? normalizeDay(data.days[key]) : emptyDay();
  }
  function mutate(fn) {
    var key = dateKey();
    if (!data.days[key]) data.days[key] = emptyDay();
    var d = normalizeDay(data.days[key]);
    fn(d);
    data.days[key] = d;
    data.updatedAt = new Date().toISOString();
    save();
    try { window.dispatchEvent(new CustomEvent('coa:stats-updated', { detail: { date: key } })); } catch (e) { /* noop */ }
    return getDay(key);
  }
  function rate(ok, ask) { return ask > 0 ? Math.round((ok / ask) * 1000) / 10 : 0; }

  function getDay(key) {
    var d = day(key);
    return {
      date: key || dateKey(),
      brick: { plays: d.bk.plays, bestScore: d.bk.best, stages: d.bk.stages },
      quiz: {
        asked: d.quiz.asked,
        correct: d.quiz.correct,
        accuracy: rate(d.quiz.correct, d.quiz.asked),
        bonuses: d.quiz.bonus,
        langs: (function () {
          var out = {};
          Object.keys(d.quiz.langs).forEach(function (code) {
            var v = d.quiz.langs[code];
            out[code] = { asked: v.ask, correct: v.ok, accuracy: rate(v.ok, v.ask) };
          });
          return out;
        })()
      }
    };
  }

  var api = {
    KEY: KEY,
    VERSION: VERSION,
    todayKey: function () { return dateKey(); },
    recordPlay: function () {
      return mutate(function (d) { d.bk.plays += 1; });
    },
    recordScore: function (score) {
      var s = Math.max(0, Math.round(score || 0));
      return mutate(function (d) { d.bk.best = Math.max(d.bk.best, s); });
    },
    recordStage: function (n) {
      var s = Math.max(0, Math.round(n || 0));
      return mutate(function (d) { d.bk.stages = Math.max(d.bk.stages, s); });
    },
    recordQuizAsk: function (kind) {
      return mutate(function (d) {
        d.quiz.asked += 1;
        if (!d.quiz.langs[kind]) d.quiz.langs[kind] = { ask: 0, ok: 0 };
        d.quiz.langs[kind].ask += 1;
      });
    },
    recordQuizCorrect: function (kind) {
      return mutate(function (d) {
        d.quiz.correct += 1;
        if (!d.quiz.langs[kind]) d.quiz.langs[kind] = { ask: 0, ok: 0 };
        d.quiz.langs[kind].ok += 1;
      });
    },
    recordQuizBonus: function () {
      return mutate(function (d) { d.quiz.bonus += 1; });
    },
    getDay: getDay,
    summary: function (n) {
      n = n || 7;
      var today = dateKey();
      var days = [];
      for (var i = 0; i < n; i++) days.push(getDay(addDays(today, -i)));
      var t = { days: n, plays: 0, best: 0, stages: 0, quizAsked: 0, quizCorrect: 0, quizBonuses: 0 };
      days.forEach(function (d) {
        t.plays += d.brick.plays;
        t.best = Math.max(t.best, d.brick.bestScore);
        t.stages = Math.max(t.stages, d.brick.stages);
        t.quizAsked += d.quiz.asked;
        t.quizCorrect += d.quiz.correct;
        t.quizBonuses += d.quiz.bonuses;
      });
      t.quizAccuracy = rate(t.quizCorrect, t.quizAsked);
      return { days: days, totals: t };
    },
    exportObject: function (opts) {
      opts = opts || {};
      var sum = api.summary(opts.days || 7);
      var today = getDay();
      var rankings = { brick: [] };
      try { if (window.Ranking) rankings = window.Ranking.all(); } catch (e) { /* noop */ }
      return {
        app: 'coa-brick',
        version: VERSION,
        generatedAt: new Date().toISOString(),
        timezone: 'Asia/Seoul',
        today: today.date,
        player: (function () { try { return Store.player(); } catch (e) { return null; } })(),
        child: null,
        totals: sum.totals,
        todaySummary: {
          brickPlays: today.brick.plays,
          brickBestScore: today.brick.bestScore,
          brickStages: today.brick.stages,
          quizAsked: today.quiz.asked,
          quizCorrect: today.quiz.correct,
          quizAccuracy: today.quiz.accuracy,
          quizBonuses: today.quiz.bonuses
        },
        rankings: rankings,
        days: sum.days
      };
    },
    exportJSON: function (opts) { return JSON.stringify(api.exportObject(opts), null, 2); }
  };

  window.GameStats = api;

  window.CoaGameStats = Object.freeze({
    app: 'coa-brick',
    version: VERSION,
    get: function (opts) {
      return api.exportObject({ days: (opts && opts.days) || 7 });
    },
    toJSON: function (opts) { return JSON.stringify(window.CoaGameStats.get(opts), null, 2); },
    snapshot: function () {
      var left = null, daily = null;
      try { if (window.Store) { left = Store.remaining(); daily = Store.daily(); } } catch (e) { /* noop */ }
      return { remainingPlays: left, dailyPlays: daily, player: window.Store ? Store.player() : null, stats: window.CoaGameStats.get() };
    }
  });

  window.CoaGameStatsDateKey = dateKey;
})();
