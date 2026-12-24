// 全景：站在馆里环顾，点展品时镜头移过去。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { exhibitView } from './hall.js';

const HOME = { pos: new THREE.Vector3(0, 3.9, 11.3), target: new THREE.Vector3(0, 3, 0) };
const MOVE_MS = 1000;
const { lerp, euclideanModulo } = THREE.MathUtils;
const turn = (a, b, t) => a + (euclideanModulo(b - a + Math.PI, Math.PI * 2) - Math.PI) * t; // 走近的那一边

// 窄屏时视角放大一些，左右两边的展台才不会被切掉
function homeFov(aspect) {
  if (aspect >= 1.3) return 56;
  return Math.min(78, THREE.MathUtils.radToDeg(2 * Math.atan(0.69 / aspect)));
}

export function createOverview({ camera, canvas }) {
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  camera.fov = homeFov(camera.aspect);
  camera.updateProjectionMatrix();
  camera.position.copy(HOME.pos);
  controls.target.copy(HOME.target);

  let focused = null; // 镜头正停在哪个展品前；null 是全景
  let moving = null;

  // 镜头移动到位以后再设限制，否则控制器会把正在移动的镜头推走
  function limit() {
    if (focused) {
      const { azimuth } = exhibitView(focused, camera.fov, camera.aspect);
      Object.assign(controls, {
        minDistance: 1.2, maxDistance: Math.max(6, controls.getDistance()),
        minPolarAngle: 1.2, maxPolarAngle: 1.75,
        minAzimuthAngle: azimuth - 0.5, maxAzimuthAngle: azimuth + 0.5,
        rotateSpeed: 0.5,
      });
    } else {
      // 站在馆里看对面的墙，转速取负数，画面才会跟着手走
      Object.assign(controls, { minDistance: 5, maxDistance: 11.6, minPolarAngle: 1.05, maxPolarAngle: 1.72, minAzimuthAngle: -Infinity, maxAzimuthAngle: Infinity, rotateSpeed: -0.35 });
    }
  }
  function release() {
    Object.assign(controls, { enabled: false, minDistance: 0.1, maxDistance: 60, minPolarAngle: 0.1, maxPolarAngle: Math.PI / 2 + 0.6, minAzimuthAngle: -Infinity, maxAzimuthAngle: Infinity });
  }
  limit();
  controls.update();

  function flyTo({ pos, target }) {
    release();
    moving = { start: performance.now(), pos0: camera.position.clone(), target0: controls.target.clone(), pos1: pos.clone(), target1: target.clone() };
  }

  // 镜头绕着馆中心走，朝向单独转。直着插值的话，去身后的展板会穿过水池，画面还会猛地翻过来
  const look0 = new THREE.Vector3();
  const look1 = new THREE.Vector3();
  function fly() {
    const { start, pos0, target0, pos1, target1 } = moving;
    const t = Math.min(1, (performance.now() - start) / MOVE_MS);
    const k = 1 - (1 - t) ** 3;
    const angle = turn(Math.atan2(pos0.x, pos0.z), Math.atan2(pos1.x, pos1.z), k);
    const radius = lerp(Math.hypot(pos0.x, pos0.z), Math.hypot(pos1.x, pos1.z), k);
    camera.position.set(radius * Math.sin(angle), lerp(pos0.y, pos1.y, k), radius * Math.cos(angle));
    look0.subVectors(target0, pos0);
    look1.subVectors(target1, pos1);
    const yaw = turn(Math.atan2(look0.x, look0.z), Math.atan2(look1.x, look1.z), k);
    const flat = lerp(Math.hypot(look0.x, look0.z), Math.hypot(look1.x, look1.z), k);
    controls.target.set(flat * Math.sin(yaw), lerp(look0.y, look1.y, k), flat * Math.cos(yaw)).add(camera.position);
    if (t < 1) return;
    moving = null;
    controls.enabled = true;
    limit();
  }

  return {
    get focused() { return focused; },
    onDrag(fn) { controls.addEventListener('start', fn); },
    // key 是展品名，null 回到全景
    show(key) {
      focused = key;
      camera.fov = homeFov(camera.aspect);
      camera.updateProjectionMatrix();
      // 手机横着拿时说明卡片占着右边三分之一，展品再往左让一点
      flyTo(key ? exhibitView(key, camera.fov, camera.aspect, window.innerHeight <= 500 ? 0.6 : 0) : HOME);
    },
    leave() {
      moving = null;
      controls.enabled = false;
    },
    update() {
      if (moving) fly();
      controls.update();
    },
  };
}
