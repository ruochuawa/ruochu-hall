// 把展厅各部分接起来：灯光和昼夜、三种视角、点展品看介绍、每帧循环。
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { createAvatar } from './avatar.js';
import { EXHIBITS, GROUPS } from './content.js';
import { createDemoVideo } from './demo-video.js';
import { createHall, exhibitView, TALL_ASPECT } from './hall.js';
import { downloadDay, localUrl } from './hall-files.js';
import { createOverview } from './overview.js';
import { createPlayer } from './player.js';
import { camera, canvas, compileInBackground, isSoftwareGpu, passesReady, quality, renderer, renderView, resizeStage, scene, warmUp } from './stage.js';

const $ = (id) => document.getElementById(id);
const show = (el, on) => el.classList.toggle('hidden', !on);
const hint = $('orbit-hint');
const hasTouch = navigator.maxTouchPoints > 0;

const hall = createHall({ renderer, scene, exhibits: EXHIBITS, groups: GROUPS, lowPower: isSoftwareGpu });
const overview = createOverview({ camera, canvas });
const player = createPlayer({ camera, canvas });
const avatar = createAvatar({ scene, camera, warmUp, prepare: (vrm) => hall.water?.soak(vrm), onChange: showHint });
let mode = 'overview'; // overview 全景 | first 第一人称 | third 第三人称

// 展厅文件已经由 hall-files.js 下好了，三维库要的时候直接给它
const manager = new THREE.LoadingManager();
manager.setURLModifier(localUrl);
const loader = new GLTFLoader(manager).setDRACOLoader(new DRACOLoader(manager).setDecoderPath('/draco/'));

// 水的显卡程序趁展厅文件还在下就先备着。没备好也能用，只是第一次踩进水时会停一下
passesReady.then(() => hall.water?.prepare(compileInBackground)).catch(() => {});

let shown = false; // 摆好之前不画，省得白白准备一遍画面
export async function openHall() {
  await hall.load(loader, () => Promise.all([passesReady, compileInBackground(scene)]));
  shown = true;
  quality.hold(5000); // 刚摆好那几秒还在准备白天的贴图
  renderView();
  hall.loadPictures(); // 展台大屏上的配图
  downloadDay().catch(() => {}); // 没下成不要紧，切到白天时会再下
}

// ---------------------------------------------------------------- 灯光：只照角色，展厅自己的光影是提前算好的
const LIGHT = {
  back: [new THREE.Color(0x16203a), new THREE.Color(0xede6dc)], // [夜晚, 白天]
  key: [new THREE.Color(0xffdfb4), new THREE.Color(0xfff6e6)],
  sky: [new THREE.Color(0xe9dcd0), new THREE.Color(0xffffff)],
  ground: [new THREE.Color(0x54506a), new THREE.Color(0xc4b8a8)],
};
const hemi = new THREE.HemisphereLight();
const key = new THREE.DirectionalLight();
key.position.set(5, 9, 6);
scene.add(hemi, key);
scene.background = new THREE.Color();
let day = 0; // 0 夜晚，1 白天，中间是正在过渡
let wantDay = false;
function light() {
  hall.applyMix(day);
  scene.background.lerpColors(...LIGHT.back, day);
  key.color.lerpColors(...LIGHT.key, day);
  hemi.color.lerpColors(...LIGHT.sky, day);
  hemi.groundColor.lerpColors(...LIGHT.ground, day);
  hemi.intensity = 0.62 + day * 0.52;
  key.intensity = 1.18 + day * 0.68;
  scene.environmentIntensity = 0.42 + day * 0.25;
}
light();

const themeBtn = $('btn-theme');
let dayReady = null;
themeBtn.addEventListener('click', async () => {
  if (themeBtn.disabled) return;
  if (!wantDay) {
    // 白天的贴图是进了展厅才下的，第一次切换要等它
    themeBtn.disabled = true;
    themeBtn.textContent = '稍等…';
    dayReady ??= downloadDay().then(() => hall.loadDay(loader));
    const ok = await dayReady.then(() => true, (err) => console.warn('白天的贴图没下好', err));
    themeBtn.disabled = false;
    if (!ok) {
      dayReady = null;
      themeBtn.textContent = '没下好，重试';
      return;
    }
  }
  wantDay = !wantDay;
  document.body.classList.toggle('day-mode', wantDay);
  themeBtn.textContent = wantDay ? '日光' : '夜灯';
});

