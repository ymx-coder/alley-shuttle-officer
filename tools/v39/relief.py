"""Blender 5.x, Cycles. Run with -b -t 8 --python-exit-code 1 -P tools/v39/relief.py -- <raw output>."""
import bpy, sys, math, json, time
from pathlib import Path
import numpy as np
from math import pi
root=Path(__file__).resolve().parents[2]
out=root/'src/assets/landscape'
raw=Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else root/'tools/v39/proof'
for path in (out,raw): path.mkdir(exist_ok=True,parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.engine='CYCLES'
scene.cycles.samples=16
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
    if kind=='cedar':
        # Aged Song cedar timber: gentle cathedral latewood rings around subtle knots,
        # fine longitudinal pores and warm tung-oil patina (no harsh white crack streaks).
        dx,dy=x-.57,y-.41
        eye=np.exp(-((dx/.24)**2+(dy/.088)**2))
        rings=np.sin(2*pi*(34*y+.42*a+.19*b+.07*d-4.8*dy*eye+1.15*eye))
        fibers=noise(96,.09)
        pore=np.maximum(0.,-rings-.52)**1.6*(.55+.45*fibers)
        plankSeam=seam(2*y+.006*b,.024)
        h=.0015*rings+.0022*f+.0009*fibers-.0052*pore-.0075*plankSeam+.0006*e
        rough=.54+.10*b+.13*fibers+.14*plankSeam-.06*rings
        diff=.58+.09*rings-.22*pore-.26*plankSeam+.07*fibers-.14*eye+.06*c
        return h,np.clip(rough,.36,.88),np.clip(diff,.18,.88)
    if kind=='kiln':
        # Song fired celadon roof tiles: pronounced cylindrical tongwa ribs, lapped eaves, glaze micro-wear.
        line=4*y+.022*c+.014*d
        edge=seam(line,.048)
        rim=seam(line-.062,.064)
        rib=.5+.5*np.cos(2*pi*(5*x+.028*f))
        flutes=seam(5*x+.034*b,.068)
        h=.020*rib+.010*flutes-.0095*edge+.0038*rim+.0021*f+.0008*e
        rough=.46+.18*f+.09*d+.16*edge-.08*rib
        diff=.54+.13*b+.10*e-.32*edge+.14*rim+.13*flutes
        return h,np.clip(rough,.28,.86),np.clip(diff,.18,.90)
    if kind=='schist':
        # Song axe-cut / hemp-fiber cliff foliation, crisp transverse joints and crystalline mineral grain.
        shift=3*y-x+.48*a+.16*b+.06*c
        bedding=seam(shift,.058)
        cut=seam(5*x+y+.30*f+.07*c,.040)*np.clip(.55+.82*b+.18*c,0,1)
        face=np.tanh(3.9*(f+.22*c))
        spall=noise(88,1.6)
        h=.021*face+.017*f-.0125*bedding-.0195*cut+.0026*d+.0018*e+.0012*spall
        rough=.74+.14*d-.09*face+.08*bedding
        diff=.55+.17*face+.11*d+.13*e-.28*bedding-.40*cut+.05*spall
        return h,np.clip(rough,.48,.96),np.clip(diff,.14,.92)
    if kind=='ramie':
        # Handwoven Song ramie/hemp cloth: alternating over-under basket weave with slubbed yarn variation.
        slubX=1.+.24*noise(18,.35)
        slubY=1.+.24*noise(18,2.8)
        warp=np.cos(2*pi*(x*36+.012*c))
        weft=np.cos(2*pi*(y*38+.012*b))
        nap=noise(92,.18)
        overUnder=.5*(warp*weft+0.78*np.cos(4*pi*x*36)-0.78*np.cos(4*pi*y*38))
        h=.0026*overUnder*slubX+.0014*warp*slubY+.0006*nap+.0011*e+.0018*f
        rough=.82+.08*nap+.06*c-.04*overUnder
        diff=.62+.14*overUnder+.12*nap+.08*e+.07*a
        return h,np.clip(rough,.64,.96),np.clip(diff,.26,.90)
    if kind=='bamboo':
        # True 3D herringbone interlaced split-bamboo mat weave (2-over-2 chevron strips + vascular fibers).
        col=np.floor(x*6)
        flip=np.where((col.astype(int)%2)==0,1.,-1.)
        uStrip=x*6.-col
        vDiag=y*6.+flip*x*6.
        stripEnv=np.sin(pi*np.clip(uStrip,0.,1.))**0.62
        diagFrac=np.mod(vDiag,1.)
        diagEnv=np.sin(pi*diagFrac)**0.68
        overMask=.5+.5*np.sin(2*pi*(vDiag*.5))
        grooveU=seam(x*6.,.055)
        grooveV=seam(vDiag,.058)
        fiber=noise(110,.14)
        culm=.0115*(stripEnv*diagEnv*(.62+.38*overMask))-.0072*grooveU-.0062*grooveV+.0016*fiber+.0014*f
        rough=.44+.16*grooveU+.14*grooveV+.12*c-.10*(stripEnv*diagEnv)
        diff=.60+.16*overMask*stripEnv+.08*fiber-.30*grooveU-.26*grooveV+.06*b
        return culm,np.clip(rough,.28,.88),np.clip(diff,.18,.92)
    if kind=='plaster':
        # Hand-troweled Song Jiangnan lime plaster: subtle plasterer trowel sweeps, mineral sand pitting, matte chalk.
        trowel=np.sin(2*pi*(1.5*x+2.0*y+.32*a+.14*b))*np.cos(2*pi*(x-1.5*y+.25*b))
        pit=np.maximum(0.,-e-.42)**1.8
        damp=np.clip(.5+.5*(a*.65+b*.35),0.,1.)
        h=.0034*trowel+.0026*f+.0012*c+.0008*d-.0048*pit
        rough=.83+.08*damp+.06*e-.04*trowel
        diff=.78+.07*trowel-.10*damp-.18*pit+.04*c
        return h,np.clip(rough,.72,.97),np.clip(diff,.45,.95)
    if kind=='water':
        # Multi-directional integer wave vectors preserving seamless tiling and natural organic glint.
        h=.0011*d+.0009*e
        for i,(kx,ky) in enumerate([(1,5),(-4,7),(3,11),(-2,16),(2,27),(5,49),(-11,43),(7,68),(-16,61)]):
            h+=.0056/(i+1)*np.sin(2*pi*(kx*x+ky*y+.32*f+.11*c)+i*1.3)
        return h,np.clip(.145+.058*d+.036*c,.08,.34),np.clip(.56+11*h+.10*e,.25,.92)
    raise ValueError(kind)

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
        passes[mode]=arr
        bpy.data.images.remove(img)
    for ob in [lo,hi]:bpy.data.objects.remove(ob,do_unlink=True)
    print('BAKED',kind,'elapsed',round(time.time()-start,2),flush=True)
    return (passes['NORMAL'].reshape(S,S,3),np.stack([passes[k][:,0] for k in ['AO','ROUGHNESS','DIFFUSE']],axis=1).reshape(S,S,3))

def publish(stem,pair):
    for suffix,arr in zip(['normal','ard'],pair):
        h,w=arr.shape[:2]
        im=buffer(stem+suffix,w) if h==w else bpy.data.images.new(stem+suffix,w,h,alpha=False,float_buffer=True)
        im.colorspace_settings.name='Non-Color'
        im.pixels.foreach_set(np.dstack((arr,np.ones((h,w)))).astype('f').ravel())
        im.update()
        save(im,out/(stem+'-'+suffix+'.webp'),'WEBP')
        bpy.data.images.remove(im)

atlas=np.empty((2,1056,1056,3),'f')
for idx,name in enumerate(['cedar','kiln','schist','ramie']):
    col,row=528*(idx%2),528*(idx//2)
    atlas[:,row:row+528,col:col+528]=np.pad(np.stack(bake(name)),((0,0),(8,8),(8,8),(0,0)),mode='wrap')
publish('riverbank',atlas)
craft=np.empty((2,528,1056,3),'f')
for idx,name in enumerate(['bamboo','plaster']):
    col=528*idx
    craft[:,:,col:col+528]=np.pad(np.stack(bake(name)),((0,0),(8,8),(8,8),(0,0)),mode='wrap')
publish('craft-weave',craft)
publish('capillary',bake('water'))
print('COMPLETED 28 CYCLES PASSES')
