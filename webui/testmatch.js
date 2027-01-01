'use strict';
/* Test matches in the match centre: both innings of a side in the score, the day-by-day strip, the lead over the
   match in place of the run worm, a Manhattan and the partnerships for each innings. The set-up form's Test
   switches (1 / 2 / 3 / 5 Tests, where the series is played) are here too. */

const isTest = c => !!c && c.format === 'test';
const FMT_LABEL = {t20: 'T20', odi: 'ODI', test: 'Test'};
const fmtLabel = f => FMT_LABEL[f] || String(f || '').toUpperCase();

/* "220 & 310/5d": a side's innings in order, declared and follow-on marked */
const innScore = i => (i.wickets >= 10 || i.ended === 'all out' ? String(i.runs) : `${i.runs}/${i.wickets}`) + (i.declared ? 'd' : '');
function testScore(c, t) {
  return c.innings.filter(i => i.team === t).map(i => innScore(i) + (i.follow_on ? ' <small>f/o</small>' : '')).join(' <i>&amp;</i> ');
}
/* "IND 1st" for the innings tabs */
function innTag(c, i) {
  const nth = c.innings.filter(x => x.team === i.team).indexOf(i);
  return `${esc(tcol(i.team).short)} ${nth ? '2nd' : '1st'}${i.follow_on ? ' (f/o)' : ''}`;
}
function testHeroLine(c) {
  const d = c.days || [], lost = d.reduce((a, x) => a + (x.lost || 0), 0);
  return `<span>${d.length === c.scheduled_days ? 'Went to' : 'Over on'} <b>day ${d.length}</b></span>` +
    (lost ? `<span>&#9730; <b>${lost}</b> overs lost</span>` : '') +
    (c.conditions && c.conditions.home ? `<span>Home side <b>${esc(dn(c.conditions.home))}</b></span>` : '');
}

/* the day-by-day strip: lunch, tea and stumps of every day, with how the batting side stands */
function dayStripHTML(strip, c) {
  if (!strip || !strip.length) return '';
  const days = [...new Set(strip.map(r => r.day))], lost = Object.fromEntries((c.days || []).map(d => [d.day, d.lost || 0]));
  const none = (c.days || []).filter(d => !d.overs).map(d => d.day);
  const row = r => `<div class="ds-row"><span class="ds-when">${esc(r.label.split(', ')[1])}</span>
    <span class="ds-sc">${badge(r.team, 'sm')}<b>${esc(r.score)}</b></span><span class="ds-pos">${esc(dnt(r.position))}</span></div>`;
  const all = [...new Set([...days, ...none])].sort((a, b) => a - b);
  return `<div class="card daystrip"><div class="kicker">Day by day</div>${all.map(d => `<div class="ds-day"><div class="ds-h">Day ${d}
      ${lost[d] ? `<span class="muted small">&#9730; ${lost[d]} overs lost</span>` : ''}</div>
    ${days.includes(d) ? strip.filter(r => r.day === d).map(row).join('') : '<div class="ds-row muted">No play</div>'}</div>`).join('')}</div>`;
}

