"""blender -b -t 2 --factory-startup -P tools/blender/tower-glazing.py

Linear data textures for the curved curtain wall, surrounding skyline windows,
and twilight environment reflections. One UV unit spans one floor and one bay.
"""
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / 'src/assets/tower'
OUT.mkdir(exist_ok=True, parents=True)
rng = np.random.default_rng(8571)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'
scene.render.dither_intensity = 0


def write(name, channels, quality=84):
    h, w, _ = channels.shape
    data = np.ones((h, w, 4), dtype=np.float32)
    data[:, :, :3] = np.clip(channels, 0, 1)
    image = bpy.data.images.new(name, w, h, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    image.pixels.foreach_set(data.ravel())
    out_path = OUT / f'{name}.webp'
    scene.render.image_settings.quality = quality
    image.save_render(filepath=str(out_path), scene=scene)
    size = out_path.stat().st_size
    if size >= 58000 and quality > 55:
        scene.render.image_settings.quality = quality - 14
        image.save_render(filepath=str(out_path), scene=scene)
        size = out_path.stat().st_size
    print(name, w, h, size)
    bpy.data.images.remove(image)


def glazing(n=512):
    y, x = (np.indices((n, n)) + .5) / n
    grain = rng.normal(0, .014, (n, n))
    # Subtle twin-pane thermal pillow bow across each vision panel.
    pane_x = np.where(x < .34, x / .34, (x - .34) / .66)
    pane_y = np.clip((y - .20) / .73, 0, 1)
    bow = -.016 * np.sin(np.pi * pane_x)**2 * np.sin(np.pi * pane_y)**2
    height = bow.copy()
    rough = .092 + .10 * grain
    metal = np.full_like(height, .04)

    def strip(distance, width, bevel, lift, r, m):
        f = np.clip((width - distance) / bevel, 0, 1)
        f = f * f * (3 - 2 * f)
        height[:] += f * (lift - height)
        rough[:] += f * (r + .6 * grain - rough)
        metal[:] += f * (m - metal)

    seam = np.minimum(x, 1 - x)
    # Recessed shadow-box spandrel backing & 4 crisp horizontal louver blades.
    strip(abs(y - .10), .102, .010, -.004, .44, .68)
    for slat in [.032, .068, .104, .140]:
        strip(abs(y - slat), .012, .008, .026, .30, .88)
    # Recessed silicone gasket channel beside mullions.
    strip(seam, .068, .010, -.016, .68, .10)
    strip(abs(x - .34), .030, .008, -.010, .64, .14)
    # Extruded vertical aluminum pressure caps & secondary mullion.
    strip(abs(x - .34), .018, .008, .028, .26, .90)
    strip(seam, .046, .014, .054, .21, .95)
    # Floor-slab transom bar, shadow sill, and upper drip cap.
    strip(abs(y - .194), .036, .012, .056, .25, .90)
    strip(abs(y - .942), .028, .014, .062, .20, .94)
    # Fine recessed mid-height vision bar.
    strip(abs(y - .565), .007, .004, .014, .32, .82)

    dy, dx = np.gradient(height, 1 / n)
    normal = np.stack((-dx * 1.35, -dy * 1.35, np.ones_like(dx)), axis=-1)
    normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
    ao = np.ones_like(height)
    for i, j in [(0, 1), (1, 0), (1, 1), (-1, 1)]:
        for sign in [-1, 1]:
            horizon = np.zeros_like(height)
            for k in [2, 4, 8, 16, 32]:
                dz = np.roll(height, (sign * i * k, sign * j * k), (0, 1)) - height
                horizon = np.maximum(horizon, dz * n / (k * np.hypot(i, j)))
            ao -= .122 * horizon / np.sqrt(1 + horizon**2)

    write('glazing-normal', normal * .5 + .5, quality=86)
    write('glazing-orm', np.stack((np.clip(ao, .18, 1), np.clip(rough, .06, .95), metal), axis=2), quality=86)


def offices():
    # 64-storey architectural office interior atlas with multi-zone temperature
    # hierarchy, recessed linear ceiling troffers, blinds, partitions, and screens.
    atlas = np.zeros((512, 512, 3), dtype=np.float32)
    palettes = [
        np.array([1.00, .68, .35]),   # 2900K warm executive amber
        np.array([1.00, .82, .56]),   # 3600K warm studio ivory
        np.array([.84, .93, 1.00]),   # 5200K crisp architectural white
        np.array([.44, .82, 1.00]),   # cool tech lab cyan
        np.array([.98, .54, .26]),    # deep lounge amber
    ]
    for floor in range(64):
        mech = (floor % 15 == 7) or (floor % 23 == 19)
        occupancy = rng.uniform(.06, .16) if mech else (rng.uniform(.36, .88) if rng.random() > .08 else rng.uniform(.08, .22))
        floor_tint = palettes[rng.integers(0, len(palettes))]
        for bay in range(64):
            if bay % 4 == 0:
                colour = palettes[rng.integers(0, len(palettes))] if rng.random() < .68 else floor_tint
            y, x = 8 * floor, 8 * bay
            room = atlas[y:y+8, x:x+8]
            if rng.random() > occupancy:
                # Faint ambient bounce in unlit rooms keeps facade alive.
                if not mech and rng.random() < .35:
                    room[2:6, 1:7] = np.array([.03, .06, .10]) * rng.uniform(.4, 1.1)
                continue
            power = .28 + .72 * (rng.random() ** 1.35)
            lamp = colour * power
            ceiling = rng.integers(5, 7) if rng.random() < .24 else 7
            # Soft interior wall bounce from floor to ceiling, bright recessed troffer on top.
            grad = np.linspace(.30, .78, ceiling - 1)[:, None, None]
            room[1:ceiling, 1:7] = lamp * grad
            room[ceiling - 1, 1:7] = np.minimum(1.0, lamp * 1.25)
            # Subtle warm desk/furniture shadow along lower edge.
            room[1:3, 1:7] *= rng.uniform(.55, .85)
            # Interior column or vertical blind mullion silhouette.
            split_col = 3 if (bay + floor) % 2 == 0 else 4
            room[:, split_col] *= .32
            if rng.random() < .26:
                room[ceiling - 2, 1:7] *= .48
            # Occasional cyan holographic display or desk monitor accent.
            if rng.random() < .32:
                mx = rng.integers(1, 5)
                room[2:4, mx:mx+2] += np.array([.06, .26, .34]) * power
    write('office-light', atlas, quality=76)


def tower_env(w=256, h=128):
    # Compact twilight metropolis equirectangular reflection map for metallic ribs & helipad.
    v, u = (np.indices((h, w)) + .5) / np.array([h, w])[:, None, None]
    az = (u - .5) * 2.0 * np.pi
    el = (.5 - v) * np.pi
    dx = np.cos(el) * np.sin(az)
    dy = np.sin(el)
    dz = np.cos(el) * np.cos(az)

    sunset = np.clip((-dx * .78 - dz * .62 + .35) / 1.07, 0, 1)
    sunset = sunset * sunset * (3 - 2 * sunset)
    h_up = np.maximum(0.0, dy)
    zenith = np.array([.04, .09, .24])[None, None, :]
    mid = (1 - sunset[..., None]) * np.array([.12, .24, .46]) + sunset[..., None] * np.array([.38, .26, .44])
    warm = (1 - sunset[..., None]) * np.array([.22, .36, .60]) + sunset[..., None] * np.array([.95, .48, .30])
    sky = mid + (zenith - mid) * np.clip(h_up / .55, 0, 1)[..., None]
    band = np.exp(-np.abs(dy) * 7.5) * (.55 + .45 * sunset)
    sky = sky * (1 - .78 * band[..., None]) + warm * (.78 * band[..., None])

    # Cool key highlight & warm sunset bounce so titanium ribs catch distinct specular edges.
    key_dot = np.maximum(0.0, dx * .56 + dy * .48 + dz * .67)
    sky += np.array([.55, .86, 1.0]) * (key_dot ** 14)[..., None] * .95
    rim_dot = np.maximum(0.0, -dx * .76 + dy * .14 - dz * .63)
    sky += np.array([1.0, .60, .34]) * (rim_dot ** 9)[..., None] * .85

    # Reflected city glow bands below horizon.
    below = np.clip((-dy - .01) / .14, 0, 1)
    city_base = np.array([.08, .15, .28])[None, None, :]
    win = np.maximum(0.0, np.sin(az * 24.0) * np.cos(el * 38.0 + np.sin(az * 7.0)))
    city_glow = np.where((np.sin(az * 13.0) > 0)[..., None],
                         np.array([.95, .64, .32]), np.array([.28, .78, 1.0]))
    ground = city_base + city_glow * (win ** 3)[..., None] * .62
    env = sky * (1 - below[..., None]) + ground * below[..., None]
    write('tower-env', env, quality=84)


glazing()
offices()
tower_env()
