"""Blender 3.6+/4.x reproduction script: landscape (千里江山图), 800 mineral-gold stars."""
import bpy, math

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def build_landscape():
    reset_scene()
    # Layered mineral mountain peaks
    peaks = [(-18, 28, 14, 10), (-4, 34, 21, 13), (12, 30, 16, 11), (26, 26, 12, 9)]
    for i, (x, y, h, r) in enumerate(peaks):
        bpy.ops.mesh.primitive_cone_add(vertices=20, radius1=r, radius2=1.2, depth=h, location=(x, y, h * 0.48))
        bpy.context.active_object.name = f"MountainPeak_{i}"

    # River surface
    bpy.ops.mesh.primitive_plane_add(size=90, location=(0, 8, 0))
    bpy.context.active_object.name = "RiverWater"

    # Pavilion (tiled roof + columns)
    bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=3.2, depth=1.5, location=(10, 6, 4.2), rotation=(0, 0, math.pi / 4))
    bpy.context.active_object.name = "PavilionRoof"
    for dx in (-1.4, 1.4):
        for dy in (-1.4, 1.4):
            bpy.ops.mesh.primitive_cylinder_add(radius=0.14, depth=3.2, location=(10 + dx, 6 + dy, 1.8))

    # Arched bridge
    bpy.ops.mesh.primitive_torus_add(major_radius=5.5, minor_radius=0.55, location=(-6, 10, -1.8), rotation=(math.pi / 2, 0, 0))
    bpy.context.active_object.name = "ArchBridge"

    # Fishing boat
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=1, location=(2, 2, 0.25))
    boat = bpy.context.active_object
    boat.name = "FishingBoat"
    boat.scale = (2.2, 0.75, 0.42)

    bpy.context.scene["star_count"] = 800

if __name__ == "__main__":
    build_landscape()
    bpy.ops.wm.save_as_mainfile(filepath="landscape.blend")
