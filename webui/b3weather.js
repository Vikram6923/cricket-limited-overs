/* A single wind drives sky layers, flags and precipitation. Time only advances
   while the 3D view renders. The engine supplies the current cloud build-up
   and age of the last shower, without exposing the match's rain profile. */
const B3WEATHER=(()=>{
  function approach(build=0){
    const k=Math.max(0,Math.min(1,Number(build)||0));
    // A darkening sky for three overs. Scattered drops in the last six
    // legal deliveries are cosmetic and leave the ball physics alone.
    return {cloud:.88*k*k*(3-2*k),drizzle:.26*Math.max(0,(k-.667)/.333)};
  }
  function create(T){
    const r=B3BALL.rng('cloud field');
    const noise=new T.DataTexture(Uint8Array.from({length:256*256},()=>r()*256),256,256,T.RedFormat);
    noise.wrapS=noise.wrapT=T.RepeatWrapping;
    noise.magFilter=noise.minFilter=T.LinearFilter;noise.needsUpdate=true;
    const wind=new T.Vector2(), sky=new T.Vector4(), wet=new T.Vector4();
    const edge=new T.Color();
    const uniforms={weatherNoise:{value:noise},windFlow:{value:wind},skyState:{value:sky},water:{value:wet},horizonTint:{value:edge}};
    let time=0,last=0,velocity=0,angle=0;
    const header=`
      uniform sampler2D weatherNoise;
      uniform vec2 windFlow;
      uniform vec4 skyState,water;
      float airNoise(vec2 p){return texture2D(weatherNoise,p/256.).r;}
    `;
    function cloudShader(sh){
      Object.assign(sh.uniforms,uniforms);
      sh.fragmentShader='uniform vec3 horizonTint;\n'+header+sh.fragmentShader.replace('#include <map_fragment>',`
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
        float alpha=smoothstep(.48,.66,cloudField+skyState.x+.05*high+.21*skyState.y);
        vec3 top=mix(vec3(.98,1.,1.14),vec3(1.32,.67,.34),warm);
        vec3 vapour=mix(top,vec3(.38,.45,.54),smoothstep(.51,.82,cloudField));
        vapour=mix(vapour,vec3(.019,.029,.057),skyGrade.z);
        diffuseColor.rgb=mix(diffuseColor.rgb,vapour,alpha*.84*smoothstep(.01,.14,height));
        vec3 ceiling=mix(vec3(.19,.235,.29),vec3(.024,.035,.06),skyGrade.z);
        float bank=clamp(1.52-1.45*cloudField+.26*high,.44,1.4);
        diffuseColor.rgb=mix(diffuseColor.rgb,ceiling*bank,skyState.y*.98);
        diffuseColor.rgb=mix(horizonTint,diffuseColor.rgb,smoothstep(-.004,.12,d.y));
      `);
    }
    function turfShader(sh){
      Object.assign(sh.uniforms,uniforms);
      sh.fragmentShader=header+sh.fragmentShader.replace('#include <opaque_fragment>',`
        if(water.x>0.){
          vec2 metres=standUv*216.;
          float low=airNoise(.29*metres)*.52+airNoise(1.16*metres)*.29+airNoise(5.7*metres)*.19;
          float film=water.x*smoothstep(.26,.84,low);
          // heavy rain lies in the dips; the drops keep its face moving
          float dip=airNoise(.21*metres+40.)*.6+airNoise(.63*metres)*.4;
          float pool=smoothstep(.6,.78,dip)*(.55+.45*airNoise(metres*7.))*smoothstep(.45,.95,water.x);
          vec3 spot=vec3(metres.x-108.,0.,${BP.CENTRE_Z.toFixed(2)}-metres.y+108.), eye=normalize(cameraPosition-spot);
          float stir=airNoise(metres*23.+windFlow*3.)-airNoise(metres*21.-windFlow*4.+9.);
          float grazing=pow(1.-clamp(eye.y,0.,1.),3.);
          float glint=.4+.6*airNoise(metres*54.);
          vec3 sheen=mix(vec3(.48,.59,.7),vec3(.1,.14,.22),water.y);
          outgoingLight*=1.-water.x*.22-film*.28;
          outgoingLight+=sheen*grazing*film*(.065+glint*.074)*(.82+.58*skyState.y);
          outgoingLight=mix(outgoingLight*(1.-.3*pool),sheen*(.5+.35*stir)*(1.-.45*skyState.y),pool*(.14+.6*grazing));
          // after dark each floodlight is drawn out towards us on the wet grass
          if(water.y>.3)for(int i=0;i<4;i++){
            float a=.7854+1.5708*float(i);
            vec3 lamp=vec3(sin(a)*128.,60.,${BP.CENTRE_Z.toFixed(2)}-cos(a)*128.)-spot;
            vec2 flat2=normalize(lamp.xz), ray=normalize(-eye.xz);
            float across=flat2.x*ray.y-flat2.y*ray.x+.09*stir, up=normalize(lamp).y-eye.y;
            outgoingLight+=vec3(.95,.98,1.)*water.y*step(0.,dot(flat2,ray))*exp(-across*across*260.-up*up*7.)*(.05*film+.3*pool)*(.4+1.2*glint);
          }
        }
        #include <opaque_fragment>`);
    }
    let fogDay, fogNear, fogFar, sunlight, baseStars,shadowRadius,front=approach();
    function reset(s){
      front=approach(s.q?.state?.cloud_build);
      const rand=B3BALL.rng(s.venue.key+'|'+(s.q?.match_key||''));
      velocity=1.4+rand()*3.6;
      angle=(rand()-.5)*1.8+(rand()<.5?0:Math.PI);
      sky.x=rand()*.13-.12;
      const humidity=['dubai','motera','island','galle'].includes(s.venue.layout)?.21:.07;
      fogNear=s.scene.fog.near; fogFar=s.scene.fog.far*(1-humidity*rand());
      fogDay=s.scene.fog.color.clone();
      sunlight=s.sun.intensity;
      shadowRadius=s.sun.shadow.radius;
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
      // Keep some overcast at resumption. The clouds break up faster
      // than the wet ground dries. Drizzle never writes to wet.x.
      const arriving=s.rain && now-s.rain.t0<700;
      const closing=s.interval?.kind==='light'||s.interval?.kind==='washout';
      const dim=closing?1:(s.q?.state?.fading_light || 0);
      sky.y=Math.max(front.cloud,rain,.32*damp+.33*damp**4,arriving?.88:0,dim);
      const mist=Math.max(rain,front.cloud*.54,.32*damp,arriving?.48:0,.86*dim);
      const fog=s.scene.fog;
      // From the air the ground itself is hundreds of metres off: the haze
      // that sets a stand back from the pitch would hide all of it.
      const aloft=s.viewGround ? 2.1 : 1;
      // and falling rain is a veil of its own
      fog.near=aloft*fogNear*(1-.62*mist)*(1-.3*rain);
      fog.far=aloft*fogFar*(1-.56*mist)*(1-.1*rain);
      fog.color.copy(fogDay).lerp(s.night?nightGrey:rainGrey,.94*sky.y);   // (no lighter than the cloud over it)
      edge.copy(fog.color);
      s.sun.intensity=sunlight*(1-(s.night?.09:.74)*sky.y);
      s.sun.shadow.radius=shadowRadius+(s.night?0:3.5*sky.y);
      s.lit.shade.overcast(sky.y);
      s.lit.stars.material.color.setScalar(baseStars*(1-sky.y));
      s.world.animate(time,angle,gust,sky.y);
      return {x:Math.cos(angle)*gust,z:Math.sin(angle)*gust,time,drizzle:s.reduced?0:front.drizzle};
    }
    const rainGrey=new T.Color('#78858f'),nightGrey=new T.Color('#384259');
    return {cloudShader,turfShader,reset,step,dispose:()=>noise.dispose()};
  }

  return {create,approach};
})();
