"""Build the offline RTMW3D-X tracks. Adapted from Acabashi, CC BY-SA 4.0."""
import json
from urllib.parse import quote
import cv2 as cv
import numpy as np
from scipy.ndimage import gaussian_filter1d
from phase1_extract import DATA, CLIPS, crops
from fetch_batting import FILES, SOURCES
from pathlib import Path

def smooth(x, sigma=1.15):
    return gaussian_filter1d(x,sigma,axis=0,mode='nearest')

def blade(frames,grip):
    # Score narrow wood-coloured rays against both flanks. Dynamic programming
    # discourages switching to the pads, pitch or stumps between exposures.
    a=np.radians(np.arange(0,360,4))
    rays=np.array([np.sin(a),-np.cos(a)]).T
    scores=[]
    for frame,g in zip(frames,grip):
        hsv=cv.cvtColor(frame,cv.COLOR_BGR2HSV)
        mask=cv.GaussianBlur(cv.inRange(hsv,(8,42,82),(28,255,255)),(9,9),3)/255.
        def ray(offset):
            xy=g*1.5+[240,210]+rays[:,None]*np.arange(28,130,3)[None,:,None]+offset*rays[:,None,::-1]*[1,-1]
            x,y=np.rint(xy).astype(int).transpose(2,0,1)
            return mask[y.clip(0,679),x.clip(0,719)].mean(1)
        scores.append(ray(0)-.45*(ray(20)+ray(-20)))
    cost=.25*(1-rays@rays.T)
    best=scores[0]
    path=[]
    for s in scores[1:]:
        choices=best[:,None]-cost
        path.append(choices.argmax(0))
        best=s+choices.max(0)
    ix=[best.argmax()]
    for step in path[::-1]:
        ix.append(step[ix[-1]])
    ix=ix[::-1]
    strength=np.array(scores)[np.arange(len(ix)),ix]
    return rays[ix],strength

