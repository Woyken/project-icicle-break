import { describe, expect, it } from "vite-plus/test";
import {
  MAX_SNOWFLAKES,
  MAX_STREAKS,
  coldHeatFraction,
  coldStageFor,
  collapseProgress,
  distanceFactor,
  fieldStormFactor,
  FALLBACK_WIND_DIR,
  WIND_CALM_SPEED,
  WIND_STORM_SPEED,
  pickPenguinFrameKey,
  sceneStormFactor,
  weatherParams,
  windDirection,
  type WeatherScene,
} from "./weatherMath";
import { groundToScreen } from "./iso";

describe("cold stages", () => {
  it("maps heat fraction thresholds exactly as spec §5.1", () => {
    expect(coldStageFor("normal", 100, 100)).toBe("calm");
    expect(coldStageFor("normal", 61, 100)).toBe("calm");
    expect(coldStageFor("normal", 60, 100)).toBe("shiver");
    expect(coldStageFor("normal", 31, 100)).toBe("shiver");
    expect(coldStageFor("normal", 30, 100)).toBe("cold");
    expect(coldStageFor("normal", 0, 100)).toBe("cold");
    // frostbite maxHeat 75 uses the same fraction
    expect(coldStageFor("normal", 50, 75)).toBe("calm");
    expect(coldStageFor("normal", 40, 75)).toBe("shiver");
    expect(coldStageFor("normal", 20, 75)).toBe("cold");
  });

  it("downed / frozen / disconnected override heat", () => {
    expect(coldStageFor("downed", 100, 100)).toBe("downed");
    expect(coldStageFor("frozenSolid", 100, 100)).toBe("frozen");
    expect(coldStageFor("disconnected", 100, 100)).toBe("disconnected");
    expect(coldStageFor("carrying", 10, 100)).toBe("cold");
  });

  it("clamps heat fractions", () => {
    expect(coldHeatFraction(150, 100)).toBe(1);
    expect(coldHeatFraction(-5, 100)).toBe(0);
    expect(coldHeatFraction(50, 0)).toBe(0);
  });

  it("picks frame keys per stage and stepping rate", () => {
    expect(pickPenguinFrameKey("calm", false, 0.0)).toBe("penguin_idle_0");
    expect(pickPenguinFrameKey("calm", false, 0.51)).toBe("penguin_idle_1");
    expect(pickPenguinFrameKey("calm", true, 0.0)).toBe("penguin_walk_0");
    expect(pickPenguinFrameKey("calm", true, 0.11)).toBe("penguin_walk_1");
    expect(pickPenguinFrameKey("calm", true, 0.22)).toBe("penguin_walk_2");
    expect(pickPenguinFrameKey("calm", true, 0.33)).toBe("penguin_walk_3");
    expect(pickPenguinFrameKey("calm", true, 0.43)).toBe("penguin_walk_0");
    expect(pickPenguinFrameKey("shiver", true, 0.0)).toBe("penguin_shiver_0");
    expect(pickPenguinFrameKey("shiver", false, 0.11)).toBe("penguin_shiver_1");
    expect(pickPenguinFrameKey("cold", false, 0.0)).toBe("penguin_cold_0");
    expect(pickPenguinFrameKey("cold", true, 0.08)).toBe("penguin_cold_1");
    expect(pickPenguinFrameKey("downed", true, 1)).toBe("penguin_downed");
    expect(pickPenguinFrameKey("frozen", true, 1)).toBe("penguin_frozen");
    expect(pickPenguinFrameKey("disconnected", true, 1)).toBe("penguin_downed");
  });
});

