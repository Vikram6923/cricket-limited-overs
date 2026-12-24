'use strict';
/* The match-day dress of the app (matchday.css): the ground behind the home page, the ball-and-stumps loader, the
   facts shown while a run plays, milestones on the 2D live screen, the winner's confetti and the score in the tab's
   title. Presentation only: nothing here decides or stores anything, and all of it stands still for a person who asks
   for less motion. The three grounds (webui/ground/) are pictures of the game's own 3D stadium. */
const MD = (() => {
  const still = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
  const TITLE = document.title;

  /* a ball runs in, pitches and takes the middle stump: every wait of more than a moment */
  const loader = (cls = '') => `<svg class="md-load ${cls}" viewBox="0 0 200 92" aria-hidden="true">
    <ellipse class="md-sh" cx="100" cy="83" rx="92" ry="5"/>
    <g class="md-st"><rect x="146" y="34" width="4.6" height="48" rx="2.3"/><rect class="mid" x="154" y="34" width="4.6" height="48" rx="2.3"/><rect x="162" y="34" width="4.6" height="48" rx="2.3"/></g>
    <rect class="md-bail one" x="146" y="30" width="10" height="3" rx="1.5"/><rect class="md-bail two" x="157" y="30" width="10" height="3" rx="1.5"/>
    <g class="md-ball"><g class="md-seam"><circle r="7.5"/><path d="M-3.2-6.8Q0 0-3.2 6.8M3.2-6.8Q0 0 3.2 6.8"/></g></g></svg>`;

  /* a page with nothing on it yet: an unused scoreboard, what will be here, and the way to get it */
  const empty = (title, line, button = '') => `<div class="md-empty"><svg viewBox="0 0 150 96" aria-hidden="true">
    <path d="M33 74v18M117 74v18" stroke="#33405c" stroke-width="5"/><rect x="8" y="8" width="134" height="68" rx="8" fill="#0b1322" stroke="#33405c" stroke-width="3"/>
    ${[22, 48, 84, 110].map(x => `<rect x="${x}" y="22" width="19" height="28" rx="3" fill="#18233a"/><path d="M${x + 5} 36h9" stroke="#56678a" stroke-width="3" stroke-linecap="round"/>`).join('')}
    <path d="M74 44l4-16" stroke="#56678a" stroke-width="3" stroke-linecap="round"/><path d="M22 63h106" stroke="#24304a" stroke-width="4" stroke-linecap="round"/></svg>
    <b>${title}</b><span>${line}</span>${button}</div>`;

  /* the ground behind the home page: T20 under lights, a one-day afternoon, a Test in front of a white screen */
  const GROUND = {t20: 'night', odi: 'day', test: 'test'};
  const PICS = {};
  let wanted = '';
  function picture(g) {
    if (!PICS[g]) {
      const i = new Image(); i.src = `/ui/ground/${g}.webp`;
      PICS[g] = i.decode().then(() => i, e => { delete PICS[g]; throw e; });
    }
    return PICS[g];
  }
  function stage(fmt, teams) {
    const el = $('stage'), g = GROUND[fmt] || 'night';
    if (!el) return;
    wanted = g;
    picture(g).then(() => {                             // the old ground stays until the new one is here
      if (wanted !== g) return;
      if (document.body.dataset.view === 'v-home' || !document.body.dataset.view) document.body.dataset.ground = g;
      for (const i of el.querySelectorAll('.md-bg')) {
        if (i.dataset.g === g) i.style.backgroundImage = `url(/ui/ground/${g}.webp)`;
        i.classList.toggle('on', i.dataset.g === g);
      }
    }).catch(() => {});
    const [a, b] = teams.map(t => tcol(t).hi);
    el.style.setProperty('--ca', a); el.style.setProperty('--cb', b);
  }
  /* the ground behind the headers of the page now shown: its own format's, and the home page's again at home */
  function ground(fmt) {
    const g = fmt ? GROUND[fmt] || 'night' : wanted;
    if (g) picture(g).then(() => { document.body.dataset.ground = g; }).catch(() => {});
  }
  function initStage() {
    const el = $('stage'), sparks = el.querySelector('.md-sparks');
    // cameras going off in the stands
    sparks.innerHTML = Array.from({length: 16}, (_, i) => `<i style="left:${(i % 2 ? 73 : 1) + Math.random() * 26}%;top:${38 + Math.random() * 20}%;animation-delay:${(Math.random() * 9).toFixed(2)}s"></i>`).join('');
    // the other grounds, before anyone asks for them (but not on a connection that is paying by the byte)
    if (!(navigator.connection && navigator.connection.saveData)) setTimeout(() => Object.values(GROUND).forEach(g => picture(g).catch(() => {})), 2500);
    if (still() || !matchMedia('(hover:hover)').matches) return;
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', (((e.clientX - r.left) / r.width - 0.5) * -14).toFixed(1) + 'px');
      el.style.setProperty('--my', (((e.clientY - r.top) / r.height - 0.5) * -8).toFixed(1) + 'px');
    });
  }

  /* while a run plays */
  const FACTS = [
    'Don Bradman finished with a Test average of 99.94. Four more runs in his last innings would have made it 100.',
    'Jim Laker took 19 wickets in one Test, at Old Trafford in 1956. Nobody else has taken more than 17.',
    'Brian Lara made 400 not out against England in Antigua in 2004, the highest score in a Test.',
    'Muttiah Muralitharan took his 800th Test wicket with his last ball in Test cricket.',
    'Rohit Sharma made 264 in a one-day international against Sri Lanka in 2014.',
    'The first one-day international was played in Melbourne in January 1971, after rain ruined a Test.',
    'Yuvraj Singh hit six sixes in an over at the 2007 T20 World Cup.',
    'The Test between South Africa and England in Durban in 1939 was given up as a draw after ten days: England had a boat to catch.',
    'Every ball here is rolled from the two players’ real records, for this phase of the innings.',
    'A captain can’t give anyone two overs in a row. Keep your best death bowler an over in hand.',
    'New batters start slowly. The first ten balls are the time to bring your best bowler back.'];
  let factT = 0, factI = Math.floor(Math.random() * FACTS.length);
  function facts(on) {
    clearInterval(factT);
    const el = $('run-fact');
    if (!on || !el) return;
    const next = () => { factI = (factI + 1) % FACTS.length; el.textContent = FACTS[factI]; el.classList.remove('in'); void el.offsetWidth; el.classList.add('in'); };
    next(); factT = setInterval(next, 6500);
  }

  /* confetti in the winner's colours, once, over a result just played */
  let fresh = null;
  function played(mine) { fresh = {mine: mine || null}; }
  function result(winner) {
    const f = fresh; fresh = null;
    if (!f || !winner || still() || (f.mine && f.mine !== winner)) return;     // (not for the captain who lost)
    const t = tcol(winner), cols = [t.c, t.a[0] === '#' ? t.a : '#ffffff', '#ffffff', t.hi];
    const c = document.createElement('canvas'), x = c.getContext('2d');
    c.className = 'md-party'; c.width = innerWidth; c.height = innerHeight; document.body.appendChild(c);
    const bits = Array.from({length: Math.min(170, Math.round(innerWidth / 6))}, (_, i) => {
      const left = i % 2, a = (left ? -62 : -118) * Math.PI / 180 + (Math.random() - 0.5) * 0.7, v = 520 + Math.random() * 620;
      return {x: left ? 0 : c.width, y: c.height * 0.72, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, w: 5 + Math.random() * 6, s: 4 + Math.random() * 9, c: cols[i % cols.length]};
    });
    let last = performance.now(); const t0 = last;
    (function step(now) {
      const dt = Math.min(0.04, (now - last) / 1000), age = (now - t0) / 1000; last = now;
      x.clearRect(0, 0, c.width, c.height); x.globalAlpha = Math.max(0, Math.min(1, 3.2 - age));
      for (const b of bits) {
        b.vy += 780 * dt; b.vx *= 1 - 0.9 * dt; b.vy *= 1 - 0.9 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.r += b.s * dt;
        x.save(); x.translate(b.x, b.y); x.rotate(b.r); x.scale(1, Math.cos(b.r * 1.7)); x.fillStyle = b.c; x.fillRect(-b.w / 2, -b.w / 3, b.w, b.w / 1.5); x.restore();
      }
      if (age < 3.2 && document.body.dataset.view === 'v-results') requestAnimationFrame(step); else c.remove();
    })(last);
  }

  /* what the balls since the last pause brought up: a line for the live screen's toast, or '' */
  let was = null;
  function milestone(s) {
    if (!s || !s.batters) return '';
    const key = `${s.innings}|${s.batting}`, old = was && was.key === key ? was : null, out = [];
    const now = {key, bat: {}, bowl: {}};
    for (const b of s.batters) {
      now.bat[b.name] = b.out ? -1 : b.runs || 0;
      const p = old ? old.bat[b.name] : undefined;
      if (p === undefined || p < 0) continue;
      const m = Math.floor((b.runs || 0) / 50);
      if (m > Math.floor(p / 50)) out.push(`<b class="md-mile">${m === 1 ? 'FIFTY' : m === 2 ? 'HUNDRED' : m * 50}</b>${esc(b.name)} ${b.runs} (${b.balls})`);
      else if (b.out && !b.runs) out.push(`<b class="md-mile out">${b.balls === 1 ? 'GOLDEN DUCK' : 'DUCK'}</b>${esc(b.name)} 0 (${b.balls})`);
    }
    for (const b of s.bowlers || []) {
      now.bowl[b.name] = b.wkts;
      if (old && b.wkts >= 5 && (old.bowl[b.name] || 0) < 5) out.push(`<b class="md-mile">FIVE WICKETS</b>${esc(b.name)} ${b.wkts}/${b.runs}`);
    }
    was = now;
    return out.join('<br>');
  }
  /* the partnership and the last overs, newest first */
  function innings(s) {
    const p = s && s.partnership, last = ((s && s.recent) || []).slice().reverse();
    if (!p || (!p.balls && !last.length)) return '';
    const [a, b] = p.split || [];
    const side = p.split && p.runs ? `<div class="pb" style="${tStyle(s.batting)}"><i style="flex:${a[1]}"></i><i style="flex:${b[1]}"></i></div>
      <div class="ps muted small"><span>${esc(a[0])} ${a[1]}</span><span>${esc(b[0])} ${b[1]}</span></div>` : '';
    return `<div class="ps"><span class="lb">Partnership</span><span><b>${p.runs}</b> <span class="muted">off ${p.balls}</span></span></div>${side}
      ${last.length ? `<div class="lb">Last overs</div>${last.map(o => `<div class="ov"><span class="muted">${o.over}</span><span class="nm">${esc(o.bowler)}</span><span class="cs">${balls(o.balls)}</span><b>${o.runs}</b></div>`).join('')}` : ''}`;
  }
  const balls = l => (Array.isArray(l) ? l : String(l || '').split(/\s+/).filter(Boolean)).map(b => chip(b, true)).join('');
  /* the score in the tab's title, for a match left in the background */
  function title(s) { document.title = s && s.batting ? `${tcol(s.batting).short} ${s.runs}/${s.wkts} (${s.overs_done}) · Limited Overs` : TITLE; }

  return {loader, empty, stage, ground, initStage, facts, played, result, innings, milestone, title};
})();
