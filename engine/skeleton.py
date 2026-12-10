"""The project's standard humanoid skeleton, and what its motion clips are tagged with.

Stage 1 of the graphics plan (reports/Cricket game graphics and engine choice.md) asks for one skeleton naming
scheme that every front end shares, so that bodies, gear and captured moves made once can be used by three.js
today and by Unity or Unreal later. The scheme is the one the 3D view already uses: the body (scripts/build_body.py
-> webui/b3model.bin) carries MakeHuman's "game engine" rig, which names its bones as the Unreal Engine 4 mannequin
does. So the standard is that mannequin's 53 bones (with the head spelt `Head`), and this module writes it down
with the names the other two common rigs give the same bones:

- Unity's Humanoid avatar (UnityEngine.HumanBodyBones), which any Unity rig is mapped onto when it is imported;
- Mixamo's rig (`mixamorig:` before each name), the most common source of free and bought clips.

Unreal Engine 5's own mannequin ("Manny") has five spine bones and two neck bones where this has three and one;
Unreal's IK Retargeter maps between the two by chains, which `CHAINS` gives.

The motion clips (scripts/build_moves.py -> webui/b3moves.json, b3bowl.json) are not stored bone by bone: each frame
is the pose of the fifteen joints the view's IK drives (b3body.js: JOINTS), and `CLIP_FIELDS` says which bone each
of a frame's fields belongs to. Each clip also names the moments a front end has to line up with the game:
`EVENTS`, in seconds from the clip's first frame.

    python -m engine.skeleton        # the whole description as JSON, for another engine's import script
"""
from __future__ import annotations

import json

VERSION = 1

# name -> parent (webui/b3model.bin's header lists the same bones with the same parents)
BONES: dict[str, str | None] = {"Root": None, "pelvis": "Root", "spine_01": "pelvis", "spine_02": "spine_01",
                                "spine_03": "spine_02", "neck_01": "spine_03", "Head": "neck_01"}
FINGERS = ("thumb", "index", "middle", "ring", "pinky")
for _s in "lr":
    BONES |= {f"thigh_{_s}": "pelvis", f"calf_{_s}": f"thigh_{_s}", f"foot_{_s}": f"calf_{_s}", f"ball_{_s}": f"foot_{_s}",
              f"clavicle_{_s}": "spine_03", f"upperarm_{_s}": f"clavicle_{_s}", f"lowerarm_{_s}": f"upperarm_{_s}",
              f"hand_{_s}": f"lowerarm_{_s}"}
    for _f in FINGERS:
        for _k in (1, 2, 3):
            BONES[f"{_f}_0{_k}_{_s}"] = f"hand_{_s}" if _k == 1 else f"{_f}_0{_k - 1}_{_s}"

# bone -> (Unity HumanBodyBones, Mixamo without its "mixamorig:"); Root has neither (the figure's place on the ground)
_UNITY_FINGER = {"thumb": "Thumb", "index": "Index", "middle": "Middle", "ring": "Ring", "pinky": "Little"}
_PHALANX = {1: "Proximal", 2: "Intermediate", 3: "Distal"}
OTHER_NAMES: dict[str, tuple[str, str]] = {
    "pelvis": ("Hips", "Hips"), "spine_01": ("Spine", "Spine"), "spine_02": ("Chest", "Spine1"),
    "spine_03": ("UpperChest", "Spine2"), "neck_01": ("Neck", "Neck"), "Head": ("Head", "Head")}
