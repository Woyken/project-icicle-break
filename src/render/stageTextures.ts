/**
 * Texture loading + runtime-generated helper textures for the Pixi stage.
 * All manifest sprites load individually so one missing/broken file never blocks the
 * stage: failures are logged once and replaced by a small procedural fallback.
 */

import { Texture } from "pixi.js";
import { SPRITE_SPECS } from "./assetManifest";

function canvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  scaleMode: "nearest" | "linear" = "nearest",
): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.imageSmoothingEnabled = scaleMode === "linear";
    draw(ctx, width, height);
  }
  const texture = Texture.from(canvas);
  texture.source.scaleMode = scaleMode;
  return texture;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function makeFallbackSprite(): Texture {
  return canvasTexture(48, 48, (ctx) => {
    ctx.clearRect(0, 0, 48, 48);
    roundRectPath(ctx, 8, 8, 32, 32, 8);
    ctx.fillStyle = "#8ea6dc";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#eaf3ff";
    ctx.stroke();
    roundRectPath(ctx, 15, 15, 18, 18, 4);
    ctx.fillStyle = "#4be0c0";
    ctx.fill();
    ctx.fillStyle = "#0d1330";
    ctx.fillRect(20, 21, 3, 3);
    ctx.fillRect(26, 21, 3, 3);
  });
}

function makeFallbackTile(): Texture {
  return canvasTexture(64, 32, (ctx) => {
    ctx.clearRect(0, 0, 64, 32);
    ctx.beginPath();
    ctx.moveTo(32, 0);
    ctx.lineTo(64, 16);
    ctx.lineTo(32, 32);
    ctx.lineTo(0, 16);
    ctx.closePath();
    ctx.fillStyle = "#c7d6f5";
    ctx.fill();
    ctx.strokeStyle = "#a9bde8";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "rgba(234,243,255,0.6)";
    ctx.fillRect(14, 12, 6, 2);
    ctx.fillRect(40, 19, 5, 2);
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
    this.glow = canvasTexture(
      128,
      128,
      (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        g.addColorStop(0, "rgba(255,255,255,1)");
        g.addColorStop(0.35, "rgba(255,255,255,0.62)");
        g.addColorStop(0.7, "rgba(255,255,255,0.18)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      },
      "linear",
    );
    this.shadow = canvasTexture(
      64,
      32,
      (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        g.addColorStop(0, "rgba(4,8,26,0.62)");
        g.addColorStop(0.55, "rgba(4,8,26,0.42)");
        g.addColorStop(1, "rgba(4,8,26,0)");
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.scale(1, 0.5);
        ctx.translate(-w / 2, -h / 2);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      },
      "linear",
    );
    this.flake = canvasTexture(
      10,
      10,
      (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        g.addColorStop(0, "rgba(255,255,255,1)");
        g.addColorStop(0.5, "rgba(255,255,255,0.85)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      },
      "linear",
    );
    this.streak = canvasTexture(
      64,
      4,
      (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, w, 0);
        g.addColorStop(0, "rgba(255,255,255,0)");
        g.addColorStop(0.25, "rgba(255,255,255,0.35)");
        g.addColorStop(0.7, "rgba(255,255,255,0.95)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      },
      "linear",
    );
    this.ring = canvasTexture(
      128,
      64,
      (ctx, w, h) => {
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.scale(1, 0.5);
        ctx.beginPath();
        ctx.arc(0, 0, w / 2 - 7, 0, Math.PI * 2);
        ctx.lineWidth = 7;
        ctx.strokeStyle = "rgba(255,255,255,0.95)";
        ctx.shadowColor = "rgba(255,255,255,0.8)";
        ctx.shadowBlur = 6;
        ctx.stroke();
        ctx.restore();
      },
      "linear",
    );
    this.heart = canvasTexture(16, 16, (ctx) => {
      ctx.clearRect(0, 0, 16, 16);
      ctx.fillStyle = "#ffffff";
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
        for (let x = 0; x < row.length; x++) {
          if (row[x] === "1") ctx.fillRect(2 + x, 3 + y, 1, 1);
        }
      });
    });
    this.shard = canvasTexture(10, 10, (ctx) => {
      ctx.clearRect(0, 0, 10, 10);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(5, 0);
      ctx.lineTo(9, 5);
      ctx.lineTo(6, 10);
      ctx.lineTo(1, 6);
      ctx.closePath();
      ctx.fill();
    });
    this.star = canvasTexture(16, 16, (ctx) => {
      ctx.clearRect(0, 0, 16, 16);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(7, 1, 2, 14);
      ctx.fillRect(1, 7, 14, 2);
      ctx.fillRect(4, 4, 2, 2);
      ctx.fillRect(10, 4, 2, 2);
      ctx.fillRect(4, 10, 2, 2);
      ctx.fillRect(10, 10, 2, 2);
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      ctx.fillRect(5, 6, 2, 2);
      ctx.fillRect(9, 6, 2, 2);
    });
    this.snowflake = canvasTexture(24, 24, (ctx) => {
      ctx.clearRect(0, 0, 24, 24);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      for (let i = 0; i < 6; i++) {
        ctx.save();
        ctx.translate(12, 12);
        ctx.rotate((i * Math.PI) / 3);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -10);
        ctx.moveTo(0, -5);
        ctx.lineTo(-3, -8);
        ctx.moveTo(0, -5);
        ctx.lineTo(3, -8);
        ctx.stroke();
        ctx.restore();
      }
    });
    this.white = canvasTexture(4, 4, (ctx) => {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 4, 4);
    });
    this.aurora = canvasTexture(
      256,
      96,
      (ctx, w, h) => {
        const img = ctx.createImageData(w, h);
        const data = img.data;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const u = x / (w - 1);
            const v = y / (h - 1);
            // Wavy curtain centre-line.
            const line =
              0.5 + Math.sin(u * Math.PI * 3.0 + 0.6) * 0.14 + Math.sin(u * Math.PI * 1.3) * 0.06;
            const dist = Math.abs(v - line);
            const band = Math.exp(-(dist * dist) / (2 * 0.13 * 0.13));
            // Vertical falloff with a brighter lower rim (classic aurora curtain).
            const rim = Math.exp(-Math.pow((v - line - 0.12) / 0.045, 2)) * 0.45;
            const edgeFade = Math.pow(Math.sin(Math.PI * u), 0.7);
            // Vertical streaking texture.
            const streak = 0.78 + 0.22 * Math.sin(u * Math.PI * 22 + Math.sin(u * 17) * 2.4);
            const a = Math.min(1, (band * 0.8 + rim) * edgeFade * streak);
            const i = (y * w + x) * 4;
            data[i] = 255;
            data[i + 1] = 255;
            data[i + 2] = 255;
            data[i + 3] = Math.round(a * 255);
          }
        }
        ctx.putImageData(img, 0, 0);
      },
      "linear",
    );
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
