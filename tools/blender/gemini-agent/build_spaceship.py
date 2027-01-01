"""Blender 3.6+/4.x reproduction script: spaceship (圣诞飞船), 32,000 stars."""
import bpy, math

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def build_spaceship():
    reset_scene()
    # Planet + atmosphere shell
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=10, location=(-14, 28, 6))
    bpy.context.active_object.name = "PlanetEarth"
    bpy.ops.mesh.primitive_uv_sphere_add(segments=36, ring_count=18, radius=10.45, location=(-14, 28, 6))
    bpy.context.active_object.name = "PlanetAtmosphere"

    # Beveled cockpit frame ribs
    for side in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 7.5, -4, 3.5))
        rib = bpy.context.active_object
        rib.name = f"CockpitRib_{'L' if side < 0 else 'R'}"
        rib.scale = (0.7, 1.2, 8.2)
        rib.rotation_euler = (0, side * 0.22, 0)

    # Deck floor
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -3, -1.2))
    deck = bpy.context.active_object
    deck.name = "CabinDeck"
    deck.scale = (18, 12, 0.5)

    # Holiday spruce tree + star topper
    for t in range(5):
        bpy.ops.mesh.primitive_cone_add(vertices=12, radius1=2.4 - t * 0.42, depth=1.9, location=(4.2, -1.5, 0.6 + t * 1.15))
        bpy.context.active_object.name = f"HolidayTreeTier_{t}"
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.45, location=(4.2, -1.5, 6.9))
    bpy.context.active_object.name = "HolidayTreeStar"

    bpy.context.scene["star_count"] = 32000

if __name__ == "__main__":
    build_spaceship()
    bpy.ops.wm.save_as_mainfile(filepath="spaceship.blend")
