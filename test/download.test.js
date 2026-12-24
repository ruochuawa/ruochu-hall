// 下载：开一个会捣乱的本机服务器，看断线、卡住、压缩件坏掉时还能不能下对。
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { gzipSync } from 'node:zlib';

const FILE = '/models/open/test.glb';
const bytes = Buffer.concat([randomBytes(30000), Buffer.alloc(30000, 'a')]);
const packed = gzipSync(bytes);
const stamp = (b) => ({ size: b.length, v: createHash('sha256').update(b).digest('hex').slice(0, 10) });

let server;
let handle; // 这一项测试里服务器怎么回应
let asked; // 收到过哪些请求：[网址, 从第几个字节开始]
let stallNow; // 让“8 秒没有新数据”马上发生
let count = 0;
const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, warn: console.warn };

before(async () => {
  server = createServer((req, res) => {
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    asked.push([req.url.split('?')[0], from]);
    handle({ req, res, from, turn: asked.length });
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  // 网页里的 fetch 认得“/models/…”这种网址，命令行里要补全
  globalThis.fetch = (url, options) => real.fetch(`http://127.0.0.1:${server.address().port}${url}`, options);
  // 重连前的等待缩短。8 秒的卡住计时不能缩：测试机一慢，正常的下载也会被当成卡住。要测卡住就直接触发它
  globalThis.setTimeout = (fn, ms, ...rest) => {
    if (ms === 8000) stallNow = fn;
    return real.setTimeout(fn, ms >= 100 && ms < 8000 ? ms / 16 : ms, ...rest);
  };
  console.warn = () => {}; // 断线提示是故意弄出来的
});
after(() => {
  Object.assign(globalThis, { fetch: real.fetch, setTimeout: real.setTimeout });
  console.warn = real.warn;
  server.closeAllConnections();
  server.close();
});
beforeEach(() => { asked = []; stallNow = null; });

// 每次都重新载入一份，免得上一项下好的留到下一项
async function load({ files = { [FILE]: stamp(bytes) }, screen = { width: 1920, height: 1080 } } = {}) {
  globalThis.screen = screen;
  globalThis.__HALL_FILES__ = files;
  count += 1;
  return import(`../src/hall-files.js?n=${count}`);
}
const content = async (mod) => Buffer.from(await resolveObjectURL(mod.localUrl(FILE)).arrayBuffer());
function send(res, body, from = 0) {
  if (from) res.writeHead(206, { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}`, 'content-length': body.length - from });
  else res.writeHead(200, { 'content-length': body.length });
  res.end(body.subarray(from));
}
// 只给一半，然后不出声
let half;
function sendHalf(res, body) {
  half = res;
  res.writeHead(200, { 'content-length': body.length });
  res.write(body.subarray(0, body.length / 2));
}
const cut = () => half.destroy();
// 当进度回调用：真收到一半了才出事，不靠猜时间
function atHalf(happen) {
  let done = false;
  return (got) => {
    if (done || got < bytes.length / 2) return;
    done = true;
    real.setTimeout(happen, 0);
  };
}

test('网络正常时一次下完，进度走到头', async () => {
  handle = ({ res }) => send(res, bytes);
  const mod = await load();
  let last;
  await mod.downloadModel(FILE, (got, total) => { last = [got, total]; });
  assert.ok((await content(mod)).equals(bytes));
  assert.deepEqual(last, [bytes.length, bytes.length]);
  assert.equal(asked.length, 1);
});

test('下到一半断线，从断的地方接着下', async () => {
  handle = ({ res, from, turn }) => (turn === 1 ? sendHalf(res, bytes) : send(res, bytes, from));
  const mod = await load();
  await mod.downloadModel(FILE, atHalf(cut));
  assert.ok((await content(mod)).equals(bytes));
  assert.deepEqual(asked.map(([, from]) => from), [0, bytes.length / 2]);
});

test('8 秒没有新数据就重连，也是接着下', async () => {
  handle = ({ res, from, turn }) => (turn === 1 ? sendHalf(res, bytes) : send(res, bytes, from));
  const mod = await load();
  await mod.downloadModel(FILE, atHalf(() => stallNow()));
  assert.ok((await content(mod)).equals(bytes));
  assert.deepEqual(asked.map(([, from]) => from), [0, bytes.length / 2]);
});

test('服务器不支持接着下，就从头来，不会把两段拼错', async () => {
  handle = ({ res, turn }) => (turn === 1 ? sendHalf(res, bytes) : send(res, bytes));
  const mod = await load();
  let last;
  const watch = atHalf(cut);
  await mod.downloadModel(FILE, (got) => { last = got; watch(got); });
  assert.ok((await content(mod)).equals(bytes));
  assert.equal(last, bytes.length);
  assert.equal(asked.length, 2, '第二次给的是整个文件，应该直接用上');
});

const withPack = { [FILE]: { ...stamp(bytes), pack: stamp(packed) } };
test('有压缩件就下压缩件，解开后和原文件一样', async () => {
  handle = ({ res }) => send(res, packed);
  const mod = await load({ files: withPack });
  await mod.downloadModel(FILE);
  assert.ok((await content(mod)).equals(bytes));
  assert.deepEqual(asked, [[`${FILE}.pack`, 0]]);
});

for (const [name, broken] of [
  ['坏了', (res) => send(res, Buffer.alloc(packed.length, 1))],
  ['找不到', (res) => { res.writeHead(404); res.end(); }],
]) {
  test(`压缩件${name}，改下原文件`, async () => {
    handle = ({ req, res }) => (req.url.includes('.pack') ? broken(res) : send(res, bytes));
    const mod = await load({ files: withPack });
    await mod.downloadModel(FILE);
    assert.ok((await content(mod)).equals(bytes));
    assert.deepEqual(asked.map(([url]) => url), [`${FILE}.pack`, FILE]);
  });
}

test('一直连不上，试三次后说清楚原因，再点还能重来', async () => {
  handle = ({ res }) => res.destroy();
  const mod = await load();
  await assert.rejects(mod.downloadModel(FILE), (err) => err.name === 'DownloadError' && !err.refresh && err.message.includes('连接断了'));
  assert.equal(asked.length, 3);
  handle = ({ res }) => send(res, bytes);
  await mod.downloadModel(FILE);
  assert.ok((await content(mod)).equals(bytes));
});

test('下满了大小却不对，提示刷新页面', async () => {
  handle = ({ res }) => send(res, Buffer.concat([bytes, bytes]));
  const mod = await load();
  await assert.rejects(mod.downloadModel(FILE), (err) => err.refresh === true);
});

test('两处同时要同一个文件，只下一次', async () => {
  handle = ({ res }) => real.setTimeout(() => send(res, bytes), 50);
  const mod = await load();
  await Promise.all([mod.downloadModel(FILE), mod.downloadModel(FILE)]);
  await mod.downloadModel(FILE);
  assert.equal(asked.length, 1);
});

test('手机下小一半的光影图，电脑和平板下大的', async () => {
  const phone = await load({ screen: { width: 390, height: 844 } });
  assert.equal(phone.lightMapUrl('night', 'floor'), '/models/hall/night_floor_s.webp');
  const tablet = await load({ screen: { width: 820, height: 1180 } });
  assert.equal(tablet.lightMapUrl('night', 'floor'), '/models/hall/night_floor.webp');
});
