/* Detailed match kit, exported by Blender (scripts/build_athletes.py).
   All geometry shares the existing rig. A missing kit keeps the standard XI. */
const B3PRO = (() => {
  let data;
  function load(T, buf) {
    if (!buf || new DataView(buf).getUint32(0) !== 0x4b495431) return;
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
      if (name==='uniform') geo.userData.nb = new Uint16Array(buf,base+p.bind,p.n);
      parts[name] = geo;
    }
    const vi = new Uint16Array(buf,base+h.ids,h.count);
    const d = new Int16Array(buf,base+h.offsets,h.count*3);
    const normals = new Int8Array(buf,base+h.normals,h.count*3);
    const dn = new Int8Array(h.count*4);
    for(let i=0;i<h.count;i++) for(let k=0;k<3;k++) dn[4*i+k]=normals[3*i+k];
    data = {T, parts, count:h.vertices, morph:{vi,d,dn,step:0.00001},
      mat:new T.MeshStandardMaterial({vertexColors:true,roughness:0.57,side:T.DoubleSide})};
  }

  function bind(geo,morph) {
    if (!data || geo.attributes.position.count!==data.count) return;
    const g=data.parts.uniform, ids=g.userData.nb;
    for (const name of ['skinWeight','skinIndex']) {
      const src=geo.attributes[name].array, dst=new src.constructor(ids.length*4);
      ids.forEach((idx,i)=>dst.set(src.subarray(idx*4,idx*4+4),4*i));
      g.setAttribute(name,new data.T.BufferAttribute(dst,4));
    }
    morph.matchFit=data.morph;
    data.ready=true;
  }

  function trim(f,name,parent) {
    const {T,parts,mat}=data;
    let obj;
    if (name==='uniform') {
      obj=new T.SkinnedMesh(B3BODY.fitGear(f,parts.uniform),mat);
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
