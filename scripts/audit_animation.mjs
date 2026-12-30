// Offline diagnostic for the production animation functions. Run with Node 24:
// node scripts/audit_animation.mjs
// Runs procedural bowling first, then checks the optional pack if installed.
// No browser, GPU, server, or changes to a match are required.
import fs from 'node:fs';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import * as T from '../webui/vendor/three/three.module.js';

const read = file => fs.readFileSync(new URL('../webui/' + file, import.meta.url), 'utf8');
const context = vm.createContext({location:{search:''}, console, TextDecoder});
for (const file of ['ballphys', 'hawkeye_data', 'hawkeye', 'b3shots', 'b3capture', 'b3ball', 'b3paint', 'b3body', 'b3flow'])
  vm.runInContext(read(file + '.js'), context, {filename:file + '.js'});
// Expose the internal pose routines only in this in-memory copy.
const baseline = process.argv[2]==='--baseline' ? process.argv[3] : null;
const src = baseline ? execFileSync('git',['show',`${baseline}:webui/bat3d.js`],{encoding:'utf8'}) : read('bat3d.js');
const end = src.lastIndexOf('  return {supported,');
if (end < 0) throw new Error('Update the audit for the new BAT3D module layout');
const {B3BODY:B, B3BALL:A, BP, B3SHOT:shots, BAT3D:game} = vm.runInContext(
  src.slice(0,end) + 'return {bind(three,state){T=three; S=state;}, keeperGather, followShot:typeof followShot==="function"?followShot:null, played, batPose, placeNsBat, move, ballInHand, keeperPose, people, fitPad, fieldRead:typeof fieldRead===\'function\'?fieldRead:null, appeal, partnerBeat:typeof partnerBeat===\'function\'?partnerBeat:null, boundaryBeat:typeof boundaryBeat===\'function\'?boundaryBeat:null, matchReactions:typeof matchReactions===\'function\'?matchReactions:null, diveTiming, boundarySlide:typeof boundarySlide===\'function\'?boundarySlide:null, throwOrigin, bladeClear, placeBall, placeBat, gearParts};})();' +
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
const gearParts = game.gearParts(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
const blade = gearParts.bat_blade;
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

if (game.followShot) {
  const bowler=B.rig();
  const reaction=(t,spin=false)=>{
    B.stand(bowler,{look:v(0,1,8)});
    const head=bowler.head.quaternion.clone(), spine=bowler.spine.quaternion.clone();
    game.followShot(bowler,v(9,.6,6),t,spin);
    return [round(head.angleTo(bowler.head.quaternion)),round(spine.angleTo(bowler.spine.quaternion))];
  };
  report.followShot=[reaction(.15),reaction(.15,true),reaction(.23),reaction(.6)];
  report.keeperReturns=[-3,3,9].map(x=>{
    const keep=B.rig(), f=B.rig(), bowl=B.rig(), ns=B.rig();
    keep.g.rotation.y=Math.PI;
    f.g.position.set(x,0,7); f.g.rotation.y=Math.atan2(-x,-7);
    const P={still:true,moves:[],path:[{p:[0,.56,6],t:.32}]};
    const ballM=new T.Group(), skip=new Set([bowl,ns]);
    const state={st:'post',post:P,d:{tc:.6,_keep:{x:0}},keeper:v(0,0,6),runup:3,
      figs:{keep,bowl,ns,ump:B.rig()},field:[{name:'slip',fig:f,home:f.g.position.clone(),walk:v()}],
      ballM,ballSh:{position:v(),material:{}}};
    game.bind(T,state);
    const sample=t=>{
      state.postT=t;
      game.placeBall(P.path[0].p);
      game.keeperGather(P);
      game.people(0,t+.6,skip);
      game.ballInHand(P);
      return ballM.position.clone();
    };
    const skipped=sample(1.12);
    const {release,take,duration,target,from}=P.lob;
    const seam=cm(sample(release-.00001),sample(release));
    const mid=sample(release+duration/2);
    const receipt=cm(target,sample(take));
    const secured=sample(take+.25);
    const held=cm(secured,pos(f.hL).lerp(pos(f.hR),.5));
    return {duration,receipt:round(receipt),held:round(held),seam:round(seam),belowHead:round(pos(f.head).y-secured.y),
      rise:round(mid.y-(from.y+target.y)/2),seek:round(cm(skipped,sample(1.12)))};
  });
}

if (game.fieldRead) {
  const f=B.rig(), look=v(8,.45,7), delay=.17;
  f.g.rotation.y=.4;
  const sample=(post,reduce=false,index=0,wait=delay)=>{
    B.stand(f,{hands:'ready',crouch:.28,look});
    game.fieldRead(f,look,.45,index,true,post,wait,reduce);
    return {spine:f.spine.quaternion.clone(),feet:[pos(f.ankleL),pos(f.ankleR)]};
  };
  const neutral=sample(null), early=sample(delay-.01), full=sample(delay+.18), reduced=sample(delay+.18,true);
  sample(.95);
  const seek=sample(delay+.18);
  report.fieldRead={before:round(early.spine.angleTo(neutral.spine)),after:round(full.spine.angleTo(neutral.spine)),
    reduced:round(reduced.spine.angleTo(sample(null,true).spine)), stagger:round(full.spine.angleTo(sample(delay+.18,false,1,delay+.09).spine)),
    feet:round(Math.max(...full.feet.map((p,i)=>cm(p,neutral.feet[i])))),seek:round(full.spine.angleTo(seek.spine))};

  const bowl=B.rig(), keep=B.rig(), ump=B.rig(), bat=B.rig(), ns=B.rig();
  ump.g.position.set(0,0,-4);
  bat.g.position.set(.6,0,-17); ns.g.position.set(-.6,0,-1);
  bat.running={}; ns.running={};
  game.bind(T,{figs:{bowl,keep,ump,bat,ns},bowlD:{arm:1},d:{hand:1},q:{non_striker:{hand:'left'}}});
  for(const f of [bowl,keep,bat,ns]) B.stand(f);
  const before=bowl.hR.getWorldPosition(v()), lower=bowl.hL.getWorldPosition(v());
  const support=pos(bowl.ankleR);
  game.appeal({},.16);
  const lead=cm(before,pos(bowl.hR)), reply=cm(lower,pos(bowl.hL));
  const free=pos(bat.hL), grip=pos(bat.hR), nonStrikerFree=pos(ns.hR);
  game.partnerBeat({},.66);
  report.gestures={lead:round(lead),reply:round(reply),appealBoot:round(cm(support,pos(bowl.ankleR))),
    free:round(cm(free,pos(bat.hL))),partnerFree:round(cm(nonStrikerFree,pos(ns.hR))),grip:round(cm(grip,pos(bat.hR)))};
  const ring=B.rig(), chaser=B.rig();
  ring.g.position.set(54,0,-10);chaser.g.position.set(59,0,-10);
  B.stand(ring);B.stand(chaser);
  game.bind(T,{field:[{fig:ring},{fig:chaser}]});
  const palm=pos(ring.hL), chaseHand=pos(chaser.hL), boot=pos(ring.ankleR);
  game.boundaryBeat({sayT:1,moves:[{f:chaser}],path:[{t:1,p:[65,.05,-10],v:[4,0,0]}]},.46);
  Object.assign(report.gestures,{boundary:round(cm(palm,pos(ring.hL))),chaser:round(cm(chaseHand,pos(chaser.hL))),
    boundaryBoot:round(cm(boot,pos(ring.ankleR)))});
  const P={wk:true,label:'LBW',moves:[],appealT:.1,sayT:.64};
  const state={figs:{bowl,keep,ump,bat,ns},bowlD:{arm:1},d:{hand:1},ballM:{position:v(20,0,0)},field:[],post:P};
  game.bind(T,state);
  const appealAt=time=>{
    for(const f of [bowl,keep,ump,bat,ns]) B.stand(f);
    state.postT=time;game.matchReactions(P,true);
    return pos(bowl.hR);
  };
  report.gestures.decisionSeam=round(cm(appealAt(P.sayT-.00001),appealAt(P.sayT+.00001)));
  const react=(label,t,reduce=false)=>{
    state.postT=t;state.reduced=reduce;
    for(const f of [bowl,ns,ump]) B.stand(f);
    const glove=pos(ns.hL), grip=pos(ns.hR), foot=pos(bowl.ankleL);
    const play={label,sayT:0,moves:[{f:ring,pickT:0,dive:{}}]};
    game.matchReactions(play);
    return {glove:round(cm(glove,pos(ns.hL))),grip:round(cm(grip,pos(ns.hR))),
      clap:round(cm(pos(bowl.hL),pos(bowl.hR))),foot:round(cm(foot,pos(bowl.ankleL)))};
  };
  report.responses=[react('SIX',.43),react('FOUR',.43,true),react('DOT BALL',.41),react('DOT BALL',.555)];
}

const pad=gearParts.pad;
pad.computeBoundingBox();
const padPosition=pad.attributes.position;
report.battingPads=[.94,1,1.06].map(scale=>{
  const f=B.rig(), mount=new T.Group();
  f.kneeR.add(mount);f.g.scale.setScalar(scale);
  const lower=()=>{
    const m=mount.matrixWorld.elements;
    let low=Infinity;
    for(let i=0;i<padPosition.count;i++) low=Math.min(low,m[13]+m[1]*padPosition.getX(i)+m[5]*padPosition.getY(i)+m[9]*(padPosition.getZ(i)+.012));
    return low;
  };
  const p=(...x)=>v(...x).multiplyScalar(scale);
  B.batter(f,{front:'L',frontFoot:p(.13,.07,.27),backFoot:p(-.13,.07,-.32),top:p(.10,.68,.34),bot:p(.05,.59,.40),
    kneel:1,weight:.52,yawBack:-.1});
  f.g.updateMatrixWorld(true);
  const before=lower(), boots=pos(f.ankleR);
  game.fitPad(mount,padPosition,pad.boundingBox,.10);
  const after=lower(), bootDrift=cm(boots,pos(f.ankleR)), lift=mount.position.length()*scale;
  f.g.position.y=0;B.stand(f);
  game.fitPad(mount,padPosition,pad.boundingBox);
  return {scale,before:round(before),after:round(after),bootDrift:round(bootDrift),lift:round(lift),reset:round(mount.position.length())};
});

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
  const at=t=>{S.postT=t;game.move(m,0);return pos(f.ankleR);};
  const strike=m.travel.end, planted=at(strike+.005);
  let brakeDrift=0;
  for(let i=1;i<=12;i++) brakeDrift=Math.max(brakeDrift,cm(planted,at(strike+.005+i*.006)));
  return {samples,peak,brakeDrift:round(brakeDrift),captured:!!f.startPose && !!f.fieldPose};
}
const chases=[30,60,120].map(chase);
report.pursuit={captured:chases.every(c=>c.captured),peakJointMps:stats(chases.map(c=>c.peak)),
  brakeDriftCm:Math.max(...chases.map(c=>c.brakeDrift)),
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


// Verify each rigid shell against the ground and the swept forearm against
// the top roll and thigh. Sample the geometry used in the match, not a box.
function keeperClearance(scale, height, dive) {
  const f=B.rig(), ball=v(dive?1.46:.23,height,.6);
  const state={figs:{keep:f},keeper:v(0,.6,.6),d:{spin:false}};
  game.bind(T,state);
  const P={moves:[],wk:true,gloves:{p:ball.toArray(),t:.4,start:0,travel:.4,dive}};
  f.g.rotation.y=Math.PI;f.g.scale.setScalar(scale);
  const shell=gearParts.kpad.attributes.position;
  const mounts=['L','R'].map(side=>{
    const o=new T.Group();f['knee'+side].add(o);return o;
  });
  let clearance=Infinity,shin=Infinity,thigh=Infinity;
  const nearest=(a,b,c,d)=>{
    const segment=new T.Line3(c,d), pt=v(), q=v();
    let best=Infinity;
    for(let i=0;i<=20;i++){
      pt.lerpVectors(a,b,i/20);
      best=Math.min(best,pt.distanceTo(segment.closestPointToPoint(pt,true,q)));
    }
    return best;
  };
  for(let i=-15;i<=80;i++){
    state.postT=.4+i/50;
    game.keeperPose(f,P,ball);
    f.g.updateMatrixWorld(true);
    for (const [j,side] of ['L','R'].entries()) {
      const mount=mounts[j];
      game.fitPad(mount,shell);
      const e=mount.matrixWorld.elements;
      for(let n=0;n<shell.count;n++){
        const y=e[1]*shell.getX(n)+e[5]*shell.getY(n)+e[9]*(shell.getZ(n)+.012)+e[13];
        clearance=Math.min(clearance,y);
      }
      if(!dive){
        const a=pos(f['el'+side]),b=pos(f['h'+side]),k=pos(f['knee'+side]);
        shin=Math.min(shin,nearest(a,b,mount.localToWorld(v(0,.07,.042)),mount.localToWorld(v(0,-.4,.042)))/scale);
        thigh=Math.min(thigh,nearest(a,b,k,pos(f['hip'+side]))/scale);
      }
    }
  }
  return {scale,height,dive,clearance:round(clearance),shin:dive?null:round(shin),thigh:dive?null:round(thigh)};
}
report.clearance=[.94,1,1.06].flatMap(s=>[.04,.09,.28,.55,.68].map(h=>keeperClearance(s,h,h===.68)));

report.diveTiming=[v(0,.9,7),v(3,.9,-14),v(37,.9,18),v(0,.9,-42),v(0,.9,26)].map(aim=>{
  const f=B.rig(), t=1.8, from=v(0,0,-6), target=v(0,.04,0), to=v(0,0,-1.7);
  const state={figs:{},ballM:{position:target.clone(),scale:v(1,1,1),rotation:v()},ballSh:{position:v(),material:{}}};
  game.bind(T,state);
  const {delay,rise}=game.diveTiming(from,target,aim);
  const m={f,from,to,t0:0,prof:BP.FIELDER,look:'ball',target,pickT:t,pickLow:true,
    throwT:t+delay,aim,dive:{t:t-.22,up:t+rise-.35}};
  const origin=game.throwOrigin(to,aim,f.g.scale,f);
  let peak=0,last,hips=0;
  for(let i=0;i<=Math.ceil(delay*120);i++){
    const u=Math.min(i/120,delay);state.postT=t+u;
    game.move(m,1/120);game.ballInHand({moves:[m]});
    const hand=pos(f.hR);
    if(last && u<rise)peak=Math.max(peak,cm(hand,last));
    if(u<rise)hips=pos(f.pelvis).y;
    last=hand;
  }
  return {delay:round(delay),rise:round(rise),hips:round(hips),step:round(peak),releaseGap:round(cm(last,origin))};
});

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
  let gap,peak=0,at=0,prev,air=0,minY=Infinity,step=0,prevHip,boots,bootPeak=0,headAtTake;
  for(let i=-Math.round(t*hz);i<=Math.round((pick?delay:1.4)*hz);i++){
    const u=i/hz;S.postT=t+u;
    ball.copy(target);if(u<0){ball.y-=pick?0:u*3;ball.z-=u*6}
    game.move(m,1/hz);
    game.ballInHand({moves:[m]});
    if(!i){gap=cm(ball,target);headAtTake=pos(f.head).y/scale}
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
  return {kind,scale,headAtTake:round(headAtTake),bootPeak:round(bootPeak),gap:round(gap),peak:round(peak),at:round(at),air:round(air),minY:round(minY),step:round(step)};
}
report.receives=['high','cup','barrier','scoop','diveStop','diveL','diveR','diveCup'].flatMap(k=>[.94,1,1.06].map(s=>fieldEvent(k,s)));

function boundarySave(angle, scale, height) {
  const f=B.rig(), radius=BP.ROPE-1.10, out=v(Math.sin(angle),0,Math.cos(angle));
  const approach=out.clone().applyAxisAngle(v(0,1,0),angle<0?0:angle<2?-.53:.57);
  f.g.scale.setScalar(scale);
  const target=out.clone().multiplyScalar(radius).add(v(0,height,BP.CENTRE_Z));
  const home=target.clone().setY(0).addScaledVector(approach,-6);
  const pick=1.7, release=2.85, aim=v(0,.9,.6);
  const hit={t:pick,p:target.toArray()}, slide=game.boundarySlide?.(home,hit,release,false)??false;
  const to=target.clone().setY(0).addScaledVector(approach,slide?-.93:-1.7);
  const origin=game.throwOrigin(to,aim,f.g.scale,f);
  const S={figs:{},ballM:{position:target.clone()}};
  game.bind(T,S);
  const m={f,from:home,to,t0:0,prof:BP.FIELDER,look:'ball',target,pickT:pick,pickLow:true,
    dive:{slide,t:pick-(slide?.48:.36),up:release-.39},throwT:release,aim};
  const sample=t=>{
    S.postT=t; game.move(m,0);
    return [pos(f.hR),pos(f.pelvis),pos(f.ankleL),pos(f.ankleR),pos(f.kneeL),pos(f.kneeR),pos(f.hL)];
  };
  let maxRadius=0,minAnkle=1,peak=0,previous;
  const start=m.dive.t-.18;
  for(let i=0;i<=240;i++) {
    const t=start+(release-start)*i/240, points=sample(t);
    if(previous) peak=Math.max(peak,...points.map((p,j)=>p.distanceTo(previous[j])*240/(release-start)));
    previous=points;
    if (t>=pick) {
      minAnkle=Math.min(minAnkle,points[2].y,points[3].y);
      for (const p of points) if(p.y<.11) maxRadius=Math.max(maxRadius,Math.hypot(p.x,p.z-BP.CENTRE_Z));
    }
  }
  const push=sample(m.dive.t), pickup=sample(pick), ret=sample(release);
  const seek=sample(pick);
  const blocked = game.boundarySlide ? [game.boundarySlide(home,hit,release,true),
    game.boundarySlide(home,{...hit,p:target.clone().setY(.5).toArray()},release,false),
    game.boundarySlide(home,hit,pick+.4,false),
    game.boundarySlide(home,{...hit,p:target.clone().addScaledVector(out,.8).toArray()},release,false)] : [];
  return {angle,scale,height,slide,blocked,pickup:round(cm(pickup[0],target)),release:round(cm(ret[0],origin)),
    travel:round(pickup[1].clone().sub(push[1]).dot(approach)),reachHip:round(pickup[1].y),
    minAnkle:round(minAnkle),margin:round(BP.ROPE-maxRadius),peak:round(peak),
    seek:round(Math.max(...pickup.map((p,i)=>cm(p,seek[i]))))};
}
report.boundarySaves=[-.7,1.15,2.8].flatMap(angle=>[.94,1,1.06].flatMap(scale=>
  [.04,.16].map(height=>boundarySave(angle,scale,height))));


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
  if (i===0 && !spin && game.followShot) {
    const striker={...q.striker,id:2};
    const guard={...S,q:{...q,striker},st:'runup',figs:{bat:B.rig(),bowl:B.rig()},
      bat:new T.Group(),runup:3};
    guard.figs.bat.g.rotation.y=h*Math.PI/2;
    game.bind(T,guard);
    const height=realT=>{
      guard.realT=realT;
      game.batPose();
      return round(guard.bat.position.y);
    };
    report.taps ||= {};
    report.taps[hand]=[0,.18,.34,.57,.76,3].map(height);
    game.bind(T,S);
  }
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
// Both batting hands and both ends. Sample either side of the leg handoff,
// and seek back after a finish, using the same clock as match replays.
function runSample(hand,other,kind,hz) {
  const f=B.rig(), bat=new T.Group(), from=v(.5,0,-1.05),to=v(.5,0,-BP.PITCH_LEN+1.6);
  if(other){const tmp=from.clone();from.copy(to);to.copy(tmp);}
  const leg=BP.runTime(from.distanceTo(to),BP.BATTER);
  const first={f,from,to,t0:0,prof:BP.BATTER};
  const moves=[first], state={figs:{[other?'ns':'bat']:f},bat,nsBat:bat,d:{hand},
    ballM:{position:v(-5,.8,-15)},post:{moves},q:{non_striker:{hand:hand>0?'right':'left'}}};
  if(kind==='turn'){
    first.turn={t:leg,d:.2,sign:hand};
    moves.push({f,from:to,to:from,t0:leg+.2,prof:BP.BATTER,returning:first.turn});
  }
  if(kind==='out') first.runOut=leg-.2;
  f.g.position.copy(from);B.stand(f);
  game.bind(T,state);
  const sample=t=>{
    state.postT=t;
    for(const m of moves)game.move(m,1/hz);
    if(other)game.placeNsBat();else game.batPose();
    return [pos(f.pelvis),pos(f.head),pos(f.ankleL),pos(f.ankleR),
      bat.position.clone().add(v(0,-.754,0).applyQuaternion(bat.quaternion))];
  };
  let last,peak=0,minToe=1;
  for(let i=0;i<=(leg+.68)*hz;i++){
    const a=sample(i/hz);
    if(last)peak=Math.max(peak,...a.map((p,j)=>p.distanceTo(last[j])*hz));
    if(i/hz>.45)minToe=Math.min(minToe,a[4].y);
    last=a;
  }
  const at=first.runOut??leg,pose=sample(at),toe=pose[4];
  const margin=other?toe.z+BP.CREASE:-toe.z-BP.PITCH_LEN+BP.CREASE;
  const snap=sample(leg+.2-.00001),next=sample(leg+.2+.00001);
  const seam=Math.max(...snap.map((p,i)=>cm(p,next[i])));
  const seek=sample(at);
  return {hand,other,kind,hz,margin:round(margin),toe:round(toe.y),minToe:round(minToe),
    seam:round(seam),peak:round(peak),rewind:round(Math.max(...pose.map((p,i)=>cm(p,seek[i]))))};
}
report.runners=[];
for(const hand of [1,-1])for(const other of [true,false])for(const kind of ['turn','out','single'])
  for(const hz of [30,120])report.runners.push(runSample(hand,other,kind,hz));

// Follow both partners through the complete sequence, including the
// outgoing pivot's end and a wicket on the third attempted run.
function runningPair(hand, count, dismissed) {
  const figs={bat:B.rig(),ns:B.rig()}, bat=new T.Group(),nsBat=new T.Group();
  const state={figs,bat,nsBat,d:{hand},q:{non_striker:{hand:hand>0?'left':'right'}},
    ballM:{position:v(-8,.5,-10)},post:{moves:[]}};
  const moves=state.post.moves, duration=BP.runTime(BP.PITCH_LEN-2.65,BP.BATTER);
  const stride=duration+.2, arrivals=[], seams=[];
  for(const [role,f] of Object.entries(figs)) {
    const near=v(role==='bat'?.5:-.5,0,-1.05),far=v(near.x,0,-BP.PITCH_LEN+1.6);
    const start=role==='bat'?near:far,end=role==='bat'?far:near;
    f.g.position.copy(start);B.stand(f);
    let returning=null;
    for(let i=0;i<count;i++) {
      const from=i%2?end:start,to=i%2?start:end,t0=i*stride;
      const turn=i<count-1?{t:t0+duration,d:.2,sign:Math.sign(from.x)*Math.sign(to.z-from.z)}:null;
      moves.push({f,from,to,t0,prof:BP.BATTER,duration,turn,returning,
        runOut:dismissed===role&&i===count-1?t0+duration-.2:undefined});
      returning=turn;
    }
  }
  game.bind(T,state);
  const sample=t=>{
    state.postT=t;
    for(const m of moves)game.move(m,1/120);
    game.placeNsBat();game.batPose();
    return [bat,nsBat].map((b,i)=>{
      const f=i?figs.ns:figs.bat;
      return [pos(f.pelvis),pos(f.head),pos(f.ankleL),pos(f.ankleR),
        b.position.clone().add(v(0,-.754,0).applyQuaternion(b.quaternion)),
        pos(f.hL),pos(f.hR),pos(f.elL),pos(f.elR)];
    });
  };
  sample(0);
  for(let i=0;i<count;i++) {
    for(const [side,role] of ['bat','ns'].entries()) {
      const m=moves[side*count+i], pose=sample(m.runOut??m.t0+duration)[side];
      const toe=pose[4], margin=m.to.z<-10?-toe.z-BP.PITCH_LEN+BP.CREASE:toe.z+BP.CREASE;
      arrivals.push({role,leg:i+1,out:m.runOut!==undefined,margin:round(margin),toe:round(toe.y)});
    }
    if(i>0) for(const t of [i*stride,i*stride+.48]) {
      const a=sample(t-.00001).flat(),b=sample(t+.00001).flat();
      seams.push(round(Math.max(...a.map((p,j)=>cm(p,b[j])))));
    }
  }
  const contacts=[];
  if(count===2 && !dismissed) for(const [side,role] of ['bat','ns'].entries()) {
    const incoming=moves[side*count], last=moves[side*count+1];
    const pivotBoot=incoming.turn.sign>0?2:3;
    const brakeBoot=(role==='bat'?hand:-hand)>0?3:2;
    for(const [start,end,boot,kind] of [[duration+.05,duration+.24,pivotBoot,'pivot'],
      [last.t0+duration+.02,last.t0+duration+.13,brakeBoot,'brake']]) {
      const first=sample(start)[side][boot];
      const ankle=figs[role][boot===2?'ankleL':'ankleR'], q=new T.Quaternion();
      const facing=ankle.getWorldQuaternion(new T.Quaternion());
      const body=figs[role].g.quaternion.clone();
      let drift=0,twist=0,turn=0;
      for(let i=1;i<=20;i++) {
        drift=Math.max(drift,cm(first,sample(start+(end-start)*i/20)[side][boot]));
        twist=Math.max(twist,facing.angleTo(ankle.getWorldQuaternion(q)));
        turn=Math.max(turn,body.angleTo(figs[role].g.quaternion));
      }
      contacts.push({role,kind,drift:round(drift),twist:round(twist*180/Math.PI),turn:round(turn*180/Math.PI)});
    }
  }
  return {hand,count,dismissed,arrivals,seams,contacts};
}
report.runningPairs=[];
for(const hand of [1,-1])for(const [count,dismissed] of [[1,null],[2,null],[3,null],[3,'bat'],[3,'ns']])
  report.runningPairs.push(runningPair(hand,count,dismissed));

report.keeperShuffle=[];
for(const shift of [-1.4,-.42,.42,1.4]) for(const spin of [false,true]) {
  const f=B.rig(), height=spin?.42:.85, origin=v(0,0,.3);
  f.g.position.copy(origin); f.g.rotation.y=Math.PI;
  const d={spin,tc:.8,bounce:{t:.65},_keep:{x:shift,t:1.2}};
  const ballM={position:v(),visible:true}, bowl=B.rig(), ns=B.rig();
  const skip=new Set([bowl,ns]);
  game.bind(T,{d,keeper:v(0,0,0),st:'flight',figs:{keep:f,ump:B.rig(),bowl,ns},ballM,field:[]});
  const duration=.44+.14*Math.abs(shift), start=1.12-duration;
  const sample=t=>{
    const ball=v(shift,height,(t-1.2)*(spin?12:23));
    ballM.position.copy(ball);
    game.people(0,t,skip);
    return {feet:[pos(f.ankleL),pos(f.ankleR)], hands:[pos(f.hL),pos(f.hR)], ball};
  };
  const steps=Math.ceil(Math.abs(shift)/.55), support=shift>0?0:1;
  let planted=0, previous, peak=0, lift=0;
  for(let k=0;k<steps*2;k++) {
    const boot=(k%2)?1-support:support;
    const at=(k+.06)/(steps*2), first=sample(start+duration*at).feet[boot];
    for(let j=1;j<=12;j++) {
      const current=sample(start+duration*(at+.88*j/(12*steps*2))).feet[boot];
      planted=Math.max(planted,cm(first,current));
    }
  }
  for(let i=0;i<=240;i++) {
    const a=sample(start+(1.3-start)*i/240);
    if(previous) peak=Math.max(peak,...a.hands.map((p,k)=>p.distanceTo(previous[k])*240/(1.3-start)));
    previous=a.hands;
    lift=Math.max(lift,...a.feet.map(p=>p.y-B.L.ankle));
  }
  const a=sample(1.2), midpoint=a.hands[0].clone().lerp(a.hands[1],.5);
  const first=sample(start+.27*duration).feet;sample(1.3);
  const rewind=sample(start+.27*duration).feet;
  report.keeperShuffle.push({shift,spin,planted:round(planted),lift:round(lift),peak:round(peak),
    gap:round(cm(midpoint,a.ball)),seek:round(Math.max(...first.map((p,i)=>cm(p,rewind[i]))))});
}

// Release roll and digit opening on the skinned hand, with and without
// the optional action pack. Seeking must not integrate a previous wrist.
report.deliveryMotion=[];
const packUrl=new URL('../webui/b3bowl.json',import.meta.url);
for(const pack of [null,...(fs.existsSync(packUrl)?[JSON.parse(read('b3bowl.json'))]:[])]) {
  B.moves(clips,pack);
  for(const arm of [1,-1])for(const [spin,wrist,fast] of [[false,false,true],[false,false,false],[true,false,false],[true,true,false]]){
    const f=B.rig(),D={arm,spin,wrist,fast,rel:v(.42,spin?1.91:2.08,-18.4),crease:-18.9};
    B.dress(f,{skin:new T.MeshStandardMaterial()});
    B.fitBowler(f,D);D.runup=B.runupTime(D);
    const hand=arm>0?f.hR:f.hL;
    const pose=t=>{B.bowl(f,t,D,1/60);return pos(hand)};
    const mark=pose(-D.runup), markRoot=f.g.position.clone(), first=pose(.06-D.runup);
    const ready=pose(-.91), check=pose(-.06);
    const chain=f.body.bones.filter(b=>/^(thumb|index|middle|ring|pinky)_0[123]_[lr]$/.test(b.name));
    const closed=chain.map(b=>b.quaternion.clone()),set=hand.quaternion.clone();
    pose(.075);
    const moving=chain.filter((b,i)=>closed[i].angleTo(b.quaternion)>.035).length;
    const roll=set.angleTo(hand.quaternion);
    pose(.68);
    pose(0);
    const approach=markRoot.distanceTo(f.g.position);
    let recoveryTilt=0;
    for(let t=.3;t<=1.2;t+=.03){
      pose(t);
      recoveryTilt=Math.max(recoveryTilt,v(0,1,0).applyQuaternion(f.spine.getWorldQuaternion(new T.Quaternion())).angleTo(v(0,1,0)));
    }
    let support;
    if (!pack) {
      const K=B.KIND[spin?(wrist?'wrist':'spin'):(fast?'pace':'medium')];
      const drift=(ankle,start,end)=>{
        pose(start);
        const anchor=pos(ankle);
        let max=0;
        for(let i=1;i<=20;i++) {
          pose(start+(end-start)*i/20);
          max=Math.max(max,cm(anchor,pos(ankle)));
        }
        return round(max);
      };
      const front=f[arm>0?'ankleL':'ankleR'],back=f[arm>0?'ankleR':'ankleL'];
      support={front:drift(front,K.tFF,.15),back:drift(back,K.tBF,K.tBF+.48*(K.tFF-K.tBF))};
    }
    report.deliveryMotion.push({pack:!!pack,spin,wrist,arm,fast,moving,roll:round(roll),
      launch:round(mark.distanceTo(first)),seek:round(cm(ready,pose(-.91))),hand:round(cm(check,pose(-.06))),
      approach:round(approach),recoveryTilt:round(recoveryTilt),support});
  }
}
console.log(JSON.stringify(report,null,2));
