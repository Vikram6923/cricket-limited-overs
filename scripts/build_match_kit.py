"""Blender 5.2, background. Generate match trim in bind space from the reviewed CC0 sources."""
from pathlib import Path
import json, struct, zipfile
from math import cos, sin, pi, exp
import bpy
import numpy as np
from mathutils import Vector, kdtree, bvhtree

ROOT=Path(__file__).resolve().parents[1]
SRC=ROOT/'data/raw/asset-review'
UI=ROOT/'webui'
OUT=ROOT/'docs/match-kit'
OUT.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def read(name):
    raw=(UI/(name+'.bin')).read_bytes()
    size=struct.unpack_from('<I',raw,4)[0]
    return json.loads(raw[8:8+size]),raw[8+size:]


body,buf=read('b3model')
ath,base=read('athletes')
gear,gb=read('b3gear')
lo,scale=np.array(body['box'])
P=lo+(np.frombuffer(buf,'<i2',body['count']*3).reshape(-1,3).astype(float)+32767)*scale
I=np.frombuffer(buf,'<u2',body['tris']*3,sum((x+3)//4*4 for x in body['sizes'][:5]))
regions={body['regions'][i]:np.unique(I[off:off+n]) for off,n,i in body['groups']}
trees={}
for region in ['shirt','hand','shoe']:
    ids=regions[region]
    tree=kdtree.KDTree(len(ids))
    for i in ids:
        tree.insert(P[i],int(i))
    tree.balance()
    trees[region]=tree


def surface(name):
    a=gear['parts'][name]
    p=np.frombuffer(gb,'<i2',a['n']*3,a['pos']).reshape(-1,3)*a['s']/32767
    tri=np.frombuffer(gb,'<u2',a['i'],a['idx']).reshape(-1,3)
    return bvhtree.BVHTree.FromPolygons(p.tolist(),tri.tolist(),all_triangles=True)


def source(name,limit=None):
    bpy.ops.import_scene.gltf(filepath=str(SRC/(name+'.glb')))
    obj=next(o for o in bpy.context.selected_objects if o.type=='MESH')
    if limit:
        import bmesh
        bm=bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=.00015)
        bm.to_mesh(obj.data)
        bm.free()
        mod=obj.modifiers.new('Match reduction','DECIMATE')
        mod.ratio=limit/len(obj.data.loop_triangles)
    mesh=obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    points=np.array([tuple(obj.matrix_world@v.co) for v in mesh.vertices])
    # Blender to game, facing +Z.
    points=points[:,[0,2,1]]*[1,1,-1]
    points=(points-points.min(0))/np.ptp(points,axis=0)
    tris=np.array([tuple(t.vertices) for t in mesh.loop_triangles])
    bpy.data.objects.remove(obj,do_unlink=True)
    return points,tris


white='#edf1f5'
silver='#a7b8c6'
ink='#101c33'
blue='#1756ab'
ice='#43d5eb'
gold='#e6be6c'
palette=list(ath['palette'])
parts={}
payload=bytearray()


def pack(a,dtype):
    offset=len(payload)
    payload.extend(np.asarray(a,dtype=dtype).tobytes())
    payload.extend(bytes(-len(payload)%4))
    return offset


class Part:
    def __init__(self,name):
        self.name=name
        self.v=[]
        self.t=[]
        self.c=[]
        self.bind=[]

    def add(self,points,tris,color,region=None):
        start=len(self.v)
        self.t.extend(np.asarray(tris)+start)
        for j,p in enumerate(points):
            self.v.append(tuple(p))
            c=color if isinstance(color,str) else color[j]
            if c not in palette:
                palette.append(c)
            self.c.append(palette.index(c))
            if region:
                self.bind.append(trees[region].find(p)[1])

    def grid(self,n,m,fn,color,region=None):
        pts=[fn(i/n,j/m) for j in range(m+1) for i in range(n+1)]
        faces=[]
        for j in range(m):
            for i in range(n):
                a=j*(n+1)+i
                faces.extend([(a,a+1,a+n+1),(a+1,a+n+2,a+n+1)])
        self.add(pts,faces,color,region)

    def bead(self,center,size,color,region=None):
        def point(u,v):
            a=2*pi*u
            b=pi*(v-.5)
            return np.array(center)+np.array(size)*[cos(a)*cos(b),sin(b),sin(a)*cos(b)]
        self.grid(10,5,point,color,region)

    def write(self):
        n=len(self.v)
        assert n<65536 and max(self.c)<256 and np.isfinite(self.v).all()
        assert np.min(self.t)>=0 and np.max(self.t)<n
        part=dict(n=n,t=len(self.t),p=pack(np.rint(np.array(self.v)*10000),'<i2'),
                  c=pack(self.c,'u1'),i=pack(self.t,'<u2'))
        if self.bind:
            assert len(self.bind)==n
            part['bind']=pack(self.bind,'<u2')
        parts[self.name]=part
        mesh=bpy.data.meshes.new(self.name)
        mesh.from_pydata([(x,-z,y) for x,y,z in self.v],[],self.t)
        attr=mesh.color_attributes.new(name='Finish',type='BYTE_COLOR',domain='POINT')
        for row,k in zip(attr.data,self.c):
            row.color_srgb=tuple(int(palette[k][i:i+2],16)/255 for i in [1,3,5])+(1.,)
        obj=bpy.data.objects.new(self.name,mesh)
        bpy.context.collection.objects.link(obj)
        print(self.name,n,len(self.t),flush=True)


def donor(name):
    pts,faces=source(name)
    tree=bvhtree.BVHTree.FromPolygons(pts.tolist(),faces.tolist(),all_triangles=True)
    def sample(u,v):
        hit=tree.ray_cast((u,v,2),(0,0,-1))[0]
        return hit.z if hit is not None else .5
    return sample


def shoes(part):
    # Split Mint's static pair. Fit to the existing heel and toe contact
    # planes, replace the flat running sole with a studded cricket outsole.
    points,faces=source('running-shoes',4000)
    for side in [-1,1]:
        tri=faces[np.all((points[faces,0]-.5)*side>0,axis=1)]
        ids,remap=np.unique(tri,return_inverse=True)
        p=points[ids]
        a=(p-p.min(0))/np.ptp(p,axis=0)
        x,y,z=a.T
        pos=np.column_stack([side*(.198+.011*z)+.114*(x-.5),-.012+.121*y,-.055+.277*z])
        colors=[]
        for u,v,w in a:
            c=white
            if v<.083: c=ink
            elif v<.19: c=silver
            elif w<.16: c=blue if v<.64 else ink
            elif v>.73 and w<.45: c=ink
            elif .23<w<.68 and abs(u-.5)>.29:
                c=blue if .34<w-.28*(v-.33)<.51 else ice if .24<w-.28*(v-.33)<.30 else white
            elif w>.925: c=silver
            colors.append(c)
        part.add(pos,remap.reshape(-1,3),colors,'shoe')
        for dz in [-.022,.104,.144,.179]:
            for dx in [-.029,.029]:
                part.bead((side*(.2+.038*dz)+dx,-.010,dz),(.008,.007,.008),ink,'shoe')
        # A knitted ankle insert connects to the cuff as the foot bends.
        part.grid(20,5,lambda u,v:(side*(.198-.008*v)+.039*cos(2*pi*u),.053+.15*v,
                                 .005+.044*sin(2*pi*u)),ink,'shoe')
        top=bvhtree.BVHTree.FromPolygons(pos.tolist(),remap.reshape(-1,3).tolist(),all_triangles=True)
        for j in range(5):
            def lace(u,v):
                z=.071+.013*j+.004*v
                x=side*.203+.056*(u-.5)
                hit=top.ray_cast((x,.22,z),(0,-1,0))[0]
                return (x,(hit.y if hit else .078)+.0018,z)
            part.grid(6,1,lace,blue,'shoe')


def collar(part):
    # The MakeHuman polo comes in decimetres with an offset from the
    # exported HM08 origin. Retain the upper fold and wrap it around the
    # custom neckline. Blend the lower edge back into the jersey.
    with zipfile.ZipFile(SRC/'shirts.zip') as z:
        lines=z.read(next(n for n in z.namelist() if 'polo' in n and n.endswith('.obj'))).decode().splitlines()
    p=np.array([list(map(float,l.split()[1:4])) for l in lines if l.startswith('v ')])
    # Retopologise the upper fold as strips around the neck. Use the
    # source seam height in each angular sector, smoothing out the shoulder
    # panels so no cut edges project through the sleeve during release.
    crown=p[(p[:,1]>5.75)&(abs(p[:,0])<1.18)]
    theta=np.arctan2(abs(crown[:,0]),crown[:,2]-.02)
    def seam(a):
        w=np.exp(-((theta-a)/.16)**2+4*(crown[:,1]-6.4))
        return .1*np.average(crown[:,1],weights=w)+.844
    for side in [-1,1]:
        def flap(u,v,rise=0):
            # The pointed corners converge on either side of the placket.
            a=.11+u*(pi-.11)+.35*v*(1-u)**9
            front=max(0,cos(a))
            tip=exp(-(u/.082)**2)
            ytop=.34*seam(a)+.66*(1.495-.032*front)
            bottom=1.439-.029*front-.024*tip
            rx=.074+.035*v+rise
            rz=.069+.036*v+.022*v*front+rise
            return (side*rx*sin(a),ytop*(1-v)+bottom*v,.011+rz*cos(a))
        part.grid(32,5,flap,ink,'shirt')
        part.grid(32,1,lambda u,v:flap(u,.87+.043*v,.0015),gold,'shirt')
        part.grid(32,2,lambda u,v:flap(u,1,-.007*v),ink,'shirt')
    jersey=donor('jersey')
    # The facing follows the centre line of the Mint placket.
    def facing(u,v):
        rise=jersey(.5+.065*(u-.5),.78+.10*v)
        return (.022*(u-.5),1.362+.067*v,.155-.035*v+.006*(rise-.7))
    part.grid(4,10,facing,ink,'shirt')
    for v in [.24,.70]:
        part.bead(np.array(facing(.5,v))+[0,0,.002],(.0045,.0045,.0035),white,'shirt')


def guards(part):
    src=donor('pads')
    shell=surface('pad')
    # Retopologise over the existing curved shin and transfer relief from
    # one donor pad. Sample in cylindrical coordinates around each knee.
    def at(a,y,relief):
        d=Vector((sin(a),0,cos(a)))
        hit=shell.ray_cast(Vector((0,y,.03))+.3*d,-d)[0]
        return (hit if hit is not None else Vector((0,y,.03))+.079*d)+relief*d
    for j in range(-3,4):
        def rib(u,v):
            a=.295*j+.279*(u-.5)
            y=-.392+.341*v
            h=src(.248+.044*(j+u-.5),.13+.48*v)
            return at(a,y,.002+(.009+.006*(h-.6))*sin(pi*u)**.55*sin(pi*v)**.15)
        part.grid(6,12,rib,white)
    for j in range(3):
        def roll(u,v):
            a=2.5*(u-.5)
            y=-.048+.034*j+.032*v
            return at(a,y,.003+(.010+.007*(src(.25+.35*(u-.5),.68+.045*j)-.6))*sin(pi*v)**.5)
        part.grid(26,5,roll,white)
    for y,c in [(-.058,ink),(.057,ink),(-.066,ice),(.065,blue),(-.398,blue),(-.406,ink)]:
        part.grid(32,1,lambda u,v:at((u-.5)*2.55,y+.006*v,.005),c)
    for side in [-1,1]:
        for x,c in [(1.12,blue),(1.26,ink),(1.40,ice)]:
            part.grid(2,24,lambda u,v:at(side*(x+.116*u),-.399+.454*v,.0045),c)
    part.grid(10,6,lambda u,v:at(.64*(u-.5),.083+.040*v,.006),ink)
    for j in range(2):
        part.grid(8,1,lambda u,v:at(.41*(u-.5),.092+.01*j+.008*abs(2*u-1)+.004*v,.008),gold)


def helmet(part):
    src=donor('helmet')
    shell=surface('helmet')
    for side in [-1,1]:
        def mount(u,v):
            y=-.064+.086*v
            z=-.022+.064*u
            x=shell.ray_cast((side*.3,y,z),(-side,0,0))[0]
            depth=src(.82+.053*u,.38+.22*v)
            return (side*((abs(x.x) if x else .11)+.003+.008*(depth-.35)),y,z)
        part.grid(8,10,mount,ink)
        for y in [.19,.82]:
            p=np.array(mount(.62,y))
            part.bead(p+[side*.003,0,0],(.003,.008,.008),silver)
            part.bead(p+[side*.006,0,0],(.0015,.004,.004),ink)
        for i in range(3):
            part.grid(1,5,lambda u,v:np.array(mount(.10+i*.13+.054*u,.28+.41*v))+[side*.001,0,0],silver)
    # Retain the fitted grille and logo from the procedural helmet.


def gloves(part):
    src=donor('batting-gloves')
    hand=surface('glove')
    for side in [-1,1]:
        back=Vector((side*.747,.665,-.007)).normalized()
        axis=Vector((side*.21,-.23,.95)).normalized()
        cross=axis.cross(back).normalized()*side
        def point(x,z,r):
            origin=Vector((side*.507,1.023,.239))+cross*x+axis*z
            p=hand.ray_cast(origin+back*.10,-back,.135)[0]
            return (p if p else origin+back*.023)+back*r
        for j in range(4):
            def finger(u,v):
                h=src(.18+.205*(j+u-.5),.55+.32*v)
                return point(.019*(j+u-2),.018+.055*v,
                             .001+(.008+.004*(h-.6))*sin(pi*u)**.6*sin(pi*v)**.3)
            part.grid(5,6,finger,blue if j in (0,3) else white,'hand')
        for j,c in enumerate([ink,ice,blue,white]):
            part.grid(12,2,lambda u,v:point(.077*(u-.5),-.026+.01*j+.009*v+.013*abs(2*u-1),.005),c,'hand')


for name,build in [('uniform',lambda part:(collar(part),shoes(part))),('helmet',helmet),
                   ('pad',guards),('gloves',gloves)]:
    part=Part(name)
    build(part)
    part.write()
header=json.dumps(dict(parts=parts,palette=palette,vertices=len(P)),separators=(',',':')).encode()
header+=b' '*(-len(header)%4)
(UI/'match-kit.bin').write_bytes(b'MKT1'+struct.pack('<I',len(header))+header+payload)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'match-kit.blend'),compress=True)
