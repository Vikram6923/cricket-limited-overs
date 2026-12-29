/* The commentary in the 3D view (docs/commentary_design.md): what to say about a ball, and when. The lines are in
   webui/talk/lines.json, each with a mood; none has a player's name in it. A caller has the balls; an expert speaks only
   over a replay or a card. The voice is a recording of the line if there is one (webui/talk/clips.json and clips.bin,
   made by scripts/build_commentary.py); without any, the device's own English voice; the words can be shown as well.
   Two rules: nothing gives the result away before it is seen (bat3d.js: P.sayT), and a line that has nothing to add is
   not said (most quiet balls get none). What to say (ball, before, card, expert) draws no picture and plays nothing, so
   it is tested in node (tests/test_talk.py). */
'use strict';

const TALK = (() => {
  const KEY = 'bat3d.talk';
  const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private window */ } };
  let on = get(KEY, '1') !== '0', words = get(KEY + '.words', '0') === '1';
  let LINES = null, clips = null, bin = null, asked = 0, show = null, coming = false;

  /* ------------------------------------------------------------------ what to say */
  const legalOf = e => e.extra !== 'w' && e.extra !== 'nb';
  /* where the ball went, from the angle off straight (degrees, + the off side for this batter) */
  function region(a) {
    const A = Math.abs(a);
    if (A < 12) return 'go.straight';
    if (a > 0) return A < 62 ? 'go.cover' : A < 105 ? 'go.point' : 'go.third';
    return A < 32 ? 'go.on' : A < 78 ? 'go.midwicket' : A < 112 ? 'go.square' : 'go.fine';
  }
  const STROKE = {pull: 'st.pull', hook: 'st.pull', cut: 'st.cut', sweep: 'st.sweep', slogSweep: 'st.sweep', paddle: 'st.sweep',
    reverse: 'st.reverse', scoop: 'st.scoop', ramp: 'st.scoop'};
  /* the balls that matter most: a chase still alive in its last five overs */
  const tense = m => !!m && m.target != null && m.left != null && m.left <= 30 && m.runs < m.target
    && (m.target - m.runs) / Math.max(1, m.left) > 0.5 && (m.target - m.runs) / Math.max(1, m.left) < 3;
  const OUT = {bowled: 'out.bowled', lbw: 'out.lbw', stumped: 'out.stumped', run_out: 'out.runout', hit_wicket: 'out.hitwicket',
    caught_keeper: 'out.keeper', caught_fielder: 'out.caught', caught_bowler: 'out.bowler'};

  /* what is said from the hit until the result is known and just after it: [{t: seconds after the hit, key, pri}].
     c: {e: the ball's record, m: the score before it (B3SHOW.model), kind: what the bat did (middle, edge, block, pad or
     null), shot: {intent, stroke}, ang: where it went, high: hit up in the air, sayT: when the result is seen,
     appealT, slip: caught in the slips}. r: a random number source. */
  function ball(c, r = Math.random) {
    const {e, m, kind, shot = {}, sayT} = c, out = [], w = e.wicket, add = (t, key, pri) => out.push({t, key, pri});
    const early = sayT > 1.15;                              // time for a word before the result
    if (e.extra === 'nb') add(0.25, 'noball', 2);
    if (e.extra === 'w' && !w) { add(sayT + 0.1, 'wide', 1); return out; }
    if (w) {
      const big = tense(m) && r() < 0.5 ? 'out.big' : w === 'caught_keeper' && c.slip ? 'out.slip' : OUT[w];
      if (w === 'lbw') { if (c.appealT != null) add(c.appealT, 'appeal', 2); }
      else if (early && w.startsWith('caught')) add(0.35, c.high ? 'air' : kind === 'edge' ? 'edge' : region(c.ang || 0), 1);
      else if (early && w === 'run_out' && kind) add(0.35, region(c.ang || 0), 1);
      const catchCall = w === 'caught_fielder' && c.divingCatch ? 'out.leap'
        : w === 'caught_keeper' && !c.slip && r() < 0.3 ? 'out.gloves' : null;
      add(sayT + 0.05, catchCall || big || 'out.big', 3);
      return out;
    }
    if (e.extra === 'b') { add(0.6, 'bye', 1); return out; }
    if (e.extra === 'lb') { add(0.5, 'legbye', 1); return out; }
    const n = e.runs || 0, four = n === 4, six = n === 6;
    // the first word: up in the air (a six and a catch start alike), an edge, or the stroke and where it went
    const said = early || !four && !six;
    if (said && e.extra !== 'nb') {
      if (c.high) add(0.35, STROKE[shot.stroke] === 'st.scoop' && r() < 0.6 ? 'st.scoop' : 'air', 1);
      else if (kind === 'edge') add(0.3, 'edge', 1);
      else if (n && kind) {
        const st = STROKE[shot.stroke];
        if (four || r() < 0.65) add(0.35, st && r() < 0.6 ? st : region(c.ang || 0), 1);
      }
    }
    if (six) add(sayT, tense(m) ? 'six.big' : 'six', 3);
    else if (four) add(sayT, tense(m) ? 'four.big' : kind === 'edge' ? 'four.edge' : c.high ? 'four.air' : 'four', 2);
    else if (n) {
      if (c.high) add(Math.max(1.6, Math.min(sayT, 2.4)), 'air.safe', 1);
      else if (n >= 3) add(sayT - 0.4, 'three', 1);
      else if (r() < (n === 2 ? 0.7 : 0.4)) add(sayT, n === 2 ? 'two' : 'one', 1);
    } else if (e.extra !== 'nb') {
      if (kind === 'edge') add(1.5, 'edge.safe', 1);
      else if (c.high) add(Math.max(1.6, sayT), 'air.safe', 1);
      else if (c.pickup && (c.pickup.dive || c.pickup.barrier) && r() < 0.65) {
        const p = c.pickup;
        add(Math.max(p.pickT, sayT), p.dive ? (p.dive.slide ? 'dot.slide' : 'dot.dive') : 'dot.barrier', 1);
      }
      else if (c.delivery && !c.delivery.ft && shot.intent !== 'leave'
          && (c.delivery.spin || c.delivery.slower || c.delivery.len !== 'good') && r() < 0.28) {
        const d = c.delivery;
        const key = d.spin ? 'dot.spin' : d.slower ? 'dot.slower'
          : {yorker: 'dot.yorker', short: 'dot.short', full: 'dot.full'}[d.len];
        if (key) add(d.spin ? sayT : 0.4, key, 1);
        else if (!kind) add(0.35, 'beaten', 2);
      }
      else if (kind === 'block') { if (r() < 0.4) add(0.45, 'dot.block', 1); }
      else if (shot.intent === 'leave') { if (r() < 0.6) add(0.6, 'dot.leave', 1); }
      else if (!kind) add(0.35, 'beaten', 2);
      else if (r() < 0.55) add(sayT + 0.1, 'dot.field', 1);
    }
    return out;
  }

  /* what has been seen of an innings, brought up to the score m: {key, pair: the two in when it was first seen, e: the ball
     before this one, dots: how many dots in a row, runs, legal}. After overs that were not shown, the last ball is unknown. */
  function follow(was, key, m) {
    if (!was || was.key !== key) return {key, pair: [m.on.name, m.off.name], e: null, dots: 0, runs: m.runs, legal: m.legal};
    return was.runs === m.runs && was.legal === m.legal ? was : {...was, e: null, dots: 0, runs: m.runs, legal: m.legal};
  }
  function seen(was, e, n) {
    return {...was, e, dots: legalOf(e) && !e.runs && !e.wicket && !e.extra ? was.dots + 1 : 0, runs: n.runs, legal: n.legal};
  }

  /* what is said as the bowler runs in, or null. was: what has been seen (follow). What is happening now comes first; an ordinary ball gets a word less than half the time. */
  function before(q, m, was, r = Math.random, spin = q.bowler?.bowl_type === 'spin') {
    if (!m || q.nets) return null;
    const need = m.target != null ? m.target - m.runs : null, rate = need != null && m.left ? need / m.left : null;
    const next = [50, 100].find(k => m.on.runs < k), to = next && next - m.on.runs, inOver = m.legal % 6;
    if (m.legal === 0 && !(was && was.e)) return m.superOver ? null : m.target != null ? 'start.chase' : 'start.first';
    if (need != null && m.left === 1 && need <= 6) return 'ball.final';
    if (m.bowler.streak >= 2) return 'hat.on';
    if (q.free_hit) return 'free.hit';
    if (need != null && m.left === 6 && !m.superOver && rate < 6) return 'over.final';
    if (m.on.balls === 0 && m.wkts > 0 && !(was && was.pair.includes(m.on.name))) return 'new.bat';
    if (m.bowler.balls === 0 && inOver === 0) return spin ? 'new.spin' : 'new.pace';
    if (m.bowler.wkts === 4 && r() < 0.5) return 'on.four';
    if (to && to <= 6 && m.on.runs > 0 && r() < 0.6) return next === 50 ? 'near.fifty' : 'near.hundred';
    if (need != null && m.left <= 60 && !m.test && !m.superOver && inOver === 0 && r() < 0.7) return rate > 2.2 ? 'chase.hard' : rate < 0.9 && m.wkts <= 6 ? 'chase.easy' : m.left <= 30 ? 'chase.close' : null;
    const e = was && was.e;
    if (inOver && e && e.runs === 6 && r() < 0.5) return 'after.six';
    if (inOver && e && e.runs === 4 && r() < 0.4) return 'after.four';
    if (was && was.dots >= 4 && !m.test && r() < 0.5) return 'dots';
    if (inOver === 5 && r() < 0.5) return 'run.last';
    return r() < 0.18 ? (spin ? 'run.spin' : 'run.pace') : null;
  }

  // Use the dismissed batter's final score, including a non-striker run out.
  const SCORE_JOKES = {1: 'x.jone', 2: 'x.jtwo', 49: 'x.jfortynine', 99: 'x.jninetynine'};
  const WICKET_JOKES = {run_out: 'x.jrun', stumped: 'x.jstump', bowled: 'x.jbowled',
    caught_fielder: 'x.jcaught', hit_wicket: 'x.jhit', lbw: 'x.jlbw'};
  const CHAT = {run_out: 'x.chatrun', stumped: 'x.chatstump', bowled: 'x.chatbowled', caught_fielder: 'x.chatcaught'};

  /* the expert, over the replay of a six, a four or a wicket (or over the card of a man out) */
  function expert(e, kind, his, r = Math.random) {
    const w = e.wicket;
    if (w) {
      const scoreJoke = his && (his.runs === 0 ? (his.balls === 1 ? 'x.jgolden' : 'x.jduck') : SCORE_JOKES[his.runs]);
      if (scoreJoke && r() < (his.runs === 2 ? 0.6 : 0.25)) return scoreJoke;
      if (!scoreJoke && WICKET_JOKES[w] && r() < 0.15) return WICKET_JOKES[w];
      if (his && his.runs === 0 && r() < 0.1) return 'x.chatduck';
      if (!scoreJoke && CHAT[w] && r() < 0.1) return CHAT[w];
      if (his && his.runs >= 40 && r() < 0.8) return 'x.set';
      if (his && his.runs === 0 && r() < 0.6) return 'x.duck';
      return {bowled: 'x.bowled', lbw: 'x.lbw', run_out: 'x.runout', stumped: 'x.stumped', caught_keeper: 'x.nick', caught_fielder: 'x.caught'}[w] || null;
    }
    if (kind === 'edge') {
      if (e.runs === 4 && r() < 0.2) return 'x.jedge';
      return e.runs === 4 && r() < 0.1 ? 'x.chatedge' : 'x.edge';
    }
    if (e.runs === 6 && r() < 0.12) return 'x.jsix';
    if (e.runs === 4 && r() < 0.1) return 'x.jfour';
    if ((e.runs === 4 || e.runs === 6) && r() < 0.06) return e.runs === 4 ? 'x.chatfour' : 'x.chatsix';
    return e.runs === 6 ? 'x.six' : e.runs === 4 ? 'x.four' : null;
  }

  /* a card (b3show.js: moments): {key, pri} or null. n: the score after the ball */
  function card(c, n, spoken, r = Math.random) {
    const k = c.kind;
    if (k === 'mark') return {key: c.mark === 50 ? 'mark.fifty' : c.mark === 100 ? 'mark.hundred' : 'mark.more', pri: 3};
    if (k === 'stand') return {key: c.mark === 50 ? 'stand.fifty' : 'stand.more', pri: 1};
    if (k === 'five') return {key: 'five', pri: 3};
    if (k === 'hat') return {key: 'hat', pri: 3};
    if (k === 'innings') return {key: n && n.wkts >= n.maxWkts ? 'allout' : 'innings', pri: 2};
    if (k === 'win') {
      if (!c.win) return {key: 'tie', pri: 3};
      const close = n && n.target != null && !n.test && (c.win === 'bat' ? n.left != null && n.left <= 3 : n.target - n.runs <= 6);
      return {key: close && r() < 0.5 ? 'win.close' : c.win === 'bat' ? 'win.bat' : 'win.bowl', pri: 3};
    }
    if (k === 'over') {
      if (c.stumps) return {key: 'stumps', pri: 2};
      if (c.maiden) return {key: 'over.maiden', pri: 1};
      if (spoken) return null;                             // the last ball has just been talked about
      if (c.wkts) return {key: 'over.wicket', pri: 1};
      if (c.runs >= 14) return {key: 'over.big', pri: 1};
      if (c.runs <= 4) return r() < 0.7 ? {key: 'over.quiet', pri: 1} : null;
      return r() < 0.35 ? {key: 'over.good', pri: 1} : null;
    }
    return null;
  }

  /* one line of a kind: none comes back until all of them have been used (remembered between matches) */
  let used = null, turn = 1;
  const readers = () => 1 + Math.max(0, ...Object.values(clips).map(c => c[3] || 0));
  function line(key, r = Math.random) {
    const all = LINES && LINES[key] && LINES[key].lines;
    if (!all) return null;
    let list = clips ? all.filter(t => clips[t]) : all;            // (one voice: a line not yet recorded is not used)
    // two callers take an innings each, as on television; they share the kinds he has fewer than three of
    if (clips) { const mine = list.filter(t => (clips[t][3] || 0) === (turn - 1) % readers()); if (mine.length >= Math.min(3, list.length)) list = mine; }
    if (!list.length) return null;
    if (!used) { try { used = JSON.parse(get(KEY + '.used', '{}')) || {}; } catch (e) { used = {}; } }
    let u = (Array.isArray(used[key]) ? used[key] : []).filter(t => list.includes(t));
    if (u.length >= list.length) u = u.slice(-1).filter(() => list.length > 1);
    const left = list.filter(t => !u.includes(t)), t = left[Math.floor(r() * left.length)];
    used[key] = [...u, t]; put(KEY + '.used', JSON.stringify(used));
    return t;
  }

  /* ------------------------------------------------------------------ saying it */
  let now = null, wait = null;                             // what is being said: {pri, till, stop}; the one line that waits for it
  const MOOD = {calm: [1, 1], lively: [1.1, 1.08], big: [1.18, 1.18], expert: [1, 0.86]};    // the device's voice: how fast, how high
  const canPlay = () => typeof document === 'undefined' || !!document.createElement('audio').canPlayType('audio/ogg; codecs=opus');
  /* Load the script when the view opens and the recordings when a match is ready. */
  function load(all = false) {
    if (typeof fetch !== 'function') return;
    const j = f => fetch('/ui/talk/' + f).then(x => { if (!x.ok) throw new Error(f); return x; });
    if (asked < 1) { asked = 1; j('lines.json').then(x => x.json()).then(x => { LINES = x; }).catch(() => { /* no commentary */ }); }
    if (!all || asked > 1) return;
    asked = 2;
    if (!canPlay()) { warm(); return; }                    // (an iPhone before iOS 18.4: its own voice, and nothing to download)
    coming = true;                                         // (until it is known whether there are recordings, not a word)
    j('clips.json').then(x => x.json()).then(c => (c.clips && Object.keys(c.clips).length ? j('clips.bin').then(x => x.arrayBuffer()).then(b => { bin = b; clips = c.clips; }) : warm()))
      .catch(warm).then(() => { coming = false; });
  }
  /* the device's own voice: a British one if it has one, a man's before a woman's (the players are men's sides and one
     voice should stay the same all match), else any English one */
  let mine;
  function voice() {
    if (mine) return mine;
    const s = window.speechSynthesis, list = s ? s.getVoices().filter(v => /^en/i.test(v.lang)) : [];
    const mark = v => (/en[-_]GB/i.test(v.lang) ? 8 : /en[-_](AU|IE|NZ|ZA|IN)/i.test(v.lang) ? 3 : 0) + (/natural|neural|enhanced|premium|google/i.test(v.name) ? 3 : 0)
      + (/\bmale|daniel|george|ryan|thomas|arthur|oliver|brian|david/i.test(v.name) ? 2 : 0) - (/female/i.test(v.name) ? 1 : 0);
    return mine = list.sort((a, b) => mark(b) - mark(a))[0];
  }
  /* a device's voice takes seconds to say its first word: said here, unheard */
  function warm() {
    const s = window.speechSynthesis, v = voice();
    if (!s || !v || !SND.isOn()) return;
    const u = new SpeechSynthesisUtterance('Hello.'); u.voice = v; u.lang = v.lang; u.volume = 0; s.speak(u);
  }
  function stop() { if (wait) clearTimeout(wait.timer); wait = null; if (now) { const n = now; now = null; n.stop(); } }
  /* say a line of this kind. pri: 3 a wicket, a six, a hundred (cuts anything short), 2 other results, 1 the rest, 0 before
     the ball. A line of the same weight waits a moment for the last one to finish; a lighter one is dropped, unless it
     may wait (patience, seconds: the expert, whose replay goes on for a while). */
  function say(key, pri = 1, patience = 0) {
    if (!on || !LINES || coming || !SND.isOn() && !words) return;
    const t = performance.now(), left = now ? now.till - t : 0;
    if (left > 60) {
      if (!patience && (pri < now.pri || (pri === now.pri && pri === 0))) return;
      if (pri <= now.pri || (pri < 3 && left < 450)) {
        if (left > 1000 * (patience || 1.3)) return;
        if (wait) clearTimeout(wait.timer);
        wait = {timer: setTimeout(() => { wait = null; now = null; speak(key, pri); }, left + 60)};
        return;
      }
    }
    speak(key, pri);
  }
  let slow = 1;                                            // how long the device's voice takes over a line, against the guess
  function speak(key, pri) {
    const text = line(key);
    if (!text) return;                                    // (not recorded yet: whoever is speaking goes on)
    stop();
    const mood = LINES[key].mood, clip = clips && clips[text], t = performance.now();
    const guess = 0.35 + text.length * 0.062, dur = clip ? clip[2] : guess * slow, me = {pri, till: t + dur * 1000, stop() {}};
    now = me;
    if (show && words) show(text, dur, mood);
    if (!SND.isOn()) return;
    SND.hush(dur, mood === 'big' ? 0.62 : 0.45);
    if (clip) {
      const p = SND.speech(bin.slice(clip[0], clip[0] + clip[1]), mood === 'big' ? 1.05 : 0.9);
      let gone = false, h = null;
      me.stop = () => { gone = true; if (h) h(); };
      if (p) p.then(f => { h = f; if (gone && f) f(); });
      return;
    }
    const s = window.speechSynthesis, v = voice();
    if (!s || !v) return;
    const u = new SpeechSynthesisUtterance(text), [rate, pitch] = MOOD[mood] || MOOD.calm;
    u.voice = v; u.lang = v.lang; u.rate = rate; u.pitch = pitch; u.volume = Math.min(1, SND.volume() / 90);
    // it starts when it likes: a line that comes too late is dropped, for the picture has moved on
    let at = 0;
    const late = setTimeout(() => { if (!at) { me.stop(); if (now === me) now = null; } }, pri === 3 ? 1600 : 900);
    u.onstart = () => { at = performance.now(); clearTimeout(late); me.till = at + dur * 1000; if (now === me) SND.hush(dur, mood === 'big' ? 0.62 : 0.45); };
    u.onend = () => { if (at) slow = Math.min(1.8, Math.max(0.7, slow + 0.4 * ((performance.now() - at) / 1000 / guess - slow))); if (now === me) now = null; };
    me.till += 300;
    me.stop = () => { clearTimeout(late); u.onend = null; s.cancel(); };
    s.speak(u);
  }

  function set(v) { on = !!v; put(KEY, on ? '1' : '0'); if (!on) stop(); else load(true); }
  function setWords(v) { words = !!v; put(KEY + '.words', words ? '1' : '0'); }
  return {ball, before, follow, seen, expert, card, region, tense, legalOf, line, load, say, stop, set, setWords, isOn: () => on, hasWords: () => words,
    onShow: f => { show = f; }, innings: n => { turn = n || 1; }, use: (l, c) => { LINES = l; clips = c || null; }, state: () => ({lines: !!LINES, clips: !!clips, voice: mine && mine.name, now})};
})();
if (typeof module !== 'undefined') module.exports = TALK;
