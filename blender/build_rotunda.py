"""圆形展馆：建模、预览渲染、烘焙光影、导出。

blender -b -P blender/build_rotunda.py -- preview           只渲染预览图
blender -b -P blender/build_rotunda.py -- bake [采样数]      烘焙光影并导出到 public/models/hall/

坐标按网页里的写：x 向东，y 向上，z 向南；正北（-z）是大窗。单位是米。
尺寸和 src/hall.js 开头的几个数保持一致，改一处要同时改另一处。
"""
import bpy, bmesh, math, os, sys
import numpy as np
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else ['preview']
OUT = os.path.join(ROOT, 'public', 'models', 'hall')
TMP = os.path.join(ROOT, 'blender', '_render')
os.makedirs(TMP, exist_ok=True)

pi, sin, cos = math.pi, math.sin, math.cos
R, N = 13.0, 10
BAY = 2 * pi / N
H_WAIN, H_WALL, H_CORN = 1.1, 7.6, 9.1
DOME_R, DOME_Y, DOME_H = 12.7, 9.2, 6.8
NICHE_D = 16.3
NICHE_W, NICHE_S = 2.35, 3.7
EXHIBIT = {'course': -2, 'contest': -1, 'site': 1, 'game': 2}  # 课程设计、竞赛、网站和工具、游戏

# ------------------------------------------------------------ 材质
MATS = {  # 颜色, 金属度, 粗糙度
    'Plaster': ('#e8e0d0', 0, .7), 'Stone': ('#f3eee4', 0, .45), 'Navy': ('#143a5e', 0, .45),
    'NavyDeep': ('#0c2540', 0, .5), 'Gold': ('#dcae52', 1, .28),
    'FloorLight': ('#ebe5da', 0, .2), 'FloorMid': ('#9db0c0', 0, .2), 'FloorDark': ('#173c61', 0, .2),
    'FloorGold': ('#dcae52', 1, .25), 'Leaf': ('#3d7d53', 0, .8), 'Cushion': ('#1f5788', 0, .85),
    'Pcb': ('#0f5a45', 0, .4), 'Black': ('#14171c', 0, .4), 'Silver': ('#c9d0d8', 1, .3),
    'Paper': ('#f4f1ea', 0, .7),
    'Cobble': ('#8b8f94', 0, .85), 'CobbleDark': ('#686d73', 0, .85), 'Plank': ('#b98f57', 0, .75), 'PlankDark': ('#8f6a3b', 0, .75),
    'Grass': ('#6f9f48', 0, .9), 'Dirt': ('#7b5a3e', 0, .9), 'Ice': ('#bfe4f4', 0, .12),
    'Lamp': ('#ffd9a0', 0, .5), 'Glow': ('#9fd8ff', 0, .5),
}
MAT_IDX = {n: i for i, n in enumerate(MATS)}


