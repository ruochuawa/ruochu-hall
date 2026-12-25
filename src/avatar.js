// 第三人称里的角色：先用几个方块搭的小人顶着，模型下好再换上；动作、风、裙子、眨眼都在这里每帧更新。
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { CHARACTER } from './character.js';
import { downloadModel, localUrl } from './hall-files.js';
import { createIdleClip } from './idle.js';
import { brakeFor, createLocomotionActions, GAIT_SPEED, leapFor } from './locomotion.js';
import { createSkirtLegs } from './skirt-legs.js';
import { applyToon } from './toon.js';
import { createWind } from './wind.js';

const SETTLE_STEPS = 45;
const HIP_SHARE = 0.8; // 跳起和落地时，弹簧的参照点跟着胯走多少（见 createSpringFrames）

// 腿推开水要用的骨头：两条腿，各从胯到脚尖
const LEG_BONES = ['left', 'right'].map((side) => ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'].map((part) => side + part));

// prepare：模型下好后、换上之前，还有别的地方要改它的材质时用
export function createAvatar({ scene, camera, warmUp, prepare, onChange }) {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);
  root.add(createFootShadow());
  const standIn = createStandIn();
  root.add(standIn.group);

  let body = null; // 换上的模型和它的一整套更新函数
  let status = { state: 'none' }; // none 没下过 | loading | ready | failed
  const setStatus = (next) => {
    status = next;
    onChange();
  };

  // 模型比较大，第一次进第三人称才下
  async function load() {
    if (status.state === 'loading' || status.state === 'ready') return;
    setStatus({ state: 'loading', percent: 0 });
    try {
      await downloadModel(CHARACTER.url, (got, total) => setStatus({ state: 'loading', percent: Math.min(99, Math.floor((got / total) * 100)) }));
      const loader = new GLTFLoader();
      loader.register((parser) => new VRMLoaderPlugin(parser));
      const gltf = await loader.loadAsync(localUrl(CHARACTER.url));
      const { vrm } = gltf.userData;
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.removeUnnecessaryJoints(gltf.scene);
      VRMUtils.rotateVRM0(vrm);
      const updateEyes = applyToon(vrm, CHARACTER.look);
      vrm.scene.traverse((o) => { o.frustumCulled = false; });
      prepare?.(vrm);
      await warmUp(vrm.scene).catch((err) => console.warn('角色没能提前备好，换上时可能会顿一下', err));
      body = dress(vrm, updateEyes);
      standIn.group.visible = false;
      setStatus({ state: 'ready' });
    } catch (err) {
      console.error('角色没有换上：', err);
      setStatus({ state: 'failed', reason: err?.name === 'DownloadError' ? err.message : '模型文件打不开。' });
    }
  }

  function dress(vrm, updateEyes) {
    // 裙子要在模型还是初始姿势时量腿的粗细
    const skirt = createSkirtLegs(vrm, CHARACTER.skirt, { back: true });
    const wind = createWind(vrm, CHARACTER.wind);
    const moveSprings = createSpringFrames(vrm);
    const model = vrm.scene;
    const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    model.scale.setScalar(CHARACTER.height / size.y);
    const box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    model.position.x -= center.x;
    model.position.z -= center.z;
    model.position.y -= box.min.y; // 脚踩在地面上
    const turned = new THREE.Group();
    turned.rotation.y = CHARACTER.facing;
    turned.add(model);
    const group = new THREE.Group(); // 转弯时往里倾斜，转的是这一层
    group.add(turned);
    root.add(group);

    const mixer = new THREE.AnimationMixer(model);
    const idle = mixer.clipAction(createIdleClip(vrm));
    const actions = { idle, ...createLocomotionActions(mixer, vrm) };
    let current = null;
    function play(name, fade) {
      if (current === name) return;
      const next = actions[name];
      const prev = actions[current];
      next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(fade).play();
      // 走、跑、冲刺互相切换时接着原来那一步，不会突然换脚
      if (GAIT_SPEED[name] && GAIT_SPEED[current]) next.time = (prev.time / prev.getClip().duration) * next.getClip().duration;
      prev?.fadeOut(fade);
      current = name;
    }
    play('idle', 0.01);
    // 这一步走到哪了，0 到 1；没在走就是 null
    const phase = () => (GAIT_SPEED[current] ? actions[current].time / actions[current].getClip().duration : null);
    return { vrm, group, mixer, actions, play, phase, skirt, wind, moveSprings, updateEyes };
  }

  // 弹簧骨记着自己上一帧在哪。角色刚换上、瞬间挪了位置或转了身时，那是老地方，头发和裙子会整个被拽翻：
  // 按现在的姿势复位，再先飘一会儿，有几缕头发复位后会弹一下，等稳了再画出来
  const lastAt = new THREE.Vector3(Infinity, 0, 0);
  const resetSprings = () => { lastAt.x = Infinity; };
  function settle({ vrm, moveSprings }) {
    vrm.humanoid.update();
    root.updateMatrixWorld(true);
    moveSprings(0);
    vrm.springBoneManager.reset();
    for (let i = 0; i < SETTLE_STEPS; i++) vrm.springBoneManager.update(1 / 30);
  }

  let jumpName = 'jump'; // 这一跳用哪个动作，离地时定
  let landedAt = -1;
  let landUntil = 0;
  const brake = { name: '', until: 0 }; // 急停放到什么时候
  let wasAirborne = false;
  let lean = 0;
  let lastFacing = 0;
  let fresh = true; // 刚换上模型的第一帧

  // 站着、走着是双腿跳；跑起来是跨步跳，蹬地的那条腿在后，另一条在前
  function pickJump(elapsed, speed) {
    if (speed < 2.5) return 'jump';
    if (elapsed - landedAt < 0.15 && jumpName !== 'jump') return jumpName === 'leapLeft' ? 'leapRight' : 'leapLeft'; // 刚落地又跳：用落地那只脚蹬
    const phase = body.phase();
    return phase === null ? 'leapLeft' : leapFor(phase);
  }

  function update(delta, elapsed, { pos, facing, velY, gait, speed, pushing, braked, moving, airborne }) {
    root.position.copy(pos);
    root.rotation.y = facing;
    if (!body) return standIn.update(elapsed, moving);
    if (fresh) resetSprings();
    fresh = false;
    const { vrm, group, mixer, actions, play } = body;
    const jumped = lastAt.distanceToSquared(pos) > 0.6 * 0.6; // 冲刺一帧最多走三四十厘米
    lastAt.copy(pos);

    const landed = wasAirborne && !airborne;
    if (landed) {
      landedAt = elapsed;
      if (!pushing) landUntil = elapsed + 0.4; // 最后一点跟站立叠着换
    } else if (airborne && !wasAirborne) jumpName = pickJump(elapsed, speed);
    if (pushing || airborne) landUntil = 0;
    wasAirborne = airborne;
    if (pushing || airborne) brake.until = 0;
    else if (braked) {
      brake.name = brakeFor(actions[gait].time / actions[gait].getClip().duration); // 哪条腿在前就用哪条腿撑住
      brake.until = elapsed + Math.max(0, actions[brake.name].getClip().duration - 0.12); // 动作末尾已经站稳了，提前接站立
    }
    if (airborne) play(jumpName, 0.09);
    else if (elapsed < landUntil) play('land', 0.06);
    else if (elapsed < brake.until) play(brake.name, 0.1);
    else if (moving) {
      play(gait, landed ? 0.1 : 0.16);
      if (landed && jumpName === 'leapRight') actions[gait].time = actions[gait].getClip().duration / 2; // 右脚先落地，步子从右脚接
      actions[gait].timeScale = THREE.MathUtils.clamp(speed / GAIT_SPEED[gait], 0.55, 1.35); // 按真实速度放动作，脚才不打滑
    } else play('idle', 0.25);

    const turned = Math.atan2(Math.sin(facing - lastFacing), Math.cos(facing - lastFacing));
    lastFacing = facing;
    const target = airborne ? 0 : (turned / Math.max(0.004, delta)) * 0.03 * (speed / GAIT_SPEED.sprint);
    lean += (THREE.MathUtils.clamp(target, -0.2, 0.2) - lean) * Math.min(1, delta * 9);
    group.rotation.z = lean;

    mixer.update(delta);
    const blink = (elapsed % 4.2) - 3.95;
    vrm.expressionManager?.setValue('blink', blink > 0 && blink < 0.18 ? Math.sin((blink / 0.18) * Math.PI) : 0);
    // 弹簧每帧都重量骨头长度，量的是“这一帧的根”到“上一帧的末端”。胯动得快（落地下蹲）时会量短，头发和裙片下一帧就翻过去。
    // 先把这一帧的姿势摆到骨头上，两头就都是新的
    vrm.humanoid.update();
    root.updateMatrixWorld(true);
    if (jumped) settle(body);
    body.wind(delta, elapsed, moving ? { walk: 0.32, run: 0.72, sprint: 1 }[gait] : 0, facing, velY);
    body.moveSprings(airborne || elapsed - landedAt < 0.55 ? HIP_SHARE : 0);
    body.updateEyes(facing, pos, camera.position);
    vrm.update(delta);
    body.skirt.update(delta); // 弹簧算完以后再把裙子搭到腿上
  }

  // 两条腿现在在哪（胯、膝盖、脚踝、脚尖的位置），水要按这个推开。还是方块小人时没有
  const legSpots = LEG_BONES.map((names) => names.map(() => new THREE.Vector3()));
  function legs() {
    if (!body) return null;
    const { vrm } = body;
    return LEG_BONES.map((names, i) => {
      const bones = names.map((name) => vrm.humanoid.getRawBoneNode(name));
      if (!bones[2]) return null;
      bones.forEach((bone, k) => {
        if (bone) legSpots[i][k].setFromMatrixPosition(bone.matrixWorld);
        else legSpots[i][k].copy(legSpots[i][2]); // 有的模型没有脚尖那根骨头
      });
      return legSpots[i];
    });
  }

  return { root, load, update, legs, resetSprings, get status() { return status; } };
}

