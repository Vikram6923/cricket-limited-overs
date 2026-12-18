'use strict';
/* Wagon wheel and pitch map for the match centre's Charts tab (matchcentre.js, testmatch.js).

   The engine records each delivery as facts only (engine/scorebook.py, innings "deliveries": [batter, bowler, bat
   runs, extra, how out]). Where each ball pitched and where each shot went are drawn here, the same way the
   highlights draw them (highlight.js): from ball tracking (hawkeye.js: the Hawk-Eye tables of where shots for so
   many runs went, off which length, and the length behind each outcome), seeded by the ball, so a chart always
   shows the same picture for the same match. Presentation only: realistic, not decided by the engine.
   A ball the person watched carries what was shown (a sixth item: engine/scorebook.py, take_seen): the shot
   played in the 3D view, or what the highlights drew. Those are used as they are.

   Also a beehive (where each ball passed the stumps, how high) and the pace of each bowler's balls.
   Angles: degrees from straight back past the bowler, positive to the batter's off side. Lengths: metres in front
   of the batter's stumps. Lines: metres off middle stump at the stumps, off side positive for that batter. */

const SC = (() => {
  function rng(seed) {                       // mulberry32, as highlight.js
    let a = 0;
    for (const ch of seed) a = Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0; let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const esc_ = s => (typeof esc === 'function' ? esc(s) : String(s));
  const fmtOf = c => (/test/i.test(c.format || '') ? 'test' : /odi|50/i.test(c.format || '') ? 'odi' : 't20');
  function phaseOf(fmt, over, maxOv) {
    if (fmt === 'test') return 'middle';
    const pp = fmt === 'odi' ? 10 : 6, death = fmt === 'odi' ? 10 : 4;
    return over <= pp ? 'powerplay' : over > (maxOv || (fmt === 'odi' ? 50 : 20)) - death ? 'death' : 'middle';
  }
  const OUTCOME = {bowled: 'bowled', hit_wicket: 'bowled', lbw: 'lbw', caught_keeper: 'caught', caught_bowler: 'caught',
    caught_fielder: 'caught', stumped: 'stumped', run_out: 'run'};
  const BAND = {yorker: [0, 2], full: [2, 5.5], good: [5.5, 8], short: [8, 13]};

  /* each delivery of an innings, with where it pitched and where the shot went */
  const cache = new WeakMap();
  function balls(c, inn) {
    if (cache.has(inn)) return cache.get(inn);
    const fmt = fmtOf(c), out = [], d = inn.deliveries || [];
    let legal = 0;
    d.forEach(([bi, wi, runs, extra, how, seen], n) => {
      const sn = seen && typeof seen === 'object' ? seen : {};
      const bat = inn.batting[bi] || {}, bowl = inn.bowling[wi] || {}, spin = bowl.type === 'spin';
      const over = Math.floor(legal / 6) + 1, phase = phaseOf(fmt, over, inn.max_overs);
      if (extra !== 'w' && extra !== 'nb') legal++;
      const r = rng(`${c.teams.join('|')}|${inn.number}|${n}|${bat.id}|${runs}`);
      const kind = bowl.kind || bowl.type;
      // the length: the band behind this outcome, then metres in it from the length table for this bowler
      const word = BAND[sn.word] ? sn.word : (HK.ok && HK.lenFor(fmt, spin, OUTCOME[how] || (extra === 'w' ? 0 : runs), r)) || 'good';
      let len = typeof sn.len === 'number' ? sn.len : null;
      for (let k = 0; k < 10 && HK.ok && len === null; k++) {
        const y = HK.length(fmt, kind, phase, over, r);
        if (y !== null && HK.word(y, spin) === word) { len = y; break; }
      }
      if (len === null) { const b = BAND[word]; len = b[0] + (b[1] - b[0]) * r(); }
      let line = typeof sn.line === 'number' ? sn.line : extra === 'w' ? (HK.ok && HK.wideLine(fmt, kind, r)) : (HK.ok && HK.line(fmt, kind, word, r));
      if (line === null || line === false || line === undefined) line = (r() - 0.6) * 0.5;
      // the shot: runs off the bat go where tracking says shots for so many runs off that length go
      let ang = null, reach = null;
      if (runs > 0 && !how && typeof sn.ang === 'number') {
        ang = sn.ang;
        reach = runs >= 4 ? 1 : typeof sn.reach === 'number' ? sn.reach : 0.5;
      } else if (runs > 0 && !how) {
        ang = HK.ok ? HK.shotAngle(fmt, runs, word, r) : null;
        if (ang === null) ang = -150 + 300 * r();
        reach = runs >= 4 ? 1 : (HK.ok && HK.reach(fmt, runs, r)) || {1: 0.42, 2: 0.74, 3: 0.9}[runs] || 0.5;
      }
      // the speed out of the hand: the bowler's own average (drawn from his name, as the highlights do) and this
      // ball against it; the height at the stumps, from the length (higher the shorter, lower for a spinner)
      let spd = typeof sn.spd === 'number' ? sn.spd : null;
      if (spd === null) {
        const mean = HK.ok && HK.bowlerSpeed(fmt, kind, rng(`bowler|${bowl.name || kind}`)());
        spd = mean ? 3.6 * Math.max(spin ? 17 : 24, mean + (HK.speedDelta(fmt, kind, phase, over, r) || 0)) : spin ? 80 + 15 * r() : 126 + 22 * r();
      }
      let hgt = typeof sn.hgt === 'number' ? sn.hgt : null;
      if (hgt === null) hgt = Math.max(0.04, (spin ? 0.12 + 0.085 * len : 0.08 + 0.13 * len) + (r() - 0.5) * 0.24);
      // bowled and lbw: it was hitting the stumps (unless the 3D view said where it went)
      if ((how === 'bowled' || how === 'lbw') && typeof sn.line !== 'number') line = Math.max(-0.1, Math.min(0.1, line * 0.25));
      if ((how === 'bowled' || how === 'lbw') && typeof sn.hgt !== 'number') hgt = Math.min(hgt, 0.18 + 0.48 * r());
      out.push({n, bi, wi, runs, extra, how, hand: bat.hand || 'right', len, line, ang, reach, word, spd: Math.round(spd * 10) / 10, hgt, src: sn.src || null});
    });
    cache.set(inn, out);
    return out;
  }

  const colRuns = b => (b.how ? 'var(--wkt)' : b.runs >= 6 ? 'var(--six)' : b.runs === 4 ? 'var(--four)' : b.runs >= 2 ? 'var(--amber)' : b.runs === 1 ? 'var(--text)' : 'var(--dim)');

  /* wagon wheel: a line out from the batter for each scoring shot (the bowler's end at the top, a right-hander's off
     side to the right; a left-hander's is mirrored, as the TV shows it) */
  function wheelSVG(bs) {
    const W = 300, C = {x: 150, y: 150}, R = 138, BAT = {x: 150, y: 166};
    const rope = u => { const dx = BAT.x - C.x, dy = BAT.y - C.y, b = dx * u.x + dy * u.y, cc = dx * dx + dy * dy - R * R; return -b + Math.sqrt(b * b - cc); };
    let g = `<circle cx="${C.x}" cy="${C.y}" r="${R}" fill="rgba(46,232,138,.07)" stroke="rgba(46,232,138,.35)" stroke-width="1.4"/>
      <circle cx="${C.x}" cy="${C.y}" r="${R * 0.45}" fill="none" stroke="rgba(148,170,210,.16)" stroke-dasharray="3 4"/>
      <rect x="${C.x - 5}" y="${C.y - 18}" width="10" height="36" rx="1.5" fill="rgba(214,196,150,.35)"/>`;
    const order = [...bs].sort((a, b) => a.runs - b.runs);
    for (const b of order) {
      const h = b.hand === 'left' ? -1 : 1, a = b.ang * Math.PI / 180, u = {x: Math.sin(a) * h, y: -Math.cos(a)};
      const t = rope(u) * Math.min(b.runs === 6 ? 1.0 : b.reach, 1), x = BAT.x + u.x * t, y = BAT.y + u.y * t;
      g += `<line x1="${BAT.x}" y1="${BAT.y}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${colRuns(b)}" stroke-width="${b.runs >= 4 ? 1.6 : 1.1}" opacity="${b.runs >= 4 ? 0.95 : 0.7}" stroke-linecap="round"/>`;
    }
    g += `<text x="${W - 8}" y="${C.y + 4}" text-anchor="end" class="ax">off</text><text x="8" y="${C.y + 4}" class="ax">leg</text>`;
    return `<svg viewBox="0 0 ${W} ${W}" class="chart sc-wheel" role="img" aria-label="Wagon wheel">${g}</svg>`;
  }
  function wheelStats(bs) {
    const sc = bs.filter(b => b.runs > 0 && !b.how), sum = f => sc.filter(f).reduce((a, b) => a + b.runs, 0);
    const tot = sum(() => true), off = sum(b => b.ang > 0), cnt = r => sc.filter(b => (r === 2 ? b.runs === 2 || b.runs === 3 : b.runs === r)).length;
    const key = (col, lab, v) => `<span><i style="background:${col}"></i>${lab} <b>${v}</b></span>`;
    return `<div class="legend sc-legend">${key('var(--text)', '1s', cnt(1))}${key('var(--amber)', '2s/3s', cnt(2))}${key('var(--four)', '4s', cnt(4))}${key('var(--six)', '6s', cnt(6))}
      ${tot ? `<span>off side <b>${Math.round(100 * off / tot)}%</b> · leg side <b>${Math.round(100 * (tot - off) / tot)}%</b> of ${tot} runs</span>` : ''}</div>`;
  }

  /* pitch map: where each ball pitched, from the bowler's end (the batter at the bottom; off side on the left
     for a right-hander, left-handers mirrored so the off side is always on the left) */
  function pitchSVG(bs) {
    const W = 240, H = 330, top = 8, bot = 300, L = 13, px = m => W / 2 - m * 52, py = len => bot - (bot - top) * Math.min(len, L - 0.25) / L;
    let g = `<rect x="${px(1.52)}" y="${top}" width="${(px(-1.52) - px(1.52)).toFixed(1)}" height="${bot - top}" fill="rgba(214,196,150,.16)" stroke="rgba(214,196,150,.3)"/>`;
    for (const [w, b] of Object.entries(BAND)) {
      g += `<line x1="${px(1.52)}" x2="${px(-1.52)}" y1="${py(b[1])}" y2="${py(b[1])}" class="grid"/>`;
      g += `<text x="${W - 4}" y="${((py(b[0]) + py(b[1])) / 2 + 4).toFixed(1)}" text-anchor="end" class="ax">${w}</text>`;
    }
    g += `<line x1="${px(1.32)}" x2="${px(-1.32)}" y1="${py(1.22)}" y2="${py(1.22)}" stroke="rgba(255,255,255,.35)"/>`;   // popping crease
    for (const dx of [-0.11, 0, 0.11]) g += `<line x1="${px(dx)}" x2="${px(dx)}" y1="${bot}" y2="${bot + 16}" stroke="#e9dfc0" stroke-width="2"/>`;
    const order = [...bs].sort((a, b) => (a.how ? 1 : 0) - (b.how ? 1 : 0) || a.runs - b.runs);
    for (const b of order) {
      const m = Math.max(-1.45, Math.min(1.45, b.hand === 'left' ? -b.line : b.line));
      const col = b.extra === 'w' || b.extra === 'nb' ? 'var(--extra)' : colRuns(b);
      g += `<circle cx="${px(m).toFixed(1)}" cy="${py(b.len).toFixed(1)}" r="${b.how ? 4.2 : 3.2}" fill="${col}" opacity="${b.how ? 1 : 0.8}" stroke="var(--bg)" stroke-width=".8"/>`;
    }
    g += `<text x="${px(1.52) - 4}" y="${bot + 12}" text-anchor="end" class="ax">off</text><text x="${px(-1.52) + 4}" y="${bot + 12}" class="ax">leg</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" class="chart sc-pitch" role="img" aria-label="Pitch map">${g}</svg>`;
  }
  function pitchStats(bs) {
    const leg = bs.filter(b => b.extra !== 'w'), n = leg.length || 1, share = w => Math.round(100 * leg.filter(b => b.word === w).length / n);
    const key = (col, lab) => `<span><i style="background:${col}"></i>${lab}</span>`;
    return `<div class="legend sc-legend">${key('var(--dim)', 'dot')}${key('var(--text)', '1')}${key('var(--amber)', '2-3')}${key('var(--four)', '4')}${key('var(--six)', '6')}${key('var(--wkt)', 'wicket')}${key('var(--extra)', 'wide / no ball')}
      <span>${['yorker', 'full', 'good', 'short'].map(w => `${w} <b>${share(w)}%</b>`).join(' · ')}</span></div>`;
  }

  /* beehive: where each ball passed the batter's stumps, from the bowler's end (off side on the left, left-handers
     mirrored as in the pitch map), how high; the stumps drawn to scale */
  function hiveSVG(bs) {
    const W = 260, H = 230, base = 205, sx = 88, sy = 92, X = m => W / 2 - m * sx, Y = h => base - h * sy;
    let g = `<line x1="8" x2="${W - 8}" y1="${base}" y2="${base}" stroke="rgba(214,196,150,.45)"/>`;
    for (const h of [0.5, 1, 1.5, 2]) g += `<line x1="22" x2="${W - 8}" y1="${Y(h)}" y2="${Y(h)}" class="grid"/><text x="18" y="${Y(h) + 3.5}" text-anchor="end" class="ax">${h}</text>`;
    g += `<rect x="${X(0.1143)}" y="${Y(0.711)}" width="${(X(-0.1143) - X(0.1143)).toFixed(1)}" height="${(0.711 * sy).toFixed(1)}" fill="none" stroke="#e9dfc0" stroke-width="1.4"/>`;
    for (const dx of [-0.08, 0, 0.08]) g += `<line x1="${X(dx)}" x2="${X(dx)}" y1="${base}" y2="${Y(0.711)}" stroke="#e9dfc0" stroke-width="1.6" opacity=".8"/>`;
    const order = [...bs].sort((a, b) => (a.how ? 1 : 0) - (b.how ? 1 : 0) || a.runs - b.runs);
    for (const b of order) {
      const m = Math.max(-1.35, Math.min(1.35, b.hand === 'left' ? -b.line : b.line)), y = Y(Math.min(2.15, b.hgt));
      const col = b.extra === 'w' || b.extra === 'nb' ? 'var(--extra)' : colRuns(b);
      g += `<circle cx="${X(m).toFixed(1)}" cy="${y.toFixed(1)}" r="${b.how ? 4.2 : 3.2}" fill="${col}" opacity="${b.how ? 1 : 0.8}" stroke="var(--bg)" stroke-width=".8"/>`;
    }
    g += `<text x="12" y="${base + 16}" class="ax">off</text><text x="${W - 12}" y="${base + 16}" text-anchor="end" class="ax">leg</text><text x="${W / 2}" y="${base + 16}" text-anchor="middle" class="ax">height, m</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" class="chart sc-hive" role="img" aria-label="Beehive">${g}</svg>`;
  }
  function hiveStats(bs) {
    const legal = bs.filter(b => b.extra !== 'w'), n = legal.length || 1;
    const atStumps = legal.filter(b => Math.abs(b.line) <= 0.1143 + 0.036 && b.hgt <= 0.711 + 0.036).length;
    const off = legal.filter(b => b.line > 0.1143).length;
    return `<div class="legend sc-legend"><span>at the stumps <b>${Math.round(100 * atStumps / n)}%</b> · outside off <b>${Math.round(100 * off / n)}%</b> of ${legal.length} balls</span></div>`;
  }

  /* pace: every ball of each bowler as a dot along km/h, his average marked */
  function paceSVG(bs, bowlers) {
    const rows = bowlers.map(([i, b]) => ({b, xs: bs.filter(x => x.wi === i).map(x => x.spd)})).filter(r => r.xs.length);
    if (!rows.length) return '';
    const all = rows.flatMap(r => r.xs), lo = Math.floor(Math.min(...all) / 10) * 10, hi = Math.ceil(Math.max(...all) / 10) * 10 || lo + 10;
    const W = 380, L = 112, R = 70, rowH = 24, top = 8, H = top + rows.length * rowH + 22, X = v => L + (W - L - R) * (v - lo) / Math.max(1, hi - lo);
    let g = '';
    for (let v = lo; v <= hi; v += 10) g += `<line x1="${X(v)}" x2="${X(v)}" y1="${top}" y2="${H - 18}" class="grid"/><text x="${X(v)}" y="${H - 5}" text-anchor="middle" class="ax">${v}</text>`;
    rows.forEach((r, j) => {
      const y = top + j * rowH + rowH / 2, avg = r.xs.reduce((a, v) => a + v, 0) / r.xs.length, top1 = Math.max(...r.xs);
      g += `<text x="${L - 8}" y="${y + 4}" text-anchor="end">${esc_(r.b.name)}</text>`;
      for (const v of r.xs) g += `<circle cx="${X(v).toFixed(1)}" cy="${y}" r="2.6" fill="var(--blue)" opacity=".55"/>`;
      g += `<line x1="${X(avg).toFixed(1)}" x2="${X(avg).toFixed(1)}" y1="${y - 8}" y2="${y + 8}" stroke="var(--text)" stroke-width="2"/>`;
      g += `<text x="${W - 4}" y="${y + 4}" text-anchor="end" class="ax"><title>average ${avg.toFixed(1)}, fastest ${top1.toFixed(1)} km/h</title>${Math.round(avg)} · ${Math.round(top1)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" class="chart sc-pace" role="img" aria-label="Pace of each bowler">${g}</svg>
      <div class="legend sc-legend"><span><i style="background:var(--blue)"></i>each ball</span><span><i style="background:var(--text);width:3px"></i>average</span><span>right: average · fastest, km/h</span></div>`;
  }

  /* the section: one innings at a time, the wheel for all its batters or one, the map for all its bowlers or one */
  const sel = {inn: 0, bat: -1, bowl: -1, hive: -1};
  function html(c, inns) {
    inns = (inns || c.innings).filter(i => i.deliveries && i.deliveries.length);
    if (!inns.length || typeof HK === 'undefined') return '';
    if (sel.c !== c) { sel.c = c; sel.inn = 0; sel.bat = -1; sel.bowl = -1; sel.hive = -1; }
    const k = Math.min(sel.inn, inns.length - 1), inn = inns[k], bs = balls(c, inn);
    const label = i => esc_(typeof innTag === 'function' && /test/i.test(c.format || '') ? `${innTag(c, i)}` : (typeof dn === 'function' ? dn(i.team) : i.team));
    const opt = (v, cur, t) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc_(t)}</option>`;
    const batters = inn.batting.map((b, i) => [i, b]).filter(([i]) => bs.some(x => x.bi === i));
    const bowlers = inn.bowling.map((b, i) => [i, b]).filter(([i]) => bs.some(x => x.wi === i));
    const wb = bs.filter(b => b.ang !== null && (sel.bat < 0 || b.bi === sel.bat));
    const pb = bs.filter(b => sel.bowl < 0 || b.wi === sel.bowl);
    const hb = bs.filter(b => sel.hive < 0 || b.bi === sel.hive);
    const pbS = pb.filter(b => b.spd), avgS = pbS.length ? pbS.reduce((a, b) => a + b.spd, 0) / pbS.length : 0;
    const watched = bs.filter(b => b.src).length, played = bs.filter(b => b.src === '3d').length;
    const innSw = inns.length > 1 ? `<div class="sc-inns">${inns.map((i, j) => `<button data-sc-inn="${j}" aria-pressed="${j === k}" class="${j === k ? 'on' : ''}">${label(i)}</button>`).join('')}</div>` : '';
    return `<div class="sc-wrap" id="sc-wrap">${innSw}
      <p class="muted small sc-note">${played} from 3D play · ${watched - played} from highlights · ${bs.length - watched} reconstructed</p>
      <div class="chart-grid">
      <div class="chart-box"><div class="sc-head"><h4>Wagon wheel</h4><select data-sc="bat" aria-label="Batter">${opt(-1, sel.bat, 'All batters')}${batters.map(([i, b]) => opt(i, sel.bat, `${b.name} ${b.runs}${b.out ? '' : '*'}`)).join('')}</select></div>
        ${wheelSVG(wb)}${wheelStats(wb)}</div>
      <div class="chart-box"><div class="sc-head"><h4>Pitch map</h4><select data-sc="bowl" aria-label="Bowler">${opt(-1, sel.bowl, 'All bowlers')}${bowlers.map(([i, b]) => opt(i, sel.bowl, `${b.name} ${b.wickets}-${b.runs}`)).join('')}</select></div>
        ${pitchSVG(pb)}${pitchStats(pb)}${avgS ? `<div class="legend sc-legend"><span>speed: average <b>${Math.round(avgS)}</b> · fastest <b>${Math.round(Math.max(...pbS.map(b => b.spd)))}</b> km/h</span></div>` : ''}</div>
      <div class="chart-box"><div class="sc-head"><h4>Beehive</h4><select data-sc="hive" aria-label="Batter">${opt(-1, sel.hive, 'All batters')}${batters.map(([i, b]) => opt(i, sel.hive, `${b.name} ${b.runs}${b.out ? '' : '*'}`)).join('')}</select></div>
        ${hiveSVG(hb)}${hiveStats(hb)}</div>
      <div class="chart-box"><div class="sc-head"><h4>Pace</h4></div>${paceSVG(bs, bowlers)}</div></div>
      <p class="muted small sc-note">Played deliveries use the flight shown in the match. Reconstructed flights and shot directions use tracking statistics for each scored outcome.</p></div>`;
  }
  /* wire the switches once the section is on the page */
  function bind(root, c, inns) {
    const box = root.querySelector('#sc-wrap');
    if (!box) return;
    const redraw = () => {
      const field = document.activeElement?.dataset.sc;
      box.outerHTML = html(c, inns); bind(root, c, inns);
      const selector = field ? '[data-sc="' + field + '"]' : '[data-sc-inn][aria-pressed=true]';
      root.querySelector(selector)?.focus({preventScroll:true});
    };
    box.querySelectorAll('[data-sc-inn]').forEach(b => b.onclick = () => { sel.inn = +b.dataset.scInn; sel.bat = sel.bowl = sel.hive = -1; redraw(); });
    box.querySelectorAll('select[data-sc]').forEach(s => s.onchange = () => { sel[s.dataset.sc] = +s.value; redraw(); });
  }
  return {html, bind, balls};
})();
if (typeof module !== 'undefined') module.exports = SC;
