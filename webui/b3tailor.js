/* Close meshes from scripts/build_tailoring.py. The existing body remains the
   animation and equipment cage, and supplies the distance and shadow passes. */
const B3TAILOR = (() => {
  let T, recipe, hiddenShoe;
  const faces=new Map();
  const cache = new Map();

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
    // A single correspondence map across all builds, expressions and LODs.
    // Never infer a lip seam or eyebrow position from a posed world height.
    const ref=(source.attributes.neutral || source.attributes.position).array;
    const template=new Float32Array(3*count);
    template.set(ref);
    for(const p of Object.values(recipe.parts)) for(let i=0;i<p.n;i++){
      const a=p.pair[i*2]*3,b=p.pair[i*2+1]*3;
      for(let k=0;k<3;k++)template[(p.first+i)*3+k]=(ref[a+k]+ref[b+k])*.5;
    }
    const neutral=new T.BufferAttribute(template,3);
    const skin=recipe.parts.skin;
    if(skin?.scan){
      const coords=new Uint16Array(3*count);
      coords.set(skin.scan,skin.first*3);
      scanUv=new T.BufferAttribute(coords,3,true);
    }
    return {count, groups, compactGroups, scanUv, compact:new T.BufferAttribute(count<65536?new Uint16Array(compact):new Uint32Array(compact),1), indices:new T.BufferAttribute(count<65536?new Uint16Array(indices):new Uint32Array(indices),1),
      neutral,uv:new T.BufferAttribute(U,2),skinIndex:new T.BufferAttribute(J,4),skinWeight:new T.BufferAttribute(W,4)};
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

  // Compact support in neutral millimetres keeps the seams, eyelids and
  // lip split fixed. Apply the local slope to the scan normal as well.
  function modelPortrait(P,N,Q){
    const skin=recipe.parts.skin;
    const forms=[
      // centre x/y, radii x/y, forward and outward travel in mm
      [32,1637,25,9,.65,0], [12,1626,11,17,.85,0],
      [31,1608,19,6,-.65,0], [42,1590,22,18,1.6,.6],
      [48,1562,16,21,-1.25,-1.1], [17,1573,6,6,1.1,.5],
      [24,1562,5,10,-1.1,0], [6,1564,3,7,.65,0],
      [0,1533,14,5,-1.35,0], [0,1522,21,10,2.8,0],
      [52,1536,14,17,.3,-2.6]
    ];
    for(let j=skin.first;j<skin.first+skin.n;j++){
      const i=3*j,x=Math.abs(Q[i])*1000,y=Q[i+1]*1000,z=Q[i+2]*1000;
      if(y<1495||y>1675||z<65||x>83)continue;
      const side=Math.sign(Q[i]),fade=T.MathUtils.smoothstep(z,65,122);
      let dz=0,dx=0,sx=0,sy=0;
      for(const [cx,cy,rx,ry,h,w] of forms){
        const u=(x-cx)/rx,v=(y-cy)/ry,r=u*u+v*v;
        if(r>7)continue;
        const t=fade*Math.exp(-r);
        dz+=h*t;dx+=w*t;sx+=2*u*h*t/rx;sy+=2*v*h*t/ry;
      }
      P[i]+=side*dx*.001;P[i+2]+=dz*.001;
      N[i]+=side*sx*N[i+2];N[i+1]+=sy*N[i+2];
    }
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
    const slopes=source.userData.headSlopes;
    for(const p of Object.values(recipe.parts)){
      for(let i=0;i<p.n;i++){
        const a=3*p.pair[2*i], b=3*p.pair[2*i+1], dst=3*(p.first+i);
        for(let k=0;k<3;k++){
          P[dst+k]=(P[a+k]+P[b+k])*.5+p.delta[3*i+k]*.00001;
          N[dst+k]=p.normal[3*i+k]/127;
        }
        // Blend the baked cloth normals with the player's own surface.
        // Keep the neckline crisp and ease the ridges over the abdomen.
        if(source.userData.athleticFit && p===recipe.parts.shirt){
          const y=common.neutral.array[dst+1];
          const blend=.48*(1-T.MathUtils.smoothstep(y,1.15,1.32));
          for(let k=0;k<3;k++)
            N[dst+k]+=blend*((N[a+k]+N[b+k])*.5-N[dst+k]);
        }
        // Tailoring supplies its own normals. Carry the scan gradient
        // through exactly the same subdivision as the surface.
        if(slopes && p===recipe.parts.skin){
          const u=p.pair[2*i]*2,v=p.pair[2*i+1]*2;
          N[dst]+=(slopes[u]+slopes[v])/400;
          N[dst+1]+=(slopes[u+1]+slopes[v+1])/400;
        }
      }
    }
    if(source.userData.portraitFit) modelPortrait(P,N,common.neutral.array);
    geo.setAttribute('position',new T.BufferAttribute(P,3));
    geo.setAttribute('neutral',common.neutral);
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
      state:{value:new T.Vector4()}, eye:{value:new T.Vector3()}, portraitFit:{value:0},
      left:{value:new T.Vector4(0,0,0,0)}, right:{value:new T.Vector4(0,0,0,0)},
      trouserLag:{value:new T.Vector2()},
      emotion:{value:new T.Vector4()}, features:{value:new T.Vector4()},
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

  // x jaw opening, y smile/frown, z brow lift, w perspiration.
  // Never signal a wicket or boundary before the outcome is shown.
  function reaction(f,s,time,focus){
    const bat=f.faceRole==='bat'||f.faceRole==='ns', bowl=f.faceRole==='bowl';
    const off=f.faceRole==='ump', t=s.postT||0, post=s.st==='post'||s.st==='hold';
    const ramp=T.MathUtils.smoothstep;
    const announced=post && Number.isFinite(s.post?.sayT) ? ramp(t-s.post.sayT,0,.32) : 0;
    const call=s.st==='wait' && s.drs ? 1 : 0;
    const effort=bowl ? focus*(s.d?.spin ? .38 : 1) : 0;
    const breath=.5+.5*Math.sin(3.2*time+6*f.features.x);
    let jaw=.025*breath+.16*effort, smile=0, raise=-.34*effort;
    if(!off){
      const wicket=s.res?.wicket, boundary=s.res?.runs>=4;
      if(post && s.shot?.contact==='miss'){
        const beat=ramp(t,.07,.31)*(1-ramp(t,.45,1.2));
        raise+=beat*.52; jaw+=beat*.14;
      }
      if(wicket || boundary){
        const happy=wicket?!bat:bat;
        smile=announced*(happy ? .88 : -.57);
        raise+=announced*(happy ? .28 : .16);
        jaw+=announced*(happy ? (bat ? .3 : .93) : .08);
      }
      if(!bat && (bowl||f.faceRole==='keep') && post && Number.isFinite(s.post?.appealT)){
        jaw+=.85*ramp(t-s.post.appealT,0,.23)*(1-announced);
      }
      raise+=.43*call;
    }
    const fatigue=off?0:Math.min(1, .12+.09*(bowl?s.q?.bowler?.spell||0:0)+.012*(s.q?.over||0));
    f.emotion.set(Math.min(1,jaw),smile,raise,fatigue);
  }

  function update(f,s) {
    if(!f.faceRole || !f.body?.tailored) return;
    const time=s.st==='ready'?s.idleT:s.st==='runup'?s.realT:s.postT;
    const [blink,focus]=expression(f.faceRole,s.st,time||0,s.runup||0,Number(s.q?.id)||0);
    const look=f.lookState;
    look.z=blink;look.w=focus;
    reaction(f,s,time||0,focus);
    // During the approach, follow the other player. Only track the ball
    // once it is in play. Leave the animated head and hand bones untouched.
    if(s.ballM.visible && (s.st==='flight'||s.st==='post'||s.st==='wait')) f.gazeTarget.copy(s.ballM.position);
    else {
      const other=s.figs[f.faceRole==='bat'?'bowl':'bat'];
      if(other) f.gazeTarget.copy(other.g.position).y+=1.55;
    }
  }

  // Squared sine of the half angle between parent and child long axes.
  // Rotation about the bone itself must not register as a flex.
  const bend=q=>q.x*q.x+q.z*q.z;
  function clothSide(){
    return {pose:new T.Vector4(),shirt:{x:0,v:0},leg:{x:0,v:0},lag:0};
  }
  // Exact critically damped spring with a constant target over this step.
  function follow(s,target,rate,dt,reset){
    if(reset){s.x=target;s.v=0;return 0;}
    const x=s.x-target,b=s.v+rate*x,e=Math.exp(-rate*dt);
    s.x=target+(x+b*dt)*e;
    s.v=(s.v-rate*b*dt)*e;
    return T.MathUtils.clamp(s.x-target,-.6,.6);
  }
  function motion(f,dt){
    if(!recipe || !f.body?.keys?.athleticFit)return;
    const reset=!f.clothMotion || dt>.15;
    const state=f.clothMotion ||= {L:clothSide(),R:clothSide()};
    for(const side of ['L','R']){
      const s=state[side],lift=bend(f['sh'+side].quaternion);
      const flex=T.MathUtils.smoothstep(bend(f['el'+side].quaternion),.015,.69);
      const knee=T.MathUtils.smoothstep(bend(f['knee'+side].quaternion),.012,.72);
      const pull=.8*lift+.2*flex;
      s.pose.set(lift,flex,knee,follow(s.shirt,pull,24,dt,reset));
      s.lag=f.body.keys.slack<1 ? 0 : follow(s.leg,knee,19,dt,reset);
      if(f.body.keys.slack<1)s.pose.z=0;
    }
  }
  function drive(f,mesh,regions) {
    const a=actor(f);
    f.eyeFit ||= fitEyes(f,regions);
    f.lookState ||= new T.Vector4(0,0,0,0);
    f.emotion ||= new T.Vector4();
    f.features ||= new T.Vector4(.5,.5,.5,0);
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
      a.portraitFit.value=f.body.keys?.portraitFit || 0;
      a.emotion.value.copy(f.emotion);
      a.features.value.copy(f.features);
      if(!f.clothMotion)motion(f,0);
      if(f.clothMotion){
        const {L,R}=f.clothMotion;
        a.left.value.copy(L.pose);a.right.value.copy(R.pose);
        a.trouserLag.value.set(L.lag,R.lag);
      }else{
        a.left.value.set(0,0,0,0);a.right.value.set(0,0,0,0);
        a.trouserLag.value.set(0,0);
      }
    };
  }

  const motionVS=`
    uniform vec4 gaze;
    uniform vec3 eyeFit;
    uniform vec4 emotion,features;
    attribute vec3 neutral;
    varying vec3 vFace;
  `;
  const lids=`
    float eyeX=(abs(position.x)-eyeFit.x)/eyeFit.z;
    float eyeY=position.y-eyeFit.y;
    float reach=(1.-smoothstep(.72,1.15,abs(eyeX)))*smoothstep(.111,.131,position.z);
    float upper=smoothstep(-.0016,.0012,eyeY);
    float closed=-.0024+.0023*eyeX*eyeX;
    float lid=reach*(1.-smoothstep(.006,.014,abs(eyeY)));
    // A raised cheek lifts the lower lid. Fade into the existing blink
    // rather than driving the two lids through one another.
    float cheekLift=max(0.,emotion.y);
    float amt=gaze.z+(.15*gaze.w+.17*cheekLift)*(1.-gaze.z);
    transformed.y+=lid*.0018*cheekLift*(1.-upper)*(1.-gaze.z);
    transformed.y+=lid*(closed-eyeY)*amt;
    transformed.z+=lid*amt*(.0034+.001*upper);
    float browArea=reach*smoothstep(.004,.010,eyeY)*(1.-smoothstep(.017,.029,eyeY));
    transformed.y-=.0018*browArea*gaze.w;
    transformed.x-=sign(position.x)*.0013*browArea*gaze.w;
    transformed.y+=.0042*emotion.z*browArea;
    transformed.y+=.0012*lid*gaze.y*(1.-gaze.z);
  `;
  const jawVS=`
    vec3 qFace=neutral-vec3(0.,1.550,0.);
    float ax=abs(qFace.x);
    float front=smoothstep(.078,.136,qFace.z)*(1.-smoothstep(.047,.079,ax));
    float mouthArea=front*(1.-smoothstep(.005,.029,abs(qFace.y)));
    float corners=mouthArea*smoothstep(.003,.027,ax)*(1.-smoothstep(.026,.05,ax));
    float split=1.-smoothstep(-.00036,.00048,qFace.y);
    float hinge=smoothstep(.011,.027,ax)*(1.-smoothstep(.001,.023,abs(qFace.y)));
    float mandible=front*mix(split,.48,hinge)*smoothstep(-.088,-.035,qFace.y);
    transformed.y+=.007*emotion.y*corners-.012*emotion.x*mandible;
    transformed.z-=.003*emotion.x*mandible;
    // Recess the stretched lip seam into the mouth as the jaw opens.
    transformed.z-=.006*emotion.x*mouthArea*(1.-smoothstep(.00065,.0019,abs(qFace.y)));
    transformed.x+=sign(position.x)*.004*emotion.y*corners;
    float smilePad=max(0.,emotion.y)*front*smoothstep(.016,.037,ax)
      *(1.-smoothstep(.006,.028,abs(qFace.y-.036)));
    transformed.y+=.0045*smilePad;
    transformed.z+=.0017*smilePad;
  `;

  function animateShader(sh,region,a) {
    sh.uniforms.gaze=a.state;
    sh.uniforms.eyeFit=a.eye;
    sh.uniforms.emotion=a.emotion;
    sh.uniforms.features=a.features;
    sh.vertexShader=motionVS+sh.vertexShader;
    sh.vertexShader=sh.vertexShader.replace('#include <begin_vertex>','vFace=neutral;\n#include <begin_vertex>');
    sh.fragmentShader='uniform vec4 emotion,features; varying vec3 vFace;\n'+sh.fragmentShader;
    if(region==='eye'){
      // Shift both the sampled iris and the procedural corneal reflection.
      sh.vertexShader=sh.vertexShader.replace('#include <uv_vertex>',`
        #include <uv_vertex>
        #ifdef USE_MAP
          vMapUv-=gaze.xy*vec2(.19,.155);
        #endif`);
    } else if(region==='brow'){
      // Keep the brow on the ridge as the upper lid slides beneath it.
      sh.uniforms.portraitFit=a.portraitFit;
      sh.vertexShader='uniform float portraitFit;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        if(portraitFit>.5){
          float inner=1.-smoothstep(.025,.057,abs(position.x));
          transformed.y+=inner*(.003*emotion.z-.0012*gaze.w);
          transformed.z+=.00125;
        }else{
          ${lids}
        }`);
    } else if(region!=='hair'){
      sh.vertexShader=sh.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n'+lids+(region==='skin'?jawVS:''));
    }
  }

  // Rebuild both ocular surfaces from the player's own fitted eye shells.
  // Project subdivided points onto their three tangent planes and blend.
  // The iris UVs follow gaze, so the corneal apex travels with them.
  function eyeShell(f,geo,slot){
    const {position,normal,uv,neutral}=geo.attributes;
    const group=geo.groups.find(g=>g.materialIndex===slot);
    const P=[],N=[],Q=[],U=[],I=[],steps=5;
    const pt=new T.Vector3(),n=new T.Vector3(),q=new T.Vector3(),st=new T.Vector2();
    const a=actor(f);
    for(let i=group.start;i<group.start+group.count;i+=3){
      const v=[0,1,2].map(k=>{
        const id=geo.index.array[i+k];
        return {p:new T.Vector3().fromBufferAttribute(position,id),
          n:new T.Vector3().fromBufferAttribute(normal,id).normalize(),
          q:new T.Vector3().fromBufferAttribute(neutral,id),uv:new T.Vector2().fromBufferAttribute(uv,id)};
      });
      let previous=0;
      for(let row=0;row<=steps;row++){
        const start=P.length/3;
        for(let col=0;col<=steps-row;col++){
          const w=[(steps-row-col)/steps,col/steps,row/steps];
          pt.setScalar(0);n.setScalar(0);q.setScalar(0);st.setScalar(0);
          for(let k=0;k<3;k++){
            pt.addScaledVector(v[k].p,w[k]);n.addScaledVector(v[k].n,w[k]);
            q.addScaledVector(v[k].q,w[k]);st.addScaledVector(v[k].uv,w[k]);
          }
          const out=pt.clone();
          for(let k=0;k<3;k++){
            const {p,n:axis}=v[k];
            out.addScaledVector(axis,.53*w[k]*(p.dot(axis)-pt.dot(axis)));
          }
          P.push(out.x,out.y,out.z);n.normalize();N.push(n.x,n.y,n.z);
          Q.push(q.x,q.y,q.z);U.push(st.x,st.y);
          if(row){
            const u=previous+col,b=start+col;
            I.push(u,u+1,b);
            if(col)I.push(u,b,b-1);
          }
        }
        previous=start;
      }
    }
    const g=new T.BufferGeometry();
    for(const [name,values] of [['position',P],['normal',N],['neutral',Q],['uv',U]])
      g.setAttribute(name,new T.Float32BufferAttribute(values,name==='uv'?2:3));
    g.setIndex(I);g.userData.fitted=true;
    if(!a.cornea){
      const eye=f.body.mesh.material[slot];
      const m=a.cornea=new T.MeshStandardMaterial({map:eye.map,roughness:.2});
      m.onBeforeCompile=sh=>{
        animateShader(sh,'eye',a);
        sh.vertexShader=sh.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          #ifdef USE_MAP
            vec2 disk=(vMapUv-(uv.x>.5?vec2(.707,.705):vec2(.291,.291)))/.118;
            float dome=max(0.,1.-dot(disk,disk));
            transformed+=normal*.00068*dome*dome*(1.-gaze.z);
            transformed.z-=.004*smoothstep(.55,.95,gaze.z);
          #endif`);
        sh.fragmentShader='uniform vec4 gaze;\n'+sh.fragmentShader.replace('#include <normal_fragment_maps>',`
          #include <normal_fragment_maps>
          #ifdef USE_MAP
            vec2 iris=(vMapUv-(vFace.x>0.?vec2(.707,.705):vec2(.291,.291)))/.118;
            float r=length(iris);
            vec3 tangentX=normalize(dFdx(-vViewPosition));
            vec3 tangentY=normalize(dFdy(-vViewPosition));
            normal=normalize(normal+.19*max(0.,1.-r*r)*(iris.x*tangentX+iris.y*tangentY));
          #endif`).replace('#include <opaque_fragment>',`
          #ifdef USE_MAP
            float x=(abs(vFace.x)-.031)/.015;
            float top=1.626-.004*x*x-.0013*gaze.w;
            float bottom=1.614+.002*x*x+.0015*max(0.,emotion.y);
            float gap=vFace.y-bottom;
            float socket=smoothstep(-.0006,.005,top-vFace.y)*(1.-smoothstep(.65,1.07,abs(x)));
            float ring=smoothstep(.73,.96,r)*(1.-smoothstep(.96,1.1,r));
            float fibers=sin(atan(iris.y,iris.x)*81.+r*8.);
            outgoingLight+=vec3(.037,.017,.005)*smoothstep(.29,.46,r)*(1.-smoothstep(.67,.97,r))*(1.+.3*fibers);
            outgoingLight*=mix(.42,.91,socket)*(1.-.47*ring);
            vec2 sky=iris-vec2(-.23,.28)+.42*normal.xy;
            float glint=exp(-100.*dot(sky,sky));
            float tear=1.-smoothstep(.00005,.00065,abs(gap));
            outgoingLight+=vec3(.81,.91,1.)*(.68*glint+.12*tear)*socket;
          #endif
          #include <opaque_fragment>`);
      };
      m.customProgramCacheKey=()=>'portrait-cornea';
    }
    const mesh=new T.Mesh(g,a.cornea);
    mesh.onBeforeRender=f.body.close.onBeforeRender;
    f.faceFrame.parent.add(mesh);
    return mesh;
  }

  // Distribute tapered, bending tufts by actual scalp area, not vertex
  // density. Use the neutral surface for the cut and the fitted one for roots.
  function cropHair(g,rand,P,Q,C,I){
    const skin=recipe.parts.skin, {position,neutral,normal}=g.attributes;
    const tri=skin.index, smooth=T.MathUtils.smoothstep;
    const pts=[new T.Vector3(),new T.Vector3(),new T.Vector3()];
    const ids=[0,0,0],w=[0,0,0],ab=new T.Vector3(),ac=new T.Vector3();
    const root=new T.Vector3(),q=new T.Vector3(),n=new T.Vector3(),temp=new T.Vector3();
    const comb=new T.Vector3(),side=new T.Vector3(),bend=new T.Vector3();
    for(let i=0;i<tri.length;i+=3){
      for(let k=0;k<3;k++)ids[k]=skin.first+tri[i+k];
      if(neutral.getY(ids[0])<1.549)continue;
      for(let k=0;k<3;k++)pts[k].fromBufferAttribute(position,ids[k]);
      const area=ab.subVectors(pts[1],pts[0]).cross(ac.subVectors(pts[2],pts[0])).length()*.5;
      const count=Math.floor(area*235000+rand());
      for(let h=0;h<count;h++){
        const t=Math.sqrt(rand());w[0]=1-t;w[1]=t*rand();w[2]=t-w[1];
        q.setScalar(0);root.setScalar(0);n.setScalar(0);
        for(let k=0;k<3;k++){
          q.addScaledVector(temp.fromBufferAttribute(neutral,ids[k]),w[k]);
          root.addScaledVector(pts[k],w[k]);
          n.addScaledVector(temp.fromBufferAttribute(normal,ids[k]),w[k]);
        }
        const x=Math.abs(q.x),y=q.y-.01,z=q.z;
        const line=1.542+.075*smooth(z,-.023,.03)+.046*smooth(z,.067,.122)
          +.008*smooth(x,.027,.056)*smooth(z,.081,.11)+.0015*Math.sin(q.x*180);
        const fade=smooth(y-line+.003,0,.022)*smooth(y,1.548,1.649);
        if(rand()>fade || (x>.069&&y<1.627))continue;
        n.normalize();
        const wave=Math.sin(197*q.x+113*z+Math.sin(164*y));
        const length=(.002+.0055*fade)*(.62+.48*rand()+.12*wave);
        comb.set(.32+.36*wave,z>.075 ? .58 : -.55,-1);
        comb.addScaledVector(n,-n.dot(comb)).normalize();
        side.crossVectors(n,comb).normalize().multiplyScalar(.00042+.00049*rand());
        root.addScaledVector(n,-.00042);
        const base=P.length/3,lum=.01+.022*rand()+.005*wave;
        for(let k=0;k<5;k++){
          const u=k<2?0:k<4?.54:1;
          bend.copy(root).addScaledVector(n,length*u*(1.23-.52*u))
            .addScaledVector(comb,length*u*u*.72)
            .addScaledVector(side,(k%2?1:-1)*(1-u*u)+u*wave);
          P.push(bend.x,bend.y,bend.z);Q.push(q.x,q.y,q.z);
          const tone=lum*(.44+.66*u);
          C.push(tone,tone*.83,tone*.71);
        }
        I.push(base,base+1,base+2,base+2,base+1,base+3,base+2,base+3,base+4);
      }
    }
  }

  // One close-up draw under the head's inverse bind transform. Tapered
  // whiskers grow from the fitted skin, following the same jaw as the lips.
  function portraitMesh(f,g){
    const P=[],C=[],Q=[],I=[], pos=g.attributes.position.array, ref=g.attributes.neutral.array;
    const root=f.faceFrame.parent, density=f.whiskers?.density||0;
    let seed=Math.floor(f.features.z*4294967295);
    const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    if(density>.17){
      const skin=recipe.parts.skin, hair=new T.Color(f.whiskers.colour);
      const verts=g.attributes.normal.array;
      for(let j=0;j<skin.n;j++){
        const i=3*(skin.first+j), x=Math.abs(ref[i]), y=ref[i+1], z=ref[i+2];
        if(y<1.51 || y>1.603 || z<.078 || x>.077 || verts[i+2]<-.18)continue;
        const slope=T.MathUtils.smoothstep(x,.014,.072);
        const line=1.537+(.036+.019*f.features.z)*slope+.01*density;
        const arch=y+.011*T.MathUtils.smoothstep(x,.009,.029);
        const lip=arch>1.558 && arch<1.563 && x<.027 && z>.134;
        if(!lip && (y>line || (x<.026 && y>1.536)))continue;
        const n=Math.floor((lip?6:3.6)*density+rand());
        for(let h=0;h<n;h++){
          const a=P.length/3, r=.00007+rand()*.00011;
          const length=(lip ? .0028 : .0045)*density*(.42+.58*rand());
          const u=pos[i]+(rand()-.5)*.003,v=pos[i+1]+(rand()-.5)*.003,w=pos[i+2]-.00012;
          P.push(u-r,v,w,u+r,v,w,u+length*(verts[i]*.55+(rand()-.5)*.4),
            v-length*(.85-verts[i+1]*.35),w+length*(.16+.5*verts[i+2]));
          const shade=.4+rand()*1.6;
          for(let k=0;k<3;k++){
            Q.push(ref[i],y,z);
            C.push((hair.r+.025)*shade,(hair.g+.016)*shade,(hair.b+.011)*shade);
          }
          I.push(a,a+1,a+2);
        }
      }
    }
    if(f.body.keys?.portraitFit)cropHair(g,rand,P,Q,C,I);
    // Central upper and lower lip landmarks on the B3M2 cage. Curve the
    // recessed dental arch back at the canines. Only exposed on opening.
    const mid=(k)=>(pos[521*3+k]+pos[694*3+k])*.5;
    const baseY=mid(1),baseZ=mid(2)-.001;
    function arch(left,right,top,bottom,depth,col,round){
      const base=P.length/3;
      for(let row=0;row<=3;row++)for(let j=0;j<=6;j++){
        const u=j/6,v=row/3,x=left+(right-left)*u;
        const edge=(2*u-1)**4;
        P.push(x,baseY+top+(bottom-top)*v+round*v*edge,baseZ+depth-22*x*x-round*edge);
        Q.push(0,0,0);
        // The upper lip shadows the roots. The arch darkens towards the canines.
        const shade=(.25+.65*v)*(1-.55*T.MathUtils.smoothstep(Math.abs(x),.004,.023));
        C.push(...col.map(c=>c*shade));
        const a=base+row*7+j;
        if(row && j)I.push(a-8,a-1,a,a-8,a,a-7);
      }
    }
    arch(-.024,.024,.004,-.018,-.003,[.06,.011,.014],0);
    arch(-.022,.022,.004,-.002,-.001,[.27,.057,.048],0);
    const gaps=[0,.0081,.0145,.0208];
    for(let j=-3;j<3;j++){
      const side=Math.abs(j+.5);
      const k=Math.floor(side);
      const l=j<0?-gaps[k+1]:gaps[k],r=j<0?-gaps[k]:gaps[k+1];
      arch(l+.00006,r-.00006,.0015,-.0052+.00048*side+(j===1 ? .00032 : 0),0,[.54,.47,.39],.001);
    }
    const geom=new T.BufferGeometry();
    for(const [name,values] of [['position',P],['color',C],['neutral',Q]])
      geom.setAttribute(name,new T.Float32BufferAttribute(values,3));
    geom.setIndex(I);geom.computeVertexNormals();geom.userData.fitted=true;
    const a=actor(f);
    if(!a.groom){
      a.groom=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.9});
      a.groom.onBeforeCompile=sh=>{
        sh.uniforms.emotion=a.emotion;
        sh.vertexShader='attribute vec3 neutral; uniform vec4 emotion;\n'+sh.vertexShader.replace(
          '#include <begin_vertex>','#include <begin_vertex>\n'+jawVS+`
          if(neutral.y==0.)transformed.z-=.004*(1.-smoothstep(.0,.38,emotion.x));
        `);
      };
      a.groom.customProgramCacheKey=()=>'portrait-detail';
    }
    const mesh=new T.Mesh(geom,a.groom);
    mesh.onBeforeRender=()=>a.emotion.value.copy(f.emotion);
    root.add(mesh);
    return mesh;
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
      bd.eyeSlot=regions.indexOf('eye');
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
      if(bd.portrait)bd.portrait.visible=level===0 && !compact && !bd.away;
      if(bd.shell)bd.shell.visible=false;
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
    // Use the shared neutral cage so surface detail follows the expressions.
    float cropped=0.;
    vec3 p=vFace;
    p.y-=.010;
    float gloss=0.,softSkin=0.,pore=0.;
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
    if(y>1.535 && x<.09) {
      float hairline=mix(1.542,1.617,smoothstep(-.023,.03,z))
        +.046*smoothstep(.067,.122,z)+(.007+.022*features.w)*smoothstep(.027,.056,x)*smoothstep(.081,.11,z);
      float tuft=fract(sin(dot(floor(vec2(p.x+.47*z,y-.65*z)*1200.),vec2(12.9898,78.233)))*43758.5453);
      float grainFade=1.-smoothstep(.0004,.002,length(fwidth(p)));
      float crop=smoothstep(hairline-.004,hairline+.011,y+.005*(tuft-.5)*grainFade);
      crop*=1.-smoothstep(.069,.081,x)*(1.-smoothstep(1.612,1.638,y));
      crop*=mix(.49,.98,smoothstep(.13,.34,features.y));
      vec3 roots=vec3(.011,.008,.006)+kAccent*.35;
      diffuseColor.rgb=mix(diffuseColor.rgb,roots*(1.+.72*grainFade*(tuft-.5)),crop);
      cropped=crop;
    }
    if(y>1.46 && z>.05 && x<.091){
      float brow=length(vec2((x-.032)/.024,(y-1.62)/.011));
      float socket=length(vec2((x-.032)/.023,(y-1.611)/.012));
      float cheek=length(vec2((x-.046)/.027,(y-1.588)/.024));
      float mouth=length(vec2(x/.026,(y-1.539)/.009));
      float chin=1.-smoothstep(1.516,1.544,y);
      float temple=smoothstep(.046,.079,x)*(1.-smoothstep(1.57,1.63,y));
      float lip=(1.-smoothstep(.69,1.12,mouth))*smoothstep(.107,.128,z);
      vec3 skinTone=diffuseColor.rgb;
      skinTone*=1.-.095*exp(-brow*brow)-.12*exp(-socket*socket);
      skinTone*=mix(vec3(1.),vec3(1.04,.975,.96),exp(-cheek*cheek));
      skinTone*=mix(vec3(1.),vec3(1.02,.84,.86),lip);
      float seam=(1.-smoothstep(.0003,.0017,abs(y-1.54)))*lip;
      skinTone*=1.-seam*.55;
      // Use filtered grain at close range and the average colour at distance.
      vec2 grainUV=vec2(p.x+p.z*.56,y+p.z*.36)*770.;
      float noise=fract(sin(dot(floor(grainUV),vec2(12.9898,78.233)))*43758.5453);
      float fine=1.-smoothstep(.4,1.6,length(fwidth(grainUV)));
      float line=1.527+(.036+.019*features.z)*smoothstep(.014,.072,x)+.01*kText.r;
      // Short, directional sideburn and jaw strands in rest coordinates.
      // Wrap around the jaw so the grain cannot stretch into stripes
      // where the cheek turns away from a frontal projection.
      vec2 strandUv=vec2(.078*atan(x,z-.045)+.18*y,y-.22*z)*vec2(1250.,585.);
      float strandFade=1.-smoothstep(.55,1.5,length(fwidth(strandUv)));
      float strand=fract(sin(dot(floor(strandUv),vec2(19.83,41.7)))*27621.);
      float sideburn=smoothstep(.061,.076,x)*smoothstep(1.562,1.612,y)*(1.-smoothstep(.079,.107,z));
      skinTone=mix(skinTone,kAccent,sideburn*kText.r*(.53+.16*(strand-.5)*strandFade));
      float jaw=(1.-smoothstep(line-.006,line+.012,y))*smoothstep(1.468,1.51,y);
      float arch=y+.011*smoothstep(.009,.029,x);
      float moustache=smoothstep(1.543,1.549,arch)*(1.-smoothstep(1.55,1.557,arch))
        *(1.-smoothstep(.022,.033,x))*(.62+.38*smoothstep(0.,.005,x));
      float beard=max(max(jaw,temple),moustache)*(1.-lip)*smoothstep(.058,.091,z);
      // Feather the beard along the jaw, with shorter hairs near the lip
      // and a soft transition into the scanned follicle detail.
      float density=smoothstep(.03,.98,kText.r);
      float hairs=smoothstep(.22,.78,.65*strand+.35*noise);
      float amount=clamp(beard*density*(.85+.09*chin+strandFade*(hairs-.5)*.16),0.,.95);
      diffuseColor.rgb=mix(skinTone*(1.+.07*(noise-.5)*fine), kAccent*.76+skinTone*.06,amount);
      // Break up the forehead and nose highlights. Keep the cheeks and beard matte.
      float nose=(1.-smoothstep(.009,.023,x))*smoothstep(1.555,1.579,y)*(1.-smoothstep(1.602,1.625,y));
      float forehead=smoothstep(1.618,1.65,y)*(1.-smoothstep(.034,.067,x));
      softSkin=smoothstep(.05,.105,z)*(1.-cropped)*(1.-amount);
      pore=(noise-.5)*fine*softSkin;
      gloss=softSkin*(.74*lip+.78*nose+.55*forehead+emotion.w*(.32+.55*exp(-cheek*cheek)));
      // Compression above the raised brow, and at the outer eye when smiling.
      float crease=y+.002*cos(73.*x)+.0018*emotion.z+.0005*sin(217.*p.x);
      float lines=pow(max(0.,cos(crease*865.)),8.)*forehead*(1.-smoothstep(1.649,1.665,y));
      vec2 canthus=vec2(x-.054,y-1.608)/.01;
      float outerEye=exp(-dot(canthus,canthus));
      float fold=pow(max(0.,cos(880.*(y+.33*x))),6.)*outerEye;
      float wrinkle=fine*(lines*(.14*features.w+.15*max(0.,emotion.z))
        +fold*(.12*features.w+.17*max(0.,emotion.y)));
      diffuseColor.rgb*=1.-wrinkle;
      gloss*=1.-wrinkle;
      diffuseColor.rgb*=mix(vec3(1.),vec3(1.08,.94,.94),softSkin*exp(-cheek*cheek)*features.y);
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
          skinTone*=mix(vec3(1.),ratio*ratio,.26*mask);
        }
      `);
      sh.fragmentShader=sh.fragmentShader.replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        vec3 dpX=dFdx(-vViewPosition),dpY=dFdy(-vViewPosition);
        vec2 dsX=dFdx(vScan.xy), dsY=dFdy(vScan.xy);
        vec3 tissueNormal=normal;
        if(scanReady && vScan.z>.01){
          vec3 rX=cross(dpY,normal),rY=cross(normal,dpX);
          vec3 tangent=rX*dsX.x+rY*dsY.x;
          vec3 bitangent=rX*dsX.y+rY*dsY.y;
          float scale=inversesqrt(max(1e-14,max(dot(tangent,tangent),dot(bitangent,bitangent))));
          // Keep pores in the specular reflection. Use a wider footprint
          // for diffuse response without blurring eyes, hair or the kit.
          vec2 fine=textureGrad(scanNormal,vScan.xy,dsX,dsY).xy*2.-1.;
          float footprint=max(length(dsX),length(dsY));
          float span=max(1.,.005/max(footprint,1e-6));
          vec2 broad=textureGrad(scanNormal,vScan.xy,span*dsX,span*dsY).xy*2.-1.;
          float strength=vScan.z*scale;
          tissueNormal=normalize(normal+.28*strength*(broad.x*tangent-broad.y*bitangent));
          normal=normalize(normal+.46*strength*(fine.x*tangent-fine.y*bitangent));
        }
      `);
      // Adjust only the direct Lambert term after Three applies shadows.
      // Each light gets its own soft terminator, wider in the red channel.
      const lights=T.ShaderChunk.lights_fragment_begin.replace(/RE_Direct\([^;]+\);/g,`$&
        {
          float nl=dot(tissueNormal,directLight.direction);
          vec3 width=vec3(.42,.24,.16);
          vec3 lit=max(vec3(0.),nl+width)/((1.+width)*(1.+width));
          float original=max(0.,dot(geometryNormal,directLight.direction));
          reflectedLight.directDiffuse+=(lit-original)*directLight.color*
            BRDF_Lambert(material.diffuseColor)*(.64*softSkin);
        }`);
      sh.fragmentShader=sh.fragmentShader.replace('#include <lights_fragment_begin>',lights);
    };
    m.customProgramCacheKey=()=>base.customProgramCacheKey()+'-scan2';
    scanMats.set(base,m);
    return m;
  }

  // Deform in bind space before skinning. Keep wrists, collar, waistband,
  // cuffs and boots pinned. Both mesh resolutions use the same rest cage.
  const strain={
    skin:`
      if(ax>.24 && h>1. && h<1.34){
        float t=dot(vec3(ax,h,neutral.z)-vec3(.382,1.161,.047),vec3(.65,-.54,.53));
        float biceps=1.-smoothstep(.005,.073,abs(t+.078));
        float forearm=1.-smoothstep(.004,.076,abs(t-.063));
        float tendon=1.-smoothstep(.0,.029,abs(t));
        clothOffset+=normal*(limb.y*(.009*biceps+.004*forearm-.002*tendon)
          +.003*limb.x*biceps);
        objectNormal+=vec3(.65*sign(neutral.x),-.54,.53)*limb.y*
          (2.8*biceps*(t+.078)+1.4*forearm*(t-.063));
      }`,
    shirt:`
      float cap=smoothstep(.096,.195,ax)*(1.-smoothstep(.21,.299,ax))
        *smoothstep(1.23,1.36,h)*(1.-smoothstep(1.424,1.474,h));
      clothOffset+=normal*cap*(.012*limb.x+.005*limb.y);
      float fabric=smoothstep(.937,1.047,h)*(1.-smoothstep(1.21,1.354,h))
        *smoothstep(.0,.115,ax)*(1.-smoothstep(.166,.215,ax));
      float phase=99.*(h-.41*ax+.019*limb.w+.016*limb.x);
      float pull=fabric*(.019*limb.x-.014*limb.w);
      clothOffset.y+=pull;
      clothOffset+=normal*fabric*(.004*limb.x*sin(phase)+.012*limb.w);
      objectNormal.y-=fabric*.28*limb.x*cos(phase);`,
    trousers:`
      float lag=neutral.x>0.?trouserLag.x:trouserLag.y;
      float knee=1.-smoothstep(.014,.148,abs(h-.489));
      float back=1.-smoothstep(-.042,.065,neutral.z);
      float phase=134.*(h+.18*ax+.019*lag+.009*limb.z);
      float crease=knee*back*limb.z;
      float shin=1.-smoothstep(.0,.168,abs(h-.315));
      clothOffset+=normal*(.005*crease*sin(phase)+.006*knee*(1.-back)*limb.z);
      clothOffset.z+=.017*lag*shin;
      clothOffset.y+=.012*limb.z*shin;
      objectNormal.y-=.38*crease*cos(phase);`
  };
  function deform(sh,region,a){
    sh.uniforms.leftPose=a.left;sh.uniforms.rightPose=a.right;
    sh.uniforms.trouserLag=a.trouserLag;
    const attr=region==='skin'?'':'attribute vec3 neutral;\n';
    sh.vertexShader=attr+'uniform vec4 leftPose,rightPose; uniform vec2 trouserLag;\n'+
      sh.vertexShader.replace('#include <beginnormal_vertex>',`
        #include <beginnormal_vertex>
        vec3 clothOffset=vec3(0.);
        {
          float ax=abs(neutral.x), h=neutral.y;
          vec4 limb=neutral.x>0.?leftPose:rightPose;
          ${strain[region]}
        }`).replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed+=clothOffset;');
  }
  function finish(base,region,a) {
    const facial=['skin','eye','brow','lash','hair'].includes(region);
    if(!facial && !['shirt','trousers','hair'].includes(region)) return base;
    const pool=a.mats;
    if(pool.has(base)) return pool.get(base);
    const m=base.clone();
    if(region==='shirt'||region==='trousers'){
      m.normalScale.setScalar(region==='trousers' ? .75 : .45);
      m.aoMapIntensity=.47;
      m.roughness=.81;
    }
    let portrait;
    if(region==='skin'){
      m.roughness=.65;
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
    if(region==='eye') m.roughness=.18;
    if(region==='hair'){
      // Overlapping hair cards must occlude the layers behind them even
      // when the camera is moving around an uncovered head.
      m.alphaTest=.19;
      m.roughness=.93;
    }
    m.onBeforeCompile=(sh,renderer)=>{
      base.onBeforeCompile(sh,renderer);
      if(region==='shirt'||region==='trousers') fabric(sh,region==='shirt');
      if(facial) animateShader(sh,region,a);
      if(strain[region]) deform(sh,region,a);
      if(region==='brow'||region==='lash') return;
      if(region==='eye'){
        sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`
          float glint=0.;
          #ifdef USE_MAP
            vec2 iris=(vMapUv-(vMapUv.x>.5?vec2(.707,.705):vec2(.291,.291)))/.114;
            // Recessed iris behind a convex, reflective cornea.
            iris+=.085*normal.xy*(1.-smoothstep(.54,1.,length(iris)));
            float radius=length(iris);
            if(radius<1.) {
              float theta=atan(iris.y,iris.x);
              float fibers=sin(theta*62.+radius*7.)+.5*sin(theta*111.-radius*11.);
              vec3 tint=mix(vec3(.058,.021,.006),vec3(.086,.064,.027),features.x);
              tint=mix(tint,vec3(.032,.058,.066),smoothstep(.88,.98,features.x));
              outgoingLight*=.65+.28*smoothstep(.26,.46,radius);
              outgoingLight+=.48*tint*smoothstep(.27,.44,radius)*(1.-smoothstep(.73,.96,radius))*(1.+.21*fibers);
              outgoingLight*=1.-.44*smoothstep(.78,.97,radius);
            }
            #if NUM_DIR_LIGHTS > 0
              vec3 cornea=normalize(normal+.16*vec3(iris,0.));
              vec3 halfDir=normalize(directionalLights[0].direction+normalize(vViewPosition));
              glint=pow(max(0.,dot(cornea,halfDir)),320.);
            #endif
            vec2 sky=iris-vec2(-.21,.26)+.24*normal.xy;
            glint+=.67*exp(-122.*dot(sky,sky));
            float along=(abs(vFace.x)-.032)/.016;
            float rim=1.614+.003*along*along;
            float wet=(1.-smoothstep(.00012,.00085,abs(vFace.y-rim)))*(1.-smoothstep(.55,1.,abs(along)));
            glint+=.23*wet;
          #endif
          // The upper lid shades the sclera even under stadium fill light.
          float lidShade=1.;
          #ifdef USE_MAP
            float lidGap=1.626-.004*along*along-vFace.y;
            lidShade=(.53+.47*smoothstep(-.0004,.005,lidGap))*(1.-.32*smoothstep(.62,1.,abs(along)));
            glint*=smoothstep(0.,.002,lidGap);
          #endif
          outgoingLight = (outgoingLight*.77 + diffuseColor.rgb*.095)*lidShade + vec3(.94,.98,1.)*glint*.74;
          #include <opaque_fragment>`);
        return;
      }
      if(region==='hair'){
        sh.vertexShader='varying vec3 scalp;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
          scalp=neutral;
          #include <begin_vertex>
          float crown=smoothstep(1.638,1.737,neutral.y);
          float buzz=1.-smoothstep(.38,.60,features.y);
          float curls=smoothstep(.55,.73,features.y);
          float lock=sin(neutral.x*149.+sin(neutral.z*172.))*sin(neutral.z*131.+neutral.y*79.);
          transformed.y+=crown*((features.y-.64)*.025+curls*.002*lock);
          transformed.x+=crown*(features.x-.5)*.019;
          transformed.x*=1.-.09*buzz*smoothstep(1.58,1.65,neutral.y);
          transformed.z-=buzz*.014*smoothstep(.086,.145,neutral.z);
        `);
        sh.fragmentShader='varying vec3 scalp;\n'+sh.fragmentShader;
        sh.fragmentShader=sh.fragmentShader.replace('#include <color_fragment>',`
          #include <color_fragment>
          if(features.y<.36) discard;
          float cutNoise=fract(sin(dot(floor(vec2(scalp.x+.47*scalp.z,scalp.y)*1450.),vec2(45.1,96.7)))*5048.42);
          float templeLine=1.612+(.049+.014*features.w)*smoothstep(.068,.123,scalp.z)
            +.014*smoothstep(.25,.8,features.w)*smoothstep(.025,.06,abs(scalp.x));
          float fade=smoothstep(templeLine-.009,templeLine+.021,scalp.y);
          diffuseColor.a*=clamp(fade+.14*(cutNoise-.5),0.,1.);
          float flow=scalp.x+(features.z-.5)*1.32*scalp.z+.018*sin(24.*scalp.y);
          flow+=smoothstep(.36,.75,features.x)*.0025*sin(270.*scalp.z+sin(160.*scalp.x));
          float grain=sin(1760.*flow+3.*sin(260.*flow));
          float strands=1.-smoothstep(.00045,.0028,length(fwidth(scalp)));
          diffuseColor.rgb*=.38+.19*fade+strands*(.21*(cutNoise-.5)+.09*grain);`);
        sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`
          // Keep the scalp's broad highlight across differently angled cards.
          float sheen=.5+.5*sin(67.*flow+sin(93.*scalp.z));
          outgoingLight=mix(outgoingLight,diffuseColor.rgb*.76,.74)
            +vec3(.013,.011,.009)*fade*(.35+.65*sheen+strands*(.32*grain+.5*(cutNoise-.5)));
          #include <opaque_fragment>`);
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
      if(region==='skin') sh.fragmentShader=sh.fragmentShader.replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        roughnessFactor=clamp(roughnessFactor-.19*gloss+.09*pore,.37,.84);
      `).replace('#include <opaque_fragment>',`
        // A low neutral fill keeps eye sockets readable in backlight.
        outgoingLight += diffuseColor.rgb * (vec3(.105,.094,.09)+softSkin*vec3(.054,.086,.11));
        outgoingLight *= 1.-.62*cropped;
        #include <opaque_fragment>`);
    };
    m.customProgramCacheKey=()=> 'match-close-'+(base.userData.official?'official-':base.userData.whites?'whites-':'')+region+'-'+base.customProgramCacheKey();
    pool.set(base,m);
    return m;
  }

  function portrait(f,near){
    const bd=f.body;
    if(bd.keys?.portraitFit && bd.eyeSlot>=0){
      if(near && !bd.shell)bd.shell=eyeShell(f,bd.refined,bd.eyeSlot);
      if(bd.shell){
        bd.shell.visible=near;
        const front=bd.faceMats?.[0]||bd.close.material;
        front[bd.eyeSlot]=near ? (hiddenShoe ||= new T.MeshBasicMaterial({visible:false})) : bd.tailored[bd.eyeSlot];
      }
    }
    if(near && !bd.portrait && bd.refined && f.faceFrame?.parent && f.whiskers)
      bd.portrait=portraitMesh(f,bd.refined);
    if(bd.portrait)bd.portrait.visible=near;
  }
  return {load,detail,update,portrait,motion};
})();
