"""Extract the CC0 Studio bind surfaces and scan UVs for the offline fitter."""
from pathlib import Path
import bpy
import numpy as np

root=Path(__file__).resolve().parents[1]
out=root/'data/raw/anatomy'
bpy.ops.wm.read_factory_settings(use_empty=True)
with bpy.data.libraries.load(str(root/'data/raw/asset-review/body.blend')) as (src,dst):
    dst.objects=['GEO-body_male_realistic','GEO-head_animation_realistic']
for obj in dst.objects:
    bpy.context.collection.objects.link(obj)
bpy.ops.import_scene.gltf(filepath=str(out/'LeePerrySmith.glb'))
scan=max((o for o in bpy.context.selected_objects if o.type=='MESH'),key=lambda o:len(o.data.vertices))
for obj,name in zip([*dst.objects,scan],['body','head','scan']):
    mesh=obj.data
    mesh.calc_loop_triangles()
    verts=np.array([tuple(obj.matrix_world@v.co) for v in mesh.vertices])
    p=verts[:,[0,2,1]]*[1,1,-1]
    t=np.array([tuple(f.vertices) for f in mesh.loop_triangles])
    uv=np.array([tuple(v.uv) for v in mesh.uv_layers.active.data])
    loops=np.array([tuple(f.loops) for f in mesh.loop_triangles])
    np.savez(out/(name+'.npz'),p=p,t=t,uv=uv[loops])
    print(name,len(t),p.min(0),p.max(0),p[p[:,2].argmax()],flush=True)
