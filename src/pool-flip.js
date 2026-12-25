// 腿边那一块真的水：几万颗水粒子加网格，每步强制水不能被压缩（和液体仿真项目同一套算法，改成能在展厅的显卡接口里跑）。
// 只算人身边 1.4 米见方的一块，跟着人走；从后面掉出去的粒子补到前面，水不多不少。
// 更远的水由 pool-water.js 的水面网接着算，两边在这块的边缘合上。
import * as THREE from 'three';

export const SPAN = 1.4; // 这一块多宽
export const BED = 0.15; // 只算水面以下 21 厘米，再深的地方几乎不影响水花
const LEVEL = 0.36;
const NX = 40, NY = 24, TX = 8, TY = 3; // 一格 3.5 厘米
const CELL = SPAN / NX;
export const GAP = CELL / 2; // 粒子间距
const PW = 320, PH = 240; // 80 × 80 × 12 颗
const COUNT = PW * PH;
const FW = 128, FH = 128; // 白沫
const LIMBS = 6;
const f = (x) => { const s = String(x); return /[.e]/.test(s) ? s : `${s}.0`; };

const HEAD = (poolIn) => /* glsl */ `
precision highp float; precision highp int; precision highp sampler2D;
const int NX = ${NX}, NY = ${NY}, TX = ${TX};
const float H = ${f(CELL)}, S = ${f(GAP)}, SPAN = ${f(SPAN)}, BED = ${f(BED)}, LEVEL = ${f(LEVEL)}, POOL = ${f(poolIn)}, SURF = 0.45;
const vec2 ATLAS = vec2(${f(NX * TX)}, ${f(NX * TY)});
uniform vec3 uBase; // 这一块的最小角
uniform float uDt;
ivec2 at(ivec3 c) { return ivec2(c.x + NX * (c.y % TX), c.z + NX * (c.y / TX)); }
ivec3 cellOf(ivec2 p) { return ivec3(p.x % NX, p.x / NX + TX * (p.y / NX), p.y % NX); }
bool off(ivec3 c) { return any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, ivec3(NX, NY, NX))); }
vec4 tri(sampler2D t, vec3 p) {
  p = clamp(p, vec3(0.0), vec3(float(NX - 1), float(NY - 1), float(NX - 1)));
  float k = min(floor(p.y), float(NY - 2)), T = float(TX);
  vec2 a = p.xz + 0.5, n = vec2(float(NX));
  vec2 u0 = a + n * vec2(mod(k, T), floor(k / T)), u1 = a + n * vec2(mod(k + 1.0, T), floor((k + 1.0) / T));
  return mix(textureLod(t, u0 / ATLAS, 0.0), textureLod(t, u1 / ATLAS, 0.0), p.y - k);
}
uint mixup(uint n) { uint x = n * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; return (x >> 22u) ^ x; }
float hash(uint n) { return float(mixup(n)) * 2.328306437e-10; }
`;
const LIMB = /* glsl */ `
uniform vec4 uA[${LIMBS}], uB[${LIMBS}]; // 腿的六段：xyz 位置，w 半径
uniform vec3 uVA[${LIMBS}], uVB[${LIMBS}]; // 两头的速度
float limbs(vec3 p, out vec3 v) {
  float best = 9.0; v = vec3(0.0);
  for (int i = 0; i < ${LIMBS}; i++) {
    if (uA[i].w <= 0.0) continue;
    vec3 d = uB[i].xyz - uA[i].xyz;
    float t = clamp(dot(p - uA[i].xyz, d) / max(dot(d, d), 1e-6), 0.0, 1.0);
    float s = distance(p, uA[i].xyz + d * t) - mix(uA[i].w, uB[i].w, t);
    if (s < best) { best = s; v = mix(uVA[i], uVB[i], t); }
  }
  return best;
}`;

const FULL = 'void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }';

const SEED = /* glsl */ `
uniform float uSeed;
layout(location = 0) out vec4 oP; layout(location = 1) out vec4 oV;
void main() {
  int id = int(gl_FragCoord.x) + ${PW} * int(gl_FragCoord.y);
  ivec3 i = ivec3(id % ${NX * 2}, id / ${NX * NX * 4}, (id / ${NX * 2}) % ${NX * 2});
  uint n = uint(id) * 3u + uint(uSeed);
  oP = vec4(uBase + (vec3(i) + 0.5 + 0.5 * (vec3(hash(n), hash(n + 1u), hash(n + 2u)) - 0.5)) * S, 1.0);
  oV = vec4(0.0);
}`;

