'use strict';
/* A career as one player (engine/player_career.py, server/player_career.py): making him, then one screen for his whole
   career. The top card is always the next thing to do: train, play or read; everything else on it is reference. */

const PCR = {id: '', s: null, opts: null, form: null, focus: 'all', effort: 'normal', did: null, tab: 'season'};
const PC_WHAT = {summer: ['Summer training', 'Three months before the first match. What do you work on?'],
  camp: ['Training camp', 'Six weeks until the season.'], spring: ['Spring nets', 'Two months to get ready.']};
const nth = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
/* money, counted in lakh of rupees, in his country's currency: as engine/currency.py writes it */
function pcCash(lakh, c = (PCR.s && PCR.s.currency) || {sign: '₹', rate: 1, indian: true}) {
  const v = lakh * 1e5 / c.rate;
  const three = x => { if (x <= 0) return 0; const k = 10 ** Math.max(0, String(Math.trunc(x)).length - 3); return x >= 100 ? Math.trunc(x / k + .5) * k : x >= 10 ? Math.trunc(x * 10 + .5) / 10 : Math.trunc(x * 100 + .5) / 100; };
  if (c.indian && v >= 1e7) return `${c.sign}${(v / 1e7).toFixed(2)} crore`;
  if (c.indian && v >= 1e5) return `${c.sign}${three(v / 1e5)} lakh`;
  if (!c.indian && v >= 1e6) return `${c.sign}${(v / 1e6).toFixed(2)} million`;
  return c.sign + Math.round(three(v)).toLocaleString('en-US');
}

/* what he did in a match, in words: "34 (21) · 2/27 (4 ov)" */
function pcLine(r) {
  if (r.away) return `Away with ${r.away}`;
  if (!r.in) return 'Not in the XI';
  const b = r.bat.map(([n, balls, out]) => `${n}${out ? '' : '*'} (${balls})`), w = r.bowl.map(([k, n, balls]) => `${k}/${n} (${Math.floor(balls / 6)}${balls % 6 ? '.' + balls % 6 : ''} ov)`);
  return [...b, ...w, r.ct ? `${r.ct} catch${r.ct > 1 ? 'es' : ''}` : ''].filter(Boolean).join(' · ') || 'Did not bat or bowl';
}
/* what age has taken off his level, in words */
function pcAged(a) {
  if (!a) return '';
  const y = Math.round(a.year), all = Math.round(a.all);
  const parts = [y >= 1 ? `by ${y} since last year` : '', all >= 1 && all !== y ? `by ${all} since he was 28` : ''].filter(Boolean);
  return parts.length ? `Age has lowered his level ${parts.join(' and ')}.` : '';
}
const pcHow = r => !r.in ? 'out' : r.mark > 8 ? 'great' : r.mark > 0 ? 'good' : r.mark > -6 ? 'ok' : 'bad';

