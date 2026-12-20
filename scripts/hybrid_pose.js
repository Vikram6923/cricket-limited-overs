// Use the detected motion as a guide. Infer depth with a shot-specific swing
// plane and enforce the match solver's rigid contact transform.
const fixtures={drive2:[50,21,38],pull1:[66,80,130],pull2:[16,28,67]};
function setupHybrid(key,skinned=false,index=0){
  const clip=studyTracks[key];
  const s=delivery(fixtures[key][index],skinned,clip.hand);
  if(s.shot.stroke!==clip.stroke||s.shot.contact!=='middle')throw Error('Delivery fixture changed');
  original(s,0);
  s.anchor=s.bat.position.clone();
  s.down=V(0,-1,0).applyQuaternion(s.bat.quaternion);
  s.clip=clip;
  s.rows=clip.frames.map((a,i)=>[(i-19)/clip.fps,...a]);
  s.roomAt=undefined;s.roomW=s.roomHold=0;
  return s;
}
function ease(a,b,t){
  const q=clamp01((t-a)/(b-a));
  return q*q*(3-2*q);
}
function hybridPose(s,t){
  const f=s.figs.bat,h=s.d.hand,pull=h<0;
  const [,travel,rise,dx,dy,gx,gy,span,width,heel,elbow,vis,bx,by]=sample(t,s.rows);
  const confidence=ease(.08,.55,vis)*(1-ease(s.rows.at(-1)[0]-.08,s.rows.at(-1)[0],t));
  const step=ease(-.44,-.12,t),finish=ease(.02,.4,t);
  const front=h>0?'L':'R',back=h>0?'R':'L';
  const turn=ease(-.22,.19,t);
  const centre=V(pull?s.anchor.x+.37:s.anchor.x-.41,0,pull?s.anchor.z-.21:-1.12);
  f.g.position.copy(centre);
  const widthM=Math.min(.26,Math.abs(width)/135);
  const lead=pull?.23+.11*step:.19+.21*step;
  const stance=pull?.22+.13*step:.16;
  const shift=pull?-.04*step+.15*finish:Math.min(.36,travel/143);
  const yaw=h*(pull?.08-.11*step+1.35*finish:.18+.58*turn);
  const tilt=pull?.24+Math.min(.19,Math.abs(dx)/130):Math.atan2(dx,-dy)*.7;
  const twist=h*(pull?.12-.28*step+1.34*finish:.12+.52*turn);
  const hip=V(h*shift,Math.max(.73,Math.min(.86,.8+(rise-90)/240)),pull?(-.02-travel/240):.08*step);
  const P={hip,yaw,twist,lean:pull?tilt:.26+tilt*Math.sin(yaw+twist)-.1*finish,
    roll:pull?h*(.12*step-.22*finish):-tilt*Math.cos(yaw+twist),
    look:ballAt(s,t)};
  P['foot'+front]=V(h*lead,.07+.055*Math.sin(Math.PI*step),pull?-.13*step:.12*step);
  const lift=pull?.09*finish:.11*turn;
  P['foot'+back]=V(-h*(stance+(widthM-.15)*.28-(pull?.1:.33)*finish),.07+lift,pull?.09*step:0);
  P['fyaw'+front]=h*(.45+.66*step);
  P['fyaw'+back]=h*(.1+.86*finish);
  P['fpitch'+back]=lift*6.2;
  const keys=pull?[
    [-.76,.31,.97,-.06,.52,.2,-.6],
    [-.25,.36,1.2,-.17,.43,.68,-.55],
    [-.12,.39,1.16,-.25,.77,.26,-.58],
    [0,0,0,0,1,0,0],
    [.13,.31,1.17,.44,-.52,.14,.84],
    [.3,-.24,1.27,.48,-.85,.24,-.32],
    [.48,-.30,1.18,.35,-.7,.2,-.65]
  ]:[
    [-.76,.31,.89,.05,.5,-.8,-.3],
    [-.24,.37,1.1,.13,.41,.91,-.1],
    [-.12,.41,1.05,.18,.55,.61,-.61],
    [-.05,.46,.92,.4,.56,-.58,-.66],
    [0,0,0,0,0,-1,0],
    [.12,.43,1.36,.81,.33,-.93,.14],
    [.26,.38,1.55,.87,.45,-.71,.54],
    [.48,.38,1.26,.82,.29,-.62,.75]
  ];
  const hit=keys.find(a=>!a[0]);
  hit.splice(1,6,h*(s.anchor.x-centre.x),s.anchor.y,centre.z-s.anchor.z,h*s.down.x,s.down.y,-s.down.z);
  const [,out,up,along,side,vertical,forward]=sample(t,keys);
  const dir=V(h*side,vertical,-forward).normalize();
  const p=V(centre.x+h*out,up,centre.z-along);
  const blend=confidence*ease(0,.11,Math.abs(t));
  if(pull){
    p.x+=blend*(centre.x+gx/114-p.x)*.6;
    dir.lerp(V(bx,-by,-.5).normalize(),blend*.45*Math.hypot(bx,by));
  }else{
    p.z+=blend*(centre.z-(travel+gx)/130-p.z)*.57;
    dir.lerp(V(.38,-by,-bx).normalize(),blend*.68*Math.hypot(bx,by));
  }
  p.y+=blend*(hip.y-gy/114-p.y)*.55;
  dir.normalize();
  P['hand'+front]=p.clone().addScaledVector(dir,-.03);
  P['hand'+back]=p.clone().addScaledVector(dir,.09);
  P['pole'+front+'s']=V(h*(pull?.46:1),-.85+blend*elbow/100,.32);
  P['pole'+back+'s']=V(-h*.65,-.75-blend*elbow/100,-.4);
  B3BODY.solve(f,P);
  // Project both grips as one rigid pair into the arms' common reach.
  for(let j=0;j<4;j++)for(const k of ['L','R']){
    const d=f['sh'+k].getWorldPosition(V()).sub(P['hand'+k]);
    if(d.length()>.548){
      d.multiplyScalar(1-.548/d.length());
      p.add(d);P.handL.add(d);P.handR.add(d);
    }
  }
  B3BODY.solve(f,P);
  BAT3D.placeBat(s.bat,p,dir);
}
function checkHybrid(gear){
  B3BODY.init(T);
  BAT3D.bind(T,{});
  const blade=BAT3D.gearParts(gear).bat_blade;
  let failed=false;
  for(const key of Object.keys(studyTracks))for(let i=0;i<3;i++){
    const s=setupHybrid(key,false,i),f=s.figs.bat;
    hybridPose(s,0);
    checkImpact(s,blade);
    let contact=0,grip=0,pen=0,rot=0,speed=0,helmet=1,plant=0;
    let prev,hand,foot;
    const front=s.d.hand>0?'L':'R';
    for(const fps of [25,30,60,120,240]){
      prev=hand=foot=null;
      for(let j=Math.ceil(-.76*fps);j<=.48*fps;j++){
        const t=j/fps;
        hybridPose(s,t);
        const pos=k=>f[k].getWorldPosition(V());
        const p=s.bat.position,dir=V(0,-1,0).applyQuaternion(s.bat.quaternion);
        if(!j)contact=p.distanceTo(s.anchor)+dir.distanceTo(s.down);
        for(const k of ['L','R'])grip=Math.max(grip,pos('h'+k).distanceTo(s.bat.localToWorld(V(0,k===front?.03:-.09,0))));
        if(t>=-.12){
          foot??=pos('ankle'+front);
          plant=Math.max(plant,foot.distanceTo(pos('ankle'+front)));
        }
        const head=pos('head');
        helmet=Math.min(helmet,new T.Line3(p,s.bat.localToWorld(V(0,-.75,0))).closestPointToPoint(head,true,V()).distanceTo(head));
        const overlap=BAT3D.bladeClear(p,dir,f).pen;
        pen=Math.max(pen,overlap);
        if(prev)rot=Math.max(rot,prev.angleTo(s.bat.quaternion)*fps);
        const elbows=[pos('elL'),pos('elR')];
        if(hand)speed=Math.max(speed,...elbows.map((v,k)=>v.distanceTo(hand[k])*fps));
        hand=elbows;prev=s.bat.quaternion.clone();
      }
    }
    const stats={contact,grip,plant,pen,helmet,rot,speed};
    console.log(key,fixtures[key][i],Object.entries(stats).map(([k,v])=>k+'='+v.toFixed(4)).join(' '));
    if(!Object.values(stats).every(Number.isFinite)||contact>1e-6||grip>.005||
       plant>.002||pen>.002||helmet<.17||rot>40||speed>12)failed=true;
  }
  if(failed)throw Error('Hybrid pose validation failed');
}
