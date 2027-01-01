"""Boat inserts and observation-window machined trim. Blender 5.x, no downloads."""
import bpy, bmesh, numpy as np, sys, struct, math, random, base64, json
from mathutils import Vector as V
from math import pi, sin, cos, exp, sqrt
from pathlib import Path
root=Path(__file__).resolve().parents[2]
out=root/'src/assets/v26'
raw=Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else root/'bake-output'
for path in (out,raw):path.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
bpy.context.preferences.filepaths.file_preview_type='NONE'
sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.samples=32
sc.view_settings.view_transform='Raw'
sc.render.bake.use_pass_direct=False;sc.render.bake.use_pass_indirect=False
sc.render.bake.use_pass_color=True;sc.render.bake.margin=4
random.seed(649)
def col(c):
    return list(bytes.fromhex(c))
def linear(rgb):
    return [((v/255+.055)/1.055)**2.4 if v>10 else v/3294.6 for v in rgb]+[1]
# local xyz in Three.js, convert to Blender Z up on authoring
def to_b(p):return p[0],-p[2],p[1]
def to_t(p):return p[0],p[2],-p[1]
objects=[]
def part(name,points,faces,colors,uv,kind,weight):
    me=bpy.data.meshes.new(name)
    me.from_pydata([to_b(p) for p in points],[],faces);me.update()
    ob=bpy.data.objects.new(name,me);sc.collection.objects.link(ob)
    me.polygons.foreach_set('use_smooth',np.ones(len(faces),dtype=bool))
    layer=me.uv_layers.new(name='UVMap')
    for loop in me.loops:layer.data[loop.index].uv=uv[loop.vertex_index]
    color=me.color_attributes.new(name='Pigment',domain='POINT',type='FLOAT_COLOR')
    for i,c in enumerate(colors):color.data[i].color=linear(c)
    mat=bpy.data.materials.new(name);mat.use_nodes=True;me.materials.append(mat)
    tr=mat.node_tree
    a=tr.nodes.new('ShaderNodeVertexColor');a.layer_name='Pigment'
    bs=tr.nodes.get('Principled BSDF');bs.inputs['Roughness'].default_value=.72
    tr.links.new(a.outputs[0],bs.inputs['Base Color'])
    ob['matKind']=kind;ob['push']=weight
    objects.append((ob,uv,colors,kind,weight))
    return ob

# separate quadrilateral sweeps are joined within each material/weight batch
pts=[];polys=[];tints=[];st=[]
def grid(m,n,fn,flip=False,wrap=False):
    off=len(pts); step=m if wrap else m+1
    for j in range(n+1):
        for i in range(step):
            p,c,uv=fn(i/m,j/n)
            pts.append(V(p));tints.append(col(c) if isinstance(c,str) else c);st.append(uv)
            if j<n and i<m:
                k=off+j*step+i;l=off+j*step+(i+1)%step
                q=(k,l,l+step,k+step)
                polys.append(q[::-1] if flip else q)
def finish(name,k,w):
    global pts,polys,tints,st
    obj=part(name,pts,polys,tints,st,k,w)
    pts=[];polys=[];tints=[];st=[]
    return obj
def bead(c,r,tint,lon=7,lat=4):
    def sphere(u,v):
        a=u*2*pi;b=(v-.5)*(pi-.012)
        return V(c)+V((r[0]*sin(a)*cos(b),r[1]*sin(b),r[2]*cos(a)*cos(b))),tint,(u,v)
    grid(lon,lat,sphere,wrap=True)
def twig(path,radii,c,steps=4):
    path=list(map(V,path));frames=[]
    for j,p in enumerate(path):
        axis=(path[min(j+1,len(path)-1)]-path[max(0,j-1)]).normalized()
        if j==0:side=axis.orthogonal().normalized()
        else:side=(side-axis*axis.dot(side)).normalized()
        frames.append((side,axis.cross(side)))
    def branch(u,v):
        j=round(v*(len(path)-1));e,f=frames[j]
        return path[j]+(e*cos(u*2*pi)+f*sin(u*2*pi))*radii[j],c,(u,v)
    grid(steps,len(path)-1,branch,wrap=True)

