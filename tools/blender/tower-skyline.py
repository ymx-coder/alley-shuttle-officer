"""blender -b --factory-startup -P tools/blender/tower-skyline.py

Six landmark building silhouettes for the tower-scene skyline, modelled in
Blender and exported as one merged JS geometry module (unit space: footprint
x/z in [-.5,.5], height y in [0,1], aKind = building type 0..5). Also renders
a small Cycles night-city reflection strip used as skyline-env.webp.
Original procedural modelling; reference images only informed silhouettes.
"""
import json
import math
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src/assets/tower'
OUT.mkdir(exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def box(name, loc, scale, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    ob = bpy.context.object
    ob.name = name
    ob.scale = (scale[0] / 2, scale[1] / 2, scale[2] / 2)
    return ob


def cyl(name, loc, radius, depth, verts=20, rot=(0, 0, 0), scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth,
                                        location=loc, rotation=rot)
    ob = bpy.context.object
    ob.name = name
    ob.scale = scale
    return ob


def cone(name, loc, r1, r2, depth, verts=4, rot=(0, 0, math.pi / 4)):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2,
                                    depth=depth, location=loc, rotation=rot)
    ob = bpy.context.object
    ob.name = name
    return ob


# Blender Z-up here; converted to Y-up on export. Footprint x/y, height z.
TYPES = []

# 0 setback spire: three shrinking tiers, pyramid cap, needle
o = []
o.append(box('s0a', (0, 0, .21), (.92, .92, .42)))
o.append(box('s0b', (0, 0, .55), (.68, .68, .26)))
o.append(box('s0c', (0, 0, .76), (.46, .46, .16)))
o.append(cone('s0d', (0, 0, .90), .30, .02, .12))
o.append(cyl('s0e', (0, 0, .985), .012, .09, verts=6))
TYPES.append(o)

# 1 colour-glass slab: wide thin slab, slanted crown wedge, fin edge
o = []
o.append(box('s1a', (0, 0, .44), (.96, .42, .88)))
o.append(box('s1b', (-.10, 0, .93), (.72, .40, .10), rot=(0, .16, 0)))
o.append(box('s1c', (.50, 0, .50), (.05, .46, 1.0)))
TYPES.append(o)

# 2 sloped roof: tower with single-pitch wedge top and terrace notch
o = []
o.append(box('s2a', (0, 0, .38), (.72, .72, .76)))
o.append(box('s2b', (0, -.06, .85), (.72, .60, .20), rot=(.30, 0, 0)))
o.append(box('s2c', (.20, .28, .80), (.30, .16, .08)))
TYPES.append(o)

# 3 curved metal tower: elliptical cylinder + wavy vertical fins
o = []
o.append(cyl('s3a', (0, 0, .47), .40, .94, verts=28, scale=(1.0, .72, 1.0)))
for i in range(9):
    a = -1.15 + i * .2875
    x, y = math.sin(a) * .415, -math.cos(a) * .30
    o.append(box(f's3f{i}', (x, y, .47), (.035, .05, .94),
                 rot=(0, math.sin(i * 1.7) * .05, -a)))
o.append(cyl('s3b', (0, 0, .965), .30, .07, verts=28, scale=(1.0, .72, 1.0)))
TYPES.append(o)

# 4 twin towers with sky bridges
o = []
o.append(box('s4a', (-.27, 0, .50), (.40, .56, 1.0)))
o.append(box('s4b', (.27, 0, .42), (.40, .56, .84)))
o.append(box('s4c', (0, 0, .72), (.34, .34, .09)))
o.append(box('s4d', (0, 0, .40), (.34, .30, .07)))
TYPES.append(o)

# 5 round neon-crown tower: cylinder, crown ring, cone cap
o = []
o.append(cyl('s5a', (0, 0, .40), .38, .80, verts=24))
o.append(cyl('s5b', (0, 0, .83), .44, .06, verts=24))
o.append(cone('s5c', (0, 0, .93), .34, .03, .14, verts=24, rot=(0, 0, 0)))
TYPES.append(o)

# The curtain wall flares gently near the podium. Twist nine fins across
# the elliptical shell, keeping each foot and head anchored in the facade.
for i,fin in enumerate(TYPES[3][1:10]):
    angle=-1.15+i*.2875
    fin.rotation_euler=(0,0,-angle)
    for vertex in fin.data.vertices:
        upper=vertex.co.z>0
        dest=angle+(.115 if upper else -.07)*math.sin(1.3+i*.72)
        offset=Vector((.405*math.sin(dest)-fin.location.x,-.30*math.cos(dest)-fin.location.y,0))
        vertex.co+=fin.matrix_world.to_3x3().inverted() @ offset
# Narrow the visible crown of the stone setbacks with a shallow batter.
for block in TYPES[0][:3]:
    for vertex in block.data.vertices:
        if vertex.co.z>0:
            vertex.co.x*=.947
            vertex.co.y*=.947
for block in TYPES[4][:2]:
    for vertex in block.data.vertices:
        if vertex.co.z>0 and vertex.co.x<0:
            vertex.co.z-=.095
proof=ROOT/'tools/v39/proof'
proof.mkdir(exist_ok=True,parents=True)
bpy.context.preferences.filepaths.save_version=0
bpy.context.preferences.filepaths.file_preview_type="NONE"
bpy.ops.wm.save_as_mainfile(filepath=str(proof/'skyline.blend'),compress=True)
pos, nor, uv, kind, index = [], [], [], [], []
for t, objects in enumerate(TYPES):
    for ob in objects:
        bpy.context.view_layer.objects.active = ob
        ob.select_set(True)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        mesh = ob.to_mesh()
        mesh.calc_loop_triangles()
        base = len(pos) // 3
        mw = ob.matrix_world
        nm = mw.to_3x3().inverted().transposed()
        for v in mesh.vertices:
            w = mw @ v.co
            pos += [round(w.x, 4), round(w.z, 4), round(-w.y, 4)]
            n = (nm @ v.normal).normalized()
            nor += [round(n.x, 4), round(n.z, 4), round(-n.y, 4)]
            uv += [round((w.x + w.y) * 1.6, 4), round(w.z * 3.2, 4)]
            kind.append(t)
        for tri in mesh.loop_triangles:
            index += [base + i for i in tri.vertices]
        ob.select_set(False)

data = {'position': pos, 'normal': nor, 'uv': uv, 'kind': kind, 'index': index}
js = 'export default ' + json.dumps(data, separators=(',', ':')) + ';\n'
(OUT / 'skyline.js').write_text(js)
print('skyline.js verts', len(kind), 'tris', len(index) // 3, 'bytes', len(js))

# Cycles night reflection strip: emissive window blocks over dark glass,
# rendered through a rough glossy plane so colours smear like wet reflections.
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 24
scene.cycles.use_denoising = False
scene.cycles.device = 'CPU'
scene.render.resolution_x, scene.render.resolution_y = 512, 128
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.quality = 82
world = bpy.data.worlds.new('night')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (.008, .02, .06, 1)
scene.world = world

import random
rng = random.Random(20261224)
palette = [(1, .29, .073), (.024, .84, 1), (1, .032, .36), (.032, 1, .56), (.47, .08, 1)]
for i in range(90):
    bpy.ops.mesh.primitive_cube_add(location=(rng.uniform(-9, 9), rng.uniform(2, 7),
                                              rng.uniform(.2, 3.4)))
    ob = bpy.context.object
    ob.scale = (rng.uniform(.15, .6), .1, rng.uniform(.1, .5))
    mat = bpy.data.materials.new(f'win{i}')
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    c = palette[i % len(palette)]
    bsdf.inputs['Emission Color'].default_value = (*c, 1)
    bsdf.inputs['Emission Strength'].default_value = rng.uniform(1.5, 4.5)
    ob.data.materials.append(mat)

bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
ground = bpy.context.object
gmat = bpy.data.materials.new('wet')
gmat.use_nodes = True
g = gmat.node_tree.nodes['Principled BSDF']
g.inputs['Base Color'].default_value = (.01, .02, .05, 1)
g.inputs['Roughness'].default_value = .18
g.inputs['Metallic'].default_value = .55
ground.data.materials.append(gmat)

bpy.ops.object.camera_add(location=(0, -13, 2.2), rotation=(math.radians(84), 0, 0))
scene.camera = bpy.context.object
scene.camera.data.lens = 32
out = OUT / 'skyline-env.webp'
scene.render.filepath = str(out)
bpy.ops.render.render(write_still=True)
print('skyline-env.webp bytes', out.stat().st_size)
