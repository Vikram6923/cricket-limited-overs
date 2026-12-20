// The comparison temporarily selects the old library in the standalone VM.
// The production renderer always uses the full library.
const originalTracks = Object.fromEntries(['cover','glance','fwdDef'].map(k=>[k,B3CAPTURE[k]]));
function extendedPose(s,t,baseline,replay){
  const library=B3CAPTURE;
  s.disableTransfers=baseline;
  if(baseline && !adaptations)B3CAPTURE=originalTracks;
  try{livePose(s,t,false,replay)}finally{B3CAPTURE=library}
}
function measureExtended(s,replay,hz,end=1.25){
  const f=s.figs.bat;
  let prev,grip;
  const stats=[0,0,0,0,10,10],when=[];
  for(let i=Math.ceil(-.76*hz);i<=end*hz;i++){
    const t=i/hz;
    livePose(s,t,false,replay);
    const q=s.bat.quaternion,d=V(0,-1,0).applyQuaternion(q),p=s.bat.position;
    const head=f.head.getWorldPosition(V()),toe=s.bat.localToWorld(V(0,-.75,0));
    const line=new T.Line3(p,toe);
    const gap=Math.max(...['L','R'].map(k=>{
      const top=(s.d.hand>0)===(k==='L');
      return s.bat.localToWorld(V(0,top?.03:-.09,0)).distanceTo(f['h'+k].getWorldPosition(V()));
    }));
    const values=[BAT3D.bladeClear(p,d,f).pen,gap,prev?prev.angleTo(q)*hz:0,grip?grip.distanceTo(p)*hz:0,
      line.closestPointToPoint(head,true,V()).distanceTo(head),toe.y];
    values.forEach((v,j)=>{
      if(!Number.isFinite(v))throw Error('Invalid joint');
      if(j<4?v>stats[j]:v<stats[j]){stats[j]=v;when[j]=t}
    });
    prev=q.clone();grip=p.clone();
  }
  return {stats,when};
}
function checkTransfers(gear){
  B3BODY.init(T);BAT3D.bind(T,{});
  const blade=BAT3D.gearParts(gear).bat_blade;
  for(const key of Object.keys(studyTracks)){
    const left={glide:19,punch:43,insideOut:27};
    const [seed,...opts]=adaptations[key];
    const both=!!BAT3D.motionSource[key] && !['onDrive','loftDrive','loftCover','flick'].includes(key);
    for(const hand of both?['right','left']:['right'])for(const replay of [false,true]){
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
      console.log(key,hand,replay?'replay':'live',stats.map(x=>x.toFixed(3)).join(' '));
    }
  }
}
function checkExtended(gear){
  B3BODY.init(T);BAT3D.bind(T,{});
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
