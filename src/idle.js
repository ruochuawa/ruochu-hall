// 站着时的动作：身体随呼吸轻轻起伏，头慢慢转一点，4.8 秒循环一次。
import * as THREE from 'three';

const DURATION = 4.8;
const STEPS = 16;
const { sin, cos } = Math;

// 骨头 → 某一时刻的转角（弧度，p 从 0 到 2π）
const POSE = {
  hips: (p) => [0, -0.05 + sin(p) * 0.012, 0.02 + sin(p) * 0.005],
  spine: (p) => [-0.02 + sin(p * 2) * 0.008, 0.03, -0.015 - sin(p) * 0.004],
  chest: (p) => [-0.015 + sin(p * 2) * 0.01, 0.02, -0.005],
  upperChest: (p) => [sin(p * 2) * 0.006, 0, 0],
  neck: (p) => [0.01 + sin(p * 2) * 0.005, sin(p) * 0.02, 0.005],
  head: (p) => [0.025 + sin(p * 2 - 0.5) * 0.008, sin(p) * 0.03, -0.02 + cos(p) * 0.008],

  leftShoulder: (p) => [0, 0, 0.04 - sin(p * 2) * 0.008],
  rightShoulder: (p) => [0, 0, -0.04 + sin(p * 2) * 0.008],
  leftUpperArm: (p) => [0.02, -0.04, 1.18 - sin(p * 2) * 0.015],
  rightUpperArm: (p) => [0.02, 0.04, -1.16 + sin(p * 2) * 0.015],
  leftLowerArm: (p) => [0.02, -0.06 - sin(p * 2) * 0.01, 0.04],
  rightLowerArm: (p) => [0.02, 0.06 + sin(p * 2) * 0.01, -0.04],
  leftHand: (p) => [-0.04, -0.08, -0.1 + sin(p * 2) * 0.015],
  rightHand: (p) => [-0.04, 0.08, 0.1 - sin(p * 2) * 0.015],

  // 两脚自然分开，重心略偏
  leftUpperLeg: () => [0.03, 0.1, -0.055],
  rightUpperLeg: () => [-0.045, -0.09, 0.05],
  leftLowerLeg: () => [-0.03, 0, 0],
  rightLowerLeg: () => [-0.075, 0, 0],
  leftFoot: () => [0.015, 0.05, 0.035],
  rightFoot: () => [0.06, -0.05, -0.03],
};
// 手指微微弯着
const CURL = { IndexProximal: 0.24, MiddleProximal: 0.32, RingProximal: 0.4, LittleProximal: 0.48, IndexIntermediate: 0.22, MiddleIntermediate: 0.3, RingIntermediate: 0.36, LittleIntermediate: 0.42, ThumbProximal: 0.18 };
for (const [finger, curl] of Object.entries(CURL)) {
  POSE[`left${finger}`] = () => [0, 0, curl];
  POSE[`right${finger}`] = () => [0, 0, -curl];
}

export function createIdleClip(vrm) {
  const s = vrm.meta?.metaVersion === '1' ? -1 : 1; // 新旧两版格式的正面朝向相反
  const times = Array.from({ length: STEPS + 1 }, (_, i) => (i / STEPS) * DURATION);
  const tracks = Object.entries(POSE).flatMap(([bone, poseAt]) => {
    const node = vrm.humanoid.getNormalizedBoneNode(bone);
    if (!node) return [];
    const values = times.flatMap((_, i) => {
      const [x, y, z] = poseAt((i / STEPS) * Math.PI * 2);
      return new THREE.Quaternion().setFromEuler(new THREE.Euler(x * s, y, z * s)).toArray();
    });
    return new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, values);
  });
  return new THREE.AnimationClip('idle', DURATION, tracks);
}
