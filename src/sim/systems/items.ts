/**
 * Penguin interactions (carry/drop, chests, ground items) and heat motes
 * (docs/spec.md §5.2, §5.4, docs/impl-contracts.md).
 */

import {
  BOSS_PENGUIN_CLAMP,
  CHEST_RANGE,
  FIRE_RADIUS,
  FROZEN_PICKUP_RANGE,
  IGLOO_COLLISION_RADIUS,
  ITEM_PICKUP_RANGE,
  MOTE_HEAL,
  MOTE_PICKUP_RANGE,
  PENGUIN_RADIUS,
} from "../constants";
import { emitEvent } from "../events";
import { getItem } from "../items";
import { distance } from "../math";
import { rollChestItems } from "../roomGen";
import type { GroundItem, Penguin, RunState, SimEvent } from "../types";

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

function nearestInRange<T extends { x: number; y: number }>(
  candidates: readonly T[],
  x: number,
  y: number,
  range: number,
  predicate?: (candidate: T) => boolean,
): T | null {
  let best: T | null = null;
  let bestDist = Infinity;
  for (const candidate of candidates) {
    if (predicate && !predicate(candidate)) continue;
    const d = distance(x, y, candidate.x, candidate.y);
    if (d <= range && d < bestDist) {
      best = candidate;
      bestDist = d;
    }
  }
  return best;
}

function dropCarried(state: RunState, carrier: Penguin, events: SimEvent[]): void {
  const carried = state.penguins.find((q) => q.id === carrier.carryingId);
  carrier.carryingId = null;
  carrier.state = "normal";
  if (!carried) return;
  carried.carriedBy = null;
  carried.state = "frozenSolid";
  const spot = findFreeAdjacentSpot(state, carrier.x, carrier.y);
  carried.x = spot.x;
  carried.y = spot.y;
  emitEvent(state, events, "drop", carried.x, carried.y);
}

function openChest(state: RunState, chestId: string, events: SimEvent[]): boolean {
  const chest = state.chests.find((c) => c.id === chestId);
  if (!chest) return false;
  chest.opened = true;
  const [first, second] = rollChestItems(state.rng);
  const groupId = `chest:${chest.id}`;

  // Forward = chest -> spawn spot (fallback +y); perpendicular in the ground plane.
  const rawFx = chest.spawnX - chest.x;
  const rawFy = chest.spawnY - chest.y;
  const fLen = Math.hypot(rawFx, rawFy);
  const fx = fLen > 1e-9 ? rawFx / fLen : 0;
  const fy = fLen > 1e-9 ? rawFy / fLen : 1;
  const px = -fy;
  const py = fx;

  const offsetsFor = (sign: number): Array<{ x: number; y: number }> => [
    { x: px * 0.45 * sign, y: py * 0.45 * sign },
    { x: px * 0.35 * sign, y: py * 0.35 * sign },
    { x: -px * 0.35 * sign, y: -py * 0.35 * sign },
    { x: fx * 0.35, y: fy * 0.35 },
    { x: -fx * 0.35, y: -fy * 0.35 },
    { x: px * 0.25 * sign, y: py * 0.25 * sign },
    { x: -px * 0.25 * sign, y: -py * 0.25 * sign },
    { x: fx * 0.25, y: fy * 0.25 },
    { x: -fx * 0.25, y: -fy * 0.25 },
    { x: 0, y: 0 },
  ];
  const buildCandidates = (sign: number) =>
    offsetsFor(sign).map((offset, rank) => {
      const x = chest.spawnX + offset.x;
      const y = chest.spawnY + offset.y;
      return { x, y, rank, valid: isSpotFree(state, x, y) };
    });
  const candidates0 = buildCandidates(1);
  const candidates1 = buildCandidates(-1);
  const valid0 = candidates0.filter((c) => c.valid);
  const valid1 = candidates1.filter((c) => c.valid);

  type Candidate = (typeof candidates0)[number];
  interface SpotPair {
    a: Candidate;
    b: Candidate;
    sep: number;
    score: number;
  }
  let best: SpotPair | null = null;
  let fallback: SpotPair | null = null;
  for (const a of valid0) {
    for (const b of valid1) {
      const sep = distance(a.x, a.y, b.x, b.y);
      if (sep < 1e-6) continue;
      const pair: SpotPair = { a, b, sep, score: a.rank + b.rank };
      if (sep >= 0.8 - 1e-9) {
        if (!best || pair.score < best.score) best = pair;
      }
      if (
        !fallback ||
        pair.sep > fallback.sep + 1e-9 ||
        (Math.abs(pair.sep - fallback.sep) <= 1e-9 && pair.score < fallback.score)
      ) {
        fallback = pair;
      }
    }
  }
  const chosen = best ?? fallback;
  let spot0 = { x: candidates0[0].x, y: candidates0[0].y };
  let spot1 = { x: candidates1[0].x, y: candidates1[0].y };
  if (chosen) {
    spot0 = { x: chosen.a.x, y: chosen.a.y };
    spot1 = { x: chosen.b.x, y: chosen.b.y };
  } else if (valid0.length > 0) {
    spot0 = { x: valid0[0].x, y: valid0[0].y };
  } else if (valid1.length > 0) {
    spot1 = { x: valid1[0].x, y: valid1[0].y };
  }

  const spots = [spot0, spot1];
  const itemIds = [first, second];
  for (let i = 0; i < itemIds.length; i++) {
    const spot = spots[i];
    const item: GroundItem = {
      id: state.nextId++,
      itemId: itemIds[i],
      x: spot.x,
      y: spot.y,
      kind: "chest",
      ownerId: null,
      groupId,
      chestId: chest.id,
    };
    state.groundItems.push(item);
  }
  emitEvent(state, events, "chest_open", chest.x, chest.y);
  return true;
}

