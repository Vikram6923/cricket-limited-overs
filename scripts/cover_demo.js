// All panels use the same deterministic delivery, stroke and aim.
const V=(...args)=>new T.Vector3(...args);
function delivery(i, skinned=false, hand='right', intent='ground', angle,spin=false,feet=null) {
  const q={match_key:'audit'+i,id:i+1,over:8,ball:1+i%6,phase:'middle',
    bowler:{name:'B',kind:'right arm fast',arm:'right',control:1,p_wide:.03,p_nb:.004,spell:0},
    striker:{hand,sr:130,settled:.5},state:{format:'t20',innings:1,venue:'V'}};
  if(spin)q.bowler.kind='right arm off spin';
  const d=B3BALL.makeDelivery(q), base=V(-.42*d.hand,0,-1.05);
  const f=skinned? BAT3D.person('#1371c6',{helmet:'#102954',pads:true,gloves:'#f5f6fa',legs:'#103873',seed:'drive'}):B3BODY.rig();
  f.g.position.copy(base);f.g.rotation.y=d.hand*Math.PI/2;
  const state={d,q,st:'flight',bat0:base,figs:{bat:f,bowl:B3BODY.rig()},bat:skinned?BAT3D.makeBat('std'):new T.Group(),
    ballM:{visible:true,position:V()},wrap:{querySelector:()=>({})},t0:0};
  BAT3D.bind(T,state);
  if(feet){
    state.fw={kind:feet,t0:0,adv:0};
    B3BALL.contactAt(d,state.fw);
  }
  state.flow={asIf(st,fn){const saved=state.st;state.st=st;try{return fn()}finally{state.st=saved}}};
  const t=state.simT=d.tc-B3BALL.LEAD;
  state.ballM.position.set(...BP.at(d.path,t).p);
  BAT3D.batPose();
  BAT3D.played({intent,angle:angle??d.ideal,at:t*1000});
  state.rp=true;
  return state;
}
function ballAt(s,t) {
  if(s.shot?.intent==='leave')return V(...BP.at(s.d.path,Math.max(0,s.tcEff+t)).p);
  if(t<=0)return V(...BP.at(s.d.path,Math.max(0,s.tcEff+t)).p);
  // Short illustrative exit along the chosen aim, shared by both panels.
  const p=V(...s.contact.p).addScaledVector(V(...BP.dir(s.shot.angle,s.d.hand)),22*t);
  p.y=Math.max(BP.RADIUS,s.contact.p[1]-2*t-4.9*t*t);
  return p;
}
function original(s,t) {
  BAT3D.bind(T,s);
  s.simT=s.tcEff+t;s.st=t>=0?'post':'flight';s.postT=t;
  s.ballM.position.copy(ballAt(s,t));
  BAT3D.batPose();
}