// 弹簧的惯性是相对它的参照点（一般是模型的根）算的。落地猛地一蹲，胯往下走而根不动，头发和裙子就整个往上翻。
// 所以跳起和落地那一会儿，让参照点跟着胯一起上下走一部分；平时不跟，走路跑步的飘动不受影响。
// 返回的函数每帧调一次，share 是跟多少，0 是不跟
function createSpringFrames(vrm) {
  const frames = new Map();
  for (const joint of vrm.springBoneManager.joints) {
    if (!frames.has(joint.center)) frames.set(joint.center, new THREE.Object3D());
    joint.center = frames.get(joint.center);
  }
  const hips = vrm.humanoid.getNormalizedBoneNode('hips');
  const shift = new THREE.Matrix4();
  let lift = 0;
  let last = hips.position.y;
  function move(share) {
    lift += (hips.position.y - last) * share;
    last = hips.position.y;
    shift.makeTranslation(0, lift, 0);
    for (const [center, frame] of frames) {
      if (center) frame.matrixWorld.multiplyMatrices(center.matrixWorld, shift); // 先挪再转：身子歪的时候，攒下来的高度不会变成左右乱甩
      else frame.matrixWorld.copy(shift);
    }
  }
  move(0);
  return move;
}

// 脚下一小片柔和的影子，比实时阴影省得多
function createFootShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  g.addColorStop(0, 'rgba(12, 18, 42, 0.74)');
  g.addColorStop(0.5, 'rgba(18, 26, 56, 0.40)');
  g.addColorStop(1, 'rgba(18, 26, 56, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.18, 1.18).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })
  );
  mesh.position.y = 0.025;
  mesh.renderOrder = 2;
  return mesh;
}

