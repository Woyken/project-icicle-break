#!/usr/bin/env python3
"""Fable-style penguin frames (32x32) + 18 equipment overlay layers (32x32)."""
from __future__ import annotations

import math

from .world import (
    Canvas, C, INK, NIGHT_D, NIGHT, INDIGO, BLUE, BLUE_L, W, W_HI, S, S_MID, S_DEEP,
    TEAL, TEAL_L, TEAL_D, TEAL_DD, PURPLE, PURPLE_L, PURPLE_D, PINK, PINK_L, PINK_D,
    FIRE, FIRE_L, FIRE_HI, FIRE_D, FIRE_DD, ICE_L, ICE, ICE_M, ICE_D, ICE_DD,
    WOOD_L, WOOD, WOOD_D, WOOD_DD, GOLD, GOLD_L, GOLD_D,
)

PAL = {
    "O": "#141937", "D": "#273263", "B": "#3a4c93", "L": "#5f7dd0",
    "W": "#f7faff", "S": "#c5d4f0", "K": "#141937", "H": "#ffffff",
    "Y": "#ffab3d", "y": "#e9772e", "F": "#ff9a3c", "f": "#d9642b", "P": "#ff8fb8",
    "T": "#35cdbf", "t": "#8df2e2", "u": "#1a8c93",
    "A": "#ffc94d", "a": "#ffe38a", "q": "#d98f32",
    "R": "#e85572", "r": "#ff9aa8", "e": "#a83250",
    "C": "#fff1d6", "c": "#e3cdaa",
}
COLD_PAL = dict(PAL)
COLD_PAL.update({
    "B": "#2f478a", "L": "#4a6ab6", "D": "#20345f",
    "W": "#e6f2ff", "S": "#a9c8f0",
    "P": "#c99ad9",
    "Y": "#ff9f3c", "y": "#d9663c", "F": "#ff9f3c", "f": "#cc5a3c",
})
DEEP_PAL = dict(COLD_PAL)
DEEP_PAL.update({
    "B": "#263a78", "L": "#3c589f", "D": "#18284e",
    "W": "#cfe6ff", "S": "#8db4e6", "P": "#a98bc8",
    "W": "#cfe6ff",
})

PIP_ROWS = [
    "................................",
    "................................",
    "..............OO................",
    ".............OBBO...............",
    "............OOOOOOOO............",
    "..........OOLLBBBBBBOO..........",
    "........OOLLBBBBBBBBBBOO........",
    ".......OLLBBBBBBBBBBBBBBO.......",
    "......OLLBBBBBBBBBBBBBBBBO......",
    "......OLBBBBBBBBBBBBBBBBDO......",
    ".....OLBBBWWWBBBBBBWWWBBBDO.....",
    ".....OLBBWWWWWBBBBWWWWWBBDO.....",
    ".....OBBWWWWWWWBBWWWWWWWBDO.....",
    ".....OBBWWHKWWWWWWWWHKWWBDO.....",
    ".....OBBWWKKWWWWWWWWKKWWBDO.....",
    ".....OBBWWKKWWYYYYWWKKWWBDO.....",
    ".....OBBPPWWWWWyyWWWWWPPBDO.....",
    "....OOBBBWWWWWWWWWWWWWWBBDOO....",
    "...OLDBBBWWWWWWWWWWWWWSBBBDBO...",
    "..OBBDBBWWWWWWWWWWWWWWWSBBDBBO..",
    ".OBBBDBBWWWWWWWWWWWWWWWSBBDBBBO.",
    ".OBBDOBBWWWWWWWWWWWWWWWSBBODBBO.",
    "..OOOOBBWWWWWWWWWWWWWWWSBDOOOO..",
    ".....OBBWWWWWWWWWWWWWWWSBDO.....",
    ".....OBBBWWWWWWWWWWWWWSBBDO.....",
    "......OBBWSSSSSSSSSSSSSBDO......",
    ".......OBBBSSSSSSSSSSBBDO.......",
    ".......OOFFFFOOOOOOFFFFOO.......",
    ".......OFFFFFFO..OFFFFFFO.......",
    ".......OFffffFO..OFffffFO.......",
    "........OOOOOO....OOOOOO........",
    "................................",
]


