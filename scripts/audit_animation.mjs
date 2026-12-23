// Offline diagnostic for the production animation functions. Run with Node 24:
// node scripts/audit_animation.mjs
// Runs procedural bowling first, then checks the optional pack if installed.
// No browser, GPU, server, or changes to a match are required.
import fs from 'node:fs';
import vm from 'node:vm';
import * as T from '../webui/vendor/three/three.module.js';

const read = file => fs.readFileSync(new URL('../webui/' + file, import.meta.url), 'utf8');
const context = vm.createContext({location:{search:''}, console, TextDecoder});
for (const file of ['ballphys', 'hawkeye_data', 'hawkeye', 'b3shots', 'b3capture', 'b3ball', 'b3paint', 'b3body', 'b3flow'])
  vm.runInContext(read(file + '.js'), context, {filename:file + '.js'});
// Expose the internal pose routines only in this in-memory copy.
const src = read('bat3d.js');
const end = src.lastIndexOf('  return {supported,');
if (end < 0) throw new Error('Update the audit for the new BAT3D module layout');
const {B3BODY:B, B3BALL:A, BP, B3SHOT:shots, BAT3D:game} = vm.runInContext(
  src.slice(0,end) + 'return {bind(three,state){T=three; S=state;}, played, batPose, move, ballInHand, keeperPose, throwOrigin, bladeClear, placeBall, placeBat, gearParts};})();' +
  '({B3BODY, B3BALL, BP, B3SHOT, BAT3D})',context,{filename:'bat3d.js'});
B.init(T);
const clips = JSON.parse(read('b3moves.json'));
B.moves(clips, null);
const v = (...x) => new T.Vector3(...x);
const pos = node => node.getWorldPosition(v());
const cm = (a,b) => a.distanceTo(b)*100;
const round = x => +x.toFixed(3);
const stats = values => {
  if (!values.length || !values.every(Number.isFinite)) throw Error('Missing or invalid measurement');
  values.sort((a,b) => a-b);
  return [0.5, 0.95, 1].map(p => round(values[Math.ceil(p * values.length)-1]));
};
game.bind(T,{});
const bytes = fs.readFileSync(new URL('../webui/b3gear.bin', import.meta.url));
const blade = game.gearParts(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)).bat_blade;
function meshDistance(bat,world) {
  const local = bat.worldToLocal(world.clone()), tri = new T.Triangle(), p = v();
  let min = Infinity;
  const index = blade.index.array, points = blade.attributes.position;
  for(let i=0; i<index.length; i+=3) {
    tri.a.fromBufferAttribute(points,index[i]);
    tri.b.fromBufferAttribute(points,index[i+1]);
    tri.c.fromBufferAttribute(points,index[i+2]);
    tri.closestPointToPoint(local,p);
    min = Math.min(min,p.distanceTo(local));
  }
  return min;
}
const report = {clips:Object.keys(clips.moves), percentiles:['median','p95','max']};

// Compare limits either side of phase boundaries. A 20 microsecond interval
// separates a discontinuity from ordinary high velocity.
function bowl(spin, arm, hz, y) {
  const f = B.rig(), K = B.KIND[spin ? 'spin' : 'pace'];
  const D = {rel:v(.3*arm, y, -BP.PITCH_LEN + BP.CREASE + .5),
    spin, arm, fast:!spin, wrist:false, crease:-BP.PITCH_LEN + BP.CREASE};
  B.fitBowler(f,D);
  D.runup = B.runupTime(D);
  const hand = arm > 0 ? f.hR : f.hL;
  const joints = [f.ankleL,f.ankleR,hand,f.head,f.pelvis];
  const sample = (t,dt) => {
    B.bowl(f,t,D,dt);
    return joints.map(pos);
  };
  const boundary = t => {
    const before = sample(t-.00001,0);
    return sample(t+.00001,0).map((p,i)=>round(cm(p,before[i])));
  };
  sample(-D.runup,0);
  for(let i=1; -D.runup+i/hz<K.tB; i++) sample(-D.runup+i/hz,1/hz);
  const bound=boundary(K.tB), back=boundary(K.tBF);
  // Sample the planted front ankle from front-foot contact through release.
  const front = arm>0 ? 0 : 1;
  const planted=sample(K.tFF,0)[front];
  let drift=0;
  for(let i=1;i<=12;i++)
    drift=Math.max(drift,cm(planted,sample(K.tFF*(1-i/12),0)[front]));
  // One-sided differences in the 5 ms either side of release.
  const before=sample(-.005,0)[2], at=sample(0,0)[2];
  const release=round(cm(pos(hand),D.rel));
  const after=sample(.005,0)[2];
  const follow=boundary(.2);
  return {spin,arm,hz,y,bound,back,release,follow,drift,
    incoming:before.distanceTo(at)/.005,outgoing:after.distanceTo(at)/.005};
}
const bowls = [];
for(const spin of [false,true]) for(const arm of [-1,1]) for(const hz of [30,60,120])
  for(const y of spin ? [1.8,1.95] : [1.9,2.12]) bowls.push(bowl(spin,arm,hz,y));
