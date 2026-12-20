"""Offline markerless extraction from the first Aythorpe Roding cover drive.
Source and derived track licence in docs/batting_capture_research.md.
"""
from pathlib import Path
import json

import cv2 as cv
import numpy as np
from scipy.ndimage import gaussian_filter1d

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data/raw/mocap/batting_study'
FRAMES = np.arange(48, 80)


def images():
    video = cv.VideoCapture(str(DATA / 'drive.webm'))
    if abs(video.get(cv.CAP_PROP_FPS) - 25) > .01:
        raise ValueError('Expected the 25 Hz original')
    try:
        for i in range(80):
            if not video.grab():
                raise ValueError(f'Cannot decode frame {i}')
            if i >= 48:
                yield video.retrieve()[1]
    finally:
        video.release()


def infer(frames, start=48):
    import mediapipe as mp
    vision = mp.tasks.vision
    opts = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(DATA / 'heavy.task')),
        min_pose_detection_confidence=.25, min_pose_presence_confidence=.3)
    results = []
    with vision.PoseLandmarker.create_from_options(opts) as model:
        for frame in frames:
            attempts = []
            # Isolate the striker. Different margins and a reflected view
            # reduce wrist and ankle identity errors during self-occlusion.
            for x, flip in [(305, False), (335, False), (305, True), (335, True),
                            (290, False), (320, True), (350, False), (280, True)]:
                if len(attempts) >= 4:
                    break
                crop = frame[200:660, x:x+400]
                rgb = cv.cvtColor(cv.flip(crop, 1) if flip else crop, cv.COLOR_BGR2RGB)
                result = model.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
                if not result.pose_landmarks:
                    continue
                points = np.array([[(x+p.x*400-240)/1.5, (200+p.y*460-210)/1.5,
                                    w.z, p.visibility] for p, w in zip(
                                        result.pose_landmarks[0], result.pose_world_landmarks[0])])
                if flip:
                    points[:, 0] = (2*x+400-480)/1.5 - points[:, 0]
                    points[11:] = points[11:].reshape(11, 2, 4)[:, ::-1].reshape(-1, 4)
                if 70 < points[23:25, 0].mean() < 215:
                    attempts.append(points)
            results.append(np.median(attempts, axis=0) if attempts else np.full((33, 4), np.nan))
            if not attempts:
                print('Missing frame', start+len(results)-1)
    return np.array(results)


def blade(frame, grip, n, rear=False):
    """Score slender wood-coloured segments extending from the predicted grip."""
    hsv = cv.cvtColor(frame[120:690, 180:800], cv.COLOR_BGR2HSV)
    mask = cv.inRange(hsv, (12, 42, 88), (27, 255, 255))
    mask = cv.GaussianBlur(mask, (9, 9), 3) / 255.
    # Limit false matches on arms, pads and grass using a straight-drive prior.
    # Angle increases from vertical backlift through contact to high finish.
    a = np.arange(-40, 312, 2)
    r = np.arange(24, 92, 2)
    u = np.radians(a[:, None])
    x, y = grip*1.5 + [60, 90]
    def ray(offset):
        ix = x - 1.5*r*np.sin(u) + offset*np.cos(u)
        iy = y - 1.5*r*np.cos(u) - offset*np.sin(u)
        return mask[iy.round().astype(int), ix.round().astype(int)].mean(axis=1)
    scores = ray(0) - .32*(ray(-18)+ray(18))
    prior = np.interp(n-67, [-5, -3, -1, 0, 3], [0, 18, 132, 185, 270])
    if n < 54:
        prior = 170
    if rear:
        prior = np.interp(n-67, [-14, -7, -3, 0, 2], [65, 32, 68, 102, 180])
    i = np.argmax(scores - .00015*(a-prior)**2)
    return a[i], scores[i]


