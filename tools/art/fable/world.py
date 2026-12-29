#!/usr/bin/env python3
"""Fable-style world kit: tiles, props, FX textures at 1 native px density.

All sprites are authored at 1x on the shared 64x32 iso lattice (1 texel = 1
world px). Nothing is resampled or anti-aliased.
"""
from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "assets"


def C(hexs, a=255):
    h = hexs.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


# Fable x Blue-hour palette --------------------------------------------------
INK = C("#141937")
NIGHT_D = C("#0e1433")
NIGHT = C("#1e2b57")
INDIGO = C("#273263")
BLUE = C("#3a4c93")
BLUE_L = C("#5f7dd0")
W = C("#f7faff")
W_HI = C("#ffffff")
S = C("#c5d4f0")
S_MID = C("#a9bce8")
S_DEEP = C("#8299d6")
SNOW_BASE = C("#a2b5e6")
SNOW_LIGHT = C("#b7c9f1")
SNOW_HI = C("#d2e0fa")
SNOW_SHADE = C("#95aade")
SNOW_DEEP = C("#758ac9")
SNOW_GHOST = C("#7288c8")

TEAL = C("#35cdbf")
TEAL_L = C("#8df2e2")
TEAL_D = C("#1a8c93")
TEAL_DD = C("#15566b")
PURPLE = C("#9a86e0")
PURPLE_L = C("#c9b8ff")
PURPLE_D = C("#6a56c0")
PURPLE_DD = C("#3d2f86")
PINK = C("#f2679f")
PINK_L = C("#ff9cc4")
PINK_D = C("#b83f7c")
PINK_DD = C("#702a63")

FIRE = C("#ffab3d")
FIRE_L = C("#ffd15c")
FIRE_HI = C("#fff0b8")
FIRE_D = C("#e9772e")
FIRE_DD = C("#c0452e")
FIRE_RED = C("#8f2f3f")

ICE_L = C("#c4f0ff")
ICE = C("#7fdcff")
ICE_M = C("#57b9e6")
ICE_D = C("#2f7fc4")
ICE_DD = C("#1e5d9a")
ICE_DDD = C("#16436f")

WOOD_L = C("#e0a363")
WOOD = C("#bd7a4c")
WOOD_D = C("#85503c")
WOOD_DD = C("#4c2e38")

ROCK_HI = C("#b9c8ee")
ROCK_L = C("#8ea4d8")
ROCK = C("#647ab8")
ROCK_D = C("#42558f")
ROCK_DD = C("#2b386c")

PINE_HI = C("#52b9b0")
PINE_L = C("#2f8f96")
PINE = C("#226f80")
PINE_D = C("#185567")
PINE_DD = C("#113f52")

GOLD = C("#ffc94d")
GOLD_L = C("#ffe38a")
GOLD_D = C("#d98f32")


def diamond_mask(w=64, h=32):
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


class Canvas:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        self.px = self.im.load()

    def get(self, x, y):
        if 0 <= x < self.w and 0 <= y < self.h:
            return self.px[x, y]
        return (0, 0, 0, 0)

    def opaque(self, x, y):
        return self.get(x, y)[3] >= 128

    def set(self, x, y, col):
        if col is None:
            return
        if isinstance(col, str):
            col = C(col)
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[x, y] = col

    def clear(self, x, y):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[x, y] = (0, 0, 0, 0)

    def paint(self, mask, col, cond=None):
        for (x, y) in mask:
            if cond is not None and not cond(x, y):
                continue
            c = col(x, y) if callable(col) else col
            if c is not None:
                self.set(x, y, c)

    def ellipse_mask(self, cx, cy, rx, ry, cond=None):
        res = set()
        for y in range(max(0, int(cy - ry - 1)), min(self.h, int(cy + ry + 2))):
            dy = (y + 0.5 - cy) / ry
            for x in range(max(0, int(cx - rx - 1)), min(self.w, int(cx + rx + 2))):
                dx = (x + 0.5 - cx) / rx
                if dx * dx + dy * dy <= 1.0 and (cond is None or cond(x, y)):
                    res.add((x, y))
        return res

    def poly_mask(self, pts):
        res = set()
        n = len(pts)
        ys = [p[1] for p in pts]
        for y in range(max(0, int(math.floor(min(ys)))), min(self.h, int(math.ceil(max(ys))) + 1)):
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
                for x in range(max(0, int(math.ceil(xa - 0.5))), min(self.w - 1, int(math.floor(xb - 0.5))) + 1):
                    res.add((x, y))
        return res

    def rect_mask(self, x0, y0, x1, y1):
        return {(x, y) for y in range(max(0, y0), min(self.h, y1 + 1)) for x in range(max(0, x0), min(self.w, x1 + 1))}

    def outline(self, col=INK, diag=False):
        nbs = [(1, 0), (-1, 0), (0, 1), (0, -1)]
        if diag:
            nbs += [(1, 1), (-1, 1), (1, -1), (-1, -1)]
        todo = []
        for y in range(self.h):
            for x in range(self.w):
                if self.opaque(x, y):
                    continue
                if any(self.opaque(x + dx, y + dy) for dx, dy in nbs):
                    todo.append((x, y))
        for (x, y) in todo:
            self.set(x, y, col)
        return self

    def outline_under(self, col=INK):
        """outline only beneath/outside silhouette without overwriting interior"""
        self.outline(col)
        return self

    def save(self, name):
        p = ASSETS / name
        self.im.save(p)
        return p