function pickupGroundItem(state: RunState, p: Penguin, item: GroundItem, events: SimEvent[]): void {
  const def = getItem(item.itemId);
  const oldId = p.equipped[def.slot];
  p.equipped[def.slot] = item.itemId;

  // Remove the picked item and its group peers.
  if (item.kind === "offer") {
    state.groundItems = state.groundItems.filter(
      (g) => g.id !== item.id && !(g.kind === "offer" && g.ownerId === item.ownerId),
    );
  } else if (item.kind === "chest") {
    state.groundItems = state.groundItems.filter(
      (g) => g.id !== item.id && g.groupId !== item.groupId,
    );
  } else {
    state.groundItems = state.groundItems.filter((g) => g.id !== item.id);
  }

  if (oldId !== null) {
    const droppedId = state.nextId++;
    state.groundItems.push({
      id: droppedId,
      itemId: oldId,
      x: p.x,
      y: p.y,
      kind: "dropped",
      ownerId: null,
      groupId: `dropped:${droppedId}`,
      chestId: null,
    });
    emitEvent(state, events, "swap", p.x, p.y);
  } else {
    emitEvent(state, events, "pickup", p.x, p.y);
  }
}

function handlePress(state: RunState, p: Penguin, events: SimEvent[]): void {
  if (p.state === "carrying") {
    dropCarried(state, p, events);
    return;
  }
  if (p.state !== "normal") return;

  // 1. Pick up an adjacent un-carried frozen-solid teammate.
  const frozen = nearestInRange(
    state.penguins,
    p.x,
    p.y,
    FROZEN_PICKUP_RANGE,
    (q) => q.id !== p.id && q.state === "frozenSolid" && q.carriedBy === null,
  );
  if (frozen) {
    p.carryingId = frozen.id;
    p.state = "carrying";
    frozen.carriedBy = p.id;
    frozen.x = p.x;
    frozen.y = p.y;
    emitEvent(state, events, "carry", frozen.x, frozen.y);
    return;
  }

  // 2. Open the nearest closed chest.
  const chest = nearestInRange(state.chests, p.x, p.y, CHEST_RANGE, (c) => !c.opened);
  if (chest) {
    openChest(state, chest.id, events);
    return;
  }

  // 3. Pick up the nearest eligible ground item.
  const item = nearestInRange(state.groundItems, p.x, p.y, ITEM_PICKUP_RANGE, (g) => {
    if (g.kind === "offer") return g.ownerId === p.id;
    return true;
  });
  if (item) {
    pickupGroundItem(state, p, item, events);
  }
}

export function updateInteractions(state: RunState, events: SimEvent[]): void {
  if (state.phase !== "field" && state.phase !== "igloo_interior" && state.phase !== "boss") {
    return;
  }
  for (const p of state.penguins) {
    if (!p.interactPressed) continue;
    handlePress(state, p, events);
  }
}

export function updateMotes(state: RunState, dt: number, events: SimEvent[]): void {
  const remaining: typeof state.motes = [];
  for (const mote of state.motes) {
    mote.ttl -= dt;
    if (mote.ttl <= 0) continue; // expired silently

    let collector: Penguin | null = null;
    let bestDist = Infinity;
    for (const p of state.penguins) {
      if (p.state !== "normal" && p.state !== "carrying") continue;
      const d = distance(p.x, p.y, mote.x, mote.y);
      if (d <= MOTE_PICKUP_RANGE && d < bestDist) {
        collector = p;
        bestDist = d;
      }
    }
    if (!collector) {
      remaining.push(mote);
      continue;
    }
    collector.heat = Math.min(collector.maxHeat, collector.heat + MOTE_HEAL);
    emitEvent(state, events, "heat_mote", mote.x, mote.y);
  }
  state.motes = remaining;
}
