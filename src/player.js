// 自己走：键盘、摇杆、触屏按钮 → 速度和位置 → 第一人称或第三人称镜头。
import * as THREE from 'three';
import { clampHallCamera, hallGround, isHallBlocked, RIM, slideAroundPool, SPAWN } from './hall.js';
import { GAIT_SPEED } from './locomotion.js';

const EYE = 1.56;
const ACCEL = 24; // 米每二次方秒，从站着到跑满大约 0.17 秒
const DECEL = 30;
const BRAKE_DECEL = 20; // 冲刺急停滑得久一点，大约一米
// 跳：离地到落地约 0.56 秒，升高约 0.84 米。locomotion.js 里几个跳的时间是照这个配的，改了要一起改
const GRAVITY = 21.5;
const JUMP = 6;
const WADE = { walk: 0.8, run: 0.55, sprint: 0.55 }; // 在水里走得慢，乘上平时的速度
const JOY_MAX = 34; // 摇杆能推多远，像素
const { clamp } = THREE.MathUtils;

const MOVE_KEYS = {
  KeyW: [1, 0], ArrowUp: [1, 0], KeyS: [-1, 0], ArrowDown: [-1, 0],
  KeyA: [0, -1], ArrowLeft: [0, -1], KeyD: [0, 1], ArrowRight: [0, 1],
};

