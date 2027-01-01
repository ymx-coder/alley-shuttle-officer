"""Bake real contact AO from a modeled high-detail cabin service panel onto
a simple UV plane. Run with Blender 4.x headless. The WebGL floor uses this
small tile rather than runtime screen-space AO for every pixel.
"""
import bpy, math
from pathlib import Path
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene;scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=24;scene.cycles.use_denoising=False
bpy.ops.mesh.primitive_plane_add(size=2)
plane=bpy.context.object;plane.name='UV AO target'
mat=bpy.data.materials.new('bake');mat.use_nodes=True;plane.data.materials.append(mat)
nodes=mat.node_tree.nodes;links=mat.node_tree.links
ao=nodes.new('ShaderNodeAmbientOcclusion');ao.inputs['Distance'].default_value=.15;ao.samples=16
emit=nodes.new('ShaderNodeEmission');links.new(ao.outputs['Color'],emit.inputs['Color']);links.new(emit.outputs[0],nodes.get('Material Output').inputs['Surface'])
image=bpy.data.images.new('cabin panel baked AO',512,512,alpha=False,float_buffer=False);image.colorspace_settings.name='Non-Color'
tex=nodes.new('ShaderNodeTexImage');tex.image=image;nodes.active=tex
for x,y,sx,sy in [(0,.985,2,.035),(0,-.985,2,.035),(.985,0,.035,2),(-.985,0,.035,2)]:
 bpy.ops.mesh.primitive_cube_add(size=1,location=(x,y,.028));o=bpy.context.object;o.scale=(sx,sy,.065)
 bpy.ops.object.transform_apply(location=False,rotation=False,scale=True);m=o.modifiers.new('bevel','BEVEL');m.width=.012;m.segments=3
for x in [-.91,.91]:
 for y in [-.91,.91]:
  bpy.ops.mesh.primitive_uv_sphere_add(segments=16,ring_count=8,radius=.032,location=(x,y,.009));bpy.context.object.scale.z=.48
bpy.ops.object.select_all(action='DESELECT');plane.select_set(True);bpy.context.view_layer.objects.active=plane
scene.render.bake.margin=4;bpy.ops.object.bake(type='EMIT')
image.filepath_raw=str(Path(__file__).resolve().parents[1]/'src/assets/detail-cabin-ao.png');image.file_format='PNG';image.save()
print('BAKED',image.filepath_raw,flush=True)
