// Generate a self-contained offline comparison, without changing the game bundle.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import * as T from '../webui/vendor/three/three.module.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const read=name=>fs.readFileSync(path.join(root,'webui',name),'utf8');
const adaptations=process.argv.includes('--transfers') ? JSON.parse(fs.readFileSync(path.join(root,'scripts/batting_transfer_cases.json'),'utf8')) : null;
const extended=!!adaptations||process.argv.includes('--phase3');
const live=extended||process.argv.includes('--phase2');
const files=['ballphys','hawkeye_data','hawkeye','b3shots','b3ball','b3paint','b3body','b3flow'];
if(live)files.push('b3capture');
const game=read('bat3d.js');
const end=game.lastIndexOf('  return {supported,');
if(end<0) throw Error('Check BAT3D module layout');
const code=files.map(f=>f==='b3capture'&&extended?read(f+'.js').replace('const B3CAPTURE','let B3CAPTURE'):read(f+'.js')).join('\n;\n')+'\n;\n'+game.slice(0,end)+
  'return {bind(three,state,gear){T=three; S=state; if(gear) GEAR=gearParts(gear)}, person, makeBat, played, batPose, placeBat, bladeClear, gearParts, captureFor, motionSource};})();';
const motion=JSON.parse(fs.readFileSync(path.join(root,'scripts/cover_auto.json'),'utf8'));
if(motion.frames.length!==32||motion.frames.some((row,i)=>row.length!==17||row[0]!==i+48||
   !row.every(Number.isFinite)))throw Error('Invalid markerless track');
const hybrid=process.argv.includes('--hybrid');
const benchmark=process.argv.includes('--models');
const phase=live||process.argv.includes('--phase1');
if(+benchmark + +hybrid + +phase>1)throw Error('Choose one study');
const models=benchmark?JSON.parse(fs.readFileSync(path.join(root,'scripts/pose_tracks.json'),'utf8')):null;
const tracks=hybrid||phase?JSON.parse(fs.readFileSync(path.join(root,phase?'scripts/phase1_motion.json':'scripts/hybrid_motion.json'),'utf8')):null;
if(adaptations){
  const library=vm.runInNewContext(code+'\nBAT3D.motionSource',{T,location:{search:''}});
  const all={...tracks};
  for(const k of Object.keys(all))delete tracks[k];
  for(const [key,from] of Object.entries(library))tracks[key]={...all[from],from};
}else if(live)for(const k of Object.keys(tracks))if(extended===['cover','glance','fwdDef'].includes(k))delete tracks[k];
const source='const adaptations='+JSON.stringify(adaptations)+',phaseThree='+extended+',phaseTwo='+live+',phaseOne='+phase+',autoMotion='+JSON.stringify(motion)+', studyTracks='+JSON.stringify(tracks)+', poseModels='+JSON.stringify(models)+';\n'+
  fs.readFileSync(path.join(root,'scripts/cover_demo.js'),'utf8')+
  (phase?'\n'+fs.readFileSync(path.join(root,'scripts/phase1_pose.js'),'utf8'):'')+
  (live?'\n'+fs.readFileSync(path.join(root,'scripts/phase2_check.js'),'utf8'):'')+
  (extended?'\n'+fs.readFileSync(path.join(root,'scripts/phase3_check.js'),'utf8'):'')+
  (hybrid?'\n'+fs.readFileSync(path.join(root,'scripts/hybrid_pose.js'),'utf8'):'');
