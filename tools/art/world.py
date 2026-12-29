#!/usr/bin/env python3
"""Fable-style world / tile / room generator for Project Icicle Break.

Regenerates all manifest sprites in groups prop, tile, room and fx
(`src/render/assetManifest.ts`) at native 1x pixel density, in the approved
Fable / Blue-hour-aurora style, plus `tools/art/preview/world_contact.png`.

Run:  python tools/art/world.py
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from fable.world import (  # noqa: E402
    make_igloo, make_chest, make_footprints, make_drift, make_entry_ring, make_shelter,
    make_snow_tile, make_ice_tile,
)
from fable.world_extra import (  # noqa: E402
    make_igloo_door, make_igloo_wreck, make_campfire_frame, make_pine_variant, make_rock_variant,
    make_ice_boulder, make_twig, make_deco_shard, make_chest_open, make_room_floor,
    make_room_wall, make_mat, make_door_mat, make_lantern, make_room_rug,
)

SPRITES = ROOT / "public" / "sprites"
PREVIEW = HERE / "preview" / "world_contact.png"


def save(canvas, relpath):
    out = SPRITES / relpath
    out.parent.mkdir(parents=True, exist_ok=True)
    canvas.im.save(out)
    return canvas


def build():
    items = []
    # tiles
    for i in range(4):
        save(make_snow_tile(i), f"tiles/tile_snow_{i}.png")
        items.append((f"tile_snow_{i}", make_snow_tile(i)))
    for i in range(2):
        save(make_ice_tile(i), f"tiles/tile_ice_{i}.png")
        items.append((f"tile_ice_{i}", make_ice_tile(i)))
    # world props
    world = {
        "igloo": make_igloo(),
        "igloo_door": make_igloo_door(),
        "igloo_wreck": make_igloo_wreck(),
        "fire_0": make_campfire_frame(0),
        "fire_1": make_campfire_frame(1),
        "fire_2": make_campfire_frame(2),
        "fire_3": make_campfire_frame(3),
        "shelter": make_shelter(),
        "chest_closed": make_chest(),
        "chest_open": make_chest_open(),
        "pine_0": make_pine_variant(0),
        "pine_1": make_pine_variant(1),
        "pine_2": make_pine_variant(2),
        "rock_0": make_rock_variant(0),
        "rock_1": make_rock_variant(1),
        "ice_0": make_ice_boulder(0),
        "ice_1": make_ice_boulder(1),
        "deco_drift_0": make_drift(0),
        "deco_drift_1": make_drift(1),
        "deco_twig_0": make_twig(0),
        "deco_twig_1": make_twig(1),
        "deco_footprints": make_footprints(),
        "deco_shard_0": make_deco_shard(0),
        "deco_shard_1": make_deco_shard(1),
        "entry_ring": make_entry_ring(),
    }
    for name, c in world.items():
        save(c, f"world/{name}.png")
        items.append((name, c))
    # interior room pieces (legacy canvas sizes, Fable look)
    room = {
        "room_floor_0": make_room_floor(0),
        "room_floor_1": make_room_floor(1),
        "room_wall": make_room_wall(),
        "door_mat": make_door_mat(),
        "lantern": make_lantern(),
        "room_rug": make_room_rug(),
    }
    for i in range(6):
        room[f"mat_{i}"] = make_mat(i)
    for name, c in room.items():
        save(c, f"room/{name}.png")
        items.append((name, c))
    return items


def contact(items):
    PREVIEW.parent.mkdir(parents=True, exist_ok=True)
    W, H = 1360, 900
    sheet = Image.new("RGB", (W, H), (15, 22, 52))
    d = ImageDraw.Draw(sheet)
    f = ImageFont.truetype("C:/Windows/Fonts/bahnschrift.ttf", 28)
    fs = ImageFont.truetype("C:/Windows/Fonts/consola.ttf", 11)
    d.text((24, 18), "PROJECT ICICLE BREAK  ·  FABLE WORLD / TILES / ROOM", font=f, fill=(238, 245, 255))
    d.text((24, 54), "1 texel = 1 world px  ·  all pieces shown at 2× nearest (items native sizes on labels)", font=fs, fill=(140, 235, 215))
    # tiles tiled patch
    tile_imgs = {n: c.im for n, c in items if n.startswith("tile_")}
    patch = Image.new("RGBA", (320, 176), (15, 22, 52, 255))
    for b in range(-1, 176 // 16 + 2):
        for a in range(-2, 320 // 64 + 3):
            x0, y0 = 64 * a + 32 * (b % 2), 16 * b
            name = "tile_ice_0" if ((x0 + 32 - 210) / 60) ** 2 + ((y0 + 16 - 100) / 34) ** 2 <= 1 else f"tile_snow_{(a * 7 + b * 13) % 4}"
            im = tile_imgs[name]
            sx, sy = max(0, -x0), max(0, -y0)
            ex, ey = min(64, 320 - x0), min(32, 176 - y0)
            if ex > sx and ey > sy:
                patch.alpha_composite(im.crop((sx, sy, ex, ey)), (max(0, x0), max(0, y0)))
    patch2 = patch.resize((640, 352), Image.Resampling.NEAREST)
    sheet.paste(patch2, (24, 86), patch2)
    # props grid
    x0 = 700
    y0 = 90
    x, y, rowh = x0, y0, 0
    for name, c in items:
        if name.startswith("tile_"):
            continue
        im = c.im
        z = 2 if max(im.size) <= 100 else 1
        big = im.resize((im.width * z, im.height * z), Image.Resampling.NEAREST)
        cw = max(big.width + 16, 110)
        ch = big.height + 34
        if x + cw > W - 20:
            x = x0
            y += rowh + 10
            rowh = 0
        if y + ch > H - 20:
            break
        d.rounded_rectangle((x, y, x + cw - 1, y + ch - 1), radius=8, fill=(24, 37, 82), outline=(80, 104, 160))
        sheet.paste(big, (x + (cw - big.width) // 2, y + 6), big)
        d.text((x + 6, y + ch - 22), f"{name} {im.width}×{im.height}", font=fs, fill=(190, 205, 238))
        x += cw + 10
        rowh = max(rowh, ch)
    sheet.save(PREVIEW)


if __name__ == "__main__":
    built = build()
    contact(built)
    print(f"wrote {len(built)} world/tile/room sprites + preview")
