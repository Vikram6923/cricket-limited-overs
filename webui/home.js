'use strict';
/* Home: the state every screen shares, the modes, the quick match, navigation and start-up (init). */

/* ───────────────────────── state / init ───────────────────────── */
let META = null, MODE = 'series';

/* modes: home tiles, setup header */
const ICON = {
  series: '<circle cx="12" cy="12" r="8"/><path d="M8 6c2 3 2 9 0 12M16 6c-2 3-2 9 0 12"/>',
  mp: '<rect x="3" y="5" width="8" height="13" rx="2"/><rect x="13" y="5" width="8" height="13" rx="2"/>',
  tournament: '<path d="M7 4h10v4a5 5 0 0 1-10 0z"/><path d="M12 13v4M8 20h8M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/>',
  league: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
  domestic: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  firstclass: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>',
  career: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  auction: '<path d="M14 4l6 6-3 3-6-6zM11 7l-8 8 3 3 8-8M3 21h8"/>',
  draft: '<path d="M4 6h16M4 12h10M4 18h13"/>',
  classic: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  classic_t: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  wtc: '<path d="M8 3h8v5a4 4 0 0 1-8 0z"/><path d="M12 12v5M8 21h8M9 17h6"/><circle cx="12" cy="6.5" r="1"/>',
  builder: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M17 8v6M14 11h6"/>',
  saved: '<path d="M6 3h12v18l-6-4-6 4z"/>'};
const MODES = {
  series: {t: 'Match or series', s: 'T20, ODI or Test: two saved teams, one to seven matches', g: 'Quick play', c: '#2ee88a'},
  mp: {t: 'Two players', s: 'You v a friend on another device: T20, ODI or Test', g: 'Quick play', c: '#3d8bff'},
  tournament: {t: 'Tournament', s: 'Groups, a points table, knockouts: T20, ODI or Test', g: 'Quick play', c: '#f6c453'},
  wtc: {t: 'World Test Championship', s: 'Test nations, home and away series, a final at Lord\'s', g: 'Quick play', c: '#ff4061'},
  league: {t: 'League season', s: 'Any IPL, BBL, PSL… season with the real squads', g: 'Seasons and careers', c: '#f6c453', feat: true},
  domestic: {t: 'Mushtaq Ali Trophy', s: "India's 38 states: a real season's groups, format and squads", g: 'Seasons and careers', c: '#ff9f43'},
  firstclass: {t: 'First-class season', s: 'County Championship, Sheffield Shield or Plunket Shield: four-day cricket, real squads', g: 'Seasons and careers', c: '#9bc4e2'},
  career: {t: 'Career', s: 'Be one player from the age of 16, or run a franchise or a state for years', g: 'Seasons and careers', c: '#b26bff', feat: true},
  auction: {t: 'Auction', s: 'Bid live with retentions and Right to Match', g: 'Seasons and careers', c: '#ff4061'},
  draft: {t: 'Fantasy draft', s: 'Snake draft from any era, then a league', g: 'Seasons and careers', c: '#39c5cf'},
  classic: {t: 'Classic series', s: 'Any nation, any era, T20, ODI or Test: Australia 2003–07 v India 2011', g: 'History', c: '#f6c453'},
  classic_t: {t: 'Classic tournament', s: 'Great sides from different eras', g: 'History', c: '#2ee88a'},
  builder: {t: 'Team builder', s: 'Pick 11–15 from about 6,500 rated players', g: 'Tools', c: '#3d8bff'},
  saved: {t: 'Saved', s: 'Seasons and series you kept', g: 'Tools', c: '#8d9bb5'}};
