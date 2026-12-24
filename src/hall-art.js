// 展馆里用画布画的东西：名牌、展台大屏、窗前的四块展板、芯片标签、台上展品的小屏幕、噪声图。
// 名牌、窗前展板和多数大屏上的字在 content.js 里，播放器、平面图、用量守卫三块大屏画在这里。
import * as THREE from 'three';

const SANS = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
const SERIF = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", STZhongsong, SimSun, serif';
const GOLD = '#e8c274';
const SILK = '#f2ede1';
const NAVY = '#0c2540';

function board(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { ctx: canvas.getContext('2d'), texture, w, h };
}

function text(ctx, str, x, y, font, color, align = 'left', maxWidth) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y, maxWidth);
}

// 龛上方的名牌
export function createSign(label) {
  const { ctx, texture, w, h } = board(1024, 176);
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, w, h);
  ctx.letterSpacing = '14px';
  const g = ctx.createLinearGradient(0, 40, 0, 136);
  g.addColorStop(0, '#ffe9b8');
  g.addColorStop(1, '#d9a548');
  text(ctx, label, w / 2 + 7, h / 2 + 4, `700 100px ${SERIF}`, g, 'center');
  return texture;
}

// 中央芯片的标签
export function createChipLabel() {
  const { ctx, texture, w, h } = board(512, 512);
  ctx.fillStyle = '#12161c';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(232,194,116,.55)';
  ctx.lineWidth = 6;
  ctx.strokeRect(34, 34, w - 68, h - 68);
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(78, 78, 13, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, '若初', w / 2, 226, `700 168px ${SERIF}`, SILK, 'center');
  ctx.letterSpacing = '10px';
  text(ctx, 'RUOCHU', w / 2 + 5, 368, `600 50px ${SANS}`, GOLD, 'center');
  return texture;
}

// ---------------------------------------------------------------- 播放器：会切图、有字幕和音频波形
const PICTURES = [
  (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#20325f');
    g.addColorStop(0.5, '#c4607a');
    g.addColorStop(0.78, '#ffc27a');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff0c4';
    c.beginPath();
    c.arc(w * 0.68, h * 0.6, h * 0.1, 0, 7);
    c.fill();
    [['#7d4a70', 0.62, 0.17, 1.1], ['#4a335c', 0.72, 0.13, 2.3], ['#251f40', 0.83, 0.09, 4.1]].forEach(([col, y, a, f]) => {
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(0, h);
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        c.lineTo(t * w, h * (y - a * Math.abs(Math.sin(t * 5 * f + f)) * (0.6 + 0.4 * Math.sin(t * 17 + f))));
      }
      c.lineTo(w, h);
      c.fill();
    });
  },
  (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#071a38');
    g.addColorStop(0.58, '#2a6a9c');
    g.addColorStop(0.6, '#0d3a5e');
    g.addColorStop(1, '#06182c');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#f7f3dc';
    c.beginPath();
    c.arc(w * 0.32, h * 0.27, h * 0.085, 0, 7);
    c.fill();
    for (let i = 0; i < 70; i++) {
      c.fillStyle = `rgba(255,255,255,${0.25 + ((i * 37) % 60) / 100})`;
      c.fillRect((i * 191) % w, ((i * 73) % 100) * h * 0.005, 2, 2);
    }
    for (let i = 0; i < 26; i++) {
      c.fillStyle = `rgba(247,243,220,${0.5 - i * 0.016})`;
      const l = 14 + ((i * 29) % 46) + i * 2;
      c.fillRect(w * 0.32 - l / 2 + Math.sin(i * 2.1) * 12, h * (0.61 + i * 0.015), l, 3);
    }
  },
  (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#8fd0ee');
    g.addColorStop(0.7, '#e9f6ef');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffffff';
    [[0.2, 0.22, 1], [0.62, 0.15, 1.3], [0.86, 0.3, 0.8]].forEach(([x, y, s]) => {
      [[0, 0, 26], [28, 6, 20], [-28, 7, 19], [10, -12, 20]].forEach(([dx, dy, r]) => {
        c.beginPath();
        c.arc(w * x + dx * s, h * y + dy * s, r * s, 0, 7);
        c.fill();
      });
    });
    [['#8fc79a', 0.66, 0.06], ['#5aa477', 0.75, 0.05], ['#2f7d5c', 0.86, 0.04]].forEach(([col, y, a], k) => {
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(0, h);
      for (let i = 0; i <= 50; i++) c.lineTo((i / 50) * w, h * (y + a * Math.sin(i / 7 + k * 2)));
      c.lineTo(w, h);
      c.fill();
    });
  },
];
const CAPTIONS = ['第一张 · 黄昏的山', '第二张 · 海上的月亮', '第三张 · 晴天'];

