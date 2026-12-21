/* ============================================================
   ☁️ 가족 랭킹 동기화 — Firebase Realtime Database `/hub/royalRank`
   -------------------------------------------------------------
   왜 필요한가: 예전 랭킹은 이 폰의 localStorage 에만 쌓여서
   "가족 랭킹인데 내 기록만 보이는" 문제가 있었어요 (v1.7.30 수정).

   · 가족 앱(송이쭈니)이 이미 쓰는 Firebase 주소의 /hub 아래
     `royalRank/{기록id}` 에 점수를 올리고, 모든 폰이 같은 곳을 읽어요.
   · 부모 앱이 통째로 덮어쓰는 `/hub/games/{사람}` 노드와 섞이지 않도록
     앱이 건드리지 않는 별도 노드를 씁니다.
   · 인터넷이 없거나 서버가 막혀 있으면 마지막으로 받아 둔 가족 기록을
     캐시에서 보여 주고, 이 폰 기록만으로도 랭킹은 그대로 동작해요.
   ============================================================ */
(function () {
  'use strict';

  var DEFAULT_HUB = 'https://somjjuni-default-rtdb.asia-southeast1.firebasedatabase.app';
  var PERSONAL_KEY = 'familyApp.personal.v1';
  var CACHE_KEY = 'coa-royal-family-rank-v1';
  var PATH = '/hub/royalRank';
  var TTL_MS = 25000;          /* 같은 화면에서 너무 자주 부르지 않게 */
  var MAX_KEEP = 40;           /* /hub/royalRank 에 남겨 둘 최대 기록 수 (앱이 시작할 때 받는 양을 가볍게) */
  var PRUNE_BATCH = 8;
  var PENDING_KEY = 'coa-royal-pending-v1';   /* 인터넷이 끊겨 못 올린 판 기록 (v1.7.47) */

  /* 🔐 Firebase 익명 인증 (v1.7.51)
     부모 앱(솜이쭈니)과 같은 localStorage 키 'somjjuni_fb_auth' 를 나눠 써요.
     부모 앱이 이미 받아 둔 idToken 이 유효하면 그대로 쓰고, 없거나 만료 5분 전이면
     Auth REST API 로 갱신하거나 새로 가입해 같은 키에 저장해요. */
  var FB_API_KEY = 'AIzaSyA58mgGKJS6EFwRUYCmaW_4SLj_UQz7-dM';
  var FB_AUTH_KEY = 'somjjuni_fb_auth';
  var FB_AUTH_MARGIN_MS = 5 * 60 * 1000;
  var authInflight = null;
  var authRefreshToken = '';

  function isRtdbUrl(url) {
    var s = String(url || '');
    var host = '';
    try { host = new URL(s, location.href).hostname; }
    catch (e) {
      var m = s.match(/^https?:\/\/([^\/?#]+)/i);
      host = m ? String(m[1]).split(':')[0] : '';
    }
    return /(^|\.)firebasedatabase\.app$/i.test(host) || /\.firebaseio\.com$/i.test(host);
  }
  function authRead() {
    try {
      var j = JSON.parse(localStorage.getItem(FB_AUTH_KEY) || 'null');
      if (j && typeof j.idToken === 'string' && j.idToken) {
        return {
          idToken: j.idToken,
          refreshToken: String(j.refreshToken || ''),
          expiresAt: Number(j.expiresAt) || 0
        };
      }
    } catch (e) { /* noop */ }
    return null;
  }
  function authSave(idToken, refreshToken, expiresIn) {
    var sec = Number(expiresIn) || 3600;
    var expiresAt = Date.now() + sec * 1000;
    if (refreshToken) authRefreshToken = String(refreshToken);
    try {
      localStorage.setItem(FB_AUTH_KEY, JSON.stringify({
        idToken: String(idToken),
        refreshToken: String(refreshToken || authRefreshToken || ''),
        expiresAt: expiresAt
      }));
    } catch (e) { /* noop */ }
    return String(idToken);
  }
  function authSignUp() {
    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + encodeURIComponent(FB_API_KEY), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnSecureToken: true })
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j || !j.idToken) throw new Error('signUp HTTP ' + r.status);
        return { idToken: j.idToken, refreshToken: j.refreshToken || '', expiresIn: j.expiresIn };
      });
    });
  }
  function authRefresh(rt) {
    return fetch('https://securetoken.googleapis.com/v1/token?key=' + encodeURIComponent(FB_API_KEY), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(rt)
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j || !j.id_token) throw new Error('refresh HTTP ' + r.status);
        return { idToken: j.id_token, refreshToken: j.refresh_token || rt, expiresIn: j.expires_in };
      });
    });
  }
  function fbToken(force) {
    var saved = authRead();
    var now = Date.now();
    if (!force && saved && saved.idToken && saved.expiresAt - now > FB_AUTH_MARGIN_MS) {
      authRefreshToken = saved.refreshToken || '';
      return Promise.resolve(saved.idToken);
    }
    if (authInflight) return authInflight;
    var rt = (saved && saved.refreshToken) || authRefreshToken || '';
    var p = rt ? authRefresh(rt).catch(function () { return authSignUp(); }) : authSignUp();
    authInflight = p.then(function (res) {
      authInflight = null;
      return authSave(res.idToken, res.refreshToken, res.expiresIn);
    }, function (err) {
      authInflight = null;
      throw err;
    });
    return authInflight;
  }
  function fbTokenAfterFail(failedToken) {
    var saved = authRead();
    if (saved && saved.idToken && saved.idToken !== failedToken && saved.expiresAt - Date.now() > FB_AUTH_MARGIN_MS) {
      return Promise.resolve(saved.idToken);
    }
    return fbToken(true);
  }
  function authUrl(url, token) {
    var u = String(url || '');
    if (!isRtdbUrl(u)) return u;
    var tk = token || '';
    if (!tk) { var saved = authRead(); tk = (saved && saved.idToken) || ''; }
    if (!tk) return u;
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'auth=' + encodeURIComponent(tk);
  }
  function authFetch(url, opts) {
    var o = opts || {};
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
    if (!isRtdbUrl(url)) return fetch(url, o);
    var saved = authRead();
    var ready = (saved && saved.idToken && saved.expiresAt - Date.now() > FB_AUTH_MARGIN_MS) ? saved.idToken : '';
    function once(tk) {
      return fetch(authUrl(url, tk), o).then(function (r) {
        if (!r || (r.status !== 401 && r.status !== 403)) return r;
        return fbTokenAfterFail(tk).then(function (tk2) {
          return fetch(authUrl(url, tk2), o);
        }).catch(function () { return r; });
      });
    }
    if (ready) {
      authRefreshToken = saved.refreshToken || '';
      return once(ready);
    }
    return fbToken(false).catch(function () { return ''; }).then(once);
  }

  var entries = {};            /* id -> { id, name, score, date, ts, at, mid } */
  var pending = {};            /* id -> 못 올린 기록 body (같은 id 는 점수가 큰 쪽만) */
  var flushing = false;
  var state = 'idle';          /* idle | loading | ok | off | local */
  var lastAt = 0;
  var inflight = null;
  var listeners = [];

  function qs(key) {
    try { return new URLSearchParams(location.search).get(key); } catch (e) { return null; }
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  /** 가족 Firebase 주소 — QA·관리용 ?hub= 로 바꿀 수 있어요 */
  function hubBase() {
    var q = qs('hub');
    if (q === 'off' || q === 'none' || q === '0') return '';
    if (q && /^https?:\/\//i.test(q)) return q.replace(/\/+$/, '');
    try {
      var p = JSON.parse(localStorage.getItem(PERSONAL_KEY) || 'null');
      var url = p && typeof p.chatUrl === 'string' ? p.chatUrl.trim() : '';
      if (/^https?:\/\//i.test(url)) return url.replace(/\/+$/, '');
    } catch (e) { /* noop */ }
    return DEFAULT_HUB;
  }
  function endpoint() {
    var base = hubBase();
    if (!base) return '';
    return base + PATH + '.json';
  }
  function entryUrl(id) {
    var base = hubBase();
    if (!base || !id) return '';
    return base + PATH + '/' + encodeURIComponent(id) + '.json';
  }

  function clean(name) { return String(name || '').replace(/[<>&"]/g, '').trim().slice(0, 8); }
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function normalize(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach(function (id) {
      var e = raw[id];
      if (!e || typeof e !== 'object') return;
      var score = Math.max(0, Math.round(num(e.score)));
      if (!score) return;
      var safeId = String(e.id || id).slice(0, 40);
      if (!/^[A-Za-z0-9_-]+$/.test(safeId)) return;
      out[safeId] = {
        id: safeId,
        name: clean(e.name) || '이름없음',
        score: score,
        date: typeof e.date === 'string' ? e.date.slice(0, 10) : todayKey(),
        ts: num(e.ts) || num(e.at) || 0,
        at: num(e.at) || num(e.ts) || 0,
        mid: typeof e.mid === 'string' ? e.mid.slice(0, 12) : ''
      };
    });
    return out;
  }

  function loadCache() {
    try {
      var raw = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return;
      entries = normalize(raw.list);
      lastAt = num(raw.at) || 0;
    } catch (e) { /* noop */ }
  }
  function saveCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: lastAt, list: entries }));
    } catch (e) { /* noop */ }
  }

  function loadPending() {
    try {
      var raw = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        Object.keys(raw).forEach(function (id) {
          var e = raw[id];
          if (e && typeof e === 'object' && e.id === id) pending[id] = e;
        });
      }
    } catch (e) { /* noop */ }
  }
  function savePending() {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(pending)); } catch (e) { /* noop */ }
  }
  function queuePending(body) {
    if (!body || !body.id) return;
    var cur = pending[body.id];
    /* 같은 판을 다시 올리면 점수가 큰 쪽을 남긴다 (닫을 때 점수가 더 높을 수 있어요) */
    if (!cur || num(body.score) >= num(cur.score)) pending[body.id] = body;
    savePending();
  }

  function notify() {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](api.top(10), state); } catch (e) { /* noop */ }
    }
  }

  function mergeList(list) {
    var changed = false;
    Object.keys(list).forEach(function (id) {
      var cur = entries[id];
      var next = list[id];
      if (!cur || next.score > cur.score || (next.score === cur.score && next.at > (cur.at || 0))) {
        entries[id] = next;
        changed = true;
      }
    });
    return changed;
  }

  function fetchJson(url, opts) {
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
    return authFetch(url, opts).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  /**
   * 서버 노드가 너무 커지지 않게 아래쪽 기록을 정리한다.
   * (부모 앱이 /hub.json 을 통째로 받아 가므로 이 노드도 가볍게 유지)
   */
  function pruneNode(list) {
    var ids = Object.keys(list);
    if (ids.length <= MAX_KEEP) return;
    var rows = ids.map(function (id) { return list[id]; }).sort(function (a, b) {
      return a.score - b.score || (a.ts || 0) - (b.ts || 0);   /* 낮은 점수·오래된 기록부터 */
    });
    var drop = rows.slice(0, Math.min(PRUNE_BATCH, ids.length - MAX_KEEP));
    drop.forEach(function (e) {
      var u = entryUrl(e.id);
      if (!u) return;
      delete entries[e.id];
      fetchJson(u, { method: 'DELETE' }).catch(function () { /* noop */ });
    });
  }

  /** 서버에서 가족 기록을 받아 온다 (실패하면 조용히 로컬 기록으로 계속) */
  function sync(force) {
    var url = endpoint();
    if (!url) { state = 'local'; notify(); return Promise.resolve(api.top(10)); }
    var now = Date.now();
    if (!force && state === 'ok' && now - lastAt < TTL_MS) return Promise.resolve(api.top(10));
    if (inflight) return inflight;
    state = 'loading';
    notify();
    inflight = fetchJson(url, { cache: 'no-store' }).then(function (data) {
      var list = normalize(data);
      var changed = mergeList(list);
      pruneNode(list);
      lastAt = Date.now();
      state = 'ok';
      saveCache();
      notify();
      if (changed) {
        try { window.dispatchEvent(new CustomEvent('coa:ranking-updated')); } catch (e) { /* noop */ }
      }
      /* 인터넷이 돌아왔을 때: 못 올렸던 판 기록을 다시 올린다 (v1.7.47) */
      flushPending();
      return api.top(10);
    }).catch(function () {
      state = lastAt ? 'ok' : 'off';
      notify();
      return api.top(10);
    }).then(function (out) {
      inflight = null;
      return out;
    });
    return inflight;
  }

  /** 이번 기록을 가족 서버에 올린다 (실패해도 이 폰 랭킹은 그대로) */
  function payload(entry) {
    return {
      id: String(entry.id).slice(0, 40),
      name: clean(entry.name),
      score: Math.max(0, Math.round(num(entry.score))),
      date: entry.date || todayKey(),
      ts: num(entry.ts) || Date.now(),
      at: Date.now(),
      mid: (api.memberOf(entry.name) || '')
    };
  }

  /**
   * 한 기록 body 를 `/hub/royalRank/{id}` 에 그대로 덮어쓴다 (같은 id → 같은 행)
   * · opts.keepalive 면 닫히는 중에도 요청이 살아남도록 keepalive 로 보낸다.
   */
  function putBody(body, opts) {
    var url = entryUrl(body.id);
    if (!url) return Promise.resolve(false);
    var live = !!(opts && opts.keepalive);
    return fetchJson(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: live
    }).then(function () {
      state = 'ok';
      if (pending[body.id]) { delete pending[body.id]; savePending(); }
      return true;
    }).catch(function () {
      /* 못 올렸으면 다음 기회(인터넷 복구·다음 판)에 다시 올린다 */
      if (!live) queuePending(body);
      if (state !== 'ok') state = state === 'loading' ? 'off' : state;
      return false;
    });
  }

  /** 못 올렸던 기록을 다시 올린다 (성공한 것만 지움) */
  function flushPending() {
    if (flushing) return Promise.resolve();
    var ids = Object.keys(pending);
    if (!ids.length) return Promise.resolve();
    flushing = true;
    var chain = Promise.resolve();
    ids.forEach(function (id) {
      chain = chain.then(function () {
        var body = pending[id];
        if (!body) return null;
        return putBody(body, null);
      });
    });
    return chain.then(function () { flushing = false; }, function () { flushing = false; });
  }

  /** 이번 기록을 가족 서버에 올린다 (실패해도 이 폰 랭킹은 그대로) */
  function push(entry, opts) {
    if (!entry || !entry.id) return Promise.resolve(false);
    var body = payload(entry);
    entries[body.id] = {
      id: body.id, name: body.name || '이름없음', score: body.score,
      date: body.date, ts: body.ts, at: body.at, mid: body.mid
    };
    saveCache();
    return putBody(body, opts).then(function (ok) {
      if (!ok) return false;
      /* 닫히는 중(keepalive)·조용한 갱신(quiet)에는 다시 받아 오지 않는다 */
      if (opts && (opts.keepalive || opts.quiet)) return true;
      return sync(true).then(function () { return true; });
    });
  }

  var WHO = { '아빠': 'dad', '엄마': 'mom', '솜이': 'somi', '주니': 'jjuni', '쭈니': 'jjuni' };
  var EMOJI = { dad: '🧑🏻', mom: '👩🏻', somi: '👧🏻', jjuni: '🧒🏻' };

  function memberOf(name) {
    var n = clean(name);
    if (/아빠|록이|대장/.test(n)) return 'dad';
    if (/엄마/.test(n)) return 'mom';
    if (/솜이/.test(n)) return 'somi';
    if (/쭈니|주니/.test(n)) return 'jjuni';
    return WHO[n] || '';
  }

  var api = {
    /** sync(force?) — 가족 기록 받아 오기 */
    sync: sync,
    /** push(entry, opts) — 한 판 기록 올리기 (opts.keepalive: 닫히는 중에도 전송) */
    push: push,
    /** 못 올린 기록 다시 올리기 */
    flush: flushPending,
    /** top(n) — 이 폰 + 가족 서버 기록을 합친 Top n */
    top: function (n) {
      var list = Object.keys(entries).map(function (k) { return entries[k]; });
      return list.sort(function (a, b) {
        return b.score - a.score || (a.ts || 0) - (b.ts || 0);
      }).slice(0, n || 10);
    },
    /** 이 폰 기록과 합칠 때 같은 id 는 한 번만 (ranking.js 가 사용) */
    all: function () { return Object.keys(entries).map(function (k) { return entries[k]; }); },
    memberOf: memberOf,
    emoji: function (name) { return EMOJI[memberOf(name)] || ''; },
    state: function () { return state; },
    lastAt: function () { return lastAt; },
    count: function () { return Object.keys(entries).length; },
    /** 화면이 열려 있는 동안 다시 그리기 */
    onUpdate: function (fn) { if (typeof fn === 'function') listeners.push(fn); },
    url: function () { return endpoint(); },
    /* 테스트용 */
    _reset: function () { entries = {}; lastAt = 0; state = 'idle'; },
    _put: function (list) { return mergeList(normalize(list)); }
  };

  loadCache();
  loadPending();
  /* 인터넷이 돌아오면 못 올린 판 기록을 다시 올린다 */
  try {
    window.addEventListener('online', function () { flushPending(); });
  } catch (e) { /* noop */ }
  window.FamilyRank = api;
})();
