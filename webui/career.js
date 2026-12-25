/* Career mode: one league season after season (engine/career.py), or a Mushtaq Ali Trophy state with Elite and
   Plate and no auction (engine/state_career.py, "kind": "state"), optionally with the IPL played alongside by the
   computer (engine/ipl_link.py, state.ipl). The server keeps each career in
   results/careers/<id>/; this page starts or opens one, plays its seasons and sends it to the auction room. */
'use strict';

let CAR = null, CAR_ID = '', CAR_TEAM = '';

/* ───────────── form: new career / your careers ───────────── */
/* the Mushtaq Ali Trophy as a "league" for the form: the seasons a state career can start from (those with a Plate) */
function smaLeague() {
  const d = (META.domestic || []).find(x => x.id === 'sma');
  if (!d || !(d.career_seasons || []).length) return null;
  return {id: 'sma', label: `${d.label} (state career)`, state: true,
    seasons: d.seasons.filter(s => d.career_seasons.includes(s.season))
      .map(s => ({season: s.season + (s.squads === 'latest' ? ' (latest squads)' : ''), id: s.season,
        teams: s.teams.slice().sort((a, b) => a.name.localeCompare(b.name))
          .map(t => ({franchise: t.name, label: t.name + (t.plate ? ' (Plate)' : '')}))}))};
}
/* Test cricket as a "league" for the form: a start year, the nations playing then (engine/test_career.py) */
function testLeague() {
  const t = META.test_career;
  if (!t || !t.years.length) return null;
  return {id: 'test', label: 'Test cricket (the Test nations)', test: true,
    seasons: t.years.slice().reverse().map(y => ({season: String(y), id: String(y),
      teams: (t.nations[y] || []).slice().sort().map(n => ({franchise: n, label: n}))}))};
}
const kLeagues = () => [...META.leagues, ...(smaLeague() ? [smaLeague()] : []), ...(testLeague() ? [testLeague()] : [])];
function initCareerForm() {
  fillSelect($('k-league'), kLeagues().map(l => ({v: l.id, t: l.label})));
  const seasons = () => {
    const l = kLeague(), st = l && l.state, te = l && l.test;
    fillSelect($('k-season'), l ? l.seasons.map(s => ({v: s.id || s.season, t: s.season})) : []);
    $('k-mega-box').style.display = st || te ? 'none' : '';
    $('k-ipl-box').style.display = st ? '' : 'none';
    $('k-rounds-box').style.display = te ? '' : 'none';
    $('k-know').closest('.fg').style.display = te ? 'none' : '';
    $('k-user-l').textContent = st ? 'Your state' : te ? 'Your nation' : 'Your franchise';
    $('k-user-hint').textContent = st ? 'You can captain it each season; its squad carries over, with no auction.'
      : te ? 'You can captain its Tests each season. Players age, retire and are replaced; there is no auction.'
      : 'You make its auction calls and can captain it each season.';
    kTeams();
  };
  $('k-league').onchange = seasons; $('k-season').onchange = kTeams;
  seasons(); drawCareers();
}
const kLeague = () => kLeagues().find(x => x.id === $('k-league').value);
function kTeams() {
  const l = kLeague(), s = l && l.seasons.find(x => (x.id || x.season) === $('k-season').value);
  const teams = s ? s.teams.map(t => ({v: t.franchise || t.name, t: t.label || t.franchise || t.name})) : [];
  fillSelect($('k-user'), [...teams, {v: '', t: '— none: watch the computer run every team —'}]);
}
function drawCareers() {
  const list = META.careers || [];
  $('k-list').innerHTML = list.length ? list.map(c => `<div class="sv-item" data-id="${esc(c.id)}">
      <b>${esc(c.name)}</b>
      <span class="muted small">${esc(c.league)}${c.ipl ? ' + IPL' : ''} · next: ${esc(c.season)} ${c.phase === 'auction' ? 'auction' : 'season'} · ${c.played} season${c.played === 1 ? '' : 's'} played${c.user ? ` · ${esc(c.user)}: ${c.titles} title${c.titles === 1 ? '' : 's'}` : ''}</span>
      <div class="sv-btns"><button class="btn sec" data-a="open">Open</button><button class="btn sec" data-a="delete">Delete</button></div></div>`).join('')
    : MD.empty('No careers yet', 'Pick a league, a season and a side below. Your seasons will be kept here.');
  $('k-list').querySelectorAll('.sv-item').forEach(el => {
    const id = el.dataset.id, c = list.find(x => x.id === id);
    el.querySelector('[data-a="open"]').onclick = () => openCareer(id);
    el.querySelector('[data-a="delete"]').onclick = async () => {
      if (!confirm(`Delete the career “${c.name}” and all its seasons? This cannot be undone.`)) return;
      try { META.careers = (await api('/api/career/delete', {id})).careers; drawCareers(); }
      catch (e) { toast(e.message, true); }         // a season of it is being played
    };
  });
}
async function startCareer() {
  // a wait longer than a moment says what it is for and counts (a Test career's nations take about a minute)
  const test = $('k-league').value === 'test', t0 = Date.now(), box = document.createElement('div');
  box.className = 'kc-wait'; box.setAttribute('role', 'status');
  box.innerHTML = `${MD.loader()}<div><b>${test ? 'Gathering the Test nations and their players' : 'Setting up the league'}</b>
    <span class="muted small">${test ? 'This takes about a minute.' : 'This takes a few seconds.'} <i aria-hidden="true"></i></span></div>`;
  const show = setTimeout(() => document.body.append(box), 500);
  const tick = setInterval(() => { box.querySelector('i').textContent = Math.round((Date.now() - t0) / 1000) + ' s'; }, 1000);
  let d;
  try { d = await api('/api/career/new', {league: $('k-league').value, season: $('k-season').value, user: $('k-user').value,
    mega_every: +$('k-mega').value, rounds: +$('k-rounds').value, ipl: $('k-ipl').checked, name: $('k-name').value.trim(), seed: $('k-seed').value.trim(),
    knowledge: $('k-know').value}); }
  finally { clearTimeout(show); clearInterval(tick); box.remove(); }
  careerLoaded(d);
}
async function openCareer(id) {
  try { careerLoaded(await api('/api/career?id=' + encodeURIComponent(id))); }
  catch (e) { toast(e.message, true); }
}
const knowNote = c => c.knowledge === 'hindsight' ? ' · real ratings shown (hindsight)' : ' · ratings shown: what the teams know';
function careerLoaded(d) {
  CAR = d.state; CAR_ID = d.id; META.careers = d.careers;
  if (!CAR_TEAM || !CAR.teams.includes(CAR_TEAM)) CAR_TEAM = CAR.user || CAR.teams[0];
  drawCareers(); renderCareer();
}

