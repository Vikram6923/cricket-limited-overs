// webui/b3sound.js against a pretend audio context (run by tests/test_sounds.py): the recordings are what is played once
// they are here, the made sounds until then or without them, and nothing is played with the sound off.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const UI = path.join(__dirname, '..', 'webui'), code = fs.readFileSync(path.join(UI, 'b3sound.js'), 'utf8');
const cues = JSON.parse(fs.readFileSync(path.join(UI, 'sounds', 'cues.json'), 'utf8'));

function make(files) {
  const started = [], tones = [];
  const param = () => new Proxy({value: 0}, {get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; }});
  const node = extra => new Proxy({connect() {}, stop() {}, ...extra}, {get: (o, k) => (k in o ? o[k] : (o[k] = param())), set: (o, k, v) => { o[k] = v; return true; }});
  class AudioContext {
    constructor() { this.state = 'running'; this.currentTime = 1; this.sampleRate = 48000; this.destination = {}; }
    createBuffer(c, n) { return {name: 'made', getChannelData: () => new Float32Array(n)}; }
    createBufferSource() { const s = node({start: (t, at, len) => started.push({buf: s.buffer.name, at, len, loop: s.loop, from: s.loopStart, to: s.loopEnd})}); return s; }
    createOscillator() { return node({start: () => tones.push(1)}); }
    decodeAudioData(b, yes) { yes({name: b}); }
  }
  for (const k of ['Gain', 'BiquadFilter', 'StereoPanner', 'DynamicsCompressor']) AudioContext.prototype['create' + k] = () => node({});
  const fetch = async u => {
    if (!files) throw new Error('offline');
    const f = u.split('/').pop();
    return {ok: true, json: async () => cues, arrayBuffer: async () => f};
  };
  const SND = new Function('window', 'localStorage', 'navigator', 'fetch', code + ';return SND')({AudioContext}, {getItem: () => null, setItem() {}}, {}, fetch);
  return {SND, started, tones};
}
const settle = () => new Promise(r => setTimeout(r, 20));
const inside = (s, list) => list.some(([at, len]) => s.at === at && s.len === len);

(async () => {
  const {SND, started} = make(true);
  SND.wake(); SND.ambient(true);
  assert.equal(started.pop().buf, 'made');                                  // nothing has arrived yet
  await settle();
  const beds = started.splice(0), [at, len] = cues.crowd.bed[0];             // the real murmur has taken over
  assert.equal(beds.length, 2);
  for (const b of beds) assert.ok(b.buf === 'crowd.mp3' && b.loop && b.from === at && b.to === at + len);
  for (const kind of ['middle', 'block', 'edge']) {
    let was = null;
    for (let i = 0; i < 60; i++) {
      SND.bat(kind, i / 59);
      const s = started.splice(0);
      assert.equal(s.length, 1);
      assert.ok(s[0].buf === 'hits.wav' && inside(s[0], cues.hits[kind]), kind);
      if (cues.hits[kind].length > 1) assert.notEqual(s[0].at, was);          // never the same one twice running
      was = s[0].at;
    }
  }
  for (const [what, kinds] of Object.entries({ooh: ['ooh'], rise: ['rise'], appeal: ['cheer'], clap: ['clap', 'cheer'], cheer: ['cheer', 'clap'], roar: ['roar', 'cheer', 'horns']})) {
    SND.crowd(0.8, 2, what);
    const s = started.splice(0);
    assert.ok(s.length >= 2, what);
    for (const x of s) assert.ok(x.buf === 'crowd.mp3' && kinds.some(k => inside(x, cues.crowd[k])), what);
  }
  SND.crowd(1, 2.4); assert.ok(started.splice(0).some(x => inside(x, cues.crowd.roar)));       // a wicket
  SND.crowd(0.6, 2.2); assert.ok(!started.splice(0).some(x => inside(x, cues.crowd.roar)));    // a four
  SND.set(false); SND.bat('middle', 1); SND.crowd(1, 2);
  assert.equal(started.length, 0);

  const off = make(false);                                                  // the files cannot be had
  off.SND.wake(); await settle();
  off.SND.ambient(true); off.SND.bat('middle', 1); off.SND.bat('edge', 1); off.SND.crowd(1, 2);
  assert.ok(off.started.length > 10 && off.tones.length > 3 && off.started.every(s => s.buf === 'made'));
  console.log('sounds.js: ok');
})().catch(e => { console.error(e); process.exit(1); });
