// The comparison temporarily selects the old library in the standalone VM.
// The production renderer always uses the full library.
const originalTracks = Object.fromEntries(['cover','glance','fwdDef'].map(k=>[k,B3CAPTURE[k]]));
function extendedPose(s,t,baseline,replay){
  const library=B3CAPTURE;
  s.disableTransfers=baseline;
  if(baseline && !adaptations)B3CAPTURE=originalTracks;
  try{livePose(s,t,false,replay)}finally{B3CAPTURE=library}
}
// Independent timing bounds for the selected strokes. The trailing
// glove must stay on until the finish and come clear before recovery ends.
const releaseAfter={cover:.49,straight:.49,square:.46,onDrive:.49,
  loftDrive:.42,loftCover:.42,insideOut:.43,pull:.42,hook:.48,cut:.43,
  upper:.39,slog:.42,slogSweep:.53,helicopter:.79};
function measureExtended(s,replay,hz,end=2.05){
  const f=s.figs.bat;
  const start=s.shot.contact==='middle' && !s.post?.moves?.some(m=>m.f===f)
    ? releaseAfter[s.shot.stroke] : undefined;
  let lastWrist,lastElbow,lastRotation;
  let prev,grip,azimuth,turn=0;
  const stats=[0,0,0,0,10,10],when=[];
  const trail=['reverse','scoop'].includes(s.shot.stroke) ? f[s.d.hand===1?'kneeR':'kneeL'] : null;
  const descent=[], windowFrames=Math.round(.05*hz);
  for(let i=Math.ceil(-.76*hz);i<=end*hz;i++){
    const t=i/hz;
    livePose(s,t,false,replay);
    if(trail && t>=-.3 && t<=.45){
      const knee=trail.getWorldPosition(V()).y, hip=f.pelvis.getWorldPosition(V()).y;
      if(descent.length===windowFrames){
        const last=descent.shift();
        if(last.hip-hip>.09 || last.knee-knee>.16)
          throw Error(s.shot.stroke+' sudden 50 ms drop at '+t+' hip '+(last.hip-hip)+' knee '+(last.knee-knee));
      }
      descent.push({knee,hip});
      if(i===Math.round(.4*hz) && knee>.075)throw Error(s.shot.stroke+' failed to settle on the rear pad '+knee);
    }
    const q=s.bat.quaternion,d=V(0,-1,0).applyQuaternion(q),p=s.bat.position;
    if(i===0 && ['ramp','reverse'].includes(s.shot.stroke)){
      const face=V(0,0,-1).applyQuaternion(q);
      const angle=Math.atan2(face.x*s.d.hand,-face.z)*180/Math.PI;
      if(angle<(s.shot.stroke==='ramp'?115:55)||face.y<=0)
        throw Error('Contact face '+s.shot.stroke+' '+angle);
    }
    if(s.shot.stroke==='helicopter' && t>=.24 && t<=.76){
      const a=Math.atan2(d.z,d.x*s.d.hand);
      if(azimuth!==undefined)turn+=Math.atan2(Math.sin(a-azimuth),Math.cos(a-azimuth));
      azimuth=a;
      if(s.bat.localToWorld(V(0,-.75,0)).y<f.head.getWorldPosition(V()).y+.15)
        throw Error('Helicopter dropped below helmet at '+t);
    }
    const head=f.head.getWorldPosition(V()),toe=s.bat.localToWorld(V(0,-.75,0));
    const line=new T.Line3(p,toe);
    const gap=Math.max(...['L','R'].map(k=>{
      const top=(s.d.hand>0)===(k==='L');
      const wrist=f['h'+k].getWorldPosition(V());
      const distance=s.bat.localToWorld(V(0,top?.03:-.09,0)).distanceTo(wrist);
      if(!top && start!==undefined){
        const elbow=f['el'+k].getWorldPosition(V());
        if(t>start && lastWrist && (wrist.distanceTo(lastWrist)*hz>7 || elbow.distanceTo(lastElbow)*hz>9))
          throw Error('Arm jump '+[s.shot.stroke,k,t]);
        const rotation=f['h'+k].quaternion;
        if(t>start && lastRotation && !(rotation.angleTo(lastRotation)*hz<20))
          throw Error('Wrist snap '+[s.shot.stroke,k,t]);
        lastRotation=rotation.clone();
        lastWrist=wrist; lastElbow=elbow;
        if(t>start){
          if(!Number.isFinite(distance)||distance>1 || (t>start+.65 && distance<.25))
            throw Error('Invalid release '+[s.shot.stroke,k,t,distance]);
          return 0;
        }
      }
      return distance;
    }));
    const values=[BAT3D.bladeClear(p,d,f).pen,gap,prev?prev.angleTo(q)*hz:0,grip?grip.distanceTo(p)*hz:0,
      line.closestPointToPoint(head,true,V()).distanceTo(head),toe.y];
    values.forEach((v,j)=>{
      if(!Number.isFinite(v))throw Error('Invalid joint');
      if(j<4?v>stats[j]:v<stats[j]){stats[j]=v;when[j]=t}
    });
    prev=q.clone();grip=p.clone();
  }
  if(azimuth!==undefined && end>=.76 && Math.abs(turn+2*Math.PI)>.10)
    throw Error('Incomplete helicopter loop '+turn);
  return {stats,when};
}
function checkTransfers(gear){
  B3BODY.init(T);BAT3D.bind(T,{});
  const blade=BAT3D.gearParts(gear).bat_blade;
  // Exercise the non-capture recovery independently of the collision
  // classification. A run needs the lower glove for the carry.
  for(const hand of ['right','left'])for(const contact of ['miss','edge','middle']){
    const s=delivery(7,false,hand,'loft',0);
    s.shot.contact=contact;
    s.post={moves:contact==='middle'?[{f:s.figs.bat,t0:1.6}]:[]};
    const lower=hand==='right'?'hR':'hL';
    for(const t of [.91,1.32,1.48]){
      livePose(s,t);
      const glove=s.figs.bat[lower].getWorldPosition(V());
      if(!(glove.distanceTo(s.bat.localToWorld(V(0,-.09,0)))<.005))
        throw Error('Early release on '+contact+' '+hand);
    }
  }
  // High deliveries reorient the shaft again to limit the grip height.
  // Include contacts outside the retargeted clip's height range.
  for(const [seed,hand] of [[3,'right'],[3,'left'],[49,'right'],[76,'left']]){
    const s=delivery(seed,false,hand,'loft',146);
    livePose(s,0);
    const n=V(0,0,-1).applyQuaternion(s.bat.quaternion);
    if(s.shot.stroke!=='ramp'||s.shot.contact!=='middle'||n.x*s.d.hand<=0||n.z<=0)
      throw Error('High ramp facing away from slips '+seed+' '+hand);
    checkImpact(s,blade);
  }
  for(const key of Object.keys(studyTracks)){
    const left={onDrive:13,glide:19,punch:43,insideOut:27};
    const [seed,...opts]=adaptations[key];
    for(const hand of ['right','left'])for(const replay of [false,true]){
      const s=hand==='right'?setupPhase(key):delivery(left[key]??seed,false,hand,...opts);
      if(s.shot.stroke!==key || s.shot.contact!=='middle') throw Error('Fixture '+key+' '+hand);
      extendedPose(s,0,true,replay);
      const p=s.bat.position.clone(),q=s.bat.quaternion.clone();
      extendedPose(s,0,false,replay);
      if(p.distanceTo(s.bat.position)>.0001||q.angleTo(s.bat.quaternion)>.0001)throw Error('Moved strike '+key);
      if(!replay)checkImpact(s,blade);
      const {stats}=measureExtended(s,replay,120);
      for(const change of [{contact:'edge'},{contact:'miss'},{fw:{kind:'out'}}]){
        if(BAT3D.captureFor({...s.shot,...change}))throw Error('Missing fallback '+key);
      }
      if(!replay){
        if(BAT3D.captureFor(s.shot)!==B3CAPTURE[studyTracks[key].from])throw Error('Wrong source '+key+' '+hand+' '+s.contact.p);
      }
      const [pen,gap,rot,speed,head,toe]=stats;
      if(pen>.005||gap>.005||rot>40||speed>15||head<.17||toe<0)
        throw Error(key+' transfer regression '+stats);
      if(!replay && (key==='ramp'||key==='reverse')){
        s.ptrT=s.shot.press=s.shot.t-.1;
        const {stats:[overlap,slip,spin,velocity,clearance,height]}=measureExtended(s,false,120,.15);
        if(overlap>.005||slip>.005||spin>40||velocity>15||clearance<.17||height<0)
          throw Error(key+' pressed swing regression '+hand);
      }
      if(!replay) checkReplayPath(s,key,hand,true);
      console.log(key,hand,replay?'replay':'live',stats.map(x=>x.toFixed(3)).join(' '));
    }
  }
}

