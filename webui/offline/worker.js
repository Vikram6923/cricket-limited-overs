'use strict';
/* The server's place when there is none: a web worker that runs the engine (engine.js) and keeps a person's files
   (teams, results, saved runs, the run that is on) in the browser's IndexedDB.

   In: {id, method, url, body}. Out: {id, status, body}, body a JSON text, as the server would send. The messages
   between here and the engine are described in rust/cricket-app/src/shelf.rs. */
importScripts('engine.js');

/* ───────────── what is kept: key -> text, in one IndexedDB table (in memory where a browser refuses that) ───────────── */
const under = p => IDBKeyRange.bound(p, p + '\uffff');
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const isSmall = k => !k.includes('/') || k.endsWith('/meta.json');      // cricket_app::small: the engine holds these
const RUN = 'running';                                                 // the run that is on: running.json, running_answers.json

async function openStore() {
  const open = indexedDB.open('cricket', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('kept');
  const db = await done(open);
  const table = mode => db.transaction('kept', mode).objectStore('kept');
  return {
    keys: () => done(table('readonly').getAllKeys()),
    get: k => done(table('readonly').get(k)),
    change(list) {                         // one transaction: all of it or nothing
      const t = table('readwrite');
      for (const [what, a, b] of list) {
        if (what === 'put') t.put(b, a);
        else if (what === 'remove') t.delete(under(a));
        else t.openCursor(under(a)).onsuccess = e => {
          const c = e.target.result;
          if (c) { t.put(c.value, b + c.key.slice(a.length)); c.continue(); }
        };
      }
      return new Promise((ok, no) => { t.transaction.oncomplete = ok; t.transaction.onerror = t.transaction.onabort = () => no(t.transaction.error); });
    }};
}
function memoryStore() {
  const m = new Map();
  return {
    keys: async () => [...m.keys()],
    get: async k => m.get(k),
    async change(list) {
      for (const [what, a, b] of list) {
        const some = [...m.keys()].filter(k => k.startsWith(a));
        if (what === 'put') m.set(a, b);
        else if (what === 'remove') some.forEach(k => m.delete(k));
        else some.forEach(k => m.set(b + k.slice(a.length), m.get(k)));
      }
    }};
}

/* ───────────── the engine and its messages, one at a time ───────────── */
let store = null, engine = null, more = false, working = false, queue = Promise.resolve();

async function send(m) {
  const r = JSON.parse(await engine.message(JSON.stringify({...m, now: Date.now() / 1000, tz: -new Date().getTimezoneOffset(), seed: Math.floor(Math.random() * 2 ** 30)})));
  if (r.changes.length) await store.change(r.changes);
  more = r.more;
  return r;
}
async function start() {
  store = store || await openStore().catch(() => memoryStore());
  engine = await openEngine();
  const keys = await store.keys(), texts = {};
  for (const k of keys.filter(isSmall)) texts[k] = await store.get(k);
  await send({op: 'start', keys, texts});
}
/* A crash inside the engine leaves it unusable: a new one starts, without the run that broke it. */
async function broken(err) {
  engine = null; more = false;
  await store.change([['remove', RUN]]).catch(() => {});
  return {status: 500, body: JSON.stringify({error: 'Something went wrong inside the simulator, so this could not be finished. Nothing you saved is affected.', detail: err.message})};
}
async function answer({method, url, body}) {
  if (!engine) await start();
  for (;;) {
    const r = await send({op: 'call', method, url, body: body || ''});
    if (r.status) return r;
    await send({op: 'text', key: r.body, text: await store.get(r.body)});
  }
}
const next = f => (queue = queue.then(f, f));

/* The run goes on between the calls: a match or a question at a time, so a call waits a match at most. */
function work() {
  if (working || !more) return;
  working = true;
  const step = () => next(async () => {
    try { if (more) await send({op: 'work'}); } catch (e) { await broken(e); }
    if (more) setTimeout(step, 0); else working = false;
  });
  step();
}

onmessage = e => next(async () => {
  let r;
  try { r = await answer(e.data); }
  catch (err) { r = store ? await broken(err) : {status: 503, body: JSON.stringify({error: 'The simulator could not be loaded. Check your connection and try again.'})}; }
  postMessage({id: e.data.id, status: r.status, body: r.body});
  work();
});
