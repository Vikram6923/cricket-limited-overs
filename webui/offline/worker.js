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

/* ───────────── the names a person gave to players (names.js): {id: {name, was}}, kept under a key of its own ───────────── */
const NAMES = 'player_names';
let names = {};
// "id", at most a few plain fields, "name"
const ID_NAME = /"id":"([^"]+)"((?:,"(?!id"|name")\w+":(?:"[^"]*"|null|true|false|-?[\d.]+)){0,3}),"name":"(?:[^"\\]|\\.)*"/g;
const named = t => Object.keys(names).length === 0 || !t ? t : t.replace(ID_NAME, (all, id, between) =>
  Object.hasOwn(names, id) ? `"id":"${id}"${between},"name":${JSON.stringify(names[id].name)}` : all);
/* A data file before the engine reads it. The full name follows some way behind, before the next player's id. */
function renamed(file, bytes) {
  if (!Object.keys(names).length || !/^(ratings_(t20|odi|test)|raw_stats\/test_careers|teams_default)\.json$/.test(file)) return bytes;
  const text = named(new TextDecoder().decode(bytes)).replace(/"id":"([^"]+)"(?:(?!"id":")[^])*?"full_name":"((?:[^"\\]|\\.)*)"/g, (all, id, full) =>
    Object.hasOwn(names, id) && names[id].name !== names[id].was ? all.slice(0, all.length - full.length - 1) + JSON.stringify(names[id].name).slice(1) : all);
  return new TextEncoder().encode(text);
}
async function rename({method, body}) {
  if (method === 'POST') {
    const d = JSON.parse(body), tidy = s => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    const was = names[d.id] ? names[d.id].was : tidy(d.was), name = tidy(d.name) || was;
    if (!d.id || !was) return {status: 400, body: JSON.stringify({error: 'There is no such player.'})};
    if ([...name].length > 30) return {status: 400, body: JSON.stringify({error: 'Give the player a name of at most 30 characters.'})};
    const next = {...names, [d.id]: {name, was}};
    await store.change([['put', NAMES, JSON.stringify(next)]]);
    names = next;
    engine = null; more = false;               // the next call starts one that reads the new names; a run goes on from what is kept
  }
  return {status: 200, body: JSON.stringify({names})};
}

/* ───────────── the engine and its messages, one at a time ───────────── */
let store = null, engine = null, more = false, working = false, queue = Promise.resolve();

async function send(m) {
  const r = JSON.parse(await engine.message(JSON.stringify({...m, now: Date.now() / 1000, tz: -new Date().getTimezoneOffset(), seed: Math.floor(Math.random() * 2 ** 30)})));
  if (r.changes.length) await store.change(r.changes);
  more = r.more;
  return r;
}
async function openKept() {
  store = await openStore().catch(() => memoryStore());
  names = JSON.parse(await store.get(NAMES) || '{}');
}
async function start() {
  engine = await openEngine(renamed);
  const keys = (await store.keys()).filter(k => k !== NAMES), texts = {};
  for (const k of keys.filter(isSmall)) texts[k] = named(await store.get(k));
  await send({op: 'start', keys, texts});
}
/* A crash inside the engine leaves it unusable: a new one starts, without the run that broke it. */
async function broken(err) {
  engine = null; more = false;
  await store.change([['remove', RUN]]).catch(() => {});
  return {status: 500, body: JSON.stringify({error: 'Something went wrong inside the simulator, so this could not be finished. Nothing you saved is affected.', detail: err.message})};
}
async function answer({method, url, body}) {
  if (!store) await openKept();
  if (url === '/api/names') return rename({method, body});
  if (!engine) await start();
  for (;;) {
    const r = await send({op: 'call', method, url, body: body || ''});
    if (r.status) return r;
    const t = await store.get(r.body);           // a career goes on with the new names; a scorecard stays as it was
    await send({op: 'text', key: r.body, text: /\/(career|player)\.json$/.test(r.body) ? named(t) : t});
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