/* the lead of the side that batted first, over by over through the match: innings shaded, day lines */
function leadChartHTML(c, small) {
  const inns = c.innings.filter(i => i.overs_log && i.overs_log.length);
  if (!inns.length) return '';
  const A = c.innings[0].team, B = c.teams.find(t => t !== A) || '';
  const col = t => TEAM_COL[Math.max(0, c.teams.indexOf(t))];
  const pts = [{x: 0, y: 0}], bands = [], dayLines = [];
  let x = 0, a = 0, b = 0, day = null;
  inns.forEach(inn => {
    const x0 = x; let prev = 0;
    inn.overs_log.forEach(o => {
      if (inn.team === A) a += o.total - prev; else b += o.total - prev;
      prev = o.total;
      if (day !== null && o.day !== day) dayLines.push({x, day: o.day});
      day = o.day; x++;
      pts.push({x, y: a - b, o, inn});
    });
    bands.push({x0, x1: x, inn});
  });
  const W = chartW(460, small ? '' : 'wide'), H = small ? 200 : 250, P = {l: 32, r: 10, t: 20, b: 24};
  const m = niceMax(Math.max(50, ...pts.map(p => Math.abs(p.y))), 3);
  const X = v => P.l + (W - P.l - P.r) * v / Math.max(1, x), Y = v => (P.t + H - P.b) / 2 - (H - P.t - P.b) / 2 * v / m.max;
  let g = '';
  bands.forEach((bd, k) => {
    g += `<rect x="${X(bd.x0).toFixed(1)}" y="${P.t}" width="${(X(bd.x1) - X(bd.x0)).toFixed(1)}" height="${H - P.t - P.b}" fill="${col(bd.inn.team)}" opacity="${k % 2 ? .05 : .11}"/>`;
    const room = (X(bd.x1) - X(bd.x0)) / 5.9, tag = innTag(c, bd.inn), sc = innScore(bd.inn);      // letters there is room for
    const says = [`${tag} ${sc}`, tag].find(t => t.length <= room);
    if (says) g += `<text x="${((X(bd.x0) + X(bd.x1)) / 2).toFixed(1)}" y="${P.t - 6}" text-anchor="middle" fill="${col(bd.inn.team)}">${says}</text>`;
  });
  for (let v = -m.max; v <= m.max + 1e-9; v += m.step) {
    g += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="${v ? 'grid' : 'target'}"/><text x="${P.l - 6}" y="${Y(v) + 4}" text-anchor="end">${Math.abs(v)}</text>`; }
  dayLines.forEach(d => { g += `<line x1="${X(d.x).toFixed(1)}" x2="${X(d.x).toFixed(1)}" y1="${P.t}" y2="${H - P.b}" class="dayline"/>`; });
  g += dayLabels(pts[1] ? pts[1].o.day : 1, dayLines, X, W, H - P.b + 14);
  g += `<polyline fill="none" stroke="var(--text)" stroke-width="2" stroke-linejoin="round" points="${pts.map(p => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ')}"/>`;
  pts.forEach(p => { if (p.o && p.o.wkts) g += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="2.2" fill="${col(p.inn.team)}" class="wkt"><title>${esc(p.inn.team)} ${p.o.total}/${p.o.wickets} (over ${p.o.over}, day ${p.o.day}): ${esc(p.y >= 0 ? A : B)} ${p.y ? 'lead by ' + Math.abs(p.y) : 'level'}</title></circle>`; });
  g += `<text x="${W - P.r - 4}" y="${P.t + 12}" text-anchor="end" fill="${col(A)}">${esc(tcol(A).short)} ahead</text>
    <text x="${W - P.r - 4}" y="${H - P.b - 6}" text-anchor="end" fill="${col(B)}">${esc(tcol(B).short)} ahead</text>`;
  return `<div class="card chart-card"><h4>Lead over the match</h4><svg viewBox="0 0 ${W} ${H}" class="chart">${g}</svg></div>`;
}

/* the chances over the match in three bands: the side that batted first wins, a draw, the other side wins
   (engine/test_wdl.py; a match saved before that table has no bands) */
