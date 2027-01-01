'use strict';
/* Batting, bowling and MVP tables of a run. */

const inningsLine = x => `<b>${x.runs}${x.no ? '*' : ''}</b> <span class="muted">(${x.balls}b)</span> v ${esc(x.opp)}`;
const bowlLine = x => `<b>${x.wkts}/${x.runs}</b> <span class="muted">(${esc(x.overs)} ov)</span> v ${esc(x.opp)}`;
function renderStatsTables() {
  const teams = [...new Set([...R.batting, ...R.bowling].map(r => r.team))].sort();
  ['bat', 'bowl'].forEach(k => { fillSelect($(k + '-team'), [{v: '', t: 'All teams'}, ...teams.map(t => ({v: t, t: dn(t)}))]); $(k + '-q').value = ''; });
  const bat = () => {
    const q = $('bat-q').value.toLowerCase(), t = $('bat-team').value;
    table($('bat-table'), [
      {k: 'name', label: 'Player'}, {k: 'team', label: 'Team', html: r => teamCell(r.team)}, {k: 'matches', label: 'M', num: true}, {k: 'inns', label: 'Inn', num: true},
      {k: 'not_outs', label: 'NO', num: true}, {k: 'runs', label: 'Runs', num: true}, {k: 'balls', label: 'Balls', num: true},
      {k: 'hs', label: 'HS', num: true, sv: r => parseInt(r.hs) + (r.hs.endsWith('*') ? 0.5 : 0), html: r => r.hs_match ? `<a class="mlink" data-match="${r.hs_match}" title="Open match ${r.hs_match}">${esc(r.hs)}</a>` : esc(r.hs)},
      {k: 'average', label: 'Avg', num: true, f: r => fmtNum(r.average, 2)}, {k: 'strike_rate', label: 'SR', num: true, f: r => fmtNum(r.strike_rate, 1)},
      {k: 'hundreds', label: '100', num: true, html: r => popCell(r.hundred_list, 'Hundreds', inningsLine)},
      {k: 'fifties', label: '50', num: true, html: r => popCell(r.fifty_list, 'Fifties', inningsLine)},
      {k: 'fours', label: '4s', num: true}, {k: 'sixes', label: '6s', num: true}, {k: 'ducks', label: '0s', num: true},
      {k: 'catches', label: 'Ct', num: true}, {k: 'stumpings', label: 'St', num: true}, {k: 'pom', label: 'PoM', num: true},
    ], R.batting.filter(r => (!q || r.name.toLowerCase().includes(q)) && (!t || r.team === t)), {sort: {k: 'runs', dir: -1}});
  };
  const bowl = () => {
    const q = $('bowl-q').value.toLowerCase(), t = $('bowl-team').value;
    table($('bowl-table'), [
      {k: 'name', label: 'Player'}, {k: 'team', label: 'Team', html: r => teamCell(r.team)}, {k: 'matches', label: 'M', num: true},
      {k: 'overs', label: 'Overs', num: true, sv: r => r.balls}, {k: 'maidens', label: 'Mdns', num: true},
      {k: 'runs', label: 'Runs', num: true}, {k: 'wickets', label: 'Wkts', num: true},
      {k: 'best', label: 'Best', num: true, sv: r => r.best ? +r.best.split('/')[0] * 1000 - +r.best.split('/')[1] : null,
        html: r => r.best_match ? `<a class="mlink" data-match="${r.best_match}" title="Open match ${r.best_match}">${esc(r.best)}</a>` : esc(r.best || '–')},
      {k: 'average', label: 'Avg', num: true, f: r => fmtNum(r.average, 2)}, {k: 'economy', label: 'Econ', num: true, f: r => fmtNum(r.economy, 2)},
      {k: 'strike_rate', label: 'SR', num: true, f: r => fmtNum(r.strike_rate, 1)}, {k: 'dots', label: 'Dots', num: true},
      ...(R.format === 'test' ? [{k: 'best_match_figures', label: 'Best match', num: true,
        sv: r => r.best_match_figures ? +r.best_match_figures.split('/')[0] * 1000 - +r.best_match_figures.split('/')[1] : null,
        html: r => r.best_match_no ? `<a class="mlink" data-match="${r.best_match_no}" title="Open match ${r.best_match_no}">${esc(r.best_match_figures)}</a>` : '–'}]
        : [{k: 'four_w', label: '4w', num: true}]), {k: 'five_w', label: '5w', num: true, html: r => popCell(r.five_list, 'Five-wicket hauls', bowlLine)},
      ...(R.format === 'test' ? [{k: 'ten_w', label: '10w', num: true}] : []),
    ], R.bowling.filter(r => (!q || r.name.toLowerCase().includes(q)) && (!t || r.team === t)), {sort: {k: 'wickets', dir: -1}});
  };
  $('bat-table')._sort = null; $('bowl-table')._sort = null;
  $('bat-q').oninput = bat; $('bat-team').onchange = bat; $('bowl-q').oninput = bowl; $('bowl-team').onchange = bowl;
  bat(); bowl();
}