// 模型没下好时顶着用的小人
function createStandIn() {
  const mat = (color, roughness) => new THREE.MeshStandardMaterial({ color, roughness });
  const [skin, hair, hoodie, accent, pants, shoe] = [mat(0xf4cfb4, 0.65), mat(0x1e2433, 0.7), mat(0x252e42, 0.78), mat(0xf59e0b, 0.45), mat(0x161b26, 0.85), mat(0xe2e8f0, 0.5)];
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const add = (parent, geo, material, x, y, z) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  add(body, box(0.36, 0.5, 0.22), hoodie, 0, 1, 0);
  add(body, box(0.14, 0.05, 0.02), accent, 0, 1.08, -0.115);
  add(body, box(0.28, 0.12, 0.16), hoodie, 0, 1.24, 0.08);
  add(body, new THREE.SphereGeometry(0.165, 20, 20), skin, 0, 1.42, 0);
  add(body, new THREE.SphereGeometry(0.174, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.62), hair, 0, 1.44, 0.01).rotation.x = 0.18;
  add(body, new THREE.TorusGeometry(0.18, 0.016, 8, 20, Math.PI), accent, 0, 1.43, 0); // 耳机
  for (const x of [-0.175, 0.175]) add(body, new THREE.CylinderGeometry(0.055, 0.055, 0.036, 14), accent, x, 1.42, 0).rotation.z = Math.PI / 2;

  // 手臂和腿都从根部转
  const limb = (x, y, parts) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    for (const part of parts) add(pivot, ...part);
    body.add(pivot);
    return pivot;
  };
  const arm = (x) => limb(x, 1.2, [[box(0.1, 0.44, 0.11), hoodie, 0, -0.2, 0], [new THREE.SphereGeometry(0.05, 10, 10), skin, 0, -0.44, 0]]);
  const leg = (x) => limb(x, 0.74, [[box(0.13, 0.64, 0.14), pants, 0, -0.32, 0], [box(0.14, 0.1, 0.22), shoe, 0, -0.69, -0.03]]);
  const limbs = [[leg(-0.1), 1], [leg(0.1), -1], [arm(-0.24), -0.75], [arm(0.24), 0.75]];

  function update(elapsed, moving) {
    const swing = Math.sin(elapsed * 9.5) * 0.55;
    for (const [pivot, k] of limbs) pivot.rotation.x = moving ? swing * k : pivot.rotation.x * 0.82;
    body.position.y = moving ? Math.abs(Math.cos(elapsed * 9.5)) * 0.03 : Math.sin(elapsed * 2.2) * 0.01;
  }
  return { group, update };
}