/* "Day 2" where each day starts, left out where it would run over the one before or off the chart */
function dayLabels(first, lines, X, W, y) {
  let end = -1, g = '';
  [[X(0), first], ...lines.map(d => [X(d.x), d.day])].forEach(([x, day]) => {
    if (x < end || x + 32 > W) return;
    g += `<text x="${(x + 3).toFixed(1)}" y="${y}" class="ax">Day ${day}</text>`; end = x + 32;
  });
  return g;
}
function wdlChartHTML(c, small) {
  const inns = c.innings.filter(i => i.overs_log && i.overs_log.length);
  const A = (c.innings[0] || {}).team, B = c.teams.find(t => t !== A) || '';
  const col = t => TEAM_COL[Math.max(0, c.teams.indexOf(t))];
  const pts = [], dayLines = [], ends = [];
  let x = 0, day = null;
  inns.forEach(inn => {
    inn.overs_log.forEach(o => {
      if (day !== null && o.day !== day) dayLines.push({x, day: o.day});
      day = o.day; x++;
      if (o.wdl) pts.push({x, a: o.wdl[0], d: o.wdl[1], o, inn});
    });
    ends.push(x);
  });
  if (pts.length < 2) return '';
  pts.unshift({x: 0, a: pts[0].a, d: pts[0].d});
  const W = chartW(460, small ? '' : 'wide'), H = small ? 190 : 230, P = {l: 36, r: 10, t: 12, b: 24};
  const X = v => P.l + (W - P.l - P.r) * v / Math.max(1, x), Y = p => H - P.b - (H - P.t - P.b) * p;
  const line = f => pts.map(p => `${X(p.x).toFixed(1)},${Y(f(p)).toFixed(1)}`);
  const lo = line(p => Math.max(0, 1 - p.a - p.d)), hi = line(p => 1 - p.a);      // B's band below, A's above
  const x0 = X(0).toFixed(1), x1 = X(pts[pts.length - 1].x).toFixed(1);
  let g = `<polygon points="${x0},${Y(1)} ${hi.join(' ')} ${x1},${Y(1)}" fill="${col(A)}" opacity=".8"/>
    <polygon points="${hi.join(' ')} ${[...lo].reverse().join(' ')}" fill="var(--muted)" opacity=".28"/>
    <polygon points="${x0},${Y(0)} ${lo.join(' ')} ${x1},${Y(0)}" fill="${col(B)}" opacity=".8"/>`;
  [0, .5, 1].forEach(v => { g += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${P.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v * 100}%</text>`; });
  ends.slice(0, -1).forEach(e => { g += `<line x1="${X(e).toFixed(1)}" x2="${X(e).toFixed(1)}" y1="${P.t}" y2="${H - P.b}" class="grid"/>`; });
  dayLines.forEach(d => { g += `<line x1="${X(d.x).toFixed(1)}" x2="${X(d.x).toFixed(1)}" y1="${P.t}" y2="${H - P.b}" class="dayline"/>`; });
  g += dayLabels(pts[1].o.day, dayLines, X, W, H - P.b + 14);
  pts.forEach(p => { if (p.o && p.o.wkts) g += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(1 - p.a - p.d / 2).toFixed(1)}" r="2" fill="var(--text)" class="wkt"><title>${esc(p.inn.team)} ${p.o.total}/${p.o.wickets} (day ${p.o.day}): ${esc(A)} ${Math.round(100 * p.a)}%, draw ${Math.round(100 * p.d)}%, ${esc(B)} ${Math.round(100 * Math.max(0, 1 - p.a - p.d))}%</title></circle>`; });
  const key = `<div class="legend wdl-key"><span><i style="background:${col(A)}"></i>${esc(dn(A))} win</span><span><i style="background:var(--muted);opacity:.5"></i>Draw</span><span><i style="background:${col(B)}"></i>${esc(dn(B))} win</span></div>`;
  return `<div class="card chart-card"><h4>Win, draw or loss</h4>${key}<svg viewBox="0 0 ${W} ${H}" class="chart">${g}</svg></div>`;
}

/* charts for a Test: the lead, the chances, then a Manhattan and the partnerships of each innings */
function testChartsHTML(c) {
  const inns = c.innings.filter(i => i.overs_log && i.overs_log.length);
  if (!inns.length) return '';
  const W = chartW(560, 'grid'), H = 190, P = {l: 44, r: 12, t: 12, b: 34};
  const top = niceMax(Math.max(...inns.flatMap(i => i.overs_log.map(o => o.runs))) + 2, 4);
  const man = inns.map(inn => {
    const k = Math.max(0, c.teams.indexOf(inn.team)), n = inn.overs_log.length;
    const f = svgFrame(W, H, P, Math.max(10, n), top.max, top.step, 'Over', 'Runs in the over');
    const bw = Math.max(.8, (f.X(1) - f.X(0)) * .84);
    let body = f.g, day = null;
    inn.overs_log.forEach(o => {
      const x0 = f.X(o.over - 1), y = f.Y(o.runs);
      if (day !== null && o.day !== day) body += `<line x1="${x0.toFixed(1)}" x2="${x0.toFixed(1)}" y1="${P.t}" y2="${H - P.b}" class="dayline"/>`;
      day = o.day;
      body += `<rect x="${(x0 + bw * .08).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${(f.Y(0) - y).toFixed(1)}" fill="${TEAM_COL[k]}" opacity=".85"><title>Over ${o.over} (day ${o.day}): ${o.runs} run${o.runs === 1 ? '' : 's'}${o.wkts ? `, ${o.wkts} wkt` : ''} (${esc(o.bowler)})</title></rect>`;
      for (let w = 0; w < o.wkts; w++) body += `<circle cx="${(x0 + bw / 2).toFixed(1)}" cy="${(y - 5 - w * 7).toFixed(1)}" r="2.4" fill="${TEAM_COL[k]}" class="wkt"/>`;
    });
    return `<div class="chart-box"><h4>Manhattan · ${innTag(c, inn)} ${innScore(inn)}</h4><svg viewBox="0 0 ${W} ${H}" class="chart">${body}</svg></div>`;
  }).join('');
  const legendT = `<div class="legend">${c.teams.map((t, k) => `<span><i style="background:${TEAM_COL[k]}"></i>${esc(dn(t))}</span>`).join('')}<span><i class="wk"></i>wicket</span><span><i class="dl"></i>new day</span></div>`;
  return `<div class="charts">${legendT}<div class="chart-grid">${leadChartHTML(c, false).replace('card chart-card', 'chart-box wide')}${wdlChartHTML(c, false).replace('card chart-card', 'chart-box wide')}${man}
    ${inns.map(inn => partnershipChart(inn, Math.max(0, c.teams.indexOf(inn.team)), inns)).join('')}</div></div>`;
}