/* two players of a series side by side. d: {batting, bowling, mvp} of a run, or of a competition in a player's career */
const cmpKey = r => r.id + '|' + r.team;
function cmpFind(d, key) {
  const of = rows => (rows || []).find(r => cmpKey(r) === key);
  const o = of(d.mvp.official), p = of(d.mvp.balanced);
  return o && p ? {o, p, bat: of(d.batting), bowl: of(d.bowling), name: o.name, team: o.team} : null;
}
/* what is set side by side: [label, value, how it is written, 1 more is better / -1 less is better, what it means] */
function cmpRows(d) {
  const kind = d.mvp.kind, tt = kind === 'test' || kind === 'test_points', at = (x, k) => x && x[k] !== undefined ? x[k] : null;
  const n0 = v => v.toFixed(0), n1 = v => v.toFixed(1), n2 = v => v.toFixed(2), signed = v => (v >= 0 ? '+' : '') + v.toFixed(2);
  const each = v => x => v(x) === null || !at(x.o, 'matches') ? null : v(x) / x.o.matches;
  const impact = x => at(x.o, 'impact'), points = x => at(x.p, 'balanced');
  const official = kind === 'test' ? [['Official score', x => at(x.o, 'score'), n0, 1, 'The points plus the impact in runs. It picks the player of the series.']] : [];
  const imp = kind === 'test_points' ? [] : [['Impact (wins added)', impact, signed, 1, 'Win probability added over every ball he batted or bowled: 1.00 is one whole match.' + (tt ? '' : ' It picks the player of the series.')],
    ['… a match', each(impact), signed, 1, 'The same, for each match he played.']];
  return [['Overall', [...official, ...imp,
    ['Points', points, n0, 1, 'Runs, wickets, catches and team wins, with bonuses for quick runs and tight bowling.'],
    ...(tt ? [] : [['… without wins he missed', x => at(x.o, 'wins') === null ? null : x.p.balanced - x.p.win_pts + 25 * x.o.wins, n0, 1, 'The points count every win of his side. Here only the wins he played in count.']]),
    ['Player of the match', x => at(x.o, 'pom') ?? at(x.bat, 'pom'), n0, 1, ''],
    ['Matches played', x => at(x.o, 'matches') ?? at(x.bat || x.bowl, 'matches'), n0, 0, ''],
    ['Won with him', x => at(x.o, 'wins'), n0, 0, '']]],
  ['Batting', [['Runs', x => at(x.bat, 'runs') ?? 0, n0, 1, ''], ['Average', x => at(x.bat, 'average'), n1, 1, 'Runs an innings out'], ['Strike rate', x => at(x.bat, 'strike_rate'), n1, 1, 'Runs from 100 balls'],
    ['Highest score', x => x.bat ? parseInt(x.bat.hs) + (x.bat.hs.endsWith('*') ? .5 : 0) : null, v => Math.floor(v) + (v % 1 ? '*' : ''), 1, ''],
    ['Hundreds', x => at(x.bat, 'hundreds'), n0, 1, ''], ['Fifties', x => at(x.bat, 'fifties'), n0, 1, '']]],
  ['Bowling and catching', [['Wickets', x => at(x.bowl, 'wickets') ?? 0, n0, 1, ''], ['Average', x => at(x.bowl, 'average'), n1, -1, 'Runs a wicket'], ['Economy', x => at(x.bowl, 'economy'), n2, -1, 'Runs an over'],
    ['Best', x => x.bowl && x.bowl.best ? +x.bowl.best.split('/')[0] * 1000 - +x.bowl.best.split('/')[1] : null, v => `${Math.ceil(v / 1000)}/${Math.ceil(v / 1000) * 1000 - v}`, 1, ''],
    ['Catches', x => at(x.o, 'catches'), n0, 1, 'With stumpings']]]];
}
function cmpTable(d, a, b) {
  const A = cmpFind(d, a), B = cmpFind(d, b);
  if (!A || !B) return '';
  const cell = (v, f, up) => `<td class="${up ? 'up' : ''}">${v === null ? '–' : up ? `<b>${f(v)}</b>` : f(v)}</td>`;
  const body = cmpRows(d).map(([head, rows]) => {
    const got = rows.map(([label, val, f, dir, tip]) => {
      const x = val(A), y = val(B), same = x === null || y === null || f(x) === f(y);
      return x === null && y === null ? '' : `<tr>${cell(x, f, dir && !same && (x - y) * dir > 0)}<th scope="row"${tip ? ` title="${esc(tip)}"` : ''}>${label}</th>${cell(y, f, dir && !same && (y - x) * dir > 0)}</tr>`;
    }).join('');
    return got && `<tr class="cmp-h"><th colspan="3" scope="colgroup">${head}</th></tr>${got}`;
  }).join('');
  const head = x => `<th scope="col">${avatar(x.name, x.team, 'sm')}<span>${esc(x.name)}</span><small>${esc(dn(x.team))}</small></th>`;
  return `<table class="cmp-t"><thead><tr>${head(A)}<th class="cmp-v">v</th>${head(B)}</tr></thead><tbody>${body}</tbody></table>${cmpWords(d, A, B)}`;
}
/* who is ahead, in words */
function cmpWords(d, A, B) {
  const kind = d.mvp.kind, k = kind === 'test' ? 'score' : 'impact', out = [], f = v => k === 'score' ? v.toFixed(0) : v.toFixed(2);
  const lead = (x, y, form, words) => { const [p, q, u, v] = x >= y ? [A, B, x, y] : [B, A, y, x]; return form(u) === form(v) ? `${words}: level at ${form(u)}.` : `${words}: <b>${esc(p.name)}</b>, ${form(u)} to ${form(v)}.`; };
  if (kind !== 'test_points') out.push(lead(A.o[k], B.o[k], f, 'Official, which picks the player of the series'));
  out.push(lead(A.p.balanced, B.p.balanced, v => v.toFixed(0), 'Points'));
  if (!kind) for (const x of [A, B]) {
    const missed = x.o.wins === undefined ? 0 : Math.round(x.p.win_pts / 25) - x.o.wins;
    if (missed > 0) out.push(`${esc(x.name)}'s points include ${25 * missed} for ${missed === 1 ? 'a win' : missed + ' wins'} he did not play in.`);
  }
  return `<p class="cmp-w small">${out.join(' ')}</p>`;
}
/* the comparison with its two lists of names: the player of the series against `me`, or against the next best */
function drawCompare(el, d, me) {
  const rows = d.mvp.official || [];
  if (rows.length < 2) { el.innerHTML = ''; return; }
  const first = cmpKey(rows[0]), his = me && rows.find(r => r.id === me), other = his && cmpKey(his) !== first ? cmpKey(his) : cmpKey(rows[1]);
  const opts = rows.map(r => ({v: cmpKey(r), t: `${r.rank}. ${r.name}, ${tcol(r.team).short}`}));
  el.innerHTML = `<h3>Compare two players</h3><div class="cmp-pick"><select aria-label="First player"></select><select aria-label="Second player"></select></div><div class="cmp-out"></div>`;
  const [a, b] = el.querySelectorAll('select'), draw = () => { el.querySelector('.cmp-out').innerHTML = a.value === b.value ? '<p class="muted">Choose two different players.</p>' : cmpTable(d, a.value, b.value); };
  fillSelect(a, opts); fillSelect(b, opts); a.value = first; b.value = other;
  a.onchange = b.onchange = draw; draw();
}

