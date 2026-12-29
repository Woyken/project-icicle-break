import { describe, expect, it } from "vite-plus/test";
import {
  EXIT_COUNTDOWN,
  INTERIOR_HEIGHT,
  INTERIOR_WIDTH,
  MAX_PENGUINS,
  OFFER_COUNT,
  OFFER_DISTANCE_FROM_MAT,
  OFFER_EMPTY_CHANCE,
  ROOM_CHEST,
  ROOM_ENTRY,
  ROOM_EXIT,
} from "./constants";
import { distance } from "./math";
import type { Vec2 } from "./math";
import { ITEMS, ITEM_BY_ID, ITEM_IDS, SLOT_ORDER, createEmptyEquipment } from "./items";
import type { Equipment, Slot } from "./types";
import {
  createInterior,
  entrySpotFor,
  generateOffers,
  isInExitZone,
  matPosition,
  rollChestItems,
  spawnIntervalFor,
} from "./roomGen";
import { createRng, hashSeed, nextRandom, randomInt } from "./rng";

function itemsForSlot(slot: Slot) {
  return ITEMS.filter((item) => item.slot === slot);
}

const EXPECTED_MATS: Readonly<Record<number, ReadonlyArray<readonly [number, number]>>> = {
  1: [[8, 4.8]],
  2: [
    [5.0, 5.2],
    [11.0, 5.2],
  ],
  3: [
    [3.6, 5.2],
    [8.0, 5.2],
    [12.4, 5.2],
  ],
  4: [
    [5.0, 3.5],
    [11.0, 3.5],
    [5.0, 6.3],
    [11.0, 6.3],
  ],
  5: [
    [4.75, 3.4],
    [8.5, 3.4],
    [12.25, 3.4],
    [5.2, 6.3],
    [10.8, 6.3],
  ],
  6: [
    [4.75, 3.4],
    [8.5, 3.4],
    [12.25, 3.4],
    [3.6, 6.3],
    [8.0, 6.3],
    [12.4, 6.3],
  ],
};

const EXPECTED_OFFER_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-1.15, 1.0],
  [0, 1.2],
  [1.15, 1.0],
];

const EXPECTED_ENTRY_LAYOUTS: Readonly<Record<number, ReadonlyArray<readonly [number, number]>>> = {
  1: [[0, 0]],
  2: [
    [-0.85, 0],
    [0.85, 0],
  ],
  3: [
    [-1.25, 0],
    [0, 0],
    [1.25, 0],
  ],
  4: [
    [-0.9, -0.55],
    [0.9, -0.55],
    [-0.9, 0.55],
    [0.9, 0.55],
  ],
  5: [
    [-1.25, -0.55],
    [0, -0.55],
    [1.25, -0.55],
    [-0.65, 0.55],
    [0.65, 0.55],
  ],
  6: [
    [-1.25, -0.55],
    [0, -0.55],
    [1.25, -0.55],
    [-1.25, 0.55],
    [0, 0.55],
    [1.25, 0.55],
  ],
};

function isInsideExit(x: number, y: number): boolean {
  return (
    x >= ROOM_EXIT.x &&
    x <= ROOM_EXIT.x + ROOM_EXIT.w &&
    y >= ROOM_EXIT.y &&
    y <= ROOM_EXIT.y + ROOM_EXIT.h
  );
}

function randomEquipment(rng: { a: number }): Equipment {
  const equipment = createEmptyEquipment();
  for (const slot of SLOT_ORDER) {
    if (nextRandom(rng) < 0.5) {
      const candidates = itemsForSlot(slot);
      const index = randomInt(rng, 0, candidates.length - 1);
      const item = candidates[index];
      if (!item) throw new Error("missing slot item");
      equipment[slot] = item.id;
    }
  }
  return equipment;
}

