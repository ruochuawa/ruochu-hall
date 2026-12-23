"""由 build_rotunda.py 调用：展开光影贴图坐标、烘焙、导出模型。
烘焙结果先存成 blender/_render/*.npz，再由 encode_lightmaps.py 转成网页用的图片。"""
import bpy, math, os, random, time
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SIZE = {'HALL_floor': 2048, 'HALL_arch': 2048, 'HALL_props': 2048}
FLOOR_HALF = 16.6  # 地面贴图覆盖的半边长


def seen_faces(objs, covers):
    """站在馆里能看到哪些面。看不到的面照样烘焙，只是少占贴图位置。"""
    rng = random.Random(5)
    eyes = []
    for _ in range(80):
        r, a = 12 * math.sqrt(rng.random()), rng.random() * 2 * math.pi
        eyes.append(Vector((r * math.cos(a), r * math.sin(a), rng.uniform(.4, 8))))
    for k in (-2, -1, 1, 2):  # 展品跟前
        for _ in range(12):
            t, x, d = k * math.pi / 5, rng.uniform(-2, 2), rng.uniform(10.5, 14.6)
            eyes.append(Vector((d * math.sin(t) + x * math.cos(t), d * math.cos(t) - x * math.sin(t), rng.uniform(.5, 3.6))))
    vs, fs = [], []
    for ob in objs:
        o = len(vs)
        vs += [v.co.copy() for v in ob.data.vertices]
        fs += [[i + o for i in f.vertices] for f in ob.data.polygons]
    for quad in covers:  # 网页里贴上去的屏幕会挡住后面的底板
        fs.append([len(vs) + i for i in range(4)])
        vs += [Vector(p) for p in quad]
    tree = BVHTree.FromPolygons(vs, fs)

    def clear(p, n, targets):
        for e in targets:
            v = e - p
            if v.dot(n) > 0 and tree.ray_cast(p, v.normalized(), v.length)[0] is None:
                return True
        return False
    seen = {}
    for ob in objs:
        me = ob.data
        flag = np.ones(len(me.polygons), bool)
        leaf = {i for i, m in enumerate(me.materials) if m.name == 'M_Leaf'}
        for f in me.polygons:
            if f.material_index in leaf:
                continue
            c, n = f.center, f.normal
            pts = [c.lerp(me.vertices[i].co, .8) + n * .004 for i in list(f.vertices)[:6]]
            flag[f.index] = clear(c + n * .004, n, eyes) or any(clear(p, n, rng.sample(eyes, 24)) for p in pts)
        seen[ob.name] = flag
    return seen


def straighten(ob):
    """弧形的墙和圆环先拉直再展开，否则空心圆环会占掉大半张贴图。返回一份形状拉直、面的顺序不变的副本。"""
    me = ob.data
    arch = ob.name == 'HALL_arch'
    vs, fs, ids = [], [], {}
    for f in me.polygons:
        r = math.hypot(f.center.x, f.center.y)
        bend = (1.2 < r < 13.3) if arch else (1.2 < r < 4.7 or 9.2 < r < 10.1)
        key = None
        if bend:
            level = round(math.log(r) / math.log(1.25))
            ref = 1.25 ** level
            n = 10 if r > 9 else 4
            step = 2 * math.pi / n
            sector = math.floor(math.atan2(f.center.x, f.center.y) / step)
            key = (level, sector)
        face = []
        for i in f.vertices:
            k = (key, i)
            if k not in ids:
                ids[k] = len(vs)
                c = me.vertices[i].co
                if bend:
                    a = math.atan2(c.x, c.y) - (sector + .5) * step
                    a = math.atan2(math.sin(a), math.cos(a))
                    vs.append((a * ref, c.z, math.hypot(c.x, c.y)))
                else:
                    vs.append(tuple(c))
            face.append(ids[k])
        fs.append(face)
    copy = bpy.data.meshes.new('flat')
    copy.from_pydata(vs, [], fs)
    assert len(copy.loops) == len(me.loops)
    return copy


