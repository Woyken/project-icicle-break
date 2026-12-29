#!/usr/bin/env python3
"""Project Icicle Break - enemy, boss and projectile pixel-art generator.

Deterministic Python 3 + Pillow generator for the manifest entries in groups
"enemy", "boss" and "projectile" (see src/render/assetManifest.ts).

Usage:
    python tools/art/enemies.py            # write all sprites + contact sheet
    python tools/art/enemies.py --verify   # only verify existing files vs manifest
    python tools/art/enemies.py --no-sheet # sprites only

All sprites are authored at native resolution with opaque palette pixels
(plus a few intentionally soft glow pixels), dark #060a1c / #0b1230 outlines
and the Blue-hour aurora palette from src/styles/tokens.css.
"""

from __future__ import annotations

import argparse
import math
import os
import re
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

# --------------------------------------------------------------------------- #
# Palette (Blue-hour aurora)
# --------------------------------------------------------------------------- #


def rgb(h: str):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


PAL = {
    # inks / night
    "ink": "#060a1c",
    "ink2": "#0b1230",
    "n900": "#040816",
    "n800": "#0b1230",
    "n700": "#0d1330",
    "n600": "#141d47",
    "n500": "#18224f",
    "n400": "#1d2a5c",
    "n300": "#27356b",
    # snow
    "snow0": "#eaf3ff",
    "snow1": "#c7d6f5",
    "snow2": "#8ea6dc",
    "snow3": "#627dc2",
    "snow4": "#415a9c",
    "white": "#ffffff",
    # ice / frozen
    "ice0": "#e8faff",
    "ice1": "#b8ecff",
    "ice2": "#7fd8ff",
    "ice3": "#3b9be6",
    "ice4": "#2a63b8",
    "ice5": "#1c3d82",
    # aurora teal
    "teal0": "#b4f9e8",
    "teal1": "#4be0c0",
    "teal2": "#22a99e",
    "teal3": "#17707a",
    # aurora violet
    "vio0": "#e6d9ff",
    "vio1": "#c4a4ff",
    "vio2": "#9b6bff",
    "vio3": "#7749e2",
    "vio4": "#5733b4",
    "vio5": "#3c2688",
    "vio6": "#281a5e",
    # aurora pink / rosy
    "pink0": "#ffd3ef",
    "pink1": "#ff7ad9",
    "pink2": "#d552b4",
    "pink3": "#9c3488",
    "rosy0": "#ffd0dc",
    "rosy1": "#ff8aa8",
    "rosy2": "#e05e86",
    "rosy3": "#a83a68",
    "blush": "#f490b6",
    # fire / warm glow
    "fire0": "#fff4cc",
    "fire1": "#ffe08a",
    "fire2": "#ffb347",
    "fire3": "#ff7a2f",
    "fire4": "#d14f1f",
    "fire5": "#8f3218",
    # twigs (violet-brown wood)
    "twig0": "#b08cc0",
    "twig1": "#7e5a92",
    "twig2": "#553d6b",
    "twig3": "#35264d",
}

_C = {k: rgb(v) for k, v in PAL.items()}


def col(c):
    if isinstance(c, str):
        return _C[c]
    return c


# --------------------------------------------------------------------------- #
# Pixel toolkit
# --------------------------------------------------------------------------- #


def ell(w, h, cx, cy, rx, ry):
    """Filled ellipse in pixel-centre coordinates (pixel i spans [i, i+1))."""
    yy, xx = np.mgrid[0:h, 0:w]
    return ((xx + 0.5 - cx) / rx) ** 2 + ((yy + 0.5 - cy) / ry) ** 2 <= 1.0


def poly(w, h, pts):
    im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(im).polygon([(float(x), float(y)) for x, y in pts], fill=255)
    return np.array(im) > 127


def pline(w, h, pts, width=1):
    im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(im).line([(float(x), float(y)) for x, y in pts], fill=255, width=int(width))
    return np.array(im) > 127


def tube(w, h, pts, rs, samples=140):
    """Chain of discs along a polyline; rs = (r_start, r_end) or per-point radii."""
    pts = np.asarray(pts, dtype=float)
    if isinstance(rs, (int, float)):
        rs = [float(rs)] * len(pts)
    elif len(rs) == 2 and len(pts) != 2:
        rs = list(np.linspace(rs[0], rs[1], len(pts)))
    rs = np.asarray(rs, dtype=float)
    seg = np.sqrt(((pts[1:] - pts[:-1]) ** 2).sum(axis=1))
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    m = np.zeros((h, w), bool)
    for t in np.linspace(0.0, cum[-1], samples):
        i = int(np.clip(np.searchsorted(cum, t, side="right") - 1, 0, len(pts) - 2))
        f = (t - cum[i]) / max(seg[i], 1e-9)
        p = pts[i] + (pts[i + 1] - pts[i]) * f
        r = rs[i] + (rs[i + 1] - rs[i]) * f
        if r > 0.25:
            m |= ell(w, h, p[0], p[1], r, r)
    return m


def blob(w, h, items):
    """Union of ('e', cx, cy, rx, ry) and ('p', pts) primitives."""
    m = np.zeros((h, w), bool)
    for it in items:
        if it[0] == "e":
            m |= ell(w, h, *it[1:])
        elif it[0] == "p":
            m |= poly(w, h, it[1])
    return m


def dilate(m, diag=False):
    h, w = m.shape
    out = np.zeros_like(m)
    out[1:, :] |= m[:-1, :]
    out[:-1, :] |= m[1:, :]
    out[:, 1:] |= m[:, :-1]
    out[:, :-1] |= m[:, 1:]
    if diag:
        out[1:, 1:] |= m[:-1, :-1]
        out[1:, :-1] |= m[:-1, 1:]
        out[:-1, 1:] |= m[1:, :-1]
        out[:-1, :-1] |= m[1:, 1:]
    return out


def erode(m, diag=False):
    return ~dilate(~m, diag)


def ring(m, diag=False):
    return dilate(m, diag) & ~m


def sh(m, dx, dy):
    """Translate a boolean mask by integer (dx, dy)."""
    h, w = m.shape
    out = np.zeros_like(m)
    x0, y0 = max(0, dx), max(0, dy)
    x1, y1 = min(w, w + dx), min(h, h + dy)
    if x1 > x0 and y1 > y0:
        out[y0:y1, x0:x1] = m[y0 - dy:y1 - dy, x0 - dx:x1 - dx]
    return out


def star(w, h, cx, cy, r):
    """4-point sparkle (diamond)."""
    yy, xx = np.mgrid[0:h, 0:w]
    return (np.abs(xx + 0.5 - cx) + np.abs(yy + 0.5 - cy)) <= r


def snowflake_mask(w, h, cx, cy, r, arms=6, angle=90.0):
    """Six-armed snowflake built from thin lines plus little branch ticks."""
    m = np.zeros((h, w), bool)
    for k in range(arms):
        a = math.radians(angle + k * 180.0 / arms)
        ex, ey = cx + math.cos(a) * r, cy + math.sin(a) * r
        m |= pline(w, h, [(cx, cy), (ex, ey)], 1)
        bx, by = cx + math.cos(a) * r * 0.58, cy + math.sin(a) * r * 0.58
        for da in (-50, 50):
            b = a + math.radians(da)
            m |= pline(w, h, [(bx, by), (bx + math.cos(b) * r * 0.34, by + math.sin(b) * r * 0.34)], 1)
    m |= ell(w, h, cx, cy, max(0.9, r * 0.16), max(0.9, r * 0.16))
    return m


def shear_rows(arr, k, y0):
    """Shear an RGBA array horizontally: dst row y shifted right by k*(y0-y)."""
    h, w = arr.shape[:2]
    out = np.zeros_like(arr)
    for y in range(h):
        dx = int(round(k * (y0 - y)))
        if dx == 0:
            out[y] = arr[y]
        elif dx > 0:
            out[y, dx:] = arr[y, : w - dx]
        else:
            out[y, : w + dx] = arr[y, -dx:]
    return out


class Lay:
    """RGBA pixel layer (uint8 HxWx4) with crisp paint helpers."""

    def __init__(self, w, h, arr=None):
        self.w, self.h = w, h
        self.a = np.zeros((h, w, 4), np.uint8) if arr is None else arr.copy()

    def copy(self):
        return Lay(self.w, self.h, self.a)

    def put(self, mask, c, alpha=255):
        if mask.shape != (self.h, self.w):
            raise ValueError(f"mask shape {mask.shape} != {(self.h, self.w)}")
        if not mask.any():
            return self
        r, g, b = col(c)
        self.a[mask, 0] = r
        self.a[mask, 1] = g
        self.a[mask, 2] = b
        self.a[mask, 3] = alpha
        return self

    def erase(self, mask):
        self.a[mask, 3] = 0
        return self

    def soft(self, mask, c, alpha):
        """Alpha-blend colour over selected pixels (also tints transparent ones)."""
        if not mask.any():
            return self
        r, g, b = col(c)
        f = alpha / 255.0
        ex = mask & (self.a[..., 3] > 0)
        if ex.any():
            d = self.a[ex].astype(np.float32)
            d[:, 0] = d[:, 0] * (1 - f) + r * f
            d[:, 1] = d[:, 1] * (1 - f) + g * f
            d[:, 2] = d[:, 2] * (1 - f) + b * f
            self.a[ex] = np.clip(np.rint(d), 0, 255).astype(np.uint8)
        nw = mask & (self.a[..., 3] == 0)
        if nw.any():
            self.a[nw, 0] = r
            self.a[nw, 1] = g
            self.a[nw, 2] = b
            self.a[nw, 3] = alpha
        return self

    def comp(self, other, dx=0, dy=0):
        """Alpha-composite `other` (Lay or RGBA array) shifted by (dx, dy) over self."""
        src = other.a if isinstance(other, Lay) else other
        sh_, sw_ = src.shape[:2]
        x0, y0 = max(0, dx), max(0, dy)
        x1, y1 = min(self.w, dx + sw_), min(self.h, dy + sh_)
        if x1 <= x0 or y1 <= y0:
            return self
        s = src[y0 - dy : y1 - dy, x0 - dx : x1 - dx].astype(np.float32)
        if not (s[..., 3] > 0).any():
            return self
        d = self.a[y0:y1, x0:x1].astype(np.float32)
        sa = s[..., 3:4] / 255.0
        da = d[..., 3:4] / 255.0
        oa = sa + da * (1 - sa)
        orgb = (s[..., :3] * sa + d[..., :3] * da * (1 - sa)) / np.maximum(oa, 1e-6)
        out = np.concatenate([orgb, oa * 255.0], axis=-1)
        self.a[y0:y1, x0:x1] = np.clip(np.rint(out), 0, 255).astype(np.uint8)
        return self

    def rim_light(self, mask, c, alpha=255, toward=None, radius=None):
        """Paint colour on the edge of `mask` (pixels in mask with a non-mask 4-neighbour)."""
        edge = mask & ~erode(mask, False)
        if toward is not None and radius is not None:
            cx, cy, rx, ry = toward
            edge &= ell(self.w, self.h, cx, cy, rx, ry)
        self.put(edge & mask, c, alpha)
        return self


def outlined(lay, mask, paint, outline="ink", diag=False):
    """Put ink ring around mask, then paint the mask (callable or colour)."""
    if outline is not None:
        lay.put(dilate(mask, diag) & ~mask, outline)
    if callable(paint):
        paint(lay, mask)
    else:
        lay.put(mask, paint)
    return lay


def shift_lay(lay, dx, dy):
    """Return a copy of a Lay translated by integer (dx, dy)."""
    out = Lay(lay.w, lay.h)
    src = lay.a
    h, w = lay.h, lay.w
    x0, y0 = max(0, dx), max(0, dy)
    x1, y1 = min(w, w + dx), min(h, h + dy)
    if x1 > x0 and y1 > y0:
        out.a[y0:y1, x0:x1] = src[y0 - dy : y1 - dy, x0 - dx : x1 - dx]
    return out


def finish(lay, ink="ink", diag=True):
    """Silhouette outline: paint INK on transparent pixels touching opaque ones."""
    solid = lay.a[..., 3] > 0
    lay.put(dilate(solid, diag) & ~solid, ink)
    return lay


def to_image(lay):
    return Image.fromarray(lay.a, "RGBA")


def bbox(lay):
    m = lay.a[..., 3] > 0
    ys, xs = np.where(m)
    if len(xs) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


# --------------------------------------------------------------------------- #
# Snow Flea (40x36, anchor 0.5/0.9 -> ground pivot (20, 32.4))
# --------------------------------------------------------------------------- #


def build_flea(frame: int) -> Lay:
    W, H = 40, 36
    out = Lay(W, H)
    tucked = frame == 0
    up = -0.6 if tucked else 0.5
    bx, by = 20.0, 16.6 + up

    # --- antennae (behind body)
    ant = Lay(W, H)
    for sgn in (-1, 1):
        base = (bx + sgn * 4.4, by - 8.4)
        tip = (bx + sgn * 8.6, by - 11.2)
        mid = (bx + sgn * 6.9, by - 10.5)
        stalk = tube(W, H, [base, mid, tip], [1.3, 1.1, 0.95], samples=30)
        outlined(ant, stalk, "snow2")
        ant.put(stalk & ell(W, H, base[0] - 0.6, base[1] - 0.6, 0.9, 1.8), "snow1")
        bulb = ell(W, H, tip[0], tip[1] - 0.1, 2.0, 2.0)
        outlined(
            ant,
            bulb,
            lambda l, m, t=tip: (
                l.put(m, "ice2"),
                l.put(m & ~ell(W, H, t[0] - 0.9, t[1] - 1.0, 2.4, 2.4), "ice3"),
                l.put(m & ell(W, H, t[0] - 0.7, t[1] - 0.9, 1.0, 1.0), "snow0"),
            ),
        )
    out.comp(ant)

    # --- feet (behind fluff)
    feet = Lay(W, H)
    if tucked:
        fxs, fy, rx, ry = (bx - 5.0, bx + 5.0), 27.4 + up * 0.3, 3.0, 2.4
    else:
        fxs, fy, rx, ry = (bx - 5.8, bx + 5.8), 30.0, 3.3, 2.2
    for fx in fxs:
        fm = ell(W, H, fx, fy, rx, ry)

        def paint_foot(l, m, fx=fx, fy=fy, rx=rx, ry=ry):
            l.put(m, "snow1")
            l.put(m & ell(W, H, fx - 0.8, fy - 0.8, rx, ry), "snow0")
            l.put(m & ~ell(W, H, fx - 0.9, fy - 1.2, rx, ry), "snow2")
            # little pink toe-bean
            l.put(m & ell(W, H, fx + 0.6, fy + 0.4, 1.0, 0.8), "rosy1")

        outlined(feet, fm, paint_foot)
    out.comp(feet)

    # --- fluffy snow-puff body
    body = blob(
        W,
        H,
        [
            ("e", bx, by, 10.2, 9.6),
            ("e", bx - 8.6, by - 2.6, 4.9, 4.7),
            ("e", bx + 8.6, by - 2.6, 4.9, 4.7),
            ("e", bx, by - 8.9, 5.7, 4.3),
            ("e", bx - 8.2, by + 5.3, 4.9, 4.5),
            ("e", bx + 8.2, by + 5.3, 4.9, 4.5),
            ("e", bx - 4.2, by + 7.6, 4.7, 4.2),
            ("e", bx + 4.2, by + 7.6, 4.7, 4.2),
        ],
    )
    b = Lay(W, H)

    def paint_body(l, m):
        l.put(m, "snow1")
        l.put(m & ell(W, H, bx - 2.5, by - 4.6, 11.2, 9.4), "snow0")
        l.put(m & ell(W, H, bx - 4.8, by - 7.4, 3.6, 2.6), "white")
        l.put(m & ell(W, H, bx + 2.2, by - 10.4, 2.8, 1.9), "white")
        l.put(m & ~ell(W, H, bx - 2.6, by - 2.6, 11.8, 10.8), "snow2")
        l.put(m & ~ell(W, H, bx - 3.8, by - 4.2, 12.0, 11.0), "snow3")
        # soft ice-blue bounce light at the bottom edge
        l.put(m & ~ell(W, H, bx - 2.0, by - 1.6, 11.4, 10.4) & ell(W, H, bx, by + 6.5, 9, 5), "ice2")

    outlined(b, body, paint_body)
    # inner fluff clump scallops (short arcs on lower-right of tufts)
    for cx_, cy_, r_ in [
        (bx - 8.6, by - 2.6, 4.7),
        (bx + 8.6, by - 2.6, 4.7),
        (bx - 8.2, by + 5.3, 4.7),
        (bx + 8.2, by + 5.3, 4.7),
        (bx, by - 8.9, 5.2),
    ]:
        arc = ring(ell(W, H, cx_, cy_, r_, r_), False) & body
        arc &= ~ell(W, H, cx_ - 1.7, cy_ - 1.7, r_, r_)
        b.put(arc, "snow2")
    out.comp(b)

    # --- face
    face = Lay(W, H)
    for ex in (bx - 5.0, bx + 5.0):
        ey = by + 0.9
        eye = ell(W, H, ex, ey, 2.95, 3.55)
        face.put(dilate(eye, False) & ~eye, "n500")
        face.put(eye, "ink")
        face.put(ell(W, H, ex - 0.9, ey - 1.35, 1.1, 1.2) & eye, "white")
        face.put(ell(W, H, ex + 1.15, ey + 1.35, 0.8, 0.8) & eye, "ice2")
        # tiny lower lash/brow accent
        face.put(ell(W, H, ex - 0.5, ey - 4.4, 2.0, 0.75), "snow2")
    # rosy cheeks
    face.put(ell(W, H, bx - 9.7, by + 4.7, 2.0, 1.5), "rosy1")
    face.put(ell(W, H, bx + 9.7, by + 4.7, 2.0, 1.5), "rosy1")
    face.put(ell(W, H, bx - 10.1, by + 4.3, 0.9, 0.7), "rosy0")
    face.put(ell(W, H, bx + 9.3, by + 4.3, 0.9, 0.7), "rosy0")
    # tiny "w" cat smile
    mx, my = round(bx), round(by + 4.2)
    smile = pline(W, H, [(mx - 3, my), (mx - 1.5, my + 1.2), (mx, my + 0.2), (mx + 1.5, my + 1.2), (mx + 3, my)], 1)
    face.put(smile, "ink")
    out.comp(face)

    finish(out)
    return out


# --------------------------------------------------------------------------- #
# Heat Mote (32x32, centre anchor)
# --------------------------------------------------------------------------- #