// 空气里的浮尘
const dust = new THREE.Points(
  new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 130 }, () => {
    const r = 11 * Math.sqrt(Math.random());
    const a = Math.random() * Math.PI * 2;
    return [r * Math.cos(a), 0.6 + Math.random() * 7.5, r * Math.sin(a)];
  }).flat(), 3)),
  new THREE.PointsMaterial({ color: 0xfde68a, size: 0.03, transparent: true, opacity: 0.42, depthWrite: false })
);
scene.add(dust);

// ---------------------------------------------------------------- 展品的视频：点展品就放，离开就停
const videoKey = EXHIBITS.player?.video ? 'player' : null; // 只有播放器展台的大屏能放视频
const videoBtn = $('btn-demo-video');
const VIDEO_LABELS = { idle: '播放视频', loading: '载入中…', playing: '暂停视频', paused: '继续播放', error: '重试视频' };
const video = videoKey && createDemoVideo({
  src: localUrl(EXHIBITS[videoKey].video),
  onChange(state, texture) {
    hall.setDemo(state, texture);
    videoBtn.textContent = VIDEO_LABELS[state];
  },
});
const videoOn = () => Boolean(video) && video.state !== 'idle';
const videoSpot = videoKey && exhibitView(videoKey, 50, 1.5).target;
const videoDistance = () => Math.hypot(player.pos.x - videoSpot.x, player.pos.z - videoSpot.z);
let videoLeash = 0; // 走动时离开这么远（米）就停
function playVideo() {
  videoLeash = Math.max(8, videoDistance() + 3);
  video.play();
}
videoBtn.addEventListener('click', () => (videoOn() ? video.toggle() : playVideo()));

// ---------------------------------------------------------------- 三种视角
const HINTS = {
  overview: '拖动环顾四周 · 滚轮缩放 · 点展台看介绍 · 「走进展馆」可以自己走',
  first: 'WASD 或左下摇杆移动 · Shift 冲刺 · C 切换走和跑 · 空格跳 · 拖动环顾 · ESC 退出',
  third: 'WASD 或左下摇杆移动 · Shift 冲刺 · C 切换走和跑 · 空格跳 · ESC 退出',
};
function showHint() {
  const { state, percent, reason } = avatar.status;
  const news = mode === 'third' && (state === 'loading' || state === 'failed');
  hint.classList.toggle('notice', news); // 窄屏平时不显示提示，这两种情况要让人看到
  if (!news) hint.textContent = HINTS[mode];
  else if (state === 'loading') hint.textContent = `正在下载角色 ${percent}%，先用方块小人，可以先走动`;
  else hint.textContent = `角色没有换上。${reason}退出第三人称再进会重新下载`;
}

function setMode(next) {
  mode = next;
  video?.stop();
  hideTooltip();
  show(card, false);
  const walking = mode !== 'overview';
  avatar.root.visible = mode === 'third';
  $('btn-mode').textContent = walking ? '全景' : '走进展馆';
  $('btn-third').classList.toggle('active', mode === 'third');
  show($('walk-joystick'), walking);
  for (const id of ['btn-jump', 'btn-sprint']) show($(id), walking && hasTouch);
  player.setSprint(false);
  hint.classList.remove('fade');
  if (walking) {
    overview.leave();
    tuckList();
    camera.fov = mode === 'first' ? 62 : 56;
    camera.updateProjectionMatrix();
    player.aim(mode === 'first' ? -0.06 : -0.18);
    if (mode === 'third') {
      avatar.load();
      avatar.resetSprings();
      player.thirdPerson(true);
    }
  } else {
    overview.show(null);
    restoreList();
  }
  showHint();
}
$('btn-mode').addEventListener('click', () => setMode(mode === 'overview' ? 'first' : 'overview'));
$('btn-third').addEventListener('click', () => setMode(mode === 'third' ? 'overview' : 'third'));

function backToStart() {
  show(card, false);
  video?.stop();
  if (mode === 'overview') {
    overview.show(null);
    restoreList();
  } else {
    player.reset();
    player.aim(mode === 'first' ? -0.06 : -0.18);
  }
}
$('btn-reset').addEventListener('click', backToStart);
$('btn-inspect-back').addEventListener('click', backToStart);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (mode !== 'overview') setMode('overview');
    else if (overview.focused) backToStart();
    else show(card, false);
  } else if (mode !== 'overview' && player.press(e.code, e.repeat) && e.code === 'Space') e.preventDefault(); // 空格会按到刚点过的按钮
});
overview.onDrag(() => hint.classList.add('fade'));

