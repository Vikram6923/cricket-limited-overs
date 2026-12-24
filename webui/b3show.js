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
      test: s.format === 'test' ? {day: s.day, session: s.session, last: s.left_today === 1 && !s.timeless, behind: s.innings === 3 && s.lead < 0 ? -s.lead : 0} : null,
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
  /* what happened while balls were played on without being shown (a Sim, Key moments), over the view that stays up in
     full screen: whoever was out last, the innings over and what the other side needs, or the runs since (gap: the
     page's line for the stretch, as text) */
  function meanwhile(prev, q, evs, gap) {
    const s = q.state || {}, a = prev && prev.state, t = side(s.batting);
    if (a && a.innings && s.innings && a.innings !== s.innings && s.target) return {kind: 'innings', who: null, team: t, name: t.name, big: String(s.target), word: 'TO WIN',
      sub: s.max_overs ? `off ${s.max_overs} overs` : '', stats: [], foot: [], dur: 4};
    const c = lastCard(prev, q, evs);
    if (c) return {...c, foot: gap ? [gap] : c.foot};
    return gap && s.runs !== undefined ? {kind: 'innings', who: null, team: t, name: t.name, big: `${s.runs}/${s.wkts}`, word: '', sub: gap, stats: [], foot: [], dur: 4} : null;
  }
  /* the bar for a state that is not waiting on a ball (who is in next, who bowls) */
  function standing(q) {
    const s = q.state || {}, men = (s.batters || []).filter(b => b.at_crease).sort((x, y) => (y.on_strike ? 1 : 0) - (x.on_strike ? 1 : 0));
    const bn = s.recent && s.recent.length ? s.recent[s.recent.length - 1].bowler : '';
    return men.length ? model({...q, striker: q.striker || men[0], non_striker: q.non_striker || men[1], bowler: q.bowler && q.bowler.name ? q.bowler : {name: bn}}) : null;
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
      const short = m.test && m.test.behind ? m.test.behind - (n.runs - m.runs) : 0;      // a Test lost with an innings to spare
      if (short > 0) out.push({kind: 'win', win: 'bowl', who: 'bowler', team: bowl, name: '', big: `${bowl.name.toUpperCase()} WIN`, sub: `by an innings and ${plural(short, 'run')}`,
        stats: [], foot: [`${bat.short} ${n.runs}/${n.wkts} (${ov})`], dur: 5});
      else if (m.target == null) out.push({kind: 'innings', who: null, team: bat, name: bat.name, big: `${n.runs}/${n.wkts}`, word: allOut ? 'ALL OUT' : 'INNINGS OVER', sub: `in ${ov} overs`, stats: [], foot: [], dur: 2.8});
      else {
        const won = n.runs >= m.target ? 'bat' : n.runs === m.target - 1 ? null : 'bowl', by = m.target - 1 - n.runs;
        out.push({kind: 'win', win: won, who: won === 'bat' ? 'pair' : won ? 'bowler' : null, team: won === 'bowl' ? bowl : bat, name: '', big: won ? `${(won === 'bat' ? bat : bowl).name.toUpperCase()} WIN` : 'SCORES LEVEL',
          sub: m.superOver && won ? 'the super over' : won === 'bat' ? `by ${plural(m.maxWkts - n.wkts, 'wicket')}${n.left > 0 ? `, ${plural(n.left, 'ball')} left` : ''}` : won ? `by ${plural(by, 'run')}` : '',
          stats: [], foot: [`${bat.short} ${n.runs}/${n.wkts} (${ov})`], dur: 5});
      }
    } else if (overDone(m, n)) {
      const r = m.overStart != null ? n.runs - m.overStart : overTotal(n.over), w = n.over.filter(x => /^W/.test(x)).length;
      const maiden = n.over.every(x => /^(\.|W|\d*l?b)$/.test(x)) && !(w && r);          // byes are not the bowler's
      out.push({kind: 'over', who: null, team: bat, name: m.test && m.test.last ? `Stumps, day ${m.test.day}` : `End of over ${n.legal / 6}`, stumps: !!(m.test && m.test.last), big: '', runs: r, balls: n.over, wkts: w, maiden,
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
  const chase = m => (m.target != null && m.left != null && m.runs < m.target ? `need ${m.target - m.runs} off ${m.left}`
    : m.target != null && m.test && m.runs < m.target ? `need ${m.target - m.runs}` : '');
  const SESSIONS = ['morning', 'afternoon', 'evening'];
  const dayOf = m => (m.test && m.test.day ? `Day ${m.test.day}, ${SESSIONS[(m.test.session || 1) - 1]}` : '');
  /* the side's own fifties (100, 150, ...): a line under the bar while play goes on, no pause */
  function teamMark(m, e) {
    const k = crossed(m.runs, after(m, e).runs);
    return k >= 50 && !m.superOver ? `${side(m.batting).name} ${k} up` : '';
  }
  /* his season so far with this innings in it, and his career's (engine/season_book.py); null without one */
  const live = (r, runs, wkts) => (r && r.matches ? {...r, runs: r.runs + runs, hs: Math.max(r.hs, runs), wkts: r.wkts + wkts} : null);
  /* the next round number he is close to: 500 for the season, 1,000 in his career */
  const nearly = (n, step, within) => { const to = step - n % step; return to <= within ? {to, at: n + to} : null; };
  /* a line before the ball, as a commentator would say it: he is on 49 or 99, on a hat-trick, or new at the crease */
  function note(q) {
    const m = model(q);
    if (!m || q.nets) return '';
    const p = m.on, next = [50, 100, 150, 200].find(k => p.runs < k), to = next - p.runs;
    if (m.bowler.streak >= 2) return `${surname(m.bowler.name)} is on a hat-trick`;
    if (m.bowler.wkts === 4) return `${surname(m.bowler.name)} has four: one more for five`;
    if (next && to <= 6) return `${surname(p.name)} is ${plural(to, 'run')} from ${next === 50 ? 'a fifty' : next === 100 ? 'a hundred' : next}`;
    const sf = q.so_far && q.so_far.striker, sr = live(sf, p.runs, 0), big = sf && sf.career && nearly(sf.career.runs + p.runs, 1000, 9), sn = sr && sr.runs > 100 && nearly(sr.runs, 100, 6);
    if (big) return `${surname(p.name)} is ${plural(big.to, 'run')} from ${big.at.toLocaleString('en')} in this career`;
    if (sn) return `${surname(p.name)} is ${plural(sn.to, 'run')} from ${sn.at} for ${sr.label.toLowerCase()}`;
    if (p.balls === 0 && m.legal > 0) return `${p.name}, first ball${q.striker.sr ? ` · usual strike rate ${Math.round(q.striker.sr)}` : ''}`;
    return '';
  }

  /* a small panel between balls, as the television has one now and then: the chase, where the first innings is
     heading, the stand, the bowlers so far, the last few overs, a new man in or a bowler back on. One an over at the
     most (key), chosen by the over and what there is to say; it is up while the ball waits to be bowled and goes when
     the run-up starts, so it never holds play up. null when there is nothing worth a panel. rows: [label, value, how
     far across its bar, 0 to 1, or nothing]. */
  function panel(q) {
    const m = model(q), s = q.state;
    if (!m || q.nets || m.superOver) return null;
    const over = Math.floor(m.legal / 6), t = side(m.batting), b = side(m.bowling), key = `${m.innings}|${over}`;
    const p = m.on, sf = q.so_far || {}, bat = live(sf.striker, p.runs, 0), bwl = live(sf.bowler, 0, m.bowler.wkts);
    const batRows = bat && [[bat.label, plural(bat.runs, 'run')], bat.outs ? ['Average', (bat.runs / bat.outs).toFixed(1)] : null, ['Highest', bat.hs],
      bat.hundreds ? ['Hundreds', bat.hundreds] : bat.fifties ? ['Fifties', bat.fifties] : null];
    const career = r => (r && r.career ? r.career : null);
    if (p.balls === 0 && m.wkts > 0 && m.legal > 0) return {key: `${m.innings}|in|${p.name}`, kind: 'new', team: t, title: p.name, sub: `In at ${m.wkts} down`,
      rows: (batRows ? [...batRows.slice(0, 2), q.striker.sr ? ['Strike rate', Math.round(q.striker.sr)] : null]
        : [q.striker.sr ? ['Usual strike rate', Math.round(q.striker.sr)] : null, ['Score', `${m.runs}/${m.wkts}`]]).filter(Boolean)};
    if (m.legal % 6 || !over) return null;                              // the rest at the start of an over
    if (m.bowler.balls === 0) return {key, kind: 'on', team: b, title: m.bowler.name, sub: 'Into the attack',
      rows: [q.bowler.kind ? ['Bowls', q.bowler.kind] : null, q.bowler.econ ? ['Usual economy', q.bowler.econ.toFixed(1)] : null,
        bwl && bwl.wkts ? [bwl.label, plural(bwl.wkts, 'wicket')] : null].filter(Boolean)};
    const rr = (r, n) => (n ? 6 * r / n : 0), crr = rr(m.runs, m.legal), all = [];
    if (m.target != null && m.left > 0 && m.runs < m.target) {
      const need = rr(m.target - m.runs, m.left), top = Math.max(crr, need, 1), w = s.win_prob;
      all.push({kind: 'chase', title: 'The chase', sub: `${m.target - m.runs} needed off ${m.left}`, rows: [['Scoring at', crr.toFixed(1), crr / top], ['Needed', need.toFixed(1), need / top],
        ...(w != null ? [[`${t.short} chance`, `${Math.round(100 * w)}%`, w]] : [])]});
    } else if (m.target == null && m.overs && over >= 4) {
      const at = r => Math.round(m.runs + r * (m.overs - m.legal / 6)), up = Math.max(2, Math.round(crr / 4));
      all.push({kind: 'heading', title: 'Where they could finish', sub: `Scoring at ${crr.toFixed(1)} an over`,
        rows: [[`At ${crr.toFixed(1)}`, at(crr)], [`At ${(crr + up).toFixed(1)}`, at(crr + up)], ...(q.projected ? [['Forecast', q.projected]] : [])]});
    }
    if (m.test) {
      const w = s.wdl, lead = s.margin ? s.margin[0].toUpperCase() + s.margin.slice(1) : '';
      all.push({kind: 'day', title: dayOf(m), sub: lead || `${plural(s.left_today, 'over')} left today`, rows: [lead ? ['Overs left today', s.left_today] : null,
        ['This ball', `${s.ball_age} overs old`], s.new_ball_in ? ['New ball in', plural(s.new_ball_in, 'over')] : ['New ball', 'available']].filter(Boolean)});
      if (w) all.push({kind: 'chances', title: 'How it stands', sub: `${plural(s.left, 'over')} left in the match`,
        rows: [[`${t.short} win`, `${Math.round(100 * w[0])}%`, w[0]], ['Draw', `${Math.round(100 * w[1])}%`, w[1]], [`${b.short} win`, `${Math.round(100 * w[2])}%`, w[2]]]});
    }
    if (m.stand.runs >= 25 && m.stand.split.length === 2) {
      const [x, y] = m.stand.split, top = Math.max(x[1], y[1], 1);
      all.push({kind: 'pair', title: `Partnership ${m.stand.runs}`, sub: `off ${plural(m.stand.balls, 'ball')}`, rows: [x, y].map(z => [surname(z[0]), z[1], z[1] / top])});
    }
    const bowl = (s.bowlers || []).filter(x => ballsOf(x.overs) >= 6).sort((x, y) => y.wkts - x.wkts || x.runs / ballsOf(x.overs) - y.runs / ballsOf(y.overs)).slice(0, 3);
    if (bowl.length > 1) all.push({kind: 'bowlers', team: b, title: `${b.name} bowling`, sub: 'best so far', rows: bowl.map(x => [surname(x.name), `${x.wkts}-${x.runs} (${x.overs})`])});
    const rec = (s.recent || []).filter(o => o.runs != null).slice(-4);
    if (rec.length === 4) {
      const top = Math.max(...rec.map(o => o.runs), 1), sum = rec.reduce((a, o) => a + o.runs, 0);
      all.push({kind: 'recent', title: 'The last four overs', sub: plural(sum, 'run'), rows: rec.map(o => [`Over ${o.over}`, o.runs, o.runs / top])});
    }
    if (p.balls >= 20 && p.runs) {
      const four = 4 * p.fours + 6 * p.sixes;
      all.push({kind: 'bat', title: p.name, sub: `${p.runs} off ${p.balls}`, rows: [['Strike rate', rate(p.runs, p.balls)], ['In boundaries', four, four / p.runs], ['Run', p.runs - four, 1 - four / p.runs]]});
    }
    if (batRows && p.balls && bat.inns) all.push({kind: 'season', title: p.name, sub: career(sf.striker) ? `${career(sf.striker).runs.toLocaleString('en')} career runs before today` : `${bat.matches} ${bat.matches === 1 ? 'match' : 'matches'} before today`, rows: batRows.filter(Boolean)});
    if (bwl && bwl.wkts >= 3) all.push({kind: 'season', team: b, title: m.bowler.name, sub: career(sf.bowler) ? `${career(sf.bowler).wkts} career wickets before today` : 'With the ball',
      rows: [[bwl.label, plural(bwl.wkts, 'wicket')], sf.bowler.wkts ? ['Runs a wicket', (bwl.conceded / sf.bowler.wkts).toFixed(1)] : null, bwl.five_w ? ['Five-wicket hauls', bwl.five_w] : null].filter(Boolean)});
    if (!all.length || (over % 2 && all.length < 3)) return null;       // little to say: every other over
    return {team: t, key, ...all[(7 * over + m.innings) % all.length]};
  }

  // ------------------------------------------------------------------ as HTML
  function panelHTML(c) {
    return `<div class="tv-panel ${c.kind}" style="--tc:${c.team.c};--th:${c.team.hi}"><h4>${html(c.title)}</h4><p>${html(c.sub)}</p>${c.rows.map(([l, v, w]) =>
      `<div class="tv-row"><span>${html(l)}</span><b>${html(v)}</b>${w == null ? '' : `<i><u style="width:${Math.round(100 * Math.max(0, Math.min(1, w)))}%"></u></i>`}</div>`).join('')}</div>`;
  }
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
      <div class="tv-r2"><span class="tv-need">${html([ch ? ch[0].toUpperCase() + ch.slice(1) : `Partnership ${m.stand.runs}`, dayOf(m)].filter(Boolean).join(' · '))}</span><span class="tv-bowl"><em>${html(surname(b.name))}</em> <b>${b.wkts}-${b.runs}</b> <small>${oversOf(b.balls)}</small></span><span class="tv-over">${chips(m.over.slice(-8))}</span></div>`;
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

  return {model, after, moments, meanwhile, standing, teamMark, note, panel, panelHTML, bar, barText, card, cardText, lastCard, overTotal, side, surname};
})();
if (typeof module !== 'undefined') module.exports = B3SHOW;
