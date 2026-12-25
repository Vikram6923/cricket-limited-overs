from pathlib import Path
import numpy as np
import struct,json
from scipy.spatial import cKDTree
root=Path(__file__).resolve().parents[1]
raw=root/'data/raw/anatomy'
ui=root/'webui'


def read(path):
    data=path.read_bytes()
    size=struct.unpack_from('<I',data,4)[0]
    return json.loads(data[8:8+size]),bytearray(data[8+size:])


h,buf=read(ui/'b3model.bin')
kit,fit=read(ui/'athletes.bin')
meta,blob=read(raw/'b3tailor.bin')
if meta.get('anatomy') or 'scan' in meta['parts']['skin']:
    raise ValueError('Expected an unfitted b3tailor.bin from scripts/build_tailoring.py')
if meta['count'] != h['count']:
    raise ValueError('Tailoring recipe and current player mesh have different vertex counts')
lo,scale=np.array(h['box'])
p=lo+(np.frombuffer(buf,'<i2',h['count']*3).reshape(-1,3).astype(float)+32767)*scale
ids=np.frombuffer(fit,'<u2',kit['count'],kit['ids'])
p[ids]+=np.frombuffer(fit,'<i2',len(ids)*3,kit['offsets']).reshape(-1,3)*.00001
scan=np.load(raw/'scan.npz')
studio=np.load(raw/'body.npz')['p']
studio[:,0]-=(studio[:,0].min()+studio[:,0].max())/2
head=np.load(raw/'head.npz')['p']
head[:,0]-=(head[:,0].min()+head[:,0].max())/2


def surface(region):
    part=meta['parts'][region]
    pairs=np.frombuffer(blob,'<u2',part['n']*2,part['pair']).reshape(-1,2)
    delta=np.frombuffer(blob,'<i2',part['n']*3,part['delta']).reshape(-1,3)
    normal=np.frombuffer(blob,'i1',part['n']*3,part['normal']).reshape(-1,3)
    triangles=np.frombuffer(blob,'<u2',part['t']*3,part['index']).reshape(-1,3)
    return p[pairs].mean(1),delta,normal,triangles



def ramp(x,a,b):
    t=np.clip((x-a)/(b-a),0,1)
    return t*t*(3-2*t)


def bell(x,w):
    return np.exp(-(x/w)**2)


def fit_body(q,n,region):
    # Map studio sections to the game's shoulder, hip and knee heights.
    # Retain surface folds and the original joint centres, changing girth
    # along the local surface normal only.
    x,y,z=q.T
    a=abs(x)
    sx,sy,sz=studio.T
    off=np.zeros(len(q))
    if region=='shirt':
        torso=studio[(abs(sx)<.16)&(sy>.81)&(sy<1.42)]
        target=np.stack([x*.89,np.interp(y,[.92,1.10,1.30,1.44],[.83,1,1.205,1.364])],1)
        for side in (1,-1):
            half=torso[torso[:,2]*side>.018]
            dist,ids=cKDTree(half[:,:2]).query(target,k=8)
            weights=1/(dist**2+.00017)
            depth=(half[ids,2]*weights).sum(1)/weights.sum(1)
            # Leave ease for the fabric over the pectorals and lats.
            ease=.016+.012*bell(a-.083,.06)*bell(y-1.306,.082)
            diff=np.clip((depth-z)*side+ease,-.011,.022)
            mask=ramp(n[:,2]*side,.22,.8)*ramp(y,.97,1.11)*(1-ramp(y,1.355,1.415))*(1-ramp(a,.121,.171))
            off+=diff*.78*mask
        # Shoulder and upper arm profile measured from the Studio deltoid.
        upper=studio[(abs(sx)>.19)&(sy>1.07)&(sy<1.39)]
        ty=np.interp(y,[1.19,1.32,1.405,1.47],[1.08,1.19,1.306,1.39])
        section=rolling_radius(upper,ty)
        off+=np.clip(section-.034,.0,.014)*ramp(a,.13,.21)*ramp(y,1.213,1.30)*(1-ramp(y,1.397,1.472))
        off-=.009*ramp(a,.11,.145)*(1-ramp(a,.163,.21))*bell(y-1.102,.124)
    elif region=='trousers':
        # Quads and calves. Stay clear of crotch, cuffs and shin guards.
        leg=studio[(sx>.03)&(sx<.22)&(sy<.84)]
        ty=np.interp(y,[.15,.489,.83],[.145,.463,.79])
        radius=rolling_radius(leg,ty)
        shape=np.clip(radius-.045,-.004,.021)
        off+=shape*.65*ramp(a,.032,.083)*ramp(y,.14,.29)*(1-ramp(y,.73,.88))
        off*=1-.89*ramp(z,-.014,.05)*(1-ramp(y,.46,.58))
    else:
        # Transfer the forearm taper, with zero displacement at the grip.
        arm=studio[(abs(sx)>.251)&(sy>.835)&(sy<1.14)]
        radius=rolling_radius(arm,np.interp(y,[1.054,1.18,1.29],[.846,1.012,1.135]))
        off+=np.clip(radius-.023,0,.014)*.78*ramp(a,.29,.378)*(1-ramp(a,.425,.462))*ramp(y,1.055,1.125)*(1-ramp(y,1.218,1.294))
        neck=studio[(sy>1.405)&(sy<1.495)&(abs(sx)<.115)]
        width=np.percentile(abs(neck[:,0]),78)
        off+=min(.007,width*.085)*bell(y-1.463,.047)*ramp(a,.025,.057)*(1-ramp(a,.074,.095))
    return n*off[:,None]


