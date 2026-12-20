"""Optional Chrome smoke test of capture playback through the actual Flask UI."""
import json
import logging
from pathlib import Path
import sys
from threading import Thread

from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from web_ui import app


def check(page, url):
    cases = json.loads((ROOT / 'scripts/batting_transfer_cases.json').read_text())
    page.goto(url + '/?debug')
    page.evaluate("""() => {
      const box=document.createElement('div');
      document.body.appendChild(box);
      box.style='position:fixed;inset:0;width:640px;height:360px;z-index:99999';
      window.testBox=box;
      window.reads=new Set();
      // Ignore the shared pickup. Observe only reads from the stroke solver.
      for(const [name,clip] of Object.entries(B3CAPTURE)){
        const frames=clip.frames;
        Object.defineProperty(clip,'frames',{get(){
          const trace=new Error().stack;
          if(/at (transferStroke|capturedStroke) /.test(trace) &&
              !/at (preAt|liftAt) /.test(trace))reads.add(name);
          return frames;
        }});
      }
    }""")
    for key, args in cases.items():
        result = page.evaluate("""async ([i,intent,angle,spin,feet])=>{
          const q={match_key:'audit'+i,id:i+1,over:8,ball:1+i%6,phase:'middle',
            bowler:{name:'B',kind:spin?'right arm off spin':'right arm fast',arm:'right',
              control:1,p_wide:.03,p_nb:.004,spell:0},
            striker:{name:'A',hand:'right',sr:130,settled:.5},
            state:{format:'t20',innings:1,venue:'V'}};
          await BAT3D.ready(testBox,q);
          await BAT3D.bowl(testBox,q,()=>{});
          bat3dPause(true);
          const s=bat3d();
          for(let j=0;j<130&&s.st==='runup';j++)bat3dStep(50);
          if(feet)bat3dFeet(feet);
          const target=s.d.tc-B3BALL.LEAD;
          for(let j=0;j<60&&s.simT<target-.0001;j++)
            bat3dStep(Math.min(50,(target-s.simT)*1000));
          reads.clear();
          bat3dPlay(intent, angle);
          for(let j=0;j<4;j++)bat3dStep(35);
          const live=[...reads];
          reads.clear();
          bat3dAt(s.tcEff+.15,false);
          return [s.shot.stroke,s.shot.contact,live,[...reads]];
        }""", args)
        stroke, contact, live, replay = result
        assert stroke == key and contact == 'middle' and live == replay and len(live) == 1, result
        print(key, live[0], 'live and replay passed', flush=True)


if __name__ == '__main__':
    logging.getLogger('werkzeug').disabled = True
    with make_server('127.0.0.1', 0, app, threaded=True) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
            check(browser.new_page(), f'http://127.0.0.1:{server.server_port}')
            browser.close()
        finally:
            server.shutdown()
