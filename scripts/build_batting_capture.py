"""Export the nine tracked actions from the Phase 1 study for live IK."""
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.ndimage import gaussian_filter1d

from phase1_extract import DATA, CLIPS, crops
from benchmark_pose import predict, session


def guard_track(raw):
    # Hand lift relative to the pelvis during the 600 ms preceding the
    # previous crop. Detrend so both ends meet the retargeted grip exactly.
    hands=raw[:,15:17]
    weights=np.maximum(.01,hands[:,:,3])
    height=raw[:,23:25,1].mean(1)-np.average(hands[:,:,1],axis=1,weights=weights)
    scale=np.median(raw[:,27:29,1].mean(1)-raw[:,7:9,1].mean(1))/1.48
    height=gaussian_filter1d(height/scale,1.5)
    return np.clip(height-np.linspace(height[0],height[-1],len(height)),-.045,.045).round(5).tolist()


def earlier_guard(key, runtime):
    """Track the 600 ms preceding the existing crop in the same take."""
    name, event, x, y, h, _ = CLIPS[key]
    fps = 30 if key == 'hook' else 25
    end = event - round(.76*fps)
    count = round(.6*fps)
    stream = cv.VideoCapture(str(DATA/(name+'.webm')))
    frames = []
    scale = 480/h
    crop = np.float32([[scale,0,520-x*scale],[0,scale,430-y*scale]])
    try:
        for i in range(end):
            if not stream.grab():
                raise ValueError((name, i))
            if i >= end-count:
                frames.append(cv.warpAffine(stream.retrieve()[1],crop,(720,680)))
    finally:
        stream.release()
    raw = predict('rtmw',frames,runtime=runtime,single=True)
    if raw.shape != (count,33,4) or not np.isfinite(raw).all():
        raise ValueError(key)
    return guard_track(raw)


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'scripts/phase1_motion.json'
# Start and end of the usable backlift in each 32-frame crop. At address
# the blade can be fully behind a pad. Never fit to the glove in its place.
VISIBLE = {'cover': (10, 15), 'glance': (11, 16), 'fwdDef': (0, 13),
           'straight': (0, 15), 'square': (5, 15), 'cut': (2, 13),
           'hook': (7, 20), 'pull': (4, 15), 'leave': (4, 18)}


def pickup(key, frames, points):
    """Fit projected rigid shafts to the two edges and centre of visible wood."""
    first, last = VISIBLE[key]
    # Spherical grid, pointing back and out towards slips, rather than any
    # ray on the image (which includes a line straight up the forearm).
    elevation, lateral = np.radians(np.mgrid[-15:76:3, 12:61:4].reshape(2, -1))
    axes = np.stack([-np.cos(elevation)*np.cos(lateral), np.sin(elevation),
                     np.cos(elevation)*np.sin(lateral)], axis=1)
    theta = np.radians(CLIPS[key][-1])
    screen = np.stack([np.cos(theta)*axes[:, 0]-np.sin(theta)*axes[:, 2], -axes[:, 1]], axis=1)
    length = np.linalg.norm(screen, axis=1, keepdims=True)
    normal = screen[:, ::-1]*[-1, 1]/np.maximum(length, .01)
    ppm = 1.5*np.median(points[:6, 27:29, 1].mean(1)-points[:6, 7:9, 1].mean(1))/1.48
    cost = 4*(1-axes@axes.T)
    scores = []
    for i in range(first, last+1):
        hsv = cv.cvtColor(frames[i], cv.COLOR_BGR2HSV)
        mask = cv.inRange(hsv, (9, 36, 105), (32, 245, 255))
        if key in ('cut','square'):
            mask |= cv.inRange(hsv, (0, 115, 80), (8, 255, 255))
        wood = cv.GaussianBlur(mask, (5, 5), 1.3)/255
        grip = points[i, 15:17, :2].mean(0)*1.5+[240, 210]
        rays = grip+screen[:, None]*np.linspace(.28, .78, 20)[None, :, None]*ppm

        def evidence(offset):
            x, y = np.rint(rays+normal[:, None]*ppm*offset).astype(int).transpose(2, 0, 1)
            return wood[y.clip(0, 679), x.clip(0, 719)]

        core = evidence(0)
        support = np.minimum(core-evidence(-.097), core-evidence(.097))
        # Gloves and skin are poor evidence unless the far half agrees.
        score = (.45*core+.55*support)[:, 6:].mean(1)
        scores.append(score*np.minimum(1, length[:, 0]/.55))
    best = scores[0]
    links = []
    for score in scores[1:]:
        options = best[:, None]-cost
        links.append(options.argmax(0))
        best = score+options.max(0)
    path = [best.argmax()]
    for link in reversed(links):
        path.append(link[path[-1]])
    path.reverse()
    good = np.array(scores)[np.arange(len(scores)), path] > .14
    if good.sum() < 2:
        raise ValueError(f'Check {key} crop, insufficient blade support')
    # Interpolate rejected hypotheses and the hidden pickup. Zero is the
    # low ready position, not a claim that we observed the toe through a pad.
    ix = np.arange(first, last+1)[good]
    knots = np.r_[-1, ix]
    samples = np.vstack(([-.32, -.91, .25], axes[np.array(path)[good]]))
    if first > 2:
        knots = np.insert(knots, 1, 2)
        samples = np.insert(samples, 1, samples[0], axis=0)
    result = np.stack([np.interp(np.arange(last+1), knots, col) for col in samples.T], axis=1)
    print(key, 'supported frames', ix.tolist(), 'elevation', np.rint(np.degrees(elevation[path])).astype(int))
    return result