def build_mote(frame: int) -> Lay:
    W, H = 32, 32
    out = Lay(W, H)
    cx, cy = 16.0, 16.0
    sway = -1.0 if frame == 0 else 1.0
    # flame-heart silhouette: two plump lobes + rounded point + flickering top tongue
    heart = (
        ell(W, H, cx - 4.2, cy - 0.8, 4.4, 4.3)
        | ell(W, H, cx + 4.2, cy - 0.8, 4.4, 4.3)
        | poly(W, H, [(cx - 7.8, cy + 1.4), (cx, cy + 11.0), (cx + 7.8, cy + 1.4)])
        | ell(W, H, cx, cy + 2.4, 6.8, 4.8)
    )
    tongue = poly(
        W,
        H,
        [
            (cx - 3.6, cy - 3.2),
            (cx - 1.6 + sway * 1.7, cy - 8.2),
            (cx + 0.4 + sway * 0.7, cy - 6.2),
            (cx + 1.4 + sway * 2.2, cy - 11.2),
            (cx + 2.8 + sway * 1.4, cy - 6.4),
            (cx + 4.2, cy - 3.2),
        ],
    )
    mask = heart | tongue
    # subtle 1px warm halo
    out.soft(ring(mask, False) & ~mask, "fire2", 80)

    body = Lay(W, H)

    def paint(l, m):
        l.put(m, "fire3")
        l.put(m & ~ell(W, H, cx - 1.2, cy - 1.8, 8.8, 10.8), "fire4")
        l.put(m & ell(W, H, cx - 0.5, cy - 1.4, 7.6, 9.4), "fire2")
        l.put(m & ell(W, H, cx - 0.1, cy - 0.2, 6.0, 7.6), "fire1")
        l.put(m & ell(W, H, cx + 0.2, cy + 0.8, 4.4, 5.6), "fire0")
        # inner mini heart (white core)
        mh = (
            ell(W, H, cx - 1.5, cy + 1.4, 1.9, 1.9)
            | ell(W, H, cx + 1.9, cy + 1.4, 1.9, 1.9)
            | poly(W, H, [(cx - 2.8, cy + 2.6), (cx + 0.2, cy + 6.6), (cx + 3.2, cy + 2.6)])
        )
        l.put(m & mh, "white")
        l.put(m & mh & ~ell(W, H, cx - 0.4, cy + 2.4, 2.6, 3.0), "fire0")
        # tiny face on the flame: two warm eyes, a little smile and blush
        l.put(ell(W, H, cx - 2.7, cy - 0.6, 0.8, 1.1), "fire5")
        l.put(ell(W, H, cx + 2.7, cy - 0.6, 0.8, 1.1), "fire5")
        l.put(ell(W, H, cx - 3.0, cy - 1.1, 0.38, 0.42), "fire1")
        l.put(ell(W, H, cx + 2.4, cy - 1.1, 0.38, 0.42), "fire1")
        l.put(pline(W, H, [(round(cx) - 1, round(cy) + 1), (round(cx), round(cy) + 2), (round(cx) + 1, round(cy) + 1)], 1), "fire5")
        l.put(ell(W, H, cx - 4.4, cy + 1.9, 1.2, 0.9), "pink1")
        l.put(ell(W, H, cx + 4.4, cy + 1.9, 1.2, 0.9), "pink1")

    outlined(body, mask, paint, outline="ink")
    out.comp(body)

    # crisp 4-point sparkles
    if frame == 0:
        stars = [(4.6, 9.4, 2.6), (27.2, 6.8, 2.2), (26.0, 23.6, 2.6), (6.8, 23.2, 1.8)]
    else:
        stars = [(4.4, 12.0, 1.8), (27.4, 10.4, 2.6), (25.0, 25.4, 2.0), (5.8, 5.6, 2.4)]
    sp = Lay(W, H)
    for sx, sy, r in stars:
        sm = star(W, H, sx, sy, r)
        sp.put(sm, "fire3")
        sp.put(star(W, H, sx, sy, r - 0.8), "fire1")
        sp.put(star(W, H, sx, sy, max(0.5, r - 1.5)), "white")
    out.comp(sp)
    return out


# --------------------------------------------------------------------------- #
# Projectiles
# --------------------------------------------------------------------------- #


def build_proj_snowball() -> Lay:
    W, H = 22, 22
    out = Lay(W, H)
    # trailing snow crumbs on the left (ball travels right)
    crumbs = Lay(W, H)
    for cx_, cy_, r_ in [(3.2, 14.5, 1.5), (5.6, 17.4, 1.2), (2.6, 17.8, 1.0), (1.9, 10.8, 1.1)]:
        cm = ell(W, H, cx_, cy_, r_, r_)
        outlined(crumbs, cm, lambda l, m, cx_=cx_, cy_=cy_, r_=r_: (l.put(m, "snow1"), l.put(m & ell(W, H, cx_ - 0.4, cy_ - 0.4, r_, r_), "snow0")), outline="ink2")
    out.comp(crumbs)
    cx, cy = 12.2, 10.6
    body = blob(
        W,
        H,
        [("e", cx, cy, 7.6, 7.4), ("e", cx - 3.4, cy - 3.0, 4.0, 3.6), ("e", cx + 3.6, cy + 2.4, 4.2, 4.0), ("e", cx - 2.6, cy + 4.0, 3.6, 3.2)],
    )
    b = Lay(W, H)

    def paint(l, m):
        l.put(m, "snow1")
        l.put(m & ell(W, H, cx - 1.6, cy - 2.0, 7.0, 6.6), "snow0")
        l.put(m & ell(W, H, cx - 3.0, cy - 3.4, 3.4, 3.0), "white")
        l.put(m & ~ell(W, H, cx - 1.8, cy - 1.4, 7.0, 6.6), "snow2")
        l.put(m & ~ell(W, H, cx - 2.8, cy - 2.6, 6.6, 6.0), "snow3")
        # packed-snow dimples
        for dx, dy, r in [(2.6, 0.2, 1.0), (-0.4, 3.4, 0.9), (4.0, 3.0, 0.8), (1.2, -3.6, 0.8)]:
            l.put(m & ell(W, H, cx + dx, cy + dy, r, r), "snow2")

    outlined(b, body, paint)
    out.comp(b)
    finish(out)
    return out


def build_proj_icicle() -> Lay:
    W, H = 38, 12
    out = Lay(W, H)
    cy = 5.9
    # clean faceted icicle: notched tail barbs on the left, long taper to a sharp tip on the right
    body = poly(
        W,
        H,
        [
            (4.2, cy - 4.4), (9.8, cy - 4.7), (21.2, cy - 3.3), (35.6, cy - 0.5), (35.6, cy + 0.5),
            (21.2, cy + 3.3), (9.8, cy + 4.7), (4.2, cy + 4.4), (6.8, cy + 1.0), (5.4, cy), (6.8, cy - 1.0),
        ],
    )
    b = Lay(W, H)

    def paint(l, m):
        # deep lower facet, then the lit upper facet
        l.put(m, "ice4")
        l.put(m & poly(W, H, [(0, 0), (38, 0), (38, cy - 0.4), (0, cy + 0.6)]), "ice3")
        l.put(m & poly(W, H, [(3, 0), (38, 0), (38, cy), (20, cy - 1.2), (6, cy - 1.6)]), "ice2")
        l.put(m & poly(W, H, [(7, cy - 4.2), (21, cy - 3.3), (35.4, cy - 0.9), (24, cy - 1.7), (9, cy - 2.0)]), "ice1")
        l.put(m & ~ell(W, H, 17.0, cy + 0.4, 22.0, 2.6) & poly(W, H, [(5, cy + 1.4), (34, cy + 1), (34, 12), (5, 12)]), "ice5")
        # bottom light bounce near the tip
        l.put(m & ell(W, H, 26.0, cy + 1.6, 5.5, 0.8), "ice3")
        # central facet ridge
        l.put(m & pline(W, H, [(5.0, cy + 0.4), (36.2, cy)], 1), "ice2")
        # white glints
        l.put(m & poly(W, H, [(11.0, cy - 3.0), (22.0, cy - 2.3), (21.4, cy - 1.4), (11.4, cy - 2.0)]), "white")
        l.put(m & ell(W, H, 29.6, cy - 1.2, 1.7, 0.7), "white")
        l.put(m & ell(W, H, 7.6, cy - 2.6, 1.3, 0.7), "ice0")

    outlined(b, body, paint, diag=True)
    out.comp(b)
    # tiny loose ice grains trailing off the back
    for gx, gy, c_ in [(1.8, 2.4, "ice1"), (1.6, 9.2, "ice2")]:
        out.put(ell(W, H, gx, gy, 0.75, 0.75), c_)
    finish(out)
    return out


def build_proj_shard() -> Lay:
    W, H = 30, 10
    out = Lay(W, H)
    cy = 4.9
    body = poly(
        W,
        H,
        [
            (2.6, cy + 0.2),
            (7.0, cy - 2.6),
            (10.8, cy - 1.4),
            (14.0, cy - 3.4),
            (18.2, cy - 1.8),
            (22.2, cy - 2.4),
            (27.6, cy),
            (22.6, cy + 1.8),
            (18.5, cy + 1.4),
            (14.4, cy + 3.2),
            (10.2, cy + 1.8),
            (6.0, cy + 3.0),
        ],
    )
    b = Lay(W, H)

    def paint(l, m):
        l.put(m, "ice2")
        l.put(m & poly(W, H, [(2, cy - 4), (30, cy - 6), (30, cy), (2, cy + 0.4)]), "ice1")
        l.put(m & poly(W, H, [(4, cy + 0.4), (30, cy + 0.2), (30, cy + 5), (4, cy + 5)]), "ice3")
        # cyan aurora edge top + deep bottom
        top_edge = m & ~sh(m, 0, 1)
        bot_edge = m & ~sh(m, 0, -1)
        l.put(top_edge, "ice1")
        l.put(bot_edge & poly(W, H, [(8, cy + 1.2), (30, cy + 0.4), (30, cy + 6), (8, cy + 6)]), "ice4")
        l.put(m & poly(W, H, [(5, cy - 1.0), (26, cy - 0.8), (26, cy - 0.1), (5, cy - 0.2)]), "teal1")
        l.put(m & poly(W, H, [(15.0, cy - 1.8), (24.0, cy - 1.2), (23.0, cy - 0.4), (15.0, cy - 0.8)]), "white")

    outlined(b, body, paint)
    out.comp(b)
    out.put(ell(W, H, 1.0, cy - 1.2, 0.8, 0.8), "teal1")
    finish(out)
    return out


def build_proj_slush() -> Lay:
    W, H = 18, 18
    out = Lay(W, H)
    cx, cy = 9.2, 9.0
    body = blob(
        W,
        H,
        [("e", cx, cy, 6.2, 6.0), ("e", cx - 3.4, cy - 2.4, 3.4, 3.2), ("e", cx + 3.0, cy + 2.2, 3.6, 3.4), ("e", cx - 2.2, cy + 3.2, 2.8, 2.6)],
    )
    b = Lay(W, H)

    def paint(l, m):
        l.put(m, "snow1")
        l.put(m & ell(W, H, cx - 1.2, cy - 1.6, 5.8, 5.4), "snow0")
        l.put(m & ell(W, H, cx - 2.4, cy - 2.6, 2.6, 2.4), "white")
        l.put(m & ~ell(W, H, cx - 1.2, cy - 1.0, 5.8, 5.6), "snow2")
        # icy bits and slushy chunks
        l.put(m & ell(W, H, cx + 2.6, cy - 1.8, 1.5, 1.3), "ice2")
        l.put(m & ell(W, H, cx - 0.4, cy + 2.6, 1.6, 1.3), "ice2")
        l.put(m & ell(W, H, cx + 3.0, cy + 2.2, 1.2, 1.2), "ice3")
        l.put(m & ell(W, H, cx + 2.2, cy - 2.4, 0.8, 0.6), "ice0")
        l.put(m & ell(W, H, cx - 0.8, cy + 2.2, 0.8, 0.6), "ice0")
        l.put(m & ell(W, H, cx - 2.6, cy + 3.6, 0.9, 0.8), "snow3")
        l.put(m & ell(W, H, cx + 1.2, cy + 4.0, 0.8, 0.7), "snow3")
        l.put(m & ell(W, H, cx + 4.2, cy - 0.2, 0.9, 0.8), "snow3")
        l.put(m & ell(W, H, cx - 2.0, cy + 0.8, 0.9, 0.8), "snow2")

    outlined(b, body, paint)
    out.comp(b)
    # slush drips trailing behind (left)
    for dx, dy, colr in [(1.4, 13.6, "snow2"), (2.6, 15.4, "ice2"), (4.2, 16.0, "snow1")]:
        out.put(ell(W, H, dx, dy, 0.9, 0.9), colr)
    finish(out)
    return out


def build_proj_fish() -> Lay:
    W, H = 52, 30
    out = Lay(W, H)
    cy = 15.0

    # --- frost sparkles (behind)
    sp = Lay(W, H)
    for sx, sy, r in [(4.6, 6.0, 2.1), (21.6, 4.6, 2.4), (46.2, 5.6, 2.2), (15.0, 26.2, 1.9), (47.2, 24.4, 2.2), (33.0, 27.0, 1.7)]:
        sm = star(W, H, sx, sy, r)
        sp.put(dilate(sm, False) & ~sm, "ice3", 190)
        sp.put(sm, "ice1")
        sp.put(star(W, H, sx, sy, r * 0.45), "white")
    out.comp(sp)

    # --- tail fin (stiff, fan shaped, left)
    tail = poly(W, H, [(17.0, cy - 2.6), (9.5, cy - 8.6), (3.2, cy - 10.2), (6.6, cy - 4.4), (4.0, cy), (6.6, cy + 4.4), (3.2, cy + 10.2), (9.5, cy + 8.6), (17.0, cy + 2.6)])
    t = Lay(W, H)

    def paint_tail(l, m):
        l.put(m, "ice3")
        l.put(m & poly(W, H, [(16, cy - 3), (3, cy - 11), (3, cy), (16, cy)]), "ice2")
        l.put(m & poly(W, H, [(16, cy), (3, cy), (3, cy + 11), (16, cy + 3)]), "ice4")
        # fin rays
        for ey in (-7.6, -3.6, 0.0, 3.6, 7.6):
            l.put(m & pline(W, H, [(15.0, cy + ey * 0.3), (5.2, cy + ey)], 1), "ice5" if ey > 0 else "ice3")
        l.put(m & pline(W, H, [(14.0, cy - 2.2), (6.0, cy - 7.8)], 1), "ice1")
        l.put(m & pline(W, H, [(14.0, cy + 2.2), (6.0, cy + 7.8)], 1), "ice5")

    outlined(t, tail, paint_tail)
    out.comp(t)

    # --- dorsal fin (top, stiff)
    dorsal = poly(W, H, [(20.0, cy - 7.0), (25.0, cy - 12.0), (29.5, cy - 12.6), (28.0, cy - 8.6), (34.0, cy - 7.6), (30.0, cy - 5.6), (22.0, cy - 5.0)])
    d = Lay(W, H)

    def paint_dorsal(l, m):
        l.put(m, "ice2")
        l.put(m & poly(W, H, [(28, cy - 14), (30, cy - 14), (30, cy - 6), (24, cy - 5)]), "ice3")
        for xx in (25.0, 28.6, 32.0):
            l.put(m & pline(W, H, [(xx - 0.5, cy - 7.4), (xx + 2.0, cy - 11.4)], 1), "ice4")
        l.put(m & pline(W, H, [(22.5, cy - 8.0), (25.6, cy - 11.2)], 1), "ice0")

    outlined(d, dorsal, paint_dorsal)
    out.comp(d)

    # --- body (frozen blue fish)
    cx = 29.0
    body = blob(
        W,
        H,
        [
            ("e", cx, cy, 14.6, 9.6),
            ("e", cx - 5.0, cy - 1.0, 11.0, 9.0),
            ("e", cx + 7.5, cy + 0.2, 8.0, 8.4),
        ],
    )
    b = Lay(W, H)

    def paint_fish(l, m):
        l.put(m, "ice2")
        # back (top) deep blue shade
        l.put(m & ~ell(W, H, cx - 1.5, cy + 2.6, 18.0, 8.4), "ice3")
        l.put(m & ~ell(W, H, cx - 1.5, cy + 4.6, 18.0, 8.0), "ice4")
        # belly pale
        l.put(m & ell(W, H, cx + 1.5, cy + 4.6, 15.0, 5.4), "ice1")
        l.put(m & ell(W, H, cx + 2.5, cy + 5.4, 12.0, 4.0), "snow0")
        # crystalline facet sheen across the back
        l.put(m & poly(W, H, [(19, cy - 4), (27, cy - 8.6), (35, cy - 7.4), (30, cy - 3.4), (23, cy - 2.0)]), "ice1")
        l.put(m & poly(W, H, [(23, cy - 6.6), (29, cy - 8.2), (32, cy - 6.2), (27, cy - 4.8)]), "ice0")
        # scale arcs
        for sx, sy in [(22.0, cy + 0.6), (27.8, cy + 1.8), (33.2, cy + 1.2)]:
            arc = ring(ell(W, H, sx, sy, 2.1, 1.9), False) & m
            l.put(arc & ~ell(W, H, sx - 0.9, sy - 0.9, 2.1, 1.9), "ice4")
            l.put(arc & ~ell(W, H, sx + 0.4, sy + 0.6, 2.1, 1.9), "snow0")
        # frozen icicle drip under belly
        l.put(m & poly(W, H, [(27.0, cy + 7.4), (29.5, cy + 12.4), (31.2, cy + 7.6)]), "ice2")
        l.put(m & poly(W, H, [(28.2, cy + 8.0), (29.4, cy + 11.2), (29.8, cy + 8.0)]), "ice0")
        # gill line
        l.put(m & pline(W, H, [(36.6, cy - 4.0), (34.6, cy - 0.6), (35.2, cy + 3.8)], 1), "ice4")
        l.put(m & pline(W, H, [(37.4, cy - 3.8), (35.4, cy - 0.4), (36.0, cy + 3.8)], 1), "ice1")

    outlined(b, body, paint_fish)
    out.comp(b)

    # --- frozen back icicle spikes on top of body (little crystal crown)
    spikes = (
        poly(W, H, [(19.5, cy - 6.4), (17.0, cy - 11.8), (22.4, cy - 8.2)])
        | poly(W, H, [(30.0, cy - 8.4), (33.2, cy - 12.4), (34.6, cy - 7.4)])
        | poly(W, H, [(38.6, cy - 6.6), (42.0, cy - 9.8), (41.6, cy - 5.4)])
    )
    sk = Lay(W, H)
    outlined(
        sk,
        spikes,
        lambda l, m: (
            l.put(m, "ice2"),
            l.put(m & ~ell(W, H, 28.0, cy - 9.0, 2.4, 3.0) | poly(W, H, [(31, cy - 14), (40, cy - 14), (44, cy - 6), (32, cy - 6)]), "ice3"),
            l.put(m & poly(W, H, [(18, cy - 13), (20.5, cy - 13), (21, cy - 7), (18, cy - 7)]), "ice0"),
            l.put(m & poly(W, H, [(31, cy - 13), (33.2, cy - 13), (33.4, cy - 8), (31, cy - 8)]), "ice0"),
            l.put(m & poly(W, H, [(39.2, cy - 10.4), (41.4, cy - 10.4), (41.4, cy - 6), (39.4, cy - 6)]), "ice1"),
        ),
    )
    out.comp(sk)

    # --- tail-body joint peduncle & pectoral fin
    pect = poly(W, H, [(29.0, cy + 3.0), (23.0, cy + 8.8), (27.0, cy + 8.0), (33.6, cy + 4.4)])
    pf = Lay(W, H)

    def paint_pect(l, m):
        l.put(m, "ice2")
        l.put(m & poly(W, H, [(30, cy + 3), (34, cy + 4), (27, cy + 9), (22, cy + 9)]), "ice3")
        l.put(m & pline(W, H, [(29.4, cy + 4.0), (24.6, cy + 8.2)], 1), "ice5")
        l.put(m & pline(W, H, [(30.6, cy + 3.8), (27.6, cy + 8.6)], 1), "ice1")

    outlined(pf, pect, paint_pect)
    out.comp(pf)

    # --- big cute eye
    ex_, ey_ = 37.4, cy - 0.6
    eye = ell(W, H, ex_, ey_, 4.3, 4.9)
    e = Lay(W, H)
    e.put(dilate(eye, False) & ~eye, "ink")
    e.put(eye, "snow0")
    e.put(ell(W, H, ex_ + 0.9, ey_ + 0.2, 3.1, 3.8) & eye, "ice3")
    e.put(ell(W, H, ex_ + 1.1, ey_ + 0.3, 2.2, 2.9) & eye, "ink")
    e.put(ell(W, H, ex_ - 1.2, ey_ - 1.6, 1.25, 1.45) & eye, "white")
    e.put(ell(W, H, ex_ + 2.0, ey_ + 1.8, 0.75, 0.75) & eye, "ice0")
    # upper lash
    e.put(pline(W, H, [(ex_ - 4.0, ey_ - 3.4), (ex_ - 1.6, ey_ - 5.2), (ex_ + 1.8, ey_ - 5.2)], 1) & ~eye, "ink")
    # rosy cheek + tiny smile + open mouth
    cheek = ell(W, H, 42.3, cy + 3.6, 2.1, 1.5) & ell(W, H, cx + 8.6, cy + 0.6, 8.4, 8.6)
    e.put(cheek, "rosy1")
    e.put(ell(W, H, 41.8, cy + 3.2, 0.9, 0.6) & cheek, "rosy0")
    e.put(pline(W, H, [(45.4, cy + 2.6), (46.6, cy + 3.4), (47.8, cy + 3.0)], 1), "ink")
    mouth_o = ell(W, H, 48.0, cy + 3.5, 1.35, 1.15)
    e.put(mouth_o, "ink")
    e.put(ell(W, H, 48.0, cy + 4.0, 0.8, 0.55) & mouth_o, "pink1")
    out.comp(e)

    finish(out)
    return out


