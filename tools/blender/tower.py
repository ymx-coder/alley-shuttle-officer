"""blender -b -t 2 -P tools/blender/tower.py

The crown and tapered envelope share a repeated glazed curtain-wall module.
Project its bevels onto a square atlas and trace cosine-weighted occlusion
against the evaluated meshes. Both outputs use linear, non-colour channels.
"""
from math import cos, sin, sqrt, tau
from pathlib import Path
import json

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


OUT = Path(__file__).resolve().parents[2] / "src/assets/tower"
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def wall_part(name, center, size, bevel, roughness, metallic):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    part = bpy.context.object
    part.name = name
    part.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = part.modifiers.new("Rolled edge", 'BEVEL')
    mod.width, mod.segments = bevel, 5
    mat = bpy.data.materials.new(name)
    mat.roughness, mat.metallic = roughness, metallic
    part.data.materials.append(mat)
    return part


def bake_wall(res=256, samples=24):
    parts = [
        wall_part("Glass", (0, 0, -.08), (2.04, 2.04, .16), .01, .11, .08),
        wall_part("Spandrel", (0, -.85, .014), (1.96, .29, .06), .018, .42, .71),
        wall_part("Jamb", (-.54, 0, .018), (.035, 2, .06), .01, .48, .73),
        wall_part("Sill", (0, -.69, .04), (2, .082, .123), .016, .27, .96),
        wall_part("Drip cap", (0, .83, .06), (2, .037, .15), .014, .34, .84),
    ]
    for sign in (-1, 1):
        parts.append(wall_part("Mullion", (.977 * sign, 0, .055),
                               (.079, 2.04, .205), .024, .25, .9))
        parts.append(wall_part("Transom", (0, .984 * sign, .03),
                               (2.04, .074, .077), .013, .46, .83))
    for i in range(3):
        parts.append(wall_part("Louver", (0, -.935 + .071 * i, .065),
                               (1.84, .031, .069), .011, .46, .74))
    deps = bpy.context.evaluated_depsgraph_get()
    vertices, faces, orm = [], [], []
    for obj in parts:
        mesh = obj.evaluated_get(deps).data
        start = len(vertices)
        vertices.extend(obj.matrix_world @ v.co for v in mesh.vertices)
        faces.extend(tuple(start+i for i in poly.vertices) for poly in mesh.polygons)
        mat = obj.active_material
        orm.extend([(mat.roughness, mat.metallic)] * len(mesh.polygons))
    tree = BVHTree.FromPolygons(vertices, faces)
    # A low-discrepancy hemisphere around the local surface normal.
    dirs = []
    for i in range(samples):
        r, phi = sqrt((i + .5) / samples), i * 2.39996323
        dirs.append((r*cos(phi), r*sin(phi), sqrt(1-r*r)))
    nbuf, pbuf = [], []
    for y in range(res):
        for x in range(res):
            origin = Vector(((x+.5)*2/res-1, (y+.5)*2/res-1, 1))
            hit, n, idx, _ = tree.ray_cast(origin, (0, 0, -1))
            assert hit is not None
            nbuf.extend((n.x*.5+.5, n.y*.5+.5, n.z*.5+.5, 1))
            u = n.orthogonal().normalized()
            v = n.cross(u)
            origin = hit + n*.0001
            cover = 0
            for a, b, c in dirs:
                d = tree.ray_cast(origin, u*a + v*b + n*c, .39)[3]
                if d is not None:
                    cover += 1 - d/.39
            pbuf.extend((1-cover/samples, *orm[idx], 1))
    for name, buf in [("mullion-normal", nbuf), ("mullion-orm", pbuf)]:
        image = bpy.data.images.new(name, res, res, alpha=False)
        image.colorspace_settings.name = 'Non-Color'
        image.pixels.foreach_set(buf)
        image.file_format = 'PNG'
        image.filepath_raw = str(OUT / (name + ".png"))
        image.save()
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()


# Storey datum, horizontal offset, radii, roof slope.
ENVELOPE = [
    (0, .8, 8.3, 5.9, 0), (7, -.2, 7.2, 5.0, 0),
    (17, -1.2, 5.8, 4.6, 0), (25, -1.7, 5.1, 4.0, 0),
    (28, -1.8, 5.3, 4.1, 0), (31, -1.6, 6.3, 4.7, 0),
    (32, -1.6, 6.3, 4.7, 0), (35, -1.8, 5.6, 4.1, 0),
    (36, -1.8, 5.4, 3.9, 0), (39, -2.4, 4.4, 3.4, 0),
    (44, -3.4, 3.5, 2.62, -3.6),
]


def tower(sections=48):
    # Duplicate first vertex at the UV seam so there is no reversed last panel.
    vertices, faces, uv = [], [], []
    for row, (h, offset, rx, ry, tilt) in enumerate(ENVELOPE):
        for i in range(sections+1):
            angle = tau*i/sections
            x, y = cos(angle), sin(angle)
            z = h + tilt*x
            vertices.append((offset + rx*x, ry*y, z))
            uv.append((i, z))
            if row and i:
                d = len(vertices)-1
                faces.append((d-sections-2, d-sections-1, d, d-1))
    mesh = bpy.data.meshes.new("Tide | curtain wall")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new("Envelope", mesh)
    bpy.context.collection.objects.link(obj)
    layer = mesh.uv_layers.new(name="Panels")
    for loop in mesh.loops:
        layer.data[loop.index].uv = uv[loop.vertex_index]
    for face in mesh.polygons:
        face.use_smooth = True
    # Blender +Z → three.js +Y. Export the indexed surface only, no authoring scene.
    mesh.calc_loop_triangles()
    def flat(rows):
        return [round(value, 4) for row in rows for value in row]
    geometry = {
        "profile": ENVELOPE,
        "position": flat((v.co.x, v.co.z, -v.co.y) for v in mesh.vertices),
        "uv": flat(uv),
        "index": flat(t.vertices for t in mesh.loop_triangles),
    }
    payload = json.dumps(geometry, separators=(',', ':'))
    (OUT / 'envelope.js').write_text(
        '// Generated by tools/blender/tower.py\nexport default ' + payload + ';\n'
    )


bake_wall()
tower()
print("Tower envelope and facade baked in Blender", bpy.app.version_string)

# Also export the tower envelope mesh as glTF binary for inspection/reuse.
bpy.ops.export_scene.gltf(filepath=str(OUT / 'envelope.glb'), export_format='GLB')
