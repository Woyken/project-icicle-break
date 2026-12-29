#!/usr/bin/env python3
"""
Project Icicle Break -- world / tile / room pixel-art generator.

Deterministic Python 3 + Pillow generator for every manifest sprite in the
"prop", "tile", "room" and "fx" groups (public/sprites/world, tiles, room) and
the contact sheet tools/art/preview/world_contact.png.

Style: Blue-hour aurora palette, crisp native-resolution pixel art, 2px ink
outlines (#060a1c), chunky clusters, warm lantern glow against snow.

Run:  python tools/art/world.py
"""

import colorsys
import math
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, "public", "sprites")
PREVIEW = os.path.join(HERE, "preview")


# --------------------------------------------------------------------------
# colour helpers
# --------------------------------------------------------------------------
def C(hexs, a=255):
    hexs = hexs.lstrip("#")
    return (int(hexs[0:2], 16), int(hexs[2:4], 16), int(hexs[4:6], 16), a)


def mix(c1, c2, t):
    t = max(0.0, min(1.0, t))
    return (
        int(round(c1[0] + (c2[0] - c1[0]) * t)),
        int(round(c1[1] + (c2[1] - c1[1]) * t)),
        int(round(c1[2] + (c2[2] - c1[2]) * t)),
        int(round(c1[3] + (c2[3] - c1[3]) * t)),
    )


def with_alpha(c, a):
    return (c[0], c[1], c[2], max(0, min(255, int(a))))


def smoothstep(a, b, x):
    if a == b:
        return 0.0 if x < a else 1.0
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def hash2(a, b, seed=0):
    h = (int(a) * 374761393 + int(b) * 668265263 + int(seed) * 2246822519) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return (h ^ (h >> 16)) & 0xFFFFFFFF


# --------------------------------------------------------------------------
# palette
# --------------------------------------------------------------------------
INK = C("#060a1c")
INK2 = C("#0b1230")
NIGHT_D = C("#0d1330")
NIGHT = C("#18224f")
NIGHT_L = C("#27356b")
NIGHT_LL = C("#3c4f8f")

SNOW_BRIGHT = C("#eaf3ff")
SNOW_HI = C("#f6faff")
SNOW = C("#c7d6f5")
SNOW_MID = C("#aec5ee")
SNOW_MUTED = C("#8ea6dc")
SNOW_SHADE = C("#6c86c4")
SNOW_DEEP = C("#5069a8")

ICE_LIGHT = C("#c4f0ff")
ICE = C("#7fd8ff")
ICE_MID = C("#5cc0f2")
ICE_DEEP = C("#3f9fe0")
ICE_DARK = C("#2b6fb8")

TEAL = C("#4be0c0")
TEAL_L = C("#9af2e0")
TEAL_D = C("#23a59a")
TEAL_DD = C("#155f70")
VIOLET = C("#9b6bff")
VIOLET_D = C("#6a45d6")
VIOLET_DD = C("#3a2a86")
PINK = C("#ff7ad9")
PINK_D = C("#c948a8")
PINK_DD = C("#6b2a70")

FIRE = C("#ffb347")
FIRE_DEEP = C("#ff7a2f")
FIRE_RED = C("#d0483a")
GLOW = C("#ffe08a")
GLOW_L = C("#fff4c8")
GLOW_W = C("#fffbe6")

WOOD_L = C("#d4975f")
WOOD = C("#a86c4b")
WOOD_M = C("#8a5642")
WOOD_D = C("#5f3a3a")
WOOD_DD = C("#3e2634")

ROCK_HI = C("#93a9d8")
ROCK_L = C("#738cc2")
ROCK_M = C("#556da6")
ROCK_D = C("#3b5088")
ROCK_DD = C("#2a3a6c")

PINE_HI = C("#3aa79c")
PINE_L = C("#2a8389")
PINE_M = C("#1f6a76")
PINE_D = C("#175465")
PINE_DD = C("#103f53")
PINE_DDD = C("#0c2e43")

# warm interior light ramp (top dark indigo -> bottom golden)
WARM_RAMP = [
    (0.00, C("#101636")),
    (0.13, C("#191f48")),
    (0.26, C("#2c2458")),
    (0.39, C("#52295c")),
    (0.52, C("#8c3c56")),
    (0.64, C("#c8553f")),
    (0.76, C("#ff7a36")),
    (0.87, C("#ffb347")),
    (0.95, C("#ffe08a")),
    (1.00, C("#fff4c8")),
]


def warm_ramp(t):
    t = clamp(t, 0.0, 1.0)
    for i in range(len(WARM_RAMP) - 1):
        t0, c0 = WARM_RAMP[i]
        t1, c1 = WARM_RAMP[i + 1]
        if t <= t1:
            return mix(c0, c1, (t - t0) / (t1 - t0))
    return WARM_RAMP[-1][1]


# --------------------------------------------------------------------------
# pixel canvas
# --------------------------------------------------------------------------
class Px:
    def __init__(self, w, h, fill=None):
        self.w = w
        self.h = h
        if fill is None:
            self.d = [[None] * w for _ in range(h)]
        else:
            self.d = [[C(fill) if isinstance(fill, str) else fill for _ in range(w)] for _ in range(h)]

    @staticmethod
    def _c(c):
        if isinstance(c, str):
            return C(c)
        if len(c) == 3:
            return (c[0], c[1], c[2], 255)
        return c

    def get(self, x, y):
        if 0 <= x < self.w and 0 <= y < self.h:
            return self.d[y][x]
        return None

    def set(self, x, y, c):
        if c is None:
            return
        x = int(x)
        y = int(y)
        if 0 <= x < self.w and 0 <= y < self.h:
            self.d[y][x] = self._c(c)

    def clear(self, x, y):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.d[y][x] = None

    def blend(self, x, y, c, a=1.0):
        """source-over composite with an extra opacity multiplier"""
        if not (0 <= x < self.w and 0 <= y < self.h):
            return
        c = self._c(c)
        sa = (c[3] / 255.0) * a
        if sa <= 0.0:
            return
        dst = self.d[y][x]
        if dst is None or dst[3] == 0:
            self.d[y][x] = (c[0], c[1], c[2], int(round(255 * min(1.0, sa))))
            return
        da = dst[3] / 255.0
        oa = sa + da * (1 - sa)
        if oa <= 0:
            return
        r = (c[0] * sa + dst[0] * da * (1 - sa)) / oa
        g = (c[1] * sa + dst[1] * da * (1 - sa)) / oa
        b = (c[2] * sa + dst[2] * da * (1 - sa)) / oa
        self.d[y][x] = (int(round(r)), int(round(g)), int(round(b)), int(round(255 * oa)))

    def over(self, other, dx=0, dy=0, opacity=1.0):
        for y in range(other.h):
            row = other.d[y]
            for x in range(other.w):
                c = row[x]
                if c is not None and c[3] > 0:
                    self.blend(x + dx, y + dy, c, opacity)
        return self

    def under(self, other, dx=0, dy=0, opacity=1.0):
        """composite other only where self is transparent"""
        for y in range(other.h):
            for x in range(other.w):
                c = other.d[y][x]
                if c is None or c[3] == 0:
                    continue
                tx, ty = x + dx, y + dy
                if not (0 <= tx < self.w and 0 <= ty < self.h):
                    continue
                dst = self.d[ty][tx]
                if dst is None or dst[3] == 0:
                    self.blend(tx, ty, c, opacity)
                else:
                    continue
        return self

    def opaque(self, x, y):
        c = self.get(x, y)
        return c is not None and c[3] >= 128

    def outline(self, color=INK, passes=1, diag=False):
        for _ in range(passes):
            new = []
            for y in range(self.h):
                for x in range(self.w):
                    if self.opaque(x, y):
                        continue
                    hit = False
                    for ox, oy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        if self.opaque(x + ox, y + oy):
                            hit = True
                            break
                    if not hit and diag:
                        for ox, oy in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
                            if self.opaque(x + ox, y + oy):
                                hit = True
                                break
                    if hit:
                        new.append((x, y))
            for x, y in new:
                self.set(x, y, color)
        return self

    def bbox(self):
        xs = []
        ys = []
        for y in range(self.h):
            for x in range(self.w):
                c = self.d[y][x]
                if c is not None and c[3] > 0:
                    xs.append(x)
                    ys.append(y)
        if not xs:
            return None
        return (min(xs), min(ys), max(xs), max(ys))

    def to_pil(self):
        img = Image.new("RGBA", (self.w, self.h), (0, 0, 0, 0))
        pix = img.load()
        for y in range(self.h):
            for x in range(self.w):
                c = self.d[y][x]
                if c is not None:
                    pix[x, y] = c
        return img

    def from_pil(self, img):
        pix = img.convert("RGBA").load()
        for y in range(self.h):
            for x in range(self.w):
                c = pix[x, y]
                self.d[y][x] = None if c[3] == 0 else c
        return self


# --------------------------------------------------------------------------
# mask + painting helpers (all coordinates are pixel-centre coordinates:
# pixel index i covers [i, i+1), centre = i + 0.5)
# --------------------------------------------------------------------------
def mask_ellipse(w, h, cx, cy, rx, ry, cond=None):
    res = set()
    if rx <= 0 or ry <= 0:
        return res
    for y in range(max(0, int(cy - ry - 1)), min(h, int(cy + ry + 2))):
        dy = (y + 0.5 - cy) / ry
        for x in range(max(0, int(cx - rx - 1)), min(w, int(cx + rx + 2))):
            dx = (x + 0.5 - cx) / rx
            if dx * dx + dy * dy <= 1.0:
                if cond is None or cond(x, y):
                    res.add((x, y))
    return res


def mask_poly(w, h, pts):
    res = set()
    n = len(pts)
    ys = [p[1] for p in pts]
    for y in range(max(0, int(math.floor(min(ys)))), min(h, int(math.ceil(max(ys))) + 1)):
        sy = y + 0.5
        xs = []
        for i in range(n):
            x0, y0 = pts[i]
            x1, y1 = pts[(i + 1) % n]
            if (y0 <= sy < y1) or (y1 <= sy < y0):
                xs.append(x0 + (sy - y0) * (x1 - x0) / (y1 - y0))
        xs.sort()
        for k in range(0, len(xs) - 1, 2):
            xa, xb = xs[k], xs[k + 1]
            xa_i = max(0, int(math.ceil(xa - 0.5)))
            xb_i = min(w - 1, int(math.floor(xb - 0.5)))
            for x in range(xa_i, xb_i + 1):
                res.add((x, y))
    return res


def mask_rect(w, h, x0, y0, x1, y1):
    res = set()
    for y in range(max(0, int(y0)), min(h, int(y1))):
        for x in range(max(0, int(x0)), min(w, int(x1))):
            res.add((x, y))
    return res


def mask_capsule(w, h, x0, y0, x1, y1, r):
    res = set()
    dx, dy = x1 - x0, y1 - y0
    ll = dx * dx + dy * dy
    for y in range(max(0, int(min(y0, y1) - r - 1)), min(h, int(max(y0, y1) + r + 2))):
        for x in range(max(0, int(min(x0, x1) - r - 1)), min(w, int(max(x0, x1) + r + 2))):
            px_, py_ = x + 0.5, y + 0.5
            if ll == 0:
                t = 0.0
            else:
                t = clamp(((px_ - x0) * dx + (py_ - y0) * dy) / ll, 0.0, 1.0)
            qx, qy = x0 + t * dx, y0 + t * dy
            if (px_ - qx) ** 2 + (py_ - qy) ** 2 <= r * r:
                res.add((x, y))
    return res


def paint(px, mask, color, cond=None):
    if callable(color):
        for (x, y) in mask:
            if cond is None or cond(x, y):
                c = color(x, y)
                if c is not None:
                    px.set(x, y, c)
    else:
        for (x, y) in mask:
            if cond is None or cond(x, y):
                px.set(x, y, color)


def boundary(mask, diag=False):
    """pixels of mask on its lower/right silhouette edge (for banded shading)"""
    res = set()
    nb = ((1, 0), (-1, 0), (0, 1), (0, -1))
    if diag:
        nb = nb + ((1, 1), (-1, 1), (1, -1), (-1, -1))
    for (x, y) in mask:
        for ox, oy in nb:
            if (x + ox, y + oy) not in mask:
                res.add((x, y))
                break
    return res


def bottom_edge(mask):
    res = set()
    for (x, y) in mask:
        if (x, y + 1) not in mask:
            res.add((x, y))
    return res


def top_edge(mask):
    res = set()
    for (x, y) in mask:
        if (x, y - 1) not in mask:
            res.add((x, y))
    return res


def left_edge(mask):
    res = set()
    for (x, y) in mask:
        if (x - 1, y) not in mask:
            res.add((x, y))
    return res


def right_edge(mask):
    res = set()
    for (x, y) in mask:
        if (x + 1, y) not in mask:
            res.add((x, y))
    return res


def thick_line(px, x0, y0, x1, y1, r, color):
    m = mask_capsule(px.w, px.h, x0, y0, x1, y1, r)
    paint(px, m, color)
    return m


def draw_line(px, pts, color):
    """1px pixel line through integer pixel indices"""
    for i in range(len(pts) - 1):
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        dx = abs(x1 - x0)
        dy = -abs(y1 - y0)
        sx = 1 if x0 < x1 else -1
        sy = 1 if y0 < y1 else -1
        err = dx + dy
        while True:
            px.set(x0, y0, color)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 >= dy:
                err += dy
                x0 += sx
            if e2 <= dx:
                err += dx
                y0 += sy


