// 播放器展位的大屏放视频：点一下就带声音放，离开展位就停，下次从头放。
// 视频地址写在 content.js 里，点开之前不下载。
import * as THREE from 'three';

// 状态：idle 没放 | loading 正在载入 | playing | paused | error 没载入成功
export function createDemoVideo({ src, onChange }) {
  let video = null;
  let texture = null;
  let state = 'idle';
  let lastToggle = -Infinity;

  function set(next) {
    if (next === state) return;
    state = next;
    onChange(state, texture);
  }

  function create() {
    video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    video.src = src;
    texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    video.addEventListener('playing', () => { if (state !== 'idle') set('playing'); });
    video.addEventListener('pause', () => { if (state === 'playing' && !video.ended) set('paused'); });
    video.addEventListener('ended', stop);
    video.addEventListener('error', () => { if (state !== 'idle') set('error'); });
  }

  function play() {
    if (state === 'playing' || state === 'loading') return;
    lastToggle = performance.now();
    if (!video) create();
    else if (video.error) video.load();
    if (state !== 'paused') set('loading');
    video.play().catch((err) => {
      if (state === 'idle' || err.name === 'AbortError') return; // 载入途中就离开了
      // 浏览器不让自动出声时停在“暂停”，再点一下就能放
      set(err.name === 'NotAllowedError' ? 'paused' : 'error');
    });
  }

  function stop() {
    if (state === 'idle') return;
    set('idle');
    video.pause();
    if (video.readyState > 0) video.currentTime = 0;
  }

  function toggle() {
    // 双击只算一下，不然第二下会把刚放的视频停掉
    if (performance.now() - lastToggle < 500) return;
    lastToggle = performance.now();
    if (state === 'playing') video.pause();
    else if (state === 'loading') stop();
    else play();
  }

  return { play, stop, toggle, get state() { return state; } };
}
