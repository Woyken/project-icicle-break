/**
 * Igloo interior geometry, offer rolls and chest rolls (docs/spec.md §3.2, §5.4,
 * docs/impl-contracts.md → roomGen.ts). Pure and deterministic with the passed Rng.
 */

import {
  EXIT_COUNTDOWN,
  INTERIOR_HEIGHT,
  INTERIOR_WIDTH,
  OFFER_COUNT,
  OFFER_DISTANCE_FROM_MAT,
  OFFER_EMPTY_CHANCE,
  ROOM_ENTRY,
  ROOM_EXIT,
  SPAWN_BASE_INTERVAL,
  SPAWN_INTERVAL_RAMP,
  SPAWN_MIN_INTERVAL,
} from "./constants";
import { emptySlotPool, filledSlotPool, ITEM_IDS } from "./items";
import { nextRandom } from "./rng";
import type { Rng } from "./rng";
import type { Vec2 } from "./math";
import type { Equipment, InteriorState, ItemId } from "./types";

/**
 * Mat layouts per party size: one or two rows around the room centre, never clumped.
 * Multi-row layouts list the back row first, then the front (south) row.
 */
const FALLBACK_ROW: readonly Vec2[] = [{ x: INTERIOR_WIDTH / 2, y: 4.8 }];
const MAT_SLOTS: Readonly<Record<number, readonly Vec2[] | undefined>> = {
  1: [{ x: 8, y: 4.8 }],
  2: [
    { x: 5.0, y: 5.2 },
    { x: 11.0, y: 5.2 },
  ],
  3: [
    { x: 3.6, y: 5.2 },
    { x: 8.0, y: 5.2 },
    { x: 12.4, y: 5.2 },
  ],
  4: [
    { x: 5.0, y: 3.5 },
    { x: 11.0, y: 3.5 },
    { x: 5.0, y: 6.3 },
    { x: 11.0, y: 6.3 },
  ],
  // Back row is nudged right so it clears the top-side exit mat.
  5: [
    { x: 4.75, y: 3.4 },
    { x: 8.5, y: 3.4 },
    { x: 12.25, y: 3.4 },
    { x: 5.2, y: 6.3 },
    { x: 10.8, y: 6.3 },
  ],
  6: [
    { x: 4.75, y: 3.4 },
    { x: 8.5, y: 3.4 },
    { x: 12.25, y: 3.4 },
    { x: 3.6, y: 6.3 },
    { x: 8.0, y: 6.3 },
    { x: 12.4, y: 6.3 },
  ],
};

/** Offer fan relative to its mat: wide enough that the three 48px icons read as separate choices. */
const OFFER_ARC: readonly Vec2[] = [
  { x: -1.15, y: 1.0 },
  { x: 0, y: OFFER_DISTANCE_FROM_MAT },
  { x: 1.15, y: 1.0 },
];

/**
 * Arrival formation around the bottom entry mat (offsets relative to ROOM_ENTRY).
 * Back rows (closer to the room) come first, matching the mat ordering.
 */
const FALLBACK_ENTRY_ROW: readonly Vec2[] = [{ x: 0, y: 0 }];
const ENTRY_SLOTS: Readonly<Record<number, readonly Vec2[] | undefined>> = {
  1: [{ x: 0, y: 0 }],
  2: [
    { x: -0.85, y: 0 },
    { x: 0.85, y: 0 },
  ],
  3: [
    { x: -1.25, y: 0 },
    { x: 0, y: 0 },
    { x: 1.25, y: 0 },
  ],
  4: [
    { x: -0.9, y: -0.55 },
    { x: 0.9, y: -0.55 },
    { x: -0.9, y: 0.55 },
    { x: 0.9, y: 0.55 },
  ],
  5: [
    { x: -1.25, y: -0.55 },
    { x: 0, y: -0.55 },
    { x: 1.25, y: -0.55 },
    { x: -0.65, y: 0.55 },
    { x: 0.65, y: 0.55 },
  ],
  6: [
    { x: -1.25, y: -0.55 },
    { x: 0, y: -0.55 },
    { x: 1.25, y: -0.55 },
    { x: -1.25, y: 0.55 },
    { x: 0, y: 0.55 },
    { x: 1.25, y: 0.55 },
  ],
};

function slotsForParty(partySize: number): readonly Vec2[] {
  const size = Math.min(Math.max(Math.floor(partySize), 1), 6);
  return MAT_SLOTS[size] ?? FALLBACK_ROW;
}

function entrySlotsForParty(partySize: number): readonly Vec2[] {
  const size = Math.min(Math.max(Math.floor(partySize), 1), 6);
  return ENTRY_SLOTS[size] ?? FALLBACK_ENTRY_ROW;
}

/**
 * Arrival position for penguin `index` in a party of `partySize`, around the bottom-side
 * entry mat. Back-row slots are assigned first, then front-row slots.
 */