def radial_glow(px, cx, cy, rx, ry, color, max_alpha, power=2.0, cond=None, min_t=0.0):
    for y in range(max(0, int(cy - ry - 1)), min(px.h, int(cy + ry + 2))):
        for x in range(max(0, int(cx - rx - 1)), min(px.w, int(cx + rx + 2))):
            d = math.sqrt(((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2)
            if d >= 1.0:
                continue
            t = (1.0 - d) ** power
            if t < min_t:
                continue
            if cond is not None and not cond(x, y):
                continue
            px.blend(x, y, color, (max_alpha / 255.0) * t)


def sparkle(px, cx, cy, size=2, color=GLOW_L, core=GLOW_W, arm_color=None):
    """little 4-point pixel star. size 1 = 1px dot + diagonal dim, 2 = 5px plus, 3 = 7px"""
    arm_color = arm_color or color
    cx = int(cx)
    cy = int(cy)
    px.set(cx, cy, core)
    if size >= 1:
        for ox, oy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if size == 1:
                px.set(cx + ox, cy + oy, arm_color) if (ox == 0 or oy == 0) else None
            else:
                px.set(cx + ox, cy + oy, arm_color)
    if size >= 2:
        px.set(cx + 1, cy, arm_color)
        px.set(cx - 1, cy, arm_color)
        px.set(cx, cy + 1, arm_color)
        px.set(cx, cy - 1, arm_color)
    if size >= 3:
        for s in (-1, 1):
            px.set(cx + 2 * s, cy, color)
            px.set(cx, cy + 2 * s, color)
            px.set(cx + s, cy + s, mix(color, INK, 0.35))
            px.set(cx, cy + 1, arm_color)
    if size >= 4:
        for s in (-1, 1):
            px.set(cx + 3 * s, cy, mix(color, INK, 0.3))
            px.set(cx, cy + 3 * s, mix(color, INK, 0.3))


def snow_heap(px, blobs, tones=(SNOW_HI, SNOW_BRIGHT, C("#d8e5fc"), SNOW, SNOW_MID), edge=None, cond=None, light_bias=0.0):
    """rounded snow heap from ellipse blobs, banded by height within the union"""
    mask = set()
    for (cx, cy, rx, ry) in blobs:
        mask |= mask_ellipse(px.w, px.h, cx, cy, rx, ry)
    if cond is not None:
        mask = {p for p in mask if cond(*p)}
    if not mask:
        return mask
    ys = [p[1] for p in mask]
    xs = [p[0] for p in mask]
    ymin, ymax = min(ys), max(ys)
    xmin, xmax = min(xs), max(xs)
    span = max(1, ymax - ymin)
    n = len(tones)
    for (x, y) in mask:
        t = (y - ymin) / span
        # top-left highlight bias
        t += light_bias * ((x - xmin) / max(1, xmax - xmin) - 0.3)
        idx = int(clamp(t, 0.0, 0.999) * n)
        px.set(x, y, tones[idx])
    if edge is not None:
        for (x, y) in bottom_edge(mask):
            px.set(x, y, edge)
    return mask


# --------------------------------------------------------------------------
# IGLOO 160x136  anchor 0.5 / 0.82  (pivot 80, 111.52)
# --------------------------------------------------------------------------
DOME_TONES = [
    C("#f1f7ff"), C("#e3edfd"), C("#d5e2fb"), C("#c7d6f5"), C("#bacdf1"),
    C("#adc3ec"), C("#9eb8e7"), C("#8eaae0"), C("#7d9ad6"), C("#6d8ac8"),
]

IGLOO_CX = 80.0
IGLOO_BASE = 112.0
IGLOO_RX = 68.0
IGLOO_RY = 84.0


def igloo_base_y(x):
    dx = (x + 0.5 - IGLOO_CX) / IGLOO_RX
    if abs(dx) >= 1:
        return IGLOO_BASE
    return IGLOO_BASE + 4.5 * math.sqrt(max(0.0, 1.0 - dx * dx))


def igloo_brick_map(w, h, cx, base_y, rx, ry, cond, rows=(0.22, 0.44, 0.64, 0.82, 0.93), counts=(6, 6, 5, 4, 3, 2), offs=(0.0, 0.5, 0.0, 0.5, 0.0, 0.5)):
    """returns dict pixel -> (row, k, nx, ny, nz, nyv)"""
    km = {}
    for y in range(h):
        for x in range(w):
            if not cond(x, y):
                continue
            nx = (x + 0.5 - cx) / rx
            ny = (base_y - (y + 0.5)) / ry
            if nx * nx + ny * ny > 1.0:
                continue
            nyc = max(0.0, ny)
            nz = math.sqrt(max(0.0, 1.0 - nx * nx - nyc * nyc))
            row = 0
            for b in rows:
                if nyc > b:
                    row += 1
            n = counts[row]
            az = math.atan2(nx, max(nz, 1e-3))
            s = (az + math.pi / 2) / (math.pi / n) - offs[row]
            k = int(clamp(math.floor(s + 0.5), 0, n - 1))
            km[(x, y)] = (row, k, nx, nyc, nz, ny > 0)
    return km


def paint_brick_dome(px, km, seed=1, warm=True, tones=DOME_TONES, seam_shift=3, cut=None):
    """paint dome pixels: lit banded bricks + 1px seams + warm upper-left rim"""
    warm_c = C("#ffd9a0")
    for (x, y), val in km.items():
        row, k, nx, ny, nz = val[:5]
        d = nx * (-0.50) + ny * 0.55 + nz * 0.67
        var = (hash2(row * 7 + k, row * 13 + 3, seed) % 7) - 3  # -3..3
        var_off = (0, 1, -1, 0, 1, 0, -1)[var + 3]
        idx_f = (1.0 - d) * 5.2 + var_off * 0.85
        idx = int(clamp(round(idx_f), 0, len(tones) - 1))
        # seams: neighbour belongs to another brick
        left = km.get((x - 1, y))
        right = km.get((x + 1, y))
        up = km.get((x, y - 1))
        down = km.get((x, y + 1))
        seam = False
        if left is not None and (left[0], left[1]) != (row, k) and right is not None:
            seam = True
        if right is not None and (right[0], right[1]) != (row, k) and left is not None:
            seam = True
        # horizontal course seam only when both sides are dome interior
        if (up is not None and up[0] != row and left is not None and right is not None):
            seam = True
        if (down is not None and down[0] != row and left is not None and right is not None):
            seam = True
        col = tones[idx]
        if seam:
            sidx = min(len(tones) - 1, idx + seam_shift)
            col = tones[sidx]
            if idx >= len(tones) - 2:
                col = C("#7a97d2")
        if cut is not None:
            cf = cut(x, y)
            if cf > 0:
                col = mix(col, C("#6f8cc8"), min(0.85, cf))
        if warm:
            e = nx * nx + ny * ny
            rim = clamp((e - 0.62) / 0.38, 0.0, 1.0) * clamp(0.80 * ny - 0.70 * nx, 0.0, 1.0)
            if rim > 0.02:
                col = mix(col, warm_c, 0.62 * rim)
        px.set(x, y, col)


def make_igloo():
    W, H = 160, 136
    art = Px(W, H)
    glow = Px(W, H)

    # warm aurora/moon glow behind the upper-left of the dome
    radial_glow(glow, 42, 44, 62, 58, C("#ffd27a"), 46, power=2.2)
    radial_glow(glow, 36, 40, 30, 28, C("#ffe6a8"), 44, power=2.0)

    def cond(x, y):
        py_ = y + 0.5
        if py_ > igloo_base_y(x) + 0.25:
            return False
        if py_ < IGLOO_BASE:
            return True
        dx = (x + 0.5 - IGLOO_CX) / IGLOO_RX
        dy = (py_ - IGLOO_BASE) / 4.8
        return dx * dx + dy * dy <= 1.0

    km = igloo_brick_map(W, H, IGLOO_CX, IGLOO_BASE, IGLOO_RX, IGLOO_RY, cond)
    paint_brick_dome(art, km, seed=11, warm=True, seam_shift=3)

    # chunky snow cap heaped on the apex
    cap_mask = snow_heap(
        art,
        [(80, 37, 23, 7.5), (67, 40, 13, 6.5), (93, 40, 12, 6.0), (80, 33, 13, 6.0), (55, 43, 7, 4.5), (105, 43, 6, 4.0)],
        tones=(SNOW_HI, SNOW_BRIGHT, C("#dbe8fd"), SNOW, SNOW_MID),
        edge=SNOW_SHADE,
    )
    # highlight streak on snow cap
    for (x, y) in cap_mask:
        if 68 <= x <= 84 and 31 <= y <= 33:
            art.set(x, y, C("#ffffff"))
    # soft warm kiss on the cap's left
    for (x, y) in list(cap_mask):
        if x < 66 and y < 42 and art.opaque(x, y):
            art.set(x, y, mix(art.get(x, y), C("#ffe4b0"), 0.35))

    # ground snow drifts hugging the base
    left = snow_heap(
        art,
        [(22, 113, 17, 5.5), (37, 116.5, 15, 5.0), (11, 117, 8, 3.5), (52, 118.5, 9, 3.5)],
        tones=(SNOW_BRIGHT, C("#dce8fd"), SNOW, SNOW_MID, C("#9fb8e8")),
        edge=SNOW_SHADE,
    )
    right = snow_heap(
        art,
        [(136, 113, 18, 5.5), (122, 116.5, 13, 4.8), (150, 117, 8, 3.5), (108, 118.5, 8, 3.2)],
        tones=(SNOW_BRIGHT, C("#dce8fd"), SNOW, SNOW_MID, C("#9fb8e8")),
        edge=SNOW_SHADE,
    )
    # snow ridges along the base between the drifts
    mid = snow_heap(
        art,
        [(52, 117.5, 16, 3.2), (108, 117.5, 16, 3.2), (80, 117.2, 20, 2.6)],
        tones=(SNOW_BRIGHT, SNOW, SNOW_MID, C("#9fb8e8")),
        edge=SNOW_SHADE,
    )

    # outline: 2px ink around the entire igloo silhouette
    art.outline(INK, passes=2)

    # sparkles
    sp = Px(W, H)
    sparkle(sp, 72, 35, 2, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 95, 38, 1, color=SNOW_BRIGHT, core=GLOW_W, arm_color=SNOW_HI)
    sparkle(sp, 24, 114, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 141, 114, 1, color=TEAL_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 40, 80, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)

    out = Px(W, H)
    out.under(glow)
    out.over(art)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# IGLOO DOOR 60x80  anchor 0.5 / 0.96  (pivot 30, 76.8)
# --------------------------------------------------------------------------
def make_igloo_door():
    W, H = 60, 80
    art = Px(W, H)
    glow = Px(W, H)
    cx = 30.0

    # outer snow-brick arch
    outer = mask_ellipse(W, H, cx, 45.0, 23.0, 24.0) | mask_rect(W, H, 7, 45, 53, 74)
    # inner doorway opening (carved out)
    opening = mask_ellipse(W, H, cx, 46.5, 13.0, 17.5) | mask_rect(W, H, 17, 46, 43, 75)
    # base step
    step = mask_ellipse(W, H, cx, 74.0, 27.0, 4.2) | mask_rect(W, H, 4, 72, 56, 75)
    step = {p for p in step if p[1] <= 75}

    arch = outer - opening

    def key_of(x, y):
        dx = x + 0.5 - cx
        dy = y + 0.5
        if dy < 47.0:
            ang = math.atan2(dx, 47.0 - dy)  # -pi/2..pi/2 on the crown
            sec = int(clamp((ang + math.pi / 2) / (math.pi / 7), 0, 6))
            return (0, sec)
        course = int(clamp((dy - 47.0) // 9.0, 0, 2))
        side = 0 if dx < 0 else 1
        return (1 + course, side)

    kcache = {}
    for (x, y) in arch:
        kcache[(x, y)] = key_of(x, y)

    for (x, y) in arch:
        dx = x + 0.5 - cx
        dy = y + 0.5
        # radial distance / lit side: top-left bright, right side deeper, warm bounce near opening
        light = clamp(0.55 - dx * 0.016 - (dy - 38) * 0.012, 0.0, 1.0)
        idx = int(clamp(round((1.0 - light) * 5.0), 0, len(DOME_TONES) - 1))
        row, k = kcache[(x, y)]
        idx = int(clamp(idx + ((hash2(row * 5 + k, row + 9, 21) % 3) - 1), 0, len(DOME_TONES) - 1))
        col = DOME_TONES[idx]
        # seams
        kk = (row, k)
        seam = False
        for ox, oy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nb = kcache.get((x + ox, y + oy))
            if nb is not None and nb != kk:
                seam = True
        if seam:
            col = DOME_TONES[min(len(DOME_TONES) - 1, idx + 3)]
        # warm bounce light around doorway opening
        # distance to opening ellipse (approx): normalised radius from opening centre
        od = math.sqrt((dx / 14.5) ** 2 + ((dy - 47.0) / 19.5) ** 2)
        if od < 1.34:
            col = mix(col, C("#ffd590"), 0.50 * (1.0 - (od - 1.0) / 0.34) if od > 1.0 else 0.50)
        art.set(x, y, col)

    # dark inner frame ring around the opening (2px indigo recess)
    inner_rim = (mask_ellipse(W, H, cx, 46.5, 15.2, 19.8) | mask_rect(W, H, 14, 46, 46, 75)) - opening
    for (x, y) in inner_rim:
        if (x, y) in arch:
            art.set(x, y, INK2 if (y > 50 or x < 22) else C("#121a40"))

    # interior warm glow seen through the doorway
    y0, y1 = 28.0, 75.0
    for (x, y) in opening:
        fy = (y + 0.5 - y0) / (y1 - y0)
        fx = 1.0 - abs(x + 0.5 - cx) / 15.0
        t = (fy ** 1.55) * (0.72 + 0.34 * clamp(fx, -0.3, 1.0))
        # bright pooled light on the threshold
        pool = math.sqrt(((x + 0.5 - cx) / 11.0) ** 2 + ((y + 0.5 - 73.0) / 3.6) ** 2)
        if pool < 1.0 and y >= 68:
            t = max(t, 0.99 - 0.10 * pool)
        col = warm_ramp(t)
        art.set(x, y, col)

    # bright inner wall highlight along the left jamb (lantern-lit brick edge)
    for y in range(48, 75):
        for x in (17, 18):
            if (x, y) in opening:
                art.set(x, y, mix(art.get(x, y), C("#ffcf80"), 0.45))
        for x in (42, 43):
            if (x, y) in opening:
                art.set(x, y, mix(art.get(x, y), C("#1c2350"), 0.4))

    # base snow step
    step_mask = snow_heap(
        art,
        [(30, 74.5, 27, 4.2), (12, 74.5, 9, 3.8), (48, 74.5, 9, 3.8)],
        tones=(SNOW_HI, SNOW_BRIGHT, C("#d8e5fc"), SNOW, SNOW_MID),
        edge=SNOW_SHADE,
    )
    # re-assert warm pooled doorway light on the bottom rows of the doorway
    for (x, y) in opening:
        if y >= 71:
            fx = 1.0 - abs(x + 0.5 - cx) / 15.0
            t = 0.90 + 0.10 * clamp(fx, 0.0, 1.0) - (75 - y) * 0.015
            art.set(x, y, warm_ramp(t))

    # snow cap on top of the arch
    cap = snow_heap(
        art,
        [(30, 23.5, 17, 4.8), (19, 25, 8, 3.8), (42, 25, 8, 3.6), (30, 21, 8, 3.6), (10, 33, 4.2, 3.0), (50, 33, 3.8, 2.8)],
        tones=(SNOW_HI, SNOW_BRIGHT, C("#dbe8fd"), SNOW, SNOW_MID),
        edge=SNOW_SHADE,
    )
    for (x, y) in cap:
        if 23 <= x <= 37 and 20 <= y <= 21:
            art.set(x, y, C("#ffffff"))

    # little hanging lantern on the right shoulder of the arch
    lx, ly = 48.0, 34.0
    # bracket + chain
    art.set(52, 28, NIGHT_L)
    art.set(53, 28, NIGHT_L)
    art.set(54, 28, NIGHT)
    art.set(53, 29, INK2)
    art.set(52, 29, INK2)
    art.set(52, 30, NIGHT_LL)
    art.set(52, 31, NIGHT_LL)
    # lantern cap
    lantern = Px(W, H)
    lantern.set(51, 32, NIGHT_L)
    lantern.set(52, 32, NIGHT_LL)
    lantern.set(53, 32, NIGHT_L)
    for x in range(50, 55):
        lantern.set(x, 33, NIGHT_L if x < 53 else NIGHT)
    for y in range(34, 40):
        lantern.set(50, y, NIGHT_L if y < 37 else NIGHT)
        lantern.set(51, y, GLOW_L if 35 <= y <= 37 else GLOW)
        lantern.set(52, y, GLOW_W if 35 <= y <= 37 else GLOW)
        lantern.set(53, y, GLOW if y < 38 else FIRE)
        lantern.set(54, y, FIRE if y < 39 else FIRE_DEEP)
    for x in range(50, 55):
        lantern.set(x, 40, FIRE_DEEP)
    lantern.set(52, 40, FIRE)
    lantern.outline(INK, 1)
    art.over(lantern)

    # outline everything 2px
    art.outline(INK, passes=2)

    # glow layer under the sprite
    radial_glow(glow, 30, 66, 30, 19, C("#ffb347"), 92, power=1.8)
    radial_glow(glow, 30, 71, 20, 10, C("#ffe08a"), 86, power=1.6)
    radial_glow(glow, 52, 36, 15, 15, C("#ffd070"), 96, power=2.0)
    radial_glow(glow, 52, 36, 7, 7, C("#fff2b8"), 90, power=1.6)

    out = Px(W, H)
    out.under(glow)
    out.over(art)
    # sparkles
    sp = Px(W, H)
    sparkle(sp, 24, 17, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 20, 61, 0, color=GLOW_L, core=GLOW_W)
    sparkle(sp, 38, 58, 0, color=GLOW_L, core=GLOW_W)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# IGLOO WRECK 160x124  anchor 0.5 / 0.85  (pivot 80, 105.4)
# --------------------------------------------------------------------------
def make_igloo_wreck():
    W, H = 160, 124
    art = Px(W, H)
    glow = Px(W, H)

    # --- left ruined wall: tall curved shell with a broken stair-step top
    l_cx, l_base, l_rx, l_ry = 60.0, 108.0, 52.0, 74.0

    def left_top(x):
        xi = int(x)
        if xi < 40:
            t = (40 - xi) / 30.0
            return 108.0 - 70.0 * math.sqrt(max(0.0, 1.0 - t * t)) - 4.0 * (1 - min(1, t))
        steps = [(40, 40), (44, 40), (44, 46), (49, 46), (49, 44), (53, 44), (53, 53), (58, 53), (58, 51), (62, 51),
                 (62, 62), (67, 62), (67, 60), (71, 60), (71, 71), (76, 71), (76, 84), (80, 84)]
        prev_x, prev_y = steps[0]
        for (sx, sy) in steps[1:]:
            if xi < sx:
                return float(prev_y)
            prev_x, prev_y = sx, sy
        return float(prev_y)

    def left_bottom(x):
        dx = (x + 0.5 - l_cx) / l_rx
        return l_base + 3.0 * math.sqrt(max(0.0, 1.0 - dx * dx))

    def left_cond(x, y):
        if x < 10 or x > 79:
            return False
        py_ = y + 0.5
        return left_top(x) <= py_ <= left_bottom(x) + 0.2

    # key map with azimuth computed around the ORIGINAL dome apex direction
    def wreck_keys(cx, base, rx, ry, cond, rows=(0.24, 0.48, 0.72, 0.9), counts=(6, 5, 4, 3, 2), offs=(0, 0.5, 0, 0.5, 0)):
        km = {}
        for y in range(H):
            for x in range(W):
                if not cond(x, y):
                    continue
                nx = (x + 0.5 - cx) / rx
                ny = (base - (y + 0.5)) / ry
                nyc = clamp(ny, -0.2, 1.0)
                nz = math.sqrt(max(0.0, 1.0 - min(1.0, nx * nx + max(0.0, nyc) ** 2)))
                row = 0
                for b in rows:
                    if nyc > b:
                        row += 1
                n = counts[row]
                az = math.atan2(nx, max(nz, 1e-3))
                s = (az + math.pi / 2) / (math.pi / n) - offs[row]
                k = int(clamp(math.floor(s + 0.5), 0, n - 1))
                km[(x, y)] = (row, k, nx, nyc, nz)
        return km

    lkm = wreck_keys(l_cx, l_base, l_rx, l_ry, left_cond)

    def left_cut(x, y):
        d = (y + 0.5) - left_top(x)
        if d < 3.0:
            return 0.75 - 0.15 * d
        return 0.0

    paint_brick_dome(art, lkm, seed=31, warm=False, cut=left_cut, seam_shift=3)
    # warm upper-left rim on wreck wall too
    for (x, y), (row, k, nx, ny, nz) in lkm.items():
        e = nx * nx + ny * ny
        rim = clamp((e - 0.60) / 0.40, 0.0, 1.0) * clamp(0.8 * ny - 0.7 * nx, 0.0, 1.0)
        if rim > 0.05:
            art.set(x, y, mix(art.get(x, y), C("#ffd9a0"), 0.5 * rim))

    # snow sitting on the broken top steps of the left wall
    snow_heap(
        art,
        [(36, 35.5, 9, 3.6), (45, 40.5, 6, 2.8), (55, 48.5, 5, 2.6), (64, 56, 4.5, 2.4), (24, 44, 6, 3.2)],
        tones=(SNOW_HI, SNOW_BRIGHT, C("#d6e4fb"), SNOW, SNOW_MID),
        edge=SNOW_SHADE,
        cond=lambda x, y: (x, y) in lkm,
    )

    # --- right ruined wall: lower chunk
    r_cx, r_base, r_rx, r_ry = 110.0, 108.0, 44.0, 50.0

    def right_top(x):
        xi = int(x)
        steps = [(98, 84), (103, 84), (103, 74), (108, 74), (108, 70), (113, 70), (113, 66), (119, 66), (119, 70), (124, 70),
                 (124, 75), (129, 75), (129, 74), (133, 74), (133, 82), (138, 82), (138, 80), (141, 80), (141, 92), (147, 92)]
        prev_y = 84
        for (sx, sy) in steps:
            if xi < sx:
                return float(prev_y)
            prev_y = sy
        return float(prev_y)

    def right_bottom(x):
        dx = (x + 0.5 - r_cx) / r_rx
        return r_base + 3.0 * math.sqrt(max(0.0, 1.0 - dx * dx))

    def right_cond(x, y):
        if x < 98 or x > 146:
            return False
        py_ = y + 0.5
        return right_top(x) <= py_ <= right_bottom(x) + 0.2

    rkm = wreck_keys(r_cx, r_base, r_rx, r_ry, right_cond)
    paint_brick_dome(art, rkm, seed=47, warm=False, cut=lambda x, y: max(0.0, 0.7 - 0.16 * ((y + 0.5) - right_top(x))), seam_shift=3)
    snow_heap(
        art,
        [(116, 62, 8, 3.4), (127, 69.5, 5.5, 2.6), (136, 76.5, 4.5, 2.4), (104, 70, 4.5, 2.6)],
        tones=(SNOW_HI, SNOW_BRIGHT, C("#d6e4fb"), SNOW, SNOW_MID),
        edge=SNOW_SHADE,
        cond=lambda x, y: (x, y) in rkm,
    )

    # --- tilted broken arch leaning in the gap
    arch = Px(W, H)
    ang = math.radians(17.0)
    ca, sa = math.cos(ang), math.sin(ang)
    ox, oy = 96.0, 70.0

    def to_world(u, v):
        return (ox + u * ca - v * sa, oy + u * sa + v * ca)

    def to_local(x, y):
        px_, py_ = x + 0.5 - ox, y + 0.5 - oy
        return (px_ * ca + py_ * sa, -px_ * sa + py_ * ca)

    for y in range(H):
        for x in range(W):
            u, v = to_local(x, y)
            # local v: 0 at springline, negative up. arch ring
            eo = (u / 17.0) ** 2 + ((v + 8.0) / 25.0) ** 2
            ei = (u / 10.5) ** 2 + ((v + 8.0) / 18.0) ** 2
            in_outer = (v < -8.0 and eo <= 1.0) or (-8.0 <= v <= 33.0 and abs(u) <= 17.0)
            in_inner = (v < -8.0 and ei <= 1.0) or (-8.0 <= v <= 26.0 and abs(u) <= 10.5)
            if not in_outer or in_inner:
                continue
            # voussoir sectors
            aa = math.atan2(u, -(v + 8.0)) if v < -8.0 else (math.pi / 2 if u > 0 else -math.pi / 2)
            sec = int(clamp((aa + math.pi / 2) / (math.pi / 7), 0, 6))
            course = 0 if v < -8.0 else 1 + int(clamp((v + 8.0) // 11.0, 0, 2))
            light = clamp(0.56 - (u / 34.0) * 0.55 - ((v) / 60.0) * 0.35, 0.0, 1.0)
            idx = int(clamp(round((1.0 - light) * 5.0), 0, len(DOME_TONES) - 1))
            idx = int(clamp(idx + ((hash2(sec * 3 + course, 7, 61) % 3) - 1), 0, len(DOME_TONES) - 1))
            col = DOME_TONES[idx]
            arch.set(x, y, col)
    # seams in arch (neighbour key difference) - simple: radial lines computed above, approximate with local coords
    amap = {}
    for y in range(H):
        for x in range(W):
            if arch.get(x, y) is None:
                continue
            u, v = to_local(x, y)
            if v < -8.0:
                aa = math.atan2(u, -(v + 8.0))
                key = (0, int(clamp((aa + math.pi / 2) / (math.pi / 7), 0, 6)))
                ring = 0
            else:
                key = (1 + int(clamp((v + 8.0) // 9.0, 0, 3)), 0 if u < 0 else 1)
                ring = 1
            amap[(x, y)] = key
    for (x, y), key in amap.items():
        seam = False
        for dx_, dy_ in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nb = amap.get((x + dx_, y + dy_))
            if nb is not None and nb != key:
                seam = True
        if seam:
            base_c = arch.get(x, y)
            # darken
            idx = min(len(DOME_TONES) - 1, DOME_TONES.index(base_c) + 3) if base_c in DOME_TONES else 6
            arch.set(x, y, DOME_TONES[idx])

    # dark indigo inner recess of the arch
    for y in range(H):
        for x in range(W):
            u, v = to_local(x, y)
            ei = (u / 10.5) ** 2 + ((v + 8.0) / 18.0) ** 2
            in_inner = (v < -8.0 and ei <= 1.0) or (-8.0 <= v <= 33.5 and abs(u) <= 10.5)
            if in_inner and v <= 33.5:
                # faint warm ember glow deep inside, low down
                if v > 8.0:
                    t = (v - 8.0) / 25.5
                    col = warm_ramp(0.12 + t * 0.66 + 0.10 * (1 - abs(u) / 10.5))
                else:
                    col = INK2 if v > -8.0 else C("#10173a")
                arch.set(x, y, col)
    # dark inner rim around the doorway recess of the arch
    recess = set()
    for (x, y) in list(amap.keys()):
        for dx_, dy_ in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if (x + dx_, y + dy_) not in amap:
                u, v = to_local(x + dx_, y + dy_)
                if v < 34.0:
                    recess.add((x, y))
                    break
    for (x, y) in recess:
        arch.set(x, y, INK2)
    arch.outline(INK, passes=2)
    art.over(arch)

    # --- fallen snow blocks scattered in the gap and foreground
    def brick(px_, cx_, cy_, w_, h_, tilt=0, seed_=0):
        m = set()
        for y in range(max(0, int(cy_ - h_ - 1)), min(H, int(cy_ + h_ + 2))):
            for x in range(max(0, int(cx_ - w_ - 2)), min(W, int(cx_ + w_ + 3))):
                nx = (x + 0.5 - cx_) / w_
                ny = (y + 0.5 - cy_) / h_
                # rounded rectangle
                if abs(nx) <= 1.0 and abs(ny) <= 1.0:
                    rr = max(0.0, abs(nx) - 0.72) ** 2 * 6 + max(0.0, abs(ny) - 0.6) ** 2 * 6
                    if rr <= 0.5:
                        m.add((x, y))
        if not m:
            return
        ys = [p[1] for p in m]
        ymin, ymax = min(ys), max(ys)
        cool = seed_ in (2, 4, 5)
        for (x, y) in m:
            t = (y - ymin) / max(1, ymax - ymin)
            if t < 0.30:
                col = (C("#dce8fd") if cool else SNOW_HI) if (x + y) % 5 != 0 else SNOW_BRIGHT
            elif t < 0.58:
                col = C("#d3e1fa") if cool else SNOW_BRIGHT
            elif t < 0.80:
                col = mix(SNOW_BRIGHT, SNOW, 0.55) if cool else SNOW
            else:
                col = SNOW_MID if t < 0.92 else mix(SNOW_MID, SNOW_MUTED, 0.6)
            px_.set(x, y, col)
        # seam between two half-blocks
        sx_ = int(round(cx_ + w_ * (0.10 if seed_ % 2 == 0 else -0.15)))
        for y in range(ymin + 2, ymax - 1):
            if (sx_, y) in m:
                px_.set(sx_, y, mix(px_.get(sx_, y), SNOW_SHADE, 0.55))
        for (x, y) in bottom_edge(m):
            px_.set(x, y, mix(px_.get(x, y), SNOW_SHADE, 0.65))
        px_.outline(INK, 1)

        px_.outline(INK, 1)

    # --- drifted snow banks across the base
    drift = Px(W, H)
    snow_heap(drift, [(26, 116, 22, 6.5), (46, 119, 16, 5.0), (10, 119, 8, 3.6)], tones=(SNOW_HI, SNOW_BRIGHT, C("#d8e5fc"), SNOW, SNOW_MID), edge=SNOW_SHADE)
    snow_heap(drift, [(74, 119, 22, 5.5), (92, 117.5, 14, 4.5)], tones=(SNOW_BRIGHT, C("#dce8fd"), SNOW, SNOW_MID, C("#9fb8e8")), edge=SNOW_SHADE)
    snow_heap(drift, [(90, 113, 13, 6.5), (84, 117, 14, 5.0), (99, 116, 10, 4.5)], tones=(SNOW_HI, SNOW_BRIGHT, C("#d8e5fc"), SNOW, SNOW_MID), edge=SNOW_SHADE)
    snow_heap(drift, [(124, 116, 22, 6.0), (108, 118.5, 13, 4.6), (146, 118, 9, 4.0)], tones=(SNOW_BRIGHT, C("#dce8fd"), SNOW, SNOW_MID, C("#9fb8e8")), edge=SNOW_SHADE)
    art.over(drift)
    # outline the ruin (walls + drifted base) once, then lay the fallen blocks on top
    art.outline(INK, passes=2)

    # --- fallen snow blocks scattered over the ruin and drifts (chunky, readable)
    blocks = Px(W, H)
    for spec in [(69, 95, 8.2, 5.2, 6), (36, 111, 9.8, 5.6, 1), (56, 116, 9.0, 5.0, 2),
                 (84, 113, 12.0, 6.4, 3), (110, 116, 8.2, 4.8, 4), (131, 111, 9.5, 5.5, 5)]:
        b = Px(W, H)
        brick(b, spec[0], spec[1], spec[2], spec[3], seed_=spec[4])
        blocks.over(b)
    art.over(blocks)

    # glow around the ember doorway + sparkles
    radial_glow(glow, 96, 93, 15, 12, C("#ffb347"), 70, power=1.8)
    out = Px(W, H)
    out.under(glow)
    out.over(art)
    sp = Px(W, H)
    sparkle(sp, 42, 30, 2, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 128, 54, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 74, 84, 1, color=TEAL_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 18, 82, 1, color=SNOW_BRIGHT, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 104, 76, 0, color=GLOW_L, core=GLOW_W)
    sparkle(sp, 146, 94, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# CAMPFIRE 64x72  anchor 0.5 / 0.88  (pivot 32, 63.36)  -- 4 frames
# --------------------------------------------------------------------------
def tear_mask(px_w, px_h, base_x, base_y, top_y, half_w, lean, phase, seed=0, wob=0.16):
    m = set()
    for y in range(max(0, int(top_y)), min(px_h, int(base_y) + 1)):
        t = (y + 0.5 - top_y) / max(1.0, (base_y - top_y))  # 0 tip .. 1 base
        if t < 0 or t > 1:
            continue
        wprof = (t ** 0.60) * (1.0 - 0.18 * smoothstep(0.72, 1.0, t))
        wobble = 1.0 + wob * math.sin(t * 8.5 + phase + seed)
        half = half_w * wprof * wobble
        ccx = base_x + lean * ((1 - t) ** 1.3) + 1.3 * math.sin(t * 5.5 + phase * 1.7 + seed) * (1 - t)
        for x in range(max(0, int(ccx - half - 1)), min(px_w, int(ccx + half + 2))):
            if abs(x + 0.5 - ccx) <= half:
                m.add((x, y))
    return m


FIRE_FRAMES = [
    # main: (tip, half_w, lean); left tongue: (base_x_off, tip, half_w, lean); right tongue; puffs; embers
    dict(main=(18.5, 9.0, -1.6), left=(-6.5, 34.0, 4.6, -3.6), right=(6.5, 36.0, 4.0, 3.6), puff=None,
         embers=[(26, 13, GLOW, 1), (41, 22, FIRE, 0), (36, 7, GLOW_L, 0), (17, 40, FIRE, 0)]),
    dict(main=(11.5, 10.0, 1.4), left=(-7.0, 32.0, 5.0, -4.2), right=(7.0, 29.5, 4.4, 4.0), puff=(14.0, 4.0, 33.0, 2.2, -0.6),
         embers=[(22, 20, FIRE, 0), (44, 17, GLOW, 1), (31, 5, GLOW_L, 0), (49, 38, FIRE, 0), (15, 28, GLOW_L, 0)]),
    dict(main=(16.5, 10.5, -2.0), left=(-7.5, 28.0, 5.4, -4.6), right=(7.0, 34.5, 4.2, 4.0), puff=None,
         embers=[(24, 10, GLOW_L, 0), (40, 15, FIRE, 0), (29, 8, GLOW, 1), (46, 30, GLOW_L, 0), (18, 44, FIRE, 0)]),
    dict(main=(10.0, 9.4, 2.2), left=(-6.5, 35.0, 4.4, -3.6), right=(7.5, 27.0, 5.2, 4.4), puff=(49.5, 4.4, 30.0, 2.4, 0.7),
         embers=[(27, 16, GLOW, 1), (43, 11, GLOW_L, 0), (35, 6, FIRE, 0), (13, 34, GLOW_L, 0), (51, 22, GLOW, 0)]),
]


def make_fire(frame):
    W, H = 64, 72
    art = Px(W, H)
    glow = Px(W, H)

    radial_glow(glow, 32, 44, 29, 33, C("#ff9d3c"), 60, power=2.0)
    radial_glow(glow, 32, 48, 19, 20, C("#ffe08a"), 56, power=1.8)

    def stone(px_, cx_, cy_, rx_, ry_, glow_side=0.0, seed_=0):
        m = mask_ellipse(px_.w, px_.h, cx_, cy_, rx_, ry_)
        for (x, y) in m:
            nx = (x + 0.5 - cx_) / rx_
            ny = (y + 0.5 - cy_) / ry_
            v = -0.55 * nx - 0.65 * ny  # top-left lit
            if v > 0.42:
                col = ROCK_L
            elif v > 0.08:
                col = ROCK_M
            elif v > -0.32:
                col = ROCK_D
            else:
                col = ROCK_DD
            # highlight pixel
            if v > 0.62:
                col = ROCK_HI
            if glow_side != 0.0 and v > -0.1:
                g = clamp(0.35 + glow_side * nx * 0.5 + 0.3, 0.0, 1.0)
                if g > 0.25:
                    col = mix(col, FIRE, 0.45 * g)
            px_.set(x, y, col)
        px_.outline(INK, 1)

    back = Px(W, H)
    for (sx, sy, rx_, ry_) in [(14.5, 56.0, 5.0, 3.3), (22.0, 53.8, 5.4, 3.4), (32.0, 52.8, 5.8, 3.4), (42.0, 53.8, 5.4, 3.4), (49.5, 56.0, 5.0, 3.3)]:
        stone(back, sx, sy, rx_, ry_, glow_side=sx - 32)
    art.over(back)

    # crossed logs
    logs = Px(W, H)
    for (x0, y0, x1, y1, r) in [(16.0, 54.5, 43.0, 61.5, 3.6), (48.0, 54.5, 21.0, 61.5, 3.6), (25.0, 52.0, 40.0, 53.0, 2.8)]:
        thick_line(logs, x0, y0, x1, y1, r + 0.9, WOOD_D)
        thick_line(logs, x0, y0, x1, y1, r, WOOD_M)
        thick_line(logs, x0 - 0.6, y0 - 1.2, x1 - 0.6, y1 - 1.4, r * 0.62, WOOD)
        thick_line(logs, x0 - 0.9, y0 - 1.8, x1 - 0.9, y1 - 2.0, r * 0.28, WOOD_L)
        # cut ends
        for (ex, ey) in ((x0, y0), (x1, y1)):
            for (x, y) in mask_ellipse(W, H, ex, ey, 2.4, 2.6):
                if logs.opaque(x, y):
                    logs.set(x, y, WOOD_L if (y + 0.5) < ey else mix(WOOD_L, WOOD_M, 0.5))
            logs.set(int(ex), int(ey), WOOD_D)
    logs.outline(INK, 1)
    art.over(logs)

    # flames
    cfg = FIRE_FRAMES[frame]
    fl = Px(W, H)
    base_y = 55.5
    parts = []
    mt, mw, ml = cfg["main"]
    parts.append((32.0, base_y, mt, mw, ml, 0, 0))
    for side, prm in (("left", cfg["left"]), ("right", cfg["right"])):
        off, tip, hw, lean = prm
        parts.append((32.0 + off, base_y - 0.5, tip, hw, lean, 1, 1 if side == "left" else 2))

    outer = set()
    for (bx, by, tip, hw, lean, sd, sd2) in parts:
        outer |= tear_mask(W, H, bx, by, tip, hw, lean, phase=1.0 + frame * 0.9, seed=sd * 2 + sd2)
    if cfg["puff"] is not None:
        px_, py_, ptip, pw, plean = cfg["puff"]
        outer |= tear_mask(W, H, px_, py_, ptip, pw, plean, phase=2.0 + frame, seed=5, wob=0.1)
    for (x, y) in outer:
        col = FIRE_DEEP
        if y >= 52:
            col = mix(FIRE_DEEP, FIRE_RED, 0.55)
        # subtle darker right edge of flames
        if (x + 1, y) not in outer and (x + 1, y - 1) not in outer:
            col = mix(col, FIRE_RED, 0.35)
        fl.set(x, y, col)

    layer2 = set()
    layer3 = set()
    layer4 = set()
    for i, (bx, by, tip, hw, lean, sd, sd2) in enumerate(parts):
        h = by - tip
        m2 = tear_mask(W, H, bx, by - 2.0, tip + h * 0.26, hw * 0.66, lean * 0.8, phase=1.0 + frame * 0.9, seed=sd * 2 + sd2)
        if i == 0 or hw >= 4.6:
            layer2 |= m2
        m3 = tear_mask(W, H, bx, by - 4.5, tip + h * 0.46, hw * 0.40, lean * 0.6, phase=1.0 + frame * 0.9, seed=sd * 2 + sd2)
        if i == 0 or hw >= 5.0:
            layer3 |= m3
        if i == 0:
            m4 = tear_mask(W, H, bx, by - 7.0, tip + h * 0.62, hw * 0.22, lean * 0.4, phase=1.0 + frame * 0.9, seed=0)
            layer4 |= m4
    for (x, y) in layer2 & outer:
        fl.set(x, y, FIRE)
    for (x, y) in layer3 & outer:
        fl.set(x, y, GLOW)
    for (x, y) in layer4 & outer:
        fl.set(x, y, GLOW_L)
        if (x, y - 1) in layer4 and (x, y + 1) in layer4 and y < 44:
            fl.set(x, y, GLOW_W)
    fl.outline(INK, 1)
    art.over(fl)

    # front stones (over the log ends, with fire-lit top)
    front = Px(W, H)
    for (sx, sy, rx_, ry_) in [(10.5, 60.0, 5.4, 3.8), (19.5, 63.0, 5.8, 4.0), (32.0, 64.2, 6.3, 4.0), (44.5, 63.0, 5.8, 4.0), (53.5, 60.0, 5.4, 3.8)]:
        stone(front, sx, sy, rx_, ry_, glow_side=sx - 32)
    # a few snow flecks resting between stones
    front.set(7, 62, SNOW_BRIGHT)
    front.set(25, 67, SNOW)
    front.set(39, 67, SNOW)
    art.over(front)

    out = Px(W, H)
    out.under(glow)
    out.over(art)
    sp = Px(W, H)
    for (ex, ey, col, big) in cfg["embers"]:
        if big:
            sp.set(ex, ey, GLOW_W)
            sp.set(ex - 1, ey, col)
            sp.set(ex + 1, ey, col)
            sp.set(ex, ey - 1, col)
            sp.set(ex, ey + 1, col)
        else:
            sp.set(ex, ey, col)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# CHESTS 56x52  anchor 0.5 / 0.88  (pivot 28, 45.76)
# --------------------------------------------------------------------------
def _chest_body(px_, top_y=30):
    """chunky wooden body with ice-blue metal trim (front view), rows top_y..46"""
    W, H = px_.w, px_.h
    body = mask_rect(W, H, 9, top_y, 47, 47)
    # round the bottom corners
    for (x, y) in list(body):
        if y >= 45 and (x < 11 or x > 44):
            body.discard((x, y))
    for (x, y) in body:
        nx = (x + 0.5 - 28.0) / 19.0
        light = clamp(0.55 - nx * 0.42, 0.0, 1.0)
        vert = clamp((y - top_y) / 17.0, 0.0, 1.0)
        light -= vert * 0.22
        if light > 0.62:
            col = WOOD_L
        elif light > 0.40:
            col = WOOD
        elif light > 0.2:
            col = WOOD_M
        else:
            col = WOOD_D
        # plank seams
        if x in (20, 35) and 11 < x < 45:
            col = WOOD_D
        elif x in (21, 36) and 11 < x < 45:
            col = mix(col, WOOD_L, 0.35)
        # horizontal wood grain ticks
        if (y == 36 and x in (17, 18, 40, 41)) or (y == 41 and x in (15, 16, 42, 43)):
            col = WOOD_D if x < 28 else WOOD_D
        px_.set(x, y, col)
    # ice-blue metal trim bands
    for (x0, x1) in ((10, 15), (41, 46)):
        for y in range(top_y, 47):
            if (x0, y) not in body and (x0 + 1, y) not in body:
                continue
            for x in range(x0, x1):
                if (x, y) not in body:
                    continue
                if x == x0:
                    col = ICE_LIGHT
                elif x == x0 + 1:
                    col = ICE_LIGHT if y < top_y + 9 else ICE
                elif x <= x0 + 3:
                    col = ICE
                elif x == x1 - 1:
                    col = ICE_DEEP
                else:
                    col = ICE_MID
                if y >= 44:
                    col = ICE_DEEP if x >= x0 + 2 else ICE_MID
                px_.set(x, y, col)
        # rivets
        for y in (top_y + 4, top_y + 11):
            px_.set(x0 + 2, y, SNOW_HI)
            px_.set(x0 + 2, y + 1, ICE_DARK)
    # bottom foot shadow
    for (x, y) in bottom_edge(body):
        px_.set(x, y, mix(px_.get(x, y), INK2, 0.55))
    return body


def _lock_star(px_, cx_, cy_):
    # glowing star-shaped lock clasp
    star = set()
    for y in range(int(cy_) - 5, int(cy_) + 6):
        for x in range(int(cx_) - 5, int(cx_) + 6):
            dx = x + 0.5 - cx_
            dy = y + 0.5 - cy_
            if abs(dx) + abs(dy) <= 5.2 and (abs(abs(dx) - abs(dy)) <= 3.4 or abs(dx) <= 1.0 or abs(dy) <= 1.0):
                star.add((x, y))
    for (x, y) in star:
        dx = x + 0.5 - cx_
        dy = y + 0.5 - cy_
        if abs(dx) <= 1.0 and abs(dy) <= 1.0:
            px_.set(x, y, GLOW_W)
        elif dy < -dx * 0.3 and dy < 1.5:
            px_.set(x, y, GLOW_L)
        elif dy > 2.0 or dx > 2.2:
            px_.set(x, y, FIRE)
        else:
            px_.set(x, y, GLOW)
    return star


def make_chest(open_=False):
    W, H = 56, 52
    art = Px(W, H)
    glow = Px(W, H)

    if not open_:
        # ---- closed chest
        body = _chest_body(art, 29)
        # lid: rounded dome
        lid = set()
        for y in range(15, 31):
            for x in range(7, 49):
                nx = (x + 0.5 - 28.0) / 21.0
                ny = (y + 0.5 - 31.0) / 16.0
                if nx * nx + ny * ny <= 1.0:
                    lid.add((x, y))
        lid &= mask_rect(W, H, 7, 0, 49, 31)
        lid = {p for p in lid if p[1] >= 15}
        for (x, y) in lid:
            nx = (x + 0.5 - 28.0) / 21.0
            ny = (31.0 - (y + 0.5)) / 16.0
            # curvature shading: light top-left
            l = 0.50 - nx * 0.42 + ny * 0.38
            if y >= 28:
                l -= 0.18
            if l > 0.72:
                col = C("#e2ad72")
            elif l > 0.52:
                col = WOOD_L
            elif l > 0.30:
                col = WOOD
            elif l > 0.08:
                col = WOOD_M
            else:
                col = WOOD_D
            # plank seams on lid follow the arch (vertical-ish curved)
            ax_ = math.atan2(nx, max(0.05, ny))
            if abs(ax_ + 0.52) < 0.06 or abs(ax_ - 0.52) < 0.06:
                col = WOOD_D
            art.set(x, y, col)
        # metal trim bands over lid
        for (x0, x1) in ((10, 15), (41, 46)):
            for y in range(15, 31):
                for x in range(x0, x1):
                    if (x, y) not in lid:
                        continue
                    col = ICE_LIGHT if x in (x0, x0 + 1) and y < 24 else ICE if x <= x0 + 3 else ICE_MID if x < x1 - 1 else ICE_DEEP
                    if y >= 28:
                        col = ICE_DEEP if x >= x0 + 2 else ICE_MID
                    art.set(x, y, col)
            for y in (18, 25):
                if (x0 + 2, y) in lid:
                    art.set(x0 + 2, y, SNOW_HI)
        # ice-blue rim along lid bottom + top edge of body
        for x in range(7, 49):
            for y in (28, 29, 30):
                if (x, y) in lid or (x, y) in body:
                    if 10 <= x <= 15 or 41 <= x <= 46:
                        art.set(x, y, ICE if y == 28 else ICE_MID if y == 29 else ICE_DEEP)
                    else:
                        art.set(x, y, ICE_LIGHT if y == 28 else ICE if y == 29 else ICE_DEEP)
        # clasp plate + glowing star lock
        plate = mask_ellipse(W, H, 28, 32.5, 5.2, 5.6) | mask_rect(W, H, 23, 28, 33, 33)
        for (x, y) in plate:
            art.set(x, y, ICE_LIGHT if (y <= 29) else ICE if x < 28 else ICE_MID)
        for (x, y) in boundary(plate):
            if y >= 34 or x >= 32 or x <= 24:
                art.set(x, y, ICE_DEEP)
        _lock_star(art, 28.0, 32.0)
        art.outline(INK, passes=2)
        radial_glow(glow, 28, 32, 16, 16, C("#ffe08a"), 86, power=2.0)
        out = Px(W, H)
        out.under(glow)
        out.over(art)
        sp = Px(W, H)
        sparkle(sp, 28, 32, 1, color=GLOW_L, core=GLOW_W, arm_color=GLOW)
        sparkle(sp, 12, 14, 1, color=TEAL_L, core=GLOW_W, arm_color=GLOW_L)
        out.over(sp)
        return out.to_pil()

    # ---- open chest
    body = _chest_body(art, 31)
    # interior golden opening
    for x in range(10, 46):
        for y in range(27, 31):
            fx = 1.0 - abs(x + 0.5 - 28.0) / 19.0
            t = 0.78 + 0.22 * clamp(fx, 0.0, 1.0) - (y - 27) * 0.03
            col = warm_ramp(t)
            art.set(x, y, col)
    # back rim of the opening (ice trim)
    for x in range(10, 46):
        if art.opaque(x, 26) or x in range(10, 46):
            art.set(x, 26, ICE_LIGHT if x % 7 != 0 else SNOW_HI)
        art.set(x, 27, mix(ICE, GLOW, 0.45) if x < 40 else mix(ICE_MID, FIRE, 0.35))
    # front ice rim
    for x in range(9, 47):
        art.set(x, 31, ICE_LIGHT if 16 < x < 40 else ICE)
        art.set(x, 30, FIRE if 16 < x < 40 else ICE_LIGHT)
        if x in (10, 13, 42, 45):
            art.set(x, 30, ICE_LIGHT if x < 28 else ICE)
    # raised lid, tilted back
    lid = Px(W, H)
    lidmask = set()
    for y in range(2, 22):
        for x in range(7, 49):
            nx = (x + 0.5 - 28.0) / 21.0
            # top rounded, bottom slightly narrower (perspective of raised lid)
            if y < 8:
                ry_ = (8.0 - (y + 0.5)) / 6.5
                if abs(nx) > math.sqrt(max(0.0, 1.0 - ry_ * ry_)):
                    continue
            if y >= 15:
                nx2 = (x + 0.5 - 28.0) / 22.5
                if abs(nx2) > 1.0:
                    continue
            lidmask.add((x, y))
    ymin, ymax = 2, 21
    for (x, y) in lidmask:
        nx = (x + 0.5 - 28.0) / 21.0
        ny = (y + 0.5 - 2.0) / 20.0
        l = 0.62 - nx * 0.42 + (1.0 - ny) * 0.18
        if y >= 17:
            # underside / inner face of the raised lid (darker, warm-lit)
            col = mix(WOOD_M, FIRE, 0.25) if (x + y) % 2 == 0 else mix(WOOD_M, FIRE, 0.12)
            if y >= 20:
                col = WOOD_D
        elif l > 0.76:
            col = C("#e2ad72")
        elif l > 0.56:
            col = WOOD_L
        elif l > 0.34:
            col = WOOD
        elif l > 0.12:
            col = WOOD_M
        else:
            col = WOOD_D
        if y < 17:
            ax_ = math.atan2(nx, max(0.08, 1.0 - ny))
            if abs(ax_ + 0.5) < 0.07 or abs(ax_ - 0.5) < 0.07:
                col = WOOD_D
        lid.set(x, y, col)
    # metal trim bands on raised lid
    for (x0, x1) in ((10, 15), (41, 46)):
        for (x, y) in lidmask:
            if x0 <= x < x1 and y < 17:
                col = ICE_LIGHT if x <= x0 + 1 and y < 11 else ICE if x <= x0 + 3 else ICE_MID if x < x1 - 1 else ICE_DEEP
                lid.set(x, y, col)
        for y in (4, 11):
            if (x0 + 2, y) in lidmask:
                lid.set(x0 + 2, y, SNOW_HI)
    # bottom ice rim of lid
    for (x, y) in lidmask:
        if y == 20 or (y == 19 and (x + 1, y + 1) not in lidmask or (x - 1, y + 1) not in lidmask):
            lid.set(x, y, ICE_DEEP if x > 28 else ICE_MID)
    for (x, y) in lidmask:
        if y == 18:
            lid.set(x, y, mix(ICE_LIGHT, GLOW, 0.35) if x < 36 else ICE)
    lid.outline(INK, passes=2)
    # lid sits behind the body rim: draw lid first then body? keep simple: art.over(lid) then repaint body front top rows
    art.over(lid)
    # re-assert front rim + interior strip over lid bottom so lid reads "behind" body
    for x in range(20, 36):
        if art.opaque(x, 27):
            art.set(x, 27, mix(art.get(x, 27), GLOW_L, 0.35))
    # clasp plate (open, hanging on front) + star lock
    plate = mask_ellipse(W, H, 28, 35.0, 5.0, 5.2) | mask_rect(W, H, 23, 31, 33, 36)
    for (x, y) in plate:
        if (x, y) in body or 31 <= y <= 31:
            art.set(x, y, ICE_LIGHT if (y <= 32) else ICE if x < 28 else ICE_MID)
    _lock_star(art, 28.0, 35.0)
    art.outline(INK, passes=2)

    radial_glow(glow, 28, 26, 27, 23, C("#ffc45a"), 92, power=1.9)
    radial_glow(glow, 28, 25, 15, 13, C("#fff0b0"), 92, power=1.7)
    out = Px(W, H)
    out.under(glow)
    out.over(art)
    sp = Px(W, H)
    sparkle(sp, 11, 12, 2, color=GLOW, core=GLOW_W, arm_color=GLOW_L)
    sparkle(sp, 45, 8, 2, color=GLOW, core=GLOW_W, arm_color=GLOW_L)
    sparkle(sp, 28, 11, 2, color=GLOW_L, core=GLOW_W, arm_color=GLOW)
    sparkle(sp, 50, 20, 1, color=TEAL_L, core=GLOW_W, arm_color=GLOW_L)
    sparkle(sp, 6, 23, 1, color=GLOW_L, core=GLOW_W, arm_color=GLOW)
    sparkle(sp, 39, 22, 1, color=GLOW_L, core=GLOW_W, arm_color=GLOW)
    sparkle(sp, 19, 18, 1, color=GLOW_L, core=GLOW_W, arm_color=GLOW)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# SHELTER 144x116  anchor 0.5 / 0.84  (pivot 72, 97.44)
# --------------------------------------------------------------------------
def dilate_steps(seed_set, w, h, steps, valid=None):
    layers = []
    cur = set(seed_set)
    seen = set(seed_set)
    for _ in range(steps):
        nxt = set()
        for (x, y) in cur:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                p = (x + dx, y + dy)
                if 0 <= p[0] < w and 0 <= p[1] < h and p not in seen:
                    if valid is None or valid(*p):
                        nxt.add(p)
                        seen.add(p)
        layers.append(nxt)
        cur = nxt
    return layers


def make_shelter():
    W, H = 144, 116
    art = Px(W, H)
    glow = Px(W, H)
    cx = 72.0
    base_y = 99.0

    def base_bottom(x):
        dx = (x + 0.5 - cx) / 65.0
        return base_y + 3.0 * math.sqrt(max(0.0, 1.0 - dx * dx))

    # ---- snow mound silhouette
    mound = set()
    for (ex, ey, rx_, ry_) in [(70, 66, 62, 44), (50, 58, 37, 37), (98, 72, 33, 33), (70, 82, 64, 23)]:
        mound |= mask_ellipse(W, H, ex, ey, rx_, ry_)
    mound = {p for p in mound if 6 <= p[0] <= 137 and 15 <= p[1] and p[1] + 0.5 <= base_bottom(p[0])}
    tones = [C("#f7fbff"), SNOW_BRIGHT, C("#d6e4fb"), SNOW, C("#b3c8ee"), SNOW_MID, C("#9bb4e5"), SNOW_MUTED]
    for (x, y) in mound:
        nx = (x + 0.5 - 72.0) / 63.0
        ny = (62.0 - (y + 0.5)) / 44.0
        l = 0.56 - 0.42 * nx + 0.30 * ny
        # gentle banding so the mound reads as soft snow
        l += 0.05 * math.sin((x + y * 0.6) * 0.21)
        idx = int(clamp((1.0 - l) * 4.9, 0.0, len(tones) - 0.01))
        art.set(x, y, tones[idx])
    # brighter snow cap on the roof
    snow_heap(
        art,
        [(62, 30, 26, 9), (44, 40, 14, 7), (86, 36, 16, 8), (104, 48, 10, 6), (24, 60, 8, 6)],
        tones=(SNOW_HI, SNOW_BRIGHT, C("#dbe8fd"), SNOW, SNOW_MID),
        edge=SNOW_SHADE,
        cond=lambda x, y: (x, y) in mound,
    )

    # ---- front arch opening
    opening = mask_ellipse(W, H, 72.0, 76.0, 30.0, 31.0) | mask_rect(W, H, 42, 76, 102, 112)
    opening = {p for p in opening if 40 <= p[0] <= 103 and p[1] + 0.5 <= base_bottom(p[0]) - 0.3 and p[1] <= 100}

    for (x, y) in opening:
        if y >= 93:
            if y == 93:
                col = WOOD_L
            elif y == 94:
                col = mix(WOOD_L, WOOD, 0.45)
            elif y == 95:
                col = WOOD
            elif y == 96:
                col = WOOD_D
            elif y <= 98:
                col = WOOD_M
            else:
                col = WOOD_D if y >= 100 else WOOD_M
            if x in (50, 59, 68, 77, 86, 95) and y != 96:
                col = WOOD_D
            warm = 0.46 * clamp(1.0 - abs(x + 0.5 - 72.0) / 36.0, 0.0, 1.0) * (0.55 + 0.45 * (y - 93) / 7.0)
            col = mix(col, GLOW, warm)
            art.set(x, y, col)
        else:
            fy = (y + 0.5 - 45.0) / (93.0 - 45.0)
            fx = 1.0 - abs(x + 0.5 - 72.0) / 32.0
            t = (fy ** 1.45) * (0.74 + 0.36 * clamp(fx, 0.0, 1.0))
            if y >= 88:
                t = max(t, 0.80 + 0.16 * clamp(fx, 0.0, 1.0))
            art.set(x, y, warm_ramp(t))

    # ---- dark recess frame around the opening + warm bounce light on the rim
    rim_layers = dilate_steps(opening, W, H, 9, valid=lambda x, y: (x, y) in mound)
    for i, layer in enumerate(rim_layers):
        for (x, y) in layer:
            if i < 2:
                art.set(x, y, INK2 if i == 0 else C("#121a40"))
            elif i < 8:
                w = (1.0 - (i - 2) / 7.5)
                art.set(x, y, mix(art.get(x, y), C("#ffd28a"), 0.62 * w))

    # ---- icicles hanging from the upper-left of the arch
    for (ix, iy, ilen, iw) in [(52, 52, 7, 2.4), (57, 49, 5, 2.0), (62, 47, 6, 2.0), (47, 57, 5, 2.0), (67, 46, 4, 1.8)]:
        for t in range(ilen):
            hw_ = iw * (1.0 - t / (ilen + 0.5))
            for x in range(int(ix - hw_), int(ix + hw_) + 1):
                if abs(x + 0.5 - ix) <= hw_ and (x, iy + t) in opening:
                    art.set(x, iy + t, ICE_LIGHT if x + 0.5 < ix - 0.2 else ICE)
            if ilen - t <= 1:
                if (int(ix), iy + t) in opening:
                    art.set(int(ix), iy + t, ICE_LIGHT)

    # ---- cosy stool inside on the right
    stool = Px(W, H)
    sm = mask_rect(W, H, 82, 89, 96, 95) | mask_ellipse(W, H, 89, 89, 7.2, 2.6)
    sm = {p for p in sm if p in opening or ((83 <= p[0] <= 95) and p[1] in (96, 97))}
    for (x, y) in sm:
        if y <= 90:
            col = WOOD_L if x < 89 else mix(WOOD_L, WOOD, 0.5)
        elif y <= 93:
            col = WOOD
        elif y == 94:
            col = WOOD_M
        else:
            col = WOOD_D
        art.set(x, y, col)
    for (x, y) in sm:
        if (x - 1, y) not in sm or (x + 1, y) not in sm or (x, y + 1) not in sm:
            if y >= 91 or x <= 83 or x >= 94:
                art.set(x, y, mix(art.get(x, y), INK, 0.55))

    # ---- fur blanket draped in the left of the nook
    blanket = (mask_ellipse(W, H, 54, 86, 13, 12) | mask_ellipse(W, H, 60, 95, 17, 6.5) | mask_ellipse(W, H, 51, 95, 11, 5.0))
    blanket = {p for p in blanket if p in opening}
    fur = [C("#ffe9c8"), C("#ffe0b4"), C("#e5a86e"), C("#d18e5e"), C("#b06a50"), C("#8f4f4c")]
    for (x, y) in blanket:
        s = (y + 0.5) * 0.95 + 2.4 * math.sin((x + 0.5) * 0.30 + 0.6) + (x - 54) * 0.06
        idx = int(s) % 6
        col = fur[idx]
        if idx == 1 and (x + y) % 3 == 0:
            col = C("#fff2da")
        art.set(x, y, col)
    for (x, y) in blanket:
        up_ = (x, y - 1) in blanket
        dn_ = (x, y + 1) in blanket
        lf_ = (x - 1, y) in blanket
        rt_ = (x + 1, y) in blanket
        if not dn_:
            art.set(x, y, C("#6f3a46") if x % 2 == 0 else C("#9a5450"))
        elif not lf_ or not up_:
            art.set(x, y, mix(art.get(x, y), C("#7d4048"), 0.55))

    # ---- cosy hanging lantern inside the nook
    lant = Px(W, H)
    lx0 = 88
    for y in range(49, 55):
        lant.set(lx0 + 2, y, NIGHT_LL if y % 2 == 0 else NIGHT_L)
    for x in range(lx0, lx0 + 5):
        lant.set(x, 55, NIGHT_L if x < lx0 + 4 else NIGHT)
    for x in range(lx0 - 1, lx0 + 6):
        lant.set(x, 56, NIGHT_L if x < lx0 + 4 else NIGHT)
    for y in range(57, 64):
        lant.set(lx0 - 1, y, NIGHT_L if y < 61 else NIGHT)
        lant.set(lx0, y, GLOW_L if 58 <= y <= 61 else GLOW)
        lant.set(lx0 + 1, y, GLOW_W if 58 <= y <= 61 else GLOW_L)
        lant.set(lx0 + 2, y, GLOW_W if 58 <= y <= 61 else GLOW)
        lant.set(lx0 + 3, y, GLOW if y < 62 else FIRE)
        lant.set(lx0 + 4, y, FIRE if y < 63 else FIRE_DEEP)
    # remove any lantern pixels outside the opening
    for y in range(H):
        for x in range(W):
            if lant.d[y][x] is not None and (x, y) not in opening and y > 50:
                lant.d[y][x] = None
    lant.outline(INK, 1)
    art.over(lant)
    # warm light on the blanket / arch from the lantern
    for (x, y) in opening:
        d = math.hypot(x + 0.5 - 91.0, y + 0.5 - 60.0)
        if 6 < d < 17 and art.opaque(x, y):
            art.set(x, y, mix(art.get(x, y), C("#ffd27a"), 0.22 * (1.0 - (d - 6) / 11.0)))

    # ---- fur blanket corner spilling out over the snow at lower-left
    flap = (mask_ellipse(W, H, 43, 96, 9, 7.5) | mask_ellipse(W, H, 38, 99, 6, 4.0))
    flap = {p for p in flap if p in mound and p not in opening and p[1] <= 103}
    fl_px = Px(W, H)
    for (x, y) in flap:
        s = (y + 0.5) * 0.95 + 2.4 * math.sin((x + 0.5) * 0.30 + 0.6) + (x - 54) * 0.06
        fl_px.set(x, y, fur[int(s) % 6])
    for (x, y) in flap:
        if (x, y + 1) not in flap:
            fl_px.set(x, y, C("#6f3a46") if x % 2 == 0 else C("#9a5450"))
    fl_px.outline(INK, 1)
    # only keep the flap below the arch so it reads as spilling over the rim
    art.over(fl_px)

    # ---- timber A-frame poles in front of the mound
    poles = Px(W, H)
    for (x0, y0, x1, y1) in [(19.0, 100.0, 58.0, 21.0), (125.0, 100.0, 86.0, 21.0)]:
        thick_line(poles, x0, y0, x1, y1, 4.9, WOOD_D)
        thick_line(poles, x0, y0, x1, y1, 3.7, WOOD)
        thick_line(poles, x0 - 0.4, y0 - 1.0, x1 - 0.4, y1 - 1.0, 2.2, WOOD_M if (x0 > 72) else WOOD)
        thick_line(poles, x0 - 1.0, y0 - 1.6, x1 - 1.0, y1 - 1.6, 1.1, WOOD_L)
    # lashing rope where the poles cross
    for (x, y) in [(69, 21), (70, 22), (71, 23), (72, 24), (73, 25), (74, 26), (75, 26), (76, 25), (77, 24), (65, 26), (66, 27), (67, 28)]:
        poles.set(x, y, C("#e9c27a") if (x + y) % 2 == 0 else WOOD_D)
    poles.outline(INK, passes=2)
    art.over(poles)

    # ---- snow lumps resting on the poles and roof ridge
    snow_heap(art, [(72, 21, 17, 6.5), (61, 24, 9, 5.0), (84, 23, 9, 5.0), (72, 18, 9, 4.0)],
              tones=(SNOW_HI, SNOW_BRIGHT, C("#dbe8fd"), SNOW, SNOW_MID), edge=SNOW_SHADE)
    snow_heap(art, [(37, 55, 7.5, 4.4), (32, 46, 5.5, 3.4), (107, 59, 7.5, 4.4), (112, 48, 5.5, 3.4), (27, 86, 6.0, 3.6), (116, 83, 6.0, 3.6), (21, 97, 8.0, 4.2), (123, 97, 8.0, 4.2)],
              tones=(SNOW_HI, SNOW_BRIGHT, C("#d8e5fc"), SNOW, SNOW_MID), edge=SNOW_SHADE)
    # ground drifts at the feet of the poles
    snow_heap(art, [(16, 101, 12, 4.5), (128, 101, 12, 4.5)],
              tones=(SNOW_HI, SNOW_BRIGHT, C("#d8e5fc"), SNOW, SNOW_MID), edge=SNOW_SHADE)

    # ---- global 2px ink outline
    art.outline(INK, passes=2)

    # ---- warm glow halo behind the sprite
    radial_glow(glow, 72, 70, 62, 52, C("#ffb347"), 52, power=2.0)
    radial_glow(glow, 90, 59, 16, 16, C("#ffe08a"), 84, power=1.9)

    out = Px(W, H)
    out.under(glow)
    out.over(art)
    sp = Px(W, H)
    sparkle(sp, 30, 22, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 122, 38, 1, color=TEAL_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 91, 58, 0, color=GLOW_L, core=GLOW_W)
    sparkle(sp, 56, 17, 0, color=GLOW_L, core=GLOW_W)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# PINES 96x124  anchor 0.5 / 0.9  (pivot 48, 111.6)  -- 3 variants
# --------------------------------------------------------------------------
PINE_TONES = [PINE_HI, PINE_L, PINE_M, PINE_D, PINE_DD, PINE_DDD]


def _tier_mask(W, H, top, bot, hw, tx):
    m = set()
    for y in range(int(top), int(bot) + 1):
        f = (y + 0.5 - top) / (bot - top)
        if f < 0:
            continue
        half = hw * (min(1.0, f) ** 0.80)
        for x in range(int(tx - half - 1), int(tx + half + 2)):
            if abs(x + 0.5 - tx) <= half:
                m.add((x, y))
    n = max(2, int(round(hw / 7.5)))
    wl = 2 * hw / n
    lr = wl * 0.56
    for j in range(n):
        lcx = tx - hw + wl * (j + 0.5)
        lcy = bot - lr * 0.30
        m |= mask_ellipse(W, H, lcx, lcy, wl * 0.5, lr + 1.2)
    return m


def _draw_pine_tier(px_, W, H, top, bot, hw, tx, k, snow_depth=0.46):
    m = _tier_mask(W, H, top, bot, hw, tx)
    snow = set()
    for (x, y) in m:
        nx = clamp((x + 0.5 - tx) / hw, -1.0, 1.0)
        f = clamp((y + 0.5 - top) / (bot + 4.0 - top), 0.0, 1.0)
        val = 0.50 - 0.50 * nx + (1.0 - f) * 0.10
        idx = int(clamp(round((1.0 - val) * 5.0), 0, 5))
        col = PINE_TONES[idx]
        # branch texture: little diagonal light strokes on the lit side, dark notches on the right
        hval = hash2(x, y, 101 + k * 17)
        if nx < 0.15 and hval % 29 == 0:
            col = PINE_L if idx >= 2 else PINE_HI
        elif nx > 0.25 and hval % 37 == 0:
            col = PINE_DDD
        # slightly darker band right below snow boundary (snow shadow)
        sf = (y + 0.5 - top) / (bot - top)
        depth = snow_depth + 0.11 * math.sin((x + 0.5) * 0.42 + k * 1.9) + 0.10 * (-nx)
        depth = clamp(depth, 0.18, 0.68)
        if sf < depth:
            q = sf / depth
            if q < 0.40:
                scol = SNOW_HI
            elif q < 0.72:
                scol = SNOW_BRIGHT
            elif q < 0.92:
                scol = C("#d3e1fa")
            else:
                scol = SNOW_MID
            # warm top-left tint on snow
            if nx < -0.25 and q < 0.5:
                scol = mix(scol, C("#fff3d6"), 0.30)
            px_.set(x, y, scol)
            snow.add((x, y))
        else:
            if sf < depth + 0.05 and (x, y) not in snow:
                col = mix(col, C("#0a2438"), 0.30)
            px_.set(x, y, col)
    # 1px soft blue underside on the snow edge
    for (x, y) in bottom_edge(snow):
        if (x, y + 1) in m:
            px_.set(x, y, C("#a3bce9") if (x + y) % 2 == 0 else SNOW_MUTED)
    return m, snow


def make_pine(variant):
    W, H = 96, 124
    art = Px(W, H)
    glow = Px(W, H)
    if variant == 0:
        tiers = [(56.0, 103.0, 38.0, 48.0), (30.0, 77.0, 30.0, 48.0), (5.0, 45.0, 21.0, 48.0)]
        depths = [0.44, 0.48, 0.52]
    elif variant == 1:
        tiers = [(66.0, 105.0, 41.0, 48.0), (41.0, 83.0, 33.0, 48.0), (21.0, 53.0, 24.5, 48.0)]
        depths = [0.46, 0.50, 0.56]
    else:
        tiers = [(69.0, 105.0, 33.0, 49.0), (46.0, 86.0, 27.0, 47.5), (26.0, 65.0, 22.0, 49.5), (4.0, 42.0, 16.0, 48.0)]
        depths = [0.44, 0.46, 0.50, 0.58]

    # trunk
    for y in range(100, 113):
        for x in range(43, 53):
            col = WOOD_M if 45 <= x <= 49 else WOOD_D
            if x == 46 and y > 104:
                col = WOOD
            if x >= 50:
                col = WOOD_DD if x == 51 else WOOD_D
            art.set(x, y, col)

    for k, ((top, bot, hw, tx), d) in enumerate(zip(tiers, depths)):
        _draw_pine_tier(art, W, H, top, bot, hw, tx, k, snow_depth=d)

    # ground snow mound at the foot
    snow_heap(art, [(48, 111.5, 26, 5.2), (33, 113.5, 12, 4.0), (64, 113.5, 11, 4.2), (48, 113.5, 16, 3.8)],
              tones=(SNOW_HI, SNOW_BRIGHT, C("#d6e4fb"), SNOW, SNOW_MID), edge=SNOW_SHADE)

    art.outline(INK, passes=2)

    out = Px(W, H)
    # fairy lights glow behind art for pine_2
    if variant == 2:
        lights = [
            (38, 33, GLOW), (59, 27, PINK), (33, 55, TEAL), (65, 52, GLOW), (26, 82, GLOW),
            (69, 78, PINK), (38, 73, TEAL), (45, 99, GLOW), (74, 96, TEAL), (22, 100, GLOW),
        ]
        radial_glow(glow, 48, 64, 50, 62, C("#ffcf70"), 26, power=2.2)
        for (lx, ly, col) in lights:
            radial_glow(glow, lx + 0.5, ly + 0.5, 6.5, 6.5, col, 96, power=2.0)
        out.under(glow)
    out.over(art)
    sp = Px(W, H)
    if variant == 2:
        for (lx, ly, col) in lights:
            sp.set(lx, ly, GLOW_W)
            for ox, oy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                sp.set(lx + ox, ly + oy, col)
            sp.set(lx, ly, GLOW_W)
        sparkle(sp, 30, 18, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
        sparkle(sp, 75, 44, 1, color=TEAL_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    else:
        sparkle(sp, 44, 22, 1, color=SNOW_BRIGHT, core=GLOW_W, arm_color=GLOW_L) if variant == 0 else sparkle(sp, 39, 38, 1, color=SNOW_BRIGHT, core=GLOW_W, arm_color=GLOW_L)
        sparkle(sp, 66, 86, 0, color=GLOW_L, core=GLOW_W)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# ROCKS 76x60  anchor 0.5 / 0.86  (pivot 38, 51.6)  -- 2 variants
# --------------------------------------------------------------------------
def _boulder(px_, cx_, cy_, rx_, ry_, seed=0, cap=True, snow_tone=1.0):
    W, H = px_.w, px_.h
    m = mask_ellipse(W, H, cx_, cy_, rx_, ry_)
    # flatten the bottom slightly
    m = {p for p in m if p[1] + 0.5 <= cy_ + ry_ - (0.10 * ry_ * (1.0 - abs(p[0] + 0.5 - cx_) / rx_))}
    for (x, y) in m:
        nx = (x + 0.5 - cx_) / rx_
        ny = (cy_ - (y + 0.5)) / ry_
        l = 0.5 - 0.55 * nx + 0.42 * ny
        # faceted planes: quantize nudged by noise
        l += ((hash2(x, y, 31 + seed) % 9) - 4) * 0.012
        if l > 0.80:
            col = ROCK_HI
        elif l > 0.56:
            col = ROCK_L
        elif l > 0.30:
            col = ROCK_M
        elif l > 0.02:
            col = ROCK_D
        else:
            col = ROCK_DD
        px_.set(x, y, col)
    # a couple of chunky crack / facet lines
    for t in range(int(rx_ * 0.9)):
        fx = int(cx_ + rx_ * 0.28 + t * 0.45)
        fy = int(cy_ - ry_ * 0.12 + t * 0.75)
        if (fx, fy) in m and (fx, fy + 1) in m:
            px_.set(fx, fy, mix(px_.get(fx, fy), ROCK_DD, 0.6))
    # snow cap on top
    if cap:
        capm = set()
        prof = []
        for x in range(int(cx_ - rx_ - 1), int(cx_ + rx_ + 2)):
            nx = (x + 0.5 - cx_) / rx_
            if abs(nx) >= 0.985:
                prof.append((x, None))
                continue
            ytop = cy_ - ry_ * math.sqrt(max(0.0, 1.0 - nx * nx))
            depth = ry_ * (0.40 + 0.10 * math.sin(nx * 6.0 + seed) - 0.07 * nx)
            ybot = ytop + depth
            prof.append((x, (ytop, ybot)))
        for x, pr in prof:
            if pr is None:
                continue
            ytop, ybot = pr
            for y in range(int(ytop) - 1, int(ybot) + 2):
                if (x, y) in m and y + 0.5 <= ybot:
                    capm.add((x, y))
        ys = [p[1] for p in capm]
        if capm:
            ymin, ymax = min(ys), max(ys)
            for (x, y) in capm:
                nx = (x + 0.5 - cx_) / rx_
                q = (y + 0.5 - (ymin)) / max(1.0, (ymax - ymin))
                q += 0.22 * nx
                if q < 0.36:
                    col = SNOW_HI
                elif q < 0.66:
                    col = SNOW_BRIGHT
                elif q < 0.88:
                    col = C("#d5e3fb")
                else:
                    col = SNOW_MID
                px_.set(x, y, col)
            for (x, y) in bottom_edge(capm):
                px_.set(x, y, C("#a7bfeb") if (x + y) % 2 == 0 else SNOW_MUTED)
    return m


def make_rock(variant):
    W, H = 76, 60
    art = Px(W, H)
    if variant == 0:
        _boulder(art, 11.5, 49.5, 6.5, 4.8, seed=3, cap=False)
        _boulder(art, 53.0, 45.5, 14.0, 10.5, seed=2)
        _boulder(art, 32.0, 36.5, 24.0, 19.5, seed=1)
    else:
        _boulder(art, 61.0, 50.0, 7.5, 5.2, seed=6, cap=False)
        _boulder(art, 25.0, 41.0, 18.0, 15.5, seed=4)
        _boulder(art, 48.0, 36.5, 19.5, 20.0, seed=5)
    # small snow drift at the base
    snow_heap(art, [(12, 53.5, 10, 3.6), (63, 54, 10, 3.4)],
              tones=(SNOW_HI, SNOW_BRIGHT, C("#d8e5fc"), SNOW, SNOW_MID), edge=SNOW_SHADE)
    art.outline(INK, passes=2)
    out = Px(W, H)
    out.over(art)
    sp = Px(W, H)
    if variant == 0:
        sparkle(sp, 22, 20, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
        sparkle(sp, 55, 35, 0, color=TEAL_L, core=GLOW_W)
    else:
        sparkle(sp, 51, 15, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
        sparkle(sp, 18, 26, 0, color=TEAL_L, core=GLOW_W)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# ICE CRYSTAL CLUSTERS 76x68  anchor 0.5 / 0.86  (pivot 38, 58.48)
# --------------------------------------------------------------------------
def _crystal(px_, tx, ty, bx, by, hw, shoulder=0.34, sh=0.74, warm=False):
    sx = tx + (bx - tx) * shoulder
    sy = ty + (by - ty) * shoulder
    pts = [(bx - hw, by), (sx - hw * sh, sy), (tx, ty), (sx + hw * sh, sy), (bx + hw, by)]
    m = mask_poly(px_.w, px_.h, pts)
    ridge_bx = bx + hw * 0.04
    mset = set()
    for (x, y) in m:
        py_ = y + 0.5
        if py_ < sy:
            t = (py_ - ty) / max(1e-3, (sy - ty))
            half = hw * sh * t
            cen = tx + (sx - tx) * t
        else:
            t = (py_ - sy) / max(1e-3, (by - sy))
            half = hw * sh + (hw - hw * sh) * t
            cen = sx + (bx - sx) * t
        if half <= 0.2:
            continue
        u = (x + 0.5 - cen) / half  # -1 left edge .. +1 right edge; ridge near 0
        u += 0.04
        if u < -0.62:
            col = C("#dcf6ff") if not warm else C("#e6f8ff")
        elif u < -0.14:
            col = ICE_LIGHT
        elif u <= 0.06:
            col = SNOW_HI
        elif u < 0.40:
            col = ICE
        elif u < 0.74:
            col = ICE_MID
        else:
            col = ICE_DEEP
        # bottom gets a touch deeper
        if py_ > by - 5:
            col = mix(col, ICE_DEEP, 0.30)
        px_.set(x, y, col)
        mset.add((x, y))
    # crisp inner sparkle line on the lit facet
    return mset


def make_ice(variant):
    W, H = 76, 68
    art = Px(W, H)
    glow = Px(W, H)
    radial_glow(glow, 38, 32, 36, 32, C("#7fd8ff"), 44, power=2.0)

    if variant == 0:
        specs = [
            (18.0, 27.0, 28.0, 57.0, 8.5),
            (59.0, 24.0, 50.0, 57.0, 9.0),
            (39.0, 7.0, 38.0, 58.0, 12.5),
            (65.0, 46.0, 62.0, 58.0, 4.0),
            (11.0, 45.0, 14.0, 58.0, 4.5),
            (48.0, 52.0, 47.0, 59.0, 5.5),
        ]
    else:
        specs = [
            (22.0, 21.0, 21.0, 57.0, 10.5),
            (63.0, 33.0, 60.0, 58.0, 6.5),
            (15.0, 42.0, 15.0, 58.0, 5.0),
            (34.0, 45.0, 33.0, 59.0, 6.0),
            (48.0, 9.0, 44.0, 58.0, 12.0),
            (10.0, 50.0, 10.0, 58.0, 3.0),
        ]
    crystals = Px(W, H)
    for (tx, ty, bx, by, hw) in specs:
        _crystal(crystals, tx, ty, bx, by, hw)
    crystals.outline(INK, passes=2)
    art.over(crystals)

    # snow / ice rubble mound at the base
    base = Px(W, H)
    snow_heap(base, [(14, 59.5, 12, 4.6), (33, 60.5, 15, 5.0), (52, 60.0, 14, 4.8), (66, 58.5, 9, 3.8)],
              tones=(SNOW_HI, SNOW_BRIGHT, C("#d4e8fd"), C("#b4d8f6"), C("#93c4ee")), edge=C("#6fa8e0"))
    base.outline(INK, passes=2)
    art.over(base)

    out = Px(W, H)
    out.under(glow)
    out.over(art)
    sp = Px(W, H)
    if variant == 0:
        sparkle(sp, 39, 9, 2, color=ICE_LIGHT, core=GLOW_W, arm_color=ICE_LIGHT)
        sparkle(sp, 18, 28, 1, color=ICE_LIGHT, core=GLOW_W, arm_color=ICE_LIGHT)
        sparkle(sp, 60, 26, 1, color=GLOW_L, core=GLOW_W, arm_color=ICE_LIGHT)
        sparkle(sp, 48, 12, 0, color=GLOW_W, core=GLOW_W)
        sparkle(sp, 70, 38, 0, color=TEAL_L, core=GLOW_W)
    else:
        sparkle(sp, 48, 11, 2, color=ICE_LIGHT, core=GLOW_W, arm_color=ICE_LIGHT)
        sparkle(sp, 21, 23, 1, color=GLOW_L, core=GLOW_W, arm_color=ICE_LIGHT)
        sparkle(sp, 63, 34, 1, color=ICE_LIGHT, core=GLOW_W, arm_color=ICE_LIGHT)
        sparkle(sp, 33, 24, 0, color=GLOW_W, core=GLOW_W)
        sparkle(sp, 12, 42, 0, color=TEAL_L, core=GLOW_W)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# SMALL GROUND DECORATIONS (soft, non-solid, transparent)
# --------------------------------------------------------------------------
SOFT_SNOW = (SNOW_HI, SNOW_BRIGHT, C("#dce8fd"), SNOW, SNOW_MID, C("#a3bce9"))


def make_drift(variant):
    W, H = 56, 28
    art = Px(W, H)
    if variant == 0:
        m = snow_heap(art, [(22, 19.0, 17, 7.5), (36, 21.5, 14, 5.5), (10, 22.0, 7, 3.2), (48, 23.0, 6, 2.4)],
                      tones=SOFT_SNOW, edge=C("#93addf"))
        lines = [((13, 15), (20, 12), (27, 13)), ((30, 16), (36, 14), (41, 16))]
    else:
        m = snow_heap(art, [(27, 18.0, 13, 9.5), (42, 21.5, 11, 5.2), (13, 23.0, 7, 3.2), (49, 24.0, 5, 2.4), (19, 13.0, 5.5, 3.2)],
                      tones=SOFT_SNOW, edge=C("#93addf"))
        lines = [((20, 11), (26, 9), (32, 12)), ((36, 18), (42, 16), (47, 19))]
    # wind-sculpted highlight ridges
    for pts in lines:
        for i in range(len(pts) - 1):
            x0, y0 = pts[i]
            x1, y1 = pts[i + 1]
            steps = max(abs(x1 - x0), abs(y1 - y0))
            for s in range(steps + 1):
                x = int(round(x0 + (x1 - x0) * s / steps))
                y = int(round(y0 + (y1 - y0) * s / steps))
                if (x, y) in m and art.opaque(x, y):
                    art.set(x, y, SNOW_HI)
                    if (x, y + 1) in m:
                        art.set(x, y + 1, mix(art.get(x, y + 1), SNOW_MUTED, 0.45))
    # soft teal shadow glint at the lee end
    for (x, y) in [(46, 24), (47, 24), (48, 25), (37, 25), (38, 25)]:
        if (x, y) in m:
            art.set(x, y, mix(art.get(x, y), TEAL, 0.25))
    sp = Px(W, H)
    if variant == 0:
        sparkle(sp, 29, 13, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
        sparkle(sp, 41, 19, 0, color=GLOW_L, core=GLOW_W)
    else:
        sparkle(sp, 25, 10, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
        sparkle(sp, 44, 18, 0, color=TEAL_L, core=GLOW_W)
    art.over(sp)
    return art.to_pil()


def _twig(px_, x0, y0, x1, y1, r=1.7, seed=0, bud=None):
    thick_line(px_, x0, y0, x1, y1, r + 0.9, WOOD_D)
    thick_line(px_, x0, y0, x1, y1, r, WOOD)
    thick_line(px_, x0 - 0.5, y0 - 0.7, x1 - 0.5, y1 - 0.7, r * 0.5, WOOD_L)


def make_twig(variant):
    W, H = 44, 24
    art = Px(W, H)
    snow_base = Px(W, H)
    if variant == 0:
        snow_heap(snow_base, [(13, 19.0, 10, 3.8), (24, 20.5, 7, 3.0)], tones=SOFT_SNOW, edge=C("#93addf"))
        tw = Px(W, H)
        _twig(tw, 6.0, 18.5, 35.0, 7.5, 1.9)
        _twig(tw, 20.5, 12.5, 25.0, 4.0, 1.3)
        _twig(tw, 14.0, 15.5, 12.0, 8.5, 1.25)
        _twig(tw, 29.0, 9.8, 37.5, 11.5, 1.15)
        # cute little evergreen buds
        tw.set(24, 3, TEAL)
        tw.set(25, 3, TEAL_L)
        tw.set(23, 4, TEAL_D)
        tw.set(11, 8, TEAL)
        tw.set(12, 8, TEAL_L)
        tw.set(10, 7, PINE_L)
        tw.set(36, 6, PINE_L)
        tw.set(37, 6, PINE_M)
        tw.outline(INK, 1)
        art.over(snow_base)
        # tuck the twig base into the snow: composite twig then re-lay a tiny snow lip over its foot
        art.over(tw)
        snow_heap(art, [(9, 19.5, 5.5, 2.6), (13, 20.5, 4.0, 2.0)], tones=(SNOW_HI, SNOW_BRIGHT, SNOW, SNOW_MID), edge=C("#93addf"))
    else:
        snow_heap(snow_base, [(14, 19.5, 10, 3.6), (27, 20.5, 6, 2.8)], tones=SOFT_SNOW, edge=C("#93addf"))
        tw = Px(W, H)
        _twig(tw, 7.0, 19.5, 34.0, 10.0, 1.6)
        # pine needles along the sprig
        for (nx_, ny_, ang, ln) in [(13, 16.5, -70, 5.5), (16, 15.5, 55, 5.5), (20, 14.0, -65, 6.0), (23, 13.0, 55, 5.5),
                                    (27, 11.7, -60, 5.5), (30, 10.8, 50, 5.0), (33, 9.8, -45, 4.5), (35, 9.2, 20, 4.0)]:
            ex = nx_ + math.cos(math.radians(ang)) * ln
            ey = ny_ + math.sin(math.radians(ang)) * ln
            thick_line(tw, nx_, ny_, ex, ey, 1.35, PINE_D)
            thick_line(tw, nx_, ny_ - 0.4, ex, ey - 0.4, 0.85, PINE_L)
            tw.set(int(round(ex)), int(round(ey)) - 1, PINE_HI if (nx_ + ny_) % 2 == 0 else TEAL)
        _twig(tw, 7.0, 19.5, 34.0, 10.0, 1.0)
        tw.outline(INK, 1)
        art.over(snow_base)
        art.over(tw)
        snow_heap(art, [(9, 20.0, 5.5, 2.5)], tones=(SNOW_HI, SNOW_BRIGHT, SNOW, SNOW_MID), edge=C("#93addf"))
    return art.to_pil()


def make_footprints():
    W, H = 48, 30
    art = Px(W, H)
    rng = random.Random(77)
    for t in range(6):
        cx = 9.0 + t * 5.9
        cy = 20.5 - t * 2.15 + 2.2 * math.sin(t * 0.95 + 0.3)
        side = 1 if t % 2 == 0 else -1
        px_ = cx + side * 2.1 * 0.34
        py_ = cy + side * 2.1 * 0.94
        ix, iy = int(round(px_)), int(round(py_))
        # rotated slightly along the trail: 3 toe beans + heel pad
        ink = C("#6f88c6")
        ink2 = C("#5d77b8")
        rim = C("#8198d2")
        for (ox, oy) in [(0, 1), (1, 1), (0, 2), (1, 2)]:
            art.set(ix + ox - 1, iy + oy, ink)
            if ox == 0 and oy == 2:
                art.set(ix + ox - 1, iy + oy, ink2)
        for (ox, oy) in [(-2, -1), (-1, -2), (1, -2), (2, -2), (0, -1), (1, -1), (3, -1)]:
            art.set(ix + ox, iy + oy, ink)
        # highlight rim under the heel (snow catching light)
        art.set(ix - 1, iy + 3, rim)
        art.set(ix + 1, iy + 3, rim)
        art.set(ix + 2, iy + 1, rim)
    return art.to_pil()


def make_shard(variant):
    W, H = 34, 34
    art = Px(W, H)
    glow = Px(W, H)
    radial_glow(glow, 17, 16, 16, 16, C("#7fd8ff"), 46, power=2.0)
    cr = Px(W, H)
    if variant == 0:
        _crystal(cr, 9.5, 13.0, 11.5, 29.0, 3.7)
        _crystal(cr, 24.0, 15.0, 22.5, 29.0, 3.6)
        _crystal(cr, 16.5, 5.0, 17.0, 29.5, 5.2)
        sp_top = (17, 6)
    else:
        _crystal(cr, 12.0, 8.5, 15.0, 29.5, 4.6)
        _crystal(cr, 7.0, 19.0, 8.0, 29.0, 2.6)
        _crystal(cr, 23.5, 6.0, 20.5, 29.5, 5.0)
        sp_top = (24, 7)
    cr.outline(INK, passes=2)
    art.over(cr)
    base = Px(W, H)
    snow_heap(base, [(12, 29.0, 7, 2.4), (22, 29.2, 7.5, 2.5), (17, 29.2, 6, 2.3)],
              tones=(SNOW_HI, SNOW_BRIGHT, C("#d4e8fd"), C("#b4d8f6"), C("#93c4ee")), edge=C("#6fa8e0"))
    base.outline(INK, passes=2)
    art.over(base)
    out = Px(W, H)
    out.under(glow)
    out.over(art)
    sp = Px(W, H)
    sparkle(sp, sp_top[0], sp_top[1], 1, color=ICE_LIGHT, core=GLOW_W, arm_color=ICE_LIGHT)
    if variant == 0:
        sparkle(sp, 6, 26, 0, color=GLOW_L, core=GLOW_W)
    else:
        sparkle(sp, 28, 24, 0, color=TEAL_L, core=GLOW_W)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# ENTRY RING 128x64  anchor 0.5 / 0.5  (fx; renderer pulses alpha)
# --------------------------------------------------------------------------
def make_entry_ring():
    W, H = 128, 64
    cx, cy, rx, ry = 64.0, 32.0, 54.0, 24.0
    out = Px(W, H)
    for y in range(H):
        for x in range(W):
            dx = x + 0.5 - cx
            dy = y + 0.5 - cy
            rr = math.hypot(dx / rx, dy / ry)
            if rr < 1e-6:
                continue
            # approximate signed radial distance in pixels to the ring centreline
            h = math.hypot(dx, dy)
            q = h * (1.0 - 1.0 / rr)
            th = math.atan2(dy / ry, dx / rx)
            u = (th + math.pi) / (2.0 * math.pi)  # 0..1 around the ellipse
            # soft glow skirt (both sides of the ring)
            if abs(q) < 6.5:
                g = 1.0 - abs(q) / 6.5
                out.blend(x, y, C("#ffcf6e") if (int(u * 20) % 2 == 0) else C("#6ff0d6"), (36.0 / 255.0) * (g ** 1.6))
            # main dashed ring: 20 dashes, alternating warm gold and aurora teal, uniform 4px width
            di = int(math.floor(u * 20.0 + 0.5))
            frac = (u * 20.0 + 0.5) - di
            # keep clean gaps around the cardinal + diagonal snowflake markers
            near_card = abs(((u + 0.125) % 0.25) - 0.125) < 0.030
            near_diag = abs(((u + 0.0625) % 0.125) - 0.0625) < 0.020
            if abs(q) <= 2.0 and frac < 0.60 and not near_card and not near_diag:
                aq = abs(q)
                if di % 2 == 0:
                    if aq <= 0.6:
                        col = GLOW_L
                    elif aq <= 1.35:
                        col = GLOW if q < 0.15 else FIRE
                    else:
                        col = FIRE_DEEP if q > 0.0 else FIRE
                else:
                    if aq <= 0.6:
                        col = TEAL_L
                    elif aq <= 1.35:
                        col = TEAL if q < 0.15 else TEAL_D
                    else:
                        col = TEAL_DD if q > 0.0 else TEAL_D
                out.set(x, y, col)

    FLAKE7 = [
        "...#...",
        "#..#..#",
        ".#.#.#.",
        "###.###",
        ".#.#.#.",
        "#..#..#",
        "...#...",
    ]
    FLAKE5 = [
        "..#..",
        ".#.#.",
        "##.##",
        ".#.#.",
        "..#..",
    ]

    def stamp(pattern, fx, fy, main=GLOW_L, edge=FIRE, diag=TEAL_L, d_edge=TEAL_D, core=GLOW_W):
        h = len(pattern)
        w = len(pattern[0])
        ox, oy = fx - w // 2, fy - h // 2
        for j, row in enumerate(pattern):
            for i, ch in enumerate(row):
                if ch != "#":
                    continue
                px_, py_ = ox + i, oy + j
                if i == w // 2 and j == h // 2:
                    col = core
                elif abs(i - w // 2) == abs(j - h // 2):
                    col = diag if (i + j) % 2 == 0 else d_edge
                    if abs(i - w // 2) == 1:
                        col = TEAL_L
                elif abs(i - w // 2) + abs(j - h // 2) <= 1:
                    col = main
                elif i == w // 2 or j == h // 2:
                    col = edge if (abs(i - w // 2) + abs(j - h // 2)) >= (w // 2) else main
                else:
                    col = main
                out.set(px_, py_, col)

    # four cardinal snowflake markers (7x7) sitting on the ring centreline
    stamp(FLAKE7, 64, 8, main=GLOW_L, edge=FIRE, diag=TEAL_L, d_edge=TEAL)
    stamp(FLAKE7, 64, 56, main=GLOW_L, edge=FIRE, diag=TEAL_L, d_edge=TEAL)
    stamp(FLAKE7, 10, 32, main=GLOW_L, edge=FIRE, diag=TEAL_L, d_edge=TEAL)
    stamp(FLAKE7, 118, 32, main=GLOW_L, edge=FIRE, diag=TEAL_L, d_edge=TEAL)
    # four diagonal mini snowflakes (5x5)
    for sgn_x in (-1, 1):
        for sgn_y in (-1, 1):
            fx = int(round(cx + sgn_x * rx * 0.7071))
            fy = int(round(cy + sgn_y * ry * 0.7071))
            if (sgn_x * sgn_y) > 0:
                stamp(FLAKE5, fx, fy, main=TEAL_L, edge=TEAL, diag=GLOW_L, d_edge=GLOW)
            else:
                stamp(FLAKE5, fx, fy, main=GLOW_L, edge=FIRE, diag=TEAL_L, d_edge=TEAL)

    # guarantee a fully transparent centre
    for y in range(H):
        for x in range(W):
            dx = x + 0.5 - cx
            dy = y + 0.5 - cy
            if math.hypot(dx / rx, dy / ry) < 0.70:
                out.d[y][x] = None
    return out.to_pil()


# --------------------------------------------------------------------------
# ISO TILES 64x32: pixel-exact diamond partition
# --------------------------------------------------------------------------
def diamond_mask(w=64, h=32):
    """Pixels whose centres fall strictly inside the diamond |dx|/32 + |dy|/16 < 1.
    This partitions the iso lattice (64,0)/(32,16) exactly: every pixel of the
    plane belongs to exactly one diamond, so opaque tiles tile with zero gaps."""
    res = set()
    for y in range(h):
        dy = abs(y + 0.5 - 16.0)
        lim = 32.0 * (1.0 - dy / 16.0)
        for x in range(w):
            if abs(x + 0.5 - 32.0) < lim:
                res.add((x, y))
    return res


TILE_MASK = diamond_mask()


def tile_f(x, y):
    return abs(x + 0.5 - 32.0) / 32.0 + abs(y + 0.5 - 16.0) / 16.0


def _sparkle_tile(px_, x, y, big=True):
    """sparkle clipped to the inner (non-boundary) area of a tile"""
    pts = [(x, y, SNOW_HI), (x, y, C("#ffffff"))]
    if big:
        pts += [(x - 1, y, SNOW_HI), (x + 1, y, SNOW_HI), (x, y - 1, SNOW_HI), (x, y + 1, SNOW_HI),
                (x - 2, y, SNOW_HI), (x + 2, y, SNOW_HI), (x, y - 2, SNOW_HI), (x, y + 2, SNOW_HI)]
    else:
        pts += [(x - 1, y, SNOW_HI), (x + 1, y, SNOW_HI)]
    for (tx, ty, col) in pts:
        if (tx, ty) in TILE_MASK and tile_f(tx, ty) < 0.84:
            px_.set(tx, ty, col)


def make_snow_tile(variant):
    W, H = 64, 32
    art = Px(W, H)
    B = C("#c7d6f5")      # base snow
    L = C("#cedcf9")      # light drift
    L2 = C("#d7e3fb")     # light drift highlight
    Hh = C("#e3edfd")     # crisp ridge highlight
    S = C("#bdd0f2")      # soft shade
    S2 = C("#b4c9ee")     # deeper shade rim
    Wt = C("#f8fbff")     # sparkle

    for (x, y) in TILE_MASK:
        f = tile_f(x, y)
        col = B
        if variant == 0:
            # gentle S-drift across the upper-left / centre, kept off the seams
            xe = (x + 0.5 - 31.0)
            ye = (y + 0.5) - (14.6 + 0.20 * xe + 1.9 * math.sin((x - 6) * 0.13))
            t = math.sqrt((xe / 20.5) ** 2 + (ye / 3.4) ** 2)
            if f < 0.80 and t <= 1.0:
                dith = ((x + y) & 1) == 0
                if t > 0.86 and not dith:
                    pass
                else:
                    if ye < -1.5:
                        col = L2
                    elif ye > 2.0:
                        col = S
                    else:
                        col = L
                    if -1.5 <= ye < -0.5 and t < 0.82:
                        col = Hh
            # soft blue hollow lower-right
            if f < 0.80 and ((x + 0.5 - 45.0) / 10.5) ** 2 + ((y + 0.5 - 24.0) / 3.2) ** 2 <= 1.0:
                col = C("#c2d3f3")
                if ((x + 0.5 - 45.0) / 10.5) ** 2 + ((y + 0.5 - 24.0) / 3.2) ** 2 > 0.72 and ((x * 3 + y) & 1) == 0:
                    col = B
        elif variant == 1:
            xe = (x + 0.5 - 33.0)
            ye = (y + 0.5) - (18.2 + 0.18 * xe - 1.8 * math.sin((x - 8) * 0.14))
            t = math.sqrt((xe / 21.0) ** 2 + (ye / 3.2) ** 2)
            if f < 0.80 and t <= 1.0:
                if t > 0.86 and ((x + y) & 1) == 1:
                    pass
                else:
                    if ye < -1.3:
                        col = L2
                    elif ye > 1.8:
                        col = S
                    else:
                        col = L
                    if -1.3 <= ye < -0.3 and t < 0.82:
                        col = Hh
            if f < 0.80 and ((x + 0.5 - 19.0) / 9.0) ** 2 + ((y + 0.5 - 11.0) / 2.8) ** 2 <= 1.0:
                col = C("#cfdcf8")
        elif variant == 2:
            # soft dune: shaded lower flank with a light lip above it
            xe = x + 0.5 - 32.0
            ye = y + 0.5 - (22.6 + 1.7 * math.sin((x - 2) * 0.19 + 0.6))
            if f < 0.82 and ye > 0:
                col = S
                if ye < 1.0:
                    col = S if ((x + y) & 1) == 0 else B
                if ye > 4.0 and ((x - y) & 1) == 0 and f > 0.62:
                    col = B
            elif f < 0.82 and -1.6 < ye <= 0:
                col = L2
            elif f < 0.82 and -2.8 < ye <= -1.6:
                col = L
            # small light swell upper-left
            if f < 0.78 and ((x + 0.5 - 22.0) / 12.0) ** 2 + ((y + 0.5 - 11.5) / 3.0) ** 2 <= 1.0:
                if ((x + 0.5 - 22.0) / 12.0) ** 2 + ((y + 0.5 - 11.5) / 3.0) ** 2 < 0.72:
                    col = L
        else:
            # two quiet little drift lips, opposite corners
            t1 = ((x + 0.5 - 22.0) / 12.5) ** 2 + ((y + 0.5 - 12.0) / 2.8) ** 2
            t2 = ((x + 0.5 - 42.0) / 12.0) ** 2 + ((y + 0.5 - 21.0) / 2.6) ** 2
            if f < 0.80 and t1 <= 1.0:
                if t1 > 0.80 and ((x + y) & 1) == 0:
                    pass
                else:
                    col = L2 if (y + 0.5) < 12.0 else L
            if f < 0.80 and t2 <= 1.0:
                if t2 > 0.80 and ((x + y) & 1) == 1:
                    pass
                else:
                    col = L if (y + 0.5) < 21.0 else S
        # keep the seam band calm: only base / closest tone
        if f > 0.86:
            col = B
        elif f > 0.80 and col not in (B,):
            col = L if col in (L, L2, Hh) else S
        art.set(x, y, col)

    _sparkle_tile(art, [44, 24, 20, 40][variant], [12, 21, 15, 16][variant], big=variant in (0, 2))
    if variant == 1:
        _sparkle_tile(art, 15, 22, big=False)
    if variant == 3:
        _sparkle_tile(art, 29, 24, big=False)
        _sparkle_tile(art, 46, 20, big=False)
    return art.to_pil()


def make_ice_tile(variant):
    W, H = 64, 32
    art = Px(W, H)
    B = C("#8fd7f8")      # ice base
    L = C("#a6e1fb")      # light sheen
    Hh = C("#cdf2ff")     # bevel highlight
    G = C("#f2fcff")      # glint / crack
    S = C("#7bcdf4")      # soft deep
    D = C("#62b6ea")      # bevel shade
    DS = C("#55a6e0")     # crack shadow

    for (x, y) in TILE_MASK:
        f = tile_f(x, y)
        dx = x + 0.5 - 32.0
        dy = y + 0.5 - 16.0
        # field: soft sheen top-left, deeper bottom-right
        t = (dx * 0.5 + dy * 1.0) / 20.0
        col = B
        if t < -0.55:
            col = L
        elif t > 0.62:
            col = S
        # inner bevel of the ice slab (a smaller diamond ring)
        if 0.775 <= f <= 0.845:
            side = dx + 2.0 * dy
            if side < 0:
                col = Hh if f < 0.815 else L
            else:
                col = D if f > 0.805 else S
        elif f > 0.845:
            col = B
        art.set(x, y, col)

    def crack(points):
        pts = []
        for i in range(len(points) - 1):
            x0, y0 = points[i]
            x1, y1 = points[i + 1]
            steps = max(abs(x1 - x0), abs(y1 - y0))
            for s in range(steps + 1):
                pts.append((int(round(x0 + (x1 - x0) * s / steps)), int(round(y0 + (y1 - y0) * s / steps))))
        for i, (x, y) in enumerate(pts):
            if (x, y) not in TILE_MASK or tile_f(x, y) > 0.80:
                continue
            art.set(x, y, G)
            if i < len(pts) - 1 and (x + 1, y + 1) in TILE_MASK and tile_f(x + 1, y + 1) < 0.84:
                art.set(x + 1, y + 1, DS)
            if i > 0 and (x, y + 1) in TILE_MASK and tile_f(x, y + 1) < 0.84 and art.get(x, y + 1) not in (G, DS):
                art.set(x, y + 1, mix(art.get(x, y + 1), DS, 0.45))

    def glint(x0, y0, ln):
        for i in range(ln):
            x, y = x0 + i, y0 + i // 2
            if (x, y) in TILE_MASK and tile_f(x, y) < 0.80:
                art.set(x, y, G)
            if (x + 1, y + 1) in TILE_MASK and tile_f(x + 1, y + 1) < 0.82 and tile_f(x, y) < 0.80:
                art.set(x + 1, y + 1, mix(art.get(x + 1, y + 1), D, 0.5))

    if variant == 0:
        crack([(19, 10), (26, 12), (24, 15), (33, 17), (38, 20), (44, 21)])
        glint(36, 9, 4)
        glint(38, 12, 3)
        _sparkle_tile(art, 41, 11, big=False)
    else:
        crack([(31, 5), (29, 9), (34, 12), (32, 17), (37, 21)])
        crack([(29, 9), (24, 10), (21, 13)])
        glint(43, 17, 4)
        glint(16, 19, 3)
        _sparkle_tile(art, 25, 20, big=True)
    return art.to_pil()


# --------------------------------------------------------------------------
# ROOM FLOOR TILES 64x32 (cosy warm lavender snow-wood, plank seams periodic
# on the iso lattice so planks run continuously across tiles)
# --------------------------------------------------------------------------
def make_room_floor(variant):
    W, H = 64, 32
    art = Px(W, H)
    P_EVEN = C("#b9b1d5")
    P_ODD = C("#b0a8cc")
    SEAM = C("#958dbb")
    SEAM_HI = C("#c6bee2")
    SHADE = C("#a69dc9")
    TICK = C("#8981b0")
    GRAIN = C("#aba3cd")
    GRAIN_L = C("#c4bce0")
    for (x, y) in TILE_MASK:
        raw = x - 2 * y + (0 if variant == 0 else 16)
        p = raw % 32
        band = raw // 32
        t = (2 * x + y + (0 if variant == 0 else 8)) % 32
        col = P_EVEN if ((band % 2 == 0) == (variant == 0)) else P_ODD
        # gentle light-to-shade across each plank
        if p == 0:
            col = SEAM
        elif p == 1:
            col = SEAM_HI
        elif p == 31:
            col = SHADE
        elif p == 30:
            col = mix(col, SHADE, 0.45)
        # plank end joint: short 1px tick with a lit edge
        if 1 <= p <= 6 and t in (0, 1):
            col = TICK if t == 0 else mix(col, TICK, 0.35)
        if 1 <= p <= 6 and t in (2, 3):
            col = mix(col, GRAIN_L, 0.55)
        # sparse cosy grain dashes, periodic on the iso lattice
        if variant == 0:
            if p in (9, 10, 11) and t in (12, 13, 14) and band % 2 == 0:
                col = GRAIN
            if p in (18, 19) and t in (24, 25) and band % 2 == 1:
                col = GRAIN_L
            if p in (22, 23) and t in (6, 7) and band % 2 == 0:
                col = GRAIN_L
        else:
            if p in (8, 9, 10) and t in (20, 21) and band % 2 == 1:
                col = GRAIN
            if p in (17, 18, 19) and t in (9, 10, 11) and band % 2 == 0:
                col = GRAIN_L
            if p in (24, 25) and t in (26, 27) and band % 2 == 1:
                col = GRAIN
        art.set(x, y, col)
    return art.to_pil()


# --------------------------------------------------------------------------
# ROOM WALL 72x92  anchor 0.5 / 0.9  (pivot 36, 82.8)
# --------------------------------------------------------------------------
def make_room_wall():
    W, H = 72, 92
    art = Px(W, H)
    glow = Px(W, H)

    # ---- front face: chunky ice-blue snow bricks
    x0, x1 = 4, 68
    y0, y1 = 28, 87
    courses = [(28, 43), (43, 57), (57, 71), (71, 87)]
    row_base = [C("#c6d9f6"), C("#b7cff2"), C("#a7c1ec"), C("#95b0e2")]
    face = set()
    for y in range(y0, y1):
        for x in range(x0, x1):
            # rounded bottom corners
            if y >= 84 and (x < 7 or x > 64):
                continue
            face.add((x, y))
    # side pillar columns
    def block_col(x, y):
        if x < 10:
            return 0
        if x > 61:
            return 3
        return None

    for (x, y) in face:
        ci = 0
        for i, (a, b) in enumerate(courses):
            if a <= y < b:
                ci = i
                break
        col = row_base[ci]
        # brick key for seams
        if ci % 2 == 0:
            joints = [26, 47]
        else:
            joints = [15, 36, 57]
        side = 'mid'
        if x < 10:
            side = 'left'
            col = mix(col, SNOW_BRIGHT, 0.45)
        elif x > 61:
            side = 'right'
            col = mix(col, SNOW_SHADE, 0.30)
        else:
            # horizontal lighting across the face: lighter on the left
            if x < 26:
                col = mix(col, SNOW_BRIGHT, 0.18)
            elif x > 47:
                col = mix(col, SNOW_MUTED, 0.22)
        # top bevel of each course
        if y == courses[ci][0] and side == 'mid':
            col = mix(col, SNOW_HI, 0.45)
        # seams: horizontal course lines + vertical joints
        if side == 'mid':
            if y == courses[ci][0]:
                col = mix(col, SNOW_SHADE, 0.72)
            elif y == courses[ci][0] + 1:
                col = mix(col, SNOW_HI, 0.30)
            if x in joints:
                col = mix(col, SNOW_SHADE, 0.70)
            elif x in [j + 1 for j in joints] and y > courses[ci][0] + 1:
                col = mix(col, SNOW_HI, 0.25)
        else:
            # pillar block joints
            pj = 28 + 13 + (3 if side == 'left' else 0)
            if (y - pj) % 14 == 0 and y > y0 + 2:
                col = mix(col, SNOW_SHADE, 0.62)
            if x == (10 if side == 'left' else 61):
                col = mix(col, SNOW_SHADE, 0.55)
        art.set(x, y, col)

    # soft blue shadow just under the snow cap
    for x in range(4, 68):
        art.set(x, 29, mix(art.get(x, 29), SNOW_SHADE, 0.35))

    # ---- warm wall sconce lantern (centre)
    sc = Px(W, H)
    # bracket plate
    for x in range(32, 41):
        sc.set(x, 42, NIGHT_L)
    for x in range(33, 40):
        sc.set(x, 43, NIGHT_L)
    sc.set(35, 42, NIGHT_LL)
    sc.set(36, 42, NIGHT_LL)
    # chain
    sc.set(36, 44, NIGHT_LL)
    sc.set(36, 45, NIGHT_LL)
    # cap
    for x in (35, 36, 37):
        sc.set(x, 46, NIGHT_L)
    for x in range(33, 40):
        sc.set(x, 47, NIGHT_L if x < 37 else NIGHT)
    for x in range(32, 41):
        sc.set(x, 48, NIGHT_L if x < 36 else (NIGHT_LL if x == 36 else NIGHT))
    # glass body
    for y in range(49, 60):
        sc.set(32, y, NIGHT_L if y < 56 else NIGHT)
        sc.set(33, y, GLOW_L if 51 <= y <= 55 else GLOW)
        sc.set(34, y, GLOW_W if 50 <= y <= 56 else GLOW_L)
        sc.set(35, y, GLOW_W if 50 <= y <= 57 else GLOW)
        sc.set(36, y, GLOW_W if 50 <= y <= 56 else GLOW)
        sc.set(37, y, GLOW_L if 51 <= y <= 55 else GLOW)
        sc.set(38, y, GLOW if y < 57 else FIRE)
        sc.set(39, y, FIRE if y < 58 else FIRE_DEEP)
    for x in range(33, 40):
        sc.set(x, 59, FIRE_DEEP if x > 34 else FIRE)
    # base
    for x in range(32, 41):
        sc.set(x, 60, NIGHT_L if x < 37 else NIGHT)
    for x in range(33, 40):
        sc.set(x, 61, NIGHT_L if x < 36 else NIGHT)
    sc.set(36, 62, NIGHT_LL)
    sc.outline(INK, 1)
    # warm bounce on the bricks around the sconce (opaque blend)
    for y in range(24, 84):
        for x in range(6, 66):
            if not face.__contains__((x, y)):
                continue
            d = math.hypot(x + 0.5 - 36.0, (y + 0.5 - 55.0) * 1.15)
            if d < 21.0:
                w = (1.0 - d / 21.0) ** 1.3
                art.set(x, y, mix(art.get(x, y), C("#ffcf82"), 0.52 * w))
    art.over(sc)

    # ---- chunky snow cap on top
    cap = snow_heap(
        art,
        [(36, 17, 33, 10.5), (18, 22, 15, 8.5), (54, 22, 15, 8.5), (36, 13, 21, 7.5), (9, 27, 6.5, 5.0), (63, 27, 6.5, 5.0)],
        tones=(SNOW_HI, SNOW_BRIGHT, C("#dbe8fd"), SNOW, SNOW_MID, C("#9db6e6")),
        edge=SNOW_SHADE,
    )
    # crisp ridge highlights + warm lantern underglow on the cap's lower edge
    for (x, y) in cap:
        if 24 <= x <= 46 and 9 <= y <= 11:
            art.set(x, y, C("#ffffff"))
    for (x, y) in cap:
        if 28 <= x <= 44 and y >= 27:
            art.set(x, y, mix(art.get(x, y), GLOW_L, 0.45))
    # snow lip drooping over the brick face
    snow_heap(art, [(8, 32, 6, 3.6), (64, 32, 6, 3.6), (36, 31, 9, 2.6)],
              tones=(SNOW_HI, SNOW_BRIGHT, C("#dbe8fd"), SNOW, SNOW_MID), edge=SNOW_SHADE,
              cond=lambda x, y: x <= 10 or x >= 61 or (30 <= x <= 42))

    # ---- outline + glow
    art.outline(INK, passes=2)
    radial_glow(glow, 36, 55, 25, 25, C("#ffb347"), 70, power=2.0)
    radial_glow(glow, 36, 55, 13, 13, C("#ffe08a"), 80, power=1.8)
    out = Px(W, H)
    out.under(glow)
    out.over(art)
    sp = Px(W, H)
    sparkle(sp, 27, 13, 1, color=GLOW_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 49, 20, 1, color=TEAL_L, core=GLOW_W, arm_color=SNOW_BRIGHT)
    sparkle(sp, 36, 14, 0, color=GLOW_L, core=GLOW_W)
    out.over(sp)
    return out.to_pil()


# --------------------------------------------------------------------------
# SPAWN MATS 88x44  anchor 0.5 / 0.5  (6 accent colours)
# --------------------------------------------------------------------------
MAT_PALETTES = [
    ("#ff7ad9", "#ffb6eb", "#b63f9c", "#5b1f5e", "#fff7ee", "#8d3390"),
    ("#4be0c0", "#9ff3e3", "#1f9d92", "#0f4f5e", "#fff9ec", "#177874"),
    ("#ffb347", "#ffd794", "#c46c2e", "#5e2f2a", "#fffaf0", "#8f4a29"),
    ("#9b6bff", "#c6abff", "#623fc4", "#2e2468", "#fff7ef", "#432f9c"),
    ("#7fd8ff", "#bdeeff", "#3f97d2", "#1f4a7c", "#fffbf2", "#2d6fac"),
    ("#ffe08a", "#fff3c8", "#cb9d4e", "#6b4a36", "#fffdf8", "#ab7c3c"),
]


def _snowflake_pixels(cx, cy, radius, squash=0.56, arms=6, barbs=True, barb_at=0.58, barb_len=0.34):
    pts = set()
    pts.add((int(cx), int(cy)))
    for k in range(arms):
        a = -math.pi / 2 + k * 2 * math.pi / arms
        ux, uy = math.cos(a), math.sin(a)
        r = 1.0
        while r <= radius:
            x = int(round(cx + ux * r))
            y = int(round(cy + uy * r * squash))
            for ox in (0, 1) if abs(ux) > 0.7 else (0,):
                for oy in (0, 1) if abs(uy * squash) > 0.7 else (0,):
                    pts.add((x + ox - (1 if ox and ux < 0 else 0), y + oy - (1 if oy and uy < 0 else 0)))
            r += 0.5
        if barbs and radius >= 5:
            br = radius * barb_at
            bx, by = cx + ux * br, cy + uy * br * squash
            for sgn in (-1, 1):
                b = a + sgn * 0.95
                for rr in range(1, int(radius * barb_len) + 1):
                    pts.add((int(round(bx + math.cos(b) * rr)), int(round(by + math.sin(b) * rr * squash))))
    return pts


def make_mat(index):
    W, H = 88, 44
    acc_h, light_h, dark_h, deep_h, motif_h, mshadow_h = MAT_PALETTES[index]
    acc, light, dark, deep, motif, mshadow = C(acc_h), C(light_h), C(dark_h), C(deep_h), C(motif_h), C(mshadow_h)
    cx, cy, rx, ry = 44.0, 22.0, 38.0, 17.6
    art = Px(W, H)

    # fringe tassels (chunky, outlined with the mat)
    tass = Px(W, H)
    k = -9
    while k <= 9:
        xt = cx + k * 4.4
        dxn = (xt - cx) / rx
        if 0.44 <= abs(dxn) < 0.96:
            for sgn in (-1, 1):
                yb = cy + sgn * ry * math.sqrt(max(0.0, 1.0 - dxn * dxn))
                ddx = (xt - cx) / (rx * rx)
                ddy = (yb - cy) / (ry * ry)
                ln = math.hypot(ddx, ddy)
                ux, uy = ddx / ln, ddy / ln
                col = light if (k % 2 == 0) else dark
                thick_line(tass, xt, yb, xt + ux * 4.2, yb + uy * 4.6, 1.25, col)
                tass.set(int(round(xt + ux * 4.8)), int(round(yb + uy * 5.2)), deep if (k % 2) else dark)
        k += 1

    # woven oval body
    for y in range(H):
        for x in range(W):
            dx = (x + 0.5 - cx) / rx
            dy = (y + 0.5 - cy) / ry
            e = math.hypot(dx, dy)
            if e > 1.0:
                continue
            ang = math.atan2(dy, dx)
            u = (ang + math.pi) / (2 * math.pi)
            if e > 0.925:
                col = deep
            elif e > 0.855:
                di = int(u * 34)
                frac = (u * 34) % 1.0
                if frac < 0.52:
                    col = light if di % 2 == 0 else mix(light, acc, 0.4)
                else:
                    col = dark
            elif e > 0.80:
                col = acc
            elif e > 0.735:
                col = dark
            elif e > 0.675:
                di = int(u * 28)
                col = light if di % 2 == 0 else mix(light, acc, 0.55)
            else:
                col = acc
                # soft light from top-left + bottom-right shade
                l = -0.55 * dx - 0.65 * dy
                if l > 0.32:
                    col = mix(acc, light, 0.34 * min(1.0, (l - 0.32) / 0.5))
                elif l < -0.30:
                    col = mix(acc, dark, 0.34 * min(1.0, (-l - 0.30) / 0.55))
                # subtle weave crosshatch
                if (x + y) % 4 == 0:
                    col = mix(col, dark, 0.10)
                elif (x - y) % 4 == 0:
                    col = mix(col, light, 0.08)
            art.set(x, y, col)
    # thickness shadow on the lower rim
    oval = mask_ellipse(W, H, cx, cy, rx, ry)
    for (x, y) in bottom_edge(oval):
        if art.opaque(x, y):
            art.set(x, y, deep)

    # snowflake motif in the centre (iso-flattened)
    fl = _snowflake_pixels(cx, cy, 9.2, squash=0.56, arms=6, barbs=True, barb_at=0.60, barb_len=0.36)
    fl = {(x, y) for (x, y) in fl if math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry) < 0.63}
    for (x, y) in fl:
        if (x + 1, y + 1) in oval and math.hypot((x + 1.5 - cx) / rx, (y + 1.5 - cy) / ry) < 0.66:
            art.set(x + 1, y + 1, mshadow)
    for (x, y) in fl:
        art.set(x, y, motif)
    # bright core + tiny accent dot ring
    art.set(int(cx), int(cy), C("#ffffff"))
    for (x, y) in [(int(cx) - 1, int(cy)), (int(cx) + 1, int(cy)), (int(cx), int(cy) - 1), (int(cx), int(cy) + 1)]:
        art.set(x, y, motif)
    for kk in range(6):
        a = kk * math.pi / 3 + 0.52
        px_ = int(cx + math.cos(a) * 12.5)
        py_ = int(cy + math.sin(a) * 12.5 * 0.56)
        if math.hypot((px_ + 0.5 - cx) / rx, (py_ + 0.5 - cy) / ry) < 0.56:
            art.set(px_, py_, mix(light, C("#ffffff"), 0.35))

    # compose tassels behind the mat body, then 2px ink outline
    out = Px(W, H)
    out.over(tass)
    out.over(art)
    out.outline(INK, passes=2)
    return out.to_pil()


# --------------------------------------------------------------------------
# DOOR MAT 128x64  anchor 0.5 / 0.5  (exit zone 2.4 x 1.4 tiles)
# --------------------------------------------------------------------------
def make_door_mat():
    W, H = 128, 64
    cx, cy, rx, ry = 64.0, 32.0, 56.5, 27.6
    body = Px(W, H)
    AMBER = C("#ffb347")
    AMBER_D = C("#ff9a3a")
    AMBER_DD = C("#d8692c")
    GOLD = C("#ffd36e")
    GOLD_L = C("#ffe6a0")
    CREAM = C("#fff6d8")
    CREAM_HI = C("#fffdf0")
    for y in range(H):
        for x in range(W):
            dx = (x + 0.5 - cx) / rx
            dy = (y + 0.5 - cy) / ry
            e = math.hypot(dx, dy)
            if e > 1.0:
                continue
            ang = math.atan2(dy, dx)
            u = (ang + math.pi) / (2 * math.pi)
            if e > 0.935:
                col = TEAL_DD
            elif e > 0.85:
                di = int(u * 52)
                frac = (u * 52) % 1.0
                if frac < 0.55:
                    col = TEAL if di % 2 == 0 else TEAL_L
                else:
                    col = TEAL_D
                if di % 4 == 0 and frac < 0.3:
                    col = TEAL_L
            elif e > 0.805:
                col = AMBER_DD
            else:
                t = 1.0 - e / 0.805
                col = mix(AMBER, GOLD, smoothstep(0.05, 0.85, t))
                l = -0.5 * dx - 0.62 * dy
                if l > 0.30:
                    col = mix(col, GOLD_L, 0.45 * min(1.0, (l - 0.30) / 0.5))
                elif l < -0.28:
                    col = mix(col, AMBER_D, 0.42 * min(1.0, (-l - 0.28) / 0.55))
                if (x + y) % 4 == 0:
                    col = mix(col, AMBER_DD, 0.10)
                if e > 0.765:
                    col = mix(col, CREAM, 0.42)
            body.set(x, y, col)

    # ---- big iso arrow pointing out (direction (-2,1) = +y ground, toward the exit)
    Dx, Dy = -0.8944, 0.4472
    Px_, Py_ = 0.4472, 0.8944
    tip = (cx + 25.0 * Dx, cy + 25.0 * Dy)
    hb = (cx + 5.0 * Dx, cy + 5.0 * Dy)
    shaft_end = (cx - 23.0 * Dx, cy - 23.0 * Dy)
    wing1 = (hb[0] - 11.0 * Px_, hb[1] - 11.0 * Py_)
    wing2 = (hb[0] + 11.0 * Px_, hb[1] + 11.0 * Py_)
    arrow = mask_capsule(W, H, hb[0], hb[1], shaft_end[0], shaft_end[1], 3.0) | mask_poly(W, H, [tip, wing1, wing2])
    inner = set()
    for y in range(H):
        for x in range(W):
            if body.d[y][x] is not None and math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry) < 0.77:
                inner.add((x, y))
    arrow &= inner
    # outline + drop shadow
    arrow_d = set(arrow)
    for (x, y) in arrow:
        for ox, oy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            arrow_d.add((x + ox, y + oy))
    for (x, y) in arrow_d & inner:
        body.set(x, y, AMBER_DD)
    for (x, y) in arrow:
        # cream arrow with light/shade
        proj = (x + 0.5 - cx) * Px_ + (y + 0.5 - cy) * Py_
        col = CREAM
        if proj < -2.5:
            col = CREAM_HI
        elif proj > 3.5:
            col = GOLD_L
        body.set(x, y, col)
    # inner chevron accent on the arrow shaft
    for (x, y) in arrow:
        dxp = x + 0.5 - cx
        dyp = y + 0.5 - cy
        along = dxp * Dx + dyp * Dy
        across = dxp * Px_ + dyp * Py_
        if -14.0 < along < -12.0 and abs(across) < 2.4:
            body.set(x, y, GOLD)
        if 0.0 < along < 2.2 and abs(across) < 4.5:
            body.set(x, y, CREAM_HI)

    # ---- snowflakes around the arrow
    flakes = [(int(cx + 17.5 * Px_), int(cy + 17.5 * Py_)), (int(cx - 17.5 * Px_), int(cy - 17.5 * Py_)),
              (int(cx - 31.0 * Dx + 0.5), int(cy - 31.0 * Dy + 0.5)), (int(cx + 31.5 * Dx), int(cy + 31.5 * Dy))]
    for i, (fx, fy) in enumerate(flakes):
        pts = _snowflake_pixels(fx, fy, 5.2, squash=0.56, arms=6, barbs=True, barb_at=0.62, barb_len=0.5)
        pts = {(x, y) for (x, y) in pts if (x, y) in inner}
        for (x, y) in pts:
            if (x + 1, y + 1) in inner:
                body.set(x + 1, y + 1, AMBER_DD)
        for (x, y) in pts:
            body.set(x, y, CREAM_HI if (i % 2 == 0) else CREAM)
        body.set(fx, fy, C("#ffffff"))

    # bead dots ring just inside the gold border
    for kk in range(44):
        a = kk * 2 * math.pi / 44
        fx = int(round(cx + math.cos(a) * rx * 0.785))
        fy = int(round(cy + math.sin(a) * ry * 0.785))
        if (fx, fy) in inner and not (fx, fy) in arrow_d:
            body.set(fx, fy, CREAM if kk % 2 == 0 else GOLD_L)

    # ---- teal fringe tassels on the left/right ends
    tass = Px(W, H)
    k = -12
    while k <= 12:
        xt = cx + k * 4.0
        dxn = (xt - cx) / rx
        if 0.58 <= abs(dxn) < 0.97:
            for sgn in (-1, 1):
                yb = cy + sgn * ry * math.sqrt(max(0.0, 1.0 - dxn * dxn))
                ddx = (xt - cx) / (rx * rx)
                ddy = (yb - cy) / (ry * ry)
                ln = math.hypot(ddx, ddy)
                ux, uy = ddx / ln, ddy / ln
                col = TEAL_L if (k % 2 == 0) else TEAL
                thick_line(tass, xt, yb, xt + ux * 5.0, yb + uy * 5.2, 1.3, col)
                tass.set(int(round(xt + ux * 5.6)), int(round(yb + uy * 5.8)), TEAL_D if (k % 2 == 0) else TEAL_DD)
        k += 1

    out = Px(W, H)
    out.over(tass)
    out.over(body)
    out.outline(INK, passes=2)

    glow = Px(W, H)
    radial_glow(glow, cx, cy, rx + 8, ry + 8, C("#ffc860"), 44, power=2.2)
    final = Px(W, H)
    final.under(glow)
    final.over(out)
    sp = Px(W, H)
    sparkle(sp, 64, 12, 1, color=GLOW_L, core=GLOW_W, arm_color=GLOW_L)
    sparkle(sp, 40, 50, 0, color=GLOW_L, core=GLOW_W)
    sparkle(sp, 96, 36, 0, color=TEAL_L, core=GLOW_W)
    final.over(sp)
    return final.to_pil()


# --------------------------------------------------------------------------
# LANTERN 36x52  anchor 0.5 / 0.9  (pivot 18, 46.8)
# --------------------------------------------------------------------------
def make_lantern():
    W, H = 36, 52
    art = Px(W, H)
    METAL_D = C("#18224f")
    METAL = C("#27356b")
    METAL_L = C("#3c4f8f")
    METAL_H = C("#6d84c4")
    METAL_HH = C("#a9bce8")

    # top ring handle
    ring_m = mask_ellipse(W, H, 18.0, 7.4, 4.2, 4.6) - mask_ellipse(W, H, 18.0, 7.4, 2.0, 2.4)
    for (x, y) in ring_m:
        nx = (x + 0.5 - 18.0) / 4.2
        ny = (y + 0.5 - 7.4) / 4.6
        col = METAL_L if (nx + ny) < 0.3 else METAL
        if nx < -0.3 and ny < -0.2:
            col = METAL_H
        art.set(x, y, col)
    # neck
    for y in range(11, 14):
        for x in range(16, 20):
            art.set(x, y, METAL_L if x < 18 else METAL)
    # cap: flared
    cap_rows = [(13, 15, 21), (14, 13, 23), (15, 12, 24), (16, 11, 25), (17, 10, 26), (18, 9, 27), (19, 9, 27)]
    for (y, xa, xb) in cap_rows:
        for x in range(xa, xb):
            t = (x - xa) / max(1, (xb - xa - 1))
            if t < 0.28:
                col = METAL_H if y >= 16 else METAL_L
            elif t < 0.5:
                col = METAL_L
            elif t < 0.78:
                col = METAL
            else:
                col = METAL_D
            if y == 19:
                col = METAL_D if t > 0.3 else METAL
            art.set(x, y, col)
    art.set(13, 17, METAL_HH)
    art.set(14, 17, METAL_HH)

    # glass chamber
    for y in range(20, 38):
        for x in range(10, 26):
            if x <= 12:
                col = METAL_L if x == 10 else (METAL_H if y < 25 else METAL_L)
                if x == 12:
                    col = METAL_D
            elif x >= 23:
                col = METAL_D if x >= 24 else METAL
            else:
                d = math.hypot((x + 0.5 - 18.0) / 1.15, (y + 0.5 - 28.6))
                if d < 2.3:
                    col = C("#fffdf0")
                elif d < 3.9:
                    col = GLOW_W
                elif d < 5.6:
                    col = GLOW
                elif d < 7.4:
                    col = FIRE
                else:
                    col = FIRE_DEEP
                if y >= 36:
                    col = FIRE_DEEP
            art.set(x, y, col)
    # glass glint
    art.set(14, 23, C("#fffdf0"))
    art.set(15, 22, C("#fffdf0"))
    # little flame core
    for (fx, fy, col) in [(18, 28, C("#ffffff")), (18, 29, C("#ffffff")), (17, 30, GLOW_W), (18, 30, C("#fffdf0")), (19, 30, GLOW_W),
                          (17, 31, GLOW_W), (18, 31, C("#ffffff")), (19, 31, GLOW_W), (18, 32, GLOW), (17, 32, GLOW_L), (19, 32, GLOW_L)]:
        art.set(fx, fy, col)

    # base
    base_rows = [(38, 8, 28, 0), (39, 8, 28, 0), (40, 9, 27, 0), (41, 10, 26, 0), (42, 10, 26, 1), (43, 10, 26, 2), (44, 11, 25, 2), (45, 11, 25, 2), (46, 11, 25, 3)]
    for (y, xa, xb, kind) in base_rows:
        for x in range(xa, xb):
            t = (x - xa) / max(1, (xb - xa - 1))
            if y == 38:
                col = METAL_H if t < 0.3 else (METAL_L if t < 0.6 else METAL)
            elif y == 39:
                col = METAL_L if t < 0.4 else METAL
            elif y <= 41:
                col = METAL_L if t < 0.25 else (METAL if t < 0.7 else METAL_D)
            else:
                col = METAL_D if t > 0.55 else METAL
            art.set(x, y, col)
    art.set(12, 39, METAL_HH)
    art.set(13, 39, METAL_HH)
    art.set(12, 43, METAL_L)
    art.set(23, 43, METAL_L)

    art.outline(INK, passes=2)

    glow = Px(W, H)
    radial_glow(glow, 18, 28.5, 17.5, 18.5, C("#ffb347"), 84, power=2.0)
    radial_glow(glow, 18, 28.5, 10.5, 11.5, C("#ffe08a"), 92, power=1.8)
    final = Px(W, H)
    final.under(glow)
    final.over(art)
    sp = Px(W, H)
    sparkle(sp, 6, 20, 1, color=GLOW_L, core=GLOW_W, arm_color=GLOW)
    sparkle(sp, 30, 35, 1, color=GLOW_L, core=GLOW_W, arm_color=GLOW)
    sparkle(sp, 29, 15, 0, color=GLOW_L, core=GLOW_W)
    final.over(sp)
    return final.to_pil()


# --------------------------------------------------------------------------
# ROOM RUG 140x70  anchor 0.5 / 0.5  (big round aurora rug, isometric ellipse)
# --------------------------------------------------------------------------
def make_room_rug():
    W, H = 140, 70
    cx, cy, rx, ry = 70.0, 35.0, 60.5, 29.5
    body = Px(W, H)

    N_DEEP = C("#141c48")
    N_BODY = C("#1c2a5e")
    N_LIGHT = C("#27407a")
    BORDER = C("#2b2a6c")
    BORDER_HI = C("#40479a")

    # ribbon definitions: (offset, amp, phase, slope, half-thickness, base, light, dark)
    ribbons = [
        (-11.5, 4.4, 0.35, 0.035, 2.9, TEAL, TEAL_L, TEAL_D),
        (0.0, 5.0, 2.25, -0.030, 3.0, PINK, C("#ffb4ea"), PINK_D),
        (11.5, 4.0, 4.10, 0.030, 2.6, VIOLET, C("#c3a6ff"), VIOLET_D),
    ]
    stars = [(34, 22), (48, 15), (92, 18), (106, 27), (58, 52), (84, 54), (30, 40), (112, 42), (42, 44), (98, 48),
             (66, 17), (76, 54), (26, 32), (114, 34), (50, 24), (90, 24)]

    for y in range(H):
        for x in range(W):
            dx = x + 0.5 - cx
            dy = y + 0.5 - cy
            nx = dx / rx
            ny = dy / ry
            e = math.hypot(nx, ny)
            if e > 1.0:
                continue
            ang = math.atan2(ny, nx)
            u = (ang + math.pi) / (2 * math.pi)
            if e > 0.935:
                col = BORDER
                if (-nx * 0.6 - ny * 0.7) > 0.35:
                    col = BORDER_HI
            elif e > 0.875:
                di = int(u * 60)
                frac = (u * 60) % 1.0
                if frac < 0.5:
                    col = C("#7a55e0") if di % 2 == 0 else VIOLET
                else:
                    col = C("#33297e")
                if frac < 0.22 and di % 5 == 0:
                    col = GLOW_L
            elif e > 0.835:
                col = TEAL if (-nx * 0.6 - ny * 0.7) < 0.2 else TEAL_L
            elif e > 0.815:
                col = N_DEEP
            else:
                col = N_BODY
                # soft night gradient
                l = -0.5 * nx - 0.62 * ny
                if l > 0.25:
                    col = mix(N_BODY, N_LIGHT, 0.75 * min(1.0, (l - 0.25) / 0.6))
                elif l < -0.30:
                    col = mix(N_BODY, N_DEEP, 0.8 * min(1.0, (-l - 0.30) / 0.5))
                # aurora ribbons
                for (off, amp, ph, slope, th, cb, cl, cd) in ribbons:
                    yr = cy + off + slope * dx + amp * math.sin(dx * 0.082 + ph) + 1.6 * math.sin(dx * 0.17 + ph * 1.7)
                    q = (y + 0.5 - yr) / th
                    if abs(q) <= 1.0:
                        wav = 0.15 * math.sin(dx * 0.21 + ph * 2.3)
                        if abs(q) < 0.32 + wav * 0.3:
                            col = cl
                        elif abs(q) < 0.78:
                            col = cb
                        else:
                            col = cd
                    elif abs(q) <= 1.28 and q * (1 if y + 0.5 > yr else -1) > 0:
                        # soft glow skirt around the ribbon
                        col = mix(col, cb, 0.22 * (1.0 - (abs(q) - 1.0) / 0.28))
                # tiny stars
                for (sx, sy) in stars:
                    if (x, y) == (sx, sy):
                        col = SNOW_HI if (sx + sy) % 3 else GLOW
                    elif (x, y) in ((sx + 1, sy), (sx - 1, sy), (sx, sy + 1), (sx, sy - 1)) and (sx + sy) % 4 == 0:
                        col = mix(col, GLOW, 0.55)
                # dotted inner ring
                if 0.775 < e <= 0.80:
                    if (u * 72.0) % 1.0 < 0.36:
                        col = C("#d9e4ff") if int(u * 72) % 2 == 0 else GLOW_L
            body.set(x, y, col)

    # ---- central medallion
    mrx, mry = 15.5, 8.6
    for y in range(H):
        for x in range(W):
            if body.d[y][x] is None:
                continue
            dx = x + 0.5 - cx
            dy = y + 0.5 - cy
            me = math.hypot(dx / mrx, dy / mry)
            if me > 1.0:
                continue
            # drop shadow under the medallion ring
            if me > 0.86:
                col = C("#141a46")
            elif me > 0.72:
                col = PINK_D if (dx + dy) > 1.5 else C("#7a55e0")
                if (-dx * 0.6 - dy * 0.7) > 3.0 and me < 0.84:
                    col = C("#c3a6ff") if me > 0.78 else PINK
            else:
                col = C("#1d2158")
                if me > 0.62:
                    col = C("#2b2f72")
            body.set(x, y, col)
    # 8-point aurora star inside the medallion
    for k in range(8):
        a = k * math.pi / 4
        ux, uy = math.cos(a), math.sin(a)
        rmax = 13.2 if k % 2 == 0 else 9.2
        col_main = GLOW_L if k % 2 == 0 else TEAL_L
        col_tip = GLOW_W if k % 2 == 0 else C("#d6fff6")
        r = 1.0
        while r <= rmax:
            px_ = cx + ux * r * 1.0
            py_ = cy + uy * r * 0.56
            w = 1.05 if r < rmax * 0.52 else max(0.35, 1.05 * (1.0 - (r - rmax * 0.52) / (rmax * 0.48 + 0.01)))
            for ox in (-1, 0, 1):
                for oy in (-1, 0, 1):
                    if math.hypot(ox, oy) <= w:
                        ix, iy = int(round(px_ + ox)), int(round(py_ + oy * 0.65))
                        if math.hypot((ix + 0.5 - cx) / mrx, (iy + 0.5 - cy) / mry) < 0.64:
                            body.set(ix, iy, col_tip if r > rmax * 0.72 else col_main)
            r += 0.5
        # barb near the tip of the 4 cardinal arms
        if k % 2 == 0:
            for sgn in (-1, 1):
                b = a + sgn * 0.9
                for rr in range(1, 4):
                    ix = int(round(cx + ux * rmax * 0.62 + math.cos(b) * rr))
                    iy = int(round(cy + (uy * rmax * 0.62 + math.sin(b) * rr) * 0.56))
                    if math.hypot((ix + 0.5 - cx) / mrx, (iy + 0.5 - cy) / mry) < 0.66:
                        body.set(ix, iy, GLOW_L if k % 4 == 0 else C("#ffd0f2"))
    # white-hot centre
    for (ox, oy) in [(0, 0), (1, 0), (0, 1), (1, 1), (-1, 0), (2, 0), (-1, 1), (2, 1)]:
        body.set(int(cx) + ox, int(cy) + oy, C("#ffffff"))

    # ---- fringe tassels: alternating aurora colours on the left/right ends
    tass = Px(W, H)
    fringe_cols = [(TEAL, TEAL_L, TEAL_D), (VIOLET, C("#c3a6ff"), VIOLET_D), (GLOW, GLOW_L, C("#c99a4a")), (PINK, C("#ffb4ea"), PINK_D)]
    k = -13
    while k <= 13:
        xt = cx + k * 4.3
        dxn = (xt - cx) / rx
        if 0.62 <= abs(dxn) < 0.975:
            for sgn in (-1, 1):
                yb = cy + sgn * ry * math.sqrt(max(0.0, 1.0 - dxn * dxn))
                ddx = (xt - cx) / (rx * rx)
                ddy = (yb - cy) / (ry * ry)
                ln = math.hypot(ddx, ddy)
                ux, uy = ddx / ln, ddy / ln
                cb, cl, cd = fringe_cols[(k + 13) % 4]
                for t in range(0, 7):
                    fx = xt + ux * t
                    fy = yb + uy * t
                    col = cl if t < 3 else (cb if t < 5 else cd)
                    thick_line(tass, fx, fy, fx + ux * 0.6, fy + uy * 0.6, 1.25, col)
        k += 1

    out = Px(W, H)
    out.over(tass)
    out.over(body)
    out.outline(INK, passes=2)
    return out.to_pil()


# --------------------------------------------------------------------------
# registry / save / preview (remaining assets are registered below)
# --------------------------------------------------------------------------
REGISTRY = []


def reg(path, w, h, fn, ax=0.5, ay=0.5, group="prop"):
    REGISTRY.append((path, w, h, fn, ax, ay, group))


def build_all():
    for path, w, h, fn, ax, ay, group in REGISTRY:
        img = fn()
        assert img.size == (w, h), f"{path}: got {img.size}, want {(w, h)}"
        assert img.mode == "RGBA", f"{path}: mode {img.mode}"
        dst = os.path.join(OUT, path)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        img.save(dst)
    print(f"saved {len(REGISTRY)} sprites")


# --------------------------------------------------------------------------
# verification
# --------------------------------------------------------------------------
def parse_manifest_groups():
    """Read src/render/assetManifest.ts (read-only) and return entries for prop/tile/room/fx."""
    import re
    mf = os.path.join(ROOT, "src", "render", "assetManifest.ts")
    txt = open(mf, encoding="utf-8").read()
    pat = re.compile(r'spec\("(\w+)",\s*"([\w]+)",\s*"([\w/]+\.png)",\s*(\d+),\s*(\d+),\s*([\d.]+),\s*([\d.]+)\)')
    out = []
    for m in pat.finditer(txt):
        group, key, path, w, h, ax, ay = m.groups()
        if group in ("prop", "tile", "room", "fx"):
            out.append(dict(group=group, key=key, path=path, w=int(w), h=int(h), ax=float(ax), ay=float(ay)))
    return out


def verify(verbose=True):
    errors = []
    manifest = parse_manifest_groups()
    reg_by_path = {r[0]: r for r in REGISTRY}
    man_by_path = {e["path"]: e for e in manifest}
    if set(reg_by_path) != set(man_by_path):
        errors.append(f"registry/manifest mismatch: missing {sorted(set(man_by_path) - set(reg_by_path))}, extra {sorted(set(reg_by_path) - set(man_by_path))}")
    for e in manifest:
        r = reg_by_path.get(e["path"])
        if r is None:
            continue
        path, w, h, fn, ax, ay, group = r
        if (w, h) != (e["w"], e["h"]):
            errors.append(f"{path}: registry size {(w, h)} != manifest {(e['w'], e['h'])}")
        if abs(ax - e["ax"]) > 1e-6 or abs(ay - e["ay"]) > 1e-6:
            errors.append(f"{path}: anchor mismatch reg {(ax, ay)} vs manifest {(e['ax'], e['ay'])}")
        if group != e["group"]:
            errors.append(f"{path}: group mismatch {group} vs {e['group']}")
        disk = os.path.join(OUT, e["path"])
        if not os.path.exists(disk):
            errors.append(f"{e['path']}: missing on disk")
            continue
        im = Image.open(disk)
        if im.size != (e["w"], e["h"]):
            errors.append(f"{e['path']}: disk size {im.size} != {(e['w'], e['h'])}")
        if im.mode != "RGBA":
            errors.append(f"{e['path']}: mode {im.mode} != RGBA")
    # registry entries not represented in manifest groups
    extra = sorted(set(reg_by_path) - set(man_by_path))
    if extra:
        errors.append(f"extra registry entries: {extra}")

    # ---- tile checks
    tile_paths = [e["path"] for e in manifest if e["group"] == "tile"] + ["room/room_floor_0.png", "room/room_floor_1.png"]
    tile_imgs = {p: Image.open(os.path.join(OUT, p)).convert("RGBA") for p in tile_paths}
    for p, im in tile_imgs.items():
        inside_bad = outside_bad = 0
        for y in range(32):
            for x in range(64):
                a = im.getpixel((x, y))[3]
                if (x, y) in TILE_MASK:
                    if a != 255:
                        inside_bad += 1
                else:
                    if a != 0:
                        outside_bad += 1
        if inside_bad or outside_bad:
            errors.append(f"{p}: alpha partition violation inside={inside_bad} outside={outside_bad}")
    # tiling coverage: every pixel of a test window belongs to exactly one diamond
    cover = {}
    for b in range(-4, 7):
        for a in range(-4, 6):
            x0 = 64 * a + 32 * (b % 2)
            y0 = 16 * b
            for (lx, ly) in TILE_MASK:
                pnt = (x0 + lx, y0 + ly)
                cover[pnt] = cover.get(pnt, 0) + 1
    gaps = overlaps = 0
    for y in range(-16, 80):
        for x in range(-32, 160):
            c = cover.get((x, y), 0)
            if c == 0:
                gaps += 1
            elif c > 1:
                overlaps += 1
    if gaps or overlaps:
        errors.append(f"tile tiling coverage over 192x96 window: gaps={gaps} overlaps={overlaps}")
    # tiled random patch: all pixels opaque (no gaps) across a 320x176 patch
    rng = random.Random(1)
    snow_keys = [p for p in tile_paths if "tile_snow" in p]
    patch = Image.new("RGBA", (320, 176), (0, 0, 0, 0))
    for b in range(-1, 13):
        for a in range(-2, 7):
            x0 = 64 * a + 32 * (b % 2)
            y0 = 16 * b
            im = tile_imgs[rng.choice(snow_keys)]
            if x0 >= 0 and y0 >= 0 and x0 + 64 <= 320 and y0 + 32 <= 176:
                patch.alpha_composite(im, (x0, y0))
            else:
                sx, sy = max(0, -x0), max(0, -y0)
                if sx < 64 and sy < 32:
                    patch.alpha_composite(im.crop((sx, sy, 64, 32)), (x0 + sx, y0 + sy))
    holes = sum(1 for y in range(176) for x in range(320) if patch.getpixel((x, y))[3] != 255)
    if holes:
        errors.append(f"tiled snow patch has {holes} non-opaque pixels")

    # ---- mean colour consistency across variants
    def mean_rgb(p):
        im = tile_imgs[p]
        px = [im.getpixel((x, y)) for (x, y) in TILE_MASK]
        return tuple(sum(c[i] for c in px) / len(px) for i in range(3))
    for grp, tol in ((snow_keys, 2.0), ([p for p in tile_paths if "tile_ice" in p], 1.5),
                     (["room/room_floor_0.png", "room/room_floor_1.png"], 1.0)):
        ms = [mean_rgb(p) for p in grp]
        for i in range(3):
            if max(m[i] for m in ms) - min(m[i] for m in ms) > tol:
                errors.append(f"mean colour spread too large in {grp}: {ms}")

    # ---- entry ring centre transparent
    ring = Image.open(os.path.join(OUT, "world/entry_ring.png")).convert("RGBA")
    bad = 0
    for y in range(64):
        for x in range(128):
            if math.hypot((x + 0.5 - 64) / 54.0, (y + 0.5 - 32) / 24.0) < 0.70 and ring.getpixel((x, y))[3] != 0:
                bad += 1
    if bad:
        errors.append(f"entry_ring centre not transparent: {bad} px")

    # ---- igloo base check: widest opaque span near y=112 should be ~136
    ig = Image.open(os.path.join(OUT, "world/igloo.png")).convert("RGBA")
    spans = []
    for y in range(94, 107):
        xs = [x for x in range(160) if ig.getpixel((x, y))[3] > 0]
        spans.append((y, max(xs) - min(xs) + 1))
    widest = max(s[1] for s in spans)
    if not (130 <= widest <= 144):
        errors.append(f"igloo widest span {widest} outside 130..144")

    if verbose:
        print(f"manifest entries (prop/tile/room/fx): {len(manifest)}  registry: {len(REGISTRY)}")
        print(f"igloo widest opaque span: {widest}px  | tiled snow patch holes: {holes}  | ring centre bad px: {bad}")
        for grp in (snow_keys, [p for p in tile_paths if "tile_ice" in p], ["room/room_floor_0.png", "room/room_floor_1.png"]):
            print("  mean rgb:", ", ".join(f"{os.path.basename(p)}={tuple(round(v, 1) for v in mean_rgb(p))}" for p in grp))
    if errors:
        print("VERIFY FAILED:")
        for e in errors:
            print("  -", e)
        return False, errors
    print("VERIFY OK: all manifest prop/tile/room/fx files exist with exact dimensions, RGBA, opaque diamond tiles, zero tiling gaps")
    return True, []


# --------------------------------------------------------------------------
# contact sheet preview
# --------------------------------------------------------------------------
def _font(size, bold=False):
    cands = ["C:/Windows/Fonts/consolab.ttf" if bold else "C:/Windows/Fonts/consola.ttf",
             "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
             "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"]
    for c in cands:
        if os.path.exists(c):
            try:
                return ImageFont.truetype(c, size)
            except Exception:
                pass
    return ImageFont.load_default()


def sprite(path):
    return Image.open(os.path.join(OUT, path)).convert("RGBA")


def paste_pivot(dst, img, px, py, ax, ay):
    x = int(round(px - ax * img.width))
    y = int(round(py - ay * img.height))
    # alpha_composite with clipping
    sx = max(0, -x)
    sy = max(0, -y)
    ex = min(img.width, dst.width - x)
    ey = min(img.height, dst.height - y)
    if ex > sx and ey > sy:
        dst.alpha_composite(img.crop((sx, sy, ex, ey)), (x + sx, y + sy))
    return (x, y)


def make_snow_patch(w, h, seed=1):
    keys = ["tiles/tile_snow_0.png", "tiles/tile_snow_1.png", "tiles/tile_snow_2.png", "tiles/tile_snow_3.png"]
    imgs = [sprite(k) for k in keys]
    rng = random.Random(seed)
    out = Image.new("RGBA", (w, h), (199, 214, 245, 255))
    for b in range(-1, h // 16 + 2):
        for a in range(-2, w // 64 + 3):
            x0 = 64 * a + 32 * (b % 2)
            y0 = 16 * b
            im = imgs[rng.randrange(4)]
            sx = max(0, -x0)
            sy = max(0, -y0)
            ex = min(64, w - x0)
            ey = min(32, h - y0)
            if ex > sx and ey > sy:
                out.alpha_composite(im.crop((sx, sy, ex, ey)), (x0 + sx, y0 + sy))
    return out


def make_tile_patch(keys, w, h, seed=1, bg=(255, 0, 255, 255)):
    imgs = [sprite(k) for k in keys]
    rng = random.Random(seed)
    out = Image.new("RGBA", (w, h), bg)
    for b in range(-1, h // 16 + 2):
        for a in range(-2, w // 64 + 3):
            x0 = 64 * a + 32 * (b % 2)
            y0 = 16 * b
            im = imgs[rng.randrange(len(imgs))]
            sx = max(0, -x0)
            sy = max(0, -y0)
            ex = min(64, w - x0)
            ey = min(32, h - y0)
            if ex > sx and ey > sy:
                out.alpha_composite(im.crop((sx, sy, ex, ey)), (x0 + sx, y0 + sy))
    return out


def build_room_composition():
    """Compose the 16x11 interior preview at 1x: floor + border walls + mats + door mat + rug + chest + lanterns."""
    W_ROOM, H_ROOM = 16, 11
    rng = random.Random(42)

    def iso(x, y):
        return ((x - y) * 32.0, (x + y) * 16.0)

    floor0, floor1 = sprite("room/room_floor_0.png"), sprite("room/room_floor_1.png")
    wall = sprite("room/room_wall.png")
    lantern = sprite("room/lantern.png")
    rug = sprite("room/room_rug.png")
    door_mat = sprite("room/door_mat.png")
    chest = sprite("world/chest_closed.png")
    mats = [sprite(f"room/mat_{i}.png") for i in range(6)]

    items = []  # (depth, kind, payload)
    # floor (including a border ring under the back walls)
    for ix in range(-1, W_ROOM):
        for iy in range(-1, H_ROOM):
            cx_, cy_ = iso(ix, iy)
            # deterministic mix of the two floor tiles
            v = 1 if ((ix * 7 + iy * 13 + ix * iy * 3) % 5) < 2 else 0
            # border ring tiles use variant 0 to keep the room crisp
            if ix < 0 or iy < 0:
                v = 0
            items.append((ix + iy, "floor", ((int(round(cx_ - 32)), int(round(cy_ - 16))), floor1 if v else floor0)))
    # border walls: back-left edge (cells (-1, iy)) and back-right edge (cells (ix, -1))
    for iy in range(0, H_ROOM):
        cx_, cy_ = iso(-1, iy)
        items.append(((-1 + iy) + 0.5, "wall", ((int(round(cx_)), int(round(cy_))), wall)))
    for ix in range(0, W_ROOM):
        cx_, cy_ = iso(ix, -1)
        items.append(((ix - 1) + 0.5, "wall", ((int(round(cx_)), int(round(cy_))), wall)))

    def add_prop(key_or_img, x, y, ax=0.5, ay=0.5, depth_bias=0.0):
        img = key_or_img if isinstance(key_or_img, Image.Image) else sprite(key_or_img)
        cx_, cy_ = iso(x, y)
        items.append((x + y + depth_bias, "prop", ((round(cx_), round(cy_)), img, ax, ay)))

    # cosy rug at the room centre (behind the mats row)
    add_prop(rug, 8.0, 3.25, 0.5, 0.5)
    # chest near the north wall
    add_prop(chest, 8.0, 1.25, 0.5, 0.88)
    # standing lanterns flanking the chest / back wall
    add_prop(lantern, 2.2, 1.15, 0.5, 0.9)
    add_prop(lantern, 13.8, 1.15, 0.5, 0.9)
    add_prop(lantern, 2.0, 8.4, 0.5, 0.9)
    # six spawn mats in a row (matPosition: x = 8 + (i - 2.5) * 1.9, y = 5.8)
    for i in range(6):
        mx = 8.0 + (i - 2.5) * 1.9
        add_prop(mats[i], mx, 5.8, 0.5, 0.5, depth_bias=0.01 * i)
    # exit door mat at the exit zone centre (8, 10.3)
    add_prop(door_mat, 8.0, 10.3, 0.5, 0.5)

    # sort: floor by depth (ties: x then y), then walls/props by depth
    def sort_key(it):
        depth, kind, payload = it
        if kind == "floor":
            return (0, depth, payload[0][0], payload[0][1])
        if kind == "wall":
            return (1, depth, 0, 0)
        return (2, depth, 0, 0)

    items.sort(key=sort_key)

    # compute bounds
    layers = []
    minx = miny = 10 ** 9
    maxx = maxy = -10 ** 9
    for depth, kind, payload in items:
        if kind == "floor":
            (x0, y0), img = payload
            bx0, by0, bx1, by1 = x0, y0, x0 + img.width, y0 + img.height
        elif kind == "wall":
            (px_, py_), img = payload
            x0 = round(px_ - 0.5 * img.width)
            y0 = round(py_ - 0.9 * img.height)
            bx0, by0, bx1, by1 = x0, y0, x0 + img.width, y0 + img.height
        else:
            (px_, py_), img, ax, ay = payload
            x0 = round(px_ - ax * img.width)
            y0 = round(py_ - ay * img.height)
            bx0, by0, bx1, by1 = x0, y0, x0 + img.width, y0 + img.height
        maxx = max(maxx, bx1)
        maxy = max(maxy, by1)
        minx = min(minx, bx0)
        miny = min(miny, by0)
        layers.append((kind, x0, y0, img))
    pad = 8
    comp = Image.new("RGBA", (maxx - minx + pad * 2, maxy - miny + pad * 2), (0, 0, 0, 0))
    # soft dark floor thickness under the front edges (simple stylised skirt)
    skirt = Image.new("RGBA", comp.size, (0, 0, 0, 0))
    for kind, x0, y0, img in layers:
        if kind == "floor":
            skirt.alpha_composite(Image.new("RGBA", img.size, (30, 34, 82, 255)), (x0 - minx + pad, y0 - miny + pad + 4))
    # mask skirt to floor union: just draw before floors
    comp.alpha_composite(skirt)
    for kind, x0, y0, img in layers:
        comp.alpha_composite(img, (x0 - minx + pad, y0 - miny + pad))
    return comp, (minx - pad, miny - pad)


def make_contact_sheet():
    W = 1720
    preview = {}
    preview["h"] = 0

    # ---------------- section geometry ----------------
    y_props = 104
    h_props = 560
    y_tiles = y_props + h_props + 46
    h_tiles = 322
    y_room = y_tiles + h_tiles + 46
    # build room comp first to know its height
    room_comp, _ = build_room_composition()
    h_room = max(room_comp.height + 28, 548)
    H = y_room + h_room + 26

    # ---------------- background ----------------
    bg = Px(W, H, fill=C("#0b1230"))
    bg_pil = bg.to_pil()
    # vertical gradient + stars + soft aurora ribbons
    g = Px(W, H)
    top, mid, bot = C("#081026"), C("#0e1638"), C("#0a1028")
    for y in range(H):
        t = y / H
        col = mix(top, mid, smoothstep(0.0, 0.45, t)) if t < 0.45 else mix(mid, bot, smoothstep(0.45, 1.0, t))
        for x in range(W):
            g.set(x, y, col)
    rng = random.Random(2026)
    for _ in range(260):
        x, y = rng.randrange(W), rng.randrange(H)
        r = rng.random()
        if r < 0.6:
            g.set(x, y, mix(C("#0e1638"), C("#8ea6dc"), 0.35 + 0.3 * rng.random()))
        elif r < 0.85:
            g.set(x, y, mix(C("#0e1638"), C("#c7d6f5"), 0.55))
        else:
            g.set(x, y, C("#ffe08a"))
    # faint aurora ribbons across the header / background
    for (off, amp, ph, col, al) in [(46, 16, 0.2, TEAL, 0.12), (62, 20, 1.7, VIOLET, 0.11), (80, 14, 3.1, PINK, 0.08)]:
        for x in range(W):
            yc = off + amp * math.sin(x * 0.006 + ph) + 8 * math.sin(x * 0.017 + ph * 2)
            for y in range(int(yc - 14), int(yc + 15)):
                if 0 <= y < H:
                    q = abs(y - yc) / 14.0
                    if q < 1.0:
                        g.blend(x, y, col, al * (1.0 - q) ** 1.5)
    canvas = g.to_pil()
    draw = ImageDraw.Draw(canvas)

    f_title = _font(34, True)
    f_sub = _font(17, False)
    f_head = _font(22, True)
    f_lab = _font(15, False)
    f_lab_b = _font(15, True)
    f_small = _font(13, False)
    C_TXT = (234, 243, 255, 255)
    C_DIM = (158, 178, 222, 255)
    C_ACC = (255, 224, 138, 255)
    C_TEAL = (75, 224, 192, 255)
    C_INK = (6, 10, 28, 255)
    C_LINE = (60, 79, 143, 255)

    # header
    draw.text((34, 20), "PROJECT ICICLE BREAK", font=f_title, fill=C_TXT)
    t_w = draw.textlength("PROJECT ICICLE BREAK", font=f_title)
    draw.text((34 + t_w + 22, 34), "world · tiles · room  —  pixel art contact sheet (1× native, Blue-hour aurora)", font=f_sub, fill=C_ACC)
    # little snowflake + line
    draw.line([(34, 72), (W - 34, 72)], fill=C_LINE, width=2)

    # ---------------- WORLD PROPS panel (on real tiled snow) ----------------
    px0, py0 = 24, y_props
    pw, ph = W - 48, h_props
    patch = make_snow_patch(pw, ph, seed=11)
    canvas.alpha_composite(patch, (px0, py0))
    draw.rectangle([px0 - 2, py0 - 2, px0 + pw + 1, py0 + ph + 1], outline=C_LINE, width=2)
    draw.rectangle([px0 + 10, py0 - 14, px0 + 330, py0 + 12], fill=(11, 18, 48, 235), outline=C_LINE, width=2)
    draw.text((px0 + 20, py0 - 11), "WORLD PROPS  ·  1× on snow tiles", font=f_lab_b, fill=C_ACC)

    # tags drawn at the end of rows (on the snow, deep ink-blue)
    C_TAG = (44, 58, 110, 255)
    C_TAG2 = (64, 82, 140, 255)

    def place(path, px, py, label=None, lab_dy=None, ax=0.5, ay=0.5):
        img = sprite(path)
        if "/" in path:
            for (rpath, rw, rh, fn, rax, ray, grp) in REGISTRY:
                if rpath == path:
                    ax, ay = rax, ray
        paste_pivot(canvas, img, px, py, ax, ay)
        if label:
            tw = draw.textlength(label, font=f_small)
            ly = py + (lab_dy if lab_dy is not None else 38)
            draw.text((round(px - tw / 2), round(ly)), label, font=f_small, fill=C_TAG)

    rowA = 330
    # igloo plain
    place("world/igloo.png", 128, rowA + 6, "igloo")
    # igloo + door composite (door pivot 12px in front of the dome base)
    place("world/igloo.png", 322, rowA + 6, "igloo + igloo_door")
    paste_pivot(canvas, sprite("world/igloo_door.png"), 322, rowA + 18, 0.5, 0.96)
    place("world/igloo_wreck.png", 520, rowA, "igloo_wreck")
    place("world/shelter.png", 702, rowA + 2, "shelter")
    place("world/pine_0.png", 836, rowA + 12, "pine_0")
    place("world/pine_1.png", 930, rowA + 12, "pine_1")
    place("world/pine_2.png", 1024, rowA + 12, "pine_2 (lights)")
    place("world/rock_0.png", 1122, rowA + 14, "rock_0")
    place("world/rock_1.png", 1206, rowA + 14, "rock_1")
    place("world/ice_0.png", 1298, rowA + 13, "ice_0")
    place("world/ice_1.png", 1382, rowA + 13, "ice_1")
    place("world/chest_closed.png", 1472, rowA + 14, "chest_closed")
    place("world/chest_open.png", 1556, rowA + 14, "chest_open")
    draw.text((1318, py0 + 336), "snow ground = real tile_snow_0..3 mix tiled at 1×", font=f_small, fill=C_TAG2)

    rowB = 598
    for i in range(4):
        place(f"world/fire_{i}.png", 72 + i * 72, rowB, f"fire_{i}", lab_dy=22)
    # entry ring
    paste_pivot(canvas, sprite("world/entry_ring.png"), 426, 584, 0.5, 0.5)
    tw = draw.textlength("entry_ring", font=f_small)
    draw.text((round(426 - tw / 2), rowB + 24), "entry_ring", font=f_small, fill=C_TAG)
    place("world/deco_drift_0.png", 520, rowB + 6, "deco_drift_0", lab_dy=22)
    place("world/deco_drift_1.png", 614, rowB + 6, "deco_drift_1", lab_dy=22)
    place("world/deco_twig_0.png", 704, rowB + 2, "deco_twig_0", lab_dy=26)
    place("world/deco_twig_1.png", 760, rowB + 2, "deco_twig_1", lab_dy=38)
    place("world/deco_footprints.png", 834, rowB - 6, "deco_footprints", lab_dy=32)
    place("world/deco_shard_0.png", 942, rowB + 10, "deco_shard_0", lab_dy=22)
    place("world/deco_shard_1.png", 994, rowB + 10, "deco_shard_1", lab_dy=36)
    # extra deco scatter to show them in context
    place("world/deco_drift_0.png", 1062, rowB + 8)
    place("world/deco_twig_1.png", 1118, rowB - 4)
    place("world/deco_shard_0.png", 1168, rowB + 8)
    place("world/deco_footprints.png", 1234, rowB - 8)
    place("world/deco_drift_1.png", 1310, rowB + 8)
    place("world/deco_shard_1.png", 1362, rowB + 8)
    place("world/deco_twig_0.png", 1412, rowB)
    draw.text((1466, rowB - 20), "deco scatter: soft, non-solid,", font=f_small, fill=C_TAG2)
    draw.text((1466, rowB - 3), "transparent, loose on right.", font=f_small, fill=C_TAG2)

    # ---------------- TILES section ----------------
    draw.text((34, y_tiles - 8), "TILES  ·  pixel-exact iso diamonds (64×32), tiled on dark backdrop to prove zero gaps", font=f_head, fill=C_TXT)
    ty = y_tiles + 28
    patch_snow = make_tile_patch([f"tiles/tile_snow_{i}.png" for i in range(4)], 320, 176, seed=3, bg=(24, 34, 79, 255))
    patch_ice = make_tile_patch([f"tiles/tile_ice_{i}.png" for i in range(2)], 320, 176, seed=5, bg=(24, 34, 79, 255))
    patch_floor = make_tile_patch(["room/room_floor_0.png", "room/room_floor_1.png"], 320, 176, seed=7, bg=(24, 34, 79, 255))
    for i, (p, lab, xx) in enumerate([(patch_snow, "SNOW MIX  ·  4 variants tiled", 44),
                                      (patch_ice, "ICE MIX  ·  2 variants tiled", 392),
                                      (patch_floor, "ROOM FLOOR  ·  2 variants tiled", 740)]):
        canvas.alpha_composite(p, (xx, ty + 22))
        draw.rectangle([xx - 2, ty + 20, xx + 321, ty + 22 + 177], outline=C_LINE, width=2)
        draw.text((xx + 2, ty), lab, font=f_lab_b, fill=C_ACC)
    # single tiles at 2x
    draw.text((1096, ty), "single tiles at 2× (crisp pixel check)", font=f_lab_b, fill=C_ACC)
    sx0 = 1096
    sy0 = ty + 28
    names = ["tile_snow_0", "tile_snow_1", "tile_snow_2", "tile_snow_3", "tile_ice_0", "tile_ice_1"]
    for i, nm in enumerate(names):
        t = sprite(f"tiles/{nm}.png")
        t2 = t.resize((128, 64), Image.NEAREST)
        col = i % 3
        row = i // 3
        xx = sx0 + col * 136
        yy = sy0 + row * 84
        draw.rectangle([xx - 3, yy - 3, xx + 130, yy + 66], fill=(24, 34, 79, 255), outline=C_LINE, width=1)
        canvas.alpha_composite(t2, (xx, yy))
        draw.text((xx + 2, yy + 66), nm, font=f_small, fill=C_DIM)
    # legend line
    draw.text((sx0, sy0 + 186), "diamond rule: |dx|/32 + |dy|/16 < 1 covers 1024 px per tile;", font=f_small, fill=C_DIM)
    draw.text((sx0, sy0 + 203), "lattice (64a+32b, 16b) partitions the plane exactly: 0 gaps, 0 overlaps.", font=f_small, fill=C_DIM)
    draw.text((sx0, sy0 + 228), "snow variants share mean colour ±1 RGB so random mixing never beads;", font=f_small, fill=C_DIM)
    draw.text((sx0, sy0 + 245), "ice uses an inset bevel + cracks; floor is warm lavender so sprites pop.", font=f_small, fill=C_DIM)

    # ---------------- ROOM section ----------------
    draw.text((34, y_room - 8), "ROOM  ·  composed 16×11 igloo interior at 1× (floor, repeating walls, mats, rug, door_mat, lantern, chest)", font=f_head, fill=C_TXT)
    ry0 = y_room + 28
    # left panel with room composition
    rp_w = room_comp.width + 28
    rp_h = h_room - 40
    draw.rectangle([24, ry0, 24 + rp_w, ry0 + rp_h], fill=(14, 22, 56, 255), outline=C_LINE, width=2)
    # subtle floor glow in panel
    canvas.alpha_composite(room_comp, (24 + 14, ry0 + max(8, (rp_h - room_comp.height) // 2)))

    # right panel with individual room pieces at 1x (1:1)
    rx0 = 24 + rp_w + 20
    rw_ = W - 24 - rx0
    draw.rectangle([rx0, ry0, rx0 + rw_, ry0 + rp_h], fill=(14, 22, 56, 255), outline=C_LINE, width=2)
    draw.text((rx0 + 16, ry0 + 10), "ROOM PIECES  ·  1× on indigo (as on dark panels)", font=f_lab_b, fill=C_ACC)
    # mats 3 columns x 2 rows with labels underneath
    mat_labs = ["mat_0 pink", "mat_1 teal", "mat_2 orange", "mat_3 violet", "mat_4 ice", "mat_5 warm glow"]
    for i in range(6):
        mx = rx0 + 64 + (i % 3) * 158
        my = ry0 + 62 + (i // 3) * 70
        paste_pivot(canvas, sprite(f"room/mat_{i}.png"), mx, my, 0.5, 0.5)
        tw = draw.textlength(mat_labs[i], font=f_small)
        draw.text((round(mx - tw / 2), round(my + 26)), mat_labs[i], font=f_small, fill=C_DIM)
    # door mat + rug side by side
    bx = rx0 + 18
    by = ry0 + 192
    paste_pivot(canvas, sprite("room/door_mat.png"), bx + 64, by + 36, 0.5, 0.5)
    draw.text((bx + 132, by + 14), "door_mat 128×64", font=f_small, fill=C_ACC)
    draw.text((bx + 132, by + 31), "exit rug (2.4×1.4 zone),", font=f_small, fill=C_DIM)
    draw.text((bx + 132, by + 47), "arrow points out, teal edge", font=f_small, fill=C_DIM)
    rx_ = bx + 318
    paste_pivot(canvas, sprite("room/room_rug.png"), rx_ + 70, by + 36, 0.5, 0.5)
    draw.text((rx_ + 146, by + 14), "room_rug 140×70", font=f_small, fill=C_ACC)
    draw.text((rx_ + 146, by + 31), "aurora ribbons +", font=f_small, fill=C_DIM)
    draw.text((rx_ + 146, by + 47), "star medallion", font=f_small, fill=C_DIM)
    draw.text((bx + 2, by + 84), "Mats 88×44: isometric ellipse + chunky fringe, woven rings, snowflake motif,", font=f_small, fill=C_DIM)
    draw.text((bx + 2, by + 101), "6 accents (pink, teal, orange, violet, ice, warm glow). All share ink #060a1c outlines.", font=f_small, fill=C_DIM)
    # wall strip + lantern at bottom of panel
    wy = ry0 + rp_h - 108
    wx = bx + 6
    for i in range(4):
        paste_pivot(canvas, sprite("room/room_wall.png"), wx + 36 + i * 72, wy + 86, 0.5, 0.9)
    paste_pivot(canvas, sprite("room/lantern.png"), wx + 4 * 72 + 58, wy + 84, 0.5, 0.9)
    tx_ = wx + 4 * 72 + 84
    draw.text((tx_, wy + 26), "room_wall 72×92", font=f_small, fill=C_ACC)
    draw.text((tx_, wy + 42), "repeats along border", font=f_small, fill=C_DIM)
    draw.text((tx_, wy + 64), "lantern 36×52", font=f_small, fill=C_ACC)
    draw.text((tx_, wy + 80), "warm halo, own glow", font=f_small, fill=C_DIM)

    os.makedirs(PREVIEW, exist_ok=True)
    dst = os.path.join(PREVIEW, "world_contact.png")
    canvas.convert("RGB").save(dst)
    return dst, canvas.size


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else None
    if only and only not in ("all", "verify", "preview"):
        for path, w, h, fn, ax, ay, group in REGISTRY:
            if only in path or only == group:
                img = fn()
                dst = os.path.join(OUT, path)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                img.save(dst)
        print(f"rendered subset matching {only!r}")
        return
    build_all()
    ok, _ = verify()
    if not ok:
        sys.exit(1)
    dst, size = make_contact_sheet()
    print(f"preview: {dst} {size}")


reg("world/igloo.png", 160, 136, make_igloo, 0.5, 0.82, "prop")
reg("world/igloo_door.png", 60, 80, make_igloo_door, 0.5, 0.96, "prop")
reg("world/igloo_wreck.png", 160, 124, make_igloo_wreck, 0.5, 0.85, "prop")
for _f in range(4):
    reg(f"world/fire_{_f}.png", 64, 72, (lambda f=_f: make_fire(f)), 0.5, 0.88, "prop")
reg("world/chest_closed.png", 56, 52, lambda: make_chest(False), 0.5, 0.88, "prop")
reg("world/chest_open.png", 56, 52, lambda: make_chest(True), 0.5, 0.88, "prop")
reg("world/shelter.png", 144, 116, make_shelter, 0.5, 0.84, "prop")
for _v in range(3):
    reg(f"world/pine_{_v}.png", 96, 124, (lambda v=_v: make_pine(v)), 0.5, 0.9, "prop")
for _v in range(2):
    reg(f"world/rock_{_v}.png", 76, 60, (lambda v=_v: make_rock(v)), 0.5, 0.86, "prop")
for _v in range(2):
    reg(f"world/ice_{_v}.png", 76, 68, (lambda v=_v: make_ice(v)), 0.5, 0.86, "prop")
for _v in range(2):
    reg(f"world/deco_drift_{_v}.png", 56, 28, (lambda v=_v: make_drift(v)), 0.5, 0.75, "prop")
for _v in range(2):
    reg(f"world/deco_twig_{_v}.png", 44, 24, (lambda v=_v: make_twig(v)), 0.5, 0.7, "prop")
reg("world/deco_footprints.png", 48, 30, make_footprints, 0.5, 0.5, "prop")
for _v in range(2):
    reg(f"world/deco_shard_{_v}.png", 34, 34, (lambda v=_v: make_shard(v)), 0.5, 0.8, "prop")
reg("world/entry_ring.png", 128, 64, make_entry_ring, 0.5, 0.5, "fx")
for _v in range(4):
    reg(f"tiles/tile_snow_{_v}.png", 64, 32, (lambda v=_v: make_snow_tile(v)), 0.5, 0.5, "tile")
for _v in range(2):
    reg(f"tiles/tile_ice_{_v}.png", 64, 32, (lambda v=_v: make_ice_tile(v)), 0.5, 0.5, "tile")
for _v in range(2):
    reg(f"room/room_floor_{_v}.png", 64, 32, (lambda v=_v: make_room_floor(v)), 0.5, 0.5, "room")
reg("room/room_wall.png", 72, 92, make_room_wall, 0.5, 0.9, "room")
for _v in range(6):
    reg(f"room/mat_{_v}.png", 88, 44, (lambda v=_v: make_mat(v)), 0.5, 0.5, "room")
reg("room/door_mat.png", 128, 64, make_door_mat, 0.5, 0.5, "room")
reg("room/lantern.png", 36, 52, make_lantern, 0.5, 0.9, "room")
reg("room/room_rug.png", 140, 70, make_room_rug, 0.5, 0.5, "room")

if __name__ == "__main__":
    main()