export function createPlayerScreen() {
  const { ctx, texture, w, h } = board(896, 504);
  const pics = PICTURES.map((draw) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    return c;
  });
  const HOLD = 5;
  const SLIDE = 0.9;
  let note = ''; // 有提示时代替图片名
  function update(t) {
    const n = Math.floor(t / HOLD);
    const cur = n % pics.length;
    const next = (cur + 1) % pics.length;
    const p = Math.max(0, (t - n * HOLD - (HOLD - SLIDE)) / SLIDE);
    const off = Math.round((p * p * (3 - 2 * p)) * w);
    ctx.drawImage(pics[cur], -off, 0);
    if (off > 0) ctx.drawImage(pics[next], w - off, 0);

    ctx.fillStyle = 'rgba(6,16,30,.62)';
    ctx.fillRect(0, 0, w, 50);
    ctx.fillRect(0, h - 126, w, 126);
    ctx.letterSpacing = '1px';
    text(ctx, '▶  存储卡 / 图片', 24, 26, `600 23px ${SANS}`, SILK);
    text(ctx, `${cur + 1} / ${pics.length}`, w - 24, 26, `600 23px ${SANS}`, GOLD, 'right');
    text(ctx, note || CAPTIONS[p > 0.5 ? next : cur], w / 2, h - 98, `600 27px ${SANS}`, note ? GOLD : SILK, 'center');
    const bars = 56;
    for (let i = 0; i < bars; i++) {
      const v = Math.abs(Math.sin(t * 3.1 + i * 0.42) * Math.cos(t * 1.7 + i * 0.19) + 0.3 * Math.sin(t * 7.3 + i));
      const bh = 5 + Math.min(1, v) * 50;
      ctx.fillStyle = i / bars < (t % 30) / 30 ? GOLD : 'rgba(150,205,240,.75)';
      ctx.fillRect(24 + i * ((w - 48) / bars), h - 18 - bh, (w - 48) / bars - 5, bh);
    }
    texture.needsUpdate = true;
  }
  update(0);
  return { texture, update, setNote(str) { note = str; } };
}

