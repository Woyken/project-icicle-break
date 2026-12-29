/**
 * Penguin heat, downed/thaw/frozen transitions (docs/spec.md §5.1–5.2,
 * docs/impl-contracts.md).
 */

import {
  BASE_DRAIN,
  BOSS_LEG_STEP,
  BOSS_PENGUIN_CLAMP,
  DIST_FACTOR_COEF,
  DIST_FACTOR_MAX,
  DIST_FACTOR_MIN,
  FIRE_RADIUS,
  FIRE_REGEN,
  IGLOO_COLLISION_RADIUS,
  LEG_STEP,
  PENGUIN_RADIUS,
  RAMP_RATE,
  SHELTER_RADIUS,
  SHELTER_REGEN,
  THAW_HEAT_FRACTION,
  THAW_RANGE,
  THAW_TIME,
} from "../constants";
import { emitEvent } from "../events";
import { computeStats } from "../items";
import { clamp, distance } from "../math";
import type { Penguin, RunState, SimEvent } from "../types";

function isActive(p: Penguin): boolean {
  return p.state === "normal" || p.state === "carrying";
}

function isSpotFree(state: RunState, x: number, y: number): boolean {
  const r = PENGUIN_RADIUS;
  if (state.phase === "igloo_interior") {
    const width = state.interior?.width ?? 16;
    const height = state.interior?.height ?? 11;
    return x >= r && x <= width - r && y >= r && y <= height - r;
  }
  if (state.phase === "boss") {
    const cx = state.layout.igloo.x;
    const cy = state.layout.igloo.y;
    if (distance(x, y, cx, cy) > BOSS_PENGUIN_CLAMP + 1e-9) return false;
    for (const fire of state.bossFires ?? []) {
      if (distance(x, y, fire.x, fire.y) < FIRE_RADIUS + r) return false;
    }
    return true;
  }
  if (state.phase === "field") {
    for (const o of state.layout.obstacles) {
      if (distance(x, y, o.x, o.y) < o.radius + r) return false;
    }
    if (distance(x, y, state.layout.igloo.x, state.layout.igloo.y) < IGLOO_COLLISION_RADIUS + r) {
      return false;
    }
    for (const fire of state.layout.fires) {
      if (distance(x, y, fire.x, fire.y) < FIRE_RADIUS + r) return false;
    }
    return true;
  }
  return true;
}

/** Deterministic free adjacent spot around (x, y), respecting walls/obstacles/fires/bounds. */
function findFreeAdjacentSpot(state: RunState, x: number, y: number): { x: number; y: number } {
  const radii = [1.0, 1.5, 2.1, 2.8, 3.6, 4.5];
  const steps = 12;
  for (const radius of radii) {
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const cx = x + Math.cos(angle) * radius;
      const cy = y + Math.sin(angle) * radius;
      if (isSpotFree(state, cx, cy)) return { x: cx, y: cy };
    }
  }
  return { x, y };
}

/** Drop the penguin carried by `carrier` at a free adjacent spot and clear the links. */
function dropCarriedPenguin(state: RunState, carrier: Penguin, events: SimEvent[]): void {
  if (carrier.carryingId === null) return;
  const carried = state.penguins.find((q) => q.id === carrier.carryingId);
  carrier.carryingId = null;
  if (!carried) return;
  carried.carriedBy = null;
  carried.state = "frozenSolid";
  const spot = findFreeAdjacentSpot(state, carrier.x, carrier.y);
  carried.x = spot.x;
  carried.y = spot.y;
  emitEvent(state, events, "drop", carried.x, carried.y);
}

export function damagePenguin(
  state: RunState,
  penguin: Penguin,
  amount: number,
  events: SimEvent[],
): void {
  if (!isActive(penguin)) return;
  if (!(amount > 0)) return;
  penguin.heat = Math.max(0, penguin.heat - amount);
  if (penguin.heat > 0) return;

  const frozen = penguin.thawUsed;
  penguin.state = frozen ? "frozenSolid" : "downed";
  penguin.thawUsed = true;
  penguin.thawProgress = 0;
  dropCarriedPenguin(state, penguin, events);
  emitEvent(state, events, frozen ? "frozen" : "downed", penguin.x, penguin.y);
  emitEvent(state, events, "freeze_warning", penguin.x, penguin.y);
}

/** Heat drain/regen rate for an active penguin in field or boss (heat/s). */
function heatRate(state: RunState, p: Penguin): number {
  const stats = computeStats(p.equipped);

  if (state.phase === "field") {
    for (const fire of state.layout.fires) {
      if (distance(p.x, p.y, fire.x, fire.y) <= FIRE_RADIUS) {
        return FIRE_REGEN * stats.regenMult;
      }
    }
    for (const shelter of state.layout.shelters) {
      if (distance(p.x, p.y, shelter.x, shelter.y) <= SHELTER_RADIUS) {
        return SHELTER_REGEN * stats.regenMult;
      }
    }
    const step = LEG_STEP[state.leg] ?? LEG_STEP[1];
    const ramp = 1 + RAMP_RATE * state.legTime;
    const d = distance(p.x, p.y, state.layout.igloo.x, state.layout.igloo.y);
    const f = clamp(
      DIST_FACTOR_MIN + DIST_FACTOR_COEF * (d / state.layout.iglooDist),
      DIST_FACTOR_MIN,
      DIST_FACTOR_MAX,
    );
    return -BASE_DRAIN * step * ramp * f * stats.drainMult;
  }

  // Boss phase: F = 1, fires come from state.bossFires, no shelters.
  for (const fire of state.bossFires ?? []) {
    if (distance(p.x, p.y, fire.x, fire.y) <= FIRE_RADIUS) {
      return FIRE_REGEN * stats.regenMult;
    }
  }
  const ramp = 1 + RAMP_RATE * state.legTime;
  const roar = state.boss && state.boss.state === "roar" ? 2 : 1;
  return -BASE_DRAIN * BOSS_LEG_STEP * ramp * 1 * stats.drainMult * roar;
}

export function updateHeat(state: RunState, dt: number, events: SimEvent[]): void {
  if (state.phase !== "field" && state.phase !== "boss") return;

  for (const p of state.penguins) {
    if (!isActive(p)) continue;
    const rate = heatRate(state, p);
    if (rate < 0) {
      if (dt > 0) damagePenguin(state, p, -rate * dt, events);
    } else if (rate > 0) {
      p.heat = clamp(p.heat + rate * dt, 0, p.maxHeat);
    }
  }

  // Thaw: a continuous normal (non-carrying) thawer within range for 1.5 s.
  const thawers = state.penguins.filter((other) => other.state === "normal");
  for (const p of state.penguins) {
    if (p.state !== "downed") continue;
    let hasThawer = false;
    for (const other of thawers) {
      if (distance(other.x, other.y, p.x, p.y) <= THAW_RANGE) {
        hasThawer = true;
        break;
      }
    }
    if (hasThawer) {
      p.thawProgress += dt;
    } else {
      p.thawProgress = 0;
    }
    if (p.thawProgress >= THAW_TIME) {
      p.state = "normal";
      p.heat = THAW_HEAT_FRACTION * p.maxHeat;
      p.thawUsed = true;
      p.thawProgress = 0;
      emitEvent(state, events, "thaw", p.x, p.y);
    }
  }
}
