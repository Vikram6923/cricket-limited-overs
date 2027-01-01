"""The app icons and the picture a shared link shows, drawn from the page's own logo (webui/icons/), and the web manifest that
names them (webui/app.webmanifest). Needs Playwright and Chrome.

    python scripts/build_icons.py
"""
import json, pathlib

from playwright.sync_api import sync_playwright
UI = pathlib.Path(__file__).resolve().parent.parent / "webui"
out = UI / "icons"; out.mkdir(exist_ok=True)
G = '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2ee88a"/><stop offset="1" stop-color="#14b866"/></linearGradient></defs>'
M = '<rect x="10" y="10" width="2.6" height="16" rx="1.3" fill="url(#g)"/><rect x="15.7" y="10" width="2.6" height="16" rx="1.3" fill="url(#g)"/><rect x="21.4" y="10" width="2.6" height="16" rx="1.3" fill="url(#g)"/><rect x="9.5" y="8" width="15" height="2" rx="1" fill="#eaf0fa"/><circle cx="26" cy="22" r="3.2" fill="#ff4061"/>'
plain = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 34">{G}<rect x="1" y="1" width="32" height="32" rx="9" fill="#0f1726" stroke="url(#g)" stroke-width="1.5"/>{M}</svg>'
full = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 34">{G}<rect width="34" height="34" fill="#0f1726"/><g transform="translate(17.6 17) scale(.86) translate(-18 -17)">{M}</g></svg>'
mask = full.replace("scale(.86)", "scale(.72)")
share = f'''<div style="width:1200px;height:630px;box-sizing:border-box;padding:0 90px;display:flex;align-items:center;gap:64px;background:radial-gradient(900px 600px at 20% 0,#12301f,#060a12 70%);color:#eaf0fa;font-family:Bahnschrift,'Segoe UI',sans-serif">
<div style="width:300px;flex:none">{plain}</div><div><div style="font-size:104px;line-height:.98;font-weight:700;letter-spacing:.01em">LIMITED<br>OVERS</div><div style="font-size:35px;margin-top:26px;color:#9fb0cc;line-height:1.35">Play the match, captain the side,<br>or live a whole career, ball by ball.</div></div></div>'''
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome")
    for name, svg, n in (("icon-192", plain, 192), ("icon-512", plain, 512), ("icon-180", full, 180), ("maskable-512", mask, 512)):
        pg = b.new_page(viewport={"width": n, "height": n}); pg.set_content(f"<style>*{{margin:0}}svg{{display:block;width:{n}px;height:{n}px}}</style>{svg}")
        pg.screenshot(path=str(out / f"{name}.png"), omit_background=True); pg.close()
    pg = b.new_page(viewport={"width": 1200, "height": 630}); pg.set_content(f"<style>*{{margin:0}}svg{{display:block;width:100%}}</style>{share}"); pg.screenshot(path=str(out / "share.png")); b.close()
(UI / "app.webmanifest").write_text(json.dumps({"name": "Limited Overs Cricket", "short_name": "Limited Overs", "description": "A cricket simulator, ball by ball.", "id": "/", "start_url": "/", "scope": "/", "display": "standalone", "background_color": "#060a12", "theme_color": "#060a12", "categories": ["games", "sports"],
  "icons": [{"src": "/ui/icons/icon-192.png", "sizes": "192x192", "type": "image/png"}, {"src": "/ui/icons/icon-512.png", "sizes": "512x512", "type": "image/png"}, {"src": "/ui/icons/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}]}, indent=1) + "\n", encoding="utf-8")
