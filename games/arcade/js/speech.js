/* ============================================================
   발음 — ① 폰 앱(APK)의 네이티브 TTS → ② 웹 Speech API
   (v1.7.23 다국어: en-US · ja-JP · zh-CN · de-DE · ko-KR)

   왜 바꿨나:
   · 안드로이드 웹뷰의 speechSynthesis 는 삼성 폰 등에서 소리가 안 나오는
     경우가 많아요. 폰에 설치한 솜이쭈니 앱에는 폰의 글자 읽어주기(TTS)를
     직접 부르는 다리(window.SomjjuniNative.speak · Capacitor SomjjuniNativePlugin)가
     있어서, 그게 있으면 웹 발음 대신 그쪽으로 읽어요.
   · 게임은 앱 안 iframe 으로 뜨기 때문에 다리가 부모 창에만 있을 수 있어
     부모·맨 위 창도 함께 살펴요.

   웹에서는 예전처럼 Web Speech API:
     - voiceschanged + 언어별 음성 안전 선택 (없으면 lang 속성만)
     - cancel() 직후 바로 speak() 하면 씹히는 버그 → 40ms 뒤 재생
     - utterance 참조를 잡아 둬서 GC 로 발음이 끊기는 문제 방지
     - speechSynthesis.paused 면 resume()
     - speechSynthesis 자체가 없는 웹뷰: 콘솔 에러 없이 안내 토스트
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- ① 폰 앱(APK) 다리 찾기 ---------------- */
  function bridgeAt(w) {
    if (!w) return null;
    try {
      var n = w.SomjjuniNative;
      if (n && typeof n.speak === 'function') {
        return {
          kind: 'bridge',
          speak: function (t, lang) { return n.speak(String(t), String(lang || 'en-US')); },
          stop: function () { try { if (typeof n.stopSpeak === 'function') n.stopSpeak(); } catch (e) { /* noop */ } },
          statusRaw: function () { try { return typeof n.ttsStatus === 'function' ? String(n.ttsStatus() || '') : ''; } catch (e) { return ''; } }
        };
      }
    } catch (e) { /* noop */ }
    try {
      var cap = w.Capacitor;
      var p = cap && cap.Plugins && cap.Plugins.SomjjuniNative;
      if (p && typeof p.speak === 'function') {
        return {
          kind: 'plugin',
          speak: function (t, lang) { return p.speak({ text: String(t), lang: String(lang || 'en-US') }); },
          stop: function () { try { p.stopSpeak(); } catch (e) { /* noop */ } },
          statusRaw: function () { return ''; }
        };
      }
    } catch (e) { /* noop */ }
    return null;
  }

  var nativeTts = bridgeAt(window);
  if (!nativeTts) {
    try { if (window.parent && window.parent !== window) nativeTts = bridgeAt(window.parent); } catch (e) { /* noop */ }
  }
  if (!nativeTts) {
    try { if (window.top && window.top !== window) nativeTts = bridgeAt(window.top); } catch (e) { /* noop */ }
  }

  var synth = null;
  try { synth = window.speechSynthesis || null; } catch (e) { synth = null; }
  var webSupported = !!(synth && typeof window.SpeechSynthesisUtterance === 'function');
  /* 폰 앱 안이면 네이티브 TTS 로 소리가 나니 "지원됨" 으로 봐요 */
  var supported = !!(nativeTts || webSupported);

  var voices = [];
  var preferredByLang = {};
  var voicesLoadedAt = 0;

  var duckSeq = 0;          // BGM 덕킹 토큰
  var seq = 0;              // 발음 토큰 (늦게 도착한 speak 취소용)
  var speakTimer = null;
  var current = null;       // 지금 재생 중인 utterance
  var keepAlive = [];       // 최근 utterance 보관 — GC 로 발음이 끊기지 않게
  var lastText = '';
  var lastLang = 'en-US';
  var warnedOnce = false;
  var warnedLangs = {};
  var spokenCount = 0;

  /* ---------------- 안내 / 토스트 ---------------- */
  function toast(msg) {
    try {
      if (window.Toast) window.Toast(msg, 2600);
    } catch (e) { /* noop */ }
  }

  function warnUnsupported() {
    if (warnedOnce) return;
    warnedOnce = true;
    toast('이 브라우저에서는 음성 합성이 지원되지 않아요');
  }

  function langLabel(lang) {
    var k = langKey(lang).split('-')[0];
    if (k === 'ko') return '한국어';
    if (k === 'ja') return '일본어';
    if (k === 'zh') return '중국어';
    if (k === 'de') return '독일어';
    if (k === 'en') return '영어';
    return lang;
  }

  /* 폰에 그 언어 음성이 없을 때 한 번만 — 설정에서 음성을 설치하도록 안내 */
  function checkLang(lang) {
    if (!nativeTts || typeof nativeTts.statusRaw !== 'function') return;
    setTimeout(function () {
      try {
        var raw = nativeTts.statusRaw();
        if (!raw) return;
        var o = JSON.parse(raw);
        if (o && o.missingLang && String(o.missingLang) === String(lang) && !warnedLangs[lang]) {
          warnedLangs[lang] = 1;
          toast('폰에 ' + langLabel(lang) + ' 음성이 아직 없어요 — 설정 → 🗣️ 음성 합성(TTS) 설정에서 음성을 설치해 주세요');
        }
      } catch (e) { /* noop */ }
    }, 500);
  }

  /* ---------------- BGM 덕킹 ---------------- */
  function duckBgm(on) {
    try { if (window.Sfx && window.Sfx.duckBgm) window.Sfx.duckBgm(!!on); } catch (e) { /* noop */ }
  }

  function fire(fn) {
    try { if (typeof fn === 'function') fn(); } catch (e) { /* noop */ }
  }

  /* ---------------- 음성 고르기 (언어별, 웹 전용) ---------------- */
  function langKey(lang) {
    return String(lang || 'en-US').toLowerCase().replace('_', '-');
  }
  function langPrefix(lang) {
    return langKey(lang).split('-')[0];
  }

  function rank(v, want) {
    var name = (v.name || '').toLowerCase();
    var lang = (v.lang || '').toLowerCase().replace('_', '-');
    var wantKey = langKey(want);
    var wantPrefix = langPrefix(want);
    var score = 0;
    if (lang === wantKey) score += 20;
    else if (lang.indexOf(wantPrefix) === 0) score += 10;
    else score -= 30;                       // 다른 언어 음성은 뒤로
    if (name.indexOf('google') >= 0) score += 5;
    if (name.indexOf('natural') >= 0 || name.indexOf('neural') >= 0) score += 3;
    if (name.indexOf('yuna') >= 0 || name.indexOf('kyoko') >= 0 || name.indexOf('tingting') >= 0 ||
        name.indexOf('ting-ting') >= 0 || name.indexOf('anna') >= 0 || name.indexOf('samantha') >= 0) score += 4;
    if (v.localService) score += 1;
    return score;
  }

  function loadVoices() {
    if (!webSupported) return;
    try { voices = synth.getVoices() || []; } catch (e) { voices = []; }
    if (!voices.length) return;             // 아직 목록이 비어 있으면 다음 기회에
    voicesLoadedAt = Date.now();
    preferredByLang = {};
    ['en-US', 'ja-JP', 'zh-CN', 'de-DE', 'ko-KR'].forEach(function (want) {
      var prefix = langPrefix(want);
      var same = voices.filter(function (v) { return String(v.lang || '').toLowerCase().replace('_', '-').indexOf(prefix) === 0; });
      if (!same.length) { preferredByLang[want] = null; return; }
      same = same.slice().sort(function (a, b) { return rank(b, want) - rank(a, want); });
      preferredByLang[want] = same[0] || null;
    });
  }

  function voiceFor(lang) {
    var key = langKey(lang);
    if (!voices.length) loadVoices();
    if (preferredByLang[key] !== undefined) return preferredByLang[key];
    var prefix = langPrefix(key);
    var same = voices.filter(function (v) { return String(v.lang || '').toLowerCase().replace('_', '-').indexOf(prefix) === 0; });
    var best = same.sort(function (a, b) { return rank(b, key) - rank(a, key); })[0] || null;
    preferredByLang[key] = best;
    return best;
  }

  /* voiceschanged + 늦게 채워지는 목록 대비 몇 번 더 시도 */
  loadVoices();
  if (webSupported) {
    try {
      if (typeof synth.addEventListener === 'function') synth.addEventListener('voiceschanged', loadVoices);
      else synth.onvoiceschanged = loadVoices;
    } catch (e) { /* noop */ }
    [60, 250, 700, 1500].forEach(function (ms) { setTimeout(loadVoices, ms); });
  }

  /* 첫 터치에서 음성 목록을 깨우고, 멈춰 있으면 풀어 준다 */
  function warm() {
    if (nativeTts || !webSupported) return;
    loadVoices();
    try {
      if (synth.paused) synth.resume();
      // 일부 안드로이드 크롬은 speak 전에 resume() 을 한 번 해 줘야 소리가 난다
      if (synth.speaking && synth.paused) synth.resume();
    } catch (e) { /* noop */ }
  }
  ['pointerdown', 'touchstart', 'keydown'].forEach(function (ev) {
    window.addEventListener(ev, function onFirst() {
      warm();
      // 매번 할 필요는 없으니 첫 한 번만
      ['pointerdown', 'touchstart', 'keydown'].forEach(function (e2) {
        window.removeEventListener(e2, onFirst);
      });
    }, { passive: true });
  });

  /* ---------------- ① 네이티브 TTS 로 읽기 ---------------- */
  function speakNative(text, opts, token) {
    duckSeq = seq;
    duckBgm(true);
    fire(opts.onstart);

    var bodies = String(text);
    var done = function (res) {
      if (String(res) === 'no_tts') {
        if (!warnedOnce) {
          warnedOnce = true;
          toast('폰에 글자 읽어주기(TTS)가 없어요 — 설정 → 🗣️ 음성 합성(TTS) 설정에서 Google TTS 를 설치해 주세요');
        }
      }
    };
    try {
      var out = nativeTts.speak(bodies, String(opts.lang || 'en-US'));
      if (out && typeof out.then === 'function') out.then(done, function () { /* noop */ });
      else done(out);
    } catch (e) { /* noop */ }

    /* onend 가 오지 않는 다리도 있어서, 글자 수로 어림한 시간 뒤에 정리해요 */
    var est = Math.min(12000, 700 + bodies.length * 95);
    setTimeout(function () {
      if (token !== seq) return;
      if (token === duckSeq) duckBgm(false);
      fire(opts.onend);
    }, est);

    checkLang(String(opts.lang || 'en-US'));
    return true;
  }

  /* ---------------- ② 웹 Speech API 로 재생 ---------------- */
  function build(text, opts) {
    var lang = String(opts.lang || 'en-US');
    var key = langKey(lang);
    var u = new SpeechSynthesisUtterance(String(text));
    u.lang = lang;
    // 일본어·중국어·한국어는 조금 더 천천히 — 아이들이 따라 읽기 좋게
    u.rate = opts.rate == null ? (langPrefix(key) === 'en' ? 0.88 : 0.82) : opts.rate;
    u.pitch = opts.pitch == null ? 1.05 : opts.pitch;
    u.volume = opts.volume == null ? 1 : opts.volume;
    var voice = voiceFor(key);
    if (voice) {
      try { u.voice = voice; } catch (e) { /* noop */ }
    }
    return u;
  }

  function play(text, opts, token) {
    if (token !== seq) return false;         // 그 사이 다른 발음이 시작됨
    if (!voices.length) loadVoices();        // 목록이 늦게 왔으면 여기서 재시도
    var u = build(text, opts);
    current = u;
    keepAlive.push(u);
    if (keepAlive.length > 12) keepAlive.splice(0, keepAlive.length - 12);

    duckBgm(true);
    // onend/onerror 가 오지 않는 브라우저를 위한 안전 복구 타이머
    var est = Math.min(12000, 600 + String(text).length * 85);
    setTimeout(function () { if (token === duckSeq) duckBgm(false); }, est);

    u.onstart = function () {
      if (typeof opts.onstart === 'function') opts.onstart();
    };
    u.onend = function () {
      if (current === u) current = null;
      if (token === duckSeq) duckBgm(false);
      if (typeof opts.onend === 'function') opts.onend();
    };
    u.onerror = function () {
      if (current === u) current = null;
      if (token === duckSeq) duckBgm(false);
      if (typeof opts.onerror === 'function') opts.onerror();
    };

    try {
      if (synth.paused) synth.resume();
    } catch (e) { /* noop */ }

    try {
      synth.speak(u);
    } catch (e) {
      if (token === duckSeq) duckBgm(false);
      return false;
    }

    /* 안드로이드: 첫 speak 이 씹히면 한 번만 다시 시도 */
    setTimeout(function () {
      if (token !== seq || current !== u) return;
      var speaking = false, pending = false, paused = false;
      try {
        speaking = !!synth.speaking;
        pending = !!synth.pending;
        paused = !!synth.paused;
      } catch (e) { /* noop */ }
      if (paused) { try { synth.resume(); } catch (e) { /* noop */ } return; }
      if (!speaking && !pending && voices.length) {
        try { synth.speak(u); } catch (e) { /* noop */ }
      }
    }, 900);

    return true;
  }

  function speak(text, opts) {
    if (!text) return false;
    if (!supported) { warnUnsupported(); return false; }
    opts = opts || {};
    lastText = String(text);
    lastLang = String(opts.lang || 'en-US');
    spokenCount += 1;
    seq += 1;
    var token = seq;

    /* 폰 앱 안이면 폰 TTS 로 바로 읽어요 (웹뷰 발음이 안 나는 기기 대응) */
    if (nativeTts) return speakNative(text, opts, token);

    duckSeq = seq;

    // 이전 발음 정리 — cancel() 직후 바로 speak() 하면 일부 안드로이드에서 씹힌다
    try { synth.cancel(); } catch (e) { /* noop */ }
    if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
    speakTimer = setTimeout(function () {
      speakTimer = null;
      play(text, opts, token);
    }, 40);

    return true;
  }

  window.Speech = {
    supported: supported,
    /** 발음이 가능한가 (폰 앱의 네이티브 TTS 도 포함) */
    isSupported: function () { return !!supported; },
    /** 폰 앱 안에서 네이티브 TTS 로 읽고 있는지 */
    isNative: function () { return !!nativeTts; },
    /** 언어 코드 (예: 'ja-JP') → voice 목록에서 가장 알맞은 음성 */
    voice: function (lang) {
      if (nativeTts) return '폰 TTS';
      var v = voiceFor(lang); return v ? (v.name + ' / ' + v.lang) : null;
    },
    /** 사용자가 🔊 버튼을 눌렀을 때: 음소거와 무관하게 발음 */
    say: function (text, opts) { return speak(text, opts); },
    /** 자동 발음: 음소거 상태면 하지 않음 */
    auto: function (text, opts) {
      if (!supported || !text) return false;
      var muted = false;
      try { muted = !!(window.Store && window.Store.settings().muted); } catch (e) { /* noop */ }
      if (muted) return false;
      return speak(text, opts || {});
    },
    cancel: function () {
      seq += 1;
      if (nativeTts) {
        duckSeq = seq;
        duckBgm(false);
        try { nativeTts.stop(); } catch (e) { /* noop */ }
        return;
      }
      duckSeq = seq;
      if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
      current = null;
      duckBgm(false);
      if (webSupported) { try { synth.cancel(); } catch (e) { /* noop */ } }
    },
    /** 첫 터치에서 음성 목록 깨우기 (앱에서도 부를 수 있게 열어 둠) */
    warm: warm,
    last: function () { return lastText; },
    lastLang: function () { return lastLang; },
    _debug: function () {
      return {
        supported: supported,
        native: nativeTts ? nativeTts.kind : null,
        voices: voices.length,
        voice: lastLang && preferredByLang[lastLang] ? (preferredByLang[lastLang].name + ' / ' + preferredByLang[lastLang].lang) : null,
        voicesLoadedAt: voicesLoadedAt,
        spoken: spokenCount,
        last: lastText,
        lang: lastLang,
        speaking: webSupported ? !!synth.speaking : false,
        paused: webSupported ? !!synth.paused : false
      };
    }
  };
})();
