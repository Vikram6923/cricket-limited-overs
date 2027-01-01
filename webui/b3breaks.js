/* What the camera shows while play has stopped: the players of the match walking off for lunch, tea or stumps, the
   umpires looking at the light, a hurt player helped off, a new man coming on, the new ball handed over. They are
   the figures already on the field (bat3d.js: cast), walking as people were captured walking, so nobody here is a
   different kind of person from the ones who play. Nothing of the match is kept here: a scene borrows the figures,
   and end() puts each back where he stood.
   stage(T, S, kind, cue, kitbag) -> {crew, waiting, step(dt, t, k), end()}
     crew     the figures the scene moves itself; `waiting`: the others stand about at their places (else not shown)
     step     dt seconds on, t seconds in, k 0..1 of the camera's move (held still when motion is reduced)
   kitbag: {extra(key, shirt, options), carry(figure, bat), ball(point)} from the view. */
const B3BREAKS = (() => {
  const LENGTH = 20.12, MIDDLE = -LENGTH / 2, AMBLE = 1.32, HURT = 0.66;
  // across and behind the man in front, in metres: the batters first, the fielders in twos and threes
  const OFF = [[-0.55, 0], [0.62, 0.35], [-2.0, 2.1], [-1.15, 2.7], [1.45, 2.2], [2.35, 2.9], [0.2, 3.9], [-2.9, 4.5],
    [-1.75, 5.2], [1.15, 5.1], [2.15, 5.9], [-0.45, 6.7], [3.25, 4.5]];

  function stage(T, S, kind, cue, kitbag) {
    const F = S.figs, V = (x, y, z) => new T.Vector3(x, y, z), cam = S.camera;
    const shot = (eye, at, fov) => {
      if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
      cam.position.set(...eye); cam.lookAt(...at);
    };
    const ease = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
    const kept = [], added = [], props = [];
    const borrow = f => { kept.push([f, f.g.position.clone(), f.g.rotation.y, f.moving]); return f; };
    const hire = (key, shirt, options) => { const f = kitbag.extra(key, shirt, options); F[key] = f; added.push([key, f]); return f; };
    const prop = name => { const o = (S.breakKit ||= {})[name] ||= make(T, name); S.scene.add(o); props.push(o); return o; };
    const hand = (f, s) => f['h' + s].getWorldPosition(V(0, 0, 0));
    // he walks the way he faces; each at a stride of his own, or they march in step
    const amble = (f, i, v, dt, look, clip) => {
      if (f.stepped !== S.interval) { f.stepped = S.interval; B3BODY.stroll(f, 0.37 * i % 1.1, v, {clip}); }
      B3BODY.stroll(f, dt, v, {clip, look});
    };
    const ahead = (f, y = 1.35) => f.g.position.clone().add(V(4 * Math.sin(f.g.rotation.y), y, 4 * Math.cos(f.g.rotation.y)));
    // an umbrella in his right hand, its stick leaning into the wind
    const shelter = (f, top, t) => {
      const h = f.g.localToWorld(V(-0.17, 1.27, 0.24));
      B3BODY.ik2(f.shR, f.elR, h, V(-0.6, -1, -0.3).transformDirection(f.g.matrixWorld), B3BODY.L.upper, B3BODY.L.fore);
      top.position.copy(h); top.rotation.set(0.07 + 0.03 * Math.sin(2.3 * t + h.x), f.g.rotation.y, 0.05 * Math.sin(1.7 * t + h.z), 'YXZ');
    };
    // running as a fielder was captured running, his feet kept to the metres he has covered
    const run = (f, metres, dt, v, look) => { if (!B3BODY.fieldRun(f, 2, metres + 3, 99, false)) B3BODY.gait(f, dt, v, {look}); };
    let crew = [], waiting = true, step;

    const walkers = (x, z, yaw, last) => {       // last: the batters at the back, nearest to who sees them go
      waiting = false;
      const field = Object.keys(F).filter(k => k.startsWith('f_')).map(k => F[k]);
      const men = [F.bat, F.ns, F.bowl, ...field.slice(0, 5), F.keep, ...field.slice(5)].filter(Boolean);
      crew = [...men, F.ump].map(borrow);
      const s = Math.sin(yaw), c = Math.cos(yaw);
      const from = crew.map((f, i) => {
        let [a, b] = f === F.ump ? [0.35, 8.6] : OFF[i] || [i % 3 - 1, 7 + i * 0.3];
        if (last) b = 8.6 - b;
        f.g.rotation.y = yaw + 0.05 * Math.sin(2.1 * i);
        return V(x + a * c - b * s, 0, z - a * s - b * c);
      });
      return (dt, t) => crew.forEach((f, i) => {
        const v = AMBLE * (0.97 + 0.02 * (i % 4)), y = f.g.rotation.y;
        f.g.position.copy(from[i]).add(V(v * t * Math.sin(y), 0, v * t * Math.cos(y)));
        // pairs talk: every third man has his head turned to the one beside him
        const mate = i % 3 === 1 ? crew[i - 1] : null, gaze = ahead(f, i % 4 === 2 ? 0.4 : 1.4);
        amble(f, i, v, dt, mate ? gaze.lerp(mate.g.position.clone().setY(1.6), 0.75) : gaze);
        if (f === F.bat || f === F.ns) { f.moving = true; kitbag.carry(f, f === F.bat ? S.bat : S.nsBat); }
      });
    };

    if (kind === 'lunch') {
      const walk = walkers(0, -7.5, 0);
      step = (dt, t, k) => { walk(dt, t); shot([2.3 - 1.1 * k, 1.5, 10.6], [-0.1, 1.28, -6], 27); };
    } else if (kind === 'tea') {
      const walk = walkers(-1.5, -9, 0.42);
      step = (dt, t, k) => { walk(dt, t); shot([7.4 - 1.6 * k, 1.9, 2.2 + 1.2 * k], [0.1 + 1.6 * k, 1.1, -8.2 + 3 * k], 34); };
    } else if (kind === 'stumps') {
      // the bails are off, and they walk away from us to the pavilion
      const walk = walkers(0.4, -14.2, Math.PI, true);
      S.near.intact(false);
      for (const b of S.near.bails) b.visible = false;
      step = (dt, t, k) => { walk(dt, t); shot([1.5 - 0.5 * k, 0.72, 3.1], [-0.35, 1.02, -6], 36); };
    } else if (kind === 'light') {
      const a = borrow(F.ump), b = hire('ump2', '#f2f2f2', {pro: 'ump', kit: {}, seed: 'square leg umpire', hat: '#f2f2f2', legs: '#23262b', shades: false});
      crew = [a, b]; waiting = false;
      a.g.position.set(-0.5, 0, MIDDLE + 0.7); a.g.rotation.y = 0.95;
      b.g.position.set(0.52, 0, MIDDLE + 0.95); b.g.rotation.y = -0.85;
      const meter = prop('meter');
      step = (dt, t, k) => {
        // he holds the meter out and reads it; his colleague looks up at the cloud, then at the reading
        const up = ease((t - 0.3) / 0.7) * (1 - ease((t - 2.1) / 0.6)), at = a.g.localToWorld(V(-0.1, 1.24, 0.43));
        B3BODY.stand(a, {crouch: 0.03, hands: 'front', handR: at, look: at, hx: 0.012 * Math.sin(1.3 * t)});
        meter.position.copy(hand(a, 'R')).add(V(0, 0.05, 0)); meter.rotation.y = a.g.rotation.y;
        B3BODY.stand(b, {crouch: 0.02, hands: 'hips', look: meter.position.clone().lerp(V(1.5, 9, 2), up), hx: 0.014 * Math.sin(1.1 * t + 2)});
        shot([1.5 - 0.7 * k, 1.66, MIDDLE + 6.4], [0, 1.24, MIDDLE + 0.8], 26);
      };
    } else if (kind === 'injury' || kind === 'retired_hurt') {
      const bats = kind === 'retired_hurt' || String(cue.detail || '').includes('(' + ((S.q.state || {}).batting || '-') + ')');
      const hurt = borrow(bats ? F.ns : S.field[0] ? S.field.find(f => !f.close)?.fig || F.bowl : F.bowl);
      const physio = hire('physio', '#0f8f83', {pro: 'ump', kit: {}, seed: 'team physio', legs: '#1b2430'}), bag = prop('bag');
      crew = [hurt, physio];
      const z = MIDDLE - 1.5, side = bats ? S.q.non_striker?.hand === 'left' ? 1 : -1 : 1;
      hurt.g.rotation.y = 0.14; physio.g.rotation.y = 0.14;
      step = (dt, t, k) => {
        hurt.g.position.set(-0.1 + HURT * t * 0.14, 0, z + HURT * t);
        physio.g.position.copy(hurt.g.position).add(V(0.66 * side, 0, -0.1));
        amble(hurt, 1, HURT, dt, ahead(hurt, 0.2), 'sadWalk');
        amble(physio, 2, HURT, dt, hurt.g.position.clone().setY(1.5));
        if (bats) { hurt.moving = true; kitbag.carry(hurt, S.nsBat); }
        bag.position.copy(hand(physio, side > 0 ? 'L' : 'R')).add(V(0, -0.2, 0)); bag.rotation.y = physio.g.rotation.y + Math.PI / 2;
        shot([1.5 - 0.9 * k, 1.5, z + 9.4], [0.15, 1.06, z + 1.4], 24);
      };
    } else if (kind === 'impact' || kind === 'replacement') {
      // the man coming on, himself if he is among those on the field for the next ball
      const said = String(cue.detail || ''), is = p => p && p.name && said.startsWith(p.name + ' ');
      const own = S.field.find(f => f.who && said.startsWith(f.who + ' ')), other = S.field.find(f => !f.close);
      const bats = !own && !cue.fielding && !(kind === 'replacement' && said.includes('the ' + (S.q.state || {}).bowling + ' side'));
      const f = borrow(is(S.q.bowler) ? F.bowl : own ? own.fig : bats ? is(S.q.striker) ? F.bat : F.ns : other ? other.fig : F.bowl), bat = f === F.bat ? S.bat : f === F.ns ? S.nsBat : null;
      crew = [f];
      f.g.rotation.y = 0.2;
      step = (dt, t, k) => {
        const v = 1.66;
        f.g.position.set(-1.1 + 0.2 * v * t, 0, MIDDLE - 3.4 + v * t);
        amble(f, 1, v, dt, ahead(f, 1.45));
        if (bat) { f.moving = true; kitbag.carry(f, bat); }
        shot([0.9 + 0.5 * k, 1.35, MIDDLE + 9.4], [-0.5 + 0.9 * k, 1.1, MIDDLE - 2], 22);
      };
    } else if (kind === 'new_ball') {
      const u = borrow(F.ump), b = borrow(F.bowl), z = -LENGTH + 2.6, arm = S.bowlD && S.bowlD.arm < 0 ? 'L' : 'R';
      crew = [u, b];
      u.g.position.set(-0.5, 0, z); u.g.rotation.y = 1.02;
      b.g.position.set(0.5, 0, z + 0.05); b.g.rotation.y = -0.98;
      const meet = V(0.02, 1.13, z + 0.3);
      step = (dt, t, k) => {
        const give = ease((t - 0.25) / 0.8), took = t > 1.55, back = ease((t - 1.6) / 0.8);
        const rest = f => f.g.localToWorld(V(0, 1.06, 0.3));
        B3BODY.stand(u, {crouch: 0.02, hands: 'front', handL: rest(u).lerp(meet, give * (1 - back)), look: took ? b.g.position.clone().setY(1.65) : meet});
        const mine = rest(b).add(V(0, 0.1, 0)).lerp(meet, ease((t - 0.7) / 0.7) * (1 - back));
        B3BODY.stand(b, {crouch: 0.02, hands: 'front', ['hand' + arm]: mine, look: mine});
        kitbag.ball(hand(took ? b : u, took ? arm : 'L').add(V(0, 0.045, 0.02)));
        shot([0.75 - 0.5 * k, 1.5, z + 4.9], [0.02, 1.2, z], 22);
      };
    } else if (kind === 'innings') {
      // the roller goes down the pitch, and the crease is painted again in front of it
      waiting = false;
      const green = {pro: 'ump', kit: {}, legs: '#20262c', cap: '#173f45', shades: false};
      const driver = hire('ground0', '#1c6a5f', {...green, seed: 'ground staff 0'}), painter = hire('ground1', '#1c6a5f', {...green, seed: 'ground staff 1'});
      const roller = prop('roller'), brush = prop('brush'), pot = prop('pot'), SLOW = 0.95;
      crew = [driver, painter];
      painter.g.position.set(-1.02, 0, -1.62); painter.g.rotation.y = 0.62;
      pot.position.set(-1.62, 0, -1.2);
      step = (dt, t, k) => {
        const z = -10.2 + SLOW * t;
        roller.position.set(0.05, 0, z);
        for (const d of roller.userData.drums) d.rotation.x = SLOW * t / 0.52;
        // he sits with his boots on the plate and both hands on the wheel, looking where the drum goes
        driver.g.position.set(0.05, 0, z); driver.g.rotation.y = 0;
        const grip = s => roller.localToWorld(V(s * 0.17, 1.47, -0.02 - 0.02 * s * Math.sin(1.9 * t)));
        B3BODY.solve(driver, {hip: V(0, 1.13 + 0.006 * Math.sin(11 * t), -0.52), lean: 0.1, footL: V(0.2, 0.84, -0.02), footR: V(-0.2, 0.84, 0.02), fyawL: 0.15, fyawR: -0.15,
          handL: grip(1), handR: grip(-1), look: V(-0.4 + 0.5 * Math.sin(0.9 * t), 0.5, z + 5)});
        const at = V(-0.72 + 0.3 * Math.sin(2.6 * t), 0.2, -1.22);
        B3BODY.stand(painter, {crouch: 0.78, stagger: 0.16, lean: 0.74, handR: at.clone().add(V(-0.03, 0.02, -0.06)), handL: painter.g.localToWorld(V(0.3, 0.66, 0.4)), look: at.clone().setY(0)});
        brush.position.copy(hand(painter, 'R')); brush.lookAt(at.x, 0, at.z + 0.02);
        const tall = cam.aspect < 0.9;
        shot([-3.5 + 0.9 * k, 1.5 + 0.1 * k, tall ? 4.4 : 2.9], [tall ? -0.42 : -0.15, 0.93, -6.2], tall ? 42 : 33);
      };
    } else if (kind === 'rain') {
      // the ground staff run the sheet out towards us; behind them the players make for the pavilion, and the
      // umpires go last, under umbrellas
      waiting = false;
      const sheet = S.sheet, C = BP.CENTRE_Z, PULL = 4.7, FROM = 8, TO = B3RAIN.LENGTH;
      const staff = B3RAIN.HANDS.map((x, i) => hire('ground' + i, ['#1c6a5f', '#1c6a5f', '#236f64', '#1a6158'][i], {pro: 'ump', kit: {}, seed: 'ground staff ' + i, cap: '#173f45', legs: '#20262c', shades: false}));
      const men = [F.bat, F.ns, F.bowl, F.keep, ...Object.keys(F).filter(k => k.startsWith('f_')).map(k => F[k])].filter(Boolean).slice(0, 8).map(borrow);
      const umps = [borrow(F.ump), hire('ump2', '#f2f2f2', {pro: 'ump', kit: {}, seed: 'square leg umpire', hat: '#f2f2f2', legs: '#23262b', shades: false})];
      const tops = [prop('brolly'), prop('brolly2')];
      crew = [...staff, ...men, ...umps];
      const away = -2.35, at = men.map((f, i) => [-11 - 1.9 * (i % 3) - 0.5 * i, C - 1 - 2.2 * Math.floor(i / 3) + 1.3 * (i % 3)]);
      let front = FROM;
      step = (dt, t, k) => {
        const was = front, u = Math.min(1, t / PULL);
        front = FROM + (TO - FROM) * (u < 0.8 ? u / 0.9 : 1 - (1 - u) * (1 - u) * 2.7777);
        const v = dt ? (front - was) / dt : 5, lift = 1 - ease((t - PULL) / 0.7);
        sheet.step(front, lift, t);
        staff.forEach((f, i) => {
          const side = i < 2 ? -1 : 1, x = B3RAIN.HANDS[i], z = C - TO / 2 + front;
          const hold = s => V(x + s * 0.24, 0.035 + lift * (B3RAIN.EDGE - 0.06), z + 0.02);
          f.g.position.set(x, 0, z + 0.36); f.g.rotation.y = 0;
          if (t < PULL) {
            run(f, front + 0.9 * i, dt, v, V(x * 0.8, 1.2, z + 7));
            const s = side > 0 ? 'L' : 'R';                     // the inside hand has the cloth, behind him
            B3BODY.ik2(f['sh' + s], f['el' + s], hold(side > 0 ? 1 : -1), V(side * 0.5, 0.2, -1).normalize(), B3BODY.L.upper, B3BODY.L.fore);
          } else {
            f.g.rotation.y = Math.PI; f.g.position.z = z + 0.42;
            B3BODY.stand(f, {crouch: 0.15 + 0.62 * (1 - lift), handL: hold(-1), handR: hold(1), look: V(x, 0.1, z - 1)});
          }
        });
        men.forEach((f, i) => {
          const q = 2.7 + 0.25 * (i % 4), yaw = away + 0.07 * Math.sin(2.1 * i);
          f.g.position.set(at[i][0] + q * t * Math.sin(yaw), 0, at[i][1] + q * t * Math.cos(yaw)); f.g.rotation.y = yaw;
          run(f, q * t + 0.71 * i, dt, q, ahead(f, 1.2));
          if (f === F.bat || f === F.ns) { f.moving = true; kitbag.carry(f, f === F.bat ? S.bat : S.nsBat); }
        });
        umps.forEach((f, i) => {
          f.g.position.set(-8.6 - 1.05 * i - 1.5 * t * 0.75, 0, C + 1.5 + 0.5 * i - 1.5 * t * 0.66); f.g.rotation.y = -2.3;
          amble(f, i, 1.5, dt, ahead(f, 1.3)); shelter(f, tops[i], t);
        });
        shot([10.6 - 1.5 * k, 2.15 + 0.5 * k, C + 21.5], [-2.6 + 1.2 * k, 0.75, C + 3 + 3 * k], cam.aspect < 0.9 ? 54 : 36);
      };
    } else if (kind === 'washout') {
      // the sheet is down and the rain is not going anywhere: the umpires have a look, and that is that
      waiting = false;
      const C = BP.CENTRE_Z, a = borrow(F.ump), b = hire('ump2', '#f2f2f2', {pro: 'ump', kit: {}, seed: 'square leg umpire', hat: '#f2f2f2', legs: '#23262b', shades: false});
      const g = hire('ground0', '#1c6a5f', {pro: 'ump', kit: {}, seed: 'ground staff 0', cap: '#173f45', legs: '#20262c', shades: false}), tops = [prop('brolly'), prop('brolly2'), prop('brolly3')];
      crew = [a, b, g];
      [[a, 7.9, 9.4, -0.62], [b, 8.95, 8.75, -1.0], [g, 7.55, 7.9, 0.25]].forEach(([f, x, z, yaw]) => { f.g.position.set(x, 0, C + z); f.g.rotation.y = yaw; });
      step = (dt, t, k) => {
        const sky = ease((t - 1) / 0.8) * (1 - ease((t - 3) / 0.7));
        B3BODY.stand(a, {crouch: 0.02, hands: 'behind', look: V(0, 0.2, C + 2).lerp(V(-14, 17, C - 14), sky), hx: 0.014 * Math.sin(1.2 * t)});
        B3BODY.stand(b, {crouch: 0.02, hands: 'hips', look: g.g.position.clone().setY(1.6), hx: 0.014 * Math.sin(1.1 * t + 2)});
        B3BODY.stand(g, {crouch: 0.03, hands: 'hips', look: a.g.position.clone().setY(1.62), hx: 0.012 * Math.sin(1.4 * t + 1)});
        [a, b, g].forEach((f, i) => shelter(f, tops[i], t));
        shot([12.4 - 1.2 * k, 1.75, C + 16.6], [4.2 - 0.6 * k, 1.12, C + 4.4], cam.aspect < 0.9 ? 46 : 34);
      };
    } else return null;

    return {crew: new Set(crew), waiting, step, end() {
      for (const [f, p, yaw, moving] of kept) { f.g.position.copy(p); f.g.rotation.set(0, yaw, 0); f.moving = moving; f.since = 1; }
      for (const [key, f] of added) { delete F[key]; f.g.removeFromParent(); }
      for (const o of props) o.removeFromParent();
      if (kind === 'stumps') S.near.intact(true);
    }};
  }

  /* what is carried or driven on: an umpire's light meter, the physio's bag, umbrellas, the roller, a pot of paint */
  function make(T, name) {
    if (name.startsWith('brolly')) return B3RAIN.umbrella(T, {brolly: '#c9252c', brolly2: '#1f3f78', brolly3: '#22282c'}[name]);
    if (name === 'roller') return roller(T);
    if (name === 'pot' || name === 'brush') {
      const g = new T.Group(), add = (geo, color, z = 0, y = 0) => { const m = new T.Mesh(geo, new T.MeshStandardMaterial({color, roughness: 0.6})); m.position.set(0, y, z); m.castShadow = true; g.add(m); };
      if (name === 'pot') { add(new T.CylinderGeometry(0.13, 0.11, 0.24, 20, 1, true), '#c9d0d3', 0, 0.12); add(new T.CircleGeometry(0.125, 20).rotateX(-Math.PI / 2), '#f6f7f4', 0, 0.2); add(new T.TorusGeometry(0.13, 0.008, 6, 20, Math.PI), '#4a5258', 0, 0.24); }
      else { add(new T.CylinderGeometry(0.012, 0.014, 0.2, 10).rotateX(Math.PI / 2), '#9a6a3c', 0.04); add(new T.BoxGeometry(0.075, 0.02, 0.05), '#39424a', 0.15); add(new T.BoxGeometry(0.07, 0.016, 0.06), '#f3f4f0', 0.2); }
      return g;
    }
    const g = new T.Group(), part = (w, h, d, color, x = 0, y = 0, z = 0) => {
      const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshStandardMaterial({color, roughness: 0.6}));
      m.position.set(x, y, z); m.castShadow = true; g.add(m);
    };
    if (name === 'meter') { part(0.075, 0.13, 0.028, '#20262c'); part(0.055, 0.05, 0.004, '#b9c8bd', 0, 0.025, -0.016); part(0.034, 0.034, 0.03, '#f4f2ea', 0, 0.075, 0); }
    else { part(0.42, 0.25, 0.2, '#b6202c'); part(0.43, 0.02, 0.21, '#e9ecec', 0, 0.06, 0); part(0.14, 0.03, 0.03, '#20262c', 0, 0.15, 0); for (const z of [-0.102, 0.102]) { part(0.1, 0.03, 0.004, '#ffffff', 0, -0.03, z); part(0.03, 0.1, 0.004, '#ffffff', 0, -0.03, z); } }
    return g;
  }
  /* a ride-on roller, two smooth drums with the driver between them; it goes towards +z */
  function roller(T) {
    const g = new T.Group(), drums = [];
    const paint = new T.MeshStandardMaterial({color: '#1f6f45', roughness: 0.38, metalness: 0.15}), cream = new T.MeshStandardMaterial({color: '#e9e3cf', roughness: 0.45});
    const steel = new T.MeshStandardMaterial({color: '#8d969c', roughness: 0.42, metalness: 0.5}), dark = new T.MeshStandardMaterial({color: '#1d2226', roughness: 0.75}), lamp = new T.MeshStandardMaterial({color: '#f4f1df', emissive: '#fff3cf', emissiveIntensity: 0.25, roughness: 0.2});
    const put = (geo, mat, x = 0, y = 0, z = 0, to = g) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; to.add(m); return m; };
    // a slab with its edges rounded: its outline in z and y, its width across
    const slab = (outline, w, r = 0.035) => {
      const s = new T.Shape(outline.map(([z, y]) => new T.Vector2(-z, y)));
      const geo = new T.ExtrudeGeometry(s, {depth: w - 2 * r, bevelEnabled: true, bevelSize: r, bevelThickness: r, bevelSegments: 3, curveSegments: 6});
      return geo.translate(0, 0, r - w / 2).rotateY(Math.PI / 2);
    };
    const bar = (a, b, r, mat) => { const A = new T.Vector3(...a), B = new T.Vector3(...b), m = put(new T.CylinderGeometry(r, r, A.distanceTo(B), 12), mat); m.position.copy(A).lerp(B, 0.5); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), B.sub(A).normalize()); return m; };
    for (const z of [1.02, -1.3]) {
      const d = new T.Group(); d.position.set(0, 0.52, z); g.add(d); drums.push(d);
      const shell = [[0.44, -0.66], [0.505, -0.655], [0.52, -0.63], [0.52, 0.63], [0.505, 0.655], [0.44, 0.66]].map(p => new T.Vector2(...p));
      put(new T.LatheGeometry(shell, 56).rotateZ(Math.PI / 2), steel, 0, 0, 0, d);
      for (const s of [-1, 1]) {
        put(new T.CylinderGeometry(0.445, 0.445, 0.02, 40).rotateZ(Math.PI / 2), paint, s * 0.6, 0, 0, d);
        for (let i = 0; i < 6; i++) put(new T.BoxGeometry(0.03, 0.34, 0.055), cream, s * 0.615, 0, 0, d).rotation.x = i * Math.PI / 6;
        put(new T.CylinderGeometry(0.1, 0.1, 0.07, 20).rotateZ(Math.PI / 2), dark, s * 0.64, 0, 0, d);
        // the yoke that holds it
        put(slab([[z - 0.1, 0.42], [z + 0.1, 0.42], [z + 0.15, 1.02], [z - 0.15, 1.02]], 0.06, 0.015), paint, s * 0.71);
      }
      put(slab([[z - 0.3, 1.0], [z + 0.3, 1.0], [z + 0.26, 1.09], [z - 0.26, 1.09]], 1.5, 0.02), paint);
      put(new T.BoxGeometry(1.24, 0.05, 0.03), dark, 0, 0.56, z + (z > 0 ? -0.55 : 0.55));         // the scraper
    }
    // the frame, the bonnet over the front drum, the tank behind him
    put(slab([[-1.0, 0.7], [0.72, 0.7], [0.72, 0.8], [-1.0, 0.8]], 1.05, 0.02), dark);
    put(slab([[0.42, 0.82], [1.52, 1.07], [1.56, 1.2], [1.44, 1.36], [0.46, 1.42]], 0.92, 0.05), paint);
    put(slab([[-1.62, 1.08], [-0.86, 0.84], [-0.84, 1.3], [-1.56, 1.34]], 0.98, 0.05), paint);
    put(slab([[0.5, 1.09], [1.5, 1.13], [1.5, 1.18], [0.5, 1.15]], 0.945, 0.01), cream);
    for (let i = 0; i < 6; i++) put(new T.BoxGeometry(0.5, 0.016, 0.02), dark, 0, 1.13 + 0.032 * i, 1.585 - 0.016 * Math.max(0, i - 2));
    for (const s of [-1, 1]) { put(new T.CylinderGeometry(0.065, 0.065, 0.06, 20).rotateX(Math.PI / 2), dark, s * 0.34, 1.24, 1.56); put(new T.CylinderGeometry(0.054, 0.054, 0.064, 20).rotateX(Math.PI / 2), lamp, s * 0.34, 1.24, 1.564); }
    // where he sits
    put(slab([[-0.78, 0.98], [-0.28, 0.98], [-0.26, 1.06], [-0.78, 1.05]], 0.46, 0.03), dark);
    put(slab([[-0.84, 1.03], [-0.76, 1.03], [-0.84, 1.46], [-0.91, 1.45]], 0.44, 0.03), dark);
    bar([0, 1.0, 0.36], [0, 1.45, 0.06], 0.026, dark);
    const wheel = put(new T.TorusGeometry(0.19, 0.015, 10, 32).rotateX(-0.98), dark, 0, 1.47, 0.03);
    for (const a of [0, 2.1, 4.2]) { const sp = new T.Mesh(new T.BoxGeometry(0.018, 0.19, 0.012).translate(0, 0.095, 0).rotateZ(a).rotateX(-0.98), steel); wheel.add(sp); }
    bar([0.38, 1.4, 0.9], [0.38, 1.82, 0.9], 0.024, dark);                                           // the exhaust
    for (const s of [-1, 1]) { bar([s * 0.5, 0.95, -0.98], [s * 0.5, 2.36, -1.02], 0.03, dark); bar([s * 0.5, 2.36, -1.02], [s * 0.46, 2.4, 0.42], 0.022, dark); }
    put(slab([[-1.14, 2.38], [0.52, 2.42], [0.5, 2.47], [-1.12, 2.45]], 1.24, 0.022), cream);
    // its maker's name along the bonnet
    const sign = document.createElement('canvas'); sign.width = 512; sign.height = 96;
    const q = sign.getContext('2d'); if (q) { q.fillStyle = '#f2ead2'; q.font = 'italic 800 74px Arial, sans-serif'; q.textAlign = 'center'; q.textBaseline = 'middle'; q.fillText('GROUNDSMAN', 256, 52, 490); }
    const map = new T.CanvasTexture(sign); map.colorSpace = T.SRGBColorSpace;
    for (const s of [-1, 1]) { const m = put(new T.PlaneGeometry(0.62, 0.115), new T.MeshStandardMaterial({map, transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2}), s * 0.464, 1.265, 0.95); m.rotation.y = s * Math.PI / 2; m.castShadow = false; }
    // one draw for each material: the drums turn, the rest is one piece
    for (const part of [g, ...drums]) {
      part.updateMatrixWorld(true);
      const home = part.matrixWorld.clone().invert(), by = new Map(), own = [];
      (function look(o) { for (const c of o.children) { if (drums.includes(c)) continue; if (c.isMesh && !c.material.map) own.push(c); look(c); } })(part);
      for (const m of own) { const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone(); geo.applyMatrix4(home.clone().multiply(m.matrixWorld)); by.set(m.material, [...by.get(m.material) || [], geo]); }
      for (const m of own) { m.removeFromParent(); m.geometry.dispose(); }
      for (const [mat, geos] of by) {
        const all = new T.BufferGeometry();
        for (const name of ['position', 'normal']) {
          const a = new Float32Array(geos.reduce((n, x) => n + x.attributes[name].array.length, 0));
          let n = 0; for (const x of geos) { a.set(x.attributes[name].array, n); n += x.attributes[name].array.length; }
          all.setAttribute(name, new T.BufferAttribute(a, 3));
        }
        put(all, mat, 0, 0, 0, part);
      }
    }
    // the dark under it, on the ground itself: without this it floats where no shadows are drawn
    const under = document.createElement('canvas'); under.width = under.height = 64;
    const u = under.getContext('2d');
    if (u) for (const y of [13, 51]) for (let i = 9; i; i--) { u.fillStyle = 'rgba(10,16,10,.13)'; u.fillRect(9 - i * 0.9, y - i * 1.15, 46 + i * 1.8, i * 2.3); }
    const mat = new T.MeshBasicMaterial({map: new T.CanvasTexture(under), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3});
    const floor = put(new T.PlaneGeometry(1.85, 3.9).rotateX(-Math.PI / 2), mat, 0, 0.022, -0.14);
    floor.castShadow = floor.receiveShadow = false;
    g.userData.drums = drums;
    return g;
  }
  return {stage};
})();