/* ───────────── the careers page: his careers, above the league ones ───────────── */
async function pcDrawList(list) {
  const box = $('pc-list');
  if (!list) try { list = (await api('/api/pc')).careers; } catch (e) { box.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  box.innerHTML = list.map(c => `<div class="sv-item" data-id="${esc(c.id)}"><b>${esc(c.name)}</b>
      <span class="muted small">${esc(c.type)} · ${c.over ? 'retired' : c.age + ' years old'} · level ${c.level} · ${esc(c.team ? dn(c.team) + ' and ' + c.state : c.state)} · ${esc(c.season)}</span>
      <div class="sv-btns"><button class="btn sec" data-a="open">${c.over ? 'Look back' : 'Continue'}</button><button class="btn sec quiet" data-a="del" aria-label="Delete ${esc(c.name)}">Delete</button></div></div>`).join('');
  box.querySelectorAll('.sv-item').forEach(el => {
    const c = list.find(x => x.id === el.dataset.id);
    el.querySelector('[data-a=open]').onclick = () => pcOpen(c.id);
    el.querySelector('[data-a=del]').onclick = async () => {
      if (!await ask(`Delete the career of ${c.name}?`, {text: 'This cannot be undone.', ok: 'Delete', danger: true})) return;
      try { pcDrawList((await api('/api/pc/delete', {id: c.id})).careers); } catch (e) { toast(e.message, true); }
    };
  });
}

/* ───────────── a new career ───────────── */
async function pcNew(world) {
  PCR.world = typeof world === 'string' ? world : null;           // a retired player's world, to start again in
  showView('v-pcnew');
  $('pn-msg').textContent = '';
  $('pn-go').disabled = $('pn-look').disabled = true;             // until the countries and seasons are here
  try { await mkOpts(); PCR.opts = await api('/api/pc' + (PCR.world ? '?world=' + encodeURIComponent(PCR.world) : '')); } catch (e) { $('pn-msg').textContent = e.message; return; }
  $('pn-go').disabled = $('pn-look').disabled = false;
  if (!PCR.form) PCR.form = makerForm($('pn-form'), {}, {career: true});
  const old = PCR.world && PCR.s && PCR.s.nation;                 // the same world: the same country
  fillSelect($('pn-nation'), PCR.opts.nations.map(n => ({v: n.id, t: n.id})), true);
  if (old) $('pn-nation').value = old;
  $('pn-nation').disabled = !!old;
  pcNation();
  fillSelect($('pn-pace'), PCR.opts.paces.map(p => ({v: p.id, t: p.label})), true);
  fillSelect($('pn-hard'), PCR.opts.difficulties.map(x => ({v: x.id, t: x.label})), true);
  if (!pcNew.set) { $('pn-hard').value = 'real'; $('pn-pace').value = 'normal'; $('pn-state').value = 'Kerala'; pcNew.set = true; }
  pcHard();
  $('pn-skip-box').hidden = !PCR.opts.skip;
  $('pn-world').hidden = !PCR.world;
}
/* what the difficulty chosen means, and the skills he starts with in it */
function pcHard() {
  const x = PCR.opts.difficulties.find(d => d.id === $('pn-hard').value) || PCR.opts.difficulties[0];
  $('pn-hhint').textContent = x.text;
  PCR.form.up = x.up; PCR.form.draw();
}
/* a past start: whom he will meet */
function pcYear() {
  const x = pcLand().seasons[Math.max(0, $('pn-year').selectedIndex)];
  fillSelect($('pn-state'), PCR.opts.world_sides || x.sides, true);
  $('pn-yhint').textContent = $('pn-year').selectedIndex <= 0 ? '' : 'The players, squads and national sides of that season, and the men who really came after them. What happens then is played, not copied: nobody has to do what he did.'
    + (x.listed ? ' The state squads of this season are the lists of the time. Those of the smaller states are not complete: men of the seasons around it fill them.' : '');
}
const pcLand = () => PCR.opts.nations.find(x => x.id === $('pn-nation').value) || PCR.opts.nations[0];
/* the sides of the country chosen */
function pcNation() {
  const n = pcLand(), india = n.id === 'India';
  fillSelect($('pn-year'), n.seasons.map(x => ({v: x.id, t: x.label})), true);
  $('pn-year-box').hidden = !!PCR.world;
  if ($('pn-year-box').hidden) $('pn-year').selectedIndex = 0;
  pcYear();
  $('pn-slabel').textContent = india ? 'His state' : 'His side';
  $('pn-nhint').textContent = india ? 'States, the IPL and India. The leagues abroad only after he leaves Indian cricket.'
    : `The ${n.league}, then ${n.id}${n.ipl ? ', the IPL as an overseas player' : ''} and the leagues abroad.`;
}
/* fn() with a word on what is happening when it takes more than a moment */
async function pcWait(words, fn) {
  const box = document.createElement('div');
  box.className = 'kc-wait'; box.setAttribute('role', 'status'); box.innerHTML = `${MD.loader()}<div><b>${esc(words)}</b></div>`;
  const t = setTimeout(() => document.body.append(box), 400);
  try { return await fn(); } finally { clearTimeout(t); box.remove(); }
}
async function pcStart() {
  $('pn-msg').textContent = '';
  const name = $('pn-form').querySelector('input[type=text]');
  if (name && !name.value.trim()) { toast('Give him a name first.', true); name.focus(); return; }
  $('pn-go').disabled = true;
  try {
    const d = await pcWait('Setting up his world', () => api('/api/pc/new', {...PCR.form.value(), nation: $('pn-nation').value, state: $('pn-state').value,
      pace: $('pn-pace').value, difficulty: $('pn-hard').value, skip: $('pn-skip').checked && PCR.opts.skip, world: PCR.world,
      season: $('pn-year').value}));
    PCR.form = null; pcShow(d);
  } catch (e) { $('pn-msg').textContent = e.message; toast(e.message, true); }      // the line itself can be below the screen
  $('pn-go').disabled = false;
}

/* ───────────── his career ───────────── */
async function pcOpen(id, last) {
  try { pcShow(await api('/api/pc?id=' + encodeURIComponent(id)), last); } catch (e) { toast(e.message, true); }
}
function pcShow(d, last) {
  if (PCR.id !== d.id) PCR.all = false;
  PCR.id = d.id; PCR.s = d.state; PCR.did = d.did || null;
  showView('v-pc'); $('go-btn').disabled = false;
  const s = d.state;
  $('pc-head').innerHTML = `${avatar(s.name, s.team || s.state, 'lg')}<div><h2>${esc(s.name)}</h2>
    <span class="muted">${s.age} · ${esc(s.type)}${s.difficulty !== 'real' ? ` · ${s.difficulty === 'star' ? 'future star' : 'easier career'}` : ''} · ${esc([s.team && dn(s.team), s.abroad ? `plays abroad, from ${s.state}` : s.in_state || s.club === s.state ? s.state : `${s.club}, ${s.state}`].filter(Boolean).join(' · '))}</span></div>
    <div class="pc-lvl"><b>${Math.round(s.level)}</b><span>level</span></div>`;
  $('pc-steps').innerHTML = s.over ? '' : `<span>${esc(s.season)}</span>` + s.steps.map((k, i) =>
    `<i class="${k === s.todo.step ? 'on' : i < s.steps.indexOf(s.todo.step) ? 'done' : ''}" title="${esc(pcStep(k))}"></i>`).join('') + `<span>${esc(pcStep(s.todo.step))}</span>`;
  pcTodo(last); pcSide(); pcBook();
}
const pcStep = k => (PC_WHAT[k] || [])[0] || PCR.s.comps[k] || {trials: PCR.s.nation === 'India' ? 'State trials' : 'Squad trials', away_summer: 'Leagues abroad: summer', away_autumn: 'Leagues abroad: autumn', away_winter: 'Leagues abroad: winter', auction: 'IPL auction', end: 'End of the season', pick_odi: 'ODI squad named', pick_test: 'Test squad named', pick_t20: 'T20 squad named'}[k] || pcTourStep(k);
/* a step of his country's year: tour2 is the day the squads are named, tour2_odi the one-day series */
function pcTourStep(k) {
  const m = /^tour(\d)(?:_(\w+))?$/.exec(k);
  return m ? `${['Summer', 'Autumn', 'Early winter', 'New year'][m[1] - 1]} internationals${m[2] ? ': ' + {test: 'Tests', odi: 'ODIs', t20: 'T20s'}[m[2]] : ''}` : k;
}

function pcTodo(last) {
  const s = PCR.s, t = s.todo, el = $('pc-todo');
  const lastHtml = last ? pcLast(last) : '';
  const said = PCR.did && PCR.did.said ? `<div class="pc-said">${esc(PCR.did.said)}</div>` : '';
  if (t.kind === 'event') {
    el.innerHTML = `${lastHtml}${said}<div class="kicker">${esc(pcStep(t.step))}</div><h3>${esc(t.title)}</h3><p class="pc-say">${esc(t.text)}</p>
      <div class="pc-opts">${t.options.map((o, i) => `<button class="pc-opt" data-o="${i}"><b>${esc(o.label)}</b><span>${esc(o.hint)}</span></button>`).join('')}</div>`;
    el.querySelectorAll('[data-o]').forEach(b => b.onclick = () => pcAnswer({choice: +b.dataset.o}));
  } else if (t.kind === 'train') {
    const [h, p] = PC_WHAT[t.step];
    el.innerHTML = `${lastHtml}${said}<h3>${h}</h3><p class="muted">${p}</p>
      <div class="mk-types pc-focus" role="radiogroup" aria-label="Work on">${s.training.focus.map(f => `<button type="button" role="radio" data-f="${f.id}">${esc(f.label)}</button>`).join('')}</div>
      <div class="mk-types pc-effort" role="radiogroup" aria-label="How hard">${s.training.effort.map(f => `<button type="button" role="radio" data-e="${f.id}">${esc(f.label)}</button>`).join('')}</div>
      ${t.goals ? `<div class="fg"><label for="pc-goal">Your goal this season</label><select id="pc-goal"><option value="">None</option>${t.goals.map((g, i) => `<option value="${i}">${esc(g.text)}${g.hard > 1 ? ' (hard)' : ''}</option>`).join('')}</select>
        <div class="hint" style="margin:4px 0 0">The coach's goal for you: ${esc(t.coach_goal.text[0].toLowerCase() + t.coach_goal.text.slice(1))}. Goals reached bring trust; hard ones twice as much.</div></div>` : ''}
      <button class="btn go" id="pc-go">Train</button>`;
    if (!s.training.focus.some(f => f.id === PCR.focus)) PCR.focus = s.training.focus[0].id;
    const draw = () => el.querySelectorAll('[data-f],[data-e]').forEach(b => {
      const on = b.dataset.f ? b.dataset.f === PCR.focus : b.dataset.e === PCR.effort;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on);
    });
    el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { PCR.focus = b.dataset.f; draw(); });
    el.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { PCR.effort = b.dataset.e; draw(); });
    draw();
    $('pc-go').onclick = () => pcAnswer({focus: PCR.focus, effort: PCR.effort, goal: $('pc-goal') && $('pc-goal').value !== '' ? +$('pc-goal').value : null});
  } else if (t.kind === 'comp') {
    const n = t.next;
    const j = s.life.injury;
    el.innerHTML = lastHtml + said + (t.team
      ? `<div class="kicker">${esc(t.label)}${n && n.stage ? ' · ' + esc(n.stage) : ''}</div>
        <h3 class="pc-vs">${badge(t.team)} ${esc(dn(t.team))} <span class="muted">v</span> ${n ? `${badge(n.opp)} ${esc(dn(n.opp))}` : 'the first opponent'}</h3>
        ${j ? `<p class="pc-hurt">Injured: ${esc(j.what)}. Out for about ${j.left} more match${j.left === 1 ? '' : 'es'}.</p>` : ''}
        <div class="pc-act">${j ? '<button class="btn go" data-how="sim">Watch this one from the side</button>' : '<button class="btn go" data-how="play">▶ Play the match</button><button class="btn sec" data-how="sim">Simulate the match</button>'}
          <button class="btn sec quiet" data-how="rest">Simulate the rest</button></div>
        <p class="muted small">You bat, bowl and catch for him; the captain picks the side. If you are left out, the match goes on without you.</p>`
      : `<h3>${esc(t.label)}</h3><p class="muted">You are not in it this year. It is played without you.</p>
        <div class="pc-act"><button class="btn go" data-how="rest">Go on</button></div>`);
    el.querySelectorAll('[data-how]').forEach(b => b.onclick = () => pcPlay(b.dataset.how));
  } else if (t.kind === 'info') {
    const r = t.report;
    el.innerHTML = `${lastHtml}${said}<h3>${esc(r.title)}</h3>${t.step === 'auction' ? '<div id="pc-lot"></div>' : ''}<p class="pc-say" id="pc-say">${esc(r.text)}</p>
      ${r.places ? pcPlaces(r.places) : ''}${r.legs ? pcTour(r) : ''}${r.squad ? pcSquad(r) : ''}${t.step === 'end' ? pcReview(r) : ''}<div class="pc-act"><button class="btn go" id="pc-go">${r.must_stop ? 'End his career' : t.step === 'end' ? 'Next season' : 'Go on'}</button>
      ${r.may_go ? '<button class="btn sec" id="pc-abroad">Play abroad</button>' : ''}${r.may_stop && !r.must_stop ? '<button class="btn sec quiet" id="pc-stop">Retire</button>' : ''}</div>`;
    if ($('pc-abroad')) $('pc-abroad').onclick = async () => { if (await ask('Leave Indian cricket for the leagues abroad?', {text: 'You give up your state, the IPL and India, and cannot come back.', ok: 'Play abroad', danger: true})) pcAnswer({abroad: true}); };
    if ($('pc-stop')) $('pc-stop').onclick = async () => { if (await ask(`End ${s.name}'s career now?`, {text: 'He cannot come back.', ok: 'Retire', danger: true})) pcAnswer({retire: true}); };
    $('pc-go').onclick = () => pcAnswer(r.legs ? {rest: [...el.querySelectorAll('[data-rest]:checked')].map(x => x.dataset.rest)} : {});
    if (t.step === 'auction' && r.lot) pcLot(r);
  } else pcOver(el);
}
/* the trials: where he stands in each format */
function pcPlaces(rows) {
  const side = {u23: 'Under-23', u19: 'Under-19'};
  return `<div class="tblwrap"><table class="pc-t"><tr><th>Format</th><th>Picked for</th><th>In the queue</th></tr>${rows.map(p =>
    `<tr class="${p.place ? 'me' : ''}"><th>${esc(p.fmt[0].toUpperCase() + p.fmt.slice(1))}</th><td>${esc(p.place === 'state' ? dn(p.side) : side[p.place] || 'No side')}</td><td>${nth(p.rank)} of ${p.of} ${esc(p.group || '')}<br><span class="muted">${esc(dn(p.side))}${pcWays(p) ? `<br>${pcWays(p)}` : ''}</span></td></tr>`).join('')}</table></div>${rows.map(pcQueue).join('')}`;
}
/* an all-rounder also stands among the batters, on his batting, and among the bowlers, on his bowling */
const pcWays = p => p.ways && p.ways.length ? `Also ${p.ways.map(w => `${nth(w.rank)} of ${w.of} ${esc(w.group)}`).join(', ')}` : '';
const pcAhead = a => a.length ? `Just ahead: ${a.map(x => `${esc(x.name)} <span class="muted">(${x.gap > 0 ? `${x.gap} runs a match better` : 'level'})</span>`).join(', ')}` : '';
/* why he is in a side or not: who is ahead, and what he missed by */
function pcQueue(p) {
  if (!p.ahead) return '';                     // trials saved before this was kept
  const bar = p.bar ? `He had to be better than ${esc(p.bar.name)}${p.bar.gap > 0 ? `, and was ${p.bar.gap} runs a match short` : ''}.` : '';
  const text = [bar, pcAhead(p.ahead)].filter(Boolean).join(' ');
  return text ? `<p class="small"><b>${esc(p.fmt[0].toUpperCase() + p.fmt.slice(1))}</b> ${text}</p>` : '';
}
/* the day a squad for his country is named */
function pcSquad(r) {
  const kind = {wk: 'keeper', bat: 'batter', ar: 'all-rounder', bowl: 'bowler'};
  const list = rows => `<ul class="pc-squad">${rows.map(m => `<li class="${m.me ? 'me' : ''}">${esc(m.name)} <span>${kind[m.group]}</span></li>`).join('')}</ul>`;
  return `${r.ahead.length ? `<p class="small">${pcAhead(r.ahead)}</p>` : ''}${r.help ? `<p class="small muted">What would help most: ${esc(r.help.toLowerCase())}.</p>` : ''}
    <h4>Best XI</h4>${list(r.squad.filter(m => m.xi))}<h4>Cover</h4>${list(r.squad.filter(m => !m.xi))}`;
}
/* a tour: the series, which squads he is in, and those he would rather sit out */
function pcTour(r) {
  return `<div class="pc-tour">${r.legs.map(l => `<section><div class="pc-ind"><div><b>${l.n} ${l.fmt}${l.n > 1 ? 's' : ''}</b><span></span><span class="pc-tag ${l.in ? 'ok' : ''}">${l.in ? l.xi ? 'In the best XI' : 'In the squad' : 'Not picked'}</span></div>
      ${l.in ? `<label class="pc-rest"><input type="checkbox" data-rest="${l.id}"> ${l.xi ? 'Rest: sit this series out' : 'Play at home instead'}</label>` : ''}</div>
      ${l.looked ? `<p class="small">${esc(l.why)}</p><details><summary>The squad</summary>${pcSquad(l)}</details>` : `<p class="small muted">Not looked at until he plays this cricket for ${esc(dn(PCR.s.state))}.</p>`}</section>`).join('')}</div>
    ${r.legs.some(l => l.in && l.xi) ? '<p class="small muted">Rest lowers the risk of an injury and costs a little trust. You play nothing in those days.</p>' : ''}`;
}
/* how near he is to his country's side, in each format, all year */
function pcIndia() {
  const d = PCR.s.india, el = $('pc-india');
  el.style.display = d ? '' : 'none';
  if (!d) return;
  el.innerHTML = `<h3>${esc(d.nation)}: how close he is</h3>${d.rows.map(r => {
    if (!r.looked) return `<div class="pc-ind"><div><b>${r.fmt}</b><span class="muted">Not looked at until he plays it for ${esc(dn(PCR.s.state))}</span></div></div>`;
    const tag = r.named ? 'In the squad' : r.named === false ? 'Left out last time' : r.in ? 'Would be picked' : 'Would miss out';
    const today = r.named === null ? '' : r.in ? 'Picked today, he would be in it.' : 'Picked today, he would miss out.';
    const move = !r.up ? '' : ` <span class="${r.up > 0 ? 'pc-up' : 'pc-down'}">${r.up > 0 ? 'up' : 'down'} ${Math.abs(r.up)} this season</span>`;
    return `<div class="pc-ind"><div><b>${r.fmt}</b><span>${nth(r.rank)} of ${r.of} ${esc(r.group)}${move}</span><span class="pc-tag ${(r.named === null ? r.in : r.named) ? 'ok' : ''}">${tag}</span></div>
      <p class="small">${esc(today)} ${esc(r.why.slice(r.why.indexOf('. ') + 2).replace(/\byou are\b/g, 'he is').replace(/\bYou are\b/g, 'He is'))}</p>
      ${pcWays(r) ? `<p class="small muted">${pcWays(r)}.</p>` : ''}<p class="small muted">${r.ahead.length ? pcAhead(r.ahead) + '. ' : ''}Would help most: ${esc(r.help.toLowerCase())}.</p></div>`;
  }).join('')}`;
}
/* the career in one page */
function pcOver(el) {
  const o = PCR.s.over, list = (rows, f) => rows.length ? `<ol class="pc-best">${rows.map(r => `<li><b>${esc(f(r))}</b> <span class="muted">v ${esc(dn(r.opp))}, ${esc(PCR.s.comps[r.c])} ${esc(r.s)}</span></li>`).join('')}</ol>` : '<p class="muted">None.</p>';
  el.innerHTML = `<div class="kicker">Retired at ${o.age}, ${esc(o.season)}</div><h3 class="pc-words">${esc(o.words)}</h3>
    <p><b>${o.rating}</b> out of 100 <span class="muted">· best level ${Math.round(o.peak || 0)} · ${o.cups} title${o.cups === 1 ? '' : 's'} · earned ${pcCash(o.earned)}</span></p>
    ${Object.keys(o.ranks).length ? `<div class="pc-ranks">${Object.entries(o.ranks).map(([k, [n, v]]) => `<div><b>${nth(n)}</b><span>${esc(k)}<br><span class="muted">${v} in all</span></span></div>`).join('')}</div>` : ''}
    <h4>Best innings</h4>${list(o.best_bat, r => r.bat.map(b => b[0] + (b[2] ? '' : '*') + ' (' + b[1] + ')').join(', '))}
    ${o.best_bowl.length ? `<h4>Best bowling</h4>${list(o.best_bowl, r => r.bowl.map(b => b[0] + '/' + b[1]).join(', '))}` : ''}
    <div class="pc-act"><button class="btn go" id="pc-again">A new player in the same world</button><button class="btn sec" id="pc-fresh">A new career</button></div>
    <p class="muted small">In the same world the seasons go on from here: its players, squads and records stay, and he is in the books.</p>`;
  $('pc-again').onclick = () => pcNew(PCR.id); $('pc-fresh').onclick = () => pcNew();
}
/* the match just played */
function pcLast(r) {
  return `<div class="pc-last ${pcHow(r)}"><div class="kicker">${esc(PCR.s.comps[r.c])} · v ${esc(dn(r.opp))}</div>
    <b class="pc-fig">${esc(pcLine(r))}</b><span>${esc(dnText(r.text, [r.team, r.opp]))}${r.pom ? ' · <b>Player of the match</b>' : ''}</span>
    ${r.in ? `<span class="muted small">Captain's trust ${r.trust > 0 ? '+' : ''}${r.trust}</span>` : r.away ? '' : r.hurt ? `<span class="muted small">Out with ${esc(r.hurt)}.</span>` : '<span class="muted small">The captain preferred others. The selection card says who is ahead.</span>'}
    <button class="lnk" onclick="pcCard('${esc((r.league || '') + (r.leg || r.c))}',${+r.no},'${esc(r.s)}')">Full scorecard</button></div>`;
}
/* auction night: his lot, bid by bid */
function pcLot(r) {
  const box = $('pc-lot'), log = r.lot.log || [], say = $('pc-say'), go = $('pc-go');
  const line = b => `<div class="pc-bid">${badge(b.team)} <span>${esc(dn(b.team))}</span> <b>${pcCash(b.price)}</b></div>`;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let i = 0;
  const secret = on => $('v-pc').classList.toggle('bidding', on);      // the rest of the page knows who bought him
  const all = () => { clearInterval(pcLot.t); secret(false); box.innerHTML = `<div class="kicker">Base price ${pcCash(r.lot.base)}</div>${log.slice(-6).map(line).join('')}`; say.style.visibility = ''; go.disabled = false; };
  clearInterval(pcLot.t);
  if (!log.length || still) return all();
  say.style.visibility = 'hidden'; secret(true);
  box.innerHTML = `<div class="kicker">Base price ${pcCash(r.lot.base)}</div><p>Your name is called…</p>`;
  box.onclick = all;
  pcLot.t = setInterval(() => {
    if (!box.isConnected) { secret(false); return clearInterval(pcLot.t); }
    if (i >= log.length) return all();
    i++;
    box.innerHTML = `<div class="kicker">Base price ${pcCash(r.lot.base)}</div>${log.slice(Math.max(0, i - 6), i).map(line).join('')}`;
  }, Math.max(80, Math.min(900, 9000 / log.length)));
}
function pcReview(r) {
  const rows = Object.entries(r.totals);
  const goals = (r.goals || []).map(g => `<li class="${g.ok ? 'ok' : ''}">${g.ok ? '✓' : '✗'} ${esc(g.text)} <span class="muted">(${g.value})</span></li>`).join('');
  return (goals ? `<ul class="pc-goals">${goals}</ul>` : '') + (rows.length ? `<div class="tblwrap"><table class="pc-t">${pcTotalsHead}${rows.map(([k, x]) => pcTotalsRow(PCR.s.comps[k], x)).join('')}</table></div>` : '')
    + `<p class="muted small">Level ${r.level}. ${esc(pcAged(r.aged))} The coaches think he can become: ${esc(r.ceiling)}.</p>`;
}
const pcTotalsHead = '<tr><th></th><th>M</th><th>Runs</th><th title="Batting average: runs an innings out">Bat avg</th><th>SR</th><th>HS</th><th>50/100</th><th>Wkts</th><th title="Bowling average: runs a wicket">Bowl avg</th><th>Econ</th><th>Best</th></tr>';
function pcTotalsRow(name, x) {
  const outs = x.inns - x.no;
  return `<tr><th>${esc(name)}</th><td>${x.m}</td><td>${x.runs}</td><td>${outs ? (x.runs / outs).toFixed(1) : '–'}</td><td>${x.balls ? (100 * x.runs / x.balls).toFixed(0) : '–'}</td>
    <td>${x.inns ? x.hs + (x.hs_no ? '*' : '') : '–'}</td><td>${x.f50}/${x.f100}</td><td>${x.w}</td><td>${x.w ? (x.conc / x.w).toFixed(1) : '–'}</td><td>${x.overs ? (6 * x.conc / x.overs).toFixed(1) : '–'}</td><td>${x.overs ? x.best.join('/') : '–'}</td></tr>`;
}

/* beside it: where he stands, what he can do, how it has been going */
function pcSide() {
  const s = PCR.s, c = s.card, grew = (PCR.did && PCR.did.grew) || {};
  $('pc-sel').innerHTML = c ? `<h3>Selection: ${esc(dn(c.side))}${c.fmt && c.fmt !== 'T20' ? ', ' + esc(c.fmt) : ''}</h3>
    <div class="pc-rank"><b>${nth(c.rank)}</b><span>of ${c.of} ${esc(c.group)}<br><span class="muted">${c.picked} of them play</span></span>
      <span class="pc-tag ${c.in ? 'ok' : ''}">${c.squad ? c.in ? 'In the XI' : 'On the bench' : c.in ? 'Good enough for the XI' : 'Not in the side'}</span></div>
    ${pcWays(c) ? `<div class="small muted">${pcWays(c)}</div>` : ''}${c.ahead.length ? `<div class="small">${pcAhead(c.ahead)}</div>` : ''}
    ${(c.away || []).length ? `<div class="small muted">Away with ${esc(s.nation || 'their country')} for the next match: ${c.away.map(esc).join(', ')}.</div>` : ''}
    <div class="small muted">What would help most: ${esc(c.help.skill.toLowerCase())}.</div>
    <div class="pc-bar"><span>Captain's trust</span><i class="mk-bar"><i style="width:${s.trust}%"></i></i><b>${s.trust}</b></div>
    <div class="pc-form"><span class="small">Last matches</span>${s.form.length ? s.form.map(r => `<i class="${pcHow(r)}" title="${esc(pcLine(r))} v ${esc(r.opp)}"></i>`).join('') : '<span class="muted small">none yet</span>'}</div>` : '';
  $('pc-sel').style.display = c ? '' : 'none';
  pcIndia();
  $('pc-skills').innerHTML = `<h3>What he can do</h3>${s.skills.map(k => `<div class="pc-bar"><span>${esc(k.label)}</span><i class="mk-bar"><i style="width:${k.v}%"></i></i><b>${Math.round(k.v)}${grew[k.id] >= .5 ? `<em>+${Math.round(grew[k.id])}</em>` : ''}</b></div>`).join('')}
    ${pcAged(s.aged) ? `<p class="small">${esc(pcAged(s.aged))}</p>` : ''}<p class="muted small">Coaches: ${esc(s.ceiling)}.</p>`;
  const L = s.life;
  $('pc-life').style.display = s.over ? 'none' : '';
  $('pc-life').innerHTML = `${L.goals.length ? `<h3>Goals</h3><ul class="pc-goals">${L.goals.map(g => `<li class="${g.ok ? 'ok' : ''}">${esc(g.text)} <span class="muted">(${g.ok ? "reached" : g.value + " of " + g.n}${g.by === 'coach' ? ", the coach's" : ''})</span></li>`).join('')}</ul>` : ''}
    <h3>People</h3><ul class="pc-people">${L.people.map(p => `<li><span class="muted">${p.who}</span> ${esc(p.name)}${p.where ? ` <span class="muted small">${esc(dn(p.where))}</span>` : ''}</li>`).join('')}</ul>
    <h3>Money: ${pcCash(L.money)}</h3>${L.staff.map(x => `<div class="pc-staff"><span><b>${esc(x.label)}</b><small>${esc(x.what)} ${pcCash(x.price)} a year.</small></span>
      <button class="btn sec sm" data-w="${x.id}" ${x.can ? '' : 'disabled'}>${x.on ? 'Let go' : 'Take on'}</button></div>`).join('')}`;
  $('pc-life').querySelectorAll('[data-w]').forEach(b => b.onclick = async () => {
    try { pcShow(await api('/api/pc/staff', {id: PCR.id, who: b.dataset.w})); } catch (e) { toast(e.message, true); }
  });
}
/* below: this competition, his figures, his story */
function pcBook() {
  const s = PCR.s, t = s.todo, tabs = [['season', t.kind === 'comp' && t.team ? 'This competition' : 'Matches'], ['figures', 'Career figures'], ['best', 'Best players'], ['story', 'His story']];
  $('pc-tabs').innerHTML = tabs.map(([k, n]) => `<button role="tab" data-t="${k}" aria-selected="${k === PCR.tab}" class="${k === PCR.tab ? 'on' : ''}">${n}</button>`).join('');
  $('pc-tabs').querySelectorAll('button').forEach(b => b.onclick = () => { PCR.tab = b.dataset.t; pcBook(); });
  const el = $('pc-book');
  if (PCR.tab === 'season') {
    const now = t.kind === 'comp' && t.team ? (t.mine || []).slice().reverse() : s.log.slice(0, 20), rows = PCR.all ? s.log : now;
    const tb = t.table, long = tb && tb.length && tb[0].drawn !== undefined;       // four- and five-day cricket
    el.innerHTML = (rows.length ? `<div class="pc-ms">${rows.map(r => `<button data-c="${esc((r.league || '') + (r.leg || r.c))}" data-n="${r.no}" data-s="${esc(r.s)}" class="${pcHow(r)}"><i></i><span><b>${esc(pcLine(r))}</b><small>v ${esc(dn(r.opp))} · ${r.won ? 'won' : 'not won'} · ${esc(s.comps[r.c])} ${esc(r.s)}</small></span></button>`).join('')}</div>`
      : '<p class="muted">No matches yet.</p>')
      + (PCR.all || s.log.some(r => !now.some(x => x.no === r.no && x.c === r.c && x.s === r.s && x.leg === r.leg)) ? `<button class="btn sec sm" id="pc-all">${PCR.all ? 'Fewer matches' : 'All matches of this season and the last'}</button>` : '')
      + (tb && tb.length ? `<div class="tblwrap"><table class="pc-t"><tr><th>Table</th><th>P</th><th>W</th><th>L</th>${long ? '<th>D</th>' : ''}<th>Pts</th><th${long ? ' title="Runs a wicket made over runs a wicket conceded">Ratio' : '>NRR'}</th></tr>${tb.map(r => `<tr class="${r.team === t.team ? 'me' : ''}"><th>${esc(dn(r.team))}</th><td>${r.played}</td><td>${r.won}</td><td>${r.lost}</td>${long ? `<td>${r.drawn}</td>` : ''}<td>${r.points}</td><td>${Number(r.nrr).toFixed(2)}</td></tr>`).join('')}</table></div>` : '');
    if ($('pc-all')) $('pc-all').onclick = () => { PCR.all = !PCR.all; pcBook(); };
    el.querySelectorAll('[data-n]').forEach(b => b.onclick = () => pcCard(b.dataset.c, +b.dataset.n, b.dataset.s));
  } else if (PCR.tab === 'figures') {
    const by = Object.entries(s.seasons).reverse();
    el.innerHTML = s.books.length ? `<div class="tblwrap"><table class="pc-t">${pcTotalsHead}${s.books.map(b => pcTotalsRow(b.name, b)).join('')}</table></div>
      ${s.books.map(b => `<h3>${esc(b.name)}</h3><div class="tblwrap"><table class="pc-t">${pcTotalsHead}${b.comps.map(k => pcTotalsRow(s.comps[k], s.totals[k])).join('')}</table></div>`).join('')}
      <h3>Season by season</h3><div class="tblwrap"><table class="pc-t">${pcTotalsHead}${by.map(([k, x]) => pcTotalsRow(k.split('|')[1] + ' ' + s.comps[k.split('|')[0]], x)).join('')}</table></div>` : '<p class="muted">No matches yet.</p>';
  } else if (PCR.tab === 'best') pcBest(el);
  else el.innerHTML = `<ul class="pc-story">${s.news.map(n => `<li class="${n.big ? 'big' : ''}"><span class="muted small">${esc(n.season)}, aged ${n.age}</span>${esc(n.text)}</li>`).join('')}</ul>`;
}
/* the best players of each competition he has been through, and him beside them */
async function pcBest(el) {
  const id = PCR.id, here = () => PCR.id === id && PCR.tab === 'best' && el.isConnected, get = q => api(`/api/pc/awards?id=${encodeURIComponent(id)}${q}`);
  el.innerHTML = '<p class="muted">One moment…</p>';
  try {
    const list = (await get('')).awards;
    if (!here()) return;
    if (!list.length) { el.innerHTML = '<p class="muted">The best players of a competition show here when it is over.</p>'; return; }
    el.innerHTML = '<select id="pc-aw" aria-label="Competition"></select><div id="pc-aw-t"></div><div class="cmp" id="pc-aw-c"></div>';
    const sel = $('pc-aw');
    fillSelect(sel, list.map(a => ({v: a.n, t: a.label + (a.m ? '' : ' (without him)')})));
    sel.value = (list.find(a => a.n === PCR.award) || list.find(a => a.m) || list[0]).n;
    const draw = async () => {
      const n = PCR.award = +sel.value;
      let d;
      try { d = await get('&n=' + n); } catch (e) { toast(e.message, true); return; }
      if (!here() || +sel.value !== n) return;
      const tt = !!d.mvp.kind, his = r => r.id === 'me', top = d.mvp.official, pts = d.mvp.balanced, place = rows => (rows.find(his) || {}).rank;
      const val = r => d.mvp.kind === 'test' ? r.score.toFixed(0) : tt ? r.balanced.toFixed(0) : (r.impact >= 0 ? '+' : '') + r.impact.toFixed(2);
      $('pc-aw-t').innerHTML = `<p><b>Player of the series: ${esc(top[0].name)}</b> <span class="muted">${esc(dn(top[0].team))}</span><br>Most points: ${esc(pts[0].name)} <span class="muted">${esc(dn(pts[0].team))}</span>${
        place(top) ? `<br>${esc(PCR.s.name)}: ${nth(place(top))} officially, ${nth(place(pts))} on points` : ''}</p>
        <div class="tblwrap"><table class="pc-t"><tr><th>Best players</th><th>Runs</th><th>Wkts</th><th title="${tt ? 'The score that picks the player of the series' : 'Win probability added: 1.00 is one whole match won. It picks the player of the series'}">${tt ? 'Score' : 'Impact'}</th><th title="Runs, wickets, catches and team wins">Points</th></tr>${
        top.filter((r, i) => i < 5 || his(r)).map(r => `<tr class="${his(r) ? 'me' : ''}"><th>${r.rank}. ${esc(r.name)}</th><td>${r.runs}</td><td>${r.wickets}</td><td>${val(r)}</td><td>${r.balanced.toFixed(0)}</td></tr>`).join('')}</table></div>`;
      drawCompare($('pc-aw-c'), d, 'me');
    };
    sel.onchange = draw; await draw();
  } catch (e) { if (here()) el.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}
async function pcCard(comp, no, season) {
  let d;
  try { d = await api(`/api/pc/card?id=${encodeURIComponent(PCR.id)}&comp=${encodeURIComponent(comp)}&no=${no}&season=${encodeURIComponent(season)}`); } catch (e) { toast(e.message); return; }
  MC = {c: d.card, d, f: {}, inn: 0};
  const draw = () => {
    openSheet(`<h3>${esc(d.card.result.text)}</h3><div class="res-card">${mcScorecard()}</div><button class="btn sec" id="pc-close">Close</button>`);
    $('bsheet-in').querySelectorAll('[data-inn]').forEach(b => b.onclick = () => { MC.inn = +b.dataset.inn; draw(); });
    $('pc-close').onclick = closeSheet;
  };
  draw();
}
async function pcAnswer(a) {
  const t = PCR.s.todo, words = t.step === 'camp' || t.step === 'trials' ? 'On to the next step' : t.step === 'end' ? 'A new season' : 'One moment';
  $('pc-todo').querySelectorAll('button').forEach(b => b.disabled = true);
  try { pcShow(await pcWait(words, () => api('/api/pc/answer', {id: PCR.id, ...a}))); pcWithout(); }
  catch (e) { toast(e.message, true); pcTodo(); }
}
/* a competition he is not in needs no click: it is played, and is a line of his story */
function pcWithout() {
  const t = PCR.s.todo;
  if (t.kind === 'comp' && !t.team) pcPlay('rest');
}
async function pcPlay(how) {
  PCR.seen = PCR.s.todo.mine ? PCR.s.todo.mine.length : 0; PCR.was = PCR.s.todo.step;
  LIVE_AWAY = false;
  const bs = [...$('pc-todo').querySelectorAll('button')].filter(b => !b.disabled);
  bs.forEach(b => b.disabled = true);                 // a second press is no second match
  try { await api('/api/pc/play', {id: PCR.id, how}); poll(); } catch (e) { bs.forEach(b => b.disabled = false); toast(e.message, true); }
}
/* his match, or the competition, is over (run.js poll) */
async function pcDone(st) {
  if (typeof seenFlush === 'function') await seenFlush(null);
  CAP.b3 = null;
  if (typeof BAT3D !== 'undefined' && BAT3D.isFull()) document.body.classList.remove('cap-ask');
  let d;
  try { d = await api('/api/pc?id=' + encodeURIComponent(st.player_career)); } catch (e) { toast(e.message, true); goHome(); return; }
  const t = d.state.todo, h = d.state.history[0];
  // the last match of his side: in the competition still open, or, when it has just ended, the newest of his log
  const mine = t.kind === 'comp' && t.mine && t.mine.some(r => !r.away) ? t.mine.filter(r => !r.away) : d.state.log.slice(0, 1).filter(r => h && r.c === h.comp && r.s === h.season);
  pcShow(d, mine[mine.length - 1]);
  pcWithout();
}
function initPlayerCareer() {
  $('pc-new').onclick = () => pcNew(); $('pn-go').onclick = pcStart;
  $('pn-nation').onchange = pcNation; $('pn-hard').onchange = pcHard; $('pn-year').onchange = pcYear;
  $('pn-back').onclick = $('pc-back').onclick = () => navTo('careers');
  $('pn-look').onclick = () => makerLook(PCR.form, 'v-pcnew', $('pn-state').value, $('pn-nation').value);
  pcDrawList();
}
