'use strict';
/* The 3D batting tutorial: four balls, about a minute, the first thing a new person sees. It fills the page, can be
   skipped at any point, and is on the home page afterwards (Batting tutorial).
   The balls are net balls (bat3d.js: practice), so neither the server nor the engine is asked and nothing counts. Each
   lesson has its own, picked so that a swipe near the right moment meets the middle of the bat (tests/tutorial.js). The
   first waits at the bat until it is hit; the rest come a little slower than in a match, with the easy timing window.
   Building the view holds the page up for a few seconds (longer on a phone), so it waits until Start is pressed: till
   then a picture of the same ground is behind the card, the files download, and Skip answers at once.
   It opens by itself once in each browser (lo.tutorial: open, then done or skipped), and never for someone who has
   been here before it was made, who is joining a friend's room, or whose browser cannot draw 3D. */
const TUT_KEY = 'lo.tutorial';
/* name: the heading; say: what to do, before the ball; live: while it comes; balls: the ids of its balls (the next one
   for each try). w: the words for this screen (tutWords) */
const LESSONS = [
  {key: 'hit', name: 'Hit the ball', lesson: {hold: true}, balls: [216, 653, 205],
    say: w => `${w.swipe} ${w.up} the screen to hit it straight. This first ball stops and waits for you.`,
    live: () => 'Watch the ball', held: w => `Now ${w.swipe.toLowerCase()} ${w.up}`},
  {key: 'time', name: 'Time it', lesson: {pace: 0.75}, balls: [68, 493, 399, 198],
    say: w => `This one does not wait. ${w.swipe} just as it reaches the bat, in the direction you want it to go.`,
    live: w => `${w.swipe} as it reaches the bat`},
  {key: 'defend', name: 'Defend', lesson: {pace: 0.85}, balls: [67, 212, 431, 355],
    say: w => `This ball is going to hit the stumps. ${w.tap} once as it reaches the bat to block it.`,
    live: w => `${w.tap} as it reaches the bat`},
  {key: 'six', name: 'Hit a six', lesson: {pace: 0.85, replay: true}, balls: [615, 351, 205],
    say: w => `Turn on Loft, at the bottom right, to hit in the air. Then ${w.swipe.toLowerCase()} ${w.up} as the ball arrives.`,
    live: w => `Loft on, then ${w.swipe.toLowerCase()} ${w.up}`}];

/* the words for a finger or a mouse, and the way that is straight: up the screen, or down it in the TV view */
function tutWords() {
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return {touch, swipe: touch ? 'Swipe' : 'Drag', tap: touch ? 'Tap' : 'Click', up: lsGet('bat3d.cam') === '1' ? 'down' : 'up'};
}
function tutBall(i, tries) {
  const L = LESSONS[i];
  return {id: `tutorial-${L.balls[tries % L.balls.length]}`, kind: 'ball', side: 'bat', nets: true, lesson: L.lesson, match_key: 'tutorial',
    over: 1, ball: 1, phase: 'middle', team: '', state: {format: 't20', innings: 1},
    bowler: {id: 'tut-coach', name: 'Coach', kind: 'off spin', arm: 'right'},
    striker: {id: 'tut-you', name: 'You', hand: 'right', sr: 150, settled: 1},
    non_striker: {id: 'tut-partner', name: 'Partner', hand: 'right'}};
}
/* what the ball comes to, kinder than the nets: the ball that waited goes for four, a lofted one off the middle for six */
function tutRuns(key, e, shot) {
  const middle = shot.contact === 'middle';
  if (key === 'hit' && shot.intent === 'ground' && (middle || shot.contact === 'edge')) return {runs: 4};
  if (key === 'six' && shot.intent === 'loft' && middle && shot.q > 0.1) return {runs: 6, distance: Math.max(72, e.distance || 0)};
  if (key === 'time' && shot.intent !== 'block' && middle && !e.runs) return {runs: 1};
  return e;
}
/* did the ball do what the lesson asks, and what to say about it */
function tutJudge(key, shot, e, w) {
  const no = line => ({ok: false, line}), yes = line => ({ok: true, line});
  const sw = w.swipe.toLowerCase(), tap = w.tap.toLowerCase(), runs = e.runs || 0, attack = shot.intent === 'ground' || shot.intent === 'loft';
  const when = Math.abs(shot.err || 0) <= (shot.W || 0) * 0.6 ? 'Very close.'
    : shot.err < 0 ? 'Too early. Wait until the ball is almost at the bat.' : 'Too late. Go a moment sooner.';
  const bowled = e.wicket === 'bowled' ? 'Bowled. ' : '';
  if (!shot.intent || shot.intent === 'leave') return no(`${bowled}You let it go. ${key === 'defend' ? w.tap : w.swipe} as the ball reaches the bat.`);
  if (key === 'defend' && attack) return no(`That was a big swing. To block, ${tap} without moving.`);
  if (key !== 'defend' && !attack) return no(`That was a block. To hit the ball, ${sw} across the screen.`);
  if (key === 'six' && shot.intent !== 'loft') return no('That went along the ground. Turn on Loft first, at the bottom right.');
  if (shot.contact !== 'middle' && shot.contact !== 'edge') return no(bowled + when);
  if (key === 'defend') return yes('Well blocked. Blocking keeps you in when the ball is too good to hit.');
  if (key === 'six') return runs === 6 ? yes('Six! That is how it is done.') : no(e.wicket ? `Caught. ${when}` : `Not quite far enough. ${when}`);
  return yes(runs >= 4 ? 'Four runs! Great shot.' : runs ? `Good timing: ${runs} ${runs === 1 ? 'run' : 'runs'}.` : 'Good, you hit it.');
}

