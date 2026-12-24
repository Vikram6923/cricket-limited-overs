/* Close meshes from scripts/build_tailoring.py. The existing body remains the
   animation and equipment cage, and supplies the distance and shadow passes. */
const B3TAILOR = (() => {
  let T, recipe, hiddenShoe;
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
      if(part.scan!=null) part.scan=new Uint16Array(buffer,base+part.scan,3*n);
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
    let scanUv;
    const skin=recipe.parts.skin;
    if(skin?.scan){
      const coords=new Uint16Array(3*count);
      coords.set(skin.scan,skin.first*3);
      scanUv=new T.BufferAttribute(coords,3,true);
    }
    return {count, groups, compactGroups, scanUv, compact:new T.BufferAttribute(count<65536?new Uint16Array(compact):new Uint32Array(compact),1), indices:new T.BufferAttribute(count<65536?new Uint16Array(indices):new Uint32Array(indices),1),
      uv:new T.BufferAttribute(U,2),skinIndex:new T.BufferAttribute(J,4),skinWeight:new T.BufferAttribute(W,4)};
  }

  /* A player from about 110 to 330 pixels tall: the close body's vertices gathered into small cells (15 mm, 8 on the
     head), the one nearest each cell's middle standing for all of it, part by part so no seam opens, and the
     triangles left with three corners kept. A cell is then about two pixels at the most. 48,045 triangles become
     about 15,000; the eyes, brows and lashes are left whole. The clothes, faces and materials are the close body's. */
  const WHOLE=new Set(['eye','brow','lash']);
  function gathered(P,common,regions) {
    const from=common.compact.array, best=new Map(), stand=new Uint32Array(common.count), done=new Int8Array(common.count).fill(-1);
    const out=[], groups=[];
    for(const [start,count,m] of common.compactGroups){
      const s0=out.length;
      if(WHOLE.has(regions[m])) for(let i=start;i<start+count;i++) out.push(from[i]);
      else {
        best.clear();
        const keyOf=i=>{
          const y=P[3*i+1], c=y>1.5 ? .0085 : .0155;
          const x=Math.floor(P[3*i]/c), h=Math.floor(y/c), z=Math.floor(P[3*i+2]/c);
          const d=(P[3*i]/c-x-.5)**2+(y/c-h-.5)**2+(P[3*i+2]/c-z-.5)**2;
          return [((x+512)*1024+h+128)*1024+z+512,d];
        };
        for(let i=start;i<start+count;i++){
          const v=from[i];
          if(done[v]===m) continue;
          done[v]=m;
          const [k,d]=keyOf(v), b=best.get(k);
          if(!b || d<b[1]) best.set(k,[v,d]);
        }
        for(let i=start;i<start+count;i++) stand[from[i]]=best.get(keyOf(from[i])[0])[0];
        const seen=new Set();
        for(let i=start;i<start+count;i+=3){
          const a=stand[from[i]], b=stand[from[i+1]], c=stand[from[i+2]];
          if(a===b || b===c || a===c) continue;
          const key=a<b&&a<c ? (a*65536+b)*65536+c : b<c ? (b*65536+c)*65536+a : (c*65536+a)*65536+b;
          if(seen.has(key)) continue;
          seen.add(key); out.push(a,b,c);
        }
      }
      groups.push([s0,out.length-s0,m]);
    }
    return {index:new T.BufferAttribute(common.count<65536 ? new Uint16Array(out) : new Uint32Array(out),1),groups};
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
    if(common.scanUv) geo.setAttribute('scanUv',common.scanUv);
    for (const name of ['uv','skinIndex','skinWeight']) geo.setAttribute(name,common[name]);
    geo.setIndex(common.indices);
    for(const group of common.groups) geo.addGroup(...group);
    geo.boundingSphere=source.boundingSphere.clone();
    const share=(index,groups)=>{
      const g=new T.BufferGeometry();
      for(const [name,a] of Object.entries(geo.attributes)) g.setAttribute(name,a);
      g.boundingSphere=geo.boundingSphere;
      g.setIndex(index);
      for(const group of groups) g.addGroup(...group);
      return g;
    };
    geo.compact=share(common.compact,common.compactGroups);
    const mid=common.mid ||= gathered(P,common,regions);
    geo.mid=share(mid.index,mid.groups);
    cache.set(source,geo);
    if(cache.size>16){
      const [key,old]=cache.entries().next().value;
      old.compact.dispose();old.mid.dispose();old.dispose();cache.delete(key);
    }
    return geo;
  }

  // Uniforms are isolated by role. One shared eye or skin material may be
  // worn by both players, who look in different directions on the same frame.
  const roles=new Map();
  function actor(f) {
    const role=f.actorKey || f.faceRole;
    if(!roles.has(role)) roles.set(role,{
      state:{value:new T.Vector4()}, eye:{value:new T.Vector3()},
      mats:new WeakMap(), inverse:new T.Matrix4(), local:new T.Vector3()
    });
    return roles.get(role);
  }

  function fitEyes(f,regions) {
    const geo=f.body.mesh.geometry;
    const group=geo.groups.find(g=>g.materialIndex===regions.indexOf('lash'));
    const min=new T.Vector3(Infinity,Infinity,Infinity), max=min.clone().negate();
    const v=new T.Vector3();
    for(let i=group.start;i<group.start+group.count;i++){
      v.fromBufferAttribute(geo.attributes.position,geo.index.array[i]);
      v.x=Math.abs(v.x);
      min.min(v);max.max(v);
    }
    // Midpoint of the lashes, and the half width of a custom player's eye.
    return new T.Vector3((min.x+max.x)*.5,(min.y+max.y)*.5,(max.x-min.x)*.5);
  }

  function expression(role,stage,time,runup,seed) {
    const bat=role==='bat';
    const lead=bat ? .63 : .84, shift=(seed%7)*.023;
    let elapsed=-1, focus=0;
    if(stage==='ready'){
      elapsed=(time+(bat?1.43:2.36)+shift)%3.79-.02;
    } else if(stage==='runup'){
      elapsed=time-(runup-lead-shift);
      focus=T.MathUtils.smoothstep(time,runup-.64,runup-.11);
    } else if(stage==='flight'||stage==='wait') focus=1;
    else if(stage==='post'){
      elapsed=(time+3.9-(bat ? .91 : 1.32)-shift)%3.9;
      focus=1-T.MathUtils.smoothstep(time,.16,.73);
    }
    const blink=T.MathUtils.smoothstep(elapsed,0,.059)*(1-T.MathUtils.smoothstep(elapsed,.082,.193));
    return [blink,focus];
  }

  function update(f,s) {
    if(!f.faceRole || !f.body?.tailored) return;
    const time=s.st==='ready'?s.idleT:s.st==='runup'?s.realT:s.postT;
    const [blink,focus]=expression(f.faceRole,s.st,time||0,s.runup||0,Number(s.q?.id)||0);
    const look=f.lookState;
    look.z=blink;look.w=focus;
    // During the approach, follow the other player. Only track the ball
    // once it is in play. Leave the animated head and hand bones untouched.
    if(s.ballM.visible && (s.st==='flight'||s.st==='post'||s.st==='wait')) f.gazeTarget.copy(s.ballM.position);
    else {
      const other=s.figs[f.faceRole==='bat'?'bowl':'bat'];
      if(other) f.gazeTarget.copy(other.g.position).y+=1.55;
    }
  }

  function drive(f,mesh,regions) {
    const a=actor(f);
    f.eyeFit ||= fitEyes(f,regions);
    f.lookState ||= new T.Vector4(0,0,0,0);
    f.gazeTarget ||= new T.Vector3();
    // The renderer has updated the pose hierarchy by this point. Read the
    // target in skull coordinates, limiting rotation at the socket edges.
    mesh.onBeforeRender=()=>{
      const local=a.local.copy(f.gazeTarget).applyMatrix4(a.inverse.copy(f.faceFrame.matrixWorld).invert());
      const dist=Math.max(.35,local.length());
      const horizontal=local.x/dist, vertical=(local.y+.016)/dist;
      const weight=T.MathUtils.smoothstep(local.z/dist,-.25,.25);
      f.lookState.x=T.MathUtils.clamp(horizontal,-.34,.34)*weight;
      f.lookState.y=T.MathUtils.clamp(vertical,-.25,.19)*weight;
      a.state.value.copy(f.lookState);
      a.eye.value.copy(f.eyeFit);
    };
  }

  const motionVS=`
    uniform vec4 gaze;
    uniform vec3 eyeFit;
  `;
  const lids=`
    float eyeX=(abs(position.x)-eyeFit.x)/eyeFit.z;
    float eyeY=position.y-eyeFit.y;
    float reach=(1.-smoothstep(.72,1.15,abs(eyeX)))*smoothstep(.111,.131,position.z);
    float upper=smoothstep(-.0016,.0012,eyeY);
    float closed=-.0024+.0023*eyeX*eyeX;
    float lid=reach*(1.-smoothstep(.006,.014,abs(eyeY)));
    float amt=gaze.z+.075*gaze.w*(1.-gaze.z);
    transformed.y+=lid*(closed-eyeY)*amt;
    transformed.z+=lid*amt*(.0034+.001*upper);
    float browArea=reach*smoothstep(.004,.010,eyeY)*(1.-smoothstep(.017,.029,eyeY));
    transformed.y-=.0018*browArea*gaze.w;
    transformed.x-=sign(position.x)*.0013*browArea*gaze.w;
  `;

  function animateShader(sh,region,a) {
    sh.uniforms.gaze=a.state;
    sh.uniforms.eyeFit=a.eye;
    sh.vertexShader=motionVS+sh.vertexShader;
    if(region==='eye'){
      // Shift both the sampled iris and the procedural corneal reflection.
      sh.vertexShader=sh.vertexShader.replace('#include <uv_vertex>',`
        #include <uv_vertex>
        #ifdef USE_MAP
          vMapUv-=gaze.xy*vec2(.19,.155);
        #endif`);
    } else {
      sh.vertexShader=sh.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n'+lids);
    }
  }

  function detail(f,level,regions,compact) {
    if (!recipe || !f.trim || f.body.mesh.geometry.attributes.position.count!==recipe.count) return false;
    const bd=f.body, m=bd.mesh;
    if(level===1 || level===0) bd.tailored ||= m.material.map((mat,i)=>finish(mat,regions[i],actor(f)));
    if(level===1) {
      bd.lo.material=bd.tailored;
      if(!bd.lo.userData.gaze) { drive(f,bd.lo,regions); bd.lo.userData.gaze=true; }
    }
    if (level===0 && !bd.close && m.geometry.attributes.position.count===recipe.count) {
      // Replace the shoe only on the close mesh where the new kit is drawn.
      bd.refined=geometry(m.geometry,regions);
      const mats=bd.tailored.slice();
      if(bd.refined.attributes.scanUv){
        const i=regions.indexOf('skin');
        mats[i]=scanned(mats[i]);
      }
      if(f.matchKit) mats[regions.indexOf('shoe')]=hiddenShoe ||= new T.MeshBasicMaterial({visible:false});
      const o=bd.close=new T.SkinnedMesh(bd.refined,mats);
      o.bind(m.skeleton,m.bindMatrix);
      B3BODY.cullRound(o);
      drive(f,o,regions);
      m.parent.add(o);
      (bd.cuts=new Map()).set(m.geometry,bd.refined);
    }
    // his body has another shape for now (the hair of a man with his helmet off: b3body.js, hairUp)
    if (level===0 && !bd.cuts.has(m.geometry)) bd.cuts.set(m.geometry,geometry(m.geometry,regions));
    if (level===0) bd.refined=bd.cuts.get(m.geometry);
    if (bd.close) {
      bd.close.visible=level===0;
      bd.close.geometry=compact===2 ? bd.refined.mid : compact ? bd.refined.compact : bd.refined;
    }
    return !!bd.close;
  }
  /* The trims are thinner than a pixel on anyone but the nearest player: drawn as "on it or not", they broke up into dots
     that crawled as he moved. So each covers as much of a pixel as it would (f: what one pixel spans, in the same
     measure). kLine: a line of half width w; kOver: past an edge */
  const TRIM = `
    float kSpan(float d){ return clamp(fwidth(d),1e-5,.03); }
    float kLine(float d,float w,float f){ return clamp((w-abs(d))/f+.5,0.,1.)*min(1.,2.*w/f); }
    float kOver(float d,float f){ return clamp(d/f+.5,0.,1.); }
  `;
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
    float vent=side+.019*sin(12.*(y-1.07));
    float ventF=kSpan(vent);
    if (x>.094 && y<1.29) {
      vec3 mesh=mix(mix(ink,dye,.24),kAccent,kOver(vent-.050,ventF));
      mesh=mix(mesh,mix(kAccent,vec3(1.),.68),kLine(vent-.047,.002,ventF));
      col=mix(col,mesh,kOver(.069-vent,ventF));
    }
    // Raglan shoulders and two fine seams running down the sleeves.
    float cut=shoulder-.032*smoothstep(.115,.24,x);
    float cutF=kSpan(cut);
    vec3 yoke=mix(mix(kAccent,dye,.73),mix(ink,kAccent,.68),kOver(cut-1.463,cutF));
    yoke=mix(yoke,vec3(.83,.78,.6),kLine(cut-1.47,.0016,cutF));
    col=mix(col,yoke,kOver(cut-1.456,cutF));
    float cuff=sleeve+.006*sin(20.*p.z), cuffF=kSpan(cuff);
    if(x>.21 && y>1.19) {
      col=mix(col,mix(ink,dye,.20),kOver(cuff+.797,cuffF));
      col=mix(col,kAccent,kOver(cuff+.778,cuffF));
      col=mix(col,kText,kLine(cuff+.783,.002,cuffF));
      col=mix(col,ink,kLine(cuff+.735,.0022,cuffF));
    }
    // Continue the polo facing into the neck under the folded flaps.
    // Its narrow centre stays clear of the badge and chest lettering.
    if(y>1.372 && collar<1.24) col=ink*(1.+.11*cos(420.*x));
    if(p.z>.067 && y>1.361 && x<.011+.021*smoothstep(1.401,1.438,y)) {
      col=ink*(1.+.27*smoothstep(.008,.010,x));
      float button=length(vec2(x,abs(y-1.393)-.015));
      col=mix(col,vec3(.76,.78,.73),1.-smoothstep(.0028,.0044,button));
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
    // Raised edge along the stitched raglan panel.
    float seam=cut-1.456;
    col*=1.+.18*kLine(seam,.002,cutF)-.24*kLine(seam+.004,.0025,cutF);
    diffuseColor.rgb=col;`;
  // A Test's whites: a plain cream polo, a line of the side's colour round the collar and the cuffs, his number and
  // name, and the badge. Shaded a little lower down and along the seams, so it is cloth and not a white shape.
  const whites = `
    vec3 p=vRest, n=normalize(vRestN);
    float x=abs(p.x), y=p.y;
    vec3 dye=diffuseColor.rgb, col=dye*mix(.86,1.,smoothstep(.98,1.33,y));
    float sleeve=.68*x-.73*y, collar=length(vec2(x/.085,(p.z-.015)/.075)), cut=y+.55*x;
    float sleeveF=kSpan(sleeve), cutF=kSpan(cut);
    if(x>.21 && y>1.19) {
      col=mix(col,dye*.97,kOver(sleeve+.785,sleeveF));
      col=mix(col,kAccent,kLine(sleeve+.772,.0042,sleeveF));
      col*=1.-.28*kLine(sleeve+.787,.0012,sleeveF);
    }
    col*=1.-.16*kLine(cut-1.456,.0019,cutF);
    if(y>1.372 && collar<1.24) {
      col=dye*.95;
      if(collar>1.165) col=kAccent;
    }
    if(p.z>.067 && y>1.361 && x<.011+.021*smoothstep(1.401,1.438,y)) {
      col=dye*(.9+.08*smoothstep(.008,.010,x));
      float button=length(vec2(x,abs(y-1.393)-.015));
      col=mix(col,vec3(.55,.55,.5),1.-smoothstep(.0028,.0044,button));
    }
    if(n.z<-.25 && p.z<-.02 && x<.16 && y>1.1 && y<1.42){
      vec4 label=texture2D(kTex,vec2((.5-p.x/.32)*.5,(y-1.1)/.32));
      col=mix(col,kText,label.a*.92);
    }
    if(n.z>.25 && p.z>.03) {
      vec2 chest=vec2((p.x-.081)/.077+.5,(y-1.343)/.077+.5);
      if(all(greaterThan(chest,vec2(0.))) && all(lessThan(chest,vec2(1.)))) {
        vec4 badge=texture2D(kTex,vec2(.5+chest.x*.5,chest.y));
        col=mix(col,badge.rgb,badge.a);
      }
    }
    diffuseColor.rgb=col;`;
  const flannels = `
    vec3 p=vRest, n=normalize(vRestN);
    diffuseColor.rgb*=.86+.14*smoothstep(.12,.8,p.y);
    if(n.x*sign(p.x)>.65 && abs(p.x)>.1 && p.y>.135) diffuseColor.rgb*=1.-.14*(1.-smoothstep(.01,.03,abs(n.z+.08)));`;
  // The umpire wears a neutral polo, with piping and a small
  // embroidered pocket mark in place of the team sponsors.
  const official = `
    vec3 p=vRest;
    float x=abs(p.x),y=p.y;
    vec3 navy=vec3(.015,.031,.051);
    float cuff=.68*x-.73*y;
    vec3 cloth=diffuseColor.rgb*(.87+.10*smoothstep(1.,1.36,y));
    float cuffF=kSpan(cuff);
    if(x>.21 && y>1.15) cloth=mix(mix(cloth,navy,kOver(cuff+.791,cuffF)),vec3(.7,.55,.26),kLine(cuff+.781,.002,cuffF));
    if(y>1.39 && length(vec2(x,p.z-.014))<.099) cloth=navy;
    if(p.z>.065 && y>1.34 && x<.012){
      cloth=navy;
      if(length(vec2(x,abs(y-1.38)-.016))<.0036) cloth=vec3(.87);
    }
    if(p.z>.07 && abs(p.x-.084)<.039 && y>1.24 && y<1.329){
      if(abs(y-1.319)<.003) cloth=navy;
      if(abs(p.x-.084)<.031 && y<1.313 && y>1.282){
        vec4 mark=texture2D(kFront,vec2((p.x-.084)/.062+.5,(y-1.282)/.031));
        cloth=mix(cloth,mark.rgb,mark.a);
      }
    }
    diffuseColor.rgb=cloth;`;
  const trousers = `
    vec3 p=vRest, n=normalize(vRestN);
    float edge=abs(n.z+.08), edgeF=clamp(fwidth(edge),1e-4,.2);
    if(n.x*sign(p.x)>.65 && abs(p.x)>.1 && p.y>.135){
      float width=.14+.13*smoothstep(.32,.86,p.y);
      float panel=width+.055*sin(9.*p.y+1.6);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.005,.012,.025),.73*kOver(panel-edge,edgeF));
      diffuseColor.rgb=mix(diffuseColor.rgb,mix(kAccent,vec3(1.),.42),kLine(edge-panel,.014,edgeF));
      if(edge<panel && p.y>.47 && p.y<.74) diffuseColor.rgb*=.84+.16*smoothstep(.3,.4,fract(39.*p.y-2.*edge));
      diffuseColor.rgb=mix(diffuseColor.rgb,kAccent,kLine(edge-width,.035,edgeF));
      diffuseColor.rgb=mix(diffuseColor.rgb,kAccent,.52*kOver(.05-edge,edgeF));
    }
    diffuseColor.rgb*=.8+.2*smoothstep(.12,.8,p.y);`;

  const face = `
    // The head moves vertically with player shape keys. Anchor the paint
    // to the eye line in the same bind space as the eyelids.
    float cropped=0.;
    vec3 p=vRest;
    p.y+=1.610-eyeFit.y;
    float x=abs(p.x), y=p.y, z=p.z;
    #ifdef USE_MAP
      vec2 faceUv=(vMapUv-vec2(.75,.375))*4.;
      float edge=min(min(faceUv.x,faceUv.y),min(1.-faceUv.x,1.-faceUv.y));
      if(edge>0. && y>1.48 && z>.045 && portraitReady) {
        vec3 hi=texture2D(portrait,faceUv).rgb*diffuse;
        diffuseColor.rgb=mix(diffuseColor.rgb,hi,smoothstep(0.,.055,edge)*smoothstep(1.48,1.51,y));
      }
    #endif
    // The scalp under the front of the hair, seen when a helmet is off: cropped
    // hair from the hairline (nearly 7 cm over the eyes, back at the temples,
    // down in front of the ears) up into the hair itself.
    if(y>1.6 && z>.02) {
      float hairline=mix(1.61,1.670,smoothstep(.05,.092,z))+.008*smoothstep(.035,.058,x)*smoothstep(.075,.1,z);
      float tuft=fract(sin(dot(floor(vec2(atan(p.x,z)*120.,y*420.)),vec2(12.9898,78.233)))*43758.5453);
      float crop=smoothstep(hairline-.004,hairline+.011,y+.007*(tuft-.5))*smoothstep(.02,.04,z);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.008,.006,.005)+kAccent*.12,crop*.97);
      cropped=crop;
    }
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
      skinTone=mix(skinTone,skinTone*vec3(1.04,.76,.76),lip*.5);
      // Use filtered grain at close range and the average colour at distance.
      vec2 grainUV=vec2(p.x+p.z*.56,y+p.z*.36)*770.;
      float noise=fract(sin(dot(floor(grainUV),vec2(12.9898,78.233)))*43758.5453);
      float fine=1.-smoothstep(.4,1.6,length(fwidth(grainUV)));
      float line=1.551+.045*smoothstep(.018,.074,x);
      // Short, directional sideburn and jaw strands in rest coordinates.
      // Wrap around the jaw so the grain cannot stretch into stripes
      // where the cheek turns away from a frontal projection.
      vec2 strandUv=vec2(.078*atan(x,z-.045)+.18*y,y-.22*z)*vec2(1650.,900.);
      float strandFade=1.-smoothstep(.55,1.5,length(fwidth(strandUv)));
      float strand=fract(sin(dot(floor(strandUv),vec2(19.83,41.7)))*27621.);
      float sideburn=smoothstep(.061,.076,x)*smoothstep(1.562,1.612,y)*(1.-smoothstep(.079,.107,z));
      skinTone=mix(skinTone,kAccent,sideburn*kText.r*(.53+.16*(strand-.5)*strandFade));
      float jaw=(1.-smoothstep(line-.006,line+.012,y))*smoothstep(1.468,1.51,y);
      float moustache=smoothstep(1.546,1.559,y)*(1.-smoothstep(1.558,1.567,y))*(1.-smoothstep(.019,.031,x));
      float beard=max(max(jaw,temple),moustache)*(1.-lip)*smoothstep(.058,.091,z);
      // Feather the beard along the jaw, with shorter hairs near the lip
      // and a soft transition into the scanned follicle detail.
      float density=smoothstep(.03,.98,kText.r);
      float hairs=smoothstep(.22,.78,.65*strand+.35*noise);
      float amount=clamp(beard*density*(.70+.13*chin+strandFade*(hairs-.5)*.25),0.,.87);
      diffuseColor.rgb=mix(skinTone*(1.+.07*(noise-.5)*fine), kAccent*.68+skinTone*.13,amount);
    }`;

  // One CC0 Poly Haven Cotton Jersey normal map for both uniforms.
  // Keep the baked garment folds, layering detail in the same tangent frame.
  const fabrics=[0,1].map(()=>({knit:{value:null},knitReady:{value:false}}));
  function fabric(sh,shirt) {
    const {knit,knitReady}=fabrics[shirt?1:0];
    if(!knit.value) {
      knit.value=new T.TextureLoader().load('/ui/b3tex/'+(shirt?'cotton_jersey':'bi_stretch')+'_nor_gl_1k.jpg',tex=>{
        tex.wrapS=tex.wrapT=T.RepeatWrapping;
        tex.needsUpdate=true;
        knitReady.value=true;
      });
    }
    sh.uniforms.knit=knit;
    sh.uniforms.knitReady=knitReady;
    sh.fragmentShader='uniform sampler2D knit; uniform bool knitReady;\n'+sh.fragmentShader.replace(
      '#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      #ifdef USE_NORMALMAP_TANGENTSPACE
        if(knitReady){
          vec2 weaveUV=vNormalMapUv*4.;
          vec2 thread=texture2D(knit,weaveUV).xy*2.-1.;
          float detail=1.-smoothstep(.004,.019,length(fwidth(weaveUV)));
          normal=normalize(normal+tbn*vec3(thread*detail*${shirt?'.38':'.23'},0.));
        }
      #endif`);
  }

  // Infinite 3D Head Scan by Lee Perry-Smith, CC BY 3.0. The fitter
  // registers both maps in rest space. Live eye and lip boundaries stay
  // on the player's original animated surface.
  const scanMats=new WeakMap();
  const scanMaps={scanColour:{value:null},scanNormal:{value:null},scanReady:{value:false}};
  function scanned(base) {
    if(scanMats.has(base)) return scanMats.get(base);
    if(!scanMaps.scanColour.value){
      let loaded=0;
      for(const [key,file] of [['scanColour','colour'],['scanNormal','normal']]){
        scanMaps[key].value=new T.TextureLoader().load('/ui/b3tex/scan-'+file+'.jpg',tex=>{
          tex.flipY=false;
          tex.anisotropy=4;
          tex.needsUpdate=true;
          scanMaps.scanReady.value=++loaded===2;
        });
      }
    }
    const m=base.clone();
    m.onBeforeCompile=(sh,renderer)=>{
      base.onBeforeCompile(sh,renderer);
      Object.assign(sh.uniforms,scanMaps);
      sh.vertexShader='attribute vec3 scanUv; varying vec3 vScan;\n'+sh.vertexShader.replace(
        '#include <begin_vertex>','vScan=scanUv;\n#include <begin_vertex>');
      sh.fragmentShader='varying vec3 vScan; uniform sampler2D scanColour,scanNormal; uniform bool scanReady;\n'+sh.fragmentShader;
      sh.fragmentShader=sh.fragmentShader.replace('vec3 skinTone=diffuseColor.rgb;',`
        vec3 skinTone=diffuseColor.rgb;
        if(scanReady && vScan.z>.01){
          vec2 st=vScan.xy;
          vec3 tone=texture2D(scanColour,st).rgb;
          // Exclude the donor's closed eyes and eyebrow hairs. Use
          // relative pigmentation to preserve each player's complexion.
          float eyes=length((vec2(abs(st.x-.5),st.y)-vec2(.073,.282))/vec2(.084,.052));
          float mask=vScan.z*smoothstep(.80,1.14,eyes);
          // Do not stamp a beard onto clean-shaven player records.
          mask*=1.-(1.-smoothstep(.0,.5,kText.r))*smoothstep(.35,.48,st.y);
          vec3 ratio=clamp(tone/vec3(.83,.669,.61),.52,1.24);
          skinTone*=mix(vec3(1.),ratio*ratio,.48*mask);
        }
      `);
      sh.fragmentShader=sh.fragmentShader.replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        vec3 dpX=dFdx(-vViewPosition),dpY=dFdy(-vViewPosition);
        vec2 dsX=dFdx(vScan.xy), dsY=dFdy(vScan.xy);
        if(scanReady && vScan.z>.01){
          vec3 rX=cross(dpY,normal),rY=cross(normal,dpX);
          vec3 tangent=rX*dsX.x+rY*dsY.x;
          vec3 bitangent=rX*dsX.y+rY*dsY.y;
          float scale=inversesqrt(max(1e-14,max(dot(tangent,tangent),dot(bitangent,bitangent))));
          vec2 fine=texture2D(scanNormal,vScan.xy).xy*2.-1.;
          normal=normalize(normal+.25*vScan.z*scale*(fine.x*tangent-fine.y*bitangent));
        }
      `);
    };
    m.customProgramCacheKey=()=>base.customProgramCacheKey()+'-scan1';
    scanMats.set(base,m);
    return m;
  }

  function finish(base,region,a) {
    const facial=['skin','eye','brow','lash'].includes(region);
    if(!facial && !['shirt','trousers','hair'].includes(region)) return base;
    const pool=facial?a.mats:materials;
    if(pool.has(base)) return pool.get(base);
    const m=base.clone();
    if(region==='shirt'||region==='trousers'){
      m.normalScale.setScalar(region==='trousers' ? .75 : .45);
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
      if(region==='shirt'||region==='trousers') fabric(sh,region==='shirt');
      if(facial) animateShader(sh,region,a);
      if(region==='brow'||region==='lash') return;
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
          float grain=sin(1760.*(scalp.x+.32*scalp.z)+32.*sin(24.*scalp.y));
          float strands=1.-smoothstep(.00045,.0028,length(fwidth(scalp)));
          diffuseColor.rgb*=.17+.09*fade+strands*(.11*(cutNoise-.5)+.05*grain);`);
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
        sh.fragmentShader='uniform vec3 eyeFit; uniform sampler2D portrait; uniform bool portraitReady;\n'+sh.fragmentShader;
      }
      if(region!=='skin') sh.fragmentShader=sh.fragmentShader.replace('void main() {',TRIM+'void main() {');
      const brush=region==='shirt'?(base.userData.official?official:base.userData.whites?whites:jersey):region==='trousers'?(base.userData.whites?flannels:trousers):face;
      sh.fragmentShader=sh.fragmentShader.replace(/#include <color_fragment>[\s\S]*?#include <alphamap_fragment>/,
        '#include <color_fragment>\n'+brush+'\n#include <alphamap_fragment>');
      if(region==='skin') sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`
        outgoingLight += diffuseColor.rgb * vec3(.12,.105,.1);
        outgoingLight *= 1.-.62*cropped;
        #include <opaque_fragment>`);
    };
    m.customProgramCacheKey=()=> 'match-close-'+(base.userData.official?'official-':base.userData.whites?'whites-':'')+region+'-'+base.customProgramCacheKey();
    pool.set(base,m);
    return m;
  }

  return {load,detail,update};
})();
