'use strict';
/* No server: the calls the pages make to /api/ go to a web worker that has the engine in it (worker.js). The build
   for the web and phones (scripts/build_web.py) puts this script before the others; the Python server never sends it. */
(() => {
  const worker = new Worker('/ui/offline/worker.js'), waiting = new Map(), real = window.fetch.bind(window);
  let n = 0;
  worker.onmessage = e => {
    const {id, status, body} = e.data;
    waiting.get(id)(new Response(body, {status, headers: {'Content-Type': 'application/json'}}));
    waiting.delete(id);
  };
  worker.onerror = e => {
    e.preventDefault();
    for (const [id, ok] of waiting) { ok(new Response(JSON.stringify({error: 'The simulator could not be loaded.'}), {status: 503})); waiting.delete(id); }
  };
  window.fetch = (url, opt = {}) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return real(url, opt);
    return new Promise(ok => {
      waiting.set(++n, ok);
      worker.postMessage({id: n, url, method: opt.method || 'GET', body: opt.body});
    });
  };
  // ask the browser not to clear what a person has saved when it is short of space
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
})();