# ===========================================================================
# TILES 64x32
# ===========================================================================
def make_snow_tile(variant):
    """Seamless Fable blue-hour snow blanket: soft drift patches kept inside each diamond."""
    c = Canvas(64, 32)
    B, L, Hh, Sh = SNOW_BASE, SNOW_LIGHT, SNOW_HI, SNOW_SHADE
    for (x, y) in TILE_MASK:
        f = tile_f(x, y)
        col = B
        if variant == 0:
            xe, ye = x + 0.5 - 31.0, y + 0.5 - (15.6 + 0.17 * (x - 31))
            t = ((xe / 19.0) ** 2 + (ye / 3.4) ** 2) ** 0.5
            if f < 0.68 and t <= 1.0:
                col = L if ye < 0 else Sh
                if ye < -1.4 and t < 0.7:
                    col = Hh
        elif variant == 1:
            xe, ye = x + 0.5 - 33.0, y + 0.5 - (18.4 - 0.16 * (x - 33))
            t = ((xe / 18.5) ** 2 + (ye / 3.2) ** 2) ** 0.5
            if f < 0.68 and t <= 1.0:
                col = L if ye < 0 else Sh
        elif variant == 2:
            if f < 0.68 and y + 0.5 < 12.0 + 0.1 * (x - 32):
                col = L
                if y + 0.5 < 8.5 + 0.05 * (x - 32):
                    col = Hh
            if ((x + 0.5 - 21) / 10) ** 2 + ((y + 0.5 - 20) / 2.6) ** 2 <= 1 and f < 0.66:
                col = Sh
        else:
            xe, ye = x + 0.5 - 33.0, y + 0.5 - 16.0
            if f < 0.68 and abs(ye - 1.4 * math.sin(xe / 7.5)) < 1.8 and abs(xe) < 17:
                col = L if ye < 0 else Sh
        c.set(x, y, col)
    sx, sy = {
        0: (17, 11),
        1: (24, 20),
        2: (14, 17),
        3: (27, 9),
    }[variant]
    for dx, dy, col in [(0, 0, W_HI), (-1, 0, Hh), (1, 0, Hh), (0, -1, Hh), (0, 1, Hh)]:
        if (sx + dx, sy + dy) in TILE_MASK and tile_f(sx + dx, sy + dy) < 0.72:
            c.set(sx + dx, sy + dy, col)
    return c


