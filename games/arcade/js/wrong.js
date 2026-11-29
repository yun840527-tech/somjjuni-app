/* ============================================================
   🔁 오답 노트 (v1.7.25)
   · 영어·수학 문제 · 퀴즈 레인 · 짝 맞추기에서 틀린 문제를 모아 둬요
   · 사람(플레이어)마다 따로, localStorage 에 저장 → 가족 앱이
     CoaGameStats.get().wrongBank 로 읽어 가 /hub 에 함께 보여 줘요
   · 같은 문제는 하나만 (최대 40문제) — 맞히면 지워지고, 또 틀리면 남아요
   ============================================================ */
(function () {
  'use strict';

  var KEY = 'coa-arcade-wrong-v1';
  var MAX = 40;

  function pad(n) { return String(n).padStart(2, '0'); }
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function strip(html) {
    return String(html || '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^\s+|\s+$/g, '');
  }
  function cleanText(s) { return String(s == null ? '' : s).slice(0, 120); }

  var data = load();

  function load() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { raw = null; }
    var d = { v: 1, players: {}, at: 0 };
    if (!raw || typeof raw !== 'object') return d;
    if (raw.players && typeof raw.players === 'object') {
      Object.keys(raw.players).forEach(function (name) {
        var list = raw.players[name];
        if (!Array.isArray(list)) return;
        d.players[name] = list.filter(function (e) {
          return e && typeof e === 'object' && e.answer;
        }).slice(0, MAX);
      });
    }
    d.at = Number(raw.at) || 0;
    return d;
  }

  function save() {
    data.at = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* 저장 공간 부족 등은 조용히 */ }
    try {
      window.dispatchEvent(new CustomEvent('coa:wrong-updated', { detail: { count: count() } }));
    } catch (e) { /* noop */ }
  }

  function playerName() {
    try { if (window.Store && Store.player) return String(Store.player()); } catch (e) { /* noop */ }
    return '솜이';
  }
  function normPlayer(name) {
    var n = String(name || '').replace(/[<>&"]/g, '').trim().slice(0, 10);
    return n || '솜이';
  }
  function box(name, create) {
    var p = normPlayer(name || playerName());
    if (!data.players[p] && create) data.players[p] = [];
    return data.players[p] || null;
  }

  /* 같은 문제인지 가리는 열쇠 — 언어·종류·정답·문제 본문이 모두 같으면 같은 문제 */
  function entryId(e) {
    if (!e) return '';
    return [e.kind || '', e.type || '', e.src || '', cleanText(e.answer),
      cleanText(strip(e.promptText || e.promptHTML || ''))].join('|');
  }

  function choiceList(list) {
    var out = [];
    (list || []).forEach(function (c) {
      if (!c) return;
      var t = cleanText(typeof c === 'string' ? c : (c.text != null ? c.text : c.t));
      if (!t) return;
      var ok = typeof c === 'string' ? 0 : (c.correct ? 1 : (c.c ? 1 : 0));
      out.push({ t: t, c: ok ? 1 : 0 });
      });
    return out.slice(0, 4);
  }

  /** 오답 하나를 담아요 (이미 있으면 횟수만 올려요) */
  function add(entry) {
    if (!entry || !entry.answer) return null;
    var e = {
      src: entry.src || 'quiz',
      kind: entry.kind || 'en',
      type: entry.type || '',
      promptHTML: entry.promptHTML ? String(entry.promptHTML).slice(0, 360) : '',
      promptText: cleanText(entry.promptText || strip(entry.promptHTML)),
      reading: cleanText(entry.reading || ''),
      sub: cleanText(entry.sub || ''),
      emoji: cleanText(entry.emoji || ''),
      answer: cleanText(entry.answer),
      explain: cleanText(entry.explain || ''),
      speakText: cleanText(entry.speakText || ''),
      speakLang: String(entry.speakLang || ''),
      choices: choiceList(entry.choices),
      n: 1,
      at: Date.now(),
      day: todayKey()
    };
    e.id = entryId(e);
    if (!e.id) return null;
    var list = box(playerName(), true);
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === e.id) {
        list[i].n = Math.max(1, Number(list[i].n) || 1) + 1;
        list[i].at = e.at;
        list[i].day = e.day;
        /* 최근에 틀린 것이 앞으로 */
        list.unshift(list.splice(i, 1)[0]);
        save();
        return list[0];
      }
    }
    list.unshift(e);
    if (list.length > MAX) list.length = MAX;
    save();
    return e;
  }

  /** 맞혔어요 → 오답 노트에서 지워요 */
  function removeById(id, name) {
    if (!id) return false;
    var list = box(name, false);
    if (!list) return false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        list.splice(i, 1);
        save();
        return true;
      }
    }
    return false;
  }

  function list(name) {
    var b = box(name, false);
    return b ? clone(b) : [];
  }
  function count(name) {
    var b = box(name, false);
    return b ? b.length : 0;
  }
  function clear(name) {
    var p = normPlayer(name || playerName());
    data.players[p] = [];
    save();
  }

  /* ---------------- 게임별 오답 → 오답 노트 항목 ---------------- */
  function fromQuiz(q) {
    if (!q) return null;
    return {
      src: 'quiz', kind: q.kind, type: q.type || 'quiz',
      promptHTML: q.promptHTML || '', promptText: strip(q.promptHTML),
      answer: q.answerText,
      choices: (q.choices || []).map(function (c) { return { text: c.text, correct: !!c.correct }; }),
      speakText: q.speakText || '', speakLang: q.speakLang || '',
      explain: q.explain || '', sub: ''
    };
  }

  function fromRain(q) {
    if (!q) return null;
    return {
      src: 'rain', kind: q.code || q.kind || 'en', type: q.type || 'rain',
      promptText: q.text || '', reading: q.reading || '', sub: q.sub || '',
      answer: q.answerText,
      choices: (q.choices || []).map(function (c) { return { text: c.text, correct: !!c.correct }; }),
      speakText: q.speakText || '', speakLang: q.speakLang || '',
      explain: q.answerText || ''
    };
  }

  /** 짝 맞추기 — 낱말 카드와 그림 카드를 잘못 짝지었을 때 */
  function fromMatch(o) {
    if (!o || !o.word) return null;
    var others = (o.others || []).filter(function (t) { return t && t !== o.word; }).slice(0, 3);
    return {
      src: 'match', kind: o.kind || 'en', type: 'match',
      promptText: o.emoji ? o.sub : o.promptText || o.sub || '',
      emoji: o.emoji || '', sub: o.sub || '',
      answer: o.word, reading: o.reading || '',
      speakText: o.speak || o.word, speakLang: o.speakLang || '',
      explain: (o.sub ? o.sub + ' = ' : '') + o.word,
      choices: [{ text: o.word, correct: true }].concat(others.map(function (t) { return { text: t, correct: false }; }))
    };
  }

  /* ---------------- 오답 항목 → 다시 풀 문제 ---------------- */
  function langLabel(code) {
    try {
      if (window.CoaLang && code !== 'ma') return CoaLang.langMeta(code);
    } catch (e) { /* noop */ }
    if (code === 'ma') return { name: '수학', flag: '🔢' };
    return { name: '영어', flag: '🇺🇸' };
  }

  function promptFor(e) {
    if (e.promptHTML) return e.promptHTML;
    if (e.src === 'match') {
      if (e.emoji) {
        return '<span class="q-emoji">' + e.emoji + '</span>' + (e.sub ? e.sub : '') +
          '<span class="q-small">이것은 ' + langLabel(e.kind).name + '로 무엇일까요?</span>';
      }
      return '<span class="q-word">' + (e.sub || e.promptText || '') + '</span>' +
        '<span class="q-small">' + (e.kind === 'ko' ? '반대말은 무엇일까요?' : '알맞은 낱말은?') + '</span>';
    }
    var main = e.promptText || e.answer;
    return '<span class="q-word">' + main + '</span>' +
      (e.reading ? '<span class="q-reading">' + e.reading + '</span>' : '') +
      '<span class="q-small">' + (e.sub || '정답은 무엇일까요?') + '</span>';
  }

  function toQuestion(e) {
    if (!e) return null;
    var choices = (e.choices || []).map(function (c) {
      return { text: c.t != null ? c.t : (c.text || ''), correct: !!(c.c || c.correct || (c.t || c.text) === e.answer) };
    });
    var hasRight = choices.some(function (c) { return c.correct; });
    if (!hasRight) choices[0] = { text: e.answer, correct: true };
    if (choices.length < 2) choices.push({ text: e.answer + '?', correct: false });
    return {
      id: e.id,
      kind: e.kind, type: e.type, src: e.src,
      promptHTML: promptFor(e),
      choices: (window.Words && Words.shuffle) ? Words.shuffle(choices) : choices,
      answerText: e.answer,
      speakText: e.speakText || '', speakLang: e.speakLang || '',
      explain: e.explain || '',
      _review: e.id,
      _asked: true
    };
  }

  /** 복습에 쓸 문제 n개 (틀린 것이 적으면 있는 만큼) */
  function reviewSet(n, name) {
    n = Math.max(1, Math.min(10, Number(n) || 5));
    var all = list(name);
    var picked = all.slice(0, n);
    return picked.map(toQuestion).filter(Boolean);
  }

  /** 일반 5문제에 오답 하나를 자연스럽게 섞어요 (v1.7.25) */
  function mixInto(questions, lang) {
    if (!Array.isArray(questions) || questions.length < 2) return questions;
    var all = list();
    if (!all.length) return questions;
    var pool = all.filter(function (e) {
      if (!lang || lang === 'mixed') return true;
      return e.kind === lang;
    });
    if (!pool.length) pool = all;
    var entry = pool[Math.floor(Math.random() * pool.length)];
    var q = toQuestion(entry);
    if (!q) return questions;
    /* 첫 문제 말고 중간에 하나 (너무 티 나지 않게) */
    var at = 1 + Math.floor(Math.random() * (questions.length - 1));
    questions[at] = q;
    return questions;
  }

  window.WrongBank = {
    KEY: KEY,
    MAX: MAX,
    list: list,
    count: count,
    add: add,
    removeById: removeById,
    clear: clear,
    entryId: entryId,
    fromQuiz: fromQuiz,
    fromRain: fromRain,
    fromMatch: fromMatch,
    toQuestion: toQuestion,
    reviewSet: reviewSet,
    mixInto: mixInto,
    /** 검사용 — 저장된 오답 그대로 */
    _raw: function () { return clone(data); },
    _player: playerName
  };
})();
