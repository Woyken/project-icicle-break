/**
 * Run construction and party helpers (docs/spec.md §2–§3, docs/impl-contracts.md).
 * Pure simulation: no DOM / renderer / network imports.
 */

import { COLORS, MAX_HEAT, MAX_PENGUINS } from "./constants";
import { createEmptyEquipment } from "./items";
import { generateFieldLeg } from "./legGen";
import { clamp, distance, normalize, TAU, type Vec2 } from "./math";
import { createRng, hashSeed, randomSeed } from "./rng";
import { spawnIntervalFor } from "./systems/spawning";
import type { Chest, LegLayout, Penguin, RunState } from "./types";

export interface CreateRunPlayer {
  name?: string;
  colorIndex?: number;
}

export interface CreateRunOptions {
  seed?: number;
  players?: CreateRunPlayer[];
}

/** True while at least one penguin can act (normal or carrying). */
export function hasActivePenguin(state: RunState): boolean {
  for (const p of state.penguins) {
    if (p.state === "normal" || p.state === "carrying") return true;
  }
  return false;
}

/**
 * Deterministic ring placement around a point. A lone penguin stands exactly on the
 * point; multiplayer parties spread evenly on a small ring so they do not stack.
 */
export function placePartyAround(penguins: readonly Penguin[], center: Vec2, radius = 0.9): void {
  const n = penguins.length;
  for (let i = 0; i < n; i++) {
    const p = penguins[i];
    if (!p) continue;
    if (n === 1) {
      p.x = center.x;
      p.y = center.y;
    } else {
      const angle = (i / n) * TAU - Math.PI / 2;
      p.x = center.x + Math.cos(angle) * radius;
      p.y = center.y + Math.sin(angle) * radius;
    }
  }
}

/**
 * Field shelter chests for a leg: 0 or 1 (legGen rolls at most one `fieldChest` per leg).
 * The returned `Chest` is what `systems/items` opens via interact.
 */
export function fieldChestsFor(layout: LegLayout, leg: number): Chest[] {
  const spot = layout.fieldChest;
  if (!spot) return [];
  return [
    {
      id: `field:${leg}`,
      x: spot.x,
      y: spot.y,
      spawnX: spot.spawnX,
      spawnY: spot.spawnY,
      opened: false,
      kind: "field",
    },
  ];
}

/** Point a penguin toward a world position; keeps the previous facing if coincident. */
export function faceToward(p: Penguin, x: number, y: number): void {
  if (distance(p.x, p.y, x, y) <= 1e-9) {
    if (p.facingX === 0 && p.facingY === 0) {
      p.facingX = 0;
      p.facingY = 1;
    }
    return;
  }
  const dir = normalize(x - p.x, y - p.y);
  p.facingX = dir.x;
  p.facingY = dir.y;
}

export function createRun(options?: CreateRunOptions): RunState {
  const seed = (options?.seed ?? randomSeed()) >>> 0;

  const rawPlayers =
    options?.players && options.players.length > 0
      ? options.players.slice(0, MAX_PENGUINS)
      : [{ name: "Pip", colorIndex: 0 }];

  const start: Vec2 = { x: 0, y: 0 };

  // One PRNG stream per leg: generate the layout, then keep using it for simulation.
  const rng = createRng(hashSeed(seed, 1));
  const layout = generateFieldLeg(seed, 1, start, rng);

  const penguins: Penguin[] = rawPlayers.map((player, i) => {
    const name = (player.name ?? "").trim() || (i === 0 ? "Pip" : `Penguin ${i + 1}`);
    const rawColor = player.colorIndex;
    const colorIndex =
      typeof rawColor === "number" && Number.isFinite(rawColor)
        ? clamp(Math.trunc(rawColor), 0, COLORS.length - 1)
        : clamp(i % COLORS.length, 0, COLORS.length - 1);
    return {
      id: i + 1,
      name,
      colorIndex,
      x: start.x,
      y: start.y,
      facingX: 0,
      facingY: 1,
      state: "normal",
      heat: MAX_HEAT,
      maxHeat: MAX_HEAT,
      frostbite: false,
      thawUsed: false,
      thawProgress: 0,
      carryingId: null,
      carriedBy: null,
      equipped: createEmptyEquipment(),
      basicCooldown: 0,
      icicleCooldown: 0,
      attackCount: 0,
      attackAnimTimer: 0,
      attackAnimKind: null,
      interactWasDown: false,
      interactPressed: false,
      spawnTimer: spawnIntervalFor(0),
      knockX: 0,
      knockY: 0,
    };
  });

  placePartyAround(penguins, start);
  for (const p of penguins) faceToward(p, layout.door.x, layout.door.y);

  return {
    seed,
    tick: 0,
    time: 0,
    phase: "field",
    leg: 1,
    legTime: 0,
    rng,
    penguins,
    enemies: [],
    projectiles: [],
    groundItems: [],
    motes: [],
    chests: fieldChestsFor(layout, 1),
    layout,
    interior: null,
    boss: null,
    bossFires: null,
    wrecks: [],
    collapseTimer: 0,
    collapseNext: null,
    spawnBlocked: false,
    igloosReached: 0,
    kills: 0,
    nextId: penguins.length + 1,
    nextEventId: 1,
    result: null,
    inputs: {},
  };
}
