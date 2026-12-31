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
    function footprint(p,w,d,h){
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
    for(let a=0;a<360;a+=16)avenue([at(a,roadR),at(a,440)],7);
    if(rail||river){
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
        diffuseColor.rgb=mix(vColor.rgb*skyGlass, .08*vColor.rgb+occupied*vec3(1.25,.81,.42),evening);`);
    };
    function block(p,w,d,h,c,office,house){
      const x=w/2,z=d/2;
      footprint(p,w,d,Math.min(h,52));
      city.box(p,0,-.26,0,w,h+.26,d,c);
      const walls=[[[-x,z],[x,z]],[[x,z],[x,-z]],[[x,-z],[-x,-z]],[[-x,-z],[-x,z]]];
      let side=0;
      for(const [[l,t],[u,v]] of walls){
        const k=[.99,.57,.67,.85][side++], repeat=Math.max(2,Math.round(Math.hypot(l-u,t-v)/(office?1.9:3.2)));
        const cols=house?3:repeat,rows=Math.max(1,Math.round(h/3.4));
        const a=rng(),b=rng(),X=a+cols/32,Y=b+rows/32;
        const point=(f,y)=>p((l+(u-l)*f)*1.006,y,(t+(v-t)*f)*1.006);
        if(office){
          windows.face(point(0,.9),point(1,.9),point(1,h-.28),point(0,h-.28),c,k,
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
        const r=roadR+34+row*58+17*rng();
        const along=(a-road)*rad;
        if((river||rail)&&Math.abs(r*Math.cos(along)-213)<58&&Math.abs(r*Math.sin(along))<285)continue;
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
      const r=radius+row*42+21*rng(),p=around(a+(rng()-.5)*1.33,r),w=11+11*rng();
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
          '#include <fog_vertex>\n#ifdef USE_FOG\n vFogDepth*=.68;\n#endif');
      };
      mat.customProgramCacheKey=()=>mesh===town?'district-solid':'district-glass';
    }
    // Tree lines between the streets, masking the base of distant buildings.
    const foliage=shapes(T),canopy=B3PAINT.stadiumTex('canopy');
    let trees;
    if(canopy){
      maps.push(canopy);
      for(let i=0;i<480;i++){
        const a=rng()*360, r=roadR+(i%3===0?-16:16)+rng()*(i%3===0?-6:74);
        if((river||rail)&&Math.abs(r*Math.cos((a-road)*rad)-213)<27)continue;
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
        const l=(j%3)/4+.003,r=l+.244;
        foliage.face(route(u-w,-.4,z),route(u+w,-.4,z),route(u+w,y,z),route(u-w,y,z),
          '#9da989',.85+.28*rng(),[[l,0],[r,0],[r,1],[l,1]]);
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
    function person(p,x,z,role,shirt,seat=false){
      const first=staff.count;
      const skin=pick(['#7c4429','#a96743','#df9b6b','#5f3529','#bd7b51']);
      const camera=role==='media',guard=role==='guard',sub=role==='sub';
      const pants=sub?shirt:slate,hip=seat?.52:.9+rng()*.055;
      const forward=camera?.14:seat?.04+rng()*.14:.04, neck=hip+.54+rng()*.07;
      const tilt=rng()*.27-.135;
      const joint=(u,y,v=0)=>p(x+u,y,z+v);
      // Each side has a separate thigh, shin, sleeve and forearm.
      for(const s of [-1,1]){
        const ankle=joint(s*.16,.1,seat?.44:s*.063);
        const knee=joint(s*.127,seat?.49:.51,seat?.42:.04);
        const pelvis=joint(s*.09,hip);
        tube(ankle,knee,.063,pants,.084,5);tube(knee,pelvis,.082,pants,.105,5);
        box(p,x+s*.16,.036,z+.055+(seat?.44:s*.063),.143,.106,.255,sub?white:black);
        const shoulder=joint(s*.175,neck-.073,forward);
        const elbow=joint(s*(camera?.24:.245),neck-(camera?.29:.36),camera?.33:seat?.27:.04);
        const hand=joint(s*(camera?.07:.113),camera?neck+.115:seat?hip+.115:neck-.52,camera?(s>0?.43:.6):seat?.43:.125);
        tube(shoulder,elbow,.086,shirt,.063,6);tube(elbow,hand,.057,skin,.038,5);
        if(sub)tube(shoulder,joint(s*.213,neck-.211,forward+.069),.09,shirt,.077,6);
        tube(hand,joint(s*.1,hand[1]-.055,camera?.45:seat?.4:.116),.044,skin,.038,5);
      }
      tube(joint(0,hip-.035),joint(0,neck-.077,forward),.156,shirt,.209,8);
      tube(joint(0,neck-.07,forward),joint(0,neck+.045,forward),.16,shirt,.069,7);
      tube(joint(0,neck,forward),joint(0,neck+.14,forward+.01),.063,skin,.078);
      tube(joint(0,neck+.042,forward+.059),joint(0,neck+.143,forward+.024),.061,skin,.113);
      tube(joint(0,neck+.141,forward+.024),joint(0,neck+.285,forward+.01),.113,skin,.116);
      for(const s of [-1,1]){
        tube(joint(s*.11,neck+.13,forward+.026),joint(s*.11,neck+.192,forward+.026),.018,skin);
        box(p,x+s*.047,neck+.156,z+forward+.129,.038,.013,.014,black);
        box(p,x+s*.047,neck+.182,z+forward+.127,.051,.009,.012,'#4d3225');
        tube(joint(s*.111,neck-.007,forward+.084),joint(0,neck-.084,forward+.194),.014,sub?white:slate);
      }
      box(p,x,neck+.12,z+forward+.139,.028,.044,.024,skin);
      box(p,x,neck+.094,z+forward+.132,.057,.009,.009,'#6f3d2d');
      if(sub){
        box(p,x+.085,neck-.18,z+forward+.167,.056,.061,.02,'#ffc955');
        box(p,x,neck-.299,z+forward+.181,.196,.031,.02,white);
      }
      tube(joint(0,neck+.22,forward+.01),joint(0,neck+.333,forward+.01),.125,sub?shirt:slate,.084);
      box(p,x,neck+.226,z+forward+.109,.21,.022,.159,sub?shirt:slate);
      box(p,x,neck+.256,z+forward+.125,.046,.033,.017,white);
      if(guard||camera){
        for(const d of [.15,.24])tube(joint(0,hip+d,forward*.4),joint(0,hip+d+.036,forward*.5),.191,white,.193);
        box(p,x-.084,neck-.194,z+forward+.183,.06,.084,.022,slate);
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
      poses.push({first,last:staff.count,o,tilt,phase:rng()*tau});
      const shadow=(u,v)=>joint(u,sub?.118:.016,v);
      const rim=i=>shadow(.28*Math.cos(i*tau/10),.45*Math.sin(i*tau/10));
      for(let i=0;i<10;i++)face(shadow(0,0),rim(i),rim(i+1),shadow(0,0),sub?'#20242b':'#254125');
    }
    for(const [a,team] of [[benchAngle-9,0],[benchAngle+9,1]]){
      const p=edge(a,7.8),w=7.15;
      box(p,0,.02,.14,w*2,.09,3.95,'#404951');
      box(p,0,.1,-1.64,w*2,2.18,.124,'#172533');
      for(const x of [-w,0,w]){
        for(const z of [-1.61,1.9])box(p,x,0,z,.086,2.49,.086,silver);
        tube(p(x,2.14,-1.63),p(x,2.64,1.95),.065,silver);
      }
      face(p(-w-.2,2.14,-1.83),p(w+.2,2.14,-1.83),p(w+.2,2.68,2.1),p(-w-.2,2.68,2.1),team);
      box(p,0,2.38,2.1,w*2+.4,.33,.09,team);
      box(p,0,2.37,2.118,w*2+.4,.042,.12,white);
      for(let i=-5;i<=5;i++){
        const x=i*1.036;
        box(p,x,.44,-.43,.78,.67,.12,team);
        if(i!==0&&i!==4)person(p,x,0,'sub',team,true);
      }
      person(p,5.76,1.1,'sub',team);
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
    for(let i=0;i<3;i++)person(shed,-2.95+i*1.2,0,'grounds','#328b6a');
    // Tarpaulin rolls, squeegees and a ride-on roller parked off the field.
    for(let i=0;i<3;i++){
      const h=i===2?.72:.3,z=i===2?0:i?.25:-.25;
      tube(shed(-9,h,z),shed(-4,h,z),.25,i===1?'#81b4d1':white,.25,10);
    }
    for(const x of [-2.68,-1.48]){
      tube(shed(x,.1,.52),shed(x-.05,1.69,.15),.025,silver);
      box(shed,x,.04,.52,.94,.12,.085,'#367093');
    }
    for(const x of [1.17,3.53])tube(shed(x,.51,-.85),shed(x,.51,.85),.5,'#424f51',.5,12);
    box(shed,2.37,.54,0,3.51,.55,1.39,'#e0a436');box(shed,1.62,1.09,0,1.63,.62,1.37,'#eda931');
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
    for(const x of [-8.48,-4.45])tube(shed(x,.52,-.34),shed(x,.52,.34),.47,'#366488',.47,9);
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
        for(const [offset,k] of staff.teams[i])for(let j=0;j<6;j++)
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
          float dx=position.x-pole.x, t=flight.x, strength=flight.w;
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
      for(const m of [roadMesh,town,lot,trees])if(m)m.material.color.setRGB(1+.09*w,1-.06*w,1-.19*w).multiplyScalar(1-.87*n);
      crew.material.color.setScalar(1-.23*n);cloth.color.setScalar(1-.28*n);
    }
    function view(camera,mode){
      const angle=mode==='photo'?17:mode==='crew'?crewAngle:benchAngle-9;
      const p=edge(angle,0);
      const skyline=['himalaya','cape','island','alpine','adelaide','galle','hagley'].includes(id)?0:bearing;
      const [eye,look,fov]={
        oval:[at(bearing,-108,87),at(bearing,47,47),58],
        district:[at(road-15,roadR-44,73),at(road+3,roadR+40,24),61],
        land:[at(skyline,-33,14),at(skyline,134,18),42],
        bench:[p(10,4.7,10),p(0,1.23,-7.6),35],
        crew:[p(6,4.5,10),p(-1,1.14,-6.57),36],
        photo:[p(-6,4.1,6),p(.1,1.08,-5.25),34]
      }[mode];
      camera.fov=fov;camera.updateProjectionMatrix();
      camera.position.set(eye[0],eye[1],centre+eye[2]);
      camera.lookAt(look[0],look[1],centre+look[2]);
    }
    return {still,light,animate,teams,view,
      dispose(){
        for(const m of parts){scene.remove(m);m.geometry.dispose();m.material.dispose();}
        for(const t of maps)t.dispose();
      }};
  }
  return {build};
})();
