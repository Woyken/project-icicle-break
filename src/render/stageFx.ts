/**
 * Pooled FX systems for the Pixi stage: world-space particles, expanding rings and
 * screen-space weather (snowflakes + wind streaks). Nothing here allocates per frame.
 */

import { Container, Graphics, Sprite, Texture } from "pixi.js";
import { MAX_SNOWFLAKES, MAX_STREAKS, type WeatherParams } from "./weatherMath";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hexColor(color: number): string {
  return `#${(color >>> 0).toString(16).padStart(6, "0")}`;
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

export type ParticleTextureKey = "dot" | "flake" | "heart" | "shard" | "star" | "glow";

export interface ParticleTextures {
  dot: Texture;
  flake: Texture;
  heart: Texture;
  shard: Texture;
  star: Texture;
  glow: Texture;
}

export interface ParticleEmit {
  x: number;
  y: number;
  count: number;
  colors: number | readonly number[];
  speedMin: number;
  speedMax: number;
  /** Screen-space direction in radians; omit to emit in all directions. */
  angle?: number;
  /** Half-cone spread around `angle` in radians. */
  spread?: number;
  lifeMin: number;
  lifeMax: number;
  sizeMin: number;
  sizeMax: number;
  gravity?: number;
  /** Exponential velocity damping (1/s). */
  drag?: number;
  texture?: ParticleTextureKey;
  additive?: boolean;
  spin?: number;
  alpha?: number;
  stretchY?: number;
  /** Scale growth over lifetime (0 = constant, 0.8 = ends 1.8× bigger). */
  grow?: number;
}

interface ParticleSlot {
  sprite: Sprite;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  rot: number;
  rotV: number;
  gravity: number;
  drag: number;
  alpha: number;
  grow: number;
  stretchY: number;
}

const PARTICLE_CAP = 560;

export class ParticleSystem {
  readonly container = new Container();
  private readonly slots: ParticleSlot[] = [];
  private readonly textures: ParticleTextures;
  private readonly rng = mulberry32(0x51c1e);
  private cursor = 0;

  constructor(textures: ParticleTextures) {
    this.textures = textures;
    for (let i = 0; i < PARTICLE_CAP; i++) {
      const sprite = new Sprite(textures.dot);
      sprite.anchor.set(0.5, 0.5);
      sprite.visible = false;
      this.container.addChild(sprite);
      this.slots.push({
        sprite,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 1,
        size: 4,
        rot: 0,
        rotV: 0,
        gravity: 0,
        drag: 0,
        alpha: 1,
        grow: 0,
        stretchY: 1,
      });
    }
  }

  emit(opts: ParticleEmit): void {
    const { count, x, y } = opts;
    if (count <= 0) return;
    const colorList = typeof opts.colors === "number" ? [opts.colors] : opts.colors;
    if (colorList.length === 0) return;
    const baseAngle = opts.angle ?? 0;
    const spread = opts.angle === undefined ? Math.PI : (opts.spread ?? Math.PI);
    const textureKey = opts.texture ?? "dot";
    const additive = opts.additive ?? false;

    for (let n = 0; n < count; n++) {
      const slot = this.nextSlot();
      const angle = baseAngle + (this.rng() * 2 - 1) * spread;
      const speed = opts.speedMin + this.rng() * (opts.speedMax - opts.speedMin);
      slot.active = true;
      slot.x = x;
      slot.y = y;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = Math.sin(angle) * speed;
      slot.maxLife = opts.lifeMin + this.rng() * (opts.lifeMax - opts.lifeMin);
      slot.life = slot.maxLife;
      slot.size = opts.sizeMin + this.rng() * (opts.sizeMax - opts.sizeMin);
      slot.rot = this.rng() * Math.PI * 2;
      slot.rotV = (this.rng() * 2 - 1) * (opts.spin ?? 0);
      slot.gravity = opts.gravity ?? 0;
      slot.drag = opts.drag ?? 0;
      slot.alpha = opts.alpha ?? 1;
      slot.grow = opts.grow ?? 0;
      slot.stretchY = opts.stretchY ?? 1;
      const sprite = slot.sprite;
      sprite.texture = this.textures[textureKey];
      sprite.tint =
        colorList[Math.floor(this.rng() * colorList.length)] ?? colorList[0] ?? 0xffffff;
      sprite.blendMode = additive ? "add" : "normal";
      sprite.visible = true;
      sprite.rotation = 0;
      sprite.alpha = slot.alpha;
      sprite.scale.set(slot.size);
      sprite.position.set(slot.x, slot.y);
    }
  }

  private nextSlot(): ParticleSlot {
    for (let i = 0; i < 32; i++) {
      const slot = this.slots[this.cursor];
      this.cursor = (this.cursor + 1) % PARTICLE_CAP;
      if (slot && !slot.active) return slot;
    }
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % PARTICLE_CAP;
    return slot as ParticleSlot;
  }

  update(dt: number): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.life -= dt;
      if (slot.life <= 0) {
        slot.active = false;
        slot.sprite.visible = false;
        continue;
      }
      if (slot.drag > 0) {
        const damp = Math.exp(-slot.drag * dt);
        slot.vx *= damp;
        slot.vy *= damp;
      }
      slot.vy += slot.gravity * dt;
      slot.x += slot.vx * dt;
      slot.y += slot.vy * dt;
      slot.rot += slot.rotV * dt;
      const t = slot.life / slot.maxLife;
      const fade = Math.min(1, t * 2.4);
      const scale = slot.size * (1 + slot.grow * (1 - t));
      const sprite = slot.sprite;
      sprite.position.set(slot.x, slot.y);
      sprite.rotation = slot.rot;
      sprite.scale.set(scale, scale * slot.stretchY);
      sprite.alpha = slot.alpha * fade;
    }
  }

  clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.sprite.visible = false;
    }
  }
}

