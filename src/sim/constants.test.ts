import { describe, expect, it } from "vite-plus/test";
import {
  FIELD_LEGS,
  FROSTBITE_MAX_HEAT,
  INPUT_HZ,
  MAX_HEAT,
  MAX_PENGUINS,
  SNAPSHOT_EVERY_TICKS,
  SNAPSHOT_HZ,
  TICK_HZ,
  TICK_MS,
  TOTAL_LEGS,
} from "./constants";

describe("simulation constants", () => {
  it("run a 30 Hz tick and a 15 Hz snapshot cadence that divides evenly", () => {
    expect(TICK_HZ).toBe(30);
    expect(SNAPSHOT_HZ).toBe(15);
    expect(Number.isInteger(SNAPSHOT_EVERY_TICKS)).toBe(true);
    expect(SNAPSHOT_EVERY_TICKS).toBe(2);
    expect(TICK_MS).toBeCloseTo(33.333, 2);
  });

  it("keep the guest input rate below the tick rate", () => {
    expect(INPUT_HZ).toBeLessThanOrEqual(TICK_HZ);
  });

  it("match the agreed party and heat limits", () => {
    expect(MAX_PENGUINS).toBe(6);
    expect(MAX_HEAT).toBe(100);
    expect(FROSTBITE_MAX_HEAT).toBe(75);
  });

  it("define three field legs followed by one boss leg", () => {
    expect(FIELD_LEGS).toBe(3);
    expect(TOTAL_LEGS).toBe(4);
  });
});
