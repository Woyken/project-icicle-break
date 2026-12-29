/**
 * Run phase transitions: igloo entry, interior exit countdown, collapse, boss start
 * and results (docs/spec.md §2, §5.2, §5.4–§5.5, docs/impl-contracts.md).
 * Pure simulation: mutates RunState in place and emits events.
 */

import {
  BOSS_PENGUIN_CLAMP,
  COLLAPSE_TIME,
  DOOR_RADIUS,
  EXIT_COUNTDOWN,
  FIELD_LEGS,
  FIRE_RADIUS,
  FROSTBITE_MAX_HEAT,
  MAX_HEAT,
  OFFER_DISTANCE_FROM_MAT,
  PENGUIN_RADIUS,
  ROOM_CHEST,
  ROOM_CHEST_SPAWN,
} from "./constants";
import { faceToward, fieldChestsFor, placePartyAround } from "./createRun";
import { emitEvent } from "./events";
import { generateBossFires, generateFieldLeg } from "./legGen";
import { distance, normalize, type Vec2 } from "./math";
import { createRng, hashSeed } from "./rng";
import { createInterior, generateOffers, isInExitZone } from "./roomGen";
import { createBoss } from "./systems/boss";
import { spawnIntervalFor } from "./systems/spawning";
import type { CollapseNext, GroundItem, Penguin, RunState, SimEvent } from "./types";

/**
 * Legs 2–3 start at the previous igloo, whose wreck sprite sits on `layout.start`. Shift the
 * party's spawn centre this far toward the new leg's door so nobody starts hidden behind the
 * wreck, and keep the party ring small enough to stay clear of the old dome footprint.
 */
const NEXT_LEG_SPAWN_OFFSET = 3.0;
const NEXT_LEG_SPAWN_RING_RADIUS = 0.55;

function isMobile(p: Penguin): boolean {
  return p.state === "normal" || p.state === "carrying";
}

function exitCenter(state: RunState): Vec2 {
  const exit = state.interior?.exit ?? { x: 0, y: 0, w: 0, h: 0 };
  return { x: exit.x + exit.w / 2, y: exit.y + exit.h / 2 };
}

function resetLegMotion(p: Penguin): void {
  p.thawUsed = false;
  p.thawProgress = 0;
  p.carryingId = null;
  p.carriedBy = null;
  p.basicCooldown = 0;
  p.icicleCooldown = 0;
  p.attackAnimTimer = 0;
  p.attackAnimKind = null;
  p.knockX = 0;
  p.knockY = 0;
  p.spawnTimer = spawnIntervalFor(0);
}

function resetForSpawn(p: Penguin): void {
  p.maxHeat = p.frostbite ? FROSTBITE_MAX_HEAT : MAX_HEAT;
  p.heat = p.maxHeat;
  p.state = "normal";
  resetLegMotion(p);
}

function clearFieldEntities(state: RunState): void {
  state.enemies = [];
  state.projectiles = [];
  state.groundItems = [];
  state.motes = [];
  state.chests = [];
}

function addWreck(state: RunState, pos: Vec2): void {
  if (state.wrecks.some((w) => Math.abs(w.x - pos.x) < 1e-9 && Math.abs(w.y - pos.y) < 1e-9)) {
    return;
  }
  state.wrecks.push({ x: pos.x, y: pos.y });
}

/**
 * Igloo entry check: true the moment every mobile penguin (normal or carrying) is inside
 * the door zone and there is at least one mobile penguin.
 */
export function checkIglooEntry(state: RunState): boolean {
  if (state.phase !== "field") return false;
  const door = state.layout.door;
  let mobile = 0;
  for (const p of state.penguins) {
    if (!isMobile(p)) continue;
    mobile++;
    if (distance(p.x, p.y, door.x, door.y) > DOOR_RADIUS) return false;
  }
  return mobile > 0;
}

/**
 * Load the igloo interior. Active penguins arrive normally; a carried penguin also arrives
 * normally via its carrier. Every non-active (downed / frozenSolid / disconnected) penguin
 * faints: normal state, frostbite for the next leg (maxHeat 75, heat 75).
 */
