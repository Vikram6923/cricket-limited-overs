'use strict';
/* Match links and popovers, then start-up. Loaded last: the page is split by screen into base.js, home.js,
   setup.js, draft.js, run.js, results.js, matchcentre.js, stats.js, builder.js (in that order, see index.html)
   and the room scripts; they share one scope, as when most of it was this one file. */

/* ───────────────────────── match links + popovers (from the Test sim) ───────────────────────── */
function openMatchN(n) {
  const i = R.fixtures.findIndex(m => m.match_no === n);
  if (i < 0) return;
  hidePop(true); CUR_MATCH = i; openTab('p-matches');
  $('v-results').scrollTop = 0;
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-match]');
  if (a) { e.preventDefault(); openMatchN(+a.dataset.match); return; }
  const p = e.target.closest('.pop');
  if (p) { showPop(p); return; }
  if (!e.target.closest('#popover')) hidePop(true);
});
const POPS = new Map(); let POP_ID = 0, POP_T = null;
function popCell(list, title, line) {
  list = list || [];
  if (!list.length) return '0';
  const id = ++POP_ID;
  POPS.set(id, `<div class="pop-title">${esc(title)} — click to open the match</div>` +
    list.map(x => `<a class="pop-item" data-match="${x.n}">${line(x)}<span class="muted">Match ${x.n}</span></a>`).join(''));
  return `<span class="pop" data-pop="${id}">${list.length}</span>`;
}
function showPop(el) {
  clearTimeout(POP_T);
  const box = $('popover'); box.innerHTML = POPS.get(+el.dataset.pop) || '';
  box.style.display = 'block';
  const r = el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  let left = Math.min(window.innerWidth - w - 10, Math.max(10, r.left + r.width / 2 - w / 2));
  let top = r.bottom + 6; if (top + h > window.innerHeight - 10) top = Math.max(10, r.top - h - 6);
  box.style.left = left + 'px'; box.style.top = top + 'px';
}
function hidePop(now) {
  clearTimeout(POP_T);
  if (now) { $('popover').style.display = 'none'; return; }
  POP_T = setTimeout(() => $('popover').style.display = 'none', 250);
}
document.addEventListener('mouseover', e => {
  const p = e.target.closest('.pop');
  if (p) showPop(p); else if (e.target.closest('#popover')) clearTimeout(POP_T);
});
document.addEventListener('mouseout', e => {
  if (e.target.closest('.pop') || e.target.closest('#popover')) hidePop(false);
});
document.addEventListener('scroll', () => hidePop(true), true);

/* The browser's Back (a phone's Back button or swipe) is a step back in the game, not out of it. The history holds one
   entry for each step there is to go back (BACK.at of them), and when Back takes one off, the game goes one step back
   itself. They are added as the person goes in, not as he comes back: a browser skips an entry added without a tap. */
const BACK = {at: (history.state && history.state.lo) || 0, own: false};      // own: the game is moving in the history itself
function appBack() {
  const box = document.querySelector('dialog[open]');
  if (box) { box.close(); return true; }
  if (sheetOpen()) { closeSheet(); return true; }
  if (document.body.classList.contains('b3-maxed')) { document.querySelector('.b3-max .b3-full')?.click(); return true; }
  if (document.body.dataset.view === 'v-home') return false;
  const back = wayBack();
  if (back) back.click(); else navTo('home');
  return true;
}
const wayBack = () => [...document.querySelectorAll('.view.on .crumb,#lk-back')].find(b => b.offsetWidth);      // the screen's own way back
function backSteps() {
  const c = document.body.dataset.view === 'v-home' ? null : wayBack();
  return (document.body.dataset.view === 'v-home' ? 0 : c && c.dataset.nav !== 'home' ? 2 : 1) + (sheetOpen() ? 1 : 0) + (tutorialBack() ? 1 : 0);
}
function backGuard() {
  if (BACK.own) return;                                              // looked at again when it has got there
  const n = backSteps();
  while (BACK.at < n) history.pushState({lo: ++BACK.at}, '');
  if (BACK.at > n) { BACK.own = true; history.go(n - BACK.at); }
}
window.addEventListener('popstate', () => {
  const was = BACK.at;
  BACK.at = (history.state && history.state.lo) || 0;
  if (BACK.own) BACK.own = false;
  else if (BACK.at < was) appBack();
  setTimeout(backGuard, 0);
});

if (tutorialDue()) tutorialStart();          // the first visit: the page loads behind it

async function startUI() {
  try {
    await init();
  } catch (err) {
    $('hero').innerHTML = `<div class="boot-state" role="alert"><strong>Could not load teams</strong><span>${esc(err.message)}</span><button class="btn go">Retry</button></div>`;
    $('hero').querySelector('button').onclick = () => {
      $('hero').innerHTML = `<div class="boot-state" role="status">${MD.loader()}Loading teams…</div>`;
      startUI();
    };
  }
}
startUI();