def make_ice_tile(variant):
    c = Canvas(64, 32)
    for (x, y) in TILE_MASK:
        f = tile_f(x, y)
        col = ICE_M
        if f < 0.55:
            col = ICE
        if f < 0.22:
            col = ICE_L
        if f > 0.68:
            col = ICE_D
        if f > 0.88:
            col = ICE_DD
        # bold bevel: light upper-left rim, deep lower-right rim
        if (x + 0.5) + 2 * (y + 0.5) < 50 and f < 0.78:
            col = ICE_L if f < 0.58 else ICE
        if (x + 0.5) + 2 * (y + 0.5) > 105 and f > 0.55:
            col = ICE_D if f < 0.8 else ICE_DD
        c.set(x, y, col)
    if variant == 0:
        # broad Y-shaped crack
        for (x, y) in [(33, 6), (32, 7), (32, 8), (31, 9), (31, 10), (30, 11), (30, 12),
                       (29, 13), (28, 14), (28, 15), (27, 16), (27, 17), (26, 18), (26, 19),
                       (24, 16), (25, 15), (23, 17), (22, 18), (22, 19),
                       (30, 13), (31, 14), (32, 15), (33, 16), (34, 17), (35, 18), (36, 19)]:
            if (x, y) in TILE_MASK:
                c.set(x, y, ICE_DD)
                if (x + 1, y) in TILE_MASK:
                    c.set(x + 1, y, ICE_L)
        # glint
        for dx, dy, col in [(18, 9, W_HI), (17, 9, ICE_L), (19, 9, ICE_L), (18, 8, ICE_L), (18, 10, ICE_L)]:
            c.set(dx, dy, col)
    else:
        for (x, y) in [(20, 12), (21, 11), (22, 10), (23, 9), (24, 9), (25, 8), (26, 7), (27, 7), (28, 6),
                       (23, 10), (22, 11), (21, 12), (20, 13), (19, 14), (18, 15),
                       (40, 16), (41, 17), (42, 18), (43, 19), (44, 20), (45, 21), (46, 22),
                       (43, 18), (42, 17), (41, 16)]:
            if (x, y) in TILE_MASK:
                c.set(x, y, ICE_DD)
                if (x, y - 1) in TILE_MASK and c.get(x, y - 1)[:3] != ICE_DD[:3]:
                    c.set(x, y - 1, ICE_L)
        for dx, dy, col in [(43, 9, W_HI), (42, 9, ICE_L), (44, 9, ICE_L), (43, 8, ICE_L), (43, 10, ICE_L)]:
            c.set(dx, dy, col)
    return c


# ===========================================================================
# PROPS
# ===========================================================================
def make_igloo():
    Wc, Hc = 112, 96
    c = Canvas(Wc, Hc)
    cx = 56
    # dome silhouette
    dome = set()
    for y in range(8, 78):
        t = (y + 0.5 - 74.0) / 56.0
        if abs(t) > 1:
            continue
        half = 46.0 * math.sqrt(max(0.0, 1.0 - t * t))
        for x in range(int(cx - half), int(cx + half) + 1):
            if abs(x + 0.5 - cx) <= half:
                dome.add((x, y))
    # snow skirt at the base
    skirt = c.ellipse_mask(cx, 79, 50, 8)
    dome |= {(x, y) for (x, y) in skirt if y <= 84}
    # fill snow with chunky shading
    def dome_col(x, y):
        v = (x + 0.5 - cx) / 46.0 + (y + 0.5 - 74.0) / 56.0
        col = W
        if v > 0.42 or y > 68:
            col = S
        if v > 0.74 or y > 78:
            col = S_MID
        if y > 82:
            col = S_DEEP
        if y < 24 and abs(x + 0.5 - cx) < 26:
            col = W_HI
        if v < -0.55:
            col = W_HI
        return col

    c.paint(dome, dome_col)
    # aurora bounce on the upper-left dome (chunky 2px clusters)
    for (x, y, col) in [(26, 30, SNOW_HI), (25, 31, SNOW_HI), (27, 31, SNOW_HI), (26, 32, SNOW_HI),
                        (21, 38, S_MID), (20, 39, S_MID), (22, 39, S_MID), (21, 40, S_MID),
                        (33, 22, W_HI), (34, 22, W_HI), (33, 23, W_HI)]:
        if (x, y) in dome:
            c.set(x, y, col)
    # brick grooves: three curved courses + staggered seams
    groove = S
    groove_d = S_MID
    for row_y in (28, 45, 62):
        for x in range(8, 105):
            # arch slightly upward at centre
            yy = row_y - int(round(3.0 * (1 - ((x - cx) / 48.0) ** 2)))
            if (x, yy) in dome and (x, yy) not in skirt:
                c.set(x, yy, groove if x < cx else groove_d)
    # vertical seams per course
    seams = [(30, 15, 27), (42, 14, 27), (56, 12, 27), (70, 14, 27), (82, 15, 27),
             (36, 29, 44), (50, 29, 44), (63, 29, 44), (76, 29, 44),
             (45, 47, 61), (56, 46, 61), (67, 47, 61)]
    for sx, y0, y1 in seams:
        for y in range(y0, y1 + 1):
            if (sx, y) in dome:
                c.set(sx, y, groove if sx < cx else groove_d)
    # doorway: arch cut with snow-white frame, deep indigo interior, warm glow
    door_x0, door_x1 = 43, 68
    door_top = 46
    opening = set()
    for y in range(door_top, 84):
        if y < door_top + 10:
            # rounded arch
            t = (door_top + 10 - y) / 10.0
            half = 13.0 * math.sqrt(max(0.0, 1.0 - t * t))
            for x in range(int(cx - half), int(cx + half) + 1):
                opening.add((x, y))
        else:
            for x in range(door_x0, door_x1 + 1):
                opening.add((x, y))
    # snow-block frame around arch
    frame = set()
    for (x, y) in opening:
        for dx in (-2, -1, 1, 2, 0):
            for dy in (-2, -1, 1, 2, 0):
                if (x + dx, y + dy) not in opening:
                    frame.add((x + dx, y + dy))
    c.paint(frame, lambda x, y: W_HI if x < cx - 3 else (S if x < cx + 6 else S_MID))
    # frame brick joints
    for (x, y) in list(frame):
        if y in (door_top - 4, 61, 73) and (x + y) % 7 == 0:
            c.set(x, y, S_MID if x > cx else S)
    # make sure opening is clean interior
    for (x, y) in opening:
        col = NIGHT_D
        if y > 58:
            col = NIGHT
        if y > 68 and abs(x - cx) < 12:
            col = INDIGO
        if y > 72 and abs(x - cx) < 9:
            col = FIRE_RED
        if y > 75 and abs(x - cx) < 7:
            col = FIRE_DD
        if y > 77 and abs(x - cx) < 5:
            col = FIRE_D
        if y > 79 and abs(x - (cx - 1)) < 3:
            col = FIRE
        if y >= 81 and abs(x - (cx - 1)) < 2:
            col = FIRE_L
        c.set(x, y, col)
    # inner tiny flame
    for (x, y, col) in [(55, 82, FIRE_HI), (56, 82, FIRE_L), (54, 81, FIRE_L), (55, 81, FIRE_HI), (56, 81, FIRE), (57, 81, FIRE),
                        (55, 80, FIRE), (56, 80, FIRE_D)]:
        c.set(x, y, col)
    # icicles on doorway arch frame
    for (x, y, col) in [(42, 54, ICE_L), (43, 55, ICE), (44, 55, ICE_L), (67, 55, ICE_L), (68, 56, ICE), (69, 56, ICE_L)]:
        c.set(x, y, col)
    # snow sparkles on dome
    for (x, y, big) in [(34, 17, 1), (76, 37, 0), (23, 55, 0), (84, 66, 1)]:
        pts = [(0, 0, W_HI), (-1, 0, W_HI), (1, 0, W_HI), (0, -1, W_HI), (0, 1, W_HI)]
        if big:
            pts += [(-2, 0, SNOW_HI), (2, 0, SNOW_HI), (0, -2, SNOW_HI), (0, 2, SNOW_HI)]
        for dx, dy, col in pts:
            if (x + dx, y + dy) in dome:
                c.set(x + dx, y + dy, col)
    c.outline(INK)
    return c


