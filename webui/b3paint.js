/* The view's painted textures, for the 3D view (bat3d.js): each draws a picture on a canvas from a seed and its
   arguments, and hands it to three.js as a texture; none touches the scene. The grass (its stripes and the blades'
   bump), the pitch by its character and wear, the day and night skies, a floodlight's glow, the struck ball's trail,
   the crowd, the wall under the stands, the boundary boards, the ball's leather, a shirt's name, number and badge,
   and the bat's stickers. three.js comes from init(T) once it has loaded (bat3d.js: load), the anisotropy from
   setAniso once the renderer knows it; the seeded randomness is B3BALL's (b3ball.js). */
'use strict';

const B3PAINT = (() => {
  let T = null, ANISO = 4;
  const init = three => { T = three; };
  const setAniso = a => { ANISO = a; };
  const aniso = () => ANISO;
  const {rng, D2R} = B3BALL;

  /* fine grain for the grass close to the camera (a bump map, repeated every 1.5 m): blades catch the light */
  function grassBump() {
    const t = canvasTex(256, 256, (g, w, h) => {
      const r = rng('blades'); g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 2600; i++) { const v = 90 + Math.floor(r() * 120); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * w, r() * h, 1, 2 + r() * 4); }
    }, {repeat: [1, 1]});
    t.colorSpace = T.NoColorSpace;
    return t;
  }
  function canvasTex(w, h, draw, o = {}) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace; t.anisotropy = ANISO;
    if (o.repeat) { t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(...o.repeat); }
    return t;
  }
  function speckle(g, w, h, amt, r) {               // per-pixel grain, so a surface is not a flat colour up close
    const im = g.getImageData(0, 0, w, h), px = im.data;
    for (let i = 0; i < px.length; i += 4) { const n = (r() - 0.5) * amt; px[i] += n; px[i + 1] += n; px[i + 2] += n * 0.6; }
    g.putImageData(im, 0, 0);
  }
  function blotches(g, w, h, n, size, cols, alpha, r) {
    for (let i = 0; i < n; i++) {
      const x = r() * w, y = r() * h, s = size * (0.4 + r());
      const gr = g.createRadialGradient(x, y, 0, x, y, s);
      gr.addColorStop(0, cols[Math.floor(r() * cols.length)]); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = alpha * (0.5 + r()); g.fillStyle = gr; g.fillRect(x - s, y - s, 2 * s, 2 * s);
    }
    g.globalAlpha = 1;
  }
  /* the outfield as on television: mown in bold stripes along the pitch (they run away from the batter's camera
     to the sightscreen) with fainter ones across, the square a shade paler, the fielding circle painted in white
     dashes (30 yards from each set of stumps, joined by straight lines), wear and grain. 2048 px over 158 m: about
     13 px a metre. The blades up close are a separate tiled bump map (grassBump). */
  function grassTex(R) {
    return canvasTex(2048, 2048, (g, w, h) => {
      const r = rng('grass'), px = w / (2 * R);              // canvas pixels per metre
      const cx = x => w / 2 + x * px, cz = z => h / 2 + (z - BP.CENTRE_Z) * px;   // canvas top = the bowler's end
      g.fillStyle = '#377d4c'; g.fillRect(0, 0, w, h);
      // Diagonal return passes of the mower. Paint the square separately
      // in pitch coordinates so its six spare wickets stay parallel to play.
      g.save(); g.translate(w/2, h/2); g.rotate(0.49);
      const band = 5.6 * px;
      for (let i = -18; i < 18; i++) {
        g.fillStyle = i % 2 ? '#e4ef9220' : '#0129180d';
        g.fillRect(i*band, -h, band, 2*h);
        g.fillStyle = i % 2 ? '#eee68714' : '#202e1508';
        g.fillRect(-w, i*band, 2*w, band);
      }
      g.restore();
      const shade = g.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2);
      shade.addColorStop(0, '#cec85b17'); shade.addColorStop(0.73, '#efde7b07'); shade.addColorStop(1, '#09223766');
      g.fillStyle = shade; g.fillRect(0,0,w,h);
      g.fillStyle = '#849946a8'; g.fillRect(cx(-11.6), h/2-13*px, 23.2*px, 26*px);
      const strips = ['#72904c','#a7a368','#829450',null,'#ada16b','#81944a','#73904b'];
      strips.forEach((color,i) => {
        if (!color) return;
        const x = cx((i-3)*3.05), y = h/2-12*px, d = 1.525*px;
        g.fillStyle = color; g.fillRect(x-d,y,2*d,24*px);
        for (let j=0; j<1400; j++) {
          g.fillStyle = r()<0.55 ? '#36462118' : '#f9d9971d';
          g.fillRect(x+(r()*2-1)*d,y+r()*23.8*px,r()*2,1+r()*5);
        }
        if (i===1 || i===4) for (const sign of [-1,1]) {
          const z = h/2+sign*BP.PITCH_LEN/2*px;
          g.fillStyle = '#fbedd03d';
          g.fillRect(x-d,z-sign*BP.CREASE*px,2*d,0.8);
          for (const side of [-1,1]) g.fillRect(x+side*1.32*px,z-1.2*px,0.7,2.4*px);
          for(let j=0;j<140;j++){
            g.fillStyle = '#77512720';
            g.fillRect(x+(r()-0.5)*px,z-sign*(0.6+r())*px,1,2);
          }
        }
      });
      blotches(g,w,h,2200,32,['#96ac4e55','#29452a55'],0.18,r);
      // the fielding circle: 27.43 m from each middle stump, the two halves joined; a dash every 2 m
      const C = 27.43, zA = 0, zB = -BP.PITCH_LEN, pts = [];
      for (let a = -90; a <= 90; a += 4.2) pts.push([C * Math.sin(a * D2R), zA + C * Math.cos(a * D2R)]);
      for (let z = zA - 2; z > zB; z -= 2) pts.push([C, z], [-C, z]);
      for (let a = 90; a <= 270; a += 4.2) pts.push([C * Math.sin(a * D2R), zB + C * Math.cos(a * D2R)]);
      g.fillStyle = 'rgba(250,250,245,0.85)';
      for (const [x, z] of pts) { g.beginPath(); g.arc(cx(x), cz(z), 0.32 * px, 0, Math.PI * 2); g.fill(); }
      speckle(g, w, h, 18, r);
    });
  }
  /* the pitch, 3.05 m x 24 m: tan with grain, a grassier edge, cracks, and the scuffed areas where the batter
     takes guard and the bowler lands. Its look follows its character (ballphys.js: ground): green with grass, pale
     and cracked when dry, darker when slow; more cracks and scuffs as it wears. */
  const PITCH_LOOK = {
    good: {mid: '#bd9e6b', side: '#b49c62', grass: 0.35, cracks: 26},
    flat: {mid: '#dac792', side: '#cdb984', grass: 0.25, cracks: 14},
    hard: {mid: '#cdb27b', side: '#c0a670', grass: 0.3, cracks: 22},
    green: {mid: '#b3b779', side: '#a6ad6e', grass: 0.9, cracks: 8},
    dry: {mid: '#e0cf9f', side: '#d4c08e', grass: 0.12, cracks: 70},
    slow: {mid: '#bea777', side: '#b39c6c', grass: 0.3, cracks: 34},
  };
  function pitchTex(kind = 'good', wear = 0) {
    const L = PITCH_LOOK[kind] || PITCH_LOOK.good;
    return canvasTex(256, 2048, (g, w, h) => {
      const r = rng('pitch|' + kind), px = w / 3.05, py = h / 24;
      const cx = x => w / 2 + x * px, cz = z => (12 - (BP.CENTRE_Z - z)) * py;
      const lg = g.createLinearGradient(0, 0, w, 0);
      lg.addColorStop(0, '#90924f'); lg.addColorStop(0.12, L.side); lg.addColorStop(0.5, L.mid); lg.addColorStop(0.88, L.side); lg.addColorStop(1, '#90924f');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
      blotches(g, w, h, 260, 16, ['rgba(120,100,60,0.5)', 'rgba(235,225,190,0.5)', `rgba(110,150,70,${L.grass})`], 0.22, r);
      if (L.grass > 0.5) blotches(g, w, h, 500, 9, ['rgba(90,140,60,0.55)', 'rgba(120,160,80,0.5)'], 0.3, r);       // a green top
      // Fine longitudinal stubble and a feathered, less rolled edge.
      for (let i=0; i<24000; i++) {
        const x = r()*w, y = r()*h, edge = Math.pow(Math.abs(2*x/w-1), 5);
        g.fillStyle = r() < edge + L.grass*0.45 ? '#4a612740' : r()<0.48 ? '#71532925' : '#f8ebc33a';
        g.fillRect(x,y,0.5+r(),1+r()*5);
      }
      const scuff = (x, z, sx, sz, n) => {
        for (let i = 0; i < n; i++) {
          const X = cx(x + (r()+r()-1)*sx*0.62), Z = cz(z + (r()+r()-1)*sz*0.68);
          const a = (r()-0.5)*1.4;
          g.save(); g.translate(X,Z); g.rotate(a);
          g.fillStyle = r()<0.72 ? '#60432541' : '#fff1c74d';
          for (let j=0; j<5; j++) g.fillRect(r()*6,r()*8,0.7+r()*1.3,1+r()*8);
          g.restore();
        }
      };
      const n = 1 + 1.5 * wear;
      scuff(0, -1.1, 0.9, 0.7, 120 * n); scuff(0, -BP.PITCH_LEN + 1.1, 0.9, 0.7, 120 * n);        // guard marks
      scuff(-0.45, -BP.PITCH_LEN + 2.2, 0.5, 1.6, 90 * n); scuff(0.45, -2.2, 0.5, 1.6, 90 * n);      // bowlers' landing
      if (wear > 0.3) { scuff(0.75, -3.2, 0.6, 1.8, 140 * wear); scuff(-0.75, -BP.PITCH_LEN + 3.2, 0.6, 1.8, 140 * wear); }   // the rough
      g.lineWidth = 1;
      g.strokeStyle = kind === 'dry' ? 'rgba(85,65,40,0.45)' : 'rgba(95,75,45,0.35)';
      for (let i = 0; i < L.cracks * (1 + wear); i++) {
        let x = w * (0.2 + 0.6 * r()), y = r() * h, a = (r() - 0.5) * 1.2; g.beginPath(); g.moveTo(x, y);
        for (let k = 0; k < 5; k++) { a += (r() - 0.5) * 0.7; x += Math.sin(a) * 9; y += Math.cos(a) * 9; g.lineTo(x, y); }
        g.stroke();
      }
      speckle(g, w, h, 41, r);
    });
  }
  /* the sky: zenith blue to a pale horizon, soft clouds (an equirectangular map on a big sphere) */
  function skyTex() {
    return canvasTex(1024, 512, (g, w, h) => {
      const lg = g.createLinearGradient(0, 0, 0, h);
      lg.addColorStop(0, '#2f6db8'); lg.addColorStop(0.32, '#6fa4d8'); lg.addColorStop(0.49, '#d3e6f4'); lg.addColorStop(1, '#d3e6f4');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
      const r = rng('sky');
      for (let c = 0; c < 26; c++) {
        const x0 = r() * w, y0 = h * (0.2 + r() * 0.24), n = 5 + Math.floor(r() * 7);
        for (let i = 0; i < n; i++) {
          const x = x0 + (r() - 0.5) * 90, y = y0 + (r() - 0.5) * 14, s = 14 + r() * 26;
          const gr = g.createRadialGradient(x, y, 0, x, y, s);
          gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = gr; g.fillRect(x - s, y - s, 2 * s, 2 * s);
        }
      }
    });
  }
  /* the night sky: near black overhead, a glow low down where the city and the floodlights light the haze (the
     stars are points, nightStars: on the sky's texture they would be blurred blobs) */
  function skyNightTex() {
    return canvasTex(1024, 512, (g, w, h) => {
      const lg = g.createLinearGradient(0, 0, 0, h);
      lg.addColorStop(0, '#020309'); lg.addColorStop(0.3, '#050a1a'); lg.addColorStop(0.43, '#182e56'); lg.addColorStop(0.49, '#525d82'); lg.addColorStop(1, '#525d82');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
    });
  }
  /* a soft round glow (a floodlight's bank of lamps seen through the haze) */
  function glowTex() {
    return canvasTex(128, 128, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,250,1)'); gr.addColorStop(0.12, 'rgba(255,250,230,0.9)'); gr.addColorStop(0.35, 'rgba(255,240,200,0.28)'); gr.addColorStop(1, 'rgba(255,235,190,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
  }
  /* across the trail: a white-hot core, a warm glow, soft edges (the ribbon's v runs 0 to 1 across it) */
  function trailTex() {
    const t = canvasTex(4, 64, (g, w, h) => {
      const lg = g.createLinearGradient(0, 0, 0, h);
      const st = [[0, 'rgba(255,120,20,0)'], [0.14, 'rgba(255,130,25,0.3)'], [0.32, 'rgba(255,170,50,0.8)'], [0.43, 'rgba(255,235,170,1)'], [0.5, 'rgba(255,255,255,1)']];
      for (const [o, c] of st) { lg.addColorStop(o, c); lg.addColorStop(1 - o, c); }
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
    });
    t.anisotropy = 1;
    return t;
  }
  /* rows of spectators: seats, then people in a spread of shirt colours, each drawn as a person, not a block (seen
     close up in the replays and the TV camera): rounded shoulders lit from above and shaded below, a head with
     hair, now and then a cap, a sun hat or a child, some with an arm or both raised, an empty seat now and then.
     True to size on the stands (12 repeats round the ground: about 44 px a metre across, 21 down the slope), so
     each person is drawn in a frame squashed to half height; rows of 0.85 m, the heads over the row behind (drawn
     back to front). */
  function crowdTex() {
    return canvasTex(2048, 512, (g, w, h) => {
      const r = rng('crowd'), rows = 28, rh = h / rows, sy = 0.5;
      const shirts = ['#9c4a4a', '#b89a52', '#3d5f99', '#c9c9c4', '#4f8a58', '#6f5690', '#b57240', '#2b2f3a', '#3f8794', '#2f3a52', '#c9c9c4', '#2b2f3a',
        '#d8d2c0', '#a33b5c', '#e0a33a', '#1f6f8b'];
      const skins = ['#e2b896', '#c99470', '#a5714c', '#7d4e33', '#563622'], hairs = ['#1b1612', '#2b211a', '#4a3524', '#6b6058', '#120f0d', '#8a6a44'];
      const aisle = 512, aw = 36;
      const shade = (c, k) => { const v = new T.Color(c); v.multiplyScalar(k); return '#' + v.getHexString(); }, grads = {};
      for (let row = 0; row < rows; row++) {
        const y = row * rh;
        g.fillStyle = row % 2 ? '#2f3642' : '#2b313c'; g.fillRect(0, y, w, rh);
        g.fillStyle = '#20252d'; g.fillRect(0, y + rh - 2, w, 2);
      }
      for (let row = 0; row < rows; row++) {
        const base = ((row + 1) * rh - 2) / sy;                           // the row's front edge, in the squashed frame
        g.setTransform(1, 0, 0, sy, 0, 0);
        for (let x = 4 + r() * 10; x < w; x += 21 + r() * 7) {
          if (x % aisle < aw + 10) continue;                                 // the steps
          if (r() < 0.13) { g.fillStyle = '#3c4452'; g.fillRect(x, base - 16, 18, 14); continue; }   // an empty seat
          const kid = r() < 0.08, s = kid ? 0.72 : 0.9 + 0.2 * r(), bw = 20 * s, cx = x + 10, top = base - 24 * s;
          const sh = shirts[Math.floor(r() * shirts.length)], sk = skins[Math.floor(r() * skins.length)];
          const up = r() < 0.07 ? (r() < 0.5 ? 2 : 1) : 0;                   // an arm or both raised
          if (up) {
            g.strokeStyle = sh; g.lineWidth = 5 * s; g.lineCap = 'round';
            for (const k of up === 2 ? [1, -1] : [1]) {
              g.beginPath(); g.moveTo(cx + k * bw * 0.38, top + 4); g.lineTo(cx + k * bw * 0.62, top - 22 * s); g.stroke();
              g.fillStyle = sk; g.beginPath(); g.arc(cx + k * bw * 0.62, top - 24 * s, 2.8 * s, 0, Math.PI * 2); g.fill();
            }
          }
          // the body: rounded shoulders, lighter on top, darker into the seat
          const gk = row + sh;                                               // (one gradient per row and colour)
          if (!grads[gk]) { const gr = g.createLinearGradient(0, base - 24, 0, base); gr.addColorStop(0, shade(sh, 1.15)); gr.addColorStop(0.45, sh); gr.addColorStop(1, shade(sh, 0.5)); grads[gk] = gr; }
          g.fillStyle = grads[gk]; g.beginPath();
          g.moveTo(cx - bw / 2, base); g.lineTo(cx - bw / 2, top + 6 * s);
          g.quadraticCurveTo(cx - bw / 2, top, cx - bw / 4, top); g.lineTo(cx + bw / 4, top);
          g.quadraticCurveTo(cx + bw / 2, top, cx + bw / 2, top + 6 * s); g.lineTo(cx + bw / 2, base); g.closePath(); g.fill();
          // the head and hair (or a cap, or a sun hat), the side of the face away from the light shaded
          const hr = 6.2 * s, hy = top - hr * 0.9;
          g.fillStyle = sk; g.beginPath(); g.arc(cx, hy, hr, 0, Math.PI * 2); g.fill();
          g.fillStyle = 'rgba(0,0,0,0.12)'; g.beginPath(); g.arc(cx, hy, hr, -Math.PI * 0.35, Math.PI * 0.65); g.fill();
          const hat = r();
          if (hat < 0.12) { g.fillStyle = shirts[Math.floor(r() * shirts.length)]; g.beginPath(); g.arc(cx, hy - hr * 0.15, hr * 1.04, Math.PI, 0); g.fill(); g.fillRect(cx - hr, hy - hr * 0.25, hr * 2.5, 2.4); }
          else if (hat < 0.17) { g.fillStyle = '#e8e2cf'; g.fillRect(cx - hr * 1.7, hy - hr * 0.4, hr * 3.4, 2.6); g.beginPath(); g.arc(cx, hy - hr * 0.35, hr * 0.95, Math.PI, 0); g.fill(); }
          else { g.fillStyle = hairs[Math.floor(r() * hairs.length)]; g.beginPath(); g.arc(cx, hy, hr * 1.04, Math.PI * 1.12, Math.PI * 1.88); g.fill(); }   // a cap of hair over the top
        }
        g.setTransform(1, 0, 0, 1, 0, 0);
      }
      for (let x = 0; x < w; x += aisle) { g.fillStyle = '#6d737c'; g.fillRect(x, 0, aw, h); g.fillStyle = 'rgba(0,0,0,0.25)'; for (let y = 0; y < h; y += rh / 2) g.fillRect(x, y, aw, 2); }
      speckle(g, w, h, 14, r);
    }, {repeat: [12, 1]});
  }
  /* the wall under the stands, one 32 m stretch (repeated round the ground). The lathe's three points make the
     texture's lower half the wall's face (2.2 m) and its upper half the walkway on top (1.5 m deep). The face:
     painted panels 2 m wide with their seams, darker and scuffed at the foot, a steel rail along the top with its
     posts, and a gate into the stand; the walkway: concrete with its joints, and the shade of the front row's step. */
  function wallTex() {
    return canvasTex(2048, 256, (g, w, h) => {
      const r = rng('wall'), px = w / 32, top = h / 2;            // 64 px a metre round; the face is rows top..h
      // the walkway
      g.fillStyle = '#9a9fa6'; g.fillRect(0, 0, w, top);
      g.fillStyle = 'rgba(0,0,0,0.10)'; for (let x = 0; x < w; x += px * 3) g.fillRect(x, 0, 2, top);
      const sh = g.createLinearGradient(0, 0, 0, top * 0.5); sh.addColorStop(0, 'rgba(0,0,0,0.35)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = sh; g.fillRect(0, 0, w, top * 0.5);
      // the face: paint, darker towards the foot (splashes, the mower), the panels' seams
      const fh = h - top, paint = g.createLinearGradient(0, top, 0, h);
      paint.addColorStop(0, '#3c5f6b'); paint.addColorStop(0.75, '#34525d'); paint.addColorStop(1, '#2a3f46');
      g.fillStyle = paint; g.fillRect(0, top, w, fh);
      for (let x = 0; x < w; x += px * 2) { g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x, top, 2, fh); g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(x + 2, top, 1, fh); }
      for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(20,30,25,${0.05 + r() * 0.08})`; g.fillRect(r() * w, h - r() * r() * fh * 0.5, 2 + r() * 4, 1 + r() * 2); }
      // a gate (1.6 m wide, 1.9 m high): the dark way in, its frame
      const gx = w * 0.62, gw = px * 1.6, gh = fh * 1.9 / 2.2;
      g.fillStyle = '#9aa2a8'; g.fillRect(gx - 4, h - gh - 4, gw + 8, gh + 4);
      const dark = g.createLinearGradient(0, h - gh, 0, h); dark.addColorStop(0, '#0f1416'); dark.addColorStop(1, '#1d2427');
      g.fillStyle = dark; g.fillRect(gx, h - gh, gw, gh);
      g.fillStyle = 'rgba(200,210,215,0.35)'; for (let x = gx + 6; x < gx + gw; x += 10) g.fillRect(x, h - gh, 2, gh);   // its bars
      // the rail along the top (1.1 m above the walkway it guards is the walkway's; this is its foot and posts, seen
      // from the field): a light band at the top of the face, posts every 2 m
      g.fillStyle = '#c9ced3'; g.fillRect(0, top, w, 5); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, top + 5, w, 2);
      g.fillStyle = '#b9bfc5'; for (let x = px; x < w; x += px * 2) g.fillRect(x - 2, top, 4, fh * 0.18);
      speckle(g, w, h, 10, r);
    });
  }
  /* the boundary boards: coloured panels with made-up words (no real sponsors) */
  function boardTex() {
    return canvasTex(1024, 64, (g, w, h) => {
      const panels = [['#092b41','#ffe4a6','MERIDIAN'], ['#00706b','#f4faf8','CRICKET CLUB'],
        ['#162e57','#a3ecff','LIMITED OVERS'], ['#ac412e','#fff6c8','PLAY SHOTS']];
      const pw = w / panels.length;
      panels.forEach(([bg, fg, txt], i) => {
        g.fillStyle = bg; g.fillRect(i * pw, 0, pw, h);
        g.fillStyle = fg; g.font = 'bold 34px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(txt, i * pw + pw / 2, h / 2 + 2, pw - 16);
      });
    });
  }
  /* the ball (Law 4: 22.4 to 22.9 cm round; drawn 1.9 times that, to be followed in flight): red for a Test, pink
     for one under lights, white for the one-day and T20 games. The leather in four quarters: the main seam raised
     round its middle with six rows of stitches, three each side; a quarter seam across each half, the two turned a
     quarter of the way round from each other; a maker's stamp in gold leaf. It wears with the overs: the lacquer
     goes, it darkens and scuffs, and one side is kept shiny (the bowlers polish it). Pictures round the sphere's
     longitude (x) and down from its pole (y): the colour, the relief and the roughness. */
  const BALL_KINDS = {
    red: {leather: [158, 24, 30], old: [100, 40, 34], thread: '#f1ead6', scuff: 'rgba(205,150,130,A)'},
    white: {leather: [247, 245, 238], old: [212, 204, 188], thread: '#c9c4b6', scuff: 'rgba(120,105,85,A)'},
    pink: {leather: [238, 96, 156], old: [186, 104, 136], thread: '#1d1d1d', scuff: 'rgba(120,60,80,A)'},
  };
  function ballTex(kind = 'white', wear = 0) {
    const K = BALL_KINDS[kind] || BALL_KINDS.white, W = 1024, H = 512, sy = H / 2;
    const col = K.leather.map((c, i) => Math.round(c + (K.old[i] - c) * Math.min(1, wear * 0.85)));
    const rgb = a => `rgba(${col[0]},${col[1]},${col[2]},${a})`;
    const marks = rng(`ball${kind}`);
    const scuffs = Array.from({length: Math.round(140 * wear)}, () => [marks() * W, sy + (marks() - 0.5) * H * 0.9, 3 + marks() * 12, marks(), marks()]);
    const stitches = (g, colour, raised) => {               // three rows each side of the seam, short slanting stitches
      for (const side of [-1, 1]) for (const [d, len] of [[7, 9], [17, 10], [27, 10]]) {
        g.strokeStyle = colour; g.lineWidth = raised ? 3 : 2.2;
        for (let x = (d * 3) % 20; x < W; x += 20) { g.beginPath(); g.moveTo(x, sy + side * (d - 3)); g.lineTo(x + 6, sy + side * (d + len - 6)); g.stroke(); }
      }
    };
    const quarter = (g, colour, lw) => {                     // the quarter seams: across the top half here, the other half turned
      g.strokeStyle = colour; g.lineWidth = lw;
      for (const [x, y0, y1] of [[0, 0, sy - 40], [W / 2, 0, sy - 40], [W / 4, sy + 40, H], [3 * W / 4, sy + 40, H]]) {
        g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke();
      }
    };
    const map = canvasTex(W, H, (g) => {
      g.fillStyle = rgb(1); g.fillRect(0, 0, W, H);
      for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(0,0,0,${0.025 + marks() * 0.03})`; g.fillRect(marks() * W, marks() * H, 2, 2); }   // the leather's grain
      quarter(g, 'rgba(0,0,0,0.28)', 2);
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, sy - 3, W, 6);                   // the seam's join
      stitches(g, K.thread, false);
      if (wear < 0.95) {                                    // the maker's stamp: gold leaf, an oval with a crest, worn off with the ball
        g.save(); g.globalAlpha = 1 - wear; g.translate(W * 0.375, H * 0.3); g.scale(1.25, 1);
        g.strokeStyle = '#d8b04a'; g.lineWidth = 3; g.beginPath(); g.ellipse(0, 0, 34, 24, 0, 0, 2 * Math.PI); g.stroke();
        g.fillStyle = '#d8b04a'; for (let k = -2; k <= 2; k++) { g.beginPath(); g.arc(k * 9, -4 - (2 - Math.abs(k)) * 3, 3, 0, 2 * Math.PI); g.fill(); }
        g.fillRect(-20, 6, 40, 3); g.fillRect(-14, 12, 28, 2);
        g.restore();
      }
      for (const [x, y, r, a, b] of scuffs) { g.fillStyle = K.scuff.replace('A', (0.06 + a * 0.18).toFixed(2)); g.beginPath(); g.ellipse(x, y, r, r * (0.3 + b * 0.5), b * 3, 0, 2 * Math.PI); g.fill(); }
    });
    const bump = canvasTex(W, H, (g) => {
      g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 4000; i++) { const v = 118 + Math.floor(marks() * 20); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(marks() * W, marks() * H, 2, 2); }
      g.fillStyle = '#9a9a9a'; g.fillRect(0, sy - 34, W, 68);            // the seam stands proud
      g.fillStyle = '#4a4a4a'; g.fillRect(0, sy - 3, W, 6);              // with the join sunk in it
      stitches(g, '#dcdcdc', true);
      quarter(g, '#666666', 3);
    });
    bump.colorSpace = T.NoColorSpace;
    const rough = canvasTex(W, H, (g) => {                   // lacquered when new; one side kept shiny as it wears
      const v = x => Math.round(255 * x);
      g.fillStyle = `rgb(${v(0.28 + 0.25 * wear)},${v(0.28 + 0.25 * wear)},0)`; g.fillRect(0, 0, W / 2, H);
      g.fillStyle = `rgb(${v(0.28 + 0.55 * wear)},${v(0.28 + 0.55 * wear)},0)`; g.fillRect(W / 2, 0, W / 2, H);
      for (const [x, y, r, , b] of scuffs) { g.fillStyle = 'rgb(230,230,0)'; g.beginPath(); g.ellipse(x, y, r, r * (0.3 + b * 0.5), b * 3, 0, 2 * Math.PI); g.fill(); }
    });
    rough.colorSpace = T.NoColorSpace;
    return {map, bump, rough, emissive: new T.Color(`rgb(${col.map(c => Math.round(c * 0.16)).join(',')})`)};
  }
  const KIT_TEX = {};
  /* the back (left half: the name over the number) and the chest badge (right half: the team's short name in a
     shield), alpha only where something is drawn */
  function kitTex(name, num, short, fg, bg) {
    const k = [name, num, short, fg, bg].join('|');
    if (KIT_TEX[k]) return KIT_TEX[k];
    const t = canvasTex(256, 128, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (name) { g.font = `bold ${name.length > 9 ? 13 : 16}px Arial, sans-serif`; g.fillText(name.toUpperCase(), w / 4, 13); }
      if (num) { g.font = 'bold 82px Arial Black, Arial, sans-serif'; g.fillText(String(num), w / 4, 76); }
      if (short) {
        const cx = w * 0.75, cy = h / 2;
        g.beginPath(); g.moveTo(cx - 40, cy - 44); g.lineTo(cx + 40, cy - 44); g.lineTo(cx + 40, cy + 6); g.quadraticCurveTo(cx + 36, cy + 34, cx, cy + 50);
        g.quadraticCurveTo(cx - 36, cy + 34, cx - 40, cy + 6); g.closePath();
        g.fillStyle = bg; g.fill(); g.lineWidth = 6; g.strokeStyle = fg; g.stroke();
        g.fillStyle = fg; g.font = `bold ${short.length > 3 ? 22 : 28}px Arial, sans-serif`; g.fillText(short, cx, cy - 4);
      }
    });
    return (KIT_TEX[k] = t);
  }
  /* the blade's face: willow with its grain running down the bat, a darker edge, and a maker's stickers (no real
     maker's: a band of colour at the shoulder and a panel down the middle). The blade's shape gives its UVs in
     metres (x -0.054 to 0.054, y -0.75 at the toe to -0.18), mapped onto the picture by repeat and offset. */
  /* the bats' designs (the record's gear.bat: engine/look.py GEAR): the stickers' panel and accent, and the grip;
     plain is bare willow with only a maker's band at the shoulder. An id the view does not know is std. */
  const BATS = {std: ['#141820', '#d23a3a', '#1d1f24'], navy: ['#1b2d5c', '#e8b923', '#1b2d5c'], green: ['#0f4d2e', '#9bd23a', '#16351f'],
    red: ['#a3161a', '#141820', '#8a1418'], gold: ['#14130f', '#d4a72c', '#2a2a2a'], plain: ['#3a2c1e', '#b0262a', '#e6dfcf']};
  function batTex(id = 'std', match=false) {
    const [pc, ac] = BATS[id];
    const t = canvasTex(128, 512, (g, w, h) => {
      const r = rng('willow');
      const lg = g.createLinearGradient(0, 0, w, 0);
      lg.addColorStop(0, '#c9a76c'); lg.addColorStop(0.12, '#ead2a0'); lg.addColorStop(0.88, '#ead2a0'); lg.addColorStop(1, '#c9a76c');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 14; i++) {                         // the grain: thin wavy lines down the blade
        const x = 10 + r() * (w - 20); g.strokeStyle = `rgba(150,110,60,${0.12 + r() * 0.15})`; g.lineWidth = 0.6 + r();
        g.beginPath(); g.moveTo(x, 0); for (let y = 0; y <= h; y += 32) g.lineTo(x + Math.sin(y / 70 + i) * 1.5, y); g.stroke();
      }
      const yy = m => h * (1 - (m + 0.75) / 0.57);           // a height on the blade (m) to the picture's row
      // the splice: the handle's cane let into the top of the blade in a V, with a glue line round it
      g.fillStyle = '#b8955e'; g.beginPath(); g.moveTo(w * 0.34, yy(-0.19)); g.lineTo(w * 0.66, yy(-0.19)); g.lineTo(w * 0.5, yy(-0.3)); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(70,45,20,0.6)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(w * 0.34, yy(-0.19)); g.lineTo(w * 0.5, yy(-0.3)); g.lineTo(w * 0.66, yy(-0.19)); g.stroke();
      g.strokeStyle = 'rgba(120,85,45,0.35)'; g.lineWidth = 0.8;
      for (const k of [0.42, 0.5, 0.58]) { g.beginPath(); g.moveTo(w * k, yy(-0.19)); g.lineTo(w * (0.5 + (k - 0.5) * 0.3), yy(-0.27)); g.stroke(); }
      if (id === 'plain') {                                   // a narrow maker's band and a thin line under it
        g.fillStyle = pc; g.fillRect(6, yy(-0.305), w - 12, yy(-0.335) - yy(-0.305));
        g.fillStyle = ac; g.fillRect(6, yy(-0.34), w - 12, 3);
        return;
      }
      if (match) {
        // Match series foil on the shoulder and a narrow protective toe strip.
        g.fillStyle = '#243042'; g.fillRect(0,h-7,w,7);
        g.fillStyle = pc;
        g.beginPath(); g.moveTo(7,83); g.lineTo(121,83); g.lineTo(115,195);
        g.lineTo(64,272); g.lineTo(13,195); g.closePath(); g.fill();
        for (const y of [103,119,135,206]) {
          g.strokeStyle = y===206 ? ac : '#e6bb73'; g.lineWidth = y===206 ? 10 : 6;
          g.beginPath(); g.moveTo(23,y);g.lineTo(64,y+24);g.lineTo(105,y);g.stroke();
        }
        g.fillStyle='#fff';g.textAlign='center';g.font='900 23px Arial';g.fillText('APEX',64,191);
        g.fillStyle=pc;g.font='bold 14px Arial';g.fillText('01',64,311);
        return;
      }
      g.fillStyle = pc; g.fillRect(6, yy(-0.305), w - 12, yy(-0.36) - yy(-0.305));           // the shoulder band, under the splice
      g.fillStyle = ac; g.fillRect(6, yy(-0.35), w - 12, 6);
      g.fillStyle = pc; g.fillRect(w * 0.32, yy(-0.39), w * 0.36, yy(-0.63) - yy(-0.39));  // the middle panel
      g.fillStyle = ac; g.fillRect(w * 0.32, yy(-0.49), w * 0.36, 10);
      g.fillStyle = '#e9edf2'; g.fillRect(w * 0.42, yy(-0.42), w * 0.16, yy(-0.47) - yy(-0.42));   // white flashes
      g.fillRect(w * 0.42, yy(-0.55), w * 0.16, yy(-0.6) - yy(-0.55));
    });
    t.repeat.set(1 / 0.108, 1 / 0.57); t.offset.set(0.5, 0.75 / 0.57);
    return t;
  }

  return {init, setAniso, aniso, BATS, grassBump, canvasTex, speckle, blotches, grassTex, pitchTex, skyTex, skyNightTex, glowTex, trailTex, crowdTex, wallTex, boardTex, ballTex, kitTex, batTex};
})();
