"""Bake Song Dynasty青绿山水 textures & cliff mesh via Blender 4.2 headless.

Run from project root:
  ~/workspace/tools/blender-4.2.9-linux-x64/blender -b -t 2 --factory-startup -P tools/blender/landscape.py

Outputs in src/assets/landscape/:
  - limestone.webp     : Cycles-baked RG tangent normal XY, B mineral pigment + broken short cun, A cavity AO
  - cliff.glb          : Decimated sculpted limestone cliff geometry (glTF binary)
  - silk-mineral.webp  : Seamless silk warp/weft weave (R), mineral granulation (G), aged patina (B), broken cun mask (A)
  - roof-tile.webp     : Blender 3D-sculpted overlapping Song barrel tiles (RG normal XY, B raytraced AO, A weathering)
  - stone-masonry.webp : Blender 3D-sculpted staggered weathered stone blocks (RG normal XY, B raytraced AO, A pitting)
  - wood-bamboo.webp   : Seamless weathered wood grain (R), woven bamboo canopy relief (G), joint/weave AO (B), wear (A)
"""
from array import array
from math import cos, exp, floor, pi, sin, sqrt, tau
from pathlib import Path

import bpy
from mathutils import Vector, noise
from mathutils.bvhtree import BVHTree

OUTPUT = Path(__file__).resolve().parents[2] / "src/assets/landscape"
OUTPUT.mkdir(parents=True, exist_ok=True)
RESOLUTION = 512

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 8
scene.cycles.use_denoising = False
scene.render.bake.margin = 3
scene.render.bake.use_selected_to_active = True
scene.render.bake.cage_extrusion = 0.46


def clamp01(v):
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def smoothstep(e0, e1, x):
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def save_webp(name, res, pixels, alpha=True, non_color=True, quality=76):
    img = bpy.data.images.new(name, width=res, height=res, alpha=alpha)
    img.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
    img.alpha_mode = 'CHANNEL_PACKED'
    img.pixels.foreach_set(pixels)
    scene.view_settings.view_transform = 'Raw'
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.quality = quality
    scene.render.image_settings.color_mode = 'RGBA' if alpha else 'RGB'
    out_path = OUTPUT / f"{name}.webp"
    img.save_render(filepath=str(out_path), scene=scene)
    bpy.data.images.remove(img)
    print(f"wrote {out_path} ({out_path.stat().st_size} bytes)")
    return out_path


def hash2(ix, iy):
    n = sin(ix * 127.1 + iy * 311.7) * 43758.5453123
    return n - floor(n)


def broken_short_cun(x, y, scale=12.0, seed_off=0.0):
    """Broken short dry-brush cun strokes (断续短皴), clustered organically without parallel lines."""
    # Domain warp breaks up any grid regularity
    wx = noise.noise(Vector((x * 3.2 + seed_off, y * 2.8, 1.3))) * 0.28
    wy = noise.noise(Vector((x * 2.9, y * 3.5 + seed_off, 4.7))) * 0.28
    px = (x + wx) * scale
    py = (y + wy) * scale
    ix, iy = floor(px), floor(py)
    fx, fy = px - ix, py - iy

    best = 0.0
    for oy in (-1, 0, 1):
        for ox in (-1, 0, 1):
            cx, cy = ix + ox, iy + oy
            h0 = hash2(cx + seed_off * 17.0, cy + seed_off * 29.0)
            if h0 < 0.44:
                continue  # Sparse intermittent clusters, never dense parallel hatching
            h1 = hash2(cx * 1.7 + 13.0, cy * 2.3 + 5.0)
            h2 = hash2(cx * 3.1 + 7.0, cy * 1.9 + 19.0)
            # Stroke center inside cell
            dx = (ox + 0.18 + 0.64 * h1) - fx
            dy = (oy + 0.18 + 0.64 * h2) - fy
            # Varied oblique angle (~22° to 62°), modulated by local rock flow
            ang = 0.42 + 0.68 * h0 + 0.25 * noise.noise(Vector((cx * 0.25, cy * 0.25, 2.1)))
            ca, sa = cos(ang), sin(ang)
            u = dx * ca + dy * sa
            v = -dx * sa + dy * ca
            # Short tapered brush dab: length ~0.42, width ~0.075
            half_len = 0.22 + 0.26 * h1
            half_wid = 0.042 + 0.036 * h2
            taper = max(0.2, 1.0 - (u / half_len) ** 2)
            dist2 = (u / half_len) ** 2 + (v / (half_wid * taper)) ** 2
            if dist2 < 1.0:
                dab = (1.0 - dist2) ** 1.65 * (0.65 + 0.35 * h2)
                if dab > best:
                    best = dab
    return best