def extract(frames, pts):
    good = np.isfinite(pts[:, 0, 0])
    if good.sum() < 29 or not good[19]:
        raise ValueError('Insufficient pose detections, check framing')
    p = pts.copy()
    for col in p.reshape(len(p), -1).T:
        col[~good] = np.interp(FRAMES[~good], FRAMES[good], col[good])
    def smooth(a, sigma=1):
        return gaussian_filter1d(a, sigma, axis=0, mode='nearest')
    tips = p[:, 19:21, :2]
    wrists = p[:, 15:17, :2]
    weight = .2+p[:, 15:17, 3:4]
    grip = smooth(((.85*tips+.15*wrists)*weight).sum(1)/weight.sum(1), .82)
    angles, score = np.array([blade(im, g, n) for im, g, n in zip(frames, grip, FRAMES)]).T
    print('Blade angles and support', list(zip(angles.astype(int).tolist(), score.round(2).tolist())))
    # A blade pointing into the camera has negligible projected length.
    # Smooth projected vectors, not angles, across this sign change.
    radians = np.radians(angles)
    length = np.clip(32+score*120, 42, 84)
    projected = -np.column_stack((np.sin(radians), np.cos(radians)))*length[:, None]
    bat = smooth(projected, .65)
    bat[:10] = smooth(projected, 1.85)[:10]
    # Resolve unseen depth with a fixed length and a forward swing prior.
    # Near the finish the bat lies roughly in the image plane.
    bat_depth = np.sqrt(np.maximum(.01, .76**2-(np.linalg.norm(bat, axis=1)/114)**2))
    bat_depth *= np.clip((68-FRAMES)/2, 0, 1)
    hip = smooth(p[:, 23:25, :2].mean(1), 1.15)
    head = smooth(p[:, 7:9, :2].mean(1), 1.15)
    front, back = smooth(p[:, 27:29, :2], 1.05).transpose(1, 0, 2)
    # Floor follows the lower shoe, then the planted lead boot.
    floor = smooth(np.maximum(front[:, 1], back[:, 1]), 2)+16
    plant = np.median(front[17:26, 0])
    fx = np.clip((front[:, 0]-front[:5, 0].mean())/(plant-front[:5, 0].mean()), 0, 1)
    fx[16:] = 1
    lift = np.maximum(0, floor-front[:, 1]-18)*np.sin(np.pi*fx)
    heel = np.clip(floor-back[:, 1]-15, 0, 16)
    # Side-on shoulder separation increases as the torso opens. Use this
    # for turn rather than trusting the model's ambiguous front/back sign.
    span = smooth(abs(p[:, 12, 0]-p[:, 11, 0]), 1.35)
    turn = np.clip((span-span[:6].mean())/max(12, span[-6:].mean()), 0, 1)
    wrist_z = smooth(p[:, 15:17, 2].mean(1), 1.4)
    depth = .32+.12*fx+.25*wrist_z-.41*turn**2
    # Pose index fingertips often sit on the wrist side of the glove.
    grip[:, 1] += 5-11*turn
    data = np.column_stack((FRAMES, floor, hip, head, 126+50*fx, lift, back[:, 0],
                            heel, grip, bat, depth, bat_depth, turn))
    if not np.isfinite(data).all():
        raise ValueError('Invalid motion')
    return data.round(5).tolist()


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cached', action='store_true')
    frames = list(images())
    cache = DATA / 'poses.npy'
    pts = np.load(cache) if parser.parse_args().cached else infer(frames)
    np.save(cache, pts)
    print('Detected', np.isfinite(pts[:, 0, 0]).sum(), 'of', len(pts))
    result = extract(frames, pts)
    motion = dict(source='Acabashi, Aythorpe Roding CC v Terling CC video 2',
                  license='CC BY-SA 4.0', fps=25, impact=67,
                  interpolated=FRAMES[~np.isfinite(pts[:, 0, 0])].tolist(), frames=result)
    Path(__file__).with_name('cover_auto.json').write_text(json.dumps(motion)+'\n')