describe("matPosition", () => {
  it("matches the redesigned layout table for every party size 1..6", () => {
    for (let partySize = 1; partySize <= MAX_PENGUINS; partySize++) {
      const expected = EXPECTED_MATS[partySize];
      if (!expected) throw new Error(`missing expected layout for ${partySize}`);
      expect(expected).toHaveLength(partySize);
      for (let index = 0; index < partySize; index++) {
        const mat = matPosition(index, partySize);
        const [ex, ey] = expected[index] ?? [Number.NaN, Number.NaN];
        expect(mat.x).toBeCloseTo(ex, 9);
        expect(mat.y).toBeCloseTo(ey, 9);
      }
    }
  });

  it("places the single mat at x = 8, y = 4.8 (clear of the centre ring / chest)", () => {
    expect(matPosition(0, 1)).toEqual({ x: 8, y: 4.8 });
  });

  it("assigns back-row slots first, then front-row slots, in penguin index order", () => {
    for (const [partySize, backCount] of [
      [4, 2],
      [5, 3],
      [6, 3],
    ] as const) {
      const expected = EXPECTED_MATS[partySize];
      if (!expected) throw new Error("missing expected layout");
      const backYs = expected.slice(0, backCount).map(([, y]) => y);
      const frontYs = expected.slice(backCount).map(([, y]) => y);
      for (let index = 0; index < partySize; index++) {
        const mat = matPosition(index, partySize);
        if (index < backCount) {
          expect(backYs).toContain(mat.y);
          expect(mat.y).toBeLessThan(Math.min(...frontYs));
        } else {
          expect(frontYs).toContain(mat.y);
        }
      }
    }
  });

  it("keeps every mat inside the room, off the walls, exit zone and chest", () => {
    for (let partySize = 1; partySize <= MAX_PENGUINS; partySize++) {
      for (let index = 0; index < partySize; index++) {
        const mat = matPosition(index, partySize);
        expect(mat.x).toBeGreaterThanOrEqual(1);
        expect(mat.x).toBeLessThanOrEqual(15);
        expect(mat.y).toBeGreaterThanOrEqual(1);
        expect(mat.y).toBeLessThanOrEqual(10);
        expect(mat.x).toBeGreaterThan(0);
        expect(mat.x).toBeLessThan(INTERIOR_WIDTH);
        expect(mat.y).toBeGreaterThan(0);
        expect(mat.y).toBeLessThan(INTERIOR_HEIGHT);
        // Mats (including the 5–6 player back row) stay fully clear of the top exit mat.
        const footprint = 1.375;
        const overlapsExit =
          mat.x + footprint / 2 > ROOM_EXIT.x &&
          mat.x - footprint / 2 < ROOM_EXIT.x + ROOM_EXIT.w &&
          mat.y + footprint / 2 > ROOM_EXIT.y &&
          mat.y - footprint / 2 < ROOM_EXIT.y + ROOM_EXIT.h;
        expect(overlapsExit).toBe(false);
        expect(distance(mat.x, mat.y, ROOM_CHEST.x, ROOM_CHEST.y)).toBeGreaterThan(1);
      }
    }
  });

  it("clamps out-of-range party sizes and indices deterministically", () => {
    expect(matPosition(0, 0)).toEqual({ x: 8, y: 4.8 });
    expect(matPosition(0, 99)).toEqual({ x: 4.75, y: 3.4 });
    expect(matPosition(99, 6)).toEqual({ x: 12.4, y: 6.3 });
    expect(matPosition(-3, 6)).toEqual({ x: 4.75, y: 3.4 });
  });
});

