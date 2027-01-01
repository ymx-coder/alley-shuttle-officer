"""blender -b --factory-startup -t 2 -P tools/blender/polar.py

Bake seamless cedar, glazed barrel tiles and lake ice in Blender's image
datablocks. The lower image row corresponds to THREE's v=0. Ice uses
packed RG slopes, B subsurface fissures and A hoarfrost.
"""
from pathlib import Path

import bpy
import numpy as np
from mathutils import noise

OUT = Path(__file__).resolve().parents[2] / 'src/assets'
SCENE = bpy.context.scene
SCENE.view_settings.view_transform = 'Raw'
SCENE.render.image_settings.file_format = 'WEBP'
SIZE = 512
rng = np.random.default_rng(820)
y, x = (np.indices((SIZE, SIZE)) + .5) / SIZE
tau = np.pi * 2


def bake(name, *channels, quality=83):
    out = OUT / f'polar-{name}.webp'
    data = np.stack(channels, axis=-1)
    rgba = np.ones((SIZE, SIZE, 4), dtype=np.float32)
    rgba[:, :, :3 if len(channels) == 1 else len(channels)] = np.clip(data, 0, 1)
    image = bpy.data.images.new(name, width=SIZE, height=SIZE, alpha=len(channels) == 4)
    image.colorspace_settings.name = 'Non-Color'
    image.alpha_mode = 'CHANNEL_PACKED'
    image.pixels.foreach_set(rgba.ravel())
    SCENE.render.image_settings.color_mode = 'RGBA' if len(channels) == 4 else 'RGB'
    SCENE.render.image_settings.quality = quality
    image.save_render(filepath=str(out), scene=SCENE)
    bpy.data.images.remove(image)
    print(name, out.stat().st_size)


def smooth(lo, hi, field):
    t = np.clip((field-lo)/(hi-lo), 0, 1)
    return t*t*(3-2*t)


def cloud(freq, rows=None, u=x, v=y):
    rows = rows or freq
    table = rng.uniform(-1, 1, (rows, freq))
    i, j = np.floor(u*freq).astype(int), np.floor(v*rows).astype(int)
    fx = smooth(0, 1, u*freq-i)
    fy = smooth(0, 1, v*rows-j)

    def along(k):
        return (1-fx)*table[k % rows, i % freq]+fx*table[k % rows, (i+1) % freq]

    return (1-fy)*along(j) + fy*along(j+1)


def normal(height, depth):
    dx, dy = [(np.roll(height, 1, axis)-np.roll(height, -1, axis))*depth for axis in (1, 0)]
    k = .5 / np.sqrt(1 + dx*dx + dy*dy)
    return .5 + dx*k, .5 + dy*k, .5 + k


# Annual rings curve around knots. Domain warping occurs before the finer pores.
v = y + .014*cloud(3, 4) + .003*cloud(6, 24)
knots = 0
for cx, cy, r in ((.28, .67, .033), (.8, .37, .026), (.46, .17, .012)):
    dist = np.hypot((x-cx)*.43, y-cy)/r
    v += np.exp(-dist*dist*.44)*(cy-y)*.92
    knots += np.exp(-dist*dist)*(.8+.2*np.cos(dist*13))
rings = np.sin(tau*(v*42+.23*cloud(3, 18, v=v)))
fibres = cloud(10, 185, v=v)
late = np.maximum(rings, 0)**3
cedar = .43 + .065*cloud(2, 17, v=v) - .105*late + .067*fibres - .28*knots
bake('cedar', cedar, cedar*.61, cedar*.35)
bake('cedar-normal', *normal(cedar, 1.6), quality=89)
bake('cedar-rough', .8 + .1*late + .046*fibres + .066*knots)

# Each run of eight tiles shares the same pitch with the modeled eave end caps.
row = y*4 % 1
arch = np.sin((x*8 % 1)*np.pi)**.75
glaze = cloud(8, 4) + .3*cloud(44)
lip = smooth(.0, .045, row)*(1-smooth(.93, 1, row))
height = (.13 + arch*.7)*(.63+.37*lip) + .012*glaze
slate = .13 + arch*.24 + glaze*.035 + .068*lip
bake('pantile', slate*.91, slate, slate*1.08)
bake('pantile-normal', *normal(height, 2.6))
bake('pantile-rough', .89-.24*arch+.046*glaze)
snow = .45 + .22*cloud(8, 5) + .064*cloud(35) + .19*(1-arch)
snow += .46*smooth(.66, .98, y) + .28*(1-smooth(.21, .54, y))
bake('eave-snow', smooth(.36, .64, snow))

# Subsurface fractures use the gap between Blender Voronoi F1 and F2.
u = x + .012*cloud(19) + .004*cloud(63)
v = y + .024*cloud(16)
def fissure(a, b):
    distances, _ = noise.voronoi((a*4, b*6, 1.2))
    return distances[1] - distances[0]


gap = np.fromiter((fissure(a, b) for a,b in zip(u.ravel(), v.ravel())),
                  dtype=np.float32, count=u.size).reshape(u.shape)
fracture = (1-smooth(0, .03, gap))*(.67+.32*cloud(8))
frost = smooth(-.12, .78, cloud(7)+.35*cloud(34)+.23*cloud(142))
slopes = normal(cloud(17)+.18*cloud(64)+.12*cloud(132)-.24*fracture, .94)
bake('lake-ice', *slopes[:2], fracture, .13+.73*frost, quality=86)
