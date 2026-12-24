// 走动：不穿墙、不进水池、每个展品前都走得到、镜头留在馆里。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

// 在命令行里没有网页，补上程序一载入就要用到的几样东西
globalThis.screen = { width: 1920, height: 1080 };
globalThis.__HALL_FILES__ = {};
globalThis.window = { addEventListener() {} };
const fakeElement = () => ({ addEventListener() {}, setAttribute() {}, classList: { toggle() {} }, style: {} });
globalThis.document = { getElementById: fakeElement };

const { clampHallCamera, exhibitView, isHallBlocked, SPAWN } = await import('../src/hall.js');
const { createPlayer } = await import('../src/player.js');
const { EXHIBITS } = await import('../src/content.js');

const FRAME = 1 / 60;
const BAY = Math.PI / 5; // 馆分十格，正前方是第 0 格，展龛在左右第 1、2 格
const inNiche = (x, z) => [1, 2].some((k) => Math.abs(Math.abs(Math.atan2(x, -z)) - k * BAY) < 0.2);
const newPlayer = () => createPlayer({ camera: new THREE.PerspectiveCamera(), canvas: fakeElement() });
const turnTo = (player, now, yaw) => player.look(-(yaw - now) / 0.0045, 0); // look 收的是鼠标拖了多少像素

test('开始的位置站得住', () => {
  assert.equal(isHallBlocked(SPAWN.x, SPAWN.z), false);
});

test('朝四面八方冲刺加跳，都出不了馆，也进不了水池', () => {
  for (let deg = 0; deg < 360; deg += 5) {
    const player = newPlayer();
    turnTo(player, 0, (deg * Math.PI) / 180);
    player.press('KeyW');
    player.press('ShiftLeft');
    for (let i = 0; i < 60 * 6; i++) {
      if (i % 50 === 0) player.press('Space');
      player.move(i % 90 === 0 ? 0.05 : FRAME); // 偶尔卡一下，那一步会迈得很大
      const r = Math.hypot(player.pos.x, player.pos.z);
      assert.ok(!isHallBlocked(player.pos.x, player.pos.z), `朝 ${deg} 度走进了不该进的地方`);
      assert.ok(r > 3.45 && r < (inNiche(player.pos.x, player.pos.z) ? 13.6 : 12.4), `朝 ${deg} 度走到了离中心 ${r.toFixed(2)} 米`);
    }
  }
});

test('正对水池一直往前走，能绕到对面', () => {
  const player = newPlayer();
  player.press('KeyW');
  for (let i = 0; i < 60 * 8 && player.pos.z > -5; i++) player.move(FRAME);
  assert.ok(player.pos.z <= -5, `停在了 z = ${player.pos.z.toFixed(2)}`);
});

// 把地面分成 0.2 米的格子，从开始的位置往外铺，看哪些格子到得了
function reachable() {
  const STEP = 0.2;
  const key = (i, j) => `${i},${j}`;
  const start = [Math.round(SPAWN.x / STEP), Math.round(SPAWN.z / STEP)];
  const seen = new Set([key(...start)]);
  const queue = [start];
  while (queue.length) {
    const [i, j] = queue.pop();
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
      if (seen.has(key(a, b)) || isHallBlocked(a * STEP, b * STEP)) continue;
      seen.add(key(a, b));
      queue.push([a, b]);
    }
  }
  return [...seen].map((k) => k.split(',').map((n) => n * STEP));
}

test('每个展品跟前都走得到', () => {
  const spots = reachable();
  for (const name of Object.keys(EXHIBITS)) {
    const { target } = exhibitView(name, 50, 16 / 9);
    const nearest = Math.min(...spots.map(([x, z]) => Math.hypot(x - target.x, z - target.z)));
    assert.ok(nearest < 3.2, `${name} 最近只能走到 ${nearest.toFixed(2)} 米`);
  }
});

test('手机横着拿时，镜头往右让，展品就靠左', () => {
  for (const name of Object.keys(EXHIBITS)) {
    const plain = exhibitView(name, 56, 2.1);
    const { pos, target, azimuth } = exhibitView(name, 56, 2.1, 0.6);
    for (const [moved, from] of [[pos, plain.pos], [target, plain.target]]) {
      const right = (moved.x - from.x) * Math.cos(azimuth) - (moved.z - from.z) * Math.sin(azimuth);
      assert.ok(Math.abs(right - 0.6) < 1e-6, `${name} 往右让了 ${right.toFixed(2)} 米`);
    }
  }
});

test('四个展龛都走得进去', () => {
  const inside = reachable().filter(([x, z]) => Math.hypot(x, z) > 12.9);
  for (const k of [-2, -1, 1, 2]) assert.ok(inside.some(([x, z]) => Math.abs(Math.atan2(x, -z) - k * BAY) < 0.1), `第 ${k} 格的展龛进不去`);
});