describe("entrySpotFor", () => {
  it("matches the arrival formation table around the bottom entry mat for 1..6", () => {
    for (let partySize = 1; partySize <= MAX_PENGUINS; partySize++) {
      const expected = EXPECTED_ENTRY_LAYOUTS[partySize];
      if (!expected) throw new Error(`missing expected entry layout for ${partySize}`);
      expect(expected).toHaveLength(partySize);
      for (let index = 0; index < partySize; index++) {
        const spot = entrySpotFor(index, partySize);
        const [dx, dy] = expected[index] ?? [Number.NaN, Number.NaN];
        expect(spot.x).toBeCloseTo(ROOM_ENTRY.x + dx, 9);
        expect(spot.y).toBeCloseTo(ROOM_ENTRY.y + dy, 9);
      }
    }
  });

  it("orders back-row entry slots before front-row slots for 4..6 players", () => {
    for (const [partySize, backCount] of [
      [4, 2],
      [5, 3],
      [6, 3],
    ] as const) {
      for (let index = 0; index < partySize; index++) {
        const spot = entrySpotFor(index, partySize);
        if (index < backCount) {
          expect(spot.y).toBeLessThan(ROOM_ENTRY.y);
          expect(spot.y).toBeCloseTo(ROOM_ENTRY.y - 0.55, 9);
        } else {
          expect(spot.y).toBeGreaterThan(ROOM_ENTRY.y);
          expect(spot.y).toBeCloseTo(ROOM_ENTRY.y + 0.55, 9);
        }
      }
    }
  });

  it("clamps out-of-range party sizes and indices deterministically", () => {
    expect(entrySpotFor(0, 0)).toEqual({ x: ROOM_ENTRY.x, y: ROOM_ENTRY.y });
    expect(entrySpotFor(0, 99)).toEqual({ x: ROOM_ENTRY.x - 1.25, y: ROOM_ENTRY.y - 0.55 });
    expect(entrySpotFor(99, 6)).toEqual({ x: ROOM_ENTRY.x + 1.25, y: ROOM_ENTRY.y + 0.55 });
    expect(entrySpotFor(-3, 6)).toEqual({ x: ROOM_ENTRY.x - 1.25, y: ROOM_ENTRY.y - 0.55 });
  });
});

