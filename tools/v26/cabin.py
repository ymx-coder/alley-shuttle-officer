"""Refractor, steamer trunk and cartography desks. Blender 5, local Y up coordinates in metres."""
import sys, bpy, bmesh, math, numpy as np, random, struct, base64, json
from pathlib import Path
from mathutils import Vector as V, Matrix
from math import sin,cos,pi
from mathutils.bvhtree import BVHTree
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.file_preview_type='NONE'
sc=bpy.context.scene
out=Path(__file__).resolve().parents[2]/'src/assets/v26'
raw=Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else out
raw.mkdir(parents=True,exist_ok=True)
navy='20324a'; brass='ce9544'; gild='ffce72'; copper='915435'; black='182227'
oak='834831'; leather='612e20'; cream='efce8f'; paper='d4bb8b'; green='175348'; cyan='41c9ee'; red='902e24'
pts=[];faces=[];colors=[];packed=[];lights=[]
random.seed(218)
def geom(P,F,color):
    off=len(pts)
    pts.extend(P)
    colors.extend([color]*len(P))
    faces.extend([tuple(off+j for j in f) for f in F])
def box(x,y,z,w,h,d,c,r=.0,a=0):
    bm=bmesh.new()
    bmesh.ops.create_cube(bm,size=1)
    bmesh.ops.scale(bm,vec=V((w,h,d)),verts=list(bm.verts))
    if r>0:bmesh.ops.bevel(bm,geom=list(bm.edges),offset=min(r,min(w,h,d)*.43),segments=2,affect='EDGES')
    bm.verts.index_update()
    m=Matrix.Rotation(a,3,'Y')
    geom([m@v.co+V((x,y,z)) for v in bm.verts],[[v.index for v in f.verts] for f in bm.faces],c)
    bm.free()