report.bowling = {n:bowls.length, releaseCm:stats(bowls.map(x=>x.release))};
for(const spin of [false,true]) {
  const xs=bowls.filter(x=>x.spin===spin);
  report.bowling[spin?'spin':'pace']={
    frontAnkleDriftCm:stats(xs.map(x=>x.drift)),
    handSpeedBeforeMps:stats(xs.map(x=>x.incoming)),
    handSpeedAfterMps:stats(xs.map(x=>x.outgoing))};
}
for (const key of ['bound','back','follow'])
  report.bowling[key]=Object.fromEntries(['maxAnkleCm','handCm','headCm','pelvisCm'].map((name,i) =>
    [name,stats(bowls.map(x=>i ? x[key][i+1] : Math.max(...x[key].slice(0,2))))]));

if(fs.existsSync(new URL('../webui/b3bowl.json',import.meta.url))) {
  B.moves(clips,JSON.parse(read('b3bowl.json')));
  report.pack=[];
  for(const arm of [1,-1]) for(const [spin,wrist,fast] of [[false,false,true],[false,false,false],[true,false,false],[true,true,false]]) {
    const f=B.rig(), D={arm,spin,wrist,fast,crease:-18.9,rel:v(.4,spin?1.9:2,-18.4)};
    B.fitBowler(f,D);
    const sample=t=>{B.bowl(f,t,D,0);return pos(arm>0?f.hR:f.hL)};
    const hand=sample(0), state={bowlD:D,ballM:new T.Group(),ballSh:{position:v(),material:{}},
      d:{path:[{w:[0,0,0]}]}};
    game.bind(T,state);
    game.placeBall(D.rel.toArray(),0);
    const handoff=cm(hand,state.ballM.position);
    const flight=D.rel.clone().add(v(0,-.1,2));
    game.placeBall(flight.toArray(),.08);
    report.pack.push({name:D.move,handoffCm:round(handoff),flightErrorCm:round(cm(flight,state.ballM.position)),
      beforeMps:round(hand.distanceTo(sample(-.005))*200),afterMps:round(hand.distanceTo(sample(.005))*200)});
  }
  B.moves(clips);
}

// Drive a long pursuit through the real move routine at different frame
// rates. Include the sprint loop seam and the final deceleration.
function chase(hz){
  const f=B.rig(),S={figs:{},ballM:{position:v(0,.04,20)}};
  game.bind(T,S);
  const m={f,from:v(),to:v(0,0,19.5),t0:0,prof:BP.FIELDER,look:'ball',pickT:3.6,pickLow:true};
  let prev,peak=0;
  const samples=[];
  for(let i=0;i<=hz*3.6;i++) {
    S.postT=i/hz;
    game.move(m,1/hz);
    const joints=[f.pelvis,f.head,f.hL,f.hR,f.ankleL,f.ankleR].map(pos);
    if(prev) peak=Math.max(peak,...joints.map((p,j)=>p.distanceTo(prev[j])*hz));
    if(i%(hz/10)===0) samples.push(...joints);
    prev=joints;
  }
  return {samples,peak,captured:!!f.startPose && !!f.fieldPose};
}
const chases=[30,60,120].map(chase);
report.pursuit={captured:chases.every(c=>c.captured),peakJointMps:stats(chases.map(c=>c.peak)),
  frameRateGapCm:stats(chases.flatMap(c=>c.samples.map((p,i)=>cm(p,chases[0].samples[i]))))};

