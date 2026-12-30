// Node 24. Force the visual result after judging a seeded delivery to
// exercise even rare contact/shot combinations without changing match logic.
// Optional arguments select strokes. BATTING_BASELINE names a snapshot
// directory containing bat3d.js, b3body.js and b3arms.js.
import fs from 'node:fs';
import vm from 'node:vm';
import * as T from '../webui/vendor/three/three.module.js';

const archive=process.env.BATTING_BASELINE;
const read = file => fs.readFileSync(archive && ['bat3d.js','b3body.js','b3arms.js'].includes(file)
  ? archive+'/'+file : new URL('../webui/' + file, import.meta.url), 'utf8');
const context = vm.createContext({location:{search:''}, console, TextDecoder});
for (const file of ['ballphys', 'hawkeye_data', 'hawkeye', 'b3shots', 'b3capture', 'b3ball', 'b3paint', 'b3arms','b3body', 'b3flow'])
  vm.runInContext(read(file + '.js'), context, {filename:file + '.js'});
// Expose the internal pose routines only in this in-memory copy.

const src = read('bat3d.js');
const end = src.lastIndexOf('  return {supported,');
if (end < 0) throw new Error('Update the audit for the new BAT3D module layout');
const {B3BODY:B, B3BALL:A, BP, B3SHOT:shots, BAT3D:game} = vm.runInContext(
  src.slice(0,end) + 'return {bind(three,state){T=three; S=state;}, played, batPose, move, freeHand};})();' +
  '({B3BODY, B3BALL, BP, B3SHOT, BAT3D})',context,{filename:'bat3d.js'});
B.init(T);
const clips = JSON.parse(read('b3moves.json'));
B.moves(clips, null);
const v = (...x) => new T.Vector3(...x);
const pos = node => node.getWorldPosition(v());
const scenarios=['clean','edge','miss','early','late'];
const results=[];
for(const hand of ['right','left']) for(const stroke of Object.keys(shots.S)){
 if(process.argv[2] && !process.argv.slice(2).includes(stroke))continue;
 const spin=['reverse','paddle','slogSweep','sweep','scoop'].includes(stroke);
 const back=['backDef','pull','hook','punch','glide','ramp','upper','cut'].includes(stroke);
 const intent=stroke.endsWith('Def')?'block':/^(loft|hook|slog|upper|scoop|ramp|inside|helicopter)/.test(stroke)?'loft':'ground';
 let i=0,q,d;
 do {
   i++;
  q={match_key:'audit'+i,id:i+1,over:8,ball:1+i%6,phase:'middle',
    bowler:{name:'B',kind:spin?'right arm off spin':'right arm fast',arm:'right',
      control:1,p_wide:.03,p_nb:.004,spell:0},
    striker:{hand,sr:130,settled:.5},state:{format:'t20',innings:1,venue:'V'}};
 d=A.makeDelivery(q);
 }while(i<200 && (back?d.len!=='short':stroke==='helicopter'?d.len!=='yorker':d.len!=='good') );
 const h=d.hand;
 for(const scenario of scenarios){
  const f=B.rig(),base=v(-.42*h,0,-1.05);
  f.g.position.copy(base); f.g.rotation.y=h*Math.PI/2;
  const S={d,q,st:'flight',bat0:base,figs:{bat:f,bowl:B.rig()},bat:new T.Group(),
    ballM:{visible:true,position:v()},wrap:{querySelector:()=>({})},t0:0};
  game.bind(T,S);
 const t=d.tc-A.LEAD+(scenario==='early'?-.034:scenario==='late'?.026:0);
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

 const cls=['edge','miss'].includes(scenario)?scenario:'middle';
 Object.assign(S.shot,{stroke,contact:cls,meet:{cls,u:cls==='edge'?65:cls==='miss'?225:0,v:scenario==='early'?120:scenario==='late'?-110:0}});
 let prev,velocity,peak=0,at=0,tip=0,totalDelta=0,tail=0,turn=0,glove=Infinity,grip=0;
 for(let j=-18;j<=120;j++){
   const blade=pose(S.tcEff+j/60);
   const p=pos(f.head), rot=f.head.getWorldQuaternion(new T.Quaternion());
   if(!Number.isFinite(p.x+blade.y+rot.w))throw Error(stroke);
   if(prev){
     const delta=p.clone().sub(prev.p);
     if(j>6){
       glove=Math.min(glove,100*p.distanceTo(pos(f.hL)),100*p.distanceTo(pos(f.hR)));
       grip=Math.max(grip,100*pos(h>0?f.hL:f.hR).distanceTo(point(-.03)),
         game.freeHand()>0 ? 0 : 100*pos(h>0?f.hR:f.hL).distanceTo(point(.09)));
       const a=delta.clone().sub(velocity).length()*100;
       if(a>peak){peak=a;at=j}
       totalDelta+=a;
       if(j>40)tail+=a;
       tip=Math.max(tip,blade.distanceTo(prev.blade)*100);
       turn=Math.max(turn,rot.angleTo(prev.rot)*180/Math.PI);
     }
     velocity=delta;
   }
   prev={p,blade,rot};
 }
 // Replay into a single. Compare the last stationary blade to the
 // first frame of the run at zero elapsed time, before any root travel.
 S.rp=true;
 const from=base.clone(), leg={f,from,to:from.clone().setZ(-18.5),prof:BP.BATTER,t0:.3};
 S.post={moves:[leg]};
 for(let j=-18;j<18;j++)pose(S.tcEff+j/60);
 const before=point(.59);
 S.postT=.3;
 game.move(leg,1/60);
 game.batPose();
 const launch=before.distanceTo(point(.59))*100;
 for(let j=19;j<55;j++){
   S.postT=j/60;
   game.move(leg,1/60);
   game.batPose();
   if(!Number.isFinite(point(.59).x+pos(f.head).y))throw Error(stroke);
 }
 results.push({launch,hand,stroke,scenario,i,intent,spin,peak,at,totalDelta,tail,tip,turn,glove,grip});
 }
}
console.log(JSON.stringify(results));
