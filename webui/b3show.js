/* What TV puts on the screen, for the 3D view (bat3d.js) and the 2D replay (captain.js): the score bar that is always
   up, and the cards for what a ball was worth: a batter out (his score), his fifty, hundred, 150 or 200, a
   partnership's fifties, a bowler's five wickets, a hat-trick, the end of an over, of an innings and of the match.
   Everything comes from the question's state before the ball (engine/match.py: live, ball_turn) and the ball's
   record (ball_record), so nothing here decides anything. No three.js, and no page: tested in node
   (tests/test_show.py). How the players mark it is b3scene.js. */
'use strict';

const B3SHOW = (() => {
  const MARKS = [300, 250, 200, 150, 100, 50];
  const html = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const surname = n => String(n || '').trim().split(/\s+/).pop();
  const ballsOf = o => { const [a, b] = String(o ?? '0').split('.').map(Number); return 6 * (a || 0) + (b || 0); };
  const oversOf = n => `${Math.floor(n / 6)}.${n % 6}`;
  const rate = (r, b) => (b ? Math.round(100 * r / b) : null);
  const word = (n, w) => (n === 1 ? w : w === 'six' ? 'sixes' : w + 's');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  // a side as the page shows it (teams.js), or from its name alone: "India T20 2024" is India
  const cleanTeam = n => String(n || '').replace(/\s+(T20|ODI|Test)?\s*\d{4}(-\d+)?$/i, '');
  function side(name) {
    const c = typeof tcol === 'function' && name ? tcol(name) : null;
    const nm = typeof dn === 'function' ? dn(name) : name;
    return {name: cleanTeam(nm || name), short: (c && c.short) || cleanTeam(name).slice(0, 3).toUpperCase(), c: (c && c.c) || '#1868ce',
      f: (c && c.f) || '#fff', hi: (c && c.hi) || '#7fb0ff'};
  }

  /* the score as a ball question has it, in one place: both batters, the bowler, the stand, the over so far */
  function model(q) {
    const s = q && q.state;
    if (!s || s.runs === undefined || !q.striker) return null;
    const man = p => (p ? {name: p.name, runs: p.runs || 0, balls: p.balls || 0, fours: p.fours || 0, sixes: p.sixes || 0} : null);
    const fig = (s.bowlers || []).find(b => b.name === (q.bowler || {}).name) || {};
    const legal = ballsOf(s.overs_done), ps = s.partnership || {};
    return {batting: s.batting, bowling: s.bowling, innings: s.innings, runs: s.runs, wkts: s.wkts || 0, legal,
      overs: s.max_overs || null, target: s.target || null, left: s.balls_left ?? null, superOver: !!s.super_over,
      maxWkts: s.super_over ? 2 : 10, on: man(q.striker), off: man(q.non_striker),
      bowler: {name: (q.bowler || {}).name || '', runs: fig.runs || 0, wkts: fig.wkts || 0, balls: ballsOf(fig.overs), maidens: fig.maidens || 0,
        streak: fig.streak || 0},
      stand: {runs: ps.runs || 0, balls: ps.balls || 0, split: (ps.split || []).map(x => [...x])},
      over: [...(q.this_over || [])], overStart: s.over_runs != null ? s.runs - s.over_runs : null, out: null};
  }
  const legalBall = e => e.extra !== 'w' && e.extra !== 'nb';
  const totalOf = e => (e.runs || 0) + (e.extra_runs || 0);
  /* the score after the ball e (a ball_record): the same sums the scorebook does (engine/scorebook.py: apply) */
  function after(m, e) {
    if (!m || !e) return m;
    const n = {...m, on: {...m.on}, off: m.off && {...m.off}, bowler: {...m.bowler}, over: [...m.over], out: null,
      stand: {...m.stand, split: m.stand.split.map(x => [...x])}};
    const runs = e.runs || 0, all = totalOf(e), legal = legalBall(e), byes = e.extra === 'w' || e.extra === 'nb' ? e.byes || 0 : 0;
    n.runs += all;
    if (legal) { n.legal++; if (n.left != null) n.left--; n.bowler.balls++; }
    n.on.runs += runs;
    if (e.extra !== 'w') { n.on.balls++; n.stand.balls++; }
    if (runs === 4) n.on.fours++;
    if (runs === 6) n.on.sixes++;
    n.stand.runs += all;
    const mine = n.stand.split.find(x => x[0] === m.on.name);
    if (mine) mine[1] += runs;
    n.bowler.runs += runs + (e.extra === 'w' || e.extra === 'nb' ? (e.extra_runs || 0) - byes : 0);
    if (legal) n.bowler.streak = e.wicket && e.wicket !== 'run_out' ? n.bowler.streak + 1 : 0;
    n.over.push(e.sym ?? (e.wicket ? 'W' : runs ? String(runs) : '.'));
    if (e.wicket) {
      n.wkts++;
      if (e.wicket !== 'run_out') n.bowler.wkts++;
      n.out = n.off && e.out === n.off.name && e.out !== n.on.name ? 'off' : 'on';
    }
    if ((e.ran || 0) % 2 === 1 && n.off) {                      // they crossed
      [n.on, n.off] = [n.off, n.on];
      if (n.out) n.out = n.out === 'on' ? 'off' : 'on';
    }
    return n;
  }
  /* the 2D field's card for the last of the balls just played, evs (prev: the question before them; q: the one after):
     what the ball was worth if it was the only one since, or after a stretch played on, whoever was out on it with
     the score the new state has for him. The end of an over has none there: the page says it. */
  function lastCard(prev, q, evs) {
    const e = evs[evs.length - 1], s = q.state || {}, one = prev && prev.kind === 'ball' && evs.length === 1 && prev.match_key === q.match_key
      && prev.state.innings === e.innings && prev.delivery_n === e.n;
    if (!e) return null;
    if (one) return moments(model(prev), e).filter(c => c.kind !== 'over')[0] || null;
    const p = e.wicket && s.innings === e.innings && (s.batters || []).find(b => b.name === e.out && b.out);
    if (!p) return null;
    const duck = p.runs === 0;
    return {kind: 'out', team: side(s.batting), name: p.name, big: duck ? 'DUCK' : 'OUT', duck, sub: p.how || e.how, runs: p.runs, balls: p.balls,
      stats: [[p.fours, word(p.fours, 'four')], [p.sixes, word(p.sixes, 'six')], [rate(p.runs, p.balls) ?? '–', 'strike rate']],
      foot: [`${side(s.batting).short} ${e.score}`], dur: 3};
  }
  const crossed = (a, b) => (Math.floor(b / 50) > Math.floor(a / 50) ? 50 * Math.floor(b / 50) : 0);
  const overDone = (m, n) => n.legal > m.legal && n.legal % 6 === 0;

  /* what the ball e was worth, from the score before it: a list, in the order it is shown. Each has a kind, the
     big word (big), the line under it (name, sub), the figures (stats: [value, label]), a line of facts (foot), how
     long it stays up (dur, seconds) and who the camera goes to (who: on, off, bowler, pair). A batter's hundred and
     the stand's hundred can come off the same ball: both are shown. */
  function moments(m, e) {
    if (!m || !e) return [];
    const n = after(m, e), out = [], bat = side(m.batting), bowl = side(m.bowling);
    const score = `${bat.short} ${n.runs}/${n.wkts}`, ov = oversOf(n.legal);
    const striker = m.on, his = [n.on, n.off].find(p => p && p.name === striker.name) || n.on;
    const allOut = n.wkts >= m.maxWkts, spent = n.left != null && n.left <= 0;
    const over = m.target != null && (n.runs >= m.target || allOut || spent) || m.target == null && (allOut || spent);

    if (e.wicket) {
      const p = n.out === 'off' ? n.off : n.on, duck = p.runs === 0, golden = duck && p.balls <= 1 && e.wicket !== 'run_out';
      out.push({kind: 'out', who: n.out, striker: p.name === striker.name, team: bat, name: p.name, big: duck ? (golden ? 'GOLDEN DUCK' : 'DUCK') : 'OUT', duck,
        sub: e.how || String(e.wicket).replace(/_/g, ' '), runs: p.runs, balls: p.balls,
        stats: [[p.fours, word(p.fours, 'four')], [p.sixes, word(p.sixes, 'six')], [rate(p.runs, p.balls) ?? '–', 'strike rate']],
        foot: [score, `partnership ${n.stand.runs} (${n.stand.balls})`, e.wicket !== 'run_out' ? `${surname(m.bowler.name)} ${n.bowler.wkts}-${n.bowler.runs}` : ''].filter(Boolean),
        dur: duck ? 3.4 : 3});
    }
    if (n.bowler.wkts > m.bowler.wkts) {
      const w = n.bowler.wkts, hat = n.bowler.streak === 3, five = w === 5 && !m.superOver;
      const figs = [[`${w}/${n.bowler.runs}`, 'figures'], [oversOf(n.bowler.balls), 'overs'],
        [n.bowler.balls ? (6 * n.bowler.runs / n.bowler.balls).toFixed(1) : '–', 'economy']];
      if (hat) out.push({kind: 'hat', who: 'bowler', team: bowl, name: m.bowler.name, big: 'HAT-TRICK', sub: five ? 'Three in three, and five in the innings' : 'Three wickets in three balls', stats: figs, foot: [score], dur: 5});
      else if (five) out.push({kind: 'five', who: 'bowler', team: bowl, name: m.bowler.name, big: '5', word: 'FIVE WICKETS', sub: '', stats: figs, foot: [score], dur: 4.6});
    }
    const gone = e.wicket && e.out === striker.name, mark = gone ? 0 : MARKS.find(k => striker.runs < k && his.runs >= k);
    if (mark) out.push({kind: 'mark', mark, who: 'on', team: bat, name: striker.name, big: String(mark), word: mark === 50 ? 'FIFTY' : mark === 100 ? 'HUNDRED' : `${mark} UP`,
      sub: `off ${plural(his.balls, 'ball')}`, stats: [[his.fours, word(his.fours, 'four')], [his.sixes, word(his.sixes, 'six')], [rate(his.runs, his.balls) ?? '–', 'strike rate']],
      foot: [score, `${ov} overs`], dur: mark === 50 ? 4.4 : 6});
    const stand = e.wicket ? 0 : crossed(m.stand.runs, n.stand.runs);
    if (stand) {
      const sp = n.stand.split.length === 2 ? n.stand.split : [];
      out.push({kind: 'stand', mark: stand, who: 'pair', team: bat, big: String(stand), word: 'PARTNERSHIP', sub: `off ${plural(n.stand.balls, 'ball')}`,
        name: [m.on, m.off].filter(Boolean).map(p => surname(p.name)).join(' & '), split: sp.map(([a, b]) => [surname(a), b]), total: n.stand.runs, stats: [],
        foot: [score, `${ov} overs`], dur: stand === 50 ? 3.6 : 4.4});
    }
    if (over) {
      if (m.target == null) out.push({kind: 'innings', who: null, team: bat, name: bat.name, big: `${n.runs}/${n.wkts}`, word: allOut ? 'ALL OUT' : 'INNINGS OVER', sub: `in ${ov} overs`, stats: [], foot: [], dur: 2.8});
      else {
        const won = n.runs >= m.target ? 'bat' : n.runs === m.target - 1 ? null : 'bowl', by = m.target - 1 - n.runs;
        out.push({kind: 'win', win: won, who: won === 'bat' ? 'pair' : won ? 'bowler' : null, team: won === 'bowl' ? bowl : bat, name: '', big: won ? `${(won === 'bat' ? bat : bowl).name.toUpperCase()} WIN` : 'SCORES LEVEL',
          sub: m.superOver && won ? 'the super over' : won === 'bat' ? `by ${plural(m.maxWkts - n.wkts, 'wicket')}${n.left > 0 ? `, ${plural(n.left, 'ball')} left` : ''}` : won ? `by ${plural(by, 'run')}` : '',
          stats: [], foot: [`${bat.short} ${n.runs}/${n.wkts} (${ov})`], dur: 5});
      }
    } else if (overDone(m, n)) {
      const r = m.overStart != null ? n.runs - m.overStart : overTotal(n.over), w = n.over.filter(x => /^W/.test(x)).length;
      const maiden = n.over.every(x => /^(\.|W|\d*l?b)$/.test(x)) && !(w && r);          // byes are not the bowler's
      out.push({kind: 'over', who: null, team: bat, name: `End of over ${n.legal / 6}`, big: '', runs: r, balls: n.over, wkts: w, maiden,
        sub: maiden ? (w ? 'Wicket maiden' : 'Maiden over') : plural(r, 'run') + (w ? `, ${plural(w, 'wicket')}` : ''), stats: [], foot: [score, chase(n)].filter(Boolean), men: [n.on, n.off].filter((p, i) => p && !(n.out && (i ? 'off' : 'on') === n.out)),
        bowler: n.bowler, dur: 2.2});
    }
    return out;
  }
  /* the runs in an over from the symbols the scorers write: "4", ".", "W", "wd", "2wd", "nb", "4nb", "1lb", "nb+2lb" */
  function overTotal(syms) {
    let n = 0;
    for (const x of syms) {
      const s = String(x);
      if (/^\d+$/.test(s)) n += +s;
      else if (/wd$/.test(s)) n += parseInt(s, 10) || 1;
      else if (/^nb\+/.test(s)) n += 1 + (parseInt(s.slice(3), 10) || 0);
      else if (/nb$/.test(s)) n += 1 + (parseInt(s, 10) || 0);
      else if (/b$/.test(s)) n += parseInt(s, 10) || 0;
    }
    return n;
  }
  const chase = m => (m.target != null && m.left != null && m.runs < m.target ? `need ${m.target - m.runs} off ${m.left}` : '');
  /* the side's own fifties (100, 150, ...): a line under the bar while play goes on, no pause */
  function teamMark(m, e) {
    const k = crossed(m.runs, after(m, e).runs);
    return k >= 50 && !m.superOver ? `${side(m.batting).name} ${k} up` : '';
  }
  /* a line before the ball, as a commentator would say it: he is on 49 or 99, on a hat-trick, or new at the crease */
  function note(q) {
    const m = model(q);
    if (!m || q.nets) return '';
    const p = m.on, next = [50, 100, 150, 200].find(k => p.runs < k), to = next - p.runs;
    if (m.bowler.streak >= 2) return `${surname(m.bowler.name)} is on a hat-trick`;
    if (m.bowler.wkts === 4) return `${surname(m.bowler.name)} has four: one more for five`;
    if (next && to <= 6) return `${surname(p.name)} is ${plural(to, 'run')} from ${next === 50 ? 'a fifty' : next === 100 ? 'a hundred' : next}`;
    if (p.balls === 0 && m.legal > 0) return `${p.name}, first ball${q.striker.sr ? ` · usual strike rate ${Math.round(q.striker.sr)}` : ''}`;
    return '';
  }

  // ------------------------------------------------------------------ as HTML
  const chipCls = b => (/^W/.test(b) ? 'w' : b === '6' ? 'six' : b === '4' ? 'four' : b === '.' ? 'dot' : /[a-z]/.test(b) ? 'x' : '');
  const chips = list => list.map(b => `<i class="${chipCls(b)}">${b === '.' ? '&bull;' : html(b)}</i>`).join('');
  /* the bar: the side and its score; the batters, the striker marked; under them the chase (or the stand), the bowler
     and this over. It is up all the time the 3D view is. */
  function bar(m) {
    if (!m) return '';
    const t = side(m.batting);
    const man = (p, on, out) => (p ? `<span class="tv-bat${on ? ' on' : ''}${out ? ' gone' : ''}"><em>${html(surname(p.name))}</em><b>${p.runs}</b><small>(${p.balls})</small></span>` : '');
    // the striker keeps his place in the bar when they cross: sorted by name, not by end
    const men = [[m.on, true, m.out === 'on'], [m.off, false, m.out === 'off']].filter(x => x[0]).sort((a, b) => (a[0].name < b[0].name ? -1 : 1));
    const ch = chase(m), b = m.bowler;
    return `<div class="tv-r1"><span class="tv-team" style="background:${t.c};color:${t.f}">${html(t.short)}</span><span class="tv-sc"><b>${m.runs}/${m.wkts}</b><small>${oversOf(m.legal)}</small></span>${men.map(x => man(...x)).join('')}</div>
      <div class="tv-r2"><span class="tv-need">${ch ? html(ch[0].toUpperCase() + ch.slice(1)) : `Partnership ${m.stand.runs}`}</span><span class="tv-bowl"><em>${html(surname(b.name))}</em> <b>${b.wkts}-${b.runs}</b> <small>${oversOf(b.balls)}</small></span><span class="tv-over">${chips(m.over.slice(-8))}</span></div>`;
  }
  /* the bar in words, for a screen reader */
  const barText = m => (m ? `${side(m.batting).name} ${m.runs} for ${m.wkts}, ${oversOf(m.legal)} overs. ${m.on.name} ${m.on.runs} off ${m.on.balls}${m.off ? `, ${m.off.name} ${m.off.runs} off ${m.off.balls}` : ''}` : '');
  // our own duck, for a batter out for none: he walks off along the top of the card
  const DUCK = `<svg class="tv-duck" viewBox="0 0 64 52" aria-hidden="true"><g class="tv-duck-b"><path d="M8 26c2 14 14 18 26 18 13 0 21-8 20-18-1-4-5-3-8-2-7 3-14 2-19-2-7-5-15-6-19-1z" fill="#ffd34d"/><path d="M20 28c5-3 14-1 17 4-4 6-13 7-18 3-2-2-2-5 1-7z" fill="#f0b429"/><circle cx="44" cy="15" r="10" fill="#ffd34d"/><path d="M53 14c4-1 8 0 9 3-2 3-7 3-10 1z" fill="#f2792b"/><circle cx="47" cy="13" r="1.7" fill="#1c2430"/><path class="tv-tear" d="M49 18c2 3 2 5 0 5s-2-2 0-5z" fill="#7cc7ff"/></g><path class="tv-leg a" d="M28 43v6h5" fill="none" stroke="#f2792b" stroke-width="2.6"/><path class="tv-leg b" d="M36 43v6h5" fill="none" stroke="#f2792b" stroke-width="2.6"/></svg>`;
  function card(c) {
    const st = `--tc:${c.team.c};--tf:${c.team.f};--th:${c.team.hi}`, foot = c.foot.length ? `<p class="tv-foot">${c.foot.map(html).join(' <s></s> ')}</p>` : '';
    const stats = c.stats.length ? `<div class="tv-stats">${c.stats.map(([v, l]) => `<span><b>${html(v)}</b>${html(l)}</span>`).join('')}</div>` : '';
    if (c.kind === 'out') return `<div class="tv-card out${c.duck ? ' duck' : ''}" style="${st}"><span class="tv-tag">${html(c.big)}</span><div class="tv-main"><h4>${html(c.name)}</h4><p>${html(c.sub)}</p></div>
      <div class="tv-num"><b>${c.runs}</b><small>${plural(c.balls, 'ball')}</small></div>${stats}${foot}</div>${c.duck ? DUCK : ''}`;
    if (c.kind === 'over') return `<div class="tv-card over" style="${st}"><div class="tv-main"><h4>${html(c.name)}</h4><p>${html(c.sub)}</p></div><div class="tv-over">${chips(c.balls)}</div>
      <div class="tv-lines">${c.men.map(p => `<span>${html(surname(p.name))} <b>${p.runs}</b> <small>(${p.balls})</small></span>`).join('')}<span class="r">${html(surname(c.bowler.name))} <b>${c.bowler.wkts}-${c.bowler.runs}</b></span></div>${foot}</div>`;
    if (c.kind === 'win') return `<div class="tv-card win" style="${st}"><h3>${html(c.big)}</h3>${c.sub ? `<p>${html(c.sub)}</p>` : ''}${foot}</div>`;
    const sp = c.split && c.split.length === 2 ? c.split : null, tot = c.total || 1;
    const bars = sp ? `<div class="tv-split"><span>${html(sp[0][0])} <b>${sp[0][1]}</b></span><i><u style="width:${100 * sp[0][1] / tot}%"></u><u style="width:${100 * sp[1][1] / tot}%"></u></i><span><b>${sp[1][1]}</b> ${html(sp[1][0])}</span></div>` : '';
    return `<div class="tv-card big ${c.kind}" style="${st}"><div class="tv-num"><b>${html(c.big)}</b></div><div class="tv-main"><h4>${html(c.name)}</h4><p>${c.word ? `<strong>${html(c.word)}</strong> ` : ''}${html(c.sub)}</p></div>${stats}${bars}${foot}</div>`;
  }
  /* a card in words, for a screen reader */
  const cardText = c => (c.kind === 'out' ? `${c.name} ${c.sub}, ${c.runs} off ${c.balls}.` : [c.word || c.big, c.name, c.sub].filter(Boolean).join(', ') + '.');

  return {model, after, moments, teamMark, note, bar, barText, card, cardText, lastCard, overTotal, side, surname};
})();
if (typeof module !== 'undefined') module.exports = B3SHOW;
