/* ============================================================
   🔁 오답 복습 (v1.7.25)
   · 오답 노트(WrongBank)에서 최대 5문제를 다시 풀어요
   · 맞히면 그 문제는 오답 노트에서 지워지고, 또 틀리면 남아요
   · 오답이 없으면 “밀린 오답이 없어요! 🎉”
   ============================================================ */
(function () {
  'use strict';

  var MAX_Q = 5;
  var sheet, elDots, elCorrect, elTotal, elBody, elDone, elEmpty, elPrompt, elChoices,
    elBadge, elFeedback, elSpeak, elSub, elDoneTitle, elDoneText, elAgain, elDoneNote;

  var questions = [];
  var qi = 0;
  var correctCount = 0;
  var sessionCount = 0;
  var openState = false;
  var lock = false;
  var speakTimer = null;
  var lastRound = { asked: 0, ok: 0, left: 0 };

  function $(id) { return document.getElementById(id); }

  function init() {
    sheet = $('reviewSheet');
    elDots = $('reviewDots');
    elCorrect = $('reviewCorrectCount');
    elTotal = $('reviewTotal');
    elBody = $('reviewBody');
    elDone = $('reviewDone');
    elEmpty = $('reviewEmpty');
    elPrompt = $('reviewPrompt');
    elChoices = $('reviewChoices');
    elBadge = $('reviewBadge');
    elFeedback = $('reviewFeedback');
    elSpeak = $('reviewSpeakBtn');
    elSub = $('reviewSub');
    elDoneTitle = $('reviewDoneTitle');
    elDoneText = $('reviewDoneText');
    elAgain = $('reviewAgainBtn');
    elDoneNote = $('reviewDoneNote');

    if (elSpeak) {
      elSpeak.addEventListener('click', function () {
        var q = questions[qi];
        if (!q || !q.speakText || !window.Speech) return;
        Speech.warm();
        Speech.say(q.speakText, {
          lang: q.speakLang || 'en-US',
          onstart: function () { elSpeak.classList.add('is-playing'); },
          onend: function () { elSpeak.classList.remove('is-playing'); },
          onerror: function () { elSpeak.classList.remove('is-playing'); }
        });
      });
    }
    if (elAgain) elAgain.addEventListener('click', function () { startRound(); });
    var closeBtns = [$('reviewCloseBtn'), $('reviewEmptyClose')];
    closeBtns.forEach(function (b) {
      if (b) b.addEventListener('click', function () { close(); });
    });
    paintBadgeCount();
  }

  function count() {
    try { return window.WrongBank ? WrongBank.count() : 0; } catch (e) { return 0; }
  }

  /** 바깥(상단 막대·퀴즈 화면)에 오답 개수를 알려 줘요 */
  function paintBadgeCount() {
    var n = count();
    Array.prototype.forEach.call(document.querySelectorAll('[data-wrong-count]'), function (el) {
      el.textContent = String(n);
    });
    var bar = $('reviewBar');
    if (bar) {
      bar.hidden = n <= 0;
      var b = $('reviewBarCount');
      if (b) b.textContent = String(n);
    }
    var head = $('quizReviewLink');
    if (head) {
      head.hidden = n <= 0;
      var hc = $('quizReviewCount');
      if (hc) hc.textContent = String(n);
    }
    var doneLink = $('quizDoneReview');
    if (doneLink) {
      doneLink.hidden = n <= 0;
      var dc = $('quizDoneReviewCount');
      if (dc) dc.textContent = String(n);
    }
  }

  function open() {
    if (openState) return;
    openState = true;
    if (window.Sfx) Sfx.tap();
    /* 다른 창은 닫고 오답 복습만 */
    ['quizSheet', 'adminSheet', 'limitSheet', 'pinSheet'].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = true;
    });
    if (window.Quiz && Quiz.isOpen()) Quiz.close();
    if (sheet) sheet.hidden = false;
    startRound();
  }

  function close() {
    openState = false;
    if (sheet) sheet.hidden = true;
    if (window.Speech) Speech.cancel();
    if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
    paintBadgeCount();
    if (window.App && App.refresh) App.refresh();
  }

  function startRound() {
    questions = window.WrongBank ? WrongBank.reviewSet(MAX_Q) : [];
    qi = 0;
    correctCount = 0;
    sessionCount = questions.length;
    lock = false;
    if (elDone) elDone.hidden = true;
    if (elEmpty) elEmpty.hidden = true;
    if (elBody) elBody.hidden = false;
    if (!sessionCount) {
      if (elBody) elBody.hidden = true;
      if (elEmpty) elEmpty.hidden = false;
      if (elSub) elSub.textContent = '틀린 문제만 모아 다시 풀어요';
      paintBadgeCount();
      return;
    }
    if (elSub) elSub.textContent = '틀렸던 ' + sessionCount + '문제 · 맞히면 오답 노트에서 지워져요';
    if (elTotal) elTotal.textContent = '/ ' + sessionCount;
    renderDots();
    renderQuestion();
    paintBadgeCount();
  }

  function renderDots() {
    if (!elDots) return;
    elDots.innerHTML = '';
    for (var i = 0; i < sessionCount; i++) {
      var d = document.createElement('i');
      if (i < qi) d.className = 'on';
      else if (i === qi) d.className = 'now';
      elDots.appendChild(d);
    }
    if (elCorrect) elCorrect.textContent = String(correctCount);
  }

  function badgeFor(q) {
    if (!q) return { text: '영어', cls: '' };
    if (q.kind === 'ma') return { text: '🔢 수학', cls: ' math' };
    var m = null;
    try { m = window.CoaLang ? CoaLang.langMeta(q.kind) : null; } catch (e) { m = null; }
    if (!m) return { text: q.src === 'match' ? '🃏 짝 맞추기' : '영어', cls: '' };
    return { text: m.flag + ' ' + m.name, cls: ' lang-' + (q.kind || 'en') };
  }

  function renderQuestion() {
    var q = questions[qi];
    if (!q) { finish(); return; }
    lock = false;
    renderDots();
    if (elBadge) {
      var bd = badgeFor(q);
      elBadge.textContent = bd.text;
      elBadge.className = 'quiz-badge' + bd.cls;
    }
    if (elPrompt) {
      elPrompt.innerHTML = q.promptHTML;
      elPrompt.dataset.lang = q.kind || '';
    }
    if (elFeedback) { elFeedback.textContent = ''; elFeedback.className = 'quiz-feedback'; }
    if (elSpeak) {
      var can = !!(q.speakText && window.Speech && Speech.supported);
      elSpeak.hidden = !can;
      elSpeak.innerHTML = '<span aria-hidden="true">🔊</span> ' + (q.kind === 'ma' ? '읽기' : '발음 듣기');
    }
    if (elChoices) {
      elChoices.innerHTML = '';
      elChoices.classList.toggle('one-col', q.choices.some(function (c) { return c.text.length > 9; }));
      q.choices.forEach(function (c, idx) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'choice';
        b.dataset.correct = c.correct ? '1' : '0';
        var num = document.createElement('span');
        num.className = 'num';
        num.textContent = String(idx + 1);
        var txt = document.createElement('span');
        txt.className = 'txt';
        txt.textContent = c.text;
        b.appendChild(num);
        b.appendChild(txt);
        b.addEventListener('click', function () { choose(c, b); });
        elChoices.appendChild(b);
      });
    }
    if (q.speakText && window.Speech) {
      if (speakTimer) clearTimeout(speakTimer);
      speakTimer = setTimeout(function () {
        if (openState && questions[qi] === q) Speech.auto(q.speakText, { lang: q.speakLang || 'en-US' });
      }, 360);
    }
  }

  function choose(c, btn) {
    if (lock) return;
    var q = questions[qi];
    if (!q) return;
    lock = true;
    if (c.correct) {
      correctCount += 1;
      if (window.Sfx) Sfx.correct();
      btn.classList.add('is-correct');
      /* 맞혔으니 오답 노트에서 지워요 */
      if (window.WrongBank) WrongBank.removeById(q.id || q._review || WrongBank.entryId(q));
      if (elFeedback) {
        elFeedback.textContent = '정답이에요! 오답 노트에서 지웠어요 ✅';
        elFeedback.className = 'quiz-feedback';
      }
      if (q.speakText && window.Speech) Speech.say(q.speakText, { lang: q.speakLang || 'en-US' });
      Array.prototype.forEach.call(elChoices.children, function (b) {
        b.disabled = true;
        if (b.dataset.correct !== '1') b.classList.add('is-dim');
      });
      renderDots();
      setTimeout(function () {
        if (!openState) return;
        qi += 1;
        if (qi >= sessionCount) finish();
        else renderQuestion();
      }, 720);
    } else {
      if (window.Sfx) Sfx.wrong();
      btn.classList.add('is-wrong');
      if (elFeedback) {
        elFeedback.textContent = '아쉬워요! 정답은 “' + q.answerText + '”예요. 이 문제는 남겨 둘게요.';
        elFeedback.className = 'quiz-feedback bad';
      }
      Array.prototype.forEach.call(elChoices.children, function (b) {
        if (b.dataset.correct === '1') b.classList.add('is-correct');
        else b.classList.add('is-dim');
        b.disabled = true;
      });
      setTimeout(function () {
        if (!openState) return;
        qi += 1;
        if (qi >= sessionCount) finish();
        else renderQuestion();
      }, 1300);
    }
    paintBadgeCount();
  }

  function finish() {
    lock = true;
    var left = count();
    lastRound = { asked: sessionCount, ok: correctCount, left: left };
    if (elBody) elBody.hidden = true;
    if (elDone) elDone.hidden = false;
    if (elDoneTitle) {
      if (correctCount >= sessionCount) elDoneTitle.textContent = '복습 완벽해요! 🏆';
      else elDoneTitle.textContent = '오답 복습 끝!';
    }
    if (elDoneText) {
      elDoneText.innerHTML = sessionCount + '문제 중 <b>' + correctCount + '문제</b>를 맞혔어요.<br />' +
        (left > 0 ? '아직 남은 오답이 <b>' + left + '문제</b> 있어요.' : '밀린 오답을 모두 지웠어요! 🎉');
    }
    if (elDoneNote) {
      elDoneNote.textContent = left > 0 ? '‘한 번 더 복습’으로 남은 문제도 풀 수 있어요' : '틀린 문제가 생기면 또 여기에 모여요';
    }
    if (elAgain) {
      elAgain.hidden = left <= 0;
      elAgain.textContent = '한 번 더 복습 (' + left + ')';
    }
    if (window.Confetti && correctCount > 0) window.Confetti(correctCount >= sessionCount ? 30 : 16);
    if (window.Sfx && correctCount >= sessionCount) Sfx.win();
    paintBadgeCount();
  }

  window.Review = {
    init: init,
    open: open,
    close: close,
    isOpen: function () { return openState; },
    paint: paintBadgeCount,
    count: count,
    _state: function () {
      var q = questions[qi] || null;
      return {
        open: openState, qi: qi, total: sessionCount, correct: correctCount,
        left: count(), last: lastRound,
        q: q ? {
          id: q.id, kind: q.kind, src: q.src, answer: q.answerText,
          prompt: String(q.promptHTML || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
          choices: q.choices.map(function (c) { return { text: c.text, correct: !!c.correct }; })
        } : null
      };
    },
    _answer: function (text) {
      if (!elChoices) return null;
      var btns = Array.prototype.slice.call(elChoices.children);
      for (var i = 0; i < btns.length; i++) {
        if (btns[i].querySelector('.txt') && btns[i].querySelector('.txt').textContent === text) {
          btns[i].click();
          return 'clicked';
        }
      }
      return 'not-found';
    },
    _correctText: function () {
      var q = questions[qi];
      if (!q) return null;
      var c = q.choices.filter(function (x) { return x.correct; })[0];
      return c ? c.text : null;
    }
  };
})();
