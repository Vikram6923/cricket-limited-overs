/* Meridian Park. Metres in a local frame centred on the square, +z towards
   the striker. Three batches for structure, windows and signage.
   The stand is outside the dynamic shadow box. Bake the two lighting
   conditions into a shared two-row lighting texture for all cameras. */
const B3VENUE = (() => {
  function build(T, scene, R, centre, canvasTex, atlas) {
    // The structural faces use authored daylight and floodlit radiance.
    // Bake each distinct pair once. This works with moving cameras too,
    // independently of the fixed-camera colour/depth cache.
    const pos=[], texels=[], lighting=new Map();
    function face(a,b,c,d,light,dark) {
      const key=light+'|'+dark;
      if(!lighting.has(key))lighting.set(key,{x:lighting.size,light,dark});
      const x=lighting.get(key).x;
      for(const vertex of [a,b,c,a,c,d]){
        pos.push(...vertex);
        texels.push(x);
      }
    }
    const stone = ['#d6dcd7','#7894ae'], white = ['#fff8e4','#bed9ea'];
    const under = ['#435665','#192943'], ink = ['#102638','#091328'];
    const brass = ['#c69a54','#ffbd70'], steel = ['#9cafb6','#4a6c8e'];
    const D = R+22;
    const point = (x,y,z) => [x,y,z-D];
    const front = (x,y,z,w,h,col) => face(point(x,y,z),point(x+w,y,z),point(x+w,y+h,z),point(x,y+h,z),...col);
    function slab(x,y,z,w,h,d,col) {
      front(x,y,z,w,h,col);
      for (const i of [0,h]) face(point(x,y+i,z),point(x+w,y+i,z),point(x+w,y+i,z-d),point(x,y+i,z-d),...(i ? stone : under));
      for (const i of [0,w]) frontSide(x+i,y,z,h,d,steel);
    }
    function frontSide(x,y,z,h,d,col) {
      face(point(x,y,z),point(x,y+h,z),point(x,y+h,z-d),point(x,y,z-d),...col);
    }
    function spar(a,b,width,col) {
      const v = new T.Vector3(...b).sub(new T.Vector3(...a)).normalize();
      const n = new T.Vector3(0,0,1).cross(v).normalize().multiplyScalar(width/2);
      const m = n.clone().cross(v);
      const offset = (p,u) => new T.Vector3(...p).add(u).toArray();
      for (const u of [n,m]) {
        const l = u.clone().negate();
        face(offset(a,u),offset(b,u),offset(b,l),offset(a,l),...col);
      }
    }
    // Two galleries. Glazing in the shadow of the overhang, with alternating
    // reflected sky, dark spandrels, recessed doorways and warm interiors.
    const W = 46;
    for (let floor=0; floor<2; floor++) {
      const y = 12+floor*5.7;
      front(-W,y,-2,2*W,6,ink);
      slab(-W,y,4,2*W,0.65,12,stone);
      front(-W,y+0.58,4.02,2*W,0.11,brass);
      for (let i=0; i<46; i++) {
        const x = -W+2*i;
        if (i%4===0) slab(x,y+0.62,2.9,0.44,5.1,3,stone);
        front(x,y+0.65,4.05,0.065,1.14,steel);
      }
      front(-W,y+0.71,3.97,2*W,0.53,under);
      front(-W,y+1.73,4.08,2*W,0.085,white);
      front(-W,y+5.22,3.1,2*W,0.11,brass);
      for (const x of [-45.5,-23,20,42.5]) {
        slab(x,y,4.2,3,5.7,5,under);
        for (let k=0;k<5;k++) front(x+0.22+0.55*k,y,4.24,0.17,5.7,brass);
      }
    }
    slab(-W,23.4,5,2*W,0.6,14,white);
    slab(-W,24,3,2*W,2.8,11,ink);
    front(-W,26.55,3.1,2*W,0.16,brass);
    // Render the two glazed galleries as one atlas. Fixed room and spectator
    // positions keep the windows consistent when the lights switch on.
    function glazing(n) {
      return canvasTex(2048,256,(g,w,h)=>{
        let seed = 312;
        const random = () => ((seed = Math.imul(seed,1664525)+1013904223 >>> 0)/4294967296);
        for (let row=0;row<2;row++) {
          g.save(); g.translate(0,row*128);
          const pane = w/46;
          for(let i=0;i<46;i++) {
            const x = i*pane;
            const room = (Math.floor(i/4)*37+row*11)%7;
            const lit = n && room<4;
            const grad = g.createLinearGradient(0,0,0,128);
            grad.addColorStop(0,'#081627');
            grad.addColorStop(0.32,lit?'#986f4b':n?'#214765':'#376073');
            grad.addColorStop(0.65,lit?'#564039':n?'#142638':'#658a98');
            grad.addColorStop(1,'#102334');
            g.fillStyle=grad; g.fillRect(x,0,pane+1,128);
            g.fillStyle='rgba(5,19,32,'+(random()*0.35)+')'; g.fillRect(x,0,pane+1,128);
            g.fillStyle=lit?'#ffd28c':n?'#87a9bb55':'#e2f9ff70';
            if(random()<0.72) g.fillRect(x+6,23+6*random(),pane-12,3);
            g.fillStyle=n?'#0713206e':'#b8e8ff25'; g.fillRect(x,36,pane,4);
            g.fillStyle='#101e29a8';g.fillRect(x,4,3,124);
            g.fillStyle='#bde2ec50';g.fillRect(x+3,4,1,124);
            for(let j=0;j<4;j++) {
              const px=x+random()*pane, py=81+random()*25;
              g.fillStyle='#142637c9'; g.beginPath();g.arc(px,py,3,0,2*Math.PI);g.fill();
              g.fillStyle=['#0d1d2c','#283850','#bcbab2','#703732','#807260'][Math.floor(random()*5)];
              g.fillRect(px-5,py+4,10,Math.min(16,124-py));
            }
          }
          g.restore();
        }
      });
    }
    const windows = new T.PlaneGeometry(2*W,11.4);
    const panes = new T.Mesh(windows,new T.MeshBasicMaterial({map:glazing(false)}));
    const glassMaps = [panes.material.map,glazing(true)];
    panes.position.set(0,17.7,centre-D+0.15); scene.add(panes);
    // Six saddle roof bays with cantilever trusses and cable stays.
    for (let i=0; i<=6; i++) {
      const x = (i-3)*W/3;
      const p = point(x,27.4,12);
      spar(point(x,26.8,1),p,0.36,steel);
      spar(point(x,26.7,-8),p,0.3,stone);
      if (i%2===1) {
        const mast = point(x,35,-3);
        spar(point(x,26,-3),mast,0.26,white);
        for (const dx of [-7,7]) spar(mast,point(x+dx,29.7,12),0.095,steel);
        face(mast,point(x+2.4,35.4,-3),point(x+2.4,34.2,-3),point(x,33.8,-3),'#007481','#17aeb2');
      }
      if (i===6) break;
      const edge = (t,z,dy) => point(x+t*W/3,27.4+dy+2.45*Math.sin(Math.PI*t)+(12-z)*0.055,z);
      for(let k=0;k<12;k++) {
        const a=k/12,b=(k+1)/12;
        face(edge(a,12,0),edge(b,12,0),edge(b,-12,0),edge(a,-12,0),...(k<6 ? steel : stone));
        face(edge(a,12,0),edge(b,12,0),edge(b,12,0.52),edge(a,12,0.52),...white);
        spar(edge(a,12,-0.13),edge(b,12,-0.13),0.12,brass);
        if (k%3===0) spar(edge(a,12,-0.18),edge(a,-12,-0.18),0.15,under);
      }
    }
    // Return walls close the gap to the circular upper tier.
    for (const s of [-1,1]) {
      frontSide(s*W,12,3,14.8,30,under);
      const end = (r,y) => [s*r*Math.sin(0.48),y,-r*Math.cos(0.48)];
      face(point(s*W,12,3),point(s*W,26,3),end(R+44,27),end(R+25,12),...under);
      for (const y of [14,18,23]) spar(point(s*W,y,3),end(R+25+(y-14)*1.9,y),0.4,stone);
    }
    // Seat rows follow the same slope and angular opening as the two
    // concrete bowls. All bays share the pavilion's baked structural batch.
    const seats=[], sections=[], uv=[], phases=[];
    let seed=139;
    const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    const teal=['#126275','#148099'], dark=['#152634','#081523'];
    function tier(inner,y0,depth,rise,gap,bays,rows,cols) {
      const arc=2*(Math.PI-gap)/bays;
      for(let bay=0;bay<bays;bay++){
        const angle=gap+arc*bay, r=R+inner;
        const ids=[], bounds=new T.Box3(), vertex=new T.Vector3();
        sections.push({angle:angle+.5*arc,ids,bounds});
        const at=(u,v,h=0,off=0)=>{
          const a=angle+arc*u, d=r+depth*v+off;
          return [Math.sin(a)*d,y0+rise*v+h,-Math.cos(a)*d];
        };
        function panel(l,b,w,h,v,col,off=0){
          face(at(l,v,b,off),at(l+w,v,b,off),at(l+w,v,b+h,off),at(l,v,b+h,off),...col);
        }
        // Stair treads with safety stripes, handrails and recessed portals.
        for(let j=0;j<rows;j++){
          const v=j/rows;
          panel(-.043,.035,.086,.21,v,j%4===0?brass:steel);
        }
        for(const u of [-.044,.044]){
          spar(at(u,0,.82),at(u,1,.82),.095,white);
          for(let j=0;j<rows;j+=4)spar(at(u,j/rows),at(u,j/rows,.82),.07,steel);
        }
        const gate=.34;
        panel(.392,0,.216,2.75,gate,stone,-.21);
        panel(.407,0,.186,2.53,gate,dark,-.24);
        panel(.43,2.16,.14,.13,gate,white,-.27);
        panel(.46,2.8,.08,.35,gate,teal,-.3);
        for(const u of [.392,.608]){
          face(at(u,gate),at(u,gate,2.75),at(u,gate+.26,.45),at(u,gate+.26),...under);
          spar(at(u,gate,2.8),at(u,gate+.26,.5),.12,steel);
        }
        // Front balustrade and small alternating supporters' banners.
        panel(0,0,1,.35,0,under,-.36);
        panel(0,.92,1,.085,0,steel,-.36);
        for(let i=0;i<10;i++)panel(i/10,0,.004,1,0,steel,-.36);
        for(const u of [.11,.7]){
          panel(u,.14,.18,.74,0,bay%2?teal:ink,-.41);
          panel(u,.38,.18,.17,0,bay%2?white:brass,-.44);
        }
        if(gap){
          // Slatted wind screen behind the upper concourse. The solid
          // return and vertical mullions carry the rear of each roof bay.
          panel(0,1.94,1,5.91,1,dark,5.65);
          for(let j=0;j<5;j++)panel(0,2.25+j*.97,1,.57,1,under,5.25);
          for(let j=0;j<6;j++){
            const u=j/6;
            panel(u,1.92,.013,5.86,1,steel,4.95);
            spar(at(u,1,7.82,5),at(u,1,4.95,-8),.19,under);
          }
          // Cantilever edge, diagonal bracing and soffit lamps.
          const tip=at(0,1,5,-8), base=at(0,1,1.6);
          spar(base,tip,.4,steel);
          spar(at(0,1,5,-8),at(1,1,5,-8),.31,under);
          for(let k=0;k<4;k++){
            const a=k/4,b=a+.25;
            spar(at(a,1,4.95,-8),at(b,1,4.95,-8),.15,white);
            spar(at(a,1,4.9,-8),at(a+.125,1,3.86,-8),.105,steel);
            spar(at(b,1,4.9,-8),at(a+.125,1,3.86,-8),.105,steel);
            panel(a+.055,3.68,.14,.24,1,white,-8);
          }
          spar(at(0,1,3.8,-8),at(1,1,3.8,-8),.22,steel);
        }
        for(let j=0;j<rows;j++)for(let k=0;k<cols;k++){
          const u=.05+.90*(k+.38+(j%2)*.24+(rand()-.5)*.25)/cols,v=(j+.36)/rows;
          if((Math.abs(u-.5)<.115 && v>gate-.04 && v<gate+.27)||rand()<.09)continue;
          const id=Math.floor(rand()*128), base=seats.length/3, phase=rand();
          const h=1.66+.43*rand(), du=.41/((r+v*depth)*arc);
          for(const [x,y] of [[0,0],[1,0],[1,1],[0,1]]){
            vertex.fromArray(at(u+(2*x-1)*du,v,.095+y*h));
            bounds.expandByPoint(vertex);
            seats.push(vertex.x,vertex.y,vertex.z);
            uv.push((id%16+.02+x*.96)/16,1-(Math.floor(id/16)+.985-y*.97)/16);
            // All four corners must switch atlas rows on the same frame.
            phases.push(phase,y,angle+arc*u);
          }
          ids.push(base,base+1,base+2,base,base+2,base+3);
        }
      }
    }
    tier(2,2.2,22,10.3,0,24,19,32);
    tier(25,15,19,10,.48,20,16,38);
    const fans=new T.BufferGeometry();
    fans.setAttribute('position',new T.Float32BufferAttribute(seats,3));
    fans.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    fans.setAttribute('reaction',new T.Float32BufferAttribute(phases,3));
    // Arrange the two tiers by azimuth. Repeating the index buffer lets
    // a view across north wrap around in the same draw, without copying
    // vertices or uploading a new index buffer when the camera turns.
    const indices=[];
    sections.sort((a,b)=>a.angle-b.angle);
    for(const section of sections){
      section.start=indices.length;
      indices.push(...section.ids);
      section.bounds.expandByScalar(.48);
      section.ids=null;
    }
    const total=indices.length;
    fans.setIndex(indices.concat(indices));
    fans.setDrawRange(0,total);
    const wave={value:new T.Vector3(0,-1,0)};
    const origin={value:new T.Vector2()};
    const audience=new T.MeshBasicMaterial({map:atlas,alphaTest:.42,side:T.DoubleSide});
    audience.onBeforeCompile=shader=>{
      shader.uniforms.wave=wave;
      shader.uniforms.cheerOrigin=origin;
      shader.vertexShader='attribute vec3 reaction; uniform vec3 wave; uniform vec2 cheerOrigin; varying vec2 vSeat;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        float travel=cheerOrigin.y*(1.-cos(reaction.z-cheerOrigin.x));
        float t=wave.x-travel-reaction.x*.27;
        float activeFan=step(0.,t)*step(reaction.x,wave.y*(1.-.28*travel));
        vMapUv.y-=.5*activeFan;
        float rise=smoothstep(0.,.16,t);
        transformed.y+=reaction.y*(activeFan*rise*(.16+.22*abs(sin(t*(6.+reaction.x*3.)+reaction.x*7.)))
                       +wave.z*.032*sin(wave.x*2.7+reaction.x*35.));
        // how far off he sits, and how much of the sky he sees: the back rows are under the deck or the roof above
        float up=position.y<14. ? (position.y-2.2)/10.3 : (position.y-15.)/10.;
        vSeat=vec2(distance(cameraPosition.xz,(modelMatrix*vec4(position,1.)).xz),1.08-.34*smoothstep(.35,1.,up));
      `);
      // a stand far off is one soft mass, not confetti: its colours run together with the distance
      shader.fragmentShader='varying vec2 vSeat;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
        #include <map_fragment>
        float far=.42*smoothstep(35.,125.,vSeat.x);
        vec3 grey=vec3(dot(diffuseColor.rgb,vec3(.3,.59,.11)));
        diffuseColor.rgb=mix(diffuseColor.rgb,.62*mix(diffuseColor.rgb,grey,.25)+vec3(.082,.085,.095),far)*vSeat.y;
      `);
    };
    const spectators=new T.Mesh(fans,audience);
    spectators.name="Meridian supporters";spectators.position.z=centre;
    const clip=new T.Matrix4(), frustum=new T.Frustum();
    spectators.onBeforeRender=(renderer,world,camera)=>{
      clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(spectators.matrixWorld);
      frustum.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth);
      // Skip the longest uninterrupted arc outside the frustum. A few
      // extra sections between visible ones are cheaper than another draw.
      let first=-1,last=0,gap=0,start=0;
      for(let i=0;i<sections.length;i++){
        const section=sections[i];
        if(!frustum.intersectsBox(section.bounds))continue;
        if(first<0)first=section.start;
        else if(section.start-last>gap){gap=section.start-last;start=section.start;}
        last=sections[i+1]?.start ?? total;
      }
      if(first<0)fans.setDrawRange(0,0);
      else if(first+total-last>=gap)fans.setDrawRange(first,last-first);
      else fans.setDrawRange(start,total-gap);
    };
    scene.add(spectators);
    const geo = new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    const width=lighting.size, pixels=new Float32Array(width*8);
    for(const {x,light,dark} of lighting.values()){
      new T.Color(light).toArray(pixels,x*4);
      new T.Color(dark).toArray(pixels,(width+x)*4);
      pixels[4*x+3]=pixels[4*(width+x)+3]=1;
    }
    const baked=new T.DataTexture(pixels,width,2,T.RGBAFormat,T.FloatType);
    baked.needsUpdate=true;
    const uvLight=new Uint16Array(texels.length*2);
    for(let i=0;i<texels.length;i++){
      uvLight[2*i]=Math.round(65535*(texels[i]+.5)/width);
      uvLight[2*i+1]=16384;
    }
    geo.setAttribute('uv',new T.BufferAttribute(uvLight,2,true));
    const shell = new T.Mesh(geo,new T.MeshBasicMaterial({map:baked,side:T.DoubleSide}));
    shell.position.z=centre; scene.add(shell);
    const sign = canvasTex(2048,128,(g,w,h)=>{
      g.fillStyle='#102638'; g.fillRect(0,0,w,h);
      g.fillStyle='#fff2d0'; g.font='bold 83px Arial'; g.textAlign='center';
      g.fillText('M E R I D I A N    P A R K',w/2,94);
      g.fillStyle='#d7ac64';
      for (const x of [70,w-442]) g.fillRect(x,62,372,5);
    });
    const fascia = new T.Mesh(new T.PlaneGeometry(38,2.36),new T.MeshBasicMaterial({map:sign}));
    fascia.position.set(0,25.27,centre-D+3.13); scene.add(fascia);
    const light = n => {
      audience.color.setScalar(n ? .46 : .92);
      baked.offset.y=n ? .5 : 0;
      panes.material.map = glassMaps[+n];
      fascia.material.color.setScalar(n ? 1.5 : 1);
    };
    light.react=(seconds,strength,idle,angle=0,spread=0)=>{
      wave.value.set(seconds,strength,idle);
      origin.value.set(angle,spread);
    };
    return light;
  }
  return {build};
})();