describe("storm factors", () => {
  it("distance factor matches F(D) = clamp(0.75 + 0.75 D / D_igloo, 0.75, 3)", () => {
    expect(distanceFactor(0, 78)).toBeCloseTo(0.75, 9);
    expect(distanceFactor(78, 78)).toBeCloseTo(1.5, 9);
    expect(distanceFactor(234, 78)).toBeCloseTo(3.0, 9);
    expect(distanceFactor(5000, 78)).toBe(3.0);
    expect(distanceFactor(-10, 78)).toBe(0.75);
  });

  it("field storm grows with distance from the igloo and clamps to 0..1", () => {
    expect(fieldStormFactor(0, 78)).toBe(0);
    const near = fieldStormFactor(26, 78);
    const mid = fieldStormFactor(78, 78);
    const far = fieldStormFactor(400, 78);
    expect(near).toBeGreaterThan(0);
    expect(mid).toBeGreaterThan(near);
    expect(far).toBe(1);
    expect(fieldStormFactor(0, 78, 3, 200)).toBeGreaterThan(0);
    expect(fieldStormFactor(0, 78, 3, 200)).toBeLessThanOrEqual(0.2);
  });

  it("scene storm dispatches per phase", () => {
    const base: WeatherScene = {
      phase: "field",
      layout: { igloo: { x: 10, y: 10 }, iglooDist: 40 },
      boss: null,
      leg: 1,
      legTime: 0,
      penguins: [{ id: 1, x: 10, y: 10 } as never, { id: 2, x: 15, y: 10 } as never],
      interior: null,
    };
    expect(sceneStormFactor(base, [1])).toBe(0);
    expect(sceneStormFactor(base, [2])).toBeGreaterThan(0);
    // no local ids → falls back to the first penguin
    expect(sceneStormFactor(base, [99])).toBe(0);
    expect(sceneStormFactor({ ...base, phase: "igloo_interior" }, [1])).toBeLessThan(0.15);
    expect(sceneStormFactor({ ...base, phase: "collapse" }, [1])).toBeGreaterThan(0.5);
    expect(
      sceneStormFactor({ ...base, phase: "boss", boss: { state: "idle" } }, [1]),
    ).toBeGreaterThan(0.4);
    expect(sceneStormFactor({ ...base, phase: "boss", boss: { state: "roar" } }, [1])).toBe(1);
  });
});

describe("windDirection (compass toward the igloo)", () => {
  const base: WeatherScene = {
    phase: "field",
    layout: { igloo: { x: 10, y: 10 }, iglooDist: 78 },
    boss: null,
    leg: 1,
    legTime: 0,
    penguins: [{ id: 1, x: 10, y: 10 } as never],
    interior: null,
  };
  const playerAt = (x: number, y: number, id = 1): WeatherScene => ({
    ...base,
    penguins: [{ id, x, y } as never],
  });

  it("blows FROM the igloo TOWARD the local player centroid (screen-projected)", () => {
    // Player 30 tiles east of the igloo: ground (+30, 0) → screen (+960, +480) → unit (2/√5, 1/√5).
    const dir = windDirection(playerAt(40, 10), [1]);
    const expected = groundToScreen(30, 0);
    const len = Math.hypot(expected.x, expected.y);
    expect(dir.x).toBeCloseTo(expected.x / len, 9);
    expect(dir.y).toBeCloseTo(expected.y / len, 9);
    // dot product with the projected igloo→player vector is +1 (wind follows it, i.e. away from the igloo)
    expect(dir.x * expected.x + dir.y * expected.y).toBeGreaterThan(0);
    // Walking toward the igloo (-dir) is walking into the wind.
    const toIgloo = groundToScreen(-30, 0);
    const toIglooLen = Math.hypot(toIgloo.x, toIgloo.y);
    expect(dir.x * (toIgloo.x / toIglooLen) + dir.y * (toIgloo.y / toIglooLen)).toBeCloseTo(-1, 9);

    // Player diagonally south-east (+20 ground x, +20 ground y): projected screen (0, +640) → straight down.
    const diag = windDirection(playerAt(30, 30), [1]);
    expect(diag.x).toBeCloseTo(0, 9);
    expect(diag.y).toBeCloseTo(1, 9);

    // Player north of the igloo (ground -25, -25) → screen (0, -800) → straight up.
    const north = windDirection(playerAt(-15, -15), [1]);
    expect(north.x).toBeCloseTo(0, 9);
    expect(north.y).toBeCloseTo(-1, 9);
  });

  it("uses the centroid of local penguins only (remote penguins ignored)", () => {
    const scene: WeatherScene = {
      ...base,
      penguins: [
        { id: 1, x: 40, y: 10 } as never, // local, 30 tiles east
        { id: 2, x: -50, y: 10 } as never, // remote, would flip direction if counted
      ],
    };
    const dir = windDirection(scene, [1]);
    expect(dir.x).toBeGreaterThan(0.8);
    expect(dir.y).toBeGreaterThan(0.3);
  });

  it("falls back to the leftward wind at the igloo, off-field, or without penguins", () => {
    expect(windDirection(playerAt(10, 10), [1])).toEqual(FALLBACK_WIND_DIR);
    expect(windDirection(playerAt(10.05, 10), [1])).toEqual(FALLBACK_WIND_DIR);
    expect(windDirection({ ...playerAt(40, 10), phase: "boss" }, [1])).toEqual(FALLBACK_WIND_DIR);
    expect(windDirection({ ...playerAt(40, 10), phase: "igloo_interior" }, [1])).toEqual(
      FALLBACK_WIND_DIR,
    );
    expect(windDirection({ ...playerAt(40, 10), phase: "collapse" }, [1])).toEqual(
      FALLBACK_WIND_DIR,
    );
    expect(windDirection({ ...base, penguins: [] }, [1])).toEqual(FALLBACK_WIND_DIR);
  });
});

