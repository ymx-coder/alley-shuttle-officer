# 巷口门楼建模脚本：在 Blender 里无头运行，导出网页用的 glb。
# 用法：blender -b --python tools/blender/archway.py
# 模型是一座深巷入口的牌坊门楼：石柱、木梁、双层瓦檐、匾额、
# 两盏灯笼、两侧退进巷子的白墙和石阶。尺寸按米，原点在门洞地面中心，
# 正面朝 +Y（导出 glTF 后朝 +Z，网页里不用再转）。
import bpy
import bmesh
import math
import os
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT, "src", "assets", "archway.glb")
OUT_BLEND = os.path.join(os.path.dirname(__file__), "archway.blend")

# 清空默认场景
bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, color, roughness=0.85, metallic=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None:
        # Blender 4.x 是 "Emission Color"，旧版叫 "Emission"
        key = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
        bsdf.inputs[key].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


STONE = material("青石", (0.16, 0.17, 0.18), 0.95)
STONE_LIGHT = material("石阶", (0.24, 0.25, 0.26), 0.95)
WOOD = material("深木", (0.10, 0.055, 0.03), 0.8)
WOOD_RED = material("朱漆", (0.28, 0.045, 0.03), 0.62)
TILE = material("灰瓦", (0.075, 0.09, 0.105), 0.9)
WALL = material("白墙", (0.30, 0.29, 0.26), 0.96)
GOLD = material("描金", (0.55, 0.36, 0.10), 0.38, metallic=0.75)
LANTERN = material("灯笼", (0.45, 0.06, 0.035), 0.55,
                   emission=(1.0, 0.32, 0.10), emission_strength=1.6)
BOARD = material("匾额", (0.045, 0.035, 0.028), 0.7)


