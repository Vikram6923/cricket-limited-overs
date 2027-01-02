/* Peripheral scenery in metres. Keep the playable oval independent of the
   backdrops. The close ring uses the same semi-axes as the advertising boards. */
const B3WORLD=(()=>{
  const rad=Math.PI/180, tau=Math.PI*2;
  // Main street bearing, cluster bearing, height scale, radial setback, character.
  const settings={
    melbourne:[-72,-55,126,313,'rail'], sydney:[-23,-46,105,312,'rail'],
    adelaide:[163,173,76,294,'river'], lords:[69,67,69,340,'brick'],
    dubai:[-54,-39,122,332,'desert'], motera:[55,48,65,297,'river'],
    basin:[5,2,66,254,'hill'], hagley:[39,69,27,335,'park'],
    galle:[163,159,24,241,'coast'], cape:[-56,81,34,250,'hill'],
    himalaya:[17,3,20,206,'hill'], island:[116,124,21,248,'coast'],
    alpine:[55,67,15,211,'park'], park:[55,51,18,275,'park']
  };
  const at=(angle,r,h=0)=>[r*Math.sin(angle*rad),h,-r*Math.cos(angle*rad)];
  const frame=(x,z,a=0,base=0)=>{
    const c=Math.cos(a*rad),s=Math.sin(a*rad);
    return (u,y,w=0)=>[x+c*u-s*w,y+base,z+s*u+c*w];
  };

  // Bake many small solids into one draw. A tapered, rounded section is
  // shared by limbs, optics, poles, wheels and railings.
  function shapes(T){
    const pos=[],colors=[],uv=[],shades=new Map(),teams=[[],[]];
    function face(a,b,c,d,tint,k=1,tex){
      if(!shades.has(tint))shades.set(tint,new T.Color(tint).toArray());
      const rgb=shades.get(tint), v=[a,b,c,d];
      if(tint===0 || tint===1)teams[tint].push([pos.length,k]);
      for(const i of [0,1,2,0,2,3]){
        pos.push(...v[i]);colors.push(rgb[0]*k,rgb[1]*k,rgb[2]*k);
        if(tex)uv.push(...tex[i]);
      }
    }
    function box(p,x,y,z,w,h,d,c){
      const a=x-w/2,b=x+w/2,l=z-d/2,r=z+d/2,t=y+h;
      const A=p(a,y,l),B=p(b,y,l),C=p(b,y,r),D=p(a,y,r);
      const E=p(a,t,l),F=p(b,t,l),G=p(b,t,r),H=p(a,t,r);
      face(A,B,F,E,c,.64);face(B,C,G,F,c,.48);face(C,D,H,G,c,.92);
      face(D,A,E,H,c,.76);face(E,F,G,H,c,1.14);face(A,D,C,B,c,.34);
    }
    function tube(a,b,w,c,t=w,n=7){
      const v=new T.Vector3().fromArray(a),dir=new T.Vector3().fromArray(b).sub(v).normalize();
      const u=dir.clone().cross(new T.Vector3(0,Math.abs(dir.y)>.96?0:1,Math.abs(dir.y)>.96?1:0)).normalize();
      const h=dir.clone().cross(u);
      const rim=(p,r,i)=>p.map((x,j)=>x+r*(u.getComponent(j)*Math.cos(tau*i/n)+h.getComponent(j)*Math.sin(tau*i/n)));
      let l=rim(a,w,0),r=rim(b,t,0);
      for(let i=1;i<=n;i++){
        const m=rim(a,w,i),s=rim(b,t,i);
        face(l,m,s,r,c,.74+.29*Math.cos(tau*i/n));
        face(a,l,m,a,c,.6);face(b,r,s,b,c,1.07);l=m;r=s;
      }
    }
    function geometry(){
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
      g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
      if(uv.length)g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      return g;
    }
    return {face,box,tube,geometry,teams,get count(){return pos.length/3;}};
  }

  // One waterproof sheet with shallow longitudinal drainage ridges, welded
  // panels and reinforced hems. Allocate only when the first shower occurs.
  function build(T,scene,style,centre,canvasTex){
    const id=style.layout,b=style.boundary,rng=B3BALL.rng('surroundings|'+style.key);
    const [road,bearing,height,radius,kind]=settings[id]||[36,24,76,300,'city'];
    const still=[],parts=[],maps=[],dusk={value:0},sunset={value:0};
    function add(name,g,mat,staticView=true){
      const mesh=new T.Mesh(g,mat);mesh.name=name;mesh.position.z=centre;
      scene.add(mesh);parts.push(mesh);if(staticView)still.push(mesh);
      return mesh;
    }
    const texture=(...args)=>{const t=canvasTex(...args);maps.push(t);return t;};
    const material=extra=>new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide,...extra});
    const pick=list=>list[Math.floor(list.length*rng())];
    const city=shapes(T),windows=shapes(T),street=shapes(T);
    const concrete=['#a6a19a','#e5dbbf','#a9b5ba','#9a9692','#d2c9bc'];
    const glass=['#5287a1','#7396ad','#85959b','#5c7489','#93adbb','#b7cbd3'];
    const brick=['#ad7855','#b38b6f','#dac5a1','#b39b8a'];
    const roofs=['#87685a','#67696b','#849697','#a4907c','#7e5941'];
    const warm=['#eee0bd','#b0795f','#e7c4a2','#f6e7cc'];
    const desert=kind==='desert',park=kind==='park',suburb=kind==='hill'||kind==='coast'||park;
    const rail=kind==='rail',river=kind==='river';
    const roadR=id==='basin'?139:park?181:suburb?149:175;
    const earth=desert?'#b7956e':park?'#426334':suburb?'#486540':'#626856';
    // A continuous base beyond the stands. Concentric bands at different
    // heights form kerbs, a central island and two carriageways.
    const base=texture(2048,2048,(g,w,h)=>{
      g.fillStyle=earth;g.fillRect(0,0,w,h);
      for(let j=0;j<95000;j++){
        g.fillStyle=j%2?'#1e2c2317':'#ece3ab12';
        g.fillRect(w*rng(),h*rng(),2+14*rng(),2+9*rng());
      }
    });
    const lot=add('Outer grounds',new T.CircleGeometry(592,128),material({vertexColors:false,map:base}));
    lot.rotation.x=-Math.PI/2;lot.position.y=-.38;
    // Layer the far suburbs between the 3D streets and the sky. A separate
    // seed keeps the layout stable when details on the horizon change.
    const far=B3BALL.rng('horizon|'+style.key);
    const canopy=B3PAINT.stadiumTex('canopy');
    const horizon=texture(4096,128,(g,w,h)=>{
      if(suburb && canopy){
        const img=canopy.image,cell=img.width/4;
        g.fillStyle='#354532';g.fillRect(0,h-8,w,8);
        for(let i=0;i<1250;i++){
          const x=far()*w,y=13+far()*21;
          g.drawImage(img,cell*(i%3),0,cell,img.height,x,h-y,y,y);
        }
        return;
      }
      for(let i=0;i<1750;i++){
        const x=far()*w,y=far()*19+6;
        const k=52+Math.floor(far()*33);
        g.fillStyle='rgb('+k+','+(k+12)+','+(k+14)+')';
        g.beginPath();g.ellipse(x,h,7+far()*14,y,0,0,tau);g.fill();
      }
      if(suburb)return;
      for(let i=0;i<610;i++){
        const x=far()*w,y=11+far()**2*53,b=7+far()*28;
        const k=Math.floor(84+far()*67);
        g.fillStyle='rgb('+k+','+(k+5)+','+(k+9)+')';
        g.fillRect(x,h-y,b,y);g.fillRect(x+2,h-y-3,b*.48,4);
        g.fillStyle='#283c4a85';
        for(let j=4;j<y;j+=4)g.fillRect(x+1,h-y+j,b-3,2);
      }
    });
    const fringe=add('Outer suburbs',new T.CylinderGeometry(468,468,72,160,1,true),
      material({vertexColors:false,map:horizon,alphaTest:.4}));
    fringe.position.y=35;
    fringe.material.customProgramCacheKey=()=>suburb?'wooded-horizon':'city-horizon';
    fringe.material.onBeforeCompile=sh=>{
      sh.vertexShader=sh.vertexShader.replace('#include <fog_vertex>',
        '#include <fog_vertex>\n#ifdef USE_FOG\n vFogDepth*='+(suburb?'0.32':'0.72')+';\n#endif');
    };
    // Draw access roads and contact shade in plan view, in the same metre
    // coordinates as the 3D carriageways, buildings and trees above them.
    const plan=base.image.getContext('2d');
    plan.translate(1024,1024);plan.scale(1024/592,1024/592);
    function path(points,width,color,dash=[]){
      plan.beginPath();plan.moveTo(points[0][0],points[0][2]);
      for(const v of points.slice(1))plan.lineTo(v[0],v[2]);
      plan.setLineDash(dash);plan.strokeStyle=color;plan.lineWidth=width;plan.stroke();
    }
    function avenue(points,w){
      path(points,w+5,'#acaba4');path(points,w,'#454d51');
      path(points,.31,'#efeada',[3,3]);
    }
    const plots=[];
    function footprint(p,w,d,h){
      const [x,,z]=p(0,0);
      plots.push([x,z,Math.hypot(w,d)*.5+2]);
      const rect=(margin,c,dx=0,dz=0)=>{
        const x=w/2+margin,y=d/2+margin;
        plan.fillStyle=c;plan.beginPath();
        for(const q of [p(-x,0,y),p(x,0,y),p(x,0,-y),p(-x,0,-y)])plan.lineTo(q[0]+dx,q[2]+dz);
        plan.closePath();plan.fill();
      };
      rect(3.4,'#adaea6');rect(.86,'#525757');
      for(let k=1;k<=9;k++)rect(.65,'#0e1a2350',h*k*.024,h*k*.015);
    }
    function roadPoint(a,offset,y){
      const radius=roadR+offset+(id==='basin'?0:8*Math.cos((a-road)*3*rad));
      return at(a,radius,y);
    }
    function strip(a,u,x,w,y,c){
      street.face(roadPoint(a,x,y),roadPoint(u,x,y),roadPoint(u,x+w,y),roadPoint(a,x+w,y),c);
    }
    const carColours=['#a44131','#496581','#969899','#e6e3d7','#dedcd3','#46474e'];
    for(let a=0;a<360;a+=3){
      strip(a,a+3,-10,20,-.17,'#a49885');
      strip(a,a+3,-8,16,-.13,'#474e54');
      strip(a,a+3,-.57,1.14,-.08,'#928d7d');
      for(const sign of [-1,1]){
        strip(a,a+3,sign*7.6,.14,-.09,'#d8d5bd');
        strip(a,a+1.36,sign*4,.14,-.085,'#e5e0c8');
        if(a%12===0){
          const [x,,z]=roadPoint(a,sign*8.65,0),p=frame(x,z,a);
          street.tube(p(0,-.15),p(0,6.7),.09,'#5c6367',.062,5);
          street.box(p,0,6.63,sign*1.13,.18,.14,2.5,'#858584');
          street.box(p,0,6.57,sign*2.41,.43,.13,1.01,'#fff5ca');
        }
        if(rng()<(park?.07:.24)){
          const [x,,z]=roadPoint(a+1,sign*(rng()<.6?2.2:5.95),0),p=frame(x,z,a+(sign>0?180:0));
          const bus=rng()<.1,len=bus?8:3.8;
          street.box(p,0,.04,0,len,.72,1.78,bus?'#b75132':pick(carColours));
          street.box(p,0,.76,0,len*(bus?.97:.68),bus?1.25:.59,1.66,'#23394a');
          street.box(p,0,bus?2:1.35,0,len*(bus?.99:.61),.09,1.62,'#c4c9c7');
          for(const s of [-1,1])street.box(p,len*.5,.39,s*.55,.05,.2,.35,'#fff6bc');
        }
      }
    }
    // The river / rail corridor runs tangentially between the park and CBD.
    const origin=at(road,213),route=frame(origin[0],origin[2],road);
    for(let row=0;row<4;row++){
      const r=roadR+59+row*58;
      avenue(Array.from({length:181},(_,i)=>at(i*2,r)),row%2?6:9);
    }
    // All plots and trees use this exact spacing, including across north.
    const spacing=360/24;
    for(let a=0;a<360;a+=spacing)avenue([at(a,roadR),at(a,440)],7);
    // Leave space for the whole plot, including bridge ramps and footpaths.
    function onCorridor(a,r,margin){
      if(!river&&!rail)return false;
      const t=(a-road)*rad;
      return Math.abs(r*Math.cos(t)-213)<48+margin && Math.abs(r*Math.sin(t))<278+margin;
    }
    const streetOffset=a=>a-Math.round(a/spacing)*spacing;
    const crossStreet=(a,r)=>r*Math.sin(rad*Math.abs(streetOffset(a)));
    function clearPlot(x,z,margin=0){
      return plots.every(([u,v,r])=>(x-u)**2+(z-v)**2>(r+margin)**2);
    }
    if(rail||river){
      // Stop painted access roads at a continuous towpath or rail verge.
      path([route(-277,0),route(277,0)],river?48:34,'#59654c');
      for(const s of [-1,1]){
        const bank=s*(river?21.5:14.5);
        path([route(-277,0,bank),route(277,0,bank)],2.4,'#b3a58b');
      }
      street.box(route,0,-.3,0,553,.16,river?39:25,river?'#406c75':'#807563');
      if(rail){
        for(let i=-3;i<=3;i++)for(const s of [-1,1])street.box(route,0,-.09,i*3.43+s*.7,550,.085,.11,'#b6aba2');
        for(let i=0;i<7;i++){
          street.box(route,-55+i*16,.1,0,15.6,2.7,2.68,'#cbced1');
          street.box(route,-55+i*16,1.35,0,15,.91,2.73,'#234561');
          street.box(route,-55+i*16,.38,0,15.6,.46,2.75,style.band);
        }
      }else for(let i=0;i<360;i++)street.box(route,rng()*510-255,-.105,rng()*37-18.5,rng()*7,.01,.14,'#729099');
      avenue([route(-269,0,-43),route(269,0,-43)],12);
      for(const x of [-86,50]){
        street.box(route,x,3,0,9,1,53,'#575c62');
        for(const s of [-1,1]){
          street.box(route,x+s*4.5,4,0,.26,.72,53,'#e6e5dc');
          street.box(route,x,0,s*16,7,3,2,'#888379');
          const bend=8*Math.cos(3*Math.asin(x/roadR));
          const end=s>0?213-Math.sqrt((roadR+bend)**2-x*x):43;
          const start=s*26.5,finish=s*end;
          street.face(route(x-4.5,4,start),route(x+4.5,4,start),route(x+4.5,-.06,finish),route(x-4.5,-.06,finish),'#575c62');
          for(const side of [-4.5,4.5]){
            street.tube(route(x+side,4.6,start),route(x+side,.44,finish),.17,'#ede9de',.17,4);
          }
        }
        for(let i=-4;i<=4;i++)street.box(route,x,4.03,i*6,.22,.03,3,'#dcd4b5');
      }
    }
    // Repeating window bays with independent office blinds and occupied
    // rooms after dark. An atlas keeps the lit glass in a single draw.
    const glassMap=texture(512,512,(g,w,h)=>{
      for(let i=0;i<32;i++)for(let j=0;j<32;j++){
        const x=i*16,y=j*16,c=rng(),on=rng()<.28;
        g.fillStyle='#424749';g.fillRect(x,y,16,16);
        g.fillStyle=on?'#f5d591':c>.6?'#89a1a8':'#647b8a';g.fillRect(x+1,y+2,14,13);
        g.fillStyle=on?'#ffebbb':'#c9d3d5';g.fillRect(x+1,y+2,14,1+rng()*5);
        g.fillStyle='#2c384661';g.fillRect(x+8,y+2,1,13);
        g.fillStyle='#d5cdbf';g.fillRect(x,y,16,2);
      }
    },{repeat:[1,1]});
    const facade=material({map:glassMap});
    facade.onBeforeCompile=sh=>{
      sh.uniforms.evening=dusk;sh.uniforms.duskTint=sunset;
      sh.fragmentShader='uniform float evening,duskTint;\n'+sh.fragmentShader.replace('#include <color_fragment>',`
        vec3 pane=diffuseColor.rgb;
        #include <color_fragment>
        float occupied=smoothstep(.12,.42,pane.r-pane.b);
        vec3 skyGlass=mix(vec3(.37)+pane*.77,vec3(1.0,.76,.53),.28*duskTint);
        diffuseColor.rgb=mix(vColor.rgb*skyGlass, .1*vColor.rgb+occupied*mix(vec3(.3,.17,.07),vec3(.72,.46,.22),fract(7.3*pane.g+2.1*pane.r)),evening);`);
    };
    function block(p,w,d,h,c,office,house){
      const x=w/2,z=d/2;
      footprint(p,w,d,Math.min(h,52));
      // The depth buffer tells surfaces some 7 cm apart at 330 m. A wall a hand's breadth behind the glass came through
      // it in turn with each move of the camera, and the lit rooms blinked: an office has no wall but its glass, and a
      // house's windows stand well clear of theirs.
      if(!office)city.box(p,0,-.26,0,w,h+.26,d,c);
      const proud=office?0:.2;
      const walls=[[[-x,z],[x,z]],[[x,z],[x,-z]],[[x,-z],[-x,-z]],[[-x,-z],[-x,z]]];
      let side=0;
      for(const [[l,t],[u,v]] of walls){
        const k=[.99,.57,.67,.85][side++], repeat=Math.max(2,Math.round(Math.hypot(l-u,t-v)/(office?1.9:3.2)));
        const cols=house?3:repeat,rows=Math.max(1,Math.round(h/3.4));
        const a=rng(),b=rng(),X=a+cols/32,Y=b+rows/32;
        const X1=l===u?Math.sign(l)*proud:0,Z1=t===v?Math.sign(t)*proud:0;
        const point=(f,y)=>p(l+(u-l)*f+X1,y,t+(v-t)*f+Z1);
        if(office){
          windows.face(point(0,-.26),point(1,-.26),point(1,h),point(0,h),c,k,
            [[a,b],[X,b],[X,Y],[a,Y]]);
        }else for(let i=0;i<cols;i++){
          const a=(i+.24)/cols,b=(i+.78)/cols;
          for(let j=0;j<rows;j++){
            const y=(j+.26)*h/rows;
            city.face(point(a,y),point(b,y),point(b,y+1.44),point(a,y+1.44),'#3a4b57',k);
          }
        }
      }
      if(office&&h>15){
        const frame=rng()>.55?'#283f51':'#c4c7c5';
        for(const a of [-1,1])for(const b of [-1,1])
          city.box(p,a*x,0,b*z,.51,h+.35,.52,frame);
        const step=pick([3.65,7.3,11,20]);
        for(let y=4.2;y<h-.3;y+=step)city.box(p,0,y,0,w+.61,.34,d+.61,frame);
        if(step>9)for(let i=-2;i<=2;i++)city.box(p,x*i/3,.2,z,.35,h,.39,frame);
        city.box(p,0,0,0,w+1.8,2.67,d+1.4,'#575455');
        city.box(p,0,2.67,0,w+2.21,.21,d+2,'#dad4c9');
      }
      if(house){
        const tile=pick(roofs),A=p(-x-.35,h,z+.38),B=p(x+.35,h,z+.38),C=p(x+.35,h,-z-.38),D=p(-x-.35,h,-z-.38);
        const s=p(-x*.68,h+1.9),t=p(x*.68,h+1.9);
        city.face(A,B,t,s,tile);city.face(B,C,t,t,tile,.64);
        city.face(C,D,s,t,tile,.7);city.face(D,A,s,s,tile,.91);
        if(kind==='brick')city.box(p,x*.67,h+1,0,.84,2.1,1.1,'#814e3b');
      }else{
        city.box(p,0,h,0,w+.27,.28,d+.27,'#bbb6ae');
        if(rng()<.84)city.box(p,w*(rng()-.5)*.4,h+.28,0,w*(.23+rng()*.51),1.4+rng()*3,d*.52,'#888d90');
        for(let j=0;j<3;j++)city.box(p,-x+2+j*2.4,h+.33,z-2,1.35,.75,1.35,'#63696d');
        if(h>47&&rng()<.38)city.tube(p(0,h+1),p(0,h+6+rng()*11),.29,'#7e8082',.08,5);
      }
    }
    const around=(a,r)=>{const [x,,z]=at(a,r);return frame(x,z,a);};
    // Denser, taller clusters on the city side, quieter outer suburbs
    // with low pitched roofs and setbacks along the other streets.
    for(let row=0;row<3;row++){
      const count=[49,65,75][row];
      for(let i=0;i<count;i++){
        const a=360*(i+.5*(row%2))/count;
        const off=Math.abs(((a-bearing+540)%360)-180);
        const r=roadR+26+row*58+13*rng();
        if(onCorridor(a,r,13)||crossStreet(a,r)<16)continue;
        if((park&&off>56)||(id==='galle'&&off>94)||(id==='adelaide'&&off>124))continue;
        if(rng()<(suburb?.37:.21) || (off<44 && Math.abs(radius-r)<39))continue;
        const home=suburb||kind==='brick'||rng()<.5;
        block(around(a,r),11+rng()*8,9+rng()*7,home?4+rng()*5:10+rng()*16,
          home?pick(kind==='brick'?brick:warm):pick(concrete),!home,home);
      }
    }
    for(let row=0;row<3;row++)for(let i=-8;i<=8;i++){
      const a=bearing+i*5.7+(row%2)*2.6;
      const floor=.35+.65*Math.exp(-i*i/29);
      const h=height*(.26+.69*rng())*floor*(row===0?.65:1);
      const w=11+11*rng();
      let r=radius+row*42+15*rng(),angle=a+(rng()-.5)*1.33;
      // Keep towers clear of concentric and radial roads.
      for(let j=0;j<4;j++){
        const dist=r-(roadR+59+j*58);
        if(Math.abs(dist)<18)r+=Math.sign(dist||1)*18-dist;
      }
      if(crossStreet(angle,r)<w/2+6){
        const delta=streetOffset(angle);
        angle+=Math.sign(delta||1)*Math.asin((w/2+6)/r)/rad-delta;
      }
      const p=around(angle,r);
      const [x,,z]=p(0,0);
      if(onCorridor(angle,r,16)||(!clearPlot(x,z,w*.37)&&i!==0))continue;
      if(park && rng()<.52)continue;
      if(i===0&&row===1&&height>60){
        // Stepped towers and antenna crowns against the open sky.
        const levels=desert?6:3;
        for(let j=0;j<levels;j++){
          const s=1-j*.82/levels;
          block(frame(p(0,0)[0],p(0,0)[2],a,j*height/levels),w*s,19*s,height/levels,
            j%2?'#87a4ad':'#608399',true,false);
        }
        city.tube(p(0,height),p(0,height*1.18),.71,'#afb8ba',.085);
      }else block(p,w,12+rng()*6,h,suburb?pick(warm):pick(glass),!suburb||h>12,suburb&&h<=12);
    }
    const roadMesh=add('Roads and transport',street.geometry(),material());
    const town=add('Neighbourhood',city.geometry(),material());
    const glassBuildings=add('Skyline windows',windows.geometry(),facade);
    for(const mesh of [town,glassBuildings]){
      const mat=mesh.material,compile=mat.onBeforeCompile;
      mat.onBeforeCompile=function(sh,r){
        compile.call(this,sh,r);
        sh.vertexShader=sh.vertexShader.replace('#include <fog_vertex>',
          '#include <fog_vertex>\n#ifdef USE_FOG\n vFogDepth*=.58;\n#endif');
      };
      mat.customProgramCacheKey=()=>mesh===town?'district-solid':'district-glass';
    }
    // Tree lines between the streets, masking the base of distant buildings.
    const foliage=shapes(T);
    let trees;
    const clearStreet=(a,r)=>{
      const roadCentre=roadR+(id==='basin'?0:8*Math.cos((a-road)*3*rad));
      if(Math.abs(r-roadCentre)<13)return false;
      if(r<roadR)return true;
      if(crossStreet(a,r)<7.5)return false;
      for(let j=0;j<4;j++)if(Math.abs(r-roadR-59-j*58)<9)return false;
      return true;
    };
    if(canopy){
      maps.push(canopy);
      for(let i=0;i<1340;i++){
        const a=rng()*360, r=roadR+(i%5===0?-16:16)+rng()*(i%5===0?-6:226);
        const [x,,z]=at(a,r);
        if(onCorridor(a,r,0)||!clearStreet(a,r)||!clearPlot(x,z,2))continue;
        const p=around(a,r),palm=kind==='coast'||desert;
        const h=6+rng()*(park?18:10),w=h*(palm?.37:.56);
        const u=(palm?3:id==='himalaya'?2:i%3)/4;
        foliage.face(p(-w,-.3),p(w,-.3),p(w,h),p(-w,h),'#c4d3ad',.63+.4*rng(),
          [[u+.002,0],[u+.248,0],[u+.248,1],[u+.002,1]]);
      }
      trees=add('Street trees',foliage.geometry(),material({map:canopy,alphaTest:.45}));
    }
    // Tree belts separate transport corridors from the neighbourhood.
    if(trees && (rail||river)){
      for(let j=0;j<124;j++){
        const u=rng()*470-235;
        if(Math.abs(u+86)<9 || Math.abs(u-50)<9)continue;
        const z=(j%2?1:-1)*(25+7*rng()),y=6+9*rng(),w=y*.6;
        const [x,,v]=route(u,0,z);
        if(!clearStreet(Math.atan2(x,-v)/rad,Math.hypot(x,v)))continue;
        const l=(j%3)/4+.003,r=l+.244;
        foliage.face(route(u-w,-.4,z),route(u+w,-.4,z),route(u+w,y,z),route(u-w,y,z),
          '#9da989',.85+.28*rng(),[[l,0],[r,0],[r,1],[l,1]]);
      }
      trees.geometry.dispose();trees.geometry=foliage.geometry();
    }
    // Soften the contact under tree cards and give their crowns depth
    // when the raised camera looks along the road.
    if(trees){
      const {position,uv}=trees.geometry.attributes;
      for(let i=0;i<position.count;i+=6){
        const x=(position.getX(i)+position.getX(i+1))/2;
        const z=(position.getZ(i)+position.getZ(i+1))/2;
        const y=position.getY(i+2);
        const dx=(position.getZ(i+1)-z)*.73,dz=(x-position.getX(i+1))*.73;
        const p=(s,t)=>[x+dx*s,t,z+dz*s];
        const a=uv.getX(i),b=uv.getX(i+1);
        foliage.face(p(-1,-.3),p(1,-.3),p(1,y*.96),p(-1,y*.96),'#889570',.9,[[a,0],[b,0],[b,1],[a,1]]);
        for(let j=1;j<=4;j++){
          plan.fillStyle='#0b1c1744';plan.beginPath();
          plan.ellipse(x+y*.21,z+y*.14,y*j*.15,y*j*.09,.45,0,tau);plan.fill();
        }
      }
      trees.geometry.dispose();trees.geometry=foliage.geometry();
    }
    base.needsUpdate=true;
    const staff=shapes(T),{box,tube,face}=staff;
    const slate='#1c2733',silver='#98abb4',white='#f6f4df',black='#12161c';
    // Place people on the board's ellipse, facing inward along its normal.
    function edge(a,dist){
      const s=Math.sin(a*rad),c=Math.cos(a*rad);
      return frame(b.cx+(b.rx+dist)*s,-(b.rz+dist)*c,Math.atan2(s/b.rx,c/b.rz)/rad);
    }
    const benchAngle=id==='lords'?222:id==='hagley'?243:73;
    const poses=[];
    function person(p,x,z,role,shirt,seat=false,batch=staff){
      const {box,tube,face}=batch,first=batch.count;
      const skin=pick(['#7c4429','#a96743','#df9b6b','#5f3529','#bd7b51']);
      const camera=role==='media',guard=role==='guard',sub=role==='sub';
      const coat=role==='grounds';
      const pants=sub&&rng()<.55?shirt:slate,hip=seat?.54:.875+rng()*.064;
      const forward=camera?.15:seat?.06+rng()*.17:.035, neck=hip+.49+rng()*.074;
      const tilt=(rng()-.5)*(seat?.63:.88);
      const reach=rng(),stride=seat?.41+.14*rng():.04+rng()*.115;
      const joint=(u,y,v=0)=>p(x+u,y,z+v);
      // Each side has a separate thigh, shin, sleeve and forearm.
      for(const s of [-1,1]){
        const foot=seat?stride+s*.07:s*stride;
        const ankle=joint(s*.16,.1,foot);
        const knee=joint(s*.127,seat?.49:.51,seat?.42:.04);
        const pelvis=joint(s*.09,hip);
        tube(ankle,knee,.064,pants,.084,6);tube(knee,pelvis,.081,pants,.114,6);
        box(p,x+s*.16,.016,z+.055+foot,.128,.088,.246,sub?white:black);
        box(p,x+s*.16,.008,z+.055+foot,.135,.022,.261,'#576066');
        const shoulder=joint(s*.178,neck-.086,forward);
        const elbow=joint(s*(.215+.077*reach),neck-(camera?.26:.34),camera?.33:seat?.21+.1*reach:.04);
        const hand=camera?joint(s*.07,neck+.115,s>0?.43:.6):
          seat?joint(s*(.057+reach*.1),hip+.095,.37+.065*reach):
          reach>.61?joint(s*.194,hip+.031,.051):joint(s*.062,hip-.045,.185);
        tube(shoulder,elbow,.082,shirt,.061,7);tube(elbow,hand,coat?.073:.058,coat?shirt:skin,coat?.048:.039,6);
        tube(hand,[hand[0],hand[1]-.065,hand[2]],.045,coat?black:skin,.038,5);
      }
      // Elliptical cross sections leave room for a sloping shoulder, waist
      // and the folds above the belt instead of a barrel-shaped torso.
      const rings=[[hip-.071,.169,.121],[hip+.048,.162,.109],[hip+.11,.175,.125],
        [neck-.155,.203,.142],[neck-.078,.222,.119],[neck-.016,.105,.092]];
      const rimPoint=([y,w,d],i)=>joint(w*Math.cos(i*tau/10),y,forward*(y-hip)/(neck-hip)+d*Math.sin(i*tau/10));
      for(let j=1;j<rings.length;j++)for(let i=0;i<10;i++){
        const a=rings[j-1],b=rings[j],k=[0,.62,.48,.81,1,1.22][j];
        face(rimPoint(a,i),rimPoint(a,i+1),rimPoint(b,i+1),rimPoint(b,i),j===1?pants:shirt,k*(.8+.28*Math.sin((i+.5)*tau/10)));
      }
      if(coat){
        tube(joint(0,hip,.134),joint(0,neck-.04,forward+.111),.009,slate);
        tube(joint(-.145,neck-.183,forward+.073),joint(.145,neck-.183,forward+.073),.019,'#d6e2cb');
        tube(joint(0,neck-.12,forward-.052),joint(0,neck+.025,forward-.041),.155,shirt,.119);
      }
      tube(joint(0,neck,forward),joint(0,neck+.14,forward+.01),.063,skin,.078);
      tube(joint(0,neck+.044,forward+.06),joint(0,neck+.143,forward+.024),.053,skin,.097,10);
      tube(joint(0,neck+.141,forward+.024),joint(0,neck+.273,forward+.01),.098,skin,.099,10);
      tube(joint(0,neck+.129,forward-.026),joint(0,neck+.251,forward-.021),.082,'#2c211e',.098);
      for(const s of [-1,1]){
        tube(joint(s*.11,neck+.13,forward+.026),joint(s*.11,neck+.192,forward+.026),.018,skin);
        box(p,x+s*.037,neck+.156,z+forward+.115,.025,.011,.014,black);
        box(p,x+s*.037,neck+.177,z+forward+.113,.037,.009,.012,'#4d3225');
        tube(joint(s*.092,neck-.021,forward+.064),joint(0,neck-.1,forward+.119),.011,sub?white:slate);
      }
      box(p,x,neck+.12,z+forward+.123,.024,.037,.024,skin);
      box(p,x,neck+.094,z+forward+.121,.046,.007,.009,'#6f3d2d');
      if(sub){
        box(p,x+.085,neck-.18,z+forward*.68+.116,.053,.052,.018,'#ffc955');
        box(p,x,neck-.294,z+forward*.45+.126,.174,.028,.019,white);
      }
      tube(joint(0,neck+.22,forward+.01),joint(0,neck+.333,forward+.01),.125,sub?shirt:slate,.084);
      box(p,x,neck+.226,z+forward+.109,.21,.022,.159,sub?shirt:slate);
      box(p,x,neck+.256,z+forward+.125,.046,.033,.017,white);
      if(guard||camera){
        for(const d of [.15,.24])tube(joint(0,hip+d,forward*.4),joint(0,hip+d+.032,forward*.5),.183,white,.186);
        box(p,x-.084,neck-.194,z+forward*.7+.127,.058,.082,.021,slate);
      }
      if(camera){
        const y=neck+.148;
        box(p,x,y-.084,z+.356,.205,.166,.126,black);
        tube(joint(0,y,.38),joint(0,y,.936),.071,'#e1dfd3',.109);
        for(const a of [.48,.72,.92])tube(joint(0,y,a),joint(0,y,a+.06),.112,black);
        tube(joint(0,y,.98),joint(0,y,.993),.091,'#132439');
        tube(joint(0,y,.994),joint(0,y,.998),.065,'#315567');
        tube(joint(-.032,y+.03,.998),joint(-.032,y+.03,1),.019,'#7b9e99');
        tube(joint(0,.03,.61),joint(0,y,.61),.018,slate);
      }
      if(seat){
        box(p,x,.384,z+.037,.46,.078,.42,slate);
        for(const s of [-1,1])box(p,x+s*.19,0,z+.05,.04,.412,.36,slate);
      }
      const o=joint(0,hip);
      if(batch===staff)poses.push({first,last:staff.count,o,tilt,phase:rng()*tau});
    }
    for(const [a,team] of [[benchAngle-9,0],[benchAngle+9,1]]){
      const p=edge(a,7.8),w=7.15;
      box(p,0,.02,.14,w*2,.09,3.95,'#404951');
      box(p,0,.1,-1.64,w*2,2.18,.124,'#243746');
      for(let j=-6;j<=6;j++){
        box(p,j*1.047,.14,-1.54,.032,2.01,.055,'#4a5d69');
        tube(p(j*1.047,2.12,-1.61),p(j*1.047,2.61,2),.038,'#586677');
      }
      for(const x of [-w,0,w]){
        for(const z of [-1.61,1.9])box(p,x,0,z,.086,2.49,.086,silver);
        tube(p(x,2.14,-1.63),p(x,2.64,1.95),.065,silver);
      }
      face(p(-w-.2,2.14,-1.83),p(w+.2,2.14,-1.83),p(w+.2,2.68,2.1),p(-w-.2,2.68,2.1),team);
      box(p,0,2.38,2.1,w*2+.4,.33,.09,team);
      box(p,0,2.37,2.118,w*2+.4,.042,.12,white);
      for(let i=-5;i<=5;i++){
        const x=i*1.036;
        box(p,x,.44,-.26,.69,.58,.15,'#344456');
        box(p,x,.91,-.25,.61,.16,.165,'#46576a');
        box(p,x,.405,.014,.67,.1,.56,'#273648');
        for(const s of [-1,1])box(p,x+s*.328,.53,0,.054,.08,.51,slate);
        if(i!==0&&i!==4)person((u,y,v)=>p(u,y+.1,v),x,0,'sub',team,true);
      }
      person((u,y,v)=>p(u,y+.1,v),5.82,1.12,'sub',team);
      // Drinks cooler, bottles and kit bags at the end of the bench.
      box(p,-6.09,.09,.99,1.21,.7,.66,'#e2682c');box(p,-6.09,.79,.99,1.23,.092,.68,white);
      for(let i=0;i<5;i++)tube(p(-6.5+i*.21,.88,1),p(-6.5+i*.21,1.19,1),.066,'#c2deee',.045,6);
      for(let i=0;i<3;i++){
        const x=-4.26+i*1.12;
        box(p,x,.13,1.31,.94,.34,.41,i%2?slate:team);
        for(const dx of [-.26,.26])box(p,x+dx,.13,1.31,.055,.36,.43,black);
        box(p,x,.36,1.53,.22,.043,.02,white);
      }
    }
    const gap=a=>Math.abs(((a-benchAngle+540)%360)-180);
    for(let a=13;a<360;a+=22){
      if(gap(a)<20||Math.abs(a-180)<10 || a>350)continue;
      person(edge(a,6),0,0,'guard',a%3?'#d6f937':'#ff7e26');
    }
    for(const a of [-17,17,128,160,200,304]){
      if(gap(a)<20)continue;
      const p=edge(a,5.4);
      for(let i=-1;i<=1;i++)person(p,i*1.47,0,'media',i?'#257b9b':'#984565',true);
      box(p,2.41,.04,0,.69,.51,.43,slate);
    }
    const crewAngle=benchAngle===243?119:251;
    const shed=edge(crewAngle,6.85);
    person(shed,-2.95,0,'grounds','#237365');
    person(shed,-1.78,-.29,'grounds','#27685c');
    person(shed,-.61,.16,'grounds','#1d5a52');
    // Tarpaulin rolls, squeegees and a ride-on roller parked off the field.
    for(let i=0;i<3;i++){
      const h=i===2?.72:.3,z=i===2?0:i?.25:-.25;
      tube(shed(-9,h,z),shed(-4,h,z),.25,i===1?'#81b4d1':white,.25,10);
    }
    for(const x of [-2.68,-1.48]){
      tube(shed(x,.1,.52),shed(x-.05,1.69,.15),.025,silver);
      box(shed,x,.04,.52,.94,.12,.085,'#367093');
    }
    function roller(shed,{tube,box}){
      for(const x of [1.17,3.53])tube(shed(x,.51,-.85),shed(x,.51,.85),.5,'#576061',.5,20);
      box(shed,2.37,.54,0,3.51,.55,1.39,'#af7326');box(shed,1.62,1.09,0,1.63,.62,1.37,'#d7902c');
      box(shed,1.62,1.695,0,1.65,.052,1.41,'#e6b04f');
      box(shed,2.65,.42,.79,.66,.1,.28,slate);
      box(shed,2.65,.72,.744,.7,.078,.19,'#5d6058');
      for(const x of [1.17,3.53]){
        box(shed,x,.89,.86,1.21,.105,.17,'#b47d33');
        box(shed,x,.54,.86,.17,.412,.12,'#9b733a');
        for(let j=0;j<6;j++)tube(shed(x+.237*Math.cos(j*tau/6),.51+.237*Math.sin(j*tau/6),.89),
          shed(x+.237*Math.cos(j*tau/6),.51+.237*Math.sin(j*tau/6),.93),.024,slate);
      }
      box(shed,3.46,1.07,0,.18,.88,.72,black);box(shed,3.21,1.12,0,.58,.15,.7,black);
      for(const x of [1.17,3.53])for(const s of [-1,1]){
        const disk=(a,b,d,c)=>tube(shed(x,.51,a*s),shed(x,.51,b*s),d,c,d,16);
        disk(.846,.87,.39,slate);disk(.87,.89,.29,silver);disk(.89,.93,.19,'#e6a330');
        disk(.93,.965,.069,slate);
      }
      for(let i=0;i<8;i++)box(shed,1.04+i*.12,1.23,.7,.061,.3,.02,'#614127');
      box(shed,2.39,.88,.71,3.08,.084,.035,black);
      tube(shed(2.44,.94,.04),shed(2.74,1.61,.04),.051,slate);
      tube(shed(2.57,1.66,.04),shed(2.9,1.55,.04),.037,black);
      for(const z of [-.68,.68])tube(shed(3.72,1.06,z),shed(3.72,2.58,z),.052,slate);
      box(shed,3.25,2.54,0,1.42,.09,1.59,'#eead34');
    }
    roller(shed,staff);
    for(const x of [-8.48,-4.45])tube(shed(x,.52,-.34),shed(x,.52,.34),.47,'#366488',.47,9);
    // Soft shadows anchor parked machinery, the covers and people to the turf.
    const contacts=shapes(T);
    function shade(p,x,z,w,d){
      const point=(u,v)=>p(x+w*u,.019,z+d*v);
      contacts.face(point(-1,-1),point(1,-1),point(1,1),point(-1,1),white,1,
        [[0,0],[1,0],[1,1],[0,1]]);
    }
    const shadeMap=texture(64,64,g=>{
      const grad=g.createRadialGradient(32,32,0,32,32,32);
      grad.addColorStop(0,'#0a1616d9');grad.addColorStop(.55,'#0c17188c');grad.addColorStop(1,'#0a111200');
      g.fillStyle=grad;g.fillRect(0,0,64,64);
    });
    shade(shed,2.37,0,3.23,1.75);shade(shed,-6.5,0,3.6,1.24);
    for(const a of [benchAngle-9,benchAngle+9])shade(edge(a,7.8),0,0,10.4,3.37);
    for(const {o} of poses)shade(frame(o[0],o[2]),.12,.14,.69,.55);
    const kitVertices=staff.teams;
    const contactMesh=add('Ground staff shadows',contacts.geometry(),material({map:shadeMap,
      transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}),false);
    const crew=add('Dugouts and boundary crews',staff.geometry(),material(),false);
    const body=new Float32Array(staff.count*4),clock={value:0};
    for(const {first,last,o,tilt,phase} of poses)for(let i=first;i<last;i++){
      body[4*i]=o[0];body[4*i+1]=o[2];body[4*i+2]=tilt;body[4*i+3]=phase;
    }
    crew.geometry.setAttribute('stance',new T.BufferAttribute(body,4));
    crew.material.onBeforeCompile=sh=>{
      sh.uniforms.clock=clock;
      sh.vertexShader='attribute vec4 stance; uniform float clock;\n'+sh.vertexShader.replace('#include <color_vertex>',`
        #include <color_vertex>
        vColor.rgb*=.61+.39*smoothstep(.02,1.44,position.y);
      `).replace('#include <begin_vertex>',`
        #include <begin_vertex>
        if(stance.w>0.){
          float a=stance.z+.089*sin(clock*.74+stance.w);
          vec2 axis=position.xz-stance.xy;
          transformed.xz=stance.xy+mat2(cos(a),sin(a),-sin(a),cos(a))*axis;
          transformed.y+=smoothstep(.7,1.5,position.y)*.011*sin(clock*1.65+stance.w);
        }`);
    };
    let kits='';
    function teams(a,b){
      if(kits===a+'|'+b)return;
      kits=a+'|'+b;
      const attr=crew.geometry.attributes.color;
      [a,b].forEach((c,i)=>{
        const col=new T.Color(c);
        for(const [offset,k] of kitVertices[i])for(let j=0;j<6;j++)
          attr.setXYZ(offset/3+j,col.r*k,col.g*k,col.b*k);
      });
      attr.needsUpdate=true;
    }
    teams('#165bae','#fbb835');
    // Cloth shares a single draw, including the flagpoles. Flex grows
    // from zero at the hoist. Rotation and flutter follow the same gusts
    // as the clouds, and stop when reduced motion is enabled.
    const flags=shapes(T), anchors=[], flight={value:new T.Vector4()};
    for(let i=0;i<16;i++){
      const a=i*22.5+11.25;
      if(gap(a)<18||Math.abs(a-crewAngle)<7)continue;
      const p=edge(a,11.45),h=5.7+(i%3)*.27;
      flags.tube(p(0,0),p(0,h+.17),.041,white,.029,5);
      const origin=p(0,h);
      for(let j=0;j<14;j++)for(let k=0;k<3;k++){
        const vertex=(u,v)=>p(.175*u,h-.45*v);
        flags.face(vertex(j,k),vertex(j+1,k),vertex(j+1,k+1),vertex(j,k+1),
          k===1?white:i%2?style.band:style.trim,1);
        anchors.push([i,j,k,origin]);
      }
    }
    const fg=flags.geometry(), pos=fg.attributes.position, pins=new Float32Array(pos.count*3);
    // Each pole has five faces and two caps per face.
    let start=0;
    for(const [i,j,k,o] of anchors){
      if(j===0&&k===0)start+=5*18;
      for(let u=0;u<6;u++,start++)pins.set([o[0],o[2],i+1],3*start);
    }
    fg.setAttribute('pole',new T.BufferAttribute(pins,3));
    const cloth=material();
    cloth.onBeforeCompile=sh=>{
      sh.uniforms.flight=flight;
      sh.vertexShader='attribute vec3 pole; uniform vec4 flight;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        if(pole.z>0.){
          float dx=length(position.xz-pole.xy), t=flight.x, strength=flight.w;
          float wave=sin(4.4*dx-t*3.7+pole.z+.53*position.y);
          transformed.xz=pole.xy+flight.yz*dx*(.82+.031*strength)
            +vec2(-flight.z,flight.y)*dx*(.09*wave+.04*sin(dx*6.-t*6.));
          transformed.y+=dx*(.045*wave-.18+.027*strength);
        }`);
    };
    add('Boundary pennants',fg,cloth,false);
    function animate(t,a,v,rain){
      clock.value=t;
      flight.value.set(t,Math.cos(a),Math.sin(a),Math.min(6,v+rain));
    }
    function light(n,w){
      dusk.value=n;sunset.value=w;
      for(const m of [roadMesh,town,lot,trees,fringe])if(m)m.material.color.setRGB(1+.09*w,1-.06*w,1-.19*w).multiplyScalar(1-.87*n);
      crew.material.color.setScalar(1-.23*n);cloth.color.setScalar(1-.28*n);
    }
    function view(camera,mode){
      const angle=mode==='photo'?17:mode==='crew'?crewAngle:benchAngle-9;
      const p=edge(angle,0);
      const skyline=['himalaya','cape','island','alpine','adelaide','galle','hagley'].includes(id)?0:bearing;
      const [eye,look,fov]={
        oval:[at(bearing,-108,87),at(bearing,47,47),58],
        district:[at(road-9,roadR-92,80),at(road+4,roadR+120,26),42],
        land:[at(skyline,-33,14),at(skyline,134,18),42],
        bench:[p(10,4.7,10),p(0,1.23,-7.6),35],
        crew:[p(6,4.5,10),p(-1,1.14,-6.57),36],
        photo:[p(-6,4.1,6),p(.1,1.08,-5.25),34]
      }[mode];
      camera.fov=fov;camera.updateProjectionMatrix();
      camera.position.set(eye[0],eye[1],centre+eye[2]);
      camera.lookAt(look[0],look[1],centre+look[2]);
    }
    return {still,light,animate,teams,view,dispose(){
        for(const m of parts){scene.remove(m);m.geometry.dispose();m.material.dispose();}
        for(const t of maps)t.dispose();
      }};
  }
  return {build};
})();
