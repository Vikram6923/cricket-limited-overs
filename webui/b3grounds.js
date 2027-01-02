/* Open cricket grounds and stadiums. Angles in degrees from the bowler's
   end, distances in metres from the square. Each layout owns its entire
   perimeter. Structures, vegetation and banks are batched independently. */
const B3GROUNDS = (() => {
  const plans={
    'adelaide oval':'adelaide', 'melbourne cricket ground':'melbourne',
    'sydney cricket ground':'sydney', 'hagley oval':'hagley', 'basin reserve':'basin',
    'bay oval':'park', 'seddon park':'park', 'university oval':'park', 'saxton oval':'park',
    'john davies oval':'alpine', 'queenstown events centre':'alpine',
    'newlands':'cape', 'galle international stadium':'galle',
    'himachal pradesh cricket association stadium':'himalaya',
    'narendra modi stadium':'motera', 'dubai international cricket stadium':'dubai',
    'warner park':'island', "lord's":'lords'
  };
  function layout(name){
    const key=name.trim().toLowerCase().replaceAll('’',"'");
    return Object.prototype.hasOwnProperty.call(plans,key)?plans[key]:null;
  }
  const rad=Math.PI/180;
  const at=(a,r,y)=>[Math.sin(a*rad)*r,y,-Math.cos(a*rad)*r];
  function randomStream(seed){
    return ()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  }

  // Four independent tree silhouettes. Layer branch structure, shaded
  // crowns and small sunlit leaf clusters on a transparent atlas.
  function canopy(g,w,h){
    const rand=randomStream(9107);
    function line(x,y,u,v,width,col){
      g.strokeStyle=col;g.lineWidth=width;g.beginPath();g.moveTo(x,y);g.lineTo(u,v);g.stroke();
    }
    function leaf(x,y,r,c){
      g.fillStyle=c;g.beginPath();g.ellipse(x,y,r,r*.73,0,0,Math.PI*2);g.fill();
    }
    for(let i=0;i<4;i++){
      g.save();g.translate(i*512+256,0);g.lineCap='round';
      if(i===3){
        for(let j=0;j<25;j++){
          const t=j/25;
          line(-40*(1-t)**2,518-369*t,-40*(1-t-.04)**2,518-369*(t+.04),11-5*t,'#74583d');
        }
        for(let j=0;j<19;j++){
          const a=j*2.4,dx=Math.cos(a)*(165+rand()*50),dy=Math.sin(a)*116+38;
          for(let k=0;k<52;k++){
            const t=k/52,x=dx*t,y=150+dy*t-230*t*(1-t),size=(12+rand()*26)*Math.sin(t*Math.PI);
            line(x,y,x+Math.sign(dx)*size*.64,y+size,3,j%3?'#24451f':'#537331');
            line(x,y,x-Math.sign(dx)*size*.38,y+size*.9,2,'#1d391e');
          }
        }
      }else{
        const green=i===2?['#182b2a','#203c2a','#295033','#39623c','#59824b']:
          ['#142619','#1b351e','#304b23','#4f6a2a','#6a893d'];
        line(0,517,6,180,i===0?33:20,'#4e4132');
        for(let j=0;j<34;j++){
          const u=rand()*2-1,x=u*180,y=82+u*u*100+rand()*173;
          line(0,410-rand()*95,x*.6,y+45,6+rand()*9,'#443a30');
          line(x*.6,y+45,x,y,5,'#443a30');
        }
        for(let j=0;j<125;j++){
          const u=rand()*2-1,x=u*175,y=77+u*u*123+rand()*(250-u*u*156);
          const size=32+rand()*38;
          for(let k=0;k<64;k++){
            const t=rand()*6.28,r=rand()*size,dx=Math.sin(t)*r,dy=Math.cos(t)*r;
            const tone=Math.max(0,Math.min(4,Math.floor(1.2+rand()*2-dy/size*1.8-dx/size-y/320)));
            leaf(x+dx,y+dy,5+rand()*12,green[tone]);
            for(let l=0;l<4;l++)leaf(x+dx+rand()*34-17,y+dy+rand()*30-15,1+rand()*3,green[tone]);
          }
        }
      }
      g.restore();
    }
  }

  function build(T,scene,R,centre,canvasTex,atlas,style,crowd,glazing){
    const id=style.layout, rand=randomStream(style.seed+id.length*391);
    const parts=[],textures=[],lighting=[],colours=new Map(),lamps=[];
    const dusk={value:0};
    const rgb=c=>{
      if(!colours.has(c))colours.set(c,new T.Color(c).toArray());
      return colours.get(c);
    };
    const texture=(...args)=>{const t=canvasTex(...args);textures.push(t);return t;};
    // Batch triangle positions and radiance on the CPU. One draw per material.
    function batch(map=null,cutout=false){
      const pos=[],day=[],night=[],uv=[];
      function quad(a,b,c,d,colour,dark,coords,shade){
        const lit=rgb(colour),dim=dark==='lamp'?[4.8,5.1,5.3]:dark?rgb(dark):lit.map(v=>v*.23);
        const pts=[a,b,c,d];
        for(const i of [0,1,2,0,2,3]){
          pos.push(...pts[i]);
          if(coords)uv.push(...coords[i]);
          if(!shade){day.push(...lit);night.push(...dim);continue;}
          for(let k=0;k<3;k++){
            day.push(lit[k]*shade[i]);
            night.push(dim[k]*(.25+.75*shade[i]));
          }
        }
      }
      function finish(){
        if(!pos.length)return;
        const geom=new T.BufferGeometry();
        geom.setAttribute('position',new T.Float32BufferAttribute(pos,3));
        if(uv.length)geom.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
        geom.setAttribute('color',new T.Float32BufferAttribute(day,3));
        geom.setAttribute('afterDark',new T.Float32BufferAttribute(night,3));
        const m=new T.Mesh(geom,new T.MeshBasicMaterial({map,vertexColors:true,side:T.DoubleSide,alphaTest:cutout ? .43 : 0}));
        m.position.z=centre;scene.add(m);parts.push(m);
        m.material.onBeforeCompile=sh=>{
          sh.uniforms.dusk=dusk;
          sh.vertexShader='uniform float dusk; attribute vec3 afterDark;\n'+sh.vertexShader.replace(
            '#include <color_vertex>','#include <color_vertex>\n vColor.rgb=mix(vColor.rgb,afterDark,dusk);');
        };
        return m;
      }
      return {quad,finish};
    }
    // Fine weathering and expansion joints follow the structure in metres.
    // No additional draw call, including on the close side of the oval.
    const finish=texture(256,256,(g,w,h)=>{
      const r=randomStream(6472);
      g.fillStyle='#f3f3f3';g.fillRect(0,0,w,h);
      for(let i=0;i<1300;i++){
        g.fillStyle=i%2?'#2020200a':'#ffffff60';
        g.fillRect(r()*w,r()*h,1+12*r(),1+29*r());
      }
      for(let i=0;i<6;i++){
        g.fillStyle='#16191c23';g.fillRect(i*w/6,0,1.3,h);
        g.fillStyle='#ffffffcc';g.fillRect(i*w/6+1.4,0,1,h);
      }
    },{repeat:[1,1]});
    const structure=batch(finish);
    function face(a,b,c,d,colour,dark,coords,shade){
      const u=b[0]-a[0],v=b[2]-a[2],length=Math.hypot(u,v)||1;
      const tex=p=>[(p[0]*u+p[2]*v)/(length*6),(p[1]+.37*p[2]-.21*p[0])/6];
      structure.quad(a,b,c,d,colour,dark,[tex(a),tex(b),tex(c),tex(d)],shade);
    }
    // Share one pair of day/night room textures across the full ground.
    let windows,rooms;
    function glass(a,b,c,d,l,u,row=0,shade=[1,1,.65,.65]){
      if(!windows){
        rooms=[glazing(texture,false),glazing(texture,true)];
        windows=batch(rooms[0]);
      }
      const t=row*.5;
      windows.quad(a,b,c,d,'#ffffff','#ffffff',[[l,t+.004],[u,t+.004],[u,t+.496],[l,t+.496]],shade);
    }
    const white='#f6f2de',steel='#92a4aa',ink='#162c3d',slate='#41505a',gold='#d9af60';
    const edge=(a,b,r,y,h,c,n)=>face(at(a,r,y),at(b,r,y),at(b,r,y+h),at(a,r,y+h),c,n);
    const slope=(a,b,r,y,s,z,c,n)=>face(at(a,r,y),at(b,r,y),at(b,s,z),at(a,s,z),c,n);
    function beam(p,q,w,c,n){
      const [x,y,z]=p,[u,v,t]=q;
      const d=Math.hypot(u-x,v-y)||1,dx=w*.5*(y-v)/d,dy=w*.5*(u-x)/d;
      face([x+dx,y+dy,z],[u+dx,v+dy,t],[u-dx,v-dy,t],[x-dx,y-dy,z],c,n);
      face([x,y,z-w*.5],[u,v,t-w*.5],[u,v,t+w*.5],[x,y,z+w*.5],c,n);
    }
    // Flat facades are tangent to the oval at their own centre line.
    function local(angle,r){
      const [sx,,sz]=at(angle,1,0);
      return (x,y,z=0)=>[sx*(r-z)-sz*x,y,sz*(r-z)+sx*x];
    }
    function rectangle(p,x,y,w,h,z,c,n){
      face(p(x,y,z),p(x+w,y,z),p(x+w,y+h,z),p(x,y+h,z),c,n);
    }
    const sections=[],seats=[],uv=[],phases=[],exposure=[],vec=new T.Vector3();
    function section(a){
      const group={angle:((a+360)%360)*rad,ids:[],bounds:new T.Box3()};
      sections.push(group);return group;
    }
    function spectator(group,a,r,y,size=1,light=1){
      const who=Math.floor(rand()*128),base=seats.length/3,phase=rand();
      const h=(1.65+.4*rand())*size,half=.42*size/r/rad;
      for(const [u,v] of [[0,0],[1,0],[1,1],[0,1]]){
        const p=at(a+(2*u-1)*half,r,y+v*h);
        group.bounds.expandByPoint(vec.fromArray(p));seats.push(...p);
        uv.push((who%16+.02+u*.96)/16,1-(Math.floor(who/16)+.985-v*.97)/16);
        phases.push(phase,v,a*rad);
        exposure.push(light*(.77+.32*phase)*(v?1.09:.73));
      }
      group.ids.push(base,base+1,base+2,base,base+2,base+3);
    }

    let forest,grass;
    function tree(a,r,y,w,h,type=0){
      if(!forest){
        const map=B3PAINT.stadiumTex('canopy');
        if(map)textures.push(map);
        forest=batch(map || texture(2048,512,canopy),true);
      }
      const p=local(a,r),flip=Math.sin(a*3.71)<0;
      const l=(type+(flip ? .992 : .008))/4,u=(type+(flip ? .008 : .992))/4;
      const sun=.74+.24*Math.cos((a+36)*rad);
      const lean=type===3?Math.sin(a*3.4)*w*.23:0;
      forest.quad(p(-w/2,y),p(w/2,y),p(w/2+lean,y+h),p(-w/2+lean,y+h),'#eef6e6','#748498',
        [[l,0],[u,0],[u,1],[l,1]],[.45,.32,sun*.82,sun*1.28]);
    }
    function grove(a,b,palms=false){
      for(let i=a;i<b;i+=palms?4+rand()*9:3+rand()*4){
        const h=palms?14+rand()*11:15+rand()*18;
        tree(i,116+rand()*14,0,h*(palms ? .55+.16*Math.cos(i) : 1+rand()*.55),h,palms?3:Math.floor(rand()*3));
      }
    }
    function hedge(a,b){
      for(let i=a;i<b;i+=3){
        const height=7+rand()*5;
        tree(i,136+rand()*3,0,13+rand()*9,height,Math.floor(rand()*3));
        edge(i,i+3,138,0,8.5+1.3*Math.sin(i*rad*9),'#294128','#10202b');
      }
    }
    function bank(start,end,rise=5,density=.7){
      if(!grass)grass=batch(texture(512,256,(g,w,h)=>{
        const r=randomStream(4521);
        g.fillStyle='#7b9a47';g.fillRect(0,0,w,h);
        for(let i=0;i<35000;i++){
          g.fillStyle=r()<.5?'#e2d98e3d':'#183e2245';g.fillRect(r()*w,r()*h,1+r()*4,1+r()*3);
        }
        for(let i=0;i<300;i++){
          const x=r()*w,y=r()*h,d=5+r()*36;
          const spot=g.createRadialGradient(x,y,0,x,y,d);
          spot.addColorStop(0,i%2?'#122a1645':'#e3de7c32');spot.addColorStop(1,'#00000000');
          g.fillStyle=spot;g.fillRect(x-d,y-d,d*2,d*2);
        }
        const tint=g.createLinearGradient(0,0,0,h);
        tint.addColorStop(0,'#183c3099');tint.addColorStop(.28,'#34461b00');tint.addColorStop(1,'#3453146a');
        g.fillStyle=tint;g.fillRect(0,0,w,h);
      },{repeat:[1,1]}));
      const height=(a,t)=>.33+rise*(.92+.08*Math.cos(a*rad*7))*t*(1.3-.3*t);
      const point=(a,t,h=0)=>at(a,R+22*t,height(a,t)+h);
      const count=Math.ceil((end-start)/10);
      for(let i=0;i<count;i++){
        const arc=(end-start)/count,a=start+i*arc,b=a+arc;
        const group=section(a+arc/2);
        for(let j=0;j<5;j++)for(let k=0;k<5;k++){
          const l=a+arc*j/5,u=l+arc/5,t=k/5,s=t+.2;
          const shadow=(a,v)=>1-.55*T.MathUtils.smoothstep(v+.18*Math.sin(a*.43)+.08*Math.cos(a*1.77),.52,1);
          grass.quad(point(l,t),point(u,t),point(u,s),point(l,s),'#edf5da','#98aec4',
            [[j/5,t],[j/5+.2,t],[j/5+.2,s],[j/5,s]],[shadow(l,t),shadow(u,t),shadow(u,s),shadow(l,s)]);
          if(k===4)slope(l,u,R+22,height(l,1),R+33,0,'#466129');
        }
        // Small groups on rugs with gaps between them and a walking path.
        for(let row=0;row<9;row++){
          const t=.09+row*.099;
          const shift=rand()*.062;
          for(let slot=0;slot<4;slot++){
            if(rand()>density)continue;
            const l=a+arc*(.014+shift+slot*.231+rand()*.055),u=l+.15*arc,v=t+rand()*.072;
            const rug=rand()<.3?['#a36957','#537fa4','#d0bf8a','#a74f61'][Math.floor(rand()*4)]:'#40572b';
            face(point(l,v-.025,.055),point(u,v-.025,.055),point(u,v+.031,.055),point(l,v+.031,.055),rug);
            const n=1+Math.floor(rand()*3);
            for(let j=0;j<n;j++){
              const x=l+(j+.4+rand()*.19)*(u-l)/n,d=v+.018*rand();
              spectator(group,x,R+22*d,height(x,d)+.03,.9+rand()*.24,1-.35*d);
              const sunward=.18*Math.cos(x*rad);
              face(point(x-.2,d-.016,.076),point(x+.2,d-.016,.076),
                point(x+.23+sunward,d+.018,.076),point(x-.13+sunward,d+.018,.076),'#334327');
            }
            if(row===8 && slot===1 && rand()<.41){
              const p=local(l,R+22*v),y=height(l,v)+1.65;
              beam(p(0,y-1.65),p(0,y),.06,white);
              const top=p(0,y+.39);
              for(let k=0;k<8;k++){
                const e=t=>p(Math.cos(t*Math.PI/4)*1.25,y,Math.sin(t*Math.PI/4)*1.25);
                face(e(k),top,e(k+1),e(k),k%2?white:style.band);
              }
            }
          }
        }
        for(let j=0;j<15;j++)edge(a+arc*j/15,a+arc*(j+.29)/15,R-.15,0,.95,white);
        for(const y of [.25,.7])edge(a,b,R-.17,y,.095,white);
        edge(a,b,R+21.9,height(a,1),.22,'#b9c5ac');
      }
    }
    // Free-standing decks, including the exposed ends and the underside
    // of the roof. Each section may have a different rake and depth.
    function deck(start,end,r,y,rows,step,base,roof='',fill=.91){
      const count=Math.ceil((end-start)/10),arc=(end-start)/count,back=r+rows*.89,top=y+rows*step;
      for(let j=0;j<count;j++){
        const a=start+j*arc,b=a+arc,group=section(a+arc/2);
        face(at(a,r,y),at(b,r,y),at(b,back,top),at(a,back,top),base,null,null,[.76,.76,.28,.28]);
        if(y>8){
          // Glazed suites recessed between tiers, with a deep shadow line.
          const z=r+2;
          edge(a,b,z+.4,y-3.8,3.2,ink);
          const l=(j%5)/5;
          glass(at(a,z,y-3.3),at(b,z,y-3.3),at(b,z,y-.92),at(a,z,y-.92),l,l+.2,j%2);
          slope(a,b,r,y-.88,z,y-.92,slate);
          for(let u=0;u<4;u++){
            const t=a+arc*u/4;
            beam(at(t,z-.1,y-3.25),at(t,z-.1,y-.91),.15,steel);
          }
        }
        edge(a,b,r,y-.84,.85,j%3===0?style.band:ink);
        edge(a,b,r-.06,y-.07,.12,white);
        edge(a,b,r-.04,y+.63,.06,steel);
        for(let k=0;k<9;k++){
          const t=a+k*arc/9;
          beam(at(t,r-.09,y),at(t,r-.09,y+.66),.075,steel);
        }
        edge(a,b,back,top,1.2,slate);
        const pt=(angle,t,h=0)=>at(angle,r+t*.89,y+t*step+h);
        const gate=Math.floor(rows*.36);
        if(rows>9){
          const l=a+.43*arc,u=a+.63*arc,d=r+gate*.89-.15,z=y+gate*step;
          edge(l,u,d,z,2.25,'#0c1a24','#040911');
          edge(l,u,d-.1,z+2.25,.22,steel);
          edge(l+.63,u-.63,d-.12,z+2.04,.16,'#c0dccf','#bef7c4');
          for(const t of [l,u]){
            face(pt(t,gate),pt(t,gate,2.5),pt(t,gate+4,.3),pt(t,gate+4),slate);
            beam(pt(t,gate,2.5),pt(t,gate+4,.3),.1,steel);
          }
        }
        for(const u of [a,b])if(u===a && !j || u===b && j===count-1)
          face(at(u,r,0),pt(u,0),pt(u,rows),at(u,back,0),slate);
        for(let k=0;k<rows;k++){
          const n=Math.round((r+k*.89)*rad*arc/.66);
          const x=a+arc*.085;
          // the seats' slab is flat from a to b, so it stands up to 11 cm inside the curve at x: 5 cm was inside it
          face(pt(a,k,.1),pt(x,k,.24),pt(x,k+1,.24),pt(a,k+1,.1),k%3?steel:white);
          if(k%3===0)beam(pt(x,k),pt(x,k,.85),.08,white);
          if(k%2===0)edge(x,b,r+k*.89,y+k*step,.21,base);
          for(let i=0;i<n;i++){
            const t=(i+.5)/n;
            if(t<.092 || (rows>9 && k>=gate && k<gate+4 && t>.415 && t<.645) || rand()>fill)continue;
            const shade=(roof ? .62 : .38)*T.MathUtils.smoothstep(k/rows,.21,.94);
            spectator(group,a+t*arc,r+(k+.3)*.89,y+(k+.3)*step+.06,1,1-shade);
          }
        }
        beam(pt(a+arc*.085,0,.86),pt(a+arc*.085,rows,.86),.085,white);
        if(!roof)continue;
        const reach=roof==='halo'?18:roof==='shade'?11:16;
        const lift=roof==='halo'?2.65:4.4;
        const h=top+lift;
        const tip=t=>at(a+t*arc,back-reach,h+
          (roof==='sail'?3*Math.abs(2*t-1):roof==='shell'?3*Math.sin(Math.PI*(j+t)/3):0));
        const tail=t=>at(a+t*arc,back+2,h+1.6);
        beam(at(a,back,top-.5),tail(0),.42,slate);
        beam(at(a,back,top+.25),tip(0),.38,slate);
        if(roof==='shell'){
          edge(a,b,back+.5,top,4,ink);
          for(let i=0;i<5;i++)edge(a,b,back+.42,top+i*.71,.31,slate);
          beam(tip(0),tail(0),.37,steel);
          beam(tip(0),tip(1),.46,slate);
          const low=t=>{const [x,y,z]=tip(t);return [x,y-1.05,z];};
          beam(low(0),low(1),.22,slate);
          for(let i=0;i<6;i++){
            beam(tip(i/6),low((i+.5)/6),.145,slate);
            beam(tip((i+1)/6),low((i+.5)/6),.145,slate);
          }
        }
        for(let k=0;k<6;k++){
          const l=k/6,u=(k+1)/6;
          face(tip(l),tip(u),tail(u),tail(l),roof==='shade'?style.clad:k%2?'#e9ebde':'#d3dbd9','#586c84');
          beam(tip(l),tip(u),.33,white);
          if(roof==='shell'||roof==='sail'){
            beam(tip(l),tail(u),.18,steel);beam(tip(u),tail(l),.18,steel);
          }
          if(roof==='halo'){
            const left=a+arc*(l+.012),right=a+arc*(u-.012),radius=back-reach;
            if(k===2)lamps.push(at((left+right)/2,radius,h-.3));
            // in front of the white beam along the roof's edge (17 cm each way): inside it the lights flickered
            edge(left,right,radius-.25,h-.62,.65,'#edeed7','lamp');
            edge(left,right,radius-.33,h-.36,.07,steel,'#acc6ee');
            face(at(left,radius,h-.2),at(right,radius,h-.2),at(right,radius+3,h+.04),at(left,radius+3,h+.04),
              '#e2e3d8','#d2e3ff',null,[1,1,.05,.05]);
          }
        }
      }
    }
    // Local pavilions with deep verandas and pitched or tensile roofs.
    function pavilion(a,r,w,floors,kind,base=1){
      const p=local(a,r),half=w/2,h=base+floors*4.2;
      const heritage=kind==='heritage',tile=kind==='tile',colour=heritage?'#386c5d':tile?'#af4234':'#e6e6db';
      const guests=section(a),detail=randomStream(Math.round(973+w+r));
      rectangle(p,-half,0,w,base+.2,0,slate);
      for(let i=0;i<floors;i++){
        const y=base+i*4.2,n=Math.round(w/3.6);
        rectangle(p,-half,y,w,4.2,0,ink);
        glass(p(-half,y+.36,.075),p(half,y+.36,.075),p(half,y+4.1,.075),p(-half,y+4.1,.075),0,
          Math.min(1,w/64),i%2);
        // The balcony is occupied. Map its straight front back to the
        // spectator system's radial coordinates so cameras agree at the sides.
        for(let k=0;k<w/.68-1;k++){
          if(detail()<(heritage ? .16 : .44))continue;
          const [x,,z]=p(.62+k*.68-half,y,2.52+detail()*.35);
          spectator(guests,Math.atan2(x,-z)/rad,Math.hypot(x,z),y+.26,1,.68);
        }
        for(let j=0;j<n;j++){
          const x=-half+j*w/n;
          rectangle(p,x,y,.18,4.17,.2,slate);
          rectangle(p,x,y+3.45,w/n,.13,.21,steel);
          rectangle(p,x,y,.22,4.2,3.2,heritage?white:steel);
          rectangle(p,x+.21,y,.11,4.2,3.19,slate);
          rectangle(p,x-.085,y+3.79,.41,.36,3.28,heritage?white:steel);
          if(heritage){
            for(const s of [-1,1])beam(p(x,y+3,3.2),p(x+s*1.25,y+4.1,3.2),.13,white);
          }
        }
        face(p(-half,y,0),p(half,y,0),p(half,y,3.5),p(-half,y,3.5),steel);
        rectangle(p,-half,y-.19,w,.19,3.51,ink);
        rectangle(p,-half,y,w,.42,3.51,heritage?white:tile?gold:style.band);
        rectangle(p,-half,y+.42,w,.12,3.53,steel);
        rectangle(p,-half,y+1.21,w,.1,3.52,white);
        const bars=n*(heritage?14:5);
        for(let j=0;j<bars;j++)rectangle(p,-half+j*w/bars,y+.52,.068,.69,3.51,white);
        face(p(-half,y+4.15,0),p(half,y+4.15,0),p(half,y+4.15,3.54),p(-half,y+4.15,3.54),'#27333c');
      }
      for(const x of [-half,half])face(p(x,0,0),p(x,0,-10),p(x,h,-10),p(x,h,0),slate);
      const n=kind==='fabric'?5:heritage?3:1;
      for(let j=0;j<n;j++){
        const l=-half+w*j/n,u=l+w/n;
        const front=t=>p(l+(u-l)*t,h+(kind==='fabric'?3.3*Math.abs(2*t-1):0),6);
        const ridge=t=>p(l+(u-l)*t,h+(kind==='fabric'?1:4),-4);
        for(let k=0;k<10;k++){
          const f=k/10,t=f+.1;
          face(front(f),front(t),ridge(t),ridge(f),colour,null,null,[.68,.68,1.24,1.24]);
          beam(front(f),front(t),.29,tile?gold:white);
          beam(front(f),ridge(f),.127,kind==='fabric'?steel:'#273d42');
          if(heritage)beam(front(f+.05),ridge(f+.05),.067,'#618073');
        }
        if(heritage){
          const x=(l+u)/2;
          const gw=Math.min(4.2,(u-l)*.43),gh=gw*.73;
          face(p(x-gw,h,6),p(x,h+gh,6),p(x+gw,h,6),p(x-gw,h,6),'#cabfa4');
          for(const s of [-1,1]){
            beam(p(x+s*gw,h,6.1),p(x,h+gh,6.1),.36,white);
            face(p(x+s*gw,h,6),p(x,h+gh,6),p(x,h+gh,-1),p(x+s*gw,h+1.97,-1),s>0?'#193c34':colour);
          }
          for(let k=-3;k<=3;k++)rectangle(p,x+gw*(k*.14-.043),h+.18,gw*.086,gh*(.62-.1*Math.abs(k)),6.04,slate);
          beam(p(x,h+gh,6.1),p(x,h+gh+1.2,6.1),.135,white);
        }
        if(kind==='fabric'){
          beam(p(l,h,0),p(l,h+6,1),.2,steel);
          beam(p(l,h+6,1),front(0),.105,slate);
        }
      }
      if(tile)for(let i=0;i<2;i++){
        const t=h+3+i*3,d=half*(.63-.22*i);
        rectangle(p,-d,t,d*2,3,0,'#eee1bb');
        face(p(-d-2,t+1,3),p(d+2,t+1,3),p(d-1,t+4,-2),p(1-d,t+4,-2),colour);
        rectangle(p,-d-2,t+1,d*2+4,.28,3,gold);
      }
    }
    function spire(p,x,y,w,h,stone){
      rectangle(p,x-w/2,y,w,h,0,stone);
      rectangle(p,x,y,w/2,h,.015,'#826f5e');
      for(const s of [-1,1]){
        const pier=x+s*w*.43;
        rectangle(p,pier-.34,y,.68,h+.8,.08,'#cdbb99');
        rectangle(p,pier+.2,y,.22,h+.8,.11,'#63534b');
        if(h>6){
          for(let k=1;k<=3;k++){
            const u=x+s*k*w*.106;
            rectangle(p,u-.29,y+h*.66,.58,h*.22,.09,slate);
            face(p(u-.29,y+h*.88,.09),p(u,y+h*.93,.09),p(u+.29,y+h*.88,.09),p(u-.29,y+h*.88,.09),slate);
          }
          face(p(pier-.51,y+h,.2),p(pier,y+h+3,.2),p(pier+.51,y+h,.2),p(pier-.51,y+h,.2),stone);
          for(const f of [.36,.59,.93])rectangle(p,x-w/2,y+h*f,w,.38,.15,'#ddc6a0');
        }
        face(p(x+s*w*.59,y+h,0),p(x,y+h+w*1.95,0),p(x,y+h,0),p(x,y+h,0),s===1?slate:steel);
        beam(p(x+s*w*.28,y+h,.1),p(x,y+h+w*1.94,.1),.17,ink);
      }
      rectangle(p,x-w*.55,y+h,w*1.1,.5,.12,'#d7c093');
    }
    function cathedral(){
      const p=local(10,235);
      rectangle(p,-17,3,34,20,0,'#b59875');
      face(p(-14,23,0),p(0,35,0),p(14,23,0),p(-14,23,0),'#c6ae8c');
      for(const s of [-1,1])spire(p,s*8,10,8,22,'#c6a788');
      for(let i=-2;i<=2;i++)rectangle(p,i*1.2-.36,21,.72,8-Math.abs(i),.1,slate);
      for(let i=0;i<16;i++){
        const edge=t=>p(Math.cos(t*Math.PI/8)*1.55,30.1+Math.sin(t*Math.PI/8)*1.55,.14);
        face(edge(i),edge(i+1),p(0,30.1,.14),p(0,30.1,.14),ink);
        beam(edge(i),edge(i+1),.22,white);
      }
    }
    function ramparts(){
      const p=local(0,134);
      for(let j=-17;j<17;j++){
        const x=j*5,y=11+.55*Math.cos(j*.48);
        rectangle(p,x,0,5,y,0,'#776f5b');
        rectangle(p,x,y,5,1,.1,'#97904e');
        for(let k=0;k<18;k++)rectangle(p,x+rand()*4,y*rand(),1,.27,.05,k%2?'#948572':'#665e51');
      }
      const q=local(-10,130);
      // The battered stone base projects forward from the rampart.
      face(q(-6,0,1),q(6,0,1),q(4,10,.2),q(-4,10,.2),'#857359');
      rectangle(q,-4.35,9.5,8.7,.55,.45,'#ac986e');
      rectangle(q,-3,9.8,6,16.2,0,'#b09576');
      rectangle(q,.27,10,2.73,16,.01,'#897357');
      for(const s of [-1,1]){
        rectangle(q,s*2.67-.23,10,.46,16,.04,'#c6b592');
        rectangle(q,s*1.82-.18,10,.36,16,.04,'#8e795f');
      }
      for(let i=0;i<15;i++)rectangle(q,-2.7,10.4+i,5.4,.066,.055,'#735d4e');
      for(let i=0;i<4;i++){
        rectangle(q,-3.3,11+i*4.8,6.6,.35,.12,'#e0d0a7');
        if(i<2){
          rectangle(q,-.63,12.38+i*4,1.26,2.5,.12,'#d0bea3');
          rectangle(q,-.5,12.6+i*4,1,2,.15,ink);
        }
      }
      for(let i=0;i<32;i++){
        const t=i*Math.PI/16,u=t+Math.PI/16;
        const mark=(t,r,z)=>q(r*Math.cos(t),23+r*Math.sin(t),z);
        face(q(0,23,1),mark(t,1.78,1),mark(u,1.78,1),q(0,23,1),white);
        beam(mark(t,1.82,1.02),mark(u,1.82,1.02),.22,ink);
      }
      for(const s of [-1,1]){
        beam(q(0,23,1.2),q(s,23.7,1.2),.2,ink);
        rectangle(q,s*2.65-.24,26,.48,2,0,'#b59a74');
      }
    }
    // Distant relief is terrain in world space, below the sky dome.
    function mountains(land){
      const snow=land==='himalaya'||land==='alpine',cape=land==='cape';
      // Erode a continuous ridgeline with several octaves of noise. Each
      // layer has its own depth, lighter haze on the distant rock and a
      // shadowed base. Bake the fine detail once rather than per frame.
      const noiseSeed=randomStream(5726+style.seed);
      const field=Float32Array.from({length:65536},()=>noiseSeed()-.5);
      const noise=(x,y)=>{
        const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,k=i+256*j;
        return (1-v)*((1-u)*field[k&65535]+u*field[(k+1)&65535])+
          v*((1-u)*field[(k+256)&65535]+u*field[(k+257)&65535]);
      };
      for(let layer=0;layer<3;layer++){
        // Keep even the foot of the nearest hill beyond the street grid.
        // Preserve the skyline's angular height from the centre wicket.
        const r=565-layer*40,scale=r/(326-layer*52);
        const rolling=land==='basin'||land==='hagley';
        const start=land==='basin'?76:land==='hagley'?158:0;
        const peak=a=>{
          const x=a*rad,coarse=noise(a*.27,layer+1)*2.5;
          const rough=coarse+noise(a*1.5,1)*1.3+noise(a*6,2)*.6;
          if(layer)return (layer===1?24:13)+5*Math.sin(9*x+layer)+3*Math.cos(x*17)+rough*.8;
          if(rolling)return (land==='basin'?52:31)+9*Math.sin(x*5)+4*Math.cos(x*13)+rough*.61;
          const spur=(x,h,w)=>h*Math.max(0,1-Math.abs(a-x)/w);
          if(cape)return 17+42*Math.min(1,Math.max(0,(23-Math.abs(a+6))/8))+
            spur(22,38,12)+spur(-31,14,8)+rough*.73;
          if(!snow)return 33+8*Math.sin(7*x)+spur(-6,17,13)+spur(16,13,19)+rough;
          return 41+7*Math.sin(9*x)+4*Math.cos(17*x)+rough*1.65+
            spur(1,20,6)+spur(-6,21,6)+spur(12,26,9)+spur(-24,16,9)+spur(38,22,11);
        };
        const map=texture(layer?1024:2048,layer?96:256,(g,w,h)=>{
          const image=g.createImageData(w,h),data=image.data;
          const base=layer===2?[32,54,41]:layer?[48,72,69]:snow?[49,71,99]:cape?[88,80,74]:[66,88,62];
          for(let x=0;x<w;x++){
            const angle=(x/w-.5)*154,crest=peak(angle);
            for(let y=0;y<h;y++){
              const v=y/h,z=crest*(1-v),i=(y*w+x)*4;
              const dx=x+9*noise(x*.022,y*.02)+v*(cape?15:63)*Math.sin(angle*.43);
              const r1=noise(dx/34,y/60),r2=noise(dx/9,y/26),grit=noise(x/2,y/2);
              // Vertical fissures break up the rock, snow gathers on ledges.
              const rib=noise(dx/8,y/74)+noise(dx/3,y/39)*.46;
              const rock=.51*r1+.35*r2+.19*grit+.32*rib;
              // Beds of rock a few pixels deep, never one: finer than the
              // picture they turn into a weave. They dip and bend.
              const bed=z+5*noise(dx/90,y/70);
              const strata=noise(dx/30,bed*.38)*.3;
              // Serrated spurs alternate lit faces with steep blue gullies.
              const spur=noise(dx*.043+v*2.8,v*4.8)-noise(dx*.043+v*2.8+.72,v*4.8);
              const ridge=spur*.64+.53*noise(dx*.13,v*12)+.24*grit;
              const ice=snow&&!layer?T.MathUtils.clamp((z-37+rock*24+strata*13+rib*18+ridge*14)/4,0,1):0;
              const ledges=cape ? .5*noise(dx/64,bed*.3)+.24*noise(dx/26,bed*.83) : 0;
              const shade=(rock+strata+ridge+ledges+noise(x,y)*.07)*(layer||rolling ? .54 : 1.03);
              for(let k=0;k<3;k++){
                const stone=cape && !layer && v>.44+.38*rock?[51,64,48][k]:base[k];
                const ground=stone*(1+shade)+7*(1-v);
                data[i+k]=ground*(1-ice)+ice*([162,180,204][k]+shade*133);
              }
              data[i+3]=255;
            }
          }
          g.putImageData(image,0,0);
        });
        const terrain=batch(map),steps=layer?196:570;
        const ridge=(a,t)=>at(a+start,r-(1-t)*25+noise(a*.14,t*2)*12,
          -.5+scale*peak(a)*t*Math.min(1,(77-Math.abs(a))/16));
        for(let i=0;i<steps;i++){
          const u=i/steps,v=(i+1)/steps,a=(u-.5)*154,b=(v-.5)*154;
          for(let j=0;j<5;j++){
            const l=j/5,h=l+.2;
            terrain.quad(ridge(a,l),ridge(b,l),ridge(b,h),ridge(a,h),'#ffffff','#242d47',
              [[u,l],[v,l],[v,h],[u,h]],[.55+.45*l,.55+.45*l,.55+.45*h,.55+.45*h]);
          }
        }
        const mesh=terrain.finish();
        mesh.name='Distant terrain';
        // Distant land has its own aerial perspective, preserving more
        // contrast near a ridge crest than the horizontal stadium haze.
        const compile=mesh.material.onBeforeCompile;
        mesh.material.onBeforeCompile=sh=>{
          compile(sh);
          sh.vertexShader=sh.vertexShader.replace('#include <fog_vertex>',
            '#include <fog_vertex>\n#ifdef USE_FOG\n vFogDepth*='+(.69/scale).toFixed(4)+';\n#endif');
        };
        mesh.material.customProgramCacheKey=()=>'ridge-'+layer;
      }
    }
    let score;
    function scoreboard(angle,r,y,width,heritage=false){
      const h=width*(heritage ? .65 : .46),p=local(angle,r);
      const surround=heritage?'#243c31':ink;
      if(!['melbourne','dubai','motera','sydney'].includes(id))
        for(const x of [-.42,.42])rectangle(p,width*x-.4,0,.8,y,0,slate);
      rectangle(p,-width/2-.45,y-.4,width+.9,h+.8,0,surround);
      for(const s of [-1,1]){
        const x=s*(width/2+.37);
        face(p(x,y-.4,0),p(x,y+h+.45,0),p(x,y+h+.45,-2.5),p(x,y-.4,-2.5),slate);
        rectangle(p,x-.11,y-.42,.22,h+.86,.17,s<0?steel:ink);
      }
      rectangle(p,-width/2-.45,y-.43,width+.9,.14,.19,slate);
      if(heritage){
        rectangle(p,-width/2-.75,y+h+.25,width+1.5,.48,.13,'#c4b891');
        rectangle(p,-width/2-.75,y+h+.48,width+1.5,.27,.24,'#475546');
        for(let j=0;j<3;j++){
          const u=y+h*[.195,.418,.74][j];
          rectangle(p,-width/2-.2,u,width+.4,.105,.28,'#586452');
          rectangle(p,-width/2-.2,u-.13,width+.4,.1,.25,'#14241e');
        }
        for(const s of [-1,1]){
          const x=s*width*.46;
          rectangle(p,x-.13,y+h,.27,5.3,0,slate);
          rectangle(p,x,y+h,.11,5.3,.02,white);
          face(p(x,y+h+3.7,.05),p(x+2.45,y+h+3.42,.4),p(x+2.45,y+h+4.65,.4),p(x,y+h+5,.05),s>0?'#23457a':'#d5a536');
        }
        face(p(-4,y+h+.72,0),p(0,y+h+3.2,0),p(4,y+h+.72,0),p(-4,y+h+.72,0),surround);
      }
      const map=texture(1024,heritage?672:480,()=>{});
      map.generateMipmaps=true;
      const board=batch(map);
      board.quad(p(-width/2,y,.1),p(width/2,y,.1),p(width/2,y+h,.1),p(-width/2,y+h,.1),
        '#ffffff','#ffffff',[[0,0],[1,0],[1,1],[0,1]]);
      board.finish();
      let last;
      score=m=>{
        const key=[m?.batting,m?.runs,m?.wkts,m?.legal,m?.on?.name,m?.off?.name,m?.on?.runs,m?.off?.runs,m?.bowler?.name].join('|');
        if(key===last)return false;
        last=key;
        const g=map.image.getContext('2d'),H=map.image.height;
        const wash=g.createLinearGradient(0,0,0,H);
        wash.addColorStop(0,heritage?'#11251c':'#091528');
        wash.addColorStop(.34,heritage?'#254133':'#123454');
        wash.addColorStop(1,heritage?'#10221c':'#040c1e');
        g.fillStyle=wash;g.fillRect(0,0,1024,H);
        function text(s,x,y,size,max,c='#fff8cb'){
          g.fillStyle=c;g.font='bold '+size+'px Arial';g.textAlign='center';g.fillText(String(s).toUpperCase(),x,y,max);
        }
        const accent=heritage?'#ffd765':'#81dfea';
        if(heritage){
          for(let i=0;i<42;i++){g.fillStyle='#ffffff0b';g.fillRect(0,i*16,1024,2);}
          // Enamel number panels and timber framing on the manual board.
          for(const [x,y,w,h] of [[33,196,433,86],[33,295,433,77],[487,196,510,176],
              [30,412,450,108],[531,412,460,108],[110,549,804,81]]){
            g.fillStyle='#536252';g.fillRect(x,y,w,h);
            g.fillStyle='#0b1b15';g.fillRect(x+2,y+2,w-4,h-6);
            g.fillStyle='#c3b583';g.fillRect(x+7,y+7,5,5);g.fillRect(x+w-12,y+7,5,5);
          }
          g.fillStyle=white;g.beginPath();g.arc(512,85,73,0,Math.PI*2);g.fill();
          g.fillStyle=ink;
          for(let k=0;k<12;k++)g.fillRect(510+62*Math.sin(k*Math.PI/6),83+62*Math.cos(k*Math.PI/6),5,5);
          g.strokeStyle=ink;g.lineWidth=9;g.beginPath();g.moveTo(474,55);g.lineTo(512,85);g.lineTo(561,59);g.stroke();
          text('Adelaide',226,101,58,403);text('Oval',800,101,58,382);
        }else text(id==='himalaya'?'Dharamshala':style.name,512,80,67,948,accent);
        const y=heritage?174:103;
        g.fillStyle=accent;g.fillRect(18,y,988,4);g.fillRect(18,y+217,988,4);
        if(m){
          text((m.batting||'Batting').replace(/\s+(T20|ODI|Test)?\s*\d{4}(-\d+)?$/i,''),250,y+92,77,434);
          text('Overs  '+Math.floor(m.legal/6)+'.'+m.legal%6,250,y+177,58,440,accent);
          text(m.runs+' / '+m.wkts,735,y+162,144,492);
          const surname=v=>(v?.name||'').split(' ').at(-1);
          for(const [i,v] of [m.on,m.off].entries())if(v){
            text(surname(v),233+490*i,y+308,57,298);
            text(v.runs,435+490*i,y+308,60,95,accent);
          }
          if(heritage)text('Bowling   '+surname(m.bowler),512,y+430,61,890);
        }else text('Cricket',512,y+157,118,850);
        map.needsUpdate=true;
        return true;
      };
      score(null);
    }

    function towers(count,r,h){
      for(let i=0;i<count;i++){
        const a=360*(i+.5)/count,p=local(a,r);
        lamps.push(at(a,r,h));
        const w=h>50?12:8;
        rectangle(p,-.48,0,.96,h,0,steel);
        rectangle(p,-.48,0,.25,h,.03,slate);
        rectangle(p,-w/2,h-3,w,5,0,slate);
        for(let j=0;j<10;j++)for(let k=0;k<4;k++)
          rectangle(p,-w/2+.18+j*w/10,h-2.86+k*1.22,w*.085,1.1,.08,'#dde3df','lamp');
      }
    }
    // A continuous narrow verge under the bank or the lowest spectator tier.
    for(let a=0;a<360;a+=3){
      slope(a,a+3,R-.9,-.02,R+6,0,'#527239');
      edge(a,a+3,R-.4,0,.4,'#d4d9c8');
    }
    switch(id){
      case 'adelaide':
        bank(-30,30,6.3,.82);
        deck(30,330,R+.5,1.1,21,.43,'#29495b');
        for(const [start,end] of [[30,127],[130,227],[230,330]]){
          deck(start,end,R+17,12.3,8,.46,'#6a7776');
          deck(start,end,R+22,18.5,23,.57,'#195263','shell');
        }
        hedge(-33,33);
        for(const a of [-29,-26,-10,0,17,24,30])tree(a,112,1,25+rand()*8,17+rand()*6,0);
        cathedral();scoreboard(-16,106,6.55,23,true);towers(4,139,53);
        break;
      case 'hagley':
        mountains(id);
        bank(-39,245,5.9,.5);bank(277,321,5.6,.55);
        bank(245,277,2,.69);pavilion(-99,95,52,2,'fabric',2);
        grove(0,360);hedge(0,360);pavilion(23,108,15,1,'heritage',5.6);
        scoreboard(-20,107,6.1,15);towers(6,133,42);
        break;
      case 'basin':
        mountains(id);
        bank(-16,149,5.65,.68);bank(149,216,2.2,.59);grove(-16,185);hedge(-16,185);
        deck(216,287,R+1,1,22,.48,'#295161','shade');
        deck(287,344,R+1,1,10,.45,slate);
        pavilion(-38,99,54,2,'heritage',5.25);pavilion(178,99,47,2,'modern',2);
        scoreboard(19,105,6.5,18);towers(4,137,45);
        break;
      case 'park':
      case 'alpine':
        bank(-132,132,4.1,.51);grove(25,332);hedge(0,360);
        if(id==='alpine')mountains(id);else grove(-35,34);
        deck(132,228,R+1,1,9,.4,slate,'shade');
        pavilion(-22,105,30,2,'modern',4);scoreboard(29,106,5,16);towers(4,127,39);
        break;
      case 'cape':
        mountains(id);bank(-33,36,6.1,.78);grove(21,47);grove(-55,-19);hedge(-36,36);
        deck(36,327,R+1,1,19,.48,'#215b5d','shade');
        deck(58,132,R+16,13,13,.53,'#315562','shell');
        pavilion(-17,107,36,2,'heritage',6);scoreboard(16,109,7,17);towers(4,140,49);
        break;
      case 'himalaya':
      case 'island':
        mountains(id);hedge(-48,55);
        if(id==='island'){
          bank(-39,52,4,.5);grove(-48,58,true);
          deck(52,321,R+1,1,16,.48,'#397785','sail',.69);
          pavilion(24,106,28,2,'modern',5);scoreboard(-15,107,5,18);
        }else{
          deck(-40,40,R+1,1,12,.44,'#d07e35','',.69);
          deck(40,320,R+1,1,21,.44,'#2a7198','sail',.79);
          for(const a of [-29,21,178])pavilion(a,104,a===21?38:22,2,'tile',6);
          scoreboard(-11,102,7,16);
        }
        towers(4,137,46);
        break;
      case 'galle':
        ramparts();grove(-42,-17,true);grove(4,55,true);hedge(-48,58);
        bank(-49,65,3,.36);bank(136,222,3.4,.49);
        deck(65,136,R+1,1,12,.41,'#267094','shade');
        deck(222,311,R+1,1,14,.46,'#2e5a7f','shade');
        pavilion(178,97,47,2,'heritage',4);
        scoreboard(16,105,4,15);
        break;
      case 'sydney':
        deck(-48,31,R+.5,1,10,.43,'#1a5044');grove(-52,35);hedge(-50,35);
        pavilion(-21,100,55,2,'heritage',5);pavilion(11,98,41,2,'heritage',5);
        deck(31,312,R+1,1,23,.41,'#15585a');
        deck(31,312,R+20,14,23,.54,'#184d49','shell');
        scoreboard(43,101,12,22);towers(6,139,58);
        break;
      case 'lords':
        // Media pod at the Nursery End opposite a red brick pavilion.
        deck(-22,22,R+1,1,14,.45,slate);hedge(-26,26);
        for(const side of [-1,1])grove(19*side-5,19*side+6);
        for(const a of [22,202]){
          deck(a,a+136,R+1,1,18,.46,'#243e51');
          deck(a,a+136,R+14,11,14,.53,'#38516a','shell');
        }
        pavilion(180,97,68,3,'heritage',2);
        for(const s of [-1,1]){
          const p=local(0,102);
          rectangle(p,s*15-1.8,0,3.6,19,0,'#a4adb0');
          const brick=local(180,97);
          rectangle(brick,s*27-4,0,8,15,5,'#953f2d');
          spire(brick,s*27,14,3,3,'#953f2d');
        }
        {
          const p=local(0,100);
          // The curved press box rolls under the windows into deep shade.
          const point=(i,v,z=0)=>{
            const t=Math.PI*(i/44-.5),depth=Math.sqrt(1-v*v)*Math.cos(t);
            return p(27*Math.sin(t),16.6+v*7.3*Math.cos(t),z+depth*8);
          };
          for(let j=0;j<44;j++){
            const shine=.82+.18*Math.cos((j-10)/10);
            for(const [l,u,lo,hi] of [[-1,-.92,.14,.22],[-.92,-.73,.22,.48],[-.73,-.42,.48,.83],
              [.43,.71,.9,1.12],[.71,.92,1.12,1.18],[.92,1,1.18,.77]]){
              face(point(j,l),point(j+1,l),point(j+1,u),point(j,u),'#e8eff0',null,null,
                [lo*shine,lo*shine,hi*shine,hi*shine]);
              if(j%2===0)beam(point(j,l,.025),point(j,u,.025),.047,steel);
            }
            glass(point(j,-.42),point(j+1,-.42),point(j+1,.43),point(j,.43),j/44,(j+1)/44,0);
            for(const v of [-.42,.43])beam(point(j,v,.1),point(j+1,v,.1),.18,ink);
            if(j%2===0)beam(point(j,-.42,.11),point(j,.43,.11),.135,steel);
          }
        }
        towers(4,135,49);break;
      case 'melbourne':
        deck(0,360,R+1,1,24,.4,'#24594d');
        deck(0,360,R+18,13.1,10,.48,'#335969');
        deck(0,360,R+23,20.25,7,.51,'#263f52');
        deck(0,360,R+27,26.5,27,.55,'#255345','shell');
        scoreboard(-18,96,11.9,19);towers(6,146,78);break;
      case 'dubai':
        deck(0,360,R+1,1,18,.4,'#266088','',.67);
        deck(0,360,R+14,11,18,.47,'#b98755','halo',.72);
        scoreboard(16,92,9.6,18);break;
      case 'motera':
        deck(0,360,R+1,1,31,.42,'#de692d','',.78);
        deck(0,360,R+25,17,32,.55,'#c3541d','halo',.83);
        scoreboard(-20,98,12.4,18);break;
    }
    structure.finish();grass?.finish();forest?.finish();
    if(windows){
      const glazingMesh=windows.finish();
      lighting.push(n=>glazingMesh.material.map=rooms[+n]);
    }
    const {spectators,audience,react,shelter}=crowd(T,scene,centre,atlas,seats,uv,phases,sections,exposure);
    parts.push(spectators);
    function light(n){
      dusk.value=+n;
      for(const set of lighting)set(n>=.5);
      audience.color.setScalar(.94-.46*n);
    }
    light.lamps=lamps;
    light.react=react;light.shelter=shelter;light.parts=parts;light.score=score;
    light.dispose=()=>{
      for(const o of parts){scene.remove(o);o.geometry.dispose();o.material.dispose();}
      for(const t of textures)t.dispose();
    };
    return light;
  }
  return {build,layout};
})();