describe("createInterior", () => {
  const partySizes = [1, 2, 3, 4, 5, 6];

  function offerPoints(interior: ReturnType<typeof createInterior>, id: number): Vec2[] {
    const spots = interior.offerSpots[id];
    if (!spots) throw new Error("missing offer spots");
    return spots;
  }

  it("builds the fixed 16 × 11 room with mats, offer arc, exit rect and timer state", () => {
    for (const size of partySizes) {
      const ids = Array.from({ length: size }, (_, i) => 10 + i * 3);
      const interior = createInterior(ids);
      expect(interior.width).toBe(INTERIOR_WIDTH);
      expect(interior.height).toBe(INTERIOR_HEIGHT);
      expect(interior.exit).toEqual(ROOM_EXIT);
      expect(interior.exit).not.toBe(ROOM_EXIT);
      expect(interior.entry).toEqual(ROOM_ENTRY);
      expect(interior.entry).not.toBe(ROOM_ENTRY);
      expect(interior.exitTimer).toBe(EXIT_COUNTDOWN);
      expect(interior.exitTimer).toBe(10);
      expect(interior.exitRunning).toBe(false);
      expect(interior.exitTickSound).toBe(-1);
      expect(
        Object.keys(interior.mats)
          .map(Number)
          .sort((a, b) => a - b),
      ).toEqual([...ids].sort((a, b) => a - b));

      ids.forEach((id, index) => {
        const mat = matPosition(index, size);
        expect(interior.mats[id]).toEqual(mat);
        const spots = offerPoints(interior, id);
        expect(spots).toHaveLength(OFFER_COUNT);
        spots.forEach((spot, spotIndex) => {
          const offset = EXPECTED_OFFER_OFFSETS[spotIndex];
          if (!offset) throw new Error("missing expected offer offset");
          expect(spot.x).toBeCloseTo(mat.x + offset[0], 9);
          expect(spot.y).toBeCloseTo(mat.y + offset[1], 9);
        });
        // Center offer sits exactly OFFER_DISTANCE_FROM_MAT (1.2) south of the mat.
        const center = spots[1];
        if (!center) throw new Error("missing center offer");
        expect(center.y - mat.y).toBeCloseTo(OFFER_DISTANCE_FROM_MAT, 9);

        const entrySpot = interior.entrySpots[id];
        const expectedEntry = entrySpotFor(index, size);
        expect(entrySpot).toEqual(expectedEntry);
        expect(entrySpot?.x).toBeCloseTo(expectedEntry.x, 9);
        expect(entrySpot?.y).toBeCloseTo(expectedEntry.y, 9);
      });

      expect(
        Object.keys(interior.entrySpots)
          .map(Number)
          .sort((a, b) => a - b),
      ).toEqual([...ids].sort((a, b) => a - b));
    }
  });

  it("keeps every offer in bounds, out of the exit and chest, and within reach of its mat", () => {
    for (const size of partySizes) {
      const ids = Array.from({ length: size }, (_, i) => i + 1);
      const interior = createInterior(ids);
      ids.forEach((id, index) => {
        const mat = matPosition(index, size);
        const spots = offerPoints(interior, id);
        let closest = Number.POSITIVE_INFINITY;
        for (const spot of spots) {
          expect(spot.x).toBeGreaterThanOrEqual(1);
          expect(spot.x).toBeLessThanOrEqual(15);
          expect(spot.y).toBeGreaterThanOrEqual(1);
          expect(spot.y).toBeLessThanOrEqual(10);
          expect(spot.x).toBeGreaterThan(0);
          expect(spot.x).toBeLessThan(INTERIOR_WIDTH);
          expect(spot.y).toBeGreaterThan(0);
          expect(spot.y).toBeLessThan(INTERIOR_HEIGHT);
          expect(isInsideExit(spot.x, spot.y)).toBe(false);
          expect(distance(spot.x, spot.y, ROOM_CHEST.x, ROOM_CHEST.y)).toBeGreaterThan(1);
          const d = distance(spot.x, spot.y, mat.x, mat.y);
          expect(d).toBeLessThanOrEqual(1.55);
          closest = Math.min(closest, d);
        }
        // At least one offer is reachable after a tiny step (pickup range 0.9 + slack).
        expect(closest).toBeLessThanOrEqual(1.2 + 1e-9);
      });
    }
  });

  it("spreads each penguin's three offers at least 0.7 tiles apart", () => {
    for (const size of partySizes) {
      const ids = Array.from({ length: size }, (_, i) => i + 1);
      const interior = createInterior(ids);
      for (const id of ids) {
        const spots = offerPoints(interior, id);
        for (let i = 0; i < spots.length; i++) {
          for (let j = i + 1; j < spots.length; j++) {
            const a = spots[i];
            const b = spots[j];
            if (!a || !b) throw new Error("missing offer");
            expect(distance(a.x, a.y, b.x, b.y)).toBeGreaterThanOrEqual(0.7 - 1e-9);
          }
        }
      }
    }
  });

  it("keeps offer clusters of different penguins at least 1.2 tiles apart for 1..6 players", () => {
    for (const size of partySizes) {
      const ids = Array.from({ length: size }, (_, i) => i + 1);
      const interior = createInterior(ids);
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const idA = ids[i];
          const idB = ids[j];
          if (idA === undefined || idB === undefined) throw new Error("missing id");
          const spotsA = offerPoints(interior, idA);
          const spotsB = offerPoints(interior, idB);
          for (const a of spotsA) {
            for (const b of spotsB) {
              expect(distance(a.x, a.y, b.x, b.y)).toBeGreaterThanOrEqual(1.2 - 1e-9);
            }
          }
        }
      }
    }
  });

  it("keeps entry spots inside the room margin, within entry radius, distinct and clear for 1..6", () => {
    for (const size of partySizes) {
      const ids = Array.from({ length: size }, (_, i) => 100 + i);
      const interior = createInterior(ids);
      const spots = ids.map((id) => interior.entrySpots[id]);
      for (const spot of spots) {
        if (!spot) throw new Error("missing entry spot");
        // Margin from walls and inside the room.
        expect(spot.x).toBeGreaterThanOrEqual(0.65);
        expect(spot.x).toBeLessThanOrEqual(15.35);
        expect(spot.y).toBeGreaterThanOrEqual(0.65);
        expect(spot.y).toBeLessThanOrEqual(10.35);
        expect(spot.x).toBeGreaterThan(0);
        expect(spot.x).toBeLessThan(INTERIOR_WIDTH);
        expect(spot.y).toBeGreaterThan(0);
        expect(spot.y).toBeLessThan(INTERIOR_HEIGHT);
        // Compact around the bottom entry mat.
        expect(distance(spot.x, spot.y, interior.entry.x, interior.entry.y)).toBeLessThanOrEqual(
          interior.entry.radius + 1e-9,
        );
        // Clear of the top exit zone, chest, mats and all offers.
        expect(isInExitZone(interior, spot.x, spot.y)).toBe(false);
        expect(isInsideExit(spot.x, spot.y)).toBe(false);
        expect(distance(spot.x, spot.y, ROOM_CHEST.x, ROOM_CHEST.y)).toBeGreaterThan(1);
        for (const id of ids) {
          const mat = interior.mats[id];
          if (!mat) throw new Error("missing mat");
          expect(distance(spot.x, spot.y, mat.x, mat.y)).toBeGreaterThanOrEqual(1.0 - 1e-9);
          for (const offer of offerPoints(interior, id)) {
            expect(distance(spot.x, spot.y, offer.x, offer.y)).toBeGreaterThanOrEqual(1.0 - 1e-9);
          }
        }
      }
      // No two penguins arrive on top of each other.
      for (let i = 0; i < spots.length; i++) {
        for (let j = i + 1; j < spots.length; j++) {
          const a = spots[i];
          const b = spots[j];
          if (!a || !b) throw new Error("missing entry spot");
          expect(distance(a.x, a.y, b.x, b.y)).toBeGreaterThanOrEqual(1.0 - 1e-9);
        }
      }
    }
  });

  it("is deterministic for the given ids and accepts an optional rng without changing the layout", () => {
    const a = createInterior([3, 1, 2, 7]);
    const b = createInterior([3, 1, 2, 7]);
    expect(b).toEqual(a);

    const withoutRng = createInterior([1, 2, 3]);
    const withRng = createInterior([1, 2, 3], createRng(hashSeed(1, 1)));
    expect(withRng).toEqual(withoutRng);
  });

  it("handles an empty party", () => {
    const empty = createInterior([]);
    expect(empty.mats).toEqual({});
    expect(empty.offerSpots).toEqual({});
    expect(empty.entrySpots).toEqual({});
    expect(empty.entry).toEqual(ROOM_ENTRY);
    expect(empty.exit).toEqual(ROOM_EXIT);
    expect(empty.exitTimer).toBe(10);
    expect(empty.exitRunning).toBe(false);
    expect(empty.exitTickSound).toBe(-1);
  });
});