def build_proj_frostball() -> Lay:
    W, H = 32, 32
    out = Lay(W, H)
    cx, cy = 16.0, 16.0

    # --- frost wisp arcing behind the orb (top-left)
    def wisp(lay, pts, rs, front=False):
        wm = tube(W, H, pts, rs, samples=80)
        lay.put(dilate(wm, False) & ~wm, "ink")
        lay.put(wm, "teal2")
        lay.put(wm & sh(wm, -1, -1), "teal1")
        lay.put(wm & sh(wm, -2, -2) & ~sh(wm, 1, 1), "teal0")
        tx, ty = pts[-1]
        sm = star(W, H, tx, ty, 2.2)
        lay.put(dilate(sm, False) & ~sm, "ink")
        lay.put(sm, "ice1")
        lay.put(star(W, H, tx, ty, 1.0), "white")

    wisps_back = Lay(W, H)
    wisp(wisps_back, [(4.4, 18.6), (5.6, 12.8), (9.6, 7.8), (15.0, 5.0), (19.2, 4.6)], [0.9, 1.7, 1.8, 1.5, 1.0])
    out.comp(wisps_back)

    # --- main orb
    orb = ell(W, H, cx, cy, 9.8, 9.8)
    out.soft(ring(orb, False), "ice3", 95)
    b = Lay(W, H)

    def paint(l, m):
        l.put(m, "ice4")
        l.put(m & ell(W, H, cx - 0.9, cy - 1.1, 9.2, 9.0), "ice3")
        # spiral swirl band
        l.put(m & ell(W, H, cx - 1.8, cy - 1.8, 8.0, 7.6) & ~ell(W, H, cx + 0.8, cy + 1.0, 7.4, 7.2), "ice2")
        l.put(m & ell(W, H, cx - 2.0, cy - 2.0, 6.4, 6.0), "ice2")
        l.put(m & ell(W, H, cx - 2.4, cy - 2.4, 5.0, 4.6), "ice1")
        l.put(m & ell(W, H, cx - 1.8, cy - 1.8, 3.6, 3.3), "snow0")
        l.put(m & ell(W, H, cx - 1.2, cy - 1.2, 2.4, 2.2), "white")
        # swirl notch arcs
        for (sx, sy, r, c2) in [(cx + 3.2, cy + 4.2, 2.7, "ice4"), (cx - 4.4, cy + 3.4, 2.3, "ice4")]:
            arc = ring(ell(W, H, sx, sy, r, r), False) & m
            l.put(arc & ~ell(W, H, sx - 1.0, sy - 1.0, r, r), c2)
        # teal aurora bounce along the lower-right rim
        l.put(m & ell(W, H, cx + 4.8, cy + 4.6, 2.4, 1.9), "ice2")
        l.put(m & ell(W, H, cx + 5.2, cy + 5.0, 1.3, 0.9), "teal1")

    outlined(b, orb, paint)
    out.comp(b)

    # --- second wisp orbiting across the lower-right front of the orb
    wisps_front = Lay(W, H)
    wisp(wisps_front, [(28.4, 12.4), (28.6, 18.4), (25.6, 23.4), (20.6, 26.6), (15.6, 27.2)], [1.0, 1.6, 1.8, 1.5, 0.9])
    out.comp(wisps_front)

    # bright ice glint + tiny sparkle
    gl = Lay(W, H)
    gl.put(star(W, H, 10.6, 10.2, 2.3), "white")
    gl.put(star(W, H, 24.6, 22.6, 1.5), "ice1")
    out.comp(gl)
    finish(out)
    return out


# --------------------------------------------------------------------------- #
# Relief helper for tubes / limbs
# --------------------------------------------------------------------------- #


def relief(l, m, base, hi=None, lo=None, deep=None, hi2=None):
    """Shade an arbitrary mask as if lit from the top-left."""
    l.put(m, base)
    if hi:
        l.put(m & sh(m, -1, -1), hi)
    if hi2:
        l.put(m & sh(m, -2, -2) & ~sh(m, 1, 1), hi2)
    if lo:
        l.put(m & ~sh(m, 1, 1), lo)
    if deep:
        l.put(m & ~sh(m, 2, 2), deep)


# --------------------------------------------------------------------------- #
# Heat Thief (56x60, anchor 0.5/0.93 -> ground pivot (28, 55.8))
# --------------------------------------------------------------------------- #


def _thief_ear(W, H, pts, inner_pts, base_c, inner_c, hi_c=None, hi_line=None):
    """Pointed ear with INK outline, pink inner fur and an optional lit edge."""
    lay = Lay(W, H)
    m = poly(W, H, pts)

    def paint(l, mm):
        l.put(mm, base_c)
        l.put(mm & ~sh(mm, -1, -1), inner_c)
        l.put(poly(W, H, inner_pts) & mm, inner_c)
        if hi_c and hi_line:
            l.put(pline(W, H, hi_line, 1) & mm, hi_c)

    outlined(lay, m, paint, diag=True)
    return lay


def _thief_head(out, W, H, hx, hy, glitter=True):
    """Head, bandit mask, sneaky eyes, muzzle, nose and toothy grin."""
    lay = Lay(W, H)
    head = ell(W, H, hx, hy, 12.8, 10.8) | ell(W, H, hx - 10.8, hy + 3.4, 4.4, 3.8) | ell(W, H, hx + 11.2, hy + 3.4, 4.4, 3.8)

    def paint(l, m):
        l.put(m, "vio2")
        l.put(m & ell(W, H, hx - 2.2, hy - 4.6, 12.6, 10.2), "vio1")
        l.put(m & ell(W, H, hx - 6.0, hy - 6.2, 3.2, 1.9), "vio0")
        l.put(m & ~ell(W, H, hx - 1.8, hy - 2.0, 13.0, 11.0), "vio4")
        l.put(m & ~ell(W, H, hx - 3.2, hy - 3.6, 12.8, 10.8), "vio5")

    outlined(lay, head, paint)
    # fur tufts on the cheeks
    for sgn in (-1, 1):
        lay.put(ell(W, H, hx + sgn * 10.2, hy + 5.6, 1.6, 1.2) & head, "vio4")
    out.comp(lay)

    # bandit mask band (inside the head)
    band = ell(W, H, hx, hy + 0.7, 12.4, 3.75) & head
    ml = Lay(W, H)
    ml.put(band, "n800")
    ml.put(band & ~sh(band, 0, 1), "n500")
    ml.put(band & ~sh(band, 0, -1), "ink")
    # mask ribbon tails streaming off the back (left)
    for pts in (
        [(hx - 10.5, hy - 1.8), (hx - 17.0, hy - 4.6), (hx - 14.8, hy - 0.4), (hx - 17.6, hy + 0.8), (hx - 10.5, hy + 2.0)],
    ):
        rb = poly(W, H, pts)
        ml.put(dilate(rb, True) & ~rb, "ink")
        ml.put(rb, "n500")
        ml.put(rb & ~sh(rb, 1, 1), "n300")
    out.comp(ml)

    # sneaky slanted eyes
    eyes = Lay(W, H)
    le = poly(W, H, [(hx - 10.2, hy - 0.6), (hx - 3.2, hy + 0.5), (hx - 4.2, hy + 3.0), (hx - 9.0, hy + 2.2)])
    re = poly(W, H, [(hx + 10.2, hy - 0.6), (hx + 3.2, hy + 0.5), (hx + 4.2, hy + 3.0), (hx + 9.0, hy + 2.2)])
    for em, sgn in ((le, -1), (re, 1)):
        eyes.put(em, "ice2")
        eyes.put(em & ~sh(em, 0, 1), "ice1")
        eyes.put(ell(W, H, hx + sgn * 6.2, hy + 1.2, 1.15, 1.3) & em, "ink")
        eyes.put(ell(W, H, hx + sgn * 7.6, hy + 0.6, 0.95, 0.9) & em, "white")
        eyes.put(ell(W, H, hx + sgn * 4.8, hy + 0.6, 0.7, 0.7) & em, "ice0")
    out.comp(eyes)

    # muzzle, nose, toothy grin
    f = Lay(W, H)
    muz = ell(W, H, hx + 2.2, hy + 6.9, 6.8, 4.1) & dilate(head, False)
    f.put(muz & ~ell(W, H, hx + 1.4, hy + 6.0, 6.8, 4.1), "vio1")
    f.put(muz & ell(W, H, hx + 1.4, hy + 6.0, 6.8, 4.1), "vio0")
    nose = ell(W, H, hx + 3.4, hy + 5.0, 2.0, 1.5)
    f.put(dilate(nose, False), "ink")
    f.put(nose, "pink1")
    f.put(ell(W, H, hx + 2.7, hy + 4.5, 0.75, 0.6), "white")
    grin = poly(
        W,
        H,
        [
            (hx - 3.2, hy + 7.4),
            (hx + 2.6, hy + 8.1),
            (hx + 9.2, hy + 6.2),
            (hx + 8.8, hy + 8.4),
            (hx + 3.0, hy + 10.6),
            (hx - 2.2, hy + 9.8),
        ],
    )
    f.put(grin, "ink")
    # teeth
    t1 = poly(W, H, [(hx - 0.2, hy + 8.5), (hx + 2.5, hy + 8.8), (hx + 2.1, hy + 10.4), (hx - 0.4, hy + 9.9)]) & grin
    t2 = poly(W, H, [(hx + 4.6, hy + 7.8), (hx + 7.0, hy + 7.1), (hx + 6.8, hy + 9.0), (hx + 4.4, hy + 9.4)]) & grin
    f.put(t1, "snow0")
    f.put(t2, "snow0")
    f.put(dilate(grin, False) & ~grin & ell(W, H, hx + 2.2, hy + 8.0, 9.2, 5.0) & muz, "vio2")
    if glitter:
        f.put(ell(W, H, hx - 9.4, hy + 4.4, 2.2, 1.6), "rosy1")
        f.put(ell(W, H, hx - 9.8, hy + 4.0, 0.95, 0.75), "rosy0")
    out.comp(f)


def _thief_foot(out, W, H, cx, cy, rx=5.3, ry=3.0, flip=False):
    f = Lay(W, H)
    m = ell(W, H, cx, cy, rx, ry)

    def paint(l, mm):
        l.put(mm, "vio3")
        l.put(mm & ell(W, H, cx - 0.6, cy - 0.9, rx, ry), "vio2")
        l.put(mm & ~ell(W, H, cx - 0.7, cy - 0.7, rx, ry), "vio5")
        # toes
        for tx in ((-2.4, 0.4, 2.6) if not flip else (-2.6, -0.4, 2.4)):
            l.put(mm & ell(W, H, cx + tx, cy - 0.4, 1.0, 0.9), "vio1")

    outlined(f, m, paint)
    out.comp(f)


def draw_thief_run(frame: int) -> Lay:
    W, H = 56, 60
    out = Lay(W, H)
    oy = 0.0 if frame == 0 else 1.0
    # --- tail (behind)
    if frame == 0:
        pts = [(16, 44 + oy), (9, 45.4 + oy), (4.6, 40.2 + oy), (4.0, 32.2 + oy), (7.6, 26.2 + oy)]
    else:
        pts = [(16, 43 + oy), (8.6, 43.2 + oy), (4.2, 37.6 + oy), (4.6, 29.4 + oy), (9.6, 23.8 + oy)]
    tl = Lay(W, H)
    tm = tube(W, H, pts, [5.3, 5.1, 4.8, 4.0, 2.3])
    tipx, tipy = pts[-1]
    outlined(
        tl,
        tm,
        lambda l, mm: (
            relief(l, mm, "vio2", hi="vio1", lo="vio4", deep="vio5"),
            l.put(mm & ell(W, H, tipx, tipy, 3.0, 3.0), "vio0"),
            l.put(mm & ell(W, H, tipx, tipy, 3.0, 3.0) & ~sh(mm, 1, 1), "vio1"),
        ),
    )
    out.comp(tl)

    # --- feet (behind body): quick running stride
    if frame == 0:
        _thief_foot(out, W, H, 14.6, 51.4, 5.6, 3.0, flip=True)
        _thief_foot(out, W, H, 41.2, 49.2, 5.6, 3.1)
    else:
        _thief_foot(out, W, H, 17.2, 49.4, 5.2, 2.9, flip=True)
        _thief_foot(out, W, H, 41.8, 51.4, 5.6, 3.1)

    # --- back arm
    ba = Lay(W, H)
    bsw = 0.8 if frame else -0.8
    bm = tube(W, H, [(15.5, 32 + oy), (9.2, 34.4 + oy + bsw)], [2.8, 2.3]) | ell(W, H, 8.6, 34.6 + oy + bsw, 2.8, 2.6)
    outlined(ba, bm, lambda l, mm: (relief(l, mm, "vio2", hi="vio1", lo="vio4", deep="vio5"), l.put(mm & ell(W, H, 8.4, 33.4 + oy + bsw, 1.6, 1.2), "vio0")))
    out.comp(ba)

    # --- plump body
    body = ell(W, H, 27, 36.8 + oy, 13.2, 14.6) | ell(W, H, 23.6, 44 + oy, 11.2, 8.4) | ell(W, H, 31, 30 + oy, 9.2, 6.4)
    bl = Lay(W, H)

    def paint_body(l, m):
        l.put(m, "vio2")
        l.put(m & ell(W, H, 24.2, 32.0 + oy, 12.6, 12.6), "vio1")
        l.put(m & ell(W, H, 19.8, 27.0 + oy, 3.4, 3.0), "vio0")
        l.put(m & ~ell(W, H, 25.4, 35.4 + oy, 13.4, 14.0), "vio4")
        l.put(m & ~ell(W, H, 24.2, 33.0 + oy, 13.4, 13.8), "vio5")

    outlined(bl, body, paint_body)
    belly = ell(W, H, 30.6, 40.2 + oy, 8.3, 10.1) & body
    bl.put(dilate(belly, False) & body & ~belly, "vio3")
    bl.put(belly, "vio0")
    bl.put(belly & ~ell(W, H, 29.2, 38.6 + oy, 8.6, 10.0), "vio1")
    bl.put(belly & ell(W, H, 27.6, 35.0 + oy, 2.2, 3.6), "white")
    # chest fluff scallops
    for (fx, fy, r) in [(24.4, 32.4, 3.6), (28.4, 33.6, 3.4), (32.2, 32.6, 3.2)]:
        arc = ring(ell(W, H, fx, fy + oy, r, r * 0.8), False) & body & ~belly
        bl.put(arc & ~ell(W, H, fx - 1.2, fy + oy - 1.2, r, r), "vio3")
    out.comp(bl)

    # --- big ears
    out.comp(
        _thief_ear(
            W, H,
            [(16.5, 14.4 + oy), (8.8, 5.6 + oy), (23.5, 10.8 + oy)],
            [(15.0, 12.8 + oy), (11.6, 8.8 + oy), (19.8, 11.0 + oy)],
            "vio3", "pink2", None, None,
        )
    )
    out.comp(
        _thief_ear(
            W, H,
            [(29.6, 10.6 + oy), (41.6, 3.0 + oy), (40.4, 14.8 + oy)],
            [(33.2, 10.4 + oy), (39.0, 5.8 + oy), (38.4, 12.2 + oy)],
            "vio2", "pink2", "vio1", [(31.4, 10.4 + oy), (40.6, 3.8 + oy)],
        )
    )

    # --- head
    _thief_head(out, W, H, 26.0, 19.8 + oy)

    # --- front arm (bobbing in counter-step with the feet)
    fa = Lay(W, H)
    ax_, ay_ = (46.4, 33.8) if frame == 0 else (44.6, 37.2)
    fm = tube(W, H, [(38.6, 33.6 + oy), (ax_ - 0.8, ay_ + oy)], [2.8, 2.3]) | ell(W, H, ax_, ay_ + oy, 2.9, 2.7)
    outlined(fa, fm, lambda l, mm: (relief(l, mm, "vio2", hi="vio1", lo="vio4", deep="vio5"), l.put(mm & ell(W, H, ax_ - 0.4, ay_ - 1.4 + oy, 1.8, 1.4), "vio0")))
    out.comp(fa)

    out = shift_lay(out, 2, 0)
    finish(out)
    return out


