#!/usr/bin/env python3
"""Deterministic pixel-art generator for the Project Icicle Break penguin sprites.

Writes every manifest entry in group "penguin" and "gear" (src/render/assetManifest.ts):
  * 13 penguin frames (72x84 RGBA, anchor 0.5 / 0.94 -> ground pivot pixel (36, 79))
  * 18 gear overlays   (72x84 RGBA, same anchor, designed on the idle base)
and a review contact sheet at tools/art/preview/penguins_contact.png.

Everything is hand-authored pixel plotting (crisp 1-3 px clusters, no anti-aliasing or
smoothing). Output is fully deterministic: run `python tools/art/penguins.py`.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
SPRITE_DIR = ROOT / "public" / "sprites" / "penguin"
PREVIEW_DIR = ROOT / "tools" / "art" / "preview"
PREVIEW_PATH = PREVIEW_DIR / "penguins_contact.png"

W, H = 72, 84

# ---------------------------------------------------------------------------
# Palette (Blue-hour aurora, src/styles/tokens.css + docs/spec.md §8)
# ---------------------------------------------------------------------------
INK = "#060a1c"
INK_SOFT = "#0b1230"
NIGHT_900 = "#060a1c"
NIGHT_800 = "#0b1230"
NIGHT_700 = "#0d1330"
NIGHT_600 = "#141d47"
NIGHT_500 = "#18224f"
NIGHT_400 = "#1d2a5c"
NIGHT_300 = "#27356b"
SNOW = "#c7d6f5"
SNOW_BRIGHT = "#eaf3ff"
SNOW_MUTED = "#8ea6dc"
TEAL = "#4be0c0"
TEAL_DARK = "#1f9a99"
TEAL_DEEP = "#12686c"
VIOLET = "#9b6bff"
PINK = "#ff7ad9"
FIRE = "#ffb347"
FIRE_DEEP = "#ff7a2f"
GLOW = "#ffe08a"
ICE = "#7fd8ff"

WHITE = "#f6faff"

WARM = {
    "outline": INK,
    "body": "#1c2a5e",
    "body_hi": "#2b3d80",
    "body_sh": "#131c47",
    "body_deep": "#0f173c",
    "rim": "#3b55a6",
    "glint": "#8fa9e8",
    "flipper": "#1f2e66",
    "flipper_hi": "#3a529e",
    "flipper_sh": "#141d47",
    "flipper_glint": "#7f9be0",
    "belly": "#e9f2fe",
    "belly_hi": "#fbfdff",
    "belly_sh1": "#c9daf6",
    "belly_sh2": "#a3bce8",
    "belly_border": "#7d95cf",
    "blush": "#ff7ad9",
    "blush_hi": "#ffa6e6",
    "beak": FIRE,
    "beak_hi": "#ffe08a",
    "beak_sh": FIRE_DEEP,
    "foot": FIRE,
    "foot_hi": "#ffd27a",
    "foot_sh": FIRE_DEEP,
    "foot_deep": "#c2541c",
    "iris": "#1a2a63",
    "eye_sh": "#0f1840",
    "eye_glint": ICE,
}

COLD = {
    "outline": "#050b22",
    "body": "#24407e",
    "body_hi": "#3a63b0",
    "body_sh": "#18305f",
    "body_deep": "#142650",
    "rim": "#6fb2ec",
    "glint": "#d3f2ff",
    "flipper": "#27467f",
    "flipper_hi": "#5f9fdd",
    "flipper_sh": "#1a3364",
    "flipper_glint": "#c9eeff",
    "belly": "#c6e0fb",
    "belly_hi": "#e8f6ff",
    "belly_sh1": "#9bc7f3",
    "belly_sh2": "#73a8e4",
    "belly_border": "#4a7cc2",
    "blush": "#ff8fdc",
    "blush_hi": "#ffc2ef",
    "beak": "#ffb347",
    "beak_hi": "#ffe08a",
    "beak_sh": FIRE_DEEP,
    "foot": "#ffb347",
    "foot_hi": "#ffd27a",
    "foot_sh": FIRE_DEEP,
    "foot_deep": "#c2541c",
    "iris": "#1f3a7c",
    "eye_sh": "#132a5c",
    "eye_glint": "#c9f2ff",
}

# ---------------------------------------------------------------------------
# Low-level pixel helpers (all integer / set based, no anti-aliasing)
# ---------------------------------------------------------------------------


def hx(c: str, a: int = 255):
    c = c.lstrip("#")
    return (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16), a)


def mix(c1: str, c2: str, t: float) -> str:
    a = hx(c1)
    b = hx(c2)
    r = [round(a[i] + (b[i] - a[i]) * t) for i in range(3)]
    return "#{:02x}{:02x}{:02x}".format(*r)


class Canvas:
    def __init__(self):
        self.img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        self.px_map = self.img.load()

    # -- plotting --
    def px(self, x: int, y: int, color: str, a: int = 255):
        if 0 <= x < W and 0 <= y < H:
            self.px_map[x, y] = hx(color, a)

    def get(self, x: int, y: int):
        if 0 <= x < W and 0 <= y < H:
            return self.px_map[x, y]
        return (0, 0, 0, 0)

    def erase(self, x: int, y: int):
        self.px(x, y, "#000000", 0)

    def paint(self, mask, color, a: int = 255):
        if isinstance(color, str):
            col = hx(color, a)
            for x, y in mask:
                if 0 <= x < W and 0 <= y < H:
                    self.px_map[x, y] = col
        else:
            for x, y in mask:
                if 0 <= x < W and 0 <= y < H:
                    self.px_map[x, y] = color

    def fill(self, mask, fn):
        """Fill every pixel of mask with fn(x, y) -> hex color or None (skip/erase)."""
        if isinstance(fn, str):
            self.paint(mask, fn)
            return
        for x, y in sorted(mask):
            c = fn(x, y)
            if c is None:
                continue
            if 0 <= x < W and 0 <= y < H:
                self.px_map[x, y] = hx(c)

    def rect(self, x0: int, y0: int, x1: int, y1: int, color: str):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.px(x, y, color)

    def line(self, x0: int, y0: int, x1: int, y1: int, color: str):
        dx, dy = abs(x1 - x0), abs(y1 - y0)
        sx = 1 if x0 < x1 else -1
        sy = 1 if y0 < y1 else -1
        err = dx - dy
        while True:
            self.px(x0, y0, color)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 > -dy:
                err -= dy
                x0 += sx
            if e2 < dx:
                err += dx
                y0 += sy

    def paste(self, other: "Canvas", clip=None, dx: int = 0, dy: int = 0):
        for y in range(H):
            for x in range(W):
                if clip is not None and (x, y) not in clip:
                    continue
                r, g, b, a = other.px_map[x, y]
                if a == 0:
                    continue
                tx, ty = x + dx, y + dy
                if 0 <= tx < W and 0 <= ty < H:
                    self.px_map[tx, ty] = (r, g, b, a)

    def over(self, other: "Canvas"):
        self.img.alpha_composite(other.img)
        self.px_map = self.img.load()

    def copy(self) -> "Canvas":
        c = Canvas()
        c.img = self.img.copy()
        c.px_map = c.img.load()
        return c


# -- mask primitives (sets of (x, y) tuples) ---------------------------------


def shift(m, dx: int, dy: int):
    return {(x + dx, y + dy) for x, y in m}


def flipx(m):
    """Mirror about the sprite centre column x = 36."""
    return {(72 - x, y) for x, y in m}


def flipy(m):
    return {(x, 84 - y) for x, y in m}


def both(m):
    return set(m) | flipx(m)


def ellipse(cx: float, cy: float, rx: float, ry: float):
    out = set()
    for y in range(max(0, int(cy - ry) - 1), min(H, int(cy + ry) + 2)):
        for x in range(max(0, int(cx - rx) - 1), min(W, int(cx + rx) + 2)):
            if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0:
                out.add((x, y))
    return out


def circle(cx: float, cy: float, r: float):
    return ellipse(cx, cy, r, r)


def poly(points):
    tmp = Image.new("L", (W, H), 0)
    ImageDraw.Draw(tmp).polygon([(round(x), round(y)) for x, y in points], fill=255)
    return {(x, y) for y in range(H) for x in range(W) if tmp.getpixel((x, y))}


def rows_mask(rows):
    out = set()
    for y, spec in rows.items():
        if isinstance(spec, tuple):
            spans = [spec]
        else:
            spans = spec
        for a, b in spans:
            for x in range(a, b + 1):
                out.add((x, y))
    return out


def _nbrs(diag: bool):
    n = [(-1, 0), (1, 0), (0, -1), (0, 1)]
    if diag:
        n += [(-1, -1), (1, -1), (-1, 1), (1, 1)]
    return n


def dilate(m, n: int = 1, diag: bool = False):
    nb = _nbrs(diag)
    cur = set(m)
    for _ in range(n):
        nxt = set(cur)
        for x, y in cur:
            for dx, dy in nb:
                nxt.add((x + dx, y + dy))
        cur = nxt
    return cur


def erode(m, n: int = 1, diag: bool = False):
    nb = _nbrs(diag)
    cur = set(m)
    for _ in range(n):
        cur = {(x, y) for x, y in cur if all((x + dx, y + dy) in cur for dx, dy in nb)}
    return cur


def ring(m, diag: bool = False):
    return dilate(m, 1, diag) - set(m)


def outlined(cv: Canvas, mask, fill, outline: str = INK, diag: bool = True, outer: int = 1):
    """Paint a 1px outline around mask, then fill mask (color or fn(x, y) -> hex/None)."""
    if outer > 0:
        cv.paint(dilate(mask, outer, diag) - set(mask), outline)
    if callable(fill):
        cv.fill(mask, fill)
    elif fill is not None:
        cv.paint(mask, fill)


def clip(m, x0=None, y0=None, x1=None, y1=None):
    out = set(m)
    if x0 is not None:
        out = {(x, y) for x, y in out if x >= x0}
    if x1 is not None:
        out = {(x, y) for x, y in out if x <= x1}
    if y0 is not None:
        out = {(x, y) for x, y in out if y >= y0}
    if y1 is not None:
        out = {(x, y) for x, y in out if y <= y1}
    return out


def dashes(points, every: int = 3, length: int = 2):
    """Pick short dashes along an ordered list of points (for rim highlights)."""
    out = []
    for i, p in enumerate(points):
        if (i // length) % every == 0:
            out.append(p)
    return out


# ---------------------------------------------------------------------------
# Penguin base (idle geometry, shared by every frame and gear overlay)
# ---------------------------------------------------------------------------
# Body silhouette: symmetric egg about column x = 36. Top row 14, bottom row 72.
# Outline occupies row 13 on top and row 73 at the bottom; feet reach y = 79.

BODY_HW = {
    14: 3, 15: 7, 16: 9, 17: 11, 18: 12, 19: 13, 20: 14, 21: 15, 22: 16, 23: 16,
    24: 17, 25: 17, 26: 18, 27: 18, 28: 18, 29: 19, 30: 19, 31: 19, 32: 20, 33: 20,
    34: 20, 35: 20, 36: 20, 37: 20, 38: 20, 39: 21, 40: 21, 41: 21, 42: 21, 43: 21,
    44: 21, 45: 22, 46: 22, 47: 22, 48: 22, 49: 22, 50: 23, 51: 23, 52: 23, 53: 23,
    54: 23, 55: 23, 56: 23, 57: 23, 58: 23, 59: 23, 60: 23, 61: 23, 62: 23, 63: 23,
    64: 22, 65: 22, 66: 21, 67: 20, 68: 19, 69: 17, 70: 15, 71: 12, 72: 8,
}

BODY = rows_mask({y: (36 - hw, 36 + hw) for y, hw in BODY_HW.items()})

BELLY = clip(ellipse(36, 60, 17.5, 15.0), y0=45, y1=72)

FLIPPER_L = poly([(19, 40), (13, 42), (9, 48), (8, 55), (8, 60), (10, 63), (13, 63), (15, 59), (17, 52), (20, 45)])
FLIPPER_R = flipx(FLIPPER_L)

FOOT_L = rows_mask({
    72: (26, 31),
    73: (23, 33),
    74: (21, 34),
    75: (20, 34),
    76: (20, 34),
    77: (20, 34),
    78: [(20, 23), (25, 29), (31, 34)],
})
FOOT_R = flipx(FOOT_L)

EYE_L = ellipse(27, 38, 3.5, 4.5)
EYE_R = ellipse(45, 38, 3.5, 4.5)

BLUSH_L = {(21, 44), (22, 44), (23, 44),
           (20, 45), (21, 45), (22, 45), (23, 45), (24, 45),
           (21, 46), (22, 46), (23, 46)}
BLUSH_R = flipx(BLUSH_L)

BEAK = rows_mask({42: (35, 37), 43: (34, 38), 44: (33, 39), 45: (34, 38), 46: (35, 37)})


def draw_flipper(cv: Canvas, side: int, dx: int = 0, dy: int = 0, cold: bool = False, frost: bool = False):
    pal = COLD if cold else WARM
    base = FLIPPER_L if side < 0 else FLIPPER_R
    m = shift(base, dx, dy)
    cv.paint(dilate(m, 1, True) - m, pal["outline"])
    cv.paint(m, pal["flipper"])
    inner = m - erode(m, 1, True)
    # outer-edge highlight (both sides catch a little snow light)
    edge_x = 11 + min(dx, 0) if side < 0 else 61 + max(dx, 0)
    for x, y in inner:
        if (side < 0 and x <= edge_x) or (side > 0 and x >= edge_x):
            cv.px(x, y, pal["flipper_hi"])
    # tip shading + rim glint
    tip_pts = sorted([(x, y) for (x, y) in m if (y >= 59 and ((side < 0 and x <= 11) or (side > 0 and x >= 61)))])
    for i, (x, y) in enumerate(tip_pts):
        if i % 3 != 2:
            cv.px(x, y, pal["flipper_glint"] if not cold else "#e8f8ff")
    if frost or cold:
        # snow crust on the shoulder of the flipper
        if side < 0:
            for px_, py_ in [(10, 47), (9, 48), (11, 48), (9, 49), (12, 46)]:
                cv.px(px_ + dx, py_ + dy, SNOW_BRIGHT)
            cv.px(9 + dx, 50 + dy, SNOW)
        else:
            for px_, py_ in [(62, 47), (63, 48), (61, 48), (63, 49), (60, 46)]:
                cv.px(px_ + dx, py_ + dy, SNOW_BRIGHT)
            cv.px(63 + dx, 50 + dy, SNOW)


def draw_foot(cv: Canvas, side: int, dx: int = 0, lift: int = 0, cold: bool = False):
    pal = COLD if cold else WARM
    base = FOOT_L if side < 0 else FOOT_R
    m = shift(base, dx, -lift)
    cv.paint(dilate(m, 1, True) - m, pal["outline"])
    cv.paint(m, pal["foot"])
    for x, y in m:
        yy = y + lift
        if yy >= 77 or (side < 0 and x >= 31) or (side > 0 and x <= 41):
            cv.px(x, y, pal["foot_sh"])
        elif yy <= 74 and ((side < 0 and x <= 29) or (side > 0 and x >= 43)):
            cv.px(x, y, pal["foot_hi"])
    # toe separations and little highlights
    if lift == 0:
        gaps = (24, 30) if side < 0 else (42, 48)
        hi = (22, 27, 32) if side < 0 else (50, 45, 40)
        for gx in gaps:
            if (gx + dx, 77) in m:
                cv.px(gx + dx, 77, pal["foot_deep"])
            if (gx + dx, 76) in m:
                cv.px(gx + dx, 76, pal["foot_sh"])
        for hx_ in hi:
            if (hx_ + dx, 77) in m:
                cv.px(hx_ + dx, 77, pal["foot_hi"])
    else:
        # dark underside when lifted
        ys = max(y for x, y in m)
        for x in range(20, 35):
            if side < 0 and (x, ys) in m:
                cv.px(x, ys, pal["foot_deep"])
            if side > 0 and (72 - x, ys) in m:
                cv.px(72 - x, ys, pal["foot_deep"])


def draw_body(cv: Canvas, dx: int = 0, dy: int = 0, cold: bool = False):
    pal = COLD if cold else WARM
    bm = shift(BODY, dx, dy)
    cv.paint(dilate(bm, 1, True) - bm, pal["outline"])
    cv.paint(bm, pal["body"])

    inner1 = bm - erode(bm, 1, True)
    inner2 = erode(bm, 1, True) - erode(bm, 2, True)
    for x, y in inner1:
        lx, ly = x - dx, y - dy
        if ly < 44 and (lx - 36) * 0.9 + (ly - 40) * 0.75 < 2:
            cv.px(x, y, pal["rim"])
        elif ly >= 66 or lx >= 50:
            cv.px(x, y, pal["body_deep"])
        else:
            cv.px(x, y, pal["body_sh"])
    for x, y in inner2:
        lx, ly = x - dx, y - dy
        if ly < 34 and lx < 40:
            cv.px(x, y, pal["body_hi"])
        elif ly >= 62:
            cv.px(x, y, pal["body_sh"])
    # soft inner glow band on the lit side (upper-left)
    for x, y in erode(bm, 2, True) - erode(bm, 4, True):
        lx, ly = x - dx, y - dy
        if ly < 50 and -0.9 < (lx - 36) < -0.2 and ly > 22 + (lx - 36) * 0.55:
            cv.px(x, y, mix(pal["body"], pal["body_hi"], 0.5))

    # crisp snow rim dashes along the top-left silhouette
    arc = [(30, 15), (27, 16), (26, 17), (24, 18), (23, 19), (22, 20), (21, 21), (20, 22),
           (19, 25), (18, 27), (17, 30), (16, 34), (16, 40), (15, 44)]
    for i, (lx, ly) in enumerate(arc):
        if i in (0, 1, 4, 5, 6, 10, 11, 13):
            cv.px(lx + dx, ly + dy, pal["glint"])

    return bm


def draw_belly(cv: Canvas, bm, dx: int = 0, dy: int = 0, cold: bool = False, frost: bool = False):
    pal = COLD if cold else WARM
    belly = {p for p in shift(BELLY, dx, dy) if p in bm}
    # soft border in the belly palette where the white meets the dark body
    border = (dilate(belly, 1, True) - belly) & bm
    cv.paint(border, pal["belly_border"])
    cv.paint(belly, pal["belly"])
    for x, y in belly:
        lx, ly = x - dx, y - dy
        u = (lx - 35.0) / 17.5
        v = (ly - 59.5) / 15.0
        d = math.sqrt(u * u + v * v)
        if d > 0.91:
            cv.px(x, y, pal["belly_sh2"])
        elif d > 0.76 and (u > -0.05 or v > 0.35):
            cv.px(x, y, pal["belly_sh1"])
        elif ((lx - 31.5) / 8.5) ** 2 + ((ly - 53.0) / 7.5) ** 2 <= 1.0:
            cv.px(x, y, pal["belly_hi"])
    # fluffy chest tufts at the top of the belly
    for tx, ty in [(30, 46), (31, 46), (41, 46), (42, 46), (30, 47), (42, 47)]:
        if (tx + dx, ty + dy) in bm:
            cv.px(tx + dx, ty + dy, pal["belly"])
    # subtle down-feather hatch in shadow
    for tx, ty in [(45, 63), (46, 64), (44, 66), (47, 60), (48, 61), (43, 68)]:
        px_, py_ = tx + dx, ty + dy
        if (px_, py_) in belly:
            cv.px(px_, py_, pal["belly_sh2"])


def draw_blush(cv: Canvas, dx: int = 0, dy: int = 0, cold: bool = False):
    pal = COLD if cold else WARM
    m = shift(BLUSH_L | BLUSH_R, dx, dy)
    body = shift(BODY, dx, dy)
    cv.paint({p for p in m if p in body}, pal["blush"])
    for tx, ty in [(21, 45), (22, 45), (23, 45), (21, 44), (22, 44), (23, 44)]:
        for xx in (tx, 72 - tx):
            p = (xx + dx, ty + dy)
            if p in m and p in body:
                cv.px(p[0], p[1], pal["blush_hi"])
    # soft lower blush pixels so the patch reads round, not rectangular
    for xx in (22, 50):
        p = (xx + dx, 46 + dy)
        if p in m and p in body:
            cv.px(p[0], p[1], pal["blush"])


def draw_beak(cv: Canvas, dx: int = 0, dy: int = 0, cold: bool = False, open_mouth: bool = False):
    pal = COLD if cold else WARM
    m = shift(BEAK, dx, dy)
    if open_mouth:
        m |= {(cx + dx, 47 + dy) for cx in (35, 36, 37)}
        m |= {(cx + dx, 48 + dy) for cx in (36,)}
    cv.paint(dilate(m, 1, True) - m, pal["outline"] if not open_mouth else "#050918")
    for x, y in m:
        lx, ly = x - dx, y - dy
        if open_mouth and ly >= 47:
            cv.px(x, y, "#7d2c33" if ly == 48 else "#5a1c2c")
        elif ly <= 43:
            cv.px(x, y, pal["beak_hi"])
        elif ly == 44:
            cv.px(x, y, pal["beak_hi"] if 35 <= lx <= 37 else pal["beak"])
        elif ly == 45:
            cv.px(x, y, pal["beak_sh"] if 35 <= lx <= 37 else pal["beak"])
        else:
            cv.px(x, y, pal["beak_sh"])
    if open_mouth:
        # cute tiny open mouth line
        for cx in (35, 36, 37):
            cv.px(cx + dx, 47 + dy, "#3d1222")
        cv.px(36 + dx, 48 + dy, "#a13a3a")


def draw_eye(cv: Canvas, side: int, dx: int = 0, dy: int = 0, mode: str = "open", cold: bool = False):
    pal = COLD if cold else WARM
    cx = 27 if side < 0 else 45
    cx += dx
    cy = 38 + dy
    if mode in ("open", "worried", "sparkle"):
        if mode == "worried":
            m = ellipse(cx, cy + 0.5, 3.3, 4.0)
        else:
            m = ellipse(cx, cy, 3.5, 4.5)
        cv.paint(m, pal["outline"])
        inner = erode(m, 1, True)
        for x, y in inner:
            if y >= cy + 1:
                cv.px(x, y, pal["iris"])
            elif y >= cy - 1:
                cv.px(x, y, pal["eye_sh"])
        # big sparkle highlight (2x2) upper-left
        for hx_, hy_ in [(cx - 2, cy - 3), (cx - 1, cy - 3), (cx - 2, cy - 2), (cx - 1, cy - 2)]:
            if (hx_, hy_) in m:
                cv.px(hx_, hy_, WHITE)
        # secondary glint lower-right
        if (cx + 2, cy + 2) in m:
            cv.px(cx + 2, cy + 2, pal["eye_glint"])
        if mode == "sparkle" and (cx - 1, cy + 1) in m:
            cv.px(cx - 1, cy + 1, "#3d62c4")
        if cold:
            # icy lower-lid glint
            if (cx, cy + 3) in m:
                cv.px(cx, cy + 3, "#6fb8f0")
    elif mode == "blink":
        # happy closed arc
        pts = [(cx - 3, cy - 1), (cx - 2, cy), (cx - 1, cy + 1), (cx, cy + 1), (cx + 1, cy + 1), (cx + 2, cy), (cx + 3, cy - 1)]
        for x, y in pts:
            cv.px(x, y, pal["outline"])
        for x, y in [(cx - 1, cy), (cx, cy), (cx + 1, cy)]:
            cv.px(x, y, pal["outline"])
        cv.px(cx - 4, cy - 2, pal["outline"])
        cv.px(cx + 4, cy - 2, pal["outline"])
    elif mode == "squeeze":
        # ">" on the left eye, "<" on the right eye (freezing hard)
        pts = [(cx - 3, cy - 4), (cx - 2, cy - 4), (cx - 1, cy - 3), (cx, cy - 2), (cx + 1, cy - 1),
               (cx + 2, cy), (cx + 1, cy + 1), (cx, cy + 2), (cx - 1, cy + 3), (cx - 2, cy + 4), (cx - 3, cy + 4),
               (cx - 2, cy + 3), (cx - 1, cy + 2), (cx, cy + 1), (cx - 1, cy - 2), (cx - 2, cy - 3),
               (cx - 2, cy - 2), (cx - 1, cy - 1), (cx - 1, cy + 1), (cx - 2, cy + 2), (cx - 2, cy - 1), (cx - 1, cy)]
        if side > 0:
            pts = [(2 * cx - x, y) for x, y in pts]
        for x, y in pts:
            cv.px(x, y, pal["outline"])


def draw_brow(cv: Canvas, side: int, dx: int = 0, dy: int = 0, worried: bool = True, cold: bool = False):
    # Worried brows: inner ends raised. Left brow runs up toward the centre.
    pts = [(24, 32), (25, 31), (26, 31), (27, 30), (28, 30), (29, 31)]
    if side > 0:
        pts = [(72 - x, y) for x, y in pts]
    for x, y in pts:
        cv.px(x + dx, y + dy, INK if not cold else "#050b22")
    # little snow speck resting on the outer brow
    if cold:
        ex = 24 if side < 0 else 48
        cv.px(ex + dx, 31 + dy, SNOW)


def draw_frost_specks(cv: Canvas, dx: int = 0, dy: int = 0, heavy: bool = False):
    """Snow crust / frost specks for the cold frames (head + flippers + feet)."""
    S = SNOW_BRIGHT
    I = "#bfeeff"
    # snow cap clump on top-left of head
    clump = [(27, 16), (28, 16), (29, 16), (26, 17), (27, 17), (28, 17), (29, 17), (25, 18), (26, 18), (30, 16), (24, 19)]
    for x, y in clump:
        cv.px(x + dx, y + dy, S)
    for x, y in [(26, 18), (27, 19), (25, 19)]:
        cv.px(x + dx, y + dy, I)
    # right top snow dusting
    for x, y in [(41, 15), (42, 15), (43, 16), (44, 16), (45, 17), (46, 18)]:
        cv.px(x + dx, y + dy, S)
    cv.px(44 + dx, 17 + dy, I)
    # tiny icicle hanging by the left temple (next to the cheek)
    for x, y, c in [(18, 27, S), (18, 28, S), (19, 28, I), (18, 29, I), (19, 29, ICE)]:
        cv.px(x + dx, y + dy, c)
    # cheeks: frosty freckles on the outer cheek
    for x, y in [(19, 38), (20, 40), (52, 37), (53, 39)]:
        cv.px(x + dx, y + dy, S)
    if heavy:
        # extra crust on the lower belly and shoulders
        for x, y in [(20, 56), (21, 57), (19, 58), (52, 57), (53, 58), (51, 56)]:
            cv.px(x + dx, y + dy, S)
        for x, y in [(25, 70), (26, 71), (46, 71), (47, 70)]:
            cv.px(x + dx, y + dy, I)
            cv.px(x + dx, y - 1 + dy, S)


def render_penguin(
    dx: int = 0,
    dy: int = 0,
    *,
    cold: bool = False,
    eyes: str = "open",
    flippers=((-0, 0), (0, 0)),
    feet=((0, 0), (0, 0)),
    worried_brows: bool = False,
    open_mouth: bool = False,
    frost: bool = False,
    heavy_frost: bool = False,
    heat_breath: bool = False,
) -> Canvas:
    cv = Canvas()
    # back layer: flippers
    draw_flipper(cv, -1, dx + flippers[0][0], dy + flippers[0][1], cold, frost)
    draw_flipper(cv, +1, dx + flippers[1][0], dy + flippers[1][1], cold, frost)
    # feet stay planted near the ground pivot even when the body bobs
    draw_foot(cv, -1, feet[0][0], feet[0][1], cold)
    draw_foot(cv, +1, feet[1][0], feet[1][1], cold)
    # body, belly, face
    bm = draw_body(cv, dx, dy, cold)
    draw_belly(cv, bm, dx, dy, cold, frost)
    draw_blush(cv, dx, dy, cold)
    draw_beak(cv, dx, dy, cold, open_mouth)
    draw_eye(cv, -1, dx, dy, eyes, cold)
    draw_eye(cv, +1, dx, dy, eyes, cold)
    if worried_brows:
        draw_brow(cv, -1, dx, dy, True, cold)
        draw_brow(cv, +1, dx, dy, True, cold)
    if frost or heavy_frost:
        draw_frost_specks(cv, dx, dy, heavy_frost)
    if heat_breath:
        # tiny warm breath puff from the beak
        for x, y, c in [(41, 47, SNOW_BRIGHT), (42, 47, SNOW), (42, 46, SNOW_BRIGHT), (43, 45, SNOW_BRIGHT), (44, 45, SNOW)]:
            cv.px(x + dx, y + dy, c)
    return cv


# ---------------------------------------------------------------------------
# Frame definitions
# ---------------------------------------------------------------------------


def frame_idle_0() -> Canvas:
    return render_penguin()


def frame_idle_1() -> Canvas:
    # blink + flipper sway + a tiny 1px belly breath
    cv = render_penguin(eyes="blink", flippers=((-1, 0), (1, 0)), feet=((0, 0), (0, 0)))
    # breath puff
    for x, y, c in [(43, 47, SNOW_BRIGHT), (44, 47, SNOW), (44, 46, SNOW_BRIGHT), (45, 45, SNOW_BRIGHT)]:
        cv.px(x, y, c)
    return cv


def frame_walk(i: int) -> Canvas:
    if i == 0:
        # contact: leaning left, left foot planted wide, flippers counter-swinging
        return render_penguin(
            dx=-1, dy=0,
            flippers=((-2, 1), (2, -3)),
            feet=((-2, 0), (1, 0)),
        )
    if i == 1:
        # waddle dip: body drops 1px, left foot lifts, flippers swing through
        return render_penguin(
            dx=0, dy=1,
            flippers=((-2, 3), (1, -2)),
            feet=((-2, 3), (0, 0)),
        )
    if i == 2:
        # contact: leaning right
        return render_penguin(
            dx=1, dy=0,
            flippers=((2, -3), (-2, 1)),
            feet=((1, 0), (-2, 0)),
        )
    # waddle dip: right foot lifts
    return render_penguin(
        dx=0, dy=1,
        flippers=((1, -2), (-2, 3)),
        feet=((0, 0), (-2, 3)),
    )


def frame_shiver(i: int) -> Canvas:
    if i == 0:
        # tucked arms, worried eyes, leaning left
        return render_penguin(
            dx=-1, dy=0, eyes="worried", worried_brows=True, open_mouth=True,
            flippers=((3, -3), (-3, -3)),
        )
    return render_penguin(
        dx=1, dy=0, eyes="worried", worried_brows=True, open_mouth=True,
        flippers=((-3, -3), (3, -3)),
    )


def frame_cold(i: int) -> Canvas:
    if i == 0:
        return render_penguin(
            dx=-1, dy=0, cold=True, eyes="squeeze", flippers=((2, -4), (-2, -4)),
            feet=((-1, 0), (1, 0)), frost=True, heavy_frost=True,
        )
    return render_penguin(
        dx=1, dy=1, cold=True, eyes="squeeze", flippers=((-2, -4), (2, -4)),
        feet=((1, 0), (-1, 0)), frost=True, heavy_frost=True,
    )


def frame_downed() -> Canvas:
    cv = Canvas()
    # --- back snow drift ----------------------------------------------------
    back = clip(ellipse(36, 77, 29, 8), y1=79)
    cv.paint(dilate(back, 1, False) - back, "#7d97cf")
    cv.paint(back, SNOW_BRIGHT)
    for x, y in back:
        if y >= 79:
            cv.px(x, y, "#93acdf")
        elif y >= 78 and (x > 42 or x < 20):
            cv.px(x, y, SNOW)
        elif y <= 72 and x < 30:
            cv.px(x, y, "#ffffff" if (x + y) % 3 else SNOW_BRIGHT)

    # --- impact snow puffs flying up (separate from the body) ----------------
    puffs = circle(10, 42, 3.2) | circle(63, 40, 2.8) | circle(67, 36, 1.6) | circle(16, 36, 1.5)
    cv.paint(dilate(puffs, 1, False) - puffs, "#8ea6dc")
    cv.paint(puffs, SNOW_BRIGHT)
    for x, y in puffs:
        if y >= 43 and x < 12:
            cv.px(x, y, SNOW)
    for x, y in [(9, 40), (10, 40), (11, 41), (62, 38), (63, 38), (66, 35)]:
        if (x, y) in puffs:
            cv.px(x, y, "#ffffff")

    # --- slumped body (wide, low egg resting in the drift) -------------------
    body = ellipse(36, 59, 24, 15) | ellipse(36, 62, 23, 12)
    cv.paint(dilate(body, 1, True) - body, INK)
    cv.paint(body, WARM["body"])
    inner1 = body - erode(body, 1, True)
    inner2 = erode(body, 1, True) - erode(body, 2, True)
    for x, y in inner1:
        if y >= 67 or x >= 53:
            cv.px(x, y, WARM["body_deep"])
        elif y <= 54 and x <= 38:
            cv.px(x, y, WARM["rim"])
        else:
            cv.px(x, y, WARM["body_sh"])
    for x, y in inner2:
        if y <= 52 and x <= 40:
            cv.px(x, y, WARM["body_hi"])
        elif y >= 66:
            cv.px(x, y, WARM["body_sh"])
    for x, y in erode(body, 2, True) - erode(body, 4, True):
        if y <= 58 and -0.9 < (x - 36) / 24 < -0.25 and y > 48 + (x - 36) * 0.25:
            cv.px(x, y, mix(WARM["body"], WARM["body_hi"], 0.5))
    for i, (x, y) in enumerate([(18, 54), (17, 55), (16, 56), (15, 58), (14, 60), (13, 63), (13, 66), (13, 69), (14, 71), (15, 72)]):
        if i in (0, 1, 2, 4, 6, 8) and (x, y) in body:
            cv.px(x, y, WARM["glint"])

    # --- white chest / belly crescent peeking above the snow --------------------
    belly = clip(ellipse(36, 70, 16, 8), y1=77) & erode(body, 1, False)
    cv.paint((dilate(belly, 1, True) - belly) & body, WARM["belly_border"])
    cv.paint(belly, WARM["belly"])
    for x, y in belly:
        if y >= 70 or x >= 48:
            cv.px(x, y, WARM["belly_sh1"])
        elif y <= 67 and x <= 35:
            cv.px(x, y, WARM["belly_hi"])

    # --- face: big dizzy X eyes, blush, open beak ------------------------------
    for side in (-1, 1):
        cx = 26 if side < 0 else 46
        cy = 56
        for t in range(-3, 4):
            cv.px(cx + t, cy + t, INK)
            cv.px(cx + t, cy - t, INK)
        for t in range(-2, 3):
            cv.px(cx + t + 1, cy + t, INK)
            cv.px(cx + t + 1, cy - t, INK)
        for t in (-2, -1, 1, 2):
            cv.px(cx + t, cy, WARM["body_hi"])
        cv.px(cx - 2, cy - 3, "#4a63b0")
    # blush (lower, wider, rounder)
    blush = rows_mask({61: (20, 22), 62: (18, 23), 63: (19, 23), 64: (20, 22)})
    for bm in (blush, flipx(blush)):
        for x, y in bm:
            if (x, y) in body:
                cv.px(x, y, WARM["blush"] if y >= 62 else WARM["blush_hi"])
    for x, y in [(20, 62), (21, 62), (22, 62), (21, 63)]:
        cv.px(x, y, WARM["blush_hi"])
        cv.px(72 - x, y, WARM["blush_hi"])
    # open beak (surprised little "o")
    bm = rows_mask({59: (35, 37), 60: (34, 38), 61: (33, 39), 62: (33, 39), 63: (34, 38), 64: (34, 38), 65: (35, 37)})
    cv.paint(dilate(bm, 1, True) - bm, INK)
    for x, y in bm:
        if y == 59:
            col = WARM["beak_hi"]
        elif y == 60:
            col = WARM["beak_hi"] if 35 <= x <= 37 else WARM["beak"]
        elif 61 <= y <= 62:
            col = WARM["beak"] if y == 61 and x < 38 else WARM["beak_sh"]
        elif y == 63:
            col = WARM["beak_sh"]
        elif y == 64:
            col = "#5a1c2c"
        else:
            col = "#c9556a"
        cv.px(x, y, col)
    for x, y in [(35, 63), (36, 63), (37, 63), (34, 64), (35, 64), (36, 64), (37, 64), (38, 64)]:
        cv.px(x, y, "#5a1c2c")
    for x, y in [(35, 64), (36, 64), (37, 64)]:
        cv.px(x, y, "#c9556a")
    cv.px(35, 64, "#e88a9a")

    # --- front snow drift (covers the lower body, feet poke out) --------------
    drift = clip(ellipse(36, 77, 27, 6.2), y1=79) | {(19, 72), (20, 72), (52, 72), (53, 72), (27, 71), (45, 71)}
    cv.paint(dilate(drift, 1, False) - drift, "#7d97cf")
    cv.paint(drift, SNOW_BRIGHT)
    for x, y in drift:
        if y >= 79:
            cv.px(x, y, "#93acdf")
        elif y >= 78 and x > 40:
            cv.px(x, y, SNOW)
        elif y <= 73 and x < 34:
            cv.px(x, y, "#ffffff" if (x + y) % 4 else SNOW_BRIGHT)
    for x, y, c in [(24, 75, "#ffffff"), (25, 75, "#ffffff"), (46, 75, "#ffffff"), (47, 76, SNOW), (37, 74, "#ffffff"), (38, 74, "#ffffff"), (55, 77, SNOW), (16, 76, SNOW)]:
        if (x, y) in drift:
            cv.px(x, y, c)

    # --- splayed flippers flopped down on top of the snow ------------------------
    fl = poly([(18, 63), (13, 65), (9, 69), (6, 73), (7, 76), (10, 77), (14, 75), (17, 71), (20, 67), (22, 64)])
    for fm in (fl, flipx(fl)):
        cv.paint(dilate(fm, 1, True) - fm, INK)
        cv.paint(fm, WARM["flipper"])
        for x, y in fm:
            if y >= 73:
                cv.px(x, y, WARM["flipper_sh"])
            elif y <= 66 and (x < 15 or x > 57):
                cv.px(x, y, WARM["flipper_hi"])
        for x, y in [(8, 72), (9, 72), (9, 73), (63, 72), (62, 72), (62, 73)]:
            if (x, y) in fm:
                cv.px(x, y, WARM["flipper_glint"])
        # snow dusting on top of each flipper
        for x, y in [(11, 67), (12, 67), (10, 68), (60, 67), (61, 67), (62, 68)]:
            if (x, y) in fm:
                cv.px(x, y, SNOW_BRIGHT)

    # --- feet poking out of the drift -----------------------------------------
    for side in (-1, 1):
        fm = shift(FOOT_L if side < 0 else FOOT_R, 1 if side < 0 else -1, -1)
        fm = clip(fm, y0=70, y1=77)
        cv.paint(dilate(fm, 1, True) - fm, INK)
        cv.paint(fm, WARM["foot"])
        for x, y in fm:
            if y >= 76:
                cv.px(x, y, WARM["foot_sh"])
            elif y <= 73:
                cv.px(x, y, WARM["foot_hi"])
        if side < 0:
            for gx in (25, 31):
                if (gx, 76) in fm:
                    cv.px(gx, 76, WARM["foot_deep"])
            for hx_ in (23, 28, 33):
                if (hx_, 76) in fm:
                    cv.px(hx_, 76, WARM["foot_hi"])
        else:
            for gx in (41, 47):
                if (gx, 76) in fm:
                    cv.px(gx, 76, WARM["foot_deep"])
            for hx_ in (39, 44, 49):
                if (hx_, 76) in fm:
                    cv.px(hx_, 76, WARM["foot_hi"])
        # a little snow dusting on top of the feet
        for x, y in [(26, 71), (27, 71), (28, 70), (45, 71), (44, 71), (43, 70)]:
            if (x, y) in fm:
                cv.px(x, y, SNOW_BRIGHT)

    # --- dizzy stars and swirl above -------------------------------------------
    def star(cx, cy, col, hi):
        for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
            cv.px(cx + dx_, cy + dy_, col)
        cv.px(cx, cy, hi)

    star(50, 32, GLOW, "#fff6d0")
    star(58, 27, GLOW, "#fff6d0")
    star(62, 38, FIRE, "#ffe08a")
    for x, y, c in [(43, 39, SNOW_BRIGHT), (44, 37, SNOW), (46, 36, SNOW_BRIGHT), (48, 36, SNOW_BRIGHT),
                    (53, 41, SNOW_BRIGHT), (56, 44, ICE), (58, 45, ICE), (54, 46, SNOW_BRIGHT)]:
        cv.px(x, y, c)
    return cv


def frame_frozen() -> Canvas:
    cv = Canvas()
    # --- chunky ice block silhouette --------------------------------------
    block = rows_mask({
        6: (26, 46),
        7: (21, 51),
        8: (17, 55),
        9: (13, 59),
        10: (10, 62),
        11: (8, 64),
        **{y: (8, 64) for y in range(12, 73)},
        73: (9, 63),
        74: (9, 63),
        75: (10, 62),
        76: (10, 62),
        77: (11, 61),
        78: (12, 60),
        79: (14, 58),
    })

    # 1) ice interior fill (facets)
    def ice_bg(x, y):
        if y <= 10:
            return "#7fcdf7"
        if x <= 12:
            return "#68baf0"
        if x >= 60:
            return "#2f74c4"
        if y >= 70:
            return "#347ccb"
        return "#4695de"

    cv.paint(dilate(block, 1, True) - block, "#071a45")
    cv.fill(block, ice_bg)

    # 2) the penguin inside, clipped and tinted cold-blue
    inner = erode(block, 3, False)
    peng = render_penguin(dy=-1, eyes="worried", worried_brows=True, open_mouth=True, flippers=((1, -2), (-1, -2)))
    tinted = Canvas()
    for y in range(H):
        for x in range(W):
            r, g, b, a = peng.px_map[x, y]
            if a == 0:
                continue
            tr, tg, tb = hx("#6cc4ff")[:3]
            k = 0.24
            nr = round(r * (1 - k) + tr * k)
            ng = round(g * (1 - k) + tg * k)
            nb = round(b * (1 - k) + tb * k)
            tinted.px_map[x, y] = (nr, ng, nb, 255)
    cv.paste(tinted, clip=inner)

    # 3) translucent glaze + thick ice walls with facets
    outer_rim = dilate(block, 1, True) - block
    wall = block - erode(block, 3, False)
    for x, y in wall:
        # light from upper-left: bright wall top-left, deep blue lower-right
        if y <= 10 and x < 58:
            cv.px(x, y, "#d6f4ff" if (x + y) % 5 else "#9fe2ff")
        elif x <= 11 and y < 66:
            cv.px(x, y, "#a9e6ff" if y % 7 not in (4, 5) else "#6fc2f5")
        elif x >= 61 and y < 66:
            cv.px(x, y, "#1d58a8" if y % 6 not in (3,) else "#2f76c4")
        elif y >= 70:
            cv.px(x, y, "#245fb0" if (x + y) % 4 else "#3a88d6")
        else:
            cv.px(x, y, "#4d9de2")
    # crease lines inside the walls (chiselled look)
    for x, y in [(12, 12), (13, 11), (14, 10), (15, 10), (16, 11), (20, 8), (21, 9), (23, 8),
                 (33, 8), (34, 7), (35, 8), (43, 8), (44, 9), (50, 9), (52, 10), (58, 12), (59, 13),
                 (61, 30), (62, 33), (61, 52), (62, 55), (60, 72), (59, 73), (47, 76), (45, 77),
                 (22, 77), (24, 76), (11, 57), (12, 60), (10, 40), (11, 36)]:
        if (x, y) in block or (x, y) in outer_rim:
            cv.px(x, y, "#bfeeff" if x < 36 else "#0f3a7e")

    # 4) shiny glass highlights
    # diagonal streaks on upper-left ice face
    for x, y, c in [(14, 14, WHITE), (15, 13, "#d6f4ff"), (16, 12, "#d6f4ff"), (15, 15, "#9fe2ff"),
                    (17, 13, WHITE), (18, 12, "#9fe2ff"),
                    (10, 20, "#d6f4ff"), (10, 21, WHITE), (10, 22, WHITE), (10, 23, "#9fe2ff"),
                    (11, 26, "#d6f4ff"), (11, 27, "#9fe2ff")]:
        cv.px(x, y, c)
    # top-right corner glint
    for x, y, c in [(50, 8, WHITE), (51, 9, "#d6f4ff"), (52, 9, WHITE), (53, 10, "#9fe2ff"), (54, 10, "#d6f4ff"),
                    (56, 11, "#9fe2ff"), (59, 14, "#bfeeff"), (60, 15, "#8fd8ff")]:
        cv.px(x, y, c)
    # right wall sparkle
    for x, y, c in [(62, 24, "#bfeeff"), (62, 25, WHITE), (62, 26, "#bfeeff"), (61, 25, "#bfeeff")]:
        cv.px(x, y, c)
    # trapped little bubbles / sparkles not on the face
    for cx, cy in [(16, 42), (57, 36), (18, 62), (55, 64)]:
        for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
            cv.px(cx + dx_, cy + dy_, "#bfeeff")
        cv.px(cx, cy, WHITE)
    # frost ferns creeping in from the lower corners
    for x, y, c in [(12, 66, "#d6f4ff"), (13, 67, "#9fe2ff"), (14, 67, "#d6f4ff"), (15, 68, "#9fe2ff"),
                    (13, 69, "#9fe2ff"), (14, 70, "#bfeeff"),
                    (59, 66, "#9fe2ff"), (58, 68, "#bfeeff"), (57, 69, "#9fe2ff"), (56, 70, "#bfeeff")]:
        cv.px(x, y, c)

    # 5) snow drift piled against the base
    drift = clip(ellipse(36, 79, 29, 6), y1=79) | {(14, 74), (15, 74), (16, 73), (58, 74), (57, 74), (56, 73), (22, 76), (50, 76)}
    cv.paint(dilate(drift, 1, False) - drift, "#7d97cf")
    cv.paint(drift, SNOW_BRIGHT)
    for x, y in drift:
        if y >= 78:
            cv.px(x, y, "#a9c0e8")
        elif y == 77 and x > 42:
            cv.px(x, y, SNOW)
        elif y <= 75 and x < 30:
            cv.px(x, y, "#ffffff")
    for x, y in [(20, 77), (21, 77), (22, 78), (48, 77), (49, 76), (40, 78)]:
        if (x, y) in drift:
            cv.px(x, y, SNOW)
    # snow clumps sitting on the block top edge
    for x, y, c in [(27, 5, SNOW_BRIGHT), (28, 5, SNOW_BRIGHT), (29, 6, SNOW_BRIGHT), (30, 7, SNOW_BRIGHT), (31, 7, SNOW),
                    (40, 5, SNOW_BRIGHT), (41, 5, SNOW_BRIGHT), (42, 6, SNOW), (43, 6, SNOW_BRIGHT)]:
        cv.px(x, y, c)
    # outer sparkles near the top corners
    for cx, cy in [(5, 10), (67, 17)]:
        for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
            cv.px(cx + dx_, cy + dy_, SNOW_BRIGHT)
        cv.px(cx, cy, "#ffffff")
    return cv


def frame_frost_overlay() -> Canvas:
    """Transparent frost crystals aligned to idle; subtle, never covers the face."""
    cv = Canvas()
    S = SNOW_BRIGHT
    I = "#bfeeff"
    C = ICE

    def crystal(cx, cy, big=False):
        pts = [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]
        for dx_, dy_ in pts:
            cv.px(cx + dx_, cy + dy_, I if (dx_, dy_) in [(1, 0), (0, 1)] else S)
        cv.px(cx, cy, "#ffffff")
        if big:
            for dx_, dy_ in [(-1, -1), (1, -1), (-1, 1), (1, 1)]:
                cv.px(cx + dx_, cy + dy_, C)

    # frost on the crown of the head (around where hats would sit, kept high)
    crystal(24, 18, big=True)
    crystal(47, 17, big=False)
    for x, y, c in [(29, 14, S), (30, 14, I), (40, 14, S), (53, 22, S), (52, 23, I), (19, 23, S)]:
        cv.px(x, y, c)
    # shoulders
    for x, y, c in [(16, 34, S), (15, 35, I), (56, 33, S), (57, 34, I), (17, 38, C)]:
        cv.px(x, y, c)
    # flipper tips / elbows
    for x, y, c in [(9, 57, S), (8, 58, S), (9, 59, I), (8, 60, C), (63, 56, S), (64, 57, S), (63, 58, I)]:
        cv.px(x, y, c)
    for x, y, c in [(11, 44, S), (60, 45, S), (11, 45, I), (61, 46, I)]:
        cv.px(x, y, c)
    # lower belly sides and feet
    for x, y, c in [(19, 66, S), (20, 67, I), (21, 68, S), (52, 67, S), (53, 66, S), (51, 68, I),
                    (22, 76, S), (23, 77, I), (49, 76, S), (48, 77, I), (35, 79, S), (37, 79, S)]:
        cv.px(x, y, c)
    # small drifting flakes just off the silhouette
    for x, y, c in [(5, 46, S), (6, 45, I), (66, 40, S), (67, 41, I), (12, 14, I), (61, 26, S), (6, 68, C), (66, 68, C)]:
        cv.px(x, y, c)
    return cv


# ---------------------------------------------------------------------------
# Gear overlays (drawn on the idle base geometry, fixed canvas position)
# ---------------------------------------------------------------------------


def gear_bobble_beanie(cv: Canvas):
    # pom-pom
    pom = ellipse(36, 5, 4, 4)
    outlined(cv, pom, lambda x, y: "#ffd86b" if (y >= 6 and x >= 36) or y >= 8 else (GLOW if y <= 5 else "#ffe9a8"),
             outline="#3b2408")
    for x, y in [(34, 4), (35, 4), (34, 5)]:
        cv.px(x, y, "#fff6d0")
    for x, y in [(37, 6), (38, 7), (36, 8)]:
        cv.px(x, y, "#e09a2e")
    # crown
    rows = {8: (31, 41), 9: (28, 44), 10: (26, 46), 11: (24, 48), 12: (23, 49), 13: (22, 50),
            14: (21, 51), 15: (20, 52), 16: (20, 52), 17: (19, 53), 18: (19, 53)}
    crown = rows_mask(rows)

    def crown_fill(x, y):
        # main pink knit, shaded right side
        if 13 <= y <= 15:
            # snowflake band: violet with snow dots
            if (x + y * 2) % 7 in (0, 1):
                return SNOW_BRIGHT
            return VIOLET if x < 38 else "#7850d8"
        if x >= 49:
            return "#c948a8"
        if y <= 11 and x <= 40:
            return "#ff9fe4"
        return PINK if x < 44 else "#ef66c9"

    outlined(cv, crown, crown_fill, outline="#2b0b2e")
    # knit rib texture
    for y in range(16, 19):
        for x in range(21, 52):
            if (x, y) in crown and x % 4 == 0:
                cv.px(x, y, "#d154b3" if x > 36 else "#ff9fe4")
    # brim (folded ribbed band)
    brim_rows = {19: (18, 54), 20: (17, 55), 21: (17, 55), 22: (17, 55), 23: (18, 54), 24: (19, 53)}
    brim = rows_mask(brim_rows)

    def brim_fill(x, y):
        if y >= 23 or x >= 49:
            return "#a9c0e8"
        if y == 20 and x < 44:
            return "#ffffff"
        if x % 4 == 2:
            return "#b7cbee"
        return SNOW_BRIGHT

    outlined(cv, brim, brim_fill, outline="#22274f")
    # little stitch crosses on brim
    for cx in (22, 30, 38, 46):
        cv.px(cx, 21, "#8fa9e0")
        cv.px(cx, 22, "#8fa9e0")


def gear_warm_scarf(cv: Canvas):
    # hanging tail on the right side (drawn first; the band and knot overlap its top)
    tail = rows_mask({y: (46 + (y - 55) // 5, 52 + (y - 55) // 5) for y in range(55, 70)})
    stripes = [("#ff7ad9", "#c948a8", "#ffa6e6"), ("#eaf3ff", "#b7cbee", "#ffffff"),
               ("#4be0c0", "#1f9a99", "#9ff5e2"), ("#9b6bff", "#6f48c9", "#c2a8ff")]

    def tail_fill(x, y):
        band = (y - 55) // 4
        base, dark, light = stripes[band % 4]
        x0 = 46 + (y - 55) // 5
        if x >= x0 + 5 or y >= 68:
            return dark
        if x == x0 and (y - 55) % 4 == 0:
            return light
        return base

    outlined(cv, tail, tail_fill, outline="#21143a")
    # fringe strands
    for fx, col, col2 in [(48, SNOW_BRIGHT, SNOW), (50, TEAL, TEAL_DARK), (52, PINK, "#c948a8"),
                          (54, PINK, "#c948a8"), (56, SNOW_BRIGHT, SNOW)]:
        cv.px(fx, 70, col)
        cv.px(fx, 71, col2)

    # neck wrap band
    rows = {
        47: [(21, 26), (46, 51)],
        48: (20, 52),
        49: (19, 53),
        50: (19, 53),
        51: (19, 53),
        52: (20, 52),
        53: (21, 51),
        54: (23, 49),
    }
    band = rows_mask(rows)

    def band_fill(x, y):
        i = ((x - 19) // 5) % 4
        base, dark, light = stripes[i]
        if y >= 53:
            return dark
        if y == 49 and x < 44:
            return light
        if x >= 49:
            return dark
        if (x - 19) % 5 == 4 and y in (50, 51, 52):
            return dark
        return base

    outlined(cv, band, band_fill, outline="#21143a")
    for x in range(22, 51, 3):
        if (x, 52) in band:
            cv.px(x, 52, "#1a1238")

    # knot on the right (chunky wrapped square with a diagonal cream fold)
    knot = rows_mask({49: (44, 49), 50: (42, 51), 51: (42, 51), 52: (42, 51), 53: (42, 51),
                      54: (43, 50), 55: (43, 50), 56: (45, 49)})

    def knot_fill(x, y):
        if 50 <= y <= 52 and 44 <= x <= 49:
            if (x + y) <= 96:
                return "#d6fff5"
            return TEAL if x < 48 else "#2fb8a4"
        if y >= 54 or x >= 49:
            return "#c948a8"
        if y == 49 or (x <= 43 and y <= 51):
            return "#ffa6e6"
        return PINK

    outlined(cv, knot, knot_fill, outline="#21143a")
    for x, y, c in [(47, 51, "#ffe08a"), (43, 50, "#ffa6e6"), (45, 54, "#c948a8")]:
        cv.px(x, y, c)


def gear_wool_mittens(cv: Canvas):
    # Left mitten; mirrored for the right flipper.
    cuff = rows_mask({47: (7, 15), 48: (6, 16), 49: (6, 16), 50: (6, 16), 51: (6, 16)})
    hand = rows_mask({52: (6, 15), 53: (5, 16), 54: (5, 16), 55: (5, 16), 56: (5, 16), 57: (5, 16),
                      58: (5, 16), 59: (5, 16), 60: (5, 16), 61: (5, 16), 62: (6, 15), 63: (7, 14), 64: (9, 12)})
    thumb = rows_mask({56: (17, 17), 57: (16, 18), 58: (16, 19), 59: (16, 19), 60: (16, 19),
                       61: (16, 18), 62: (16, 17)})
    mitt = hand | thumb
    cuffs = cuff | flipx(cuff)
    mitts = mitt | flipx(mitt)

    def mitt_fill(x, y):
        if x < 36:
            if y >= 62 or (x >= 15 and y >= 58):
                return "#d9542a"
            if x >= 14:
                return "#e8642f"
            if x <= 7 and y <= 56:
                return "#ffb07a"
            if x <= 8:
                return "#ff9a5c"
            if y == 53 and 7 <= x <= 14:
                return "#ffa668"
            return "#ff8a4c"
        else:
            if y >= 62 or (x <= 57 and y >= 58):
                return "#d9542a"
            if x <= 58:
                return "#ef6a3c"
            if x >= 65 and y <= 56:
                return "#ffb07a"
            if x >= 64:
                return "#ff9a5c"
            if y == 53 and 58 <= x <= 65:
                return "#ffa668"
            return "#ff8a4c"

    outlined(cv, mitts, mitt_fill, outline="#2b0f0c")
    # thumb crease so the thumb lobe reads clearly
    for y in range(58, 62):
        for x in (16, 56):
            cv.px(x, y, "#c94a25")
    for x, y in [(17, 57), (18, 58), (17, 58), (55, 57), (54, 58), (55, 58)]:
        cv.px(x, y, "#ffb07a")

    def cuff_fill(x, y):
        if y >= 50:
            return "#a9c0e8"
        if x % 3 == 0:
            return "#b7cbee"
        if x <= 8 or x >= 64:
            return "#ffffff"
        return SNOW_BRIGHT

    outlined(cv, cuffs, cuff_fill, outline="#1c2448")
    # teal snowflake dots on each mitten
    for cx in (11, 61):
        for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
            cv.px(cx + dx_, 58 + dy_, TEAL if (dx_, dy_) not in [(1, 0), (0, 1)] else TEAL_DARK)
        cv.px(cx, 58, "#d6fff5")
    for x, y in [(9, 53), (12, 53), (63, 53), (60, 53)]:
        cv.px(x, y, "#ffa668")


def gear_hot_skillet(cv: Canvas):
    # cast-iron handle running up-right toward the right flipper tip (behind the pan)
    handle = poly([(62, 58), (67, 46), (70, 47), (65, 60)])
    cv.paint(dilate(handle, 1, True) - handle, INK)
    cv.paint(handle, "#2a3352")
    for x, y in sorted(handle):
        if (x + 1, y + 1) in handle and (x - 1, y - 1) not in handle:
            cv.px(x, y, "#7f95cc" if (x + y) % 3 else "#a9bbe8")
        elif (x - 1, y - 1) in handle:
            cv.px(x, y, "#161c33")
    cv.px(65, 51, "#8fa9e0")
    cv.px(66, 49, "#8fa9e0")
    # pan (bigger so the egg reads even at 1:1)
    pan = ellipse(58, 63, 10, 6.5)
    cv.paint(dilate(pan, 1, True) - pan, INK)
    cv.paint(pan, "#2a3352")
    rim = pan - erode(pan, 2, True)
    for x, y in rim:
        if (x - 58) + (y - 63) * 1.4 < -5.5:
            cv.px(x, y, "#a9bbe8" if (x + y) % 4 == 0 else "#6f86c0")
        elif (x - 58) + (y - 63) * 1.4 > 6.5:
            cv.px(x, y, "#10162c")
        else:
            cv.px(x, y, "#3a4568")
    cook = erode(pan, 2, True)
    cv.paint(cook, "#161c30")
    for x, y in cook:
        if (x + y) % 5 == 0 and y >= 64:
            cv.px(x, y, "#222b4a")
    # fried egg
    white = (ellipse(57, 62, 5.4, 3.5) | ellipse(60.5, 64, 3.6, 2.1)) & cook
    for x, y in white:
        col = "#f4f8ff"
        if y >= 64 and x >= 57:
            col = "#c7d6f5"
        elif y <= 60 and x <= 58:
            col = "#ffffff"
        cv.px(x, y, col)
    for x, y in dilate(white, 1, True) & cook - white:
        if y >= 63 or x >= 60:
            cv.px(x, y, "#8f9fc8")
    # yolk
    yolk = circle(56.5, 62, 2.5) & white
    for x, y in dilate(yolk, 1, False) & white - yolk:
        if x > 56 or y > 62:
            cv.px(x, y, "#e09a2e")
    for x, y in yolk:
        if y >= 63 or x >= 58:
            cv.px(x, y, "#ff9a2e")
        else:
            cv.px(x, y, "#ffc83d")
    for x, y in [(55, 61), (56, 60), (55, 60), (56, 61)]:
        if (x, y) in yolk:
            cv.px(x, y, "#fff3b0")
    for x, y in [(57, 63), (58, 63), (57, 64)]:
        if (x, y) in yolk:
            cv.px(x, y, "#f07a1f")
    # pan sparkle
    cv.px(51, 59, "#dbe8fb")
    cv.px(52, 58, "#a9bbe8")


def gear_chunky_sweater(cv: Canvas):
    rows = {49: (27, 45), 50: (25, 47), 51: (24, 48), 52: (23, 49), 53: (22, 50), 54: (21, 51)}
    for y in range(55, 66):
        rows[y] = (20, 52)
    rows.update({66: (21, 51), 67: (22, 50), 68: (23, 49), 69: (24, 48), 70: (26, 46), 71: (28, 44)})
    m = rows_mask(rows)

    def fill(x, y):
        lx = x if x <= 36 else x
        # yoke band (cream with pink diamonds)
        if 50 <= y <= 55:
            if y == 50:
                return "#c7d6f5"
            if (abs(x - 36) in (0, 1) and y in (52, 53)) or (abs(x - 30) in (0, 1) and y in (52, 53)) or (abs(x - 42) in (0, 1) and y in (52, 53)):
                return PINK
            if y >= 54:
                return "#c7d6f5"
            return SNOW_BRIGHT
        # main violet body with fair-isle pattern
        col = "#6a58d8"
        if x >= 46:
            col = "#5342b8"
        elif x <= 27:
            col = "#7f6ee6"
        # zigzag chevrons rows 58..61
        if 58 <= y <= 61:
            zx = (x + (y - 58) * 2) % 8
            if y == 58 and zx in (0, 1, 2):
                return TEAL if x < 46 else "#2fb8a4"
            if y == 59 and zx in (1, 2, 3, 4):
                return "#8ff5e2" if x < 46 else TEAL
            if y == 60 and zx in (3, 4, 5, 6):
                return TEAL if x < 46 else "#2fb8a4"
            if y == 61 and zx in (5, 6, 7, 0):
                return "#2fb8a4" if x < 46 else "#1f8a8a"
        # snowflake dots row 63..64
        if y in (63, 64) and (x % 6 == 2):
            return SNOW_BRIGHT if x < 46 else "#c7d6f5"
        if y == 65:
            return "#2f2580" if x < 46 else "#241c68"
        # hem rib band
        if y >= 67:
            base = PINK if x < 46 else "#e060c0"
            if x >= 49 or y >= 70:
                base = "#b845a0" if x >= 46 else "#d154b3"
            if (x % 3 == 0) and 67 <= y <= 70:
                base = "#ff9fe4" if x < 42 else "#e87ad0"
            return base
        return col

    outlined(cv, m, fill, outline="#140f3a")
    # collar lip
    for x, y, c in [(30, 49, "#eaf3ff"), (31, 49, "#eaf3ff"), (32, 49, SNOW_BRIGHT), (33, 49, SNOW), (36, 48, "#ffffff"), (36, 49, "#ffe08a")]:
        cv.px(x, y, c)
    # subtle side shadows
    for y in range(56, 67):
        if (51, y) in m:
            cv.px(51, y, "#3f309c")
    for x, y, c in [(23, 56, "#8f7ff0"), (24, 57, "#8f7ff0"), (26, 67, "#ffb0e8"), (46, 67, "#c948a8")]:
        if (x, y) in m:
            cv.px(x, y, c)


def gear_toasty_slippers(cv: Canvas):
    # Left slipper: bunny-eared toast; mirrored for the right foot.
    def one(flip: bool):
        def T(m):
            return flipx(m) if flip else m

        # bunny ears behind the toast
        ear1 = T(rows_mask({66: (21, 22), 67: (20, 23), 68: (20, 23), 69: (20, 23), 70: (21, 23), 71: (21, 24)}))
        ear2 = T(rows_mask({66: (28, 29), 67: (27, 30), 68: (27, 30), 69: (27, 30), 70: (27, 30), 71: (27, 29)}))

        def ear_fill(x, y, which):
            inner = (22 if which == 0 else 29) if not flip else ((72 - 22) if which == 0 else (72 - 29))
            if x == inner and 68 <= y <= 70:
                return "#ff9fd6"
            return "#c77a3a" if (y >= 69 and x > inner) else "#f0b25c"

        outlined(cv, ear1, lambda x, y: ear_fill(x, y, 0), outline="#3a1e14")
        outlined(cv, ear2, lambda x, y: ear_fill(x, y, 1), outline="#3a1e14")
        # toast body
        toast = T(rows_mask({70: (25, 29), 71: (21, 33), 72: (19, 34), 73: (18, 35), 74: (18, 35), 75: (18, 35),
                             76: (18, 35), 77: (19, 34), 78: (21, 32)}))

        def toast_fill(x, y):
            lx = (72 - x) if flip else x
            # crust ring
            edge = lx <= 20 or lx >= 33 or y >= 77 or y <= 71
            if edge:
                if y >= 77 or lx >= 33:
                    return "#a35a24"
                if y <= 72 and lx >= 29:
                    return "#f0b25c"
                return "#d18b45"
            # golden bread
            if lx <= 23 and y <= 75:
                return "#fff0b8"
            if lx >= 30:
                return "#f5c070"
            return "#ffd98a"

        outlined(cv, toast, toast_fill, outline="#3a1e14")
        # butter pat
        butter = T(rows_mask({73: (25, 29), 74: (24, 30), 75: (25, 30)}))
        cv.paint(butter, "#ffe08a")
        for x, y in butter:
            lx = (72 - x) if flip else x
            if y == 73 and lx <= 28:
                cv.px(x, y, "#fff8d6")
            if y == 75 or lx >= 30:
                cv.px(x, y, "#f0b94a")
        # little face on the toast? keep it toast-y: crumb dots
        for lx, ly, c in [(22, 75, "#e8a55a"), (23, 76, "#e8a55a"), (32, 74, "#e8a55a"), (27, 76, "#f0b25c")]:
            x = (72 - lx) if flip else lx
            if (x, ly) in toast:
                cv.px(x, ly, c)
        # toe shine
        for lx, ly in [(19, 73), (20, 73), (21, 73)]:
            x = (72 - lx) if flip else lx
            if (x, ly) in toast:
                cv.px(x, ly, "#fff0b8")

    one(False)
    one(True)


def gear_ice_crown(cv: Canvas):
    crown = rows_mask({12: (22, 50), 13: (22, 50), 14: (22, 50), 15: (23, 49)})
    crown |= poly([(22, 12), (22, 5), (26, 10), (29, 2), (33, 10), (36, 0), (39, 10), (43, 2), (46, 10), (50, 5), (50, 12)])
    mirror_c = flipx(crown)
    # keep the crown symmetric about x=36: union with its mirror (center spike stays)
    crown = (crown | mirror_c) & rows_mask({**{y: (21, 51) for y in range(0, 13)}, 12: (21, 51), 13: (21, 51), 14: (21, 51), 15: (22, 50)})

    def fill(x, y):
        # faceted ice: light left face, darker right face per spike
        col = "#7fd8ff"
        if x >= 37:
            col = "#3f8fe6"
        if x >= 44:
            col = "#2f74cf"
        # bright edges / tips
        if y <= 2:
            return WHITE
        if x in (22, 29, 36, 43, 50) and y <= 10:
            return "#d6f4ff"
        # band
        if y >= 12:
            col = "#5bbdf5" if x < 36 else "#3180d8"
            if y == 15:
                col = "#1f5fb8" if x >= 36 else "#3f8fe6"
            if y == 12 and x < 36:
                col = "#bfeeff"
        if 5 <= y <= 8 and x < 36 and (x + y) % 4 == 0:
            col = "#eaf9ff"
        return col

    cv.paint(dilate(crown, 1, True) - crown, "#08183f")
    cv.fill(crown, fill)
    # snow/facet lines
    for x, y, c in [(29, 3, WHITE), (29, 4, "#d6f4ff"), (30, 5, "#bfeeff"), (30, 6, "#9fe2ff"), (31, 7, "#bfeeff"), (32, 8, "#9fe2ff"),
                    (36, 1, WHITE), (36, 2, WHITE), (36, 3, "#d6f4ff"), (35, 4, "#bfeeff"), (35, 5, "#9fe2ff"),
                    (43, 3, "#bfeeff"), (43, 4, "#9fe2ff"), (44, 5, "#7fd8ff"), (44, 6, "#5bbdf5"),
                    (22, 6, WHITE), (22, 7, "#d6f4ff"), (23, 8, "#bfeeff"),
                    (50, 6, "#bfeeff"), (50, 7, "#7fd8ff")]:
        if (x, y) in crown:
            cv.px(x, y, c)
    # gemstones on the band
    gem = rows_mask({12: (35, 37), 13: (34, 38), 14: (35, 37)})
    cv.paint(gem, VIOLET)
    for x, y in gem:
        if x <= 35 and y <= 13:
            cv.px(x, y, "#c2a8ff")
    cv.px(35, 12, WHITE)
    for gx in (27, 45):
        cv.px(gx, 13, TEAL if gx < 36 else "#1f9a99")
        cv.px(gx, 14, "#d6fff5" if gx < 36 else TEAL_DARK)
    # sparkle next to the crown
    for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
        cv.px(16 + dx_, 5 + dy_, SNOW_BRIGHT)
    cv.px(16, 5, WHITE)
    for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
        cv.px(56 + dx_, 3 + dy_, ICE)
    cv.px(56, 3, WHITE)


def gear_icicle_necklace(cv: Canvas):
    # cord: gentle V from the shoulders to the centre chest
    cord = poly([(22, 47), (24, 48), (36, 54), (48, 48), (50, 47), (50, 49), (36, 56), (22, 49)])
    cord_l = {(x, y) for x, y in cord if x <= 36}
    cord_m = cord_l | flipx(cord_l)
    cv.paint(dilate(cord_m, 1, False) - cord_m, "#14224f")
    cv.paint(cord_m, SNOW)
    # gold beads along the cord
    for bx, by in [(24, 48), (29, 51), (43, 51), (48, 48)]:
        cv.px(bx, by, GLOW)
        cv.px(bx, by + 1, "#ffcf4a")

    def icicle(x0: int, y0: int, w: int, length: int):
        """Hanging icicle: width w at top (centred on x0), tapering over `length` rows."""
        m = set()
        cx = x0
        for i in range(length):
            y = y0 + i
            half = (w - 1) / 2.0
            if i < length - w + 1:
                hw = half
            else:
                hw = half - (i - (length - w))
            lo = int(math.ceil(cx - hw - 1e-6))
            hi = int(math.floor(cx + hw + 1e-6))
            for x in range(lo, hi + 1):
                m.add((x, y))
        # make sure the last row is a single-pixel tip
        tip_y = y0 + length - 1
        m = {(x, y) for x, y in m if y < tip_y} | {(cx, tip_y)}

        def fill(x, y):
            if x < cx:
                return WHITE if y <= y0 + 1 else "#d6f4ff"
            if x == cx:
                return "#bfeeff" if y <= tip_y - 2 else WHITE
            return "#5bbdf5" if y < tip_y - 1 else "#3f8fe6"

        cv.paint(dilate(m, 1, False) - m, "#143a80")
        cv.fill(m, fill)
        # gem cap where it meets the cord
        cv.px(cx, y0 - 1, TEAL)
        cv.px(cx, y0, "#d6fff5")

    icicle(36, 56, 4, 9)
    icicle(28, 53, 3, 7)
    icicle(44, 53, 3, 7)
    icicle(23, 50, 2, 5)
    icicle(49, 50, 2, 5)
    # tiny frost sparkles around the necklace
    for x, y, c in [(32, 58, SNOW_BRIGHT), (39, 56, SNOW_BRIGHT), (26, 56, ICE), (46, 57, ICE), (40, 62, SNOW)]:
        cv.px(x, y, c)


def gear_frostbite_gauntlet(cv: Canvas):
    # --- forearm cuff: two overlapping ice-steel plates around the flipper -----
    cuff_lo = rows_mask({44: (51, 63), 45: (51, 63), 46: (51, 63), 47: (51, 63), 48: (52, 62), 49: (54, 60)})
    cuff_hi = rows_mask({40: (55, 60), 41: (53, 62), 42: (52, 63), 43: (52, 63), 44: (53, 62)})

    def hi_fill(x, y):
        if y <= 41:
            return "#d6f4ff" if x <= 59 else "#a8dcff"
        if x >= 61:
            return "#3f74d4"
        if y == 42 and x <= 58:
            return "#a8dcff"
        return "#6fa8e8"

    outlined(cv, cuff_lo, lambda x, y: (
        "#223a8c" if y >= 47 else
        ("#6f86c0" if x <= 53 and y <= 46 else
         ("#2a4aa0" if x >= 60 else "#3558b8"))
    ), outline="#08183f")
    # violet strap + gold buckle across the lower cuff
    for x in range(52, 60):
        if (x, 45) in cuff_lo:
            cv.px(x, 45, VIOLET if x < 56 else "#7850d8")
        if (x, 46) in cuff_lo:
            cv.px(x, 46, "#7850d8" if x < 56 else "#5a3cb0")
    for x, y, c in [(60, 45, "#fff0b0"), (61, 45, GLOW), (60, 46, GLOW), (61, 46, FIRE)]:
        cv.px(x, y, c)
    outlined(cv, cuff_hi, hi_fill, outline="#08183f")
    for x, y in [(56, 41), (57, 41), (58, 41), (59, 41), (55, 42), (56, 42), (57, 42)]:
        if (x, y) in cuff_hi:
            cv.px(x, y, "#ffffff")

    # --- back shard (small crystal rising behind the fist) --------------------
    shard_s = poly([(58, 51), (55, 44), (57, 38), (60, 44), (61, 51)])
    outlined(cv, shard_s, lambda x, y: WHITE if y <= 40 else ("#eaf9ff" if x <= 57 else ("#9fe2ff" if x <= 59 else "#5bbdf5")), outline="#08183f")
    for x, y, c in [(57, 39, WHITE), (57, 40, WHITE), (57, 41, "#d6f4ff"), (56, 43, "#d6f4ff")]:
        cv.px(x, y, c)

    # --- armored fist (segmented ice plates) ----------------------------------
    fist = rows_mask({49: (55, 63), 50: (54, 65), 51: (53, 66), 52: (53, 67), 53: (53, 67), 54: (53, 67),
                      55: (53, 67), 56: (53, 67), 57: (53, 67), 58: (53, 67), 59: (53, 66), 60: (54, 65),
                      61: (55, 64), 62: (57, 62)})

    def fist_fill(x, y):
        # thumb plate on the left, finger plates stacked on the right
        if x <= 57:
            if y <= 52:
                return "#a8dcff" if x <= 55 else "#7fd8ff"
            if y <= 55:
                return "#6fc0f5" if x <= 55 else "#5bbdf5"
            if y <= 58:
                return "#4f9fe8"
            if y <= 60:
                return "#3a7fd6"
            return "#2a62bc"
        if y == 49:
            return "#bfeeff"
        if y <= 52:
            return "#7fd8ff" if x <= 63 else "#5bbdf5"
        if y == 53:
            return "#8fd8ff"
        if y == 54:
            return "#1c4090"  # seam
        if y <= 56:
            return "#5bbdf5" if x <= 62 else "#3f8fe6"
        if y == 57:
            return "#1c4090"  # seam
        if y <= 59:
            return "#3f8fe6" if x <= 62 else "#2f74cf"
        if y == 60:
            return "#2254b0"
        return "#1a4290"

    outlined(cv, fist, fist_fill, outline="#08183f")
    for y in range(50, 61):
        if (57, y) in fist:
            cv.px(57, y, "#17367c" if y in (54, 57) else "#2f6fc8")
    for x, y, c in [(55, 51, WHITE), (56, 51, WHITE), (59, 50, "#eaf9ff"), (60, 50, "#eaf9ff"), (61, 51, "#d6f4ff"),
                    (55, 54, "#d6f4ff"), (59, 55, "#bfeeff"), (64, 51, "#bfeeff"), (65, 52, "#9fe2ff"),
                    (60, 58, "#7fd0ff"), (64, 58, "#5bbdf5"), (55, 57, "#bfeeff")]:
        if (x, y) in fist:
            cv.px(x, y, c)

    # --- main shard jutting up-right from the knuckles --------------------------
    shard = poly([(62, 53), (60, 46), (62, 41), (66, 33), (68, 32), (68, 42), (66, 48), (65, 53)])
    outlined(cv, shard, lambda x, y: (
        WHITE if y <= 35 else
        "#eaf9ff" if x <= 63 else
        "#bfeeff" if x <= 64 else
        "#8fd8ff" if x <= 66 else
        "#5bbdf5"
    ), outline="#08183f")
    for x, y, c in [(66, 34, WHITE), (67, 34, WHITE), (66, 35, WHITE), (63, 40, "#ffffff"), (62, 43, "#ffffff"), (62, 46, "#d6f4ff"),
                    (62, 48, "#d6f4ff"), (63, 49, "#9fe2ff"), (64, 50, "#7fd0ff"), (65, 44, "#7fd0ff"), (65, 42, "#5bbdf5")]:
        if (x, y) in shard:
            cv.px(x, y, c)
    # crystal tip sparkle
    for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
        cv.px(70 + dx_, 30 + dy_, ICE)
    cv.px(70, 30, WHITE)
    for x, y, c in [(69, 37, SNOW_BRIGHT), (66, 56, "#bfeeff"), (54, 61, "#d6f4ff")]:
        cv.px(x, y, c)


def gear_frozen_fish(cv: Canvas):
    # tail fin (top)
    tail = poly([(61, 52), (55, 45), (56, 42), (60, 44), (61, 46), (62, 44), (66, 42), (67, 45), (63, 52)])
    outlined(cv, tail, lambda x, y: "#9fdcff" if x <= 59 else ("#4f9fe8" if x >= 63 else "#6fc3f5"), outline="#0a2257")
    for x, y in [(58, 44), (59, 45), (60, 46), (64, 44), (63, 45)]:
        if (x, y) in tail:
            cv.px(x, y, "#3f8fe6" if x > 61 else "#d6f4ff")
    # dorsal fin on the right
    dorsal = poly([(65, 56), (69, 57), (68, 61), (65, 63)])
    outlined(cv, dorsal, "#3f8fe6", outline="#0a2257")
    cv.px(67, 58, "#9fdcff")
    # body
    body = ellipse(61, 59, 5.2, 9.2)

    def body_fill(x, y):
        if x <= 58:
            return "#c9f2ff" if y < 62 else "#9fdcff"
        if x == 59:
            return "#8fd6ff" if y < 60 else "#bfeeff"
        if x <= 62:
            return "#5fc0ff" if y < 62 else "#4aaef5"
        if x <= 64:
            return "#3f9be8"
        return "#2f86e0"

    outlined(cv, body, body_fill, outline="#0a2257")
    # scales
    for x, y, c in [(60, 54, "#8fd6ff"), (63, 56, "#2f86e0"), (60, 58, "#8fd6ff"), (64, 60, "#2f86e0"),
                    (61, 65, "#bfeeff"), (63, 64, "#5fc0ff"), (57, 57, "#e6f9ff")]:
        if (x, y) in body:
            cv.px(x, y, c)
    # belly highlight
    for x, y in [(57, 60), (57, 61), (57, 62), (58, 59), (58, 63), (58, 64)]:
        if (x, y) in body:
            cv.px(x, y, WHITE)
    # pectoral fin (left side)
    pec = poly([(57, 60), (54, 62), (55, 65), (58, 63)])
    outlined(cv, pec, "#6fc3f5", outline="#0a2257")
    cv.px(56, 62, "#d6f4ff")
    # face: big fishy eye + blush + mouth
    eye = circle(60, 64, 2.2)
    cv.paint(eye, "#ffffff")
    cv.paint(dilate(eye, 1, False) - eye, "#0a2257")
    cv.px(60, 64, "#0a2257")
    cv.px(61, 64, "#0a2257")
    cv.px(60, 63, "#0a2257")
    cv.px(59, 65, ICE)
    # pink cheek
    for x, y in [(57, 66), (58, 66), (57, 67), (58, 67)]:
        if (x, y) in body:
            cv.px(x, y, PINK)
    cv.px(57, 66, "#ffa6e6")
    # mouth near the bottom tip
    for x, y, c in [(60, 68, "#0a2257"), (61, 68, "#0a2257"), (62, 67, "#0a2257"), (63, 67, "#0a2257")]:
        cv.px(x, y, c)
    cv.px(61, 69, "#4f9fe8")
    # little frosty sparkle
    for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
        cv.px(53 + dx_, 55 + dy_, SNOW_BRIGHT)
    cv.px(53, 55, WHITE)


def gear_glacier_vest(cv: Canvas):
    rows = {48: (27, 45), 49: (25, 47), 50: (23, 49), 51: (22, 50)}
    for y in range(52, 66):
        rows[y] = (21, 51)
    rows.update({66: (22, 50), 67: (23, 49), 68: (25, 47), 69: (27, 45)})
    m = rows_mask(rows)

    def fill(x, y):
        # collar
        if y <= 51:
            base = "#3cc9b2" if x < 46 else "#23a293"
            if y == 48:
                base = "#7defdc" if x < 36 else "#4be0c0"
            if x == 36 or x == 35:
                base = "#eaf3ff"
            return base
        # puffer bands separated by seams at 54, 59, 64
        seams = {54: None, 59: None, 64: None}
        col = "#4be0c0"
        if x >= 46:
            col = "#2db5a4"
        elif x <= 26:
            col = "#6fecd6"
        if x >= 49:
            col = "#1f908f"
        seam_above = {55: 54, 60: 59, 65: 64}.get(y)
        if seam_above is not None and y - seam_above == 1:
            # puff highlight right under each seam
            col = "#a8fff0" if x < 44 else "#6fecd6"
        if y in seams:
            col = "#0f6b6e"
            if x == 36 or x == 35:
                col = "#bfd6f5"
        # shadow at bottom of each puff
        nxt = {53: 54, 58: 59, 63: 64, 68: 69}.get(y)
        if nxt is not None and y not in seams:
            col = "#1a8a8a" if x >= 28 else "#23a293"
        if y >= 69:
            col = "#12686c" if x >= 36 else "#1a8082"
        # zipper
        if x == 36 and y >= 52:
            col = "#eaf3ff" if y % 2 == 0 else "#a9c0e8"
        return col

    outlined(cv, m, fill, outline="#04222c")
    # zipper pull
    for x, y, c in [(35, 51, VIOLET), (36, 51, "#c2a8ff"), (35, 50, "#c2a8ff"), (36, 50, VIOLET), (36, 52, "#fff6c8")]:
        cv.px(x, y, c)
    # little cream drawstring toggles dangling from the collar
    for side in (-1, 1):
        tx = 27 if side < 0 else 45
        cv.px(tx, 52, SNOW_BRIGHT)
        cv.px(tx, 53, SNOW)
        cv.px(tx, 54, GLOW if side < 0 else "#ffcf4a")
        cv.px(tx + (1 if side < 0 else -1), 53, "#8ea6dc")
    # white snow-cat / ice-crystal emblem on the left chest? keep small glacier zigzag
    for x, y, c in [(24, 49, "#a8fff0"), (25, 49, "#a8fff0"), (23, 50, "#a8fff0"), (48, 49, "#6fecd6"), (47, 49, "#6fecd6"), (49, 50, "#3cc9b2")]:
        if (x, y) in m:
            cv.px(x, y, c)


def gear_ice_skates(cv: Canvas):
    def one(flip: bool):
        def T(m):
            return flipx(m) if flip else m

        # blade + holder (draw behind boot)
        blade = T(rows_mask({78: (17, 35), 79: (18, 34)}) | {(16, 77)})
        holder = T(rows_mask({77: [(21, 23), (30, 32)]}))

        def blade_fill(x, y):
            lx = (72 - x) if flip else x
            if y == 79:
                return "#7088c4" if lx < 26 else "#5b73ad"
            if lx <= 19:
                return WHITE
            if lx <= 28:
                return SNOW_BRIGHT
            return "#b7cbee"

        cv.paint(dilate(blade, 1, False) - blade, "#101a44")
        cv.fill(blade, blade_fill)
        outlined(cv, holder, "#3c4a80", outline="#101a44")
        # boot
        boot = T(rows_mask({67: (25, 31), 68: (23, 33), 69: (22, 34), 70: (21, 34), 71: (20, 34),
                            72: (20, 35), 73: (20, 35), 74: (20, 35), 75: (20, 35), 76: (20, 35)}))

        def boot_fill(x, y):
            lx = (72 - x) if flip else x
            if y <= 69:
                # deep teal cuff
                if y == 67 or lx >= 30:
                    return "#1f9a99"
                if y == 68 and lx <= 28:
                    return "#7defdc"
                return "#3cc9b2"
            if lx >= 32 or y >= 75:
                return "#a9c0e8"
            if lx <= 23 and y <= 73:
                return WHITE
            if lx <= 25:
                return "#eaf3ff"
            return "#dbe8fb"

        outlined(cv, boot, boot_fill, outline="#101a44")
        # laces: criss-cross teal/ink pixels
        for i, (lx, ly) in enumerate([(26, 71), (28, 71), (27, 72), (29, 72), (25, 73), (27, 73), (28, 73), (30, 73), (26, 74), (28, 74)]):
            x = (72 - lx) if flip else lx
            if (x, ly) in boot:
                cv.px(x, ly, "#3c5a9e" if i % 2 == 0 else "#7fd8ff")
        # toe cap highlight
        for lx, ly, c in [(21, 72, WHITE), (22, 72, WHITE), (21, 73, WHITE), (22, 73, "#eaf3ff"), (21, 74, "#bfeeff")]:
            x = (72 - lx) if flip else lx
            if (x, ly) in boot:
                cv.px(x, ly, c)
        # ice sparkle on the blade
        for lx, ly, c in [(18, 78, WHITE), (19, 78, WHITE), (18, 78, WHITE), (33, 78, "#d6f4ff")]:
            x = (72 - lx) if flip else lx
            cv.px(x, ly, c)

    one(False)
    one(True)


def gear_trapper_cap(cv: Canvas):
    # ear flaps (behind the crown)
    flap_l = rows_mask({19: (17, 24), 20: (17, 24), 21: (17, 24), 22: (17, 23), 23: (17, 23), 24: (17, 23),
                        25: (17, 23), 26: (17, 23), 27: (18, 23), 28: (18, 23), 29: (18, 22), 30: (18, 22),
                        31: (19, 22), 32: (19, 22), 33: (19, 21), 34: (20, 21)})
    flap_r = flipx(flap_l)

    def flap_fill(x, y):
        if y >= 33:
            return "#2aa898" if x < 36 else "#1a7f7f"
        if (x <= 18 and x < 36) or (x >= 54 and x > 36):
            return SNOW_BRIGHT if y < 28 else SNOW
        if x >= 22 or x <= 50:
            # inner face of the flap (toward the cheek): fur lining
            return "#dbe8fb" if y < 28 else "#b7cbee"
        return "#3ecfb8" if x < 36 else "#2fb5a2"

    outlined(cv, flap_l, flap_fill, outline="#072226")
    outlined(cv, flap_r, flap_fill, outline="#072226")
    # fur flecks on flaps
    for x, y, c in [(17, 22, "#ffffff"), (18, 25, "#ffffff"), (17, 29, SNOW), (55, 22, SNOW_BRIGHT), (54, 25, SNOW_BRIGHT), (55, 29, SNOW),
                    (22, 23, "#a9c0e8"), (21, 26, "#a9c0e8"), (21, 29, "#8fa9e0"), (50, 23, "#a9c0e8"), (51, 26, "#8fa9e0"), (51, 29, "#8fa9e0"),
                    (19, 31, "#2aa898"), (52, 31, "#1a7f7f")]:
        cv.px(x, y, c)
    # tassels
    for xx in (20, 51):
        cv.px(xx, 35, "#ffe08a")
        cv.px(xx - 1, 36, PINK)
        cv.px(xx, 36, PINK)
        cv.px(xx + 1, 36, "#ff9fe4")
        cv.px(xx, 37, "#c948a8")
        cv.px(xx, 38, "#ff9fe4")
        cv.px(xx - 1, 37, "#c948a8" if xx < 36 else PINK)

    # crown dome
    crown = rows_mask({5: (30, 42), 6: (27, 45), 7: (24, 48), 8: (22, 50), 9: (21, 51), 10: (20, 52),
                       11: (19, 53), 12: (19, 53), 13: (19, 53), 14: (19, 53), 15: (19, 53), 16: (19, 53),
                       17: (19, 53), 18: (19, 53), 19: (19, 53), 20: (21, 51)})

    def crown_fill(x, y):
        if x >= 48:
            return "#1f9a99"
        if x >= 44:
            return "#27ada0"
        if x <= 24 and y <= 12:
            return "#7defdc"
        if y <= 7 and 29 <= x <= 42:
            return "#8ff5e2" if x <= 36 else "#5ce6cc"
        return TEAL

    outlined(cv, crown, crown_fill, outline="#072226")
    # vertical knit seams
    for x in (25, 30, 42, 47):
        for y in range(5, 16):
            if (x, y) in crown and (x + y) % 2 == 0:
                cv.px(x, y, "#16877f" if x > 30 else "#2fb5a2")
    # snow highlight on top-left dome
    for x, y, c in [(27, 7, "#b6fff0"), (28, 7, "#b6fff0"), (28, 8, "#7defdc"), (24, 10, "#7defdc"), (25, 9, "#b6fff0"), (23, 11, "#7defdc")]:
        if (x, y) in crown:
            cv.px(x, y, c)

    # folded-up front panel (deep teal) with a gold star badge
    flap = rows_mask({10: (29, 43), 11: (27, 45), 12: (26, 46), 13: (25, 47), 14: (25, 47), 15: (25, 47), 16: (26, 46)})

    def front_fill(x, y):
        if y == 10:
            return "#3ecfb8"
        if x >= 44:
            return "#146e70"
        if x >= 40:
            return "#1a8082"
        if y == 16:
            return "#0f5a5e"
        return "#1f8f8f"

    outlined(cv, flap, front_fill, outline="#072226")
    # stitched border inside the panel
    for x, y in [(27, 12), (28, 12), (29, 12), (44, 12), (43, 12), (42, 12), (27, 15), (28, 15), (29, 15), (44, 15), (43, 15), (42, 15)]:
        if (x, y) in flap:
            cv.px(x, y, "#0f5a5e")
    # 5-point gold star badge, centred at x = 36
    star_bitmap = [
        "...#...",
        "..###..",
        "#######",
        ".#####.",
        "..###..",
        ".##.##.",
        ".#...#.",
    ]
    star = set()
    for j, row in enumerate(star_bitmap):
        for i, ch in enumerate(row):
            if ch == "#":
                star.add((33 + i, 10 + j))
    cv.paint(dilate(star, 1, False) - star, "#0d3b3c")
    for x, y in star:
        col = GLOW
        if y <= 11 or (x <= 35 and y <= 14):
            col = "#fff6d0"
        elif y >= 15 and x >= 36:
            col = FIRE
        cv.px(x, y, col)
    cv.px(36, 13, "#ffffff")
    cv.px(35, 13, "#fff6d0")

    # fur brim (fluffy band across the forehead top)
    brim = rows_mask({16: (21, 51), 17: (18, 54), 18: (17, 55), 19: (16, 56), 20: (16, 56), 21: (17, 55)})
    brim |= {(x, 22) for x in range(19, 54) if x % 4 in (1, 2)}
    brim |= {(x, 21) for x in range(17, 56) if x % 4 in (0, 1, 2)}
    brim = {p for p in brim if p[1] < 23}

    def brim_fill(x, y):
        if y >= 21:
            return "#a9c0e8" if x > 36 else "#c3d4f0"
        if y == 20:
            return SNOW if x > 40 else "#dbe8fb"
        if y in (17, 18) and x < 44:
            return "#ffffff"
        if (x * 7 + y * 3) % 5 == 0:
            return "#dbe8fb"
        if x >= 50:
            return "#b7cbee"
        return SNOW_BRIGHT

    outlined(cv, brim, brim_fill, outline="#072226")
    # a few fur tufts on the brim ends
    for x, y in [(17, 19), (18, 20), (54, 19), (53, 20)]:
        if (x, y) in brim:
            cv.px(x, y, "#ffffff" if x < 36 else "#dbe8fb")


def gear_snowflake_charm(cv: Canvas):
    # cord in a V
    cord_l = []
    x, y = 22, 47
    pts = [(22, 47), (23, 48), (25, 49), (27, 50), (29, 51), (31, 52), (33, 53), (35, 54), (36, 55)]
    for i, (x, y) in enumerate(pts):
        cord_l.append((x, y))
    cord = set(cord_l) | {(x, y + 1) for (x, y) in cord_l if x < 36} | flipx(set(cord_l)) | {(36, 55), (36, 54)}
    cv.paint(dilate(cord, 1, False) - cord, "#14224f")
    cv.paint(cord, SNOW)
    for i, (x, y) in enumerate(cord_l[1:-1]):
        if i in (1, 3, 5):
            cv.px(x, y, GLOW)
            cv.px(72 - x, y, "#ffcf4a")
    # bail ring
    cv.px(36, 55, TEAL)
    cv.px(35, 55, "#2fb5a2")
    cv.px(37, 55, "#1f8a8a")

    # snowflake pendant centred (36, 61)
    cx, cy = 36, 61
    flake = set()

    dirs = [(1, 0), (0, 1), (1, 1), (1, -1)]
    for dx_, dy_ in dirs:
        for t in range(1, 6):
            flake.add((cx + dx_ * t, cy + dy_ * t))
            flake.add((cx - dx_ * t, cy - dy_ * t))
    # branches: at radius 3 and 4 on each diagonal direction add side ticks
    for dx_, dy_ in [(1, 1), (1, -1)]:
        for sgn in (1, -1):
            bx, by = cx + dx_ * 3 * sgn, cy + dy_ * 3 * sgn
            flake.add((bx + sgn, by))
            flake.add((bx, by + (sgn if dy_ > 0 else -sgn)))
            # second pair further out
            bx, by = cx + dx_ * 4 * sgn, cy + dy_ * 4 * sgn
            flake.add((bx + sgn, by))
            flake.add((bx, by + (sgn if dy_ > 0 else -sgn)))
    # horizontal branches: on the horizontal arms, add diagonal ticks at radius 3
    for sgn in (1, -1):
        bx, by = cx + 3 * sgn, cy
        flake.add((bx, by - 1))
        flake.add((bx, by + 1))
        bx, by = cx + 4 * sgn, cy
        flake.add((bx, by - 1))
        flake.add((bx, by + 1))
    # vertical branches: diagonal ticks at radius 3-4
    for sgn in (1, -1):
        bx, by = cx, cy + 3 * sgn
        flake.add((bx - 1, by))
        flake.add((bx + 1, by))
        bx, by = cx, cy + 4 * sgn
        flake.add((bx - 1, by))
        flake.add((bx + 1, by))
    # chunky cluster radius 6
    flake = {(x, y) for x, y in flake if abs(x - cx) + abs(y - cy) <= 9 and max(abs(x - cx), abs(y - cy)) <= 6}
    cv.paint(dilate(flake, 1, True) - flake, "#173a86")

    def flake_fill(x, y):
        if (x - cx) + (y - cy) > 2:
            return "#a8dcff"
        if (x - cx) + (y - cy) > -1:
            return "#d6f4ff"
        return WHITE

    cv.fill(flake, flake_fill)
    # centre gem
    for x, y, c in [(35, 60, "#c2a8ff"), (36, 60, VIOLET), (35, 61, VIOLET), (36, 61, "#6f48c9"), (35, 60, "#e6dcff")]:
        cv.px(x, y, c)
    # tips glint
    for x, y in [(cx, cy - 5), (cx + 5, cy), (cx - 5, cy)]:
        if (x, y) in flake:
            cv.px(x, y, ICE)
    # tiny sparkles
    for x, y in [(45, 53), (27, 55), (48, 69), (25, 68)]:
        cv.px(x, y, SNOW_BRIGHT)


def gear_pitching_glove(cv: Canvas):
    # big chunky cream/brown baseball mitt: thumb lobe, four finger stalls, deep pocket
    thumb = rows_mask({51: (51, 54), 52: (49, 54), 53: (48, 54), 54: (47, 54),
                       **{y: (46, 54) for y in range(55, 61)}, 61: (47, 53), 62: (48, 53), 63: (50, 52)})
    fingers = [
        rows_mask({42: (55, 57), 43: (54, 58), **{y: (54, 58) for y in range(44, 53)}}),
        rows_mask({40: (60, 62), 41: (59, 63), **{y: (59, 63) for y in range(42, 53)}}),
        rows_mask({41: (65, 67), 42: (64, 68), **{y: (64, 68) for y in range(43, 54)}}),
        rows_mask({45: (68, 69), 46: (67, 70), **{y: (67, 70) for y in range(47, 55)}}),
    ]
    palm = rows_mask({50: (54, 68), **{y: (52, 69) for y in range(51, 63)}, 63: (54, 67), 64: (57, 64)})

    def thumb_fill(x, y):
        if x <= 48 and y <= 58:
            return "#fff8e6"
        if x <= 48:
            return "#fff1d6"
        if x >= 52 and y >= 58:
            return "#c9a774"
        if y >= 61:
            return "#d2b27e"
        if x >= 50:
            return "#e2c89c"
        return "#f0dcb6"

    outlined(cv, thumb, thumb_fill, outline="#2a1608")

    for idx, fm in enumerate(fingers):
        top = min(y for x, y in fm)
        left = min(x for x, y in fm)
        right = max(x for x, y in fm)

        def ff(x, y, top=top, left=left, right=right, idx=idx):
            if y <= top + 1 and x <= left + 2:
                return "#fff8e6"
            if x >= right and y >= top + 2:
                return "#c39a66" if idx >= 2 else "#cfa97a"
            if y >= 51:
                return "#e0c79c"
            if x == left and y <= top + 4:
                return "#fff1d6"
            return "#f3e2bf"

        outlined(cv, fm, ff, outline="#2a1608")
        cv.px(left + 1, top, "#fff8e6")
        cv.px(left, top + 1, "#fff8e6")

    def palm_fill(x, y):
        if y >= 62 or x >= 68:
            return "#c39a66"
        if y >= 60 or x >= 66:
            return "#d2b27e"
        if y >= 58:
            return "#e2c89c"
        if x <= 55:
            return "#fff6dc"
        if x <= 57 and y <= 55:
            return "#fff1d6"
        return "#f3e2bf"

    outlined(cv, palm, palm_fill, outline="#2a1608")

    # deep pocket hollow in the middle of the palm
    pocket = ellipse(60.0, 57.5, 4.4, 4.8)
    for x, y in sorted(pocket):
        if x >= 62 or y >= 60:
            cv.px(x, y, "#a97a48")
        elif x <= 58 and y <= 57:
            cv.px(x, y, "#c39a66")
        else:
            cv.px(x, y, "#b98a56")
    for x, y in sorted(pocket):
        # dark inner rim on the right/bottom, light lip on the left/top
        if (x + 1, y) not in pocket or (x, y + 1) not in pocket:
            if x >= 61 or y >= 60:
                cv.px(x, y, "#7a4e2a")
    for x, y in [(56, 54), (55, 55), (55, 56), (55, 57), (55, 58), (55, 59), (55, 60), (56, 61), (57, 62)]:
        if (x, y) not in pocket:
            cv.px(x, y, "#fff8e6")
    # pocket bottom highlight arc
    for x, y in [(58, 55), (59, 54), (60, 54), (61, 55)]:
        if (x, y) in pocket:
            cv.px(x, y, "#cba073")

    # rawhide lacing: bold brown X-ladder along the thumb/palm seam
    def lace_x(cx, cy):
        for dx_, dy_, col in [(-1, -1, "#c9834a"), (0, -1, "#8f5026"), (1, -1, "#c9834a"),
                              (-1, 0, "#8f5026"), (0, 0, "#c9834a"), (1, 0, "#8f5026"),
                              (-1, 1, "#c9834a"), (0, 1, "#8f5026"), (1, 1, "#c9834a")]:
            cv.px(cx + dx_, cy + dy_, col)

    lace_x(54, 53)
    lace_x(54, 56)
    lace_x(54, 59)
    lace_x(55, 62)

    # horizontal rawhide stitches across the finger bases (the webbing)
    for x0 in (56, 60, 64, 67):
        for k, col in enumerate(["#c9834a", "#8f5026", "#c9834a"]):
            cv.px(x0 + k, 49, "#2a1608")
            cv.px(x0 + k, 50, col)
            cv.px(x0 + k, 51, "#8f5026" if col == "#c9834a" else "#c9834a")

    # outer-edge whip stitches on the pinky side
    for y in range(48, 55, 2):
        cv.px(71, y, "#c9834a")
        cv.px(70, y, "#8f5026")

    # wrist strap at the heel
    for x, y, c in [(56, 63, "#c9834a"), (57, 63, "#8f5026"), (58, 63, "#c9834a"), (59, 63, "#8f5026"),
                    (60, 63, "#c9834a"), (61, 63, "#8f5026"), (62, 63, "#c9834a"), (63, 63, "#8f5026"),
                    (64, 63, "#c9834a"), (65, 62, "#8f5026"), (58, 62, "#8f5026"), (62, 62, "#c9834a")]:
        cv.px(x, y, c)
    # thumb tip highlight + heel highlight
    for x, y, c in [(47, 56, "#fff8e6"), (48, 55, "#fff8e6"), (47, 57, "#fff8e6"), (48, 56, "#fff8e6"),
                    (59, 61, "#fff1d6"), (60, 61, "#fff1d6")]:
        cv.px(x, y, c)


def gear_slush_slinger(cv: Canvas):
    # chunky toy snowball blaster held at the right flipper, aimed right
    # --- grip: angled down-left, deep indigo with highlight ---------------------
    grip = rows_mask({58: (56, 60), 59: (55, 60), 60: (55, 60), 61: (54, 59), 62: (54, 59),
                      63: (53, 58), 64: (53, 58), 65: (52, 57), 66: (53, 57), 67: (54, 56)})

    def grip_fill(x, y):
        if x >= 58:
            return "#231a66"
        if x <= 54:
            return "#7a68e0"
        if y in (60, 63, 66):
            return "#2c2178"
        return "#4636ad"

    outlined(cv, grip, grip_fill, outline="#0a0824")
    # trigger guard
    for x, y, c in [(59, 59, TEAL), (60, 60, TEAL), (61, 60, "#9ff5e2"), (61, 61, TEAL), (60, 62, TEAL_DARK), (59, 61, TEAL)]:
        cv.px(x, y, c)

    # --- pump foregrip under the barrel -----------------------------------------
    pump = rows_mask({56: (60, 65), 57: (60, 65), 58: (61, 64)})
    outlined(cv, pump, lambda x, y: "#9ff5e2" if y == 56 and x <= 63 else ("#3cc9b2" if y == 56 else ("#1f9a99" if y == 57 else "#12686c")), outline="#0a0824")

    # --- barrel ------------------------------------------------------------------
    barrel = rows_mask({45: (60, 65), 46: (58, 67), 47: (57, 68), 48: (56, 69), 49: (56, 69), 50: (56, 69),
                        51: (56, 69), 52: (56, 69), 53: (56, 69), 54: (56, 69), 55: (57, 68), 56: (58, 66)})

    def barrel_fill(x, y):
        if x >= 67:  # pink muzzle ring
            if x == 69 and 50 <= y <= 53:
                return "#16103a"  # muzzle opening
            if y <= 49:
                return "#ffa6e6"
            if y >= 53:
                return "#c948a8"
            return PINK
        if x == 66 and y >= 52:
            return "#c948a8"
        if 62 <= x <= 63:  # teal band
            if y <= 48:
                return "#d6fff5" if x == 62 else "#9ff5e2"
            if y >= 53:
                return TEAL_DARK
            return TEAL
        if y <= 47:
            return "#c2a8ff" if x <= 64 else VIOLET
        if y == 48:
            return "#a78bfa" if x <= 64 else "#9b86ff"
        if y <= 51:
            return "#7a5bd6"
        if y <= 53:
            return "#6141c0"
        if y == 54:
            return "#4d34a0"
        return "#3a2585"

    outlined(cv, barrel, barrel_fill, outline="#0a0824")
    # top sight nub
    for x, y, c in [(64, 44, PINK), (65, 44, PINK), (64, 43, "#ffa6e6"), (65, 43, PINK)]:
        cv.px(x, y, c)
    cv.px(64, 45, "#0a0824")
    cv.px(65, 45, "#0a0824")
    # barrel shine + highlight
    for x, y, c in [(60, 49, "#a78bfa"), (61, 49, "#a78bfa"), (64, 49, "#a78bfa"), (65, 49, "#9b86ff"),
                    (58, 50, "#a78bfa"), (66, 48, "#ffd0f2"), (68, 48, "#ffd0f2"), (62, 48, "#eafffb")]:
        if (x, y) in barrel:
            cv.px(x, y, c)
    # muzzle snow puffs
    for x, y, c in [(69, 47, SNOW_BRIGHT), (70, 46, SNOW), (70, 49, SNOW_BRIGHT), (69, 49, SNOW_BRIGHT),
                    (70, 52, SNOW), (69, 52, SNOW_BRIGHT), (69, 50, "#ffffff"), (70, 51, SNOW), (69, 46, "#ffffff"),
                    (70, 55, SNOW_BRIGHT)]:
        cv.px(x, y, c)

    # --- snowball chamber: white snowball inside a teal ring -----------------------
    ball = circle(54, 51, 6.0)
    cv.paint(dilate(ball, 1, True) - ball, "#0a0824")
    ring_b = ball - erode(ball, 2, True)
    core = erode(ball, 2, True)
    for x, y in ring_b:
        if y <= 48 and x <= 57:
            cv.px(x, y, "#9ff5e2" if (x + y) % 3 else "#d6fff5")
        elif y >= 54 or x >= 58:
            cv.px(x, y, TEAL_DARK if (x + y) % 3 else "#12686c")
        else:
            cv.px(x, y, TEAL)
    for x, y in core:
        if x >= 56 or y >= 54:
            cv.px(x, y, "#b9cdf2")
        elif x <= 51 and y <= 50:
            cv.px(x, y, "#ffffff")
        else:
            cv.px(x, y, SNOW_BRIGHT)
    for x, y, c in [(51, 48, "#ffffff"), (52, 48, "#ffffff"), (51, 49, "#ffffff"), (50, 50, "#ffffff"),
                    (57, 55, "#8ea6dc"), (58, 53, "#8ea6dc"), (55, 55, "#8ea6dc")]:
        if (x, y) in core:
            cv.px(x, y, c)
    # snowflake emblem on the snowball
    for dx_, dy_ in [(0, -2), (0, -1), (0, 0), (0, 1), (0, 2), (-1, 0), (1, 0), (-2, 0), (2, 0)]:
        cv.px(54 + dx_, 51 + dy_, ICE if (dx_, dy_) not in [(0, 0), (-1, 0), (0, -1), (0, 1)] else "#5bbdf5")
    cv.px(54, 51, "#7a5bd6")
    cv.px(53, 50, "#e6dcff")


def gear_snowmans_coat(cv: Canvas):
    rows = {48: (26, 46), 49: (24, 48), 50: (22, 50), 51: (21, 51), 52: (20, 52)}
    for y in range(53, 67):
        rows[y] = (20, 52)
    rows.update({67: (21, 51), 68: (22, 50), 69: (23, 49), 70: (24, 48), 71: (26, 46), 72: (28, 44)})
    m = rows_mask(rows)

    def fill(x, y):
        # rolled orange collar
        if y <= 51:
            if y == 48:
                return "#ffe08a" if x < 40 else FIRE
            if y == 51:
                return FIRE_DEEP if x >= 32 else FIRE
            if x >= 46:
                return FIRE_DEEP
            if x <= 26 and y == 49:
                return "#ffc46a"
            return FIRE
        # white snow-coat body with cool crescent shading
        col = "#f1f7ff"
        if x >= 48:
            col = "#b7c9ec"
        elif x >= 45:
            col = "#cfdcf3"
        elif x >= 42:
            col = "#e2ecfa"
        elif x <= 25:
            col = "#ffffff"
        # soft vertical quilting seams (padded coat)
        if x in (30, 42) and 53 <= y <= 68:
            col = "#dbe7fb" if x == 30 else "#c3d4f0"
        # horizontal quilt seams
        if y == 58:
            col = "#b7c9ec" if x < 46 else "#9fb6e2"
        elif y == 59:
            col = "#ffffff" if x < 40 else "#dbe7fb"
        if y == 64:
            col = "#b7c9ec" if x < 46 else "#9fb6e2"
        elif y == 65:
            col = "#ffffff" if x < 40 else "#dbe7fb"
        # lower shading into the hem
        if y == 68:
            col = "#a9bfe6" if x >= 36 else "#c3d4f0"
        if y >= 69:
            # chunky orange hem trim
            if y == 69:
                col = "#ffe08a" if 28 <= x <= 34 else (FIRE if x < 46 else FIRE_DEEP)
            elif y == 70:
                col = FIRE_DEEP if x < 46 else "#d95f22"
            elif y == 71:
                col = "#c2541c"
            else:
                col = "#8f3a16"
        # centre front opening seam
        if x == 36 and 52 <= y <= 68:
            col = "#9fb6e2" if y % 2 == 0 else "#c3d4f0"
        return col

    outlined(cv, m, fill, outline="#111a3c")
    # neat orange patch pockets
    for side in (-1, 1):
        pk = rows_mask({63: (25, 29), 64: (25, 29), 65: (25, 29), 66: (26, 28)})
        if side > 0:
            pk = flipx(pk)
        for x, y in pk:
            if y == 63:
                cv.px(x, y, "#ffe08a" if side < 0 else FIRE)
            elif y == 64:
                cv.px(x, y, FIRE if side < 0 else FIRE_DEEP)
            elif y == 65:
                cv.px(x, y, FIRE_DEEP if side < 0 else "#c2541c")
            else:
                cv.px(x, y, "#c2541c" if side < 0 else "#8f3a16")
        for x, y in pk:
            if (x, y + 1) in m and (x, y + 1) not in pk:
                cv.px(x, y + 1, "#9fb6e2")
    # coal buttons (3, chunky 3x3 with highlight)
    for by in (54, 60, 66):
        btn = rows_mask({by + 0: (35, 37), by + 1: (34, 38), by + 2: (35, 37)})
        btn = {p for p in btn if p in m}
        cv.paint(dilate(btn, 1, False) & m - btn, "#9fb6e2")
        cv.paint(btn, "#141d47")
        cv.px(35, by, "#56648f")
        cv.px(36, by, "#33478c")
        cv.px(35, by + 1, "#27356b")
    # snowy snowflake pin on the left chest
    for dx_, dy_ in [(0, -1), (0, 0), (0, 1), (-1, 0), (1, 0)]:
        cv.px(30 + dx_, 56 + dy_, ICE if (dx_, dy_) not in [(1, 0), (0, 1)] else "#3f8fe6")
    cv.px(30, 56, "#ffffff")
    # collar highlights
    for x, y in [(25, 49), (26, 49), (27, 50), (28, 50)]:
        cv.px(x, y, "#fff3c8")
    for x, y in [(45, 50), (46, 50), (47, 51)]:
        cv.px(x, y, "#d95f22")
    # fur-like fluff at the collar edge
    for x, y in [(23, 52), (24, 52), (25, 52)]:
        cv.px(x, y, "#ffffff")
    for x, y in [(47, 52), (48, 52), (49, 52)]:
        cv.px(x, y, "#e2ecfa")


def gear_springy_snowshoes(cv: Canvas):
    def one(flip: bool):
        def T(m):
            return flipx(m) if flip else m

        # oval frame (left shoe centred near x=25)
        frame = T(rows_mask({
            71: (22, 29),
            72: (19, 32),
            73: (17, 33),
            74: (15, 34),
            75: (14, 35),
            76: (14, 35),
            77: (15, 35),
            78: (17, 34),
            79: (20, 31),
        }))
        inner = T(rows_mask({
            72: (23, 28),
            73: (20, 31),
            74: (18, 32),
            75: (17, 33),
            76: (17, 33),
            77: (18, 33),
            78: (20, 32),
        }))
        # outer outline
        cv.paint(dilate(frame, 1, True) - frame, "#3a2008")

        def rim_fill(x, y):
            lx = (72 - x) if flip else x
            if y >= 78 or lx >= 33:
                return "#e09a1f"
            if y <= 73 and lx <= 30:
                return "#fff3a8"
            return "#ffd23f"

        cv.fill(frame, rim_fill)
        # dark mesh interior with one tidy diagonal weave
        cv.fill(inner, "#14224f")
        for x, y in inner:
            lx = (72 - x) if flip else x
            if (lx + y) % 4 == 0:
                cv.px(x, y, "#3d5a9e")
            elif (lx + y) % 4 == 2 and y in (73, 78):
                cv.px(x, y, "#2a3f7c")
        # red spring coil running toe to heel through the middle (clear zigzag)
        for lx in range(17, 34):
            x = (72 - lx) if flip else lx
            if lx % 2 == 0:
                y_a, y_b = 74, 76
            else:
                y_a, y_b = 76, 74
            if (x, 75) in inner:
                cv.px(x, 75, "#ff5a5a" if lx % 4 < 2 else "#ff8f6a")
            if (x, y_a) in inner:
                cv.px(x, y_a, "#ffb199" if y_a == 74 else "#c42f3c")
            if (x, 76) in inner and lx % 2 == 0:
                cv.px(x, 76, "#c42f3c")
            if (x, 74) in inner and lx % 2 == 1:
                cv.px(x, 74, "#ffb199")
        # toe & heel bindings (cream straps, 2px)
        for lx0 in (21, 29):
            for lx in (lx0, lx0 + 1):
                for ly in range(73, 79):
                    if (lx + ly) % 2 == 0:
                        cv.px((72 - lx) if flip else lx, ly, "#eaf3ff" if lx == lx0 and ly < 75 else "#c7d6f5")
                    elif (lx, ly) in inner:
                        cv.px((72 - lx) if flip else lx, ly, "#8ea6dc")
        # rim shine
        for lx, ly, c in [(16, 75, "#fff3a8"), (17, 74, "#fff3a8"), (18, 73, "#ffffff"), (19, 73, "#fff3a8"),
                          (15, 76, "#ffd23f"), (22, 71, "#fff3a8"), (23, 71, "#fff3a8"), (24, 71, "#ffd23f")]:
            cv.px((72 - lx) if flip else lx, ly, c)
        # spring ends poking out at the heel
        for lx, ly, c in [(35, 75, "#ff8f6a"), (36, 76, "#ff5a5a"), (36, 75, "#ff5a5a"), (35, 77, "#c42f3c")]:
            cv.px((72 - lx) if flip else lx, ly, c)
        # buckle where the binding crosses the rim
        for lx, ly in [(21, 75), (22, 76), (29, 75), (30, 76)]:
            x = (72 - lx) if flip else lx
            cv.px(x, ly, "#ffe08a")

    one(False)
    one(True)


GEAR_DRAWERS = {
    "bobble_beanie": gear_bobble_beanie,
    "warm_scarf": gear_warm_scarf,
    "wool_mittens": gear_wool_mittens,
    "hot_skillet": gear_hot_skillet,
    "chunky_sweater": gear_chunky_sweater,
    "toasty_slippers": gear_toasty_slippers,
    "ice_crown": gear_ice_crown,
    "icicle_necklace": gear_icicle_necklace,
    "frostbite_gauntlet": gear_frostbite_gauntlet,
    "frozen_fish": gear_frozen_fish,
    "glacier_vest": gear_glacier_vest,
    "ice_skates": gear_ice_skates,
    "trapper_cap": gear_trapper_cap,
    "snowflake_charm": gear_snowflake_charm,
    "pitching_glove": gear_pitching_glove,
    "slush_slinger": gear_slush_slinger,
    "snowmans_coat": gear_snowmans_coat,
    "springy_snowshoes": gear_springy_snowshoes,
}

ITEM_IDS = list(GEAR_DRAWERS.keys())

FRAME_BUILDERS = [
    ("penguin_idle_0", frame_idle_0),
    ("penguin_idle_1", frame_idle_1),
    ("penguin_walk_0", lambda: frame_walk(0)),
    ("penguin_walk_1", lambda: frame_walk(1)),
    ("penguin_walk_2", lambda: frame_walk(2)),
    ("penguin_walk_3", lambda: frame_walk(3)),
    ("penguin_shiver_0", lambda: frame_shiver(0)),
    ("penguin_shiver_1", lambda: frame_shiver(1)),
    ("penguin_cold_0", lambda: frame_cold(0)),
    ("penguin_cold_1", lambda: frame_cold(1)),
    ("penguin_downed", frame_downed),
    ("penguin_frozen", frame_frozen),
    ("penguin_frost_overlay", frame_frost_overlay),
]


def build_all():
    frames = {}
    for key, builder in FRAME_BUILDERS:
        frames[key] = builder()
    gears = {}
    for item_id in ITEM_IDS:
        cv = Canvas()
        GEAR_DRAWERS[item_id](cv)
        gears[item_id] = cv
    return frames, gears


# ---------------------------------------------------------------------------
# Output + contact sheet
# ---------------------------------------------------------------------------


def save_outputs(frames, gears):
    SPRITE_DIR.mkdir(parents=True, exist_ok=True)
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    for key, cv in frames.items():
        cv.img.save(SPRITE_DIR / f"{key}.png")
    for item_id, cv in gears.items():
        cv.img.save(SPRITE_DIR / f"gear_{item_id}.png")


def load_font(size: int):
    for name in ("segoeui.ttf", "arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    return ImageFont.load_default()


def build_contact_sheet(frames, gears) -> Image.Image:
    scale = 2
    sw, sh = W * scale, H * scale
    pad = 12
    label_h = 22
    cell_w = sw + pad * 2
    cell_h = sh + label_h + pad
    cols = 6
    bg = hx("#0d1330")
    panel = hx("#18224f")
    panel_edge = hx("#27356b")
    text = hx("#eaf1ff")
    text_dim = hx("#aebce0")
    accent = hx("#7fd8ff")
    gold = hx("#ffe08a")

    font = load_font(14)
    font_small = load_font(12)
    font_title = load_font(20)

    sections = [
        ("PENGUIN FRAMES  (72x84, anchor 0.5 / 0.94)", [(key, frames[key], None) for key, _ in FRAME_BUILDERS], accent),
        ("GEAR ON IDLE PENGUIN", [(f"gear_{iid}", gears[iid], frames["penguin_idle_0"]) for iid in ITEM_IDS], gold),
        ("GEAR OVERLAYS STANDALONE", [(f"gear_{iid}", gears[iid], None) for iid in ITEM_IDS], accent),
    ]

    total_rows = sum((len(items) + cols - 1) // cols for _, items, _ in sections)
    margin = 24
    title_band = 46
    section_head = 30
    width = margin * 2 + cols * cell_w
    height = margin * 2 + title_band + len(sections) * section_head + total_rows * cell_h + 10
    sheet = Image.new("RGBA", (width, height), bg)
    draw = ImageDraw.Draw(sheet)

    # subtle night gradient bands (flat pixel bands, no blur)
    for y in range(0, height, 4):
        t = y / height
        c = mix("#0d1330", "#060a1c", t * 0.7)
        draw.rectangle([0, y, width, y + 3], fill=hx(c))
    # aurora hint strips at the top
    draw.rectangle([0, 0, width, 3], fill=hx("#4be0c0"))
    draw.rectangle([0, 3, width, 5], fill=hx("#9b6bff"))
    draw.rectangle([width // 3, 5, width, 7], fill=hx("#ff7ad9"))

    draw.text((margin, margin - 4), "ICICLE BREAK  ·  PENGUIN SPRITE SHEET", font=font_title, fill=text)
    draw.text((margin, margin + 22), "Blue-hour aurora chibi penguin  ·  13 frames + 18 gear overlays  ·  2x nearest preview  ·  transparent sprites shown on night panel",
              font=font_small, fill=text_dim)

    y = margin + title_band
    for title, items, head_col in sections:
        draw.text((margin, y + 4), title, font=font, fill=head_col)
        draw.rectangle([margin, y + 22, width - margin, y + 22], fill=panel_edge)
        y += section_head
        for idx, (label, cv, base) in enumerate(items):
            col = idx % cols
            row = idx // cols
            x0 = margin + col * cell_w
            y0 = y + row * cell_h
            # panel background
            draw.rectangle([x0, y0, x0 + cell_w - 4, y0 + cell_h - 4], fill=panel)
            draw.rectangle([x0, y0, x0 + cell_w - 4, y0 + 1], fill=panel_edge)
            draw.rectangle([x0, y0, x0 + 1, y0 + cell_h - 4], fill=panel_edge)
            # checker-ish snow ground hint
            gx0 = x0 + pad
            gy0 = y0 + 6
            draw.rectangle([gx0, gy0, gx0 + sw - 1, gy0 + sh - 1], fill=hx("#101a3e"))
            # faint ground line at pivot y=79
            py = gy0 + int(79 * scale)
            for gx in range(gx0 + 8, gx0 + sw - 8, 4):
                draw.point((gx, py), fill=hx("#27356b"))
            comp = cv.copy()
            if base is not None:
                comp = base.copy()
                comp.over(cv)
            big = comp.img.resize((sw, sh), Image.NEAREST)
            sheet.alpha_composite(big, (gx0, gy0))
            tw = draw.textlength(label, font=font_small)
            draw.text((x0 + (cell_w - 4 - tw) / 2, gy0 + sh + 4), label, font=font_small, fill=text if base is None else gold)
        y += ((len(items) + cols - 1) // cols) * cell_h
    return sheet


def main():
    frames, gears = build_all()
    save_outputs(frames, gears)
    sheet = build_contact_sheet(frames, gears)
    sheet.save(PREVIEW_PATH)
    print(f"wrote {len(frames)} penguin frames + {len(gears)} gear overlays to {SPRITE_DIR}")
    print(f"wrote contact sheet {PREVIEW_PATH} ({sheet.width}x{sheet.height})")


if __name__ == "__main__":
    main()