/* ───────────── career dashboard ───────────── */
function renderCareer() {
  const c = CAR, me = c.user;
  showView('v-career'); $('go-btn').disabled = false;
  $('kc-title').innerHTML = `${me ? badge(me, 'md') : ''}<span>${esc(c.name)}</span>`; $('kc-head').setAttribute('style', me ? tStyle(me) : '');
  $('kc-div').style.display = c.kind === 'state' ? '' : 'none';
  $('kc-ipl').style.display = c.ipl ? '' : 'none';
  if (c.kind === 'state') { renderStateCareer(); return; }
  if (c.kind === 'test') { renderTestCareer(); return; }
  $('kc-sub').textContent = `${c.league_label} from ${c.start} · ${c.history.length} season${c.history.length === 1 ? '' : 's'} played · `
    + `mega auction every ${c.mega_every === 1 ? 'season' : c.mega_every + ' seasons'} · ${c.pool_size} players in the league`
    + (c.real ? '' : ' · past the real seasons: newcomers are made-up players') + knowNote(c);
  const auction = c.phase === 'auction';
  $('kc-next').innerHTML = auction
    ? `<h3>${esc(c.season)}: ${c.auction_kind === 'mega' ? 'mega auction' : 'mini auction'}</h3>
       <p class="muted small" style="margin:4px 0 8px">${c.auction_kind === 'mega'
         ? 'Every squad is broken up: teams retain up to 6 (₹18/14/11/18/14 cr capped, ₹4 cr uncapped) and get Right to Match cards for the rest.'
         : 'Teams keep their squads at their contract prices or release players; the released, the unsold and the newcomers go under the hammer.'}</p>
       <div class="au-act">${me ? `<button class="btn go" id="kc-auction">Go to the auction</button>` : ''}
       <button class="btn sec" id="kc-auto">${me ? 'Let the computer decide for me' : 'Run the auction'}</button></div>`
    : `<h3>Season ${esc(c.season)}</h3>
       <div class="checks" style="margin:6px 0">
         ${me ? `<label><input type="checkbox" id="kc-cap" ${$('kc-cap') && !$('kc-cap').checked ? '' : 'checked'}> Captain ${esc(me)}</label>
           <label title="Set each batter's aggression and each bowler's plan (1-9 bars) and play ball by ball"><input type="checkbox" id="kc-ball" ${$('kc-ball') && !$('kc-ball').checked ? '' : 'checked'}> Ball by ball (aggression bars)</label>` : ''}
         <label><input type="checkbox" id="kc-rain" checked> Rain (DLS)</label></div>
       ${me ? `<div class="fg" style="margin:4px 0 8px"><label>Opponent captains</label><select id="kc-opp">
         <option value="expert">Expert</option><option value="average">Average</option><option value="easy">Easy</option></select></div>` : ''}
       <div class="au-act"><button class="btn go" id="kc-play">▶ Play season ${esc(c.season)}</button></div>`;
  if ($('kc-auction')) $('kc-auction').onclick = careerAuction;
  if ($('kc-auto')) $('kc-auto').onclick = () => careerAuction(true);
  if ($('kc-play')) $('kc-play').onclick = playCareerSeason;
  $('kc-news').innerHTML = c.news.length ? c.news.map(n => `<li>${esc(n)}</li>`).join('') : '<li class="muted">Nothing yet.</li>';
  // honours
  $('kc-hist').innerHTML = c.history.length ? `<tr><th>Season</th><th>Champions</th><th>Runners-up</th>${me ? '<th>' + esc(me) + '</th>' : ''}
      <th>Most runs</th><th>Most wickets</th><th>MVP</th><th></th></tr>` + c.history.slice().reverse().map(h => `<tr>
      <td>${esc(h.season)}</td><td title="${esc(h.champion)}">${teamCell(h.champion)}</td><td title="${esc(h.runner_up || '')}">${h.runner_up ? teamCell(h.runner_up) : ''}</td>
      ${me ? `<td>${esc(h.user_pos || '')}${h.captaincy !== null && h.captaincy !== undefined ? ` <span class="muted small">(calls ${sgn(h.captaincy)})</span>` : ''}</td>` : ''}
      <td>${h.orange ? `${esc(h.orange.name)} <span class="muted small">${h.orange.runs}</span>` : ''}</td>
      <td>${h.purple ? `${esc(h.purple.name)} <span class="muted small">${h.purple.wkts}</span>` : ''}</td>
      <td>${h.mvp ? esc(h.mvp.name) : ''}</td>
      <td>${h.run ? `<button class="btn sec kc-open" data-run="${esc(h.run)}">Results</button>` : ''}</td></tr>`).join('')
    : '<tr><td class="muted">No seasons played yet.</td></tr>';
  document.querySelectorAll('.kc-open').forEach(b => b.onclick = () => showResults(b.dataset.run));
  const titles = Object.entries(c.titles).sort((a, b) => b[1] - a[1]);
  $('kc-titles').innerHTML = titles.length ? titles.map(([t, n]) => `<li class="${t === me ? 'crease' : ''}">${esc(t)} <span>${'🏆'.repeat(Math.min(n, 10))} ${n}</span></li>`).join('') : '<li class="muted">No titles yet.</li>';
  // squads
  fillSelect($('kc-team'), c.teams.map(t => ({v: t, t: t === me ? `${t} (yours)` : t})));
  $('kc-team').value = CAR_TEAM; $('kc-team').onchange = () => { CAR_TEAM = $('kc-team').value; drawCareerSquad(); };
  drawCareerSquad();
  careerLeaders();
}
/* a Mushtaq Ali Trophy state career: no auction; Elite groups and the Plate; promotion and relegation */
function renderStateCareer() {
  const c = CAR, me = c.user, n = c.history.length;
  const tier = t => c.plate.includes(t) ? 'Plate' : 'Elite';
  const grp = t => Object.keys(c.groups).find(g => c.groups[g].includes(t));
  const was = id => $(id) && !$(id).checked ? '' : 'checked';
  $('kc-sub').textContent = `${c.league_label} from ${c.start} · ${n} season${n === 1 ? '' : 's'} played · `
    + `${c.teams.length} states, ${c.plate.length} in the Plate · ${c.pool_size} players` + knowNote(c)
    + (c.ipl ? ' · the IPL plays alongside' : '');
  $('kc-next').innerHTML = `<h3>Season ${esc(c.season)}</h3>
     ${me ? `<p class="muted small" style="margin:4px 0 8px">${esc(me)} ${tier(me) === 'Plate'
       ? 'plays in the Plate: win it to go up.' : `plays in ${esc(/elite/i.test(grp(me)) ? grp(me) : 'the Elite, group ' + grp(me))}. The lowest Elite side goes down.`}</p>` : ''}
     <div class="checks" style="margin:6px 0">
       ${me ? `<label><input type="checkbox" id="kc-cap" ${was('kc-cap')}> Captain ${esc(me)}</label>
         <label title="Set each batter's aggression and each bowler's plan (1-9 bars) and play ball by ball"><input type="checkbox" id="kc-ball" ${was('kc-ball')}> Ball by ball (aggression bars)</label>` : ''}
       <label><input type="checkbox" id="kc-rain" checked> Rain (DLS)</label></div>
     ${me ? `<div class="fg" style="margin:4px 0 8px"><label>Opponent captains</label><select id="kc-opp">
       <option value="expert">Expert</option><option value="average">Average</option><option value="easy">Easy</option></select></div>` : ''}
     <div class="au-act"><button class="btn go" id="kc-play">▶ Play season ${esc(c.season)}${c.ipl ? ` and IPL ${esc(c.ipl.next)}` : ''}</button>
       <span class="muted small">${c.matches} matches${c.ipl ? ` + ${c.ipl.matches} IPL matches the computer plays` : ''}</span></div>`;
  $('kc-play').onclick = playCareerSeason;
  $('kc-div-h').textContent = `Groups ${c.season}`;
  /* one line per group, your state in bold */
  const line = (g, ts) => `<div class="kicker" style="margin-top:6px">${esc(g)}</div>
    <div class="small">${ts.map(t => t === me ? `<b>${esc(t)}</b>` : esc(t)).join(' · ')}</div>`;
  $('kc-groups').innerHTML = Object.entries(c.groups).map(([g, ts]) => line(g, ts)).join('') + line('Plate', c.plate);
  $('kc-news').innerHTML = c.news.length ? c.news.map(x => `<li>${esc(x)}</li>`).join('') : '<li class="muted">Nothing yet.</li>';
  $('kc-hist').innerHTML = n ? `<tr><th>Season</th><th>Champions</th><th>Runners-up</th><th>Up</th><th>Down</th>${me ? '<th>' + esc(me) + '</th>' : ''}
      <th>Most runs</th><th>Most wickets</th><th></th>${c.ipl ? '<th>IPL</th>' : ''}</tr>` + c.history.slice().reverse().map(h => `<tr>
      <td>${esc(h.season)}</td><td class="${h.champion === me ? 'w' : ''}"><b>${esc(h.champion)}</b></td><td>${esc(h.runner_up || '')}</td>
      <td>${esc(h.promoted || '')}</td><td>${esc(h.relegated || '')}</td>
      ${me ? `<td>${esc(h.user_pos || '')}${h.captaincy !== null && h.captaincy !== undefined ? ` <span class="muted small">(calls ${sgn(h.captaincy)})</span>` : ''}</td>` : ''}
      <td>${h.orange ? `${esc(h.orange.name)} <span class="muted small">${esc(h.orange.team)} ${h.orange.runs}</span>` : ''}</td>
      <td>${h.purple ? `${esc(h.purple.name)} <span class="muted small">${esc(h.purple.team)} ${h.purple.wkts}</span>` : ''}</td>
      <td>${h.run ? `<button class="btn sec kc-open" data-run="${esc(h.run)}">Results</button>` : ''}</td>
      ${c.ipl ? `<td>${h.ipl ? `<span class="small">${esc(h.ipl.season)}: <b>${esc(h.ipl.champion)}</b></span>
        ${h.ipl.run ? `<button class="btn sec kc-open" data-run="${esc(h.ipl.run)}">Results</button>` : ''}` : ''}</td>` : ''}</tr>`).join('')
    : '<tr><td class="muted">No seasons played yet.</td></tr>';
  drawIplPanel();
  document.querySelectorAll('.kc-open').forEach(b => b.onclick = () => showResults(b.dataset.run));
  const titles = Object.entries(c.titles).sort((a, b) => b[1] - a[1]);
  $('kc-titles').innerHTML = titles.length ? titles.map(([t, k]) => `<li class="${t === me ? 'crease' : ''}">${esc(t)} <span>${'🏆'.repeat(Math.min(k, 10))} ${k}</span></li>`).join('') : '<li class="muted">No titles yet.</li>';
  fillSelect($('kc-team'), c.teams.map(t => ({v: t, t: t + (t === me ? ' (yours)' : '') + (tier(t) === 'Plate' ? ' · Plate' : '')})));
  $('kc-team').value = CAR_TEAM; $('kc-team').onchange = () => { CAR_TEAM = $('kc-team').value; drawCareerSquad(); };
  drawCareerSquad();
  careerLeaders();
}
/* a Test career: the Test nations season after season; no auction, no money */
function renderTestCareer() {
  const c = CAR, me = c.user, n = c.history.length;
  const was = id => $(id) && !$(id).checked ? '' : 'checked';
  $('kc-sub').textContent = `Test cricket from ${c.start} · ${n} season${n === 1 ? '' : 's'} played · ${c.teams.length} nations, `
    + `${c.rounds === 2 ? 'home and away' : 'meeting once'} · ${c.pool_size} players`
    + (c.real ? '' : ' · past the real years: newcomers are made-up players');
  $('kc-next').innerHTML = `<h3>Season ${esc(c.season)}</h3>
     <p class="muted small" style="margin:4px 0 8px">Every nation plays every other${c.rounds === 2 ? ' at home and away' : ' once'}; the top two of the table play a final.</p>
     <div class="checks" style="margin:6px 0">
       ${me ? `<label><input type="checkbox" id="kc-cap" ${$('kc-cap') && $('kc-cap').checked ? 'checked' : ''}> Captain ${esc(me)}</label>
         <label title="Set each batter's approach and each bowler's plan and play over by over"><input type="checkbox" id="kc-ball" ${was('kc-ball')}> Over by over (bars)</label>` : ''}</div>
     ${me ? `<div class="fg" style="margin:4px 0 8px"><label>Opponent captains</label><select id="kc-opp">
       <option value="expert">Expert</option><option value="average">Average</option><option value="easy">Easy</option></select></div>` : ''}
     <div class="au-act"><button class="btn go" id="kc-play">▶ Play season ${esc(c.season)}</button>
       <span class="muted small">${c.matches} Tests</span></div>`;
  $('kc-play').onclick = playCareerSeason;
  $('kc-news').innerHTML = c.news.length ? c.news.map(x => `<li>${esc(x)}</li>`).join('') : '<li class="muted">Nothing yet.</li>';
  $('kc-hist').innerHTML = n ? `<tr><th>Season</th><th>Champions</th><th>Runners-up</th>${me ? '<th>' + esc(me) + '</th>' : ''}
      <th>Most runs</th><th>Most wickets</th><th>Best player</th><th></th></tr>` + c.history.slice().reverse().map(h => `<tr>
      <td>${esc(h.season)}</td><td class="${h.champion === me ? 'w' : ''}"><b>${esc(h.champion)}</b></td><td>${esc(h.runner_up || '')}</td>
      ${me ? `<td>${esc(h.user_pos || '')}${h.captaincy !== null && h.captaincy !== undefined ? ` <span class="muted small">(calls ${sgn(h.captaincy)})</span>` : ''}</td>` : ''}
      <td>${h.orange ? `${esc(h.orange.name)} <span class="muted small">${esc(h.orange.team)} ${h.orange.runs}</span>` : ''}</td>
      <td>${h.purple ? `${esc(h.purple.name)} <span class="muted small">${esc(h.purple.team)} ${h.purple.wkts}</span>` : ''}</td>
      <td>${h.mvp ? `${esc(h.mvp.name)} <span class="muted small">${esc(h.mvp.team)}</span>` : ''}</td>
      <td>${h.run ? `<button class="btn sec kc-open" data-run="${esc(h.run)}">Results</button>` : ''}</td></tr>`).join('')
    : '<tr><td class="muted">No seasons played yet.</td></tr>';
  document.querySelectorAll('.kc-open').forEach(b => b.onclick = () => showResults(b.dataset.run));
  const titles = Object.entries(c.titles).sort((a, b) => b[1] - a[1]);
  $('kc-titles').innerHTML = titles.length ? titles.map(([t, k]) => `<li class="${t === me ? 'crease' : ''}">${esc(t)} <span>${'🏆'.repeat(Math.min(k, 10))} ${k}</span></li>`).join('') : '<li class="muted">No titles yet.</li>';
  fillSelect($('kc-team'), c.teams.map(t => ({v: t, t: t + (t === me ? ' (yours)' : '')})));
  $('kc-team').value = CAR_TEAM; $('kc-team').onchange = () => { CAR_TEAM = $('kc-team').value; drawCareerSquad(); };
  drawCareerSquad();
  careerLeaders();
}
/* the IPL alongside a state career: last season, contracts by state, titles, IPL leaders */
function drawIplPanel() {
  const c = CAR, x = c.ipl, me = c.user;
  if (!x) return;
  const l = x.last, by = Object.entries(x.by_state).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  const lead = (rows, k, unit) => rows.filter(r => r[k]).slice(0, 5).map(r => `${esc(r.name)} <span class="muted">${r[k]} ${unit}</span>`).join(' · ');
  const titles = Object.entries(x.titles).sort((a, b) => b[1] - a[1]);
  $('kc-ipl').innerHTML = `<h3>IPL</h3>
    ${l ? `<div class="small"><b>${esc(l.season)}</b>: ${esc(l.champion)} beat ${esc(l.runner_up)} in the final.
      ${l.orange ? `Most runs ${esc(l.orange.name)} ${l.orange.runs}.` : ''} ${l.purple ? `Most wickets ${esc(l.purple.name)} ${l.purple.wkts}.` : ''}</div>`
      : `<div class="small muted">IPL ${esc(x.next)} is played with its real squads after this Trophy season; auctions from the next year.</div>`}
    <div class="small" style="margin-top:6px">${x.contracted} players hold IPL contracts${me ? `; ${x.by_state[me] || 0} of them play for ${esc(me)}` : ''}.</div>
    ${by.length ? `<div class="kicker" style="margin-top:6px">Most IPL players</div><div class="small">${by.slice(0, 6).map(([s, n]) => `${s === me ? `<b>${esc(s)}</b>` : esc(s)} ${n}`).join(' · ')}</div>` : ''}
    ${titles.length ? `<div class="kicker" style="margin-top:6px">IPL titles</div><div class="small">${titles.map(([t, n]) => `${esc(t)} ${n}`).join(' · ')}</div>` : ''}
    ${x.leaders.runs.length ? `<div class="kicker" style="margin-top:6px">IPL most runs</div><div class="small">${lead(x.leaders.runs, 'runs', '')}</div>
      <div class="kicker" style="margin-top:6px">IPL most wickets</div><div class="small">${lead(x.leaders.wkts, 'wkts', '')}</div>` : ''}`;
}
function careerLeaders() {
  const c = CAR;
  table($('kc-runs'), [{k: 'name', label: 'Player', html: r => `${esc(r.name)}${r.active ? '' : ' <span class="muted small">retired</span>'}`},
    {k: 'seasons', label: 'Seasons', num: true}, {k: 'matches', label: 'M', num: true}, {k: 'runs', label: 'Runs', num: true},
    {k: 'avg', label: 'Avg', num: true, f: r => fmtNum(r.avg, 1)}, {k: 'sr', label: 'SR', num: true, f: r => fmtNum(r.sr, 1)},
    {k: 'hundreds', label: '100s', num: true}, {k: 'fifties', label: '50s', num: true}, {k: 'hs', label: 'HS', num: true, f: r => r.hs + (r.hs_no ? '*' : '')},
    {k: 'titles', label: 'Titles', num: true}], c.leaders.runs, {sort: {k: 'runs', dir: -1}, empty: 'No matches yet'});
  table($('kc-wkts'), [{k: 'name', label: 'Player', html: r => `${esc(r.name)}${r.active ? '' : ' <span class="muted small">retired</span>'}`},
    {k: 'seasons', label: 'Seasons', num: true}, {k: 'matches', label: 'M', num: true}, {k: 'wkts', label: 'Wkts', num: true},
    {k: 'bowl_avg', label: 'Avg', num: true, f: r => fmtNum(r.bowl_avg, 1)}, {k: 'econ', label: 'Econ', num: true, f: r => fmtNum(r.econ, 2)},
    {k: 'best', label: 'Best', f: r => r.best[0] + '/' + r.best[1]}, {k: 'titles', label: 'Titles', num: true}],
    c.leaders.wkts, {sort: {k: 'wkts', dir: -1}, empty: 'No matches yet'});
  // a new career shows the season to play and the squad; news, titles and records come once there are any
  const show = (el, on) => { el.style.display = on ? '' : 'none'; return on; };
  show($('kc-honours'), c.history.length);
  const side = [show($('kc-news').parentElement, c.news.length), show($('kc-titles').parentElement, Object.keys(c.titles).length),
    show($('kc-lead'), c.leaders.runs.length || c.leaders.wkts.length), c.kind === 'state', !!c.ipl];
  $('kc-honours').closest('.cap-grid').classList.toggle('solo', !side.some(Boolean));
}
function drawCareerSquad() {
  const rows = CAR.squads[CAR_TEAM] || [];
  if (CAR.kind === 'test') {
    const sq = rows.filter(r => r.in_squad), age = sq.length ? (sq.reduce((a, r) => a + r.age, 0) / sq.length).toFixed(1) : '–';
    $('kc-squad-sub').textContent = `${sq.length} in this season's squad (average age ${age}), ${rows.length - sq.length} others who could be picked`;
    table($('kc-squad'), [
      {k: 'name', label: 'Player', html: r => `${r.in_squad ? `<b>${esc(r.name)}</b>` : esc(r.name)}${r.made_up ? ' <span class="muted small">new</span>' : ''}${r.in_squad ? '' : ' <span class="muted small">not in the squad</span>'}`},
      {k: 'role', label: 'Role'}, {k: 'age', label: 'Age', num: true}, {k: 'caps', label: 'Tests', num: true},
      {k: 'bat_avg', label: 'Bat avg', num: true, f: r => fmtNum(r.bat_avg, 1)},
      {k: 'bowl_avg', label: 'Bowl avg', num: true, f: r => fmtNum(r.bowl_avg, 1)}, {k: 'econ', label: 'Econ', num: true, f: r => fmtNum(r.econ, 2)},
      {k: 'seasons', label: 'Seasons here', num: true}],
      rows, {empty: 'No players'});
    return;
  }
  if (CAR.kind === 'state') {
    const age = rows.length ? (rows.reduce((a, r) => a + r.age, 0) / rows.length).toFixed(1) : '–';
    $('kc-squad-sub').textContent = `${rows.length} players, average age ${age}`;
    table($('kc-squad'), [
      {k: 'name', label: 'Player', html: r => `${esc(r.name)}${r.made_up ? ' <span class="muted small">new</span>' : ''}${seenTag(r)}`},
      {k: 'age', label: 'Age', num: true},
      {k: 'bat_avg', label: 'Bat avg', num: true, f: r => fmtNum(r.bat_avg, 1)}, {k: 'bat_sr', label: 'SR', num: true, f: r => fmtNum(r.bat_sr, 1)},
      {k: 'econ', label: 'Econ', num: true, f: r => fmtNum(r.econ, 2)}, {k: 'bowl_avg', label: 'Bowl avg', num: true, f: r => fmtNum(r.bowl_avg, 1)},
      {k: 'seasons', label: 'Seasons', num: true},
      ...(CAR.ipl ? [{k: 'ipl', label: 'IPL team', html: r => r.ipl ? `${esc(r.ipl)} <span class="muted small">${cr(r.ipl_price)}</span>` : ''},
        {k: 'ipl_m', label: 'IPL M', num: true}, {k: 'ipl_runs', label: 'IPL runs', num: true}, {k: 'ipl_wkts', label: 'IPL wkts', num: true}] : [])],
      rows, {sort: {k: 'seasons', dir: -1}, empty: 'No players'});
    const n = CAR.ipl ? rows.filter(r => r.ipl).length : 0;
    if (n) $('kc-squad-sub').textContent += ` · ${n} with IPL contracts`;
    return;
  }
  const os = rows.filter(r => r.overseas).length, spent = rows.reduce((a, r) => a + r.price, 0);
  $('kc-squad-sub').textContent = `${rows.length} players, ${os} overseas · contracts ${cr(spent)}`;
  table($('kc-squad'), [
    {k: 'name', label: 'Player', html: r => `${esc(r.name)}${osTag(r)}${r.made_up ? ' <span class="muted small">new</span>' : ''}${seenTag(r)}`},
    {k: 'age', label: 'Age', num: true}, {k: 'nation', label: 'Nation', f: r => (r.nation || '').replace(/^league:.*/, '')},
    {k: 'bat_avg', label: 'Bat avg', num: true, f: r => fmtNum(r.bat_avg, 1)}, {k: 'bat_sr', label: 'SR', num: true, f: r => fmtNum(r.bat_sr, 1)},
    {k: 'econ', label: 'Econ', num: true, f: r => fmtNum(r.econ, 2)}, {k: 'bowl_avg', label: 'Bowl avg', num: true, f: r => fmtNum(r.bowl_avg, 1)},
    {k: 'seasons', label: 'Seasons', num: true}, {k: 'price', label: 'Contract', num: true, f: r => cr(r.price)},
  ], rows, {sort: {k: 'price', dir: -1}, empty: 'No players'});
}
async function careerAuction(auto) {
  try {
    const d = await api('/api/career/auction', {id: CAR_ID, auto: auto === true});
    if (d.state && d.state.phase !== undefined && d.state.teams && d.state.board) { openAuctionRoom(d); return; }
    careerLoaded(d); toast('Auction done: the squads for the new season are set.');
  } catch (e) { toast(e.message, true); }
}
async function careerAuctionDone() {
  try { careerLoaded(await api('/api/career/auction_done', {id: CAR_ID})); toast('Squads saved for the new season.'); }
  catch (e) { $('au-msg').textContent = e.message; }
}
async function playCareerSeason() {
  const me = CAR.user, cap = me && $('kc-cap') && $('kc-cap').checked;
  if (CAR.kind === 'test') {
    const body = {mode: 'career', career: CAR_ID, fmt: 'test', rain: false};
    if (cap) { body.captain = me; body.opponents = $('kc-opp').value; body.manual = ['toss', 'xi', 'bowler', 'declare', 'follow_on', 'new_ball', 'nightwatchman', 'result', ...($('kc-ball') && $('kc-ball').checked ? ['ball'] : [])]; }
    try { await api('/api/run', body); poll(); }
    catch (e) { toast(e.message, true); }
    return;
  }
  const impact = CAR.league === 'ipl' && CAR.year >= 2023;
  const body = {mode: 'career', career: CAR_ID, fmt: 't20', rain: $('kc-rain').checked};
  if (cap) { body.captain = me; body.opponents = $('kc-opp').value; body.manual = ['toss', 'xi', 'bowler', 'batter', 'result', ...(impact ? ['impact'] : []), ...($('kc-ball') && $('kc-ball').checked ? ['ball'] : [])]; CAP.impact = impact; }
  try { await api('/api/run', body); poll(); }
  catch (e) { toast(e.message, true); }
}