// Adapted from Acabashi's Aythorpe Roding CC v Terling CC video 2, CC BY-SA 4.0.
// https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_2_batsman_hits_cover_drives.webm
// Manually digitized in a 260x280 view of source crop (240,210,390,420).
// frame,ground, hip xy,helmet xy, front ankle x/lift, back ankle x/lift,
// grip xy, projected toe minus grip xy, estimated grip depth & blade depth (m).
// Toe offsets when obscured/blurred are estimates. Frame 67 is the impact anchor.
const track=[
 [48,278,111,169,153,95,127,0,110,0,139,177,-13,84,.29,.11],
 [52,282,110,173,154,101,126,0,108,0,137,181,-7,50,.30,.57],
 [54,285,109,175,156,105,126,0,106,0,137,182,-5,-18,.31,.76],
 [56,286,109,176,158,111,125,2,103,0,136,182,-4,-40,.32,.63],
 [58,286,109,175,165,117,137,6,102,0,136,181,-2,-61,.33,.52],
 [60,285,111,173,172,121,146,10,101,0,140,179,3,-79,.34,.34],
 [62,282,118,172,182,126,165,7,100,0,149,177,0,-85,.35,.22],
 [63,281,121,172,186,126,173,4,99,0,154,178,-6,-80,.36,.29],
 [64,279,127,177,189,125,176,0,98,0,170,191,-32,-64,.37,.45],
 [65,278,132,178,190,123,176,0,99,4,185,194,-46,-24,.4,.62],
 [66,277,137,181,194,121,176,0,105,9,199,186,-48,43,.43,.50],
 [67,276,145,184,196,121,176,0,111,14,208,181,19,69,.46,.22],
 [68,275,148,181,196,121,176,0,119,17,212,162,31,54,.53,-.31],
 [69,274,151,180,200,123,176,0,126,18,214,132,66,33,.48,-.17],
 [70,273,155,179,204,123,176,0,135,19,207,115,78,12,.37,.08],
 [71,272,160,179,205,122,176,0,136,18,204,103,84,-1,.27,.14],
 [72,271,164,178,206,116,176,0,135,15,201,92,84,-16,.14,.02],
 [74,270,169,172,206,103,176,0,148,12,202,81,85,-12,.03,-.2],
 [76,269,171,168,206,96,176,0,160,11,203,75,85,-7,.02,-.19],
 [79,268,174,165,207,91,176,0,166,10,202,72,85,-2,.02,-.16]
];
const clamp01=x=>Math.min(1,Math.max(0,x));
function sample(frame,track){
  const i=track.findIndex(a=>a[0]>=frame);
  if(i<=0)return track[i===0?0:track.length-1];
  const a=track[Math.max(0,i-2)],b=track[i-1],c=track[i],d=track[Math.min(track.length-1,i+1)];
  const dt=c[0]-b[0],u=(frame-b[0])/dt;
  return b.map((x,j)=>{
    const slope=(a,b,c)=>(b[j]-a[j])*(c[j]-b[j])<=0?0:(c[j]-a[j])/(c[0]-a[0]);
    return x+(c[j]-x)*u*u*(3-2*u)+dt*u*(1-u)*((1-u)*slope(a,b,c)-u*slope(b,c,d));
  });
}
function prepare(skinned=false){
  const s=delivery(50,skinned);
  if(s.shot.stroke!=='cover'||s.shot.contact!=='middle')throw Error('Delivery fixture changed');
  original(s,0);
  s.anchor=s.bat.position.clone();
  s.down=V(0,-1,0).applyQuaternion(s.bat.quaternion);
  s.roomAt=undefined;s.roomW=s.roomHold=0;
  return s;
}
function captured(s,t,auto=false){
  const data=typeof auto==='string'?poseModels[auto]:auto?autoMotion.frames:track;
  const [n,floor,hx,hy,nx,ny,fx,fl,bx,bl,gx,gy,tx,ty,depth,dz,rotation]=sample(67+t*25,data);
  const f=s.figs.bat;
  f.g.position.copy(s.bat0);
  const step=clamp01((fx-126)/50),turn=rotation??clamp01((n-64)/7);
  const dir=V(dz,-ty/114,-tx/114).normalize();
  const p=V(-.42+depth,(floor-gy)/114,-.85-(gx-100)/114);
  // Allow for glove and helmet volume when the wrist track crosses the face.
  if(auto){
    const clearance=poseModels ? .145 : .09;
    p.x+=clearance*clamp01((n-67)/2)*Math.exp(-((n-70)**2)/(poseModels ? 6 : 3.5));
    p.y+=.075*clamp01((n-72)/5);
  }
  const w=Math.exp(-((n-67)**2)/1.45);
  dir.lerp(s.down,w).normalize();
  const hit=sample(67,data);
  p.addScaledVector(s.anchor.clone().sub(V(-.42+hit[14],(hit[1]-hit[11])/114,-.85-(hit[10]-100)/114)),w);
  const finish=clamp01((n-68)/7);
  const hip=V((hx-100)/114,.83+(floor-hy-108)/160+.092*finish,.015+step*.09);
  const yaw=.18+.86*turn+.26*finish,twist=.05+.52*turn+.5*finish;
  const angle=Math.atan2(nx-hx,hy-ny)*.74;
  const P={hip,yaw,twist,lean:.31+angle*Math.sin(yaw+twist)-.23*turn,roll:-angle*Math.cos(yaw+twist),
    footL:V(.16+.46*step,.07+fl/114,.04+.15*step),
    footR:V(Math.max(0,(bx-100)/114)*turn,.07+bl/114,.025-.14*turn),
    fyawL:.42+.62*step,fyawR:.1+turn*1.12,fpitchR:bl*.052,
    handL:p.clone().addScaledVector(dir,-.03),handR:p.clone().addScaledVector(dir,.09),
    poleLs:V(1,-.65,.1),poleRs:V(-.6,-.75,-.4),
    look:ballAt(s,t)};
  // The lead ankle should stay reachable even when a model lifts the pelvis.
  if(poseModels){
    const L=B3BODY.L;
    const joint=V(L.hipW,0,0).applyAxisAngle(V(0,1,0),yaw).add(hip);
    const horizontal=(joint.x-P.footL.x)**2+(joint.z-P.footL.z)**2;
    hip.y=Math.min(hip.y,P.footL.y+L.hipJ+Math.sqrt(Math.max(0,(L.thigh+L.shin-.002)**2-horizontal)));
  }
  B3BODY.solve(f,P);
  // Project the rigid grip into the intersection of both arm reach spheres.
  // The solved impact is already reachable and must stay fixed.
  for(let j=0;j<4;j++){
    for(const k of ['L','R']){
      const delta=f['sh'+k].getWorldPosition(V()).sub(P['hand'+k]);
      const limit=B3BODY.L.upper+B3BODY.L.fore-.006;
      if(delta.length()<=limit)continue;
      delta.multiplyScalar(1-limit/delta.length());
      p.add(delta);P.handL.add(delta);P.handR.add(delta);
    }
  }
  B3BODY.solve(f,P);
  BAT3D.placeBat(s.bat,p,dir);
}
const modelOrder=['mp','rtmw','vit'];
function checkDemo(gear){
  for(const auto of poseModels?modelOrder:[false,true])checkTrack(gear,auto);
}
function checkTrack(gear,auto){
  console.log(poseModels?auto:auto?'Markerless':'Manual');
  B3BODY.init(T);
  BAT3D.bind(T,{});
  const blade=BAT3D.gearParts(gear).bat_blade;
  const example=prepare();
  captured(example,0,auto);
  checkImpact(example,blade);
  checkSampleRates(auto);
}
function checkImpact(example,blade){
  const center=example.bat.worldToLocal(V(...example.contact.p));
  let distance=Infinity;
  const tri=new T.Triangle(),vertices=blade.attributes.position;
  for(let i=0;i<blade.index.count;i+=3){
    [tri.a,tri.b,tri.c].forEach((v,j)=>v.fromBufferAttribute(vertices,blade.index.getX(i+j)));
    distance=Math.min(distance,tri.closestPointToPoint(center,V()).distanceTo(center));
  }
  const error=Math.abs(distance-BP.RADIUS);
  console.log('Impact surface error (mm)',(1000*error).toFixed(3));
  if(!(error<.002))throw Error('Blade missed ball');
  return error;
}
function checkSampleRates(auto){
  let failed=false;
  for(const fps of [25,30,60,120,240]){
    const s=prepare(),f=s.figs.bat;
    const stats={grip:0,plant:0,contact:0,penetration:0,rotation:0,elbowSpeed:0,helmet:1};
    let foot,prev,elbows;
    for(let j=Math.ceil(-.76*fps);j<=.48*fps;j++){
      const t=j/fps;
      captured(s,t,auto);
      const dir=V(0,-1,0).applyQuaternion(s.bat.quaternion);
      const pos=k=>f[k].getWorldPosition(V());
      const arms=[pos('elL'),pos('elR')];
      for(const k of ['L','R']){
        const target=s.bat.localToWorld(V(0,k==='L'?.03:-.09,0));
        stats.grip=Math.max(stats.grip,pos('h'+k).distanceTo(target));
      }
      if(t>=-.12){
        foot??=pos('ankleL');
        stats.plant=Math.max(stats.plant,pos('ankleL').distanceTo(foot));
      }
      if(!j)stats.contact=Math.max(s.bat.position.distanceTo(s.anchor),dir.distanceTo(s.down));
      const pen=BAT3D.bladeClear(s.bat.position,dir,f).pen;
      const head=pos('head');
      const dist=new T.Line3(s.bat.position,s.bat.localToWorld(V(0,-.75,0))).closestPointToPoint(head,true,V()).distanceTo(head);
      stats.helmet=Math.min(stats.helmet,dist);
      if(fps===120&&(dist<.17||pen>.002))console.log('Clearance problem',t,dist,pen);
      stats.penetration=Math.max(stats.penetration,pen);
      if(prev)stats.rotation=Math.max(stats.rotation,prev.angleTo(s.bat.quaternion)*fps);
      if(elbows){
        const speed=Math.max(...arms.map((p,k)=>p.distanceTo(elbows[k])*fps));
        if(speed>12&&fps===120)console.log('Fast elbow',t,speed);
        stats.elbowSpeed=Math.max(stats.elbowSpeed,speed);
      }
      elbows=arms;prev=s.bat.quaternion.clone();
    }
    console.log(fps,Object.entries(stats).map(([k,v])=>k+'='+v.toFixed(5)).join(' '));
    if(!Object.values(stats).every(Number.isFinite)||stats.contact>1e-6||stats.grip>.005||
      stats.plant>.002||stats.penetration>.002||stats.helmet<.17||stats.rotation>40||stats.elbowSpeed>12)
      failed=true;
  }
  if(failed)throw Error('Capture validation failed');
}

