"""Blender 4.2 headless modeling & PBR/AO/Normal/Plasma bake for Tower & Gold-Cyan Portal Rings.

Run from project root:
  ~/workspace/tools/blender-4.2.9-linux-x64/blender -b -t 2 --factory-startup -P tools/blender/tower-portal.py

Outputs in src/assets/tower/:
  - portal-ring.glb         : Sculpted beveled portal conduit & vane assembly (glTF binary)
  - portal-ring-normal.webp : Baked tangent-space normal map for portal rings & metallic trim
  - portal-ring-orm.webp    : Baked cosine-weighted AO (R), roughness (G), metallic (B)
  - portal-plasma.webp      : Seamless braided plasma/mist/spark energy atlas (RGBA)
  - tower-trim-normal.webp  : Baked beveled aerospace titanium panel normal map for tower deck/ribs
  - tower-trim-orm.webp     : Baked AO/Roughness/Metallic map for tower steel & helipad
"""
from math import cos, sin, sqrt, tau, pi, exp
from pathlib import Path

import bpy
from mathutils import Vector, noise
from mathutils.bvhtree import BVHTree

OUT = Path(__file__).resolve().parents[2] / "src/assets/tower"
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def save_webp(name, res, buf, alpha=False, non_color=True, quality=90):
    img = bpy.data.images.new(name, res, res, alpha=alpha)
    img.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
    img.pixels.foreach_set(buf)
    scene = bpy.context.scene
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.quality = quality
    scene.render.image_settings.color_mode = 'RGBA' if alpha else 'RGB'
    out_path = OUT / f"{name}.webp"
    img.save_render(filepath=str(out_path), scene=scene) if False else None
    img.file_format = 'WEBP'
    img.filepath_raw = str(out_path)
    img.save()
    bpy.data.images.remove(img)
    print(f"wrote {out_path} ({out_path.stat().st_size} bytes)")


def add_part(name, center, size, bevel, roughness, metallic, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center, rotation=rot)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = obj.modifiers.new("Bevel", 'BEVEL')
    mod.width = bevel
    mod.segments = 4
    mat = bpy.data.materials.new(name)
    mat.roughness = roughness
    mat.metallic = metallic
    obj.data.materials.append(mat)
    return obj


def raycast_bake_tile(parts, res=256, samples=20, ao_dist=0.38):
    deps = bpy.context.evaluated_depsgraph_get()
    verts, faces, orm = [], [], []
    for obj in parts:
        mesh = obj.evaluated_get(deps).data
        start = len(verts)
        verts.extend(obj.matrix_world @ v.co for v in mesh.vertices)
        faces.extend(tuple(start + i for i in poly.vertices) for poly in mesh.polygons)
        mat = obj.active_material
        orm.extend([(mat.roughness, mat.metallic)] * len(mesh.polygons))
    tree = BVHTree.FromPolygons(verts, faces)

    dirs = []
    for i in range(samples):
        r = sqrt((i + 0.5) / samples)
        phi = i * 2.39996323
        dirs.append((r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - r * r))))

    nbuf, pbuf = [], []
    for y in range(res):
        vy = (y + 0.5) * 2.0 / res - 1.0
        for x in range(res):
            vx = (x + 0.5) * 2.0 / res - 1.0
            hit, n, idx, _ = tree.ray_cast(Vector((vx, vy, 1.0)), Vector((0.0, 0.0, -1.0)))
            if hit is None:
                nbuf.extend((0.5, 0.5, 1.0, 1.0))
                pbuf.extend((1.0, 0.35, 0.75, 1.0))
                continue
            nbuf.extend((n.x * 0.5 + 0.5, n.y * 0.5 + 0.5, n.z * 0.5 + 0.5, 1.0))
            u = n.orthogonal().normalized()
            v = n.cross(u)
            orig = hit + n * 0.0002
            cover = 0.0
            for a, b, c in dirs:
                d = tree.ray_cast(orig, u * a + v * b + n * c, ao_dist)[3]
                if d is not None:
                    cover += 1.0 - d / ao_dist
            ao = max(0.08, 1.0 - cover / samples)
            rgh, met = orm[idx]
            pbuf.extend((ao, rgh, met, 1.0))

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    return nbuf, pbuf


