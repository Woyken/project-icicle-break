/**
 * Seeded field-leg and boss-arena generation (docs/spec.md §3.2,
 * docs/impl-contracts.md → legGen.ts). Pure, deterministic per seed + leg.
 */

import {
  BOSS_FIRE_OFFSET,
  CAMPFIRE_EDGE_CLEARANCE,
  CAMPFIRE_LATERAL_MAX,
  CAMPFIRE_LATERAL_MIN,
  CAMPFIRE_MAX,
  CAMPFIRE_MIN,
  CAMPFIRE_SPACING,
  CAMPFIRE_T_JITTER,
  CHEST_CHANCE,
  CHEST_SPAWN_DISTANCE,
  DECORATION_LATERAL,
  DECORATION_MAX,
  DECORATION_MIN,
  DOOR_OFFSET,
  LEG_DISTANCE,
  LEG_DISTANCE_MAX,
  LEG_DISTANCE_MIN,
  OBSTACLE_EDGE_CLEARANCE,
  OBSTACLE_LATERAL,
  OBSTACLE_MAX,
  OBSTACLE_MIN,
  OBSTACLE_POI_CLEARANCE,
  OBSTACLE_RADIUS_MAX,
  OBSTACLE_RADIUS_MIN,
  OBSTACLE_SPACING,
  SHELTER_EDGE_CLEARANCE,
  SHELTER_FIRE_CLEARANCE,
  SHELTER_LATERAL_MAX,
  SHELTER_LATERAL_MIN,
  SHELTER_MAX,
  SHELTER_MIN,
  SHELTER_SPACING,
  SHELTER_T_MAX,
  SHELTER_T_MIN,
} from "./constants";
import { clamp, distance, normalize, TAU } from "./math";
import type { Vec2 } from "./math";
import { createRng, hashSeed, nextRandom, randomInt, randomPick, randomRange } from "./rng";
import type { Rng } from "./rng";
import type {
  ChestSpot,
  Decoration,
  DecorationKind,
  LegLayout,
  Obstacle,
  ObstacleKind,
} from "./types";

const DECORATION_KINDS: readonly DecorationKind[] = ["drift", "twig", "footprints", "shard"];

/** Obstacle kinds follow size bands: slender pines, mid rocks, large ice chunks. */
const OBSTACLE_PINE_MAX_RADIUS = 0.95;
const OBSTACLE_ROCK_MAX_RADIUS = 1.2;

const OBSTACLE_ATTEMPTS = 150;
const FIRE_ATTEMPTS = 200;
const SHELTER_ATTEMPTS = 300;

/** Deterministic sorted-fallback lattices keep constraints satisfiable for every seed. */
const OBSTACLE_FALLBACK_STEP = 2.6;
const OBSTACLE_DENSE_STEP = 0.5;
const SHELTER_FALLBACK_LATERAL = 18;
const DECORATION_END_MARGIN = 10;

function obstacleKindFor(radius: number): ObstacleKind {
  if (radius < OBSTACLE_PINE_MAX_RADIUS) return "pine";
  if (radius < OBSTACLE_ROCK_MAX_RADIUS) return "rock";
  return "ice";
}

/** Centre of the circular door zone: 2.6 tiles from the igloo centre toward the start. */
export function iglooDoorPosition(igloo: Vec2, start: Vec2): Vec2 {
  const dir = normalize(start.x - igloo.x, start.y - igloo.y);
  if (dir.x === 0 && dir.y === 0) {
    // Degenerate start == igloo: deterministic fallback direction (south).
    return { x: igloo.x, y: igloo.y + DOOR_OFFSET };
  }
  return {
    x: igloo.x + dir.x * DOOR_OFFSET,
    y: igloo.y + dir.y * DOOR_OFFSET,
  };
}

