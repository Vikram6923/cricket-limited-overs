/* Sounds and vibration for the 3D batting view (webui/bat3d.js; docs/sound.md).
   The bat and the crowd are recordings (webui/sounds, made by scripts/build_sounds.py from free films of club cricket
   and of crowds on Wikimedia Commons; CC BY-SA 4.0, credits in the README): middled shots, blocks, an edge, a
   crowd's murmur, cheers, oohs, applause and a World Cup crowd's trumpets. The pad, the ball on the pitch, footsteps and
   the stumps are made with WebAudio from noise and tones, and so are the bat and the crowd until the recordings have
   arrived, or if they cannot be had. Vibration (navigator.vibrate, Android) goes with the bat. Browsers start audio
   only after a tap or a key, so the first ball wakes it. On by default; the 3D view's mute button and the setting in
   its help panel switch it off (remembered). */
'use strict';

const SND = (() => {
  const KEY = 'bat3d.sound';
  let ctx = null, out = null, stands = null, noise = null, amb = null, master = null, bed = null, BED = .045;
  let rec = null, asked = false;                          // the recordings: {hits, crowd (buffers), cues}
  let level = 90;
  try {
    const saved = Number(localStorage.getItem(KEY + '.volume') ?? 90);
    if (saved >= 0 && saved <= 100) level = saved;
  } catch (e) { /* private window */ }
  function mix() {
    if (master) master.gain.setTargetAtTime(on ? level / 100 : 0, ctx.currentTime, .012);
  }
  function setVolume(n) {
    if (!Number.isFinite(n)) return;
    level = Math.min(100, Math.max(0, n));
    mix();
    try { localStorage.setItem(KEY + '.volume', level); } catch (e) { /* private window */ }
  }
  function duck() {
    if (!bed) return;
    const now = ctx.currentTime;
    bed.cancelScheduledValues(now);
    bed.setTargetAtTime(BED * .3, now, .005);
    bed.setTargetAtTime(BED, now + .14, .12);
  }
  let on = (() => { try { return localStorage.getItem(KEY) !== '0'; } catch (e) { return true; } })();

  function init() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    out = ctx.createDynamicsCompressor();                // keeps a six's crack and the crowd from clipping
    out.threshold.value = -10; out.ratio.value = 4;
    master = ctx.createGain(); master.gain.value = level / 100;
    out.connect(master); master.connect(ctx.destination);
    stands = ctx.createGain(); stands.gain.value = 1; stands.connect(out);      // the crowd, all of it (hush)
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let s = 12345;                                       // the same noise every time
    for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = s / 0x3fffffff - 1; }
    return ctx;
  }
  /* call from a tap or key handler (or soon after one): browsers keep audio suspended until then */
  function wake() {
    if (!on || !init()) return;
    fetchRec();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }
  const ready = () => on && ctx && ctx.state === 'running';

  /* the recordings, fetched once, the first time there is a tap to play them after */
  function fetchRec() {
    if (asked || typeof fetch !== 'function') return;
    asked = true;
    const get = (f, as) => fetch('/ui/sounds/' + f).then(r => { if (!r.ok) throw new Error(f); return r[as](); });
    const dec = b => new Promise((yes, no) => { const p = ctx.decodeAudioData(b, yes, no); if (p && p.catch) p.catch(no); });
    Promise.all([get('cues.json', 'json'), get('hits.wav', 'arrayBuffer').then(dec), get('crowd.mp3', 'arrayBuffer').then(dec)])
      .then(([cues, hits, crowd]) => {
        rec = {cues, hits, crowd};
        if (amb) { ambient(false); ambient(true); }              // the real murmur takes over from the made one
      }).catch(() => { /* the made sounds stay */ });
  }
  const last = {};
  /* one of the recordings of this kind, never the same one twice running; from: only those from here on in the list */
  function pick(set, kind, from = 0, to = 99) {
    const list = rec.cues[set][kind].slice(from, to), n = list.length;
    let i = Math.floor(Math.random() * n);
    if (n > 1 && list[i] === last[kind]) i = (i + 1) % n;
    return last[kind] = list[i];
  }
  /* a recorded knock at time t: gain g, played at `rate` (its pitch), nothing much above `top` Hz */
  function knock(t, cue, g, rate, top, low = 0) {
    const src = ctx.createBufferSource(); src.buffer = rec.hits; src.playbackRate.value = rate;
    let n = src;
    const eq = (type, f) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = .5; n.connect(b); n = b; };
    eq('lowpass', top); if (low) eq('highpass', low);
    const env = ctx.createGain(); env.gain.value = g;
    n.connect(env); env.connect(out);
    src.start(t, cue[0], cue[1]);
  }

  /* a burst of filtered noise: peak gain g, rising over a and falling away with time constant k (seconds) */
  function burst(t, type, f, q, g, a, k, dur = k * 6) {
    const src = ctx.createBufferSource(); src.buffer = noise;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(g, t + a);
    env.gain.setTargetAtTime(0.0001, t + a, k);
    src.connect(fl); fl.connect(env); env.connect(out);
    src.start(t, Math.random() * 1.5); src.stop(t + a + dur);
  }
  /* a tone sliding from f0 to f1, falling away with time constant k */
  function tone(t, f0, f1, g, k, type = 'sine') {
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + k * 4);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t); env.gain.linearRampToValueAtTime(g, t + 0.002); env.gain.setTargetAtTime(0.0001, t + 0.002, k);
    o.connect(env); env.connect(out); o.start(t); o.stop(t + k * 7);
  }

  /* a struck mode of the wood: a fixed pitch (a bat's blade rings at a few, it does not slide) that dies away with
     time constant k */
  function mode(t, f, g, k, type = 'sine') {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t); env.gain.linearRampToValueAtTime(g, t + 0.0008); env.gain.setTargetAtTime(0.0001, t + 0.0008, k);
    o.connect(env); env.connect(out); o.start(t); o.stop(t + k * 8);
  }
  /* the recorded bat. Off the middle: one of six real shots, the cleaner it is hit the louder and brighter (a harder hit
     is a shorter contact, with more high notes in it), over a little of the blade's own thump, which a microphone
     60 m away in a film does not hear and one in the stumps does. A block is a real block, softer. There is one real edge,
     so each is played at its own pitch (a thin one is higher) with its bottom taken out. */
  function recBat(kind, p, t) {
    const r = Math.random();
    if (kind === 'middle') {
      knock(t, p > 0.72 ? pick('hits', 'middle', 0, 4) : pick('hits', 'middle'), 0.28 + 0.7 * p * p, 0.96 + 0.08 * r, 2500 + 11000 * p * p);
      mode(t, 180 * (0.97 + 0.06 * r), 0.03 + 0.05 * p, 0.018);
    } else if (kind === 'block') {
      knock(t, pick('hits', 'block'), 0.3 + 0.25 * p, 0.92 + 0.1 * r, 2600);
      mode(t, 150, 0.025, 0.015);
    } else knock(t, pick('hits', 'edge'), 0.26 + 0.16 * p, 1 + 0.28 * r, 9000, 500);
  }
  /* the bat on the ball. kind: middle (power 0-1: how well), edge, block; the pad.
     Leather on willow is a short, woody "tock", not a crack: the ball is on the face for about a millisecond, which
     gives a click with its energy below about 4 kHz (a harder hit is a shorter contact, so a brighter click), and
     the blade rings briefly at its modes. Wooden bats measured ring near 180, 580, 1180 and 1830 Hz (research doc,
     9.12); willow is well damped, so they die in 10-60 ms, the high ones first. The ball adds a dull thump. */
  function bat(kind, power = 1) {
    vibrate(kind === 'middle' ? 28 : kind === 'block' ? 16 : kind === 'edge' ? 10 : 0);
    if (!ready()) return;
    const t = ctx.currentTime + 0.005, p = Math.max(0.2, Math.min(1, power));
    duck();
    if (rec && kind !== 'pad') { recBat(kind, p, t); return; }
    const tune = 0.97 + 0.06 * Math.random();              // no two bats (nor two hits) quite the same
    if (kind === 'middle') {
      burst(t, 'bandpass', 1900 + 900 * p, 0.9, 0.55 + 0.35 * p, 0.0005, 0.0025);     // the contact click
      burst(t, 'lowpass', 900, 0.7, 0.45, 0.001, 0.008);                               // the ball's thump
      mode(t, 180 * tune, 0.30, 0.045);
      mode(t, 585 * tune, 0.34 * p + 0.1, 0.03);
      mode(t, 1180 * tune, 0.24 * p + 0.06, 0.018);
      mode(t, 1830 * tune, 0.12 * p, 0.01);
    } else if (kind === 'edge') {                        // off the edge: a thin, short tick, little of the blade
      burst(t, 'bandpass', 3000, 1.6, 0.45, 0.0005, 0.002);
      mode(t, 1830 * tune, 0.12, 0.008);
      mode(t, 2650 * tune, 0.08, 0.005);
      mode(t, 585 * tune, 0.06, 0.012);
    } else if (kind === 'block') {                       // a dead knock: soft hands, the bat gives with it
      burst(t, 'lowpass', 1400, 0.7, 0.6, 0.001, 0.006);
      mode(t, 180 * tune, 0.22, 0.03);
      mode(t, 585 * tune, 0.14, 0.015);
    } else if (kind === 'pad') {                         // leather on a pad: a padded thud, no ring
      burst(t, 'lowpass', 520, 0.6, 0.85, 0.003, 0.03);
      burst(t, 'bandpass', 1300, 1, 0.12, 0.001, 0.006);
    }
  }
  /* the ball on the pitch (softer the slower it lands) */
  function bounce(power = 1) {
    if (!ready()) return;
    const t = ctx.currentTime + 0.003;
    burst(t, 'bandpass', 650, 1.6, 0.3 * power, 0.001, 0.018);
    tone(t, 150, 110, 0.12 * power, 0.025);
  }
  /* a bowler's foot landing on the pitch in his delivery stride: a dull thud */
  function step(power = 1) {
    if (!ready()) return;
    const t = ctx.currentTime + 0.003;
    burst(t, 'lowpass', 420, 0.7, 0.16 * power, 0.002, 0.03);
    tone(t, 95, 60, 0.1 * power, 0.04);
  }
  /* the stumps hit: wood on wood, and the bails */
  function stumps() {
    duck();
    vibrate([40, 50, 40]);
    if (!ready()) return;
    const t = ctx.currentTime + 0.005;
    tone(t, 520, 400, 0.35, 0.05, 'triangle');
    burst(t, 'bandpass', 1900, 4, 0.7, 0.001, 0.03);
    for (const dt of [0.05, 0.11, 0.2]) burst(t + dt, 'bandpass', 2600 + 600 * Math.random(), 6, 0.25, 0.001, 0.015);
  }
  /* a recording of the crowd at time t: gain g, for dur seconds (or all of it), from two places in the stands: the
     second a moment later and at another pitch, which makes a wide crowd of a narrow one */
  let up = [];                                             // what the crowd is doing: {gain, till}
  function voices(t, cue, g, dur = cue[1], quick = false) {
    const d = Math.min(dur, cue[1]), env = ctx.createGain(), end = Math.min(2.4, d * 0.5);
    env.gain.setValueAtTime(g, t);
    env.gain.setValueAtTime(g, t + d - end);
    env.gain.setTargetAtTime(0.0001, t + d - end, end * 0.22);   // (dies away, as a crowd does)
    const late = quick ? 0.03 : 0.06 + 0.08 * Math.random();
    for (const [x, dt, rate] of [[-0.6, 0, 1.015], [0.6, late, 0.95 + 0.03 * Math.random()]]) {
      const src = ctx.createBufferSource(); src.buffer = rec.crowd; src.playbackRate.value = rate;
      const side = ctx.createGain(); side.gain.value = 0.72;
      src.connect(side);
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = x; side.connect(p); p.connect(env); }
      else side.connect(env);
      src.start(t + dt, cue[0], cue[1]); src.stop(t + d + 0.2);
    }
    env.connect(stands);
    up.push({gain: env.gain, till: t + d});
  }
  /* the crowd. level 0-1: a boundary 0.6, a six 0.9, a wicket 1; how long it lasts (s). what it does:
     roar (a six, a wicket), cheer (a four), clap (a fifty, an innings' end), rise (the ball is in the air), ooh (an edge
     or a miss that got away), appeal (a shout, cut short) */
  function crowd(level, dur = 2.2, what = level >= 0.9 ? 'roar' : 'cheer') {
    if (!ready()) return;
    if (!rec) { madeCrowd(level * (what === 'ooh' ? 0.5 : 1), dur); return; }
    const now = ctx.currentTime, t = now + 0.08;             // the stands are 70 m off: a fifth of a second, less for feel
    // a new noise takes over from the last: the hush of a ball in the air becomes the roar
    up = up.filter(u => u.till > now);
    for (const u of up) { u.gain.cancelScheduledValues(now); u.gain.setTargetAtTime(0.0001, now + 0.1, what === 'ooh' ? 0.15 : 0.35); u.till = now + 1.5; }
    if (what === 'ooh') { voices(t + 0.1, pick('crowd', 'ooh'), 0.9 * level); return; }
    if (what === 'rise') { voices(t, pick('crowd', 'rise'), 1.1 * level, dur + 1.2); return; }
    if (what === 'appeal') { voices(t, rec.cues.crowd.cheer[0], 1.0 * level, dur, true); return; }
    if (what === 'clap') {
      voices(t, pick('crowd', 'clap'), 0.95 * level, dur + 3);
      voices(t, pick('crowd', 'cheer'), 0.5 * level, dur + 0.5);
      return;
    }
    if (what === 'cheer') {
      voices(t, pick('crowd', 'cheer'), 1.5 * level, dur + 1.6);
      voices(t + 0.5, pick('crowd', 'clap'), 0.7 * level, dur + 2.6);
      return;
    }
    voices(t, pick('crowd', 'roar'), 1.7 * level, dur + 3.6);
    voices(t + 0.2, pick('crowd', 'cheer'), 0.8 * level, dur + 1.8);
    if (Math.random() < 0.6) voices(t + 0.7, pick('crowd', 'horns'), 0.35 * level, dur + 3);      // trumpets and whistles
  }
  /* the crowd until the recordings are here: noise, and hands clapping */
  function madeCrowd(level, dur) {
    const t = ctx.currentTime + 0.05;
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = 'bandpass'; fl.frequency.value = 900; fl.Q.value = 0.5;
    const fl2 = ctx.createBiquadFilter(); fl2.type = 'lowpass'; fl2.frequency.value = 2600;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.5 * level, t + 0.35);
    env.gain.setTargetAtTime(0.0001, t + 0.35 + dur * 0.4, dur * 0.3);
    src.connect(fl); fl.connect(fl2); fl2.connect(env); env.connect(stands);
    src.start(t, Math.random()); src.stop(t + dur * 2.5);
    const claps = Math.round(18 * level * dur);            // hands clapping in the stands
    for (let i = 0; i < claps; i++) burst(t + 0.2 + Math.random() * dur, 'bandpass', 1400 + Math.random() * 1600, 2, 0.05 + 0.05 * Math.random(), 0.001, 0.006);
  }
  /* the murmur of a crowd under everything while the view is up */
  function ambient(play) {
    if (!play) { rain(0); bed = null; if (amb) { for (const x of amb) try { x.stop(); } catch (e) { /* stopped */ } amb = null; } return; }
    if (amb || !ready()) return;
    const g = ctx.createGain(); bed = g.gain; g.connect(stands);
    if (rec) {                                             // the same loop on both sides, half of it apart
      const [at, len] = rec.cues.crowd.bed[0];
      BED = 0.17; amb = [];
      for (const [x, k] of [[-0.8, 0], [0.8, 0.5]]) {
        const src = ctx.createBufferSource(); src.buffer = rec.crowd; src.loop = true; src.loopStart = at; src.loopEnd = at + len;
        if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = x; src.connect(p); p.connect(g); } else src.connect(g);
        src.start(0, at + k * len); amb.push(src);
      }
    } else {
      const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
      const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 550;
      BED = 0.045; src.connect(fl); fl.connect(g); src.start(); amb = [src];
    }
    bed.setValueAtTime(0.0001, ctx.currentTime); bed.setTargetAtTime(BED, ctx.currentTime, 0.4);
  }
  /* rain on the ground and the roofs, k 0 (none) to 1: two bands of the same noise, a hiss and the patter under it */
  let wet = null, heard = 0;
  function rain(k) {
    if (k ? wet && Math.abs(k - heard) < .04 : !wet) return;
    heard = k;
    if (wet) wet.g.gain.setTargetAtTime(ready() ? .11 * k : 0, ctx.currentTime, .35);
    if (wet && k <= 0) { const w = wet; wet = null; for (const x of w.src) x.stop(ctx.currentTime + 2); }
    if (wet || k <= .02 || !ready()) return;
    const g = ctx.createGain(), src = []; g.gain.value = .0001; g.connect(out);
    for (const [type, f, q, much, rate] of [['highpass', 3800, .4, .5, 1], ['bandpass', 900, .5, .8, .73]]) {
      const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), a = ctx.createGain();
      s.buffer = noise; s.loop = true; s.playbackRate.value = rate; fl.type = type; fl.frequency.value = f; fl.Q.value = q; a.gain.value = much;
      s.connect(fl); fl.connect(a); a.connect(g); s.start(0, rate); src.push(s);
    }
    wet = {g, src};
    g.gain.setTargetAtTime(.11 * k, ctx.currentTime, .35);
  }
  /* the crowd dips to `to` of itself for so many seconds, under the commentary (b3talk.js) */
  function hush(dur, to = 0.5) {
    if (!ready()) return;
    const now = ctx.currentTime, g = stands.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(to, now, 0.07);
    g.setTargetAtTime(1, now + dur, 0.3);
  }
  /* a recorded line (the bytes of a small MP3), as soon as it is decoded: a promise of the function that cuts it short */
  function speech(bytes, g = 1) {
    if (!ready()) return null;
    return new Promise(yes => {
      const play = buf => {
        const src = ctx.createBufferSource(), env = ctx.createGain(); src.buffer = buf; env.gain.value = g;
        src.connect(env); env.connect(out); src.start();
        yes(() => { const t = ctx.currentTime; env.gain.setTargetAtTime(0.0001, t, 0.03); try { src.stop(t + 0.15); } catch (e) { /* over */ } });
      };
      const p = ctx.decodeAudioData(bytes, play, () => yes(null)); if (p && p.catch) p.catch(() => yes(null));
    });
  }
  function vibrate(p) {
    if (!on || !p || !navigator.vibrate) return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;   // not before a tap (the browser refuses)
    try { navigator.vibrate(p); } catch (e) { /* not allowed here */ }
  }
  function set(v) {
    on = !!v;
    mix();
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) { /* private window */ }
    if (!on) ambient(false); else wake();
  }
  return {wake, bat, bounce, step, stumps, crowd, ambient, rain, hush, speech, set, setVolume, volume: () => level, isOn: () => on};
})();