// ---------------------------------------------------------------------------
// Expanding rings / shockwaves
// ---------------------------------------------------------------------------

export interface RingEmit {
  x: number;
  y: number;
  color: number;
  /** Start/end radius in world px (x-radius; y-radius = radius * ellipse). */
  r0: number;
  r1: number;
  life: number;
  width?: number;
  alpha?: number;
  /** Vertical squash of the ground-plane ellipse (0.5 = isometric ground ring). */
  ellipse?: number;
  /** Soft inner fill alpha at spawn. */
  fill?: number;
}

interface RingSlot {
  g: Graphics;
  active: boolean;
  x: number;
  y: number;
  color: number;
  r0: number;
  r1: number;
  life: number;
  maxLife: number;
  width: number;
  alpha: number;
  ellipse: number;
  fill: number;
}

const RING_CAP = 48;

export class RingSystem {
  readonly container = new Container();
  private readonly slots: RingSlot[] = [];
  private cursor = 0;

  constructor() {
    for (let i = 0; i < RING_CAP; i++) {
      const g = new Graphics();
      g.visible = false;
      this.container.addChild(g);
      this.slots.push({
        g,
        active: false,
        x: 0,
        y: 0,
        color: 0xffffff,
        r0: 0,
        r1: 10,
        life: 0,
        maxLife: 1,
        width: 3,
        alpha: 1,
        ellipse: 0.5,
        fill: 0,
      });
    }
  }

  emit(opts: RingEmit): void {
    let slot: RingSlot | undefined;
    for (let i = 0; i < RING_CAP; i++) {
      const candidate = this.slots[this.cursor];
      this.cursor = (this.cursor + 1) % RING_CAP;
      if (candidate && !candidate.active) {
        slot = candidate;
        break;
      }
    }
    if (!slot) {
      slot = this.slots[this.cursor];
      this.cursor = (this.cursor + 1) % RING_CAP;
    }
    if (!slot) return;
    slot.active = true;
    slot.x = opts.x;
    slot.y = opts.y;
    slot.color = opts.color;
    slot.r0 = opts.r0;
    slot.r1 = opts.r1;
    slot.maxLife = Math.max(0.02, opts.life);
    slot.life = slot.maxLife;
    slot.width = opts.width ?? 3;
    slot.alpha = opts.alpha ?? 0.85;
    slot.ellipse = opts.ellipse ?? 0.5;
    slot.fill = opts.fill ?? 0;
    slot.g.visible = true;
    slot.g.position.set(slot.x, slot.y);
    this.drawRing(slot, 0);
  }

