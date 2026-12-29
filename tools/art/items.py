#!/usr/bin/env python3
"""Fable-style 18 item icon generator (32x32 RGBA) + contact sheet.

Run:  python tools/art/items.py
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from fable.items_extra import ICONS  # noqa: E402

OUT = ROOT / "public" / "sprites" / "items"
PREVIEW = HERE / "preview" / "items_contact.png"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    ORDER = [
        "bobble_beanie", "warm_scarf", "wool_mittens", "hot_skillet", "chunky_sweater", "toasty_slippers",
        "ice_crown", "icicle_necklace", "frostbite_gauntlet", "frozen_fish", "glacier_vest", "ice_skates",
        "trapper_cap", "snowflake_charm", "pitching_glove", "slush_slinger", "snowmans_coat", "springy_snowshoes",
    ]
    imgs = {}
    for item_id in ORDER:
        im = ICONS[item_id]().im
        assert im.size == (32, 32), (item_id, im.size)
        im.save(OUT / f"item_{item_id}.png")
        imgs[item_id] = im
    # contact sheet
    cols = 6
    W, H = 1120, 760
    sheet = Image.new("RGB", (W, H), (14, 22, 52))
    d = ImageDraw.Draw(sheet)
    fb = ImageFont.truetype("C:/Windows/Fonts/bahnschrift.ttf", 28)
    f = ImageFont.truetype("C:/Windows/Fonts/segoeuib.ttf", 14)
    fs = ImageFont.truetype("C:/Windows/Fonts/consola.ttf", 11)
    d.text((24, 18), "PROJECT ICICLE BREAK  ·  FABLE ITEM ICONS", font=fb, fill=(238, 245, 255))
    d.text((24, 54), "18 items  ·  32×32 RGBA  ·  native 1× grid  ·  shown at 3× nearest", font=fs, fill=(140, 235, 215))
    for i, item_id in enumerate(ORDER):
        r, c = divmod(i, cols)
        x = 26 + c * 181
        y = 90 + r * 214
        d.rounded_rectangle((x, y, x + 165, y + 196), radius=12, fill=(24, 38, 84), outline=(92, 116, 176))
        big = imgs[item_id].resize((96, 96), Image.Resampling.NEAREST)
        sheet.paste(big, (x + 35, y + 16), big)
        d.text((x + 82, y + 122), item_id, font=f, fill=(236, 244, 255), anchor="ma")
        d.text((x + 82, y + 143), "32×32", font=fs, fill=(146, 164, 210), anchor="ma")
    sheet.save(PREVIEW)
    print(f"wrote {len(ORDER)} item icons + {PREVIEW.name}")


if __name__ == "__main__":
    main()
