/* The match clock is deterministic. Only advance between balls, including
   after simulating overs. Replays, paused deliveries and menus keep their light. */
const B3LIGHT=(()=>{
  const latitudes={adelaide:-35,melbourne:-38,sydney:-34,hagley:-44,basin:-41,
    alpine:-45,park:-39,cape:-34,galle:6,himalaya:32,motera:23,dubai:25,island:17,lords:52};
  const countries={England:52,Australia:-30,India:22,Pakistan:31,'New Zealand':-40,
    'South Africa':-30,'West Indies':15,'Sri Lanka':7,Bangladesh:24,Afghanistan:34,
    Ireland:53,Zimbabwe:-18,'United Arab Emirates':25,Netherlands:52,Scotland:56,
    Nepal:28,'United States of America':32};
  const rad=Math.PI/180;
  function smooth(a,b,x){
    const f=Math.min(1,Math.max(0,(x-a)/(b-a)));
    return f*f*(3-2*f);
  }
  // Solar hour angle relative to local noon, with a representative playing
  // season and a north-south wicket. There is no fixture date/time zone.
  function clock(q,venue,mode='auto'){
    const {test,time}=B3BALL.progress(q), s=q.state || {};
    const lat=(latitudes[venue.layout] ?? countries[venue.country] ?? 25)*rad;
    const dec=Math.sign(lat)*Math.min(Math.abs(lat)*.48,17*rad);
    const sunset=Math.acos(-Math.tan(lat)*Math.tan(dec));
    const span=(test?7.25:s.format==='odi'?7.6:3.35)*15*rad;
    const evening=mode==='auto' && !q.nets && (test ? s.day_night : s.day_night!==false);
    const hour=mode==='night' ? sunset+.5 :
      evening ? sunset+(time-(test ? .68 : s.format==='odi' ? .49 : .61))*span : (time-.38)*span+.22;
    const x=-Math.cos(dec)*Math.sin(hour);
    const y=Math.sin(lat)*Math.sin(dec)+Math.cos(lat)*Math.cos(dec)*Math.cos(hour);
    const z=Math.sin(lat)*Math.cos(dec)*Math.cos(hour)-Math.cos(lat)*Math.sin(dec);
    const altitude=Math.asin(y)/rad;
    const dusk=1-smooth(-9,14,altitude), flood=1-smooth(-1,14,altitude);
    const warm=smooth(-10,1,altitude)*(1-smooth(1,24,altitude));
    return {x,y,z,altitude,dusk,flood,warm,night:altitude<4};
  }

  // A separate top-down projection of the actual stands, roofs, trees and
  // light towers. Shear towards the ground along sunlight. A single channel
  // covers the oval, leaving the detailed 44 m player shadow map intact.
  function shadeMap(T,renderer,centre){
    const target=new T.WebGLRenderTarget(1024,1024,{format:T.RedFormat,depthBuffer:false});
    const scene=new T.Scene(), camera=new T.OrthographicCamera(-108,108,108,-108,.1,500);
    scene.background=new T.Color(0xffffff);
    camera.position.set(0,220,centre); camera.up.set(0,0,-1);camera.lookAt(0,0,centre);
    const black=new T.MeshBasicMaterial({color:0,side:T.DoubleSide,fog:false});
    const leaves=black.clone();leaves.alphaTest=.42;
    const shade={value:0}, slope={value:new T.Vector2()}, mask={value:target.texture};
    function fit(objects){
      scene.clear();
      leaves.map=null;
      for(const o of objects){
        if(!o.isMesh || !o.visible || o.name==='Supporters' || o.name==='Distant terrain')continue;
        const cut=o.material.alphaTest>0 && o.material.map;
        if(cut)leaves.map=cut;
        const proxy=new T.Mesh(o.geometry,cut?leaves:black);
        proxy.matrixAutoUpdate=false;proxy.frustumCulled=false;
        o.updateMatrixWorld();proxy.matrix.copy(o.matrixWorld);
        scene.add(proxy);
      }
      leaves.needsUpdate=true;
    }
    let directShade=0;
    function overcast(cloud){
      shade.value=directShade*(1-.84*cloud);
    }
    function draw(c){
      directShade=shade.value=.54*smooth(3,17,c.altitude);
      if(!shade.value)return;
      slope.value.set(c.x/c.y,c.z/c.y);
      // In camera coordinates +Y points north, +Z is world height - 220.
      const m=camera.projectionMatrix;
      camera.updateProjectionMatrix();
      m.elements[8]=-slope.value.x/108;m.elements[9]=slope.value.y/108;
      m.elements[12]=220*m.elements[8];m.elements[13]=220*m.elements[9];
      const last=renderer.getRenderTarget();
      try{renderer.setRenderTarget(target);renderer.render(scene,camera);}
      finally{renderer.setRenderTarget(last);}
    }
    function patch(sh){
      // Derived kit and face materials may invoke the base hook themselves.
      if(sh.uniforms.standMask)return;
      Object.assign(sh.uniforms,{standMask:mask,shadeStrength:shade,solarSlope:slope});
      sh.vertexShader='varying vec2 standUv; uniform vec2 solarSlope;\n'+sh.vertexShader.replace(
        '#include <project_vertex>',`#include <project_vertex>
        vec3 site=(modelMatrix*vec4(transformed,1.)).xyz;
        standUv=.5+(site.xz-vec2(0.,${centre})-solarSlope*site.y)*vec2(1.,-1.)/216.;`);
      sh.fragmentShader='varying vec2 standUv; uniform sampler2D standMask; uniform float shadeStrength;\n'+sh.fragmentShader.replace(
        '#include <opaque_fragment>',`
        vec2 penumbra=vec2(.00125,.00056);
        float sunlit=.25*(texture2D(standMask,standUv+penumbra).r+texture2D(standMask,standUv-penumbra).r+
          texture2D(standMask,standUv+vec2(-penumbra.y,penumbra.x)).r+texture2D(standMask,standUv+vec2(penumbra.y,-penumbra.x)).r);
        outgoingLight*=mix(vec3(1.),vec3(0.,.13,.32),shadeStrength*(1.-sunlit));
        #include <opaque_fragment>`);
    }
    return {fit,draw,patch,overcast,dispose(){black.dispose();leaves.dispose();target.dispose();}};
  }

  function sky(T,mesh,nightMap,air){
    const sun={value:new T.Vector3()}, grade={value:new T.Vector3()};
    mesh.material.onBeforeCompile=sh=>{
      Object.assign(sh.uniforms,{solarDir:sun,skyGrade:grade,nightMap:{value:nightMap}});
      sh.vertexShader='varying vec3 ray; varying vec2 nightUv;\n'+sh.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\n ray=position; nightUv=uv;');
      sh.fragmentShader='varying vec3 ray; varying vec2 nightUv; uniform vec3 solarDir,skyGrade; uniform sampler2D nightMap;\n'+sh.fragmentShader.replace(
        '#include <map_fragment>',`#include <map_fragment>
        vec3 d=normalize(ray);
        float height=max(d.y,0.), warm=skyGrade.y;
        float aim=max(dot(d,solarDir),0.);
        vec3 cloud=diffuseColor.rgb;
        vec3 twilight=mix(vec3(1.,.29,.095),vec3(.057,.085,.235),smoothstep(.03,.51,height));
        twilight+=vec3(1.,.27,.052)*pow(aim,9.)*2.2;
        twilight*=(.36+1.26*cloud.g)*(1.-.37*skyGrade.x);
        vec3 day=mix(cloud,twilight,warm);
        day+=vec3(1.,.81,.46)*(pow(aim,120.)*.52+smoothstep(.99996,.999992,aim)*8.);
        diffuseColor.rgb=mix(day,texture2D(nightMap,nightUv).rgb,skyGrade.z);`);
      air.cloudShader(sh);
    };
    return c=>{
      sun.value.set(c.x,c.y,c.z);
      grade.value.set(c.dusk,c.warm,1-smooth(-10,3,c.altitude));
    };
  }

  // Use every light bank for the broad field illumination. Four principal
  // directions approximate the banks on moving people at constant GPU cost.
  function banks(T,scene,L,b,R,centre){
    const sx=(b.rx+14)/R,sz=(b.rz+14)/R;
    const local=L.pavilion.lamps || [];
    const ring=local.length>6;
    const points=local.length ? local : [45,135,225,315].map(a=>
      [(R+56)*Math.sin(a*rad),60,-(R+56)*Math.cos(a*rad)]);
    const lamps=points.map(([x,y,z])=>new T.Vector3(b.cx+x*sx,y,centre+z*sz));
    const dirs=[0,1,2,3].map(i=>lamps[Math.floor((i+.5)*lamps.length/4)]);
    L.ring=ring;L.banks=lamps;
    L.towerXZ=dirs.map(p=>[p.x,p.z,p.y]);
    dirs.forEach((p,i)=>{
      const dir=new T.Vector3(p.x,p.y,p.z-centre);
      if(ring)dir.y*=1.65;
      dir.setLength(90).z+=centre;
      (i===3?L.flood:L.fills[i].position).copy(dir);
    });
    if(!ring)while(L.glows.length<lamps.length){
      const sprite=L.glows[0].clone();
      scene.add(sprite);L.glows.push(sprite);
    }
    L.glows.forEach((sprite,i)=>{
      sprite.visible=false;
      if(!ring && lamps[i]){
        sprite.position.copy(lamps[i]).lerp(new T.Vector3(0,9,centre),.026);
        sprite.scale.setScalar(lamps[i].y*.82);
      }
    });
    const geom=L.ground.geometry, p=geom.attributes.position;
    // Inverse-square attenuation, incidence and a broad inward beam. Blend
    // with a uniform wash to model the banks aimed across the oval.
    function flux(x,z){
      let total=0;
      for(const l of lamps){
        const dx=l.x-x,dz=l.z-centre-z,y=l.y;
        const r=Math.hypot(dx,y,dz), base=Math.hypot(l.x,y,l.z-centre);
        const cosine=(dx*l.x+y*y+dz*(l.z-centre))/(r*base);
        total+=(base/r)**3*Math.max(0,cosine)**9;
      }
      return total/lamps.length;
    }
    const day=[],night=[];
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),z=-p.getY(i),r=Math.hypot(x,z);
      const edge=smooth(13,36,r),rim=smooth(.72,1.04,Math.hypot((x-b.cx)/b.rx,z/b.rz));
      const level=1+edge*Math.max(-.24,Math.min(.12,(flux(x,z)-1)*(ring ? .16 : .39)))-.13*rim;
      day.push(1+.2*edge,1,1+.08*edge);
      night.push(level*.97,level,level+.07*rim);
    }
    L.turf=[day,night];
  }
  function spill(L,f){
    const attr=L.ground.geometry.attributes.color,[day,night]=L.turf;
    for(let i=0;i<day.length;i++)attr.array[i]=day[i]+(night[i]-day[i])*f;
    attr.needsUpdate=true;
    L.glows[0].material.opacity=.78*f;
    L.glows.forEach((g,i)=>g.visible=!L.ring && i<L.banks.length && f>.01);
  }
  return {clock,shadeMap,sky,banks,spill,smooth};
})();
