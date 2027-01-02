/* Manual captaincy: the person captains one side (engine/control.py). The server holds the open question in
   /api/status (captain.pending); the answer goes to /api/decide. Every screen shows the computer's choice.
   The live screen: a score bug, a permanent field where each ball plays, this
   over and the players, the striker's bars and an action bar; the bowler, next batter, Impact Player and the
   result open as sheets over it. Before the first ball (toss, XI) the question fills the screen (#cap-pre).
   Key moments (6.3): Next ball says "until key", so the engine plays on to the next key moment; a line over the
   field sums up what was played meanwhile. Coach marks (6.9): three tips on the first balls, one on the bowler. */
'use strict';

const KIND_LABEL = {toss: 'Toss', xi: 'Playing XI', bowler: 'Bowlers', batter: 'Next batter', impact: 'Impact Player',
  result: 'Stop after each of my matches', ball: 'Ball by ball', catch: 'My catches',
  declare: 'Declarations', follow_on: 'Follow-on', new_ball: 'New ball', nightwatchman: 'Nightwatchman'};
const TEST_ONLY_KINDS = ['declare', 'follow_on', 'new_ball', 'nightwatchman'];
const CAP = {qid: null, q: null, auto: {}, manual: [], impact: true, view: 'st', vals: {}, land: null, striker: null};
const n1 = v => v === null || v === undefined ? '–' : v;
/* a player's line: role and figures; a player with no record in this format shows estimated figures (est.),
   what they are estimated from, and his domestic record where Wikipedia has one (engine/stand_in.py) */
/* a bowler's figures: average, economy and strike rate (runs a wicket, runs an over, balls a wicket) */
const bowlFig = p => ['bowl avg ' + n1(p.bowl_avg), 'econ ' + n1(p.bowl_econ), p.bowl_sr ? 'SR ' + p.bowl_sr : ''].filter(Boolean).join(', ');
const statLine = p => { const e = p.est ? 'est. ' : '';
  return [p.role + (p.kind && p.role !== 'Batter' && p.role !== 'WK' ? ` (${p.kind})` : ''),
    p.bat_avg ? `${e}bat avg ${p.bat_avg}, SR ${p.bat_sr}` : '', p.bowl_econ && p.overs_per_match >= 0.5 ? `${e}${bowlFig(p)}, ${p.overs_per_match} ov/match` : '',
    p.est ? `no record in this format, estimated from ${p.est}` : '', p.dom || ''].filter(Boolean).join(' · '); };
const osTag = p => p.overseas ? '<span class="os-tag">OS</span>' : '';
/* how much the computer teams have seen of a player (engine/belief.py): p.seen = {bat: balls, bowl: balls} */
const SEEN_LITTLE = 300;
function seenInfo(p) {
  const s = p && p.seen;
  if (!s) return null;
  const n = Math.max(...Object.values(s));
  if (n === 0) return {label: 'unknown', title: 'The teams have no T20 record of him: they judge him as a newcomer'};
  if (n < SEEN_LITTLE) return {label: 'little seen', title: `The teams have seen only ${Math.round(n)} balls of him`};
  return null;
}
const seenTag = p => { const i = seenInfo(p); return i ? `<span class="seen-tag" title="${esc(i.title)}">${i.label}</span>` : ''; };
const sur = n => String(n || '').trim().split(/\s+/).pop();
const isSpin = k => /break|orthodox|wrist|googly|chinaman|spin|slow/i.test(k || '');
const KIND_ICON = {
  pace: '<svg class="kind" viewBox="0 0 24 24" fill="none" stroke="#ff9a76" stroke-width="2" aria-label="pace"><circle cx="15" cy="12" r="5"/><path d="M2 9h6M3 13h5M2 17h7"/></svg>',
  spin: '<svg class="kind" viewBox="0 0 24 24" fill="none" stroke="#9ed1ff" stroke-width="2" aria-label="spin"><circle cx="12" cy="12" r="5"/><path d="M4 8a9 9 0 0 1 14-3M20 16a9 9 0 0 1-14 3M18 2v4h-4M6 22v-4h4"/></svg>'};
const kindIcon = k => KIND_ICON[isSpin(k) ? 'spin' : 'pace'];
const sheetOpen = () => $('bsheet').classList.contains('on');

function capRender(st) {
  const cap = st.captain, q = cap.pending;
  $('cap-progress').textContent = st.total > 1 ? `${st.done} of ${st.total} matches played` : '';
  $('cap-skip-all').style.display = st.total > 1 ? '' : 'none';      // no "rest of the season" in a single match
  CAP.total = st.total;
  if (!q) {
    if (CAP.qid === 'sent' && Date.now() - CAP.sentAt < 1500) return;   // the next ball is a moment away
    // (two players: mpPlaying has said whom we wait for; drawing over it at every poll would start its fade again)
    if (CAP.qid !== 'wait' && !(mpOn() && CAP.qid === 'mpwait')) { CAP.qid = 'wait'; capWait('Playing on…'); }
    return;
  }
  if (q.id === CAP.qid) return;
  if (q.id === CAP.answered && Date.now() - CAP.answeredAt < 10000) return;   // a poll that left before our answer got there
                                              // (ids start again in a new match, hence the time limit)
  if (b3Intercept(st, q)) return;
  CAP.preparing = null;
  $('hl-box').classList.remove('preparing');
  if (q.kind !== 'ball' || !b3On(q)) $('cap-last').hidden = true;
  if (q.kind === 'toss' || q.kind === 'xi') BAT3D.unmount();
  const prev = CAP.q;
  CAP.qid = q.id; CAP.q = q; CAP.manual = cap.manual; CAP.auto = {};
  CAP.land = null;                            // a replay still playing from the last question must not land on this one
  const c = q.context || {}, s = q.state || {};
  const tt = capTeams(q); setDisplayTeams(tt.filter(Boolean));
  CAP.one = cap.player || null;                // one man of the side, not its captain (engine/one_player.py)
  $('cap-title').innerHTML = CAP.one ? `You are ${esc(CAP.one.name)}${CAP.one.leads ? ', captain' : ''} · ${badge(q.team, 'sm')} ${esc(dn(q.team))}` : `You captain ${badge(q.team, 'sm')} ${esc(dn(q.team))}`;
  $('cap-ctx').textContent = [c.stage, c.match_no && c.stage !== 'Match ' + c.match_no ? 'match ' + c.match_no : '', s.venue || 'neutral venue',
    s.pitch ? 'pitch: ' + s.pitch : ''].filter(Boolean).join(' · ');
  $('cap-score').innerHTML = scoreHTML(q);
  renderAuto();
  const ask = askOf(q.kind) || qResult;
  if (s.runs === undefined) {                 // before the first ball: the question fills the screen
    capMode(false); closeSheet(); CAP.keys = null; HL.stop();
    $('cap-bug').innerHTML = bugHTML(q);
    ask(q);
    return;
  }
  capMode(true);
  capReplay(q, ask, prev);
}

/* the live layout on or off (#cap-live vs the full-screen question #cap-pre) */
function capMode(live) {
  const v = $('v-captain'), was = v.classList.contains('live');
  v.classList.toggle('live', live);
  if (live && !was && !$('hl-box').firstChild) HL.idle($('hl-box'), {});
}

/* play the balls since the last question in the field, then show the new state and the question. The score, this
   over and the players change when the last ball lands; a decision sheet opens a moment later. While a replay
   plays, the main button (and Space) skips it; after a single ball the same press also bowls the next one, so
   quick play never needs two presses. */
const MAIN_LABEL = {ball: '&#9654;&nbsp; Next ball <kbd class="full-only">Space</kbd>', bowler: 'Choose the bowler',
  batter: 'Choose the batter', impact: 'Impact Player', declare: 'Declare?', follow_on: 'Follow-on?', new_ball: 'New ball?',
  nightwatchman: 'Nightwatchman?', catch: 'Catch it', drs: 'Review decision'};
const MAIN_OVER = '&#9654;&nbsp; Next over <kbd class="full-only">Space</kbd>';
function capReplay(q, ask, prev) {
  const gap = gapLine(prev, q);
  $('cap-gap').innerHTML = gap; $('cap-gap').hidden = !gap;
  document.body.classList.toggle('cap-ask', q.kind !== 'ball');      // full screen: the button to the open question (style.css)
  // full screen: a ball that is not played in 3D is not shown there either (2D from here)
  if (q.kind === 'ball' && !b3On(q) && BAT3D.isFull()) BAT3D.unmount();
  const evs = q.kind === 'catch' ? []      // the ball is in the air now: no replay first
    : CAP.one ? (q.since || []).filter(e => e.batter_id === CAP.one.id || e.bowler === CAP.one.name).slice(-1)
    : gap && (capLen() === 'key' || capTest(q)) ? (q.since || []).slice(-1) : q.since || [];   // the summary says the rest
  const land = now => {
    if (CAP.land !== land) return;
    CAP.land = null; CAP.keys = null;
    liveState(q);
    if (q.kind === 'ball' || now) ask(q);
    else setTimeout(() => { if (CAP.q === q && CAP.qid === q.id) ask(q); }, evs.length ? 650 : 0);
  };
  CAP.land = land;
  const skip = () => {
    if (CAP.land !== land) return;
    HL.stop(); land(true);
    if (q.kind === 'ball' && evs.length <= 2) $('cap-main').click();
  };
  actMain(q.kind === 'ball' && q.unit === 'over' ? MAIN_OVER : MAIN_LABEL[q.kind] || mpResultNext(), skip, false);
  $('cap-over-btn').style.display = q.kind === 'ball' ? '' : 'none';
  CAP.keys = e => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || sheetOpen()) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); skip(); }
  };
  if (!evs.length && q.kind === 'catch') { land(); if (!BAT3D.isFull()) HL.idle($('hl-box'), {fmt: (q.state || {}).format}); return; }
  if (!evs.length) { land(); if (q.kind === 'ball' && !b3On(q)) HL.idle($('hl-box'), nextBall(q)); return; }
  if (BAT3D.isFull()) { BAT3D.meanwhile(prev, q, evs, $('cap-gap').textContent); land(); return; }
  HL.play(evs, $('hl-box'), {onLand: () => { land(false); fieldCard(B3SHOW.lastCard(prev, q, evs)); }, fmt: (q.state || {}).format});
}
/* the TV card over the 2D field (b3show.js): who is out and for how many, a fifty, a partnership; gone by itself, or
   with the next ball, which draws the field afresh */
