"""Shot-specific calibrated crops. See docs/batting_capture_research.md for source credits."""
import argparse
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.ndimage import gaussian_filter1d

from track_cover import DATA, infer, blade

# File, impact, initial pelvis x, ground y, image pixels per nominal 320 px batter.
CLIPS = {
    'drive2': ('drive', 453, 380, 480, 300),
    'pull1': ('pull1', 106, 942, 883, 287),
    'pull2': ('pull2', 294, 620, 756, 401)
}


def crop(key):
    name, hit, x, y, size = CLIPS[key]
    video = cv.VideoCapture(str(DATA / (name+'.webm')))
    if abs(video.get(cv.CAP_PROP_FPS)-25) > .01:
        raise ValueError(name)
    video.set(cv.CAP_PROP_POS_FRAMES, hit-19)
    scale = 320/size
    transform = np.array([[scale,0,443-scale*x],[0,scale,615-scale*y]])
    frames = []
    for i in range(32):
        ok, frame = video.read()
        if not ok:
            raise ValueError(f'Missing frame {hit-19+i}')
        frames.append(cv.warpAffine(frame,transform,(820,710)))
    video.release()
    return frames


def extract(key, frames, points):
    from scipy.ndimage import median_filter
    pull = key.startswith('pull')
    # Stop before the keeper dominates the crop. Never use his pose as the
    # batter's recovery. Retain the last accepted pose for the transition.
    end = {'drive2': 32, 'pull1': 22, 'pull2': 21}[key]
    p = points[:end].copy()
    valid = np.isfinite(p).all(axis=(1,2))
    if valid.sum() < end-3 or not valid[19]:
        raise ValueError(f'{key} needs review')
    for col in p.reshape(end,-1).T:
        col[~valid] = np.interp(np.flatnonzero(~valid), np.flatnonzero(valid), col[valid])

    def smooth(x, sigma=1.15):
        return gaussian_filter1d(x,sigma,axis=0,mode='nearest')

    hips = p[:,23:25,:2].mean(1)
    head = p[:,7:9,:2].mean(1)
    boots = p[:,27:29,:2]
    # Remove vertical camera motion using the lower ankle. Use the visible
    # hand preferentially. A low confidence pair will yield to the shot rig.
    floor = smooth(boots[:,:,1].max(1))
    vis = p[:,15:17,3]
    w = (.03+vis**2)[:,:,None]
    gloves = (p[:,19:21,:2]*w).sum(1)/w.sum(1)
    elbows = p[:,13:15,:2]
    span = np.abs(p[:,11,0]-p[:,12,0])
    # Both pulls are viewed from behind, with the bat on screen left.
    angles, support = np.array([blade(im, g, i+48, rear=pull)
                                for i,(im,g) in enumerate(zip(frames,gloves))]).T
    t = np.deg2rad(angles)
    xy = np.column_stack((-np.sin(t),-np.cos(t)))
    bat = smooth(xy*np.clip(support[:,None]*2,0,1),.75)
    flags = smooth(vis.mean(1))
    data = np.column_stack((hips[:,0]-hips[:4,0].mean(),floor-hips[:,1],
                            head-hips,gloves-hips,span,boots[:,0,0]-boots[:,1,0],
                            boots[:,0,1]-boots[:,1,1],elbows[:,0,1]-elbows[:,1,1]))
    data = smooth(median_filter(data,size=(3,1),mode='nearest'))
    values = np.column_stack((data,flags,bat))
    if not np.isfinite(values).all():
        raise ValueError('Invalid track')
    print(key,'usable',end,'weak wrists',int((flags<.25).sum()),'blade support',int((support>.2).sum()))
    return dict(impact=CLIPS[key][1],fps=25,hand='left' if pull else 'right',
                stroke='pull' if pull else 'cover',frames=values.round(5).tolist())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cached',action='store_true')
    args = parser.parse_args()
    tracks = {}
    for key, (_, hit, *_) in CLIPS.items():
        frames = crop(key)
        cache = DATA / (key+'-landmarks.npy')
        if not args.cached:
            np.save(cache, infer(frames, hit-19))
        points = np.load(cache)
        print(key, np.isfinite(points[:,0,0]).sum(), flush=True)
        tracks[key] = extract(key, frames, points)
    Path(__file__).with_name('hybrid_motion.json').write_text(json.dumps(tracks)+'\n')


if __name__ == '__main__':
    main()