/* ── the set-up form: what changes when the format is Test ── */
const TEST_MODES = ['series', 'classic', 'mp', 'tournament', 'classic_t', 'draft', 'auction', 'wtc', 'firstclass'];
const MP_PLAY_OPTS = {lo: [[1, '1 match'], [3, 'Best of 3'], [5, 'Best of 5'], [7, 'Best of 7']],
  test: [[1, '1 Test'], [2, '2 Tests'], [3, '3 Tests'], [4, '4 Tests'], [5, '5 Tests']]};
function fmtChanged() {
  const test = $('c-fmt').value === 'test';
  document.body.classList.toggle('fmt-test', test);
  ['s-n', 'cs-n'].forEach(id => {
    const inp = $(id);
    inp.dataset.chips = test ? '1,2,3,4,5,6' : '1,2,3,4,5,7,10';
    if (!inp.dataset.chips.split(',').includes(String(+inp.value))) inp.value = test ? (+inp.value > 6 ? 6 : 3) : 3;
    inp.dispatchEvent(new Event('change'));
  });
  document.querySelectorAll('.match-word').forEach(e => e.textContent = test ? 'Tests' : 'Matches');
  document.querySelectorAll('.match-word-l').forEach(e => e.textContent = test ? 'Tests' : 'matches');
  // two players: a Test room plays a series of Tests, not a best-of
  const ser = $('mp-series'), keep = ser.value, list = MP_PLAY_OPTS[test ? 'test' : 'lo'];
  ser.innerHTML = list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  ser.value = list.some(([v]) => String(v) === keep) ? keep : test ? '1' : '3';
  ser.dispatchEvent(new Event('change'));
  updateTournamentTotal(); if ($('ct-rows').children.length) updateClassicTotal();
  $('c-fmt-note').style.display = test && $('c-fmt-note').textContent ? '' : 'none';
}
/* a league season, a domestic cup and a career are T20 competitions: there the format goes back to T20. The World
   Test Championship is Tests only. */
function testModeGuard() {
  const ok = TEST_MODES.includes(MODE), only = MODE === 'wtc';
  [...$('c-fmt').options].forEach(o => { o.disabled = o.value === 'test' ? !ok : only; });
  const note = MODE === 'draft' ? 'A Test draft: squads of 15 from the Test players of those years, then a league of Tests.'
    : MODE === 'auction' ? 'A Test auction needs "Players from a range of years" (a league season is T20).' : '';
  $('c-fmt-note').textContent = note;
  $('c-fmt-note').style.display = note && $('c-fmt').value === 'test' ? '' : 'none';
  if (!ok && $('c-fmt').value === 'test') { $('c-fmt').value = 't20'; $('c-fmt').dispatchEvent(new Event('change')); }
}
/* the format was changed by hand: a nation's preset follows it ("India T20 2024" -> "India Test 2025") */
function followFormat() {
  const want = ' ' + fmtLabel($('c-fmt').value) + ' ', names = META.teams.map(t => t.name);
  ['s-t1', 's-t2'].forEach((id, i) => {
    const n = $(id).value;
    if (!isNationPreset(n) || n.includes(want)) return;
    const alt = names.find(x => teamKey(x) === teamKey(n) && x.includes(want));
    if (alt) { $(id).value = alt; showRoster(id, 's-r' + (i + 1)); }
  });
}
