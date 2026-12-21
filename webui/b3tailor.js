/* Close meshes from scripts/build_tailoring.py. The existing body remains the
   animation and equipment cage, and supplies the distance and shadow passes. */
const B3TAILOR = (() => {
  let T, recipe;
  const faces=new Map();
  const cache = new Map(), materials = new WeakMap();

  function load(three, buffer) {
    if (!buffer || new DataView(buffer).getUint32(0) !== 0x46495431) return;
    T = three;
    const size = new DataView(buffer).getUint32(4,true), base = size+8;
    const info = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,8,size)));
    for (const part of Object.values(info.parts)) {
      const {n,t}=part;
      part.pair = new Uint16Array(buffer,base+part.pair,2*n);
      part.delta = new Int16Array(buffer,base+part.delta,3*n);
      part.normal = new Int8Array(buffer,base+part.normal,3*n);
      part.index = new Uint16Array(buffer,base+part.index,3*t);
      if (part.pair.some(i=>i>=info.count) || part.index.some(i=>i>=n)) return;
    }
    recipe=info;
  }

  // Each new midpoint inherits up to eight influences. Keep the strongest
  // four, renormalised, with identical results on both sides of UV seams.
  function layout(source, regions) {
    const count = recipe.count+Object.values(recipe.parts).reduce((s,p)=>s+p.n,0);
    const {skinIndex,skinWeight,uv}=source.attributes;
    const J=new Uint16Array(count*4), W=new Float32Array(count*4), U=new Float32Array(count*2);
    J.set(skinIndex.array); W.set(skinWeight.array); U.set(uv.array);
    const groups=[], indices=[], compact=[], compactGroups=[], joint=new Uint16Array(8), weight=new Float32Array(8);
    let first=recipe.count;
    for (const g of source.groups) {
      const part=recipe.parts[regions[g.materialIndex]], start=indices.length;
      if (!part) {
        for(let i=0;i<g.count;i++) indices.push(source.index.array[g.start+i]);
      } else {
        part.first=first;
        for (const i of part.index) indices.push(first+i);
        for(let i=0;i<part.n;i++){
          const a=part.pair[2*i], b=part.pair[2*i+1], k=first+i;
          U[2*k]=(U[2*a]+U[2*b])*.5;
          U[2*k+1]=(U[2*a+1]+U[2*b+1])*.5;
          weight.fill(0);
          let n=0;
          for (let j=0;j<8;j++){
            const s=(j<4?a:b)*4+(j%4);
            if (!W[s]) continue;
            let ix=0;
            while(ix<n && joint[ix]!==J[s]) ix++;
            if(ix===n) joint[n++]=J[s];
            weight[ix]+=W[s];
          }
          let total=0;
          for(let j=0;j<Math.min(n,4);j++){
            let best=0;
            for(let x=1;x<n;x++) if(weight[x]>weight[best]) best=x;
            J[4*k+j]=joint[best]; W[4*k+j]=weight[best];
            total+=weight[best]; weight[best]=0;
          }
          for(let j=0;j<4;j++) W[4*k+j]/=total;
        }
        first+=part.n;
      }
      groups.push([start,indices.length-start,g.materialIndex]);
      // The first vertices of each refined part are the sculpted original
      // corners. Connect them directly for a cheaper intermediate silhouette.
      const simpleStart=compact.length;
      if(part && regions[g.materialIndex]!=='shirt') {
        const remap=new Uint32Array(recipe.count);
        for(let j=0;j<part.n && part.pair[2*j]===part.pair[2*j+1];j++) remap[part.pair[2*j]]=part.first+j;
        for(let j=0;j<g.count;j++) compact.push(remap[source.index.array[g.start+j]]);
      } else {
        for(let j=start;j<indices.length;j++) compact.push(indices[j]);
      }
      compactGroups.push([simpleStart,compact.length-simpleStart,g.materialIndex]);
    }
    return {count, groups, compactGroups, compact:new T.BufferAttribute(count<65536?new Uint16Array(compact):new Uint32Array(compact),1), indices:new T.BufferAttribute(count<65536?new Uint16Array(indices):new Uint32Array(indices),1),
      uv:new T.BufferAttribute(U,2),skinIndex:new T.BufferAttribute(J,4),skinWeight:new T.BufferAttribute(W,4)};
  }

  function geometry(source,regions) {
    if (cache.has(source)) {
      const hit=cache.get(source);
      cache.delete(source); cache.set(source,hit);
      return hit;
    }
    const common=recipe.layout ||= layout(source,regions);
    const geo=new T.BufferGeometry(), P=new Float32Array(3*common.count), N=new Float32Array(P.length);
    P.set(source.attributes.position.array); N.set(source.attributes.normal.array);
    for(const p of Object.values(recipe.parts)){
      for(let i=0;i<p.n;i++){
        const a=3*p.pair[2*i], b=3*p.pair[2*i+1], dst=3*(p.first+i);
        for(let k=0;k<3;k++){
          P[dst+k]=(P[a+k]+P[b+k])*.5+p.delta[3*i+k]*.00001;
          N[dst+k]=p.normal[3*i+k]/127;
        }
      }
    }
    geo.setAttribute('position',new T.BufferAttribute(P,3));
    geo.setAttribute('normal',new T.BufferAttribute(N,3));
    for (const name of ['uv','skinIndex','skinWeight']) geo.setAttribute(name,common[name]);
    geo.setIndex(common.indices);
    for(const group of common.groups) geo.addGroup(...group);
    geo.boundingSphere=source.boundingSphere.clone();
    const simple=new T.BufferGeometry();
    for(const [name,a] of Object.entries(geo.attributes)) simple.setAttribute(name,a);
    simple.boundingSphere=geo.boundingSphere;
    simple.setIndex(common.compact);
    for(const group of common.compactGroups) simple.addGroup(...group);
    geo.compact=simple;
    cache.set(source,geo);
    if(cache.size>5){
      const [key,old]=cache.entries().next().value;
      old.compact.dispose();old.dispose();cache.delete(key);
    }
    return geo;
  }

  function detail(f,level,regions,compact) {
    if (!recipe || !f.trim || f.body.mesh.geometry.attributes.position.count!==recipe.count) return false;
    const bd=f.body, m=bd.mesh;
    if(level===1 || level===0) bd.tailored ||= m.material.map((mat,i)=>finish(mat,regions[i]));
    if(level===1) bd.lo.material=bd.tailored;
    if (level===0 && !bd.close && m.geometry.attributes.position.count===recipe.count) {
      const mats=bd.tailored;
      bd.refined=geometry(m.geometry,regions);
      const o=bd.close=new T.SkinnedMesh(bd.refined,mats);
      o.bind(m.skeleton,m.bindMatrix);
      B3BODY.cullRound(o);
      m.parent.add(o);
    }
    if (bd.close) {
      bd.close.visible=level===0;
      bd.close.geometry=compact ? bd.refined.compact : bd.refined;
    }
    return !!bd.close;
  }
  // All cuts and logos are in the bind pose. Fabric moves with the mesh.
  const jersey = `
    vec3 p=vRest, n=normalize(vRestN);
    float x=abs(p.x), y=p.y;
    vec3 dye=diffuseColor.rgb;
    vec3 ink=vec3(.008,.017,.039);
    float side=abs(p.z-.012);
    float sleeve=.68*x-.73*y;
    float shoulder=y+.55*x;
    float collar=length(vec2(x/.085,(p.z-.015)/.075));
    float wave=y-.39*x-.012*sin(18.*x);
    float lines=smoothstep(.12,.17,fract(wave*24.))*(1.-smoothstep(.68,.75,fract(wave*24.)));
    vec3 col=dye*mix(.57,1.14,smoothstep(.98,1.33,y));
    col*=1.-.135*lines*(1.-smoothstep(1.15,1.3,y));
    if (side<.054 && x>.094 && y<1.29) {
      col=mix(ink,dye,.24);
      if(side>.047) col=kAccent;
    }
    // Raglan shoulders and two fine seams running down the sleeves.
    float cut=shoulder-.032*smoothstep(.115,.24,x);
    if(cut>1.456) {
      col=mix(ink,kAccent,.68);
      if(cut<1.463) col=mix(kAccent,dye,.73);
      if(abs(cut-1.47)<.0016) col=vec3(.83,.78,.6);
    }
    if(x>.21 && y>1.19) {
      float cuff=sleeve+.006*sin(20.*p.z);
      if (cuff>-.797) col=mix(ink,dye,.20);
      if (cuff>-.778) col=kAccent;
      if (abs(cuff+.783)<.002) col=kText;
      if (abs(cuff+.735)<.0022) col=ink;
    }
    if(y>1.372 && collar<1.26) {
      col=ink*(1.+.16*cos(420.*x));
      if(abs(collar-1.19)<.03) col=kAccent;
      if(abs(collar-1.10)<.02) col=vec3(.88,.63,.24);
    }
    if(n.z<-.25 && p.z<-.02 && x<.16 && y>1.1 && y<1.42){
      vec4 label=texture2D(kTex,vec2((.5-p.x/.32)*.5,(y-1.1)/.32));
      col=mix(col,kText,label.a);
    }
    if(n.z>.25 && p.z>.03) {
      vec2 chest=vec2((p.x-.081)/.077+.5,(y-1.343)/.077+.5);
      if(all(greaterThan(chest,vec2(0.))) && all(lessThan(chest,vec2(1.)))) {
        vec4 badge=texture2D(kTex,vec2(.5+chest.x*.5,chest.y));
        col=mix(col,badge.rgb,badge.a);
      }
      if(x<.145 && y>1.211 && y<1.304) {
        vec4 front=texture2D(kFront,vec2(p.x/.29+.5,(y-1.211)/.093));
        col=mix(col,front.rgb,front.a);
      }
      float crest=y-abs(p.x+.082)*.56;
      if(abs(p.x+.082)<.018 && (abs(crest-1.339)<.0028 || abs(crest-1.349)<.0028)) col=kText;
    }
    float grain=cos(1100.*(p.x+p.z))*cos(1060.*p.y);
    col*=1.+.055*grain*(1.-smoothstep(.001,.004,fwidth(p.y)));
    diffuseColor.rgb=col;`;
  const trousers = `
    vec3 p=vRest, n=normalize(vRestN);
    float edge=abs(n.z+.08);
    if(n.x*sign(p.x)>.65 && p.y>.135){
      float width=.14+.13*smoothstep(.32,.86,p.y);
      if(edge<width) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.005,.012,.025),.73);
      if(abs(edge-width)<.035) diffuseColor.rgb=kAccent;
      if(edge<.05) diffuseColor.rgb=mix(diffuseColor.rgb,kAccent,.52);
    }
    diffuseColor.rgb*=.8+.2*smoothstep(.12,.8,p.y);`;

  const face = `
    vec3 p=vRest;
    float x=abs(p.x), y=p.y, z=p.z;
    #ifdef USE_MAP
      vec2 faceUv=(vMapUv-vec2(.75,.375))*4.;
      float edge=min(min(faceUv.x,faceUv.y),min(1.-faceUv.x,1.-faceUv.y));
      if(edge>0. && y>1.48 && z>.045 && portraitReady) {
        vec3 hi=texture2D(portrait,faceUv).rgb*diffuse;
        diffuseColor.rgb=mix(diffuseColor.rgb,hi,smoothstep(0.,.055,edge)*smoothstep(1.48,1.51,y));
      }
    #endif
    if(y>1.46 && z>.05 && x<.091){
      float brow=length(vec2((x-.031)/.024,(y-1.626)/.011));
      float cheek=length(vec2((x-.046)/.027,(y-1.588)/.024));
      float mouth=length(vec2(x/.027,(y-1.547)/.007));
      float chin=1.-smoothstep(1.516,1.544,y);
      float temple=smoothstep(.046,.079,x)*(1.-smoothstep(1.57,1.63,y));
      float lip=(1.-smoothstep(.69,1.12,mouth))*smoothstep(.107,.128,z);
      vec3 skinTone=diffuseColor.rgb;
      skinTone*=1.-.19*exp(-brow*brow);
      skinTone*=mix(vec3(1.),vec3(1.11,.94,.89),exp(-cheek*cheek));
      skinTone=mix(skinTone,skinTone*vec3(1.08,.66,.68),lip*.63);
      // Use filtered grain at close range and the average colour at distance.
      vec2 grainUV=vec2(p.x+p.z*.56,y+p.z*.36)*770.;
      float noise=fract(sin(dot(floor(grainUV),vec2(12.9898,78.233)))*43758.5453);
      float fine=1.-smoothstep(.4,1.6,length(fwidth(grainUV)));
      float line=1.551+.058*smoothstep(.018,.074,x);
      float jaw=(1.-smoothstep(line-.006,line+.012,y))*smoothstep(1.468,1.51,y);
      float moustache=smoothstep(1.546,1.559,y)*(1.-smoothstep(1.558,1.567,y))*(1.-smoothstep(.019,.031,x));
      float beard=max(max(jaw,temple),moustache)*(1.-lip)*smoothstep(.058,.091,z);
      float amount=clamp(beard*kText.r*(1.08+.21*chin+fine*(noise-.5)*.68),0.,.94);
      diffuseColor.rgb=mix(skinTone*(1.+.11*(noise-.5)*fine), kAccent*.7+skinTone*.08,amount);
    }`;

  function finish(base,region) {
    if(!['shirt','trousers','skin','eye','hair'].includes(region)) return base;
    if(materials.has(base)) return materials.get(base);
    const m=base.clone();
    if(region==='shirt'||region==='trousers'){
      m.normalScale.setScalar(.45);
      m.aoMapIntensity=.47;
      m.roughness=.81;
    }
    let portrait;
    if(region==='skin'){
      m.roughness=.56;
      const source=base.map?.image?.src?.match(/skin_(light|mid|dark)\.jpg/);
      if(source && !faces.has(source[1])){
        const entry={map:{value:base.map},ready:{value:false}};
        faces.set(source[1],entry);
        new T.TextureLoader().load('/ui/b3tex/face_'+source[1]+'.jpg',tex=>{
          tex.colorSpace=T.SRGBColorSpace;
          tex.anisotropy=4;
          entry.map.value=tex;
          entry.ready.value=true;
        });
      }
      portrait=faces.get(source?.[1]);
    }
    if(region==='eye') m.roughness=.13;
    if(region==='hair'){
      m.alphaToCoverage=false;
      m.alphaTest=.02;
      m.transparent=true;
      m.depthWrite=false;
      m.forceSinglePass=true;
    }
    m.onBeforeCompile=(sh,renderer)=>{
      base.onBeforeCompile(sh,renderer);
      if(region==='eye'){
        sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`
          float glint=0.;
          #ifdef USE_MAP
            vec2 iris=(vMapUv-(vMapUv.x>.5?vec2(.707,.705):vec2(.291,.291)))/.114;
            float radius=length(iris);
            if(radius<1.) {
              float fibers=sin(atan(iris.y,iris.x)*62.+radius*7.);
              outgoingLight+=vec3(.049,.022,.007)*smoothstep(.24,.44,radius)*(1.-smoothstep(.72,.99,radius))*(1.+.3*fibers);
              outgoingLight*=.87;
              glint=exp(-140.*dot(iris-vec2(-.24,.27),iris-vec2(-.24,.27)));
              glint+=.32*exp(-225.*dot(iris-vec2(.14,.36),iris-vec2(.14,.36)));
            }
          #endif
          outgoingLight = outgoingLight*.82 + diffuseColor.rgb*.16 + vec3(.94,.98,1.)*glint*.56;
          #include <opaque_fragment>`);
        return;
      }
      if(region==='hair'){
        sh.vertexShader='varying vec3 scalp;\n'+sh.vertexShader.replace('#include <begin_vertex>','scalp=position;\n#include <begin_vertex>');
        sh.fragmentShader='varying vec3 scalp;\n'+sh.fragmentShader;
        sh.fragmentShader=sh.fragmentShader.replace('#include <color_fragment>',`
          #include <color_fragment>
          float cutNoise=fract(sin(dot(floor(scalp.yz*2150.),vec2(45.1,96.7)))*5048.42);
          float templeLine=1.612+.046*smoothstep(.072,.117,scalp.z);
          float fade=smoothstep(templeLine-.004,templeLine+.027,scalp.y);
          diffuseColor.a*=clamp(fade+.27*(cutNoise-.5),0.,1.);
          diffuseColor.rgb*=.10+.20*cutNoise;`);
        return;
      }
      if(region==='skin' && !sh.uniforms.kText){
        sh.uniforms.kText={value:new T.Color(0,0,0)};
        sh.uniforms.kAccent={value:new T.Color(0,0,0)};
        sh.vertexShader='varying vec3 vRest;\n'+sh.vertexShader.replace('#include <begin_vertex>','vRest=position;\n#include <begin_vertex>');
        sh.fragmentShader='uniform vec3 kText,kAccent; varying vec3 vRest;\n'+sh.fragmentShader;
      }
      if(region==='skin'){
        sh.uniforms.portrait=portrait?.map || {value:base.map};
        sh.uniforms.portraitReady=portrait?.ready || {value:false};
        sh.fragmentShader='uniform sampler2D portrait; uniform bool portraitReady;\n'+sh.fragmentShader;
      }
      const brush=region==='shirt'?jersey:region==='trousers'?trousers:face;
      sh.fragmentShader=sh.fragmentShader.replace(/#include <color_fragment>[\s\S]*?#include <alphamap_fragment>/,
        '#include <color_fragment>\n'+brush+'\n#include <alphamap_fragment>');
      if(region==='skin') sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`
        outgoingLight += diffuseColor.rgb * vec3(.12,.105,.1);
        #include <opaque_fragment>`);
    };
    m.customProgramCacheKey=()=> 'match-close-'+region+'-'+base.customProgramCacheKey();
    materials.set(base,m);
    return m;
  }

  return {load,detail};
})();