describe("isInExitZone", () => {
  it("accepts the exit rectangle (inclusive bounds) and rejects points outside", () => {
    const interior = createInterior([1]);
    const { x, y, w, h } = ROOM_EXIT;
    expect(isInExitZone(interior, x + w / 2, y + h / 2)).toBe(true);
    expect(isInExitZone(interior, x, y)).toBe(true);
    expect(isInExitZone(interior, x + w, y + h)).toBe(true);
    expect(isInExitZone(interior, x + w, y)).toBe(true);
    expect(isInExitZone(interior, x, y + h)).toBe(true);

    expect(isInExitZone(interior, x - 0.001, y + h / 2)).toBe(false);
    expect(isInExitZone(interior, x + w + 0.001, y + h / 2)).toBe(false);
    expect(isInExitZone(interior, x + w / 2, y - 0.001)).toBe(false);
    expect(isInExitZone(interior, x + w / 2, y + h + 0.001)).toBe(false);
    expect(isInExitZone(interior, 8, 5.8)).toBe(false);
    expect(isInExitZone(interior, -100, -100)).toBe(false);
  });

  it("places the exit zone at the top side of the room and keeps the bottom entry out of it", () => {
    const interior = createInterior([1, 2]);
    expect(ROOM_EXIT).toEqual({ x: 1.5, y: 2.0, w: 2.4, h: 1.4 });
    expect(ROOM_EXIT.x + ROOM_EXIT.w / 2).toBeCloseTo(2.7, 9);
    expect(ROOM_EXIT.y + ROOM_EXIT.h / 2).toBeCloseTo(2.7, 9);
    expect(isInExitZone(interior, 2.7, 2.7)).toBe(true);
    expect(isInExitZone(interior, ROOM_ENTRY.x, ROOM_ENTRY.y)).toBe(false);
    expect(isInExitZone(interior, 8, 10.3)).toBe(false);
    for (const id of [1, 2]) {
      const spot = interior.entrySpots[id];
      if (!spot) throw new Error("missing entry spot");
      expect(isInExitZone(interior, spot.x, spot.y)).toBe(false);
    }
  });
});