def rolling_radius(points,ys):
    knots=np.linspace(points[:,1].min(),points[:,1].max(),32)
    radii=[]
    for y in knots:
        z=points[np.argsort(abs(points[:,1]-y))[:30],2]
        radii.append((np.percentile(z,96)-np.percentile(z,4))*.5)
    return np.interp(ys,knots,radii)



def face_fit(q):
    # Register the tip, upper lip, eyelids and brow at distinct heights.
    # UVs belong to the donated scan, not the MakeHuman skin atlas.
    from scipy.interpolate import LinearNDInterpolator
    x,y,z=q.T
    a=abs(x)
    sx,sy,sz=scan['p'][scan['t'].ravel()].T
    uv=scan['uv'].reshape(-1,2)
    use=(sz>1.14)&(uv[:,0]>.265)&(uv[:,0]<.735)&(uv[:,1]>.07)&(uv[:,1]<.68)
    scan_y=np.interp(y,[1.493,1.518,1.557,1.572,1.584,1.6195,1.632,1.69],
                       [-.65,-.17,.443,.82,1.10,1.785,2.069,3.4])
    scan_x=x*21.1-.065
    # Prefer the outermost skin at overlapping lip and nose projections.
    order=np.argsort(-sz[use])
    points=np.column_stack([sx[use],sy[use]])[order]
    _,ids=np.unique(np.round(points,2),axis=0,return_index=True)
    data=np.column_stack([sz[use],uv[use]])[order][ids]
    sample=LinearNDInterpolator(points[ids],data)(scan_x,scan_y)
    valid=np.isfinite(sample[:,0])
    sample[~valid]=[2.,.5,.4]
    # Fit the Studio animation head to the same facial landmarks.
    hv=head[head[:,2]>.075]
    hy=np.interp(y,[1.5,1.548,1.583,1.61,1.69],[.646,.694,.729,.759,.841])
    dist,idx=cKDTree(hv[:,:2]).query(np.column_stack([x*1.07,hy]),k=5)
    w=1/(dist**2+.000003)
    studio_depth=(hv[idx,2]*w).sum(1)/w.sum(1)
    scan_depth=.145+(sample[:,0]-2.06)*.046
    mask=valid*ramp(z,.077,.123)*(1-ramp(a,.051,.074))*ramp(y,1.493,1.519)*(1-ramp(y,1.657,1.697))
    eye=np.hypot((a-.033)/.023,(y-1.6195)/.016)
    lips=np.hypot(x/.029,(y-1.557)/.009)
    protect=ramp(eye,1.,1.64)*ramp(lips,.84,1.52)
    delta=np.zeros_like(q)
    delta[:,2]=np.clip((.56*scan_depth+.44*studio_depth-z)*.43,-.004,.005)*mask*protect
    # Retain jaw asymmetry from the scan and definition at the angles.
    delta[:,0]=np.sign(x)*(.0048*bell(y-1.536,.034)*bell(a-.049,.018)
                           -.002*bell(y-1.562,.018)*bell(a-.062,.012))*ramp(z,.046,.082)
    sample[:,0]=mask*ramp(eye,.68,1.15)
    return delta,sample[:,[1,2,0]]


