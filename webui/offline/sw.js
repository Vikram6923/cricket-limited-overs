'use strict';
/* The website without a network: a service worker that keeps the site's own files (pages, engine, data) after the first
   visit and answers from them. What a person saves is not here but in IndexedDB (worker.js).

   scripts/build_web.py writes this file to the site's root with FILES filled in: path -> a hash of what is in it. A kept
   file's key has its hash, so a new build fetches only what changed, a broken-off download goes on where it was, and
   pages that are open keep the build they started with: the new one is used once they are all closed. */
const FILES = {};
const KEPT = 'cricket-site';
const key = path => `${path}?h=${FILES[path]}`;

async function keepAll() {
  const kept = await caches.open(KEPT), had = new Set((await kept.keys()).map(r => new URL(r.url)).map(u => u.pathname + u.search));
  const todo = Object.keys(FILES).filter(p => !had.has(key(p)));
  const one = async () => {
    for (let p; (p = todo.pop());) {
      const r = await fetch(p, {cache: 'no-cache'});        // asks whether the browser's copy is still the site's
      if (!r.ok) throw new Error(`${p}: ${r.status}`);
      await kept.put(key(p), r);
    }
  };
  await Promise.all(Array.from({length: 6}, one));
}
async function dropOld() {
  const kept = await caches.open(KEPT), want = new Set(Object.keys(FILES).map(key));
  for (const r of await kept.keys()) { const u = new URL(r.url); if (!want.has(u.pathname + u.search)) await kept.delete(r); }
}
async function answer(request, path) {
  if (FILES[path]) {
    const r = await (await caches.open(KEPT)).match(key(path));
    return r || fetch(request);                             // the browser threw it away: from the site again
  }
  // a file the site does not have (a person's own looks, captured bowling): "not there", with or without a network
  return fetch(request).catch(() => new Response('', {status: 404}));
}

self.addEventListener('install', e => e.waitUntil(keepAll()));
self.addEventListener('activate', e => e.waitUntil(dropOld().then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  e.respondWith(answer(e.request, u.pathname === '/index.html' ? '/' : u.pathname));
});
