"""blender -b -t 2 --factory-startup -P tools/blender/ship-mountains.py

Bake planetary mountain ridge PBR tiles & orbital Earth/Moon relief maps via Blender 4.2:
  - src/assets/detail-ship-ridge-albedo.webp : Stratified basalt/ochre canyon rock & frost veins
  - src/assets/detail-ship-ridge-normal.webp : Tangent-space normal for tectonic ledges & gullies
  - src/assets/detail-ship-ridge-mask.webp   : R = horizon AO, G = roughness, B = frost-catch mask
  - src/assets/detail-ship-earth-relief.webp : Equirectangular Earth continental mountain normal XY + elevation
  - src/assets/detail-ship-moon-relief.webp  : Equirectangular lunar crater/ridge normal XY + relief height
"""
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / "src/assets"
OUT.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'
scene.render.dither_intensity = 0
rng = np.random.default_rng(5197)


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
    out = OUT / f"detail-ship-{name}.webp"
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


def tile_noise(h, w, fx, fy):
    u = np.fft.rfftfreq(w)[None, :] * w / fx
    v = np.fft.fftfreq(h)[:, None] * h / fy
    spec = np.fft.rfft2(rng.normal(size=(h, w)))
    env = np.exp(-2.2 * (u * u + v * v))
    env[0, 0] = 0.0
    field = np.fft.irfft2(spec * env, s=(h, w)).astype(np.float32)
    return field / (field.std() + 1e-6)


def warp_sample(field, dx, dy):
    h, w = field.shape
    y, x = np.indices((h, w), dtype=np.float32)
    sx = (x + dx * w) % w
    sy = (y + dy * h) % h
    x0 = np.floor(sx).astype(np.int32)
    y0 = np.floor(sy).astype(np.int32)
    x1 = (x0 + 1) % w
    y1 = (y0 + 1) % h
    tx = sx - x0
    ty = sy - y0
    return (
        field[y0, x0] * (1.0 - tx) * (1.0 - ty)
        + field[y0, x1] * tx * (1.0 - ty)
        + field[y1, x0] * (1.0 - tx) * ty
        + field[y1, x1] * tx * ty
    )


def fbm(h, w, fx, fy, octaves=5, ridged=False):
    acc = np.zeros((h, w), dtype=np.float32)
    amp = 0.54
    wt = 0.0
    for _ in range(octaves):
        g = tile_noise(h, w, fx, fy)
        if ridged:
            r = 1.0 - np.clip(np.abs(g) * 0.70, 0.0, 1.0)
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
            dist = np.sqrt((dx * 0.90) ** 2 + (dy * 1.15) ** 2) * cells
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
            for k in (1, 2, 4, 8, 16, 26):
                dz = np.roll(height, (sign * dy * k, sign * dx * k), axis=(0, 1)) - height
                slope = dz * (n * 0.24) / (k * step_len)
                horizon = np.maximum(horizon, slope)
            ao -= (strength / (len(dirs) * 2.0)) * (horizon / np.sqrt(1.0 + horizon * horizon))
    return clamp01(ao)