def track(key):
    name,event,_,_,_,azimuth=CLIPS[key]
    fps=30 if key=='hook' else 25
    start=round(.76*fps)
    stop={'pull':24,'leave':24}.get(key,99)
    raw=np.load(DATA/f'p1-{key}.npy')[:stop]
    t=(np.arange(len(raw))-start)/fps
    p=raw[:,:,:3].copy()
    # Repair individual low-score joints without inventing an unseen recovery.
    for j in [7,8,11,12,13,14,15,16,19,20,23,24,27,28]:
        ok=raw[:,j,3]>.28
        if ok.any():
            for col in p[:,j].T:
                col[~ok]=np.interp(t[~ok],t[ok],col[ok])
    w=.2+raw[:,15:17,3:4]
    alpha=.63*np.clip((raw[:,19:21,3:4]-.3)*4,0,1)
    if key in ('fwdDef','straight'):
        alpha[:15]=.63
    hands=((alpha*p[:,19:21]+(1-alpha)*p[:,15:17])*w).sum(1)/w.sum(1)
    rays,score=blade(crops(key),hands[:,:2])
    # In these intervals the strongest ray jumps to the bowler, a bare
    # forearm or the pitch. Retain the last observable axis, not a false ray.
    for lo,hi in {'leave':[(19,24)],'fwdDef':[(24,32)],'cut':[(22,28)],
                  'pull':[(20,24)]}.get(key,[]):
        rays[lo:hi]=rays[lo-1]
        score[lo:hi]=0
    if key=='fwdDef':
        # The bat passes behind the torso. Interpolate in the image plane
        # between the last visible backlift and the descending blade.
        a,b=np.arctan2(*rays[[12,20]].T)
        angles=np.linspace(a,b,9)
        rays[13:20]=np.column_stack((np.sin(angles),np.cos(angles)))[1:-1]
        score[13:20]=0
    hip=p[:,23:25].mean(1)
    feet=p[:,27:29]
    scale=np.median(feet[:6,:,1].mean(1)-p[:6,7:9,1].mean(1))/1.48
    if not 85<scale<190: raise ValueError((key,scale))
    a=np.radians(azimuth)
    c,s=np.cos(a),np.sin(a)
    def rotate(x,y,z):
        return np.column_stack((c*x+s*z,y,-s*x+c*z))
    def relative(joint):
        x,y,z=smooth(joint-hip).T
        return rotate(x/scale,-y/scale,-z)
    # Measured opening of shoulders and pelvis relative to the address.
    # End-on cameras observe the across-pitch component most reliably.
    def turn(j,width):
        span=smooth((p[:,j,0]-p[:,j+1,0])/scale/width,1.65)
        if abs(c)>.78:
            angle=np.arccos(np.clip(np.sign(c)*span,-.95,1))
        else:
            angle=np.arcsin(np.clip(np.sign(s)*span,-1,1))
        return smooth(angle-angle[:4].mean(),1.3)
    yaw=np.clip(.18+turn(23,.22)*.58,-.18,1.4)
    total=np.clip(.29+turn(11,.405),-.32,2.32)
    if key in ('pull','hook'):
        # End-on view: foreshortening makes the shoulder span ambiguous.
        # Use the observed crossing of the wrists relative to the pelvis.
        cross=smooth((p[:,15:17,0].mean(1)-hip[:,0])/scale,1.4)
        total=np.maximum(total,np.clip(1.38+2.6*cross,0,2.25))
    yaw=.65*yaw+.35*total
    shoulder=relative(p[:,11:13].mean(1))
    head=relative(p[:,7:9].mean(1))
    tilt=.65*shoulder+.35*head
    lean=np.clip(.19+tilt[:,0]*np.sin(total)+tilt[:,2]*np.cos(total),-.18,.7)
    roll=np.clip(-tilt[:,0]*np.cos(total)+tilt[:,2]*np.sin(total),-.66,.54)
    # Remove camera pan using the supporting ankle. Depth is pelvis-relative.
    front,back=[relative(foot) for foot in feet.transpose(1,0,2)]
    stride=smooth(front-back,1.65)
    move=np.clip(stride-stride[:5].mean(0),[-.2,-.22,-.23],[.5,.22,.23])
    root=-smooth(back-back[:5].mean(0),1.5)
    root[:,0]=np.clip(root[:,0],-.24,.42)
    root[:,1]=np.clip(-np.minimum(front[:,1],back[:,1])+.06,.68,.93)
    root[:,2]=np.clip(root[:,2],-.14,.16)
    # After the lead boot lands, changes of ankle separation mostly come
    # from the trailing foot and camera pan. Lock the planted contact patch.
    land=start-2
    planted=np.median(move[land-1:land+2],axis=0)
    weight=np.clip((np.arange(len(move))-land+4)/4,0,1)[:,None]
    for j in (0,2):
        move[:,j]=(1-weight[:,0])*move[:,j]+weight[:,0]*planted[j]
    lift=np.clip(move[:,1],-.15,.14)
    lift=np.minimum(lift,np.maximum(0,1-weight[:,0])*.14)
    # Infer the missing axis from hand separation when the blade is foreshortened.
    diff=p[:,16]-p[:,15]
    depth=np.clip(-diff[:,2]*3,-.66,.66)
    axis=rotate(rays[:,0],-rays[:,1],depth)
    if key=='pull':
        # The hidden blade follows the observed wrist velocity across the body.
        vx,vy=np.gradient(smooth(hands[:,:2],1),axis=0)[20:].T
        axis[20:]=rotate(vx,-vy,np.zeros_like(vx))
        axis[20:]/=np.maximum(.01,np.linalg.norm(axis[20:],axis=1,keepdims=True))
    axis=smooth(axis*np.clip(score[:,None],.06,.55),.92)
    axis/=np.maximum(.001,np.linalg.norm(axis,axis=1,keepdims=True))
    frames=np.column_stack((t,root,yaw,total,lean,roll,move[:,0],move[:,2],lift,
                            relative(hands),axis,relative(p[:,13]),relative(p[:,14])))
    print(key,'support',round(float((score>.14).mean()),2),'blade',
          np.round(np.degrees(np.arctan2(rays[:,0],-rays[:,1]))[::3]).astype(int),
          'yaw',total[::6].round(1),'grip',relative(hands)[start].round(2))
    return dict(fps=fps,event=event,source='https://commons.wikimedia.org/wiki/File:'+
                quote(FILES[SOURCES[name]].replace(' ','_'),safe=','),frames=frames.round(6).tolist(),
                bladeSupport=score.round(3).tolist())

if __name__=='__main__':
    data={k:track(k) for k in CLIPS}
    Path(__file__).with_name('phase1_motion.json').write_text(json.dumps(data,separators=(',',':'))+'\n')