describe("spawnIntervalFor", () => {
  it("matches max(0.6, 2.2 - 0.025 * t) across leg times", () => {
    const cases: Array<[number, number]> = [
      [0, 2.2],
      [1, 2.175],
      [10, 1.95],
      [30, 1.45],
      [40, 1.2],
      [63.9, 0.6025],
      [64, 0.6],
      [100, 0.6],
      [1000, 0.6],
    ];
    for (const [t, expected] of cases) {
      expect(spawnIntervalFor(t)).toBeCloseTo(expected, 9);
    }
  });
});

describe("rollChestItems", () => {
  it("returns two distinct valid item ids, deterministically for a given rng", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const a = rollChestItems(createRng(seed));
      const b = rollChestItems(createRng(seed));
      expect(a).toEqual(b);
      expect(a).toHaveLength(2);
      expect(a[0]).not.toBe(a[1]);
      expect(ITEM_IDS).toContain(a[0]);
      expect(ITEM_IDS).toContain(a[1]);
    }
  });

  it("draws from the full 18-item pool and produces varied pairs", () => {
    const seen = new Set<string>();
    const pairs = new Set<string>();
    for (let seed = 1; seed <= 400; seed++) {
      const [first, second] = rollChestItems(createRng(seed));
      seen.add(first);
      seen.add(second);
      pairs.add(first < second ? `${first}|${second}` : `${second}|${first}`);
    }
    expect(seen.size).toBe(ITEM_IDS.length);
    expect(pairs.size).toBeGreaterThan(100);
  });
});

