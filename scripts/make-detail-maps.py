"""Deterministic tiling PBR maps. 512², periodic height derivatives; no generated
stock art. Color maps are sRGB, normal/roughness linear at load time."""
from pathlib import Path
import numpy as np
from scipy.ndimage import gaussian_filter
from PIL import Image
p=Path(__file__).resolve().parents[1]/'src/assets';N=512
rng=np.random.default_rng(20261222)
y,x=np.mgrid[0:N,0:N]
def noise(sigma):
 a=gaussian_filter(rng.normal(size=(N,N)),sigma,mode='wrap');return a/(a.std()+1e-6)
def save(name,a):
 Image.fromarray(np.uint8(np.clip(a,0,255))).save(p/name,optimize=True)
def normal(name,h,strength):
 dx=(np.roll(h,-1,axis=1)-np.roll(h,1,axis=1))*strength
 dy=(np.roll(h,-1,axis=0)-np.roll(h,1,axis=0))*strength
 v=np.stack((-dx,dy,np.ones_like(h)),axis=-1);v/=np.linalg.norm(v,axis=-1,keepdims=True)
 save(name,(v*.5+.5)*255)
# Fine granular snow: irregular compact crystals and subtle tonality.
crystals=np.maximum(noise(.56),-.8); broad=noise(8); specks=noise(1.5)
snow=236+7*crystals+5*broad+2*specks
save('detail-snow-color.png',np.stack((snow*.98,snow,snow*1.015),axis=-1))
save('detail-snow-rough.png',220+13*crystals+9*broad)
# Aerospace brushed plating: anisotropic scratches, stains and subtly
# recessed panel joints; repeated tile has no hard image border.
brush=noise((.42,10)); patches=noise(14); scratch=np.maximum(0,noise((.5,20))-1.3)
edge=np.minimum.reduce([x,N-1-x,y,N-1-y])
joint=np.exp(-edge**2/6);bevel=np.exp(-(edge-4)**2/8)
bolt=np.zeros((N,N))
for bx in [22,N-23]:
 for by in [22,N-23]:
  rr=np.hypot(x-bx,y-by);bolt+=np.exp(-rr**2/34)*.65
metal=183+4*brush+12*patches+7*scratch-48*joint+13*bevel+18*bolt
save('detail-metal-color.png',np.stack((metal,metal*.99,metal*.965),axis=-1))
normal('detail-metal-normal.png',brush*.023+patches*.07-joint*.9+bevel*.18+bolt*.25,.85)
save('detail-metal-rough.png',154+14*brush+19*patches+23*joint-13*scratch)
# Embossed gift paper, small offset repeating diamonds with tactile fibers.
u=(x+y)%64;v=(x-y)%64
diamond=np.exp(-(np.minimum(u,64-u)-18)**2/2.8)*np.exp(-(np.minimum(v,64-v)-18)**2/2.8)
grain=noise(.8);paper=224+17*diamond+6*grain+4*noise(7)
save('detail-paper-color.png',paper)
normal('detail-paper-normal.png',diamond*.25+grain*.034,.7)
# Fine woven textile with warp/weft and non-repeating freckles.
weave=np.sin(x*np.pi/3.2)*np.cos(y*np.pi/3.2)+.35*noise(.6)
normal('detail-weave-normal.png',weave,.075)
save('detail-weave-rough.png',224+9*weave+6*noise(7))
