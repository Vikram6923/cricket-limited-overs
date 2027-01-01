"""The live delivery, the time of day and wear must survive skips and innings changes."""
import shutil
import subprocess
from pathlib import Path


def test_daylight():
    node = shutil.which("node")
    if not node:
        print("Skipping lighting checks without Node")
        return
    subprocess.run([node, "-e", """
const fs=require('fs'), assert=require('assert');
const evaluate=name=>eval(fs.readFileSync(name+'.js','utf8')+';'+name.toUpperCase());
const BP=eval(fs.readFileSync('ballphys.js','utf8')+';BP');
const B3BALL=evaluate('b3ball'), light=evaluate('b3light');
const air=evaluate('b3weather');
assert.deepStrictEqual(air.approach(),{cloud:0,drizzle:0});
assert(air.approach(.5).cloud>0 && air.approach(.5).drizzle===0);
assert(air.approach(2/3).drizzle===0 && air.approach(.72).drizzle>0);
assert(air.approach(1).cloud>.8 && air.approach(1).drizzle<.3);
const venue={layout:'melbourne'};
for(const format of ['t20','odi']){
  const overs=format==='t20'?20:50;
  for(const layout of ['melbourne','lords','galle','dubai']){
    let prev=-1,prevWear=-1;
    for(let i=0;i<overs*12;i++){
      const q={state:{format,overs,innings:1+Math.floor(i/(6*overs)),pitch_balls:i},
        over:1+Math.floor(i/6)%overs,ball:1+i%6};
      const c=light.clock(q,{layout}), wear=B3BALL.wearOf(q);
      assert(Math.abs(Math.hypot(c.x,c.y,c.z)-1)<1e-7);
      assert(c.flood>=prev && wear>prevWear && wear<=.2);
      assert(!light.clock(q,{layout},'day').night);
      assert(light.clock(q,{layout},'night').night);
      if(!i)assert(!c.night && c.flood===0);
      prev=c.flood;prevWear=wear;
    }
    assert.equal(prev,1);
  }
}
const state={format:'test',day:1,day_overs:90,left_today:90,pitch_balls:0};
const q={state,over:1,ball:1};
const morning=light.clock(q,venue);
assert(morning.x>0 && !morning.night);
state.left_today=12;
assert(light.clock(q,venue).x<0 && !light.clock(q,venue).night);
assert.equal(B3BALL.wearOf(q),0);
state.day_night=true;
assert(light.clock(q,venue).night);
state.pitch_balls=1800;
const worn=B3BALL.wearOf(q);
state.day++; state.left_today=90; state.innings=3;
assert(!light.clock(q,venue).night && B3BALL.wearOf(q)===worn);
assert(worn>.7 && worn<1);
state.pitch_balls=3400;
assert.equal(B3BALL.wearOf(q),1);
const field=(pitch_balls,shower_at,innings)=>B3BALL.groundOf({
  match_key:'showers',state:{pitch_balls,shower_at,innings,format:'odi',ground:{pitch_kind:'green'}}});
const dry=field(24,null,1), wet=field(24,24,1), drying=field(68,24,2), recovered=field(132,24,2);
assert.deepStrictEqual(B3BALL.groundOf({match_key:'showers',state:{pitch_balls:24,cloud_build:1,innings:1,
  format:'odi',ground:{pitch_kind:'green'}}}),dry);
assert(wet.wet===1 && drying.wet>0 && drying.wet<1 && recovered.wet===0);
assert(wet.decel>drying.decel && drying.decel>dry.decel && dry.decel===recovered.decel);
assert.equal(wet.e,dry.e);
assert.equal(wet.mu,dry.mu);
assert.equal(field(0,0,1).wet,1);
console.log('Match time, manual lighting, daily resets, surface wear and post-rain drying passed');
"""], cwd=Path(__file__).resolve().parents[1] / "webui", check=True)


if __name__ == "__main__":
    test_daylight()