// 粒子 -> 网格：每颗摊到最近的 2×2×2 格。上下两层分别记在两张图里，一颗只画一次；下一步再把两张错开一层加起来
const P2G_V = /* glsl */ `
uniform sampler2D uPos, uVel;
flat out ivec2 vAt; flat out ivec2 vCell; flat out vec3 vFrac; flat out vec4 vVal;
void main() {
  ivec2 t = ivec2(gl_VertexID % ${PW}, gl_VertexID / ${PW});
  vec3 p = texelFetch(uPos, t, 0).xyz;
  vec3 q = (p - uBase) / H - 0.5;
  ivec3 b = ivec3(floor(q)); // 最小角那一格，可以是 -1
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0;
  vAt = vCell = ivec2(0); vFrac = vec3(0.0); vVal = vec4(0.0);
  if (any(lessThan(b, ivec3(-1))) || b.x >= NX || b.y >= NY - 1 || b.z >= NX || (p.y < 0.48 && dot(p.xz, p.xz) > POOL * POOL)) return;
  vFrac = q - vec3(b);
  vCell = b.xz; vAt = at(b + ivec3(0, 1, 0)); // 记在上面那一层的位置
  vVal = vec4(texelFetch(uVel, t, 0).xyz, 1.0);
  gl_PointSize = 2.0;
  gl_Position = vec4((vec2(vAt) + 1.0) / ATLAS * 2.0 - 1.0, 0.0, 1.0);
}`;
const P2G_F = /* glsl */ `
flat in ivec2 vAt; flat in ivec2 vCell; flat in vec3 vFrac; flat in vec4 vVal;
layout(location = 0) out vec4 oLo; layout(location = 1) out vec4 oHi;
void main() {
  ivec2 k = ivec2(gl_FragCoord.xy) - vAt, c = vCell + k;
  if (c.x < 0 || c.y < 0 || c.x >= NX || c.y >= NX) discard;
  vec4 v = vVal * (k.x == 0 ? 1.0 - vFrac.x : vFrac.x) * (k.y == 0 ? 1.0 - vFrac.z : vFrac.z);
  oLo = v * (1.0 - vFrac.y); oHi = v * vFrac.y;
}`;
const GATHER = /* glsl */ `
uniform sampler2D uLo, uHi;
out vec4 o;
void main() {
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy)), e = ivec3(0, 1, 0);
  o = texelFetch(uHi, at(c), 0);
  if (c.y < NY - 1) o += texelFetch(uLo, at(c + e), 0);
}`;

// 腿和池壁：每个面能过多少水，和腿的速度
const SOLID = /* glsl */ `
layout(location = 0) out vec4 oS; layout(location = 1) out vec4 oU;
void main() {
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy));
  vec3 p = uBase + (vec3(c) + 0.5) * H, v, z;
  float s = limbs(p, v);
  vec4 open;
  for (int a = 0; a < 3; a++) {
    vec3 q = p; q[a] -= 0.5 * H;
    float w = clamp(0.5 + min(s > 0.12 ? s - 0.02 : limbs(q, z), POOL - length(q.xz)) / H, 0.0, 1.0);
    open[a] = c[a] == 0 || w < 0.08 ? 0.0 : w;
  }
  open.w = clamp(0.5 + min(s, POOL - length(p.xz)) / H, 0.0, 1.0);
  oS = open; oU = vec4(v, 0.0);
}`;

// 每个面的速度，w 是这一格的水有多满
const FACE = /* glsl */ `
uniform sampler2D uGrid, uSolid, uFill;
out vec4 o;
float own(ivec3 c) {
  if (off(c)) return 0.0;
  vec3 k = 1.0 - vec3(equal(c, ivec3(0))) / 8.0 - vec3(equal(c, ivec3(NX - 1, NY + 9, NX - 1))) / 8.0;
  return texelFetch(uGrid, at(c), 0).w / (8.0 * texelFetch(uFill, ivec2(0), 0).r * k.x * k.y * k.z * max(texelFetch(uSolid, at(c), 0).w, 0.3));
}
void main() {
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy));
  vec4 m = texelFetch(uGrid, at(c), 0);
  vec3 v = vec3(0.0);
  float r = own(c), blocked = texelFetch(uSolid, at(c), 0).w;
  for (int a = 0; a < 3; a++) {
    ivec3 e = ivec3(0); e[a] = 1;
    vec4 n = c[a] > 0 ? texelFetch(uGrid, at(c - e), 0) : vec4(0.0);
    if (n.w + m.w > 1e-4) v[a] = (n[a] + m[a]) / (n.w + m.w);
    // 大半被腿占住的格子按旁边的水来算，不然会被当成空气，水从那里漏进腿里
    if (blocked < 0.5) for (int s = -1; s < 2; s += 2) { ivec3 q = c + e * s; if (!off(q) && texelFetch(uSolid, at(q), 0).w >= 0.5) r = max(r, min(own(q), 1.0)); }
  }
  o = vec4(v, r);
}`;

