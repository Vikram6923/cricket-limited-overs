'use strict';
/* No server: the calls the pages make to /api/ go to a web worker that has the engine in it (worker.js). The build
   for the web and phones (scripts/build_web.py) puts this script before the others; the Python server never sends it. */
(() => {
  const worker = new Worker('/ui/offline/worker.js'), waiting = new Map(), real = window.fetch.bind(window);
  let n = 0, kept = false;
  // the site's files are kept for when there is no network (sw.js), once the engine has its own: they are then the
  // browser's already. Only https and this computer may; without it the site works as before, with a network.
  // The Android app (android/) has them all in itself.
  const keep = () => {
    if (kept || !navigator.serviceWorker || location.hostname === 'appassets.androidplatform.net') return;
    kept = true;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  };
  worker.onmessage = e => {
    const {id, status, body} = e.data;
    if (status === 200) keep();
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
  /* The Back button of the Android app: close what is open, else a step towards the home page. False: nothing to go back
     from, so the app is left. A match that is on waits, as with the page's own links. */
  window.appBack = () => {
    if (sheetOpen()) { closeSheet(); return true; }
    if (document.body.classList.contains('b3-maxed')) { document.querySelector('.b3-max .b3-full').click(); return true; }
    const view = document.body.dataset.view || 'v-home';
    if (view === 'v-look') { $('lk-back').click(); return true; }
    if (view === 'v-home') return false;
    navTo('home');
    return true;
  };
  // ask the browser not to clear what a person has saved when it is short of space
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
})();