def ridge(x, y):
    """Song Dynasty craggy terraced limestone with broken short cun & mineral pigment grain."""
    # Broad rock massing and stepped geological ledges (岩台)
    course = noise.noise(Vector((x * 2.6, y * 2.1, 0.15)))
    warp = noise.noise(Vector((x * 6.5, y * 5.2, 0.75)))
    u = x + 0.08 * course + 0.032 * warp - 0.14 * y
    v = y + 0.05 * warp

    # Terraced rock shelves + angular axe-cut fractures (非平行波纹)
    strata_raw = noise.noise(Vector((u * 14.0, v * 4.2, 0.6)))
    terrace = smoothstep(-0.35, 0.38, strata_raw) - 0.5
    ridge1 = 1.0 - abs(noise.noise(Vector((u * 9.5, v * 7.8, 2.4))))
    ridge2 = 1.0 - abs(noise.noise(Vector((u * 21.0 + warp, v * 15.0, 5.1))))
    fracture = (ridge1 ** 2.2) * 0.65 + (ridge2 ** 2.6) * 0.35

    # Fine mineral crystal grit
    grain = noise.noise(Vector((u * 68.0, v * 68.0, 0.8)))
    micro = noise.noise(Vector((x * 145.0, y * 145.0, 3.3)))

    # Broken short dry-brush cun strokes at two organic scales, clustered on rock faces
    cun_cluster = smoothstep(-0.15, 0.45, noise.noise(Vector((x * 3.6, y * 2.9, 8.2))))
    cun_a = broken_short_cun(x, y, scale=11.0, seed_off=0.3)
    cun_b = broken_short_cun(x * 1.15 + 0.37, y * 0.95 - 0.21, scale=21.0, seed_off=1.7)
    cun = clamp01((cun_a * 0.75 + cun_b * 0.55) * (0.35 + 0.85 * cun_cluster))

    # Rock crevices
    vein = smoothstep(0.16, 0.0, abs(noise.noise(Vector((u * 26.0, v * 13.0, 4.4)))))

    height = (
        course * 0.072
        + terrace * 0.038
        + fracture * 0.028
        + grain * 0.008
        + micro * 0.003
        - vein * 0.016
        - cun * 0.014
    )
    pigment = clamp01(
        0.48
        + 0.16 * course
        + 0.15 * terrace
        + 0.14 * fracture
        + 0.14 * grain
        + 0.06 * micro
        - 0.26 * vein
        - 0.24 * cun
    )
    return height, pigment


def make_cliff_surface(name, n, sculpt):
    verts, tones, faces = [], [], []
    for j in range(n + 1):
        for i in range(n + 1):
            x, y = i / n - 0.5, j / n - 0.5
            if sculpt:
                x *= 1.04
                y *= 1.04
            h, p = ridge(x, y) if sculpt else (0.0, 1.0)
            verts.append((2.0 * x, 2.0 * y, h))
            tones.append((p, p, p, 1.0))
            if i and j:
                k = len(verts) - 1
                faces.append((k - n - 2, k - n - 1, k, k - 1))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mesh.materials.append(mat)
    if sculpt:
        attr = mesh.color_attributes.new(name="MineralPigment", type='FLOAT_COLOR', domain='POINT')
        for c, tone in zip(attr.data, tones):
            c.color = tone
        for p in mesh.polygons:
            p.use_smooth = True
        tree = mat.node_tree
        v = tree.nodes.new("ShaderNodeVertexColor")
        v.layer_name = attr.name
        emission = tree.nodes.new("ShaderNodeEmission")
        tree.links.new(v.outputs[0], emission.inputs[0])
        tree.links.new(emission.outputs[0], tree.nodes["Material Output"].inputs[0])
    else:
        uv = mesh.uv_layers.new(name="UVMap")
        for loop in mesh.loops:
            x, y, _ = verts[loop.vertex_index]
            uv.data[loop.index].uv = (0.5 * x + 0.5, 0.5 * y + 0.5)
    obj.select_set(True)
    return obj