def lin(hexs):
    c = [int(hexs[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c]


# ------------------------------------------------------------ 几何收集
class Group:
    def __init__(self, name):
        self.name, self.v, self.f, self.m = name, [], [], []


FLOOR, ARCH, PROPS = Group('HALL_floor'), Group('HALL_arch'), Group('HALL_props')
XF = [None]  # 当前附加变换，做迷你模型时用


def put(g, mat, verts, faces, ref=None, solid=False):
    vs = [Vector(p) for p in verts]
    fs = [list(f) for f in faces]
    if solid:
        bm = bmesh.new()
        bv = [bm.verts.new(p) for p in vs]
        for f in fs:
            try:
                bm.faces.new([bv[i] for i in f])
            except ValueError:
                pass
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.verts.index_update()
        fs = [[v.index for v in f.verts] for f in bm.faces]
        bm.free()
    elif ref is not None:
        for f in fs:
            c = sum((vs[i] for i in f), Vector()) / len(f)
            n = Vector()
            for i in range(len(f)):
                a, b = vs[f[i]], vs[f[(i + 1) % len(f)]]
                n += (a - c).cross(b - c)
            r = ref(c) if callable(ref) else Vector(ref)
            if n.dot(r - c) < 0:
                f.reverse()
    if XF[0]:
        vs = [Vector(XF[0](p)) for p in vs]
    o = len(g.v)
    g.v += [(p.x, -p.z, p.y) for p in vs]
    g.f += [[i + o for i in f] for f in fs]
    g.m += [MAT_IDX[mat]] * len(fs)


def P(th, r, y):
    return (r * sin(th), y, -r * cos(th))


def frame(k):
    th = k * BAY
    return lambda s, y, d: (d * sin(th) + s * cos(th), y, -d * cos(th) + s * sin(th))


def grid(a, b):
    return [(i * b + j, i * b + j + 1, (i + 1) * b + j + 1, (i + 1) * b + j) for i in range(a - 1) for j in range(b - 1)]


def surf(g, mat, rows, ref):
    b = len(rows[0])
    put(g, mat, [p for r in rows for p in r], grid(len(rows), b), ref)


def lathe(g, mat, prof, seg=96, at=(0, 0), closed=True, t0=0, t1=2 * pi, frm=None):
    full = abs(t1 - t0 - 2 * pi) < 1e-6
    n = seg if full else seg + 1
    rows = [[(at[0] + r * sin(t0 + (t1 - t0) * i / seg), y, at[1] - r * cos(t0 + (t1 - t0) * i / seg)) for r, y in prof] for i in range(n)]
    m = len(prof)
    fs = []
    for i in range(seg):
        i2 = (i + 1) % n
        for j in range(m if closed else m - 1):
            j2 = (j + 1) % m
            fs.append((i * m + j, i * m + j2, i2 * m + j2, i2 * m + j))
    if not full and closed:
        fs += [tuple(range(m)), tuple((n - 1) * m + j for j in range(m))]
    pts = [p for r in rows for p in r]
    if frm:
        pts = [frm(*p) for p in pts]
    put(g, mat, pts, fs, solid=True)


def box(g, mat, fr, c, size, bev=.015):
    """fr 把局部 (横, 高, 深) 变成世界坐标"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    if bev:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bev, min(size) * .3), segments=1, affect='EDGES')
    bm.verts.index_update()
    vs = [fr(c[0] + v.co.x, c[1] + v.co.y, c[2] + v.co.z) for v in bm.verts]
    fs = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    put(g, mat, vs, fs, solid=True)


def tube(g, mat, pts, rad, seg=10, closed=False):
    pts = [Vector(p) for p in pts]
    n = len(pts)
    vs, fs = [], []
    up = Vector((.13, 1, .07)).normalized()
    for i, p in enumerate(pts):
        a = pts[(i - 1) % n] if closed or i else p
        b = pts[(i + 1) % n] if closed or i < n - 1 else p
        t = (b - a).normalized()
        x = t.cross(up).normalized()
        y = x.cross(t)
        for j in range(seg):
            q = 2 * pi * j / seg
            vs.append(p + (x * cos(q) + y * sin(q)) * rad)
    for i in range(n if closed else n - 1):
        for j in range(seg):
            i2, j2 = (i + 1) % n, (j + 1) % seg
            fs.append((i * seg + j, i * seg + j2, i2 * seg + j2, i2 * seg + j))
    put(g, mat, vs, fs, solid=True)


# ------------------------------------------------------------ 建筑
def arch(w, s, y0=0., n=32):
    return [(-w, y0), (-w, (y0 + s) / 2)] + [(-w * cos(pi * i / n), s + w * sin(pi * i / n)) for i in range(n + 1)] + [(w, (y0 + s) / 2), (w, y0)]


def on_wall(k, u, y, r=R):
    return P(k * BAY + u / R, r, y)


AXIS = lambda c: Vector((0, c.y, 0))


def wall_bay(g, k, w, s, y0=0., n=32, m=4):
    half = R * BAY / 2
    us = list(np.linspace(-half, -w, m)) + [-w * cos(pi * i / n) for i in range(1, n)] + list(np.linspace(w, half, m))
    for a, b in zip(us, us[1:]):
        inside = abs((a + b) / 2) < w
        low = lambda u: s + math.sqrt(max(0, w * w - u * u))
        bands = []
        if inside:
            bands.append(('Plaster', low(a), low(b), H_WALL))
            if y0:
                bands.append(('Navy', 0, 0, y0))
        else:
            bands += [('Navy', 0, 0, H_WAIN), ('Plaster', H_WAIN, H_WAIN, H_WALL)]
        for mat, ya, yb, yt in bands:
            put(g, mat, [on_wall(k, a, ya), on_wall(k, b, yb), on_wall(k, b, yt), on_wall(k, a, yt)], [(0, 1, 2, 3)], AXIS)
    if not XF[0]:  # 墙裙压条
        for a, b in ((-half, -w - .34), (w + .34, half)):
            lathe(g, 'Gold', [(R + .02, H_WAIN - .05), (R - .07, H_WAIN - .05), (R - .07, H_WAIN + .03), (R + .02, H_WAIN + .03)], 8,
                  t0=k * BAY + a / R, t1=k * BAY + b / R)


def opening(g, k, pts, depth, mat):
    """洞口内侧：从弧形墙面一直推到 depth 处的平面"""
    fr = frame(k)
    rows = [[on_wall(k, u, y) for u, y in pts]] + [[fr(u, y, R + (depth - R) * t) for u, y in pts] for t in (.5, 1)]
    surf(g, mat, rows, Vector(fr(0, 2.4, (R + depth) / 2)))


def sill(g, mat, k, w, depth, y):
    fr = frame(k)
    us = np.linspace(-w, w, 9)
    surf(g, mat, [[on_wall(k, u, y) for u in us], [fr(u, y, depth) for u in us]], Vector((0, 99, 0)))


def trim(g, k, pts, o0, o1, proud, mat):
    """沿拱边走一圈的线脚，o0、o1 是离洞口边缘的距离"""
    rows = []
    n = len(pts)
    for i, (u, y) in enumerate(pts):
        a, b = pts[max(0, i - 1)], pts[min(n - 1, i + 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        l = math.hypot(tx, ty)
        nx, ny = -ty / l, tx / l
        c = [(o0, R + .03), (o0, R - proud), (o1, R - proud), (o1, R + .03)]
        rows.append([on_wall(k, u + nx * o, y + ny * o, r) for o, r in c])
    m = 4
    fs = [(i * m + j, i * m + (j + 1) % m, (i + 1) * m + (j + 1) % m, (i + 1) * m + j) for i in range(n - 1) for j in range(m)]
    put(g, mat, [p for r in rows for p in r], fs + [(0, 1, 2, 3), tuple((n - 1) * m + j for j in range(m))], solid=True)


def mullions(g, k, w, s, y0, d, cols, mat='Gold', t=.07):
    fr = frame(k)
    top = lambda u: s + math.sqrt(max(0, w * w - u * u))
    for i in range(1, cols):
        u = -w + 2 * w * i / cols
        box(g, mat, fr, (u, (y0 + top(u)) / 2, d), (t, top(u) - y0, t), 0)
    y = y0 + (s - y0) / 3
    while y < s + .01:
        box(g, mat, fr, (0, y, d), (2 * w, t, t), 0)
        y += (s - y0) / 3
    for rr in (w - .04, w * .55):  # 拱头里的同心弧
        tube(g, mat, [fr(-rr * cos(pi * i / 24), s + rr * sin(pi * i / 24), d) for i in range(25)], t * .55, 6)
    for i in range(1, 6):
        q = pi * i / 6
        tube(g, mat, [fr(-w * .55 * cos(q), s + w * .55 * sin(q), d), fr(-w * cos(q), s + w * sin(q), d)], t * .45, 6)


def column(g, th, r=12.35, h=H_WALL):
    x, _, z = P(th, r, 0)
    fr = lambda a, y, b: (x + a * cos(th) + b * sin(th), y, z + a * sin(th) - b * cos(th))
    box(g, 'Stone', fr, (0, .11, 0), (1.0, .22, 1.0), .02)
    lathe(g, 'Gold', [(0, .22), (.47, .22), (.50, .28), (.47, .34), (0, .34)], 32, (x, z))
    lathe(g, 'Stone', [(.45, .34), (.43, .46), (.385, .54), (.375, .7), (.375, 2.6), (.355, 4.8), (.325, h - .75)], 32, (x, z), closed=False)
    lathe(g, 'Gold', [(0, h - .78), (.36, h - .78), (.385, h - .73), (.36, h - .68), (0, h - .68)], 32, (x, z))
    lathe(g, 'Stone', [(.33, h - .68), (.34, h - .5), (.41, h - .34), (.52, h - .22)], 32, (x, z), closed=False)
    lathe(g, 'Gold', [(0, h - .22), (.54, h - .22), (.54, h - .16), (0, h - .16)], 32, (x, z))
    box(g, 'Stone', fr, (0, h - .08, 0), (1.12, .16, 1.12), .02)
    box(g, 'Stone', fr, (0, h / 2, .56), (.86, h, .16), .02)  # 贴墙壁柱


def dome(g, seg=96, ribs=20, full=True):
    q = lambda a: (DOME_R * cos(a), DOME_Y + DOME_H * sin(a))
    A0, A1 = math.radians(15), math.radians(80)
    band = [q(A0 * i / 5) for i in range(6)]
    if full:
        rows = [[P(2 * pi * i / seg, r, y) for r, y in band] for i in range(seg + 1)]
        surf(g, 'Plaster', rows, Vector((0, 8, 0)))
    for a, wd, mat in ((A0, .16, 'Gold'), (math.radians(33), .09, 'Stone'), (math.radians(50), .09, 'Stone'), (math.radians(66), .09, 'Stone'), (A1, .2, 'Gold')):
        r, y = q(a)
        lathe(g, mat, [(r - wd, y - wd), (r + wd, y - wd), (r + wd, y + wd), (r - wd, y + wd)], seg)
    for i in range(ribs):
        th = (i + .5) * 2 * pi / ribs
        big = i % 2 == 0 if ribs == 20 else True
        wd, dp = (.15, .26) if big else (.07, .14)
        rows = []
        for j in range(19):
            a = A0 + (A1 - A0) * j / 18
            r, y = q(a)
            for off, inn in ((-wd, 0), (wd, 0), (wd, dp), (-wd, dp)):
                rr, yy = r - inn * cos(a), y - inn * sin(a)
                x, _, z = P(th, rr, 0)
                rows.append((x + off * cos(th), yy, z + off * sin(th)))
        fs = [(j * 4 + m, j * 4 + (m + 1) % 4, j * 4 + 4 + (m + 1) % 4, j * 4 + 4 + m) for j in range(18) for m in range(4)]
        put(g, 'Stone', rows, fs, solid=True)
        if big and full:  # 肋条下沿的金线
            tube(g, 'Gold', [P(th, q(A0 + (A1 - A0) * j / 18)[0] - (dp + .02) * cos(A0 + (A1 - A0) * j / 18),
                               q(A0 + (A1 - A0) * j / 18)[1] - (dp + .02) * sin(A0 + (A1 - A0) * j / 18)) for j in range(19)], .035, 6)


def floor():
    SEG = 240
    ang = [2 * pi * i / SEG for i in range(SEG + 1)]
    up = Vector((0, 99, 0))

    def ring(r0, r1, matf):
        for i in range(SEG):
            a, b = ang[i], ang[i + 1]
            f0 = r0 if callable(r0) else (lambda t: r0)
            f1 = r1 if callable(r1) else (lambda t: r1)
            m = matf(i) if callable(matf) else matf
            put(FLOOR, m, [P(a, f0(a), 0), P(b, f0(b), 0), P(b, f1(b), 0), P(a, f1(a), 0)], [(0, 1, 2, 3)], up)

    def star(tip, val, off=0.):
        """十角星的边：角尖和凹处之间拉直线"""
        def f(t):
            q = ((t - off) / BAY) % 1
            q = min(q, 1 - q) * BAY  # 离最近角尖的角度
            a, b, h = tip, val, BAY / 2
            return a * b * sin(h) / (a * sin(q) + b * sin(h - q))
        return f

    sec = SEG // N
    side = lambda i: (i % sec) < sec // 2
    tip = star(8.15, 5.5)
    short = star(6.9, 4.95, BAY / 2)
    ring(3.4, 3.75, 'FloorDark')
    ring(3.75, 3.85, 'FloorGold')
    ring(3.85, 4.6, 'FloorLight')
    ring(4.6, 4.68, 'FloorGold')
    mn = lambda t: min(tip(t), 99)
    ring(4.68, mn, lambda i: 'FloorDark' if side(i) else 'FloorMid')
    mx = lambda t: max(tip(t), short(t))
    ring(mn, mx, lambda i: 'FloorGold')
    ring(mx, 8.45, 'FloorLight')
    ring(8.45, 8.55, 'FloorGold')
    # 大块石板，放射缝压金线
    for r0, r1 in ((8.55, 11.2),):
        for i in range(SEG):
            q = i % (sec // 2)
            ring_m = 'FloorLight'
            a, b = ang[i], ang[i + 1]
            if q == 0:
                w = .022
                a2 = a + w * 2 / 10
                put(FLOOR, 'FloorGold', [P(a, r0, 0), P(a2 * 1, r0, 0), P(a2, r1, 0), P(a, r1, 0)], [(0, 1, 2, 3)], up)
                a = a2
            put(FLOOR, ring_m, [P(a, r0, 0), P(b, r0, 0), P(b, r1, 0), P(a, r1, 0)], [(0, 1, 2, 3)], up)
    ring(11.2, 11.28, 'FloorGold')
    ring(11.28, 12.0, 'FloorDark')
    ring(12.0, 12.08, 'FloorGold')
    ring(12.08, R, 'FloorLight')


def building():
    floor()
    for k in range(-4, 6):
        kk = abs(k)
        if k == 0:
            w, s, y0, d = 2.95, 4.0, .45, 14.0
        elif kk in (1, 2):
            w, s, y0, d = NICHE_W, NICHE_S, 0, NICHE_D
        elif kk in (3, 4):
            w, s, y0, d = 1.9, 4.1, .45, 13.9
        else:
            w, s, y0, d = 1.75, 3.1, 0, 13.7
        pts = arch(w, s, y0)
        wall_bay(ARCH, k, w, s, y0)
        opening(ARCH, k, pts, d, 'Plaster')
        trim(ARCH, k, pts, 0, .07, .13, 'Gold')
        trim(ARCH, k, pts, .07, .30, .08, 'Stone')
        trim(ARCH, k, pts, .30, .34, .10, 'Gold')
        fr = frame(k)
        if y0:
            sill(ARCH, 'Stone', k, w, d, y0)
            mullions(ARCH, k, w, s, y0, d - .12, 6 if k == 0 else 4)
        else:
            sill(FLOOR, 'FloorLight', k, w, d, 0)
            # 龛底、门扇
            back = [fr(u, y, d) for u, y in pts]
            put(ARCH, 'NavyDeep' if kk < 5 else 'Navy', back, [tuple(range(len(back)))], Vector((0, 2, 0)))
        if kk == 5:
            for sx in (-1, 1):
                for yy, hh in ((.95, 1.5), (2.55, 1.3)):
                    box(ARCH, 'Gold', fr, (sx * .85, yy, d - .03), (1.35, hh, .05), 0)
                    box(ARCH, 'NavyDeep', fr, (sx * .85, yy, d - .05), (1.23, hh - .12, .06), .02)
                lathe(ARCH, 'Gold', [(0, -.05), (.05, -.05), (.05, .05), (0, .05)], 12, frm=lambda a, y, b, sx=sx, fr=fr: fr(sx * .12 + a, 1.75 + y * 4, d - .13 + b))
            box(ARCH, 'Gold', fr, (0, 1.65, d - .04), (.05, 3.3, .08), 0)
        # 龛上方的名牌底板（文字在网页里画）
        if kk in (1, 2):
            box(ARCH, 'Gold', lambda s_, y, q, k=k: on_wall(k, s_, y, R - .10 + q), (0, 6.82, 0), (3.5, .74, .1), .02)
            box(ARCH, 'NavyDeep', lambda s_, y, q, k=k: on_wall(k, s_, y, R - .15 + q), (0, 6.82, 0), (3.36, .60, .06), .01)
        column(ARCH, (k + .5) * BAY)
    # 檐口：压线、深蓝檐壁、金色焊盘、挑檐
    lathe(ARCH, 'Gold', [(R, 7.58), (12.70, 7.58), (12.70, 7.70), (R, 7.70)], 160)
    lathe(ARCH, 'Navy', [(R, 7.70), (12.78, 7.70), (12.78, 8.52), (R, 8.52)], 160)
    lathe(ARCH, 'Gold', [(R, 8.52), (12.66, 8.52), (12.62, 8.62), (R, 8.62)], 160)
    lathe(ARCH, 'Stone', [(R, 8.62), (12.55, 8.62), (12.40, 8.78), (12.10, 8.86), (12.10, 9.02), (12.25, 9.05), (12.3, 8.95), (R, 8.95)], 160)
    for i in range(100):
        th = 2 * pi * (i + .5) / 100
        x, _, z = P(th, 12.76, 0)
        fr = lambda a, y, b, th=th, x=x, z=z: (x + a * cos(th) + b * sin(th), y, z + a * sin(th) - b * cos(th))
        box(ARCH, 'Gold', fr, (0, 8.11, 0), (.20, .44, .05), .015)
    dome(ARCH)
    # 水池边
    lathe(ARCH, 'Stone', [(3.42, 0), (3.42, .10), (3.34, .14), (3.34, .36), (3.46, .40), (3.46, .48), (2.92, .48), (2.92, .1), (3.1, 0)], 120)
    lathe(ARCH, 'Gold', [(3.345, .20), (3.36, .20), (3.36, .26), (3.345, .26)], 120)
    # 吊灯：两圈金环，灯在下沿
    for r, y in ((4.3, 7.7), (2.7, 8.5)):
        lathe(ARCH, 'Gold', [(r - .07, y), (r + .07, y), (r + .07, y + .16), (r - .07, y + .16)], 96)
        lathe(ARCH, 'Lamp', [(r - .045, y - .05), (r + .045, y - .05), (r + .045, y), (r - .045, y)], 96)
    for i in range(5):
        th = (i + .5) * 2 * pi / 5
        tube(ARCH, 'Gold', [P(th, 4.3, 7.8), P(th, 2.7, 8.6), P(th, 1.6, 15.7)], .018, 6)
    # 南半边的弧形长凳和盆栽
    for k in (-3.5, 3.5, -2.98, 2.98) if False else (-3.5, 3.5):
        c = k * BAY
        a0, a1 = c - .34, c + .34
        lathe(ARCH, 'Cushion', [(9.35, .40), (9.95, .40), (9.98, .46), (9.95, .54), (9.35, .54), (9.32, .46)], 24, t0=a0, t1=a1)
        lathe(ARCH, 'Gold', [(9.32, .34), (9.98, .34), (9.98, .40), (9.32, .40)], 24, t0=a0, t1=a1)
        for q in (a0 + .06, c, a1 - .06):
            lathe(ARCH, 'Stone', [(9.45, 0), (9.85, 0), (9.85, .34), (9.45, .34)], 3, t0=q - .015, t1=q + .015)
    rng = np.random.default_rng(3)
    for k in (-3.5, -4.5, 3.5, 4.5, -2.5, 2.5):
        x, _, z = P(k * BAY, 11.25, 0)
        lathe(ARCH, 'Stone', [(0, 0), (.30, 0), (.30, .07), (.24, .12), (.36, .58), (.42, .62), (.42, .70), (.34, .70), (.32, .62), (0, .62)], 28, (x, z))
        lathe(ARCH, 'Gold', [(.33, .50), (.365, .50), (.375, .55), (.34, .55)], 28, (x, z))
        tube(ARCH, 'Leaf', [(x, .6, z), (x, 1.5, z)], .035, 6)
        for cy, rr in ((1.22, .46), (1.95, .34), (2.45, .22)):
            bm = bmesh.new()
            bmesh.ops.create_icosphere(bm, subdivisions=3, radius=rr)
            bm.verts.index_update()
            vs = [Vector((v.co.x, v.co.z, v.co.y)) * (1 + .10 * rng.random()) + Vector((x, cy, z)) for v in bm.verts]
            put(ARCH, 'Leaf', vs, [[v.index for v in f.verts] for f in bm.faces], solid=True)
            bm.free()


# ------------------------------------------------------------ 展品
def pedestal(fr, s, d, w, h, dp):
    box(PROPS, 'Stone', fr, (s, .06, d), (w + .16, .12, dp + .16))
    box(PROPS, 'Navy', fr, (s, h / 2, d), (w, h - .1, dp))
    box(PROPS, 'Gold', fr, (s, h - .13, d), (w + .02, .035, dp + .02), .005)
    box(PROPS, 'Gold', fr, (s, .15, d), (w + .02, .035, dp + .02), .005)
    box(PROPS, 'Stone', fr, (s, h - .03, d), (w + .12, .07, dp + .12))


def panel(fr, s, y, w, h):
    box(PROPS, 'Gold', fr, (s, y, NICHE_D - .05), (w + .16, h + .16, .08), .02)
    box(PROPS, 'Black', fr, (s, y, NICHE_D - .09), (w + .08, h + .08, .06), .01)


def tilted(fr, s, y, d, deg):
    """斜放的板子：返回 bb(横, 板面向上, 离板面高度)，原点在板子下沿正中"""
    t = math.radians(deg)
    return lambda a, b, c: fr(s + a, y + b * cos(t) + c * sin(t), d + b * sin(t) - c * cos(t))


def cubes(fr, o, u, cells):
    """方块堆：cells 是 {(横, 高, 深): 材质}，只留露在外面的面。o 是底面正中"""
    side = {(-1, 0, 0): (0, 4, 6, 2), (1, 0, 0): (1, 3, 7, 5), (0, -1, 0): (0, 1, 5, 4), (0, 1, 0): (2, 6, 7, 3), (0, 0, -1): (0, 2, 3, 1), (0, 0, 1): (4, 5, 7, 6)}
    by = {}
    for (i, j, k), mat in cells.items():
        for (a, b, c), quad in side.items():
            if (i + a, j + b, k + c) in cells:
                continue
            vs, fs = by.setdefault(mat, ([], []))
            fs.append([len(vs) + n for n in range(4)])
            mid = Vector(fr(o[0] + (i + .5 + a) * u, o[1] + (j + .5 + b) * u, o[2] + (k + .5 + c) * u))
            pts = [Vector(fr(o[0] + (i + (q & 1)) * u, o[1] + (j + (q >> 1 & 1)) * u, o[2] + (k + (q >> 2)) * u)) for q in quad]
            if (pts[1] - pts[0]).cross(pts[2] - pts[0]).dot(mid - pts[0]) < 0:
                pts.reverse()
            vs += pts
    for mat, (vs, fs) in by.items():
        put(PROPS, mat, vs, fs)


def crystal(fr, s, y, d, r, h, lean=0.):
    """两头尖的冰晶，底尖在 y"""
    ring = [fr(s + lean * .4 + r * cos(pi / 4 + i * pi / 2), y + h * .4, d + r * sin(pi / 4 + i * pi / 2)) for i in range(4)]
    vs = [fr(s, y, d), fr(s + lean, y + h, d)] + ring
    put(PROPS, 'Ice', vs, [(0, 2 + i, 2 + (i + 1) % 4) for i in range(4)] + [(1, 2 + (i + 1) % 4, 2 + i) for i in range(4)], solid=True)


def course():
    fr = frame(EXHIBIT['course'])
    panel(fr, 0, 2.98, 3.4, 1.913)
    for s in (-1.05, 1.05):
        pedestal(fr, s, 14.45, 1.5, .95, 1.0)
    # 自动拨号机：上面两只数码管是第几位，右边一只是号码，下面四排小开关定号码（示意模型，数字在网页里画）
    bb = tilted(fr, -1.05, 1.0, 14.12, 42)
    W, H = 1.32, .94
    b3 = lambda mat, a, b, sx, sy, sc, z=0., bev=.006: box(PROPS, mat, bb, (a, b, .025 + z + sc / 2), (sx, sy, sc), bev)
    box(PROPS, 'Pcb', bb, (0, H / 2, 0), (W, H, .05), .008)
    for a, b, w, h in ((-.46, .74, .19, .27), (-.24, .74, .19, .27), (.45, .69, .27, .37)):
        b3('Paper', a, b, w, h, .07)
        b3('Black', a, b, w - .03, h - .03, .012, .066, 0)
    for r in range(4):
        y = .42 - r * .105
        b3('Cushion', -.17, y, .80, .066, .045)
        for i in range(12):
            b3('Paper', -.17 - .352 + i * .064, y + (.011 if (i * 7 + r * 5) % 3 else -.011), .024, .026, .014, .045, 0)
        b3('Black', .40, y, .22, .066, .035)
        for i in range(6):
            for sy in (-1, 1):
                b3('Silver', .315 + i * .034, y + sy * .042, .012, .022, .014, bev=0)
    for a in (.0, .16):
        b3('Black', a, .74, .09, .22, .04)
        for i in range(7):
            for sx in (-1, 1):
                b3('Silver', a + sx * .056, .655 + i * .028, .026, .011, .014, bev=0)
    b3('Silver', .585, .14, .09, .09, .03)
    lathe(PROPS, 'Gold', [(0, .05), (.028, .05), (.028, .085), (0, .085)], 16, frm=lambda x, y, z: bb(.585 + x, .14 + z, y))
    for sx in (-1, 1):
        for sy in (.045, H - .045):
            lathe(PROPS, 'Gold', [(0, .02), (.026, .02), (.026, .033), (0, .033)], 14, frm=lambda x, y, z, a=sx * .615, b=sy: bb(a + x, b + z, y))
    for sx in (-1.45, -.65):
        tube(PROPS, 'Gold', [fr(sx, .98, 14.14), fr(sx, .98, 14.85), fr(sx, 1.62, 14.74)], .02, 8)
    # 函数发生器：示波器上看波形（屏幕在网页里画）
    o, y0 = 1.05, 1.03
    bx = lambda mat, a, b, d, sx, sy, sd, bev=.012: box(PROPS, mat, fr, (o + a, y0 + b, d), (sx, sy, sd), bev)
    bx('Paper', 0, .42, 14.60, 1.32, .80, .46, .035)
    bx('NavyDeep', 0, .42, 14.365, 1.25, .73, .02, .006)
    bx('Black', -.17, .45, 14.35, .84, .58, .03, .01)
    knob = lambda a, b, r, h, mat: lathe(PROPS, mat, [(0, 0), (r, 0), (r * .86, h), (0, h)], 20, frm=lambda x, y, z: fr(o + a + x, y0 + b + z, 14.355 - y))
    for a, b, r in ((.36, .66, .05), (.52, .66, .05), (.36, .49, .05), (.52, .49, .05), (.36, .33, .036), (.52, .33, .036)):
        knob(a, b, r, .05, 'Silver')
    for i in range(4):
        bx('Gold' if i == 0 else 'Paper', .325 + i * .077, .225, 14.35, .05, .03, .02, .004)
    for a in (-.45, -.17, .11, .44):
        knob(a, .115, .034, .06, 'Gold')
    for sx in (-1, 1):
        bx('Black', sx * .5, -.01, 14.60, .16, .08, .34, .01)
        tube(PROPS, 'Black', [fr(o + sx * .66, y0 + .58, 14.62), fr(o + sx * .69, y0 + .76, 14.70), fr(o + sx * .60, y0 + .85, 14.74), fr(o, y0 + .85, 14.74)], .02, 8)
    for a, end in ((-.45, -.34), (-.17, -.06)):
        tube(PROPS, 'Black', [fr(o + a, y0 + .115, 14.29), fr(o + a, y0 + .10, 14.20), fr(o + a + .03, y0 - .02, 14.10), fr(o + (a + end) / 2 + .10, y0 - .045, 14.03), fr(o + end + .25, y0 - .045, 14.06)], .012, 8)
        tube(PROPS, 'Gold', [fr(o + end + .25, y0 - .045, 14.06), fr(o + end + .37, y0 - .045, 14.08)], .017, 8)


def game():
    fr = frame(EXHIBIT['game'])
    panel(fr, 0, 2.98, 3.4, 1.913)
    for s in (-1.05, 1.05):
        pedestal(fr, s, 14.45, 1.5, .95, 1.0)
    # 星渊：祭坛和冰晶（中间的裂隙和符文环在网页里画，会动）
    o = -1.05
    box(PROPS, 'Cobble', fr, (o, .99, 14.45), (1.16, .08, .84), .01)
    box(PROPS, 'NavyDeep', fr, (o, 1.06, 14.45), (.92, .07, .64), .01)
    box(PROPS, 'Gold', fr, (o, 1.10, 14.45), (.80, .02, .54), .004)
    box(PROPS, 'Ice', fr, (o, 1.13, 14.45), (.48, .06, .32), .01)
    for sx in (-1, 1):
        for sd in (-1, 1):
            box(PROPS, 'Cobble', fr, (o + sx * .50, 1.07, 14.45 + sd * .34), (.10, .10, .10), .008)
            box(PROPS, 'Ice', fr, (o + sx * .50, 1.135, 14.45 + sd * .34), (.05, .035, .05), .004)
        crystal(fr, o + sx * .56, 1.42, 14.42, .052, .28)
        crystal(fr, o + sx * .40, 1.24, 14.22, .034, .18)
        crystal(fr, o + sx * .30, 1.15, 14.50, .030, .20, sx * .09)
    crystal(fr, o, 1.98, 14.45, .055, .24)
    # 联机伙伴和石头小屋：木板打底，石头砌墙，屋顶铺木板
    u, cells = .105, {}
    pick = lambda i, j, k: (i * 37 + j * 91 + k * 53 + i * j * 17 + j * k * 29) % 7 < 3
    for i in range(-7, 7):
        for k in range(-5, 5):
            cells[i, 0, k] = 'Grass'
    x0, x1, z0, z1 = -4, 3, -2, 3
    for i in range(x0, x1 + 1):
        for k in range(z0, z1 + 1):
            if i in (x0, x1) or k in (z0, z1):
                cells[i, 1, k] = 'PlankDark' if pick(i, 1, k) else 'Plank'
                for j in (2, 3, 4, 5):
                    cells[i, j, k] = 'CobbleDark' if pick(i, j, k) else 'Cobble'
            cells[i, 6, k] = 'PlankDark' if k % 2 else 'Plank'
    for j in (1, 2, 3):
        del cells[-1, j, z0]
        cells[-1, j, z0 + 1] = 'Black' if j > 1 else 'PlankDark'
    del cells[-3, 3, z0]
    cells[-3, 3, z0 + 1] = 'Glow'
    for j in (1, 2, 3):
        cells[5, j, 1] = 'PlankDark'
    for i in (4, 5, 6):
        for k in (0, 1, 2):
            for j in (4, 5):
                cells[i, j, k] = 'Leaf'
            if i == 5 or k == 1:
                cells[i, 6, k] = 'Leaf'
    cubes(fr, (1.05, .955, 14.45), u, cells)
    # 门口的小人
    m = lambda mat, a, b, sx, sy, sd: box(PROPS, mat, fr, (1.05 + .20 + a, 1.06 + b, 14.09), (sx, sy, sd), .003)
    for sx in (-1, 1):
        m('Navy', sx * .022, .05, .04, .10, .045)
        m('Plank', sx * .064, .155, .036, .11, .042)
    m('Cushion', 0, .155, .09, .11, .046)
    m('Plank', 0, .25, .085, .08, .085)
    m('Black', 0, .295, .092, .03, .092)


def exhibits():
    # 竞赛：正中是播放器，放大的开发板斜放在台上，连着后面的显示屏
    fr = frame(EXHIBIT['contest'])
    pedestal(fr, 0, 14.35, 2.1, .95, 1.0)
    panel(fr, 0, 2.98, 3.4, 1.913)
    t = math.radians(42)
    o = (0, 1.03, 13.98)

    def bd(a, b, c):  # 板面坐标：横、板面向上、离板面高度
        return fr(o[0] + a, o[1] + b * cos(t) + c * sin(t), o[2] + b * sin(t) - c * cos(t))
    bb = lambda a, b, c: bd(a, b, c)
    W, H = 1.62, 1.0
    b3 = lambda mat, a, b, sx, sy, sc, z=0., bev=.006: box(PROPS, mat, bb, (a, b, .025 + z + sc / 2), (sx, sy, sc), bev)
    box(PROPS, 'Pcb', bb, (0, H / 2, 0), (W, H, .05), .008)
    b3('Black', .05, .52, .34, .34, .055)
    for i in range(11):
        q = -.14 + .028 * i
        for dx, dy, sx, sy in ((.19, q, .05, .014), (-.19, q, .05, .014), (q, .19, .014, .05), (q, -.19, .014, .05)):
            b3('Gold', .05 + dx, .52 + dy, sx, sy, .018, bev=0)
    b3('Black', -.36, .58, .16, .30, .04)
    for i in range(12):
        for sx in (-1, 1):
            b3('Silver', -.36 + sx * .095, .455 + i * .0225, .035, .010, .014, bev=0)
    b3('Silver', .30, .93, .30, .15, .10)
    b3('Black', .30, 1.0, .24, .03, .06, .02)
    b3('Silver', -.56, .16, .30, .26, .035)
    b3('Cushion', -.56, .02, .22, .10, .02, .008)
    b3('Paper', .47, .17, .44, .17, .07)
    b3('Black', .47, .17, .40, .13, .012, .066)
    for i in range(8):
        b3('Paper', -.28 + i * .062, .09, .034, .05, .02)
    for i in range(4):
        b3('Black', -.25 + i * .12, .24, .08, .08, .03)
        b3('Gold', -.25 + i * .12, .24, .035, .035, .02, .03)
    for sx in (-1, 1):
        b3('Black', sx * .755, .56, .07, .72, .05)
        for i in range(16):
            for c in (-.016, .016):
                b3('Gold', sx * .755 + c, .23 + i * .044, .012, .012, .07, .05, bev=0)
    for a, b, r in ((-.52, .90, .05), (-.38, .90, .05), (.56, .80, .04), (.56, .68, .04)):
        lathe(PROPS, 'Silver', [(0, .02), (r, .02), (r, .13), (r * .9, .145), (0, .145)], 16, frm=lambda x, y, z, a=a, b=b: bb(a + x, b + z, y))
    b3('Silver', .36, .48, .12, .05, .035)
    for sx in (-1, 1):
        for sy in (.05, .95):
            lathe(PROPS, 'Gold', [(0, .02), (.032, .02), (.032, .035), (0, .035)], 14, frm=lambda x, y, z, a=sx * .755, b=sy: bb(a + x, b + z, y))
    for sx in (-.5, .5):
        tube(PROPS, 'Gold', [fr(sx, 1.0, 14.0), fr(sx, 1.0, 14.82), fr(sx, 1.75, 14.68)], .022, 8)
    tube(PROPS, 'Black', [fr(.30, 1.82, 14.66), fr(.30, 1.93, 14.82), fr(.36, 1.7, 15.2), fr(.42, 1.2, 15.6), fr(.42, 1.3, 16.0), fr(.40, 1.9, 16.2), fr(.40, 2.1, 16.22)], .028, 8)

    # 两边是奖杯和两枚奖牌
    pedestal(fr, -1.68, 14.75, .7, 1.05, .7)
    x, _, z = fr(-1.68, 0, 14.75)
    lathe(PROPS, 'NavyDeep', [(0, 1.07), (.24, 1.07), (.24, 1.20), (.20, 1.22), (0, 1.22)], 40, (x, z))
    lathe(PROPS, 'Gold', [(0, 1.22), (.17, 1.22), (.16, 1.25), (.07, 1.29), (.035, 1.36), (.05, 1.40), (.035, 1.44), (.05, 1.48), (.16, 1.55), (.215, 1.66), (.235, 1.84),
                          (.25, 1.86), (.235, 1.875), (.21, 1.86), (.19, 1.68), (0, 1.58)], 48, (x, z))
    for sx in (-1, 1):
        tube(PROPS, 'Gold', [fr(-1.68 + sx * (.215 + .13 * sin(pi * i / 14)), 1.80 - .22 * i / 14, 14.75) for i in range(15)], .016, 8)
    pedestal(fr, 1.67, 14.75, .82, .95, .7)
    for sx in (-1, 1):
        lathe(PROPS, 'NavyDeep', [(0, .96), (.13, .96), (.10, 1.01), (0, 1.01)], 32, fr(1.67 + sx * .21, 0, 14.75)[::2])
        disc = lambda x_, y, z_, sx=sx: fr(1.67 + sx * .21 + x_ * .85, 1.2 + z_ * .85, 14.75 + y)
        lathe(PROPS, 'Gold' if sx < 0 else 'Silver', [(0, -.025), (.20, -.025), (.225, -.012), (.225, .012), (.20, .025), (0, .025)], 48, frm=disc)
        lathe(PROPS, 'Navy', [(0, -.032), (.155, -.032), (.155, -.02), (0, -.02)], 48, frm=disc)
        star = []
        for i in range(10):
            q, rr = pi / 2 + i * pi / 5, (.115 if i % 2 == 0 else .048)
            star.append((rr * cos(q), rr * sin(q)))
        vs = [disc(a, -.045, b) for a, b in star] + [disc(a, -.03, b) for a, b in star]
        put(PROPS, 'Gold' if sx < 0 else 'Silver', vs, [tuple(range(10)), tuple(range(19, 9, -1))] + [(i, (i + 1) % 10, 10 + (i + 1) % 10, 10 + i) for i in range(10)], solid=True)

    # 网站和工具：这座展馆自己的剖开模型
    fr = frame(EXHIBIT['site'])
    c = fr(.75, 0, 14.4)
    for mat, prof in (('Stone', [(0, 0), (1.02, 0), (1.02, .12), (0, .12)]), ('Navy', [(0, .1), (.92, .1), (.92, .92), (0, .92)]),
                      ('Gold', [(0, .14), (.935, .14), (.935, .175), (0, .175)]), ('Gold', [(0, .82), (.935, .82), (.935, .855), (0, .855)]),
                      ('Stone', [(0, .90), (1.0, .90), (1.0, .98), (0, .98)])):
        lathe(PROPS, mat, prof, 64, (c[0], c[2]))
    panel(fr, .52, 2.98, 2.9, 1.631)
    K, th = .062, EXHIBIT['site'] * BAY + pi  # 缺口朝向观众

    def mini(p):
        x, z = p[0] * K, p[2] * K
        q = th + pi
        return (c[0] + x * cos(q) - z * sin(q), .98 + p[1] * K, c[2] + x * sin(q) + z * cos(q))
    XF[0] = mini
    lathe(PROPS, 'Navy', [(9.0, .02), (14.2, .02), (14.2, .5), (9.0, .5)], 64)
    lathe(PROPS, 'FloorLight', [(3.6, .1), (9.0, .1), (9.0, .52), (3.6, .52)], 64)
    lathe(PROPS, 'Stone', [(12.75, 9.0), (13.3, 9.0), (12.75, 11.1), (12.2, 11.1)], 60)
    lathe(PROPS, 'Glow', [(0, .5), (3.2, .5), (3.2, .9), (0, .9)], 32)
    lathe(PROPS, 'Gold', [(3.2, .5), (3.6, .5), (3.6, 1.1), (3.2, 1.1)], 32)
    for k in range(-3, 4):
        wall_bay(PROPS, k, 2.4, 3.7, 0, 10, 2)
        x = k * BAY
        for q in (-.5, .5):
            lathe(PROPS, 'Gold', [(0, .5), (.5, .5), (.5, 7.6), (0, 7.6)], 8, P(x + q * BAY, 12.3, 0)[::2])
    a = 3.5 * BAY
    lathe(PROPS, 'Stone', [(R, 0), (14.0, 0), (14.0, 9.0), (12.2, 9.0), (12.2, 7.6), (R, 7.6)], 60, t0=-a, t1=a)
    dome(PROPS, 48, 10, False)
    XF[0] = None

    # 旁边是用量守卫：一根会涨的量柱，两道金环是两条线（液柱在网页里画）
    pedestal(fr, -1.45, 14.6, .95, .95, .95)
    x, _, z = fr(-1.45, 0, 14.6)
    for y, r, h in ((.97, .36, .10), (1.07, .29, .06), (3.42, .29, .06), (3.48, .34, .09)):
        lathe(PROPS, 'Gold', [(0, y), (r, y), (r, y + h), (0, y + h)], 40, (x, z))
    for f in (.60, .88):
        y = 1.13 + 2.29 * f
        lathe(PROPS, 'Gold', [(.225, y - .02), (.30, y - .02), (.30, y + .02), (.225, y + .02)], 40, (x, z))
    for i in range(4):
        q = pi / 4 + i * pi / 2
        tube(PROPS, 'Gold', [(x + .27 * cos(q), 1.1, z + .27 * sin(q)), (x + .27 * cos(q), 3.45, z + .27 * sin(q))], .014, 6)

    course()
    game()


# ------------------------------------------------------------ 场景
def make_objects():
    mats = []
    for name, (hexc, metal, rough) in MATS.items():
        m = bpy.data.materials.new('M_' + name)
        m.use_nodes = True
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*lin(hexc), 1)
        b.inputs['Metallic'].default_value = metal
        b.inputs['Roughness'].default_value = rough
        if name in ('Lamp', 'Glow'):
            b.inputs['Emission Color'].default_value = (*lin(hexc), 1)
        mats.append(m)
    objs = {}
    for g in (FLOOR, ARCH, PROPS):
        me = bpy.data.meshes.new(g.name)
        me.from_pydata(g.v, [], g.f)
        for m in mats:
            me.materials.append(m)
        me.polygons.foreach_set('material_index', g.m)
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-4 if g is not PROPS else 1e-4)
        bm.to_mesh(me)
        bm.free()
        me.update()
        ob = bpy.data.objects.new(g.name, me)
        bpy.context.collection.objects.link(ob)
        objs[g.name] = ob
        bpy.ops.object.select_all(action='DESELECT')
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        if g is not FLOOR:
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38))
        print('网格', g.name, len(me.vertices), '点', len(me.polygons), '面', flush=True)
    return objs


LIGHTS = []


def light(kind, loc, energy, color, **kw):
    d = bpy.data.lights.new('L', kind)
    d.energy, d.color = energy, color
    aim = kw.pop('aim', None)
    for a, b in kw.items():
        setattr(d, a, b)
    o = bpy.data.objects.new('L', d)
    o.location = (loc[0], -loc[2], loc[1])
    if aim:
        v = Vector((aim[0], -aim[2], aim[1])) - Vector(o.location)
        o.rotation_euler = v.to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(o)
    LIGHTS.append(o)
    return o


SCREENS = {'course': (0, 2.98, 3.4, 1.913, (.45, .75, .9)), 'contest': (0, 2.98, 3.4, 1.913, (.55, .75, 1)),
           'site': (.52, 2.98, 2.9, 1.631, (.35, .65, 1)), 'game': (0, 2.98, 3.4, 1.913, (.45, .6, 1))}


def lighting(day):
    for o in LIGHTS:
        bpy.data.objects.remove(o)
    LIGHTS.clear()
    for ob in [o for o in bpy.data.objects if o.name.startswith('EMIT')]:
        bpy.data.objects.remove(ob)
    w = bpy.context.scene.world or bpy.data.worlds.new('W')
    bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    geo = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    bg = nt.nodes.new('ShaderNodeBackground')
    out = nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(geo.outputs['Generated'], sep.inputs[0])
    nt.links.new(sep.outputs['Z'], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bg.inputs[0])
    nt.links.new(bg.outputs[0], out.inputs[0])
    cols = [(.25, .38, .5), (1, .93, .82), (.36, .62, 1)] if day else [(.012, .03, .06), (.10, .13, .30), (.02, .04, .13)]
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0, (*cols[0], 1)
    e[1].position, e[1].color = .02, (*cols[1], 1)
    e.new(.55).color = (*cols[2], 1)
    bg.inputs[1].default_value = 1.35 if day else .55
    if day:
        light('SUN', P(-2.35, 20, 21), 7.5, (1, .86, .66), aim=(0, 0, 0), angle=.012)
    else:
        light('SUN', P(.42, 20, 17), 1.15, (.5, .68, 1), aim=(0, 0, 0), angle=.012)
    lamp = bpy.data.materials['M_Lamp'].node_tree.nodes['Principled BSDF']
    lamp.inputs['Emission Strength'].default_value = 2.0 if day else 22
    bpy.data.materials['M_Glow'].node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 3
    warm = (1, .74, .44)
    for name, k in EXHIBIT.items():
        fr = frame(k)
        f = .55 if day else 1.0
        light('AREA', fr(0, 5.55, 13.7), 150 * f, (1, .84, .62), aim=fr(0, 1.2, 14.7), size=.7, spread=1.9)
        light('SPOT', fr(0, 5.0, 11.2), 260 * f, (1, .88, .7), aim=fr(0, 1.35, 14.4), spot_size=.62, spot_blend=.8, shadow_soft_size=.12)
        # 屏幕发光
        s, y, wd, h, col = SCREENS[name]
        me = bpy.data.meshes.new('EMIT_' + name)
        d = NICHE_D - .13
        q = [fr(s - wd / 2, y - h / 2, d), fr(s + wd / 2, y - h / 2, d), fr(s + wd / 2, y + h / 2, d), fr(s - wd / 2, y + h / 2, d)]
        me.from_pydata([(p[0], -p[2], p[1]) for p in q], [], [(0, 1, 2, 3)])
        m = bpy.data.materials.new('E')
        m.use_nodes = True
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (0, 0, 0, 1)
        b.inputs['Emission Color'].default_value = (*col, 1)
        b.inputs['Emission Strength'].default_value = .9 if day else 1.1
        me.materials.append(m)
        bpy.context.collection.objects.link(bpy.data.objects.new('EMIT_' + name, me))
    # 檐口暗槽灯（照亮穹顶下沿）和柱脚灯
    for i in range(40):
        th = 2 * pi * i / 40
        light('AREA', P(th, 12.45, 9.02), (3 if day else 20), warm, aim=P(th, 11.9, 12), size=1.9, size_y=.12, shape='RECTANGLE')
    if not day:
        for k in range(N):
            th = (k + .5) * BAY
            light('SPOT', P(th, 11.55, .12), 75, warm, aim=P(th, 12.45, 5.5), spot_size=.9, spot_blend=.9, shadow_soft_size=.08)
        for i in range(12):
            light('POINT', P(2 * pi * i / 12, 2.6, .30), 5, (.35, .75, 1), shadow_soft_size=.2)


def cycles(samples):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    pr = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('OPTIX', 'CUDA'):
        try:
            pr.compute_device_type = kind
            pr.get_devices()
            if any(d.type == kind for d in pr.devices):
                for d in pr.devices:
                    d.use = d.type == kind
                sc.cycles.device = 'GPU'
                print('显卡', kind, [d.name for d in pr.devices if d.use], flush=True)
                break
        except TypeError:
            continue
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 8
    sc.cycles.diffuse_bounces = 6
    sc.cycles.sample_clamp_indirect = 6
    sc.view_settings.view_transform = 'AgX'
    sc.render.use_persistent_data = True  # 连续渲染多张时不重复准备场景


def preview(tag, day, views):
    sc = bpy.context.scene
    lighting(day)
    sc.render.resolution_x, sc.render.resolution_y = 960, 570
    sc.view_settings.exposure = -.4 if day else .35
    cam = bpy.data.objects.new('C', bpy.data.cameras.new('C'))
    bpy.context.collection.objects.link(cam)
    sc.camera = cam
    for name, pos, aim, fov in views:
        cam.location = (pos[0], -pos[2], pos[1])
        v = Vector((aim[0], -aim[2], aim[1])) - Vector(cam.location)
        cam.rotation_euler = v.to_track_quat('-Z', 'Y').to_euler()
        cam.data.angle = math.radians(fov)
        sc.render.filepath = os.path.join(TMP, f'{tag}_{name}.png')
        bpy.ops.render.render(write_still=True)
        print('已渲染', sc.render.filepath, flush=True)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    building()
    exhibits()
    objs = make_objects()
    if ARGS[0] == 'preview':
        cycles(32)
        views = [('wide', (0, 3.6, 11.4), (0, 3.7, -4), 84)]
        if len(ARGS) > 1:
            for n, k in EXHIBIT.items():
                fr = frame(k)
                views.append((n, fr(.3, 2.0, 9.2), fr(.3, 2.35, 15), 52))
            views.append(('back', (0, 2.4, -8), (0, 4, 8), 84))
        only = [a for a in ARGS[1:] if a != 'all']
        views = [v for v in views if v[0] in only] if only else views
        preview('night', False, views)
        if not only:
            preview('day', True, views[:1])
        return
    import importlib.util
    spec = importlib.util.spec_from_file_location('bake', os.path.join(ROOT, 'blender', 'bake_rotunda.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    covers = []
    for name, k in EXHIBIT.items():
        s, y, w, h, _ = SCREENS[name]
        q = [frame(k)(s + a * w / 2, y + b * h / 2, NICHE_D - .13) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        covers.append([(p[0], -p[2], p[1]) for p in q])
    mod.run(objs, covers, lighting, cycles, int(ARGS[1]) if len(ARGS) > 1 else 512, OUT, TMP)


main()
