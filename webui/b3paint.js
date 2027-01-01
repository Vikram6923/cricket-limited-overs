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

  // Pre-rendered crowns and supporters from scripts/build_stadium_textures.py.
  // Keep decoded sources for venue changes, but let the renderer own each map.
  const stadiumArt = new Map();
  function loadStadiumArt() {
    return Promise.all(['canopy','supporters'].map(async name=>{
      const img=new Image();
      img.src='/ui/b3tex/'+name+'.webp';
      try { await img.decode(); stadiumArt.set(name,img); }
      catch { /* A missing atlas uses the seeded canvas version. */ }
    }));
  }
  function stadiumTex(name) {
    if(!stadiumArt.has(name))return null;
    const map=new T.Texture(stadiumArt.get(name));
    map.colorSpace=T.SRGBColorSpace;
    map.anisotropy=ANISO;
    map.needsUpdate=true;
    return map;
  }

  /* fine grain for the grass close to the camera (a bump map, repeated every 1.5 m): blades catch the light */
  function grassBump() {
    const t = canvasTex(256, 256, (g, w, h) => {
      const r = rng('blades'); g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 2600; i++) { const v = 90 + Math.floor(r() * 120); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * w, r() * h, 1, 2 + r() * 4); }
    }, {repeat: [1, 1]});
    t.colorSpace = T.NoColorSpace;
    return t;
  }
  /* the grass's own colour close to the camera, 2 m of it over and over: blades lying every way, the light ones
     yellower, the dark ones bluer, about a mean of half grey. It multiplies the painted ground (bat3d.js: bladed); far
     off its small pictures come out as that grey, so nothing has to fade it. */
  function bladeTex() {
    const t = canvasTex(512, 512, (g, w, h) => {
      const r = rng('turf'); g.fillStyle = '#7c7c7c'; g.fillRect(0, 0, w, h); g.lineCap = 'round';
      const wrap = (x, y, dx, dy) => { for (const ox of [0, -w, w]) for (const oy of [0, -h, h]) if (x + ox > -20 && x + ox < w + 20 && y + oy > -20 && y + oy < h + 20) { g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + dx, y + oy + dy); g.stroke(); } };
      for (let i = 0; i < 15000; i++) {
        const k = r(), a = r() * Math.PI * 2, l = 3 + r() * 7, v = k < 0.5 ? 66 + r() * 36 : 134 + r() * 56;
        g.strokeStyle = k < 0.5 ? `rgba(${v * 0.9 | 0},${v | 0},${v * 1.02 | 0},.55)` : `rgba(${v * 1.05 | 0},${v | 0},${v * 0.78 | 0},.5)`;
        g.lineWidth = 0.7 + r() * 0.9; wrap(r() * w, r() * h, Math.cos(a) * l, Math.sin(a) * l);
      }
      // level it: each channel's mean to the middle, so the ground keeps its colour
      const im = g.getImageData(0, 0, w, h), px = im.data, m = [0, 0, 0];
      for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) m[c] += px[i + c];
      for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) px[i + c] += 127.5 - 4 * m[c] / px.length;
      g.putImageData(im, 0, 0);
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
    // a table of it, read on from a new place in every row: a random number for each of 4 million took half a second
    const im = g.getImageData(0, 0, w, h), px = im.data, N = 65535, a = new Int16Array(N + 1), b = new Int16Array(N + 1);
    for (let i = 0; i <= N; i++) { const n = (r() - 0.5) * amt; a[i] = Math.round(n); b[i] = Math.round(n * 0.6); }
    for (let y = 0, i = 0; y < h; y++) {
      let k = Math.floor(r() * N);
      for (const end = i + 4 * w; i < end; i += 4) { k = (k + 1) & N; const n = a[k]; px[i] += n; px[i + 1] += n; px[i + 2] += b[k]; }
    }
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
  // Resample small seeded luminance fields into the albedo once. Independent
  // streams keep the same soil underneath the accumulating footmarks.
  function mottling(g,w,h,nx,ny,strength,seed) {
    const c=document.createElement('canvas'), r=rng(seed);
    c.width=nx; c.height=ny;
    const ctx=c.getContext('2d'), im=ctx.createImageData(nx,ny);
    for(let i=0;i<im.data.length;i+=4) {
      const v=Math.floor(256*r());
      im.data[i]=im.data[i+1]=im.data[i+2]=v; im.data[i+3]=255;
    }
    ctx.putImageData(im,0,0);
    g.save(); g.globalCompositeOperation='overlay'; g.globalAlpha=strength;
    g.drawImage(c,0,0,w,h); g.restore();
  }
  /* the outfield as on television: mown in diagonal stripes with fainter ones across, the square a shade paler, the fielding circle painted in white
     dashes (30 yards from each set of stumps, joined by straight lines), wear and grain. 2048 px over 158 m: about
     13 px a metre. The blades up close are a separate tiled bump map (grassBump). */
  // Return passes, grass tone, blade width of the mower in metres, age
  // of each neighbouring wicket (0 rested, 1 recently stripped), drop-in.
  const squares={
    adelaide: ['rings','#49833e',5.1,[.18,.77,.35,null,.92,.48,.1],true],
    melbourne:['checks','#388044',7.5,[.52,.18,.84,null,.32,.94,.36],true],
    sydney:   ['diagonal','#56843c',6.4,[.75,.26,.5,null,.85,.21,.55]],
    hagley:   ['length','#34764a',4.2,[0,.18,.64,null,.35,.1,0]],
    basin:    ['checks','#427c42',5,[.14,.32,.8,null,.19,.6,.12]],
    cape:     ['diagonal','#428044',4.9,[.1,.75,.19,null,.62,.17,.25]],
    himalaya: ['length','#317947',6.3,[.25,.1,.65,null,.52,.83,.2]],
    island:   ['rings','#5a833d',6.6,[0,.5,.17,null,.93,.18,0]],
    galle:    ['cross','#64843a',4.6,[.35,.56,.95,null,.45,.8,.26]],
    motera:   ['diagonal','#4d813b',7.2,[.93,.36,.62,null,.29,.85,.5]],
    dubai:    ['cross','#488037',6.8,[.55,.92,.37,null,.7,.21,.83]],
    lords:    ['checks','#367749',4.6,[.28,.81,.23,null,.58,.77,.13]]
  };
  function grassTex(R, style={}) {
    const seed=style.key || 'grass', roll=rng(seed);
    const [cut,base,width,worn,portable]=squares[style.layout] ||
      [style.cut || 'diagonal',null,4.6+2.2*roll(),[.1,.6+.38*roll(),.35,null,.65+.33*roll(),.38,.1]];
    return canvasTex(2048, 2048, (g, w, h) => {
      g.canvas.square={seed,worn,portable};
      const r = rng(seed), px = w / (2 * R);
      const cx = x => w / 2 + x * px, cz = z => h / 2 + (z - BP.CENTRE_Z) * px;   // canvas top = the bowler's end
      const turf={checks:'#347647',rings:'#467934',cross:'#467d3c',length:'#387942'};
      g.fillStyle = base || turf[cut] || '#407a38'; g.fillRect(0, 0, w, h);
      // Return passes of the mower. Paint the square separately
      // in pitch coordinates so its six spare wickets stay parallel to play.
      g.save(); g.translate(w/2, h/2); g.rotate(cut==='diagonal'?.49:cut==='cross'?Math.PI/2:0);
      const band = width * px;
      if(cut==='rings'){
        g.strokeStyle='#dbef851d';g.lineWidth=band;
        for(let i=1;i*band<w*.55;i+=2){
          g.beginPath();g.arc(0,0,band*i,0,Math.PI*2);g.stroke();
        }
      }else for (let i = -22; i < 22; i++) {
        g.fillStyle = i % 2 ? '#dbef8521' : '#0129180f';
        g.fillRect(i*band, -h, band, 2*h);
        g.fillStyle='#072c1611';
        g.fillRect(i*band,-h,1.6,2*h);
        if(cut==='length'||cut==='cross')continue;
        g.fillStyle = i % 2 ? (cut==='checks'?'#eee68718':'#eee6870a') : '#202e1506';
        g.fillRect(-w, i*band, 2*w, band);
      }
      g.restore();
      const shade = g.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2);
      shade.addColorStop(0, '#cec85b17'); shade.addColorStop(0.73, '#efde7b07'); shade.addColorStop(1, '#09223766');
      g.fillStyle = shade; g.fillRect(0,0,w,h);
      // the square, cut shorter: no line round it, the grass thins over a couple of metres
      for (let k = 0; k < 9; k++) { const o = 0.28 * k; g.fillStyle = '#7f934736'; g.beginPath(); g.roundRect(cx(-12.4+o), h/2-(14-o)*px, (24.8-2*o)*px, (28-2*o)*px, (2.4-.2*k)*px); g.fill(); }
      worn.forEach((u,i) => {
        if (!u) return;
        const color='#'+[79+99*u,126+19*u,56+34*u].map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
        const x = cx((i-3)*3.05), y = h/2-12*px, d = 1.525*px;
        const strip=g.createLinearGradient(x-d,0,x+d,0);
        strip.addColorStop(0,color+'44'); strip.addColorStop(.07,color);
        strip.addColorStop(.93,color); strip.addColorStop(1,color+'44');
        g.fillStyle=strip; g.fillRect(x-d,y,2*d,24*px);
        // The roller leaves long seams. Grass returns unevenly on rested wickets.
        for(let j=0;j<65;j++){
          g.fillStyle=r()<.5?'#2437170b':'#f5d9890c';
          g.fillRect(x+(r()*2-1)*d,y+r()*6*px,.5+r()*2,(10+r()*8)*px);
        }
        g.save(); g.translate(x-d,y);
        mottling(g,2*d,24*px,8,25,.082,'regrowth'+i);
        mottling(g,2*d,24*px,25,200,.07,'clumps'+i);
        g.restore();
        for (let j=0; j<1400; j++) {
          g.fillStyle = r()<0.55 ? '#36462118' : '#f9d9971d';
          g.fillRect(x+(r()*2-1)*d,y+r()*23.8*px,r()*2,1+r()*5);
        }
        if (u>.7) for (const sign of [-1,1]) {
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
      mottling(g,w,h,22,22,.043,seed+'drainage');
      mottling(g,w,h,85,85,.055,seed+'patches');
      mottling(g,w,h,590,590,.075,seed+'sward');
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
  /* the square again, SQUARE m of it at 43 px a metre instead of 13, over the part of the ground its middle is: that
     part of the ground's picture made larger, and on it what is too fine for it - the edges of the strips, the seams
     the roller leaves, straw, bare earth and old creases at the ends of the used ones */
  const SQUARE = [23.8, 25.6];
  function squareTex(ground, R) {
    return canvasTex(1024, 1101, (g, w, h) => {
      const src=ground.image, {seed,worn,portable}=src.square;
      const r = rng('square'+seed), px = w / SQUARE[0], k = src.width / (2 * R);
      g.drawImage(src, src.width / 2 - SQUARE[0] / 2 * k, src.height / 2 - SQUARE[1] / 2 * k, SQUARE[0] * k, SQUARE[1] * k, 0, 0, w, h);
      const top = h / 2 - 12 * px, len = 24 * px;
      worn.forEach((u, i) => {
        if (!u) return;
        const x0 = w / 2 + ((i - 3) * 3.05 - 1.5) * px, sw = 3 * px;
        if(portable){
          g.strokeStyle='#34422684';g.lineWidth=1.35;g.strokeRect(x0,top,sw,len);
          g.fillStyle='#402e1c46';g.fillRect(x0,h/2,sw,1.25);
        }
        // Overlapping passes of the hand mower, with worn shoulders.
        for(let j=0;j<5;j++){
          g.fillStyle=j%2?'#fff6a612':'#23311011';
          g.fillRect(x0+sw*j/5,top,sw/5,len);
        }
        if(u>.6){
          g.save();g.beginPath();g.rect(x0,top,sw,len);g.clip();
          g.translate(x0,top);
          blotches(g,sw,len,210,10,['#dcb067','#e2c888','#6f5c36'],.22*u,r);
          fissures(g,sw,len,12,u*.58,seed+i);
          g.restore();
        }
        // straw where it was played on, thickest down the middle
        for (let j = 0; j < 2600 * (0.35 + u); j++) {
          const c = 0.5 + (r() + r() + r() - 1.5) * 0.36, a = (r() - 0.5) * 0.7;
          g.strokeStyle = r() < 0.6 ? `rgba(226,205,142,${(0.1 + 0.2 * u * r()).toFixed(3)})` : `rgba(70,86,38,${(0.1 + 0.14 * r()).toFixed(3)})`;
          g.lineWidth = 0.8 + r(); const X = x0 + c * sw, Y = top + r() * len, l = 2 + r() * 7;
          g.beginPath(); g.moveTo(X, Y); g.lineTo(X + Math.sin(a) * l, Y + Math.cos(a) * l); g.stroke();
        }
        // greener grass standing between it and the next, so each strip has its edge
        for (const e of [0, 1]) for (let j = 0; j < 1500; j++) {
          const X = x0 + e * sw + (r() + r() - 1) * 0.24 * px, Y = top + r() * len;
          g.fillStyle = r() < 0.7 ? 'rgba(66,100,40,.2)' : 'rgba(124,150,70,.24)'; g.fillRect(X, Y, 1 + r(), 2 + r() * 4);
        }
        if (u < 0.6) return;
        for (const s of [-1, 1]) {
          const z = h / 2 + s * BP.PITCH_LEN / 2 * px, mid = x0 + sw / 2;
          for (let j = 0; j < 820; j++) {
            const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.75 * px;
            g.fillStyle = r() < 0.7 ? `rgba(118,84,48,${(0.1 + 0.16 * r()).toFixed(3)})` : 'rgba(214,190,140,.16)';
            const foot=j%2;
            g.fillRect(mid + foot*s*.64*px+Math.cos(a)*d*.69, z-s*(1.1+foot*1.18)*px+Math.sin(a)*d,1+r()*3,1+r()*3);
          }
          g.fillStyle = 'rgba(250,246,232,.2)';                // what is left of the creases
          for (let X = mid - 1.8 * px; X < mid + 1.8 * px; X += 3) if (r() < 0.7) { g.fillRect(X, z - s * BP.CREASE * px, 3, 2); if (Math.abs(X - mid) < 1.3 * px) g.fillRect(X, z, 3, 2); }
        }
      });
      speckle(g, w, h, 14, r);
    });
  }
  /* the pitch, 3.05 m x 24 m: tan with grain, a grassier edge, cracks, and the scuffed areas where the batter
     takes guard and the bowler lands. Its look follows its character (ballphys.js: ground): green with grass, pale
     and cracked when dry, darker when slow; more cracks and scuffs as it wears. */
  const PITCH_LOOK = {
    good: {mid: '#c8ae80', side: '#bcab78', grass: 0.35, cracks: 26},
    flat: {mid: '#dac792', side: '#cdb984', grass: 0.25, cracks: 14},
    hard: {mid: '#d8a478', side: '#ba9061', grass: 0.22, cracks: 22},
    green: {mid: '#a7ae66', side: '#819448', grass: 0.95, cracks: 8},
    dry: {mid: '#e9ce93', side: '#d1ac6c', grass: 0.08, cracks: 90},
    slow: {mid: '#b29a72', side: '#95845c', grass: 0.3, cracks: 34},
  };
  // Each fault has a fixed origin and independent path. As moisture leaves
  // the clay, the same channels widen and reveal their finer branches.
  function fissures(g,w,h,count,wear,seed) {
    g.save();g.lineJoin='round';g.lineCap='round';
    for(let i=0;i<count*(.56+1.6*wear);i++){
      const r=rng(seed+'|fracture'+i);
      const age=Math.min(1,.56+1.6*wear-i/count);
      const x=w*(.05+.9*r()), y=r()*h, heading=(r()-.5)*2.6;
      function crack(x,y,a,n,size,fork){
        g.beginPath();g.moveTo(x,y);
        const branch=[];
        for(let j=0;j<n;j++){
          const d=w*(.009+.023*r()), angle=a+(r()-.5)*1.7;
          x+=d*Math.sin(angle);y+=d*Math.cos(angle);
          a+=(r()-.5)*.62;
          g.lineTo(x,y);
          if(fork && r()<.18)branch.push([x,y,a+(r()<.5?-1:1),3+r()*6]);
        }
        g.save();g.translate(.8,.6);g.strokeStyle='#fff1bb';g.lineWidth=size+1;
        g.globalAlpha=.26*age;g.stroke();g.restore();
        g.strokeStyle='#46311d';g.lineWidth=size;g.globalAlpha=(.55+.35*wear)*age;g.stroke();
        for(const b of branch)crack(...b,size*.56,false);
      }
      crack(x,y,heading,4+r()*13,(.57+r()*.6)*(1+wear*1.32),true);
    }
    g.restore();
  }
  function pitchTex(kind = 'good', wear = 0, seed='') {
    const L = PITCH_LOOK[kind] || PITCH_LOOK.good;
    return canvasTex(256, 2048, (g, w, h) => {
      const r = rng('pitch|' + kind+seed), px = w / 3.05, py = h / 24;
      const cx = x => w / 2 + x * px, cz = z => (12 - (BP.CENTRE_Z - z)) * py;
      const lg = g.createLinearGradient(0, 0, w, 0);
      lg.addColorStop(0, '#90924f'); lg.addColorStop(0.12, L.side); lg.addColorStop(0.5, L.mid); lg.addColorStop(0.88, L.side); lg.addColorStop(1, '#90924f');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
      blotches(g, w, h, 260, 16, ['rgba(120,100,60,0.5)', 'rgba(235,225,190,0.5)', `rgba(110,150,70,${L.grass})`], 0.22, r);
      if (L.grass > 0.5) blotches(g, w, h, 500, 9, ['rgba(90,140,60,0.55)', 'rgba(120,160,80,0.5)'], 0.3, r);       // a green top
      // Rolled clay, variable grass cover, and darker compacted ends.
      g.fillStyle='#70432230'; g.fillRect(0,0,w,h);
      mottling(g,w,h,8,34,.12,'clay');
      mottling(g,w,h,38,146,.103,'loam');
      mottling(g,w,h,110,760,.115,'grit');
      const roller=rng('rolled'+seed);
      for(let j=0;j<130;j++){
        g.fillStyle=roller()<.5?'#663e180c':'#fff4ce10';
        g.fillRect(roller()*w,roller()*h*.7,1+roller()*4,h*(.14+roller()*.4));
      }
      for(const sign of [-1,1]){
        const end=BP.CENTRE_Z+sign*BP.PITCH_LEN/2;
        for(const [x,z,a,b] of [[0,1,.65,.67],[sign*.48,2.12,.39,1.06],[-sign*.83,2.5,.29,.66]]){
          g.save(); g.translate(cx(x),cz(end-sign*z)); g.scale(px*a,py*b);
          const dirt=g.createRadialGradient(0,0,0,0,0,1);
          dirt.addColorStop(0,'#714221'); dirt.addColorStop(1,'#71422100');
          g.globalAlpha=.11+.57*Math.sqrt(wear); g.fillStyle=dirt; g.fillRect(-1,-1,2,2);
          g.restore();
        }
      }
      // Fine longitudinal stubble and a feathered, less rolled edge.
      for (let i=0; i<24000; i++) {
        const x = r()*w, y = r()*h, edge = Math.pow(Math.abs(2*x/w-1), 5);
        g.fillStyle = r() < edge + L.grass*0.45 ? '#4a612740' : r()<0.48 ? '#71532925' : '#f8ebc33a';
        g.fillRect(x,y,0.5+r(),1+r()*5);
      }
      const scuff = (x, z, sx, sz, n) => {
        const r=rng(seed+'|rough'+x+','+z);
        for (let i = 0; i < n; i++) {
          const X = cx(x + (r()+r()-1)*sx*0.62), Z = cz(z + (r()+r()-1)*sz*0.68);
          const a = (r()-0.5)*1.4;
          g.save(); g.translate(X,Z); g.rotate(a);
          g.fillStyle = r()<0.72 ? '#60432541' : '#fff1c74d';
          for (let j=0; j<5; j++) g.fillRect(r()*6,r()*8,0.7+r()*1.3,1+r()*8);
          g.restore();
        }
      };
      const traffic=Math.sqrt(wear);
      g.fillStyle='#eac28a';g.globalAlpha=.24*traffic;g.fillRect(0,0,w,h);g.globalAlpha=1;
      for(const s of [-1,1]){
        const z=d=>BP.CENTRE_Z+s*(BP.PITCH_LEN/2-d);
        scuff(0,z(1.1),.88,.75,22+316*traffic);
        scuff(.54*s,z(1.24),.36,.59,230*traffic);
        scuff(.64*s,z(2.42),.58,1.57,410*traffic);
        scuff(-.74*s,z(2.23),.51,1.61,172*traffic);
        scuff(.77*s,z(3.4),.67,1.76,240*wear);
        // Scraped guard and spikes gouged into the landing area.
        g.fillStyle='#57351da1';g.fillRect(cx(0),cz(z(1.1)),1.5,py*.26);
        const foot=rng(seed+'spikes'+s);
        for(let i=0;i<108*traffic;i++){
          g.save();g.translate(cx(s*(.56+.36*(foot()+foot()-1))),cz(z((i%2?1.14:2.42)+(foot()+foot()-1)*.57)));
          g.rotate((foot()-.5)*1.1);
          for(const dx of [-3,3])for(const dy of [-6,-2,3,9]){
            g.fillStyle='#ffedbb82';g.fillRect(dx,dy,2,2);
            g.fillStyle='#45291491';g.fillRect(dx,dy-1,1.6,2.3);
          }
          g.restore();
        }
      }
      fissures(g,w,h,L.cracks,wear,seed+kind);
      speckle(g,w,h,48,rng(seed+'grains'));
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
  // Two aligned poses per seat. Transparent padding lets adjacent rows
  // overlap without drawing rectangular cutouts over the spectators behind.
  function crowdTex() {
    const baked=stadiumTex('supporters');
    if(baked)return baked;
    return canvasTex(1024,2048,g=>{
      const r=rng('meridian seats');
      const pick=a=>a[Math.floor(r()*a.length)];
      const shirts=['#337cc6','#1858a2','#166e83','#4396c3','#e4a53c','#ffd363','#efeee4','#e6e1d5','#a44249','#436454','#c66338','#292e41'];
      function stroke(c,w,...pts){
        g.strokeStyle=c;g.lineWidth=w;g.lineCap='round';g.lineJoin='round';
        g.beginPath();g.moveTo(...pts[0]);for(const p of pts.slice(1))g.lineTo(...p);g.stroke();
      }
      function oval(c,x,y,a,b){
        g.fillStyle=c;g.beginPath();g.ellipse(x,y,a,b,0,0,2*Math.PI);g.fill();
      }
      for(let i=0;i<128;i++){
        const skin=pick(['#e9b88f','#ca8960','#ad704b','#8f573b','#674332']);
        const shirt=pick(shirts),hair=pick(['#261c19','#151616','#332619','#594633']);
        const cap=r()<.36, long=r()<.21, lean=r()*6-3, wide=11+r()*4;
        const type=i%5;
        for(let pose=0;pose<2;pose++){
          g.save();g.translate(i%16*64+32,(Math.floor(i/16)+pose*8)*128);
          // (kept in his own cell: boots drawn past its foot showed as dark specks over the head in the next one)
          g.beginPath();g.rect(-30,4,60,120);g.clip();
          // Seat, legs and a shaded torso
          stroke('#204562',9,[-15,118],[-15,94],[15,94],[15,118]);
          const bottom=pose?90:108, top=bottom-32;
          for(const side of [-1,1]){
            stroke('#202838',12,[side*7,bottom-3],[side*10,107],[side*10,125]);
            stroke('#455068',4,[side*7,106],[side*10,111]);
          }
          const grad=g.createLinearGradient(0,top,0,bottom);
          grad.addColorStop(0,shirt);grad.addColorStop(1,'#263044');
          stroke(grad,wide*2,[0,bottom-8],[lean,top+6]);
          if(i%3===0)stroke('#ffffff99',3,[-9,top+8],[10,top+8]);
          for(const side of [-1,1]){
            const up=pose&&(type!==1||side===1);
            const elbow=[side*(up?23:18),top+(up?-10:14)];
            const hand=up?[side*(type===2?7:20),top-31]:[side*7,top+22];
            stroke(skin,6,elbow,hand);oval(skin,...hand,3.7,4.4);
            stroke(shirt,10,[lean+side*(wide-3),top+1],elbow);
          }
          if(pose&&type===3)stroke(shirt,8,[-25,top-32],[25,top-32]);
          oval(hair,lean,top-11,9,long?15:10);
          oval(skin,lean,top-9,7,9);
          oval(cap?shirt:hair,lean,top-16,8.7,5);
          stroke('#251d1b',1.35,[lean-4,top-10],[lean-2,top-10]);
          stroke('#251d1b',1.35,[lean+2,top-10],[lean+4,top-10]);
          stroke('#723d31',1.35,[lean-2,top-5],[lean+2,top-5]);
          if(i%7===1)stroke('#f0d070',2,[lean-8,top+3],[lean,top+9],[lean+8,top+3]);
          if(cap)stroke(shirt,3,[lean-9,top-14],[lean+10,top-14]);
          g.restore();
        }
      }
    });
  }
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
  // A panel spans 13.45 metres along the boundary and is only 90 cm high.
  // Draw type at the same aspect ratio so it remains legible at either end.
  function boardTex(style) {
    return canvasTex(4096, 64, (g, w, h) => {
      const band=style?.band || '#007480',trim=style?.trim || '#d7ba6a';
      const venue=style?.layout==='himalaya'?'DHARAMSHALA':(style?.name || 'MERIDIAN PARK').toUpperCase();
      const panels = [[band,'#fff9e8',(style?.country || 'CRICKET').toUpperCase()],
        ['#0e263a','#fff4dd','MERIDIAN'],[style?.clad || '#162e57','#fff9e8',venue],
        ['#143951','#f9fcfc','CRICKET CLUB']];
      const pw = w / panels.length;
      panels.forEach(([bg, fg, txt], i) => {
        g.save();g.translate(i*pw,0);
        g.fillStyle=bg;g.fillRect(0,0,pw,h);
        g.fillStyle=fg;g.font='900 54px Arial';g.textAlign='center';g.textBaseline='middle';
        const repeats=txt.length<13?2:1;
        for(let j=0;j<repeats;j++){
          const x=pw*(j+.5)/repeats;
          g.fillText(txt,x,35,pw/repeats-108);
        }
        for(const x of [0,pw-69]){
          g.save();g.transform(1,0,-.4,1,x+24,0);
          for(let j=0;j<3;j++){
            g.fillStyle=j===0?fg:trim;g.fillRect(j*18,0,11,h);
          }
          g.restore();
        }
        if(repeats===2){
          g.fillStyle=trim;g.beginPath();g.arc(pw/2,32,22,0,2*Math.PI);g.fill();
          g.strokeStyle=bg;g.lineWidth=4;g.beginPath();g.moveTo(pw/2-10,11);g.lineTo(pw/2+10,53);g.stroke();
        }
        g.fillStyle='#00000055';g.fillRect(0,0,pw,3);g.fillRect(0,60,pw,4);
        g.restore();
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

  return {init, setAniso, aniso, loadStadiumArt, stadiumTex, BATS, grassBump, bladeTex, SQUARE, squareTex, canvasTex, speckle, blotches, grassTex, pitchTex, skyTex, skyNightTex, glowTex, trailTex, crowdTex, wallTex, boardTex, ballTex, kitTex, batTex};
})();