describe("weatherParams", () => {
  it("caps particles at the budget and scales with storm", () => {
    const calm = weatherParams(0, "field", false);
    const storm = weatherParams(1, "field", false);
    expect(calm.snowCount).toBeLessThan(storm.snowCount);
    expect(storm.snowCount).toBe(MAX_SNOWFLAKES);
    expect(storm.streakCount).toBe(MAX_STREAKS);
    expect(calm.streakCount).toBeLessThan(storm.streakCount);
    expect(storm.gradeAlpha).toBeGreaterThan(calm.gradeAlpha);
    expect(storm.windX).toBeLessThan(calm.windX);
    expect(storm.snowSpeed).toBeGreaterThan(calm.snowSpeed);
    for (const s of [-1, 0, 0.3, 0.7, 1, 4]) {
      const p = weatherParams(s, "field", false);
      expect(p.snowCount).toBeLessThanOrEqual(MAX_SNOWFLAKES);
      expect(p.snowCount).toBeGreaterThanOrEqual(0);
      expect(p.streakCount).toBeLessThanOrEqual(MAX_STREAKS);
      expect(p.streakCount).toBeGreaterThanOrEqual(0);
    }
  });

  it("interior is calm and results are toned down", () => {
    const interior = weatherParams(1, "igloo_interior", false);
    expect(interior.snowCount).toBeLessThanOrEqual(40);
    expect(interior.streakCount).toBeLessThanOrEqual(6);
    expect(interior.gradeAlpha).toBeLessThan(0.1);
    expect(interior.auroraAlpha).toBeLessThan(0.4);
    const results = weatherParams(0.5, "results", false);
    expect(results.gradeAlpha).toBeLessThanOrEqual(0.12);
  });

  it("reduced motion reduces counts and speeds", () => {
    const normal = weatherParams(0.8, "field", false);
    const reduced = weatherParams(0.8, "field", true);
    expect(reduced.snowCount).toBeLessThan(normal.snowCount);
    expect(reduced.streakCount).toBeLessThan(normal.streakCount);
    expect(reduced.snowSpeed).toBeLessThan(normal.snowSpeed);
    expect(Math.abs(reduced.windX)).toBeLessThan(Math.abs(normal.windX));
  });

  it("wind vector magnitude scales with storm and vanishes inside the igloo", () => {
    const calm = weatherParams(0, "field", false);
    const storm = weatherParams(1, "field", false);
    expect(Math.hypot(calm.windX, calm.windY)).toBeCloseTo(WIND_CALM_SPEED, 6);
    expect(Math.hypot(storm.windX, storm.windY)).toBeCloseTo(WIND_CALM_SPEED + WIND_STORM_SPEED, 6);
    expect(Math.hypot(storm.windX, storm.windY)).toBeGreaterThan(
      Math.hypot(calm.windX, calm.windY),
    );
    // direction is preserved from the supplied windDir
    const angled = weatherParams(1, "field", false, { x: 0.6, y: 0.8 });
    expect(Math.hypot(angled.windX, angled.windY)).toBeCloseTo(
      WIND_CALM_SPEED + WIND_STORM_SPEED,
      6,
    );
    expect(angled.windX / (WIND_CALM_SPEED + WIND_STORM_SPEED)).toBeCloseTo(0.6, 6);
    expect(angled.windY / (WIND_CALM_SPEED + WIND_STORM_SPEED)).toBeCloseTo(0.8, 6);
    // interior: always zero wind
    const interior = weatherParams(1, "igloo_interior", false, { x: 0.6, y: 0.8 });
    expect(interior.windX).toBe(0);
    expect(interior.windY).toBe(0);
    // reduced motion slows the wind vector
    const reduced = weatherParams(0.8, "field", true, { x: 0.6, y: 0.8 });
    const normal = weatherParams(0.8, "field", false, { x: 0.6, y: 0.8 });
    expect(Math.hypot(reduced.windX, reduced.windY)).toBeLessThan(
      Math.hypot(normal.windX, normal.windY),
    );
  });

  it("collapse progress runs 0 → 1", () => {
    expect(collapseProgress(2.2, 2.2)).toBe(0);
    expect(collapseProgress(1.1, 2.2)).toBeCloseTo(0.5, 6);
    expect(collapseProgress(0, 2.2)).toBe(1);
    expect(collapseProgress(-1, 2.2)).toBe(1);
  });
});
