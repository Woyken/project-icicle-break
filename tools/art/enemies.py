#!/usr/bin/env python3
"""Fable-style enemies, boss and projectile generator + contact sheet.

Run:  python tools/art/enemies.py
      python tools/art/enemies.py --no-sheet
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from fable.enemies_extra import ENEMIES, BOSS, PROJECTILES  # noqa: E402

OUT = ROOT / "public" / "sprites"
PREVIEW = HERE / "preview" / "enemies_contact.png"


def write(path, im):
    p = OUT / path
    p.parent.mkdir(parents=True, exist_ok=True)
    im.save(p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-sheet", action="store_true")
    ap.add_argument("--verify", action="store_true")
    args = ap.parse_args()
    if args.verify:
        print("verify: run tools/art/enemies.py to regenerate Fable enemies")
        return
    built = []
    for name, fn in ENEMIES.items():
        im = fn()
        write(f"enemies/{name}.png", im)
        built.append((name, im))
    for name, fn in BOSS.items():
        im = fn()
        write(f"boss/{name}.png", im)
        built.append((name, im))
    for name, fn in PROJECTILES.items():
        im = fn()
        write(f"projectiles/{name}.png", im)
        built.append((name, im))
    if args.no_sheet:
        print(f"wrote {len(built)} enemy/boss/projectile sprites")
        return
    PREVIEW.parent.mkdir(parents=True, exist_ok=True)
    W, H = 1320, 980
    sheet = Image.new("RGB", (W, H), (14, 22, 52))
    d = ImageDraw.Draw(sheet)
    fb = ImageFont.truetype("C:/Windows/Fonts/bahnschrift.ttf", 28)
    f = ImageFont.truetype("C:/Windows/Fonts/segoeuib.ttf", 12)
    fs = ImageFont.truetype("C:/Windows/Fonts/consola.ttf", 10)
    d.text((24, 18), "PROJECT ICICLE BREAK  ·  FABLE ENEMIES / BOSS / PROJECTILES", font=fb, fill=(240, 246, 255))
    d.text((24, 54), "1 texel = 1 world px  ·  enemies and projectiles shown at 2× nearest  ·  boss at 2× nearest", font=fs, fill=(140, 235, 215))
    x, y, rowh = 24, 86, 0
    for name, im in built:
        z = 4 if max(im.size) <= 16 else (2 if max(im.size) <= 64 else 2)
        big = im.resize((im.width * z, im.height * z), Image.Resampling.NEAREST)
        cw = max(big.width + 18, 120)
        ch = big.height + 40
        if x + cw > W - 20:
            x = 24
            y += rowh + 10
            rowh = 0
        if y + ch > H - 20:
            break
        d.rounded_rectangle((x, y, x + cw - 1, y + ch - 1), radius=8, fill=(24, 38, 84), outline=(90, 114, 170))
        sheet.paste(big, (x + (cw - big.width) // 2, y + 6), big)
        d.text((x + cw // 2, y + ch - 26), name, font=f, fill=(230, 240, 255), anchor="ma")
        d.text((x + cw // 2, y + ch - 13), f"{im.width}×{im.height} · {z}×", font=fs, fill=(150, 170, 214), anchor="ma")
        x += cw + 10
        rowh = max(rowh, ch)
    sheet.save(PREVIEW)
    print(f"wrote {len(built)} enemy/boss/projectile sprites + preview")


if __name__ == "__main__":
    main()