# Coordinates about head center in millimetres. A continuous surface from chin to scalp.
profile=[(-97,10,26,28),(-90,29,49,47),(-80,43,57,54),(-67,53,58,60),
 (-56,56,61,66),(-46,59,62,69),(-37,62,61,70),(-31,64,60,71),
 (-25,66,59,72),(-19,68,58,72),(-10,69,58,72),(-2,68,57,72),
 (5,67,56,73),(11,66,57,73),(18,67,61,74),(28,68,62,73),
 (39,68,62,71),(52,66,61,70),(67,60,56,64),(81,48,46,51),(90,29,27,36),(95,3,3,3)]
def gauss(x,y,a,b):return exp(-(x/a)**2-(y/b)**2)
# More samples around the eyes, cheeks and lips. The eyelids, creases and
# superciliary arches follow the same facial surface as the principal mesh.
hs=np.array([row[0] for row in profile])
def dimensions(y):
    k=max(0,min(len(hs)-2,int(np.searchsorted(hs,y))-1))
    f=(y-hs[k])/(hs[k+1]-hs[k])
    a,b,c,d=[np.array(profile[max(0,min(len(hs)-1,k+j))][1:]) for j in [-1,0,1,2]]
    return b+.5*f*(c-a+f*(2*a-5*b+4*c-d+f*(-a+3*b-3*c+d)))
def plane(x,h):
    ax=abs(x)
    cheek=gauss(ax-38,h+16,21,18)
    socket=gauss(ax-28,h-5,16,11)
    naso=gauss(ax-(17-.29*(h+28)),h+44,3,15)
    saddle=gauss(ax-9,h+1,3.6,13)
    brow=gauss(ax-25,h-16-.1*(ax-25),18,7)
    lower=gauss(ax-31,h+5-.003*(ax-28)**2,16,1.8)
    nose=18*gauss(x,h+9,8.8,26)+14*gauss(x,h+23,11.3,8)+11*gauss(ax-12,h+28,6.5,6)
    lip=gauss(x,h+48,21,5)
    z=nose+6*cheek-5.1*socket+4.2*brow-2.75*naso-saddle-1.1*lower
    z+=4*lip+4*gauss(x,h+74,19,10)+2*gauss(ax-6,h+37,3,8)
    z+=2*gauss(ax-29,h+.3,14,2.7)
    # Orbital folds curl into the temple. Brow furrows follow the arch,
    # retaining volume in the cheeks and lower lip.
    furrow=sum(gauss(ax-44,h-5-k*(ax-42)*.26-1.4*k,10,1.14) for k in (-1,0,1))
    smile=gauss(ax-(20-.32*(h+39)),h+45,1.55,12)
    forehead=sum(gauss(x,h-30-7*i-.002*x*x-.9*sin(.15*x+i),39,1.18) for i in range(3))
    tail=gauss(ax-36,h+10-.009*(ax-30)**2,15,1.4)
    z-=.92*furrow+.78*smile+.62*forehead+.6*tail
    z+=1.1*gauss(x,h+53,17,3.2)
    skin=np.array([163.,111.,82.])
    skin-=np.array([33.,26.,20.])*(furrow+.93*smile+.51*forehead+.77*tail)
    skin-=np.array([18.,13.,10.])*gauss(ax-15,h+68,26,11)
    skin+=np.array([11.,-5.,-6.])*gauss(x,h+51,21,4.4)
    skin+=np.array([15.,1.,.4])*(cheek+gauss(x,h+26,16,13))
    skin-=np.array([33.,24.,16.])*(.9*socket+1.02*naso+.48*lower+.64*saddle)
    skin-=np.array([24.,16.,12.])*gauss(ax-25,h+55,16,23)
    skin+=np.array([6.,5.,3.])*sin(.2*x+.15*h)*gauss(x,h,61,94)
    return z,list(map(int,np.clip(skin,0,255)))
def faceZ(x,h):
    w,f,b=dimensions(h)
    return f*sqrt(max(0.,1-(x/w)**2))+plane(x,h)[0]
