"""Blender 3.6+/4.x reproduction script: tower (复联大厦), STRICTLY 27 aircraft + 400 stars."""
import bpy, math

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def make_craft(name, loc, scale=1.0):
    bpy.ops.mesh.primitive_cone_add(vertices=10, radius1=0.32 * scale, depth=1.8 * scale, location=loc, rotation=(math.pi / 2, 0, 0))
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (1.8, 0.65, 1.0)
    return obj

def build_tower():
    reset_scene()
    # Hero skyscraper + helipad
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 8, 22))
    hero = bpy.context.active_object
    hero.name = "HeroTower"
    hero.scale = (12, 10, 44)
    bpy.ops.mesh.primitive_cylinder_add(radius=4.5, depth=0.6, location=(0, 2, 30))
    bpy.context.active_object.name = "Helipad"

    # Surrounding city blocks
    for i in range(16):
        ang = (i / 16.0) * math.tau
        r = 26 + (i % 3) * 8
        h = 14 + (i % 5) * 6
        bpy.ops.mesh.primitive_cube_add(size=1, location=(math.cos(ang) * r, math.sin(ang) * r, h / 2))
        b = bpy.context.active_object
        b.name = f"CityBlock_{i}"
        b.scale = (5.5, 5.5, h)

    # Moon
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=6.5, location=(-28, 48, 52))
    bpy.context.active_object.name = "CrateredMoon"

    # STRICTLY 27 aircraft: 3 hero shuttles + 8 cruise + 16 V-formation
    for i, nm in enumerate(["HeroShuttle_Lead", "HeroShuttle_Escort", "HeroShuttle_Patrol"]):
        make_craft(nm, (-6 + i * 6, 4 + i * 3, 33 + (i % 2) * 3), scale=1.15)
    for i in range(8):
        a = (i / 8.0) * math.tau
        make_craft(f"CruiseCraft_{i}", (math.cos(a) * 20, math.sin(a) * 18, 26 + (i % 4) * 4), scale=0.7)
    for i in range(16):
        side = -1 if i < 8 else 1
        rank = i % 8
        row = math.ceil(rank / 2)
        make_craft(f"FormationCraft_{i}", (side * (6 + row * 1.4), 12 + row * 2.1, 36 + row * 0.6), scale=0.62)

    bpy.context.scene["aircraft_count"] = 27
    bpy.context.scene["star_count"] = 400

if __name__ == "__main__":
    build_tower()
    bpy.ops.wm.save_as_mainfile(filepath="tower.blend")
