// 中央水池的水：一张记着水面高低的网，腿走到哪推到哪，波碰到池壁会弹回来。
// 三步：先算波，再算坡度和池底光斑，最后画水面。水面下的池底是在水面着色里直接算的，腿是从已经画好的画面里取的。
import * as THREE from 'three';
import { createFlip, SPAN, BED, GAP } from './pool-flip.js';

export const WATER_Y = 0.36; // 平静时的水面高，池底在 0
export const POOL_IN = 2.92; // 池沿内侧半径，和 blender/build_rotunda.py 一致
const HALF = 3.0; // 算波的方形范围，从中心往外几米
const GRAVITY = 9.81;
const LIMBS = 6; // 两边各三段：大腿、小腿、脚
const HITS = 12; // 一帧最多几处水珠落回水面
const DROPS = 640;
const PRINTS = 48;
const NET = 112; // 水面网一边多少格

const QUAD_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// 腿占掉的水：上一帧的位置补回来，这一帧的位置挖掉，前面自然鼓起、后面凹下去
const PUSH_FRAG = /* glsl */ `
uniform sampler2D uState;
uniform vec4 uA0[${LIMBS}], uB0[${LIMBS}], uA1[${LIMBS}], uB1[${LIMBS}]; // xyz 位置，w 半径
uniform vec4 uHit[${HITS}]; // xz 位置，z 半径，w 往下压多少
uniform float uFoam[${HITS}];
uniform float uLimbFoam[${LIMBS}];
uniform float uPush;
uniform sampler2D uMean;
uniform float uRefill; // 这一帧补回去几成
uniform sampler2D uFlip;
uniform vec4 uFlipAt; // 腿边那块粒子水：最小角 xz，z 信几分，w 这一帧多长
varying vec2 vUv;
vec4 soft(vec2 uv) { // 三次样条取样，格子粗也不起棱
  vec2 n = vec2(textureSize(uFlip, 0)), q = uv * n - 0.5, i = floor(q), f = q - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, a = (i - 0.5 + w1 / g0) / n, b = (i + 1.5 + w3 / g1) / n;
  return (texture2D(uFlip, a) * g0.x + texture2D(uFlip, vec2(b.x, a.y)) * g1.x) * g0.y + (texture2D(uFlip, vec2(a.x, b.y)) * g0.x + texture2D(uFlip, b) * g1.x) * g1.y;
}
float column(vec2 p, vec4 a, vec4 b) {
  float lo = min(a.y, b.y), hi = max(a.y, b.y);
  if (lo > ${WATER_Y} || a.w <= 0.0) return 0.0;
  if (hi > ${WATER_Y}) { // 只算水面以下那一截
    float t = (${WATER_Y} - a.y) / (b.y - a.y);
    vec4 c = mix(a, b, t);
    if (a.y > b.y) a = c; else b = c;
  }
  vec2 d = b.xz - a.xz;
  float L2 = dot(d, d), L = sqrt(L2);
  float t = L2 > 1e-6 ? clamp(dot(p - a.xz, d) / L2, 0.0, 1.0) : 0.5;
  float r = mix(a.w, b.w, t);
  float len = length(b.xyz - a.xyz);
  float tall = 3.1416 * r * len / (2.0 * L + 3.1416 * r);
  return tall * smoothstep(r * 1.7, r * 0.35, distance(p, a.xz + d * t));
}
void main() {
  vec4 s = texture2D(uState, vUv);
  vec2 p = (vUv * 2.0 - 1.0) * ${HALF.toFixed(1)};
  float dh = 0.0, foam = 0.0;
  for (int i = 0; i < ${LIMBS}; i++) {
    float was = column(p, uA0[i], uB0[i]), now = column(p, uA1[i], uB1[i]);
    dh += was - now;
    foam += uLimbFoam[i] * smoothstep(0.0, 0.06, was) * smoothstep(0.10, 0.0, now);
  }
  s.r += clamp(dh * uPush, -0.035, 0.035);
  for (int i = 0; i < ${HITS}; i++) {
    float q = dot(p - uHit[i].xy, p - uHit[i].xy) / max(uHit[i].z * uHit[i].z, 1e-6);
    s.r -= uHit[i].w * (1.0 - q) * exp(-q); // 中间压下去，边上堆起来，水不多不少
    foam += uFoam[i] * exp(-q * 0.8);
  }
  vec2 q = (p - uFlipAt.xy) / ${SPAN};
  if (uFlipAt.z > 0.0 && q.x > 0.0 && q.y > 0.0 && q.x < 1.0 && q.y < 1.0) {
    vec4 w = soft(q);
    float k = w.z * uFlipAt.z * (1.0 - exp(-uFlipAt.w * 45.0));
    s.r = mix(s.r, w.x, k); s.g = mix(s.g, w.y, k * 0.7);
  }
  s.r -= clamp(texture2D(uMean, vec2(0.5)).r, -0.03, 0.03) * uRefill;
  s.b = min(s.b + foam, 1.0);
  gl_FragColor = s;
}`;

// 整池水面平均高了还是低了：粒子水只把压低的浪尖交回来，跑久了整池会越来越浅，量出来在推水那一步补回去
const MEAN_FRAG = /* glsl */ `
uniform sampler2D uState;
void main() {
  float sum = 0.0, n = 0.0;
  for (int y = 0; y < 24; y++) for (int x = 0; x < 24; x++) {
    vec2 uv = (vec2(x, y) + 0.5) / 24.0, p = (uv * 2.0 - 1.0) * ${HALF.toFixed(1)};
    if (dot(p, p) < ${((POOL_IN - 0.1) ** 2).toFixed(3)}) { sum += texture2D(uState, uv).r; n += 1.0; }
  }
  gl_FragColor = vec4(sum / n, 0.0, 0.0, 1.0);
}`;

// 往前推一步。邻居的权重是照真水的规律配的：长波跑得快，碎波跑得慢，所以涟漪会自己散成好几圈
const STEP_FRAG = /* glsl */ `
uniform sampler2D uState;
uniform float uDt;
const int N = SIZE;
const float CELL = ${(HALF * 2).toFixed(1)} / float(SIZE);
bool inside(ivec2 c) { vec2 p = (vec2(c) + 0.5) * CELL - ${HALF.toFixed(1)}; return dot(p, p) < ${(POOL_IN * POOL_IN).toFixed(4)}; }
float at(ivec2 c, float own) { return inside(c) ? texelFetch(uState, c, 0).r : own; } // 池壁外面当成和自己一样高，波就弹回来
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  if (!inside(c)) { gl_FragColor = vec4(0.0); return; }
  vec4 s = texelFetch(uState, c, 0);
  float h = s.r, f = 0.0, near = 0.0, v4 = 0.0, b4 = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 d = i == 0 ? ivec2(1, 0) : i == 1 ? ivec2(-1, 0) : i == 2 ? ivec2(0, 1) : ivec2(0, -1);
    ivec2 e = ivec2(d.x + d.y, d.y - d.x), g = ivec2(2 * d.x + d.y, 2 * d.y - d.x), m = ivec2(2 * d.x - d.y, 2 * d.y + d.x);
    float n = at(c + d, h);
    near += n;
    f += W_A * (n - h) + W_B * (at(c + e, h) - h) + W_C * (at(c + g, h) + at(c + m, h) - 2.0 * h) + W_D * (at(c + 3 * e, h) - h) + W_E * (at(c + 7 * d, h) - h);
    vec4 q = inside(c + d) ? texelFetch(uState, c + d, 0) : s;
    v4 += q.g; b4 += q.b;
  }
  float v = s.g + f * uDt;
  v += (v4 * 0.25 - s.g) * min(uDt * 5.0, 0.5); // 水的黏性：碎波先没
  v *= exp(-uDt * 0.42);
  h = (h + v * uDt) * exp(-uDt * 0.06);
  float steep = max(near * 0.25 - s.r, 0.0);
  float foam = mix(s.b, b4 * 0.25, min(uDt * 2.2, 0.3)) * exp(-uDt * 1.15);
  gl_FragColor = vec4(clamp(h, -0.13, 0.17), clamp(v, -3.0, 3.0), foam, steep);
}`;