def bake_limestone_and_cliff():
    cliff = make_cliff_surface("Carved limestone", 280, True)
    receiver = make_cliff_surface("Cliff UV", 1, False)
    bpy.context.view_layer.objects.active = receiver
    nodes = receiver.active_material.node_tree.nodes
    target = nodes.new('ShaderNodeTexImage')
    nodes.active = target

    bakes = {}
    for mode, filename in [('EMIT', 'limestone'), ('NORMAL', 'relief'), ('AO', 'occlusion')]:
        image = bpy.data.images.new(filename, width=RESOLUTION, height=RESOLUTION, alpha=False)
        image.colorspace_settings.name = 'Non-Color'
        target.image = image
        bpy.ops.object.bake(type=mode)
        bakes[mode] = array("f", [0.0]) * len(image.pixels)
        image.pixels.foreach_get(bakes[mode])
        bpy.data.images.remove(image)

    # RG = tangent normal XY, B = mineral pigment + broken short cun, A = cavity AO
    packed = bakes["NORMAL"]
    packed[2::4] = bakes["EMIT"][0::4]
    packed[3::4] = bakes["AO"][0::4]

    # Save WEBP directly and ensure compact size (< 90 KB)
    out = save_webp("limestone", RESOLUTION, packed, alpha=True, non_color=True, quality=68)
    if out.stat().st_size >= 86000:
        save_webp("limestone", RESOLUTION, packed, alpha=True, non_color=True, quality=58)

    # Export decimated cliff mesh as GLB (remove flat receiver first)
    bpy.data.objects.remove(receiver, do_unlink=True)
    mod = cliff.modifiers.new('export-decimate', 'DECIMATE')
    mod.ratio = 0.024
    bpy.ops.export_scene.gltf(filepath=str(OUTPUT / 'cliff.glb'), export_format='GLB', export_apply=True)
    print(f"wrote {OUTPUT / 'cliff.glb'} ({(OUTPUT / 'cliff.glb').stat().st_size} bytes)")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()


def torus_noise(u, v, freq, z_off=0.0):
    """4D-approximated seamless periodic noise on [0,1)^2."""
    au, av = u * tau, v * tau
    p1 = Vector((cos(au) * freq + z_off, sin(au) * freq, cos(av) * freq + sin(av) * 0.55 * freq))
    p2 = Vector((sin(av) * freq - z_off, cos(av) * freq, sin(au) * freq - cos(au) * 0.55 * freq))
    return 0.5 * (noise.noise(p1) + noise.noise(p2))


