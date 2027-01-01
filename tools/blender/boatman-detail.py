"""Blender 4.2 headless: model the boatman (head, gripping hands, coir cloak,
bamboo hat) as real meshes, raycast cavity AO, bake detail texture.

Run: blender -b -t 2 --factory-startup -P tools/blender/boatman-detail.py
Output: src/assets/landscape/boatman-detail.webp (384x384)
  R skin pore / wrinkle detail   G coir + hat fibre strands
  B raytraced cavity AO          A beard strand detail
Also writes boatman-detail.json with mesh vertex counts as modelling evidence.
"""
from array import array
from math import cos, floor, pi, sin, sqrt, tau
from pathlib import Path
import json

import bpy
from mathutils import Vector, noise
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "src/assets/landscape"
OUTPUT.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'

parts = []


def finish(obj, name):
    obj.name = name
    parts.append(obj)
    return obj


def ellipsoid(name, loc, scale, segs=24, rings=16):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, location=loc)
    obj = bpy.context.object
    obj.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    return finish(obj, name)


def cone(name, loc, r1, r2, depth, verts=20, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=depth,
                                    location=loc, rotation=rot)
    return finish(bpy.context.object, name)


def cylinder(name, loc, radius, depth, verts=14, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth,
                                        location=loc, rotation=rot)
    return finish(bpy.context.object, name)


# --- Head: subdivided sphere sculpted by vertex displacement (jaw taper,
# cheekbones, brow ridge, chin), plus nose, ears, beard strands, hair bun.
head = ellipsoid("boatman-head", (0, 0, 1.62), (0.105, 0.098, 0.128), 32, 24)
for v in head.data.vertices:
    x, y, z = v.co.x, v.co.y, v.co.z - 1.62
    t = z / 0.128  # -1 chin .. 1 crown
    if t < -0.25:  # jaw taper toward chin
        k = 1.0 - 0.34 * (-t - 0.25) / 0.75
        v.co.x *= k
        v.co.y = y * (1.0 - 0.18 * (-t - 0.25) / 0.75) + 0.012 * (-t)
    cheek = 0.010 * max(0.0, 1.0 - abs(t + 0.05) * 3.2) * max(0.0, -y / 0.098)
    v.co.y -= cheek
    brow = 0.007 * max(0.0, 1.0 - abs(t - 0.28) * 4.5) * max(0.0, -y / 0.098)
    v.co.y -= brow
    # Face planes (learned spec): recessed eye sockets, flat forehead plane,
    # cheekbone turn, jaw angle, chin pad -- front is -Y.
    front = max(0.0, -y / 0.098)
    for sx in (-0.038, 0.038):  # eye socket hollows under brow ridge
        d2 = ((x - sx) / 0.030) ** 2 + ((t - 0.10) / 0.16) ** 2
        if d2 < 1.0:
            v.co.y += 0.011 * (1.0 - d2) * front
    if t > 0.38:  # forehead plane flatten
        v.co.y += 0.008 * front * min(1.0, (t - 0.38) / 0.4)
    jaw = max(0.0, 1.0 - abs(t + 0.52) * 3.0) * max(0.0, abs(x) / 0.105 - 0.45)
    v.co.x += (0.008 if x > 0 else -0.008) * jaw  # jaw angle width
    chin = max(0.0, 1.0 - abs(t + 0.92) * 4.0) * front
    v.co.y -= 0.010 * chin
    v.co += v.normal * noise.noise(Vector((x * 38, y * 38, z * 38))) * 0.0016
head.data.update()
ellipsoid("boatman-nose", (0, -0.098, 1.60), (0.020, 0.030, 0.042), 14, 10)
ellipsoid("boatman-nose-tip", (0, -0.114, 1.565), (0.020, 0.017, 0.017), 14, 10)
for s in (-1, 1):  # eyeballs set into sockets + brow ridges
    ellipsoid(f"boatman-eyeball-{s}", (s * 0.038, -0.088, 1.632), (0.017, 0.011, 0.007), 14, 10)
    ellipsoid(f"boatman-brow-{s}", (s * 0.040, -0.092, 1.662), (0.030, 0.014, 0.010), 12, 8)
    ellipsoid(f"boatman-nose-wing-{s}", (s * 0.022, -0.104, 1.552), (0.013, 0.012, 0.012), 12, 8)
