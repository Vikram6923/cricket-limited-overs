"""Build the offline graphics comparison and check every view in Chrome."""
import json
import math
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

rebuild = '--rebuild' in sys.argv
athletes = rebuild or '--athletes' in sys.argv
out = Path('docs/rebuild' if rebuild else 'docs/athletes' if athletes else 'docs/graphics_compare')
read = lambda name: json.loads((out / (name + '.json')).read_text())
separate = [read(name + '-play') for name in ('before', 'after')]
play = [read(name + '-paired') for name in ('before', 'after')] if rebuild else separate
run = [read(name)['samples'] for name in ('before', 'after')]
metrics = dict(play=[], run=[])


def stats(ms):
    if not ms:
        return ['—', '—']
    return [f'{1000*len(ms)/sum(ms):.1f}', f'{sorted(ms)[math.ceil(.95*len(ms))-1]:.1f} ms']


for mode in ('fast', 'balanced', 'sharp', 'effects'):
    if athletes and mode == 'effects':
        continue
    times = []
    for index, rows in enumerate(play):
        key = 'sharp' if mode == 'effects' and not index else mode
        sample = [r for r in rows if r['preset'] == key]
        if athletes:
            assert len(sample) == 10
        if sample:
            assert len(sample) == 10
            for a,b in zip(play[0][:10],sample):
                assert all(a[k] == b[k] for k in ('i','night','stroke','contact','stages'))
        times.append(stats([t for r in sample for t in r['ms']]))
    metrics['play'].append(['Sharp + both effects' if mode == 'effects' else mode.title(),
                            *times[0][:1], *times[1][:1], times[0][1], times[1][1]])
    if mode == 'effects':
        continue
    for night in (False, True):
        sets = [[r for r in rows if r['mode']==mode and r['night']==night] for rows in run]
        assert len(sets[1]) == 2
        fps = [stats([t for r in group for t in r['intervals']])[0] for group in sets]
        counts = [' → '.join(f"{g[0][key]['p50']:,}" for g in sets if g) for key in ('calls','tri')]
        metrics['run'].append([mode.title()+(' night' if night else ' day'),*fps,*counts])

if rebuild:
    metrics['separate'] = []
    for mode in ('fast','balanced','sharp'):
        values = []
        for rows in separate:
            sample=[r for r in rows if r['preset']==mode]
            assert len(sample)==10
            for a,b in zip(play[0][:10],sample):
                assert all(a[k]==b[k] for k in ('i','night','stroke','contact','stages'))
            values.append(stats([t for r in sample for t in r['ms']]))
        metrics['separate'].append([mode.title(), values[0][0], values[1][0], values[0][1], values[1][1]])
print(json.dumps(metrics))
(out / 'metrics.js').write_text('const metrics = '+json.dumps(metrics,indent=2)+';\n')
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    page = browser.new_page(viewport={'width':1600,'height':1000})
    errors = []
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.goto((out/'index.html').resolve().as_uri())
    assert page.locator('tbody tr').count() == (12 if rebuild else 9 if athletes else 10)
    for light in ['Day','Night']:
        page.get_by_text(light,exact=True).click()
        for i,button in enumerate(page.locator('#scene button').all()):
            button.click()
            page.evaluate('Promise.all(Array.from(document.images, i=>i.decode()))')
            if i==0 or (athletes and i in (1,2,3,4,6,7,8)):
                page.locator('figure').screenshot(path=out/(light.lower()+['','-helmet','-bowler','-portrait','-game','','-release','-drive','-close'][i]+'.jpg'),quality=95)
    page.get_by_text('Wipe',exact=True).click()
    page.locator('input').press('ArrowRight')
    assert page.locator('figure').evaluate("el=>el.style.getPropertyValue('--split')")=='51%'
    page.set_viewport_size({'width':390,'height':840})
    for mode in ['Wipe','Side by side']:
        page.get_by_text(mode,exact=True).click()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert not errors,errors
    browser.close()
