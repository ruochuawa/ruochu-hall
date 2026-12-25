// 走动：不穿墙、水池跨得进也出得来、每个展品前都走得到、镜头留在馆里。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

// 在命令行里没有网页，补上程序一载入就要用到的几样东西
globalThis.screen = { width: 1920, height: 1080 };
globalThis.__HALL_FILES__ = {};
globalThis.window = { addEventListener() {} };
const fakeElement = () => ({ addEventListener() {}, setAttribute() {}, classList: { toggle() {} }, style: {} });
globalThis.document = { getElementById: fakeElement };

const { clampHallCamera, exhibitView, isHallBlocked, RIM, SPAWN } = await import('../src/hall.js');
const { createPlayer } = await import('../src/player.js');
const { EXHIBITS } = await import('../src/content.js');

const FRAME = 1 / 60;
const BAY = Math.PI / 5; // 馆分十格，正前方是第 0 格，展龛在左右第 1、2 格
const inNiche = (x, z) => [1, 2].some((k) => Math.abs(Math.abs(Math.atan2(x, -z)) - k * BAY) < 0.2);
const newPlayer = () => createPlayer({ camera: new THREE.PerspectiveCamera(), canvas: fakeElement() });
// 能松开按键的：松开按键是网页发来的，这里替它发
function newPlayerWithKeys() {
  const listeners = {};
  globalThis.window.addEventListener = (type, fn) => { listeners[type] = fn; };
  const player = newPlayer();
  globalThis.window.addEventListener = () => {};
  return { player, release: (code) => listeners.keyup({ code }) };
}
const turnTo = (player, now, yaw) => player.look(-(yaw - now) / 0.0045, 0); // look 收的是鼠标拖了多少像素

test('开始的位置站得住', () => {
  assert.equal(isHallBlocked(SPAWN.x, SPAWN.z), false);
});

const fromCenter = ({ pos }) => Math.hypot(pos.x, pos.z);
const inWater = (player) => player.pos.y < 0.1 && fromCenter(player) < RIM.inner + 0.01;

// 每一帧都不该出现的事：出馆、钻进水池正中间的金环、卡在池沿的石头里
function watch(player, note) {
  let stuck = 0;
  return (delta) => {
    const state = player.move(delta);
    const { pos } = player;
    const r = fromCenter(player);
    assert.ok(Number.isFinite(pos.x + pos.y + pos.z), `${note}：位置算坏了`);
    assert.ok(r >= 1.23, `${note}：钻进了金环，离中心 ${r.toFixed(2)} 米`);
    assert.ok(r < (inNiche(pos.x, pos.z) ? 13.6 : 12.4), `${note}：走到了离中心 ${r.toFixed(2)} 米`);
    const inStone = r > RIM.inner + 0.01 && r < RIM.outer - 0.01 && pos.y < RIM.y - 0.06;
    if (!inStone && r > RIM.outer) assert.ok(!isHallBlocked(pos.x, pos.z), `${note}：走进了不该进的地方`);
    stuck = inStone && !state.airborne ? stuck + delta : 0; // 碰到边上会被推开，要一点时间
    assert.ok(stuck < 0.4, `${note}：卡在池沿里了，离中心 ${r.toFixed(2)} 米`);
    return state;
  };
}

test('朝四面八方冲刺加跳，出不了馆，也不会卡在池沿里', () => {
  for (let deg = 0; deg < 360; deg += 5) {
    const player = newPlayer();
    const step = watch(player, `朝 ${deg} 度`);
    turnTo(player, 0, (deg * Math.PI) / 180);
    player.press('KeyW');
    player.press('ShiftLeft');
    for (let i = 0; i < 60 * 6; i++) {
      if (i % 50 === 0) player.press('Space');
      step(i % 90 === 0 ? 0.05 : FRAME); // 偶尔卡一下，那一步会迈得很大
    }
  }
});

test('正对水池一直往前走：跨进去、蹚水绕过中间、再跨出来', () => {
  for (const [name, keys] of [['走', ['KeyC']], ['跑', []], ['冲刺', ['ShiftLeft']]]) {
    for (const delta of [1 / 144, FRAME, 1 / 30, 0.05]) {
      const player = newPlayer();
      const step = watch(player, `${name}，每秒 ${Math.round(1 / delta)} 帧`);
      for (const key of ['KeyW', ...keys]) player.press(key);
      let wet = 0;
      for (let t = 0; t < 18 && player.pos.z > -5; t += delta) {
        step(delta);
        if (inWater(player)) wet += delta;
      }
      assert.ok(wet > 0.8, `${name}，每秒 ${Math.round(1 / delta)} 帧：在水里只待了 ${wet.toFixed(2)} 秒`);
      assert.ok(player.pos.z <= -5, `${name}，每秒 ${Math.round(1 / delta)} 帧：停在了 z = ${player.pos.z.toFixed(2)}`);
    }
  }
});

