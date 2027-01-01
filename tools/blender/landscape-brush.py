"""blender -b --factory-startup -t 2 -P tools/blender/landscape-brush.py

Periodic dry brush on silk. RG = normal XY, B = mineral coverage,
A = dry pigment roughness. Keep these channels in linear space.
"""
from pathlib import Path
import bpy
import numpy as np

n = 384
rng = np.random.default_rng(1157)
y, x = np.indices((n,n))
tau = np.pi*2
grain = rng.normal(0,1,(n,n))
# Four independent bristles. The bristles fan out and skip over warp threads.
ink = np.zeros_like(grain)
for k in range(200):
    px, py = rng.integers(0,n,2)
    angle = rng.uniform(.45,1.28)
    ca, sa = np.cos(angle), np.sin(angle)
    length = rng.uniform(7,25)
    v, u = np.mgrid[-30:31,-30:31]
    a = (u*ca+v*sa)/length
    b = v*ca-u*sa + rng.uniform(-2,2)*a*a
    taper = np.clip(1-a*a,0,1)
    dab = np.zeros_like(a)
    for j in range(4):
        offset = (j-1.5)*rng.uniform(1.,2.)*(1-.38*a)
        dab += np.exp(-((b-offset)/rng.uniform(.42,1.1))**2)*rng.uniform(.4,1.)
    ix, iy = (u+px)%n, (v+py)%n
    ink[iy,ix] = np.maximum(ink[iy,ix],dab*taper)
warp = np.sin(tau*x/4)*np.cos(tau*y/8)
weft = np.sin(tau*y/4)*np.sin(tau*x/8)
height = .065*(warp+weft)+.16*ink+.035*grain
dx, dy = [(np.roll(height,1,k)-np.roll(height,-1,k)) for k in [1,0]]
scale = .5/np.sqrt(1+dx*dx+dy*dy)
pigment = ink*np.clip(.82+.28*grain-.16*warp,0,1)
rough = np.round(np.clip(.8+.14*ink+.04*(warp+weft)+.022*grain,0,1)*15)/15
data = np.stack((.5+dx*scale,.5+dy*scale,pigment,rough),axis=-1)
image = bpy.data.images.new('Silk relief',width=n,height=n,alpha=True)
image.colorspace_settings.name = 'Non-Color'
image.alpha_mode = 'CHANNEL_PACKED'
image.pixels.foreach_set(np.clip(data,0,1).astype('float32').ravel())
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
settings = scene.render.image_settings
settings.file_format, settings.color_mode, settings.quality = 'WEBP','RGBA',77
out = Path(__file__).resolve().parents[2]/'src/assets/landscape/dry-brush.webp'
image.save_render(str(out),scene=scene)
print(out.name, out.stat().st_size)