def bake_silk_mineral(res=512):
    """Seamless RGB map (no alpha so WebP preserves every channel):
    R = silk warp/weft weave (绢本经纬纤维),
    G = mineral crystal granulation (矿物颗粒),
    B = broken short dry-brush cun strokes (断续短皴).
    """
    buf = array("f", [0.0]) * (res * res * 4)
    threads = 96.0  # Fine silk warp & weft density
    for y in range(res):
        v = (y + 0.5) / res
        weft_phase = v * threads * tau
        weft_idx = floor(v * threads)
        weft_slub = 0.85 + 0.30 * hash2(weft_idx, 19.3)
        for x in range(res):
            u = (x + 0.5) / res
            warp_phase = u * threads * tau
            warp_idx = floor(u * threads)
            warp_slub = 0.85 + 0.30 * hash2(warp_idx, 7.1)

            # Plain-weave silk warp & weft over-under interlock
            checker = 1.0 if ((int(warp_idx) + int(weft_idx)) & 1) == 0 else -1.0
            warp_h = (0.5 + 0.5 * cos(warp_phase)) * warp_slub
            weft_h = (0.5 + 0.5 * cos(weft_phase)) * weft_slub
            interlock = 0.5 + 0.24 * (warp_h - weft_h) * checker
            thread_lum = 0.52 + 0.22 * (warp_h + weft_h - 1.0) + 0.16 * (interlock - 0.5)
            silk = clamp01(thread_lum + 0.06 * torus_noise(u, v, 7.0, 1.1))

            # Mineral pigment granulation (crushed malachite/azurite powder)
            g1 = torus_noise(u, v, 19.0, 4.2) * 0.5 + 0.5
            g2 = torus_noise(u, v, 43.0, 9.7) * 0.5 + 0.5
            h_fine = hash2(x * 1.13, y * 1.37)
            mineral = clamp01(0.45 * g1 + 0.35 * g2 + 0.20 * h_fine)

            # Seamless broken short cun stroke mask (wrapped across tile boundary)
            cun = 0.0
            for du in (0.0, 1.0, -1.0):
                for dv in (0.0, 1.0, -1.0):
                    val = broken_short_cun(u + du, v + dv, scale=9.5, seed_off=2.4)
                    if val > cun:
                        cun = val
            cun = clamp01(cun * (0.72 + 0.28 * mineral))

            idx = (y * res + x) * 4
            buf[idx] = silk
            buf[idx + 1] = mineral
            buf[idx + 2] = cun
            buf[idx + 3] = 1.0

    save_webp("silk-mineral", res, buf, alpha=False, non_color=True, quality=76)


def raycast_bake_relief(parts, res=256, samples=16, ao_dist=0.32):
    """Raycast-bake seamless 3D sculpted Blender geometry into tangent normal XY + AO + wear."""
    deps = bpy.context.evaluated_depsgraph_get()
    verts, faces, wear_list = [], [], []
    for obj in parts:
        mesh = obj.evaluated_get(deps).data
        start = len(verts)
        verts.extend(obj.matrix_world @ v.co for v in mesh.vertices)
        faces.extend(tuple(start + i for i in poly.vertices) for poly in mesh.polygons)
        wear_val = float(obj.get("wear", 0.5))
        wear_list.extend([wear_val] * len(mesh.polygons))
    tree = BVHTree.FromPolygons(verts, faces)

    dirs = []
    for i in range(samples):
        r = sqrt((i + 0.5) / samples)
        phi = i * 2.39996323
        dirs.append((r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - r * r))))

    buf = array("f", [0.0]) * (res * res * 4)
    for y in range(res):
        vy = (y + 0.5) * 2.0 / res - 1.0
        v01 = (y + 0.5) / res
        for x in range(res):
            vx = (x + 0.5) * 2.0 / res - 1.0
            u01 = (x + 0.5) / res
            hit, n, idx, _ = tree.ray_cast(Vector((vx, vy, 1.2)), Vector((0.0, 0.0, -1.0)))
            if hit is None:
                nx, ny, ao, wear = 0.5, 0.5, 0.25, 0.4
            else:
                # Subtle organic surface pitting perturbation
                jit_x = torus_noise(u01, v01, 14.0, 2.3) * 0.08
                jit_y = torus_noise(u01, v01, 14.0, 7.9) * 0.08
                nx = clamp01(n.x * 0.5 + 0.5 + jit_x)
                ny = clamp01(n.y * 0.5 + 0.5 + jit_y)
                u = n.orthogonal().normalized()
                v = n.cross(u)
                orig = hit + n * 0.0004
                cover = 0.0
                for a, b, c in dirs:
                    d = tree.ray_cast(orig, u * a + v * b + n * c, ao_dist)[3]
                    if d is not None:
                        cover += 1.0 - d / ao_dist
                ao = clamp01(1.0 - cover / samples)
                grit = torus_noise(u01, v01, 11.0, 5.1) * 0.5 + 0.5
                wear = clamp01(wear_list[idx] * 0.65 + grit * 0.35)
            k = (y * res + x) * 4
            buf[k] = nx
            buf[k + 1] = ny
            buf[k + 2] = ao
            buf[k + 3] = wear

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    return buf


