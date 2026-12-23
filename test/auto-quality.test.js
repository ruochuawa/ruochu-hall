// 自动降清晰度：用假时钟一帧一帧喂进去，看它什么时候降、什么时候升。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAutoQuality } from '../src/auto-quality.js';

const LEVELS = [1, 0.8, 0.6];
// cost(第几档) 返回这一档画一帧要多少毫秒
function start(cost) {
  let now = 1000;
  const changes = []; // 每次换到了第几档
  const quality = createAutoQuality({ levels: LEVELS, apply: (ratio, level) => changes.push(level) });
  return {
    quality,
    changes,
    run(seconds) {
      const end = now + seconds * 1000;
      while (now < end) quality.frame(now += cost(quality.level));
      return quality.level;
    },
  };
}

test('一直流畅就不动', () => {
  assert.equal(start(() => 16).run(120), 0);
});

test('卡一两秒不降，连着三秒多才降', () => {
  const { run } = start((level) => [40, 16, 16][level]);
  assert.equal(run(2.5), 0);
  assert.equal(run(2), 1);
});

test('还是卡就再降一档，最低一档以后不再降', () => {
  assert.equal(start((level) => [80, 50, 32][level]).run(60), 2);
});

test('降了没变快，说明卡的不是画面大小，退回去', () => {
  const { run } = start(() => 40);
  assert.equal(run(4), 1);
  assert.equal(run(4), 0);
  assert.equal(run(60), 0);
});

test('顺了半分钟会试着升回去', () => {
  let busy = true;
  const { run } = start((level) => (busy ? [40, 16, 16][level] : 16));
  assert.equal(run(5), 1);
  busy = false;
  assert.equal(run(40), 0);
});

test('升回去又卡，就停在下面一档，不来回跳', () => {
  const { changes, run } = start((level) => [40, 16, 16][level]);
  run(360);
  assert.deepEqual(changes, [1, 0, 1]);
});

test('刚换角色那几秒的卡顿不算', () => {
  const { quality, run } = start(() => 60);
  quality.hold(5000, 1000);
  assert.equal(run(5), 0);
});

test('切到后台再回来，那一大段空白不算卡', () => {
  let gap = false;
  const { changes, run } = start(() => (gap ? 5000 : 16));
  run(5);
  gap = true;
  run(200);
  gap = false;
  run(20);
  assert.deepEqual(changes, []);
});