// 坡度、总高度、泡沫。平时那点微微的晃动也加在这里，光斑才会跟着动
const SURF_FRAG = /* glsl */ `
uniform sampler2D uState;
uniform float uTime;
varying vec2 vUv;
const float CELL = ${(HALF * 2).toFixed(1)} / float(SIZE);
void wave(vec2 p, vec2 d, float len, float amp, float ph, inout vec3 o) {
  float k = 6.2832 / len, w = sqrt(${GRAVITY} * k * tanh(k * ${WATER_Y}));
  float a = dot(p, d) * k - w * uTime * 0.7 + ph;
  o += vec3(d * (cos(a) * amp * k), sin(a) * amp);
}
void main() {
  vec2 e = vec2(1.0 / float(SIZE), 0.0);
  vec2 p = (vUv * 2.0 - 1.0) * ${HALF.toFixed(1)};
  vec4 s = texture2D(uState, vUv);
  vec4 l = texture2D(uState, vUv - e.xy), r = texture2D(uState, vUv + e.xy), b = texture2D(uState, vUv - e.yx), t = texture2D(uState, vUv + e.yx);
  float edge = smoothstep(${POOL_IN.toFixed(2)}, ${(POOL_IN - 0.09).toFixed(2)}, length(p));
  vec2 g = vec2(r.r - l.r, t.r - b.r) / (2.0 * CELL) * edge;
  vec3 o = vec3(0.0);
  vec2 q = p + 0.05 * sin(p.yx * 3.1 + uTime * 0.4);
  wave(q, vec2(0.80, 0.60), 0.83, 0.0016, 0.0, o);
  wave(q, vec2(-0.45, 0.893), 0.61, 0.0013, 1.7, o);
  wave(q, vec2(0.28, -0.96), 0.44, 0.0010, 4.1, o);
  wave(q, vec2(-0.93, -0.367), 0.31, 0.0007, 2.6, o);
  wave(q, vec2(0.97, -0.243), 0.23, 0.00045, 0.9, o);
  wave(q, vec2(-0.6, 0.8), 0.17, 0.0003, 5.2, o);
  gl_FragColor = vec4(g + o.xy, s.r + o.z, s.b);
}`;

// 池底光斑：一张细网当成一束束光，过水面折一下落到池底，挤在一起的地方就亮
const CAUS_VERT = /* glsl */ `
uniform sampler2D uSurf;
varying float vSqueeze;
void main() {
  vec2 uv = position.xy * 0.5 + 0.5, e = vec2(1.3 / float(SIZE), 0.0);
  vec4 s = textureLod(uSurf, uv, 0.0);
  float deep = 0.25 * ${WATER_Y} * 2.6; // 池子浅，光聚不拢，把水当成深两倍多来算
  float w = 2.0 * e.x * ${(HALF * 2).toFixed(1)};
  vec2 dx = (textureLod(uSurf, uv + e.xy, 0.0).rg - textureLod(uSurf, uv - e.xy, 0.0).rg) / w * deep;
  vec2 dz = (textureLod(uSurf, uv + e.yx, 0.0).rg - textureLod(uSurf, uv - e.yx, 0.0).rg) / w * deep;
  vSqueeze = (1.0 - dx.x) * (1.0 - dz.y) - dx.y * dz.x; // 这一小片光落到池底以后面积变成几倍
  gl_Position = vec4(position.xy - s.rg * deep / ${HALF.toFixed(1)}, 0.0, 1.0);
}`;
const CAUS_FRAG = /* glsl */ `
varying float vSqueeze;
void main() { gl_FragColor = vec4(1.0 / max(abs(vSqueeze), 0.11), 0.0, 0.0, 1.0); }`;

const WATER_VERT = /* glsl */ `
uniform sampler2D uSurf;
varying vec3 vP;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  w.y += textureLod(uSurf, w.xz / ${(HALF * 2).toFixed(1)} + 0.5, 0.0).b;
  vP = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SEEN = (env) => /* glsl */ `