const FORCES = /* glsl */ `
uniform sampler2D uFace, uSolid, uMove;
float theta(float a, float b) { return clamp((a - SURF) / max(a - b, 1e-3), 0.2, 1.0); }
float open(ivec3 c, int a) { return off(c) ? 0.0 : texelFetch(uSolid, at(c), 0)[a]; }
float through(ivec3 c, int a) { // 过这个面的水，加上被腿顶开的
  if (off(c)) return 0.0;
  float w = texelFetch(uSolid, at(c), 0)[a];
  float v = texelFetch(uFace, at(c), 0)[a] - (a == 1 ? 9.81 * uDt : 0.0);
  return w * v + (c[a] == 0 ? 0.0 : (1.0 - w) * texelFetch(uMove, at(c), 0)[a]);
}
float rho(ivec3 c) { return off(c) ? 0.0 : texelFetch(uFace, at(c), 0).w; }`;
const SYSTEM = /* glsl */ `
out vec4 o; // x 多出来的水，y 有多满，z 是不是水，w 对角线倒数
void main() {
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy));
  float r = rho(c), diag = 0.0, d = 0.0, thin = 1.0;
  if (r <= SURF) { o = vec4(0.0, r, 0.0, 0.0); return; }
  for (int a = 0; a < 3; a++) {
    ivec3 e = ivec3(0); e[a] = 1;
    float fl = open(c, a), fh = open(c + e, a), rl = rho(c - e), rh = rho(c + e);
    diag += fl * (rl > SURF ? 1.0 : 1.0 / theta(r, rl)) + fh * (rh > SURF ? 1.0 : 1.0 / theta(r, rh));
    d += through(c + e, a) - through(c, a);
    thin = min(thin, min(fl > 0.0 ? rl : 1.0, fh > 0.0 ? rh : 1.0));
  }
  if (texelFetch(uSolid, at(c), 0).w >= 0.5) {
    d -= min(max(r - 1.04, 0.0) * 0.06 / uDt, 3.0) * H; // 太挤就轻轻推开
    if (thin > 0.7) d += min(max(0.95 - r, 0.0) * 5.0, 1.0) * H; // 太松就慢慢收拢
  }
  o = vec4(d, r, diag > 1e-4 ? 1.0 : 0.0, diag > 1e-4 ? 1.0 / diag : 0.0);
}`;
const SOLVE = /* glsl */ `
uniform sampler2D uSys, uSolid, uPress;
uniform int uOdd;
uniform ivec3 uShift; // 这一块跟着人挪了几格，上一帧的压力也跟着挪，几趟就能算准
out vec4 o;
float q(ivec3 c) { return off(c) || off(c + uShift) ? 0.0 : texelFetch(uPress, at(c + uShift), 0).r; }
void main() {
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy));
  float me = q(c);
  o = vec4(me, 0.0, 0.0, 1.0);
  vec4 y = texelFetch(uSys, at(c), 0);
  if (y.z < 0.5) { o.r = 0.0; return; }
  if (((c.x + c.y + c.z) & 1) != uOdd) return;
  vec3 fl = texelFetch(uSolid, at(c), 0).xyz;
  float s = 0.0;
  for (int a = 0; a < 3; a++) {
    ivec3 e = ivec3(0); e[a] = 1;
    s += fl[a] * q(c - e);
    if (!off(c + e)) s += texelFetch(uSolid, at(c + e), 0)[a] * q(c + e);
  }
  o.r = mix(me, (s - y.x) * y.w, 1.6);
}`;
const PROJECT = /* glsl */ `
uniform sampler2D uSys, uPress;
out vec4 o;
void main() {
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy));
  vec4 fv = texelFetch(uFace, at(c), 0), w = texelFetch(uSolid, at(c), 0), y1 = texelFetch(uSys, at(c), 0);
  vec3 v = fv.xyz - vec3(0.0, 9.81 * uDt, 0.0), us = texelFetch(uMove, at(c), 0).xyz;
  float p1 = texelFetch(uPress, at(c), 0).r;
  for (int a = 0; a < 3; a++) {
    if (w[a] <= 0.0) { v[a] = c[a] == 0 ? 0.0 : us[a]; continue; }
    ivec3 e = ivec3(0); e[a] = 1;
    vec4 y0 = texelFetch(uSys, at(c - e), 0);
    float p0 = texelFetch(uPress, at(c - e), 0).r;
    bool a0 = y0.z > 0.5, a1 = y1.z > 0.5;
    if (a0 && a1) v[a] -= p1 - p0; else if (a0) v[a] += p0 / theta(y0.y, y1.y); else if (a1) v[a] -= p1 / theta(y1.y, y0.y);
    v[a] = mix(us[a], v[a], smoothstep(0.0, 0.5, w[a]));
  }
  o = vec4(v, fv.w);
}`;