def rgba(hexc):
    h = hexc.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 255)


def grid(rows=None, pal=PAL):
    rows = rows or PIP_ROWS
    img = __import__("PIL.Image", fromlist=["Image"]).new("RGBA", (32, 32), (0, 0, 0, 0))
    px = img.load()
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch != ".":
                px[x, y] = rgba(pal[ch])
    return img


def blank_img():
    from PIL import Image
    return Image.new("RGBA", (32, 32), (0, 0, 0, 0))


def img_set(im, x, y, col):
    if 0 <= x < 32 and 0 <= y < 32 and col is not None:
        if isinstance(col, str):
            col = rgba(col)
        im.putpixel((x, y), col)


def paint_img(im, x, y, patch, pal=PAL):
    for dy, line in enumerate(patch):
        for dx, ch in enumerate(line):
            if ch != ".":
                img_set(im, x + dx, y + dy, pal[ch] if ch in pal else ch)


def paint_row_img(im, y, x, s, pal=PAL):
    for dx, ch in enumerate(s):
        if ch != ".":
            img_set(im, x + dx, y, pal[ch] if ch in pal else ch)


def centered(width, inner):
    assert len(inner) == width - 2, (width, len(inner))
    return "O" + inner + "O"


def outline_img(im, col=INK):
    c = Canvas(32, 32)
    c.im = im
    c.px = im.load()
    c.outline(col)
    return c.im


# ===========================================================================
# BASE PENGUIN FRAMES (32x32, anchor 0.5/0.94)
# ===========================================================================
FOOT_ROWS = ["OOFFFFOO", "OFFFFFFO", "OFffffFO", ".OOOOOO."]


def draw_feet(im, ldx=0, rdx=0, ldy=0, rdy=0, pal=PAL):
    for y in range(26, 32):
        for x in range(32):
            im.putpixel((x, y), (0, 0, 0, 0))
    for x0, dx, dy in ((7, ldx, ldy), (17, rdx, rdy)):
        for ry, line in enumerate(FOOT_ROWS):
            for rx, ch in enumerate(line):
                if ch == ".":
                    continue
                img_set(im, x0 + rx + dx, 27 + ry + dy, pal[ch])


def base_frame(pal=PAL):
    return grid(pal=pal)


def blink_eyes(im, top_y=13, pal=PAL):
    """Replace open 2x3 eyes with closed happy arcs."""
    px = im.load()
    for y in range(top_y, top_y + 3):
        for x in range(8, 24):
            r, g, b, a = px[x, y]
            # clear only dark eye pixels (keep white face and beak)
            if (r, g, b) in (rgba(PAL["K"])[:3], rgba(PAL["H"])[:3]):
                px[x, y] = rgba(pal["W"])
    # happy closed arcs
    for x in (10, 11, 20, 21):
        img_set(im, x, top_y, pal["K"])
    for x in (9, 12, 19, 22):
        img_set(im, x, top_y + 1, pal["K"])


def frame_idle_0():
    return base_frame()


def frame_idle_1():
    im = base_frame()
    blink_eyes(im)
    return im


def frame_walk_0():
    im = base_frame()
    draw_feet(im, ldx=-1, rdx=1)
    return im


def frame_walk_1():
    im = base_frame()
    draw_feet(im, ldx=1, rdx=-1, rdy=1)
    # tip one flipper up a pixel
    img_set(im, 2, 19, PAL["O"])
    img_set(im, 1, 20, None)
    return im


def frame_walk_2():
    im = base_frame()
    draw_feet(im, ldx=1, rdx=-1, ldy=1)
    img_set(im, 29, 19, PAL["O"])
    img_set(im, 30, 20, None)
    return im


def frame_walk_3():
    im = base_frame()
    draw_feet(im, ldx=-1, rdx=1, ldy=0, rdy=-1)
    blink_eyes(im)
    return im