  private drawRing(slot: RingSlot, progress: number): void {
    const ease = 1 - (1 - progress) * (1 - progress);
    const radius = slot.r0 + (slot.r1 - slot.r0) * ease;
    const fade = 1 - progress;
    const g = slot.g;
    g.clear();
    if (slot.fill > 0 && radius > 0) {
      g.ellipse(0, 0, radius, radius * slot.ellipse).fill({
        color: slot.color,
        alpha: slot.fill * fade,
      });
    }
    g.ellipse(0, 0, radius, radius * slot.ellipse).stroke({
      width: Math.max(0.5, slot.width * (0.55 + 0.45 * fade)),
      color: slot.color,
      alpha: slot.alpha * fade,
    });
  }

  update(dt: number): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.life -= dt;
      if (slot.life <= 0) {
        slot.active = false;
        slot.g.visible = false;
        slot.g.clear();
        continue;
      }
      const progress = 1 - slot.life / slot.maxLife;
      this.drawRing(slot, progress);
    }
  }

  clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.g.visible = false;
      slot.g.clear();
    }
  }
}

// ---------------------------------------------------------------------------
// Screen-space weather (snowflakes + wind streaks)
// ---------------------------------------------------------------------------

interface Flake {
  sprite: Sprite;
  u: number;
  v: number;
  speed: number;
  sway: number;
  phase: number;
  size: number;
  alpha: number;
  windFactor: number;
}

interface Streak {
  sprite: Sprite;
  u: number;
  v: number;
  len: number;
  thin: number;
  alpha: number;
  windFactor: number;
  speedFactor: number;
}

export class WeatherSystem {
  readonly container = new Container();
  private readonly snowLayer = new Container();
  private readonly streakLayer = new Container();
  private readonly flakes: Flake[] = [];
  private readonly streaks: Streak[] = [];
  private readonly rng = mulberry32(0x5eed5eed);
  private width = 1;
  private height = 1;

  constructor(flakeTexture: Texture, streakTexture: Texture) {
    this.container.addChild(this.streakLayer, this.snowLayer);
    this.streakLayer.visible = false;
    for (let i = 0; i < MAX_SNOWFLAKES; i++) {
      const sprite = new Sprite(flakeTexture);
      sprite.anchor.set(0.5, 0.5);
      sprite.visible = false;
      this.snowLayer.addChild(sprite);
      const near = this.rng() < 0.28;
      this.flakes.push({
        sprite,
        u: this.rng(),
        v: this.rng(),
        speed: near ? 1.15 + this.rng() * 0.5 : 0.55 + this.rng() * 0.55,
        sway: 3 + this.rng() * 9,
        phase: this.rng() * Math.PI * 2,
        size: near ? 0.95 + this.rng() * 0.55 : 0.5 + this.rng() * 0.45,
        alpha: near ? 0.85 + this.rng() * 0.15 : 0.52 + this.rng() * 0.32,
        windFactor: 0.7 + this.rng() * 0.6,
      });
    }
    for (let i = 0; i < MAX_STREAKS; i++) {
      const sprite = new Sprite(streakTexture);
      sprite.anchor.set(0.5, 0.5);
      sprite.visible = false;
      this.streakLayer.addChild(sprite);
      this.streaks.push({
        sprite,
        u: this.rng(),
        v: this.rng(),
        len: 0.6 + this.rng() * 0.9,
        thin: 0.6 + this.rng() * 0.8,
        alpha: 0.4 + this.rng() * 0.6,
        windFactor: 0.75 + this.rng() * 0.5,
        speedFactor: 0.8 + this.rng() * 0.45,
      });
    }
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
  }

