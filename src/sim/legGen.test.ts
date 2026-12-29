import { describe, expect, it } from "vite-plus/test";
import {
  BOSS_FIRE_OFFSET,
  CAMPFIRE_EDGE_CLEARANCE,
  CAMPFIRE_LATERAL_MAX,
  CAMPFIRE_LATERAL_MIN,
  CAMPFIRE_MAX,
  CAMPFIRE_MIN,
  CAMPFIRE_SPACING,
  CAMPFIRE_T_JITTER,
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
import { generateBossFires, generateFieldLeg, iglooDoorPosition } from "./legGen";
import { distance } from "./math";
import type { Vec2 } from "./math";
import { createRng, hashSeed } from "./rng";
import type { LegLayout } from "./types";

const EPS = 1e-9;
const OBSTACLE_KINDS = ["pine", "rock", "ice"] as const;
const DECORATION_KINDS = ["drift", "twig", "footprints", "shard"] as const;

/** Converts a world point to corridor coordinates (u along S→G, v lateral). */
function corridorCoords(layout: LegLayout, x: number, y: number): { u: number; v: number } {
  const dx = layout.igloo.x - layout.start.x;
  const dy = layout.igloo.y - layout.start.y;
  const len = Math.hypot(dx, dy);
  const ax = dx / len;
  const ay = dy / len;
  const rx = x - layout.start.x;
  const ry = y - layout.start.y;
  return { u: rx * ax + ry * ay, v: rx * -ay + ry * ax };
}

function makeSeededLayouts(count: number): LegLayout[] {
  const layouts: LegLayout[] = [];
  for (let i = 0; i < count; i++) {
    const start: Vec2 = { x: (i % 3) * 157.25, y: -(i % 4) * 83.5 };
    layouts.push(generateFieldLeg(1000 + i, (i % 3) + 1, start));
  }
  return layouts;
}

describe("iglooDoorPosition", () => {
  it("places the door 2.6 tiles from the igloo toward the start", () => {
    const igloo = { x: 78, y: 0 };
    const start = { x: 0, y: 0 };
    const door = iglooDoorPosition(igloo, start);
    expect(distance(igloo.x, igloo.y, door.x, door.y)).toBeCloseTo(DOOR_OFFSET, 9);
    expect(door.x).toBeCloseTo(78 - 2.6, 9);
    expect(door.y).toBeCloseTo(0, 9);
    expect(distance(start.x, start.y, door.x, door.y)).toBeCloseTo(78 - 2.6, 9);
  });

  it("is direction-independent and handles negative / diagonal starts", () => {
    const igloo = { x: -12, y: 34 };
    for (const start of [
      { x: 0, y: 0 },
      { x: -100, y: -60 },
      { x: 40, y: 120 },
      { x: -17, y: 38 },
    ]) {
      const door = iglooDoorPosition(igloo, start);
      expect(distance(igloo.x, igloo.y, door.x, door.y)).toBeCloseTo(DOOR_OFFSET, 9);
      // Door lies on the segment from igloo to start.
      const dStartIgloo = distance(start.x, start.y, igloo.x, igloo.y);
      expect(distance(start.x, start.y, door.x, door.y)).toBeCloseTo(dStartIgloo - DOOR_OFFSET, 6);
    }
  });

  it("returns a finite deterministic point in the degenerate igloo == start case", () => {
    const p = { x: 5, y: 7 };
    const door = iglooDoorPosition(p, p);
    expect(Number.isFinite(door.x)).toBe(true);
    expect(Number.isFinite(door.y)).toBe(true);
    expect(distance(p.x, p.y, door.x, door.y)).toBeCloseTo(DOOR_OFFSET, 9);
    expect(iglooDoorPosition(p, p)).toEqual(door);
  });
});

describe("generateBossFires", () => {
  it("places two opposite fires at 9.5 tiles, perpendicular to the awayFrom direction", () => {
    const center = { x: 10, y: -4 };
    const awayFrom = { x: 22, y: 1 };
    const fires = generateBossFires(center, awayFrom);
    expect(fires).toHaveLength(2);
    const [a, b] = fires;
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    if (!a || !b) return;
    expect(distance(center.x, center.y, a.x, a.y)).toBeCloseTo(BOSS_FIRE_OFFSET, 9);
    expect(distance(center.x, center.y, b.x, b.y)).toBeCloseTo(BOSS_FIRE_OFFSET, 9);
    // Opposite: midpoint is the centre and they are 19 tiles apart.
    expect((a.x + b.x) / 2).toBeCloseTo(center.x, 9);
    expect((a.y + b.y) / 2).toBeCloseTo(center.y, 9);
    expect(distance(a.x, a.y, b.x, b.y)).toBeCloseTo(BOSS_FIRE_OFFSET * 2, 9);
    // Perpendicular to center → awayFrom.
    const dot =
      (a.x - center.x) * (awayFrom.x - center.x) + (a.y - center.y) * (awayFrom.y - center.y);
    expect(dot).toBeCloseTo(0, 9);
  });

  it("rotates the fire pair with awayFrom", () => {
    const center = { x: 0, y: 0 };
    const north = generateBossFires(center, { x: 0, y: 1 });
    const east = generateBossFires(center, { x: 1, y: 0 });
    expect(north).not.toEqual(east);
    for (const fire of [...north, ...east]) {
      expect(distance(0, 0, fire.x, fire.y)).toBeCloseTo(9.5, 9);
    }
  });

  it("handles awayFrom == center deterministically with opposite fires at 9.5", () => {
    const center = { x: 3, y: 3 };
    const fires = generateBossFires(center, center);
    expect(fires).toHaveLength(2);
    for (const fire of fires) {
      expect(Number.isFinite(fire.x)).toBe(true);
      expect(Number.isFinite(fire.y)).toBe(true);
      expect(distance(center.x, center.y, fire.x, fire.y)).toBeCloseTo(9.5, 9);
    }
    const [a, b] = fires;
    if (a && b) {
      expect((a.x + b.x) / 2).toBeCloseTo(3, 9);
      expect((a.y + b.y) / 2).toBeCloseTo(3, 9);
      expect(distance(a.x, a.y, b.x, b.y)).toBeCloseTo(19, 9);
    }
  });
});

describe("generateFieldLeg determinism", () => {
  it("is deterministic for the same seed, leg and start", () => {
    const start = { x: 12, y: -30 };
    const a = generateFieldLeg(0xdecafbad, 2, start);
    const b = generateFieldLeg(0xdecafbad, 2, start);
    expect(a).toEqual(b);
  });

  it("differs for different seeds and different legs", () => {
    const start = { x: 0, y: 0 };
    const a = generateFieldLeg(12345, 1, start);
    const b = generateFieldLeg(12346, 1, start);
    const c = generateFieldLeg(12345, 2, start);
    expect(a.igloo).not.toEqual(b.igloo);
    expect(a.igloo).not.toEqual(c.igloo);
  });

  it("defaults its rng to createRng(hashSeed(seed, leg))", () => {
    const seed = 987654321;
    const leg = 3;
    const start = { x: -40, y: 80 };
    const defaultLayout = generateFieldLeg(seed, leg, start);
    const rng = createRng(hashSeed(seed, leg));
    const passedLayout = generateFieldLeg(seed, leg, start, rng);
    expect(passedLayout).toEqual(defaultLayout);

    const reference = createRng(hashSeed(seed, leg));
    generateFieldLeg(seed, leg, start, reference);
    expect(rng.a).toBe(reference.a);
  });

  it("uses a caller-supplied rng stream and continues from the same state", () => {
    const rngA = createRng(42);
    const rngB = createRng(42);
    const a = generateFieldLeg(7, 1, { x: 0, y: 0 }, rngA);
    const b = generateFieldLeg(7, 1, { x: 0, y: 0 }, rngB);
    expect(a).toEqual(b);
    expect(rngA.a).toBe(rngB.a);
    // The generator must actually consume the passed stream.
    expect(rngA.a).not.toBe(42);
  });

  it("works for leg numbers beyond 1–3 without crashing", () => {
    const layout = generateFieldLeg(99, 4, { x: 0, y: 0 });
    expect(layout.leg).toBe(4);
    expect(layout.seed).toBe(99);
  });
});

describe("generateFieldLeg S→G framing", () => {
  it("places G at 78 × U(0.9, 1.1) tiles at a uniform angle", () => {
    const start = { x: 0, y: 0 };
    const distances: number[] = [];
    const quadrants = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const layout = generateFieldLeg(i + 1, 1, start);
      const dx = layout.igloo.x - start.x;
      const dy = layout.igloo.y - start.y;
      const d = Math.hypot(dx, dy);
      distances.push(d);
      expect(d).toBeCloseTo(layout.iglooDist, 9);
      expect(d).toBeGreaterThanOrEqual(LEG_DISTANCE * LEG_DISTANCE_MIN - EPS);
      expect(d).toBeLessThanOrEqual(LEG_DISTANCE * LEG_DISTANCE_MAX + EPS);
      expect(layout.iglooDist).toBeGreaterThanOrEqual(LEG_DISTANCE * LEG_DISTANCE_MIN - EPS);
      expect(layout.iglooDist).toBeLessThanOrEqual(LEG_DISTANCE * LEG_DISTANCE_MAX + EPS);
      const angle = Math.atan2(dy, dx);
      let quadrant: number;
      if (angle >= 0) quadrant = angle < Math.PI / 2 ? 0 : 1;
      else quadrant = angle >= -Math.PI / 2 ? 3 : 2;
      quadrants.add(quadrant);
    }
    expect(quadrants.size).toBe(4);
    expect(Math.min(...distances)).toBeLessThan(75);
    expect(Math.max(...distances)).toBeGreaterThan(81);
    const mean = distances.reduce((sum, d) => sum + d, 0) / distances.length;
    expect(mean).toBeGreaterThan(76.5);
    expect(mean).toBeLessThan(79.5);
  });

  it("places the igloo relative to an arbitrary start rather than the origin", () => {
    const start = { x: 225.5, y: -118.25 };
    const layout = generateFieldLeg(555, 2, start);
    expect(distance(start.x, start.y, layout.igloo.x, layout.igloo.y)).toBeCloseTo(
      layout.iglooDist,
      9,
    );
    // The whole corridor stays near the start, not snapped back to the origin.
    for (const o of layout.obstacles) {
      expect(distance(start.x, start.y, o.x, o.y)).toBeLessThanOrEqual(
        layout.iglooDist + OBSTACLE_LATERAL + 1e-6,
      );
    }
    for (const d of layout.decorations) {
      expect(distance(start.x, start.y, d.x, d.y)).toBeLessThanOrEqual(
        layout.iglooDist + Math.hypot(DECORATION_LATERAL, 10) + 1e-6,
      );
    }
  });

  it("places the door 2.6 tiles from the igloo toward the start for every generated leg", () => {
    for (const layout of makeSeededLayouts(40)) {
      expect(distance(layout.igloo.x, layout.igloo.y, layout.door.x, layout.door.y)).toBeCloseTo(
        DOOR_OFFSET,
        9,
      );
      const expected = iglooDoorPosition(layout.igloo, layout.start);
      expect(layout.door.x).toBeCloseTo(expected.x, 9);
      expect(layout.door.y).toBeCloseTo(expected.y, 9);
      expect(distance(layout.start.x, layout.start.y, layout.door.x, layout.door.y)).toBeCloseTo(
        layout.iglooDist - DOOR_OFFSET,
        6,
      );
    }
  });
});

