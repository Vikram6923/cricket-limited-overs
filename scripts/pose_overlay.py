"""Diagnostic frame sequence for the three models on Acabashi's CC BY-SA 4.0 footage.
See docs/pose_benchmark.md for attribution. No gap filling or rig data in this view.
"""
import cv2 as cv
import numpy as np
from track_cover import DATA, FRAMES, images

links = [(11,12),(11,13),(13,15),(12,14),(14,16),(11,23),(12,24),
         (23,24),(23,25),(24,26),(25,27),(26,28),(7,8)]
models = [('mp','MediaPipe Heavy'),('rtmw','RTMW3D-X'),('vit','ViTPose Base')]
tracks = [np.load(DATA/(name+('-benchmark.npy' if name=='mp' else '-center.npy'))) for name,_ in models]
for n,frame in enumerate(images()):
    out = np.full((580,1440,3), (37,24,11), np.uint8)
    for col,((key,name),track) in enumerate(zip(models,tracks)):
        x = col*480
        cv.putText(out,name,(x+20,38),0,.83,(238,240,230),2,cv.LINE_AA)
        canvas = frame[200:670,270:746].copy()
        coords = track[n]
        if not np.isfinite(coords[0,0]):
            cv.putText(canvas,'NO DETECTION',(103,240),0,.9,(0,0,0),5,cv.LINE_AA)
            cv.putText(canvas,'NO DETECTION',(103,240),0,.9,(50,185,255),2,cv.LINE_AA)
        else:
            xy = (coords[:,:2]*1.5+[-30,10]).round().astype(int)
            for a,b in links:
                cv.line(canvas,xy[a],xy[b],(50,28,8),5,cv.LINE_AA)
                cv.line(canvas,xy[a],xy[b],(235,210,5),2,cv.LINE_AA)
            for a in set(sum(links,())):
                cv.circle(canvas,xy[a],6,(37,24,11),-1,cv.LINE_AA)
                cv.circle(canvas,xy[a],4,(0,125,255) if a in (15,16) else (95,250,255),-1,cv.LINE_AA)
        out[55:525,x+2:x+478] = canvas
    label = f'Frame {FRAMES[n]}   /   {(n-19)*40:+d} ms      Orange = wrists       Acabashi   /   CC BY-SA 4.0   /   Cropped and annotated'
    cv.putText(out,label,(20,561),0,.68,(227,209,177),1,cv.LINE_AA)
    if not cv.imwrite(str(DATA/f'pose-{n:02}.png'),out):
        raise OSError('Cannot write overlay')