def bake_planetary_ridges(n=512):
    wx = fbm(n, n, 3.0, 3.0, octaves=3) * 0.044
    wy = fbm(n, n, 3.0, 3.0, octaves=3) * 0.040

    macro = warp_sample(fbm(n, n, 2.5, 2.5, octaves=4, ridged=False), wx, wy)
    ridge = warp_sample(fbm(n, n, 4.2, 4.2, octaves=5, ridged=True), wx * 0.7, wy * 0.7)
    fine = fbm(n, n, 20.0, 20.0, octaves=4, ridged=False)

    # Terraced tectonic canyon strata + fault dislocations
    strata_raw = warp_sample(fbm(n, n, 2.0, 9.5, octaves=4, ridged=False), wx * 0.85, wy * 0.45)
    fault = smooth(-0.3, 0.45, fbm(n, n, 3.2, 2.2, octaves=3))
    strata = smooth(-0.52, 0.52, np.sin(strata_raw * 6.0 + macro * 1.9))
    terrace = strata * (0.48 + 0.52 * fault) + (1.0 - fault) * (strata_raw * 0.35 + 0.5)

    # Sharp tectonic fracture networks & vertical erosion ravines
    gap_big = voronoi_cracks(n, 9, 0.86, wx * 0.8, wy * 0.8)
    gap_sub = voronoi_cracks(n, 20, 0.84, wx * 0.45, wy * 0.45)
    crack_big = 1.0 - smooth(0.012, 0.095, gap_big)
    crack_sub = 1.0 - smooth(0.010, 0.075, gap_sub)
    cracks = clamp01(crack_big * 0.85 + crack_sub * 0.44)

    ravine = smooth(0.45, 0.90, warp_sample(fbm(n, n, 8.5, 2.6, octaves=4, ridged=True), wx * 0.5, wy * 0.35))

    height = (
        0.28 * (macro * 0.35 + 0.5)
        + 0.34 * ridge
        + 0.26 * terrace
        + 0.12 * (fine * 0.35 + 0.5)
        - 0.21 * cracks
        - 0.15 * ravine
    )
    height = (height - height.min()) / (height.max() - height.min() + 1e-6)

    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 7.6
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 7.6
    nrm = np.stack([-dx, -dy, np.ones_like(height)], axis=-1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)

    ao = horizon_ao(height, strength=1.32)
    ao = clamp01(ao * (1.0 - 0.44 * crack_big) * (1.0 - 0.20 * crack_sub))

    # Matte planetary basalt/regolith (0.82-0.96) vs frozen crystalline crevices (0.42)
    rough = clamp01(0.86 + 0.08 * fine - 0.24 * crack_big - 0.16 * ravine + 0.05 * (1.0 - ridge))

    up_shelf = clamp01(0.5 + 0.5 * (-dy / np.sqrt(1.0 + dx * dx + dy * dy)))
    frost_catch = clamp01(
        0.44 * smooth(0.40, 0.80, up_shelf)
        + 0.30 * terrace
        + 0.30 * ravine
        - 0.25 * crack_big
        + 0.10 * (fine * 0.4 + 0.5)
    )

    # Exoplanet dark slate basalt, iron-ochre mineral bands, and dusty frosted scree
    basalt = np.array([0.13, 0.16, 0.22], dtype=np.float32)
    slate = np.array([0.24, 0.29, 0.37], dtype=np.float32)
    iron_band = np.array([0.44, 0.32, 0.24], dtype=np.float32)
    scree_lit = np.array([0.40, 0.45, 0.51], dtype=np.float32)

    t = clamp01(0.45 * terrace + 0.35 * ridge + 0.20 * (fine * 0.35 + 0.5))
    albedo = basalt * (1.0 - t[..., None]) + slate * t[..., None]
    iron_m = smooth(0.44, 0.80, terrace * (0.55 + 0.45 * (macro * 0.4 + 0.5))) * 0.42
    albedo = albedo * (1.0 - iron_m[..., None]) + iron_band * iron_m[..., None]
    crest_m = smooth(0.58, 0.92, ridge) * 0.42
    albedo = albedo * (1.0 - crest_m[..., None]) + scree_lit * crest_m[..., None]
    albedo *= (0.44 + 0.56 * ao)[..., None]

    save_webp("ridge-albedo", albedo, quality=82, max_bytes=52000)
    save_webp("ridge-normal", nrm * 0.5 + 0.5, quality=82, max_bytes=56000)
    save_webp("ridge-mask", np.stack([ao, rough, frost_catch], axis=-1), quality=80, max_bytes=50000)


