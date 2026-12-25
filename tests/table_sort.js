// webui/base.js table(): the order chosen stays, but a sort column the new table lacks falls back to its own default
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync('webui/base.js', 'utf8');
const nothing = new Proxy(function () {}, {get: (t, k) => k === Symbol.toPrimitive ? () => '' : nothing, apply: () => nothing, set: () => true});
const context = vm.createContext({document: nothing, localStorage: nothing, window: nothing, console});
vm.runInContext(source, context);
context.drawn = [];
vm.runInContext('renderTable = el => drawn.push(el._sort && el._sort.k)', context);
const el = context.el = {};
vm.runInContext(`table(el, [{k: 'name'}, {k: 'price'}], [], {sort: {k: 'price', dir: -1}});
  el._sort = {k: 'name', dir: 1};
  table(el, [{k: 'name'}, {k: 'price'}], [], {sort: {k: 'price', dir: -1}});
  el._sort = {k: 'price', dir: 1};
  table(el, [{k: 'name'}, {k: 'seasons'}], [], {sort: {k: 'seasons', dir: -1}});
  table(el, [{k: 'other'}], []);`, context);
assert.deepEqual(Array.from(context.drawn), ['price', 'name', 'seasons', null]);