// 网格 -> 粒子，再往前走一步
const G2P = /* glsl */ `
uniform sampler2D uPos, uVel, uNew, uFace;
uniform float uSeed;
uniform vec3 uKick; // 整个人跳进来：xz 在哪，z 多重
layout(location = 0) out vec4 oP; layout(location = 1) out vec4 oV;
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(uPos, t, 0), V = texelFetch(uVel, t, 0);
  vec3 x = P.xyz, v = V.xyz;
  uint n = uint(t.x + ${PW} * t.y) * 7u + uint(uSeed) * 131u;
  bool parked = x.y < 0.48 && dot(x.xz, x.xz) > POOL * POOL; // 池子外面的先停着，这一块挪走以后再用
  vec3 g = (x - uBase) / H;
  bool near = all(greaterThan(g, vec3(0.0))) && all(lessThan(g, vec3(float(NX), float(NY) - 0.5, float(NX))));
  float full = 0.0, busy = V.w * exp(-uDt * 5.0);
  if (parked) { v = vec3(0.0); busy = 0.0; }
  else if (near) {
    vec3 gu = g - vec3(0.0, 0.5, 0.5), gv = g - vec3(0.5, 0.0, 0.5), gw = g - vec3(0.5, 0.5, 0.0);
    vec3 now = vec3(tri(uNew, gu).x, tri(uNew, gv).y, tri(uNew, gw).z);
    vec3 old = vec3(tri(uFace, gu).x, tri(uFace, gv).y, tri(uFace, gw).z);
    full = tri(uFace, g - 0.5).w;
    // 动得厉害时保留粒子自己的速度，平静处改用网格速度，水面才静得下来
    float keep = 0.97 * smoothstep(0.06, 0.55, length(now));
    v = mix(now, v + now - old, keep);
    float sp = length(v);
    if (sp > 7.0) v *= 7.0 / sp;
    // 四边慢慢停下来，波不会从看不见的边上弹回来
    v *= exp(-uDt * 9.0 * smoothstep(0.50, 0.68, length(g.xz - 0.5 * float(NX)) * H));
    x += uDt * mix(now, v, smoothstep(0.35, 0.1, full));
    busy = max(busy, smoothstep(0.75, 2.4, sp) * smoothstep(1.02, 0.55, full));
    if (uKick.z > 0.0) { // 脚边一圈水被砸得翻起来
      vec2 d = x.xz - uKick.xy; float r = max(length(d), 0.01), a = atan(d.x, d.y);
      float ring = exp(-pow((r - 0.19) / 0.085, 2.0)) * smoothstep(LEVEL - 0.075, LEVEL - 0.025, x.y) * uKick.z;
      float lump = 0.72 + 0.28 * sin(a * 7.0 + uSeed) + 0.35 * hash(n + 3u);
      v += vec3(d.x / r * 1.4, 4.2 * lump, d.y / r * 1.4) * ring;
      busy = max(busy, ring);
    }
  } else { v.y -= 9.81 * uDt; v *= exp(-uDt * 0.4); x += uDt * v; }
  if (!parked) {
    vec3 us; float s = limbs(x, us) - S * 0.3;
    if (s < 0.0) {
      vec3 z; vec2 e = vec2(0.004, 0.0);
      vec3 N = normalize(vec3(limbs(x + e.xyy, z), limbs(x + e.yxy, z), limbs(x + e.yyx, z)) - s - S * 0.3 + 1e-5);
      x -= N * max(s, -0.05);
      float vn = dot(v - us, N);
      if (vn < 0.0) { v -= N * vn; busy = max(busy, smoothstep(0.7, 2.2, -vn)); }
    }
    float r = length(x.xz);
    if (r > POOL - 0.006 && x.y < 0.48 && r < POOL + 0.12) { // 池壁
      vec2 N = x.xz / r; x.xz = N * (POOL - 0.006); v.xz -= N * max(dot(v.xz, N), 0.0);
    }
    if (x.y < BED + S * 0.3) { x.y = BED + S * 0.3; v.y = max(v.y, 0.0); }
  }
  // 掉出这一块的补到对面去；飞在空中的让它飞完
  vec2 q = x.xz - uBase.xz;
  bool out4 = any(lessThan(q, vec2(0.0))) || any(greaterThanEqual(q, vec2(SPAN)));
  float floorY = dot(x.xz, x.xz) < POOL * POOL ? LEVEL : 0.48;
  if (parked ? out4 : (x.y < floorY + 0.01 && (out4 || floorY > 0.4))) {
    bvec2 side = bvec2(q.x < 0.0 || q.x >= SPAN, q.y < 0.0 || q.y >= SPAN);
    if (side.x) q.y += SPAN * hash(uint(uSeed)); else if (side.y) q.x += SPAN * hash(uint(uSeed)); // 错开着补，尾迹的坑不会原样搬到前面
    x.xz = uBase.xz + mod(q, vec2(SPAN));
    if (x.y > LEVEL - 0.3 * S || !parked && floorY > 0.4) x.y = mix(BED, LEVEL, hash(n + 1u));
    v = vec3(0.0); busy = 0.0; full = 1.0;
  }
  oP = vec4(x, full); oV = vec4(v, busy);
}`;

// 从上往下看每一竖条的水有多高，交给大水面
const COLUMN = /* glsl */ `
uniform sampler2D uNew, uFace, uSolid;
out vec4 o;
void main() {
  ivec2 k = ivec2(gl_FragCoord.xy);
  float sum = 0.0, vy = 0.0, sp = 0.0;
  for (int j = 0; j < NY; j++) {
    ivec2 a = at(ivec3(k.x, j, k.y));
    float r = min(texelFetch(uFace, a, 0).w, 1.0);
    sum += r;
    if (r < 0.06) break; // 浪尖上稀稀拉拉的也要算进去，不然水面会偏低
    if (r < 0.4) continue;
    vec3 v = texelFetch(uNew, a, 0).xyz;
    vy = v.y; sp = max(sp * 0.6, length(v));
  }
  float open = 1.0;
  for (int j = 3; j < 8; j++) open = min(open, texelFetch(uSolid, at(ivec3(k.x, j, k.y)), 0).w);
  o = vec4(BED + sum * H - LEVEL, vy, sp, max(open * open, 0.001));
}`;
// 水堆在腿前面时边上会偏低，真的水池会从旁边补过来：看四边高低，慢慢调每颗粒子算多少水
const FILL = /* glsl */ `
uniform sampler2D uCol, uFill;
out vec4 o;
void main() {
  float was = texelFetch(uFill, ivec2(0), 0).r, sum = 0.0, n = 0.0;
  for (int i = 0; i < 96; i++) {
    float a = float(i) * 0.19635, r = i < 32 ? 0.50 : i < 64 ? 0.56 : 0.62;
    ivec2 c = ivec2((vec2(cos(a), sin(a)) * r / SPAN + 0.5) * float(NX));
    if (length(uBase.xz + (vec2(c) + 0.5) * H) > POOL - 0.1) continue;
    sum += clamp(texelFetch(uCol, c, 0).x, -0.05, 0.05); n += 1.0;
  }
  float mean = n > 8.0 ? sum / n : 0.0;
  o = vec4(clamp(was + mean * min(uDt * 20.0, 0.6), 0.80, 1.08), mix(texelFetch(uFill, ivec2(0), 0).g, mean, min(uDt * 12.0, 1.0)), 0.0, 1.0);
}`;
const SOFTEN = /* glsl */ `
uniform sampler2D uCol, uFill;
out vec4 o; // x 高低，y 上下速度，z 该信它几分
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec3 sum = vec3(0.0); float ws = 0.0, sp = 0.0, up = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec4 v = texelFetch(uCol, clamp(c + ivec2(x, y), ivec2(0), ivec2(NX - 1)), 0);
    float d2 = float(x * x + y * y), w = v.w * exp(-d2 * 0.85), wide = exp(-d2 * 0.25);
    sum += vec3(v.xy, 0.0) * w; ws += w; sp += v.z * wide; up += abs(v.x) * v.w * wide;
  }
  sum /= ws; sp /= 9.6; up /= 9.6;
  sum.x -= texelFetch(uFill, ivec2(0), 0).g; // 和外面的水面对齐
  float e = length(vec2(c) + 0.5 - 0.5 * float(NX)) * H; vec2 p = uBase.xz + (vec2(c) + 0.5) * H;
  float trust = max(smoothstep(0.07, 0.32, sp), smoothstep(0.004, 0.016, up)) * smoothstep(0.66, 0.44, e) * smoothstep(POOL + 0.02, POOL - 0.08, length(p));
  float h = sum.x > 0.03 ? 0.03 + 0.05 * (1.0 - exp(-(sum.x - 0.03) / 0.05)) : sum.x; // 掀起来的水帘不算进水面，另外画
  o = vec4(max(h, -0.12), clamp(sum.y, -2.0, 2.0), trust, 1.0);
}`;

