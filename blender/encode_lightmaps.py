"""把烘焙结果转成网页用的光影图：python blender/encode_lightmaps.py
只重做手机用的小图：python blender/encode_lightmaps.py --small
存储值 = (亮度 / 上限) ^ (1/2.2)，上限和 src/hall.js 的 LIGHT_MAX 对应。"""
import os
import sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIGHT_MAX = {'night': 5.0, 'day': 5.0}
SIZES = (True,) if '--small' in sys.argv else (False, True)  # 是不是手机用的小图


def job(a):
    tag, name, small = a
    d = np.load(f'{ROOT}/blender/_render/{tag}_HALL_{name}.npz')
    rgb = d['rgb'].astype(np.float32)
    if small:  # 手机用的：长宽各一半，四个点取平均（按真实亮度平均，再转成存储值）
        h, w = rgb.shape[:2]
        rgb = rgb.reshape(h // 2, 2, w // 2, 2, 3).mean(axis=(1, 3))
    v = np.clip(rgb / LIGHT_MAX[tag], 0, 1) ** (1 / 2.2) * 255
    v += np.random.default_rng(1).random(v.shape[:2])[..., None] - .5  # 抖一下，避免暗处出现色带
    path = f'{ROOT}/public/models/hall/{tag}_{name}{"_s" if small else ""}.webp'
    Image.fromarray(np.clip(v + .5, 0, 255).astype(np.uint8)).save(path, quality=88, method=4)
    return f'{os.path.basename(path)} {os.path.getsize(path) // 1024} KB'


with ThreadPoolExecutor(6) as ex:
    for line in ex.map(job, [(t, n, s) for s in SIZES for t in LIGHT_MAX for n in ('floor', 'arch', 'props')]):
        print(line)
