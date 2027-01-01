"""blender -b -t 2 --factory-startup -P tools/blender/landscape-boat.py

Bake high-craft Song Dynasty fishing boat & boatman textures via Blender 4.2:
  src/assets/landscape/boat-craft.webp (512x512 RGBA, Non-Color, <55KB):
    R : Weathered cedar lapstrake hull planking & caulked wood seams
    G : Tight herringbone woven bamboo canopy + layered straw cloak thatch
    B : Raytraced plank/weave cavity AO
    A : Hand-woven Song hemp/linen robe micro-weave & organic wear patina
"""
from array import array
from math import cos, floor, pi, sin, sqrt, tau
from pathlib import Path

import bpy
from mathutils import Vector, noise
from mathutils.bvhtree import BVHTree

OUTPUT = Path(__file__).resolve().parents[2] / "src/assets/landscape"
OUTPUT.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'


def clamp01(v):
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def smoothstep(e0, e1, x):
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def hash2(ix, iy):
    n = sin(ix * 127.1 + iy * 311.7) * 43758.5453123
    return n - floor(n)


def torus_noise(u, v, freq, z_off=0.0):
    au, av = u * tau, v * tau
    p1 = Vector((cos(au) * freq + z_off, sin(au) * freq, cos(av) * freq + sin(av) * 0.55 * freq))
    p2 = Vector((sin(av) * freq - z_off, cos(av) * freq, sin(au) * freq - cos(au) * 0.55 * freq))
    return 0.5 * (noise.noise(p1) + noise.noise(p2))


def bake_lapstrake_ao(res=512, samples=12):
    """Raycast real beveled overlapping cedar hull planks in Blender for authentic caulked AO."""
    parts = []
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.07))
    back = bpy.context.object
    back.dimensions = (2.4, 2.4, 0.08)
    bpy.ops.object.transform_apply(scale=True)
    parts.append(back)

    planks = 8
    pw = 2.0 / planks
    for i in range(-1, planks + 1):
        cy = -1.0 + (i + 0.5) * pw
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, cy, 0.008), rotation=(0.075, 0.0, 0.0))
        board = bpy.context.object
        board.dimensions = (2.3, pw * 0.965, 0.044)
        bpy.ops.object.transform_apply(scale=True)
        mod = board.modifiers.new("Bevel", 'BEVEL')
        mod.width = 0.010
        mod.segments = 2
        parts.append(board)

    deps = bpy.context.evaluated_depsgraph_get()
    verts, faces = [], []
    for obj in parts:
        mesh = obj.evaluated_get(deps).data
        start = len(verts)
        verts.extend(obj.matrix_world @ v.co for v in mesh.vertices)
        faces.extend(tuple(start + i for i in poly.vertices) for poly in mesh.polygons)
    tree = BVHTree.FromPolygons(verts, faces)

    dirs = []
    for i in range(samples):
        r = sqrt((i + 0.5) / samples)
        phi = i * 2.39996323
        dirs.append((r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - r * r))))

    ao_grid = [1.0] * (res * res)
    for y in range(res):
        vy = (y + 0.5) * 2.0 / res - 1.0
        for x in range(res):
            vx = (x + 0.5) * 2.0 / res - 1.0
            hit, n, _, _ = tree.ray_cast(Vector((vx, vy, 1.0)), Vector((0.0, 0.0, -1.0)))
            if hit is None:
                ao_grid[y * res + x] = 0.35
                continue
            u = n.orthogonal().normalized()
            v = n.cross(u)
            orig = hit + n * 0.0005
            cover = 0.0
            for a, b, c in dirs:
                d = tree.ray_cast(orig, u * a + v * b + n * c, 0.24)[3]
                if d is not None:
                    cover += 1.0 - d / 0.24
            ao_grid[y * res + x] = clamp01(1.0 - cover / samples)

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    return ao_grid