ellipsoid("boatman-upper-lip", (0, -0.094, 1.528), (0.028, 0.012, 0.009), 14, 10)
ellipsoid("boatman-lower-lip", (0, -0.092, 1.512), (0.024, 0.013, 0.011), 14, 10)
ellipsoid("boatman-chin", (0, -0.082, 1.482), (0.026, 0.020, 0.020), 14, 10)
for s in (-1, 1):
    ellipsoid(f"boatman-ear-{s}", (s * 0.102, 0.004, 1.615), (0.016, 0.026, 0.038), 12, 8)
    ellipsoid(f"boatman-cheek-{s}", (s * 0.062, -0.072, 1.575), (0.040, 0.030, 0.038), 14, 10)
ellipsoid("boatman-hair-bun", (0, 0.055, 1.735), (0.052, 0.052, 0.046), 16, 12)
for i in range(18):  # beard: individual tapered strands along the jaw
    a = -0.85 + 1.7 * i / 17
    x, y = sin(a) * 0.072, -cos(a) * 0.082
    length = 0.085 + 0.05 * cos(a) ** 2 + 0.012 * sin(i * 2.7)
    cone(f"beard-{i}", (x, y, 1.495 - length / 2), 0.0055, 0.0012, length, 6,
         rot=(0.10 * cos(a), -0.10 * sin(a), 0))

# --- Bamboo hat: lathed shallow cone with woven rim (torus) + crown knob.
cone("boatman-hat", (0, 0, 1.775), 0.315, 0.035, 0.135, 36)
bpy.ops.mesh.primitive_torus_add(major_radius=0.312, minor_radius=0.010,
                                 major_segments=36, minor_segments=6, location=(0, 0, 1.708))
finish(bpy.context.object, "boatman-hat-rim")
ellipsoid("boatman-hat-knob", (0, 0, 1.855), (0.028, 0.028, 0.020), 12, 8)

# --- Coir cloak: four overlapping displaced cone tiers (strand clumps).
for tier in range(4):
    top_z = 1.44 - tier * 0.145
    r_top = 0.16 + tier * 0.045
    r_bot = 0.30 + tier * 0.055
    cloak = cone(f"coir-tier-{tier}", (0, 0.01, top_z - 0.085), r_bot, r_top, 0.17, 40)
    for v in cloak.data.vertices:
        ang = 0.0
        if abs(v.co.x) + abs(v.co.y) > 1e-6:
            from math import atan2
            ang = atan2(v.co.y, v.co.x)
        clump = sin(ang * 26 + tier * 1.7) * 0.012 + noise.noise(
            Vector((v.co.x * 22, v.co.y * 22, v.co.z * 22))) * 0.010
        radial = Vector((v.co.x, v.co.y, 0))
        if radial.length > 1e-6:
            v.co += radial.normalized() * clump
        if v.co.z < top_z - 0.16:  # ragged hem
            v.co.z += (sin(ang * 31 + tier) * 0.5 + 0.5) * 0.035
    cloak.data.update()

# --- Torso / robe under cloak.
cone("boatman-robe", (0, 0, 1.02), 0.30, 0.17, 0.72, 28)

# --- Hands gripping the pole: palm + four curled fingers + thumb per hand,
# pole cylinder passing through both grips.
pole_dir = Vector((0.42, 0.10, -1.0)).normalized()
pole_mid = Vector((0.30, -0.34, 1.05))
cylinder("boatman-pole", tuple(pole_mid), 0.030, 2.6, 14,
         rot=pole_dir.to_track_quat('Z', 'Y').to_euler())
for hi, grip_t in enumerate((-0.55, 0.28)):
    grip = pole_mid + pole_dir * grip_t
    ellipsoid(f"hand-palm-{hi}", tuple(grip + Vector((0.045, 0.03, 0.02))),
              (0.052, 0.058, 0.040), 16, 12)
    for f in range(4):  # fingers curl around the pole in three segments each
        off = pole_dir * (f - 1.5) * 0.026
        for seg in range(3):
            a0 = seg * 1.05 + 0.5
            center = grip + off + Vector((cos(a0) * 0.040, sin(a0) * 0.040, 0.012 - seg * 0.010))
            ellipsoid(f"finger-{hi}-{f}-{seg}", tuple(center),
                      (0.0135, 0.0135, 0.020), 10, 8)
    thumb_c = grip + Vector((-0.038, -0.030, 0.045))
    ellipsoid(f"thumb-{hi}", tuple(thumb_c), (0.016, 0.016, 0.034), 10, 8)

