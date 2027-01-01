"""blender -b -t 2 --factory-startup -P tools/blender/polar-mountains.py

Bake seamless Nordic alpine mountain textures via Blender 4.2 headless:
  - src/assets/polar-mtn-albedo.webp : Stratified Arctic slate/granite, tundra lichen, frost veins
  - src/assets/polar-mtn-normal.webp : Tangent-space normal from sculpted rock ledges & fractures
  - src/assets/polar-mtn-mask.webp   : R = horizon AO, G = roughness, B = snow-catch ledge mask
"""
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / "src/assets"
OUT.mkdir(parents=True, exist_ok=True)
SIZE = 512

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'
scene.render.dither_intensity = 0
rng = np.random.default_rng(7319)


def clamp01(a):
    return np.clip(a, 0.0, 1.0)


def smooth(lo, hi, x):
    t = clamp01((x - lo) / (hi - lo))
    return t * t * (3.0 - 2.0 * t)


def save_webp(name, rgb, quality=84, max_bytes=54000):
    h, w, _ = rgb.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = clamp01(rgb)
    img = bpy.data.images.new(name, width=w, height=h, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(rgba.ravel())
    out = OUT / f"polar-mtn-{name}.webp"
    q = quality
    while True:
        scene.render.image_settings.quality = q
        img.save_render(filepath=str(out), scene=scene)
        size = out.stat().st_size
        if size <= max_bytes or q <= 54:
            break
        q -= 6
    bpy.data.images.remove(img)
    print(f"wrote {out.name} ({size} bytes, q={q})", flush=True)


def tile_noise(n, fx, fy):
    """Exact tileable isotropic/anisotropic Gaussian noise via FFT (zero seam, zero symmetry)."""
    u = np.fft.rfftfreq(n)[None, :] * n / fx
    v = np.fft.fftfreq(n)[:, None] * n / fy
    spec = np.fft.rfft2(rng.normal(size=(n, n)))
    env = np.exp(-2.2 * (u * u + v * v))
    env[0, 0] = 0.0
    field = np.fft.irfft2(spec * env, s=(n, n)).astype(np.float32)
    return field / (field.std() + 1e-6)


def warp_sample(field, dx, dy):
    """Bilinear periodic domain warp sampling on [0, n)."""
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


def fbm_ridged(n, base_fx, base_fy, octaves=5, ridged=False):
    acc = np.zeros((n, n), dtype=np.float32)
    amp = 0.55
    weight = 0.0
    fx, fy = base_fx, base_fy
    for _ in range(octaves):
        g = tile_noise(n, fx, fy)
        if ridged:
            r = 1.0 - np.clip(np.abs(g) * 0.68, 0.0, 1.0)
            g = r * r
        acc += g * amp
        weight += amp
        fx *= 2.05
        fy *= 2.05
        amp *= 0.52
    return acc / (weight + 1e-6)


def periodic_cracks(n, cells=14, jitter=0.82, warp_x=None, warp_y=None):
    """Exact tileable Voronoi F2-F1 fracture network with domain warp."""
    pts_x = (np.arange(cells)[None, :] + 0.5 + (rng.random((cells, cells)) - 0.5) * jitter) / cells
    pts_y = (np.arange(cells)[:, None] + 0.5 + (rng.random((cells, cells)) - 0.5) * jitter) / cells
    y, x = (np.indices((n, n), dtype=np.float32) + 0.5) / n
    if warp_x is not None:
        x = (x + warp_x) % 1.0
        y = (y + warp_y) % 1.0
    gx = np.floor(x * cells).astype(np.int32)
    gy = np.floor(y * cells).astype(np.int32)
    d1 = np.full((n, n), 9.0, dtype=np.float32)
    d2 = np.full((n, n), 9.0, dtype=np.float32)
    for oy in (-1, 0, 1):
        ny = (gy + oy) % cells
        for ox in (-1, 0, 1):
            nx = (gx + ox) % cells
            px = pts_x[ny, nx]
            py = pts_y[ny, nx]
            dx = x - px
            dy = y - py
            dx -= np.round(dx)
            dy -= np.round(dy)
            # Anisotropic rock cleavage (slightly stretched horizontally along strata)
            dist = np.sqrt((dx * 0.85) ** 2 + (dy * 1.18) ** 2) * cells
            closer = dist < d1
            d2 = np.where(closer, d1, np.minimum(d2, dist))
            d1 = np.where(closer, dist, d1)
    return d2 - d1


def horizon_ao(height, strength=1.35):
    n = height.shape[0]
    ao = np.ones_like(height)
    dirs = [(1, 0), (0, 1), (1, 1), (-1, 1), (2, 1), (-2, 1), (1, 2), (-1, 2)]
    for dx, dy in dirs:
        step_len = np.hypot(dx, dy)
        for sign in (-1, 1):
            horizon = np.zeros_like(height)
            for k in (1, 2, 4, 8, 16, 28):
                dz = np.roll(height, (sign * dy * k, sign * dx * k), axis=(0, 1)) - height
                slope = dz * (n * 0.25) / (k * step_len)
                horizon = np.maximum(horizon, slope)
            ao -= (strength / (len(dirs) * 2.0)) * (horizon / np.sqrt(1.0 + horizon * horizon))
    return clamp01(ao)


def build_polar_mountain_maps():
    n = SIZE
    wx = fbm_ridged(n, 3.0, 3.0, octaves=3) * 0.048
    wy = fbm_ridged(n, 3.0, 3.0, octaves=3) * 0.042

    # Broad massif facets + domain-warped geological bedding strata (irregular thickness, broken by faults)
    macro = warp_sample(fbm_ridged(n, 2.5, 2.5, octaves=4, ridged=False), wx, wy)
    crag = warp_sample(fbm_ridged(n, 4.0, 4.0, octaves=5, ridged=True), wx * 0.7, wy * 0.7)
    fine = fbm_ridged(n, 18.0, 18.0, octaves=4, ridged=False)

    # Anisotropic rock strata: horizontally stretched fBm quantized into uneven cliff benches
    strata_raw = warp_sample(fbm_ridged(n, 2.2, 10.5, octaves=4, ridged=False), wx * 0.9, wy * 0.55)
    # Break strata continuity with oblique geological fault shears
    fault_mask = smooth(-0.35, 0.45, fbm_ridged(n, 3.5, 2.0, octaves=3))
    strata_step = smooth(-0.55, 0.55, np.sin(strata_raw * 6.4 + macro * 2.2))
    terrace = strata_step * (0.45 + 0.55 * fault_mask) + 0.5 * (1.0 - fault_mask) * (strata_raw * 0.4 + 0.5)

    # Multi-scale frost-shattered angular rock fractures (primary blocks + secondary micro-cracks)
    gap_big = periodic_cracks(n, cells=10, jitter=0.86, warp_x=wx * 0.9, warp_y=wy * 0.9)
    gap_med = periodic_cracks(n, cells=22, jitter=0.84, warp_x=wx * 0.5, warp_y=wy * 0.5)
    crack_big = 1.0 - smooth(0.012, 0.095, gap_big)
    crack_med = 1.0 - smooth(0.010, 0.080, gap_med)
    cracks = clamp01(crack_big * 0.85 + crack_med * 0.48)

    # Vertical meltwater / snow couloir channels carved into rock faces
    chute_field = warp_sample(fbm_ridged(n, 9.0, 2.4, octaves=4, ridged=True), wx * 0.65, wy * 0.4)
    chute = smooth(0.42, 0.88, chute_field)

    # Sculpted rock heightfield
    height = (
        0.30 * (macro * 0.35 + 0.5)
        + 0.32 * crag
        + 0.24 * terrace
        + 0.12 * (fine * 0.35 + 0.5)
        - 0.22 * cracks
        - 0.14 * chute
    )
    height = (height - height.min()) / (height.max() - height.min() + 1e-6)

    # Tangent-space normal map
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 7.8
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 7.8
    nrm = np.stack([-dx, -dy, np.ones_like(height)], axis=-1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)

    # Cavity AO + crevice darkening
    ao = horizon_ao(height, strength=1.35)
    ao = clamp01(ao * (1.0 - 0.46 * crack_big) * (1.0 - 0.22 * crack_med))

    # Roughness: rough frost-weathered granite (0.82-0.95), slightly slicker dark icy fissures (0.48)
    rough = clamp01(0.85 + 0.09 * fine - 0.26 * crack_big - 0.12 * chute + 0.06 * (1.0 - crag))

    # Snow-catch ledge mask: upward-facing shelves, broken terraces, and vertical snow chutes
    up_shelf = clamp01(0.5 + 0.5 * (-dy / np.sqrt(1.0 + dx * dx + dy * dy)))
    snow_catch = clamp01(
        0.44 * smooth(0.40, 0.78, up_shelf)
        + 0.30 * terrace
        + 0.32 * chute
        - 0.28 * crack_big
        + 0.12 * (fine * 0.4 + 0.5)
    )

    # Rich Nordic dark basaltic gneiss, weathered slate, mineral quartz flecks, subarctic lichen
    slate_deep = np.array([0.10, 0.15, 0.21], dtype=np.float32)
    slate_mid = np.array([0.21, 0.28, 0.35], dtype=np.float32)
    granite_ridge = np.array([0.36, 0.43, 0.49], dtype=np.float32)
    moss_lichen = np.array([0.22, 0.33, 0.28], dtype=np.float32)
    rime_frost = np.array([0.66, 0.76, 0.84], dtype=np.float32)

    t_rock = clamp01(0.42 * terrace + 0.38 * crag + 0.20 * (fine * 0.35 + 0.5))
    albedo = slate_deep * (1.0 - t_rock[..., None]) + slate_mid * t_rock[..., None]
    ridge_hi = smooth(0.56, 0.90, crag) * 0.48
    albedo = albedo * (1.0 - ridge_hi[..., None]) + granite_ridge * ridge_hi[..., None]
    moss_m = smooth(0.48, 0.84, terrace * (0.55 + 0.45 * (macro * 0.4 + 0.5))) * (1.0 - cracks) * 0.38
    albedo = albedo * (1.0 - moss_m[..., None]) + moss_lichen * moss_m[..., None]
    rime_m = smooth(0.58, 0.92, up_shelf * terrace + 0.35 * chute) * (1.0 - crack_big) * 0.26
    albedo = albedo * (1.0 - rime_m[..., None]) + rime_frost * rime_m[..., None]
    albedo *= (0.44 + 0.56 * ao)[..., None]

    save_webp("albedo", albedo, quality=82, max_bytes=52000)
    save_webp("normal", nrm * 0.5 + 0.5, quality=84, max_bytes=56000)
    save_webp("mask", np.stack([ao, rough, snow_catch], axis=-1), quality=82, max_bytes=50000)


build_polar_mountain_maps()
print("Blender polar mountains bake complete:", bpy.app.version_string)
