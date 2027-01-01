# Blender 无头生成雪面法线贴图：多倍频噪声高度场求梯度，周期噪声保证平铺无缝。
# 用法：blender -b --factory-startup -P scripts/blender-snow-normal.py
import bpy
import math
import os
import random

SIZE = 512
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "assets", "snow-normal.png")

random.seed(20261222)
# 周期值噪声：格点按周期取模，平铺时边缘连续
octaves = []
for cells, amp in ((4, 1.0), (8, 0.55), (16, 0.3), (32, 0.16), (64, 0.08)):
    grid = [[random.random() for _ in range(cells)] for _ in range(cells)]
    octaves.append((cells, amp, grid))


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


def height(u, v):
    return sum(amp * sample(cells, grid, u, v) for cells, amp, grid in octaves)


img = bpy.data.images.new("snow-normal", SIZE, SIZE, alpha=False)
pixels = [0.0] * (SIZE * SIZE * 4)
eps = 1.0 / SIZE
strength = 2.4
for y in range(SIZE):
    v = y / SIZE
    for x in range(SIZE):
        u = x / SIZE
        dx = (height(u + eps, v) - height(u - eps, v)) * strength
        dy = (height(u, v + eps) - height(u, v - eps)) * strength
        inv = 1.0 / math.sqrt(dx * dx + dy * dy + 1.0)
        i = (y * SIZE + x) * 4
        pixels[i] = (-dx * inv) * 0.5 + 0.5
        pixels[i + 1] = (-dy * inv) * 0.5 + 0.5
        pixels[i + 2] = inv * 0.5 + 0.5
        pixels[i + 3] = 1.0
img.pixels = pixels
img.filepath_raw = os.path.normpath(OUT)
img.file_format = "PNG"
img.save()
print("snow normal saved:", img.filepath_raw)
