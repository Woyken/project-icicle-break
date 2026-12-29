#!/usr/bin/env python3
"""Deterministic item-icon generator for Project Icicle Break.

Generates the 18 equipment icons listed in ITEM_IDS_FOR_ART
(`src/render/assetManifest.ts`) as 48x48 RGBA PNGs with transparent
backgrounds, written to `public/sprites/items/item_<id>.png`, plus a
review contact sheet at `tools/art/preview/items_contact.png`.

Style: chunky pixel-art game icons, Blue-hour aurora palette, ink outline
(#060a1c), 2-4 px colour clusters, bright highlight pixels and a small
set-coloured sparkle accent (Warm #ffb347, Frost #7fd8ff, Flurry #4be0c0).

Pure Python 3 + Pillow, no randomness: running the script twice produces
byte-identical PNGs.

Usage:  python tools/art/items.py
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W = H = 48
ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "public" / "sprites" / "items"
PREVIEW_PATH = ROOT / "tools" / "art" / "preview" / "items_contact.png"


# --------------------------------------------------------------------------
# Palette (Blue-hour aurora, src/styles/tokens.css + item-specific tones)
# --------------------------------------------------------------------------
def hx(s: str, a: int = 255):
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


INK = hx("060a1c")
INK2 = hx("0b1230")
INK3 = hx("141d47")
NIGHT = hx("18224f")
NIGHT_L = hx("27356b")
NIGHT_LL = hx("3a4885")

SNOW = hx("c7d6f5")
SNOW_HI = hx("eaf3ff")
SNOW_MUT = hx("8ea6dc")
WHITE = hx("ffffff")

ICE = hx("7fd8ff")
ICE_HI = hx("c4f0ff")
ICE_PALE = hx("dff6ff")
ICE_MID = hx("55b8f2")
ICE_DEEP = hx("3f9be0")
ICE_DARK = hx("2b62b8")
STEEL = hx("3a55b0")
ARMOR = hx("3d6fd0")
ARMOR_LT = hx("6da8f0")
ARMOR_DK = hx("223f8f")
ARMOR_DEEP = hx("1a3278")

TEAL = hx("4be0c0")
TEAL_HI = hx("9ff5e2")
TEAL_MID = hx("2fb8a8")
TEAL_DEEP = hx("1e9e96")
TEAL_DARK = hx("146b75")

PINK = hx("ff7ad9")
PINK_HI = hx("ffc4f0")
PINK_DK = hx("b43d9a")
VIOLET = hx("9b6bff")

FIRE = hx("ffb347")
FIRE_HI = hx("ffd27a")
GLOW = hx("ffe08a")
ORANGE = hx("ff8a2f")
ORANGE_HI = hx("ffb066")
ORANGE_DEEP = hx("e2621f")
ORANGE_DARK = hx("b5431a")
YELLOW = hx("ffd23f")
YELLOW_HI = hx("fff0a0")
YELLOW_DK = hx("d98a22")

CREAM = hx("fff2d6")
CREAM_HI = hx("fffbf0")
CREAM_SH = hx("efd3a8")
CREAM_DK = hx("cfa877")
CREAM_DEEP = hx("a67c4d")

ROSE = hx("ff5d7a")
ROSE_HI = hx("ff9db0")
ROSE_DK = hx("c9304f")
ROSE_DEEP = hx("99203e")

RED = hx("e8455a")
RED_HI = hx("ff8a8a")
RED_DK = hx("b62f45")
RED_DEEP = hx("821c30")

TAN = hx("e6b678")
TAN_HI = hx("ffe0a8")
TAN_SH = hx("c8924f")
TAN_DK = hx("a06a38")
TAN_DEEP = hx("6f4526")

IRON = hx("2a3252")
IRON_HI = hx("4c5a85")
IRON_DK = hx("161c36")
PAN = hx("1a2138")
PAN_DK = hx("0c1124")
PAN_HI = hx("343d60")

FISH = hx("3fb8f7")
FISH_LT = hx("6fd0fb")
FISH_BELLY = hx("c7f1ff")
FISH_DK = hx("2a86e6")

COAL = hx("111730")
COAL_HI = hx("4a5885")

SETS = {
    "warm": {"accent": FIRE, "shine": GLOW, "deep": ORANGE_DEEP},
    "frost": {"accent": ICE, "shine": SNOW_HI, "deep": ICE_DEEP},
    "flurry": {"accent": TEAL, "shine": TEAL_HI, "deep": TEAL_DEEP},
}


# --------------------------------------------------------------------------
# Colour helpers
# --------------------------------------------------------------------------
def mul(c, f):
    return (
        max(0, min(255, round(c[0] * f))),
        max(0, min(255, round(c[1] * f))),
        max(0, min(255, round(c[2] * f))),
        c[3] if len(c) > 3 else 255,
    )


def mix(a, b, t):
    return (
        round(a[0] * (1 - t) + b[0] * t),
        round(a[1] * (1 - t) + b[1] * t),
        round(a[2] * (1 - t) + b[2] * t),
        255,
    )


def _resolve(col, x, y):
    return col(x, y) if callable(col) else col


# --------------------------------------------------------------------------
# Tiny raster canvas + primitives (hard-edged, no anti-aliasing)
# --------------------------------------------------------------------------
class Canvas:
    def __init__(self):
        self.g = [[None for _ in range(W)] for _ in range(H)]

    def get(self, x, y):
        if 0 <= x < W and 0 <= y < H:
            return self.g[y][x]
        return None

    def put(self, x, y, col):
        if col is not None and 0 <= x < W and 0 <= y < H:
            self.g[y][x] = col

    def mask(self):
        return {(x, y) for y in range(H) for x in range(W) if self.g[y][x] is not None}

    def to_image(self):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        px = im.load()
        for y in range(H):
            for x in range(W):
                p = self.g[y][x]
                if p is not None:
                    px[x, y] = p
        return im


def rect(c, x0, y0, x1, y1, col, only=None):
    """Inclusive pixel-index rectangle. Returns the painted mask."""
    m = set()
    for y in range(max(0, y0), min(H - 1, y1) + 1):
        for x in range(max(0, x0), min(W - 1, x1) + 1):
            if only is not None and (x, y) not in only:
                continue
            m.add((x, y))
            c.put(x, y, _resolve(col, x, y))
    return m


def rrect(c, x0, y0, x1, y1, r, col, only=None):
    """Inclusive pixel-index rounded rectangle (corner radius r)."""
    m = set()
    ix0, ix1 = x0 + r, x1 - r
    iy0, iy1 = y0 + r, y1 - r
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            qx = min(max(x + 0.5, ix0), ix1 + 1.0)
            qy = min(max(y + 0.5, iy0), iy1 + 1.0)
            if math.hypot(x + 0.5 - qx, y + 0.5 - qy) <= r + 0.05:
                if only is not None and (x, y) not in only:
                    continue
                m.add((x, y))
                c.put(x, y, _resolve(col, x, y))
    return m


def ell(c, cx, cy, rx, ry, col, ang=0.0, only=None):
    """Continuous-coordinate rotated ellipse. Returns painted mask."""
    m = set()
    ca, sa = math.cos(math.radians(ang)), math.sin(math.radians(ang))
    for y in range(H):
        for x in range(W):
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            u = dx * ca + dy * sa
            v = -dx * sa + dy * ca
            if (u / rx) ** 2 + (v / ry) ** 2 <= 1.0:
                if only is not None and (x, y) not in only:
                    continue
                m.add((x, y))
                c.put(x, y, _resolve(col, x, y))
    return m


def ring(c, cx, cy, orx, ory, irx, iry, col, only=None):
    m = set()
    for y in range(H):
        for x in range(W):
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            if (dx / orx) ** 2 + (dy / ory) ** 2 <= 1.0 and (dx / irx) ** 2 + (dy / iry) ** 2 > 1.0:
                if only is not None and (x, y) not in only:
                    continue
                m.add((x, y))
                c.put(x, y, _resolve(col, x, y))
    return m


def poly(c, pts, col, only=None):
    """Scanline-filled polygon in continuous coordinates. Returns mask."""
    m = set()
    ys = [p[1] for p in pts]
    n = len(pts)
    for y in range(max(0, int(math.floor(min(ys)))), min(H, int(math.ceil(max(ys))) + 1)):
        py = y + 0.5
        xs = []
        for i in range(n):
            x1, y1 = pts[i]
            x2, y2 = pts[(i + 1) % n]
            if (y1 <= py < y2) or (y2 <= py < y1):
                xs.append(x1 + (py - y1) * (x2 - x1) / (y2 - y1))
        xs.sort()
        for k in range(0, len(xs) - 1, 2):
            xa, xb = xs[k], xs[k + 1]
            for x in range(W):
                if xa <= x + 0.5 < xb:
                    if only is not None and (x, y) not in only:
                        continue
                    m.add((x, y))
                    c.put(x, y, _resolve(col, x, y))
    return m


def _seg_dist(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    if l2 == 0:
        return math.hypot(px - x1, py - y1), 0.0
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)), t


def line(c, pts, col, width=1.0, only=None):
    """Polyline. width<=1 uses exact 1px Bresenham (pixel-index coords);
    wider strokes use a round brush in continuous coords."""
    m = set()
    if width <= 1.0:
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            x1, y1, x2, y2 = int(round(ax)), int(round(ay)), int(round(bx)), int(round(by))
            dx, dy = abs(x2 - x1), abs(y2 - y1)
            sx = 1 if x1 < x2 else -1
            sy = 1 if y1 < y2 else -1
            err = dx - dy
            while True:
                if 0 <= x1 < W and 0 <= y1 < H and (only is None or (x1, y1) in only):
                    m.add((x1, y1))
                    c.put(x1, y1, _resolve(col, x1, y1))
                if x1 == x2 and y1 == y2:
                    break
                e2 = 2 * err
                if e2 > -dy:
                    err -= dy
                    x1 += sx
                if e2 < dx:
                    err += dx
                    y1 += sy
        return m

    r = width / 2.0
    for y in range(H):
        for x in range(W):
            px, py = x + 0.5, y + 0.5
            best = 1e9
            for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
                d, _ = _seg_dist(px, py, x1, y1, x2, y2)
                if d < best:
                    best = d
            if best <= r:
                if only is not None and (x, y) not in only:
                    continue
                m.add((x, y))
                c.put(x, y, _resolve(col, x, y))
    return m


def ribbon(c, pts, width, colfn):
    """Thick polyline coloured by arc-length fraction: colfn(t_frac, s_px, x, y)."""
    segs = list(zip(pts, pts[1:]))
    lens = [math.hypot(x2 - x1, y2 - y1) for (x1, y1), (x2, y2) in segs]
    cum = [0.0]
    for ln in lens:
        cum.append(cum[-1] + ln)
    total = cum[-1]
    r = width / 2.0
    m = set()
    for y in range(H):
        for x in range(W):
            px, py = x + 0.5, y + 0.5
            best, best_s = 1e9, 0.0
            for i, ((x1, y1), (x2, y2)) in enumerate(segs):
                d, t = _seg_dist(px, py, x1, y1, x2, y2)
                if d < best:
                    best, best_s = d, cum[i] + t * lens[i]
            if best <= r:
                col = colfn(best_s / total, best_s, x, y)
                if col is not None:
                    c.put(x, y, col)
                    m.add((x, y))
    return m


def arc_pts(cx, cy, rx, ry, a0, a1, steps=48):
    pts = []
    for i in range(steps + 1):
        a = math.radians(a0 + (a1 - a0) * i / steps)
        pts.append((cx + rx * math.cos(a), cy + ry * math.sin(a)))
    return pts


def stamp(c, x, y, rows, pal, only=None):
    """Blit an ASCII pixel pattern. '.' or ' ' = skip. Returns mask."""
    m = set()
    for j, row in enumerate(rows):
        for i, ch in enumerate(row):
            if ch in ". ":
                continue
            q = (x + i, y + j)
            if only is not None and q not in only:
                continue
            col = pal[ch] if isinstance(pal, dict) else pal
            c.put(q[0], q[1], col)
            m.add(q)
    return m


def inner_shade(c, mask, f=0.72, dirs=((1, 0), (0, 1))):
    for (x, y) in mask:
        if any((x + dx, y + dy) not in mask for dx, dy in dirs):
            p = c.get(x, y)
            if p is not None:
                c.put(x, y, mul(p, f))


def edge_paint(c, mask, col, dirs=((1, 0), (0, 1))):
    for (x, y) in mask:
        if any((x + dx, y + dy) not in mask for dx, dy in dirs):
            p = c.get(x, y)
            if p is not None:
                c.put(x, y, col(p) if callable(col) else col)


def local_outline(c, mask, col=INK2, diag=False):
    nbr = [(1, 0), (-1, 0), (0, 1), (0, -1)]
    if diag:
        nbr += [(1, 1), (1, -1), (-1, 1), (-1, -1)]
    for (x, y) in list(mask):
        for dx, dy in nbr:
            q = (x + dx, y + dy)
            if q not in mask:
                c.put(q[0], q[1], col)


def outline(c, col=INK):
    occ = c.mask()
    adds = set()
    for (x, y) in occ:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            q = (x + dx, y + dy)
            if 0 <= q[0] < W and 0 <= q[1] < H and q not in occ:
                adds.add(q)
    for (x, y) in adds:
        c.put(x, y, col)
    return adds


def composite(dst, src):
    for y in range(H):
        for x in range(W):
            p = src.g[y][x]
            if p is not None:
                dst.put(x, y, p)


def dot(c, x, y, w, h, col):
    return rect(c, x, y, x + w - 1, y + h - 1, col)


def sparkle(c, x, y, set_id, size=1):
    """4/8-point twinkle in the set colour, outlined in ink, centred on pixel (x, y)."""
    s = Canvas()
    ac = SETS[set_id]["accent"]
    hi = SETS[set_id]["shine"]
    s.put(x, y, WHITE)
    for i in range(1, size + 1):
        col = hi if i == 1 else ac
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            s.put(x + dx * i, y + dy * i, col)
    if size >= 2:
        for dx, dy in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
            s.put(x + dx, y + dy, ac)
    outline(s, INK)
    composite(c, s)


def snowflake_motif(c, cx, cy, col, arm=3):
    """7x7 chunky snowflake motif centred on pixel (cx, cy)."""
    m = set()
    for i in range(-arm, arm + 1):
        m.add((cx + i, cy))
        m.add((cx, cy + i))
    for i in range(1, arm - 1):
        m.add((cx + i, cy + i))
        m.add((cx - i, cy + i))
        m.add((cx + i, cy - i))
        m.add((cx - i, cy - i))
    for (x, y) in m:
        c.put(x, y, col)
    return m


# --------------------------------------------------------------------------
# WARM set (orange / rose / cream; sparkle #ffb347)
# --------------------------------------------------------------------------
def icon_bobble_beanie(c):
    # knit dome
    dome = ell(c, 24, 35, 16.6, 23, ORANGE, only={(x, y) for y in range(H) for x in range(W) if y <= 33})
    # soft knit ribs following the dome
    for xr in (15, 24, 33):
        for y in range(12, 31):
            if (xr, y) in dome and (xr, y + 4) in dome:
                c.put(xr, y, mix(ORANGE, ORANGE_DEEP, 0.38))
    # zig-zag knit band in rose
    for x in range(8, 41):
        off = [0, 1, 2, 3, 2, 1][(x - 8) % 6]
        for k in range(3):
            y = 25 + off + k
            if (x, y) in dome:
                c.put(x, y, ROSE if k != 1 else ROSE_HI if x < 22 else ROSE)
    # dome shading + highlights
    edge_paint(c, dome, ORANGE_DEEP, dirs=((1, 0), (0, 1)))
    for (x, y) in [(13, 20), (14, 19), (15, 18), (16, 17), (17, 16), (18, 16), (14, 21), (13, 22)]:
        if (x, y) in dome:
            c.put(x, y, ORANGE_HI)
    for (x, y) in [(15, 17), (16, 16)]:
        c.put(x, y, FIRE_HI)

    # ribbed rose brim
    brim = rrect(c, 7, 30, 40, 38, 3, ROSE)
    for xr in range(10, 40, 4):
        for y in range(31, 38):
            if (xr, y) in brim:
                c.put(xr, y, ROSE_DK)
    for x in range(10, 24):
        for y in (31, 32):
            if (x, y) in brim and c.get(x, y) == ROSE:
                c.put(x, y, ROSE_HI if y == 31 else mix(ROSE, ROSE_HI, 0.5))
    edge_paint(c, brim, ROSE_DEEP, dirs=((0, 1),))
    edge_paint(c, brim, ROSE_DK, dirs=((1, 0),))

    # big cream pom-pom
    pom = set()
    pom |= ell(c, 24, 10.5, 6.4, 6.2, CREAM)
    pom |= ell(c, 19.2, 10.2, 3.6, 3.6, CREAM)
    pom |= ell(c, 28.8, 10.6, 3.6, 3.5, CREAM)
    pom |= ell(c, 24, 7.6, 4.2, 3.6, CREAM)
    pom |= ell(c, 21.5, 13.8, 3.4, 3.0, CREAM)
    pom |= ell(c, 26.8, 13.8, 3.3, 3.0, CREAM)
    inner_shade(c, pom, 0.86, dirs=((1, 0), (0, 1)))
    edge_paint(c, pom, CREAM_DK, dirs=((1, 0), (0, 1)))
    for (x, y) in [(17, 9), (18, 8), (19, 8), (20, 7), (21, 6), (22, 6), (23, 6), (17, 10), (21, 8)]:
        if (x, y) in pom:
            c.put(x, y, CREAM_HI)
    for (x, y) in [(20, 8), (22, 7), (19, 9)]:
        if (x, y) in pom:
            c.put(x, y, WHITE)
    outline(c)
    sparkle(c, 42, 8, "warm", 1)


def icon_warm_scarf(c):
    stripes = [ORANGE, CREAM, ROSE, CREAM]
    sw = 5.0

    def stripe_by_x(x, y):
        return stripes[int(((x + 48) // sw)) % 4]

    # neck loop (oval ring with vertical stripes by x)
    loop = ring(c, 24, 14.5, 15.6, 8.6, 8.6, 3.2, stripe_by_x)
    inner_shade(c, loop, 0.84, dirs=((0, 1),))
    edge_paint(c, loop, lambda p: mul(p, 0.72), dirs=((0, 1),))
    edge_paint(c, loop, lambda p: mix(p, WHITE, 0.35), dirs=((0, -1),))
    # soft shine along the upper-left of the loop
    for deg in range(196, 262, 4):
        a = math.radians(deg)
        gx, gy = int(24 + 14.8 * math.cos(a)), int(14.5 + 7.8 * math.sin(a))
        if (gx, gy) in loop:
            c.put(gx, gy, mix(c.get(gx, gy), WHITE, 0.5))

    # hanging tail A (left): stripes by length, rose cuff before the fringe
    tail_a_pts = [(16.5, 19.5), (15.0, 25.0), (13.0, 31.0), (12.0, 37.5)]
    tail_a = ribbon(
        c,
        tail_a_pts,
        7.0,
        lambda t, s, x, y: ROSE if t > 0.88 else stripes[int(s // sw) % 4],
    )
    # hanging tail B (right) swinging out
    tail_b_pts = [(31.5, 19.0), (32.5, 25.5), (35.5, 31.5), (39.0, 34.5)]
    tail_b = ribbon(
        c,
        tail_b_pts,
        7.0,
        lambda t, s, x, y: ROSE if t > 0.88 else stripes[int(s // sw) % 4],
    )
    for tail in (tail_a, tail_b):
        edge_paint(c, tail, lambda p: mul(p, 0.74), dirs=((1, 0), (0, 1)))
        edge_paint(c, tail, lambda p: mix(p, WHITE, 0.3), dirs=((-1, 0), (0, -1)))

    # rose wrap band where the right tail folds over the loop
    wrap = ribbon(c, tail_b_pts, 7.0, lambda t, s, x, y: ROSE_HI if s < 3.2 else ROSE if s <= 6.4 else None)
    edge_paint(c, wrap, ROSE_DK, dirs=((0, 1),))
    edge_paint(c, wrap, ROSE_DEEP, dirs=((1, 0),))
    c.put(30, 21, ROSE_HI)
    c.put(31, 21, ROSE_HI)
    c.put(32, 21, ROSE_HI)

    # fringe: tail A bottom strands, tail B right strands
    for i, xf in enumerate((9, 11, 13, 15)):
        col = ORANGE if i % 2 == 0 else CREAM
        rect(c, xf, 41, xf, 44, col)
        c.put(xf, 44, mul(col, 0.8))
    for i, yf in enumerate((32, 34, 36, 38)):
        col = CREAM if i % 2 == 0 else ORANGE
        rect(c, 43, yf, 45, yf, col)
        c.put(45, yf, mul(col, 0.8))

    outline(c)
    sparkle(c, 42, 7, "warm", 1)


def icon_wool_mittens(c):
    # ---- left mitten (cream body, red cuff, thumb on the left)
    body_l = set()
    body_l |= ell(c, 15, 23.5, 8.0, 12.0, CREAM)
    body_l |= rrect(c, 7, 22, 23, 34, 2, CREAM)
    body_l |= ell(c, 6.8, 25.0, 3.9, 5.8, CREAM, ang=-28)
    inner_shade(c, body_l, 0.9, dirs=((1, 0), (0, 1)))
    edge_paint(c, body_l, CREAM_DK, dirs=((1, 0), (0, 1)))
    edge_paint(c, body_l, CREAM_HI, dirs=((-1, 0), (0, -1)))
    for (x, y) in [(10, 15), (11, 14), (12, 13), (13, 12), (14, 12), (10, 16), (15, 13)]:
        if (x, y) in body_l:
            c.put(x, y, WHITE)
    c.put(8, 23, CREAM_SH)
    c.put(9, 24, CREAM_SH)
    cuff_l = rrect(c, 6, 32, 24, 40, 2, RED)
    for xr in range(9, 24, 4):
        for y in range(33, 40):
            if (xr, y) in cuff_l:
                c.put(xr, y, RED_DK)
    for x in range(9, 17):
        if (x, 33) in cuff_l and c.get(x, 33) == RED:
            c.put(x, 33, RED_HI)
    edge_paint(c, cuff_l, RED_DEEP, dirs=((0, 1),))
    # snowflake motif on the cream mitten
    snowflake_motif(c, 15, 22, RED, 3)

    # ---- right mitten (red body, cream cuff, thumb on the right)
    body_r = set()
    body_r |= ell(c, 33, 22.0, 7.8, 11.5, RED)
    body_r |= rrect(c, 25, 20, 41, 32, 2, RED)
    body_r |= ell(c, 41.2, 23.5, 3.8, 5.6, RED, ang=28)
    inner_shade(c, body_r, 0.86, dirs=((1, 0), (0, 1)))
    edge_paint(c, body_r, RED_DEEP, dirs=((1, 0), (0, 1)))
    edge_paint(c, body_r, RED_HI, dirs=((-1, 0), (0, -1)))
    for (x, y) in [(28, 14), (29, 13), (30, 12), (31, 12), (32, 11), (28, 15)]:
        if (x, y) in body_r:
            c.put(x, y, RED_HI)
    for (x, y) in [(29, 13), (30, 12)]:
        if (x, y) in body_r:
            c.put(x, y, PINK_HI)
    cuff_r = rrect(c, 24, 30, 42, 38, 2, CREAM)
    for xr in range(27, 41, 4):
        for y in range(31, 38):
            if (xr, y) in cuff_r:
                c.put(xr, y, CREAM_DK)
    for x in range(27, 37):
        if (x, 31) in cuff_r and c.get(x, 31) == CREAM:
            c.put(x, 31, CREAM_HI)
    edge_paint(c, cuff_r, CREAM_DEEP, dirs=((0, 1),))
    edge_paint(c, cuff_r, lambda p: mul(p, 0.85), dirs=((1, 0),))
    snowflake_motif(c, 33, 21, CREAM, 3)

    outline(c)
    sparkle(c, 42, 6, "warm", 1)


def icon_hot_skillet(c):
    # handle (behind the pan)
    handle_pts = [(32.0, 24.5), (43.0, 16.5)]
    h_out = line(c, handle_pts, IRON, width=5.2)
    h_out |= ell(c, 43.2, 16.3, 2.9, 2.9, IRON)
    edge_paint(c, h_out, IRON_DK, dirs=((1, 0), (0, 1)))
    hi_pts = [(33.0, 22.6), (42.2, 15.6)]
    for (x, y) in line(c, hi_pts, None, width=1.6):
        if (x, y) in h_out:
            c.put(x, y, IRON_HI)
    c.put(42, 15, IRON_DK)
    c.put(43, 16, IRON_DK)

    # pan body: light rim layer, dark iron body, cooking surface
    outer = ell(c, 21.0, 28.0, 15.6, 12.6, IRON_HI)
    mid = ell(c, 21.3, 28.6, 15.4, 12.3, IRON)
    edge_paint(c, mid, IRON_DK, dirs=((1, 0), (0, 1)))
    edge_paint(c, mid, IRON_HI, dirs=((-1, 0), (0, -1)))
    inner = ell(c, 21.0, 29.4, 12.4, 9.2, PAN_DK)
    # faint inner rim reflection
    line(c, [(12.5, 27.5), (15.0, 24.5), (19.0, 23.0)], PAN_HI, width=1.0)

    # fried egg white
    white = set()
    white |= ell(c, 19.5, 26.6, 8.2, 6.0, SNOW_HI)
    white |= ell(c, 14.0, 24.6, 3.6, 3.4, SNOW_HI)
    white |= ell(c, 25.2, 27.6, 4.0, 3.8, SNOW_HI)
    white |= ell(c, 20.5, 30.6, 4.6, 2.8, SNOW_HI)
    inner_shade(c, white, 0.89, dirs=((1, 0), (0, 1)))
    edge_paint(c, white, SNOW, dirs=((1, 0), (0, 1)))
    for (x, y) in [(12, 23), (13, 22), (14, 22), (15, 22), (12, 24), (16, 23)]:
        if (x, y) in white:
            c.put(x, y, WHITE)
    # crispy edge bits
    for (x, y) in [(11, 26), (26, 30), (23, 31), (27, 26)]:
        if (x, y) in white:
            c.put(x, y, SNOW_MUT)

    # yolk
    yolk = ell(c, 19.4, 25.4, 4.2, 4.0, FIRE)
    edge_paint(c, yolk, ORANGE_DEEP, dirs=((1, 0), (0, 1)))
    edge_paint(c, yolk, FIRE_HI, dirs=((-1, 0), (0, -1)))
    for (x, y) in [(17, 23), (18, 23), (17, 24), (16, 25), (18, 22)]:
        c.put(x, y, GLOW)
    for (x, y) in [(17, 23), (18, 23)]:
        c.put(x, y, WHITE)

    # sizzle pixels on the pan rim
    c.put(30, 36, IRON_HI)
    c.put(31, 35, IRON_HI)

    outline(c)

    # steam wisps (drawn on top, un-outlined so they stay light and wispy)
    for pts, base in (
        ([(13.0, 15.0), (15.0, 13.0), (13.0, 10.5), (15.0, 8.0), (14.0, 5.5)], SNOW),
        ([(25.0, 15.5), (27.0, 13.5), (25.0, 11.0), (27.0, 8.5), (26.0, 6.5)], SNOW_HI),
    ):
        wm = line(c, pts, base, width=2.0)
        edge_paint(c, wm, lambda p: mix(p, SNOW_MUT, 0.45), dirs=((1, 0),))
        edge_paint(c, wm, WHITE, dirs=((-1, 0), (0, -1)))
    sparkle(c, 41, 7, "warm", 1)


def icon_chunky_sweater(c):
    # sleeves
    sl = line(c, [(14.0, 21.5), (8.2, 32.0)], TEAL_MID, width=8.2)
    sr = line(c, [(34.0, 21.5), (39.8, 32.0)], TEAL_MID, width=8.2)
    for sleeve in (sl, sr):
        edge_paint(c, sleeve, TEAL_DEEP, dirs=((1, 0), (0, 1)))
        edge_paint(c, sleeve, TEAL_HI, dirs=((-1, 0), (0, -1)))
    for x in range(5, 11):
        c.put(x, 24, TEAL_HI)
        c.put(x, 25, TEAL_HI)
    for x in range(37, 43):
        c.put(x, 24, TEAL_HI)
        c.put(x, 25, TEAL_HI)

    # cuffs (cream ribbed)
    cuff_l = rrect(c, 3, 32, 12, 39, 2, CREAM)
    cuff_r = rrect(c, 36, 32, 45, 39, 2, CREAM)
    for cuff, xs in ((cuff_l, (6, 9)), (cuff_r, (39, 42))):
        for xr in xs:
            for y in range(33, 39):
                if (xr, y) in cuff:
                    c.put(xr, y, CREAM_DK)
        for x in range(4, 12):
            for y in (33,):
                if (x, y) in cuff and c.get(x, y) == CREAM:
                    c.put(x, y, CREAM_HI)
        edge_paint(c, cuff, CREAM_DEEP, dirs=((0, 1), (1, 0)))

    # body
    body = rrect(c, 11, 16, 37, 42, 4, TEAL_MID)
    body |= rrect(c, 16, 13, 32, 22, 3, TEAL_MID)
    inner = body
    # soft highlight panel on the left shoulder
    for (x, y) in inner:
        if 13 <= x <= 15 and 18 <= y <= 26:
            c.put(x, y, TEAL)
    for (x, y) in [(12, 17), (13, 16), (14, 16), (15, 15), (17, 14), (18, 14)]:
        if (x, y) in inner:
            c.put(x, y, TEAL_HI)

    # cream zig-zag band (chevrons peak up at x = 16, 24, 32)
    zig = {(x, y) for x in range(12, 37) for y in range(21, 33)}
    for x in range(12, 37):
        d = abs((x - 12) % 8 - 4)
        for k in range(3):
            y = 24 + d + k
            if (x, y) in zig and (x, y) in body:
                c.put(x, y, CREAM if k != 0 else CREAM_HI)
            y2 = y + 3
            if k == 2 and (x, y2) in body:
                c.put(x, y2, TEAL_DEEP)
    # second thin orange accent line above zig-zag
    for x in range(12, 37):
        d = abs((x - 12) % 8 - 4)
        y = 22 + d - 2
        if (x, y) in body and 20 <= y <= 24:
            c.put(x, y, FIRE)

    # hem ribbing
    hem = rrect(c, 11, 38, 37, 42, 3, TEAL_DEEP, only=body)
    for xr in range(14, 37, 4):
        for y in range(38, 42):
            if (xr, y) in hem:
                c.put(xr, y, TEAL_DARK)
    for x in range(13, 24):
        if (x, 38) in hem:
            c.put(x, 38, TEAL_MID)

    inner_shade(c, body, 0.9, dirs=((1, 0),))
    edge_paint(c, body, TEAL_DEEP, dirs=((1, 0),))
    edge_paint(c, body, TEAL_DEEP, dirs=((0, 1),))

    # turtleneck collar
    collar = rrect(c, 17, 5, 31, 14, 2, CREAM)
    for xr in (19, 22, 25, 28):
        for y in range(6, 14):
            if (xr, y) in collar:
                c.put(xr, y, CREAM_DK)
    for x in range(18, 28):
        if (x, 6) in collar and c.get(x, 6) == CREAM:
            c.put(x, 6, CREAM_HI)
    edge_paint(c, collar, CREAM_DEEP, dirs=((0, 1), (1, 0)))
    inner_shade(c, collar, 0.94, dirs=((0, 1),))
    # collar fold shadow on the body
    for x in range(19, 29):
        if (x, 15) in body:
            c.put(x, 15, TEAL_DEEP)
    for (x, y) in [(20, 14), (21, 14), (22, 14), (23, 14), (24, 14), (25, 14)]:
        if (x, y) in body:
            c.put(x, y, TEAL_DEEP)

    outline(c)
    sparkle(c, 42, 6, "warm", 1)


def bunny_slipper(c, cx, cy, rx, ry, dx_ear=-3.5, dy_ear=-4.6):
    """One toasted-marshmallow bunny slipper: body ellipse centred (cx, cy)."""
    top = cy - ry
    # marshmallow toast gradient, cream top -> golden -> toasted bottom
    def toast(x, y):
        f = (y + 0.5 - top) / (2 * ry)
        if f < 0.34:
            return CREAM_HI
        if f < 0.55:
            return CREAM
        if f < 0.72:
            return FIRE_HI
        if f < 0.87:
            return FIRE
        return ORANGE

    # ears (behind the body)
    ears = []
    for ex, tilt, tip in ((cx + dx_ear, -7, True), (cx + dx_ear + 6.8, 6, False)):
        ear = ell(c, ex, top + dy_ear - 1.5, 2.5, 5.4, CREAM, ang=tilt)
        inner_shade(c, ear, 0.92, dirs=((1, 0), (0, 1)))
        edge_paint(c, ear, ORANGE, dirs=((0, 1), (1, 0)))
        edge_paint(c, ear, FIRE_HI, dirs=((-1, 0), (0, -1)))
        # toasted ear tip
        for y in range(int(top + dy_ear - 8), int(top + dy_ear - 5)):
            for (x, yy) in list(ear):
                if yy == y:
                    c.put(x, yy, ORANGE_DEEP)
        # pink inner ear
        pin = ell(c, ex + (0.2 if tilt > 0 else -0.2), top + dy_ear - 1.2, 1.1, 3.0, ROSE_HI, ang=tilt, only=ear)
        ears.append(ear)

    body = ell(c, cx, cy, rx, ry, toast)
    inner_shade(c, body, 0.9, dirs=((1, 0),))
    edge_paint(c, body, ORANGE_DEEP, dirs=((0, 1), (1, 0)))
    edge_paint(c, body, CREAM_HI, dirs=((-1, 0), (0, -1)))
    # toasted bottom rim (extra crunchy pixels)
    for (x, y) in list(body):
        if y >= cy + ry - 2:
            p = c.get(x, y)
            c.put(x, y, mix(p, ORANGE_DARK, 0.45))
    # glossy marshmallow highlight
    for (dx, dy) in [(-6, -3), (-5, -4), (-4, -4), (-7, -2), (-3, -4)]:
        c.put(int(round(cx + dx)), int(round(cy + dy)), WHITE)
    # blush cheeks
    for bx in (cx - 6.2, cx + 4.2):
        for k in range(2):
            bx_i = int(round(bx)) + k
            by_i = int(round(cy + 0.6))
            if (bx_i, by_i) in body:
                c.put(bx_i, by_i, ROSE_HI)
    # eyes: 2x2 ink with a sparkle pixel
    for ex in (int(cx - 4), int(cx + 2)):
        ey = int(cy - 1.5)
        dot(c, ex, ey, 2, 2, INK)
        c.put(ex, ey, NIGHT_L)
    # nose + little mouth
    nx, ny = int(round(cx)) - 1, int(round(cy + 0.6))
    rect(c, nx, ny, nx + 1, ny, ROSE_DK)
    c.put(nx, ny, ROSE)
    if (nx - 1, ny + 1) in body:
        c.put(nx - 1, ny + 1, ORANGE_DARK)
    if (nx + 2, ny + 1) in body:
        c.put(nx + 2, ny + 1, ORANGE_DARK)


def icon_toasty_slippers(c):
    # right slipper sits behind, up and to the right
    bunny_slipper(c, 33.5, 29.0, 10.2, 7.6)
    # left slipper in front
    bunny_slipper(c, 14.5, 31.0, 10.2, 7.6)
    outline(c)
    sparkle(c, 42, 7, "warm", 1)


# --------------------------------------------------------------------------
# FROST set (ice blue / snow / deep blue; sparkle #7fd8ff)
# --------------------------------------------------------------------------
def icon_ice_crown(c):
    # crown body silhouette: 3 tall gem spikes + 2 outer prongs with deep crystal valleys
    body = poly(
        c,
        [(7, 40), (4.5, 20), (11.5, 28), (15.5, 10.5), (19.5, 28.5), (24, 3.5), (28.5, 28.5), (32.5, 10.5), (36.5, 28), (43.5, 20), (41, 40)],
        ICE_MID,
    )
    # left light halves / right halves of each spike
    poly(c, [(24, 3.5), (15.5, 10.5), (11.5, 28), (7, 40), (24, 40)], ICE, only=body)
    poly(c, [(24, 3.5), (32.5, 10.5), (36.5, 28), (43.5, 20), (41, 40), (24, 40)], ICE_DEEP, only=body)
    # right spike lighter left facet, darker right facet
    poly(c, [(32.5, 10.5), (28.5, 28.5), (32.5, 36)], ICE, only=body)
    poly(c, [(32.5, 10.5), (36.5, 28), (32.5, 36)], ICE_MID, only=body)
    # left spike bright facet
    poly(c, [(15.5, 10.5), (11.5, 28), (15.0, 36)], ICE_HI, only=body)
    poly(c, [(15.5, 10.5), (19.5, 28.5), (15.5, 36)], ICE, only=body)
    # centre spike bright left facet + luminous right facet
    poly(c, [(24, 3.5), (15.5, 10.5), (19.5, 28.5), (24, 30)], ICE_HI, only=body)
    poly(c, [(24, 3.5), (28.5, 28.5), (24, 30)], ICE_MID, only=body)
    poly(c, [(24, 3.5), (20.5, 9.5), (22.5, 22), (24, 22)], ICE_PALE, only=body)
    # outer prongs
    poly(c, [(4.5, 20), (11.5, 28), (9.5, 36), (6.8, 28)], ICE_HI, only=body)
    poly(c, [(43.5, 20), (36.5, 28), (38.5, 36), (41.2, 28)], ICE, only=body)
    poly(c, [(43.5, 20), (40.0, 27), (41.4, 33)], ICE_MID, only=body)
    # sharp dark seams inside the valleys for crystal definition
    for (pts) in (
        [(11.5, 28), (19.5, 28.5)],
        [(19.5, 28.5), (28.5, 28.5)],
        [(28.5, 28.5), (36.5, 28)],
    ):
        line(c, pts, ICE_DEEP, width=1.0, only=body)
    # rim edge shading
    edge_paint(c, body, lambda p: mul(p, 0.82) if p[2] > 200 else p, dirs=((1, 0),))

    # faceted glints
    for (x, y) in [(22, 9), (23, 7), (24, 5), (11, 34), (25, 12), (26, 16), (34, 32), (33, 14), (8, 25), (13, 23)]:
        if (x, y) in body:
            c.put(x, y, SNOW_HI)
    for (x, y) in [(22, 8), (23, 6), (12, 32), (34, 30), (15, 13), (32, 12)]:
        if (x, y) in body:
            c.put(x, y, WHITE)
    c.put(15, 10, SNOW_HI)
    c.put(16, 10, SNOW_HI)
    c.put(32, 10, SNOW_HI)
    c.put(33, 10, SNOW_HI)
    c.put(15, 11, WHITE)
    c.put(32, 11, WHITE)

    # pink gem set into the centre spike tip
    gem_pts = {(24, 5): SNOW_HI, (23, 6): PINK_HI, (24, 6): PINK, (25, 6): PINK_DK, (24, 7): PINK}
    local_outline(c, set(gem_pts), ICE_DARK, diag=False)
    for (x, y), col in gem_pts.items():
        c.put(x, y, col)
    c.put(23, 6, PINK_HI)

    # crown band
    band_col0 = hx("3f8fe6")
    band = rrect(c, 6, 31, 41, 40, 3, band_col0)
    for x in range(8, 40):
        if (x, 31) in band:
            c.put(x, 31, ICE)
        if (x, 32) in band:
            c.put(x, 32, ICE_HI if x < 23 else ICE)
    edge_paint(c, band, ICE_DARK, dirs=((0, 1), (1, 0)))
    for x in range(8, 20):
        if (x, 40) in band:
            c.put(x, 40, ICE_DARK)
    for xv in (10, 20, 28, 38):
        for y in range(32, 40):
            if (xv, y) in band:
                c.put(xv, y, ICE_DARK if c.get(xv, y) != ICE else ICE_DEEP)
    # band top rim glint
    for x in range(9, 18):
        if (x, 31) in band:
            c.put(x, 31, SNOW_HI)

    # gems on the band: big pink centre gem, two teal gems at the sides
    big = [
        "..P..",
        ".PLP.",
        "PLWLP",
        "PLWLP",
        ".PDP.",
        "..P..",
    ]
    local_outline_set = {(22 + i, 32 + j) for j, row in enumerate(big) for i, ch in enumerate(row) if ch != "."}
    local_outline(c, local_outline_set, ICE_DARK)
    stamp(c, 22, 32, big, {"P": PINK, "L": PINK_HI, "W": WHITE, "D": PINK_DK})
    small = [
        ".T.",
        "TLT",
        "TWT",
        "TDT",
        ".T.",
    ]
    for sx in (11, 34):
        sm = {(sx + i, 33 + j) for j, row in enumerate(small) for i, ch in enumerate(row) if ch != "."}
        local_outline(c, sm, ICE_DARK)
        stamp(c, sx, 33, small, {"T": TEAL, "L": TEAL_HI, "W": WHITE, "D": TEAL_DEEP})

    outline(c)
    sparkle(c, 41, 6, "frost", 2)
    sparkle(c, 6, 9, "frost", 1)


def icicle_pendant(c, cx, ytop, length, width):
    """Tapered icicle hanging from a small cap at (cx, ytop)."""
    yi0 = int(round(ytop))
    for i in range(length):
        frac = i / max(1, length - 1)
        half = (width / 2.0) * (1.0 - frac) ** 0.85
        x0 = int(math.floor(cx - half))
        x1 = int(math.ceil(cx + half)) - 1
        if x1 < x0:
            x1 = x0
        y = yi0 + i
        for x in range(x0, x1 + 1):
            if x == x0:
                col = SNOW_HI
            elif x == x0 + 1 and width >= 5:
                col = ICE_HI
            elif x == x1:
                col = ICE_DEEP
            else:
                col = ICE
            if frac > 0.86:
                col = SNOW_HI if x <= cx - 0.5 else ICE
            c.put(x, y, col)
        # dark vertical groove on wide part
        if i >= 2 and width >= 5:
            c.put(int(cx) + (1 if width >= 6 else 0), y, ICE_DEEP if i % 3 else ICE_MID)
    # cap
    cap = ell(c, cx, ytop - 0.5, 2.6, 2.2, ICE_DEEP)
    edge_paint(c, cap, ICE_DARK, dirs=((0, 1),))
    c.put(int(cx) - 1, yi0 - 1, SNOW_HI)
    c.put(int(cx), yi0 - 2, ICE)


def icon_icicle_necklace(c):
    # chain arc: ellipse hanging from the top corners
    ecx, ecy, erx, ery = 24.0, 3.5, 18.5, 24.5

    def at(deg):
        a = math.radians(deg)
        return (ecx + erx * math.cos(a), ecy + ery * math.sin(a))

    chain_pts = [at(d) for d in range(14, 167, 3)]
    line(c, chain_pts, STEEL, width=2.2)

    # symmetric beads along the chain (offsets from the bottom centre bead)
    offsets = [0, 14.4, -14.4, 28.8, -28.8, 43.2, -43.2, 57.6, -57.6, 71.0, -71.0]
    bead_cols = [SNOW_HI, ICE_MID, ICE_MID, SNOW_HI, SNOW_HI, PINK, PINK, ICE, ICE, SNOW_HI, SNOW_HI]
    for off, col in zip(offsets, bead_cols):
        bx, by = at(90 + off)
        r = 3.0 if col == PINK else (2.8 if off == 0 else 2.5)
        b = ell(c, bx, by, r, r, col)
        edge_paint(c, b, lambda p: mul(p, 0.72), dirs=((1, 0), (0, 1)))
        edge_paint(c, b, lambda p: mix(p, WHITE, 0.4), dirs=((-1, 0), (0, -1)))
        c.put(int(bx) - 1, int(by) - 1, WHITE if col != SNOW_HI else WHITE)

    # pendants: side icicles first, centre icicle in front
    icicle_pendant(c, 15.0, 27.0, 12, 5)
    icicle_pendant(c, 33.0, 27.0, 12, 5)
    icicle_pendant(c, 24.0, 31.0, 14, 6)

    # tiny glints on the tips
    c.put(15, 39, WHITE)
    c.put(33, 39, WHITE)
    c.put(24, 44, WHITE)

    outline(c)
    sparkle(c, 41, 6, "frost", 1)
    sparkle(c, 24, 16, "frost", 1)


def icon_frostbite_gauntlet(c):
    # --- icy thumb claw jutting out to the left (behind the hand plate)
    tpts = [(11.8, 24.2), (7.8, 23.8), (3.6, 23.6), (6.2, 27.8), (5.8, 31.4), (9.0, 32.6), (11.8, 32.6)]
    thumb = poly(c, tpts, ICE_MID)
    poly(c, [(11.8, 24.2), (7.8, 23.8), (3.6, 23.6), (6.2, 27.8), (9.4, 27.6), (11.8, 27.4)], ICE_HI, only=thumb)
    poly(c, [(6.2, 27.8), (5.8, 31.4), (9.0, 32.6), (11.8, 32.6), (11.8, 28.0)], ICE, only=thumb)
    edge_paint(c, thumb, ICE_DARK, dirs=((1, 0), (0, 1)))
    edge_paint(c, thumb, SNOW_HI, dirs=((-1, 0), (0, -1)))
    line(c, [(9.6, 26.2), (5.4, 25.2)], SNOW_HI, width=1.0, only=thumb)
    c.put(4, 24, WHITE)
    c.put(5, 24, WHITE)
    c.put(5, 25, ICE_PALE)

    # --- icy finger claws
    claws = [  # (base cx, tip x, tip y)
        (11.5, 10.0, 9.0),
        (20.0, 18.5, 4.5),
        (28.5, 29.5, 4.5),
        (36.5, 38.0, 9.0),
    ]
    for bx, tx, ty in claws:
        base_y = 24.0
        pts = [(bx - 3.6, base_y), (bx + 3.6, base_y), (tx + 1.0, ty + 3.0), (tx, ty), (tx - 1.2, ty + 3.2)]
        m = poly(c, pts, ICE)
        poly(c, [(bx - 3.6, base_y), (bx - 0.4, base_y), (tx - 0.2, ty + 2.6), (tx, ty)], ICE_HI, only=m)
        poly(c, [(bx + 0.8, base_y), (bx + 3.6, base_y), (tx + 1.0, ty + 3.0), (tx, ty)], ICE_DEEP, only=m)
        # bright ridge + dark right edge
        line(c, [(bx - 1.0, base_y - 2.0), (tx - 0.4, ty + 2.0)], SNOW_HI, width=1.0, only=m)
        edge_paint(c, m, ICE_DARK, dirs=((1, 0),))
        c.put(int(round(tx)), int(round(ty + 1)), WHITE)

    # --- hand plate
    plate = rrect(c, 10, 21, 38, 36, 4, ARMOR)
    # highlight plates
    for (x, y) in list(plate):
        if x <= 13 and 23 <= y <= 33:
            c.put(x, y, ARMOR_LT)
    for (x, y) in [(11, 22), (12, 22), (13, 22), (12, 23), (14, 22), (15, 21)]:
        if (x, y) in plate:
            c.put(x, y, ARMOR_LT)
    inner_shade(c, plate, 0.82, dirs=((1, 0), (0, 1)))
    edge_paint(c, plate, ARMOR_DEEP, dirs=((1, 0), (0, 1)))

    # icy knuckle guard band
    knuckle = rrect(c, 11, 20, 37, 24, 2, ICE_PALE)
    edge_paint(c, knuckle, ICE, dirs=((0, 1),))
    edge_paint(c, knuckle, SNOW_HI, dirs=((0, -1),))
    for xk in (15, 22, 29, 35):
        c.put(xk, 22, ICE_DEEP)
        c.put(xk, 21, WHITE)
    for xk in (17, 24, 27, 32):
        if (xk, 22) in knuckle:
            c.put(xk, 22, SNOW)

    # --- armoured cuff
    cuff = rrect(c, 13, 34, 35, 43, 3, ARMOR_DK)
    edge_paint(c, cuff, ARMOR_DEEP, dirs=((1, 0), (0, 1)))
    trim = rrect(c, 13, 34, 35, 36, 2, ICE)
    edge_paint(c, trim, ICE_DEEP, dirs=((0, 1),))
    for x in range(14, 24):
        if (x, 34) in trim:
            c.put(x, 34, ICE_HI)
    for x in range(15, 22):
        if (x, 35) in trim:
            c.put(x, 35, ICE_HI)
    # rivets
    for (rx, ry) in [(17, 39), (31, 39)]:
        rect(c, rx, ry, rx + 1, ry + 1, ICE_HI)
        c.put(rx, ry, SNOW_HI)
        c.put(rx + 1, ry + 1, ICE_DEEP)
    # bottom shadow
    for x in range(15, 34):
        if (x, 42) in cuff:
            c.put(x, 42, ARMOR_DEEP)

    # --- ice shard crystal on the back of the hand
    outer_pts = [(24, 20.5), (30.5, 28.0), (24, 36.5), (17.5, 28.0)]
    outer = poly(c, outer_pts, ARMOR_DEEP)
    inner_pts = [(24, 22.2), (29.0, 28.0), (24, 34.8), (19.0, 28.0)]
    inner = poly(c, inner_pts, ICE, only=outer)
    poly(c, [(24, 22.2), (19.0, 28.0), (24, 28.5)], ICE_HI, only=inner)
    poly(c, [(24, 22.2), (29.0, 28.0), (24, 28.5)], ICE_MID, only=inner)
    poly(c, [(24, 28.5), (19.0, 28.0), (24, 34.8)], SNOW_HI, only=inner)
    poly(c, [(24, 28.5), (29.0, 28.0), (24, 34.8)], ICE_DEEP, only=inner)
    # dark seam around the crystal (1px) for definition
    crystal_mask = outer | inner
    local_outline(c, crystal_mask, INK2)
    for (x, y), col in {
        (24, 21): ARMOR_DEEP,
        (23, 26): SNOW_HI,
        (22, 27): WHITE,
        (24, 30): ICE_PALE,
        (25, 31): ICE_HI,
        (24, 23): ICE_PALE,
    }.items():
        if (x, y) in crystal_mask:
            c.put(x, y, col)
    # re-emphasise ridge
    for (x, y) in [(24, 24), (24, 25), (24, 27), (24, 28), (24, 29), (24, 32), (24, 33)]:
        if (x, y) in crystal_mask:
            c.put(x, y, WHITE if y in (24, 25, 28) else ICE_PALE)

    outline(c)
    sparkle(c, 42, 10, "frost", 1)
    sparkle(c, 5, 14, "frost", 1)


def icon_frozen_fish(c):
    # --- boomerang motion arc under the fish
    acx, acy, arx, ary = 24.0, 12.0, 18.5, 27.0
    arc = arc_pts(acx, acy, arx, ary, 133, 47, 42)
    am = line(c, arc, ICE, width=2.8)
    edge_paint(c, am, ICE_DEEP, dirs=((1, 0), (0, 1)))
    edge_paint(c, am, SNOW_HI, dirs=((-1, 0), (0, -1)))
    # clean arrowhead at the right end of the arc, pointing up-right
    a = math.radians(47)
    px, py = acx + arx * math.cos(a), acy + ary * math.sin(a)
    dx, dy = arx * math.sin(a), -ary * math.cos(a)
    ln = math.hypot(dx, dy)
    dx, dy = dx / ln, dy / ln
    nx, ny = -dy, dx
    base = (px - 0.6 * dx, py - 0.6 * dy)
    tip = (px + 5.6 * dx, py + 5.6 * dy)
    w1 = (base[0] + 4.2 * nx, base[1] + 4.2 * ny)
    w2 = (base[0] - 4.2 * nx, base[1] - 4.2 * ny)
    head = poly(c, [tip, w1, w2], SNOW_HI)
    edge_paint(c, head, ICE, dirs=((1, 0), (0, 1)))
    edge_paint(c, head, ICE, dirs=((0, 1),))
    c.put(int(tip[0]) - 1, int(tip[1]), WHITE)
    # trailing motion dashes on the left
    for dash in ([(4.6, 29.5), (6.2, 32.6)], [(6.4, 35.4), (8.8, 38.2)]):
        dm = line(c, dash, ICE, width=1.9)
        edge_paint(c, dm, ICE_DEEP, dirs=((1, 0), (0, 1)))

    # --- tail fin (behind body)
    tail_pts = [(13.5, 20.5), (4.0, 11.0), (7.6, 20.5), (4.0, 30.0)]
    tail = poly(c, tail_pts, ICE_MID)
    poly(c, [(13.5, 20.5), (4.0, 11.0), (7.6, 20.5)], ICE, only=tail)
    poly(c, [(13.5, 20.5), (7.6, 20.5), (4.0, 30.0)], ICE_DEEP, only=tail)
    edge_paint(c, tail, ICE_DARK, dirs=((1, 0), (0, 1)))
    for (x, y) in [(7, 14), (8, 13), (6, 16)]:
        if (x, y) in tail:
            c.put(x, y, ICE_HI)
    # fin rays
    for (x, y) in [(10, 17), (11, 18), (10, 24), (11, 23)]:
        if (x, y) in tail:
            c.put(x, y, FISH_DK)

    # --- dorsal fin
    dorsal = poly(c, [(18.5, 13.5), (24.0, 6.5), (29.5, 13.0)], ICE_MID)
    poly(c, [(24.0, 6.5), (29.5, 13.0), (24.5, 13.0)], ICE_DEEP, only=dorsal)
    poly(c, [(18.5, 13.5), (24.0, 6.5), (24.5, 13.0)], ICE, only=dorsal)
    edge_paint(c, dorsal, ICE_DARK, dirs=((1, 0),))
    c.put(23, 8, SNOW_HI)
    c.put(22, 9, SNOW_HI)

    # --- body with frozen blue gradient
    def fish_col(x, y):
        f = (y + 0.5 - 12.0) / 16.0
        if f < 0.26:
            return FISH_DK
        if f < 0.44:
            return FISH
        if f < 0.60:
            return FISH_LT
        if f < 0.78:
            return FISH_LT
        return FISH_BELLY

    body = ell(c, 24.5, 20.0, 12.4, 8.0, fish_col)
    inner_shade(c, body, 0.86, dirs=((1, 0), (0, 1)))
    edge_paint(c, body, FISH_DK, dirs=((0, -1),))
    edge_paint(c, body, ICE_DEEP, dirs=((1, 0), (0, 1)))
    # frozen back highlight
    for (x, y) in [(16, 15), (17, 14), (18, 14), (19, 13), (20, 13), (21, 13), (16, 16), (22, 13)]:
        if (x, y) in body:
            c.put(x, y, ICE_HI)
    for (x, y) in [(18, 14), (19, 13), (20, 13)]:
        if (x, y) in body:
            c.put(x, y, SNOW_HI)
    # frosty facet patches / scale hints
    for (x, y), col in {
        (15, 21): FISH_LT, (16, 20): FISH_LT, (17, 21): FISH_LT, (16, 22): FISH_LT,
        (20, 23): FISH_BELLY, (21, 22): FISH_BELLY, (22, 23): FISH_BELLY, (21, 24): FISH_BELLY,
        (25, 24): FISH_BELLY, (26, 23): FISH_BELLY, (27, 24): FISH_BELLY,
        (32, 23): SNOW_HI, (33, 22): SNOW_HI, (32, 24): SNOW_HI,
        (15, 19): FISH_DK, (16, 18): FISH_DK, (15, 20): FISH_DK,
        (19, 18): FISH_DK, (20, 17): FISH_DK,
    }.items():
        if (x, y) in body:
            c.put(x, y, col)
    # ice glint
    for (x, y) in [(21, 16), (33, 16)]:
        c.put(x, y, WHITE)
    c.put(22, 16, SNOW_HI)

    # pectoral fin (little wing)
    fin = poly(c, [(22.5, 22.0), (29.5, 24.5), (24.0, 26.5)], ICE)
    edge_paint(c, fin, ICE_DEEP, dirs=((0, 1), (1, 0)))
    c.put(24, 23, ICE_HI)

    # cute face
    eye_white = ell(c, 32.5, 18.5, 2.5, 2.7, SNOW_HI)
    c.put(31, 17, WHITE)
    rect(c, 32, 17, 34, 19, INK)
    c.put(33, 17, INK)
    c.put(34, 19, INK)
    c.put(32, 17, SNOW_HI)
    c.put(33, 18, NIGHT_L)
    # mouth
    c.put(36, 22, FISH_DK)
    c.put(36, 23, FISH_DK)
    c.put(35, 23, FISH_DK)
    # pink cheek
    c.put(30, 23, ROSE_HI)
    c.put(31, 24, ROSE_HI)

    outline(c)
    sparkle(c, 42, 7, "frost", 1)


def icon_glacier_vest(c):
    # base silhouette mask: vest with scooped armholes and neck opening
    body = rrect(c, 10, 14, 38, 42, 5, None)
    notch_l = ell(c, 9.2, 22.0, 3.2, 6.6, None)
    notch_r = ell(c, 38.8, 22.0, 3.2, 6.6, None)
    neck = ell(c, 24.0, 10.6, 6.6, 6.4, None)
    body = body - notch_l - notch_r - neck

    # puffer bands: (y_start, y_end) boundaries at 13, 20, 26, 32, 38, 43
    bounds = [12, 20, 26, 32, 38, 43]

    def vest_col(x, y):
        for i in range(len(bounds) - 1):
            y0, y1 = bounds[i], bounds[i + 1]
            if y0 <= y < y1:
                off = y - y0
                if off == 0:
                    return ICE_HI
                if off == 1:
                    return ICE_HI
                if off == y1 - y0 - 1:
                    return ICE_DEEP
                if off == y1 - y0 - 2:
                    return ICE_MID
                return ICE
        return ICE

    body_m = rect(c, 0, 0, W - 1, H - 1, vest_col, only=body)
    # right-side shading
    for (x, y) in body_m:
        if x >= 33:
            c.put(x, y, mul(c.get(x, y), 0.86))
        elif x >= 35:
            c.put(x, y, mul(c.get(x, y), 0.8))
    edge_paint(c, body_m, ICE_DEEP, dirs=((1, 0), (0, 1)))
    # larger soft highlight on left chest
    for (x, y) in body_m:
        if 13 <= x <= 15 and 21 <= y <= 24:
            c.put(x, y, ICE_PALE if y in (21, 22) else ICE_HI)
        if 13 <= x <= 14 and y in (27, 28, 33, 34):
            c.put(x, y, ICE_PALE)

    # frost-fluff trim along the armholes
    for (cx, cy, rx, ry) in [(9.4, 16.6, 2.4, 2.1), (9.0, 19.2, 1.8, 1.8), (10.6, 27.0, 2.4, 2.0),
                             (38.6, 16.6, 2.4, 2.1), (39.0, 19.2, 1.8, 1.8), (37.4, 27.0, 2.4, 2.0)]:
        f = ell(c, cx, cy, rx, ry, SNOW_HI)
        edge_paint(c, f, SNOW, dirs=((1, 0), (0, 1)))
        edge_paint(c, f, SNOW_MUT, dirs=((0, 1),))
        c.put(int(cx) - 1, int(cy) - 1, WHITE)

    # fluffy frost collar around the neck opening
    col_mask = ring(c, 24.0, 12.6, 9.2, 6.3, 5.4, 2.9, SNOW_HI)
    for (cx, cy) in [(15.0, 13.4), (17.8, 10.6), (21.0, 9.2), (24.0, 8.8), (27.0, 9.2), (30.2, 10.6), (33.0, 13.4),
                     (17.0, 15.8), (20.4, 16.4), (27.6, 16.4), (31.0, 15.8), (24.0, 6.6)]:
        col_mask |= ell(c, cx, cy, 2.4, 2.2, SNOW_HI)
    edge_paint(c, col_mask, SNOW, dirs=((1, 0),))
    edge_paint(c, col_mask, SNOW_MUT, dirs=((0, 1),))
    edge_paint(c, col_mask, SNOW, dirs=((0, 1),))
    for (cx, cy) in [(17.0, 10.2), (20.0, 8.8), (23.0, 8.0), (26.6, 8.2), (29.4, 9.4), (32.0, 11.4),
                     (19.8, 15.4), (28.4, 15.6), (24.0, 6.0)]:
        c.put(int(cx), int(cy), WHITE)

    # zipper: dark tape + bright teeth
    for y in range(19, 42):
        if (23, y) in body_m:
            c.put(23, y, ARMOR_DK)
        if (24, y) in body_m:
            c.put(24, y, ICE_PALE if y % 2 == 0 else ICE_MID)
    # zipper pull tab (pink so it pops)
    pull = rect(c, 23, 16, 25, 20, PINK)
    local_outline(c, pull, INK)
    c.put(23, 16, PINK_HI)
    c.put(24, 17, PINK_HI)
    c.put(25, 20, PINK_DK)
    c.put(24, 19, INK2)

    # little hem frost tufts
    for (cx, cy) in [(13.6, 38.2), (34.4, 38.2)]:
        t = ell(c, cx, cy, 2.2, 1.8, SNOW_HI)
        edge_paint(c, t, SNOW, dirs=((0, 1), (1, 0)))

    outline(c)
    sparkle(c, 42, 7, "frost", 1)


def draw_skate(c, ox, oy):
    """Ice skate facing right in local coords (0..27 x 0..20), offset by (ox, oy)."""
    def P(x, y):
        return (x + ox, y + oy)

    # blade (silver, curled front with toe pick)
    blade_pts = [P(0.5, 19.2), P(17.0, 19.2), P(20.5, 18.7), P(23.0, 17.2), P(24.6, 15.0), P(25.4, 12.6)]
    bm = line(c, blade_pts, SNOW_MUT, width=2.4)
    bm |= line(c, [P(0.5, 18.5), P(17.0, 18.5), P(20.2, 18.0), P(22.6, 16.6), P(24.2, 14.6), P(25.2, 12.5)], SNOW_HI, width=1.0)
    # toe pick teeth
    for (tx, ty) in [(26.2, 13.2), (27.0, 14.8), (26.4, 16.2)]:
        q = P(tx, ty)
        gi = (int(round(q[0])), int(round(q[1])))
        c.put(gi[0], gi[1], SNOW_HI)
        bm.add(gi)
    edge_paint(c, bm, IRON, dirs=((0, 1), (1, 0)))
    # chord glint along the blade
    for x in (3, 7, 11, 15):
        q = P(x, 18)
        gi = (int(round(q[0])), int(round(q[1])))
        if gi in bm:
            c.put(gi[0], gi[1], WHITE)

    # blade holder posts
    for (px, py0, py1) in [(4.6, 16.0, 18.6), (16.6, 16.0, 18.6)]:
        q0, q1 = P(px, py0), P(px, py1)
        rect(c, int(round(q0[0])), int(round(q0[1])), int(round(q0[0])) + 1, int(round(q1[1])), IRON_HI)
        c.put(int(round(q0[0])), int(round(q0[1])), SNOW_MUT)

    # boot sole
    sole = rrect(c, ox + 1, oy + 15, ox + 23, oy + 16, 1, INK2)
    # boot body: high-top ankle column + foot
    boot = rrect(c, ox + 1, oy + 3, ox + 10, oy + 15, 3, ARMOR)
    boot |= rrect(c, ox + 5, oy + 8, ox + 23, oy + 15, 3, ARMOR)
    edge_paint(c, boot, ARMOR_DEEP, dirs=((1, 0), (0, 1)))
    # highlights
    for (x, y) in [(2, 5), (3, 4), (4, 4), (5, 4), (2, 6), (2, 7), (3, 5), (6, 4)]:
        q = P(x, y)
        if q in boot:
            c.put(q[0], q[1], ARMOR_LT)
    for (x, y) in [(3, 5), (4, 4)]:
        q = P(x, y)
        c.put(q[0], q[1], hx("b5d8ff"))
    for (x, y) in [(9, 10), (10, 10), (11, 10), (12, 10), (9, 11), (10, 11)]:
        q = P(x, y)
        if q in boot:
            c.put(q[0], q[1], ARMOR_LT)
    # toe highlight
    for (x, y) in [(19, 10), (20, 10), (21, 11)]:
        q = P(x, y)
        if q in boot:
            c.put(q[0], q[1], ARMOR_LT)
    # pale ice cuff at the top of the ankle
    cuff = rrect(c, ox + 0, oy + 1, ox + 11, oy + 4, 2, SNOW_HI)
    edge_paint(c, cuff, SNOW, dirs=((0, 1), (1, 0)))
    q = P(2, 2)
    c.put(q[0], q[1], WHITE)
    # laces across the instep
    for (x, y) in [(11, 9), (12, 9), (14, 9), (15, 9), (17, 9), (18, 9), (12, 10), (15, 10), (18, 10)]:
        q = P(x, y)
        if q in boot:
            c.put(q[0], q[1], SNOW_HI)
    q = P(11, 11)
    c.put(q[0], q[1], SNOW)
    q = P(14, 11)
    c.put(q[0], q[1], SNOW)
    # heel accent
    q = P(3, 13)
    c.put(q[0], q[1], ICE)
    q = P(4, 13)
    c.put(q[0], q[1], ICE)


def icon_ice_skates(c):
    draw_skate(c, 17, 3)   # back skate, up-right
    draw_skate(c, 2, 22)   # front skate, down-left
    outline(c)
    sparkle(c, 7, 8, "frost", 2)
    sparkle(c, 19, 4, "frost", 1)


# --------------------------------------------------------------------------
# FLURRY set (teal / snow / yellow; sparkle #4be0c0)
# --------------------------------------------------------------------------
def icon_trapper_cap(c):
    # --- teal knit dome
    dome = ell(c, 24, 22.6, 14.9, 14.9, TEAL_MID, only={(x, y) for y in range(H) for x in range(W) if y <= 22})
    for xr in (17, 31):
        for y in range(8, 22):
            if (xr, y) in dome:
                c.put(xr, y, TEAL_DARK)
    edge_paint(c, dome, TEAL_DEEP, dirs=((1, 0),))
    for (x, y) in [(12, 16), (13, 15), (14, 14), (15, 13), (16, 12), (17, 12), (12, 17), (13, 16), (14, 15), (18, 11), (19, 11)]:
        if (x, y) in dome:
            c.put(x, y, TEAL)
    for (x, y) in [(14, 13), (15, 12), (16, 11), (17, 11), (18, 10), (19, 10), (13, 14), (20, 10)]:
        if (x, y) in dome:
            c.put(x, y, TEAL_HI)
    for (x, y) in [(15, 11), (16, 10), (17, 10)]:
        if (x, y) in dome:
            c.put(x, y, WHITE)
    # top button
    ell(c, 24, 7.8, 2.7, 2.3, TEAL_DEEP)
    c.put(23, 7, TEAL_HI)
    c.put(24, 7, TEAL)
    c.put(25, 8, TEAL_DARK)

    # --- fluffy fur ear flaps hanging down both sides (mirrored)
    for side in (-1, 1):
        def M(px, py):
            return (px, py) if side == -1 else (48.0 - px, py)

        pts = [M(8.4, 20.0), M(14.6, 20.0), M(14.0, 29.0), M(12.6, 33.0), M(9.0, 35.2), M(5.8, 32.4), M(4.8, 27.0), M(6.4, 22.0)]
        flap = poly(c, pts, CREAM)
        for (px, py, r) in [(5.6, 24.4, 2.8), (4.8, 29.2, 2.9), (6.2, 33.0, 2.7), (9.4, 34.6, 2.5), (12.2, 33.0, 2.2)]:
            qx, qy = M(px, py)
            flap |= ell(c, qx, qy, r, r, CREAM)
        # inner shadow along the face-side seam
        for (x, y) in flap:
            if side == -1 and x >= 12 and y < 31:
                c.put(x, y, CREAM_SH)
            if side == 1 and x <= 35 and y < 31:
                c.put(x, y, CREAM_SH)
        inner_shade(c, flap, 0.93, dirs=((0, 1),))
        edge_paint(c, flap, CREAM_DK, dirs=((0, 1),))
        edge_paint(c, flap, CREAM_SH, dirs=((1, 0) if side == -1 else (-1, 0),))
        # white fluff highlights on the outer bumps
        for (px, py) in [(5.2, 23.2), (4.4, 28.0), (5.4, 31.8), (9.0, 33.4)]:
            qx, qy = M(px, py)
            for (dx, dy, col) in ((0, 0, WHITE), (1, -1, WHITE), (2, 0, CREAM_HI), (1, 1, CREAM_HI), (-1, 0, CREAM_HI)):
                gx = int(qx) + (dx if side == -1 else -dx)
                gy = int(qy) + dy
                if (gx, gy) in flap:
                    c.put(gx, gy, col)
        # teal tie band across the flap
        band = set()
        for x in range(0, 48):
            for y in (29, 30):
                if (x, y) in flap:
                    band.add((x, y))
        for (x, y) in band:
            c.put(x, y, TEAL_DEEP if y == 30 else TEAL)
        for (x, y) in band:
            if y == 29 and (x % 5 == 0):
                c.put(x, y, TEAL_HI)
        # dangling cream pom-pom at the flap tip
        px, py = M(9.6, 38.4)
        pom = ell(c, px, py, 2.6, 2.5, CREAM_SH)
        c.put(int(px) - (1 if side == -1 else -2), int(py) - 1, WHITE)
        c.put(int(px) + (-1 if side == -1 else 1), int(py) + 1, CREAM_DK)
        c.put(int(px) - (1 if side == -1 else -2), int(py), CREAM_HI)

    # --- fluffy scalloped fur forehead band (arches slightly over the dome)
    bumps = [(9.8, 20.2, 3.1), (14.6, 21.0, 3.3), (19.6, 21.6, 3.4), (24.6, 21.8, 3.5),
             (29.6, 21.6, 3.4), (34.4, 21.0, 3.3), (39.0, 20.2, 3.0)]
    fur = rrect(c, 9, 18, 39, 21, 2, CREAM)
    for i, (bx, by, br) in enumerate(bumps):
        fur |= ell(c, bx, by, br, br, CREAM)
    edge_paint(c, fur, CREAM_DK, dirs=((0, 1),))
    edge_paint(c, fur, CREAM_SH, dirs=((1, 0),))
    inner_shade(c, fur, 0.95, dirs=((0, 1),))
    for i, (bx, by, br) in enumerate(bumps):
        for (dx, dy, col) in ((-2, -2, WHITE), (-1, -2, WHITE), (-2, -1, CREAM_HI), (0, -2, CREAM_HI), (1, -2, CREAM_HI), (-1, -1, CREAM_HI)):
            gx, gy = int(bx) + dx, int(by) + dy
            if (gx, gy) in fur:
                c.put(gx, gy, col)
        # fluffy tuft marks inside each scallop
        gx, gy = int(bx), int(by + 1.5)
        if (gx, gy) in fur:
            c.put(gx, gy, CREAM_SH)
            c.put(gx + 1, gy + 1, CREAM_DK if (gx + 1, gy + 1) in fur else CREAM_SH)

    outline(c)
    sparkle(c, 42, 6, "flurry", 1)


def icon_snowflake_charm(c):
    # chain: two steel cords meeting at the bail, with glints placed on the cord itself
    for sx in (-1, 1):
        x0, y0 = 24 + 16.2 * sx, 5.2
        x1, y1 = 24.0, 14.6
        cm = line(c, [(x0, y0), (x1, y1)], STEEL, width=2.3)
        for t in (0.12, 0.40, 0.68):
            fx, fy = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            for ox, oy in ((0, 0), (-1, 0), (0, -1), (1, 0), (0, 1), (-1, -1), (1, -1)):
                q = (int(round(fx)) + ox, int(round(fy)) + oy)
                if q in cm:
                    c.put(q[0], q[1], SNOW_HI)
                    break
        # end cap bead at the top of the chain
        c.put(int(round(x0)), int(round(y0)), SNOW_HI)
        c.put(int(round(x0)) + 1, int(round(y0)), SNOW_MUT)
    # bail ring
    bail = ring(c, 24.0, 15.4, 3.0, 3.0, 1.2, 1.2, SNOW_MUT)
    c.put(22, 15, SNOW_HI)
    c.put(23, 14, SNOW_HI)
    c.put(21, 16, SNOW_HI)
    c.put(24, 12, SNOW_HI)

    # snowflake arms on a separate layer for consistent edge shading
    s = Canvas()
    cx, cy, R = 24.0, 31.0, 12.5
    arm_base = hx("b8edff")
    dirs = []
    for k in range(6):
        ang = math.radians(-90 + 60 * k)
        dirs.append((math.cos(ang), math.sin(ang)))
    for dx, dy in dirs:
        line(s, [(cx, cy), (cx + dx * R, cy + dy * R)], arm_base, width=3.0)
        # branches at 0.55 R and 0.80 R
        for rad, blen, bang in ((0.55, 4.9, 56), (0.80, 2.9, 52)):
            bx, by = cx + dx * R * rad, cy + dy * R * rad
            for sgn in (-1, 1):
                a2 = math.atan2(dy, dx) + sgn * math.radians(bang)
                line(s, [(bx, by), (bx + math.cos(a2) * blen, by + math.sin(a2) * blen)], arm_base, width=2.3)
    smask = s.mask()
    edge_paint(s, smask, ICE, dirs=((1, 0), (0, 1)))
    edge_paint(s, smask, SNOW_HI, dirs=((-1, 0), (0, -1)))
    composite(c, s)

    # bright ridge pixels along the main arms
    for dx, dy in dirs:
        for rad in (5.0, 6.5, 8.5, 10.2):
            gi = (int(math.floor(cx + dx * rad)), int(math.floor(cy + dy * rad)))
            if gi in smask:
                c.put(gi[0], gi[1], WHITE if dy < -0.2 and rad < 9 else SNOW_HI)

    # diamond tips
    for dx, dy in dirs:
        tx, ty = cx + dx * R, cy + dy * R
        tip = ell(c, tx, ty, 2.5, 2.5, SNOW_HI)
        edge_paint(c, tip, ICE, dirs=((1, 0), (0, 1)))
        c.put(int(tx - 1), int(ty - 1), WHITE)
        c.put(int(tx - 0.5), int(ty - 0.5), TEAL)

    # glowing teal core gem
    core_o = ell(c, 24.0, 31.0, 4.9, 4.9, INK2)
    core = ell(c, 24.0, 31.0, 3.9, 3.9, TEAL)
    edge_paint(c, core, TEAL_DEEP, dirs=((1, 0), (0, 1)))
    for (x, y), col in {(23, 29): TEAL_HI, (22, 30): TEAL_HI, (23, 30): WHITE, (22, 29): WHITE, (24, 29): TEAL_HI}.items():
        c.put(x, y, col)
    # glow dots outside the tips
    for (gx, gy) in [(10, 22), (38, 22), (7, 38), (41, 38)]:
        c.put(gx, gy, TEAL)

    outline(c)
    sparkle(c, 42, 6, "flurry", 1)


def icon_pitching_glove(c):
    # main palm blob
    mitt = ell(c, 25.0, 28.4, 13.9, 14.0, TAN)
    mitt |= rrect(c, 13, 17, 37, 42, 3, TAN)
    # four finger stalls
    fingers = [(16.4, 13.8, 4.5, 7.0), (22.4, 12.2, 4.5, 7.4), (28.6, 12.2, 4.5, 7.4), (34.5, 13.8, 4.5, 7.0)]
    for (fx, fy, frx, fry) in fingers:
        mitt |= ell(c, fx, fy, frx, fry, TAN)
    # thumb on the left
    thumb = ell(c, 10.8, 25.4, 5.4, 8.2, TAN, ang=-22)
    mitt |= thumb
    mitt |= ell(c, 13.0, 21.4, 4.4, 4.8, TAN)

    # shade + highlights
    inner_shade(c, mitt, 0.92, dirs=((0, 1),))
    edge_paint(c, mitt, TAN_DK, dirs=((1, 0), (0, 1)))
    edge_paint(c, mitt, TAN_SH, dirs=((0, 1),))
    edge_paint(c, mitt, TAN_HI, dirs=((-1, 0), (0, -1)))
    for (cx, cy) in [(15, 9), (21, 8), (27, 8), (33, 9), (6, 21)]:
        for (x, y) in [(cx, cy), (cx + 1, cy), (cx, cy + 1), (cx + 1, cy + 1), (cx - 1, cy)]:
            if (x, y) in mitt:
                c.put(x, y, TAN_HI)
    for (cx, cy) in [(15, 9), (21, 8), (27, 8)]:
        if (cx, cy) in mitt:
            c.put(cx, cy, WHITE)
    # light along the left palm edge
    for (x, y) in [(13, 24), (13, 25), (13, 26), (13, 27), (12, 25), (13, 28), (14, 29)]:
        if (x, y) in mitt:
            c.put(x, y, TAN_HI)

    # finger creases
    for pts in (
        [(20.2, 9.0), (20.2, 15.0), (20.6, 18.5)],
        [(25.6, 7.6), (25.6, 15.0), (25.6, 18.5)],
        [(31.6, 9.0), (31.6, 15.0), (31.2, 18.5)],
    ):
        line(c, pts, TAN_DK, width=1.2)
    for pts in (
        [(19.2, 10.0), (19.2, 15.0)],
        [(24.6, 8.6), (24.6, 15.0)],
        [(30.6, 10.0), (30.6, 15.0)],
    ):
        line(c, pts, TAN_SH, width=1.0)

    # red X lacing bridging the finger stalls
    for xc, yc in ((20, 12), (26, 11), (32, 12)):
        for (dx, dy, col) in ((-1, -1, RED_HI), (1, 1, RED_DK), (-1, 1, RED_DK), (1, -1, RED_HI), (0, 0, RED)):
            c.put(xc + dx, yc + dy, col)
        c.put(xc, yc - 1, RED)
        c.put(xc, yc + 1, RED)

    # thumb web lacing: two neat red X stitches in the web
    for xc, yc in ((11, 20), (14, 22)):
        for (dx, dy, col) in ((-1, -1, RED_HI), (1, 1, RED_DK), (-1, 1, RED_DK), (1, -1, RED_HI), (0, 0, RED)):
            if (xc + dx, yc + dy) in mitt:
                c.put(xc + dx, yc + dy, col)

    # stitched pocket (darker tan so the snowball pops)
    pocket = ell(c, 25.0, 29.8, 7.9, 9.1, mix(TAN_SH, TAN_DK, 0.35))
    edge_paint(c, pocket, TAN_DK, dirs=((1, 0), (0, 1)))
    edge_paint(c, pocket, TAN_HI, dirs=((-1, 0), (0, -1)))
    inner_shade(c, pocket, 0.9, dirs=((1, 0), (0, 1)))
    # red rawhide stitch ring around the pocket rim (chunky alternating ticks)
    for i, deg in enumerate(range(0, 360, 24)):
        a = math.radians(deg + 8)
        for r_scale, col in ((1.0, RED), (1.13, RED_HI if i % 2 else RED_DK)):
            sx = 25.0 + 8.7 * r_scale * math.cos(a)
            sy = 29.8 + 9.9 * r_scale * math.sin(a)
            qx, qy = int(round(sx)), int(round(sy))
            c.put(qx, qy, col)

    # round little snowball sitting in the pocket
    bx, by, br = 25.0, 29.4, 4.9
    ball = ell(c, bx, by, br, br, SNOW_HI)
    for (x, y) in ball:
        # cool crescent shading on the lower-right, extra bright top-left
        d = math.hypot(x + 0.5 - bx, y + 0.5 - by)
        if d > br - 1.15 and (x + 0.5 - bx) * 0.7 + (y + 0.5 - by) * 0.7 > 0.6:
            c.put(x, y, SNOW if ((x - y) % 3) else SNOW_MUT)
        if d > br - 1.05 and (x + 0.5 - bx) * 0.7 + (y + 0.5 - by) * 0.7 > 3.0:
            c.put(x, y, ICE)
    for (x, y) in [(22, 27), (23, 26), (24, 26), (22, 28), (23, 27)]:
        if (x, y) in ball:
            c.put(x, y, WHITE)
    for (x, y) in [(26, 30), (27, 31), (26, 32), (28, 29)]:
        if (x, y) in ball:
            c.put(x, y, SNOW_MUT)
    c.put(27, 28, ICE_HI)
    c.put(24, 31, SNOW)
    local_outline(c, ball, TAN_DEEP)

    # bottom rawhide tie / knot
    for (x, y), col in {(21, 41): RED_DK, (22, 42): RED, (23, 41): RED, (24, 42): RED, (25, 41): RED_DK,
                        (20, 42): RED_DK, (26, 42): RED_HI}.items():
        if (x, y) in mitt or (y <= 42 and 13 <= x <= 37):
            c.put(x, y, col)

    outline(c)
    sparkle(c, 42, 6, "flurry", 1)


def icon_slush_slinger(c):
    # grip first (under the body)
    grip = line(c, [(18.5, 35.0), (15.6, 42.2)], YELLOW, width=6.4)
    edge_paint(c, grip, YELLOW_DK, dirs=((1, 0), (0, 1)))
    edge_paint(c, grip, YELLOW_HI, dirs=((-1, 0), (0, -1)))
    # grip ribbing
    for t in (0.25, 0.5, 0.75):
        gx = 18.5 + (15.6 - 18.5) * t
        gy = 35.0 + (42.2 - 35.0) * t
        line(c, [(gx - 2.6, gy - 1.2), (gx + 2.6, gy + 1.2)], YELLOW_DK, width=1.0)
    # trigger guard
    tg = line(c, [(22.0, 35.5), (24.0, 38.0), (22.0, 40.0), (19.0, 40.0)], IRON, width=2.0)
    edge_paint(c, tg, IRON_DK, dirs=((1, 0), (0, 1)))

    # rear cap (orange) at lower-left end of the barrel
    rear = ell(c, 11.6, 36.4, 5.2, 7.6, ORANGE, ang=-28)
    edge_paint(c, rear, ORANGE_DEEP, dirs=((1, 0), (0, 1)))
    edge_paint(c, rear, ORANGE_HI, dirs=((-1, 0), (0, -1)))
    for (x, y) in [(9, 33), (10, 32), (11, 32), (9, 34)]:
        if (x, y) in rear:
            c.put(x, y, GLOW)

    # barrel (teal cylinder angled up-right)
    barrel = line(c, [(14.0, 35.2), (31.0, 26.4)], TEAL_MID, width=12.4)
    edge_paint(c, barrel, TEAL_DEEP, dirs=((1, 0), (0, 1)))
    edge_paint(c, barrel, TEAL_HI, dirs=((-1, 0), (0, -1)))
    # inner highlight stripe along the top of the barrel
    hl = line(c, [(15.5, 30.8), (29.5, 23.4)], TEAL, width=2.6, only=barrel)
    hl2 = line(c, [(17.0, 29.6), (27.0, 24.2)], TEAL_HI, width=1.6, only=barrel)
    # cream bands across the barrel
    dx, dy = 31.0 - 14.0, 26.4 - 35.2
    ln = math.hypot(dx, dy)
    ux, uy = dx / ln, dy / ln
    px, py = -uy, ux
    for s_frac, bw, col in ((0.70, 2.6, CREAM), (0.26, 2.2, CREAM), (0.70, 1.2, CREAM_HI)):
        bx = 14.0 + dx * s_frac
        by = 35.2 + dy * s_frac
        p1 = (bx - px * 8.0, by - py * 8.0)
        p2 = (bx + px * 8.0, by + py * 8.0)
        band = line(c, [p1, p2], col, width=bw, only=barrel)
        if col == CREAM:
            edge_paint(c, band, CREAM_DK, dirs=((1, 0), (0, 1)))
            edge_paint(c, band, CREAM_HI, dirs=((-1, 0), (0, -1)))

    # muzzle ring (flared orange bell)
    muzzle = ell(c, 33.2, 25.2, 6.2, 8.6, ORANGE, ang=-27)
    edge_paint(c, muzzle, ORANGE_DEEP, dirs=((1, 0), (0, 1)))
    edge_paint(c, muzzle, ORANGE_HI, dirs=((-1, 0), (0, -1)))
    for (x, y) in [(29, 20), (30, 19), (31, 19), (29, 21), (32, 18)]:
        if (x, y) in muzzle:
            c.put(x, y, GLOW)
    hole = ell(c, 35.2, 24.2, 3.2, 4.8, INK2, ang=-27, only=muzzle)
    if hole:
        edge_paint(c, hole, INK, dirs=((0, 1), (1, 0)))
    c.put(34, 23, NIGHT_L)
    c.put(35, 22, ICE)

    # little sight nub on top of the barrel
    nub = rrect(c, 20, 21, 24, 24, 1, ORANGE)
    edge_paint(c, nub, ORANGE_DEEP, dirs=((1, 0), (0, 1)))
    c.put(21, 21, GLOW)

    # snow-slush pellets arcing out of the muzzle
    pellets = [(39.0, 18.6, 3.5), (42.0, 11.2, 2.6)]
    for (cx, cy, r) in pellets:
        p = ell(c, cx, cy, r + 0.3, r + 0.1, SNOW_HI)
        p |= ell(c, cx - r * 0.45, cy + r * 0.35, r * 0.65, r * 0.65, SNOW_HI)
        p |= ell(c, cx + r * 0.45, cy - r * 0.35, r * 0.55, r * 0.55, SNOW_HI)
        edge_paint(c, p, SNOW, dirs=((1, 0), (0, 1)))
        c.put(int(cx - r * 0.6), int(cy - r * 0.5), WHITE)
        c.put(int(cx - r * 0.2), int(cy - r * 0.6), WHITE)
        c.put(int(cx + r * 0.3), int(cy + r * 0.45), ICE)
        c.put(int(cx + r * 0.6), int(cy + r * 0.1), ICE_HI)
    # slush droplets
    for (dx, dy, col) in [(36.8, 15.4, ICE), (39.8, 8.2, SNOW_HI), (44.2, 15.0, SNOW_HI), (37.4, 21.8, ICE_HI), (44.2, 6.6, ICE)]:
        c.put(int(dx), int(dy), col)
        c.put(int(dx) + 1, int(dy), col)
        c.put(int(dx), int(dy) + 1, col)
    # arc trail dashes behind the pellets
    for pts in ([(35.4, 20.4), (36.6, 20.0)], [(37.4, 12.8), (38.8, 12.2)], [(39.6, 9.2), (40.4, 8.8)]):
        line(c, pts, ICE, width=1.0)

    outline(c)
    sparkle(c, 8, 8, "flurry", 2)


def icon_snowmans_coat(c):
    # puffy sleeves
    sl = line(c, [(13.6, 22.0), (8.4, 32.2)], SNOW_HI, width=8.8)
    sr = line(c, [(34.4, 22.0), (39.6, 32.2)], SNOW_HI, width=8.8)
    edge_paint(c, sl, SNOW, dirs=((1, 0), (0, 1)))
    edge_paint(c, sl, WHITE, dirs=((-1, 0), (0, -1)))
    edge_paint(c, sr, SNOW, dirs=((1, 0), (0, 1)))
    edge_paint(c, sr, WHITE, dirs=((-1, 0), (0, -1)))
    for (x, y) in sr:
        if x >= 39 and y >= 26:
            c.put(x, y, SNOW_MUT if y >= 31 else SNOW)
    # sleeve fold shadows
    for (x, y) in [(11, 27), (11, 28), (12, 29), (12, 30), (37, 27), (37, 28), (36, 29), (36, 30)]:
        if c.get(x, y) is not None:
            c.put(x, y, hx("c9d9f5"))

    # fluffy sleeve cuffs
    for cx, cy in ((7.0, 35.0), (41.0, 35.0)):
        cf = ell(c, cx, cy, 4.7, 4.3, SNOW_HI)
        cf |= ell(c, cx - 2.0, cy + 1.4, 2.7, 2.6, SNOW_HI)
        cf |= ell(c, cx + 2.0, cy + 1.5, 2.7, 2.6, SNOW_HI)
        edge_paint(c, cf, SNOW, dirs=((1, 0), (0, 1)))
        edge_paint(c, cf, SNOW_MUT, dirs=((0, 1),))
        for (dx, dy) in ((-2, -2), (-1, -2), (-2, -1), (0, -2)):
            c.put(int(cx) + dx, int(cy) + dy, WHITE)

    # coat body
    def coat_col(x, y):
        if x >= 34:
            return SNOW
        if x >= 30:
            return hx("dde8fb")
        if y >= 39:
            return hx("e2ecfc")
        return hx("f1f6ff")

    body = rrect(c, 10, 16, 38, 42, 5, coat_col)
    body |= rrect(c, 16, 13, 32, 22, 3, coat_col)
    edge_paint(c, body, SNOW, dirs=((1, 0), (0, 1)))
    edge_paint(c, body, SNOW_MUT, dirs=((1, 0),))
    edge_paint(c, body, SNOW_HI, dirs=((-1, 0), (0, -1)))
    # bright left shoulder highlight
    for (x, y) in [(11, 19), (11, 20), (11, 21), (12, 18), (12, 19), (12, 20), (13, 17), (13, 18), (14, 17)]:
        if (x, y) in body:
            c.put(x, y, WHITE)
    # hem band
    hem = rrect(c, 10, 39, 38, 42, 3, hx("d6e3f8"), only=body)
    for x in range(12, 38, 3):
        if (x, 40) in hem:
            c.put(x, 40, hx("b4c9ee"))
        if (x, 41) in hem:
            c.put(x, 41, hx("b4c9ee"))

    # front placket
    for y in range(20, 42):
        if (22, y) in body:
            c.put(22, y, hx("bdd0f2"))
        if (26, y) in body:
            c.put(26, y, hx("bdd0f2"))
        for xx in (23, 24, 25):
            if (xx, y) in body and c.get(xx, y) in (hx("dde8fb"), SNOW, hx("f1f6ff"), hx("e2ecfc")):
                c.put(xx, y, hx("e6eefc"))
    for y in range(21, 40):
        if (27, y) in body:
            c.put(27, y, hx("c9d9f5"))
        if (21, y) in body:
            c.put(21, y, hx("d6e3f8"))

    # neck opening (dark) then a big fluffy snow collar
    ell(c, 24.0, 12.8, 5.6, 3.8, INK3)
    collar = ring(c, 24.0, 12.8, 10.9, 6.9, 5.5, 3.2, SNOW_HI)
    for (cx, cy, r) in [(14.0, 13.8, 2.8), (17.2, 10.8, 2.8), (20.5, 9.0, 2.7), (24.0, 8.4, 2.7), (27.5, 9.0, 2.7),
                        (30.8, 10.8, 2.8), (34.0, 13.8, 2.8), (16.2, 16.5, 2.6), (20.0, 17.0, 2.5),
                        (28.0, 17.0, 2.5), (31.8, 16.5, 2.6)]:
        collar |= ell(c, cx, cy, r, r, SNOW_HI)
    edge_paint(c, collar, SNOW, dirs=((1, 0), (0, 1)))
    edge_paint(c, collar, SNOW_MUT, dirs=((0, 1),))
    for (cx, cy) in [(16.8, 10.4), (19.8, 8.6), (23.4, 8.0), (27.0, 8.2), (30.2, 9.8), (33.2, 12.6),
                     (13.4, 13.0), (15.4, 15.8), (19.4, 15.4), (28.6, 15.4), (32.4, 15.8)]:
        c.put(int(cx), int(cy), WHITE)
    c.put(21, 8, WHITE)
    c.put(25, 9, WHITE)

    # leafy carrot top poking out of the collar
    leaf_l = poly(c, [(24.2, 16.6), (19.8, 12.2), (22.2, 15.6), (24.6, 16.8)], TEAL)
    leaf_r = poly(c, [(24.2, 16.6), (28.6, 12.4), (26.2, 15.6), (23.8, 16.8)], TEAL_DEEP)
    leaf_c = poly(c, [(23.2, 16.4), (24.2, 12.6), (25.2, 16.4)], TEAL_MID)
    for lf in (leaf_l, leaf_r, leaf_c):
        edge_paint(c, lf, TEAL_DARK, dirs=((0, 1),))
    c.put(21, 13, TEAL_HI)
    c.put(22, 14, TEAL_HI)
    c.put(27, 13, TEAL)
    c.put(24, 14, TEAL_HI)

    # carrot clasp hanging from the collar centre
    carrot = poly(c, [(21.0, 16.0), (27.0, 16.0), (24.0, 25.6)], ORANGE)
    local_outline(c, carrot, INK2)
    carrot2 = poly(c, [(22.0, 16.8), (26.0, 16.8), (24.0, 24.8)], ORANGE)
    poly(c, [(22.0, 16.8), (23.4, 16.8), (24.0, 23.0), (24.0, 24.8)], FIRE, only=carrot2)
    poly(c, [(25.0, 17.2), (26.0, 16.8), (24.0, 24.8)], ORANGE_DEEP, only=carrot2)
    for (x, y) in [(22, 18), (23, 18), (23, 20), (24, 21), (23, 22), (24, 23)]:
        if (x, y) in carrot2:
            c.put(x, y, ORANGE_DEEP if x >= 23 and y >= 20 else GLOW)
    c.put(22, 17, GLOW)
    c.put(23, 19, FIRE_HI)

    # chunky coal buttons
    for (bx, by) in [(24.0, 29.8), (24.0, 34.9), (24.0, 39.9)]:
        b = ell(c, bx, by, 2.6, 2.6, COAL)
        c.put(int(bx) - 1, int(by) - 1, COAL_HI)
        c.put(int(bx), int(by) - 1, COAL_HI)
        c.put(int(bx) - 1, int(by), COAL_HI)
        c.put(int(bx) + 1, int(by) + 1, NIGHT)
        c.put(int(bx), int(by) + 2, INK2)

    # little pocket flaps
    for (x0, x1) in [(12, 18), (30, 36)]:
        for x in range(x0, x1 + 1):
            if (x, 34) in body:
                c.put(x, 34, hx("bdd0f2"))
        for x in range(x0 + 1, x1):
            if (x, 35) in body:
                c.put(x, 35, hx("d6e3f8"))
        if (x0 + 3, 34) in body:
            c.put(x0 + 3, 34, hx("eef4ff"))

    outline(c)
    sparkle(c, 42, 6, "flurry", 1)


def icon_springy_snowshoes(c):
    # --- base runner bar
    bar = rrect(c, 7, 38, 41, 42, 2, YELLOW)
    edge_paint(c, bar, YELLOW_DK, dirs=((0, 1),))
    edge_paint(c, bar, ORANGE_DEEP, dirs=((0, 1),))
    for x in range(9, 22):
        if (x, 39) in bar:
            c.put(x, 39, YELLOW_HI)
        if (x, 38) in bar:
            c.put(x, 38, GLOW)
    # upturned tips
    for (x, y, col) in [(6, 38, YELLOW), (5, 37, YELLOW_HI), (6, 37, YELLOW_HI), (41, 38, YELLOW), (42, 37, YELLOW), (42, 36, GLOW)]:
        c.put(x, y, col)

    # --- coil springs under the shoe (two visible zig-zag coils)
    for cx, base_col in ((13.5, RED), (34.5, RED)):
        pts = [(cx - 3.4, 25.4), (cx + 3.2, 27.4), (cx - 3.4, 29.8), (cx + 3.2, 32.2), (cx - 3.4, 34.6), (cx + 3.2, 37.0)]
        coil = line(c, pts, base_col, width=2.7)
        edge_paint(c, coil, RED_DEEP, dirs=((1, 0), (0, 1)))
        edge_paint(c, coil, RED_HI, dirs=((-1, 0), (0, -1)))
        # warm glow on the left turns
        for (x, y) in [(int(cx - 4), 25), (int(cx - 4), 30), (int(cx - 4), 34), (int(cx - 3), 26), (int(cx - 3), 30), (int(cx - 3), 35)]:
            if (x, y) in coil:
                c.put(x, y, FIRE_HI)
        # spring end caps
        c.put(int(cx + 3), 27, ORANGE)
        c.put(int(cx + 3), 32, ORANGE)

    # --- snowshoe frame: outer teardrop + pointed tail at the left
    cx, cy = 24.5, 15.2
    orx, ory = 18.4, 8.4
    irx, iry = 15.4, 5.6

    outer = ell(c, cx, cy, orx, ory, FIRE)
    outer |= poly(c, [(8.5, 12.6), (2.6, 15.4), (8.5, 18.2)], FIRE)
    inner = ell(c, cx, cy, irx, iry, None)

    # webbing: cream mat with red criss-cross lattice
    mesh_bg = hx("ffe9b8")
    for (x, y) in inner:
        col = mesh_bg
        if (x + 2 * y) % 6 == 0 or (x - 2 * y) % 6 == 0:
            col = RED
        c.put(x, y, col)
    # shade the webbing slightly on the lower-right
    for (x, y) in inner:
        if (x >= 33) or (y >= 19):
            if c.get(x, y) == mesh_bg:
                c.put(x, y, hx("f2d295"))

    # frame ring = outer - inner, with glints and shade
    frame = outer - inner
    for (x, y) in frame:
        c.put(x, y, FIRE)
    edge_paint(c, frame, ORANGE_DEEP, dirs=((1, 0), (0, 1)))
    edge_paint(c, frame, GLOW, dirs=((-1, 0), (0, -1)))
    edge_paint(c, frame, FIRE_HI, dirs=((0, -1),))
    for (x, y) in [(11, 8), (13, 7), (15, 7), (17, 7), (19, 7), (21, 7), (23, 7), (25, 7), (27, 7)]:
        if (x, y) in frame:
            c.put(x, y, GLOW)
    for (x, y) in [(13, 7), (15, 7), (17, 7), (19, 7)]:
        if (x, y) in frame:
            c.put(x, y, YELLOW_HI)
    # tail highlight
    for (x, y) in [(3, 15), (4, 15), (4, 14), (5, 14)]:
        if (x, y) in frame:
            c.put(x, y, YELLOW_HI)

    # binding block across the middle (red with yellow buckle)
    bind = rrect(c, 19, 11, 29, 20, 2, RED_DK)
    edge_paint(c, bind, RED_DEEP, dirs=((0, 1), (1, 0)))
    edge_paint(c, bind, RED, dirs=((-1, 0), (0, -1)))
    local_outline(c, bind, INK)
    bind2 = rrect(c, 20, 12, 28, 19, 2, RED_DK)
    inner_shade(c, bind2, 0.86, dirs=((0, 1), (1, 0)))
    for (x, y) in bind2:
        if y <= 13 and x <= 25:
            c.put(x, y, RED)
    # buckle
    buck = rrect(c, 22, 14, 26, 17, 1, YELLOW)
    c.put(22, 14, YELLOW_HI)
    c.put(23, 14, YELLOW_HI)
    c.put(24, 15, ORANGE_DEEP)
    c.put(25, 15, ORANGE_DEEP)
    c.put(24, 16, ORANGE_DEEP)
    c.put(25, 16, ORANGE_DEEP)

    outline(c)
    sparkle(c, 42, 6, "flurry", 1)
    sparkle(c, 6, 8, "flurry", 1)


# --------------------------------------------------------------------------
# Registry: id -> (display name, set, slot, draw function, sparkle contract)
# Order matches ITEM_IDS_FOR_ART in src/render/assetManifest.ts
# --------------------------------------------------------------------------
ITEMS = [
    ("bobble_beanie", "Bobble Beanie", "warm", "head", icon_bobble_beanie),
    ("warm_scarf", "Warm Scarf", "warm", "neck", icon_warm_scarf),
    ("wool_mittens", "Wool Mittens", "warm", "hands", icon_wool_mittens),
    ("hot_skillet", "Hot Skillet", "warm", "hands", icon_hot_skillet),
    ("chunky_sweater", "Chunky Sweater", "warm", "body", icon_chunky_sweater),
    ("toasty_slippers", "Toasty Slippers", "warm", "feet", icon_toasty_slippers),
    ("ice_crown", "Ice Crown", "frost", "head", icon_ice_crown),
    ("icicle_necklace", "Icicle Necklace", "frost", "neck", icon_icicle_necklace),
    ("frostbite_gauntlet", "Frostbite Gauntlet", "frost", "hands", icon_frostbite_gauntlet),
    ("frozen_fish", "Frozen Fish", "frost", "hands", icon_frozen_fish),
    ("glacier_vest", "Glacier Vest", "frost", "body", icon_glacier_vest),
    ("ice_skates", "Ice Skates", "frost", "feet", icon_ice_skates),
    ("trapper_cap", "Trapper Cap", "flurry", "head", icon_trapper_cap),
    ("snowflake_charm", "Snowflake Charm", "flurry", "neck", icon_snowflake_charm),
    ("pitching_glove", "Pitching Glove", "flurry", "hands", icon_pitching_glove),
    ("slush_slinger", "Slush Slinger", "flurry", "hands", icon_slush_slinger),
    ("snowmans_coat", "Snowman's Coat", "flurry", "body", icon_snowmans_coat),
    ("springy_snowshoes", "Springy Snowshoes", "flurry", "feet", icon_springy_snowshoes),
]

SET_LABELS = {"warm": "WARM", "frost": "FROST", "flurry": "FLURRY"}
SET_RGB = {"warm": (255, 179, 71), "frost": (127, 216, 255), "flurry": (75, 224, 192)}


def render_icon(fn):
    c = Canvas()
    fn(c)
    # Centre the drawn bounding box on the image centre (24, 24), keeping a
    # 1px transparent margin so the ink outline never touches the canvas edge.
    pts = c.mask()
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    dx = round(24 - (x0 + x1 + 1) / 2)
    dy = round(24 - (y0 + y1 + 1) / 2)
    dx = max(1 - x0, min(46 - x1, dx))
    dy = max(1 - y0, min(46 - y1, dy))
    if dx or dy:
        shifted = Canvas()
        for (x, y) in pts:
            shifted.put(x + dx, y + dy, c.get(x, y))
        c = shifted
    return c.to_image()


def load_font(size, bold=False):
    candidates = (
        ["C:/Windows/Fonts/consolab.ttf", "C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf"]
        if bold
        else ["C:/Windows/Fonts/consola.ttf", "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"]
    )
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default()


def build_contact_sheet(icons, out_path):
    cols, rows = 6, 3
    cell_w, cell_h = 158, 150
    gap = 12
    margin = 24
    header = 66
    sheet_w = margin * 2 + cols * cell_w + (cols - 1) * gap
    sheet_h = header + margin + rows * cell_h + (rows - 1) * gap + margin

    # night-sky background gradient + subtle stars / aurora glow
    base = Image.new("RGBA", (sheet_w, sheet_h), (6, 10, 28, 255))
    px = base.load()
    top_bg, bot_bg = (13, 19, 48), (6, 10, 28)
    for y in range(sheet_h):
        t = y / max(1, sheet_h - 1)
        col = tuple(round(top_bg[i] * (1 - t) + bot_bg[i] * t) for i in range(3)) + (255,)
        for x in range(sheet_w):
            px[x, y] = col
    # aurora ribbons behind the header
    glow = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for i, (col, yoff) in enumerate([((75, 224, 192, 26), 0), ((155, 107, 255, 22), 10), ((127, 216, 255, 16), 20)]):
        pts = [(x, header * 0.45 + yoff + math.sin((x + i * 90) / 150.0) * 12) for x in range(0, sheet_w + 1, 12)]
        gd.line(pts, fill=col, width=14)
    base = Image.alpha_composite(base, glow)
    draw = ImageDraw.Draw(base)

    # deterministic twinkling stars
    stars = [(37, 18), (120, 30), (214, 12), (355, 24), (498, 14), (640, 27), (742, 16), (905, 29), (962, 12), (171, 48), (588, 46)]
    for (sx, sy) in stars:
        draw.rectangle([sx, sy, sx + 1, sy + 1], fill=(199, 214, 245, 170))
    for (sx, sy) in [(80, 42), (300, 46), (430, 8), (700, 44), (860, 6), (984, 44)]:
        draw.point((sx, sy), fill=(127, 216, 255, 200))

    f_title = load_font(24, bold=True)
    f_sub = load_font(12)
    f_name = load_font(13, bold=True)
    f_tag = load_font(10)

    draw.text((margin, 16), "PROJECT ICICLE BREAK  ·  ITEM ICONS", font=f_title, fill=(234, 243, 255))
    draw.text((margin + 1, 46), "18 equipment icons  ·  48×48 RGBA  ·  shown at 2× nearest", font=f_sub, fill=(142, 166, 220))
    # legend for the set sparkle colours
    lx = sheet_w - margin - 284
    for i, sid in enumerate(("warm", "frost", "flurry")):
        col = SET_RGB[sid]
        bx = lx + i * 96
        draw.rectangle([bx, 24, bx + 10, 34], fill=col)
        draw.rectangle([bx - 1, 23, bx - 1, 34], fill=(6, 10, 28))
        draw.text((bx + 16, 22), f"{sid.upper()} #{'%02x%02x%02x' % col}", font=f_sub, fill=col)

    for idx, (item_id, name, set_id, slot, _fn) in enumerate(ITEMS):
        r, cidx = divmod(idx, cols)
        x0 = margin + cidx * (cell_w + gap)
        y0 = header + r * (cell_h + gap)
        # card
        draw.rounded_rectangle([x0, y0, x0 + cell_w - 1, y0 + cell_h - 1], radius=8, fill=(17, 25, 60, 255), outline=(39, 53, 107, 255), width=2)
        # subtle inner panel behind the icon
        draw.rounded_rectangle([x0 + 10, y0 + 10, x0 + cell_w - 11, y0 + 106], radius=6, fill=(11, 18, 48, 255), outline=(30, 42, 88, 255), width=1)
        # set-coloured tick in the top-left corner
        sc = SET_RGB[set_id]
        draw.rectangle([x0 + 10, y0 + 10, x0 + 21, y0 + 13], fill=sc)
        # icon at 2x nearest
        icon = icons[item_id].resize((96, 96), Image.NEAREST)
        base.alpha_composite(icon, (x0 + (cell_w - 96) // 2, y0 + 15))
        # labels
        tw = draw.textlength(name, font=f_name)
        draw.text((x0 + (cell_w - tw) / 2, y0 + 113), name, font=f_name, fill=(234, 243, 255))
        tag = f"{SET_LABELS[set_id]} · {slot.upper()}"
        tw2 = draw.textlength(tag, font=f_tag)
        draw.text((x0 + (cell_w - tw2) / 2, y0 + 130), tag, font=f_tag, fill=sc)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    base.convert("RGB").save(out_path, optimize=True)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    icons = {}
    for item_id, name, set_id, slot, fn in ITEMS:
        img = render_icon(fn)
        assert img.size == (W, H) and img.mode == "RGBA"
        out = OUT_DIR / f"item_{item_id}.png"
        img.save(out, optimize=True)
        icons[item_id] = img
        print(f"wrote {out.relative_to(ROOT)}  ({img.size[0]}x{img.size[1]} {img.mode})  [{set_id}]")
    build_contact_sheet(icons, PREVIEW_PATH)
    print(f"wrote {PREVIEW_PATH.relative_to(ROOT)}")
    print(f"{len(icons)} icons generated")


if __name__ == "__main__":
    main()
