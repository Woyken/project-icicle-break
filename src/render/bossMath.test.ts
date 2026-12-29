import { describe, expect, it } from "vite-plus/test";
import { BOSS_CHARGE_DISTANCE, BOSS_CLAMP, BOSS_RADIUS, FIRE_RADIUS } from "../sim/constants";
import { CHARGE_ARENA_RADIUS, CHARGE_FIRE_STOP_RADIUS, chargeLaneLength } from "./bossMath";

const ARENA = { x: 0, y: 0 };

describe("chargeLaneLength", () => {
  it("uses the sim's arena and fire stop geometry", () => {
    expect(CHARGE_ARENA_RADIUS).toBe(BOSS_CLAMP);
    expect(CHARGE_FIRE_STOP_RADIUS).toBe(FIRE_RADIUS + BOSS_RADIUS);
  });

  it("returns the full charge distance when unobstructed", () => {
    expect(chargeLaneLength(0, 0, 1, 0, ARENA, [])).toBeCloseTo(BOSS_CHARGE_DISTANCE, 9);
    expect(chargeLaneLength(0, 0, 0, 1, ARENA, [])).toBeCloseTo(BOSS_CHARGE_DISTANCE, 9);
  });

  it("clamps the lane at the arena boundary (centre distance 11)", () => {
    // Boss 9 tiles east of centre charging further east: only 2 tiles remain before r = 11.
    expect(chargeLaneLength(9, 0, 1, 0, ARENA, [])).toBeCloseTo(2, 9);
    // Boss at (-9, 0) charging west.
    expect(chargeLaneLength(-9, 0, -1, 0, ARENA, [])).toBeCloseTo(2, 9);
    // Diagonal: boss at (7, 0) charging +x; arena edge at x = 11 → 4 tiles.
    expect(chargeLaneLength(7, 0, 2, 0, ARENA, [])).toBeCloseTo(4, 9);
    // Boss on the boundary charging outward: no lane at all.
    expect(chargeLaneLength(BOSS_CLAMP, 0, 1, 0, ARENA, [])).toBe(0);
  });

  it("still returns the max charge distance when the boundary is farther than 8 tiles", () => {
    // Boss 2 tiles east of the arena centre charging west: the far boundary is 9 tiles away,
    // so the 8-tile charge distance wins.
    expect(chargeLaneLength(2, 0, -1, 0, ARENA, [])).toBeCloseTo(BOSS_CHARGE_DISTANCE, 9);
    // Boss 2 tiles from centre charging outward: boundary at 9 tiles > 8.
    expect(chargeLaneLength(2, 0, 1, 0, ARENA, [])).toBeCloseTo(BOSS_CHARGE_DISTANCE, 9);
  });

  it("stops before campfires (radius 4.5)", () => {
    // Boss at centre, fire at (5, 0): stop at x = 0.5.
    expect(chargeLaneLength(0, 0, 1, 0, ARENA, [{ x: 5, y: 0 }])).toBeCloseTo(0.5, 9);
    // Fire off to the side of the lane does not matter.
    expect(chargeLaneLength(0, 0, 1, 0, ARENA, [{ x: 5, y: 6 }])).toBeCloseTo(
      BOSS_CHARGE_DISTANCE,
      9,
    );
    // Fire behind the boss does not matter.
    expect(chargeLaneLength(0, 0, 1, 0, ARENA, [{ x: -5, y: 0 }])).toBeCloseTo(
      BOSS_CHARGE_DISTANCE,
      9,
    );
    // First fire along the lane wins: fires at x = 8 (entry 3.5) and x = 6 (entry 1.5).
    const lane = chargeLaneLength(0, 0, 1, 0, ARENA, [
      { x: 8, y: 0 },
      { x: 6, y: 0 },
    ]);
    expect(lane).toBeCloseTo(1.5, 9);
  });

  it("returns 0 when the boss starts inside a fire zone or with a zero direction", () => {
    expect(chargeLaneLength(0, 0, 1, 0, ARENA, [{ x: 4, y: 0 }])).toBe(0);
    expect(chargeLaneLength(0, 0, 0, 0, ARENA, [])).toBe(0);
  });
});