function fieldCard(c) {
  const old = document.querySelector('#hl-box > .b3-card');
  if (old) old.remove();
  if (!c) return;
  const el = document.createElement('div');
  el.className = 'b3-card on'; el.setAttribute('role', 'status'); el.innerHTML = B3SHOW.card(c);
  $('hl-box').append(el);
  setTimeout(() => el.remove(), 1000 * c.dur + 800);
}
/* after a stretch played on (Key moments, a Sim): one line over the field, e.g. "Wicket · Overs 2–5: 43/1 ·
   Kohli 27*". It starts after the person's own last ball when that ball is in `since`. */
const ballsOf = o => { const [p, r] = String(o).split('.').map(Number); return 6 * p + (r || 0); };
const ballNo = n => `${Math.floor((n - 1) / 6)}.${(n - 1) % 6 + 1}`;
function gapLine(prev, q) {
  const a = prev && prev.state, s = q.state || {};
  if (!a || a.runs === undefined || s.runs === undefined || a.innings !== s.innings) return '';
  let la = ballsOf(a.overs_done), runs = a.runs, wkts = a.wkts;
  const lb = ballsOf(s.overs_done);
  if (lb - la <= (CAP.one ? 1 : 6)) return '';
  const own = prev.kind === 'ball' ? (q.since || []).filter(e => e.innings === s.innings && 6 * (e.over - 1) + e.ball - 1 === la) : [];
  if (own.length) {
    [runs, wkts] = String(own[own.length - 1].score).split('/').map(Number);
    la += own.filter(e => !/wd|nb/.test(e.sym)).length;
  }
  const f = la + 1;
  const span = (f - 1) % 6 === 0 && lb % 6 === 0
    ? ((f - 1) / 6 + 1 === lb / 6 ? `Over ${lb / 6}` : `Overs ${(f - 1) / 6 + 1}–${lb / 6}`) : f === lb ? ballNo(f) : `${ballNo(f)}–${ballNo(lb)}`;
  const bat = (s.batters || []).filter(x => x.at_crease).sort((x, y) => y.runs - x.runs).map(x => `${esc(sur(x.name))} ${x.runs}*`).join(', ');
  const why = s.max_overs && lb >= 6 * (s.max_overs - 3) ? 'Last 3 overs' : s.wkts > wkts ? 'Wicket' : '';
  return `${why ? `<b>${why}</b> · ` : ''}${span}: <b>${s.runs - runs}/${s.wkts - wkts}</b>${bat ? ` · ${bat}` : ''}`;
}
function nextBall(q) {
  return {phase: q.phase, plan: q.side === 'bowl' ? (q.bowler.bars || 5) : 5, bowl_type: isSpin(q.bowler.kind) ? 'spin' : 'pace',
    bowler: q.bowler.name, batter: q.striker.name, foot: q.free_hit ? 'Free hit' : '', fmt: (q.state || {}).format};
}

/* the score bug, this over and the one-line player cards, from a question (or a bare state: two players waiting) */
function liveState(q) {
  const s = q.state || {};
  $('cap-bug').innerHTML = bugHTML(q);
  $('cap-cards').innerHTML = cardsHTML(q);
  if (q.kind === 'wait') return;              // two players, the other side choosing: this over stays as it was
  let balls = q.this_over;
  // between overs, and before a Test's (its bars come before an over): the whole of the over just bowled, not only
  // the balls since the last question, which begin where he chose to sim the rest
  if (!balls || q.unit === 'over') balls = s.over_balls || [];
  const legal = balls.filter(b => !/wd|nb/.test(b)).length;
  $('cap-over').innerHTML = balls.map((b, i) => i === balls.length - 1 && (q.since || []).length
    ? chip(b, true).replace('class="ball', 'class="ball pop') : chip(b, true)).join('')
    + '<span class="ball sm empty"></span>'.repeat(Math.max(0, 6 - legal));
  const say = [];
  const lb = mpOn() && q.since && q.since.length ? q.since[q.since.length - 1] : null;   // two players: both choices
  if (lb && lb.bowled) say.push(mpBowledLine(lb) + (lb.shot ? ` · ${esc(sur(lb.batter))} <b>${{leave: 'left it', block: 'blocked', ground: 'played along the ground', loft: 'went aerial'}[lb.shot.intent] || ''}</b>` : ''));
  else if (lb && lb.bars) say.push(`${esc(sur(lb.batter))} <b>${BAT_WORD[lb.bars]}</b> v ${esc(sur(lb.bowler))} <b>${BOWL_WORD[lb.plan]}</b>`);
  if (q.kind === 'ball' && q.side === 'bat') {           // the strike changed: say so for a second
    if (CAP.striker && CAP.striker !== q.striker.id) say.push(`<b>${esc(sur(q.striker.name))}</b> on strike: ${BAT_WORD[q.striker.bars]}`);
    CAP.striker = q.striker.id;
  }
  MD.title(s); $('cap-inn').innerHTML = MD.innings(s);
  const mile = MD.milestone(s);                         // (the 3D view has its own cards for these)
  if (mile && !b3PrefOf(q)) liveToast(mile, 2600);
  else if (say.length) liveToast(say.join('<br>'), lb ? (lb.bowled ? 3200 : 1800) : 1100);
  if (q.kind !== 'ball') $('cap-bars').innerHTML = '';
}
function liveToast(html, ms = 1100) {
  const t = $('cap-toast'); t.innerHTML = html; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), ms);
}
function cardsHTML(q) {
  const s = q.state || {};
  if (!s.batters) return '';
  const crease = s.batters.filter(x => x.at_crease).sort((x, y) => (y.on_strike ? 1 : 0) - (x.on_strike ? 1 : 0));
  const more = q.kind === 'ball' ? {[q.striker.name]: q.striker, [q.non_striker.name]: q.non_striker} : {};
  const pl = x => {
    const m = more[x.name];
    return `<span class="pl ${x.on_strike ? 'st' : ''}"><b>${esc(x.name)}${x.on_strike ? '*' : ''}</b> <span class="num">${x.runs} (${x.balls})</span>${x.balls < 10 ? '<span class="new-tag simple-only" title="New at the crease">NEW</span>' : ''}${m
      ? `<span class="fs full-only"><i><u style="width:${Math.round(100 * m.settled)}%"></u></i>settled ${Math.round(100 * m.settled)}% · usual SR ${n1(m.sr)}</span>` : ''}</span>`;
  };
  const bn = q.kind === 'ball' ? q.bowler.name : (s.recent && s.recent.length ? s.recent[s.recent.length - 1].bowler : '');
  const f = (s.bowlers || []).find(b => b.name === bn);
  const bw = bn ? `<div class="bw">${kindIcon(q.kind === 'ball' ? q.bowler.kind : f && f.kind)}<b>${esc(bn)}</b>${f ? `<span class="num">${f.wkts}-${f.runs} (${esc(f.overs)})</span>
    <span class="full-only small">econ ${ballsOf(f.overs) ? (6 * f.runs / ballsOf(f.overs)).toFixed(1) : '–'}${q.kind === 'ball' ? ` · expected ${n1(q.bowler.econ)}` : ''}</span>` : ''}</div>` : '';
  return `<div class="ln">${crease.map(pl).join('')}</div>${bw}`;
}

/* the action bar: the main button (Next ball, or reopen the open question) and Sim over */
function btns(disabled) { $('cap-act').querySelectorAll('button').forEach(b => { if (b.id !== 'cap-more-btn') b.disabled = disabled; }); }
function focusDecision() {
  const main = $('cap-main');
  if (!CAP.focusDecision || main.disabled || !main.offsetWidth || sheetOpen()) return;
  CAP.focusDecision = false;
  if (document.activeElement === document.body || document.activeElement.closest('#bsheet')) main.focus({preventScroll:true});
}
function actMain(label, fn, sim) {
  const m = $('cap-main');
  m.innerHTML = label; m.onclick = fn; m.disabled = !fn;
  if (fn) queueMicrotask(focusDecision);
  $('cap-over-btn').style.display = sim ? '' : 'none'; $('cap-over-btn').disabled = !sim;
}
/* a message where the question would be (waiting for the other player, playing on) */
function capWait(msg) {
  CAP.keys = null;
  if ($('v-captain').classList.contains('live')) { actMain(`<span class="cl-wait">${msg}</span>`, null, false); if (CAP.sheetKind !== 'more' && CAP.sheetKind !== 'card') closeSheet(); }
  else $('cap-q').innerHTML = `<div class="cap-waiting" role="status">${MD.loader()}<b>${msg}</b></div>`;
}
/* the score without a question (two players: the other side is choosing; watching) */
function capShowState(state, team) {
  if (!state) return;
  const q = {state, team, kind: 'wait'};
  capTeams(q);
  if (state.runs === undefined) { capMode(false); $('cap-bug').innerHTML = bugHTML(q); return; }
  capMode(true); liveState(q);
  $('cap-score').innerHTML = scoreHTML(q);
}

function renderAuto() {
  if (CAP.manual.includes('ball')) CAP.ballOn = true;
  const test = capTest(CAP.q);
  const kinds = Object.keys(KIND_LABEL).filter(k => (k !== 'impact' || (!test && (CAP.impact || CAP.manual.includes('impact'))))
    && (test || !TEST_ONLY_KINDS.includes(k))
    && (k !== 'result' || (!mpOn() && CAP.total > 1))
    && (k !== 'ball' || CAP.ballOn) && (k !== 'catch' || CAP.one));
  const computer = k => CAP.auto[k] !== undefined ? CAP.auto[k] : !CAP.manual.includes(k);
  $('cap-auto').innerHTML = kinds.map(k => `<button class="tog ${computer(k) ? '' : 'on'}" data-k="${k}"
    title="${computer(k) ? 'The computer decides - click to decide yourself' : 'You decide - click to leave it to the computer'}">${test && k === 'ball' ? 'Bars, over by over' : KIND_LABEL[k]}</button>`).join('');
  $('cap-auto').querySelectorAll('.tog').forEach(b => b.onclick = () => { CAP.auto[b.dataset.k] = !computer(b.dataset.k); renderAuto(); });
}

const mpOn = () => typeof MP !== 'undefined' && MP.active;      // two players (multiplayer.js)
/* what the highlights and the 3D view showed of each ball (HL.watch, BAT3D.watch), sent with the next answer that is
   an object, so the match centre's wagon wheel and pitch map show what was watched (engine/scorebook.py, take_seen) */
const SEEN_BUF = [];
function seenNote(rec) { if (rec && SEEN_BUF.length < 400) SEEN_BUF.push({...rec, mk: rec.mk || (CAP.q && CAP.q.match_key) || null}); }
/* what was watched of a match that is over (the last balls: no answer of that match is left to carry them), sent on
   its own (/api/seen: kept on the finished match's scorecard). keep: the match still being played, whose records
   go with its next answer. */