export function entrySpotFor(index: number, partySize: number): Vec2 {
  const slots = entrySlotsForParty(partySize);
  const slotIndex = Math.min(Math.max(Math.floor(index), 0), slots.length - 1);
  const offset = slots[slotIndex] ?? FALLBACK_ENTRY_ROW[0] ?? { x: 0, y: 0 };
  return { x: ROOM_ENTRY.x + offset.x, y: ROOM_ENTRY.y + offset.y };
}

/**
 * Mat position for penguin `index` in a party of `partySize`: rows are assigned in index
 * order (back row first, then the front row), so offers of different penguins do not interleave.
 */
export function matPosition(index: number, partySize: number): Vec2 {
  const slots = slotsForParty(partySize);
  const slotIndex = Math.min(Math.max(Math.floor(index), 0), slots.length - 1);
  const slot = slots[slotIndex] ?? FALLBACK_ROW[0] ?? { x: 8, y: 4.8 };
  return { x: slot.x, y: slot.y };
}

export function createInterior(penguinIds: number[], rng?: Rng): InteriorState {
  // Interior layout is fixed; rng is accepted for API symmetry with other generators.
  void rng;
  const partySize = penguinIds.length;
  const mats: Record<number, Vec2> = {};
  const offerSpots: Record<number, Vec2[]> = {};
  const entrySpots: Record<number, Vec2> = {};
  penguinIds.forEach((id, index) => {
    const mat = matPosition(index, partySize);
    mats[id] = mat;
    offerSpots[id] = OFFER_ARC.slice(0, OFFER_COUNT).map((offset) => ({
      x: mat.x + offset.x,
      y: mat.y + offset.y,
    }));
    entrySpots[id] = entrySpotFor(index, partySize);
  });
  return {
    width: INTERIOR_WIDTH,
    height: INTERIOR_HEIGHT,
    mats,
    offerSpots,
    entry: { ...ROOM_ENTRY },
    entrySpots,
    exit: { ...ROOM_EXIT },
    exitTimer: EXIT_COUNTDOWN,
    exitRunning: false,
    exitTickSound: -1,
  };
}

/** Point-in-rectangle test against the interior exit zone (bounds inclusive). */
export function isInExitZone(interior: InteriorState, x: number, y: number): boolean {
  const exit = interior.exit;
  return x >= exit.x && x <= exit.x + exit.w && y >= exit.y && y <= exit.y + exit.h;
}

function takeFromPool(pool: ItemId[], rng: Rng): ItemId {
  const index = Math.floor(nextRandom(rng) * pool.length);
  const [picked] = pool.splice(index, 1);
  if (picked === undefined) throw new Error("generateOffers: empty item pool");
  return picked;
}

/**
 * 3 distinct personal offers. The first targets an empty slot whenever any slot is empty;
 * each later offer draws from the remaining empty-slot pool with probability 0.75 when that
 * pool still has an unused item, otherwise from the filled-slot pool (falling back to the
 * other pool when one is exhausted).
 */
export function generateOffers(equipment: Equipment, rng: Rng): ItemId[] {
  const emptyPool: ItemId[] = emptySlotPool(equipment).map((item) => item.id);
  const filledPool: ItemId[] = filledSlotPool(equipment).map((item) => item.id);
  const offers: ItemId[] = [];

  if (emptyPool.length > 0) offers.push(takeFromPool(emptyPool, rng));
  else if (filledPool.length > 0) offers.push(takeFromPool(filledPool, rng));

  while (offers.length < OFFER_COUNT) {
    const emptyAvailable = emptyPool.length > 0;
    const filledAvailable = filledPool.length > 0;
    if (!emptyAvailable && !filledAvailable) {
      throw new Error("generateOffers: item pool exhausted");
    }
    let fromEmpty: boolean;
    if (emptyAvailable && filledAvailable) {
      fromEmpty = nextRandom(rng) < OFFER_EMPTY_CHANCE;
    } else {
      fromEmpty = emptyAvailable;
    }
    offers.push(takeFromPool(fromEmpty ? emptyPool : filledPool, rng));
  }

  return offers;
}

/** Two distinct random item definitions from the 18-item pool (interior chest). */
export function rollChestItems(rng: Rng): [ItemId, ItemId] {
  const firstIndex = Math.floor(nextRandom(rng) * ITEM_IDS.length);
  const first = ITEM_IDS[firstIndex];
  if (first === undefined) throw new Error("rollChestItems: empty item pool");

  let secondIndex = Math.floor(nextRandom(rng) * (ITEM_IDS.length - 1));
  if (secondIndex >= firstIndex) secondIndex += 1;
  const second = ITEM_IDS[secondIndex];
  if (second === undefined) throw new Error("rollChestItems: invalid second item");

  return [first, second];
}

/** Per-penguin field spawn interval: max(0.6, 2.2 − 0.025 × t_leg) seconds. */
export function spawnIntervalFor(legTime: number): number {
  return Math.max(SPAWN_MIN_INTERVAL, SPAWN_BASE_INTERVAL - SPAWN_INTERVAL_RAMP * legTime);
}
