/* The two optional effects of the 3D view's Sharp graphics (bat3d.js), in one small chain of our own:
     - soft contact shade (ambient occlusion): darker where things meet: under feet and arms, in the folds of the kit;
     - glow (bloom): light above a threshold spreads: the floodlights, the lit stumps, the sun on white kit.
   The scene is drawn once, into a picture with 4 samples a pixel that keeps light brighter than white. The shade is
   worked out from that picture's own depth, at a third to a half of its size, only for what is within FAR metres
   (the players and the square). Everything further, the stands and the sky, is left as it was drawn. The glow is a
   short ladder of ever smaller pictures. One last pass puts them together, with the renderer's own tone mapping and a
   colour grade.

   This took the place of three.js's EffectComposer with GTAOPass and UnrealBloomPass, which drew the whole scene
   twice and cost three times as much. That shade was also taken across the edge of the roof and the sky, so dark
   blocks and doubled edges crawled behind the stadium as the camera moved. */
'use strict';

const B3FX = (() => {
  const FAR = 26, FADE = 17;          // metres from the camera: no shade beyond, full shade up to
  const RADIUS = 0.45, SHADE = 0.8;   // metres round a point that can shade it; how much of the shade is used
  const LADDER = 6;                   // the glow's pictures, each half the size of the one before (the first: a quarter)

  const QUAD = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  // metres in front of the camera, from a depth texture's value
  const DEPTH = `
    uniform highp sampler2D zMap; uniform vec2 clip;
    float away(ivec2 p){ return clip.x * clip.y / (clip.y - texelFetch(zMap, p, 0).r * (clip.y - clip.x)); }`;

  const SHADE_FS = `${DEPTH}
    uniform vec4 lens; uniform vec2 full; uniform float size;      // lens: the projection's scale and shift; size: the radius in pixels at 1 m
    varying vec2 vUv;
    vec3 at(ivec2 p){ float z = away(p); vec2 n = (vec2(p) + 0.5) / full * 2.0 - 1.0; return vec3((n + lens.zw) * z / lens.xy, -z); }
    void main(){
      ivec2 p = ivec2(vUv * full), edge = ivec2(full) - 1;
      vec3 P = at(p);
      float z = -P.z;
      if (z >= ${FAR}.0) { gl_FragColor = vec4(1.0); return; }
      // the surface's direction from its neighbours, on each axis from the nearer side (so it doesn't bend at an edge)
      vec3 l = P - at(max(p - ivec2(1, 0), ivec2(0))), r = at(min(p + ivec2(1, 0), edge)) - P;
      vec3 d = P - at(max(p - ivec2(0, 1), ivec2(0))), u = at(min(p + ivec2(0, 1), edge)) - P;
      vec3 N = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(d.z) < abs(u.z) ? d : u));
      float reach = min(size / z, full.y * 0.16), sum = 0.0;
      // 16 turns of the spiral in a 4 x 4 pattern, which the blur evens out
      ivec2 c = ivec2(gl_FragCoord.xy) & 3;
      float turn = float((c.x * 5 + c.y * 10 + (c.x ^ c.y) * 3) & 15) / 16.0;
      for (int i = 0; i < TAPS; i++) {
        float k = (float(i) + 0.35 + 0.5 * turn) / float(TAPS), a = (float(i) * 0.618034 + turn) * 6.2831853;
        vec3 v = at(clamp(p + ivec2(vec2(cos(a), sin(a)) * reach * k), ivec2(0), edge)) - P;
        float m = dot(v, v) + 1e-5;
        sum += max(0.0, dot(N, v) * inversesqrt(m) - 0.12 - 0.002 * z) * max(0.0, 1.0 - m / ${(RADIUS * RADIUS * 1.6).toFixed(4)});
      }
      float s = 1.0 - clamp(sum * 2.3 / float(TAPS), 0.0, 1.0);
      s = mix(s, 1.0, smoothstep(${FADE}.0, ${FAR}.0, z));
      float q = z / ${FAR}.0 * 255.0;
      gl_FragColor = vec4(s, floor(q) / 255.0, fract(q), 1.0);
    }`;
  const UNPACK = 'float gone(vec4 t){ return (t.g * 255.0 + t.b) / 255.0; }';
  // 4 x 4, only from what is about as far away
  const BLUR_FS = `
    uniform sampler2D map; ${UNPACK}
    void main(){
      ivec2 p = ivec2(gl_FragCoord.xy), edge = textureSize(map, 0) - 1;
      vec4 t = texelFetch(map, p, 0);
      float z = gone(t), sum = 0.0, all = 0.0;
      if (z < 0.999) {
        for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
          vec4 o = texelFetch(map, clamp(p + ivec2(x, y), ivec2(0), edge), 0);
          float w = max(0.0, 1.0 - abs(gone(o) - z) * 90.0) + 1e-4;
          sum += o.r * w; all += w;
        }
        t.r = sum / all;
      }
      gl_FragColor = t;
    }`;
  // the picture's light above the threshold, four 2 x 2 averages: every pixel of the quarter-size block counts
  // (max first: a pixel whose light could not be worked out counts as dark, not as the brightest there is)
  const BRIGHT_FS = `
    uniform sampler2D map; uniform vec2 px; uniform float least; varying vec2 vUv;
    vec3 over(vec2 o){ vec3 c = min(max(texture2D(map, vUv + o * px).rgb, vec3(0.0)), vec3(24.0)); float v = dot(c, vec3(0.2126, 0.7152, 0.0722)); return c * smoothstep(least, least + 0.01, v); }
    void main(){ gl_FragColor = vec4((over(vec2(-1.0, -1.0)) + over(vec2(1.0, -1.0)) + over(vec2(-1.0, 1.0)) + over(vec2(1.0, 1.0))) * 0.25, 1.0); }`;
  const DOWN_FS = `
    uniform sampler2D map; uniform vec2 px; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(map, vUv).rgb * 4.0;
      c += texture2D(map, vUv + px * vec2(-1.0, -1.0)).rgb + texture2D(map, vUv + px * vec2(1.0, -1.0)).rgb
         + texture2D(map, vUv + px * vec2(-1.0, 1.0)).rgb + texture2D(map, vUv + px * vec2(1.0, 1.0)).rgb;
      gl_FragColor = vec4(c / 8.0, 1.0);
    }`;
  // this step of the ladder and the one below it, spread
  const UP_FS = `
    uniform sampler2D map, below; uniform vec2 px; uniform float own, next; varying vec2 vUv;
    void main(){
      vec3 c = vec3(0.0);
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
        c += texture2D(below, vUv + px * vec2(x, y)).rgb * float((2 - abs(x)) * (2 - abs(y)));
      gl_FragColor = vec4(texture2D(map, vUv).rgb * own + c / 16.0 * next, 1.0);
    }`;
  /* the grade, in display colours: a gentle S-curve, a little more colour, warm light and cool shade by day, cooler at
     night */
  const LAST_FS = `
    uniform sampler2D map;
    #ifdef GLOW
      uniform sampler2D glow; uniform float strength;
    #endif
    #ifdef SHADES
      ${DEPTH} uniform sampler2D shade; ${UNPACK}
      float shadeAt(ivec2 p){
        float z = away(p) / ${FAR}.0;
        if (z >= 1.0) return 1.0;
        vec2 s = vec2(textureSize(shade, 0)), q = (vec2(p) + 0.5) / vec2(textureSize(map, 0)) * s - 0.5, f = fract(q);
        ivec2 b = ivec2(floor(q)), edge = ivec2(s) - 1;
        float sum = 0.0, all = 0.0;
        for (int i = 0; i < 4; i++) {
          ivec2 o = ivec2(i & 1, i >> 1);
          vec4 t = texelFetch(shade, clamp(b + o, ivec2(0), edge), 0);
          vec2 k = mix(1.0 - f, f, vec2(o));
          float w = k.x * k.y * (max(0.0, 1.0 - abs(gone(t) - z) * 90.0) + 1e-3);
          sum += t.r * w; all += w;
        }
        return mix(1.0, sum / all, ${SHADE});
      }
    #endif
    uniform float gCurve, gSat, gWarm; varying vec2 vUv;
    void main(){
      ivec2 p = ivec2(gl_FragCoord.xy);
      gl_FragColor = vec4(texelFetch(map, p, 0).rgb, 1.0);
      #ifdef SHADES
        gl_FragColor.rgb *= shadeAt(p);
      #endif
      #ifdef GLOW
        gl_FragColor.rgb += texture2D(glow, vUv).rgb * strength;
      #endif
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      vec3 c = clamp(gl_FragColor.rgb, 0.0, 1.0);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, gSat);
      c = mix(c, c * c * (3.0 - 2.0 * c), gCurve);
      c += gWarm * (vec3(0.025, 0.008, -0.02) * smoothstep(0.45, 1.0, l) + vec3(-0.012, 0.0, 0.02) * (1.0 - smoothstep(0.0, 0.4, l)));
      gl_FragColor.rgb = clamp(c, 0.0, 1.0);
    }`;

  function build(T, renderer) {
    const gl = renderer.getContext(), floats = !!gl.getExtension('EXT_color_buffer_float');
    // 4 bytes a pixel where the card can draw to it, in place of 8: half the traffic for the same picture
    const light = floats ? {format: T.RGBFormat, type: T.UnsignedInt101111Type} : {type: T.HalfFloatType};
    const cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new T.Mesh(new T.PlaneGeometry(2, 2)), stage = new T.Scene();
    quad.frustumCulled = false; stage.add(quad);
    const pass = (fragmentShader, uniforms, defines = {}) => new T.ShaderMaterial({vertexShader: QUAD, fragmentShader, defines, depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, {value}]))});
    const V2 = () => new T.Vector2();
    const M = {
      shade: pass(SHADE_FS, {zMap: null, clip: V2(), lens: new T.Vector4(), full: V2(), size: 1}, {TAPS: 9}),
      blur: pass(BLUR_FS, {map: null}),
      bright: pass(BRIGHT_FS, {map: null, px: V2(), least: 1.4}),
      down: pass(DOWN_FS, {map: null, px: V2()}),
      up: pass(UP_FS, {map: null, below: null, px: V2(), own: 1, next: 1}),
      keep: pass('uniform sampler2D map; void main(){ gl_FragColor = texelFetch(map, ivec2(gl_FragCoord.xy), 0); }', {map: null}),
      last: pass(LAST_FS, {map: null, glow: null, strength: 0.2, zMap: null, clip: V2(), shade: null, gCurve: 0.22, gSat: 1.08, gWarm: 1}),
    };
    M.last.toneMapped = true;
    const small = {minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false};
    let main = null, dark = [], down = [], up = [], spread = 0.4;
    const draw = (m, to) => { quad.material = m; renderer.setRenderTarget(to); renderer.render(stage, cam); };
    const drop = () => { for (const t of [main, ...dark, ...down, ...up]) t?.dispose(); main?.depthTexture?.dispose(); main = null; dark = []; down = []; up = []; };
    const fx = {
      shade: true, glow: true,
      get target() { return main; },
      /* the pictures' sizes, from the drawn picture's. With more than one pixel a point the edges need less help: 2
         samples in place of 4. */
      size(w, h, dense) {
        const samples = dense ? 2 : 4, key = [w, h, samples, fx.shade, fx.glow].join();
        if (main && fx.key === key) return;
        drop(); fx.key = key;
        main = new T.WebGLRenderTarget(w, h, {...light, samples, minFilter: T.LinearFilter, magFilter: T.LinearFilter, resolveDepthBuffer: fx.shade});
        if (fx.shade) {
          main.depthTexture = new T.DepthTexture(w, h);
          const k = Math.max(2, Math.min(w, h) / 480), a = Math.ceil(w / k), b = Math.ceil(h / k);
          dark = [0, 1].map(() => new T.WebGLRenderTarget(a, b, {minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: false}));
        }
        if (fx.glow) for (let i = 0, a = w / 4, b = h / 4; i < LADDER && Math.min(a, b) >= 4; i++, a /= 2, b /= 2) {
          const t = () => new T.WebGLRenderTarget(Math.ceil(a), Math.ceil(b), {...light, ...small});
          down.push(t()); up.push(t());
        }
        up.pop()?.dispose();
        for (const [k, on] of [['SHADES', fx.shade], ['GLOW', down.length > 0]]) if (on !== (k in M.last.defines)) {
          if (on) M.last.defines[k] = ''; else delete M.last.defines[k];
          M.last.needsUpdate = true;
        }
      },
      night(n) {
        const u = M.last.uniforms;
        u.strength.value = n ? 0.32 : 0.2; spread = n ? 0.5 : 0.4; M.bright.uniforms.least.value = n ? 1.3 : 1.4;
        u.gCurve.value = n ? 0.18 : 0.22; u.gSat.value = n ? 1.02 : 1.08; u.gWarm.value = n ? -0.6 : 1;
      },
      render(scene, camera) {
        const was = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate, L = M.last.uniforms;
        renderer.setRenderTarget(main);
        renderer.render(scene, camera);
        renderer.shadowMap.autoUpdate = false;
        L.map.value = main.texture;
        if (fx.shade) {
          const e = camera.projectionMatrix.elements, u = M.shade.uniforms;
          u.zMap.value = L.zMap.value = main.depthTexture;
          u.clip.value.set(camera.near, camera.far); L.clip.value.copy(u.clip.value);
          u.lens.value.set(e[0], e[5], e[8], e[9]); u.full.value.set(main.width, main.height);
          u.size.value = RADIUS * e[5] * main.height / 2;
          draw(M.shade, dark[0]);
          M.blur.uniforms.map.value = dark[0].texture;
          draw(M.blur, dark[1]);
          L.shade.value = dark[1].texture;
        }
        if (down.length) {
          const n = down.length, D = M.down.uniforms, U = M.up.uniforms;
          M.bright.uniforms.map.value = main.texture; M.bright.uniforms.px.value.set(1 / main.width, 1 / main.height);
          draw(M.bright, down[0]);
          for (let i = 1; i < n; i++) { D.map.value = down[i - 1].texture; D.px.value.set(1 / down[i - 1].width, 1 / down[i - 1].height); draw(M.down, down[i]); }
          // each step's share: the near ones more, evened out by the spread
          const share = i => { const f = 1 - i / LADDER; return f + (1.2 - 2 * f) * spread; };
          for (let i = n - 2; i >= 0; i--) {
            const below = i === n - 2 ? down[n - 1] : up[i + 1];
            U.map.value = down[i].texture; U.below.value = below.texture; U.px.value.set(1 / below.width, 1 / below.height);
            U.own.value = share(i); U.next.value = i === n - 2 ? share(n - 1) : 1;
            draw(M.up, up[i]);
          }
          L.glow.value = up[0].texture;
        }
        draw(M.last, was);
        renderer.setRenderTarget(was);
        renderer.shadowMap.autoUpdate = auto;
      },
      // the picture as last drawn, kept in `to` (without one: a new, empty picture to keep it in)
      copy(to) {
        if (!to) return new T.WebGLRenderTarget(main.width, main.height, {...light, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: false});
        M.keep.uniforms.map.value = main.texture; draw(M.keep, to); return to;
      },
      dispose() { drop(); quad.geometry.dispose(); for (const m of Object.values(M)) m.dispose(); },
    };
    return fx;
  }
  return {build};
})();