// Exercise the shipped skinned glove, including the finger chains which
// are absent on the lightweight rig used by the collision tests.
function checkBattingGloves(model,gear){
  B3BODY.model(model);
  const glove=BAT3D.gearParts(gear).glove;
  const cases={...fixtures,...adaptations};
  const left={cover:1,straight:37,square:7,onDrive:13,cut:74,pull:66,hook:191,insideOut:27};
  let count=0;
  for(const hand of ['right','left'])for(const [key,start] of Object.entries(releaseAfter)){
    const [seed,intent,angle,spin,feet]=cases[key], mirror=hand==='left';
    const aim=mirror&&key==='hook'?-60:mirror&&key==='cover'?38:angle;
    const s=delivery(mirror?(left[key]??seed):seed,false,hand,intent,aim,spin,feet);
    if(s.shot.stroke!==key || s.shot.contact!=='middle')throw Error('Glove fixture '+key);
    const f=s.figs.bat, lower=mirror?'L':'R', upper=mirror?'R':'L';
    B3BODY.dress(f,{});
    const mesh=new T.SkinnedMesh(glove,new T.MeshBasicMaterial());
    mesh.bind(f.body.mesh.skeleton,new T.Matrix4());
    f.g.add(mesh);
    const chains=side=>f.body.bones.filter(b=>/^(index|middle|ring|pinky|thumb)_0[123]_/.test(b.name)
      && b.name.endsWith('_'+side.toLowerCase()));
    const fingers=chains(lower), held=chains(upper);
    if(fingers.length!==15||held.length!==15)throw Error('Missing glove joints');
    const tip=f.body.bones.findIndex(b=>b.name==='middle_03_'+lower.toLowerCase());
    const vertices=[];
    for(let i=0;i<glove.attributes.skinIndex.count;i++)
      if(glove.attributes.skinIndex.getX(i)===tip)vertices.push(i);
    if(!vertices.length)throw Error('Missing fingertip weights');
    const pose=(dt,replay=false)=>{
      livePose(s,dt,false,replay);
      B3BODY.wear(f);
      f.g.updateMatrixWorld(true);
      const p=V();
      for(const v of vertices)p.add(mesh.getVertexPosition(v,V()));
      const wrist=f['h'+lower];
      wrist.worldToLocal(f.g.localToWorld(p.multiplyScalar(1/vertices.length)));
      return {p,q:[...fingers,...held,wrist,f['h'+upper]].map(b=>b.quaternion.clone())};
    };
    const closed=pose(0), open=pose(start+.29), rest=pose(1.85);
    // The last two orientations are the lower and upper wrist. A
    // twist-only pose cannot flex or deviate through the release.
    const wrist=open.q[30];
    if(!(Math.hypot(wrist.x,wrist.z)>.035 && wrist.angleTo(rest.q[30])>.06))
      throw Error('Rigid wrist '+key+' '+hand);
    if(!(closed.p.distanceTo(open.p)>.055 && open.p.distanceTo(rest.p)>.008))
      throw Error('Frozen glove mesh '+key+' '+hand);
    for(let i=0;i<15;i++){
      if(!(closed.q[i].angleTo(open.q[i])>.06 && closed.q[i+15].angleTo(open.q[i+15])<.13))
        throw Error('Finger motion '+key+' '+fingers[i].name);
    }
    const replay=pose(start+.29,true);
    if(!(open.p.distanceTo(replay.p)<.002 && open.q.every((q,i)=>q.angleTo(replay.q[i])<.002)))
      throw Error('Glove replay '+key);
    const reset=pose(0);
    if(!(closed.p.distanceTo(reset.p)<.002))throw Error('Failed to regrip '+key);
    count++;
  }
  console.log('Skinned glove checks',count);
}

