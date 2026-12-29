#!/usr/bin/env python3
"""Fable-style character-side kit: enemies, boss, item icons, projectiles/FX.

Everything is drawn at the same 1 native px texel density as the penguins,
tiles and props (1 texel = 1 world px; 1px ink outline; flat band shading).
"""
from __future__ import annotations

import math
from pathlib import Path
from PIL import Image

from .world import (
    ASSETS, Canvas, C, INK, NIGHT_D, NIGHT, INDIGO, BLUE, BLUE_L, W, W_HI, S, S_MID, S_DEEP,
    TEAL, TEAL_L, TEAL_D, TEAL_DD, PURPLE, PURPLE_L, PURPLE_D, PURPLE_DD, PINK, PINK_L, PINK_D, PINK_DD,
    FIRE, FIRE_L, FIRE_HI, FIRE_D, FIRE_DD, FIRE_RED, ICE_L, ICE, ICE_M, ICE_D, ICE_DD, ICE_DDD,
    WOOD_L, WOOD, WOOD_D, WOOD_DD, ROCK_HI, ROCK_L, ROCK, ROCK_D, ROCK_DD, GOLD, GOLD_L, GOLD_D,
)


# ===========================================================================
# ENEMIES
# ===========================================================================
def make_flea():
    c = Canvas(28, 26)
    body = c.ellipse_mask(14, 14, 11, 9)
    # fluffy top tufts + little feet nubs
    body |= c.poly_mask([(8, 8), (9, 4), (11, 8)])
    body |= c.poly_mask([(17, 7), (19, 3), (20, 8)])
    body |= c.ellipse_mask(7, 22, 3, 2)
    body |= c.ellipse_mask(21, 22, 3, 2)
    def col(x, y):
        if y < 8:
            return W_HI if x < 16 else W
        if x > 19 or y > 19:
            return S_MID if y < 22 else S_DEEP
        if x > 15 and y > 14:
            return S
        if x < 10 and y < 13:
            return W_HI
        return W
    c.paint(body, col)
    # frost fluff belly / shadow band
    for (x, y) in body:
        if y >= 20 and c.get(x, y)[:3] != W[:3]:
            c.set(x, y, S_MID if x < 18 else S_DEEP)
    # eyes: chunky 2x3 navy with white glint
    for (x0, y0) in [(7, 11), (16, 11)]:
        for dx in range(2):
            for dy in range(3):
                c.set(x0 + dx, y0 + dy, INK)
        c.set(x0, y0, W_HI)
    # tiny ice-blue antenna crystals
    for (x, y, col) in [(9, 4, TEAL_L), (9, 5, TEAL), (19, 3, TEAL_L), (19, 4, TEAL), (19, 5, TEAL_D)]:
        c.set(x, y, col)
    # pink cheek dots / tiny snow teeth
    for (x, y, col) in [(5, 15, PINK_L), (6, 15, PINK), (21, 15, PINK_L), (22, 15, PINK_D), (13, 17, S_MID), (14, 17, S_MID), (13, 18, W_HI), (14, 18, S)]:
        c.set(x, y, col)
    # little frost patch on back
    for (x, y, col) in [(17, 7, TEAL_L), (18, 7, TEAL), (17, 8, TEAL)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_thief():
    c = Canvas(46, 50)
    cx, cy = 23, 30
    body = c.ellipse_mask(cx, 32, 15, 13)
    head = c.ellipse_mask(cx, 20, 14, 12)
    # big pointy ears
    ear_l = c.poly_mask([(10, 13), (5, 3), (17, 8), (17, 15)])
    ear_r = c.poly_mask([(36, 13), (41, 3), (29, 8), (29, 15)])
    # feet
    feet = c.ellipse_mask(15, 44, 5, 3) | c.ellipse_mask(31, 44, 5, 3)
    # tail curl at right
    tail = c.poly_mask([(36, 36), (41, 35), (43, 30), (45, 31), (43, 38), (37, 40)])
    shape = body | head | ear_l | ear_r | feet | tail
    def col(x, y):
        if x < cx - 4 and y < 24:
            return PURPLE_L
        if x > cx + 5 or y > 36:
            return PURPLE_D if y < 40 else PURPLE_DD
        return PURPLE
    c.paint(shape, col)
    # inner ear pink
    c.paint(c.poly_mask([(10, 12), (7, 6), (14, 9)]), PINK)
    c.paint(c.poly_mask([(36, 12), (39, 6), (32, 9)]), PINK_D)
    # belly lighter patch
    belly = c.ellipse_mask(cx, 35, 10, 8)
    c.paint(belly, lambda x, y: PURPLE_L if x < cx and y < 35 else PURPLE)
    # arms hugging the stolen heat orb
    arm_l = c.ellipse_mask(11, 34, 6, 7)
    arm_r = c.ellipse_mask(35, 34, 6, 7)
    c.paint(arm_l, lambda x, y: PURPLE_L if y < 34 else PURPLE)
    c.paint(arm_r, lambda x, y: PURPLE_D if y > 32 else PURPLE)
    # heat orb at chest
    orb = c.ellipse_mask(cx, 34, 7, 7)
    c.paint(orb, lambda x, y: FIRE_HI if (x - 21) ** 2 + (y - 31) ** 2 < 8 else (GOLD_L if x < cx and y < 35 else (GOLD if y < 36 else FIRE)))
    c.paint(c.ellipse_mask(21, 31, 2, 1), FIRE_HI)
    # inky orb rim inside silhouette
    for (x, y) in orb:
        for dx, dy in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
            if (x + dx, y + dy) not in orb and (x + dx, y + dy) in shape:
                c.set(x + dx, y + dy, INK)
    # eyes: glossy big 3x4 navy with glint
    for (x0, y0) in [(13, 15), (27, 15)]:
        for dx in range(3):
            for dy in range(4):
                c.set(x0 + dx, y0 + dy, INK)
        c.set(x0, y0, W_HI)
        c.set(x0 + 1, y0, BLUE_L)
    # little smug grin + fangs
    for (x, y, col) in [(19, 25, INK), (20, 25, INK), (21, 25, INK), (22, 25, INK), (23, 25, INK), (24, 25, INK), (25, 25, INK),
                        (26, 25, INK), (20, 26, W_HI), (21, 26, INK), (22, 26, INK), (23, 26, INK), (24, 26, INK), (25, 26, W_HI),
                        (19, 24, INK), (26, 24, INK)]:
        c.set(x, y, col)
    # pink cheeks
    for (x, y, col) in [(9, 24, PINK), (10, 24, PINK_L), (36, 24, PINK_D), (37, 24, PINK)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_shaman():
    c = Canvas(48, 62)
    cx = 23
    # snowball body + head
    body = c.ellipse_mask(cx, 49, 15, 11)
    head = c.ellipse_mask(cx, 26, 12, 11)
    c.paint(body, lambda x, y: W_HI if x < cx - 3 and y < 49 else (W if y < 51 else S))
    c.paint(head, lambda x, y: W_HI if x < cx - 2 and y < 26 else (W if y < 29 else S))
    # snow lump ridges
    for (x, y, col) in [(14, 46, S), (15, 47, S), (27, 49, S_MID), (28, 50, S_MID), (13, 37, S), (20, 39, S_MID), (30, 22, S_MID), (31, 23, S_MID)]:
        if (x, y) in body | head:
            c.set(x, y, col)
    # twig arms
    arm_l = c.poly_mask([(11, 40), (3, 34), (4, 31), (12, 36)])
    arm_r = c.poly_mask([(35, 40), (44, 32), (46, 35), (36, 43)])
    c.paint(arm_l, lambda x, y: WOOD_L if y < 35 else WOOD)
    c.paint(arm_r, lambda x, y: WOOD if y < 36 else WOOD_D)
    # buttons
    for (x, y) in [(cx - 1, 45), (cx - 1, 51)]:
        for dx in range(2):
            for dy in range(2):
                c.set(x + dx, y + dy, INK)
        c.set(x, y, BLUE_L)
    # face: coal eyes, carrot nose, mouth
    for (x0, y0) in [(16, 21), (28, 21)]:
        for dx in range(3):
            for dy in range(3):
                c.set(x0 + dx, y0 + dy, INK)
        c.set(x0, y0, W_HI)
    # carrot nose pointing out (3px triangle orange)
    for (x, y, col) in [(23, 24, FIRE), (22, 24, FIRE_L), (24, 24, FIRE_D), (23, 25, FIRE_L), (23, 26, FIRE), (24, 25, FIRE), (25, 25, FIRE_D), (26, 26, FIRE_D)]:
        c.set(x, y, col)
    # cute frown / open mouth
    for (x, y, col) in [(20, 30, INK), (21, 30, INK), (22, 30, INK), (23, 30, INK), (24, 30, INK), (25, 30, INK), (26, 30, INK),
                        (21, 31, INK), (22, 31, W_HI), (23, 31, INK), (24, 31, W_HI), (25, 31, INK)]:
        c.set(x, y, col)
    # chunky ice shaman crown / hat: teal ice crystals
    hat = c.poly_mask([(17, 16), (18, 7), (21, 13), (23, 2), (26, 12), (29, 6), (31, 16), (28, 17), (18, 17)])
    c.paint(hat, lambda x, y: TEAL_L if x < 23 else (TEAL if x < 27 else TEAL_D))
    for (x, y, col) in [(23, 5, W_HI), (23, 6, TEAL_L), (22, 12, W_HI), (27, 11, TEAL_L), (19, 14, TEAL_L)]:
        c.set(x, y, col)
    # frost staff on right with orb
    for y in range(30, 57):
        c.set(40, y, WOOD_D if y % 4 else WOOD)
        c.set(41, y, WOOD_DD if y % 5 else WOOD_D)
    staff_orb = c.ellipse_mask(41, 25, 6, 6)
    c.paint(staff_orb, lambda x, y: ICE_L if (x - 39) ** 2 + (y - 23) ** 2 < 5 else (ICE if y < 26 else ICE_D))
    for (x, y, col) in [(38, 22, W_HI), (39, 21, W_HI), (40, 26, ICE_L), (37, 27, ICE_L), (43, 22, ICE)]:
        if (x, y) in staff_orb:
            c.set(x, y, col)
    # ink the orb ring against body/staff
    for (x, y) in staff_orb:
        for dx, dy in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
            if (x + dx, y + dy) not in staff_orb:
                c.set(x + dx, y + dy, INK)
    # cheek frost dots
    for (x, y, col) in [(14, 27, PINK_L), (15, 27, PINK), (32, 27, PINK_L), (33, 27, PINK_D)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_boss():
    c = Canvas(112, 112)
    cx = 56
    # main fluffy body
    body = c.ellipse_mask(cx, 76, 36, 32)
    head = c.ellipse_mask(cx, 42, 27, 24)
    arm_l = c.ellipse_mask(21, 70, 15, 22)
    arm_r = c.ellipse_mask(91, 70, 15, 22)
    fist_l = c.ellipse_mask(15, 93, 13, 10)
    fist_r = c.ellipse_mask(97, 93, 13, 10)
    foot_l = c.ellipse_mask(35, 104, 12, 6)
    foot_r = c.ellipse_mask(77, 104, 12, 6)
    # fur tufts on shoulders
    tuft_l = c.poly_mask([(28, 48), (18, 40), (24, 50), (16, 54), (28, 58)])
    tuft_r = c.poly_mask([(84, 48), (94, 40), (88, 50), (96, 54), (84, 58)])
    shape = body | head | arm_l | arm_r | fist_l | fist_r | foot_l | foot_r | tuft_l | tuft_r

    def body_col(x, y):
        # snow-white lighting: lit upper-left, shadow lower-right, deep base
        if x < cx - 8 and y < 66:
            return W_HI
        if x > cx + 10 or y > 92:
            return S_MID if y < 100 else S_DEEP
        if x > cx + 4 and y > 74:
            return S
        return W

    c.paint(shape, body_col)
    # big soft belly patch
    belly = c.ellipse_mask(cx, 80, 23, 22)
    c.paint(belly, lambda x, y: W_HI if x < cx - 2 and y < 78 else (W if y < 86 else S))
    # belly ice rune: chunky snowflake cross in teal
    for (x, y, col) in [(cx, 78, TEAL), (cx, 79, TEAL_L), (cx, 80, TEAL), (cx, 81, TEAL), (cx - 1, 80, TEAL_L), (cx + 1, 80, TEAL_D),
                        (cx - 3, 76, TEAL_L), (cx - 4, 75, TEAL), (cx + 3, 76, TEAL), (cx + 4, 75, TEAL_D),
                        (cx - 3, 84, TEAL), (cx - 4, 85, TEAL_D), (cx + 3, 84, TEAL_L), (cx + 4, 85, TEAL),
                        (cx, 83, TEAL_D), (cx, 84, TEAL)]:
        c.set(x, y, col)
    # ice horns / crown crystals on head top
    horn_l = c.poly_mask([(34, 28), (20, 6), (30, 14), (39, 24), (42, 30)])
    horn_r = c.poly_mask([(78, 28), (92, 6), (82, 14), (73, 24), (70, 30)])
    c.paint(horn_l, lambda x, y: ICE_L if x < 30 else (ICE if y > 16 else ICE_L))
    c.paint(horn_r, lambda x, y: ICE if x < 86 else ICE_D)
    for (x, y, col) in [(29, 8, W_HI), (30, 9, ICE_L), (27, 14, ICE_L), (83, 9, ICE_L), (84, 10, ICE), (32, 20, ICE_L), (80, 20, ICE_L)]:
        if (x, y) in horn_l | horn_r:
            c.set(x, y, col)
    # heavy grumpy brows + eyes
    for (x0, y0) in [(38, 38), (66, 38)]:
        for dx in range(7):
            for dy in range(5):
                c.set(x0 + dx, y0 + dy, INK)
        c.set(x0, y0, ICE_L)
        c.set(x0 + 1, y0, TEAL_L)
        c.set(x0 + 2, y0 + 1, BLUE_L)
    # brows: thick ink brows angled down toward center
    for (x, y) in [(37, 33), (38, 34), (39, 35), (40, 36), (41, 36), (42, 37), (43, 37), (44, 37), (45, 38),
                   (68, 38), (69, 37), (70, 37), (71, 37), (72, 36), (73, 36), (74, 35), (75, 34), (76, 33)]:
        c.set(x, y, INK)
        c.set(x, y + 1, INK)
    # nose/snout: pink broad nose with nostrils + frown mouth under
    snout = c.ellipse_mask(cx, 53, 11, 8)
    c.paint(snout, lambda x, y: PINK_L if x < cx - 2 and y < 52 else (PINK if y < 56 else PINK_D))
    for (x, y, col) in [(cx - 4, 53, PINK_DD), (cx - 3, 53, PINK_DD), (cx + 1, 53, PINK_DD), (cx + 2, 53, PINK_DD), (cx - 1, 56, PINK_DD), (cx, 56, PINK_DD)]:
        c.set(x, y, col)
    mouth = c.poly_mask([(43, 60), (69, 60), (66, 68), (46, 68)])
    c.paint(mouth, lambda x, y: INK if y < 64 or y > 66 else FIRE_RED)
    # fangs
    for (x, y) in [(44, 60), (45, 60), (46, 61), (45, 62)]:
        c.set(x, y, W_HI)
        c.set(x + 20, y, W_HI)
    # cheeks
    for (x, y, col) in [(32, 52, PINK), (33, 52, PINK_L), (80, 52, PINK_D), (81, 52, PINK)]:
        if (x, y) in head:
            c.set(x, y, col)
    # fists: big knuckle paws with cyan glints
    for (fx0, fy0) in [(10, 88), (92, 88)]:
        for (x, y) in [(fx0, fy0), (fx0 + 2, fy0), (fx0 + 4, fy0), (fx0 + 6, fy0), (fx0 + 8, fy0), (fx0, fy0 + 3), (fx0 + 4, fy0 + 3), (fx0 + 8, fy0 + 3)]:
            c.set(x, y, BLUE_L if fx0 < 50 else TEAL_L)
            c.set(x, y + 1, INK)
    # icicles hanging from arms
    for (x, y, col) in [(9, 83, ICE_L), (10, 84, ICE), (16, 86, ICE_L), (17, 87, ICE), (29, 88, ICE_L), (30, 89, ICE), (82, 88, ICE), (83, 89, ICE_D), (95, 86, ICE), (96, 87, ICE_D), (103, 83, ICE), (104, 84, ICE_D)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_mote():
    c = Canvas(16, 16)
    orb = c.ellipse_mask(8, 8, 5, 5)
    c.paint(orb, lambda x, y: FIRE_HI if (x - 6) ** 2 + (y - 6) ** 2 < 4 else (GOLD_L if x < 8 and y < 9 else (GOLD if y < 10 else FIRE_D)))
    c.set(6, 6, W_HI)
    # tiny flame tips
    c.set(7, 1, FIRE_L)
    c.set(8, 0, GOLD)
    c.set(10, 2, FIRE_L)
    c.outline(INK)
    return c


# ===========================================================================
# PROJECTILES / FX
# ===========================================================================
def make_snowball():
    c = Canvas(14, 14)
    orb = c.ellipse_mask(7, 7, 5, 5)
    c.paint(orb, lambda x, y: W_HI if x < 6 and y < 7 else (W if y < 9 else S))
    c.set(4, 4, W_HI)
    c.set(5, 6, S)
    c.set(9, 9, S_MID)
    c.outline(INK)
    return c


def make_frostball():
    c = Canvas(16, 16)
    orb = c.ellipse_mask(8, 8, 6, 6)
    c.paint(orb, lambda x, y: ICE_L if x < 8 and y < 8 else (ICE if y < 10 else ICE_D))
    c.set(6, 5, W_HI)
    c.set(7, 5, ICE_L)
    for (x, y) in [(1, 9), (2, 9), (13, 6), (14, 6), (4, 1), (4, 2)]:
        c.set(x, y, ICE_L)
    c.outline(INK)
    return c


def make_icicle():
    c = Canvas(20, 10)
    m = c.poly_mask([(1, 5), (18, 1), (19, 4), (8, 6), (3, 8)])
    c.paint(m, lambda x, y: ICE_L if y < 4 else (ICE if y < 6 else ICE_D))
    c.set(16, 2, W_HI)
    c.set(8, 3, ICE_L)
    c.outline(INK)
    return c


def make_slush():
    c = Canvas(12, 12)
    m = c.ellipse_mask(6, 6, 4, 4)
    c.paint(m, lambda x, y: TEAL_L if x < 6 else (TEAL if y < 7 else TEAL_D))
    c.set(4, 4, W_HI)
    c.outline(INK)
    return c


def make_fish():
    c = Canvas(30, 18)
    body = c.ellipse_mask(13, 9, 11, 6)
    tail = c.poly_mask([(22, 9), (29, 3), (28, 9), (29, 15)])
    fin = c.poly_mask([(10, 3), (16, 3), (13, 7)])
    shape = body | tail | fin
    c.paint(shape, lambda x, y: ICE_L if x < 12 and y < 8 else (ICE if y < 11 else ICE_M))
    c.paint(tail, lambda x, y: ICE if y < 9 else ICE_D)
    c.set(4, 7, W_HI)
    for (x, y) in [(6, 8), (7, 8)]:
        c.set(x, y, INK)
    c.set(6, 8, W_HI)
    # scales / frost spikes
    for (x, y, col) in [(12, 5, ICE_L), (14, 5, ICE_L), (16, 6, ICE_L), (18, 7, ICE), (15, 11, ICE_D), (18, 12, ICE_D)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_snowflake():
    c = Canvas(9, 9)
    for (x, y) in [(4, 0), (4, 1), (4, 2), (4, 3), (4, 4), (4, 5), (4, 6), (4, 7), (4, 8),
                   (0, 4), (1, 4), (2, 4), (3, 4), (5, 4), (6, 4), (7, 4), (8, 4),
                   (2, 2), (3, 3), (5, 5), (6, 6), (6, 2), (5, 3), (3, 5), (2, 6)]:
        c.set(x, y, ICE_L)
    c.set(4, 4, W_HI)
    for (x, y) in [(1, 2), (7, 2), (1, 6), (7, 6)]:
        c.set(x, y, ICE)
    return c


def make_spark():
    c = Canvas(7, 7)
    for (x, y, col) in [(3, 1, GOLD_L), (3, 2, GOLD_L), (3, 3, W_HI), (3, 4, GOLD_L), (3, 5, GOLD_L),
                        (1, 3, GOLD_L), (2, 3, GOLD_L), (4, 3, GOLD_L), (5, 3, GOLD_L),
                        (2, 2, GOLD), (4, 2, GOLD), (2, 4, GOLD), (4, 4, GOLD)]:
        c.set(x, y, col)
    return c


# ===========================================================================
# ITEM ICONS 32x32 (ground / card icons, centred; equip layers stay separate)
# ===========================================================================
def make_icon_skillet():
    c = Canvas(32, 32)
    # handle (angled toward upper right)
    handle = c.poly_mask([(21, 15), (31, 7), (31, 11), (24, 18)])
    c.paint(handle, lambda x, y: WOOD_L if y < 10 else (WOOD if y < 14 else WOOD_D))
    # pan outer + inner rim
    pan = c.ellipse_mask(14, 19, 12, 9)
    c.paint(pan, lambda x, y: INDIGO if (x - 14) ** 2 / 110 + (y - 19) ** 2 / 70 > 0.42 else NIGHT_D)
    # cast-iron highlight arc
    for (x, y, col) in [(5, 15, BLUE_L), (6, 14, BLUE_L), (7, 13, BLUE_L), (8, 12, BLUE_L), (9, 12, BLUE), (10, 11, BLUE),
                        (19, 26, INDIGO), (20, 25, INDIGO), (21, 24, INDIGO)]:
        if (x, y) in pan:
            c.set(x, y, col)
    # fried egg white
    egg_w = c.poly_mask([(5, 19), (8, 13), (14, 12), (18, 14), (22, 18), (23, 22), (19, 26), (13, 27), (8, 24)])
    c.paint(egg_w, lambda x, y: W_HI if y < 18 else (W if y < 23 else S))
    # yolk
    yolk = c.ellipse_mask(14, 19, 4, 4)
    c.paint(yolk, lambda x, y: GOLD_L if x < 14 and y < 19 else (GOLD if y < 21 else GOLD_D))
    c.set(12, 17, FIRE_HI)
    c.set(13, 17, FIRE_HI)
    # steam pixels
    for (x, y, col) in [(11, 6, W_HI), (12, 5, W), (12, 4, W_HI), (17, 6, W), (18, 5, W_HI)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_fish():
    c = Canvas(32, 32)
    body = c.ellipse_mask(14, 17, 11, 7)
    tail = c.poly_mask([(23, 17), (30, 10), (29, 17), (30, 24)])
    dorsal = c.poly_mask([(10, 8), (16, 6), (17, 10), (12, 11)])
    bellyfin = c.poly_mask([(13, 23), (17, 25), (19, 22)])
    shape = body | tail | dorsal | bellyfin
    c.paint(shape, lambda x, y: ICE_L if x < 12 and y < 15 else (ICE if y < 19 else ICE_M))
    c.paint(tail, lambda x, y: ICE if y < 17 else ICE_D)
    c.paint(dorsal, lambda x, y: TEAL_L if x < 14 else TEAL)
    c.paint(bellyfin, ICE_D)
    # eye + mouth
    for (x, y) in [(8, 15), (9, 15), (8, 16), (9, 16)]:
        c.set(x, y, INK)
    c.set(8, 15, W_HI)
    c.set(4, 18, TEAL_D)
    c.set(5, 19, TEAL_D)
    # frost scales / glints
    for (x, y, col) in [(14, 12, ICE_L), (16, 12, ICE_L), (18, 14, ICE_L), (15, 20, ICE_D), (18, 20, ICE_D), (20, 17, ICE_L),
                        (5, 13, W_HI), (12, 8, ICE_L), (26, 13, ICE_L)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_mittens():
    c = Canvas(32, 32)
    # left mitten (pink/coral) + right mitten (cream) overlapping, chunky
    m1 = c.poly_mask([(3, 26), (3, 12), (7, 7), (12, 6), (15, 10), (14, 17), (17, 18), (17, 22), (13, 26)]) | c.ellipse_mask(8, 20, 6, 6)
    m2 = c.poly_mask([(15, 26), (15, 12), (19, 7), (24, 6), (27, 10), (26, 17), (29, 18), (29, 22), (25, 26)]) | c.ellipse_mask(20, 20, 6, 6)
    c.paint(m2, lambda x, y: W_HI if x < 21 and y < 18 else (W if y < 22 else S))
    c.paint(m1, lambda x, y: PINK_L if x < 8 and y < 15 else (PINK if y < 21 else PINK_D))
    # cuffs
    for (x, y, col) in [(4, 25, TEAL_D), (5, 25, TEAL), (6, 25, TEAL_L), (7, 25, TEAL_D), (8, 25, TEAL),
                        (16, 25, TEAL_D), (17, 25, TEAL), (18, 25, TEAL_L), (19, 25, TEAL_D), (20, 25, TEAL)]:
        c.set(x, y, col)
    for (x, y, col) in [(4, 26, TEAL_L), (5, 26, TEAL_D), (6, 26, TEAL), (7, 26, TEAL_L), (8, 26, TEAL_D),
                        (16, 26, TEAL_L), (17, 26, TEAL_D), (18, 26, TEAL), (19, 26, TEAL_L), (20, 26, TEAL_D)]:
        c.set(x, y, col)
    # snowflakes on mittens
    for (x, y, col) in [(6, 13, W_HI), (6, 14, W), (6, 15, W_HI), (5, 14, W), (7, 14, W), (21, 13, TEAL_L), (21, 14, TEAL), (21, 15, TEAL_L), (20, 14, TEAL), (22, 14, TEAL)]:
        if c.get(x, y)[3] > 0:
            c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_snowflake():
    c = Canvas(32, 32)
    # snowflake charm medallion: 6-arm chunky ice crystal with ring
    ox, oy = 16, 16
    arms = [(0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1)]
    dirs = [(1, 0), (0, 1), (1, 1), (1, -1)]
    for dx, dy in dirs:
        for d in range(1, 11):
            for w in (-1, 0, 1) if d < 8 else (0,):
                x = ox + dx * d + (-dy if dx != 0 else 0) * w
                y = oy + dy * d + (dx if dy == 0 else 0) * w
                if not (0 <= x < 32 and 0 <= y < 32):
                    continue
                col = ICE_L if w < 0 else (ICE if w == 0 else ICE_M)
                if d >= 9:
                    col = W_HI if w <= 0 else ICE_L
                c.set(x, y, col)
    # branch nubs
    for (dx, dy) in [(1, 0), (0, 1)]:
        for sign in (-1, 1):
            for k in range(1, 4):
                x = ox + dx * 6 + (dy * sign) * k
                y = oy + dy * 6 + (dx * sign) * k
                c.set(x, y, ICE_L if k < 3 else ICE)
    # gold center gem
    for (x, y, col) in [(15, 15, GOLD_L), (16, 15, GOLD_L), (15, 16, GOLD), (16, 16, GOLD), (16, 17, GOLD_D), (15, 17, GOLD_D), (17, 16, GOLD_D), (14, 16, GOLD_L)]:
        c.set(x, y, col)
    # cord loop at top
    for (x, y, col) in [(14, 3, TEAL), (15, 2, TEAL_L), (16, 2, TEAL_L), (17, 3, TEAL), (14, 4, TEAL_D), (17, 4, TEAL_D)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_beanie():
    c = Canvas(32, 32)
    # centered crimson ribbed beanie with cream pom
    pom = c.ellipse_mask(16, 6, 5, 4)
    c.paint(pom, lambda x, y: C("#fff1d6") if x < 18 else (C("#e3cdaa") if y > 6 else C("#fff1d6")))
    c.set(14, 4, W_HI)
    c.set(15, 4, W_HI)
    dome = c.ellipse_mask(16, 16, 13, 10, cond=lambda x, y: y <= 21)
    c.paint(dome, lambda x, y: C("#ff9aa8") if x < 14 and y < 16 else (C("#e85572") if y < 20 else C("#a83250")))
    # ribbed brim
    brim = c.rect_mask(3, 20, 28, 25)
    c.paint(brim, lambda x, y: C("#ff9aa8") if x % 4 == 0 and y < 22 else (C("#e85572") if x % 4 else C("#ff9aa8")))
    for y in (24, 25):
        for x in range(3, 29):
            c.set(x, y, C("#a83250"))
    for x in range(4, 28):
        if x % 4 == 1:
            for y in range(21, 25):
                c.set(x, y, C("#e85572"))
    # knit highlights
    for (x, y, col) in [(9, 13, C("#ff9aa8")), (10, 12, C("#ff9aa8")), (11, 12, C("#ff9aa8")), (20, 13, C("#b83f7c"))]:
        if (x, y) in dome:
            c.set(x, y, col)
    c.outline(INK)
    return c


def make_icon_scarf():
    c = Canvas(32, 32)
    # folded warm teal scarf icon: loop + two tail ends
    # top loop
    loop = c.ellipse_mask(16, 13, 11, 8)
    inner = c.ellipse_mask(16, 13, 6, 4)
    ring = loop - inner
    c.paint(ring, lambda x, y: TEAL_L if x < 16 and y < 12 else (TEAL if y < 16 else TEAL_D))
    # tail hanging right
    tail1 = c.poly_mask([(18, 17), (24, 17), (25, 28), (19, 28)])
    c.paint(tail1, lambda x, y: TEAL_L if x < 21 else (TEAL if y < 24 else TEAL_D))
    tail2 = c.poly_mask([(10, 19), (16, 20), (14, 29), (9, 28)])
    c.paint(tail2, lambda x, y: TEAL if x < 13 else (TEAL_D if y < 26 else TEAL_DD))
    # fringe tips
    for (x, y, col) in [(19, 28, TEAL_L), (21, 28, TEAL), (23, 28, TEAL_D), (20, 29, TEAL_L), (22, 29, TEAL_D),
                        (10, 29, TEAL), (12, 29, TEAL_D), (14, 29, TEAL_D)]:
        c.set(x, y, col)
    # zigzag knit pattern
    for (x, y, col) in [(8, 11, TEAL_D), (9, 10, TEAL_D), (10, 11, TEAL_D), (11, 10, TEAL_D), (12, 11, TEAL_D),
                        (20, 11, TEAL_D), (21, 10, TEAL_D), (22, 11, TEAL_D), (23, 10, TEAL_D), (24, 11, TEAL_D)]:
        if (x, y) in ring:
            c.set(x, y, col)
    c.outline(INK)
    return c


ICONS = [
    ("icon_hot_skillet", make_icon_skillet),
    ("icon_frozen_fish", make_icon_fish),
    ("icon_wool_mittens", make_icon_mittens),
    ("icon_snowflake_charm", make_icon_snowflake),
    ("icon_beanie_crimson", make_icon_beanie),
    ("icon_scarf_teal", make_icon_scarf),
]


def build_character_assets():
    out = {}
    for name, fn in [
        ("flea", make_flea),
        ("thief", make_thief),
        ("shaman", make_shaman),
        ("boss_big_frost", make_boss),
        ("heat_mote", make_mote),
        ("proj_snowball", make_snowball),
        ("proj_frostball", make_frostball),
        ("proj_icicle", make_icicle),
        ("proj_slush", make_slush),
        ("proj_frozen_fish", make_fish),
        ("fx_snowflake", make_snowflake),
        ("fx_spark", make_spark),
    ] + ICONS:
        c = fn()
        c.save(name + ".png")
        out[name] = c
    return out