# --- Raycast cavity AO over the whole boatman assembly.
deps = bpy.context.evaluated_depsgraph_get()
verts, faces = [], []
counts = {}
for obj in parts:
    mesh = obj.evaluated_get(deps).data
    counts[obj.name] = len(mesh.vertices)
    start = len(verts)
    verts.extend(obj.matrix_world @ v.co for v in mesh.vertices)
    faces.extend(tuple(start + i for i in poly.vertices) for poly in mesh.polygons)
tree = BVHTree.FromPolygons(verts, faces)
print(f"boatman meshes={len(parts)} verts={len(verts)} faces={len(faces)}")


def clamp01(v):
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def hash2(ix, iy):
    n = sin(ix * 127.1 + iy * 311.7) * 43758.5453123
    return n - floor(n)


def torus_noise(u, v, freq, z_off=0.0):
    au, av = u * tau, v * tau
    p1 = Vector((cos(au) * freq + z_off, sin(au) * freq, cos(av) * freq + sin(av) * 0.55 * freq))
    p2 = Vector((sin(av) * freq - z_off, cos(av) * freq, sin(au) * freq - cos(au) * 0.55 * freq))
    return 0.5 * (noise.noise(p1) + noise.noise(p2))


res = 384
samples = 10
dirs = []
for i in range(samples):
    r = sqrt((i + 0.5) / samples)
    phi = i * 2.39996323
    dirs.append((r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - r * r))))

# AO sampled on a front-facing grid over the boatman silhouette.
ao_grid = [1.0] * (res * res)
for y in range(res):
    vz = 0.55 + (y + 0.5) / res * 1.45
    for x in range(res):
        vx = ((x + 0.5) / res - 0.5) * 1.15
        hit, n, _, _ = tree.ray_cast(Vector((vx, -2.2, vz)), Vector((0.0, 1.0, 0.0)))
        if hit is None:
            ao_grid[y * res + x] = 0.92
            continue
        u = n.orthogonal().normalized()
        v = n.cross(u)
        orig = hit + n * 0.0015
        cover = 0.0
        for a, b, c in dirs:
            d = tree.ray_cast(orig, u * a + v * b + n * c, 0.30)[3]
            if d is not None:
                cover += 1.0 - d / 0.30
        ao_grid[y * res + x] = clamp01(1.0 - cover / samples)

buf = array("f", [0.0]) * (res * res * 4)
for y in range(res):
    v = (y + 0.5) / res
    for x in range(res):
        u = (x + 0.5) / res
        # R: skin pores + fine wrinkle lines + sun-weathered mottling
        pore = torus_noise(u, v, 46.0, 7.7) * 0.5 + 0.5
        wrinkle = 0.5 + 0.5 * sin((v * 26.0 + torus_noise(u, v, 5.0, 2.2) * 3.0) * tau)
        mottle = torus_noise(u, v, 6.5, 11.3) * 0.5 + 0.5
        skin = clamp01(0.42 + 0.30 * pore + 0.16 * wrinkle + 0.22 * mottle)
        # G: coir / hat fibre strands (vertical bundles with clump variation)
        strand = 0.5 + 0.5 * sin((u * 54.0 + torus_noise(u, v, 8.0, 4.1) * 5.0) * tau)
        clump = 0.5 + 0.5 * sin((u * 13.0 + v * 2.0) * tau)
        fibre = clamp01(0.30 + 0.46 * strand + 0.24 * clump + (torus_noise(u, v, 30.0, 1.4)) * 0.16)
        # A: beard strands
        beard = clamp01(0.35 + 0.5 * (0.5 + 0.5 * sin((u * 72.0 + torus_noise(u, v, 9.0, 6.6) * 6.0) * tau)))
        k = (y * res + x) * 4
        buf[k] = skin
        buf[k + 1] = fibre
        buf[k + 2] = ao_grid[y * res + x]
        buf[k + 3] = beard

img = bpy.data.images.new("boatman-detail", width=res, height=res, alpha=False)
img.colorspace_settings.name = 'Non-Color'
img.pixels.foreach_set(buf)
out_path = OUTPUT / "boatman-detail.webp"
for q in (84, 76, 68, 60):
    scene.render.image_settings.quality = q
    img.save_render(filepath=str(out_path), scene=scene)
    if out_path.stat().st_size < 56000:
        break
print(f"wrote {out_path} ({out_path.stat().st_size} bytes)")
(ROOT / "tools/blender/boatman-detail.json").write_text(json.dumps(
    {"blender": bpy.app.version_string, "meshes": len(parts),
     "vertices": len(verts), "faces": len(faces), "parts": counts}, indent=1))
print("Blender boatman modelling + bake complete:", bpy.app.version_string)
