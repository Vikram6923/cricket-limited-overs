"""Build the match close-up meshes with Blender 5.2 in background mode.
The coarse skinned surface is the deformation cage. Every refined vertex has
one source edge, so all the existing body and face morphs remain available.
"""
import json
import struct
from pathlib import Path

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / 'webui'
bpy.ops.wm.read_factory_settings(use_empty=True)


def read(name):
    raw = (UI / name).read_bytes()
    size = struct.unpack_from('<I', raw, 4)[0]
    return json.loads(raw[8:8+size]), raw[8+size:]


h, buf = read('b3model.bin')
kit, blob = read('athletes.bin')
n = h['count']
assert kit['vertices'] == n
lo, scale = np.array(h['box'])
start = np.cumsum([0] + [(x+3)//4*4 for x in h['sizes'][:5]])
P = lo + (np.frombuffer(buf,'<i2',n*3).reshape(-1,3).astype(float)+32767)*scale
uv = np.frombuffer(buf,'<u2',n*2,start[2]).reshape(-1,2)/65535
joint = np.frombuffer(buf,'u1',n*4,start[3]).reshape(-1,4)
weight = np.frombuffer(buf,'u1',n*4,start[4]).reshape(-1,4)/255.
idx = np.frombuffer(buf,'<u2',h['tris']*3,start[5])
ids = np.frombuffer(blob,'<u2',kit['count'],kit['ids'])
P[ids] += np.frombuffer(blob,'<i2',len(ids)*3,kit['offsets']).reshape(-1,3)*.00001
payload = bytearray()


def put(a, dtype):
    off = len(payload)
    payload.extend(np.asarray(a,dtype=dtype).tobytes())
    payload.extend(bytes(-len(payload)%4))
    return off


def bell(x, width):
    return np.exp(-(x/width)**2)


def sculpt(p, normal, region):
    x,y,z = p.T
    a = abs(x)
    shift = np.zeros_like(p)
    if region == 'skin':
        # Shape the chin pad, mandible, cheek planes, temples and brow arch.
        # Leave the lid margins, tear ducts, ear rim and lip opening in place.
        front = np.clip((z-.067)/.055,0,1)
        shift[:,0] = np.sign(x)*bell(y-1.536,.045)*bell(a-.05,.024)*.0048
        shift[:,2] = front*(
            .0046*bell(y-1.518,.019)*bell(x,.028)
            +.0032*bell(y-1.594,.015)*bell(a-.044,.016)
            -.0027*bell(y-1.565,.019)*bell(a-.05,.018)
            +.0024*bell(y-1.643,.012)*bell(a-.029,.02)
            +.0018*bell(y-1.608,.019)*bell(x,.01)
            +.0012*bell(y-1.553,.006)*bell(x,.022))
        shift[:,1] = -.0025*bell(y-1.504,.014)*front*bell(x,.04)
        # Forearm bellies taper into the original wrist and hand sockets.
        bulge=.004*bell(a-.386,.05)*bell(y-1.19,.087)
        bulge+=.003*bell(y-1.46,.05)*bell(a-.058,.018)
        # Neck tendons fan out towards the ears. Leave the neckline fixed.
        tendon=bell(a-.031-.36*(y-1.44),.009)*bell(y-1.471,.041)
        bulge+=.0028*tendon*np.clip((z-.015)*25,0,1)
        # Brachioradialis following the outside of the forearm, fading to
        # zero before the wrist. Keep the wrist and bat grip untouched.
        along=.68*(a-.39)-.73*(y-1.18)
        across=.73*(a-.39)+.68*(y-1.18)
        bulge+=bell(along,.071)*bell(across,.085)*(
            .0038*bell(across-.034+.14*along,.024)
            +.0026*bell(z-.044,.021)-.0012*bell(across-.011,.012))
        return shift+normal*bulge[:,None]
    if region=='shirt':
        # Extra ease over the chest and deltoids. Fold lines curve up toward
        # the side seams rather than following the old horizontal rings.
        d=.005+.011*bell(a-.202,.054)*bell(y-1.387,.093)
        d+=.008*bell(y-1.305,.075)*bell(a-.076,.07)*np.clip(10*z,0,1)
        arm=(a>.188)&(y>1.19)
        d+=.006*bell(a-.275,.043)*bell(y-1.32,.071)
        hem=y-.042*np.sin(x*10+z*7)-.17*a
        for height,amp,width in [(1.009,.006,.012),(1.052,.004,.009),(1.094,.003,.009)]:
            d+=amp*bell(hem-height,width)-amp*.35*bell(hem-height-.012,width)
        # Tension across the chest, folds running from the underarms
        # towards the waist, and compression where the sleeve meets its cuff.
        front=np.clip(z*12,0,1)
        d+=front*(.006*bell(y-1.331,.058)*bell(a-.088,.057)
                  -.003*bell(y-1.274-.16*a,.015)*bell(a-.083,.059))
        for height,slope,width in [(1.202,.57,.012),(1.154,.45,.009),(1.101,.26,.013)]:
            crease=y-height-slope*(a-.095)-.13*z-.012*np.sin(18*x)
            d+=bell(a-.134,.058)*(.005*bell(crease,width)-.003*bell(crease+.015,width))
        cuff=.68*a-.73*y+.767
        d+=arm*bell(a-.259,.061)*(.004*bell(cuff+.042+.24*z,.013)
                                 -.0025*bell(cuff+.022+.16*z,.01))
        d+=.005*bell(y-1.18,.14)*bell(a-.14,.045)
        d+=.003*bell(.68*a-.73*y+.767,.009)*arm
        neck=np.hypot(x/.085,(z-.015)/.075)
        d+=.006*bell(neck-1.14,.115)*(y>1.376)
        d*=1-.6*bell(y-1.45,.04)*bell(x,.08)
    else:
        # Tapered pants. Leave room under the jersey and behind the pads.
        d=.006+.007*bell(y-.67,.147)+.006*bell(y-.29,.11)
        d+=.0035*bell(y-.5,.072)*np.sin(104*y+28*a+19*z)
        d+=.003*bell(y-.18,.058)*np.sin(143*y+36*a-26*z)
        d+=.003*bell(y-.72,.11)*np.sin(89*a+5*y+7*z)
        # Diagonal breaks behind the knees and fabric pooling at the boot.
        knee=y-.46+.29*(a-.10)+.18*z
        d+=np.clip(-z*21,0,1)*(.005*bell(knee-.027,.016)
                               -.004*bell(knee,.012)+.005*bell(knee+.035,.015))
        ankle=y-.16+.19*z+.16*(a-.11)
        d+=.005*bell(ankle,.012)-.003*bell(ankle+.019,.012)
        d*=np.clip((.93-y)*19,0,1)
        d*=1-.59*np.clip(z*10,0,1)*np.clip((.56-y)*10,0,1)
    return normal*d[:,None]


def refine(tris):
    # Preserve the original UV islands through the 1-to-4 subdivision.
    vertices, local=np.unique(tris,return_inverse=True)
    local=local.reshape(-1,3)
    edges=np.vstack([local[:,[0,1]],local[:,[1,2]],local[:,[2,0]]])
    pairs,mid=np.unique(np.sort(edges,axis=1),axis=0,return_inverse=True)
    ab,bc,ca=mid.reshape(3,-1)+len(vertices)
    a,b,c=local.T
    faces=np.vstack([np.stack(f,axis=1) for f in
                     [(a,ab,ca),(ab,b,bc),(ca,bc,c),(ab,bc,ca)]])
    src=np.vstack([np.column_stack((vertices,vertices)),vertices[pairs]])
    return src,faces


def surface(name, xyz, faces):
    g=bpy.data.meshes.new(name)
    g.from_pydata(xyz.tolist(),[],faces.tolist())
    g.update()
    obj=bpy.data.objects.new(name,g)
    bpy.context.collection.objects.link(obj)
    return obj


def array(g,field):
    arr=np.empty(len(g.vertices)*3,dtype=np.float32)
    g.vertices.foreach_get(field,arr)
    return arr.reshape(-1,3)


def build(region,tri):
    src,faces=refine(tri)
    original=P[src].mean(axis=1)
    # Weld coincident geometry for fairing, retaining UVs per corner.
    _,first,back=np.unique(np.round(original,5),axis=0,return_index=True,return_inverse=True)
    back=back.ravel()
    welded=back[faces]
    good=(welded[:,0]!=welded[:,1])&(welded[:,1]!=welded[:,2])&(welded[:,2]!=welded[:,0])
    obj=surface(region,original[first],welded[good])
    mod=obj.modifiers.new('Relax cage','SMOOTH')
    mod.factor=.54 if region!='skin' else .34
    mod.iterations=3 if region!='skin' else 2
    bpy.context.view_layer.update()
    ev=obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    q=array(ev,'co').astype(float)
    shift=sculpt(q,array(ev,'normal'),region)
    obj.modifiers.clear()
    # Do not shrink open skin boundaries at the eyes or hands.
    if region=='skin':
        q=original[first]+(q-original[first])*.48
    q+=shift
    g=obj.data
    g.vertices.foreach_set('co',q.astype(np.float32).ravel())
    g.polygons.foreach_set('use_smooth',np.ones(len(g.polygons),dtype=bool))
    g.update()
    norms=array(g,'normal')[back]
    d=np.rint((q[back]-original)*100000)
    assert abs(d).max()<32767 and len(src)<65536
    print(region,len(src),len(faces),abs(d).max())
    channels=uv[src].mean(axis=1)
    layer=g.uv_layers.new(name='Game UV')
    layer.data.foreach_set('uv',channels[faces[good]].astype(np.float32).ravel())
    # Retain bone groups on the editable Blender object.
    weights=np.zeros((len(q),len(h['bones'])))
    for k in src[first].T:
        for j in range(4):
            weights[np.arange(len(q)),joint[k,j]]+=weight[k,j]*.5
    for b,bone in enumerate(h['bones']):
        if not weights[:,b].any():
            continue
        group=obj.vertex_groups.new(name=bone['name'])
        for i in np.flatnonzero(weights[:,b]):
            group.add([int(i)],float(weights[i,b]),'REPLACE')
    mat=bpy.data.materials.new(region)
    mat.diffuse_color={'shirt':(.023,.2,.58,1),'trousers':(.016,.08,.25,1),'skin':(.42,.22,.12,1)}[region]
    g.materials.append(mat)
    obj.rotation_euler.x=np.pi/2
    return dict(n=len(src),t=len(faces),pair=put(src,'<u2'),delta=put(d,'<i2'),
                normal=put(np.rint(norms*127),'i1'),index=put(faces,'<u2'))


parts={}
for offset,count,reg in h['groups']:
    name=h['regions'][reg]
    tri=idx[offset:offset+count].reshape(-1,3)
    if name in ('shirt','trousers','skin'):
        parts[name]=build(name,tri)
    else:
        used,local=np.unique(tri,return_inverse=True)
        obj=surface(name,P[used],local.reshape(-1,3))
        obj.rotation_euler.x=np.pi/2
        obj.data.polygons.foreach_set('use_smooth',np.ones(len(tri),dtype=bool))
        obj.data.update()
        uvmap=obj.data.uv_layers.new(name='Game UV')
        uvmap.data.foreach_set('uv',uv[tri].astype(np.float32).ravel())

info=json.dumps(dict(count=n,parts=parts),separators=(',',':')).encode()
info+=b' '*(-len(info)%4)
# Not the shipped file yet: scripts/fit_anatomy.py fits this to the anatomy scans and writes webui/b3tailor.bin.
raw=ROOT/'data/raw/anatomy'
raw.mkdir(parents=True,exist_ok=True)
(raw/'b3tailor.bin').write_bytes(b'FIT1'+struct.pack('<I',len(info))+info+payload)
# Pack the section of each CC0 MakeHuman UV map containing the face at
# source density. The existing body atlases still cover arms and neck.
skin_folder=ROOT/'data/raw/makehuman/system_assets/x/skins'
for name,path in [('dark','young_african_male/young_darkskinned_male_diffuse.png'),
                  ('mid','young_asian_male/young_lightskinned_male_diffuse3.png'),
                  ('light','young_caucasian_male/young_lightskinned_male_diffuse.png')]:
    texture=bpy.data.images.load(str(skin_folder/path))
    width,height=texture.size
    assert width%8==height%8==0
    # Keep byte-backed images in the source sRGB encoding.
    pixels=np.empty(width*height*4,dtype=np.float32)
    texture.pixels.foreach_get(pixels)
    region=pixels.reshape(height,width,4)[3*height//8:5*height//8,3*width//4:,:]
    face=bpy.data.images.new('Face '+name,width=width//4,height=height//4,float_buffer=False)
    face.pixels.foreach_set(region.copy().ravel())
    face.filepath_raw=str(UI/'b3tex'/('face_'+name+'.jpg'))
    face.file_format='JPEG'
    face.save(quality=95)
    bpy.data.images.remove(texture)
    bpy.data.images.remove(face)

out=ROOT/'docs/kit'
out.mkdir(exist_ok=True,parents=True)
# Show the character in material preview with local, packed maps. The game
# adds the player's selected colours, facial hair, team print and equipment.
maps={'skin':'skin_mid.jpg','hand':'skin_mid.jpg','eye':'eye.png','brow':'brow.png',
      'lash':'lash.png','hair':'hair.png','shoe':'shoe.jpg'}
for obj in bpy.context.scene.objects:
    name=obj.name
    if name not in maps:
        continue
    g=obj.data
    if not g.materials:
        g.materials.append(bpy.data.materials.new(name))
    mat=g.materials[0]
    mat.use_nodes=True
    shader=mat.node_tree.nodes.get('Principled BSDF')
    tex=mat.node_tree.nodes.new('ShaderNodeTexImage')
    tex.location=(-420,280)
    im=bpy.data.images.load(str(UI/'b3tex'/maps[name]),check_existing=True)
    if not im.packed_file:
        im.pack()
    tex.image=im
    mat.node_tree.links.new(tex.outputs['Color'],shader.inputs['Base Color'])
    if name in ('brow','lash','hair'):
        mat.node_tree.links.new(tex.outputs['Alpha'],shader.inputs['Alpha'])
    if name=='eye':
        shader.inputs['Roughness'].default_value=.16
    if name=='hand':
        mat.diffuse_color=bpy.data.materials['skin'].diffuse_color
    if name in ('hair','brow','lash'):
        mat.diffuse_color=(.025,.018,.014,1)
for name in ('shirt','trousers'):
    mat=bpy.data.materials[name]
    mat.use_nodes=True
    shader=mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value=mat.diffuse_color
    shader.inputs['Roughness'].default_value=.78
    nodes=mat.node_tree.nodes
    links=mat.node_tree.links
    weave=nodes.new('ShaderNodeTexImage')
    weave.image=bpy.data.images.load(str(UI/'b3tex'/'cotton_jersey_nor_gl_1k.jpg'),check_existing=True)
    weave.image.colorspace_settings.name='Non-Color'
    if not weave.image.packed_file:
        weave.image.pack()
    uv_in=nodes.new('ShaderNodeTexCoord')
    tile=nodes.new('ShaderNodeVectorMath')
    tile.operation='SCALE'
    tile.inputs['Scale'].default_value=4
    bump=nodes.new('ShaderNodeNormalMap')
    bump.inputs['Strength'].default_value=.38 if name=='shirt' else .23
    for i,node in enumerate([bump,weave,tile,uv_in]):
        node.location=(-360-i*310,-260)
    links.new(uv_in.outputs['UV'],tile.inputs[0])
    links.new(tile.outputs[0],weave.inputs['Vector'])
    links.new(weave.outputs['Color'],bump.inputs['Color'])
    links.new(bump.outputs['Normal'],shader.inputs['Normal'])

bpy.context.preferences.filepaths.save_version=0
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            v=area.spaces.active
            v.overlay.show_overlays=False
            v.shading.color_type='MATERIAL'
            v.region_3d.view_location=(0,0,.97)
            v.region_3d.view_distance=2.4
            v.region_3d.view_rotation=(.707107,.707107,0,0)
            v.region_3d.view_perspective='ORTHO'
bpy.ops.wm.save_as_mainfile(filepath=str(out/'tailoring.blend'),compress=True)