def draw_thief_grab(frame: int) -> Lay:
    W, H = 56, 60
    out = Lay(W, H)
    oy = 0.0 if frame == 0 else 1.0
    ox = 1.0

    # --- tail streaming straight behind (left), two-frame wave
    if frame == 0:
        pts = [(17, 44 + oy), (10.8, 45.0 + oy), (6.8, 42.8 + oy), (5.4, 37.6 + oy)]
    else:
        pts = [(17, 43 + oy), (10.8, 42.4 + oy), (6.6, 38.8 + oy), (5.6, 32.8 + oy)]
    tl = Lay(W, H)
    tm = tube(W, H, pts, [5.3, 5.0, 4.1, 2.3])
    tipx, tipy = pts[-1]
    outlined(
        tl,
        tm,
        lambda l, mm: (
            relief(l, mm, "vio2", hi="vio1", lo="vio4", deep="vio5"),
            l.put(mm & ell(W, H, tipx, tipy, 2.9, 2.9), "vio0"),
        ),
    )
    out.comp(tl)

    # --- feet in fast gallop
    if frame == 0:
        _thief_foot(out, W, H, 14.8, 51.8, 5.4, 3.0, flip=True)
        _thief_foot(out, W, H, 42.0, 51.2, 5.2, 3.0)
    else:
        _thief_foot(out, W, H, 20.2, 51.0, 5.0, 2.9, flip=True)
        _thief_foot(out, W, H, 44.2, 51.8, 5.3, 3.1)

    # --- plump body leaning forward
    body = ell(W, H, 27.6 + ox, 36.6 + oy, 13.2, 14.6) | ell(W, H, 24.4 + ox, 43.8 + oy, 11.0, 8.2) | ell(W, H, 31.6 + ox, 29.8 + oy, 9.2, 6.4)
    bl = Lay(W, H)

    def paint_body(l, m):
        l.put(m, "vio2")
        l.put(m & ell(W, H, 24.8 + ox, 31.8 + oy, 12.6, 12.6), "vio1")
        l.put(m & ell(W, H, 20.4 + ox, 26.8 + oy, 3.4, 3.0), "vio0")
        l.put(m & ~ell(W, H, 26.0 + ox, 35.2 + oy, 13.4, 14.0), "vio4")
        l.put(m & ~ell(W, H, 24.8 + ox, 32.8 + oy, 13.4, 13.8), "vio5")

    outlined(bl, body, paint_body)
    belly = ell(W, H, 31.0 + ox, 39.6 + oy, 8.2, 9.8) & body
    bl.put(belly, "vio0")
    bl.put(belly & ~ell(W, H, 29.8 + ox, 38.2 + oy, 8.4, 9.8), "vio1")
    out.comp(bl)

    # --- ears swept back by the wind
    out.comp(
        _thief_ear(
            W, H,
            [(24.2 + ox, 11.2 + oy), (9.4, 7.6 + oy), (20.6 + ox, 15.2 + oy)],
            [(22.6 + ox, 12.0 + oy), (13.8, 9.4 + oy), (21.0 + ox, 14.0 + oy)],
            "vio3", "pink2", None, None,
        )
    )
    out.comp(
        _thief_ear(
            W, H,
            [(29.4 + ox, 8.6 + oy), (12.6, 3.8 + oy), (25.2 + ox, 12.8 + oy)],
            [(28.2 + ox, 9.6 + oy), (17.6, 6.2 + oy), (26.2 + ox, 12.0 + oy)],
            "vio2", "pink2", "vio1", [(27.6 + ox, 8.4 + oy), (14.4, 4.6 + oy)],
        )
    )

    # --- head (slightly ahead of the shoulders)
    hx, hy = 30.4, 19.4 + oy
    _thief_head(out, W, H, hx, hy)

    # --- orange rim light on the creature from the glowing sack
    sxc, syc = 42.0, 40.0 + oy
    solid = out.a[..., 3] > 0
    edge = solid & ~erode(solid, False)
    out.put(edge & ell(W, H, sxc - 5.0, syc - 0.5, 17.5, 16.5), "fire2")
    out.put(edge & ell(W, H, sxc - 5.0, syc - 0.5, 14.0, 13.5), "fire1")
    # warm glow catching the muzzle & cheek
    out.put(ell(W, H, 40.6, 27.4 + oy, 1.4, 1.2) & solid & dilate(edge, False), "fire1")

    # --- the stolen-heat flame sack clutched to the chest
    sack = (
        ell(W, H, sxc, syc, 7.8, 8.3)
        | ell(W, H, sxc, syc - 0.6, 8.0, 7.9)
        | poly(
            W, H,
            [
                (sxc - 5.8, syc - 5.8),
                (sxc - 4.6, syc - 11.0),
                (sxc - 2.0, syc - 8.2),
                (sxc - 0.6, syc - 13.2),
                (sxc + 1.2, syc - 8.4),
                (sxc + 3.0, syc - 11.2),
                (sxc + 4.4, syc - 5.6),
            ],
        )
    )
    sk = Lay(W, H)

    def paint_sack(l, m):
        l.put(m, "fire3")
        l.put(m & ell(W, H, sxc - 0.2, syc + 0.6, 8.6, 9.2), "fire4")
        l.put(m & ell(W, H, sxc - 0.8, syc - 0.6, 7.4, 7.8), "fire3")
        l.put(m & ell(W, H, sxc - 1.2, syc - 1.4, 6.4, 7.0), "fire2")
        l.put(m & ell(W, H, sxc - 1.6, syc - 2.0, 5.0, 5.6), "fire1")
        l.put(m & ell(W, H, sxc - 2.0, syc - 2.6, 3.3, 3.8), "fire0")
        l.put(m & ell(W, H, sxc - 2.6, syc - 3.4, 1.7, 1.9), "white")
        # flame tongues at the top
        l.put(m & ell(W, H, sxc + 0.2, syc - 8.0, 4.8, 5.8) & ~ell(W, H, sxc - 0.6, syc - 6.2, 5.8, 5.6), "fire2")
        l.put(m & ell(W, H, sxc - 0.6, syc - 8.8, 2.3, 3.6), "fire1")
        l.put(m & ell(W, H, sxc - 1.0, syc - 10.4, 1.1, 1.4), "fire0")
        l.put(m & ell(W, H, sxc + 1.6, syc - 8.6, 1.0, 1.6), "fire1")
        # cloth tie at the neck of the sack
        tie = pline(W, H, [(sxc - 6.6, syc - 4.6), (sxc - 1.0, syc - 5.8), (sxc + 6.4, syc - 4.4)], 1)
        l.put(tie & m, "fire5")
        l.put(ell(W, H, sxc - 6.8, syc - 4.6, 1.7, 1.7), "fire4")
        l.put(ell(W, H, sxc - 7.0, syc - 4.9, 0.85, 0.85), "fire2")

    outlined(sk, sack, paint_sack)
    out.comp(sk)

    # --- paws hugging the sack (in front of it)
    arms = Lay(W, H)
    upper = tube(W, H, [(41.8, 31.6 + oy), (47.2, 34.0 + oy)], [2.9, 2.5]) | ell(W, H, 47.6, 34.8 + oy, 3.3, 3.1)
    lower = tube(W, H, [(38.4, 43.2 + oy), (35.2, 44.8 + oy)], [3.0, 2.6]) | ell(W, H, 34.4, 45.2 + oy, 3.4, 3.2)
    for am, tipx_, tipy_ in ((upper, 47.4, 34.0 + oy), (lower, 34.2, 44.4 + oy)):
        al = Lay(W, H)
        outlined(
            al, am,
            lambda l, mm, tx=tipx_, ty=tipy_: (
                relief(l, mm, "vio2", hi="vio1", lo="vio4", deep="vio5"),
                l.put(mm & ell(W, H, tx, ty, 2.3, 1.8), "vio0"),
            ),
        )
        arms.comp(al)
    out.comp(arms)

    # --- warm sparkles
    sp = Lay(W, H)
    if frame == 0:
        stars = [(sxc + 8.6, syc - 13.0, 2.4), (sxc + 9.4, syc + 5.4, 2.0), (sxc - 13.6, syc - 17.0, 1.8)]
    else:
        stars = [(sxc + 7.6, syc - 14.4, 2.0), (sxc + 9.6, syc + 3.2, 2.4), (sxc - 9.6, syc - 14.0, 2.0)]
    for sx, sy, r in stars:
        sm = star(W, H, sx, sy, r)
        sp.put(sm, "fire1")
        sp.put(star(W, H, sx, sy, max(0.5, r - 0.8)), "white")
    out.comp(sp)

    finish(out)
    return out


# --------------------------------------------------------------------------- #
# Snowman / Ice Shaman (72x92, anchor 0.5/0.93 -> ground pivot (36, 85.6))
# --------------------------------------------------------------------------- #


def build_shaman(pose: str) -> Lay:
    W, H = 72, 92
    out = Lay(W, H)
    cast = pose == "cast"
    bob = 1.3 if pose == "idle1" else 0.0
    lean = 2.6 if cast else 0.0

    # ---------------- staff (behind everything, held on the right side)
    if cast:
        orb_c, orb_r = (56.6, 12.8), 6.3
        sp_pts = [(58.4, 85.0), (57.0, 74.0), (59.2, 63.0), (57.2, 52.0), (59.2, 41.5), (57.4, 32.5), (58.6, 25.5), (57.6, 18.8)]
    else:
        orb_c, orb_r = (56.4, 14.6 + bob), 4.9 + (0.4 if pose == "idle1" else 0.0)
        sp_pts = [(55.2, 85.0), (53.8, 75.0), (57.2, 65.5), (54.2, 56.0), (58.0, 47.0), (54.6, 38.0), (57.8, 30.0), (56.0, 21.4)]

    # orb halo (drawn first so the staff pops over it)
    ox_, oy_ = orb_c
    orb = ell(W, H, ox_, oy_, orb_r, orb_r)
    out.soft(ring(orb, True), "ice2" if not cast else "ice1", 95 if not cast else 120)
    if cast:
        out.soft(ring(dilate(orb, True), True) & ~dilate(orb, True), "ice2", 70)

    st = Lay(W, H)
    sm = tube(W, H, sp_pts, 1.8, samples=80)
    # knobbly crook just under the orb
    knobs = ell(W, H, sp_pts[-2][0] - 1.6, sp_pts[-2][1] + 1.0, 2.4, 2.2) | ell(W, H, sp_pts[2][0] + 1.4, sp_pts[2][1], 2.1, 2.0)
    sm |= knobs
    outlined(st, sm, lambda l, mm: relief(l, mm, "twig1", hi="twig0", lo="twig2", deep="twig3"))
    out.comp(st)

    # orb
    ob = Lay(W, H)

    def paint_orb(l, m):
        l.put(m, "ice3")
        l.put(m & ~ell(W, H, ox_ - 1.0, oy_ - 1.0, orb_r, orb_r), "ice4")
        l.put(m & ell(W, H, ox_ - 0.7, oy_ - 0.7, orb_r * 0.86, orb_r * 0.86), "ice2")
        l.put(m & ell(W, H, ox_ - 1.1, oy_ - 1.1, orb_r * 0.64, orb_r * 0.64), "ice1")
        l.put(m & ell(W, H, ox_ - 1.5, oy_ - 1.5, orb_r * 0.42, orb_r * 0.42), "ice0")
        l.put(m & ell(W, H, ox_ - 1.9, oy_ - 1.9, orb_r * 0.2, orb_r * 0.2), "white")
        # teal aurora bounce at the lower rim
        rim = m & ~ell(W, H, ox_ - 1.2, oy_ - 1.4, orb_r * 0.92, orb_r * 0.92)
        l.put(rim & ell(W, H, ox_ + 1.0, oy_ + orb_r * 0.7, orb_r * 0.8, orb_r * 0.4), "teal1")

    outlined(ob, orb, paint_orb)
    out.comp(ob)

    if cast:
        rays = Lay(W, H)
        for k in range(8):
            a = math.radians(k * 45.0 + 22.5)
            r0, r1 = orb_r + 2.0, orb_r + (4.8 if k % 2 == 0 else 3.4)
            p0 = (ox_ + math.cos(a) * r0, oy_ + math.sin(a) * r0)
            p1 = (ox_ + math.cos(a) * r1, oy_ + math.sin(a) * r1)
            rm = pline(W, H, [p0, p1], 2 if k % 2 == 0 else 1)
            rays.put(rm, "ice2" if k % 2 else "ice1")
            rays.put(pline(W, H, [p0, p1], 1), "white" if k % 4 == 0 else "ice0")
        out.comp(rays)

    # ---------------- body (bottom snowball)
    bcx, bcy = 36.0 + lean * 0.25, 68.6 + bob * 0.4 + lean * 0.2
    bry = 15.0 - 0.5 * bob
    body = ell(W, H, bcx, bcy, 15.6, bry)
    bl = Lay(W, H)

    def paint_lower(l, m):
        l.put(m, "snow1")
        l.put(m & ell(W, H, bcx - 2.6, bcy - 4.0, 14.8, bry), "snow0")
        l.put(m & ell(W, H, bcx - 6.4, bcy - 6.6, 5.4, 4.0), "white")
        l.put(m & ~ell(W, H, bcx - 2.0, bcy - 1.8, 15.7, bry + 0.2), "snow2")
        l.put(m & ~ell(W, H, bcx - 3.6, bcy - 4.0, 15.5, bry), "snow3")
        # icy bounce light along the lower-right edge
        l.put(m & ~ell(W, H, bcx - 2.4, bcy - 2.4, 15.0, bry - 0.6) & ell(W, H, bcx + 3.5, bcy + 8.0, 11.0, 6.4), "ice2")

    outlined(bl, body, paint_lower)
    out.comp(bl)

    # ---------------- two stubby snow base lumps (feet)
    lumps = Lay(W, H)
    for lx in (bcx - 9.6, bcx + 9.6):
        ly = 82.6
        lm = ell(W, H, lx, ly, 7.2, 4.1)

        def paint_lump(l, m, lx=lx, ly=ly):
            l.put(m, "snow1")
            l.put(m & ell(W, H, lx - 1.2, ly - 1.4, 7.0, 4.0), "snow0")
            l.put(m & ell(W, H, lx - 2.8, ly - 2.0, 2.6, 1.5), "white")
            l.put(m & ~ell(W, H, lx - 1.0, ly - 0.8, 7.2, 4.1), "snow2")
            l.put(m & ~ell(W, H, lx - 1.8, ly - 1.6, 7.0, 3.9), "snow3")
            l.put(m & ell(W, H, lx + 2.0, ly + 2.0, 3.6, 1.6), "ice2")

        outlined(lumps, lm, paint_lump)
    out.comp(lumps)

    # ---------------- belly buttons (coal)
    for i, (bx_, by_) in enumerate([(36.2, 61.6), (36.3, 67.8), (36.5, 74.0)]):
        bx_ += lean * (0.35 + 0.14 * i)
        by_ = by_ + (0.3 if i > 0 else 0.0) * bob
        cm = ell(W, H, bx_, by_, 1.45, 1.45)
        out.put(ell(W, H, bx_, by_, 2.1, 2.1), "snow2")
        out.put(cm, "ink")
        out.put(ell(W, H, bx_ - 0.5, by_ - 0.5, 0.55, 0.55), "snow1")

    # ---------------- head
    hx, hy = 36.0 + lean, 43.2 + bob
    head = ell(W, H, hx, hy, 13.2, 12.2)
    hl = Lay(W, H)

    def paint_head(l, m):
        l.put(m, "snow1")
        l.put(m & ell(W, H, hx - 2.4, hy - 3.2, 12.8, 11.8), "snow0")
        l.put(m & ell(W, H, hx - 5.4, hy - 6.4, 4.8, 3.4), "white")
        l.put(m & ~ell(W, H, hx - 2.0, hy - 1.6, 13.3, 12.3), "snow2")
        l.put(m & ~ell(W, H, hx - 3.4, hy - 3.6, 13.1, 12.1), "snow3")
        l.put(m & ~ell(W, H, hx - 2.4, hy - 2.2, 12.7, 11.7) & ell(W, H, hx + 3.0, hy + 7.0, 9.0, 5.2), "ice2")

    outlined(hl, head, paint_head)
    out.comp(hl)

    # ---------------- face
    fc = Lay(W, H)
    # coal eyes (glowing cyan when casting)
    for sgn in (-1, 1):
        ex, ey = hx + sgn * 5.5, hy + 0.6
        if cast:
            glow_e = ell(W, H, ex, ey, 3.6, 3.7)
            fc.put(glow_e, "ice2")
            fc.put(ell(W, H, ex, ey, 2.7, 2.8), "ice1")
            fc.put(ell(W, H, ex - 0.4, ey - 0.3, 1.5, 1.7), "ice0")
            fc.put(ell(W, H, ex - 0.8, ey - 0.9, 0.8, 0.8), "white")
        else:
            eye = ell(W, H, ex, ey, 2.55, 2.9)
            fc.put(eye, "ink")
            fc.put(ell(W, H, ex - 0.8, ey - 0.9, 0.9, 0.95), "white")
            fc.put(ell(W, H, ex + 0.9, ey + 1.0, 0.6, 0.6), "n400")
    # grumpy eyebrows
    bcol = "ink"
    if cast:
        brows = [
            [(hx - 10.6, hy - 5.8), (hx - 2.4, hy - 1.8)],
            [(hx + 10.6, hy - 5.8), (hx + 2.4, hy - 1.8)],
        ]
    else:
        brows = [
            [(hx - 10.2, hy - 4.4), (hx - 2.4, hy - 2.0)],
            [(hx + 10.2, hy - 4.4), (hx + 2.4, hy - 2.0)],
        ]
    for bp in brows:
        fc.put(dilate(pline(W, H, bp, 3), False) & (np.mgrid[0:H, 0:W][0] + 0.5 < hy - 0.2), bcol)
    # rosy cheeks
    fc.put(ell(W, H, hx - 8.6, hy + 6.4, 2.4, 1.7), "rosy1")
    fc.put(ell(W, H, hx - 9.0, hy + 6.0, 0.9, 0.7), "rosy0")
    fc.put(ell(W, H, hx + 8.8, hy + 7.6, 2.3, 1.6), "rosy1")
    fc.put(ell(W, H, hx + 8.4, hy + 7.2, 0.9, 0.7), "rosy0")
    # mouth
    if cast:
        mouth = ell(W, H, hx - 0.6, hy + 9.0, 2.8, 2.3)
        fc.put(dilate(mouth, False), "ink")
        fc.put(mouth, "n900")
        fc.put(ell(W, H, hx - 0.6, hy + 9.8, 1.7, 1.0) & mouth, "pink1")
        fc.put(ell(W, H, hx - 1.2, hy + 9.6, 0.8, 0.5) & mouth, "pink0")
    else:
        mline = pline(W, H, [(hx - 3.4, hy + 8.8), (hx - 1.4, hy + 7.8), (hx - 0.2, hy + 8.4), (hx + 1.0, hy + 7.8), (hx + 3.0, hy + 8.6)], 1)
        fc.put(mline, "ink")
        fc.put(ell(W, H, hx - 1.6, hy + 7.3, 0.7, 0.6), "snow2")
    out.comp(fc)

    # carrot nose (overlapping the right cheek a little)
    nl = Lay(W, H)
    nm = poly(W, H, [(hx - 0.4, hy + 0.8), (hx + 12.4, hy + 5.0), (hx + 11.6, hy + 6.5), (hx - 0.6, hy + 5.4)]) | ell(W, H, hx + 0.2, hy + 3.1, 1.9, 2.5)
    outlined(
        nl, nm,
        lambda l, m: (
            l.put(m, "fire3"),
            l.put(m & poly(W, H, [(hx - 2, hy), (hx + 12.5, hy + 4.2), (hx + 4, hy + 3.2), (hx - 2, hy + 2.2)]), "fire2"),
            l.put(m & poly(W, H, [(hx - 2, hy + 4.4), (hx + 13, hy + 5.8), (hx + 13, hy + 8), (hx - 2, hy + 8)]), "fire4"),
            l.put(m & pline(W, H, [(hx + 3.2, hy + 2.0), (hx + 2.8, hy + 4.8)], 1), "fire4"),
            l.put(m & pline(W, H, [(hx + 7.0, hy + 3.2), (hx + 6.6, hy + 5.4)], 1), "fire5"),
            l.put(m & ell(W, H, hx + 0.6, hy + 2.1, 1.15, 0.95), "fire1"),
        ),
        diag=True,
    )
    out.comp(nl)

    # ---------------- crooked ice wizard hat
    hat_x = hx + lean * 0.9
    if cast:
        cone_pts = [(hat_x - 1.8, hy - 10.6), (hat_x - 3.4, hy - 18.0), (hat_x - 2.0, hy - 25.6), (hat_x + 2.2, hy - 31.2), (hat_x + 8.4, hy - 34.8), (hat_x + 13.2, hy - 36.0)]
    else:
        cone_pts = [(hat_x - 1.6, hy - 10.6), (hat_x - 2.8, hy - 18.5), (hat_x - 1.2, hy - 26.0), (hat_x + 2.6, hy - 31.6), (hat_x + 8.4, hy - 35.2), (hat_x + 12.4, hy - 36.4)]
    cone = tube(W, H, cone_pts, [10.6, 8.8, 6.8, 4.8, 3.0, 1.5], samples=120)
    # keep the cone above the brim line (brim hides the base)
    cone &= ~ell(W, H, hat_x - 0.5, hy - 9.0, 18.0, 4.6) | ell(W, H, hat_x - 0.5, hy - 11.0, 18.0, 4.0)
    ct = Lay(W, H)

    def paint_cone(l, m):
        l.put(m, "ice3")
        l.put(m & ell(W, H, hat_x - 7.6, hy - 25.0, 11.0, 17.0), "ice2")
        l.put(m & ell(W, H, hat_x - 8.6, hy - 26.0, 7.0, 12.0), "ice1")
        l.put(m & ell(W, H, hat_x - 8.8, hy - 27.0, 3.6, 6.4), "ice0")
        l.put(m & ~ell(W, H, hat_x - 1.6, hy - 25.0, 11.6, 17.0), "ice4")
        l.put(m & ~ell(W, H, hat_x - 3.6, hy - 25.0, 10.4, 16.0), "ice5")
        # teal aurora hat band
        band = m & (np.mgrid[0:H, 0:W][0] + 0.5 >= hy - 18.6) & (np.mgrid[0:H, 0:W][0] + 0.5 <= hy - 15.4)
        l.put(band, "teal2")
        l.put(band & (np.mgrid[0:H, 0:W][0] + 0.5 <= hy - 17.4), "teal1")
        l.put(band & ell(W, H, hat_x - 1.0, hy - 17.0, 2.0, 1.5), "teal0")
        # zigzag patch / frost speckles
        l.put(m & ell(W, H, hat_x + 0.8, hy - 23.0, 1.3, 1.1), "ice0")
        l.put(m & ell(W, H, hat_x + 3.4, hy - 29.6, 1.0, 0.9), "ice1")
        l.put(m & ell(W, H, hat_x - 4.6, hy - 13.0, 1.2, 1.0), "ice0")

    outlined(ct, cone, paint_cone, diag=True)
    out.comp(ct)

    # brim
    brm = ell(W, H, hat_x - 0.4, hy - 10.2, 16.8, 4.4)
    br = Lay(W, H)

    def paint_brim(l, m):
        l.put(m, "ice3")
        l.put(m & ell(W, H, hat_x - 2.2, hy - 11.0, 16.4, 3.6), "ice2")
        l.put(m & ell(W, H, hat_x - 4.4, hy - 11.6, 9.6, 2.0), "ice1")
        l.put(m & ell(W, H, hat_x - 5.8, hy - 12.0, 4.0, 1.0), "ice0")
        l.put(m & ~ell(W, H, hat_x - 1.4, hy - 10.2, 16.8, 4.0), "ice4")
        l.put(m & ~ell(W, H, hat_x - 1.8, hy - 9.8, 16.6, 3.4), "ice5")

    outlined(br, brm, paint_brim, diag=True)
    out.comp(br)

    # glowing teal star at the hat tip
    tx, ty = (hat_x + 14.0, hy - 37.0) if cast else (hat_x + 13.4, hy - 37.4)
    tm_ = ell(W, H, tx, ty, 2.5, 2.5)
    ts = Lay(W, H)
    outlined(ts, tm_, lambda l, m: (l.put(m, "teal1"), l.put(m & ~ell(W, H, tx - 0.6, ty - 0.6, 2.4, 2.4), "teal2"), l.put(ell(W, H, tx - 0.8, ty - 0.9, 1.0, 1.0), "white")))
    out.comp(ts)

    # ---------------- twig arms
    arm = Lay(W, H)
    if cast:
        la_pts = [(22.0 + lean * 0.3, 59.4), (14.6, 53.4), (8.6, 46.6)]
        fingers = [
            [(8.6, 46.6), (4.6, 42.4)],
            [(8.6, 46.6), (13.8, 43.0)],
            [(8.6, 46.6), (6.0, 50.6)],
        ]
    else:
        la_pts = [(22.2 + lean * 0.3, 60.0 + bob), (16.4, 57.6 + bob), (9.8, 52.6 + bob)]
        fingers = [
            [(9.8, 52.6 + bob), (5.4, 48.4 + bob)],
            [(9.8, 52.6 + bob), (12.6, 48.4 + bob)],
            [(9.8, 52.6 + bob), (6.2, 55.2 + bob)],
        ]
    lam = tube(W, H, la_pts, [2.0, 1.8, 1.6], samples=40)
    for fpts in fingers:
        lam |= pline(W, H, fpts, 2)
    outlined(arm, lam, lambda l, m: relief(l, m, "twig1", hi="twig0", lo="twig2", deep="twig3"), diag=True)

    if cast:
        ra_pts = [(49.4 + lean * 0.2, 61.0), (54.2, 59.2), (57.8, 57.2)]
    else:
        ra_pts = [(49.4 + lean * 0.2, 61.4 + bob), (53.2, 60.2 + bob), (56.6, 58.8 + bob)]
    ram = tube(W, H, ra_pts, [2.0, 1.8, 1.9], samples=40)
    hand_c = ra_pts[-1]
    ram |= ell(W, H, hand_c[0] + 0.2, hand_c[1] - 0.2, 2.7, 2.6)
    outlined(arm, ram, lambda l, m: relief(l, m, "twig1", hi="twig0", lo="twig2", deep="twig3"), diag=True)
    out.comp(arm)

    # ---------------- cast sparkles
    if cast:
        sp = Lay(W, H)
        stars = [(44.8, 7.6, 2.5), (65.2, 21.6, 2.1), (47.4, 27.8, 1.8), (63.8, 5.8, 1.7)]
        for sx, sy, r in stars:
            smk = star(W, H, sx, sy, r)
            sp.put(dilate(smk, False) & ~smk, "ice2", 170)
            sp.put(smk, "ice1")
            sp.put(star(W, H, sx, sy, r * 0.45), "white")
        out.comp(sp)

    finish(out)
    return out