// 白沫：从动得最厉害的粒子身上生出来，飞起来再落到水面上漂着
const FROTH = /* glsl */ `
uniform sampler2D uPos, uVel, uFoamP, uFoamV, uSurf, uNew;
uniform float uSeed, uLive;
layout(location = 0) out vec4 oP; layout(location = 1) out vec4 oV;
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(uFoamP, t, 0), V = texelFetch(uFoamV, t, 0);
  uint n = uint(t.x + ${FW} * t.y) * 13u + uint(uSeed) * 7919u;
  if (P.w <= 0.0) {
    oP = vec4(0.0); oV = vec4(0.0);
    if (uLive < 0.5) return;
    for (uint k = 0u; k < 3u; k++) { // 抽三颗看看，够乱就从它身上冒出来
      uint id = mixup(n + 17u * k) % ${COUNT}u;
      ivec2 s = ivec2(int(id) % ${PW}, int(id) / ${PW});
      vec4 q = texelFetch(uPos, s, 0), v = texelFetch(uVel, s, 0);
      float sp = length(v.xyz);
      if (hash(n + 40u + k) > v.w * smoothstep(0.5, 2.2, sp) * min(uDt * 60.0, 1.5) * 1.6) continue;
      vec3 r = vec3(hash(n + 1u), hash(n + 2u), hash(n + 3u)) * 2.0 - 1.0, w = vec3(hash(n + 4u), hash(n + 5u), hash(n + 6u)) * 2.0 - 1.0;
      oP = vec4(q.xyz + r * S * 1.1, 0.7 + 2.1 * hash(n + 7u) * hash(n + 8u));
      oV = vec4(v.xyz * (0.85 + 0.35 * hash(n + 9u)) + w * sp * 0.2, 0.0);
      return;
    }
    return;
  }
  vec3 x = P.xyz, v = V.xyz;
  float kind = V.w, top = LEVEL + textureLod(uSurf, x.xz / 6.0 + 0.5, 0.0).b;
  if (kind < 0.5) {
    v.y -= 9.81 * uDt; v *= exp(-uDt * 0.9); x += v * uDt;
    P.w -= uDt * 0.35;
    float r = length(x.xz);
    if (r < POOL && x.y < top) { kind = 1.0; v *= 0.45; } else if (r >= POOL && x.y < (r < 3.46 ? 0.48 : 0.0)) P.w = 0.0;
  } else {
    vec3 g = (x - uBase) / H;
    bool near = all(greaterThan(g.xz, vec2(1.0))) && all(lessThan(g.xz, vec2(float(NX) - 1.0)));
    vec2 flow = near ? vec2(tri(uNew, vec3(g.x, 4.5, g.z - 0.5)).x, tri(uNew, vec3(g.x - 0.5, 4.5, g.z)).z) : v.xz * exp(-uDt * 1.6);
    v.xz = mix(v.xz, flow, 1.0 - exp(-uDt * 12.0));
    x.xz += v.xz * uDt;
    float r = length(x.xz); if (r > POOL - 0.01) x.xz *= (POOL - 0.01) / r;
    x.y = top;
    P.w -= uDt * 0.85;
  }
  oP = vec4(x, P.w); oV = vec4(v, kind);
}`;

