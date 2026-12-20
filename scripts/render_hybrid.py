"""Optional browser smoke test and frame export. Requires Playwright and Chrome."""
import base64
from pathlib import Path
import sys
import cv2
import numpy as np

from playwright.sync_api import sync_playwright

out = Path(__file__).resolve().parents[1] / 'data/raw/mocap/batting_study'
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width':1100,'height':910})
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    models = '--models' in sys.argv
    transfers = '--transfers' in sys.argv
    extended = '--phase3' in sys.argv or transfers
    live = '--phase2' in sys.argv or extended
    pickup = live and '--pickup' in sys.argv
    phase = '--phase1' in sys.argv or live
    page.goto((out/('transfers.html' if transfers else 'phase3.html' if extended else 'phase2.html' if live else 'phase1.html' if phase else 'models.html' if models else 'hybrid.html')).as_uri())
    page.wait_for_function('!!window.showFrame')
    clips=page.locator('#clip option').evaluate_all('options=>options.map(o=>o.value)') if phase else (['models'] if models else ['drive2','pull1','pull2'])
    if phase:
        assert len(set(clips)) == (17 if transfers else 6 if extended else 3 if live else 9)
    for clip in clips:
        page.evaluate('showFrame(0)')
        if not models:
            page.select_option('#clip',clip)
        if phase:
            clip=('trial-' if transfers else 'p3-' if extended else 'p2-' if live else 'p1-')+clip
            assert page.get_attribute('#credit','href').startswith('https://commons.wikimedia.org/wiki/File:')
        if transfers:
            page.select_option('#mode','replay')
            page.evaluate('showFrame(-280)')
            assert 'Body motion from' in page.inner_text('#info')
            page.select_option('#mode','live')
            page.evaluate('showFrame(0)')
        elif live:
            page.select_option('#baseline','study')
            page.select_option('#mode','replay')
            page.evaluate('showFrame(-280)')
            assert page.inner_text('#leftTitle')=='Phase 1 study'
            page.select_option('#baseline','original')
            page.select_option('#mode','live')
            page.evaluate('showFrame(0)')
        page.click('#prev')
        assert page.input_value('#seek') == '-40'
        page.click('#next')
        assert page.input_value('#seek') == '0'
        for angle in ('3','2','1','0'):
            page.select_option('#view',angle)
            page.screenshot(path=out/f'{clip}-camera{angle}.jpg')
        for speed in ('1','.5','.125','.25'):
            page.select_option('#speed',speed)
        for j in (-760,-200,-120,240,0):
            page.click(f'[data-ms="{j}"]')
            assert int(page.input_value('#seek')) == j
        page.click('#play')
        page.wait_for_function("Number(document.querySelector('#seek').value)>0")
        if phase:
            page.select_option('#view','0' if live else '1')
        if pickup:
            page.select_option('#baseline','study')
            clip=clip.replace('p2-', 'pickup-')
        if clip == 'pull1':
            page.select_option('#view','2')
        for i in (range(0,39,2) if pickup else range(63) if '--all' in sys.argv else [0,25,34,38,43,53,62]):
            data = page.evaluate("""t=>{showFrame(t);return document.querySelector('canvas')
                .toDataURL('image/jpeg',.96).split(',')[1]}""", (i-38)*20)
            jpg = base64.b64decode(data)
            image = cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)
            for panel in np.hsplit(image,3 if models else 2):
                blue,green,red = cv2.split(panel.astype(np.int16))
                assert np.count_nonzero((blue-red>35)&(blue-green>15))>500,(clip,i)
            (out/f'{clip}-{i:02}.jpg').write_bytes(jpg)
        assert not errors, errors
        print(clip, 'passed', flush=True)
    browser.close()