def box(name, loc, dims, mat, bevel=0.02, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.dimensions = dims
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0 and min(dims) > 0.9:
        mod = obj.modifiers.new("倒角", "BEVEL")
        mod.width = bevel
        mod.segments = 1
    obj.data.materials.append(mat)
    return obj


def cylinder(name, loc, radius, depth, mat, vertices=12, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth,
                                        location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj


def lathe(name, profile, loc, mat, steps=24):
    """profile 是 (半径, 高度) 列表，绕 Z 轴旋成灯笼这类回转体。"""
    verts = [(r, 0.0, z) for r, z in profile]
    edges = [(i, i + 1) for i in range(len(verts) - 1)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, edges, [])
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    screw = obj.modifiers.new("旋转", "SCREW")
    screw.axis = 'Z'
    screw.angle = math.radians(360)
    screw.steps = steps
    screw.render_steps = steps
    screw.use_merge_vertices = True
    mesh.materials.append(mat)
    return obj


def roof(name, center, width, depth, height, mat):
    """一层瓦檐：屋面是带弧度的坡面，檐角微微上翘。
    沿宽度切 13 段、沿坡面切 5 段，逐点算高度后连成面，再实体化。"""
    seg_x, seg_y = 10, 3
    verts, faces = [], []
    for side in (-1, 1):  # 前后两坡
        base = len(verts)
        for iy in range(seg_y + 1):
            t = iy / seg_y              # 0 在屋脊，1 在檐口
            y = side * depth / 2 * t
            # 坡面下凹的弧线，靠近檐口时放平
            z = height * (1 - t ** 1.35)
            for ix in range(seg_x + 1):
                u = ix / seg_x * 2 - 1  # -1..1
                x = u * width / 2
                lift = (abs(u) ** 6) * height * 0.34 * t ** 2   # 檐角上翘
                verts.append((x, y, z + lift))
        for iy in range(seg_y):
            for ix in range(seg_x):
                a = base + iy * (seg_x + 1) + ix
                b, c, d = a + 1, a + seg_x + 1, a + seg_x + 2
                faces.append((a, b, d, c) if side > 0 else (a, c, d, b))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = center
    solid = obj.modifiers.new("厚度", "SOLIDIFY")
    solid.thickness = 0.09
    solid.offset = -1.0
    mesh.materials.append(mat)
    for poly in mesh.polygons:
        poly.use_smooth = True
    return obj


def ridge_tiles(center, width, depth, height):
    """檐口一根整瓦垄收边。逐颗筒瓦看着细，但顶点数占了模型一半，
    网页上远看就是一条线，整根圆管足够。"""
    for side in (-1, 1):
        cylinder("檐口瓦垄", (center[0], center[1] + side * depth / 2,
                              center[2] + height * 0.10),
                 0.09, width * 0.99, TILE, vertices=10,
                 rot=(0, math.radians(90), 0))


# ---- 石阶和地面台基 ----
box("台基", (0, -0.4, 0.14), (9.6, 4.6, 0.28), STONE_LIGHT, bevel=0.03)
for i in range(3):
    box("石阶", (0, 2.15 + i * 0.42, 0.07 + (2 - i) * 0.02),
        (5.6 - i * 0.5, 0.44, 0.14 + (2 - i) * 0.05), STONE_LIGHT, bevel=0.015)

# ---- 两根石柱：柱础、柱身、柱头 ----
for sx in (-1, 1):
    x = sx * 3.1
    box("柱础", (x, 0, 0.55), (1.05, 1.05, 0.55), STONE, bevel=0.04)
    cylinder("柱身", (x, 0, 3.05), 0.34, 4.5, STONE, vertices=16)
    cylinder("柱环", (x, 0, 1.05), 0.42, 0.22, STONE_LIGHT, vertices=16)
    cylinder("柱环", (x, 0, 5.02), 0.42, 0.22, STONE_LIGHT, vertices=16)
    box("柱头", (x, 0, 5.42), (0.95, 0.95, 0.34), STONE, bevel=0.03)
    # 柱旁抱鼓石
    cylinder("抱鼓石", (x + sx * 0.72, 0.55, 0.62), 0.42, 0.24, STONE,
             vertices=16, rot=(0, math.radians(90), 0))

# ---- 木梁、额枋和斗拱 ----
box("主梁", (0, 0, 5.85), (8.6, 0.52, 0.62), WOOD, bevel=0.03)
box("额枋", (0, 0.30, 5.28), (7.4, 0.16, 0.5), WOOD_RED, bevel=0.02)
box("额枋", (0, -0.30, 5.28), (7.4, 0.16, 0.5), WOOD_RED, bevel=0.02)
for sx in (-1, 1):
    for j, (w, z) in enumerate(((0.9, 6.28), (1.25, 6.52), (1.6, 6.76))):
        box("斗拱", (sx * 3.1, 0, z), (w, 0.62 - j * 0.08, 0.24), WOOD, bevel=0.015)
box("中斗拱", (0, 0, 6.30), (0.8, 0.6, 0.26), WOOD, bevel=0.015)
box("中斗拱", (0, 0, 6.56), (1.15, 0.52, 0.26), WOOD, bevel=0.015)

# ---- 匾额：深底描金边，挂在主梁正中 ----
box("匾额", (0, 0.38, 5.82), (2.7, 0.10, 0.78), BOARD, bevel=0.02)
box("匾额边", (0, 0.40, 6.24), (2.82, 0.08, 0.07), GOLD, bevel=0.01)
box("匾额边", (0, 0.40, 5.40), (2.82, 0.08, 0.07), GOLD, bevel=0.01)
box("匾额边", (-1.38, 0.40, 5.82), (0.07, 0.08, 0.9), GOLD, bevel=0.01)
box("匾额边", (1.38, 0.40, 5.82), (0.07, 0.08, 0.9), GOLD, bevel=0.01)

# ---- 双层瓦檐 ----
roof("下檐", (0, 0, 6.72), 10.6, 3.4, 1.05, TILE)
ridge_tiles((0, 0, 6.72), 10.6, 3.4, 1.05)
box("脊座", (0, 0, 7.86), (5.4, 1.5, 0.5), WOOD, bevel=0.03)
roof("上檐", (0, 0, 8.02), 7.6, 2.7, 1.0, TILE)
ridge_tiles((0, 0, 8.02), 7.6, 2.7, 1.0)
# 正脊和两端鸱吻
cylinder("正脊", (0, 0, 9.08), 0.17, 5.6, TILE, vertices=12,
         rot=(0, math.radians(90), 0))
for sx in (-1, 1):
    box("鸱吻", (sx * 2.85, 0, 9.28), (0.34, 0.42, 0.72), TILE, bevel=0.05,
        rot=(0, sx * math.radians(14), 0))
    box("垂脊", (sx * 3.55, 0, 8.62), (0.2, 2.5, 0.22), TILE, bevel=0.03,
        rot=(0, sx * math.radians(24), 0))

# ---- 两盏灯笼：旋出来的圆身，上下金盖，垂着流苏 ----
profile = [(0.001, -0.42), (0.20, -0.40), (0.34, -0.28), (0.40, -0.08),
           (0.41, 0.08), (0.36, 0.26), (0.22, 0.38), (0.001, 0.42)]
for sx in (-1, 1):
    x = sx * 2.05
    cylinder("灯笼绳", (x, 0.55, 5.18), 0.018, 0.72, WOOD, vertices=8)
    lathe("灯笼", profile, (x, 0.55, 4.38), LANTERN, steps=16)
    cylinder("灯笼盖", (x, 0.55, 4.84), 0.16, 0.09, GOLD, vertices=12)
    cylinder("灯笼盖", (x, 0.55, 3.92), 0.16, 0.09, GOLD, vertices=12)
    cylinder("流苏", (x, 0.55, 3.62), 0.045, 0.52, WOOD_RED, vertices=10)

# ---- 两侧白墙退进巷子，墙头压小瓦檐 ----
for sx in (-1, 1):
    wall = box("巷墙", (sx * 4.55, -2.6, 1.9), (0.34, 5.6, 3.8), WALL, bevel=0.02)
    roof("墙檐", (sx * 4.55, -2.6, 3.86), 1.15, 6.0, 0.42, TILE)
    # 墙上开一扇小窗，透出暖光
    box("小窗", (sx * 4.35, -2.2, 2.35), (0.08, 0.85, 1.05), LANTERN, bevel=0.01)
    box("窗框", (sx * 4.33, -2.2, 2.92), (0.09, 0.95, 0.09), WOOD, bevel=0.01)
    box("窗框", (sx * 4.33, -2.2, 1.78), (0.09, 0.95, 0.09), WOOD, bevel=0.01)

# ---- 巷子深处一块石板路，透视收进去 ----
box("石板路", (0, -3.4, 0.05), (4.4, 6.4, 0.1), STONE_LIGHT, bevel=0.02)
for i in range(5):
    box("石板缝", (0, -1.2 - i * 1.15, 0.105), (4.4, 0.05, 0.012), STONE, bevel=0)

# 应用全部修改器，再按材质合并成十来个网格：节点少了 glb 小很多，
# 网页端也不用处理修改器。
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.convert(target='MESH')
by_mat = {}
for obj in list(bpy.data.objects):
    if obj.type != 'MESH':
        continue
    key = obj.data.materials[0].name if obj.data.materials else ''
    by_mat.setdefault(key, []).append(obj)
for key, objs in by_mat.items():
    if len(objs) < 2:
        continue
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = key

os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format='GLB',
    export_apply=True,
    export_texcoords=False,
    export_yup=True,
)

tris = 0
for obj in bpy.data.objects:
    if obj.type == 'MESH':
        obj.data.calc_loop_triangles()
        tris += len(obj.data.loop_triangles)
print(f"ARCHWAY objects={len(bpy.data.objects)} tris={tris} "
      f"glb_bytes={os.path.getsize(OUT_GLB)} path={OUT_GLB}")