const modeIcon = (m, cls = '') => `<span class="mic ${cls}" style="--mc:${MODES[m].c}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[m]}</svg></span>`;
/* the app with no server (webui/offline) lists the modes it has in META.modes; the server has them all */
const hasMode = k => !META.modes || META.modes.includes(k);
function limitModes() {
  if (!META.modes) return;
  if (!META.formats.test) {
    const plain = s => s.replace(', ODI or Test', ' or ODI').replace(/[:,] Tests too|: T20 or ODI$/, '');
    Object.values(MODES).forEach(m => m.s = plain(m.s));
    Object.keys(DOOR_LINE).forEach(k => DOOR_LINE[k] = plain(DOOR_LINE[k]));
    $('c-fmt').querySelector('option[value="test"]').remove();
  }
  if (!hasMode('career')) {
    document.querySelectorAll('[data-nav="careers"]').forEach(b => b.remove());
    [...DOORS, ...Object.values(MODES)].forEach(x => ['t', 'g'].forEach(k => { if (/^Seasons (&|and) careers$/.test(x[k])) x[k] = 'Seasons'; }));
  }
}
function drawModeTiles() {
  const groups = {};
  Object.entries(MODES).filter(([k]) => hasMode(k)).forEach(([k, m]) => (groups[m.g] = groups[m.g] || []).push(k));
  $('home-modes').innerHTML = Object.entries(groups).map(([g, ks]) => `<div class="grp"><div class="kicker">${esc(g)}</div>${ks.map(k =>
    `<button class="card tile mode ${MODES[k].feat ? 'feat' : ''}" data-mode="${k}">${modeIcon(k)}<div><b>${esc(MODES[k].t)}</b><span>${esc(MODES[k].s)}</span></div></button>`).join('')}</div>`).join('');
}

/* home: one way in. Play = you captain the left team, ball by ball; the computer picks
   the XI, the next batter and the Impact Player (6.3). The two teams live in the Match or series form (s-t1 / s-t2). */