export function enterIgloo(state: RunState, events: SimEvent[]): void {
  void events;
  const interior = createInterior(
    state.penguins.map((p) => p.id),
    state.rng,
  );
  interior.exitTimer = EXIT_COUNTDOWN;
  interior.exitRunning = false;
  interior.exitTickSound = -1;

  const offers: GroundItem[] = [];
  for (const p of state.penguins) {
    // Carried penguins are frozenSolid with carriedBy set to the carrier; only that state
    // counts as arriving normally via the carrier (a stale link on a downed penguin does not).
    const arrived = isMobile(p) || (p.state === "frozenSolid" && p.carriedBy !== null);
    p.state = "normal";
    if (arrived) {
      p.frostbite = false;
      p.maxHeat = MAX_HEAT;
      p.heat = MAX_HEAT;
    } else {
      p.frostbite = true;
      p.maxHeat = FROSTBITE_MAX_HEAT;
      p.heat = FROSTBITE_MAX_HEAT;
    }
    resetLegMotion(p);

    // Arrive on the bottom entry mat and face into the room toward this penguin's mat/offers.
    const entrySpots = interior.entrySpots ?? {};
    const entry = interior.entry ?? {
      x: interior.width / 2,
      y: interior.height - 1.5,
      radius: 1.6,
    };
    const entrySpot = entrySpots[p.id] ?? entry;
    p.x = entrySpot.x;
    p.y = entrySpot.y;
    const mat = interior.mats[p.id];
    if (mat) faceToward(p, mat.x, mat.y);
    else faceToward(p, interior.width / 2, interior.height / 2);

    const offerIds = generateOffers(p.equipped, state.rng);
    const spots = interior.offerSpots[p.id] ?? [];
    for (let i = 0; i < offerIds.length; i++) {
      const itemId = offerIds[i];
      if (!itemId) continue;
      const spot = spots[i] ?? { x: mat.x, y: mat.y + OFFER_DISTANCE_FROM_MAT };
      offers.push({
        id: state.nextId++,
        itemId,
        x: spot.x,
        y: spot.y,
        kind: "offer",
        ownerId: p.id,
        groupId: `offer:${p.id}`,
        chestId: null,
      });
    }
  }

  clearFieldEntities(state);
  state.groundItems = offers;
  state.chests = [
    {
      id: "interior_chest",
      x: ROOM_CHEST.x,
      y: ROOM_CHEST.y,
      spawnX: ROOM_CHEST_SPAWN.x,
      spawnY: ROOM_CHEST_SPAWN.y,
      opened: false,
      kind: "interior",
    },
  ];
  state.interior = interior;
  state.boss = null;
  state.bossFires = null;
  state.collapseTimer = 0;
  state.collapseNext = null;
  state.spawnBlocked = false;
  state.igloosReached += 1;
  state.phase = "igloo_interior";
}

/**
 * Interior exit rules: all in the zone → instant exit; strict majority in the zone → 10 s
 * countdown (ticks emitted for 10..1); majority breaks → stop and reset to 10.
 */
export function updateInteriorExit(state: RunState, dt: number, events: SimEvent[]): void {
  if (state.phase !== "igloo_interior" || !state.interior) return;
  const interior = state.interior;
  const total = state.penguins.length;
  if (total <= 0) return;

  let inside = 0;
  for (const p of state.penguins) {
    if (isInExitZone(interior, p.x, p.y)) inside++;
  }
  const center = exitCenter(state);
  const next: CollapseNext = state.leg >= FIELD_LEGS ? "boss" : "field";

  if (inside === total) {
    interior.exitRunning = false;
    interior.exitTimer = 0;
    interior.exitTickSound = -1;
    emitEvent(state, events, "exit_fire", center.x, center.y);
    startCollapse(state, next, events);
    return;
  }

  if (inside > total / 2) {
    if (!interior.exitRunning) {
      interior.exitRunning = true;
      interior.exitTimer = EXIT_COUNTDOWN;
      interior.exitTickSound = -1;
    }
    interior.exitTimer -= dt;
    const display = Math.ceil(interior.exitTimer);
    if (display > 0 && display !== interior.exitTickSound) {
      interior.exitTickSound = display;
      emitEvent(state, events, "exit_timer", center.x, center.y, display);
    }
    if (interior.exitTimer <= 0) {
      interior.exitTimer = 0;
      interior.exitRunning = false;
      interior.exitTickSound = -1;
      emitEvent(state, events, "exit_fire", center.x, center.y);
      startCollapse(state, next, events);
    }
    return;
  }

  // Majority broken (or never established): stop and reset the countdown.
  interior.exitRunning = false;
  interior.exitTimer = EXIT_COUNTDOWN;
  interior.exitTickSound = -1;
}

/** Begin the ~2.2 s igloo collapse; the igloo becomes a wreck and the room is cleared. */
export function startCollapse(state: RunState, next: CollapseNext, events: SimEvent[]): void {
  const igloo = state.layout.igloo;
  addWreck(state, igloo);
  state.phase = "collapse";
  state.collapseTimer = COLLAPSE_TIME;
  state.collapseNext = next;
  state.interior = null;
  clearFieldEntities(state);
  state.boss = null;
  state.spawnBlocked = false;
  emitEvent(state, events, "collapse", igloo.x, igloo.y);
}