def face(u,v):
    h=float(np.interp(v*(len(profile)-1),np.arange(len(profile)),hs))
    w,f,b=dimensions(h); t=2*pi*(u-.5); a=t-.62*sin(t)
    x=w*sin(a); z=cos(a)*(f if cos(a)>0 else b)
    dz,skin=plane(x,h)
    if cos(a)>0:z+=dz
    return (x,h,z),skin,(.01+.98*u,.01+.98*v)
grid(78,42,face)
head=finish('H01 | cheeks, nasal bridge and jaw',7,.9)
for s in [-1,1]:
    bead((s*66,-13,-3),(10,21,11),'995839',8,5)
    bead((s*70,-10,5),(4,12,5),'653623')
    def eyeXY(d):return s*(29+14*d),4.1+1.18*d+.34*s
    def lid(u,v):
        d=u*2-1;x,y=eyeXY(d)
        h=y+(v-.52)*5.8*(1-d*d)
        return (x,h,faceZ(x,h)+.48+1.65*(1-d*d)*sin(pi*v)),'9d7c64',(u,v)
    grid(20,6,lid,flip=s<0)
    x,h=eyeXY(-.035)
    for rad,ink,dz in [(3.45,'2c2119',2.45),(2.35,'432d1c',2.75),(1.72,'120f0d',3.05),(.72,'fff0cc',3.40)]:
        def eye(u,v):
            t=u*2*pi
            dx=x+cos(t)*v*rad-(.88 if rad<1 else 0)
            dy=h+sin(t)*v*rad*.74+(.60 if rad<1 else 0)
            return (dx,dy,faceZ(dx,dy)+dz),ink,(u,v)
        grid(20,1,eye,True,True)
    for y,r,ink,rise in [(0.1,.86,'533124',2.95),(3.6,.48,'794732',3.25),(0,.52,'8c5841',-3.0),(-4.6,.38,'844c38',-3.2)]:
        path=[]
        for i in range(10):
            d=i*2/9-1;x,h=eyeXY(d);h+=y+(1-d*d)*rise
            path.append((x,h,faceZ(x,h)+.76))
        twig(path,[.10]+[r]*8+[.12],ink,4)
    for k in range(12):
        path=[]
        for i in range(7):
            f=i/6;x=s*(10+38*f+random.uniform(-1.3,1.3))
            y=13+.43*k+4.8*sin(pi*f)+1.6*f+random.uniform(-.52,.52)
            path.append((x,y,faceZ(x,y)+1.+random.random()))
        twig(path,[.36,.79,.94,.73,.55,.28,.08],random.choice(['554535','403329','776956','89816b']),3)
    for shift in [-4,-1,3]:
        path=[]
        for x in [41,45,50,54]:
            y=5+shift*(x-37)*.18;path.append((s*x,y,faceZ(x,y)+.28))
        twig(path,[.1,.34,.29,.064],'996146',3)
    # Alar wings with shaded nostril openings.
    path=[]
    for x in [5,8,10,12,14]:
        y=-30.35+.96*sin((x-5)*.35);path.append((s*x,y,faceZ(x,y)+.61))
    twig(path,[.25,1.29,1.69,.97,.1],'4b241a',5)
    for dy,r,ink in [(.7,1.8,'90452e'),(-1.7,1.85,'a45b41'),(-.52,.64,'482419')]:
        path=[]
        for x in [0,5,10,16,21,23]:
            y=-47+dy-1.77*(x/23)**2
            path.append((s*x,y,faceZ(x,y)+(2.75 if r<1 else 1.25)))
        twig(path,[r,r,r,r*.77,r*.48,.12],ink,4)
    twig([(s*57,44,29),(s*63,17,17),(s*63,-14,17),(s*56,-47,24)],[12,9,7,1.3],'46423b',6)
    for j in range(14):
        path=[]
        for i in range(6):
            f=i/5;x=s*(1+j*.80+f*(26+random.uniform(1.5,4.2)))
            y=-35.5-.52*j-18*f*f-3.5*sin(pi*f)+.45*random.random()
            path.append((x,y,faceZ(x,y)+2.9+2.6*sin(pi*f)+random.uniform(-.45,.45)))
        twig(path,[.48,1.42,1.28,.98,.54,.05],random.choice(['7b7060','cfc7b3','a69f8d','8c8678']),3)
