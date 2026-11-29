/* ============================================================
   소리 — Web Audio API
   · Sfx : 효과음 (스와이프·매치 연쇄·로켓·폭탄·무지개·클리어 …)
   · Bgm : 경쾌한 배경음악 (오실레이터로 합성, C장조 16마디 루프)
   첫 터치에서 잠금 해제되고, 상단 버튼으로 각각 끌 수 있다.
   ============================================================ */
(function () {
  'use strict';

  var ctx = null;
  var master = null;
  var sfxGain = null;
  var bgmGain = null;
  var bgmTone = null;
  var muted = true;      // 효과음 끔/켬

  function ensure() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (ctx && ctx.state === 'closed') { ctx = null; master = null; bgmGain = null; bgmTone = null; }
    if (!ctx) {
      try {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.6;
        master.connect(ctx.destination);
        sfxGain = ctx.createGain();
        sfxGain.gain.value = 1;
        sfxGain.connect(master);
        bgmGain = ctx.createGain();
        bgmGain.gain.value = 0.9;
        /* 부드러운 로우패스 — 전자음의 쨍한 고음을 깎아 파스텔 느낌으로 */
        bgmTone = ctx.createBiquadFilter();
        bgmTone.type = 'lowpass';
        bgmTone.frequency.value = 6400;
        bgmTone.Q.value = 0.4;
        bgmGain.connect(bgmTone);
        bgmTone.connect(master);
      } catch (e) { ctx = null; return null; }
    }
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) { /* noop */ } }
    return ctx;
  }

  function tone(freq, dur, opts) {
    if (muted) return;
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
    gain.connect(sfxGain || master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise(dur, opts) {
    if (muted) return;
    var c = ensure();
    if (!c) return;
    opts = opts || {};
    var len = Math.max(1, Math.floor(c.sampleRate * dur));
    var buf = c.createBuffer(1, len, c.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = c.createBufferSource();
    src.buffer = buf;
    var g = c.createGain();
    g.gain.value = opts.gain == null ? 0.08 : opts.gain;
    if (opts.to !== undefined) {
      g.gain.setValueAtTime(g.gain.value, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    }
    var f = c.createBiquadFilter();
    f.type = opts.type || 'bandpass';
    f.frequency.value = opts.freq || 1200;
    if (opts.sweep) f.frequency.exponentialRampToValueAtTime(opts.sweep, c.currentTime + dur);
    src.connect(f); f.connect(g); g.connect(sfxGain || master);
    src.start();
  }

  /* ============================================================
     효과음
     ============================================================ */
  var Sfx = {
    setMuted: function (m) { muted = !!m; if (!muted) ensure(); },
    isMuted: function () { return muted; },
    unlock: ensure,

    tap: function () { tone(520, 0.08, { type: 'triangle', gain: 0.09 }); },
    drop: function () { tone(320, 0.13, { type: 'sine', gain: 0.14, to: 180 }); },
    flip: function () { tone(660, 0.07, { type: 'triangle', gain: 0.08, to: 880 }); },
    pop: function () { tone(880, 0.1, { type: 'sine', gain: 0.1, to: 1200 }); },

    /** 보석을 밀어 바꿀 때 — 짧은 바람 소리 */
    swipe: function () {
      noise(0.14, { gain: 0.045, freq: 1400, sweep: 3200, type: 'bandpass', to: 0.0001 });
      tone(520, 0.09, { type: 'sine', gain: 0.05, to: 940 });
    },
    /** 매치 — 콤보가 올라갈수록 음이 높아진다 */
    match: function (combo) {
      var step = Math.min(6, Math.max(0, (combo || 1) - 1));
      var notes = [523, 659, 784, 1046];
      notes.forEach(function (n, i) {
        tone(n * Math.pow(1.06, step), 0.16, { type: 'triangle', gain: 0.1, when: i * 0.055 });
      });
    },
    /** 연쇄 낙하 — 여러 음이 빠르게 올라간다 */
    cascade: function (level) {
      var lv = Math.min(5, Math.max(1, level || 1));
      var base = [523, 587, 659, 784, 880][lv - 1] || 523;
      [0, 4, 7, 12].forEach(function (semi, i) {
        tone(base * Math.pow(2, semi / 12), 0.15, { type: 'square', gain: 0.045, when: i * 0.045 });
      });
      noise(0.12, { gain: 0.028, freq: 4200 });
    },
    wrong: function () {
      tone(196, 0.16, { type: 'square', gain: 0.07, to: 150 });
      tone(146, 0.2, { type: 'sine', gain: 0.07, when: 0.1 });
    },
    correct: function () {
      tone(784, 0.12, { type: 'triangle', gain: 0.11 });
      tone(1046, 0.18, { type: 'triangle', gain: 0.1, when: 0.08 });
    },
    charge: function () {
      [523, 659, 784, 1046, 1318].forEach(function (n, i) {
        tone(n, 0.24, { type: 'sine', gain: 0.09, when: i * 0.07 });
      });
    },
    win: function () {
      var melody = [523, 659, 784, 1046, 784, 1046, 1318];
      melody.forEach(function (n, i) {
        tone(n, 0.26, { type: 'triangle', gain: 0.1, when: i * 0.1 });
      });
      [523, 659, 784].forEach(function (n) {
        tone(n, 0.5, { type: 'sine', gain: 0.05, when: 0.6 });
      });
    },
    over: function () {
      [392, 330, 262, 196].forEach(function (n, i) {
        tone(n, 0.3, { type: 'sine', gain: 0.11, when: i * 0.13 });
      });
    },
    tick: function () { tone(1046, 0.05, { type: 'square', gain: 0.04 }); },
    start: function () {
      [523, 659, 784].forEach(function (n, i) {
        tone(n, 0.14, { type: 'triangle', gain: 0.1, when: i * 0.07 });
      });
    },
    block: function () {
      tone(320, 0.09, { type: 'triangle', gain: 0.11, to: 200 });
      noise(0.06, { gain: 0.035, freq: 900 });
    },
    blast: function (lines, mult) {
      var step = Math.min(5, Math.max(1, mult || 1));
      var notes = [523, 659, 784, 988, 1175];
      var count = Math.min(notes.length, 2 + Math.max(0, (lines || 1) - 1));
      for (var i = 0; i < count; i++) {
        tone(notes[i] * Math.pow(1.03, step), 0.2, { type: 'triangle', gain: 0.1, when: i * 0.055 });
      }
      tone(1046, 0.16, { type: 'sine', gain: 0.06, when: 0.02 });
      noise(0.18, { gain: 0.05, freq: 2600 });
    },

    /** 🚁 프로펠러 — 윙윙 거리며 날아가는 소리 */
    propeller: function () {
      noise(0.36, { gain: 0.05, freq: 2400, sweep: 700, type: 'bandpass' });
      tone(620, 0.3, { type: 'sawtooth', gain: 0.03, to: 900 });
      tone(930, 0.18, { type: 'triangle', gain: 0.045, when: 0.14, to: 460 });
    },
    /** 🚁 착지 펑 */
    propellerHit: function () {
      tone(520, 0.18, { type: 'triangle', gain: 0.075, to: 190 });
      noise(0.16, { gain: 0.05, freq: 1800, sweep: 500 });
    },
    /** ❄️ 얼음 깨짐 — 유리 깨지는 소리 */
    ice: function () {
      [1568, 2093, 2637].forEach(function (n, i) {
        tone(n, 0.13, { type: 'sine', gain: 0.05, when: i * 0.03, to: n * 0.7 });
      });
      noise(0.14, { gain: 0.045, freq: 5200, sweep: 2600, type: 'highpass' });
    },
    /** 📦 나무 상자 부서짐 — 둔탁한 퍽 */
    crate: function () {
      tone(180, 0.16, { type: 'square', gain: 0.07, to: 90 });
      noise(0.16, { gain: 0.06, freq: 520, type: 'lowpass' });
      tone(320, 0.1, { type: 'triangle', gain: 0.04, to: 160, when: 0.03 });
    },
    /** 🥚 보물 획득 — 반짝 팡파르 */
    egg: function () {
      [784, 988, 1319].forEach(function (n, i) {
        tone(n, 0.18, { type: 'triangle', gain: 0.08, when: i * 0.06 });
      });
      tone(1568, 0.26, { type: 'sine', gain: 0.05, when: 0.18 });
    },

    /** 🚀 로켓 — 슈우웅 + 펑 */
    rocket: function () {
      noise(0.34, { gain: 0.075, freq: 900, sweep: 5200, type: 'bandpass' });
      tone(240, 0.3, { type: 'sawtooth', gain: 0.055, to: 110 });
      tone(1200, 0.16, { type: 'triangle', gain: 0.06, when: 0.2, to: 500 });
      noise(0.18, { gain: 0.07, freq: 300, type: 'lowpass' });
    },
    /** 💣 폭탄 — 묵직한 폭발 */
    bomb: function () {
      tone(140, 0.45, { type: 'square', gain: 0.1, to: 48 });
      noise(0.42, { gain: 0.11, freq: 260, type: 'lowpass' });
      tone(70, 0.5, { type: 'sine', gain: 0.09, to: 40 });
    },
    /** 🌈 무지개 — 반짝이는 아르페지오 */
    rainbow: function () {
      [784, 988, 1175, 1397, 1568, 1976].forEach(function (n, i) {
        tone(n, 0.2, { type: 'sine', gain: 0.07, when: i * 0.05 });
      });
      noise(0.34, { gain: 0.03, freq: 6000 });
    },
    /** 특수 블록 완성 — 딩동 */
    sparkle: function () {
      tone(1046, 0.12, { type: 'triangle', gain: 0.09 });
      tone(1318, 0.16, { type: 'triangle', gain: 0.08, when: 0.08 });
      tone(1568, 0.2, { type: 'sine', gain: 0.06, when: 0.16 });
    },
    /** 레벨 클리어 팡파르 (짧은 버전) */
    clear: function () {
      [523, 659, 784, 1046].forEach(function (n, i) {
        tone(n, 0.24, { type: 'triangle', gain: 0.1, when: i * 0.09 });
      });
      tone(1568, 0.5, { type: 'sine', gain: 0.06, when: 0.4 });
    }
  };

  /* ============================================================
     배경음악 — C장조 16마디 (16분음표 16칸 = 한 마디)
     마림바 멜로디 + 쿵짝 베이스 + 따뜻한 화음 · 짧게 끊어 통통 튀게
     ============================================================ */
  var CHORDS = {
    C: { root: 48, fifth: 55, pad: [55, 60, 64] },
    Am: { root: 45, fifth: 52, pad: [57, 60, 64] },
    F: { root: 41, fifth: 48, pad: [53, 57, 60] },
    G: { root: 43, fifth: 50, pad: [55, 59, 62] },
    Em: { root: 40, fifth: 47, pad: [52, 55, 59] }
  };
  var SONG = {
    tempo: 110,
    bars: [
      /* 입장 — 밝은 팡파르 느낌 */
      { chord: 'C',  mel: '0:E5:2 2:G5:2 4:C6:3 7:G5 8:A5:2 10:G5 12:E5:4' },
      { chord: 'G',  mel: '0:D5:2 2:G5:2 4:B5:3 7:G5 8:A5:2 10:B5 12:D6:4' },
      { chord: 'Am', mel: '0:C6:2 2:A5:2 4:E5:3 7:G5 8:A5:2 10:C6 12:E6:4' },
      { chord: 'F',  mel: '0:C6:2 2:A5:2 4:F5:3 7:A5 8:G5:2 10:F5 12:A5:4' },
      /* 놀이 — 통통 튀는 주제 */
      { chord: 'C',  mel: '0:G5 1:E5 2:C5:2 4:E5:2 6:G5:2 8:A5:2 10:G5 12:E5:4' },
      { chord: 'Am', mel: '0:A5:2 2:G5 4:E5:2 6:C5:2 8:D5:2 10:E5:2 12:A5:4' },
      { chord: 'F',  mel: '0:F5 2:A5 4:C6:2 6:D6:2 8:C6:2 10:A5 12:G5:4' },
      { chord: 'G',  mel: '0:B5:2 2:A5 4:G5:2 6:D5:2 8:G5:2 10:A5 12:B5:4' },
      /* 후렴 — 한 옥타브 위에서 반짝 */
      { chord: 'F',  mel: '0:C6:3 3:A5 4:F5:2 6:A5:2 8:C6:2 10:D6 12:C6:4' },
      { chord: 'G',  mel: '0:D6:3 3:B5 4:G5:2 6:B5:2 8:D6:2 10:E6 12:D6:4' },
      { chord: 'Em', mel: '0:E6:2 2:D6 4:B5:2 6:G5:2 8:B5:2 10:D6 12:E6:4' },
      { chord: 'Am', mel: '0:C6:2 2:B5 4:A5:2 6:E5:2 8:A5:2 10:C6 12:E6:4' },
      { chord: 'F',  mel: '0:F5 2:A5 4:C6:2 6:F5:2 8:A5:2 10:C6 12:D6:4' },
      { chord: 'G',  mel: '0:B5:2 2:D6:2 4:G5:2 6:B5:2 8:D6:2 10:B5 12:G5:4' },
      { chord: 'C',  mel: '0:C6:4 4:G5:2 6:E5:2 8:C5:4 12:E5:4' },
      { chord: 'C',  mel: '0:G5:2 2:E5:2 4:C5:4 8:E5:2 10:G5:2 12:C6:4' }
    ]
  };
  function parseSeq(str) {
    return String(str || '').trim().split(/\s+/).filter(Boolean).map(function (tok) {
      var p = tok.split(':');
      return { step: Number(p[0]) || 0, midi: noteToMidi(p[1]), len: Number(p[2]) || 2 };
    });
  }
  var NOTE_BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function noteToMidi(name) {
    var m = /^([A-G])(#|b)?(-?\d)$/.exec(String(name).trim());
    if (!m) return 60;
    var n = NOTE_BASE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    return n + (parseInt(m[3], 10) + 1) * 12;
  }
  var BARS = SONG.bars.map(function (bar) {
    return { chord: CHORDS[bar.chord] ? bar.chord : 'C', mel: parseSeq(bar.mel) };
  });
  var TOTAL_STEPS = BARS.length * 16;
  function beatSec() { return 60 / (SONG.tempo * 4); }

  var Bgm = {
    playing: false,
    enabled: true,
    step: 0,
    nextTime: 0,
    timer: null,

    setEnabled: function (on) {
      this.enabled = !!on;
      if (!this.enabled) this.stop();
      else if (!this.playing) this.start();
      return this.enabled;
    },
    isPlaying: function () { return this.playing; },

    start: function () {
      if (!this.enabled || this.playing) return false;
      var c = ensure();
      if (!c) return false;
      this.playing = true;
      try {
        bgmGain.gain.cancelScheduledValues(c.currentTime);
        bgmGain.gain.setValueAtTime(Math.max(0.0001, bgmGain.gain.value), c.currentTime);
        bgmGain.gain.linearRampToValueAtTime(0.9, c.currentTime + 0.4);
      } catch (e) { bgmGain.gain.value = 0.9; }
      this.nextTime = c.currentTime + 0.12;
      var self = this;
      if (this.timer) clearInterval(this.timer);
      this.timer = setInterval(function () { self.tick(); }, 25);
      return true;
    },
    stop: function () {
      this.playing = false;
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      /* 한 번에 뚝 끊지 않고 0.25초에 걸쳐 부드럽게 사라지게 */
      if (ctx && bgmGain) {
        try {
          bgmGain.gain.cancelScheduledValues(ctx.currentTime);
          bgmGain.gain.setValueAtTime(Math.max(0.0001, bgmGain.gain.value), ctx.currentTime);
          bgmGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
        } catch (e) { bgmGain.gain.value = 0.0001; }
      }
    },
    tick: function () {
      var c = ctx;
      if (!c || !this.playing) return;
      if (c.state === 'suspended') { try { c.resume(); } catch (e) { /* noop */ } }
      var horizon = c.currentTime + 0.25;
      var guard = 0;
      var beat = beatSec();
      while (this.nextTime < horizon && guard++ < 32) {
        this.playStep(this.step, this.nextTime);
        this.step = (this.step + 1) % TOTAL_STEPS;
        this.nextTime += beat;
      }
    },
    playStep: function (i, t) {
      var c = ctx;
      if (!c) return;
      var beat = beatSec();
      var bar = BARS[Math.floor(i / 16) % BARS.length];
      var s = i % 16;
      var ch = CHORDS[bar.chord] || CHORDS.C;
      var self = this;

      function voice(midi, start, dur, type, gain) {
        var o = c.createOscillator();
        var g = c.createGain();
        o.type = type;
        o.frequency.setValueAtTime(440 * Math.pow(2, (midi - 69) / 12), start);
        g.gain.setValueAtTime(0.0001, start);
        g.gain.linearRampToValueAtTime(gain, start + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        o.connect(g); g.connect(bgmGain);
        o.start(start); o.stop(start + dur + 0.02);
      }

      /* 멜로디 — 마림바(삼각파 + 옥타브 사인) */
      for (var k = 0; k < bar.mel.length; k++) {
        var n = bar.mel[k];
        if (n.step !== s) continue;
        var dur = beat * n.len * 1.7;
        voice(n.midi, t, dur, 'triangle', 0.30);
        voice(n.midi + 12, t, dur * 0.4, 'sine', 0.055);
      }

      /* 베이스 — 0·8 근음 / 4·12 다섯째음 (쿵-짝) */
      if (s === 0) voice(ch.root, t, beat * 3.2, 'sine', 0.20);
      if (s === 8) voice(ch.root, t, beat * 3.2, 'sine', 0.15);
      if (s === 4 || s === 12) voice(ch.fifth, t, beat * 1.8, 'triangle', 0.07);

      /* 따뜻한 화음 — 마디 앞·뒤 절반 */
      if (s === 0 || s === 8) {
        for (var p = 0; p < ch.pad.length; p++) voice(ch.pad[p], t, beat * 7.4, 'sine', 0.038);
      }

      /* 화음 톡톡 — 4·12에 짧게 */
      if (s === 4 || s === 12) {
        for (var q = 0; q < ch.pad.length; q++) voice(ch.pad[q] + 12, t, beat * 0.9, 'triangle', 0.018);
      }

      /* 셰이커 — 2칸마다 */
      if (s % 2 === 0 || s === 6 || s === 14) {
        var len = Math.max(1, Math.floor(c.sampleRate * 0.04));
        var buf = c.createBuffer(1, len, c.sampleRate);
        var d = buf.getChannelData(0);
        for (var j = 0; j < len; j++) d[j] = (Math.random() * 2 - 1) * Math.pow(1 - j / len, 2);
        var src = c.createBufferSource(); src.buffer = buf;
        var hf = c.createBiquadFilter(); hf.type = 'highpass'; hf.frequency.value = 6200;
        var hg = c.createGain();
        hg.gain.value = s === 0 || s === 8 ? 0.05 : (s % 4 === 0 ? 0.026 : 0.018);
        src.connect(hf); hf.connect(hg); hg.connect(bgmGain);
        src.start(t);
      }
      void self;
    }
  };

  /* ------------------------------------------------------------
     안전 가드 — Web Audio 가 이상하게 동작하는 기기(iOS 인터럽트,
     오디오 장치 없음, 맥락 정지 등)에서 예외가 밖으로 나가면
     게임 한 수가 통째로 멈춘다. 소리는 조용히 포기하고 넘어간다.
     ------------------------------------------------------------ */
  function quiet(obj) {
    Object.keys(obj).forEach(function (k) {
      var fn = obj[k];
      if (typeof fn !== 'function') return;
      obj[k] = function () {
        try { return fn.apply(obj, arguments); } catch (e) { return undefined; }
      };
    });
  }
  quiet(Sfx);
  quiet(Bgm);

  window.Sfx = Sfx;
  window.Bgm = Bgm;
})();
