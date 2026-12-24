// 文案：改 src/content.js 时容易漏掉的东西。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { EXHIBITS, GROUPS } from '../src/content.js';

// 在命令行里没有网页，补上 hall.js 一载入就要用到的几样东西
globalThis.screen = { width: 1920, height: 1080 };
globalThis.__HALL_FILES__ = {};
const { BOOTHS, WINDOW_BAY } = await import('../src/hall.js');

const BOARDS = Object.keys(WINDOW_BAY);
const DRAWN = ['player', 'hall', 'guard']; // 这三块大屏是 hall-art.js 里单独画的

test('每件展品正好在一类里，不重也不漏', () => {
  const listed = Object.values(GROUPS).flatMap(({ items }) => items);
  assert.deepEqual([...listed].sort(), Object.keys(EXHIBITS).sort());
  for (const [name, group] of Object.entries(GROUPS)) for (const field of ['name', 'short']) assert.ok(group[field]?.trim(), `${name} 这一类缺 ${field}`);
});

test('目录里的分类和展厅里摆的一样', () => {
  const { how, ...stands } = GROUPS;
  assert.deepEqual(Object.keys(stands).sort(), Object.keys(BOOTHS).sort());
  for (const [name, { items }] of Object.entries(stands)) assert.deepEqual(items, Object.keys(BOOTHS[name].works), `${name} 展台上摆的和目录里写的不一样`);
  assert.deepEqual([...how.items].sort(), [...BOARDS].sort());
});

test('每块大屏都有东西可放，配图真的在', () => {
  for (const name of Object.values(BOOTHS).flatMap(({ works }) => Object.keys(works))) {
    const { img, facts, panel } = EXHIBITS[name];
    if (!DRAWN.includes(name)) assert.ok(panel || facts?.length > 0, `${name} 的大屏上没有字`);
    if (img) assert.ok(existsSync(new URL(`../public${img}`, import.meta.url)), `${name} 的配图 ${img} 不在`);
  }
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
    assert.ok(panel.sub, `${name} 没有副标题`);
  }
});

test('视频只能放在播放器展台', () => {
  for (const [name, item] of Object.entries(EXHIBITS)) assert.ok(!item.video || name === 'player', `${name} 的大屏放不了视频`);
});