# Recompute normals across split texture seams. Keep original normals at
# untouched vertices. Derive positions from the pre-fit cage on every run.
meshes={}
scan_uv=None
for region in ['skin','shirt','trousers']:
    orig,d,n,t=surface(region)
    q=orig+d*1e-5
    shift=fit_body(q,n/127.,region)
    if region=='skin':
        face,scan_uv=face_fit(q)
        shift+=face
    _,inv=np.unique(np.round(q,5),axis=0,return_inverse=True)
    inv=inv.ravel()
    count=np.bincount(inv)
    def average(v):
        return np.stack([np.bincount(inv,weights=c)/count for c in v.T],axis=1)[inv]
    shift=average(shift)
    for step in range(8):
        sums=np.zeros_like(q)
        cnt=np.zeros(len(q))
        for j,k in [(0,1),(1,2),(2,0)]:
            np.add.at(sums,t[:,j],shift[t[:,k]])
            np.add.at(sums,t[:,k],shift[t[:,j]])
            np.add.at(cnt,t[:,j],1)
            np.add.at(cnt,t[:,k],1)
        shift=.53*shift+.47*average(sums/np.maximum(1,cnt[:,None]))
    if region=='skin':
        # Lock the eye sockets after smoothing to keep the globe behind
        # the rims throughout the blink, including compact topology.
        x,y,z=q.T
        eye=np.hypot((abs(x)-.033)/.023,(y-1.6195)/.016)
        shift*=ramp(eye,1.,1.59)[:,None]
    packed=np.rint((q+shift-orig)*1e5)
    assert np.isfinite(packed).all() and abs(packed).max()<32767
    d[:]=packed
    updated=orig+d*1e-5
    def normals(v):
        i,j,k=t.T
        area=np.cross(v[j]-v[i],v[k]-v[i])
        sums=np.zeros_like(v)
        for corner in t.T:
            np.add.at(sums,corner,area)
        out=average(sums)
        return out/np.maximum(1e-12,np.linalg.norm(out,axis=1,keepdims=True))
    change=normals(updated)-normals(q)
    normal=n/127.+change*(.62 if region=='skin' else .79)
    normal/=np.maximum(1e-8,np.linalg.norm(normal,axis=1,keepdims=True))
    n[:]=np.rint(normal*127)
    print(region,'peak mm',round(np.linalg.norm(shift,axis=1).max()*1000,2),'changed',np.count_nonzero(np.any(shift!=0,axis=1)))
    meshes[region]=updated
    meshes[region+'_tri']=t

assert scan_uv[:,2].max()>.95
if not np.isfinite(scan_uv).all() or scan_uv.shape != (meta['parts']['skin']['n'], 3):
    raise ValueError('Each skin vertex needs finite scan coordinates and a blend weight')
meta['parts']['skin']['scan']=len(blob)
meta['anatomy']=1
info=json.dumps(meta,separators=(',',':')).encode()
info+=b' '*(-len(info)%4)
payload=np.rint(np.clip(scan_uv,0,1)*65535).astype('<u2').tobytes()
(ui/'b3tailor.bin').write_bytes(b'FIT1'+struct.pack('<I',len(info))+info+blob+payload)
np.savez(raw/'fitted.npz',**meshes,scan_uv=scan_uv)
