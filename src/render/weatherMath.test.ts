import { describe, expect, it } from "vite-plus/test";
import {
  APPROACH_STORM_DELTA,
  APPROACH_TAU,
  MAX_SNOWFLAKES,
  MAX_STREAKS,
  SNOW_FALL_SPEED_MAX,
  SNOW_FALL_SPEED_MIN,
  approachIntent,
  smoothApproach,
  stormWithApproach,
  windMagnitude,
  COLD_FROST_ALPHA_MAX,
  COLD_HALO_ALPHA_MAX,
  COLD_SHIVER_AMP_MAX,
  COLD_TINT_DEEP,
  coldHeatFraction,
  coldStageFor,
  coldTierForFraction,
  coldVisualFor,
  collapseProgress,
  distanceFactor,
  fieldStormFactor,
  FALLBACK_WIND_DIR,
  WIND_CALM_SPEED,
  WIND_STORM_SPEED,
  isColdStage,
  isShiveringStage,
  pickPenguinFrameKey,
  sceneStormFactor,
  weatherParams,
  windDirection,
  type WeatherScene,
} from "./weatherMath";
import { groundToScreen } from "./iso";

const rgb = (color: number): [number, number, number] => [
  (color >> 16) & 0xff,
  (color >> 8) & 0xff,
  color & 0xff,
];