/** Two boss campfires opposite each other at 9.5 tiles, perpendicular to the old door side. */
export function generateBossFires(center: Vec2, awayFrom: Vec2): Vec2[] {
  const dir = normalize(awayFrom.x - center.x, awayFrom.y - center.y);
  const degenerate = dir.x === 0 && dir.y === 0;
  const perpX = degenerate ? 1 : -dir.y;
  const perpY = degenerate ? 0 : dir.x;
  return [
    {
      x: center.x + perpX * BOSS_FIRE_OFFSET,
      y: center.y + perpY * BOSS_FIRE_OFFSET,
    },
    {
      x: center.x - perpX * BOSS_FIRE_OFFSET,
      y: center.y - perpY * BOSS_FIRE_OFFSET,
    },
  ];
}

export function generateFieldLeg(seed: number, leg: number, start: Vec2, rng?: Rng): LegLayout {
  const random = rng ?? createRng(hashSeed(seed, leg));
  const sx = start.x;
  const sy = start.y;

  // S → G axis: uniform angle, distance 78 × U(0.9, 1.1).
  const dist = LEG_DISTANCE * randomRange(random, LEG_DISTANCE_MIN, LEG_DISTANCE_MAX);
  const angle = randomRange(random, 0, TAU);
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const perpX = -dirY;
  const perpY = dirX;
  const igloo: Vec2 = { x: sx + dirX * dist, y: sy + dirY * dist };
  const toWorld = (u: number, v: number): Vec2 => ({
    x: sx + dirX * u + perpX * v,
    y: sy + dirY * u + perpY * v,
  });

  // ------------------------------------------------------------------ Fires
  const fireCount = randomInt(random, CAMPFIRE_MIN, CAMPFIRE_MAX);

  const validFire = (p: Vec2, placed: Vec2[]): boolean => {
    if (distance(p.x, p.y, sx, sy) < CAMPFIRE_EDGE_CLEARANCE) return false;
    if (distance(p.x, p.y, igloo.x, igloo.y) < CAMPFIRE_EDGE_CLEARANCE) return false;
    for (const q of placed) {
      if (distance(p.x, p.y, q.x, q.y) < CAMPFIRE_SPACING) return false;
    }
    return true;
  };

  const fallbackFireFor = (baseT: number, placed: Vec2[]): Vec2 | null => {
    for (let step = 0; step <= 7; step++) {
      const deltaPos = step * 0.05;
      const deltas = step === 0 ? [0] : [deltaPos, -deltaPos];
      for (const delta of deltas) {
        const t = clamp(baseT + delta, 0, 1);
        for (let lat = CAMPFIRE_LATERAL_MIN; lat <= CAMPFIRE_LATERAL_MAX + 1e-9; lat += 0.5) {
          for (const side of [1, -1]) {
            const candidate = toWorld(t * dist, side * lat);
            if (validFire(candidate, placed)) return candidate;
          }
        }
      }
    }
    return null;
  };

  const placeFires = (): Vec2[] | null => {
    const placed: Vec2[] = [];
    for (let i = 0; i < fireCount; i++) {
      const baseT = (i + 0.5) / fireCount;
      let point: Vec2 | null = null;
      for (let attempt = 0; attempt < FIRE_ATTEMPTS && point === null; attempt++) {
        const rawT = baseT + randomRange(random, -CAMPFIRE_T_JITTER, CAMPFIRE_T_JITTER);
        const t = clamp(rawT, 0, 1);
        const lat = randomRange(random, CAMPFIRE_LATERAL_MIN, CAMPFIRE_LATERAL_MAX);
        const side = nextRandom(random) < 0.5 ? -1 : 1;
        const candidate = toWorld(t * dist, side * lat);
        if (validFire(candidate, placed)) point = candidate;
      }
      if (point === null) point = fallbackFireFor(baseT, placed);
      if (point === null) return null;
      placed.push(point);
    }
    return placed;
  };

  // Canonical fire layout: base t spacing (jitter 0) and minimum lateral (8).
  // Consecutive fires are ≥ D / fireCount ≥ 17.5 tiles apart and ≥ 9 from S/G.
  const canonicalFires = (): Vec2[] => {
    const placed: Vec2[] = [];
    for (let i = 0; i < fireCount; i++) {
      const t = (i + 0.5) / fireCount;
      const side = i % 2 === 0 ? 1 : -1;
      placed.push(toWorld(t * dist, side * CAMPFIRE_LATERAL_MIN));
    }
    return placed;
  };

  // --------------------------------------------------------------- Shelters
  const shelterCount = randomInt(random, SHELTER_MIN, SHELTER_MAX);

  const validShelter = (p: Vec2, placed: Vec2[], firesIn: Vec2[]): boolean => {
    if (distance(p.x, p.y, sx, sy) < SHELTER_EDGE_CLEARANCE) return false;
    if (distance(p.x, p.y, igloo.x, igloo.y) < SHELTER_EDGE_CLEARANCE) return false;
    for (const f of firesIn) {
      if (distance(p.x, p.y, f.x, f.y) < SHELTER_FIRE_CLEARANCE) return false;
    }
    for (const s of placed) {
      if (distance(p.x, p.y, s.x, s.y) < SHELTER_SPACING) return false;
    }
    return true;
  };

  const placeShelters = (firesIn: Vec2[]): Vec2[] | null => {
    const placed: Vec2[] = [];
    for (let i = 0; i < shelterCount; i++) {
      let point: Vec2 | null = null;
      for (let attempt = 0; attempt < SHELTER_ATTEMPTS && point === null; attempt++) {
        const t = randomRange(random, SHELTER_T_MIN, SHELTER_T_MAX);
        const lat = randomRange(random, SHELTER_LATERAL_MIN, SHELTER_LATERAL_MAX);
        const side = nextRandom(random) < 0.5 ? -1 : 1;
        const candidate = toWorld(t * dist, side * lat);
        if (validShelter(candidate, placed, firesIn)) point = candidate;
      }
      if (point === null) {
        // Deterministic scan over the shelter rectangle.
        for (let t = SHELTER_T_MIN; t <= SHELTER_T_MAX + 1e-9 && point === null; t += 0.02) {
          for (
            let lat = SHELTER_LATERAL_MIN;
            lat <= SHELTER_LATERAL_MAX + 1e-9 && point === null;
            lat += 0.5
          ) {
            for (const side of [1, -1]) {
              const candidate = toWorld(t * dist, side * lat);
              if (validShelter(candidate, placed, firesIn)) {
                point = candidate;
                break;
              }
            }
          }
        }
      }
      if (point === null) return null;
      placed.push(point);
    }
    return placed;
  };

  // Canonical shelters sit 10 tiles further out laterally than canonical fires (|v| = 18
  // vs 8) so they are always ≥ 10 from every fire; two shelters are on opposite sides.
  const canonicalShelters = (): Vec2[] => {
    const placed: Vec2[] = [];
    for (let i = 0; i < shelterCount; i++) {
      const t = shelterCount === 1 ? 0.5 : 0.35 + i * 0.3;
      const side = i % 2 === 0 ? 1 : -1;
      placed.push(toWorld(t * dist, side * SHELTER_FALLBACK_LATERAL));
    }
    return placed;
  };

  const candidateFires = placeFires();
  const candidateShelters = candidateFires ? placeShelters(candidateFires) : null;
  let fires: Vec2[];
  let shelters: Vec2[];
  if (candidateFires !== null && candidateShelters !== null) {
    fires = candidateFires;
    shelters = candidateShelters;
  } else {
    fires = canonicalFires();
    shelters = canonicalShelters();
  }

  // ------------------------------------------------------------------ Chest
  let fieldChest: ChestSpot | null = null;
  if (nextRandom(random) < CHEST_CHANCE) {
    const shelter = randomPick(random, shelters);
    const towardStart = normalize(sx - shelter.x, sy - shelter.y);
    fieldChest = {
      x: shelter.x,
      y: shelter.y,
      spawnX: shelter.x + towardStart.x * CHEST_SPAWN_DISTANCE,
      spawnY: shelter.y + towardStart.y * CHEST_SPAWN_DISTANCE,
    };
  }

  // -------------------------------------------------------------- Obstacles
  const obstacleCount = randomInt(random, OBSTACLE_MIN, OBSTACLE_MAX);
  const pois: Vec2[] = [...fires, ...shelters];
  const obstacles: Obstacle[] = [];

  const validObstacle = (p: Vec2): boolean => {
    if (distance(p.x, p.y, sx, sy) < OBSTACLE_EDGE_CLEARANCE) return false;
    if (distance(p.x, p.y, igloo.x, igloo.y) < OBSTACLE_EDGE_CLEARANCE) return false;
    for (const poi of pois) {
      if (distance(p.x, p.y, poi.x, poi.y) < OBSTACLE_POI_CLEARANCE) return false;
    }
    for (const o of obstacles) {
      if (distance(p.x, p.y, o.x, o.y) < OBSTACLE_SPACING) return false;
    }
    return true;
  };

  const addObstacle = (p: Vec2): void => {
    const radius = randomRange(random, OBSTACLE_RADIUS_MIN, OBSTACLE_RADIUS_MAX);
    obstacles.push({
      id: obstacles.length,
      x: p.x,
      y: p.y,
      radius,
      kind: obstacleKindFor(radius),
      variant: randomInt(random, 0, 2),
      rotation: randomRange(random, 0, TAU),
    });
  };

  for (let i = 0; i < obstacleCount; i++) {
    let point: Vec2 | null = null;
    for (let attempt = 0; attempt < OBSTACLE_ATTEMPTS && point === null; attempt++) {
      const u = randomRange(random, 0, dist);
      const v = randomRange(random, -OBSTACLE_LATERAL, OBSTACLE_LATERAL);
      const candidate = toWorld(u, v);
      if (validObstacle(candidate)) point = candidate;
    }

    if (point === null) {
      // Deterministic lattice (spacing > 2.5) with a per-index offset.
      const offU = (i * 0.37) % OBSTACLE_FALLBACK_STEP;
      const offV = (i * 0.61) % OBSTACLE_FALLBACK_STEP;
      for (let u = offU; u <= dist && point === null; u += OBSTACLE_FALLBACK_STEP) {
        for (
          let v = -OBSTACLE_LATERAL + offV;
          v <= OBSTACLE_LATERAL && point === null;
          v += OBSTACLE_FALLBACK_STEP
        ) {
          const candidate = toWorld(u, v);
          if (validObstacle(candidate)) point = candidate;
        }
      }
    }

    if (point === null) {
      // Ultimate dense scan: guaranteed to find any remaining valid spot in the corridor.
      for (let u = 0; u <= dist && point === null; u += OBSTACLE_DENSE_STEP) {
        for (
          let v = -OBSTACLE_LATERAL;
          v <= OBSTACLE_LATERAL && point === null;
          v += OBSTACLE_DENSE_STEP
        ) {
          const candidate = toWorld(u, v);
          if (validObstacle(candidate)) point = candidate;
        }
      }
    }

    if (point === null) {
      throw new Error("legGen: unable to place obstacle within corridor constraints");
    }
    addObstacle(point);
  }

  // ------------------------------------------------------------ Decorations
  const decorationCount = randomInt(random, DECORATION_MIN, DECORATION_MAX);
  const decorations: Decoration[] = [];
  for (let i = 0; i < decorationCount; i++) {
    const kind = randomPick(random, DECORATION_KINDS);
    const u = randomRange(random, -DECORATION_END_MARGIN, dist + DECORATION_END_MARGIN);
    const v = randomRange(random, -DECORATION_LATERAL, DECORATION_LATERAL);
    const p = toWorld(u, v);
    decorations.push({
      id: i,
      x: p.x,
      y: p.y,
      kind,
      variant: randomInt(random, 0, 3),
      rotation: randomRange(random, 0, TAU),
    });
  }

  return {
    leg,
    seed,
    start: { x: sx, y: sy },
    igloo,
    iglooDist: dist,
    door: iglooDoorPosition(igloo, { x: sx, y: sy }),
    fires,
    shelters,
    obstacles,
    decorations,
    fieldChest,
  };
}
