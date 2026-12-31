/* A single wind drives sky layers, flags and precipitation. Time only advances
   while the 3D view renders. The engine supplies the age of a shower. */
const B3WEATHER=(()=>{
  function create(T){
    const r=B3BALL.rng('cloud field');
    const noise=new T.DataTexture(Uint8Array.from({length:256*256},()=>r()*256),256,256,T.RedFormat);
    noise.wrapS=noise.wrapT=T.RepeatWrapping;
    noise.magFilter=noise.minFilter=T.LinearFilter;noise.needsUpdate=true;
    const wind=new T.Vector2(), sky=new T.Vector4(), wet=new T.Vector4();
    const uniforms={weatherNoise:{value:noise},windFlow:{value:wind},skyState:{value:sky},water:{value:wet}};
    let time=0,last=0,velocity=0,angle=0;
    const header=`
      uniform sampler2D weatherNoise;
      uniform vec2 windFlow;
      uniform vec4 skyState,water;
      float airNoise(vec2 p){return texture2D(weatherNoise,p/256.).r;}
    `;
    function cloudShader(sh){
      Object.assign(sh.uniforms,uniforms);
      sh.fragmentShader=header+sh.fragmentShader.replace('#include <map_fragment>',`
        vec2 uvSky=vMapUv;
        uvSky.x+=windFlow.x*.00042;
        diffuseColor*=texture2D(map,uvSky);`).replace('#include <color_fragment>',`
        #include <color_fragment>
        // Two independently advected layers, with a low dark base and
        // sunlit tops. Compress the horizon to avoid a singular projection.
        vec2 p=d.xz/(.11+max(.0,d.y))*1.55-windFlow*.012;
        float cloudField=.46*airNoise(p)+.26*airNoise(2.13*p)+.15*airNoise(4.6*p)
                        +.082*airNoise(9.7*p)+.048*airNoise(23.*p);
        float high=airNoise(p*1.32+windFlow*.006+23.);
        float alpha=smoothstep(.48,.66,cloudField+skyState.x+.05*high);
        vec3 top=mix(vec3(.98,1.,1.14),vec3(1.32,.67,.34),warm);
        vec3 vapour=mix(top,vec3(.38,.45,.54),smoothstep(.51,.82,cloudField));
        vapour=mix(vapour,vec3(.019,.029,.057),skyGrade.z);
        diffuseColor.rgb=mix(diffuseColor.rgb,vapour,alpha*.84*smoothstep(.01,.14,height));
        vec3 ceiling=mix(vec3(.39,.44,.49),vec3(.032,.044,.069),skyGrade.z);
        diffuseColor.rgb=mix(diffuseColor.rgb,ceiling*(1.35-cloudField+.25*high),skyState.y*.95);
      `);
    }
    function turfShader(sh){
      Object.assign(sh.uniforms,uniforms);
      sh.fragmentShader=header+sh.fragmentShader.replace('#include <opaque_fragment>',`
        if(water.x>0.){
          vec2 metres=standUv*216.;
          float low=airNoise(.29*metres)*.52+airNoise(1.16*metres)*.29+airNoise(5.7*metres)*.19;
          float film=water.x*smoothstep(.26,.84,low);
          float grazing=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
          float glint=.4+.6*airNoise(metres*54.);
          vec3 sheen=mix(vec3(.48,.59,.7),vec3(.22,.31,.46),water.y);
          outgoingLight*=1.-water.x*.22-film*.28;
          outgoingLight+=sheen*grazing*film*(.065+glint*.074)*(.82+.58*skyState.y);
        }
        #include <opaque_fragment>`);
    }
    let fogDay, fogNear, fogFar, sunlight, baseStars;
    function reset(s){
      const rand=B3BALL.rng(s.venue.key+'|'+(s.q?.match_key||''));
      velocity=1.4+rand()*3.6;
      angle=(rand()-.5)*1.8+(rand()<.5?0:Math.PI);
      sky.x=rand()*.13-.12;
      const humidity=['dubai','motera','island','galle'].includes(s.venue.layout)?.21:.07;
      fogNear=s.scene.fog.near; fogFar=s.scene.fog.far*(1-humidity*rand());
      fogDay=s.scene.fog.color.clone();
      sunlight=s.sun.intensity;
      baseStars=s.lit.stars.material.color.r;
      wet.x=s.d?.ground.wet || 0;wet.y=s.lit.clock.dusk;
    }
    function step(s,now,rain){
      const dt=Math.max(0,Math.min(.1,(now-last)/1000));last=now;
      if(!s.reduced)time+=dt;
      const gust=velocity*(1+.18*Math.sin(time*.79)+.09*Math.cos(time*1.37));
      wind.set(Math.cos(angle),Math.sin(angle)).multiplyScalar(velocity*time);
      const damp=Math.max(s.d?.ground.wet || 0,rain,s.demoWet||0);
      wet.x=damp;
      sky.y=Math.max(rain,.32*damp);
      const fog=s.scene.fog;
      fog.near=fogNear*(1-.62*sky.y);
      fog.far=fogFar*(1-.56*sky.y);
      fog.color.copy(fogDay).lerp(s.night?nightGrey:rainGrey,.83*sky.y);
      s.sun.intensity=sunlight*(1-(s.night?.09:.59)*sky.y);
      s.lit.stars.material.color.setScalar(baseStars*(1-sky.y));
      s.world.animate(time,angle,gust,sky.y);
      return {x:Math.cos(angle)*gust,z:Math.sin(angle)*gust};
    }
    const rainGrey=new T.Color('#a7b4bd'),nightGrey=new T.Color('#495575');
    return {cloudShader,turfShader,reset,step,dispose:()=>noise.dispose()};
  }

  // Wind carries every streak sideways while it falls. Vertical wrap is
  // per drop. A second set of short-lived flecks scatters off the turf.
  function shower(T,scene){
    const g=new T.BufferGeometry(),p=[],r=B3BALL.rng('squall');
    for(let i=0;i<4600;i++){
      const x=r(),y=r(),z=r();
      p.push(x,y,z,x,y,z);
    }
    g.setAttribute('position',new T.Float32BufferAttribute(p,3));
    const u={elapsed:{value:0},drift:{value:new T.Vector2()},amount:{value:0}};
    const mat=new T.ShaderMaterial({uniforms:u,transparent:true,depthWrite:false,
      vertexShader:`
        uniform float elapsed,amount; uniform vec2 drift;
        varying float alpha;
        void main(){
          float speed=7.+position.x*3.;
          float tail=float(gl_VertexID%2);
          vec2 plane=mod(position.xz*42.+drift*elapsed,42.)-21.;
          float y=mod(position.y*24.-elapsed*speed,24.);
          vec3 p=vec3(plane.x,y,plane.y)+vec3(cameraPosition.x,0.,cameraPosition.z);
          float dist=distance(p,cameraPosition);
          alpha=amount*smoothstep(.9,3.,dist)*(1.-smoothstep(13.,21.,dist));
          if(gl_VertexID<7400){
            p+=tail*vec3(-drift.x,speed,-drift.y)*(.018+.021*position.z);
            alpha*=.49-.39*tail;
          }else{
            float t=fract(elapsed*3.+position.y);
            p.y=.012+.05*4.*t*(1.-t)+tail*.022;
            p.x+=(position.x-.5)*.2*t;
            alpha*=.48*(1.-t);
          }
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader:`
        varying float alpha;
        void main(){
          gl_FragColor=vec4(.7,.82,.94,alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    });
    const drops=new T.LineSegments(g,mat);
    drops.frustumCulled=false;scene.add(drops);
    drops.step=(t,k,wind)=>{
      u.elapsed.value=t;u.amount.value=k;u.drift.value.set(wind.x,wind.z);
    };
    return drops;
  }
  return {create,shower};
})();
