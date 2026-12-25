// 圆形展馆。模型和光影由 blender/build_rotunda.py 生成，尺寸要和那边一致。
// 光影提前算好存成贴图，这里只负责读贴图、加地面倒影、天空、水面和会动的展品，所以不需要实时阴影。
import * as THREE from 'three';
import { loadTexture } from './textures.js';
import { LIGHT_PARTS, lightMapUrl, localUrl } from './hall-files.js';
import {
  createSign,
  createChipLabel,
  createPlayerScreen,
  createPlayBadge,
  createPlanScreen,
  createGuardScreen,
  createWorkScreen,
  createListScreen,
  createPanel,
  createDialerDigits,
  createDialerArt,
  createScopeGrid,
  createScopeWaves,
  createRuneBand,
  createBoardArt,
  createChipMark,
  createNoiseTexture,
  GUARD_LINES,
} from './hall-art.js';
import { createPoolWater } from './pool-water.js';

const R = 13;
const BAY = Math.PI / 5;
const NICHE_D = 16.3;
const POOL_R = 3.45;
const LIGHT_MAX = 5; // 光影图的亮度上限，和 blender/encode_lightmaps.py 一致
const PROBE = new THREE.Vector3(0, 2.6, 0);

// 四个展台各放一类作品，类名写在 content.js 的 GROUPS 里。bay 是第几个开间：0 是正北大窗，正数向东。
// works 是台上的作品（键和 content.js 的 EXHIBITS 一致）：[横向位置, 可点区域的宽、高, 点开时镜头往哪边偏]；没有位置的只上大屏
export const BOOTHS = {
  course: { bay: -2, screen: { s: 0, y: 2.98, w: 3.4, h: 1.913 }, works: { dialer: [-1.05, 1.7, 2, -0.3], generator: [1.05, 1.7, 2, 0.3] } },
  contest: { bay: -1, screen: { s: 0, y: 2.98, w: 3.4, h: 1.913 }, works: { player: [0, 2.3, 2, 0] } },
  site: { bay: 1, screen: { s: 0.52, y: 2.98, w: 2.9, h: 1.631 }, works: { hall: [0.75, 2.1, 2, 0.15], guard: [-1.45, 1.1, 3.6, -0.2], yours: [null, 0, 0, 0.15] } },
  game: { bay: 2, screen: { s: 0, y: 2.98, w: 3.4, h: 1.913 }, works: { stars: [-1.05, 1.7, 2.2, -0.3], companion: [1.05, 1.7, 2, 0.3] } },
};
const boothOf = (key) => Object.values(BOOTHS).find((b) => key in b.works);
// 竞赛展台两边的奖杯和奖牌，点了看播放器的说明：[横向位置, 宽, 高]
const TROPHIES = [[-1.68, 0.8, 2], [1.67, 0.9, 1.5]];
const WORK_HOLD = 8; // 大屏每件作品放几秒
const WORK_FADE = 0.3;
// 四扇侧窗前各挂一块展板，内容也在 content.js 里
export const WINDOW_BAY = { light: -3, load: 3, walk: -4, figure: 4 };
const WINDOW_PANEL = { y: 2.55, w: 3.2, h: 3, d: 13.35 };
export const SPAWN = new THREE.Vector3(0, 0, 8.6);

// 开间里的局部坐标：s 横向（面朝展品时向右），y 高度，d 离馆中心的距离
function local(k, s, y, d) {
  const t = k * BAY;
  return new THREE.Vector3(d * Math.sin(t) + s * Math.cos(t), y, -d * Math.cos(t) + s * Math.sin(t));
}

// ---------------------------------------------------------------- 着色
const ENV_GLSL = /* glsl */ `
uniform samplerCube uEnvNight, uEnvDay;
uniform float uMix;
// 倒影按馆的真实形状找交点：先看圆墙，再看穹顶，倒影才会落在对的位置
vec3 roomDir(vec3 p, vec3 r) {
  float a = max(dot(r.xz, r.xz), 1e-5), b = dot(p.xz, r.xz), c = dot(p.xz, p.xz) - 169.0;
  float t = (-b + sqrt(max(b * b - a * c, 0.0))) / a;
  if (p.y + r.y * t > 9.2) {
    vec3 q = (p - vec3(0.0, 9.2, 0.0)) / vec3(12.7, 6.8, 12.7), s = r / vec3(12.7, 6.8, 12.7);
    float A = dot(s, s), B = dot(q, s), C = dot(q, q) - 1.0;
    t = (-B + sqrt(max(B * B - A * C, 0.0))) / A;
  }
  return p + r * t - vec3(${PROBE.x.toFixed(1)}, ${PROBE.y.toFixed(1)}, ${PROBE.z.toFixed(1)});
}
vec3 envAt(vec3 dir, float lod) {
  if (uMix < 0.001) return textureLod(uEnvNight, dir, lod).rgb;
  if (uMix > 0.999) return textureLod(uEnvDay, dir, lod).rgb;
  return mix(textureLod(uEnvNight, dir, lod).rgb, textureLod(uEnvDay, dir, lod).rgb, uMix);
}
`;

const VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN, vP;
void main() {
  vUv = uv;
  vN = mat3(modelMatrix) * normal;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const HALL_FRAG = /* glsl */ `
uniform sampler2D uLmNight, uLmDay, uNoise;
uniform vec3 uColor, uFlat, uEmit;
uniform float uF0, uLod, uVein, uReflect;
varying vec2 vUv;
varying vec3 vN, vP;
${ENV_GLSL}
vec3 decode(vec3 c) { return pow(c, vec3(2.2)) * ${LIGHT_MAX.toFixed(1)}; }
#ifdef BLOCK
// 方块小屋的像素纹：每个方块一边 8 个像素，离得远、像素小到看不清时自动淡掉，免得闪
float blockHash(vec3 p) { return fract(sin(dot(p, vec3(12.99, 78.23, 37.72))) * 43758.55); }
vec3 blockTint(vec3 base, vec3 N) {
  const vec2 dir = vec2(${Math.cos(2 * BAY).toFixed(6)}, ${Math.sin(2 * BAY).toFixed(6)});
  vec3 q = vec3(dot(vP.xz, dir) - 1.05, vP.y - 0.955, dir.y * vP.x - dir.x * vP.z - 14.45) / 0.105;
  vec3 n = vec3(dot(N.xz, dir), N.y, dir.y * N.x - dir.x * N.z);
  if (q.z < -2.5 && q.y > 1.02) return base; // 门口的小人
  vec3 cell = floor((q - n * 0.02) * 8.0);
  float keep = clamp(1.6 - 9.0 * max(fwidth(q.x), max(fwidth(q.y), fwidth(q.z))), 0.0, 1.0);
  float k = 0.74 + 0.52 * blockHash(cell);
  vec3 inside = mod(cell, 8.0);
  #if BLOCK == 1
    k *= 0.86 + 0.28 * blockHash(floor(cell / 3.0) + 7.0);
  #elif BLOCK == 2
    float row = abs(n.y) > 0.7 ? inside.z : inside.y;
    k = (0.86 + 0.22 * blockHash(cell * vec3(0.0, 1.0, 1.0) + floor(cell.x / 4.0))) * (mod(row, 4.0) < 1.0 ? 0.72 : 1.0);
  #elif BLOCK == 3
    if (n.y < 0.5 && inside.y < 5.0 + step(0.5, blockHash(cell.xxz + cell.z))) base = vec3(0.198, 0.102, 0.048);
  #endif
  return base * mix(1.0, k, keep);
}
#endif
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vP);
  #ifdef BAKED
    vec3 lm = mix(decode(texture2D(uLmNight, vUv).rgb), decode(texture2D(uLmDay, vUv).rgb), uMix);
    lm = mix(vec3(dot(lm, vec3(0.2126, 0.7152, 0.0722))), lm, 0.74); // 灯光颜色收一点，不然墙会发黄
  #else
    vec3 lm = uFlat * (0.75 + 0.45 * N.y);
  #endif
  vec3 base = uColor;
  if (uVein > 0.0) {
    vec2 q = abs(N.y) > 0.7 ? vP.xz * 0.13 : vec2(atan(vP.x, vP.z) * 1.7, vP.y * 0.13);
    vec2 warp = texture2D(uNoise, q * 0.7).rb - 0.5;
    float vein = texture2D(uNoise, q + warp * 0.35).g;
    float cloud = texture2D(uNoise, q * 0.45 + 0.3).r;
    base *= 1.0 - uVein * (0.55 * vein + 0.30 * (cloud - 0.45));
  }
  #ifdef BLOCK
    base = blockTint(base, N);
  #endif
  float ndv = max(dot(N, V), 0.0);
  float fres = uF0 + (1.0 - uF0) * pow(1.0 - ndv, 5.0);
  float lit = clamp(dot(lm, vec3(0.333)) * 2.2 + 0.25, 0.0, 1.0); // 暗角里不反光
  #ifdef METAL
    vec3 env = envAt(roomDir(vP, reflect(-V, N)), uLod);
    vec3 col = base * (lm * mix(1.0, 0.38, uReflect) + env * 1.25 * lit * uReflect);
  #else
    vec3 col = base * lm;
    if (uReflect > 0.0 && uF0 > 0.0) col = mix(col, envAt(roomDir(vP, reflect(-V, N)), uLod), fres * lit * uReflect);
  #endif
  gl_FragColor = vec4(col + uEmit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform sampler2D uNoise;
varying vec2 vUv;
varying vec3 vN, vP;
${ENV_GLSL}
void main() {
  vec2 p = vP.xz;
  float r = length(p);
  vec2 g = (texture2D(uNoise, p * 0.11 + uTime * vec2(0.012, 0.009)).rb - 0.5) + (texture2D(uNoise, p.yx * 0.19 - uTime * vec2(0.015, 0.011)).rb - 0.5);
  float ripple = cos(r * 11.0 - uTime * 2.4) * exp(-r * 0.75) * 0.16;
  vec3 N = normalize(vec3(g.x * 0.22 + p.x / max(r, 0.05) * ripple, 1.0, g.y * 0.22 + p.y / max(r, 0.05) * ripple));
  vec3 V = normalize(cameraPosition - vP);
  float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 deep = mix(vec3(0.010, 0.060, 0.115), vec3(0.055, 0.30, 0.40), uMix);
  float rim = smoothstep(1.8, 3.1, r);
  vec3 glow = mix(vec3(0.05, 0.34, 0.55), vec3(0.06, 0.16, 0.18), uMix) * rim * (0.8 + 1.4 * (texture2D(uNoise, p * 0.32 + g * 0.3 + uTime * 0.02).g));
  vec3 env = envAt(roomDir(vP, reflect(-V, N)), 0.8);
  gl_FragColor = vec4(mix(deep + glow, env, clamp(fres * 1.2 + 0.05, 0.0, 1.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const SKY_FRAG = /* glsl */ `
uniform float uTime, uMix;
uniform sampler2D uNoise;
varying vec3 vP;
float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 d = normalize(vP);
  float h = d.y;
  vec2 q = vec2(atan(d.x, -d.z), h);
  // 云：越靠近海平线越扁
  vec2 cq = vec2(q.x * 0.55 + uTime * 0.0012, h * 2.1);
  float n = texture2D(uNoise, cq).r * 0.62 + texture2D(uNoise, cq * 2.7 + 0.37).r * 0.38;
  float cloud = smoothstep(0.50, 0.64, n - max(h - 0.16, 0.0) * 0.55) * smoothstep(0.0, 0.05, h);

  vec3 night = mix(vec3(0.115, 0.135, 0.30), vec3(0.020, 0.042, 0.135), smoothstep(0.0, 0.42, h));
  night = mix(night, vec3(0.40, 0.26, 0.38), exp(-abs(h) * 16.0) * 0.55);
  vec3 moonDir = normalize(vec3(0.052, 0.098, -1.0));
  float m = acos(clamp(dot(d, moonDir), -1.0, 1.0));
  vec3 cell = floor(d * 150.0);
  float star = step(0.9965, hash(cell)) * smoothstep(0.03, 0.25, h) * (0.6 + 0.4 * sin(uTime * 1.7 + hash(cell + 3.0) * 40.0));
  night += vec3(0.85, 0.92, 1.0) * star * (1.0 - cloud);
  night = mix(night, vec3(0.20, 0.24, 0.46) + vec3(0.35, 0.33, 0.36) * exp(-m * 9.0), cloud * 0.75);
  night += vec3(0.42, 0.50, 0.72) * exp(-m * 14.0) * 0.55;
  night = mix(night, vec3(2.3, 2.15, 1.75), smoothstep(0.0245, 0.0225, m) * (1.0 - cloud * 0.5));

  vec3 day = mix(vec3(0.80, 0.90, 0.98), vec3(0.17, 0.45, 0.90), smoothstep(0.0, 0.5, h));
  day = mix(day, vec3(1.08, 1.05, 1.0), cloud * 0.88);

  if (h < 0.0) { // 海面
    float wave = texture2D(uNoise, vec2(q.x * 7.0, 0.35 / (0.012 - h)) + uTime * 0.010).r;
    float glit = exp(-pow((q.x - 0.052) / (0.016 - h * 0.35), 2.0));
    vec3 sn = mix(vec3(0.085, 0.13, 0.26), vec3(0.012, 0.035, 0.085), smoothstep(0.0, 0.22, -h));
    sn += vec3(1.2, 1.1, 0.85) * glit * smoothstep(0.52, 0.74, wave) * 0.9;
    vec3 sd = mix(vec3(0.42, 0.68, 0.84), vec3(0.05, 0.27, 0.46), smoothstep(0.0, 0.25, -h)) * (0.86 + 0.28 * wave);
    night = sn;
    day = sd;
  }
  gl_FragColor = vec4(mix(night, day, uMix), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const TUBE_FRAG = /* glsl */ `
uniform float uTime, uLevel;
uniform vec3 uTint;
varying vec2 vUv;
varying vec3 vN, vP;
void main() {
  float rim = pow(1.0 - abs(dot(normalize(vN), normalize(cameraPosition - vP))), 2.0);
  float top = uLevel + 0.004 * sin(uTime * 3.0 + vUv.x * 18.85);
  float fill = smoothstep(top, top - 0.006, vUv.y);
  float surf = smoothstep(0.022, 0.0, abs(vUv.y - top));
  float bub = smoothstep(0.93, 1.0, sin(vUv.x * 37.7 + floor(vUv.y * 9.0) * 2.3) * sin((vUv.y * 9.0 - uTime * 0.9) * 6.283));
  vec3 col = mix(vec3(0.45, 0.62, 0.75) * rim * 0.5, uTint * (0.75 + rim * 0.9 + bub * 0.8), fill) + uTint * surf * 0.9;
  gl_FragColor = vec4(col, mix(0.10 + rim * 0.35, 0.92, fill));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// 星渊裂隙：两头尖的口子，里面是星空，边缘是发亮的冰刺
const RIFT_FRAG = /* glsl */ `
uniform float uTime;
uniform sampler2D uNoise;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.99, 78.23))) * 43758.55); }
void main() {
  vec2 p = vec2(vUv.x * 2.0 - 1.0, vUv.y * 2.0 - 1.0);
  float open = pow(max(1.0 - p.y * p.y / 0.88, 0.0), 0.72) * 0.40;
  float spike = abs(fract(p.y * 7.5 + sign(p.x) * 0.25) - 0.5) * 2.0;
  float n = texture2D(uNoise, vec2(p.x * 0.4, p.y * 0.5 - uTime * 0.03)).r - 0.5;
  float side = abs(p.x) - open - n * 0.10;
  float edge = exp(-abs(side) * 26.0) + 0.55 * smoothstep(0.17 * spike * open / 0.4, 0.0, side) * step(0.0, side);
  float halo = exp(-max(side, 0.0) * 6.5) * smoothstep(1.0, 0.55, abs(p.y)) * smoothstep(1.0, 0.6, abs(p.x));
  float inside = smoothstep(0.01, -0.03, side) * step(abs(p.y), 0.938);
  vec2 g = floor(p * vec2(34.0, 40.0) + vec2(0.0, uTime * 0.6));
  float star = step(0.975, hash(g)) * (0.5 + 0.5 * sin(uTime * 2.0 + hash(g + 3.0) * 40.0));
  vec3 deep = mix(vec3(0.010, 0.030, 0.10), vec3(0.05, 0.16, 0.36), smoothstep(0.35, 0.7, n + 0.5 + 0.2 * p.y));
  float pulse = 0.88 + 0.12 * sin(uTime * 1.6);
  edge *= smoothstep(1.0, 0.9, abs(p.y)) * pulse;
  vec3 col = deep * inside + vec3(0.8, 0.95, 1.0) * star * inside + vec3(0.72, 1.05, 1.35) * edge + vec3(0.10, 0.42, 0.85) * halo * (1.0 - inside) * pulse;
  float a = clamp(inside + edge + halo * 0.6, 0.0, 1.0);
  gl_FragColor = vec4(col / max(a, 0.001), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const srgb = (hex) => new THREE.Color(hex);
// 颜色、垂直反射率、倒影模糊程度、石纹强度；metal 表示金属
const MATERIALS = {
  Plaster: { color: '#e8e0d0' },
  Stone: { color: '#f3eee4', f0: 0.035, lod: 3.2, vein: 0.24 },
  Navy: { color: '#143a5e', f0: 0.04, lod: 3 },
  NavyDeep: { color: '#0c2540' },
  Gold: { color: '#ecca8c', metal: true, lod: 3.2 },
  FloorLight: { color: '#ebe5da', f0: 0.07, lod: 1.3, vein: 0.34 },
  FloorMid: { color: '#9db0c0', f0: 0.07, lod: 1.3, vein: 0.3 },
  FloorDark: { color: '#173c61', f0: 0.07, lod: 1.3, vein: 0.3 },
  FloorGold: { color: '#e9c480', metal: true, lod: 2.4 },
  Leaf: { color: '#3d7d53' },
  Cushion: { color: '#1f5788' },
  Pcb: { color: '#0f5a45', f0: 0.04, lod: 2 },
  Black: { color: '#14171c', f0: 0.05, lod: 2.4 },
  Silver: { color: '#c9d0d8', metal: true, lod: 2.4 },
  Paper: { color: '#f4f1ea' },
  Cobble: { color: '#8b8f94', block: 1 }, // block：方块小屋的像素纹，1 石头、2 木板、3 草方块、4 树叶
  CobbleDark: { color: '#686d73', block: 1 },
  Plank: { color: '#b98f57', block: 2 },
  PlankDark: { color: '#8f6a3b', block: 2 },
  Grass: { color: '#6f9f48', block: 3 },
  Dirt: { color: '#7b5a3e' },
  Ice: { color: '#bfe4f4', f0: 0.12, lod: 1.6, lamp: [0.3, 0.12] },
  Lamp: { color: '#ffd9a0', lamp: [2.6, 0.75] }, // 自发光：夜晚、白天
  Glow: { color: '#9fd8ff', lamp: [1.5, 1.2] },
};

export function createHall({ renderer, scene, exhibits, groups, lowPower = false }) {
  const root = new THREE.Group();
  root.name = 'HALL';
  scene.add(root);

  const noise = createNoiseTexture();
  const cubes = [0, 1].map(() => new THREE.WebGLCubeRenderTarget(lowPower ? 128 : 512, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  }));
  const shared = {
    uMix: { value: 0 },
    uTime: { value: 0 },
    uNoise: { value: noise },
    uEnvNight: { value: null },
    uEnvDay: { value: null },
    uReflect: { value: 0 }, // 拍倒影贴图时先关掉
    uFlat: { value: new THREE.Color(0.55, 0.47, 0.38) },
  };
  const flatNight = new THREE.Color(0.55, 0.47, 0.38);
  const flatDay = new THREE.Color(1.05, 1.0, 0.94);
  const lamps = [];

  function hallMaterial(name, maps, block = MATERIALS[name].block) {
    const m = MATERIALS[name];
    const mat = new THREE.ShaderMaterial({
      name,
      vertexShader: VERT,
      fragmentShader: HALL_FRAG,
      side: THREE.DoubleSide,
      defines: { ...(maps && { BAKED: 1 }), ...(m.metal && { METAL: 1 }), ...(block && { BLOCK: block }) },
      uniforms: {
        ...shared,
        uLmNight: { value: maps?.night ?? null },
        uLmDay: { value: maps?.day ?? null },
        uColor: { value: srgb(m.color) },
        uEmit: { value: new THREE.Color(0) },
        uF0: { value: m.f0 ?? 0 },
        uLod: { value: m.lod ?? 0 },
        uVein: { value: m.vein ?? 0 },
      },
    });
    if (m.lamp) lamps.push({ emit: mat.uniforms.uEmit.value, color: srgb(m.color), night: m.lamp[0], day: m.lamp[1] });
    return mat;
  }
  const shader = (fragmentShader, uniforms, opts) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms: { ...shared, ...uniforms }, ...opts });
  const add = (geo, mat, pos, parent = root) => {
    const mesh = new THREE.Mesh(geo, mat);
    if (pos) mesh.position.copy(pos);
    parent.add(mesh);
    return mesh;
  };

  // ---------------------------------------------------------------- 天空和水
  const sky = add(new THREE.SphereGeometry(120, 48, 32), shader(SKY_FRAG, {}, { side: THREE.BackSide, depthWrite: false }));
  sky.renderOrder = -10;
  const stillWater = add(new THREE.CircleGeometry(POOL_R - 0.5, 72).rotateX(-Math.PI / 2), shader(WATER_FRAG, {}), new THREE.Vector3(0, 0.36, 0));
  // 会动的水。拍倒影时还用原来那片不动的，显卡不支持时也退回原来那片
  const water = lowPower ? null : createPoolWater({ renderer, shared, envGlsl: ENV_GLSL });
  if (water) root.add(water.group);
  const showWater = (live) => {
    if (!water) return;
    water.group.visible = live;
    stillWater.visible = !live;
  };
  showWater(true);

  // ---------------------------------------------------------------- 中央：转动的金环和芯片
  const core = new THREE.Group();
  core.position.set(0, 1.62, 0);
  root.add(core);
  const goldFlat = hallMaterial('Gold');
  const rings = [0.98, 0.84, 0.70].map((r, i) => {
    const ring = add(new THREE.TorusGeometry(r, 0.022 - i * 0.003, 10, 96), goldFlat, null, core);
    ring.rotation.set(1.15 + i * 0.5, i * 0.8, 0);
    return ring;
  });
  const chip = new THREE.Group();
  core.add(chip);
  const chipFace = new THREE.MeshBasicMaterial({ map: createChipLabel() });
  const chipSide = hallMaterial('Black');
  add(new THREE.BoxGeometry(0.62, 0.62, 0.09), [chipSide, chipSide, chipSide, chipSide, chipFace, chipFace], null, chip);
  const pin = new THREE.BoxGeometry(0.028, 0.1, 0.02);
  const pins = new THREE.InstancedMesh(pin, new THREE.MeshBasicMaterial({ color: '#d9a94c' }), 36);
  const mtx = new THREE.Matrix4();
  for (let i = 0; i < 36; i++) {
    const side = Math.floor(i / 9);
    const o = -0.24 + (i % 9) * 0.06;
    mtx.makeRotationZ((side * Math.PI) / 2).multiply(new THREE.Matrix4().makeTranslation(o, 0.355, 0));
    pins.setMatrixAt(i, mtx);
  }
  chip.add(pins);

  // ---------------------------------------------------------------- 名牌、展板、可点区域
  const interactiveMeshes = [];
  const player = createPlayerScreen();
  const guard = createGuardScreen();
  const hitMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }); // 人站在里面也要点得到
  const windowMats = [];
  const pictures = []; // [图片地址, 画上去]，进了展厅再下
  const screenMaps = { player: player.texture, hall: createPlanScreen(), guard: guard.texture };
  function screenMap(key) {
    const { sign, title, panel, img, facts = [] } = exhibits[key];
    if (panel) return createListScreen(panel); // 没有配图的作品，写三行字
    const { texture, setPicture } = createWorkScreen({ name: sign, sub: title, facts });
    if (img) pictures.push([img, setPicture, texture]);
    return texture;
  }
  function addHit(k, s, y, d, size, key) {
    const hit = add(new THREE.BoxGeometry(...size), hitMat, local(k, s, y, d));
    hit.rotation.y = -k * BAY;
    if (key) nameHit(hit, key);
    interactiveMeshes.push(hit);
    return hit;
  }
  function nameHit(hit, key) {
    hit.userData.interactiveKey = key;
    hit.userData.interactiveLabel = exhibits[key].title;
  }

  // 每个展台：大屏轮流放台上的作品，点名牌、大屏和空处就是点正在放的那件，点台上的东西就是点那件东西
  const booths = Object.entries(BOOTHS).map(([name, { bay: k, screen, works }], i) => {
    const keys = Object.keys(works).filter((key) => exhibits[key]);
    for (const key of keys) screenMaps[key] ??= screenMap(key);
    const mat = new THREE.MeshBasicMaterial({ map: screenMaps[keys[0]] });
    add(new THREE.PlaneGeometry(screen.w, screen.h), mat, local(k, screen.s, screen.y, NICHE_D - 0.128)).rotation.y = -k * BAY;
    add(new THREE.PlaneGeometry(3.3, 0.567), new THREE.MeshBasicMaterial({ map: createSign(groups[name].name) }), local(k, 0, 6.82, R - 0.31)).rotation.y = -k * BAY;
    for (const key of keys) {
      const [s, w, h] = works[key];
      if (s !== null) addHit(k, s, h / 2, 14.45, [w, h, 1.2], key);
    }
    const follow = [addHit(k, 0, 2.95, 15.9, [4.6, 5.9, 0.8], keys[0]), addHit(k, 0, 6.82, 12.85, [3.5, 0.8, 0.3], keys[0])];
    return { keys, mat, follow, shown: 0, want: 0, fade: 0, next: 0, wait: WORK_HOLD + i * 1.9, pinned: false };
  });
  if (exhibits.player) for (const [s, w, h] of TROPHIES) addHit(BOOTHS.contest.bay, s, h / 2, 14.75, [w, h, 0.9], 'player');

  // 点开哪件就把哪件固定在大屏上；传 null 表示说明卡片关了，接着轮换
  function setWork(key) {
    for (const b of booths) {
      const i = b.keys.indexOf(key);
      b.pinned = i >= 0;
      b.next = 0;
      if (i >= 0) b.want = i;
    }
  }
  function updateBooth(b, now, dt) {
    if (b.keys.length < 2) return;
    if (!b.next) b.next = now + b.wait;
    if (!b.pinned && b.want === b.shown && now > b.next) {
      b.want = (b.shown + 1) % b.keys.length;
      b.wait = WORK_HOLD;
      b.next = now + WORK_HOLD;
    }
    if (b.want !== b.shown) { // 先暗下去，换好再亮起来
      b.fade += dt / WORK_FADE;
      if (b.fade >= 1) {
        b.fade = 1;
        b.shown = b.want;
        b.mat.map = screenMaps[b.keys[b.shown]];
        for (const hit of b.follow) nameHit(hit, b.keys[b.shown]);
      }
    } else if (b.fade > 0) b.fade = Math.max(0, b.fade - dt / WORK_FADE);
    else return;
    b.mat.color.setScalar(1 - b.fade);
  }

  async function loadPictures() {
    for (const [src, draw, texture] of pictures.splice(0)) {
      const image = new Image();
      image.src = localUrl(src);
      try {
        await image.decode();
        draw(image);
        renderer.initTexture(texture); // 趁没人看先传给显卡，换到这一屏时不卡
      } catch { /* 图没下成就只留文字 */ }
    }
  }

  for (const [key, k] of Object.entries(WINDOW_BAY)) {
    if (!exhibits[key]) continue;
    const { y, w, h, d } = WINDOW_PANEL;
    const paper = key === 'load' || key === 'walk'; // 米色底和深蓝底错开放
    const mat = new THREE.MeshBasicMaterial({ map: createPanel(exhibits[key].panel, paper ? 'paper' : 'navy') });
    windowMats.push({ mat, paper });
    const parts = [
      add(new THREE.PlaneGeometry(w, h), mat, local(k, 0, y, d - 0.05)),
      add(new THREE.BoxGeometry(w + 0.14, h + 0.14, 0.08), goldFlat, local(k, 0, y, d)),
      ...[-1.15, 1.15].map((s) => add(new THREE.CylinderGeometry(0.014, 0.014, 1.6, 8), goldFlat, local(k, s, y + h / 2 + 0.8, d))), // 吊杆，上端藏进窗拱
    ];
    for (const part of parts) part.rotation.y = -k * BAY;
    addHit(k, 0, y, d, [w + 0.2, h + 0.2, 0.3], key);
  }

  // 播放器大屏：平时放画出来的循环图。content.js 里给 player 写了 video，点开后就换成视频
  const DEMO_NOTES = { idle: '点一下，播放视频（有声音）', loading: '正在载入视频……', error: '视频没有载入，点一下重试' };
  const { bay: playerBay, screen: playerSpot } = BOOTHS.contest;
  const playerMat = booths.find((b) => b.keys.includes('player')).mat;
  const playBadge = add(
    new THREE.PlaneGeometry(0.6, 0.6),
    new THREE.MeshBasicMaterial({ map: createPlayBadge(), transparent: true, depthWrite: false }),
    local(playerBay, 0, playerSpot.y + 0.12, NICHE_D - 0.16)
  );
  playBadge.rotation.y = -playerBay * BAY;
  function setDemo(state, videoTexture) {
    const showVideo = state === 'playing' || state === 'paused';
    playerMat.map = showVideo ? videoTexture : player.texture;
    playBadge.visible = state !== 'playing' && state !== 'loading';
    player.setNote(DEMO_NOTES[state] ?? '');
  }
  if (exhibits.player?.video) setDemo('idle');
  else playBadge.visible = false;

  // 开发板：丝印贴在板面上，一排灯追着跑，数码管显示图片编号
  const tilt = THREE.MathUtils.degToRad(42);
  function tiltedGroup(k, s, y, d) { // 斜放的板子：原点在板子下沿正中，x 向右，y 沿板面向上，z 离开板面
    const group = new THREE.Group();
    group.position.copy(local(k, s, y, d));
    group.rotation.set(-tilt, -k * BAY, 0, 'YXZ');
    root.add(group);
    return group;
  }
  const boardGroup = tiltedGroup(playerBay, 0, 1.03, 13.98);
  add(new THREE.PlaneGeometry(1.62, 1), new THREE.MeshBasicMaterial({ map: createBoardArt(), transparent: true, depthWrite: false }), new THREE.Vector3(0, 0.5, 0.0275), boardGroup);
  add(new THREE.PlaneGeometry(0.28, 0.14), new THREE.MeshBasicMaterial({ map: createChipMark(), transparent: true, depthWrite: false }), new THREE.Vector3(0.05, 0.52, 0.0825), boardGroup);
  const leds = Array.from({ length: 8 }, (_, i) => {
    const mat = new THREE.MeshBasicMaterial({ color: 0x2c8a5c });
    add(new THREE.PlaneGeometry(0.026, 0.04), mat, new THREE.Vector3(-0.28 + i * 0.062, 0.09, 0.0468), boardGroup);
    return mat;
  });
  const digits = document.createElement('canvas');
  digits.width = 256;
  digits.height = 80;
  const digitTex = new THREE.CanvasTexture(digits);
  digitTex.colorSpace = THREE.SRGBColorSpace;
  add(new THREE.PlaneGeometry(0.39, 0.12), new THREE.MeshBasicMaterial({ map: digitTex }), new THREE.Vector3(0.47, 0.17, 0.104), boardGroup);
  let digitShown = -1;
  function drawDigits(n) {
    if (n === digitShown) return;
    digitShown = n;
    const c = digits.getContext('2d');
    c.fillStyle = '#120708';
    c.fillRect(0, 0, 256, 80);
    c.font = '700 62px Consolas, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(255,70,50,.13)';
    c.fillText('8888', 128, 44);
    c.fillStyle = '#ff5a3c';
    c.fillText(`P-0${n}`, 128, 44);
    digitTex.needsUpdate = true;
  }

  // 拨号机：三只数码管共用一张画布，一秒一位
  const dialer = tiltedGroup(BOOTHS.course.bay, -1.05, 1.0, 14.12);
  const dialDigits = createDialerDigits();
  const dialMat = new THREE.MeshBasicMaterial({ map: dialDigits.texture });
  add(new THREE.PlaneGeometry(1.32, 0.94), new THREE.MeshBasicMaterial({ map: createDialerArt(), transparent: true, depthWrite: false }), new THREE.Vector3(0, 0.47, 0.0275), dialer);
  [[-0.46, 0.74, 0.15, 0.206], [-0.24, 0.74, 0.15, 0.206], [0.45, 0.69, 0.22, 0.302]].forEach(([x, y, w, h], i) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const { uv } = geo.attributes;
    for (let j = 0; j < 4; j++) uv.setX(j, (uv.getX(j) + i) / 3);
    add(geo, dialMat, new THREE.Vector3(x, y, 0.1045), dialer);
  });

  // 函数发生器：示波器上轮流看 方波+三角波、正弦波+三角波，波形慢慢往左走
  const scopeAt = (off) => local(BOOTHS.course.bay, 0.88, 1.48, 14.334 - off);
  const scopeWaves = createScopeWaves();
  const waveMat = new THREE.MeshBasicMaterial({ map: scopeWaves[0], transparent: true, depthWrite: false });
  add(new THREE.PlaneGeometry(0.79, 0.52), new THREE.MeshBasicMaterial({ map: createScopeGrid() }), scopeAt(0)).rotation.y = -BOOTHS.course.bay * BAY;
  add(new THREE.PlaneGeometry(0.79, 0.52), waveMat, scopeAt(0.003)).rotation.y = -BOOTHS.course.bay * BAY;
  function updateScope(t) {
    waveMat.map = scopeWaves[Math.floor(t / 6) % 2];
    waveMat.map.offset.x = (t * 0.03) % 1;
  }

  // 星渊：裂隙和两圈符文环
  const rift = new THREE.Group();
  rift.position.copy(local(BOOTHS.game.bay, -1.05, 1.57, 14.45));
  rift.rotation.y = -BOOTHS.game.bay * BAY;
  root.add(rift);
  add(new THREE.PlaneGeometry(0.72, 0.86), shader(RIFT_FRAG, {}, { transparent: true, side: THREE.DoubleSide, depthWrite: false }), null, rift).renderOrder = 3;
  const runeMap = createRuneBand();
  const runes = [[0.43, 0.062, '#9fe6ff', 0.32, 0.16], [0.53, 0.05, '#b48cff', -0.42, -0.5]].map(([r, h, color, tiltX, tiltZ]) => {
    const map = runeMap.clone();
    map.repeat.x = 2;
    const holder = new THREE.Group();
    holder.rotation.set(tiltX, 0, tiltZ);
    rift.add(holder);
    const mat = new THREE.MeshBasicMaterial({ map, color, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
    const ring = add(new THREE.CylinderGeometry(r, r, h, 64, 1, true), mat, null, holder);
    ring.renderOrder = 4;
    return ring;
  });

  // 量柱
  const tubeU = { uLevel: { value: 0 }, uTint: { value: new THREE.Color() } };
  const TUBE_H = 2.29;
  const tube = add(new THREE.CylinderGeometry(0.215, 0.215, TUBE_H, 40, 1, true), shader(TUBE_FRAG, tubeU, { transparent: true, side: THREE.DoubleSide, depthWrite: false }), local(BOOTHS.site.bay, BOOTHS.site.works.guard[0], 1.13 + TUBE_H / 2, 14.6));
  tube.renderOrder = 3;
  const TINTS = ['#3fc7ba', '#f2ab3a', '#ea5443'].map(srgb);
  const guardState = { level: 0, stage: 0 };
  function updateGuard(t) {
    const T = t % 17; // 涨到第一条线停一下，再涨到第二条线停住，然后清空重来
    const [a, b] = GUARD_LINES;
    let level;
    let stage;
    if (T < 6) [level, stage] = [(T / 6) * a, 0];
    else if (T < 8.5) [level, stage] = [a, 1];
    else if (T < 12) [level, stage] = [a + ((T - 8.5) / 3.5) * (b - a), 1];
    else if (T < 15.5) [level, stage] = [b, 2];
    else [level, stage] = [b * (1 - (T - 15.5) / 1.5), 0];
    guardState.level = level;
    guardState.stage = stage;
    tubeU.uLevel.value = level;
    const pulse = T >= 6 && T < 8.5 ? 1 + 0.5 * Math.sin(T * 9) ** 2 : 1;
    tubeU.uTint.value.lerp(TINTS[stage].clone().multiplyScalar(pulse), 0.15);
  }

  // ---------------------------------------------------------------- 加载
  function applyMix(mix) {
    shared.uMix.value = mix;
    shared.uFlat.value.lerpColors(flatNight, flatDay, mix);
    for (const l of lamps) l.emit.copy(l.color).multiplyScalar(l.night + (l.day - l.night) * mix);
    // 白纸底的展板夜里压暗一点，免得刺眼
    for (const { mat, paper } of windowMats) mat.color.setScalar(paper ? 0.62 + 0.3 * mix : 1);
  }

  // 拍倒影贴图：0 夜晚，1 白天
  function captureReflections(time) {
    const cam = new THREE.CubeCamera(0.3, 200, cubes[0]);
    cam.position.copy(PROBE);
    scene.add(cam);
    const hidden = scene.children.filter((o) => o !== root && o !== cam && o.visible && !o.isLight);
    hidden.forEach((o) => { o.visible = false; });
    core.visible = false;
    showWater(false);
    const keep = shared.uMix.value;
    shared.uReflect.value = 0;
    applyMix(time);
    cam.renderTarget = cubes[time];
    cam.update(renderer, scene);
    scene.remove(cam);
    hidden.forEach((o) => { o.visible = true; });
    core.visible = true;
    showWater(true);
    (time ? shared.uEnvDay : shared.uEnvNight).value = cubes[time].texture;
    shared.uReflect.value = 1;
    applyMix(keep);
  }

  const baked = []; // [材质, 哪一部分]，白天的贴图下好后补上
  async function loadMaps(gltfLoader, time) {
    const maps = await Promise.all(LIGHT_PARTS.map(async (part) => {
      const t = await loadTexture(lightMapUrl(time, part), gltfLoader.manager);
      t.flipY = false;
      t.colorSpace = THREE.NoColorSpace;
      t.anisotropy = 8;
      return t;
    }));
    return Object.fromEntries(LIGHT_PARTS.map((part, i) => [part, maps[i]]));
  }

  // prepare 用来提前准备显卡程序。白天的贴图不在这里等，见 loadDay
  async function load(gltfLoader, prepare = async () => {}) {
    const [gltf, night] = await Promise.all([gltfLoader.loadAsync('/models/hall/hall.glb'), loadMaps(gltfLoader, 'night')]);
    const cache = {};
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      let part = o;
      while (part && !part.name.startsWith('HALL_')) part = part.parent;
      const group = part.name.match(/HALL_(floor|arch|props)/)[1];
      const name = o.material.name.replace(/^M_/, '');
      o.material.dispose();
      const key = `${group}/${name}`;
      if (!cache[key]) {
        cache[key] = hallMaterial(name, { night: night[group] }, key === 'props/Leaf' ? 4 : undefined);
        baked.push([cache[key], group]);
      }
      o.material = cache[key];
      o.matrixAutoUpdate = false;
      o.updateMatrix();
    });
    root.add(gltf.scene);
    applyMix(shared.uMix.value);
    await prepare();
    captureReflections(0);
  }

  async function loadDay(gltfLoader) {
    const day = await loadMaps(gltfLoader, 'day');
    for (const [mat, group] of baked) mat.uniforms.uLmDay.value = day[group];
    captureReflections(1);
  }

  let lastScreen = 0;
  let lastTime = 0;
  function update(elapsed) {
    if (!root.visible) return;
    const dt = Math.min(0.1, Math.max(0, elapsed - lastTime));
    lastTime = elapsed;
    for (const b of booths) updateBooth(b, elapsed, dt);
    updateScope(elapsed);
    runes.forEach((ring, i) => { ring.rotation.y = elapsed * (i ? -0.22 : 0.3); });
    shared.uTime.value = elapsed;
    rings.forEach((r, i) => {
      r.rotation.x += 0.0022 * (i + 1);
      r.rotation.y += 0.0031 * (3 - i);
    });
    chip.rotation.y = elapsed * 0.45;
    core.position.y = 1.62 + Math.sin(elapsed * 0.9) * 0.05;
    updateGuard(elapsed);
    if (elapsed - lastScreen > 0.1 || elapsed < lastScreen) {
      lastScreen = elapsed;
      if (playerMat.map === player.texture) player.update(elapsed);
      guard.update(guardState.level, guardState.stage);
      drawDigits((Math.floor(elapsed / 5) % 3) + 1);
      dialDigits.update(elapsed);
      const on = Math.floor(elapsed * 9) % 14;
      leds.forEach((m, i) => m.color.setHex(i === (on < 8 ? on : 14 - on) ? 0x9dffcb : 0x1d6a45));
    }
  }

  return { root, load, loadDay, loadPictures, update, applyMix, setDemo, setWork, interactiveMeshes, water };
}