/* MVP race */
let MVP_KIND = 'official';
function renderMVP() {
  const tp = R.mvp.kind === 'test_points';          // a Test series saved before the win / draw / loss table: points only
  const tt = tp || R.mvp.kind === 'test';           // Tests: no strike-rate or economy bonus
  const pts = '<b>Runs</b> (worth more in a low-scoring match) <b>+ a wicket at the era\'s runs per wicket + 5 per catch or stumping + 25 for a win</b>, added up over the series.';
  const el = $('p-mvp'), alt = tp || MVP_KIND === 'balanced';
  const rows = (alt ? R.mvp.balanced : R.mvp.official) || [];
  const val = r => tp || alt ? r.balanced.toFixed(0) : tt ? r.score.toFixed(0) : (r.impact >= 0 ? '+' : '') + r.impact.toFixed(2);
  const did = r => [r.runs ? `${r.runs} runs` : '', r.wickets ? `${r.wickets} wkt${r.wickets === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  const podium = rows.length < 3 ? '' : `<ol class="podium">${rows.slice(0, 3).map((r, i) => `<li class="p${i + 1}" style="${tStyle(r.team)}">
    ${avatar(r.name, r.team, i ? '' : 'xl')}<b>${esc(r.name)}</b><span class="muted">${esc(did(r))}</span><div class="step"><i>${i + 1}</i><strong>${val(r)}</strong><small>${tp || alt ? 'points' : tt ? 'score' : 'wins added'}</small></div></li>`).join('')}</ol>`;
  const formula = tp ? pts + ' It picks the player of each match and of the series.' : tt && alt ? pts + ' An alternative view; the player of the series is picked by the official measure.'
    : tt ? 'The score that picks the player of each match, added up over the series: <b>the points plus impact</b>. Impact is the chance of winning plus half the chance of a draw that a player added, over every ball he batted or bowled (1.00 = one whole Test won; saving a draw counts half), turned into runs. It picks the player of the series.' : alt
    ? '<b>1 point per run + 25 per wicket + 5 per catch or stumping + 25 per team win</b>, plus a strike-rate bonus (half the runs scored above the tournament\'s average rate) and an economy bonus (half the runs saved below it). An alternative view; the player of the series is picked by the official measure.'
    : 'The engine\'s own measure: <b>win probability added</b>, summed over every ball a player batted or bowled (1.00 = one whole match won). It also picks the player of each match and of the series.';
  const legend = alt ? 'Bar: <span style="color:var(--blue)">■ runs</span> <span style="color:var(--green)">■ wickets</span> <span style="color:#c678dd">■ catches</span> <span style="color:var(--amber)">■ team wins</span>.' : '';
  el.innerHTML = `<div class="seg" id="mvp-kind"${tp ? ' hidden' : ''}>
      <button data-k="official" class="${alt ? '' : 'on'}">Official</button>
      <button data-k="balanced" class="${alt ? 'on' : ''}">Balanced</button></div> <span class="muted small">Points</span>
    <button type="button" class="info simple-only" id="mvp-info" title="What the points mean" aria-expanded="false">i</button>
    <div class="mvp-why muted small simple-only" id="mvp-why" hidden>${tp ? '<div>Points for runs, wickets, catches and wins.</div>' : `<div><b>Official:</b> how much each player swung the result.</div>
      <div><b>Balanced:</b> points for runs, wickets, catches and team wins.</div>`}</div>
    <p class="muted small full-only" style="margin:10px 0 12px">${formula} ${legend}</p>
    ${podium}
    <div class="card pad cmp" id="mvp-cmp"></div>
    <div class="filters"><input type="text" id="mvp-q" placeholder="Search player…"><select id="mvp-team"></select></div>
    <div class="tbl" id="mvp-table"></div>`;
  el.querySelectorAll('#mvp-kind button').forEach(b => b.onclick = () => { MVP_KIND = b.dataset.k; renderMVP(); });
  $('mvp-info').onclick = () => { const w = $('mvp-why'); w.hidden = !w.hidden; $('mvp-info').setAttribute('aria-expanded', String(!w.hidden)); };
  drawCompare($('mvp-cmp'), R);
  fillSelect($('mvp-team'), [{v: '', t: 'All teams'}, ...[...new Set(rows.map(r => r.team))].sort().map(t => ({v: t, t}))]);
  const max = Math.max(1, ...rows.map(r => r.bat_pts + r.bowl_pts + r.field_pts + r.win_pts));
  const draw = () => {
    const q = $('mvp-q').value.toLowerCase(), t = $('mvp-team').value;
    table($('mvp-table'), [
      {k: 'rank', label: '#', num: true}, {k: 'name', label: 'Player'}, {k: 'team', label: 'Team', html: r => teamCell(r.team)},
      {k: 'runs', label: 'Runs', num: true}, {k: 'wickets', label: 'Wkts', num: true}, {k: 'catches', label: 'Ct/St', num: true},
      ...(alt ? [
        ...(tt ? [] : [{k: 'sr_bonus', label: 'SR bonus', num: true, f: r => r.sr_bonus.toFixed(0)}, {k: 'econ_bonus', label: 'Econ bonus', num: true, f: r => r.econ_bonus.toFixed(0)}]),
        {k: 'balanced', label: 'Points', num: true, html: r => `<b>${r.balanced.toFixed(0)}</b>`},
        {k: 'bar', label: 'Made up of', nosort: true, html: r => `<div class="mvpbar" title="Runs ${r.bat_pts} · Wickets ${r.bowl_pts} · Catches ${r.field_pts} · Team wins ${r.win_pts}">
          <i class="b1" style="width:${100 * r.bat_pts / max}%"></i><i class="b2" style="width:${100 * r.bowl_pts / max}%"></i><i class="b4" style="width:${100 * r.field_pts / max}%"></i><i class="b3" style="width:${100 * r.win_pts / max}%"></i></div>`},
      ] : [
        {k: 'impact', label: 'Impact (wins added)', num: true, html: r => (r.impact >= 0 ? '+' : '') + (tt ? r.impact.toFixed(2) : `<b>${r.impact.toFixed(2)}</b>`)},
        ...(tt ? [{k: 'balanced', label: 'Points', num: true, f: r => r.balanced.toFixed(0)},
                  {k: 'score', label: 'Score', num: true, html: r => `<b>${r.score.toFixed(0)}</b>`}] : []),
      ]),
    ], rows.filter(r => (!q || r.name.toLowerCase().includes(q)) && (!t || r.team === t)),
    {sort: {k: alt ? 'balanced' : tt ? 'score' : 'impact', dir: -1}, limit: 300, rowClass: r => r.rank === 1 ? 'gold' : ''});
  };
  $('mvp-table')._sort = null; $('mvp-q').oninput = draw; $('mvp-team').onchange = draw; draw();
}
