"""Fit five HSRD-100 scans to the B3M2 cage -> webui/b3heads.bin.

Scans: Digital Reality Lab (2025), HSRD-100, CC BY 4.0 (credited in README.md),
https://huggingface.co/datasets/digitalrealitylab/HSRD-100 at revision 30afa4d.
From each capture below, save the OBJ in scans/<capture>-Scan-LOD0.zip as
data/raw/heads/<capture>.obj.

Input: the LOD0 OBJ members only. No photos, scan textures or full scans
are packed. The output is a sparse set of signed contour and normal offsets.
"""
import json
import struct
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, maximum_filter, map_coordinates

project = Path(__file__).resolve().parents[1]
ROOT = project / 'data/raw/heads'
ui = project / 'webui'
# Scan plane origin (mm), nose on orthographic inspection grid (mm),
# yaw and pitch. Source axes are Z up, Y forward.
scans={
    'HSR0023-Body-017':(-2.58,-36.16,151,158,-5,4),
    'HSR0040-Body-004':(15.05,-80.31,155,203,-6,-4),
    'HSR0042-Body-045':(36.44,38.55,143,210,-1,2),
    'HSR0081-Body-014':(12.88,6.88,205,187,18,-7),
    'HSR0161-Body-007':(14.16,-36.68,138,237,-5,-32)}


def cloud(name):
    x0,y0,u,v,yaw,pitch=scans[name]
    with (ROOT/(name+'.obj')).open('rb') as f:
        p=np.array([line.split()[1:4] for line in f if line.startswith(b'v ')],float)
    assert 490000 < len(p) < 510000 and np.isfinite(p).all()
    x,d,y=(p*1000).T
    y=y-y.max()+v-20
    x=-x+x0+150-u
    d=d-y0
    k=(abs(x)<12)&(abs(y)<12)
    d=d-d[k].max()
    a,b=np.radians([yaw,pitch])
    x,d=np.cos(a)*x-np.sin(a)*d,np.cos(a)*d+np.sin(a)*x
    y,d=np.cos(b)*y-np.sin(b)*d,np.cos(b)*d+np.sin(b)*y
    if name.startswith('HSR0161'):
        x,y=.985*x-.174*y,.174*x+.985*y
    k=(abs(x)<110)&(abs(y)<120)&(d>-100)
    return np.array([x[k],y[k],d[k]]).T

# Vertical landmarks relative to the nose for chin, mouth, tip, eyes.
landmarks=[(-74,-32,1,31),(-77,-31,6,41),(-69,-32,2,32),
           (-66,-33,0,26),(-75,-35,-6,27)]


def surface(name, levels):
    x,y,d=cloud(name).T
    # Reject neck, collar, hair and hat brim. Fit only the central face.
    keep=(np.abs(x)<84)&(y>-83)&(y<61)&(d<8)
    if name.startswith('HSR0161'):
        keep &= y<36
    grid=np.full((181,181),-120.)
    row=np.rint(y[keep]+90).astype(int)
    col=np.rint(x[keep]+90).astype(int)
    np.maximum.at(grid,(row,col),d[keep])
    # Sample the outer surface. Smooth across small gaps in the point cloud.
    grid=maximum_filter(grid,5)
    w=(grid>-90).astype(float)
    z=gaussian_filter(grid*w,2.3)/np.maximum(gaussian_filter(w,2.3),.001)
    z=np.where(gaussian_filter(w,2.3)>.12,z,-100)
    z=(z+z[:,::-1])*.5
    # Align chin, lip centre, tip and lid line to the animated template.
    xx,yy=np.meshgrid(np.arange(81),np.arange(1490,1691))
    sy=np.interp(yy,[1508,1550,1581,1620,1670],[*levels,levels[-1]+48])
    depth=map_coordinates(z,[90+sy,90+xx],order=1)
    # Subtract a robust cheek reference, preserving relief and jaw projection.
    depth-=np.median(depth[88:104,29:42])
    return depth


def ramp(x,a,b):
    t=np.clip((x-a)/(b-a),0,1)
    return t*t*(3-2*t)


def build():
    data=(ui/'b3model.bin').read_bytes()
    size=struct.unpack_from('<I',data,4)[0]
    header=json.loads(data[8:8+size])
    lo,scale=np.array(header['box'])
    p=np.frombuffer(data,'<i2',header['count']*3,8+size).reshape(-1,3)
    points=1000*(lo+(p.astype(float)+32767)*scale)
    groups=header['groups']
    start,count,_=next(g for g in groups if header['regions'][g[2]]=='skin')
    idx=8+size+sum((n+3)//4*4 for n in header['sizes'][:5])
    vertices=np.unique(np.frombuffer(data,'<u2',count,idx+2*start))
    x,y,z=points[vertices].T
    ids=vertices[(abs(x)<80)&(y>1490)&(y<1690)&(z>45)]
    x,y,z=points[ids].T
    a=abs(x)
    coord=[y-1490,a]
    depths=np.stack([surface(name,l) for name,l in zip(scans,landmarks)])
    # The fifth capture has a brim above the eye line.
    mean=np.median(depths[:4],axis=0)
    relief=gaussian_filter(np.clip(depths-mean,-9,9),(0,4,4))
    # Transverse change from the measured half-width of each jaw section.
    width=gaussian_filter((depths>-28).sum(axis=2).astype(float),(0,8))
    width=np.clip(width-np.median(width[:4],axis=0),-7,7)
    eye=ramp(np.hypot((a-32)/22,(y-1620)/13),.86,1.52)
    lip=ramp(np.hypot(x/26,(y-1550)/11),.92,1.53)
    # Fade before the brow attachment and the upper edge of the depth
    # window. Preserve the original forehead underneath helmets and hair.
    mask=ramp(z,60,123)*ramp(y,1497,1524)*(1-ramp(y,1604,1627))*eye*lip
    result=[]
    for i,name in enumerate(scans):
        cap=1-ramp(y,1597,1615) if i==4 else np.ones_like(y)
        field=map_coordinates(relief[i],coord,order=1)
        dz=.76*field*mask*cap*(1-ramp(a,46,68))
        dx=.76*np.sign(x)*np.interp(y-1490,np.arange(201),width[i])
        dx*=ramp(a,30,63)*ramp(z,45,82)*(1-ramp(a,69,79))*cap
        dx*=ramp(y,1497,1535)*(1-ramp(y,1574,1610))*lip
        # Derivative of the smoothed scan relief for the close normal field.
        gy,gx=np.gradient(relief[i])
        fade=.4*mask*cap*(1-ramp(a,45,64))
        nx=-np.sign(x)*map_coordinates(gx,coord,order=1)*fade
        ny=-map_coordinates(gy,coord,order=1)*fade
        delta=np.stack([dx*10,dz*10,nx*200,ny*200],axis=1)
        assert np.isfinite(delta).all() and abs(dz).max()>2
        print(name,'peak x/z (mm)',np.round([abs(dx).max(),abs(dz).max()],2))
        result.append(np.clip(delta.round(),-127,127).astype('i1'))
    fields=np.stack(result)
    used=fields.any(axis=(0,2))
    assert len(set(k.split('-')[0] for k in scans))==len(scans)
    assert len({s.tobytes() for s in fields})==len(scans)
    payload=struct.pack('<4sHH',b'HSR1',len(points),used.sum())
    payload+=ids[used].astype('<u2').tobytes()+fields[:,used].tobytes()
    (ui/'b3heads.bin').write_bytes(payload)
    print('bytes',len(payload),'vertices per head',used.sum())


if __name__=='__main__':
    build()
