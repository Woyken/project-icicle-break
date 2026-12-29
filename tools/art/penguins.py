#!/usr/bin/env python3
"""Fable-style penguin frames (13) + 18 equip overlay layers (32x32) + contact sheet.

Run:  python tools/art/penguins.py
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from fable.penguins import FRAMES, GEAR, frame_idle_0  # noqa: E402

OUT = ROOT / "public" / "sprites" / "penguin"
PREVIEW = HERE / "preview" / "penguins_contact.png"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, fn in FRAMES.items():
        im = fn()
        assert im.size == (32, 32), (name, im.size)
        im.save(OUT / f"{name}.png")
    # gear overlays saved as 32x32 layers; composite on idle base for contact sheet
    base = frame_idle_0()
    comps = {}
    for item_id, fn in GEAR.items():
        layer = fn()
        assert layer.size == (32, 32), (item_id, layer.size)
        layer.save(OUT / f"gear_{item_id}.png")
        comp = base.copy()
        comp.alpha_composite(layer)
        comps[item_id] = comp
    # contact sheet
    W, H = 1320, 1060
    sheet = Image.new("RGB", (W, H), (14, 22, 52))
    d = ImageDraw.Draw(sheet)
    fb = ImageFont.truetype("C:/Windows/Fonts/bahnschrift.ttf", 28)
    f = ImageFont.truetype("C:/Windows/Fonts/segoeuib.ttf", 13)
    fs = ImageFont.truetype("C:/Windows/Fonts/consola.ttf", 11)
    d.text((24, 18), "PROJECT ICICLE BREAK  ·  FABLE PENGUIN + GEAR LAYERS", font=fb, fill=(240, 246, 255))
    d.text((24, 54), "13 frames + 18 equip overlays  ·  32×32 RGBA  ·  1 texel = 1 world px  ·  4× nearest", font=fs, fill=(140, 235, 215))
    # frames row
    d.text((24, 82), "PENGUIN FRAMES", font=fs, fill=(255, 201, 77))
    keys = list(FRAMES.keys())
    for i, name in enumerate(keys):
        if i >= 7:
            break
        im = Image.open(OUT / f"{name}.png").convert("RGBA")
        x = 24 + i * 124
        y = 104
        d.rounded_rectangle((x, y, x + 112, y + 160), radius=10, fill=(24, 38, 84), outline=(90, 114, 170))
        big = im.resize((96, 96), Image.Resampling.NEAREST)
        sheet.paste(big, (x + 8, y + 8), big)
        d.text((x + 56, y + 112), name.replace("penguin_", ""), font=f, fill=(230, 240, 255), anchor="ma")
    for i, name in enumerate(keys[7:]):
        im = Image.open(OUT / f"{name}.png").convert("RGBA")
        x = 24 + i * 124
        y = 280
        d.rounded_rectangle((x, y, x + 112, y + 160), radius=10, fill=(24, 38, 84), outline=(90, 114, 170))
        big = im.resize((96, 96), Image.Resampling.NEAREST)
        sheet.paste(big, (x + 8, y + 8), big)
        d.text((x + 56, y + 112), name.replace("penguin_", ""), font=f, fill=(230, 240, 255), anchor="ma")
    # gear row: 6 per row
    d.text((24, 462), "EQUIP OVERLAYS  ·  composited on idle base  ·  32×32 layers", font=fs, fill=(255, 201, 77))
    for i, (item_id, comp) in enumerate(comps.items()):
        r, c = divmod(i, 6)
        x = 24 + c * 208
        y = 490 + r * 184
        d.rounded_rectangle((x, y, x + 190, y + 168), radius=10, fill=(24, 38, 84), outline=(90, 114, 170))
        big = comp.resize((128, 128), Image.Resampling.NEAREST)
        sheet.paste(big, (x + 31, y + 8), big)
        d.text((x + 95, y + 140), item_id, font=f, fill=(230, 240, 255), anchor="ma")
    sheet.save(PREVIEW)
    print(f"wrote {len(FRAMES)} frames + {len(GEAR)} gear overlays + preview")


if __name__ == "__main__":
    main()
