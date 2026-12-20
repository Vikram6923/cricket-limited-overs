"""Download CC BY-SA 4.0 originals by Acabashi for the local Phase 1 study."""
from pathlib import Path
import urllib.request, urllib.parse, hashlib, time, shutil
DATA = Path(__file__).resolve().parents[1]/'data/raw/mocap/batting_study'
FILES = [
  "Aythorpe Roding CC v Terling CC, Essex, England Video 2 batsman hits cover drives.webm",
  "Aythorpe Roding CC v Terling CC, Essex, England Video 4 bowler hit for six.webm",
  "Aythorpe Roding CC v Terling CC, Essex, England Video 6 full toss beamer hit to on side for run.webm",
  "Hatfield Heath CC v Potter Street & Church Langley CC Video 1 batting leave.webm",
  "Hatfield Heath CC v Potter Street & Church Langley CC Video 2 pull shot four runs.webm",
  "Hatfield Heath CC v Potter Street & Church Langley CC Video 4 pull shot.webm",
  "Hatfield Heath CC v Potter Street & Church Langley CC Video 5 forward defensive on side push shot.webm",
  "Hatfield Heath CC v Potter Street & Church Langley CC Video 6 straight drive for four.webm",
  "High Beach CC v Woodford Wells CC at High Beach, Essex, England cut shot 1.webm",
  "High Beach CC v Woodford Wells CC at High Beach, Essex, England off drive square drive and cut shots 1.webm",
  "High Beach CC v Woodford Wells CC at High Beach, Essex, England leg glance shot for two runs 1.webm",
  "High Beach CC v Woodford Wells CC at High Beach, Essex, England straight drive 1.webm",
  "Bohemians CC v Pimlico Strollers CC at Crouch End, London, England 66 Hook shot dead ball signal.webm"
]
SOURCES = dict(straight=7,cut=8,defence=6,leave=3,glance=10,square=9,hook=12,pull=4,drive=0)

def fetch():
    DATA.mkdir(parents=True,exist_ok=True)
    for key,num in SOURCES.items():
        dest = DATA/(key+'.webm')
        if dest.exists():
            continue
        name = FILES[num].replace(' ','_')
        h = hashlib.md5(name.encode()).hexdigest()
        url = f'https://upload.wikimedia.org/wikipedia/commons/{h[0]}/{h[:2]}/'+urllib.parse.quote(name,safe=',&')
        req = urllib.request.Request(url,headers={'User-Agent':'CricketShotStudy/1.0 (local sports biomechanics study)'})
        try:
            with urllib.request.urlopen(req,timeout=75) as response, dest.with_suffix('.partial').open('wb') as out:
                shutil.copyfileobj(response,out)
                if response.headers.get('Content-Length') and out.tell()!=int(response.headers['Content-Length']):
                    raise IOError('Incomplete file')
            dest.with_suffix('.partial').replace(dest)
            print(key,dest.stat().st_size,flush=True)
        except urllib.error.HTTPError as error:
            print(key,error,flush=True)
            if error.code==429:
                print(error.headers.get('Retry-After'))
                break
        time.sleep(6)

if __name__=='__main__':
    fetch()
