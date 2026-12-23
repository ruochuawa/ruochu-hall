// 头发和裙子怎么飘。模型自带弹簧骨，这里每帧改它们受的“重力”：站着有微风，跑起来往后飘，转身时往外甩，落下时往上扬。
import * as THREE from 'three';

// 微风、向后、抖动 [站着, 随速度增加]、上扬、转身外甩
const KINDS = {
  hair: { breeze: 0.15, back: 0.95, flutter: [0.12, 0.36], lift: 0.12, turn: 0.28 },
  skirt: { breeze: 0.08, back: 0.52, flutter: [0.06, 0.22], lift: 0.1, turn: 0.18 },
};

// 一根骨头属于哪一串、是第几节：按骨骼的上下级关系算，不看名字
function chainFinder(joints) {
  const bones = new Set(joints.map((j) => j.bone));
  const roots = new Map();
  return (bone) => {
    let root = bone;
    let depth = 0;
    while (bones.has(root.parent)) {
      root = root.parent;
      depth += 1;
    }
    if (!roots.has(root)) roots.set(root, roots.size);
    return { depth, strand: roots.get(root) };
  };
}

export function createWind(vrm, windOf) {
  const joints = [...(vrm.springBoneManager?.joints ?? [])];
  const chainOf = chainFinder(joints);
  const items = joints.flatMap((joint) => {
    const wind = windOf(joint.bone.name);
    if (!wind) return [];
    const { depth, strand } = chainOf(joint.bone);
    return {
      joint,
      ...KINDS[wind.kind],
      gain: wind.gain,
      depth,
      // 同一块布相邻的几串要差不多同时动，不然布面会起波浪
      phase: strand * (wind.kind === 'skirt' ? 0.28 : 0.87) + (depth === 0 ? 0 : 0.12),
      gravity: joint.settings.gravityPower || 1,
    };
  });
  let speed = 0; // 0 站着，1 冲刺
  let lastFacing = 0;

  return function update(delta, elapsed, targetSpeed, facing, velY) {
    speed += (targetSpeed - speed) * Math.min(1, delta * 6.5);
    const turned = Math.atan2(Math.sin(facing - lastFacing), Math.cos(facing - lastFacing));
    lastFacing = facing;
    const spin = THREE.MathUtils.clamp(turned / Math.max(0.008, delta), -6, 6);
    const [sin, cos] = [Math.sin(facing), Math.cos(facing)]; // 身后是 (sin, cos)，右边是 (cos, -sin)
    const gust = 0.58 + 0.42 * Math.sin(elapsed * 0.72) * Math.cos(elapsed * 0.31);
    const freq = 2.5 + speed * 7.8;
    const fall = THREE.MathUtils.clamp(-velY * 0.16, -0.35, 1.6);

    for (const { joint, breeze, back, flutter, lift, turn, gain, depth, phase, gravity } of items) {
      // 波从根部往梢上走，越靠梢越明显
      const wave1 = Math.sin(elapsed * freq - depth * 0.48 + phase);
      const wave2 = Math.sin(elapsed * freq * 1.67 - depth * 0.82 + phase * 1.6);
      const shake = (flutter[0] + flutter[1] * speed) * (0.48 + 0.52 * Math.min(1, depth / 7)) * gain;
      const air = breeze * gust * (0.75 + 0.25 * wave1) * gain;
      const behind = (0.85 + 0.15 * wave2) * back * speed * gain;
      const side = (wave1 * 0.68 + wave2 * 0.32) * shake - spin * turn * gain;
      const x = 0.74 * air + sin * behind + cos * side;
      const z = 0.67 * air + cos * behind - sin * side;
      const y = -gravity + (lift * speed + fall * 0.35) * gain + wave1 * shake * 0.32;
      const size = Math.hypot(x, y, z);
      if (size < 0.001) continue;
      joint.settings.gravityDir.set(x / size, y / size, z / size);
      joint.settings.gravityPower = size;
    }
  };
}