# --------------------------------------------------------------------------- #
# Boss: Colossus "Big Frost" (188x184, anchor 0.5/0.92 -> ground pivot (94, 169.3))
# --------------------------------------------------------------------------- #


def _paint_round(l, m, x0, y0, x1, y1, base="snow1", lit="snow0", lo="snow2", deep="snow3", glint=False):
    """Fur shading: lit from the top-left, shaded to the bottom-right."""
    w, h = l.w, l.h
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    rx, ry = (x1 - x0) / 2.0, (y1 - y0) / 2.0
    l.put(m, base)
    l.put(m & ell(w, h, cx - 0.10 * rx * 2, cy - 0.14 * ry * 2, rx * 0.95, ry * 0.93), lit)
    if glint:
        l.put(m & ell(w, h, cx - 0.26 * rx * 2, cy - 0.32 * ry * 2, rx * 0.34, ry * 0.28), "white")
    l.put(m & ~ell(w, h, cx - 0.06 * rx * 2, cy - 0.07 * ry * 2, rx * 0.97, ry * 0.95), lo)
    l.put(m & ~ell(w, h, cx - 0.12 * rx * 2, cy - 0.15 * ry * 2, rx * 0.95, ry * 0.92), deep)


def _boss_horns_crown(lay, hx, hy):
    """Curved ice-crystal horns plus a small crystal crown, drawn behind the head."""
    W, H = 188, 184
    # --- horns: thick faceted curved tubes
    for sgn in (-1, 1):
        pts = [(hx + sgn * 28, hy - 17), (hx + sgn * 33, hy - 25), (hx + sgn * 39.5, hy - 30.6), (hx + sgn * 45.4, hy - 34.2), (hx + sgn * 50, hy - 36.6)]
        horn = tube(W, H, pts, [8.2, 7.0, 5.4, 3.6, 1.7], samples=110)
        hl = Lay(W, H)
        hl.put(dilate(horn, False) & ~horn, "ink")
        hl.put(horn, "ice3")
        if sgn < 0:
            hl.put(horn & ~sh(horn, 0, 2) & ~sh(horn, 2, 0), "ice4")
            hl.put(horn & sh(horn, -2, -2), "ice2")
            hl.put(horn & sh(horn, -4, -4) & ~sh(horn, 1, 1), "ice1")
            hl.put(horn & sh(horn, -6, -5) & ~sh(horn, -1, -2), "ice0")
        else:
            hl.put(horn & sh(horn, -2, -2) & ~sh(horn, 2, 3), "ice2")
            hl.put(horn & sh(horn, -4, -5) & ~sh(horn, 0, 1), "ice1")
            hl.put(horn & sh(horn, -6, -7) & ~sh(horn, -2, -3), "ice0")
            hl.put(horn & ~sh(horn, 1, 2), "ice4")
            hl.put(horn & ~sh(horn, 3, 4) & ~sh(horn, -1, -1), "ice5")
        # crystal facets: chevron cuts across the horn
        for f, (px, py) in zip((0.28, 0.52, 0.74), (pts[1], pts[2], pts[3])):
            fx, fy = pts[0][0] + (pts[-1][0] - pts[0][0]) * f, pts[0][1] + (pts[-1][1] - pts[0][1]) * f
            cut = pline(W, H, [(fx - 6, fy + 4), (fx + 1, fy - 4), (fx + 6, fy + 2)], 1) & horn
            hl.put(cut, "ice4")
            hl.put(sh(cut, -1, -1) & horn & ~cut, "ice1")
        lay.comp(hl)

    # --- crystal crown spires between the horns
    spires = [
        (poly(W, H, [(hx - 7.4, hy - 12), (hx - 1.6, hy - 39), (hx + 7.0, hy - 12)]), hx - 0.6, 6.6, hy - 39, "ice2"),
        (poly(W, H, [(hx - 17.6, hy - 14), (hx - 13.2, hy - 29.5), (hx - 7.4, hy - 14)]), hx - 13.4, 4.4, hy - 29.5, "ice1"),
        (poly(W, H, [(hx + 7.4, hy - 14), (hx + 13.2, hy - 29.5), (hx + 17.6, hy - 14)]), hx + 12.8, 4.4, hy - 29.5, "ice3"),
    ]
    for m, cx_, hw, ty, lit in spires:
        cl = Lay(W, H)
        cl.put(dilate(m, False) & ~m, "ink")
        cl.put(m, "ice3")
        left = m & poly(W, H, [(cx_ - hw * 2, ty - 2), (cx_ - 0.2, ty - 2), (cx_ - 0.2, hy), (cx_ - hw * 2, hy)])
        cl.put(left, lit)
        cl.put(m & poly(W, H, [(cx_ - hw * 1.1, ty + 1), (cx_ - hw * 0.5, ty + 3), (cx_ - hw * 0.6, hy), (cx_ - hw * 1.1, hy)]), "ice1" if lit != "ice1" else "ice0")
        cl.put(m & poly(W, H, [(cx_ - hw * 0.72, ty + 3), (cx_ - hw * 0.48, ty + 5), (cx_ - hw * 0.62, ty + 10), (cx_ - hw * 0.84, ty + 8)]), "ice0")
        right = m & poly(W, H, [(cx_ + 0.6, ty - 2), (cx_ + hw * 2, ty - 2), (cx_ + hw * 2, hy), (cx_ + 0.8, hy)])
        cl.put(right, "ice4")
        cl.put(right & poly(W, H, [(cx_ + hw * 0.9, ty - 2), (cx_ + hw * 2, ty - 2), (cx_ + hw * 2, hy), (cx_ + hw * 0.95, hy)]), "ice5")
        lay.comp(cl)


def _boss_legs(lay, pose):
    W, H = 188, 184
    if pose == "slam":
        parts = [(72, 157, 12.0, 11.0), (116, 157, 12.0, 11.0), (63, 163.6, 16.5, 4.9), (125, 163.6, 16.5, 4.9)]
    else:
        parts = [(78, 157, 11.5, 11.0), (110, 157, 11.5, 11.0), (74.5, 163.4, 15.5, 4.9), (113.5, 163.4, 15.5, 4.9)]
    for cx, cy, rx, ry in parts:
        m = ell(W, H, cx, cy, rx, ry)
        ll = Lay(W, H)
        ll.put(dilate(m, False) & ~m, "ink")
        _paint_round(ll, m, cx - rx, cy - ry, cx + rx, cy + ry, glint=False)
        if ry < 6:  # toe creases on the feet
            for tx in (-5.5, 0.5, 6.0):
                ll.put(m & pline(W, H, [(cx + tx, cy + 0.5), (cx + tx * 1.05, cy + 4.4)], 2) & (np.mgrid[0:H, 0:W][0] > cy), "snow3")
        lay.comp(ll)


def _boss_torso(lay, cx, cy, rx, ry, br=0.0, snowflakes=True):
    W, H = 188, 184
    rel = [
        (-36, -34, 14, 13), (36, -34, 14, 13),
        (-44, -12, 9.5, 12), (44, -12, 9.5, 12),
        (-43, 12, 10.5, 12), (43, 12, 10.5, 12),
        (-33, 32, 12.5, 11), (33, 32, 12.5, 11),
        (-16, 42, 13.5, 9.5), (16, 42, 13.5, 9.5),
        (0, -38, 24, 12),
    ]
    body = ell(W, H, cx, cy, rx, ry)
    cs = []
    for dx, dy, ax, ay in rel:
        ccx = cx + dx + (0.9 * br if dx > 0 else (-0.9 * br if dx < 0 else 0.0))
        ccy = cy + dy - (1.7 * br if dy < 0 else 0.25 * br)
        cs.append((ccx, ccy, ax, ay))
        body |= ell(W, H, ccx, ccy, ax, ay)
    ys, xs = np.where(body)
    lay.put(dilate(body, False) & ~body, "ink")
    _paint_round(lay, body, xs.min(), ys.min(), xs.max() + 1, ys.max() + 1, glint=False)
    # lit top-left shoulder mass
    lay.put(body & ell(W, H, cx - 24, cy - 28, 17, 11), "snow0")
    # lit arcs on upper clumps, shade arcs on all clumps
    for (ccx, ccy, ax, ay) in cs:
        c = ell(W, H, ccx, ccy, ax, ay)
        arc = c & ~sh(c, -2, -2) & body
        lay.put(arc, "snow2")
        if ccy < cy - 4:
            hi_arc = c & ~sh(c, 2, 2) & body
            lay.put(hi_arc & ~arc & ~dilate(arc, False), "snow0")
    # fur tick marks on the sides
    for (tx, ty, sgn) in [(60, 104, -1), (126, 96, 1), (57, 128, -1), (131, 120, 1), (66, 90, -1), (121, 82, 1)]:
        ty2 = ty - 0.6 * br * 2
        tick = pline(W, H, [(tx + sgn * 3, ty2 - 3), (tx, ty2), (tx - sgn * 2, ty2 + 3)], 1) & body
        lay.put(tick, "snow3" if sgn < 0 else "snow2")
    return body, cs


def _boss_belly(lay, cx, cy, rx, ry, body):
    W, H = 188, 184
    m = ell(W, H, cx, cy, rx, ry) & body
    lay.put(dilate(m, False) & body & ~m, "snow2")
    lay.put(m, "snow0")
    lay.put(m & ~ell(W, H, cx - 5, cy - 6, rx + 1, ry + 1), "snow1")
    lay.put(m & ~ell(W, H, cx - 9, cy - 10, rx + 0.5, ry + 0.5) & ~ell(W, H, cx - 2, cy - 1, rx + 1, ry + 1), "snow2")
    lay.put(m & ell(W, H, cx - 10, cy - 10, rx * 0.42, ry * 0.4), "white")
    # belly fur ticks
    for (dx, dy, s) in [(-14, 10, 1), (12, 16, -1), (16, -8, -1), (-18, -6, 1)]:
        tick = pline(W, H, [(cx + dx - 2 * s, cy + dy + 2), (cx + dx, cy + dy), (cx + dx + 2 * s, cy + dy + 2)], 1) & m
        lay.put(tick, "snow2")
    # soft navel curl
    navel = ring(ell(W, H, cx, cy + 8, 2.6, 2.2), False) & m
    lay.put(navel & ell(W, H, cx, cy + 9, 3.4, 3.0), "snow2")


