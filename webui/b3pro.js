/* Detailed match kit, exported by Blender (scripts/build_athletes.py).
   All geometry shares the existing rig. A missing kit keeps the standard XI. */
const B3PRO = (() => {
  let data;
  function unpack(T, buf) {
    const len = new DataView(buf).getUint32(4,true), base = 8+len;
    const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf,8,len)));
    const palette = h.palette.map(hex=>new T.Color(hex));
    const parts = {};
    for (const [name,p] of Object.entries(h.parts)) {
      const geo = new T.BufferGeometry();
      const positions = new Int16Array(buf,base+p.p,p.n*3);
      const rgb = new Float32Array(p.n*3);
      new Uint8Array(buf,base+p.c,p.n).forEach((idx,i)=>palette[idx].toArray(rgb,3*i));
      geo.setAttribute('position',new T.BufferAttribute(Float32Array.from(positions,x=>x/10000),3));
      geo.setAttribute('color',new T.BufferAttribute(rgb,3));
      geo.setIndex(new T.BufferAttribute(new Uint16Array(buf,base+p.i,p.t*3),1));
      geo.computeVertexNormals();
      faceOut(geo);
      if (name==='uniform'||name==='gloves') geo.userData.nb = new Uint16Array(buf,base+p.bind,p.n);
      parts[name] = geo;
    }
    return {parts,h,base};
  }

  /* A point used only by a triangle of no area (the hub of each round stud and disc) gets no direction. Nothing shows
     it on the full kit, but the lighter one for the middle distance (bat3d.js: reducedGear) may keep that point for
     its neighbours: the disc on a helmet and the soles of the boots then had no light worked out, and shone pure white
     with a glow round them on some graphics cards (black on others). It takes the direction of the nearest point. */
  function faceOut(geo) {
    const p=geo.attributes.position.array, n=geo.attributes.normal.array;
    const lost=i=>!(n[i]*n[i]+n[i+1]*n[i+1]+n[i+2]*n[i+2]>1e-6), bare=[];
    for(let i=0;i<n.length;i+=3) if(lost(i)) bare.push(i);
    const found=bare.map(i=>{
      let best=Infinity, at=-1;
      for(let j=0;j<n.length;j+=3){
        const d=(p[i]-p[j])**2+(p[i+1]-p[j+1])**2+(p[i+2]-p[j+2])**2;
        if(d<best && !lost(j)){ best=d; at=j; }
      }
      return at<0 ? [0,1,0] : [n[at],n[at+1],n[at+2]];
    });
    bare.forEach((i,k)=>n.set(found[k],i));
  }

  // Combine per role at load time to keep the same draw count. Indices and
  // vertex-to-body references must stay in the same order through fitting.
  function combine(T,...meshes) {
    const g=new T.BufferGeometry();
    const join=arrays=>{
      const out=new arrays[0].constructor(arrays.reduce((sum,a)=>sum+a.length,0));
      let offset=0;
      for(const a of arrays){ out.set(a,offset); offset+=a.length; }
      return out;
    };
    for(const a of ['position','normal','color']){
      g.setAttribute(a,new T.BufferAttribute(join(meshes.map(m=>m.attributes[a].array)),3));
    }
    let offset=0;
    g.setIndex(new T.BufferAttribute(join(meshes.map(m=>{
      const indices=m.index.array.map(i=>i+offset);
      offset+=m.attributes.position.count;
      return indices;
    })),1));
    if(offset>65535) throw Error('match kit exceeds 16-bit index range');
    if(meshes[0].userData.nb) g.userData.nb=join(meshes.map(m=>m.userData.nb));
    return g;
  }

  function load(T, buf, upgrade) {
    if (!buf || new DataView(buf).getUint32(0) !== 0x4b495431) return;
    const {parts,h,base}=unpack(T,buf);
    if(upgrade) try {
      if(new DataView(upgrade).getUint32(0)!==0x4d4b5431) throw Error('kit format');
      const {parts:extra,h:meta}=unpack(T,upgrade);
      if(meta.vertices!==h.vertices || !extra.pad || !extra.helmet ||
         !extra.uniform || !extra.gloves) throw Error('kit topology');
      // Paint the placket on the animated chest. Remove the original
      // floating button strip while keeping both folded collar panels.
      const collar=extra.uniform, p=collar.attributes.position;
      const keep=[], idx=collar.index.array;
      for(let i=0;i<idx.length;i+=3){
        const v=idx[i];
        if(Math.abs(p.getX(v))<.013 && p.getZ(v)>.114 && p.getY(v)>1.34) continue;
        keep.push(idx[i],idx[i+1],idx[i+2]);
      }
      collar.setIndex(keep);
      const uniform=combine(T,parts.uniform,collar);
      // White leather, not a white light: under the floodlights pure white shoes burned out and glowed.
      const at=uniform.attributes.position, tone=uniform.attributes.color.array;
      for(let i=0;i<at.count;i++) if(at.getY(i)<.13) for(let k=3*i;k<3*i+3;k++) tone[k]*=.45;
      const striker=combine(T,uniform,extra.gloves);
      const helmet=combine(T,parts.helmet,extra.helmet);
      Object.assign(parts,{uniform,striker,helmet,pad:extra.pad});
    } catch(err) { console.warn('Using standard match gear',err); }
    const vi = new Uint16Array(buf,base+h.ids,h.count);
    const d = new Int16Array(buf,base+h.offsets,h.count*3);
    const normals = new Int8Array(buf,base+h.normals,h.count*3);
    const dn = new Int8Array(h.count*4);
    for(let i=0;i<h.count;i++) for(let k=0;k<3;k++) dn[4*i+k]=normals[3*i+k];
    data = {T, parts, count:h.vertices, morph:{vi,d,dn,step:0.00001},
      mat:new T.MeshStandardMaterial({vertexColors:true,roughness:0.82,side:T.DoubleSide})};
    // the shirt bends with the body and the pads don't: with one material for both, three.js checked its shader anew
    // each time it went from one to the other, on every frame
    data.skin=data.mat.clone();
  }

  function bind(geo,morph) {
    if (!data || geo.attributes.position.count!==data.count) return;
    for (const g of [data.parts.uniform,data.parts.striker].filter(Boolean)) {
      const ids=g.userData.nb;
      for (const name of ['skinWeight','skinIndex']) {
        const src=geo.attributes[name].array, dst=new src.constructor(ids.length*4);
        ids.forEach((idx,i)=>dst.set(src.subarray(idx*4,idx*4+4),4*i));
        g.setAttribute(name,new data.T.BufferAttribute(dst,4));
      }
    }
    morph.matchFit=data.morph;
    data.ready=true;
  }

  function trim(f,name,parent) {
    const {T,parts,mat}=data;
    let obj;
    if (name==='uniform') {
      const kit=(f.faceRole==='bat' || f.faceRole==='ns') && parts.striker ? parts.striker : parts.uniform;
      f.matchKit=!!parts.striker;
      obj=new T.SkinnedMesh(B3BODY.fitGear(f,kit),data.skin);
      obj.bind(f.body.mesh.skeleton,new T.Matrix4());
      B3BODY.cullRound(obj);
    } else obj=new T.Mesh(parts[name],mat);
    parent.add(obj);
    (f.trim ||= []).push(obj);
  }

  // The side panel curves into the sleeve. Keep the number and badge areas clear.
  const shirt = `
    float sideLine = kax + .034*cos((kp.y-1.17)*11.0);
    float diag = kp.y - kax*.36;
    float rib = smoothstep(.88,1.,cos(125.66*diag));
    if (karm) {
      float cuff = .68*kax - .73*kp.y;
      kc = mix(diffuseColor.rgb*.48,kAccent,.17);
      if(cuff>-.775) kc = kAccent;
      if(abs(cuff+.768)<.0025) kc=vec3(.94);
    } else {
      if (kp.y<1.27 && sideLine>.167 && kax>.125) {
        kc = mix(diffuseColor.rgb*.38,kAccent,.12);
        if (sideLine<.175) kc=kAccent;
      }
      if (kp.y<1.10 || (kn.z>.25 && kp.y<1.202)) {
        float chevron = smoothstep(.4,.55,fract(20.*diag));
        kc = mix(kc*.82,kc*1.04,chevron);
        kc = mix(kc,kAccent,.12*rib);
      }
      if (kn.z>.3 && kp.z>.03 && kax<.136 && kp.y>1.215 && kp.y<1.303) {
        vec2 uv = vec2(kp.x/.272+.5,(kp.y-1.215)/.088);
        vec4 mark = texture2D(kFront,uv);
        kc = mix(kc,mark.rgb,mark.a);
      }
    }
    if (kp.y>1.375) {
      float edge = length(vec2(kp.x/.085,(kp.z-.015)/.075));
      if(edge<1.24) kc = mix(vec3(.012,.023,.05),kAccent,.08);
      if(abs(edge-1.13)<.025) kc=vec3(.87,.62,.22);
    }
    diffuseColor.rgb = kc;`;
  function front(canvasTex,team,color) {
    return canvasTex(512,128,(ctx,w,h)=>{
      ctx.font='900 78px Arial';ctx.textAlign='center';
      ctx.lineWidth=7;ctx.strokeStyle='#071831';ctx.strokeText(team,w/2,90,w-34);
      ctx.fillStyle=color;ctx.fillText(team,w/2,90,w-34);
      ctx.fillStyle='#e1b062';ctx.fillRect(158,108,196,5);
    });
  }
  return {load,bind,trim,shirt,front,get ready(){return data?.ready;}};
})();
