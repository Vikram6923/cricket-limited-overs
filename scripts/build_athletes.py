"""Blender 5: build a fitted sports kit and trim for the two match athletes.
Run blender -b -t 3 --factory-startup --python scripts/build_athletes.py
The rest mesh and weight indices are from b3model.bin. Rebuild after changing
that mesh or b3gear.bin. All coordinates are game metres, Y up.
"""
import bpy
import json
import struct
import math
import numpy as np
from pathlib import Path
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / 'webui'
bpy.ops.wm.read_factory_settings(use_empty=True)


def read(name):
    data = (UI/name).read_bytes()
    size = struct.unpack_from('<I', data, 4)[0]
    return json.loads(data[8:8+size]), data[8+size:]


def mesh(name, points, faces):
    geo = bpy.data.meshes.new(name)
    geo.from_pydata(points, [], faces)
    geo.update()
    obj = bpy.data.objects.new(name, geo)
    bpy.context.collection.objects.link(obj)
    return obj


h, data = read('b3model.bin')
gear, raw = read('b3gear.bin')
n = h['count']
lo, step = np.array(h['box'])
P = lo + (np.frombuffer(data, '<i2', n*3).reshape(-1,3).astype(float)+32767)*step
N = np.frombuffer(data, 'i1', n*4, 6*n).reshape(-1,4)[:,:3]/127.
indices = np.frombuffer(data,'<u2',h['tris']*3,sum((k+3)//4*4 for k in h['sizes'][:5]))
body = mesh('Match athlete', P.tolist(), indices.reshape(-1,3).tolist())
for start,count,reg in h['groups']:
    mat = bpy.data.materials.new(h['regions'][reg])
    body.data.materials.append(mat)
    for i in range(start//3,(start+count)//3):
        body.data.polygons[i].material_index = reg

# Rest-shape tailoring. The cloth gets ease between the shoulder and waist,
# compression at each joint and diagonal tension folds near the side seams.
body.shape_key_add(name='Basis')
key = body.shape_key_add(name='Match fit')
fit = P.copy()
for start,count,reg in h['groups']:
    if reg not in (0,1,2,3):
        continue
    for i in np.unique(indices[start:start+count]):
        x,y,z = P[i]
        a = abs(x)
        def bell(center,width):
            return math.exp(-((y-center)/width)**2)
        if reg==0:
            slack = bell(1.03,.15)
            fold = math.sin(93*y+18*x+8*z+1.1*math.sin(33*y+14*x))
            d = .003 + .004*slack + (.0028*slack+.0006)*fold
            d += .004*bell(1.31,.1)
            # Form the neck rib in the shirt itself so its blend weights
            # stay continuous across clavicle and upper spine joints.
            if y>1.375:
                radius=math.hypot(x/.085,(z-.015)/.075)
                d += .005*math.exp(-((radius-1.12)/.16)**2)
        elif reg==1:
            d = .004 + .006*bell(.68,.15)+.005*bell(.25,.11)
            d += .004*(bell(.48,.09)+bell(.17,.07))*math.sin(y*125+13*x+18*z)
        elif reg==2 and a>.31 and 1.09<y<1.29:
            d = .003*bell(1.19,.063)
        elif reg==3:
            d = .002*bell(.062,.035)
        else:
            continue
        fit[i] = P[i]+N[i]*d
# Weld displacement at UV splits without welding the texture coordinates.
shared = {}
for i,p in enumerate(P):
    shared.setdefault(tuple(p),[]).append(i)
for ids in shared.values():
    if len(ids)>1:
        fit[ids] = fit[ids].mean(axis=0)
for i,p in enumerate(fit):
    key.data[i].co = p
key.value=1
bpy.context.view_layer.update()
evaluated=body.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
delta = fit-P
# Recompute the change in vertex normals using Blender's evaluated shape.
def normals(geo):
    return np.array([tuple(v.normal) for v in geo.vertices])
dn = normals(evaluated)-normals(body.data)
changed = np.flatnonzero(np.linalg.norm(delta,axis=1)>.00005)
payload = bytearray()
def put(values, dtype):
    offset = len(payload)
    payload.extend(np.asarray(values,dtype=dtype).tobytes())
    payload.extend(bytes(-len(payload)%4))
    return offset

header = dict(vertices=n, count=len(changed), ids=put(changed,'<u2'),
              offsets=put(np.rint(delta[changed]*100000),'<i2'),
              normals=put(np.rint(dn[changed]*127).clip(-127,127),'i1'), parts={})
palette=['#112139','#ecf2ee','#deac4a','#263746','#859aa4','#08111d']
mats=[]
for color in palette:
    mat=bpy.data.materials.new(color)
    mat.diffuse_color=[(int(color[i:i+2],16)/255)**2.2 for i in (1,3,5)]+[1]
    mats.append(mat)


def tree(p,tri):
    return BVHTree.FromPolygons(p.tolist(),tri.tolist(),all_triangles=True)


class Trim:
    """Project panels onto a base surface, retaining a bind vertex per corner."""
    def __init__(self,name,p,tri):
        self.name=name
        self.source=p
        self.tri=tri
        self.tree=tree(p,tri)
        self.points=[]
        self.faces=[]
        self.bind=[]
        self.colors=[]

    def patch(self,cols,rows,sample,color):
        base=len(self.points)
        for j in range(rows+1):
            for i in range(cols+1):
                origin,direction,rise=sample(i/cols,j/rows)
                pt,normal,idx,_=self.tree.ray_cast(origin,direction)
                if pt is None:
                    raise ValueError((self.name,origin,direction))
                self.points.append(tuple(pt-Vector(direction).normalized()*rise))
                ids=self.tri[idx]
                self.bind.append(ids[np.argmin(np.linalg.norm(self.source[ids]-np.array(pt),axis=1))])
                if i and j:
                    b=base+j*(cols+1)+i
                    self.faces.append((b-cols-2,b-cols-1,b,b-1))
                    self.colors.append(color)

    def write(self):
        obj=mesh(self.name,self.points,self.faces)
        geo=obj.data
        for mat in mats:
            geo.materials.append(mat)
        for poly,c in zip(geo.polygons,self.colors):
            poly.material_index=c
            poly.use_smooth=True
        geo.calc_loop_triangles()
        faces = np.array([t.vertices[:] for t in geo.loop_triangles])
        rgb = np.zeros(len(self.points),np.uint8)
        for poly in geo.polygons:
            rgb[list(poly.vertices)]=poly.material_index
        header['parts'][self.name]=dict(n=len(rgb), t=len(faces),
            p=put(np.rint(np.array(self.points)*10000),'<i2'), c=put(rgb,'u1'),
            bind=put(self.bind,'<u2'), i=put(faces,'<u2'))
        print(self.name,len(rgb),len(faces))
        return obj


sin,cos,pi=math.sin,math.cos,math.pi
uniform=Trim('uniform',fit,indices[:h['groups'][3][0]].reshape(-1,3))
# Cross-laced uppers, fitted to each instep.
uniform.tree=tree(fit,indices[h['groups'][3][0]:h['groups'][4][0]].reshape(-1,3))
uniform.tri=indices[h['groups'][3][0]:h['groups'][4][0]].reshape(-1,3)
for side in [-1,1]:
    for row in range(5):
        for sign in [-1,1]:
            def lace(u,v):
                z=.082+.013*row+sign*.012*(u-.5)+.004*v
                return (side*(.205+.05*(u-.5)),.19,z),(0,-1,0),.004+(sign+1)*.0006
            uniform.patch(7,1,lace,0 if row==0 else 1)
uniform.tri=indices[:h['groups'][3][0]].reshape(-1,3)
uniform.tree=tree(fit,uniform.tri)
# Low-profile white tape on the wrists and a charcoal compression band.
for side in [-1,1]:
    def band(u,v):
        a=2*pi*u
        anchor=Vector((side*.465,1.103,.173))
        axis=Vector((side*.48,-.5,.72)).normalized()
        tangent=axis.cross(Vector((0,0,1))).normalized()
        ray=tangent*sin(a)+axis.cross(tangent)*cos(a)
        return anchor+ray*.10+axis*((v-.5)*.036),-ray,.003
    uniform.patch(24,3,band,1 if side==1 else 0)
    uniform.patch(24,1,lambda u,v:(*band(u,.18+.10*v)[:2],.004),2)
uniform.write()

for name in ['helmet','cap','pad']:
    part=gear['parts'][name]
    pts=np.frombuffer(raw,'<i2',part['n']*3,part['pos']).reshape(-1,3)*(part['s']/32767.)
    tri=np.frombuffer(raw,'<u2',part['i'],part['idx']).reshape(-1,3)
    trim=Trim(name,pts,tri)
    if name=='pad':
        for side in [-1,1]:
            for x,w,color in [(.058,.005,0),(.053,.002,2)]:
                trim.patch(1,42,lambda u,v:((side*(x+w*u),-.38+.49*v,.23),(0,0,-1),.003),color)
        for y,c in [(.084,0),(.126,0),(.092,2)]:
            trim.patch(32,1,lambda u,v:((.108*(u-.5),y+.004*v,.23),(0,0,-1),.003),c)
        trim.patch(10,6,lambda u,v:((.034*(u-.5),.098+.022*v,.23),(0,0,-1),.004),0)
        for s in [-1,1]:
            trim.patch(4,1,lambda u,v:((s*.011*u,.104+.009*u+.003*v,.23),(0,0,-1),.005),1)
    else:
        def dome(a,y,rise):
            return (.23*sin(a),y,.23*cos(a)),(-sin(a),0,-cos(a)),rise
        # Edge braid, a shield with chevrons and countersunk helmet vents.
        for y,c in [(.031,0),(.036,2)]:
            trim.patch(88,1,lambda u,v:dome(u*2*pi,y+.003*v,.0018),c)
        for scale,c in [(1,2),(.86,0)]:
            trim.patch(10,6,lambda u,v:dome((u-.5)*.34*scale,.064+scale*((v-.5)*.032+.009*abs(2*u-1)*(1-v)),.003+(1-scale)*.008),c)
        for y in [.056,.063]:
            trim.patch(8,1,lambda u,v:dome((u-.5)*.21,y+.003*v+.006*abs(2*u-1),.005),1)
        if name=='helmet':
            for s in [-1,1]:
                for a in [1.12,1.48,1.84,2.20]:
                    for scale,c in [(1,4),(.76,5)]:
                        trim.patch(16,2,lambda u,v:dome(s*a+scale*v*.109*cos(2*pi*u),.063+scale*v*.005*sin(2*pi*u),.002+.002*(1-scale)),c)
        for s in [-1,1]:
            for k in range(3):
                trim.patch(2,6,lambda u,v:dome(pi+s*(.052+.115*k+.069*u+.077*v),.045+.022*v,.002),1 if k==1 else 2)
    obj=trim.write()
    obj.location=(0,1.6376,.0623) if name!='pad' else (.11,.49,0)

header['palette']=palette
info=json.dumps(header,separators=(',',':')).encode()
info += b' '*(-len(info)%4)
(UI/'athletes.bin').write_bytes(b'KIT1'+struct.pack('<I',len(info))+info+payload)
# Editable inspection scene. Stage the exported objects on two rest meshes
# with the existing shell geometry as a fit reference. The live game's
# skeleton, textures and shader work remain in the browser.
def reference(name, material):
    part=gear['parts'][name]
    vertices=np.frombuffer(raw,'<i2',part['n']*3,part['pos']).reshape(-1,3)*(part['s']/32767.)
    faces=np.frombuffer(raw,'<u2',part['i'],part['idx']).reshape(-1,3)
    obj=mesh(name+' base',vertices.tolist(),faces.tolist())
    obj.data.materials.append(material)
    return obj


def duplicate(obj):
    copy=obj.copy()
    bpy.context.collection.objects.link(copy)
    return copy


def place(obj, parent, offset=(0,0,0)):
    obj.parent=parent
    obj.location=offset
    for p in obj.data.polygons:
        p.use_smooth=True


for role,side in [('Striker',-1), ('Bowler',1)]:
    root=bpy.data.objects.new(role,None)
    bpy.context.collection.objects.link(root)
    root.rotation_euler.x=pi/2
    root.location.x=side*.72
    model=body if side<0 else duplicate(body)
    place(model,root)
    colors=['17469a','112e76','9b593c','e5ebef','fcf8ed','9b593c','261811','201813','221b18']
    if side>0:
        colors[:2]=['e6ac33','d8a52c']
    for slot,c in zip(model.material_slots,colors):
        slot.link='OBJECT'
        mat=bpy.data.materials.new(role+' '+slot.name)
        mat.diffuse_color=[(int(c[i:i+2],16)/255)**2.2 for i in (0,2,4)]+[1.]
        slot.material=mat
    trim=bpy.data.objects['uniform']
    place(trim if side<0 else duplicate(trim),root)
    name='helmet' if side<0 else 'cap'
    origin=Vector(h['skull'])+Vector(gear['parts'][name]['o'])
    place(bpy.data.objects[name],root,origin)
    place(reference(name,mats[0] if side<0 else model.material_slots[0].material),root,origin)
    if side<0:
        for part,material in [('helmet_pad',mats[5]),('helmet_grille',mats[4])]:
            place(reference(part,material),root,origin)
        for leg in [-1,1]:
            pad=bpy.data.objects['pad']
            place(pad if leg<0 else duplicate(pad),root,(leg*.16,.49,.04))
            for part,material in [('pad',mats[1]),('pad_straps',mats[0])]:
                place(reference(part,material),root,(leg*.16,.49,.04))
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            view=area.spaces.active
            view.overlay.show_overlays=False
            view.shading.color_type='MATERIAL'
            view.region_3d.view_location=(0,0,.89)
            view.region_3d.view_distance=3.4
            view.region_3d.view_rotation=(.707107,.707107,0,0)
            view.region_3d.view_perspective='ORTHO'

bpy.context.preferences.filepaths.save_version=0
(ROOT/'docs/athletes').mkdir(parents=True,exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'docs/athletes/match-kit.blend'),compress=True)