def _boss_head(lay, hx, hy, mode="idle"):
    W, H = 188, 184
    head = (
        ell(W, H, hx, hy, 36, 30)
        | ell(W, H, hx - 33, hy + 11, 12.5, 10.5)
        | ell(W, H, hx + 33, hy + 11, 12.5, 10.5)
        | ell(W, H, hx, hy - 25, 13.5, 8.5)
        | ell(W, H, hx - 19, hy - 22, 11.5, 8.5)
        | ell(W, H, hx + 19, hy - 22, 11.5, 8.5)
        | ell(W, H, hx, hy + 22, 21, 9.5)
        | ell(W, H, hx - 25, hy + 17, 12.5, 9)
        | ell(W, H, hx + 25, hy + 17, 12.5, 9)
    )
    hl = Lay(W, H)

    def paint(l, m):
        l.put(m, "snow1")
        l.put(m & ell(W, H, hx - 11, hy - 13, 31, 26), "snow0")
        l.put(m & ~ell(W, H, hx - 4, hy - 4, 37.2, 31.2), "snow2")
        l.put(m & ~ell(W, H, hx - 8, hy - 8, 36.4, 30.4), "snow3")

    outlined(hl, head, paint)
    # fluffy clump arcs
    for (dx, dy, rx, ry) in [(-33, 11, 12.5, 10.5), (33, 11, 12.5, 10.5), (0, -25, 13.5, 8.5), (-19, -22, 11.5, 8.5), (19, -22, 11.5, 8.5), (-25, 17, 12.5, 9), (25, 17, 12.5, 9)]:
        c = ell(W, H, hx + dx, hy + dy, rx, ry)
        arc = c & ~sh(c, -2, -2) & head
        hl.put(arc, "snow2")
    # top tuft glints
    hl.put(head & ell(W, H, hx - 6, hy - 27, 7.5, 3.6), "snow0")
    hl.put(head & ell(W, H, hx - 9, hy - 28, 3.6, 1.8), "white")
    hl.put(head & ell(W, H, hx - 26, hy - 21, 4.2, 2.0), "white")
    lay.comp(hl)

    # ---- face plate (lighter "mask" of fur around the face)
    face = ell(W, H, hx, hy + 5.5, 25.5, 19.5) & head
    lay.put(dilate(face, False) & head & ~face, "snow2")
    lay.put(face, "snow0")
    lay.put(face & ~ell(W, H, hx - 3, hy + 2.5, 26, 19.5), "snow1")
    lay.put(face & ell(W, H, hx - 7, hy - 4, 15, 9), "white")
    # blush patches
    lay.soft(ell(W, H, hx - 24.5, hy + 15.0, 6.0, 3.6) & face, "blush", 185)
    lay.soft(ell(W, H, hx + 24.5, hy + 15.0, 6.0, 3.6) & face, "blush", 185)

    # ---- eyes
    ey = hy + 4.2
    for sgn in (-1, 1):
        ex = hx + sgn * 15.0
        if mode == "roar":
            rx_, ry_ = 6.3, 6.8
        elif mode in ("charge", "slam"):
            rx_, ry_ = 5.7, 5.3
        else:
            rx_, ry_ = 5.3, 5.9
        em = ell(W, H, ex, ey, rx_, ry_)
        eye = Lay(W, H)
        eye.put(dilate(em, False) & ~em, "n600")
        eye.put(em, "ice2")
        eye.put(em & ell(W, H, ex - 0.5, ey + 0.4, rx_ * 0.78, ry_ * 0.8), "ice1")
        eye.put(em & ell(W, H, ex - 0.2, ey + 0.7, rx_ * 0.44, ry_ * 0.52), "white" if mode == "roar" else "ice0")
        eye.put(em & ell(W, H, ex - 1.7, ey - 2.2, 1.45, 1.45), "white")
        if mode == "roar":
            # blazing outer glow pixels
            for a in range(8):
                ang = math.radians(a * 45.0)
                gx, gy = ex + math.cos(ang) * (rx_ + 2.2), ey + math.sin(ang) * (ry_ + 2.2)
                eye.put(ell(W, H, gx, gy, 1.0, 1.0), "ice1" if a % 2 == 0 else "ice2")
            eye.put(star(W, H, ex - 0.2, ey + 0.4, rx_ * 1.9) & ~ell(W, H, ex, ey, rx_ + 3.4, ry_ + 3.6) & ell(W, H, ex, ey, rx_ + 4.4, ry_ + 4.6), "ice1")
        elif mode == "charge":
            # grumpy half-lids
            rows = np.mgrid[0:H, 0:W][0]
            lid = em & (rows + 0.5 < ey - 1.0)
            eye.put(lid, "snow3")
            eye.put(dilate(em, False) & ~em & (rows + 0.5 < ey - 1.0), "ink")
            eye.put(em & (rows + 0.5 >= ey - 1.0) & (rows + 0.5 < ey - 0.2), "ink")
            eye.put(em & (rows + 0.5 >= ey - 1.2) & (rows + 0.5 < ey - 0.2) & ~ell(W, H, ex, ey + 2.0, 3.0, 2.0), "n500")
        elif mode == "slam":
            rows = np.mgrid[0:H, 0:W][0]
            eye.put(em & (rows + 0.5 < ey - 2.2), "n500")
        lay.comp(eye)

    # ---- brows (thick ink, grumpy)
    if mode == "roar":
        bl = tube(W, H, [(hx - 28.5, hy - 9.5), (hx - 21, hy - 13.0), (hx - 11.5, hy - 10.0)], [2.2, 2.5, 2.6])
        br_ = tube(W, H, [(hx + 28.5, hy - 9.5), (hx + 21, hy - 13.5), (hx + 11.5, hy - 10.0)], [2.2, 2.5, 2.6])
    elif mode in ("charge", "slam"):
        bl = tube(W, H, [(hx - 28.5, hy - 11.0), (hx - 19.5, hy - 6.0), (hx - 10.0, hy - 0.2)], [2.3, 2.8, 3.0])
        br_ = tube(W, H, [(hx + 28.5, hy - 11.0), (hx + 19.5, hy - 6.0), (hx + 10.0, hy - 0.2)], [2.3, 2.8, 3.0])
    else:
        bl = tube(W, H, [(hx - 28.0, hy - 11.0), (hx - 20.0, hy - 7.6), (hx - 11.0, hy - 3.2)], [2.2, 2.6, 2.8])
        br_ = tube(W, H, [(hx + 28.0, hy - 11.0), (hx + 20.0, hy - 7.6), (hx + 11.0, hy - 3.2)], [2.2, 2.6, 2.8])
    for bm in (bl, br_):
        lay.put(dilate(bm, False) & ~bm, "snow2")
        lay.put(bm, "ink")
        lay.put(sh(bm, 0, -2) & ~bm & ell(W, H, hx, hy - 4, 34, 16), "white")

    # ---- rosy heart-nose
    if mode == "roar":
        ny = hy + 9.0
    else:
        ny = hy + 12.8
    nose = (
        ell(W, H, hx - 3.1, ny - 1.6, 3.9, 3.8)
        | ell(W, H, hx + 3.1, ny - 1.6, 3.9, 3.8)
        | poly(W, H, [(hx - 6.6, ny - 0.2), (hx + 6.6, ny - 0.2), (hx, ny + 7.2)])
    ) & ell(W, H, hx, ny + 0.4, 7.6, 7.0)
    nl = Lay(W, H)
    nl.put(dilate(nose, False) & ~nose, "ink")
    nl.put(nose, "rosy1")
    nl.put(nose & ell(W, H, hx - 2.4, ny - 2.2, 3.4, 2.8), "rosy0")
    nl.put(nose & ell(W, H, hx - 3.4, ny - 2.8, 1.5, 1.0), "pink0")
    nl.put(nose & ~ell(W, H, hx - 1.2, ny - 1.6, 6.8, 6.4), "rosy2")
    nl.put(nose & ~ell(W, H, hx - 2.2, ny - 2.6, 6.6, 6.0) & ell(W, H, hx + 2, ny + 4, 6, 4), "rosy3")
    # nostrils
    nl.put(ell(W, H, hx - 2.2, ny + 2.0, 0.95, 0.85), "ink")
    nl.put(ell(W, H, hx + 2.2, ny + 2.0, 0.95, 0.85), "ink")
    nl.put(ell(W, H, hx - 2.2, ny + 1.6, 0.4, 0.4), "rosy1")
    nl.put(ell(W, H, hx + 2.2, ny + 1.6, 0.4, 0.4), "rosy1")
    lay.comp(nl)

    # ---- mouth
    my = ny + 9.0 if mode != "roar" else ny + 15.0
    ml = Lay(W, H)
    if mode == "roar":
        mouth = ell(W, H, hx, my - 1.0, 13.5, 10.0)
        ml.put(dilate(mouth, False) & ~mouth, "ink")
        ml.put(mouth, "n900")
        # tongue
        tongue = ell(W, H, hx, my + 5.0, 9.2, 5.2) & mouth
        ml.put(tongue, "rosy2")
        ml.put(tongue & ell(W, H, hx - 1.0, my + 4.0, 6.4, 3.4), "rosy1")
        ml.put(tongue & ell(W, H, hx - 2.2, my + 3.2, 2.8, 1.4), "rosy0")
        ml.put(pline(W, H, [(hx, my + 1.5), (hx, my + 8.0)], 1) & tongue, "rosy3")
        # top teeth row
        rows = np.mgrid[0:H, 0:W][0]
        teeth = mouth & (rows + 0.5 < my - 4.2) & (rows + 0.5 > my - 8.2)
        ml.put(teeth, "snow0")
        for tx in (-7.0, -2.4, 2.4, 7.0):
            ml.put(pline(W, H, [(hx + tx, my - 9), (hx + tx * 0.92, my - 3)], 1) & teeth, "snow2")
        # lower fangs poking up
        for sgn in (-1, 1):
            fang = poly(W, H, [(hx + sgn * 14.2, my + 3.0), (hx + sgn * 11.4, my - 4.2), (hx + sgn * 8.6, my + 1.6)])
            ml.put(dilate(fang, False) & ~fang, "ink")
            ml.put(fang, "snow0")
            ml.put(fang & ~sh(fang, 1, 1), "snow2")
        # mouth corner ink curls
        for sgn in (-1, 1):
            ml.put(pline(W, H, [(hx + sgn * 14.5, my + 3.5), (hx + sgn * 17.0, my + 1.2), (hx + sgn * 16.0, my - 2.0)], 2), "ink")
    elif mode == "charge":
        mouth = poly(
            W, H,
            [(hx - 12.5, my - 1.6), (hx - 6.5, my + 0.4), (hx, my - 0.6), (hx + 6.5, my + 0.4), (hx + 12.5, my - 1.6), (hx + 11.2, my + 4.6), (hx, my + 6.4), (hx - 11.2, my + 4.6)],
        )
        ml.put(dilate(mouth, False) & ~mouth, "ink")
        ml.put(mouth, "n900")
        rows = np.mgrid[0:H, 0:W][0]
        teeth = mouth & (rows + 0.5 > my + 0.2) & (rows + 0.5 < my + 3.6)
        ml.put(teeth, "snow0")
        ml.put(teeth & ~sh(mouth, 0, 1), "snow2")
        for tx in (-6.0, 0.0, 6.0):
            ml.put(pline(W, H, [(hx + tx, my), (hx + tx * 0.95, my + 5)], 1) & teeth, "n500")
    elif mode == "slam":
        mouth = poly(W, H, [(hx - 9.5, my - 2.4), (hx, my - 3.4), (hx + 9.5, my - 2.4), (hx + 8.0, my + 4.6), (hx, my + 6.6), (hx - 8.0, my + 4.6)])
        ml.put(dilate(mouth, False) & ~mouth, "ink")
        ml.put(mouth, "n900")
        rows = np.mgrid[0:H, 0:W][0]
        teeth = mouth & (rows + 0.5 > my - 2.4) & (rows + 0.5 < my + 0.8)
        ml.put(teeth, "snow0")
        for tx in (-4.0, 1.0, 5.4):
            ml.put(pline(W, H, [(hx + tx, my - 3), (hx + tx * 0.9, my + 2)], 1) & teeth, "snow2")
        tongue = ell(W, H, hx, my + 5.0, 6.0, 3.4) & mouth
        ml.put(tongue, "rosy2")
        ml.put(tongue & ell(W, H, hx - 1.0, my + 4.4, 4.0, 2.2), "rosy1")
    else:
        # grumpy wavy frown + two little underbite tusks (tusks added below)
        line = pline(W, H, [(hx - 10.0, my + 2.8), (hx - 5.0, my + 0.4), (hx, my + 1.2), (hx + 5.0, my + 0.4), (hx + 10.0, my + 2.8)], 2)
        ml.put(dilate(line, False) & ~line, "snow2")
        ml.put(line, "ink")
        # lower lip highlight under the frown
        ml.put(pline(W, H, [(hx - 5.4, my + 4.6), (hx, my + 5.2), (hx + 5.4, my + 4.6)], 1), "snow0")
    lay.comp(ml)

    # idle / slam tusks poking up outside the mouth corners
    if mode in ("idle", "slam"):
        for sgn in (-1, 1):
            fang = poly(W, H, [(hx + sgn * 14.6, my + 4.6), (hx + sgn * 12.4, my - 3.4), (hx + sgn * 9.6, my + 3.6)])
            fl = Lay(W, H)
            fl.put(dilate(fang, False) & ~fang, "ink")
            fl.put(fang, "snow0")
            fl.put(fang & ~sh(fang, 1, 1), "snow2")
            lay.comp(fl)


def _stamp_snowflake(lay, cx, cy, r, clip=None):
    """Crisp 6-armed ice-blue snowflake marking with a soft snow2 halo."""
    W, H = 188, 184
    region = np.ones((H, W), bool) if clip is None else clip
    sf = snowflake_mask(W, H, cx, cy, r) & region
    lay.put(dilate(sf, False) & region & ~sf, "snow2")
    lay.put(sf, "ice3")
    lay.put(sf & ell(W, H, cx - 0.18 * r, cy - 0.18 * r, r * 1.0, r * 1.0), "ice2")
    lay.put(sf & ell(W, H, cx - 0.22 * r, cy - 0.24 * r, r * 0.62, r * 0.62), "ice1")
    lay.put(ell(W, H, cx, cy, max(1.0, r * 0.24), max(1.0, r * 0.24)) & sf, "white")


def _boss_arm(lay, pts, rs, clumps, fx, fy, frx, fry, flake=None, pads=True, knuckle_top=True, grooves=True, lit_glint=True):
    """Massive shaggy arm + knuckle fist. clumps = list of (cx, cy, rx, ry) fur balls."""
    W, H = 188, 184
    m = tube(W, H, pts, rs, samples=150)
    for c in clumps:
        m |= ell(W, H, *c)
    ys, xs = np.where(m)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    lay.put(dilate(m, False) & ~m, "ink")
    _paint_round(lay, m, x0, y0, x1, y1, glint=False)
    for (cx_, cy_, rx_, ry_) in clumps:
        c = ell(W, H, cx_, cy_, rx_, ry_)
        arc = c & ~sh(c, -2, -2) & m
        lay.put(arc, "snow2")
        if cy_ < fy - 10:
            hi_arc = c & ~sh(c, 2, 2) & m
            lay.put(hi_arc & ~arc & ~dilate(arc, False), "snow0")
    # arm fur ticks
    ax, ay = pts[1][0], pts[1][1]
    for ddx, ddy in [(-6, -10), (5, 6), (-2, 16), (10, -4)]:
        tx, ty = ax + ddx, ay + ddy
        tick = pline(W, H, [(tx - 3, ty - 2), (tx, ty + 1), (tx + 3, ty - 2)], 1) & m
        lay.put(tick, "snow2")
    # snowflake marking on the upper arm
    if flake is not None:
        sx, sy, sr = flake
        _stamp_snowflake(lay, sx, sy, sr, clip=m)
    # fist
    fm = ell(W, H, fx, fy, frx, fry)
    if knuckle_top:
        km = [
            ell(W, H, fx - frx * 0.60, fy - fry * 0.58, 7.6, 7.2),
            ell(W, H, fx, fy - fry * 0.80, 8.2, 7.6),
            ell(W, H, fx + frx * 0.60, fy - fry * 0.58, 7.6, 7.2),
        ]
        for k in km:
            fm |= k
    fl = Lay(W, H)
    fl.put(dilate(fm, False) & ~fm, "ink")
    _paint_round(fl, fm, fx - frx - 2, fy - fry - 8, fx + frx + 2, fy + fry + 2, glint=False)
    # knuckle bumps highlight
    if knuckle_top:
        for kx, ky, kr in [(fx - frx * 0.60, fy - fry * 0.60, 6.0), (fx, fy - fry * 0.84, 6.4), (fx + frx * 0.60, fy - fry * 0.60, 6.0)]:
            kc = ell(W, H, kx, ky, kr + 2.2, kr + 2.0)
            fl.put(fm & kc & ~ell(W, H, kx - 1.6, ky - 1.6, kr + 2.2, kr + 2.0), "snow2")
            fl.put(fm & kc & ell(W, H, kx - 1.4, ky - 1.6, kr * 0.86, kr * 0.8), "snow0")
            if lit_glint:
                fl.put(fm & ell(W, H, kx - 2.2, ky - 2.4, kr * 0.3, kr * 0.26), "white")
    if grooves:
        rows = np.mgrid[0:H, 0:W][0]
        for gx in (fx - frx * 0.30, fx + frx * 0.30):
            g = pline(W, H, [(gx, fy + fry * 0.25), (gx + (1.2 if gx > fx else -1.2) * 0, fy + fry * 0.82), (gx, fy + fry * 0.98)], 2) & fm
            fl.put(g, "snow3")
            fl.put(sh(g, -2, 0) & fm & ~g, "snow0")
    if pads:
        for px_, py_, prx, pry in [(fx - frx * 0.62, fy - fry * 0.56, 4.6, 3.9), (fx, fy - fry * 0.80, 5.0, 4.2), (fx + frx * 0.62, fy - fry * 0.56, 4.6, 3.9)]:
            pm = ell(W, H, px_, py_, prx, pry)
            fl.put(dilate(pm, False) & ~pm, "snow3")
            fl.put(pm, "vio1")
            fl.put(pm & ell(W, H, px_ - 0.8, py_ - 0.9, prx * 0.9, pry * 0.86), "vio0")
            fl.put(pm & ~ell(W, H, px_ - 0.7, py_ - 1.0, prx * 0.92, pry * 0.88), "vio2")
            fl.put(ell(W, H, px_ - prx * 0.34, py_ - pry * 0.36, prx * 0.3, pry * 0.28) & pm, "white")
    lay.comp(fl)


