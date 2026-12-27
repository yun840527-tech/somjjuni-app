/* 솜이쭈니 PWA 서비스 워커
   - 네트워크 우선(pass-through): 항상 최신 index.html을 받아오고,
     인터넷이 끊겼을 때만 마지막으로 받아 둔 사본을 보여줘요.
   - Chrome의 "설치" 버튼은 fetch 핸들러가 있는 서비스 워커가 있어야 떠요. */
const CACHE = 'somjjuni-v54';  /* 1.7.57 — 📚 코아월드 5주차(2026-12-28) 영어 퀴즈 반영 (블럭 1,645 · 스터디 1,377 · 킹덤 1,159) */

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    /* v1.7.55 — 새 워커가 활성화되면 열려 있는 화면이 스스로 새로고침할 수 있게 알려요 */
    try {
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      list.forEach((c) => { try { c.postMessage({ type: 'SW_UPDATED', version: CACHE }); } catch (e) { } });
    } catch (e) { }
  })());
});

/* v1.7.55 — 화면(HTML) 요청인지: 주소 이동(navigate), text/html 요청, / 또는 /index.html 경로 */
function isHtmlNavigation(req, url) {
  if (req.mode === 'navigate') return true;
  const accept = req.headers.get('accept') || '';
  if (accept.indexOf('text/html') !== -1) return true;
  const p = url.pathname;
  return p.endsWith('/') || p.endsWith('/index.html');
}

/* v1.7.55 — 화면이 controllerchange 때 새 버전 이름을 물어보면 답해요 */
self.addEventListener('message', (event) => {
  const d = event.data;
  if (d && d.type === 'GET_VERSION') {
    const reply = event.ports && event.ports[0];
    if (reply) { try { reply.postMessage({ type: 'SW_VERSION', version: CACHE }); } catch (e) { } }
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; /* 가족 공유(GitHub)·날씨 같은 외부 요청은 그대로 */

  /* 🎯 종목필터 데이터 — 이 파일만은 캐시를 절대 먼저 보지 않아요(항상 최신 JSON).
     네트워크가 끊겼을 때만 마지막으로 받아 둔 사본을 보여 줍니다. */
  if (url.pathname.endsWith('/stock-filter-data.json') || url.pathname.endsWith('stock-filter-data.json')) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req, { cache: 'no-store' });
        if (fresh && fresh.ok) {
          const copy = fresh.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => { });
        }
        return fresh;
      } catch (e) {
        const hit = await caches.match(req);
        if (hit) return hit;
        return new Response('{"error":"offline"}', { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
      }
    })());
    return;
  }

  const htmlNav = isHtmlNavigation(req, url);

  event.respondWith((async () => {
    try {
      let fresh;
      if (htmlNav) {
        /* v1.7.55 — 화면(HTML)은 GitHub Pages의 max-age=600 브라우저 캐시를 건너뛰고 늘 새로 받아요 */
        try {
          fresh = await fetch(req, { cache: 'no-store' });
        } catch (e) {
          /* 주소 이동 요청에 옵션을 못 붙이는 브라우저는 같은 주소로 새 Request를 만들어 요청해요 */
          fresh = await fetch(new Request(req.url, { cache: 'no-store', credentials: 'same-origin', headers: { 'accept': 'text/html' } }));
        }
      } else {
        fresh = await fetch(req, { cache: 'no-cache' });
      }
      if (fresh && fresh.ok) {
        const copy = fresh.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => { });
      }
      return fresh;
    } catch (e) {
      const hit = await caches.match(req);
      if (hit) return hit;
      const shell = await caches.match('./index.html');
      if (shell) return shell;
      return new Response('오프라인이에요', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