// Standard ground pickup. Stop where fieldIt() would stop a 4 m chase.
// Compare the planned release from fieldIt() with the live solved hand.
function pickup(dive) {
  const f = B.rig(), t=1.5, delay=dive ? .85 : .35;
  const S = {figs:{},ballM:{position:v(0,.04,0)}};
  game.bind(T,S);
  const m = {f,from:v(0,0,-4),to:v(0,0,dive ? -1.7 : -.5), t0:0,
    prof:BP.FIELDER, look:'ball',pickLow:true,pickT:t,throwT:t+delay,aim:v(0,0,15),
    dive:dive ? {t:t-.22,up:t+delay-.4} : null};
  const origin=game.throwOrigin(m.to,m.aim,f.g.scale);
  m.target=v(0,.04,0);
  let last, pelvisStep=0, pelvisTime, prevHand, pickupGap, jump;
  for (let i=0; i<=Math.round((t+delay)*120); ++i) {
    const now=S.postT=i/120;
    if(now>t) S.ballM.position.copy(m.target).lerp(origin,Math.min(1,(now-t)/.08));
    game.move(m,1/120);
    const hand=pos(f.hR);
    if(i===180) pickupGap=cm(hand,v(0,.04,0));
    const pelvis=pos(f.pelvis);
    if(last && now>=t && cm(pelvis,last)>pelvisStep) {pelvisStep=cm(pelvis,last);pelvisTime=now-t;}
    if(i===Math.round((t+delay)*120)) jump=cm(prevHand,origin);
    last=pelvis;
    prevHand=hand;
  }
  return {dive,pickupGapCm:round(pickupGap),lastHeldToThrowCm:round(jump),
    releaseHandGapCm:round(cm(prevHand,origin)),largestPelvisStepCm:round(pelvisStep),
    pelvisStepAfterPickupS:round(pelvisTime)};
}
report.fielding=[pickup(false),pickup(true)];

// Isolate the last metres of a catch as planned by caught_fielder. A ball
// descending to 1.4 m, with either ample time or only 200 ms to spare.
function catchPose(dive) {
  const f=B.rig(), ball=v(0,1.4,0), S={figs:{},ballM:{position:ball}};
  game.bind(T,S);
  const t=BP.runTime(4,BP.FIELDER)+(dive ? .2 : .55);
  const m={f,from:v(0,0,-4),to:v(0,0,dive?-1.5:-.25),t0:0,
    prof:BP.FIELDER,look:'ball',catchT:t,dive:dive?{t:t-.25,up:t+.9}:null};
  const n=Math.ceil(120*t);
  for(let i=0;i<=n;i++) {
    S.postT=t*i/n;
    ball.y=1.4+Math.min(.6,t-S.postT)*4;
    game.move(m,t/n);
  }
  return {dive,catchHeightM:ball.y,nearestHandCm:round(Math.min(cm(pos(f.hR),ball),cm(pos(f.hL),ball))),
    handsMidpointCm:round(cm(pos(f.hR).lerp(pos(f.hL),.5),ball))};
}
report.catches=[catchPose(false),catchPose(true)];
// Full receives, including the first frame after possession and the get-up.