// Sample the actual live branch before commitment and replay it after the
// touch has gone. Match both the bat face and the front foot on every frame.
function checkReplayPath(s,key,hand,press) {
  s.runup=3;
  s.ptrT=s.shot.press=press ? s.shot.t-.1 : null;
  const front=hand==='right'?'ankleL':'ankleR';
  const sample=(dt,replay)=>{
    livePose(s,dt,false,replay);
    return [s.bat.position.clone(),s.bat.quaternion.clone(),s.figs.bat[front].getWorldPosition(V()),
      s.figs.bat[hand==='right'?'hR':'hL'].getWorldPosition(V())];
  };
  const times=Array.from({length:169},(_,j)=>(j-48)/60);
  const frames=times.map(t=>sample(t,false));
  const profile=sample(-s.tcEff,false)[1].w.toFixed(3);
  s.ptrT=null;
  times.forEach((t,j)=>{
    const [p,q,f,wrist]=sample(t,true), [at,rot,foot,liveWrist]=frames[j];
    if(!(p.distanceTo(at)<.002 && q.angleTo(rot)<.002 && f.distanceTo(foot)<.002 && wrist.distanceTo(liveWrist)<.002))
      throw Error('Live/replay mismatch '+[key,hand,s.d.spin,t,p.distanceTo(at),q.angleTo(rot),f.distanceTo(foot)]);
  });
  return profile;
}