def unwrap(ob, seen):
    me = ob.data
    uv = me.uv_layers.new(name='light')
    if ob.name == 'HALL_floor':  # 平面直接按坐标铺
        co = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        idx = np.empty(len(me.loops), int)
        me.loops.foreach_get('vertex_index', idx)
        uv.data.foreach_set('uv', (co[idx, :2] / (2 * FLOOR_HALF) + .5).ravel())
        return
    flat = straighten(ob)
    fuv = flat.uv_layers.new(name='light')
    tmp = bpy.data.objects.new('flat', flat)
    bpy.context.collection.objects.link(tmp)
    bpy.ops.object.select_all(action='DESELECT')
    tmp.select_set(True)
    bpy.context.view_layer.objects.active = tmp
    area = np.empty(len(me.polygons))
    me.polygons.foreach_get('area', area)
    start = np.array([f.loop_start for f in flat.polygons])
    count = np.array([f.loop_total for f in flat.polygons])
    owner = np.repeat(np.arange(len(start)), count)
    bpy.context.tool_settings.mesh_select_mode = (False, False, True)
    coords = np.zeros((len(flat.loops), 2))
    # 金边只有一小部分亮度来自光影图，高处离人远，都可以少占一些
    gold = {i for i, m in enumerate(me.materials) if m.name in ('M_Gold', 'M_Silver', 'M_Lamp')}
    minor = np.array([f.material_index in gold or f.center.z > 7.5 for f in me.polygons])
    for n, (group, scale) in enumerate(((seen & ~minor, 1.0), (seen & minor, .45), (~seen, .16))):
        if not group.any():
            continue
        flat.vertices.foreach_set('select', np.zeros(len(flat.vertices), bool))
        flat.edges.foreach_set('select', np.zeros(len(flat.edges), bool))
        flat.polygons.foreach_set('select', group)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=.0005, area_weight=0, correct_aspect=True)
        bpy.ops.object.mode_set(mode='OBJECT')
        buf = np.empty(len(flat.loops) * 2)
        flat.uv_layers['light'].data.foreach_get('uv', buf)
        buf = buf.reshape(-1, 2)
        nxt = np.arange(len(buf)) + 1
        nxt[start + count - 1] = start
        cross = buf[:, 0] * buf[nxt, 1] - buf[nxt, 0] * buf[:, 1]
        a = np.abs(np.bincount(owner, cross)) / 2
        k = math.sqrt(area[group].sum() / a[group].sum()) * scale / 60  # 统一成同样的米数比例
        m = group[owner]
        coords[m] = buf[m] * k + n * 3
    flat.uv_layers['light'].data.foreach_set('uv', coords.ravel())
    flat.polygons.foreach_set('select', np.ones(len(flat.polygons), bool))
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='CARDINAL', margin_method='FRACTION', margin=.0015, shape_method='CONVEX')
    bpy.ops.object.mode_set(mode='OBJECT')
    buf = np.empty(len(flat.loops) * 2)
    flat.uv_layers['light'].data.foreach_get('uv', buf)
    uv.data.foreach_set('uv', buf)
    b = buf.reshape(-1, 2)
    nxt = np.arange(len(b)) + 1
    nxt[start + count - 1] = start
    a = np.abs(np.bincount(owner, b[:, 0] * b[nxt, 1] - b[nxt, 0] * b[:, 1])) / 2
    print(f'{ob.name} 面 {len(seen)}，看得到 {seen.mean():.0%}，贴图占用 {a.sum():.0%}，每米 {SIZE[ob.name] * math.sqrt(a[seen & ~minor].sum() / area[seen & ~minor].sum()):.0f} 像素', flush=True)
    bpy.data.objects.remove(tmp)
    bpy.data.meshes.remove(flat)


def fill(rgb, mask):
    """空白处填上附近的颜色：先逐级缩小求平均，再逐级放大填回去。"""
    w = mask.astype(np.float32)[..., None]
    c = rgb * w
    if min(rgb.shape[:2]) > 1:
        small = c[::2, ::2] + c[1::2, ::2] + c[::2, 1::2] + c[1::2, 1::2]
        sw = w[::2, ::2] + w[1::2, ::2] + w[::2, 1::2] + w[1::2, 1::2]
        low = fill(small / np.maximum(sw, 1e-6), sw[..., 0] > 0)
        return np.where(w > 0, rgb, low.repeat(2, 0).repeat(2, 1))
    return rgb