// ---------------------------------------------------------------- 展品目录和说明卡片
const card = $('inspect-card');
const list = $('profile-card');
let listTucked = false; // 是不是程序收起来的；自己收起的不会再弹出来
function tuckList() {
  if (list.classList.contains('hidden')) return;
  show(list, false);
  listTucked = true;
}
function restoreList() {
  if (listTucked) show(list, true);
  listTucked = false;
}
$('btn-profile-min').addEventListener('click', () => show(list, false));
$('btn-profile-toggle').addEventListener('click', () => {
  listTucked = false;
  list.classList.toggle('hidden');
});
// 目录一次只展开一类，不然手机上放不下
function listButton(className, full, short) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.innerHTML = '<span class="exhibit-full"></span><span class="exhibit-short"></span>';
  btn.children[0].textContent = full;
  btn.children[1].textContent = short;
  return btn;
}
const groups = Object.values(GROUPS).map(({ name, short, items }, i) => {
  const head = listButton('exhibit-group', name, short);
  const box = document.createElement('div');
  box.className = 'exhibit-items';
  box.id = `exhibit-group-${i}`;
  head.setAttribute('aria-controls', box.id);
  head.addEventListener('click', () => openGroup(box.hidden ? i : -1));
  const buttons = items.map((key) => {
    const btn = listButton('exhibit-btn', EXHIBITS[key].title, EXHIBITS[key].sign);
    btn.dataset.key = key;
    btn.addEventListener('click', () => openCard(key));
    return btn;
  });
  box.append(...buttons);
  $('exhibit-list').append(head, box);
  return { head, box, buttons };
});
function openGroup(index) {
  groups.forEach(({ head, box }, i) => {
    box.hidden = i !== index;
    head.setAttribute('aria-expanded', String(i === index));
  });
}
// 点了哪件，就展开那一类并标出来；传 null 只去掉标记
function markInList(name) {
  groups.forEach(({ buttons }, i) => {
    for (const btn of buttons) {
      if (btn.dataset.key === name) {
        btn.setAttribute('aria-current', 'true');
        openGroup(i);
      } else btn.removeAttribute('aria-current');
    }
  });
}
openGroup(0);

// 说明卡片不管从哪里关掉，大屏都接着轮换
new MutationObserver(() => {
  if (!card.classList.contains('hidden')) return;
  hall.setWork(null);
  markInList(null);
}).observe(card, { attributeFilter: ['class'] });

// 窄屏和竖屏放不下目录和说明两张卡片
const onlyOneCardFits = () => window.innerWidth <= 1100 || window.innerWidth / window.innerHeight <= TALL_ASPECT;
function openCard(name) {
  const item = EXHIBITS[name];
  hideTooltip();
  if (onlyOneCardFits()) tuckList();
  hint.classList.add('fade');
  if (mode === 'overview') overview.show(name);
  hall.setWork(name);
  markInList(name);
  $('inspect-badge').textContent = item.badge;
  $('inspect-title').textContent = item.title;
  $('inspect-desc').textContent = item.desc;
  $('inspect-tags').replaceChildren(...item.tags.map((label, i) => {
    const tag = document.createElement('span');
    tag.className = `tag ${['tag-amber', 'tag-emerald', 'tag-sky', 'tag-violet'][i % 4]}`;
    tag.textContent = label;
    return tag;
  }));
  $('inspect-link').href = item.href ?? '#';
  show($('inspect-link'), Boolean(item.href));
  show(videoBtn, name === videoKey);
  if (name === videoKey) playVideo();
  else video?.stop();
  show(card, true);
}
$('btn-inspect-close').addEventListener('click', () => {
  show(card, false);
  if (mode === 'overview') restoreList();
});

// ---------------------------------------------------------------- 鼠标：指着展品有提示，点一下看说明；走动时拖动环顾
const tooltip = $('hotspot-tooltip');
const tooltipFrom = new THREE.Vector3(); // 弹出提示时镜头在哪里
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let down = null; // 按下的位置
let last = null; // 拖动时上一次的位置