describe("cold stages (six gradual tiers)", () => {
  it("maps heat fraction boundaries: calm > .80 ≥ chilly > .65 ≥ shiver > .45 ≥ cold > .30 ≥ freezing > .18 ≥ critical", () => {
    expect(coldTierForFraction(1.0)).toBe("calm");
    expect(coldTierForFraction(0.801)).toBe("calm");
    expect(coldTierForFraction(0.8)).toBe("chilly");
    expect(coldTierForFraction(0.72)).toBe("chilly");
    expect(coldTierForFraction(0.651)).toBe("chilly");
    expect(coldTierForFraction(0.65)).toBe("shiver");
    expect(coldTierForFraction(0.55)).toBe("shiver");
    expect(coldTierForFraction(0.451)).toBe("shiver");
    expect(coldTierForFraction(0.45)).toBe("cold");
    expect(coldTierForFraction(0.38)).toBe("cold");
    expect(coldTierForFraction(0.301)).toBe("cold");
    expect(coldTierForFraction(0.3)).toBe("freezing");
    expect(coldTierForFraction(0.24)).toBe("freezing");
    expect(coldTierForFraction(0.181)).toBe("freezing");
    expect(coldTierForFraction(0.18)).toBe("critical");
    expect(coldTierForFraction(0.06)).toBe("critical");
    expect(coldTierForFraction(0)).toBe("critical");
  });

  it("coldStageFor uses the six tiers with heat / maxHeat (including frostbite maxHeat 75)", () => {
    expect(coldStageFor("normal", 100, 100)).toBe("calm");
    expect(coldStageFor("normal", 81, 100)).toBe("calm");
    expect(coldStageFor("normal", 80, 100)).toBe("chilly");
    expect(coldStageFor("normal", 66, 100)).toBe("chilly");
    expect(coldStageFor("normal", 65, 100)).toBe("shiver");
    expect(coldStageFor("normal", 46, 100)).toBe("shiver");
    expect(coldStageFor("normal", 45, 100)).toBe("cold");
    expect(coldStageFor("normal", 31, 100)).toBe("cold");
    expect(coldStageFor("normal", 30, 100)).toBe("freezing");
    expect(coldStageFor("normal", 19, 100)).toBe("freezing");
    expect(coldStageFor("normal", 18, 100)).toBe("critical");
    expect(coldStageFor("normal", 0, 100)).toBe("critical");
    // frostbite maxHeat 75 uses the same fractions: 0.72*75 = 54 → chilly, 0.58*75 = 43.5 → shiver
    expect(coldStageFor("normal", 54, 75)).toBe("chilly");
    expect(coldStageFor("normal", 43.5, 75)).toBe("shiver");
    expect(coldStageFor("normal", 10, 75)).toBe("critical");
  });

  it("downed / frozen / disconnected override heat", () => {
    expect(coldStageFor("downed", 100, 100)).toBe("downed");
    expect(coldStageFor("frozenSolid", 100, 100)).toBe("frozen");
    expect(coldStageFor("disconnected", 100, 100)).toBe("disconnected");
    expect(coldStageFor("carrying", 10, 100)).toBe("critical");
    expect(coldStageFor("carrying", 72, 100)).toBe("chilly");
  });

  it("isColdStage / isShiveringStage cover the right tiers", () => {
    expect(isColdStage("calm")).toBe(false);
    for (const s of ["chilly", "shiver", "cold", "freezing", "critical"] as const) {
      expect(isColdStage(s)).toBe(true);
    }
    expect(isColdStage("downed")).toBe(false);
    expect(isColdStage("frozen")).toBe(false);
    expect(isShiveringStage("chilly")).toBe(false);
    for (const s of ["shiver", "cold", "freezing", "critical"] as const) {
      expect(isShiveringStage(s)).toBe(true);
    }
  });

  it("clamps heat fractions", () => {
    expect(coldHeatFraction(150, 100)).toBe(1);
    expect(coldHeatFraction(-5, 100)).toBe(0);
    expect(coldHeatFraction(50, 0)).toBe(0);
  });

  it("picks frame keys: calm/chilly idle+walk, shiver/cold shiver, freezing/critical cold", () => {
    expect(pickPenguinFrameKey("calm", false, 0.0)).toBe("penguin_idle_0");
    expect(pickPenguinFrameKey("calm", false, 0.51)).toBe("penguin_idle_1");
    expect(pickPenguinFrameKey("calm", true, 0.0)).toBe("penguin_walk_0");
    expect(pickPenguinFrameKey("calm", true, 0.11)).toBe("penguin_walk_1");
    expect(pickPenguinFrameKey("calm", true, 0.22)).toBe("penguin_walk_2");
    expect(pickPenguinFrameKey("calm", true, 0.33)).toBe("penguin_walk_3");
    expect(pickPenguinFrameKey("calm", true, 0.43)).toBe("penguin_walk_0");
    expect(pickPenguinFrameKey("chilly", false, 0.0)).toBe("penguin_idle_0");
    expect(pickPenguinFrameKey("chilly", false, 0.51)).toBe("penguin_idle_1");
    expect(pickPenguinFrameKey("chilly", true, 0.0)).toBe("penguin_walk_0");
    expect(pickPenguinFrameKey("chilly", true, 0.22)).toBe("penguin_walk_2");
    expect(pickPenguinFrameKey("shiver", true, 0.0)).toBe("penguin_shiver_0");
    expect(pickPenguinFrameKey("shiver", false, 0.11)).toBe("penguin_shiver_1");
    expect(pickPenguinFrameKey("cold", false, 0.11)).toBe("penguin_shiver_1");
    expect(pickPenguinFrameKey("freezing", false, 0.0)).toBe("penguin_cold_0");
    expect(pickPenguinFrameKey("freezing", true, 0.08)).toBe("penguin_cold_1");
    expect(pickPenguinFrameKey("critical", true, 0.08)).toBe("penguin_cold_1");
    expect(pickPenguinFrameKey("downed", true, 1)).toBe("penguin_downed");
    expect(pickPenguinFrameKey("frozen", true, 1)).toBe("penguin_frozen");
    expect(pickPenguinFrameKey("disconnected", true, 1)).toBe("penguin_downed");
  });
});

