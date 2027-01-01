/* Rain as it is seen: streaks, near ones few, broad and soft and far ones many and fine; splashes where it lands; drops
   on the lens; the sheet the ground staff drag over the pitch; umbrellas. All of it is only for show: the sky, the wet
   turf and the wind are b3weather.js, the rain that stops play is the engine's (engine/rain.py).
   Each part is made the first time it is wanted, and drawn only while it rains. */
const B3RAIN = (() => {
  const LENGTH = 31, HALF = 6.6;                       // the sheet, in metres: the pitch and some way either side of it

  /* The falling rain and its splashes. Everything wraps round the camera in world space, so the rain stays put as the
     camera moves through it. Streaks are ribbons along the drop's own path, never thinner than a pixel: a far one
     gets fainter instead, or the rain would shimmer. */
  const SHELLS = [[9, 700, .0075, .05], [26, 3000, .0065, .06], [64, 4600, .0075, .085]];     // across (m), drops, width (m), shutter (s)
  function shower(T, scene) {
    const r = B3BALL.rng('squall'), group = new T.Group(), HIGH = 15;
    const u = {fall: {value: 0}, drift: {value: new T.Vector2()}, wind: {value: new T.Vector2()}, amount: {value: 0}, live: {value: 0}, pixel: {value: .001},
      tint: {value: new T.Color()}, where: {value: new T.Vector2()}, sheet: {value: new T.Vector3(0, 0, -1)}, pitchZ: {value: BP.CENTRE_Z}};
    const quads = (n, seed) => {
      const g = new T.InstancedBufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const a = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) a.set(seed(i), 4 * i);
      g.setAttribute('seed', new T.InstancedBufferAttribute(a, 4));
      g.instanceCount = n;
      return g;
    };
    const material = (vertexShader, fragmentShader, extra = {}) => new T.ShaderMaterial({uniforms: {...u, ...extra}, transparent: true, depthWrite: false, side: T.DoubleSide, vertexShader, fragmentShader});
    const gust = `
      // it comes down in curtains, heavier here than there, and they move across with the wind
      float curtain(vec2 p){ p-=drift*.6; return .62+.38*sin(p.x*.21+1.7*sin(p.y*.13))*sin(p.y*.17+p.x*.06); }`;
    const shells = SHELLS.map(([across, n, width, shutter], k) => {
      const mesh = new T.Mesh(quads(n, () => [r(), r(), r(), r()]), material(`
        attribute vec4 seed;
        uniform float fall,amount,live,pixel; uniform vec2 drift,wind;
        varying vec2 q; varying float alpha;
        ${gust}
        void main(){
          const float across=${across.toFixed(1)}, high=${HIGH.toFixed(1)};
          float quick=.82+.36*seed.w;
          vec3 p;
          p.xz=mod(seed.xz*across+drift-cameraPosition.xz,across)-.5*across+cameraPosition.xz;
          p.y=mod(seed.y*high-fall*quick,high);
          vec3 path=vec3(wind.x,-8.6*quick,wind.y);
          vec3 eye=p-cameraPosition;
          float away=length(eye), thin=max(${width.toFixed(4)},away*pixel*1.5);
          p+=normalize(cross(path,eye))*position.x*.5*thin-path*position.y*${shutter.toFixed(3)};
          q=vec2(position.x,position.y);
          alpha=min(1.,${width.toFixed(4)}/thin*1.9)*curtain(p.xz)*smoothstep(.5,${k ? '3.5' : '1.6'},away)*(1.-smoothstep(${(.3 * across).toFixed(1)},${(.5 * across).toFixed(1)},away));
          alpha*=step(seed.w,.25+.75*amount)*(.45+.55*amount);
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
          // play goes on in a drizzle: the line of the ball stays clear
          alpha*=mix(1.,smoothstep(.1,.45,abs(gl_Position.x)/max(.01,gl_Position.w)),live);
        }`, `
        uniform vec3 tint;
        varying vec2 q; varying float alpha;
        void main(){
          // a drop is a lens: light from the sky down its middle, its edges let what is behind it through
          float a=(1.-q.x*q.x); a*=a*smoothstep(0.,.18,q.y)*(1.-smoothstep(.45,1.,q.y));
          gl_FragColor=vec4(tint,a*alpha*${[.5, .8, .8][k]});
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`));
      group.add(mesh);
      return mesh;
    });
    // splashes: half are crowns of droplets thrown up, half the ring running out on the wet ground
    const SPLASH = 5200, splash = new T.Mesh(quads(SPLASH, i => [r(), r(), i % 2, r()]), material(`
      attribute vec4 seed;
      uniform float fall,amount,live,pitchZ; uniform vec2 drift,where; uniform vec3 sheet;
      varying vec2 q; varying float age,ring,alpha,own;
      ${gust}
      float pick(float n){ return fract(sin(n*91.345)*47453.5453); }
      void main(){
        float clock=fall*.42+seed.w*17., turn=floor(clock); age=fract(clock); ring=seed.z; own=pick(turn+seed.w*53.);
        vec2 at=fract(seed.xy+vec2(pick(turn*1.37+seed.x*71.),pick(turn*2.11+seed.y*37.)));
        const float across=34.;
        vec3 p; p.xz=mod(at*across-where,across)-.5*across+where;
        bool dry=sheet.z>0. && abs(p.x)<${HALF.toFixed(1)} && p.z>sheet.x && p.z<sheet.y;
        p.y=dry ? .1 : abs(p.x)<1.6 && abs(p.z-pitchZ)<11.4 ? .02 : .012;
        float away=distance(p,cameraPosition), size=(.036+.05*own*own)*(dry ? 1.5 : 1.);
        q=position.xy;
        if(ring>.5)p.xz+=vec2(position.x,position.y*2.-1.)*size*(.25+1.1*age);
        else{
          vec3 side=normalize(cross(vec3(0.,1.,0.),p-cameraPosition));
          p+=(side*position.x*size+vec3(0.,position.y*size*1.5,0.));
        }
        alpha=curtain(p.xz)*smoothstep(1.2,3.,away)*(1.-smoothstep(13.,26.,away))*step(own,amount*1.1)*(dry ? 1.35 : 1.05);
        alpha*=mix(1.,.45*smoothstep(1.6,3.,abs(p.x)),live);
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`, `
      uniform vec3 tint;
      varying vec2 q; varying float age,ring,alpha,own;
      void main(){
        float a=0.;
        if(ring>.5){
          float d=length(vec2(q.x,q.y*2.-1.));
          a=.55*smoothstep(.62,.84,d)*(1.-smoothstep(.86,1.,d))*(1.-age)*(1.-age);
        }else{
          // a puff of fine spray where it struck, and a droplet or two thrown clear of it
          a=.75*exp(-q.x*q.x*9./(.25+1.6*age)-q.y*q.y*(5.+6.*own))*(1.-age)*(1.-age);
          for(int i=0;i<3;i++){
            float h=fract(own*(17.+5.*float(i))+.31*float(i)), v=.45+.75*fract(h*7.3);
            vec2 c=vec2((h*2.-1.)*.9*age,2.6*v*age*(1.-age*1.1));
            a=max(a,.8*(1.-smoothstep(.04,.13,length(q-c))));
          }
          a*=1.-smoothstep(.55,1.,age);
        }
        if(a*alpha<.01)discard;
        gl_FragColor=vec4(tint,a*alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`));
    group.add(splash);
    for (const m of group.children) { m.frustumCulled = false; m.renderOrder = 3; }
    scene.add(group);
    let last = null;
    /* s: the view. k: how hard it rains, 0 to 1. wind: m/s. live: a ball can be bowled. The fall and the drift are added up
       frame by frame: a gust moves the rain on from where it is */
    group.step = (s, k, wind, live) => {
      const now = wind.time, dt = last === null ? .016 : Math.max(0, Math.min(.1, now - last)); last = now;
      u.fall.value = (u.fall.value + 8.6 * dt) % 86000;
      u.drift.value.x += wind.x * dt; u.drift.value.y += wind.z * dt;
      u.wind.value.set(wind.x, wind.z);
      u.amount.value = k; u.live.value = +!!live;
      const cam = s.camera, e = cam.matrixWorld.elements;
      u.pixel.value = 2 * Math.tan(cam.fov * Math.PI / 360) / Math.max(1, s.canvas.height);
      u.where.value.set(cam.position.x - 14 * e[8], cam.position.z - 14 * e[10]);
      const sh = s.sheet;
      if (sh && sh.visible) u.sheet.value.set(sh.position.z, sh.position.z + sh.front, 1); else u.sheet.value.z = -1;
      // what lights the drops: the sky, or after dark the floodlights
      u.tint.value.setRGB(.66, .74, .82).lerp(s.nightTint ||= new T.Color(.78, .86, 1), s.lit.clock.dusk);
      const some = live ? .85 : 1, fast = s.hi ? 1 : .6;
      shells.forEach((m, i) => m.geometry.instanceCount = Math.ceil(SHELLS[i][1] * some * fast * (.35 + .65 * k)));
      splash.geometry.instanceCount = Math.ceil(SPLASH * fast * k);
    };
    group.dispose = () => { scene.remove(group); for (const m of group.children) { m.geometry.dispose(); m.material.dispose(); } };
    return group;
  }

  /* Water on the lens, drawn over the finished picture. The camera looks past it, so a drop is never sharp: it is a soft
     patch where the scene behind runs together, shifted and a little brighter, as on a real broadcast. Small ones sit
     still; a heavy one creeps down and wipes a track. The Fast setting has no copy of the picture to look through: it
     gets a faint patch of light. */
  function lens(T) {
    const scene = new T.Scene(), camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), geo = new T.BufferGeometry(), r = B3BALL.rng('rain on glass');
    const vertices = [], seeds = [], trails = [], COUNT = 84;
    for (let i = 0; i < COUNT; i++) {
      // the heavy ones first, so a drizzle has some; they keep to the sides, out of the way of play
      const heavy = i % 9 === 0, side = r(), x = heavy ? .03 + .2 * r() : .01 + .33 * side * side + .02 * r(), y = heavy ? .5 + .45 * r() : .05 + .9 * r();
      const size = heavy ? .024 + .014 * r() : .006 + .02 * r() ** 3, seed = r();
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { vertices.push(u, v, i); seeds.push(i % 2 ? x : 1 - x, y, size, seed); trails.push(+heavy); }
    }
    geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('bead', new T.Float32BufferAttribute(seeds, 4));
    geo.setAttribute('heavy', new T.Float32BufferAttribute(trails, 1));
    const uniforms = {picture: {value: null}, size: {value: new T.Vector2()}, clock: {value: 0}, amount: {value: 0}, through: {value: false}, dark: {value: 0}};
    const material = new T.ShaderMaterial({uniforms, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, vertexShader: `
      uniform vec2 size; uniform float clock,amount;
      attribute vec4 bead; attribute float heavy;
      varying vec2 q,centre; varying float weight,own,tall,radius;
      void main(){
        float t=fract(clock*(heavy>.5 ? .07+.05*bead.w : .05+.09*bead.w)+bead.w*21.);
        // it holds, gives way, catches, and runs again
        float s=smoothstep(.3,.97,t), run=heavy*(s+.035*sin(s*19.)*(1.-s));
        vec2 c=bead.xy+vec2(.007*sin(run*15.+bead.w*9.),-.3*run);
        own=bead.w; radius=bead.z*min(size.x,size.y);
        weight=smoothstep(0.,.03,t)*(1.-smoothstep(.85,1.,t))*smoothstep(0.,.06,amount);
        tall=1.+min(2.2,.09*run*size.y/radius);          // a running drop's picture takes in its track
        q=vec2(position.x,(position.y+1.)*tall-1.);
        centre=c;
        gl_Position=vec4((c+vec2(position.x,q.y)*1.5*radius/size)*2.-1.,0.,1.);
      }`, fragmentShader: `
      uniform vec2 size; uniform sampler2D picture; uniform bool through; uniform float dark;
      varying vec2 q,centre; varying float weight,own,tall,radius;
      vec3 seen(vec2 uv){ return texture2D(picture,clamp(uv,.004,.996)).rgb; }
      void main(){
        vec2 p=q*1.5;
        // two or three drops run into one: no two the same shape
        float g=own*6.283, body=1.15*exp(-dot(p*vec2(1.12,.95),p*vec2(1.12,.95))*1.9);
        vec2 b=p-.62*vec2(cos(g),sin(g)), c2=p-.7*vec2(cos(g*3.+2.),.6*sin(g*3.+2.));
        body+=.75*exp(-dot(b,b)*4.6)+.6*exp(-dot(c2,c2)*6.5);
        // the track it has wiped, thinning upwards
        if(tall>1.02&&p.y>0.){ float up=p.y/(1.5*(2.*tall-1.)); body=max(body,.62*exp(-pow(p.x/(.26-.16*up)+.35*sin(p.y*1.3+g),2.))*(1.-smoothstep(.2,1.,up))); }
        float a=smoothstep(.34,.74,body)*weight;
        if(a<.01)discard;
        vec3 c=vec3(.6,.67,.74)*(1.-.5*dark);
        float thick=smoothstep(.4,1.3,body);
        if(through){
          // a disc of looks at the scene, turned over by the thick of the drop
          vec2 lean=p/max(1.,length(p)), uv=gl_FragCoord.xy/size-lean*radius/size*(.5+1.5*thick), w=(.6+.8*thick)*radius/size;
          c=vec3(0.);
          for(int i=0;i<26;i++){ float k=float(i), R=sqrt((k+.5)/26.); c+=seen(uv+w*R*vec2(cos(k*2.4),sin(k*2.4))); }
          c=c/26.;
          // light gathers at its foot
          c*=1.04+.26*smoothstep(-.1,1.,-p.y)-.12*smoothstep(.1,1.,p.y);
        }
        gl_FragColor=vec4(c,a*(through ? .94 : .17*(.5+thick)));
      }`});
    const mesh = new T.Mesh(geo, material); mesh.frustumCulled = false; scene.add(mesh);
    let picture;
    function draw(s, amount, time) {
      const g = s.renderer, w = s.canvas.width, h = s.canvas.height;
      if (!w || !h || g.getRenderTarget()) return;
      if (s.hi) {
        if (!picture || picture.image.width !== w || picture.image.height !== h) { picture?.dispose(); picture = new T.FramebufferTexture(w, h); uniforms.picture.value = picture; }
        g.copyFramebufferToTexture(picture);
      }
      uniforms.through.value = !!s.hi; uniforms.clock.value = time; uniforms.amount.value = amount; uniforms.dark.value = s.lit.clock.dusk; uniforms.size.value.set(w, h);
      geo.setDrawRange(0, 6 * Math.ceil(COUNT * Math.min(1, .1 + .9 * amount)));
      const auto = g.autoClear;
      try { g.autoClear = false; g.render(scene, camera); } finally { g.autoClear = auto; }
    }
    return {draw, dispose() { picture?.dispose(); geo.dispose(); material.dispose(); }};
  }

  /* The sheet: a roll at one end, its leading edge in the hands of the ground staff. front: metres pulled out; lift: 1 in
     their hands, 0 laid. The cloth slides along the ground behind the edge, so its print moves as it is dragged. */
  const HANDS = [-5.4, -1.8, 1.8, 5.4], EDGE = 1.0;
  function sheet(T, scene, centre) {
    const u = {front: {value: LENGTH}, lift: {value: 0}, clock: {value: 0}, soak: {value: 1}};
    const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 2048;
    const g = canvas.getContext('2d'), rnd = B3BALL.rng('sheet'), W = 1024, H = 2048;
    g.fillStyle = '#3c6f9f'; g.fillRect(0, 0, W, H);
    // panels welded side by side, each a little different, scuffed by use
    for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(${rnd() < .5 ? '12,36,66' : '150,190,220'},${.03 + .07 * rnd()})`; g.fillRect(i * W / 6, 0, W / 6, H); g.fillStyle = '#2b5580'; g.fillRect(i * W / 6 - 2, 0, 4, H); g.fillStyle = '#7fa6c4'; g.fillRect(i * W / 6 + 2, 0, 1.5, H); }
    for (let i = 0; i < 900; i++) { g.strokeStyle = `rgba(${rnd() < .5 ? '190,215,230' : '18,40,66'},${.03 + .08 * rnd()})`; g.lineWidth = .6 + 2 * rnd(); g.beginPath(); const x = W * rnd(), y = H * rnd(); g.moveTo(x, y); g.lineTo(x + 90 * (rnd() - .5), y + 190 * (rnd() - .5)); g.stroke(); }
    g.strokeStyle = '#e4ebee'; g.lineWidth = 26; g.strokeRect(13, 10, W - 26, H - 20);
    g.fillStyle = '#41566a'; for (let i = 0; i < 30; i++) for (const x of [13, W - 13]) { g.beginPath(); g.arc(x, (i + .5) * H / 30, 5, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(236,242,244,.86)'; g.font = '800 120px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const y of [.14, .5, .86]) { g.save(); g.translate(W / 2, H * y); g.scale(1, H / W * 2 * HALF / LENGTH); g.fillText('MERIDIAN', 0, 0); g.restore(); }
    const map = new T.CanvasTexture(canvas); map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8;
    const mat = new T.MeshStandardMaterial({map, roughness: .5, side: T.DoubleSide, envMapIntensity: .8});
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, u);
      const cloth = `
        uniform float front,lift,clock; varying vec2 cloth;
        vec3 sheetAt(vec2 q){
          float x=q.x*${HALF.toFixed(2)}, m=max(0.,q.y), z=front-m;
          float held=lift*exp(-m*m/5.5), air=lift*exp(-pow((m-4.6)/3.1,2.));
          float y=.035+held*(${(EDGE - .035).toFixed(3)}-.24*(.5-.5*cos(1.74533*(x-1.8))));
          y+=air*(.36+.15*sin(x*.9+clock*3.1)+.12*sin(m*1.25+clock*7.))*(1.-pow(abs(q.x),5.));
          // creases run from the edge in, and the slack lies in low folds
          float fold=pow(abs(sin(x*1.35+.7*sin(m*.5)+m*.21)),9.)*.5+.5*pow(abs(sin(m*.83+.9*sin(x*.6))),12.);
          y+=(.03+.05*held)*fold+.012*sin(x*5.1+m*1.9)*(.4+lift*exp(-m*.2));
          if(z<0.){ y=.2; z=0.; }
          return vec3(x,y,z);
        }
`;
      sh.vertexShader = cloth + sh.vertexShader.replace('#include <beginnormal_vertex>', `
          vec2 at=position.xy; vec3 here=sheetAt(at);
          vec3 objectNormal=normalize(cross(sheetAt(at+vec2(0.,-.1))-here,sheetAt(at+vec2(.015,0.))-here)); cloth=vec2(here.x,at.y);`)
        .replace('#include <begin_vertex>', 'vec3 transformed=here;');
      sh.fragmentShader = `uniform float clock,soak; varying vec2 cloth;
        float speck(vec2 p){ return fract(sin(dot(floor(p),vec2(12.99,78.23)))*43758.5453); }
        float pools(vec2 p){ vec2 f=fract(p); f=f*f*(3.-2.*f); return mix(mix(speck(p),speck(p+vec2(1.,0.)),f.x),mix(speck(p+vec2(0.,1.)),speck(p+1.),f.x),f.y); }
        ` + sh.fragmentShader.replace('#include <roughnessmap_fragment>', `
          #include <roughnessmap_fragment>
          // water beads on it, and lies where it dips
          float lying=soak*smoothstep(.5,.72,.65*pools(cloth*vec2(.9,.55))+.35*pools(cloth*2.7));
          roughnessFactor=mix(roughnessFactor-.06*soak,.27,lying);
          diffuseColor.rgb*=1.-.38*lying;`).replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          reflectedLight.directSpecular=min(.45*reflectedLight.directSpecular,vec3(.05+.2*lying));`).replace('#include <opaque_fragment>', `
          // thin: its underside has the daylight through it, not black; and wet plastic shines, it does not burn out
          if(!gl_FrontFacing)outgoingLight=max(outgoingLight,diffuseColor.rgb*.34);
          outgoingLight=min(outgoingLight,vec3(.72,.77,.84));
          #include <opaque_fragment>`);
    };
    const geo = new T.PlaneGeometry(2, LENGTH, 48, 96); geo.translate(0, LENGTH / 2, 0);
    const cloth = new T.Mesh(geo, mat); cloth.frustumCulled = false; cloth.receiveShadow = true;
    const group = new T.Group(); group.add(cloth);
    const roll = new T.Mesh(new T.CylinderGeometry(1, 1, 2 * HALF + .7, 20).rotateZ(Math.PI / 2), new T.MeshStandardMaterial({color: '#39699a', roughness: .5}));
    // sandbags along the edges, put down once the cloth is past
    const bags = new T.InstancedMesh(new T.SphereGeometry(.2, 12, 8).scale(1, .46, .58), new T.MeshStandardMaterial({color: '#8b8672', roughness: .95}), 20), m4 = new T.Matrix4();
    group.add(roll, bags);
    group.position.z = centre - LENGTH / 2;
    scene.add(group);
    group.step = (front, lift, clock) => {
      group.front = u.front.value = front; u.lift.value = lift; u.clock.value = clock;
      const left = (LENGTH - front) / LENGTH, R = Math.sqrt(.02 + .2 * left);
      roll.visible = left > .02; roll.scale.set(1, R, R); roll.position.set(0, R, -.05);
      let n = 0;
      for (let i = 0; i < 10; i++) for (const s of [-1, 1]) { const z = 1.6 + 3.1 * i; if (z < front - 6 * lift - .4) bags.setMatrixAt(n++, m4.makeRotationY(1.57 + .3 * Math.sin(5 * i + s)).setPosition(s * (HALF - .3), .14, z)); }
      bags.count = n; bags.instanceMatrix.needsUpdate = true;
    };
    group.step(LENGTH, 0, 0);
    group.dispose = () => { scene.remove(group); map.dispose(); for (const m of [cloth, roll, bags]) { m.geometry.dispose(); m.material.dispose(); } };
    return group;
  }

  /* an umbrella: panels drawn down between the ribs, every other one white */
  function canopy(T, color) {
    const N = 8, rows = 5, across = 4, p = [], c = [];
    const at = (i, j) => {
      const a = (i / across) * 2 * Math.PI / N, t = j / rows, rib = Math.abs(i % across - across / 2) / (across / 2);
      const R = Math.sin(t * 1.12) / Math.sin(1.12) * (1 - .055 * t * (1 - rib)), y = .42 * (Math.cos(t * 1.12) - Math.cos(1.12)) / (1 - Math.cos(1.12)) + .05 * t * t * (1 - rib);
      return [R * Math.sin(a), y, R * Math.cos(a)];
    };
    for (let i = 0; i < N * across; i++) for (let j = 0; j < rows; j++) {
      const k = Math.floor(i / across) % 2, lit = .78 + .22 * (1 - j / rows);
      for (const [x, y] of j ? [[i, j], [i, j + 1], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i + 1, j]] : [[i, 0], [i, 1], [i + 1, 1]]) { p.push(...at(x, y)); c.push(...(k ? [lit, lit, lit] : [lit * .8, lit * .8, lit * .8])); }
    }
    const tint = new T.Color(color);
    for (let i = 0; i < c.length; i += 3) { const k = c[i], white = Math.floor((i / 3) / (c.length / 3 / N)) % 2; if (white) c[i] = c[i + 1] = c[i + 2] = .8 * k; else { c[i] = tint.r * k; c[i + 1] = tint.g * k; c[i + 2] = tint.b * k; } }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('color', new T.Float32BufferAttribute(c, 3));
    g.computeVertexNormals();
    return g;
  }
  /* one in the hand: its handle is at the group's origin */
  function umbrella(T, color) {
    const g = new T.Group(), top = new T.Mesh(canopy(T, color), new T.MeshStandardMaterial({vertexColors: true, roughness: .55, side: T.DoubleSide}));
    top.scale.set(.66, .86, .66); top.position.y = .7;
    const shaft = new T.Mesh(new T.CylinderGeometry(.006, .006, 1.12, 8).translate(0, .52, 0), new T.MeshStandardMaterial({color: '#3a4046', roughness: .4, metalness: .6}));
    const grip = new T.Mesh(new T.CylinderGeometry(.014, .016, .17, 10), new T.MeshStandardMaterial({color: '#15181b', roughness: .7}));
    for (const m of [top, shaft, grip]) { m.castShadow = true; g.add(m); }
    return g;
  }
  /* one across the ground: a shallow cone of seven sides, its nearer half lit */
  function farCanopy(T) {
    const p = [0, .44, 0], c = [1, 1, 1], ix = [];
    for (let i = 0; i < 7; i++) { const a = i * Math.PI * 2 / 7, k = .7 + .2 * Math.cos(2 * a); p.push(Math.sin(a), .1, Math.cos(a)); c.push(k, k, k); ix.push(0, 1 + i, 1 + (i + 1) % 7); }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('color', new T.Float32BufferAttribute(c, 3)); g.setIndex(ix);
    return g;
  }
  /* the crowd's, in the seats with no roof over them: up when it rains. seats: every corner of every spectator, x y z;
     exposure: how much sky each sees (or none given: all of it) */
  function brollies(T, scene, centre, seats, exposure) {
    const r = B3BALL.rng('umbrellas'), MOST = 1400, at = [];
    for (let i = 0; i < 30000 && at.length < MOST; i++) {
      const k = Math.floor(r() * seats.length / 3), y = seats[3 * k + 1];
      if (exposure && exposure[k] < .8) continue;
      at.push([seats[3 * k], y, seats[3 * k + 2]]);
    }
    const open = {value: 0}, mat = new T.MeshBasicMaterial({vertexColors: true, side: T.DoubleSide});
    mat.onBeforeCompile = sh => { sh.uniforms.opened = open; sh.vertexShader = 'uniform float opened;\n' + sh.vertexShader.replace('#include <begin_vertex>', 'float up=smoothstep(0.,.2,opened*1.2-fract(instanceMatrix[3].x*7.3)); vec3 transformed=position*vec3(up,.6+.4*up,up);'); };
    const mesh = new T.InstancedMesh(farCanopy(T), mat, at.length || 1), m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), v = new T.Vector3(), s = new T.Vector3();
    const colors = ['#2b4470', '#2a2f36', '#e9ece9', '#c42b32', '#30363d', '#2f7a55', '#e8b93f', '#3b82c8', '#e4e8ea', '#a63a68', '#5d6b78', '#d9782b'], col = new T.Color();
    at.forEach(([x, y, z], i) => {
      const k = .6 + .16 * r();
      mesh.setMatrixAt(i, m.compose(v.set(x, y + .36, z), q.setFromEuler(e.set(.5 * (r() - .5), r() * 6, .5 * (r() - .5))), s.set(k, 1.5 * k, k)));
      mesh.setColorAt(i, col.set(colors[Math.floor(r() * colors.length)]));
    });
    mesh.count = at.length; mesh.position.z = centre; mesh.frustumCulled = false; mesh.visible = false; mesh.name = 'Umbrellas';
    scene.add(mesh);
    mesh.raise = (k, dusk) => { mesh.visible = k > .02; open.value = k; mat.color.setScalar(.86 - .5 * dusk); };
    return mesh;
  }
  return {shower, lens, sheet, umbrella, brollies, HANDS, EDGE, LENGTH, HALF};
})();