def shiver_frame(alternate=0):
    im = base_frame(pal=COLD_PAL)
    if alternate:
        blink_eyes(im, pal=COLD_PAL)
    # little hard-pixel shiver ticks near the flippers (stepped 1px lines)
    for (x, y, col) in [(2, 9, W_HI), (3, 8, ICE_L), (4, 7, ICE_L), (29, 9, W_HI), (28, 8, ICE_L), (27, 7, ICE_L)] if alternate == 0 else [(2, 12, ICE_L), (3, 11, W_HI), (4, 10, ICE_L), (29, 12, ICE_L), (28, 11, W_HI), (27, 10, ICE_L)]:
        img_set(im, x, y, col)
    return im


def cold_frame(alternate=0):
    im = base_frame(pal=DEEP_PAL)
    if alternate:
        blink_eyes(im, pal=DEEP_PAL)
    # frost speckle clusters along head/shoulders
    for (x, y, col) in [(20, 5, W_HI), (21, 5, ICE_L), (20, 6, ICE_L), (8, 10, ICE_L), (9, 10, W_HI),
                        (26, 15, ICE_L), (27, 15, W_HI), (7, 20, ICE_L), (8, 21, ICE_L), (26, 21, ICE_L),
                        (14, 8, ICE_L), (15, 8, W_HI), (13, 9, ICE_L)]:
        if im.getpixel((x, y))[3] > 0:
            img_set(im, x, y, col)
    return im


def frame_downed():
    from PIL import Image
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    c = Canvas(32, 32)
    c.im = im
    c.px = im.load()
    # fallen penguin lying on the snow, slightly curled
    body = c.ellipse_mask(16, 22, 14, 7)
    c.paint(body, lambda x, y: W_HI if x < 13 and y < 20 else (W if y < 24 else S))
    # dark back cap / head hood on the left
    hood = c.ellipse_mask(11, 18, 8, 7)
    c.paint(hood, lambda x, y: BLUE_L if x < 8 else (BLUE if y < 19 else INDIGO))
    # white face mask
    face = c.ellipse_mask(12, 21, 5, 5)
    c.paint(face, lambda x, y: W_HI if x < 13 else W)
    # closed eyes
    for (x, y, col) in [(9, 20, INK), (10, 20, INK), (13, 20, INK), (14, 20, INK), (10, 21, INK), (13, 21, INK)]:
        img_set(im, x, y, col)
    # beak
    for (x, y, col) in [(11, 23, FIRE), (12, 23, FIRE_L), (13, 23, FIRE), (12, 24, FIRE_D)]:
        img_set(im, x, y, col)
    # little feet sticking out right
    for (x, y, col) in [(27, 22, FIRE), (28, 22, FIRE_L), (29, 22, FIRE), (27, 23, FIRE_D), (28, 23, FIRE), (29, 23, FIRE_D),
                        (26, 25, FIRE), (27, 25, FIRE_L), (28, 25, FIRE)]:
        img_set(im, x, y, col)
    c.outline(INK)
    return im


def frame_frozen():
    from PIL import Image
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    c = Canvas(32, 32)
    c.im = im
    c.px = im.load()
    # chunky ice block
    block = c.poly_mask([(6, 26), (4, 10), (8, 5), (24, 4), (28, 9), (27, 26), (16, 29)])
    c.paint(block, lambda x, y: ICE_L if x < 13 and y < 13 else (ICE if y < 22 else ICE_D))
    # trapped penguin silhouette inside the ice
    body = c.ellipse_mask(16, 19, 8, 8)
    c.paint(body, lambda x, y: NIGHT_D if y < 20 else INDIGO)
    belly = c.ellipse_mask(16, 21, 5, 6)
    c.paint(belly, lambda x, y: W if y < 23 else S)
    for (x, y, col) in [(13, 17, NIGHT_D), (14, 17, NIGHT_D), (18, 17, NIGHT_D), (19, 17, NIGHT_D), (15, 20, FIRE), (16, 20, FIRE_L), (17, 20, FIRE)]:
        img_set(im, x, y, col)
    # facet highlights
    for (x, y, col) in [(7, 9, W_HI), (8, 8, W_HI), (9, 7, ICE_L), (24, 7, ICE_L), (25, 8, W_HI), (6, 14, ICE_L),
                        (7, 15, ICE_L), (27, 18, ICE_D), (26, 23, ICE_DD), (10, 26, ICE_L), (20, 27, ICE_D)]:
        img_set(im, x, y, col)
    c.outline(INK)
    return im