async function seenFlush(keep) {
  const out = {};
  for (let i = SEEN_BUF.length - 1; i >= 0; i--) {
    const r = SEEN_BUF[i];
    if (r.mk && r.mk !== keep) { (out[r.mk] = out[r.mk] || []).unshift(r); SEEN_BUF.splice(i, 1); }
  }
  if (mpOn()) return;
  await Promise.all(Object.entries(out).map(([key, seen]) => api('/api/seen', {key, seen}).catch(() => {})));
}
if (typeof HL !== 'undefined' && HL.watch) HL.watch(seenNote);
if (typeof BAT3D !== 'undefined' && BAT3D.watch) BAT3D.watch(seenNote);
async function capSend(choice, extra = {}) {
  const mp = mpOn();
  if (CAP.qid === 'sent' || CAP.submitting === CAP.q) return;
  const question = CAP.submitting = CAP.q;
  if (CAP.preparing || (question.kind === 'ball' && !CAP.b3 && b3On(question))) {
    const stay = !CAP.preparing && BAT3D.isFull();      // full screen: the ground stays up while balls are played on
    CAP.preparing = null;
    $('hl-box').classList.remove('preparing');
    if (!stay) BAT3D.unmount();
  }
  // the match's own balls go with the answer; another match's, or any once this one is over (its result), on their own
  try {
    if (SEEN_BUF.length) await seenFlush(question.kind !== 'result' ? question.match_key : null);
  } finally {
    if (CAP.submitting === question) CAP.submitting = null;
  }
  if (CAP.q !== question) return;
  if (SEEN_BUF.length && choice && typeof choice === 'object' && !Array.isArray(choice)) choice = {...choice, seen: SEEN_BUF.splice(0, 200)};
  if (CAP.land) { HL.stop(); CAP.land = null; liveState(CAP.q); }   // pressed during the replay: the ball lands at once
  CAP.keys = null; CAP.qid = 'sent'; CAP.sentAt = Date.now();
  coachHide(true); $('cap-gap').hidden = true;
  btns(true); closeSheet();
  const id = CAP.q.id;
  try { await api(mp ? '/api/mp/decide' : '/api/decide', {id, choice, auto: CAP.auto, ...extra, ...(mp ? {token: MP.token} : {})}); CAP.answered = id; CAP.answeredAt = Date.now(); }
  catch (e) { toast(e.message, true); }
  if (!$('v-captain').classList.contains('live')) $('cap-q').innerHTML = '<div class="muted">Playing on…</div>';
  // a 3D ball is waiting at the bat for its result: ask at once
  clearTimeout(POLL_T); POLL_T = setTimeout(mp ? mpPoll : poll, b3Waiting() ? 0 : 120);
}

/* the screen of each kind of question (a function: the Test ones are in testcaptain.js, loaded after this file) */
const askOf = kind => ({toss: qToss, xi: qXI, bowler: q => qPick(q, 'bowler'), batter: q => qPick(q, 'batter'), impact: qImpact,
  result: qResult, ball: qBall, declare: qDeclare, follow_on: qFollowOn, new_ball: qNewBall, nightwatchman: qNight, catch: qCatch, drs:qDrs})[kind];

// A reload may lose the 3D scene while the engine is waiting for a decision.
function qDrs(q) {
  capShow('drs', `<h3>${q.given?'Out':'Not out'} · ${q.appeal==='lbw'?'LBW':'Caught behind'}</h3>
    <p>${esc(q.batter)} · ${q.remaining} review${q.remaining===1?'':'s'} left</p>
    <div class="cap-actions"><button id="review-yes" class="btn">Review</button>
    <button id="review-no" class="btn sec">Accept decision</button></div>`,MAIN_LABEL.drs);
  $('review-yes').onclick=()=>capSend({review:true});
  $('review-no').onclick=()=>capSend({review:false});
}
/* a question's screen: a sheet over the live screen, or the whole screen before the first ball */
function capShow(kind, html, label) {
  if ($('v-captain').classList.contains('live')) {
    CAP.sheetKind = kind; openSheet(html);
    actMain(label, () => { const q = CAP.q; (askOf(kind) || (() => {}))(q); }, false);
    btns(false); $('cap-over-btn').style.display = 'none';
  } else $('cap-q').innerHTML = html;
}

/* A chance in the field for the one man you are (engine/fielding.py). The ring closes on the hands while the ball is
   in the air: press when they meet. How close is enough goes with the 3D view's level. The flight begins when he
   says he is ready, so a sheet that opens unasked costs nobody a catch. */
const CATCH_WIN = {easy: .24, normal: .15, hard: .095};      // seconds either side
function qCatch(q) {
  const lvl = CATCH_WIN[localStorage.getItem('bat3d.level')] || CATCH_WIN.normal, T = q.flight || 1.8;
  capShow('catch', `<h3>In the air, and it’s yours!</h3>
    <div class="sb-line">${esc(q.batter.name)}, ${q.batter.runs} (${q.batter.balls}), off ${esc(q.bowler.name)}</div>
    <button class="catch" id="cq" aria-describedby="cq-say"><i class="ring" id="cq-ring"></i><i class="ball"></i></button>
    <div class="catch-say" id="cq-say" role="status">Press when you are ready. Then press again as the ring meets the hands.</div>
    <div class="cap-actions"><button class="btn sec" id="cq-auto">Leave it to the computer</button></div>`, MAIN_LABEL.catch);
  const btn = $('cq'), ring = $('cq-ring'), say = $('cq-say'), main = $('cap-main');
  let t0 = 0, over = false;
  const mine = () => CAP.q === q && document.body.contains(btn);
  const end = off => {                                       // off: seconds late (early if below 0); null: never pressed
    if (over) return;
    over = true;
    const held = off !== null && Math.abs(off) <= lvl;
    btn.classList.add(held ? 'held' : 'down');
    say.textContent = held ? 'Taken!' : off === null ? 'Dropped. You never moved.' : `Dropped. ${off < 0 ? 'Too early' : 'Too late'}.`;
    $('cq-auto').disabled = true;
    setTimeout(() => { if (mine()) capSend({held}); }, 1100);
  };
  const size = s => { ring.style.transform = `scale(${s})`; };
  const step = now => {
    if (over || !mine()) return;
    const t = (now - t0) / 1000;
    size(Math.max(.55, 1 + 2.2 * (1 - t / T)));
    if (t > T + lvl + .15) { end(null); return; }
    requestAnimationFrame(step);
  };
  const press = () => {
    if (over) return;
    if (!t0) { t0 = performance.now(); say.textContent = 'Wait for it…'; btn.classList.add('live'); requestAnimationFrame(step); return; }
    end((performance.now() - t0) / 1000 - T);
  };
  size(3.2);
  btn.onpointerdown = e => { e.preventDefault(); press(); };   // (a click comes with the finger's lift, too late)
  btn.onkeydown = e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); press(); } };
  main.onclick = () => btn.focus();
  $('cq-auto').onclick = () => { if (!over) { over = true; capSend(null); } };
  setTimeout(() => btn.focus(), 0);
}

/* the two sides: from "A v B" (the match name) or the question's team and its opponent */
function capTeams(q) {
  const s = q.state || {}, m = String(s.match || '').split(' v ');
  if (m.length === 2) CAP.teams = m;
  else if (s.opponent) CAP.teams = [q.team, s.opponent];
  return CAP.teams || [q.team, s.opponent || ''];
}
/* the score bug: before the match, the two teams; then one line (score, overs, the chase) and the win bar */
function bugHTML(q) {
  if (capTest(q)) return testBugHTML(q);
  const s = q.state || {}, [a, b] = capTeams(q);
  if (s.runs === undefined) {
    return `<div class="bug pre" style="--bat:${tcol(a).c};--bowl:${tcol(b).c}">
      <div class="tm">${badge(a, 'md')}<div><div class="lbl">${a === q.team ? 'You' : 'Opponent'}</div><div class="nm">${esc(dn(a))}</div></div></div>
      <div class="mid"><div class="need">${s.format === 'odi' ? 'ODI' : 'T20'} · ${s.overs} overs a side</div><div class="muted small">${esc(s.venue || 'Neutral venue')} · pitch: ${esc(s.pitch || '–')}</div></div>
      <div class="tm r">${badge(b, 'md')}<div><div class="lbl">${b === q.team ? 'You' : 'Opponent'}</div><div class="nm">${esc(dn(b))}</div></div></div></div>`;
  }
  const bat = s.batting, bowl = bat === a ? b : a;
  const wp = s.win_prob === null || s.win_prob === undefined ? null : Math.round(100 * s.win_prob);
  const prev = (s.previous || []).map(x => String(x).startsWith(bowl) ? String(x).slice(bowl.length).trim() : x).join(' · ');
  const over = s.target && s.need > 0 && (s.balls_left <= 0 || s.wkts >= 10);   // the chase has ended short
  const right = q.kind === 'result' && q.result ? esc(dnText(q.result, [a, b]))
    : over ? (s.need === 1 ? 'Scores level' : `<b>${esc(tcol(bowl).short)}</b> have won`)
    : s.target ? (s.need <= 0 ? `<b>${esc(tcol(bat).short)}</b> have won`
      : `Need <b>${s.need}</b> off <b>${s.balls_left}</b>${s.rrr !== null && s.rrr !== undefined ? `<span class="full-only"> · RRR ${s.rrr}</span>` : ''}<span class="full-only"><br>${esc(tcol(bowl).short)} ${esc(prev)}</span>`)
    : `${esc(tcol(bowl).short)} yet to bat${q.projected ? `<span class="full-only"><br>Projected <b>${q.projected}</b></span>` : ''}`;
  return `<div class="bug live" style="--bat:${tcol(bat).c};--bowl:${tcol(bowl).c}">
    <div class="bl">${badge(bat, 'sm')}<span class="sc">${s.runs}/${s.wkts}</span><span class="ov">${esc(s.overs_done)}<small> ov</small></span>${bat === q.team ? '<span class="you">you</span>' : ''}</div>
    <div class="br">${right}</div>
    ${wp !== null ? `<div class="wp"><i style="background:${tcol(bat).hi};width:${wp}%"></i><i style="background:${tcol(bowl).hi};width:${100 - wp}%"></i></div>
    <div class="wplab"><span>${wp}% ${esc(tcol(bat).short)}</span><span class="full-only">Partnership ${s.partnership.runs} (${s.partnership.balls})</span><span>${s.crr !== null && s.crr !== undefined ? `CRR ${s.crr}` : ''}</span></div>` : ''}
  </div>`;
}