// ---------------------------------------------------------------- 镜头
// 宽屏时展品偏左，右边留给说明卡片；竖屏时往后退，保证整块展板都在画面里
export const TALL_ASPECT = 1.15; // 宽高比不超过它就按竖屏摆，和 style.css 里的 23/20 是同一个数
// side：镜头再往右让几米，手机横屏时说明卡片占着右边三分之一，展品要靠左
export function exhibitView(key, fovDeg, aspect, side = 0) {
  const half = Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
  const wide = aspect > TALL_ASPECT;
  if (key in WINDOW_BAY) { // 窗前展板字多，站得更近；竖屏时让到上半屏
    const k = WINDOW_BAY[key];
    const { y, d } = WINDOW_PANEL;
    const dist = (wide ? Math.max(4.5, 7.7 / aspect) : Math.max(5.6, 3.6 / aspect)) / (2 * half);
    const eye = wide ? y : y - 0.12 * 2 * half * dist;
    return { pos: local(k, side, eye, d - dist), target: local(k, side, eye, d), azimuth: -k * BAY };
  }
  const { bay: k, works } = boothOf(key);
  const width = 4.9; // 竖屏要装下的宽度（米），台上东西摆得比屏幕宽
  const height = Math.max(8, width / aspect); // 竖屏要装下的高度：太矮的话展板上沿会出画面
  const dist = wide ? Math.max(5.5, 8.6 / (2 * half * aspect)) : Math.min(13, height / (2 * half));
  const shift = works[key][3] + side; // 点了哪件就往哪边偏一点
  // 竖屏的说明卡片在底部，镜头往下看，展品就到上半屏
  const targetY = wide ? 2.12 : 1.95 - 0.12 * 2 * half * (dist - 1.2);
  return { pos: local(k, shift, wide ? 2.35 : 2, NICHE_D - dist), target: local(k, shift, targetY, NICHE_D - 1.2), azimuth: -k * BAY };
}

