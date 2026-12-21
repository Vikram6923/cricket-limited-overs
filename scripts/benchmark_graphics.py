"""Measure Chrome frame intervals on a fixed run-up. Run from the repository root."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from web_ui import app
from werkzeug.serving import make_server
import logging,threading,json
from playwright.sync_api import sync_playwright
rebuild='--rebuild' in sys.argv
athletes=rebuild or '--athletes' in sys.argv
out=Path('docs/rebuild' if rebuild else 'docs/athletes' if athletes else 'docs/graphics_compare')
label=sys.argv[1] if len(sys.argv)>1 else 'after'
before=label=='before'
out.mkdir(exist_ok=True)
logging.getLogger('werkzeug').disabled=True
sv=make_server('127.0.0.1',0,app,threaded=True)
threading.Thread(target=sv.serve_forever,daemon=True).start()
with sync_playwright() as pw:
 b=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
 p=b.new_page(viewport={'width':1100,'height':680})
 errors=[]
 p.on("pageerror",lambda e: errors.append(str(e)))
 p.on('console',lambda e: errors.append(e.text[:400]) if 'THREE.WebGLProgram' in e.text or 'Shader Error' in e.text else None)
 if not rebuild or before:
  p.route('**/ui/b3tailor.js*',lambda route:route.fulfill(body='const B3TAILOR=null;',content_type='text/javascript'))
 if before and athletes and not rebuild:
  p.route('**/ui/b3pro.js*',lambda route:route.fulfill(body='const B3PRO=null;',content_type='text/javascript'))
 if before and not athletes:
  import subprocess
  for name in ['bat3d','b3body','b3paint']:
   source=subprocess.check_output(['git','show','d20916aad8e7bbd926cd10f8e6d0471ed0a75056:webui/'+name+'.js'])
   p.route('**/ui/'+name+'.js*',lambda route,request,src=source: route.fulfill(body=src,content_type='text/javascript'))
 p.goto('http://127.0.0.1:'+str(sv.server_port)+'/?debug')
 device=p.evaluate("""async()=>{
 const div=document.createElement('div');document.body.appendChild(div);div.style='position:fixed;inset:0;width:1080px;height:640px;z-index:99999;background:black';
 const i=50,q={match_key:'audit'+i,id:i+1,over:8,ball:1+i%6,phase:'middle',bowler:{name:'B',kind:'right arm fast',arm:'right',control:1,p_wide:.03,p_nb:.004,spell:0},striker:{name:'A',hand:'right',sr:130,settled:.5},state:{format:'t20',innings:1,venue:'V'}};
 await BAT3D.ready(div,q);await BAT3D.bowl(div,q,shot=>queueMicrotask(()=>BAT3D.result({runs:shot.intent==='block'?0:shot.intent==='loft'?4:1},()=>{})));bat3dPause(true);
 const s=bat3d(),r=s.renderer,g=r.getContext(),ext=g.getExtension('WEBGL_debug_renderer_info');
 window.audit=s;window.caseData={div,q};
 cancelAnimationFrame(s.raf);
 r.info.autoReset=false;
 r.info.reset();bat3dStep(45);
 return [g.getParameter(ext.UNMASKED_RENDERER_WEBGL),s.hi,s.fxQ,r.domElement.width,r.domElement.height,r.info.render,r.info.memory,s.camera.position.toArray(),Object.keys(s.figs),s.figs.bat.g.position.toArray()];
}""")
 print(device,flush=True)
 if athletes:
  assert p.evaluate("""()=>Object.entries(audit.figs).filter(([,f])=>f.trim).map(([k,f])=>[k,f.trim.length])""")==([] if before and not rebuild else [['bat',4],['bowl',2]])
 if rebuild:
  assert p.evaluate("!!audit.figs.bat.body.close") == (not before)
 def snap(name):
  p.locator('.b3-wrap canvas').first.screenshot(path=out/(name+'.jpg'),quality=94,timeout=15000)
 rows=[]
 cases=[('sharp',True),('fast',True),('fast',False),('sharp',False)]
 if athletes or not before: cases.extend([('balanced',False),('balanced',True)])
 if '--action' in sys.argv:
  assert athletes
  for night in [False,True]:
   stem=label+'-sharp-'+('night' if night else 'day')
   p.evaluate("""async night=>{
      const {div,q}=caseData,s=audit;
      if(s.night!==night)s.wrap.querySelector('.b3-night').click();
      const sel=s.wrap.querySelector('.b3-gfx select');sel.value='sharp';sel.onchange();
      q.id=10;q.match_key='audit9';q.ball=4;
      await BAT3D.ready(div,q);await BAT3D.bowl(div,q,()=>BAT3D.result({runs:1},()=>{}));
      bat3dPause(true);cancelAnimationFrame(s.raf);
      for(let i=0;i<120&&s.st==='runup';i++)bat3dStep(33);
      if(s.st!=='flight')throw Error('release');
      window.inspectPlayer=(id,eye,at)=>{
        const actor=s.figs[id],base=actor.g.position.toArray();
        B3BODY.detail(actor,0);
        for(const mesh of actor.trim||[])mesh.visible=true;
        for(const part of actor.equipment||[]){part.o.geometry=part.full;part.o.layers.set(0)}
        s.camera.position.set(...eye.map((x,i)=>x+base[i]));
        s.camera.lookAt(...at.map((x,i)=>x+base[i]));
        s.camera.updateMatrixWorld();
        s.renderer.render(s.scene,s.camera);
      };
      inspectPlayer('bowl',[2.1,1.32,4.1],[0,1.1,0]);
   }""",night)
   snap(stem+'-release')
   p.evaluate("""()=>{
      const s=audit,target=s.d.tc-B3BALL.LEAD;
      for(let i=0;i<60&&s.simT<target-.0001;i++)bat3dStep(Math.min(25,(target-s.simT)*1000));
      bat3dPlay('ground',-22);
      for(let j=0;j<55 && (s.st!=='post'||s.postT<.15);j++)bat3dStep(16);
      if(s.st!=='post'||s.postT<.15)throw Error('missing follow-through');
      if(s.shot.contact!=='middle')throw Error('strike');
      inspectPlayer('bat',[-2.7,1.18,-3.3],[0,1.03,0]);
   }""")
   snap(stem+'-drive')
   assert not errors,errors
  cases=[]
 if '--fit' in sys.argv:
  assert athletes and not before
  print(p.evaluate("""async()=>{
    const {div,q}=caseData,s=audit,counts=[];
    for(let j=0;j<12;j++){
      const left=j%2, hand=left?'left':'right';
      const look={v:1,skin:'#ae7851',beard:.4,hair:'#221b19',
        keys:{heavy:left?.68:0,muscle:left?.22:.95},
        gear:{arm_guard:'std',pads:'team',bat:left?'plain':'std'},
        kit:{name:'MATCH',number:77},height:left?1.62:1.93};
      q.striker={...q.striker,hand,look};
      q.bowler={...q.bowler,look,arm:hand,kind:hand+' arm '+(j%3?'fast':'off spin')};
      q.id=100+j;q.match_key='kit'+j;
      if(j===4){div.style.width='390px';div.style.height='675px'}
      if(j===8){div.style.width='1080px';div.style.height='640px'}
      await BAT3D.ready(div,q);await BAT3D.bowl(div,q,()=>{});
      bat3dPause(true);cancelAnimationFrame(s.raf);
      for(let i=0;i<90 && s.st==='runup';i++)bat3dStep(50);
      if(s.st!=='flight')throw Error('bowler release');
      for(const k of ['bat','bowl']){
        const f=s.figs[k],u=f.trim[0];
        if(!u.isSkinnedMesh||u.skeleton!==f.body.mesh.skeleton)throw Error('bad bind');
        if(typeof B3TAILOR!=='undefined' && B3TAILOR) {
          const bd=f.body;
          const pose=bd.mesh.skeleton.bones.map(b=>b.matrixWorld.clone());
          for(const [level,compact] of [[2,false],[1,false],[0,true],[0,false]]){
            B3BODY.detail(f,level,29,compact);
            if(level && bd.close?.visible)throw Error('distance visibility');
            if(level)continue;
            // A newly added skinned mesh has no inverse world transform
            // until Three's next render traversal. Do that update here.
            f.g.updateMatrixWorld(true);
            const m=bd.close, g=m.geometry;
            if(!m.visible||m.skeleton!==bd.mesh.skeleton||bd.mesh.layers.test(s.camera.layers))throw Error('duplicate or unbound player');
            if(g.index.count/3!==(compact?48045:86148))throw Error('topology '+g.index.count/3);
            const attr=g.attributes;
            if(!attr.position.array.every(Number.isFinite)||!attr.normal.array.every(Number.isFinite))throw Error('invalid mesh');
            for(let i=0;i<attr.position.count;i++){
              let weight=0;
              for(let j=0;j<4;j++){
                weight+=attr.skinWeight.array[i*4+j];
                if(attr.skinIndex.array[i*4+j]>=pose.length)throw Error('invalid bone');
              }
              if(Math.abs(weight-1)>.001)throw Error('mesh weights');
            }
            if(g.index.array.some(i=>i>=attr.position.count))throw Error('index');
            for(let i=0;i<g.index.count;i+=127){
              const v=m.getVertexPosition(g.index.array[i],m.position.clone());
              if(!Number.isFinite(v.length())||v.length()>4)throw Error('deformed vertex '+[j,k,i,g.index.array[i],v.toArray()]);
            }
            if(!pose.every((x,i)=>x.equals(m.skeleton.bones[i].matrixWorld)))throw Error('pose changed');
          }
        }
        const a=u.geometry.attributes;
        if(!a.position.array.every(Number.isFinite))throw Error('positions');
        for(let v=0;v<a.skinWeight.count;v++){
          let sum=0;
          for(let t=0;t<4;t++)sum+=a.skinWeight.array[4*v+t];
          if(Math.abs(sum-1)>.001)throw Error('weights');
        }
      }
      if(s.renderer.getContext().getError())throw Error('WebGL');
      counts.push({...s.renderer.info.memory});
    }
    return counts;
  }"""),flush=True)
  assert not errors,errors
  cases=[]
 paired = '--paired' in sys.argv
 if paired:
  assert rebuild and not before
  p.evaluate("()=>{ const real=B3TAILOR.detail; B3TAILOR.detail=(...args)=>window.previousMesh?false:real(...args); }")
  paired_rows = {'before':[], 'after':[]}
 if '--play' in sys.argv or paired:
  deliveries=list(json.loads(Path('scripts/batting_transfer_cases.json').read_text()).values())[:10]
  presets = ['fast','sharp','balanced'] if athletes else (['sharp','fast'] if before else ['fast','sharp','balanced','effects'])
  for preset in presets:
   schedule=[(j,d,mode) for j,d in enumerate(deliveries)
             for mode in ((['after','before'] if j%2 else ['before','after']) if paired else [label])]
   for j,delivery,version in schedule:
    if paired:
     p.evaluate('v=>window.previousMesh=v',version=='before')
    result=p.evaluate("""async ([preset,night,delivery])=>{
     const [i,intent,angle,spin,feet]=delivery, {div,q}=caseData;
     const s=audit, sel=s.wrap.querySelector('.b3-gfx select');
     sel.value=preset==='effects'?'sharp':preset;
     sel.onchange();
     if(s.night!==night)s.wrap.querySelector('.b3-night').click();
     for(const key of ['ao','bloom']){
       const input=s.wrap.querySelector('.b3-'+key+' input');
       if(input && input.checked!==(preset==='effects'))input.click();
     }
     q.match_key='audit'+i;q.id=i+1;q.ball=1+i%6;
     q.bowler.kind=spin?'right arm off spin':'right arm fast';
     await BAT3D.ready(div,q);await BAT3D.bowl(div,q,shot=>queueMicrotask(()=>BAT3D.result({runs:shot.intent==='block'?0:shot.intent==='loft'?4:1},()=>{})));
     bat3dPause(true);cancelAnimationFrame(s.raf);
     if(!sel.value||s.night!==night||s.hi!==(preset!=='fast'))throw Error('settings');
     if(preset==='effects'&&!(s.fx?.bloom.enabled&&s.fx.ao.enabled))throw Error('effects');
     const times=[],stages={},target=s.d.tc-B3BALL.LEAD;
     let prev,played=false,post=0;
     for(let k=0;k<420;k++){
       await new Promise(done=>requestAnimationFrame(done));
       const now=performance.now();
       if(k===2 && typeof window.previousMesh==='boolean' && !!s.figs.bat.body.close===window.previousMesh)throw Error('wrong body');
       if(k>0){times.push(now-prev);stages[s.st]=(stages[s.st]||0)+1;}
       prev=now;
       if(s.st==='flight'&&!played&&s.simT>=target-0.0001){
         bat3dPlay(intent,angle);played=true;
       }
       if(s.st==='post'&&++post>70)break;
       if(!['runup','flight','post','wait'].includes(s.st))break;
       bat3dStep(s.st==='flight'&&!played?Math.min(1000/60,(target-s.simT)*1000):1000/60);
       if(feet&&s.st==='flight'&&s.simT===0)bat3dFeet(feet);
     }
     return {preset,night,i,stages,played,stroke:s.shot?.stroke,contact:s.shot?.contact,ms:times.map(t=>+t.toFixed(2)),memory:s.renderer.info.memory};
    }""",[preset,bool(j%2),delivery])
    assert result['played'] and result['stages'].get('post') and not errors,(result['stages'],errors)
    if paired:
     paired_rows[version].append(result)
     (out/(version+'-paired.json')).write_text(json.dumps(paired_rows[version]))
    else:
     rows.append(result)
    print(version,preset,j,result['stroke'],result['stages'],round(1000*len(result['ms'])/sum(result['ms']),1),flush=True)
    if not paired: (out/(label+'-play.json')).write_text(json.dumps(rows))
  cases=[]
 for ix,(mode,night) in enumerate(cases+cases[::-1]):
  row=p.evaluate("""async ([mode,night])=>{
   const s=audit,r=s.renderer,sel=s.wrap.querySelector('.b3-gfx select');
   if(s.night!==night)s.wrap.querySelector('.b3-night').click();
   sel.value=mode;sel.onchange();
   const {div,q}=caseData;
   await BAT3D.ready(div,q);
   await BAT3D.bowl(div,q,()=>{});
   bat3dPause(true);cancelAnimationFrame(s.raf);
   if(typeof B3PRO!=='undefined' && B3PRO?.ready && (s.figs.bat.trim?.length!==4||s.figs.bowl.trim?.length!==2))throw Error('missing gear');
   if(s.hi!==(mode!=='fast')||sel.value!==mode||s.night!==night)throw Error('quality mismatch');
   let t=[],cpu=[],prev,calls=[],tri=[];
   for(let j=0;j<90;j++){
     await new Promise(done=>requestAnimationFrame(done));
     const start=performance.now();
     bat3dStep(12);
     if(j>=20){t.push(start-prev);cpu.push(performance.now()-start);calls.push(r.info.render.calls);tri.push(r.info.render.triangles)}
     prev=start;
   }
   const stats=x=>B3FLOW.frameStats(x);
   return {fps:1000*t.length/t.reduce((a,b)=>a+b),intervals:t,mode,night:s.night,quality:s.fxQ,hi:s.hi,stage:s.st,px:[s.canvas.width,s.canvas.height],interval:stats(t),submit:stats(cpu),calls:stats(calls),tri:stats(tri),memory:r.info.memory};
  }""",[mode,night])
  print(mode,night,round(row['fps'],1),row['interval'],row['calls']['p50'],row['tri']['p50'],flush=True)
  rows.append(row)
  (out/(label+'.json')).write_text(json.dumps(dict(device=device[0],samples=rows),indent=2))
  if ix<len(cases):
   stem=label+'-'+mode+('-night' if night else '-day')
   snap(stem)
   if mode=='sharp':
    for name,eye,at in [('square',[19,12,20],[0,0,-10]),('pavilion',[0,4,-49],[0,13,-105]),('close',[-.28,1.63,.86],[0,1.53,.09]),('face',[0.38,1.47,-1.75],[0,1.14,0]),('portrait',[-0.56,1.65,1.44],[0,1.47,0]),('striker',[1.35,1.4,2.3],[0,0.91,0]),('bowler',[-1.1,1.35,3.3],[0,1.05,0])]:
     p.evaluate("""([eye,at,name])=>{
       const s=audit;
       if(['close','face','portrait','striker','bowler'].includes(name)){
         const f=s.figs[name==='striker'||name==='face'?'bat':'bowl'];
         B3BODY.detail(f,0);
         for(const mesh of f.trim||[])mesh.visible=true;
         for(const part of f.equipment||[]){part.o.geometry=part.full;part.o.layers.set(0)}
         const base=f.g.position.toArray();
         eye=eye.map((x,i)=>x+base[i]);at=at.map((x,i)=>x+base[i]);
       }
       s.camera.position.set(...eye);s.camera.lookAt(...at);
       s.camera.updateMatrixWorld();
       if(s.hi&&s.fx&&s.fxQ>0)s.fx.composer.render();else s.renderer.render(s.scene,s.camera);
     }""",[eye,at,name])
     snap(stem+'-'+name)
  assert not errors,errors
 b.close()
sv.shutdown()