function checkPickupReplay(){
  const cases = [
    ['cover',7,1,1,'ground',38], ['fwdDef',2,2,1,'block',0],
    ['pull',66,66,28,'ground',-74], ['cut',1,1,148,'ground',85]
  ];
  const profiles=new Set();
  for(const [key,right,left,slow,intent,angle] of cases){
    for(const hand of ['right','left']) for(const spin of [false,true]){
      const s=delivery(spin ? slow : hand==='left' ? left : right,false,hand,intent,angle,spin);
      if(s.shot.stroke!==key)throw Error('Unexpected pickup fixture '+key);
      s.q.striker.name=['A','B','C','D'][Number(spin)*2+Number(hand==='left')];
      profiles.add(checkReplayPath(s,key,hand,true));
    }
  }
  for (const [key,seed,left] of [['straight',14,37],['square',9,7],['glance',2,2],['hook',112,191]]) {
    for(const hand of ['right','left']){
      const [,intent,angle]=fixtures[key];
      const s=delivery(hand==='left'?left:seed,false,hand,intent,key==='hook'&&hand==='left'?-60:angle);
      if(s.shot.stroke!==key || !BAT3D.captureFor(s.shot))throw Error('Unexpected capture '+key);
      s.q.striker.name=['E','F','G','H'][['straight','square','glance','hook'].indexOf(key)];
      profiles.add(checkReplayPath(s,key,hand,true));
    }
  }
  if(profiles.size<8)throw Error('Missing batting address variation');
}
function checkExtended(gear){
  B3BODY.init(T);BAT3D.bind(T,{});
  checkPickupReplay();
  const blade=BAT3D.gearParts(gear).bat_blade;
  for(const key of Object.keys(studyTracks)){
    const [seed,it,a]=fixtures[key],clip=B3CAPTURE[key];
    if(!clip || clip.frames.some(r=>r.length!==14||!r.every(Number.isFinite))||
       ![25,30].includes(clip.fps)||clip.event>=clip.frames.length)throw Error(key);
    const left={straight:37,square:7,cut:74,pull:66,hook:191,leave:1};
    const cases=[['right',seed,a],['left',left[key],key==='hook'?-60:a]];
    if(key==='hook')cases.push(['left',398,-60]);
    for(const [hand,id,angle] of cases)for(const rp of [false,true]){
      const s=delivery(id,false,hand,it,angle);
      if(BAT3D.captureFor(s.shot)!==clip)throw Error('Capture not selected '+key);
      const {stats,when}=measureExtended(s,rp,120);
      console.log(key,hand,id,rp?'replay':'live',stats.map(v=>v.toFixed(4)).join(' '));
      extendedPose(s,0,true,rp);
      const p=s.bat.position.clone(),q=s.bat.quaternion.clone();
      extendedPose(s,0,false,rp);
      if(key!=='leave'){
        if(p.distanceTo(s.bat.position)>.0001||q.angleTo(s.bat.quaternion)>.0001)throw Error('Moved strike '+key);
        if(!rp)checkImpact(s,blade);
      }else{
        for(let i=-15;i<=15;i++){
          livePose(s,i/120,false,rp);
          const b=ballAt(s,i/120),line=new T.Line3(s.bat.position,s.bat.localToWorld(V(0,-.75,0)));
          if(line.closestPointToPoint(b,true,V()).distanceTo(b)<.10)throw Error('Leave clipped ball');
        }
      }
      const [pen,gap,rot,speed,head,toe]=stats;
      if(pen>.005||gap>.005||rot>40||speed>15||head<.17||toe<0)
        throw Error(key+' failed at '+when.join(','));
    }
  }
}
