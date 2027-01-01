"""Blender 3.6+/4.x reproduction script: aurora (极光松林), 4,800 stars."""
import bpy, math, random

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def build_aurora(seed=42):
    rng = random.Random(seed)
    reset_scene()
    col = bpy.data.collections.new("AuroraScene")
    bpy.context.scene.collection.children.link(col)

    # Undulating snow terrain
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=48, y_subdivisions=48, size=80, location=(0, 0, 0))
    ground = bpy.context.active_object
    ground.name = "SnowTerrain"
    for v in ground.data.vertices:
        v.co.z = 0.8 * math.sin(v.co.x * 0.12) * math.cos(v.co.y * 0.12) + 0.35 * math.sin(v.co.y * 0.25)

    # Layered snow-laden spruce pines
    for i in range(28):
        ang = rng.uniform(0, math.tau)
        r = rng.uniform(11, 34)
        x, y = math.cos(ang) * r, math.sin(ang) * r
        bpy.ops.mesh.primitive_cylinder_add(radius=0.18, depth=2.6, location=(x, y, 1.3))
        trunk = bpy.context.active_object
        trunk.name = f"SpruceTrunk_{i}"
        for tier in range(4):
            bpy.ops.mesh.primitive_cone_add(vertices=10, radius1=1.6 - tier * 0.32, depth=1.5, location=(x, y, 2.2 + tier * 1.05))
            bpy.context.active_object.name = f"SpruceCrown_{i}_{tier}"

    # Aurora curtain ribbons
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 24, 15))
    curtain = bpy.context.active_object
    curtain.name = "AuroraCurtain"
    curtain.scale = (46, 12, 1)
    curtain.rotation_euler = (math.pi / 2, 0, 0)

    # Observatory cabin
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 6, 1.4))
    cab = bpy.context.active_object
    cab.name = "ObservatoryCabin"
    cab.scale = (4.2, 3.0, 2.2)

    bpy.context.scene["star_count"] = 4800

if __name__ == "__main__":
    build_aurora()
    bpy.ops.wm.save_as_mainfile(filepath="aurora.blend")
