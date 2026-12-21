/* Meridian Park. Metres in a local frame centred on the square, +z towards
   the striker. Three batches for structure, windows and signage.
   The stand is outside the dynamic shadow box. Bake the two lighting
   conditions into its vertices, switching attributes only at a time change. */
const B3VENUE = (() => {
  function build(T, scene, R, centre, canvasTex) {
    const pos = [], day = [], night = [];
    function face(a,b,c,d,light,dark) {
      const sun = new T.Color(light), flood = new T.Color(dark);
      for (const v of [a,b,c,a,c,d]) {
        pos.push(...v);
        day.push(sun.r,sun.g,sun.b);
        night.push(flood.r,flood.g,flood.b);
      }
    }
    const stone = ['#d6dcd7','#7894ae'], white = ['#fff8e4','#bed9ea'];
    const under = ['#435665','#192943'], ink = ['#102638','#091328'];
    const brass = ['#c69a54','#ffbd70'], steel = ['#9cafb6','#4a6c8e'];
    const D = R+22;
    const point = (x,y,z) => [x,y,z-D];
    const front = (x,y,z,w,h,col) => face(point(x,y,z),point(x+w,y,z),point(x+w,y+h,z),point(x,y+h,z),...col);
    function slab(x,y,z,w,h,d,col) {
      front(x,y,z,w,h,col);
      for (const i of [0,h]) face(point(x,y+i,z),point(x+w,y+i,z),point(x+w,y+i,z-d),point(x,y+i,z-d),...(i ? stone : under));
      for (const i of [0,w]) frontSide(x+i,y,z,h,d,steel);
    }
    function frontSide(x,y,z,h,d,col) {
      face(point(x,y,z),point(x,y+h,z),point(x,y+h,z-d),point(x,y,z-d),...col);
    }
    function spar(a,b,width,col) {
      const v = new T.Vector3(...b).sub(new T.Vector3(...a)).normalize();
      const n = new T.Vector3(0,0,1).cross(v).normalize().multiplyScalar(width/2);
      const m = n.clone().cross(v);
      const offset = (p,u) => new T.Vector3(...p).add(u).toArray();
      for (const u of [n,m]) {
        const l = u.clone().negate();
        face(offset(a,u),offset(b,u),offset(b,l),offset(a,l),...col);
      }
    }
    // Two galleries. Glazing in the shadow of the overhang, with alternating
    // reflected sky, dark spandrels, recessed doorways and warm interiors.
    const W = 46;
    for (let floor=0; floor<2; floor++) {
      const y = 12+floor*5.7;
      front(-W,y,-2,2*W,6,ink);
      slab(-W,y,4,2*W,0.65,12,stone);
      front(-W,y+0.58,4.02,2*W,0.11,brass);
      for (let i=0; i<46; i++) {
        const x = -W+2*i;
        if (i%4===0) slab(x,y+0.62,2.9,0.44,5.1,3,stone);
        front(x,y+0.65,4.05,0.065,1.14,steel);
      }
      front(-W,y+0.71,3.97,2*W,0.53,under);
      front(-W,y+1.73,4.08,2*W,0.085,white);
      front(-W,y+5.22,3.1,2*W,0.11,brass);
      for (const x of [-45.5,-23,20,42.5]) {
        slab(x,y,4.2,3,5.7,5,under);
        for (let k=0;k<5;k++) front(x+0.22+0.55*k,y,4.24,0.17,5.7,brass);
      }
    }
    slab(-W,23.4,5,2*W,0.6,14,white);
    slab(-W,24,3,2*W,2.8,11,ink);
    front(-W,26.55,3.1,2*W,0.16,brass);
    // Render the two glazed galleries as one atlas. Fixed room and spectator
    // positions keep the windows consistent when the lights switch on.
    function glazing(n) {
      return canvasTex(2048,256,(g,w,h)=>{
        let seed = 312;
        const random = () => ((seed = Math.imul(seed,1664525)+1013904223 >>> 0)/4294967296);
        for (let row=0;row<2;row++) {
          g.save(); g.translate(0,row*128);
          const pane = w/46;
          for(let i=0;i<46;i++) {
            const x = i*pane;
            const room = (Math.floor(i/4)*37+row*11)%7;
            const lit = n && room<4;
            const grad = g.createLinearGradient(0,0,0,128);
            grad.addColorStop(0,'#081627');
            grad.addColorStop(0.32,lit?'#986f4b':n?'#214765':'#376073');
            grad.addColorStop(0.65,lit?'#564039':n?'#142638':'#658a98');
            grad.addColorStop(1,'#102334');
            g.fillStyle=grad; g.fillRect(x,0,pane+1,128);
            g.fillStyle='rgba(5,19,32,'+(random()*0.35)+')'; g.fillRect(x,0,pane+1,128);
            g.fillStyle=lit?'#ffd28c':n?'#87a9bb55':'#e2f9ff70';
            if(random()<0.72) g.fillRect(x+6,23+6*random(),pane-12,3);
            g.fillStyle=n?'#0713206e':'#b8e8ff25'; g.fillRect(x,36,pane,4);
            g.fillStyle='#101e29a8';g.fillRect(x,4,3,124);
            g.fillStyle='#bde2ec50';g.fillRect(x+3,4,1,124);
            for(let j=0;j<4;j++) {
              const px=x+random()*pane, py=81+random()*25;
              g.fillStyle='#142637c9'; g.beginPath();g.arc(px,py,3,0,2*Math.PI);g.fill();
              g.fillStyle=['#0d1d2c','#283850','#bcbab2','#703732','#807260'][Math.floor(random()*5)];
              g.fillRect(px-5,py+4,10,Math.min(16,124-py));
            }
          }
          g.restore();
        }
      });
    }
    const windows = new T.PlaneGeometry(2*W,11.4);
    const panes = new T.Mesh(windows,new T.MeshBasicMaterial({map:glazing(false)}));
    const glassMaps = [panes.material.map,glazing(true)];
    panes.position.set(0,17.7,centre-D+0.15); scene.add(panes);
    // Six saddle roof bays with cantilever trusses and cable stays.
    for (let i=0; i<=6; i++) {
      const x = (i-3)*W/3;
      const p = point(x,27.4,12);
      spar(point(x,26.8,1),p,0.36,steel);
      spar(point(x,26.7,-8),p,0.3,stone);
      if (i%2===1) {
        const mast = point(x,35,-3);
        spar(point(x,26,-3),mast,0.26,white);
        for (const dx of [-7,7]) spar(mast,point(x+dx,29.7,12),0.095,steel);
        face(mast,point(x+2.4,35.4,-3),point(x+2.4,34.2,-3),point(x,33.8,-3),'#007481','#17aeb2');
      }
      if (i===6) break;
      const edge = (t,z,dy) => point(x+t*W/3,27.4+dy+2.45*Math.sin(Math.PI*t)+(12-z)*0.055,z);
      for(let k=0;k<12;k++) {
        const a=k/12,b=(k+1)/12;
        face(edge(a,12,0),edge(b,12,0),edge(b,-12,0),edge(a,-12,0),...(k<6 ? steel : stone));
        face(edge(a,12,0),edge(b,12,0),edge(b,12,0.52),edge(a,12,0.52),...white);
        spar(edge(a,12,-0.13),edge(b,12,-0.13),0.12,brass);
        if (k%3===0) spar(edge(a,12,-0.18),edge(a,-12,-0.18),0.15,under);
      }
    }
    // Return walls close the gap to the circular upper tier.
    for (const s of [-1,1]) {
      frontSide(s*W,12,3,14.8,30,under);
      const end = (r,y) => [s*r*Math.sin(0.48),y,-r*Math.cos(0.48)];
      face(point(s*W,12,3),point(s*W,26,3),end(R+44,27),end(R+25,12),...under);
      for (const y of [14,18,23]) spar(point(s*W,y,3),end(R+25+(y-14)*1.9,y),0.4,stone);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    const colors = [day,night].map(arr=>new T.Float32BufferAttribute(arr,3));
    geo.setAttribute('color',colors[0]);
    const shell = new T.Mesh(geo,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}));
    shell.position.z=centre; scene.add(shell);
    const sign = canvasTex(2048,128,(g,w,h)=>{
      g.fillStyle='#102638'; g.fillRect(0,0,w,h);
      g.fillStyle='#fff2d0'; g.font='bold 83px Arial'; g.textAlign='center';
      g.fillText('M E R I D I A N    P A R K',w/2,94);
      g.fillStyle='#d7ac64';
      for (const x of [70,w-442]) g.fillRect(x,62,372,5);
    });
    const fascia = new T.Mesh(new T.PlaneGeometry(38,2.36),new T.MeshBasicMaterial({map:sign}));
    fascia.position.set(0,25.27,centre-D+3.13); scene.add(fascia);
    return n => {
      geo.setAttribute('color',colors[+n]);
      panes.material.map = glassMaps[+n];
      fascia.material.color.setScalar(n ? 1.5 : 1);
    };
  }
  return {build};
})();
