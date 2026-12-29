/**
 * Texture loading + runtime-generated helper textures for the Pixi stage.
 * All manifest sprites load individually so one missing/broken file never blocks the
 * stage: failures are logged once and replaced by a small procedural fallback.
 */

import { Texture } from "pixi.js";
import { SPRITE_SPECS } from "./assetManifest";

function pixelTexture(
  width: number,
  height: number,
  paint: (set: (x: number, y: number, r: number, g: number, b: number, a: number) => void) => void,
): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const image = ctx.createImageData(width, height);
    const data = image.data;
    const set = (x: number, y: number, r: number, g: number, b: number, a: number): void => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    };
    paint(set);
    ctx.putImageData(image, 0, 0);
  }
  const texture = Texture.from(canvas);
  texture.source.scaleMode = "nearest";
  return texture;
}

function makeFallbackSprite(): Texture {
  return pixelTexture(32, 32, (set) => {
    // 1px ink + snow-blue rounded placeholder, Fable palette
    for (let y = 6; y < 27; y++) {
      for (let x = 6; x < 27; x++) {
        const edge = x === 6 || x === 26 || y === 6 || y === 26;
        const corner = (x < 8 || x > 24) && (y < 8 || y > 24);
        if (corner) continue;
        if (edge) set(x, y, 20, 25, 55, 255);
        else if (y < 10 && x < 20) set(x, y, 247, 250, 255, 255);
        else if (x > 20 || y > 22) set(x, y, 197, 212, 240, 255);
        else set(x, y, 58, 76, 147, 255);
      }
    }
    for (const [x, y] of [
      [12, 13],
      [13, 13],
      [12, 14],
      [13, 14],
      [18, 13],
      [19, 13],
      [18, 14],
      [19, 14],
    ]) {
      set(x, y, 20, 25, 55, 255);
    }
    set(14, 18, 255, 171, 61, 255);
    set(15, 18, 255, 171, 61, 255);
  });
}

function makeFallbackTile(): Texture {
  return pixelTexture(64, 32, (set) => {
    for (let y = 0; y < 32; y++) {
      const lim = 32 * (1 - Math.abs(y + 0.5 - 16) / 16);
      for (let x = 0; x < 64; x++) {
        if (Math.abs(x + 0.5 - 32) >= lim) continue;
        const f = Math.abs(x + 0.5 - 32) / 32 + Math.abs(y + 0.5 - 16) / 16;
        if (f > 0.82) set(x, y, 138, 159, 218, 255);
        else if (y > 18 && x > 28) set(x, y, 138, 159, 218, 255);
        else if (y < 13 && x < 38) set(x, y, 188, 205, 242, 255);
        else set(x, y, 162, 181, 230, 255);
      }
    }
    for (const [x, y] of [
      [18, 11],
      [19, 11],
      [18, 12],
      [19, 12],
      [44, 20],
      [45, 20],
    ])
      set(x, y, 232, 240, 255, 255);
  });
}

/** Loads every manifest sprite + owns the runtime-generated glow/shadow/icon textures. */
export class TextureStore {
  private readonly loaded = new Map<string, Texture>();
  readonly fallback: Texture;
  readonly fallbackTile: Texture;
  missing: string[] = [];

  // Runtime-generated helper textures (not part of the manifest).
  readonly glow: Texture;
  readonly shadow: Texture;
  readonly flake: Texture;
  readonly streak: Texture;
  readonly ring: Texture;
  readonly heart: Texture;
  readonly shard: Texture;
  readonly aurora: Texture;
  readonly white: Texture;
  readonly star: Texture;
  readonly snowflake: Texture;