uniform float uTime, uShot, uNear, uFar;
uniform sampler2D uNoise, uSurf, uCaus, uShotColor;
uniform highp sampler2D uShotDepth;
uniform mat4 uVP;
uniform vec4 uBody; // 人在哪、多粗；w 是头顶高，0 表示没人
uniform vec4 uFeet[2]; // 脚下的影子
uniform vec4 uLegs; // 水里那两条腿在哪、多粗，比整个人细得多
${env}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 toUv(vec3 p, out float z) { vec4 c = uVP * vec4(p, 1.0); z = c.w; return c.xy / c.w * 0.5 + 0.5; }
float sceneZ(vec2 uv) { return uNear * uFar / (uFar - textureLod(uShotDepth, uv, 0.0).r * (uFar - uNear)); }
// 光线进出人身边那根圆柱的两个距离，碰不到就不用找，省得整片水面都算
bool nearBody(vec4 who, vec3 o, vec3 d, out float t0, out float t1) {
  vec2 q = o.xz - who.xz;
  float a = max(dot(d.xz, d.xz), 1e-6), b = dot(q, d.xz), c = dot(q, q) - who.y * who.y, k = b * b - a * c;
  if (who.w <= 0.0 || k <= 0.0) return false;
  k = sqrt(k);
  t0 = max((-b - k) / a, 0.0); t1 = (-b + k) / a;
  return t1 > t0;
}
// 沿着光线在已经画好的画面里找人：返回画面上的位置，w 是走了多远，找不到给 -1
// 画面上的位置沿光线是匀着变的，头尾各算一次，中间直接加，不用每步都乘矩阵
vec3 find(vec3 o, vec3 d, float t0, float t1, float thick, float N) {
  vec4 co = uVP * vec4(o, 1.0), cd = uVP * vec4(d, 0.0);
  vec3 A = vec3(co.xy * 0.5 + co.w * 0.5, co.w), B = vec3(cd.xy * 0.5 + cd.w * 0.5, cd.w);
  float dt = (t1 - t0) / N, t = t0 + dt * 0.5, last = t0;
  for (float i = 0.0; i < N; i += 1.0, last = t, t += dt) {
    vec3 c = A + B * t;
    float gap = c.z - sceneZ(c.xy / c.z);
    if (gap > 0.0 && gap < thick + dt) {
      float a = last, b = t;
      for (int k = 0; k < 4; k++) { float m = (a + b) * 0.5; c = A + B * m; if (c.z > sceneZ(c.xy / c.z)) b = m; else a = m; }
      c = A + B * b;
      vec2 uv = c.xy / c.z;
      return c.z - sceneZ(uv) < thick ? vec3(uv, b) : vec3(0.0, 0.0, -1.0);
    }
  }
  return vec3(0.0, 0.0, -1.0);
}
// 池底：浅色大砖，两圈深一点的腰线。砖太花会把水的形状盖住
vec3 tiles(vec3 q, float wall, vec2 wide) {
  float r = max(length(q.xz), 0.02), s = 0.24;
  vec2 g = wall > 0.5 ? vec2(atan(q.x, q.z) * ${POOL_IN.toFixed(2)}, q.y + 0.12) : q.xz;
  vec2 c = floor(g / s), f = (0.5 - abs(fract(g / s) - 0.5)) * s; // 离最近的砖缝多远
  float k = hash(c + wall * 31.0);
  vec3 base = vec3(0.50, 0.565, 0.58) * (0.90 + 0.14 * k) * (0.94 + 0.12 * texture2D(uNoise, q.xz * 0.9 + q.y).r);
  float line = 0.0, aa = max(wide.x, wide.y) * 1.2;
  if (wall < 0.5) {
    float d = min(abs(r - 2.60), abs(r - 1.42));
    float band = 1.0 - smoothstep(0.045, 0.045 + aa, d);
    base = mix(base, vec3(0.13, 0.29, 0.38) * (0.92 + 0.16 * k), band * 0.75);
  }
  vec2 l = (1.0 - smoothstep(vec2(0.0022), vec2(0.0022 + aa), f)) * clamp(0.0060 / aa, 0.0, 1.0);
  return mix(base, vec3(0.20, 0.26, 0.29), max(l.x, l.y) * 0.8);
}
// 站在水面上往水里看：落在池底还是池壁，那里有多亮。t 是在水里走了多远
vec3 poolSeen(vec3 P, vec3 D, float far, float ndv, out float t) {
  float tFloor = P.y / -D.y;
  float A = max(dot(D.xz, D.xz), 1e-6), B = dot(P.xz, D.xz), C = dot(P.xz, P.xz) - ${(POOL_IN * POOL_IN).toFixed(4)};
  float tWall = (-B + sqrt(max(B * B - A * C, 0.0))) / A;
  float wall = step(tWall, tFloor); t = min(tWall, tFloor);
  vec3 q = P + D * t;
  vec3 floorCol = tiles(q, wall, vec2(far * 0.0011 * (1.0 + 1.6 * (1.0 - ndv)), far * 0.0011));
  float r = length(q.xz);
  float caus = texture2D(uCaus, q.xz / ${(HALF * 2).toFixed(1)} + 0.5).r;
  if (caus > 1.0) caus = 1.0 + (caus - 1.0) / (1.0 + (caus - 1.0) * 0.30); // 太亮的压一压，不糊成白的
  float shade = (0.66 + 0.34 * smoothstep(${POOL_IN.toFixed(2)}, 2.45, r)) * mix(1.0, 0.75 + 0.7 * q.y, wall);
  for (int i = 0; i < 2; i++) shade *= 1.0 - uFeet[i].w * exp(-dot(q.xz - uFeet[i].xz, q.xz - uFeet[i].xz) / 0.022);
  vec3 lampRing = vec3(0.05, 0.42, 0.62) * (exp(-(${POOL_IN.toFixed(2)} - r) * 2.6) * 1.2 + 0.03); // 池边水下的蓝灯，晚上亮
  vec3 ambient = mix(vec3(0.17, 0.165, 0.175), vec3(0.66, 0.68, 0.68), uMix);
  vec3 beam = mix(vec3(0.40, 0.41, 0.43), vec3(0.98, 0.94, 0.84), uMix);
  vec3 light = ambient * shade + beam * (caus * 0.80 - 0.22) * mix(shade, 0.5, wall * 0.6) + lampRing * mix(1.0, 0.15, uMix) * (0.6 + 0.4 * caus);
  return floorCol * max(light, 0.03);
}
// 水的颜色：越厚越青
vec3 throughWater(vec3 c, float t) {
  vec3 keep = exp(-vec3(1.75, 0.34, 0.27) * t * 1.15);
  vec3 fog = mix(vec3(0.004, 0.040, 0.066), vec3(0.03, 0.25, 0.31), uMix);
  return c * keep + fog * (1.0 - keep.g) * 2.0;
}
`;

const WATER_FRAG = (env) => /* glsl */ `
varying vec3 vP;
${SEEN(env)}
void main() {
  vec2 suv = vP.xz / ${(HALF * 2).toFixed(1)} + 0.5;
  vec4 s = texture2D(uSurf, suv);
  float far = distance(cameraPosition, vP);
  vec2 g = s.rg;
  // 比算波的网还细的小皱纹，水动得厉害的地方才多
  float busy = clamp(length(g) * 2.2 + s.a * 1.2, 0.0, 1.0);
  vec2 fine = (texture2D(uNoise, vP.xz * 1.3 + uTime * vec2(0.05, 0.037)).rb - 0.5) + (texture2D(uNoise, vP.zx * 2.1 - uTime * vec2(0.06, 0.044)).rb - 0.5);
  g += fine * (0.012 + 0.05 * busy) * clamp(3.0 / far, 0.0, 1.0);
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 V = normalize(cameraPosition - vP);
  float ndv = max(dot(N, V), 0.02);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  // 往下看：折一下，算出落在池底还是池壁
  vec3 D = refract(-V, N, 0.7502);
  D.y = min(D.y, -0.12);
  float t;
  vec3 under = poolSeen(vP, D, far, ndv, t);

  // 腿在水里：沿折过的光线去已经画好的画面里找，所以过水面的地方会错开一截
  float t0, t1, meet = 0.0;
  if (uShot > 0.5 && nearBody(uLegs, vP, D, t0, t1) && t0 < t) {
    vec3 hit = find(vP, D, t0, min(t1, t), 0.16, 8.0);
    if (hit.z >= 0.0) {
      vec3 at = vP + D * hit.z;
      float c2 = texture2D(uCaus, at.xz / ${(HALF * 2).toFixed(1)} + 0.5).r;
      under = texture2D(uShotColor, hit.xy).rgb * (0.80 + 0.26 * c2);
      t = hit.z;
    }
  }
  under = throughWater(under, t);

  // 往上看：馆里的倒影，人的倒影也从画面里找
  vec3 Rr = reflect(-V, N);
  Rr.y = max(Rr.y, 0.02);
  Rr = normalize(Rr);
  vec3 env = envAt(roomDir(vP, Rr), 3.2 + 2.2 * busy);
  if (uShot > 0.5 && nearBody(uBody, vP, Rr, t0, t1)) {
    float top = (uBody.w - vP.y) / Rr.y;
    if (t0 < top) {
      vec3 hit = find(vP + vec3(0.0, 0.01, 0.0), Rr, t0, min(t1, top), 0.22, 11.0);
      if (hit.z >= 0.0) env = mix(env, texture2D(uShotColor, hit.xy).rgb, 0.92);
    }
  }
  vec3 col = mix(under, env, clamp(fres * mix(1.7, 1.25, uMix) + 0.035, 0.0, 1.0));

  // 泡沫：碎成一片一片的，不是一团白
  float cell = texture2D(uNoise, vP.xz * 2.6 + g * 0.12).r * 0.6 + texture2D(uNoise, vP.xz * 6.7 - g * 0.1).g * 0.4;
  float foam = smoothstep(0.62 - s.a * 0.55, 0.80 - s.a * 0.35, cell) * smoothstep(0.03, 0.30, s.a);
  // 贴着腿的一圈细白边
  if (uShot > 0.5 && uBody.w > 0.0 && distance(vP.xz, uBody.xz) < uBody.y) {
    float z; vec2 uv = toUv(vP, z);
    float gap = sceneZ(uv) - z;
    meet = smoothstep(0.045, 0.004, gap) * step(0.0, gap);
  }
  vec3 white = mix(vec3(0.34, 0.42, 0.52), vec3(0.95, 1.0, 1.0), uMix);
  col = mix(col, white, clamp(foam * 0.5 + meet * (0.08 + 0.22 * busy), 0.0, 0.85));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// 掀起来的水：粒子抹平成一片以后，在这里上色。能看穿到后面的池底、馆里和腿
const SHEET_VERT = /* glsl */ `
uniform vec4 uRect;
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(mix(uRect.xy, uRect.zw, uv), 0.0, 1.0); }`;
const SHEET_FRAG = (env) => /* glsl */ `
uniform sampler2D uSheet;
uniform mat4 uLensInv;
varying vec2 vUv;
${SEEN(env)}
void main() {
  vec4 s = texture2D(uSheet, vUv);
  float cover = smoothstep(0.30, 0.72, s.a);
  if (cover <= 0.0) discard;
  float depth = s.z / s.a;
  vec2 n2 = s.xy / s.a;
  vec4 ray = uLensInv * vec4(vUv * 2.0 - 1.0, 0.5, 1.0);
  mat3 toWorld = transpose(mat3(viewMatrix));
  vec3 P = toWorld * (ray.xyz / -ray.z * depth) + cameraPosition;
  vec3 N = normalize(toWorld * vec3(n2, sqrt(max(1.0 - dot(n2, n2), 0.0004)))), V = normalize(cameraPosition - P);
  float ndv = dot(N, V);
  if (ndv < 0.05) { N = normalize(N + V * (0.05 - ndv)); ndv = 0.05; }
  float r = length(P.xz), top = r < ${POOL_IN.toFixed(2)} ? ${WATER_Y} + texture2D(uSurf, P.xz / ${(HALF * 2).toFixed(1)} + 0.5).b : 0.48;
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 D = refract(-V, N, 0.7502), seen;
  D = normalize(mix(-V, D, 0.75)); // 薄薄一层水，进去弯一下出来又弯回一些
  float t0, t1, t = 0.0;
  bool got = false;
  if (uShot > 0.5 && nearBody(uBody, P, D, t0, t1)) {
    vec3 hit = find(P, D, max(t0, 0.015), min(t1, 1.2), 0.2, 13.0);
    if (hit.z >= 0.0) { seen = texture2D(uShotColor, hit.xy).rgb; got = true; }
  }
  if (!got) {
    if (D.y < -0.03) {
      vec3 Q = P + D * max((P.y - ${WATER_Y}) / -D.y, 0.0);
      if (dot(Q.xz, Q.xz) < ${(POOL_IN * POOL_IN).toFixed(4)}) {
        Q.y = ${WATER_Y};
        vec4 k = texture2D(uSurf, Q.xz / ${(HALF * 2).toFixed(1)} + 0.5);
        vec3 E = refract(D, normalize(vec3(-k.r, 1.0, -k.g)), 0.7502);
        E.y = min(E.y, -0.12);
        seen = throughWater(poolSeen(Q, E, distance(cameraPosition, Q), max(-D.y, 0.1), t), t);
      } else seen = envAt(roomDir(P, normalize(vec3(D.x, 0.05, D.z))), 2.5);
    } else seen = envAt(roomDir(P, D), 2.0);
  }
  vec3 back = envAt(roomDir(P, reflect(-V, N)), 3.0);
  vec3 lamp = normalize(vec3(0.42, 1.0, 0.30));
  float spec = pow(max(dot(N, normalize(lamp + V)), 0.0), 900.0) * 0.8; // 再宽就会整片发白
  vec3 col = seen * vec3(0.90, 0.975, 0.985) + mix(vec3(0.004, 0.02, 0.028), vec3(0.02, 0.09, 0.10), uMix) * (1.0 - ndv);
  col = mix(col, back, clamp(fres * 0.9 + 0.02, 0.0, 0.8)) + spec * mix(vec3(0.7, 0.8, 0.95), vec3(1.5), uMix);
  gl_FragColor = vec4(col, cover * smoothstep(-0.002, 0.020, P.y - top));
  gl_FragDepth = uFar / (uFar - uNear) * (1.0 - uNear / depth);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// 白沫：很细的小点，飞着的拉不长也没关系，多了就是一片雾
const FROTH_VERT = (w) => /* glsl */ `
uniform sampler2D uFoamP, uFoamV;
uniform float uTall;
varying float vA;
void main() {
  ivec2 t = ivec2(gl_VertexID % ${w}, gl_VertexID / ${w});
  vec4 p = texelFetch(uFoamP, t, 0);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vA = 0.0;
  if (p.w <= 0.0) return;
  float kind = texelFetch(uFoamV, t, 0).w, vary = fract(float(gl_VertexID) * 0.6180339887);
  vec4 c = viewMatrix * vec4(p.xyz, 1.0);
  float own = (kind < 0.5 ? 0.0034 : 0.0046) * (0.42 + 1.05 * vary * vary * vary);
  float px = own * 2.0 * projectionMatrix[1][1] * uTall * 0.5 / -c.z, size = max(px, 1.7);
  vA = smoothstep(0.0, 0.45, p.w) * min(px * px / (size * size), 1.0) * (kind < 0.5 ? 0.85 : 0.55);
  gl_PointSize = size;
  gl_Position = projectionMatrix * c;
}`;
const FROTH_FRAG = /* glsl */ `
uniform float uMix;
varying float vA;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float w = max(1.0 - dot(q, q), 0.0);
  gl_FragColor = vec4(mix(vec3(0.42, 0.50, 0.60), vec3(0.96, 1.0, 1.0), uMix), min(vA * w * 1.6, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// 水珠：一颗颗拉长的亮点，亮度取自馆里的倒影
const DROP_VERT = /* glsl */ `
attribute vec4 aPos; // xyz 位置，w 半径
attribute vec3 aVel;
varying vec2 vUv;
varying vec3 vP;
void main() {
  vUv = position.xy * 2.0;
  vP = aPos.xyz;
  vec4 c = viewMatrix * vec4(aPos.xyz, 1.0);
  vec2 v = (viewMatrix * vec4(aVel, 0.0)).xy;
  float sp = length(v);
  vec2 along = sp > 0.05 ? v / sp : vec2(0.0, 1.0);
  float size = aPos.w * (1.0 + 0.15 * max(-c.z - 3.0, 0.0));
  c.xy += (along * vUv.y * (1.0 + min(sp * 0.55, 2.4)) + vec2(along.y, -along.x) * vUv.x) * size;
  gl_Position = aPos.w > 0.0 ? projectionMatrix * c : vec4(2.0, 2.0, 2.0, 1.0);
}`;
const DROP_FRAG = (env) => /* glsl */ `
varying vec2 vUv;
varying vec3 vP;
${env}
void main() {
  float d = dot(vUv, vUv);
  if (d > 1.0) discard;
  vec3 V = normalize(cameraPosition - vP);
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), V)), up = cross(V, side);
  vec3 N = normalize(side * vUv.x + up * vUv.y + V * sqrt(1.0 - d));
  float rim = pow(1.0 - sqrt(1.0 - d), 1.5);
  vec3 through = envAt(roomDir(vP, refract(-V, N, 0.75)), 3.0), back = envAt(roomDir(vP, reflect(-V, N)), 1.0);
  float glint = smoothstep(0.16, 0.0, distance(vUv, vec2(-0.32, 0.42)));
  vec3 col = through * 0.75 + back * (0.15 + rim * 0.7) + glint * mix(vec3(0.75, 0.85, 1.0), vec3(1.5), uMix);
  gl_FragColor = vec4(col, (0.34 + 0.5 * rim + glint) * smoothstep(1.0, 0.82, d));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// 出水以后地上的湿脚印和水滴：把地面压暗一点，慢慢干掉
const PRINT_VERT = /* glsl */ `
attribute vec4 aSpot; // xz 位置，z 朝向，w 有多湿
attribute vec2 aSize;
varying vec2 vUv;
varying float vWet;
void main() {
  vUv = position.xy * 2.0;
  vWet = aSpot.w;
  vec2 q = vUv * aSize, d = vec2(sin(aSpot.z), cos(aSpot.z));
  gl_Position = aSpot.w > 0.0 ? projectionMatrix * viewMatrix * vec4(aSpot.x + q.x * d.y - q.y * d.x, 0.006, aSpot.y - q.x * d.x - q.y * d.y, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;
const PRINT_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vWet;
void main() {
  // 前脚掌、脚跟两个圆，中间细
  float a = length((vUv - vec2(0.0, 0.34)) / vec2(0.72, 0.60)), b = length((vUv + vec2(0.0, 0.58)) / vec2(0.52, 0.36));
  float k = smoothstep(1.0, 0.72, min(a, b));
  gl_FragColor = vec4(0.02, 0.045, 0.06, k * vWet * 0.42);
}`;

// 湿痕：模型原始高度在水线以下的地方变深、带一点水光。line 是水线高，level 是有多湿（1 刚出水，0 干了）
const WET = { value: new THREE.Vector2(0.385, 0) };
export function soak(vrm) {
  vrm.scene.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    if (o.geometry.boundingBox.min.y > 0.5) return; // 够不着水的不用改
    for (const mat of [o.material].flat()) {
      if (!mat.isMToonMaterial || mat.userData.soaked) continue;
      mat.userData.soaked = true;
      const before = mat.onBeforeCompile, key = mat.customProgramCacheKey;
      mat.onBeforeCompile = (shader, r) => {
        before.call(mat, shader, r);
        const end = 'gl_FragColor = vec4( col, diffuseColor.a );\n  postCorrection();';
        if (!shader.fragmentShader.includes(end)) return; // 角色插件换了写法就不加湿痕，别的照常
        shader.uniforms.uWet = WET;
        shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec3 vRest;\nvoid main() {\n  vRest = position;');
        shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying vec3 vRest;\nuniform vec2 uWet;\nvoid main() {').replace(end, `
  if (uWet.y > 0.004) {
    float edge = 0.012 * sin(vRest.x * 83.0 + vRest.z * 41.0) + 0.009 * sin(vRest.z * 127.0 - vRest.x * 59.0);
    float wet = smoothstep(uWet.x + 0.012, uWet.x - 0.022, vRest.y + edge) * uWet.y;
    col *= mix(vec3(1.0), vec3(0.66, 0.67, 0.74), wet);
    #ifndef OUTLINE
      vec3 toEye = normalize(vViewPosition);
      float shine = pow(clamp(dot(normal, normalize(toEye + vec3(0.35, 0.95, 0.2))), 0.0, 1.0), 36.0);
      // 挂在上面的小水珠：一格一颗，亮点在上、暗边在下
      vec2 grid = vec2(vRest.x + vRest.z * 0.7, vRest.y) * 62.0, cell = floor(grid);
      vec2 rnd = fract(sin(vec2(dot(cell, vec2(12.98, 78.23)), dot(cell, vec2(39.35, 11.14)))) * 43758.5);
      vec2 off = (fract(grid) - 0.3 - 0.4 * rnd) / (0.13 + 0.12 * rnd.y);
      float bead = step(0.70, fract(rnd.x * 7.3 + rnd.y * 3.1)) * smoothstep(1.0, 0.6, length(off)) * step(0.5, wet);
      col *= 1.0 - bead * 0.22;
      col += bead * smoothstep(0.55, 0.1, distance(off, vec2(-0.25, 0.35))) * 0.75;
      col += wet * (0.30 * shine * shine + 0.03 * pow(1.0 - clamp(dot(normal, toEye), 0.0, 1.0), 3.0));
    #endif
  }
  ` + end);
      };
      mat.customProgramCacheKey = () => key.call(mat) + ',soaked';
      mat.needsUpdate = true;
    }
  });
}

export function createPoolWater({ renderer, shared, envGlsl, lowPower = false }) {
  const gl = renderer.getContext();
  if (!renderer.extensions.has('EXT_color_buffer_float') || gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) < 1) return null; // 老显卡画不了，用原来的水面
  const size = lowPower ? 128 : 256;
  const type = renderer.extensions.has('OES_texture_float_linear') ? THREE.FloatType : THREE.HalfFloatType;
  const target = (n, opts) => new THREE.WebGLRenderTarget(n, n, { type, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...opts });
  let state = target(size), other = target(size);
  const mean = target(1);
  const surf = target(size, { type: THREE.HalfFloatType });
  const caus = target(lowPower ? 256 : 512, { type: THREE.HalfFloatType, format: THREE.RedFormat });

  // 邻居权重是按 256 格配的，格子变粗时按比例缩小
  const fit = (size / 256) ** 1.0;
  const defines = { SIZE: size, W_A: (141.78 * fit).toFixed(3), W_B: (42.53 * fit).toFixed(3), W_C: (6.12 * fit).toFixed(3), W_D: (12.14 * fit).toFixed(3), W_E: (26.08 * fit).toFixed(3) };
  const vecs = (n) => Array.from({ length: n }, () => new THREE.Vector4());
  const pass = (fragmentShader, uniforms, vertexShader = QUAD_VERT, opts) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, ...opts });
  const push = pass(PUSH_FRAG, { uState: { value: null }, uA0: { value: vecs(LIMBS) }, uB0: { value: vecs(LIMBS) }, uA1: { value: vecs(LIMBS) }, uB1: { value: vecs(LIMBS) }, uHit: { value: vecs(HITS) }, uFoam: { value: new Float32Array(HITS) }, uLimbFoam: { value: new Float32Array(LIMBS) }, uPush: { value: 0.36 }, uFlip: { value: null }, uFlipAt: { value: new THREE.Vector4() }, uMean: { value: mean.texture }, uRefill: { value: 0 } });
  const level = pass(MEAN_FRAG, { uState: { value: null } });
  const step = pass(STEP_FRAG, { uState: { value: null }, uDt: { value: 1 / 60 } });
  const slope = pass(SURF_FRAG, { uState: { value: null }, uTime: shared.uTime });
  const beams = pass(CAUS_FRAG, { uSurf: { value: surf.texture } }, CAUS_VERT, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide, transparent: true });

  const flat = new THREE.Scene(), eye = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), step);
  const net = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, lowPower ? 96 : 192, lowPower ? 96 : 192), beams);
  quad.frustumCulled = net.frustumCulled = false;
  flat.add(quad, net);
  push.name = 'pool-push'; step.name = 'pool-step'; level.name = 'pool-mean'; slope.name = 'pool-slope'; beams.name = 'pool-beams';
  function run(mat, to, mesh = quad) {
    quad.visible = mesh === quad;
    net.visible = mesh === net;
    if (mesh === quad) quad.material = mat;
    renderer.setRenderTarget(to);
    if (mesh === net) renderer.clear(true, false, false);
    renderer.render(flat, eye);
  }

  // ---------------------------------------------------------------- 水面
  const uniforms = {
    ...shared,
    uSurf: { value: surf.texture }, uCaus: { value: caus.texture },
    uShot: { value: 0 }, uShotColor: { value: null }, uShotDepth: { value: null },
    uNear: { value: 0.1 }, uFar: { value: 100 }, uVP: { value: new THREE.Matrix4() },
    uBody: { value: new THREE.Vector4() }, uLegs: { value: new THREE.Vector4() }, uFeet: { value: vecs(2) },
  };
  const R = POOL_IN + 0.03;
  // 方格子压成圆的，每块三角形差不多大；一圈圈的网在中间会挤出又细又长的三角形，画起来慢
  const geo = new THREE.PlaneGeometry(2, 2, lowPower ? 64 : NET, lowPower ? 64 : NET).rotateX(-Math.PI / 2);
  for (let i = 0, p = geo.attributes.position; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), r = Math.max(Math.abs(x), Math.abs(z)), a = r < 1e-6 ? 0 : Math.abs(x) >= Math.abs(z) ? Math.PI / 4 * z / x : Math.PI / 2 - Math.PI / 4 * x / z;
    const s = Math.abs(x) >= Math.abs(z) ? Math.sign(x) : Math.sign(z);
    p.setXYZ(i, Math.cos(a) * r * s * R, 0, Math.sin(a) * r * s * R);
  }
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ name: 'PoolWater', vertexShader: WATER_VERT, fragmentShader: WATER_FRAG(envGlsl), uniforms, transparent: true, depthWrite: true }));
  mesh.position.y = WATER_Y;
  mesh.renderOrder = 30; // 人画完了再画水，盖住水下那一截
  mesh.frustumCulled = true;
  const group = new THREE.Group();
  group.add(mesh);

  // 事先把人单独画一张小图（颜色和远近），水里的腿和水面的倒影都从这张图里找。
  // 试过画到一半把整屏抄一份出来，集成显卡上一帧要多花七八毫秒，这样画一张小的便宜得多
  const LAYER = 7;
  let shotOn = true, tagged = null;
  const shot = new THREE.WebGLRenderTarget(lowPower ? 256 : 576, lowPower ? 384 : 864, { type: THREE.HalfFloatType, generateMipmaps: false, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  uniforms.uShotColor.value = shot.texture;
  uniforms.uShotDepth.value = shot.depthTexture;
  const lens = new THREE.PerspectiveCamera(), corner = new THREE.Vector4(), crop = new THREE.Matrix4(), view = new THREE.Matrix4();
  lens.matrixAutoUpdate = lens.matrixWorldAutoUpdate = false;
  lens.layers.set(LAYER);
  function aim(camera, x, z, half, low, high) { // 返回框在画面上的范围，框不在画面里返回 null
    camera.updateMatrixWorld();
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    let x0 = 1, y0 = 1, x1 = -1, y1 = -1;
    for (let i = 0; i < 8; i++) {
      corner.set(x + (i & 1 ? half : -half), i & 2 ? high : low, z + (i & 4 ? half : -half), 1).applyMatrix4(view);
      if (corner.w < 0.05) { x0 = y0 = -1; x1 = y1 = 1; break; }
      const cx = corner.x / corner.w, cy = corner.y / corner.w;
      x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
    }
    x0 = Math.max(-1, x0); y0 = Math.max(-1, y0); x1 = Math.min(1, x1); y1 = Math.min(1, y1);
    if (x1 - x0 < 0.01 || y1 - y0 < 0.01) return null;
    const sx = 2 / (x1 - x0), sy = 2 / (y1 - y0);
    crop.set(sx, 0, 0, -(x0 + x1) / 2 * sx, 0, sy, 0, -(y0 + y1) / 2 * sy, 0, 0, 1, 0, 0, 0, 0, 1);
    lens.projectionMatrix.multiplyMatrices(crop, camera.projectionMatrix);
    lens.projectionMatrixInverse.copy(lens.projectionMatrix).invert();
    lens.matrixWorld.copy(camera.matrixWorld);
    lens.matrixWorldInverse.copy(camera.matrixWorldInverse);
    lens.near = camera.near; lens.far = camera.far;
    return [x0, y0, x1, y1];
  }
  const stats = { shots: 0, steps: 0, awake: true };
  function shoot(scene, camera, person) {
    uniforms.uShot.value = 0;
    const b = uniforms.uBody.value;
    if (!shotOn || b.w <= 0 || !person || !camera) return;
    if (tagged !== person.children.length + person.uuid) { // 换了角色要重新打标记
      tagged = person.children.length + person.uuid;
      scene.traverse((o) => { if (o.isLight) o.layers.enable(LAYER); });
    }
    person.traverse((o) => { if (o.isMesh && !o.layers.isEnabled(LAYER) && !o.isSprite) o.layers.enable(LAYER); });
    if (!aim(camera, b.x, b.z, b.y, -0.02, b.w)) return; // 人不在画面里
    const back = scene.background, fog = scene.fog;
    scene.background = null;
    renderer.setRenderTarget(shot);
    renderer.clear(true, true, false);
    renderer.render(scene, lens);
    scene.background = back; scene.fog = fog;
    uniforms.uVP.value.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse);
    uniforms.uNear.value = camera.near;
    uniforms.uFar.value = camera.far;
    uniforms.uShot.value = 1;
    stats.shots += 1;
  }

  // ---------------------------------------------------------------- 腿边那一块粒子水
  const flip = lowPower ? null : createFlip(renderer, POOL_IN, surf);
  const wave = { on: false, calm: 99, gain: 0, froth: 0, x: 0, z: 0 };
  let sheet = null, froth = null;
  if (flip) {
    const box = new THREE.PlaneGeometry(2, 2);
    sheet = new THREE.Mesh(box, new THREE.ShaderMaterial({ name: 'PoolSheet', vertexShader: SHEET_VERT, fragmentShader: SHEET_FRAG(envGlsl), uniforms: { ...uniforms, uSheet: { value: flip.sheet.texture }, uRect: { value: new THREE.Vector4() }, uLensInv: { value: new THREE.Matrix4() } }, transparent: true, depthWrite: false }));
    sheet.renderOrder = 31;
    const dots = new THREE.BufferGeometry();
    dots.setDrawRange(0, flip.foamSize[0] * flip.foamSize[1]);
    froth = new THREE.Points(dots, new THREE.ShaderMaterial({ name: 'PoolFroth', vertexShader: FROTH_VERT(flip.foamSize[0]), fragmentShader: FROTH_FRAG, uniforms: { ...shared, uFoamP: { value: null }, uFoamV: { value: null }, uTall: { value: 1080 } }, transparent: true, depthWrite: false }));
    froth.renderOrder = 32;
    for (const o of [sheet, froth]) { o.frustumCulled = false; o.visible = false; o.raycast = () => {}; group.add(o); }
  }
  const limbs = [0, 1, 2, 3, 4, 5].map(() => ({ ra: 0, rb: 0 }));

  // ---------------------------------------------------------------- 水珠
  const small = new THREE.PlaneGeometry(1, 1);
  const dropGeo = new THREE.InstancedBufferGeometry();
  dropGeo.index = small.index;
  dropGeo.setAttribute('position', small.getAttribute('position'));
  const dPos = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const dVel = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  dropGeo.setAttribute('aPos', dPos);
  dropGeo.setAttribute('aVel', dVel);
  dropGeo.instanceCount = 0;
  const drops = new THREE.Mesh(dropGeo, new THREE.ShaderMaterial({ name: 'PoolDrops', vertexShader: DROP_VERT, fragmentShader: DROP_FRAG(envGlsl), uniforms: { ...shared }, transparent: true, depthWrite: false }));
  drops.frustumCulled = false;
  drops.renderOrder = 31;
  group.add(drops);
  let alive = 0;
  function spawn(x, y, z, vx, vy, vz, r) {
    if (alive >= DROPS) return;
    dPos.array.set([x, y, z, r], alive * 4);
    dVel.array.set([vx, vy, vz], alive * 3);
    alive += 1;
  }

  // ---------------------------------------------------------------- 湿脚印
  const printGeo = new THREE.InstancedBufferGeometry();
  printGeo.index = small.index;
  printGeo.setAttribute('position', small.getAttribute('position'));
  const pSpot = new THREE.InstancedBufferAttribute(new Float32Array(PRINTS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const pSize = new THREE.InstancedBufferAttribute(new Float32Array(PRINTS * 2), 2).setUsage(THREE.DynamicDrawUsage);
  printGeo.setAttribute('aSpot', pSpot);
  printGeo.setAttribute('aSize', pSize);
  printGeo.instanceCount = PRINTS;
  const prints = new THREE.Mesh(printGeo, new THREE.ShaderMaterial({ name: 'PoolPrints', vertexShader: PRINT_VERT, fragmentShader: PRINT_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  prints.frustumCulled = false;
  prints.visible = false;
  group.add(prints);
  let printAt = 0;
  function stamp(x, z, yaw, wet, w, l) {
    pSpot.array.set([x, z, yaw, wet], printAt * 4);
    pSize.array.set([w, l], printAt * 2);
    printAt = (printAt + 1) % PRINTS;
    pSize.needsUpdate = true;
  }

  // ---------------------------------------------------------------- 每帧
  const screen = new THREE.Vector2();
  const hits = []; // 等着打到水面上的坑：[x, z, 半径, 深, 泡沫]
  const legs = [0, 1].map((i) => ({ i, pts: [0, 1, 2, 3].map(() => new THREE.Vector3()), old: [0, 1, 2, 3].map(() => new THREE.Vector3()), wet: 0, drip: 0, spray: 0, down: true, ready: false }));
  const rand = (a, b) => a + Math.random() * (b - a);
  let quiet = 99; // 多久没人动水了
  const clearCol = new THREE.Color();

  function splash(x, z, power) { // 整个人落进水里
    if (flip) return; // 粒子水自己会溅起来
    hits.push([x, z, 0.24, 0.05 * power, 0.75]);
    const n = Math.round(230 * power);
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), out = rand(0.5, 1.9) * power, up = rand(1.1, 3.1) * power;
      const r = rand(0.12, 0.26);
      spawn(x + Math.sin(a) * r, WATER_Y + 0.02, z + Math.cos(a) * r, Math.sin(a) * out, up, Math.cos(a) * out, rand(0.004, 0.0115) * (Math.random() < 0.12 ? 1.6 : 1));
    }
  }

  /**
   * body：{ x, z, y 脚下高度, vy 上下速度, top 头顶高, legs: [[胯, 膝, 踝, 脚尖], ...] 世界坐标 }，没人时传 null
   */
  function update(delta, body, scene, camera, person) {
    const dt = Math.min(Math.max(delta, 1 / 240), 0.05);
    const u = push.uniforms;
    let touching = false, stir = 0;
    const inPool = body && Math.hypot(body.x, body.z) < POOL_IN + 0.9;
    uniforms.uBody.value.set(body?.x ?? 0, 0.62, body?.z ?? 0, inPool ? body.top : 0);
    for (const leg of legs) {
      const src = body?.legs[leg.i];
      if (!src) { leg.ready = false; }
      const jumped = src && leg.ready && src[2].distanceToSquared(leg.pts[2]) > 0.36;
      for (let k = 0; k < 4; k++) {
        leg.old[k].copy(leg.pts[k]);
        if (src) leg.pts[k].copy(src[k]);
        if (src && (!leg.ready || jumped)) leg.old[k].copy(src[k]);
      }
      const [hip, knee, ankle, toe] = leg.pts;
      const radii = [[0.085, 0.062], [0.062, 0.045], [0.045, 0.036]];
      const vx = (ankle.x - leg.old[2].x) / dt, vy = (ankle.y - leg.old[2].y) / dt, vz = (ankle.z - leg.old[2].z) / dt;
      const speed = Math.hypot(vx, vz);
      const low = Math.min(ankle.y, toe.y), was = Math.min(leg.old[2].y, leg.old[3].y);
      const r = Math.hypot(ankle.x, ankle.z);
      const over = src && r < POOL_IN - 0.02;
      const wetNow = over && low < WATER_Y;
      for (let s = 0; s < 3; s++) {
        const n = leg.i * 3 + s;
        const on = src && Math.hypot(leg.pts[s].x, leg.pts[s].z) < POOL_IN + 0.1 ? 1 : 0;
        u.uA0.value[n].set(...leg.old[s].toArray(), radii[s][0] * on);
        u.uB0.value[n].set(...leg.old[s + 1].toArray(), radii[s][1] * on);
        u.uA1.value[n].set(...leg.pts[s].toArray(), radii[s][0] * on);
        u.uB1.value[n].set(...leg.pts[s + 1].toArray(), radii[s][1] * on);
        u.uLimbFoam.value[n] = wetNow && s === 1 ? Math.min(Math.max(speed - 0.9, 0) * 0.35, 0.8) * Math.min(dt * 14, 0.6) * (flip ? 0.25 : 1) : 0;
        Object.assign(limbs[n], { a: leg.pts[s], b: leg.pts[s + 1], a0: leg.old[s], b0: leg.old[s + 1], ra: on ? radii[s][0] + 0.006 : 0, rb: on ? radii[s][1] + 0.006 : 0 });
      }
      const foot = uniforms.uFeet.value[leg.i];
      foot.set((ankle.x + toe.x) / 2, 0, (ankle.z + toe.z) / 2, over ? 0.62 * Math.max(0, 1 - low / 0.42) : 0);
      if (src && leg.ready && !jumped) {
        if (wetNow) {
          touching = true;
          leg.wet = 1;
          stir = Math.max(stir, Math.hypot(vx, vy, vz));
          // 水面处小腿的位置：水从这里被带起来
          const t = Math.min(Math.max((WATER_Y - ankle.y) / Math.max(knee.y - ankle.y, 0.02), 0), 1);
          const sx = ankle.x + (knee.x - ankle.x) * t, sz = ankle.z + (knee.z - ankle.z) * t;
          if (was > WATER_Y && low <= WATER_Y) { // 脚踩进水
            const hit = Math.min(Math.abs(vy) * 0.3 + speed * 0.12, 1.3);
            if (!flip) hits.push([toe.x * 0.5 + ankle.x * 0.5, toe.z * 0.5 + ankle.z * 0.5, 0.09, 0.022 * hit, 0.35 * hit]);
            for (let i = 0, n = flip ? 0 : Math.round(26 * hit); i < n; i++) { const a = rand(0, 6.283), o = rand(0.2, 0.9) * hit; spawn(ankle.x + Math.sin(a) * 0.07, WATER_Y + 0.01, ankle.z + Math.cos(a) * 0.07, Math.sin(a) * o + vx * 0.25, rand(0.6, 2.0) * hit, Math.cos(a) * o + vz * 0.25, rand(0.003, 0.0085)); }
          }
          // 腿往前趟：前面带起一小片水珠
          if (!flip) leg.spray += Math.max(speed - 0.9, 0) ** 1.3 * 46 * dt;
          while (leg.spray > 1) {
            leg.spray -= 1;
            const side = rand(-1, 1), nx = vx / speed, nz = vz / speed;
            spawn(sx + nx * 0.05 - nz * side * 0.06, WATER_Y + 0.02, sz + nz * 0.05 + nx * side * 0.06, vx * rand(0.25, 0.6) - nz * side * rand(0.2, 0.8), rand(0.5, 1.7) * Math.min(speed * 0.55, 1.6), vz * rand(0.25, 0.6) + nx * side * rand(0.2, 0.8), rand(0.0028, 0.0085));
          }
        } else if (over && was <= WATER_Y && low > WATER_Y) { // 脚提出水面，带起一串
          touching = true;
          for (let i = 0; i < (flip ? 4 : 9); i++) spawn(toe.x + rand(-0.04, 0.04), low, toe.z + rand(-0.04, 0.04), vx * 0.5 + rand(-0.2, 0.2), Math.max(vy, 0) * rand(0.2, 0.7), vz * 0.5 + rand(-0.2, 0.2), rand(0.003, 0.007));
          hits.push([toe.x, toe.z, 0.07, -0.012, 0.15]);
        }
        if (!wetNow && leg.wet > 0.02) { // 提出水面以后往下滴
          leg.drip += leg.wet ** 2 * 34 * dt;
          while (leg.drip > 1) { leg.drip -= 1; const k = Math.random(); spawn(ankle.x + (toe.x - ankle.x) * k + rand(-0.03, 0.03), ankle.y + (toe.y - ankle.y) * k - 0.02, ankle.z + (toe.z - ankle.z) * k + rand(-0.03, 0.03), vx * 0.7, Math.min(vy, 0) * 0.5, vz * 0.7, rand(0.0028, 0.0055)); }
          leg.wet *= Math.exp(-dt * 0.45);
        }
        // 踩在馆里的地上留脚印
        const down = low < 0.085 && Math.abs(vy) < 0.9;
        if (down && !leg.down && r > 3.5 && leg.wet > 0.05) stamp((ankle.x + toe.x) / 2, (ankle.z + toe.z) / 2, Math.atan2(-(toe.x - ankle.x), -(toe.z - ankle.z)), Math.min(1, leg.wet * 1.5), 0.045, 0.115);
        if (low > 0.12) leg.down = false; else if (down) leg.down = true;
      }
      if (src) leg.ready = true;
    }
    { // 水里那两条腿占多大一圈，留出裙摆的余量
      const L = uniforms.uLegs.value, pts = [...legs[0].pts.slice(1), ...legs[1].pts.slice(1)];
      const x = pts.reduce((s, q) => s + q.x, 0) / 6, z = pts.reduce((s, q) => s + q.z, 0) / 6;
      L.set(x, Math.min(Math.max(...pts.map((q) => Math.hypot(q.x - x, q.z - z))) + 0.17, 0.62), z, uniforms.uBody.value.w);
    }
    if (inPool && body.hit) splash(body.x, body.z, body.hit);

    // 湿痕：水里时涨到水面，出水后慢慢退
    if (touching) { WET.value.y = 1; quiet = 0; } else { WET.value.y *= Math.exp(-dt * 0.11); quiet += dt; }

    // 水珠：抛物线，碰到水面打一个小坑，碰到地就没
    for (let i = 0; i < alive; i++) {
      const a = i * 4, b = i * 3, P = dPos.array, W = dVel.array;
      W[b + 1] -= GRAVITY * dt;
      const drag = Math.exp(-dt * 0.5);
      W[b] *= drag; W[b + 2] *= drag;
      P[a] += W[b] * dt; P[a + 1] += W[b + 1] * dt; P[a + 2] += W[b + 2] * dt;
      const r = Math.hypot(P[a], P[a + 2]);
      const ground = r < POOL_IN ? WATER_Y : r < 3.46 ? 0.48 : 0;
      if (P[a + 1] < ground && W[b + 1] < 0) {
        if (r < POOL_IN && hits.length < 40) hits.push([P[a], P[a + 2], 0.034, 0.9 * P[a + 3], 0.05]);
        else if (r > 3.5 && Math.random() < 0.35) stamp(P[a], P[a + 2], 0, 0.8, 0.012, 0.012);
        alive -= 1;
        P.copyWithin(a, alive * 4, alive * 4 + 4);
        W.copyWithin(b, alive * 3, alive * 3 + 3);
        i -= 1;
      }
    }
    if (alive) { dPos.needsUpdate = dVel.needsUpdate = true; quiet = 0; }
    dropGeo.instanceCount = alive;
    drops.visible = alive > 0;

    let wetSpots = 0;
    for (let i = 3; i < pSpot.array.length; i += 4) if (pSpot.array[i] > 0) { pSpot.array[i] = Math.max(0, pSpot.array[i] - dt / 22); wetSpots += 1; }
    prints.visible = wetSpots > 0;
    if (wetSpots) pSpot.needsUpdate = true;

    // ---- 上显卡算
    const keep = renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha();
    renderer.getClearColor(clearCol);
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    const awake = quiet < 25; // 没人动水、波也平了，就只留那点微微的晃动
    stats.awake = awake;
    stats.steps = 0;
    if (flip) {
      const [l, r2] = legs, cx = (l.pts[2].x + r2.pts[2].x) / 2, cz = (l.pts[2].z + r2.pts[2].z) / 2;
      wave.calm = touching && (stir > 0.3 || body.hit) ? 0 : wave.calm + dt;
      if (inPool && legs[0].ready && Math.hypot(cx, cz) < POOL_IN + 0.25) {
        const far = Math.hypot(cx - wave.x, cz - wave.z);
        wave.x = cx; wave.z = cz;
        if (wave.on ? far > SPAN * 0.7 : wave.calm === 0) { flip.seed(cx, cz); wave.on = true; wave.gain = 0; }
      }
      if (wave.on) {
        flip.step(dt, dt > flip.tune.slice ? 2 : 1, wave.x, wave.z, limbs, body?.hit ? 0.55 + 0.5 * body.hit : 0);
        wave.gain = wave.calm > 2.5 ? wave.gain - dt : Math.min(1, wave.gain + dt * 10);
        if (wave.gain <= 0 && wave.calm > 2.5) wave.on = false;
        quiet = 0; wave.froth = 4;
      }
      u.uFlip.value = flip.out.texture;
      u.uFlipAt.value.set(flip.base.x, flip.base.z, wave.on ? Math.max(wave.gain, 0) : 0, dt);
    }
    if (awake) {
      if (quiet === 0 || hits.length) {
        for (let i = 0; i < HITS; i++) {
          const q = hits.shift();
          if (q) { u.uHit.value[i].set(q[0], q[1], q[2], q[3]); u.uFoam.value[i] = q[4]; } else { u.uHit.value[i].set(0, 0, 1, 0); u.uFoam.value[i] = 0; }
        }
        level.uniforms.uState.value = state.texture;
        run(level, mean);
        u.uRefill.value = 1 - Math.exp(-dt * 5);
        u.uState.value = state.texture;
        run(push, other);
        [state, other] = [other, state];
      }
      const n = Math.ceil(dt / 0.021);
      step.uniforms.uDt.value = dt / n;
      for (let i = 0; i < n; i++) {
        step.uniforms.uState.value = state.texture;
        run(step, other);
        [state, other] = [other, state];
      }
      stats.steps = n;
    }
    slope.uniforms.uState.value = state.texture;
    run(slope, surf);
    run(beams, caus, net);
    if (flip) {
      wave.froth -= dt;
      froth.visible = wave.froth > 0;
      sheet.visible = false;
      if (froth.visible) {
        flip.bubble(dt, wave.on);
        [froth.material.uniforms.uFoamP.value, froth.material.uniforms.uFoamV.value] = flip.froth.textures;
        froth.material.uniforms.uTall.value = renderer.getDrawingBufferSize(screen).y;
      }
      const rect = wave.on && camera && aim(camera, flip.base.x + SPAN / 2, flip.base.z + SPAN / 2, SPAN / 2 + 0.25, 0.28, 1.25);
      if (rect) {
        flip.draw(lens.matrixWorldInverse, lens.projectionMatrix, lens.projectionMatrixInverse);
        sheet.material.uniforms.uRect.value.set(...rect);
        sheet.material.uniforms.uLensInv.value.copy(lens.projectionMatrixInverse);
        uniforms.uNear.value = camera.near; uniforms.uFar.value = camera.far;
        sheet.visible = true;
      }
    }
    shoot(scene, camera, person);
    renderer.setRenderTarget(keep);
    renderer.autoClear = auto;
    renderer.setClearColor(clearCol, alpha);
  }

  // 显卡程序等到第一次踩进水才做的话，画面会停住一两秒。所以先在后台做好，再分几次空跑一遍（真画第一遍时显卡还要忙一下）。
  // compile(东西, 场景) 在后台做程序，做完才算完；还没做完就踩进水也不要紧，只是会停那一下
  async function prepare(compile) {
    const box = new THREE.Group();
    for (const mat of [push, level, ...(flip ? flip.materials : [])]) box.add(new THREE.Mesh(quad.geometry, mat));
    await compile(box, flat);
    if (!flip) return;
    for (const go of flip.rehearse()) {
      await new Promise((done) => setTimeout(done, 16));
      if (wave.on) return; // 已经踩进水了，别把正在算的水冲掉
      const keep = renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha();
      renderer.getClearColor(clearCol);
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, 0);
      go();
      renderer.setRenderTarget(keep);
      renderer.autoClear = auto;
      renderer.setClearColor(clearCol, alpha);
    }
  }

  return {
    group, mesh, update, prepare, splash, stats, uniforms, soak, flip, wave,
    get state() { return state; },
    get alive() { return alive; },
    set reflectionShot(on) { shotOn = on; },
  };
}