def export():
    raw = json.loads(SOURCE.read_text())
    data = {}
    runtime = session('rtmw')
    for key in VISIBLE:
        r = np.array(raw[key]['frames'])
        hit = int(np.argmin(abs(r[:, 0])))
        bat = pickup(key, list(crops(key)), np.load(DATA/f'p1-{key}.npy'))
        axis = r[:, 14:17].copy()
        axis[:len(bat)] = bat
        # Fill the unseen part of the downswing from the last tracked shaft
        # to the measured strike. Stop the camera-depth sign flipping here.
        end = len(bat)-1
        if key == 'leave':
            # Maintain the last visible raised shaft when the bowler crosses.
            axis[end:] = bat[-1]
        elif key in ('pull','hook','cut'):
            # A cross-bat action rotates outwards from a lateral backlift,
            # not down the vertical plane used by a drive.
            for j in range(end+1, hit+1):
                u = (j-end)/(hit-end)
                axis[j] = (1-u)*bat[-1]+u*np.array([.28, 0, .94])
            if key == 'cut':
                axis[hit+1:, 2] = np.maximum(.42, axis[hit+1:, 2])
        else:
            for j in range(end+1, hit):
                u = (j-end)/(hit-end)
                theta = np.arcsin(bat[-1, 1])*(1-u)-np.pi/2*u
                axis[j] = [-np.cos(theta), np.sin(theta), .32*(1-u)]
            axis[hit] = [0, -1, 0]
            if key in ('straight','square'):
                # Recover the forward component when the blade crosses the
                # line of sight. Use the observed rise to bound inclination.
                follow = axis[hit+1:]
                follow[:, 0] = abs(follow[:, 0])
                follow[:, 2] = np.maximum(.26, abs(follow[:, 2]))
                follow[:, 1] = np.minimum(follow[:, 1], np.clip(
                    1.5*(r[hit+1:,12]-r[hit,12])-.46, -.7, .75))
        axis = gaussian_filter1d(axis, .76, axis=0, mode='nearest')
        axis /= np.linalg.norm(axis, axis=1, keepdims=True)
        # Root-relative grip and elbow offsets in metres. Store joint travel,
        # not a baked world position tied to one delivery or hand.
        grip = r[:, 1:4]+r[:, 11:14]
        frame = np.column_stack([grip, axis, r[:, 4:6], r[:, 17:23]])
        if frame.shape != (len(r), 14) or not np.isfinite(frame).all():
            raise ValueError(key)
        data[key] = dict(source=raw[key]['source'], fps=raw[key]['fps'], event=hit,
                         frames=frame.round(5).tolist())
        if key != 'leave':
            data[key] = dict(guard=earlier_guard(key, runtime), **data[key])
    header = """// Generated by scripts/build_batting_capture.py. Acabashi, CC BY-SA 4.0.
// Cropped, tracked with RTMW3D-X, filtered and retargeted. Sources below.
// https://creativecommons.org/licenses/by-sa/4.0/
// fps and event are per clip. Grip xyz, blade xyz, pelvis and chest yaw, elbows xyz.
const B3CAPTURE = """
    body = json.dumps(data, indent=1).replace(',\n    ', ', ')
    for clip in data.values():
        if 'guard' in clip:
            values = clip['guard']
            body = body.replace(json.dumps(values, indent=1).replace('\n', '\n  '), json.dumps(values))
    (ROOT/'webui/b3capture.js').write_text(header+body+';\n')


if __name__ == '__main__':
    export()
