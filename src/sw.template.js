// Filled in by vite.config.ts. Caches the app shell only: never notes, tokens or Google replies.
const VERSION = __VERSION__;
const FILES = __FILES__;
const CACHE = `shell-${VERSION}`;

async function save(cache, url) {
  const reply = await fetch(url, { cache: 'reload' });
  if (!reply.ok) throw new Error(`${url} replied ${reply.status}`);
  // Browsers refuse a stored redirect as a page, so keep only its contents.
  const { status, headers } = reply;
  await cache.put(url, reply.redirected ? new Response(await reply.blob(), { status, headers }) : reply);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(FILES.map((url) => save(cache, url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  let path = url.pathname === '/' ? '/index.html' : url.pathname;
  // Netlify serves /ink as well as /ink.html.
  if (event.request.mode === 'navigate' && FILES.includes(`${path}.html`)) path = `${path}.html`;
  if (!FILES.includes(path)) return;
  event.respondWith(
    caches.open(CACHE).then((cache) => cache.match(path)).then((hit) => hit ?? fetch(event.request)),
  );
});