/* the full scorecard (More > Full scorecard) */
function scoreHTML(q) {
  const s = q.state || {};
  if (s.runs === undefined) {           // before the match: toss and XI
    return `<h3>${esc(dnText(s.match, capTeams(q)))}</h3>
      <div class="sb-line">${s.format === 'test' ? (s.timeless ? 'Timeless Test' : `Test, ${s.days} days`) + (s.day_night ? ', day-night' : '') : `${s.format === 'odi' ? 'ODI' : 'T20'}, ${s.overs} overs a side`} · v ${esc(dn(s.opponent))}</div>
      <div class="sb-line">Venue: <b>${esc(s.venue || 'neutral')}</b></div>
      <div class="sb-line">Pitch: <b>${esc(s.pitch || '–')}</b></div>
      ${q.toss ? `<div class="sb-line" style="margin-top:6px">${esc(q.toss)}</div>` : ''}
      ${(s.rain || []).map(r => `<div class="sb-line">☂ ${esc(r)}</div>`).join('')}`;
  }
  const [a, b] = capTeams(q), batT = s.batting;
  const bat = s.batters.filter(x => x.batted);
  const yet = s.batters.filter(x => !x.batted).map(x => esc(x.name)).join(', ');
  return `<h3>Scorecard · ${esc(dn(batT))}</h3>
    <div class="sb-line">${esc(s.venue || 'Neutral venue')}${s.pitch ? ' · pitch: ' + esc(s.pitch) : ''}</div>
    <table class="mini"><tr><th>Batter</th><th></th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>
    ${bat.map(x => `<tr class="${x.at_crease ? 'crease' : x.out ? 'dim' : ''}"><td>${esc(x.name)}${x.on_strike ? ' *' : ''}</td>
      <td class="how">${x.out ? esc(x.how) : x.at_crease ? 'batting' : 'not out'}</td><td>${x.runs}</td><td>${x.balls}</td>
      <td>${x.fours}</td><td>${x.sixes}</td><td>${x.balls ? (100 * x.runs / x.balls).toFixed(0) : '–'}</td></tr>`).join('')}</table>
    ${yet ? `<div class="sb-line" style="margin-top:6px">Yet to bat: ${yet}</div>` : ''}
    <table class="mini"><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr>
    ${s.bowlers.map(x => `<tr><td>${esc(x.name)}</td><td>${x.overs}</td><td>${x.maidens}</td><td>${x.runs}</td><td>${x.wkts}</td>
      <td>${ballsOf(x.overs) ? (6 * x.runs / ballsOf(x.overs)).toFixed(1) : '–'}</td></tr>`).join('')}</table>
    ${s.recent.length ? `<div class="lbl" style="margin-top:14px">Recent overs</div><div class="overs">${s.recent.map(o => `<div class="orow"><span class="muted">Over ${o.over} · ${esc(o.bowler)}</span>
      <span class="balls">${o.balls.map(x => chip(x, true)).join('')}</span><b>${o.runs}</b></div>`).join('')}</div>` : ''}
    ${s.events.length ? `<div class="evs">${s.events.map(e => esc(dnText(e, [a, b]))).join('<br>')}</div>` : ''}`;
}

const cpuTag = on => on ? '<span class="cpu-tag">SUGGESTED</span>' : '';
const nameOf = (list, id) => (list.find(p => p.id === id) || {}).name || '–';

function qToss(q) {
  $('cap-q').innerHTML = `<h3>${esc(dnText(q.text, CAP.teams || []))} Bat or bowl?</h3>
    <div class="opts">${q.options.map(o => `<button class="opt ${o === q.default ? 'cpu' : ''}" data-id="${o}">${cpuTag(o === q.default)}
      <b>${o === 'bat' ? 'Bat first' : 'Bowl first'}</b></button>`).join('')}</div>`;
  $('cap-q').querySelectorAll('.opt').forEach(b => b.onclick = () => capSend(b.dataset.id));
}

/* Impact Player: the computer's suggestion, who comes in and who goes out */
function impactBoxHTML(imp, standalone) {
  if (!imp) return '';
  const all = [...imp.ins, ...imp.outs], sg = imp.suggestion;
  const outName = sg ? nameOf(all, sg.out) : '–';           // not listed when he is at the crease now
  const say = sg ? `Suggested: <b>${esc(nameOf(all, sg.in))}</b>${outName !== '–' ? ` for <b>${esc(outName)}</b>` : ''} (+${sg.gain} runs expected).`
    : 'Suggested: not now.';
  return `<div class="${standalone ? '' : 'impact-box'}">
    ${standalone ? '' : `<div class="sb-line">${say}</div>`}
    <div class="row"><select id="ib-in">${imp.ins.map(p => `<option value="${esc(p.id)}" ${sg && sg.in === p.id ? 'selected' : ''}>In: ${esc(p.name)}${p.overseas ? ' (OS)' : ''} - ${esc(statLine(p))}</option>`).join('')}</select></div>
    <div class="row" style="margin-top:6px"><select id="ib-out">${imp.outs.map(p => `<option value="${esc(p.id)}" ${sg && sg.out === p.id ? 'selected' : ''}>Out: ${esc(p.name)}${p.overseas ? ' (OS)' : ''} - ${esc(p.role)}</option>`).join('')}</select></div>
    ${standalone ? '' : `<label class="sb-line" style="display:flex;gap:6px;align-items:center;margin-top:6px;cursor:pointer"><input type="checkbox" id="ib-use" style="width:auto"> Make this substitution with my choice</label>`}
    <div class="err" id="ib-err"></div></div>`;
}
function impactChoice(imp) {
  if (!imp || !$('ib-in')) return null;
  const inn = imp.ins.find(p => p.id === $('ib-in').value), out = imp.outs.find(p => p.id === $('ib-out').value);
  if (!inn || !out) return null;
  if (imp.max_overseas !== null && inn.overseas && imp.overseas_in_xi >= imp.max_overseas) {
    $('ib-err').textContent = `Your side already has ${imp.max_overseas} overseas players, so the Impact Player must be a home player.`;
    return 'bad';
  }
  $('ib-err').textContent = '';
  return {in: inn.id, out: out.id};
}

/* bowler for the next over / batter after a wicket: the suggestion and the next two, the rest behind See all */
function qPick(q, kind) {
  const imp = q.impact, ph = (q.options[0] || {}).phase;
  const fig = p => q.state.bowlers.find(b => b.name === p.name) || {overs: '0.0', maidens: 0, runs: 0, wkts: 0};
  const card = p => {
    const sug = p.id === q.default, tag = sug ? '<span class="tag-s">SUGGESTED</span>' : '';
    if (kind === 'bowler' && capTest(q)) return testBowlerCard(p, sug, fig(p));
    if (kind === 'bowler') {
      const f = fig(p);
      return `<button class="bopt ${sug ? 'sug' : ''}" data-id="${esc(p.id)}">${kindIcon(p.kind)}<div class="bo-m"><b>${esc(p.name)}${osTag(p)}${tag}</b>
        <span class="fig">${+f.overs || f.runs ? `${f.overs}-${f.maidens}-${f.runs}-${f.wkts}` : 'Yet to bowl'}</span>
        <span class="full-only small">${esc(p.kind || p.role)} · expected econ${ph ? ' (' + ph + ')' : ''} ${n1(p.phase_econ)} · ${p.est ? 'est.' : 'career'} ${bowlFig(p).replace('bowl avg', 'avg')}</span></div>
        <span class="left"><b>${esc(p.quota_left)}</b> left</span></button>`;
    }
    return `<button class="bopt ${sug ? 'sug' : ''}" data-id="${esc(p.id)}"><div class="bo-m"><b>${esc(p.name)}${osTag(p)}${tag}${q.nightwatchman && p.id === q.nightwatchman ? '<span class="tag-s">NIGHTWATCHMAN</span>' : ''}</b>
      <span class="fig">${esc(p.role)}</span>
      <span class="full-only small">${p.est ? 'est. ' : ''}avg ${n1(p.bat_avg)} · SR ${n1(p.bat_sr)} · expected SR${ph ? ' (' + ph + ')' : ''} ${n1(p.phase_sr)}</span></div>
      ${p.slot ? `<span class="left full-only">#${p.slot}</span>` : ''}</button>`;
  };
  let all = false;
  const draw = () => {
    const use = $('ib-use') && $('ib-use').checked, ic = use ? impactChoice(imp) : null;
    let opts = q.options;
    const rank = kind === 'bowler'                // the computer's pick, then real bowlers by expected economy
      ? p => (p.id === q.default ? -1e6 : 0) + (p.overs_per_match >= 1 ? 0 : 1000) + (capTest(q) ? p.exp_avg || 99 : p.phase_econ || 99)
      : p => (p.id === q.default ? -1e6 : 0) + opts.indexOf(p);
    opts = [...opts].sort((a, b) => rank(a) - rank(b));
    if (ic && ic !== 'bad') {                     // the substitute can bowl / bat at once
      const sub = imp.ins.find(p => p.id === ic.in);
      opts = opts.filter(p => p.id !== ic.out).concat([{...sub, quota_left: 'full', role: sub.role + ' - Impact sub'}]);
    }
    $('cap-opts').innerHTML = (all ? opts : opts.slice(0, 3)).map(card).join('');
    $('cap-all').style.display = all || opts.length <= 3 ? 'none' : '';
    $('cap-opts').querySelectorAll('.bopt').forEach(b => b.onclick = () => {
      const c = $('ib-use') && $('ib-use').checked ? impactChoice(imp) : null;
      if (c === 'bad') return;
      capSend(kind === 'bowler' ? {bowler: b.dataset.id, impact: c} : {batter: b.dataset.id, impact: c});
    });
  };
  capShow(kind, `<h3>${kind === 'bowler' ? `Over ${q.over}: who bowls?` : 'Wicket! Who’s in?'}</h3>
    ${kind === 'batter' && q.nightwatchman ? `<div class="sb-line">${q.left_today} overs left today: a nightwatchman is suggested.</div>` : ''}
    <div id="cap-opts"></div><button class="lnk" id="cap-all">See all ${kind === 'bowler' ? 'bowlers' : 'batters'}</button>
    ${imp ? `<details class="ib-fold"><summary>Impact Player${imp.suggestion ? '<span class="tag-s">SUGGESTED</span>' : ''}</summary>${impactBoxHTML(imp, false)}</details>` : ''}`,
    kind === 'bowler' ? 'Choose the bowler' : 'Choose the batter');
  draw();
  if (kind === 'bowler') coachBowler();
  $('cap-all').onclick = () => { all = true; draw(); };
  ['ib-use', 'ib-in', 'ib-out'].forEach(id => { if ($(id)) $(id).onchange = draw; });
}