# Flowing curved beard locks with dark shaded undercoat and smooth fine tapering outer strands.
for i in range(152):
    outer=i>=76
    idx=i-76 if outer else i
    a=(idx/75-.5)*2.86;v=abs(sin(a));x=55*sin(a)
    length=random.uniform(54,88)*(1-.52*v)+4*sin(6*a)
    y=-59+31*v*v
    z=faceZ(x,y)+.05
    off=2.8 if outer else .35
    segs=8 if outer else 6
    path=[]
    for j in range(segs):
        f=j/(segs-1)
        breeze=-9.5*(f**1.65)+2.2*sin(f*4.2+a*2.4)
        droop=sin(f*3.1)*3.2+f*8.5-3.2*(f**2.2)
        path.append((x*(1-.40*f)+breeze+(0.9+1.1*f)*sin(i*.35+4.2*f),y-length*f,
            z+off+droop+1.4*sin(i*.19+6*f)+random.uniform(-.85,.85)))
    radii=[1.35,2.55,2.68,2.22,1.42,.05] if not outer else [.36,1.15,1.18,.98,.76,.52,.28,.04]
    twig(path,radii,random.choice(['bcb59f','aba595','ddd4be','868176'] if outer else ['575046','878072','6f6a5f']),4 if outer else 3)
# Padded bamboo head band fits the inside of the woven roof and the temples.
def band(u,v):
    a=u*2*pi
    r=74+2*sin(38*v)
    return (r*sin(a),30+v*77+6*cos(2*a),r*cos(a)-6),'413831' if v<.45 else '645039',(u,v)
grid(26,4,band,wrap=True)
for j in range(38):
    a=j*2*pi/38
    twig([((73+delta)*sin(a),y,(73+delta)*cos(a)-6) for y,delta in [(43,1),(60,2),(97,-2)]],
        [2.6,3,2],'645a4d' if j%3 else '867565',3)
finish('H02 | eyebrows, eyelids, ears, silver whiskers',8,.9)
# four-ribbed woven hat with 28 radial reeds, raised rim, retaining lanyards
def brim(a,r):
    return V((r*sin(a),133-91*(r/286)**.88+.034*r*cos(a)+.012*r*sin(3*a)+.008*r*sin(7*a),r*cos(a)-7))
def straw(u,v):
    p=brim(u*2*pi,3+283*v)
    return p,'ba884c',((p.x+300)/245,(p.z+300)/245)
grid(48,8,straw,True)
for i in range(18):
    twig([brim(i*pi/9,r)+V((0,1,0)) for r in (17,96,196,283)],[1.3,1.8,1.7,1.4],'997035',3)
for r,thick,ink in [(285,5,'69451f'),(275,2,'e1bb77'),(55,2,'8e6937')]:
    twig([brim(i*pi/20,r) for i in range(41)],[thick]*41,ink,4)
bead((0,133,-7),(14,4,14),'604320',8,4)
for j in range(8):
    r=45+j*32
    twig([brim(i*pi/24,r)+V((0,1.,0)) for i in range(49)],[.93]*49,'81592c' if j%2 else 'b99253',3)
for s in [-1,1]:
    twig([(s*79,100,-9),(s*77,-23,1),(s*37,-98,14),(0,-113,23)],[2.5]*4,'523c2a')
finish('H03 | bamboo rain hat',9,.9)
# Bake cheek colour and actual occlusion against the hat, ear and beard meshes.
bpy.ops.object.select_all(action='DESELECT')
head.select_set(True);bpy.context.view_layer.objects.active=head
tree=head.active_material.node_tree
tex=tree.nodes.new('ShaderNodeTexImage');tree.nodes.active=tex
sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGB'
bufs=[]
for mode in ['DIFFUSE','AO']:
    im=bpy.data.images.new('skin-'+mode,1024,1024,alpha=False,float_buffer=True)
    im.colorspace_settings.name='Non-Color';tex.image=im
    assert 'FINISHED' in bpy.ops.object.bake(type=mode)
    a=np.empty(1024*1024*4,'f');im.pixels.foreach_get(a);a=a.reshape((-1,4))
    print('CYCLES Boatman',mode,'sigma',a[:,:3].std(0),flush=True)
    assert a[:,0].std()>.01
    im.save_render(str(raw/('face-'+mode.lower()+'.png')),scene=sc)
    bufs.append(a)
