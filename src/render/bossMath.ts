/**
 * Pure boss-arena geometry helpers for the renderer. Mirrors the sim's charge rules so
 * the telegraph lane stops where the boss will actually stop (arena clamp + campfires).
 */

import { BOSS_CHARGE_DISTANCE, BOSS_CLAMP, BOSS_RADIUS, FIRE_RADIUS } from "../sim/constants";

export interface CircleLike {
  x: number;
  y: number;
}

/** Sim: boss centres stop at BOSS_CLAMP from the arena centre and FIRE_RADIUS + BOSS_RADIUS from fires. */
export const CHARGE_ARENA_RADIUS = BOSS_CLAMP;
export const CHARGE_FIRE_STOP_RADIUS = FIRE_RADIUS + BOSS_RADIUS;

export interface ChargeLaneOptions {
  arenaRadius?: number;
  fireRadius?: number;
  maxDistance?: number;
}

/**
 * How far a charge started at `(bx, by)` along unit direction `(dirX, dirY)` can travel
 * before hitting the arena clamp circle or a campfire's exclusion circle (or running out
 * of charge distance). Returns a distance in tiles, clamped to [0, maxDistance].
 */
export function chargeLaneLength(
  bx: number,
  by: number,
  dirX: number,
  dirY: number,
  arena: CircleLike,
  fires: readonly CircleLike[],
  opts: ChargeLaneOptions = {},
): number {
  const len = Math.hypot(dirX, dirY);
  if (!(len > 1e-9)) return 0;
  const dx = dirX / len;
  const dy = dirY / len;
  const maxDistance = opts.maxDistance ?? BOSS_CHARGE_DISTANCE;
  const arenaRadius = opts.arenaRadius ?? CHARGE_ARENA_RADIUS;
  const fireRadius = opts.fireRadius ?? CHARGE_FIRE_STOP_RADIUS;
  let allowed = maxDistance;

  // Arena boundary: if already inside the clamp circle, stop at the point where the ray leaves it.
  {
    const px = bx - arena.x;
    const py = by - arena.y;
    const b = px * dx + py * dy;
    const c = px * px + py * py - arenaRadius * arenaRadius;
    if (c >= 0) {
      // On / outside the boundary and pointing away (or along it): no lane.
      if (b >= 0) return 0;
      // Pointing back inside: enters the circle; lane ends at the boundary hit.
      const disc = b * b - c;
      if (disc <= 0) return 0;
      const tEnter = -b - Math.sqrt(disc);
      allowed = Math.min(allowed, Math.max(0, tEnter));
    } else {
      const disc = b * b - c;
      if (disc > 0) {
        const tExit = -b + Math.sqrt(disc);
        allowed = Math.min(allowed, Math.max(0, tExit));
      }
    }
  }

  // Campfires: stop at the first entry into a fire's exclusion circle (radius 4.5 tiles).
  for (const fire of fires) {
    const px = bx - fire.x;
    const py = by - fire.y;
    const c = px * px + py * py - fireRadius * fireRadius;
    if (c < 0) return 0; // already inside a fire zone
    const b = px * dx + py * dy;
    if (b >= 0) continue; // moving away from this fire
    const disc = b * b - c;
    if (disc <= 0) continue;
    const tEntry = -b - Math.sqrt(disc);
    if (tEntry < allowed) allowed = Math.max(0, tEntry);
  }

  return Math.max(0, Math.min(maxDistance, allowed));
}