// ------------------------------------------------------------ 掀起来的水：先画成一颗颗球的远近，再抹平成一片
const BALL_V = /* glsl */ `
uniform sampler2D uPos, uVel, uSurf, uOut;
uniform mat4 uView, uProj;
uniform vec2 uSize;
flat out vec4 vC; flat out vec3 vAx; flat out float vR;
void main() {
  ivec2 t = ivec2(gl_VertexID % ${PW}, gl_VertexID / ${PW});
  vec4 p = texelFetch(uPos, t, 0);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vC = vec4(0.0); vAx = vec3(1.0, 0.0, 1.0); vR = 0.0;
  if (p.y < LEVEL - 0.13) return; // 水面最多凹下去 13 厘米，更深的不可能露头，后面的都不用查
  float r2 = dot(p.xz, p.xz);
  float top = r2 < POOL * POOL ? LEVEL + textureLod(uSurf, p.xz / 6.0 + 0.5, 0.0).b : 0.48;
  float trust = textureLod(uOut, (p.xz - uBase.xz) / SPAN, 0.0).z; // 水面网没跟着粒子走的地方，露头的粒子不画
  if (p.y < top + S * mix(1.4, -0.35, smoothstep(0.1, 0.6, trust)) || (p.y < 0.48 && r2 > POOL * POOL)) return;
  vec3 v = texelFetch(uVel, t, 0).xyz;
  float lone = 1.0 - smoothstep(0.12, 0.48, p.w);
  float vary = fract(float(gl_VertexID) * 0.61803);
  float r = S * mix(1.02, 0.16 + 0.26 * vary * vary, lone); // 离群的水滴画小，顺着飞的方向拉长
  vec4 c = uView * vec4(p.xyz, 1.0);
  vec2 s = (uView * vec4(v, 0.0)).xy; float sp = length(s);
  float st = 1.0 + lone * min(sp * 0.35, 1.5);
  vAx = vec3(sp > 0.05 ? s / sp : vec2(1.0, 0.0), st);
  vC = vec4(c.xyz, lone); vR = r;
  gl_Position = uProj * c;
  gl_PointSize = max(2.0 * r * st * uProj[1][1] * uSize.y * 0.5 / -c.z * 1.02, 1.0);
}`;
const BALL_F = /* glsl */ `
uniform mat4 uProj;
flat in vec4 vC; flat in vec3 vAx; flat in float vR;
out vec4 o;
void main() {
  vec2 q = (gl_PointCoord * 2.0 - 1.0) * vec2(1.0, -1.0) * vAx.z;
  q = vec2(dot(q, vAx.xy) / vAx.z, dot(q, vec2(-vAx.y, vAx.x)) * sqrt(vAx.z));
  float r2 = dot(q, q); if (r2 > 1.0) discard;
  float z = vC.z + sqrt(1.0 - r2) * vR;
  vec4 c = uProj * vec4(vC.xy, z, 1.0);
  gl_FragDepth = c.z / c.w * 0.5 + 0.5;
  o = vec4(-z, 0.0, 0.0, 1.0);
}`;
const SMOOTH = /* glsl */ `
uniform sampler2D uZ; uniform vec2 uDir, uSize; uniform mat4 uProj;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), top = ivec2(uSize) - 1;
  float d0 = texelFetch(uZ, c, 0).r; o = vec4(d0, 0.0, 0.0, 1.0);
  if (d0 <= 0.0) return;
  float wide = length(uDir), rad = clamp(S * 3.0 * wide * uProj[1][1] * uSize.y * 0.5 / d0, 2.0, 22.0 * wide), n = clamp(ceil(rad), 2.0, 9.0);
  vec2 dir = uDir / wide * rad / n;
  float sum = d0, ws = 1.0, lim = S * 2.6;
  for (float i = 1.0; i <= n; i += 1.0) {
    ivec2 k = ivec2(round(dir * i));
    float a = texelFetch(uZ, clamp(c + k, ivec2(0), top), 0).r, b = texelFetch(uZ, clamp(c - k, ivec2(0), top), 0).r;
    if (a <= 0.0 || b <= 0.0) continue;
    float slope = abs(a - b) * 0.5;
    if (max(abs(a - d0), abs(b - d0)) > lim + slope * 0.92 || abs(a + b - 2.0 * d0) > lim) continue;
    float u = i / n, w = exp(-2.2 * u * u);
    sum += (a + b) * w; ws += 2.0 * w;
  }
  o.r = sum / ws;
}`;
const NORMAL = /* glsl */ `
uniform sampler2D uZ; uniform vec2 uSize; uniform mat4 uProjInv, uProj;
out vec4 o; // 已乘盖住多少：法线 xy、远近、盖住多少
vec3 spot(ivec2 c) {
  c = clamp(c, ivec2(0), ivec2(uSize) - 1);
  float d = texelFetch(uZ, c, 0).r;
  vec4 r = uProjInv * vec4((vec2(c) + 0.5) / uSize * 2.0 - 1.0, 0.5, 1.0);
  return r.xyz / -r.z * (d > 0.0 ? d : 99.0);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  if (texelFetch(uZ, c, 0).r <= 0.0) { o = vec4(0.0); return; }
  vec3 p = spot(c);
  int k = int(clamp(S * 0.2 * uProj[1][1] * uSize.y * 0.5 / -p.z, 1.0, 3.0));
  vec3 r = spot(c + ivec2(k, 0)) - p, l = p - spot(c - ivec2(k, 0)), u = spot(c + ivec2(0, k)) - p, d = p - spot(c - ivec2(0, k));
  float lim = S * 1.6;
  vec3 dx = abs(r.z) < lim && abs(l.z) < lim ? (r + l) * 0.5 : abs(r.z) < abs(l.z) ? r : l;
  vec3 dy = abs(u.z) < lim && abs(d.z) < lim ? (u + d) * 0.5 : abs(u.z) < abs(d.z) ? u : d;
  vec3 n = normalize(cross(dx, dy));
  if (dot(n, p) > 0.0) n = -n;
  o = vec4(n.xy, -p.z, 1.0);
}`;