a=bufs[0].copy();a[:,:3]*=.24+.76*bufs[1][:,:3];a[:,:3]=np.power(a[:,:3].clip(0,1),1/2.2)
im=bpy.data.images.new('face',1024,1024,alpha=False,float_buffer=True);im.colorspace_settings.name='Non-Color'
im.pixels.foreach_set(a.ravel());im.update()
sc.render.image_settings.file_format='WEBP';sc.render.image_settings.quality=97
im.save_render(str(out/'face.webp'),scene=sc)
# Hands expressed in the same local millimetre coordinates as the head
F=V((-.52,0,.854166)).normalized();R=V((F.z,0,-F.x));U=V((0,1,0))
def local(dx,dy,dz):
    d=V((dx,dy,dz))*1150
    return V((d.dot(R),d.y,d.dot(F)))
high=local(.43-.592,.900-.964,.27-.078)
low=local(.79-.592,.530-.964,.355-.078)
shaft=(low-high).normalized()
for j,(c,weight) in enumerate([(high,.94),(low,.68)]):
    a=V((0,0,1));a=(a-shaft*shaft.dot(a)).normalized()
    b=shaft.cross(a)
    if j==0:b=-b
    # Back of hand, sculpted knuckle phalanges and hooked thumb wrapping the bamboo shaft.
    def grip(t,h,r):return c+shaft*h+(a*cos(t)+b*sin(t))*r
    rad=25 if j==0 else 26.5
    twig([grip(t,0,rad+8) for t in [-3.12,-2.72,-2.30,-1.92,-1.62]],[14.5,23.5,27.5,24.5,18.2],'b37651',10)
    for k in range(4):
        h=(k-1.5)*18.4
        aEnd=1.44-abs(k-1.28)*.15-.16*(k==3)
        angles=np.linspace(-1.82,aEnd,14).tolist()
        baseScale=1.-.088*(k==3)
        # Smooth anatomical phalanx profile with subtle knuckle swell (zero glued dark crease twigs).
        def finger_r(t, idx):
            u=idx/13.
            taper=10.3*(1.-.19*u) if idx<13 else 1.15
            knuckle=.68*exp(-((t+1.16)/.24)**2)+.55*exp(-((t+.45)/.22)**2)+.42*exp(-((t-.44)/.22)**2)
            crease=-.38*exp(-((t+1.16)/.08)**2)-.32*exp(-((t+.45)/.08)**2)-.24*exp(-((t-.44)/.08)**2)
            return max(1.0,(taper+knuckle+crease)*baseScale)
        chain=[grip(t,h+sin(2*t+k)*1.4+(k-1.5)*.88*t,rad+8.4+.72*cos(t*7.5)+1.0*(k==1)) for t in angles]
        widths=[finger_r(t,idx) for idx,t in enumerate(angles)]
        # Smooth shaded finger mesh with anatomical dorsal/crease/interdigital skin variation
        frames=[]
        for idx,p in enumerate(chain):
            ax=(chain[min(idx+1,len(chain)-1)]-chain[max(0,idx-1)]).normalized()
            sd=ax.orthogonal().normalized() if idx==0 else (sd-ax*ax.dot(sd)).normalized()
            frames.append((sd,ax.cross(sd)))
        baseSkin=np.array([170.,111.,79.] if k%2==0 else [166.,108.,77.])
        def finger_surf(u,v):
            idx=round(v*(len(chain)-1));t=angles[idx];e,f=frames[idx]
            ang=u*2*pi
            pt=chain[idx]+(e*cos(ang)+f*sin(ang))*widths[idx]
            knDim=exp(-((t+1.16)/.09)**2)*.10+exp(-((t+.45)/.09)**2)*.09+exp(-((t-.44)/.09)**2)*.07
            knLit=exp(-((t+1.16)/.26)**2)*.05+exp(-((t+.45)/.24)**2)*.04
            colArr=baseSkin*(1.-knDim+knLit-.05*(1.-cos(ang)*.5-.5))
            return pt,list(map(int,np.clip(colArr,0,255))),(u,v)
        grid(8,len(chain)-1,finger_surf,wrap=True)
        # Flush curved rose-tan fingernail nestled into distal dorsal fingertip
        def nail(u,v):
            ang=2*pi*u
            return grip(.84+.21*v*cos(ang),h+(k-1.5)*.85+v*5.2*sin(ang),rad+16.3-1.45*v*v),'be876c',(u,v)
        grid(10,2,nail,True,True)
    twig([grip(t,h,r) for t,h,r in [(3.05,-13,34.5),(2.55,-21,34.5),(1.95,-29,34.8),(1.32,-28,39.5),(.86,-22,42.0),(.56,-17,42.5)]],
        [15.8,14.2,13.0,11.6,8.8,3.6],'a86c4a',8)
    finish('Grip '+str(j+1),8,weight)