def bake_tower_trim(res=256):
    """Aerospace brushed titanium deck & structural rib armor tile."""
    parts = [
        add_part("BasePlate", (0, 0, -0.06), (2.06, 2.06, 0.12), 0.008, 0.34, 0.86),
        add_part("PanelUL", (-0.50, 0.50, 0.012), (0.94, 0.94, 0.045), 0.018, 0.28, 0.92),
        add_part("PanelUR", (0.50, 0.50, 0.012), (0.94, 0.94, 0.045), 0.018, 0.31, 0.90),
        add_part("PanelLL", (-0.50, -0.50, 0.012), (0.94, 0.94, 0.045), 0.018, 0.30, 0.91),
        add_part("PanelLR", (0.50, -0.50, 0.012), (0.94, 0.94, 0.045), 0.018, 0.27, 0.93),
        add_part("SpineH", (0, 0, 0.024), (2.04, 0.058, 0.050), 0.012, 0.22, 0.96),
        add_part("SpineV", (0, 0, 0.022), (0.052, 2.04, 0.046), 0.011, 0.24, 0.95),
    ]
    # Anti-slip micro ribs & recessed fastener lugs
    for k in range(-3, 4):
        parts.append(add_part(f"Rib_{k}", (k * 0.26, 0.84, 0.036), (0.045, 0.18, 0.026), 0.006, 0.40, 0.82))
        parts.append(add_part(f"RibB_{k}", (k * 0.26, -0.84, 0.036), (0.045, 0.18, 0.026), 0.006, 0.40, 0.82))
    for sx in (-0.84, -0.14, 0.14, 0.84):
        for sy in (-0.84, -0.14, 0.14, 0.84):
            parts.append(add_part(f"Bolt_{sx}_{sy}", (sx, sy, 0.038), (0.055, 0.055, 0.022), 0.012, 0.20, 0.98))

    nbuf, pbuf = raycast_bake_tile(parts, res=res, samples=18)
    save_webp("tower-trim-normal", res, nbuf, alpha=False, non_color=True, quality=92)
    save_webp("tower-trim-orm", res, pbuf, alpha=False, non_color=True, quality=92)


def bake_portal_ring_surface(res=256):
    """Segmented conduit collar + helical plasma rib relief for portal ring shaders."""
    parts = [
        add_part("CoreChannel", (0, 0, -0.05), (2.06, 2.06, 0.10), 0.01, 0.22, 0.90),
        add_part("OuterLipTop", (0, 0.82, 0.035), (2.06, 0.28, 0.095), 0.024, 0.18, 0.96),
        add_part("OuterLipBot", (0, -0.82, 0.035), (2.06, 0.28, 0.095), 0.024, 0.18, 0.96),
        add_part("CenterConduit", (0, 0, 0.022), (2.06, 0.22, 0.068), 0.020, 0.14, 0.98),
    ]
    # Diagonal energy-guide vanes along circumference
    for i in range(-4, 5):
        parts.append(add_part(
            f"Vane_{i}", (i * 0.24, 0.0, 0.044), (0.068, 1.38, 0.048),
            0.012, 0.25, 0.94, rot=(0, 0, 0.34)
        ))
    nbuf, pbuf = raycast_bake_tile(parts, res=res, samples=18)
    save_webp("portal-ring-normal", res, nbuf, alpha=False, non_color=True, quality=92)
    save_webp("portal-ring-orm", res, pbuf, alpha=False, non_color=True, quality=92)


