// One-shot IK precomputation. Only local, target-independent poses belong here.
importScripts('b3body.js');
import('./vendor/three/three.core.js').then(T => {
  B3BODY.init(T);
  const poses = B3BODY.fieldPoses();
  postMessage(poses, poses.map(a => a.buffer));
  close();
});
