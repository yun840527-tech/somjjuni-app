/* 🐶 코아 블럭 — ⚔️ 가족 실시간 대전
 * GitHub Pages 같은 정적 사이트에서 도는 실시간 방 통신.
 *  - 1순위: 무료 공개 MQTT 브로커(WebSocket) + 내장 MQTT v3.1.1 패킷 클라이언트 (외부 CDN 없음)
 *  - 폴백: 같은 기기/브라우저 안에서의 BroadcastChannel (인터넷이 막혀도 두 탭으로 대전 확인)
 */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const Q = new URLSearchParams(location.search);

  const TOPIC = (code) => 'coa/tetris/v1/' + code;
  const MQTT_ENDPOINTS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
  ];
  const BC_NAME = 'coa-tetris-battle-v1';
  const STATE_MS = 420;      // 내 보드 상태 전송 주기
  const JOIN_MS = 1800;      // 참가 요청 재전송
  const PING_MS = 2500;      // 대기실 생존 신호
  const ROOM_MS = 2200;      // 방장의 방 정보 방송
  const DROP_MS = 20000;     // 이 시간 동안 소식 없으면 대기실에서 제외
  const SAVE = 'coa-tetris-battle';

  const PC = {
    I: '#8ed0e8', O: '#ffd479', T: '#c9a1e4', S: '#96dba2',
    Z: '#ff9d9d', J: '#9fb2ee', L: '#ffb878', G: '#aeb9c4',
  };

  /* ⚔️ 아이템 대전 — 공격 아이템 (넷마블 스타일) */
  const ATK = {
    gblock: { icon: '🧱', name: '방해 줄 폭탄', short: '+2줄', atk: true },
    speed: { icon: '⚡', name: '스피드 업', short: '6초', atk: true },
    ink: { icon: '🦑', name: '먹물 세례', short: '5초', atk: true },
    flip: { icon: '🔄', name: '좌우 반전', short: '5초', atk: true },
    shield: { icon: '🛡️', name: '방어막', short: '해제', atk: false },
  };
  const ATK_POOL = [['gblock', 26], ['speed', 20], ['ink', 20], ['flip', 18], ['shield', 16]];
  const INV_MAX = 3;

  /* 🧱 대전 모드 — 개인전 / 2대2 팀전 / 3대1 팀전 */
  const MODES = ['ffa', '2v2', '3v1'];
  const TEAM = {
    blue: { icon: '💙', name: '파랑 팀', short: '파랑' },
    red: { icon: '❤️', name: '빨강 팀', short: '빨강' },
  };
  const LONE_SCALE = 0.5;   // 3대1 — 혼자 팀이 받는 피해 배율

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const toast = (msg) => { if (window.CoaMeta && window.CoaMeta.toast) window.CoaMeta.toast(msg); };

  /* ═══════════════ 최소 MQTT 3.1.1 / WebSocket 클라이언트 ═══════════════ */
  const enc = (s) => new TextEncoder().encode(s);
  const dec = new TextDecoder();

  function mstr(s) {
    const b = enc(s);
    return [b.length >> 8, b.length & 255, ...b];
  }
  function vint(n) {
    const out = [];
    do {
      let d = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) d |= 0x80;
      out.push(d);
    } while (n > 0);
    return out;
  }
  function packet(type, flags, body) {
    return new Uint8Array([(type << 4) | flags, ...vint(body.length), ...body]);
  }

  function Mqtt(url, topic, handlers) {
    this.url = url;
    this.topic = topic;
    this.h = handlers || {};
    this.ws = null;
    this.left = new Uint8Array(0);
    this.ready = false;
    this.dead = false;
    this.pid = 1;
    this.ping = null;
  }

  Mqtt.prototype.open = function () {
    const self = this;
    let ws;
    try {
      ws = new WebSocket(this.url, 'mqtt');
    } catch (e) {
      if (self.h.onfail) self.h.onfail('ctor');
      return;
    }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';

    ws.onopen = function () {
      const cid = 'coa' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
      // CONNECT: 프로토콜 MQTT v3.1.1, clean session, keepalive 60s
      ws.send(packet(1, 0, mstr('MQTT').concat([4, 0x02, 0, 60], mstr(cid))));
    };
    ws.onerror = function () {
      if (!self.ready && self.h.onfail) self.h.onfail('error');
    };
    ws.onclose = function () {
      clearInterval(self.ping);
      const wasReady = self.ready;
      self.ready = false;
      if (self.dead) return;
      if (!wasReady && self.h.onfail) self.h.onfail('close');
      else if (wasReady && self.h.onclose) self.h.onclose();
    };
    ws.onmessage = function (ev) {
      let chunk;
      if (ev.data instanceof ArrayBuffer) chunk = new Uint8Array(ev.data);
      else if (typeof ev.data === 'string') chunk = enc(ev.data);
      else chunk = enc(String(ev.data));
      const all = new Uint8Array(self.left.length + chunk.length);
      all.set(self.left);
      all.set(chunk, self.left.length);
      let i = 0;
      while (i < all.length) {
        const type = (all[i] >> 4) & 0x0f;
        let mult = 1, len = 0, j = i + 1, b;
        do {
          if (j >= all.length) { self.left = all.slice(i); return; }
          b = all[j++];
          len += (b & 127) * mult;
          mult *= 128;
        } while (b & 128);
        if (j + len > all.length) { self.left = all.slice(i); return; }
        const body = all.slice(j, j + len);
        i = j + len;
        if (type === 2) { // CONNACK
          if (body[1] === 0) {
            self.ready = true;
            const pid = self.pid++;
            ws.send(packet(8, 2, [pid >> 8, pid & 255, ...mstr(self.topic), 0]));
            clearInterval(self.ping);
            self.ping = setInterval(function () {
              try { if (ws.readyState === 1) ws.send(packet(12, 0, [])); } catch (e) {}
            }, 25000);
            if (self.h.onopen) self.h.onopen(self);
          } else if (self.h.onfail) {
            self.h.onfail('connack' + body[1]);
          }
        } else if (type === 3) { // PUBLISH (QoS 0)
          const tl = (body[0] << 8) | body[1];
          const topic = dec.decode(body.slice(2, 2 + tl));
          const payload = dec.decode(body.slice(2 + tl));
          if (self.h.onmsg) self.h.onmsg(topic, payload);
        }
      }
      self.left = new Uint8Array(0);
    };
  };

  Mqtt.prototype.send = function (msg) {
    if (!this.ws || this.ws.readyState !== 1 || !this.ready) return false;
    try {
      this.ws.send(packet(3, 0, mstr(this.topic).concat(Array.from(enc(msg)))));
      return true;
    } catch (e) {
      return false;
    }
  };

  Mqtt.prototype.close = function () {
    this.dead = true;
    clearInterval(this.ping);
    try { if (this.ws) this.ws.close(); } catch (e) {}
  };

  /* ═══════════════ 같은 기기 안 대전 (BroadcastChannel) ═══════════════ */
  const Local = {
    bc: null,
    topic: null,
    onmsg: null,
    open(topic, onmsg) {
      this.topic = topic;
      this.onmsg = onmsg;
      try {
        this.bc = new BroadcastChannel(BC_NAME);
      } catch (e) {
        this.bc = null;
        return false;
      }
      const self = this;
      this.bc.onmessage = function (ev) {
        const d = ev.data;
        if (!d || d.topic !== self.topic) return;
        if (self.onmsg) self.onmsg(d.topic, d.payload);
      };
      return true;
    },
    send(msg) {
      if (!this.bc) return false;
      try {
        this.bc.postMessage({ topic: this.topic, payload: msg });
        return true;
      } catch (e) {
        return false;
      }
    },
    close() {
      try { if (this.bc) this.bc.close(); } catch (e) {}
      this.bc = null;
      this.onmsg = null;
    },
  };

  /* ═══════════════ 전송 계층 ═══════════════ */
  const Net = {
    kind: 'none',      // 'mqtt' | 'local' | 'none'
    mqtt: null,
    topic: null,
    url: '',
    retries: 0,

    send(msg) {
      if (this.kind === 'mqtt' && this.mqtt) return this.mqtt.send(msg);
      if (this.kind === 'local') return Local.send(msg);
      return false;
    },
    close() {
      if (this.mqtt) { try { this.mqtt.close(); } catch (e) {} }
      this.mqtt = null;
      Local.close();
      this.kind = 'none';
      this.retries = 0;
    },
  };

  function tryMqtt(url, topic, onmsg, waitMs) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        resolve(val);
      };
      const c = new Mqtt(url, topic, {
        onmsg,
        onopen: () => finish(c),
        onfail: () => { c.close(); finish(null); },
        onclose: () => { if (Net.mqtt === c) onLost(); },
      });
      c.open();
      setTimeout(() => { if (!done) { c.close(); finish(null); } }, waitMs || 4500);
    });
  }

  function onLost() {
    if (B.screen !== 'room' && B.screen !== 'playing') return;
    setStatus('lost');
    toast('연결이 끊겼어요 · 다시 연결할게요');
    reconnect();
  }

  async function reconnect() {
    if (Net.retries >= 2) { setStatus('offline'); return; }
    Net.retries++;
    const topic = Net.topic;
    const kind = await connect(topic, onMsg, { silent: true });
    if (kind === 'mqtt') {
      Net.retries = 0;
      if (B.host) broadcastRoom(); else joinOnce();
    }
  }

  async function connect(topic, onmsg, opts) {
    const o = opts || {};
    const force = Q.get('net'); // 'local' | 'mqtt'
    if (!o.silent) setStatus('connecting');
    Net.topic = topic;
    if (force !== 'local') {
      const eps = Q.get('broker') ? [Q.get('broker')] : MQTT_ENDPOINTS;
      const wait = Number(Q.get('brokerTimeout') || (o.silent ? 3000 : 4500));
      for (const url of eps) {
        const c = await tryMqtt(url, topic, onmsg, wait);
        if (c) {
          Net.kind = 'mqtt';
          Net.mqtt = c;
          Net.url = url;
          if (!o.silent) setStatus('online');
          return 'mqtt';
        }
      }
    }
    if (force !== 'mqtt') {
      if (Local.open(topic, onmsg)) {
        Net.kind = 'local';
        Net.url = 'local';
        if (!o.silent) setStatus('local');
        return 'local';
      }
    }
    if (!o.silent) setStatus('offline');
    return 'none';
  }

  function setStatus(kind) {
    Net.status = kind;
    const el = $('#battle-net');
    if (!el) return;
    const map = {
      idle: ['⏳', '방을 만들면 자동으로 연결돼요'],
      connecting: ['⏳', '연결 중…'],
      online: ['🌐', '인터넷 연결 · 멀리 있어도 함께해요'],
      local: ['🏠', '이 기기 안에서 연결 · 같은 폰의 탭끼리 대전'],
      lost: ['📡', '연결이 끊겼어요 · 다시 연결 중…'],
      offline: ['⚠️', '연결할 수 없어요 · 잠시 뒤 다시 시도해 주세요'],
    };
    const m = map[kind] || map.idle;
    el.dataset.state = kind;
    el.innerHTML = `<span>${m[0]}</span>${m[1]}`;
    const el2 = $('#room-net');
    if (el2) { el2.dataset.state = kind; el2.innerHTML = `<span>${m[0]}</span>${m[1]}`; }
  }

  /* ═══════════════ 대전 상태 ═══════════════ */
  const B = {
    pid: 'p' + Math.random().toString(36).slice(2, 8),
    screen: 'idle',    // idle | lobby | room | playing
    code: null,
    rid: null,
    host: false,
    members: [],
    others: {},        // pid -> { name, board, score, lines, round, over }
    playing: false,
    connected: false,
    lastHeard: {},
    wins: 0,
    losses: 0,
    counted: false,
    timers: {},
    lastPub: 0,
    lastJoin: 0,
    findDeadline: 0,
    nameOverride: '',
    recv: {},
    inv: [],           // ⚔️ 공격 아이템 슬롯 (최대 3칸)
    target: null,      // 공격 대상 pid
    invMax: INV_MAX,
    mode: 'ffa',       // ffa | 2v2 | 3v1
    teams: {},         // pid -> 'blue' | 'red'
    selfOver: false,   // 내가 탈락했는지 (팀전에서 팀원이 살아 있으면 경기 계속)
    teamResult: null,  // 'win' | 'lose' | null
  };

  function loadStats() {
    try {
      const o = JSON.parse(localStorage.getItem(SAVE) || 'null');
      if (o) { B.wins = o.wins | 0; B.losses = o.losses | 0; }
    } catch (e) {}
  }
  function saveStats() {
    try { localStorage.setItem(SAVE, JSON.stringify({ wins: B.wins, losses: B.losses })); } catch (e) {}
  }

  function myName() {
    if (B.nameOverride) return B.nameOverride;
    const n = window.CoaMeta && window.CoaMeta.player ? window.CoaMeta.player() : '플레이어';
    return n || '플레이어';
  }
  function newCode() { return String(1000 + Math.floor(Math.random() * 9000)); }
  function newRid() { return Math.random().toString(36).slice(2, 8); }
  function hasPlay() {
    return !window.CoaMeta || window.CoaMeta.remaining() > 0;
  }
  function pub(obj) {
    obj.code = B.code;
    obj.rid = B.rid || '';
    Net.send(JSON.stringify(obj));
  }
  function membersPublic() {
    return B.members.map((m) => ({ pid: m.pid, name: m.name, team: B.teams[m.pid] || '' }));
  }

  /* ═══════════════ 🧱 팀 (2대2 / 3대1) ═══════════════ */
  function isTeamMode() { return B.mode === '2v2' || B.mode === '3v1'; }
  function teamOf(pid) { return B.teams[pid] === 'red' ? 'red' : 'blue'; }
  function otherTeam(t) { return t === 'blue' ? 'red' : 'blue'; }
  function myTeam() { return teamOf(B.pid); }
  function sameTeam(pid) { return isTeamMode() && teamOf(pid) === myTeam(); }
  function teamMembers(t) { return B.members.filter((m) => teamOf(m.pid) === t); }
  function teamSize(t) { return isTeamMode() ? teamMembers(t).length : 0; }

  /** 3대1에서 '혼자 팀'인지 — 상대가 둘 이상일 때만 핸디캡을 준다 */
  function isLoneTeam(t) {
    return B.mode === '3v1' && teamSize(t) === 1 && teamSize(otherTeam(t)) >= 2;
  }

  /** 지금 내가 탈락했는지 · 저 사람이 탈락했는지 */
  function isSelfAlive() { return !B.selfOver; }
  function isAlive(pid) {
    if (pid === B.pid) return isSelfAlive();
    return !(B.others[pid] && B.others[pid].over);
  }
  function teamAlive(t) {
    return teamMembers(t).filter((m) => isAlive(m.pid)).length;
  }

  /** 모드별 팀 인원 목표 — 4명이면 2:2 / 3:1, 3명이면 2:1 / 2:1, 2명이면 1:1 */
  function teamTarget() {
    const n = Math.max(1, B.members.length);
    if (B.mode === '3v1') return { blue: Math.max(1, n - 1), red: n >= 2 ? 1 : 0 };
    if (B.mode === '2v2') return { blue: Math.ceil(n / 2), red: n - Math.ceil(n / 2) };
    return { blue: 0, red: 0 };
  }

  /** 지금 팀을 모드·인원에 맞춘다. 이미 정해진 팀은 지키고, 새로 온 사람만 빈 팀에 넣는다. */
  function balanceTeams() {
    if (!isTeamMode()) { B.teams = {}; return; }
    const target = teamTarget();
    const ids = B.members.map((m) => m.pid);
    const next = {};
    ids.forEach((pid) => {
      const t = B.teams[pid];
      if (t === 'blue' || t === 'red') next[pid] = t;
    });
    const count = (t) => ids.filter((p) => next[p] === t).length;
    // 넘치는 팀은 뒤에 있는 사람부터 비운 뒤 다시 배정한다
    ['blue', 'red'].forEach((t) => {
      while (count(t) > target[t]) {
        const list = ids.filter((p) => next[p] === t);
        delete next[list[list.length - 1]];
      }
    });
    ids.forEach((pid) => {
      if (next[pid]) return;
      const b = count('blue'), r = count('red');
      if (b < target.blue && b <= r) next[pid] = 'blue';
      else if (r < target.red) next[pid] = 'red';
      else next[pid] = 'blue';
    });
    B.teams = next;
  }

  /** 대기실에서 팀 바꾸기 — 다른 팀 사람과 자리를 맞바꿔 인원수는 그대로 둔다
   *  (2대2 는 2:2 유지, 3대1 은 '혼자' 자리만 옮겨 간다) */
  function moveMember(pid) {
    if (!isTeamMode() || B.screen !== 'room') return false;
    if (!B.members.some((m) => m.pid === pid)) return false;
    const from = teamOf(pid);
    const others = B.members.filter((m) => m.pid !== pid && teamOf(m.pid) !== from);
    if (!others.length) return false;
    const swap = others[others.length - 1];
    B.teams[pid] = otherTeam(from);
    B.teams[swap.pid] = from;
    balanceTeams();
    renderRoom();
    return true;
  }

  function setMode(mode) {
    if (MODES.indexOf(mode) < 0) return false;
    if (B.mode === mode) return true;
    B.mode = mode;
    B.teams = {};
    balanceTeams();
    renderRoom();
    renderTeamFlag();
    return true;
  }

  function modeNote() {
    if (B.mode === '2v2') {
      return '2대2 팀전 · 💙 파랑 ' + teamSize('blue') + ' : ' + teamSize('red') + ' ❤️ 빨강 · 한 팀이 모두 탈락하면 끝!';
    }
    if (B.mode === '3v1') {
      return '3대1 팀전 · 💙 파랑 ' + teamSize('blue') + ' : ' + teamSize('red') + ' ❤️ 빨강 · 혼자 팀의 공격은 상대 전원에게, 혼자 팀이 받는 피해는 절반!';
    }
    return '개인전 · 마지막까지 살아남은 한 명이 승리!';
  }

  function startLabel() {
    if (B.members.length < 2) return '가족을 기다리는 중…';
    if (B.mode === '2v2') return '2대2로 시작 ⚔️';
    if (B.mode === '3v1') return '3대1로 시작 ⚔️';
    return '게임 시작';
  }

  /* ═══════════════ 화면 ═══════════════ */
  function showScreen(name) {
    const ov = $('#overlay');
    ov.dataset.screen = name;
    ov.classList.add('show');
  }

  function openLobby() {
    if (!hasPlay()) {
      toast('오늘 횟수를 다 썼어요! 문제를 풀고 +1회 받아요 📚');
      if (window.CoaMeta && window.CoaMeta.promptCharge) window.CoaMeta.promptCharge();
      return;
    }
    B.screen = 'lobby';
    setStatus(Net.status || 'idle');
    const nm = $('#battle-me');
    if (nm) nm.textContent = myName();
    showScreen('battle');
    const inp = $('#join-code');
    if (inp) inp.value = '';
  }

  function backToStart() {
    leaveRoom({ silent: true });
    const ov = $('#overlay');
    ov.classList.remove('battle-over');
    ov.dataset.screen = 'start';
    ov.classList.add('show');
  }

  function teamChip(m) {
    if (!isTeamMode()) return '';
    const t = teamOf(m.pid);
    const T = TEAM[t];
    const canTap = B.host || m.pid === B.pid;
    const label = T.icon + ' ' + T.short;
    if (!canTap) return `<span class="rm-team ${t}">${label}</span>`;
    return `<button type="button" class="rm-team ${t} tap" data-team-pid="${esc(m.pid)}" aria-label="${esc(m.name)} 팀 바꾸기 (지금 ${esc(T.name)})">${label}</button>`;
  }

  function renderRoom() {
    const codeEl = $('#room-code');
    if (codeEl) codeEl.textContent = B.code || '----';
    // 모드 선택 — 방장만 바꿀 수 있다
    $$('[data-battle-mode]').forEach((b) => {
      const on = b.dataset.battleMode === B.mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = !B.host;
    });
    const note = $('#room-mode-note');
    if (note) note.textContent = modeNote() + (B.host ? '' : ' (방장이 모드를 골라요)');
    const bar = $('#room-team-bar');
    if (bar) {
      bar.hidden = !isTeamMode();
      if (isTeamMode()) {
        const bEl = $('#tb-blue'), rEl = $('#tb-red');
        if (bEl) bEl.textContent = String(teamSize('blue'));
        if (rEl) rEl.textContent = String(teamSize('red'));
        const tip = $('#tb-tip');
        if (tip) tip.textContent = B.host ? '이름 옆 팀을 눌러 바꿔요' : '내 팀을 눌러 바꿔요';
      }
    }
    const list = $('#room-members');
    if (list) {
      const rows = B.members.map((m) => {
        const isHost = B.members[0] && B.members[0].pid === m.pid;
        const me = m.pid === B.pid ? ' me' : '';
        const tcls = isTeamMode() ? ' t-' + teamOf(m.pid) : '';
        return `<li class="rm${me}${tcls}">${isHost ? '<span class="rm-crown">👑</span>' : '<span class="rm-dot">🐾</span>'}` +
          teamChip(m) +
          `<b>${esc(m.name)}</b>${m.pid === B.pid ? '<i>나</i>' : ''}</li>`;
      }).join('');
      list.innerHTML = rows || '<li class="rm-empty">가족을 기다리는 중…</li>';
    }
    const cnt = $('#room-count');
    if (cnt) cnt.textContent = String(B.members.length);
    const startBtn = $('#btn-room-start');
    if (startBtn) {
      startBtn.hidden = !B.host;
      startBtn.disabled = B.members.length < 2;
      startBtn.textContent = startLabel();
    }
    const wait = $('#room-wait');
    if (wait) {
      wait.hidden = B.host;
      if (wait.hidden) wait.textContent = '';
      else if (isTeamMode()) {
        const t = myTeam();
        wait.textContent = '방장이 시작하길 기다리는 중… · ' + TEAM[t].icon + ' ' + TEAM[t].name + (isLoneTeam(t) ? ' (혼자!)' : '');
      } else {
        wait.textContent = '방장이 시작하길 기다리는 중…';
      }
    }
    renderTeamFlag();
    renderBattleRecord();
  }

  function renderBattleRecord() {
    const el = $('#battle-record');
    if (!el) return;
    const total = B.wins + B.losses;
    el.textContent = total ? `가족 대전 전적 ${B.wins}승 ${B.losses}패` : '';
  }

  /** 경기 중 내 보드 위에 우리 팀 표시 (💙 파랑 팀 / ❤️ 빨강 팀 · 혼자 팀) */
  function renderTeamFlag() {
    const el = $('#team-flag');
    const wrap = $('#board-wrap');
    const show = isTeamMode() && B.screen === 'playing';
    if (wrap) wrap.classList.toggle('has-team', show);
    if (!el) return;
    if (!show) {
      el.hidden = true;
      el.textContent = '';
      el.removeAttribute('data-team');
      return;
    }
    const t = myTeam();
    el.hidden = false;
    el.dataset.team = t;
    el.textContent = TEAM[t].icon + ' ' + TEAM[t].name + (isLoneTeam(t) ? ' · 혼자' : '');
  }

  /** 결과 화면 — 팀별 생존·점수를 한눈에 */
  function renderTeamResult() {
    const el = $('#team-result');
    if (!el) return;
    if (!isTeamMode() || !B.teamResult) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    const wonTeam = B.teamResult === 'win' ? myTeam() : otherTeam(myTeam());
    const cols = ['blue', 'red'].filter((t) => teamMembers(t).length > 0).map((t) => {
      const T = TEAM[t];
      const alive = teamAlive(t);
      const win = t === wonTeam;
      const rows = teamMembers(t).map((m) => {
        const o = B.others[m.pid];
        const dead = m.pid === B.pid ? B.selfOver : !!(o && o.over);
        const sc = m.pid === B.pid
          ? ((window.CoaGame && window.CoaGame.battleSnapshot) ? window.CoaGame.battleSnapshot().score : 0)
          : (o && o.score) || 0;
        return `<span class="tr-m${dead ? ' dead' : ''}">${dead ? '💀' : '🐾'} ${esc(m.name)} <b>${Number(sc || 0).toLocaleString('ko-KR')}</b></span>`;
      }).join('');
      return `<div class="tr-col ${t}${win ? ' win' : ''}">` +
        `<div class="tr-head">${T.icon} ${T.name}${win ? ' 🏆' : ''}</div>` +
        `<div class="tr-alive">${alive}명 생존</div>` +
        `<div class="tr-list">${rows}</div></div>`;
    }).join('');
    el.hidden = false;
    el.innerHTML = cols;
  }

  /** 팀전 결과 문구 — 결과 화면 제목·설명을 팀 승패로 바꾼다 */
  function showTeamResult(won) {
    B.teamResult = won ? 'win' : 'lose';
    if (!isTeamMode()) return;
    const t = myTeam();
    const T = TEAM[t];
    const titleEl = $('#over-title');
    const msgEl = $('#over-msg');
    if (titleEl) titleEl.textContent = won ? '🏆 ' + T.name + ' 승리!' : '😢 ' + TEAM[otherTeam(t)].name + ' 승리';
    if (msgEl) {
      msgEl.textContent = won
        ? T.icon + ' ' + T.name + ' 모두 수고했어요! 가족 대전에서 이겼어요 🏆'
        : '이번엔 ' + TEAM[otherTeam(t)].icon + ' ' + TEAM[otherTeam(t)].name + '이 이겼어요 · 다음엔 이길 수 있어요 🐾';
    }
    renderTeamResult();
  }

  /** 내가 먼저 탈락했지만 팀원이 살아 있을 때 — 응원 화면 */
  function spectateNotice() {
    if (!isTeamMode() || !B.playing) return;
    const t = myTeam();
    if (teamAlive(t) === 0) return;
    const titleEl = $('#over-title');
    const msgEl = $('#over-msg');
    const left = teamMembers(t).filter((m) => m.pid !== B.pid && isAlive(m.pid)).map((m) => m.name);
    if (titleEl) titleEl.textContent = '📣 ' + TEAM[t].name + ' 응원 중';
    if (msgEl) msgEl.textContent = (left.join(', ') || '팀원') + '이 아직 살아 있어요 · 팀이 이기면 함께 승리! 🐾';
    renderTeamResult();
  }

  /* ═══════════════ 방 만들기 / 입장 ═══════════════ */
  async function createRoom() {
    if (!hasPlay()) { toast('오늘 횟수를 다 썼어요! 문제를 풀고 +1회 받아요 📚'); return; }
    if (B.screen === 'room' || B.screen === 'playing') leaveRoom({ silent: true });
    B.code = newCode();
    B.rid = newRid();
    B.host = true;
    B.members = [{ pid: B.pid, name: myName() }];
    B.counted = false;
    await enterRoom();
  }

  async function joinRoom(rawCode) {
    const code = String(rawCode || '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) { toast('방 코드 숫자 4자리를 입력해 주세요'); return; }
    if (!hasPlay()) { toast('오늘 횟수를 다 썼어요! 문제를 풀고 +1회 받아요 📚'); return; }
    if (B.screen === 'room' || B.screen === 'playing') leaveRoom({ silent: true });
    B.code = code;
    B.rid = null;
    B.host = false;
    B.members = [{ pid: B.pid, name: myName() }];
    B.counted = false;
    await enterRoom();
  }

  async function enterRoom() {
    B.screen = 'room';
    showScreen('room');
    renderRoom();
    setStatus('connecting');
    const kind = await connect(TOPIC(B.code), onMsg);
    if (kind === 'none') {
      setStatus('offline');
      toast('연결할 수 없어요 · 잠시 뒤 다시 시도해 주세요');
      return;
    }
    B.connected = true;
    Net.retries = 0;
    startLoops();
    if (B.host) broadcastRoom();
    else { B.findDeadline = Date.now() + 15000; joinOnce(); }
    renderRoom();
  }

  function startLoops() {
    stopLoops();
    if (B.host) {
      B.timers.room = setInterval(broadcastRoom, ROOM_MS);
      B.timers.drop = setInterval(pruneMembers, 3000);
    } else {
      B.timers.join = setInterval(() => {
        if (B.screen === 'room') joinOnce();
        else if (B.screen === 'playing') ping();
      }, JOIN_MS);
      B.timers.ping = setInterval(ping, PING_MS);
    }
    B.timers.state = setInterval(() => {
      if (B.screen === 'playing' && window.CoaGame && window.CoaGame.battleSnapshot) {
        publishState(window.CoaGame.battleSnapshot());
      }
    }, STATE_MS);
  }

  function stopLoops() {
    Object.keys(B.timers).forEach((k) => clearInterval(B.timers[k]));
    B.timers = {};
  }

  function joinOnce() {
    if (!B.code) return;
    if (!B.host && B.screen === 'room' && B.findDeadline && Date.now() > B.findDeadline && !B.rid) {
      toast('방을 찾지 못했어요 · 방 코드를 확인해 주세요');
      B.findDeadline = 0;
    }
    pub({ t: 'join', code: B.code, pid: B.pid, name: myName(), mode: B.mode, team: isTeamMode() ? teamOf(B.pid) : '' });
  }
  function ping() { pub({ t: 'ping', pid: B.pid, name: myName() }); }

  function broadcastRoom() {
    if (!B.host) return;
    pub({
      t: 'room',
      code: B.code,
      host: B.pid,
      members: membersPublic(),
      status: B.screen === 'playing' ? 'playing' : 'waiting',
      mode: B.mode,
      teams: Object.assign({}, B.teams),
    });
    B.lastHeard[B.pid] = Date.now();
  }

  function pruneMembers() {
    if (!B.host) return;
    const now = Date.now();
    const keep = B.members.filter((m) => m.pid === B.pid || now - (B.lastHeard[m.pid] || 0) < DROP_MS);
    if (keep.length !== B.members.length) {
      B.members = keep;
      balanceTeams();
      renderRoom();
      broadcastRoom();
    }
  }

  function addMember(pid, name, team) {
    if (!pid) return;
    B.lastHeard[pid] = Date.now();
    const found = B.members.find((m) => m.pid === pid);
    if (found) {
      let changed = false;
      if (name && found.name !== name) { found.name = name; changed = true; }
      if (isTeamMode() && (team === 'blue' || team === 'red') && B.teams[pid] !== team) {
        B.teams[pid] = team; changed = true;
      }
      if (changed) { balanceTeams(); renderRoom(); broadcastRoom(); }
      return;
    }
    const before = isTeamMode() && B.members.length ? teamTarget() : null;
    B.members.push({ pid, name: name || '가족' });
    if (isTeamMode() && (team === 'blue' || team === 'red')) B.teams[pid] = team;
    balanceTeams();
    renderRoom();
    broadcastRoom();
    let extra = '';
    if (isTeamMode()) {
      const t = teamOf(pid);
      extra = ' · ' + TEAM[t].icon + ' ' + TEAM[t].name;
      if (B.members.length === 2 && before) extra += ' (인원이 모자라 1대1로 해요)';
    }
    toast(`${name || '가족'} 님이 들어왔어요${extra} 🐾`);
  }

  function removeMember(pid) {
    const m = B.members.find((x) => x.pid === pid);
    const before = B.members.length;
    B.members = B.members.filter((x) => x.pid !== pid);
    if (B.members.length !== before) {
      delete B.lastHeard[pid];
      delete B.teams[pid];
      if (B.target === pid) B.target = null;
      balanceTeams();
      renderRoom();
      renderDock();
      broadcastRoom();
      if (m) toast(`${m.name} 님이 나갔어요`);
    }
  }

  /* ═══════════════ 메시지 ═══════════════ */
  function onMsg(topic, payload) {
    let m;
    try { m = JSON.parse(payload); } catch (e) { return; }
    if (!m || !m.t) return;
    B.recv[m.t] = (B.recv[m.t] || 0) + 1;
    if (B.code && m.code !== B.code) return;
    if (m.pid === B.pid && m.t !== 'room') return;
    if (m.rid && B.rid && m.rid !== B.rid) return;

    switch (m.t) {
      case 'join':
        if (B.host) addMember(m.pid, m.name, m.team);
        break;
      case 'room':
        if (!B.host) applyRoom(m);
        break;
      case 'team':
        // 참가자가 '내 팀을 바꿔 주세요' 라고 보낸 것 — 방장이 적용하고 방 정보를 다시 뿌린다
        if (B.host && B.screen === 'room' && moveMember(m.pid)) broadcastRoom();
        break;
      case 'start':
        if (m.pid === B.pid) break;
        onStart(m);
        break;
      case 'st':
        if (m.pid !== B.pid) onOppState(m);
        break;
      case 'atk':
        if (m.to === B.pid) onAttack(m);
        break;
      case 'item_attack':
        if (m.to === B.pid) onItemAttack(m);
        break;
      case 'over':
        if (m.pid !== B.pid) onOppOver(m);
        break;
      case 'bye':
        if (B.host) removeMember(m.pid);
        else if (m.pid === (B.members[0] && B.members[0].pid)) {
          toast('방장이 방을 닫았어요');
          backToStart();
        }
        break;
      case 'ping':
        if (B.host) B.lastHeard[m.pid] = Date.now();
        break;
    }
  }

  function applyRoom(m) {
    B.rid = m.rid || B.rid;
    if (MODES.indexOf(m.mode) >= 0) B.mode = m.mode;
    if (m.teams && typeof m.teams === 'object') {
      const next = {};
      Object.keys(m.teams).forEach((pid) => {
        if (m.teams[pid] === 'blue' || m.teams[pid] === 'red') next[pid] = m.teams[pid];
      });
      B.teams = next;
    } else if (!isTeamMode()) {
      B.teams = {};
    }
    const list = Array.isArray(m.members) ? m.members : [];
    if (!list.some((x) => x.pid === B.pid)) list.push({ pid: B.pid, name: myName() });
    // 방장을 맨 앞에
    list.sort((a, b) => (a.pid === m.host ? -1 : b.pid === m.host ? 1 : 0));
    B.members = list.map((x) => ({ pid: x.pid, name: x.name, team: x.team || '' }));
    B.findDeadline = 0;
    if (isTeamMode() && !B.teams[B.pid]) {
      // 내 팀을 아직 못 받았으면 방장에게 내 팀을 물어본다
      pub({ t: 'team', pid: B.pid, name: myName() });
    }
    renderRoom();
    if (B.screen === 'room' && m.status === 'playing' && !B.playing) {
      // 이미 시작한 방에 늦게 들어온 경우 — 관전만 (다음 판부터 참여)
      toast('이미 게임이 시작됐어요 · 다음 판부터 함께해요');
    }
  }

  /* ═══════════════ 게임 시작 ═══════════════ */
  function hostStart() {
    if (!B.host || B.members.length < 2) {
      toast('가족이 한 명 더 들어와야 시작할 수 있어요');
      return;
    }
    balanceTeams();
    const msg = {
      t: 'start', code: B.code, rid: B.rid, pid: B.pid, host: B.pid,
      members: membersPublic(), mode: B.mode, teams: Object.assign({}, B.teams), at: Date.now(),
    };
    pub(msg);
    setTimeout(() => pub(msg), 320);
    setTimeout(() => pub(msg), 760);
    beginGame();
  }

  function onStart(m) {
    if (B.playing) return;
    if (Array.isArray(m.members) && m.members.length) {
      B.members = m.members.map((x) => ({ pid: x.pid, name: x.name, team: x.team || '' }));
      if (m.host) B.members.sort((a, b) => (a.pid === m.host ? -1 : b.pid === m.host ? 1 : 0));
    }
    if (MODES.indexOf(m.mode) >= 0) B.mode = m.mode;
    if (m.teams && typeof m.teams === 'object') {
      const next = {};
      Object.keys(m.teams).forEach((pid) => {
        if (m.teams[pid] === 'blue' || m.teams[pid] === 'red') next[pid] = m.teams[pid];
      });
      B.teams = next;
    }
    if (isTeamMode()) balanceTeams();
    if (m.pid === B.pid) return;
    beginGame();
  }

  function beginGame() {
    if (B.playing) return;
    B.playing = true;
    B.screen = 'playing';
    B.counted = false;
    B.others = {};
    B.inv = [];
    B.target = null;
    B.selfOver = false;
    B.teamResult = null;
    if (isTeamMode()) balanceTeams();
    const others = B.members.filter((m) => m.pid !== B.pid);
    buildRails(others);
    renderTeamFlag();
    const ok = window.CoaGame && window.CoaGame.battleStart
      ? window.CoaGame.battleStart({
        members: otherList(others), code: B.code, host: B.host,
        mode: B.mode, team: isTeamMode() ? myTeam() : '', lone: isTeamMode() && isLoneTeam(myTeam()),
      })
      : false;
    if (!ok) {
      toast('오늘 횟수가 없어 참가할 수 없어요');
      pub({ t: 'bye', pid: B.pid, name: myName() });
      B.playing = false;
      backToStart();
      return;
    }
    if (itemModeOn()) {
      // 시작 선물 1장 — 바로 한 번 쏴 볼 수 있게
      grantCard();
      toast(isTeamMode()
        ? TEAM[myTeam()].icon + ' ' + TEAM[myTeam()].name + ' 대전! 같은 팀은 공격할 수 없어요'
        : '⚔️ 아이템 대전! 지운 줄로 모은 카드를 탭해 쏘세요');
    }
    renderDock();
  }

  function otherList(list) {
    return (list || []).map((m) => ({ pid: m.pid, name: m.name }));
  }

  /* ═══════════════ 상대 미니 보드 ═══════════════ */
  /** ═══ 상대 미니 보드 ═══ */
  function buildRails(list) {
    const wrap = $('#opp-list');
    const rail = $('#opp-rail');
    if (!wrap || !rail) return;
    wrap.innerHTML = '';
    // 팀전에서는 같은 팀을 먼저 보여 준다
    const ordered = (list || []).slice().sort((a, b) => {
      if (!isTeamMode()) return 0;
      const sa = sameTeam(a.pid) ? 0 : 1;
      const sb = sameTeam(b.pid) ? 0 : 1;
      return sa - sb;
    });
    ordered.slice(0, 3).forEach((p) => {
      B.others[p.pid] = { name: p.name, board: '', score: 0, lines: 0, round: 1, over: false };
      const team = isTeamMode() ? teamOf(p.pid) : '';
      const ally = isTeamMode() && sameTeam(p.pid);
      const box = document.createElement('div');
      box.className = 'opp-box' + (team ? ' t-' + team : '') + (ally ? ' ally' : '');
      box.dataset.pid = p.pid;
      box.dataset.team = team;
      box.innerHTML =
        (team ? '<span class="opp-team">' + (ally ? '우리 팀' : '상대 팀') + '</span>' : '') +
        '<span class="opp-name" title="' + esc(p.name) + '">' + esc(p.name) + '</span>' +
        '<canvas class="opp-canvas" width="56" height="112"></canvas>' +
        '<span class="opp-score">0</span>';
      wrap.appendChild(box);
      drawOpp(p.pid);
    });
    if ((list || []).length > 3) {
      const more = document.createElement('div');
      more.className = 'opp-more';
      more.textContent = '+' + (list.length - 3);
      wrap.appendChild(more);
    }
    // 상대 미니 보드를 탭하면 그 사람이 공격 대상이 된다 (같은 팀은 공격 불가)
    wrap.onclick = (ev) => {
      const box = ev.target && ev.target.closest ? ev.target.closest('.opp-box') : null;
      if (!box || !box.dataset.pid || !B.others[box.dataset.pid]) return;
      const pid = box.dataset.pid;
      if (sameTeam(pid)) {
        attackToast(TEAM[myTeam()].icon + ' 같은 팀은 공격할 수 없어요');
        return;
      }
      B.target = pid;
      renderDock();
      attackToast('🎯 ' + nameOf(B.target) + '에게 공격!');
    };
    rail.hidden = !(list || []).length;
    $('#board-wrap').classList.toggle('battle', !!(list || []).length);
  }

  function clearRails() {
    const wrap = $('#opp-list');
    if (wrap) wrap.innerHTML = '';
    const rail = $('#opp-rail');
    if (rail) rail.hidden = true;
    $('#board-wrap').classList.remove('battle');
    B.others = {};
    renderTeamFlag();
  }

  function drawOpp(pid) {
    const box = document.querySelector('.opp-box[data-pid="' + pid + '"]');
    if (!box) return;
    const cv = box.querySelector('canvas');
    const o = B.others[pid];
    if (!cv || !o) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = cv.clientWidth || 54;
    const H = cv.clientHeight || 108;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,252,244,.92)';
    c.fillRect(0, 0, W, H);
    const cw = W / 10;
    const ch = H / 20;
    // 빈 보드도 격자로 보이게
    c.strokeStyle = 'rgba(180,145,108,.16)';
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 1; i < 10; i++) { c.moveTo(Math.round(i * cw) + 0.5, 0); c.lineTo(Math.round(i * cw) + 0.5, H); }
    for (let j = 1; j < 20; j++) { c.moveTo(0, Math.round(j * ch) + 0.5); c.lineTo(W, Math.round(j * ch) + 0.5); }
    c.stroke();
    const s = o.board || '';
    for (let r = 0; r < 20; r++) {
      for (let col = 0; col < 10; col++) {
        const ch2 = s[r * 10 + col];
        if (!ch2 || ch2 === '.') continue;
        c.fillStyle = PC[ch2] || '#ccc';
        c.fillRect(col * cw + 0.4, r * ch + 0.4, Math.max(1, cw - 0.8), Math.max(1, ch - 0.8));
      }
    }
    if (o.over) {
      c.fillStyle = 'rgba(70,50,36,.55)';
      c.fillRect(0, 0, W, H);
      c.fillStyle = '#fff8ec';
      c.font = 'bold ' + Math.max(9, Math.round(W * 0.2)) + 'px "Jua",sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('탈락', W / 2, H / 2);
    }
  }

  function updateRailMeta(pid) {
    const box = document.querySelector('.opp-box[data-pid="' + pid + '"]');
    const o = B.others[pid];
    if (!box || !o) return;
    const sc = box.querySelector('.opp-score');
    if (sc) sc.textContent = Number(o.score || 0).toLocaleString('ko-KR');
    box.classList.toggle('dead', !!o.over);
  }

  function onOppState(m) {
    if (!B.others[m.pid]) {
      if (!B.playing) return;
      B.others[m.pid] = { name: m.name || '가족', board: '', score: 0, lines: 0, round: 1, over: false };
    }
    const o = B.others[m.pid];
    o.name = m.name || o.name;
    o.board = typeof m.board === 'string' ? m.board : o.board;
    o.score = m.score | 0;
    o.lines = m.lines | 0;
    o.round = m.round | 0;
    if (m.over) o.over = true;
    drawOpp(m.pid);
    updateRailMeta(m.pid);
  }

  /* ═══════════════ 공격 / 방해 줄 ═══════════════ */
  /** 공격할 수 있는 사람 = 나와 다른 팀 (개인전에서는 나 빼고 전원) */
  function opponentPids(aliveOnly) {
    const list = B.members.map((m) => m.pid).filter((p) => p !== B.pid && !sameTeam(p));
    if (!aliveOnly) return list;
    const alive = list.filter((p) => isAlive(p));
    return alive.length ? alive : list;
  }

  function pickTarget() {
    const pool = opponentPids(true);
    if (!pool.length) return null;
    if (B.target && pool.indexOf(B.target) >= 0) return B.target;
    const myIdx = Math.max(0, B.members.findIndex((m) => m.pid === B.pid));
    return pool[myIdx % pool.length];
  }

  /** 한 번 공격에 날아갈 대상들 — 3대1 혼자 팀은 상대 전원에게 보낸다 */
  function attackTargets() {
    const pool = opponentPids(true);
    if (!pool.length) return [];
    if (isTeamMode() && isLoneTeam(myTeam())) return pool;
    const one = pickTarget();
    return one ? [one] : [];
  }

  function nameOf(pid) {
    const m = B.members.find((x) => x.pid === pid);
    return (m && m.name) || (B.others[pid] && B.others[pid].name) || '가족';
  }

  /** 팀전이면 이름 앞에 팀 아이콘을 붙인다 */
  function nameTag(pid) {
    return (isTeamMode() ? TEAM[teamOf(pid)].icon + ' ' : '') + nameOf(pid);
  }

  /** 내가 '혼자 팀'이면 받는 피해를 줄인다 (3대1 밸런스) */
  function incomingScale() {
    return isTeamMode() && isLoneTeam(myTeam()) ? LONE_SCALE : 1;
  }

  /* ═══════════════ ⚔️ 아이템 공격 — 카드 모으기 · 발사 · 피격 ═══════════════ */
  function itemModeOn() {
    return !!(window.CoaGame && window.CoaGame.itemMode && window.CoaGame.itemMode());
  }

  function pickAttackKind() {
    const total = ATK_POOL.reduce((s, p) => s + p[1], 0);
    let roll = Math.random() * total;
    for (const [k, w] of ATK_POOL) {
      roll -= w;
      if (roll <= 0) return k;
    }
    return 'gblock';
  }

  function currentTarget() {
    if (isTeamMode() && isLoneTeam(myTeam())) return 'all';
    if (B.target && B.others[B.target] && !sameTeam(B.target)) return B.target;
    return pickTarget();
  }

  /** 대상 표시 문구 — 혼자 팀은 '상대 전원' */
  function targetLabel() {
    const to = currentTarget();
    if (!to) return '→ 상대';
    if (to === 'all') return '→ 상대 전원';
    return '→ ' + nameTag(to);
  }

  /** game.js 가 줄·아이템 블록을 지웠을 때 호출 — 공격 카드를 1장 준다 */
  function grantCard(kind) {
    if (!B.playing || !itemModeOn()) return false;
    if (B.inv.length >= B.invMax) {
      if (window.CoaGame && window.CoaGame.scoreBonus) window.CoaGame.scoreBonus(50);
      toast('🎁 공격 슬롯이 가득! +50점');
      return false;
    }
    B.inv.push(ATK[kind] ? kind : pickAttackKind());
    renderDock(true);
    return true;
  }

  function clearInv() {
    B.inv = [];
    B.target = null;
    renderDock();
  }

  /** 아이템 슬롯 바 — 대전 + 아이템 ON 에서만 보인다 */
  function renderDock(pulse) {
    const dock = $('#attack-dock');
    if (!dock) return;
    const show = B.playing && itemModeOn();
    dock.hidden = !show;
    if (!show) return;
    $$('.ad-slot').forEach((el, i) => {
      const def = ATK[B.inv[i]];
      el.classList.toggle('empty', !def);
      el.classList.toggle('shield', !!(def && !def.atk));
      el.disabled = !def;
      el.innerHTML = def
        ? '<span class="ad-ico">' + def.icon + '</span><span class="ad-txt">' + def.short + '</span>'
        : '<span class="ad-ico">🎁</span><span class="ad-txt">빈 칸</span>';
      el.setAttribute('aria-label', def ? def.icon + ' ' + def.name + ' 발사 (' + (i + 1) + '번 칸)' : '빈 공격 아이템 칸');
    });
    const tEl = $('#ad-target');
    if (tEl) tEl.textContent = targetLabel();
    if (pulse) { dock.classList.remove('pop'); void dock.offsetWidth; dock.classList.add('pop'); }
  }

  /** 슬롯을 탭하면 바로 발사 (방어 아이템은 나에게 사용) */
  function fireItem(i) {
    if (!B.playing) return false;
    const kind = B.inv[i];
    const def = ATK[kind];
    if (!def) return false;
    if (!def.atk) {
      const ok = window.CoaGame && window.CoaGame.useShield ? window.CoaGame.useShield() : false;
      if (!ok) { toast('🛡️ 지금 막을 공격이 없어요'); return false; }
      B.inv.splice(i, 1);
      attackToast('🛡️ ' + def.name + ' 사용!');
      renderDock(true);
      return true;
    }
    const targets = attackTargets();
    if (!targets.length) return false;
    B.inv.splice(i, 1);
    const all = targets.length > 1;
    targets.forEach((to) => {
      pub({ t: 'item_attack', pid: B.pid, to, item: kind, from: myName(), at: Date.now() });
      hitMarker(to, def.icon);
    });
    if (window.CoaAudio && window.CoaAudio.launch) window.CoaAudio.launch();
    const who = all ? '상대 전원' : nameTag(targets[0]);
    flyAttack(def.icon + ' ' + def.name + ' → ' + who);
    attackToast(def.icon + ' ' + who + '에게 ' + def.name + '!');
    renderDock(true);
    return true;
  }

  /** 상대가 쏜 공격 아이템을 받았을 때 */
  function onItemAttack(m) {
    const def = ATK[m.item];
    if (!def) return;
    if (sameTeam(m.pid)) return;     // 같은 팀의 공격은 도착하지 않는다
    const from = m.from || nameOf(m.pid);
    const scale = incomingScale();
    const ok = window.CoaGame && window.CoaGame.battleItem ? window.CoaGame.battleItem(m.item, from, scale) : false;
    if (window.CoaAudio && window.CoaAudio.hitItem) window.CoaAudio.hitItem(m.item);
    if (ok !== false) {
      attackToast(def.icon + ' ' + from + '의 ' + def.name + '!' + (scale < 1 ? ' (절반만!)' : ''));
      incomingFlash();
    }
  }

  /** 맞은 상대 미니 보드에 피격 표시 */
  function hitMarker(pid, icon) {
    const box = document.querySelector('.opp-box[data-pid="' + pid + '"]');
    if (!box) return;
    box.classList.remove('hit');
    void box.offsetWidth;
    box.classList.add('hit');
    const ico = document.createElement('span');
    ico.className = 'opp-hit-ico';
    ico.textContent = icon;
    box.appendChild(ico);
    setTimeout(() => { ico.remove(); box.classList.remove('hit'); }, 680);
  }

  /** game.js 에서 줄을 지웠을 때 호출 */
  function localAttack(n, rows) {
    if (!B.playing || !B.connected) return;
    const targets = attackTargets();
    if (!targets.length) return;
    targets.forEach((to) => {
      pub({ t: 'atk', pid: B.pid, to, n, from: myName(), atkRows: rows });
    });
    const all = targets.length > 1;
    flyAttack(all ? '💥 상대 전원에게 ' + n + '줄!' : '💥 ' + nameTag(targets[0]) + '에게 ' + n + '줄!');
  }

  function onAttack(m) {
    if (sameTeam(m.pid)) return;      // 같은 팀에게서는 방해 줄이 오지 않는다
    const from = m.from || nameOf(m.pid);
    const scale = incomingScale();
    const n = Math.max(1, Math.round((m.n | 0) * scale));
    attackToast(from + '가 ' + n + '줄 공격! 💥' + (scale < 1 ? ' (절반만!)' : ''));
    incomingFlash();
    if (window.CoaGame && window.CoaGame.battleGarbage) {
      window.CoaGame.battleGarbage(n, from);
    }
  }

  function attackToast(text) {
    const el = $('#atk-toast');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(attackToast.t);
    attackToast.t = setTimeout(() => el.classList.remove('show'), 1500);
  }

  function flyAttack(text) {
    const wrap = $('#board-wrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'atk-fly';
    el.textContent = text;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  function incomingFlash() {
    const frame = document.querySelector('.board-frame');
    if (!frame) return;
    frame.classList.remove('incoming');
    void frame.offsetWidth;
    frame.classList.add('incoming');
    setTimeout(() => frame.classList.remove('incoming'), 500);
  }

  /* ═══════════════ 게임 상태 공유 ═══════════════ */
  function publishState(st) {
    if (!B.playing || B.screen !== 'playing' || !st) return;
    const now = Date.now();
    if (now - B.lastPub < STATE_MS) return;
    B.lastPub = now;
    pub({
      t: 'st', pid: B.pid, name: myName(),
      board: st.board, score: st.score, lines: st.lines, round: st.round,
      over: !!st.over,
    });
  }

  /* ═══════════════ 끝 / 승패 ═══════════════ */
  /** 승패가 정해졌는지 — 팀전은 '한 팀의 생존자가 모두 탈락'하면 끝, 개인전은 마지막 한 명 */
  function endOutcome() {
    if (!B.playing) return null;
    if (isTeamMode()) {
      const teams = ['blue', 'red'].filter((t) => teamMembers(t).length > 0);
      if (teams.length < 2) return null;
      for (const t of teams) {
        if (teamAlive(t) === 0) return teamOf(B.pid) === t ? 'lose' : 'win';
      }
      return null;
    }
    if (B.selfOver) return 'lose';
    const others = B.members.filter((m) => m.pid !== B.pid);
    if (!others.length) return null;
    return others.every((m) => B.others[m.pid] && B.others[m.pid].over) ? 'win' : null;
  }

  /** 결과가 나왔으면 화면·전적에 반영하고 true */
  function checkEnd() {
    const out = endOutcome();
    if (!out) return false;
    const won = out === 'win';
    if (won && !B.selfOver && window.CoaGame && window.CoaGame.battleWin) {
      window.CoaGame.battleWin();      // 내 게임도 끝내고 결과 화면으로
    } else {
      finishBattle(won);
      showTeamResult(won);
    }
    return true;
  }

  function publishOver(st) {
    if (!B.playing) return;
    const won = !!(st && st.won);
    pub({
      t: 'over', pid: B.pid, name: myName(), score: st.score, lines: st.lines, round: st.round,
      won, team: isTeamMode() ? myTeam() : '',
    });
    if (!won) B.selfOver = true;
    const out = endOutcome();
    if (out) {
      finishBattle(out === 'win');
      showTeamResult(out === 'win');
    } else if (isTeamMode()) {
      spectateNotice();   // 팀원이 남아 있으면 응원 화면
    }
  }

  function onOppOver(m) {
    const o = B.others[m.pid];
    if (m && m.won) {
      // 이긴 사람이 '게임 끝'을 알린 것 — 탈락이 아니다 (팀전에서 이긴 팀을 전멸로 오해하지 않게)
      if (o) {
        o.score = Math.max(o.score | 0, m.score | 0);
        updateRailMeta(m.pid);
      }
      return;
    }
    if (o) {
      o.over = true;
      drawOpp(m.pid);
      updateRailMeta(m.pid);
    }
    const ally = sameTeam(m.pid);
    if (isTeamMode()) {
      const left = teamAlive(teamOf(m.pid));
      attackToast('🏁 ' + nameTag(m.pid) + ' 탈락!' +
        (ally ? ' · 우리 팀원이 쓰러졌어요' : (left === 0 ? ' · 상대 팀 전멸!' : '')));
    } else {
      const left = Object.keys(B.others).filter((pid) => !B.others[pid].over);
      attackToast('🏁 ' + nameTag(m.pid) + ' 탈락!' + (left.length ? '' : ' · 내가 마지막!'));
    }
    if (!checkEnd() && B.selfOver && isTeamMode()) spectateNotice();
  }

  function finishBattle(won) {
    if (B.counted) return;
    B.counted = true;
    if (won) B.wins++;
    else B.losses++;
    saveStats();
    renderBattleRecord();
    const toastEl = $('#atk-toast');
    if (toastEl) toastEl.classList.remove('show');
    const ov = $('#overlay');
    if (ov) ov.classList.toggle('battle-over', B.playing || true);
    const el = $('#battle-line');
    if (el) {
      el.hidden = false;
      const teamTxt = isTeamMode() ? TEAM[won ? myTeam() : otherTeam(myTeam())].icon + ' ' + TEAM[won ? myTeam() : otherTeam(myTeam())].name + ' 승리 · ' : '';
      el.textContent = (won ? '🏆 ' : '😢 ') + teamTxt + (won ? '승리!' : '패배') + ' · 전적 ' + B.wins + '승 ' + B.losses + '패';
    }
    if (isTeamMode()) {
      B.teamResult = won ? 'win' : 'lose';
      renderTeamResult();
    }
  }

  /* ═══════════════ 나가기 ═══════════════ */
  function leaveRoom(opts) {
    const o = opts || {};
    if (B.code && B.connected) pub({ t: 'bye', pid: B.pid, name: myName() });
    stopLoops();
    Net.close();
    B.connected = false;
    B.playing = false;
    B.screen = 'idle';
    B.code = null;
    B.rid = null;
    B.host = false;
    B.members = [];
    B.mode = 'ffa';
    B.teams = {};
    B.selfOver = false;
    B.teamResult = null;
    B.counted = false;
    B.lastPub = 0;
    B.findDeadline = 0;
    B.inv = [];
    B.target = null;
    clearRails();
    const tr = $('#team-result');
    if (tr) { tr.hidden = true; tr.innerHTML = ''; }
    renderDock();
    setStatus('idle');
  }

  function backToRoom() {
    if (!B.code) { backToStart(); return; }
    B.playing = false;
    B.selfOver = false;
    B.teamResult = null;
    const tr = $('#team-result');
    if (tr) { tr.hidden = true; tr.innerHTML = ''; }
    clearRails();
    showScreen('room');
    B.screen = 'room';
    renderRoom();
    renderDock();
    if (!B.connected) { reconnect(); }
    else if (B.host) broadcastRoom();
    else joinOnce();
  }

  /* ═══════════════ 이벤트 연결 ═══════════════ */
  function wire() {
    const on = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, fn); };

    $$('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      const mode = b.dataset.mode;
      $$('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
      if (mode === 'battle') openLobby();
    }));

    on('#btn-battle-back', 'click', backToStart);
    on('#btn-battle-create', 'click', createRoom);
    on('#btn-battle-join', 'click', () => joinRoom(($('#join-code') || {}).value));
    const codeInput = $('#join-code');
    if (codeInput) {
      codeInput.addEventListener('input', () => {
        codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 4);
      });
      codeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); joinRoom(codeInput.value); }
        else if (e.key !== 'Tab') e.stopPropagation();
      });
    }
    on('#btn-room-start', 'click', hostStart);
    $$('[data-battle-mode]').forEach((b) => b.addEventListener('click', () => {
      if (B.screen !== 'room') return;
      if (!B.host) { toast('방장이 대전 모드를 골라요 🐾'); return; }
      if (setMode(b.dataset.battleMode)) {
        broadcastRoom();
        toast(modeNote());
      }
    }));
    const rmList = $('#room-members');
    if (rmList) {
      rmList.addEventListener('click', (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('[data-team-pid]') : null;
        if (!btn || B.screen !== 'room' || !isTeamMode()) return;
        const pid = btn.dataset.teamPid;
        if (B.host) {
          if (moveMember(pid)) {
            broadcastRoom();
            const t = teamOf(pid);
            toast(TEAM[t].icon + ' ' + nameOf(pid) + ' → ' + TEAM[t].name);
          }
        } else if (pid === B.pid) {
          pub({ t: 'team', pid: B.pid, name: myName() });
          toast('방장에게 팀을 바꿔 달라고 했어요 🐾');
        }
      });
    }
    $$('.ad-slot').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        fireItem(Number(el.dataset.slot) || 0);
      });
    });
    on('#btn-room-leave', 'click', backToStart);
    on('#btn-room-copy', 'click', async () => {
      try {
        await navigator.clipboard.writeText(String(B.code || ''));
        toast('방 코드 ' + B.code + ' 를 복사했어요');
      } catch (e) {
        toast('방 코드는 ' + B.code + ' 예요');
      }
    });
    on('#btn-battle-name', 'click', () => {
      if (window.CoaMeta && window.CoaMeta.setPlayer) {
        const name = myName();
        toast('이름은 시작 화면에서 바꿀 수 있어요 · 지금은 ' + name);
      }
    });
    const whoBox = document.querySelector('.who[data-who="battle"]');
    if (whoBox) {
      const sync = () => { const el = $('#battle-me'); if (el) el.textContent = myName(); };
      whoBox.addEventListener('click', () => setTimeout(sync, 30));
      whoBox.addEventListener('input', sync);
    }
  }

  /* ═══════════════ 공개 API ═══════════════ */
  window.CoaBattle = {
    ready: true,
    openLobby,
    leaveRoom,
    backToRoom,
    publishState,
    publishOver,
    localAttack,
    grantCard,
    renderDock,
    clearInv,
    fireItem,
    isTeamMode,
    state() {
      return {
        screen: B.screen,
        code: B.code,
        rid: B.rid,
        host: B.host,
        pid: B.pid,
        name: myName(),
        transport: Net.kind,
        url: Net.url,
        status: Net.status,
        connected: B.connected,
        members: B.members.map((m) => ({ pid: m.pid, name: m.name, team: B.teams[m.pid] || '' })),
        others: Object.keys(B.others).map((pid) => ({
          pid, name: B.others[pid].name, score: B.others[pid].score,
          over: B.others[pid].over, cells: (B.others[pid].board || '').replace(/\./g, '').length,
        })),
        wins: B.wins,
        losses: B.losses,
        playing: B.playing,
        inv: B.inv.slice(),
        target: B.target || pickTarget(),
        recv: Object.assign({}, B.recv),
        mode: B.mode,
        teams: Object.assign({}, B.teams),
        myTeam: isTeamMode() ? myTeam() : '',
        lone: isTeamMode() && isLoneTeam(myTeam()),
        teamSizes: isTeamMode() ? { blue: teamSize('blue'), red: teamSize('red') } : null,
        teamAlive: isTeamMode() ? { blue: teamAlive('blue'), red: teamAlive('red') } : null,
        selfOver: B.selfOver,
        teamResult: B.teamResult,
        attackTargets: attackTargets(),
        candidates: opponentPids(true),
      };
    },
    stats() { return { wins: B.wins, losses: B.losses }; },
    _debug: {
      resetRoom() { leaveRoom({ silent: true }); backToStart(); },
      forceLocal() {
        const u = new URL(location.href);
        u.searchParams.set('net', 'local');
        return u.toString();
      },
      setStats(w, l) { B.wins = w | 0; B.losses = l | 0; saveStats(); renderBattleRecord(); },
      setName(n) { B.nameOverride = String(n || '').slice(0, 10); const el = $('#battle-me'); if (el) el.textContent = myName(); return myName(); },
      openLobby,
      createRoom,
      joinRoom,
      hostStart,
      backToStart,
      send(payload) { let o; try { o = JSON.parse(payload); } catch (e) { return false; } if (o && o.t) { onMsg(TOPIC(B.code), payload); return true; } return false; },
      attackSelf(n) { onAttack({ pid: 'test', from: '테스트', n: n | 0 }); },
      itemSelf(kind) { onItemAttack({ pid: 'test', from: '테스트', item: kind }); },
      setInv(list) { B.inv = (list || []).slice(0, B.invMax); renderDock(); return B.inv.slice(); },
      fire(i) { return fireItem(i || 0); },
      grant(kind) { return grantCard(kind); },
      setTarget(pid) { B.target = pid || null; renderDock(); return B.target; },
      setMode(mode) { const ok = setMode(mode); if (B.host) broadcastRoom(); return ok ? B.mode : null; },
      team(pid) { const ok = moveMember(pid || B.pid); if (B.host) broadcastRoom(); return ok ? Object.assign({}, B.teams) : null; },
      simulateOver(pid, name) {
        onOppOver({ t: 'over', pid, name: name || nameOf(pid), score: 0, lines: 0, round: 1, won: false });
        return Object.assign({}, B.teams);
      },
      spectate() { spectateNotice(); return !!B.teamResult; },
      teamAlive() { return { blue: teamAlive('blue'), red: teamAlive('red') }; },
      attackTargets() { return attackTargets(); },
      endOutcome() { return endOutcome(); },
    },
  };

  loadStats();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
  setStatus('idle');
})();
