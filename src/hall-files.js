// 进展厅要下载的文件。不交给三维库去下，因为它没有进度也没有超时，网络一卡就永远转圈。
// 这里自己下：报进度；一段时间没有新数据就断开重来；几次都不行就说清楚是哪个文件、为什么。
// 下完的内容存成浏览器里的临时地址，三维库要文件时直接给它（见 app.js 的 openHall）。

const STALL_MS = 8000; // 这么久没有新数据算卡住
const TRIES = 3;

// 手机屏幕小，光影图用长宽各一半的，少下六成，也省内存
const SMALL = Math.min(screen.width, screen.height) < 600;
export const LIGHT_PARTS = ['floor', 'arch', 'props'];
export const lightMapUrl = (time, part) => `/models/hall/${time}_${part}${SMALL ? '_s' : ''}.webp`;

// 夜晚是默认画面，先下；白天的贴图进了展厅再在后台下
const NIGHT = ['/models/hall/hall.glb', ...LIGHT_PARTS.map((part) => lightMapUrl('night', part))];
const DRACO = typeof WebAssembly === 'object' ? ['/draco/draco_wasm_wrapper.js', '/draco/draco_decoder.wasm'] : ['/draco/draco_decoder.js'];
const DAY = LIGHT_PARTS.map((part) => lightMapUrl('day', part));

const ready = new Map(); // 网址 → 临时地址
// 程序里的网址都从“/”写起，去要的时候才换成网页所在的位置，所以放在子目录里也行（见 vite.config.js 的 base）
const BASE = import.meta.env?.BASE_URL ?? '/';
const at = (url) => (url.startsWith('/') ? BASE + url.slice(1) : url);
export const localUrl = (url) => ready.get(url) ?? at(url);

export class DownloadError extends Error {
  constructor(message, refresh = false) {
    super(message);
    this.name = 'DownloadError';
    this.refresh = refresh; // 重试没用，要刷新整页
  }
}

// 模型在打包时另存了一份压缩过的（见 vite.config.js），浏览器会解压就下那份
const CAN_UNPACK = typeof DecompressionStream === 'function';
const usePack = (info) => Boolean(CAN_UNPACK && info?.pack);
async function unpack(blob, size) {
  const file = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).blob();
  if (file.size !== size) throw new Error(`解压后大小不对：${file.size}，应该是 ${size}`);
  return file;
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function download(url, onBytes, onBreak, priority) {
  const raw = __HALL_FILES__[url];
  let packed = usePack(raw);
  let info = packed ? raw.pack : raw;
  let parts = [];
  let got = 0;
  let type = '';
  let reason = '';
  let wrong = false;
  let missing = false;
  for (let i = 1; i <= TRIES; i++) {
    const address = info ? `${url}${packed ? '.pack' : ''}?v=${info.v}` : url;
    const abort = new AbortController();
    const before = got;
    let stalled = false;
    let timer = 0;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { stalled = true; abort.abort(); }, STALL_MS);
    };
    try {
      alive();
      // 断过的从断的地方接着下；服务器不支持就会给整个文件，那就从头来
      const res = await fetch(at(address), { signal: abort.signal, priority, headers: got ? { Range: `bytes=${got}-` } : {} });
      if (!res.ok) {
        missing = packed; // 刚更新完的几秒里可能找不到新文件
        throw new Error(`服务器返回 ${res.status}`);
      }
      if (got && !(res.status === 206 && res.headers.get('content-range')?.startsWith(`bytes ${got}-`))) {
        onBytes(-got);
        got = 0;
        parts = [];
      }
      type = res.headers.get('content-type') || type;
      if (res.body?.getReader) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          alive();
          got += value.length;
          onBytes(value.length);
          parts.push(value);
        }
      } else {
        const all = await res.blob();
        got += all.size;
        onBytes(all.size);
        parts.push(all);
      }
      if (info && got !== info.size) throw new Error(`大小不对：${got}，应该是 ${info.size}`);
      let file = new Blob(parts, { type });
      if (packed) file = await unpack(file, raw.size);
      ready.set(url, URL.createObjectURL(file));
      return;
    } catch (err) {
      if (err instanceof DownloadError) throw err;
      wrong = info && got >= info.size; // 下满了却不对（多半是网站刚更新过），留着也没用
      if (wrong || missing) {
        onBytes(-got);
        got = 0;
        parts = [];
        // 压缩的那份坏了或找不到，就改下原文件
        packed = false;
        info = raw;
        missing = false;
      }
      reason = wrong ? '网站刚更新过，刷新页面就好' : stalled ? '网络太慢，一直没有数据' : navigator.onLine === false ? '没有连上网络' : '连接断了';
      console.warn(`第 ${i} 次下载断了：${url}，已有 ${got} 字节`, err);
      onBreak();
      if (got > before) i = 0; // 有进展就不算失败，继续接着下
      await wait(800 * Math.max(1, i));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new DownloadError(`下载没有完成：${reason}。`, wrong);
}

// 同一个文件同时只下一次。后台正在下时点了进展厅，就接着看那次的进度；那次要是没下成，再重新下
const going = new Map(); // 网址 → { got 已下字节, watchers 谁在看进度, done }
async function share(url, onBytes, onBreak, priority) {
  while (!ready.has(url)) {
    let job = going.get(url);
    const joined = Boolean(job);
    if (!job) {
      job = { got: 0, watchers: new Set() };
      going.set(url, job);
      job.done = download(url, (n) => {
        job.got += n;
        job.watchers.forEach((watcher) => watcher.onBytes(n));
      }, () => job.watchers.forEach((watcher) => watcher.onBreak()), priority).finally(() => going.delete(url));
    }
    onBytes(job.got);
    job.watchers.add({ onBytes, onBreak });
    try {
      return await job.done;
    } catch (err) {
      if (!joined || err.refresh) throw err;
      onBytes(-job.got);
    }
  }
}

const sizeOf = (url) => {
  const info = __HALL_FILES__[url];
  return (usePack(info) ? info.pack.size : info?.size) ?? 0;
};

// 一起下载；onProgress(已下字节, 总字节, 是不是断了正在重连)。全部停下来以后才报错，这样重试时已经下好的不用再下
async function downloadAll(urls, onProgress = () => {}, priority = 'auto') {
  const total = urls.reduce((sum, url) => sum + sizeOf(url), 0);
  let bytes = urls.reduce((sum, url) => sum + (ready.has(url) ? sizeOf(url) : 0), 0);
  const report = (broken) => onProgress(Math.min(bytes, total), total, broken);
  report(false);
  const results = await Promise.allSettled(urls.map((url) => share(url, (n) => {
    bytes += n;
    if (n > 0) report(false);
  }, () => report(true), priority)));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

// 单独下一个模型，比如第一次进第三人称时的角色
export const downloadModel = (url, onProgress) => downloadAll([url], onProgress);

export const downloadHall = (onProgress, priority) => downloadAll([...NIGHT, ...DRACO], onProgress, priority);

// 进厅后在后台下，切到白天时也会来要，两边共用同一次下载
let day = null;
export const downloadDay = () => (day ??= downloadAll(DAY).catch((err) => {
  day = null;
  throw err;
}));