def bake_portal_plasma(res=512):
    """Seamless 4D-torus-mapped plasma/mist/spark energy atlas baked via Blender mathutils.noise.
    U = angle around portal ring (tileable), V = cross-section radial ribbon (0..1).
      R: braided luminous plasma filaments
      G: billowing turbulent energy mist/smoke
      B: fine crackling spark streaks
      A: smooth radial envelope
    """
    buf = [0.0] * (res * res * 4)
    for y in range(res):
        v = (y + 0.5) / res
        # Radial band centered at v = 0.5
        dv = (v - 0.5) * 2.0  # [-1..+1]
        env_core = exp(-(dv * dv) * 6.5)
        env_mist = exp(-(dv * dv) * 2.2) * (1.0 - min(1.0, abs(dv)) ** 4)

        for x in range(res):
            u = (x + 0.5) / res
            ang = u * tau
            # Periodic 3D coordinates around torus so U wraps with ZERO seam
            cx, cy = cos(ang), sin(ang)

            # Domain-warped braided filaments (3 intertwined strands like glowing magic/sci-fi ring)
            w1 = noise.noise(Vector((cx * 1.9, cy * 1.9, v * 3.2 + 0.7)))
            w2 = noise.noise(Vector((cx * 4.2 + w1 * 0.6, cy * 4.2 - w1 * 0.6, v * 6.0 + 2.1)))
            strand_a = exp(-(((dv + 0.22 * sin(ang * 3.0 + w1 * 2.2)) / 0.19) ** 2))
            strand_b = exp(-(((dv - 0.24 * cos(ang * 5.0 - w1 * 1.8)) / 0.23) ** 2))
            strand_c = exp(-(((dv + 0.14 * sin(ang * 7.0 + w2 * 2.6)) / 0.13) ** 2))
            filament = min(1.0, max(0.0, (0.62 * strand_a + 0.52 * strand_b + 0.45 * strand_c) * (0.72 + 0.42 * (w2 * 0.5 + 0.5))))

            # Billowing volumetric mist/cloud wisps peeling off the ring rim
            m1 = noise.noise(Vector((cx * 2.6 + 5.1, cy * 2.6 + 1.3, v * 4.0))) * 0.5 + 0.5
            m2 = noise.noise(Vector((cx * 5.8 - 2.3, cy * 5.8 + 4.7, v * 8.5 + w1))) * 0.5 + 0.5
            m3 = noise.noise(Vector((cx * 11.5, cy * 11.5, v * 15.0))) * 0.5 + 0.5
            fbm = m1 * 0.54 + m2 * 0.30 + m3 * 0.16
            mist = min(1.0, max(0.0, (fbm ** 1.35) * 1.42 * env_mist))

            # High-frequency tangential spark/ember streaks
            s1 = noise.noise(Vector((cx * 9.0 + w2 * 1.4, cy * 9.0 - w2 * 1.4, v * 26.0 + 9.2))) * 0.5 + 0.5
            s2 = noise.noise(Vector((cx * 18.0, cy * 18.0, v * 42.0))) * 0.5 + 0.5
            spark_raw = max(0.0, (s1 * 0.65 + s2 * 0.35) - 0.56) * 2.8
            sparks = min(1.0, (spark_raw ** 1.8) * (0.35 + 0.65 * env_mist))

            alpha = min(1.0, max(0.0, max(filament * 0.92, mist * 0.85, sparks * 0.7) * (0.25 + 0.75 * env_core + 0.45 * env_mist)))

            idx = (y * res + x) * 4
            buf[idx] = filament
            buf[idx + 1] = mist
            buf[idx + 2] = sparks
            buf[idx + 3] = alpha

    save_webp("portal-plasma", res, buf, alpha=True, non_color=True, quality=92)


def export_portal_ring_glb():
    """Author a sleek beveled 3D portal conduit ring mesh in Blender and export GLB."""
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()

    # Main conduit torus
    bpy.ops.mesh.primitive_torus_add(
        major_radius=1.0, minor_radius=0.042,
        major_segments=64, minor_segments=12,
        location=(0, 0, 0)
    )
    ring = bpy.context.object
    ring.name = "PortalConduitCore"
    for p in ring.data.polygons:
        p.use_smooth = True

    # 12 radial emitter stabilizers around the ring
    for i in range(12):
        ang = tau * i / 12.0
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            location=(cos(ang) * 1.02, sin(ang) * 1.02, 0.0),
            rotation=(0.0, 0.0, ang)
        )
        vane = bpy.context.object
        vane.name = f"EmitterVane_{i:02d}"
        vane.dimensions = (0.09, 0.028, 0.068)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        mod = vane.modifiers.new("Bevel", 'BEVEL')
        mod.width = 0.008
        mod.segments = 2

    glb_path = OUT / "portal-ring.glb"
    bpy.ops.export_scene.gltf(filepath=str(glb_path), export_format='GLB', export_apply=True)
    print(f"wrote {glb_path} ({glb_path.stat().st_size} bytes)")


bake_tower_trim(res=256)
bake_portal_ring_surface(res=256)
bake_portal_plasma(res=512)
export_portal_ring_glb()
print("Blender tower & portal ring bake complete:", bpy.app.version_string)
