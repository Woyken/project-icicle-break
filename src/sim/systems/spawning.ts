/**
 * Field enemy spawning (docs/spec.md §5.6, docs/impl-contracts.md).
 * Pure simulation: mutates RunState in place; no DOM / renderer / network imports.
 */

import {
  FIRE_RADIUS,
  FLEA_HP,
  LIVE_ENEMY_PAUSE,
  LIVE_ENEMY_RESUME,
  SHAMAN_CAST_INTERVAL,
  SHAMAN_HP,
  SPAWN_ATTEMPTS,
  SPAWN_BASE_INTERVAL,
  SPAWN_IGLOO_CLEARANCE,
  SPAWN_INTERVAL_RAMP,
  SPAWN_MIN_INTERVAL,
  SPAWN_OBSTACLE_PAD,
  SPAWN_RING_RADIUS,
  THIEF_HP,
} from "../constants";
import { distance, TAU } from "../math";
import { nextRandom, type Rng } from "../rng";
import type { Enemy, EnemyType, RunState, SimEvent } from "../types";

export interface SpawnWeights {
  flea: number;
  thief: number;
  shaman: number;
}

/** Buckets: 0 = [0, 15), 1 = [15, 40), 2 = [40, ∞). Boundaries belong to the later bucket. */
export const SPAWN_WEIGHT_TABLE: Record<number, readonly SpawnWeights[]> = {
  1: [
    { flea: 100, thief: 0, shaman: 0 },
    { flea: 80, thief: 20, shaman: 0 },
    { flea: 65, thief: 20, shaman: 15 },
  ],
  2: [
    { flea: 85, thief: 15, shaman: 0 },
    { flea: 65, thief: 20, shaman: 15 },
    { flea: 50, thief: 25, shaman: 25 },
  ],
  3: [
    { flea: 70, thief: 15, shaman: 15 },
    { flea: 50, thief: 25, shaman: 25 },
    { flea: 50, thief: 25, shaman: 25 },
  ],
};

/** Spawn interval: max(0.6, 2.2 - 0.025 * legTime) seconds. */
export function spawnIntervalFor(legTime: number): number {
  return Math.max(SPAWN_MIN_INTERVAL, SPAWN_BASE_INTERVAL - SPAWN_INTERVAL_RAMP * legTime);
}

export function spawnBucketFor(legTime: number): 0 | 1 | 2 {
  if (legTime < 15) return 0;
  if (legTime < 40) return 1;
  return 2;
}

export function spawnWeightsFor(leg: number, legTime: number): SpawnWeights {
  const table = SPAWN_WEIGHT_TABLE[leg] ?? SPAWN_WEIGHT_TABLE[3];
  const bucket = table?.[spawnBucketFor(legTime)] ?? { flea: 50, thief: 25, shaman: 25 };
  return { ...bucket };
}

/** Roll an enemy type from the leg/legTime weights, consuming one rng draw. */
export function pickSpawnType(rng: Rng, leg: number, legTime: number): EnemyType {
  const w = spawnWeightsFor(leg, legTime);
  const roll = nextRandom(rng) * 100;
  if (roll < w.flea) return "flea";
  if (roll < w.flea + w.thief) return "thief";
  return "shaman";
}

function hpFor(type: EnemyType): number {
  switch (type) {
    case "flea":
      return FLEA_HP;
    case "thief":
      return THIEF_HP;
    case "shaman":
      return SHAMAN_HP;
  }
}

function isRejectedSpawn(state: RunState, x: number, y: number): boolean {
  const layout = state.layout;
  for (const o of layout.obstacles) {
    if (distance(x, y, o.x, o.y) < o.radius + SPAWN_OBSTACLE_PAD) return true;
  }
  for (const fire of layout.fires) {
    if (distance(x, y, fire.x, fire.y) < FIRE_RADIUS) return true;
  }
  if (distance(x, y, layout.igloo.x, layout.igloo.y) < SPAWN_IGLOO_CLEARANCE) return true;
  return false;
}

function trySpawnNear(state: RunState, px: number, py: number): Enemy | null {
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
    const angle = nextRandom(state.rng) * TAU;
    const x = px + Math.cos(angle) * SPAWN_RING_RADIUS;
    const y = py + Math.sin(angle) * SPAWN_RING_RADIUS;
    if (isRejectedSpawn(state, x, y)) continue;

    const type = pickSpawnType(state.rng, state.leg, state.legTime);
    const hp = hpFor(type);
    const enemy: Enemy = {
      id: state.nextId++,
      type,
      x,
      y,
      hp,
      maxHp: hp,
      state: "chase",
      targetId: null,
      attackTimer: type === "shaman" ? SHAMAN_CAST_INTERVAL : 0,
      fleeTimer: 0,
      stealing: false,
      telegraph: false,
      knockX: 0,
      knockY: 0,
      chillFactor: 0,
      chillTimer: 0,
      farTimer: 0,
      isAdd: false,
    };
    state.enemies.push(enemy);
    return enemy;
  }
  return null;
}

export function updateSpawning(state: RunState, dt: number, events: SimEvent[]): void {
  void events;
  if (state.phase !== "field") return;

  // Live field enemies = non-add enemies (boss adds do not exist in field, but be explicit).
  let live = 0;
  for (const enemy of state.enemies) {
    if (!enemy.isAdd) live++;
  }

  // Hysteresis: block at >= 300, resume below 270.
  if (state.spawnBlocked) {
    if (live < LIVE_ENEMY_RESUME) state.spawnBlocked = false;
  } else if (live >= LIVE_ENEMY_PAUSE) {
    state.spawnBlocked = true;
  }

  for (const p of state.penguins) {
    if (p.state !== "normal" && p.state !== "carrying") continue;
    p.spawnTimer -= dt;
    if (p.spawnTimer > 0) continue;

    // Every event resets the timer to the interval for the current leg time, even if skipped.
    p.spawnTimer = spawnIntervalFor(state.legTime);
    if (state.spawnBlocked) continue;

    const spawned = trySpawnNear(state, p.x, p.y);
    if (spawned) {
      live++;
      if (!state.spawnBlocked && live >= LIVE_ENEMY_PAUSE) state.spawnBlocked = true;
    }
  }
}