function hideTooltip() {
  canvas.classList.remove('pointer');
  tooltip.classList.add('hidden');
}
function pick(e) {
  pointer.set((e.clientX / window.innerWidth) * 2 - 1, 1 - (e.clientY / window.innerHeight) * 2);
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObjects(hall.interactiveMeshes, false)[0]?.object.userData;
}
canvas.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY };
  last = mode === 'overview' ? null : down;
});
canvas.addEventListener('pointermove', (e) => {
  if (last) {
    player.look(e.clientX - last.x, e.clientY - last.y);
    last = { x: e.clientX, y: e.clientY };
    hideTooltip();
    return;
  }
  const hit = pick(e);
  if (!hit || !card.classList.contains('hidden')) {
    hideTooltip();
    if (videoOn() && hit?.interactiveKey === videoKey) canvas.classList.add('pointer'); // 说明开着时大屏还能点
    return;
  }
  canvas.classList.add('pointer');
  $('tooltip-title').textContent = hit.interactiveLabel;
  tooltip.style.left = `${e.clientX}px`;
  tooltip.style.top = `${e.clientY}px`;
  tooltip.classList.remove('hidden');
  tooltipFrom.copy(camera.position);
});
canvas.addEventListener('pointerleave', () => {
  last = null;
  hideTooltip();
});
canvas.addEventListener('pointerup', (e) => {
  last = null;
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
  const hit = pick(e);
  if (!hit) return;
  if (hit.interactiveKey === videoKey && videoOn()) video.toggle(); // 视频开着时，再点大屏是暂停或继续
  else openCard(hit.interactiveKey);
});

window.addEventListener('resize', () => {
  resizeStage();
  if (mode === 'overview') overview.show(overview.focused); // 手机横竖屏切换后重新对准
});

// ---------------------------------------------------------------- 水池：把人和腿的位置交给水
const fall = { y: 0, velY: 0 }; // 上一帧脚的高度和下落速度
function stepWater(delta, state) {
  if (!hall.water) return;
  const legs = state && avatar.legs();
  let body = null;
  if (legs) {
    const { pos } = state;
    const velY = Math.min(state.velY, fall.velY); // 帧数低时一帧就落到底，速度已经清零，要用上一帧的
    const landed = fall.y > 0.3 && pos.y <= 0.3 && velY < -1.5;
    body = { x: pos.x, z: pos.z, top: pos.y + 1.75, legs, hit: landed ? Math.min(1.25, -velY / 4.6) : 0 };
  }
  Object.assign(fall, { y: state ? state.pos.y : 0, velY: state ? state.velY : 0 });
  hall.water.update(delta, body, scene, camera, avatar.root);
}

// ---------------------------------------------------------------- 每帧
const clock = new THREE.Clock();
const fps = { frames: 0, since: performance.now() };
renderer.setAnimationLoop(() => {
  if (!shown || document.hidden) return;
  const now = performance.now();
  quality.frame(now);
  fps.frames += 1;
  if (now - fps.since > 600) {
    $('fps').textContent = `每秒 ${Math.round((fps.frames * 1000) / (now - fps.since))} 帧${isSoftwareGpu ? '（没有用到显卡）' : ''}`;
    Object.assign(fps, { frames: 0, since: now });
  }

  const delta = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;
  if (Math.abs(day - Number(wantDay)) > 0.001) {
    day += (Number(wantDay) - day) * Math.min(1, delta * 4.5);
    light();
  }
  let walker = null; // 第三人称才看得到人，才有腿推水
  if (mode === 'overview') overview.update();
  else {
    const state = player.move(delta);
    if (mode === 'first') player.firstPerson(elapsed, state.moving);
    else {
      avatar.update(delta, elapsed, state);
      walker = state;
      player.thirdPerson();
    }
    if (videoOn() && videoDistance() > videoLeash) video.stop();
  }
  // 鼠标停着、人用键盘走开了：提示说的已经不是鼠标下面那样东西
  if (!tooltip.classList.contains('hidden') && camera.position.distanceTo(tooltipFrom) > 0.3) hideTooltip();
  dust.rotation.y = elapsed * 0.025;
  hall.update(elapsed);
  stepWater(delta, walker);
  renderView();
});
showHint();

// 开发时在控制台里看状态、摆镜头用，打包后没有
if (import.meta.env.DEV) window.hallDebug = { scene, camera, player, avatar, overview, quality, hall };
