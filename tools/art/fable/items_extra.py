#!/usr/bin/env python3
"""Fable-style item icons (32x32 centred) — full 18-item catalogue."""
from __future__ import annotations

import math

from .world import (
    Canvas, C, INK, NIGHT_D, NIGHT, INDIGO, BLUE, BLUE_L, W, W_HI, S, S_MID, S_DEEP,
    TEAL, TEAL_L, TEAL_D, TEAL_DD, PURPLE, PURPLE_L, PURPLE_D, PINK, PINK_L, PINK_D,
    FIRE, FIRE_L, FIRE_HI, FIRE_D, FIRE_DD, ICE_L, ICE, ICE_M, ICE_D, ICE_DD,
    WOOD_L, WOOD, WOOD_D, WOOD_DD, GOLD, GOLD_L, GOLD_D,
)
from .chars import (
    make_icon_skillet, make_icon_fish, make_icon_mittens, make_icon_snowflake,
)


def make_icon_bobble_beanie():
    c = Canvas(32, 32)
    pom = c.ellipse_mask(16, 6, 5, 4)
    c.paint(pom, lambda x, y: W_HI if x < 16 and y < 5 else (C("#fff1d6") if y < 7 else C("#e3cdaa")))
    c.set(14, 4, W_HI)
    dome = c.ellipse_mask(16, 16, 13, 10, cond=lambda x, y: y <= 21)
    c.paint(dome, lambda x, y: PINK_L if x < 14 and y < 16 else (PINK if y < 20 else PINK_D))
    brim = c.rect_mask(3, 20, 28, 25)
    c.paint(brim, lambda x, y: PINK_L if x % 4 == 0 and y < 22 else (PINK if x % 4 else PINK_L))
    for x in range(3, 29):
        c.set(x, 24, PINK_D)
        c.set(x, 25, PINK_D)
        if x % 4 == 1:
            for y in range(21, 25):
                c.set(x, y, PINK)
    for (x, y, col) in [(9, 13, PINK_L), (10, 12, PINK_L), (11, 12, PINK_L), (20, 13, PINK_D)]:
        if (x, y) in dome:
            c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_warm_scarf():
    c = Canvas(32, 32)
    loop = c.ellipse_mask(16, 13, 11, 8)
    inner = c.ellipse_mask(16, 13, 6, 4)
    ring = loop - inner
    c.paint(ring, lambda x, y: C("#ffcf6a") if x < 16 and y < 12 else (GOLD if y < 16 else GOLD_D))
    tail1 = c.poly_mask([(18, 17), (24, 17), (25, 28), (19, 28)])
    c.paint(tail1, lambda x, y: GOLD_L if x < 21 else (GOLD if y < 24 else GOLD_D))
    tail2 = c.poly_mask([(10, 19), (16, 20), (14, 29), (9, 28)])
    c.paint(tail2, lambda x, y: GOLD if x < 13 else (GOLD_D if y < 26 else C("#b3701f")))
    for (x, y, col) in [(19, 28, GOLD_L), (21, 28, GOLD), (23, 28, GOLD_D), (20, 29, GOLD_L), (22, 29, GOLD_D),
                        (10, 29, GOLD), (12, 29, GOLD_D), (14, 29, GOLD_D)]:
        c.set(x, y, col)
    for (x, y, col) in [(8, 11, C("#c98b2e")), (9, 10, C("#c98b2e")), (10, 11, C("#c98b2e")), (11, 10, C("#c98b2e")), (12, 11, C("#c98b2e")),
                        (20, 11, C("#c98b2e")), (21, 10, C("#c98b2e")), (22, 11, C("#c98b2e")), (23, 10, C("#c98b2e")), (24, 11, C("#c98b2e"))]:
        if (x, y) in ring:
            c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_chunky_sweater():
    c = Canvas(32, 32)
    # body sweater
    body = c.poly_mask([(8, 8), (24, 8), (26, 12), (26, 27), (6, 27), (6, 12)])
    c.paint(body, lambda x, y: TEAL_L if x < 16 and y < 18 else (TEAL if y < 23 else TEAL_D))
    # sleeves
    sl = c.poly_mask([(6, 10), (1, 18), (5, 22), (8, 17)])
    sr = c.poly_mask([(26, 10), (31, 18), (27, 22), (24, 17)])
    c.paint(sl, lambda x, y: TEAL_L if y < 17 else TEAL)
    c.paint(sr, lambda x, y: TEAL if y < 18 else TEAL_D)
    # cream collar
    collar = c.poly_mask([(11, 7), (21, 7), (23, 11), (16, 14), (9, 11)])
    c.paint(collar, lambda x, y: W_HI if x < 16 else C("#fff1d6"))
    # zigzag band + hem
    for x in range(7, 25):
        yy = 19 + (1 if (x // 3) % 2 else 0)
        c.set(x, yy, GOLD_L)
        c.set(x, yy + 1, GOLD)
        c.set(x, yy + 2, GOLD_D if (x // 3) % 2 else GOLD)
    for x in range(7, 25):
        c.set(x, 26, INDIGO)
        c.set(x, 27, TEAL_DD)
    c.outline(INK)
    return c


def make_icon_toasty_slippers():
    c = Canvas(32, 32)
    # two fluffy slippers side by side with warm glow
    sl = c.poly_mask([(3, 24), (4, 16), (8, 13), (13, 16), (18, 18), (18, 24), (10, 26)])
    sr = c.poly_mask([(14, 24), (15, 16), (19, 13), (24, 16), (29, 18), (29, 24), (21, 26)])
    c.paint(sr, lambda x, y: W_HI if x < 22 and y < 19 else (W if y < 23 else S))
    c.paint(sl, lambda x, y: C("#ffcf6a") if x < 9 and y < 19 else (GOLD if y < 23 else GOLD_D))
    # fluffy cream cuffs
    for (x0) in (4, 15):
        for y in range(13, 16):
            for x in range(x0, x0 + 5):
                c.set(x, y, W_HI if x < x0 + 3 else W)
    # slippers opening / toe
    for (x, y, col) in [(10, 19, GOLD_D), (11, 20, GOLD_D), (21, 19, S), (22, 20, S), (8, 23, FIRE), (20, 23, S_MID)]:
        c.set(x, y, col)
    # warm steam pixels
    for (x, y, col) in [(11, 8, GOLD_L), (12, 7, GOLD_L), (12, 6, W_HI), (20, 8, GOLD_L), (21, 7, W_HI)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_ice_crown():
    c = Canvas(32, 32)
    crown = c.poly_mask([(5, 25), (7, 12), (11, 18), (16, 5), (21, 18), (25, 11), (27, 25), (16, 28)])
    c.paint(crown, lambda x, y: ICE_L if x < 16 and y < 17 else (ICE if y < 22 else ICE_D))
    # band
    band = c.rect_mask(5, 22, 27, 26)
    c.paint(band, lambda x, y: GOLD_L if y < 24 and x < 16 else (GOLD if y < 25 else GOLD_D))
    # jewels
    for (x, y, col) in [(16, 23, PINK_L), (15, 23, PINK), (17, 24, PINK_D), (32 // 2 - 5, 23, TEAL_L), (24, 23, TEAL), (9, 23, TEAL_L)]:
        c.set(x, y, col)
    # crystal glints
    for (x, y, col) in [(16, 8, W_HI), (16, 9, ICE_L), (16, 10, ICE_L), (8, 15, W_HI), (24, 14, ICE_L), (12, 20, ICE_L), (20, 20, ICE_L)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_icicle_necklace():
    c = Canvas(32, 32)
    # cord arc across upper half
    arc = c.ellipse_mask(16, 11, 12, 10)
    inner = c.ellipse_mask(16, 11, 9, 7)
    ringm = arc - inner
    ringm = {(x, y) for (x, y) in ringm if y >= 8}
    c.paint(ringm, lambda x, y: TEAL_L if x < 16 else TEAL_D)
    # hanging icicles
    for (x0, y0, ln) in [(7, 15, 6), (11, 18, 8), (16, 19, 10), (21, 18, 8), (25, 15, 6)]:
        for k in range(ln):
            w = max(1, (ln - k + 1) // 2)
            for dx in range(-w + 1, w):
                col = ICE_L if dx <= 0 else (ICE if k < ln - 2 else ICE_D)
                if k == 0:
                    col = ICE
                c.set(x0 + dx, y0 + k, col)
        c.set(x0, y0 + ln - 1, W_HI)
    c.set(16, 17, GOLD_L)
    c.set(15, 17, GOLD)
    c.outline(INK)
    return c


def make_icon_frostbite_gauntlet():
    c = Canvas(32, 32)
    # chunky ice-armoured glove
    palm = c.ellipse_mask(16, 21, 9, 8)
    fingers = c.poly_mask([(8, 18), (8, 8), (12, 8), (13, 15), (13, 5), (17, 5), (18, 14), (19, 6), (23, 6), (23, 15), (27, 14), (28, 20), (22, 28), (12, 28)])
    cuff = c.rect_mask(9, 26, 23, 30)
    shape = palm | fingers | cuff
    c.paint(shape, lambda x, y: ICE_L if x < 16 and y < 15 else (ICE if y < 22 else ICE_D))
    c.paint(cuff, lambda x, y: BLUE_L if x < 16 else BLUE)
    # ice spikes above knuckles
    for (x, y, col) in [(10, 7, W_HI), (9, 8, ICE_L), (17, 4, W_HI), (16, 5, ICE_L), (22, 5, W_HI), (24, 8, ICE_L)]:
        c.set(x, y, col)
    # knuckle ridges
    for (x, y) in [(12, 16), (13, 17), (17, 15), (18, 16), (22, 16), (23, 17)]:
        c.set(x, y, ICE_D)
    # frost crystal centre
    for (x, y, col) in [(16, 20, W_HI), (16, 21, ICE_L), (16, 22, ICE_L), (16, 23, ICE), (13, 21, ICE_L), (19, 21, ICE_L), (14, 22, ICE_D), (18, 22, ICE_D)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_glacier_vest():
    c = Canvas(32, 32)
    body = c.poly_mask([(8, 7), (24, 7), (27, 12), (27, 27), (5, 27), (5, 12)])
    c.paint(body, lambda x, y: ICE_L if x < 16 and y < 17 else (ICE if y < 23 else ICE_D))
    # quilted horizontal bands
    for yb in (14, 19, 24):
        for x in range(6, 27):
            if c.get(x, yb)[3] > 0:
                c.set(x, yb, ICE_D)
    for yb in (10, 16, 21):
        for x in range(8, 25, 3):
            if c.get(x, yb)[3] > 0:
                c.set(x, yb, ICE_L)
    # cream fur collar
    collar = c.poly_mask([(10, 6), (22, 6), (25, 11), (16, 15), (7, 11)])
    c.paint(collar, lambda x, y: W_HI if x < 16 else C("#fff1d6"))
    for y in (10, 11, 12):
        for x in range(8, 25):
            if c.get(x, y) in (W_HI, C("#fff1d6")) and (x + y) % 2 == 0:
                c.set(x, y, C("#e3cdaa") if x > 16 else W)
    # front zip + snap
    for y in range(15, 28):
        c.set(16, y, INDIGO if y % 3 else ICE_D)
    c.set(16, 18, GOLD_L)
    c.set(16, 23, GOLD)
    c.outline(INK)
    return c


def make_icon_ice_skates():
    c = Canvas(32, 32)
    # pair of skates, blue boot + white blade
    b1 = c.poly_mask([(4, 20), (5, 10), (11, 10), (13, 17), (20, 19), (21, 24), (7, 26)])
    b2 = c.poly_mask([(14, 18), (15, 8), (21, 8), (23, 15), (30, 17), (31, 22), (17, 24)])
    c.paint(b2, lambda x, y: ICE_L if x < 18 and y < 14 else (ICE if y < 20 else ICE_D))
    c.paint(b1, lambda x, y: BLUE_L if x < 9 and y < 15 else (BLUE if y < 21 else INDIGO))
    # cream fur cuffs
    for x0, y0 in [(5, 9), (15, 7)]:
        for dx in range(6):
            for dy in range(3):
                c.set(x0 + dx, y0 + dy, W_HI if dx < 3 else W)
    # blades
    for (x, y, col) in [(8, 27, W_HI), (9, 27, W_HI), (10, 27, W_HI), (11, 27, W_HI), (12, 27, W_HI), (13, 27, W),
                        (18, 25, W_HI), (19, 25, W_HI), (20, 25, W_HI), (21, 25, W_HI), (22, 25, W_HI), (23, 25, W)]:
        c.set(x, y, col)
    for (x, y, col) in [(4, 26, TEAL), (5, 27, TEAL), (6, 28, TEAL), (14, 24, TEAL), (13, 25, TEAL), (15, 26, TEAL)]:
        c.set(x, y, col)
    # laces
    for (x, y, col) in [(9, 14, GOLD_L), (10, 15, GOLD_L), (19, 12, GOLD_L), (20, 13, GOLD_L)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_trapper_cap():
    c = Canvas(32, 32)
    dome = c.ellipse_mask(16, 15, 13, 10, cond=lambda x, y: y <= 19)
    c.paint(dome, lambda x, y: TEAL_L if x < 14 and y < 15 else (TEAL if y < 18 else TEAL_D))
    # cream fur brim
    brim = c.poly_mask([(2, 19), (16, 16), (30, 19), (29, 23), (16, 23), (3, 23)])
    c.paint(brim, lambda x, y: W_HI if x < 16 and y < 21 else (W if x < 24 else C("#e3cdaa")))
    # fur lumps
    for (x, y, col) in [(6, 21, S), (9, 20, W_HI), (12, 21, S), (16, 20, W_HI), (20, 21, S), (24, 20, C("#e3cdaa")), (27, 21, C("#e3cdaa"))]:
        c.set(x, y, col)
    # ear flaps + tie
    for (x, y, col) in [(3, 20, TEAL_D), (3, 21, TEAL), (3, 22, TEAL_D), (29, 20, TEAL_D), (29, 21, TEAL_D)]:
        c.set(x, y, col)
    # pom on top
    pom = c.ellipse_mask(16, 5, 4, 3)
    c.paint(pom, lambda x, y: W_HI if x < 16 else C("#fff1d6"))
    c.outline(INK)
    return c


def make_icon_pitching_glove():
    c = Canvas(32, 32)
    glove = c.poly_mask([(9, 27), (5, 19), (6, 11), (10, 6), (15, 7), (17, 13), (21, 10), (25, 13), (23, 19), (25, 26), (17, 28)])
    c.paint(glove, lambda x, y: C("#ffcf6a") if x < 14 and y < 16 else (C("#efa94e") if y < 22 else C("#b8732e")))
    # finger seams
    for (x, y) in [(10, 10), (11, 14), (14, 10), (15, 15), (19, 14), (20, 18), (22, 20), (14, 22), (15, 23), (16, 24)]:
        c.set(x, y, C("#a35f25"))
    # stitching
    for (x, y, col) in [(8, 21, W_HI), (9, 22, W_HI), (10, 23, W), (11, 24, W), (13, 25, W), (17, 25, W), (19, 25, W)]:
        c.set(x, y, col)
    # snowball in pocket
    orb = c.ellipse_mask(16, 23, 5, 4)
    c.paint(orb, lambda x, y: W_HI if x < 16 and y < 23 else (W if y < 25 else S))
    c.set(14, 21, W_HI)
    c.outline(INK)
    return c


def make_icon_slush_slinger():
    c = Canvas(32, 32)
    # cannon cup tilted, teal body with orange rim + slush blob
    body = c.poly_mask([(8, 24), (12, 10), (16, 12), (22, 8), (24, 12), (18, 17), (15, 25), (11, 26)])
    c.paint(body, lambda x, y: TEAL_L if x < 16 and y < 17 else (TEAL if y < 21 else TEAL_D))
    # orange rim at muzzle
    for (x, y, col) in [(21, 7, FIRE_L), (22, 7, FIRE), (23, 7, FIRE_D), (24, 8, FIRE_L), (25, 9, FIRE), (24, 11, FIRE_D), (22, 10, FIRE), (20, 9, FIRE_L)]:
        c.set(x, y, col)
    # grip/handle
    handle = c.poly_mask([(6, 23), (2, 19), (4, 17), (8, 21), (9, 25), (7, 26)])
    c.paint(handle, lambda x, y: WOOD_L if y < 21 else WOOD_D)
    # slush blob near muzzle
    blob = c.ellipse_mask(26, 10, 4, 3)
    c.paint(blob, lambda x, y: TEAL_L if x < 26 else TEAL)
    c.set(25, 9, W_HI)
    for (x, y, col) in [(28, 13, TEAL), (23, 5, TEAL_L), (29, 8, TEAL_L), (25, 16, TEAL_D)]:
        c.set(x, y, col)
    # trim
    for (x, y, col) in [(9, 22, GOLD_L), (10, 22, GOLD), (11, 21, GOLD_D), (16, 13, GOLD_L)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_snowmans_coat():
    c = Canvas(32, 32)
    # fluffy snowman-white coat with coal buttons and orange trim
    lower = c.ellipse_mask(16, 23, 10, 8)
    upper = c.ellipse_mask(16, 14, 9, 7)
    sleeves = c.ellipse_mask(6, 16, 4, 6) | c.ellipse_mask(26, 16, 4, 6)
    shape = lower | upper | sleeves
    c.paint(shape, lambda x, y: W_HI if x < 16 and y < 17 else (W if y < 22 else S))
    # collar / scarf orange
    for x in range(8, 24):
        c.set(x, 10, FIRE_L if x < 16 else FIRE)
        c.set(x, 11, FIRE if x < 20 else FIRE_D)
    # coal buttons down front
    for (x, y) in [(15, 15), (15, 20), (15, 25)]:
        for dx in range(2):
            for dy in range(2):
                c.set(x + dx, y + dy, INK)
        c.set(x, y, BLUE_L)
    # snowman face hint on belly: orange carrot + coal eye bits? keep coat theme: snowflake pocket
    for (x, y, col) in [(16, 18, TEAL_L), (16, 19, TEAL), (13, 18, TEAL_L), (19, 18, TEAL), (16, 17, TEAL_L)]:
        c.set(x, y, col)
    # fluffy hem
    for x in range(8, 25):
        if c.get(x, 30)[3] > 0:
            c.set(x, 30, S_MID)
    c.outline(INK)
    return c


def make_icon_springy_snowshoes():
    c = Canvas(32, 32)
    # pair of oval snowshoe frames with spring coils
    for cx in (10, 22):
        frame = c.ellipse_mask(cx, 17, 7, 11)
        inner = c.ellipse_mask(cx, 17, 4, 8)
        c.paint(frame, lambda x, y: GOLD_L if x < cx and y < 17 else (GOLD if y < 21 else GOLD_D))
        c.paint(inner, lambda x, y: NIGHT_D if y < 17 else NIGHT)
        # lattice
        for (dx, dy) in [(0, -6), (0, -5), (0, -4), (0, -3), (0, 3), (0, 4), (0, 5), (0, 6),
                         (-3, 0), (-2, 0), (-1, 0), (1, 0), (2, 0), (3, 0),
                         (-2, -3), (2, 3), (2, -3), (-2, 3), (-1, -4), (1, 4), (1, -4), (-1, 4)]:
            c.set(cx + dx, 17 + dy, C("#c58b2f") if dx > 0 else GOLD_L)
        # toe strap
        for x in range(cx - 5, cx + 6):
            c.set(x, 12, GOLD_D if x > cx else GOLD)
        # spring coil under shoe
        for k in range(4):
            c.set(cx - 2 + k % 2, 28 + k // 2, TEAL_L if k % 2 == 0 else TEAL)
    c.set(10, 29, TEAL_D)
    c.set(22, 29, TEAL_D)
    c.outline(INK)
    return c


ICONS = {
    "bobble_beanie": make_icon_bobble_beanie,
    "warm_scarf": make_icon_warm_scarf,
    "wool_mittens": make_icon_mittens,
    "hot_skillet": make_icon_skillet,
    "chunky_sweater": make_icon_chunky_sweater,
    "toasty_slippers": make_icon_toasty_slippers,
    "ice_crown": make_icon_ice_crown,
    "icicle_necklace": make_icon_icicle_necklace,
    "frostbite_gauntlet": make_icon_frostbite_gauntlet,
    "frozen_fish": make_icon_fish,
    "glacier_vest": make_icon_glacier_vest,
    "ice_skates": make_icon_ice_skates,
    "trapper_cap": make_icon_trapper_cap,
    "snowflake_charm": make_icon_snowflake,
    "pitching_glove": make_icon_pitching_glove,
    "slush_slinger": make_icon_slush_slinger,
    "snowmans_coat": make_icon_snowmans_coat,
    "springy_snowshoes": make_icon_springy_snowshoes,
}