// 播放标记：圆底三角，浮在大屏前面
export function createPlayBadge() {
  const { ctx, texture, w } = board(256, 256);
  const c = w / 2;
  ctx.beginPath();
  ctx.arc(c, c, 116, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(6,16,30,.72)';
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = GOLD;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(c - 32, c - 52);
  ctx.lineTo(c + 58, c);
  ctx.lineTo(c - 32, c + 52);
  ctx.closePath();
  ctx.fillStyle = SILK;
  ctx.fill();
  return texture;
}

// ---------------------------------------------------------------- 三维展厅：这座展馆的平面图
export function createPlanScreen() {
  const { ctx, texture, w, h } = board(1280, 720);
  ctx.fillStyle = '#0d2c4c';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(150,195,235,.13)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 40) ctx.strokeRect(x, -1, 40, h + 2);
  for (let y = 0; y <= h; y += 40) ctx.strokeRect(-1, y, w + 2, 40);

  const cx = 404;
  const cy = 380;
  const S = 17.6; // 每米多少像素
  const at = (th, r) => [cx + r * S * Math.sin(th), cy - r * S * Math.cos(th)];
  const BAY = Math.PI / 5;
  ctx.strokeStyle = '#cfe4f7';
  ctx.lineWidth = 3;
  const line = (pts, close) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (close) ctx.closePath();
    ctx.stroke();
  };
  for (let k = -4; k <= 5; k++) {
    const half = { 0: 2.95, 1: 2.35, 2: 2.35, 5: 1.75 }[Math.abs(k)] ?? 1.9;
    const a = k * BAY + half / 13;
    const b = (k + 1) * BAY - ({ 0: 2.95, 1: 2.35, 2: 2.35, 5: 1.75 }[Math.abs(k + 1 > 5 ? -4 : k + 1)] ?? 1.9) / 13;
    const arc = [];
    for (let i = 0; i <= 12; i++) arc.push(at(a + ((b - a) * i) / 12, 13));
    line(arc);
    const loc = (s, d) => {
      const th = k * BAY;
      return [cx + (d * Math.sin(th) + s * Math.cos(th)) * S, cy + (-d * Math.cos(th) + s * Math.sin(th)) * S];
    };
    if (Math.abs(k) === 1 || Math.abs(k) === 2) line([at(k * BAY - half / 13, 13), loc(-half, 16.3), loc(half, 16.3), at(k * BAY + half / 13, 13)]);
    else {
      ctx.save();
      ctx.lineWidth = 1.5;
      line([at(k * BAY - half / 13, 13), at(k * BAY + half / 13, 13)]);
      ctx.restore();
    }
    const [px, py] = at((k + 0.5) * BAY, 12.35);
    ctx.fillStyle = '#cfe4f7';
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, 7);
    ctx.fill();
  }
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2;
  [3.4, 8.5, 11.2].forEach((r) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r * S, 0, 7);
    ctx.stroke();
  });
  const star = [];
  for (let i = 0; i < 20; i++) star.push(at((i * BAY) / 2, i % 2 ? 5.5 : 8.15));
  line(star, true);
  [['竞赛', -1], ['网站', 1], ['课设', -2], ['游戏', 2]].forEach(([s, k]) => {
    const [x, y] = at(k * BAY, 14.7);
    text(ctx, s, x, y, `700 25px ${SANS}`, GOLD, 'center');
  });

  text(ctx, '你正站在这里', 748, 150, `700 56px ${SERIF}`, SILK);
  text(ctx, '台上是这座展馆自己的模型', 750, 218, `400 29px ${SANS}`, '#b9d4ec');
  ctx.fillStyle = GOLD;
  ctx.fillRect(750, 262, 84, 4);
  [
    ['我', '提需求、定效果标准、试玩找缺陷、验收'],
    ['AI', '写代码、建模、写检查脚本'],
  ].forEach(([who, what], i) => {
    const y = 330 + i * 104;
    text(ctx, who, 750, y, `700 38px ${SERIF}`, GOLD);
    text(ctx, what, 750, y + 44, `400 26px ${SANS}`, SILK);
  });
  text(ctx, '光影提前算好，没有独立显卡也能看', 750, 566, `400 26px ${SANS}`, '#b9d4ec');
  return texture;
}

// ---------------------------------------------------------------- 用量守卫：两条线
export const GUARD_LINES = [0.6, 0.88]; // 两道金环在量柱上的高度比例，和建模脚本一致

