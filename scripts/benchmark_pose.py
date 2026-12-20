"""Compare the original cover-drive take, without using hybrid shot templates."""
import argparse
import ast
import hashlib
import json
import time
from pathlib import Path

import cv2 as cv
import numpy as np

from track_cover import DATA, FRAMES, extract, images, infer

HERE = Path(__file__).parent
DIGEST = {
    'rtmw': '4a289c0e99d47eb595e99679d9d4a2d1def1b4241f9adcbafba44b9ff585ebcd',
    'vit': '47af35f9acd4f6b36323c145c55e0618a5460a242eb28105ac30d34ddb1d584f',
}
# COCO body to MediaPipe indices. No predicted finger points in ViTPose.
BODY = [0,2,5,7,8,11,12,13,14,15,16,23,24,25,26,27,28]


def heatmaps(heat):
    """Subpixel fit around the ViTPose heatmap peak."""
    points = []
    for plane in heat:
        y,x = np.unravel_index(plane.argmax(),plane.shape)
        dx = dy = 0
        if 0 < x < plane.shape[1]-1 and 0 < y < plane.shape[0]-1:
            dx = .25*np.sign(plane[y,x+1]-plane[y,x-1])
            dy = .25*np.sign(plane[y+1,x]-plane[y-1,x])
        points.append([(x+dx)/(plane.shape[1]-1),(y+dy)/(plane.shape[0]-1),0,plane[y,x]])
    return np.array(points)


def session(model):
    import onnxruntime as ort
    path = DATA / (model+'.onnx')
    if hashlib.sha256(path.read_bytes()).hexdigest()!=DIGEST[model]:
        raise ValueError(f'Unexpected model weights for {model}')
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    sess = ort.InferenceSession(str(path), opts, providers=['CPUExecutionProvider'])
    inputs = sess.get_inputs()
    print(model,[(i.name,i.shape,i.type) for i in inputs],[(i.name,i.shape) for i in sess.get_outputs()],flush=True)
    return sess


def predict(model, frames, ref=None, *, runtime=None, single=False):
    sess = runtime or session(model)
    inputs = sess.get_inputs()
    width,height = (288,384) if model=='rtmw' else (192,256)
    results = []
    for index,frame in enumerate(frames):
        tries = []
        # Optional second pass recentres the crop on this model's own shoulders.
        center = 520 if ref is None else round(240+1.5*ref[index,11:13,0].mean())
        views = [(center,False)] if single else [(center-15,False),(center+15,False),(center-15,True),(center+15,True)]
        for cx,flip in views:
            # Cover the same subject as the MP crops, maintaining the model aspect ratio.
            left,top = cx-180,190
            crop = frame[top:top+480,left:left+360]
            if flip:
                crop = cv.flip(crop,1)
            rgb = cv.resize(crop,(width,height))[:,:,::-1]
            tensor = ((rgb/255.-[.485,.456,.406])/[.229,.224,.225]).astype(np.float32)
            feed = {inputs[0].name:tensor.transpose(2,0,1)[None]}
            for inp in inputs[1:]:
                if inp.name != 'dataset_index':
                    raise ValueError(inp.name)
                feed[inp.name] = np.zeros(1,dtype=np.int64)
            pred = sess.run(None, feed)
            if model=='rtmw':
                x,y,z = [plane[0] for plane in pred]
                raw = np.column_stack([x.argmax(1)/(2*width),y.argmax(1)/(2*height),
                                       (z.argmax(1)/height-1)*2.1744869,
                                       np.minimum(x.max(1),y.max(1))])
            else:
                raw = heatmaps(pred[0][0])
            raw[:,0] = (left+360*((1-raw[:,0]) if flip else raw[:,0])-240)/1.5
            raw[:,1] = (top+480*raw[:,1]-210)/1.5
            points = np.zeros((33,4))
            points[BODY] = raw[:17]
            points[19:21] = raw[[99,120]] if model=='rtmw' else raw[9:11]
            if flip:
                for j in (7,11,13,15,19,23,25,27):
                    points[[j,j+1]] = points[[j+1,j]]
            points[:,3] = np.clip(points[:,3],0,1)
            tries.append(points)
        results.append(np.median(tries,axis=0))
    return np.array(results)


def compare(points, motion, common=None):
    # Old hand trace used solely for evaluation, never fed to the estimator.
    src = (HERE/'cover_demo.js').read_text(encoding='utf8')
    trace = np.array(ast.literal_eval(src.split('const track=')[1].split(';')[0]))
    ids = trace[:,0].astype(int)-FRAMES[0]
    p = points[ids]
    ok = np.isfinite(p[:,0,0])
    if common is not None:
        ok &= common[ids]
    trace,p,ids = trace[ok],p[ok],ids[ok]
    err = {
        'hip':np.linalg.norm(p[:,23:25,:2].mean(1)-trace[:,2:4],axis=1),
        'head':np.linalg.norm(p[:,7:9,:2].mean(1)-trace[:,4:6],axis=1),
        'wrists':np.linalg.norm(p[:,15:17,:2].mean(1)-trace[:,10:12],axis=1),
        'grip':np.linalg.norm(np.array(motion)[ids,10:12]-trace[:,10:12],axis=1),
        'ankle_x':abs(p[:,27,0]-trace[:,6])
    }
    return dict(frames=len(p), **{k:[round(float(x),2) for x in (np.median(v),np.max(v))] for k,v in err.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cached',action='store_true')
    parser.add_argument('--recenter',action='store_true')
    parser.add_argument('--only',choices=['mp','rtmw','vit'])
    args = parser.parse_args()
    frames = list(images())
    tracks = {}
    common = None
    for model in ([args.only] if args.only else ['mp','rtmw','vit']):
        initial = DATA/(model+'-benchmark.npy')
        cache = DATA/(model+'-center.npy') if args.recenter and model!='mp' else initial
        if not args.cached and not (model=='mp' and args.recenter):
            start = time.perf_counter()
            ref = np.load(initial) if cache!=initial else None
            pts = infer(frames) if model=='mp' else predict(model,frames,ref)
            print('Wall seconds',round(time.perf_counter()-start,2),flush=True)
            np.save(cache,pts)
        pts = np.load(cache)
        if pts.shape != (32,33,4):
            raise ValueError(pts.shape)
        if model=='mp':
            common=np.isfinite(pts[:,0,0])
        if model=='rtmw':
            # Match MP hip-relative depth, independent of the model's bin origin.
            pts[:,:,2] -= pts[:,23:25,2].mean(axis=1,keepdims=True)
        track = extract(frames,pts)
        print(model,compare(pts,track,common),flush=True)
        tracks[model] = track
    if args.recenter and not args.only:
        (HERE/'pose_tracks.json').write_text(json.dumps(tracks)+'\n')


if __name__=='__main__':
    main()