// ---------------------------------------------------------------- 行走
const PLANTERS = [-4.5, -3.5, -2.5, 2.5, 3.5, 4.5].map((k) => [11.25 * Math.sin(k * BAY), -11.25 * Math.cos(k * BAY)]);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// 池沿：y 是高度，from 到 to 能站上去；人在地上或水里时，离池心 inner 到 outer 这一圈过不去，要跨
export const RIM = { y: 0.48, from: 2.86, to: 3.52, inner: 2.70, outer: POOL_R + 0.29 };
export function hallGround(x, z) {
  const r = Math.hypot(x, z);
  return r > RIM.from && r < RIM.to ? RIM.y : 0;
}

// y 是脚下的高度。水池里能走，只有正中间的金环挡着
export function isHallBlocked(x, z, y = 0) {
  const r = Math.hypot(x, z);
  if (r < RIM.outer) return r < 1.24 || (r > RIM.inner && y < RIM.y - 0.04);
  const th = Math.atan2(x, -z);
  const k = Math.round(th / BAY);
  const s = r * Math.sin(th - k * BAY);
  const d = r * Math.cos(th - k * BAY);
  if (r > 12.35) { // 只有展龛能往里走一步
    if (Math.abs(k) !== 1 && Math.abs(k) !== 2) return true;
    if (Math.abs(s) > 1.95 || d > 13.35) return true;
  }
  const c = (Math.floor(th / BAY) + 0.5) * BAY; // 最近的柱子
  if (Math.hypot(x - 12.35 * Math.sin(c), z + 12.35 * Math.cos(c)) < 0.85) return true;
  if (r > 9.05 && r < 10.25 && Math.min(Math.abs(wrap(th - 3.5 * BAY)), Math.abs(wrap(th + 3.5 * BAY))) < 0.37) return true;
  return PLANTERS.some(([px, pz]) => Math.hypot(x - px, z - pz) < 0.68);
}

