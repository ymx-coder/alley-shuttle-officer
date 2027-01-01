# Blender 无头烘焙材质细节法线：木纹 / 青石 / 拉丝金属 / 油画布纹。
# 用法：blender -b --factory-startup -P scripts/blender-detail-normals.py
# 周期噪声保证平铺无缝；产物 src/assets/*-normal.png，运行时按材质类型接入。
import bpy
import math
import os
import random

SIZE = 512
ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "assets")


def make_octaves(seed, spec):
    random.seed(seed)
    out = []
    for cells, amp in spec:
        grid = [[random.random() for _ in range(cells)] for _ in range(cells)]
        out.append((cells, amp, grid))
    return out


def sample(cells, grid, u, v):
    x, y = u * cells, v * cells
    x0, y0 = int(math.floor(x)), int(math.floor(y))
    fx, fy = x - x0, y - y0
    sx, sy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a = grid[y0 % cells][x0 % cells]
    b = grid[y0 % cells][(x0 + 1) % cells]
    c = grid[(y0 + 1) % cells][x0 % cells]
    d = grid[(y0 + 1) % cells][(x0 + 1) % cells]
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy


def noise(octaves, u, v):
    return sum(amp * sample(cells, grid, u, v) for cells, amp, grid in octaves)


BASE = ((4, 1.0), (8, 0.55), (16, 0.3), (32, 0.16), (64, 0.08), (128, 0.04))


def height_wood(u, v, octaves):
    # 沿 v 拉长的木纹年轮 + 纤维噪声
    warp = noise(octaves, u * 0.5, v * 0.5) * 0.35
    rings = math.sin((u + warp) * math.pi * 2 * 14) * 0.5 + 0.5
    fiber = noise(octaves, u * 6, v * 0.35)
    return rings * 0.55 + fiber * 0.45


def height_stone(u, v, octaves):
    # 青石：多倍频颗粒 + 细裂纹感（高频噪声取绝对值折叠）
    n = noise(octaves, u, v)
    crack = 1.0 - abs(noise(octaves, u * 2 + 0.37, v * 2 + 0.11) * 2 - 1)
    return n * 0.75 + crack * crack * 0.25


def height_brushed(u, v, octaves):
    # 拉丝金属：沿 u 方向极拉长的细线
    return noise(octaves, u * 0.08, v * 24) * 0.8 + noise(octaves, u * 2, v * 2) * 0.2


def height_canvas(u, v, octaves):
    # 油画布纹：经纬交织的细格 + 厚涂起伏
    weave = (math.sin(u * math.pi * 2 * 96) * math.sin(v * math.pi * 2 * 96)) * 0.5 + 0.5
    impasto = noise(octaves, u * 1.5, v * 1.5)
    return weave * 0.35 + impasto * 0.65


JOBS = (
    ("wood-normal", height_wood, 20261223, 2.0),
    ("stone-normal", height_stone, 20261224, 2.6),
    ("brushed-normal", height_brushed, 20261225, 1.4),
    ("canvas-normal", height_canvas, 20261226, 1.8),
)

for name, fn, seed, strength in JOBS:
    octaves = make_octaves(seed, BASE)
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    pixels = [0.0] * (SIZE * SIZE * 4)
    eps = 1.0 / SIZE
    for y in range(SIZE):
        v = y / SIZE
        for x in range(SIZE):
            u = x / SIZE
            dx = (fn(u + eps, v, octaves) - fn(u - eps, v, octaves)) * strength
            dy = (fn(u, v + eps, octaves) - fn(u, v - eps, octaves)) * strength
            inv = 1.0 / math.sqrt(dx * dx + dy * dy + 1.0)
            i = (y * SIZE + x) * 4
            pixels[i] = (-dx * inv) * 0.5 + 0.5
            pixels[i + 1] = (dy * inv) * 0.5 + 0.5
            pixels[i + 2] = inv * 0.5 + 0.5
            pixels[i + 3] = 1.0
    img.pixels = pixels
    out = os.path.normpath(os.path.join(ASSETS, name + ".png"))
    img.filepath_raw = out
    img.file_format = "PNG"
    img.save()
    print("wrote", out)