def frame_frost_overlay():
    from PIL import Image
    im = blank_img()
    # frost chunks over head/shoulders/flippers/feet matching base silhouette pixels
    for (x0, y0, w, h, col) in [(10, 4, 5, 2, W_HI), (17, 4, 5, 2, W_HI), (6, 8, 3, 2, ICE_L), (23, 8, 4, 2, ICE_L),
                                (5, 12, 2, 3, W_HI), (25, 12, 2, 3, ICE_L), (7, 18, 3, 2, ICE_L), (22, 18, 4, 2, W_HI),
                                (8, 27, 4, 2, W_HI), (19, 27, 4, 2, ICE_L), (10, 23, 3, 2, ICE_L), (19, 24, 3, 2, W_HI)]:
        for y in range(y0, y0 + h):
            for x in range(x0, x0 + w):
                if (x + y) % 3 != 0:
                    img_set(im, x, y, col)
    # tiny icicle drips on the sides
    for (x, y, col) in [(6, 16, ICE_L), (6, 17, ICE), (25, 17, ICE_L), (25, 18, ICE), (14, 6, ICE_L), (18, 6, W_HI)]:
        img_set(im, x, y, col)
    return im


# ===========================================================================
# EQUIPMENT OVERLAYS (separate 32x32 layers aligned on the base grid)
# ===========================================================================
def ov_beanie(light, base, shadow, pom1="#fff1d6", pom2="#e3cdaa", pom_hi="#ffffff"):
    im = blank_img()
    paint_img(im, 14, 1, ["OOOO"])
    paint_img(im, 13, 2, ["O" + pom1[1:] if False else "OCCCcO"], pal={"O": "#141937", "C": pom1, "c": pom2})
    paint_img(im, 13, 3, ["OCCccO"], pal={"O": "#141937", "C": pom1, "c": pom2})
    paint_img(im, 12, 4, ["OOOOOOOO"], pal={"O": "#141937"})
    pal = {"O": "#141937", "r": light, "R": base, "e": shadow}
    paint_row_img(im, 5, 10, centered(12, "r" + "R" * 7 + "e" * 2), pal)
    paint_row_img(im, 6, 8, centered(16, "rr" + "R" * 9 + "eee"), pal)
    paint_row_img(im, 7, 7, centered(18, "rr" + "R" * 11 + "eee"), pal)
    paint_row_img(im, 8, 6, centered(20, "rr" + "R" * 13 + "eee"), pal)
    paint_row_img(im, 9, 4, centered(24, "r" * 22), pal)
    paint_row_img(im, 10, 4, centered(24, "rR" * 11), pal)
    paint_row_img(im, 11, 4, centered(24, "e" * 22), pal)
    return im


def ov_scarf(light, base, shadow, tail_right=True):
    im = blank_img()
    pal = {"O": "#141937", "l": light, "B": base, "s": shadow}
    paint_row_img(im, 17, 4, centered(24, "l" * 2 + "B" * 14 + "s" * 6), pal)
    paint_row_img(im, 18, 4, centered(24, "B" * 14 + "s" * 8), pal)
    if tail_right:
        paint_img(im, 21, 18, ["llB", "BBB", "BBs", "BBs", "Bss", "ss."], pal)
    else:
        paint_img(im, 6, 18, ["lB.", "BB.", "BBs", "BBs", "Bss", "ss."], pal)
    return im