test('在水里走得比地上慢，上了岸又恢复', () => {
  const player = newPlayer();
  player.press('KeyW');
  const speeds = { land: 0, water: Infinity };
  for (let i = 0; i < 60 * 14 && player.pos.z > -7; i++) {
    const state = player.move(FRAME);
    if (inWater(player) && !state.airborne) speeds.water = Math.min(speeds.water, state.speed);
    if (player.pos.z < -5.5) speeds.land = Math.max(speeds.land, state.speed);
  }
  assert.ok(speeds.water < speeds.land * 0.6, `水里 ${speeds.water.toFixed(2)}，岸上 ${speeds.land.toFixed(2)}`);
});

test('顺着池边走不会掉进水里', () => {
  for (const side of [1, -1]) {
    const player = newPlayer();
    player.pos.set(0, 0, RIM.outer + 0.12);
    player.press('KeyW');
    let yaw = 0;
    for (let i = 0; i < 60 * 8; i++) {
      const around = Math.atan2(player.pos.x, player.pos.z);
      const next = around + side * (Math.PI / 2 - 0.35); // 沿着切线走，再往池子那边偏二十度
      turnTo(player, yaw, next);
      yaw = next;
      player.move(FRAME);
      assert.ok(fromCenter(player) > RIM.outer - 0.05 && player.pos.y < 0.01, `走到了离中心 ${fromCenter(player).toFixed(2)} 米`);
    }
  }
});

test('能跳上池沿站住，也能走下来', () => {
  const { player, release } = newPlayerWithKeys();
  const step = watch(player, '站池沿');
  const run = (seconds) => { for (let i = 0; i < seconds * 60; i++) step(FRAME); };
  player.pos.set(0, 0, 3.95);
  player.press('Space');
  while (player.pos.y < 0.55) step(FRAME);
  player.press('KeyW');
  while (player.pos.z > 3.4) step(FRAME);
  release('KeyW');
  run(1);
  assert.ok(Math.abs(player.pos.y - RIM.y) < 0.01, `脚下高 ${player.pos.y.toFixed(2)} 米`);
  player.press('KeyS');
  run(0.8);
  assert.ok(player.pos.y < 0.01 && fromCenter(player) > RIM.outer, `下来以后离中心 ${fromCenter(player).toFixed(2)} 米，高 ${player.pos.y.toFixed(2)} 米`);
});

test('在水池附近乱按也不会卡住，松手后总能站稳', () => {
  let seed = 7;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }; // 每次都一样的随机数，出了错能重来
  const codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'Space', 'KeyC'];
  for (let round = 0; round < 60; round++) {
    const { player, release } = newPlayerWithKeys();
    const step = watch(player, `第 ${round} 遍`);
    const a = random() * Math.PI * 2;
    player.pos.set(4 * Math.sin(a), 0, 4 * Math.cos(a));
    for (let i = 0; i < 60 * 15; i++) {
      if (random() < 0.12) player.press(codes[Math.floor(random() * codes.length)]);
      if (random() < 0.08) release(codes[Math.floor(random() * 5)]);
      if (random() < 0.05) player.look((random() - 0.5) * 500, 0);
      if (i % 200 === 0) player.look((a + Math.PI) / 0.0045, 0); // 时不时换个大方向，免得一直贴着外墙
      step(random() < 0.03 ? 0.05 : FRAME);
    }
    codes.forEach(release);
    let state;
    for (let i = 0; i < 90; i++) state = step(FRAME);
    assert.ok(state.speed < 0.01 && !state.airborne, `第 ${round} 遍：松手后没停下来`);
    const feet = player.pos.y;
    assert.ok(feet < 0.01 || Math.abs(feet - RIM.y) < 0.01, `第 ${round} 遍：停在半空 ${feet.toFixed(2)} 米`);
  }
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
  const { player, release } = newPlayerWithKeys();
  let brakes = 0;
  let frame = 0;
  for (const [down, up, seconds] of steps) {
    down.forEach((code) => player.press(code));
    up.forEach(release);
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

test('重置会回到开始的位置，哪怕正在跨池沿', () => {
  for (const until of [(p) => p.pos.distanceTo(SPAWN) > 1, (p) => p.pos.y > 0.4]) {
    const { player, release } = newPlayerWithKeys();
    player.press('KeyW');
    for (let i = 0; i < 600 && !until(player); i++) player.move(FRAME);
    assert.ok(until(player), '没有走到要试的地方');
    release('KeyW');
    player.reset();
    for (let i = 0; i < 30; i++) player.move(FRAME);
    assert.ok(player.pos.distanceTo(SPAWN) < 1e-9);
  }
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
    const low = new THREE.Vector3(2.5 * Math.sin(a), 0.1, 2.5 * Math.cos(a));
    clampHallCamera(low);
    assert.ok(low.y > 0.6, `${deg} 度时镜头钻进了水里`);
  }
});