// The same keeper handoff is used by live play and replay.
function keepTest(x,y,stump,scale) {
  const f=B.rig(),ball=v(x,y,.6),S={figs:{keep:f},keeper:v(0,.6,.6),d:{spin:stump},ballM:{position:ball,rotation:v()},ballSh:{position:v(),material:{}}};
  game.bind(T,S);
  f.g.rotation.y=Math.PI; f.g.scale.setScalar(scale);
  const P={moves:[],wk:true,gloves:{p:ball.toArray(),t:.4,start:0,travel:.4,dive:Math.abs(x)>1}};
  if(stump)P.breakT=.59;
  let gap,breakGap,prev,peak=0,low=Infinity;
  const dive=P.gloves.dive, joints=[f.kneeL,f.kneeR,f.ankleL,f.ankleR,f.pelvis,f.hL,f.hR];
  let speed=0, floor=Infinity, last, pose;
  const sample=()=>joints.map(pos);
  for(let i=-40;i<=190;i++){
    S.postT=(40+i)/100;
    ball.fromArray(P.gloves.p);
    game.keeperPose(f,P,ball);game.ballInHand(P);
    if(dive && i>=20){
      const now=sample();
      if(last)speed=Math.max(speed,...now.map((p,j)=>cm(p,last[j])));
      floor=Math.min(floor,...now.slice(0,4).map(p=>p.y));
      if(i===72)pose=now;
      last=now;
    }
    if(i===0)gap=cm(ball,v(x,y,.6));
    if(stump&&i===19)breakGap=cm(ball,v(0,.71,.025));
    if(i>=0){
      low=Math.min(low,ball.y);
      if(prev)peak=Math.max(peak,cm(prev,ball));
      prev=ball.clone();
    }
  }
  if(dive){
    S.postT=1.12;
    ball.fromArray(P.gloves.p);
    game.keeperPose(f,P,ball);
    const seek=Math.max(...sample().map((p,i)=>cm(p,pose[i])));
    report.recoveries.push({x,scale,peakMps:round(speed),minHeight:round(floor),seekCm:round(seek)});
  }
  return [x,y,scale,round(gap),round(breakGap||0),round(peak),round(low)];
}
report.recoveries=[];
report.keeping=[.94,1.06].flatMap(s=>[[0,.04,false],[.3,1.06,false],[-1.46,.68,false],[1.46,.68,false],[.35,.28,true]].map(a=>keepTest(...a,s)));
report.returns=[6,18,40].flatMap(distance=>[.35,1].map(delay=>{
  const f=B.rig(), S={figs:{},ballM:{position:v(0,.04,.5)}};
  game.bind(T,S);
  const m={f,from:v(0,0,-4),to:v(),t0:0,prof:BP.FIELDER,look:'ball',pickT:1.5,pickLow:true,target:v(0,.04,.5),throwT:1.5+delay,aim:v(distance,0,0)};
  const origin=game.throwOrigin(m.to,m.aim,f.g.scale,f);
  let gap,prev,peak=0,at=0,last;
  for(let i=-100;i<=60;i++){
    S.postT=m.throwT+i/100;
    game.move(m,.01);
    const hand=pos(f.hR);
    if(!i)gap=cm(hand,origin);
    if(prev&&cm(hand,prev)>peak){peak=cm(hand,prev);at=i}
    prev=hand;
  }
  return [distance,delay,round(gap),round(peak),at,round(origin.y)];
}));