def ov_cap_teal_fur():
    im = blank_img()
    pal = {"O": "#141937", "t": "#8df2e2", "T": "#35cdbf", "u": "#1a8c93", "C": "#fff1d6", "c": "#e3cdaa"}
    paint_row_img(im, 2, 12, "OOOOOOOO", pal)
    paint_row_img(im, 3, 10, "OttTTTTTTuuO", pal)
    paint_row_img(im, 4, 8, "OtttTTTTTTTTuuuO", pal)
    paint_row_img(im, 5, 6, "OtttTTTTTTTTTTuuuO", pal)
    paint_row_img(im, 6, 5, "OtttTTTTTTTTTTTTuuuO", pal)
    paint_row_img(im, 7, 4, "OttttTTTTTTTTTTuuuuO", pal)
    paint_row_img(im, 8, 3, "OttttTTTTTTTTTTTTuuuuO", pal)
    paint_row_img(im, 9, 3, centered(26, "C" * 16 + "c" * 8), pal)
    paint_row_img(im, 10, 3, centered(26, "c" * 6 + "C" * 2 + "c" * 6 + "C" * 2 + "c" * 8), pal)
    return im


def ov_earmuffs():
    im = blank_img()
    pal = {"O": "#141937", "a": "#ffe38a", "A": "#ffc94d", "q": "#d98f32"}
    paint_row_img(im, 2, 12, "OaaAAqqO", pal)
    paint_row_img(im, 3, 10, "OaaAAAAqqqqO", pal)
    paint_row_img(im, 4, 8, "OaaAAAAAAqqqqqqO", pal)
    paint_row_img(im, 5, 7, "OaaAAAAAAAAqqqqqqO", pal)
    pad = ["..OOO..", ".OaAAqO", "OaAAAqO", "OaAAAqO", "OaAAAqO", "OAqqqqO", ".OqqqO.", "..OOO.."]
    paint_img(im, 1, 8, pad, pal)
    paint_img(im, 24, 8, pad, pal)
    paint_img(im, 5, 6, ["aAa", "AAA"], pal)
    paint_img(im, 24, 6, ["qqq", "qqq"], pal)
    return im


def ov_ice_crown():
    im = blank_img()
    pal = {"O": "#141937", "o": "#141937", "i": "#c4f0ff", "I": "#7fdcff", "D": "#2f7fc4", "G": "#ffc94d", "g": "#ffe38a", "P": "#f2679f", "p": "#f2679f"}
    crown = [".ii..I..ii.", "oiIiIiIiIio", "oiIIIIIIIio", "oIIIDDDIIio", "ogGGGGGGGgo", "opppppppppo"]
    paint_img(im, 10, 3, crown, pal)
    for (x, y, col) in [(16, 4, "#fff0b8"), (15, 4, "#c4f0ff"), (16, 5, "#c4f0ff"), (11, 5, "#c4f0ff"), (20, 5, "#c4f0ff")]:
        img_set(im, x, y, col)
    return im


