#!/usr/bin/env python3
"""Fable world extras: manifest variants + room pieces (1 native px)."""
from __future__ import annotations

import math

from .world import (
    Canvas, C, INK, NIGHT_D, NIGHT, INDIGO, BLUE, BLUE_L, W, W_HI, S, S_MID, S_DEEP,
    TEAL, TEAL_L, TEAL_D, TEAL_DD, PURPLE, PURPLE_L, PURPLE_D, PURPLE_DD, PINK, PINK_L, PINK_D,
    FIRE, FIRE_L, FIRE_HI, FIRE_D, FIRE_DD, FIRE_RED, ICE_L, ICE, ICE_M, ICE_D, ICE_DD,
    WOOD_L, WOOD, WOOD_D, WOOD_DD, ROCK_HI, ROCK_L, ROCK, ROCK_D, ROCK_DD, GOLD, GOLD_L, GOLD_D,
    PINE_HI, PINE_L, PINE, PINE_D, PINE_DD, TILE_MASK, tile_f, make_campfire, make_pine, make_rock,
)


def make_igloo_door():
    """Doorway overlay for the igloo (32x44, anchor bottom-centre)."""
    c = Canvas(32, 44)
    cx = 16
    opening = set()
    for y in range(6, 42):
        if y < 16:
            t = (16 - y) / 10.0
            half = 12.0 * math.sqrt(max(0.0, 1.0 - t * t))
            for x in range(int(cx - half), int(cx + half) + 1):
                opening.add((x, y))
        else:
            for x in range(3, 29):
                opening.add((x, y))
    frame = set()
    for (x, y) in opening:
        for dx in (-2, -1, 0, 1, 2):
            for dy in (-2, -1, 0, 1, 2):
                if (x + dx, y + dy) not in opening:
                    frame.add((x + dx, y + dy))
    c.paint(frame, lambda x, y: W_HI if x < cx - 3 else (S if x < cx + 4 else S_MID))
    for (x, y) in opening:
        col = NIGHT_D
        if y > 20:
            col = NIGHT
        if y > 28 and abs(x - cx) < 10:
            col = INDIGO
        if y > 31 and abs(x - cx) < 8:
            col = FIRE_RED
        if y > 34 and abs(x - cx) < 6:
            col = FIRE_DD
        if y > 36 and abs(x - cx) < 5:
            col = FIRE_D
        if y > 38 and abs(x - (cx - 1)) < 3:
            col = FIRE
        if y >= 40 and abs(x - (cx - 1)) < 2:
            col = FIRE_L
        c.set(x, y, col)
    for (x, y, col) in [(15, 41, FIRE_HI), (16, 41, FIRE_L), (14, 40, FIRE_L), (15, 40, FIRE_HI), (16, 40, FIRE), (17, 40, FIRE),
                        (14, 39, FIRE), (15, 39, FIRE_HI), (16, 39, FIRE), (17, 39, FIRE_D)]:
        c.set(x, y, col)
    for (x, y, col) in [(2, 14, ICE_L), (3, 15, ICE), (4, 15, ICE_L), (27, 15, ICE_L), (28, 16, ICE), (29, 16, ICE_L)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_igloo_wreck():
    """Shattered igloo mound with dark doorway crater and embers (112x88)."""
    c = Canvas(112, 88)
    mound_pts = [(6, 82), (10, 64), (22, 54), (30, 42), (44, 38), (54, 46), (64, 34), (78, 40), (88, 52), (102, 58), (108, 78), (100, 86), (16, 86)]
    m = c.poly_mask(mound_pts)
    c.paint(m, lambda x, y: W_HI if y < 50 and x < 78 else (W if y < 66 else (S if y < 78 else S_MID)))
    for (x0, y0, x1, y1, col) in [(24, 58, 44, 50, S), (30, 66, 52, 60, S_MID), (70, 52, 90, 60, S), (64, 68, 92, 70, S_MID),
                                  (14, 76, 34, 72, S), (82, 76, 102, 72, S)]:
        for t in range(22):
            x = x0 + (x1 - x0) * t // 21
            y = y0 + (y1 - y0) * t // 21
            if (x, y) in m:
                c.set(x, y, col)
                c.set(x, y + 1, S if col == S_MID else S_MID)
    crater = c.ellipse_mask(56, 70, 22, 15)
    c.paint(crater, lambda x, y: NIGHT_D if y < 66 else NIGHT)
    for (x, y) in crater:
        if 58 < y < 78 and abs(x - 56) < 12 - (78 - y) // 3:
            c.set(x, y, FIRE_RED if y < 70 else (FIRE_DD if y < 73 else FIRE_D))
        if 70 < y < 78 and abs(x - 55) < 6:
            c.set(x, y, FIRE if y < 76 else FIRE_L)
    for (x, y, col) in [(82, 48, ICE_L), (83, 49, ICE), (84, 50, ICE_D), (82, 49, ICE), (81, 50, ICE), (84, 48, ICE_L), (83, 50, ICE_D)]:
        c.set(x, y, col)
    for (x, y, col) in [(34, 42, W_HI), (35, 42, W_HI), (36, 43, W_HI), (66, 36, W_HI), (67, 36, W_HI), (68, 37, W), (58, 48, W_HI)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_campfire_frame(frame):
    """Four-step flicker variants built from the shared 40x48 campfire base."""
    base = make_campfire()
    c = Canvas(40, 48)
    for y in range(36, 48):
        for x in range(40):
            if base.get(x, y)[3] > 0:
                c.set(x, y, base.get(x, y))
    shift = [0, 1, 0, -1][frame % 4]
    for y in range(6, 38):
        wob = 0
        if frame == 1:
            wob = 1 if (y % 9) < 4 else 0
        elif frame == 2:
            wob = -1 if (y % 7) < 3 else 0
        elif frame == 3:
            wob = 1 if y > 22 else 0
        dx = shift + wob
        for x in range(4, 36):
            col = base.get(x, y)
            if col[3] > 0:
                c.set(x + dx, y, col)
    if frame == 1:
        for (x, y, col) in [(20, 6, FIRE_D), (21, 6, FIRE_D), (20, 7, FIRE_L), (21, 7, FIRE)]:
            c.set(x, y, col)
    elif frame == 2:
        for (x, y, col) in [(28, 14, GOLD), (9, 24, FIRE), (31, 29, FIRE_L)]:
            c.set(x, y, col)
    elif frame == 3:
        for (x, y, col) in [(12, 10, GOLD), (27, 18, FIRE), (31, 22, FIRE_L), (8, 33, FIRE_D)]:
            c.set(x, y, col)
    c.outline(INK)
    for (x, y, col) in [(19, 31, FIRE_HI), (20, 31, FIRE_HI), (19, 32, FIRE_HI), (20, 32, FIRE_L), (19, 33, FIRE_L), (20, 33, FIRE_L)]:
        c.set(x, y, col)
    return c


def make_pine_variant(variant=0):
    c = Canvas(48, 80)
    cx = 24
    trunk = c.rect_mask(20, 60, 27, 75)
    c.paint(trunk, lambda x, y: WOOD_L if x < 23 else (WOOD if x < 26 else WOOD_D))
    c.set(21, 71, WOOD_D)
    c.set(22, 72, WOOD_D)
    tiers_by_v = [
        [(66, 14, 21), (54, 13, 18), (42, 12, 15), (30, 11, 12), (18, 10, 9)],
        [(67, 15, 22), (55, 14, 19), (43, 12, 16), (31, 11, 12), (20, 9, 10)],
        [(65, 13, 20), (53, 13, 19), (41, 12, 16), (29, 11, 13), (17, 10, 10)],
    ]
    tiers = tiers_by_v[variant % 3]
    for (base_y, half, top_y) in tiers:
        pts = [(cx, top_y), (cx + half, base_y), (cx + half * 0.55, base_y - 2), (cx + half * 0.7, base_y - 1),
               (cx, base_y + 2), (cx - half * 0.7, base_y - 1), (cx - half * 0.55, base_y - 2), (cx - half, base_y)]
        m = c.poly_mask(pts)

        def shade(x, y, base_y=base_y, half=half):
            if x < cx - half * 0.25 and y < base_y - 4:
                return PINE_HI if y < base_y - 9 else PINE_L
            if x > cx + half * 0.25 or y > base_y - 2:
                return PINE_D if x < cx + half * 0.6 else PINE_DD
            return PINE

        c.paint(m, shade)
        for x in range(cx - half + 2, cx + half - 1):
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
    c.outline(INK)
    sparks = [
        [(17, 16, W_HI), (18, 19, W_HI), (31, 28, W_HI), (15, 40, W_HI), (33, 43, S_MID), (11, 54, W_HI), (35, 58, S)],
        [(16, 18, W_HI), (30, 20, W_HI), (19, 32, W_HI), (34, 42, W_HI), (14, 50, S_MID), (36, 61, W_HI)],
        [(18, 14, W_HI), (31, 25, W_HI), (13, 39, W_HI), (34, 47, W_HI), (10, 56, W_HI), (37, 55, S_MID)],
    ][variant % 3]
    for (x, y, col) in sparks:
        c.set(x, y, col)
    return c


def make_rock_variant(variant=0):
    c = Canvas(40, 28)
    if variant % 2 == 0:
        big = c.poly_mask([(5, 23), (7, 14), (13, 7), (22, 5), (31, 9), (36, 17), (34, 24), (26, 26), (10, 26)])
        small = c.poly_mask([(2, 25), (4, 20), (9, 18), (13, 22), (11, 26), (4, 26)])
    else:
        big = c.poly_mask([(4, 24), (6, 16), (12, 10), (18, 6), (26, 7), (33, 13), (36, 20), (33, 25), (24, 26), (10, 26)])
        small = c.poly_mask([(28, 25), (30, 20), (35, 19), (38, 23), (36, 26), (30, 26)])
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
    for (x, y) in [(14, 10), (15, 11), (16, 12), (17, 13), (18, 14), (24, 12), (25, 13), (26, 14), (27, 15), (20, 19), (21, 20), (22, 21)]:
        if (x, y) in big:
            c.set(x, y, ROCK_D if x > 21 else ROCK)
    cap = {(x, y) for (x, y) in big | small if y < 11 + (1 if x > 18 else 0) + (2 if x > 27 else 0)}
    c.paint(cap, lambda x, y: W_HI if x < 15 else W)
    for (x, y) in list(cap):
        if y > 8 and x > 12:
            c.set(x, y, S)
    for (x, y, col) in [(25, 8, W_HI), (26, 8, W_HI), (25, 9, W), (11, 8, W_HI)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_ice_boulder(variant=0):
    """Big ice-crystal boulder prop (36x30) for the ice obstacle keys."""
    c = Canvas(36, 30)
    base = c.ellipse_mask(18, 26, 16, 4)
    c.paint(base, lambda x, y: W if y < 26 else S)
    if variant % 2 == 0:
        pts = [
            ([(17, 2), (26, 9), (28, 25), (15, 27), (8, 22), (9, 10)], 0),
            ([(7, 13), (12, 22), (10, 26), (4, 24), (2, 18)], 1),
            ([(28, 15), (34, 21), (32, 26), (26, 26), (24, 21)], 2),
        ]
    else:
        pts = [
            ([(14, 3), (24, 5), (30, 16), (27, 26), (13, 27), (6, 19), (8, 8)], 0),
            ([(3, 20), (8, 15), (12, 22), (10, 26), (4, 25)], 1),
            ([(28, 12), (34, 17), (34, 24), (29, 26), (26, 20)], 2),
        ]
    for (p, idx) in pts:
        m = c.poly_mask(p)
        c.paint(m, lambda x, y, idx=idx: ICE_L if (x < 16 + idx * 4 and y < 16) else (ICE if y < 22 else ICE_D))
        for (x, y) in m:
            if y > 23:
                c.set(x, y, ICE_DD)
    for (x, y, col) in [(13, 7, ICE_L), (14, 8, W_HI), (15, 9, ICE_L), (16, 10, ICE_L), (17, 11, ICE_L), (18, 12, ICE_L),
                        (21, 8, W_HI), (22, 9, ICE_L), (7, 18, ICE_L), (8, 19, ICE), (29, 19, ICE_L), (30, 20, ICE)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_twig(variant=0):
    c = Canvas(28, 16)
    if variant % 2 == 0:
        segs = [((3, 12), (14, 8)), ((14, 8), (21, 3)), ((14, 8), (23, 10)), ((8, 10), (11, 5))]
    else:
        segs = [((4, 6), (13, 10)), ((13, 10), (24, 12)), ((13, 10), (19, 4)), ((13, 10), (9, 13))]
    for (a, b) in segs:
        x0, y0 = a
        x1, y1 = b
        steps = max(abs(x1 - x0), abs(y1 - y0), 1)
        for t in range(steps + 1):
            x = x0 + (x1 - x0) * t // steps
            y = y0 + (y1 - y0) * t // steps
            c.set(x, y, WOOD_D)
            c.set(x, y + 1, WOOD)
    for (x, y, col) in [(12, 6, W_HI), (13, 5, W_HI), (14, 6, W), (15, 7, W), (16, 7, S), (17, 8, W)]:
        c.set(x, y, col)
    return c


def make_deco_shard(variant=0):
    c = Canvas(24, 24)
    base = c.ellipse_mask(12, 20, 10, 3)
    c.paint(base, lambda x, y: W if y < 20 else S)
    if variant % 2 == 0:
        shapes = [([(11, 4), (16, 17), (12, 21), (7, 18)], 0), ([(5, 11), (8, 19), (4, 21), (2, 17)], 1)]
    else:
        shapes = [([(15, 5), (18, 17), (14, 21), (9, 18)], 0), ([(5, 14), (9, 18), (6, 21), (2, 18)], 2)]
    for (pts, idx) in shapes:
        m = c.poly_mask(pts)
        c.paint(m, lambda x, y, idx=idx: ICE_L if x < 10 + idx else (ICE if x < 14 + idx else ICE_D))
        for (x, y) in m:
            if y > 18:
                c.set(x, y, ICE_DD)
    for (x, y, col) in [(11, 8, W_HI), (11, 9, ICE_L), (12, 10, ICE_L), (4, 15, ICE_L)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


def make_chest_open():
    c = Canvas(36, 32)
    body = c.rect_mask(4, 14, 31, 27)
    body -= {(4, 14), (31, 14), (4, 27), (31, 27)}
    c.paint(body, lambda x, y: WOOD_L if y < 18 else (WOOD if y < 24 else WOOD_D))
    inside = c.rect_mask(5, 9, 30, 16)
    c.paint(inside, lambda x, y: NIGHT_D if y < 14 else NIGHT)
    for (x, y, col) in [(14, 11, GOLD_L), (15, 11, GOLD_L), (16, 11, GOLD), (17, 11, W_HI), (18, 11, GOLD_L), (19, 11, GOLD),
                        (13, 12, GOLD), (14, 12, W_HI), (15, 12, GOLD_L), (16, 12, W_HI), (17, 12, GOLD_L), (18, 12, GOLD), (20, 12, GOLD_L),
                        (15, 13, GOLD), (16, 13, GOLD_L), (17, 13, GOLD), (22, 12, GOLD_L)]:
        c.set(x, y, col)
    lid = c.poly_mask([(7, 3), (28, 3), (31, 6), (31, 10), (4, 10), (4, 6)])
    c.paint(lid, lambda x, y: WOOD_L if y < 6 else WOOD)
    snow = c.poly_mask([(9, 2), (27, 2), (29, 4), (26, 6), (20, 5), (15, 7), (11, 5), (7, 4)])
    c.paint(snow, lambda x, y: W_HI if y < 4 else W)
    for x in range(5, 31):
        if c.get(x, 10)[3] > 0:
            c.set(x, 10, WOOD_DD if x % 2 else WOOD_D)
    for y in range(15, 28):
        c.set(10, y, TEAL if y < 22 else TEAL_D)
        c.set(25, y, TEAL if y < 22 else TEAL_D)
        c.set(11, y, TEAL_D if y > 20 else TEAL_L)
        c.set(26, y, TEAL_DD if y > 20 else TEAL_D)
    gold = c.rect_mask(15, 15, 20, 22)
    c.paint(gold, lambda x, y: GOLD_L if x < 17 and y < 18 else (GOLD if y < 20 else GOLD_D))
    c.set(17, 18, NIGHT_D)
    c.set(18, 18, NIGHT_D)
    c.set(17, 19, INK)
    c.set(18, 19, NIGHT_D)
    for (x, y, col) in [(4, 12, GOLD), (31, 12, GOLD_D), (4, 25, GOLD_D), (31, 25, GOLD_D)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


# ===========================================================================
# ROOM PIECES (same legacy canvas sizes, Fable style, 1 native px)
# ===========================================================================
def make_room_floor(variant=0):
    c = Canvas(64, 32)
    base = C("#7e86c4")
    light = C("#9aa2dc")
    hi = C("#b4bbea")
    dark = C("#646ba8")
    deep = C("#51578f")
    for (x, y) in TILE_MASK:
        f = tile_f(x, y)
        col = base
        band = (x + y // 2) % 11
        if band < 3:
            col = light
        if band == 0:
            col = dark
        if f > 0.70:
            col = dark
        if f > 0.88:
            col = deep
        if variant == 1 and f < 0.62 and 36 < x < 58 and 13 < y < 25:
            col = C("#8a91cf")
        c.set(x, y, col)
    for (x, y, col) in [(20, 12, dark), (21, 12, dark), (22, 12, dark), (42, 21, dark), (43, 21, dark), (44, 21, dark),
                        (32, 7, hi), (33, 8, hi), (34, 9, hi), (26, 22, hi), (27, 23, hi)]:
        if (x, y) in TILE_MASK:
            c.set(x, y, col)
    return c


def make_room_wall():
    c = Canvas(72, 92)
    wall = c.rect_mask(6, 14, 65, 85)
    wall -= {(6, 14), (7, 14), (8, 15), (6, 15), (65, 14), (64, 14), (63, 15), (65, 15)}
    c.paint(wall, lambda x, y: W_HI if x < 22 and y < 42 else (W if y < 60 else S))
    cap = c.poly_mask([(5, 19), (9, 10), (22, 7), (36, 5), (50, 7), (63, 10), (67, 19), (58, 16), (45, 14), (36, 13), (27, 14), (14, 16)])
    c.paint(cap, lambda x, y: W_HI if y < 11 else W)
    for (x, y) in list(cap):
        if y > 12 and x > 38:
            c.set(x, y, S)
    for row_y in (32, 50, 68):
        for x in range(6, 66):
            if (x, row_y) in wall:
                c.set(x, row_y, S)
                if (x, row_y + 1) in wall:
                    c.set(x, row_y + 1, W_HI if x < 36 else S_MID)
    for sx, y0, y1 in [(22, 14, 31), (44, 14, 31), (32, 33, 49), (54, 33, 49), (20, 51, 67), (42, 51, 67), (30, 69, 84), (52, 69, 84)]:
        for y in range(y0, y1):
            if (sx, y) in wall:
                c.set(sx, y, S if sx < 36 else S_MID)
    base = c.rect_mask(6, 80, 65, 85)
    c.paint(base, lambda x, y: INDIGO if y < 83 else INK)
    for x in range(8, 64, 4):
        c.set(x, 82, TEAL)
        c.set(x + 1, 82, TEAL_D)
    for (x, y, col) in [(34, 44, INK), (35, 44, INK), (36, 44, INK), (37, 44, INK), (34, 45, TEAL_DD), (35, 45, TEAL), (36, 45, TEAL_L), (37, 45, TEAL_D),
                        (35, 49, S), (36, 49, S_MID)]:
        c.set(x, y, col)
    c.outline(INK)
    return c


MAT_COLORS = [
    ("pink", PINK, PINK_L, PINK_D),
    ("teal", TEAL, TEAL_L, TEAL_D),
    ("gold", GOLD, GOLD_L, GOLD_D),
    ("violet", PURPLE, PURPLE_L, PURPLE_D),
    ("blue", ICE, ICE_L, ICE_D),
    ("cream", C("#fff1d6"), W_HI, C("#d9b98a")),
]


def make_mat(index):
    c = Canvas(88, 44)
    base, light, dark = MAT_COLORS[index % 6][1:]
    outer = c.ellipse_mask(44, 22, 40, 18)
    inner = c.ellipse_mask(44, 22, 31, 13)
    for i in range(24):
        a = i * math.pi / 12
        x = int(round(44 + math.cos(a) * 42))
        y = int(round(22 + math.sin(a) * 20))
        c.set(x, y, dark)
        c.set(x, y + 1, dark)
    c.paint(outer, lambda x, y: light if y < 17 and x < 44 else (base if y < 27 else dark))
    c.paint(outer - inner, lambda x, y: light if y < 17 else (base if y < 27 else dark))
    c.paint(inner, lambda x, y: dark if y < 20 else base)
    ring2 = c.ellipse_mask(44, 22, 26, 10) - c.ellipse_mask(44, 22, 23, 8)
    c.paint(ring2, light)
    for (dx, dy) in [(0, -5), (0, -4), (0, -3), (0, -2), (0, -1), (0, 0), (0, 1), (0, 2), (0, 3), (0, 4), (0, 5),
                     (-6, 0), (-5, 0), (-4, 0), (-3, 0), (-2, 0), (-1, 0), (1, 0), (2, 0), (3, 0), (4, 0), (5, 0), (6, 0),
                     (-3, -2), (-2, -1), (-1, 1), (1, 2), (2, 3), (3, 2), (2, 1), (1, -1), (-1, -2), (-2, -3)]:
        c.set(44 + dx, 22 + dy, W_HI if dx < 0 else light)
    c.set(44, 22, W_HI)
    for x in range(20, 69):
        if c.get(x, 33)[3] > 0 and (x + 33) % 3 == 0:
            c.set(x, 33, dark)
    c.outline(INK)
    return c


def make_door_mat():
    c = Canvas(128, 64)
    outer = c.ellipse_mask(64, 32, 60, 27)
    inner = c.ellipse_mask(64, 32, 53, 22)
    c.paint(outer, lambda x, y: W_HI if y < 24 else (W if y < 40 else S))
    c.paint(outer - inner, lambda x, y: TEAL_L if y < 25 else (TEAL if y < 40 else TEAL_D))
    c.paint(inner, lambda x, y: W_HI if y < 26 else (W if y < 38 else S))
    for (x, y) in inner - c.ellipse_mask(64, 32, 49, 20):
        if ((x // 5) + (y // 3)) % 3 != 0:
            c.set(x, y, GOLD_L if y < 32 else GOLD)
    for (cx, cy, s) in [(64, 40, 1.0), (64, 30, 0.78)]:
        w = int(18 * s)
        h = int(11 * s)
        for d in range(h):
            half = int(w * (1 - d / h))
            for x in range(cx - half, cx + half + 1):
                yy = cy - d
                if (x, yy) in inner:
                    c.set(x, yy, TEAL_D if d < 2 else (TEAL if d < h - 2 else TEAL_DD))
                if (x, yy + 3) in inner and d >= 2:
                    c.set(x, yy + 3, TEAL_L)
    for (cx, cy) in [(26, 32), (102, 32)]:
        for dx, dy in [(0, -5), (0, -4), (0, -3), (0, -2), (0, -1), (0, 0), (0, 1), (0, 2), (0, 3), (0, 4), (0, 5),
                       (-5, 0), (-4, 0), (-3, 0), (-2, 0), (-1, 0), (1, 0), (2, 0), (3, 0), (4, 0), (5, 0)]:
            c.set(cx + dx, cy + dy, PURPLE_L if dy < 0 else PURPLE)
    c.outline(INK)
    return c


def make_lantern():
    c = Canvas(36, 52)
    for (x, y, col) in [(17, 48, WOOD_D), (18, 48, WOOD_D), (19, 48, WOOD_D), (16, 49, WOOD), (17, 49, WOOD_L), (18, 49, WOOD), (19, 49, WOOD_D), (20, 49, WOOD_D)]:
        c.set(x, y, col)
    post = c.rect_mask(16, 30, 19, 48)
    c.paint(post, lambda x, y: WOOD_L if x < 18 else WOOD_D)
    box = c.rect_mask(8, 14, 27, 32)
    c.paint(box, lambda x, y: BLUE if y < 22 else INDIGO)
    glass = c.rect_mask(11, 17, 24, 29)
    c.paint(glass, lambda x, y: FIRE_HI if 14 < x < 21 and 19 < y < 27 else (FIRE_L if y < 25 else FIRE))
    for (x, y, col) in [(17, 21, FIRE_L), (18, 21, FIRE_HI), (16, 22, FIRE), (17, 22, FIRE_HI), (18, 22, FIRE_L), (19, 22, FIRE),
                        (17, 23, FIRE_L), (18, 23, FIRE), (17, 24, FIRE), (18, 24, FIRE_D)]:
        c.set(x, y, col)
    for x in (10, 17, 18, 25):
        for y in range(15, 32):
            c.set(x, y, INK if x in (10, 25) else (INDIGO if y < 20 else INK))
    for y in (16, 30, 31):
        for x in range(9, 27):
            c.set(x, y, INK if y != 16 else INDIGO)
    roof = c.poly_mask([(7, 14), (28, 14), (24, 7), (11, 7)])
    c.paint(roof, lambda x, y: BLUE_L if x < 17 and y < 11 else (BLUE if y < 12 else INDIGO))
    snow = c.poly_mask([(10, 5), (24, 5), (27, 8), (22, 9), (17, 8), (12, 10), (7, 9)])
    c.paint(snow, lambda x, y: W_HI if y < 8 else S)
    c.outline(INK)
    return c


def make_room_rug():
    c = Canvas(140, 70)
    outer = c.ellipse_mask(70, 35, 66, 29)
    inner = c.ellipse_mask(70, 35, 58, 24)
    c.paint(outer, lambda x, y: PURPLE_D if y < 26 else (PURPLE_DD if y < 43 else C("#2a2260")))
    c.paint(outer - inner, lambda x, y: PURPLE_L if y < 26 else (PURPLE if y < 40 else PURPLE_D))
    for (y0, amp, col) in [(31, 5, TEAL), (37, 4, PINK), (43, 5, PURPLE_L)]:
        for x in range(14, 126):
            yc = int(round(y0 + amp * math.sin((x - 14) / 18.0)))
            for dy in range(-1, 2):
                if c.get(x, yc + dy)[3] > 0:
                    c.set(x, yc + dy, col if dy == 0 else (TEAL_D if col == TEAL else (PINK_D if col == PINK else PURPLE)))
    med = c.ellipse_mask(70, 35, 14, 9)
    c.paint(med, lambda x, y: NIGHT_D if y < 35 else INDIGO)
    for (dx, dy) in [(0, -7), (0, -6), (0, -5), (0, -4), (0, -3), (0, -2), (0, -1), (0, 0), (0, 1), (0, 2), (0, 3), (0, 4), (0, 5), (0, 6), (0, 7),
                     (-11, 0), (-10, 0), (-9, 0), (-8, 0), (-7, 0), (-6, 0), (-5, 0), (-4, 0), (-3, 0), (-2, 0), (-1, 0), (1, 0), (2, 0), (3, 0), (4, 0), (5, 0), (6, 0), (7, 0), (8, 0), (9, 0), (10, 0), (11, 0)]:
        c.set(70 + dx, 35 + dy, GOLD_L if dx < 0 else GOLD)
    for (x, y, col) in [(70, 35, W_HI), (67, 35, GOLD_L), (73, 35, GOLD), (70, 32, GOLD_L), (70, 38, GOLD_D),
                        (64, 30, TEAL_L), (76, 30, TEAL), (64, 40, TEAL), (76, 40, PINK)]:
        c.set(x, y, col)
    for i in range(36):
        a = i * math.pi / 18
        x = int(round(70 + math.cos(a) * 68))
        y = int(round(35 + math.sin(a) * 32))
        if 0 <= x < 140 and 0 <= y < 70:
            c.set(x, y, GOLD)
            c.set(x, y + 1, GOLD_D)
    c.outline(INK)
    return c
