"""RTMW3D-X, 25 Hz. Crop calibration uses original pixel coordinates."""
import sys
import cv2 as cv
import numpy as np
from benchmark_pose import predict, session, DATA

# file, nearest event frame, center, height, camera azimuth (degrees)
CLIPS = {
    'straight': ('straight',58,770,604,1040,180),
    'fwdDef': ('defence',62,1060,504,1030,180),
    'glance': ('glance',280,730,580,574,155),
    'cover': ('drive',67,505,461,440,-55),
    'cut': ('cut',40,1210,554,1010,0),
    'square': ('square',590,960,600,667,-70),
    'leave': ('leave',113,540,388,508,65),
    'pull': ('pull',99,557,397,505,65),
    'hook': ('hook',89,522,436,785,65),
}

def crops(key):
    name,event,x,y,h,_ = CLIPS[key]
    video=cv.VideoCapture(str(DATA/(name+'.webm')))
    fps=30 if key=='hook' else 25
    if video.get(5)!=fps or video.get(3)!=1920:
        raise ValueError(name)
    try:
        for i in range(event+round(.48*fps)+1):
            if not video.grab():
                raise ValueError((name,i))
            if i < event-round(.76*fps):
                continue
            frame=video.retrieve()[1]
            scale=480/h
            yield cv.warpAffine(frame,np.float32([[scale,0,520-x*scale],[0,scale,430-y*scale]]),(720,680))
    finally:
        video.release()

if __name__=='__main__':
    runtime=session('rtmw')
    for key in sys.argv[1:] or CLIPS:
        points=predict('rtmw',crops(key),runtime=runtime,single=True)
        assert points.shape==((38 if key=='hook' else 32),33,4) and np.isfinite(points).all()
        np.save(DATA/('p1-'+key+'.npy'),points)
        print(key,points[:,11:17,3].mean(),flush=True)
