"""Generate periodic, metre-scaled fabric, cane, leather and joinery PBR tiles."""
from pathlib import Path
import numpy as np
from numpy import sin, cos, pi
from PIL import Image

out = Path('dist/atelier')
out.mkdir(exist_ok=True, parents=True)
N = 768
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
        Image.fromarray(pixels).save(out / f'{name}-{channel}.jpg', quality=93 if N == 768 else 90, subsampling=0)
    gx, gy = [(np.roll(height, 1, i) - np.roll(height, -1, i)) * strength for i in [1, 0]]
    normal = np.stack([gx, -gy, np.ones_like(x)], axis=2)
    save('normal', .5 + .5 * normal / np.linalg.norm(normal, axis=2, keepdims=True))
    save('color', brightness)
    if name in ('boucle', 'hide', 'flax', 'chenille', 'silk'):
        r = rough - .06 * (height - .5)
    else:
        r = np.clip(rough - .038 * height, rough-.072, rough+.072)
    save('rough', np.stack([np.ones_like(x), r, np.zeros_like(x)], 2))


def textile(name, height, base, contrast, rough, strength):
    h = np.clip(height, 0, 1)
    tile(name, h, base + contrast*h, rough, strength)


def grains(count, jitter):
    # Jittered periodic cells. Distance to the next cell controls the
    # shadow between tufts, independently of the fibre detail on top.
    seeds = rng.uniform(-jitter, jitter, (count, count, 2))
    u, v = x*count, y*count
    i, j = u.astype(int), v.astype(int)
    first = second = np.full_like(x, np.inf)
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            dx, dy = seeds[(j+b)%count, (i+a)%count].transpose(2, 0, 1)
            d = (u-i-a-.5-dx)**2 + (v-j-b-.5-dy)**2
            second = np.minimum(second, np.maximum(first, d))
            first = np.minimum(first, d)
    return np.sqrt(first), np.sqrt(second)-np.sqrt(first)


r, gap = grains(94, .4)
nap = noise(226, 238)
h = .23 + .51*np.exp(-3.4*(r-.18)**2) - .24*np.exp(-10*gap)
h += .17*nap + .09*noise(164, 175) + .055*noise(380, 380)
textile('boucle', h, .86, .14, .96, 1.68)

rib = 2*pi*(53*y + 36*x + .095*noise(45, 49))
h = .53 + .12*cos(rib) + .21*noise(95, 108) + .16*noise(209, 231) + .055*noise(365, 350)
textile('chenille', h, .85, .15, .96, 1.46)

for name, pitch in [('flax', 64), ('silk', 84)]:
    # Alternate warp and weft at each crossing. Slubs run along the yarn.
    slub_x, slub_y = noise(142, 32), noise(32, 147)
    a = pi*(pitch*x + .053*slub_x)
    b = pi*(pitch*y + .053*slub_y)
    cross = sin(a)*sin(b)
    warp = abs(sin(a))**.72 + .09*slub_x
    weft = abs(sin(b))**.72 + .09*slub_y
    blend = .5 + .5*np.tanh(5*cross)
    h = .09 + .74*(blend*warp + (1-blend)*weft)
    h += .13*noise(219, 232) + .055*noise(360, 360)
    if name == 'flax':
        textile(name, h, .88, .12, .94, 1.24)
    else:
        textile(name, h, .90, .10, .85, .78)

r, gap = grains(89, .45)
h = .69 - .44*np.exp(-8*gap) - .24*r + .09*noise(254, 241)
textile('hide', h, .91, .08, .46, .58)

# Retain the original 512 px hard-surface maps and their random stream.
N = 512
y, x = np.mgrid[:N, :N] / N
rng = np.random.default_rng(9009)
fine = noise(512, 512)
fibre = noise(32, 18)
def advance(*sizes):
    for w, h in sizes:
        rng.standard_normal((h, w))


advance(*([(13, 12), (12, 14), (165, 8), (6, 160)]*2),
        (13, 12), (12, 14), (234, 211))
a = (x*16+.041*noise(13, 12))*pi
b = (y*16+.046*noise(12, 14))*pi
cross = sin(a)*sin(b)
warp = abs(sin(a))**.62
weft = abs(sin(b))**.62
h = np.where(cross > 0, warp, weft) + .18*cross
h += .35*abs(cross) - 1.3*np.maximum(0, 1-2.4*(warp+weft))
h += .04*noise(170, 9)
h += .052*fine
tile('cane', h, .79+.17*h+.018*fibre, .52, .85)
advance((248, 248), (326, 326), (97, 84), (240, 208))
wave = y*64 + 1.2*noise(3, 6) + .2*noise(6, 37)
h = .29*sin(2*pi*wave)+.23*noise(8, 166)+.25*noise(3, 38)+.16*noise(18, 252)
tile('oak', h, .83+.182*h+.042*noise(3, 13), .46, .23)
h = .12*fine+.12*noise(104, 97)+.24*noise(7, 15)-.55*np.exp(-50*(fibre+.17*noise(48, 37))**2)
tile('stone', h, .91+.13*h, .56, .15)
