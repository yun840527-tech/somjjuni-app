/* ============================================================
   코아 아케이드 사운드 — Web Audio API
   · 효과음(칩튠/마림바)  · 배경음악(BGM, 외부 파일 없이 신디사이저 루프)
   · 모드: on(배경음악+효과음) / off(음소거) — 버튼 한 번에 끄고 켜기 → localStorage 저장
   ============================================================ */
(function () {
  'use strict';

  var MODES = ['on', 'off'];
  var MODE_ICON = { on: '🔊', off: '🔇' };
  var MODE_NAME = { on: '소리 켜짐', off: '소리 꺼짐' };

  var ctx = null;
  var master = null;
  var sfxBus = null;
  var bgmBus = null;
  var bgmTone = null;
  var mode = 'on';

  function ensure() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (ctx && ctx.state === 'closed') { ctx = null; master = null; sfxBus = null; bgmBus = null; bgmTone = null; }
    if (!ctx) {
      try {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.8;
        master.connect(ctx.destination);
        sfxBus = ctx.createGain();
        sfxBus.gain.value = 0.55;
        sfxBus.connect(master);
        bgmBus = ctx.createGain();
        bgmBus.gain.value = 0;
        /* 부드러운 로우패스 — 전자음의 쨍한 고음을 깎아 파스텔 느낌으로 */
        bgmTone = ctx.createBiquadFilter();
        bgmTone.type = 'lowpass';
        bgmTone.frequency.value = 6400;
        bgmTone.Q.value = 0.4;
        bgmBus.connect(bgmTone);
        bgmTone.connect(master);
      } catch (e) { ctx = null; return null; }
    }
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) { /* noop */ } }
    return ctx;
  }

  /* ───────────────────────── 음이름 → 주파수 ───────────────────────── */
  var NOTE_BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function noteMidi(name) {
    var m = /^([A-G])(#|b)?(-?\d)$/.exec(String(name).trim());
    if (!m) return 60;
    var n = NOTE_BASE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    return n + (parseInt(m[3], 10) + 1) * 12;
  }
  function mtof(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }
  function parseSeq(str) {
    return String(str || '').trim().split(/\s+/).filter(Boolean).map(function (tok) {
      var p = tok.split(':');
      return { step: Number(p[0]) || 0, midi: noteMidi(p[1]), len: Number(p[2]) || 2 };
    });
  }
  function parseBars(list) {
    return list.map(function (bar) {
      return { chord: CHORDS[bar.chord] ? bar.chord : 'C', mel: parseSeq(bar.mel) };
    });
  }

  /* 코드(화음) — 베이스 근음·다섯째음과 따뜻한 파드 화음 (모두 C장조 가족) */
  var CHORDS = {
    C: { root: 48, fifth: 55, pad: [55, 60, 64] },
    Am: { root: 45, fifth: 52, pad: [57, 60, 64] },
    F: { root: 41, fifth: 48, pad: [53, 57, 60] },
    G: { root: 43, fifth: 50, pad: [55, 59, 62] },
    Em: { root: 40, fifth: 47, pad: [52, 55, 59] },
    Dm: { root: 38, fifth: 45, pad: [50, 53, 57] }
  };

  /* 게임마다 다른 8마디 곡 — 마림바 멜로디 + 쿵짝 베이스 + 톡톡 화음
     (16분음표 16칸이 한 마디, 같은 곡이 다시 돌기까지 8마디 = 15~18초) */
  var SONGS = {
    arcade: {
      tempo: 114,
      bars: parseBars([
        { chord: 'C',  mel: '0:G4 2:C5 4:E5:2 6:G5 8:A5:2 10:G5 12:E5:2 14:D5' },
        { chord: 'G',  mel: '0:D5 2:G5 4:B5:2 6:D6 8:C6:2 10:B5 12:G5:4' },
        { chord: 'Am', mel: '0:A4 2:C5 4:E5:2 8:A5:2 10:G5 12:E5:4' },
        { chord: 'F',  mel: '0:F5:2 2:A5 4:C6:2 6:A5 8:G5:2 10:F5 12:A5:4' },
        { chord: 'C',  mel: '0:E5 2:G5 4:C6:2 6:G5 8:E5:2 10:D5 12:C5:4' },
        { chord: 'G',  mel: '0:B5:2 2:A5 4:G5:2 6:D5 8:G5:2 10:A5 12:B5:4' },
        { chord: 'F',  mel: '0:C6:2 2:A5 4:F5:2 6:A5 8:C6:2 10:D6 12:C6:4' },
        { chord: 'C',  mel: '0:G5:2 2:E5 4:C5:4 8:E5 10:G5 12:C6:4' }
      ])
    },
    watermelon: {
      tempo: 108,
      bars: parseBars([
        { chord: 'C',  mel: '0:G4:2 2:C5:2 4:E5:2 6:G5:2 8:A5:2 10:G5 12:E5:4' },
        { chord: 'C',  mel: '0:E5:2 4:G5:2 8:C6:3 11:G5 12:E5:2 14:D5:2' },
        { chord: 'Am', mel: '0:A4:2 2:C5:2 4:E5:2 6:A5:3 9:G5 10:E5:2 12:C5:4' },
        { chord: 'F',  mel: '0:F5:2 4:A5:2 8:C6:2 10:A5:2 12:G5:4' },
        { chord: 'G',  mel: '0:G5:2 2:B5:2 4:D6:3 7:B5 8:A5:2 10:G5:2 12:D5:4' },
        { chord: 'C',  mel: '0:C6:2 2:G5 4:E5:2 6:G5:2 8:C6:4 12:E5:2 14:G5:2' },
        { chord: 'F',  mel: '0:A5:2 2:C6 4:D6:2 6:C6:2 8:A5:2 10:G5:2 12:F5:4' },
        { chord: 'G',  mel: '0:G5:2 2:E5:2 4:D5:2 6:C5:2 8:E5:4 12:G5:4' }
      ])
    },
    matching: {
      tempo: 120,
      bars: parseBars([
        { chord: 'C',  mel: '0:E5 1:G5 2:C6:3 6:G5 8:E5:2 10:D5:2 12:C5:4' },
        { chord: 'Am', mel: '0:A5:2 2:E5 4:A5:2 6:C6:3 9:B5 10:A5:2 12:E5:4' },
        { chord: 'F',  mel: '0:F5 2:A5 4:C6:2 6:F5:2 8:A5:2 10:G5 12:A5:4' },
        { chord: 'G',  mel: '0:B5:2 4:D6:2 8:G5:2 10:A5:2 12:B5:4' },
        { chord: 'C',  mel: '0:C6:2 2:B5 4:G5:2 6:E5:2 8:G5:2 10:A5:2 12:G5:4' },
        { chord: 'Am', mel: '0:E5 2:A5 4:C6:2 6:A5:2 8:E5:2 10:D5 12:C5:4' },
        { chord: 'F',  mel: '0:D5 2:F5 4:A5:2 6:C6:2 8:A5:2 10:G5 12:F5:4' },
        { chord: 'G',  mel: '0:G5:2 2:B5:2 4:D6:2 6:B5:2 8:G5:4 12:C5:4' }
      ])
    },
    puzzle: {
      tempo: 112,
      bars: parseBars([
        { chord: 'C',  mel: '0:C5 2:E5 4:G5:2 8:E5 10:G5 12:A5:4' },
        { chord: 'Am', mel: '0:A5 2:E5 4:C5:2 8:E5 10:G5 12:E5:4' },
        { chord: 'F',  mel: '0:A5 2:G5 4:F5:2 8:A5 10:C6 12:D6:4' },
        { chord: 'G',  mel: '0:C6:2 2:B5 4:G5:2 8:D5 10:G5 12:B5:4' },
        { chord: 'C',  mel: '0:E5 2:G5 4:C6:2 6:G5:2 8:E5:2 10:D5 12:C5:4' },
        { chord: 'Am', mel: '0:C5 2:E5 4:A5:2 6:G5:2 8:E5:2 10:D5 12:E5:4' },
        { chord: 'F',  mel: '0:F5 2:A5 4:C6:2 8:D6:2 10:C6 11:A5 12:G5:4' },
        { chord: 'G',  mel: '0:B5:2 4:D6:2 8:B5 10:G5 12:C5:4' }
      ])
    }
  };
  /* ───────────────────────── 효과음 ───────────────────────── */
  function tone(freq, dur, opts) {
    if (mode === 'off') return;
    var c = ensure();
    if (!c) return;
    opts = opts || {};
    var t0 = c.currentTime + (opts.when || 0);
    var osc = c.createOscillator();
    var gain = c.createGain();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.to), t0 + dur);
    var vol = (opts.gain == null ? 0.16 : opts.gain);
    var attack = opts.attack == null ? 0.012 : opts.attack;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(sfxBus);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise(dur, opts) {
    if (mode === 'off') return;
    var c = ensure();
    if (!c) return;
    opts = opts || {};
    var t0 = c.currentTime + (opts.when || 0);
    var len = Math.max(1, Math.floor(c.sampleRate * dur));
    var buf = c.createBuffer(1, len, c.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = c.createBufferSource();
    src.buffer = buf;
    var g = c.createGain();
    g.gain.value = opts.gain == null ? 0.08 : opts.gain;
    var f = c.createBiquadFilter();
    f.type = opts.type || 'bandpass';
    f.frequency.value = opts.freq || 1200;
    src.connect(f); f.connect(g); g.connect(sfxBus);
    src.start(t0);
  }

  function arp(notes, step, dur, opts) {
    opts = opts || {};
    notes.forEach(function (n, i) {
      tone(n, dur || 0.14, {
        type: opts.type || 'triangle',
        gain: opts.gain == null ? 0.11 : opts.gain,
        when: (opts.when || 0) + i * (step == null ? 0.055 : step)
      });
    });
  }

  /* ───────────────────────── BGM 스케줄러 ───────────────────────── */
  var bgm = {
    timer: 0,
    step: 0,
    next: 0,
    on: false,
    ducked: false,
    variant: 'arcade',
    level: 0.26,
    duckLevel: 0.05,
    beat: 0.12
  };

  function song() { return SONGS[bgm.variant] || SONGS.arcade; }
  function beatSec() { return 60 / (song().tempo * 4); }

  function bgmLevelTo(to, secs) {
    if (!ctx || !bgmBus) return;
    var t = ctx.currentTime;
    try {
      bgmBus.gain.cancelScheduledValues(t);
      bgmBus.gain.setValueAtTime(Math.max(0.0001, bgmBus.gain.value), t);
      bgmBus.gain.linearRampToValueAtTime(Math.max(0.0001, to), t + (secs || 0.2));
    } catch (e) { bgmBus.gain.value = to; }
  }

  function voice(midi, t, dur, type, gain) {
    if (!ctx) return;
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(mtof(midi), t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(bgmBus);
    osc.start(t); osc.stop(t + dur + 0.02);
  }
  function marimba(midi, t, dur) {
    voice(midi, t, dur, 'triangle', 0.5);
    voice(midi + 12, t, dur * 0.42, 'sine', 0.13);
  }
  function hat(t, gain) {
    if (!ctx) return;
    var dur = 0.04;
    var len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    var src = ctx.createBufferSource(); src.buffer = buf;
    var f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 6200;
    var g = ctx.createGain(); g.gain.value = gain == null ? 0.045 : gain;
    src.connect(f); f.connect(g); g.connect(bgmBus);
    src.start(t);
  }

  function playStep(step, t) {
    var bars = song().bars;
    var bar = bars[Math.floor(step / 16) % bars.length];
    var s = step % 16;
    var ch = CHORDS[bar.chord] || CHORDS.C;
    var beat = beatSec();
    var i;

    /* 멜로디 — 마림바로 톡톡 (음마다 길이를 달리해 통통 튀게) */
    for (i = 0; i < bar.mel.length; i++) {
      if (bar.mel[i].step === s) marimba(bar.mel[i].midi, t, beat * bar.mel[i].len * 1.7);
    }

    /* 베이스 — 0·8 근음 / 4·12 다섯째음 (쿵-짝 리듬) */
    if (s === 0) voice(ch.root, t, beat * 3.2, 'sine', 0.15);
    if (s === 8) voice(ch.root, t, beat * 3.2, 'sine', 0.11);
    if (s === 4 || s === 12) voice(ch.fifth, t, beat * 1.8, 'triangle', 0.06);

    /* 따뜻한 화음 — 마디 앞·뒤 절반 */
    if (s === 0 || s === 8) {
      for (i = 0; i < ch.pad.length; i++) voice(ch.pad[i], t, beat * 7.4, 'sine', 0.032);
    }

    /* 화음 톡톡 — 4·12에 짧게 */
    if (s === 4 || s === 12) {
      for (i = 0; i < ch.pad.length; i++) voice(ch.pad[i] + 12, t, beat * 0.9, 'triangle', 0.016);
    }

    /* 셰이커 — 2칸마다, 첫박만 살짝 크게 */
    if (s % 2 === 0) hat(t, (s === 0 || s === 8) ? 0.055 : 0.028);
    else if (s === 6 || s === 14) hat(t, 0.02);
  }

  function tick() {
    if (!ctx || !bgm.on) return;
    var ahead = 0.24;
    var guard = 0;
    bgm.beat = beatSec();
    var bars = song().bars;
    while (bgm.next < ctx.currentTime + ahead && guard++ < 48) {
      if (bgm.next >= ctx.currentTime - 0.05) playStep(bgm.step, bgm.next);
      bgm.next += bgm.beat;
      bgm.step = (bgm.step + 1) % (bars.length * 16);
    }
  }

  function startBgm() {
    if (mode !== 'on') return;
    var c = ensure();
    if (!c) return;
    bgm.on = true;
    bgmLevelTo(bgm.ducked ? bgm.duckLevel : bgm.level, 0.8);
    if (!bgm.timer) {
      bgm.next = c.currentTime + 0.1;
      bgm.step = 0;
      bgm.timer = setInterval(tick, 60);
    }
  }
  function stopBgm(fade) {
    bgm.on = false;
    if (bgm.timer) { clearInterval(bgm.timer); bgm.timer = 0; }
    bgmLevelTo(0.0001, fade == null ? 0.25 : fade);
  }
  function duckBgm(on) {
    bgm.ducked = !!on;
    if (!bgm.on) return;
    bgmLevelTo(on ? bgm.duckLevel : bgm.level, on ? 0.12 : 0.45);
  }

  /* ───────────────────────── 공개 API ───────────────────────── */
  var Sfx = {
    MODES: MODES,

    setMode: function (m, opts) {
      mode = MODES.indexOf(m) >= 0 ? m : 'on';
      if (!opts || !opts.noStart) {
        if (mode === 'on') startBgm(); else stopBgm();
      } else if (mode !== 'on') {
        stopBgm(0);
      }
      return mode;
    },
    mode: function () { return mode; },
    setMuted: function (m) { return Sfx.setMode(m ? 'off' : 'on'); },
    isMuted: function () { return mode === 'off'; },
    icon: function () { return MODE_ICON[mode]; },
    label: function () { return MODE_NAME[mode]; },
    unlock: function () { ensure(); if (mode === 'on') startBgm(); },

    startBgm: startBgm,
    stopBgm: stopBgm,
    duckBgm: duckBgm,
    bgmPlaying: function () { return !!bgm.on; },
    bgmVolume: function () { return bgmBus ? bgmBus.gain.value : 0; },
    setBgmVariant: function (name) {
      if (!SONGS[name] || bgm.variant === name) return bgm.variant;
      bgm.variant = name;
      bgm.step = 0;
      if (ctx) bgm.next = ctx.currentTime + 0.08;
      return bgm.variant;
    },
    bgmVariant: function () { return bgm.variant; },

    /* ── 기본 효과음 ── */
    tap: function () { tone(600, 0.07, { type: 'triangle', gain: 0.08 }); },
    drop: function () { tone(340, 0.14, { type: 'sine', gain: 0.14, to: 170 }); tone(170, 0.1, { type: 'triangle', gain: 0.08, when: 0.05 }); },
    flip: function () { tone(760, 0.06, { type: 'triangle', gain: 0.07, to: 980 }); noise(0.05, { gain: 0.03, freq: 3000 }); },
    pop: function () { tone(880, 0.09, { type: 'sine', gain: 0.1, to: 1250 }); tone(1760, 0.07, { type: 'sine', gain: 0.04, when: 0.03 }); },

    /** 과일 합체 — tier 가 높을수록 음이 올라간다 */
    merge: function (tier) {
      var t = Math.min(11, Math.max(1, tier || 1));
      var base = 280 + t * 42;
      tone(base, 0.11, { type: 'triangle', gain: 0.14 });
      tone(base * 1.5, 0.16, { type: 'sine', gain: 0.12, when: 0.055 });
      tone(base * 2, 0.13, { type: 'triangle', gain: 0.07, when: 0.1 });
      noise(0.13, { gain: 0.045, freq: 2200 + t * 120 });
      if (t >= 8) arp([base * 2, base * 2.5, base * 3], 0.06, 0.2, { type: 'sine', gain: 0.07, when: 0.14 });
    },

    /** 카드 짝 — combo 가 쌓이면 화음이 올라간다 */
    match: function (combo) {
      var step = Math.min(6, Math.max(0, (combo || 1) - 1));
      var notes = [523, 659, 784, 1046];
      notes.forEach(function (n, i) {
        tone(n * Math.pow(1.06, step), 0.16, { type: 'triangle', gain: 0.1, when: i * 0.05 });
      });
      tone(1568 * Math.pow(1.06, step), 0.18, { type: 'sine', gain: 0.05, when: 0.2 });
    },
    wrong: function () {
      tone(196, 0.16, { type: 'square', gain: 0.06, to: 150 });
      tone(146, 0.2, { type: 'sine', gain: 0.07, when: 0.1 });
    },
    correct: function () {
      tone(784, 0.11, { type: 'triangle', gain: 0.11 });
      tone(1046, 0.16, { type: 'triangle', gain: 0.1, when: 0.075 });
      tone(1318, 0.14, { type: 'sine', gain: 0.05, when: 0.15 });
    },
    charge: function () {
      arp([523, 659, 784, 1046, 1318], 0.07, 0.22, { type: 'sine', gain: 0.09 });
      noise(0.3, { gain: 0.04, freq: 5200, when: 0.2 });
    },
    win: function () {
      arp([523, 659, 784, 1046, 784, 1046, 1318, 1568], 0.1, 0.24, { type: 'triangle', gain: 0.1 });
      noise(0.35, { gain: 0.04, freq: 6000, when: 0.5 });
    },
    over: function () {
      arp([392, 330, 262, 196], 0.13, 0.3, { type: 'sine', gain: 0.11 });
      tone(147, 0.5, { type: 'sine', gain: 0.08, when: 0.55 });
    },
    tick: function () { tone(1046, 0.045, { type: 'square', gain: 0.035 }); },
    start: function () {
      arp([523, 659, 784, 1046], 0.07, 0.15, { type: 'triangle', gain: 0.1 });
    },

    /** 블록을 판에 놓을 때 */
    block: function () {
      tone(330, 0.09, { type: 'triangle', gain: 0.12, to: 190 });
      tone(165, 0.07, { type: 'sine', gain: 0.09, when: 0.02 });
      noise(0.05, { gain: 0.03, freq: 900 });
    },
    /** 줄이 터질 때 — 줄 수와 콤보 배수에 따라 음이 올라간다 */
    blast: function (lines, mult) {
      var step = Math.min(5, Math.max(1, mult || 1));
      var notes = [523, 659, 784, 988, 1175, 1318];
      var count = Math.min(notes.length, 2 + Math.max(0, (lines || 1) - 1));
      for (var i = 0; i < count; i++) {
        tone(notes[i] * Math.pow(1.03, step), 0.2, { type: 'triangle', gain: 0.1, when: i * 0.05 });
      }
      tone(1046, 0.16, { type: 'sine', gain: 0.06, when: 0.02 });
      noise(0.18, { gain: 0.05, freq: 2600 + step * 200 });
      if (step >= 3) arp([1318, 1568, 2093], 0.055, 0.18, { type: 'sine', gain: 0.055, when: 0.18 });
    }
  };

  window.Sfx = Sfx;
  window.SfxMode = { MODES: MODES, ICON: MODE_ICON, NAME: MODE_NAME };
})();