def bake_roof_tiles(res=256):
    """Blender 3D sculpted Song overlapping curved barrel tiles (瓦垄/筒瓦) & curved drip courses."""
    parts = []
    # Dark roof sheathing base
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.08))
    base = bpy.context.object
    base.dimensions = (2.4, 2.4, 0.10)
    bpy.ops.object.transform_apply(scale=True)
    base["wear"] = 0.25
    parts.append(base)

    cols = 8
    rows = 6
    col_w = 2.0 / cols
    row_h = 2.0 / rows

    # Flat concave pan tiles (板瓦) in rows with overlap tilt
    for r in range(-1, rows + 1):
        cy = -1.0 + (r + 0.5) * row_h
        for c in range(-1, cols + 1):
            cx = -1.0 + (c + 0.5) * col_w
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, -0.015), rotation=(0.14, 0.0, 0.0))
            pan = bpy.context.object
            pan.dimensions = (col_w * 0.88, row_h * 1.08, 0.032)
            bpy.ops.object.transform_apply(scale=True)
            mod = pan.modifiers.new("Bevel", 'BEVEL')
            mod.width = 0.008
            mod.segments = 2
            pan["wear"] = 0.38 + 0.28 * hash2(c + 11, r + 5)
            parts.append(pan)

    # Raised semi-cylindrical barrel cover tiles (筒瓦瓦垄) with slight organic weathering wobble
    for c in range(-1, cols + 2):
        cx = -1.0 + c * col_w
        for r in range(-1, rows + 1):
            cy = -1.0 + (r + 0.5) * row_h
            wobble = (hash2(c * 3, r * 7) - 0.5) * 0.010
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=14, radius=col_w * 0.24, depth=row_h * 1.08,
                location=(cx + wobble, cy, 0.022), rotation=(pi / 2.0 + 0.11, 0.0, 0.0)
            )
            cyl = bpy.context.object
            for p in cyl.data.polygons:
                p.use_smooth = True
            cyl["wear"] = 0.55 + 0.32 * hash2(c + 23, r + 17)
            parts.append(cyl)

    buf = raycast_bake_relief(parts, res=res, samples=16, ao_dist=0.28)
    save_webp("roof-tile", res, buf, alpha=True, non_color=True, quality=86)


def bake_stone_masonry(res=256):
    """Blender 3D sculpted staggered ashlar stone courses for village house foundation, courtyard & damp steps."""
    parts = []
    # Recessed dark mortar bed
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.06))
    bed = bpy.context.object
    bed.dimensions = (2.4, 2.4, 0.08)
    bpy.ops.object.transform_apply(scale=True)
    bed["wear"] = 0.15
    parts.append(bed)

    rows = 6
    cols = 4
    row_h = 2.0 / rows
    col_w = 2.0 / cols
    for r in range(-1, rows + 1):
        cy = -1.0 + (r + 0.5) * row_h
        stagger = (r & 1) * (col_w * 0.5)
        for c in range(-1, cols + 2):
            cx = -1.0 + (c + 0.5) * col_w + stagger - (2.0 if (c + 0.5) * col_w + stagger > 2.2 else 0.0)
            h_var = (hash2(c + 5, r + 13) - 0.5) * 0.018
            tilt_x = (hash2(c + 31, r + 7) - 0.5) * 0.04
            tilt_y = (hash2(c + 17, r + 29) - 0.5) * 0.04
            bpy.ops.mesh.primitive_cube_add(
                size=1.0, location=(cx, cy, 0.006 + h_var), rotation=(tilt_x, tilt_y, 0.0)
            )
            stone = bpy.context.object
            stone.dimensions = (col_w * 0.94, row_h * 0.91, 0.052)
            bpy.ops.object.transform_apply(scale=True)
            mod = stone.modifiers.new("Bevel", 'BEVEL')
            mod.width = 0.018
            mod.segments = 3
            stone["wear"] = 0.35 + 0.45 * hash2(c * 5 + 3, r * 11 + 1)
            parts.append(stone)

    buf = raycast_bake_relief(parts, res=res, samples=16, ao_dist=0.26)
    save_webp("stone-masonry", res, buf, alpha=True, non_color=True, quality=86)