describe("generateFieldLeg counts and constraints over many seeds", () => {
  const layouts = makeSeededLayouts(200);

  it("generates the required counts for every layout", () => {
    for (const layout of layouts) {
      expect(layout.fires.length).toBeGreaterThanOrEqual(CAMPFIRE_MIN);
      expect(layout.fires.length).toBeLessThanOrEqual(CAMPFIRE_MAX);
      expect(layout.shelters.length).toBeGreaterThanOrEqual(SHELTER_MIN);
      expect(layout.shelters.length).toBeLessThanOrEqual(SHELTER_MAX);
      expect(layout.obstacles.length).toBeGreaterThanOrEqual(OBSTACLE_MIN);
      expect(layout.obstacles.length).toBeLessThanOrEqual(OBSTACLE_MAX);
      expect(layout.decorations.length).toBeGreaterThanOrEqual(DECORATION_MIN);
      expect(layout.decorations.length).toBeLessThanOrEqual(DECORATION_MAX);
      expect(layout.seed).toBeGreaterThanOrEqual(1000);
      expect(layout.leg).toBeGreaterThanOrEqual(1);
      expect(layout.leg).toBeLessThanOrEqual(3);
    }
  });

  it("keeps all campfires within corridor, jitter, lateral, spacing and clearance rules", () => {
    for (const layout of layouts) {
      const fires = layout.fires;
      const n = fires.length;
      for (let i = 0; i < n; i++) {
        const fire = fires[i];
        if (!fire) throw new Error("missing fire");
        const { u, v } = corridorCoords(layout, fire.x, fire.y);
        expect(Number.isFinite(fire.x)).toBe(true);
        expect(Number.isFinite(fire.y)).toBe(true);
        const absV = Math.abs(v);
        expect(absV).toBeGreaterThanOrEqual(CAMPFIRE_LATERAL_MIN - EPS);
        expect(absV).toBeLessThanOrEqual(CAMPFIRE_LATERAL_MAX + EPS);
        const t = u / layout.iglooDist;
        const baseT = (i + 0.5) / n;
        expect(t).toBeGreaterThanOrEqual(-EPS);
        expect(t).toBeLessThanOrEqual(1 + EPS);
        expect(Math.abs(t - baseT)).toBeLessThanOrEqual(CAMPFIRE_T_JITTER + EPS);
        expect(distance(fire.x, fire.y, layout.start.x, layout.start.y)).toBeGreaterThanOrEqual(
          CAMPFIRE_EDGE_CLEARANCE - EPS,
        );
        expect(distance(fire.x, fire.y, layout.igloo.x, layout.igloo.y)).toBeGreaterThanOrEqual(
          CAMPFIRE_EDGE_CLEARANCE - EPS,
        );
        for (let j = i + 1; j < n; j++) {
          const other = fires[j];
          if (!other) throw new Error("missing fire");
          expect(distance(fire.x, fire.y, other.x, other.y)).toBeGreaterThanOrEqual(
            CAMPFIRE_SPACING - EPS,
          );
        }
      }
    }
  });

  it("keeps shelters within t/lateral bounds and clear of fires, each other, S and G", () => {
    for (const layout of layouts) {
      const shelters = layout.shelters;
      for (let i = 0; i < shelters.length; i++) {
        const shelter = shelters[i];
        if (!shelter) throw new Error("missing shelter");
        const { u, v } = corridorCoords(layout, shelter.x, shelter.y);
        expect(Number.isFinite(shelter.x)).toBe(true);
        expect(Number.isFinite(shelter.y)).toBe(true);
        const t = u / layout.iglooDist;
        expect(t).toBeGreaterThanOrEqual(SHELTER_T_MIN - EPS);
        expect(t).toBeLessThanOrEqual(SHELTER_T_MAX + EPS);
        const absV = Math.abs(v);
        expect(absV).toBeGreaterThanOrEqual(SHELTER_LATERAL_MIN - EPS);
        expect(absV).toBeLessThanOrEqual(SHELTER_LATERAL_MAX + EPS);
        expect(
          distance(shelter.x, shelter.y, layout.start.x, layout.start.y),
        ).toBeGreaterThanOrEqual(SHELTER_EDGE_CLEARANCE - EPS);
        expect(
          distance(shelter.x, shelter.y, layout.igloo.x, layout.igloo.y),
        ).toBeGreaterThanOrEqual(SHELTER_EDGE_CLEARANCE - EPS);
        for (const fire of layout.fires) {
          expect(distance(shelter.x, shelter.y, fire.x, fire.y)).toBeGreaterThanOrEqual(
            SHELTER_FIRE_CLEARANCE - EPS,
          );
        }
        for (let j = i + 1; j < shelters.length; j++) {
          const other = shelters[j];
          if (!other) throw new Error("missing shelter");
          expect(distance(shelter.x, shelter.y, other.x, other.y)).toBeGreaterThanOrEqual(
            SHELTER_SPACING - EPS,
          );
        }
      }
    }
  });

  it("keeps obstacles inside the corridor, sized, clear of POIs/S/G, spaced, and labelled", () => {
    for (const layout of layouts) {
      const obstacles = layout.obstacles;
      const pois: Vec2[] = [...layout.fires, ...layout.shelters];
      const ids = new Set<number>();
      obstacles.forEach((obstacle, index) => {
        expect(obstacle.id).toBe(index);
        ids.add(obstacle.id);
        expect(Number.isFinite(obstacle.x)).toBe(true);
        expect(Number.isFinite(obstacle.y)).toBe(true);
        expect(Number.isFinite(obstacle.rotation)).toBe(true);
        expect(obstacle.radius).toBeGreaterThanOrEqual(OBSTACLE_RADIUS_MIN - EPS);
        expect(obstacle.radius).toBeLessThanOrEqual(OBSTACLE_RADIUS_MAX + EPS);
        expect(OBSTACLE_KINDS).toContain(obstacle.kind);
        expect(Number.isInteger(obstacle.variant)).toBe(true);
        expect(obstacle.variant).toBeGreaterThanOrEqual(0);
        expect(obstacle.variant).toBeLessThanOrEqual(2);

        // Kind is consistent with radius band.
        if (obstacle.kind === "pine") expect(obstacle.radius).toBeLessThan(0.95 + EPS);
        if (obstacle.kind === "rock") {
          expect(obstacle.radius).toBeGreaterThanOrEqual(0.95 - EPS);
          expect(obstacle.radius).toBeLessThan(1.2 + EPS);
        }
        if (obstacle.kind === "ice") expect(obstacle.radius).toBeGreaterThanOrEqual(1.2 - EPS);

        const { u, v } = corridorCoords(layout, obstacle.x, obstacle.y);
        expect(u).toBeGreaterThanOrEqual(-EPS);
        expect(u).toBeLessThanOrEqual(layout.iglooDist + EPS);
        expect(Math.abs(v)).toBeLessThanOrEqual(OBSTACLE_LATERAL + EPS);

        expect(
          distance(obstacle.x, obstacle.y, layout.start.x, layout.start.y),
        ).toBeGreaterThanOrEqual(OBSTACLE_EDGE_CLEARANCE - EPS);
        expect(
          distance(obstacle.x, obstacle.y, layout.igloo.x, layout.igloo.y),
        ).toBeGreaterThanOrEqual(OBSTACLE_EDGE_CLEARANCE - EPS);
        for (const poi of pois) {
          expect(distance(obstacle.x, obstacle.y, poi.x, poi.y)).toBeGreaterThanOrEqual(
            OBSTACLE_POI_CLEARANCE - EPS,
          );
        }
        for (let j = index + 1; j < obstacles.length; j++) {
          const other = obstacles[j];
          if (!other) throw new Error("missing obstacle");
          expect(distance(obstacle.x, obstacle.y, other.x, other.y)).toBeGreaterThanOrEqual(
            OBSTACLE_SPACING - EPS,
          );
        }
      });
      expect(ids.size).toBe(obstacles.length);
    }
  });

  it("keeps decorations valid, finite, in bounds, and with varied kinds", () => {
    const kindsSeen = new Set<string>();
    const variantsSeen = new Set<number>();
    for (const layout of layouts) {
      layout.decorations.forEach((decoration, index) => {
        expect(decoration.id).toBe(index);
        expect(Number.isFinite(decoration.x)).toBe(true);
        expect(Number.isFinite(decoration.y)).toBe(true);
        expect(Number.isFinite(decoration.rotation)).toBe(true);
        expect(DECORATION_KINDS).toContain(decoration.kind);
        expect(Number.isInteger(decoration.variant)).toBe(true);
        expect(decoration.variant).toBeGreaterThanOrEqual(0);
        expect(decoration.variant).toBeLessThanOrEqual(3);
        kindsSeen.add(decoration.kind);
        variantsSeen.add(decoration.variant);
        const { u, v } = corridorCoords(layout, decoration.x, decoration.y);
        expect(Math.abs(v)).toBeLessThanOrEqual(DECORATION_LATERAL + EPS);
        expect(u).toBeGreaterThanOrEqual(-10 - EPS);
        expect(u).toBeLessThanOrEqual(layout.iglooDist + 10 + EPS);
      });
    }
    for (const kind of DECORATION_KINDS) expect(kindsSeen.has(kind)).toBe(true);
    expect(variantsSeen.size).toBeGreaterThanOrEqual(2);
  });

  it("varies obstacle kinds and variants across seeds", () => {
    const kindsSeen = new Set<string>();
    const variantsSeen = new Set<number>();
    const rotationsSeen = new Set<number>();
    for (const layout of layouts) {
      for (const obstacle of layout.obstacles) {
        kindsSeen.add(obstacle.kind);
        variantsSeen.add(obstacle.variant);
        rotationsSeen.add(obstacle.rotation);
      }
    }
    for (const kind of OBSTACLE_KINDS) expect(kindsSeen.has(kind)).toBe(true);
    expect(variantsSeen.size).toBe(3);
    expect(rotationsSeen.size).toBeGreaterThan(50);
  });

  it("places at most one chest, inside a shelter, with its spawn 1 tile away", () => {
    for (const layout of layouts) {
      const chest = layout.fieldChest;
      if (chest === null) continue;
      expect(Number.isFinite(chest.x)).toBe(true);
      expect(Number.isFinite(chest.y)).toBe(true);
      expect(Number.isFinite(chest.spawnX)).toBe(true);
      expect(Number.isFinite(chest.spawnY)).toBe(true);
      const inShelter = layout.shelters.some(
        (shelter) => distance(chest.x, chest.y, shelter.x, shelter.y) <= SHELTER_LATERAL_MIN,
      );
      expect(inShelter).toBe(true);
      expect(distance(chest.x, chest.y, chest.spawnX, chest.spawnY)).toBeCloseTo(1, 9);
    }
  });
});

describe("generateFieldLeg chest chance", () => {
  it("spawns a field chest in roughly 60% of legs", () => {
    const seeds = 600;
    let withChest = 0;
    for (let i = 0; i < seeds; i++) {
      const layout = generateFieldLeg(9000 + i, 1, { x: 0, y: 0 });
      if (layout.fieldChest !== null) withChest++;
    }
    const ratio = withChest / seeds;
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(0.7);
  });
});