const heroTeams = () => { const n = META.teams.map(t => t.name); return [$('s-t1').value || n[0], $('s-t2').value || n[1] || n[0]]; };
const HERO_FMTS = ['t20', 'odi', 'test'];
function drawHero() {
  const names = META.teams.map(t => t.name), fmt = $('c-fmt').value, tt = heroTeams(), test = fmt === 'test';
  const side = i => `<button class="qh-team" data-side="${i}" title="Change team">${badge(tt[i], 'lg')}
    <span class="qh-nm">${esc(pickName(tt[i], names))}</span></button>`;
  MD.stage(fmt, tt);
  $('hero').innerHTML = `<p class="qh-tag">Captain a real ${fmtLabel(fmt)} side, ${test ? 'over by over, for five days' : 'ball by ball'}.</p>
    <div class="qh-vs">${side(0)}<span class="qh-v">v</span>${side(1)}</div>
    <div class="seg qh-fmt" id="h-fmt">${HERO_FMTS.filter(f => META.formats[f]).map(f => `<button data-f="${f}" aria-pressed="${fmt === f}" class="${fmt === f ? 'on' : ''}">${fmtLabel(f)}</button>`).join('')}</div>
    <button class="btn go big qh-play" id="h-play">&#9654;&nbsp; Play</button>
    <button class="lnk qh-sim" id="h-sim">Just simulate the result &rsaquo;</button>
    <div class="err" id="h-err"></div>`;
  $('hero').querySelectorAll('.qh-team').forEach(b => b.onclick = () => teamSheet(+b.dataset.side));
  $('h-fmt').querySelectorAll('button').forEach(b => b.onclick = () => heroFormat(b.dataset.f));
  $('h-play').onclick = openPre;
  $('h-sim').onclick = simulateQuick;
}
function setHeroTeam(i, name) {
  const id = 's-t' + (i + 1);
  const other = 's-t' + (2 - i), old = $(id).value;
  if (name === $(other).value) { $(other).value = old; showRoster(other, 's-r' + (2 - i)); }     // the other side's team: the two swap
  $(id).value = name; showRoster(id, 's-r' + (i + 1)); drawHero();
}
/* T20, ODI or Test: the two teams follow the format (fillTeams: "India T20 2024" -> "India Test 2025") */
function heroFormat(f) {
  COND.fmt = true;                              // chosen by hand: the format no longer follows the teams
  $('c-fmt').value = f; $('c-fmt').dispatchEvent(new Event('change'));
  drawHero();
}
/* the team sheet: nations, franchises and your own teams, big rows */
const isNationPreset = n => / (T20|ODI|Test) \d{4}$/.test(n);
const isFranchise = n => !isNationPreset(n) && / (19|20)\d{2}$/.test(n) && !!TEAM_ID[teamKey(n)];
function teamSheet(side, done) {
  const all = META.teams.map(t => t.name), fmt = $('c-fmt').value, cur = heroTeams()[side];                    // done(name): a set-up form asked
  const names = teamsFor(fmt);                 // only sides that can play this format
  const nat = names.filter(isNationPreset);
  const fr = names.filter(isFranchise), own = all.filter(n => !isNationPreset(n) && !isFranchise(n));
  const yr = fr.length ? (fr[0].match(/\d{4}$/) || [''])[0] : '';
  const grp = (t, list) => list.length ? `<div class="bs-sec">${t}</div><div class="bs-list">${list.map(n => `<button data-n="${esc(n)}" class="${n === cur ? 'on' : ''}">${badge(n, 'md')}
    <span>${esc(pickName(n, names))}</span>${n === cur ? '<b class="ok">&#10003;</b>' : ''}</button>`).join('')}</div>` : '';
  openSheet(`<h3>${done ? `Team ${side + 1}` : side ? 'Opponent' : 'Your team'}</h3>${grp(`${fmtLabel(fmt)} nations`, nat)}${grp(`Franchises ${yr}`, fr)}${grp('My teams', own)}`);
  $('bsheet-in').querySelectorAll('[data-n]').forEach(b => b.onclick = () => { closeSheet(); done ? done(b.dataset.n) : setHeroTeam(side, b.dataset.n); });
}
/* elements lent to a sheet (data-home = the id of the element they live in) go back before it changes */
function sheetRescue() { document.querySelectorAll('#bsheet-in [data-home]').forEach(n => $(n.dataset.home).appendChild(n)); }
let sheetOpener;
const sheetControls = () => [...$('bsheet').querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea,[tabindex="0"]')]
  .filter(b => b.getClientRects().length && b.tabIndex >= 0);
function openSheet(html) {
  if (!sheetOpen()) sheetOpener = document.activeElement;
  $('bsheet').inert = false;
  for (const el of document.querySelectorAll('body > header, body > main, #tabbar')) el.inert = true;
  if (typeof coachHide === 'function') coachHide(false);
  sheetRescue();
  $('bsheet-in').innerHTML = html; $('bsheet').scrollTop = 0; $('bsheet').classList.remove('about');
  $('bsheet').classList.add('on'); $('sheet-dim').classList.add('on');
  backGuard();
  queueMicrotask(() => {
    if (!sheetOpen()) return;
    $('bsheet').setAttribute('aria-label', $('bsheet-in').querySelector('h2,h3')?.textContent || 'Match options');
    (sheetControls()[0] || $('bsheet')).focus({preventScroll: true});
  });
}
function closeSheet() {
  if (!$('bsheet') || !sheetOpen()) return;
  for (const el of document.querySelectorAll('body > header, body > main, #tabbar')) el.inert = false;
  $('bsheet').inert = true;
  const opener = sheetOpener;
  sheetOpener = null;
  queueMicrotask(() => {
    if (sheetOpen()) return;
    const target = opener?.isConnected && opener !== document.body && opener.offsetWidth && !opener.disabled ? opener : $('cap-main');
    if (target === $('cap-main') && (target.disabled || CAP.qid === 'sent')) CAP.focusDecision = true;
    else target.focus({preventScroll: true});
  });
  $('bsheet').classList.remove('on'); $('sheet-dim').classList.remove('on');
  sheetRescue();
  if (typeof CAP !== 'undefined') CAP.sheetKind = null;
}
/* era & grounds for a quick match, from the teams: two franchises play in their league's conditions, else
   international; the year is the teams' own (clamped to the data) */
function quickConds(tt, fmt) {
  const comps = META.formats[fmt].competitions;
  const comp = fmt === 't20' && tt.every(isFranchise) && comps.some(c => c.id === 'ipl') ? 'ipl' : {odi: 'odi_full', test: 'test_full'}[fmt] || 't20i_full';
  const c = comps.find(x => x.id === comp) || comps[0];
  const ys = tt.map(n => +((n.match(/(19|20)\d{2}$/) || [])[0] || 0)).filter(Boolean);
  const y = ys.length ? Math.max(...ys) : +$('c-year').value || c.last;
  return {comp: c.id, year: Math.max(c.first, Math.min(c.last, y))};
}
function quickPayload(cap) {
  const tt = heroTeams(), fmt = $('c-fmt').value, cond = quickConds(tt, fmt);
  const p = {mode: 'series', fmt, comp: cond.comp, year: cond.year, venues: [], seed: '', rain: $('c-rain').checked,
    team1: tt[0], team2: tt[1], matches: 1};
  if (cap) Object.assign(p, {captain_i: 0, opponents: $('g-opp').value || 'expert',
    venues: $('pre-stadium').value ? [$('pre-stadium').value] : [], surface: $('pre-surface').value,
    // the result pause too: the last balls are shown (and what was watched of them kept) before the results
    manual: ['toss', 'bowler', 'ball', 'result', ...(fmt === 'test' ? TEST_ONLY_KINDS : []), ...(PRE.xi ? ['xi'] : [])]});
  if (fmt === 'test') p.host = 'home';          // a quick Test: your side at home
  return p;
}
async function simulateQuick() {
  setMode('series', false); $('h-err').textContent = ''; LIVE_AWAY = false;
  try { await api('/api/run', quickPayload(false)); poll(); } catch (e) { $('h-err').textContent = e.message; }
}

/* pre-match card: the XI is suggested, the toss is one tap; the run starts on the call. The engine tosses the coin:
   it lands on your call when your side won the toss (then Bat / Bowl), else on the other face. */
const PRE = {on: false, call: null, xi: false, phase: '', t0: 0};
function openPre() {
  setMode('series', false);
  const tt = heroTeams(), fmt = $('c-fmt').value, cond = quickConds(tt, fmt);
  Object.assign(PRE, {on: false, call: null, xi: false, phase: ''});
  const stadium = $('pre-stadium'), picks = META.formats[fmt].stadiums;
  stadium.replaceChildren(new Option(fmt === 'test' ? 'Automatic · home ground' : 'Neutral · Meridian Park', ''));
  // Include individual ground layouts even when another ground in that
  // country is the usual host for this format.
  const extras=new Map();
  for(const f of [fmt,'t20','odi','test']){
    for(const {country,name} of META.formats[f].venues){
      const key=name.split(',')[0];
      if(B3GROUNDS.layout(key) && key!==picks[country]?.split(',')[0] && !extras.has(key))
        extras.set(key,{country,name});
    }
  }
  const addStadium=(country,name)=>{
    const b=B3VENUE.profile({country,venue:name}).boundary;
    const square=b.left===b.right ? b.left : b.left+'/'+b.right;
    const distances=b===BP.standard ? '' : ' · '+square+' m square, '+b.straight+' m straight';
    stadium.add(new Option(country+' · '+name+distances,name));
  };
  for (const country of Object.keys(picks).sort()){
    addStadium(country,picks[country]);
    for(const row of extras.values())if(row.country===country)
      addStadium(country,row.name);
  }
  const home = tt[0].replace(/ (?:Test|ODI|T20) \d{4}$/, '');
  if (fmt !== 'test' && picks[home]) stadium.value = picks[home];
  surfaceChoices($('pre-surface'));
  $('pre-surface').value = '';
  setDisplayTeams(tt);
  $('pre-teams').innerHTML = `${badge(tt[0], 'lg')}<span class="qh-v">v</span>${badge(tt[1], 'lg')}`;
  $('pre-line').innerHTML = `<b>${esc(dn(tt[0]))} (you)</b> v <b>${esc(dn(tt[1]))}</b> · ${fmtLabel(fmt)}${fmt === 'test' ? ', five days' : ''} · ${esc(compName(fmt, cond.comp))} ${cond.year}`;
  const kb = document.querySelector('#pre-len [data-l="key"]'), ab = document.querySelector('#pre-len [data-l="all"]');
  kb.title = fmt === 'test' ? 'You stop at the start of an innings and of a session, after a wicket, for the new ball and in the last hour'
    : 'You play the first over, the over after a wicket and the last 3 overs';
  ab.textContent = fmt === 'test' ? 'Every over' : 'Every ball';
  preXI(false); $('pre-xi').style.display = ''; $('pre-xi').disabled = false;
  $('pre-coin').className = 'coin'; $('pre-coin').textContent = 'H';
  $('pre-err').textContent = '';
  document.querySelectorAll('#pre-len button').forEach(b => b.onclick = () => setLen(b.dataset.l));
  setLen(capLen());
  preButtons();
  showView('v-pre');
}
function preXI(pick) {
  PRE.xi = pick;
  $('pre-xi-t').innerHTML = pick ? 'Your XI: you pick it after the toss' : 'Your XI: suggested <b class="ok">&#10003;</b>';
  $('pre-xi').textContent = pick ? 'Use the suggested XI' : 'Change XI';
  $('pre-xi').onclick = () => preXI(!PRE.xi);
}
function preButtons() {
  $('pre-stadium').disabled = $('pre-surface').disabled = false;
  $('pre-q').textContent = 'Call the toss';
  $('pre-b').innerHTML = ['Heads', 'Tails'].map(c => `<button class="btn go" data-call="${c}">${c}</button>`).join('');
  $('pre-b').querySelectorAll('button').forEach(b => b.onclick = () => preCall(b.dataset.call));
}
async function preCall(call) {
  if ($('c-fmt').value !== 'test' && (b3Pref() || b3BowlPref())) BAT3D.prepare();
  LIVE_AWAY = false;
  Object.assign(PRE, {call, phase: 'wait', t0: Date.now()});
  $('pre-b').innerHTML = ''; $('pre-q').textContent = ''; $('pre-err').textContent = '';
  $('pre-xi').disabled = true;
  $('pre-stadium').disabled = $('pre-surface').disabled = true;
  $('pre-coin').className = 'coin spin';
  try { await api('/api/run', quickPayload(true)); PRE.on = document.body.dataset.view === 'v-pre'; poll(); }
  catch (e) { PRE.phase = ''; $('pre-coin').className = 'coin'; $('pre-err').textContent = e.message; $('pre-xi').disabled = false; preButtons(); }
}
/* called by poll() while the pre-match card is up */
function preRender(st) {
  const q = st.captain.pending;
  if (!q || PRE.phase !== 'wait' || Date.now() - PRE.t0 < 900) return;
  const won = q.kind === 'toss', other = PRE.call === 'Heads' ? 'Tails' : 'Heads', face = won ? PRE.call : other;
  const tt = heroTeams();
  $('pre-coin').className = 'coin land'; $('pre-coin').textContent = face[0];
  $('pre-xi').disabled = false; $('pre-xi').style.display = 'none';
  if (won) {
    PRE.phase = 'choose';
    $('pre-q').textContent = `${face}. You won the toss.`;
    $('pre-b').innerHTML = q.options.map(o => `<button class="btn ${o === q.default ? 'go' : 'sec'}" data-d="${o}">${o === 'bat' ? 'Bat first' : 'Bowl first'}${o === q.default ? ' <small class="pre-sug">Suggested</small>' : ''}</button>`).join('');
    $('pre-b').querySelectorAll('button').forEach(b => b.onclick = async () => {
      $('pre-b').innerHTML = '';
      try { await api('/api/decide', {id: q.id, choice: b.dataset.d, auto: {}}); } catch (e) { toast(e.message, true); }
      preDone();
    });
    return;
  }
  PRE.phase = 'lost';
  const s = q.state || {};
  const d = q.toss ? (/chose to bat/.test(q.toss) ? 'bat' : 'bowl') : s.innings === 1 ? (s.batting === q.team ? 'bowl' : 'bat') : 'bowl';
  $('pre-q').textContent = `${face}. ${dn(tt[1])} won the toss and chose to ${d}. You ${d === 'bat' ? 'bowl' : 'bat'}.`;
  setTimeout(preDone, 1700);
}
function preDone() { PRE.on = false; PRE.phase = ''; $('pre-xi').style.display = ''; clearTimeout(POLL_T); poll(); }

/* home: the one thing in progress (a live match or a career); past results are under Results */
async function drawHomeCont() {
  let row = '', wait = null;
  try {
    const st = await api('/api/status');
    wait = st.waiting;
    if (st.status === 'running' && !PRE.on) {
      const title = String(st.title || 'Match').split(' - ')[0], tt = title.split(' v ');
      setDisplayTeams(tt);
      row = `<button class="cont1 live" data-nav="live"><span class="dot"></span><span>Continue: <b>${esc(dnText(title, tt))}</b> · live</span><span class="go">&rsaquo;</span></button>`;
    }
  } catch (e) { /* offline */ }
  if (!row && wait) row = `<button class="cont1" data-resume="${esc(wait.kind)}"><span class="dot"></span><span>Continue: <b>${wait.kind === 'auction' ? 'Auction' : 'Draft'}</b> · ${esc(wait.label)} · ${wait.done ? 'squads ready' : esc(wait.team)}</span><span class="go">&rsaquo;</span></button>`;
  const c = (META.careers || [])[0];
  if (!row && c) row = `<button class="cont1" data-career="${esc(c.id)}"><span class="dot"></span><span>Continue: <b>${esc(c.name)}</b> · ${esc(c.league)} ${esc(c.season)} ${c.phase === 'auction' ? 'auction' : 'season'}</span><span class="go">&rsaquo;</span></button>`;
  $('home-cont').innerHTML = row;
  $('home-cont').querySelectorAll('[data-resume]').forEach(b => b.onclick = () => (b.dataset.resume === 'auction' ? resumeAuction() : resumeDraft()).catch(e => { toast(e.message, true); drawHomeCont(); }));
  $('home-cont').querySelectorAll('[data-career]').forEach(b => b.onclick = () => openCareer(b.dataset.career));
}
/* four doors instead of eleven tiles; each opens a chooser with 2-5 big cards */
const DOORS = [
  {t: 'Play a friend', s: 'on two phones, Tests too', ic: 'mp', modes: ['mp']},
  {t: 'Seasons & careers', ic: 'league', modes: ['league', 'domestic', 'firstclass', 'career']},
  {t: 'Auction & draft', ic: 'auction', modes: ['auction', 'draft']},
  {t: 'What-if sandbox', ic: 'classic', modes: ['series', 'tournament', 'wtc', 'classic', 'classic_t', 'builder']}];
const DOOR_LINE = {league: 'Any season of 11 leagues, real squads.', career: 'Be one player from the age of 16, or run a team year after year.',
  domestic: "India's domestic T20: captain a state.",
  firstclass: 'Four-day cricket: a county or a state.',
  auction: 'Bid for a squad, then play.', draft: 'Pick players in turns, then a league.',
  series: 'Two teams, T20, ODI or Test.', tournament: 'Your own World Cup or league, Tests too.',
  wtc: 'Series home and away, then a final.',
  classic: 'Great sides from any era, Tests too.', classic_t: 'Eras meet in one tournament.', builder: 'Make and save your own XI.'};
function drawDoors() {
  $('home-doors').innerHTML = DOORS.map((d, i) => !d.modes.some(hasMode) ? '' : `<button class="card door" data-door="${i}">${modeIcon(d.ic)}
    <b>${esc(d.t)}${d.s ? `<span> ${esc(d.s)}</span>` : ''}</b></button>`).join('');
  $('home-doors').querySelectorAll('.door').forEach(b => b.onclick = () => openDoor(+b.dataset.door));
}
function openDoor(i) {
  const d = DOORS[i], modes = d.modes.filter(hasMode);
  if (modes.length === 1) return setMode(modes[0]);
  $('door-title').textContent = d.t;
  $('door-list').innerHTML = modes.map(k => `<button class="card tile mode" data-mode="${k}">${modeIcon(k)}<div><b>${esc(MODES[k].t)}</b><span>${esc(DOOR_LINE[k])}</span></div></button>`).join('');
  $('door-list').querySelectorAll('.mode').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  showView('v-door');
}
function goHome() { closeSheet(); const on = $('v-home').classList.contains('on'); showView('v-home'); if (on) { drawHero(); drawHomeCont(); } }
/* leaving the live screen (top bar, tab bar) keeps the match waiting: the pill and Continue lead back to it */
let LIVE_AWAY = false;
function navTo(k) {
  if (k === 'results' && !META.has_results && !R) { toast('No results yet. Play something first.'); return; }      // he stays where he is
  LIVE_AWAY = k !== 'live';
  if (PRE.on) { PRE.on = false; PRE.phase = ''; }      // the toss was called and he went elsewhere: the live screen asks what is left
  if (k === 'home') goHome();
  else if (k === 'results') showResults(R_RUN || undefined);
  else if (k === 'saved') setMode('saved');
  else if (k === 'careers') setMode('career');
  else if (k === 'builder') setMode('builder');
  else if (k === 'live') {
    if (mpOn()) { mpPoll(); return; }
    api('/api/status').then(st => st.status === 'running' ? poll() : toast('Nothing is playing right now.')).catch(() => {});
  }
}

/* clickable card / chip pickers that drive a hidden <select> (keeps every existing onchange handler) */
function picker(sel, render, cls) {
  const box = document.createElement('div');
  box.className = 'picker ' + cls;
  sel.after(box); sel.classList.add('picked');
  const draw = () => {
    box.innerHTML = [...sel.options].filter(o => !o.disabled).map(o => `<button type="button" aria-pressed="${o.value === sel.value}" class="${o.value === sel.value ? 'on' : ''}" data-v="${esc(o.value)}">${render(o)}</button>`).join('');
    box.querySelectorAll('button').forEach(b => b.onclick = () => {
      sel.value = b.dataset.v === sel.value && sel.dataset.toggle !== undefined ? sel.options[0].value : b.dataset.v;
      sel.dispatchEvent(new Event('change')); draw();
    });
  };
  new MutationObserver(draw).observe(sel, {childList: true, subtree: true, attributes: true, attributeFilter: ['disabled']});
  sel.addEventListener('change', draw);
  draw();
  return draw;
}
const lgCard = o => { const L = LEAGUE_ID[o.value] || [o.text.slice(0, 4).toUpperCase(), '#334', '#fff', '#889', ''];
  return `<span class="badge" style="--c:${L[1]};--f:${L[2]};--a:${L[3]}">${esc(L[0])}</span><span class="t"><b>${esc(o.text)}</b><small>${esc(L[4])}</small></span>`; };
/* "Surrey (Division One)": the division on a line of its own */
const teamCard = o => o.value ? (([, n, more]) => `${badge(o.value)}<span class="t"><b>${esc(teamKey(n))}</b>${more ? `<small>${esc(more)}</small>` : ''}</span>`)(o.text.match(/^(.*?)(?: \((.*)\))?$/))
  : `<span class="badge" style="--c:#1a2842;--f:#8d9bb5;--a:#2a3a58">—</span><span class="t"><b>Just watch</b><small>the computer plays everything</small></span>`;
const FC_CARD = {'County Championship': ['COUNTY', '#1a2b6d', '#bfa15a', 'England and Wales'], 'Sheffield Shield': ['SHIELD', '#0b5a43', '#f6c400', 'Australia'], 'Plunket Shield': ['PLUNKET', '#111', '#c9d3e6', 'New Zealand']};
const fcCard = o => { const c = FC_CARD[o.text] || [o.text.slice(0, 4).toUpperCase(), '#334', '#889', ''];
  return `<span class="badge" style="--c:${c[1]};--f:#fff;--a:${c[2]}">${esc(c[0])}</span><span class="t"><b>${esc(o.text)}</b><small>${esc(c[3])}</small></span>`; };
function initPickers() {
  [['l-league', lgCard, 'cards'], ['k-league', lgCard, 'cards'], ['a-league', lgCard, 'cards'],
   ['l-season', o => esc(o.text), 'chips'], ['k-season', o => esc(o.text), 'chips'], ['a-season', o => esc(o.text), 'chips'],
   ['l-captain', teamCard, 'cards teams'], ['k-user', o => o.value ? `${badge(o.value)}<span class="t"><b>${esc(o.text)}</b></span>` : teamCard(o), 'cards teams'],
   ['dm-season', o => esc(o.text), 'chips'], ['dm-captain', teamCard, 'cards teams'],
   ['fc-cup', fcCard, 'cards few'], ['fc-season', o => esc(o.text), 'chips'], ['fc-captain', teamCard, 'cards teams'], ['d-user', o => o.value ? `${badge(o.text)}<span class="t"><b>${esc(o.text)}</b></span>` : teamCard(o), 'cards teams']]
    .forEach(([id, r, c]) => { if ($(id)) picker($(id), r, c); });
  $('l-captain').dataset.toggle = ''; $('dm-captain').dataset.toggle = ''; $('fc-captain').dataset.toggle = '';
  // the format: three chips (Test is left out in the modes that have no Tests). A chip pressed is the person's choice.
  picker($('c-fmt'), o => esc(o.text), 'chips');
  $('c-fmt').nextElementSibling.addEventListener('click', () => { COND.fmt = true; }, true);
}

/* the start bar repeats the form's own summary line (".total") */
function syncSum() {
  const t = document.querySelector('#v-setup .form.on .total'), v = t ? t.textContent : '';
  if ($('su-sum').textContent !== v) $('su-sum').textContent = v;
}

// Only squad selection needs cross-format estimates. A team edit can replace
// META.teams during this request, so never overwrite a newer list.
let estimating = null, estimated = null;
async function loadRosterEstimates() {
  const teams = META.teams;
  if (teams === estimated || teams === estimating) return;
  estimating = teams;
  try {
    const full = await api('/api/teams?estimates=1');
    if (META.teams !== teams) return;
    META.teams = estimated = full;
    showRoster('s-t1', 's-r1');
    showRoster('s-t2', 's-r2');
  } catch (err) {
    if (META.teams === teams) toast('Rating estimates unavailable. Reopen setup to retry.', true);
  } finally {
    if (estimating === teams) estimating = null;
  }
}
async function init() {
  META = await api('/api/meta?quick=1');
  setLeagueInfo(META.league_info);
  limitModes(); drawModeTiles(); drawDoors(); MD.initStage();
  $('sheet-dim').onclick = closeSheet;
  document.addEventListener('keydown', e => {
    if (!sheetOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
    if (e.key !== 'Tab') return;
    const controls = sheetControls(), i = controls.indexOf(document.activeElement);
    if (i < 0 || (e.shiftKey ? i === 0 : i === controls.length - 1)) {
      e.preventDefault();
      (controls[e.shiftKey ? controls.length - 1 : 0] || $('bsheet')).focus();
    }
  });
  document.querySelectorAll('.mode').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  document.addEventListener('click', e => {
    const n = e.target.closest('[data-nav]'); if (n) { e.preventDefault(); navTo(n.dataset.nav); }
  });
  const sumObs = new MutationObserver(syncSum);
  document.querySelectorAll('#v-setup .total').forEach(t => sumObs.observe(t, {subtree: true, childList: true, characterData: true}));
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => openTab(t.dataset.pane));
  $('c-fmt').onchange = e => { if (e.isTrusted) COND.fmt = true; fmtChanged(); fillConditions(); refreshClassic(); fillTeams();
    if (e.isTrusted) followFormat(); autoConds(); capOptions(); };
  $('c-comp').onchange = e => { if (e.isTrusted) COND.user = true; checkYear(); condLine(); };
  $('c-year').oninput = e => { if (e.isTrusted) COND.user = true; checkYear(); condLine(); };
  $('c-vsearch').oninput = filterVenues;
  $('c-vclear').onclick = () => { [...$('c-venues').options].forEach(o => o.selected = false); $('c-vsearch').value = ''; drawVenues(); };
  fillSelect($('t-ko'), META.knockouts.map(k => ({v: k.id, t: k.label})));
  ['t-rounds', 't-groups', 't-ko'].forEach(id => $(id).onchange = updateTournamentTotal);
  $('t-search').oninput = filterTeams;
  document.querySelectorAll('select[data-opp]').forEach(s => fillSelect(s, OPPONENTS));
  fillConditions(); fillTeams(); initClassic(); initDraftForm(); initAuctionForm(); initCareerForm(); initLeague(); initDomestic(); initFirstClass(); initBuilder(); initCreator(); initMaker(); initPlayerCareer(); initMatchNav();
  document.querySelectorAll('input[data-chips]').forEach(numChips);
  $('w-n').addEventListener('change', updateWtcTotal); $('w-home').addEventListener('change', updateWtcTotal); $('w-length').addEventListener('change', updateWtcTotal);
  presetChips($('t-preset'), 't'); presetChips($('ct-preset'), 'ct');
  const teamsChanged = () => { capOptions(); autoConds(); };      // the captain chips list the teams chosen
  ['s-t1', 's-t2'].forEach(id => $(id).addEventListener('change', teamsChanged));
  $('t-list').addEventListener('change', teamsChanged);
  ['cs-r1', 'cs-r2', 'ct-rows'].forEach(id => $(id).addEventListener('change', () => setTimeout(teamsChanged, 400)));
  $('ct-add').addEventListener('click', () => setTimeout(teamsChanged, 400));
  ['d-ya', 'd-yb', 'a-ya', 'a-yb'].forEach(id => $(id).addEventListener('change', autoConds));
  mpSetupInit();
  $('go-btn').onclick = start;
  $('g-captain').onfocus = capOptions; $('g-captain').onmousedown = capOptions;
  $('g-captain').onchange = capBoxes; ['c-comp', 'c-year'].forEach(id => $(id).addEventListener('change', capBoxes));
  $('r-save').onclick = saveRun;
  $('r-career').onclick = () => openCareer(R.career.id);
  initPickers();
  picker($('g-captain'), o => o.value === '' ? 'Just watch' : esc(pickName(o.text.replace(/ \(your drafted team\)$/, ''), capSides())), 'chips wrap');
  document.querySelector('.view.on').classList.remove('on'); showView('v-home');
  if (await mpInit()) return;          // two players: a room this browser is in, or a ?join= link
  if (META.job && META.job.status === 'running') poll();
}
