import * as THREE from 'three';

// 大贴图在后台解压，不占着页面。旧的苹果和火狐浏览器这样取会变色，还用老办法（和三维库自己的判断一样）
const canDecodeInBackground = (() => {
  if (typeof createImageBitmap === 'undefined') return false;
  const ua = navigator.userAgent;
  const firefox = ua.match(/Firefox\/(\d+)\./);
  if (firefox) return Number(firefox[1]) >= 98;
  if (!/^((?!chrome|android).)*safari/i.test(ua)) return true;
  return Number(ua.match(/Version\/(\d+)/)?.[1] ?? 0) >= 17;
})();

export async function loadTexture(url, manager) {
  if (!canDecodeInBackground) return new THREE.TextureLoader(manager).loadAsync(url);
  const loader = new THREE.ImageBitmapLoader(manager);
  loader.setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const texture = new THREE.Texture(await loader.loadAsync(url));
  texture.needsUpdate = true;
  return texture;
}

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  return { canvas, ctx };
}

export function createAnimeHairMatcap() {
  const { canvas, ctx } = makeCanvas(256, 256);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle horizontal anime-style hair angel-ring sheen band
  const band = ctx.createLinearGradient(0, 56, 0, 128);
  band.addColorStop(0.0, 'rgba(180, 215, 255, 0)');
  band.addColorStop(0.45, 'rgba(215, 238, 255, 0.85)');
  band.addColorStop(0.58, 'rgba(255, 255, 255, 0.95)');
  band.addColorStop(0.75, 'rgba(180, 215, 255, 0.25)');
  band.addColorStop(1.0, 'rgba(180, 215, 255, 0)');
  ctx.fillStyle = band;
  ctx.fillRect(0, 56, 256, 72);

  // Mask to circular sphere rim
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(0.85, 'rgba(0,0,0,0.9)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, 256, 256);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createAnimeGoldMatcap() {
  const { canvas, ctx } = makeCanvas(256, 256);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 256, 256);

  // Crisp anime metallic specular lobe for gold trim & gemstones
  const g = ctx.createRadialGradient(96, 84, 6, 118, 114, 116);
  g.addColorStop(0.0, 'rgba(255, 250, 220, 1.0)');
  g.addColorStop(0.28, 'rgba(255, 218, 130, 0.72)');
  g.addColorStop(0.65, 'rgba(180, 130, 60, 0.18)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