for _s, _side in (("l", "Left"), ("r", "Right")):
    OTHER_NAMES |= {
        f"thigh_{_s}": (f"{_side}UpperLeg", f"{_side}UpLeg"), f"calf_{_s}": (f"{_side}LowerLeg", f"{_side}Leg"),
        f"foot_{_s}": (f"{_side}Foot", f"{_side}Foot"), f"ball_{_s}": (f"{_side}Toes", f"{_side}ToeBase"),
        f"clavicle_{_s}": (f"{_side}Shoulder", f"{_side}Shoulder"), f"upperarm_{_s}": (f"{_side}UpperArm", f"{_side}Arm"),
        f"lowerarm_{_s}": (f"{_side}LowerArm", f"{_side}ForeArm"), f"hand_{_s}": (f"{_side}Hand", f"{_side}Hand")}
    for _f in FINGERS:
        for _k in (1, 2, 3):
            OTHER_NAMES[f"{_f}_0{_k}_{_s}"] = (f"{_side}{_UNITY_FINGER[_f]}{_PHALANX[_k]}",
                                               f"{_side}Hand{_f.capitalize()}{_k}")

# Unreal's IK Retargeter chains, named as its mannequin retargeters name them: chain -> bones, root end first
CHAINS: dict[str, list[str]] = {"Root": ["Root"], "Spine": ["spine_01", "spine_02", "spine_03"], "Head": ["neck_01", "Head"]}
for _s, _side in (("l", "Left"), ("r", "Right")):
    CHAINS |= {f"{_side}Clavicle": [f"clavicle_{_s}"], f"{_side}Arm": [f"upperarm_{_s}", f"lowerarm_{_s}", f"hand_{_s}"],
               f"{_side}Leg": [f"thigh_{_s}", f"calf_{_s}", f"foot_{_s}", f"ball_{_s}"]}
    for _f in FINGERS:
        CHAINS[f"{_side}{_f.capitalize()}"] = [f"{_f}_0{_k}_{_s}" for _k in (1, 2, 3)]

# a clip frame's fields (scripts/build_moves.py: LAYOUT) -> (the bone, what the field is). Places are in metres in the
# clip's frame (the pelvis over the origin at the first frame, facing +z, y up); turns are quaternions (x, y, z, w).
# A hand and an elbow are in the chest's frame, from its shoulder, scaled to the view's arm (b3body.js: L).
CLIP_FIELDS: dict[str, tuple[str, str]] = {
    "hip": ("pelvis", "place: the hip joints' middle, 2 cm above"), "pq": ("pelvis", "turn, in the clip's frame"),
    "sq": ("spine_03", "turn from the pelvis"), "hq": ("Head", "turn from the chest (spine_03)")}
for _k, _s in (("L", "l"), ("R", "r")):                  # the legs, then the arms, as a frame has them
    CLIP_FIELDS |= {f"a{_k}": (f"foot_{_s}", "place of the ankle"), f"f{_k}": (f"foot_{_s}", "turn, the foot flat at rest"),
                    f"k{_k}": (f"calf_{_s}", "place of the knee")}
for _k, _s in (("L", "l"), ("R", "r")):
    CLIP_FIELDS |= {f"h{_k}": (f"index_01_{_s}", "place of the hand (the index finger's knuckle), in the chest's frame"),
                    f"e{_k}": (f"lowerarm_{_s}", "place of the elbow, in the chest's frame")}

# the moments a clip is tagged with (a clip's "ev": name -> seconds from its first frame)
EVENTS: dict[str, str] = {
    "bfc": "back-foot contact: the bowling arm's side foot lands for the delivery stride",
    "ffc": "front-foot contact: the other foot lands, the last landing before the ball is let go",
    "rel": "release: the bowling arm 10 degrees past straight up, the front foot down",
    "contact": "bat meets ball (batting clips; none yet)",
}


def describe() -> dict:
    """the whole scheme, for another engine's import script"""
    return {"v": VERSION, "standard": "UE4 mannequin bone names (Head capitalised)",
            "bones": [{"name": b, "parent": p, "unity": OTHER_NAMES[b][0] if b in OTHER_NAMES else None,
                       "mixamo": "mixamorig:" + OTHER_NAMES[b][1] if b in OTHER_NAMES else None} for b, p in BONES.items()],
            "chains": CHAINS, "clip_fields": {k: {"bone": b, "what": w} for k, (b, w) in CLIP_FIELDS.items()},
            "events": EVENTS}


if __name__ == "__main__":
    print(json.dumps(describe(), indent=1))