def _boss_speed_fx(lay, kind):
    """Charge speed lines / frost trail (drawn behind the charging boss)."""
    W, H = 188, 184
    fx = Lay(W, H)
    lines = [
        (2, 52, 34, 52, "ice1", 2), (6, 68, 46, 68, "snow0", 1), (2, 86, 30, 86, "ice2", 2),
        (8, 104, 40, 104, "ice1", 1), (2, 120, 28, 120, "ice1", 2), (10, 136, 44, 136, "snow0", 1),
        (4, 150, 34, 150, "teal1", 2), (14, 160, 48, 160, "ice2", 2), (8, 40, 28, 40, "snow2", 1),
    ]
    for x0, y0, x1, y1, c, wd in lines:
        ln = pline(W, H, [(x0, y0), (x1, y1)], wd)
        fx.put(ln, c)
    for cx_, cy_, r_ in [(20, 60, 4.0), (36, 94, 3.4), (16, 128, 4.2), (42, 146, 3.6), (30, 76, 2.4), (12, 161, 2.8), (38, 34, 2.8)]:
        fx.put(ell(W, H, cx_, cy_, r_, r_ * 0.8), "snow1")
        fx.put(ell(W, H, cx_ - r_ * 0.2, cy_ - r_ * 0.25, r_ * 0.55, r_ * 0.45), "snow0")
    for sx, sy, r in [(48, 60, 2.4), (54, 112, 2.0), (26, 42, 2.0), (46, 164, 2.0)]:
        sm = star(W, H, sx, sy, r)
        fx.put(sm, "ice1")
        fx.put(star(W, H, sx, sy, r * 0.45), "white")
    lay.comp(fx)


def _boss_shards(lay, spots):
    W, H = 188, 184
    sl = Lay(W, H)
    for (cx_, cy_, ang, ln, wd) in spots:
        a = math.radians(ang)
        ux, uy = math.cos(a), math.sin(a)
        px, py = -uy, ux
        tip = (cx_ + ux * ln, cy_ + uy * ln)
        b1 = (cx_ - ux * ln * 0.25 + px * wd, cy_ - uy * ln * 0.25 + py * wd)
        b2 = (cx_ - ux * ln * 0.25 - px * wd, cy_ - uy * ln * 0.25 - py * wd)
        midb = (cx_ - ux * ln * 0.05, cy_ - uy * ln * 0.05)
        m = poly(W, H, [tip, b1, midb, b2])
        sl.put(dilate(m, True) & ~m, "ink")
        sl.put(m, "ice3")
        litside = poly(W, H, [tip, b1, midb])
        sl.put(m & litside, "ice2")
        sl.put(m & poly(W, H, [tip, (cx_ * 0.45 + tip[0] * 0.55 + px * wd * 0.4, cy_ * 0.45 + tip[1] * 0.55 + py * wd * 0.4), midb]), "ice1")
        sl.put(m & poly(W, H, [tip, (cx_ * 0.25 + tip[0] * 0.75 + px * wd * 0.15, cy_ * 0.25 + tip[1] * 0.75 + py * wd * 0.15), (midb[0] + px * wd * 0.2, midb[1] + py * wd * 0.2)]), "ice0")
        sl.put(m & ~litside, "ice4")
    lay.comp(sl)


def _boss_breath(lay, hx, hy):
    """Roaring frost burst fanning out from the open mouth toward the right."""
    W, H = 188, 184
    fx = Lay(W, H)
    blobs = [(hx + 22, hy + 21, 7.0, 7.0), (hx + 30, hy + 19, 9.0, 9.0), (hx + 39, hy + 23, 11.0, 11.0), (hx + 50, hy + 18, 12.0, 12.0), (hx + 61, hy + 25, 13.0, 13.0), (hx + 73, hy + 20, 12.5, 12.0), (hx + 81, hy + 26, 8.5, 9.5)]
    # shard spikes pointing outward in the jet
    spikes = [
        poly(W, H, [(hx + 44, hy + 12), (hx + 63, hy + 2), (hx + 59, hy + 16)]),
        poly(W, H, [(hx + 59, hy + 10), (hx + 82, hy + 3), (hx + 76, hy + 18)]),
        poly(W, H, [(hx + 55, hy + 34), (hx + 81, hy + 44), (hx + 67, hy + 28)]),
        poly(W, H, [(hx + 35, hy + 30), (hx + 50, hy + 44), (hx + 50, hy + 28)]),
        poly(W, H, [(hx + 72, hy + 32), (hx + 87, hy + 38), (hx + 80, hy + 24)]),
    ]
    m = np.zeros((H, W), bool)
    for b in blobs:
        m |= ell(W, H, *b)
    for s in spikes:
        m |= s
    # keep inside canvas right margin
    m &= np.mgrid[0:H, 0:W][1] < 185
    fx.put(dilate(m, True) & ~m, "ink")
    fx.put(m, "ice3")
    # lighter interior
    inner = np.zeros((H, W), bool)
    for (cx_, cy_, rx_, ry_) in blobs:
        inner |= ell(W, H, cx_ - 1.0, cy_ - 1.4, rx_ * 0.82, ry_ * 0.82)
    fx.put(m & inner, "ice2")
    inner2 = np.zeros((H, W), bool)
    for (cx_, cy_, rx_, ry_) in blobs:
        inner2 |= ell(W, H, cx_ - 1.2, cy_ - 1.8, rx_ * 0.6, ry_ * 0.6)
    fx.put(m & inner2, "ice1")
    inner3 = np.zeros((H, W), bool)
    for (cx_, cy_, rx_, ry_) in blobs:
        inner3 |= ell(W, H, cx_ - 1.4, cy_ - 2.0, rx_ * 0.36, ry_ * 0.36)
    fx.put(m & inner3, "ice0")
    inner4 = np.zeros((H, W), bool)
    for (cx_, cy_, rx_, ry_) in blobs[:5]:
        inner4 |= ell(W, H, cx_ - 1.6, cy_ - 2.2, rx_ * 0.2, ry_ * 0.2)
    fx.put(m & inner4, "white")
    # snow streaks + swirl arcs inside the burst
    for (x0, y0, x1, y1) in [(hx + 26, hy + 19, hx + 42, hy + 15), (hx + 40, hy + 27, hx + 62, hy + 30), (hx + 55, hy + 14, hx + 76, hy + 12), (hx + 72, hy + 24, hx + 90, hy + 22)]:
        fx.put(pline(W, H, [(x0, y0), (x1, y1)], 2) & m & (m & inner2), "white")
    # crisp faceted sparkles biting into the cloud edge
    for (ax, ay) in [(hx + 30, hy + 10), (hx + 52, hy + 4), (hx + 82, hy + 20), (hx + 62, hy + 38), (hx + 42, hy + 38), (hx + 90, hy + 34)]:
        fx.put(ell(W, H, ax, ay, 2.2, 2.2), "ice0")
        fx.put(ell(W, H, ax - 0.4, ay - 0.4, 1.1, 1.1), "white")
    lay.comp(fx)


def build_boss(pose: str) -> Lay:
    W, H = 188, 184
    out = Lay(W, H)
    br = 1.0 if pose == "idle1" else 0.0

    # ------------------------------------------------------------------ charge
    if pose == "charge":
        _boss_speed_fx(out, "charge")
        k, ypivot = 0.165, 168.0
        core = Lay(W, H)
        hx, hy = 94.0, 50.0
        _boss_horns_crown(core, hx, hy)
        body, cs = _boss_torso(core, 94.0, 110.0, 44.0, 48.0)
        _boss_belly(core, 94.0, 118.0, 27.0, 29.0, body)
        _stamp_snowflake(core, 126.0, 136.0, 5.6, clip=body)
        _boss_head(core, hx, hy, "charge")
        out.comp(shear_rows(core.a, k, ypivot))

        # running legs: front foot planted under the lean, back foot kicked out behind
        for cx_, cy_, rx_, ry_ in [(60, 156.0, 11.0, 8.0), (124, 158.0, 12.0, 10.5), (43.0, 162.0, 15.5, 4.9), (124, 163.4, 16.5, 4.9)]:
            m = ell(W, H, cx_, cy_, rx_, ry_)
            ll = Lay(W, H)
            ll.put(dilate(m, False) & ~m, "ink")
            _paint_round(ll, m, cx_ - rx_, cy_ - ry_, cx_ + rx_, cy_ + ry_)
            if ry_ < 6:
                for tx in (-6.0, 0.0, 6.0):
                    ll.put(m & pline(W, H, [(cx_ + tx, cy_ + 0.4), (cx_ + tx, cy_ + 4.4)], 2) & (np.mgrid[0:H, 0:W][0] > cy_), "snow3")
            out.comp(ll)

        # both heavy fists trailing behind the body
        _boss_arm(
            out,
            [(60, 88), (46, 102), (34, 114)], [15.0, 14.0, 15.0],
            [(60, 82, 13.0, 12.0), (44, 96, 10.5, 11.0), (30, 108, 11.0, 11.5)],
            27.0, 126.0, 19.5, 16.5, flake=(41.0, 99.0, 7.0), pads=False, knuckle_top=True, grooves=True, lit_glint=True,
        )
        _boss_arm(
            out,
            [(76, 106), (62, 122), (54, 132)], [15.5, 14.5, 15.0],
            [(79, 112, 11.5, 12.0), (64, 124, 11.0, 11.0), (48, 134, 10.5, 10.0)],
            48.0, 143.0, 19.5, 15.0, flake=(66.0, 125.0, 6.8), pads=False, knuckle_top=True, grooves=True, lit_glint=True,
        )
        finish(out)
        return out

    # ------------------------------------------------------------------ core (horns, legs, torso, head)
    if pose in ("idle0", "idle1"):
        hx, hy = 94.0, 50.0 - 2.2 * br
        tcx, tcy, trx, try_ = 94.0, 110.0 - 1.0 * br, 44.0 + 1.2 * br, 48.0 + 2.0 * br
    elif pose == "roar":
        hx, hy = 94.0, 46.0
        tcx, tcy, trx, try_ = 94.0, 110.0, 44.0, 48.5
    else:  # slam
        hx, hy = 94.0, 43.0
        tcx, tcy, trx, try_ = 94.0, 108.5, 43.0, 49.0

    core = Lay(W, H)
    _boss_horns_crown(core, hx, hy)
    _boss_legs(core, pose)
    body, cs = _boss_torso(core, tcx, tcy, trx, try_, br=br)
    bcy = tcy + 8.0 - 0.4 * br
    _boss_belly(core, tcx, bcy, 27.0 + 1.2 * br, 29.0 + 1.2 * br, body)
    # snowflake fur markings on the hips + one on the belly
    _stamp_snowflake(core, tcx - 33.0, tcy + 24.0, 6.0, clip=body)
    _stamp_snowflake(core, tcx + 33.0, tcy + 13.0, 5.6, clip=body)
    _stamp_snowflake(core, tcx + 13.5, bcy - 1.0, 5.6, clip=body)
    _boss_head(core, hx, hy, pose if pose in ("roar", "slam") else "idle")
    out.comp(core)

    # ------------------------------------------------------------------ arms + FX per pose
    if pose in ("idle0", "idle1"):
        lift = 2.0 * br
        # left arm (fist planted on the ground)
        _boss_arm(
            out,
            [(56, 86 - lift), (38, 110 - lift * 0.5), (30, 136)], [15.5, 14.5, 16.5],
            [(55, 82 - lift, 13.0, 12.0), (40, 98 - lift * 0.6, 10.5, 12.0), (25, 120, 11.0, 12.0), (43, 124, 10.5, 11.0), (24, 140, 11.5, 10.0)],
            30.0, 150.0, 22.0, 18.5, flake=(42.0, 113.0, 7.4), pads=True,
        )
        # right arm
        _boss_arm(
            out,
            [(132, 86 - lift), (150, 110 - lift * 0.5), (158, 136)], [15.5, 14.5, 16.5],
            [(133, 82 - lift, 13.0, 12.0), (148, 98 - lift * 0.6, 10.5, 12.0), (163, 120, 11.0, 12.0), (145, 124, 10.5, 11.0), (164, 140, 11.5, 10.0)],
            158.0, 150.0, 22.0, 18.5, flake=(146.0, 113.0, 7.4), pads=True,
        )

    elif pose == "roar":
        # arms flung out to the sides, fists in the air
        _boss_arm(
            out,
            [(62, 86), (44, 92), (30, 102)], [16.5, 14.5, 15.5],
            [(62, 80, 13.5, 12.5), (44, 86, 11.5, 12.0), (28, 94, 11.0, 11.5), (42, 106, 10.5, 11.0)],
            22.0, 114.0, 19.0, 18.0, flake=(45.0, 88.0, 6.8), pads=True, knuckle_top=True, grooves=True,
        )
        _boss_arm(
            out,
            [(126, 86), (144, 92), (158, 102)], [16.5, 14.5, 15.5],
            [(126, 80, 13.5, 12.5), (144, 86, 11.5, 12.0), (160, 94, 11.0, 11.5), (146, 106, 10.5, 11.0)],
            166.0, 114.0, 19.0, 18.0, flake=(143.0, 88.0, 6.8), pads=True, knuckle_top=True, grooves=True,
        )
        _boss_breath(out, hx, hy)
        # roar arcs on the left (sound waves)
        arcs = Lay(W, H)
        rows = np.mgrid[0:H, 0:W][0] + 0.5
        for r_ in (31.0, 38.0, 45.0):
            arc = ring(ell(W, H, 72.0, hy + 3.0, r_, r_ - 2.0), False)
            arc &= (np.mgrid[0:H, 0:W][1] + 0.5 < 47.0) & (np.abs(rows - (hy + 3.0)) < 15.0)
            arcs.put(dilate(arc, False) & ~arc, "ice3")
            arcs.put(arc, "ice1")
            arcs.put(arc & ell(W, H, 72.0, hy + 1.0, r_, r_ - 2.0) & ~ell(W, H, 72.0, hy + 5.0, r_, r_ - 2.0), "white")
        out.comp(arcs)

    else:  # slam
        # both arms raised high, fists overhead
        _boss_arm(
            out,
            [(64, 80), (48, 66), (34, 54)], [16.0, 15.0, 15.5],
            [(64, 74, 14.0, 13.0), (50, 62, 11.5, 11.5), (36, 56, 11.5, 11.0), (52, 78, 10.5, 11.0)],
            26.0, 32.0, 18.5, 17.0, flake=(50.0, 66.0, 6.4), pads=True, knuckle_top=True, grooves=True,
        )
        _boss_arm(
            out,
            [(124, 80), (140, 66), (154, 54)], [16.0, 15.0, 15.5],
            [(124, 74, 14.0, 13.0), (138, 62, 11.5, 11.5), (152, 56, 11.5, 11.0), (136, 78, 10.5, 11.0)],
            162.0, 32.0, 18.5, 17.0, flake=(138.0, 66.0, 6.4), pads=True, knuckle_top=True, grooves=True,
        )
        # impact ticks bursting above the raised fists
        fx = Lay(W, H)
        for (x0, y0, x1, y1) in [
            (13, 10, 6, 4.4), (26, 8, 26, 3.2), (39, 10, 46, 4.4),
            (149, 10, 142, 4.4), (162, 8, 162, 3.2), (175, 10, 182, 4.4),
        ]:
            am = pline(W, H, [(x0, y0), (x1, y1)], 2)
            fx.put(am, "ice1")
            fx.put(pline(W, H, [(x0, y0), (x1, y1)], 1), "white")
        out.comp(fx)
        _boss_shards(
            out,
            [
                (13.0, 163.0, 250.0, 19.0, 5.8), (26.0, 162.0, 228.0, 12.0, 4.0), (10.0, 148.0, 285.0, 13.0, 4.2),
                (175.0, 163.0, 290.0, 19.0, 5.8), (162.0, 162.0, 312.0, 12.0, 4.0), (178.0, 148.0, 255.0, 13.0, 4.2),
                (108.0, 163.0, 335.0, 10.0, 3.2), (80.0, 163.0, 205.0, 10.0, 3.2),
            ],
        )
        # snow puffs kicked up along the ground
        pf = Lay(W, H)
        for cx_, cy_, r_ in [(24, 158, 4.0), (38, 160, 3.0), (164, 158, 4.0), (150, 160, 3.0), (56, 166, 2.5), (132, 166, 2.5)]:
            pm = ell(W, H, cx_, cy_, r_, r_ * 0.8)
            pf.put(dilate(pm, False) & ~pm, "ink2")
            pf.put(pm, "snow1")
            pf.put(pm & ell(W, H, cx_ - 0.8, cy_ - 0.9, r_ * 0.9, r_ * 0.8), "snow0")
        out.comp(pf)

    finish(out)
    return out


# --------------------------------------------------------------------------- #
# Sprite manifest table (mirrors groups enemy / boss / projectile)
# --------------------------------------------------------------------------- #

SPECS = [
    # (key, relpath, w, h, anchor_x, anchor_y, group, builder)
    ("flea_0", "enemies/flea_0.png", 40, 36, 0.5, 0.9, "enemy", lambda: build_flea(0)),
    ("flea_1", "enemies/flea_1.png", 40, 36, 0.5, 0.9, "enemy", lambda: build_flea(1)),
    ("thief_0", "enemies/thief_0.png", 56, 60, 0.5, 0.93, "enemy", lambda: draw_thief_run(0)),
    ("thief_1", "enemies/thief_1.png", 56, 60, 0.5, 0.93, "enemy", lambda: draw_thief_run(1)),
    ("thief_grab_0", "enemies/thief_grab_0.png", 56, 60, 0.5, 0.93, "enemy", lambda: draw_thief_grab(0)),
    ("thief_grab_1", "enemies/thief_grab_1.png", 56, 60, 0.5, 0.93, "enemy", lambda: draw_thief_grab(1)),
    ("shaman_0", "enemies/shaman_0.png", 72, 92, 0.5, 0.93, "enemy", lambda: build_shaman("idle0")),
    ("shaman_1", "enemies/shaman_1.png", 72, 92, 0.5, 0.93, "enemy", lambda: build_shaman("idle1")),
    ("shaman_cast", "enemies/shaman_cast.png", 72, 92, 0.5, 0.93, "enemy", lambda: build_shaman("cast")),
    ("mote_0", "enemies/mote_0.png", 32, 32, 0.5, 0.5, "enemy", lambda: build_mote(0)),
    ("mote_1", "enemies/mote_1.png", 32, 32, 0.5, 0.5, "enemy", lambda: build_mote(1)),
    ("boss_0", "boss/boss_0.png", 188, 184, 0.5, 0.92, "boss", lambda: build_boss("idle0")),
    ("boss_1", "boss/boss_1.png", 188, 184, 0.5, 0.92, "boss", lambda: build_boss("idle1")),
    ("boss_roar", "boss/boss_roar.png", 188, 184, 0.5, 0.92, "boss", lambda: build_boss("roar")),
    ("boss_charge", "boss/boss_charge.png", 188, 184, 0.5, 0.92, "boss", lambda: build_boss("charge")),
    ("boss_slam", "boss/boss_slam.png", 188, 184, 0.5, 0.92, "boss", lambda: build_boss("slam")),
    ("proj_snowball", "projectiles/proj_snowball.png", 22, 22, 0.5, 0.5, "projectile", build_proj_snowball),
    ("proj_icicle", "projectiles/proj_icicle.png", 38, 12, 0.5, 0.5, "projectile", build_proj_icicle),
    ("proj_shard", "projectiles/proj_shard.png", 30, 10, 0.5, 0.5, "projectile", build_proj_shard),
    ("proj_slush", "projectiles/proj_slush.png", 18, 18, 0.5, 0.5, "projectile", build_proj_slush),
    ("proj_fish", "projectiles/proj_fish.png", 52, 30, 0.5, 0.5, "projectile", build_proj_fish),
    ("proj_frostball", "projectiles/proj_frostball.png", 32, 32, 0.5, 0.5, "projectile", build_proj_frostball),
]


