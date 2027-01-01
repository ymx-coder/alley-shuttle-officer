"""Procedural galactic longitude/cross-band extinction field. No skybox photograph."""
import bpy, numpy as np, math
from pathlib import Path
from math import pi
bpy.ops.wm.read_factory_settings(use_empty=True)
W,H=3072,1024
rng=np.random.default_rng(7128)
y,x=np.mgrid[0:H,0:W].astype('f')
x=x/W;y=y/H
def noise(x,y,n,m):
    i=np.floor(x*n).astype('i');j=np.floor(y*m).astype('i')
    h=rng.standard_normal((m,n),dtype='f')
    a,b=x*n-i,y*m-j
    a=a*a*(3-2*a);b=b*b*(3-2*b)
    return ((1-a)*h[j%m,i%n]+a*h[j%m,(i+1)%n])*(1-b)+((1-a)*h[(j+1)%m,i%n]+a*h[(j+1)%m,(i+1)%n])*b
def f(x,y,n,m,l):
    return sum(noise(x,y,n*2**i,m*2**i)*.59**i for i in range(l))
warp=f(x,y,7,4,6)
u=x+.013*warp
v=y+.025*f(x,y,9,4,6)
a=f(u,v,12,5,8)
b=f(u-.011*a,v+.016*a,19,7,7)
c=f(u,v+.012*b,26,18,6)
r=y-.5+.019*warp+.018*np.sin(26*x)
extinct=np.clip(.56+.24*a+.15*b,0,1)
lane=np.exp(-((r+.016*b+.005*c+.015)/.047)**2)
lane2=np.exp(-((r-.064+.011*a)/.017)**2)
dust=np.clip(.93*lane+.36*lane2+.42*extinct**2,0,.99)
halo=np.exp(-(r/.21)**2)
core=np.exp(-(r/.087)**2)
wisps=np.clip(.67+.16*b+.2*c+.045*a,.12,1.72)
cold=halo*(.48+.19*a+.12*c)
warm=core*(1+.32*b)*(.82+.29*np.sin(17*x+1.4))
stars=rng.random((H,W))**13
intensity=(.38*halo+core)*stars*wisps
trans=1-dust
red=(34*cold+55*warm+intensity*64+12*np.maximum(0,b)*halo)*trans
green=(47*cold+47*warm+intensity*61+6*halo)*trans
blue=(86*cold+37*warm+intensity*63+9*halo)*trans
# Two low-density emission clouds around the knots. A separate billowing
# extinction field keeps the edges from following a straight gradient.
tendrils=f(u+.017*b,v-.025*a,35,14,6)
foam=np.exp(-np.abs(.6*b+.3*a+.25*tendrils)*3.3)
dust2=np.clip(1.-.66*dust-.11*np.maximum(tendrils,0),.08,1)
surround=np.exp(-np.square((r-.043*b)/.365))*dust2
turb=np.clip(.50+.31*c+.17*tendrils+.13*b,.0,1.7)
hii=np.exp(-np.square((x-.556)/.083)-np.square((r-.114+.039*c)/.163))*turb*surround
o3=np.exp(-np.square((x-.353)/.116)-np.square((r+.068+.03*a)/.23))*turb*surround
spine=np.exp(-np.square((r-.057*b)/.142))*foam*turb*dust2
red=red*1.16+89*hii+11*o3+56*spine+surround*(6+8*turb)
green=green*1.21+29*hii+57*o3+53*spine+surround*(9+11*turb)
blue=blue*1.09+34*hii+78*o3+39*spine+surround*(17+17*turb)
# Sparse young associations. Gaussian point spread with cool and warm secondaries.
for i in range(430):
    ix=int(rng.uniform(.02,.98)*W);iy=int(rng.uniform(.055,.945)*H)
    coreR=.44+float(rng.random())**4*1.65;lum=rng.uniform(70,286)
    yi,xi=np.ogrid[-30:31,-30:31]
    r2=(xi**2+yi**2)/coreR**2
    psf=lum*(np.exp(-r2*.72)+.255*np.exp(-r2*.095)+.053*np.exp(-r2*.0072))
    tint=(.69,.87,1.) if i%5 else (1.,.83,.58)
    for plane,k in zip([red,green,blue],tint):plane[iy-30:iy+31,ix-30:ix+31]+=k*psf
buf=np.stack((3+red,5+green,11+blue,np.full_like(x,255)),axis=-1)/255
img=bpy.data.images.new('Galaxy',W,H,alpha=False,float_buffer=True)
img.colorspace_settings.name='Non-Color'
img.pixels.foreach_set(buf.clip(0,1).astype('f').ravel());img.update()
sc=bpy.context.scene;sc.view_settings.view_transform='Raw'
sc.render.image_settings.file_format='WEBP';sc.render.image_settings.color_mode='RGB';sc.render.image_settings.quality=96
img.save_render(str(Path(__file__).resolve().parents[2]/'src/assets/v26/galaxy.webp'),scene=sc)
print('DENSITY FIELD',W,H,'percentiles',np.percentile(buf[:,:,:3],[1,50,95,99,99.99]))
