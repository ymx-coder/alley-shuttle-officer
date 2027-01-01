"""blender -b -t 2 --factory-startup -P tools/blender/ship.py

Bake PBR tiles in tangent space, orbital Earth surface & mask maps, and exterior
spacecraft hull/livery/porthole/airlock textures. All outputs stay compact WebP.
"""
from math import cos, sin, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import noise

OUTPUT = Path(__file__).resolve().parents[2] / "src/assets"
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'
scene.render.dither_intensity = 0
rng = np.random.default_rng(4227)


def bake(name, rgb, quality=82, max_bytes=56000):
    h, w, _ = rgb.shape
    image = bpy.data.images.new(name, width=w, height=h, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    pixels = np.ones((h, w, 4), dtype=np.float32)
    pixels[:, :, :3] = np.clip(rgb, 0, 1)
    image.pixels.foreach_set(pixels.ravel())
    path = OUTPUT / ('detail-ship-' + name + '.webp')
    q = quality
    while True:
        scene.render.image_settings.quality = q
        image.save_render(filepath=str(path), scene=scene)
        size = path.stat().st_size
        if size <= max_bytes or q <= 52:
            break
        q -= 8
    bpy.data.images.remove(image)
    print(path.name, size, f"q={q}", flush=True)


def ramp(a, b, value):
    t = np.clip((value - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    weight = t[..., None]
    return a * (1 - weight) + b * weight


def grain(width, height, span_x, span_y):
    u = np.fft.rfftfreq(width)[None, :] * span_x
    v = np.fft.fftfreq(height)[:, None] * span_y
    spectrum = np.fft.rfft2(rng.normal(size=(height, width)))
    field = np.fft.irfft2(spectrum * np.exp(-4 * (u*u + v*v)))
    return field / (field.std() + 1e-8)


def surface(name):
    n = 512
    y, x = (np.indices((n, n)) + .5) / n
    mill = grain(n, n, 52, 2)
    cloud = grain(n, n, 90, 80)
    abrasion = grain(n, n, 8, 10)
    pits = ramp(-1.45, -3.0, grain(n, n, 3, 3))
    scratches = ramp(1.75, 3.0, grain(n, n, 67, 1.7))
    d = np.minimum.reduce((x, 1 - x, y, 1 - y))
    inset = ramp(.004, .016, d)
    lip = ramp(.012, .021, d) * ramp(.035, .021, d)
    # Recessed hex corner fastener sockets.
    corner_r = np.hypot(np.abs(x - .5) - .435, np.abs(y - .5) - .435)
    bolt_well = ramp(.028, .018, corner_r)
    bolt_cap = ramp(.015, .009, corner_r)
    if name == 'walkway':
        # Crisp machined aerospace diamond tread with worn center foot-path.
        u, v = (x + y) * 10, (x - y) * 10
        a, b = abs(u % 1 - .5), abs(v % 1 - .5)
        lozenge = np.sqrt(np.maximum(a - .20, 0)**2 + b*b)
        cross = np.sqrt(np.maximum(.5 - b - .20, 0)**2 + (.5 - a)**2)
        tread = ramp(.15, .048, np.minimum(lozenge, cross)) * ramp(.058, .074, d) * (1 - bolt_well)
        center_wear = np.exp(-((x - .5) * 2.6)**2)
        polish = tread * (.62 + .24 * center_wear + .12 * abrasion)
        # Subtle recessed drainage grooves dividing each deck plate into quadrants.
        mid_groove = np.maximum(ramp(.010, .002, abs(x - .5)), ramp(.010, .002, abs(y - .5))) * ramp(.06, .08, d)
        height = 1.35 * tread + 2.2 * inset + .85 * lip - .95 * mid_groove - .85 * bolt_well + .72 * bolt_cap
        rough = .88 - .22 * polish - .20 * lip + .14 * mid_groove - .18 * bolt_cap
        luminance = .75 + .13 * polish - .16 * mid_groove + .10 * bolt_cap
    else:
        # Brushed spacecraft cladding with crisp panel sub-seams and latch recesses.
        joint_h = ramp(.007, .001, abs(y - .74)) * ramp(.065, .085, d)
        joint_v = ramp(.007, .001, abs(x - .36)) * ramp(.065, .085, d) * ramp(.74, .71, y)
        joint = np.maximum(joint_h, joint_v)
        latch = ramp(.024, .012, np.hypot((x - .68) * 1.4, (y - .74) * 3.0))
        height = 1.6 * inset + .72 * lip - .82 * joint - .78 * bolt_well + .68 * bolt_cap - .55 * latch
        rough = .74 - .21 * lip + .15 * joint - .18 * bolt_cap
        luminance = .89 - .20 * joint - .18 * bolt_well + .12 * bolt_cap
    height += .048 * mill - .22 * pits - .24 * scratches + .05 * abrasion
    rough += .042 * mill + .05 * cloud - .12 * scratches
    ao = .62 + .38 * inset - .16 * pits - .22 * bolt_well + .14 * bolt_cap
    luminance += .028 * mill + .032 * cloud + .024 * abrasion + .08 * lip - .09 * pits + .10 * scratches
    oxides = ramp(.62, 1.65, cloud + .20 * abrasion) * (.06 + .34 * (1 - inset))
    rgb = mix(np.array([.95, .98, 1.0]), np.array([.98, .75, .54]), oxides)
    bake(name + '-color', rgb * luminance[..., None] * (.32 + .68 * ao[..., None]), quality=80)
    slopes = [(np.roll(height, 1, axis=k) - np.roll(height, -1, axis=k)) * .62 for k in (1, 0)]
    normal = np.stack([*slopes, np.ones_like(x)], axis=-1)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    bake(name + '-normal', normal * .5 + .5, quality=86)
    bake(name + '-rough', np.stack([np.clip(ao, .12, 1), np.clip(rough, .12, .98), np.clip(rough, .12, .98)], axis=-1), quality=76)


def hull_livery():
    # Exterior spacecraft pressure hull livery + matching tangent-space normal map.
    w, h = 512, 256
    y, x = (np.indices((h, w)) + .5) / np.array([h, w])[:, None, None]
    brush = grain(w, h, 3, 46)
    blotch = grain(w, h, 24, 18)
    # Station panel rings & longitudinal stringer seams.
    seams_u = np.zeros_like(x)
    for sx in [.10, .24, .39, .54, .69, .83, .92]:
        seams_u = np.maximum(seams_u, ramp(.008, .0015, abs(x - sx)))
    seams_v = np.zeros_like(y)
    for sy in [.08, .22, .36, .50, .64, .78, .92]:
        seams_v = np.maximum(seams_v, ramp(.010, .002, abs(y - sy)))
    seam = np.maximum(seams_u, seams_v)
    # Staggered rivets along longitudinal & circumferential panel borders.
    ru = np.abs(((x * 28.0) % 1.0) - .5)
    rv = np.abs(((y * 14.0) % 1.0) - .5)
    near_u = ramp(.024, .010, np.min([abs(x - sx) for sx in [.10, .24, .39, .54, .69, .83]], axis=0))
    rivet = ramp(.18, .08, np.hypot(ru * 1.4, rv)) * near_u * (1 - seam)

    # Aerospace hull paint: titanium-white panels, deep slate-blue dorsal/ventral bands, warm copper accent stripe.
    base = np.full((h, w, 3), [.80, .86, .90], dtype=np.float32)
    panel_id = (np.floor(x * 7) * 13 + np.floor(y * 7) * 5) % 4
    tone_shift = np.where(panel_id == 0, .96, np.where(panel_id == 1, 1.04, np.where(panel_id == 2, .91, 1.01)))
    base *= tone_shift[..., None]
    blue_band = np.maximum(ramp(.14, .11, abs(x - .17)), ramp(.11, .08, abs(x - .76)))
    gold_pin = ramp(.018, .006, abs(x - .865))
    soot = ramp(.18, .0, x) * (.45 + .55 * ramp(-.6, 1.4, blotch))
    base = mix(base, np.array([.22, .34, .44]), blue_band * .88)
    base = mix(base, np.array([.86, .62, .34]), gold_pin * .92)
    base = mix(base, np.array([.18, .20, .24]), soot * .55)
    base *= (.94 + .045 * brush + .03 * blotch - .24 * seam + .08 * rivet)[..., None]
    bake('v13-livery', base, quality=84)

    height = -.85 * seam + .42 * rivet + .06 * brush + .04 * blotch
    dx = (np.roll(height, 1, axis=1) - np.roll(height, -1, axis=1)) * 1.2
    dy = (np.roll(height, 1, axis=0) - np.roll(height, -1, axis=0)) * 1.2
    nrm = np.stack([dx, dy, np.ones_like(dx)], axis=-1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    bake('v9-hull-normal', nrm * .5 + .5, quality=86)


def cabin_bays_and_cockpit():
    # 6 warm illuminated interior rooms for the 6 recessed exterior viewport bays.
    w, h = 768, 128
    img = np.zeros((h, w, 3), dtype=np.float32)
    y_all, x_all = (np.indices((h, w)) + .5) / np.array([h, w])[:, None, None]
    for i in range(6):
        x0, x1 = i * 128, (i + 1) * 128
        u = (np.arange(128)[None, :] + .5) / 128.0
        v = (np.arange(h)[:, None] + .5) / h
        # Architectural perspective back wall, ceiling cove, warm recessed lamp, and interior silhouette.
        wall = np.broadcast_to(np.array([.22, .28, .36], dtype=np.float32), (h, 128, 3)) * (1 - .35 * abs(u - .5))[..., None]
        warm_pool = np.exp(-((u - (.36 + .06 * (i % 3)))**2 / .14 + (v - .68)**2 / .18))
        cool_console = np.exp(-((u - (.68 - .05 * (i % 2)))**2 / .07 + (v - .42)**2 / .08))
        ceiling_bar = ramp(.09, .02, abs(v - .88)) * ramp(.06, .16, np.minimum(u, 1 - u))
        floor_strip = ramp(.14, .0, v)
        col = wall + np.array([1.0, .74, .42]) * warm_pool[..., None] * .85
        col += np.array([1.0, .86, .62]) * ceiling_bar[..., None] * .95
        if i in (1, 3, 5):
            col += np.array([.28, .82, .98]) * cool_console[..., None] * .75
        else:
            col += np.array([.98, .66, .30]) * cool_console[..., None] * .45
        # Soft interior window mullion & bulkhead frame shadow.
        vig = ramp(.0, .14, np.minimum(np.minimum(u, 1 - u), np.minimum(v, 1 - v)))
        col = mix(np.array([.07, .10, .15]), col, vig) * (1 - .45 * floor_strip[..., None])
        img[:, x0:x1] = col
    bake('v12-bay-back', img, quality=86)

    # Flight-deck canopy interior: deep space-glass gradient + multi-screen cyan/amber HUD instrument strip.
    cw, ch = 512, 256
    cy, cx = (np.indices((ch, cw)) + .5) / np.array([ch, cw])[:, None, None]
    cockpit = mix(np.array([.05, .10, .16]), np.array([.14, .28, .38]), ramp(.15, .85, cy))
    dash = ramp(.34, .28, cy)
    cockpit = mix(cockpit, np.array([.07, .09, .12]), dash)
    # 5 angled MFD telemetry displays along lower glareshield.
    for k in range(5):
        mx = .12 + k * .19
        box = ramp(.072, .062, abs(cx - mx)) * ramp(.075, .062, abs(cy - .16))
        border = ramp(.078, .070, abs(cx - mx)) * ramp(.082, .072, abs(cy - .16)) * (1 - box)
        wave = ramp(.012, .003, abs(cy - (.16 + .028 * np.sin((cx - mx) * 65 + k))))
        cockpit = mix(cockpit, np.array([.12, .34, .46]), box * .85)
        cockpit += np.array([.38, .88, 1.0]) * (border * .55 + box * wave * .75)[..., None]
        # Subtle amber caution pips beside each display.
        pip = ramp(.012, .004, np.hypot(cx - (mx + .048), (cy - .21) * .6))
        cockpit += np.array([1.0, .70, .30]) * pip[..., None] * .85
    # Glare bar along glareshield edge.
    cockpit += np.array([.42, .74, .88]) * (ramp(.014, .003, abs(cy - .30)) * .55)[..., None]
    bake('v14-cockpit-color', cockpit, quality=86)

    # Aft circular pressure bulkhead airlock iris.
    aw = 512
    ay, ax = (np.indices((aw, aw)) + .5) / aw * 2.0 - 1.0
    r = np.hypot(ax, ay)
    ang = np.arctan2(ay, ax)
    brush_r = grain(aw, aw, 18, 18)
    metal_base = mix(np.array([.38, .47, .54]), np.array([.58, .66, .71]), ramp(.95, .15, r))
    metal_base *= (1.0 + .06 * brush_r)[..., None]
    # Concentric machined pressure rings & 6 radial locking channels.
    rings = np.maximum.reduce([
        ramp(.022, .006, abs(r - .90)),
        ramp(.020, .006, abs(r - .72)),
        ramp(.016, .005, abs(r - .46)),
        ramp(.022, .006, abs(r - .16)),
    ])
    spokes = ramp(.016, .004, np.abs(np.sin(ang * 3.0)) * r) * ramp(.15, .20, r) * ramp(.92, .88, r)
    # 12 perimeter clamp bolts.
    bolt_ang = ((ang + np.pi) / (tau / 12.0)) % 1.0 - .5
    bolts = ramp(.035, .016, np.hypot(r - .81, bolt_ang * .42))
    gold_ring = ramp(.016, .005, abs(r - .76)) * (0.4 + 0.6 * (np.sin(ang * 12.0) > 0))
    airlock = metal_base * (1 - .42 * rings[..., None] - .36 * spokes[..., None])
    airlock = mix(airlock, np.array([.84, .66, .38]), gold_ring * .78)
    airlock = mix(airlock, np.array([.82, .88, .92]), bolts * .75)
    bake('v15-airlock-color', airlock, quality=82)

    # Crisp orbital environment map for exterior ship metalwork & canopy reflections.
    ew, eh = 256, 128
    ev, eu = (np.indices((eh, ew)) + .5) / np.array([eh, ew])[:, None, None]
    eaz = (eu - .5) * tau
    eel = (.5 - ev) * np.pi
    edx, edy, edz = np.cos(eel) * np.sin(eaz), np.sin(eel), np.cos(eel) * np.cos(eaz)
    env = np.full((eh, ew, 3), [.03, .05, .10], dtype=np.float32)
    sun_d = np.maximum(0.0, -edx * .52 + edy * .68 + edz * .51)
    env += np.array([.95, .98, 1.0]) * (sun_d ** 22)[..., None] * 1.4
    env += np.array([.40, .62, .88]) * (sun_d ** 4)[..., None] * .55
    earth_d = np.maximum(0.0, edx * .45 - edy * .22 - edz * .86)
    env += np.array([.18, .54, .92]) * (earth_d ** 5)[..., None] * .90
    warm_d = np.maximum(0.0, edx * .60 - edy * .45 + edz * .66)
    env += np.array([.68, .44, .24]) * (warm_d ** 4)[..., None] * .38
    bake('v14-reflection', env, quality=84)


def globe():
    w, h = 1024, 512
    lat, lon = (np.indices((h, w)) + .5) * (360 / w)
    lat -= 90
    lon = (lon + 125) % 360 - 180

    def sphere(seed, scale, octaves=5):
        longitude = [(cos(i * tau / 256), sin(i * tau / 256)) for i in range(256)]
        values = []
        for row in range(129):
            a = (row / 128 - .5) * tau * .5
            r = cos(a) * scale
            values.append([noise.fractal((r * x + seed, r * y, sin(a) * scale), .68, 2.05, octaves,
                                         noise_basis='PERLIN_NEW') for x, y in longitude])
        ys, xs = (np.indices((h, w)) + .5) / 4
        ix, iy = xs.astype(int), ys.astype(int)
        table = np.asarray(values)
        def line(j):
            return table[j, ix] * (1 - xs + ix) + table[j, (ix + 1) % 256] * (xs - ix)
        return line(iy) * (1 - ys + iy) + line(iy + 1) * (ys - iy)

    large = sphere(17, 4.0)
    medium = sphere(64, 10.5)
    fine = sphere(131, 22.0, octaves=4)
    sand = grain(w, h, 5, 5)
    x = lon + 4.4 * large + 2.5 * medium + .85 * fine + .42 * sand
    y = lat + 4.0 * medium + 1.6 * large + .75 * fine + .48 * sand
    land = np.zeros((h, w), dtype=bool)
    for outline in [
        [(-17,15),(-6,36),(17,36),(33,31),(44,12),(51,11),(40,-6),(35,-23),(20,-35),
         (12,-18),(8,5),(-8,5)],
        [(-10,36),(-9,44),(6,51),(10,57),(5,61),(27,71),(42,64),(90,76),(137,71),
         (176,65),(168,60),(130,44),(119,24),(106,18),(102,4),(88,23),(77,7),
         (66,24),(57,26),(46,12),(34,31),(23,39),(15,38),(6,43),(1,36)],
        [(112,-21),(130,-12),(139,-17),(145,-10),(154,-28),(147,-39),(131,-32),(115,-35)],
        [(-166,66),(-146,71),(-109,69),(-88,58),(-70,63),(-57,50),(-75,40),(-82,25),
         (-96,28),(-85,11),(-105,20),(-118,32),(-131,52),(-155,59)],
        [(-81,9),(-65,11),(-43,-1),(-35,-7),(-47,-23),(-57,-37),(-68,-54),(-76,-42),(-71,-22),(-81,-6)],
        [(-52,59),(-68,77),(-29,83),(-19,70)], [(44,-13),(48,-13),(46,-25)],
        [(99,4),(138,-4),(143,-10),(106,-7)], [(130,32),(142,45),(140,34)],
        [(-9,50),(-1,57),(2,53)]
    ]:
        inside = np.zeros_like(land)
        for (x1, y1), (x2, y2) in zip(outline, outline[1:] + outline[:1]):
            if y1 != y2:
                inside ^= ((y1 > y) != (y2 > y)) & (x < x1 + (y - y1) * (x2 - x1) / (y2 - y1))
        land |= inside

    # Richer biome palette: lush tropical/temperate forest, highland alpine ridges, warm arid belts.
    dry = ramp(.12, .92, np.exp(-((abs(lat) - 24) / 11.5)**2) + .48 * medium + .18 * fine + .08 * sand)
    forest = mix(np.array([26, 62, 46]), np.array([56, 92, 60]), ramp(-.5, .8, large + .5 * fine))
    desert = mix(np.array([164, 126, 84]), np.array([204, 168, 118]), ramp(-.4, .9, medium + .4 * sand))
    soil = mix(forest, desert, dry)
    # High mountain snow-dusted ridgelines.
    ridge = ramp(.65, 1.35, np.abs(medium) + .8 * fine) * (1 - dry * .7)
    soil = mix(soil, np.array([175, 178, 174]), ridge * .55)
    soil += (14 * large + 22 * medium + 14 * fine + 8 * sand)[..., None]

    # Bathymetric ocean shelves (shallow turquoise reefs -> deep cobalt abyss).
    shelf = land.astype(float)
    for i in (1, 2, 4, 6):
        shelf = sum(np.roll(shelf, j, axis=k) for k in (0, 1) for j in (-i, i)) * .25
    shallow = np.clip(1.35 * shelf + .14 + .22 * large, 0, 1)
    water = mix(np.array([7, 26, 64]), np.array([22, 118, 146]), shallow)
    water += (4 * large + 5 * medium)[..., None]

    ground = mix(water, soil, land.astype(float))
    ice = ramp(66, 75, abs(y) + 7.5 * large + 3.2 * medium)
    ground = mix(ground, np.array([218, 232, 238]), ice)

    # Multi-scale swirling cyclones & trade-wind cloud cover (baked into G of masks + subtle preview on color).
    cy, cx = np.indices((h, w), dtype=float)
    for sx, sy, strength, spread in [
        (136, 358, 3.1, 1100), (275, 176, -2.9, 1250),
        (528, 346, 3.8, 1200), (746, 193, -2.6, 1050), (873, 293, 2.2, 950)
    ]:
        dx, dy = cx - sx, cy - sy
        angle = strength * np.exp(-(dx**2 + dy**2) / spread)
        cx, cy = sx + dx * np.cos(angle) - dy * np.sin(angle), sy + dx * np.sin(angle) + dy * np.cos(angle)
    cloud_field = grain(w, h, 44, 18) + .62 * grain(w, h, 14, 9) + .40 * grain(w, h, 5, 4)
    cloud_field = cloud_field[(cy + 7 * medium).astype(int) % h, (cx + 5 * large).astype(int) % w]
    cloud_alpha = .94 * ramp(-.16, 1.85, cloud_field + .20 * fine + .15 * sand)

    # Keep crisp continents on earth-color with faint soft cloud tint so direct fallback still reads cleanly.
    color_preview = ground * (1 - .20 * np.roll(cloud_alpha, (2, -2), axis=(0, 1)))[..., None]
    color_preview = mix(color_preview, np.array([242, 248, 255]), cloud_alpha * .30)
    bake('earth-color', color_preview / 255.0, quality=78, max_bytes=54000)

    # Downsample masks to 768x384 for compact <52KB WebP:
    # R = ocean specular mask, G = cloud alpha, B = night city light clusters on inhabited land.
    mw, mh = 768, 384
    yi = (np.linspace(0, h - 1, mh)).astype(int)
    xi = (np.linspace(0, w - 1, mw)).astype(int)
    land_m = land[np.ix_(yi, xi)]
    ice_m = ice[np.ix_(yi, xi)]
    shelf_m = shelf[np.ix_(yi, xi)]
    dry_m = dry[np.ix_(yi, xi)]
    lat_m = lat[np.ix_(yi, xi)]
    ocean_spec = (1.0 - land_m.astype(float)) * (1.0 - ice_m)
    cloud_m = cloud_alpha[np.ix_(yi, xi)]
    # Night city clusters: dense near temperate coasts, sparse inland/deserts/poles.
    pop_band = np.exp(-((np.abs(lat_m) - 34) / 22)**2) * (1 - ice_m) * (1 - .75 * dry_m)
    coastal = np.clip(shelf_m * 2.4, .22, 1.0)
    city_clusters = ramp(.55, 1.75, grain(mw, mh, 12, 9) + .80 * grain(mw, mh, 4, 4))
    city_sparks = ramp(.30, 1.55, grain(mw, mh, 3, 3))
    lights = land_m.astype(float) * pop_band * coastal * city_clusters * (.35 + .65 * city_sparks)
    lights = np.clip(lights * 2.2, 0, 1)
    bake('earth-masks', np.stack([ocean_spec, cloud_m, lights], axis=-1), quality=78, max_bytes=52000)


surface('walkway')
surface('aluminium')
hull_livery()
cabin_bays_and_cockpit()
globe()
