// Use the production batPose in both panels. Before a live input the batter
// has the delivery but no shot, even when scrubbing backwards from impact.
function livePose(s,t,baseline=false,replay=false){
  s.disableCapture=baseline;s.rp=replay;
  const shot=s.shot,ptr=s.ptrT;
  if(!replay&&s.tcEff+t<shot.t){
    s.shot=null;
    if(s.tcEff+t<ptr)s.ptrT=undefined;
  }
  try{
    if(!replay&&s.tcEff+t<0){
      BAT3D.bind(T,s);
      s.st='runup';s.runup=3;s.realT=s.runup+s.tcEff+t;
      s.figs.bowl.g.position.set(0,0,-19);
      s.ballM.visible=false;BAT3D.batPose();s.ballM.visible=true;
    }else original(s,t);
  }finally{s.shot=shot;s.ptrT=ptr}
}

function checkLive(gear){
  B3BODY.init(T); BAT3D.bind(T,{});
  const blade=BAT3D.gearParts(gear).bat_blade;
  checkPickup();
  for(const key of ['cover','glance','fwdDef']){
    const [seed,intent,angle]=fixtures[key];
    const clip=B3CAPTURE[key];
    if(clip.frames.length!==32||clip.frames.some(r=>r.length!==14||!r.every(Number.isFinite)))
      throw Error('Invalid motion '+key);
    for(const replay of [false,true]){
      const stats={pen:0,hand:0,rotation:0,gripSpeed:0,toe:9,helmet:9};
      for(const fps of [25,30,60,120,240]){
        const s=delivery(seed,false,'right',intent,angle),f=s.figs.bat;
        if(s.shot.stroke!==key||s.shot.contact!=='middle')throw Error(key);
        let prev,grip;
        for(let i=Math.ceil(-.76*fps);i<=1.3*fps;i++){
          livePose(s,i/fps,false,replay);
          const q=s.bat.quaternion,dir=V(0,-1,0).applyQuaternion(q);
          const toe=s.bat.localToWorld(V(0,-.75,0));
          stats.toe=Math.min(stats.toe,toe.y);
          const head=f.head.getWorldPosition(V());
          stats.helmet=Math.min(stats.helmet,new T.Line3(s.bat.position,toe).closestPointToPoint(head,true,V()).distanceTo(head));
          stats.pen=Math.max(stats.pen,BAT3D.bladeClear(s.bat.position,dir,f).pen);
          for(const k of ['L','R']){
            const target=s.bat.localToWorld(V(0,k==='L'?.03:-.09,0));
            const gap=target.distanceTo(f['h'+k].getWorldPosition(V()));
            if(key==='cover' && k==='R' && i/fps>.49){
              if(!Number.isFinite(gap)||gap>.9||(i/fps>1.05&&gap<.25))
                throw Error('Invalid cover drive release');
            } else stats.hand=Math.max(stats.hand,gap);
          }
          if(prev){
            stats.rotation=Math.max(stats.rotation,prev.angleTo(q)*fps);
            stats.gripSpeed=Math.max(stats.gripSpeed,grip.distanceTo(s.bat.position)*fps);
          }
          if(!i&&fps===60)checkImpact(s,blade);
          prev=q.clone();grip=s.bat.position.clone();
        }
      }
      console.log(key,replay?'replay':'live',Object.entries(stats).map(([k,v])=>k+'='+v.toFixed(4)).join(' '));
      if(!Object.values(stats).every(Number.isFinite)||stats.pen>.002||stats.hand>.005||
        stats.rotation>40||stats.gripSpeed>15||stats.toe<0||stats.helmet<.17)throw Error('Invalid pose '+key);
    }
  }
  checkDeliveries();
}

// At release the toe must still be below the grip. Sample against time to
// arrival so slower deliveries cannot reach the top early and freeze there.
function checkPickup(){
  for(const hand of ['left','right']){
    for(const seed of [2,50,51]){
      const s=delivery(seed,false,hand);
      const elevation=t=>{
        livePose(s,t);
        const d=V(0,-1,0).applyQuaternion(s.bat.quaternion);
        return Math.asin(T.MathUtils.clamp(d.y,-1,1))*180/Math.PI;
      };
      const low=elevation(-s.tcEff);
      // A compact defence starts down earlier than a drive. Measure
      // the actual apex instead of assuming it is always at -160 ms.
      let high=-Infinity, peak;
      for(let j=-42;j<=-14;j++){
        const a=elevation(j/120);
        if(a>high){high=a;peak=V(0,-1,0).applyQuaternion(s.bat.quaternion);}
      }
      if(!(low < -40 && high > 30 && high < 75 && peak.z > 0 && peak.x*s.d.hand > 0))
        throw Error('Backlift direction or timing changed: '+[hand,seed,low,high]);
      if(seed===50)console.log(hand,'guard to backlift (degrees)',low.toFixed(1),high.toFixed(1));
    }
  }
}

function checkDeliveries(){
  for(const key of ['cover','glance','fwdDef']){
    const [,intent,angle]=fixtures[key];
    for(const hand of ['left','right']){
      let n=0,pen=0,gap=0,head=9,rot=0,off=0;
      for(let seed=0;seed<85;seed++){
        const s=delivery(seed,false,hand,intent,angle),f=s.figs.bat;
        if(s.shot.stroke!==key||!BAT3D.captureFor(s.shot))continue;
        n++;
        for(const change of [{contact:'edge'},{contact:'miss'},{intent:'loft'},{fw:{kind:'out'}}]){
          if(BAT3D.captureFor({...s.shot,...change}))throw Error('Missing fallback');
        }
        livePose(s,0,true);
        const old=s.bat.position.clone(),axis=s.bat.quaternion.clone();
        for(const replay of [false,true]){
          let prev;
          for(let j=-32;j<=38;j++){
            livePose(s,j/60,false,replay);
            const q=s.bat.quaternion,dir=V(0,-1,0).applyQuaternion(q);
            if(!j)off=Math.max(off,old.distanceTo(s.bat.position),axis.angleTo(q));
            const line=new T.Line3(s.bat.position,s.bat.localToWorld(V(0,-.75,0)));
            const p=f.head.getWorldPosition(V());
            head=Math.min(head,line.closestPointToPoint(p,true,V()).distanceTo(p));
            pen=Math.max(pen,BAT3D.bladeClear(s.bat.position,dir,f).pen);
            for(const k of ['L','R']){
              const top=(hand==='right')===(k==='L');
              if(!top && key==='cover' && j/60>.49)continue;
              gap=Math.max(gap,s.bat.localToWorld(V(0,top?.03:-.09,0)).distanceTo(f['h'+k].getWorldPosition(V())));
            }
            if(prev)rot=Math.max(rot,prev.angleTo(q)*60);
            prev=q.clone();
          }
        }
      }
      console.log(key,hand,n,'overlap, grip, head, angular speed, impact change',
        [pen,gap,head,rot,off].map(x=>x.toFixed(4)).join(' '));
      if(!n||![pen,gap,head,rot,off].every(Number.isFinite)||off>1e-5||
        pen>.005||gap>.005||head<.17||rot>40)throw Error('Delivery regression');
    }
  }
}
