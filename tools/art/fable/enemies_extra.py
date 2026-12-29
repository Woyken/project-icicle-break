#!/usr/bin/env python3
"""Fable-style enemy / boss / projectile frames (1 native px, 112px grid etc)."""
from __future__ import annotations

from .world import (
    Canvas, C, INK, NIGHT_D, NIGHT, INDIGO, BLUE, BLUE_L, W, W_HI, S, S_MID, S_DEEP,
    TEAL, TEAL_L, TEAL_D, TEAL_DD, PURPLE, PURPLE_L, PURPLE_D, PURPLE_DD, PINK, PINK_L, PINK_D, PINK_DD,
    FIRE, FIRE_L, FIRE_HI, FIRE_D, FIRE_DD, FIRE_RED, ICE_L, ICE, ICE_M, ICE_D, ICE_DD, ICE_DDD,
    WOOD_L, WOOD, WOOD_D, WOOD_DD, GOLD, GOLD_L, GOLD_D,
)
from .chars import (
    make_flea, make_thief, make_shaman, make_boss, make_mote, make_snowball, make_frostball,
    make_icicle, make_slush, make_fish,
)
from PIL import Image


def shifted(im, dx=0, dy=0, fill_frame=True):
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    out.alpha_composite(im, dest=(dx, dy)) if dx >= 0 and dy >= 0 else out.paste(im, (dx, dy), im)
    return out


def shift_up(im, dy=1):
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    for y in range(im.height):
        for x in range(im.width):
            if y >= dy:
                out.putpixel((x, y - dy), im.getpixel((x, y)))
    return out


def put(im, x, y, col):
    if isinstance(col, str):
        h = col.lstrip("#")
        col = (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 255)
    if 0 <= x < im.width and 0 <= y < im.height:
        im.putpixel((x, y), col)


def draw_mask(im, x0, y0, patch):
    cmap = {"O": INK, "i": ICE_L, "I": ICE, "D": ICE_D, "T": TEAL, "t": TEAL_L}
    for dy, line in enumerate(patch):
        for dx, ch in enumerate(line):
            if ch != ".":
                put(im, x0 + dx, y0 + dy, cmap.get(ch, ch))


# ------------------------------------------------------------------ flea
def flea(alt=0):
    im = make_flea().im
    if alt == 0:
        return im
    # hop frame: lift 1 px, move antenna sparks, one foot tucked
    out = shift_up(im, 1)
    for (x, y, col) in [(9, 2, "#8df2e2"), (10, 2, "#ffffff"), (20, 2, "#8df2e2"), (21, 3, "#35cdbf")]:
        put(out, x, y, col)
    put(out, 25, 22, "#ffffff")
    put(out, 2, 20, "#c4f0ff")
    return out


# ------------------------------------------------------------------ thief
def thief(mode="idle0"):
    im = make_thief().im
    if mode == "idle0":
        return im
    if mode == "idle1":
        out = shift_up(im, 1)
        # orb shimmer
        put(out, 20, 29, "#fff0b8")
        put(out, 26, 33, "#ffe38a")
        put(out, 44 - 21, 31, "#ffe38a")
        return out
    # grab frames: glowing orb pulse + narrowed happy eyes
    out = shift_up(im, 0 if mode == "grab_0" else 1)
    # happy squint: replace inner eye top pixels with face colour and add arc
    for x0, y0, col in [(13, 15, "#9a86e0"), (15, 15, "#9a86e0"), (27, 15, "#9a86e0"), (29, 15, "#9a86e0")]:
        # careful: only recolour dark eye pixel if still eye ink
        if out.getpixel((x0, y0))[:3] == INK[:3]:
            put(out, x0, y0, col)
    # orb rays
    rays = [(16, 30, FIRE_HI), (20, 27, GOLD_L), (28, 30, GOLD), (33, 35, FIRE_L), (33, 27, GOLD_L), (15, 36, FIRE_L),
            (17, 37, GOLD), (29, 39, FIRE_L)] if mode == "grab_0" else [(18, 29, GOLD_L), (23, 27, FIRE_HI), (34, 30, GOLD),
                                                                   (30, 38, FIRE_L), (16, 38, GOLD_L), (13, 33, FIRE_L)]
    for (x, y, col) in rays:
        put(out, x, y, col)
    return out


# ------------------------------------------------------------------ shaman
def shaman(mode="idle0"):
    im = make_shaman().im
    if mode == "idle0":
        return im
    if mode == "idle1":
        out = shift_up(im, 1)
        put(out, 40, 24, "#ffffff")
        put(out, 43, 26, "#8df2e2")
        return out
    # cast pose: staff orb flaring with frost pixels
    out = im.copy()
    for (x, y, col) in [(35, 25, ICE_L), (36, 24, W_HI), (34, 27, ICE), (36, 22, ICE_L), (44, 21, ICE_L), (46, 23, ICE),
                        (47, 26, ICE_D), (46, 28, ICE), (44, 29, ICE_L), (35, 29, ICE_D), (37, 30, ICE), (38, 22, W_HI),
                        (43, 20, ICE_L), (32, 26, ICE_L), (45, 31, TEAL_L), (33, 31, TEAL_L)]:
        put(out, x, y, col)
    # eyes glow cyan
    put(out, 16, 23, ICE_L)
    put(out, 28, 23, ICE_L)
    put(out, 17, 22, ICE_L)
    put(out, 29, 22, ICE_L)
    return out


