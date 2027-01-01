"""Blender 5.x, Cycles. Run with -b -t 8 --python-exit-code 1 -P tools/v26/surfaces.py -- <raw output>."""
import bpy, sys, math, json, time
from pathlib import Path
import numpy as np
from math import pi
root=Path(__file__).resolve().parents[2]
out=root/'src/assets/v26'
raw=Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else root/'bake-output'
for path in (out,raw): path.mkdir(exist_ok=True,parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.engine='CYCLES'
scene.cycles.samples=10
scene.cycles.use_denoising=False
scene.cycles.device='CPU'
scene.view_settings.view_transform='Raw'
scene.render.bake.margin=2
scene.render.bake.use_selected_to_active=True
scene.render.bake.cage_extrusion=.095
scene.render.bake.max_ray_distance=.21
scene.render.bake.use_pass_direct=False
scene.render.bake.use_pass_indirect=False
scene.render.bake.use_pass_color=True
np.set_printoptions(precision=4)
N=256
S=512
y,x=np.mgrid[-5:N+6,-5:N+6]/N
rng=np.random.default_rng(82524)
def noise(freq,stretch=1):
    # Periodic cubic interpolation, same derivatives on opposite edges
    n,m=int(freq),int(freq*stretch)
    g=rng.uniform(-1,1,(n,m))
    i,j=np.floor(x*m).astype(int),np.floor(y*n).astype(int)
    dx,dy=x*m-i,y*n-j
    dx=dx*dx*(3-2*dx)
    dy=dy*dy*(3-2*dy)
    return (1-dy)*((1-dx)*g[j%n,i%m]+dx*g[j%n,(i+1)%m])+dy*((1-dx)*g[(j+1)%n,i%m]+dx*g[(j+1)%n,(i+1)%m])
def seam(t,w): return np.exp(-((np.mod(t+.5,1)-.5)/w)**2)
def fields(kind):
    a,b,c,d,e=[noise(n) for n in [4,10,24,56,125]]
    f=a*.43+b*.28+c*.16+d*.09+e*.04
    if kind=='rock':
        vein=np.abs(np.sin(2*pi*(3*x+2*y+f*.62)))
        cut=(1-vein)**6
        h=.048*f+.009*vein-.010*cut+.003*d+.0018*e
        return h,.71+.13*b+.10*e-.09*cut,.52+.28*f-.21*cut+.10*d
    if kind=='snow':
        wind=noise(32,.125)
        h=.013*f+.002*wind+.0013*d+.0014*e
        return h,.8-.09*wind+.09*d+.04*e,.88+.09*f+.04*e
    if kind=='alloy':
        edge=seam(x,.008)+seam(y*2,.014)
        grain=noise(122,.065)
        stamp=seam(x-.041,.009)*seam(y*4-.16,.04)
        h=-edge*.0045+grain*.00031+.00018*e+.00165*stamp
        return h,.38+.06*f+.105*grain+.055*e+.16*edge,.68+.04*a+.12*grain-.34*edge-.12*stamp
    if kind=='hemp':
        # alternating over-under ridges along diagonal bamboo splints
        u,v=2*pi*(x+y)*14,2*pi*(x-y)*14
        k=np.cos(u)*np.cos(v)
        h=.0029*(np.cos(u*2)*(1+k)+np.cos(v*2)*(1-k))+.0007*e
        return h,.77+.09*d,.59+.13*k+.1*e+.08*np.cos(4*u)
    # layer broken azurite strokes over woven silk
    gate=np.clip((c+.38*b+.18*e)*1.6+.42,0,1)
    stria=noise(10,7)
    crack=np.sin(2*pi*(29*x-9*y+.46*f+.05*d))
    marks=np.clip((stria*.53+.47*crack+.12*d-.05)*2.6,0,1)*gate
    return .0025*marks+.00095*e+.0015*c,.78+.085*d+.065*stria,.86-marks*.77-.13*c+.1*e

def mesh(name,points,faces):
    me=bpy.data.meshes.new(name)
    me.from_pydata(points,[],faces); me.update()
    obj=bpy.data.objects.new(name,me);scene.collection.objects.link(obj)
    mat=bpy.data.materials.new(name);mat.use_nodes=True
    obj.data.materials.append(mat)
    return obj,mat.node_tree
def buffer(name,sz):
    i=bpy.data.images.new(name,sz,sz,alpha=False,float_buffer=True)
    i.colorspace_settings.name='Non-Color'
    return i
def save(im,path,fmt):
    scene.render.image_settings.file_format=fmt
    scene.render.image_settings.color_mode='RGB'
    scene.render.image_settings.color_depth='8'
    scene.render.image_settings.quality=97
    im.save_render(str(path),scene=scene)
def bake(kind):
    start=time.time()
    h,r,g=fields(kind);m=x.shape[1]
    points=np.stack((x,y,h),axis=-1).reshape((-1,3))
    faces=[(j,j+1,j+m+1,j+m) for j in range(m*(m-1)) if (j+1)%m]
    hi,tree=mesh(kind+'-relief',points.tolist(),faces)
    hi.data.polygons.foreach_set('use_smooth',np.ones(len(faces),dtype=bool))
    attr=hi.data.color_attributes.new(name="Relief",type='FLOAT_COLOR',domain='POINT')
    attr.data.foreach_set('color',np.stack((g,r,g,np.ones_like(r)),axis=-1).clip(.01,1).astype('f').ravel())
    inp=tree.nodes.new('ShaderNodeVertexColor');inp.layer_name='Relief'
    sep=tree.nodes.new('ShaderNodeSeparateColor')
    tree.links.new(inp.outputs[0],sep.inputs[0])
    bs=tree.nodes.get('Principled BSDF')
    tree.links.new(sep.outputs[0],bs.inputs['Base Color'])
    tree.links.new(sep.outputs[1],bs.inputs['Roughness'])
    lo,recv=mesh(kind+'-receiver',[(0,0,0),(1,0,0),(1,1,0),(0,1,0)],[(0,1,2,3)])
    uv=lo.data.uv_layers.new(name='UVMap')
    for i,v in enumerate(lo.data.vertices):uv.data[i].uv=v.co.xy
    tex=recv.nodes.new('ShaderNodeTexImage');recv.nodes.active=tex
    bpy.ops.object.select_all(action='DESELECT')
    hi.select_set(True);lo.select_set(True);bpy.context.view_layer.objects.active=lo
    passes={}
    for mode in ['NORMAL','ROUGHNESS','DIFFUSE','AO']:
        img=buffer(kind+'-'+mode,S);tex.image=img
        print('CYCLES selected to active',kind,mode,len(faces)*2,'triangles',flush=True)
        assert 'FINISHED' in bpy.ops.object.bake(type=mode)
        buf=np.empty(S*S*4,'f');img.pixels.foreach_get(buf)
        arr=buf.reshape((-1,4))[:,:3].copy()
        print('linear mean',arr.mean(0),'sigma',arr.std(0),flush=True)
        if arr.std(0).max()<1e-4:raise RuntimeError('empty pass '+mode)
        save(img,raw/(kind+'-'+mode.lower()+'.png'),'PNG')
        if mode=='NORMAL':save(img,out/(kind+'-normal.webp'),'WEBP')
        passes[mode]=arr
        bpy.data.images.remove(img)
    # AO, roughness, linear diffuse luminance: intentionally NOT an ORM file
    arm=buffer(kind+'-ard',S)
    rgb=np.stack([passes[k][:,0] for k in ['AO','ROUGHNESS','DIFFUSE']]+[np.ones(S*S)],axis=1)
    arm.pixels.foreach_set(rgb.astype('f').ravel());arm.update()
    save(arm,out/(kind+'-ard.webp'),'WEBP')
    bpy.data.images.remove(arm)
    for ob in [lo,hi]:bpy.data.objects.remove(ob,do_unlink=True)
    print('BAKED',kind,'elapsed',round(time.time()-start,2),flush=True)
for kind in ['rock','snow','alloy','hemp','mineral']:bake(kind)
print('ALL 20 FIELD PASSES FINISHED',flush=True)
