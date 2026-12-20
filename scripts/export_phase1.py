"""Encode the frames from render_hybrid.py --phase1 --all."""
import json
from pathlib import Path
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'data/raw/mocap/batting_study'
NAMES={
    "cover": "Cover drive",
    "straight": "Straight drive",
    "square": "Square drive",
    "glance": "Leg glance",
    "fwdDef": "Forward defence",
    "leave": "Leave",
    "pull": "Pull",
    "hook": "Hook",
    "cut": "Cut"
}
EXTENDED='--phase3' in sys.argv
LIVE='--phase2' in sys.argv or EXTENDED
if EXTENDED:
    NAMES={k:NAMES[k] for k in ('straight','square','cut','pull','hook','leave')}
elif LIVE:
    NAMES={k:NAMES[k] for k in ('cover','glance','fwdDef')}
TRACKS=json.loads((ROOT/'scripts/phase1_motion.json').read_text())
TRACKS={k:TRACKS[k] for k in NAMES}
STEM='phase3' if EXTENDED else 'phase2' if LIVE else 'phase1'
LEFT,RIGHT=('Previous game','Phase 2 game') if LIVE else ('Existing replay','RTMW3D-X')
if EXTENDED:
    RIGHT='New game'
RECOVERY='Estimated finish' if LIVE else 'Held pose'
CREDIT='Motion adapted from Acabashi, CC BY-SA 4.0 https://creativecommons.org/licenses/by-sa/4.0/ '
SOURCES=' '.join(track['source'] for track in TRACKS.values())
FONT='segoeuib.ttf' if Path('C:/Windows/Fonts/segoeuib.ttf').exists() else 'DejaVuSans-Bold.ttf'
NAVY='#0a1928'
MINT='#93f4d4'
def label(draw,x,y,text,size,color='white'):
    draw.text((x,y),text,font=ImageFont.truetype(FONT,size),fill=color,anchor='lm')

def panel(k,i,prefix=None):
    prefix=prefix or ('p3' if EXTENDED else 'p2' if LIVE else 'p1')
    with Image.open(OUT/f'{prefix}-{k}-{i:02}.jpg') as image:
        row=image.convert('RGB')
    d=ImageDraw.Draw(row)
    d.rectangle((638,0,641,640),fill=NAVY)
    return row

def encode():
    cmd=['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgb24','-s','1280x768',
         '-framerate','25/2','-i','-','-metadata','comment='+CREDIT+SOURCES,
         '-c:v','libx264','-pix_fmt','yuv420p','-crf','16','-movflags','+faststart',str(OUT/(STEM+'.mp4'))]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as proc:
        for k,title in NAMES.items():
            for i in range(63):
                ms=20*(i-38)
                f=Image.new('RGB',(1280,768),NAVY)
                f.paste(panel(k,i),(0,64))
                d=ImageDraw.Draw(f)
                label(d,25,31,LEFT,26)
                label(d,665,31,RIGHT,26,MINT)
                label(d,1000,31,RECOVERY if ms>TRACKS[k]['frames'][-1][0]*1000+1 else f'{ms:+} ms',22,'#ffd387')
                label(d,25,736,title+'   /   0.25x speed',22)
                if abs(ms)<=20:
                    label(d,532,736,'PASS' if k=='leave' else 'CONTACT',20,'#ffd387')
                label(d,744,736,'Motion adapted from Acabashi  /  CC BY-SA 4.0',20,'#bacadd')
                proc.stdin.write(f.tobytes())
        proc.stdin.close()
        if proc.wait(): raise RuntimeError('Video encoding failed')
    gallery()

def gallery(pickup=False):
    # The pickup-only export compares the old study with live timing.
    frames=[]
    for start in range(0,len(NAMES),3):
        for i in range(0,39 if pickup else 63,2):
            f=Image.new('RGB',(600,888),NAVY)
            d=ImageDraw.Draw(f)
            label(d,14,20,'Phase 1 study' if pickup else LEFT,17)
            label(d,314,20,RIGHT,17,MINT)
            if pickup:
                label(d,493,20,f'{(i-38)*20} ms',15,'#ffe59d')
            for j,k in enumerate(list(NAMES)[start:start+3]):
                y=40+j*272
                row=panel(k,i,'pickup' if pickup else None).crop((0,66,1280,638)).resize((600,268),Image.Resampling.LANCZOS)
                f.paste(row,(0,y))
                label(d,12,y+17,NAMES[k],15)
                if i==38: label(d,315,y+17,'Pass' if k=='leave' else 'Contact',15,'#ffe59d')
                if (i-38)*.02>TRACKS[k]['frames'][-1][0]+.001: label(d,315,y+17,RECOVERY,15,'#ffe59d')
            speed='0.25x' if pickup else '0.5x'
            label(d,12,869,speed+'   /   Motion adapted from Acabashi   /   CC BY-SA 4.0',14,'#bacadd')
            frames.append(f)
    frames[0].save(OUT/('backlift.gif' if pickup else STEM+'.gif'),save_all=True,append_images=frames[1:],duration=160 if pickup else 80,
                   loop=0,comment=(CREDIT+SOURCES).encode())

def adapted_sheet(name, rows):
    height=112+300*len(rows)
    f=Image.new('RGB',(1280,height),NAVY)
    d=ImageDraw.Draw(f)
    for x,t in ((0,'+100 ms'),(640,'+300 ms')):
        label(d,x+16,26,'Previous',20)
        label(d,x+336,26,'Retargeted',20,MINT)
        label(d,x+510,26,t,18,'#ffd387')
    for j,(k,title,source) in enumerate(rows):
        y=52+300*j
        for x,i in ((0,43),(640,53)):
            row=panel(k,i,'trial').crop((0,48,1280,636)).resize((640,294),Image.Resampling.LANCZOS)
            f.paste(row,(x,y))
        label(d,14,y+19,title,17)
        label(d,654,y+19,'Source motion · '+NAMES[source],16,MINT)
    d.rectangle((638,0,641,height-60),fill=NAVY)
    label(d,14,height-32,'Motion adapted from Acabashi   /   CC BY-SA 4.0   /   Same ball and impact in each pair',18,'#bacadd')
    f.save(OUT/(name+'.png'))

if __name__=='__main__':
    if '--transfers' in sys.argv:
        adapted_sheet('adapted',[('onDrive','On drive','straight'),('flick','Flick','glance'),
                      ('loftDrive','Lofted straight drive','straight'),('loftCover','Lofted cover drive','cover')])
        adapted_sheet('backfoot',[('backDef','Back-foot defence','fwdDef'),('glide','Late cut','cut'),
                      ('punch','Back-foot punch','straight'),('upper','Upper cut','cut'),('ramp','Ramp','cut')])
        adapted_sheet('sweeps',[('sweep','Sweep','pull'),('slogSweep','Slog sweep','hook'),
                      ('paddle','Paddle sweep','glance'),('reverse','Reverse sweep','cut')])
        adapted_sheet('lofted',[('slog','Slog','pull'),('insideOut','Inside-out','cover'),
                      ('scoop','Scoop','glance'),('helicopter','Helicopter','hook')])
    elif LIVE and '--pickup' in sys.argv:
        gallery(True)
    else:
        encode()