function fieldEvent(kind, scale=1, hz=120) {
  const f=B.rig(), t=1.8, dive=kind.startsWith('dive'), pick=kind==='barrier'||kind==='scoop'||kind==='diveStop';
  const single=kind==='diveL'?'L':kind==='diveR'?'R':null;
  const y=pick?.04:kind==='high'?1.81*scale:1.4;
  const target=v(0,y,0), ball=target.clone(), S={figs:{},ballM:{position:ball,rotation:v()},ballSh:{position:v(),material:{}}};
  game.bind(T,S);
  f.g.scale.setScalar(scale);
  const delay=dive?.85:kind==='barrier'?1:.35;
  const m={f,from:v(0,0,-6),to:v(0,0,-(dive?(pick?1.7:1.5):pick?.5:.25)),t0:0,
    prof:BP.FIELDER,look:'ball',yaw0:1.6,target,single,barrier:kind==='barrier',
    ...(pick?{pickT:t,pickLow:true,throwT:t+delay,aim:v(3,0,-12)}:{catchT:t}),
    dive:dive?{t:t-(pick?.22:.25),up:t+(pick?delay-.4:.9)}:null};
  let gap,peak=0,at=0,prev,air=0,minY=Infinity,step=0,prevHip,boots,bootPeak=0;
  for(let i=-Math.round(t*hz);i<=Math.round((pick?delay:1.4)*hz);i++){
    const u=i/hz;S.postT=t+u;
    ball.copy(target);if(u<0){ball.y-=pick?0:u*3;ball.z-=u*6}
    game.move(m,1/hz);
    game.ballInHand({moves:[m]});
    if(!i)gap=cm(ball,target);
    if(i>=0&&(!pick||u<delay)){
      minY=Math.min(minY,ball.y);
      air=Math.max(air,Math.min(cm(ball,pos(f.hL)),cm(ball,pos(f.hR))));
      if(prev&&cm(prev,ball)>peak){peak=cm(prev,ball);at=u}
      if(prevHip)step=Math.max(step,cm(prevHip,pos(f.pelvis)));
      if (dive && u>=.16){
        const feet=[pos(f.ankleL),pos(f.ankleR)];
        if(boots)bootPeak=Math.max(bootPeak,...feet.map((p,j)=>p.distanceTo(boots[j])*hz));
        boots=feet;
      }
      prev=ball.clone();prevHip=pos(f.pelvis);
    }
  }
  return {kind,scale,bootPeak:round(bootPeak),gap:round(gap),peak:round(peak),at:round(at),air:round(air),minY:round(minY),step:round(step)};
}
report.receives=['high','cup','barrier','scoop','diveStop','diveL','diveR','diveCup'].flatMap(k=>[.94,1,1.06].map(s=>fieldEvent(k,s)));


// On-time strokes on a deterministic mix of seeds. Compare the final pose
// with the intended grip and the blade location computed by strike().
// Sample the logical rig, before applying the skinned mesh.
function batCase(i, hand, spin) {
  const q={match_key:'audit'+i,id:i+1,over:8,ball:1+i%6,phase:'middle',
    bowler:{name:'B',kind:spin?'right arm off spin':'right arm fast',arm:'right',
      control:1,p_wide:.03,p_nb:.004,spell:0},
    striker:{hand,sr:130,settled:.5},state:{format:'t20',innings:1,venue:'V'}};
  const d = A.makeDelivery(q), h=d.hand;
  const f=B.rig(),base=v(-.42*h,0,-1.05);
  f.g.position.copy(base); f.g.rotation.y=h*Math.PI/2;
  const S={d,q,st:'flight',bat0:base,figs:{bat:f,bowl:B.rig()},bat:new T.Group(),
    ballM:{visible:true,position:v()},wrap:{querySelector:()=>({})},t0:0};
  game.bind(T,S);
  const intent=['ground','loft','block'][i%3], t=d.tc-A.LEAD;
  const point = x => v(0,-x,0).applyQuaternion(S.bat.quaternion).add(S.bat.position);
  function pose(time) {
    S.simT=time;
    S.st=time>=S.tcEff?'post':'flight'; S.postT=time-S.tcEff;
    S.ballM.position.set(...BP.at(d.path,time).p);
    game.batPose();
    return point(.59);
  }
  pose(t);
  game.played({intent, angle:d.ideal, at:t*1000});
  if(S.shot.contact!=='middle') return null;
  const {stroke}=S.shot;
  function swing(replay) {
    S.rp=replay; S.roomAt=undefined;
    const duration=replay ? (shots.S[stroke]?.ds || .28) : S.tcEff-t;
    const n=Math.ceil(duration*120);
    let prev,peak=0;
    for(let j=0;j<=n;j++) {
      const next=pose(S.tcEff-duration*(1-j/n));
      if(prev) peak=Math.max(peak,prev.distanceTo(next)*n/duration);
      prev=next;
    }
    const grip=Math.max(cm(pos(h>0?f.hL:f.hR),point(-.03)),cm(pos(h>0?f.hR:f.hL),point(.09)));
    const target=S.shot.hit.at.clone().addScaledVector(S.shot.hit.dir,.59);
    const dist=meshDistance(S.bat,v(...S.contact.p));
    const intended=new T.Group();
    game.placeBat(intended,S.shot.hit.at,S.shot.hit.dir);
    const initial=meshDistance(intended,v(...S.contact.p));
    const pen=game.bladeClear(S.bat.position,v(0,-1,0).applyQuaternion(S.bat.quaternion)).pen*100;
    return {peak,grip,dist,initial,pen,clearanceShift:cm(prev,target),ankle:pos(h>0?f.ankleL:f.ankleR)};
  }
  const live=swing(false), replay=swing(true);
  return {i,hand,spin,intent,stroke,live,replay,frontGap:cm(live.ankle,replay.ankle)};
}
const cases=[];
for(const hand of ['left','right']) for(const spin of [false,true])
  for(let i=0;i<36;i++) {
    const c=batCase(i,hand,spin);
    if(c) cases.push(c);
  }
