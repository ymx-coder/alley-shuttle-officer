"""blender -b -t 2 --factory-startup -P tools/blender/landscape-mountains.py

Bake Song Dynasty stratified blue-green mountain relief via Blender 4.2 headless:
  src/assets/landscape/mountain-strata.webp (512x512 RGB, Non-Color, <56KB):
    R, G : Tangent-space normal XY of folded limestone strata, axe-cut facets & broken cun grooves
    B    : Stratified cavity/ledge field (<0.35 deep ink cleft AO, ~0.5 cliff face, >0.65 moss/ochre terrace shelf)
"""
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / "src/assets/landscape"
OUT.mkdir(parents=True, exist_ok=True)
SIZE = 512

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'
scene.render.dither_intensity = 0
rng = np.random.default_rng(6421)


def clamp01(a):
    return np.clip(a, 0.0, 1.0)


def smooth(lo, hi, x):
    t = clamp01((x - lo) / (hi - lo))
    return t * t * (3.0 - 2.0 * t)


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
    amp = 0.55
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


def voronoi_facets(n, cells, jitter=0.84, wx=None, wy=None):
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
            # Oblique limestone cleavage favoring horizontal shelves & steep vertical breaks
            dist = np.sqrt((dx * 0.80) ** 2 + (dy * 1.24) ** 2) * cells
            closer = dist < d1
            d2 = np.where(closer, d1, np.minimum(d2, dist))
            d1 = np.where(closer, dist, d1)
    return d2 - d1


def broken_cun_field(n, strokes=240):
    """Organic clustered Song broken dry-brush cun strokes (断续短皴), fully periodic."""
    canvas = np.zeros((n, n), dtype=np.float32)
    yy, xx = np.mgrid[-26:27, -26:27]
    for _ in range(strokes):
        cx = int(rng.integers(0, n))
        cy = int(rng.integers(0, n))
        ang = rng.uniform(0.32, 1.22)
        ca, sa = np.cos(ang), np.sin(ang)
        length = rng.uniform(7.5, 22.0)
        bend = rng.uniform(-1.8, 1.8)
        a = (xx * ca + yy * sa) / length
        b = yy * ca - xx * sa + bend * a * a
        taper = np.clip(1.0 - a * a, 0.0, 1.0)
        dab = np.zeros_like(a, dtype=np.float32)
        for j in range(3):
            off = (j - 1.0) * rng.uniform(1.1, 2.2) * (1.0 - 0.35 * a)
            w = rng.uniform(0.55, 1.25)
            dab += np.exp(-((b - off) / w) ** 2) * rng.uniform(0.45, 1.0)
        ix = (xx + cx) % n
        iy = (yy + cy) % n
        canvas[iy, ix] = np.maximum(canvas[iy, ix], dab * taper)
    return clamp01(canvas)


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


def bake_landscape_strata(n=SIZE):
    wx = fbm(n, 2.8, 2.8, octaves=3) * 0.045
    wy = fbm(n, 2.8, 2.8, octaves=3) * 0.040

    macro = warp_sample(fbm(n, 2.4, 2.4, octaves=4, ridged=False), wx, wy)
    axe_cut = warp_sample(fbm(n, 4.2, 3.6, octaves=5, ridged=True), wx * 0.72, wy * 0.72)
    mineral_grit = fbm(n, 24.0, 24.0, octaves=4, ridged=False)

    # Folded-ribbon limestone terraces (折带皴岩台) broken by angular fault shear
    strata_raw = warp_sample(fbm(n, 2.2, 8.8, octaves=4, ridged=False), wx * 0.85, wy * 0.45)
    fault = smooth(-0.30, 0.42, fbm(n, 3.0, 2.4, octaves=3))
    terrace = smooth(-0.48, 0.50, np.sin(strata_raw * 5.8 + macro * 1.8)) * (0.46 + 0.54 * fault) + (1.0 - fault) * (strata_raw * 0.35 + 0.5)

    # Multi-scale limestone cleavage crevices & vertical water-worn gullies
    gap_big = voronoi_facets(n, 9, 0.85, wx * 0.8, wy * 0.8)
    gap_fine = voronoi_facets(n, 21, 0.82, wx * 0.4, wy * 0.4)
    cleft_big = 1.0 - smooth(0.012, 0.092, gap_big)
    cleft_fine = 1.0 - smooth(0.010, 0.075, gap_fine)
    clefts = clamp01(cleft_big * 0.85 + cleft_fine * 0.42)

    gully = smooth(0.46, 0.90, warp_sample(fbm(n, 7.5, 2.2, octaves=4, ridged=True), wx * 0.55, wy * 0.35))
    cun = broken_cun_field(n, strokes=260)

    height = (
        0.26 * (macro * 0.35 + 0.5)
        + 0.32 * axe_cut
        + 0.28 * terrace
        + 0.10 * (mineral_grit * 0.35 + 0.5)
        - 0.22 * clefts
        - 0.14 * gully
        - 0.10 * cun
    )
    height = (height - height.min()) / (height.max() - height.min() + 1e-6)

    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 7.2
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 7.2
    inv = 1.0 / np.sqrt(1.0 + dx * dx + dy * dy)
    nx = clamp01(-dx * inv * 0.5 + 0.5)
    ny = clamp01(-dy * inv * 0.5 + 0.5)

    # B: Combined stratified cavity-AO (<0.35), cliff face (~0.5), and flat moss/ochre terrace ledge (>0.65)
    ao = horizon_ao(height, strength=1.34)
    ao = clamp01(ao * (1.0 - 0.48 * cleft_big) * (1.0 - 0.22 * cleft_fine) * (1.0 - 0.16 * cun))
    up_shelf = clamp01(0.5 + 0.5 * (-dy * inv))
    terrace_shelf = clamp01(0.48 * smooth(0.42, 0.80, up_shelf) + 0.36 * terrace + 0.24 * gully)
    strata_field = clamp01(0.46 * ao + 0.54 * terrace_shelf * ao)

    rgba = np.stack([nx, ny, strata_field, np.ones_like(nx)], axis=-1).astype(np.float32)
    img = bpy.data.images.new("mountain-strata", width=n, height=n, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(rgba.ravel())
    out_path = OUT / "mountain-strata.webp"
    for q in (82, 76, 70, 64, 58, 52):
        scene.render.image_settings.quality = q
        img.save_render(filepath=str(out_path), scene=scene)
        size = out_path.stat().st_size
        if size < 56000:
            break
    bpy.data.images.remove(img)
    print(f"wrote {out_path.name} ({size} bytes, q={q})", flush=True)


bake_landscape_strata()
print("Blender landscape mountains bake complete:", bpy.app.version_string)