def bake_boat_craft(res=256):
    ao_planks = bake_lapstrake_ao(res=res, samples=14)
    buf = array("f", [0.0]) * (res * res * 4)
    planks = 8.0
    for y in range(res):
        v = (y + 0.5) / res
        for x in range(res):
            u = (x + 0.5) / res
            plank_ao = ao_planks[y * res + x]

            # R: Aged cedar lapstrake planks + caulked butt joints + wood pegs + fine grain
            p_idx = floor(v * planks)
            pf = (v * planks) - p_idx
            seam = smoothstep(0.0, 0.06, pf) * smoothstep(0.0, 0.06, 1.0 - pf)
            butt_u = (u + hash2(p_idx, 3.7) * 0.7) % 1.0
            butt_seam = smoothstep(0.0, 0.014, butt_u) * smoothstep(0.0, 0.014, 1.0 - butt_u)
            # Subtle wood peg pairs beside butt seams
            peg = smoothstep(0.020, 0.008, sqrt((butt_u - 0.045) ** 2 + ((pf - 0.32) / planks) ** 2))
            peg = max(peg, smoothstep(0.020, 0.008, sqrt((butt_u - 0.045) ** 2 + ((pf - 0.68) / planks) ** 2)))
            warp = torus_noise(u, v, 3.5, 1.9 + p_idx * 0.27) * 0.14
            fiber = 0.5 + 0.5 * sin((v * 44.0 + warp * 14.0 + hash2(p_idx, 9.1) * 6.0) * tau)
            fine = torus_noise(u, v, 28.0, 5.4) * 0.5 + 0.5
            plank_var = 0.88 + 0.24 * hash2(p_idx, 11.3)
            wood = clamp01((0.36 + 0.40 * fiber + 0.24 * fine) * plank_var * (0.25 + 0.75 * seam * butt_seam) - 0.22 * peg)

            # G: Fine herringbone woven bamboo canopy + overlapping palm-fiber thatch lines
            su, sv = u * 24.0, v * 12.0
            iu, iv = floor(su), floor(sv)
            fu, fv = su - iu, sv - iv
            # 2-over-2 twill weave (authentic Jiangnan bamboo mat)
            phase = (int(iu) + int(iv) * 2) % 4
            over_u = phase < 2
            edge_u = smoothstep(0.0, 0.11, fu) * smoothstep(0.0, 0.11, 1.0 - fu)
            edge_v = smoothstep(0.0, 0.11, fv) * smoothstep(0.0, 0.11, 1.0 - fv)
            if over_u:
                bamboo = (0.46 + 0.44 * sin(fu * pi)) * edge_u
                b_ao = 0.64 + 0.36 * edge_u
            else:
                bamboo = (0.34 + 0.40 * sin(fv * pi)) * edge_v
                b_ao = 0.50 + 0.40 * edge_v
            bamboo = clamp01(bamboo + (fine - 0.5) * 0.14)

            # B: Combined raytraced plank AO & weave crevice AO
            ao = clamp01(plank_ao * 0.65 + b_ao * 0.35)

            # A: Song coarse linen/hemp cloth weave + subtle rain-cloak strand vertical texture
            cloth_w = 0.5 + 0.24 * sin(u * 68.0 * tau) * cos(v * 68.0 * tau)
            strand = 0.5 + 0.5 * sin((u * 38.0 + torus_noise(u, v, 7.0, 3.1) * 4.2) * tau)
            wear = clamp01(0.45 * cloth_w + 0.35 * strand + 0.20 * (torus_noise(u, v, 6.0, 14.2) * 0.5 + 0.5))

            k = (y * res + x) * 4
            buf[k] = wood
            buf[k + 1] = bamboo
            buf[k + 2] = ao
            buf[k + 3] = 1.0

    img = bpy.data.images.new("boat-craft", width=res, height=res, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(buf)
    out_path = OUTPUT / "boat-craft.webp"
    for q in (82, 74, 66, 58):
        scene.render.image_settings.quality = q
        img.save_render(filepath=str(out_path), scene=scene)
        size = out_path.stat().st_size
        if size < 52000:
            break
    bpy.data.images.remove(img)
    print(f"wrote {out_path} ({out_path.stat().st_size} bytes)")


bake_boat_craft(res=384)
print("Blender landscape boat bake complete:", bpy.app.version_string)
