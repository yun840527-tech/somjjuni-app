/* 솜이쭈니 PWA 서비스 워커
   - 네트워크 우선(pass-through): 항상 최신 index.html을 받아오고,
     인터넷이 끊겼을 때만 마지막으로 받아 둔 사본을 보여줘요.
   - Chrome의 "설치" 버튼은 fetch 핸들러가 있는 서비스 워커가 있어야 떠요. */
const CACHE = 'somjjuni-v19';  /* 1.7.22 — 🌧️ 퀴즈 레인 추가 · 영어·일본어·중국어·독일어·한국어 5개 언어 + 수학 바로 고르기 · 코아 킹덤 미션 칩 한 줄 */

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; /* 가족 공유(GitHub)·날씨 같은 외부 요청은 그대로 */

  event.respondWith((async () => {
    try {
      const fresh = await fetch(req, { cache: 'no-cache' });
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