/* Impact Player on its own: one card (bring on X for Y?) with Yes / Not now; anyone else behind a fold */
function qImpact(q) {
  const imp = q.impact, sg = imp.suggestion, all = [...imp.ins, ...imp.outs];
  capShow('impact', sg
    ? `<h3>Impact Player</h3>
      <div class="ib-card">Bring on <b>${esc(nameOf(all, sg.in))}</b> for <b>${esc(nameOf(all, sg.out))}</b>? <span class="muted">(+${sg.gain} runs expected)</span></div>
      <div class="sh-row"><button class="btn go" id="ib-yes">Yes</button><button class="btn sec" id="ib-wait">Not now</button></div>
      <details class="ib-fold"><summary>Someone else</summary>${impactBoxHTML(imp, true)}
        <button class="btn sec" id="ib-make" style="margin-top:8px">Make this substitution</button></details>`
    : `<h3>Impact Player</h3><div class="sb-line">${esc(q.moment)}: the suggestion is to wait.</div>${impactBoxHTML(imp, true)}
      <div class="sh-row"><button class="btn sec" id="ib-make">Make this substitution</button><button class="btn go" id="ib-wait">Not now</button></div>`,
    'Impact Player');
  $('ib-make').onclick = () => { const c = impactChoice(imp); if (c && c !== 'bad') capSend(c); };
  if ($('ib-yes')) $('ib-yes').onclick = () => capSend(null);
  $('ib-wait').onclick = () => capSend({});
}

/* what the one man you are did in the match: "34 (22) · 1-28 (4) · 2 catches" */
const mineLine = m => [...m.bat.map(b => `${b.runs}${b.out ? '' : '*'} (${b.balls})`), ...m.bowl.map(w => `${w.wickets}-${w.runs} (${w.overs})`),
  m.catches ? `${m.catches} catch${m.catches > 1 ? 'es' : ''}` : ''].filter(Boolean).join(' · ') || 'did not bat or bowl';
function qResult(q) {
  capShow('result', `<h3>${esc(dnText(q.result || 'Match over', CAP.teams || []))}</h3>
    ${/^No result/.test(q.result || '') ? '<div class="sb-line">Rain: too few overs were played for a result.</div>' : ''}
    ${(q.scores || []).map(s => `<div class="sb-line">${esc(dnText(s, CAP.teams || []))}</div>`).join('')}
    ${q.pom && q.pom.name ? `<div class="sb-line">Player of the match: <b>${esc(q.pom.name)}</b> (${esc(dn(q.pom.team))})</div>` : ''}
    ${q.mine ? `<div class="sb-line mine"><b>You</b> ${esc(mineLine(q.mine))}</div>` : ''}
    ${mpResultSeries()}
    <div class="cap-actions"><button class="btn sec" id="cap-res-card">Full scorecard</button><button class="btn go" id="cap-cont">${mpResultNext()}</button></div>`, mpResultNext());
  $('cap-cont').onclick = () => capSend(null);
  $('cap-res-card').onclick = () => resultCard(q);
  if ($('v-captain').classList.contains('live')) $('cap-main').onclick = () => capSend(null);
}

/* the match over in full screen: how it ended, over the view, before the screen changes to the match's pages */
async function fullEnd() {
  let r = null;
  try { r = await api('/api/results'); } catch (e) { /* the pages say so */ }
  const go = () => { closeSheet(); document.body.classList.remove('cap-ask'); showResults(); };
  if (!r || !BAT3D.isFull()) { go(); return; }
  const tt = r.teams || CAP.teams || [], one = r.fixtures && r.fixtures.length === 1 ? r.fixtures[0] : null;
  const say = r.result || (one && one.result) || (r.winner ? dn(r.winner) + ' win' : 'Match over');
  document.body.classList.add('cap-ask');
  openSheet(`<h3>${esc(dnText(say, tt))}</h3>
    ${one && Array.isArray(one.scores) ? one.scores.map(s => `<div class="sb-line">${esc(dnText(typeof s === 'string' ? s : [s.team, s.score].filter(Boolean).join(' '), tt))}</div>`).join('') : ''}
    <div class="cap-actions"><button class="btn go" id="cap-end">${one ? 'See the scorecard' : 'See the results'}</button></div>`);
  $('cap-end').onclick = go;
  actMain(one ? 'See the scorecard' : 'See the results', go, false);
}

/* the result pause's full scorecard: every innings of the match just played, before the next one starts */
async function resultCard(q) {
  const box = $('v-captain').classList.contains('live') ? $('bsheet-in') : $('cap-q');
  let d;
  try { d = await api('/api/captain/card' + (mpOn() ? '?token=' + encodeURIComponent(MP.token) : '')); }
  catch (e) { toast(e.message, true); return; }
  if (CAP.q !== q || CAP.qid !== q.id) return;          // played on meanwhile
  MC = {c: d.card, d, f: {}, inn: 0};
  const draw = () => {
    box.innerHTML = `<h3>${esc(dnText(q.result || 'Match over', CAP.teams || []))}</h3>
      <div class="res-card">${mcScorecard()}</div>
      <div class="cap-actions"><button class="btn sec" id="cap-card-back">Back</button><button class="btn go" id="cap-cont">${mpResultNext()}</button></div>`;
    box.querySelectorAll('[data-inn]').forEach(b => b.onclick = () => { MC.inn = +b.dataset.inn; draw(); });
    $('cap-card-back').onclick = () => qResult(q);
    $('cap-cont').onclick = () => capSend(null);
  };
  draw();
}

/* two players, best of 3 / 5: the series score on the result pause (the match just played counts) */
function mpSeries() { return mpOn() && MP.series && MP.series.of > 1 && !MP.series.league ? MP.series : null; }
function mpResultSeries() {
  const sr = mpSeries();
  return sr ? `<div class="series-now">${mpSeriesLine(sr, MP.names, false)}</div>` : '';
}
function mpResultNext() {
  const sr = mpSeries();
  if (!sr) return 'Continue';
  const left = sr.of - sr.finished, [a, b] = sr.wins;
  // a Test series plays every Test unless the room stops once it is decided
  const over = left === 0 || ((!sr.test || sr.best_of) && Math.abs(a - b) > left);
  return over ? 'See the series results' : `Next ${sr.test ? 'Test' : 'match'} (${sr.finished + 1} of ${sr.of}) →`;
}

/* ball by ball: aggression bars (1-9, 5 = as real sides play this situation; docs/match_play_design.md). Only the
   striker's bars show; a chip opens the non-striker's. Simple shows the word, Full the number too. */
const BAT_WORD = {1: 'Block', 2: 'Defend', 3: 'Careful', 4: 'Steady', 5: 'Normal', 6: 'Positive', 7: 'Attack',
  8: 'Hit out', 9: 'Slog'};
const BOWL_WORD = {1: 'Contain', 2: 'Very tight', 3: 'Tight', 4: 'Steady', 5: 'Normal', 6: 'Probing', 7: 'Attack',
  8: 'Very attacking', 9: 'All-out attack'};
function barsHTML(key, val, words) {
  return `<div class="cbars" data-key="${esc(key)}" role="radiogroup" aria-label="${words === BAT_WORD ? 'Batting approach' : 'Bowling plan'}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(i =>
    `<button class="${i === val ? 'on' : i < val ? 'lit' : ''} ${i === 5 ? 'mid' : ''}" data-v="${i}" role="radio" tabindex="${i === val ? 0 : -1}" aria-checked="${i === val}" title="${i}: ${words[i]}" aria-label="${words[i]}"
      style="--bc:hsl(${215 - (i - 1) * 27},85%,${i === 5 ? 60 : 56}%)"><i style="height:${30 + i * 7.5}%"></i><small class="full-only">${i}</small></button>`).join('')}</div>`;
}
function qBall(q) {
  const bat = q.side === 'bat';
  CAP.vals = {}; CAP.view = 'st';
  if (bat) { CAP.vals[q.striker.id] = q.striker.bars; if (!q.you) CAP.vals[q.non_striker.id] = q.non_striker.bars; }
  else CAP.vals[q.bowler.id] = q.bowler.bars;
  const test = q.unit === 'over';              // a Test: the bars are set before an over
  const send = (until, more) => { CAP.keys = null; HL.stop(); capSend({...(bat ? {bat: CAP.vals} : {bowl: CAP.vals}), until, ...(bat && q.tail ? {farm: !!q.tail.on} : {}), ...(bat ? mpShot() : {}), ...(more || {})}); };
  const until = q.you ? {all: 'ball'}[oneLen()] || oneLen() : capLen() === 'key' ? 'key' : test ? 'over' : 'ball';     // Key moments: the engine plays on between them
  const next = () => { if (!CAP.preparing) b3On(q) ? b3Ball(q, until) : send(until); };
  CAP.send = send;
  drawBars();                                  // after CAP.send: a Test's Declare / Change bowler chips use it
  BAT3D.onNext(next);                          // a tap on the 3D view between balls bowls the next one
  actMain(test ? MAIN_OVER : MAIN_LABEL.ball, next, true);
  btns(false);
  if (b3On(q)) b3Ready(q);
  $('cap-over-btn').textContent = test ? 'Sim session' : 'Sim over';
  $('cap-over-btn').onclick = () => send(test ? 'session' : 'over');
  $('cap-sim-ses').onclick = () => { closeSheet(); send('session'); };
  $('cap-sim-day').onclick = () => { closeSheet(); send('day'); };
  // he was playing the balls of this Test: a new innings (or the play after a day skipped) goes on ball by ball
  if (test && q.can_play && CAP.testBalls === q.match_key && b3PrefOf(q) && !B3_FAILED) { send('balls'); return; }
  $('cap-sim-wkt').onclick = () => { closeSheet(); send('wicket'); };
  CAP.keys = e => {
    if (/INPUT|SELECT|TEXTAREA|BUTTON|A/.test(e.target.tagName) || sheetOpen()) return;
    if (/^[1-9]$/.test(e.key)) setBars(+e.key);
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); next(); }
  };
  coachBall(q);
}
/* two players, batting (step 11): this ball's intent (it sets the striker's bars for the ball, as a shot played in
   3D does) and the length he expects. A right guess is beaten less, a wrong one a little more, against a ball the
   other player bowled by hand (engine/ballmodel.py GUESS_G); both stay until changed. */
