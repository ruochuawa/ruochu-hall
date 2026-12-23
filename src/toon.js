// 把角色画成动画片的样子：按部位（眼睛、脸、皮肤、头发、衣服）分别设颜色、阴影、描边和自发光。
import * as THREE from 'three';
import { createAnimeHairMatcap, createAnimeGoldMatcap } from './textures.js';

const hairMatcap = createAnimeHairMatcap();
const clothMatcap = createAnimeGoldMatcap();

// outline 是 [粗细, 颜色, 受光影响的程度]；shift 和 toony 决定明暗交界在哪、有多硬；gi 越大越不受环境光方向影响；
// emissive 是让贴图自己亮一点，避免暗处发黑。没写的保持模型原来的值
const SKIN = { color: 0xfff8f8, shade: 0xeecacc, shift: -0.45, toony: 0.48, rim: 0x000000, emissive: 0xfff0f0, glow: 0.36 };
const recipes = (look) => ({
  iris: { outline: null, color: 0xffffff, shade: 0xe8f2ff, gi: 0.95, shift: -0.9, toony: 0.25, emissive: 0xf6faff, glow: 0.28 },
  // 浅色的眉毛夹在自发光的头发旁边会显得发黑，所以也让它亮一点；阴影色用模型文件里的
  lash: { outline: null, color: 0xffffff, gi: 0.92, shift: -0.82, toony: 0.35, emissive: 0xffffff, glow: 0.4, keepShade: true },
  mouth: { outline: null, color: 0xfff0f2, gi: 0.85, shift: -0.45, toony: 0.45, emissive: 0xffe2e6, glow: 0.24 },
  face: { ...SKIN, outline: [0.0014, 0x8c5a5a, 0.35], gi: 0.85 },
  skin: { ...SKIN, outline: [0.0014, 0x946468, 0.38], gi: 0.82 },
  hair: { ...look.hair, outline: [0.0017, look.hair.outline, 0.38], gi: 0.8, shift: -0.28, toony: 0.65, matcap: hairMatcap, shine: look.hair.matcap, rimPower: 8.5 },
  cloth: { ...look.cloth, outline: [0.0019, look.cloth.outline, 0.36], gi: 0.78, shift: -0.28, toony: 0.76, matcap: clothMatcap, shine: look.cloth.matcap, rimPower: 9 },
});

function paint(mat, r) {
  const { map } = mat;
  const own = mat.color.clone(); // VRoid 把发色、眉色写在材质颜色里，贴图接近白色，最后要乘回去
  mat.outlineWidthMode = r.outline ? 'screenCoordinates' : 'none';
  mat.outlineWidthFactor = r.outline ? r.outline[0] : 0;
  if (r.outline) {
    mat.outlineColorFactor.setHex(r.outline[1]);
    mat.outlineLightingMixFactor = r.outline[2];
  }
  mat.color.setHex(r.color).multiply(own);
  if (r.shade !== undefined) mat.shadeColorFactor.setHex(r.shade);
  if (!r.keepShade) mat.shadeColorFactor.multiply(own);
  mat.giEqualizationFactor = r.gi;
  mat.shadingShiftFactor = r.shift;
  mat.shadingToonyFactor = r.toony;
  if (r.matcap) {
    mat.matcapTexture = r.matcap;
    mat.matcapFactor.setHex(r.shine);
  }
  if (r.rim !== undefined) mat.parametricRimColorFactor.setHex(r.rim);
  if (r.rimPower) mat.parametricRimFresnelPowerFactor = r.rimPower;
  mat.parametricRimLiftFactor = 0;
  mat.emissiveMap = map;
  mat.emissive.setHex(r.emissive).multiply(own);
  mat.emissiveIntensity = r.glow;
  mat.needsUpdate = true;
}

export function applyToon(vrm, look) {
  smoothFaceNormals(vrm);
  const byPart = recipes(look);
  const order = ['iris', 'lash', 'mouth', 'face', 'skin', 'hair'];
  const done = new Set();
  vrm.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    for (const mat of [obj.material].flat()) {
      if (!mat?.isMToonMaterial || done.has(mat)) continue;
      done.add(mat);
      // 描边那一层的材质名后面多了“(Outline)”，除了头发都对不上部位，一律用衣服的描边
      paint(mat, byPart[order.find((part) => look.parts[part].test(mat.name)) ?? 'cloth']);
    }
  });
  return createEyesThroughHair(vrm);
}

// 脸按球面来受光，鼻子和嘴边就不会有难看的小块阴影
function smoothFaceNormals(vrm) {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  vrm.scene.traverse((obj) => {
    if (!obj.isMesh || [obj.material].flat()[0]?.name !== 'face') return;
    const { position: pos, normal } = obj.geometry.attributes;
    box.setFromBufferAttribute(pos);
    const { min, max } = box;
    const center = new THREE.Vector3((min.x + max.x) / 2, min.y + (max.y - min.y) * 0.48, min.z + (max.z - min.z) * 0.25);
    for (let i = 0; i < pos.count; i++) {
      s.fromBufferAttribute(pos, i).sub(center);
      s.y *= 0.85;
      if (s.lengthSq() < 1e-8) continue;
      v.fromBufferAttribute(normal, i).lerp(s.normalize(), 0.82).normalize();
      normal.setXYZ(i, v.x, v.y, v.z);
    }
    normal.needsUpdate = true;
  });
}

// 动画里常见的画法：刘海挡住眼睛时，眼睛和眉毛还能淡淡地透出来。只在看得到正脸时才有
function createEyesThroughHair(vrm) {
  const found = [];
  vrm.scene.traverse((obj) => {
    if (obj.isMesh && /^(iris|lash|brow)$/.test(obj.material.name)) found.push(obj);
  });
  const overlays = found.map((obj) => {
    const isIris = obj.material.name === 'iris';
    const mat = new THREE.MeshBasicMaterial({
      map: obj.material.map,
      color: isIris ? 0xffffff : 0x1c2238,
      alphaTest: obj.material.alphaTest,
      transparent: true,
      depthFunc: THREE.GreaterDepth, // 只画被挡住的部分
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const overlay = obj.isSkinnedMesh ? new THREE.SkinnedMesh(obj.geometry, mat) : new THREE.Mesh(obj.geometry, mat);
    if (obj.isSkinnedMesh) overlay.bind(obj.skeleton, obj.bindMatrix);
    overlay.frustumCulled = false;
    overlay.renderOrder = isIris ? 25 : 26;
    overlay.position.copy(obj.position);
    overlay.quaternion.copy(obj.quaternion);
    overlay.scale.copy(obj.scale);
    overlay.morphTargetDictionary = obj.morphTargetDictionary;
    overlay.morphTargetInfluences = obj.morphTargetInfluences; // 眨眼跟着原来的走
    obj.parent.add(overlay);
    return { overlay, opacity: isIris ? 0.21 : 0.26 };
  });
  // facing 是角色朝向，at 是角色位置，eye 是镜头位置
  return function update(facing, at, eye) {
    const dx = eye.x - at.x;
    const dz = eye.z - at.z;
    const front = (-Math.sin(facing) * dx - Math.cos(facing) * dz) / (Math.hypot(dx, dz) || 1);
    const fade = Math.min(1, Math.max(0, (front - 0.35) / 0.35));
    for (const { overlay, opacity } of overlays) {
      overlay.visible = fade > 0.01;
      overlay.material.opacity = opacity * fade;
    }
  };
}