  constructor() {
    this.fallback = makeFallbackSprite();
    this.fallbackTile = makeFallbackTile();
    // Fable style: every runtime helper texture is hard-pixel stepped, nearest-neighbour,
    // same 1-native-px grid. No canvas gradients, no blur, no anti-aliased strokes.
    this.glow = pixelTexture(128, 128, (set) => {
      for (let y = 0; y < 128; y++) {
        for (let x = 0; x < 128; x++) {
          const dx = (x + 0.5 - 64) / 64;
          const dy = (y + 0.5 - 64) / 64;
          const d = Math.hypot(dx, dy);
          const a = d <= 0.25 ? 255 : d <= 0.45 ? 170 : d <= 0.65 ? 100 : d <= 0.85 ? 44 : 0;
          if (a > 0) set(x, y, 255, 255, 255, a);
        }
      }
    });
    this.shadow = pixelTexture(64, 32, (set) => {
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 64; x++) {
          const dx = (x + 0.5 - 32) / 30;
          const dy = (y + 0.5 - 16) / 14;
          const r2 = dx * dx + dy * dy;
          const a = r2 <= 0.42 ? 150 : r2 <= 0.72 ? 96 : r2 <= 1 ? 48 : 0;
          if (a > 0) set(x, y, 4, 8, 26, a);
        }
      }
    });
    this.flake = pixelTexture(10, 10, (set) => {
      for (const [x, y, a] of [
        [4, 4, 255],
        [5, 4, 255],
        [4, 5, 255],
        [5, 5, 255],
        [4, 2, 190],
        [5, 2, 190],
        [4, 3, 230],
        [5, 3, 230],
        [4, 6, 230],
        [5, 6, 230],
        [4, 7, 190],
        [5, 7, 190],
        [2, 4, 190],
        [2, 5, 190],
        [3, 4, 230],
        [3, 5, 230],
        [6, 4, 230],
        [6, 5, 230],
        [7, 4, 190],
        [7, 5, 190],
      ] as const) {
        set(x, y, 247, 250, 255, a);
      }
    });
    this.streak = pixelTexture(64, 4, (set) => {
      for (let x = 0; x < 64; x++) {
        const a = x < 10 ? 0 : x < 20 ? 70 : x < 34 ? 150 : x < 48 ? 220 : x < 58 ? 255 : 0;
        if (a === 0) continue;
        for (let y = 0; y < 4; y++)
          set(x, y, 255, 255, 255, y === 0 || y === 3 ? Math.round(a * 0.75) : a);
      }
    });
    this.ring = pixelTexture(128, 64, (set) => {
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 128; x++) {
          const dx = (x + 0.5 - 64) / 60;
          const dy = (y + 0.5 - 32) / 29;
          const r = Math.hypot(dx, dy);
          if (r >= 0.84 && r <= 0.9) set(x, y, 255, 255, 255, 110);
          else if (r > 0.9 && r <= 1) set(x, y, 255, 255, 255, 250);
        }
      }
    });
    this.heart = pixelTexture(16, 16, (set) => {
      const rows = [
        "0011000011000000",
        "0111100111100000",
        "1111111111110000",
        "1111111111110000",
        "1111111111110000",
        "0111111111100000",
        "0011111111000000",
        "0001111110000000",
        "0000111100000000",
        "0000011000000000",
      ];
      rows.forEach((row, y) => {
        for (let x = 0; x < row.length; x++)
          if (row[x] === "1") set(2 + x, 3 + y, 255, 255, 255, 255);
      });
    });
    this.shard = pixelTexture(10, 10, (set) => {
      const pts = [
        [5, 0],
        [6, 1],
        [7, 2],
        [8, 3],
        [9, 5],
        [7, 6],
        [6, 8],
        [5, 9],
        [4, 7],
        [2, 6],
        [1, 4],
        [3, 2],
        [4, 1],
      ];
      for (const [x, y] of pts) set(x, y, 255, 255, 255, 255);
    });
    this.white = pixelTexture(4, 4, (set) => {
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) set(x, y, 255, 255, 255, 255);
    });
    this.star = pixelTexture(16, 16, (set) => {
      for (let d = -7; d <= 7; d++) {
        set(7, 8 + d, 255, 255, 255, 255);
        set(8, 8 + d, 255, 255, 255, 255);
        set(8 + d, 7, 255, 255, 255, 255);
        set(8 + d, 8, 255, 255, 255, 255);
      }
      for (const [x, y] of [
        [4, 4],
        [5, 4],
        [10, 4],
        [11, 4],
        [4, 11],
        [5, 11],
        [10, 11],
        [11, 11],
      ])
        set(x, y, 255, 255, 255, 200);
    });
    this.snowflake = pixelTexture(24, 24, (set) => {
      const c = 12;
      for (let k = 1; k <= 10; k++) {
        for (const [dx, dy] of [
          [0, -1],
          [0, 1],
          [-1, 0],
          [1, 0],
          [0.7, -0.7],
          [0.7, 0.7],
          [-0.7, -0.7],
          [-0.7, 0.7],
        ]) {
          const x = Math.round(c + dx * k);
          const y = Math.round(c + dy * k);
          set(x, y, 255, 255, 255, 255);
          if (k <= 2) set(x + 1, y, 255, 255, 255, 255);
        }
      }
      for (let k = 4; k <= 6; k++) {
        for (const [sx, sy] of [
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ]) {
          set(c + sx * k, c + sy * (k + 2), 255, 255, 255, 230);
        }
      }
      for (let y = 10; y <= 13; y++) for (let x = 10; x <= 13; x++) set(x, y, 255, 255, 255, 255);
    });
    this.aurora = pixelTexture(256, 96, (set) => {
      for (let x = 0; x < 256; x++) {
        const u = x / 255;
        const center =
          Math.round(
            (48 + 18 * Math.sin(u * Math.PI * 3 + 0.6) + 8 * Math.sin(u * Math.PI * 1.3)) / 4,
          ) * 4;
        const edgeFade = x < 20 || x > 236 ? 0.35 : x < 44 || x > 212 ? 0.7 : 1;
        for (let y = Math.max(0, center - 16); y <= Math.min(95, center + 20); y++) {
          const dy = y - center;
          let a = 0;
          if (dy >= -12 && dy < -8) a = 46;
          else if (dy >= -8 && dy < -4) a = 82;
          else if (dy >= -4 && dy < 4) a = 120;
          else if (dy >= 4 && dy < 8) a = 86;
          else if (dy >= 8 && dy < 12) a = 160;
          else if (dy >= 12 && dy < 16) a = 60;
          if (a > 0) set(x, y, 255, 255, 255, Math.round(a * edgeFade));
        }
        if (x % 8 < 5) {
          for (let y = center - 20; y < center - 12; y += 4) {
            if (y >= 0) set(x, y, 255, 255, 255, Math.round(40 * edgeFade));
          }
        }
      }
    });
  }

  /** Kick off loading of every manifest sprite; resolves when all settle. */
  private disposed = false;

  async loadAll(baseUrl: string): Promise<void> {
    const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    const missing: string[] = [];
    await Promise.all(
      SPRITE_SPECS.map(async (spec) => {
        const url = base + spec.path;
        const loaded = await loadImageTexture(url);
        if (!loaded) {
          missing.push(spec.path);
          return;
        }
        if (this.disposed) {
          loaded.destroy(true);
          return;
        }
        this.loaded.set(spec.key, loaded);
      }),
    );
    if (this.disposed) return;
    this.missing = missing.sort();
    if (this.missing.length > 0) {
      console.warn(
        `[render] ${this.missing.length} sprite(s) failed to load; using fallbacks: ${this.missing.join(", ")}`,
      );
    }
  }

  /** Texture for a manifest key, or a procedural fallback when the PNG is unavailable. */
  get(key: string): Texture {
    const found = this.loaded.get(key);
    if (found) return found;
    if (key.startsWith("tile_") || key.startsWith("room_floor_")) return this.fallbackTile;
    return this.fallback;
  }

  has(key: string): boolean {
    return this.loaded.has(key);
  }

  destroy(): void {
    this.disposed = true;
    for (const texture of this.loaded.values()) texture.destroy(true);
    this.loaded.clear();
    for (const texture of [
      this.fallback,
      this.fallbackTile,
      this.glow,
      this.shadow,
      this.flake,
      this.streak,
      this.ring,
      this.heart,
      this.shard,
      this.aurora,
      this.white,
      this.star,
      this.snowflake,
    ]) {
      texture.destroy(true);
    }
  }
}

function loadImageTexture(url: string): Promise<Texture | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      try {
        const texture = Texture.from(img);
        texture.source.scaleMode = "nearest";
        resolve(texture);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
