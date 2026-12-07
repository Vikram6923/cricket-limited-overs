"""Turn the bowling pack's FBX (data/raw/mocap/unity_bowling/, see the README) into one BVH file per action, for
scripts/build_moves.py. It runs inside Blender (4.2 or later; 5.2 LTS is what it was made with):

    blender -b --factory-startup --python scripts/fbx_to_bvh.py

The FBX holds the skeleton and its eight actions (60 frames a second); each is written as it was captured, with the
skeleton's root moving, in Blender's axes (z up, the actor facing -y), to data/raw/mocap/unity_bowling/bvh/.
"""
import os
import sys

import bpy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACK = os.path.join(ROOT, "data", "raw", "mocap", "unity_bowling")
SRC = os.path.join(PACK, "Animations", "CompleteFBX", "CricketBowlingAnimations.fbx")
OUT = os.path.join(PACK, "bvh")


def main() -> None:
    if not os.path.exists(SRC):
        sys.exit(f"{SRC} is missing: add the pack first (see the README)")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=SRC, automatic_bone_orientation=False)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    os.makedirs(OUT, exist_ok=True)
    for a in bpy.data.actions:
        if not a.name.startswith("Armature|"):       # the face's shape-key actions are left out
            continue
        arm.animation_data.action = a
        if getattr(a, "slots", None):                 # Blender 4.4+: an action's channels are in slots
            arm.animation_data.action_slot = a.slots[0]
        f0, f1 = map(int, a.frame_range)
        path = os.path.join(OUT, a.name.split("|")[-1] + ".bvh")
        bpy.ops.export_anim.bvh(filepath=path, frame_start=f0, frame_end=f1, root_transform_only=True, rotate_mode="ZYX")
        print(f"{path}: frames {f0}-{f1}")


main()