const MPS = {intent: '', guess: ''};
const MPS_INT = [['', 'Bars'], ['leave', 'Leave'], ['block', 'Block'], ['ground', 'Ground'], ['loft', 'Loft']];
const MPS_GS = [['', 'Any'], ['yorker', 'Yorker'], ['full', 'Full'], ['good', 'Good'], ['short', 'Short']];
const mpShot = () => mpOn() && MPS.intent ? {shot: {intent: MPS.intent, q: 0, ...(MPS.guess ? {guess: MPS.guess} : {})}} : {};
function mpPlayHTML() {
  const row = (lab, key, opts) => `<div class="mp-play" role="radiogroup" aria-label="${lab}"><span>${lab}</span>${opts.map(([v, w]) =>
    `<button type="button" data-${key}="${v}" class="${MPS[key === 'int' ? 'intent' : 'guess'] === v ? 'on' : ''}" aria-checked="${MPS[key === 'int' ? 'intent' : 'guess'] === v}">${w}</button>`).join('')}</div>`;
  return row('This ball', 'int', MPS_INT) + (MPS.intent ? row('Expecting', 'gs', MPS_GS) : '');
}
function mpPlayWire() {
  $('cap-bars').querySelectorAll('.mp-play button').forEach(b => b.onclick = () => {
    if (b.dataset.int !== undefined) { MPS.intent = b.dataset.int; if (!MPS.intent) MPS.guess = ''; }
    else MPS.guess = b.dataset.gs;
    drawBars();
  });
}
/* the ball just bowled by hand, for the reveal: "Starc bowled an outswinger, good length" and the guess */
function mpBowledLine(lb) {
  const b = lb.bowled;
  if (!b) return '';
  const len = b.y < 0.25 ? 'full toss' : (typeof HK !== 'undefined' ? HK.word(b.y, b.spin, b.speed / 3.6) : '') + ' length';
  const kind = (typeof B3BALL !== 'undefined' && B3BALL.BALLS[b.kind]) || b.kind;
  let s = `${esc(sur(lb.bowler))} bowled <b>${esc(kind)}</b>, ${esc(len.replace('yorker length', 'yorker'))}, ${Math.round(b.speed)} km/h`;
  const gs = lb.shot && lb.shot.guess;
  if (gs) {
    const w = b.y < 0.25 ? 'yorker' : HK.word(b.y, b.spin, b.speed / 3.6);
    s += ` · ${esc(sur(lb.batter))} expected ${gs} ${w === gs ? '<b style="color:var(--green)">✓ read it</b>' : '✗'}`;
  }
  return s;
}
/* the captain's plan for the one man you are: what he wants, and whether your bars fit it */
function planHTML(q, v) {
  const p = q.you.plan, [lo, hi] = p.bars;
  return `<div class="cap-plan ${v >= lo && v <= hi ? 'fits' : ''}"><small>${CAP.one && CAP.one.leads ? 'Coach' : 'Captain'}</small> ${esc(p.text)}</div>`;
}
function drawBars() {
  const q = CAP.q, bat = q.side === 'bat';
  const who = bat ? (CAP.view === 'ns' ? q.non_striker : q.striker) : q.bowler, other = CAP.view === 'ns' ? q.striker : q.non_striker;
  const words = bat ? BAT_WORD : BOWL_WORD, v = CAP.vals[who.id];
  const chips = (bat && !q.you ? `<button class="ns-chip" id="cap-ns">${CAP.view === 'ns' ? 'Back to striker' : `${esc(sur(other.name))}: ${BAT_WORD[CAP.vals[other.id]]} &#9662;`}</button>` : '')
    + (capTest(q) ? testBarChips(q) : '');
  $('cap-bars').innerHTML = `${q.you ? planHTML(q, v) : ''}<div class="bars-h"><span class="who"><b>${esc(sur(who.name))}</b>’s ${bat ? 'approach' : 'plan'}</span>
      <button class="info" id="cap-info" title="How the bars work">i</button>
      ${chips ? `<span class="bh-chips">${chips}</span>` : ''}
      ${b3Can(q) ? (bat ? `<button class="b3-tog ${b3PrefOf(q) ? 'on' : ''}" id="cap-b3" aria-pressed="${b3PrefOf(q)}" title="Face the ball yourself in 3D: swipe or drag to play each shot">&#127951; Play shots</button>`
        : `<button class="b3-tog ${b3PrefOf(q) ? 'on' : ''}" id="cap-b3" aria-pressed="${b3PrefOf(q)}" title="Bowl each ball yourself in 3D: aim, pick the ball, time the release">&#127919; Bowl yourself</button>`) : ''}
      ${capTest(q) ? testPlayChip(q) : ''}
      <span class="word"><small class="full-only">${v} · </small>${words[v]}</span></div>${barsHTML(who.id, v, words)}${bat && mpOn() && CAP.view !== 'ns' ? mpPlayHTML() : ''}`;
  if (bat && mpOn()) mpPlayWire();
  $('cap-bars').querySelectorAll('.cbars button').forEach(b => {
    b.onclick = () => setBars(+b.dataset.v);
    b.onkeydown = e => {
      const step = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1}[e.key];
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      setBars((+b.dataset.v + 8 + step) % 9 + 1);
    };
  });
  const strip = $('cap-bars').querySelector('.bh-chips');
  if (strip) {                                // chips cut off on a phone: fade the edge until scrolled to the end
    const fade = () => strip.classList.toggle('more', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1);
    fade(); strip.onscroll = fade;
  }
  if ($('cap-ns')) $('cap-ns').onclick = () => { CAP.view = CAP.view === 'ns' ? 'st' : 'ns'; drawBars(); };
  if ($('cap-b3')) $('cap-b3').onclick = () => b3Toggle(q);
  if (capTest(q) && CAP.send) testBarWire(q, CAP.send);
  $('cap-info').onclick = () => { CAP.sheetKind = 'info'; openSheet(bat
    ? `<h3>Approach</h3><p>Higher = more runs, more risk. 5 is how real teams bat here.</p><p class="muted" style="margin-top:8px">Keys 1–9, Space = next ${q.unit === 'over' ? 'over' : 'ball'}.</p>
       ${q.unit === 'over' ? '<p class="muted small" style="margin-top:8px">In a Test the bars trade time, not runs: batting faster costs wickets at about the same rate, so an innings is shorter, not smaller. Lower bars last longer.</p>' : ''}
       <p class="muted small full-only" style="margin-top:8px">Lower: fewer of both. Far from 5 costs, more so when a wicket is dear. Each batter keeps his own bars, so they swap with the strike.</p>`
    : `<h3>Plan</h3><p>Higher = more wickets, more runs. 5 is a normal plan.</p><p class="muted" style="margin-top:8px">Keys 1–9, Space = next ball.</p>
       <p class="muted small full-only" style="margin-top:8px">Attack takes more wickets but leaks runs; contain saves runs but takes fewer wickets.</p>`); };
}
function setBars(v) {
  const q = CAP.q;
  if (!q || q.kind !== 'ball') return;
  const who = q.side === 'bat' ? (CAP.view === 'ns' ? q.non_striker : q.striker) : q.bowler;
  const tabbing = document.activeElement.closest('.cbars');
  CAP.vals[who.id] = v;
  if (q.side === 'bowl') BAT3D.setField(v);             // the men move at once in 3D
  drawBars();
  if (tabbing) $('cap-bars').querySelector('[aria-checked=true]')?.focus({preventScroll: true});
}
BAT3D.onField(setBars);
document.addEventListener('keydown', e => {
  if (document.body.dataset.view !== 'v-captain') return;             // another page is open: its keys are not the match's
  if (sheetOpen() || e.defaultPrevented || (e.target.closest('button') && ['Enter', ' '].includes(e.key) && !BAT3D.busy())) return;
  if (BAT3D.onKey(e)) { e.preventDefault(); return; }
  if (CAP.keys) CAP.keys(e);
});

/* Play shots (webui/bat3d.js, docs/physics_play_research.md): the person faces the ball in 3D and swipes; the shot
   goes with the ball's answer, the engine rolls the ball, and the 3D view shows what it decided. In T20s and ODIs,
   one person (two players would need the timing judged on the server). On unless the person turns it off
   (remembered; a new key, so an old "off" from before it was the default does not stick). If 3D fails it is off
   until the page is loaded again, not for good.
   Bowl yourself (docs/bowling_plan.md): the same view from the bowler's end: the person aims, picks the ball and
   times the release; where it pitched and passed goes with the answer ({ball}) and the engine rolls the outcome
   given it. Off until turned on (its own key): bowling every ball takes longer than the bars, and a captain who
   only sets plans should not find it on. */
const B3_KEY = 'lo.play3d', B3B_KEY = 'lo.bowl3d';
let B3_FAILED = false;
const b3Pref = () => lsGet(B3_KEY) !== '0' && !B3_FAILED;
const b3BowlPref = () => lsGet(B3B_KEY) === '1' && !B3_FAILED;
const b3PrefOf = q => (q && q.side === 'bowl' ? b3BowlPref() : b3Pref());
// (two players: the bowler may bowl in 3D; the batter chooses an intent and a guess, as the ball is not known
// until both have chosen: docs/bowling_plan.md step 11)
const b3Can = q => !!q && q.kind === 'ball' && (q.side === 'bowl' || (q.side === 'bat' && !mpOn())) && q.unit !== 'over' && BAT3D.supported();
const b3On = q => b3Can(q) && b3PrefOf(q);
function b3Turn(q, on) {
  B3_FAILED = false;
  lsSet(q.side === 'bowl' ? B3B_KEY : B3_KEY, on ? '1' : '0');
}
function b3Toggle(q) {
  if (CAP.b3 || CAP.qid !== q.id) return;
  if (q.by_ball && b3On(q)) { CAP.testBalls = ''; CAP.send('overs'); return; }     // a Test: the rest of the over is played, then over by over
  const enable = !b3On(q);
  b3Turn(q, enable);
  drawBars();
  $('cap-b3')?.focus({preventScroll:true});
  if (b3On(q)) b3Ready(q);
  else {
    CAP.preparing = null;
    BAT3D.unmount();
    $('cap-last').hidden = true;
    $('cap-main').innerHTML = MAIN_LABEL.ball;
    $('cap-main').disabled = false;
    $('hl-box').classList.remove('preparing');
    HL.idle($('hl-box'), nextBall(q));
  }
}
// A lost canvas cannot accept a release or shot. Retain any submitted answer
// and let the next poll render it once, without asking the player to resubmit.
function pitchLost() {
  const q = CAP.q, pending = CAP.b3;
  B3_FAILED = true;
  CAP.b3 = CAP.preparing = null;
  const box = $('hl-box');
  box.classList.remove('preparing');
  BAT3D.unmount();
  toast('3D interrupted. Continue in 2D or switch 3D back on.', true);
  if (pending?.next) { capRender(pending.next); return; }
  if (q?.kind === 'drs' && CAP.qid === q.id) { qDrs(q); return; }         // the umpire still waits for the review: ask it here
  if (q?.kind === 'ball' && CAP.qid === q.id && pending?.st !== 'wait') {
    HL.idle(box, nextBall(q)); qBall(q);
  }
}
function b3Ready(q) {
  if (tutorialOpen()) return;                  // the tutorial has the view; it readies this ball when it closes (tutorialEnd)
  const box = $('hl-box'), main = $('cap-main');
  const ticket = CAP.preparing = {};
  box.addEventListener('pitchlost', pitchLost);
  if (!box.querySelector('.b3-wrap')) box.classList.add('preparing');
  main.disabled = true;
  main.textContent = 'Preparing…';
  const toggle = $('cap-b3'), original = toggle?.innerHTML;
  if (toggle) toggle.textContent = 'Use 2D';
  BAT3D.ready(box, q).then(() => {
    if (CAP.preparing !== ticket || CAP.q !== q) return;
    main.textContent = q.side === 'bowl' ? 'Start run-up' : 'Face ball';
    BAT3D.onReview(last => {
      const el = $('cap-last');
      el.hidden = !last;
      el.textContent = last ? (last.over - 1) + '.' + last.ball + '  ·  ' + Math.round(last.speed) + ' km/h  ·  ' + last.verdict : '';
    });
  }).catch(err => {
    if (CAP.preparing !== ticket || CAP.q !== q) return;
    main.innerHTML = MAIN_LABEL.ball;
    BAT3D.unmount();
    B3_FAILED = true; toast((q.side === 'bowl' ? 'Bowl yourself' : 'Play shots') + ' needs 3D: ' + err.message, true);
    drawBars(); HL.idle(box, nextBall(q));
  }).finally(() => {
    if (CAP.preparing !== ticket) return;
    CAP.preparing = null;
    box.classList.remove('preparing');
    if (toggle) toggle.innerHTML = original;
    if (CAP.q === q) { main.disabled = false; focusDecision(); }
  });
}
/* a 3D ball is at the bat with no result yet, and it was sent within the last second or so (then the usual pace) */
const b3Waiting = () => !mpOn() && !!CAP.b3 && CAP.b3.st === 'wait' && Date.now() - CAP.sentAt < 1200;
/* what this shot makes of the coming ball, from the results the engine worked out beforehand for every shot (the
   question's `ready`; engine/match.py: ready_balls, ready_key, and ballmodel.py: q_step, which this follows): the
   same dice roll the ball when the shot arrives, so it is the ball that will be scored. Null: wait for the server. */
function b3Known(q, a) {
  const R = q.ready;
  if (!R || typeof a.wide !== 'boolean') return null;
  const c = a.contact || '', feet = c === 'miss' ? a.feet || '' : (c === 'middle' || c === 'edge') && a.feet === 'leg' ? 'leg' : '';
  let i = R.of[a.wide ? 'wide' : [a.intent, c, feet, a.lbw === false ? '0' : ''].join('|')];
  if (i && typeof i === 'object') i = i[Math.floor(a.q * 20 + 20.5)];
  if(Array.isArray(i)){
    if(!R.rope || !Number.isFinite(a.angle))return null;
    const p=[0,0,-1.05], h=q.striker.hand==='left' ? -1 : 1;
    const delta=BP.oval(R.rope).toRope(p,a.angle,h)-BP.toRope(p,a.angle,h);
    i=i[Number(delta.toFixed(5))<=i[0] ? 1 : 2];
  }
  return Number.isInteger(i) && R.balls[i] ? {...R.base, ...R.balls[i], shot: a} : null;
}
/* bowl the ball in 3D; the shot is sent the moment it is played, while the ball is still on its way */
function b3Ball(q, until) {
  if (CAP.b3 || CAP.q !== q || CAP.qid !== q.id) return;
  CAP.keys = null; btns(true); coachHide(true);
  const pending = CAP.b3 = {q, st: 'bowl'};
  BAT3D.onAbort(() => {
    if (CAP.b3?.q !== q) return;
    CAP.b3 = null; CAP.qid = null;
    BAT3D.unmount();
    mpOn() ? mpPoll() : poll();
  });
  // two players: the ball waits for the batter's choice (up to his shot clock, or a minute)
  if (mpOn()) BAT3D.waitFor(MP.deadline ? Math.max(9000, MP.deadline - Date.now() + 3000) : 60000, 'Waiting for the batter to choose…');
  // (bowling it himself, what is sent is his ball: where it pitched and passed, as the view drew it)
  BAT3D.bowl($('hl-box'), q, a => {
    if (CAP.b3 !== pending || CAP.q !== q) return;
    pending.st = 'wait';
    const {padReview,...action}=a;
    const drs=!mpOn() && q.reviews>0 && !q.free_hit && !q.nets &&
      (q.side==='bowl' || !!padReview || ['miss','pad_out','edge'].includes(a.contact));
    CAP.send(until, {...(q.side==='bowl'?{ball:action}:{shot:action}),...(drs?{drs:true,pad:padReview}:{})});
    // Only the server can confirm a reviewable ball. Never show a speculative wicket.
    const ev = !drs && q.side === 'bat' ? b3Known(q, action) : null;
    if (ev) b3Show(pending, ev);
  }).catch(err => {
    if (CAP.b3 !== pending) return;
    CAP.b3 = null;
    toast(err.message, true);
    btns(false);
  });
}
/* the status after a played shot: the 3D view shows the person's ball first (it leaves the 2D replay), then the
   screen moves on with the newest status. True while it is showing. A poll already on its way when the shot was
   sent can still bring the question just played: it is passed over, or the page would take it for the answer and
   replay that question's last ball in 2D. */
function b3Intercept(st, q) {
  const b = CAP.b3;
  if (!b) return false;
  if (q.id <= b.q.id) {
    // shown, but the server still asks for that ball: the answer never got there, so ask him again
    if (b.st !== 'done' || CAP.answered === b.q.id || Date.now() - CAP.sentAt < 3000) return true;
    CAP.b3 = null; CAP.qid = null; BAT3D.unmount();
    return false;
  }
  if (q.match_key !== b.q.match_key) {
    CAP.b3 = null; BAT3D.unmount();
    return false;
  }
  if (q.kind==='drs' && b.st==='wait' && q.delivery_n===b.q.delivery_n) {
    if (CAP.q?.id===q.id && CAP.qid==='sent' && Date.now()-CAP.sentAt<3000) return true;
    CAP.q=q; CAP.qid=q.id;
    BAT3D.requestReview(q,(review,pad)=>{
      if (CAP.b3===b && CAP.q===q) capSend({review,pad});
    });
    return true;
  }
  if (b.st === 'show') {
    if (!b.next || q.id >= b.next.captain.pending.id) b.next = st;
    return true;
  }
  if (b.st === 'done') { b3Seen(b, q); return false; }
  if (b.st !== 'wait') {
    CAP.b3 = null;
    BAT3D.unmount();
    return false;
  }
  const ev = (q.since || []).find(e => e.innings === b.q.state.innings && e.n === b.q.delivery_n && (e.shot || e.bowled));
  if (!ev) { CAP.b3 = null; BAT3D.unmount(); return false; }
  b.next = st;
  b3Show(b, ev);
  return true;
}
/* show the ball's result, then the next question, or if that is still on its way (a slow connection) wait for it */
function b3Show(b, ev) {
  b.st = 'show'; b.ev = ev;
  BAT3D.result(ev, () => {
    if (CAP.b3 !== b) return;
    if (!b.next) { b.st = 'done'; poll(); return; }
    b3Seen(b, b.next.captain.pending);
    capRender(b.next);
  });
}
/* the ball has been seen: it is not replayed in 2D with the next question */
function b3Seen(b, q) {
  CAP.b3 = null;
  q.since = (q.since || []).filter(x => !(x.innings === b.ev.innings && x.n === b.ev.n));
}

/* the XI: the suggested side as a list and one button; editing (order, keeper, swaps, substitutes) behind Edit */
function qXI(q) {
  const by = Object.fromEntries(q.options.map(p => [p.id, p]));
  const cpu = new Set(q.default.xi);
  let xi = [...q.default.xi], keeper = q.default.keeper, subs = [...q.default.subs];
  const maxOS = q.max_overseas, nSubs = q.n_subs;
  const ROLE_ICON = {WK: '🧤', Batter: '🏏', 'All-rounder': '✦', Pace: '●', Spin: '◐'};
  const compact = () => {
    $('cap-q').innerHTML = `<h3>Your XI</h3>
      <div class="sb-line">${esc(dnText(q.toss, CAP.teams || []))} You ${q.batting_first ? 'bat' : 'bowl'} first.</div>
      <ol class="xi-compact">${xi.map(id => { const p = by[id]; return `<li><span class="ri" title="${esc(p.role)}">${ROLE_ICON[p.role] || '·'}</span>${esc(p.name)}${osTag(p)}${id === keeper ? ' <span class="muted small">(wk)</span>' : ''}</li>`; }).join('')}</ol>
      ${nSubs && subs.length ? `<div class="sb-line full-only">Impact substitutes: ${subs.map(id => esc(by[id].name)).join(', ')}</div>` : ''}
      <div class="cap-actions"><button class="btn go big" id="xi-cpu">Use this XI</button><button class="btn sec" id="xi-edit">Edit</button></div>`;
    $('xi-cpu').onclick = () => capSend(null);
    $('xi-edit').onclick = draw;
  };
  const draw = () => {
    const os = xi.filter(id => by[id].overseas).length;
    subs = subs.filter(id => !xi.includes(id));
    const errs = [];
    if (xi.length !== 11) errs.push(`pick 11 (${xi.length} now)`);
    if (maxOS !== null && os > maxOS) errs.push(`at most ${maxOS} overseas (${os} now)`);
    if (!xi.includes(keeper)) errs.push('choose a keeper in the XI');
    const sel = (id, i) => { const p = by[id]; return `<li class="${cpu.has(id) ? 'cpu' : ''}"><span class="n">${i + 1}</span>
      <span class="nm">${esc(p.name)}${osTag(p)}<br><span class="st">${esc(statLine(p))}</span></span>
      <label class="st" title="Wicketkeeper"><input type="radio" name="xi-wk" value="${esc(id)}" ${id === keeper ? 'checked' : ''}> wk</label>
      <button data-up="${i}" title="Bat higher">↑</button><button data-dn="${i}" title="Bat lower">↓</button>
      <button data-rm="${esc(id)}" title="Drop from the XI">✕</button></li>`; };
    const rest = q.options.filter(p => !xi.includes(p.id));
    $('cap-q').innerHTML = `<h3>Name your XI${nSubs ? ` and ${nSubs} Impact substitutes` : ''}</h3>
      <div class="sb-line">${esc(dnText(q.toss, CAP.teams || []))} You ${q.batting_first ? 'bat' : 'bowl'} first.</div>
      <div class="xi-cols">
        <div><div class="lbl" style="margin-top:10px">Batting order</div><ul class="xi-list">${xi.map(sel).join('')}</ul></div>
        <div><div class="lbl" style="margin-top:10px">Rest of the squad</div><ul class="xi-list">${rest.map(p => `<li class="${cpu.has(p.id) ? 'cpu' : ''}">
          <span class="nm">${esc(p.name)}${osTag(p)}<br><span class="st">${esc(statLine(p))}</span></span>
          ${nSubs ? `<label class="st"><input type="checkbox" data-sub="${esc(p.id)}" ${subs.includes(p.id) ? 'checked' : ''}> sub</label>` : ''}
          <button data-add="${esc(p.id)}" title="Add to the XI">+ XI</button></li>`).join('')}</ul></div>
      </div>
      <div class="xi-status">${xi.length}/11 · overseas ${os}${maxOS !== null ? '/' + maxOS : ''} · keeper ${esc((by[keeper] || {}).name || '–')}${nSubs ? ` · substitutes ${subs.length}/${nSubs}` : ''}
        ${errs.length ? `<div class="bad">${errs.join('; ')}</div>` : ''}</div>
      <div class="cap-actions"><button class="btn go" id="xi-ok" ${errs.length ? 'disabled' : ''}>Confirm XI</button>
        <button class="btn sec" id="xi-cpu">Use the suggested XI</button></div>`;
    const el = $('cap-q');
    el.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const i = +b.dataset.up; if (i > 0) { [xi[i - 1], xi[i]] = [xi[i], xi[i - 1]]; draw(); } });
    el.querySelectorAll('[data-dn]').forEach(b => b.onclick = () => { const i = +b.dataset.dn; if (i < xi.length - 1) { [xi[i + 1], xi[i]] = [xi[i], xi[i + 1]]; draw(); } });
    el.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { xi = xi.filter(x => x !== b.dataset.rm); draw(); });
    el.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
      if (xi.length < 11) { xi.push(b.dataset.add); draw(); } else toast('The XI is full - drop someone first.'); });
    el.querySelectorAll('[data-sub]').forEach(b => b.onchange = () => {
      const id = b.dataset.sub;
      subs = b.checked ? [...subs, id] : subs.filter(x => x !== id);
      if (subs.length > nSubs) { subs = subs.filter(x => x !== id); toast(`At most ${nSubs} substitutes.`); }
      draw(); });
    el.querySelectorAll('input[name=xi-wk]').forEach(r => r.onchange = () => { keeper = r.value; draw(); });
    $('xi-ok').onclick = () => capSend({xi, keeper, subs});
    $('xi-cpu').onclick = () => capSend(null);
  };
  compact();
}

/* the More sheet: Sim, highlights, my decisions, detail, the full scorecard, stop */
function moreSheet() {
  CAP.sheetKind = 'more'; openSheet('');
  $('bsheet-in').appendChild($('cap-more'));
  const ball = CAP.q && CAP.q.kind === 'ball' && CAP.qid === CAP.q.id;
  $('cap-sim-wkt').style.display = ball ? '' : 'none';
  // over the full screen the page's own buttons are out of reach: the ones that apply now, first
  // (Declare in every view: the chip beside the bars is easily missed)
  const full = BAT3D.isFull(), test = capTest(CAP.q);
  const acts = !ball ? [] : [...(full && !(test && !CAP.q.by_ball) ? ['cap-over-btn'] : []), 'cap-declare',
    ...(full ? ['cap-change', ...(CAP.q.by_ball ? ['cap-b3'] : [])] : [])].filter(id => $(id));
  $('cap-more-acts').hidden = !acts.length;
  $('cap-more-acts').innerHTML = acts.map(id => `<button class="btn sec" data-act="${id}">${id === 'cap-b3' ? 'Over by over, from the next over' : esc($(id).textContent)}</button>`).join('');
  $('cap-more-acts').querySelectorAll('button').forEach(b => b.onclick = () => { closeSheet(); $(b.dataset.act).click(); });
  $('cap-sim-ses').style.display = $('cap-sim-day').style.display = ball && test ? '' : 'none';
  $('cap-more').querySelector('.cap-len [data-l=all]').textContent = test && !CAP.q.by_ball ? 'Every over' : 'Every ball';
  $('cap-more').querySelector('.cap-len [data-l=key]').title = test
    ? 'You play the first over of an innings and a session, the over after a wicket, the new ball and the last hour'
    : 'You play the first over, the over after a wicket and the last 3 overs';
  $('cap-hl').innerHTML = HL.segHTML();
  $('cap-hl').querySelectorAll('button').forEach(b => b.onclick = () => {
    HL.setLevel(b.dataset.h); $('cap-hl').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
  const one = CAP.one;                          // his own lengths, and only what is his to decide
  $('cap-more').classList.toggle('one', !!one);
  $('cap-more').querySelector('.cap-len [data-l=big]').hidden = !one;
  if (one) $('cap-more').querySelector('.cap-len [data-l=key]').title = 'The start of your innings or spell, after a wicket, near a milestone, and the last overs';
  const len = () => $('cap-more').querySelectorAll('.cap-len button').forEach(b => b.classList.toggle('on', b.dataset.l === (one ? oneLen() : capLen())));
  $('cap-more').querySelectorAll('.cap-len button').forEach(b => b.onclick = () => { one ? lsSet(ONE_LEN_KEY, b.dataset.l) : setLen(b.dataset.l); len(); });
  len();
  const det = () => $('cap-more').querySelectorAll('.cap-detail button').forEach(b => b.classList.toggle('on', document.body.classList.contains('detail-full') === (b.dataset.d === 'full')));
  $('cap-more').querySelectorAll('.cap-detail button').forEach(b => b.onclick = () => { setDetail(b.dataset.d); det(); });
  det();
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.cap-skip [data-skip]').forEach(b => b.onclick = () => {
    if (CAP.q && CAP.qid === CAP.q.id) { closeSheet(); capSend(null, {skip: b.dataset.skip}); }
  });
  $('cap-more-btn').onclick = moreSheet;
  $('cap-card-btn').onclick = () => { CAP.sheetKind = 'card'; openSheet(''); $('bsheet-in').appendChild($('cap-score')); };
  $('cap-stop-btn').onclick = async () => { if (await ask('Stop this match?', {text: 'It is not finished and will not be kept.', ok: 'Stop the match', cancel: 'Play on', danger: true})) { closeSheet(); stopJob(); } };
  $('cap-tips').onclick = () => {
    tipsReset(); closeSheet();
    if (CAP.q && CAP.qid === CAP.q.id) { if (CAP.q.kind === 'ball') coachBall(CAP.q); else if (CAP.q.kind === 'bowler') coachBowler(); }
  };
  window.addEventListener('resize', () => { if (COACH.cur) coachPlace(); });
});

/* coach marks: one tip at a time next to what it names, each shown until it is
   dismissed or the person plays on, never again (More > Show tips again replays them). No overlay: the screen
   underneath still works. The other screens' tips (tips.js) use the same mark. */
const COACH_KEY = 'lo.coach';                   // how many of the 4 ball tips are done; .b: the bowler tip
const COACH = {cur: null, steps: [
  {sel: '#cap-bars', text: q => q.side === 'bowl' ? 'Set your bowler’s plan. Higher = more wickets, more runs.'
    : 'Set your batter’s approach. Higher = more runs, more risk.'},
  {sel: '#cap-main', text: () => 'Bowl the next ball. Space works too.'},
  {sel: '#cap-over-btn', text: () => 'Skip ahead whenever you like. You can always take over.'},
  {sel: '#cap-more-btn', text: () => 'The full scorecard, match length and more ways to skip ahead are under More.'}]};
function coachBall(q) {
  const n = +lsGet(COACH_KEY) || 0;
  if (n >= COACH.steps.length || tipsOff()) return;
  const st = COACH.steps[n];
  coachShow(st.sel, st.text(q), () => lsSet(COACH_KEY, String(n + 1)), () => { if (CAP.q === q && CAP.qid === q.id) coachBall(q); });
}
function coachBowler() {
  if (lsGet(COACH_KEY + '.b') === '1' || tipsOff()) return;
  coachShow('#cap-opts', 'Pick who bowls this over.', () => lsSet(COACH_KEY + '.b', '1'), null, '#bsheet');   // above the sheet
}
function coachShow(sel, text, done, next, anchor) {         // sel: a selector or the element itself
  const t = typeof sel === 'string' ? document.querySelector(sel) : sel;
  if (!t || !onScreen(t)) return;
  coachHide(false);
  COACH.cur = {t, done, at: anchor ? document.querySelector(anchor) : t};
  const c = $('coach');
  c.innerHTML = `<p>${esc(text)}</p><div class="cm-b"><button class="lnk" id="cm-x">Skip tips</button><button class="btn go sm" id="cm-ok">Got it</button></div>`;
  c.hidden = false; t.classList.add('coach-on');
  coachPlace(); setTimeout(coachPlace, 260);      // again once a sheet has slid in
  $('cm-ok').onclick = () => { coachHide(true); if (next) next(); };
  $('cm-x').onclick = () => { coachHide(false); tipsSkip(); toast('Tips are off. Show tips again is on the home page.'); };
}
function coachPlace() {
  const c = $('coach'), t = COACH.cur && COACH.cur.at;
  if (!t) return;
  const r = t.getBoundingClientRect(), w = c.offsetWidth, h = c.offsetHeight;
  const above = r.top - h - 14 > 8, below = r.bottom + h + 14 < innerHeight - 8;
  const left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
  c.style.left = left + scrollX + 'px';
  // a tall target (a table, the auction stage) with no room above or below: the tip sits over its top edge
  c.style.top = (above ? r.top - h - 14 : below ? r.bottom + 14 : Math.max(8, r.top + 10)) + scrollY + 'px';
  c.style.setProperty('--ax', Math.max(16, Math.min(w - 16, r.left + r.width / 2 - left)) + 'px');
  c.classList.toggle('below', !above && below);
  c.classList.toggle('over', !above && !below);
}
/* hide the tip; `seen` counts it as done (Got it, or the person played on) */
function coachHide(seen) {
  const cur = COACH.cur;
  if (!cur) return;
  COACH.cur = null;
  cur.t.classList.remove('coach-on'); $('coach').hidden = true;
  if (seen) cur.done();
}
