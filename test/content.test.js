// 文案：改 src/content.js 时容易漏掉的东西。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXHIBITS } from '../src/content.js';

const STANDS = ['player', 'hall', 'guard', 'yours']; // 位置写在 hall.js 的 EXHIBIT_BAY
const BOARDS = ['light', 'load', 'walk', 'figure']; // 位置写在 hall.js 的 WINDOW_BAY

test('八个展品一个不少，四处展台排在前面', () => {
  const names = Object.keys(EXHIBITS);
  assert.deepEqual([...names].sort(), [...STANDS, ...BOARDS].sort());
  assert.deepEqual(names.slice(0, 4).sort(), [...STANDS].sort(), '目录里前四个按钮占整行，要留给展台');
});

test('每个展品的字都写了', () => {
  for (const [name, item] of Object.entries(EXHIBITS)) {
    for (const field of ['sign', 'title', 'badge', 'desc']) assert.ok(item[field]?.trim(), `${name} 缺 ${field}`);
    assert.ok(item.tags.length > 0 && item.tags.every((tag) => tag.trim()), `${name} 的标签是空的`);
    if (item.href) assert.equal(new URL(item.href).protocol, 'https:', `${name} 的网址要用 https`);
  }
});

test('展板有标题，每行是小标题加内容', () => {
  for (const name of [...BOARDS, 'yours']) {
    const { panel } = EXHIBITS[name];
    assert.ok(panel?.title, `${name} 没有展板标题`);
    assert.ok(panel.rows.length > 0);
    for (const row of panel.rows) assert.ok(row.length === 2 && row.every((text) => text.trim()), `${name} 有一行没写全`);
    if (BOARDS.includes(name)) assert.ok(panel.sub, `${name} 没有副标题`);
  }
});

test('视频只能放在播放器展台', () => {
  for (const [name, item] of Object.entries(EXHIBITS)) assert.ok(!item.video || name === 'player', `${name} 没有大屏，放不了视频`);
});