async function startDemo(gear,body){
  const bytes=b=>Uint8Array.from(atob(b),c=>c.charCodeAt(0)).buffer;
  const $=id=>document.getElementById(id);
  B3BODY.init(T);
  BAT3D.bind(T,{},bytes(gear));
  B3PAINT.init(T);
  await B3BODY.model(bytes(body)).ready;
  const canvas=document.querySelector('canvas');
  const r=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
  r.shadowMap.enabled=true;r.shadowMap.type=T.PCFShadowMap;
  const camera=new T.OrthographicCamera(-1.65,1.65,1.65,-1.65,.1,30);
  const panels=(studyTracks?[0,1]:[0,1,2]).map(()=>{
    const shots=studyTracks?Object.fromEntries(Object.keys(studyTracks).map(k=>[k,phaseOne?setupPhase(k,true):setupHybrid(k,true)])):null;
    const s=shots?shots[$('clip').value]:prepare(true),scene=new T.Scene();
    scene.background=new T.Color('#426059');
    const sun=new T.DirectionalLight(0xfff4df,2.25);
    sun.position.set(-3,7,-4);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);
    Object.assign(sun.shadow.camera,{left:-3,right:3,top:3,bottom:-3});sun.shadow.normalBias=.008;
    for(const state of shots?Object.values(shots):[s])scene.add(state.figs.bat.g,state.bat);
    scene.add(sun,new T.HemisphereLight(0xe2f4ff,0xffe0c1,1.75));
    function box(x,y,z,w,h,d,color){
      const m=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshStandardMaterial({color}));
      m.position.set(x,y,z);m.receiveShadow=true;scene.add(m);return m;
    }
    box(0,-.055,0,35,.1,35,'#487f50');
    box(0,-.021,-8,3.04,.04,19,'#c1a675');
    box(0,.001,-1.22,4,.003,.045,'#fffdf1');
    for(const x of [-.095,0,.095])box(x,.355,0,.034,.71,.034,'#e6bd76').castShadow=true;
    box(0,.718,0,.22,.02,.024,'#fce2b4');
    const ball=new T.Mesh(new T.SphereGeometry(BP.RADIUS,24,16),new T.MeshStandardMaterial({color:'#bd1331'}));
    scene.add(ball);return {s,scene,ball,shots};
  });
  let playing=true,ms=-760,prev=performance.now();
  function draw(value){
    ms=Math.min(480,Math.max(-760,value));
    const t=ms/1000;
    $('seek').value=ms;$('time').textContent=(Math.round(ms)>0?'+':'')+Math.round(ms)+' ms';
    if(phaseOne)phaseLabel($,ms);
    const pull=!phaseOne&&studyTracks&&$('clip').value!=='drive2';
    const h=pull?-1:1;
    const target=pull?V(.36,1.15,-.98):V(-.22,1.26,-1.36);
    camera.position.copy(target).add([V(6*h,.62,0),V(5*h,.75,-2.6),V(-.5,.6,-6),V(-6*h,.62,0)][+$('view').value]);
    camera.lookAt(target);
    panels.forEach(({s,scene,ball,shots},i)=>{
      if(shots){
        s=shots[$('clip').value];
        for(const state of Object.values(shots))state.figs.bat.g.visible=state.bat.visible=state===s;
      }
      s.roomAt=undefined;s.roomW=s.roomHold=0;
      BAT3D.bind(T,s);
      if(phaseTwo){
        const lab=!i&&$('baseline').value==='study';
        $('leftTitle').textContent=$('baseline').selectedOptions[0].text;
        if(lab)phasePose(s,t);
        else if(phaseThree)extendedPose(s,t,!i,$('mode').value==='replay');
        else livePose(s,t,!i,$('mode').value==='replay');
      }
      else if(poseModels)captured(s,t,modelOrder[i]);
      else if(!i)original(s,t);else if(phaseOne)phasePose(s,t);else if(shots)hybridPose(s,t);else captured(s,t,i===2);
      B3BODY.wear(s.figs.bat);
      ball.visible=Math.abs(t)<=.16;
      if(ball.visible)ball.position.copy(ballAt(s,t));
      const size=canvas.width/panels.length;
      r.setViewport(i*size,0,size,size);r.setScissor(i*size,0,size,size);r.setScissorTest(true);
      r.render(scene,camera);
    });
  }
  function pause(v){playing=false;$('play').textContent='Play';draw(v)}
  $('seek').oninput=e=>pause(+e.target.value);
  $('prev').onclick=()=>pause(ms-40);$('next').onclick=()=>pause(ms+40);
  $('view').onchange=()=>draw(ms);
  if(studyTracks)$('clip').onchange=()=>draw(ms);
  if(phaseTwo)$('baseline').onchange=$('mode').onchange=()=>draw(ms);
  document.querySelectorAll('[data-ms]').forEach(b=>b.onclick=()=>pause(+b.dataset.ms));
  $('play').onclick=()=>{playing=!playing;$('play').textContent=playing?'Pause':'Play';prev=performance.now()};
  function tick(now){
    if(playing)draw(ms>=480?-760:ms+Math.max(0,Math.min(now-prev,100))*Number($('speed').value));
    prev=now;requestAnimationFrame(tick);
  }
  window.showFrame=pause;
  draw(ms);requestAnimationFrame(tick);
}