def make_campfire():
    c = Canvas(40, 48)
    # base shadow / stone ring
    for (x, y, col) in [(8, 40, ROCK), (9, 41, ROCK), (10, 41, ROCK_L), (28, 41, ROCK_D), (29, 41, ROCK), (30, 40, ROCK_D)]:
        c.set(x, y, col)
    # logs (two crossed chunky logs)
    log1 = c.poly_mask([(6, 39), (30, 33), (31, 37), (8, 44)])
    log2 = c.poly_mask([(32, 39), (9, 33), (8, 37), (30, 44)])
    c.paint(log1, lambda x, y: WOOD_L if y < 37 else WOOD)
    c.paint(log2, lambda x, y: WOOD if y < 38 else WOOD_D)
    # end caps
    for (x, y, col) in [(6, 40, WOOD_L), (7, 40, WOOD_L), (6, 41, WOOD), (7, 41, WOOD), (32, 40, WOOD_D), (33, 40, WOOD), (32, 41, WOOD_D)]:
        c.set(x, y, col)
    # flame silhouette (outer)
    flame = set()
    for y in range(8, 39):
        # teardrop shape with wavy tip
        t = (y - 8) / 31.0
        if t < 0.22:
            half = 1.0 + 1.2 * (t / 0.22)
        else:
            half = 2.2 + 8.0 * math.sin(((t - 0.22) / 0.78) * math.pi * 0.92) ** 0.8
        off = 1.5 * math.sin((y - 8) / 6.0) if y < 26 else 0.0
        for x in range(int(round(20 + off - half)), int(round(20 + off + half)) + 1):
            flame.add((x, y))
    # flame holes / fork tip
    flame -= {(x, y) for (x, y) in flame if y in (13, 14, 15) and x > 21}
    c.paint(flame, FIRE_D)
    # inner flame
    inner = set()
    for y in range(16, 38):
        t = (y - 16) / 22.0
        half = 2.0 + 5.4 * math.sin(t * math.pi * 0.9) ** 0.85
        off = -0.8 * math.sin((y - 16) / 4.2)
        for x in range(int(round(20 + off - half)), int(round(20 + off + half)) + 1):
            inner.add((x, y))
    for (x, y) in inner:
        col = FIRE
        if x < 20:
            col = FIRE_L
        if y > 33:
            col = FIRE_D
        c.set(x, y, col)
    # hot core
    core = set()
    for y in range(23, 38):
        t = (y - 23) / 14.0
        half = 1.2 + 3.2 * math.sin(t * math.pi * 0.9) ** 0.9
        for x in range(int(round(19.5 - half)), int(round(19.5 + half)) + 1):
            core.add((x, y))
    for (x, y) in core:
        col = FIRE_L if x < 20 else FIRE
        if y > 33:
            col = FIRE
        c.set(x, y, col)
    for (x, y, col) in [(19, 30, FIRE_HI), (20, 30, FIRE_HI), (19, 31, FIRE_HI), (20, 31, FIRE_L), (19, 32, FIRE_L), (20, 32, FIRE_L),
                        (19, 29, FIRE_HI), (20, 29, FIRE_L), (21, 31, FIRE_L), (18, 32, FIRE_L)]:
        c.set(x, y, col)
    # little detached embers
    for (x, y, col) in [(28, 16, GOLD), (10, 22, FIRE), (30, 26, FIRE_L), (6, 30, FIRE_D), (33, 12, FIRE_L)]:
        c.set(x, y, col)
    # snow pebbles in front of logs
    for (x, y, col) in [(12, 44, W), (13, 44, W_HI), (14, 45, S), (26, 45, W), (27, 44, W_HI), (25, 44, S),
                        (18, 45, W), (19, 46, S), (20, 45, W_HI), (21, 46, S), (22, 45, W)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_pine():
    Wc, Hc = 48, 80
    c = Canvas(Wc, Hc)
    cx = 24
    # trunk
    trunk = c.rect_mask(20, 60, 27, 75)
    c.paint(trunk, lambda x, y: WOOD_L if x < 23 else (WOOD if x < 26 else WOOD_D))
    c.set(21, 71, WOOD_D)
    c.set(22, 72, WOOD_D)
    # tiers from bottom to top
    tiers = [(66, 14, 21), (54, 13, 18), (42, 12, 15), (30, 11, 12), (18, 10, 9)]
    for (base_y, half, top_y) in tiers:
        pts = [(cx, top_y), (cx + half, base_y), (cx + half * 0.55, base_y - 2), (cx + half * 0.7, base_y - 1),
               (cx, base_y + 2), (cx - half * 0.7, base_y - 1), (cx - half * 0.55, base_y - 2), (cx - half, base_y)]
        m = c.poly_mask(pts)
        def shade(x, y, base_y=base_y):
            if x < cx - half * 0.25 and y < base_y - 4:
                return PINE_HI if y < base_y - 9 else PINE_L
            if x > cx + half * 0.25 or y > base_y - 2:
                return PINE_D if x < cx + half * 0.6 else PINE_DD
            return PINE
        c.paint(m, shade)
        # snow caps on the upper shoulders
        snow_rows = []
        for x in range(cx - half + 2, cx + half - 1):
            # snow lump on left and right boughs
            if abs(x - (cx - half * 0.55)) < half * 0.35:
                yy = top_y + int((base_y - top_y) * (abs(x - cx) / half))
                for dy in range(0, 3):
                    if (x, yy + dy) in m:
                        c.set(x, yy + dy, W if x < cx else S)
                        if dy == 0 and x < cx:
                            c.set(x, yy, W_HI)
            if abs(x - (cx + half * 0.55)) < half * 0.28:
                yy = top_y + int((base_y - top_y) * (abs(x - cx) / half))
                for dy in range(0, 2):
                    if (x, yy + dy) in m:
                        c.set(x, yy + dy, S if x > cx else W)
        c.outline_tier = None
    # outline whole tree (boughs + trunk) and draw separator lines between tiers
    # store mask of all boughs
    # redo ink outline only on silhouette
    c.outline(INK)
    # dark under-bough separations and snow sparkle
    for (x, y, col) in [(17, 16, W_HI), (18, 19, W_HI), (31, 28, W_HI), (15, 40, W_HI), (33, 43, S_MID), (11, 54, W_HI), (35, 58, S)]:
        c.set(x, y, col)
    return c


def make_rock():
    c = Canvas(40, 28)
    big = c.poly_mask([(5, 23), (7, 14), (13, 7), (22, 5), (31, 9), (36, 17), (34, 24), (26, 26), (10, 26)])
    small = c.poly_mask([(2, 25), (4, 20), (9, 18), (13, 22), (11, 26), (4, 26)])
    c.paint(small, lambda x, y: ROCK_L if y < 21 else ROCK_D)
    def rock_col(x, y):
        if x < 20 and y < 13:
            return ROCK_HI
        if x < 27 and y < 20:
            return ROCK_L
        if x > 29 or y > 22:
            return ROCK_D
        return ROCK
    c.paint(big, rock_col)
    # facet splits
    for (x, y) in [(14, 10), (15, 11), (16, 12), (17, 13), (18, 14), (24, 12), (25, 13), (26, 14), (27, 15), (20, 19), (21, 20), (22, 21)]:
        c.set(x, y, ROCK_D if x > 21 else ROCK)
    # snow cap
    cap = {(x, y) for (x, y) in big | small if y < 11 + (1 if x > 18 else 0) + (2 if x > 27 else 0)}
    c.paint(cap, lambda x, y: W_HI if x < 15 else W)
    for (x, y) in list(cap):
        if y > 8 and x > 12:
            c.set(x, y, S)
    for (x, y, col) in [(25, 8, W_HI), (26, 8, W_HI), (25, 9, W), (11, 8, W_HI)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_chest():
    c = Canvas(36, 32)
    # body
    body = c.rect_mask(4, 14, 31, 27)
    body -= {(4, 14), (31, 14), (4, 27), (31, 27)}
    c.paint(body, lambda x, y: WOOD_L if y < 18 else (WOOD if y < 24 else WOOD_D))
    # lid
    lid = c.poly_mask([(5, 6), (30, 6), (32, 9), (32, 15), (3, 15), (3, 9)])
    c.paint(lid, lambda x, y: WOOD_L if y < 10 else WOOD)
    # snow on lid
    snow = c.poly_mask([(7, 4), (28, 4), (30, 6), (28, 8), (22, 7), (17, 9), (12, 7), (8, 8), (5, 6)])
    c.paint(snow, lambda x, y: W_HI if y < 6 else W)
    # metal bands teal
    for y in range(15, 28):
        c.set(10, y, TEAL if y < 22 else TEAL_D)
        c.set(25, y, TEAL if y < 22 else TEAL_D)
        c.set(11, y, TEAL_D if y > 20 else TEAL_L)
        c.set(26, y, TEAL_DD if y > 20 else TEAL_D)
    # lid rim
    for x in range(4, 32):
        c.set(x, 15, WOOD_DD if x % 2 else WOOD_D)
    # lock plate
    gold = c.rect_mask(15, 15, 20, 22)
    c.paint(gold, lambda x, y: GOLD_L if x < 17 and y < 18 else (GOLD if y < 20 else GOLD_D))
    c.set(17, 18, NIGHT_D)
    c.set(18, 18, NIGHT_D)
    c.set(17, 19, INK)
    c.set(18, 19, NIGHT_D)
    # corner studs
    for (x, y, col) in [(4, 12, GOLD), (31, 12, GOLD_D), (4, 25, GOLD_D), (31, 25, GOLD_D)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_shelter():
    Wc, Hc = 96, 78
    c = Canvas(Wc, Hc)
    # snow mound / windbreak cave
    mound = set()
    for y in range(10, 72):
        t = (y - 60) / 52.0
        if abs(t) > 1:
            continue
        half = 42.0 * math.sqrt(max(0.0, 1.0 - t * t))
        for x in range(int(48 - half), int(48 + half) + 1):
            if abs(x + 0.5 - 48) <= half:
                mound.add((x, y))
    base = c.ellipse_mask(48, 67, 46, 9)
    mound |= {(x, y) for (x, y) in base if y <= 73}
    def mcol(x, y):
        v = (x + 0.5 - 48) / 42.0 + (y + 0.5 - 60) / 52.0
        col = W
        if v > 0.35 or y > 62:
            col = S
        if v > 0.7 or y > 70:
            col = S_MID
        if y < 22 and x < 48:
            col = W_HI
        if 54 < x < 66 and y < 40:
            col = SNOW_LIGHT
        return col
    c.paint(mound, mcol)
    # snow drift strata / big soft ridge on left
    for (x, y, col) in [(20, 44, W_HI), (21, 44, W_HI), (22, 45, W_HI), (21, 45, W_HI), (19, 45, W_HI),
                        (67, 52, SNOW_LIGHT), (68, 52, SNOW_LIGHT), (69, 53, SNOW_LIGHT),
                        (30, 60, S), (31, 61, S), (32, 61, S), (72, 64, S_MID), (73, 64, S_MID)]:
        if (x, y) in mound:
            c.set(x, y, col)
    # wooden lintel + posts
    for x in range(30, 66):
        for y in (48, 49, 50):
            col = WOOD_L if y == 48 else (WOOD if y == 49 else WOOD_D)
            c.set(x, y, col)
    for y in range(48, 65):
        for x in (30, 31, 32):
            c.set(x, y, WOOD_L if x == 30 else (WOOD if x == 31 else WOOD_D))
        for x in (64, 65, 66):
            c.set(x, y, WOOD if x == 64 else (WOOD_D if x == 65 else WOOD_DD))
    # dark mouth with warm glow inside
    mouth = c.ellipse_mask(48, 61, 16, 17)
    mouth = {(x, y) for (x, y) in mouth if y >= 50 and x >= 33 and x <= 63}
    for (x, y) in mouth:
        col = NIGHT_D
        if y > 60:
            col = NIGHT
        if y > 65 and abs(x - 48) < 12:
            col = FIRE_RED
        if y > 67 and abs(x - 48) < 9:
            col = FIRE_DD
        if y > 69 and abs(x - 48) < 6:
            col = FIRE_D
        if y > 71 and abs(x - 48) < 4:
            col = FIRE
        if y > 73 and abs(x - 48) < 2:
            col = FIRE_L
        c.set(x, y, col)
    # tiny fire logs inside
    for x in range(43, 54):
        c.set(x, 72, WOOD_D if x % 3 else WOOD)
    for (x, y, col) in [(47, 70, FIRE_HI), (48, 70, FIRE_HI), (47, 71, FIRE_L), (48, 71, FIRE_L), (49, 71, FIRE), (46, 71, FIRE)]:
        c.set(x, y, col)
    # icicles hanging from lintel
    for (x, y, col) in [(34, 51, ICE_L), (35, 52, ICE), (36, 52, ICE_L), (41, 51, ICE_L), (42, 52, ICE), (57, 51, ICE_L), (58, 52, ICE), (62, 51, ICE_L), (63, 52, ICE)]:
        c.set(x, y, col)
    # pennant on top of the mound? small teal flag on a twig for readability
    for y in range(12, 44):
        c.set(68, y, WOOD_D if y > 20 else WOOD)
    flag = c.poly_mask([(68, 14), (82, 18), (68, 24)])
    c.paint(flag, lambda x, y: TEAL_L if y < 18 else TEAL)
    c.set(69, 17, TEAL_D)
    c.set(70, 16, TEAL_D)
    c.outline(INK)
    return c


def make_entry_ring():
    c = Canvas(96, 48)
    outer = c.ellipse_mask(48, 24, 44, 20)
    inner = c.ellipse_mask(48, 24, 35, 15)
    ring = outer - inner
    # dashed chunky ring: gaps every ~6 px along x
    for (x, y) in ring:
        seg = (x // 6) % 4
        if seg == 3 and y > 16:
            continue
        col = TEAL
        if y < 20:
            col = TEAL_L
        if y > 30:
            col = TEAL_D
        c.set(x, y, col)
    # darker stepped outer halo (pixel-grid alpha, no blur)
    halo_out = c.ellipse_mask(48, 24, 46, 22) - outer
    # (not saved in ring sprite; glow texture separate)
    # arrow chevrons pointing inwards at front/bottom centre
    for (x, y, col) in [(48, 38, TEAL_L), (49, 39, TEAL_L), (47, 39, TEAL_L), (46, 40, TEAL_L), (50, 40, TEAL_L),
                        (48, 39, TEAL_L), (48, 40, TEAL), (48, 41, TEAL_L), (46, 42, TEAL_L), (50, 42, TEAL_L), (47, 43, TEAL_L), (49, 43, TEAL_L), (48, 44, TEAL_L)]:
        c.set(x, y, col)
    # little corner sparkles
    for (x, y) in [(8, 23), (87, 23)]:
        for dx, dy, col in [(0, 0, TEAL_L), (-1, 0, TEAL), (1, 0, TEAL), (0, -1, TEAL), (0, 1, TEAL)]:
            c.set(x + dx, y + dy, col)
    return c


def make_drift(variant=0):
    c = Canvas(40, 18)
    if variant == 0:
        pts = [(0, 10), (10, 4), (24, 2), (36, 7), (40, 12), (30, 15), (12, 15)]
    else:
        pts = [(2, 12), (12, 6), (28, 5), (37, 9), (38, 13), (24, 15), (8, 15)]
    m = c.poly_mask(pts)
    c.paint(m, lambda x, y: W_HI if y < 8 and x < 26 else (W if y < 12 else S))
    # soft shade base
    for (x, y) in list(m):
        if y >= 13:
            c.set(x, y, S_MID)
    for (x, y, col) in [(12, 6, W_HI), (13, 6, W_HI), (23, 4, W_HI), (18, 9, W_HI)]:
        c.set(x, y, col)
    return c


def make_ice_shard():
    c = Canvas(28, 28)
    base = c.ellipse_mask(14, 23, 12, 4)
    c.paint(base, lambda x, y: W if y < 23 else S)
    shards = [
        ([(13, 4), (19, 21), (14, 24), (9, 21)], 0),
        ([(7, 11), (11, 22), (6, 24), (3, 20)], 1),
        ([(21, 12), (25, 21), (20, 24), (17, 20)], 2),
    ]
    for pts, idx in shards:
        m = c.poly_mask(pts)
        c.paint(m, lambda x, y, idx=idx: ICE_L if x < 12 + idx else (ICE if x < 17 + idx else ICE_D))
        for (x, y) in m:
            if y > 20:
                c.set(x, y, ICE_DD)
    # facet highlight lines
    for (x, y, col) in [(12, 9, ICE_L), (13, 10, W_HI), (12, 10, ICE_L), (12, 11, ICE_L), (13, 12, ICE_L), (13, 13, ICE_L),
                        (6, 15, ICE_L), (6, 16, ICE_L), (21, 16, ICE_L), (21, 17, ICE)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_footprints():
    c = Canvas(28, 14)
    # two pairs of simple 3x2 oval marks in shadow blue
    for (cx, cy) in [(5, 5), (11, 8), (17, 4), (23, 7)]:
        for dx, dy in [(-1, 0), (0, 0), (1, 0), (0, 1), (-1, 1), (1, 1)]:
            c.set(cx + dx, cy + dy, SNOW_SHADOW if False else SNOW_DEEP)
        c.set(cx, cy - 1, SNOW_GHOST)
    return c


def make_glow_warm():
    c = Canvas(160, 96)
    # stepped concentric light pool, hard pixel stairs, alpha only (no blur)
    for ry, rx, a in [(46, 78, 28), (38, 64, 36), (28, 48, 46), (18, 32, 60)]:
        m = c.ellipse_mask(80, 48, rx, ry)
        for (x, y) in m:
            if c.get(x, y)[3] == 0:
                c.set(x, y, (255, 171, 61, a))
    return c


def make_glow_cool():
    c = Canvas(96, 64)
    for ry, rx, a in [(30, 46, 18), (22, 34, 26), (14, 22, 34)]:
        m = c.ellipse_mask(48, 32, rx, ry)
        for (x, y) in m:
            if c.get(x, y)[3] == 0:
                c.set(x, y, (127, 220, 255, a))
    return c


def make_shadow():
    c = Canvas(32, 12)
    for (x, y) in c.ellipse_mask(16, 6, 15, 5):
        c.set(x, y, (20, 25, 60, 70))
    return c


def build_world_assets():
    out = {}
    for i in range(4):
        out[f"tile_snow_{i}"] = make_snow_tile(i)
    for i in range(2):
        out[f"tile_ice_{i}"] = make_ice_tile(i)
    out["igloo"] = make_igloo()
    out["campfire"] = make_campfire()
    out["pine"] = make_pine()
    out["rock"] = make_rock()
    out["chest"] = make_chest()
    out["shelter"] = make_shelter()
    out["entry_ring"] = make_entry_ring()
    out["drift_0"] = make_drift(0)
    out["drift_1"] = make_drift(1)
    out["ice_shard"] = make_ice_shard()
    out["footprints"] = make_footprints()
    out["glow_warm"] = make_glow_warm()
    out["glow_cool"] = make_glow_cool()
    out["shadow"] = make_shadow()
    for name, c in out.items():
        c.save(name + ".png")
    return out