describe("generateOffers", () => {
  it("is deterministic for the same equipment and rng seed", () => {
    const equipment = createEmptyEquipment();
    equipment.head = "ice_crown";
    const a = generateOffers(equipment, createRng(123));
    const b = generateOffers(equipment, createRng(123));
    expect(a).toEqual(b);
    expect(a).toHaveLength(OFFER_COUNT);
  });

  it("returns 3 distinct valid items and satisfies all invariants for randomized equipment", () => {
    const equipRng = createRng(0xc0ffee);
    for (let i = 0; i < 120; i++) {
      const equipment = randomEquipment(equipRng);
      const snapshot: Equipment = { ...equipment };
      const emptySlots = SLOT_ORDER.filter((slot) => equipment[slot] === null);
      for (let seed = 0; seed < 10; seed++) {
        const offers = generateOffers(equipment, createRng(hashSeed(777 + i, seed + 1)));
        expect(offers).toHaveLength(OFFER_COUNT);
        expect(new Set(offers).size).toBe(OFFER_COUNT);
        for (const id of offers) {
          expect(ITEM_IDS).toContain(id);
          expect(ITEM_BY_ID[id]).toBeDefined();
        }
        if (emptySlots.length > 0) {
          const targetsEmpty = offers.some((id) => equipment[ITEM_BY_ID[id].slot] === null);
          expect(targetsEmpty).toBe(true);
        }
        if (emptySlots.length === SLOT_ORDER.length) {
          for (const id of offers) {
            expect(equipment[ITEM_BY_ID[id].slot]).toBeNull();
          }
        }
        if (emptySlots.length === 0) {
          for (const id of offers) {
            expect(equipment[ITEM_BY_ID[id].slot]).not.toBeNull();
          }
        }
        // generateOffers must not mutate the equipment.
        expect(equipment).toEqual(snapshot);
      }
    }
  });

  it("always offers three distinct items across every single-slot equipment fill", () => {
    for (const filledSlot of SLOT_ORDER) {
      const equipment = createEmptyEquipment();
      const item = itemsForSlot(filledSlot)[0];
      if (!item) throw new Error("missing item");
      equipment[filledSlot] = item.id;
      for (let seed = 1; seed <= 50; seed++) {
        const offers = generateOffers(equipment, createRng(seed));
        expect(new Set(offers).size).toBe(3);
        expect(offers.some((id) => ITEM_BY_ID[id].slot !== filledSlot)).toBe(true);
      }
    }
  });

  it("picks later offers from the empty-slot pool with probability ~0.75 when both pools exist", () => {
    const equipment = createEmptyEquipment();
    equipment.head = "bobble_beanie"; // 1 filled slot (3 items), 4 empty slots (15 items)
    const trials = 4000;
    let secondEmpty = 0;
    let secondFilled = 0;
    for (let seed = 1; seed <= trials; seed++) {
      const offers = generateOffers(equipment, createRng(seed));
      const second = offers[1];
      if (!second) throw new Error("missing second offer");
      if (ITEM_BY_ID[second].slot === "head") secondFilled++;
      else secondEmpty++;
    }
    expect(secondEmpty + secondFilled).toBe(trials);
    const ratio = secondEmpty / trials;
    expect(OFFER_EMPTY_CHANCE).toBe(0.75);
    expect(ratio).toBeGreaterThan(0.72);
    expect(ratio).toBeLessThan(0.78);
  });

  it("keeps the same ~0.75 empty-slot bias with several slots filled", () => {
    const equipment = createEmptyEquipment();
    equipment.head = "ice_crown";
    equipment.neck = "warm_scarf";
    equipment.body = "glacier_vest"; // 3 filled slots, 2 empty slots
    const trials = 4000;
    let secondEmpty = 0;
    for (let seed = 1; seed <= trials; seed++) {
      const offers = generateOffers(equipment, createRng(seed));
      const second = offers[1];
      if (!second) throw new Error("missing second offer");
      if (equipment[ITEM_BY_ID[second].slot] === null) secondEmpty++;
    }
    const ratio = secondEmpty / trials;
    expect(ratio).toBeGreaterThan(0.72);
    expect(ratio).toBeLessThan(0.78);
  });

  it("draws all offers from the filled pool when every slot is equipped", () => {
    const equipment = createEmptyEquipment();
    for (const slot of SLOT_ORDER) {
      const item = itemsForSlot(slot)[0];
      if (!item) throw new Error("missing item");
      equipment[slot] = item.id;
    }
    for (let seed = 1; seed <= 100; seed++) {
      const offers = generateOffers(equipment, createRng(seed));
      expect(offers).toHaveLength(3);
      expect(new Set(offers).size).toBe(3);
      for (const id of offers) expect(ITEM_IDS).toContain(id);
    }
  });

  it("draws all offers from the empty pool when nothing is equipped", () => {
    const equipment = createEmptyEquipment();
    for (let seed = 1; seed <= 100; seed++) {
      const offers = generateOffers(equipment, createRng(seed));
      expect(offers).toHaveLength(3);
      expect(new Set(offers).size).toBe(3);
      for (const id of offers) {
        expect(ITEM_IDS).toContain(id);
        expect(equipment[ITEM_BY_ID[id].slot]).toBeNull();
      }
    }
  });
});
