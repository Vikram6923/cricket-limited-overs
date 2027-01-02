/* Play shots yourself, in 3D (docs/physics_play_research.md, design B: the engine decides, the shot tilts the odds,
   the physics shows it). The person faces the ball from behind the striker and swipes at it (finger or mouse; keys
   too). How well the swipe is timed and aimed becomes a shot quality q in [-1, 1] and an intent (leave, block,
   ground, loft), and where the ball met the bat (off the middle, an edge, or missed: meet, design C); captain.js
   sends them with the ball's answer; the engine sets that ball's bars from the intent, moves the odds by q
   (engine/situation.py: SHOT_BARS, with_shot) and rolls the ball given the contact (engine/ballmodel.py). This
   file then shows what the engine decided, with a flight worked out to fit it (webui/ballphys.js).

   The delivery (line, length, pace, swing, turn, release) is drawn here from the bowler's kind, the phase (the
   length, line and pace from Hawk-Eye tracking: hawkeye.js), the ball's age (swing: ballphys.js) and the pitch (the engine's conditions for the match, worn by the innings),
   seeded by the question, so it is the same on a replay of the page; the engine does not see it. After the bat,
   the fielders chase with a reaction time, a sprinter's acceleration and a dive, and throw; the ball's path is
   chosen so that the fielder who would really get there makes the engine's result happen (plan; section 9.8).
   The people (joints, IK, the run cycle, the bowling action, the batter's stance and stride): b3body.js.
   Sounds: b3sound.js. Three.js (MIT) is vendored in webui/vendor/three and loaded only when this view is first
   opened. */
'use strict';

const BAT3D = (() => {
  let T = null, LDR = null, GEAR = null, loading = null, S = null;
  const OFFSET_KEY = 'bat3d.offset', LOFT_KEY = 'bat3d.loft', LEVEL_KEY = 'bat3d.level';
  // the ball, and how a shot at it is judged (b3ball.js): drawn and judged there, without the scene
  const {rng, U, pickW, clamp, lerp, angDist, D2R, LEVELS, LEAD, makeDelivery, contactAt, judge, meet, BALLS, ballsFor, aimFor, bowlBall, MISS, TOE} = B3BALL;
  // the painted textures (b3paint.js): the grass, the pitch, the skies, the crowd, the wall, the boards, the ball, the
  // kit's lettering, the bat's stickers
  const {BATS, grassBump, bladeTex, SQUARE, squareTex, canvasTex, speckle, blotches, grassTex, pitchTex, skyTex, skyNightTex, glowTex, trailTex, crowdTex, wallTex, boardTex, ballTex, kitTex, batTex} = B3PAINT;
  const levelOf = () => { try { const v = localStorage.getItem(LEVEL_KEY); return LEVELS[v] ? v : 'normal'; } catch (e) { return 'normal'; } };
  let NEXT = null;                   // bowls the next ball (captain.js: onNext), for a tap on the view between balls
  const SLOW = 0.07;                 // the time scale at contact while the engine's answer is on its way
  const SCREEN = {z: BP.CENTRE_Z - BP.ROPE - 6, half: 7.8, top: 7.05};   // the sight screen behind the bowler: its face, half its width, its top (m)
  const TRAIL_N = 160, TRAIL_LIFE = 1.4, TRAIL_GAP = 0.35;   // a struck ball's trail: points kept, s for each to fade, m between points
  const LEN_WORD = {yorker: 'Yorker', full: 'Full', good: 'Good length', short: 'Short'};
  const lsGetN = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : +v; } catch (e) { return d; } };
  const lsPut = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) { /* private window */ } };
  const lsDel = k => { try { localStorage.removeItem(k); } catch (e) { /* private window */ } };
  /* the timing offset (ms, + for swipes that come late): the person's own, measured (calibrate) or set, else the
     screen's own delay. A ball drawn at a frame's time is on the screen a frame or two later: the frame being drawn,
     then shown at the next refresh, with the browser's compositing between. So until it is measured, the offset is
     1.5 frames at the rate the view is really drawing (S.frameMs): 25 ms at 60 a second, 50 at 30, so a slow phone's
     first match is as fair as a fast laptop's. (A measured offset already holds this delay: calibrate times the
     swipes against a dot drawn the same way.) None outside a page (the tests). */
  const autoOffset = () => (S && typeof window !== 'undefined' ? clamp(Math.round(1.5 * (S.frameMs || 1000 / 60)), 10, 60) : 0);
  const offsetSet = () => { try { return localStorage.getItem(OFFSET_KEY) !== null; } catch (e) { return false; } };
  const timingOffset = () => (offsetSet() ? lsGetN(OFFSET_KEY, 0) : autoOffset());
  /* the frame interval as drawn (the median of the last 60, refreshed every 15; a stall over 250 ms is not a frame) */
  // (a lesson of the tutorial is played with the easy window, whatever the level chosen for matches)
  B3BALL.setTiming({offset: () => timingOffset(), level: () => (S && S.q && S.q.lesson ? 'easy' : levelOf())});
  function noteFrame(now) {
    const dt = now - (S.frameAt || 0); S.frameAt = now;
    if (dt <= 0 || dt > 250) return;
    const F = S.frames || (S.frames = []);
    F.push(dt); if (F.length > 60) F.shift();
    if (F.length >= 15 && (S.frameN = (S.frameN || 0) + 1) % 15 === 0) S.frameMs = [...F].sort((a, b) => a - b)[F.length >> 1];
  }

  /* only whether the browser knows WebGL 2: making a context to find out held the page up for a third of a second.
     Where it is switched off all the same, the view's own fails and the page goes on in 2D (captain.js: B3_FAILED). */
  const supported = () => typeof WebGL2RenderingContext !== 'undefined';
  function load() {
    if (loading) return loading;
    // three.js, and the people's body (b3model.bin: research doc 9.13); without the body they are the shaped figures.
    // The motion-capture moves (b3moves.json) and bowling actions (b3bowl.json, only where the game's owner has
    // added the pack: see the README) too: without them the moves are the coded ones.
    const json = u => fetch(u).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const add = f => import('/ui/vendor/three/addons/' + f);
    // and three.js's loaders for the real sky and the surfaces' relief (loadSurfaces)
    const ldr = Promise.all(['loaders/KTX2Loader.js', 'loaders/HDRLoader.js'].map(add)).then(ms => Object.assign({}, ...ms)).catch(() => null);
    // and the gear modelled in Blender (b3gear.bin, scripts/build_gear.py: gearParts); without it the gear is the
    // shapes made here from spheres and cylinders
    const bin = u => fetch(u).then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    loading = Promise.all([import('/ui/vendor/three/three.module.js'), bin('/ui/b3model.bin'),
      json('/ui/b3moves.json'), json('/ui/b3bowl.json'), json('/ui/b3appeal.json'), ldr, bin('/ui/b3gear.bin'), bin('/ui/athletes.bin'), bin('/ui/b3tailor.bin'), bin('/ui/match-kit.bin'), bin('/ui/b3heads.bin'),
      B3PAINT.loadStadiumArt()]).then(([m, body, mv, bw, av, l, gear, kit, tailoring, matchKit, heads]) => {
      T = m; LDR = l; B3BODY.init(m); B3PAINT.init(m); B3BODY.moves(mv, bw, av);
      try { GEAR = gear && gearParts(gear); } catch (e) { GEAR = null; }
      try { B3PRO?.load(m,kit,tailoring && matchKit); } catch (err) { console.warn('Match kit unavailable', err); }
      try { B3TAILOR?.load(m,tailoring); } catch (err) { console.warn('Close mesh unavailable',err); }
      if (body) try { return B3BODY.model(body,heads).ready; } catch (e) { /* the shaped figures, then */ }
    }).catch(err => { loading = null; throw err; });
    return loading;
  }

  /* the gear's models (b3gear.bin, written by scripts/build_gear.py): "B3G1", the header's length, the header (JSON:
     each part's vertex and index counts, its scale and where its blocks start), then each part's positions (int16,
     times its scale), normals (int8), the blade's UVs (float32) and its triangles (uint16). A geometry per part;
     userData.o is the point it is placed at (the middle of the head ellipsoid it is fitted to). The pads are
     used only when the file has them (an older one may not). A skinned part (the gloves) also has its
     vertices' bones (the body's, b3model.bin's order) and weights, u8 x4 each. */
  function gearParts(buf) {
    const dv = new DataView(buf);
    if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== 'B3G1') return null;
    const n = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))), at = 8 + n, out = {};
    for (const [k, p] of Object.entries(head.parts)) {
      const q = new Int16Array(buf, at + p.pos, p.n * 3), nq = new Int8Array(buf, at + p.nrm, p.n * 3);
      const pos = new Float32Array(p.n * 3), nrm = new Float32Array(p.n * 3), s = p.s / 32767;
      for (let i = 0; i < pos.length; i++) { pos[i] = q[i] * s; nrm[i] = nq[i] / 127; }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pos, 3));
      g.setAttribute('normal', new T.BufferAttribute(nrm, 3));
      if (p.tex != null) g.setAttribute('uv', new T.BufferAttribute(new Float32Array(buf.slice(at + p.tex, at + p.tex + p.n * 8)), 2));
      if (p.jw != null) {
        const jw = new Uint8Array(buf, at + p.jw, p.n * 8), J = new Uint16Array(p.n * 4), Wt = new Float32Array(p.n * 4);
        for (let i = 0; i < p.n; i++) for (let k = 0; k < 4; k++) { J[4 * i + k] = jw[8 * i + k]; Wt[4 * i + k] = jw[8 * i + 4 + k] / 255; }
        g.setAttribute('skinIndex', new T.Uint16BufferAttribute(J, 4));
        g.setAttribute('skinWeight', new T.BufferAttribute(Wt, 4));
        if (p.nb != null) g.userData.nb = new Uint16Array(buf.slice(at + p.nb, at + p.nb + p.n * 2));   // B3BODY.fitGear
      }
      g.setIndex(new T.BufferAttribute(new Uint16Array(buf.slice(at + p.idx, at + p.idx + p.i * 2)), 1));
      g.computeBoundingSphere();
      g.name = k; g.userData.o = p.o;
      out[k] = g;
    }
    return out.helmet && out.cap && out.hat && out.bat_blade ? out : null;
  }

  /* ------------------------------------------------------------------ the scene */
  // Geometries and materials are made once and shared: the people are rebuilt for every ball, so nothing new is
  // allocated after the first few balls. Materials are physically based (MeshStandardMaterial) under ACES tone
  // mapping; the sun casts real shadows near the pitch when graphics are Sharp (contact shadows elsewhere, and in Fast).
  const GEO = {}, MAT = {};
  const geo = (k, f) => GEO[k] || (GEO[k] = f());
  /* the cache key of a material's options: a texture by its id, a vector or colour by its numbers. Not
     JSON.stringify: it calls a texture's own toJSON before any replacer sees it, which encodes the whole picture
     as a data URL (the kit's normal map: about 180 ms, for every player, every ball, just to find the material
     already made) */
  const optKey = o => Object.entries(o).map(([k, v]) => k + ':' + (v && v.isTexture ? v.uuid : v && v.toArray ? v.toArray().join(',') : String(v))).join(';');
  function mat(c, o = {}) {
    const k = c + '|' + optKey(o);
    // cloth's sheen (the soft rim light on fabric), a helmet's clear coat need the
    // physical material
    const M = o.sheen || o.clearcoat ? T.MeshPhysicalMaterial : T.MeshStandardMaterial;
    return MAT[k] || (MAT[k] = new M({color: c, roughness: 0.8, metalness: 0, ...o}));
  }
  const CLOTH = {sheen: 0.4, sheenRoughness: 0.7, sheenColor: '#ffffff'};
  /* the light all round (image-based lighting): a small HDR picture of everything a point on the field sees, the sky
     overhead, the stands round the horizon and the grass below, by day or under the floodlights (four bright lamps
     about 23 degrees up, so a helmet or the ball shows them). three.js blurs it (PMREM) into the soft light from every
     direction and the reflections in glossy things; the hemisphere light was a crude stand-in for this. The sun is
     not in it (the sun's own light does that, with its shadows). Laid out as three.js reads an equirectangular map:
     row 0 is straight down, u = 0.5 looks along +x. By day the sky part is the real sky's (sky: sky_env.hdr, its
     sun taken out and its strength matched to the drawn one's: scripts/build_surfaces.py) when it has loaded. */
  function envMap(night, sky) {
    const sd = sky && sky.image && sky.image.data, sw = sd ? sky.image.width : 0, sh = sd ? sky.image.height : 0;
    const W = 256, H = 128, px = new Float32Array(W * H * 4);
    const floods = [0, 1, 2, 3].map(k => { const a = (45 + 90 * k) * D2R, rr = BP.ROPE + 70; return new T.Vector3(Math.sin(a) * rr, 60, -Math.cos(a) * rr).normalize(); });
    const d = new T.Vector3(), mix = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k);
    for (let j = 0; j < H; j++) {
      const el = ((j + 0.5) / H - 0.5) * Math.PI, y = Math.sin(el), c = Math.cos(el);
      for (let i = 0; i < W; i++) {
        const az = ((i + 0.5) / W - 0.5) * 2 * Math.PI; d.set(Math.cos(az) * c, y, Math.sin(az) * c);
        let col;
        if (y < 0) col = night ? [0.02, 0.05, 0.018] : [0.06, 0.13, 0.04];                       // the lit grass
        else if (el < 15 * D2R) col = night ? [0.012, 0.013, 0.018] : mix([0.10, 0.10, 0.11], [0.22, 0.24, 0.27], el / (15 * D2R));   // the stands
        else { const k = (el - 15 * D2R) / (75 * D2R);                                            // the sky
          if (night) col = mix([0.03, 0.04, 0.07], [0.002, 0.003, 0.008], Math.sqrt(k));
          else if (sd) {                                      // the real sky's pixel there (its rows run top down)
            const o = 4 * (Math.min(sh - 1, Math.floor((0.5 - el / Math.PI) * sh)) * sw + Math.min(sw - 1, Math.floor((i + 0.5) / W * sw)));
            col = [sd[o], sd[o + 1], sd[o + 2]];
          } else col = mix([0.80, 0.85, 0.90], [0.45, 0.58, 0.82], Math.sqrt(k)); }
        if (night) for (const f of floods) { const a = d.angleTo(f); if (a < 0.09) col = col.map(x => x + 40 * (1 - a / 0.09) ** 2); }
        px.set([col[0], col[1], col[2], 1], 4 * (j * W + i));
      }
    }
    const t = new T.DataTexture(px, W, H, T.RGBAFormat, T.FloatType);
    t.mapping = T.EquirectangularReflectionMapping; t.colorSpace = T.LinearSRGBColorSpace; t.needsUpdate = true;
    return t;
  }
  /* stars: sharp points a pixel or two across, fainter towards the glow of the horizon */
  function nightStars() {
    const r = rng('stars'), n = 700, pos = new Float32Array(3 * n), col = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const el = Math.asin(0.12 + 0.88 * r()), az = r() * 2 * Math.PI, b = (0.25 + 0.75 * r()) * Math.min(1, (el - 0.1) / 0.5);
      pos.set([580 * Math.cos(el) * Math.sin(az), 580 * Math.sin(el), BP.CENTRE_Z + 580 * Math.cos(el) * Math.cos(az)], 3 * i);
      col.set([b * 0.92, b * 0.95, b], 3 * i);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('color', new T.BufferAttribute(col, 3));
    const pts = new T.Points(g, new T.PointsMaterial({size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false, toneMapped: false}));
    pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 1;          // after the sky, which writes no depth
    return pts;
  }
  /* which ball this one is (the match's format, under lights or not) and how worn: the overs this ball has had, one
     from each end in a one-day game, a new one after 80 overs in a Test; a nets ball is a used one */
  function ballFor(q) {
    const st = q.state || {}, fmt = String(st.format || '').toLowerCase(), over = Math.max(0, (q.over || 1) - 1);
    const kind = fmt === 'test' ? (st.day_night ? 'pink' : 'red') : 'white';
    const ov = q.nets ? 12 : fmt === 'odi' ? over / 2 : fmt === 'test' ? st.ball_age ?? over % 80 : over;
    return {kind, wear: Math.round(8 * Math.min(1, Math.pow(ov / 40, 0.8))) / 8};
  }
  function setBall(q) {
    const {kind, wear} = ballFor(q), key = `${kind}|${wear}`, m = S.ballM.material;
    if (S.ballKey === key) return;
    S.ballKey = key;
    const B = (MAT.balls || (MAT.balls = {}))[key] || (MAT.balls[key] = ballTex(kind, wear));
    // Keep recent wear stages, releasing the three canvases and GPU maps together.
    const keys = Object.keys(MAT.balls);
    if (keys.length > 3) {
      const old = MAT.balls[keys[0]];
      for (const t of [old.map, old.bump, old.rough]) t.dispose();
      delete MAT.balls[keys[0]];
    }
    m.map = B.map; m.bumpMap = B.bump; m.bumpScale = 1.2; m.roughnessMap = B.rough; m.roughness = 1; m.emissive.copy(B.emissive);
    m.emissiveIntensity = kind === 'white' ? 4.5 : 2.5;
    m.needsUpdate = true;
  }
  /* LED stumps and bails, as in the professional game (the Zing wicket): a dark plastic stump with a frosted
     top that holds the lights, and frosted bails. Unlit until the wicket is broken; then the bails and the tops of
     the stumps flash red (zingStep), as the real ones do within a thousandth of a second of a bail coming off.
     Each end has its own lit material, so only the broken one flashes. */
  const LED_OFF = '#e2f2f1', LED_ON = '#3a0606';
  const BAIL_Y = BP.WICKET_H - .011;
  function stumpSet(z) {
    const g = new T.Group(), bails = [], posts = [];
    const led = new T.MeshStandardMaterial({color: LED_OFF, roughness: .24, emissive: '#ff200d', emissiveIntensity: 0});
    // Turned profiles in metres. UV height on the shaft follows the real
    // surface rather than the number of rings in a bevel.
    function turned(key,profile,segments){
      return geo(key,()=>{
        const shape=new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),segments);
        const uv=shape.attributes.uv, p=shape.attributes.position;
        const lo=profile[0][1], span=profile[profile.length-1][1]-lo;
        for(let i=0;i<uv.count;i++)uv.setY(i,(p.getY(i)-lo)/span);
        return shape;
      });
    }
    const shaft=turned('postShaft',[[0,0],[.018,0],[.019,.003],[.019,.493],[.018,.496],
      [.018,.499],[.019,.5],[.019,.529],[.018,.532],[0,.532]],20);
    const crown=turned('postCrown',[[0,.531],[.018,.531],[.019,.534],[.019,.669],
      [.0178,.671],[.0178,.675],[.019,.677],[.019,.704],[.017,.709],[.014,BP.STUMP_H],[0,BP.STUMP_H]],20);
    const barrel=turned('postBail',[[0,-.047],[.004,-.047],[.0045,-.033],[.009,-.032],
      [.011,-.029],[.011,-.026],[.009,-.025],[.009,-.023],[.011,-.022],
      [.011,.022],[.009,.023],[.009,.025],[.011,.026],[.011,.029],[.009,.032],
      [.0045,.033],[.004,.047],[0,.047]],16);
    if(!MAT.postFinish){
      const wrap=canvasTex(256,1024,(c,w,h)=>{
        c.fillStyle='#0c2745';c.fillRect(0,0,w,h);
        for(const y of [12,55,904,937]){
          c.fillStyle='#d9ac56';c.fillRect(0,y,w,10);
        }
        for(let i=0;i<7;i++){
          c.fillStyle=i%2?'#177381':'#19a8ae';
          c.fillRect(0,688+26*i,w,16);
        }
        for(const x of [0,128,256]){
          c.save();c.translate(x,370);c.rotate(-Math.PI/2);
          c.fillStyle='#fff6de';c.font='bold 81px Arial';c.textAlign='center';
          c.fillText('MERIDIAN',0,27,532);c.restore();
        }
      });
      MAT.postFinish=new T.MeshStandardMaterial({map:wrap,roughness:.34,metalness:.13});
    }
    for (const x of [-.095,0,.095]) {
      const post=new T.Group();post.position.set(x,0,z);
      const s=new T.Mesh(shaft,MAT.postFinish),t=new T.Mesh(crown,led);
      s.castShadow=t.castShadow=true;
      post.add(s,t);g.add(post);posts.push(post);
    }
    for (const x of [-.0475,.0475]) {
      const b=new T.Mesh(barrel,led);b.castShadow=true;
      b.rotation.z=Math.PI/2;b.position.set(x,BAIL_Y,z);
      b.userData.home=b.position.clone();g.add(b);bails.push(b);
    }
    // While intact all eight pieces stay rigid. Batch by finish and
    // switch back to individual objects only on the broken end.
    const batch = parts => {
      const mesh = merged(parts.map(o => {
        const copy = new T.Mesh(o.geometry.clone(),o.material);
        copy.position.copy(o.position);
        copy.quaternion.copy(o.quaternion);
        return copy;
      }));
      mesh.castShadow=true;
      g.add(mesh);
      return mesh;
    };
    const shafts=batch(posts.map(p=>new T.Mesh(shaft,MAT.postFinish).translateX(p.position.x).translateZ(z)));
    const lamps=batch([...posts.map(p=>new T.Mesh(crown,led).translateX(p.position.x).translateZ(z)),...bails]);
    function intact(on){
      shafts.visible=lamps.visible=on;
      for(const o of posts)o.visible=!on;
      for(const o of bails)o.visible=!on;
    }
    intact(true);
    // a red glow round the top of the stumps while they flash (most of it seen at night)
    const glow = new T.Sprite(new T.SpriteMaterial({map: glowTex(), color: '#ff2a1a', blending: T.AdditiveBlending, depthWrite: false, fog: false, transparent: true, opacity: 0}));
    glow.scale.set(1.1, 1.1, 1); glow.position.set(0, BP.STUMP_H - 0.08, z); glow.renderOrder = 2; g.add(glow);
    return {g, intact, fixed:[shafts,lamps], posts, bails, led, glow, litT: null};
  }
  function resetWickets(){
    for(const set of [S.near,S.far]){
      set.intact(true);
      for(const post of set.posts)post.rotation.set(0,0,0);
      for(const b of set.bails){
        b.position.copy(b.userData.home);
        b.rotation.set(0,0,Math.PI/2,'YXZ');
        b.userData.v=null;
      }
    }
  }
  /* broken wickets flash: on and off three times a second, for as long as the ball's play is shown */
  function zingStep() {
    for (const set of [S.near, S.far]) {
      if (set.litT === null) continue;
      set.litT = Math.max(0,S.postT-set.hitTime);
      const on = Math.floor(set.litT * 6) % 2 === 0;
      set.led.color.set(on ? LED_ON : LED_OFF);              // lit, the frosted plastic is all red light
      set.led.emissiveIntensity = on ? (S.night ? 1.6 : 2.2) : 0.15;
      set.glow.material.opacity = on ? (S.night ? 0.85 : 0.45) : 0;
    }
  }
  function zingOff() {
    for (const set of [S.near, S.far]) { set.litT = null; set.led.color.set(LED_OFF); set.led.emissiveIntensity = 0; set.glow.material.opacity = 0; }
  }
  const SKINS = ['#f1c7a5', '#e0ac85', '#c68c63', '#a96f4a', '#8a5536', '#5e3a24'];
  /* the kit's paint on the body's shirt and trousers (b3body.js: dress), drawn per pixel from where the pixel is
     on the body at rest (MakeHuman's pose: metres, facing +z, his left +x, the arms hanging out and down; measured
     on b3model.bin's shirt): the team's accent round the collar and the cuffs (the sleeve ends
     square to the arm, at 0.68|x| - 0.73y = -0.739), darker side panels, the name over the number on the back
     and a badge on the left of the chest (kitTex), and on the trousers a stripe down the outside of each leg. On
     top of the kit's own folds and seams. One material per player (his name and number), one program for all. */
  const PAINT_VS = ['varying vec3 vRest;\nvarying vec3 vRestN;\nvoid main() {', 'vRest = position; vRestN = normal;\n#include <begin_vertex>'];
  const SHIRT_FS = `
    vec3 kp = vRest, kn = normalize(vRestN), kc = diffuseColor.rgb;
    float kax = abs(kp.x);
    // Raglan insert, contrast piping and a tonal jacquard below the chest.
    float seam = kp.y + 0.74*kax;
    float panel = smoothstep(1.461,1.47,seam);
    kc = mix(kc, mix(kc*0.55,kAccent,0.37),panel);
    if (abs(seam-1.451)<0.006 || abs(seam-1.43)<0.003) kc = kAccent;
    if (kp.y<1.20) kc *= 0.93 + 0.07*cos(155.0*(kp.y-0.48*kax));
    bool karm = kax > 0.2 && kp.y > 1.2 && kp.y < 1.44 && 0.68 * kax - 0.73 * kp.y > -0.80;
    if (karm) {
      if (0.68 * kax - 0.73 * kp.y > -0.739 - 0.02) kc = kAccent;
    } else {
      // the neckline is near an ellipse round the neck (8.5 cm either side, 7.5 cm front and back of z 1.5 cm)
      float kcol = length(vec2(kp.x / 0.085, (kp.z - 0.015) / 0.075));
      if (kp.y > 1.38 && kcol < 1.22) kc = kAccent;
      else {
        if (kax > 0.11 && kp.y < 1.36) kc *= mix(1.0, 0.76, smoothstep(0.68, 0.88, abs(kn.x)));
        if (kn.z < -0.3 && kp.z < -0.02 && kax < 0.16 && kp.y > 1.1 && kp.y < 1.42) {
          vec4 kt = texture2D(kTex, vec2((0.5 - kp.x / 0.32) * 0.5, (kp.y - 1.1) / 0.32));
          kc = mix(kc, kText, kt.a);
        }
        vec2 kb = vec2((kp.x - 0.08) / 0.07 + 0.5, (kp.y - 1.345) / 0.07 + 0.5);
        if (kn.z > 0.3 && kp.z > 0.03 && kb.x > 0.0 && kb.x < 1.0 && kb.y > 0.0 && kb.y < 1.0) {
          vec4 kt = texture2D(kTex, vec2(0.5 + kb.x * 0.5, kb.y));
          kc = mix(kc, kt.rgb, kt.a);
        }
      }
    }
    diffuseColor.rgb = kc;`;
  // a Test's whites: plain, a line of the side's colour round the collar and the cuffs, the badge and the number
  const WHITES_FS = `
    vec3 kp = vRest, kn = normalize(vRestN), kc = diffuseColor.rgb;
    float kax = abs(kp.x);
    bool karm = kax > 0.2 && kp.y > 1.2 && kp.y < 1.44 && 0.68 * kax - 0.73 * kp.y > -0.80;
    if (karm) {
      float cuff = 0.68 * kax - 0.73 * kp.y;
      if (abs(cuff + 0.752) < 0.004) kc = kAccent;
    } else {
      float kcol = length(vec2(kp.x / 0.085, (kp.z - 0.015) / 0.075));
      if (kp.y > 1.375 && kcol < 1.24 && kcol > 1.15) kc = kAccent;
      if (kn.z < -0.3 && kp.z < -0.02 && kax < 0.16 && kp.y > 1.1 && kp.y < 1.42) {
        vec4 kt = texture2D(kTex, vec2((0.5 - kp.x / 0.32) * 0.5, (kp.y - 1.1) / 0.32));
        kc = mix(kc, kText, kt.a * 0.9);
      }
      vec2 kb = vec2((kp.x - 0.08) / 0.07 + 0.5, (kp.y - 1.345) / 0.07 + 0.5);
      if (kn.z > 0.3 && kp.z > 0.03 && kb.x > 0.0 && kb.x < 1.0 && kb.y > 0.0 && kb.y < 1.0) {
        vec4 kt = texture2D(kTex, vec2(0.5 + kb.x * 0.5, kb.y));
        kc = mix(kc, kt.rgb, kt.a);
      }
    }
    diffuseColor.rgb = kc;`;
  const LEGS_FS = `
    vec3 kn = normalize(vRestN);
    if (abs(vRest.x) > 0.06 && vRest.y > 0.12)
      diffuseColor.rgb = mix(diffuseColor.rgb, kAccent, smoothstep(0.93, 0.97, kn.x * sign(vRest.x)) * (1.0 - smoothstep(0.12, 0.2, abs(kn.z))));`;
  /* batting and keeping gloves on the body's hands (measured at rest on the left hand, the right mirrored: the wrist
     at (0.503, 1.062, 0.208), the hand running along d to the fingertips 0.2 m on, the back of the hand facing nb):
     a cuff in the team's colour with a white band over the wrist, padded rolls across the fingers, a leather palm */
  const GLOVE_FS = `
    vec3 kp = vec3(abs(vRest.x), vRest.y, vRest.z), kn = normalize(vRestN);
    kn.x *= sign(vRest.x);
    float ks = dot(kp - vec3(0.503, 1.062, 0.208), vec3(0.429, -0.474, 0.769));
    vec3 kc = diffuseColor.rgb;
    if (ks < 0.035) kc = (ks > 0.012 && ks < 0.02) ? vec3(0.95) : kAccent;
    else if (dot(kn, vec3(0.747, 0.665, -0.007)) < -0.35) kc = vec3(0.62, 0.58, 0.52);
    else if (ks > 0.1) kc *= 0.8 + 0.2 * sqrt(abs(sin((ks - 0.1) / 0.019 * 3.14159)));
    diffuseColor.rgb = kc;`;
  /* a beard or stubble on the skin (measured at rest down the middle of the face: under the chin at y 1.49, the
     mouth 1.545, the nose's tip 1.57, the eyes 1.62; the face's front at z 0.15): over the chin and along the jaw,
     up the cheeks to the sideburns, and a moustache, not on the lips; kAccent is the hair's colour, kText.r how
     thick (stubble about 0.4, a full beard 0.9) */
  const BEARD_FS = `
    vec3 kp = vRest;
    float kax = abs(kp.x);
    if (kp.y > 1.465 && kp.y < 1.62 && kp.z > 0.0 && kax < 0.085) {
      // the cheek line runs from the corner of the mouth up to the sideburn, soft at every edge
      float ktop = mix(1.54, 1.6, smoothstep(0.02, 0.07, kax));
      float kw = (1.0 - smoothstep(ktop - 0.014, ktop, kp.y)) * smoothstep(0.0, 0.035, kp.z) * (1.0 - smoothstep(0.068, 0.082, kax));
      float kmo = (1.0 - smoothstep(0.022, 0.028, kax)) * smoothstep(1.548, 1.551, kp.y) * (1.0 - smoothstep(1.56, 1.564, kp.y)) * step(0.13, kp.z);
      float klip = (1.0 - smoothstep(0.018, 0.024, kax)) * smoothstep(1.535, 1.538, kp.y) * (1.0 - smoothstep(1.546, 1.549, kp.y)) * step(0.14, kp.z);
      float kg = 0.75 + 0.25 * fract(sin(dot(floor(kp * 900.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      diffuseColor.rgb = mix(diffuseColor.rgb, kAccent, clamp(max(kw, kmo) * (1.0 - klip), 0.0, 1.0) * kText.r * kg * smoothstep(1.465, 1.48, kp.y));
    }`;
  function paintMat(base, fs, U, key) {
    if (MAT[key]) return MAT[key];
    const m = base.clone();
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('void main() {', PAINT_VS[0]).replace('#include <begin_vertex>', PAINT_VS[1]);
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'uniform sampler2D kFront; uniform vec3 kAccent, kText;\nuniform sampler2D kTex;\nvarying vec3 vRest;\nvarying vec3 vRestN;\nvoid main() {')
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + fs);
    };
    m.customProgramCacheKey = () => 'b3paint' + (fs === WHITES_FS ? 'w' : U.kFront ? 'pro' : fs === SHIRT_FS ? 's' : fs === GLOVE_FS ? 'g' : fs === BEARD_FS ? 'b' : 'l');
    return (MAT[key] = m);
  }
  function shirtMat(base, K, accent) {
    const U = {kAccent: {value: new T.Color(accent)}, kText: {value: new T.Color(K.text || '#ffffff')},
      kTex: {value: kitTex(K.name || '', K.num || '', K.short || '', K.text || '#ffffff', K.badge || '#' + base.color.getHexString())}};
    if (K.whites) {
      const m = paintMat(base, WHITES_FS, U, 'whites|' + base.uuid + [accent, K.text, K.name, K.num, K.short, K.badge].join('|'));
      m.userData.whites = true;
      return m;
    }
    if (K.pro) {
      const team = K.short || (K.pro === 'bat' ? 'COAST' : 'SUMMIT');
      const id = 'front|' + team + K.text;
      U.kFront = {value: MAT[id] || (MAT[id] = B3PRO.front(canvasTex,team,K.text || '#ffffff'))};
    }
    return paintMat(base, K.pro ? SHIRT_FS+B3PRO.shirt : SHIRT_FS, U, 'shirt|' + (K.pro || '') + base.uuid + [accent, K.text, K.name, K.num, K.short, K.badge].join('|'));
  }
  function gloveMat(base, accent) {
    return paintMat(base, GLOVE_FS, {kAccent: {value: new T.Color(accent)}, kText: {value: new T.Color()}, kTex: {value: null}}, 'glove|' + base.uuid + accent);
  }
  function legsMat(base, accent, whites) {
    const m = paintMat(base, LEGS_FS, {kAccent: {value: new T.Color(accent)}, kText: {value: new T.Color()}, kTex: {value: null}}, 'legs|' + base.uuid + accent);
    m.userData.whites = !!whites;                          // (b3tailor.js: how the close body is cut)
    return m;
  }
  /* a figure with joints (b3body.js poses it): a pelvis (it turns) with the legs on hip joints (thigh; knee: shin,
     pad; ankle: shoe), a spine (it leans, twists and bends) with the shaped torso, the neck, a head (it turns to the
     ball) with a helmet, cap or hat, and the arms on shoulder joints (sleeve; elbow: forearm; hand: glove or hand).
     The sizes are b3body.js's L. Feet at the origin, facing +z, the left side towards +x. */
  // Glove shells, palms, cuffs and bands share one skeleton, opaque
  // finish and shadow policy. Keep the lining separate (no shadow).
  // The keeper's two gloves share a skeleton and material. Keep contact
  // uniforms separate from the batters, including on the distant mesh.
  function keeperLeather(source, detail) {
    const key='keeperLeather'+detail;
    if (MAT[key]) return MAT[key];
    const material=MAT[key]=source.clone();
    const compile=source.onBeforeCompile;
    const hit=MAT.keeperHit ||= {ball:new T.Vector4(), chest:new T.Vector4(),
      waist:new T.Vector4(), left:new T.Vector4(), right:new T.Vector4(),
      leftEnd:new T.Vector4(), rightEnd:new T.Vector4()};
    material.onBeforeCompile=function(sh,renderer) {
      compile.call(this,sh,renderer);
      for (const [name,value] of Object.entries(hit)) sh.uniforms['contact_'+name]={value};
      sh.vertexShader=`
        uniform vec4 contact_ball,contact_chest,contact_waist,contact_left,contact_right,contact_leftEnd,contact_rightEnd;
        vec3 clearLeather(vec3 p, vec4 sphere) {
          vec3 d=p-sphere.xyz;
          float r2=dot(d,d);
          if (r2>=sphere.w*sphere.w) return p;
          return sphere.xyz+(r2<1e-10 ? vec3(0.,sphere.w,0.) : d*(sphere.w*inversesqrt(r2)));
        }
        vec3 clearPad(vec3 p, vec4 top, vec4 bottom) {
          vec3 axis=bottom.xyz-top.xyz;
          float t=clamp(dot(p-top.xyz,axis)/max(dot(axis,axis),1e-8),0.,1.);
          return clearLeather(p,mix(top,bottom,t));
        }
      `+sh.vertexShader.replace('#include <project_vertex>',`
        vec3 leather=(modelMatrix*vec4(transformed,1.)).xyz;
        leather=clearLeather(leather,contact_waist);
        leather=clearLeather(leather,contact_chest);
        leather=clearPad(leather,contact_left,contact_leftEnd);
        leather=clearPad(leather,contact_right,contact_rightEnd);
        leather=clearLeather(leather,contact_ball);
        leather.y=max(leather.y,.002);
        transformed=(bindMatrixInverse*vec4(leather,1.)).xyz;
        #include <project_vertex>
      `);
    };
    material.customProgramCacheKey=()=>key;
    return material;
  }

  function gloveBatch(f,parts) {
    const shell=parts[0], original=shell.geometry;
    const full=new T.BufferGeometry(), indices=[], colors=[], rough=[];
    let offset=0;
    for(const {geometry:g,material:m} of parts){
      for(const i of g.index.array)indices.push(i+offset);
      for(let i=0;i<g.attributes.position.count;i++){
        colors.push(m.color.r,m.color.g,m.color.b);rough.push(m.roughness);
      }
      offset+=g.attributes.position.count;
    }
    for(const [key,a] of Object.entries(original.attributes)){
      const data=new a.array.constructor(offset*a.itemSize);
      let start=0;
      for(const {geometry:g} of parts){
        const src=g.attributes[key].array;
        data.set(src,start);start+=src.length;
      }
      full.setAttribute(key,new T.BufferAttribute(data,a.itemSize,a.normalized));
    }
    full.setIndex(indices);
    full.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    full.setAttribute('finish',new T.Float32BufferAttribute(rough,1));
    full.userData.fitted=true;
    if(!MAT.gloveBatch){
      const m=MAT.gloveBatch=new T.MeshStandardMaterial({vertexColors:true});
      m.onBeforeCompile=sh=>{
        sh.vertexShader='attribute float finish; varying float vFinish;\n'+sh.vertexShader.replace('void main() {','void main() { vFinish=finish;');
        sh.fragmentShader='varying float vFinish;\n'+sh.fragmentShader.replace('#include <roughnessmap_fragment>','float roughnessFactor=vFinish;');
      };
      m.customProgramCacheKey=()=>'matchGlove';
    }
    for(const part of parts.slice(1)){
      part.removeFromParent();
      if(part.geometry.userData.fitted)part.geometry.dispose();
    }
    const nearMat=f.keeperPads ? keeperLeather(MAT.gloveBatch,'full') : MAT.gloveBatch;
    const farMat=f.keeperPads ? keeperLeather(shell.material,'far') : shell.material;
    (f.equipment ||= []).push({o:shell,full,low:reducedGear(original),original,farMat,nearMat});
    // registerGear uses the body proxy for all skinned accessories.
    shell.castShadow=false;
    shell.geometry=full;shell.material=nearMat;
    B3BODY.cullRound(shell);
    B3BODY.work.batches+=parts.length-1;
  }
  function person(shirt, opt = {}) {
    const f = B3BODY.rig(), {g, pelvis, spine, head} = f;
    // his skin's tone, and his look on the body (b3body.js: look): the skin's picture tinted to the tone, the hair's
    // colour, the shape of his body and face. From his appearance record when the game sends one (opt.look:
    // engine/look.py, the same every match and what a player creator sets); else drawn from the seed (the same each
    // time for the same seed), the umpires older
    const L = opt.look && opt.look.v ? opt.look : null;
    const pro = typeof B3PRO !== 'undefined' && B3PRO?.ready && opt.pro;
    const tone = (L && L.skin) || opt.skin || SKINS[Math.floor(rng(opt.seed || shirt)() * SKINS.length)];
    const lk = B3BODY.look(rng(String(opt.seed || shirt) + ':look'), tone, {old: opt.hat ? 0.3 : undefined, rec: L});
    const batter = pro==='bat' || pro==='ns';
    const official = pro==='ump';
    if (pro) {
      lk.keys.matchFit = 1;
      if(!official) lk.keys.athleticFit = 1;
      // Independent of team, batting order, lighting and the match RNG.
      const signature=L?.keys ? Object.entries(L.keys).sort(([a],[b])=>a<b?-1:a>b?1:0) : opt.seed || shirt;
      const identity=rng(JSON.stringify(signature)+':portrait');
      lk.keys.profile=1+Math.floor(identity()*6);
      lk.keys.asymmetry=identity()*2-1;
      f.features=new T.Vector4(identity(),identity(),identity(),lk.keys.old || 0);
      // First detailed portrait: the close-cropped third head, without headgear.
      if (lk.keys.profile===3 && f.features.y<.36 && !opt.helmet && !opt.cap && !opt.hat)
        lk.keys.portraitFit=1;
      lk.keys.slack = opt.pads ? 0.35 : 1;       // (under the pads' straps they are held in)
      if (!L && !official) lk.keys.muscle = Math.max(lk.keys.muscle || 0, pro==='bat' ? .83 : .68);
    }
    if (opt.helmet || opt.cap || opt.hat) lk.keys['hair-flat'] = 1;   // the hair pressed down under it
    const skin0 = lk.skin ? (MAT['skin' + tone] || (MAT['skin' + tone] = new T.MeshStandardMaterial({map: lk.skin, color: lk.tint, roughness: 0.6})))
      : mat(tone, {roughness: 0.65});
    // about half have stubble or a beard; about a third of those without a helmet wear sunglasses by day
    const rf = rng(String(opt.seed || shirt) + ':face');
    const featured = pro==='bat' || pro==='bowl';
    const beard = featured && !L ? (pro==='bowl' ? .63 : .84) : L ? Math.round((+L.beard || 0) * 10) / 10 : rf() < 0.45 ? Math.round((0.35 + 0.55 * rf()) * 10) / 10 : 0;
    const shades = opt.shades !== false && (!featured || L) && !opt.helmet && !(S && S.night) && (L ? !!L.shades : rf() < 0.35);
    // the beard in his hair's colour, a shade darker
    const bc = L && L.hair ? '#' + new T.Color(L.hair).multiplyScalar(0.8).getHexString() : '#17120e';
    if(pro) f.whiskers={density:beard,colour:bc};
    const skin = beard ? paintMat(skin0, BEARD_FS, {kAccent: {value: new T.Color(bc)}, kText: {value: new T.Color(beard, 0, 0)}, kTex: {value: null}},
      'beard|' + skin0.uuid + beard + bc) : skin0;
    const cloth = mat(shirt), legs = mat(opt.legs || shirt), shoe = mat('#b2b2af', {roughness: 0.9});
    const put = (parent, gm, m, x, y, z) => { const o = new T.Mesh(gm, m); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o; };
    // the body (b3body.js: dress), coloured for the kit; the shaped figure's own parts only without it
    // trousers in the team's colour a shade darker than the shirt, so the kit does not read as one piece
    const dark = c => '#' + new T.Color(c).multiplyScalar(0.78).getHexString();
    const gAcc = (opt.kit && opt.kit.badge) || opt.legs || shirt;
    // his gear's variants (the record's gear: engine/look.py GEAR; std for an id the view does not know): the
    // gloves' cuff and band, the pads' straps, the helmet's grille
    const GV = (L && L.gear) || {};
    const cuffC = {black: '#1d1f24', white: '#f4f4f4'}[GV.gloves] || gAcc, bandC = GV.gloves === 'white' ? gAcc : '#f4f4f4';
    const strapC = {black: '#22252b', team: gAcc}[GV.pads] || '#d8dade';
    const glove = opt.gloves ? gloveMat(mat(opt.gloves, {roughness: 0.7}), cuffC) : null;
    // the gloves modelled in Blender (b3gear.bin: glove... for the batters, kglove... for the keeper: thicker, a
    // padded palm and a web from the thumb), skinned to the body's hand bones; the body's own hands are then not
    // drawn under them. Without them (an older file) the hands are painted and made bigger.
    const gk = opt.keeper ? 'kglove' : 'glove', gloves3 = !!(glove && GEAR && GEAR[gk]);
    // the shirt and trousers have the kit's folds and seams (b3body.js: kit); the shoes are the body's own
    // his shirt number and the name on his back from his record (engine/look.py: kit), else the side's made ones
    const LK = (L && L.kit) || {};
    const K = opt.kit ? {...opt.kit, ...(LK.number != null ? {num: LK.number} : {}), ...(LK.name != null ? {name: LK.name} : {})} : {};
    if (pro) {
      K.pro = pro;
      if (official) {
        K.accent='#263443'; K.short='OFFICIAL'; K.text='#243349';
      } else if (!K.short) {
        K.accent = batter ? '#29bce7' : '#094636';
        K.short = batter ? 'COAST' : 'SUMMIT';
        K.text = batter ? '#f4fbff' : '#112f2d';
      }
    }
    const fold = B3BODY.kit();
    // painted with the side's accent, and with his name and number when he has a kit (shirtMat, legsMat)
    const legC = opt.legs && opt.legs !== shirt ? opt.legs : dark(shirt), acc = K.accent || dark(legC);
    // two-sided: there is no body under the clothes, so where the cloth stretches open (an armpit with the arms up)
    // the inside of the far side shows, not the ground through it
    const shirtM = mat(shirt, {roughness: 0.75, ...CLOTH, ...fold, side: T.DoubleSide}), legsM = mat(legC, {roughness: 0.85, ...CLOTH, ...fold, side: T.DoubleSide});
    const body = B3BODY.dress(f, {shirt: opt.kit ? shirtMat(shirtM, K, acc) : shirtM, trousers: opt.kit ? legsMat(legsM, K.whites ? legC : acc, K.whites) : legsM, skin,
      hand: gloves3 ? (MAT.hidden || (MAT.hidden = new T.MeshBasicMaterial({visible: false}))) : glove || skin}, lk);
    // his height from his record: the whole figure scaled to it from what his shape keys made (within 0.9 to 1.12,
    // so a figure's moves and reach stay in range)
    if (body && pro) {
      const shirtData=f.body.mesh.material[0].userData;
      shirtData.official=official;
      shirtData.trimColour=K.whites?new T.Color(shirt):new T.Color(acc).multiplyScalar(official?1:.52);
      f.faceRole=pro;
      f.actorKey=opt.actorKey || pro;
      B3PRO.trim(f,'uniform',g);
    }
    if (body && L && L.height) g.scale.setScalar(Math.min(1.12, Math.max(0.9, L.height / B3BODY.stature(f))));
    // painted gloves are the body's own hands in the glove's colour, a little bigger (a keeper's much bigger); the
    // modelled ones are their own size
    if (body && glove) for (const b of f.body.bones) if (/^hand_[lr]$/.test(b.name)) b.scale.setScalar(gloves3 ? 1 : opt.keeper ? 1.35 : 1.15);
    if (body && gloves3) {
      // the leather over the backs and the rolls, a grey leather palm, the cuff in the side's colour with a white band
      // (the keeper's palm and web a darker, grippy leather)
      const GM = {'': mat(opt.gloves, {roughness: pro ? 0.48 : 0.62}), _palm: mat(opt.keeper ? '#6f6a63' : '#a59d90', {roughness: 0.9}),
        _cuff: mat(cuffC, {roughness: 0.75}), _band: mat(pro && !GV.gloves ? acc : bandC, {roughness: 0.7}), _lining: mat('#2b2b2b', {roughness: 0.9})};
      const opaque=[];
      for (const [k, m] of Object.entries(GM)) {
        if (!GEAR[gk + k]) continue;
        const sm = new T.SkinnedMesh(B3BODY.fitGear(f, GEAR[gk + k]), m);
        sm.bind(f.body.mesh.skeleton, new T.Matrix4());
        sm.castShadow = k !== '_lining'; B3BODY.cullRound(sm);
        f.g.add(sm);
        if(sm.castShadow)opaque.push(sm);
      }
      if(opaque.length>1)f.gloveParts=opaque;
    }
    // a batter's forearm guard (the record's gear.arm_guard: b3gear.bin, arm_guard_l/_r), on his front arm: the
    // left for a right-hander. A white moulded plate with dark straps, skinned to the body's forearm.
    const side = opt.armSide || ((L && L.bat_style) === 'left' ? 'r' : 'l');
    if (body && GV.arm_guard === 'std' && opt.pads && !opt.keeper && GEAR && GEAR['arm_guard_' + side]) {
      for (const [k, m] of [['', mat('#e9e9e6', {roughness: 0.6})], ['_strap', mat('#24272d', {roughness: 0.85})]]) {
        const sm = new T.SkinnedMesh(B3BODY.fitGear(f, GEAR['arm_guard_' + side + k]), m);
        sm.bind(f.body.mesh.skeleton, new T.Matrix4());
        sm.castShadow = true; B3BODY.cullRound(sm);
        f.g.add(sm);
      }
    }
    // his bone scales (the record's bones: engine/look.py BONES): the shoulders' width moves the shoulder joints
    // out from the spine (the arms' IK starts there; the body's upper arms follow them), the head's size scales its
    // bone (with what is on it); the limbs keep the rig's lengths, which every move is fitted to
    const BN = (L && L.bones) || {};
    if (BN.clavicle) for (const k of ['L', 'R']) f['sh' + k].position.x = B3BODY.L.shW * (k === 'L' ? 1 : -1) * Math.min(1.08, Math.max(0.92, +BN.clavicle));
    if (body && BN.Head) { const hb = f.body.bones.find(b => b.name === 'Head'); if (hb) hb.scale.setScalar(Math.min(1.06, Math.max(0.94, +BN.Head))); }
    // the fingers: round the bat's handle for the batters, half closed in the keeper's gloves and on the ball in the
    // bowler's hand, at rest for everyone else
    if (body) B3BODY.grip(f, opt.grip ?? (opt.keeper ? 0.6 : opt.gloves ? 1 : 0.5), opt.grip ?? (opt.gloves && !opt.keeper ? 1.2 : 0.4));
    const part = body ? () => null : put;
    part(pelvis, geo('hips', () => new T.CapsuleGeometry(0.115, 0.1, 4, 12)), legs, 0, 0.02, 0)?.rotation.set(0, 0, Math.PI / 2);
    for (const k of ['L', 'R']) {
      part(f['hip' + k], geo('thigh', () => new T.CapsuleGeometry(0.078, 0.3, 4, 12)), legs, 0, -0.22, 0);
      const knee = f['knee' + k];
      part(knee, geo('shin', () => new T.CapsuleGeometry(0.06, 0.32, 4, 12)), legs, 0, -0.215, 0);
      if (opt.pads && GEAR && GEAR.pad) {
        // the modelled pads (b3gear.bin): rounded canes and knee rolls with thickness, lined inside, and straps
        const kp = opt.keeper ? 'kpad' : 'pad';
        const mount = new T.Group(), shell=GEAR[kp];
        knee.add(mount);
        if (!shell.boundingBox) shell.computeBoundingBox();
        (f.padMounts ||= []).push({mount,shell});
        if (opt.keeper) (f.keeperPads ||= []).push(mount);
        const face = put(mount, GEAR[kp], mat('#ffffff', {roughness: 0.55, ...relief('pad', 1 / 0.15, 1 / 0.15, 1.3)}), 0, 0, 0.012);
        if (pro) B3PRO.trim(f,'pad',face);
        put(mount, GEAR[kp + '_in'], mat('#e4e0d6', {roughness: 0.85}), 0, 0, 0.012).castShadow = false;
        put(mount, GEAR.pad_straps, mat(strapC, {roughness: 0.7}), 0, 0, 0.012);
      } else if (opt.pads) {
        put(knee, geo(opt.keeper ? 'kpad' : 'pad', () => padGeo(!!opt.keeper)), mat('#ffffff', {roughness: 0.55, vertexColors: true, side: T.DoubleSide, ...relief('pad', 1 / 0.15, 1 / 0.15, 1.3)}), 0, 0, 0.012);
        put(knee, geo('straps', strapGeo), mat(strapC, {roughness: 0.7}), 0, 0, 0.012);
      }
      part(f['ankle' + k], geo('shoe', () => new T.BoxGeometry(0.11, 0.07, 0.26)), shoe, 0, -0.035, 0.045);
    }
    const torso = part(spine, geo('torso', () => new T.LatheGeometry([[0, 0], [0.13, 0], [0.142, 0.08], [0.138, 0.2], [0.165, 0.34], [0.185, 0.44],
      [0.15, 0.51], [0.06, 0.55], [0, 0.55]].map(([x, y]) => new T.Vector2(x, y)), 18)), cloth, 0, 0.01, 0);
    if (torso) torso.scale.z = 0.7;
    part(spine, geo('neck', () => new T.CylinderGeometry(0.045, 0.05, 0.1, 10)), skin, 0, 0.6, 0);
    part(head, geo('head', () => new T.SphereGeometry(0.1, 20, 14)), skin, 0, 0, 0)?.scale.set(0.92, 1.05, 0.98);
    // what is on the head, fitted to the body's skull (b3body.js: headGroup; origin at the middle of the skull,
    // +z the way the face looks); on the old round head without the body
    const hg = (body && B3BODY.headGroup(f)) || head;
    if (pro) f.faceFrame=hg;
    const rim = (gm, m, x, y, z, rx = 0, sx = 1, sy = 1, sz = 1) => { const o = put(hg, gm, m, x, y, z); o.rotation.x = rx; o.scale.set(sx, sy, sz); return o; };
    if (opt.helmet) {
      // a batting helmet: the shell over the crown and down the back of the head, tilted so its front edge is above
      // the eyes; ear guards down to the jaw; the peak over the eyes; a grille of three bars in front of the face
      // (eyes, mouth, chin) with a bar down the middle and one each side into the ear guards
      const hm = mat(opt.helmet, {roughness: 0.72, side: T.DoubleSide}), metal = GV.helmet === 'black'
        ? mat('#26282c', {roughness: 0.6, metalness: 0.2}) : mat('#8b939c', {roughness: 0.5, metalness: 0.55});   // a black grille or steel
      // the shell and ear guards a little bigger on a bigger head (B3BODY.headFit), so the scalp stays inside
      const k = body ? Math.max(1, B3BODY.headFit(f, [0, 0.005, -0.008], [0.118 * 0.93, 0.118 * 0.92, 0.118]) * 1.02) : 1;
      if (GEAR) {
        // the modelled helmet (b3gear.bin): the shell with its ear guards and peak, the padding inside and round its
        // edge, and the steel grille, all scaled together about the middle of the head ellipsoid it is shaped to
        const o = GEAR.helmet.userData.o;
        const shell = rim(GEAR.helmet, hm, ...o, 0, k, k, k);
        if (pro) B3PRO.trim(f,'helmet',shell);
        rim(GEAR.helmet_pad, mat('#1d1f24', {roughness: 0.95}), ...o, 0, k, k, k).castShadow = false;
        rim(GEAR.helmet_grille, metal, ...o, 0, k, k, k);
      } else {
      rim(geo('shell', () => new T.SphereGeometry(0.118, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.57)), hm, 0, 0.005, -0.008, -0.4, 0.93 * k, 0.92 * k, k);
      for (const s of [1, -1]) {
        const ear = geo('ear' + s, () => new T.SphereGeometry(0.118, 10, 6, s > 0 ? Math.PI - 0.6 : -0.3, 0.9, Math.PI * 0.42, Math.PI * 0.3));
        rim(ear, hm, 0, 0.005, -0.008, 0, 0.93 * k, 0.92 * k, k);
        rim(geo('strut', () => new T.CylinderGeometry(0.005, 0.005, 0.1, 6)), metal, s * 0.105, -0.07, -0.02);
      }
      rim(geo('peak', () => new T.CylinderGeometry(0.17, 0.17, 0.007, 24, 1, false, -Math.PI / 2, Math.PI)), hm, 0, 0.036, 0, 0.14, 0.66, 1, 1);
      for (const [y, r] of [[-0.045, 0.15], [-0.085, 0.145], [-0.12, 0.13]])
        rim(geo('grille' + r, () => new T.TorusGeometry(r, 0.005, 5, 20, Math.PI)), metal, 0, y, -0.02, Math.PI / 2, 0.75, 1, 1);
      rim(geo('bar', () => new T.CylinderGeometry(0.005, 0.005, 0.08, 6)), metal, 0, -0.083, 0.118, 0.26);
      }
    } else if (opt.hat) {
      // the umpire's wide-brimmed hat, the brim at the forehead (the modelled one has a band round the crown)
      const hm = mat(opt.hat);
      if (GEAR) {
        rim(GEAR.hat, mat(opt.hat, {side: T.DoubleSide}), ...GEAR.hat.userData.o);
        rim(GEAR.hat_band, mat('#23262c', {roughness: 0.7}), ...GEAR.hat.userData.o);
      } else {
        rim(geo('brim', () => new T.CylinderGeometry(0.19, 0.19, 0.01, 28)), hm, 0, 0.025, -0.005, 0.05);
        rim(geo('crown', () => new T.CylinderGeometry(0.1, 0.108, 0.1, 22)), hm, 0, 0.075, -0.005, 0.05, 1, 1, 1.05);
      }
      if (body) B3BODY.capHair(f, 0.03, -0.05);
    } else if (opt.cap) {
      // a cap: the crown over the top of the head, its front edge on the forehead, and the bill over the eyes
      const hm = mat(opt.cap, {side: T.DoubleSide});
      // fitted to his head (B3BODY.headFit: a bigger skull, a bigger cap)
      const k = body ? Math.max(1, B3BODY.headFit(f, [0, -0.003, -0.01], [0.106 * 0.94, 0.106 * 0.94, 0.106 * 1.07]) * 1.03) : 1;
      if (GEAR) {
        // the modelled cap (b3gear.bin): six panels with their seams, the button on top and a curved bill, its
        // inside a shade darker
        const o = GEAR.cap.userData.o;
        const shell = rim(GEAR.cap, hm, ...o, 0, k, k, k);
        if (pro) B3PRO.trim(f,'cap',shell);
        rim(GEAR.cap_in, mat(dark(opt.cap)), ...o, 0, k, k, k).castShadow = false;
      } else {
      rim(geo('cap', () => new T.SphereGeometry(0.106, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2)), hm, 0, -0.003, -0.01, -0.1, 0.94 * k, 0.94 * k, 1.07 * k);
      rim(geo('visor', () => new T.CylinderGeometry(0.165, 0.165, 0.008, 20, 1, false, -Math.PI / 2, Math.PI)), hm, 0, 0.02, 0, 0.15, 0.6 * k, 1, k);
      }
      // the hair only below the cap's edge (it tilts back 0.1 rad about its middle 1 cm back of the skull's)
      if (body) B3BODY.capHair(f, 0.002, 0.1);
    }
    if (shades && body) {
      // sunglasses: two dark lenses, a little wrapped, just in front of the eyes (7.1 cm forward of the skull's middle
      // and 1.6 cm below it; the eyes' fronts about 9 cm forward), a bar over them and arms back over the ears
      const lens = mat('#07090c', {roughness: 0.08, metalness: 0.4}), frame = mat('#15171a', {roughness: 0.35});
      for (const sx of [1, -1]) {
        const l = rim(geo('lens', () => new T.SphereGeometry(0.03, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2)), lens, sx * 0.032, -0.016, 0.097, Math.PI / 2, 0.92, 0.22, 0.66);
        l.rotation.z = sx * -0.15; l.castShadow = false;
        // the arm from the lens's outer edge back along the temple to the ear, against the side of the head
        const a = rim(geo('arm', () => new T.BoxGeometry(0.004, 0.005, 0.1)), frame, sx * 0.071, -0.009, 0.045);
        a.rotation.y = sx * -0.16; a.castShadow = false;
      }
      rim(geo('bridge', () => new T.BoxGeometry(0.126, 0.006, 0.006)), frame, 0, -0.001, 0.099).castShadow = false;
    }
    for (const k of ['L', 'R']) {
      part(f['sh' + k], geo('upper', () => new T.CapsuleGeometry(0.046, 0.16, 4, 10)), skin, 0, -0.17, 0);
      part(f['sh' + k], geo('sleeve', () => new T.CapsuleGeometry(0.058, 0.13, 4, 10)), cloth, 0, -0.1, 0);
      part(f['el' + k], geo('forearm', () => new T.CapsuleGeometry(0.044, 0.18, 4, 10)), skin, 0, -0.13, 0);
      if (glove) part(f['h' + k], geo(opt.keeper ? 'kglove' : 'glove', () => opt.keeper ? new T.SphereGeometry(0.075, 12, 8) : new T.BoxGeometry(0.085, 0.11, 0.08)), glove, 0, -0.02, 0);
      else part(f['h' + k], geo('hand', () => new T.SphereGeometry(0.045, 10, 8)), skin, 0, -0.01, 0);
    }
    // at night: a long faint shadow away from each of the three towers that do not cast real ones (floodShadows)
    const flood = [0, 1, 2].map(() => { const m = new T.Mesh(geo('flood', floodGeo), floodMat()); m.visible = false; m.renderOrder = -1; g.add(m); return m; });
    return Object.assign(f, {flood});
  }
  /* a player's shadow from a floodlight 60 m up and about 120 m away: about 4 m long and half a metre wide on the
     ground, darkest at his feet and fading to nothing at the end */
  function floodGeo() {
    const g = new T.PlaneGeometry(0.55, 4.0);
    g.translate(0, 2.0, 0); g.rotateX(-Math.PI / 2); g.translate(0, 0.008, 0);
    return g;
  }
  function floodMat() {
    if (MAT.flood) return MAT.flood;
    const t = canvasTex(32, 128, (c, w, h) => {
      const gy = c.createLinearGradient(0, h, 0, 0);
      gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(0.07, 'rgba(0,0,0,1)'); gy.addColorStop(0.35, 'rgba(0,0,0,0.55)'); gy.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = gy; c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = 'destination-in';
      const gx = c.createLinearGradient(0, 0, w, 0);
      gx.addColorStop(0, 'rgba(0,0,0,0)'); gx.addColorStop(0.5, 'rgba(0,0,0,1)'); gx.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = gx; c.fillRect(0, 0, w, h);
    });
    return (MAT.flood = new T.MeshBasicMaterial({color: 0x000000, map: t, transparent: true, opacity: 0.45, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2}));
  }
  /* turn each player's floodlight shadows away from their towers (each frame at night: the players move and turn) */
  /* by day, where the sun casts no real shadow (Fast graphics, and away from the pitch in Sharp), the first of them is his sun shadow instead: away from the sun, as long as a 1.8 m man's
     (1.8 / tan of the sun's height: 1.5 m), a little wider; one draw with the rest (shadowBatch), so free */
  function floodShadows() {
    const on = S.night, tw = S.lit.towerXZ, sd = S.lit.sunDay;
    const sx = sd.x, sz = sd.z - BP.CENTRE_Z, sunTh = Math.atan2(sx, sz), sunLen = 1.8 * Math.hypot(sx, sz) / sd.y;
    const c=S.lit.clock;
    S.floodI.material.opacity = on ? (S.lit.ring?.055:S.lit.banks.length===6?.19:.26)*c.flood :
      .69*B3LIGHT.smooth(4,25,c.altitude);
    for (const k in S.figs) {
      const f = S.figs[k];
      if (!f.flood) continue;
      const p = f.g.position, shown = f.g.visible !== false;
      // A stationary player's shadow directions don't change when only
      // their bones move. Keep the three original floodlight projections.
      const old=f.lightPose ||= {};
      if(old.clock===c && old.shown===shown && old.hi===S.hi &&
         old.x===p.x && old.z===p.z && old.yaw===f.g.rotation.y)continue;
      old.clock=c;old.shown=shown;old.hi=S.hi;
      old.x=p.x;old.z=p.z;old.yaw=f.g.rotation.y;f.shadowNight=null;      // (shadowBatch: placed again)
      for (let i = 0; i < 3; i++) {
        const m = f.flood[i];
        if (!on) {                                    // by day: the sun's, on the first only
          m.visible = i === 0 && shown && !(S.hi && inShadow(p.x,p.z));
          if (m.visible) { m.rotation.y = sunTh - f.g.rotation.y; m.scale.set(1.15, 1, 1.35 * sunLen / 4); }   // (the strip fades out before its end: a third longer, to match Sharp's)
          continue;
        }
        m.visible = shown;
        if (!m.visible) continue;
        const length=1.8*Math.hypot(p.x-tw[i][0],p.z-tw[i][1])/tw[i][2];
        m.scale.set(S.lit.ring?1.65:1,1,Math.min(1.65,length/4));
        const th = Math.atan2(p.x - tw[i][0], p.z - tw[i][1]);
        m.rotation.y = th + Math.PI - f.g.rotation.y;
      }
      for(const m of f.flood)if(m.visible)m.updateMatrix();
    }
  }
  /* a batting pad, on the knee joint (its -y down the shin, +z forward): a shell round the front and sides of the
     leg from the instep to above the knee, made of vertical canes (bolsters) down the shin, a knee roll of three
     across, wings at the sides, flared over the foot; the grooves between the canes darker (vertex colours). A
     keeper's is shorter and lighter. */
  function padGeo(keeper) {
    const NT = 30, NY = 44, th0 = -2.0, th1 = 2.0, y0 = keeper ? -0.43 : -0.47, y1 = keeper ? 0.1 : 0.17;
    const pos = [], col = [], uv = [], idx = [];
    for (let j = 0; j <= NY; j++) {
      const y = y0 + (y1 - y0) * j / NY;
      const kneeK = Math.max(0, 1 - Math.abs(y - 0.01) / 0.085);                    // the knee roll
      let r = 0.074 + 0.012 * kneeK + (y < -0.36 ? 0.03 * ((-0.36 - y) / 0.11) ** 1.5 : 0) - (y > 0.1 ? 0.006 * (y - 0.1) / 0.07 : 0);
      // the edges smooth (no ridges at the top or the bottom), the top flap narrower and rounded
      const edge = Math.min(1, (y - y0) / 0.04, (y1 - y) / 0.05), top = Math.max(0, (y - 0.06) / (y1 - 0.06));
      const thK = 1 - 0.4 * top * top;
      if (top > 0) r -= 0.01 * top * top;
      for (let i = 0; i <= NT; i++) {
        const th = (th0 + (th1 - th0) * i / NT) * thK, front = Math.cos(th);
        // canes: seven across the front, fading into the wings
        const cane = kneeK > 0.25 ? 0 : Math.abs(Math.sin(th * Math.PI / 0.38));
        const roll = kneeK > 0.25 ? Math.abs(Math.sin((y + 0.075) / 0.17 * 3 * Math.PI)) : 0;
        const bump = (kneeK > 0.25 ? 0.009 * roll : 0.008 * Math.sqrt(cane)) * Math.max(0, front + 0.3) * Math.max(0, edge);
        const rr = r + bump + 0.012 * Math.max(0, -front);                          // the wings stand off the leg
        pos.push(Math.sin(th) * rr * 1.06, y, Math.cos(th) * rr * 0.86 + 0.03);
        uv.push(th * 0.08, y);                                                       // in metres, for the leather's grain
        const shade = 0.8 + 0.2 * (kneeK > 0.25 ? roll : Math.sqrt(cane));
        col.push(shade, shade, shade * 0.985);
      }
    }
    for (let j = 0; j < NY; j++) for (let i = 0; i < NT; i++) {
      const a = j * (NT + 1) + i, b = a + NT + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }
  /* the pad's straps round the back of the leg: three, at the shin, the calf and above the knee */
  function strapGeo() {
    const gs = [-0.38, -0.2, 0.05].map(y => {
      const t = new T.TorusGeometry(y > 0 ? 0.07 : 0.06, 0.006, 4, 16, Math.PI * 0.95);
      t.rotateX(Math.PI / 2); t.rotateY(Math.PI * 1.025); t.translate(0, y, 0);
      return t;
    });
    const out = new T.BufferGeometry(), P = [], N = [], I = [];
    let base = 0;
    for (const t of gs) {
      P.push(...t.attributes.position.array); N.push(...t.attributes.normal.array);
      for (const k of t.index.array) I.push(k + base);
      base += t.attributes.position.count;
    }
    out.setAttribute('position', new T.Float32BufferAttribute(P, 3)); out.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); out.setIndex(I);
    return out;
  }
  /* the bat: a willow blade with rounded edges, shoulders and toe, a splice and a rubber grip; the group's origin is
     at the hands, the blade along -y. The modelled one (b3gear.bin) has its face towards -z (the bowler, at the
     stance) and the spine down its back; without it, an extruded blade the same both sides */
  const batOf = id => (BATS[id] ? id : 'std');
  function makeBat(id, shape, match=false) {
    id = batOf(id);
    const key = (match ? 'matchBat' : 'batTex') + id;
    const grip = BATS[id][2], tex = MAT[key] || (MAT[key] = batTex(id,match));
    if (GEAR) {
      // the modelled bat (b3gear.bin): the blade with its spine down the back and its shoulders and toe, the cane
      // into the shoulders and the ribbed rubber grip; the blade's UVs are its x and y in metres, as below
      const g = new T.Group();
      // its shape (the record's gear.blade): where the middle is, how thick the edges (scripts/build_gear.py BLADES)
      const bg = (shape && shape !== 'std' && GEAR['bat_blade_' + shape]) || GEAR.bat_blade;
      const b = new T.Mesh(bg, mat('#ffffff', {map: tex, roughness: 0.5, ...relief('willow', 1 / 0.25, 1 / 0.25, 1)}));
      const c = new T.Mesh(GEAR.bat_cane, mat('#d9bd86', {roughness: 0.55})), hd = new T.Mesh(GEAR.bat_grip, mat(grip, {roughness: 0.9}));
      b.castShadow = hd.castShadow = true;
      g.add(b, c, hd);
      return g;
    }
    const blade = geo('blade', () => {
      const s = new T.Shape(), w = 0.054, top = -0.2, toe = -0.75, rr = 0.016;
      s.moveTo(-0.016, top + 0.02); s.quadraticCurveTo(-w, top + 0.01, -w, top - 0.04);
      s.lineTo(-w, toe + rr); s.quadraticCurveTo(-w, toe, -w + rr, toe); s.lineTo(w - rr, toe); s.quadraticCurveTo(w, toe, w, toe + rr);
      s.lineTo(w, top - 0.04); s.quadraticCurveTo(w, top + 0.01, 0.016, top + 0.02); s.lineTo(-0.016, top + 0.02);
      const gm = new T.ExtrudeGeometry(s, {depth: 0.026, bevelEnabled: true, bevelThickness: 0.009, bevelSize: 0.006, bevelSegments: 3, curveSegments: 8});
      gm.translate(0, 0, -0.013); return gm;
    });
    const g = new T.Group();
    const b = new T.Mesh(blade, mat('#ffffff', {map: tex, roughness: 0.5, ...relief('willow', 1 / 0.25, 1 / 0.25, 1)})); b.castShadow = true;
    const sp = new T.Mesh(geo('splice', () => new T.CylinderGeometry(0.019, 0.022, 0.06, 10)), mat('#d9bd86', {roughness: 0.55})); sp.position.y = -0.2;
    const hd = new T.Mesh(geo('grip', () => new T.CylinderGeometry(0.018, 0.018, 0.27, 12)), mat(grip, {roughness: 0.9})); hd.position.y = -0.05; hd.castShadow = true;
    g.add(b, sp, hd);
    return g;
  }

  /* a phone starts on Fast graphics (Sharp is one tick away under ?): drawn as Sharp, at twice or three times the
     pixels, with a second pass for the shadows and two more for the soft shading, a phone's graphics ran at a
     fraction of the frame rate and the ball stuttered just when it had to be timed. A touch screen no wider than
     600 px on its short side: phones, not tablets. */
  const PHONE = (() => { try { return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600; } catch (e) { return false; } })();
  const GFX_KEY = 'bat3d.gfx', FXQ_KEY = 'bat3d.fxq', AID_KEY = 'bat3d.aid', NIGHT_KEY = 'bat3d.night', REPLAY_KEY = 'bat3d.replay', CAM_KEY = 'bat3d.cam';
  // the TV camera: high behind the bowler's arm, zoomed in (the broadcast view; Cricket 07's batting camera)
  const TV_POS = [0.7, 11, -BP.PITCH_LEN - 68], TV_LOOK = [0, 0.55, -2.6];
  const HORIZON = '#d3e6f4', NIGHT_BG = '#060912', NIGHT_FOG = '#141c2e';
  const ENV_DAY = 0.43, ENV_NIGHT = 0.42, HEMI_DAY = 0.38, HEMI_NIGHT = 0.21;   // the light all round (envMap) and its top-up
  const SHADOW_BOX = 22;                          // metres each side of the middle of the pitch the sun's shadows cover
  // Test against the rotated orthographic sun camera as the fielder moves.
  function inShadow(x,z) {
    const light = S.sun.position, dx = light.x, dz = light.z-BP.CENTRE_Z;
    const h = Math.hypot(dx,dz), tilt = light.y/Math.hypot(h,light.y);
    z -= BP.CENTRE_Z;
    return Math.abs(x*dz-z*dx) < (SHADOW_BOX-0.5)*h &&
           Math.abs(x*dx+z*dz)*tilt < (SHADOW_BOX-1.8)*h;
  }

  /* still meshes of one material (the creases, the floodlight poles and heads, the sight screen's frame) as one mesh:
     one draw in place of up to 12, the same triangles where they were. Their geometries are indexed, with the same
     attributes (position, normal, uv). */
  function merged(meshes) {
    const gs = meshes.map(m => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); });
    const out = new T.BufferGeometry(), idx = [];
    let base = 0;
    for (const g of gs) { for (const v of g.index.array) idx.push(v + base); base += g.attributes.position.count; }
    for (const k of Object.keys(gs[0].attributes)) {
      const n = gs[0].attributes[k].itemSize, a = new Float32Array(base * n);
      let o = 0;
      for (const g of gs) { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
      out.setAttribute(k, new T.BufferAttribute(a, n));
    }
    out.setIndex(idx); out.computeBoundingSphere();
    gs.forEach(g => g.dispose()); meshes.forEach(m => m.geometry.dispose());
    return new T.Mesh(out, meshes[0].material);
  }
  /* What moves every frame (the players' contact shadows, the ball's trail, the dust) goes to the graphics card in a
     small texture its vertex shader reads, not in a vertex buffer. Writing to a vertex buffer the card is still
     drawing the last frame from makes the browser wait for that frame to finish: measured on the test laptop (Sharp,
     2160 x 1350), two such draws made a frame 25 ms in place of 8. A texture's update is queued with the drawing.
     `at` is GLSL that sets `transformed` from the texture `spots`; o's own vertex positions stay as they are. */
  function streamed(o, width, rows, at) {
    const m = o.material, tex = new T.DataTexture(new Float32Array(4 * width * rows), width, rows, T.RGBAFormat, T.FloatType);
    tex.needsUpdate = true;
    const before = m.onBeforeCompile;
    m.onBeforeCompile = function (sh, r) {
      before.call(this, sh, r);
      sh.uniforms.spots = {value: tex};
      sh.vertexShader = 'uniform highp sampler2D spots;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + at);
    };
    m.customProgramCacheKey = () => 'streamed|' + at;
    o.frustumCulled = false;
    o.userData.spots = tex;
    return tex.image.data;
  }
  // many copies of one flat shape, each where its matrix (four texels of a row) puts it
  function scattered(shape, m, max) {
    const g = new T.InstancedBufferGeometry();
    g.setIndex(shape.index);
    for (const [k, a] of Object.entries(shape.attributes)) g.setAttribute(k, a);
    g.instanceCount = 0;
    const o = new T.Mesh(g, m), to = streamed(o, 4, max, `
      mat4 spot = mat4(texelFetch(spots, ivec2(0, gl_InstanceID), 0), texelFetch(spots, ivec2(1, gl_InstanceID), 0),
                       texelFetch(spots, ivec2(2, gl_InstanceID), 0), texelFetch(spots, ivec2(3, gl_InstanceID), 0));
      transformed = (spot * vec4(position, 1.0)).xyz;`);
    // sent only when something was put; with nothing to show there is no draw
    o.put = (i, m) => { to.set(m.elements, 16 * i); o.moved = true; };
    o.shown = n => { g.instanceCount = n; o.visible = n > 0; if (o.moved) { o.userData.spots.needsUpdate = true; o.moved = false; } };
    return o;
  }
  // Patch only the match's skinned materials. Three normally fetches four
  // matrices even for rigid vertices, then blends again for the normal.
  // Reuse one blend for position, normal and tangent, retaining all weights.
  const fastMaterials=new WeakSet();
  function skinProgram(m) {
    if (!m || fastMaterials.has(m)) return;
    const compile=m.onBeforeCompile, key=m.customProgramCacheKey().replace(/-pose-blend/g,'');  // (a copy of a patched one compiles to the same)
    m.onBeforeCompile=function(shader,renderer) {
      compile.call(this,shader,renderer);
      if(!m.isMeshDepthMaterial && S?.lit?.shade)S.lit.shade.patch(shader);
      const src=shader.vertexShader;
      if(!src.includes('#include <skinbase_vertex>') || !src.includes('#include <skinning_vertex>'))return;
      // Three's matrix reader supports both our four-column palettes and
      // preview skeletons. Avoid a branching matrix return on ANGLE/D3D.
      shader.vertexShader=src.replace('#include <skinbase_vertex>',`
        #ifdef USE_SKINNING
          mat4 poseBlend = skinWeight.x * getBoneMatrix(skinIndex.x);
          if(skinWeight.y != 0.0) poseBlend += skinWeight.y * getBoneMatrix(skinIndex.y);
          if(skinWeight.z != 0.0) poseBlend += skinWeight.z * getBoneMatrix(skinIndex.z);
          if(skinWeight.w != 0.0) poseBlend += skinWeight.w * getBoneMatrix(skinIndex.w);
        #endif
      `).replace('#include <skinnormal_vertex>',`
        #ifdef USE_SKINNING
          objectNormal = (bindMatrixInverse * (poseBlend * (bindMatrix * vec4(objectNormal,0.0)))).xyz;
          #ifdef USE_TANGENT
            objectTangent = (bindMatrixInverse * (poseBlend * (bindMatrix * vec4(objectTangent,0.0)))).xyz;
          #endif
        #endif
      `).replace('#include <skinning_vertex>',`
        #ifdef USE_SKINNING
          transformed = (bindMatrixInverse * (poseBlend * (bindMatrix * vec4(transformed,1.0)))).xyz;
          // Contact with the pitch is evaluated after skinning, including
          // seams, sleeve helpers and the depth pass. Project along world Y
          // in local space so a sideways player compresses the correct side.
          vec3 upAxis=vec3(modelMatrix[0].y,modelMatrix[1].y,modelMatrix[2].y);
          float clearance=dot(upAxis,transformed)+modelMatrix[3].y;
          if(clearance<.001)
            transformed+=upAxis*((.001-clearance)/max(dot(upAxis,upAxis),1e-6));
        #endif
      `);
    };
    m.customProgramCacheKey=()=>key+'-pose-blend';
    m.needsUpdate=true;
    fastMaterials.add(m);
  }
  function prepareSkin(o) {
    if(!o?.isSkinnedMesh)return;
    // All LODs, clothing and depth proxies share this same texture.
    // Skeleton.update writes into the original array once per frame.
    const sk=o.skeleton;
    if(sk && !sk.boneTexture && sk.boneMatrices.length===sk.bones.length*16){
      sk.boneTexture=new T.DataTexture(sk.boneMatrices,4,sk.bones.length,T.RGBAFormat,T.FloatType);
      sk.boneTexture.needsUpdate=true;
    }
    if(Array.isArray(o.material))o.material.forEach(skinProgram);
    else skinProgram(o.material);
    if(o.castShadow && !o.customDepthMaterial){
      S.skinDepth ||= new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
      skinProgram(S.skinDepth);
      o.customDepthMaterial=S.skinDepth;
    }
  }

  // The five original PCF taps form a fixed disc rotated by one per-pixel
  // noise angle. Precompute its offsets, then rotate with a single sin/cos.
  function surfaceLighting(m, turf) {
    const source=T.ShaderChunk.shadowmap_pars_fragment;
    const angle='float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;';
    if(!source.includes(angle))return;
    let chunk=source.replace(angle,angle+`
      vec2 axis=vec2(cos(phi),sin(phi));
      mat2 turnDisc=mat2(axis,vec2(-axis.y,axis.x));`);
    for(let i=0;i<5;i++){
      const k=Math.sqrt((i+.5)/5), a=i*2.399963229728653;
      const pattern='vogelDiskSample( '+i+', 5, phi )';
      if(!chunk.includes(pattern))return;
      chunk=chunk.replace(pattern,`(turnDisc * vec2(${(k*Math.cos(a)).toFixed(10)},${(k*Math.sin(a)).toFixed(10)}))`);
    }
    m.onBeforeCompile=sh=>{
      S.lit.shade.patch(sh);
      sh.fragmentShader=sh.fragmentShader.replace('#include <shadowmap_pars_fragment>',chunk);
      if(!turf)return;
      S.lit.air.turfShader(sh);
      // the blades close by (bladeTex), over the painted colour
      sh.uniforms.blades={value:turf.blades}; sh.uniforms.bladeTiles={value:new T.Vector2(...turf.tiles)}; sh.uniforms.bladeMuch={value:turf.much};
      sh.fragmentShader='uniform sampler2D blades; uniform vec2 bladeTiles; uniform float bladeMuch;\n'+sh.fragmentShader.replace('#include <map_fragment>',
        '#include <map_fragment>\n diffuseColor.rgb *= 1.0 + bladeMuch*(2.0*texture2D(blades, vMapUv*bladeTiles).rgb - 1.0);');
    };
    m.customProgramCacheKey=()=> turf ? 'match-disc-5-blades' : 'match-disc-5';
  }

  // Called after world matrices have been updated, before Three draws the
  // depth pass. A fixed directional light is independent of camera motion.
  // Compare exact transforms, including every bone used by a shadow proxy.
  function shadowCache(scene,sun,ball) {
    const shadow=sun.shadow, values=[];
    let cursor=0, changed=true, lastCount=0;
    const cache={hits:0,misses:0,invalidate(){changed=true;}};
    const record=x=>{
      if(values[cursor]!==x){values[cursor]=x;changed=true;}
      cursor++;
    };
    const matrix=m=>{
      const e=m.elements;
      for(let i=0;i<16;i++)record(e[i]);
    };
    const caster=o=>{
      if(!o.castShadow || !o.isMesh || !o.layers.test(shadow.camera.layers))return;
      record(o.id);record(o.geometry.id);matrix(o.matrixWorld);
      if(o.isSkinnedMesh)for(const bone of o.skeleton.bones)matrix(bone.matrixWorld);
    };
    // An animated bowler is also sufficient to invalidate the map during
    // the run-up. Check two representative joints before scanning the scene.
    const lastBall=new T.Matrix4(),lastArm=new T.Matrix4(),lastHip=new T.Matrix4();
    shadow.autoUpdate=false;
    scene.onBeforeRender=(r,sc,cam)=>{
      if(!r.shadowMap.enabled || !r.shadowMap.autoUpdate || !sun.castShadow)return;
      // A moving ball already guarantees a miss. Skip the whole pose
      // scan during flight and keep the snapshot invalid until it rests.
      if(ball.visible && !lastBall.equals(ball.matrixWorld)){
        lastBall.copy(ball.matrixWorld);
        changed=shadow.needsUpdate=true;
        cache.misses++;
        return;
      }
      const actor=S.figs.bowl;
      if(actor?.g.visible && actor.body?.proxy?.castShadow &&
         (!lastArm.equals(actor.elR.matrixWorld) || !lastHip.equals(actor.pelvis.matrixWorld))){
        lastArm.copy(actor.elR.matrixWorld);lastHip.copy(actor.pelvis.matrixWorld);
        changed=shadow.needsUpdate=true;
        cache.misses++;
        return;
      }
      cursor=0;
      record(cam.layers.mask);matrix(sun.matrixWorld);matrix(sun.target.matrixWorld);
      matrix(shadow.camera.projectionMatrix);
      sc.traverseVisible(caster);
      if(changed || !shadow.map || lastCount!==cursor || shadow.needsUpdate){
        shadow.needsUpdate=true;
        cache.misses++;
      }else cache.hits++;
      changed=false;lastCount=cursor;
    };
    return cache;
  }
  // Opt-in. Read GPU samples on later frames only, never stall the match.
  // Bake the two rigid wicket silhouettes into small, texel-aligned
  // crops of the light camera. Stamp their depth into the moving map
  // before PCF so overlapping shadows still get one depth comparison.
  function wicketAtlas(renderer,scene,sun,ends) {
    const width=128, shadow=sun.shadow, camera=shadow.camera.clone();
    const target=new T.WebGLRenderTarget(width*2,width,{
      depthTexture:new T.DepthTexture(width*2,width),generateMipmaps:false
    });
    const bake=new T.Scene(), depth=new T.MeshDepthMaterial({side:T.BackSide});
    const mask=new T.MeshBasicMaterial({side:T.DoubleSide});
    const geo=new T.PlaneGeometry(2,2), pos=new T.Vector3();
    const entries=ends.map((end,i)=>{
      const baked=new T.Group(), rect=new T.Vector4();
      for(const src of end.fixed)baked.add(new T.Mesh(src.geometry,depth));
      bake.add(baked);
      const shader=new T.ShaderMaterial({
        uniforms:{rect:{value:rect},atlas:{value:target.depthTexture}},
        vertexShader:`uniform vec4 rect;
          void main(){gl_Position=vec4(rect.xy+uv*rect.zw,0.,1.);}`,
        fragmentShader:`uniform sampler2D atlas;
          uniform vec2 origin;
          void main(){
            ivec2 p=ivec2(gl_FragCoord.xy-origin);
            gl_FragDepth=texelFetch(atlas,p,0).r;
            gl_FragColor=vec4(1.);
          }`
      });
      shader.uniforms.origin={value:new T.Vector2()};
      const stamp=new T.Mesh(geo,mask);
      stamp.layers.set(29);stamp.frustumCulled=false;stamp.castShadow=true;
      stamp.customDepthMaterial=shader;
      end.g.add(stamp);
      return {end,stamp,rect,baked,shader,i};
    });
    let size=0;
    const api={
      builds:0,enabled:true,invalidate(){size=0;},
      update(view){
        for(const {end,stamp} of entries){
          stamp.visible=api.enabled && end.fixed[0].visible;
          for(const o of end.fixed)o.castShadow=!api.enabled;
        }
        if(!api.enabled || size===shadow.mapSize.x)return;
        const n=shadow.mapSize.x;
        shadow.camera.updateProjectionMatrix();
        shadow.updateMatrices(sun,view);
        camera.copy(shadow.camera);
        camera.layers.set(0);
        const old=renderer.getRenderTarget(),au=renderer.shadowMap.autoUpdate;
        renderer.shadowMap.autoUpdate=false;
        try{
          target.scissorTest=true;
          for(const e of entries){
            for(const other of entries)other.baked.visible=other===e;
            pos.copy(e.end.glow.position);pos.y=.36;pos.project(shadow.camera);
            const x=Math.floor((pos.x+1)*n/2)-width/2, y=Math.floor((pos.y+1)*n/2)-width/2;
            e.rect.set(2*x/n-1,2*y/n-1,2*width/n,2*width/n);
            e.shader.uniforms.origin.value.set(x-width*e.i,y);
            camera.setViewOffset(n,n,x,n-y-width,width,width);
            target.viewport.set(e.i*width,0,width,width);
            target.scissor.copy(target.viewport);
            renderer.setRenderTarget(target);
            renderer.render(bake,camera);
          }
          size=n;api.builds++;
        }finally{
          renderer.setRenderTarget(old);renderer.shadowMap.autoUpdate=au;
        }
      },
      dispose(){
        target.dispose();geo.dispose();depth.dispose();mask.dispose();
        for(const e of entries)e.shader.dispose();
      }
    };
    return api;
  }
  // Bake the lit, static stands and sky from the real match camera.
  // Keep the resolved display colours (including MSAA and fog) and a
  // separate depth texture so live fans still sit behind rails and gates.
  function stadiumPlate(r,scene,parts) {
    const layer=28,view=new T.Matrix4(),projection=new T.Matrix4();
    const objects=parts.filter(o=>o.isMesh && o.name!=='Supporters');
    for(const o of objects)o.layers.enable(layer);
    for(const o of scene.children)if(o.isLight)o.layers.enable(layer);
    const zMat=new T.MeshBasicMaterial({colorWrite:false,side:T.DoubleSide});
    const shader=new T.ShaderMaterial({
      uniforms:{litPlate:{value:null},zPlate:{value:null}},
      vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`
        uniform sampler2D litPlate, zPlate;
        void main(){
          ivec2 p=ivec2(gl_FragCoord.xy);
          gl_FragColor=texelFetch(litPlate,p,0);
          gl_FragDepth=texelFetch(zPlate,p,0).r;
        }`,
      toneMapped:false
    });
    const panel=new T.Mesh(new T.PlaneGeometry(2,2),shader);
    panel.frustumCulled=false;panel.renderOrder=-1000;panel.visible=false;
    scene.add(panel);
    let colour,depth,valid=false,stable=0,made=null,skyTime=0;
    // With the effects on, the picture being drawn is theirs (light not yet tone mapped), and so is the plate's.
    function bake(cam,w,h){
      const to=S.fx ? S.fx.target : null;
      if(!colour || depth.width!==w || depth.height!==h || made!==to){
        colour?.dispose();depth?.dispose();made=to;
        colour=to ? S.fx.copy() : new T.FramebufferTexture(w,h);
        depth=new T.WebGLRenderTarget(w,h,{depthTexture:new T.DepthTexture(w,h)});
        shader.uniforms.litPlate.value=to ? colour.texture : colour;
        shader.uniforms.zPlate.value=depth.depthTexture;
      }
      const mask=cam.layers.mask,au=r.shadowMap.autoUpdate,override=scene.overrideMaterial;
      const sky=S.lit.sky;
      try{
        cam.layers.set(layer);
        r.shadowMap.autoUpdate=false;
        r.setRenderTarget(to);
        r.render(scene,cam);
        if(to)S.fx.copy(colour);else r.copyFramebufferToTexture(colour);
        scene.overrideMaterial=zMat;
        sky.layers.disable(layer);
        r.setRenderTarget(depth);
        r.render(scene,cam);
        valid=true;api.builds++;skyTime=performance.now();
      }finally{
        r.setRenderTarget(null);sky.layers.enable(layer);cam.layers.mask=mask;
        r.shadowMap.autoUpdate=au;scene.overrideMaterial=override;
      }
    }
    const api={
      enabled:true,builds:0,hits:0,
      replace(oldParts,newParts){
        for(const o of oldParts){
          const i=objects.indexOf(o);
          if(i>=0)objects.splice(i,1);
        }
        for(const o of newParts)if(o.name!=='Supporters'){o.layers.enable(layer);objects.push(o);}
        api.invalidate();
      },
      behind(){return objects.map(o=>[o,zMat]);},              // what the plate's depth is drawn with (warmUnseen)
      invalidate(){valid=false;stable=0;},
      begin(cam){
        if(!api.enabled || S.rain || S.interval || r.getRenderTarget() || !S.warm)return;
        const w=r.domElement.width,h=r.domElement.height;
        if(!w || !h || w*h>4200000)return;
        if(!view.equals(cam.matrixWorldInverse)||!projection.equals(cam.projectionMatrix)){
          view.copy(cam.matrixWorldInverse);projection.copy(cam.projectionMatrix);
          api.invalidate();return;
        }
        if(!valid || depth.width!==w || depth.height!==h || made!==(S.fx ? S.fx.target : null) ||
           (!S.reduced && performance.now()-skyTime>400)){
          if(++stable<3)return;
          bake(cam,w,h);
        }else api.hits++;
        for(const o of objects)o.layers.disable(0);
        panel.visible=true;
      },
      end(){
        if(!panel.visible)return;
        panel.visible=false;
        for(const o of objects)o.layers.enable(0);
      },
      dispose(){
        colour?.dispose();depth?.dispose();zMat.dispose();
        panel.geometry.dispose();shader.dispose();
      }
    };
    return api;
  }
  function pipelineTimer(renderer) {
    const gl=renderer.getContext(), queue=[], samples=[];
    let ext, active, phase, time;
    const api={
      enabled:false, simulation:0, samples, gpu:false,
      start(){
        if(api.enabled)return;
        ext=gl?.getExtension('EXT_disjoint_timer_query_webgl2');
        api.gpu=!!ext;api.enabled=true;samples.length=0;
      },
      stop(){
        api.enabled=false;
        for(const [q] of queue)gl.deleteQuery(q);
        queue.length=0;
      },
      begin(){
        if(!api.enabled)return;
        if(ext){
          if(gl.getParameter(ext.GPU_DISJOINT_EXT)){
            for(const [q] of queue)gl.deleteQuery(q);
            queue.length=0;
          }
          while(queue.length && gl.getQueryParameter(queue[0][0],gl.QUERY_RESULT_AVAILABLE)){
            const [q,row]=queue.shift();
            row.gpu=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
            gl.deleteQuery(q);
          }
          if(queue.length<12){
            active=gl.createQuery();
            if(active)gl.beginQuery(ext.TIME_ELAPSED_EXT,active);
          }
        }
        time=performance.now();
      },
      submit(){if(api.enabled)phase=performance.now();},
      end(info){
        if(!api.enabled)return;
        const row={stage:S.st,simulation:api.simulation,pose:phase-time,submit:performance.now()-phase,
          calls:info.render.calls,triangles:info.render.triangles,gpu:null};
        api.simulation=0;
        if(active){
          gl.endQuery(ext.TIME_ELAPSED_EXT);queue.push([active,row]);active=null;
        }
        if(samples.length>=900)samples.shift();
        samples.push(row);
      }
    };
    return api;
  }
  function advance(dt,now){
    const timer=S.timer;
    const begin=timer.enabled ? performance.now() : 0;
    tick(dt,now);
    if(typeof B3TAILOR!=='undefined' && B3TAILOR?.motion)
      for(const id in S.figs) B3TAILOR.motion(S.figs[id],dt);
    if(timer.enabled) timer.simulation=performance.now()-begin;
  }
  function build(style) {
    const wrap = document.createElement('div'); wrap.className = 'b3-wrap';
    wrap.innerHTML = `<canvas class="b3-canvas" aria-label="Batting view: swipe at the ball to play a shot"></canvas><div class="b3-vig"></div>
      <div class="b3-tv" role="img"></div>
      <div class="b3-top"><span><span class="b3-note"></span><span class="b3-who"></span><span class="b3-pitch"></span></span><span class="b3-speed"></span></div>
      <div class="b3-strap" aria-hidden="true"></div>
      <button class="b3-map" type="button" tabindex="-1"><canvas width="176" height="176"></canvas><small></small></button>
      <button class="b3-go" type="button" hidden>&#9654; Bowl</button>
      <div class="b3-bowl" hidden><div class="b3-kinds" role="radiogroup" aria-label="The ball"></div><div class="b3-aimw"></div></div>
      <div class="b3-rel" hidden aria-hidden="true"><i class="b3-rel-win"></i><i class="b3-rel-mid"></i><i class="b3-rel-dot"></i><span class="b3-rel-w"></span></div>
      <button class="b3-trk" type="button" hidden title="Ball tracking of the last ball (T)">&#x25CE; Tracking</button>
      <div class="b3-flash"></div><div class="b3-fb"></div><div class="b3-up"></div>
      <div class="b3-interval" hidden role="status"><b></b><span></span><i>Tap to skip</i></div>
      <section class="b3-drs" hidden role="region" aria-label="Decision review" aria-live="polite"></section>
      <div class="b3-card" aria-hidden="true"></div><div class="b3-say" aria-live="polite"></div><div class="b3-cap" aria-hidden="true"></div>
      <div class="b3-hk" hidden></div>
      <div class="b3-nets" hidden><div class="b3-nets-h"><b>Nets</b><span class="b3-nets-k" role="radiogroup" aria-label="Bowler">${Object.entries(NETS_KINDS).map(([k, v]) => `<button type="button" data-k="${k}" role="radio">${v.word}</button>`).join('')}</span><button class="b3-nets-x" type="button" title="Back to the match">Leave</button></div>
        <div class="b3-nets-ch" aria-hidden="true"><i class="b3-nets-win"></i><i class="b3-nets-mid"></i></div><div class="b3-nets-s"></div></div>
      <div class="b3-rp" hidden><b>REPLAY</b><em></em><span></span><small>tap to skip</small></div>
      <div class="b3-hint"></div>
      <div class="b3-coach" hidden><button type="button">Nets</button><button type="button">Calibrate</button></div>
      <svg class="b3-sw" aria-hidden="true"><path class="b3-sw-g"/><path/></svg>
      <div class="b3-feet" role="group" aria-label="Footwork">
        <button type="button" data-f="out" title="Down the pitch (E)">Out</button><button type="button" data-f="L" title="Move across, to this side of the screen (A)">&#9664;</button><button type="button" data-f="front" title="Forward (W)">Front</button><button type="button" data-f="R" title="Move across, to this side of the screen (D)">&#9654;</button><button type="button" data-f="back" title="Back (S)">Back</button></div>
      <div class="b3-ctl"><button class="b3-loft" type="button" aria-pressed="false" title="Loft: hit it in the air (L)">Loft</button>
        <button class="b3-night" type="button" aria-pressed="false" title="Night: under the floodlights (N)"></button>
        <button class="b3-snd" type="button" aria-pressed="true" title="Sound and vibration (M)"></button>
        <button class="b3-cam" type="button" title="Camera: behind the batter or the TV view (C)" aria-pressed="false">&#x1F3A5;</button>
        <button class="b3-menu" type="button" title="Skip ahead, scorecard and settings">&#9776;</button>
        <button class="b3-full" type="button" title="Full screen (F)" aria-pressed="false">&#x26F6;</button>
        <button class="b3-help" type="button" title="How to bat">?</button></div>
      <div class="b3-cal" hidden>
        <b>Measure your timing</b>
        <p>Swipe (or press <kbd>↑</kbd>) as the ball crosses the line, as you would at a real ball. Ten goes.</p>
        <div class="b3-cal-track"><i class="b3-cal-line"></i><i class="b3-cal-dot"></i></div>
        <p class="b3-cal-out muted small"></p>
        <button class="btn sec sm b3-cal-x" type="button">Close</button></div>
      <div class="b3-panel" tabindex="-1" aria-label="Play settings" hidden>
        <div class="b3-howbowl"><b>Bowling</b>
        <p><b>Aim</b>: drag on the pitch (or the arrow keys) to put the marker where the ball should pitch. Its colour and word tell you the length: yorker, full, good length, short. Pick the <b>ball</b> above (or keys <kbd>1</kbd>&ndash;<kbd>6</kbd>): a quick’s swing both ways, the slower ball, the bouncer and the yorker; a spinner’s stock ball, his variations, flatter or flighted.</p>
        <p><b>Release</b>: tap (or <kbd>Space</kbd>) as the dot crosses the green mark, when his front foot lands. On time, the ball goes nearer the marker; off it, further away; very late, and his foot may be over the line (a no-ball). Not tapping at all is a middling release. After the ball, a tap or <kbd>Space</kbd> skips on to the next.</p>
        <p>The batter is the engine’s. Where your ball pitches and passes the stumps tilts what happens, as it did for real bowlers who bowled there: full and straight takes wickets and goes for runs, a good length outside off is hard to score from, short and wide is punished. The same length over and over is read: a yorker every ball loses its surprise.</p>
        <p class="muted small">The marks on the pitch are this over’s balls: grey a dot, blue runs, green a four or a six, red a wicket. The pale band is how far his balls spread: wider when he is wayward, tiring or rattled.</p>
        <div class="b3-ctlset" role="radiogroup" aria-label="Bowling controls"><span>Controls</span><button type="button" data-ctl="normal">Normal</button><button type="button" data-ctl="swipe">Swipe</button></div>
        <p class="muted small"><b>Swipe</b> (for experts): as he runs in, swipe up the screen instead of tapping, ending as the dot crosses the mark. The swipe’s length is the length (a short flick a bouncer, most of the screen a yorker), where it ends across is the line, a bend is the swing (bowed out to leg and back for the outswinger), a slow one the slower ball. A wobbly swipe is a worse release.</p></div>
        <div class="b3-howbat"><b>Batting</b>
        <p><b>Swipe</b> across the ball as it reaches you, in the direction you want to hit it: up is straight back past the bowler, right and left go square. A mouse drag works the same.</p>
        <p><b>Tap</b> to defend. <b>Don’t touch</b> to leave it (not if it is hitting the stumps). <b>Loft</b> hits it in the air: more sixes, more catches.</p>
        <p><b>Footwork</b> is yours if you want it: as the bowler runs in or the ball comes, a key or the footwork buttons (turn them on below) send you <b>Out</b> down the pitch, <b>Front</b> or <b>Back</b>, or across (<b>&#9664;</b> <b>&#9654;</b>). Left alone, the length picks your foot. Going out early gets you further: it turns a spinner’s length ball into a half-volley, but miss it and you can be stumped. Moving across opens up the other side: away to leg for the inside-out drive and the cut, across to off for the scoop and the paddle.</p>
        <p>Keys: arrows to hit, two together for the diagonals (<kbd>↑</kbd><kbd>→</kbd> is a drive through the off side, <kbd>↓</kbd> goes behind: the scoop and the ramp); <kbd>W</kbd> front, <kbd>S</kbd> back, <kbd>E</kbd> out, <kbd>A</kbd> <kbd>D</kbd> across; <kbd>Space</kbd> to defend, <kbd>L</kbd> for loft (or hold <kbd>Shift</kbd>), <kbd>N</kbd> for night, <kbd>F</kbd> for full screen. Between balls, tap the view (or press <kbd>Space</kbd>) to bowl the next one.</p>
        <p>The shot follows the ball, your feet and your swipe: drives to a full ball, cuts and pulls to a short one, the sweep and the reverse sweep to a spinner, a flick off the pads, the helicopter to a yorker. Behind you: the scoop over the keeper, the paddle, the ramp over the slips to a short one. These are riskier, and want the right ball.</p>
        <p>Timing matters most, then playing with the line. Your batter’s rating and how settled they are widen the timing window.</p>
        <p>Late takes the outside edge, early the inside edge, playing across the line the leading edge; well out, you miss it. A ball that seams or turns late can find the edge of a good swing.</p></div>
        <p><button class="btn sec sm b3-nets-go" type="button">Practise in the nets</button> <span class="muted small">Balls that do not count, from the bowler you pick, with a chart of your timing.</span></p>
        <div class="b3-level" role="radiogroup" aria-label="How hard"><span>Level</span>${Object.entries(LEVELS).map(([k, v]) => `<button type="button" data-lv="${k}">${v.word}</button>`).join('')}</div>
        <p class="muted small">Easy gives a wider timing window, Hard a narrower one (the batter’s rating still counts).</p>
        <label class="b3-off">Timing offset <input type="range" min="-150" max="150" step="5"> <span></span></label>
        <p class="muted small b3-off-auto-p">Until you set it, it allows for your screen’s own delay. <button class="btn sec sm b3-off-auto" type="button">Back to automatic</button></p>
        <p class="muted small">If your shots are always called early or late, move this (a phone’s screen can lag), or let it be measured: <button class="btn sec sm b3-cal-go" type="button">Measure my timing</button></p>
        <label class="b3-opt b3-aid"><input type="checkbox"> Show where the ball will pitch (to learn lengths)</label>
        <label class="b3-opt b3-sndc"><input type="checkbox"> Sound and vibration</label>
        <label class="b3-opt b3-talkc"><input type="checkbox"> Commentary (with the sound on)</label>
        <label class="b3-opt b3-wordsc"><input type="checkbox"> Show the commentary as words</label>
        <label class="b3-volume">Volume <input type="range" min="0" max="100"></label>
        <label class="b3-opt b3-bloom"><input type="checkbox"> Bloom · Sharp or Auto</label>
        <label class="b3-opt b3-ao"><input type="checkbox"> Ambient occlusion · Sharp or Auto</label>
        <label class="b3-lightmode">Lighting <select><option value="auto">Match time · automatic</option><option value="day">Daylight</option><option value="night">Night · floodlights</option></select></label>
        <label class="b3-lightmode b3-grounds">Ground view <select>
          <option value="">Playing camera</option><option value="oval">Stadium panorama</option>
          <option value="district">Surrounding streets</option><option value="land">Landmarks</option>
          <option value="bench">Dugouts</option><option value="photo">Photographers</option>
          <option value="crew">Ground staff</option>
        </select></label>
        <label class="b3-opt b3-rpc"><input type="checkbox"> Replays of sixes, fours and wickets</label>
        <label class="b3-opt b3-mapc"><input type="checkbox"> Field map: where the fielders are and where the ball goes</label>
        <label class="b3-opt b3-feetc"><input type="checkbox"> Footwork buttons: move the batter’s feet yourself (out, front, back, across)</label>
        <label class="b3-opt b3-shc"><input type="checkbox"> Celebration shots of fifties, hundreds, partnerships and wickets</label>
        <label class="b3-gfx">Graphics <select><option value="auto">Auto · adapt between balls</option><option value="fast">Fast · save power</option><option value="balanced">Balanced · soft shadows</option><option value="sharp">Sharp · high detail</option></select></label>
        <p class="muted small">Choose Fast if the ball stutters on a slow phone or laptop.</p>
        <label class="b3-opt b3-motion"><input type="checkbox"> Reduce camera motion and celebrations</label>
        <button class="btn sec sm b3-close" type="button">Close</button></div>`;
    const canvas = wrap.querySelector('canvas');
    const renderer = new T.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
    renderer.debug.checkShaderErrors = /[?&]debug/.test(location.search);       // (asking holds the page up for each one)
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    // PCF filtered over a disc (sun.shadow.radius): three.js r186 took PCFSoftShadowMap out, and asking for it now
    // gives a warning and the plain, hard-edged PCF
    renderer.shadowMap.type = T.PCFShadowMap;
    B3PAINT.setAniso(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    const scene = new T.Scene();
    const pmrem = new T.PMREMGenerator(renderer);
    const env = {day: pmrem.fromEquirectangular(envMap(false)).texture, night: pmrem.fromEquirectangular(envMap(true)).texture};
    pmrem.dispose();
    scene.matrixWorldAutoUpdate = false;                  // (placeScene)
    scene.background = new T.Color(HORIZON);
    scene.fog = new T.Fog(HORIZON, 60, 430);              // a little haze: the stands sit back
    const camera = new T.PerspectiveCamera(40, 1, 0.1, 1000);

    // light: a sky and ground fill, and a low afternoon sun from behind the bowler's left that casts the shadows
    const hemi = new T.HemisphereLight('#dceeff', '#47703a', 1.15); scene.add(hemi);
    const sun = new T.DirectionalLight('#fff1d4', 2.7);
    sun.position.set(-52, 55, BP.CENTRE_Z + 18); sun.target.position.set(0, 0, BP.CENTRE_Z); scene.add(sun, sun.target);
    Object.assign(sun.shadow.camera, {left: -SHADOW_BOX, right: SHADOW_BOX, top: SHADOW_BOX, bottom: -SHADOW_BOX, near: 20, far: 160});
    sun.shadow.camera.layers.enable(29);
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.014;
    sun.shadow.radius = 1.65;                              // texels (about 2 cm each): a soft edge, as under a real sun

    const skyD = skyTex(), sky = new T.Mesh(new T.SphereGeometry(600, 48, 24), new T.MeshBasicMaterial({map: skyD, side: T.BackSide, fog: false, depthWrite: false}));
    sky.position.z = BP.CENTRE_Z; scene.add(sky);
    const stars = nightStars(); scene.add(stars);

    const R = BP.ROPE + 14;
    const gb = grassBump(); gb.repeat.set(2 * R / 1.5, 2 * R / 1.5);
    const turf = new T.RingGeometry(0, R, 96, 20);
    const pGrass = turf.attributes.position;
    turf.setAttribute('color',new T.BufferAttribute(new Float32Array(pGrass.count*3),3));
    const ground = new T.Mesh(turf, new T.MeshLambertMaterial({vertexColors: true, map: grassTex(R,style), bumpMap: gb, bumpScale: 0.6}));
    // The grass and the pitch are matt, so they take only soft light (Lambert), with the sky's light all round as
    // everything else. They fill most of the picture: the glossy material they had, its shine turned down to a
    // seventh so the grazing view had no pale haze, was a third of the graphics card's time for no visible difference.
    ground.rotation.x = -Math.PI / 2; ground.position.z = BP.CENTRE_Z; ground.receiveShadow = true; scene.add(ground);
    // the square, close to the camera all the time, from a finer picture (squareTex). It lies on the ground and is
    // drawn before it, so what it covers is not worked out twice.
    const square = new T.Mesh(new T.PlaneGeometry(...SQUARE), new T.MeshLambertMaterial({map: squareTex(ground.material.map, R), bumpMap: gb.clone(), bumpScale: 0.6, polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -0.5}));
    square.material.bumpMap.repeat.set(SQUARE[0] / 1.5, SQUARE[1] / 1.5);
    square.rotation.x = -Math.PI / 2; square.position.set(0, 0.0015, BP.CENTRE_Z); square.receiveShadow = true; square.renderOrder = -1; scene.add(square);
    const blades = bladeTex();
    const pitch = new T.Mesh(new T.PlaneGeometry(3.05, 24), new T.MeshLambertMaterial({map: pitchTex(), bumpScale: 1.2, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1}));
    pitch.rotation.x = -Math.PI / 2; pitch.position.set(0, 0.003, BP.CENTRE_Z); pitch.receiveShadow = true; scene.add(pitch);
    const white = mat('#f4f4f0', {roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2});
    const lines = [];
    const line = (w, d, x, z) => { const l = new T.Mesh(new T.PlaneGeometry(w, d), white); l.rotation.x = -Math.PI / 2; l.position.set(x, 0.006, z); lines.push(l); };
    for (const z0 of [0, -BP.PITCH_LEN]) {
      const s = z0 === 0 ? 1 : -1;
      line(3.66, 0.05, 0, z0 - s * BP.CREASE); line(2.64, 0.05, 0, z0);       // popping and bowling creases
      for (const x of [-1.32, 1.32]) line(0.05, 2.44, x, z0);                 // return creases
      for (const x of [-0.89, 0.89]) line(0.04, 1.6, x, z0 - s * 0.6);        // the wide guidelines
    }
    const creases = merged(lines); creases.receiveShadow = true; scene.add(creases);
    const rope = new T.Mesh(new T.TorusGeometry(BP.ROPE, 0.12, 8, 200), mat('#f3f3f3', {roughness: 0.6}));
    rope.rotation.x = Math.PI / 2; rope.position.set(0, 0.1, BP.CENTRE_Z); scene.add(rope);
    const bt = boardTex(style); bt.wrapS = T.RepeatWrapping; bt.repeat.set(-8, 1);                // seen from inside: mirrored back
    const boardM = new T.MeshStandardMaterial({color: '#ffffff', map: bt, side: T.BackSide, roughness: 0.5, metalness: 0, emissive: '#ffffff', emissiveMap: bt, emissiveIntensity: 0.25});
    const boards = new T.Mesh(new T.CylinderGeometry(BP.ROPE + 3.5, BP.ROPE + 3.5, 0.9, 160, 1, true), boardM);
    boards.position.set(0, 0.45, BP.CENTRE_Z); scene.add(boards);

    // the stands: a concrete wall, a lower and an upper tier of spectators, a roof, four floodlight towers
    const lathe = (pts, m, segs = 120, gap = 0) => { const o = new T.Mesh(new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), segs, Math.PI + gap, 2*(Math.PI-gap)), m); o.position.z = BP.CENTRE_Z; scene.add(o); return o; };
    // (their own materials: at night the stands are darkened, the light falls on the field)
    const concrete = new T.MeshStandardMaterial({color: '#8d939c', side: T.DoubleSide, roughness: 0.9, metalness: 0});
    const ct = crowdTex();
    const people = new T.MeshBasicMaterial({color: 0x213749, side:T.DoubleSide});
    const wt = wallTex(); wt.wrapS = T.RepeatWrapping; wt.repeat.set(-Math.round(2 * Math.PI * (R + 0.5) / 32), 1);   // seen from inside: mirrored back
    const wallM = new T.MeshStandardMaterial({color: '#ffffff', map: wt, side: T.DoubleSide, roughness: 0.85, metalness: 0});
    const bowlStart=scene.children.length;
    lathe([[R + 0.5, 0], [R + 0.5, 2.2], [R + 2, 2.2]], wallM, 160);
    const tiers = [lathe([[R + 2, 2.2], [R + 24, 12.5]], people)];
    const tierM = new T.MeshStandardMaterial({color: '#5c636e', side: T.DoubleSide, roughness: 0.9, metalness: 0});
    lathe([[R + 24, 12.5], [R + 24, 15], [R + 25, 15]], tierM, 120, 0.48);
    // Mount the LED fascia just in front of the concrete, facing inwards.
    const ribbon=design=>canvasTex(2048,128,(c,w,h)=>{
      c.fillStyle='#102539';c.fillRect(0,0,w,h);
      c.fillStyle=design.band;c.fillRect(0,0,1024,h);
      c.font='bold 81px Arial';c.fillStyle='#fff5df';c.textAlign='center';
      c.fillText((design.country || design.name).toUpperCase(),512,94,700);
      c.fillText('CRICKET    CLUB',1536,94);
      c.fillStyle=design.trim;
      for(const x of [30,875,1054,1899])for(let i=0;i<3;i++)c.fillRect(x,38+i*23,112,8);
    },{repeat:[-20,1]});
    const led=lathe([[R+23.91,12.84],[R+23.91,14.53]],new T.MeshBasicMaterial({map:ribbon(style),side:T.DoubleSide}),120,.48);
    tiers.push(lathe([[R + 25, 15], [R + 44, 25]], people, 120, 0.48));
    scene.remove(...tiers); scene.add(merged(tiers));
    lathe([[R + 44, 25], [R + 44, 27]], concrete, 120, 0.48);
    const roofM = new T.MeshBasicMaterial({color:'#b5c9d2',side:T.DoubleSide});
    lathe([[R + 36, 30], [R + 50, 33]], roofM, 120, 0.48);
    const stockBowl=scene.children.slice(bowlStart);
    const steel = mat('#bfc5cc', {roughness: 0.4, metalness: 0.6});
    const lamp = new T.MeshStandardMaterial({color: '#fffbe8', roughness: 0.8, metalness: 0, emissive: '#fff6d0', emissiveIntensity: 1.3});
    // at night each tower is a light: the one behind the bowler's left casts the shadows (the sun's light, moved),
    // the other three fill without shadows, so a player has the soft shadows all round of a floodlit ground
    const glowM = new T.SpriteMaterial({map: glowTex(), blending: T.AdditiveBlending, depthWrite: false, fog: false, transparent: true});
    const towers = [], fills = [], glows = [], poles = [], heads = [];
    for (let k = 0; k < 4; k++) {
      const a = (45 + 90 * k) * D2R, rr = R + 56, x = Math.sin(a) * rr, z = BP.CENTRE_Z - Math.cos(a) * rr;
      const pole = new T.Mesh(new T.CylinderGeometry(0.7, 1.1, 58, 10), steel); pole.position.set(x, 29, z); poles.push(pole);
      const head = new T.Mesh(new T.BoxGeometry(12, 7, 0.8), lamp); head.position.set(x, 60, z);
      head.lookAt(0, 10, BP.CENTRE_Z); heads.push(head);
      const gl = new T.Sprite(glowM); gl.scale.set(46, 46, 1); gl.position.copy(head.position).lerp(new T.Vector3(0, 10, BP.CENTRE_Z), 0.02);
      gl.visible = false; gl.renderOrder = 1; scene.add(gl); glows.push(gl);
      const dir = new T.Vector3(x, 60, z - BP.CENTRE_Z).normalize().multiplyScalar(90);
      towers.push(dir.add(new T.Vector3(0, 0, BP.CENTRE_Z)));
      if (k !== 3) {                                  // k = 3 is behind the bowler's left, where the sun is
        const f = new T.DirectionalLight('#eef3ff', 0); f.position.copy(towers[k]); f.target.position.set(0, 0, BP.CENTRE_Z);
        scene.add(f, f.target); fills.push(f);
      }
    }
    const fixtures=[merged(poles),merged(heads)];
    scene.add(...fixtures);
    const makeStand=design=>{
      for(const mesh of stockBowl)mesh.visible=!design.layout;
      // Grounds with integrated lamps or bespoke masts retain the four
      // lighting directions for the player and ball shadow system.
      for(const mesh of fixtures)mesh.visible=!design.layout;
      return B3VENUE.build(T,scene,R,BP.CENTRE_Z,canvasTex,ct,design);
    };
    const pavilion = makeStand(style);
    // white ball: a dark sight screen, of ten hinged panels (seams, a faint sheen higher up) in a steel frame on
    // legs, so it reads as a structure and not as a hole in the stand
    // (a red ball: the same panels in white)
    const screenTex = white => canvasTex(512, 224, (c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, white ? '#f4f5f2' : '#4a525e'); gr.addColorStop(0.55, white ? '#eceeea' : '#363c46'); gr.addColorStop(1, white ? '#dcded9' : '#2b3038');
      c.fillStyle = gr; c.fillRect(0, 0, w, h);
      for (let i = 1; i < 10; i++) { const x = Math.round(i * w / 10); c.fillStyle = white ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.55)'; c.fillRect(x - 1, 0, 2, h); c.fillStyle = 'rgba(255,255,255,0.06)'; c.fillRect(x + 1, 0, 1, h); }
      c.fillStyle = 'rgba(255,255,255,0.05)'; c.fillRect(0, Math.round(h * 0.5), w, 2);
    });
    const SZ = SCREEN.z, scrSteel = mat('#b9bfc8', {roughness: 0.45, metalness: 0.5});
    const screenF = new T.MeshStandardMaterial({color: '#ffffff', roughness: 0.9, map: screenTex(false)});
    screenF.userData.paint = white => {
      if (!!screenF.userData.white === white) return false;
      const old = screenF.map; screenF.map = screenTex(white); screenF.userData.white = white; old.dispose();
      return true;
    };
    // its face, and all the steel (its back too) in one piece. The back stands 20 cm behind the face and the frame 10 cm
    // in front of it: 100 m away the depth buffer tells surfaces about 6 mm apart, and closer ones flicker in stripes.
    const screenM = new T.Mesh(new T.PlaneGeometry(15, 6.5), screenF);
    screenM.position.set(0, 3.5, SZ + 0.15); scene.add(screenM);
    const screenFrame=merged([[15, 6.5, 0, 3.5, 0.1, -0.1], [15.6, 0.35, 0, 6.85], [15.6, 0.3, 0, 0.2], [0.35, 7, -7.65, 3.5], [0.35, 7, 7.65, 3.5]].map(([w, hgt, x, y, d = 0.5, z = 0]) => {
      const m = new T.Mesh(new T.BoxGeometry(w, hgt, d), scrSteel); m.position.set(x, y, SZ + z); return m;
    }));
    scene.add(screenFrame);
    // Map the boundary, advertising and terraces independently so the runoff
    // stays in metres. Always start from the original mesh on venue changes.
    const originalGrass=pGrass.clone();
    const perimeterOrigins=new WeakMap();
    function fitGround({boundary:b},stand){
      rope.name='Boundary rope';
      rope.position.x=boards.position.x=b.cx;
      rope.scale.set(b.rx/BP.ROPE,b.rz/BP.ROPE,1);
      boards.scale.set((b.rx+3.5)/(BP.ROPE+3.5),1,(b.rz+3.5)/(BP.ROPE+3.5));
      SCREEN.z=BP.CENTRE_Z-b.straight-6;
      screenM.position.z=SCREEN.z+.15;
      screenFrame.position.z=SCREEN.z-SZ;
      const sx=(b.rx+14)/R, sz=(b.rz+14)/R;
      for(const mesh of [...stockBowl,...stand.parts,...fixtures,...glows]){
        if(!perimeterOrigins.has(mesh))perimeterOrigins.set(mesh,mesh.position.clone());
        const p=perimeterOrigins.get(mesh);
        mesh.position.x=b.cx+p.x*sx;
        mesh.position.z=BP.CENTRE_Z+(p.z-BP.CENTRE_Z)*sz;
        if(!mesh.isSprite)mesh.scale.set(sx,1,sz);
      }
      // Keep the 30-yard markings, centre square and crease dimensions intact.
      for(let i=0;i<pGrass.count;i++){
        const x=originalGrass.getX(i), y=originalGrass.getY(i);
        const t=Math.max(0,(Math.hypot(x,y)-40)/(R-40));
        pGrass.setXY(i,x+t*(b.cx+x*(sx-1)),y+t*y*(sz-1));
      }
      pGrass.needsUpdate=true;
      turf.computeBoundingSphere();
    }
    fitGround(style,pavilion);
    const stands=[sky,...scene.children.slice(scene.children.indexOf(rope))];
    const near = stumpSet(0), far = stumpSet(-BP.PITCH_LEN); scene.add(near.g, far.g);

    const ballM = new T.Mesh(new T.SphereGeometry(BP.RADIUS * 1.9, 32, 20), new T.MeshStandardMaterial({color: '#ffffff', roughness: 0.35, emissive: '#2a2a2a'}));
    ballM.castShadow = true; scene.add(ballM);
    const ballSh = new T.Mesh(new T.CircleGeometry(0.075, 16), new T.MeshBasicMaterial({color: 0, transparent: true, opacity: 0.4, depthWrite: false}));
    ballSh.rotation.x = -Math.PI / 2; scene.add(ballSh);
    const puff = new T.Mesh(new T.PlaneGeometry(0.4, 0.4), new T.MeshBasicMaterial({color: '#d8c79a', map: puffTex(), transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}));
    puff.rotation.x = -Math.PI / 2; puff.position.y = 0.008; scene.add(puff);
    // dust kicked up where the ball lands (a few specks thrown up and out), and the marks it leaves for the over
    const dustG = new T.BufferGeometry(); dustG.setAttribute('position', new T.BufferAttribute(new Float32Array(3 * 18), 3));
    const dust = new T.Points(dustG, new T.PointsMaterial({color: '#d9c79a', size: 0.045, transparent: true, opacity: 0, depthWrite: false}));
    dust.userData.at = streamed(dust, 18, 1, 'transformed = texelFetch(spots, ivec2(gl_VertexID, 0), 0).xyz;'); scene.add(dust);
    // the learning aid: a ring where the ball will pitch (off unless chosen)
    // (seen from behind the batter the pitch is very foreshortened, so it is a filled spot with a bold rim)
    const aidM = o => new T.MeshBasicMaterial({color: '#ffe14a', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, ...o});
    const aid = new T.Group();
    aid.add(new T.Mesh(new T.CircleGeometry(0.2, 28), aidM({opacity: 0.45})), new T.Mesh(new T.RingGeometry(0.2, 0.3, 28), aidM({opacity: 0.95})));
    for (const m of aid.children) m.rotation.x = -Math.PI / 2;
    aid.position.y = 0.01; aid.visible = false; scene.add(aid);
    // bowling: the marker where he aims (aimShow colours it by the length), and this over's balls where they pitched
    const aimM = new T.Group(), aimMat = o => aidM({toneMapped: false, fog: false, ...o});     // (its colours as they are: the long lens's fog and the tone curve washed them out)
    // (seen from 30-45 m back on a long lens the pitch is foreshortened about 1 in 9: a ball's width would be a
    // pixel or two high, so it is drawn 0.9 m across, filled, with a line 2 m along the pitch, as games draw theirs)
    aimM.add(new T.Mesh(new T.CircleGeometry(0.3, 32), aimMat({opacity: 0.6})), new T.Mesh(new T.RingGeometry(0.3, 0.45, 32), aimMat({opacity: 1})),
      new T.Mesh(new T.PlaneGeometry(0.05, 2.0), aimMat({opacity: 0.85, color: '#ffffff'})));
    for (const m of aimM.children) m.rotation.x = -Math.PI / 2;
    // his spread along the pitch (aimShow sizes it): two in three of his balls pitch inside the band
    const band = new T.Mesh(new T.PlaneGeometry(1, 1), aimMat({opacity: 0.22, color: '#ffffff'}));
    band.rotation.x = -Math.PI / 2; band.position.y = -0.001; aimM.add(band); aimM.userData.band = band;
    aimM.position.y = 0.012; aimM.visible = false; scene.add(aimM);
    const overG = new T.Group(); overG.visible = false; scene.add(overG);
    for (let i = 0; i < 10; i++) {
      const m = new T.Mesh(new T.CircleGeometry(0.14, 18), aimMat({opacity: 0.95, color: '#9aa4b2'}));
      m.rotation.x = -Math.PI / 2; m.position.y = 0.011; m.visible = false; overG.add(m);
    }
    // the trail a struck ball leaves on its way out (trailStep): a ribbon turned to the camera, a few pixels wide
    // however far the ball is, fading behind it
    const trG = new T.BufferGeometry(), trIdx = [];
    trG.setAttribute('position', new T.BufferAttribute(new Float32Array(TRAIL_N * 6), 3));
    for (let i = 0; i < TRAIL_N - 1; i++) trIdx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    trG.setIndex(trIdx);
    const trUV = new Float32Array(TRAIL_N * 4);
    for (let i = 0; i < TRAIL_N; i++) { trUV[4 * i] = trUV[4 * i + 2] = i / (TRAIL_N - 1); trUV[4 * i + 1] = 0; trUV[4 * i + 3] = 1; }
    trG.setAttribute('uv', new T.BufferAttribute(trUV, 2));
    const trail = new T.Mesh(trG, new T.MeshBasicMaterial({map: trailTex(), transparent: true, depthWrite: false, fog: false, side: T.DoubleSide, toneMapped: false}));
    // (each corner's place, and in w how much of it is left)
    trail.material.onBeforeCompile = sh => {
      sh.vertexShader = 'varying float vLeft;\n' + sh.vertexShader;
      sh.fragmentShader = 'varying float vLeft;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vLeft;');
    };
    trail.userData.at = streamed(trail, TRAIL_N * 2, 1, 'vec4 spot = texelFetch(spots, ivec2(gl_VertexID, 0), 0); transformed = spot.xyz; vLeft = spot.w;');
    trail.visible = false; trail.renderOrder = 2; scene.add(trail);
    // every player's boot contacts and floodlight shadows, drawn as two batches (shadowBatch)
    const contact = canvasTex(64,64,g=>{
      const fade=g.createRadialGradient(32,32,0,32,32,32);
      fade.addColorStop(0,'#120e09bd'); fade.addColorStop(.48,'#120e0954'); fade.addColorStop(1,'#120e0900');
      g.fillStyle=fade; g.fillRect(0,0,64,64);
    });
    const blobI = scattered(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),
      new T.MeshBasicMaterial({map:contact,transparent:true,depthWrite:false,
        polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-3}), 2*SHADOW_MAX);
    blobI.userData.stamp = new T.Matrix4();
    const floodI = scattered(geo('flood', floodGeo), floodMat().clone(), 3 * SHADOW_MAX);
    for (const o of [blobI, floodI]) { o.shown(0); scene.add(o); }
    floodI.renderOrder = -1;
    // the ball-tracking replay after an lbw (hkStart): the ball's path and where it would have gone, the line of the
    // stumps down the pitch, marks where it pitched and hit him, the wicket zone
    const hkG = new T.Group(); hkG.visible = false; scene.add(hkG);
    const hkM = o => new T.MeshBasicMaterial({transparent: true, depthWrite: false, fog: false, toneMapped: false, side: T.DoubleSide, ...o});
    const lane = new T.Mesh(new T.PlaneGeometry(BP.STUMP_W, BP.PITCH_LEN), hkM({color: '#9cc7ff', opacity: 0.22, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3}));
    lane.rotation.x = -Math.PI / 2; lane.position.set(0, 0.006, -BP.PITCH_LEN / 2);
    const zone = new T.Mesh(new T.BoxGeometry(BP.STUMP_W, ZONE_TOP, 0.03), hkM({color: '#e5484d', opacity: 0.25}));
    zone.position.set(0, ZONE_TOP / 2, 0);
    const zoneEdge = new T.LineSegments(new T.EdgesGeometry(zone.geometry), new T.LineBasicMaterial({color: '#ffffff', transparent: true, opacity: 0.8, fog: false, toneMapped: false}));
    zoneEdge.position.copy(zone.position);
    const pitchMk = new T.Mesh(new T.CircleGeometry(0.06, 24), hkM({color: '#e5484d', opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}));
    pitchMk.rotation.x = -Math.PI / 2;
    const impMk = new T.Mesh(new T.RingGeometry(0.045, 0.075, 28), hkM({color: '#e5484d', opacity: 0.95}));
    const hkBall = new T.Mesh(new T.SphereGeometry(BP.RADIUS, 16, 12), new T.MeshBasicMaterial({color: '#ffffff', fog: false, toneMapped: false}));
    const pathM = hkM({color: '#ff5a48', opacity: 0.92}), predM = hkM({color: '#ffb3a8', opacity: 0.55});
    hkG.add(lane, zone, zoneEdge, pitchMk, impMk, hkBall);
    const hkObj = {g: hkG, lane, zone, zoneEdge, pitchMk, impMk, ball: hkBall, pathM, predM, path: null, pred: null};

    const lit = {pavilion, env, hemi, sky, skyD, stars, ground, square, boardM, lamp, stands: [[people, '#20364a', '#111f31'], [wallM, '#ffffff', '#6a7280'], [concrete, '#8d939c', '#3e434d'], [tierM, '#5c636e', '#2b2f37'], [roofM, '#82959e', '#27394e']], glows, fills, sunDay: sun.position.clone(), flood: towers[3]};
    lit.air=B3WEATHER.create(T);
    lit.skyTime=B3LIGHT.sky(T,sky,skyNightTex(),lit.air);
    lit.shade=B3LIGHT.shadeMap(T,renderer,BP.CENTRE_Z);
    function fitLighting(design){
      lit.shade.fit([...stockBowl,...lit.pavilion.parts,...fixtures,screenM,screenFrame]);
      B3LIGHT.banks(T,scene,lit,design.boundary,R,BP.CENTRE_Z);
    }
    fitLighting(style);
    S = {wrap, canvas, renderer, scene, camera, sun, lit, hkObj, blobI, floodI, night: lsGetN(NIGHT_KEY, 1) === 1, near, far, ballM, ballSh, puff, dust, aid, aimM, overG, trail, trailPts: [], pitchM: pitch, screenF, scuffs: [], figs: {}, bat: null, raf: 0, last: 0, st: 'idle',
      look: new T.Vector3(0, 0.8, -14), camPos: new T.Vector3(0, 2.3, 5.8), loft: lsGetN(LOFT_KEY, 0) === 1, hi: lsGetN(GFX_KEY, PHONE ? 0 : 1) === 1,
      aidOn: lsGetN(AID_KEY, 0) === 1, fxQ: lsGetN(FXQ_KEY, PHONE ? 0 : 3), replayOn: lsGetN(REPLAY_KEY, 1) === 1, tv: lsGetN(CAM_KEY, 0) === 1,
      mode: 'bat', overBalls: [], aims: {}};
    S.flow = B3FLOW.machine(S);                       // S.st's moves, checked against one table (b3flow.js)
    const owner = S;
    B3BODY.startPoses();
    S.events = new AbortController();
    S.world=B3WORLD.build(T,scene,style,BP.CENTRE_Z,canvasTex);
    S.plate=stadiumPlate(renderer,scene,[...stands,...S.world.still]);
    // The renderer and wicket survive a whole series, including venue changes.
    // Replace only the stand and its artwork, retaining the shared crowd atlas.
    S.venue=style;
    S.lightMode=['day','night'][lsGetN(NIGHT_KEY,2)] || 'auto';
    S.changeVenue=design=>{
      if(S.venue.key===design.key)return;
      const old=lit.pavilion;
      lit.pavilion=makeStand(design);
      fitGround(design,lit.pavilion);
      S.mapKey=null;
      fitLighting(design);
      S.plate.replace(old.parts,lit.pavilion.parts);
      const world=S.world;
      S.world=B3WORLD.build(T,scene,design,BP.CENTRE_Z,canvasTex);
      S.plate.replace(world.still,S.world.still);
      world.dispose();
      old.dispose();
      led.material.map.dispose();
      led.material.map=ribbon(design);
      const map=boardTex(design);
      map.wrapS=T.RepeatWrapping;map.repeat.set(-8,1);
      // A FOUR/SIX graphic can still be up when the next venue loads.
      // Keep the reusable result cards and retire only the old sponsor strip.
      (lit.boardBase || boardM.map).dispose();
      lit.boardResult=null;
      lit.boardBase=boardM.map=boardM.emissiveMap=map;
      ground.material.map.dispose();
      square.material.map.dispose();
      ground.material.map=grassTex(R,design);
      square.material.map=squareTex(ground.material.map,R);
      S.venue=design;
    };
    S.atlas=wicketAtlas(renderer,scene,sun,[near,far]);
    S.timer=pipelineTimer(renderer);
    S.depthCache=shadowCache(scene,sun,ballM);
    surfaceLighting(ground.material, {blades, tiles: [2 * R / 2.1, 2 * R / 2.1], much: 0.62});
    surfaceLighting(square.material, {blades, tiles: [SQUARE[0] / 1.7, SQUARE[1] / 1.7], much: 0.5});
    surfaceLighting(pitch.material);
    surfaceLighting(creases.material);
    // Auto until he picks a level: a phone starts on Balanced and moves up or down from there, a computer starts on Sharp
    S.auto = lsGetN('bat3d.auto', S.hi || lsGetN(GFX_KEY, -1) < 0 ? 1 : 0) === 1;
    if (S.auto) S.hi = S.fxQ >= 0;
    else S.fxQ = S.hi && !lsGetN('bat3d.balanced', 0) ? 3 : 0;
    S.ro = new ResizeObserver(() => { if (S === owner && wrap.isConnected) resize(); });
    S.ro.observe(wrap);
    renderer.info.autoReset = false;
    document.addEventListener('visibilitychange', visibility, {signal:S.events.signal});
    // if the GPU drops the context anyway (a driver reset, a sleeping laptop), three.js rebuilds it when the browser
    // gives it back; draw again then, or between balls the screen stays empty until the next one is bowled
    canvas.addEventListener('webglcontextlost', ev => {
      ev.preventDefault();
      if (S === owner && wrap.isConnected) wrap.dispatchEvent(new Event('pitchlost', {bubbles:true}));
    }, {signal:S.events.signal});
    canvas.addEventListener('webglcontextrestored', () => {
      if (S === owner && wrap.isConnected && S.warm) { applyGfx(); applyNight(false); render(); }
    }, {signal:S.events.signal});
    wireInput();
    wirePanel();
    applyGfx();
    applyNight();
    S.surf = loadSurfaces(renderer).then(o => { if (S === owner) applySurfaces(o); });
  }
  /* Sharp: shadows from the sun, the optional effects (b3fx.js) and, at its top level only, the screen's full pixel
     density (up to 2x); Fast: contact shadows, 1x, drawn straight to the screen */
  function applyGfx() {
    // With both extras off use hardware MSAA and direct ACES output.
    S.plate.invalidate();
    S.atlas.invalidate();
    S.depthCache.invalidate();
    const glow = S.hi && S.fxQ >= 1 && S.bloom, shade = S.hi && S.fxQ >= 2 && S.ao;
    if (glow || shade) {
      if (!S.fx) { S.fx = B3FX.build(T, S.renderer); S.fx.night(S.night); }
      S.fx.glow = glow; S.fx.shade = shade;
    } else if (S.fx) { S.fx.dispose(); S.fx = null; }
    const shadow = S.sun.shadow, size = S.fxQ >= 2 ? 2048 : 1024;
    if (shadow.mapSize.x !== size) {
      shadow.map?.dispose(); shadow.map = null;
      shadow.mapSize.set(size, size);
    }
    updateDensity(S.wrap.clientWidth,S.wrap.clientHeight);
    S.renderer.shadowMap.enabled = S.hi; S.sun.castShadow = S.hi;
    // Changing pixel density or filtering alone does not change shader
    // defines. Only invalidate materials when enabling/disabling shadows.
    if (S.hadShadows !== S.hi) {
      S.scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
      S.hadShadows=S.hi;
    }
    resize();
  }
  // -1 Fast, 0 shadow only, 1 bloom, 2 ambient occlusion, 3 high density.
  function qualityBoundary() {
    const stats = B3FLOW.frameStats(S.fxT || []);
    const statsKey = S.q.match_key;
    if (S.planStats?.match !== statsKey) S.planStats = {match:statsKey, balls:0, adjusted:0, fallbacks:0};
    S.planStats.balls++;
    if (S.post?.adjusted) S.planStats.adjusted++;
    if (S.post?.fallback) S.planStats.fallbacks++;
    S.metrics = {...stats, ...S.counters, tier: S.hi ? S.fxQ : -1, releaseMs: S.releaseMs,
      waitMs: S.responseMs, releaseFrameMs: S.releaseFrameMs, planMs:S.planMs,
      fielding: {...S.planStats}, fallback:S.post?.fallback || null, adjusted:!!S.post?.adjusted};
    S.fxT = [];
    // Automatic scaling also works when optional effects failed to load.
    if (!S.auto || S.nextLevel != null) return;
    const level = S.hi ? S.fxQ : -1, q = B3FLOW.quality(level, S.smooth || 0, stats, level + 1 < (S.tooMuch ?? 9) ? 5 : 18);
    S.smooth = q.good;
    if (q.level < level) S.tooMuch = level;
    if (q.level !== level) S.nextLevel = q.level;
  }
  function applyTier(level) {
    S.hi = level >= 0;
    S.fxQ = Math.max(0, level);
    S.nextLevel = null;
    if (S.auto) lsPut(FXQ_KEY, level);
    applyGfx();
  }
  /* before the first ball: every material's shader compiled (in parallel where the browser can) for everything in
     the ground, the hidden parts too (the night's glows and stars, the ball, the replay's marks), as drawn into the
     effects' picture, so the first delivery does not stutter while the GPU builds them */
  /* the real sky and the surfaces' fine relief (scripts/build_surfaces.py: webui/b3tex/): KTX2 pictures, which stay
     compressed on the graphics card (the decoder picks the card's own format), and a small HDR sky for the light
     all round. Loaded once, after the first renderer exists; anything missing leaves the drawn sky and the canvas
     grain as before. */
  let SURF = null;
  const SURF_NAMES = ['grass_n', 'pitch_n', 'pad_n', 'pad_r', 'willow_n', 'willow_r'];
  function loadSurfaces(renderer) {
    if (SURF) return SURF;
    if (!LDR) return (SURF = Promise.resolve(null));
    const k2 = new LDR.KTX2Loader().setTranscoderPath('/ui/vendor/three/addons/libs/basis/').detectSupport(renderer);
    const tex = n => k2.loadAsync('/ui/b3tex/' + n + '.ktx2').then(t => { t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = B3PAINT.aniso(); return t; }).catch(() => null);
    const env = new LDR.HDRLoader().setDataType(T.FloatType).loadAsync('/ui/b3tex/sky_env.hdr').catch(() => null);
    // the sky above the horizon only, as a plain picture: a graphics card's own compression made blocks of its smooth
    // blue and hard steps in the clouds, and it is always drawn many times its size, so it needs no smaller copies
    const sky = new T.TextureLoader().loadAsync('/ui/b3tex/sky_day.jpg').then(t => {
      t.colorSpace = T.SRGBColorSpace; t.wrapS = T.RepeatWrapping; t.generateMipmaps = false; t.minFilter = T.LinearFilter;
      t.repeat.set(-1, 2); t.offset.set(0, -1); return t;
    }).catch(() => null);
    return (SURF = Promise.all([...SURF_NAMES.map(tex), env, sky]).then(r => {
      const o = {env: r[SURF_NAMES.length], sky_day: r[SURF_NAMES.length + 1]};
      SURF_NAMES.forEach((n, i) => { o[n] = r[i]; });
      return o;
    }).finally(() => k2.dispose()));
  }
  /* a surface's relief, tiled every `size` metres along u and v (sizes in the mesh's own UV units): its normal
     and roughness maps as material options; none before they have loaded */
  function relief(name, ru, rv, scale = 1) {
    const o = S && S.tex, n = o && o[name + '_n'], r = o && o[name + '_r'];
    if (!n) return {};
    const k = name + ru + '|' + rv, U = S.texUse || (S.texUse = {});
    if (!U[k]) {
      const tile = t => { if (!t) return null; const c = t.clone(); c.repeat.set(ru, rv); c.needsUpdate = true; return c; };
      U[k] = {normalMap: tile(n), roughnessMap: tile(r)};
    }
    return {normalMap: U[k].normalMap, normalScale: new T.Vector2(scale, scale), ...(U[k].roughnessMap ? {roughnessMap: U[k].roughnessMap} : {})};
  }
  function applySurfaces(o) {
    if (!S || !o) return;
    S.tex = o;
    const L = S.lit;
    // the outfield: the grass's blades every 1.5 m in place of the canvas bump; the pitch's fine cracks every metre
    const R = BP.ROPE + 14, gm = L.ground.material;
    const matt = o => { const {normalMap, normalScale} = o; return normalMap ? {normalMap, normalScale} : {}; };      // (no shine, so no map of it)
    Object.assign(gm, matt(relief('grass', 2 * R / 1.5, 2 * R / 1.5, 0.8)), {bumpMap: null});
    // The colour map carries the precise markings. The tiled relief is
    // high frequency and needs fewer taps at a grazing camera angle.
    for (const map of [gm.normalMap]) if(map) map.anisotropy=Math.min(map.anisotropy,2);
    gm.needsUpdate = true;
    const sm = L.square.material;
    Object.assign(sm, matt(relief('grass', SQUARE[0] / 1.5, SQUARE[1] / 1.5, 0.8)), {bumpMap: null});
    if (sm.normalMap) sm.normalMap.anisotropy = Math.min(sm.normalMap.anisotropy, 2);
    sm.needsUpdate = true;
    const pm = S.pitchM.material;
    Object.assign(pm, matt(relief('pitch', 3.05, 24, 1.4)), {bumpMap: null});
    for (const map of [pm.normalMap]) if(map) map.anisotropy=Math.min(map.anisotropy,4);
    pm.needsUpdate = true;
    // the day sky: the real one behind the stands (turned to the view's sun by the build; a sphere seen from inside
    // reads its picture mirrored: undone in loadSurfaces), and in the light all round
    if (o.sky_day) L.skyD = o.sky_day;
    if (o.env) {
      const pmrem = new T.PMREMGenerator(S.renderer);
      L.env.day.dispose(); L.env.day = pmrem.fromEquirectangular(envMap(false, o.env)).texture;
      pmrem.dispose();
    }
    applyNight();
  }
  /* The shaders three.js does not find by going through the scene: everyone's shadow, the depth behind the stadium's
     kept picture, and the kit put on far away. Each was made when it was first drawn, the page standing still for
     about 2 s in the first over. They are made from stand-ins: the same mesh with the other material on. */
  function warmUnseen(made) {
    const r = S.renderer, rt = r.getRenderTarget(), as = (o, m) => Object.create(o, {material: {value: m}, customDepthMaterial: {value: undefined}});
    const flip = {[T.FrontSide]: T.BackSide, [T.BackSide]: T.FrontSide, [T.DoubleSide]: T.DoubleSide};
    const make = (each, to) => made.push(r.compileAsync({traverse: each, traverseVisible() {}}, S.camera, to));
    make(cb => {
      for (const k in S.figs) for (const e of S.figs[k].equipment || []) for (const m of [e.farMat, e.nearMat]) if (m) { if (e.o.isSkinnedMesh) skinProgram(m); cb(as(e.o, m)); }
    }, S.scene);
    // the plate's depth and the shadows go into pictures of their own; shadows are drawn with no fog or sky
    r.setRenderTarget(S.shadeTo ||= new T.WebGLRenderTarget(1, 1));
    make(cb => { for (const [o, m] of S.plate.behind()) cb(as(o, m)); }, S.scene);
    S.shade ||= new T.MeshDepthMaterial();
    make(cb => S.scene.traverse(o => {
      if (!o.castShadow || !o.isMesh) return;
      for (const m of [].concat(o.material)) {
        const d = o.customDepthMaterial || S.shade;                    // (as three.js sets it for each: WebGLShadowMap)
        d.side = m.shadowSide ?? flip[m.side]; d.alphaMap = m.alphaMap || null; d.alphaTest = m.alphaTest; d.map = m.map || null;
        cb(as(o, d));
      }
    }), {traverseVisible: cb => S.scene.traverseVisible(cb)});
    r.setRenderTarget(rt);
  }
  /* when the graphics card has done all it was given: asked now and then, the page going on, where the next thing sent
     would have made the page stand still until it had */
  async function cardDone(owner) {
    const gl = S.renderer.getContext(), f = gl.fenceSync && gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!f) return;
    gl.flush();
    for (let i = 0; i < 1000 && S === owner; i++) {
      await new Promise(go => setTimeout(go, 4));
      if (gl.isContextLost() || gl.getSyncParameter(f, gl.SYNC_STATUS) === gl.SIGNALED) break;
    }
    gl.deleteSync(f);
  }
  /* every picture sent to the graphics card, one at a time with the page going on in between (and while the shaders are
     being made): all in the first frame, they held it for over a second */
  async function sendPictures(owner) {
    const all = new Set(), take = t => { if (t && t.isTexture && !t.isRenderTargetTexture && !t.isDepthTexture && !t.isFramebufferTexture && (t.image || t.source?.data)) all.add(t); };
    S.scene.traverse(o => {
      for (const m of [].concat(o.material || [])) {
        for (const k in m) take(m[k]);
        const own = m.uniforms || S.renderer.properties.get(m).uniforms || {};     // (the ones a shader of ours adds, once made)
        for (const k in own) take(own[k]?.value);
      }
    });
    let sent = 0;
    for (const t of all) {
      if (S !== owner) return;
      const p = S.renderer.properties.get(t);
      if (p.__version === t.version || !t.version) continue;
      S.renderer.initTexture(t);
      if (++sent % 4 === 0) await cardDone(owner);
    }
  }
  /* The graphics driver does the last of its work on a shader when something is first drawn with it. So everything is
     drawn once here, a few things at a time, in one pixel of the corner, with the page going on in between. */
  async function firstDraws(owner) {
    const r = S.renderer, auto = r.shadowMap.autoUpdate, culled = [], parts = [];
    // (a group's own parts each on their own: the stadium is one group)
    for (const o of S.scene.children) if (o.visible && !o.isLight) parts.push(...(o.isGroup && !o.children.some(c => c.isBone || c.isSkinnedMesh) ? o.children.filter(c => c.visible) : [o]));
    S.scene.traverse(o => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
    const one = new T.Vector4(), test = r.getScissorTest(); r.getScissor(one);
    for (const o of parts) o.visible = false;
    for (let i = 0, t = performance.now(); i < parts.length; i++) {
      parts[i].visible = true;
      r.setScissorTest(true); r.setScissor(0, 0, 1, 1); r.shadowMap.autoUpdate = false;
      if (S.fx) r.setRenderTarget(S.fx.target);
      r.render(S.scene, S.camera);
      r.setRenderTarget(null); r.shadowMap.autoUpdate = auto; r.setScissor(one); r.setScissorTest(test);
      parts[i].visible = false;
      if (performance.now() - t > 6) { await cardDone(owner); t = performance.now(); }
      if (S !== owner) break;
    }
    for (const o of parts) o.visible = true;
    for (const o of culled) o.frustumCulled = true;
  }
  async function warmUp() {
    const owner = S;
    const hint = S.wrap.querySelector('.b3-hint'), was = hint.textContent;
    hint.textContent = 'Getting the ground ready…';
    // the bodies of everyone in the middle, near and far (skins, hair and beards differ): made in the first run-up, as the
    // bowler came nearer, they held it up for most of a second
    for (const k in S.figs) if (S.figs[k].body) for (const lv of [2, 1, 0]) B3BODY.detail(S.figs[k], lv);
    const hidden = [];
    S.scene.traverse(prepareSkin);
    S.scene.traverse(o => { if (!o.visible && !o.isLight) { hidden.push(o); o.visible = true; } });
    const r = S.renderer, rt = r.getRenderTarget();
    S.scene.updateMatrixWorld();
    try {
      if (S.fx) r.setRenderTarget(S.fx.target);
      if (r.compileAsync) {
        const made = [r.compileAsync(S.scene, S.camera)];
        warmUnseen(made);
        await sendPictures(owner);
        await Promise.all(made);
        // and every one of them linked: drawing with one that is not holds the page until it is
        for (let i = 0; i < 400 && S === owner && !r.info.programs.every(p => p.isReady()); i++) await new Promise(go => setTimeout(go, 20));
      } else r.compile(S.scene, S.camera);
    } catch (e) { /* drawn as it comes, then */ }
    if (S !== owner) return;
    await sendPictures(owner);                               // (those that had not loaded the first time)
    r.setRenderTarget(rt);
    await firstDraws(owner);
    if (S !== owner) return;
    for (const o of hidden) o.visible = false;
    S.warm = true;
    hint.textContent = was;
  }
  /* the shaders of the people about to be seen close (a celebration), a figure a frame while the ball is still being
     fielded, so the first close shot of a fielder doesn't stand still while they are made */
  function warmCast() {
    const near = S.field.map(x => x.fig).filter(Boolean).sort((a, b) => Math.hypot(a.g.position.x, a.g.position.z + 10) - Math.hypot(b.g.position.x, b.g.position.z + 10));
    S.warmQ = [S.figs.bat, S.figs.ns, S.figs.bowl, ...near.slice(0, 5)].filter(f => f && f.body && !f.body.warm);
  }
  function warmNext() {
    const f = S.warmQ.shift(), r = S.renderer, rt = r.getRenderTarget(), lv = f.body.level || 0;
    f.body.warm = true;
    if (!S.warm || !f.body) return;
    B3BODY.detail(f, 0, 29, f.body.compact || 0);
    f.g.traverse(prepareSkin);
    if (S.fx) r.setRenderTarget(S.fx.target);
    try { if (r.compileAsync) r.compileAsync(f.g, S.camera, S.scene).catch(() => {}); } catch (e) { /* made as it is drawn, then */ }
    r.setRenderTarget(rt);
    B3BODY.detail(f, lv, 29, f.body.compact || 0);
  }
  function applyLighting(c) {
    const L=S.lit, sc=S.scene, {dusk,flood,warm,night}=c;
    const blend=(dest,a,b,k)=>dest.set(a).lerp(new T.Color(b),k);
    L.clock=c;
    L.pavilion(dusk);
    B3LIGHT.spill(L,flood);
    L.shade.draw(c);
    L.sky.material.map=L.skyD;
    L.skyTime(c);
    blend(sc.background,HORIZON,NIGHT_BG,dusk);
    blend(sc.fog.color,HORIZON,'#f4ae88',warm);
    sc.fog.color.lerp(new T.Color(NIGHT_FOG),dusk);
    sc.fog.near=60+30*dusk;sc.fog.far=495+45*dusk;
    sc.environment=night ? L.env.night : L.env.day;
    sc.environmentIntensity=lerp(ENV_DAY,ENV_NIGHT,dusk);
    blend(L.hemi.color,'#c4dcff','#93aeea',dusk);
    blend(L.hemi.groundColor,'#81734e','#434f42',dusk);
    L.hemi.intensity=lerp(HEMI_DAY,HEMI_NIGHT,dusk)+.19*warm;

    // Crossfade into three banks first. Reassign the shadow-casting light
    // from the sun to the fourth only when the direct sun has faded out.
    const direct=B3LIGHT.smooth(4,26,c.altitude);
    const key=1-B3LIGHT.smooth(-4,4,c.altitude);
    L.sunDay.set(c.x*90,Math.max(.05,c.y)*90,BP.CENTRE_Z+c.z*90);
    S.sun.position.copy(night ? L.flood : L.sunDay);
    S.sun.shadow.radius=night ? (L.ring?4:2.8) : 1.65+warm;
    if(night)S.sun.color.set('#f2f6ff');
    else blend(S.sun.color,'#fff0d3','#ffa668',warm);
    const strength=L.ring?1.65:L.banks.length===6?2.25:2.62;
    S.sun.intensity=night ? strength*key : 2.85*direct;
    for(const f of L.fills){
      const share=f===L.fills[1] ? .38 : .31;
      f.intensity=share*(6.05-strength*key)*flood;
    }
    S.plate.invalidate();S.atlas.invalidate();S.depthCache.invalidate();
    L.lamp.emissiveIntensity=.12+4*flood;
    L.boardM.emissiveIntensity=.25+.6*flood;
    L.stars.visible=c.altitude<-5;
    L.stars.material.color.setScalar(1-B3LIGHT.smooth(-11,-5,c.altitude));
    for(const [m,day,nt] of L.stands)blend(m.color,day,nt,dusk);
    S.trail.material.blending=night?T.AdditiveBlending:T.NormalBlending;
    S.renderer.toneMappingExposure=1.01+.09*dusk;
    if(S.rain)S.rain.exp=S.renderer.toneMappingExposure;
    L.air.reset(S);
    S.world.light(c.dusk,c.warm);
    S.fx?.night(dusk);
  }
  function applyNight(refresh=true) {
    const c=B3LIGHT.clock(S.q || {},S.venue,S.lightMode);
    S.night=c.night;
    applyLighting(c);
    const b=S.wrap.querySelector('.b3-night');
    b.textContent=c.night?'🌙':c.warm>.4?'🌇':'☀️';
    b.classList.toggle('on',c.night); b.setAttribute('aria-pressed',String(c.night));
    b.title=(S.lightMode==='auto'?'Match lighting':'Manual lighting')+' · Switch day/night (N)';
    S.wrap.querySelector('.b3-lightmode select').value=S.lightMode;
    if(refresh && (S.st==='idle' || S.st==='ready'))render();
  }
  function testLight(q) {
    const st=q.state || {};
    S.screenF.userData.paint(st.format==='test' && !st.day_night);
    applyNight(false);
  }
  function setNight(on) {
    intervalEnd();
    const mode=on==='auto'?'auto':on?'night':'day';
    lsPut(NIGHT_KEY,mode==='auto'?2:+on);
    S.lightMode=mode;
    applyNight();
  }
  // Keep native UI and input coordinates. Only Auto can undersample the
  // canvas and only between deliveries. Preserve at least 540 short-edge
  // pixels where available, particularly on narrow phones.
  function updateDensity(w,h) {
    let ratio = S.hi && S.fxQ >= 3 ? Math.min(devicePixelRatio || 1, PHONE ? 1.25 : 1.5) : 1;
    if(S.auto && S.fxQ<2 && w && h){
      const target=!S.hi ? .75 : S.fxQ===0 ? .84 : .92;
      ratio=Math.min(1,Math.max(target,540/Math.min(w,h)));
    }
    if(S.renderer.getPixelRatio()!==ratio)S.renderer.setPixelRatio(ratio);
  }
  function resize() {
    if (!S) return;
    const w = S.wrap.clientWidth || 300, h = S.wrap.clientHeight || 300;
    updateDensity(w,h);
    S.renderer.setSize(w, h, false);
    S.fx?.size(S.canvas.width, S.canvas.height, S.renderer.getPixelRatio() >= 1.5);
    S.camera.aspect = w / h; S.camera.fov = camFov();
    S.camera.updateProjectionMatrix();
    if (S.st === 'idle' || S.st === 'ready') render();
  }
  function camFov() {
    const a = S.camera.aspect || 1;
    if (S.mode === 'bowl' && !S.tv) return runFov() * (S.reduced ? 1 : 0.72);
    return S.tv ? (a < 0.9 ? 12 : 8.5) : (a < 0.9 ? 52 : 40);
  }
  function setCam(tv) {
    S.tv = tv; lsPut(CAM_KEY, tv ? 1 : 0);
    const b = S.wrap.querySelector('.b3-cam'); b.classList.toggle('on', tv); b.setAttribute('aria-pressed', tv ? 'true' : 'false');
    if (S.d && (S.st === 'ready' || S.st === 'idle')) { resetCamOnly(); render(); }
  }
  /* the batter's camera: behind him and off his line, so the length spot shows past him; to a spinner a little
     higher, to see over the keeper standing up to the stumps */
  function batCam() {
    if (S.mode === 'bowl') { bowlCam(); return; }
    S.camPos.set(0.62 * S.d.hand, S.d.spin ? 3.2 : 2.75, 5.8); S.look.set(0.1 * S.d.hand, S.d.spin ? 0.55 : 0.7, -14);
  }
  function resetCamOnly() {
    S.viewGround='';
    S.wrap.classList.remove('b3-looking');
    if (S.tv) { S.camPos.set(TV_POS[0] * S.d.hand, TV_POS[1], TV_POS[2]); S.look.set(...TV_LOOK); }
    else batCam();
    S.camera.fov = camFov(); S.camera.updateProjectionMatrix();
    S.camera.position.copy(S.camPos); S.camera.lookAt(S.look);
  }
  function crowdUp(level, dur, what) {
    SND.crowd(level, dur, what);
    if (S.reduced || S.rp) return;
    const b=S.ballM.position, z=b.z-BP.CENTRE_Z;
    const nearRope=S.venue.boundary.norm(b.x,b.z)>.68**2;
    S.cheer = {t0:performance.now(),dur:dur*1000,a:Math.min(1,level),
      angle:Math.atan2(b.x,-z),spread:nearRope ? .36 : what==='appeal' ? .06 : .12};
  }
  // The scorebook has already advanced. These are skippable broadcast
  // cutaways while waiting for the next delivery, never a second clock.
  const intervals={lunch:'Lunch',tea:'Tea',stumps:'Stumps',light:'Early close',washout:'Rain stopped play',
    injury:'Injury break',retired_hurt:'Retired hurt',replacement:'Injury replacement',
    impact:'Impact Player',new_ball:'New ball',innings:'Innings break'};
  const INTERVAL_S=4.5;
  // someone who is not in the cast of a ball (a second umpire, a physio): made once, kept for the next time
  function extraFig(key,shirt,opt){
    const f=(S.extras ||= {})[key] ||= equip(person(shirt,opt));
    if(f.g.parent!==S.scene)S.scene.add(f.g);
    return f;
  }
  function carryBat(f,bat){
    const side=runnerHand(f),hand=f[side>0?'hR':'hL'].getWorldPosition(new T.Vector3());
    const shaft=runBat(f,hand);
    placeBat(bat,hand,shaft);
    B3BODY.batHands(f,shaft,side,0,0,1,true);
  }
  const kitbag={extra:extraFig,carry:carryBat,
    ball(p){S.ballM.position.copy(p);S.ballM.scale.setScalar(.58);S.ballM.visible=true;}};
  function rainSheet(){
    S.sheet ||= B3RAIN.sheet(T,S.scene,BP.CENTRE_Z);
    S.sheet.visible=true;S.sheet.step(B3RAIN.LENGTH,0,0);
  }
  // held: the break that was on when the same ball was asked for again (the page redrawn): it goes on, not over
  function intervalStart(q,held){
    const st=q.state || {};
    if(q.nets || S.rainNext || S.rain)return;
    const change=st.innings>1 && st.overs_done==='0.0' && (st.format==='test'||st.innings===2);
    const cue=st.interval || (change && {kind:'innings',detail:st.previous?.at(-1) || st.batting+' to bat'});
    if(!cue || !Object.hasOwn(intervals,cue.kind))return;
    const {kind,detail,day}=cue;
    const key=[q.match_key,st.innings,st.pitch_balls,day,kind].join('|');
    if(key===S.lastInterval && held?.key!==key)return;
    S.lastInterval=key;
    S.interval={kind,key,t0:held?.key===key?held.t0:performance.now()};
    S.plate.invalidate();
    if(kind==='washout')rainSheet();
    S.interval.scene=B3BREAKS.stage(T,S,kind,cue,kitbag);
    // Stumps belongs to the previous evening. Don't use tomorrow's
    // morning sun, and respect the player's lighting override.
    if((kind==='stumps'||kind==='light') && S.lightMode==='auto'){
      const evening={...st,day_night:true,left_today:st.day_night?0:(st.day_overs||90)*(kind==='light'?.42:.34)};
      const c=B3LIGHT.clock({state:evening},S.venue);
      S.night=c.night;
      applyLighting(c);
    }
    S.interval.exp=S.renderer.toneMappingExposure;
    const card=S.wrap.querySelector('.b3-interval');
    card.firstElementChild.textContent=intervals[kind]+(day?' · Day '+day:'');
    card.children[1].textContent=detail || '';
    card.hidden=false;
    S.wrap.classList.add('b3-onbreak');
  }
  function intervalEnd(){
    if(!S?.interval)return;
    const {kind,scene,exp}=S.interval;
    S.interval=null;
    S.renderer.toneMappingExposure=exp;
    scene.end();
    S.ballM.visible=false;S.ballM.scale.setScalar(1);
    if(S.st==='ready'){people(0,-S.runup);pose(0);}
    if(S.sheet)S.sheet.visible=false;
    S.wrap.classList.remove('b3-onbreak');
    S.wrap.querySelector('.b3-interval').hidden=true;
    if(kind==='stumps'||kind==='light')applyNight(false);
    if(S.st==='ready'&&!S.viewGround)resetCamOnly();
    S.plate.invalidate();
  }
  function intervalStep(){
    const b=S.interval;
    if(!b)return;
    const t=(performance.now()-b.t0)/1000, f=t/INTERVAL_S;
    if(f>=1 || S.st!=='ready'){intervalEnd();return;}
    const dt=clamp(t-(b.at ?? t),0,.1);
    b.at=t;
    b.scene.step(dt,t,S.reduced?.5:f);
    if(b.kind==='light')S.renderer.toneMappingExposure=b.exp*.62;
  }
  // A short weather cutaway after an interruption. The field keeps drying
  // after the shower has passed, including when overs have been simulated.
  const RAIN_S=6;
  function rainStart(text) {
    intervalEnd();
    S.rainM ||= B3RAIN.shower(T,S.scene);
    S.rain={t0:performance.now(),exp:S.renderer.toneMappingExposure};
    S.rainM.visible=true;
    S.plate.invalidate();
    if(S.st==='ready'){
      rainSheet();
      S.rain.scene=B3BREAKS.stage(T,S,'rain',{kind:'rain'},kitbag);
      S.wrap.classList.add('b3-rainbreak');
      flash('RAIN DELAY','#cfecff');
    }else flashHint('☂ '+text);
  }
  function rainEnd() {
    S.rainNext=null;
    if(!S.rain)return;
    const {scene,exp}=S.rain;
    S.renderer.toneMappingExposure=exp;
    S.rain=null;S.rainM.visible=false;
    if(S.sheet)S.sheet.visible=false;
    if(scene){
      scene.end();
      if(S.st==='ready'){people(0,-S.runup);pose(0);}
    }
    S.wrap.classList.remove('b3-rainbreak');
    if(S.st==='ready'&&!S.viewGround)resetCamOnly();
    S.plate.invalidate();
    if(S.wrap.querySelector('.b3-flash').textContent==='RAIN DELAY')flash('');
  }
  function rainStep() {
    if(S.rainNext && S.st==='ready' && S.warm){
      rainStart(S.rainNext);S.rainNext=null;
    }
    const now=performance.now(), R=S.rain;
    const t=R ? (now-R.t0)/1000 : 0;
    // The interruption opens under an already dark sky. Light drops pick
    // up into a shower, then ease before the players return.
    const k=R?clamp(Math.min(.26+t/.95,(RAIN_S-t)/1.3),0,1):0;
    const wind=S.lit.air.step(S,now,k);
    const live=!R && !S.interval && wind.drizzle>0 && S.flow.is('ready','runup','flight','wait','post','hold','replay');
    const amount=S.interval?.kind==='washout'?.87:live?wind.drizzle:k;
    S.lensAmount=S.reduced?0:amount;
    SND.rain(amount);
    S.lensTime=wind.time;
    if(amount>0){
      S.rainM ||= B3RAIN.shower(T,S.scene);
      S.rainM.visible=true;
      S.rainM.step(S,amount,wind,live);
    }else if(S.rainM)S.rainM.visible=false;
    // umbrellas go up one by one, and stay up a little after it stops
    const up=Math.min(1,live?1.9*amount:1.5*amount);
    S.brollies=up>(S.brollies||0)||S.reduced?up:Math.max(up,S.brollies-.004);
    S.lit.pavilion.shelter?.(S.brollies,S.lit.clock.dusk);
    if(!R)return;
    S.renderer.toneMappingExposure=R.exp*(1-.2*k);
    if(t>=RAIN_S){rainEnd();return;}
    if(R.scene){
      const dt=clamp(t-(R.at ?? t),0,.1);R.at=t;
      R.scene.step(dt,t,S.reduced?.5:t/RAIN_S);
    }
  }
  function crowdStep() {
    const now=performance.now(), c=S.cheer;
    if(c && now-c.t0>=c.dur)S.cheer=null;
    const cheering=S.cheer && !S.reduced && !S.rp;
    const seconds=cheering?(now-c.t0)/1000:now/1000;
    const strength=cheering?c.a*Math.min(1,(c.dur-now+c.t0)/600):-1;
    S.lit.pavilion.react(seconds,strength,S.reduced?0:1,c?.angle,c?.spread);
    const P=S.post;
    const result=P && (S.st==='post'||S.st==='hold') && S.said && !S.show &&
      S.postT-P.sayT<2.6 ? P.board : null;
    const L=S.lit;
    if ((result||null)!==(L.boardResult||null)) {
      L.boardResult=result;
      L.boardBase ||= L.boardM.map;
      L.boardCards ||= {};
      const map=result ? (L.boardCards[result] ||= resultBoard(result)) : L.boardBase;
      L.boardM.map=L.boardM.emissiveMap=map;
      S.plate.invalidate();
    }
  }
  // Reuse the perimeter mesh and switch its diffuse and illuminated faces together.
  function resultBoard(word) {
    const map=canvasTex(1024,96,(g,w,h)=>{
      const accent=word==='WICKET'?'#ff5968':word==='SIX'?'#ffcf44':'#39e2ce';
      g.fillStyle='#07192d';g.fillRect(0,0,w,h);
      g.fillStyle=accent;g.fillRect(0,0,w/2,h);
      g.font='900 84px Arial';g.textAlign='center';g.textBaseline='middle';
      for (let i=0;i<2;i++) {
        g.fillStyle=i?accent:'#07192d';
        g.fillText(word,w*(.25+.5*i),h*.55,w*.44);
      }
    });
    map.wrapS=T.RepeatWrapping;map.repeat.set(-32,1);
    return map;
  }
  /* how much of a body is drawn, by how tall (drawn pixels) he is on the screen (B3BODY.detail): all of it over
     110 px, the far body under it, the far body in one piece under 45 px (where a part's picture is a few pixels:
     its mean colour is what shows). Each change back up waits for 20% more, so one standing near a line does not
     flicker between the two. */
  // One shared index per mould. Retain the original UVs, weights and normals by
  // selecting an existing vertex per cell instead of moving the skinned surface.
  const reducedTo = [new WeakMap(), new WeakMap()];
  function reducedGear(g, mid) {
    const reduced = reducedTo[+!!mid];
    if (reduced.has(g)) return reduced.get(g);
    if (!g.index) return g;
    // gear fitted to one man's shape takes the same triangles as the mould it came from
    const mould = g.userData.of && reducedGear(g.userData.of, mid);
    const step = mid ? 0.0085 : g.name.startsWith('bat_') ? 0.012 : 0.019;
    // a hat's brim is thinner than a cell: its top and its underside are gathered apart
    const up = g.name === 'hat' ? g.attributes.normal : null;
    const p = g.attributes.position.array, idx = g.index.array, cells = new Map(), n = mould ? 0 : idx.length;
    const remap = new Uint16Array(p.length / 3), keys = new Float64Array(p.length / 3), out = [], seen = new Set();
    // a point with no direction can't stand for its neighbours: they would be drawn unlit, pure white or black
    const nor = g.attributes.normal?.array, bare = i => nor && !nor[3*i] && !nor[3*i+1] && !nor[3*i+2];
    for (let i = 0; n && i < remap.length; i++) {
      const key = Math.round(p[3*i]/step) + 512*Math.round(p[3*i+1]/step) + 262144*Math.round(p[3*i+2]/step) + (up && up.getY(i) < 0 ? 0.5 : 0);
      if (!cells.has(key) || bare(cells.get(key)) && !bare(i)) cells.set(key, i);
      keys[i] = key;
    }
    for (let i = 0; n && i < remap.length; i++) remap[i] = cells.get(keys[i]);
    for (let i = 0; i < n; i += 3) {
      const a = remap[idx[i]], b = remap[idx[i+1]], c = remap[idx[i+2]];
      if (a === b || b === c || a === c) continue;
      const key = (a*65536 + b)*65536 + c;
      if (!seen.has(key)) { out.push(a,b,c); seen.add(key); }
    }
    if (mould ? mould === g.userData.of : !out.length || out.length > 0.85 * n) { reduced.set(g, g); return g; }
    const low = new T.BufferGeometry();
    for (const [k, v] of Object.entries(g.attributes)) low.setAttribute(k, v);
    low.setIndex(mould ? mould.index : out);
    low.boundingSphere = g.boundingSphere;
    reduced.set(g, low);
    g.addEventListener('dispose', () => { low.dispose(); reduced.delete(g); });
    return low;
  }
  // Layer 29 belongs exclusively to the directional shadow camera. A pad
  // or helmet casts one silhouette even at the closest replay distance.
  function registerGear(f, root) {
    f.equipment ||= [];
    const parts = [];
    root.traverse(o => { if (o.isMesh && o.geometry.name && GEAR?.[o.geometry.name]) parts.push(o); });
    for (const o of parts) {
      const full = o.geometry, name = full.name;
      const trim = /(_in|_lining|_straps?|_band|_palm|_cuff|_grille|helmet_pad)$/.test(name);
      const low = name==='hat_band' ? full : trim ? null : reducedGear(full);
      if (o.castShadow && low && !o.isSkinnedMesh) {
        const proxy = new T.Mesh(low, o.material);
        proxy.layers.set(29); proxy.castShadow = true;
        o.add(proxy);
        if (!/^(helmet|cap|hat|bat_)/.test(name)) (f.gearShade ||= []).push(proxy);
      }
      o.castShadow = false;
      f.equipment.push({o, full, low, mid: name.startsWith('hat') ? full : reducedGear(full, true)});      // (a hat's brim is too thin to gather)
    }
  }
  // (A batter's two pads were once drawn as pairs of instances, nine draws fewer: writing the two places into the
  // instance buffer each frame made the browser wait for the card, 17 ms to send a frame instead of 8.)
  // level: 0 all of it, 1 fewer triangles, 2 the silhouette without its trimmings
  function gearLevel(f, level) {
    if (f.gearFar === level) return;
    f.gearFar = level;
    const far = level === 2;
    // from there his body's own shadow is the shape of him: his pads' would not show in it
    for (const o of f.gearShade || []) o.visible = !far;
    for (const o of f.trim || []) {
      o.visible = !far;
      const full = o.userData.full ||= o.geometry;
      if (!far) o.geometry = level ? reducedGear(full, true) : full;
    }
    for (const {o, full, low, mid, farMat,nearMat} of f.equipment || []) {
      if(farMat){
        o.material=far?farMat:nearMat;
        if(far)skinProgram(farMat);
      }
      if (low || !far) o.geometry = far ? low : level && mid ? mid : full;
      if (!low) o.layers.set(far ? 31 : 0);
    }
  }
  const LEVEL_PX = [110, 62];
  // over 110 px, the close body: whole from 560, with fewer triangles from 330, fewer again under that (B3TAILOR)
  const NEAR_PX = [560, 330];
  // Evaluate the pad shell in the shin frame, independent of the previous
  // frame's correction. Lining, straps and trim travel with the rigid shell.
  function fitPad(mount, position, bounds, maxLift=Infinity) {
    const m=mount.parent.matrixWorld.elements;
    const x=m[1], y=m[5], z=m[9], base=m[13]+z*.012;
    let low=bounds ? base+x*(x<0?bounds.max.x:bounds.min.x)+y*(y<0?bounds.max.y:bounds.min.y)
      +z*(z<0?bounds.max.z:bounds.min.z) : -Infinity;
    if(low<.003){
      low=Infinity;
      const p=position.array;
      for(let i=0;i<p.length;i+=3) low=Math.min(low,base+x*p[i]+y*p[i+1]+z*p[i+2]);
    }
    const push=Math.min(maxLift,Math.max(0,.003-low))/Math.max(1e-6,x*x+y*y+z*z);
    if (!push && !mount.position.lengthSq()) return;
    mount.position.set(x*push,y*push,z*push);
    mount.updateMatrixWorld(true);
  }

  function keeperContacts(f) {
    if (!f?.keeperPads) return;
    const hit=MAT.keeperHit;
    if (!hit) return;
    const k=f.g.scale.y;
    const volume=(out,joint,y,z,r)=>{
      const a=joint.matrixWorld.elements;
      out.set(a[12]+a[4]*y+a[8]*z,a[13]+a[5]*y+a[9]*z,a[14]+a[6]*y+a[10]*z,r*k);
    };
    volume(hit.chest,f.spine,.35,.01,.148);
    volume(hit.waist,f.spine,.14,0,.125);
    volume(hit.left,f.keeperPads[0],0,.04,.091);
    volume(hit.right,f.keeperPads[1],0,.04,.091);
    volume(hit.leftEnd,f.keeperPads[0],-.34,.039,.067);
    volume(hit.rightEnd,f.keeperPads[1],-.34,.039,.067);
    const b=S.ballM;
    hit.ball.set(b.position.x,b.position.y,b.position.z,b.visible ? BP.RADIUS*1.9*b.scale.x+.001 : 0);
  }
  /* from behind him his eyes, brows and lashes are the far side of his head: three draws for nothing, and the batting
     view is behind the striker. Past 40 degrees from straight behind they are drawn, long before they can be seen. */
  function faceAway(f, eye) {
    const bd = f.body, h = f.faceFrame;
    if (!h) return;
    const e = h.matrixWorld.elements, x = eye.x - e[12], y = eye.y - e[13], z = eye.z - e[14];
    const away = (x * e[8] + y * e[9] + z * e[10]) / (Math.hypot(x, y, z) * Math.hypot(e[8], e[9], e[10])) < -0.77;
    if (away === !!bd.away) return;
    bd.away = away;
    if (!bd.faceMats || bd.faceMats[0].some((m, i) => m !== bd.close.material[i] && bd.close.material[i] !== MAT.unseen)) {
      const none = MAT.unseen ||= new T.MeshBasicMaterial({visible: false}), all = bd.close.material;
      bd.faceMats = [all, all.map((m, i) => B3BODY.facial(i) ? none : m)];
    }
    bd.close.material = bd.faceMats[+away];
  }
  function details() {
    const cam = S.camera, k = (S.canvas.height / Math.min(1,S.renderer.getPixelRatio())) / (2 * Math.tan(cam.fov * D2R / 2)), cp = cam.position;
    for (const n in S.figs) {
      const f = S.figs[n];
      if (!f.body || !f.g.visible) continue;
      const px = 1.8 * f.g.scale.y * k / Math.max(0.1, cp.distanceTo(f.g.position)), was = f.body.level || 0;
      let lv = 0;
      for (const lim of LEVEL_PX) if (px < lim * (lv < was ? 1.2 : 1)) lv++;
      // Preserve the bowler's authored jersey at the end of the run-up.
      if (n === 'bowl' && lv === 2 && px > 32) lv = 1;
      if ((n==='ns' || n==='ump' || n==='keep') && lv===2 && px>42) lv=1;
      const had = f.body.compact || 0, tier = px >= NEAR_PX[0] * (had > 0 ? 1.12 : 1) ? 0 : px >= NEAR_PX[1] * (had > 1 ? 1.12 : 1) ? 1 : 2;
      B3BODY.detail(f, lv, 29, tier);
      const bd=f.body;
      if (bd.skinLevel!==lv || bd.skinSource!==bd.mesh.material || bd.skinFlat!==bd.flat) {
        prepareSkin(bd.proxy);prepareSkin(bd.lo);prepareSkin(bd.flat);prepareSkin(bd.close);
        bd.skinLevel=lv;bd.skinSource=bd.mesh.material;bd.skinFlat=bd.flat;
      }
      gearLevel(f, lv > 0 ? 2 : tier === 2 ? 1 : 0);
      if (lv === 0 && bd.close) faceAway(f, cp);
      if (lv===0 && bd.close && typeof B3TAILOR!=='undefined')
        B3TAILOR?.portrait?.(f,!bd.away && !tier && px>850);
      if (lv<2 && f.faceRole && typeof B3TAILOR !== 'undefined') B3TAILOR?.update?.(f,S);
    }
  }
  /* The players' contact shadows and floodlight shadows (three each at night) were a mesh each, 4 draws a player, 56
     in all for 112 triangles: the browser's cost of a draw, not the drawing, was what they cost. Each player keeps
     his own (placed, turned and shown as before: floodShadows), out of the cameras' sight, and they are
     drawn here as two batches of instances, the same picture in two draws. */
  const SHADOW_MAX = 24, SHADOW_HIDE = 31;
  function shadowBatch() {
    const B = S.blobI, F = S.floodI;
    let nb = 0, nf = 0;
    const slots = F.userData.slots ||= [];
    for (const k in S.figs) {
      const f = S.figs[k];
      if (f.g.visible === false) continue;
      // wear() has just updated the ankle matrices. Fade contact by
      // shrinking its footprint as each boot lifts off the wicket.
      for(let side=0;side<2;side++){
        const foot=side ? f.ankleR : f.ankleL;
        if(!foot || nb>=2*SHADOW_MAX) continue;
        const e=foot.matrixWorld.elements, weight=1-T.MathUtils.smoothstep(e[13],.09,.31);
        if(weight<=0) continue;
        const stamp=B.userData.stamp;
        stamp.makeScale(.52*weight,1,.52*weight).setPosition(e[12],.009,e[14]);
        B.put(nb++,stamp);
      }
      // A change of pose doesn't move a projected floodlight strip. Reuse
      // all three matrices until the root moves or the lights switch.
      const cache=f.shadowRoot ||= new T.Matrix4();
      const moved=!cache.equals(f.g.matrixWorld) || f.shadowNight!==S.night;
      if(moved){cache.copy(f.g.matrixWorld);f.shadowNight=S.night;}
      for (const m of f.flood || []) if (m.visible && nf < 3 * SHADOW_MAX) {
        if(moved)m.matrixWorld.multiplyMatrices(f.g.matrixWorld,m.matrix);
        if(moved || slots[nf]!==m){F.put(nf,m.matrixWorld);slots[nf]=m;}
        nf++;
      }
    }
    B.shown(nb); F.shown(nf);
  }
  // Shadow maps normally process players even behind the match camera.
  // Keep an actor when either the body or its projected shadow can enter
  // the shot. Restore visibility immediately for replay and inspection.
  function outsideView(){
    const cam=S.camera;
    cam.updateMatrixWorld();
    const c=S.cull ||= {view:new T.Frustum(),clip:new T.Matrix4(),bounds:new T.Sphere(),hidden:[]};
    const {view,clip,bounds,hidden}=c;
    view.setFromProjectionMatrix(clip.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse),
                                  cam.coordinateSystem,cam.reversedDepth);
    const sun=S.sun.position, dx=sun.x/sun.y, dz=(sun.z-BP.CENTRE_Z)/sun.y;
    const stretch=Math.hypot(dx,dz);
    for(const key in S.figs){
      const g=S.figs[key].g;
      if(!g.visible)continue;
      const radius=3.35*Math.max(1,g.scale.y);
      bounds.center.copy(g.position);bounds.center.y+=1;
      bounds.radius=radius;
      if(view.intersectsSphere(bounds))continue;
      if(S.hi){
        bounds.center.set(g.position.x-dx,0,g.position.z-dz);
        bounds.radius=radius*Math.hypot(1,stretch)+.2;
        if(view.intersectsSphere(bounds))continue;
      }
      hidden.push(g);g.visible=false;
    }
    return hidden;
  }
  /* where everything is, before it is drawn. three.js would work out all of it again on every draw of the scene; the
     players' joints have just been done (wear), those out of the shot aren't drawn, so of a player only the rest. */
  function placeScene() {
    const men = S.placed ||= new Map();
    men.clear();
    for (const k in S.figs) men.set(S.figs[k].g, S.figs[k]);
    for (const o of S.scene.children) {
      const f = men.get(o);
      if (!f || !f.body) o.updateMatrixWorld();
      else if (o.visible) for (const c of o.children) if (c !== f.pelvis) c.updateMatrixWorld(true);
    }
  }
  const render = () => {
    // nothing is drawn before the warm-up: a first look at the empty ground made its shaders one by one, the page
    // standing still, where warmUp has the driver make them all at once beside it
    if (!S.warm) return;
    // the footwork pad only while it can be used (from between balls to the shot), out of the way of what follows
    const fo = S.flow.is('ready', 'runup', 'flight') && !S.shot && S.mode !== 'bowl';
    // bowling: the balls, the marker and the over's marks only while he aims (not over the last ball's result)
    const ai = S.mode === 'bowl' && S.st === 'ready' && !S.shot;
    if (ai !== S.aimOn) { S.aimOn = ai; S.wrap.querySelector('.b3-bowl').hidden = !ai; S.aimM.visible = S.overG.visible = ai; }
    if (fo !== S.feetOn) { S.feetOn = fo; S.wrap.classList.toggle('b3-nofeet', !fo); }
    mapDraw(performance.now());
    if(S.viewGround && S.st==='ready')S.world.view(S.camera,S.viewGround);
    S.timer.begin();
    crowdStep();
    intervalStep();
    rainStep();
    floodShadows();
    const info = S.renderer.info;
    info.reset();
    const hidden=outsideView();                               // (nothing more is worked out for those out of the shot)
    try {
      if((S.rain || S.interval) && S.st==='ready'){
        const wickets=S.sheet?.visible||S.interval?.kind==='innings'?[S.near.g,S.far.g]:[];
        const scene=(S.rain||S.interval).scene, on=f=>!!scene && (scene.waiting || scene.crew.has(f));
        const men=Object.values(S.figs).filter(f=>!on(f)).map(f=>f.g);
        const bats=[[S.bat,S.figs.bat],[S.nsBat,S.figs.ns]].filter(([,f])=>!on(f)).map(([b])=>b);
        for(const obj of [...wickets,...bats,S.aimM,S.overG,S.aid,...men]){
          if(obj?.visible){hidden.push(obj);obj.visible=false;}
        }
      }
      details();
      for (const k in S.figs) {
        const f=S.figs[k];
        if (!f.g.visible) continue;
        B3BODY.wear(f);
        // A pad can give on impact, but should stay strapped to the shin.
        for (const {mount,shell} of f.padMounts || [])
          fitPad(mount,shell.attributes.position,shell.boundingBox,f.keeperPads?Infinity:.10);
      }
      if (S.figs.keep?.g.visible) keeperContacts(S.figs.keep);
      shadowBatch();
      S.dust.visible = S.dust.material.opacity > 0; S.puff.visible = S.puff.material.opacity > 0;
      placeScene();
      if(S.hi)S.atlas.update(S.camera);
      S.timer.submit();
      S.plate.begin(S.camera);
      if (S.fx) S.fx.render(S.scene, S.camera);
      else S.renderer.render(S.scene, S.camera);
      if(S.lensAmount>0){
        S.lens ||= B3RAIN.lens(T);
        S.lens.draw(S,S.lensAmount,S.lensTime);
      }
    } finally {
      S.plate.end();
      S.timer.end(info);
      for(const g of hidden)g.visible=true;
      hidden.length=0;
    }
    if (S.counters) {
      S.counters.calls = Math.max(S.counters.calls, info.render.calls);
      S.counters.triangles = Math.max(S.counters.triangles, info.render.triangles);
      S.counters.textures = info.memory.textures;
      S.counters.geometries = info.memory.geometries;
    }
  };

  // a new figure made ready to be drawn, once: its gloves and gear in batches, its skin, its shadows
  function equip(f) {
    if(f.equipped)return f;
    f.equipped=true;
    if(f.gloveParts)gloveBatch(f,f.gloveParts);
    f.gloveParts=null;
    registerGear(f, f.g);
    f.g.traverse(prepareSkin);
    for (const o of f.flood || []) if (o) {
      // The instanced shadow pass is the sole consumer of these transforms.
      o.removeFromParent();
      o.layers.set(SHADOW_HIDE);
    }   // drawn by shadowBatch
    return f;
  }
  /* the people for this ball: batter (from the question), bowler, non-striker, keeper, fielders from the field the
     2D view would show (HL.plan: phase and the bowler's plan), converted to metres. Retire only changed roles. */
  function cast(q, d) {
    // Keep only the previous delivery's active roster. A role can reuse
    // its rig only when all inputs to person() and bat fitting still match.
    const old=new Map();
    for(const f of Object.values(S.figs)){
      old.set(f.slot,f);
    }
    const stats=S.roster={built:0,reused:0,retired:0};
    const player=(shirt,opt)=>{
      const slot=opt.actorKey || opt.pro;
      const record=slot==='bat'?q.striker:slot==='ns'?q.non_striker:null;
      const signature=JSON.stringify([shirt,opt,record?.look?.gear,!!S.tex,!!S.night]);
      const prev=old.get(slot);
      if(prev?.appearance===signature){
        old.delete(slot);
        stats.reused++;
        prev.g.visible=true;
        prev.g.scale.copy(prev.homeScale);
        prev.g.rotation.set(0,0,0);
        if (prev.fieldGrip) { B3BODY.grip(prev,0.5,0.4); prev.fieldGrip=false; }
        prev.ph=0;prev.moving=false;prev.ftStart=false;
        prev.gearFar=undefined;
        prev.lookState?.set(0,0,0,0);
        prev.clothMotion=null;
        for(const [joint,p,r] of prev.restJoints){
          joint.position.copy(p);
          joint.quaternion.copy(r);
        }
        // Reset the distance hysteresis for a new camera and invalidate
        // the last pose, but keep all the fitted geometry and GPU buffers.
        if(prev.body){
          prev.body.level=undefined;prev.body.compact=0;
          prev.body.w.last?.fill(NaN);
        }
        return prev;
      }
      const f=person(shirt,opt);
      f.slot=slot;f.appearance=signature;
      f.homeScale=f.g.scale.clone();
      f.restJoints=[];
      f.pelvis.traverse(o=>{
        if(o.isGroup)f.restJoints.push([o,o.position.clone(),o.quaternion.clone()]);
      });
      stats.built++;
      return f;
    };
    S.figs = {};
    const add = (k, f, x, z, face) => {
      f.g.position.set(x, 0, z); f.g.rotation.y = face;
      if(f.g.parent!==S.scene)S.scene.add(f.g);
      S.figs[k] = f;
      return equip(f);
    };
    const h = d.hand;
    // (bowling, the question is the fielding side's: its team bowls and the other bats)
    const mine = q.team, other = (typeof CAP !== 'undefined' && (CAP.teams || []).find(t => t && t !== q.team)) || '';
    // (by the question's side, not the view's: the nets opened while bowling bat the match's striker, the other side's)
    const fielding = q.side === 'bowl', batTeam = fielding ? other : mine, opp = fielding ? mine : other;
    // a Test: both sides in white, the side's colour on the trims, the writing, the caps and the helmets
    const whites = String((q.state || {}).format || '') === 'test' ? '#f3f0e7' : null, whiteLegs = whites ? '#f1eee4' : undefined;
    const batCol = whites || (typeof tcol === 'function' && batTeam && tcol(batTeam).c) || '#1868ce';
    const bowlCol = whites || (typeof tcol === 'function' && opp && tcol(opp).c) || '#efac2a';
    S.world.teams(batCol,bowlCol);
    // each side's kit: the team's colour, its accent on the trims, its own colour for the writing; the players'
    // names and numbers on their backs (a number from the name; the fielders get one each)
    const TC = t => (typeof tcol === 'function' && t ? tcol(t) : null);
    const sideKit = (t, name, seed) => {
      const c = TC(t), sur = name ? String(name).trim().split(/\s+/).pop() : '';
      const acc = c && c.a && c.a[0] === '#' ? c.a : null;
      if (whites && c) return {whites: true, accent: helmetOf(t), text: helmetOf(t), short: c.short, badge: c.c, name: sur, num: 1 + Math.floor(rng('num|' + (name || seed) + t)() * 98)};
      return {accent: acc || (t ? undefined : (seed === 'bowler' ? '#005653' : '#58d8ee')), text: (c && c.f) || '#ffffff', short: c ? c.short : '', badge: c ? c.c : undefined,
        name: sur, num: 1 + Math.floor(rng('num|' + (name || seed) + t)() * 98)};
    };
    const kit = (seed, o) => ({seed, legs: o.legs, kit: sideKit(batTeam, seed, seed), ...o});
    // helmets in the team's colour: a dark shade of a dark kit, the accent of a light one (Australia's green)
    const helmetOf = t => {
      const c = TC(t);
      if (!c) return '#1b2a4a';
      const col = new T.Color(c.c), lum = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
      return lum > 0.35 && c.a && c.a[0] === '#' ? c.a : '#' + col.multiplyScalar(0.42).getHexString();
    };
    const capCol = whites ? helmetOf(opp) : bowlCol;
    add('bat', player(batCol, kit(q.striker.name, {pro:'bat', look: q.striker.look, pads: true, gloves: '#f4f4f4', helmet: helmetOf(batTeam), legs: whiteLegs || batCol})), -0.42 * h, -1.05, h * Math.PI / 2);
    S.bat0 = S.figs.bat.g.position.clone();                 // where he takes guard (his footwork moves him from it)
    const batId = p => p && p.look && p.look.gear && p.look.gear.bat, bladeOf = p => p && p.look && p.look.gear && p.look.gear.blade;
    const matchBat=(f,record)=>{
      if(!f.matchBat){
        f.matchBat=makeBat(batId(record),bladeOf(record),!!f.trim);
        registerGear(f,f.matchBat);
      }
      f.matchBat.visible=true;
      if(f.matchBat.parent!==S.scene)S.scene.add(f.matchBat);
      return f.matchBat;
    };
    S.bat=matchBat(S.figs.bat,q.striker);

    // the non-striker backs up as the ball is bowled (from 0.5 m to 1.6 m from his stumps), bat in hand
    add('ns', player(batCol, kit(q.non_striker && q.non_striker.name, {pro:'ns', look: q.non_striker && q.non_striker.look, pads: true, gloves: '#f4f4f4', helmet: helmetOf(batTeam), legs: whiteLegs || batCol})), -(Math.sign(d.relX) || 1) * 1.1, -BP.PITCH_LEN + 1.6, 0);   // the far side from the bowler's run-in
    S.nsBat=matchBat(S.figs.ns,q.non_striker);
    S.figs.ns.running=S.figs.bat.running=null;
    // the umpire stands a little to the other side from where the bowler runs past him
    add('ump', player('#f2f2f2', {pro:'ump', kit:{}, seed: 'ump' + q.over, hat: '#f2f2f2', legs: '#23262b'}), -(Math.sign(d.relX) || 1) * 0.32, -BP.PITCH_LEN - 2.3, 0);
    // the bowler: sized and placed so that his hand is at the release point at the release (b3body.js)
    add('bowl', player(bowlCol, {pro:'bowl', seed: q.bowler && q.bowler.name, look: q.bowler && q.bowler.look, cap: d.spin && capCol, legs: whiteLegs, grip: 0.65, kit: sideKit(opp, q.bowler && q.bowler.name, 'bowler')}), d.relX, -BP.PITCH_LEN - 14, 0);
    S.bowlD = {rel: new T.Vector3(...d.path[0].p), arm: d.arm, spin: d.spin, wrist: d.wrist, fast: d.fast, crease: -BP.PITCH_LEN + BP.CREASE};
    B3BODY.fitBowler(S.figs.bowl, S.bowlD);
    // the keeper: well back for pace (behind the camera), up at the stumps for spin, crouched and wide of the
    // camera's line so he does not hide the ball
    const kz = d.spin ? 0.9 : 12, kx = d.spin ? 0.75 * h : 0.35 * h;
    // the fielding side as themselves when the game sends its XI (q.field: names and appearance records), the
    // keeper its keeper and the others in the fielding positions in turn; else made-up fielders by position
    const XI = (q.field || []).filter(Boolean), kp = XI.find(p => p.keeper), others = XI.filter(p => !p.keeper);
    add('keep', player(bowlCol, {pro:'keep', seed: kp ? kp.name : 'keeper' + opp, look: kp && kp.look, kit: sideKit(opp, kp ? kp.name : '', 'keeper'), pads: true, keeper: true, gloves: '#f0f0f0', helmet: d.spin ? helmetOf(opp) : null, cap: d.spin ? null : capCol, legs: whiteLegs}), kx, kz, Math.PI);
    S.keeper = new T.Vector3(kx, 0.6, kz - 0.3);
    const e = {innings: (q.state || {}).innings || 0, over: q.over, ball: q.ball, n: 0, batter_id: q.striker.id, phase: q.phase,
      plan: (q.side === 'bowl' && S.plan) || (q.bowler && q.bowler.bars) || fieldMood(q), fmt: (q.state || {}).format || undefined, bowler: q.bowler && q.bowler.name, fresh: (q.striker.balls || 0) < 6, hand: h < 0 ? 'left' : 'right', bowl_type: d.spin ? 'spin' : 'pace', runs: 0};
    const K = BP.ROPE / 150, boundary=S.venue.boundary;
    // each keeps his place in the field from over to over; the one who bowls gives his to the one who has just bowled
    const was = (S.spots && S.spots.match === q.match_key && S.spots.side === opp && S.spots.who) || [], still = was.map(n => others.find(p => p.name === n));
    for (const p of still) if (p) others.splice(others.indexOf(p), 1);
    const spots = Array.from({length: 9}, (_, i) => still[i] || others.shift());
    S.spots = {match: q.match_key, side: opp, who: spots.map(p => p && p.name)};
    S.field = HL.plan(e).field.map((f,fieldIndex) => {
      let x = (f.p.x - 160) * K, z = -1.05 + (f.p.y - 192) * K;
      if(f.deep){
        // Preserve the captain's distance in from the rope, leaving room
        // for the walk-in. Slips, keeper and ring stay at cricket distances.
        const p=[0,0,-1.05], a=Math.atan2(x,-z-1.05)/D2R;
        const dist=Math.hypot(x,z+1.05), inset=Math.max(4,BP.toRope(p,a)-dist);
        const scale=(boundary.toRope(p,a)-inset)/dist;
        x*=scale; z=(z+1.05)*scale-1.05;
      }
      const pl = spots[fieldIndex], bat = /short leg|silly/.test(f.name);     // under the batter's nose: helmet and pads
      const fg = add('f_' + f.name, player(bowlCol, {pro:'field', actorKey:'field'+fieldIndex, seed: pl ? pl.name : f.name + opp, look: pl && pl.look, cap: bat ? null : capCol, legs: whiteLegs, ...(bat ? {helmet: helmetOf(opp), pads: true} : {}), kit: sideKit(opp, pl ? pl.name : '', 'field' + fieldIndex)}), x, z, Math.atan2(-x, -1.05 - z));
      if (!pl) fg.g.scale.setScalar(0.94 + 0.12 * rng('h' + f.name + opp)());   // not all one height: 1.65 to 1.86 m
      // in front of square they walk in with the bowler, 1.5 m (the ring) or 2.5 m (the deep), and are set at the release
      const home = new T.Vector3(x, 0, z), inn = new T.Vector3(-x, 0, -1.05 - z).normalize().multiplyScalar(z < -2 ? (f.deep ? 2.5 : 1.5) : 0);
      return {name: f.name, who: pl && pl.name, close: Math.hypot(x, z + 1.05) < 6, deep: f.deep, a: f.a, home, walk: home.clone().sub(inn), fig: fg, prof: athlete(f.name + opp, f.deep)};
    });
    for(const f of old.values()){
      f.g.removeFromParent();
      f.matchBat?.removeFromParent();
      B3BODY.undress(f);stats.retired++;
    }
    // the bowler and the keeper field too (and take the returns at their ends)
    S.bowlerF = {name: 'bowler', fig: S.figs.bowl, prof: {...athlete('bowler' + (q.bowler && q.bowler.name), false), react: 0.3}};
    S.keeperF = {name: 'keeper', fig: S.figs.keep, prof: {...athlete('keeper' + opp, false), react: 0.2, dive: 2.3}};
  }
  /* the field a computer captain has out, on the bars' scale (3 in and saving runs, 5 usual, 7 after wickets): men round
     the bat with the new ball and just after a wicket, on the ropes for a long stand or when the batters must hit */
  function fieldMood(q) {
    const s = q.state || {}, ps = s.partnership || {}, on = q.striker || {}, off = q.non_striker || {};
    if (q.nets || s.runs === undefined) return 5;
    const lb = s.balls_left, need = s.target && lb > 0 ? 6 * (s.target - s.runs) / lb : null;
    if (need !== null && need < 4 && lb > 30) return 7;                  // only wickets can win it
    if (need !== null && need > 11) return 3;
    if (q.over <= 2 || (s.wkts && (ps.balls || 0) < 9 && q.phase !== 'death')) return 7;
    return (ps.runs || 0) >= 50 || Math.min(on.balls || 0, off.balls || 0) > 20 && (ps.runs || 0) >= 35 ? 3 : 5;
  }
  /* a fielder's legs and arm (ballphys.js: FIELDER): reaction 0.18-0.25 s in the ring (walking in), 0.24-0.3 s in
     the deep, top speed 6.9-7.9 m/s, a dive of 1.8-2.2 m, and a throw of 24-31 m/s (elite cricketers throw about
     30 m/s, 110 km/h, from the stretch: section 9.8) */
  function athlete(seed, deep) {
    const r = rng('athlete|' + seed);
    return {...BP.FIELDER, react: deep ? U(r, 0.24, 0.3) : U(r, 0.18, 0.25), vmax: U(r, 6.9, 7.9), dive: U(r, 1.8, 2.2), thr: U(r, 24, 31)};
  }

  /* ------------------------------------------------------------------ input */
  function wireInput() {
    const c = S.canvas;
    // (a pointer the browser does not know as down, as a scripted one, cannot be captured: the drag works without)
    const capture = ev => { try { c.setPointerCapture(ev.pointerId); } catch (e) { /* not a live pointer */ } };
    c.addEventListener('pointerdown', ev => {
      SND.wake();
      // A tap skips a cutaway: a ray from a sideline camera is no target to
      // bowl at, and the coming ball has not been asked for yet.
      if(S.st==='ready' && (S.interval || S.rain)){
        ev.preventDefault();intervalEnd();rainEnd();render();return;
      }
      // what a tap does is what the state allows (b3flow.js): end the tracking, bowl the next ball, or start a swipe
      if (S.flow.can('untrack')) { ev.preventDefault(); trkStop(); return; }
      if (S.flow.can('release')) {
        ev.preventDefault();
        if (ctlOf() !== 'swipe' || S.bowled) { release(ev.timeStamp); return; }
        // swiping the ball: the finger's path, graded when it lifts (swipeGo)
        capture(ev);
        S.bswp = {id: ev.pointerId, pts: [ptOf(ev)]};
        swipeDraw(ev, true);
        return;
      }
      if (S.flow.can('aim')) { ev.preventDefault(); capture(ev); S.aimPtr = ev.pointerId; aimAtScreen(ev); return; }
      if (S.mode === 'bowl') return;
      if (S.flow.can('next') && NEXT && S.q && !S.goBusy) { ev.preventDefault(); goNext(); return; }
      if (!S.flow.can('shot') || S.shot) return;
      c.setPointerCapture(ev.pointerId);
      S.ptr = {x: ev.clientX, y: ev.clientY, t: ev.timeStamp, id: ev.pointerId};
      S.ptrT = (ev.timeStamp - S.t0) / 1000;               // he has committed: the bat starts down (preAt)
      swipeDraw(ev, true);
      ev.preventDefault();
    });
    c.addEventListener('pointermove', ev => {
      if (S.aimPtr === ev.pointerId && S.flow.can('aim')) { aimAtScreen(ev); return; }
      if (S.bswp && S.bswp.id === ev.pointerId) { S.bswp.pts.push(ptOf(ev)); swipeDraw(ev); return; }
      if (S.swp && S.swp.id === ev.pointerId) swipeDraw(ev);
      const p = S.ptr;
      if (!p || p.id !== ev.pointerId || S.shot) return;
      const dx = ev.clientX - p.x, dy = ev.clientY - p.y;
      if (Math.hypot(dx, dy) < 22) return;
      S.ptr = null;
      // screen: 0 up, + right. Behind the batter, up the screen is straight back past the bowler; in the TV view
      // the batter faces the camera, so down the screen is straight and right is his leg side (a right-hander)
      const sa = S.tv ? Math.atan2(-dx, dy) / D2R : Math.atan2(dx, -dy) / D2R;
      played({intent: S.loft ? 'loft' : 'ground', angle: sa * S.d.hand, at: ev.timeStamp});
    });
    c.addEventListener('pointerup', ev => {
      if (S.aimPtr === ev.pointerId) { S.aimPtr = null; return; }
      if (S.bswp && S.bswp.id === ev.pointerId) { S.bswp.pts.push(ptOf(ev)); swipeEnd(); swipeGo(ev.timeStamp); return; }
      if (S.swp && S.swp.id === ev.pointerId) swipeEnd();
      const p = S.ptr;
      if (!p || p.id !== ev.pointerId) return;
      S.ptr = null;
      if (!S.shot) played({intent: 'block', at: p.t});
    });
    c.addEventListener('pointercancel', () => { S.ptr = null; S.aimPtr = null; S.bswp = null; if (S.swp) swipeEnd(); });
    S.wrap.querySelector('.b3-loft').onclick = () => setLoft(!S.loft);
    S.keys = ev => {
      // (shown: in the page, or in full screen, where it is fixed and so has no offsetParent)
      if (!S || !S.wrap.isConnected || !(S.wrap.offsetParent || S.full) || /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName)) return false;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;                       // the browser's own: copy, find, reload
      if (S.drs && ev.target.closest && ev.target.closest('.b3-drs')) return false;    // Review / Accept: the button's key
      if (S.calKey) return S.calKey(ev);
      SND.wake();
      if (ev.key === 'l' || ev.key === 'L') { setLoft(!S.loft); return true; }
      if (ev.key === 'm' || ev.key === 'M') { setSound(!SND.isOn()); return true; }
      if (ev.key === 'n' || ev.key === 'N') { setNight(!S.night); return true; }
      if (ev.key === 'f' || ev.key === 'F') { setFull(!S.full); return true; }
      if ((ev.key === 'c' || ev.key === 'C') && S.flow.can('camera')) { setCam(!S.tv); return true; }
      if (ev.key === 'Escape' && S.full && !document.fullscreenElement) { setFull(false); return true; }
      if ((ev.key === 't' || ev.key === 'T') && S.flow.can('track') && S.lastHk) { trkStart(); return true; }
      if (S.flow.can('untrack')) { if (ev.key === ' ' || ev.key === 'Enter' || ev.key === 'Escape' || ev.key === 't' || ev.key === 'T') { trkStop(); return true; } return false; }
      if (S.mode === 'bowl') return bowlKey(ev);
      if (NETS && S.flow.can('next') && (ev.key === ' ' || ev.key === 'Enter')) { goNext(); return true; }
      if (S.flow.can('skip')) {
        if (ev.key === ' ' || ev.key === 'Enter') { skip(); return true; }
        return false;
      }
      // footwork, as the bowler runs in or the ball comes: W forward, S back, E down the pitch, A and D across
      if (S.flow.can('feet') && !S.shot && !ev.repeat) {
        const f = {w: 'front', s: 'back', e: 'out', a: -1, d: 1}[ev.key.toLowerCase()];
        if (f !== undefined) { feetKey(f); return true; }
      }
      if (!S.flow.can('shot') || S.shot) return S.flow.can('feet');      // (the keys are the view's while the ball is coming)
      if (ARROWS[ev.key] && !ev.repeat) { chordKey(ev); return true; }
      if (ev.key === ' ' || ev.key === 'Enter') { played({intent: 'block', at: ev.timeStamp}); return true; }
      return false;
    };
    S.keysUp = ev => { if (ARROWS[ev.key] && S.held) S.held.delete(ev.key); };
    addEventListener('keyup', ev => { if (S && S.keysUp) S.keysUp(ev); }, {signal:S.events.signal});
    addEventListener('blur', () => { if (S && S.held) S.held.clear(); }, {signal:S.events.signal});
    for (const b of S.wrap.querySelectorAll('.b3-feet button')) {
      b.addEventListener('click', ev => {
        // A physical press acts on pointerdown. Keyboard and assistive clicks have no pointer.
        if (ev.detail === 0) {
          const f = b.dataset.f;
          feetKey(f === 'L' ? -1 : f === 'R' ? 1 : f);
        }
      });
      b.addEventListener('pointerdown', ev => {
        ev.preventDefault(); ev.stopPropagation(); SND.wake();
        const f = b.dataset.f;
        feetKey(f === 'L' ? -1 : f === 'R' ? 1 : f);
      });
    }
    for (const b of S.wrap.querySelectorAll('.b3-ctlset button')) b.onclick = () => setCtl(b.dataset.ctl);
    setCtl(ctlOf());
    for (const group of S.wrap.querySelectorAll('.b3-kinds, .b3-nets-k, .b3-level, .b3-ctlset')) {
      group.onkeydown = ev => {
        const delta = {ArrowLeft:-1, ArrowUp:-1, ArrowRight:1, ArrowDown:1}[ev.key];
        if (!delta) return;
        const buttons = [...group.querySelectorAll('button')], i = buttons.indexOf(ev.target);
        if (i < 0) return;
        ev.stopPropagation(); ev.preventDefault();
        const next = buttons[(i + delta + buttons.length) % buttons.length];
        next.click(); next.focus({preventScroll:true});
      };
    }
    S.wrap.querySelector('.b3-kinds').addEventListener('click', ev => {
      const b = ev.target.closest('button[data-k]');
      if (b && S.flow.can('aim')) setKind(b.dataset.k);
    });
    S.wrap.addEventListener('click', ev => {
      if (ev.target !== c) return;
      if (S.flow.can('skip')) skip();
    });
  }
  /* on to the end of the ball: past the replay, or on from the ball's play to the next */
  function skip() {
    if (S.show) showNext();
    else if (S.flow.is('replay')) rpStop(true);
    else if (S.flow.is('post') && S.post && (S.post.show || []).some(c => c.kind !== 'over')) {     // his score is seen, however quick the tap
      flash(S.post.label, S.post.color); if (!S.said) { S.said = true; tvLand(S.res || {}); }
      S.flow.go('hold'); S.holdT = 0; showStart();
    } else finish();
  }
  /* the finger's streak (as swipe games show it): drawn while the finger moves, fading once it lifts */
  function swipeDraw(ev, start) {
    const r = S.canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    const sv = S.wrap.querySelector('.b3-sw');
    if (start) { S.swp = {id: ev.pointerId, pts: []}; sv.classList.remove('off'); }
    const P = S.swp.pts;
    P.push([x, y]);
    if (P.length > 24) P.shift();
    const dd = P.length > 1 ? 'M' + P.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L') : '';
    for (const pa of sv.querySelectorAll('path')) pa.setAttribute('d', dd);
  }
  function swipeEnd() { S.swp = null; S.wrap.querySelector('.b3-sw').classList.add('off'); }

  /* the arrows: eight directions, two keys together for a diagonal (the second within 45 ms of the first; the shot is
     timed from the first). Behind the batter, up is straight; in the TV view, down. The field angles, clockwise from
     straight on the screen: straight, through the off side, square, behind square (third man), behind (over the
     keeper), fine leg, square leg, midwicket and long on (a right-hander's, behind him). */
  const ARROWS = {ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]};
  const OCT = [0, 30, 75, 140, 180, -140, -75, -30];
  function chordKey(ev) {
    S.held = S.held || new Set();
    S.held.add(ev.key);
    if (!S.chord) S.chord = {t: ev.timeStamp, loft: S.loft || ev.shiftKey, timer: setTimeout(chordGo, 45)};
    else if (S.held.size >= 2) { clearTimeout(S.chord.timer); chordGo(); }
  }
  function chordGo() {
    const c = S.chord; S.chord = null;
    if (!c || S.shot || !S.flow.can('shot')) return;
    let x = 0, y = 0;
    for (const k of S.held || []) { x += ARROWS[k][0]; y += ARROWS[k][1]; }
    if (!x && !y) return;
    const o = ((Math.round(Math.atan2(x, y) / (Math.PI / 4)) % 8) + 8 + (S.tv ? 4 : 0)) % 8;
    played({intent: c.loft ? 'loft' : 'ground', angle: OCT[o] * S.d.hand, at: c.t});
  }

  /* footwork: f 'front', 'back', 'out', or a side of the screen (-1 left, 1 right), which is his off or leg side by
     how he bats and where the camera is */
  function feetKey(f) {
    if (f === -1 || f === 1) f = f * S.d.hand * (S.tv ? -1 : 1) > 0 ? 'off' : 'leg';
    setFeet(f);
  }
  /* he moves his feet: once a ball, from the bowler's run-in until it is nearly on him (down the pitch, the earlier
     the further, up to 1.5 m; started in the last 0.35 s it is only a stride forward). The ball is then met where
     his feet have taken him (contactAt). */
  function setFeet(kind) {
    if (!S.d || S.shot || S.fw || !S.flow.can('feet')) return false;
    const d = S.d, t = S.st === 'runup' ? S.realT - S.runup : S.simT, left = d.tc - t;
    let k = kind, adv = 0;
    if (k === 'out') { if (left < 0.35) k = 'front'; else adv = 0.5 + clamp((left - 0.35) / 0.4, 0, 1); }
    if (left < ((k === 'leg' || k === 'off') ? 0.22 : 0.25)) { flashHint('Too late to move your feet'); return false; }
    S.fw = {kind: k, t0: t, adv};
    contactAt(d, S.fw);
    feetShow(k);
    return true;
  }
  function flashHint(txt) {
    const h = S.wrap.querySelector('.b3-hint');
    h.textContent = txt; clearTimeout(S.hintT);
    S.hintT = setTimeout(() => { if (h.textContent === txt) h.textContent = ''; }, 1200);
  }
  function feetShow(k) {
    if (!S || !S.wrap) return;
    const side = k === 'off' || k === 'leg' ? ((k === 'off' ? 1 : -1) * (S.d ? S.d.hand : 1) * (S.tv ? -1 : 1) > 0 ? 'R' : 'L') : k;
    for (const b of S.wrap.querySelectorAll('.b3-feet button')) b.classList.toggle('on', !!k && b.dataset.f === side);
    S.wrap.querySelector('.b3-feet').classList.toggle('used', !!k);
  }

  /* ------------------------------------------------------------------ bowling (docs/bowling_plan.md) */
  /* The person bowls; the batter is the engine's. Between balls he aims (a marker on the pitch, dragged or moved with
     the arrows; its colour and word the length) and picks the ball (ballsFor: keys 1-6). Bowl starts the run-up; a
     tap as the meter's dot crosses its mark (his front foot landing, REL_LEAD before the release) is the release: how
     near the ball goes to the marker (bowlBall: releaseK). At the release the ball is drawn (bowlBall, makeDelivery)
     and sent; the engine rolls the outcome given where it pitched and passed; the computer's batter (b3cpu.js) plays
     the stroke that shows it, and the rest is the batting view's (plan, the field, the replay). */
  // well back behind the stumps on a longer lens, as television's camera at that end (TV_POS, nearer and lower):
  // the umpire and the non-striker small in front, not a wall, and the whole pitch in sight for aiming. A little
  // to the other side from where he runs in: standing at his mark 10 m in front, he is at the edge of the picture,
  // not in front of the pitch
  // the bowler's view: a long lens high behind his arm, as the television has it, so the umpire and the bowler are below
  // the length he bowls. Closer on the batter's end while he aims; it eases out as he runs in (bowlLens: k 0 to 1)
  const BOWL_POS = [1.2, 7.8, -BP.PITCH_LEN - 27], BOWL_LOOK = [0, 0.7, -3.4], RUN_LOOK = [0, 0.6, -6.4];
  // the release meter's timings, the confidence, the scatter's k and what the engine is told: b3ball.js
  const {REL_LEAD, REL_W, REL_SPAN, relErr, relWord} = B3BALL;
  const LEN_COL = {yorker: '#ff8a5c', full: '#ffd84a', good: '#2ee88a', short: '#4aa8ff', 'full toss': '#ff5d5d'};
  const bowlSide = () => -(Math.sign(S.d.relX) || 1);
  function bowlCam() {
    S.camPos.set(BOWL_POS[0] * bowlSide(), BOWL_POS[1], BOWL_POS[2]); S.look.set(...(S.reduced ? RUN_LOOK : BOWL_LOOK));
  }
  function bowlLens(k) {
    if (S.tv || S.reduced) return;
    k = clamp(k, 0, 1); k = k * k * (3 - 2 * k);
    S.look.set(...BOWL_LOOK).lerp(new T.Vector3(...RUN_LOOK), k);
    S.camera.fov = lerp(0.72, 1, k) * runFov(); S.camera.updateProjectionMatrix();
    S.camera.position.copy(S.camPos); S.camera.lookAt(S.look);
  }
  const runFov = () => (S.camera.aspect < 0.9 ? 18 : 14);
  /* his balls, his aim (kept for him from ball to ball and over to over), the over's marks */
  function bowlUI(q) {
    const on = S.mode === 'bowl';
    S.aimOn = null;                                          // (shown or not by render)
    relShow(false);
    if (!on) return;
    const kinds = ballsFor(q), name = q.bowler.name, prev = S.aims[name];
    S.kinds = kinds;
    S.aim = prev && kinds.includes(prev.kind) ? prev : {...aimFor(q, kinds[0]), kind: kinds[0]};
    S.aims[name] = S.aim;
    S.wrap.querySelector('.b3-kinds').innerHTML = kinds.map((k, i) =>
      `<button type="button" data-k="${k}" role="radio" title="${BALLS[k]} (${i + 1})"><small>${i + 1}</small>${BALLS[k]}</button>`).join('');
    setKind(S.aim.kind, true);
    overShow();
  }
  /* mark the chosen one of a row of radio buttons */
  function radio(sel, chosen) {
    for (const b of S.wrap.querySelectorAll(sel)) {
      const on = chosen(b);
      b.setAttribute('role', 'radio'); b.tabIndex = on ? 0 : -1;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
    }
  }
  function setKind(k, keep) {
    if (!S.kinds || !S.kinds.includes(k)) return;
    if (!keep) { S.aim = {...aimFor(S.q, k, S.aim), kind: k}; S.aims[S.q.bowler.name] = S.aim; }
    radio('.b3-kinds button', b => b.dataset.k === k);
    aimShow();
  }
  /* the marker where he aims, coloured by the length it would be at his pace, and the words for it */
  function aimShow() {
    const a = S.aim, h = S.d.hand, b = B3BALL.bowlerOf(S.q);
    a.y = clamp(a.y, -0.5, 14); a.line = clamp(a.line, -1.2, 1.4);
    S.aimM.position.set(a.line * h, 0.012, -a.y);
    const len = a.y < 0.25 ? 'full toss' : HK.word(a.y, b.spin, b.pace || (b.spin ? 22 : 36));
    for (const m of S.aimM.children.slice(0, 2)) m.material.color.set(LEN_COL[len]);
    const line = a.line < -0.3 ? 'down leg' : a.line < -0.12 ? 'on the pads' : a.line <= 0.12 ? 'at the stumps'
      : a.line <= 0.35 ? 'outside off' : 'wide of off';
    const L = len === 'full toss' ? 'Full toss' : LEN_WORD[len];
    // his form (plan 4.2, 4.6): the spread his control, tiredness and confidence give at a middling release, drawn
    // as a band along the pitch (one sd each way: two balls in three pitch inside it) and said in words
    const k = formK(), sd = B3BALL.SD_LEN * k * (b.spin ? B3BALL.SPIN_LEN : 1), band = S.aimM.userData.band;
    band.scale.set(0.9, 2 * sd, 1);
    const tired = B3BALL.tiredK(b.spin, S.q.bowler.spell), c = confOf();
    const form = [`spread &plusmn;${sd.toFixed(1)} m`, tired > 1.001 ? `<span class="bad">tiring</span>` : 'fresh',
      c > 0.35 ? '<span class="ok">confident</span>' : c < -0.35 ? '<span class="bad">rattled</span>' : ''].filter(Boolean).join(' · ');
    S.wrap.querySelector('.b3-aimw').innerHTML = `<b style="color:${LEN_COL[len]}">${L}</b>, ${line} <span class="muted">${a.y.toFixed(1)} m</span><br><small>${form}</small>`;
    if (S.st === 'ready') render();
  }
  /* his confidence (plan 4.6; B3BALL.confNext), kept for him through the match, and the k his scatter has before
     the release (B3BALL.formK: control x tiredness x confidence) */
  const confOf = () => (S.confs && S.q && S.confs[S.q.bowler.name]) || 0;
  const confK = () => B3BALL.confK(confOf());
  const formK = () => B3BALL.formK(S.q, confOf());
  function confNote(e) {
    if (!S.bowled || !e) return;
    S.confs = S.confs || {};
    S.confs[S.q.bowler.name] = B3BALL.confNext(confOf(), S.bowled.q, e);
  }
  /* the pitch under the finger: the camera's ray to the ground */
  function aimAtScreen(ev) {
    const r = S.canvas.getBoundingClientRect(), C = S.camera;
    const v = new T.Vector3(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(C).sub(C.position);
    if (v.y >= -1e-4) return;
    const t = -C.position.y / v.y, x = C.position.x + v.x * t, z = C.position.z + v.z * t;
    S.aim.y = -z; S.aim.line = x * S.d.hand;
    aimShow();
  }
  /* keys while he bowls: 1-6 the ball, the arrows the aim (up the screen is up the pitch, towards the batter: fuller),
     Space or Enter bowls, then lets it go */
  function bowlKey(ev) {
    const k = ev.key;
    if (S.flow.can('release') && (k === ' ' || k === 'Enter')) { release(ev.timeStamp); return true; }
    // (on past the fielding, the replay and the pause, as in the batting view)
    if (S.flow.can('skip') && (k === ' ' || k === 'Enter')) { skip(); return true; }
    if (!S.flow.can('aim')) return S.flow.is('runup', 'flight', 'wait');
    if (/^[1-9]$/.test(k) && S.kinds && S.kinds[+k - 1]) { setKind(S.kinds[+k - 1]); return true; }
    const step = ev.shiftKey ? 0.05 : 0.25, side = 0.04 * S.d.hand;   // (screen right is the camera's -x)
    if (k === 'ArrowUp') { S.aim.y -= step; aimShow(); return true; }
    if (k === 'ArrowDown') { S.aim.y += step; aimShow(); return true; }
    if (k === 'ArrowLeft') { S.aim.line += side; aimShow(); return true; }
    if (k === 'ArrowRight') { S.aim.line -= side; aimShow(); return true; }
    if ((k === ' ' || k === 'Enter') && S.flow.can('next')) { goNext(); return true; }
    return false;
  }
  /* the release meter: a dot running to the mark (the front foot landing), the window green round it */
  const relW = () => REL_W * (LEVELS[levelOf()] || LEVELS.normal).w;
  function relShow(on) {
    const el = S.wrap.querySelector('.b3-rel');
    el.hidden = !on || levelOf() === 'easy';
    if (!on) return;
    const w = 50 * relW() / REL_SPAN;
    el.querySelector('.b3-rel-win').style.cssText = `left:${50 - w}%;width:${2 * w}%`;
    el.querySelector('.b3-rel-mid').style.cssText = `left:${50 - w / 4}%;width:${w / 2}%`;
    el.querySelector('.b3-rel-w').textContent = ctlOf() === 'swipe' ? 'Swipe up towards the batter' : 'Tap as the dot crosses the line';
    el.classList.remove('done');
  }
  function relStep() {
    if (S.relTap !== null) return;
    const x = clamp(50 + 50 * (S.realT - (S.runup - REL_LEAD)) / REL_SPAN, 0, 100);
    S.wrap.querySelector('.b3-rel-dot').style.left = `${x}%`;
  }
  function release(ts, settle = true) {
    if (S.relTap !== null || S.bowled) return;
    const t = Math.max(0, (ts - S.runStart) / 1000);           // Use the event timestamp even if rendering dropped a frame.
    const e = relErr(t, S.runup, relW());
    S.relTap = e;
    const el = S.wrap.querySelector('.b3-rel');
    el.querySelector('.b3-rel-dot').style.left = `${clamp(50 + 50 * e * relW() / REL_SPAN, 0, 100)}%`;
    el.querySelector('.b3-rel-w').textContent = relWord(e);
    el.classList.add('done');
    SND.wake();
    if (settle) settleBall();
  }
  /* the bowling controls (plan 3.2): Normal (the marker and a tap) or Swipe (one swipe as he runs in) */
  const CTL_KEY = 'lo.bowlctl';
  const ctlOf = () => { try { return localStorage.getItem(CTL_KEY) === 'swipe' ? 'swipe' : 'normal'; } catch (e) { return 'normal'; } };
  function setCtl(k) {
    lsPut(CTL_KEY, k);
    radio('.b3-ctlset button', b => b.dataset.ctl === k);
  }
  const ptOf = ev => { const r = S.canvas.getBoundingClientRect(); return {x: ev.clientX - r.left, y: ev.clientY - r.top, t: ev.timeStamp}; };
  /* the swipe has ended: graded (B3BALL.swipeBall), timed where the finger lifted, its wobble added to the error */
  function swipeGo(ts) {
    const pts = S.bswp.pts; S.bswp = null;
    if (S.bowled || S.relTap !== null) return;
    const r = B3BALL.swipeBall(pts, {H: S.canvas.clientHeight, hand: S.d.hand, spin: S.d.spin, kind: S.aim.kind, kinds: S.kinds});
    if (!r.ok) { flashHint('Swipe up the screen, towards the batter'); return; }
    S.swipeRes = r;
    release(ts, false);
    if (S.relTap !== null && r.pen > 0) S.relTap += (S.relTap < 0 ? -1 : 1) * r.pen;
    settleBall();
    const len = r.aim.y < 0.25 ? 'Full toss' : LEN_WORD[HK.word(r.aim.y, S.d.spin, B3BALL.bowlerOf(S.q).pace)];
    S.wrap.querySelector('.b3-rel-w').textContent = `${BALLS[r.kind] || r.kind}, ${len.toLowerCase()} · ${relWord(S.relTap)}${r.pen >= 0.3 ? ', wobbly' : ''}`;
  }
  /* the ball, drawn from his aim and release, and sent: once he has tapped (about 0.3 s before it leaves the hand)
     nothing about it changes any more. Sent only as it left the hand, a fast ball gave the engine 0.2 s to answer
     before the batter had to start his stroke, and slowed in the air when it took longer. */
  function settleBall() {
    if (S.settled) return;
    const q = S.q, sw = S.swipeRes, e = S.relTap === null ? null : S.relTap;
    const a = sw ? {...sw.aim, kind: sw.kind} : S.aim;               // (swiped: where the swipe put it)
    const bowled = bowlBall(q, {kind: a.kind, aim: {y: a.y, line: a.line}, e, level: levelOf(), conf: confK()});
    const started = performance.now();
    const d = makeDelivery(q, bowled);
    S.releaseMs = performance.now() - started;
    S.settled = {d, bowled};
    S.bowledRec = B3BALL.bowledRecord(d, bowled);            // what the engine is told
    if (S.onBall) S.onBall(S.bowledRec);
  }
  /* he lets it go */
  function letGo() {
    settleBall();
    const {d, bowled} = S.settled;
    S.d = d; S.bowled = bowled; S.waitFrom = 0;
    if (S.aidOn && d.bounce) S.aid.position.set(d.bounce.p[0], 0.01, d.bounce.p[2]);
    S.aid.visible = !!(S.aidOn && d.bounce);
    S.bowlD.rel.set(...d.path[0].p);
    if (S.relTap === null) { S.wrap.querySelector('.b3-rel-w').textContent = relWord(null); S.wrap.querySelector('.b3-rel').classList.add('done'); }
    setTimeout(() => { if (S && S.mode === 'bowl' && !S.flow.is('runup')) relShow(false); }, 900);
    if (S.res && !S.shot) cpuPlay(S.res);                    // (the answer was here before the ball left his hand)
  }
  /* the engine's ball, shown by the computer's batter (b3cpu.js): the stroke, when he swings (in timing windows from
     the moment), where it met the bat; the rest as played() does it for the person's swipe */
  function cpuPlay(e) {
    const d = S.d, cs = B3CPU.shotFor(d, e, S.q);
    if (cs.fw && !S.fw) { S.fw = {kind: cs.fw.kind, t0: S.simT, adv: cs.fw.adv || 0}; contactAt(d, S.fw); }
    const shot = {intent: cs.intent, angle: cs.angle, fw: S.fw, feet: S.fw ? S.fw.kind : null, cpu: cs.why};
    if (shot.intent === 'block' || shot.intent === 'leave') shot.angle = cs.contact === 'edge' || cs.contact === 'miss' ? cs.angle : d.ideal;
    shot.stroke = shot.intent === 'leave' ? null : cs.stroke || B3SHOT.choose(d, shot);
    const W = judge(d, {...shot, t: d.tc - LEAD}, S.q).W || 75;
    shot.t = Math.max(S.simT, d.tc - LEAD + cs.dt * W / 1000);
    shot.err = cs.dt * W; shot.W = W; shot.dirOk = null;
    shot.q = cs.contact === 'miss' ? -0.6 : cs.contact === 'edge' ? -0.25 : shot.intent === 'leave' ? 0.2 : shot.intent === 'block' ? 0.35
      : e.wicket ? 0.05 : (e.runs || 0) >= 4 ? 0.8 : 0.45;
    S.shot = shot;
    const late = (d.stumpsAt ? d.stumpsAt.t : d.tc + 0.06) - 0.015;
    S.tcEff = shot.intent === 'leave' ? Math.max(d.tc, S.simT) : clamp(shot.t + LEAD, d.tc - 0.04, Math.max(d.tc, late));
    S.ptrT = Math.max(S.simT, shot.t - 0.1);                   // the downswing starts (preAt)
    if (cs.contact) {
      const m = meet(d, shot, S.q, S.tcEff) || {u: 0, v: 0, uM: 0, moved: 0};
      shot.meet = {...m, cls: cs.contact, edge: cs.edge, thick: cs.thick};
      if (cs.contact === 'miss') { shot.meet.u = Math.sign(cs.dt || 1) * (95 + Math.abs(cs.dt) * 20); shot.meet.v = Math.max(m.v || 0, -100); }
      if (cs.contact === 'middle') shot.meet.v = clamp(m.v || 0, -100, 100);
      shot.contact = cs.contact;
    } else { shot.meet = null; shot.contact = null; }
    if (shot.contact === 'miss' && d.padT < S.tcEff) S.tcEff = Math.max(d.padT, S.simT);
    S.contact = BP.at(d.path, S.tcEff);
    S.track = shot.contact === 'miss' || shot.intent === 'leave' ? track(d, shot.intent !== 'leave') : null;
  }
  /* this over's balls where they pitched, coloured by what came of them */
  function overNote(e) {
    const d = S.d;
    if (!d || !d.bounce || !e) return;
    const col = e.wicket ? '#ff5d5d' : e.extra === 'w' || e.extra === 'nb' ? '#f0b44a' : e.runs >= 4 ? '#2ee88a' : e.runs > 0 ? '#4aa8ff' : '#9aa4b2';
    S.overBalls.push({x: d.bounce.p[0], z: d.bounce.p[2], col});
    overShow();
  }
  function overShow() {
    const ms = S.overG.children;
    ms.forEach((m, i) => {
      const b = S.overBalls[S.overBalls.length - ms.length + i] || (S.overBalls.length < ms.length ? S.overBalls[i] : null);
      m.visible = !!b;
      if (b) { m.position.set(b.x, 0.011, b.z); m.material.color.set(b.col); }
    });
  }

  /* the next ball, from a tap on the view or its Bowl button */
  function goNext() {
    if (S.flow.can('untrack')) trkStop();
    if (!NEXT || !S.flow.can('next')) return;
    S.goBusy = true; S.wrap.querySelector('.b3-go').hidden = true;
    try { NEXT(); } finally { setTimeout(() => { if (S) S.goBusy = false; }, 400); }
  }
  /* full screen: the view fills the screen (the Fullscreen API where there is one, landscape on a phone that allows
     it; else the page's own full-window mode, as on an iPhone, where only video goes full screen) */
  /* It is the page that goes full screen, with the view over all of it, not the view alone: who bowls, who is in next,
     the innings break and the end of the match are the page's own sheets, and they open over the view (style.css:
     b3-maxed). FULL is what he asked for, so it lasts while the view comes and goes: over balls played in 2D and
     from match to match, until he turns it off or leaves the match (leave). */
  let FULL = false;
  if (typeof document !== 'undefined') document.addEventListener('fullscreenchange', () => { if (FULL && !document.fullscreenElement) { if (S) setFull(false); else FULL = false; } });
  function fillPage(on) {
    S.full = on;
    S.wrap.classList.toggle('b3-max', on);
    document.body.classList.toggle('b3-maxed', on);
  }
  function setFull(on) {
    FULL = on;
    const w = S.wrap, page = document.documentElement;
    fillPage(on);
    if (on) {
      if (page.requestFullscreen && document.fullscreenEnabled && !document.fullscreenElement) page.requestFullscreen({navigationUI: 'hide'}).then(() => {
        try { const o = screen.orientation; if (o && o.lock && matchMedia('(pointer: coarse)').matches) o.lock('landscape').catch(() => {}); } catch (e) { /* not on this device */ }
      }).catch(() => {});
    } else if (document.fullscreenElement === page) document.exitFullscreen().catch(() => {});
    const b = w.querySelector('.b3-full'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    resize();
  }
  function setLevel(k) {
    lsPut(LEVEL_KEY, k);
    radio('.b3-level button', b => b.dataset.lv === k);
  }
  function setLoft(on) {
    S.loft = on; lsPut(LOFT_KEY, on ? 1 : 0);
    const b = S.wrap.querySelector('.b3-loft'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function wirePanel() {
    const pn = S.wrap.querySelector('.b3-panel'), rg = pn.querySelector('input'), out = pn.querySelector('.b3-off span');
    const show = () => {
      if (!offsetSet()) rg.value = autoOffset();
      out.textContent = `${rg.value > 0 ? '+' : ''}${rg.value} ms${offsetSet() ? '' : ' (automatic)'}`;
      pn.querySelector('.b3-off-auto').hidden = !offsetSet();
    };
    show();
    rg.oninput = () => { lsPut(OFFSET_KEY, rg.value); show(); };
    pn.querySelector('.b3-off-auto').onclick = () => { lsDel(OFFSET_KEY); show(); };
    S.offShow = show;
    const help = S.wrap.querySelector('.b3-help');
    const closeHelp = () => { pn.hidden = true; help.focus({preventScroll:true}); };
    const views=pn.querySelector('.b3-grounds select');
    views.onchange=()=>{
      if(S.st!=='ready')return;
      intervalEnd();
      rainEnd();
      closeHelp();
      S.viewGround=views.value;
      S.wrap.classList.toggle('b3-looking',!!views.value);
      if(!views.value)resetCamOnly();
      cancelAnimationFrame(S.raf);render();idle();
    };
    help.onclick = () => {
      if (!pn.hidden) return closeHelp();
      views.value=S.viewGround || '';
      views.disabled=S.st!=='ready';
      pn.hidden = false; show();
      pn.scrollTop = 0;
      ([...pn.querySelectorAll('button,input,select')].find(el => el.offsetWidth && !el.disabled && el.tabIndex >= 0) || pn).focus({preventScroll:true});
    };
    pn.onkeydown = ev => {
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); closeHelp(); }
      if (ev.key === 'Tab') {
        const items = [...pn.querySelectorAll('button,input,select')].filter(el => el.offsetWidth && !el.disabled && el.tabIndex >= 0);
        if (items.length && ev.target === items[ev.shiftKey ? 0 : items.length - 1]) {
          ev.preventDefault(); items[ev.shiftKey ? items.length - 1 : 0].focus();
        }
      }
    };
    pn.querySelector('.b3-close').onclick = closeHelp;
    const gx = pn.querySelector('.b3-gfx select');
    gx.value = S.auto ? 'auto' : !S.hi ? 'fast' : S.fxQ ? 'sharp' : 'balanced';
    gx.onchange = () => {
      S.auto = gx.value === 'auto';
      S.smooth = 0;
      lsPut('bat3d.auto', +S.auto);
      lsPut(GFX_KEY, +(gx.value !== 'fast'));
      lsPut('bat3d.balanced', +(gx.value === 'balanced'));
      S.nextLevel = gx.value === 'fast' ? -1 : gx.value === 'balanced' ? 0 : S.auto ? 2 : 3;
      if (S.flow.is('ready', 'idle')) applyTier(S.nextLevel);
    };
    for (const effect of ['bloom', 'ao']) {
      const input = pn.querySelector('.b3-' + effect + ' input');
      S[effect] = input.checked = !!lsGetN('bat3d.' + effect, 0);
      input.onchange = () => {
        S[effect] = input.checked;
        lsPut('bat3d.' + effect, +input.checked);
        S.nextLevel ??= S.hi ? S.fxQ : -1;
        if (S.flow.is('ready', 'idle')) applyTier(S.nextLevel);
      };
    }
    const motion = pn.querySelector('.b3-motion input');
    S.reduced = motion.checked = !!lsGetN('bat3d.reduced', +matchMedia('(prefers-reduced-motion: reduce)').matches);
    motion.onchange = () => { S.reduced = motion.checked; lsPut('bat3d.reduced', +S.reduced); };
    const ai = pn.querySelector('.b3-aid input');
    ai.checked = S.aidOn;
    ai.onchange = () => { S.aidOn = ai.checked; lsPut(AID_KEY, S.aidOn ? 1 : 0); };
    const sc = pn.querySelector('.b3-sndc input');
    sc.onchange = () => setSound(sc.checked);
    const volume = pn.querySelector('.b3-volume input');
    volume.value = SND.volume();
    volume.oninput = () => SND.setVolume(volume.valueAsNumber);
    S.wrap.querySelector('.b3-snd').onclick = () => setSound(!SND.isOn());
    const tk = pn.querySelector('.b3-talkc input'), tw = pn.querySelector('.b3-wordsc input');
    TALK.load();
    tk.checked = TALK.isOn(); tk.onchange = () => TALK.set(tk.checked);
    tw.checked = TALK.hasWords(); tw.onchange = () => { TALK.setWords(tw.checked); S.wrap.querySelector('.b3-cap').textContent = ''; };
    TALK.onShow((text, dur) => {
      const el = S && S.wrap.querySelector('.b3-cap');
      if (!el) return;
      el.textContent = text; clearTimeout(S.capT); S.capT = setTimeout(() => { el.textContent = ''; }, 1000 * dur + 900);
    });
    S.wrap.querySelector('.b3-night').onclick = () => setNight(!S.night);
    S.wrap.querySelector('.b3-full').onclick = () => setFull(!S.full);
    S.wrap.querySelector('.b3-menu').onclick = ev => { ev.stopPropagation(); document.getElementById('cap-more-btn')?.click(); };
    S.wrap.querySelector('.b3-cam').onclick = () => setCam(!S.tv);
    setCam(S.tv);
    S.wrap.querySelector('.b3-go').onclick = ev => { ev.stopPropagation(); goNext(); };
    S.wrap.querySelector('.b3-trk').onclick = ev => { ev.stopPropagation(); trkStart(); };
    for (const b of pn.querySelectorAll('.b3-level button')) b.onclick = () => setLevel(b.dataset.lv);
    pn.querySelector('.b3-nets-go').onclick = netsStart;
    const [practice, timing] = S.wrap.querySelectorAll('.b3-coach button');
    practice.onclick = netsStart;
    timing.onclick = () => pn.querySelector('.b3-cal-go').click();
    S.wrap.querySelector('.b3-nets-x').onclick = ev => { ev.stopPropagation(); netsEnd(false); };
    for (const b of S.wrap.querySelectorAll('.b3-nets-k button')) b.onclick = ev => { ev.stopPropagation(); netsSetKind(b.dataset.k); };
    setLevel(levelOf());
    pn.querySelector('.b3-lightmode select').onchange = ev => setNight(ev.target.value==='auto'?'auto':ev.target.value==='night');
    const rp = pn.querySelector('.b3-rpc input');
    rp.checked = S.replayOn;
    rp.onchange = () => { S.replayOn = rp.checked; lsPut(REPLAY_KEY, S.replayOn ? 1 : 0); };
    const mp = pn.querySelector('.b3-mapc input');
    const mapOn = () => { S.wrap.classList.toggle('b3-nomap', !mp.checked); lsPut('bat3d.map', +mp.checked); };
    mp.checked = !!lsGetN('bat3d.map', 1); mapOn(); mp.onchange = mapOn;
    const ft = pn.querySelector('.b3-feetc input');              // off unless asked for: the length picks the foot, the keys still work
    const feetOn = () => S.wrap.classList.toggle('b3-nopad', !ft.checked);
    ft.checked = !!lsGetN('bat3d.feet', 0); feetOn(); ft.onchange = () => { feetOn(); lsPut('bat3d.feet', +ft.checked); };
    const shots = pn.querySelector('.b3-shc input');
    S.shotsOn = shots.checked = !!lsGetN('bat3d.shots', 1);
    shots.onchange = () => { S.shotsOn = shots.checked; lsPut('bat3d.shots', +S.shotsOn); };
    pn.querySelector('.b3-cal-go').onclick = () => { pn.hidden = true; calibrate(v => { rg.value = v; lsPut(OFFSET_KEY, v); show(); }); };
    setLoft(S.loft);
    setSound(SND.isOn());
  }
  function setSound(on) {
    SND.set(on);
    const b = S.wrap.querySelector('.b3-snd');
    b.textContent = on ? '\u{1F50A}' : '\u{1F507}'; b.setAttribute('aria-pressed', on ? 'true' : 'false');
    S.wrap.querySelector('.b3-sndc input').checked = on;
    if (on && S.st !== 'idle') SND.ambient(true);
    if (!on) TALK.stop();
  }

  /* Measure the timing offset (research doc, 9.8): a ball crosses a line every 0.9 s; the person swipes as it
     crosses, read the same way as a shot (the moment the swipe has moved 22 px, or the key). The screen's and the
     touch's lag, and the person's own habit, show up as how late (or early) the swipes come: the median of the
     last eight goes into the offset, as the rhythm games do it. Swipes more than a third of a second out are left
     out. */
  function calibrate(done) {
    const box = S.wrap.querySelector('.b3-cal'), dot = box.querySelector('.b3-cal-dot'), out = box.querySelector('.b3-cal-out');
    const P = 0.9, errs = [];
    let t0 = performance.now() + 600, raf = 0, ptr = null, over = false, closing = 0;
    box.hidden = false; out.textContent = '0 of 10';
    const stop = () => { clearTimeout(closing); cancelAnimationFrame(raf); box.hidden = true; box.onpointerdown = box.onpointermove = box.onpointerup = null; S.calKey = null; };
    const frame = now => {
      const k = ((now - t0) / 1000 / P) % 1;
      dot.style.left = `${(now < t0 ? 0 : k) * 100}%`;
      if (!over) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const hit = at => {
      if (over) return;
      const n = Math.round(((at - t0) / 1000 - P / 2) / P);            // the nearest crossing
      const e = (at - t0) - (n * P + P / 2) * 1000;
      if (Math.abs(e) < 333) errs.push(e);
      out.textContent = `${errs.length} of 10 · that one ${Math.abs(e) < 15 ? 'on the line' : `${Math.round(Math.abs(e))} ms ${e < 0 ? 'early' : 'late'}`}`;
      if (errs.length >= 10) {
        over = true;
        const m = errs.slice(2).sort((a, b) => a - b), med = (m[3] + m[4]) / 2;
        const v = clamp(Math.round(med / 5) * 5, -150, 150);
        out.textContent = `Your swipes come ${Math.abs(v)} ms ${v < 0 ? 'early' : 'late'} on this screen: the timing offset is now ${v > 0 ? '+' : ''}${v} ms.`;
        done(v);
        closing = setTimeout(stop, 2600);
      }
    };
    box.onpointerdown = ev => { if (ev.target.closest('button')) return; ptr = {x: ev.clientX, y: ev.clientY, t: ev.timeStamp}; };
    box.onpointermove = ev => { if (ptr && Math.hypot(ev.clientX - ptr.x, ev.clientY - ptr.y) >= 22) { ptr = null; hit(ev.timeStamp); } };
    box.onpointerup = () => { if (ptr) { hit(ptr.t); ptr = null; } };
    S.calKey = ev => { if (/^Arrow|^ $/.test(ev.key)) { hit(ev.timeStamp); return true; } if (ev.key === 'Escape') { stop(); return true; } return false; };
    box.querySelector('.b3-cal-x').onclick = () => { over = true; stop(); };
  }

  /* Ball tracking for lbw (research doc, 9.16), as the ICC's DRS playing conditions judge it:
     - pitching: where the centre of the ball lands against the line of the stumps (their outer edges, 22.86 cm
       apart): in line, outside off, or outside leg (never out). No umpire's call here.
     - impact: where it first meets the batter's leg, against the same line: in line (the centre inside), umpire's
       call (only part of the ball inside), or outside. Outside off is not out if a shot was offered, out if not.
     - wickets: the ball's own path on through the batter to the stumps (the zone to the top of the bails, since
       2021): hitting (the centre inside), umpire's call (only part of it), or missing. Hitting becomes umpire's call
       when the impact is 3 m or more from the stumps, or more than 2.5 m out and within 40 cm of where it pitched.
     The legs are the batter's own (shin and lower thigh on each side, a pad's width round them), so a ball that
     passes outside them, or between, is no lbw at all. out: whether the umpire could give it (umpire's call goes
     with his decision). */
  const ZONE_X = BP.STUMP_W / 2, ZONE_TOP = BP.WICKET_H, PAD = 0.075;
  function track(d, offered) {
    const f = S.figs.bat, R = BP.RADIUS;
    // the legs as they are when the ball gets to him: posed at that moment (the stride made), then put back
    const keep = S.simT;
    S.simT = d.padT; S.flow.asIf('flight', batPose);
    f.g.updateMatrixWorld(true);
    const W = k => f[k].getWorldPosition(new T.Vector3());
    const segs = [];
    for (const side of ['L', 'R']) { const a = W('ankle' + side), k = W('knee' + side), hp = W('hip' + side); segs.push(new T.Line3(a, k), new T.Line3(k, k.clone().lerp(hp, 0.6))); }
    S.simT = keep; batPose();
    const z0 = BP.first(d.path, x => x.p[2] >= -3), z1 = BP.first(d.path, x => x.p[2] >= 0.3);
    if (!z0) return {pad: false, out: false};
    const ball = new T.Vector3(), c = new T.Vector3();
    let imp = null;
    for (let t = z0.t; t <= (z1 ? z1.t : z0.t + 0.4) && !imp; t += 0.001) {
      const st = BP.at(d.path, t);
      ball.set(...st.p);
      for (const sg of segs) if (sg.closestPointToPoint(ball, true, c).distanceTo(ball) < R + PAD) { imp = {t, p: st.p.slice()}; break; }
    }
    const side = x => (x * d.hand > 0 ? 'OFF' : 'LEG');
    const b = d.bounce && (!imp || d.bounce.t < imp.t) ? d.bounce : null;
    const pitch = !b ? {v: 'FULL TOSS', p: null} : {p: b.p.slice(), v: Math.abs(b.p[0]) <= ZONE_X ? 'IN LINE' : side(b.p[0]) === 'OFF' ? 'OUTSIDE OFF' : 'OUTSIDE LEG'};
    if (!imp) return {pad: false, out: false, pitch};
    const ix = Math.abs(imp.p[0]);
    const impact = {p: imp.p, t: imp.t, v: ix <= ZONE_X ? 'IN LINE' : ix <= ZONE_X + R ? "UMPIRE'S CALL" : 'OUTSIDE', side: side(imp.p[0])};
    const sp = d.stumpsAt && d.stumpsAt.p, dist = -imp.p[2];
    let wv = wicketsV(sp);
    if (sp) {
      const pitchGap = b ? Math.hypot(imp.p[0] - b.p[0], imp.p[2] - b.p[2]) : Infinity;
      if (wv === 'HITTING' && (dist >= 3 || (dist > 2.5 && pitchGap < 0.4))) wv = "UMPIRE'S CALL";
    }
    const wickets = {p: sp ? sp.slice() : null, v: wv};
    const impOk = impact.v !== 'OUTSIDE' || (impact.side === 'OFF' && !offered);
    const out = pitch.v !== 'OUTSIDE LEG' && impOk && wv !== 'MISSING';
    return {pad: true, out, pitch, impact, wickets, dist, offered};
  }

  // would it have hit the stumps, where it passed them (sp): in the zone, clipping it (umpire's call), or missing
  function wicketsV(sp) {
    if (!sp) return 'MISSING';
    const R = BP.RADIUS, dx = Math.abs(sp[0]) - ZONE_X, dy = sp[1] - ZONE_TOP;
    return dx <= 0 && dy <= 0 ? 'HITTING' : dx <= R && dy <= R && Math.hypot(Math.max(0, dx), Math.max(0, dy)) <= R ? "UMPIRE'S CALL" : 'MISSING';
  }
  /* ball tracking for any ball, as kept for the Tracking button after it: where it pitched, what it met (the pad,
     as track found; the bat; nothing), and where it would have gone on to at the stumps, with its speed */
  function trackAll(d) {
    if (!d.path || !S.shot) return null;
    const sh = S.shot, side = x => (x * d.hand > 0 ? 'OFF' : 'LEG');
    if (S.track && S.track.pad) return {...S.track, kind: 'pad', speed: d.speed};
    const bat = sh.intent !== 'leave' && (sh.contact === 'middle' || sh.contact === 'edge');
    const ti = bat ? S.tcEff : null;
    const b = d.bounce && (ti === null || d.bounce.t < ti) ? d.bounce : null;
    const pitch = !b ? {v: 'FULL TOSS', p: null} : {p: b.p.slice(), v: Math.abs(b.p[0]) <= ZONE_X ? 'IN LINE' : side(b.p[0]) === 'OFF' ? 'OUTSIDE OFF' : 'OUTSIDE LEG'};
    const ip = bat ? BP.at(d.path, ti).p.slice() : null;
    const impact = bat ? {p: ip, t: ti, v: sh.contact === 'edge' ? 'EDGE' : 'BAT', side: side(ip[0])} : null;
    const sp = d.stumpsAt && d.stumpsAt.p;
    return {kind: bat ? 'bat' : 'none', pad: false, pitch, impact, wickets: {p: sp ? sp.slice() : null, v: wicketsV(sp)},
      dist: ip ? -ip[2] : 0, offered: sh.intent !== 'leave', left: sh.intent === 'leave', speed: d.speed};
  }

  /* the person played (or left) the ball: judge it and send it at once */
  function played(sh) {
    if (S.shot) return;
    const t = sh.at !== undefined ? (sh.at - S.t0) / 1000 : S.simT;
    // his footwork: what he chose (setFeet) if it had started by now, else the length's
    const fw = S.fw && S.fw.t0 <= t ? S.fw : null;
    const shot = {intent: sh.intent, angle: sh.angle, t, fw, feet: fw ? fw.kind : null};
    if (shot.intent === 'block' || shot.intent === 'leave') shot.angle = S.d.ideal;
    shot.stroke = B3SHOT.choose(S.d, shot);               // the cricket shot for this ball and swipe (b3shots.js)
    const j = judge(S.d, shot, S.q);
    shot.q = j.q; shot.err = j.err; shot.W = j.W; shot.dirOk = j.dirOk;
    shot.press = S.ptrT;
    S.shot = shot;
    // the bat meets the ball when the swing arrives: a little early or late moves the contact (not past the stumps);
    // a leave lets it go on from where it is
    const d = S.d, late = (d.stumpsAt ? d.stumpsAt.t : d.tc + 0.06) - 0.015;
    S.tcEff = shot.intent === 'leave' ? Math.max(d.tc, S.simT) : clamp(t + LEAD, d.tc - 0.04, Math.max(d.tc, late));
    S.contact = BP.at(d.path, S.tcEff);
    // where it met the bat (design C): the engine rolls the ball given it. Off the toe or high on the bat is
    // still the middle, but a worse one
    const m = meet(d, shot, S.q, S.tcEff);
    shot.meet = m; shot.contact = m ? m.cls : null;
    // missed: the ball gets to the front pad before a late bat does, so what follows (an lbw, a leg bye, through to
    // the keeper) starts there, not with the ball already past his legs
    if (m && m.cls === 'miss' && d.padT < S.tcEff) { S.tcEff = Math.max(d.padT, S.simT); S.contact = BP.at(d.path, S.tcEff); }
    if (m && m.cls === 'middle' && Math.abs(m.v) > 110) shot.q = clamp(shot.q - 0.3 * Math.min(1, (Math.abs(m.v) - 110) / 150), -1, 1);
    S.wrap.querySelector('.b3-hint').textContent = '';
    // a wide is not a wide once he gets bat on it
    const wide = !!d.wide && !(shot.contact === 'middle' || shot.contact === 'edge');
    // past the bat (missed or left): would ball tracking give it out lbw? The engine can only give an lbw that it
    // would (contact "pad_out"); a left ball that it would not cannot be lbw (lbw: false)
    S.track = null;
    let more = {};
    const far = fw && fw.kind === 'out' && fw.adv >= 1;          // well down the pitch: not given lbw
    if (!wide && (shot.contact === 'miss' || shot.intent === 'leave')) {
      S.track = track(d, shot.intent !== 'leave');
      if (S.track.out && !far) more = {contact: 'pad_out'};     // (here it stays a miss: the bat did not touch it)
      else if (shot.intent === 'leave' || far) more = {lbw: false};
      // left, and it was going on to the stumps: bowled (q -1: ballmodel.py, left), unless his pads are in the way
      if (shot.intent === 'leave' && S.track.pad) shot.q = 0.2;
    }
    // where his feet were, for the engine: out of his ground (out: a miss can be stumped), in it (in: hardly ever),
    // or moved across or away (a miss after making room can bowl him)
    const feet = fw && (fw.kind === 'out' || fw.kind === 'leg' || fw.kind === 'off') ? fw.kind : 'in';
    if (S.q.reviews && S.track?.pad && !far) more.padReview=padVerdict(S.track);
    if (S.onShot) S.onShot({intent: shot.intent, q: Math.round(shot.q * 1000) / 1000, angle: Math.round(shot.angle * 10) / 10,
      ...(shot.contact ? {contact: shot.contact} : {}), ...more, feet, ...(S.q.bowler && S.q.bowler.p_wide !== undefined ? {wide} : {})});
  }

  /* ------------------------------------------------------------------ playing a ball */
  let requestId = 0;
  function prepare() {
    if (supported()) load().catch(() => {}); // ready() can retry and show the 2D fallback
  }
  async function mount(box, id, state) {
    if (!supported()) throw new Error('This browser cannot draw 3D (WebGL is off).');
    await load();
    if (id !== requestId) return;
    // a context the browser dropped and would not give back (the white page with Chrome's sad face): start again on
    // a fresh canvas (the shapes and materials are kept; the people are cast again for the ball)
    if (S && S.renderer.getContext().isContextLost()) {
      cancelAnimationFrame(S.raf);
      S.events.abort();
      S.ro.disconnect();
      for (const f of [...Object.values(S.figs), ...Object.values(S.extras || {})]) B3BODY.undress(f);
      S.fx?.dispose();
      S.plate.dispose();
      S.lit.shade.dispose();
      S.lit.air.dispose();
      S.lens?.dispose();
      S.world.dispose();
      S.atlas.dispose();
      S.timer.stop();
      S.skinDepth?.dispose();
      S.wrap.remove(); S.renderer.dispose(); S = null;
    }
    const design=B3VENUE.profile(state || {});
    if (!S) build(design);
    else S.changeVenue(design);
    if (S.wrap.parentNode !== box) { box.innerHTML = ''; box.appendChild(S.wrap); }
    if (FULL && !S.full) fillPage(true);
    resize();
    // a phone on its side: the header and the scoreboard push the view's bottom, where its buttons are, below the
    // fold, so bring all of it into sight (only when it is partly on screen: someone who scrolled right away from
    // it is left where they are)
    if (!S.full && innerHeight < 520) {
      const b = box.getBoundingClientRect(), partly = b.bottom > 62 && b.top < innerHeight;
      if (b.height && partly && (b.bottom > innerHeight + 1 || b.top < 62)) {
        box.style.scrollMarginTop = '66px';
        box.scrollIntoView({block: b.height + 70 < innerHeight ? 'end' : 'start', behavior: 'smooth'});
      }
    }
  }
  function hud(q, d, speed) {
    const sur = n => String(n || '').trim().split(/\s+/).pop();
    S.wrap.querySelector('.b3-who').textContent = `${sur(q.bowler.name)} to ${sur(q.striker.name)}${d.round ? ', round the wicket' : ''}`;
    S.wrap.querySelector('.b3-speed').textContent = speed ? `${Math.round(B3FLOW.speedKmh(d))} km/h` : '';
    const G = d.ground;
    const field=G.wet>.08?'damp':G.outfield;
    S.wrap.querySelector('.b3-pitch').textContent = `${d.round ? 'Round the wicket · ' : ''}Pitch: ${G.word}${d.wear >= 0.3 ? ', wearing' : ''}${field !== 'average' ? ` · ${field} outfield` : ''}`;
  }
  /* the score bar and the line before the ball (b3show.js), from the question; the bar moves on when the ball's result
     is on the screen (tvLand), never before */
  function tvReady(q) {
    showEnd();
    S.tvm = q.nets ? null : B3SHOW.model(q);
    tvBar(S.tvm);
    S.wrap.querySelector('.b3-note').textContent = (S.sofar && performance.now() - S.sofar.at < 2500 && S.sofar.text) || B3SHOW.note(q);
    S.wrap.querySelector('.b3-up').textContent = '';
    // a panel between balls (b3show.js: panel), each once; a line about this very ball comes before it
    const p = B3SHOW.panel(q), el = S.wrap.querySelector('.b3-strap'), key = p && `${q.match_key}|${p.key}`;
    const show = p && S.panelKey !== key && (p.kind === 'new' || !B3SHOW.note(q)) && !(S.sofar && performance.now() - S.sofar.at < 2500);
    el.innerHTML = show ? B3SHOW.panelHTML(p) : '';
    if (show) { S.panelKey = key; S.wrap.querySelector('.b3-note').textContent = ''; }
  }
  /* in full screen the view stays while balls are played on without it (captain.js: capReplay): the score as it now is
     and a card for what happened, over the ground */
  function meanwhile(prev, q, evs, gap) {
    const c = B3SHOW.meanwhile(prev, q, evs, gap), el = S.wrap.querySelector('.b3-card');
    if (S.flow.can('untrack')) trkStop();
    if (S.hk) hkStop();
    showEnd(); flash('');
    NEXT = null; S.wrap.querySelector('.b3-go').hidden = true;
    S.sofar = {at: performance.now(), text: gap};
    S.tvm = B3SHOW.standing(q); tvBar(S.tvm, true);
    if (c) { el.innerHTML = B3SHOW.card(c); el.classList.add('on'); S.wrap.classList.add('b3-showing'); S.wrap.querySelector('.b3-say').textContent = B3SHOW.cardText(c); }
  }
  function tvBar(m, bump) {
    if(S.lit.pavilion.score?.(m))S.plate.invalidate();
    const el = S.wrap.querySelector('.b3-tv');
    el.hidden = !m;
    el.innerHTML = B3SHOW.bar(m);
    const decision=bump && (S.res?.shot?.drs || S.res?.bowled?.drs);
    const left=decision?.remaining ?? S.q?.reviews;
    if (m && Number.isInteger(left) && !m.superOver) {
      const badge=document.createElement('span');
      badge.className='tv-reviews';
      badge.textContent='DRS '+left;
      badge.title=reviewCount(left);
      el.querySelector('.tv-sc')?.append(badge);
    }
    el.setAttribute('aria-label', B3SHOW.barText(m));
    el.classList.toggle('bump', !!bump);
  }
  /* the field from above, small, at the side: the rope, the ring, the pitch, the men where they are and the ball with
     its track, the way up the picture has it (the bowler at the top when batting, at the bottom when bowling). Drawn
     about 12 times a second in play, once between balls. */
  function mapDraw(now) {
    if (!S.field || S.wrap.classList.contains('b3-nomap')) return;
    const live = S.flow.is('runup', 'flight', 'wait', 'post', 'hold'), key = `${S.st}|${S.mapQ === S.q}`;
    if (S.mapKey === key && !(live && now - S.mapT > 80)) return;
    S.mapKey = `${S.st}|true`; S.mapT = now; S.mapQ = S.q;
    const boundary=S.venue.boundary;
    const cv = S.mapC ||= S.wrap.querySelector('.b3-map canvas'), g = cv.getContext('2d'), M = cv.width / 2, k = (M - 5) / Math.max(boundary.rx,boundary.rz), f = S.mode === 'bowl' ? -1 : 1;
    const X = x => M + f * k * (x-boundary.cx), Y = z => M + f * k * (z - BP.CENTRE_Z);
    const disc = (x, z, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(X(x), Y(z), r, 0, 7); g.fill(); };
    g.clearRect(0, 0, 2 * M, 2 * M);
    g.fillStyle = 'rgba(14,52,33,.8)'; g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 3;
    g.beginPath(); g.ellipse(M,M,boundary.rx*k,boundary.rz*k,0,0,2*Math.PI); g.fill(); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 2; g.setLineDash([5, 5]);
    g.beginPath();
    g.arc(X(0),M+BP.PITCH_LEN*k/2,27.43*k,0,Math.PI);
    g.arc(X(0),M-BP.PITCH_LEN*k/2,27.43*k,Math.PI,2*Math.PI);
    g.closePath();g.stroke();g.setLineDash([]);
    g.fillStyle = '#c8ab78'; g.fillRect(X(0) - 3.5, M - BP.PITCH_LEN * k / 2 - 2, 7, BP.PITCH_LEN * k + 4);
    const P = S.post && S.post.path;
    if (P && S.flow.is('post', 'hold')) {
      g.strokeStyle = '#ffb14a'; g.lineWidth = 3; g.beginPath(); g.moveTo(X(P[0].p[0]), Y(P[0].p[2]));
      for (let i = 6; i < P.length && P[i].t <= S.postT; i += 6) g.lineTo(X(P[i].p[0]), Y(P[i].p[2]));
      g.stroke();
    }
    const at = o => o.g.position, F = S.figs;
    for (const x of S.field) disc(at(x.fig).x, at(x.fig).z, 5, '#ffe08a');
    disc(at(F.keep).x, at(F.keep).z, 5, '#ffe08a');
    disc(at(F.bowl).x, at(F.bowl).z, 5, '#ffe08a');
    disc(at(F.bat).x, at(F.bat).z, 5, '#7fd0ff'); disc(at(F.ns).x, at(F.ns).z, 5, '#7fd0ff');
    if (S.ballM.visible && live) disc(S.ballM.position.x, S.ballM.position.z, 4.5, '#fff');
  }
  /* bowling: the map is the field's own button too: men in, usual, men out (the bowler's plan on the page: captain.js,
     setBars), which is otherwise out of reach in full screen. setField: the plan has changed, here or there. */
  let ONFIELD = null;
  const PLANS = [[3, 'Defend'], [5, 'Normal'], [7, 'Attack']], planOf = v => (v <= 3 ? 0 : v >= 7 ? 2 : 1);
  function mapLabel() {
    const el = S.wrap.querySelector('.b3-map'), on = S.mode === 'bowl' && !!ONFIELD, v = S.plan || 5;
    el.disabled = !on; el.tabIndex = on ? 0 : -1;
    el.querySelector('small').textContent = on ? `Field: ${PLANS[planOf(v)][1]}` : '';
    if (on) { el.setAttribute('aria-label', `Field: ${PLANS[planOf(v)][1]}. Press to change`); el.removeAttribute('aria-hidden'); }
    else { el.removeAttribute('aria-label'); el.setAttribute('aria-hidden', 'true'); }
    el.onclick = () => { el.blur(); if (S.flow.is('ready')) ONFIELD(PLANS[(planOf(S.plan || 5) + 1) % 3][0]); };
  }
  function setField(v) {
    if (!S || S.mode !== 'bowl' || S.st !== 'ready' || !S.d) { if (S) S.plan = v; return; }
    const same = planOf(v) === planOf(S.plan || 5);
    S.plan = v; mapLabel();
    if (same) return;
    cast(S.q, S.d); people(0, -S.runup); pose(0);
    S.mapQ = null; render();
  }
  function tvLand(e) {
    const P=S.post;
    P.board=P.wk?'WICKET':e.runs===6?'SIX':e.runs===4?'FOUR':null;
    if (!S.tvm || S.q.nets) return;
    const score=B3SHOW.after(S.tvm,e);
    tvBar(score,true);
    resultCaption(P,score);
    S.wrap.querySelector('.b3-up').textContent = B3SHOW.teamMark(S.tvm, e);
  }
  function resultCaption(P,score) {
    if (P.board && score) {
      const f=S.wrap.querySelector('.b3-flash');
      const player=score.out==='off'?score.off:score.on;
      const label=document.createElement('b'), detail=document.createElement('span');
      label.textContent=P.label;
      detail.textContent=player.name+'  '+player.runs+' ('+player.balls+')';
      f.replaceChildren(label,detail);
      f.dataset.result=P.board;
    }
  }
  /* what the ball was worth, once it is over and seen again (P.show: b3show.js, moments): a card for each, one after
     the other, and with it the shot of the people it is about (b3scene.js) unless he has those off, has asked for
     less motion, or someone is waiting for him to bowl (two players). A tap goes on to the next card, or the next ball. */
  const scenes = () => S.scenes ||= B3SCENE.make({T, S: () => S, B3BODY, placeBat, runBat, placeBall, reduced: () => S.reduced,
    room: () => { const h = S.wrap.clientHeight || 1, part = k => S.wrap.querySelector(k).offsetHeight / h; return {top: part('.b3-tv'), bottom: part('.b3-card') + 0.04}; }});
  const CHEER = {mark: 0.95, stand: 0.6, five: 1, hat: 1, win: 1, innings: 0.5};
  function showStart() {
    const list = S.post.show || [];
    if (!list.length) return false;
    S.show = {list, i: -1, t: 0, dur: 0};
    showNext();
    return true;
  }
  function showNext() {
    const W = S.show, c = W.list[++W.i];
    if (!c) { finish(); return; }
    const full = S.shotsOn && !S.reduced && !S.waitNote;
    W.t = 0; W.dur = full ? c.dur : Math.min(c.dur * 0.7, 2.2);
    if (S.hk) hkStop();
    if (full && S.tracked === undefined) S.tracked = S.shot && S.d ? trackAll(S.d) : null;     // while he is still at the crease (finish)
    if (c.kind !== 'over') flash('');
    S.wrap.querySelector('.b3-fb').innerHTML = '';
    S.wrap.classList.add('b3-showing');
    const el = S.wrap.querySelector('.b3-card');
    el.innerHTML = B3SHOW.card(c);
    el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
    W.shot = full && scenes().start(c);                       // (after the card is in: the shot is framed above it)
    if (!W.shot && S.scenes) S.scenes.end();
    S.wrap.querySelector('.b3-say').textContent = B3SHOW.cardText(c);
    if (c.kind === 'out') talkExpert();
    else if (TALK.isOn() && S.tvm && S.res) { const x = TALK.card(c, B3SHOW.after(S.tvm, S.res), S.toldBig); if (x) TALK.say(x.key, x.pri); }
    if (CHEER[c.kind]) crowdUp(c.kind === 'mark' && c.mark === 50 ? 0.8 : CHEER[c.kind], Math.min(4, W.dur * 0.7), c.kind === 'win' || c.kind === 'five' || c.kind === 'hat' ? 'roar' : 'clap');
  }
  function showStep(dt) {
    const W = S.show;
    W.t += dt;
    if (W.shot) S.scenes.step(dt); else followCam(dt);
    if (W.t >= W.dur) showNext();
  }
  /* the card and the shot put away (the next ball, the view closed). Until then the last one stays, so whoever picks
     the next batter still sees who is out and for how many. */
  function showEnd() {
    S.show = null;
    if (S.scenes) S.scenes.end();
    S.wrap.classList.remove('b3-showing');
    const el = S.wrap.querySelector('.b3-card');
    el.classList.remove('on'); el.innerHTML = '';
  }
  function dressPitch(d) {
    const q=S.q, id=S.venue.key+'|'+q.match_key+'|'+d.ground.kind;
    if(S.pitchId!==id){
      S.pitchId=id;S.marks=[];S.painted=0;
    }
    // Finer stages while fresh. Keep the actual bounce and landing marks
    // when the underlying texture changes or the next over begins.
    const stage=Math.floor(Math.sqrt(d.wear)*32), key=id+'|'+stage;
    const m=S.pitchM.material;
    if(S.pitchKey!==key){
      S.pitchKey=key;S.painted=0;
      m.map.dispose();
      m.map=pitchTex(d.ground.kind,(stage/32)**2,id);
      m.bumpMap=m.normalMap?null:m.map;
    }
    if(S.painted===S.marks.length)return;
    const c=m.map.image, g=c.getContext('2d');
    g.save();g.translate(c.width/2,c.height/2);g.scale(c.width/3.05,c.height/24);
    for(;S.painted<S.marks.length;S.painted++){
      const {x,z,side,seed,end}=S.marks[S.painted], r=B3BALL.rng(seed);
      g.fillStyle='#53311856';g.beginPath();
      g.ellipse(x*end,(z-BP.CENTRE_Z)*end,.032,.064,0,0,2*Math.PI);g.fill();
      const foot=end*side*(.43+.33*r()), crease=-BP.PITCH_LEN/2+1.1+r()*.22;
      for(const step of [0,1.25])for(let j=0;j<16;j++){
        g.fillStyle=j%4?'#4f2d1a60':'#f5e7b661';
        g.fillRect(foot+(r()-.5)*.14,end*(crease+step+(r()-.5)*.32),.018,.038);
      }
    }
    g.restore();m.map.needsUpdate=true;
  }
  /* the marks balls leave on the pitch, kept for the over */
  function scuff(p, v) {
    const d=S.d;
    if(S.marks.at(-1)?.seed!==d.seed){
      const end=S.q.over%2===0?-1:1;
      S.marks.push({x:p[0],z:p[2],side:Math.sign(d.relX),seed:d.seed,end});
      if(S.marks.length>360){S.marks.shift();S.painted=Math.max(0,S.painted-1);}
    }
    const g = geo('scuff', () => new T.CircleGeometry(0.07, 14));
    const m = MAT.scuff || (MAT.scuff = new T.MeshBasicMaterial({color: '#7a6340', transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3}));
    const o = new T.Mesh(g, m);
    o.rotation.x = -Math.PI / 2; o.rotation.z = -Math.atan2(v[0], v[2]); o.scale.set(0.8, 1.9, 1);
    o.position.set(p[0], 0.007, p[2]); S.scene.add(o); S.scuffs.push(o);
    while (S.scuffs.length > 8) S.scene.remove(S.scuffs.shift());
  }
  function clearScuffs() { for (const o of S.scuffs) S.scene.remove(o); S.scuffs = []; }
  /* dust thrown up where the ball lands */
  function dustBurst(p, v, power) {
    const a = S.dust.userData.at, r = rng(`dust|${p[0]}|${p[2]}`), n = a.length / 4, sp = Math.hypot(v[0], v[2]);
    S.dustV = [];
    for (let i = 0; i < n; i++) {
      a.set([p[0], 0.02, p[2]], 4 * i);
      S.dustV.push([(v[0] / sp) * U(r, 0.5, 1.6) * power + U(r, -0.6, 0.6), U(r, 0.4, 1.4) * power, (v[2] / sp) * U(r, 0.5, 1.6) * power + U(r, -0.5, 0.5)]);
    }
    S.dust.userData.spots.needsUpdate = true; S.dustT = 0; S.dust.material.opacity = 0.8;
    S.puff.position.set(p[0], 0.008, p[2]);
  }
  function dustOff() { S.dustT = undefined; S.dust.material.opacity = S.puff.material.opacity = 0; }
  /* a soft round haze */
  function puffTex() {
    return canvasTex(64, 64, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,0.8)'); g.addColorStop(0.5, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    });
  }
  function dustStep(dt) {
    if (S.dustT === undefined || S.dustT > 0.7) return;
    S.dustT += dt;
    // the haze on the ground under it: on the dust's own clock, so it is gone too when the bat meets the ball first
    S.puff.material.opacity = 0.4 * Math.max(0, 1 - S.dustT / 0.6); S.puff.scale.setScalar(1 + 3 * S.dustT);
    const a = S.dust.userData.at;
    for (let i = 0, o = 0; o < a.length; i++, o += 4) {
      const v = S.dustV[i]; v[1] -= 3 * dt;
      a[o] += v[0] * dt; a[o + 1] = Math.max(0.01, a[o + 1] + v[1] * dt); a[o + 2] += v[2] * dt;
    }
    S.dust.userData.spots.needsUpdate = true; S.dust.material.opacity = 0.8 * Math.max(0, 1 - S.dustT / 0.7);
  }
  /* the scene for the coming ball, nothing moving (between balls) */
  async function ready(box, q) {
    // the match's screen readying its ball while he is in the nets (it redraws as it polls): kept for when he leaves
    if (NETS && !q.nets) { NETS.back.q = q; return; }
    const held=S?.interval, soaked=S?.rain?.scene && S.rain.t0;      // (rain on screen when the page is redrawn goes on as well)
    if(soaked)rainEnd();
    intervalEnd();
    const id = ++requestId;
    await mount(box, id, q.state);
    if (id !== requestId) return;
    if (S.nextLevel != null) applyTier(S.nextLevel);
    S.waitMax = 0; S.waitNote = '';
    // A new match may replace the previous delivery mid-replay. Clear
    // its camera label without running that delivery's end callback.
    if(S.rp)clearReplay();
    S.mode = q.side === 'bowl' && !q.nets ? 'bowl' : 'bat';
    S.wrap.classList.toggle('b3-bowling', S.mode === 'bowl');
    S.wrap.querySelector('.b3-help').title = S.mode === 'bowl' ? 'Bowling help and settings' : 'Batting help and settings';
    S.canvas.setAttribute('aria-label', S.mode === 'bowl'
      ? 'Bowling view. Drag to aim, start the run-up and tap to release.' : 'Batting view. Swipe to play or tap to defend.');
    S.lastHk = B3FLOW.previous(S.lastHk, q);
    if (!S.lastHk && S.onReview) S.onReview(null);
    const d = makeDelivery(q);                              // (bowling: a stand-in until he lets it go: the bowler's run, the field)
    if (!q.nets && TALK.isOn()) TALK.load(true);            // allow the opening call to load before the run-up
    S.q = q; S.d = d; S.shot = null; S.fw = null; feetShow(null); S.flow.go('ready'); S.res = null; S.batRun = false; S.ptrT = null;
    S.bowled = S.settled = null; S.relTap = null; S.onBall = null;
    S.runup = d.spin ? 1.05 : 1.5;
    cancelAnimationFrame(S.raf);
    // Show the latest rain interruption once, even if the next over is simulated.
    const at=q.state?.shower_at;
    const fresh=at!=null && (S.rainKey!==q.match_key || S.lastShower!==at);
    const same=S.rainKey===q.match_key && S.lastShower===at;
    if(!same)rainEnd();
    S.demoWet=0;
    if(!S.rain && !(soaked && same))S.brollies=0;                                  // by the next ball the crowd has put its umbrellas down
    if(fresh && d.ground.wet>.75)S.rainNext='Rain delay';
    S.rainKey=q.match_key;S.lastShower=at;
    const over = `${q.match_key}|${q.state && q.state.innings}|${q.over}`;
    if (S.scuffOver !== over) { clearScuffs(); S.scuffOver = over; S.overBalls = []; }
    // the sky and the surfaces before the players are dressed and the warm-up, so the pads and bat have their
    // relief and every shader is compiled with it (a slow network waits 5 s at most; they go on when they come)
    if (!S.tex) await Promise.race([S.surf, new Promise(r => setTimeout(r, 5000))]);
    if (id !== requestId) return;
    dressPitch(d);
    testLight(q);
    tvReady(q);
    if (q.side === 'bowl') S.plan = (q.bowler && q.bowler.bars) || 5;
    mapLabel();
    cast(q, d);
    setBall(q);                                             // its colour from the match, worn with the overs
    S.runup = S.bowlD.runup = B3BODY.runupTime(S.bowlD);     // he stands at his mark between balls
    if (!S.warm) {
      const owner = S;
      await (owner.warming ||= warmUp().finally(() => { owner.warming = null; }));
    }
    if (id !== requestId) return;
    resetScene();
    hud(q, d, false);
    flash('');
    S.wrap.querySelector('.b3-fb').innerHTML = '';
    S.wrap.querySelector('.b3-hint').textContent = S.mode === 'bowl' ? (levelOf() === 'easy' ? 'Drag to aim · Auto release' : ctlOf() === 'swipe' ? 'Swipe up during the run-up' : 'Drag to aim · Tap at the line')
      : S.tv ? 'Swipe where it should go: down is straight · tap to defend' : 'Swipe at the ball as it reaches you · tap to defend';
    const go = S.wrap.querySelector('.b3-go');
    if (!S.lastHk) S.misses = 0;
    S.wrap.querySelector('.b3-coach').hidden = !(S.mode === 'bat' && S.misses >= 3);
    go.hidden = !NEXT;
    go.textContent = S.mode === 'bowl' ? 'Start run-up' : 'Face ball';
    bowlUI(q);
    S.wrap.querySelector('.b3-trk').hidden = !S.lastHk;
    S.relax = 0;
    S.idleT = 0; people(0, -S.runup);
    S.breath = 0;
    pose(0);
    if(soaked && same && !S.rainNext){rainStart();if(S.rain)S.rain.t0=soaked;}
    intervalStart(q,held);
    render();
    idle();
  }
  /* between balls the batter is not a statue: the bat rests by his back foot and he taps it twice every few
     seconds and breathes. A light loop (about 24 frames a second, only while the view is on screen), stopped after
     25 s so a phone waiting on a decision does not run its battery down; bowling takes the frame loop over. */
  function idle() {
    const t0 = performance.now();
    let last = 0;
    const frame = now => {
      if (!S || S.st !== 'ready') return;
      if (now - t0 > 25000) { S.breath = 0; S.idleT = 0; people(0, -S.runup); pose(0); render(); return; }
      S.raf = requestAnimationFrame(frame);
      // (people walking off want every frame; men waiting between balls do not)
      if (S.paused || now - last < (S.interval?.scene ? 15 : 40) || document.hidden || !(S.wrap.offsetParent || S.full)) return;
      last = now;
      const t = (now - t0) / 1000, u = (t + 1.2) % 3.4;
      const tap = u < 0.5 ? Math.max(0, Math.sin(Math.PI * u / 0.25)) : 0;
      S.breath = 0.008 * Math.sin(t * 2 * Math.PI * 0.28);
      S.idleT = t;
      if (S.interval?.scene && !S.interval.scene.waiting) { render(); return; }
      people(0.04, -S.runup, S.interval?.scene?.crew);
      pose(0.1 * tap);
      render();
    };
    S.raf = requestAnimationFrame(frame);
  }
  function resetScene() {
    resetWickets();
    resetCamOnly(); dustOff();
    S.ballM.scale.setScalar(1);
    S.ballM.visible = false; S.ballSh.visible = false; S.lastBall = null;
    S.aid.visible = false;
    S.bounced = false; S.feet = {}; S.stopT = 0; S.shake = null; S.outLook = null;
    S.trailPts = []; S.trailOn = 0; S.trailPrev = null; S.trail.visible = false;
    zingOff();
    hkStop();
  }
  /* the trail: a point every TRAIL_GAP m from the moment the ball leaves the bat, the newest always on the ball,
     so it comes out of the ball and is smooth whatever the frame rate. Shown once the ball is 5 m from the bat (a
     block dying at his feet has none), stopped when the ball is stopped or fielded (so not on the throw back); each
     point fades over TRAIL_LIFE. Drawn after the camera has moved: a ribbon turned to the camera, about 14 px wide
     at the ball wherever it is (a core in a warm glow, trailTex) and thinning to nothing at the tail. At night the
     core is white-hot and glows (added light); by day white is lost on the pale sky, so it is tinted a deep orange. */
  function trailStep(dt) {
    const b = S.ballM.position, pts = S.trailPts, prev = S.trailPrev;
    // Fade before the gather so the flight ribbon never follows the hands.
    let approach=1;
    for (const m of S.post.moves) {
      const take=m.catchT ?? m.pickT;
      if (take!==undefined) approach=Math.min(approach,keeperEase((take-S.postT)/.10));
    }
    if (!approach) {
      pts.length=0; S.trailOn=2; S.trail.visible=false;
      return;
    }
    const v = prev && dt > 0 ? b.distanceTo(prev) / dt : 0;
    S.trailPrev = b.clone();
    for (const q of pts) q.age += dt;
    while (pts.length > 1 && pts[0].age > TRAIL_LIFE) pts.shift();
    if (S.trailOn === 0 && Math.hypot(b.x, b.z + 1) > 5 && v > 6) S.trailOn = 1;
    else if (S.trailOn === 1 && v < 3) S.trailOn = 2;
    if (S.trailOn < 2 && v > 6 && S.ballM.visible) {
      const head = pts[pts.length - 1];
      if (!head || pts.length < 2 || pts[pts.length - 2].p.distanceTo(head.p) >= TRAIL_GAP) pts.push({p: b.clone(), age: 0});
      else { head.p.copy(b); head.age = 0; }                   // the newest point rides on the ball until the gap is made
      if (pts.length > TRAIL_N) pts.shift();
    }
    if (S.trailOn === 2 && pts.length && pts[pts.length - 1].age > TRAIL_LIFE) pts.length = 0;
    const n = pts.length, tr = S.trail;
    tr.visible = S.trailOn > 0 && n >= 2;
    if (!tr.visible) return;
    const P = tr.userData.at, cam = S.camera.position;
    const perPx = 2 * Math.tan(S.camera.fov * D2R / 2) / Math.max(1, S.canvas.clientHeight);
    const tan = new T.Vector3(), view = new T.Vector3(), side = new T.Vector3();
    if (S.night) tr.material.color.setRGB(1, 1, 1); else tr.material.color.setRGB(1, 0.42, 0.08);
    for (let i = 0; i < n; i++) {
      const p = pts[i].p, life = Math.max(0, 1 - pts[i].age / TRAIL_LIFE), k = i / (n - 1);
      tan.subVectors(pts[Math.min(n - 1, i + 1)].p, pts[Math.max(0, i - 1)].p);
      view.subVectors(cam, p);
      side.crossVectors(tan, view);
      if (side.lengthSq() < 1e-12) side.set(1, 0, 0);
      const fade = Math.pow(life, 1.3) * Math.sqrt(k) * approach;
      side.normalize().multiplyScalar(view.length() * perPx * 7 * (0.15 + 0.85 * fade));
      const a = Math.min(1, 1.15 * fade), o = 8 * i;
      P[o] = p.x + side.x; P[o + 1] = p.y + side.y; P[o + 2] = p.z + side.z; P[o + 3] = a;
      P[o + 4] = p.x - side.x; P[o + 5] = p.y - side.y; P[o + 6] = p.z - side.z; P[o + 7] = a;
    }
    tr.userData.spots.needsUpdate = true;
    tr.geometry.setDrawRange(0, (n - 1) * 6);
  }
  /* bowl it: the run-up, release, flight; `onShot(shot)` as soon as the person plays (or leaves it) */
  async function bowl(box, q, onShot) {
    if (NETS && !q.nets) netsEnd(true);
    if (S && S.st === 'track') trkStop();
    if (!S || S.q !== q) await ready(box, q);
    if (!S || S.q !== q || S.st !== 'ready') throw new Error('The delivery changed. Please try again.');
    if(S.viewGround)resetCamOnly();
    // A quick start can skip the cutaway. The ground continues drying in play.
    intervalEnd();
    rainEnd();
    const send = data => { S.sentAt = performance.now(); onShot(data); };
    S.onShot = S.mode === 'bowl' ? null : send; S.onBall = S.mode === 'bowl' ? send : null;
    S.shot = null; S.fw = null; feetShow(null); S.res = null; S.post = null; S.relTap = null; S.bowled = S.settled = null; S.swipeRes = null; S.bswp = null;
    if (S.mode === 'bowl') relShow(true);
    S.runup = S.bowlD.runup = B3BODY.runupTime(S.bowlD);
    S.fxT = []; S.counters = {calls:0, triangles:0};
    S.releaseMs = S.releaseFrameMs = S.sentAt = S.responseMs = null; S.lessonHeld = false;
    S.wrap.querySelector('.b3-coach').hidden = true;
    S.runStart = performance.now();
    S.wrap.querySelector('.b3-strap').innerHTML = '';
    S.flow.go('runup'); S.realT = 0; S.simT = 0; S.scale = 1; S.waitFrom = 0;
    S.wrap.querySelector('.b3-go').hidden = true; S.wrap.querySelector('.b3-trk').hidden = true;
    S.wrap.querySelector('.b3-hint').textContent = '';
    SND.wake(); SND.ambient(true);
    talkBefore();
    if (S.mode !== 'bowl' && S.aidOn && S.d.bounce) { S.aid.position.set(S.d.bounce.p[0], 0.01, S.d.bounce.p[2]); S.aid.visible = true; }
    S.last = performance.now();
    loop();
  }
  /* the engine's answer for this ball (a ball_log record): show it, then done() */
  function padVerdict(tr) {
    if (!tr?.pad) return 'no_pad';
    if (!tr.out) return 'missing';
    return [tr.impact.v,tr.wickets.v].includes("UMPIRE'S CALL")?'marginal':'hitting';
  }
  function requestReview(q,send) {
    if (!S) return;
    if (S.drs && S.drs.q.id===q.id) {
      // Polls can supply a fresh captain callback for the same question.
      S.drs.send=send;
      return;
    }
    S.drs={q,send,age:0};
    S.waitFrom=0;
  }
  const reviewCount=n=>n+' review'+(n===1?'':'s')+' left';
  function clearReview() {
    if (!S.drs) return;
    const panel=S.wrap.querySelector('.b3-drs');
    panel.hidden=true; panel.replaceChildren();
    S.wrap.classList.remove('b3-reviewing','b3-decision','b3-edge-check');
    if (S.drs.camera) {
      B3BODY.grip(S.figs.ump,.5,.4,'R');
      hkStop();
      S.camera.position.copy(S.drs.camera.p);
      S.camera.quaternion.copy(S.drs.camera.q);
      S.camera.fov=S.drs.camera.fov;
      S.camera.updateProjectionMatrix();
      S.ballM.visible=true;
      S.trailOn=0;
    }
    S.drs=null;
  }
  function reviewLens(eye,look,fov){
    const c=S.camera;
    c.position.copy(eye);
    c.lookAt(look);
    c.fov=fov;
    c.updateProjectionMatrix();
  }
  // Keep the live question pending while the ball finishes. Only the
  // physical play is provisional. No score, commentary or wicket yet.
  function beginAppeal(r,panel){
    const c=S.camera,q=r.q;
    r.camera={p:c.position.clone(),q:c.quaternion.clone(),fov:c.fov};
    S.at0=Object.values(S.figs).map(f=>[f,f.g.position.clone(),f.g.rotation.clone()]);
    S.simT=S.tcEff;S.postT=0;S.scale=1;
    const P=S.post=plan({runs:0,shot:{drs:q}});
    const behind=q.appeal==='caught_keeper';
    const impact=behind || !S.track?.pad ? P.path.at(-1).t : Math.max(.02,S.track.impact.t-S.tcEff);
    P.appealT=impact+.1;
    P.appealKind=behind?'behind':'lbw';
    P.sayT=P.appealT+.8;
    P.end=P.sayT+1;
    r.end=P.sayT+.86;
    r.hit=behind || !S.track?.pad ? S.tcEff : S.track.impact.t;
    if(behind && S.shot.contact!=='edge'){
      // A leave can be registered well after the ball passes the blade.
      // Find the closest approach to the blade segment in the actual pose.
      const a=S.bat.position.clone().addScaledVector(bladeNow(),.25);
      const blade=new T.Line3(a,S.bat.position.clone().addScaledVector(bladeNow(),.735));
      const ball=new T.Vector3(),nearest=new T.Vector3();
      let best=Infinity;
      for(let ms=0;ms<=100;ms++){
        const t=Math.max(0,S.tcEff-ms*.001);
        ball.fromArray(BP.at(S.d.path,t).p);
        const gap=blade.closestPointToPoint(ball,true,nearest).distanceToSquared(ball);
        if(gap<best){best=gap;r.hit=t;}
      }
    }
    r.point=BP.at(S.d.path,r.hit).p;
    S.wrap.classList.add('b3-reviewing');
    panel.hidden=true;
    flash('');
    if(behind && q.tick)SND.bat('edge',.42);
  }
  function appealFrame(r,t,dt,live){
    const P=S.post;
    S.flow.asIf(t<S.tcEff?'flight':'post',()=>{
      S.simT=Math.min(t,S.tcEff);
      S.postT=Math.max(0,t-S.tcEff);
      S.ballM.visible=true;
      if(t<S.tcEff)placeBall(BP.at(S.d.path,t).p,t);
      else {
        placeBall(BP.at(P.path,S.postT).p);
        keeperGather(P);
        if(live)for(const ev of P.events)if(!ev.done && S.postT>=ev.t){ev.done=true;ev.fn();}
      }
      people(dt,t);
      if(t>=S.tcEff)ballInHand(P);
      batPose();
      if(live && S.postT>=P.appealT){
        const elapsed=S.postT-P.appealT;
        if(!r.appealed){r.appealed=true;SND.crowd(.57,1.2,'appeal');}
        appeal(P,elapsed);
        const u=S.figs.ump,callT=S.postT-P.sayT;
        if(callT>=0){
          if(r.q.given){
            umpSignal({wk:true,label:'OUT'},callT);
            B3BODY.grip(u,.95,.76,'R',keeperEase(callT/.3));
          }
          else u.head.rotateY(.19*Math.sin(callT*15)*Math.sin(Math.PI*clamp(callT/.85,0,1)));
        }
        if(!S.reduced){
          const ump=elapsed>.57,at=(ump?u:S.figs.bowl).g.position.clone();
          // Stay on the open side of the umpire, clear of the non-striker.
          const open=S.figs.ns.g.position.x<at.x?1:-1;
          const eye=at.clone().add(new T.Vector3(ump?1.25*open:3.3*S.d.hand,1.36,ump?4.65:3.6));
          reviewLens(eye,at.setY(ump?1.31:1.18),S.camera.aspect<.85?36:26);
        }
      }
    });
  }
  function reviewReplay(r,dt){
    const end=r.hit;
    const t=Math.min(end,r.time+dt*(r.checking ? .046 : .18));
    const side=r.side,h=S.d.hand,[x,y,z]=r.point;
    const portrait=S.camera.aspect<.85;
    const at=new T.Vector3(x*.65,clamp(y,.77,1.09),z);
    const eye=side ? new T.Vector3(3.65*h,1.1,z-.78) : new T.Vector3(.32*h,1.56,z-6.8);
    const fov=(side?31:17)*(portrait?1.5:1);
    // Reserve the right of a landscape shot for the decision graphic.
    if(!portrait)at.add(new T.Vector3().subVectors(at,eye).cross(S.camera.up).normalize().multiplyScalar(.31*S.camera.aspect));
    else at.y-=.42;
    reviewLens(eye,at,fov);
    appealFrame(r,t,t-r.time,false);
    // The keeper path can start a sample beyond the blade. On the
    // contact frame retain the exact incoming position.
    if(t===end){
      // The thick pad shell sits outside the leg used for tracking. Hold
      // the incoming ball just before it disappears into that shell.
      const pad=r.q.appeal==='lbw' && S.track?.pad;
      const sample=pad ? end-.085/Math.max(5,Math.hypot(...BP.at(S.d.path,end).v)) : end;
      placeBall(pad?BP.at(S.d.path,sample).p:r.point,sample);
    }
    S.ballM.scale.setScalar(1/1.9);
    r.time=t;
    if(t>=end){
      r.playing=false;
      if(!r.checking){
        r.replay.textContent='Replay again';
        r.caption.textContent=side?'Side on · Freeze frame':'End on · Freeze frame';
      }
    }
  }
  function closeAppeal(r){
    const e=S.res,P=S.post;
    clearReview();
    S.flow.go('post');
    S.simT=S.tcEff;S.postT=r.end;S.scale=1;S.stopT=0;
    S.said=false;S.rpDone=true;S.tracked=undefined;
    P.wk=!!e.wicket;
    P.label=P.wk?(e.wicket==='lbw'?'LBW':'CAUGHT BEHIND'):'NOT OUT';
    P.color=P.wk?'#ff5d5d':'#3ee08f';
    P.sayT=S.postT;P.end=P.sayT+(P.wk?1.6:.85);
    P.show=S.q.nets?[]:B3SHOW.moments(S.tvm,e);
    P.events=[];delete P.appealT;
    if(watchFn && e.n!==undefined)try{watchFn(seenOf(e));}catch{}
    if(P.wk)crowdUp(1,2.4);
    talkBall(e,P);
  }
  function reviewStep(dt) {
    const r=S.drs, q=r.q, panel=S.wrap.querySelector('.b3-drs');
    const lbw=q.appeal==='lbw', name=lbw?'LBW':'Caught behind';
    const call=out=>out?'OUT':'NOT OUT';
    if(!r.camera)beginAppeal(r,panel);
    r.age+=dt;
    if(!r.open){
      dustStep(dt);
      appealFrame(r,S.tcEff+Math.min(r.end,r.age),dt,true);
      if(r.age>=S.post.sayT && !r.called){
        r.called=true;panel.hidden=false;
        panel.innerHTML='<small>ON-FIELD DECISION</small><strong>'+call(q.given)+'</strong>';
      }
      if(r.age<r.end)return;
    }
    if (!r.open) {
      r.open=true;
      S.wrap.classList.add('b3-decision');
      panel.hidden=false;
      panel.innerHTML=`<small>ON-FIELD DECISION · ${name}</small><strong>${call(q.given)}</strong>
        <p></p><section class="b3-evidence"><b></b><span></span></section>
        <div class="b3-angles"><button type="button">Replay again</button><button type="button"></button></div>
        <div class="b3-choice"><button type="button">Review</button><button type="button">Accept decision</button></div>
        <footer>${lbw?'Keep your review on an overturn or umpire’s call.':'Keep your review if the decision is overturned.'}</footer>`;
      panel.querySelector('p').textContent=q.batter+' · '+reviewCount(q.remaining);
      r.caption=panel.querySelector('b');
      const tr=S.track;
      panel.querySelector('.b3-evidence span').textContent=lbw?
        (tr?.pad?(tr.pitch.p?'Pitched '+tr.pitch.v.toLowerCase():'Full toss')+' · Pad '+tr.dist.toFixed(1)+' m from stumps':'No clear pad contact'):
        (q.tick?'Faint tick near the bat':'No clear sound near the bat');
      const [again,angle]=panel.querySelectorAll('.b3-angles button');
      r.replay=again;
      const play=(side,freeze=false)=>{
        r.side=side;r.time=freeze?r.hit:Math.max(0,r.hit-.31);
        r.playing=true;again.textContent='Freeze frame';
        angle.textContent=side?'End on':'Side on';
        r.caption.textContent=(side?'Side on':'End on')+' · Slow motion';
        S.lastBall=null;
        reviewReplay(r,0);
      };
      again.onclick=()=>play(r.side,r.playing);
      angle.onclick=()=>play(!r.side);
      play(!lbw,S.reduced);
      panel.querySelectorAll('.b3-choice button').forEach((button,i)=>button.onclick=()=>{
        if (r.sent || S.drs!==r) return;
        r.sent=true;r.playing=false;
        if(i===0 && !lbw)play(true,true);
        S.wrap.classList.remove('b3-decision');
        panel.textContent=i===0?'Review requested…':'Decision accepted';
        r.send(i===0,lbw?padVerdict(S.track):undefined);
      });
    }
    if(r.playing)reviewReplay(r,dt);
    if (!S.res) return;
    const verdict=S.res.shot?.drs || S.res.bowled?.drs;
    if (!verdict?.reviewed) { closeAppeal(r);return; }
    if (!r.checking) {
      r.checking=true;r.age=0;
      panel.innerHTML='<small>THIRD UMPIRE</small><strong></strong><p></p>';
      panel.querySelector('strong').textContent=lbw?'Ball tracking':'Checking the edge';
      if (lbw && S.track?.pad) {
        hkStart(S.track,0);
      } else if (!lbw) {
        // A simulated contact trace, never presented as recorded audio.
        S.wrap.classList.add('b3-edge-check');
        const trace=document.createElement('canvas');
        trace.width=540;trace.height=92;panel.append(trace);
        r.trace=trace.getContext('2d');
        r.time=S.reduced?r.hit:Math.max(0,r.hit-.046);
        panel.querySelector('p').textContent='Simulated contact trace';
      }
    }
    if(r.trace && !r.shown){
      // The centre cursor is the frame on screen. The spike reaches it
      // as the ball passes the blade, even on a slow device.
      reviewReplay(r,dt);
      const ctx=r.trace, offset=(r.hit-r.time)*6400;
      ctx.clearRect(0,0,540,92);
      ctx.fillStyle='#213950';
      for(let x=30;x<540;x+=60)ctx.fillRect(x,0,1,92);
      ctx.fillRect(0,46,540,1);
      ctx.strokeStyle='#59edda';ctx.lineWidth=2;ctx.beginPath();
      for(let x=0;x<540;x++){
        const phase=x-270-offset;
        const amp=3+(verdict.out?38*Math.exp(-((phase/14)**2)):0);
        ctx.lineTo(x,46+amp*Math.sin(phase*1.7)*Math.cos(phase*.37));
      }
      ctx.stroke();
      ctx.fillStyle='#fff';ctx.fillRect(269,0,2,92);
    }
    if (S.hk) { S.postT=r.age;hkStep(); }
    const reveal=S.hk?4.05:1.85;
    if (!r.shown && r.age>=reveal) {
      r.shown=true;
      const changed=verdict.out!==verdict.given;
      const reason=verdict.umpires_call?'Umpire’s call':lbw?
        (S.track?.pad?'Ball tracking':'No pad contact'):(verdict.out?'Edge detected':'No edge');
      panel.innerHTML=`<small>${changed?'DECISION OVERTURNED':'DECISION STANDS'}</small>
        <strong>${call(verdict.out)}</strong><p>${reason} · Review ${changed||verdict.umpires_call?'retained':'lost'}</p>
        <footer>${reviewCount(verdict.remaining)}</footer>`;
    }
    if (r.age>=reveal+2.05) closeAppeal(r);
  }
  function result(e, done) {
    if (!S) { done(); return; }
    if (S.sentAt) S.responseMs = performance.now() - S.sentAt;
    S.res = e; S.done = done;
    if (S.drs) {
      // The provisional stroke for a keeper appeal is an edge. The saved
      // tracking view and replay must instead show a miss when it is rejected.
      if (S.mode==='bowl' && S.drs.q.appeal==='caught_keeper' && !e.wicket && S.shot) {
        S.shot.contact='miss';
        S.shot.cpu='beaten';
        if (S.shot.meet) S.shot.meet={...S.shot.meet,cls:'miss',edge:null,thick:false};
      }
      return;
    }
    if (S.waitNote) S.wrap.querySelector('.b3-hint').textContent = '';
    if (S.mode === 'bowl' && !S.shot && S.bowled) cpuPlay(e);
    if (S.st === 'wait' || (S.shot && S.simT >= S.tcEff)) startPost();
  }
  /* the commentary (b3talk.js): a word as he runs in; what the hit was and what came of it, each when it is seen; the
     expert over the replay, or over the card if there was none; the cards */
  function talkBefore() {
    if (!TALK.isOn() || S.q.nets) return;
    TALK.load(true);
    if (!S.tvm) return;
    TALK.innings(S.tvm.innings);
    S.told = TALK.follow(S.told, `${S.q.match_key}|${S.tvm.innings}`, S.tvm);
    const k = TALK.before(S.q, S.tvm, S.told, Math.random, S.d.spin);
    if (k) TALK.say(k, 0);
  }
  function talkBall(e, P) {
    if (!TALK.isOn() || S.q.nets || !S.tvm) return;
    const h = S.d.hand, path = P.path || [], C = S.contact.p;
    let far = C, top = 0;
    for (const q of path) { if (Math.hypot(q.p[0] - C[0], q.p[2] - C[2]) > Math.hypot(far[0] - C[0], far[2] - C[2])) far = q.p; if (q.t <= P.sayT) top = Math.max(top, q.p[1]); }
    const kind = contactKind(e), slip = P.moves.some(x => x.low && x.catchT != null);
    const c = {e, m: S.tvm, kind, shot: S.shot, ang: Math.atan2((far[0] - C[0]) * h, -(far[2] - C[2])) / D2R, high: !!kind && top > 4.5, sayT: P.sayT, appealT: P.appealT, slip};
    c.delivery = S.d;
    c.pickup = P.moves.find(x => x.pickT != null);
    c.divingCatch = P.moves.some(x => x.catchT != null && x.dive);
    S.expert = null; S.toldBig = false;
    for (const x of TALK.ball(c)) { P.events.push({t: x.t, fn: () => { S.toldBig ||= x.pri > 1; TALK.say(x.key, x.pri); }}); }
    const n = B3SHOW.after(S.tvm, e), him = n.out === 'off' ? n.off : n.on;
    S.expert = TALK.expert(e, kind, n.out ? him : null);
    if (S.told) S.told = TALK.seen(S.told, e, n);
  }
  function talkExpert() {
    const k = S.expert; S.expert = null;
    if (k) { S.toldBig = true; TALK.say(k, 1, 3); }
  }
  function finish() {
    if (!S || !S.done) return;
    const d = S.done; S.done = null; S.flow.go('ready');
    cancelAnimationFrame(S.raf);
    qualityBoundary();
    if (S.mode === 'bowl') { confNote(S.res); overNote(S.res); }
    const tr = S.tracked !== undefined ? S.tracked : S.shot && S.d && trackAll(S.d);
    const sh = S.shot, e = S.res;
    const timing = S.mode === 'bowl' ? (levelOf() === 'easy' ? '' : relWord(S.relTap))
      : sh && sh.intent !== 'leave' && Number.isFinite(sh.err)
        ? Math.abs(sh.err) < 10 ? 'On time' : Math.round(Math.abs(sh.err)) + ' ms ' + (sh.err < 0 ? 'early' : 'late')
        : 'Left alone';
    const verdict = e && (e.wicket ? 'Wicket' : e.sym === '.' ? 'Dot ball' : e.extra ? e.sym : e.runs + (e.runs === 1 ? ' run' : ' runs'));
    if (!S.q.nets && S.mode === 'bat') {
      S.misses = sh?.contact === 'miss' && sh.intent !== 'leave' ? (S.misses || 0) + 1 : 0;
    }
    S.lastHk = B3FLOW.completed(S.q, e, S.d, tr, [verdict, timing].filter(Boolean).join(' · '));
    if (S.lastHk && S.onReview) S.onReview(S.lastHk);
    S.wrap.querySelector('.b3-trk').hidden = !S.lastHk;
    NEXT = null;                       // the next question sets its own (captain.js), if it is a ball to play here
    d();
  }

  function visibility() {
    if (!S || S.st === 'idle') return;
    const now = performance.now();
    if (document.hidden) {
      S.suspended = now;
      cancelAnimationFrame(S.raf);
      S.ptr = S.ptrT = S.aimPtr = S.bswp = null;
      if (S.swp) swipeEnd();
      clearTimeout(S.chord?.timer); S.chord = null; S.held?.clear();
      SND.ambient(false); TALK.stop();
      return;
    }
    if (S.suspended == null) return;
    const gap = now - S.suspended;
    S.suspended = null;
    S.last = S.frameAt = now;
    if (S.waitMax && S.flow.is('runup', 'flight', 'wait') && !S.res) {
      // A remote clock kept running. Ask for the current question before accepting input.
      S.flow.go('ready');
      S.onAbort?.();
      return;
    }
    if (S.runStart != null) S.runStart += gap;
    if (S.t0) S.t0 += gap;
    if (S.waitFrom) S.waitFrom += gap;
    if (S.st === 'ready') idle();
    else { if (S.wrap.offsetParent || S.full) SND.ambient(true); loop(); }      // (not on another page of the app)
  }
  function loop() {
    cancelAnimationFrame(S.raf);
    const frame = now => {
      if (S.paused) { render(); S.raf = requestAnimationFrame(frame); return; }      // debug: driven by bat3dStep
      if (document.hidden) return;
      const ms = now - S.last;
      if (ms > 0 && S.flow.is('runup', 'flight', 'post')) S.fxT.push(ms);
      if (S.st === 'flight' && S.simT === 0) S.releaseFrameMs = ms;
      noteFrame(now);                                  // (the play loop only: between balls the view draws at 24 a second on purpose)
      const dt = Math.min(0.05, (now - S.last) / 1000); S.last = now;
      advance(dt, now);
      render();
      if (S.st !== 'ready' && S.st !== 'idle') S.raf = requestAnimationFrame(frame);
    };
    S.raf = requestAnimationFrame(frame);
  }

  function tick(dt, now) {
    const d = S.d;
    if (S.drs && S.st==='wait') { reviewStep(dt); return; }
    if (S.drs && S.mode==='bowl' && S.st==='flight' && !S.shot)
      cpuPlay({wicket:S.drs.q.appeal,n:S.drs.q.delivery_n});
    if (S.warmQ && S.warmQ.length) warmNext();
    if (S.st === 'runup') {
      S.realT = Math.max(0, (now - S.runStart) / 1000);
      const k = Math.min(1, S.realT / S.runup);
      people(dt, Math.min(0, S.realT - S.runup));
      batPose();
      if (S.mode === 'bowl') { relStep(); bowlLens(S.realT / (0.6 * S.runup)); }
      if (k >= 1 && S.mode === 'bowl' && !S.bowled) letGo();
      if (k >= 1) {
        S.flow.go('flight'); S.simT = 0; S.t0 = now; S.ballM.visible = S.ballSh.visible = true;
        hud(S.q, S.d, true);
      }
      return;
    }
    if (S.st === 'flight' || S.st === 'wait') {
      if (S.st === 'flight') S.simT = (now - S.t0) / 1000;      // real time: the swipe's timestamp is too
      if (S.q.lesson && S.st === 'flight' && !S.shot) lessonTime(S.q.lesson, dt, now);
      // bowling: the batter cannot pick his stroke before the engine has rolled the ball; while it is on its way the
      // ball slows as it comes to him, as the batting view slows at contact (abandoned after 9 s, as there)
      if (S.mode === 'bowl' && !S.shot && S.st === 'flight' && S.simT > d.tc - LEAD - 0.28) {
        S.t0 += dt * 1000 * (1 - SLOW); S.simT = (now - S.t0) / 1000;
        if (!S.waitFrom && S.waitNote) S.wrap.querySelector('.b3-hint').textContent = S.waitNote;
        S.waitFrom = S.waitFrom || now;
        if (now - S.waitFrom > (S.waitMax || 9000)) { S.flow.go('ready'); if (S.onAbort) S.onAbort(); return; }
      }
      const s = BP.at(d.path, S.simT);
      placeBall(s.p, S.simT);
      const b = d.bounce;
      // the bounce: heard, a puff of dust, a mark left on the pitch (reading the length: section 9.2)
      if (b && !S.bounced && S.simT >= b.t) {
        S.bounced = true;
        const i = d.path.indexOf(b), vin = d.path[Math.max(0, i - 1)].v;
        SND.bounce(clamp(-vin[1] / 7, 0.35, 1));
        dustBurst(b.p, b.v, clamp(Math.hypot(...b.v) / 30, 0.4, 1.2));
        scuff(b.p, b.v);
        S.aid.visible = false;
      }
      dustStep(dt);
      people(S.st === 'wait' ? dt * SLOW : dt, S.simT);
      batPose();
      if (!S.shot && S.mode !== 'bowl' && S.simT > d.padT + 0.03) played({intent: 'leave', at: undefined});   // too late: it is on him
      if (S.st === 'flight' && S.shot && S.simT >= S.tcEff) {
        if (S.res) startPost();
        else { S.flow.go('wait'); S.waitFrom = now; S.simT = S.tcEff; }
      }
      if (S.st === 'wait') {
        S.simT = Math.min(S.tcEff + 0.03, S.simT + dt * SLOW);
        if (now - S.waitFrom > (S.waitMax || 9000)) { S.flow.go('ready'); if (S.onAbort) S.onAbort(); }
      }
      return;
    }
    if (S.st === 'replay') { rpStep(dt); return; }
    if (S.st === 'track') { S.postT += dt; hkStep(); if (S.postT >= S.hk.end) trkStop(); return; }
    if (S.st === 'hold' && S.show) { showStep(dt); return; }
    if (S.st === 'post' || S.st === 'hold') {
      dustStep(dt);
      if (S.stopT > 0) { S.stopT -= dt; followCam(dt); return; }        // the hit stop: a beat held at contact
      S.scale = Math.min(1, S.scale + dt * 2.5);
      S.postT += dt * S.scale;
      const P = S.post;
      if (P.path) { const s = BP.at(P.path, S.postT); placeBall(s.p); }
      keeperGather(P);
      for (const ev of P.events) if (!ev.done && S.postT >= ev.t) { ev.done = true; ev.fn(); }
      if (!S.said && S.postT >= P.sayT) { S.said = true; flash(P.label, P.color); tvLand(S.res || {}); if (P.onSay) P.onSay(); }
      const busyF = new Set(P.moves.filter(m => S.postT >= setsOff(m)).map(m => m.f));
      people(dt * S.scale, S.tcEff + S.postT, busyF);
      for (const m of P.moves) move(m, dt * S.scale);
      ballInHand(P);
      matchReactions(P);
      placeNsBat();
      flyBails();
      zingStep();
      batPose();
      if (S.hk) hkStep(); else followCam(dt);
      if (!S.hk && !P.still) trailStep(dt * S.scale);
      if (S.st === 'post' && S.postT >= P.end) {
        if (P.replay && !S.reduced && S.replayOn && !S.rpDone && !(S.q.lesson && !S.q.lesson.replay)) { rpStart(); return; }
        S.flow.go('hold'); S.holdT = 0;
        if (showStart()) return;
      }
      if (S.st === 'hold') {
        S.holdT += dt;
        if (S.holdT > 1.1) finish();
      }
    }
  }

  /* everyone but the batter, each frame (b3body.js): the bowler by tau, the time from his release (run-up, bound,
     delivery stride, follow-through), the non-striker backing up, the umpire, the keeper crouched and rising to take
     it, the fielders walking in and set at the release, all watching the ball. skip: the people who are moving
     after the hit (move) */
  /* where and when this delivery comes to the keeper: its path at his line (carried on in a straight line past its
     end if it stops short), for him to move across to it */
  function keepLine() {
    const d = S.d;
    if (d._keep !== undefined) return d._keep;
    const z = S.keeper.z, s = d.path.find(s => s.p[2] >= z), L = d.path[d.path.length - 1];
    let r = null;
    if (s) r = {x: s.p[0], t: s.t, z: s.p[2]};
    else if (L && L.v[2] > 0.5) { const u = (z - L.p[2]) / L.v[2]; r = {x: L.p[0] + L.v[0] * u, t: L.t + u, z}; }
    if (r) r.x = clamp(r.x, S.keeper.x - 1.4, S.keeper.x + 1.4);
    return (d._keep = r);
  }
  /* beaten by a whisker (a miss by under 15 cm): from a quarter of a second after the ball passes the bat the
     bowler has both hands on his head, for about a second and a half */
  function nearlyHands(f, tau) {
    const P = S.post, m = S.shot && S.shot.meet;
    if (!P || P.label !== 'BEATEN' || !m || m.cls !== 'miss' || m.v < TOE || Math.abs(m.u) - MISS > 150) return;
    const t = tau - S.tcEff - 0.25, sm = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
    const w = sm(t / 0.35) * (1 - sm((t - 1.3) / 0.4));
    if (w <= 0) return;
    const g = f.g, L = B3BODY.L;
    for (const [s, side] of [['L', 1], ['R', -1]]) {
      const to = f.head.localToWorld(new T.Vector3(side * 0.085, 0.11, 0.03));
      const h = f['h' + s].getWorldPosition(new T.Vector3()).lerp(to, w);
      B3BODY.ik2(f['sh' + s], f['el' + s], h, new T.Vector3(side, 0.6, -0.2).transformDirection(g.matrixWorld), L.upper, L.fore);
    }
    g.updateMatrixWorld(true);
  }
  /* the bowler's feet heard as they land in his delivery stride, at the captured action's own moments (B3BODY:
     bowlEvents): the back foot, then the front foot harder; a spinner's softer. Live balls only (not replays). */
  function footfalls(tau) {
    if (S.st !== 'runup' && S.st !== 'flight') return;
    const ev = B3BODY.bowlEvents(S.bowlD), F = S.feet || (S.feet = {});
    if (!ev) return;
    for (const [k, p] of [['bfc', 0.55], ['ffc', 1]])
      if (!F[k] && tau >= ev[k] && tau - ev[k] < 0.2) { F[k] = true; SND.step(p * (S.bowlD.spin ? 0.6 : 1)); }
  }
  // Both the normal delivery and replay sample this pose at ball time.
  // Local +x is the keeper's left. His gloves close around a world point.
  function gloves(f, point, close, w) {
    for (const side of ['L','R']) {
      const sign = side === 'L' ? 1 : -1;
      const gap = lerp(0.145,0.074,close);
      const aim = new T.Vector3(sign*gap,0,0).applyQuaternion(f.g.quaternion).add(point);
      const hand = f['h'+side].getWorldPosition(new T.Vector3()).lerp(aim,w);
      const pole = new T.Vector3(sign,-0.65,-0.55).applyQuaternion(f.g.quaternion);
      B3BODY.ik2(f['sh'+side],f['el'+side],hand,pole,B3BODY.L.upper,B3BODY.L.fore);
    }
  }

  function pocket(f) {
    return f.hL.getWorldPosition(new T.Vector3()).lerp(f.hR.getWorldPosition(new T.Vector3()),0.5);
  }

  function keeperEase(u) {
    u=clamp(u,0,1);
    return u*u*(3-2*u);
  }

  // Each lateral step has an outside boot that leads and an inside boot
  // that pushes and follows. The support targets are fixed in pitch space.
  function keeperShuffle(f, from, to, u, spread, weight = 1) {
    const smooth=keeperEase;
    const shift = to-from;
    if (u<=0 || u>=1 || Math.abs(shift)<.045 || weight<=0) return;
    const steps = Math.ceil(Math.abs(shift)/.55), index = Math.floor(u*steps);
    const phase = u*steps-index, g = f.g;
    const first = lerp(from,to,smooth(index/steps)), last = lerp(from,to,smooth((index+1)/steps));
    for (const [side, sign] of [['L',1],['R',-1]]) {
      const local = new T.Vector3(sign*spread,B3BODY.L.ankle,0).multiply(g.scale).applyQuaternion(g.quaternion);
      const lead = Math.sign(local.x)===Math.sign(shift);
      const swing = clamp((phase-(lead?0:.5))*2,0,1);
      const lift = Math.sin(Math.PI*swing)**2*Math.min(.105,.035+Math.abs(last-first)*.13);
      const foot = local.add(new T.Vector3(lerp(first,last,smooth(swing)),lift*g.scale.y,g.position.z));
      B3BODY.pinFoot(f,side,foot,weight,g.rotation.y+sign*.18);
    }
  }

  function keeperReady(f, tau, look, ball, idleSway) {
    const smooth=keeperEase;
    const d=S.d, kp=f.g.position, kl=keepLine();
    const duration=kl ? .44+.14*Math.abs(kl.x-S.keeper.x) : .44;
    const struck=(S.st==='post'||S.st==='hold')&&S.post&&!S.post.still;
    const tt=struck ? Math.min(tau,S.tcEff) : tau;
    const travel=kl ? clamp(1+(tt-kl.t+.08)/duration,0,1) : 0;
    kp.x=kl ? lerp(S.keeper.x,kl.x,smooth(travel)) : S.keeper.x;
    const rise=smooth((tt-(d.spin?d.bounce?.t??d.tc:d.tc-.16))/.18);
    const follow=struck ? 1-smooth((tau-S.tcEff)/.18) : 1;
    const tracked=struck && follow>0 ? new T.Vector3(...BP.at(d.path,Math.max(0,tt)).p) : ball;
    const incoming=tracked && S.st!=='runup'
      && !(S.post?.tossT!==undefined && S.postT>S.post.tossT+.12);
    const finish=kl ? 1-smooth((tt-kl.t-.025)/.24) : tracked ? 1-smooth((tracked.z-kp.z-.1)/.5) : 0;
    // His gloves go only to a ball he can reach, not to one over his head or well wide of him.
    const reach=tracked ? 1-smooth((Math.hypot(tracked.x-kp.x,Math.max(0,tracked.y-1.7))-.9)/.8) : 0;
    const near=incoming ? follow*smooth((tracked.z-kp.z+3.5)/2.8)*finish*reach : 0;
    const down=d.spin?.95:.78, sink=S.st==='runup'?clamp((tau+S.runup)/.7,0,1):1;
    let crouch=lerp(lerp(d.spin?.5:.08,down,smooth(sink)),d.spin?.45:.30,rise);
    if (S.st==='ready') crouch=(d.spin?.5:.06)+.35*(idleSway||0);
    else if (struck) crouch=lerp(.2,crouch,follow);
    const low=near>0 ? clamp((.86-tracked.y)/.54,0,1) : 0;
    if (near>0) crouch=lerp(crouch,Math.max(crouch,.28+.9*low),near);
    const spread=.255;
    B3BODY.stand(f,{crouch,look,spread,hx:idleSway,lean:.04+.55*crouch+.37*low*near,
      hands:S.st==='ready'&&!d.spin?'kfront':'keeper'});
    if (kl) keeperShuffle(f,S.keeper.x,kl.x,travel,spread,follow);
    if (near>0) {
      const aim=tracked.clone();
      // Present the gloves at the collection plane and give after it.
      // Following the ball in depth would pull the wrists at ball speed.
      const meet=kl ? clamp(kl.z??S.keeper.z,kp.z-.54,kp.z+.06) : clamp(aim.z,kp.z-.54,kp.z+.06);
      const time=kl ? tt-kl.t : 0;
      aim.z=lerp(kp.z-.54,meet,smooth(1+time/.12))+.12*smooth(time/.16);
      const close=smooth((tracked.z-kp.z+.64)/.36);
      gloves(f,aim,close,near);
      B3BODY.keeperHands(f,near,close,aim.y);
    } else B3BODY.keeperHands(f,0,0,0);
  }

  // Set to receive at release, then read the ball once it has been hit.
  // The interception planner still owns the feet and the chase timing.
  function fieldRead(f, look, tau, index, close, postTime, delay, reduced) {
    const ease=keeperEase, phase=index*1.7;
    const breath=Math.sin(tau*(1.68+.03*index)+phase);
    const set=ease((tau+(close?.29:.20)-.017*(index%4))/.30);
    const read=postTime==null?0:ease((postTime-delay)/.16)*(1-ease((postTime-delay-.24)/.42));
    const forward=f.g.worldToLocal(look.clone());
    const side=Math.sin(Math.atan2(forward.x,forward.z));
    const amount=reduced?.35:1;
    f.spine.rotateX(amount*(.013*breath+(close?.072:.04)*set+.14*read));
    f.spine.rotateY(amount*side*(.055*set+.18*read));
    f.spine.rotateZ(amount*(-.009*breath-side*.085*read));
    f.head.rotateY(-amount*side*.12*read);
  }

  // A side landing needs a support knee before the hips can rise. Solve
  // from absolute time and fixed contacts, including when replay skips ahead.
  function recoverKeeper(f, sign, u, smooth) {
    const g=f.g, hip=f.pelvis;
    const fold=smooth((u-.29)/.53), seat=smooth((u-.37)/.55);
    const plant=smooth((u-.66)/.53), rise=smooth((u-1.02)/.53);
    const settle=smooth((u-1.34)/.30);
    const contacts=[];
    for (const side of ['L','R']) {
      const ankle=f['ankle'+side];
      contacts.push({side,start:g.worldToLocal(ankle.getWorldPosition(new T.Vector3())),
        rotation:ankle.getWorldQuaternion(new T.Quaternion())});
    }
    hip.rotation.z=sign*1.52*(1-seat);
    hip.position.set(sign*(.14*fold-.14*rise),.225+.25*seat+.36*rise, -.054+.009*seat);
    f.spine.rotation.set(lerp(f.spine.rotation.x,.11+.38*seat-.30*rise,fold),sign*.28*seat*(1-rise),
      -sign*.17*seat*(1-rise),'YXZ');
    for (const {side,start,rotation} of contacts) {
      const s=side==='L'?1:-1, lower=s!==sign;
      const foot=new T.Vector3(s*(lower?.15:.36),.07,lower?-.32:.13);
      // Plant the upper boot, then step the tucked foot underneath the hips.
      const move=lower?plant:settle;
      foot.lerp(new T.Vector3(s*.22,.07,0),move);
      if (lower) foot.z-=.23*Math.sin(Math.PI*fold);
      foot.y+=.085*Math.sin(Math.PI*move);
      const aim=g.localToWorld(start.lerp(foot,fold));
      const knee=f['knee'+side], root=f['hip'+side];
      const pole=new T.Vector3(s*.38,0,1).applyQuaternion(g.quaternion);
      const old=knee.getWorldPosition(new T.Vector3()).sub(root.getWorldPosition(new T.Vector3()));
      B3BODY.ik2(root,knee,aim,old.lerp(pole,fold).addScaledVector(new T.Vector3(sign,0.65,0),lower?1.3*Math.sin(Math.PI*fold):0),B3BODY.L.thigh,B3BODY.L.shin);
      const flat=g.quaternion.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),s*.2));
      f['ankle'+side].quaternion.copy(knee.getWorldQuaternion(new T.Quaternion()).invert()
        .multiply(rotation.slerp(flat,fold)));
    }
  }

  function keeperPose(f, P, look, time=S.postT) {
    const a = P.gloves, u = time-a.t, g = f.g;
    const smooth = keeperEase;
    const prep = smooth(1+u/0.25), give = smooth(u/0.25);
    const meet = new T.Vector3(...a.p);
    const sign = Math.sign(meet.x-a.start) || 1;
    const dive = a.dive ? smooth(1+u/0.32) : 0;
    const drop = dive*smooth(u/0.22);
    const sweep = P.breakT === undefined ? 0 : smooth(u/(P.breakT-a.t));
    const show = P.snapThrow ? smooth((time-P.breakT)/0.36)
      : P.wk ? smooth((u-(a.dive ? 1.48 : 0.34))/0.36) : 0;
    const atX = meet.x-sign*0.76*(a.dive ? 1 : 0);
    g.position.x = lerp(a.start,atX,smooth(1+u/a.travel)) + sign*0.19*drop;
    g.position.z = S.keeper.z+0.3;
    if (P.breakT !== undefined && !P.snapThrow) {
      g.position.x = lerp(g.position.x,0.16*sign,sweep);
      g.position.z = lerp(g.position.z,0.60,sweep);
    }
    const point = meet.clone();
    point.y = lerp(point.y,Math.max(0.78,point.y),give);
    // Cushion a clean take before lifting it. Keep a stumping's sweep immediate.
    const clean = !a.dive && P.breakT === undefined && !P.snapThrow;
    // At ankle height lift clear of the knees before drawing back.
    const cushion=clean ? smooth((meet.y-.32)/.48) : 0;
    point.z += .09*lerp(give,smooth(u/(S.d.spin ? .15 : .095)),cushion);
    if (P.lob) {
      const t=time-P.lob.release, load=smooth((t+.39)/.19), push=smooth((t+.2)/.27);
      point.x += P.lob.side*(.40*push-.10*load);
      point.y = lerp(point.y,.72,load)+.47*push;
      point.z -= .14*push;
    }
    if (a.dive) {
      point.x += sign*0.14*drop;
      point.y = lerp(point.y,0.24,drop);
      const cradle = smooth((u-.24)/.66);
      point.x = lerp(point.x,g.position.x-sign*.10,cradle) + sign*.10*smooth((u-1)/.5);
      point.y += .45*cradle+.42*smooth((u-1)/.53);
      point.z -= .23*cradle-.12*smooth((u-1)/.53);
    }
    if (P.breakT !== undefined && !P.snapThrow) point.lerp(new T.Vector3(0,0.71,0.025),sweep);
    if (P.snapThrow) {
      const k = time-P.snapThrow.release;
      point.lerp(P.snapThrow.from,smooth(1+k/0.18));
      point.z -= 0.12*smooth(k/0.12);
    }
    point.lerp(new T.Vector3(g.position.x,1.52,g.position.z-0.34),show);
    const low = clamp((1.15-point.y)/1.1,0,1);
    const set = 0.24+0.84*low;
    const step = Math.sin(Math.PI*smooth(1+u/a.travel));
    // Open a channel between the knee rolls for a low take. The shins
    // follow the toes instead of passing straight through the forearms.
    const squat = smooth((.8-point.y)/.54)*prep*(1-dive);
    B3BODY.stand(f,{hands:'keeper',look:u<0?look:point, spread:0.245+0.09*step+.115*squat,
      toeOut:.18+.58*squat,
      crouch:lerp(S.d.spin?0.85:0.52,set,prep), lean:0.18+1.25*low*prep,
      roll:sign*0.17*step, stagger:0.09*step});
    if (!a.dive && u<0) {
      // Let the final set widen before a low take to clear the pads.
      const support=(1-smooth(1+u/.12))*(1-smooth(squat/.30));
      keeperShuffle(f,a.start,atX,clamp(1+u/a.travel,0,1),.245,support);
    }
    if (dive) {
      // Drive sideways, land on the outside hip, then draw the knees in.
      const hip = f.pelvis;
      hip.position.y = lerp(hip.position.y,lerp(0.49,0.225,drop),dive);
      hip.rotation.z = sign*dive*(1.19+0.33*drop);
      f.spine.rotation.x *= 1-0.84*dive;
      for (const side of ['L','R']) {
        f['hip'+side].quaternion.slerp(new T.Quaternion(),dive);
        const trailing = (side === 'R') === (sign > 0);
        f['knee'+side].rotation.x = lerp(f['knee'+side].rotation.x,trailing?0.62:0.27,dive);
        // Release the squat's counter-rotation as the legs leave the pitch.
        const boot = new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),0.42);
        f['ankle'+side].quaternion.slerp(boot,dive);
        // Keep the trailing boot above ground through launch and recovery.
        const ankle = f['ankle'+side].getWorldPosition(new T.Vector3());
        if (ankle.y < 0.07*g.scale.y) {
          ankle.y = 0.07*g.scale.y;
          B3BODY.ik2(f['hip'+side],f['knee'+side],ankle,new T.Vector3(0,0,-1),
            B3BODY.L.thigh,B3BODY.L.shin);
        }
      }
    }
    if (a.dive && u > .29) recoverKeeper(f,sign,u,smooth);
    // Keep the eyes down through the gather. Changing from the incoming
    // ball to the held ball in a single tick can reverse the neck yaw.
    if (a.dive) {
      const gaze = smooth(1+u/.21);
      f.head.rotation.set(lerp(f.head.rotation.x,.24,gaze),
        lerp(f.head.rotation.y,-sign*.14,gaze),-sign*.25*drop*(1-smooth((u-.3)/.55)),'YXZ');
    }
    const release = P.lob ? time-P.lob.release : P.snapThrow ? time-P.snapThrow.release : -1;
    if (P.lob) lookAcross(f,P.lob.target,smooth((release+.36)/.26),.26);
    const reach = prep*(1-smooth(release/.29));
    const close = smooth((u+.055)/.14)*(1-smooth((release+.04)/.12));
    gloves(f,point,close,reach);
    B3BODY.keeperHands(f,reach,close,point.y);
  }

  function people(dt, tau, skip = new Set()) {
    const d = S.d, F = S.figs, ball = S.ballM.visible && tau >= 0 ? S.ballM.position : null;
    const look = ball || new T.Vector3(S.bowlD.rel.x, 1.9, F.bowl.g.position.z + 0.5);
    if (!skip.has(F.bowl)) {
      B3BODY.bowl(F.bowl, tau, S.bowlD, dt);
      if ((S.st==='post'||S.st==='hold') && S.post && !S.post.still && ball)
        followShot(F.bowl,ball,S.postT,d.spin);
      nearlyHands(F.bowl, tau);
      footfalls(tau);
    }
    if (S.st === 'runup' || (S.st === 'flight' && tau < 0)) {
      const hand = S.bowlD.arm > 0 ? F.bowl.hR : F.bowl.hL;
      hand.getWorldPosition(S.ballM.position);
      S.ballM.visible = true;
      S.ballM.scale.setScalar(0.58);
      S.ballSh.visible = false;
    }
    // between balls (idle): nobody is a statue; each sways his weight from foot to foot at his own pace
    const it = S.st === 'ready' ? S.idleT : null, sway = (i, a) => it == null ? 0 : a * Math.sin(2 * Math.PI * (0.13 + 0.03 * (i % 3)) * it + 1.7 * i);
    B3BODY.stand(F.ump, {hands: 'front', crouch: (tau > -0.3 && tau < d.tc + 0.4 ? 0.14 : 0.02)+sway(7,.009), look, hx: sway(7, 0.02)});
    if (!skip.has(F.ns)) {                     // in his ground until the ball is let go, then backing up as it travels
      F.ns.running=null;
      const ns = F.ns, z1 = -BP.PITCH_LEN + 1.6, tw = Math.max(0.35, Math.min(d.tc, S.tcEff || d.tc) - 0.02), k = clamp((tau + 0.06) / (tw + 0.06), 0, 1);
      // no run: back into his ground, a short backpedal from 0.9 s after the ball reaches the bat
      const kb = (S.st === 'post' || S.st === 'hold') && S.tcEff ? clamp((tau - S.tcEff - 0.9) / 1.0, 0, 1) : 0;
      ns.g.position.z = z1 - 1.1 * (1 - k) - 1.1 * kb; ns.moving = (k > 0 && k < 1) || (kb > 0 && kb < 1);
      changesTo(ns, ns.moving ? 'walk' : 'stand', dt);
      if (ns.moving) B3BODY.gait(ns, dt, kb > 0 ? -1.1 : 1.1 / (tw + 0.06), {carry: runnerHand(ns) > 0 ? 'R' : 'L', look});
      else B3BODY.stand(ns, {crouch: k < 1 ? 0.08 : 0.16, look});       // (down the pitch, ready to go or to get back)
      changing(ns);
      placeNsBat();
    }
    if (!skip.has(F.keep) && S.st === 'post' && S.post?.gloves) {
      keeperPose(F.keep,S.post,look);
    } else if (!skip.has(F.keep)) keeperReady(F.keep,tau,look,ball,sway(5,.02));
    for (const [i, fl] of S.field.entries()) {
      const fg = fl.fig;
      if (skip.has(fg)) continue;
      if (it != null) {                        // waiting: hands on the hips, behind the back or loose, weight shifting
        // where his walk in with the bowler starts (he waited where it ends, and was 1.5 m further back in one frame)
        fg.g.position.copy(fl.walk);
        changesTo(fg, 'wait', dt);
        B3BODY.stand(fg, {look, hands: ['hips', 'behind', undefined, 'hips', 'front'][i % 5], spread: 0.15, hx: sway(i, 0.03),
          crouch:.06+sway(i+1,.014),
          roll: sway(i, 0.04), lean: 0.03});
        changing(fg);
        continue;
      }
      const close=/slip|gully|short leg|silly/.test(fl.name);
      // Plant before release so the walk-to-stand blend has time to finish.
      const walkTime=Math.max(.35,S.runup-(close ? .34 : .26));
      const k=clamp((S.runup+tau)/walkTime,0,1);
      const walking=k>0 && k<1 && fl.walk.distanceToSquared(fl.home)>.01;
      if (tau <= 0) fg.g.position.copy(fl.walk.clone().lerp(fl.home, k));
      changesTo(fg, walking ? 'walk' : tau < 0 && k < 0.85 ? 'still' : 'set', dt);
      if (walking) B3BODY.gait(fg, dt, fl.walk.distanceTo(fl.home) / walkTime, {look});
      else if (tau < 0 && k < 0.85) B3BODY.fieldStand(fg,0,look);
      else if (close) {   // the close catchers go right down, hands cupped low, as the keeper does
        const dn = S.st === 'runup' ? clamp((k - 0.85) / 0.15, 0, 1) : S.st === 'flight' ? 1 : 0.5;
        if(dn===1) B3BODY.fieldStand(fg,2,look);
        else B3BODY.stand(fg, {crouch: lerp(0.28, 0.62, dn), hands: dn > 0.5 ? 'keeper' : 'ready', look});
      } else B3BODY.fieldStand(fg,1,look);
      changing(fg);
      const sawShot=(S.st==='post'||S.st==='hold') && S.post && !S.post.still && ball;
      const delay=clamp(fl.prof?.react??.15,.06,.40)+.014*(i%4);
      fieldRead(fg,look,tau,i,close,sawShot?S.postT:null,delay,S.reduced);
      const lob=S.st==='post'||S.st==='hold' ? S.post?.lob : null;
      if (lob && fg===lob.f) receive(lob,S.postT-lob.take,keeperEase);
    }
  }
  /* A man changing from one thing to another (waiting, walking in, set for the ball) does it over a quarter of a second,
     from the pose he was in, not between one frame and the next. changesTo() before he is posed, changing() after. */
  function changesTo(f, what, dt) {
    if (f.doing !== what) { f.doing = what; f.since = dt ? 0 : 1; if (dt) f.didFrom = B3BODY.keepPose(f, f.didFrom); }
    f.since += dt / 0.25;
  }
  function changing(f) {
    if (f.didFrom && f.since < 1) B3BODY.easePose(f, f.didFrom, f.since * f.since * (3 - 2 * f.since));
  }
  /* the non-striker's bat: grounded in front of him, or carried as he runs */
  function placeNsBat() {
    const f = S.figs.ns, hk = runnerHand(f) > 0 ? 'R' : 'L', hand = f['h' + hk].getWorldPosition(new T.Vector3());
    const shaft=runBat(f,hand);
    placeBat(S.nsBat,hand,shaft);
    B3BODY.batHands(f,shaft,runnerHand(f),0,0,1,true);
  }
  /* a carried bat kept off the runner's legs: his arm swings it into his thigh and shin as he runs, so where the blade
     would go into a leg it is turned out about the hand, away from it (up to 35 degrees) */
  function carryClear(f, hand, dn) {
    const c = bladeClear(hand, dn, f, CLEAR_CAPS.slice(4), 0);  // (the legs: CLEAR_CAPS is below; all turned, the hand is his)
    if (!c.dir) return dn;
    const ang = dn.angleTo(c.dir), lim = 0.6;
    return ang > lim ? dn.clone().applyQuaternion(new T.Quaternion().slerp(new T.Quaternion().setFromUnitVectors(dn, c.dir), lim / ang)) : c.dir;
  }
  function runnerHand(f) {
    const h=f===S.figs.ns ? S.q?.non_striker?.hand : null;
    return f===S.figs.ns ? (h==='left'?-1:1) : S.d.hand;
  }
  /* An arm swung up behind him is close to half a turn from one at rest, where a blend of rotations can change to the
     other way round from one frame to the next. His hand and elbow go from one place to the other instead. */
  function armAt(f, side) {
    const at=f['sh'+side].getWorldPosition(new T.Vector3());
    return {hand:f['h'+side].getWorldPosition(new T.Vector3()).sub(at), elbow:f['el'+side].getWorldPosition(new T.Vector3()).sub(at)};
  }
  function armBetween(f, side, from, to, w) {
    f.g.updateMatrixWorld(true);
    const at=f['sh'+side].getWorldPosition(new T.Vector3());
    B3BODY.ik2(f['sh'+side],f['el'+side],at.add(from.hand.clone().lerp(to.hand,w)),from.elbow.clone().lerp(to.elbow,w),
      B3BODY.L.upper,B3BODY.L.fore);
    f.g.updateMatrixWorld(true);
  }
  const WALK_EASE = 0.95, STUMPED_EASE = 0.55;     // s for a batter who is out to go from his last pose to his walk, or on down the pitch
  const bladeNow = () => new T.Vector3(0, -1, 0).applyQuaternion(S.bat.quaternion);
  function runBat(f,hand) {
    const r=f.running, reach=r ? r.reach : f.moving?0:1;
    const yaw=f.g.rotation.y-runnerHand(f)*(.24-.15*reach);
    const ground=clamp((.018-hand.y)/.754,-1,0);
    const y=lerp(-.79+.09*(r?.swing??0),ground,reach);
    const xz=Math.sqrt(1-y*y);
    const dir=carryClear(f,hand,new T.Vector3(Math.sin(yaw)*xz,y,Math.cos(yaw)*xz));
    if(r && r.launch<1) {
      const rotation=new T.Quaternion().setFromUnitVectors(r.blade,dir);
      return r.blade.clone().applyQuaternion(new T.Quaternion().slerp(rotation,r.launch));
    }
    // Keep the toe at turf height after thigh avoidance has turned it.
    if (reach>0) {
      const dy=lerp(dir.y,ground,reach);
      dir.setY(0).setLength(Math.sqrt(1-dy*dy)).y=dy;
    }
    return dir;
  }

  /* one person moving after the hit: along a line, with his own legs (a run profile: ballphys.js) or in a set time,
     running (b3body.js: gait, at the speed he is going) turned the way he runs; then set and facing the ball (or
     where he throws). A dive lays him out towards the ball and he gets up again; the hands go up for a catch and to
     the ball as it comes; the throwing arm winds up and comes through. */
  // Ease the last few steps to a stop inside the time already allowed for
  // a chase. A dive keeps its speed. Never change a runner's scoring time.
  function fieldTravel(m, length, t) {
    if (!m.travel) {
      const start = m.t0 + (m.prof.react || 0);
      if (m.dive?.slide) {
        const from = Math.max(start+.01,m.dive.t), end=m.pickT;
        const slide = Math.min(1.16,length*.28);
        const rate = (BP.runTime(length-slide,m.prof)-(m.prof.react||0))/(from-start);
        m.travel={start,end,from,slide,rate};
      } else {
        const natural = m.t0 + BP.runTime(length, m.prof);
        const deadline = m.pickT ?? m.catchT ?? m.takeT ?? natural;
        const end = Math.max(start + 0.01, Math.min(natural + (m.dive ? 0 : 0.16), deadline));
        const brake = m.dive ? 0 : Math.min(0.36, (end - start) * 0.52);
        const time = end - start - brake / 2;
        m.travel = {start, end, brake, rate: (natural - start) / time};
      }
    }
    const {start, end, brake, rate, from, slide} = m.travel;
    if (t >= end) return length;
    if (slide && t>=from) return length-slide*((end-t)/(end-from))**2;
    const stop = Math.max(0, t - end + brake);
    const elapsed = Math.max(0, t - start - (brake ? stop * stop / (2 * brake) : 0));
    return Math.min(length, BP.runDist(elapsed * rate + (m.prof.react || 0), m.prof));
  }
  // Solve the last part of a receive against the planned intercept. The
  // rendered ball follows these hands after contact, never the reverse.
  function receive(m, u, ease) {
    const f = m.f, g = f.g, target = m.target || S.ballM.position;
    const high = target.y > 1.55 * g.scale.y, time = u + 13 / 30;
    const prep = ease((u + 0.5) / 0.3) * (1 - ease((u - 0.18) / 0.28));
    if (prep && !m.low && B3BODY.hasMove('fieldReceive')) {
      m.base = B3BODY.grab(f, m.base);
      B3BODY.play(f, 'fieldReceive', time, null, B3BODY.moveRoot('fieldReceive', time));
      B3BODY.blend(f, m.base, prep);
    }
    const w = ease((u + 0.29) / 0.26);
    if (!w) return;
    // Bend the elbows promptly on impact and slow the ball into the chest.
    const give = 1-Math.pow(1-clamp(u/(high ? .29 : .24),0,1),2);
    // A slip stays crouched for the keeper's return. Draw it below the
    // sternum so his hands don't rise into his chin as the elbows fold.
    const pocket = g.localToWorld(new T.Vector3(0, m===S.post?.lob ? .91 : 1.19, 0.34));
    const centre = target.clone().lerp(pocket, give);
    centre.y += (high ? 0.04 : 0.09) * (1 - ease((u + 0.14) / 0.14));
    // Keep sight of the descending ball even when the source actor
    // was looking straight ahead at the passer.
    const eye = S.ballM.position.clone().lerp(centre,ease((u+.08)/.08));
    const gaze = f.spine.worldToLocal(eye).sub(f.head.position);
    const nod = clamp(Math.atan2(-gaze.y, Math.hypot(gaze.x,gaze.z)), -0.62, 0.75);
    f.head.rotation.x = lerp(f.head.rotation.x,nod,w);
    for (const sign of [1,-1]) {
      const side = sign > 0 ? 'L' : 'R';
      const offset = sign * (0.043 + 0.08 * (1 - ease((u + 0.17) / 0.2)));
      const aim = new T.Vector3(offset,0,0).applyQuaternion(g.quaternion).add(centre);
      const hand = f['h'+side].getWorldPosition(new T.Vector3()).lerp(aim,w);
      const pole = new T.Vector3(sign * (high ? 1 : 0.45), -1, high ? 0.18 : -0.4).applyQuaternion(g.quaternion);
      B3BODY.ik2(f['sh'+side],f['el'+side],hand,pole,B3BODY.L.upper,B3BODY.L.fore);
    }
  }

  function groundGather(m, u, ease) {
    const f = m.f, g = f.g, b = m.target || S.ballM.position;
    const barrier = m.barrier && m.pickLow, two = m.both || barrier, left = (m.throwT ?? Infinity) - m.pickT;
    const rise = u - (two ? 0.05 : 0.02);
    const w = ease(1 + u / (barrier ? 0.5 : two ? 0.46 : 0.32)) *
      (1 - ease(rise / Math.min(barrier ? 0.55 : two ? 0.5 : 0.3, left - 0.08)));
    if (!w) { if (two && u > 0) carry(m, u, ease); return; }
    m.base = B3BODY.grab(f,m.base);
    const fromR = f.hR.getWorldPosition(new T.Vector3()), fromL = f.hL.getWorldPosition(new T.Vector3());
    const handR = b.clone().setY(Math.max(0.045,b.y));
    if (barrier) {
      // Fold the trailing leg across the ball line behind the hands.
      const lean = bend(f, 0.46, -0.025, handR, 0.2);
      B3BODY.solve(f, {hip:new T.Vector3(0,0.46,-0.025), lean,
        footL:new T.Vector3(0.25,0.07,0.15), footR:new T.Vector3(-0.41,0.07,-0.21),
        fyawR:1.42, fyawL:0.4, handR, look:b,
        handL:handR.clone().add(new T.Vector3(0.095,0,0).applyQuaternion(g.quaternion))});
    } else if (two) {
      // down to it: feet astride, the knees bent and the seat low, both hands out in front, his eyes over the ball
      const low = clamp((1.1 - b.y) / 1.05, 0, 1), hipY = lerp(0.86, 0.46, low), side = new T.Vector3(0.05,0,0).applyQuaternion(g.quaternion);
      const L = B3BODY.L.ankle;
      B3BODY.solve(f, {hip:new T.Vector3(0,hipY,-0.17*low), lean:bend(f,hipY,-0.17*low,handR,0.16),
        footL:new T.Vector3(0.27,L,0.1), footR:new T.Vector3(-0.27,L,-0.06), fyawL:0.38, fyawR:-0.38, look:b,
        handR:handR.clone().sub(side), handL:handR.clone().add(side)});
    } else {
      // on the move, one hand: the other arm out behind him for balance
      const low = clamp((1.25 - b.y) / 1.2, 0, 1), crouch = 0.24 + 0.86*low, hipY = B3BODY.L.hipY - 0.01 - 0.42*crouch;
      B3BODY.stand(f, {crouch, lean:lerp(0.22,bend(f,hipY,-0.05*crouch,handR,0.13),low),
        spread:0.2, stagger:0.21, hx:0.08*low, look:b, handR,
        handL:g.localToWorld(new T.Vector3(0.44,0.66,-0.16))});
    }
    // Blending opposed shoulder rotations can flip through 180 degrees.
    // Interpolate the palm positions instead, with a consistent elbow pole.
    fromR.lerp(f.hR.getWorldPosition(new T.Vector3()),w);
    fromL.lerp(f.hL.getWorldPosition(new T.Vector3()),w);
    B3BODY.blend(f,m.base,w);
    for (const [side, hand] of [['R',fromR],['L',fromL]]) {
      const pole = new T.Vector3(side==='L'?1:-1,-0.4,-0.7).applyQuaternion(g.quaternion);
      B3BODY.ik2(f['sh'+side],f['el'+side],hand,pole,B3BODY.L.upper,B3BODY.L.fore);
    }
    if (two && u > 0) carry(m, u, ease);
  }
  /* how far the back must lean for a hand to get down to a point with the hips there (dx: the hand inside its
     shoulder), and no further */
  function bend(f, hipY, hipZ, point, dx) {
    const p = f.g.worldToLocal(point.clone()), z = clamp(p.z, 0.3, 0.75);
    let lo = 0.2, hi = 1.4;
    for (let i = 0; i < 10; i++) {
      const a = (lo + hi) / 2;
      if (Math.hypot(dx, hipY + B3BODY.L.shY * Math.cos(a) - p.y, hipZ + B3BODY.L.shY * Math.sin(a) - z) > 0.535) lo = a; else hi = a;
    }
    return hi;
  }
  /* the ball brought up in both hands from where it was picked up into his stomach, and held there */
  function carry(m, u, ease) {
    const f = m.f, k = ease(u / 0.42), b = m.target;
    const at = b.clone().setY(Math.max(0.045, b.y)).lerp(f.spine.localToWorld(new T.Vector3(0, 0.13, 0.27)), k);
    const side = new T.Vector3(0.05, 0, 0).applyQuaternion(f.g.quaternion);
    for (const [s, sign] of [['R', -1], ['L', 1]]) {
      const pole = new T.Vector3(sign, -0.5, -0.6).applyQuaternion(f.g.quaternion);
      B3BODY.ik2(f['sh'+s], f['el'+s], at.clone().addScaledVector(side, sign), pole, B3BODY.L.upper, B3BODY.L.fore);
    }
  }

  // Use the same gather budget when selecting a route and playing it.
  // Plant first, then let the captured throwing stride take over.
  const DIVE = 0.46;                             // from the push-off to the hands on the ball (s)
  function diveTiming(from, target, aim) {
    const dx=target.x-from.x, dz=target.z-from.z;
    const ax=aim.x-target.x, az=aim.z-target.z;
    const turn=Math.atan2(Math.abs(dx*az-dz*ax),dx*ax+dz*az)/Math.PI;
    const rise=1.03+.22*turn;
    // Match move()'s throw distance from the planted feet, which can
    // be 1.7 m behind the pickup and across the long-throw threshold.
    const back=Math.min(1,1.7/(Math.hypot(dx,dz)||1));
    const lead=Math.hypot(ax+dx*back,aim.y,az+dz*back)>=27 ? .52 : .37;
    return {rise,delay:rise+lead+.035};
  }

  function boundarySlide(home, hit, release, direct) {
    const [x,y,z]=hit.p, radialZ=z-BP.CENTRE_Z;
    const boundary=S?.venue?.boundary || BP.standard;
    const radius=Math.hypot(x,radialZ), margin=boundary.toRope([0,0,BP.CENTRE_Z],Math.atan2(x,-radialZ)/D2R)-radius;
    const dx=x-home.x, dz=z-home.z, gap=Math.hypot(dx,dz);
    // Include room for the boots and the planted hand as the player rises.
    return !direct && y<.20 && margin>1.05 && margin<5 && gap>4 && release-hit.t>=.98
      && dx*x+dz*radialZ>.34*gap*radius;
  }
  /* The bowler, once the ball is hit, has somewhere to go (the ball, or his stumps for a throw), but he is in the
     middle of his follow-through at 5 m/s. He finishes the step he is in until he has seen where the ball went, then
     turns, still carried forward by his speed, and is on his way. (He used to be there at once: turned round, bolt
     upright and 1.4 m away between one frame and the next.) */
  const happens = m => Math.min(m.dive?.t ?? Infinity, m.pickT ?? Infinity, m.catchT ?? Infinity, m.takeT ?? Infinity);
  function setsOff(m) {
    if (m.f !== S.figs.bowl || !m.prof) return m.t0;
    const seen = m.t0 + (m.prof.react || 0);
    return happens(m) - seen > 0.7 ? seen : m.t0;
  }
  function move(m, dt) {
    const t = S.postT, f = m.f, g = f.g;
    if (f === S.figs.bat && !m.prof) {                         // drawn down the pitch and stumped: out of his shot, not in one frame
      const P = S.post, u = t - m.t0;
      if (u <= 0) return;
      if (!P.walkFrom || u < P.walkFrom.t) P.walkFrom = {t: u, over: STUMPED_EASE, pose: B3BODY.grab(f), blade: bladeNow()};
      P.walkT = u;
      moveOn(m, dt);
      if (u < STUMPED_EASE) B3BODY.blend(f, P.walkFrom.pose, keeperEase(u / STUMPED_EASE));
      return;
    }
    if (f !== S.figs.bowl || !m.prof) return moveOn(m, dt);
    if (t < setsOff(m)) {
      const l = m.last;
      m.carry = null;
      m.last = {x: g.position.x, z: g.position.z, t, v: l && t > l.t + 1e-4 ? [(g.position.x - l.x) / (t - l.t), (g.position.z - l.z) / (t - l.t)] : l ? l.v : null};
      return;
    }
    const c = m.carry ||= {t, x: g.position.x, z: g.position.z, yaw: g.rotation.y, v: m.last?.v || [0, 0], pose: B3BODY.keepPose(f),
      over: clamp(Math.min(0.75 * (happens(m) - t), happens(m) - t - 0.15), 0.12, 2.4)};
    moveOn(m, dt);
    const u = (t - c.t) / c.over;
    if (u >= 1) return;
    if (c.dx === undefined) { c.dx = c.x - g.position.x; c.dz = c.z - g.position.z; }
    // from where he was and as fast as he was going, onto his way
    const a = (1 + 2 * u) * (1 - u) ** 2, b = u * (1 - u) ** 2 * c.over;
    g.position.x += c.dx * a + c.v[0] * b; g.position.z += c.dz * a + c.v[1] * b;
    const e = clamp((t - c.t) / Math.min(0.45, c.over), 0, 1), w = e * e * (3 - 2 * e);
    const turn = g.rotation.y - c.yaw;
    g.rotation.y = c.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * w;
    B3BODY.easePose(f, c.pose, w);
    if (e >= 1) g.updateMatrixWorld(true);
  }
  function moveOn(m, dt) {
    const t = S.postT;
    if (t < m.t0) return;
    const f = m.f, g = f.g, L = Math.hypot(m.to.x - m.from.x, m.to.z - m.from.z);
    const field = m.prof && L > 0.8 && f !== S.figs.bat && f !== S.figs.ns;
    const dist = tt => field ? fieldTravel(m, L, tt) : m.prof ? Math.min(L, BP.runDist(Math.max(0, tt - m.t0), m.prof)) : L * clamp((tt - m.t0) / ((m.t1 - m.t0) || 1), 0, 1);
    const s = dist(t), k = L > 1e-6 ? s / L : 1, v = (s - dist(t - 0.05)) / 0.05;
    const bat = f === S.figs.bat || f === S.figs.ns, look = S.ballM.position;
    if (bat && m.prof===BP.BATTER && L>.01) {
      if (!m.turn || t<m.turn.t+m.turn.d) runLeg(m,t-m.t0,L,s,v,look);
      return;
    }
    if (f === S.figs.bat) S.batRun = true;
    g.position.set(lerp(m.from.x, m.to.x, k), 0, lerp(m.from.z, m.to.z, k));
    g.rotation.set(0, g.rotation.y, 0);
    f.moving = k < 1 && v > 0.3;
    const ease = u => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
    const elapsed = field ? t - m.travel.start : 0, left = field ? m.travel.end - t : 0;
    const event = m.pickT ?? m.catchT ?? m.takeT ?? Infinity;
    const capture = field && elapsed > 0 && left > -0.18 && t < (m.dive ? m.dive.t : event);
    const heading = Math.atan2(m.to.x - m.from.x, m.to.z - m.from.z);
    const delta = heading - (m.yaw0 ?? heading);
    const turn = Math.atan2(Math.sin(delta),Math.cos(delta));
    const pivot = field ? ease((elapsed + Math.min(0.16,m.prof.react || 0)) / 0.36) : 1;
    const facingRun = heading - turn * (1 - pivot);
    const weight = capture ? ease(elapsed / 0.16) * ease((left + 0.18) / 0.21)
      * ease(((m.dive ? m.dive.t : event) - t) / 0.22) : 0;
    if (f.moving && !capture && !(m.dive && t >= m.dive.t)) {
      g.rotation.y = Math.atan2(m.to.x - m.from.x, m.to.z - m.from.z);
      B3BODY.gait(f, dt, v, {look, carry: bat ? (S.d.hand > 0 ? 'R' : 'L') : undefined});
    } else {
      const at = t >= (m.pickT ?? -Infinity) && t >= (m.throwT ?? Infinity) - 0.5 && m.aim ? m.aim : m.look === 'ball' ? look : null;
      if (field && t <= event) g.rotation.y = facingRun;
      if (at && (!field || !Number.isFinite(event) || m.takeT !== undefined) && Math.hypot(at.x - g.position.x, at.z - g.position.z) > 0.3) g.rotation.y = Math.atan2(at.x - g.position.x, at.z - g.position.z);
      if (m.aim && t >= m.pickT) {
        const turn = Math.atan2(m.aim.x - g.position.x, m.aim.z - g.position.z) - heading;
        const planted = m.dive && m.throwT-m.pickT>1 ? m.dive.up+.35 : m.throwT-.08;
        g.rotation.y = heading + Math.atan2(Math.sin(turn), Math.cos(turn)) * ease((t-m.pickT)/(planted-m.pickT));
      }
      if (m.takeT !== undefined && m.target) {
        const yaw = Math.atan2(m.target.x-g.position.x,m.target.z-g.position.z);
        const delta = yaw-heading;
        g.rotation.y = heading+Math.atan2(Math.sin(delta),Math.cos(delta))*ease(1+(t-m.takeT)/0.38);
      }
      const catching = m.takeT !== undefined && !m.target && t > m.takeT - 0.7 && t < m.takeT + 0.15;
      const reach = catching && look.distanceTo(g.position.clone().setY(1.3)) < 1.6;
      const load = field ? Math.sin(Math.PI*pivot) : 0;
      const launch = m.dive ? ease((t-m.dive.t+.19)/.19)*(1-ease((t-m.dive.t)/.18)) : 0;
      const crouch = bat ? .05 : catching ? .08 : .25+.22*(load+launch);
      // a catcher round the bat stays down until he has it, then comes up with it
      if (m.low) B3BODY.stand(f, {crouch: lerp(lerp(0.62, 0.36, clamp((m.target.y - 0.5) / 0.7, 0, 1)), 0.1, ease((t - m.catchT - 0.1) / 0.5)), hands: 'keeper', look});
      else B3BODY.stand(f, {crouch,
        spread: m.both && t > m.pickT - 0.35 ? lerp(0.175, 0.27, ease((t - m.pickT + 0.35) / 0.3)) : undefined,
        roll:-0.15*Math.sin(turn/2)*load, lean:.04+.55*crouch+.14*launch,
        hands: bat ? undefined : catching ? 'up' : 'ready', look,
        ...(reach ? {handL: look.clone().add(new T.Vector3(0.06, 0, 0)), handR: look.clone().add(new T.Vector3(-0.06, 0, 0))} : {})});
    }
    if (weight > 0) {
      const facing = g.rotation.y;
      if (weight < 1) m.readyPose = B3BODY.grab(f, m.readyPose);
      g.rotation.y = facingRun;
      const bank = Math.sin(turn/2) * (1 - ease(elapsed/0.45));
      if (B3BODY.fieldRun(f, elapsed, s, left, !m.dive, L < 7, bank)) {
        if (weight < 1) B3BODY.blend(f, m.readyPose, weight);
      } else {
        g.rotation.y = facing;
        if (f.moving) B3BODY.gait(f, dt, v, {look});
      }
    }
    if (field && pivot < 1 && Math.abs(turn) > 0.1 && t < event - 0.35)
      B3BODY.fieldPlant(f,m.from,m.yaw0,Math.sign(turn),1-ease(elapsed/0.18));
    if (m.pickT !== undefined && !m.dive) groundGather(m,t-m.pickT,ease);
    if (m.catchT !== undefined && !m.dive) receive(m,t-m.catchT,ease);
    if (field && !m.dive && left<.14 && left>-.22) {
      // The stop clip loads the right boot ahead of the hips. Keep that
      // contact as the chase decelerates and the gather turns the torso.
      const foot = new T.Vector3(-.16,B3BODY.L.ankle,.27).multiply(g.scale)
        .applyAxisAngle(new T.Vector3(0,1,0),heading).add(m.to).setY(B3BODY.L.ankle*g.scale.y);
      const lock = ease((.14-left)/.14)*(1-ease((-left-.09)/.13));
      B3BODY.pinFoot(f,'R',foot,lock,heading-.13);
    }
    if (m.pickT !== undefined || m.catchT !== undefined) {
      const u = t - event, close = ease((u+0.035)/0.12);
      const open = 0.5 - 0.39*ease((u+0.36)/0.25);
      const hold = 1 - ease((t-(m.throwT ?? Infinity)+0.045)/0.11);
      for (const side of ['L','R']) {
        const primary = side === (m.single || 'R');
        const support = !m.single && (m.catchT !== undefined || m.barrier || m.both);
        const curl = primary ? lerp(0.36,0.81,hold) : support ? 0.64 : 0.35;
        B3BODY.grip(f,lerp(open,curl,close),lerp(open,curl*0.9,close),side);
      }
      f.fieldGrip=true;
    }
    // (and the keeper or bowler who takes the throw has it from then on)
    m.holding = (m.pickT !== undefined && t >= m.pickT && t < (m.throwT ?? Infinity)) || (m.takeT !== undefined && t >= m.takeT);
    if (m.throwT !== undefined && m.aim) {
      const k = t-m.throwT, distance = m.to.distanceTo(m.aim);
      const lead = Math.min(distance >= 27 ? 0.52 : 0.37,m.throwT-m.pickT-0.035);
      const w = ease((k+lead)/(lead*0.77))*(1-ease((k-0.28)/0.31));
      if (w > 0) {
        // Opposing shoulder quaternions can flip during a turn. Blend the
        // occupied palm in world space, preserving the sampled release.
        const hand = w < 1 && k < 0 ? f.hR.getWorldPosition(new T.Vector3()) : null;
        if (w < 1) m.beforeThrow = B3BODY.grab(f,m.beforeThrow);
        B3BODY.fieldThrow(f,distance,k,lead);
        if (hand) hand.lerp(f.hR.getWorldPosition(new T.Vector3()),w);
        if (w < 1) B3BODY.blend(f,m.beforeThrow,w);
        if (hand) {
          const pole = f.elR.getWorldPosition(new T.Vector3()).sub(f.shR.getWorldPosition(new T.Vector3()));
          B3BODY.ik2(f.shR,f.elR,hand,pole,B3BODY.L.upper,B3BODY.L.fore);
        }
      }
    }
    if (f === S.figs.keep && m.takeT !== undefined && t <= m.takeT-.23)
      B3BODY.keeperHands(f,0,0,0);
    if (m.takeT !== undefined && m.target) {
      const u = t-m.takeT, w = ease((u+0.23)/0.22);
      if (w) {
        const point = m.target.clone().lerp(g.localToWorld(new T.Vector3(0,1.05,0.34)),ease(u/0.23));
        const close = ease((u+.055)/.14);
        gloves(f,point,close,w);
        if (f === S.figs.keep) B3BODY.keeperHands(f,w,close,point.y);
      }
    }
    if (m.dive && t >= m.dive.t) {
      // Reconstruct the prone pose at the exact landing time, even when
      // replay skips over the contact frame. Ease onto the recorded get-up.
      const fullRise = m.pickT !== undefined && m.throwT-m.pickT>1;
      const LAND = m.dive.slide ? .40 : .24, HOLD = fullRise ? .15 : m.pickT !== undefined ? .085 : .14;
      const gather = m.catchT ?? m.pickT ?? m.dive.by ?? m.dive.t + 0.22;     // (by: a dive in vain, as the ball goes past)
      const sliding = m.dive.slide;
      const tl = gather + (sliding?.18:m.catchT !== undefined?.26:.055), te = m.dive.up + 0.35;
      const mocap = B3BODY.hasMove('getup') && te - tl > 0.3 + HOLD;
      // He falls at nearly the same speed all the way, and is out of his running shape in the first third. (He used to
      // stay upright for half of it and do the whole fall in what was left: his head at 24 m/s, twice a real dive.)
      const fall = clamp((t - m.dive.t) / Math.max(0.01, gather - m.dive.t), 0, 1), down = sliding ? ease(fall) : 0.25 * fall + 0.75 * ease(fall);
      const up = ease((t - m.dive.up) / 0.35), k3 = down * (1 - up);
      g.rotation.order = 'YXZ';
      const airborne = (fall,k3) => {
        // Intercept a high chance in the air, then land. A ground stop
        // reaches along the turf. Keep both hands free to meet the ball.
        const high = m.catchT !== undefined;
        const target = m.target || look;
        // g is the ankle-plane pivot. With a horizontal body the pelvis
        // and face still need their thickness above the ground.
        if (sliding) {
          g.rotation.set(0,heading,0);
          g.position.y=0;
          const {ankle}=B3BODY.L, phase=B3BODY.moveTime('fieldSlide')*down;
          const foot=(side,sign)=>{
            const at=new T.Vector3(sign*lerp(.20,side==='R'?.22:.33,k3),ankle,lerp(.03,side==='R'?1.01:-.05,k3));
            if (B3BODY.hasMove('fieldSlide')) {
              const source=B3BODY.moveFoot('fieldSlide',phase,side);
              at.x=lerp(at.x,clamp(source.x,side==='L'?.14:-.40,side==='L'?.40:-.14),.55*k3);
              at.z=lerp(at.z,Math.max(.12,source.z+.26),(side==='R'?.17:.38)*k3);
            }
            return at;
          };
          const brace=g.localToWorld(new T.Vector3(.40,.065,.24+.12*fall));
          B3BODY.solve(f,{hip:new T.Vector3(.11*k3,lerp(.73,.22,k3),(.42+.12*fall)*k3),
            yaw:.29*k3,lean:lerp(.20,1.08,k3),roll:-.51*k3,footL:foot('L',1),footR:foot('R',-1),
            fyawL:.26,fyawR:-.22,look:target,handL:brace});
        } else {
          const floor = 0.16 * g.scale.y;
          const lift = high ? lerp(Math.max(floor, target.y - 0.93 * g.scale.y), floor, fall) : floor;
          const pitch = high ? lerp(0.99, Math.PI / 2, fall) : Math.PI / 2;
          g.rotation.set(k3 * pitch, heading, 0);
          g.position.y = k3 * lift + 0.1 * Math.sin(Math.PI * down) * (1 - up);
          // pushing off from bent knees, stretched out by two thirds of the way
          const tuck = 0.55 * (1 - ease((t - m.dive.t) / Math.max(0.01, gather - m.dive.t) / 0.7));
          B3BODY.stand(f, {hands: 'up', look:target, crouch: tuck, lean: 0.03 + 0.6 * tuck, spread: 0.12});
          f.kneeL.rotateX(0.48*k3);
          f.kneeR.rotateX(0.18*k3);
          B3BODY.divePush(f,down,.68*Math.sin(Math.PI*down)*(1-up));
          // Extend through the chest as the forearms take the landing.
          // Keep the cap above the turf and the eyes out over the hands.
          const brace=ease((k3-.45)/.55);
          f.spine.rotateX(-.21*brace);
          f.head.quaternion.slerp(new T.Quaternion().setFromEuler(
            new T.Euler(-.77,m.single==='L'?.14:-.14,0,'YXZ')),brace);
        }
        if (m.catchT !== undefined || m.pickT !== undefined) {
          const w = k3, L = B3BODY.L;
          for (const side of ['L', 'R']) {
            if (sliding && side==='L') continue;
            const sign = side === 'L' ? 1 : -1;
            const spread = high ? (m.single ? (side === m.single ? 0 : 0.34*sign) : 0.045 * sign) : side === 'R' ? 0 : 0.11;
            const aim = target.clone().add(new T.Vector3(spread, 0, 0).applyQuaternion(g.quaternion));
            if (high && fall) {
              // Absorb the catch alongside the shoulder as the chest lands.
              const carry = g.localToWorld(new T.Vector3(0.23*sign,1.65,-0.04));
              aim.lerp(carry,fall);
            }
            const hand = f['h' + side].getWorldPosition(new T.Vector3()).lerp(aim, w);
            B3BODY.ik2(f['sh' + side], f['el' + side], hand,
              new T.Vector3(sign, -0.6, high||sliding ? 0 : -.52*k3).applyQuaternion(g.quaternion), L.upper, L.fore);
          }
        }
      };
      if (mocap && t >= tl && t < te) {
        // Give the throwing arm its wind-up as the get-up finishes.
        const duration = fullRise ? .42 : m.pickT !== undefined ? .30 : .27;
        const wind = ease((t-te+duration)/duration);
        const steps = wind > 0 ? ['L','R'].map(side=>({
          side, foot:f['ankle'+side].getWorldPosition(new T.Vector3()),
          knee:f['knee'+side].getWorldPosition(new T.Vector3()),
          rot:f['ankle'+side].getWorldQuaternion(new T.Quaternion())
        })) : null;
        if (wind > 0) m.wind = B3BODY.grab(f, m.wind);
        const windingHand = wind > 0 && m.pickT !== undefined ? f.hR.getWorldPosition(new T.Vector3()) : null;
        const releaseBrace = sliding && wind>0 ? f.hL.getWorldPosition(new T.Vector3()) : null;
        let landingFeet;
        if (t < tl + LAND) {
          g.position.copy(m.to);
          airborne(1,1);
          m.lay = B3BODY.grab(f,m.lay);
          if (sliding) landingFeet=['L','R'].map(side=>({side,
            ankle:f['ankle'+side].getWorldPosition(new T.Vector3()),
            knee:f['knee'+side].getWorldPosition(new T.Vector3()),
            facing:f['ankle'+side].getWorldQuaternion(new T.Quaternion())}));
        }
        g.position.copy(m.to).add(new T.Vector3(Math.sin(heading), 0, Math.cos(heading)).multiplyScalar(0.93));
        g.rotation.set(0, heading, 0);
        const elapsed=Math.max(0,t-tl-HOLD), riseTime=te-tl-HOLD;
        const ramp=.10;
        const rise=sliding ? (elapsed<ramp?elapsed*elapsed/(2*ramp):elapsed-ramp/2)/(riseTime-ramp/2) : elapsed/riseTime;
        B3BODY.play(f,'getup',rise*B3BODY.moveTime('getup'));
        if (t < tl + LAND) {
          const land=ease((t-tl)/LAND);
          if (landingFeet) for (const {side,ankle,knee,facing} of landingFeet) {
            ankle.lerp(f['ankle'+side].getWorldPosition(new T.Vector3()),land);
            knee.lerp(f['knee'+side].getWorldPosition(new T.Vector3()),land);
            facing.slerp(f['ankle'+side].getWorldQuaternion(new T.Quaternion()),land);
          }
          B3BODY.blend(f,m.lay,land);
          if (landingFeet) for (const {side,ankle,knee,facing} of landingFeet) {
            const hip=f['hip'+side], mid=f['knee'+side];
            const pole=knee.sub(hip.getWorldPosition(new T.Vector3()).lerp(ankle,.5));
            const bias=new T.Vector3(side==='L'?.35:-.35,.64,.30).applyQuaternion(g.quaternion);
            pole.addScaledVector(bias,3.2*land*(1-land));
            B3BODY.ik2(hip,mid,ankle,pole,B3BODY.L.thigh,B3BODY.L.shin);
            f['ankle'+side].quaternion.copy(mid.getWorldQuaternion(new T.Quaternion()).invert().multiply(facing));
          }
        }
        if (windingHand) windingHand.lerp(f.hR.getWorldPosition(new T.Vector3()),1-wind);
        if (releaseBrace) releaseBrace.lerp(f.hL.getWorldPosition(new T.Vector3()),1-wind);
        // Keep the feet on continuous paths even on a 180 degree turn.
        // Blending the two hip rotations alone can flip a shin in one frame.
        if (steps) {
          for (const step of steps) {
            const ankle=f['ankle'+step.side];
            step.foot.lerp(ankle.getWorldPosition(new T.Vector3()),1-wind);
            step.knee.lerp(f['knee'+step.side].getWorldPosition(new T.Vector3()),1-wind);
            step.rot.slerp(ankle.getWorldQuaternion(new T.Quaternion()),1-wind);
          }
          B3BODY.blend(f,m.wind,1-wind);
          for (const {side,foot,knee,rot} of steps) {
            const hip=f['hip'+side], mid=f['knee'+side];
            const pole=knee.sub(hip.getWorldPosition(new T.Vector3()).lerp(foot,.5));
            const toward = m.aim ? Math.atan2(m.aim.x-m.to.x,m.aim.z-m.to.z) : heading;
            const angle = Math.atan2(Math.sin(toward-heading),Math.cos(toward-heading));
            const bend = heading + angle*wind;
            pole.addScaledVector(new T.Vector3(Math.sin(bend),.16,Math.cos(bend)),
              .28*Math.sin(Math.PI*wind)*Math.abs(Math.sin(angle/2)));
            B3BODY.ik2(hip,mid,foot,pole,B3BODY.L.thigh,B3BODY.L.shin);
            f['ankle'+side].quaternion.copy(mid.getWorldQuaternion(new T.Quaternion()).invert().multiply(rot));
          }
        }
        // The prone clip starts below the padded player's ground plane.
        // Lift the root by the lowest support joint's deficit before bracing.
        const height = joint => joint.getWorldPosition(new T.Vector3()).y/g.scale.y;
        const lift = Math.max(0,.15-height(f.pelvis),.052-Math.min(height(f.kneeL),height(f.kneeR)),
          .065-Math.min(height(f.ankleL),height(f.ankleR)));
        f.pelvis.position.y += lift*ease((t-tl)/.085)*(1-wind);
        // The source actor pushes up on both palms. Keep the occupied
        // hand clear of the turf and let the free arm support the rise.
        if (m.catchT !== undefined || m.pickT !== undefined) {
          const side = m.single || 'R', sign = side === 'L' ? 1 : -1;
          const elbowPole = (arm,goal,bias) => {
            const mid=f['sh'+arm].getWorldPosition(new T.Vector3()).lerp(goal,.5);
            const pole=f['el'+arm].getWorldPosition(new T.Vector3()).sub(mid);
            const brace = new T.Vector3(bias,.35,-.5).applyQuaternion(g.quaternion);
            const release = arm===side ? ease((wind-.32)/.68) : ease((t-tl-.21)/.19);
            return pole.lerp(brace,.55*ease((t-tl)/.12)*(1-release));
          };
          const free = side==='L'?'R':'L';
          const support=releaseBrace || f['h'+free].getWorldPosition(new T.Vector3());
          const push=ease((t-tl)/.095)*(1-wind);
          const bracePoint=g.localToWorld(new T.Vector3(-sign*.31,.052,.32));
          support.lerp(bracePoint,push*ease((.42-support.y)/.32));
          support.y=Math.max(.04,support.y);
          B3BODY.ik2(f['sh'+free],f['el'+free],support,
            elbowPole(free,support,-sign),B3BODY.L.upper,B3BODY.L.fore);
          const hand = windingHand || f['h'+side].getWorldPosition(new T.Vector3());
          const brace = ease((0.42-hand.y)/0.32) * ease((t-tl)/0.19);
          hand.y = Math.max(hand.y,0.04 + 0.065*brace);
          hand.addScaledVector(new T.Vector3(0.06*sign,0,0.26).applyQuaternion(g.quaternion),brace);
          B3BODY.ik2(f['sh'+side],f['el'+side],hand,
            elbowPole(side,hand,sign),B3BODY.L.upper,B3BODY.L.fore);
        }
      } else if (!mocap || t < tl) {
        if (down < 1) m.launch = B3BODY.grab(f,m.launch);
        airborne(ease((t-gather)/(tl-gather)),k3);
        if (down < 1) B3BODY.blend(f,m.launch,ease(sliding ? down/0.52 : fall/0.35));
      }
    }
  }
  // The match owns the leg time. The incoming and outgoing legs sample
  // one continuous pivot, including when a replay skips the actual turn.
  function runLeg(m, elapsed, length, distance, speed, look) {
    const f=m.f, g=f.g, striker=f===S.figs.bat, hand=runnerHand(f);
    const side=hand>0?'R':'L', sign=-hand, L=B3BODY.L;
    const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
    const heading=Math.atan2(m.to.x-m.from.x,m.to.z-m.from.z);
    const time=m.duration ??= BP.runTime(length,m.prof);
    const left=time-elapsed, pivot=m.returning && elapsed<.48 ? m.returning : m.turn;
    const outgoing=pivot && pivot===m.returning;
    const atTurn=pivot ? S.postT-pivot.t : Infinity;
    const launch=m.returning ? 1 : ease(elapsed/.32);
    if (!m.returning && !m.launch) {
      m.launch=B3BODY.grab(f);
      m.launchYaw=g.rotation.y;
      m.facingPose={p:m.launch.p,q:{}};
      const bat=striker?S.bat:S.nsBat;
      m.blade=new T.Vector3(0,-1,0).applyQuaternion(bat.quaternion);
      if(striker && S.shot) m.gripOffset=bat.position.clone().sub(f['h'+side].getWorldPosition(new T.Vector3()));
    }
    const dive=m.runOut!==undefined && length-BP.runDist(m.runOut-m.t0,m.prof)<3.5;
    const breakTime=dive ? S.postT-m.runOut : -Infinity;
    const slide=ease((breakTime+.34)/.48);
    const plant=ease((.41-left)/.39);
    let yaw=heading, reach=plant, depth=plant, path=distance;
    if (launch<1) {
      const delta=m.launchYaw-heading;
      yaw+=Math.atan2(Math.sin(delta),Math.cos(delta))*(1-launch);
    }
    if (pivot && atTurn>-.44) {
      const incoming=outgoing?heading+Math.PI:heading;
      const turn=ease((atTurn+.13)/(pivot.d+.45));
      yaw=incoming+(pivot.sign??sign)*Math.PI*turn;
      reach=ease((atTurn+.41)/.39)*(1-ease((atTurn-.04)/.34));
      depth=ease((atTurn+.41)/.41)*(1-ease((atTurn-pivot.d)/.40));
      // Decelerate in the last strides instead of stopping at full speed.
      // Both legs meet just short of the crease with the blade extended.
      if (outgoing) path+=.44*(1-ease(elapsed/.48));
      else path-=.44*clamp(1-left/.20,0,1)**2;
    } else if (!m.turn && !dive) {
      const coast=clamp(-left,0,.36);
      path+=m.prof.vmax*(coast-coast*coast/.72)*.53;
      if(left>0)path-=.27*clamp(1-left/.18,0,1)**2;
      else path-=.27;
      depth*=1-ease((-left-.04)/.46);
    }
    if (dive) {
      // Keep the bat short of the line when the bails come off. Friction
      // then carries the chest and the outstretched bat past the wicket.
      const line=m.to.z< -10 ? -BP.PITCH_LEN+BP.CREASE : -BP.CREASE;
      const limit=Math.abs(line-m.from.z)-1.98;
      const atBreak=Math.min(limit,BP.runDist(m.runOut-m.t0,m.prof));
      const u=clamp(breakTime,0,.57);
      path=breakTime<0 ? path-(BP.runDist(m.runOut-m.t0,m.prof)-atBreak)*ease((breakTime+.55)/.55)
        : atBreak+5.1*u*(1-u/1.14);
      reach=Math.max(reach,ease((breakTime+.39)/.33));
    }
    g.position.lerpVectors(m.from,m.to,path/length);g.position.y=0;
    g.rotation.set(0,yaw,0);
    f.moving=left>-.35 && breakTime<.56;
    const brake=outgoing?0:ease((.59-left)/.34);
    if (!B3BODY.fieldRun(f,elapsed,distance,left,false,false,0,true)) {
      f.ph=.8*elapsed+.185*distance;
      B3BODY.gait(f,0,speed,{look});
    }
    if(brake && B3BODY.hasMove('fieldBrake')){
      f.approachRun=B3BODY.grab(f,f.approachRun);
      const t=clamp(.61-left,0,1.15);
      B3BODY.play(f,'fieldBrake',t,null,B3BODY.moveRoot('fieldBrake',t));
      B3BODY.blend(f,f.approachRun,brake);
    }
    const settle=m.turn||outgoing?depth:dive?0:ease((.28-left)/.42);
    if(settle>0){
      const free=hand>0?'L':'R', swung=armAt(f,free);
      f.stride=B3BODY.grab(f,f.stride);
      B3BODY.stand(f,{crouch:.08+.52*depth,lean:.09+.63*depth,
        stagger:.21*sign*depth,spread:.16+.06*depth,twist:-sign*.19*depth,look});
      const still=armAt(f,free);
      B3BODY.blend(f,f.stride,settle);
      armBetween(f,free,swung,still,settle);
    }
    const forward = new T.Vector3(Math.sin(heading),0,Math.cos(heading));
    if (pivot && atTurn>-.10 && atTurn<pivot.d+.20) {
      // Both legs of the run use the same crease contact, even on a seek
      // that lands directly on the outgoing leg.
      const inside = pivot.sign ?? sign;
      const incoming = outgoing ? heading+Math.PI : heading;
      const bootYaw = incoming+inside*.39*Math.PI;
      const centre = (outgoing?m.from:m.to).clone().addScaledVector(forward,outgoing?.44:-.44);
      const foot = new T.Vector3(inside*.20,L.ankle,.03).multiply(g.scale)
        .applyAxisAngle(new T.Vector3(0,1,0),bootYaw).add(centre);
      const lock = ease((atTurn+.10)/.13)*(1-ease((atTurn-pivot.d-.045)/.155));
      B3BODY.pinFoot(f,inside>0?'L':'R',foot,lock,bootYaw);
    } else if (!m.turn && !dive && left<.10 && left>-.30) {
      // The final lunge loads the forward boot while the hips coast past it.
      const foot = new T.Vector3(sign*.19,L.ankle,.22).multiply(g.scale)
        .applyAxisAngle(new T.Vector3(0,1,0),heading).add(m.to).addScaledVector(forward,-.12);
      const lock = ease((.10-left)/.11)*(1-ease((-left-.14)/.16));
      B3BODY.pinFoot(f,side,foot,lock,heading+sign*.13);
    }
    if(slide>0){
      f.stride=B3BODY.grab(f,f.stride);
      // A chest slide. Keep the trailing ankles raised and brace on
      // the free hand, leaving the carrying arm free to extend.
      const brace=g.localToWorld(new T.Vector3(-sign*.32,.09,.67));
      B3BODY.solve(f,{hip:new T.Vector3(0,.22,0),lean:1.48,look,
        footL:new T.Vector3(.19,.18,-.82),footR:new T.Vector3(-.19,.25,-.81),
        [hand>0?'handL':'handR']:brace});
      B3BODY.blend(f,f.stride,slide);
    }
    // A quick glance to the partner on setting off and before coming back.
    const glance=ease(elapsed/.13)*(1-ease((elapsed-.22)/.32));
    const partner=striker?S.figs.ns:S.figs.bat;
    const towards=partner ? Math.sign((partner.g.position.x-g.position.x)*Math.cos(heading)) : sign*(striker?1:-1);
    f.head.rotateY(towards*.42*glance);
    f.head.rotateX(-.14*glance);
    // The free arm gives a short forward acknowledgement as the pair
    // sets off. Its swing resumes once the glance has passed.
    const signal=partner?glance*(1-depth)*.48:0;
    if(signal>0){
      const free=hand>0?'L':'R';
      const shoulder=f['sh'+free],elbow=f['el'+free];
      const armPose=shoulder.quaternion.clone(),elbowPose=elbow.quaternion.clone();
      const target=g.localToWorld(new T.Vector3(-sign*.38,1.16,.42));
      B3BODY.ik2(shoulder,elbow,target,
        new T.Vector3(-sign*.7,-.2,-1).applyQuaternion(g.quaternion),L.upper,L.fore);
      shoulder.quaternion.slerp(armPose,1-signal);
      elbow.quaternion.slerp(elbowPose,1-signal);
    }
    const swing=Math.sin(distance*2*Math.PI/3.45)*(1-depth);
    const hold=new T.Vector3(sign*(.35+.05*reach),.94+.065*swing,.18+.18*swing);
    hold.lerp(new T.Vector3(sign*.33,.43,.72),reach);
    if(dive)hold.lerp(new T.Vector3(sign*.29,.09,1.02),slide);
    B3BODY.ik2(f['sh'+side],f['el'+side],g.localToWorld(hold),
      new T.Vector3(sign*.7,-.22,-1).applyQuaternion(g.quaternion),L.upper,L.fore);
    g.updateMatrixWorld(true);
    if(launch<1) {
      // Turn the stored shot with the runner before interpolating limbs.
      // Otherwise a nearly half-turn can change the shortest quaternion
      // path from one frame to the next, flipping both knees.
      const turn=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),yaw-m.launchYaw);
      for(const key in m.launch.q)
        (m.facingPose.q[key]??=new T.Quaternion()).multiplyQuaternions(turn,m.launch.q[key]);
      B3BODY.blend(f,m.facingPose,launch);
    }
    f.running={reach,launch,blade:m.blade,gripOffset:m.gripOffset,swing};
    if(striker)S.batRun=true;
  }
  /* the umpire's signal once the word is up: the finger raised for an out he gives (not for bowled or hit
     wicket, which need none), both arms up for a six, an arm waved across his body for a four, both arms out for a
     wide, one for a no ball (in the spine's frame: +x his left, +z in front) */
  function umpSignal(P, t) {
    const f = S.figs.ump, l = P.label || '', k = Math.min(1, t / 0.3), V3 = (x, y, z) => () => f.spine.localToWorld(new T.Vector3(x, y, z));
    let L = null, R = null;
    if (/SIX/.test(l)) { L = V3(0.2, 0.98 * k, 0.12); R = V3(-0.2, 0.98 * k, 0.12); }
    else if (/FOUR/.test(l)) R = V3(-0.1 - 0.35 * Math.sin(2 * Math.PI * 1.4 * t), 0.3, 0.42);
    else if (/WIDE/.test(l)) { L = V3(0.6, 0.3, 0.05); R = V3(-0.6, 0.3, 0.05); }
    else if (P.wk && !/^(NO BALL · )?(BOWLED|HIT WICKET)$/.test(l)) R = V3(-0.12, 0.25 + 0.75 * k, 0.2);
    if (/NO BALL/.test(l) && !L && !R) R = V3(-0.6, 0.3, 0.05);
    if (!L && !R) return;
    B3BODY.stand(f, {hands: 'front', crouch: 0.02, look: S.figs.bat.g.position.clone().setY(1.4), ...(L ? {handL: L} : {}), ...(R ? {handR: R} : {})});
  }
  // A gesture is layered over the pose so it can never steer a chase or
  // rotate a support boot. Keep the elbow out of the shirt and the pad.
  function signalHand(f, side, at, weight) {
    if (weight<=0) return;
    const sign=side==='L'?1:-1, g=f.g;
    const shoulder=f['sh'+side], elbow=f['el'+side];
    const shoulderFrom=shoulder.quaternion.clone(), elbowFrom=elbow.quaternion.clone();
    B3BODY.ik2(shoulder,elbow,g.localToWorld(at),new T.Vector3(sign*.8,-.35,-.28).applyQuaternion(g.quaternion),
      B3BODY.L.upper,B3BODY.L.fore);
    shoulder.quaternion.slerp(shoulderFrom,1-weight);
    elbow.quaternion.slerp(elbowFrom,1-weight);
  }

  function followShot(f,ball,t,spin) {
    // A spinner can turn sooner. Let the eyes lead the shoulders and
    // release the turn as a straight drive passes behind the bowler.
    const age=t-(spin ? .11 : .16);
    if (age<=0) return;
    const ray=f.spine.worldToLocal(ball.clone()).sub(f.head.position);
    const visible=keeperEase((ray.z/Math.max(.01,ray.length())+.82)/.54);
    lookAcross(f,ball,visible*keeperEase(age/.22),.38*keeperEase((age-.08)/.32));
  }

  function lookAcross(f, target, weight, shoulders=0) {
    if (weight<=0) return;
    const ray=f.spine.worldToLocal(target.clone()).sub(f.head.position);
    const angle=Math.atan2(ray.x,ray.z), swivel=clamp(angle,-1,1)*shoulders*weight;
    if (swivel) f.spine.rotateY(swivel);
    const yaw=clamp(angle-swivel,-1.25,1.25);
    const pitch=clamp(Math.atan2(-ray.y,Math.hypot(ray.x,ray.z)),-.55,.70);
    f.head.rotation.set(lerp(f.head.rotation.x,pitch,weight),lerp(f.head.rotation.y,yaw,weight),f.head.rotation.z,'YXZ');
  }

  function appeal(P, t, settle=1) {
    const F=S.figs, ump=F.ump.g.position.clone().setY(1.6);
    const lead=S.bowlD.arm>0?'R':'L', other=lead==='R'?'L':'R';
    const join=settle*keeperEase(t/.22)*(1-keeperEase((t-.8)/.36));
    const behind=P.appealKind==='behind', stumped=P.appealKind==='stumped';
    const clip=behind?'edgeAppeal':'appealReach', leadTime=t*(behind?1.92:1.56);
    const recorded=stumped?null:behind?'clubCaughtAppeal':'clubLbwAppeal';
    if (!F.bowl.moving) {
      lookAcross(F.bowl,ump,join,.33);
      const lift=stumped?join*.60:join;
      const usedVideo=recorded && B3BODY.gestureArm(F.bowl,recorded,t,lead,lift,'R');
      if (!usedVideo && !B3BODY.gestureArm(F.bowl,clip,leadTime,lead,lift,'R'))
        signalHand(F.bowl,lead,new T.Vector3(lead==='R'?-.44:.44,1.72,.24),lift);
      const delay=behind?.07:.13, follow=lift*keeperEase((t-delay)/.24)*((stumped||usedVideo)?.30:1);
      if (!B3BODY.gestureArm(F.bowl,clip,(t-delay)*(behind?1.8:1.45),other,follow,'L'))
        signalHand(F.bowl,other,new T.Vector3(other==='R'?-.36:.36,1.49,.31),follow);
    }
    if (!F.keep.moving) {
      const w=.8*join*keeperEase((t-.13)/.20);
      lookAcross(F.keep,ump,w);
      // A keeper already gathering or securing the ball appeals with his gaze.
      // Moving either arm here would also move the gloves off the catch.
      if (!P.gloves) for (const [side,delay] of [['L',.20],['R',.13]]) {
        const lift=w*keeperEase((t-delay)/.17);
        if (!B3BODY.gestureArm(F.keep,clip,(t-delay)*1.48,side,lift))
          signalHand(F.keep,side,new T.Vector3(side==='L'?.36:-.37,1.58,.28),lift);
      }
    }
    if (behind && join>0) {
      const busy=new Set(P.moves.map(m=>m.f));
      const slips=S.field.filter(x=>/slip|gully/.test(x.name) && !busy.has(x.fig)).slice(0,2);
      slips.forEach(({fig},i)=>{
        if (fig.moving) return;
        const u=t-.13-.09*i, w=join*.75*keeperEase(u/.21), side=i?'L':'R';
        lookAcross(fig,ump,w);
        B3BODY.gestureArm(fig,clip,u*1.8,side,w,'R');
      });
    }
  }

  function partnerBeat(P, t) {
    const {bat,ns}=S.figs;
    if (!bat.running || !ns.running || bat.moving || ns.moving || t<.24 || t>1.28) return;
    const w=keeperEase((t-.24)/.24)*(1-keeperEase((t-.78)/.50));
    for (const [f,mate,delay] of [[bat,ns,0],[ns,bat,.15]]) {
      const u=w*keeperEase((t-.24-delay)/.24);
      lookAcross(f,mate.g.position.clone().setY(1.55),.62*u);
      const sign=runnerHand(f), side=sign>0?'L':'R';
      if (!B3BODY.gestureArm(f, f===bat?'gloveA':'gloveB', t-.24-delay, side, .64*u, 'R',
        null, 0, new T.Vector3(0,.045,.075)))
        signalHand(f,side,new T.Vector3(sign*.34,1.20,.32),.40*u);
    }
  }

  function boundaryBeat(P, t) {
    if (!P.path?.length || t<.13 || t>1.15) return;
    const ball=new T.Vector3(...BP.at(P.path,P.sayT).p);
    const busy=new Set(P.moves.map(m=>m.f));
    let best=null, distance=24**2;
    for (const {fig} of S.field) {
      const gap=fig.g.position.distanceToSquared(ball);
      if (!busy.has(fig) && gap<distance) { best=fig; distance=gap; }
    }
    if (!best) return;
    const w=keeperEase((t-.13)/.28)*(1-keeperEase((t-.65)/.50));
    best.spine.rotateX(.12*w);
    lookAcross(best,ball.clone().setY(.05),.75*w);
    if (!B3BODY.gestureArm(best,'boundaryReact',(t-.13)*1.18,'L',.74*w))
      signalHand(best,'L',new T.Vector3(.44,1.07,.25),.62*w);
    if (!B3BODY.gestureArm(best,'boundaryReact',(t-.13)*1.18,'R',.60*w))
      signalHand(best,'R',new T.Vector3(-.37,1.02,.28),.46*w);
  }

  function matchReactions(P, replay=false) {
    const t=S.postT-(P.sayT??P.end);
    if (P.appealT!==undefined && S.postT>=P.appealT)
      appeal(P,S.postT-P.appealT,P.wk?1-keeperEase(t/.28):1);
    if (t>=0) {
      umpSignal(P,t);
      if (P.wk) wicketCheer(P,t,replay);
      else if (/\b(FOUR|SIX)\b/.test(P.label)) {
        boundaryBeat(P,t);
        const {ns,bat}=S.figs;
        if (!S.reduced && !ns.moving && !P.moves.some(m=>m.f===ns)) {
          const w=keeperEase((t-.06)/.23)*(1-keeperEase((t-.63)/.41));
          const sign=runnerHand(ns);
          lookAcross(ns,bat.g.position.clone().setY(1.5),w);
          // A raised glove from the far end, leaving the bat hand alone.
          signalHand(ns,sign>0?'L':'R',new T.Vector3(sign*.36,1.54,.35),w);
          ns.head.rotateX(.14*w*Math.sin((t-.25)*12));
        }
      } else {
        partnerBeat(P,t);
        if (!S.reduced && P.label==='DOT BALL' && t<1.22) applaudStop(P,t);
      }
    }
  }
  function applaudStop(P,t) {
    const f=S.figs.bowl, stop=P.moves.find(m=>m.pickT!==undefined && m.dive);
    if (!stop || f.moving || P.moves.some(m=>m.f===f)) return;
    const u=t-.12, w=keeperEase(u/.23)*(1-keeperEase((u-.72)/.36));
    if (!w) return;
    lookAcross(f,stop.f.g.position.clone().setY(.72),w,.28);
    // Two claps for a diving stop. Work in chest space during the run-on.
    const spread=.052+.15*Math.sin(Math.PI*(u-.29)/.29)**2;
    for (const sign of [-1,1]) {
      const at=f.spine.localToWorld(new T.Vector3(sign*spread,.36,.39));
      signalHand(f,sign>0?'L':'R',f.g.worldToLocal(at),w);
    }
  }
  /* a reaction coming in over its first moments from whatever he was doing (the bowler's captured follow-through,
     the keeper's take) instead of jumping to it: k 0 to 1 */
  function easeIn(f, k, pose) {
    if (k >= 1) { pose(); return; }
    const from = B3BODY.grab(f, f.easeFrom || (f.easeFrom = {q: {}, p: new T.Vector3()}));
    pose();
    B3BODY.blend(f, from, k * k * (3 - 2 * k));
  }
  /* a wicket: the bowler and the keeper (and the catcher once he has it and stopped) throw both arms up and bounce
     on their knees, turned to each other's end; from the moment the umpire's word is on screen to the end of the
     hold. Anyone still running finishes his run first. */
  function wicketCheer(P, t, replay) {
    const F = S.figs, who = [F.bowl, F.keep];
    for (const m of P.moves) if (m.catchT !== undefined && S.postT > m.catchT + 0.1 &&
      (!m.dive || S.postT >= m.dive.up + 0.35)) who.push(m.f);
    const catcher = P.moves.find(m => m.catchT !== undefined);
    if (catcher) P.holder=catcher.f;
    const bounce = S.reduced ? 0 : 0.12 * Math.abs(Math.sin(2 * Math.PI * 1.5 * t)) * Math.max(0, 1 - t / 2.2);
    // the one with the ball in his hands (a catch) takes it up with him
    if (!P.holder) {
      const b = S.ballM.position;
      P.holder = who.find(f => f && f.hR.getWorldPosition(new T.Vector3()).distanceTo(b) < 0.45) || null;
    }
    for (const f of new Set(who)) {
      if (!f || f.moving || (P.gloves && f === F.keep)) continue;
      if (catcher && f === catcher.f) {
        const start = catcher.dive ? catcher.dive.up + 0.35 : catcher.catchT + 0.34;
        const w = clamp((S.postT-start)/0.45,0,1);
        const mate=f===F.bowl?F.keep:F.bowl;
        if (w) easeIn(f,w*w*(3-2*w),()=>B3BODY.stand(f,{hands:'cheer',crouch:0.06+bounce,look:mate.g.position.clone().setY(1.55)}));
        continue;
      }
      const u=t-(f===F.keep?.14:0), w=keeperEase(u/.29), side=f===F.keep?'L':'R', sign=side==='L'?1:-1;
      const mate=catcher?.f || (f===F.bowl?F.keep:F.bowl);
      lookAcross(f,mate.g.position.clone().setY(1.5),w,.24);
      signalHand(f,side,new T.Vector3(sign*.43,1.69+.15*bounce,.20),w);
      signalHand(f,side==='L'?'R':'L',new T.Vector3(-sign*.47,1.58+.25*bounce,.23),w*keeperEase((u-.12)/.26));
    }
    // the close fielders who are free go up too, a beat later the further away they are (the deep ones carry on)
    const bz = F.bowl.g.position, busy = new Set(P.moves.map(m => m.f));
    for (const fl of S.field) {
      const f = fl.fig, dd = f.g.position.distanceTo(bz);
      if (busy.has(f) || who.includes(f) || dd > 30 || t < 0.2 + dd / 40) continue;
      const u = t - 0.2 - dd / 40;
      const side=dd<12?'R':'L', sign=side==='L'?1:-1, w=keeperEase(u/.28);
      const fade=w*(1-keeperEase((u-.82)/.46));
      lookAcross(f,(catcher?.f || F.bowl).g.position.clone().setY(1.5),fade,.28);
      if (!B3BODY.gestureArm(f,'appealReach',u*1.20,side,fade,'R'))
        signalHand(f,side,new T.Vector3(sign*.42,1.60,.28),fade);
    }
    if (catcher || P.gloves) ballInHand(P);
    else if (P.holder) { const h = P.holder.hR.getWorldPosition(new T.Vector3()); placeBall([h.x, h.y + 0.04, h.z]); }
    // the batter who is out drops his head: what he looks at sinks to the turf a step in front of him (not on a
    // run out, which may be the other one)
    if (!/RUN OUT/.test(P.label)) {
      const g = F.bat.g.position, k = clamp((t - 0.3) / 0.8, 0, 1), e = k * k * (3 - 2 * k);
      S.outLook = S.ballM.position.clone().lerp(new T.Vector3(g.x, 0, g.z - 1.2), e);
      // then he turns and walks off towards the leg side, bat in his bottom hand (not while the ball tracking is
      // up, nor if he had set off for a run)
      const wt = t - 0.9;
      if (wt > 0 && !replay && !S.hk && !P.moves.some(m => m.f === F.bat)) {
        const f = F.bat, dt = Math.min(0.1, Math.max(0, wt - (P.walkT ?? wt)));
        P.walkT = wt; S.batRun = true;
        // out of the pose the ball left him in over the first strides, not in one frame
        if (!P.walkFrom || wt < P.walkFrom.t) P.walkFrom = {t: wt, over: WALK_EASE, yaw: f.g.rotation.y, pose: B3BODY.grab(f), turned: {q: {}, p: new T.Vector3()}, blade: bladeNow()};
        const dir = new T.Vector3(-S.d.hand, 0, 0.55).normalize(), v = 1.3 * Math.min(1, wt / 0.6);
        let dy = Math.atan2(dir.x, dir.z) - f.g.rotation.y;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        f.g.rotation.y += dy * Math.min(1, dt * 4 * keeperEase(wt / 0.7));
        if (wt < 10) f.g.position.addScaledVector(new T.Vector3(Math.sin(f.g.rotation.y), 0, Math.cos(f.g.rotation.y)), v * dt);
        if (wt < 10) B3BODY.gait(f, dt, v, {carry: S.d.hand > 0 ? 'R' : 'L', look: f.g.position.clone().addScaledVector(dir, 2.5).setY(0)});
        else B3BODY.stand(f, {look: f.g.position.clone().addScaledVector(dir, 2.5).setY(0)});   // (a long wait: he stops, 13 m off)
        const w = keeperEase(wt / WALK_EASE);
        if (w < 1) {                                          // (that pose turns with him: a blend across half a turn could go either way round)
          const {pose, turned, yaw} = P.walkFrom, spin = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), f.g.rotation.y - yaw);
          for (const j in pose.q) (turned.q[j] ??= new T.Quaternion()).multiplyQuaternions(spin, pose.q[j]);
          turned.p.copy(pose.p);
          B3BODY.blend(f, turned, w);
        }
      }
    }
  }
  /* through to the keeper: once it reaches him it is in his gloves, gathered up to his waist (the gloves follow the
     ball in people(), and he rises with it); one he cannot reach stays where it stopped. Before people(). */
  function keeperGather(P) {
    const kl = P.path && P.still && P.path.length ? keepLine() : null, L = kl && P.path[P.path.length - 1];
    if (!L || Math.abs(L.p[2]-S.keeper.z)>0.6) return;
    const across = Math.abs(L.p[0]-kl.x);
    if (!P.keeperEdge && P.breakT === undefined && across > 1.65) return;
    // (from where he had got to at the contact: he moves with the ball as it comes, and may not be in line yet)
    const from = S.at0?.find(([f]) => f === S.figs.keep)?.[1].x ?? kl.x;
    P.gloves ||= {p:L.p,t:L.t,start:from,travel:Math.max(0.06,Math.min(L.t,0.44)),
      dive:across>0.97 && !S.d.spin && L.t>0.26};
    if (P.wk || P.appealT!==undefined || P.gloves.dive || P.snapThrow || P.breakT!==undefined) return;
    const f=tossTo(L.p);
    if (!f) return;
    if (!P.lob) {
      const target=f.g.localToWorld(new T.Vector3(0,1.08,.44));
      const release=L.t+.68, side=Math.sign(target.x-L.p[0]);
      P.lob={f,target,release,side,low:true};
      // Sample the exact release even when a frame or replay skips over it.
      keeperPose(S.figs.keep,P,target,release);
      const from=pocket(S.figs.keep), duration=clamp(.35+.041*from.distanceTo(target),.46,1.12);
      Object.assign(P.lob,{from,duration,take:release+duration});
    }
    const {release,from:origin,duration,target}=P.lob;
    if (S.postT<release) { delete P.tossT; return; }
    P.tossT=release;
    const u=clamp((S.postT-release)/duration,0,1);
    const p=origin.clone().lerp(target,u);
    p.y+=4.905*duration*duration*u*(1-u);
    placeBall(p.toArray());
  }
  /* who the keeper tosses the ball to: the nearest slip, gully, point or short leg within 20 m (cached per ball) */
  function tossTo(from) {
    if (S.d._toss !== undefined) return S.d._toss;
    let best = null, bd = 20;
    for (const fl of S.field || []) {
      if (!/slip|gully|point|short leg|silly/.test(fl.name) || fl.deep) continue;
      const p = fl.fig.g.position, dd = Math.hypot(p.x - from[0], p.z - from[2]);
      if (dd < bd) { bd = dd; best = fl.fig; }
    }
    return (S.d._toss = best);
  }
  /* the ball in the hand of whoever has it (a fielder who picked it up, the one who took the throw). After move(). */
  function ballInHand(P) {
    // Fade the flight visibility enlargement out before contact. A full
    // sized marker inside a regulation grip would force the fingers apart.
    let contact=0;
    const holdSize=(take,release=Infinity)=>{
      if (take===undefined) return;
      const w=clamp(1+Math.min(S.postT-take,release-S.postT)/.16,0,1);
      contact=Math.max(contact,w*w*(3-2*w));
    };
    if(P.gloves)holdSize(P.gloves.t,P.snapThrow?.release ?? P.lob?.release);
    if(P.lob) {
      holdSize(P.lob.take);
      if(S.postT>=P.lob.take) placeBall(pocket(P.lob.f).toArray());
    }
    if (P.snapThrow && S.postT >= P.snapThrow.release) {
      const {from,release,tt} = P.snapThrow;
      const u = clamp((S.postT-release)/tt,0,1);
      const p = from.clone().lerp(new T.Vector3(0,0.54,0),u);
      p.y += 4.905*tt*tt*u*(1-u);
      placeBall(p.toArray());
    } else if (P.gloves && S.postT >= P.gloves.t && P.tossT === undefined)
      placeBall(pocket(S.figs.keep).toArray());
    for (const m of P.moves) {
      holdSize(m.pickT ?? m.catchT ?? m.takeT,m.throwT);
      if (m.catchT !== undefined && S.postT >= m.catchT) {
        const hp = m.f['h'+(m.single || 'R')].getWorldPosition(new T.Vector3());
        if (!m.single) {
          const u = clamp((S.postT-m.catchT)/(m.dive ? 0.08 : 0.25),0,1);
          hp.lerp(m.f.hL.getWorldPosition(new T.Vector3()),0.5*(1-u*u*(3-2*u)));
        }
        placeBall(hp.toArray());
      } else if (m.holding) placeBall((m.takeT !== undefined && m.target ? pocket(m.f) : m.f.hR.getWorldPosition(new T.Vector3())).toArray());
    }
    if (S.ballM.scale && (P.gloves || P.moves.length))
      S.ballM.scale.setScalar(lerp(1,1/1.9,contact));
  }
  // Sample the same ready stance and release pose used by move(), without
  // disturbing the live player. Preserve the already planned arrival time.
  function throwOrigin(to, aim, scale, player) {
    const f = S.throwRig ||= B3BODY.rig();
    f.g.scale.copy(scale);
    f.g.position.copy(to);
    f.g.rotation.y = Math.atan2(aim.x - to.x, aim.z - to.z);
    B3BODY.stand(f, {crouch: 0.25, hands: 'ready'});
    f.shR.position.x = player?.shR.position.x ?? -B3BODY.L.shW;
    B3BODY.fieldThrow(f,to.distanceTo(aim),0,0.35);
    return f.hR.getWorldPosition(new T.Vector3());
  }
  // Integrate constant angular velocity between impulses. Absolute flight time
  // keeps the seam identical when replaying at a different frame rate.
  function seamAt(d, t, quaternion) {
    quaternion.identity();
    const rotate = (w, span) => {
      if (!w || span <= 0) return;
      const axis = S.spinAxis ||= new T.Vector3();
      axis.set(...w);
      const rate = axis.length();
      if (rate) quaternion.premultiply((S.spinStep ||= new T.Quaternion()).setFromAxisAngle(axis.normalize(), rate * span));
    };
    const bounce = d.bounce;
    rotate(d.path[0].w, bounce ? Math.min(t, bounce.t) : t);
    if (bounce) rotate(bounce.w, t - bounce.t);
  }
  function placeBall(p, flightTime) {
    // The captured action was pulled back to keep the front heel legal.
    // Start at the actual palm and join the unchanged trajectory before bounce.
    if (flightTime !== undefined && flightTime < 0.08 && S.bowlD.hand) {
      const u = clamp(flightTime / 0.08, 0, 1), w = 1 - u * u * (3 - 2 * u);
      const {hand, rel} = S.bowlD;
      p = [p[0] + (hand.x - rel.x) * w, p[1] + (hand.y - rel.y) * w, p[2] + (hand.z - rel.z) * w];
    }
    S.ballM.position.set(p[0], p[1], p[2]);
    S.ballSh.position.set(p[0], 0.005, p[2]);
    S.ballSh.material.opacity = clamp(0.45 - p[1] * 0.04, 0.08, 0.45);
    S.ballSh.visible = S.ballM.visible && !(S.hi && inShadow(p[0], p[2]));      // the sun draws it near the pitch
    const lp = S.lastBall;                                                       // roll the seam with the flight
    if (flightTime !== undefined) {
      seamAt(S.d, flightTime, S.ballM.quaternion);
      // Preserve legibility against the stands without changing collision geometry.
      const size = 1 + 0.24 * clamp((-p[2] - 5) / 12, 0, 1);
      S.ballM.scale.setScalar(lerp(0.58, size, clamp(flightTime / 0.08, 0, 1)));
    } else if (lp) { const dz = p[2] - lp[2], dx = p[0] - lp[0]; S.ballM.rotation.x += dz / (BP.RADIUS * 1.9); S.ballM.rotation.z -= dx / (BP.RADIUS * 1.9); }
    S.lastBall = [...p];
  }

  /* the bat: stance, backlift as the ball is bowled, then the stroke (aimed along the shot); the batter's body goes
     with it (b3body.js: both hands on the handle, the feet where batFeet puts them, the eyes on the ball) */
  const rest = () => S.figs.bat.g.position.clone().setY(0).add(new T.Vector3(0.32 * S.d.hand, 1.0, -0.1));
  /* the backlift before he has picked his stroke: from the bat grounded at his feet (0) up to its top (1), where the
     bottom hand has levered it up and out, the toe to the slips and the face open (the lateral backlift of most
     international batters: docs/batting_strokes.md); it goes up as the ball is let go and is at the top 0.3 s later */
  const LIFT = [[0, 0.3, 1.12], [-0.55, 0.45, 0.7]];
  const batL2W = v => new T.Vector3(v[1] * S.d.hand, v[2], -v[0]);
  // Wait for the delivery before completing the pickup. The player's choice
  // is unknown until the swipe, so every live shot starts from the same guard.
  const captures = () => typeof B3CAPTURE !== 'undefined' && !S.disableCapture;
  const liftT = t => captures() && S.d && S.d.tc > 0
    ? 0.4 + 0.6 * clamp(t / Math.max(0.16, S.d.tc - 0.16), 0, 1)
    : clamp(0.4 + t * 2, 0.4, 1);
  function captureFrame(clip, seconds) {
    const f = clamp(clip.event + clip.fps * seconds, 0, clip.frames.length - 1);
    const i = Math.floor(f), a = clip.frames[i], b = clip.frames[Math.ceil(f)];
    const row = a.map((v, j) => lerp(v, b[j], f - i));
    const world = j => new T.Vector3(row[j+2] * S.d.hand, row[j+1], -row[j]);
    return {row, grip: world(0), d: world(3).normalize()};
  }
  function captureTurn(a, b, w) {
    const q = new T.Quaternion().setFromUnitVectors(a, b);
    return a.clone().applyQuaternion(new T.Quaternion().slerp(q, w)).normalize();
  }
  // The player's address is stable across balls. Only after release may
  // the delivery influence the pickup. Never consult the eventual stroke here.
  const pickupEase = x => { x=clamp(x,0,1); return x*x*(3-2*x); };
  // Seconds relative to impact in each take, followed by the rate at
  // which to leave the top of the lift. Clip selection is independent
  // of the batter's preferred address.
  const pickups = new Map([
    ['cover',  [-.35, -.235, 1]],
    ['fwdDef', [-.54, -.29, 1]],
    ['pull',   [-.50, -.16, .82]],
    ['cut',    [-.47, -.31, 1.25]],
    ['straight',[-.46, -.24, 1.10]],
    ['square', [-.50, -.32, 1.18]],
    ['glance', [-.32, -.22, 1.05]],
    ['hook',   [-.46, -.21, .90]]
  ]);
  // Roll around the shaft (radians) as the wrists release. The same
  // source can produce very different faces on a glide and a reverse.
  const wristRelease = {
    cover:-.17, fwdDef:0, pull:-.54, cut:-.34,
    straight:-.11, square:.20, glance:-.39, hook:-.62,
    backDef:.04, onDrive:-.31, flick:-.63, glide:.40, punch:-.12,
    sweep:-.48, slogSweep:-.67, loftDrive:.13, loftCover:.28, slog:-.58,
    upper:.56, scoop:.63, ramp:.54, paddle:-.25, reverse:.72,
    insideOut:.32, helicopter:-.88
  };
  const strokeTrack = key => B3CAPTURE[motionSource[key] || key];
  const trainedStroke = sh => captures() && !!sh && !!strokeTrack(sh.stroke);
  function followRoll(key,dt) {
    const duration = key==='helicopter' ? .24 : key==='flick' ? .11 : .14;
    return S.d.hand * wristRelease[key] * pickupEase(dt/duration) * (1-S.relax);
  }
  // Source for the early wrist track, tilt at release, lateral component
  // and grip rise in metres. Use one profile per striker across deliveries.
  const guards = [
    ['cut', .70, .55, .13], ['fwdDef', 1.20, .44, .17],
    ['pull', 1.43, .52, .19], ['cover', .87, .61, .15],
    ['straight',1.09,.46,.17], ['square',.83,.63,.15],
    ['glance',.78,.55,.14], ['hook',1.33,.51,.19]
  ];
  function addressStyle() {
    const striker = S.q?.striker;
    const key = striker?.id ?? striker?.name ?? '';
    let hash = 0;
    for (const ch of String(key)) hash = (hash*31 + ch.charCodeAt(0)) >>> 0;
    return guards[hash % guards.length];
  }
  function guardLift(tau,runup,style) {
    // A small wrist tap followed by a quieter second tap for high guards.
    // Keep the toe still between taps and finish the pickup at release.
    const tilt=style[1], period=1.06+.22*tilt;
    const phase=Math.max(0,tau+(runup??0))%period;
    const tap=start=>{
      const u=phase-start;
      return keeperEase(u/.18)*(1-keeperEase((u-.18)/.12));
    };
    const lift=(.064+.026*tilt)*(tap(0)+(tilt>1 ? .62*tap(.39) : 0));
    return lerp(lift,.4,keeperEase(1+tau/.9));
  }
  function pickupGuard(style,u) {
    const [name,tilt,side,height]=style;
    const clip=B3CAPTURE[name] || B3CAPTURE.cover;
    const track=clip.guard;
    const k=u*(track ? track.length-1 : 0), i=Math.floor(k);
    const lift=track ? lerp(track[i],track[Math.ceil(k)],k-i) : 0;
    // The recordings give wrist height, not an observable face angle
    // through the pads. Keep a little clearance while tapping the pitch.
    const rise=Math.max(.075*u,height*u+lift);
    return {angle:tilt*u+lift*1.5, side, rise};
  }
  function address(lift) {
    const style = addressStyle(), h = S.d.hand;
    const u = clamp(lift / .4, 0, 1);
    // The standard blade extends 0.754 m from the grip to the toe.
    const start = rest().add(new T.Vector3(-.02*h,.754+.003-1,0));
    const g = pickupGuard(style,u);
    const d = new T.Vector3(Math.sin(g.angle)*h*g.side,-Math.cos(g.angle),
      Math.sin(g.angle)*Math.sqrt(1-g.side*g.side));
    const p = start.add(new T.Vector3(h*.034*u,g.rise,.065*u));
    return {p,d,roll:h*.18*u};
  }
  function readBall(t) {
    const d=S.d, h=d.hand, line=d.contact.p[0]*h, short=d.len==='short';
    const wide=pickupEase((line-.19)/.23);
    // Read the delivery before a swipe. A high short ball loads higher
    // than a pull, and a leg-side line keeps the elbows closer to the body.
    const key=short ? (wide>.5 ? 'cut' : d.contact.p[1]>1.16 ? 'hook' : 'pull')
      : wide>.75 ? (d.contact.p[1]>.48 ? 'cut' : 'square')
      : line<-.15 ? 'glance' : d.len==='full' || line<.06 ? 'fwdDef'
      : line<.14 ? 'straight' : 'cover';
    const clip=B3CAPTURE[key] || B3CAPTURE.cover;
    const g=address(.4), until=d.tc-t;
    const read=pickupEase((t-.065)/Math.max(.12,d.tc-.27));
    // Use the visible part of the shaft track. A negative clock is time
    // before impact. Don't rush through the lift on slower deliveries.
    const across=key==='pull'||key==='hook'||key==='cut';
    const [load,top,rate]=pickups.get(key);
    const clock=lerp(load,top,read)+Math.max(0,.215-until)*rate;
    const frame=captureFrame(clip,clock);
    const pos=rest().add(new T.Vector3(h*clamp(.08+.38*(frame.grip.x*h-.2),.035,.23),
      clamp(frame.grip.y-.91+(across ? .18 : .04),-.07,.32),clamp(.48*frame.grip.z+.09,-.36,.24)));
    const dir=frame.d;
    if (key==='pull' || key==='hook') {
      // Keep the high backlift away from the grille.
      dir.x=h*Math.max(dir.x*h,.43);
      dir.normalize();
      pos.y-=.085;
      pos.z+=.08;
    }
    // The grip leads the blade into the downswing. An initial press
    // commits to movement but carries no knowledge of the final swipe.
    const press=S.ptrT==null?0:pickupEase((t-S.ptrT)/.11);
    const drive=pickupEase((.19-until)/.17)*(.72+.28*press);
    const target=new T.Vector3(...d.contact.p);
    const plane=across ? new T.Vector3(h,.02,.24).normalize() :
      new T.Vector3(.1*h,-.9,.44).normalize();
    target.addScaledVector(plane,-.59);
    target.y=clamp(target.y,.81,1.38);
    // Keep the hands outside the front pad until the swing clears it.
    target.x=h*Math.max(target.x*h,rest().x*h+.16);
    pos.lerp(target,drive*(across ? .36 : .64));
    const axis=captureTurn(dir,plane,drive*.60);
    if (short) {
      // Without a committed downswing leave space for the back-foot
      // defence and ramps, which start from a raised lateral guard.
      const side=clamp((line-.14)/.16,0,1);
      const w=pickupEase((.34-until)/.245)*(1-.65*press);
      axis.copy(captureTurn(axis,new T.Vector3(.76*h,.42,.49).normalize(),w));
      pos.lerp(rest().add(new T.Vector3((-.1+.34*side)*h,.14,.25)),w);
    }
    if (d.spin && d.lineAtBat>.20) {
      const w=pickupEase((.33-until)/.22)*(1-.2*press);
      axis.copy(captureTurn(axis,new T.Vector3(.98*h,-.14,-.12).normalize(),w));
    }
    const roll=h*lerp(.18,across ? .48 : .36,read)*(1-drive);
    const amount=.57*read*(1-drive);
    return {p:g.p.lerp(pos,read),d:captureTurn(g.d,axis,read),roll,row:frame.row,amount};
  }
  function present(g) {
    setBat(g.p,g.d,{advance:0,pad:0,release:0,...g});
  }
  function bladeRotation(dir,roll=0) {
    const q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,-1,0),dir);
    if(roll)q.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),-roll));
    return q;
  }
  function faceRoll(normal,dir) {
    const local=normal.clone().applyQuaternion(bladeRotation(dir).invert());
    return Math.atan2(local.x,-local.z);
  }
  function rampEntry(pre,hit,w) {
    // Interpolate the whole blade. Turning the shaft and twist separately
    // can spin the face past the ball on a short, high ramp.
    const full=bladeRotation(pre.d,pre.roll).slerp(bladeRotation(hit.dir,hit.roll),w);
    const dir=new T.Vector3(0,-1,0).applyQuaternion(full);
    const twist=bladeRotation(dir).invert().multiply(full);
    return {dir,bladeRoll:-2*Math.atan2(twist.y,twist.w)};
  }
  // Continue the movement already in progress when input arrives. Match
  // the grip and the shaft to the computed collision, leaving timing and
  // the physics result unchanged. Sample the contact-relative clip for
  // curvature instead of stopping the bat while the shot is chosen.
  function committedSwing(sh, t, hit, clip) {
    const end=S.tcEff, start=Math.max(sh.t,end-.24);
    if (t<start) { present(readBall(t)); return; }
    const win=Math.max(.001,end-start), u=clamp((t-start)/win,0,1);
    const a=readBall(start), b=readBall(start-.012);
    const s=u*(.82+.18*u), bow=u*(1-u), h=S.d.hand;
    const path=clip || strokeTrack(sh.stroke);
    const frame=captureFrame(path,t-end);
    const first=captureFrame(path,start-end), last=captureFrame(path,0);
    const offset=frame.grip.clone().sub(first.grip.clone().lerp(last.grip,u)).clampLength(0,.12);
    const delta=a.p.clone().sub(b.p).multiplyScalar(win/.012).clampLength(0,.45);
    const p=a.p.clone().lerp(hit.at,s).addScaledVector(delta,bow*(1-u))
      .addScaledVector(offset,1.4*bow);
    const across=sh.stroke==='pull'||sh.stroke==='hook', cut=sh.stroke==='cut';
    p.x+=h*(across ? .08 : .24)*bow;
    const axis=captureTurn(a.d,hit.dir,s);
    const entry=sh.stroke==='ramp' ? rampEntry(a,hit,u) : null;
    const dir=entry?.dir ?? captureTurn(axis,frame.d,.56*bow);
    const w=pickupEase(u);
    const advance=!clip || across || (cut && !fwdOf(S.d)) ? 0 : w;
    const pad=(sh.padFix ? h*sh.padFix.front.x : 0)+((cut || sh.stroke==='square') ? .32 : sh.stroke==='fwdDef' ? .18 : .155);
    present({p,d:dir,roll:a.roll*(1-w),bladeRoll:entry?.bladeRoll,row:frame.row,amount:a.amount*(1-w),
      advance,pad,across:across&&clip?w:0});
  }
  function liftAt(lift) {
    if (captures()) {
      const u = clamp((lift - 0.4) / 0.6, 0, 1);
      const frame = captureFrame(B3CAPTURE.cover, -0.68 + 0.52 * u);
      const w = clamp(lift / 0.4, 0, 1);
      const p = rest().add(new T.Vector3(-0.02 * S.d.hand, -0.19, 0));
      const target = rest().add(new T.Vector3(0.05 * S.d.hand * u,
        clamp(frame.grip.y - 0.94, -0.08, 0.12), -0.48 * (frame.row[0] - 0.26)));
      return {p: p.lerp(target, w), d: captureTurn(new T.Vector3(0, -1, 0), frame.d, w)};
    }
    const top = S.figs.bat.g.position.clone().setY(0).add(batL2W(LIFT[0]));
    return {p: rest().lerp(top, lift), d: new T.Vector3(0, -1, 0.1).lerp(batL2W(LIFT[1]).normalize(), lift).normalize()};
  }
  /* live, the start of the downswing before the stroke is known: once he touches to play (S.ptrT) inside the last
     0.3 s, the hands start down and the blade turns from up behind him towards back down the pitch, the first part
     every stroke's downswing shares, so the stroke picked at the swipe carries on from a bat already coming down
     (a downswing of about 0.15 s live, not 0.08). Not in a replay, which plays the whole stroke. */
  const PRE = [[0, 0.26, 1.0], [-0.85, 0.4, -0.1]];
  function preAt(t) {
    if (captures() && (!S.rp || !S.shot || trainedStroke(S.shot))) return readBall(t);
    const g = liftAt(liftT(t)), tp = S.ptrT;
    if (captures() && S.d && S.d.spin && S.d.lineAtBat > .20) {
      const u=clamp((t-S.d.tc+.33)/.22,0,1);
      g.d.copy(captureTurn(g.d,new T.Vector3(.98*S.d.hand,-.14,-.12).normalize(),u*u*(3-2*u)));
    }
    if (S.rp || tp == null || !S.d) return g;
    const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    const w = 0.55 * sm((t - tp) / 0.12) * sm((t - (S.d.tc - 0.3)) / 0.12);
    if (w <= 0) return g;
    return {p: g.p.lerp(S.figs.bat.g.position.clone().setY(0).add(batL2W(PRE[0])), w), d: g.d.lerp(batL2W(PRE[1]).normalize(), w).normalize()};
  }
  function pose(lift) {
    if (captures()) { present(address(lift)); return; }
    const l = liftAt(lift);
    setBat(l.p, l.d);
  }
  function placeBat(obj, pos, dirv) {
    obj.position.copy(pos);
    obj.quaternion.setFromUnitVectors(new T.Vector3(0, -1, 0), dirv.clone().normalize());
  }
  // Seconds from contact to the bottom glove opening, then time to let
  // that arm swing down. Leave the helicopter two-handed through its loop.
  const handRelease = {
    cover:[.49,.52], straight:[.49,.52], square:[.46,.50], onDrive:[.49,.54],
    loftDrive:[.42,.62], loftCover:[.42,.62], insideOut:[.43,.61],
    pull:[.42,.57], hook:[.48,.60], cut:[.43,.49], upper:[.39,.52],
    slog:[.42,.58], slogSweep:[.53,.56], helicopter:[.79,.59]
  };
  function freeHand() {
    if ((S.st!=='post' && S.st!=='hold') || S.batRun || S.shot?.contact!=='middle') return 0;
    const timing=handRelease[S.shot.stroke];
    if (!timing || S.postT<=timing[0] || S.post?.moves?.some(m=>m.f===S.figs.bat)) return 0;
    return pickupEase((S.postT-timing[0])/timing[1]);
  }
  /* the batter relaxes once the stroke is over and he is not running: the bat comes down in front of him, toe to the
     turf, and he stands up out of his stride (S.relax, 0 to 1, set by batPose) */
  function setBat(pos, dirv, capture) {
    const feet = batFeet();
    if (feet.up) { pos = pos.clone(); pos.y += 0.09 * feet.up; pos.z -= 0.11 * feet.up; }      // up out of a drive his hands go up with him
    const free=freeHand();
    // Keep the return outside the pads even when the delivery falls
    // outside the filmed contact window. A straight chord from the far
    // side of the body can cross the hips and flip the clearance normal.
    const fallback=!capture && S.shot?.hit && (S.st==='post'||S.st==='hold');
    if(fallback && S.relax>0)
      capture={amount:0,advance:0,pad:0,release:0,low:!!B3SHOT.S[S.shot.stroke]?.kneel};
    if (capture) {
      if (capture.rear) feet.backFoot.addScaledVector(capture.rear,capture.step);
      // Leave space for the blade just outside the front pad.
      const {advance, release, pad} = capture;
      if(capture.plant){
        const shifted=capture.plant.clone().sub(feet.frontFoot).setY(0).multiplyScalar(capture.step);
        feet.backFoot.addScaledVector(shifted,S.relax);
        feet.frontFoot.x=lerp(feet.frontFoot.x,capture.plant.x,capture.step);
        feet.frontFoot.z=lerp(feet.frontFoot.z,capture.plant.z,capture.step);
      }
      feet.frontFoot.x -= S.d.hand * pad * advance;
      feet.yawFront += S.d.hand * advance * 0.4;
      feet.lean *= 1 - release;
      feet.weight -= release * 0.16;
      feet.crouch -= release * 0.06;
    }
    if (S.relax > 0) {
      const h = S.d.hand, w = S.relax;
      // in front of where his feet are (from where he stood at the crease, a long stride put it in his hips), the
      // hands coming round in front of him, not across through him
      const base = feet.frontFoot.clone().lerp(feet.backFoot, 0.5).setY(0), mid = base.clone();
      // The hands start to fold while the blade is still carrying through.
      // Use absolute progress so a replay seek produces the same pose.
      const recovering = capture && S.shot && S.shot.intent !== 'leave';
      const arc = w*(1-w);
      const hands = recovering ? w + .42*arc : w;
      const blade = recovering ? w - .46*arc : w;
      const rest = recovering ? new T.Vector3(.27*h,.93,-.285) : new T.Vector3(.24*h,.84,-.3);
      // The top hand carries the weight beside the lead pad.
      rest.x+=.055*h*free;
      rest.y-=.068*free;
      rest.z-=.105*free;
      const from = pos.clone();
      pos = pos.clone().lerp(base.add(rest), hands);
      if (S.shot && S.shot.stroke === 'scoop' && !fallback) {
        // from over his shoulder the straight way back runs through the middle of him, and the rule below, which keeps
        // his hands off it, sent them from one side to the other in a frame: they go round in front of him
        const round = p => { const a = Math.atan2(mid.z - p.z, (p.x - mid.x) * h); return a < -Math.PI / 2 ? a + 2 * Math.PI : a; };
        const a = lerp(round(from), round(base), hands);
        const r = lerp(Math.hypot(from.x - mid.x, from.z - mid.z), Math.hypot(base.x - mid.x, base.z - mid.z), hands);
        pos.x = mid.x + r * Math.cos(a) * h; pos.z = mid.z - r * Math.sin(a);
      }
      if (recovering) {
        const reach = S.shot.stroke==='reverse' ? .25 : capture.low ? .73 : .18;
        pos.z -= reach*arc;
        pos.y += .11*arc;
        capture.recovery = w;
      }
      const r = new T.Vector3(pos.x - mid.x, 0, pos.z - mid.z), rl = r.length(), rmin = 0.36 * Math.min(1, 3 * w);
      if (rl < rmin && rl > 1e-4) { pos.x = mid.x + r.x * rmin / rl; pos.z = mid.z + r.z * rmin / rl; }
      const lowered = new T.Vector3((.08+.10*free)*h,-1,-.2-.24*free).normalize();
      // (a scoop ends with the bat straight up: straight from there to straight down has no one shortest way, and the
      // blade whipped half round, and his body after it, in three frames; it comes over in front of him)
      if(capture && capture.low || S.shot && S.shot.stroke==='scoop'){
        const mid=new T.Vector3(.24*h,0,-1).normalize();
        dirv=captureTurn(captureTurn(dirv,mid,blade),captureTurn(mid,lowered,blade),blade);
      } else dirv = capture ? captureTurn(dirv.clone().normalize(),lowered,blade) :
        dirv.clone().normalize().lerp(lowered,w).normalize();
    }
    let dn = dirv.clone().normalize();
    let look = S.outLook || (S.ballM.visible ? S.ballM.position : S.figs.bowl.g.position.clone().setY(1.9));
    if (!S.outLook && (S.st==='post'||S.st==='hold') && S.post?.path?.length &&
        !S.post.still && S.contact && S.postT<.32) {
      // Stay over the contact spot through impact, then pick up the shot.
      const t=S.postT, follow=keeperEase((t-.075)/.245);
      look=new T.Vector3(...S.contact.p).lerp(look,follow);
    }
    let last = null;
    const body = (p, d, room, clear) => (last = [p.clone(), d.clone(), room], B3BODY.batter)(S.figs.bat, {clear, top: p.clone().addScaledVector(d, -0.03), bot: p.clone().addScaledVector(d, 0.09), dir: d,
      front: S.d.hand > 0 ? 'L' : 'R', look, room, capture, free, ...feet});
    // the blade kept out of his body: posed, the blade is checked against his legs (padded), hips and trunk, and where
    // it would pass through them it is turned about the hands just far enough to clear (it grows and goes smoothly,
    // so the bat brushes past the pad instead of through it). Then he is posed again round the turned bat.
    // (twice: his trunk leans after the hands, so the second look catches what the first move brought into him).
    // It may move the bat only a little from where the stroke puts it, at most 20 degrees and 8 cm: wedged between
    // the pad and his body, pushes out of one into the other add up, and a bat turned flat over his head is worse
    // than a blade brushing the pad.
    // Where the bat stays in his hips or trunk all the same (the ball met level with his hips, the blade across his
    // belly), he makes room: his hips go back from the bat (B3BODY.batter: room). Only where that leaves the bat
    // clearer than not, and in and out over a fifth of a second, so the hips never jump.
    const pose = rm => { const b = (p, d) => body(p, d, rm); b(pos, dn); const c = clearPose(pos, dn, b); c.left = bladeClear(c.pos, c.dn).pen; return c; };
    const now = S.st === 'post' || S.st === 'hold' ? S.tcEff + S.postT : S.st === 'flight' ? S.simT : -1;
    // back to nothing for a new ball or a replay (the clock going back); not for the hair it can go back as the
    // flight hands over to what follows contact, which dropped the room just as the flick's blade came into him
    if (now < 0 || S.roomAt === undefined || now < S.roomAt - 0.05) { S.roomW = 0; S.roomHold = 0; }
    // (by the time on the screen: just after contact the play runs slowed (S.scale), and timed by the play's own
    // clock the room came too late for the first frames of the follow-through, where the bat was 11 cm in his hips)
    const slow = (S.st === 'post' || S.st === 'hold') && !S.rp ? Math.max(0.1, S.scale || 1) : 1;
    const dt = now >= 0 && S.roomAt !== undefined && now >= S.roomAt ? Math.min(0.1, (now - S.roomAt) / slow) : 0;
    S.roomAt = now;
    if (now >= 0) {
      const c0 = pose(0);
      // once wanted it stays a moment (0.1 s on the screen): through a flick the bat goes in, out and back into his
      // hips over a few frames, and the hips going and coming back with it were away just when it came back (6 cm).
      // In and out over a thirteenth of a second (a twentieth was a twitch in a slog), a few cm a frame: in time for the follow-through's first frames
      // (held only where it does not make it worse: a cut's blade goes the other way round him; and not once he relaxes)
      const c1 = c0.left > 0.015 || S.roomHold > 0 ? pose(1) : null;
      let want = c0.left > 0.015 && c1.left < c0.left - 0.01 ? 1 : 0;
      if (want) S.roomHold = 0.1;
      else if (S.roomHold > 0) { S.roomHold -= dt; if (c1.left <= c0.left + 0.003 && !(S.relax > 0)) want = 1; }
      const rate = S.relax > 0 ? 10 : 13;                     // (relaxing, slower, as it was: a fifth of a second)
      S.roomW = clamp(S.roomW + clamp(want - S.roomW, -rate * dt, rate * dt), 0, 1);
    }
    const c = pose(S.roomW);
    // Fade clearance out around the solved contact. Turning about the grip
    // at impact would displace the blade by as much as 20 cm.
    const hit = S.shot && S.shot.hit;
    if (hit && hit.local && now >= 0) {
      const u = clamp(1 - Math.abs(now - S.tcEff) / (now < S.tcEff ? 0.055 : 0.095), 0, 1);
      if (u > 0) {
        const w = u * u * (3 - 2 * u);
        c.pos.lerp(pos, w); c.dn.lerp(dn, w).normalize();
        body(c.pos, c.dn, lerp(S.roomW, hit.room, w));
      }
    }
    if ((capture?.finish || capture?.amount > 0 || capture?.recovery > 0) && (!hit || capture.transfer || Math.abs(now-S.tcEff) > .095)) {
      // Once the lower glove opens only the top arm limits the reach.
      const f=S.figs.bat, front=S.d.hand>0?'L':'R';
      for (let i=0;i<(capture?.transfer?12:6);i++) {
        let changed=false;
        for (const side of ['L','R']) {
          if (side!==front && free===1) continue;
          const delta=f['sh'+side].getWorldPosition(new T.Vector3()).sub(c.pos)
            .addScaledVector(c.dn,side===front?.03:-.09);
          const reach=B3BODY.L.upper+B3BODY.L.fore-.002+(side===front ? 0 : free*.75);
          if (delta.length()>reach) {
            c.pos.addScaledVector(delta,1-reach/delta.length());
            changed=true;
          }
        }
        if (!changed) break;
        body(c.pos,c.dn,S.roomW);
      }
    }
    // last of all, his arms out of his own chest and helmet, carrying on from the last frame's way out (over contact
    // too, where the clock goes back a hair: started afresh there, his chest jumped 40 degrees the other way)
    const arms = S.batArms && now >= 0 && S.batArms.at >= 0 && now >= S.batArms.at - 0.05 && now < S.batArms.at + 0.12 ? S.batArms : {v: null};
    if (arms.at >= 0 && !arms.v) arms.v = new Float64Array(7);
    const since=now-S.tcEff;
    arms.step=now-arms.at;
    // Filmed finishes already solve the grip against the filmed chest.
    // Keep those together, including when the optional arm solver is absent.
    arms.settling=!!hit && since>.035 && arms.step>=0 && arms.step<.1 && arms.shot===S.shot;
    arms.dampTrunk=arms.settling && !captureFor(S.shot);
    // Short strokes keep both gloves on the bat. A clearance correction
    // near the pad can change direction between two neighbouring samples.
    // Ease the corrected grip and shaft together before the final IK pass.
    const compact=arms.dampTrunk && (S.shot.intent==='block' || S.shot.stroke==='glide'
      || (S.shot.stroke==='flick' && S.shot.contact==='miss'));
    if(compact && arms.grip) {
      const w=1-Math.exp(-arms.step*24);
      c.pos.lerp(arms.grip,1-w);
      c.dn.copy(captureTurn(arms.shaft,c.dn,w));
      last=[c.pos,c.dn,last[2]];
    }
    arms.grip=c.pos;
    arms.shaft=c.dn;
    arms.cushion=compact || (arms.dampTrunk && S.shot.stroke==='onDrive');
    arms.response=lerp(42,19,pickupEase((since-.04)/.26));
    if(arms.cushion){
      // Finish transferring weight before the runner takes over the
      // pelvis. Otherwise the last stride of the swing stops in one tick.
      const leg=S.post?.moves?.find(m=>m.f===S.figs.bat && m.prof===BP.BATTER);
      if(leg) arms.response*=pickupEase((leg.t0-since)/.11);
    }
    arms.shot=S.shot;
    arms.dt = dt; arms.at = now;
    body(...last, S.batArms = arms);
    S.batPen = c.pen; S.batTurn = c.turn;
    placeBat(S.bat, c.pos, c.dn);
    // The contact solve includes the twist of the striking face. Ease
    // into that same orientation and let it unwind after impact.
    let roll=capture?.roll ?? (trainedStroke(S.shot) && now>=S.tcEff
      ? followRoll(S.shot.stroke,now-S.tcEff) : 0);
    if (hit?.roll) {
      const dt=now-S.tcEff;
      const span=dt<0 ? Math.max(.001,S.tcEff-S.shot.t) : .32;
      roll+=hit.roll*pickupEase(1-Math.abs(dt)/span);
    }
    // The swing quaternion can take the short way around a vertical
    // shaft. Keep that change of basis out of the glove joints.
    const bladeRoll=capture?.bladeRoll ?? roll;
    if (bladeRoll) S.bat.rotateY(-bladeRoll);
    const contactTime=S.shot ? S.tcEff : S.d.tc;
    const pressure=now>=0 && Number.isFinite(contactTime)
      ? pickupEase(1-Math.abs(now-contactTime)/.32) : 0;
    B3BODY.batHands(S.figs.bat,c.dn,S.d.hand,roll,free,pressure);
  }
  /* the clearance (setBat): the bat turned and the hands slid out of him, limited, and body() posing him round it */
  function clearPose(pos, dn, body) {
    const dn0 = dn.clone(), pos0 = pos.clone();
    let pen = 0, turn = 0;
    for (let i = 0; i < 2; i++) {
      const c = bladeClear(pos, dn);
      if (!i) pen = c.pen;
      if (!c.dir) break;
      const ang = dn0.angleTo(c.dir);
      dn = ang > CLEAR_TURN ? dn0.clone().applyQuaternion(new T.Quaternion().slerp(new T.Quaternion().setFromUnitVectors(dn0, c.dir), CLEAR_TURN / ang)) : c.dir;
      const sl = c.pos.clone().sub(pos0), slMax = CLEAR_SLIDE + 0.14 * (S.relax || 0);   // relaxing, the hands go round him freely
      pos = pos0.clone().add(sl.length() > slMax ? sl.setLength(slMax) : sl);
      turn = dn0.angleTo(dn);
      body(pos, dn);
    }
    return {pos, dn, pen, turn};
  }
  /* how far the blade is inside the batter (m), and a blade direction turned about the hands that clears him (where
     the blade is in him right below the hands, which turning cannot move, the hands are slid out too; setBat limits both). The
     body as capsules round its bones, the pads, thigh guard and clothes in the radii; the blade as points down its
     middle from the shoulders (0.24 m below the hands) to the toe (0.75), each 3.2 cm (half its depth) thick. */
  const CLEAR_CAPS = [['pelvis', 'neck', 0.13], ['hipL', 'hipR', 0.1], ['neck', 'head', 0.09], ['shL', 'shR', 0.07],
    ['hipL', 'kneeL', 0.085], ['kneeL', 'ankleL', 0.085], ['hipR', 'kneeR', 0.085], ['kneeR', 'ankleR', 0.085]];
  const BLADE_HALF = 0.032, CLEAR_TURN = 0.35, CLEAR_SLIDE = 0.08;
  function bladeClear(pos, dn, f = S.figs.bat, caps = CLEAR_CAPS, slideBelow = 0.4, measureOnly = false) {
    const J = {};
    B3BODY.joints(f);
    for (const k of ['pelvis', 'head', 'shL', 'shR', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR']) J[k] = f[k].getWorldPosition(new T.Vector3());
    J.neck = J.shL.clone().add(J.shR).multiplyScalar(0.5);   // the trunk up to between the shoulders (the spine bone sits on the pelvis)
    const ab = new T.Vector3(), q = new T.Vector3(), push = new T.Vector3();
    let dir = dn.clone(), at = pos.clone(), pen0 = 0;
    const slid = new T.Vector3();
    for (let it = 0; it < 6; it++) {
      let worst = 0, turn = null, slide = null, worstS = 0;
      for (let s = 0.24; s <= 0.751; s += 0.0425) {
        const p = at.clone().addScaledVector(dir, s);
        for (const [a, b, r] of caps) {
          ab.subVectors(J[b], J[a]);
          const k = clamp(q.subVectors(p, J[a]).dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
          push.subVectors(p, q.copy(J[a]).addScaledVector(ab, k));
          const dist = push.length(), pen = r + BLADE_HALF - dist;
          if (pen <= 0) continue;
          if (it === 0) pen0 = Math.max(pen0, pen);
          if (measureOnly) continue;
          push.addScaledVector(dir, -push.dot(dir));             // sideways from the blade only: turning, not sliding
          if (push.lengthSq() < 1e-8) continue;
          if (s < slideBelow) {                                // by the hands: slid out
            if (pen > worstS) { worstS = pen; slide = push.normalize().multiplyScalar(pen + 0.004); }
            continue;
          }
          const need = (pen + 0.004) / s;                      // the turn (radians) that takes this point clear
          if (need > worst) { worst = need; turn = push.normalize().multiplyScalar(need); }
        }
      }
      if (!turn && !slide) break;
      if (turn) dir.add(turn).normalize();
      if (slide) { slid.add(slide); const sm = 0.12 + 0.14 * (S.relax || 0); if (slid.length() > sm) slid.setLength(sm); at.copy(pos).add(slid); }
    }
    return {pen: pen0, dir: pen0 > 0 ? dir : null, pos: at};
  }
  /* the batter's feet (world, at the ankle): the stance; a small trigger step back and across as the bowler lets go;
     then the stride, forward towards the pitch of the ball (the front foot just inside the line, down just before
     the bat meets it) or back and across to a short one. A leave strides less. */
  const FRONT_IN = 0.14;                  // m: the front ankle inside the line of the ball, so the pad is just behind the bat (lbw: track)
  const batT = () => S.st === 'post' || S.st === 'hold' ? S.tcEff + S.postT : S.st === 'runup' ? S.realT - S.runup : S.st === 'ready' || S.st === 'idle' ? -1 : S.simT;
  /* his footwork, chosen (S.fw: setFeet), at time t: how far each foot and his body (the figure, so the bat, the
     stroke and a run after it go with him) have moved from where he took guard. Down the pitch, a chassé: the front
     foot, the back foot up behind it, the front foot again, done before the ball arrives. Across or away to leg, the
     back foot first and the front after it, a quarter of a second. */
  function batMove(t) {
    const o = {front: new T.Vector3(), back: new T.Vector3(), root: new T.Vector3()}, fw = S.fw;
    if (!fw || t <= fw.t0) return o;
    const h = S.d.hand, sm = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }, bump = (k, a, b) => k > a && k < b ? Math.sin(Math.PI * (k - a) / (b - a)) : 0;
    if (fw.kind === 'out') {
      const ts = fw.t0 + 0.04, k = (t - ts) / clamp(S.d.tc - 0.12 - ts, 0.25, 0.55);
      o.front.set(0, 0.07 * (bump(k, 0, 0.4) + bump(k, 0.6, 1)), -fw.adv * (0.55 * sm(k / 0.4) + 0.45 * sm((k - 0.6) / 0.4)));
      o.back.set(0, 0.06 * bump(k, 0.3, 0.7), -fw.adv * sm((k - 0.3) / 0.4));
    } else if (fw.kind === 'leg' || fw.kind === 'off') {
      const k = (t - fw.t0 - 0.03) / 0.25, x = (fw.kind === 'off' ? 1 : -1) * h * B3BALL.SHUFFLE;
      o.back.set(x * sm(k / 0.6), 0.05 * bump(k, 0, 0.6), 0);
      o.front.set(x * sm((k - 0.3) / 0.7), 0.05 * bump(k, 0.3, 1), 0);
    }
    o.root.set((o.front.x + o.back.x) / 2, 0, (o.front.z + o.back.z) / 2);
    return o;
  }
  /* the figure where his footwork has taken him (from batPose, before the bat is placed from it) */
  function batPlace(t) { if (S.bat0) S.figs.bat.g.position.copy(S.bat0).add(batMove(t).root); }
  /* forward or back: what he chose, else the length's */
  const fwdOf = d => { const k = S.fw && S.fw.kind; return k === 'front' || k === 'out' ? true : k === 'back' ? false : d.len !== 'short'; };
  function batFeet(tAt, fixAt) {
    const d = S.d, h = d.hand, A = B3BODY.L.ankle;
    const t = tAt !== undefined ? tAt : batT();
    batPlace(t);
    const g = S.bat0 || S.figs.bat.g.position, mv = batMove(t), az = S.fw && S.fw.kind === 'out' && t > S.fw.t0 ? S.fw.adv : 0;
    const sm = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
    const front = new T.Vector3(g.x + 0.02 * h, A, -1.29).add(mv.front), back = new T.Vector3(g.x, A, -0.85).add(mv.back);
    const trig = sm((t - 0.05) / 0.2);
    back.x += 0.08 * h * trig; back.z += 0.03 * trig;
    let yawFront = 0.45 * h, yawBack = 0, weight = 0.45, crouch = 0.06 + (S.st === 'ready' ? S.breath || 0 : 0);
    let guard=1;
    // (in a replay the stroke is known from the start, and its footwork comes in with the stride)
    const early = S.shot && S.rp && !trainedStroke(S.shot);
    const tF = early ? Math.min(S.shot.t, S.tcEff - 0.42) : S.shot && S.shot.t;
    const rF = Math.max(0.012, Math.min(early ? 0.3 : 0.15, S.tcEff - tF));
    if (t > 0) {
      // the stride goes to where the bat will meet the ball: once he has played, that is where it is when his swing
      // arrives (an early shot meets it further down the pitch, and he reaches it with his front foot, not by
      // stretching his arms), and the foot is down just before then
      const sh = S.shot && S.shot.intent !== 'leave' && S.contact && (S.shot.contact === 'middle' || S.shot.contact === 'edge') ? S.shot : null;   // (a miss keeps its stride: lbw reads the legs)
      // (from the swipe on, over the same time as the stroke's own footwork: at once, the foot jumped 40 cm in a frame)
      const known = sh ? sm((t - tF) / rF) : 0, was = d.contact.p;
      const tcm = sh ? lerp(d.tc, Math.min(d.tc, S.tcEff), known) : d.tc;
      // where a stride can end, from where the bat will meet it (x, z)
      const along = z => clamp(z + 0.08, -2.15 - az, -1.4 - az), stride = x => clamp((x - FRONT_IN * h) * h, -0.55, 0.35) * h;
      const tx = sh ? lerp(stride(was[0]), stride(S.contact.p[0]), known) : stride(was[0]), tz = sh ? lerp(along(d.zc), along(S.contact.p[2]), known) : along(d.zc);
      const cp = [sh ? lerp(was[0], S.contact.p[0], known) : was[0]];
      // forward, it starts 0.5 s before contact and the front foot is down 0.13 s before; back, it takes a quarter of
      // a second and is done 0.2 s before (docs/batting_strokes.md)
      const fwd = fwdOf(d), ts = Math.max(0.15, tcm - (fwd ? 0.5 : 0.46)), te = Math.max(ts + 0.1, tcm - (fwd ? 0.13 : 0.2));
      const k = clamp((t - ts) / (te - ts), 0, 1), e = sm(k);
      guard=1-e;
      const lift = 0.07 * Math.sin(Math.PI * k), cx = cp[0], leave = S.shot && S.shot.intent === 'leave' ? sm((t - S.shot.t) / 0.32) : 0;
      if (fwd) {
        const to = new T.Vector3(tx, A, tz);
        if (leave) to.lerp(front, 0.55 * leave);
        front.lerp(to, e); front.y += lift;
        if (known > 0 && known < 1) front.y = Math.max(front.y, A + 0.3 * Math.min(0.2, Math.abs(along(S.contact.p[2]) - along(d.zc))) * Math.sin(Math.PI * known));   // a quick step, not a slide
        back.lerp(new T.Vector3(back.x + 0.04 * h, A, back.z - 0.14), e);     // the back foot is pulled after it
        yawFront = lerp(0.45, 0.8, e) * h; weight = lerp(0.45, 0.72, e);
      } else {
        const to = new T.Vector3(clamp((cx - 0.36 * h) * h, -0.6, 0.4) * h, A, -0.68);
        if (leave) to.lerp(back, 0.5 * leave);
        back.lerp(to, e); back.y += lift;
        front.lerp(front.clone().add(new T.Vector3(0.06 * h, 0, 0.12)), 0.7 * e);
        yawBack = -0.2 * h * e; weight = lerp(0.45, 0.28, e);
      }
      crouch = 0.06 + 0.05 * e;
    }
    // Stagger the feet at guard, then transfer into the authored stride.
    // At contact the original foot and pad targets are unchanged.
    front.x+=.085*h*guard;
    crouch-=.037*guard;
    // the stroke's own footwork once it is picked (b3shots.js: feet, [along, off] in m), over 0.15 s from the swipe;
    // a sweep goes down on one knee
    let kneel = 0, lean = 0;
    const sh = S.shot, st = sh && B3SHOT.S[sh.stroke];
    if (st && t > tF) {
      const fk = sm((t - tF) / rF), off = v => new T.Vector3(v[1] * h, 0, -v[0]).multiplyScalar(fk);
      if (st.feet && st.feet.front) front.add(off(st.feet.front));
      if (st.feet && st.feet.back) back.add(off(st.feet.back));
      if (st.kneel) {
        // A late swipe can leave only 80 ms to impact. Plant the front foot
        // on time, but let the hips and trailing knee settle through impact.
        // The scoop starts from a wider stance and needs an earlier hip bend
        // while the back foot comes in, then a soft landing on the pad.
        if (sh.stroke === 'scoop') kneel = 1 - (1 - clamp((t - tF) / 0.46, 0, 1)) ** 2;
        else if (sh.stroke === 'reverse') kneel = sm((t - tF) / 0.235);
        else kneel = sm((t - tF) / (rF * 0.7));
        weight = lerp(weight, 0.62, kneel);
      }
      // the pull and the hook swivel: the back foot pivots open and the weight goes from it to the front foot
      if (sh.stroke === 'pull' || sh.stroke === 'hook') {
        const w = sm((t - (S.tcEff - 0.2)) / 0.35);
        yawBack = lerp(yawBack, -0.7 * h, w); weight = lerp(weight, 0.55, w);
      }
      // a front-foot stroke along the ground puts the head over the ball (the forward defence most of all)
      if (st.foot !== 'back' && !st.kneel && fwdOf(d) && sh.intent !== 'loft') {
        lean = (sh.stroke === 'fwdDef' ? 0.3 : 0.16) * fk; weight = lerp(weight, 0.8, fk);
      }
      // the feet moved off the line of the bat where at contact his pad would be in its way (padFix), there by contact
      const fx = fixAt || sh.padFix;
      if (fx) {
        const w = fixAt ? 1 : sm((t - tF) / Math.max(0.04, S.tcEff - tF));
        front.addScaledVector(fx.front, w); back.addScaledVector(fx.back, w);
      }
    }
    // the ball gone, a drive carries him up onto a straighter front leg, the back foot dragged up after it on its toe
    // (seen in club films: he is up within a third of a second of hitting it; ours stayed down in the lunge). Not a slog, which wraps round him
    let tipBack = 0, up = 0;
    if (st && st.foot !== 'back' && !st.kneel && (sh.contact === 'middle' || sh.contact === 'edge') && sh.intent !== 'block' && sh.stroke !== 'slog' && fwdOf(d) && (S.st === 'post' || S.st === 'hold')) {
      const w = sm((S.postT - 0.06) / 0.36), left = 1 - S.relax;
      back.lerp(front, 0.48 * w); back.y = A + 0.065 * w * left;
      tipBack = 0.6 * w * left; up = w * left; crouch = lerp(crouch, 0.045, w); weight = lerp(weight, 0.82, w); lean *= 1 - 0.7 * w;
    }
    if (S.relax > 0) {                                         // up out of the stride: the back foot steps up, off the knee
      const w = S.relax;
      const mid = front.clone().lerp(back, 0.35);              // the front foot comes back a little, the back one up to it
      front.lerp(mid, 0.5 * w);
      back.lerp(new T.Vector3(front.x - 0.05 * h, A, front.z + 0.42), 0.9 * w);
      weight = lerp(weight, 0.5, w); kneel *= 1 - w; lean *= 1 - w; crouch = lerp(crouch, 0.02, w);
      yawBack = lerp(yawBack, 0.2 * h, w);
    }
    return {frontFoot: front, backFoot: back, yawFront, yawBack, weight, crouch, kneel, lean, tipBack, up};
  }
  // The data contains right-handed grip, torso and elbow tracks. Keep the
  // actual delivery's solved strike, pad placement and movement of the crease
  // origin. No inference or network access during a ball.
  // Each derivative reuses one recording, with a different strike and finish.
  const motionSource = {
    backDef:'fwdDef', onDrive:'straight', flick:'glance', glide:'cut',
    punch:'straight', sweep:'pull', slogSweep:'hook', loftDrive:'straight',
    loftCover:'cover', slog:'pull', upper:'cut', scoop:'glance', ramp:'cut',
    paddle:'glance', reverse:'cut', insideOut:'cover', helicopter:'hook'
  };
  // Contact windows in metres, mirrored into the batter's coordinates.
  // Each row is [intent, minimum line, maximum line, low, high].
  const windows = {
    backDef: ['block',.16,.47,.8,1.24],
    punch: ['ground',.20,.47,.7,.99],
    glide: ['ground',.10,.29,.76,.85],
    upper: ['loft',.23,.32,1.16,1.28],
    ramp: ['loft',.21,.30,1.08,1.16],
    sweep: ['ground',-.35,-.03,.24,.38],
    slogSweep: ['loft',-.19,-.05,.43,.51],
    slog: ['loft',-.27,-.02,.26,.8],
    scoop: ['loft',-.39,-.20,.28,.36],
    reverse: ['ground',.25,.38,.39,.44],
    paddle: ['ground',.035,.16,.38,.435],
    insideOut: ['loft',-.29,.2,.2,.595],
    helicopter: ['loft',-.08,.06,.65,.75]
  };
  function captureFor(sh) {
    if (!captures()) return null;
    const inside = sh.stroke === 'insideOut' && sh.fw && sh.fw.kind === 'leg';
    if (sh.fw && !inside) return null;
    if (sh.intent === 'leave') return canWithdraw() ? B3CAPTURE.leave : null;
    if (sh.contact !== 'middle') return null;
    const [x, y, z] = S.contact.p, line = x * S.d.hand;
    const limits = windows[sh.stroke];
    if (limits) {
      const [intent,left,right,low,high] = limits;
      if (S.disableTransfers || sh.intent !== intent || line < left || line > right || y < low || y > high) return null;
      const back = ['backDef','punch','glide','upper','ramp'].includes(sh.stroke);
      if (back ? fwdOf(S.d) || z < -.9 || z > -.72 :
          sh.stroke === 'helicopter' ? z < -1.5 || z > -1.3 :
          !fwdOf(S.d) || z < -2 || z > -1.62) return null;
      if (sh.stroke === 'insideOut' && !inside) return null;
      if (sh.stroke === 'reverse' && !(S.d.spin && S.d.lineAtBat > .20)) return null;
      return B3CAPTURE[motionSource[sh.stroke]] || null;
    }
    if (!S.disableTransfers && fwdOf(S.d) && z >= -2 && z < -1.62 &&
        y >= .23 && y <= .55 && Math.abs(line) <= .43 &&
        ((sh.intent === 'ground' && ['onDrive','flick'].includes(sh.stroke)) ||
         (sh.intent === 'loft' && ['loftDrive','loftCover'].includes(sh.stroke))))
      return B3CAPTURE[motionSource[sh.stroke]] || null;
    if (!B3CAPTURE[sh.stroke]) return null;
    if (sh.stroke === 'pull' || sh.stroke === 'hook') {
      const hook = sh.stroke === 'hook';
      return sh.intent === (hook ? 'loft' : 'ground') && !fwdOf(S.d) &&
        y >= (hook ? 1.1 : .92) && y <= (hook ? 1.62 : 1.32) &&
        line >= -.10 && line <= .14 ? B3CAPTURE[sh.stroke] : null;
    }
    if (sh.stroke === 'cut') return sh.intent === 'ground' && line >= .32 && line <= .65 &&
      fwdOf(S.d) && z < -1.62 && y >= .5 && y <= .85 ? B3CAPTURE.cut : null;
    if (!fwdOf(S.d) || (sh.intent !== 'ground' && sh.intent !== 'block')) return null;
    if (sh.stroke === 'square' || sh.stroke === 'straight')
      return sh.intent === 'ground' && z < -1.62 && z >= -2.05 && y >= .19 && y <= .58 &&
        line > -.18 && line < .35 ? B3CAPTURE[sh.stroke] : null;
    if (z > -1.62 || z < -2.05 || y < 0.12 || y > (sh.stroke === 'cover' ? 0.59 : 0.49)) return null;
    if (line < -0.40 || line > 0.42 || (sh.stroke === 'glance' && line > -0.1)) return null;
    return B3CAPTURE[sh.stroke];
  }
  function canWithdraw() {
    return captures() && B3CAPTURE.leave && !S.fw && S.d.contact && S.d.contact.p[2]<-1.5 &&
      S.d.contact.p[0] * S.d.hand > .32;
  }
  function capturedLeave(t) {
    // No input is a leave only after the delivery passes. Use the same
    // withdrawal before and after that event, relative to the ball clock.
    const dt = t - S.d.tc, start = S.rp ? -.58 : -.08;
    const from = preAt(Math.min(t, S.d.tc + start));
    if (dt <= start) { present(from); return; }
    const clip = B3CAPTURE.leave, frame = captureFrame(clip, dt);
    const u = clamp((dt-start)/(S.rp ? .32 : .12),0,1), w = u*u*(3-2*u);
    const p = rest().add(new T.Vector3(-.06*S.d.hand, .27, .08));
    p.addScaledVector(frame.grip.sub(captureFrame(clip,0).grip), .5);
    const dir = frame.d.clone();
    dir.x = S.d.hand * clamp(dir.x*S.d.hand, .08, .32);
    dir.z = Math.max(.68,dir.z);
    setBat(from.p.lerp(p,w),captureTurn(from.d,dir.normalize(),w),
      {row:frame.row,amount:w*(1-S.relax),pad:0,advance:0,release:0});
  }
  function capturedStroke(clip, t, hit) {
    const dt = t - S.tcEff, sh = S.shot;
    const smooth = x => { x = clamp(x, 0, 1); return x*x*(3-2*x); };
    const frame = captureFrame(clip, dt), at = captureFrame(clip, 0);
    const across = sh.stroke === 'pull' || sh.stroke === 'hook';
    const cutting = sh.stroke === 'cut';
    const base = S.figs.bat.g.position.clone().setY(0), h = S.d.hand;
    const lock = 1 - smooth(dt / .22);
    const p = hit.at.clone();
    const dir = captureTurn(frame.d, hit.dir, 1 - smooth(dt / (sh.stroke==='hook' ? .19 : .11)));
    if (dt > 0) {
      // Retarget the release of the hands relative to the planted lead boot.
      // A camera-space grip can otherwise pass through the face on a long
      // stride, or outrun the arms when the front foot is on the leg side.
      const finish = batFeet().frontFoot.clone();
      const delta = frame.grip.clone().sub(at.grip);
      if (across) {
        // Resolve the hidden depth through the turn. Carry the hands across
        // the chest on a radius rather than cutting through the torso.
        const u = smooth(dt/.32), hook = sh.stroke === 'hook';
        const angle = u * (hook ? 2.26 : 2.05);
        const reach = base.clone().add(new T.Vector3(h*.42*Math.cos(angle),
          clamp(hit.at.y + .48*delta.y,1.03,1.5),-.52*Math.sin(angle)));
        p.copy(hit.at).lerp(reach,smooth(dt/.13));
        const arc = ((hook ? 4.12 : 3.84) - (hook ? 1.32 : 1.04)*smooth((dt-.46)/.32))*u;
        const swept = new T.Vector3(h*Math.cos(arc),clamp(.5*frame.d.y,-.24,.58)+u*(hook?.52:.06),-Math.sin(arc));
        dir.copy(captureTurn(hit.dir,swept.normalize(),smooth(dt/.1)));
      } else if (sh.intent === 'block') {
        p.copy(hit.at).addScaledVector(delta, 0.12);
        dir.copy(hit.dir);
      } else {
        finish.x += h * ((cutting ? .40 : .25) + 0.25 * clamp(h * delta.x, -0.2, 0.25));
        finish.z += clamp(delta.z * 0.32, -0.12, 0.12) - 0.22;
        finish.y = clamp(hit.at.y + 0.68 * delta.y, 0.85, 1.49);
        if (sh.stroke==='straight') finish.y = Math.min(finish.y,1.36);
        if (sh.intent==='loft') {
          const lift = smooth(dt/.32);
          finish.y = lerp(finish.y,1.46,lift);
          finish.z += .09 + .04*lift;
          finish.x -= .045*h*lift;
          dir.copy(captureTurn(dir,new T.Vector3(-.35*h,.93,-.15).normalize(),lift));
        }
        p.copy(hit.at).lerp(finish, smooth(dt / 0.13));
      }
    }
    const row = frame.row;
    const block = sh.intent === 'block';
    // padFix was computed for a different path. Account for its lateral
    // contribution once, so a wide stride cannot drag a knee across the bat.
    const pad = (sh.padFix ? h * sh.padFix.front.x : 0) +
      (cutting ? .32 : sh.stroke==='square' ? .32 : block ? 0.18 : 0.155);
    const release = block ? 0 : smooth(dt / 0.14) * (1 - S.relax);
    const advance = across || (cutting && !fwdOf(S.d)) ? 0 : 1-S.relax;
    const amount = (1-lock)*(1-S.relax);
    const squareFold = sh.stroke==='square' ? smooth((dt-.16)/.21)*(1-S.relax) : 0;
    setBat(p,dir,{row, amount, release, pad, advance, squareFold,
      across:across ? 1-smooth((dt-.03)/.095) : 0});
  }
  // Retarget the measured grip excursion around the actual strike. The
  // finish is expressed relative to the contact, in the batter's frame.
  const finishes = {
    //              hand displacement      blade direction       duration
    backDef:   [[0,-.05,-.05], null, .22],
    glide:     [[.08,-.08,.04], [.93,-.28,.20], .28],
    punch:     [[.06,-.06,-.23], [.5,-.6,-.6], .28],
    upper:     [[.12,.27,-.04], [.52,.81,.3], .32],
    ramp:      [[.09,.14,.02], [.83,.48,-.24], .29],
    sweep:     [[-.12,.16,-.14], [-.94,.15,-.32], .35],
    slogSweep: [[-.12,.42,-.14], [-.81,.58,-.1], .38],
    slog:      [[-.12,.28,-.08], [-.8,.58,-.1], .38],
    reverse:   [[.16,.04,-.12], [.97,.03,-.25], .23],
    paddle:    [[-.08,.02,-.08], [-.33,-.65,-.68], .26],
    scoop:     [[.02,.34,-.08], [.32,.78,-.56], .35],
    insideOut: [[.12,.46,-.02], [.3,.94,-.2], .38],
    helicopter:[[.04,.21,-.1], [-.82,.47,-.23], .48]
  };
  const plantOffsets = {
    insideOut:[-.26,0,.04], helicopter:[-.59,0,.05],
    reverse:[-.39,0,.20], scoop:[-.36,0,-.14]
  };
  function helicopterFinish(p,dir,dt,h) {
    // Keep an unwrapped angle. A shortest-arc interpolation between
    // the start and end of a complete revolution would skip the loop.
    const lift=pickupEase((dt-.095)/.19);
    const loop=pickupEase((dt-.24)/.52);
    const a=-1.25-2*Math.PI*loop;
    const overhead=new T.Vector3(h*Math.cos(a),.85-.26*Math.cos(2*Math.PI*loop),Math.sin(a)).normalize();
    dir.copy(captureTurn(dir,overhead,lift));
    p.y=lerp(p.y,1.72,lift);
    p.z+=.085*lift;
  }
  function transferStroke(clip,t,hit) {
    const key=S.shot.stroke, h=S.d.hand, dt=t-S.tcEff;
    const [offset,axis,duration]=finishes[key];
    const v=([x,y,z])=>new T.Vector3(h*x,y,z);
    const smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
    const start=Math.max(S.shot.t,S.tcEff-.24);
    batPlace(t);
    const pre=readBall(Math.min(t,start));
    if(t<start){present(pre);return}
    const short=!fwdOf(S.d), kneel=B3SHOT.S[key].kneel;
    const enter=dt>=0 ? 1 : clamp((t-start)/Math.max(.001,S.tcEff-start),0,1);
    const w=(1-S.relax)*smooth(enter);
    const rise=key==='paddle'?w*.85:
      key==='scoop'?w*smooth(dt/.15):key==='slogSweep'?w*smooth((dt+.22)/.2):0;
    const frame=captureFrame(clip,dt<0?dt:.4*dt/duration);
    const delta=frame.grip.sub(captureFrame(clip,0).grip).clampLength(0,.48);
    // Keep a moving entry into the short, contact-anchored swing.
    const swing=key==='reverse'||key==='ramp' ? enter : enter*(.9+.1*enter);
    const u=clamp(dt/duration,0,1);
    const whip=key==='helicopter'||key==='reverse'||key==='scoop'||key==='ramp';
    const follow=smooth(whip ? u+.52*u*(1-u) : u);
    const p=pre.p.clone().lerp(hit.at,swing);
    if (dt<0) {
      const velocity=pre.p.sub(readBall(start-.012).p)
        .multiplyScalar((S.tcEff-start)/.012).clampLength(0,.35);
      p.addScaledVector(velocity,enter*(1-enter)*(1-enter));
    }
    let dir=captureTurn(pre.d,hit.dir,swing), bladeRoll;
    if(dt<0 && key==='ramp'){
      ({dir,bladeRoll}=rampEntry(pre,hit,swing));
      p.z-=.05*Math.sin(Math.PI*swing);
    }
    if(dt<0 && key==='reverse'){
      const mid=v([.55,-.8,-1]).normalize();
      // Spread the wrist turn away from its mid-swing peak as the hips
      // lower. Both the picked-up bat and the strike stay anchored.
      const turn=swing+.1*(swing-smooth(swing));
      dir=captureTurn(captureTurn(pre.d,mid,turn),captureTurn(mid,hit.dir,turn),turn);
    }
    const wrap=['sweep','slogSweep','slog','reverse','helicopter','scoop','insideOut'].includes(key);
    if(dt>0){
      p.addScaledVector(v(offset),follow);
      if(key==='helicopter'){
        // Lead with the handle before the toe circles the shoulder.
        p.y+=.105*Math.sin(Math.PI*follow);
        p.x+=h*.075*Math.sin(2*Math.PI*follow);
      }
      if(axis){
        const mid=v(key==='helicopter'?[.72,.12,-1.2]:[0,key==='scoop'?.25:0,-1]).normalize();
        dir=wrap ? captureTurn(captureTurn(hit.dir,mid,follow),captureTurn(mid,v(axis).normalize(),follow),follow)
          : captureTurn(hit.dir,v(axis).normalize(),follow);
      }
    }
    const amount=w*smooth(Math.abs(dt)/.16);
    p.addScaledVector(delta,.18*amount);
    // Put the lead ankle beside the grip on low shots. Each offset is
    // measured in metres from the solved strike, mirrored by v().
    const placement = plantOffsets[key] || (kneel && [-.26,0,-.14]);
    const plant = placement ? hit.at.clone().add(v(placement)) : null;
    const step = smooth(enter);
    const low=kneel||key==='slog'||key==='helicopter';
    if(low && dt>0){
      const out=smooth(dt/.18);
      p.z-=.21*out;
      if(key==='scoop')p.x+=h*.27*out;
      if(key==='helicopter')p.x+=h*.06*out;
      if(key==='slogSweep')p.z-=.12*out;
      if(key==='paddle')p.x-=.22*h*out;
      p.y-=.07*out;
    }
    if (dt < 0) {
      if (kneel) {
        const width = key==='scoop' ? .5 : key==='slogSweep' ? .39 :
          key==='reverse' ? 0 : .32;
        p.x += width*h*amount;
      }
      const arc=Math.sin(Math.PI*swing);
      if (key==='helicopter') p.x += .22*h*arc;
      if (key==='paddle') p.x += .05*h*arc;
      if (key==='reverse') {
        // Pass below the grille as the wrists turn through the reverse.
        p.x -= .1*h*arc;
        p.y -= .19*amount + .04*arc;
      }
      if (key==='reverse'||key==='scoop') p.z-=(key==='reverse' ? .06 : .095)*arc;
    }
    if(key==='helicopter' && dt>0) helicopterFinish(p,dir,dt,h);
    if(key==='reverse' && dt>0){
      // Sweep and Reverse Shot, Mr. ZR Zia, 91.44–92.71 s. The wrists
      // finish low beyond the front pad before the bat comes back up.
      const lift=smooth((dt-.32)/.65);
      p.y+=.23*lift;
      p.z-=.085*lift;
      p.x-=.065*h*lift;
      dir=captureTurn(dir,v([.54,.72,-.44]).normalize(),lift);
    }
    if(key==='reverse'||key==='scoop'){
      p.y=Math.max(p.y,.04-.75*dir.y);
    }
    // The ramp needs space on the off side. Replace the generic pad
    // correction, which can change sides as the timing offset changes.
    const rear = key==='ramp' ? v([-.17,0,-.08]).sub(S.shot.padFix.back) : null;
    let back = short ? w : 0;
    if (key==='ramp') back *= .36+.53*smooth(dt/.08);
    if (key==='glide') back *= .83-.21*smooth(1-Math.abs(dt)/.04);
    // Carry the preparation through the change of source, then let
    // the hands turn over after the solved collision.
    const blend=dt<0 ? pre.amount*(1-smooth(enter)) : 0;
    const row=blend ? frame.row.map((n,i)=>lerp(pre.row[i],n,smooth(enter))) : frame.row;
    const roll=dt<0 ? pre.roll*(1-smooth(enter)) : followRoll(key,dt);
    const punchFold = key==='punch' ? smooth((dt-.055)/.15)*(1-S.relax) : 0;
    setBat(p,dir,{row,amount:amount+blend,roll,bladeRoll,advance:0,pad:0,release:0,punchFold,
      rear,back,plant,step,low,rise,transfer:true});
  }
  function batPose() {
    const sh=S.shot;
    if (!trainedStroke(sh)) return batMotion();
    const t=batT(), press=S.ptrT;
    // Reconstruct only the information that had arrived at this instant.
    // This also covers CPU shots queued before the bowler has released.
    try {
      if ('press' in sh) S.ptrT=sh.press;
      if (t<sh.t && t<S.tcEff) S.shot=null;
      batMotion();
    } finally {
      S.shot=sh;
      S.ptrT=press;
    }
  }
  function batMotion() {
    const d = S.d, sh = S.shot;
    S.relax = 0;
    if (!S.batRun) batPlace(batT());
    if (S.batRun) {                                              // running: the bat carried in the bottom hand
      const f = S.figs.bat, hand = f[d.hand > 0 ? 'hR' : 'hL'].getWorldPosition(new T.Vector3());
      const shaft=runBat(f,hand), from=S.post?.walkFrom;
      if(f.running?.gripOffset && f.running.launch<1 && !from)
        hand.addScaledVector(f.running.gripOffset,1-f.running.launch);
      if (from && S.post.walkT<from.over) {
        const turn=new T.Quaternion().setFromUnitVectors(shaft.normalize(),from.blade);
        shaft.applyQuaternion(turn.slerp(new T.Quaternion(),keeperEase(S.post.walkT/from.over)));
      }
      placeBat(S.bat,hand,shaft);
      B3BODY.batHands(f,shaft,d.hand,0,0,1,true);
      return;
    }
    if (!sh && (S.st === 'runup' || (S.st === 'flight' && S.simT<0))) {
      pose(guardLift(batT(),S.runup,addressStyle()));
      return;
    }
    if (!sh && S.st === 'flight') {
      if ((S.ptrT == null || S.simT<S.ptrT) && canWithdraw() && S.simT>S.d.tc-.08) { capturedLeave(S.simT); return; }
      present(preAt(S.simT)); return;
    }
    if (!sh) { pose(0.4); return; }
    const u = BP.dir(sh.angle, d.hand), h = d.hand;
    const t = (S.st === 'post' || S.st === 'hold') ? S.tcEff + S.postT : S.simT;
    const after = (S.st === 'post' || S.st === 'hold') && !S.batRun;   // relaxing from rs s after contact, over 0.7 s
    const relaxFrom = rs => { if (after) { const r = clamp((S.postT - rs) / 0.7, 0, 1); S.relax = r * r * (3 - 2 * r); } };
    if (sh.intent === 'leave') {
      relaxFrom(0.5);
      if (canWithdraw()) capturedLeave(t);
      else {
        // from wherever he had the bat when he let it go, up out of the way in a third of a second (not at once)
        const g = preAt(Math.min(t, sh.t)), w = pickupEase((t - sh.t) / 0.32);
        const p = g.p.clone().lerp(rest().add(new T.Vector3(0, 0.25, 0.05)), w), dir = captureTurn(g.d.clone().normalize(), new T.Vector3(0, 0.9, 0.35).normalize(), w);
        setBat(p, dir, g.row ? {advance: 0, pad: 0, release: 0, row: g.row, amount: (g.amount || 0) * (1 - w), roll: (g.roll || 0) * (1 - w)} : undefined);
      }
      return;
    }
    // the stroke (b3shots.js): the blade's direction at contact, then its follow-through, in the batter's frame
    const st = B3SHOT.S[sh.stroke], base = S.figs.bat.g.position.clone().setY(0);
    const L2W = v => new T.Vector3(v[1] * h, v[2], -v[0]), LP = v => base.clone().add(L2W(v));
    let dir0;
    if (st) {
      dir0 = L2W(st.hit).normalize();
      if (st.hit[2] < -0.85 && sh.intent !== 'block') dir0.add(new T.Vector3(u[0] * 0.15, 0, u[2] * 0.15));   // a straight bat leans to the aim
    } else dir0 = sh.intent === 'block' ? new T.Vector3(0, -1, -0.25) : new T.Vector3(u[0] * 0.25, -1, u[2] * 0.25);
    // Shaft inclination and face opening are independent. Give the
    // ramp enough loft to glance over slip and present a flatter blade
    // across the line on the reverse sweep.
    if (sh.stroke==='ramp') dir0.set(.50*h,.35,-.72).normalize();
    if (sh.stroke==='reverse') dir0.set(-.28*h,-.18,-.945).normalize();
    const hit = strike(sh, dir0);
    if (st && !sh.padFix) sh.padFix = padFix(sh, hit.at, hit.dir);
    const at = hit.at, down = hit.dir, tc = S.tcEff;
    const clip = captureFor(sh);
    if (trainedStroke(sh) && t<tc && !(clip && finishes[sh.stroke])) {
      committedSwing(sh,t,hit,clip);
      return;
    }
    if (clip) {
      // Compact deflections settle sooner than a full wrap. Start the
      // return while the finish is decelerating, before the clip clamps.
      const start=sh.stroke==='helicopter' ? .78 : sh.stroke==='reverse' ? .91 :
        (finishes[sh.stroke]?.[2] ?? .46)-.045;
      if(after) S.relax=pickupEase((S.postT-start)/(.76+.42*Math.min(start,.5)));
      if (finishes[sh.stroke]) transferStroke(clip, t, hit);
      else capturedStroke(clip, t, hit);
      return;
    }
    // the swing arrives when the ball does (a late swipe is a hurried one; meet() has judged it). The stroke's
    // downswing takes ds s (0.3 for a pull or a drive); live, he picks the stroke only at the swipe, 0.08 s before
    // contact, so the bat comes down from his backlift in that time, through the stroke's mid-swing. A replay knows
    // the stroke from the start and plays it whole: up to the stroke's own top of the backlift, then its downswing
    const ds = (st && st.ds) || 0.28, full = !!S.rp;
    const top = st && st.top ? {p: LP(st.top[0]), d: L2W(st.top[1]).normalize()} : liftAt(1);
    const tDown = full ? tc - ds : Math.max(sh.t, tc - ds);
    const sm01 = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    if (t < tDown) {
      const g = full ? liftAt(liftT(t)) : preAt(Math.min(t, sh.t)), t0 = full ? tDown - 0.25 : sh.t;
      const w = sm01((t - t0) / Math.max(0.04, tDown - t0));
      setBat(g.p.lerp(top.p, w), g.d.lerp(top.d, w).normalize());
      return;
    }
    if (t < tc) {
      // from where the bat was, through the stroke's mid-swing (via: the blade's direction there and how far the
      // hands' path bows), to the ball: a curve through the three, the bat speeding up into the ball
      const A = full || tDown > sh.t ? top : preAt(sh.t);
      // how it speeds up: over a whole downswing (a replay, 0.28 s) from rest, u^1.7, fastest at the ball; live, in
      // the 0.08-0.1 s left after the swipe, that put twice the average speed into the last frame (a lofted drive's
      // toe 40 then 71 m/s), a snap at the end: there it is already moving at half its average and ends at 1.45 times
      const win = tc - tDown, u = clamp((t - tDown) / Math.max(0.012, win), 0, 1);
      const sFull = Math.pow(u, sh.intent === 'block' ? 1.2 : 1.7), sLive = u * (sh.intent === 'block' ? 0.8 + 0.2 * u : 0.55 + 0.45 * u);
      const s = lerp(sLive, sFull, clamp((win - 0.12) / 0.12, 0, 1));
      const via = st && st.via, vd = via ? L2W(via[1]).normalize() : A.d.clone().add(down).normalize();
      const C = A.p.clone().add(at).multiplyScalar(0.5).add(via ? L2W(via[0]).multiplyScalar(2) : new T.Vector3());
      const Cd = vd.multiplyScalar(2).sub(A.d.clone().add(down).multiplyScalar(0.5));
      const q = (a, c, b) => a.clone().multiplyScalar((1 - s) * (1 - s)).addScaledVector(c, 2 * s * (1 - s)).addScaledVector(b, s * s);
      // the blade's direction on the sphere (the same curve, its control point Cd, with slerps): a straight blend of
      // directions that point nearly opposite ways (up behind him, down at the ball), made unit length after, put most
      // of the turn into the last frames (an on drive 14, 14, 18, 39, 68 degrees a frame), which flung the toe
      const sl = (a, b, k) => {
        const w = Math.acos(clamp(a.dot(b), -1, 1)), sw = Math.sin(w);
        if (sw < 1e-3) { const v = a.clone().lerp(b, k); return v.lengthSq() > 1e-8 ? v.normalize() : (k < 0.5 ? a : b).clone(); }
        return a.clone().multiplyScalar(Math.sin((1 - k) * w) / sw).addScaledVector(b, Math.sin(k * w) / sw);
      };
      const cn = Cd.clone().normalize(), a0 = A.d.clone().normalize(), b0 = down.clone().normalize();
      setBat(q(A.p, C, at), sl(sl(a0, cn, s), sl(cn, b0, s), s).normalize());
      return;
    }
    const kk = t - tc;
    // Let a thin contact check the hands sooner. A swing through air
    // still carries through, then folds back as he finds his balance.
    const edge=sh.contact==='edge', miss=sh.contact==='miss';
    const timing=clamp((tc-d.tc)/.04,-1,1);
    const settle=edge?.31:miss?.43:.52-.08*Math.abs(timing);
    if(after) S.relax=pickupEase((kk-settle)/.91);
    if (!st || st.fin === 'hold') {                            // defence and the dabs: the bat stays on the ball, a little forward
      const push = edge ? .018 : sh.intent === 'block' ? 0.04 : 0.08;
      const p=at.clone().add(new T.Vector3(u[0] * push, 0, u[2] * push).multiplyScalar(1 - (1 - clamp(kk / 0.2, 0, 1)) ** 2));
      const feet=batFeet();
      const back=sh.stroke==='backDef';
      const guard=feet.frontFoot.clone().lerp(feet.backFoot,back?.46:.28)
        .add(new T.Vector3(.37*h,back?.86:.78,back?-.18:-.31));
      const fold=pickupEase((kk-.025)/(back?.49:.37));
      p.lerp(guard,fold);
      if(!back && at.y>guard.y){
        // Drop the gloves below the grille before drawing them back
        // under the chin on a rising ball. Keep the toe off the turf.
        const lower=pickupEase(kk/.24);
        p.y=lerp(at.y,guard.y,lower);
        p.x+=h*.09*(lower-fold);
      }
      setBat(p,captureTurn(down,new T.Vector3(.13*h,-1,-.23).normalize(),fold));
      return;
    }
    // through the keys of the follow-through, eased in and out between each
    const keys = [[0, at, down], ...st.fin.map(([t, hp, dv]) => [t, LP(hp), L2W(dv).normalize()])];
    let i = 0;
    while (i < keys.length - 2 && kk > keys[i + 1][0]) i++;
    const [t0, p0, d0] = keys[i], [t1, p1, d1] = keys[i + 1];
    const e = clamp((kk - t0) / (t1 - t0), 0, 1), sm = i === 0 ? 1 - (1 - e) * (1 - e) : e * e * (3 - 2 * e);
    const p=p0.clone().lerp(p1, sm), dir=captureTurn(d0,d1,sm);
    if ((sh.stroke==='flick' || sh.stroke==='glance') && kk>0) {
      // The keys are written for where he stands at the crease. After a stride across to the line the same place is
      // behind his hips, and he bent backwards over his own hands: they finish in front of where he is, his chest
      // opened to the bowler, however far he went across.
      const feet=batFeet(), mid=feet.frontFoot.clone().lerp(feet.backFoot,.5), w=pickupEase(kk/.08);     // (arms out to the bowler: hands near his chest had the handle along his forearms)
      const along=mid.z-p.z, off=h*(p.x-mid.x), side=Math.max(off,-.04-.5*Math.max(0,kk-.2));
      const wide=Math.max(side,-.16);
      const out=Math.max(along,Math.sqrt(Math.max(0,.29-wide*wide)));
      p.x+=h*(wide-off)*w; p.z-=(out-along)*w;
    }
    if (handRelease[sh.stroke] && kk>0) {
      const feet=batFeet(), front=feet.frontFoot, back=feet.backFoot;
      const across=sh.stroke==='pull'||sh.stroke==='hook'||sh.stroke==='slog'||sh.stroke==='slogSweep';
      const high=sh.intent==='loft' || sh.stroke==='pull';
      const w=pickupEase((kk-.055)/.23);
      // Outside the capture window the final key is relative to the
      // crease. Recover in front of the actual stride to avoid turning
      // the torso through the back of the stance.
      const target=front.clone().lerp(back,.18)
        .add(new T.Vector3((across?.18:.34)*h,0,-.50));
      target.y=sh.stroke==='slogSweep'?.87:high?1.33:1.15;
      p.lerp(target,w);
      const heli=sh.stroke==='helicopter' && sh.contact==='middle';
      if (heli) helicopterFinish(p,dir,kk,h);
      else if(high && sh.stroke!=='upper') dir.copy(captureTurn(dir,new T.Vector3((across?-.78:-.34)*h,.72,-.44).normalize(),w));
      S.relax=pickupEase((kk-(heli?.78:edge||miss?settle:.46))/.94);
      if(edge || miss || Math.abs(timing)>.3){
        const check=pickupEase(kk/.23)*(edge?.28:miss?.09:.14*Math.abs(timing));
        p.y-=check;
        dir.copy(captureTurn(dir,new T.Vector3(.16*h,.1,-1).normalize(),check));
      }
      setBat(p,dir,{amount:0,advance:0,pad:0,release:0,low:across||heli,transfer:true,finish:true});
    } else {
      // Retarget the end of the swing to the actual stride. Keep
      // the hands in front as the trailing knee comes off the ground.
      const feet=batFeet(), w=pickupEase(kk/.19);
      const off=sh.stroke==='reverse'||sh.stroke==='glide'||sh.stroke==='ramp';
      const side=off?.42:st.kneel?.06:.19;
      const target=feet.frontFoot.clone().lerp(feet.backFoot,.31);
      target.x+=h*(side+.055*timing);
      target.z-=off?.29:.43;
      target.y=p.y-(edge?.09:0);
      if(miss && sh.stroke==='flick'){
        // A missed flick carries past the pad but has no rebound.
        // Finish below the chin and in front of the lead shoulder.
        target.x+=.10*h;
        target.z-=.09;
        target.y=Math.min(target.y,1.01);
        dir.copy(captureTurn(dir,new T.Vector3(-.62*h,.26,-.74).normalize(),pickupEase((kk-.08)/.27)));
      }
      if(st.kneel) p.copy(at).lerp(target,1-Math.pow(1-clamp(kk/.23,0,1),2));
      else p.lerp(target,w);
      const forward=new T.Vector3((off?.6:-.38)*h,dir.y,-.9).normalize();
      dir.copy(captureTurn(dir,forward,w*(edge?.68:miss?.48:.39)));
      setBat(p,dir);
    }
  }

  /* the batter's feet moved for this ball so that at contact his legs are clear of the bat: a ball on his pads has the
     blade coming down where his front pad is, and turning the bat out of it (setBat) can only go so far. A batter
     plays round it: his front foot goes a little further across, or out of the way of a sweep. Posed at contact
     (the bat where strike() puts it), each leg the blade is in is moved away from it, sideways, and posed again,
     up to 25 cm (a thigh in the way up by his hip moves both feet, so his hips go too). Only when he hits it: a miss keeps its stride, as the lbw reads the pads. */
  function padFix(sh, at, dn) {
    const fix = {front: new T.Vector3(), back: new T.Vector3()};
    if (!(sh.contact === 'middle' || sh.contact === 'edge') || sh.intent === 'leave') return fix;
    const f = S.figs.bat, fk = S.d.hand > 0 ? 'L' : 'R', look = S.contact ? new T.Vector3(...S.contact.p) : S.ballM.position;
    const ab = new T.Vector3(), q = new T.Vector3(), push = new T.Vector3();
    const hit = sh.hit;
    const initialRoll=hit.roll;
    const rampFace=hit.rampFace;
    let best = null, bestPen = Infinity;
    // Search once per shot. Vary the stance and swing plane around the
    // actual impact, scoring both the clearance and the reach of the hands.
    const tryPose = (feet, dir, room) => {
      // Reproject the original face into the candidate blade plane.
      // A fixed twist would turn a steep ramp back towards leg.
      const roll=rampFace && dir!==dn ? faceRoll(rampFace,dir) : initialRoll;
      const pos = anchoredGrip(look, hit.local, dir, roll);
      const top = pos.clone().addScaledVector(dir, -0.03), bot = pos.clone().addScaledVector(dir, 0.09);
      B3BODY.batter(f, {top, bot, dir, front: fk, look, room, ...feet});
      const reach = Math.max(f['h' + fk].getWorldPosition(q).distanceTo(top),
        f[fk === 'L' ? 'hR' : 'hL'].getWorldPosition(q).distanceTo(bot));
      const score = bladeClear(pos, dir, f, CLEAR_CAPS, 0.4, true).pen + 1.5 * reach + 0.025 * dir.angleTo(dn)
        + room * 0.002 + 0.035 * (fix.front.length() + fix.back.length());
      if (score < bestPen) {
        bestPen = score; best = {front: fix.front.clone(), back: fix.back.clone()};
        hit.at = pos; hit.dir = dir; hit.room = room; hit.roll=roll;
      }
    };
    for (let it = 0; it < 7; it++) {
      const feet = batFeet(S.tcEff, fix);
      tryPose(feet, dn, 0);
      if (bestPen < 0.003 || it === 6) break;
      tryPose(feet, dn, 1);
      let moved = false;
      for (const k of ['L', 'R']) {
        const J = ['hip', 'knee', 'ankle'].map(n => f[n + k].getWorldPosition(new T.Vector3()));
        let worst = 0, dirn = null, up = 0;
        for (let s = 0.24; s <= 0.751; s += 0.0425) {
          const p = at.clone().addScaledVector(dn, s);
          for (let b = 0; b < 2; b++) {
            ab.subVectors(J[b + 1], J[b]);
            const kk = clamp(q.subVectors(p, J[b]).dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
            push.subVectors(p, q.copy(J[b]).addScaledVector(ab, kk)).setY(0);
            const pen = 0.085 + BLADE_HALF - push.length();
            if (pen > worst && push.lengthSq() > 1e-8) { worst = pen; dirn = push.clone().normalize(); up = b ? 0 : 1 - kk; }
          }
        }
        if (worst < 0.004) continue;
        // the shin: that foot moves; the thigh, up by the hip: his other foot goes too, so the hips move with it
        const mv = -(worst + 0.012), me = k === fk ? 'front' : 'back', other = me === 'front' ? 'back' : 'front';
        fix[me].addScaledVector(dirn, mv);
        if (up > 0) fix[other].addScaledVector(dirn, mv * up);
        for (const v of [fix.front, fix.back]) if (v.length() > 0.25) v.setLength(0.25);
        moved = true;
      }
      if (!moved) break;
    }
    if (bestPen > 0.006) {
      fix.front.copy(best.front); fix.back.copy(best.back);
      const feet = batFeet(S.tcEff, fix);
      for (const step of [0.24, 0.12]) {
        const base = hit.dir, axis = Math.abs(base.x) < 0.8 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 0, 1);
        const a = axis.cross(base).normalize(), b = base.clone().cross(a);
        for (const v of [a, b]) for (const sign of [-1, 1]) {
          const dir = base.clone().addScaledVector(v, step * sign).normalize();
          tryPose(feet, dir, 0);
          if (bestPen > 0.01) tryPose(feet, dir, 1);
        }
      }
    }
    // A wide sweep can still be outside arm's reach. Shift the whole
    // stance together, without splaying the legs or stretching the bones.
    if (bestPen > 0.022) {
      const dir = hit.dir;
      for (const [x, z] of [[1,0],[-1,0],[0,1],[0,-1],[0.8,0.6],[-0.8,0.6],[0.8,-0.6],[-0.8,-0.6]]) {
        fix.front.set(x * 0.23, 0, z * 0.23); fix.back.copy(fix.front);
        const feet = batFeet(S.tcEff, fix);
        tryPose(feet, dir, 0);
        tryPose(feet, dn, 0);
        if (bestPen < 0.017) break;
      }
      if (bestPen > 0.04) {
        // Low horizontal shots sometimes need both changes at once.
        for (const z of [-0.23, 0.23]) {
          fix.front.set(0, 0, z); fix.back.copy(fix.front);
          const feet = batFeet(S.tcEff, fix);
          for (const tilt of [-0.45, 0.45]) {
            const d = dir.clone().add(new T.Vector3(0, -0.42, tilt)).normalize();
            tryPose(feet, d, 0);
            tryPose(feet, d, 1);
          }
        }
      }
    }
    return best;
  }
  function anchoredGrip(ball, local, dir, roll) {
    return ball.clone().sub(local.clone().applyQuaternion(bladeRotation(dir,roll)));
  }
  /* the hands and the blade's direction at contact, so that the ball meets the blade where meet() says: the
     sweet spot is 0.59 m down the blade from the hands, the ball u across and v along from it (a miss passes
     beside or over); a high ball is met with a flatter bat, the hands no higher than 1.45 m */
  function strike(sh, dir0) {
    if (sh.hit) return sh.hit;
    const h = S.d.hand, m = sh.meet || {u: 0, v: 0}, ball = new T.Vector3(...S.contact.p);
    let dir = dir0.clone().normalize();
    let roll = h*(sh.stroke==='ramp' ? 1.72 : sh.stroke==='reverse' ? 1.07 : 0);
    const rampFace=sh.stroke==='ramp' ? new T.Vector3(0,0,-1)
      .applyQuaternion(bladeRotation(dir,roll)) : null;
    // a miss is shown plainly missed: from behind the batter a bat 9 cm off the ball looks like a hit, so it passes
    // at least 17 cm beside it (or, kept low, a hand's width over it), and at most 30: a shot hopelessly out had him
    // throw himself most of a metre past the ball in three frames
    const miss = m.cls === 'miss';
    let su = miss && m.v >= TOE ? Math.sign(m.u || 1) * clamp(Math.abs(m.u), 170, 300) : m.u;
    const sv = miss && m.v < TOE ? clamp(m.v, -450, -330) : m.v;
    const atFor = u => ball.clone().add(new T.Vector3(-u / 1000 * h, 0, 0.05)).addScaledVector(dir, sv / 1000).addScaledVector(dir, -0.59);
    // missed beside a ball into his body, the bat passes on the side clear of him (on the other side it would be
    // in his hips): either way it is a miss, by as much
    if (miss && m.v >= TOE) {
      const pen = u => bladeClear(atFor(u), dir).pen, p0 = pen(su), p1 = pen(-su);
      if (p1 < p0 - 0.02) su = -su;
      // and on the side nearer him: past the far side of a ball he hurried at, he went after it with all of himself
      else if (p1 < p0 + 0.01) {
        const far = u => Math.abs((atFor(u).x - S.figs.bat.g.position.x) * h - 0.4);
        if (far(-su) < far(su) - 0.15) su = -su;
      }
    }
    const spot = ball.clone().add(new T.Vector3(-su / 1000 * h, 0, 0.05)).addScaledVector(dir, sv / 1000);
    let at = spot.clone().addScaledVector(dir, -0.59);
    if (at.y > 1.45) {
      const dy = spot.y - 1.45, flat = Math.sqrt(Math.max(0, 0.59 * 0.59 - dy * dy));
      if (rampFace) {
        dir.setY(0).setLength(Math.max(.01,flat)).setY(dy).normalize();
        roll=faceRoll(rampFace,dir);
      } else dir = new T.Vector3(h * flat * 0.95, dy, -flat * 0.3).normalize();
      at = spot.clone().addScaledVector(dir, -0.59);
    }
    let local;
    if (sh.contact === 'middle' || sh.contact === 'edge') {
      // The willow face lies 18–20 mm forward of the handle. Work in
      // blade coordinates, including the actual physical ball radius.
      const edge = sh.contact === 'edge' && m.edge !== 'top';
      const x = edge ? Math.sign(su || 1) * 0.057 : clamp(su / 1000, -0.04, 0.04);
      local = new T.Vector3(x * h, clamp(sv / 1000 - 0.59, -0.733, -0.253), -BP.RADIUS - 0.018);
      at = anchoredGrip(ball, local, dir, roll);
    }
    if (miss && captures() && sh.intent !== 'leave') {
      // hurried, his bat gets as far as the time left lets it (he has as little as 0.05 s), if that still misses
      // the ball by 17 cm: he need not throw himself at a ball he does not reach
      const start = Math.max(sh.t, S.tcEff - 0.24), a = readBall(start).p, way = at.clone().sub(a), L = way.length();
      const far = 0.25 + 4 * Math.max(0, S.tcEff - start), q = new T.Vector3();
      const k0 = far / Math.max(L, 1e-6);
      for (let i = 0; k0 < 1 && i < 24; i++) {                // that far, or a little less or more: short of the ball or past it
        const k = k0 + (i % 2 ? -1 : 1) * 0.05 * Math.ceil(i / 2);
        if (k >= 1 || k < 0.35 * k0) continue;
        const p = a.clone().addScaledVector(way, k), s = clamp(q.copy(ball).sub(p).dot(dir), 0.2, 0.76);
        if (q.addScaledVector(dir, -s).length() >= 0.17) { at = p; break; }
      }
    }
    sh.hit = {at, dir, local, roll, rampFace, room: 0};
    return sh.hit;
  }

  // Evaluate at elapsed simulation time, including any fraction of the
  // frame after contact. Replay and live shots share the same trajectories.
  function flyBails() {
    for(const set of [S.near,S.far]){
      if(set.litT===null)continue;
      const t=Math.max(0,S.postT-set.hitTime);
      const kick=Math.sin(35*t)*Math.exp(-7*t);
      set.posts.forEach((post,i)=>{
        const weight=i===set.struck?1:.17;
        post.rotation.x=set.dir*set.power*weight*(.12*kick+.018*(1-Math.exp(-20*t)));
        post.rotation.z=(1-set.struck)*weight*.045*kick;
      });
      for(const b of set.bails){
        const {home,v}=b.userData;
        const air=(v.y+Math.sqrt(v.y*v.y+19.62*(BAIL_Y-.011)))/9.81;
        const rise=(9.81*air-v.y)*.29;
        const hop=2*rise/9.81, u=clamp(t-air,0,hop);
        const slide=clamp(t-air-hop,0,.36);
        const travel=Math.min(t,air)+.57*u+.32*slide*(1-slide/.72);
        const spin=v.spin*travel;
        const rest=Math.round(v.spin*(air+.57*hop)/Math.PI)*Math.PI;
        const settle=1-T.MathUtils.smoothstep(t,air-.07,air+hop);
        b.rotation.set(0,spin*.72,Math.PI/2+rest+(spin-rest)*settle,'YXZ');
        const height=t<air?BAIL_Y+v.y*t-4.905*t*t:.011+rise*u-4.905*u*u;
        const clearance=.011+.037*Math.abs(Math.cos(b.rotation.z));
        b.position.set(home.x+v.x*travel,Math.max(clearance,height),home.z+v.z*travel);
      }
    }
  }
  const knock = (set,power=1) => Object.assign(()=>knockNow(set,power),{knock:true});
  const knockNow = (set,power) => {
    set.intact(false);
    set.hitTime=S.post.events.find(ev=>ev.fn.knock)?.t ?? S.postT;
    const x=S.post.path?.length?BP.at(S.post.path,set.hitTime).p[0]:S.ballM.position.x;
    set.struck=clamp(Math.round(x/.095)+1,0,2);
    set.dir=set===S.near?1:-1;set.power=power;
    for(const [i,b] of set.bails.entries()){
      const side=i?1:-1, direct=set.struck===1?i===0:set.struck===2*i;
      b.userData.v={x:power*(side*(direct ? .97:.79)+clamp(x,-.1,.1)*2),
        y:power*(direct?2.95:2.16),z:set.dir*power*(direct?2.37:1.54),
        spin:side*(direct?16:10)*power};
    }
    set.litT = 0;
    if (S.st === 'replay') { SND.stumps(); return; }
    SND.stumps(); crowdUp(1, 2.4);
    if (set === S.near) S.shake = {t: 0, dur: 0.18, amp: 0.025};
  };

  /* how fast the camera turns to the ball: slowly while the ball is near the middle of the picture, faster as it
     nears the edge (players of other cricket games complain of a camera that snaps to the ball after the hit; one
     that lags lets a fast ball out of the frame) */
  function lookRate(b) {
    const cur = S.look.clone().sub(S.camPos).normalize(), want = b.clone().sub(S.camPos).normalize();
    const off = Math.acos(clamp(cur.dot(want), -1, 1)) / (S.camera.fov * Math.PI / 360);   // 1 at the top edge
    return 1.6 + 7 * clamp(off - 0.25, 0, 1);
  }
  function followCam(dt) {
    // The hold is already part of the ball clock. Cut back to the far
    // crease for the umpire's signal and the non-striker's response.
    if (S.st==='hold' && !S.show && S.shotsOn && !S.reduced && !S.waitNote && !S.q.nets &&
        (S.post?.board==='SIX'||S.post?.board==='FOUR') && !S.figs.ns.moving) {
      const a=S.figs.ns.g.position, b=S.figs.ump.g.position;
      const side=Math.sign(a.x-b.x)||1, narrow=S.camera.aspect<.94;
      // Widen the lens on phones instead of backing into the bowler.
      const distance=4.9-.22*keeperEase(S.holdT);
      S.camera.fov=narrow?clamp(36/S.camera.aspect,43,68):36;
      S.camera.updateProjectionMatrix();
      S.camera.position.set(a.x-side*distance*.38,1.38,a.z+distance*.93);
      S.camera.lookAt(lerp(a.x,b.x,.37),1.17,lerp(a.z,b.z,.35));
      return;
    }
    const b = S.ballM.position, far = Math.hypot(b.x, b.z + 1);
    const k = 1 - Math.exp(-dt * (S.reduced ? .9 : 2.2)), kl = 1 - Math.exp(-dt * (S.reduced ? 2 : lookRate(b)));
    if (S.mode === 'bowl' && !S.tv) {
      // from behind the bowler: up and back as the ball goes, turning to it (the TV's way, nearer)
      if (!(S.post && S.post.still) && far > 4) {
        S.camPos.lerp(new T.Vector3(BOWL_POS[0] * bowlSide() + b.x * 0.2, BOWL_POS[1] + far * 0.14, BOWL_POS[2]), k);
        S.look.lerp(new T.Vector3(b.x, b.y * 0.8, b.z), kl);
        const want = clamp(runFov() + far * 0.3, runFov(), 40);
        S.camera.fov += (want - S.camera.fov) * k; S.camera.updateProjectionMatrix();
      }
    } else if (S.tv) {
      if (!(S.post && S.post.still) && far > 4) {
        S.camPos.lerp(new T.Vector3(TV_POS[0] * S.d.hand + b.x * 0.15, TV_POS[1] + far * 0.12, TV_POS[2]), k);
        S.look.lerp(new T.Vector3(b.x, b.y * 0.8, b.z), kl);
        const want = clamp(camFov() + far * 0.3, camFov(), 40);
        S.camera.fov += (want - S.camera.fov) * k; S.camera.updateProjectionMatrix();
      }
    } else if (S.post && S.post.still) {}                         // through to the keeper (left, beaten, a wide): the camera stays
    else {
      const at = new T.Vector3(b.x, b.y * 0.8, b.z);
      if (far > 6) {
        S.camPos.lerp(new T.Vector3(b.x * 0.25, 4 + far * 0.32, 7 + far * 0.12), k);
        S.look.lerp(at, kl);
      } else {                                                    // near the bat: down the pitch, turning to the ball as it gets away
        const w = clamp((far - 1.5) / 4.5, 0, 1);
        S.look.lerp(new T.Vector3(b.x * 0.5, 0.8, Math.min(-6, b.z - 6)).lerp(at, w), 1 - Math.exp(-dt * lerp(2.2, lookRate(b), w)));
      }
    }
    S.camera.position.copy(S.camPos);
    const sk = !S.reduced && S.shake;                                   // a short nudge: a six, the stumps flying
    if (sk) {
      sk.t += dt;
      const f = Math.max(0, 1 - sk.t / sk.dur) * sk.amp;
      S.camera.position.x += f * Math.sin(sk.t * 71); S.camera.position.y += f * Math.sin(sk.t * 53 + 1.3);
      if (sk.t >= sk.dur) S.shake = null;
    }
    S.camera.lookAt(S.look);
    if (S.st === 'post' && !(S.post && S.post.still) && S.ballM.visible) keepInFrame(b);
  }
  /* the ball stays in the picture: past 80% of the way to an edge, the camera is pulled round towards it just enough
     (a square cut crosses 30 degrees of the view in the first 0.15 s, quicker than any easing turns) */
  function keepInFrame(b) {
    const C = S.camera, lim = 0.8, inside = () => { C.updateMatrixWorld(); const p = b.clone().project(C); return p.z < 1 && Math.abs(p.x) <= lim && Math.abs(p.y) <= lim; };
    if (inside() || C.getWorldDirection(new T.Vector3()).dot(b.clone().sub(C.position)) < 1) return;   // not one behind the camera
    const from = S.look.clone(), to = b.clone();
    let lo = 0, hi = 1;
    for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; C.lookAt(from.clone().lerp(to, m)); if (inside()) hi = m; else lo = m; }
    S.look.copy(from.lerp(to, hi));
    C.lookAt(S.look);
  }

  function flash(text, color) {
    const f = S.wrap.querySelector('.b3-flash');
    delete f.dataset.result;
    f.textContent = text; f.style.color = color || '#fff'; f.classList.toggle('on', !!text);
  }
  function feedback() {
    const sh = S.shot, fb = S.wrap.querySelector('.b3-fb');
    if (!sh) { fb.innerHTML = ''; return; }
    const bits = [`<span>${S.d.ft ? 'Full toss' : LEN_WORD[S.d.len]}</span>`];
    if (S.d.slower && S.mode !== 'bowl') bits.push('<span>Slower ball</span>');      // (bowling: his ball is named first)
    const sw = S.d.sw;
    if (sw && Math.abs(sw.cs) >= 0.1)
      bits.push(`<span>${sw.reverse > 0.5 ? 'Reverse swing' : 'Swung'} ${sw.cs * S.d.hand > 0 ? 'away' : 'in'}</span>`);
    const tu = S.d.turned || 0, way = tu > 0 ? 'away' : 'in';
    if (S.d.ball) bits.push(`<span>${S.d.ball}${Math.abs(tu) >= 1 ? `, turned ${way} ${Math.abs(tu).toFixed(0)}°` : ''}</span>`);
    else if (Math.abs(tu) >= 0.6) bits.push(`<span>Seamed ${way}</span>`);
    const bo = S.d.pb.e / S.d.ground.e;                  // this ball against the pitch's usual bounce
    if (bo < 0.93) bits.push('<span>Kept low</span>'); else if (bo > 1.07) bits.push('<span>Climbed</span>');
    if (S.mode === 'bowl' && S.bowled) {
      const B = S.bowled, rel = S.relTap;
      bits.unshift(`<span>${BALLS[B.kind] || B.kind}, ${Math.round(B3FLOW.speedKmh(S.d))} km/h</span>`);
      if (levelOf() !== 'easy') bits.push(`<span class="${rel !== null && Math.abs(rel) <= 1 ? 'ok' : rel === null ? '' : 'bad'}">${relWord(rel)}</span>`);
      const off = Math.hypot((S.bowledRec ? S.bowledRec.y : B.y) - B.aim.y, 0);
      bits.push(`<span class="muted">${off < 0.3 ? 'On the spot' : `${off.toFixed(1)} m ${B.y > B.aim.y ? 'shorter' : 'fuller'} than aimed`}</span>`);
      if (sh.intent === 'leave') bits.push('<span>Left alone</span>');
      else if (B3SHOT.S[sh.stroke]) bits.push(`<span class="b3-stroke">${B3SHOT.S[sh.stroke].name}</span>`);
      // two players: the length the other person expected (step 11), so the bowler learns to read him too
      const gs = S.res && S.res.shot && S.res.shot.guess;
      if (gs) {
        const y = S.bowledRec ? S.bowledRec.y : B.y, w = y < 0.25 ? 'yorker' : HK.word(y, S.d.spin, S.d.speed);
        bits.push(`<span class="${w === gs ? 'bad' : 'ok'}">He expected ${gs === 'good' ? 'a good length' : gs === 'short' ? 'it short' : gs === 'full' ? 'it full' : 'the yorker'}${w === gs ? ': read it' : ': fooled'}</span>`);
      }
      fb.innerHTML = bits.join('');
      return;
    }
    if (sh.intent === 'leave') bits.push(`<span>${S.d.hits ? 'Left it: it was hitting the stumps' : 'Left alone'}</span>`);
    else {
      if (B3SHOT.S[sh.stroke]) bits.push(`<span class="b3-stroke">${B3SHOT.S[sh.stroke].name}</span>`);
      // the timing in words, and a meter: the window (green) and where the swipe came (step 6)
      const a = Math.abs(sh.err), ms = Math.round(a), side = sh.err < 0 ? 'early' : 'late';
      const x = clamp(50 + 25 * sh.err / sh.W, 3, 97), win = 25;
      const meter = `<i class="b3-tm"><i class="b3-tm-win" style="left:${50 - win}%;width:${2 * win}%"></i><i class="b3-tm-mid"></i><i class="b3-tm-dot" style="left:${x}%"></i></i>`;
      bits.push(a <= sh.W / 3 ? `<span class="ok">Perfect${ms >= 10 ? `, ${ms} ms ${side}` : ''}${meter}</span>`
        : a <= sh.W ? `<span class="ok">Good, ${ms} ms ${side}${meter}</span>`
          : `<span class="bad">${side === 'early' ? 'Early' : 'Late'} by ${ms} ms${meter}</span>`);
      if (sh.dirOk !== null) bits.push(sh.dirOk ? '<span class="ok">With the line</span>' : '<span class="bad">Against the line</span>');
      // where it met the bat (design C)
      const m = sh.meet;
      if (m) {
        const EDGE = {outside: 'outside edge', inside: 'inside edge', leading: 'leading edge', top: 'off the gloves'};
        bits.push(m.cls === 'miss' ? `<span class="bad">${m.v < TOE ? 'Kept low, under the bat' : `Beaten, by ${Math.max(1, Math.round((Math.abs(m.u) - MISS) / 10))} cm`}</span>`
          : m.cls === 'edge' ? `<span class="bad">${m.edge === 'top' ? 'Off the gloves' : `${m.thick ? 'Thick' : 'Thin'} ${EDGE[m.edge]}`}</span>`
            : Math.abs(m.v) > 110 ? `<span>${m.v < 0 ? 'Off the toe' : 'High on the bat'}</span>` : '<span class="ok">Middled</span>');
        if (Math.abs(m.uM) >= 20 && m.cls !== 'middle') bits.push(`<span>It moved late, ${Math.round(Math.abs(m.moved) * 100)} cm</span>`);
      }
    }
    bits.push(`<span class="muted">shot ${sh.q > 0 ? '+' : ''}${sh.q.toFixed(2)}</span>`);
    fb.innerHTML = bits.join('');
  }

  /* ------------------------------------------------------------------ the nets */
  /* Practice that does not count (docs/engine_overnight.md, step 7; Cricket Red's net drills, Big Ant's practice):
     the same view, the same balls and the same judging, against a bowler of the kind picked (pace, left-arm swing,
     off-spin, leg-spin). The engine is not asked: the outcome is made here from where the ball met the bat and how
     good the shot was (a rough guide to what the engine gives, enough for the fielders to show it), and a chart keeps
     every ball's timing, early to late, coloured by what the bat did, with the average and the runs. Leaving goes
     back to the match ball as it was; the match moving on (its own Next ball) leaves the nets too. */
  let NETS = null;
  const NETS_KINDS = {pace: {word: 'Pace', kind: 'fast'}, swing: {word: 'Swing', kind: 'fast medium', arm: 'left'},
    off: {word: 'Off-spin', kind: 'off spin'}, leg: {word: 'Leg-spin', kind: 'leg spin'}};
  const NETS_KEY = 'bat3d.nets';
  function netsKind() { try { const v = localStorage.getItem(NETS_KEY); return NETS_KINDS[v] ? v : 'pace'; } catch (e) { return 'pace'; } }
  function netsStart() {
    if (!S || !S.q || NETS || busy()) return;
    if (S.st === 'track') trkStop();
    NETS = {back: {q: S.q, next: NEXT}, box: S.wrap.parentNode, n: 0, log: [], runs: 0, outs: 0};
    S.wrap.querySelector('.b3-panel').hidden = true;
    S.wrap.querySelector('.b3-nets').hidden = false;
    S.wrap.classList.add('b3-netsing');
    netsSetKind(netsKind());
  }
  function netsSetKind(k) {
    lsPut(NETS_KEY, k);
    radio('.b3-nets-k button', b => b.dataset.k === k);
    if (NETS && !busy()) netsReady();
  }
  /* the next practice ball: the match's question with another bowler and a ball of its own (the seed) */
  function netsQ() {
    const b = NETS.back.q, K = NETS_KINDS[netsKind()], n = ++NETS.n;
    const bowler = {...b.bowler, name: `Net ${K.word}`, kind: K.kind, arm: K.arm || 'right', p_wide: undefined};
    return {...b, id: `nets-${n}`, nets: true, bowler, over: 1 + Math.floor((n - 1) / 6), ball: 1 + (n - 1) % 6,
      match_key: `${b.match_key || ''}|nets`};
  }
  async function netsReady() {
    const session = NETS, q = netsQ();
    NEXT = null;
    await ready(session.box, q);
    if (session !== NETS || S?.q !== q) return;
    NEXT = netsBowl;
    S.wrap.querySelector('.b3-go').hidden = false;
    if (document.activeElement === document.body) S.wrap.querySelector('.b3-go').focus({preventScroll:true});
    if (S.onReview) S.onReview(null);
    netsDraw();
  }
  function netsBowl() {
    if (!NETS) return;
    bowl(NETS.box, S.q, shot => result(netsResult(shot), netsDone));
  }
  /* what the ball would have done. The runs grow with the shot (q): along the ground 4 from about +0.5, in the air 6
     from +0.55; a lofted shot off the middle that is poor is caught as often as not; an edge to the keeper off a poor
     shot against pace; a miss is bowled when it was hitting, lbw when the tracking says so */
  function netsResult(sh) {
    const d = S.d, r = rng(`nets|${d.seed}`), q = sh.q, spin = !!d.spin;
    if (sh.intent === 'leave') return d.hits ? {runs: 0, wicket: 'bowled'} : {runs: 0};
    if (sh.contact === 'miss' || sh.contact === 'pad_out') return S.track && S.track.out ? {runs: 0, wicket: 'lbw'} : d.hits ? {runs: 0, wicket: 'bowled'} : {runs: 0};
    if (sh.contact === 'edge') {
      if (!spin && q < -0.2 && sh.intent !== 'block' && r() < 0.45) return {runs: 0, wicket: 'caught_keeper'};
      return {runs: sh.intent === 'block' ? 0 : r() < 0.5 ? 1 : 0};
    }
    if (sh.intent === 'block') return {runs: 0};
    if (sh.intent === 'loft') {
      if (q > 0.55) return {runs: 6, distance: Math.round(68 + 30 * q + 6 * r())};
      if (q > 0.3) return {runs: 4};
      if (q > 0.1) return {runs: 2};
      return r() < 0.5 ? {runs: 0, wicket: 'caught_fielder'} : {runs: 1};
    }
    return {runs: q > 0.5 ? 4 : q > 0.32 ? 2 : q > 0.12 ? 1 : 0};
  }
  /* one ball of the tutorial (tutorial.js): a net ball with a lesson on its question, {pace, hold, onHold, replay}.
     settle(result, shot) may be kinder than the nets; done(shot, result) is called when the ball is over */
  function practice(box, q, done, settle = e => e) {
    return bowl(box, q, shot => { const e = settle(netsResult(shot), shot); result(e, () => done(S.shot, e)); });
  }
  /* a lesson's ball comes at `pace` of its real speed, or waits at the bat until it is played (hold): the clock that
     the swipe is timed by is moved on with it, so the shot is judged as it is seen */
  function lessonTime(L, dt, now) {
    const at = S.d.tc - LEAD;
    if (L.pace) { S.t0 += dt * 1000 * (1 - L.pace); S.simT = (now - S.t0) / 1000; }
    if (!L.hold || S.simT < at) return;
    S.t0 = now - at * 1000; S.simT = at;
    if (!S.lessonHeld) { S.lessonHeld = true; if (L.onHold) L.onHold(); }
  }
  function netsDone() {
    if (!NETS) return;
    const sh = S.shot, e = S.res || {};
    NETS.log.push({err: sh && sh.err, W: sh && sh.W, c: !sh || sh.intent === 'leave' ? 'leave' : sh.contact || 'miss', runs: e.runs || 0, out: !!e.wicket});
    NETS.runs += e.runs || 0; NETS.outs += e.wicket ? 1 : 0;
    if (NETS.leave) netsEnd(false); else netsReady();
  }
  /* the chart: the window in green, a dot for each ball (the last twelve; the newest ringed), early to the left */
  function netsDraw() {
    const ch = S.wrap.querySelector('.b3-nets-ch'), L = NETS.log;
    for (const o of ch.querySelectorAll('.b3-nets-dot')) o.remove();
    const shown = L.filter(x => x.err !== null && x.err !== undefined).slice(-12);
    shown.forEach((x, i) => {
      const o = document.createElement('i');
      o.className = `b3-nets-dot ${x.c}${i === shown.length - 1 ? ' new' : ''}`;
      o.style.left = `${clamp(50 + 25 * x.err / x.W, 2, 98)}%`;
      ch.appendChild(o);
    });
    const hit = L.filter(x => x.err !== null && x.err !== undefined), mid = L.filter(x => x.c === 'middle').length;
    const avg = hit.length ? hit.reduce((a, x) => a + x.err, 0) / hit.length : 0;
    S.wrap.querySelector('.b3-nets-s').textContent = !L.length ? 'Early on the left, late on the right: the green is the window'
      : `${L.length} ball${L.length > 1 ? 's' : ''} · ${mid} middled · ${NETS.runs} run${NETS.runs === 1 ? '' : 's'}, ${NETS.outs} out`
        + (hit.length >= 3 ? ` · on average ${Math.abs(avg) < 10 ? 'on time' : `${Math.round(Math.abs(avg))} ms ${avg < 0 ? 'early' : 'late'}`}` : '');
  }
  /* back to the match: its ball as it was (quiet: the match moved on and asked for another ball) */
  function netsEnd(quiet) {
    if (!NETS) return;
    if (!quiet && busy()) { NETS.leave = true; S.wrap.querySelector('.b3-nets-x').textContent = 'Leaving…'; return; }
    const back = NETS.back, box = NETS.box;
    NETS = null;
    S.wrap.querySelector('.b3-nets-x').textContent = 'Leave';
    S.wrap.querySelector('.b3-nets').hidden = true;
    S.wrap.classList.remove('b3-netsing');
    if (quiet) return;
    NEXT = back.next;
    ready(box, back.q);
  }

  /* ------------------------------------------------------------------ the replay (sixes, fours, wickets) */
  /* After a six, a four or a wicket the play is shown again, as TV does: from just before the release, side-on to the
     batter and in slow motion through the stroke, then at normal speed after the ball (from behind the bowler's arm
     for a hit into the deep, staying side-on for a bowled or a catch behind). Everything that moves is a function of
     the time (the ball's paths, the stroke, the people's moves after the hit), so the replay plays the same time
     again: the people are put back where they stood, the bails on, and the clock run from T0. A tap skips it. */
  function rpStart() {
    const d = S.d, P = S.post;
    S.flow.go('replay');
    talkExpert();
    for (const [f, p, r] of S.at0 || []) { f.g.position.copy(p); f.g.rotation.copy(r); f.ph = 0; f.moving = false; f.running = null; }
    resetWickets();
    zingOff(); dustOff();
    for (const ev of P.events) ev.rp = false;
    // A slow replay samples the end of the swing more densely. Take
    // its actual last grip and pose instead of the live frame's snapshot.
    for(const m of P.moves)
      if(m.f===S.figs.bat && m.prof===BP.BATTER && !m.returning) m.launch=null;
    S.trailPts = []; S.trailOn = 0; S.trailPrev = null; S.trail.visible = false;
    S.batRun = false; S.lastBall = null; S.ballM.visible = S.ballSh.visible = true; S.outLook = null;   // he watches the ball again in the replay
    const t0 = Math.max(-0.35, S.tcEff - 0.95);
    // the end: the result settled (over the rope, in the hands, the stumps broken), and a beat
    const running = P.moves.some(m => m.prof === BP.BATTER);
    const tEnd = S.tcEff + Math.min(P.end, (P.sayT ?? P.end) + 0.5, running ? Infinity : 6);
    S.rp = {T: t0, t0, tEnd, slow0: S.tcEff - 0.35, slow1: S.tcEff + 0.55, far: !!P.path && P.path.some(x => Math.hypot(x.p[0], x.p[2] + 1) > 25)};
    flash('');
    const label = S.wrap.querySelector('.b3-rp');
    label.hidden = false;
    label.querySelector('span').textContent = Math.round(B3FLOW.speedKmh(S.d)) + ' km/h';
    S.rp.caption = label.querySelector('small');
    S.rp.label=label;
    S.rpCam = {pos: new T.Vector3(), look: new T.Vector3()};
    S.wrap.classList.add('b3-rping');
    S.camera.fov = S.camera.aspect < 0.9 ? 50 : 38; S.camera.updateProjectionMatrix();
    rpStep(0);
    rpCamAt(true);
  }
  // the camera: side-on to the batter, on his off side (he faces it), a little in front of him, at chest height;
  // after the hit, for a ball into the deep, it rises and swings round behind it
  function rpCamAt(snap, dt = 0) {
    const h = S.d.hand, b = S.ballM.position, C = S.rpCam, rp = S.rp, P = S.post;
    // Lock to the contact plane through the swing. Allow extra room on narrow screens.
    const hit = S.contact?.p || [0, .9, -1];
    const distance = clamp(5.2 / S.camera.aspect, 4.8, 8);
    const side = new T.Vector3(distance * h, 1.42, hit[2] - 1.5);
    const sideLook = new T.Vector3(hit[0] * .5, clamp(hit[1], .87, 1.42), hit[2] - .18);
    let pos = side, look = sideLook;
    const appealShot = P.appealT !== undefined && (P.appealKind === 'behind' || P.label === 'LBW') &&
      rp.T - S.tcEff >= P.appealT + 0.16;
    // Establish the delivery line before cutting tight to the bat. A cut
    // avoids a fast camera sweep across the crease during slow motion.
    const delivery=!S.reduced && rp.T<rp.slow0;
    if(delivery){
      // A fixed high long lens keeps the run-up, feet and popping crease
      // in shot. Tracking the bowler's root here cropped the delivery arm.
      pos=new T.Vector3(1.62*h,5.2,-35);
      look=new T.Vector3(0,.93,-14);
    } else if (appealShot) {
      const bowler = S.figs.bowl.g.position;
      pos = bowler.clone().add(new T.Vector3(h * distance, 1.46, 1.5));
      look = bowler.clone().setY(1.12);
    } else if (rp.far && rp.T > rp.slow1 - 0.2) {
      const far = Math.hypot(b.x, b.z + 1);
      pos = new T.Vector3(b.x * 0.3 + 3 * h, 5 + far * 0.25, Math.max(-1, b.z * 0.25) + 9);
      look = new T.Vector3(b.x, Math.max(0.5, b.y * 0.85), b.z);
    }
    const angle=delivery?'Bowler’s end':appealShot?'Appeal':look===sideLook?'Side on':'Outfield';
    const cut=rp.angle!==angle;
    if(rp.angle!==angle){
      rp.angle=angle;
      rp.label.querySelector('em').textContent=angle;
      S.camera.fov=delivery ? (S.camera.aspect<.9?37:23) : (S.camera.aspect<.9?50:38);
      S.camera.updateProjectionMatrix();
    }
    rp.label.style.setProperty('--progress',100*clamp((rp.T-rp.t0)/(rp.tEnd-rp.t0),0,1)+'%');
    if (snap || cut) { C.pos.copy(pos); C.look.copy(look); }
    else { const k = 1 - Math.exp(-dt * 3); C.pos.lerp(pos, k); C.look.lerp(look, 1 - Math.exp(-dt * 6)); }
    S.camera.position.copy(C.pos); S.camera.lookAt(C.look);
  }
  function rpStep(dt) {
    const rp = S.rp, d = S.d, P = S.post;
    const slow = rp.T > rp.slow0 && rp.T < rp.slow1;
    if (rp.slow !== slow) {
      rp.slow = slow;
      rp.caption.textContent = (slow ? '0.3×' : '1×') + ' · tap to skip';
    }
    const step = dt * (slow ? 0.3 : 1);
    rp.T += step;
    // Sample impact exactly even when the replay clock crosses it between frames.
    if (!rp.hit && rp.T >= S.tcEff) rp.T = S.tcEff;
    // the people posed as they were at T0: as in the flight before the contact, as after it once past it (asIf: the
    // replay is still the state; a stump knocked over is told it is in the replay, so it makes no sound of its own)
    const T0 = rp.T;
    if (T0 < S.tcEff) S.flow.asIf('flight', () => {
      S.simT = T0;
      placeBall(BP.at(d.path, Math.max(0, T0)).p, Math.max(0, T0));
      S.ballM.visible = T0 >= 0;
      people(step, T0);
      batPose();
    });
    else S.flow.asIf('post', () => {
      if (!rp.hit) { rp.hit = true; const k = contactKind(S.res || {runs: 0}); if (k) SND.bat(k, 0.6); }
      S.postT = T0 - S.tcEff; S.ballM.visible = true;
      if (P.path) placeBall(BP.at(P.path, S.postT).p);
      keeperGather(P);
      for (const ev of P.events) if (ev.fn.knock && !ev.rp && S.postT >= ev.t) { ev.rp = true; S.flow.asIf('replay', ev.fn); }
      const busyF = new Set(P.moves.filter(m => S.postT >= setsOff(m)).map(m => m.f));
      people(step, T0, busyF);
      for (const m of P.moves) move(m, step);
      ballInHand(P);
      matchReactions(P,true);
      placeNsBat();
      flyBails();
      zingStep();
      batPose();
      // Keep the live shot tracer out of the broadcast cutaway.
      S.trail.visible=false;
    });
    rpCamAt(false, dt);
    if(T0<=S.tcEff || (!P.gloves && T0<S.tcEff+.18)){
      const distance=S.ballM.position.distanceTo(S.camera.position);
      S.ballM.scale.setScalar(lerp(1/1.9,1,keeperEase((distance-6)/11)));
    }
    if (rp.T >= rp.tEnd) rpStop(false);
  }
  function clearReplay() {
    S.rp = null;
    S.wrap.querySelector('.b3-rp').hidden = true;
    S.wrap.classList.remove('b3-rping');
  }
  function rpStop(skip) {
    S.rpDone = true;
    clearReplay();
    S.camera.fov = camFov(); S.camera.updateProjectionMatrix();
    const P = S.post;
    flash(P.label, P.color);
    resultCaption(P,B3SHOW.after(S.tvm,S.res));
    S.flow.go('hold'); S.holdT = 0.4;
    if (!showStart() && skip) finish();
  }

  /* ------------------------------------------------------------------ the ball-tracking replay (lbw) */
  /* After an lbw the play is shown again as ball tracking draws it (research doc 9.16): the people go, the line of
     the stumps is marked down the pitch, and from behind the bowler the ball's path is drawn from his hand to the
     pad, marking where it pitched and where it hit; then, from near the stumps, where it would have gone on to,
     into the wicket zone. Three panels answer as the path gets there: PITCHING, IMPACT, WICKETS, red where it
     goes with out, green where it saves him, amber for umpire's call. Starts at postT r0. */
  const HK_RED = '#e5484d', HK_GRN = '#30a46c', HK_AMB = '#f5a524';
  const hkCol = (k, tr) => {
    if (k === 'pitch') return tr.pitch.v === 'OUTSIDE LEG' ? HK_GRN : tr.pitch.v === 'FULL TOSS' ? null : HK_RED;
    if (k === 'impact' && (!tr.impact || tr.impact.v === 'BAT' || tr.impact.v === 'EDGE')) return '#59616d';
    if (k === 'impact') return tr.impact.v === 'IN LINE' ? HK_RED : tr.impact.v === "UMPIRE'S CALL" ? HK_AMB : (tr.impact.side === 'OFF' && !tr.offered ? HK_RED : HK_GRN);
    return tr.wickets.v === 'HITTING' ? HK_RED : tr.wickets.v === "UMPIRE'S CALL" ? HK_AMB : HK_GRN;
  };
  function hkTube(d, t0, t1, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push(new T.Vector3(...BP.at(d.path, lerp(t0, t1, i / n)).p));
    return new T.TubeGeometry(new T.CatmullRomCurve3(pts), 90, BP.RADIUS * 0.85, 10, false);
  }
  function hkStart(tr, r0, d = S.d) {
    const H = S.hkObj;
    hkStop();
    const last = d.path[d.path.length - 1].t;
    const tEnd = tr.wickets.p && d.stumpsAt ? d.stumpsAt.t + (tr.wickets.v === 'MISSING' ? 0.03 : 0) : tr.impact ? tr.impact.t + 0.08 : Math.min(last, (BP.first(d.path, x => x.p[2] >= 0.3) || {t: last}).t);
    // to what it met (or, meeting nothing, all the way to the stumps), then where it would have gone
    const tI = tr.impact ? tr.impact.t : tEnd;
    H.path = new T.Mesh(hkTube(d, 0, tI, 70), H.pathM);
    H.pred = tr.impact ? new T.Mesh(hkTube(d, tI, tEnd, 20), H.predM) : null;
    H.path.renderOrder = 3; H.path.geometry.setDrawRange(0, 0); H.g.add(H.path);
    if (H.pred) { H.pred.renderOrder = 3; H.pred.geometry.setDrawRange(0, 0); H.g.add(H.pred); }
    const c = hkCol('pitch', tr) || '#c9d1d9';
    H.pitchMk.material.color.set(c); H.pitchMk.visible = false;
    if (tr.pitch.p) H.pitchMk.position.set(tr.pitch.p[0], 0.008, tr.pitch.p[2]);
    H.impMk.material.color.set(tr.impact && tr.kind === 'bat' ? '#ffffff' : hkCol('impact', tr)); if (tr.impact) H.impMk.position.set(...tr.impact.p).add(new T.Vector3(0, 0, -0.04)); H.impMk.visible = false;
    H.zone.material.color.set(hkCol('wickets', tr)); H.zone.material.opacity = 0.12;
    H.ball.visible = false;
    H.g.visible = true;
    // the people, the bats and the real ball go: the replay is drawn on the empty pitch
    for (const k in S.figs) S.figs[k].g.visible = false;
    for (const b of [S.bat, S.nsBat]) if (b) b.visible = false;
    S.ballM.visible = S.ballSh.visible = false; S.trail.visible = false; S.trailOn = 2;
    S.hk = {tr, r0, d, tI, tEnd, end: r0 + 5.2, fb: tr.pitch.p ? clamp(d.bounce.t / tI, 0, 1) : -1, fov0: S.camera.fov, shown: {}};
    const pn = S.wrap.querySelector('.b3-hk');
    pn.innerHTML = `<b>Ball tracking${tr.speed ? ` <small>${Math.round(B3FLOW.speedKmh(tr))} km/h</small>` : ''}</b>
      <div data-k="pitch"><span>Pitching</span><i></i></div>
      <div data-k="impact"><span>Impact</span><i></i></div>
      <div data-k="wickets"><span>Projected</span><i></i></div>
      <p class="b3-hk-note"></p>`;
    pn.hidden = false;
    flash('');
    S.wrap.querySelector('.b3-fb').innerHTML = '';
  }
  function hkShow(k) {
    const h = S.hk, tr = h.tr;
    if (h.shown[k]) return;
    h.shown[k] = true;
    const row = S.wrap.querySelector(`.b3-hk [data-k="${k}"]`), c = hkCol(k, tr), v = tr[k] ? tr[k].v : '';
    row.querySelector('i').textContent = k === 'impact' && !tr.impact ? (tr.left ? 'LEFT' : 'MISSED') : k === 'impact' && v === 'OUTSIDE' ? `OUTSIDE ${tr.impact.side}` : v;
    row.querySelector('i').style.background = c || '#59616d';
    row.classList.add('on');
    if (k === 'impact') S.wrap.querySelector('.b3-hk-note').textContent = !tr.impact ? '' : tr.kind === 'bat' ? `Met the ${tr.impact.v === 'EDGE' ? 'edge' : 'bat'} ${tr.dist.toFixed(1)} m in front of the stumps` : `Hit ${tr.dist.toFixed(1)} m in front of the stumps${tr.offered ? '' : ', no shot offered'}`;
  }
  function hkStep() {
    const h = S.hk, H = S.hkObj, d = h.d, r = S.postT - h.r0, hand = d.hand;
    const sm = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
    // the camera: from high behind the bowler, zoomed in down the pitch; then low, near the stumps
    const A = {p: new T.Vector3(0.25 * hand, 4.2, -24.5), l: new T.Vector3(0, 0.25, -4), fov: 15};
    const B = {p: new T.Vector3(0.7 * hand, 0.8, -3.9), l: new T.Vector3(0, 0.38, -0.2), fov: 30};
    const m = S.reduced ? 0 : sm((r - 1.95) / 0.6);
    S.camera.position.copy(A.p).lerp(B.p, m);
    S.camera.fov = lerp(A.fov, B.fov, m); S.camera.updateProjectionMatrix();
    S.camera.lookAt(A.l.clone().lerp(B.l, m));
    // the path to the pad, then where it would have gone
    const ka = clamp((r - 0.25) / 1.6, 0, 1), kp = clamp((r - 2.55) / 0.85, 0, 1);
    const tri = g => g.index.count / 90;               // indices per tube segment
    H.path.geometry.setDrawRange(0, Math.floor(ka * 90) * tri(H.path.geometry));
    if (H.pred) H.pred.geometry.setDrawRange(0, Math.floor(kp * 90) * tri(H.pred.geometry));
    const tip = kp > 0 && H.pred ? BP.at(d.path, lerp(h.tI, h.tEnd, kp)).p : BP.at(d.path, ka * h.tI).p;
    H.ball.position.set(...tip); H.ball.visible = ka > 0;
    if (h.fb >= 0 && ka >= h.fb) { H.pitchMk.visible = true; hkShow('pitch'); }
    if (h.fb < 0 && ka >= 0.5) hkShow('pitch');
    if (ka >= 1) { H.impMk.visible = !!h.tr.impact; hkShow('impact'); }
    if (kp >= 1 || (!H.pred && ka >= 1)) { hkShow('wickets'); H.zone.material.opacity = 0.3 + 0.12 * Math.sin(r * 9); }
  }
  function hkStop() {
    const H = S.hkObj;
    if (!H) return;
    for (const k of ['path', 'pred']) if (H[k]) { H.g.remove(H[k]); H[k].geometry.dispose(); H[k] = null; }
    H.g.visible = false;
    S.wrap.querySelector('.b3-hk').hidden = true;
    if (S.hk) {
      S.camera.fov = S.hk.fov0; S.camera.updateProjectionMatrix();
      for (const k in S.figs) S.figs[k].g.visible = true;          // the people back on the field
      for (const b of [S.bat, S.nsBat]) if (b) b.visible = true;
    }
    S.hk = null;
  }
  /* the Tracking button between balls: the last ball as ball tracking draws it, on the empty pitch; a tap, the
     button or T again (or the next ball) ends it, and the field is back as it was */
  function trkStart() {
    if (!S || !S.flow.can('track') || !S.lastHk) return;
    intervalEnd();
    rainEnd();
    cancelAnimationFrame(S.raf);
    showEnd();
    S.flow.go('track'); S.postT = 0;
    S.wrap.querySelector('.b3-go').hidden = true;
    S.wrap.querySelector('.b3-trk').hidden = true;
    S.wrap.classList.add('b3-trking');
    const last = S.lastHk;
    S.wrap.querySelector('.b3-who').textContent = (last.over - 1) + '.' + last.ball + ' · ' + last.bowler + ' to ' + last.batter;
    hkStart(last.tr, 0, last.d);
    hkStep();
    S.last = performance.now();
    loop();
  }
  function trkStop() {
    if (!S || !S.flow.can('untrack')) return;
    cancelAnimationFrame(S.raf);
    S.flow.go('ready');
    S.wrap.classList.remove('b3-trking');
    hud(S.q, S.d, false);
    hkStop();
    resetScene();
    S.wrap.querySelector('.b3-go').hidden = !NEXT;
    S.wrap.querySelector('.b3-trk').hidden = !S.lastHk;
    render();
    idle();
  }

  /* ------------------------------------------------------------------ what happened after contact */
  /* the sight screen behind the bowler (15 m by 7, its face SCREEN.z) stops the ball: a straight hit that reaches it
     below its top hits it and drops off its face (a six over it goes on) */
  function offScreen(path) {
    const zf = SCREEN.z + 0.15 + BP.RADIUS;
    for (let i = 1; path && i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (!(a.p[2] > zf && b.p[2] <= zf)) continue;
      const f = (a.p[2] - zf) / (a.p[2] - b.p[2]), p = a.p.map((x, k) => x + (b.p[k] - x) * f), t = a.t + (b.t - a.t) * f;
      if (Math.abs(p[0]) > SCREEN.half || p[1] > SCREEN.top) return path;
      const dt0 = Math.max(1e-3, b.t - a.t), v = b.p.map((x, k) => (x - a.p[k]) / dt0);
      const out = path.slice(0, i).concat([{t, p, v}]);
      const q = [...p], w = [v[0] * 0.4, Math.min(v[1], 0) * 0.3, -v[2] * 0.22], R = BP.RADIUS, dt = 1 / 60;
      for (let tt = t + dt; tt < t + 3; tt += dt) {
        w[1] -= 9.81 * dt;
        for (let k = 0; k < 3; k++) q[k] += w[k] * dt;
        if (q[1] < R) {                                   // bounces, then rolls to a stop on the grass
          q[1] = R;
          if (w[1] < -0.6) { w[1] = -w[1] * 0.35; w[0] *= 0.7; w[2] *= 0.7; } else { w[1] = 0; w[0] *= 0.94; w[2] *= 0.94; }
        }
        out.push({t: tt, p: [...q], v: [...w]});
        if (q[1] <= R + 1e-4 && Math.hypot(w[0], w[2]) < 0.05) break;
      }
      return out;
    }
    return path;
  }
  function startPost() {
    if (S.st === 'post' || S.st === 'hold') return;
    S.flow.go('post'); S.postT = 0; S.scale = SLOW; S.batRun = false;
    // The result may have arrived several frames after the swipe. Start
    // the hit stop at the solved contact instead of freezing the overshoot.
    if (S.shot && (S.shot.contact === 'middle' || S.shot.contact === 'edge')) {
      placeBall(S.contact.p, S.tcEff);
      batPose();
    }
    // where everyone stood at the contact, for the replay (they run, dive and throw after it)
    S.at0 = Object.values(S.figs).map(f => [f, f.g.position.clone(), f.g.rotation.clone()]);
    if (!S.shot) played({intent: 'leave', at: undefined});
    const e = S.res || {runs: 0};
    const started = performance.now();
    S.post = plan(e);
    if (S.post.label==='DOT BALL') {
      const stop=S.post.moves.find(m=>m.dive && m.pickT!==undefined);
      if (stop) S.post.events.push({t:stop.pickT+.08,fn:()=>crowdUp(.42,1.35,'clap')});
    }
    S.planMs = performance.now() - started;
    if (watchFn && e.n !== undefined) { try { watchFn(seenOf(e)); } catch (err) { /* presentation only */ } }
    if (S.post.path) S.post.path = offScreen(S.post.path);
    // the result is not given away while the ball is still going: its word comes up when it is settled (P.sayT:
    // over the rope, in the catcher's hands, the stumps broken, the runs made, the umpire's finger), and nothing
    // at the contact tells a six from a catch (the hit stop is for the timing, not the result). A no-ball is called
    // at once, as the umpire does.
    const P = S.post;
    // Keep the planned LBW replay when the dedicated ball-tracking sequence is unavailable.
    P.replay ||= !P.nb && (e.runs === 6 || e.runs === 4 || (!!e.wicket && e.wicket !== 'lbw' && e.wicket !== 'hit_wicket')) && !(e.extra === 'b' || e.extra === 'lb');
    S.rpDone = false;
    P.sayT = Math.max(0, P.sayT ?? P.end - 0.3);
    P.end = Math.max(P.end, P.sayT + 0.7);
    S.said = false; S.tracked = undefined;
    flash(P.nb ? 'NO BALL' : '', '#f0b44a');
    feedback();
    // the contact (step 6): the sound of what the bat did, and a beat held on a ball off the middle
    const k = contactKind(e), q = S.shot.q;
    if (k) SND.bat(k, clamp(0.4 + 0.6 * q, 0.3, 1));
    // the crowd on one that got away: an edge that was not caught, or a ball that beat him
    if (!e.wicket && !e.extra) {
      const near = k === 'edge' ? 0.55 : !k && S.shot.intent !== 'leave' && Math.random() < 0.4 ? 0.35 : 0;
      if (near) P.events.push({t: 0.3, fn: () => SND.crowd(near, 1.5, 'ooh')});
    }
    if (k === 'middle' && q >= 0.45) S.stopT = 0.075;
    talkBall(e, P);
  }
  /* what the bat (or pad) did, for the sound: middle, edge, block, pad, or nothing (left, beaten, a wide) */
  function contactKind(e) {
    const sh = S.shot, w = e.wicket;
    if (!w && (e.shot?.drs || e.bowled?.drs)) return null;
    if (w === 'lbw') return null;                         // the pad is heard when the ball gets there (plan)
    if (e.extra === 'lb') return 'pad';
    if (e.extra === 'w' || e.extra === 'b' || sh.intent === 'leave') return null;
    if (sh.contact) return sh.contact === 'miss' ? null : sh.contact === 'edge' ? 'edge' : sh.intent === 'block' ? 'block' : 'middle';
    if (w === 'caught_keeper') return 'edge';
    if (w === 'bowled') return sh.q < 0 && S.d.hits ? null : 'edge';     // beaten, or an inside edge on
    if (w === 'stumped') return null;
    if (sh.intent === 'block') return 'block';
    if (sh.q < -0.1 && !e.runs && !w) return null;                        // beaten
    return sh.q < 0 && e.runs < 4 ? 'edge' : 'middle';
  }

  /* the flight after the bat, chosen to fit the engine's outcome e (a ball_log record). After the bat the field
     makes the result happen (section 9.8): the ball's path is picked, near where the person aimed, so that the
     fielder who would really get there first (his reaction, a sprinter's acceleration, his dive: ballphys.js)
     stops it and his throw comes back in time for the runs the engine gave and no more; a four beats every dive; a
     catch comes down where the catcher can get to in the ball's hang time; a run-out is a throw that beats the
     batter. If no path fits, the fielder is put by the ball as before. */
  /* what the person was shown of this ball, for the match centre's wagon wheel and pitch map (engine/scorebook.py,
     take_seen; webui/captain.js sends it with the next answer): its speed, where it pitched and passed the stumps (and
     how high), and for runs
     off the bat where the shot went (the field angle from the striker's crease, as the fielders' angles, and how far,
     as a share of the way to the rope) */
  let watchFn = null;
  function watch(f) { watchFn = f; }
  function seenOf(e) {
    const d = S.d, h = d.hand, r2 = v => Math.round(v * 100) / 100;
    const rec = {inn: e.innings, n: e.n, bat: e.batter_id, src: '3d', word: d.len};
    if (d.bounce && !d.ft) rec.len = r2(-d.bounce.p[2]);
    const st = d.stumpsAt || d.contact;
    if (st) { rec.line = r2(st.p[0] * h); rec.hgt = r2(st.p[1]); }
    rec.spd = B3FLOW.speedKmh(d);
    const P = S.post;
    if (P && P.path && P.path.length && e.runs > 0 && !e.wicket) {
      let far = null, fd = -1;
      for (const q of P.path) { const dd = Math.hypot(q.p[0], q.p[2] + 1.05); if (dd > fd) { fd = dd; far = q.p; } }
      const a = Math.atan2(far[0] * h, -(far[2] + 1.05)) / D2R;
      rec.ang = Math.round(a * 10) / 10;
      rec.reach = r2(Math.min(1.2, fd / S.venue.boundary.toRope([0, 0, -1.05], a, h)));
    }
    return rec;
  }
  function plan(e) {
    const boundary=S.venue?.boundary || BP.standard;
    const d = S.d, sh = S.shot, h = d.hand, G = d.ground, dec = {decel: G.decel};
    const C = S.contact.p, vIn = S.contact.v, tc = S.tcEff;
    const P = {path: null, events: [], moves: [], end: 2.2, label: '', color: '#fff'};
    const rest = d.path.filter(s => s.t >= tc).map(s => ({...s, t: s.t - tc}));
    const through = (z = S.keeper.z) => {                 // the ball goes on past the bat to the keeper
      const cut = rest.findIndex(s => s.p[2] >= z);
      let p = cut > 0 ? rest.slice(0, cut + 1) : rest;
      if (!p.length || p[p.length - 1].p[2] < z - 0.5) {      // the delivery's path ends at its second bounce: carry on
        const L = p.length ? p[p.length - 1] : {t: 0, p: C, v: vIn};
        p = p.concat(BP.fly(L.p, L.v, {roll: true, stop: s => s.p[2] >= z, maxT: 2, ...dec}).slice(1).map(s => ({...s, t: s.t + L.t})));
      }
      return p;
    };
    const toward = (to, speed) => {                      // a throw or deflection from C to a point, as a lob
      const dx = to[0] - C[0], dz = to[2] - C[2], dist = Math.hypot(dx, dz), tt = Math.max(0.25, dist / speed);
      return BP.fly(C, [dx / tt, (to[1] - C[1]) / tt + 0.5 * 9.81 * tt, dz / tt], {roll: false, drag: false, stop: s => s.t >= tt, maxT: tt + 0.01});
    };
    const fieldAngle = p => Math.atan2(p.x * h, -(p.z + 1.05)) / D2R;
    // the ones round the bat (short leg, slip to a spinner) take what comes to hand; they do not run after a stroke
    const away = S.field.filter(f => !f.close), byAngle = (a, deep) => away.filter(f => deep === undefined || f.deep === deep)
      .reduce((m, f) => (!m || angDist(fieldAngle(f.home), a) < angDist(fieldAngle(m.home), a) ? f : m), null);
    const nearestTo = (p, deep) => away.filter(f => deep === undefined || f.deep === deep)
      .reduce((m, f) => (!m || f.home.distanceTo(p) < m.home.distanceTo(p) ? f : m), null);
    /* the man the scorecard names is the one who takes it: he and whoever stands there change places as the ball is hit
       (they are 20 m off or more and in the same kit; not with a man in a helmet) */
    const named = f => {
      const x = e.fielder && f && f.who !== e.fielder && S.field.find(y => y.who === e.fielder);
      if (!x || /short leg|silly/.test(x.name + f.name)) return f;
      const a = f.fig.g, b = x.fig.g, p = a.position.clone(), r = a.rotation.y;
      a.position.copy(b.position); a.rotation.y = b.rotation.y; b.position.copy(p); b.rotation.y = r;
      [f.fig, x.fig] = [x.fig, f.fig]; [f.who, x.who] = [x.who, f.who];
      return f;
    };
    const run = (f, to, t0, t1) => P.moves.push({f: f.fig, from: f.fig.g.position.clone(), to, t0, t1});
    // a fielder (or batter) running with his own legs (ballphys.js: runDist), facing the ball when he gets there
    const chase = (f, to, o = {}) => P.moves.push({f: f.fig, yaw0: f.fig.g.rotation.y, from: f.fig.g.position.clone(), to: to.clone().setY(0), t0: 0, prof: f.prof, look: 'ball', ...o});
    const cheer = (t, level, dur, what) => P.events.push({t, fn: () => crowdUp(level, dur, what)});
    // off an edge the ball goes where the edge sends it, not where he aimed: an outside edge fine on the off side
    // (a thin one to the keeper and slips, a thick one squarer, to gully and third man), an inside edge fine on
    // the leg side, a leading edge up in front of square on the off side, off the gloves anywhere behind
    const m = sh.meet, edged = m && m.cls === 'edge', rd = rng(`deflect|${d.seed}`)();
    const edgeAng = !edged ? null : m.edge === 'outside' ? (m.thick ? 118 + 30 * rd : 158 + 14 * rd)
      : m.edge === 'inside' ? -(m.thick ? 120 + 30 * rd : 156 + 16 * rd) : m.edge === 'leading' ? 25 + 55 * rd : (rd < 0.5 ? -1 : 1) * (150 + 50 * rd);
    const directed=boundary!==BP.standard && (Number.isFinite(e.direction) || sh.contact==='middle' || m?.cls==='middle');
    const ang = edged ? edgeAng : directed ? (e.direction ?? Math.round(sh.angle*10)/10)
      : sh.angle + (1 - Math.max(0, sh.q)) * 12 * (Math.sin(d.tc * 997) > 0 ? 1 : -1);
    const missed = sh.contact ? sh.contact === 'miss' : sh.intent === 'leave' || sh.q < -0.1;
    const w = e.wicket;
    const nb = e.extra === 'nb';
    P.nb = nb;
    P.show = S.q.nets ? [] : B3SHOW.moments(S.tvm, e);
    if (P.show.length && S.shotsOn && !S.reduced) warmCast();
    const say = (l, c, t) => { P.label = (nb ? 'NO BALL · ' : '') + l; P.color = nb ? '#f0b44a' : c; P.wk = c === '#ff5d5d'; if (t !== undefined) P.sayT = t; };
    const endT = () => P.path[P.path.length - 1].t;

    // ---- the field: who gets to a ball hit along the ground, and when his throw comes back
    const fielders = keeper => [...S.field, S.bowlerF, ...(keeper ? [S.keeperF] : [])]
      .map(f => ({...f.prof, x: f.fig.g.position.x, z: f.fig.g.position.z, f}));
    const rolls = {}, tries = {};
    // a ball hit at speed s and elevation el (degrees: 4 along the ground, 14-16 chipped over the ring), straight
    // ahead (+z) from the bat: one path per speed and elevation, turned to each angle (the ground is flat, so only
    // the direction changes). tb: when it first lands.
    const roll = (s, el = 4) => {
      const k = `${s}|${el}`;
      if (!rolls[k]) {
        const p = BP.fly([0, C[1], 0], [0, s * Math.sin(el * D2R), s * Math.cos(el * D2R)], {e: 0.4, mu: 0.4, maxT: 12, ...dec});
        p.tb = (p.find(x => x.ev === 'bounce') || p[p.length - 1]).t;
        rolls[k] = p;
      }
      return rolls[k];
    };
    // the same, every eighth point of it: enough to see who gets to it, and an eighth of the work, for the search
    const trial = (s, el) => tries[`${s}|${el}`] ||= BP.fly([0, C[1], 0], [0, s * Math.sin(el * D2R), s * Math.cos(el * D2R)], {e: 0.4, mu: 0.4, maxT: 12, every: 8, ...dec});
    const aim = (path, a, every = 1) => {
      const u = BP.dir(a, h), out = [];
      const put = s => out.push({t: s.t, p: [C[0] + u[0] * s.p[2], s.p[1], C[2] + u[2] * s.p[2]], v: [u[0] * s.v[2], s.v[1], u[2] * s.v[2]], ev: s.ev});
      for (let i = 0; i < path.length; i += every) put(path[i]);
      if ((path.length - 1) % every) put(path[path.length - 1]);
      return out;
    };
    // up at the stumps the keeper is a dive from the bat itself: he stops what comes past within his reach, and not a
    // ball hit the other way (he had every one of them a moment after the hit, so no run could be shown as it was)
    const upClose = S.keeperF && Math.hypot(S.keeperF.fig.g.position.x - C[0], S.keeperF.fig.g.position.z - C[2]) < S.keeperF.prof.dive + 0.5;
    const pastKeeper = (pth, x) => {
      for (const q of pth) {
        if (q.t > 0.8) break;
        if (Math.hypot(q.p[0] - x.x, q.p[2] - x.z) < 0.8 && q.p[1] < 2) return false;
      }
      return true;
    };
    const firstTo = (pth, Fs) => {
      let best = null;
      for (const x of Fs) {
        if (upClose && x.f === S.keeperF && pastKeeper(pth, x)) continue;
        const hit = BP.intercept(pth, x, {field:boundary,step: 1, tMax: best ? best.hit.t : Infinity});
        if (!hit || (x.f === S.keeperF && hit.d > 12) || (x.f === S.bowlerF && hit.d > 18)) continue;   // they stay near their stumps
        if (!best || hit.t < best.hit.t) best = {x, hit};
      }
      return best;
    };
    // the return: gathered (longer after a dive, or when he ran it down from behind and must stop and turn),
    // thrown to the stumps at end z; a short one is lobbed, a long one is a distance throw (slower than his best)
    const backTo = (x, hit, endZ, direct) => {
      const v = hit.v || [0, 0, 0], away = (hit.p[0] - x.x) * v[0] + (hit.p[2] - x.z) * v[2] > 0 && Math.hypot(v[0], v[2]) > 2;
      const from = [hit.p[0], 1.5, hit.p[2]];
      const to = direct ? [0, 0.4, endZ] : [0, 0.9, endZ === 0 ? 0.6 : endZ - 0.6];
      const recovery = hit.dive && diveTiming(x,{x:hit.p[0],z:hit.p[2]},{x:to[0],y:to[1],z:to[2]});
      const tG = hit.t + (recovery ? recovery.delay : away ? 1.0 : 0.35);
      const dist = Math.hypot(to[0] - from[0], to[2] - from[2]);
      const tt = Math.max(0.2, dist / (x.thr * (dist < 12 ? 0.55 : dist < 25 ? 0.8 : dist > 40 ? 0.85 : 1)));
      return {tG, from, to, tt, tR: tG + tt, recovery};
    };
    const angles = (a0, span, from = 0) => { const out = from ? [] : [a0]; for (let k = from + 4; k <= span; k += from ? 6 : 4) out.push(a0 + k, a0 - k); return out; };
    // a chip someone could take in the air (between knee and a jump, before it lands) would be a catch: not this
    const catchable = (pth, tb, Fs) => {
      const air = pth.filter(x => x.t < tb);
      return Fs.some(x => { const hit = BP.intercept(air, x, {field:boundary,step: 1, h: 2.6}); return hit && hit.p[1] > 0.5; });
    };
    // the first angle (nearest the aim) with a stroke that ok() accepts; ok returns a score (lower is better) or
    // null. Strokes: along the ground, or chipped over the ring (the person's choice of loft goes first)
    const els = edged ? (m.edge === 'leading' || m.edge === 'top' ? [14, 4] : [4, 14]) : sh.intent === 'loft' ? [15, 4] : [4, 14];
    const search = (a0, speeds, ok, Fs, span = 44, elsUse = els, from = 0) => {
      for (const a of angles(a0, span, from)) {
        let best = null;
        for (const [j, el] of elsUse.entries()) {
          for (const s of speeds) {
            const raw = trial(s, el), pth = aim(raw, a), c = {a, s, el, pth, got: firstTo(pth, Fs)};
            let sc = ok(c);
            if (sc === null || (el > 6 && catchable(pth, raw.tb, Fs))) continue;
            sc += 0.3 * j;
            if (!best || sc < best.sc) best = {...c, sc};
          }
        }
        if (best) return best;
      }
      return null;
    };
    // show a ball fielded: the path to the fielder, held, thrown; he runs (or dives) to it and throws; the
    // keeper or the bowler comes to the stumps to take it. spare: how much longer than a rushed pick-up and throw he
    // can take over it (s)
    const fieldIt = (best, endZ, direct, spare = () => 0, wait = 0) => {
      const full = best.path || aim(roll(best.s, best.el), best.a), {x, hit} = best.got;
      const cut = full.findIndex(q => q.t >= hit.t);
      const r = backTo(x, hit, endZ, direct), more = wait || (hit.dive ? 0 : clamp(spare(r), 0, 0.5));
      r.tG += more; r.tR += more;
      const home = new T.Vector3(x.x, 0, x.z), bp = new T.Vector3(hit.p[0], 0, hit.p[2]), gap = home.distanceTo(bp);
      const slide = boundarySlide(home,hit,r.tG,direct);
      const to = gap > 1e-3 ? home.clone().lerp(bp, Math.max(0, gap - (slide ? .93 : hit.dive ? 1.7 : 0.5)) / gap) : home;
      const aimPoint = new T.Vector3(...r.to);
      r.from = throwOrigin(to, aimPoint, x.f.fig.g.scale,x.f.fig).toArray();
      const hold = {p: r.from, v: [0, 0, 0], ev: null};
      const thr = BP.fly(r.from, [(r.to[0] - r.from[0]) / r.tt, (r.to[1] - r.from[1]) / r.tt + 0.5 * 9.81 * r.tt, (r.to[2] - r.from[2]) / r.tt],
        {roll: false, drag: false, stop: q => q.t >= r.tt, maxT: r.tt + 0.01});
      P.path = full.slice(0, cut < 0 ? full.length : cut + 1).concat([{...hold, t: hit.t + 0.08}, {...hold, t: r.tG}], thr.slice(1).map(q => ({...q, t: q.t + r.tG})));
      const dive = slide ? {t:Math.max(.1,hit.t-.48),up:r.tG-.39,slide:true} : hit.dive ?
        {t:Math.min(hit.t-.22,Math.max(.1,hit.t-DIVE)),up:hit.t+r.recovery.rise-.35}:null;
      chase(x.f, to, {dive, throwT: r.tG, aim: aimPoint,
        barrier: !dive && hit.p[1] < 0.18 && hit.t > 0.6 && !!hit.v &&
          (bp.x-home.x)*hit.v[0] + (bp.z-home.z)*hit.v[2] < -0.65*gap*Math.hypot(hit.v[0],hit.v[2]),
        both: !dive && r.tG - hit.t > 0.6, target: new T.Vector3(...hit.p), pickT: hit.t, pickLow: hit.p[1] < 0.6});
      const taker = endZ === 0 ? S.keeperF : S.bowlerF;
      if (!direct && taker !== x.f) chase(taker, new T.Vector3(endZ === 0 ? 0.3 * h : -0.35 * h, 0, endZ === 0 ? 0.85 : endZ - 0.85), {t0: 0.1, takeT: r.tG + r.tt, target:aimPoint});
      return r;
    };
    // a ball that beats the field: whoever came closest chases it, and dives if it was near
    const chaseMiss = (pth, Fs) => {
      let best = null;
      for (const x of Fs) {
        for (let i = 0; i < pth.length; i += 5) {
          const s = pth[i];
          if (!BP.inField(s.p,boundary)) break;
          if (s.p[1] > 1.2 || s.t < 0.35) continue;             // (past him before he can move: he doesn't dive after it)
          const miss = Math.hypot(s.p[0] - x.x, s.p[2] - x.z) - BP.runDist(s.t, x);
          if (!best || miss < best.miss) best = {x, s, miss};
        }
      }
      if (!best || best.miss > 12) return;
      const {x, s} = best, home = new T.Vector3(x.x, 0, x.z), bp = new T.Vector3(s.p[0], 0, s.p[2]);
      const dive = best.miss < x.dive + 1.2;
      // (a dive ends where his run had got him: sent all the way to the ball, he was put the last 0.7 m in one frame)
      chase(x.f, dive ? home.clone().lerp(bp, Math.max(0, home.distanceTo(bp) - Math.max(1.6, best.miss + 0.1)) / home.distanceTo(bp)) : bp,
        {dive: dive ? {t: Math.min(s.t - 0.2, Math.max(0.1, s.t - DIVE)), by: s.t, up: s.t + 1.2} : null});
    };
    // the batters' running: each run 17.5 m (ballphys.js: BATTER), turning 0.2 s at the end; they start ts after
    // the hit. Returns when the last run is made.
    const bt = S.figs.bat.g, ns = S.figs.ns.g, RUN = Math.abs(ns.position.z - bt.position.z), TURN = 0.2;
    const leg = BP.runTime(RUN, BP.BATTER), madeBy = (k, ts) => ts + k * leg + Math.max(0, k - 1) * TURN;
    const runBetween = (n, ts = 0.3, wicketTime) => {
      const z0 = bt.position.z, z1 = ns.position.z;
      for (let i = 0; i < n; i++) {
        const a = i % 2 ? z1 : z0, b = i % 2 ? z0 : z1, t0 = ts + i * (leg + TURN);
        for (const [f,x,from,to] of [[S.figs.bat,bt.position.x,a,b],[S.figs.ns,ns.position.x,b,a]]) {
          const previousLeg=i ? P.moves[P.moves.length-2] : null;
          const turn=i<n-1 ? {t:t0+leg,d:TURN,sign:(x<0?-1:1)*Math.sign(to-from)} : null;
          const out=i===n-1 && wicketTime!=null && (e.out_end==='striker')===(f===S.figs.bat);
          P.moves.push({f,from:new T.Vector3(x,0,from),to:new T.Vector3(x,0,to),
            t0,prof:BP.BATTER,duration:leg,turn,returning:previousLeg?.turn,runOut:out?wicketTime:undefined});
        }
      }
      return n ? madeBy(n, ts) : 0;
    };

    if (e.extra === 'w') {
      P.path = through(); P.still = true; say(e.extra_runs > 1 ? `WIDE + ${e.extra_runs - 1}` : 'WIDE', '#f0b44a', 0.35); P.end = 1.6;
      return P;
    }
    if (w === 'bowled') {
      if (missed && d.hits) P.path = through(0.02);
      else if (missed) P.path = toward([clamp(d.stumpsAt ? d.stumpsAt.p[0] : 0, -0.09, 0.09), 0.45, 0.01], Math.hypot(...vIn) * 0.9);   // it did a little more
      else P.path = toward([0, 0.35, 0.01], 9);               // an inside edge onto the stumps, or played on
      const impact=P.path[P.path.length-1];
      P.events.push({t:impact.t,fn:knock(S.near,1.2)});
      say('BOWLED','#ff5d5d',impact.t);
      // The delivery outcome is already decided. Carry the ball away
      // from the post using the game's bounce and rolling resistance.
      const side=impact.p[0]<0?-1:1;
      const rebound=BP.fly(impact.p,[side*1.45,.92,2.55],{roll:true,maxT:2.2});
      P.path=P.path.concat(rebound.slice(1).map(s=>({...s,t:s.t+impact.t})));
      P.end=2.2; return P;
    }
    if (w === 'hit_wicket') {
      P.path = through(); P.still = true; P.events.push({t: 0.05, fn: knock(S.near, 0.6)}); say('HIT WICKET', '#ff5d5d', 0.1); return P;
    }
    const referral=e.shot?.drs || e.bowled?.drs;
    if (referral && !w && (referral.appeal==='caught_keeper' || !S.track?.pad)) {
      P.path=through(); P.still=true;
      say('NOT OUT','#3ee08f',endT());
      P.end=endT()+.95;
      return P;
    }
    if (w === 'lbw' || (!w && referral?.appeal==='lbw')) {
      // the ball goes on past the bat (it missed) on its own line until it strikes the pad where ball tracking
      // says (track), then drops off it; the appeal; then the tracking replay (hkStart), and the decision. Without
      // a tracked impact (an lbw the engine gave without the 3D view's say), the old way: at the front knee.
      const tr = S.track && S.track.pad ? S.track : track(d, sh.intent !== 'leave');
      let tp, hitP, on;
      if (tr.pad) {
        tp = Math.max(0.02, tr.impact.t - tc); hitP = tr.impact.p.slice();
        on = rest.filter(s => s.t < tp);
      } else {
        const f = S.figs.bat, kn = ['kneeL', 'kneeR'].map(k => f[k].getWorldPosition(new T.Vector3())).sort((a, b) => a.z - b.z)[0];
        const padZ = Math.max(C[2] + 0.05, kn.z + 0.08), th = through(padZ), last = th[th.length - 1];
        tp = last.t; hitP = [last.p[0], clamp(last.p[1], 0.12, 0.62), padZ]; on = th.slice(0, -1);
      }
      P.path = on.concat([{t: tp, p: hitP, v: [0, 0, 0]}],
        BP.fly(hitP, [0.4 * h * (hitP[0] * h > 0 ? 1 : -1), 0.6, -2.2], {stop: s => s.t > 1.2}).slice(1).map(s => ({...s, t: s.t + tp})));
      P.events.push({t: tp, fn: () => SND.bat('pad', 1)});
      if (!w) {
        say('NOT OUT','#3ee08f',tp+.32); P.end=tp+1.4; return P;
      }
      if (!referral) cheer(tp + 0.1, 0.75, 1.6, 'appeal');
      P.appealT = tp + 0.15;
      if (tr.pad && tr.out && !referral) {
        const r0 = tp + 1.1;
        P.events.push({t: r0, fn: () => hkStart(tr, r0)});
        cheer(r0 + 3.7, 1, 2.4);
        say('LBW', '#ff5d5d', r0 + 3.7); P.end = r0 + 5; return P;
      }
      cheer(tp + 0.7, 1, 2.4);
      P.replay = !P.nb && B3BODY.hasMove('clubLbwAppeal');
      say('LBW', '#ff5d5d', tp + 0.7); P.end = tp + 1.6; return P;
    }
    if (w === 'stumped') {
      P.path = through(S.keeper.z); P.still = true;
      run({fig: S.figs.bat}, new T.Vector3(S.figs.bat.g.position.x, 0, -2.9), 0, 0.3);
      P.breakT = endT() + 0.19;
      if (S.keeper.z > 1.5) {
        // Standing back, the keeper must return the ball to the wicket.
        // Keep the delivery endpoint for the gather, independently of the
        // subsequent flight and the keeper's celebration.
        const last = P.path[P.path.length-1], release = last.t+0.31;
        const from = new T.Vector3(last.p[0],1.03,last.p[2]-0.13);
        const tt = S.keeper.z/22;
        P.snapThrow = {release,from,tt};
        P.breakT = release+tt;
        P.end = P.breakT+0.8;
      }
      P.events.push({t:P.breakT,fn:knock(S.near,0.8)});
      P.appealKind='stumped'; P.appealT=P.breakT;
      say('STUMPED','#ff5d5d',P.breakT+.34);
      P.end=Math.max(P.end,P.sayT+.62);
      return P;
    }
    if (w === 'caught_keeper') {
      const k = S.keeper.toArray();
      if (e.fielder_role === 'fielder') {
        const cordon = S.field.filter(f => /slip|gully/.test(f.name) && f.name !== 'leg slip');
        const slip = named(cordon.find(f => f.who && f.who === e.fielder) || cordon[0] || byAngle(150, false));
        // in front of him, a little to one side, anywhere from his shins to his chest
        const at = slip && slip.fig.g.position, u = at && new T.Vector3(C[0] - at.x, 0, C[2] - at.z).normalize(), side = 0.7 * rd - 0.35;
        if (slip) {
          k[0] = at.x + 0.34 * u.x + side * u.z; k[1] = 0.55 + 0.7 * ((rd * 7.3) % 1); k[2] = at.z + 0.34 * u.z - side * u.x;
          P.path = toward(k, Math.hypot(...vIn) * 0.75);
          chase(slip, at, {catchT: endT(), low: /slip|gully/.test(slip.name), target: new T.Vector3(...P.path[P.path.length - 1].p)});
        }
      } else {
        P.keeperEdge = true;
        const side = sh.err < 0 ? -h : h;
        const wide = !d.spin && Math.abs(sh.angle || 0) > 45;
        k[0] = (keepLine()?.x ?? k[0]) + side*(wide ? 1.46 : 0.28);
        k[1] = wide ? 0.68 : d.spin ? 0.62 : 1.06;
      }
      P.path = toward(k, Math.hypot(...vIn) * 0.75); P.still = true;
      cheer(P.path[P.path.length - 1].t, 1, 2.6);
      P.appealKind='behind'; P.appealT=endT()+.06;
      say('CAUGHT BEHIND', '#ff5d5d', endT()+.46);
      P.end=endT()+(P.keeperEdge?(Math.abs(k[0]-(keepLine()?.x??k[0]))>.97?1.98:1.55):1.3);
      return P;
    }
    if (w === 'caught_bowler') {
      const bp = S.figs.bowl.g.position;
      P.path = toward([bp.x, 1.3, bp.z + 0.4], 18); cheer(P.path[P.path.length - 1].t, 1, 2.6);
      say('CAUGHT & BOWLED', '#ff5d5d', endT()); return P;
    }
    if (w === 'caught_fielder') {
      // bat and pad: straight to the man under the batter's nose
      const nose = S.field.filter(x => x.close && x.name !== 'near slip' && angDist(fieldAngle(x.home), ang) < 65)
        .find(x => !e.fielder || x.who === e.fielder) || S.field.find(x => sh.intent === 'block' && x.who === e.fielder && /short leg|silly/.test(x.name));
      if (nose) {
        const at = nose.fig.g.position, k = [at.x * 0.93, 0.75, C[2] + (at.z - C[2]) * 0.93];
        P.path = toward(k, 7);
        chase(nose, at, {catchT: endT(), low: true, target: new T.Vector3(...P.path[P.path.length - 1].p)});
        cheer(endT(), 1, 2.8);
        say(`CAUGHT${e.fielder ? ' · ' + String(e.fielder).split(/\s+/).pop() : ''}`, '#ff5d5d', endT()); P.end = endT() + 0.9; return P;
      }
      // the catcher: a fielder near where the shot went (deep for a lofted one, if one is near); else the nearest
      const near = away.filter(x => angDist(fieldAngle(x.home), ang) < 50);
      const f = named((sh.intent === 'loft' && near.some(x => x.deep) ? near.filter(x => x.deep) : near).reduce((m, x) =>
        (!m || angDist(fieldAngle(x.home), ang) < angDist(fieldAngle(m.home), ang) ? x : m), null) || byAngle(ang) || S.field[0]);
      // where it comes down: on the shot's line, at the point nearest him, if he can get there in the ball's hang
      // time; else as far towards it as he can. If it takes all his time, he dives for it.
      const home = f.fig.g.position.clone().setY(0), u = BP.dir(ang, h), el = f.deep ? 42 : 20;
      const height = f.deep && sh.intent === 'loft' ? 1.81*f.fig.g.scale.y : 1.4;
      const along = Math.min(boundary.toRope(C,ang,h)-1.5,Math.max(8, (home.x - C[0]) * u[0] + (home.z - C[2]) * u[2]));
      let to = new T.Vector3(C[0] + u[0] * along, 0, C[2] + u[2] * along), path = null, tl = 0, dive = false;
      for (let it = 0; it < 3; it++) {
        const s = BP.airShot(C, fieldAngle(to), h, Math.hypot(to.x - C[0], to.z - C[2]), el, height, dec);
        const top = s.path.reduce((m, x, i) => (x.p[1] > s.path[m].p[1] ? i : m), 0);
        const land = top + s.path.slice(top).findIndex(x => x.p[1] <= height);
        path = s.path.slice(0, Math.max(land, top + 1) + 1); tl = path[path.length - 1].t;
        const want = home.distanceTo(to), can = BP.runDist(tl - 0.15, f.prof);
        if (can >= want) { dive = want > 3 && BP.runTime(want, f.prof) > tl - 0.3; break; }
        P.adjusted = true;
        to = home.clone().lerp(to, Math.max(0, can) * 0.97 / want);
        dive = true;
      }
      // The flight solver samples at discrete times and the last correction
      // can change "to". Anchor the reach to the actual final sample.
      to.fromArray(path[path.length-1].p).setY(0);
      const gap = home.distanceTo(to), stand = gap > 1e-3 ? home.clone().lerp(to, Math.max(0, gap - (dive ? 1.5 : 0.25)) / gap) : home;
      const single = dive && gap > 4 ? (u[0]*(to.z-home.z)-u[2]*(to.x-home.x)>0 ? 'L' : 'R') : null;
      chase(f, stand, {catchT: tl, single, target: new T.Vector3(...path[path.length - 1].p), dive: dive ? {t: tl - 0.25, up: tl + 0.9} : null});
      if (tl > 1.5) cheer(0.6, 0.45, 1.5, 'rise');           // as for a six: the crowd does not know yet either
      cheer(tl, 1, 2.8);
      say(`CAUGHT${e.fielder ? ' · ' + String(e.fielder).split(/\s+/).pop() : ''}`, '#ff5d5d', tl); P.path = path; P.end = tl + (dive ? 1.65 : 0.9); return P;
    }
    // the runs: along the ground (or lofted into the deep), to a gap for a boundary, to a fielder otherwise
    const ropeAt = a => boundary.toRope(C, a, h);
    const gap = (a0, span) => {
      let best = a0, bd = -1;
      for (let k = -5; k <= 5; k++) {
        const a = a0 + k * span / 5;
        const dd = Math.min(...S.field.filter(f => f.deep).map(f => angDist(a, fieldAngle(f.home))), 99);
        if (dd > bd + 4) { bd = dd; best = a; }
      }
      return best;
    };
    // byes and leg byes, off a no-ball too: how many they ran, or four to the rope (then ran is 0)
    const bye = e.extra === 'b' || e.extra === 'lb' ? e.extra : nb && e.byes ? e.bye_kind : '', nBye = nb ? e.byes : e.extra_runs;
    const byeText = bye && `${nBye} ${bye === 'lb' ? 'LEG BYE' : 'BYE'}${nBye > 1 ? 'S' : ''}`;
    const four = e.runs === 4 || (bye && !w && nBye === 4 && !e.ran), runs = bye ? (e.ran || 0) : e.runs;
    if (e.runs === 6) {
      const a = ang, dist = ropeAt(a) + 6 + 10 * Math.max(0, sh.q);
      const s = BP.airShot(C, a, h, dist, 38, BP.RADIUS, dec);
      P.path = s.path.filter(x => x.t < 6);
      const near = byAngle(a, true), u = BP.dir(a, h), R = ropeAt(a) - 1;
      if (near) chase(near, new T.Vector3(C[0] + u[0] * R, 0, C[2] + u[2] * R), {t0: 0.1});
      const over = P.path.findIndex(x => !boundary.inside(x.p)), tOver = over > 0 ? P.path[over].t : endT();
      cheer(0.6, 0.45, 1.5, 'rise'); cheer(tOver, 0.95, 3);
      P.onSay = () => { S.shake = {t: 0, dur: 0.3, amp: 0.05}; };
      say('SIX', '#3ee08f', tOver); P.end = Math.min(5, Math.max(endT(), tOver + 0.6)); return P;
    }
    const Fs = fielders(bye !== 'b');                  // a bye: the keeper missed it
    const base = bye === 'lb' ? -150 : bye === 'b' ? 175 : ang;
    if (four) {
      // along the ground: the hardest-looking angle near the aim that no fielder (nor his dive) reaches before the rope
      if (sh.intent !== 'loft' || edged || bye) {
        const want = 24 + 10 * Math.max(0, sh.q);
        const best = search(base, [20, 23, 26, 30, 34, 38, 42], c =>
          c.got || boundary.inside(c.pth.at(-1).p) ? null : Math.abs(c.s - want), Fs, 44, [4]);
        if (best) {
          const full = aim(roll(best.s, 4), best.a), cross = full.findIndex(x => !boundary.inside(x.p));
          P.path = full.slice(0, cross > 0 ? Math.min(full.length, cross + 40) : full.length);
          chaseMiss(P.path, Fs);
          const tx = cross > 0 ? full[cross].t : P.path[P.path.length - 1].t;
          cheer(tx, 0.6, 2.2);
          say(byeText || 'FOUR', '#58a6ff', tx); P.end = P.path[P.path.length - 1].t + 0.4; return P;
        }
      }
      const a = gap(base, 14), R = ropeAt(a);              // a gap near where the person aimed
      let s = sh.intent === 'loft' && !bye ? BP.airShot(C, a, h, R * 0.82, 26, BP.RADIUS, dec) : BP.groundShot(C, a, h, R + 22, 4, dec);
      if(boundary.inside(s.path.at(-1).p))s=BP.groundShot(C,a,h,R+10,12,dec);
      const cross = s.path.findIndex(x => BP.flat(x.p, C) >= R + 2);
      P.path = s.path.slice(0, cross > 0 ? cross : s.path.length);
      chaseMiss(P.path, Fs);
      cheer(P.path[P.path.length - 1].t - 0.2, 0.6, 2.2);
      say(byeText || 'FOUR', '#58a6ff', endT() - 0.1); P.end = P.path[P.path.length - 1].t + 0.3; return P;
    }
    const SPEEDS = [7, 8.5, 10, 12, 14.5, 17, 20, 23.5, 27, 31];
    const THREE_SPEEDS = [13, 14, 15, 16, 17, 18, 19, 20, 21.5, 23, 25];      // dying before the rope
    if (w === 'run_out') {
      // they go for run ran + 1, starting 0.15-0.9 s after the hit (a late call is a hesitant start); the batter
      // who is out is short of his ground when the throw hits: about 1.3 m for a close one, up to 6 m for a bad call
      const i = e.ran || 0, strikerToFar = i % 2 === 0, outStriker = e.out_end === 'striker';
      const endZ = outStriker === strikerToFar ? -BP.PITCH_LEN : 0, close = BP.runTime(RUN - 1.3, BP.BATTER);
      const startOf = c => {
        const tR = backTo(c.got.x, c.got.hit, endZ, true).tR, ts = clamp(tR - close - i * (leg + TURN), 0.15, 0.9);
        return {ts, short: RUN - BP.runDist(tR - ts - i * (leg + TURN), BP.BATTER)};
      };
      // nothing may fit: then the throw that comes nearest to it, a little early, and he holds the ball for the rest
      const need = 0.15 + i * (leg + TURN) + BP.runTime(RUN - 5, BP.BATTER);
      let near = null;
      const fits = c => {
        if (!c.got || Math.hypot(c.got.hit.p[0], c.got.hit.p[2] - endZ) > (i ? 75 : 35)) return null;   // the first run: from the ring
        const {ts, short} = startOf(c);
        if (!c.got.hit.dive) {
          const wait = need - backTo(c.got.x, c.got.hit, endZ, true).tR;
          if (wait > 0 && (!near || wait < near.wait - 0.05)                            // (as good, the one nearer his aim)
            && (c.el < 6 || !catchable(c.pth, trial(c.s, c.el).tb, Fs))) near = {...c, wait};
        }
        return short >= 0.4 && short <= 6 ? Math.abs(short - 1.3) / 3 + Math.abs(ts - 0.35) : null;
      };
      let best = search(base, i > 1 ? THREE_SPEEDS : SPEEDS, fits, Fs, i > 1 ? 64 : 44), wait = 0;
      // still a long wait (a fine edge goes straight to the keeper): a wider look, for a man with further to run
      if (!best && (!near || near.wait > 0.8)) best = search(base, i ? THREE_SPEEDS : SPEEDS, fits, Fs, 116, els, i > 1 ? 64 : 44);
      if (!best && near) { best = near; wait = near.wait; }
      if (best) {
        if (S.field.includes(best.got.x.f)) named(best.got.x.f);
        const ts = wait ? 0.15 : startOf(best).ts, r = fieldIt(best, endZ, true, undefined, wait);
        P.events.push({t: r.tR, fn: knock(endZ === 0 ? S.near : S.far, 0.8)});
        runBetween(i + 1, ts, r.tR);
        say('RUN OUT', '#ff5d5d', r.tR); P.end = r.tR + 0.8; return P;
      }
    } else if (runs > 0) {
      // fielded late enough for the runs they ran and not one more: the throw comes back between run n being made
      // (less half a second: a close call) and run n + 1 (less 0.4 s: they would not risk it)
      // a third run is a long chase to the rope: a closer call, finer speeds and a wider search
      const n = Math.min(3, runs), lo = madeBy(n, 0.3) - (n === 3 ? 1.2 : 0.5), hi = madeBy(n + 1, 0.3) - 0.4, mid = (lo + hi) / 2;
      const endOf = c => (c.got.hit.p[2] < -14 && c.got.x.f !== S.bowlerF ? -BP.PITCH_LEN : 0);   // the nearer end, with someone there
      let late = null;                                      // nothing may fit: then the longest real chase, a little early
      const best = search(base, n === 3 ? THREE_SPEEDS : SPEEDS, c => {
        if (!c.got) return null;
        const r = backTo(c.got.x, c.got.hit, endOf(c), false);
        if (r.tR < lo && r.tR > (late ? late.tR : lo - 3) && (c.el < 6 || !catchable(c.pth, trial(c.s, c.el).tb, Fs))) late = {...c, tR: r.tR};
        return r.tR >= lo && r.tR <= hi ? Math.abs(r.tR - mid) : null;
      }, Fs, n === 3 ? 64 : 44) || late;
      if (best) {
        const r = fieldIt(best, endOf(best), false, r => (r.tR < lo + 0.35 ? 0 : hi + 0.15 - r.tR)), tr = runBetween(n, 0.3);
        say(byeText || `${runs} RUN${runs > 1 ? 'S' : ''}`, '#ffffff', tr);
        P.end = Math.min(14, Math.max(r.tR, tr) + 0.4); return P;
      }
    }
    if (w === 'run_out' || runs > 0) {                       // nothing fitted: the old way, a fielder put by the ball
      const a = base;
      const iOut = e.ran || 0;
      const frac = w === 'run_out' ? Math.min(.86,.35+.22*iOut) : {1: 0.36, 2: 0.66, 3: 0.86}[Math.min(3, runs)] || 0.36;
      const dist = ropeAt(a) * frac;
      const s = BP.groundShot(C, a, h, dist * 1.25, 4, dec);
      const stopAt = s.path.findIndex(x => BP.flat(x.p, C) >= dist);
      const hit = s.path.slice(0, stopAt > 0 ? stopAt : s.path.length);
      const end = hit[hit.length - 1], ep = new T.Vector3(...end.p).setY(0);
      P.fallback = 'chase';
      const f = nearestTo(ep) || S.field[0];
      const home = f.fig.g.position.clone().setY(0);
      const to = ep.clone().lerp(home,Math.min(1,0.5/Math.max(0.001,home.distanceTo(ep))));
      const outFar = (e.out_end === 'striker') === (iOut % 2 === 0);
      const target = w === 'run_out' && outFar ? [0, 0.5, -BP.PITCH_LEN] : w === 'run_out' ? [0, 0.5, 0] : [S.keeper.x, 0.9, Math.min(S.keeper.z, 1.2)];
      const aim = new T.Vector3(...target);
      const origin = throwOrigin(to,aim,f.fig.g.scale,f.fig);
      const tt = Math.max(0.5,Math.hypot(target[0]-end.p[0],target[2]-end.p[2])/26);
      // When the search cannot find a suitable intercept, the fielder
      // still has to wait until the completed runs have actually been made.
      // Hold the ball at the pickup, then play the same physical throw.
      const attemptTime = iOut*(leg+TURN)+BP.runTime(RUN-1.3,BP.BATTER);
      const release = w === 'run_out' ? Math.max(end.t+.35,.3+attemptTime-tt) : end.t+.35;
      const velocity = aim.clone().sub(origin).divideScalar(tt);
      velocity.y += 0.5*9.81*tt;
      const thr = BP.fly(origin.toArray(),velocity.toArray(),
        {roll:false,drag:false,stop:x=>x.t>=tt,maxT:tt+0.01});
      P.moves.push({f:f.fig,from:home,to,t0:0.15,t1:end.t,pickT:end.t,pickLow:true,
        target:new T.Vector3(...end.p),throwT:release,aim,look:'ball'});
      P.path = hit.concat(thr.map(x=>({...x,t:x.t+release})));
      if (w !== 'run_out') chase(S.keeperF,new T.Vector3(target[0]+0.22,0,target[2]+0.3),
        {t0:0.1,takeT:release+tt,target:aim});
      const tEnd = P.path[P.path.length - 1].t;
      if (w === 'run_out') {
        P.events.push({t: tEnd, fn: knock(outFar ? S.far : S.near, 0.8)});
        runBetween(iOut + 1, Math.max(.3,tEnd-attemptTime), tEnd);
        say('RUN OUT', '#ff5d5d', tEnd); P.end = tEnd + 0.5;
      } else {
        const tr = runBetween(e.ran || runs);
        say(byeText || `${runs} RUN${runs > 1 ? 'S' : ''}`, '#ffffff', tr);
        P.end = Math.min(14, Math.max(tEnd, tr) + 0.2);
      }
      return P;
    }
    // a dot ball: left, beaten, defended, or hit to a fielder who is on it before a run is on
    if (sh.intent === 'leave') { P.path = through(); P.still = true; say('LEFT ALONE', '#c9d1d9', Math.min(1, endT())); P.end = 1.5; return P; }
    if (missed) { P.path = through(); P.still = true; say('BEATEN', '#c9d1d9', Math.min(1, endT())); P.end = 1.5; return P; }
    // no run is on when it is gathered quickly and back before he would be halfway: the ball in his hands within
    // 1.6 s, and a keeper standing back only takes one that comes to him (he does not run 10 m in for it while the
    // batters stand and watch)
    if (sh.intent !== 'block') {
      const want = 9 + 12 * Math.max(0, sh.q), cap = madeBy(1, 0.3) - 1.4;
      const best = search(ang, [7, 9, 11, 13.5, 16, 19, 23], c => {
        if (!c.got || (c.got.x.f === S.keeperF && c.got.hit.d > 3)) return null;
        const r = backTo(c.got.x, c.got.hit, 0, false);
        return r.tG <= 1.6 && r.tR <= cap ? Math.abs(c.s - want) : null;
      }, Fs);
      if (best) {
        const r = fieldIt(best, best.got.hit.p[2] < -14 && best.got.x.f !== S.bowlerF ? -BP.PITCH_LEN : 0, false, () => 0.45);
        say('DOT BALL', '#c9d1d9', r.tG); P.end = Math.min(5, r.tR + 0.3); return P;
      }
    }
    if (sh.intent !== 'block') {
      // nothing fitted: straight at the ring fielder nearest the shot, who stops it where he stands
      P.fallback = 'ring';
      const f = byAngle(ang, false) || S.field[0], fp = f.fig.g.position, a = fieldAngle(fp), dist = Math.hypot(fp.x - C[0], fp.z - C[2]);
      // firm enough to be with him in about a second (a slow roller to a man 25 m away is a single)
      const s = BP.groundShot(C, a, h, Math.max(dist * 2.4, dist + 25), 4, dec), at = s.path.findIndex(x => BP.flat(x.p, C) >= dist - 0.5);
      const last = s.path[at > 0 ? at : s.path.length - 1], hit = {t: last.t, p: last.p, v: last.v, d: 0, dive: false};
      const r = fieldIt({path: s.path, got: {x: {...f.prof, x: fp.x, z: fp.z, f}, hit}}, 0, false, () => 0.45);
      say('DOT BALL', '#c9d1d9', r.tG); P.end = Math.min(5, r.tR + 0.3); return P;
    }
    const a = !edged ? d.ideal : ang;
    const s = BP.groundShot(C, a, h, 3 + 4 * Math.abs(Math.sin(d.tc * 31)), 4, dec);
    P.path = s.path.filter(x => x.t < 3);
    const ep = new T.Vector3(...P.path[P.path.length - 1].p).setY(0);
    const f = [...S.field.filter(x => !x.deep), S.bowlerF].reduce((m, x) => (!m || x.fig.g.position.distanceTo(ep) < m.fig.g.position.distanceTo(ep) ? x : m), null);
    if (f && f.fig.g.position.distanceTo(ep) < 25) {
      // he comes in for it, and if he is there before the next ball he picks it up
      const from = f.fig.g.position.clone().setY(0), gap = from.distanceTo(ep), to = ep.clone().lerp(from, Math.min(1, 0.5 / Math.max(0.01, gap)));
      const there = Math.max(0.35 + BP.runTime(Math.max(0, gap - 0.5), f.prof), P.path[P.path.length - 1].t);
      chase(f, to, {t0: 0.2, ...(there < 2.5 ? {pickT: there, pickLow: true, both: true, target: ep.clone().setY(P.path[P.path.length - 1].p[1])} : {})});
      if (there < 2.5) P.end = there + 0.5; else P.end = 0;
    }
    say('DEFENDED', '#c9d1d9', Math.min(1, endT())); P.end = Math.max(P.end, Math.min(2.6, P.path[P.path.length - 1].t + 0.5));
    return P;
  }

  /* hands the box back to the 2D view */
  function unmount() {
    requestId++;
    if (!S) return;
    intervalEnd();
    clearReview();
    SND.ambient(false); TALK.stop();
    showEnd();
    S.lastHk = null;
    if (S.onReview) S.onReview(null);
    cancelAnimationFrame(S.raf); S.flow.go('idle'); S.done = null; S.onShot = S.onBall = null;
    S.suspended = null;
    S.wrap.classList.remove('b3-rping', 'b3-trking');
    for (const el of S.wrap.querySelectorAll('.b3-rp,.b3-hk,.b3-panel,.b3-coach')) el.hidden = true;
    if (NETS) netsEnd(true);
    if (S.full) fillPage(false);
    if (S.wrap.parentNode) S.wrap.parentNode.removeChild(S.wrap);
  }
  /* the match's screen is left: out of full screen too */
  function leave() {
    if (S && S.st !== 'idle') { SND.ambient(false); TALK.stop(); }                  // (the next ball brings the crowd back)
    if (!FULL) return;
    if (S) { setFull(false); return; }
    FULL = false;
    if (document.fullscreenElement === document.documentElement) document.exitFullscreen().catch(() => {});
  }
  const isFull = () => !!(S && S.full && S.wrap.isConnected);
  const busy = () => !!S && !S.flow.is('idle', 'ready', 'track');
  const onKey = ev => !!(S && S.keys && S.keys(ev));
  const onAbort = fn => { if (S) S.onAbort = fn; };
  /* how long a bowled ball waits for the engine's answer (ms) and what it says meanwhile: two players, it waits
     for the other person to choose (the shot clock, or a minute) */
  const waitFor = (ms, note) => { if (S) { S.waitMax = ms; S.waitNote = note || ''; } };
  // (in the nets the match's next ball waits for him to leave them: the match's screen sets it again whenever it
  // redraws, and the Bowl button must go on bowling net balls, not the match's)
  const onNext = fn => { if (NETS) NETS.back.next = fn; else NEXT = fn; };
  if (/[?&]debug(&|=|$)/.test(location.search)) {            // for looking around from the console, and for driving it
    window.bat3d = () => S;
    window.bat3dPause = on => { S.paused = on; };                              // without animation frames (a hidden page gets none)
    window.bat3dRender = render;
    window.bat3dDetails = () => {
      details();
      for (const f of Object.values(S.figs)) if (f.g.visible) B3BODY.wear(f);
      placeScene();
    };
    window.bat3dStep = (ms = 16) => { const now = S.last + ms; const dt = Math.min(0.05, ms / 1000); S.last = now; advance(dt, now); render(); return S.st; };
    window.bat3dPlay = (intent, angle = 0) => played({intent, angle: angle * S.d.hand, at: S.last});
    window.bat3dTrack = (offered = true) => track(S.d, offered);
    window.bat3dFeet = k => setFeet(k);
    window.bat3dRain = (text = 'Rain: a test shower') => { S.demoWet=1; rainStart(text); };
    // the card and the shot of a moment made up on the spot (b3show.js: moments), or of a ball record
    window.bat3dShow = list => { S.flow.go('hold'); S.post = {...S.post, show: [].concat(list)}; S.last = performance.now(); return showStart(); };
    window.bat3dFlow = () => S && {st: S.st, bad: S.flow.bad.slice(), frameMs: S.frameMs, metrics: S.metrics, offset: timingOffset()};
    // the batter at time t (s from the ball's release) of the ball just played, as the replay shows it (the stroke
    // known from the start): for looking at a stroke frame by frame
    window.bat3dAt = (t, draw = true) => {
      const keep = [S.simT, S.postT, S.rp, S.batRun];
      S.rp = S.rp || {}; S.batRun = false;
      if (t < S.tcEff) { S.simT = t; S.flow.asIf('flight', batPose); } else { S.postT = t - S.tcEff; S.flow.asIf('post', batPose); }
      [S.simT, S.postT, S.rp, S.batRun] = keep;
      if (draw) render(); else S.figs.bat.g.updateMatrixWorld(true);
    };
  }

  /* the player creator's preview (creator.js): one player in a small scene of his own, dressed from an appearance
     record by the same person() as the match, turned by dragging. show(rec, o) dresses him again: o.team (the
     side's colours), o.gear ('bat': helmet, pads, gloves, bat and arm guard; 'field': a cap; 'head': bare-headed),
     o.view ('body' or 'head'). Resolves to null where WebGL or three.js is missing. */
  async function preview(box) {
    if (!supported()) return null;
    await load();
    if (!T) return null;
    const renderer = new T.WebGLRenderer({antialias: true});
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    box.appendChild(renderer.domElement);
    const scene = new T.Scene();
    scene.background = new T.Color('#cfe2f1');
    scene.add(new T.HemisphereLight('#dcecff', '#5d7a43', 1.3));
    const sun = new T.DirectionalLight('#fff4e0', 2.6);
    sun.position.set(-1.6, 3.2, 2.4); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, {left: -1.2, right: 1.2, top: 2.2, bottom: -0.2, near: 0.5, far: 8});
    const fill = new T.DirectionalLight('#cfe0ff', 0.6); fill.position.set(2, 1.5, -2);
    scene.add(sun, fill);
    const ground = new T.Mesh(new T.CircleGeometry(2.2, 48), mat('#6f9a4c', {roughness: 1}));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
    const camera = new T.PerspectiveCamera(28, 1, 0.05, 30);
    const turn = new T.Group(); scene.add(turn);
    let fig = null, bat = null, yaw = 0.35, view = 'body', H = 1.8;
    const size = () => {
      const w = box.clientWidth || 320, h = box.clientHeight || 420;
      renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    const draw = () => {
      if (!fig) return;
      turn.rotation.y = yaw;
      turn.updateMatrixWorld(true);
      const y = view === 'head' ? H * 0.93 : H * 0.52, d = view === 'head' ? 1.0 : 4.6;
      camera.position.set(0, y + (view === 'head' ? 0.02 : 0.25), d); camera.lookAt(0, y, 0);
      B3BODY.wear(fig);
      renderer.render(scene, camera);
    };
    let drag = null;
    const cv = renderer.domElement;
    // a sideways drag turns him; up and down still scrolls the page (on a phone the picture is a third of it)
    cv.style.touchAction = 'pan-y'; cv.style.cursor = 'grab';
    cv.addEventListener('pointerdown', e => { drag = e.clientX; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => { if (drag == null) return; yaw += (e.clientX - drag) * 0.012; drag = e.clientX; draw(); });
    for (const k of ['pointerup', 'pointercancel']) cv.addEventListener(k, () => { drag = null; });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { size(); draw(); }) : null;
    if (ro) ro.observe(box);
    size();
    function show(rec, o = {}) {
      if (fig) { turn.remove(fig.g); B3BODY.undress(fig); }
      if (bat) turn.remove(bat);
      view = o.view || view;
      const c = (typeof tcol === 'function' && o.team) ? tcol(o.team) : null;
      const shirt = (c && c.c) || '#1868ce', acc = c && c.a && c.a[0] === '#' ? c.a : undefined;
      const col = new T.Color(shirt), lum = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
      const helmet = lum > 0.35 && acc ? acc : '#' + col.clone().multiplyScalar(0.42).getHexString();
      const kit = {accent: acc, text: (c && c.f) || '#ffffff', short: c ? c.short : '', badge: c ? c.c : undefined, name: '', num: ''};
      const g = o.gear || 'bat', batting = g === 'bat';
      fig = person(shirt, {seed: o.seed || 'creator', look: rec, kit, legs: shirt, pads: batting, gloves: batting ? '#f4f4f4' : null,
        helmet: batting ? helmet : null, cap: g === 'field' ? shirt : null});
      turn.add(fig.g);
      fig.g.traverse(x => { if (x.isMesh) x.castShadow = true; });
      H = (rec && rec.height) || 1.8;
      // resting on the bat: its toe on the turf in front of him, both hands on the top of the handle
      B3BODY.stand(fig, {crouch: 0.05});
      if (batting) {
        bat = makeBat(rec && rec.gear && rec.gear.bat, rec && rec.gear && rec.gear.blade);
        const hs = fig.g.scale.x, top = new T.Vector3(0.05, 0.8 * hs, 0.34);
        placeBat(bat, top, new T.Vector3(-0.08, -1, 0.12));
        turn.add(bat);
        turn.updateMatrixWorld(true);
        const along = new T.Vector3(-0.08, -1, 0.12).normalize();
        B3BODY.stand(fig, {crouch: 0.05, handL: turn.localToWorld(top.clone().addScaledVector(along, 0.02)),
          handR: turn.localToWorld(top.clone().addScaledVector(along, 0.11))});
      } else bat = null;
      draw();
    }
    return {show, draw, turnTo(a) { yaw = a; draw(); }, dispose() { if (ro) ro.disconnect(); renderer.dispose(); cv.remove(); }};
  }

  return {supported, prepare, ready, bowl, practice, result, requestReview, onReview(fn) { if (S) S.onReview = fn; }, unmount, leave, isFull, meanwhile, setField, onField(fn) { ONFIELD = fn; if (S) mapLabel(); }, busy, onKey, onAbort, waitFor, onNext, makeDelivery, judge, meet, preview, watch};
})();