def bake_earth_relief(w=512, h=256):
    """Equirectangular continental mountain chain normals & elevation matching ship.py continents."""
    lat, lon = (np.indices((h, w), dtype=np.float32) + 0.5) * (360.0 / w)
    lat -= 90.0
    lon = (lon + 125.0) % 360.0 - 180.0

    # Major planetary orogenic belts (Himalayas, Andes, Rockies, Alps, East African Rift, Urals)
    belts = [
        (31.0, 84.0, 8.5, 22.0, 1.00),    # Himalayas & Tibetan Plateau
        (-18.0, -70.0, 26.0, 5.5, 0.92),  # Andes cordillera
        (46.0, -112.0, 18.0, 8.0, 0.85),  # Rocky Mountains
        (46.0, 11.0, 5.0, 11.0, 0.72),    # European Alps
        (2.0, 36.0, 16.0, 6.0, 0.68),     # East African Highlands
        (60.0, 60.0, 14.0, 5.5, 0.55),    # Urals
        (36.0, 108.0, 12.0, 16.0, 0.70),  # East Asian ranges
        (72.0, -40.0, 10.0, 14.0, 0.65),  # Greenland ice sheet ridges
    ]
    orogeny = np.zeros((h, w), dtype=np.float32)
    for blat, blon, dlat, dlon, amp in belts:
        dl = ((lon - blon + 180.0) % 360.0) - 180.0
        orogeny = np.maximum(orogeny, amp * np.exp(-((lat - blat) / dlat) ** 2 - (dl / dlon) ** 2))

    ridge_hi = fbm(h, w, 10.0, 5.0, octaves=5, ridged=True)
    ridge_fine = fbm(h, w, 26.0, 13.0, octaves=4, ridged=True)
    broad = fbm(h, w, 5.0, 3.0, octaves=4, ridged=False) * 0.35 + 0.5

    elev = clamp01((0.18 + 0.82 * orogeny) * (0.52 * ridge_hi + 0.32 * ridge_fine + 0.16 * broad))
    # Taper relief toward poles to avoid polar pinch artifacts
    pole_damp = np.clip(np.cos(np.deg2rad(lat)) * 1.4, 0.08, 1.0)
    dx = (np.roll(elev, -1, axis=1) - np.roll(elev, 1, axis=1)) * 11.0 * pole_damp
    dy = (np.roll(elev, -1, axis=0) - np.roll(elev, 1, axis=0)) * 11.0 * pole_damp
    inv = 1.0 / np.sqrt(1.0 + dx * dx + dy * dy)
    nx = clamp01(-dx * inv * 0.5 + 0.5)
    ny = clamp01(-dy * inv * 0.5 + 0.5)
    save_webp("earth-relief", np.stack([nx, ny, elev], axis=-1), quality=82, max_bytes=48000)


def bake_moon_relief(w=512, h=256):
    """Equirectangular lunar craters, central peak ridges, wrinkle dorsa & highland relief."""
    y, x = (np.indices((h, w), dtype=np.float32) + 0.5) / np.array([h, w], dtype=np.float32)[:, None, None]
    lat = (y - 0.5) * np.pi
    cos_lat = np.clip(np.cos(lat), 0.16, 1.0)

    height = 0.42 + 0.24 * fbm(h, w, 6.0, 3.0, octaves=4, ridged=False) + 0.14 * fbm(h, w, 18.0, 9.0, octaves=4, ridged=True)

    # Stamp multi-scale realistic impact craters with raised rims, bowl floors & central mountain peaks
    for count, r_min, r_max, depth in [(18, 0.045, 0.095, 0.22), (48, 0.018, 0.042, 0.15), (90, 0.007, 0.017, 0.09)]:
        for _ in range(count):
            cx = rng.uniform(0.0, 1.0)
            cy = rng.uniform(0.10, 0.90)
            rad = rng.uniform(r_min, r_max)
            dx = ((x - cx + 0.5) % 1.0 - 0.5) * 2.0 * cos_lat
            dy = y - cy
            d = np.sqrt(dx * dx + dy * dy) / rad
            in_crater = d < 1.55
            if not np.any(in_crater):
                continue
            dd = d[in_crater]
            bowl = -depth * (1.0 - np.clip(dd, 0.0, 1.0) ** 2) * (dd < 1.0)
            rim = depth * 0.48 * np.exp(-((dd - 1.02) / 0.18) ** 2)
            peak = (depth * 0.34 * np.exp(-(dd / 0.18) ** 2)) if rad > 0.036 else 0.0
            height[in_crater] += bowl + rim + peak

    height = (height - height.min()) / (height.max() - height.min() + 1e-6)
    pole_damp = np.clip(np.cos(lat) * 1.4, 0.10, 1.0)
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 12.0 * pole_damp
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 12.0 * pole_damp
    inv = 1.0 / np.sqrt(1.0 + dx * dx + dy * dy)
    nx = clamp01(-dx * inv * 0.5 + 0.5)
    ny = clamp01(-dy * inv * 0.5 + 0.5)
    save_webp("moon-relief", np.stack([nx, ny, height], axis=-1), quality=82, max_bytes=48000)


bake_planetary_ridges(512)
bake_earth_relief(512, 256)
bake_moon_relief(512, 256)
print("Blender spaceship mountains bake complete:", bpy.app.version_string)