// 斜着碰到池沿时顺着池边走，不会顶在原地
export function slideAroundPool(pos, dirX, dirZ, step) {
  const r = Math.hypot(pos.x, pos.z);
  if (r > POOL_R + 0.9) return;
  const side = dirZ * pos.x - dirX * pos.z >= 0 ? 1 : -1;
  const x = pos.x - (side * pos.z * step) / r;
  const z = pos.z + (side * pos.x * step) / r;
  if (!isHallBlocked(x, z)) {
    pos.x = x;
    pos.z = z;
  }
}

// 跟随镜头不穿墙，也不钻进柱子
export function clampHallCamera(p) {
  const r = Math.hypot(p.x, p.z);
  if (r > 12.2) {
    p.x *= 12.2 / r;
    p.z *= 12.2 / r;
  }
  const c = (Math.floor(Math.atan2(p.x, -p.z) / BAY) + 0.5) * BAY;
  const cx = 12.35 * Math.sin(c);
  const cz = -12.35 * Math.cos(c);
  const gap = Math.hypot(p.x - cx, p.z - cz);
  if (gap < 0.8) {
    p.x = cx + ((p.x - cx) / gap) * 0.8;
    p.z = cz + ((p.z - cz) / gap) * 0.8;
    const out = Math.hypot(p.x, p.z);
    if (out > 12.2) {
      p.x *= 12.2 / out;
      p.z *= 12.2 / out;
    }
  }
  p.y = Math.max(Math.hypot(p.x, p.z) < 3.6 ? 0.66 : 0.35, Math.min(7.2, p.y)); // 在水池上方时不钻进水里
}
