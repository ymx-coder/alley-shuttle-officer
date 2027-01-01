"""Render a directional depth map of runtime meshes and an alpha-tested sprig for needle clusters."""
import bpy, numpy as np, random, math, sys
from mathutils import Vector as V
from pathlib import Path
from math import sin,cos,pi
root=Path(__file__).resolve().parents[2]
out=root/'src/assets/v26'
raw=Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else root/'bake-output'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.file_preview_type='NONE'
sc=bpy.context.scene;sc.render.engine='CYCLES';sc.cycles.samples=1
sc.cycles.device='CPU';sc.cycles.use_denoising=False
sc.render.resolution_percentage=100;sc.render.film_transparent=True
sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_depth='8'
sc.render.image_settings.color_mode='RGB'
sc.view_settings.view_transform='Raw';sc.render.dither_intensity=0
def obj(name,P,T):
    me=bpy.data.meshes.new(name)
    me.from_pydata(P,[],T);me.update()
    ob=bpy.data.objects.new(name,me);sc.collection.objects.link(ob)
    return ob
def material(name):
    mat=bpy.data.materials.new(name);mat.use_nodes=True;tr=mat.node_tree
    tr.nodes.clear()
    output=tr.nodes.new('ShaderNodeOutputMaterial')
    light=tr.nodes.new('ShaderNodeEmission')
    tr.links.new(light.outputs[0],output.inputs[0])
    color=tr.nodes.new('ShaderNodeVertexColor');color.layer_name='Data'
    tr.links.new(color.outputs[0],light.inputs[0])
    return mat
def assign(ob,data,mat):
    ob.data.materials.append(mat)
    a=ob.data.color_attributes.new(name='Data',domain='POINT',type='FLOAT_COLOR')
    a.data.foreach_set('color',data.astype('f').ravel())
def render(path,w,h,extent,eye,at):
    cam.data.ortho_scale=extent;cam.location=eye
    cam.rotation_euler=(at-eye).to_track_quat('-Z','Y').to_euler()
    sc.render.resolution_x=w;sc.render.resolution_y=h;sc.render.filepath=str(path)
    bpy.context.view_layer.update()
    print('CAMERA',path.name,tuple(cam.matrix_world.col[0][:3]),tuple(cam.matrix_world.col[1][:3]),tuple(cam.matrix_world.col[2][:3]),flush=True)
    bpy.ops.render.render(write_still=True)
cam=bpy.data.objects.new('Sun projection',bpy.data.cameras.new('Ortho'))
sc.collection.objects.link(cam);sc.camera=cam;cam.data.type='ORTHO';cam.data.clip_end=250
d=V((-.62,.38,.89)).normalized()
center=V((0,8,3))
mat=material('Sun depth')
boat=[]
with open(raw/'valley.bin','rb') as inp:
    for name in ['Peaks','Village and arch','Shore','Grove','Fishing boat','Boatman portrait']:
        n,k=np.fromfile(inp,dtype='<u4',count=2).astype(int)
        xyz=np.fromfile(inp,dtype='<f4',count=n*3).reshape((-1,3))[:,[0,2,1]]
        xyz[:,1]*=-1
        idx=np.fromfile(inp,dtype='<u4',count=k*3).reshape((-1,3))
        ob=obj(name,xyz.tolist(),idx.tolist())
        depth=((xyz-np.array(center))@np.array(d)/48+.5).clip(.0,1.)
        assign(ob,np.stack((depth,depth,depth,np.ones(n)),axis=1),mat)
        if name in ('Fishing boat','Boatman portrait'):
            ob.hide_render=True;ob.location=(0,-5,0);boat.append(ob)
        print(name,n,k,flush=True)
# Local occlusion stays with the boat, separate from the static depth projection.
import base64
from mathutils.bvhtree import BVHTree
pts=[];faces=[]
for objpart in boat:
    mesh=objpart.data
    offset=len(pts)
    pts.extend([v.co.copy() for v in mesh.vertices])
    faces.extend([tuple(offset+k for k in f.vertices) for f in mesh.polygons])
tree=BVHTree.FromPolygons(pts,faces,all_triangles=True)
rays=[V((cos(j*2.4),sin(j*2.4),.10+((j%5)/4)**1.7*2.7)).normalized() for j in range(15)]
occ=bytearray()
for p in pts[:len(boat[0].data.vertices)]:
    dark=0
    for vec in rays:
        dist=tree.ray_cast(p+.006*vec,vec,.295)[3]
        if dist is not None:dark+=1-dist/.295
    occ.append(round(255*(1.-.54*dark/len(rays))))
print('BOAT AO',len(occ),min(occ),max(occ),flush=True)
(out/'local-ao.js').write_text("export default '"+base64.b64encode(occ).decode('ascii')+"';\n",encoding='utf8')
render(out/'sun-depth.png',1792,1792,48,center+64*d,center)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(raw/'valley.blend'),compress=True)
for ob in sc.objects:
    if ob.type=='MESH':ob.hide_render=True
# A three-dimensional sub-branch, photographed orthographically for distant, repeated detail.
rng=random.Random(96);pts=[];faces=[];rgb=[]
def leaf(a,b,r,tint):
    j=len(pts);v=b-a;w=V((v.z,0,-v.x)).normalized()*r
    pts.extend([a-w,a+w,b+w*.08,b-w*.08]);faces.append((j,j+1,j+2,j+3))
    for k in [.62,.62,1.,1.]:rgb.append([t*k for t in tint]+[1])
def limb(start,delta,order):
    end=start+delta
    leaf(start,end,.013*(order+1),(.21,.145,.078))
    if order>0:
        for i in range(7):
            t=.12+i*.137
            step=delta.normalized()*(.27+.25*rng.random())+V((rng.uniform(-.48,.48),rng.uniform(-.31,.31),rng.uniform(.04,.36)))
            if step.z<.02:step.z=.02
            limb(start+delta*t,step*.68*(1.4-.65*t),order-1)
    else:
        for i in range(19):
            p=start+delta*(.3+.69*rng.random())
            length=.057+.14*rng.random();shade=min(1.,.24+.6*p.z+rng.random()*.24)
            hue=rng.random()
            v=V((rng.uniform(-.14,.14),rng.uniform(-.08,.08),length))
            leaf(p,p+v,.004+rng.random()*.004,(shade*(.14+.18*hue),shade*(.31+.21*hue),shade*(.18+.1*hue)))
for i in range(8):
    ang=i*2*pi/8
    limb(V((0,0,0)),V(((.46+.5*rng.random())*cos(ang),.43*sin(ang),.066+rng.random()*.22)),2)
sprig=obj('Pine | 3D branch study',pts,faces)
assign(sprig,np.array(rgb),material('Needle tint'))
sc.render.image_settings.color_mode='RGBA';sc.cycles.samples=6
sc.render.image_settings.file_format='WEBP';sc.render.image_settings.quality=94
render(out/'pine-spray.webp',512,256,3.66,V((0,-5,1.11)),V((0,0,.59)))
print('VALLEY AND SPRIG FINISHED',len(faces),'branch quads',flush=True)