def denoise(arr, name):
    h, w, _ = arr.shape
    sc = bpy.data.scenes.new('DN')
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.view_settings.view_transform = 'Raw'
    sc.use_nodes = True
    nt = sc.node_tree
    nt.nodes.clear()
    img = bpy.data.images.new('dn_in', w, h, float_buffer=True, alpha=True)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(arr.astype(np.float32).ravel())
    img.update()
    a, d, c, v = (nt.nodes.new(t) for t in ('CompositorNodeImage', 'CompositorNodeDenoise', 'CompositorNodeComposite', 'CompositorNodeViewer'))
    a.image = img
    d.use_hdr = True
    nt.links.new(a.outputs[0], d.inputs[0])
    nt.links.new(d.outputs[0], c.inputs[0])
    nt.links.new(d.outputs[0], v.inputs[0])
    cam = bpy.data.objects.new('dn_cam', bpy.data.cameras.new('dn_cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    path = os.path.join(TMPDIR, name + '_dn.exr')
    sc.render.image_settings.file_format = 'OPEN_EXR'
    sc.render.image_settings.color_depth = '32'
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=sc.name)
    out = bpy.data.images.load(path)
    out.colorspace_settings.name = 'Non-Color'
    buf = np.empty(w * h * 4, np.float32)
    out.pixels.foreach_get(buf)
    for i in (img, out):
        bpy.data.images.remove(i)
    bpy.data.scenes.remove(sc)
    os.remove(path)
    return buf.reshape(h, w, 4)


def run(objs, covers, lighting, cycles, samples, out, tmp):
    global TMPDIR
    TMPDIR = tmp
    os.makedirs(out, exist_ok=True)
    t = time.time()
    seen = seen_faces(list(objs.values()), covers)
    print('可见面判断 %.1f 秒' % (time.time() - t), flush=True)
    for ob in objs.values():
        unwrap(ob, seen[ob.name])
    print('展开完成 %.1f 秒' % (time.time() - t), flush=True)

    bpy.ops.object.select_all(action='DESELECT')
    for ob in objs.values():
        ob.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, 'hall.glb'), export_format='GLB', use_selection=True, export_yup=True,
                              export_materials='EXPORT', export_animations=False, export_draco_mesh_compression_enable=True,
                              export_draco_mesh_compression_level=7, export_draco_position_quantization=16,
                              export_draco_normal_quantization=10, export_draco_texcoord_quantization=14)
    print('模型 %.0f KB' % (os.path.getsize(os.path.join(out, 'hall.glb')) / 1024), flush=True)

    cycles(samples)
    sc = bpy.context.scene
    main = sc.name
    sc.render.bake.use_pass_direct = sc.render.bake.use_pass_indirect = True
    sc.render.bake.use_pass_color = False
    sc.render.bake.margin = 3
    nodes = []
    for m in bpy.data.materials:
        if m.name.startswith('M_'):
            m.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = 0  # 金属没有漫反射，烘出来是黑的
            n = m.node_tree.nodes.new('ShaderNodeTexImage')
            m.node_tree.nodes.active = n
            nodes.append(n)
    for tag, day in (('night', False), ('day', True)):
        lighting(day)
        for name, ob in objs.items():
            t = time.time()
            s = SIZE[name]
            img = bpy.data.images.new('bake', s, s, float_buffer=True, alpha=True)
            img.colorspace_settings.name = 'Non-Color'
            for n in nodes:
                n.image = img
            bpy.context.window.scene = bpy.data.scenes[main]
            bpy.ops.object.select_all(action='DESELECT')
            ob.select_set(True)
            bpy.context.view_layer.objects.active = ob
            bpy.ops.object.bake(type='DIFFUSE')
            buf = np.empty(s * s * 4, np.float32)
            img.pixels.foreach_get(buf)
            bpy.data.images.remove(img)
            buf = buf.reshape(s, s, 4)
            alpha = buf[..., 3] > 0
            buf[..., :3] = fill(buf[..., :3], alpha)
            buf[..., 3] = 1
            dn = denoise(buf, name)[..., :3]
            np.savez(os.path.join(tmp, f'{tag}_{name}.npz'), rgb=dn[::-1].astype(np.float16), mask=alpha[::-1])
            v = dn[alpha].max(axis=1)
            print(f'{tag} {name} {time.time() - t:.1f} 秒，覆盖 {alpha.mean():.0%}，亮度 中位 {np.median(v):.2f} 99% {np.percentile(v, 99):.2f} 99.9% {np.percentile(v, 99.9):.2f}', flush=True)
