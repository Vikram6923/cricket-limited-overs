"""Read CMU motion-capture BVH files (Bruce Hahne's conversion: scripts/fetch_mocap.py) and work out where each joint
is, frame by frame.

The CMU skeleton stands like ours: y up, facing +z, its left side +x. Its first frame is the rest pose (a T-pose),
added by the conversion, so it is dropped. A joint's turn is its channels in the order given (Z, Y, X here), each
about its own axis in turn: R = Rz Ry Rx, in degrees.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np


@dataclass
class Joint:
    name: str
    parent: int
    offset: np.ndarray
    channels: list[str]
    end: np.ndarray | None = None        # an End Site's offset, if the joint has one


@dataclass
class Clip:
    joints: list[Joint]
    fps: float
    frames: np.ndarray                   # (n, channels)

    def index(self, name: str) -> int:
        return next(i for i, j in enumerate(self.joints) if j.name == name)


def read_bvh(path: Path) -> Clip:
    words = path.read_text(encoding="ascii").split()
    joints: list[Joint] = []
    stack: list[int] = []
    i = 0
    if words[i] != "HIERARCHY":
        raise ValueError(f"{path}: not a BVH file")
    i += 1
    while words[i] != "MOTION":
        w = words[i]
        if w in ("ROOT", "JOINT"):
            joints.append(Joint(words[i + 1], stack[-1] if stack else -1, np.zeros(3), []))
            i += 2
        elif w == "End":
            # End Site { OFFSET x y z }
            joints[stack[-1]].end = np.array([float(x) for x in words[i + 4:i + 7]])
            i += 8
        elif w == "{":
            stack.append(len(joints) - 1)
            i += 1
        elif w == "}":
            stack.pop()
            i += 1
        elif w == "OFFSET":
            joints[-1].offset = np.array([float(x) for x in words[i + 1:i + 4]])
            i += 4
        elif w == "CHANNELS":
            n = int(words[i + 1])
            joints[-1].channels = words[i + 2:i + 2 + n]
            i += 2 + n
        else:
            raise ValueError(f"{path}: unexpected {w!r}")
    n = int(words[i + 2])
    ft = float(words[i + 5])
    nch = sum(len(j.channels) for j in joints)
    data = np.array(words[i + 6:i + 6 + n * nch], dtype=float).reshape(n, nch)
    return Clip(joints, 1 / ft, data[1:])


def _axis(a: str, deg: np.ndarray) -> np.ndarray:
    """rotation matrices (n, 3, 3) about axis a by deg"""
    r = np.radians(deg)
    c, s = np.cos(r), np.sin(r)
    o, z = np.ones_like(r), np.zeros_like(r)
    if a == "X":
        m = [[o, z, z], [z, c, -s], [z, s, c]]
    elif a == "Y":
        m = [[c, z, s], [z, o, z], [-s, z, c]]
    else:
        m = [[c, -s, z], [s, c, z], [z, z, o]]
    return np.moveaxis(np.array(m), [0, 1], [-2, -1])


def world(clip: Clip) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """each joint's world position (n, joints, 3) and turn (n, joints, 3, 3), and each End Site's position
    (n, joints, 3; NaN where a joint has none), in the file's units"""
    n, J = len(clip.frames), len(clip.joints)
    P = np.zeros((n, J, 3))
    R = np.zeros((n, J, 3, 3))
    E = np.full((n, J, 3), np.nan)
    col = 0
    for j, jt in enumerate(clip.joints):
        local = np.broadcast_to(np.eye(3), (n, 3, 3)).copy()
        pos = np.broadcast_to(jt.offset, (n, 3)).copy()
        for ch in jt.channels:
            v = clip.frames[:, col]
            col += 1
            if ch.endswith("position"):
                pos[:, "XYZ".index(ch[0])] = v
            else:
                local = local @ _axis(ch[0], v)
        if jt.parent < 0:
            R[:, j], P[:, j] = local, pos
        else:
            R[:, j] = R[:, jt.parent] @ local
            P[:, j] = P[:, jt.parent] + np.einsum("nij,nj->ni", R[:, jt.parent], pos)
        if jt.end is not None:
            E[:, j] = P[:, j] + np.einsum("nij,j->ni", R[:, j], jt.end)
    return P, R, E


def yaw_of(m: np.ndarray) -> np.ndarray:
    """the heading (radians, 0 facing +z, turning towards +x positive) of frames (..., 3, 3)"""
    return np.arctan2(m[..., 0, 2], m[..., 2, 2])


def quat(m: np.ndarray) -> np.ndarray:
    """rotation matrices (..., 3, 3) as quaternions (..., 4: x, y, z, w), w >= 0"""
    m = np.asarray(m)
    sh = m.shape[:-2]
    m = m.reshape(-1, 3, 3)
    q = np.zeros((len(m), 4))
    for k, a in enumerate(m):
        t = np.trace(a)
        if t > 0:
            s = math.sqrt(t + 1) * 2
            q[k] = [(a[2, 1] - a[1, 2]) / s, (a[0, 2] - a[2, 0]) / s, (a[1, 0] - a[0, 1]) / s, s / 4]
        else:
            i = int(np.argmax(np.diag(a)))
            j, l = (i + 1) % 3, (i + 2) % 3
            s = math.sqrt(1 + a[i, i] - a[j, j] - a[l, l]) * 2
            q[k, i] = s / 4
            q[k, j] = (a[j, i] + a[i, j]) / s
            q[k, l] = (a[l, i] + a[i, l]) / s
            q[k, 3] = (a[l, j] - a[j, l]) / s
    q /= np.linalg.norm(q, axis=1, keepdims=True)
    q[q[:, 3] < 0] *= -1
    return q.reshape(*sh, 4)