export function createGuardScreen() {
  const { ctx, texture, w, h } = board(1024, 576);
  let last = '';
  function update(level, stage) {
    const key = `${Math.round(level * 200)}${stage}`;
    if (key === last) return;
    last = key;
    ctx.fillStyle = '#0d2738';
    ctx.fillRect(0, 0, w, h);
    text(ctx, '对话越长，越容易丢进度', 64, 88, `700 50px ${SERIF}`, SILK);
    const x0 = 64;
    const bw = w - 128;
    const y = 196;
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    ctx.fillRect(x0, y, bw, 44);
    ctx.fillStyle = ['#5fd0c5', '#f0b64f', '#ef6a5a'][stage];
    ctx.fillRect(x0, y, bw * level, 44);
    GUARD_LINES.forEach((f, i) => {
      const x = x0 + bw * f;
      ctx.fillStyle = SILK;
      ctx.fillRect(x - 2, y - 16, 4, 76);
      text(ctx, ['第一条线', '第二条线'][i], x, y + 88, `600 26px ${SANS}`, stage > i ? GOLD : '#a9c6d6', 'center');
    });
    [
      ['到第一条线', '提醒先写交接文档，不再开新任务'],
      ['到第二条线', '直接暂停，换新对话接着做'],
    ].forEach(([a, b], i) => {
      const yy = 382 + i * 92;
      ctx.fillStyle = stage === i + 1 ? 'rgba(240,182,79,.20)' : 'rgba(255,255,255,.05)';
      ctx.fillRect(x0, yy - 36, bw, 74);
      text(ctx, a, x0 + 28, yy, `700 31px ${SANS}`, GOLD);
      text(ctx, b, x0 + 236, yy, `400 31px ${SANS}`, SILK);
    });
    texture.needsUpdate = true;
  }
  update(0, 0);
  return { texture, update };
}