export function createFlip(renderer, poolIn, surf, { iters = 10, size = [800, 600] } = {}) {
  const head = HEAD(poolIn);
  const shared = { uBase: { value: new THREE.Vector3() }, uDt: { value: 1 / 60 }, uSeed: { value: 1 } };
  const v3 = () => Array.from({ length: LIMBS }, () => new THREE.Vector3());
  const v4 = () => Array.from({ length: LIMBS }, () => new THREE.Vector4());
  const limb = { uA: { value: v4() }, uB: { value: v4() }, uVA: { value: v3() }, uVB: { value: v3() } };
  const tex = (w, h, opts = {}, count = 1, types) => {
    const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, count, ...opts });
    types?.forEach((k, i) => { t.textures[i].type = k; });
    return t;
  };
  const AW = NX * TX, AH = NX * TY;
  const near = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
  const pair = (w, h) => [0, 1].map(() => tex(w, h, near, 2, [THREE.FloatType, THREE.HalfFloatType]));
  let parts = pair(PW, PH), froth = pair(FW, FH);
  const layers = tex(AW, AH, near, 2), grid = tex(AW, AH, near), solid = tex(AW, AH, near, 2), face = tex(AW, AH), sys = tex(AW, AH, near), flow = tex(AW, AH), col = tex(NX, NX, near), out = tex(NX, NX);
  let fill = [0, 1].map(() => tex(1, 1, { ...near, type: THREE.FloatType }));
  let press = [0, 1].map(() => tex(AW, AH, { ...near, format: THREE.RedFormat, type: THREE.FloatType }));
  const [SW, SH] = size, red = { ...near, format: THREE.RedFormat, type: THREE.FloatType };
  const zA = tex(SW, SH, { ...red, depthBuffer: true }), zB = tex(SW, SH, red), sheet = tex(SW, SH);

  const scene = new THREE.Scene(), eye = new THREE.Camera();
  scene.matrixWorldAutoUpdate = false;
  const make = (Kind, count) => { const g = new THREE.BufferGeometry(); g.setDrawRange(0, count); const m = new Kind(g); m.frustumCulled = false; m.visible = false; scene.add(m); return m; };
  const full = make(THREE.Mesh, 3), splat = make(THREE.Points, COUNT), balls = make(THREE.Points, COUNT);
  const mat = (frag, uniforms = {}, vert = FULL, opts = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: head + vert, fragmentShader: head + frag, uniforms: { ...shared, ...uniforms }, depthTest: false, depthWrite: false, ...opts });
  const u = (names) => Object.fromEntries(names.split(' ').map((n) => [n, { value: null }]));
  const M = {
    seed: mat(SEED),
    p2g: mat(P2G_F, u('uPos uVel'), P2G_V, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }),
    gather: mat(GATHER, u('uLo uHi')),
    solid: mat(LIMB + SOLID, limb),
    face: mat(FACE, u('uGrid uSolid uFill')),
    fill: mat(FILL, u('uCol uFill')),
    system: mat(FORCES + SYSTEM, u('uFace uSolid uMove')),
    solve: mat(SOLVE, { ...u('uSys uSolid uPress'), uOdd: { value: 0 }, uShift: { value: new THREE.Vector3() } }),
    project: mat(FORCES + PROJECT, u('uFace uSolid uMove uSys uPress')),
    g2p: mat(LIMB + G2P, { ...limb, ...u('uPos uVel uNew uFace'), uKick: { value: new THREE.Vector3() } }),
    column: mat(COLUMN, u('uNew uFace uSolid')),
    soften: mat(SOFTEN, u('uCol uFill')),
    froth: mat(FROTH, { ...u('uPos uVel uFoamP uFoamV uSurf uNew'), uLive: { value: 1 } }),
    ball: mat(BALL_F, { ...u('uPos uVel uSurf uOut'), uView: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() }, uSize: { value: new THREE.Vector2(SW, SH) } }, BALL_V, { depthTest: true, depthWrite: true }),
    smooth: mat(SMOOTH, { ...u('uZ'), uDir: { value: new THREE.Vector2() }, uProj: { value: null }, uSize: { value: new THREE.Vector2(SW, SH) } }),
    normal: mat(NORMAL, { ...u('uZ'), uProj: { value: null }, uProjInv: { value: new THREE.Matrix4() }, uSize: { value: new THREE.Vector2(SW, SH) } }),
  };
  for (const k in M) M[k].name = `flip-${k}`; // 量每一步用时时认名字
  let only = null; // 空跑时只跑这一步，见 rehearse
  function run(m, to, values, mesh = full, wipe = false) {
    if (only && m !== only) return;
    for (const k in values) M[m].uniforms[k].value = values[k];
    mesh.material = M[m]; mesh.visible = true;
    renderer.setRenderTarget(to);
    if (wipe) renderer.clear(true, wipe === 'z', false);
    renderer.render(scene, eye);
    mesh.visible = false;
  }

  const base = shared.uBase.value;
  const last = new THREE.Vector3(), shift = M.solve.uniforms.uShift.value;
  const place = (x, z) => { last.copy(base); base.set((Math.round(x / CELL) - NX / 2) * CELL, BED, (Math.round(z / CELL) - NX / 2) * CELL); last.subVectors(base, last).divideScalar(CELL).round(); };
  const keepCol = new THREE.Color();
  const lerpA = v3(), lerpB = v3();
  const tune = { iters, slice: 0.027 }; // 一帧短于 slice 秒就只算一步，再长就算两步
  const flip = {
    tune, sys, materials: Object.values(M), get press() { return press[0]; },
    grid, face, flow, solid, out, sheet, base, limb, count: COUNT, foamSize: [FW, FH],
    get parts() { return parts[0]; },
    get froth() { return froth[0]; },
    seed(x, z) {
      place(x, z);
      shared.uSeed.value = Math.floor(Math.random() * 1e6);
      run('seed', parts[0]);
      renderer.getClearColor(keepCol); const keepA = renderer.getClearAlpha();
      renderer.setClearColor(0xff0000, 1); renderer.setRenderTarget(fill[0]); renderer.clear(true, false, false);
      renderer.setClearColor(keepCol, keepA);
      for (const p of press) { renderer.setRenderTarget(p); renderer.clear(true, false, false); }
    },
    // limbs：六段腿 [{ a, b, a0, b0, ra, rb }]，a0、b0 是上一帧的位置
    step(dt, n, x, z, limbs, kick = 0) {
      place(x, z);
      const h = dt / n;
      shared.uDt.value = h;
      for (let i = 0; i < n; i++) {
        const t = (i + 1) / n;
        limbs.forEach((l, k) => {
          lerpA[k].lerpVectors(l.a0, l.a, t); lerpB[k].lerpVectors(l.b0, l.b, t);
          limb.uA.value[k].set(lerpA[k].x, lerpA[k].y, lerpA[k].z, l.ra); limb.uB.value[k].set(lerpB[k].x, lerpB[k].y, lerpB[k].z, l.rb);
          limb.uVA.value[k].subVectors(l.a, l.a0).divideScalar(dt).clampLength(0, 5); limb.uVB.value[k].subVectors(l.b, l.b0).divideScalar(dt).clampLength(0, 5);
        });
        shared.uSeed.value = (shared.uSeed.value + 1) % 1e6;
        const [uPos, uVel] = parts[0].textures, uSolid = solid.textures[0], uMove = solid.textures[1], uFace = face.texture;
        run('p2g', layers, { uPos, uVel }, splat, true);
        run('gather', grid, { uLo: layers.textures[0], uHi: layers.textures[1] });
        run('solid', solid);
        run('face', face, { uGrid: grid.texture, uSolid, uFill: fill[0].texture });
        M.g2p.uniforms.uKick.value.set(x, z, i ? 0 : kick);
        run('system', sys, { uFace, uSolid, uMove });
        for (let k = 0; k < tune.iters * 2; k++) {
          if (i || k) shift.set(0, 0, 0); else shift.copy(last);
          run('solve', press[1], { uSys: sys.texture, uSolid, uPress: press[0].texture, uOdd: k & 1 });
          press.reverse();
        }
        run('project', flow, { uFace, uSolid, uMove, uSys: sys.texture, uPress: press[0].texture });
        run('g2p', parts[1], { uPos, uVel, uNew: flow.texture, uFace });
        parts.reverse();
      }
      run('column', col, { uNew: flow.texture, uFace: face.texture, uSolid: solid.textures[0] });
      run('fill', fill[1], { uCol: col.texture, uFill: fill[0].texture }); fill.reverse();
      run('soften', out, { uCol: col.texture, uFill: fill[0].texture });
      shared.uDt.value = dt;
    },
    bubble(dt, live) {
      shared.uDt.value = dt;
      shared.uSeed.value = (shared.uSeed.value + 1) % 1e6;
      const [uPos, uVel] = parts[0].textures, [uFoamP, uFoamV] = froth[0].textures;
      run('froth', froth[1], { uPos, uVel, uFoamP, uFoamV, uSurf: surf.texture, uNew: flow.texture, uLive: live ? 1 : 0 });
      froth.reverse();
    },
    draw(view, proj, projInv) {
      const [uPos, uVel] = parts[0].textures;
      M.ball.uniforms.uView.value.copy(view); M.ball.uniforms.uProj.value.copy(proj);
      M.smooth.uniforms.uProj.value = M.normal.uniforms.uProj.value = M.ball.uniforms.uProj.value;
      M.normal.uniforms.uProjInv.value.copy(projInv);
      run('ball', zA, { uPos, uVel, uSurf: surf.texture, uOut: out.texture }, balls, 'z');
      const dir = M.smooth.uniforms.uDir.value;
      for (const w of [1, 0.4]) {
        dir.set(w, 0); run('smooth', zB, { uZ: zA.texture });
        dir.set(0, w); run('smooth', zA, { uZ: zB.texture });
      }
      run('normal', sheet, { uZ: zA.texture });
    },
    // 踩进水之前先空跑一遍，一次只跑一种，返回一串要分开调的函数
    rehearse() {
      const o = new THREE.Vector3(), still = Array.from({ length: LIMBS }, () => ({ a: o, b: o, a0: o, b0: o, ra: 0, rb: 0 })), eye = new THREE.Matrix4();
      return Object.keys(M).map((name) => () => {
        only = name;
        flip.seed(0, 0);
        flip.step(1 / 60, 1, 0, 0, still);
        flip.bubble(1 / 60, false);
        flip.draw(eye, eye, eye);
        only = null;
      });
    },
  };
  return flip;
}
