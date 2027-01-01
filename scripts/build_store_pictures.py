"""The pictures both app stores ask for, taken from the game itself (docs/store/guide.md) -> docs/store/pictures/.

    python scripts/build_web.py --names made-up
    python scripts/build_store_pictures.py [home match view3d result auction career] [--device play iphone ipad]

The site in dist/web is played in Chrome at each size. Needs Playwright (pip install playwright) and Chrome. Look at every
picture before you upload it: nothing in it may name a real club, league or player.
"""
from __future__ import annotations

import argparse
import base64
import json
import sys
import threading
from functools import partial
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import serve_web  # noqa: E402

OUT, SITE = ROOT / "docs" / "store" / "pictures", ROOT / "dist" / "web"
# width, height, pixels to a point: 1080 x 1920 for Google Play, 1320 x 2868 (6.9 inch), 2064 x 2752 (13 inch)
DEVICES = {"play": (360, 640, 3), "iphone": (440, 956, 3), "ipad": (1032, 1376, 2)}
READY = "typeof META!=='undefined' && META && document.querySelector('#hero button')"
VIEW = "document.body.dataset.view==='%s'"


def press(pg, sel: str) -> bool:
    b = pg.locator(sel).locator("visible=true")
    if b.count() and b.first.is_enabled():
        b.first.click()
        return True
    return False


def start_match(pg, in_3d: bool) -> None:
    pg.evaluate(f"localStorage.setItem('lo.play3d','{int(in_3d)}'); openPre()")
    press(pg, "[data-call=Heads]")
    pg.wait_for_function("document.querySelector('#pre-b [data-d]')||" + VIEW % "v-captain")
    press(pg, "#pre-b [data-d]")
    pg.wait_for_function(VIEW % "v-captain")
    pg.wait_for_timeout(1500)


def go_on(pg, times: int, main: str) -> None:
    for _ in range(times):
        if not pg.evaluate(VIEW % "v-captain"):
            return
        press(pg, "#bsheet-in button.go, #bsheet-in .opt, #bsheet-in button") if pg.evaluate("sheetOpen()") else press(pg, main)
        pg.wait_for_timeout(700)
    if pg.evaluate("sheetOpen()"):
        press(pg, "#bsheet-in button.go, #bsheet-in .opt, #bsheet-in button")
        pg.wait_for_timeout(900)


def home(pg):
    pg.wait_for_timeout(800)


def match(pg):
    start_match(pg, False)
    go_on(pg, 16, "#cap-over-btn")


def view3d(pg):
    start_match(pg, True)
    pg.wait_for_timeout(16000)


def result(pg):
    pg.evaluate("heroFormat('t20'); simulateQuick()")
    pg.wait_for_function(VIEW % "v-results")
    pg.wait_for_timeout(1500)


def auction(pg):
    pg.evaluate("setMode('auction')")
    pg.wait_for_timeout(500)
    pg.evaluate("document.getElementById('a-user').selectedIndex = 0; document.getElementById('a-retain').value = 'none'")
    press(pg, "#go-btn")
    pg.wait_for_timeout(5000)
    for _ in range(3):
        press(pg, "#au-q button.go")
        pg.wait_for_timeout(1200)


def career(pg):
    pg.evaluate("setMode('career')")
    pg.wait_for_timeout(500)
    pg.evaluate("document.querySelector('#pc-new').click()")
    pg.wait_for_timeout(2000)
    pg.fill("#pn-form input[type=text]", "Arjun Rao")
    press(pg, "#pn-go")
    pg.wait_for_function("document.querySelector('#pc-go,.pc-opt')")
    pg.wait_for_timeout(1000)


SCENES = (home, match, view3d, result, auction, career)


def banner(br) -> None:
    """Google Play's banner (1024 x 500) and its icon (512 x 512)."""
    def inside(p: Path, kind: str) -> str:
        return f"data:image/{kind};base64,{base64.b64encode(p.read_bytes()).decode()}"
    icon = inside(ROOT / "ios" / "LimitedOvers" / "Assets.xcassets" / "AppIcon.appiconset" / "icon.png", "png")
    pg = br.new_page(viewport={"width": 1024, "height": 500})
    pg.set_content(f"""<style>body{{margin:0;height:500px;display:flex;align-items:center;justify-content:center;gap:40px;color:#f3f7ff;
      font:700 76px/1 'Bahnschrift','Segoe UI',sans-serif;letter-spacing:2px;background:linear-gradient(#060a12bb,#060a12dd),
      url({inside(ROOT / 'webui' / 'ground' / 'night.webp', 'webp')}) center/cover}}img{{width:190px;border-radius:42px}}
      small{{display:block;font-size:30px;font-weight:500;letter-spacing:1px;margin-top:20px;color:#2ee88a}}</style>
      <img src="{icon}"><div>LIMITED OVERS<small>Every ball. Your decisions.</small></div>""")
    pg.wait_for_timeout(400)
    pg.screenshot(path=str(OUT / "play_banner.png"))
    pg.set_viewport_size({"width": 512, "height": 512})
    pg.set_content(f'<style>body{{margin:0}}img{{width:512px;display:block}}</style><img src="{icon}">')
    pg.wait_for_timeout(300)
    pg.screenshot(path=str(OUT / "play_icon.png"))
    pg.close()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("scene", nargs="*", default=[f.__name__ for f in SCENES])
    ap.add_argument("--device", nargs="*", default=list(DEVICES))
    o = ap.parse_args()
    if not (SITE / "build.json").exists() or json.loads((SITE / "build.json").read_text(encoding="utf-8"))["names"] != "made-up":
        raise SystemExit("dist/web has real names or is not there: python scripts/build_web.py --names made-up")
    OUT.mkdir(parents=True, exist_ok=True)
    bad = 0
    with serve_web.Server(("127.0.0.1", 0), partial(serve_web.Handler, directory=str(SITE))) as server, sync_playwright() as p:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        br = p.chromium.launch(channel="chrome", args=["--enable-gpu", "--ignore-gpu-blocklist"])
        banner(br)
        for d in o.device:
            w, h, scale = DEVICES[d]
            for i, f in enumerate(SCENES, 1):
                if f.__name__ not in o.scene:
                    continue
                ctx = br.new_context(viewport={"width": w, "height": h}, device_scale_factor=scale, is_mobile=True, has_touch=True)
                ctx.add_init_script("localStorage.setItem('lo.tips.off','1');localStorage.setItem('lo.coach','9');localStorage.setItem('lo.coach.b','1')")
                pg = ctx.new_page()
                pg.set_default_timeout(60_000)
                try:
                    pg.goto(f"http://127.0.0.1:{server.server_port}/")
                    pg.wait_for_function(READY)
                    f(pg)
                    pg.screenshot(path=str(OUT / f"{d}_{i}_{f.__name__}.jpg"), type="jpeg", quality=88)
                    print("ok  ", d, f.__name__, flush=True)
                except Exception as e:      # the others are still worth having
                    bad += 1
                    print("FAIL", d, f.__name__, str(e)[:200], flush=True)
                ctx.close()
        br.close()
        server.shutdown()
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