// ---------------------------------------------------------------- 其他作品：左边一张图，右边几条要点
// 按像素宽度折行，标点不放在行首
function wrapText(ctx, str, width) {
  const lines = [];
  let line = '';
  for (const word of str.match(/[\x21-\x7e]+|\s|[^\x21-\x7e\s]/g) ?? []) {
    if (ctx.measureText(line + word).width > width && !/^[，。、；：）！？”]$/.test(word)) {
      lines.push(line.trim());
      line = '';
    }
    line += word;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

function workHead({ name, sub }) {
  const { ctx, texture, w, h } = board(1280, 720);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#0f3357');
  g.addColorStop(1, '#0a2440');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  text(ctx, name, 56, 92, `700 62px ${SERIF}`, SILK, 'left', 1166);
  text(ctx, sub, 58, 160, `400 32px ${SANS}`, '#b9d4ec', 'left', 1164);
  ctx.fillStyle = GOLD;
  ctx.fillRect(58, 200, 84, 4);
  return { ctx, texture, w, h };
}

// facts 是 content.js 里的几条要点；图等进了展厅再在后台下，没下好先空着
export function createWorkScreen({ name, sub, facts }) {
  const { ctx, texture } = workHead({ name, sub });
  const box = { x: 58, y: 236, w: 640, h: 440 };
  ctx.fillStyle = 'rgba(255,255,255,.06)';
  ctx.fillRect(box.x, box.y, box.w, box.h);
  let y = 268;
  for (const fact of facts) {
    ctx.font = `400 36px ${SANS}`;
    const lines = wrapText(ctx, fact, 468);
    ctx.fillStyle = GOLD;
    ctx.fillRect(736, y - 8, 14, 14);
    lines.forEach((line, i) => text(ctx, line, 770, y + i * 52, `400 36px ${SANS}`, SILK));
    y += lines.length * 52 + 30;
  }
  function setPicture(image) {
    const k = Math.max(box.w / image.width, box.h / image.height); // 铺满画框，多出来的裁掉
    const sw = box.w / k;
    const sh = box.h / k;
    ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, box.x, box.y, box.w, box.h);
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 3;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    texture.needsUpdate = true;
  }
  return { texture, setPicture };
}

// 没有配图的作品：标题、副标题加三行，每行 [小标题, 内容]，放不下的字会被压窄
export function createListScreen({ title = '', sub = '', rows = [] } = {}) {
  const { ctx, texture } = workHead({ name: title, sub });
  rows.slice(0, 3).forEach(([name, what], i) => {
    const y = 236 + i * 150;
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    ctx.fillRect(58, y, 1164, 126);
    ctx.fillStyle = GOLD;
    ctx.fillRect(58, y, 8, 126);
    text(ctx, name, 104, y + 65, `700 46px ${SERIF}`, GOLD, 'left', 300);
    text(ctx, what, 430, y + 65, `400 34px ${SANS}`, SILK, 'left', 770);
  });
  return texture;
}

// ---------------------------------------------------------------- 拨号机的三只数码管：两只是第几位，一只是号码
const SEGMENTS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
const DIAL = [...'12345678901'];

export function createDialerDigits() {
  const { ctx, texture, w, h } = board(384, 176); // 三只并排，每只 128 宽
  const S = { a: [30, 22, 98, 22], b: [98, 22, 98, 88], c: [98, 88, 98, 154], d: [30, 154, 98, 154], e: [30, 88, 30, 154], f: [30, 22, 30, 88], g: [30, 88, 98, 88] };
  let shown = -1;
  function update(t) {
    const beat = Math.floor(t) % (DIAL.length + 1); // 开头一拍：位数是 00，号码那只熄灭
    if (beat === shown) return;
    shown = beat;
    ctx.fillStyle = '#120708';
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineWidth = 15;
    [Math.floor(beat / 10), beat % 10, beat ? DIAL[beat - 1] : null].forEach((n, i) => {
      for (const [id, [x1, y1, x2, y2]] of Object.entries(S)) {
        ctx.strokeStyle = n !== null && SEGMENTS[n].includes(id) ? '#ff4f38' : 'rgba(255,70,50,.09)';
        const inset = x1 === x2 ? [0, 12] : [12, 0]; // 段和段之间留一条缝
        ctx.beginPath();
        ctx.moveTo(i * 128 + x1 + inset[0], y1 + inset[1]);
        ctx.lineTo(i * 128 + x2 - inset[0], y2 - inset[1]);
        ctx.stroke();
      }
    });
    texture.needsUpdate = true;
  }
  update(0);
  return { texture, update };
}

// 拨号机的丝印
export function createDialerArt() {
  const { ctx, texture, w, h } = board(1024, 729);
  ctx.clearRect(0, 0, w, h);
  const X = (a) => (a / 1.32 + 0.5) * w;
  const Y = (b) => (1 - b / 0.94) * h;
  ctx.strokeStyle = 'rgba(120,205,165,.42)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 6; i++) { // 选择芯片到号码管
    ctx.beginPath();
    ctx.moveTo(X(0.31 + i * 0.034), Y(0.46));
    ctx.lineTo(X(0.31 + i * 0.034), Y(0.485));
    ctx.lineTo(X(0.36 + i * 0.03), Y(0.51));
    ctx.stroke();
  }
  for (let i = 0; i < 5; i++) { // 计数器到四排选择芯片
    ctx.beginPath();
    ctx.moveTo(X(0.24 - i * 0.006), Y(0.7 - i * 0.03));
    ctx.lineTo(X(0.262 - i * 0.008), Y(0.66 - i * 0.03));
    ctx.lineTo(X(0.262 - i * 0.008), Y(0.08 + i * 0.105));
    ctx.stroke();
  }
  const s = `600 23px ${SANS}`;
  text(ctx, '第几位', X(-0.35), Y(0.565), s, SILK, 'center');
  text(ctx, '号码', X(0.45), Y(0.898), s, SILK, 'center');
  text(ctx, '示意模型', X(-0.17), Y(0.045), `400 19px ${SANS}`, 'rgba(242,237,225,.75)', 'center');
  return texture;
}

// ---------------------------------------------------------------- 示波器：格线一层，波形一层（波形贴图可以左右平移）
export function createScopeGrid() {
  const { ctx, texture, w, h } = board(512, 336);
  ctx.fillStyle = '#041318';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(140,200,210,.24)';
  ctx.lineWidth = 1.5;
  for (let i = 1; i < 10; i++) {
    ctx.beginPath();
    ctx.moveTo((i * w) / 10, 0);
    ctx.lineTo((i * w) / 10, h);
    ctx.stroke();
  }
  for (let i = 1; i < 8; i++) {
    ctx.lineWidth = i === 4 ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(0, (i * h) / 8);
    ctx.lineTo(w, (i * h) / 8);
    ctx.stroke();
  }
  return texture;
}

