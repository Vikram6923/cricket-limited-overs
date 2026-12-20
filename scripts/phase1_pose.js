// Offline single-camera retargeter. No template swing or replay pose blending.
const fixtures={
  cover:[50],straight:[14],square:[9,'ground',88],glance:[2,'ground',-135],
  fwdDef:[2,'block'],leave:[1,'leave'],pull:[66],hook:[112,'loft'],cut:[94]
};
function phaseLabel($,ms){
  const key=$('clip').value,clip=studyTracks[key],end=clip.frames.at(-1)[0];
  $('credit').href=clip.source;
  if(adaptations){
    $('info').textContent='In game · Body motion from '+B3SHOT.S[clip.from].name;
    return;
  }
  $('event').textContent=key==='leave'?'Pass':'Contact';
  $('info').textContent=clip.fps+' fps source · frame '+(clip.event+Math.round(Math.min(ms/1000,end)*clip.fps))+
    (end<.3?(ms>end*1000?(phaseThree?' · Estimated recovery':' · Held pose (occlusion)'):' · Capture ends at +'+Math.round(end*1000)+' ms'):'');
}
const up=()=>V(0,1,0);
function setupPhase(key,skin=false){
  if(adaptations){
    const [seed,...opts]=adaptations[key];
    const s=delivery(seed,skin,'right',...opts);
    if(s.shot.stroke!==key || s.shot.contact!=='middle')throw Error(key);
    s.key=key;
    return s;
  }
  const [seed,intent,angle]=fixtures[key];
  const s=delivery(seed,skin,'right',intent,angle);
  if((s.shot.stroke||'leave')!==key||key!=='leave'&&s.shot.contact!=='middle')throw Error('Changed fixture '+key);
  original(s,0);
  s.key=key;s.rows=studyTracks[key].frames;
  s.anchor=s.bat.position.clone();s.down=V(0,-1,0).applyQuaternion(s.bat.quaternion);
  // Cross-bat strikes in the replay can put both hands behind the stumps.
  // Preserve the exact point on the local blade while changing its yaw.
  if(key==='pull'||key==='hook'){
    const center=V(...s.contact.p),local=s.bat.worldToLocal(center.clone());
    s.down.applyAxisAngle(up(),-.68);
    const q=new T.Quaternion().setFromUnitVectors(V(0,-1,0),s.down);
    s.anchor.copy(center).sub(local.applyQuaternion(q));
  }
  s.offset=V();s.drop=0;
  if(key!=='leave'){
    const {P}=phaseTargets(s,0);
    const center=V(0,.48,0).applyEuler(new T.Euler(P.lean,P.yaw+P.twist,P.roll,'YXZ')).add(P.hip);
    const chest=V(0,0,1).applyAxisAngle(up(),P.yaw+P.twist+Math.PI/2);
    const mid=s.anchor.clone().addScaledVector(s.down,.03);
    s.drop=Math.max(0,center.y-mid.y-.32);
    s.offset.copy(mid).sub(center.applyAxisAngle(up(),Math.PI/2)).sub(s.bat0).addScaledVector(chest,-.30);
    if(key==='glance'){
      s.offset.x-=.10;s.offset.z+=.04;s.drop+=.09;
    }
    s.offset.y=0;
  }
  // Parallel transport avoids the 180-degree roll singularity of aligning
  // minus Y directly to a nearly vertical blade on every display frame.
  const impact=s.rows.findIndex(r=>r[0]===0);
  const axes=s.rows.map(([t])=>{
    const dir=phaseTargets(s,t).dir;
    if(key==='leave')return dir;
    const q=new T.Quaternion().setFromUnitVectors(dir,s.down);
    return dir.applyQuaternion(new T.Quaternion().slerp(q,Math.exp(-((t/.078)**2))));
  });
  for(let pass=0;pass<2;pass++){
    const smoothed=axes.map((axis,i)=>{
      if(!i||i===axes.length-1||i===impact)return axis;
      const mean=axes[i-1].clone().add(axes[i+1]).normalize();
      return axis.clone().lerp(mean,.45).normalize();
    });
    axes.splice(0,axes.length,...smoothed);
  }
  const q=[];
  q[impact]=new T.Quaternion().setFromUnitVectors(V(0,-1,0),axes[impact]);
  for(const d of [-1,1]){
    for(let j=impact+d;axes[j];j+=d){
      q[j]=new T.Quaternion().setFromUnitVectors(axes[j-d],axes[j]).multiply(q[j-d]);
    }
  }
  s.rotations=q;
  return s;
}
function phaseTargets(s,t){
  const r=sample(t,s.rows),vec=i=>V(...r.slice(i,i+3));
  const [time,x,y,z,yaw,total,lean,roll,dx,dz,lift]=r;
  const hip=V(x,y,z),L=B3BODY.L;
  const P={hip,yaw,twist:total-yaw,lean,roll,
    footL:V(.22+dx,.07+Math.max(lift,0),.04+dz),
    footR:V(-.22-Math.max(0,-s.offset.z-.35)*.76,.07+Math.max(-lift,0),0),
    fyawL:.35+.52*yaw,fyawR:.6*yaw,fpitchR:Math.max(0,-lift)*4};
  for(const [k,side] of [['L',1],['R',-1]]){
    const joint=V(side*L.hipW,0,0).applyAxisAngle(up(),yaw).add(hip);
    const foot=P['foot'+k];
    const d=(joint.x-foot.x)**2+(joint.z-foot.z)**2;
    hip.y=Math.min(hip.y,foot.y+L.hipJ+Math.sqrt(Math.max(.01,(L.thigh+L.shin-.005)**2-d)));
    const pole=vec(side===1?17:20).sub(V(0,.46,0)).applyAxisAngle(up(),-total);
    P['pole'+k+'s']=V(side*.69,-.58,-.32).addScaledVector(pole,.9);
  }
  const spine=new T.Euler(lean,total,roll,'YXZ');
  hip.y-=s.drop*Math.exp(-((time/.18)**2));
  const shoulder=V(0,L.shY,0).applyEuler(spine);
  // Project noisy monocular depth to the reachable side of the rib cage.
  const grip=vec(11).sub(shoulder).applyAxisAngle(up(),-total);
  grip.x=T.MathUtils.clamp(grip.x,-.31,.31);
  grip.z=Math.max(.34,grip.z);
  grip.clampLength(.29,.435).applyAxisAngle(up(),total).add(shoulder).add(hip);
  const world=v=>v.applyAxisAngle(up(),Math.PI/2);
  const p=world(grip).add(s.bat0).add(s.offset);
  const dir=vec(14).normalize();
  const chest=V(0,0,1).applyAxisAngle(up(),total);
  // Unseen blade depth must keep the shaft outside the player's torso.
  dir.addScaledVector(chest,Math.max(0,.28-dir.dot(chest))).normalize();
  return {p,dir:world(dir),P};
}
function phasePose(s,t){
  const f=s.figs.bat,{p,P}=phaseTargets(s,t);
  f.g.position.copy(s.bat0).add(s.offset);
  const contact=s.key==='leave'?0:Math.exp(-((t/.102)**2));
  p.lerp(s.anchor,contact);
  const frame=T.MathUtils.clamp((t-s.rows[0][0])*studyTracks[s.key].fps,0,s.rows.length-1);
  const i=Math.floor(frame),q=s.rotations[i].clone().slerp(s.rotations[Math.ceil(frame)],frame-i);
  const dir=V(0,-1,0).applyQuaternion(q);
  P.look=ballAt(s,Math.min(.12,t));
  const hands=()=>{
    P.handL=p.clone().addScaledVector(dir,-.03);
    P.handR=p.clone().addScaledVector(dir,.09);
  };
  hands();B3BODY.solve(f,P);
  for(let i=0;i<6;i++){
    for(const k of ['L','R']){
      const delta=f['sh'+k].getWorldPosition(V()).sub(P['hand'+k]);
      const limit=B3BODY.L.upper+B3BODY.L.fore-.003;
      if(delta.length()>limit){
        delta.multiplyScalar(1-limit/delta.length());
        p.add(delta);hands();
      }
    }
  }
  B3BODY.solve(f,P);
  s.bat.position.copy(p);s.bat.quaternion.copy(q);
}
function checkPhase(gear){
  B3BODY.init(T);BAT3D.bind(T,{});
  const blade=BAT3D.gearParts(gear).bat_blade;
  let failed=false;
  for(const key of Object.keys(fixtures)){
    const s=setupPhase(key),f=s.figs.bat;
    const stats={grip:0,pen:0,rotation:0,head:9,ground:9,shift:0,elbow:0};
    if(s.rows.some((r,i)=>r.length!==23||!r.every(Number.isFinite)||(i&&r[0]<=s.rows[i-1][0])))
      throw Error('Invalid RTMW track '+key);
    for(const fps of [25,30,60,120,240]){
      let prev,arms,planted;
      for(let i=Math.ceil(-.76*fps);i<=.48*fps;i++){
        phasePose(s,i/fps);
        const dir=V(0,-1,0).applyQuaternion(s.bat.quaternion);
        const pos=k=>f[k].getWorldPosition(V());
        for(const k of ['L','R']){
          const target=s.bat.localToWorld(V(0,k==='L'?.03:-.09,0));
          stats.grip=Math.max(stats.grip,pos('h'+k).distanceTo(target));
        }
        const toe=s.bat.localToWorld(V(0,-.75,0));
        const head=pos('head');
        stats.head=Math.min(stats.head,new T.Line3(s.bat.position,toe).closestPointToPoint(head,true,V()).distanceTo(head));
        stats.ground=Math.min(stats.ground,toe.y);
        stats.pen=Math.max(stats.pen,BAT3D.bladeClear(s.bat.position,dir,f).pen);
        const next=[pos('elL'),pos('elR')];
        if(arms)next.forEach((v,j)=>stats.elbow=Math.max(stats.elbow,v.distanceTo(arms[j])*fps));
        arms=next;
        if(i/fps>=-.06){
          planted??=pos('ankleL');
          if(pos('ankleL').distanceTo(planted)>.002)throw Error('Sliding lead ankle '+key);
        }
        if(key==='leave'&&Math.abs(i/fps)<.13){
          const ball=ballAt(s,i/fps);
          if(new T.Line3(s.bat.position,toe).closestPointToPoint(ball,true,V()).distanceTo(ball)<BP.RADIUS+.06)
            throw Error('Leave intersects ball');
        }
        if(prev)stats.rotation=Math.max(stats.rotation,prev.angleTo(s.bat.quaternion)*fps);
        prev=s.bat.quaternion.clone();
        if(i===0&&key!=='leave')stats.shift=s.bat.position.distanceTo(s.anchor);
      }
    }
    console.log(key,s.offset.toArray().map(x=>x.toFixed(2)).join(','),Object.entries(stats).map(([k,v])=>k+'='+v.toFixed(4)).join(' '));
    phasePose(s,0);
    if(key!=='leave')checkImpact(s,blade);
    if(!Object.values(stats).every(Number.isFinite)||stats.grip>.005||stats.shift>.002||
      stats.pen>.002||stats.head<.17||stats.ground<0||stats.rotation>40||stats.elbow>12)failed=true;
  }
  if(failed)throw Error('Phase 1 validation failed');
}