def rod(A,B,r,c,r2=None,n=12):
    u,v=V(A),V(B)
    axis=(v-u).normalized();e=axis.orthogonal().normalized();f=axis.cross(e)
    ring=[cos(i*2*pi/n)*e+sin(i*2*pi/n)*f for i in range(n)]
    P=[u+r*k for k in ring]+[v+(r if r2 is None else r2)*k for k in ring]
    F=[(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
    geom(P,F+[tuple(range(n-1,-1,-1)),tuple(range(n,2*n))],c)
def cyl(x,y,z,r,h,c,r2=None,n=16):
    rod((x,y,z),(x,y+h,z),r,c,r2,n)
def globe(p,r,c,n=10):
    bm=bmesh.new()
    bmesh.ops.create_uvsphere(bm,u_segments=n,v_segments=max(4,n//2),radius=r)
    bm.verts.index_update()
    geom([V(p)+v.co for v in bm.verts],[[v.index for v in f.verts] for f in bm.faces],c)
    bm.free()
def book(x,y,z,c):
    box(x,y+.058,z,.72,.094,.52,paper)
    for h in [.009,.11]:box(x,y+h,z,.76,.018,.56,c)
    box(x,y+.06,z+.267,.76,.12,.033,c,.015)
    for dx in [-.28,-.235,.25]:box(x+dx,y+.06,z+.285,.016,.098,.006,brass)
    box(x,y+.06,z+.284,.218,.04,.006,gild)
def lamp(x,y,z):
    cyl(x,y,z,.24,.052,brass,.21)
    cyl(x,y+.052,z,.113,.08,leather,.065)
    cyl(x,y+.13,z,.028,.59,brass)
    cyl(x,y+.7,z,.122,.14,gild,.074)
    cyl(x,y+.73,z,.35,.413,'ffd797',.192,32)
    for r,h in [(.355,.72),(.195,1.14)]:cyl(x,y+h,z,r,.022,copper,n=32)
    for j in range(12):
        a=pi*j/6
        rod((x+.35*cos(a),y+.74,z+.35*sin(a)),(x+.192*cos(a),y+1.14,z+.192*sin(a)),.006,brass,None,4)
    globe((x,y+1.17,z),.04,brass)
    lights.append([len(packed),x,y+.88,z])
def publish(name,where,yaw):
    # Vertex-level occlusion computed in the actual Blender mesh.
    me=bpy.data.meshes.new(name)
    me.from_pydata([(p.x,-p.z,p.y) for p in pts],[],faces);me.update();me.calc_loop_triangles()
    ob=bpy.data.objects.new(name,me);sc.collection.objects.link(ob)
    x,y,z=where;ob.location=(x,-z,y);ob.rotation_euler.z=yaw
    tree=BVHTree.FromPolygons(pts,faces)
    rays=[V((cos(a*2.4),.41+(a%4)*.67,sin(a*2.4))).normalized() for a in range(12)]
    data=bytearray();shade=[];rgb=[]
    for p,c in zip(pts,colors):
        occ=0
        for v in rays:
            dist=tree.ray_cast(p+v*.006,v,.38)[3]
            if dist is not None:occ+=1-dist/.38
        k=1.-.42*occ/len(rays)
        emissive=1 if c in ['ffd797',cyan,'ff922d'] else 0
        metal=1 if c in [brass,copper,gild,black] else 0
        shade.append(k)
        pigment=[round(t*(k if not emissive else 1)) for t in bytes.fromhex(c)]
        rgb.extend([(v/255)**2.2 for v in pigment]+[1.])
        data.extend(struct.pack('<3h4B',*[round(f*1000) for f in p],*pigment,emissive*2+metal))
    col=me.color_attributes.new(name='Local light',type='FLOAT_COLOR',domain='POINT')
    col.data.foreach_set('color',np.array(rgb,dtype='f'))
    mat=bpy.data.materials.new(name);mat.use_nodes=True
    attr=mat.node_tree.nodes.new('ShaderNodeVertexColor');attr.layer_name='Local light'
    mat.node_tree.links.new(attr.outputs[0],mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'])
    me.materials.append(mat)
    for t in me.loop_triangles:data.extend(struct.pack('<3H',*t.vertices))
    print('CABIN',name,'vertices',len(pts),'triangles',len(me.loop_triangles),'AO range',min(shade),max(shade),flush=True)
    packed.append([name,where,yaw,len(pts),base64.b64encode(data).decode('ascii')])
    pts.clear();colors.clear();faces.clear()
# Refractor, cast alt-az fork, azimuth scale and sliding brass focuser.
for j in range(3):
    a=j*2*pi/3+.6
    def leg(r,h):return V((r*cos(a),h,r*sin(a)))
    cyl(.98*cos(a),0,.98*sin(a),.071,.085,black)
    for lo,hi,r,c in [(0,.045,.067,brass),(.045,.42,.049,copper),(.42,.48,.063,brass),(.48,.94,.073,oak),(.94,1,.09,brass)]:
        rod(leg(.98,.08).lerp(leg(.17,1.73),lo),leg(.98,.08).lerp(leg(.17,1.73),hi),r,c,n=8)
    rod(leg(0,.78),leg(.64,.78),.022,brass)
cyl(0,.74,0,.33,.048,navy)
cyl(0,1.67,0,.295,.083,brass)
cyl(0,1.75,0,.25,.098,black)
cyl(0,1.848,0,.26,.024,gild)
for j in range(24):
    a=pi*j/12
    cyl(.247*cos(a),1.77,.247*sin(a),.012,.044,cream,n=4)
axis=V((-.36,.34,-.88)).normalized();center=V((0,2.18,0));across=V((.88,0,-.36)).normalized()
for sign in [-1,1]:
    p=center+across*.228*sign
    rod(p-V((0,.34,0)),p,.055,copper)
    rod(center+across*.12*sign,center+across*.31*sign,.103,brass)
    rod(center+across*.31*sign,center+across*.34*sign,.065,navy)
for start,end,r,c in [(-1,-.91,.082,black),(-.91,-.68,.067,brass),(-.68,-.55,.112,black),(-.55,.84,.164,'213e45'),(.84,1.085,.195,brass),(1.085,1.092,.175,black),(1.092,1.095,.145,'174a60')]:
    rod(center+axis*start,center+axis*end,r,c,n=24)
for q in [-.56,-.505,-.11,.09,.67,.794,.836,1.06]:
    rod(center+axis*q,center+axis*(q+.035),.18 if q<.8 else .207,brass if q<.8 else gild,n=24)
for s in [.14,.54]:rod(center+axis*s,center+axis*s+V((0,.31,0)),.023,brass)
rod(center+axis*.065+V((0,.31,0)),center+axis*.63+V((0,.31,0)),.058,brass)
publish('01 | Field refractor',[3.92,-3.338,-2.43],.25)
# Fitted chart case, inset brass catches, stitched straps and rolled star charts.
for y,h,w,d,c in [(.35,.7,2.44,1.3,leather),(.715,.04,2.455,1.31,black),(.815,.164,2.45,1.31,'80432b')]:
    box(0,y,0,w,h,d,c,.042)
for sx in [-1,1]:
    for sz in [-1,1]:
        for yy in [.081,.803]:box(1.15*sx,yy,.589*sz,.157,.151,.154,brass,.03)
        box(.81*sx,.44,.654*sz,.144,.88,.02,navy)
        for y in [.15,.51,.826]:globe((sx*.81,y,.673*sz),.025,gild,6)
    box(sx*.81,.904,0,.145,.018,1.31,navy)
    box(.57*sx,.665,.674,.154,.23,.048,brass,.022)
    box(.57*sx,.66,.707,.09,.071,.022,black)
box(0,.49,.706,.57,.10,.087,brass,.037)
for i,c in enumerate([green,red,navy]):book(-.536+.025*i,.9+i*.12,.02*i,c)
for j in range(2):
    z=-.30+.215*j
    rod((.054,1,z),(.97,1,z),.101,paper,n=15)
    for x in [.26,.76]:rod((x,1,z),(x+.066,1,z),.107,copper)
cyl(.54,.897,.29,.163,.076,brass)
cyl(.54,.973,.29,.135,.014,navy)
for a in range(8):
    phi=a*pi*.25
    rod((.54,.989,.29),(.54+.127*cos(phi),.989,.29+.127*sin(phi)),.018,gild,.001,4)
publish('02 | Charts and logbooks',[-2.45,-3.338,-2.0],-.28)
# Slide-out writing surface, wood drawers, shaded lamp, a small armillary and folios.
for x in [-1.42,1.42]:
    for z in [-.50,.50]:box(x,.52,z,.137,1.04,.133,oak,.02)
box(0,.98,0,2.98,.27,1.14,leather,.03)
box(0,1.135,0,3.28,.125,1.39,oak,.054)
for x in [-.964,0,.964]:
    box(x,.97,.59,.912,.223,.044,'954a2d',.016)
    globe((x,.97,.648),.063,brass)
box(-.12,1.204,0,1.32,.013,.88,green)
box(-.10,1.219,0,.64,.014,.72,paper,.0,-.24)
for j in range(7):box(-.085,1.231,.16-j*.061,.34+.07*sin(j),.003,.009,copper)
rod((.14,1.247,.28),(.32,1.247,-.22),.021,navy)
lamp(-1.14,1.2,-.17)
for i,c in enumerate([red,navy,green]):book(.989,1.2+.12*i,.02*i,c)
cyl(1.01,1.56,0,.20,.049,brass)
cyl(1.01,1.609,0,.025,.385,brass)
globe((1.01,1.99,0),.218,'3e7681',16)
for angle in [0,1.23,2.1]:
    def arc(i):
        a=i*pi/14;return (1.01+.344*cos(a)*cos(angle),1.99+.344*sin(a),.344*cos(a)*sin(angle))
    for i in range(28):rod(arc(i),arc(i+1),.012,brass,n=4)
publish('03 | Navigation desk',[-9.46,-3.338,-7.41],.61)
# Utility trolley with a vacuum flask, cocoa tin, mugs, status lights and library.
for y in [.19,.87]:box(0,y,0,1.72,.081,.82,oak,.02)
for x in [-.79,.79]:
    for z in [-.34,.34]:
        cyl(x,.076,z,.033,.962,brass)
        globe((x,.08,z),.08,black,7)
    rod((x,1.04,-.34),(x,1.04,.34),.032,brass)
for i,c in enumerate([green,red,navy,oak]):book(-.31,.231+.12*i,.01,c)
for x,r,h,c in [(-.47,.15,.61,red),(-.093,.145,.31,navy),(.411,.153,.235,cream)]:
    cyl(x,.911,0,r,h,c)
    cyl(x,.911+h-.024,0,r+.012,.053,brass)
    cyl(x,.928,0,r+.012,.025,brass)
    if h>.4:cyl(x,.911+h,0,.111,.109,black)
    else:cyl(x,.941+h,0,r-.012,.004,leather)
    if h<.4:
        for i in range(9):
            def loop(j):return (x+r-.018+.089*sin(pi*j/9),.913+h*.5+.085*cos(pi*j/9),0)
            rod(loop(i),loop(i+1),.017,c,n=6)
publish('04 | Cocoa cart',[.33,-3.338,-3.35],-.18)
# A compact radio room at starboard. Twin phosphor dials, signal trace, illuminated keys.
for x in [-1.78,1.78]:
    box(x,.52,0,.63,1.04,1.36,navy,.06)
    for y in [.26,.74]:
        box(x,y,.693,.594,.427,.041,black,.016)
        box(x,y,.73,.345,.042,.095,brass,.013)
box(0,1.096,0,4.4,.11,1.65,oak,.044)
box(0,1.159,0,4.36,.025,1.59,green)
box(-.36,1.70,-.32,3.19,1.066,.721,black,.067)
box(-.36,1.70,.045,3.065,.944,.036,'263844')
for cx in [-1.5,-.79]:
    for z,r,c in [(.063,.31,brass),(.086,.271,black),(.11,.24,'184555')]:
        rod((cx,1.77,z),(cx,1.77,z+.028),r,c,n=24)
    for j in range(15):
        a=pi*(j/11-.14)
        rod((cx+.186*cos(a),1.77+.186*sin(a),.141),(cx+.223*cos(a),1.77+.223*sin(a),.141),.010,cyan if j<11 else 'ff922d',n=4)
    rod((cx,1.77,.155),(cx-.16*cos(cx*3),1.77+.132,.155),.017,gild,.004,5)
    globe((cx,1.77,.15),.045,brass,6)
box(.316,1.765,.082,1.28,.60,.05,brass,.016)
box(.316,1.765,.115,1.22,.55,.042,'063444')
def wave(i):return (-.25+.035*i,1.77+.17*sin(.67*i)*sin(.23*i),.144)
for j in range(32):rod(wave(j),wave(j+1),.013,cyan,n=4)
for j in range(14):
    x=-1.708+.21*j
    rod((x,1.348,.07),(x,1.348,.182),.068,brass if j%3==0 else black,n=8)
    box(x,1.36,.184,.015,.07,.004,cream)
for x in [-1.3,-.13]:
    box(x,1.212,.48,1.045,.078,.422,black,.024)
    for j in range(8):
        for i in range(3):
            box(x+.118*(j-3.5),1.267,.483+.119*(i-1),.099,.047,.081,('ff922d' if i==1 else cyan) if j%4==1 else navy)
lamp(1.66,1.172,-.27)
book(1.585,1.172,.41,red)
for y,r in [(1.25,.41),(1.301,.384)]:cyl(.874,y,.35,r*.45,.05,brass,n=16)
cyl(.874,1.17,.35,.192,.081,black)
for y,r,c in [(1.35,.118,navy),(1.497,.102,brass)]:cyl(.874,y,.35,r,.15,c,n=10)
publish('05 | Shortwave receiver',[10.31,-3.338,-6.19],-.73)
# Inlaid brass azimuth ring laid flush with the telescope platform.
for r,c,w in [(1.518,brass,.016),(1.414,copper,.008),(1.09,copper,.01)]:
    for j in range(76):
        def mark(k):return (r*cos(pi*k/38),.004,r*sin(pi*k/38))
        rod(mark(j),mark(j+1),w,c,n=4)
for j in range(72):
    a=pi*j/36
    def at(r):return (r*cos(a),.006,r*sin(a))
    rod(at(1.403),at(1.154 if j%9==0 else 1.251 if j%3==0 else 1.329),.021 if j%9==0 else .009,brass,.004,4)
publish('06 | Meridian inlay',[3.92,-3.338,-2.43],.25)
(out/'field-kit.js').write_text('// Blender export in local millimetres.\nexport default '+json.dumps(packed,separators=(',',':'))+';\n',encoding='utf8')
bpy.ops.wm.save_as_mainfile(filepath=str(raw/'observatory.blend'),compress=True)