const context=vm.createContext({location:{search:''},console,TextDecoder,T});
const gear=fs.readFileSync(path.join(root,'webui/b3gear.bin'));
context.gear=gear.buffer.slice(gear.byteOffset,gear.byteOffset+gear.byteLength);
vm.runInContext(code+'\n'+source+(adaptations?'\ncheckTransfers(gear)':extended?'\ncheckExtended(gear)':live?'\ncheckLive(gear)':phase?'\ncheckPhase(gear)':hybrid?'\ncheckHybrid(gear)':'\ncheckDemo(gear)'),context);
if(process.argv.includes('--check')){
  if(adaptations){
    const model=fs.readFileSync(path.join(root,'webui/b3model.bin'));
    context.handModel=model.buffer.slice(model.byteOffset,model.byteOffset+model.byteLength);
    vm.runInContext('checkBattingGloves(handModel,gear)',context);
  }
  process.exit();
}
const out=path.join(root,'data/raw/mocap/batting_study');
fs.mkdirSync(out,{recursive:true});
const asset=name=>fs.readFileSync(path.join(root,'webui',name)).toString('base64');
let html=fs.readFileSync(path.join(root,live?'scripts/phase2_demo.html':phase?'scripts/phase1_demo.html':hybrid?'scripts/hybrid_demo.html':'scripts/cover_demo.html'),'utf8')+
  '\n<!--\n'+read('vendor/three/LICENSE')+'\n-->\n';
if(adaptations){
  const names=vm.runInContext('B3SHOT.S',context);
  html=html.replace(/(<select id="clip"[^>]*>).*?<\/select>/,'$1'+Object.keys(tracks)
    .map(key=>'<option value="'+key+'">'+names[key].name+'</option>').join('')+'</select>')
    .replace('<option value="study">Phase 1 study</option>','')
    .replaceAll('Previous game','Before transfer').replaceAll('Phase 2 game','Retargeted')
    .replaceAll('Backlift review','Motion transfers')
    .replace('Select Phase 1 to compare the offline study against the new game animation.', 'All 17 examples use related recordings. The source link identifies the original movement. Delivery height, line and footwork determine when the transfer runs in a match.');
}else if(extended)html=html.replace(/(<select id="clip"[^>]*>).*?<\/select>/,
  '$1'+Object.entries({straight:'Straight drive',square:'Square drive',cut:'Cut',pull:'Pull',hook:'Hook',leave:'Leave'})
  .map(([key,title])=>'<option value="'+key+'">'+title+'</option>').join('')+'</select>')
  .replace('Phase 2 game','New game').replaceAll('Backlift review','Batting review')
  .replace('The outgoing ball is illustrative.', 'The outgoing ball is illustrative. Pull and leave recoveries are estimated after the batter disappears. The hook uses a lower source delivery.');
if(benchmark)html=html.replace('Existing replay</b><b>Hand traced</b><b>Markerless',
  'MediaPipe Heavy</b><b>RTMW3D-X</b><b>ViTPose Base')
  .replace(/<footer>.*?<br>/,'<footer>One cover drive, three pose estimators. All use the same rig and contact solver. ViTPose predicts 2D joints, so the game estimates its depth and uses wrists for the grip. Missing poses are interpolated. The ball exit is illustrative.<br>');
const bundle=read('vendor/three/three.module.js').replaceAll('./three.core.js','data:text/javascript;base64,'+asset('vendor/three/three.core.js'));
const moduleURL='data:text/javascript;base64,'+Buffer.from(bundle).toString('base64');
const textures=Object.fromEntries(fs.readdirSync(path.join(root,'webui/b3tex')).filter(n=>/\.(jpg|png)$/.test(n))
  .map(n=>[n,'data:image/'+(n.endsWith('.png')?'png':'jpeg')+';base64,'+asset('b3tex/'+n)]));
const js='import * as T from "'+moduleURL+'";\n'+code+'\n'+source+
  '\nT.DefaultLoadingManager.setURLModifier(url=>('+JSON.stringify(textures)+')[url.split("/").pop()]||url);'+
  '\nstartDemo("'+asset('b3gear.bin')+'","'+asset('b3model.bin')+'");';
const target=path.join(out,adaptations?'transfers.html':extended?'phase3.html':live?'phase2.html':phase?'phase1.html':hybrid?'hybrid.html':benchmark?'models.html':'cover.html');
fs.writeFileSync(target,html.replace('/* demo */',()=>js.replace(/<\/script/gi,'<\\/script')));
console.log('Wrote',target);