describe("coldVisualFor (continuous cold scalars)", () => {
  it("calm is completely neutral", () => {
    for (const f of [1.0, 0.9, 0.85, 0.801]) {
      const v = coldVisualFor(f);
      expect(v.stage).toBe("calm");
      expect(v.coldness).toBe(0);
      expect(v.tint).toBe(0xffffff);
      expect(v.frostAlpha).toBe(0);
      expect(v.breathInterval).toBe(0);
      expect(v.shiverAmp).toBe(0);
      expect(v.crystals).toBe(0);
      expect(v.haloAlpha).toBe(0);
    }
  });

  it("chilly: barely-blue tint, no frost, no shiver, tiny occasional breath (2.4–2.8 s)", () => {
    const v = coldVisualFor(0.72);
    expect(v.stage).toBe("chilly");
    expect(v.tint).not.toBe(0xffffff);
    const [r, g, b] = rgb(v.tint);
    expect(r).toBeGreaterThanOrEqual(235);
    expect(g).toBeGreaterThanOrEqual(240);
    expect(b).toBe(255);
    expect(v.frostAlpha).toBe(0);
    expect(v.shiverAmp).toBe(0);
    expect(v.crystals).toBe(0);
    expect(v.haloAlpha).toBe(0);
    expect(v.breathInterval).toBeGreaterThanOrEqual(2.4);
    expect(v.breathInterval).toBeLessThanOrEqual(2.8);
    expect(v.breathInterval).toBeLessThanOrEqual(coldVisualFor(0.79).breathInterval);
  });

  it("breath cadence steps down smoothly per tier: shiver ~1.7, cold ~1.25, freezing ~0.95, critical ~0.7", () => {
    expect(coldVisualFor(0.55).breathInterval).toBeCloseTo(1.7, 1);
    expect(coldVisualFor(0.38).breathInterval).toBeCloseTo(1.25, 1);
    expect(coldVisualFor(0.24).breathInterval).toBeCloseTo(0.95, 1);
    expect(coldVisualFor(0.09).breathInterval).toBeGreaterThan(0.6);
    expect(coldVisualFor(0.09).breathInterval).toBeLessThan(0.8);
    // non-increasing as it gets colder
    let prev = coldVisualFor(0.8).breathInterval;
    for (let f = 0.8; f >= 0.02; f -= 0.02) {
      const cur = coldVisualFor(f).breathInterval;
      expect(cur).toBeLessThanOrEqual(prev + 1e-9);
      expect(cur).toBeGreaterThan(0);
      prev = cur;
    }
  });

  it("frost alpha: 0 at ≥ .65 → ~0.95 near 0, tier bands match the brief", () => {
    expect(coldVisualFor(0.65).frostAlpha).toBe(0);
    expect(coldVisualFor(0.8).frostAlpha).toBe(0);
    expect(coldVisualFor(0.58).frostAlpha).toBeGreaterThanOrEqual(0.1);
    expect(coldVisualFor(0.58).frostAlpha).toBeLessThanOrEqual(0.35);
    expect(coldVisualFor(0.38).frostAlpha).toBeGreaterThanOrEqual(0.35);
    expect(coldVisualFor(0.38).frostAlpha).toBeLessThanOrEqual(0.58);
    expect(coldVisualFor(0.25).frostAlpha).toBeGreaterThanOrEqual(0.6);
    expect(coldVisualFor(0.25).frostAlpha).toBeLessThanOrEqual(0.85);
    expect(coldVisualFor(0.08).frostAlpha).toBeGreaterThanOrEqual(0.85);
    expect(coldVisualFor(0.08).frostAlpha).toBeLessThanOrEqual(COLD_FROST_ALPHA_MAX + 1e-9);
    expect(coldVisualFor(0).frostAlpha).toBeCloseTo(COLD_FROST_ALPHA_MAX, 6);
    // monotonic non-decreasing as it gets colder
    let prev = 0;
    for (let f = 0.8; f >= 0; f -= 0.02) {
      const cur = coldVisualFor(f).frostAlpha;
      expect(cur).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = cur;
    }
  });

  it("shiver amplitude is gentle and bounded: 0 above .65, ~0.15–0.68 px toward critical", () => {
    expect(coldVisualFor(0.65).shiverAmp).toBe(0);
    expect(coldVisualFor(0.72).shiverAmp).toBe(0);
    const s58 = coldVisualFor(0.58).shiverAmp;
    expect(s58).toBeGreaterThanOrEqual(0.1);
    expect(s58).toBeLessThanOrEqual(0.25);
    const s50 = coldVisualFor(0.5).shiverAmp;
    expect(s50).toBeGreaterThanOrEqual(0.18);
    expect(s50).toBeLessThanOrEqual(0.32);
    const s38 = coldVisualFor(0.38).shiverAmp;
    expect(s38).toBeGreaterThanOrEqual(0.3);
    expect(s38).toBeLessThanOrEqual(0.48);
    const s24 = coldVisualFor(0.24).shiverAmp;
    expect(s24).toBeGreaterThanOrEqual(0.45);
    expect(s24).toBeLessThanOrEqual(0.6);
    const s08 = coldVisualFor(0.08).shiverAmp;
    expect(s08).toBeGreaterThanOrEqual(0.55);
    expect(s08).toBeLessThanOrEqual(COLD_SHIVER_AMP_MAX);
    expect(COLD_SHIVER_AMP_MAX).toBeLessThanOrEqual(0.7);
    // vertical component (0.35×) stays ≤ 0.3 px
    expect(COLD_SHIVER_AMP_MAX * 0.35).toBeLessThanOrEqual(0.3);
    // single low-frequency primary sine: 28–42 rad/s on both axes
    for (const f of [0.6, 0.5, 0.38, 0.24, 0.08]) {
      const v = coldVisualFor(f);
      expect(v.shiverSpeed).toBeGreaterThanOrEqual(28);
      expect(v.shiverSpeed).toBeLessThanOrEqual(42);
      expect(v.shiverSpeedY).toBeGreaterThanOrEqual(28 * 0.7);
      expect(v.shiverSpeedY).toBeLessThanOrEqual(42);
    }
    // monotonic ramp
    let prev = 0;
    for (let f = 0.65; f >= 0; f -= 0.01) {
      const cur = coldVisualFor(f).shiverAmp;
      expect(cur).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(cur).toBeLessThanOrEqual(COLD_SHIVER_AMP_MAX + 1e-9);
      prev = cur;
    }
  });

  it("body tint lerps white → deep cool blue, monotonic and continuous", () => {
    expect(coldVisualFor(0.8).tint).toBe(0xffffff);
    expect(coldVisualFor(0.25).tint).not.toBe(COLD_TINT_DEEP); // smooth approach, no hard snap
    expect(coldVisualFor(0.12).tint).toBe(COLD_TINT_DEEP); // deep plateau through critical
    const deep = rgb(coldVisualFor(0).tint);
    const d0 = rgb(COLD_TINT_DEEP);
    expect(deep[0]).toBeCloseTo(d0[0], 0);
    expect(deep[1]).toBeCloseTo(d0[1], 0);
    expect(deep[2]).toBe(d0[2]);
    const chilly = rgb(coldVisualFor(0.72).tint);
    const mid = rgb(coldVisualFor(0.45).tint);
    const cold = rgb(coldVisualFor(0.24).tint);
    // red drops (less warm) and blue stays maximal as it gets colder
    expect(chilly[0]).toBeGreaterThan(mid[0]);
    expect(mid[0]).toBeGreaterThan(cold[0]);
    expect(cold[0]).toBeGreaterThan(deep[0] - 1);
    expect(deep[2]).toBeGreaterThanOrEqual(250);
  });

  it("crystals grow only across freezing/critical; halo only in critical", () => {
    expect(coldVisualFor(0.72).crystals).toBe(0);
    expect(coldVisualFor(0.5).crystals).toBe(0);
    expect(coldVisualFor(0.38).crystals).toBe(0);
    expect(coldVisualFor(0.3).crystals).toBe(0);
    const f25 = coldVisualFor(0.25).crystals;
    expect(f25).toBeGreaterThan(0.2);
    expect(f25).toBeLessThan(0.7);
    expect(coldVisualFor(0.2).crystals).toBeGreaterThan(f25);
    expect(coldVisualFor(0.18).crystals).toBe(1);
    expect(coldVisualFor(0.05).crystals).toBe(1);

    expect(coldVisualFor(0.3).haloAlpha).toBe(0);
    expect(coldVisualFor(0.2).haloAlpha).toBe(0);
    expect(coldVisualFor(0.18).haloAlpha).toBe(0);
    expect(coldVisualFor(0.13).haloAlpha).toBeGreaterThan(0);
    expect(coldVisualFor(0.06).haloAlpha).toBeGreaterThan(coldVisualFor(0.13).haloAlpha);
    expect(coldVisualFor(0).haloAlpha).toBeLessThanOrEqual(COLD_HALO_ALPHA_MAX + 1e-9);
    expect(coldVisualFor(0).haloAlpha).toBeGreaterThan(0.5);
  });

  it("is continuous across every tier boundary below chilly (no sudden pops over 0.002 steps)", () => {
    // Breath onset (0 → 2.9 s) happens exactly at the calm/chilly boundary by design; every
    // continuous scalar (tint, frost, shiver, crystals, halo) is smooth across all boundaries.
    let prev = coldVisualFor(0.84);
    let prevFrac = 0.84;
    for (let f = 0.838; f >= 0; f -= 0.002) {
      const cur = coldVisualFor(f);
      const [pr, pg, pb] = rgb(prev.tint);
      const [cr, cg, cb] = rgb(cur.tint);
      expect(Math.abs(cr - pr)).toBeLessThanOrEqual(2);
      expect(Math.abs(cg - pg)).toBeLessThanOrEqual(2);
      expect(Math.abs(cb - pb)).toBeLessThanOrEqual(2);
      expect(Math.abs(cur.frostAlpha - prev.frostAlpha)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(cur.shiverAmp - prev.shiverAmp)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(cur.crystals - prev.crystals)).toBeLessThanOrEqual(0.03);
      expect(Math.abs(cur.haloAlpha - prev.haloAlpha)).toBeLessThanOrEqual(0.02);
      expect(cur.coldness).toBeGreaterThanOrEqual(prev.coldness - 1e-9);
      if (prevFrac <= 0.8 && f <= 0.8) {
        expect(Math.abs(cur.breathInterval - prev.breathInterval)).toBeLessThanOrEqual(0.06);
      }
      prev = cur;
      prevFrac = f;
    }
  });

  it("has no sudden pops across the 0.65 / 0.45 / 0.30 / 0.18 tier boundaries", () => {
    for (const boundary of [0.65, 0.45, 0.3, 0.18]) {
      const warm = coldVisualFor(boundary + 0.004);
      const cold = coldVisualFor(boundary - 0.004);
      const [wr, wg, wb] = rgb(warm.tint);
      const [cr, cg, cb] = rgb(cold.tint);
      expect(Math.abs(cr - wr)).toBeLessThanOrEqual(3);
      expect(Math.abs(cg - wg)).toBeLessThanOrEqual(3);
      expect(Math.abs(cb - wb)).toBeLessThanOrEqual(3);
      expect(Math.abs(cold.frostAlpha - warm.frostAlpha)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(cold.breathInterval - warm.breathInterval)).toBeLessThanOrEqual(0.06);
      expect(Math.abs(cold.shiverAmp - warm.shiverAmp)).toBeLessThanOrEqual(0.03);
      expect(Math.abs(cold.crystals - warm.crystals)).toBeLessThanOrEqual(0.07);
      expect(Math.abs(cold.haloAlpha - warm.haloAlpha)).toBeLessThanOrEqual(0.06);
    }
  });

  it("clamps out-of-range heat fractions", () => {
    expect(coldVisualFor(2)).toEqual(coldVisualFor(1));
    expect(coldVisualFor(-1)).toEqual(coldVisualFor(0));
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

describe("stronger directional wind params", () => {
  it("wind magnitude = 55 + 410 * storm^0.9 on field, 0 inside the igloo", () => {
    expect(WIND_CALM_SPEED).toBe(55);
    expect(WIND_STORM_SPEED).toBe(410);
    expect(windMagnitude(0, "field")).toBeCloseTo(55, 9);
    expect(windMagnitude(0.35, "field")).toBeCloseTo(55 + 410 * Math.pow(0.35, 0.9), 9);
    expect(windMagnitude(1, "field")).toBeCloseTo(465, 9);
    expect(windMagnitude(0.35, "igloo_interior")).toBe(0);
    expect(windMagnitude(1, "igloo_interior")).toBe(0);
    expect(windMagnitude(0.74, "collapse")).toBeGreaterThan(300);
  });

  it("leg-start storm (~0.35): wind clearly dominates light snow gravity and shows ~41 streaks", () => {
    const p = weatherParams(0.35, "field", false, { x: 0.894, y: 0.447 });
    const mag = Math.hypot(p.windX, p.windY);
    expect(mag).toBeGreaterThan(200);
    expect(mag).toBeLessThan(230);
    expect(p.windX / mag).toBeCloseTo(0.894, 3);
    expect(p.windY / mag).toBeCloseTo(0.447, 3);
    expect(p.snowSpeed).toBeGreaterThanOrEqual(SNOW_FALL_SPEED_MIN);
    expect(p.snowSpeed).toBeLessThanOrEqual(SNOW_FALL_SPEED_MAX);
    expect(p.snowSpeed).toBeCloseTo(32 + (105 - 32) * 0.35, 6);
    expect(p.snowSpeed).toBeLessThan(mag * 0.4);
    // round((0.35 - 0.02) / 0.48 * 60) = 41
    expect(p.streakCount).toBe(41);
  });

  it("streak counts ramp early: 0 at calm, ~10 at storm 0.1, 60 from storm 0.5 up, 0 interior", () => {
    const dir = { x: 1, y: 0 };
    expect(weatherParams(0.0, "field", false, dir).streakCount).toBe(0);
    expect(weatherParams(0.02, "field", false, dir).streakCount).toBe(0);
    expect(weatherParams(0.1, "field", false, dir).streakCount).toBe(10);
    expect(weatherParams(0.5, "field", false, dir).streakCount).toBe(MAX_STREAKS);
    expect(weatherParams(1, "field", false, dir).streakCount).toBe(MAX_STREAKS);
    expect(weatherParams(1, "igloo_interior", false, dir).streakCount).toBe(0);
    expect(weatherParams(0.35, "igloo_interior", false, dir).streakCount).toBe(0);
    expect(weatherParams(0.35, "igloo_interior", false, dir).windX).toBe(0);
    expect(weatherParams(0.35, "igloo_interior", false, dir).windY).toBe(0);
    // reduced motion cuts counts to a quarter / 30%
    const rm = weatherParams(0.35, "field", true, dir);
    expect(rm.streakCount).toBe(Math.round(41 * 0.25));
    expect(rm.snowCount).toBe(Math.round(weatherParams(0.35, "field", false, dir).snowCount * 0.3));
  });

  it("snow fall speed range is 32 → 105 px/s (light gravity bias under strong wind)", () => {
    expect(weatherParams(0, "field", false).snowSpeed).toBeCloseTo(32, 9);
    expect(weatherParams(1, "field", false).snowSpeed).toBeCloseTo(105, 9);
  });
});

describe("approachIntent + directional storm feedback", () => {
  const base: WeatherScene = {
    phase: "field",
    layout: { igloo: { x: 10, y: 10 }, iglooDist: 78 },
    boss: null,
    leg: 1,
    legTime: 0,
    penguins: [{ id: 1, x: 40, y: 10 } as never], // 30 tiles east of the igloo
    interior: null,
    inputs: {},
  };
  // Screen inputs that map exactly to ground directions:
  // toward igloo = ground (-1, 0) → (-0.8944, -0.4472); away = (0.8944, 0.4472);
  // sideways = ground (0, 1) → (-0.8944, 0.4472).
  const TOWARD = { seq: 1, moveX: -0.894427, moveY: -0.447214, interact: false };
  const AWAY = { seq: 1, moveX: 0.894427, moveY: 0.447214, interact: false };
  const SIDEWAYS = { seq: 1, moveX: -0.894427, moveY: 0.447214, interact: false };

  it("returns +1 walking straight toward the igloo and -1 walking straight away", () => {
    expect(approachIntent({ ...base, inputs: { 1: TOWARD } }, [1])).toBeCloseTo(1, 3);
    expect(approachIntent({ ...base, inputs: { 1: AWAY } }, [1])).toBeCloseTo(-1, 3);
  });

  it("returns 0 sideways, idle, below the input threshold, remote-only, off-field, or without inputs", () => {
    expect(approachIntent({ ...base, inputs: { 1: SIDEWAYS } }, [1])).toBeCloseTo(0, 3);
    expect(approachIntent({ ...base, inputs: { 1: { ...TOWARD, moveX: 0, moveY: 0 } } }, [1])).toBe(
      0,
    );
    expect(
      approachIntent({ ...base, inputs: { 1: { ...TOWARD, moveX: 0.05, moveY: 0 } } }, [1]),
    ).toBe(0);
    expect(approachIntent({ ...base, inputs: { 1: TOWARD } }, [2])).toBe(0);
    expect(approachIntent({ ...base, phase: "boss", inputs: { 1: TOWARD } }, [1])).toBe(0);
    expect(approachIntent({ ...base, phase: "collapse", inputs: { 1: TOWARD } }, [1])).toBe(0);
    expect(approachIntent({ ...base, phase: "igloo_interior", inputs: { 1: TOWARD } }, [1])).toBe(
      0,
    );
    expect(approachIntent({ ...base, inputs: undefined }, [1])).toBe(0);
    expect(
      approachIntent(
        { ...base, penguins: [{ id: 1, x: 10, y: 10 } as never], inputs: { 1: TOWARD } },
        [1],
      ),
    ).toBe(0);
  });

  it("averages weighted by input magnitude across local penguins (remote penguins ignored)", () => {
    const scene: WeatherScene = {
      ...base,
      penguins: [
        { id: 1, x: 40, y: 10 } as never,
        { id: 2, x: 30, y: 10 } as never,
        { id: 3, x: 5, y: 10 } as never,
      ],
      inputs: {
        1: TOWARD, // weight 1, dot +1
        2: { ...AWAY, moveX: AWAY.moveX * 0.4, moveY: AWAY.moveY * 0.4 }, // weight 0.4, dot -1
        3: TOWARD, // not local
      },
    };
    expect(approachIntent(scene, [1, 2])).toBeCloseTo((1 - 0.4) / 1.4, 3);
  });

  it("stormWithApproach: ±0.18, clamped 0.04..1, approach clamped to [-1, 1]", () => {
    expect(APPROACH_STORM_DELTA).toBeCloseTo(0.18, 9);
    expect(stormWithApproach(0.4, 1)).toBeCloseTo(0.22, 9);
    expect(stormWithApproach(0.4, 0)).toBeCloseTo(0.4, 9);
    expect(stormWithApproach(0.4, -1)).toBeCloseTo(0.58, 9);
    expect(stormWithApproach(0.1, 1)).toBe(0.04);
    expect(stormWithApproach(0.95, -1)).toBe(1);
    expect(stormWithApproach(0.4, 5)).toBeCloseTo(0.22, 9);
    expect(stormWithApproach(0.4, -9)).toBeCloseTo(0.58, 9);
  });

  it("smoothApproach eases at tau = 0.25 s and clamps to [-1, 1]", () => {
    expect(APPROACH_TAU).toBeCloseTo(0.25, 9);
    expect(smoothApproach(0, 1, 0.25)).toBeCloseTo(1 - Math.exp(-1), 6);
    expect(smoothApproach(0, 1, 0)).toBe(0);
    expect(smoothApproach(-0.5, 1, 1)).toBeCloseTo(1 - 1.5 * Math.exp(-4), 6);
    expect(smoothApproach(0, 5, 1)).toBeCloseTo(1 - Math.exp(-4), 6);
    expect(smoothApproach(0, -9, 1)).toBeCloseTo(-(1 - Math.exp(-4)), 6);
    // converges toward the target
    let v = 0;
    for (let i = 0; i < 120; i++) v = smoothApproach(v, 0.8, 1 / 60);
    expect(v).toBeCloseTo(0.8, 2);
  });

  it("weatherParams approach: approaching is calmer than retreating; default unchanged", () => {
    const dir = { x: 0.6, y: 0.8 };
    const toward = weatherParams(0.3, "field", false, dir, 1);
    const neutral = weatherParams(0.3, "field", false, dir, 0);
    const away = weatherParams(0.3, "field", false, dir, -1);
    expect(toward.snowCount).toBeLessThan(neutral.snowCount);
    expect(neutral.snowCount).toBeLessThan(away.snowCount);
    expect(toward.streakCount).toBeLessThan(neutral.streakCount);
    expect(neutral.streakCount).toBeLessThan(away.streakCount);
    expect(toward.gradeAlpha).toBeLessThan(neutral.gradeAlpha);
    expect(neutral.gradeAlpha).toBeLessThan(away.gradeAlpha);
    expect(Math.hypot(toward.windX, toward.windY)).toBeLessThan(
      Math.hypot(neutral.windX, neutral.windY),
    );
    expect(Math.hypot(neutral.windX, neutral.windY)).toBeLessThan(
      Math.hypot(away.windX, away.windY),
    );
    expect(toward.snowSpeed).toBeLessThan(away.snowSpeed);
    expect(toward.auroraAlpha).toBeGreaterThan(neutral.auroraAlpha);
    expect(neutral.auroraAlpha).toBeGreaterThan(away.auroraAlpha);
    expect(weatherParams(0.3, "field", false, dir)).toEqual(neutral);
    // approaching keeps the wind direction (unit vector preserved)
    const mt = Math.hypot(toward.windX, toward.windY);
    expect(toward.windX / mt).toBeCloseTo(0.6, 3);
    expect(toward.windY / mt).toBeCloseTo(0.8, 3);
    // storm 0.3: toward 0.12 → 12–13 streaks; neutral 35; away 0.48 → 58 streaks
    expect(neutral.streakCount).toBe(35); // round((0.30 - 0.02) / 0.48 * 60)
    expect(toward.streakCount).toBeGreaterThanOrEqual(12);
    expect(toward.streakCount).toBeLessThanOrEqual(13);
    expect(away.streakCount).toBeGreaterThanOrEqual(57);
    expect(away.streakCount).toBeLessThanOrEqual(58);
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