def bake_wood_bamboo(res=256):
    """Seamless weathered timber grain (R), woven bamboo canopy (G), joint/weave AO (B), wear patina (A)."""
    buf = array("f", [0.0]) * (res * res * 4)
    planks = 6.0
    strips_u = 16.0
    strips_v = 8.0
    for y in range(res):
        v = (y + 0.5) / res
        for x in range(res):
            u = (x + 0.5) / res
            # 1) Weathered vertical wood grain + plank seams (R)
            plank_id = floor(u * planks)
            plank_f = (u * planks) - plank_id
            seam = smoothstep(0.0, 0.045, plank_f) * smoothstep(0.0, 0.045, 1.0 - plank_f)
            ring_warp = torus_noise(u, v, 3.0, 1.7 + plank_id * 0.1) * 0.14
            fiber = 0.5 + 0.5 * sin((u * 34.0 + ring_warp * 12.0 + hash2(plank_id, 3.0) * 6.0) * tau)
            fine_grain = torus_noise(u, v, 24.0, 6.2) * 0.5 + 0.5
            wood = clamp01((0.35 + 0.42 * fiber + 0.23 * fine_grain) * (0.28 + 0.72 * seam))

            # 2) Woven bamboo canopy strips (竹篷编织) (G)
            bu = u * strips_u
            bv = v * strips_v
            iu, iv = floor(bu), floor(bv)
            fu, fv = bu - iu, bv - iv
            # Twill 2-over-2 bamboo weave pattern
            over_h = ((int(iu) + int(iv)) % 2) == 0
            arch_u = sin(clamp01(fu) * pi)
            arch_v = sin(clamp01(fv) * pi)
            edge_u = smoothstep(0.0, 0.09, fu) * smoothstep(0.0, 0.09, 1.0 - fu)
            edge_v = smoothstep(0.0, 0.09, fv) * smoothstep(0.0, 0.09, 1.0 - fv)
            if over_h:
                bamboo_h = (0.48 + 0.44 * arch_u) * edge_u
                bamboo_ao = 0.62 + 0.38 * edge_u * (0.55 + 0.45 * arch_u)
            else:
                bamboo_h = (0.34 + 0.40 * arch_v) * edge_v
                bamboo_ao = 0.46 + 0.42 * edge_v * (0.55 + 0.45 * arch_v)
            # Subtle bamboo rib node
            node = smoothstep(0.06, 0.0, abs(fv - 0.5)) * 0.18
            bamboo = clamp01(bamboo_h + node + (fine_grain - 0.5) * 0.12)

            # 3) Joint/weave AO (B) & aged wear patina (A)
            ao = clamp01(min(0.45 + 0.55 * seam, bamboo_ao))
            wear = clamp01(0.55 * (torus_noise(u, v, 5.0, 12.4) * 0.5 + 0.5) + 0.45 * fine_grain)

            k = (y * res + x) * 4
            buf[k] = wood
            buf[k + 1] = bamboo
            buf[k + 2] = ao
            buf[k + 3] = wear

    save_webp("wood-bamboo", res, buf, alpha=True, non_color=True, quality=86)


bake_limestone_and_cliff()
bake_silk_mineral(res=512)
bake_roof_tiles(res=256)
bake_stone_masonry(res=256)
bake_wood_bamboo(res=256)
print("Blender landscape bake complete:", bpy.app.version_string)
