'use strict';
/* The service worker scripts/build_web.py writes, in Node (tests/test_offline_web.py): the browser's cache is a Map and
   the site a folder that can be unplugged. Prints "ok" and what it checked, or fails. */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const [, , site] = process.argv, SITE = 'https://cricket.test';

let online = true, breakAt = null, fetched = [];
const store = new Map();                                    // key -> the text of an answer
const urlOf = r => new URL(typeof r === 'string' ? r : r.url, SITE);
const cache = {
  keys: async () => [...store.keys()].map(url => ({url})),
  match: async k => store.has(urlOf(k).href) ? new Response(store.get(urlOf(k).href)) : undefined,
  put: async (k, r) => { store.set(urlOf(k).href, await r.text()); },
  delete: async k => store.delete(urlOf(k).href)};
async function net(r) {
  const p = urlOf(r).pathname;
  if (!online || p === breakAt) throw new TypeError('Failed to fetch');
  fetched.push(p);
  const f = path.join(site, p === '/' ? 'index.html' : p);
  return fs.existsSync(f) ? new Response(fs.readFileSync(f, 'latin1')) : new Response('', {status: 404});
}
function open(code) {                                       // a service worker of a build
  const on = {}, self = {addEventListener: (k, f) => { on[k] = f; }, location: new URL('/sw.js', SITE), clients: {claim: async () => {}}};
  vm.runInNewContext(code, {self, caches: {open: async () => cache}, fetch: net, Response, URL, Set, Promise, Error, Array, Object});
  const wait = async k => { let p; on[k]({waitUntil: x => { p = x; }}); await p; };
  return {
    install: () => wait('install'), activate: () => wait('activate'),
    async get(url, method = 'GET') {
      let p = null;
      on.fetch({request: {url: new URL(url, SITE).href, method}, respondWith: x => { p = x; }});
      return p && await p;
    }};
}

(async () => {
  const code = fs.readFileSync(path.join(site, 'sw.js'), 'utf8'), page = fs.readFileSync(path.join(site, 'index.html'), 'latin1');
  const all = [];
  (function walk(d) { for (const f of fs.readdirSync(d, {withFileTypes: true})) f.isDirectory() ? walk(path.join(d, f.name)) : all.push('/' + path.relative(site, path.join(d, f.name)).replace(/\\/g, '/')); })(site);
  const files = all.filter(f => f !== '/sw.js').map(f => f === '/index.html' ? '/' : f).sort();

  // a first visit that breaks off keeps what it had, and the next goes on from there
  const one = open(code);
  breakAt = '/data/files.json';
  await assert.rejects(one.install());
  await new Promise(r => setTimeout(r, 200));
  breakAt = null;
  const had = store.size;
  fetched = [];
  await one.install();
  assert.ok(had > 0 && fetched.length === files.length - had, `${had} kept, ${fetched.length} more of ${files.length}`);
  await one.activate();
  assert.strictEqual(store.size, files.length);

  // no network: every file of the site is there, whatever comes after the "?"; one it never had is "not there"
  online = false;
  for (const f of files) assert.strictEqual((await one.get(f)).status, 200, f);
  assert.strictEqual(await (await one.get('/?from=home')).text(), page);
  assert.strictEqual(await (await one.get('/index.html')).text(), page);
  assert.strictEqual((await one.get('/data/looks.json')).status, 404);
  // another site's and other methods are not its business
  assert.strictEqual(await one.get('https://elsewhere.test/x'), null);
  assert.strictEqual(await one.get('/', 'POST'), null);

  // the next build: only the page changed. Pages that are open keep theirs until the new one takes over
  online = true;
  fetched = [];
  fs.writeFileSync(path.join(site, 'index.html'), 'the new page', 'latin1');
  const two = open(code.replace(/^ "\/": "\w+"/m, ' "/": "0123456789ab"'));
  await two.install();
  assert.deepStrictEqual(fetched, ['/']);
  assert.strictEqual(await (await one.get('/')).text(), page);
  await two.activate();
  assert.strictEqual(await (await two.get('/')).text(), 'the new page');
  assert.strictEqual(store.size, files.length);
  console.log(`ok: ${files.length} files kept, a broken-off visit, no network, an update of one file`);
})().catch(e => { console.error(e); process.exit(1); });
