"""Run all four 《巷口接驳官》 Blender scene reproduction scripts."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import build_aurora, build_spaceship, build_landscape, build_tower

out_dir = "./exports"
if "--out" in sys.argv:
    out_dir = sys.argv[sys.argv.index("--out") + 1]
os.makedirs(out_dir, exist_ok=True)

for name, fn in [
    ("aurora", build_aurora.build_aurora),
    ("spaceship", build_spaceship.build_spaceship),
    ("landscape", build_landscape.build_landscape),
    ("tower", build_tower.build_tower),
]:
    fn()
    blend_path = os.path.join(out_dir, f"{name}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    try:
        bpy.ops.export_scene.gltf(filepath=os.path.join(out_dir, f"{name}.glb"), export_format="GLB")
    except Exception as e:
        print(f"GLB export skipped for {name}: {e}")
    print(f"Saved {blend_path}")