  update(dt: number, time: number, params: WeatherParams, gust: number): void {
    const w = this.width;
    const h = this.height;
    const snowVisible = Math.min(MAX_SNOWFLAKES, params.snowCount);
    const gustSpeed = 1 + gust * 0.75;
    const windX = params.windX * (1 + gust * 0.9);
    const windY = params.windY * (1 + gust * 0.9);
    // Unit wind vector for streaks (fallback: straight down; interior has zero wind & streaks).
    const windLen = Math.hypot(params.windX, params.windY);
    const wux = windLen > 1e-6 ? params.windX / windLen : 0;
    const wuy = windLen > 1e-6 ? params.windY / windLen : 1;

    for (let i = 0; i < MAX_SNOWFLAKES; i++) {
      const flake = this.flakes[i];
      if (!flake) continue;
      const sprite = flake.sprite;
      if (i >= snowVisible) {
        if (sprite.visible) sprite.visible = false;
        continue;
      }
      if (!sprite.visible) sprite.visible = true;
      // Snow drifts strongly along the wind vector (from the igloo toward the players);
      // gravity is only a light downward bias so the wind direction dominates the motion.
      const dy =
        params.snowSpeed * flake.speed * 0.55 * gustSpeed + windY * 0.85 * flake.windFactor;
      const dx = windX * flake.windFactor + Math.cos(time * 0.9 + flake.phase) * 8;
      flake.u += (dx * dt) / w;
      flake.v += (dy * dt) / h;
      if (flake.v > 1.04) {
        flake.v -= 1.08;
        flake.u = this.rng();
      } else if (flake.v < -0.04) {
        flake.v += 1.08;
      }
      if (flake.u < -0.04) {
        flake.u += 1.08;
        flake.v = this.rng();
      } else if (flake.u > 1.04) {
        flake.u -= 1.08;
        flake.v = this.rng();
      }
      const swayX = Math.sin(time * 1.7 + flake.phase) * flake.sway;
      const swayY = Math.cos(time * 1.3 + flake.phase) * flake.sway * 0.5;
      sprite.position.set(flake.u * w + swayX, flake.v * h + swayY);
      sprite.scale.set(flake.size);
      sprite.alpha = flake.alpha * (0.86 + 0.14 * params.storm);
    }

    const streakVisible = Math.min(MAX_STREAKS, params.streakCount);
    this.streakLayer.visible = streakVisible > 0;
    if (streakVisible === 0) return;
    for (let i = 0; i < MAX_STREAKS; i++) {
      const streak = this.streaks[i];
      if (!streak) continue;
      const sprite = streak.sprite;
      if (i >= streakVisible) {
        if (sprite.visible) sprite.visible = false;
        continue;
      }
      if (!sprite.visible) sprite.visible = true;
      // Streaks travel along the wind vector (no vertical baseline) — the whole rain of
      // gust lines visibly streams from the igloo side across the screen.
      const speed = (params.streakSpeed * streak.speedFactor + 80) * gustSpeed;
      const vx = wux * speed * streak.windFactor + 18;
      const vy = wuy * speed * streak.windFactor + 24;
      streak.u += (vx * dt) / w;
      streak.v += (vy * dt) / h;
      if (streak.v > 1.1) {
        streak.v -= 1.2;
        streak.u = this.rng() * 1.15;
      } else if (streak.v < -0.1) {
        streak.v += 1.2;
        streak.u = this.rng() * 1.15;
      }
      if (streak.u < -0.1) {
        streak.u += 1.2;
        streak.v = this.rng();
      } else if (streak.u > 1.1) {
        streak.u -= 1.2;
        streak.v = this.rng();
      }
      const lengthPx = (52 + 125 * params.storm) * streak.len;
      sprite.position.set(streak.u * w, streak.v * h);
      sprite.rotation = Math.atan2(vy, vx);
      sprite.scale.set(lengthPx / 64, (0.65 + 0.85 * params.storm) * streak.thin);
      sprite.alpha = Math.min(0.9, (0.3 + 0.58 * params.storm) * streak.alpha);
    }
  }

  clear(): void {
    for (const flake of this.flakes) flake.sprite.visible = false;
    for (const streak of this.streaks) streak.sprite.visible = false;
  }
}