export function createPlayer({ camera, canvas }) {
  const pos = SPAWN.clone();
  const dir = { x: 0, z: -1 };
  const joy = { x: 0, y: 0 };
  const keys = new Set();
  let velY = 0;
  let airborne = false;
  let ground = 0; // 脚下的地有多高，站在池沿上是 0.48
  const hop = { on: false, push: 0, x: 0, z: 0, speed: 0 }; // 跨池沿：push 是顶着池沿多久了
  let facing = 0; // 人朝哪边
  let yaw = 0; // 镜头朝哪边
  let pitch = 0;
  let distance = 3.2; // 第三人称时镜头离人多远
  let speed = 0;
  let gait = 'run'; // 松开按键后减速的那一小会儿还保持原来的步子
  let walkToggle = false; // 按 C 切换。不用 Ctrl，因为 Ctrl+W 会关掉网页

  // ---------------------------------------------------------------- 输入
  function press(code, repeat) {
    if (code === 'Space') jump();
    else if (code === 'KeyC') {
      if (!repeat) walkToggle = !walkToggle;
    } else if (code in MOVE_KEYS || code.startsWith('Shift')) keys.add(code);
    else return false;
    return true;
  }
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  function jump() {
    if (Math.abs(pos.y - ground) < 0.12 && velY <= 0) velY = JUMP;
  }

  const stick = document.getElementById('walk-joystick');
  const knob = document.getElementById('walk-joystick-knob');
  let stickPointer = null;
  function moveStick(e) {
    const rect = stick.getBoundingClientRect();
    const dx = e.clientX - rect.left - rect.width / 2;
    const dy = e.clientY - rect.top - rect.height / 2;
    const k = 1 / Math.max(JOY_MAX, Math.hypot(dx, dy));
    joy.x = dx * k;
    joy.y = dy * k;
    knob.style.transform = `translate(${joy.x * JOY_MAX}px, ${joy.y * JOY_MAX}px)`;
  }
  stick.addEventListener('pointerdown', (e) => {
    stickPointer = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    moveStick(e);
  });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickPointer) moveStick(e); });
  for (const type of ['pointerup', 'pointercancel']) {
    stick.addEventListener(type, (e) => {
      if (e.pointerId !== stickPointer) return;
      stickPointer = null;
      joy.x = joy.y = 0;
      knob.style.transform = '';
    });
  }

  // 触屏上的冲刺：点一下打开，跑起来以后停下就自动关，这样右手还能去按跳
  const sprintBtn = document.getElementById('btn-sprint');
  const sprint = { on: false, moved: false, idle: 0 };
  function setSprint(on) {
    Object.assign(sprint, { on, moved: false, idle: 0 });
    sprintBtn.classList.toggle('active', on);
    sprintBtn.setAttribute('aria-pressed', String(on));
  }
  sprintBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    setSprint(!sprint.on);
  });
  // 手指一按下就跳，不等抬起来；左手推着摇杆也能按
  document.getElementById('btn-jump').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    jump();
  });

  canvas.addEventListener('wheel', (e) => { distance = clamp(distance + e.deltaY * 0.0022, 1.5, 6.8); }, { passive: true });
  function look(dx, dy) {
    yaw -= dx * 0.0045;
    pitch = clamp(pitch - dy * 0.004, -1, 0.85);
  }

  // ---------------------------------------------------------------- 每帧
  // 冲刺时松手要急停，先松冲刺键再松方向键也算。松手太短的不算：换方向时按键之间、摇杆经过正中间都会空一下。
  // 算不算在松手那一帧就定下来，画面卡一下也不会漏掉
  const stop = { sinceSprint: 1, idle: -1, armed: false, sliding: false };
  function brakesNow(delta, wants) {
    stop.sinceSprint = wants && gait === 'sprint' && speed > 4.5 ? 0 : stop.sinceSprint + delta;
    if (wants) {
      Object.assign(stop, { idle: -1, armed: false, sliding: false });
      return false;
    }
    if (stop.idle < 0) {
      stop.idle = 0;
      stop.armed = stop.sliding = stop.sinceSprint < 0.15;
    } else stop.idle += delta;
    if (!stop.armed || stop.idle < (stickPointer === null ? 0.045 : 0.12)) return false; // 手指还按着摇杆就多等一会儿
    stop.armed = false;
    if (airborne) stop.sliding = false;
    return !airborne;
  }

  // 正对着池沿走就跨过去，进出都一样；斜着碰到还是顺着池边走。跨的时候方向和速度定住，不会落在池沿上
  const wading = () => pos.y < 0.3 && Math.hypot(pos.x, pos.z) < RIM.from;
  function tryHop(delta, wants) {
    const r = Math.hypot(pos.x, pos.z);
    const out = (dir.x * pos.x + dir.z * pos.z) / Math.max(r, 0.01); // 1 是朝外，-1 是朝池心
    const facesRim = r > 3.2 ? r < RIM.outer + 0.1 && out < -0.72 : r > RIM.inner - 0.1 && out > 0.6;
    if (!wants || !facesRim || pos.y > 0.1 || velY > 0) {
      hop.push = 0;
      return;
    }
    hop.push += delta;
    if (hop.push < 0.1) return;
    jump();
    Object.assign(hop, { on: true, push: 0, x: dir.x, z: dir.z, speed: clamp(speed, 2.9, 3.5) });
  }
  function blocked(x, z) {
    const r = Math.hypot(x, z);
    if (hop.on && r < RIM.outer + 0.1) return r < 1.24;
    return isHallBlocked(x, z, pos.y);
  }

  function move(delta) {
    let forward = -joy.y;
    let strafe = joy.x;
    for (const code of keys) {
      forward += MOVE_KEYS[code]?.[0] ?? 0;
      strafe += MOVE_KEYS[code]?.[1] ?? 0;
    }
    const push = Math.hypot(forward, strafe);
    const wants = push > 0.05;
    if (sprint.on) {
      if (wants) Object.assign(sprint, { moved: true, idle: 0 });
      else if (sprint.moved && (sprint.idle += delta) > 0.3) setSprint(false); // 摇杆换方向会经过正中间，那一下不算停
    }
    const fast = sprint.on || keys.has('ShiftLeft') || keys.has('ShiftRight');
    if (wants) {
      gait = fast ? 'sprint' : walkToggle || push < 0.6 ? 'walk' : 'run';
      dir.x = (-Math.sin(yaw) * forward + Math.cos(yaw) * strafe) / push;
      dir.z = (-Math.cos(yaw) * forward - Math.sin(yaw) * strafe) / push;
    }
    const braked = brakesNow(delta, wants); // 只在开始急停的那一帧是真
    const goal = hop.on ? hop.speed : wants ? GAIT_SPEED[gait] * (wading() ? WADE[gait] : 1) : 0;
    speed += clamp(goal - speed, -(stop.sliding ? BRAKE_DECEL : DECEL) * delta, ACCEL * delta);

    if (hop.on) Object.assign(dir, { x: hop.x, z: hop.z });
    else tryHop(delta, wants);

    if (speed > 0.01) {
      const step = speed * delta;
      const from = { x: pos.x, z: pos.z };
      // 两个方向分开试，贴着墙时还能沿墙走
      if (!blocked(pos.x + dir.x * step, pos.z)) pos.x += dir.x * step;
      if (!blocked(pos.x, pos.z + dir.z * step)) pos.z += dir.z * step;
      if (Math.hypot(pos.x - from.x, pos.z - from.z) < step * 0.4) slideAroundPool(pos, dir.x, dir.z, step * 0.8);
      const turn = Math.atan2(-dir.x, -dir.z) - facing;
      facing += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, delta * 12);
    }

    const r = Math.hypot(pos.x, pos.z);
    ground = pos.y > RIM.y - 0.06 ? hallGround(pos.x, pos.z) : 0;
    if (!hop.on && pos.y < RIM.y - 0.06 && r > RIM.inner && r < RIM.outer) { // 跳起来又落在池沿侧面：慢慢推到旁边，不卡在石头里
      const to = r < 3.2 ? RIM.inner : RIM.outer;
      const k = (r + clamp(to - r, -delta * 2.5, delta * 2.5)) / r;
      pos.x *= k;
      pos.z *= k;
    }

    if (velY > 0 || pos.y > ground + 0.02) {
      velY -= GRAVITY * delta;
      pos.y = Math.max(ground, pos.y + velY * delta);
      if (pos.y === ground) {
        velY = 0;
        hop.on = false;
      }
    } else {
      pos.y += (ground - pos.y) * Math.min(1, delta * 18); // 走上、走下池沿时脚下慢慢变高变低
      velY = 0;
      hop.on = false; // 落地那一帧离地不到两厘米时走这里，也要算跨完
    }
    const wasAirborne = airborne;
    airborne = velY > 0.25 || pos.y > ground + 0.14;
    if (wasAirborne && !airborne && !wants) stop.armed = stop.sliding = false; // 落地会蹲一下接住，不再来一次急停
    return { pos, facing, velY, gait, speed, pushing: wants, braked, moving: wants || speed > 1.5, airborne };
  }

  const target = new THREE.Vector3();
  const wanted = new THREE.Vector3();
  function firstPerson(elapsed, moving) {
    camera.position.set(pos.x, pos.y + EYE + (moving ? Math.sin(elapsed * 9.5) * 0.018 : 0), pos.z);
    target.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).add(camera.position);
    camera.lookAt(target);
  }
  // snap：刚切过来时镜头直接到位，平时慢慢跟上
  function thirdPerson(snap = false) {
    const p = clamp(pitch, -0.58, 0.45);
    target.set(pos.x, pos.y + 1.28, pos.z);
    wanted.set(Math.sin(yaw) * Math.cos(p), 0, Math.cos(yaw) * Math.cos(p)).multiplyScalar(distance).add(target);
    wanted.y += 0.36 - Math.sin(p) * distance;
    clampHallCamera(wanted);
    if (snap) camera.position.copy(wanted);
    else camera.position.lerp(wanted, 0.22);
    camera.lookAt(target);
  }

  function reset() {
    pos.copy(SPAWN);
    velY = speed = facing = yaw = ground = 0;
    Object.assign(hop, { on: false, push: 0 });
    Object.assign(stop, { sinceSprint: 1, armed: false });
  }

  return {
    pos, press, look, move, firstPerson, thirdPerson, reset, setSprint,
    get facing() { return facing; },
    aim(value) { pitch = value; },
  };
}