# ------------------------------------------------------------------ boss
def boss(mode="idle0"):
    base = make_boss().im
    if mode == "idle0":
        return base
    if mode == "idle1":
        out = shift_up(base, 1)
        # glow belly rune again
        put(out, 56, 77, TEAL_L)
        put(out, 56, 78, TEAL)
        return out
    out = base.copy()
    if mode == "roar":
        # huge open roar mouth + icy breath blocks streaming right
        # clear closed mouth region
        for y in range(58, 70):
            for x in range(43, 70):
                put(out, x, y, W if y < 61 else (S if y > 66 else NIGHT_D))
        mouth = Canvas(112, 112)
        mouth.im = out
        mouth.px = out.load()
        m = mouth.ellipse_mask(56, 62, 16, 8)
        mouth.paint(m, lambda x, y: NIGHT_D if y < 63 else (FIRE_RED if y < 67 else FIRE_DD))
        for x in range(44, 68):
            put(out, x, 59, INK)
            put(out, x, 67, INK)
        for (x, y) in [(46, 60), (47, 60), (48, 61), (47, 62), (64, 60), (65, 60), (66, 61), (65, 62)]:
            put(out, x, y, W_HI)
        # icy breath chunks
        for (x, y, cols) in [(70, 52, "IIII"), (74, 56, "IIIIII"), (70, 60, "iiIIII"), (76, 62, "iiIIII"), (73, 68, "IIII"),
                             (80, 47, "iiII"), (82, 58, "iIIII"), (72, 44, "III")]:
            for k, ch in enumerate(cols):
                col = {"I": ICE, "i": ICE_L}[ch]
                put(out, x + k, y, col)
        # narrowed eyes
        for (x0, y0) in [(38, 38), (66, 38)]:
            for dx in range(7):
                for dy in range(5):
                    if dy < 2:
                        put(out, x0 + dx, y0 + dy, INK)
        return out
    if mode == "charge":
        # leaning forward: trail clouds left side, lowered brow, bright eyes
        out = base.copy()
        # shove head/upper body left 2 px? subtle shear on rows 20..55
        src = base.copy()
        for y in range(18, 56):
            for x in range(112):
                put(out, x, y, (0, 0, 0, 0))
        for y in range(18, 56):
            for x in range(112):
                if src.getpixel((x, y))[3] > 0:
                    put(out, max(0, x - 2), y, src.getpixel((x, y)))
        # icy speed blocks trailing left
        for (x, y, cols) in [(1, 38, "III"), (3, 48, "IIII"), (0, 60, "iiII"), (4, 70, "IIII"), (2, 82, "iiiII")]:
            for k, ch in enumerate(cols):
                put(out, x + k, y, ICE_L if ch == "i" else ICE)
        for (x, y) in [(38, 39), (39, 39), (70, 39), (71, 39)]:
            put(out, x, y, ICE_L)
        return out
    if mode == "slam":
        # crouched slam: squash lower half up? add ground shock shards + open mouth
        out = base.copy()
        # closed mouth open snarl
        for x in range(47, 66):
            put(out, x, 61, INK)
            put(out, x, 62, INK)
        for (x, y) in [(50, 63), (51, 63), (54, 63), (55, 63), (58, 63), (59, 63), (62, 63), (63, 63)]:
            put(out, x, y, W_HI)
        # ground shock crystals at both bottom corners
        for (x0, y0, patch) in [
            (4, 86, ["..OO..", ".OiIO.", "OiIIIO", "OIIIDO", ".OOOO."]),
            (94, 86, ["..OO..", ".OiIO.", "OiIIIO", "OIIIDO", ".OOOO."]),
            (26, 98, [".OO.", "OiIO", "OIIO"]),
            (74, 98, [".OO.", "OiIO", "OIIO"]),
        ]:
            draw_mask(out, x0, y0, patch)
        # fists flare cyan
        for (x, y) in [(10, 88), (14, 88), (92, 88), (96, 88), (100, 88)]:
            put(out, x, y, TEAL_L)
        return out
    return base


# ------------------------------------------------------------------ projectiles
def make_proj_shard():
    c = Canvas(14, 8)
    m = c.poly_mask([(1, 4), (12, 1), (13, 3), (6, 5), (3, 7)])
    c.paint(m, lambda x, y: ICE_L if y < 3 else (ICE if y < 5 else ICE_D))
    c.set(11, 2, W_HI)
    c.set(5, 3, ICE_L)
    c.outline(INK)
    return c.im


def make_mote_frame(alt=0):
    im = make_mote().im
    if alt == 0:
        return im
    out = im.copy()
    for (x, y, col) in [(7, 0, "#fff0b8"), (8, 1, "#ffe38a"), (10, 2, "#fff0b8"), (5, 2, "#ffab3d"), (11, 9, "#ffab3d")]:
        put(out, x, y, col)
    return out


ENEMIES = {
    "flea_0": lambda: flea(0),
    "flea_1": lambda: flea(1),
    "thief_0": lambda: thief("idle0"),
    "thief_1": lambda: thief("idle1"),
    "thief_grab_0": lambda: thief("grab_0"),
    "thief_grab_1": lambda: thief("grab_1"),
    "shaman_0": lambda: shaman("idle0"),
    "shaman_1": lambda: shaman("idle1"),
    "shaman_cast": lambda: shaman("cast"),
    "mote_0": lambda: make_mote_frame(0),
    "mote_1": lambda: make_mote_frame(1),
}

BOSS = {
    "boss_0": lambda: boss("idle0"),
    "boss_1": lambda: boss("idle1"),
    "boss_roar": lambda: boss("roar"),
    "boss_charge": lambda: boss("charge"),
    "boss_slam": lambda: boss("slam"),
}

PROJECTILES = {
    "proj_snowball": lambda: make_snowball().im,
    "proj_icicle": lambda: make_icicle().im,
    "proj_shard": make_proj_shard,
    "proj_slush": lambda: make_slush().im,
    "proj_fish": lambda: make_fish().im,
    "proj_frostball": lambda: make_frostball().im,
}
