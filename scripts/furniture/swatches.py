"""Generate periodic, metre-scaled fabric, cane, leather and joinery PBR tiles."""
from pathlib import Path
import numpy as np
from numpy import sin, cos, pi
from PIL import Image

out = Path('dist/atelier')
out.mkdir(exist_ok=True, parents=True)
N = 512
y, x = np.mgrid[:N, :N] / N
rng = np.random.default_rng(9009)


def noise(w, h):
    # Periodic bicubic upsampling, including across the edges.
    field = rng.standard_normal((h, w)).astype('f')
    return np.asarray(Image.fromarray(np.tile(field, (3, 3))).resize(
        (3*N, 3*N), Image.Resampling.BICUBIC))[N:2*N, N:2*N]


def tile(name, height, brightness, rough, strength):
    def save(channel, data):
        pixels = np.uint8(np.clip(data * 255 + .5, 0, 255))
        Image.fromarray(pixels).save(out / f'{name}-{channel}.jpg', quality=90, subsampling=0)
    gx, gy = [(np.roll(height, 1, i) - np.roll(height, -1, i)) * strength for i in [1, 0]]
    normal = np.stack([gx, -gy, np.ones_like(x)], axis=2)
    save('normal', .5 + .5 * normal / np.linalg.norm(normal, axis=2, keepdims=True))
    save('color', brightness)
    r = np.clip(rough - .038 * height, rough-.072, rough+.072)
    save('rough', np.stack([np.ones_like(x), r, np.zeros_like(x)], 2))


fine = noise(512, 512)
fibre = noise(32, 18)
for name, pitch in [('flax', 86), ('silk', 124), ('chenille', 54), ('cane', 16)]:
    a = (x*pitch+.041*noise(13, 12))*pi
    b = (y*pitch+.046*noise(12, 14))*pi
    cross = sin(a)*sin(b)
    warp = abs(sin(a))**.62
    weft = abs(sin(b))**.62
    h = np.where(cross > 0, warp, weft) + .18*cross
    if name == 'cane':
        h += .35*abs(cross) - 1.3*np.maximum(0, 1-2.4*(warp+weft))
        h += .04*noise(170, 9)
    elif name == 'chenille':
        h = .6*h + .4*abs(cos(b)) + .17*noise(234, 211)
    else:
        h += .07*noise(165, 8)+.07*noise(6, 160)
    h += .052*fine
    tile(name, h, .79+.17*h+.018*fibre, .52 if name=='cane' else .87, .47 if name=='silk' else .85)

loops = noise(85, 85)
h = .5*np.exp(-4*loops**2) + .19*noise(190, 190)+.11*fine+.13*noise(37, 37)
tile('boucle', h, .83+.25*h+.023*fibre, .91, 1.03)
h = .45*abs(noise(97, 84))+.17*noise(240, 208)+.12*fine
tile('hide', h, .87+.1*h+.027*fibre, .44, .31)
wave = y*64 + 1.2*noise(3, 6) + .2*noise(6, 37)
h = .29*sin(2*pi*wave)+.23*noise(8, 166)+.25*noise(3, 38)+.16*noise(18, 252)
tile('oak', h, .83+.182*h+.042*noise(3, 13), .46, .23)
h = .12*fine+.12*noise(104, 97)+.24*noise(7, 15)-.55*np.exp(-50*(fibre+.17*noise(48, 37))**2)
tile('stone', h, .91+.13*h, .56, .15)
