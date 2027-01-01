"""Check playable rope presets, fielders, scoring, and the browser's precomputed result."""
from __future__ import annotations

import json
import math
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from engine import ballphys as bp, simulate_match  # noqa: E402
from engine.ballmodel import Outcome  # noqa: E402
from engine.boundaries import PROFILES, oval, settle  # noqa: E402
from engine.control import Controller  # noqa: E402
from test_aggression import GAMES, TEAMS  # noqa: E402


def dimensions():
    nz = oval("Hagley Oval, Christchurch")
    assert nz.dims == (66, 66, 70) and oval("Meridian Park") is None
    assert oval("Lord’s, London").dims == oval("Lord's").dims
    ad, mcg = oval("Adelaide Oval"), oval("Melbourne Cricket Ground")
    centre = [0, 0, bp.CENTRE_Z]
    rays = []
    for key in PROFILES:
        b = oval(key)
        assert b and min(b.dims) > 50
        for angle, dist in zip((-90, 90, 0, 180), (*b.dims, b.dims[2])):
            assert math.isclose(b.to_rope(centre, angle), dist)
        for hand in (-1, 1):
            for angle in range(-180, 180, 15):
                p = [.33, .72, -.91]
                reach = b.to_rope(p, angle, hand)
                rays.append([b.dims, p, angle, hand, reach])
                a = math.radians(angle)
                for step in (-.01, .01):
                    q = [p[0]+hand*math.sin(a)*(reach+step), 0, p[2]-math.cos(a)*(reach+step)]
                    assert b.inside(q) == (step < 0)
    # Identical chase: the rolling ball is dead in Adelaide before it
    # reaches the fielder, still reachable in Melbourne.
    path = [dict(p=[i, .04, bp.CENTRE_Z], v=[20, 0, 0], t=i/20, ev=None) for i in range(71)]
    f = dict(bp.FIELDER, x=69, z=bp.CENTRE_Z, react=3.1)
    assert not bp.intercept(path, f, step=1, oval=ad)
    assert bp.intercept(path, f, step=1, oval=mcg)
    return rays


def outcomes():
    inn = SimpleNamespace(target=None, runs=0, m=SimpleNamespace(venue="Dubai International Cricket Stadium"),
                          striker=SimpleNamespace(p=SimpleNamespace(bat_hand="right")), free_hit=False)
    hit = dict(intent="loft", contact="middle", angle=90)
    def play(r, u, extra=""):
        return settle(inn, Outcome(not extra, True, bat_runs=r, fraction=u, extra=extra,
                                   extra_runs=int(bool(extra)), ran=r if r<4 else 0), hit, None)
    assert play(6, .02).wicket == "caught_fielder"
    assert play(6, .02, "nb").bat_runs == 4
    inn.free_hit = True
    assert not play(6, .02).wicket
    inn.free_hit = False
    inn.striker.p.bat_hand = "left"
    assert play(6, .02).bat_runs == 6
    hit.update(intent="ground", angle=-90)
    assert play(4, .05).ran == 2
    inn.target = 1
    assert play(4, .05).bat_runs == 1
    hit["angle"] = 90
    assert play(4, .05).bat_runs == 4
    assert play(2, .02).bat_runs == 4
    inn.target = None
    hit["angle"] = 0
    inn.m.venue = "Melbourne Cricket Ground"
    assert play(4, .10).bat_runs == 4
    inn.m.venue = "Adelaide Oval"
    assert play(4, .10).bat_runs == 2


class Batter(Controller):
    ready_balls = True

    def decide(self, q):
        self.log.extend(q["since"])
        if q["side"] != "bat":
            return {"until": None}
        n = len(self.calls)
        shot = dict(intent="loft" if n%3 else "ground", angle=[0, 90, -90, 43.2][n%4],
                    contact="middle", q=.4 + (n%6)/10, feet="in", wide=False)
        self.calls[(q["state"]["innings"], q["delivery_n"])] = (
            {"ready": q["ready"], "striker": {"hand": q["striker"]["hand"]}}, shot)
        return {"until": None, "shot": shot}


def browser(rays):
    if not shutil.which("node"):
        return
    a, b, comp, year = GAMES["t20"]
    cases = []
    for seed, venue in enumerate(("Dubai International Cricket Stadium", "Adelaide Oval", "Warner Park")):
        ctl = Batter(a, {"ball"})
        ctl.calls, ctl.log = {}, []
        simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, venue=venue, seed=seed, control={a: ctl})
        for row in ctl.log:
            call = ctl.calls.get((row["innings"], row["n"]))
            if call:
                cases.append([*call, row])
    assert len(cases) > 45
    script = r"""
const fs=require('fs'), {rays,cases}=JSON.parse(fs.readFileSync(0,'utf8'));
const src=fs.readFileSync('webui/captain.js','utf8');
const known=eval(fs.readFileSync('webui/ballphys.js','utf8')+'\n'+
  src.slice(src.indexOf('function b3Known('),src.indexOf('function b3Ball('))+'\nb3Known');
const BP=eval(fs.readFileSync('webui/ballphys.js','utf8')+'\nBP');
// Use the actual flight solver. The same shot carries Adelaide's square
// rope and bounces in play in Melbourne. A ground ball must roll across.
const contact=[0,.7,-1.05], ad=BP.oval([63,63,82]), mcg=BP.oval([75,75,65]);
const hit=BP.airShot(contact,90,1,69,38).path.find(s=>s.ev==='bounce');
if(!hit || ad.inside(hit.p) || !mcg.inside(hit.p))throw Error('square carry');
for(const b of [ad,mcg,BP.oval([62,74,82])]){
  for(const angle of [0,45,-90,90,180]){
    const reach=b.toRope(contact,angle);
    const four=BP.groundShot(contact,angle,1,reach+12).path;
    const six=BP.airShot(contact,angle,1,reach+10,38).path;
    for(const path of [four,six]){
      const cross=path.findIndex(s=>!b.inside(s.p)), land=path.findIndex(s=>s.ev==='bounce');
      if(cross<=0 || land<=0 || (land<cross)!==(path===four))throw Error('boundary classification '+angle);
    }
  }
}
for(const [dims,p,a,h,d] of rays){
  const b=BP.oval(dims);
  if(Math.abs(b.toRope(p,a,h)-d)>1e-7) throw Error('ray mismatch '+[dims,p,a,h,d]);
}
let marginal=0;
for(const [q,a,row] of cases){
  const event=known(q,a);
  for(const k of ['runs','wicket','extra','ran','fielder','free_hit','score'])
    if(!event || event[k]!==row[k]) throw Error(JSON.stringify({a,k,event,row}));
  if(Object.values(q.ready.of).some(entries=>Array.isArray(entries)&&entries.some(Array.isArray)))marginal++;
}
if(!marginal)throw Error('no direction-dependent results');
console.log(rays.length,'rays and',cases.length,'predictions agree,',marginal,'balls with alternatives');
"""
    subprocess.run(["node", "-e", script], input=json.dumps(dict(rays=rays, cases=cases)), text=True,
                   cwd=ROOT, check=True)


def test_boundaries():
    rays = dimensions()
    outcomes()
    browser(rays)


if __name__ == "__main__":
    test_boundaries()