/* should it open by itself? store: the browser's storage, or null where it is blocked (it would come back every time) */
function tutorialDue(store = (() => { try { return localStorage; } catch (e) { return null; } })(), search = location.search) {
  if (!store || !BAT3D.supported() || new URLSearchParams(search).has('join')) return false;
  try {
    const was = store.getItem(TUT_KEY);
    if (was) return was === 'open';                      // the page was closed in the middle of it
    for (let i = 0; i < store.length; i++) if (/^(lo|bat3d)\.(?!detail$)/.test(store.key(i))) return false;     // been here before (lo.detail: base.js sets it at once)
    store.setItem(TUT_KEY, 'open');
    return store.getItem(TUT_KEY) === 'open';
  } catch (e) { return false; }
}

let TUT = null;                                          // the tutorial on screen
const tutorialOpen = () => !!TUT;
const tutorialBack = () => !!(TUT && TUT.began);         // (the browser's Back: a step only once something was pressed)

function tutorialStart() {
  if (TUT) return;
  const d = document.createElement('dialog');
  d.className = 'tut'; d.tabIndex = -1; d.setAttribute('aria-labelledby', 'tut-h');
  d.innerHTML = `<div class="tut-box"></div><div class="tut-hand" aria-hidden="true"></div>
    <div class="tut-top"><span class="tut-live" role="status"></span><button class="btn sec tut-x" type="button">Skip</button></div>
    <section class="tut-card" aria-live="polite"></section>`;
  const me = TUT = {d, box: d.querySelector('.tut-box'), i: -1, tries: 0, line: '', ready: false, began: false, loft: null, w: tutWords(), how: 'skipped'};
  d.querySelector('.tut-x').onclick = () => d.close();
  d.onclose = () => tutorialEnd(me);
  d.onkeydown = ev => {
    // the view's own keys while the ball is on its way; the page's stay out of it
    ev.stopPropagation();
    if (me.live && !ev.target.closest('button') && (/^Arrow|^[ lLmM]$/.test(ev.key)) && BAT3D.onKey(ev)) ev.preventDefault();
  };
  me.box.addEventListener('pitchlost', () => tutorialFail(me));
  document.body.append(d); d.showModal(); d.focus({preventScroll: true});      // (not on Skip, where a dialog would put it)
  BAT3D.prepare();                                       // the files, in the background
  tutCard(me);
}
/* the first ball: the view is built for it, which can take a while */
function tutFirst(me) {
  me.line = ''; me.i = 0;
  me.slow = setTimeout(() => { if (TUT === me && !me.ready) { me.line = 'Still loading. It is quicker the next time.'; tutCard(me); } }, 12000);
  tutCard(me);
  setTimeout(() => { if (TUT === me) tutReady(me); }, 60);      // (the card is drawn first: building holds the page up)
}
/* the next ball set up in the view, behind the card */
async function tutReady(me) {
  const q = tutBall(Math.min(me.i, LESSONS.length - 1), me.tries);
  me.ready = false;
  q.lesson = {...q.lesson, onHold: () => { if (TUT === me) tutLive(me, LESSONS[me.i].held(me.w), true); }};
  try { await BAT3D.ready(me.box, q); } catch (e) { tutorialFail(me); return; }
  if (TUT !== me) return;
  me.q = q; me.ready = true; me.d.classList.add('tut-on');
  if (me.slow) { clearTimeout(me.slow); me.slow = 0; me.line = ''; }
  const b = me.box.querySelector('.b3-loft');
  if (me.loft === null) { me.loft = b.getAttribute('aria-pressed') === 'true'; tutLoft(me, false); }
  tutCard(me);
}
function tutLoft(me, on) {
  const b = me.box.querySelector('.b3-loft');
  if (b && (b.getAttribute('aria-pressed') === 'true') !== on) b.click();
}
function tutLive(me, text, hand) {
  me.d.querySelector('.tut-live').textContent = text || '';
  me.d.classList.toggle('tut-show', !!hand);
}
function tutCard(me) {
  const el = me.d.querySelector('.tut-card'), L = LESSONS[me.i], end = me.i >= LESSONS.length, w = me.w;
  const line = me.line ? `<p class="tut-line ${me.ok ? 'ok' : ''}">${esc(me.line)}</p>` : '';
  const first = me.loft === null, wait = me.ready ? '' : 'disabled';      // first: the view is still being built
  me.d.classList.toggle('tut-down', w.up === 'down');
  me.d.classList.toggle('tut-six', !!L && L.key === 'six');
  me.d.classList.toggle('tut-end', end);
  el.hidden = false;
  if (me.i < 0) {
    el.innerHTML = `<h2 id="tut-h">Learn to bat</h2><p>You bat in 3D here. Four practice balls show you how, in about a minute.</p>
      <div class="tut-b"><button class="btn go" type="button" data-go>Start</button></div>`;
  } else if (end) {
    el.innerHTML = `${line}<h2 id="tut-h">You are ready to bat</h2>
      <p>In a match the ball comes quicker. If it is too quick, press ? in the 3D view and choose Easy.</p>
      <div class="tut-b"><button class="btn sec" type="button" data-home>Look around</button><button class="btn go" type="button" data-go>Play a match</button></div>`;
    el.querySelector('[data-home]').onclick = () => me.d.close();
  } else {
    el.innerHTML = `${line}<div class="tut-n" role="img" aria-label="Ball ${me.i + 1} of ${LESSONS.length}">${LESSONS.map((_, n) => `<i class="${n < me.i ? 'done' : n === me.i ? 'on' : ''}"></i>`).join('')}</div>
      <h2 id="tut-h">${esc(L.name)}</h2><p>${esc(L.say(w))}</p>${first ? '<div class="tut-load" aria-hidden="true"><i></i></div>' : ''}
      <div class="tut-b">${me.tries ? '<button class="btn sec" type="button" data-next>Move on</button>' : ''}<button class="btn go" type="button" data-go ${wait}>${first ? 'Loading 3D…' : me.tries ? 'Try again' : 'Bowl'}</button></div>`;
    const next = el.querySelector('[data-next]');
    if (next) next.onclick = () => { me.line = ''; tutNext(me); };
  }
  const go = el.querySelector('[data-go]');
  go.onclick = () => {
    me.began = true;
    if (typeof backGuard === 'function') backGuard();
    if (me.i < 0) tutFirst(me); else if (end) { me.d.close(); const p = $('h-play'); if (p) p.click(); } else tutBowl(me);
  };
  if (!go.disabled) go.focus({preventScroll: true});
}
function tutNext(me) {
  me.i++; me.tries = 0;
  if (me.i === LESSONS.length) { me.how = 'done'; lsSet(TUT_KEY, 'done'); }
  tutCardSoon(me);
}
/* the card at once, its button once the ball is set up */
function tutCardSoon(me) { me.ready = false; tutCard(me); tutReady(me); }
function tutBowl(me) {
  const L = LESSONS[me.i];
  me.live = true; me.d.querySelector('.tut-card').hidden = true;
  tutLive(me, L.live(me.w), !L.held);
  me.d.classList.toggle('tut-tap', L.key === 'defend');
  me.d.focus({preventScroll: true});
  BAT3D.practice(me.box, me.q, (shot, e) => {
    if (TUT !== me) return;
    me.live = false; tutLive(me, '');
    const v = tutJudge(L.key, shot || {}, e, me.w);
    me.line = v.line; me.ok = v.ok;
    if (v.ok) { if (L.key === 'six') tutLoft(me, false); tutNext(me); } else { me.tries++; tutCardSoon(me); }
  }, (e, shot) => { tutLive(me, ''); return tutRuns(L.key, e, shot); }).catch(() => tutorialFail(me));
}
/* closed: skipped, finished, Back or Escape. The view goes back to how it was for the match */
function tutorialEnd(me) {
  if (TUT !== me) return;
  clearTimeout(me.slow);
  if (me.loft !== null) tutLoft(me, me.loft);
  TUT = null;
  BAT3D.unmount();
  me.d.remove();
  const q = CAP.q;                                       // a match was waiting behind it: its ball back in the view
  if (q && CAP.qid === q.id && $('v-captain').classList.contains('live') && b3On(q)) b3Ready(q);
  lsSet(TUT_KEY, me.how);
  if (typeof backGuard === 'function') backGuard();
  tipSoon(document.body.dataset.view, true, 600);
}
function tutorialFail(me) {
  if (TUT !== me) return;
  me.d.close();
  toast('The 3D tutorial could not start here. Everything else works without it.');
}

document.addEventListener('DOMContentLoaded', () => {
  const b = $('tut-again');
  b.hidden = !BAT3D.supported();
  b.onclick = tutorialStart;
});