// 相位照仿真截图：三角波爬升时方波是高的；正弦波比三角波晚五分之一个周期
export function createScopeWaves() {
  const tri = (p) => 1 - 4 * Math.abs(((p + 1) % 1) - 0.5);
  const waves = [(p) => (p % 1 < 0.5 ? 0.86 : -0.86), (p) => 0.92 * Math.sin((p - 0.44) * Math.PI * 2)];
  return waves.map((other, k) => {
    const { ctx, texture, w, h } = board(1024, 336);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    [[other, k ? '#7fe0ff' : '#ffd45e'], [(p) => (k ? 0.66 : 0.76) * tri(p), '#7dffa8']].forEach(([f, color]) => {
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      for (let x = -20; x <= w + 20; x += 1) ctx.lineTo(x, h / 2 - f((x / w) * 4 + 4) * h * 0.4);
      ctx.stroke();
    });
    texture.wrapS = THREE.RepeatWrapping;
    return texture;
  });
}

// ---------------------------------------------------------------- 裂隙外面转的符文环
export function createRuneBand() {
  const { ctx, texture, w, h } = board(1024, 64);
  let seed = 11;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  ctx.strokeStyle = 'rgba(190,235,255,.95)';
  ctx.lineWidth = 3;
  ctx.strokeRect(-4, 5, w + 8, h - 10);
  ctx.lineWidth = 4;
  for (let i = 0; i < 24; i++) {
    const x = i * (w / 24) + 12;
    ctx.beginPath();
    for (let j = 0; j < 3; j++) {
      ctx.moveTo(x + Math.floor(rand() * 3) * 9, 17 + Math.floor(rand() * 3) * 14);
      ctx.lineTo(x + Math.floor(rand() * 3) * 9, 17 + Math.floor(rand() * 3) * 14);
    }
    ctx.stroke();
  }
  texture.wrapS = THREE.RepeatWrapping;
  return texture;
}

// ---------------------------------------------------------------- 窗前的四块展板
// 按 content.js 里的 panel 画：标题、副标题加五行，每行 [小标题, 内容]，放不下的字会被压窄
const INK = {
  paper: { bg: '#f3ecdc', line: '#c39a4a', head: NAVY, name: '#8a6520', body: '#33475a', soft: '#5d6c7a' },
  navy: { bg: '#0d2c4c', line: '#c39a4a', head: SILK, name: GOLD, body: '#dfe8ef', soft: '#a9c6d6' },
};
export function createPanel({ title = '', sub = '', rows = [] } = {}, tone = 'navy') {
  const ink = INK[tone];
  const { ctx, texture, w, h } = board(1280, 1200);
  ctx.fillStyle = ink.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = ink.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(30, 30, w - 60, h - 60);
  text(ctx, title, 92, 128, `700 76px ${SERIF}`, ink.head, 'left', 1090);
  text(ctx, sub, 94, 208, `400 36px ${SANS}`, ink.soft, 'left', 1090);
  ctx.fillStyle = ink.line;
  ctx.fillRect(94, 252, 96, 5);
  const shown = rows.slice(0, 5);
  const y0 = 384;
  const gap = 164;
  if (shown.length > 1) ctx.fillRect(112, y0, 4, (shown.length - 1) * gap);
  shown.forEach(([name, what], i) => {
    const y = y0 + i * gap;
    ctx.fillStyle = ink.name;
    ctx.beginPath();
    ctx.arc(114, y, 13, 0, 7);
    ctx.fill();
    text(ctx, name, 154, y, `700 42px ${SANS}`, ink.name, 'left', 184);
    text(ctx, what, 350, y, `400 40px ${SANS}`, ink.body, 'left', 836);
  });
  return texture;
}

