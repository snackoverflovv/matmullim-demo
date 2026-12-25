// 맞물림 오프라인 캐시: 한 번 연 화면·예시 문서는 망이 끊겨도 다시 열린다.
// 문서 파일(사용자가 올린 것)은 브라우저 메모리에서만 다루므로 여기 들어오지 않는다.
const PREFIX = 'matmullim:' + self.registration.scope + ':';
const CACHE = PREFIX + 'v14';
// 빌드 때 vite.config.ts가 화면 조각(js·css) 목록을 채운다. 오프라인에서도 다른 화면으로 넘어갈 수 있게
const PRECACHE = [/*__ASSETS__*/];
const BASE = new URL('./', self.location).pathname;
const CORE = [...PRECACHE, '', 'index.html', 'manifest.webmanifest', 'brand/mark-64.png', 'samples/v2/index.json', 'samples/v2/정보_2학년_2학기_점검전.hwpx', 'samples/v2/전과목_2학년_2학기.hwpx', 'samples/v2/정보_2학년_2학기_수정본.hwpx'].map((p) => BASE + p);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE.map((u) => encodeURI(u)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  // 화면(HTML)은 새것 먼저, 안 되면 저장본
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(BASE + 'index.html', copy));
          return res;
        })
        .catch(() => caches.match(BASE + 'index.html', { cacheName: CACHE })),
    );
    return;
  }
  // 나머지(스크립트·글꼴·예시 문서)는 저장본 먼저, 없으면 받아서 저장
  e.respondWith(
    caches.match(req, { cacheName: CACHE }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