def emit(name):
    # indexed mesh: 3x int16 position (.1 mm), 2x int16 UV, RGB, material, rig
    data=bytearray();ids=[];n=0
    for ob,uv,colors,kind,w in objects:
        me=ob.data;me.calc_loop_triangles()
        print(ob.name,len(me.vertices),'verts',len(me.loop_triangles),'triangles')
        for i,p in enumerate(me.vertices):
            xyz=[round(t*10) for t in to_t(p.co)]
            data.extend(struct.pack('<5h5B',*xyz,*(round(t*4096) for t in uv[i]),*colors[i],kind,round(w*100)))
        for tri in me.loop_triangles:ids.extend(n+t for t in tri.vertices)
        n+=len(me.vertices)
    data.extend(struct.pack('<%dH'%len(ids),*ids))
    payload=base64.b64encode(data).decode()
    (out/(name+'.js')).write_text('// Generated by tools/v26/models.py. Millimetres, Y up.\nexport default ['+str(n)+',\n"'+payload+'"];\n')
    print('WEB',name,n,'verts',len(ids)//3,'tris',len(data),'bytes',flush=True)
emit('boatman')
for ob,*_ in objects:ob.scale=(.001,)*3
objects.clear()
# Chamfered window pressure plate. Fasteners use a washer, torqued hex cap and central recess.
def chamfer(w,h,d):
    return [(-w+d,-h),(w-d,-h),(w,-h+d),(w,h-d),(w-d,h),(-w+d,h),(-w,h-d),(-w,-h+d)]
def extrude(rings,c):
    off=len(pts);m=len(rings[0][0])
    for j,(ring,z) in enumerate(rings):
        for i,(x,y) in enumerate(ring):
            pts.append((x,y,z));st.append((x/640+.5,y/1380+.5));tints.append(col(c))
            if j:
                k=off+j*m+i;l=off+j*m+(i+1)%m
                polys.append((k-m,l-m,l,k))
    polys.append(tuple(range(off+(len(rings)-1)*m,off+len(rings)*m)))
extrude([(chamfer(405,772,70),-10),(chamfer(405,772,70),21),(chamfer(380,747,64),46)],'97836b')
extrude([(chamfer(282,542,58),44),(chamfer(251,511,52),59)],'39454a')
extrude([(chamfer(224,482,48),56),(chamfer(206,464,42),69)],'aa926d')
for sx in [-1,1]:
    for sy in [-1,1]:
        def disc(r,n):
            return [(sx*285+r*cos(i*2*pi/n),sy*627+r*sin(i*2*pi/n)) for i in range(n)]
        extrude([(disc(71,10),44),(disc(71,10),55),(disc(63,10),63)],'453c34')
        extrude([(disc(47,6),61),(disc(47,6),83),(disc(40,6),91)],'decb9d')
        extrude([(disc(18,6),90),(disc(18,6),93)],'322f29')
plate=finish('Cabin | forged sill and four sockets',0,0)
plate.location.x=.95;plate.scale=(.001,)*3
emit('pressure-plate')
sc.render.image_settings.file_format='PNG'
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(raw/'craft.blend'),compress=True)
print('MODELS COMPLETE')