report.batting={attempts:144,middles:cases.length,profiles:Object.keys(shots.S).length,
  sampled:[...new Set(cases.map(c=>c.stroke))],frontAnkleLiveReplayCm:stats(cases.map(c=>c.frontGap))};
for(const mode of ['live','replay'])
  report.batting[mode]={peakBladeMetresPerSec:stats(cases.map(c=>c[mode].peak)),
    gripGapCm:stats(cases.map(c=>c[mode].grip)),
    bodyOverlapCm:stats(cases.map(c=>c[mode].pen)),
    initialGapShownCm:stats(cases.map(c=>100*Math.max(0,c[mode].initial-1.9*BP.RADIUS))),
    initialAbove5cm:cases.filter(c=>c[mode].initial-1.9*BP.RADIUS>.05).length,
    above5cm:cases.filter(c=>c[mode].dist-1.9*BP.RADIUS>.05).length,
    meshGapShownCm:stats(cases.map(c=>100*Math.max(0,c[mode].dist-1.9*BP.RADIUS))),
    meshGapPhysicalCm:stats(cases.map(c=>100*Math.max(0,c[mode].dist-BP.RADIUS))),
    surfaceErrorCm:stats(cases.map(c=>100*Math.abs(c[mode].dist-BP.RADIUS))),
    bladeCorrectionCm:stats(cases.map(c=>c[mode].clearanceShift))};
report.outliers = cases.slice().sort((a,b)=>b.live.dist-a.live.dist).slice(0,4)
  .map(c=>({seed:c.i,hand:c.hand,spin:c.spin,stroke:c.stroke,shownGapCm:round(100*(c.live.dist-1.9*BP.RADIUS))}));

report.groups={};
for(const group of ['left','right','ground','block','loft','spin','pace']) {
  const xs=cases.filter(c=>[c.hand,c.intent,c.spin?'spin':'pace'].includes(group));
  report.groups[group]={n:xs.length,above5cm:xs.filter(c=>c.live.dist-1.9*BP.RADIUS>.05).length,
    liveGripOver5:xs.filter(c=>c.live.grip>5).length};
}

// The keeper's leather, web and fingertips share these skeleton bones.
const modelBytes=fs.readFileSync(new URL('../webui/b3model.bin',import.meta.url));
B.model(modelBytes.buffer.slice(modelBytes.byteOffset,modelBytes.byteOffset+modelBytes.byteLength));
const keeper=B.rig();
B.dress(keeper,{skin:new T.MeshStandardMaterial()});
const digits=keeper.body.bones.filter(b=>/^(thumb|index|middle|ring|pinky)_0[123]_[lr]$/.test(b.name));
function poseGlove(close) {
  B.keeperHands(keeper,1,close,1.05);
  B.wear(keeper);
  return digits.map(b=>b.quaternion.clone());
}
const openGlove=poseGlove(0), caughtGlove=poseGlove(1), rewindGlove=poseGlove(0);
const gloveMotion={moving:digits.filter((b,i)=>openGlove[i].angleTo(caughtGlove[i])>.035).length,
  rewind:rewindGlove.every((q,i)=>q.equals(openGlove[i]))};

report.gloveMotion=gloveMotion;
console.log(JSON.stringify(report,null,2));
