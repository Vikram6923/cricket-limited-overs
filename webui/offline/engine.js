'use strict';
/* The engine in the worker: cricket.wasm (rust/cricket-wasm) and the data files it reads. openEngine(change) gives
   {message(text) -> text}; change(name, bytes) has each data file before the engine does. (scripts/offline_bridge.py serves another engine.js in its place, for trying the pages
   without WebAssembly.) */

async function openEngine(change = (name, bytes) => bytes) {
  const bytes = async u => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.arrayBuffer(); };
  // what every run needs, fetched side by side; the rest when it is first read
  const files = new Map();
  const list = JSON.parse(new TextDecoder().decode(await bytes('/data/files.json')));
  const [code] = await Promise.all([bytes('/cricket.wasm'), ...list.map(async f => files.set(f, new Uint8Array(await bytes('/data/' + f))))]);
  const now = name => {                    // a data file, at once: the engine reads in the middle of its work
    const had = files.get(name);
    if (had) { files.delete(name); return had; }
    const x = new XMLHttpRequest();
    x.open('GET', '/data/' + name, false);
    x.responseType = 'arraybuffer';
    try { x.send(); } catch (err) { if (list.includes(name)) throw err; return null; }     // no network: not there
    return x.status === 200 ? new Uint8Array(x.response) : null;
  };
  let e, file = null, said = '';
  const text = (p, n) => new TextDecoder().decode(new Uint8Array(e.memory.buffer, p, n));
  const host = {
    size: (p, n) => { const name = text(p, n), had = now(name); file = had && change(name, had); return file ? file.length : -1; },
    read: to => { new Uint8Array(e.memory.buffer).set(file, to); file = null; },
    log: (p, n) => { said = text(p, n); console.error(said); }};
  e = (await WebAssembly.instantiate(code, {host})).instance.exports;
  return {
    message(m) {
      const b = new TextEncoder().encode(m);
      said = '';
      try {
        const p = e.room(b.length);        // first: making room may move the memory
        new Uint8Array(e.memory.buffer).set(b, p);
        const a = e.message();
        return text(a >>> 0, e.answer_len());
      } catch (err) { throw new Error(said || String(err)); }
    }};
}
