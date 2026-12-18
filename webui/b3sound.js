/* Sounds and vibration for the 3D batting view (webui/bat3d.js; docs/physics_play_research.md, 9.8). Everything is
   made with WebAudio from noise and tones, so there are no sound files: the bat (a woody tock off the middle, a
   tick off an edge, a dull knock for a block), the pad, the ball on the pitch, the stumps, the crowd (a low murmur, a
   swell for a boundary or a wicket). Vibration (navigator.vibrate, Android) goes with the bat. Browsers start
   audio only after a tap or a key, so the first ball wakes it. On by default; the 3D view's mute button and the
   setting in its help panel switch it off (remembered). */
'use strict';

const SND = (() => {
  const KEY = 'bat3d.sound';
  let ctx = null, out = null, noise = null, amb = null, master = null, bed = null;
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
    bed.setTargetAtTime(.013, now, .005);
    bed.setTargetAtTime(.045, now + .14, .12);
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
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let s = 12345;                                       // the same noise every time
    for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = s / 0x3fffffff - 1; }
    return ctx;
  }
  /* call from a tap or key handler (or soon after one): browsers keep audio suspended until then */
  function wake() {
    if (!on || !init()) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }
  const ready = () => on && ctx && ctx.state === 'running';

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
  /* the crowd. level 0-1: a boundary 0.6, a six 0.9, a wicket 1; how long it lasts (s) */
  function crowd(level, dur = 2.2) {
    if (!ready()) return;
    const t = ctx.currentTime + 0.05;
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = 'bandpass'; fl.frequency.value = 900; fl.Q.value = 0.5;
    const fl2 = ctx.createBiquadFilter(); fl2.type = 'lowpass'; fl2.frequency.value = 2600;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.5 * level, t + 0.35);
    env.gain.setTargetAtTime(0.0001, t + 0.35 + dur * 0.4, dur * 0.3);
    src.connect(fl); fl.connect(fl2); fl2.connect(env); env.connect(out);
    src.start(t, Math.random()); src.stop(t + dur * 2.5);
    const claps = Math.round(18 * level * dur);            // hands clapping in the stands
    for (let i = 0; i < claps; i++) burst(t + 0.2 + Math.random() * dur, 'bandpass', 1400 + Math.random() * 1600, 2, 0.05 + 0.05 * Math.random(), 0.001, 0.006);
  }
  /* the murmur of a crowd under everything while the view is up */
  function ambient(play) {
    if (!play) { bed = null; if (amb) { try { amb.stop(); } catch (e) { /* stopped */ } amb = null; } return; }
    if (amb || !ready()) return;
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 550;
    const g = ctx.createGain(); bed = g.gain; bed.value = 0.045;
    src.connect(fl); fl.connect(g); g.connect(out); src.start(); amb = src;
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
  return {wake, bat, bounce, step, stumps, crowd, ambient, set, setVolume, volume: () => level, isOn: () => on};
})();
