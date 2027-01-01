"""blender -b -t 2 --factory-startup -P tools/blender/tower-mountains.py

Bake twilight metropolis distant alpine/cloud-sea mountain maps via Blender 4.2:
  - src/assets/tower/mountain-albedo.webp : Twilight indigo basalt, granite ledges & dark alpine moss
  - src/assets/tower/mountain-normal.webp : Tangent-space normal from sculpted alpine crags & gullies
  - src/assets/tower/mountain-mask.webp   : R = horizon AO, G = roughness, B = snow/cloud-ledge mask
"""
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / "src/assets/tower"
OUT.mkdir(parents=True, exist_ok=True)
SIZE = 512

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'
scene.render.dither_intensity = 0
rng = np.random.default_rng(9043)


def clamp01(a):
    return np.clip(a, 0.0, 1.0)


def smooth(lo, hi, x):
    t = clamp01((x - lo) / (hi - lo))
    return t * t * (3.0 - 2.0 * t)


def save_webp(name, rgb, quality=82, max_bytes=54000):
    h, w, _ = rgb.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = clamp01(rgb)
    img = bpy.data.images.new(name, width=w, height=h, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(rgba.ravel())
    out = OUT / f"mountain-{name}.webp"
    q = quality
    while True:
        scene.render.image_settings.quality = q
        img.save_render(filepath=str(out), scene=scene)
        size = out.stat().st_size
        if size <= max_bytes or q <= 52:
            break
        q -= 6
    bpy.data.images.remove(img)
    print(f"wrote {out.name} ({size} bytes, q={q})", flush=True)


def tile_noise(n, fx, fy):
    u = np.fft.rfftfreq(n)[None, :] * n / fx
    v = np.fft.fftfreq(n)[:, None] * n / fy
    spec = np.fft.rfft2(rng.normal(size=(n, n)))
    env = np.exp(-2.2 * (u * u + v * v))
    env[0, 0] = 0.0
    field = np.fft.irfft2(spec * env, s=(n, n)).astype(np.float32)
    return field / (field.std() + 1e-6)


def warp_sample(field, dx, dy):
    n = field.shape[0]
    y, x = np.indices((n, n), dtype=np.float32)
    sx = (x + dx * n) % n
    sy = (y + dy * n) % n
    x0 = np.floor(sx).astype(np.int32)
    y0 = np.floor(sy).astype(np.int32)
    x1 = (x0 + 1) % n
    y1 = (y0 + 1) % n
    tx = sx - x0
    ty = sy - y0
    return (
        field[y0, x0] * (1.0 - tx) * (1.0 - ty)
        + field[y0, x1] * tx * (1.0 - ty)
        + field[y1, x0] * (1.0 - tx) * ty
        + field[y1, x1] * tx * ty
    )


def fbm(n, fx, fy, octaves=5, ridged=False):
    acc = np.zeros((n, n), dtype=np.float32)
    amp = 0.54
    wt = 0.0
    for _ in range(octaves):
        g = tile_noise(n, fx, fy)
        if ridged:
            r = 1.0 - np.clip(np.abs(g) * 0.68, 0.0, 1.0)
            g = r * r
        acc += g * amp
        wt += amp
        fx *= 2.04
        fy *= 2.04
        amp *= 0.52
    return acc / (wt + 1e-6)


def voronoi_cracks(n, cells, jitter=0.84, wx=None, wy=None):
    px = (np.arange(cells)[None, :] + 0.5 + (rng.random((cells, cells)) - 0.5) * jitter) / cells
    py = (np.arange(cells)[:, None] + 0.5 + (rng.random((cells, cells)) - 0.5) * jitter) / cells
    y, x = (np.indices((n, n), dtype=np.float32) + 0.5) / n
    if wx is not None:
        x = (x + wx) % 1.0
        y = (y + wy) % 1.0
    gx = np.floor(x * cells).astype(np.int32)
    gy = np.floor(y * cells).astype(np.int32)
    d1 = np.full((n, n), 9.0, dtype=np.float32)
    d2 = np.full((n, n), 9.0, dtype=np.float32)
    for oy in (-1, 0, 1):
        ny = (gy + oy) % cells
        for ox in (-1, 0, 1):
            nx = (gx + ox) % cells
            dx = x - px[ny, nx]
            dy = y - py[ny, nx]
            dx -= np.round(dx)
            dy -= np.round(dy)
            dist = np.sqrt((dx * 0.88) ** 2 + (dy * 1.16) ** 2) * cells
            closer = dist < d1
            d2 = np.where(closer, d1, np.minimum(d2, dist))
            d1 = np.where(closer, dist, d1)
    return d2 - d1


def horizon_ao(height, strength=1.32):
    n = height.shape[0]
    ao = np.ones_like(height)
    dirs = [(1, 0), (0, 1), (1, 1), (-1, 1), (2, 1), (-2, 1), (1, 2), (-1, 2)]
    for dx, dy in dirs:
        step_len = np.hypot(dx, dy)
        for sign in (-1, 1):
            horizon = np.zeros_like(height)
            for k in (1, 2, 4, 8, 16, 26):
                dz = np.roll(height, (sign * dy * k, sign * dx * k), axis=(0, 1)) - height
                slope = dz * (n * 0.24) / (k * step_len)
                horizon = np.maximum(horizon, slope)
            ao -= (strength / (len(dirs) * 2.0)) * (horizon / np.sqrt(1.0 + horizon * horizon))
    return clamp01(ao)


def bake_tower_mountains(n=SIZE):
    wx = fbm(n, 2.8, 2.8, octaves=3) * 0.045
    wy = fbm(n, 2.8, 2.8, octaves=3) * 0.042

    macro = warp_sample(fbm(n, 2.5, 2.5, octaves=4, ridged=False), wx, wy)
    crag = warp_sample(fbm(n, 4.4, 3.8, octaves=5, ridged=True), wx * 0.72, wy * 0.72)
    fine = fbm(n, 20.0, 20.0, octaves=4, ridged=False)

    strata_raw = warp_sample(fbm(n, 2.0, 9.2, octaves=4, ridged=False), wx * 0.85, wy * 0.45)
    fault = smooth(-0.32, 0.44, fbm(n, 3.2, 2.4, octaves=3))
    terrace = smooth(-0.50, 0.50, np.sin(strata_raw * 6.0 + macro * 1.9)) * (0.46 + 0.54 * fault) + (1.0 - fault) * (strata_raw * 0.35 + 0.5)

    gap_big = voronoi_cracks(n, 10, 0.86, wx * 0.8, wy * 0.8)
    gap_sub = voronoi_cracks(n, 22, 0.84, wx * 0.45, wy * 0.45)
    crack_big = 1.0 - smooth(0.012, 0.092, gap_big)
    crack_sub = 1.0 - smooth(0.010, 0.074, gap_sub)
    cracks = clamp01(crack_big * 0.85 + crack_sub * 0.42)

    gully = smooth(0.44, 0.90, warp_sample(fbm(n, 8.2, 2.4, octaves=4, ridged=True), wx * 0.52, wy * 0.35))

    height = (
        0.28 * (macro * 0.35 + 0.5)
        + 0.34 * crag
        + 0.26 * terrace
        + 0.12 * (fine * 0.35 + 0.5)
        - 0.22 * cracks
        - 0.15 * gully
    )
    height = (height - height.min()) / (height.max() - height.min() + 1e-6)

    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 7.6
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 7.6
    nrm = np.stack([-dx, -dy, np.ones_like(height)], axis=-1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)

    ao = horizon_ao(height, strength=1.34)
    ao = clamp01(ao * (1.0 - 0.44 * crack_big) * (1.0 - 0.20 * crack_sub))

    rough = clamp01(0.84 + 0.10 * fine - 0.24 * crack_big - 0.14 * gully + 0.06 * (1.0 - crag))
    up_shelf = clamp01(0.5 + 0.5 * (-dy / np.sqrt(1.0 + dx * dx + dy * dy)))
    snow_ledge = clamp01(
        0.44 * smooth(0.40, 0.80, up_shelf)
        + 0.32 * terrace
        + 0.28 * gully
        - 0.26 * crack_big
        + 0.10 * (fine * 0.4 + 0.5)
    )

    # Twilight alpine basalt, slate granite ledges, subtle pine-moss lower benches
    basalt = np.array([0.08, 0.12, 0.22], dtype=np.float32)
    granite = np.array([0.20, 0.26, 0.38], dtype=np.float32)
    crest = np.array([0.36, 0.41, 0.50], dtype=np.float32)
    moss = np.array([0.11, 0.21, 0.23], dtype=np.float32)

    t = clamp01(0.42 * terrace + 0.38 * crag + 0.20 * (fine * 0.35 + 0.5))
    albedo = basalt * (1.0 - t[..., None]) + granite * t[..., None]
    crest_m = smooth(0.56, 0.90, crag) * 0.44
    albedo = albedo * (1.0 - crest_m[..., None]) + crest * crest_m[..., None]
    moss_m = smooth(0.46, 0.84, terrace * (0.55 + 0.45 * (macro * 0.4 + 0.5))) * (1.0 - cracks) * 0.34
    albedo = albedo * (1.0 - moss_m[..., None]) + moss * moss_m[..., None]
    albedo *= (0.45 + 0.55 * ao)[..., None]

    save_webp("albedo", albedo, quality=82, max_bytes=52000)
    save_webp("normal", nrm * 0.5 + 0.5, quality=82, max_bytes=56000)
    save_webp("mask", np.stack([ao, rough, snow_ledge], axis=-1), quality=80, max_bytes=50000)


bake_tower_mountains()
print("Blender tower mountains bake complete:", bpy.app.version_string)