// ---------------------------------------------------------------- 开发板丝印和走线（贴在板面上）
export function createBoardArt() {
  const { ctx, texture, w, h } = board(1024, 632);
  ctx.clearRect(0, 0, w, h);
  const X = (a) => ((a + 0.81) / 1.62) * w;
  const Y = (b) => (1 - b) * h;
  ctx.strokeStyle = 'rgba(120,205,165,.42)';
  ctx.lineWidth = 3;
  const route = (a, b, c, d) => {
    const dx = X(c) - X(a);
    const dy = Y(d) - Y(b);
    const m = Math.min(Math.abs(dx), Math.abs(dy));
    ctx.beginPath();
    ctx.moveTo(X(a), Y(b));
    ctx.lineTo(X(c) - Math.sign(dx) * m, Y(b));
    ctx.lineTo(X(c), Y(b) + Math.sign(dy) * m);
    ctx.lineTo(X(c), Y(d));
    ctx.stroke();
  };
  for (let i = 0; i < 9; i++) {
    route(-0.14, 0.4 + i * 0.03, -0.26, 0.47 + i * 0.026);
    route(-0.09 + i * 0.03, 0.72, 0.19 + i * 0.026, 0.85);
    route(0.24, 0.4 + i * 0.03, 0.72, 0.34 + i * 0.05);
    route(-0.08 + i * 0.026, 0.33, -0.5 + i * 0.02, 0.29);
    route(-0.45, 0.47 + i * 0.026, -0.72, 0.4 + i * 0.045);
  }
  for (let i = 0; i < 6; i++) route(0.1 + i * 0.024, 0.32, 0.33 + i * 0.05, 0.26);
  ctx.letterSpacing = '1px';
  const s = `600 19px ${SANS}`;
  text(ctx, '存储卡', X(-0.56), Y(0.325), s, SILK, 'center');
  text(ctx, '高清视频接口', X(0.3), Y(0.795), s, SILK, 'center');
  text(ctx, '示意模型', X(0.52), Y(0.05), `400 17px ${SANS}`, 'rgba(242,237,225,.75)', 'center');
  return texture;
}

// 主芯片表面的印字
export function createChipMark() {
  const { ctx, texture, w, h } = board(256, 128);
  ctx.clearRect(0, 0, w, h);
  text(ctx, '安路', w / 2, 38, `600 34px ${SANS}`, 'rgba(226,230,236,.8)', 'center');
  text(ctx, 'EG4S20', w / 2, 86, `600 46px ${SANS}`, 'rgba(226,230,236,.8)', 'center');
  return texture;
}

// ---------------------------------------------------------------- 可平铺的噪声：红通道是云状噪声，绿通道是石材纹路
export function createNoiseTexture(size = 256) {
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const layer = (cells) => {
    const g = Float32Array.from({ length: cells * cells }, rand);
    return (x, y) => {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const s = (t) => t * t * (3 - 2 * t);
      const tx = s(fx - ix);
      const ty = s(fy - iy);
      const v = (a, b) => g[(b % cells) * cells + (a % cells)];
      return (v(ix, iy) * (1 - tx) + v(ix + 1, iy) * tx) * (1 - ty) + (v(ix, iy + 1) * (1 - tx) + v(ix + 1, iy + 1) * tx) * ty;
    };
  };
  const fbm = () => {
    const ls = [4, 8, 16, 32, 64].map(layer);
    return (x, y) => ls.reduce((sum, l, i) => sum + l(x, y) * 0.5 ** (i + 1), 0) / 0.97;
  };
  const a = fbm();
  const b = fbm();
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = a(x, y);
      const v = 1 - Math.abs(2 * b(x, y) - 1);
      const i = (y * size + x) * 4;
      data[i] = n * 255;
      data[i + 1] = Math.max(0, (v - 0.8) / 0.2) ** 2 * 255;
      data[i + 2] = data[i];
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