def ov_icicle_necklace():
    im = blank_img()
    pal = {"O": "#141937", "t": "#8df2e2", "T": "#35cdbf", "u": "#1a8c93", "i": "#c4f0ff", "I": "#7fdcff", "D": "#2f7fc4"}
    # collar band
    paint_row_img(im, 16, 8, "OttTTTTTTTTTTTTTTTTuO", pal)
    # hanging icicles
    for (x0, y0, ln) in [(10, 17, 3), (13, 17, 4), (16, 17, 6), (19, 17, 4), (22, 17, 3)]:
        for k in range(ln):
            w = 1 if k >= ln - 1 else 2
            for dx in range(-(w // 2), w // 2 + (w % 2)):
                img_set(im, x0 + dx, y0 + k, "#c4f0ff" if dx < 0 else ("#7fdcff" if k < ln - 1 else "#2f7fc4"))
        img_set(im, x0, y0 + ln - 1, "#ffffff")
    img_set(im, 16, 16, "#ffe38a")
    img_set(im, 15, 16, "#ffc94d")
    return im


def ov_snowflake_charm():
    im = blank_img()
    pal = {"O": "#141937", "t": "#8df2e2", "T": "#35cdbf", "u": "#1a8c93", "g": "#ffe38a", "G": "#ffc94d"}
    paint_row_img(im, 16, 8, "OttTTTTTTTTTTTTTTTTuO", pal)
    # pendant cord down to centre
    for y in range(17, 20):
        img_set(im, 15, y, "#1a8c93")
        img_set(im, 16, y, "#35cdbf")
    # snowflake medallion
    for dx, dy in [(0, -3), (0, -2), (0, -1), (0, 0), (0, 1), (0, 2), (0, 3), (-3, 0), (-2, 0), (-1, 0), (1, 0), (2, 0), (3, 0)]:
        img_set(im, 16 + dx, 22 + dy, "#c4f0ff" if dx <= 0 else "#7fdcff")
    for dx, dy in [(-2, -2), (2, 2), (2, -2), (-2, 2)]:
        img_set(im, 16 + dx, 22 + dy, "#c4f0ff" if dx < 0 else "#7fdcff")
    img_set(im, 16, 22, "#fff0b8")
    return im


def ov_mittens():
    im = blank_img()
    # orange/cream mittens on the flipper ends
    for side in (0, 1):
        x0 = 0 if side == 0 else 24
        m = [
            "..OOOO..",
            ".OaAAAqO",
            "OaAAAAqqO",
            "OAqqqqqO",
            ".OOOOOO.",
        ]
        pal = {"O": "#141937", "a": "#ffe38a", "A": "#ffc94d", "q": "#d98f32"}
        paint_img(im, x0, 17 if side == 0 else 17, m, pal)
    return im


def ov_held_item(x, y, patch, pal):
    im = blank_img()
    paint_img(im, x, y, patch, pal)
    return im


def ov_hot_skillet():
    pal = {"O": "#141937", "i": "#273263", "d": "#0e1433", "L": "#5f7dd0", "W": "#ffffff", "w": "#fff8e6", "Y": "#ffc94d", "y": "#ffe38a", "o": "#d98f32", "W2": "#bd7a4c", "H": "#85503c"}
    p = [
        "....OOOOOO....OO",
        "..OOiiiiiiOO.OHO",
        ".OLiiidddiiiOOHO",
        "OLLiiddddddiiOHO",
        "OLiidwWWWWddiHO.",
        "OLiidwWYyWWdiHO.",
        "OLiidwYyYYWdiH..",
        "OLiiddWWWWddi...",
        ".OLiiddddddi....",
        "..OOiiiiiiOO....",
        "....OOOOOO......",
    ]
    return ov_held_item(18, 17, p, pal)


def ov_frozen_fish():
    pal = {"O": "#141937", "i": "#c4f0ff", "I": "#7fdcff", "D": "#2f7fc4", "T": "#8df2e2", "t": "#35cdbf"}
    p = [
        "....OOOOOO......",
        "...OiiIIIIO.OO..",
        "..OiiIIIIIIOtTO.",
        ".OiIIIIIIIIIttTO",
        "OiIDIIIIIIIttTO.",
        ".OiIIIIIIIIIttTO",
        "..OiiIIIIIIOtTO.",
        "...OiiIIIIO.OO..",
        "....OOOOOO......",
    ]
    return ov_held_item(17, 17, p, pal)


def ov_frostbite_gauntlet():
    pal = {"O": "#141937", "i": "#c4f0ff", "I": "#7fdcff", "D": "#2f7fc4", "B": "#3a4c93", "L": "#5f7dd0"}
    p = [
        "....O..O..O...",
        "...OiOOiOOiO..",
        "..OiIIiIIiIIO.",
        ".OiIIIIIIIIIIO",
        ".OIIIDDIIIDIIO",
        ".OIIIIIIIIIIIO",
        "..OBLBBBBBBD..",
        "...OOOOOOOO...",
    ]
    return ov_held_item(21, 16, p, pal)


def ov_pitching_glove():
    pal = {"O": "#141937", "a": "#ffe38a", "A": "#ffc94d", "q": "#d98f32", "W": "#ffffff", "w": "#fff8e6", "s": "#c5d4f0"}
    p = [
        "....OOOO.....",
        "...OaAAAO....",
        "..OaAAAAAO...",
        ".OaAAqAAAqO..",
        ".OAAAAqAAAO..",
        "OAAqAAWWwAAO.",
        "OAAAOAWwsAAO.",
        ".OOqAAWWAAAO.",
        "...OqAAAAqO..",
        "....OOOOOO...",
    ]
    return ov_held_item(22, 17, p, pal)


def ov_slush_slinger():
    pal = {"O": "#141937", "t": "#8df2e2", "T": "#35cdbf", "u": "#1a8c93", "F": "#ffab3d", "f": "#fff0b8", "d": "#e9772e", "W": "#ffffff", "L": "#bd7a4c"}
    p = [
        ".........OOO.",
        "........OffFO",
        "..OO...OTfFdO",
        ".OLTOOOTTTuO.",
        ".OTTTTTTTTuO.",
        "..OTTTTTuuO..",
        "...OTTTuuO...",
        "....OTuuO....",
        ".....OOO.....",
    ]
    return ov_held_item(21, 15, p, pal)


def ov_chunky_sweater():
    im = blank_img()
    pal = {"O": "#141937", "t": "#8df2e2", "T": "#35cdbf", "u": "#1a8c93", "g": "#ffe38a", "G": "#ffc94d", "q": "#d98f32"}
    # torso knit sweater covering the belly while preserving face/feet and outer body line
    body = [
        "....OOOOOOOOOOOOOOOOOO....",
        "....Otype" if False else "....OTTTTTTTTTTTTTTTTTTO....",
        "....OTTttTTTTTTTTTTuuuTO....",
        "....OTTTTTTTTTTTTTTTTTuO....",
        "....OTgGgGgGgGgGgGgGqTO....",
        "....OTTTTTTTTTTTTTTTTTTO....",
        ".....OTTTTTTTTTTTTTTTuO.....",
        ".....OTTTTTTTTTTTTTuuO......",
        "......OTTTTTTTTTTTuuO.......",
    ]
    paint_img(im, 4, 17, body, pal)
    for x in range(7, 25):
        img_set(im, x, 25, "#1a8c93")
    return im


def ov_glacier_vest():
    im = blank_img()
    pal = {"O": "#141937", "i": "#c4f0ff", "I": "#7fdcff", "D": "#2f7fc4", "C": "#fff1d6", "c": "#e3cdaa"}
    # open quilted ice vest: sides + collar, white belly exposed in centre
    for side in (0, 1):
        x0 = 5 if side == 0 else 20
        col = ["i", "I", "D"]
        for y in range(17, 26):
            for dx in range(6):
                x = x0 + dx
                c = col[(dx + y) % 3] if dx < 4 else "O"
                # keep inside body silhouette at lower rows
                if y >= 24 and dx >= 4:
                    continue
                img_set(im, x, y, pal[c])
    paint_img(im, 6, 16, ["oCCCCCCCCCCCCCCCCcO"[:20]], pal={"o": "#141937", "C": "#fff1d6", "c": "#e3cdaa", "O": "#141937"})
    return im


def ov_snowmans_coat():
    im = blank_img()
    pal = {"O": "#141937", "W": "#ffffff", "w": "#fff8e6", "s": "#c5d4f0", "F": "#ffab3d", "f": "#e9772e", "i": "#0e1433"}
    # puffy snow-white coat around belly with orange scarf collar + coal buttons
    coat = [
        "....OOOOOOOOOOOOOOOOOO....",
        "....OwwWWWWWWWWWWWWWWsO....",
        "....OWWWWWWWWWWWWWWWWsO....",
        "....OWWFWWWWWWWWWWWWwsO....",
        "....OWWWWWWWWWWWWWWWWsO....",
        "....OWWiWWWWWWWWWiWWwsO....",
        "....OWWWWWWWWWWWWWWWWsO....",
        ".....OWWWWWWWWWWWWWssO.....",
        "......OsssssssssssssO......",
    ]
    paint_img(im, 4, 17, coat, pal)
    # orange collar
    for x in range(6, 26):
        img_set(im, x, 16, "#ffab3d" if x < 17 else "#e9772e")
        img_set(im, x, 17, "#ffab3d" if x < 20 else "#e9772e")
    return im


def ov_toasty_slippers():
    im = blank_img()
    pal = {"O": "#141937", "a": "#ffe38a", "A": "#ffc94d", "q": "#d98f32", "W": "#ffffff", "w": "#fff8e6", "s": "#c5d4f0", "F": "#ffab3d", "d": "#e9772e"}
    # slipper overlays on the two feet: fluffy cream cuff + warm toe
    for x0 in (7, 17):
        p = [
            "..OO..OO",
            ".OWWwWAO",
            "OWwWWAAO",
            "OWWAAAAO",
            ".OAAqAO.",
            "..OOOO..",
        ]
        paint_img(im, x0, 26, p, pal)
    return im


def ov_ice_skates():
    im = blank_img()
    pal = {"O": "#141937", "i": "#c4f0ff", "I": "#7fdcff", "D": "#2f7fc4", "B": "#3a4c93", "L": "#5f7dd0", "W": "#ffffff", "T": "#35cdbf"}
    for x0 in (7, 17):
        p = [
            ".OOOOOO.",
            "OiiIIIIO",
            "OIBBBIDO",
            "OBBBBLDO",
            ".OBBBW..",
            "..OWWWW.",
            "...OOOO.",
        ]
        paint_img(im, x0, 25, p, pal)
    img_set(im, 11, 29, "#8df2e2")
    img_set(im, 21, 29, "#8df2e2")
    return im


def ov_springy_snowshoes():
    im = blank_img()
    pal = {"O": "#141937", "g": "#ffe38a", "G": "#ffc94d", "q": "#d98f32", "t": "#8df2e2", "T": "#35cdbf", "u": "#1a8c93"}
    for x0 in (5, 16):
        p = [
            "...OOOO...",
            "..OggGGO..",
            ".OgGqqGGO.",
            ".OGqGGqGO.",
            "..OggGGO..",
            "...OqGO...",
            "...OTO....",
            "...OuO....",
            "...OOO....",
        ]
        paint_img(im, x0, 21, p, pal)
    return im


FRAMES = {
    "penguin_idle_0": frame_idle_0,
    "penguin_idle_1": frame_idle_1,
    "penguin_walk_0": frame_walk_0,
    "penguin_walk_1": frame_walk_1,
    "penguin_walk_2": frame_walk_2,
    "penguin_walk_3": frame_walk_3,
    "penguin_shiver_0": lambda: shiver_frame(0),
    "penguin_shiver_1": lambda: shiver_frame(1),
    "penguin_cold_0": lambda: cold_frame(0),
    "penguin_cold_1": lambda: cold_frame(1),
    "penguin_downed": frame_downed,
    "penguin_frozen": frame_frozen,
    "penguin_frost_overlay": frame_frost_overlay,
}

GEAR = {
    "bobble_beanie": lambda: ov_beanie("#ff9cc4", "#f2679f", "#b83f7c"),
    "warm_scarf": lambda: ov_scarf("#ffe38a", "#ffc94d", "#d98f32", tail_right=False),
    "wool_mittens": ov_mittens,
    "hot_skillet": ov_hot_skillet,
    "chunky_sweater": ov_chunky_sweater,
    "toasty_slippers": ov_toasty_slippers,
    "ice_crown": ov_ice_crown,
    "icicle_necklace": ov_icicle_necklace,
    "frostbite_gauntlet": ov_frostbite_gauntlet,
    "frozen_fish": ov_frozen_fish,
    "glacier_vest": ov_glacier_vest,
    "ice_skates": ov_ice_skates,
    "trapper_cap": ov_cap_teal_fur,
    "snowflake_charm": ov_snowflake_charm,
    "pitching_glove": ov_pitching_glove,
    "slush_slinger": ov_slush_slinger,
    "snowmans_coat": ov_snowmans_coat,
    "springy_snowshoes": ov_springy_snowshoes,
}