def repo_root():
    return os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def build_all():
    """Build every sprite; returns {key: Lay}."""
    return {spec[0]: spec[7]() for spec in SPECS}


def write_sprites(root, built=None):
    built = built or build_all()
    out_root = os.path.join(root, "public", "sprites")
    written = 0
    for key, rel, w, h, ax, ay, grp, _fn in SPECS:
        lay = built[key]
        if (lay.w, lay.h) != (w, h):
            raise RuntimeError(f"{key}: built {lay.w}x{lay.h}, manifest says {w}x{h}")
        path = os.path.join(out_root, rel.replace("/", os.sep))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        to_image(lay).save(path, "PNG", optimize=True)
        written += 1
    return written


def read_manifest_groups(root):
    """Parse enemy / boss / projectile entries straight out of assetManifest.ts."""
    path = os.path.join(root, "src", "render", "assetManifest.ts")
    text = open(path, encoding="utf-8").read()
    pat = re.compile(
        r'spec\(\s*"(enemy|boss|projectile)"\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)'
    )
    found = []
    for m in pat.finditer(text):
        grp, key, rel, w, h, ax, ay = m.groups()
        found.append((key, rel, int(w), int(h), float(ax), float(ay), grp))
    return found


def verify(root, verbose=True):
    """Verify our SPECS table against assetManifest.ts and on-disk PNGs."""
    ok = True
    problems = []
    manifest = read_manifest_groups(root)
    ours = [(s[0], s[1], s[2], s[3], s[4], s[5], s[6]) for s in SPECS]

    def norm(rows):
        return sorted((k, p, w, h, round(ax, 4), round(ay, 4), g) for k, p, w, h, ax, ay, g in rows)

    if norm(manifest) != norm(ours):
        ok = False
        mk, ok_ = {r[0]: r for r in manifest}, {r[0]: r for r in ours}
        for k in sorted(set(mk) | set(ok_)):
            if mk.get(k) != ok_.get(k):
                problems.append(f"manifest mismatch {k}: manifest={mk.get(k)} ours={ok_.get(k)}")

    out_root = os.path.join(root, "public", "sprites")
    for key, rel, w, h, ax, ay, grp in ours:
        path = os.path.join(out_root, rel.replace("/", os.sep))
        if not os.path.isfile(path):
            ok = False
            problems.append(f"missing file: {rel}")
            continue
        im = Image.open(path)
        if im.mode != "RGBA":
            ok = False
            problems.append(f"{key}: mode {im.mode} != RGBA")
        if im.size != (w, h):
            ok = False
            problems.append(f"{key}: size {im.size} != {(w, h)}")
        arr = np.array(im.convert("RGBA"))
        a = arr[..., 3]
        if a[0, 0] != 0 or a[0, -1] != 0 or a[-1, 0] != 0 or a[-1, -1] != 0:
            ok = False
            problems.append(f"{key}: corner pixels are not transparent")
        ys, xs = np.where(a > 0)
        if len(xs) == 0:
            ok = False
            problems.append(f"{key}: image is empty")
            continue
        if verbose:
            n_opaque = int((a == 255).sum())
            n_soft = int(((a > 0) & (a < 255)).sum())
            print(
                f"  OK {key:15s} {w:3d}x{h:<3d} anchor=({ax:.2f},{ay:.2f}) {grp:10s} {rel:34s} "
                f"opaque={n_opaque:5d} soft={n_soft:4d} bbox=({xs.min()},{ys.min()})-({xs.max()},{ys.max()})"
            )
    if verbose:
        print(f"Manifest entries in enemy/boss/projectile groups: {len(manifest)}; generated specs: {len(ours)}")
    if problems:
        print("VERIFY FAILED:")
        for p in problems:
            print("  -", p)
    else:
        print(f"VERIFY OK: {len(ours)} files, exact dimensions, RGBA, transparent corners, manifest table matches.")
    return ok


def load_sprite(root, rel):
    return Image.open(os.path.join(root, "public", "sprites", rel.replace("/", os.sep))).convert("RGBA")


_FONT_CACHE = {}


def _font(size, family="mono"):
    key = (size, family)
    if key in _FONT_CACHE:
        return _FONT_CACHE[key]
    cands = ["segoeuib.ttf", "arialbd.ttf", "bahnschrift.ttf"] if family == "sans" else ["CascadiaMono.ttf", "consola.ttf", "cour.ttf"]
    win = os.environ.get("WINDIR", r"C:\Windows")
    f = None
    for name in cands:
        p = os.path.join(win, "Fonts", name)
        if os.path.isfile(p):
            try:
                f = ImageFont.truetype(p, size)
                break
            except Exception:
                f = None
    if f is None:
        try:
            f = ImageFont.load_default(size=size)
        except Exception:
            f = ImageFont.load_default()
    _FONT_CACHE[key] = f
    return f


def _text(draw, xy, s, size, fill, anchor="la", family="mono"):
    draw.text(xy, s, font=_font(size, family), fill=fill, anchor=anchor)


def _card(base, x, y, w, h, border=(29, 42, 92, 255), fill=(15, 25, 64, 255)):
    d = ImageDraw.Draw(base)
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=fill, outline=border)


def _anchor_mark(base, cx, cy, color=(75, 224, 192, 150)):
    d = ImageDraw.Draw(base, "RGBA")
    d.line([(cx - 5, cy), (cx - 1, cy)], fill=color)
    d.line([(cx + 1, cy), (cx + 5, cy)], fill=color)
    d.line([(cx, cy - 5), (cx, cy - 1)], fill=color)
    d.line([(cx, cy + 1), (cx, cy + 5)], fill=color)


def build_contact_sheet(root, built=None):
    """Compose tools/art/preview/enemies_contact.png (all frames + projectiles, 2x nearest)."""
    built = built or build_all()
    by_key = {s[0]: s for s in SPECS}
    W = 1440
    M = 36

    # ---------- pre-compute layout heights
    title_h = 104
    sec_h = 40
    env_cards_h = 30 + 184 + 60            # card pad + sprite (shaman 92*2=184) + label
    proj_cards_h = 28 + 64 + 46            # tallest projectile at 2x is 64 + 1x strip + label
    boss_cards_h = 28 + 368 + 50
    boss_h = 2 * boss_cards_h + 14
    sheet_h = title_h + sec_h + env_cards_h + 18 + sec_h + proj_cards_h + 22 + sec_h + boss_h + 58

    # ---------- background: blue-hour night with soft aurora glow + deterministic stars
    yy = np.linspace(0.0, 1.0, sheet_h)[:, None]
    top = np.array(rgb("#0a1030"), dtype=float)
    bot = np.array(rgb("#0c1438"), dtype=float)
    grad = top[None, :] * (1 - yy) + bot[None, :] * yy
    arr = np.repeat(grad[:, None, :], W, axis=1)
    xx = np.arange(W)[None, :]
    yyn = np.arange(sheet_h)[:, None]
    ribbon1 = np.exp(-((yyn - (58 + 16 * np.sin(xx / 180.0))) ** 2) / (2 * 26.0 ** 2))
    ribbon2 = np.exp(-((yyn - (36 + 12 * np.sin(xx / 140.0 + 1.7))) ** 2) / (2 * 18.0 ** 2))
    dither = np.array([[1, 0, 1, 0], [0, 1, 0, 1], [1, 0, 1, 0], [0, 1, 0, 1]])[(np.arange(sheet_h)[:, None] % 4), (np.arange(W)[None, :] % 4)]
    a1 = np.clip(ribbon1 * 0.22, 0, 1) * dither
    a2 = np.clip(ribbon2 * 0.18, 0, 1) * (1 - dither)
    arr = arr * (1 - a1[..., None]) + np.array(rgb("#22a99e")) * a1[..., None]
    arr = arr * (1 - a2[..., None]) + np.array(rgb("#7749e2")) * a2[..., None]
    base = Image.fromarray(np.clip(np.rint(arr), 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    dr = ImageDraw.Draw(base)
    rng = np.random.RandomState(20261229)
    for _ in range(150):
        sx, sy = int(rng.randint(4, W - 4)), int(rng.randint(title_h, sheet_h - 48))
        b = int(rng.randint(50, 120))
        dr.point((sx, sy), fill=(b + 30, b + 50, b + 90, 255))
    for _ in range(16):
        sx, sy = int(rng.randint(10, W - 10)), int(rng.randint(title_h + 10, sheet_h - 56))
        dr.line([(sx - 1, sy), (sx + 1, sy)], fill=(120, 150, 210, 255))
        dr.line([(sx, sy - 1), (sx, sy + 1)], fill=(120, 150, 210, 255))

    # ---------- header
    _text(dr, (M, 20), "ICICLE BREAK", 32, rgb("#eaf3ff"), family="sans")
    _text(dr, (M + 252, 30), "ENEMIES  ·  BIG FROST  ·  PROJECTILES", 21, rgb("#7fd8ff"), family="sans")
    _text(dr, (M, 64), "Blue-hour aurora pixel art  —  native-resolution RGBA frames, anchor-checked, 2× nearest preview", 14, rgb("#8ea6dc"))
    chips = ["ink", "n600", "snow1", "snow0", "ice2", "teal1", "vio2", "pink1", "fire2", "fire1", "rosy1"]
    cx0 = W - M - len(chips) * 22 + 6
    for i, name in enumerate(chips):
        c = rgb(PAL[name])
        dr.rectangle([cx0 + i * 22, 28, cx0 + i * 22 + 15, 43], fill=c + (255,), outline=(6, 10, 28, 255))
    _text(dr, (W - M, 50), "ink · night · snow · ice · aurora · fire", 12, rgb("#8ea6dc"), anchor="ra")
    dr.line([(M, title_h - 8), (W - M, title_h - 8)], fill=rgb("#27356b"), width=2)

    y = title_h

    def section(title, caption, y0):
        dr.rectangle([M, y0 + 10, M + 6, y0 + 26], fill=rgb("#4be0c0"))
        _text(dr, (M + 16, y0 + 5), title, 19, rgb("#eaf3ff"), family="sans")
        _text(dr, (W - M, y0 + 11), caption, 13, rgb("#8ea6dc"), anchor="ra")

    # ---------- ENEMIES (2x)
    section("ENEMIES", "2× nearest  ·  cyan cross = anchor pivot", y)
    y += sec_h
    row1 = ["flea_0", "flea_1", "thief_0", "thief_1", "thief_grab_0", "thief_grab_1", "shaman_0", "shaman_1", "shaman_cast", "mote_0", "mote_1"]
    scale = 2
    widths = [by_key[k][2] * scale for k in row1]
    gap = (W - 2 * M - sum(widths)) / (len(row1) - 1)
    x = float(M)
    for k in row1:
        key, rel, w, h, ax, ay, grp, _ = by_key[k]
        cw, ch = w * scale, h * scale
        px, py = int(round(x)), y
        _card(base, px - 8, py, cw + 16, env_cards_h - 8)
        _anchor_mark(base, px + int(round(ax * cw)), py + int(round(ay * ch)))
        spr = load_sprite(root, rel).resize((cw, ch), Image.NEAREST)
        base.alpha_composite(spr, (px, py))
        _text(dr, (px + cw // 2, py + ch + 5), key, 14, rgb("#eaf3ff"), anchor="ma")
        _text(dr, (px + cw // 2, py + ch + 23), f"{w}×{h}", 11, rgb("#8ea6dc"), anchor="ma")
        _text(dr, (px + cw // 2, py + ch + 38), f"{ax:.2f} / {ay:.2f}", 10, rgb("#7f92c2"), anchor="ma")
        x += cw + gap
    y += env_cards_h + 18

    # ---------- PROJECTILES (2x + 1x strip)
    section("PROJECTILES", "2× nearest (top)  ·  native 1× (bottom)  ·  centre anchored", y)
    y += sec_h
    pkeys = ["proj_snowball", "proj_icicle", "proj_shard", "proj_slush", "proj_fish", "proj_frostball"]
    pw2 = [by_key[k][2] * 2 for k in pkeys]
    pgap = (W - 2 * M - sum(pw2)) / (len(pkeys) - 1)
    x = float(M)
    for k in pkeys:
        key, rel, w, h, ax, ay, grp, _ = by_key[k]
        cw, ch = w * 2, h * 2
        px = int(round(x))
        py = y + 8 + (64 - ch) // 2
        _card(base, px - 8, y, cw + 16, proj_cards_h - 8)
        _anchor_mark(base, px + cw // 2, py + ch // 2)
        spr = load_sprite(root, rel).resize((cw, ch), Image.NEAREST)
        base.alpha_composite(spr, (px, py))
        spr1 = load_sprite(root, rel)
        base.alpha_composite(spr1, (px + (cw - w) // 2, y + 8 + 64 + 16 - h // 2))
        _text(dr, (px + cw // 2, y + 8 + 64 + 22), key, 13, rgb("#eaf3ff"), anchor="ma")
        _text(dr, (px + cw // 2, y + 8 + 64 + 39), f"{w}×{h}", 11, rgb("#8ea6dc"), anchor="ma")
        x += cw + pgap
    y += proj_cards_h + 22

    # ---------- BOSS (2x, rows of 3 + 2)
    section("BOSS  —  COLOSSUS “BIG FROST”", "2× nearest  ·  gold cross = ground pivot", y)
    y += sec_h
    boss_frames = [
        ("boss_0", "idle A", "breath out"),
        ("boss_1", "idle B", "breath in, fur lifts"),
        ("boss_roar", "Blizzard Roar", "roar + frost burst"),
        ("boss_charge", "Charge", "leaning, fists back"),
        ("boss_slam", "Ground Slam", "fists raised + shards"),
    ]
    bw, bh = 188 * 2, 184 * 2
    bgap = (W - 2 * M - 3 * bw) // 2
    for i, (k, role, note) in enumerate(boss_frames):
        key, rel, w, h, ax, ay, grp, _ = by_key[k]
        if i < 3:
            px = M + i * (bw + bgap)
            py = y
        else:
            px = M + (i - 3) * (bw + bgap) + (bw + bgap) // 2
            py = y + boss_cards_h + 14
        _card(base, px - 4, py, bw + 8, boss_cards_h - 8)
        _anchor_mark(base, px + int(round(ax * bw)), py + int(round(ay * bh)), (255, 224, 138, 170))
        spr = load_sprite(root, rel).resize((bw, bh), Image.NEAREST)
        base.alpha_composite(spr, (px, py))
        _text(dr, (px + bw // 2, py + bh + 6), f"{key}  —  {role}", 15, rgb("#eaf3ff"), anchor="ma")
        _text(dr, (px + bw // 2, py + bh + 26), f"{w}×{h} · anchor {ax:.2f}/{ay:.2f} · {note}", 11, rgb("#8ea6dc"), anchor="ma")

    # ---------- footer
    fy = sheet_h - 32
    dr.line([(M, fy - 10), (W - M, fy - 10)], fill=rgb("#27356b"), width=2)
    _text(dr, (M, fy), "generated by tools/art/enemies.py  ·  deterministic  ·  all frames match src/render/assetManifest.ts (enemy / boss / projectile)", 12, rgb("#8ea6dc"))
    _text(dr, (W - M, fy), "enemy 11 · boss 5 · projectile 6", 12, rgb("#8ea6dc"), anchor="ra")

    out_dir = os.path.join(root, "tools", "art", "preview")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "enemies_contact.png")
    base.convert("RGB").save(out_path, "PNG", optimize=True)
    return out_path


def spot_check(keys=None, out_dir=None):
    """Render selected sprites on a night background at 4x for close inspection."""
    out_dir = out_dir or os.path.join(os.environ.get("TEMP", "/tmp"), "icicle-art-check")
    os.makedirs(out_dir, exist_ok=True)
    built = build_all()
    for key, rel, w, h, ax, ay, grp, fn in SPECS:
        if keys and key not in keys:
            continue
        lay = built[key]
        img = to_image(lay)
        assert img.size == (w, h), f"{key}: builder size {img.size} != {(w, h)}"
        bg = Image.new("RGBA", (w, h), col("n600") + (255,))
        bg.alpha_composite(img)
        big = bg.resize((w * 4, h * 4), Image.NEAREST)
        bg2 = Image.new("RGBA", (w * 4 + 24, h * 4 + 24), col("n700") + (255,))
        bg2.alpha_composite(big, (12, 12))
        path = os.path.join(out_dir, f"{key}.png")
        bg2.save(path)
        bb = bbox(lay)
        a = lay.a[..., 3]
        edge = [name for name, cond in (("top", a[0].any()), ("bottom", a[-1].any()), ("left", a[:, 0].any()), ("right", a[:, -1].any())) if cond]
        print(f"{key:16s} {w}x{h} bbox={bb} anchor_px=({ax*w:.1f},{ay*h:.1f}) edge={edge} -> {path}")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Generate Icicle Break enemy / boss / projectile pixel art.")
    ap.add_argument("--verify", action="store_true", help="only verify existing files against the manifest")
    ap.add_argument("--no-sheet", action="store_true", help="skip the contact sheet")
    ap.add_argument("--no-sprites", action="store_true", help="skip writing sprite PNGs (sheet only)")
    ap.add_argument("--spot", nargs="*", default=None, help="render selected sprites at 4x into the temp folder")
    args = ap.parse_args(argv)
    root = repo_root()
    if args.spot is not None:
        spot_check(args.spot or None)
        return 0
    if not args.verify:
        built = build_all()
        if not args.no_sprites:
            n = write_sprites(root, built)
            print(f"Wrote {n} sprite PNGs under public/sprites/ (enemies, boss, projectiles).")
        if not args.no_sheet:
            sheet = build_contact_sheet(root, built)
            print(f"Contact sheet: {os.path.relpath(sheet, root)}")
    return 0 if verify(root) else 1


if __name__ == "__main__":
    sys.exit(main())