test('跳一下大约八十厘米高、半秒多落地，在空中再按空格没有用', () => {
  const jump = (again) => {
    const player = newPlayer();
    player.press('Space');
    let top = 0;
    let frames = 0;
    do {
      top = Math.max(top, player.move(FRAME).pos.y);
      frames += 1;
      if (again && (frames < 5 || player.pos.y > 0.2)) player.press('Space');
    } while (player.pos.y > 0 && frames < 200);
    return { top, seconds: frames * FRAME };
  };
  const { top, seconds } = jump(false);
  assert.ok(top > 0.7 && top < 0.9, `跳了 ${top.toFixed(2)} 米`);
  assert.ok(seconds > 0.5 && seconds < 0.6, `在空中 ${seconds.toFixed(2)} 秒`); // 跳的动作是照 0.56 秒配的
  assert.deepEqual(jump(true), { top, seconds });
});

test('按 C 从跑变成走，按住 Shift 是冲刺', () => {
  const player = newPlayer();
  const settle = () => { let state; for (let i = 0; i < 60; i++) state = player.move(FRAME); return state; };
  player.press('KeyA');
  const run = settle();
  player.press('KeyC');
  const walk = settle();
  player.press('ShiftLeft');
  const sprint = settle();
  assert.deepEqual([walk.gait, run.gait, sprint.gait], ['walk', 'run', 'sprint']);
  assert.ok(walk.speed < run.speed && run.speed < sprint.speed);
});

// 按一串键，每步写明按下或松开哪些、过多久；返回急停了几次。hitch：每隔几帧卡一下
function countBrakes(steps, hitch = 0) {
  const listeners = {};
  globalThis.window.addEventListener = (type, fn) => { listeners[type] = fn; };
  const player = newPlayer();
  globalThis.window.addEventListener = () => {};
  let brakes = 0;
  let frame = 0;
  for (const [down, up, seconds] of steps) {
    down.forEach((code) => player.press(code));
    up.forEach((code) => listeners.keyup({ code }));
    for (let t = 0; t < seconds - 1e-9;) {
      const delta = hitch && frame++ % hitch === 0 ? 0.05 : FRAME;
      if (player.move(delta).braked) brakes += 1;
      t += delta;
    }
  }
  return brakes;
}

test('冲刺时松手急停一次，别的松手不急停', () => {
  const go = [['KeyA', 'ShiftLeft'], [], 0.6];
  for (const hitch of [0, 2, 3, 5]) { // 画面卡不卡都要对
    assert.equal(countBrakes([go, [[], ['KeyA', 'ShiftLeft'], 1]], hitch), 1, '一起松开');
    assert.equal(countBrakes([go, [[], ['ShiftLeft'], 0.04], [[], ['KeyA'], 1]], hitch), 1, '先松冲刺键');
    assert.equal(countBrakes([go, [[], ['ShiftLeft'], 0.4], [[], ['KeyA'], 1]], hitch), 0, '松了冲刺键又跑了一会儿');
    assert.equal(countBrakes([[['KeyA'], [], 0.6], [[], ['KeyA'], 1]], hitch), 0, '跑步松手');
  }
  assert.equal(countBrakes([go, [[], ['KeyA'], 0.03], [['KeyD'], [], 0.5]]), 0, '换方向时空了一下');
  assert.equal(countBrakes([go, [['Space'], [], 0.1], [[], ['KeyA', 'ShiftLeft'], 1]]), 0, '在空中松手');
  for (const seconds of [0.46, 0.48, 0.5]) assert.equal(countBrakes([go, [['Space'], [], seconds], [[], ['KeyA', 'ShiftLeft'], 1]]), 0, `快落地时松手（${seconds} 秒）`);
  assert.equal(countBrakes([go, [['Space'], [], 0.7], [[], ['KeyA', 'ShiftLeft'], 1]]), 1, '落地以后又跑起来再松手');
});

test('重置会回到开始的位置', () => {
  const player = newPlayer();
  player.press('KeyD');
  for (let i = 0; i < 60; i++) player.move(FRAME);
  assert.ok(player.pos.distanceTo(SPAWN) > 1);
  player.reset();
  assert.ok(player.pos.distanceTo(SPAWN) < 1e-9);
});

test('跟随镜头被墙挡住时留在馆里', () => {
  for (let deg = 0; deg < 360; deg += 3) {
    const a = (deg * Math.PI) / 180;
    for (const [r, y] of [[13, -2], [16, 1.5], [20, 12]]) {
      const p = new THREE.Vector3(r * Math.sin(a), y, r * Math.cos(a));
      clampHallCamera(p);
      assert.ok(Math.hypot(p.x, p.z) <= 12.21, `${deg} 度时镜头离中心 ${Math.hypot(p.x, p.z).toFixed(2)} 米`);
      assert.ok(p.y >= 0.34 && p.y <= 7.21, `${deg} 度时镜头高 ${p.y.toFixed(2)} 米`);
    }
  }
});