/** Advance the collapse timer; on expiry start the next field leg or the boss fight. */
export function updateCollapse(state: RunState, dt: number, events: SimEvent[]): void {
  if (state.phase !== "collapse") return;
  state.collapseTimer -= dt;
  if (state.collapseTimer > 0) return;
  state.collapseTimer = 0;

  const next: CollapseNext = state.collapseNext ?? (state.leg >= FIELD_LEGS ? "boss" : "field");
  state.collapseNext = null;

  if (next === "boss") {
    beginBoss(state, events);
    return;
  }

  const start: Vec2 = { x: state.layout.igloo.x, y: state.layout.igloo.y };
  state.leg = Math.min(state.leg + 1, FIELD_LEGS);
  const rng = createRng(hashSeed(state.seed, state.leg));
  const layout = generateFieldLeg(state.seed, state.leg, start, rng);
  state.rng = rng;
  state.layout = layout;

  for (const p of state.penguins) resetForSpawn(p);
  // Spawn centre sits ~3 tiles from the old igloo wreck toward the NEW leg's door.
  const toDoor = normalize(layout.door.x - start.x, layout.door.y - start.y);
  const spawnCenter: Vec2 = {
    x: start.x + toDoor.x * NEXT_LEG_SPAWN_OFFSET,
    y: start.y + toDoor.y * NEXT_LEG_SPAWN_OFFSET,
  };
  placePartyAround(state.penguins, spawnCenter, NEXT_LEG_SPAWN_RING_RADIUS);
  for (const p of state.penguins) faceToward(p, layout.door.x, layout.door.y);

  clearFieldEntities(state);
  state.chests = fieldChestsFor(layout, state.leg);
  state.interior = null;
  state.boss = null;
  state.bossFires = null;
  state.legTime = 0;
  state.spawnBlocked = false;
  state.phase = "field";
}

function bossSpawnSpot(center: Vec2, angle: number, fires: readonly Vec2[]): Vec2 {
  const radii = [5.5, 5.0, 6.0, 4.5, 6.5];
  const angleOffsets = [0, 0.2, -0.2, 0.4, -0.4, 0.7, -0.7, 1.0, -1.0];
  for (const r of radii) {
    if (r > BOSS_PENGUIN_CLAMP - PENGUIN_RADIUS) continue;
    for (const da of angleOffsets) {
      const a = angle + da;
      const x = center.x + Math.cos(a) * r;
      const y = center.y + Math.sin(a) * r;
      if (fires.some((f) => distance(x, y, f.x, f.y) < FIRE_RADIUS + PENGUIN_RADIUS)) continue;
      return { x, y };
    }
  }
  return { x: center.x + Math.cos(angle) * 5.5, y: center.y + Math.sin(angle) * 5.5 };
}

/** Set up the boss fight at the leg-3 igloo wreck (arena centre). */
export function beginBoss(state: RunState, events: SimEvent[]): void {
  void events;
  const center: Vec2 = { x: state.layout.igloo.x, y: state.layout.igloo.y };
  const oldDoor: Vec2 = { x: state.layout.door.x, y: state.layout.door.y };

  state.phase = "boss";
  state.leg = FIELD_LEGS;
  state.legTime = 0;
  // The boss arena has no obstacles: drop the leg-3 field obstacles from layout/render data
  // (keep fires/shelters/decorations/igloo/door data as-is; bossFires carries the arena fires).
  state.layout = { ...state.layout, obstacles: [] };
  clearFieldEntities(state);
  state.interior = null;
  state.spawnBlocked = false;
  state.collapseTimer = 0;
  state.collapseNext = null;
  addWreck(state, center);

  const rng = createRng(hashSeed(state.seed, 4));
  state.rng = rng;
  const fires = generateBossFires(center, oldDoor);
  state.bossFires = fires;
  state.boss = createBoss(center, rng);

  let baseAngle = Math.atan2(oldDoor.y - center.y, oldDoor.x - center.x);
  if (!Number.isFinite(baseAngle)) baseAngle = 0;
  const n = state.penguins.length;
  const arcSpread = n <= 1 ? 0 : Math.min(1.2, 0.45 * (n - 1));

  for (let i = 0; i < n; i++) {
    const p = state.penguins[i];
    if (!p) continue;
    const offset = n <= 1 ? 0 : (i / (n - 1) - 0.5) * arcSpread;
    const spot = bossSpawnSpot(center, baseAngle + offset, fires);
    p.x = spot.x;
    p.y = spot.y;
    resetForSpawn(p);
    faceToward(p, center.x, center.y);
  }
}

/**
 * Finish the run (victory or wipe). Idempotent: ignored once the phase is already results.
 */
export function finishRun(state: RunState, victory: boolean, events: SimEvent[]): void {
  if (state.phase === "results") return;
  state.phase = "results";
  state.result = {
    victory,
    runTime: state.time,
    igloosReached: state.igloosReached,
    kills: state.kills,
  };
  let cx: number;
  let cy: number;
  if (state.penguins.length > 0) {
    cx = 0;
    cy = 0;
    for (const p of state.penguins) {
      cx += p.x;
      cy += p.y;
    }
    cx /= state.penguins.length;
    cy /= state.penguins.length;
  } else {
    cx = state.layout.igloo.x;
    cy = state.layout.igloo.y;
  }
  emitEvent(state, events, victory ? "victory" : "wipe", cx, cy);
}
