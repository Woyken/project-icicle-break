/**
 * Seeded RNG helpers. Every run uses a random uint32 seed; each leg derives its own
 * stream with `hash(seed, leg)` so legs are independent and reproducible in tests.
 */

export interface Rng {
  /** Internal mulberry32 state. */
  a: number;
}

export function createRng(seed: number): Rng {
  return { a: seed >>> 0 };
}

/** mulberry32 step; advances `rng` and returns a float in [0, 1). */
export function nextRandom(rng: Rng): number {
  rng.a = (rng.a + 0x6d2b79f5) >>> 0;
  let t = rng.a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Uniform float in [min, max). */
export function randomRange(rng: Rng, min: number, max: number): number {
  return min + (max - min) * nextRandom(rng);
}

/** Uniform integer in [min, max] inclusive. */
export function randomInt(rng: Rng, min: number, max: number): number {
  return Math.floor(randomRange(rng, min, max + 1));
}

export function randomPick<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) throw new Error("randomPick: empty list");
  const value = items[Math.floor(nextRandom(rng) * items.length)];
  if (value === undefined) throw new Error("randomPick: index out of range");
  return value;
}

/** Deterministic per-leg/per-phase seed derivation. */
export function hashSeed(seed: number, leg: number): number {
  let h = (seed ^ Math.imul(leg, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Fresh pseudo-random uint32 seed for a new run. */
export function randomSeed(): number {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const buffer = new Uint32Array(1);
    crypto.getRandomValues(buffer);
    return buffer[0] ?? 1;
  }
  return (Math.floor(Math.random() * 0xffffffff) + 1) >>> 0;
}
