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

/** Keeps what another app shared, before anything else happens. `src/files/inbox.ts` reads it. */
async function keep(request) {
  const form = await request.formData(), text = (name) => String(form.get(name) ?? '').slice(0, 100000), at = Date.now();
  const files = form.getAll('files').filter((f) => f instanceof File && f.size > 0), words = [text('url'), text('text')].filter(Boolean).join('\n');
  const items = files.length > 0 ? files.map((file) => ({ file })) : words ? [{ text: words, title: text('title') }] : [];
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('plainpage-inbox', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('waiting', { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('waiting', 'readwrite', { durability: 'strict' });
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      items.forEach((item, i) => tx.objectStore('waiting').put({ id: crypto.randomUUID(), at: at + i, ...item }));
    });
  } finally { db.close(); }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share') {
    event.respondWith(keep(event.request).then(() => Response.redirect('/#/shared', 303), () => Response.redirect('/#/shared/lost', 303)));
    return;
  }
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  let path = url.pathname === '/' ? '/index.html' : url.pathname;
  // Netlify serves /ink as well as /ink.html.
  if (event.request.mode === 'navigate' && FILES.includes(`${path}.html`)) path = `${path}.html`;
  if (!FILES.includes(path)) return;
  event.respondWith(
    caches.open(CACHE).then((cache) => cache.match(path)).then((hit) => hit ?? fetch(event.request)),
  );
});
