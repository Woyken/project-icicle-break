/**
 * Pure weather / cold-stage helpers for the renderer. No Pixi or DOM imports so they can
 * be unit tested directly. Storm intensity is 0..1 and drives snow, wind and colour grade.
 */

import type { Boss, InteriorState, LegLayout, Penguin, PenguinState, RunPhase } from "../sim/types";
import { groundToScreen } from "./iso";

export type ColdStage = "calm" | "shiver" | "cold" | "downed" | "frozen" | "disconnected";

/** heat / maxHeat thresholds from spec §5.1 (calm > 0.6 ≥ shiver > 0.3 ≥ cold). */
export const COLD_CALM_THRESHOLD = 0.6;
export const COLD_SHIVER_THRESHOLD = 0.3;

export const MAX_SNOWFLAKES = 150;
export const MAX_STREAKS = 60;

/** Distance factor F(D) from spec §5.1, clamped to [0.75, 3.0]. */
export function distanceFactor(distToIgloo: number, iglooDist: number): number {
  const safeDist = Math.max(0, distToIgloo);
  const safeGoal = Math.max(1e-6, iglooDist);
  return clamp(0.75 + 0.75 * (safeDist / safeGoal), 0.75, 3.0);
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function coldHeatFraction(heat: number, maxHeat: number): number {
  if (!(maxHeat > 0)) return 0;
  return clamp(heat / maxHeat, 0, 1);
}

/** Cold visual stage from penguin state + heat fraction (spec §5.1 / §8). */
export function coldStageFor(state: PenguinState, heat: number, maxHeat: number): ColdStage {
  switch (state) {
    case "downed":
      return "downed";
    case "frozenSolid":
      return "frozen";
    case "disconnected":
      return "disconnected";
    default: {
      const frac = coldHeatFraction(heat, maxHeat);
      if (frac > COLD_CALM_THRESHOLD) return "calm";
      if (frac > COLD_SHIVER_THRESHOLD) return "shiver";
      return "cold";
    }
  }
}

export function coldStageOf(penguin: Pick<Penguin, "state" | "heat" | "maxHeat">): ColdStage {
  return coldStageFor(penguin.state, penguin.heat, penguin.maxHeat);
}

/** True when the cold stage plays shiver/cold animation + breath puffs. */
export function isColdStage(stage: ColdStage): boolean {
  return stage === "shiver" || stage === "cold";
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/**
 * Penguin base frame key for a cold stage, movement flag and animation clock (seconds).
 * Stepped frames: walk ~9.5 fps, idle ~2 fps, shiver ~10 fps, cold ~13 fps.
 */
export function pickPenguinFrameKey(stage: ColdStage, walking: boolean, clock: number): string {
  switch (stage) {
    case "downed":
    case "disconnected":
      return "penguin_downed";
    case "frozen":
      return "penguin_frozen";
    case "shiver":
      return `penguin_shiver_${mod(Math.floor(clock * 10), 2)}`;
    case "cold":
      return `penguin_cold_${mod(Math.floor(clock * 13), 2)}`;
    case "calm":
    default:
      return walking
        ? `penguin_walk_${mod(Math.floor(clock * 9.5), 4)}`
        : `penguin_idle_${mod(Math.floor(clock * 2), 2)}`;
  }
}

/**
 * Relative storm factor for a field leg: 0 at the igloo, rising with F(D) and a small leg
 * time / leg-number ramp, clamped to 0..1.
 */
export function fieldStormFactor(
  distToIgloo: number,
  iglooDist: number,
  leg = 1,
  legTime = 0,
): number {
  const f = distanceFactor(distToIgloo, iglooDist);
  const relative = (f - 0.75) / (3.0 - 0.75);
  const ramp = clamp(legTime / 90, 0, 1) * 0.12 + clamp(leg - 1, 0, 2) * 0.04;
  return clamp(relative + ramp, 0, 1);
}

export interface WeatherScene {
  phase: RunPhase;
  layout: Pick<LegLayout, "igloo" | "iglooDist">;
  boss: Pick<Boss, "state"> | null;
  leg: number;
  legTime: number;
  penguins: readonly Penguin[];
  interior: InteriorState | null;
}

export const BOSS_STORM_BASE = 0.5;
export const BOSS_ROAR_STORM = 1.0;
export const COLLAPSE_STORM = 0.74;
export const INTERIOR_STORM = 0.05;

/** Scene storm intensity 0..1 for weather cues (field distance, boss roar, collapse). */
export function sceneStormFactor(scene: WeatherScene, localIds: readonly number[]): number {
  switch (scene.phase) {
    case "igloo_interior":
      return INTERIOR_STORM;
    case "collapse":
      return COLLAPSE_STORM;
    case "boss": {
      const state = scene.boss?.state;
      if (state === "roar") return BOSS_ROAR_STORM;
      if (state === "intro") return 0.72;
      if (state === "dead") return 0.3;
      return BOSS_STORM_BASE;
    }
    case "results":
      return 0.25;
    case "field":
    default: {
      const localSet = new Set(localIds);
      let chosen = scene.penguins.filter((p) => localSet.has(p.id));
      if (chosen.length === 0) chosen = scene.penguins.slice(0, 1);
      let x = scene.layout.igloo.x;
      let y = scene.layout.igloo.y;
      if (chosen.length > 0) {
        x = 0;
        y = 0;
        for (const p of chosen) {
          x += p.x;
          y += p.y;
        }
        x /= chosen.length;
        y /= chosen.length;
      }
      const dist = Math.hypot(x - scene.layout.igloo.x, y - scene.layout.igloo.y);
      return fieldStormFactor(dist, scene.layout.iglooDist, scene.leg, scene.legTime);
    }
  }
}

export interface WeatherParams {
  storm: number;
  snowCount: number;
  streakCount: number;
  /** Base downward snow speed in CSS px/s. */
  snowSpeed: number;
  /** Wind vector in CSS px/s (screen space). */
  windX: number;
  windY: number;
  /** Wind streak travel speed in CSS px/s. */
  streakSpeed: number;
  /** Dark/cold colour grade overlay alpha. */
  gradeAlpha: number;
  gradeColor: number;
  /** Aurora ribbon opacity multiplier. */
  auroraAlpha: number;
}

export const GRADE_COLOR = 0x0a1538;

export interface WindDirection {
  /** Unit screen-space direction the wind blows toward. */
  x: number;
  y: number;
}

/** Default screen-left wind used outside the field, at the igloo, or without a direction. */
export const FALLBACK_WIND_DIR: WindDirection = { x: -1, y: 0 };
export const WIND_MIN_DISTANCE = 0.25;
export const WIND_CALM_SPEED = 26;
export const WIND_STORM_SPEED = 240;

/** Centroid of local penguins on the ground (falls back to the first penguin). */
function localGroundCentroid(
  scene: WeatherScene,
  localIds: readonly number[],
): { x: number; y: number; hasPenguin: boolean } {
  const localSet = new Set(localIds);
  let chosen = scene.penguins.filter((p) => localSet.has(p.id));
  if (chosen.length === 0) chosen = scene.penguins.slice(0, 1);
  if (chosen.length === 0) return { x: 0, y: 0, hasPenguin: false };
  let x = 0;
  let y = 0;
  for (const p of chosen) {
    x += p.x;
    y += p.y;
  }
  return { x: x / chosen.length, y: y / chosen.length, hasPenguin: true };
}

/**
 * Unit screen-space wind direction for the current frame.
 * On a field leg the wind blows FROM the igloo TOWARD the local player centroid (projected
 * through the isometric transform): walking into the wind leads to the next igloo.
 * Near the igloo (very small distance), outside the field, or without penguins it falls back
 * to the deterministic screen-left wind.
 */
export function windDirection(scene: WeatherScene, localIds: readonly number[]): WindDirection {
  if (scene.phase !== "field") return FALLBACK_WIND_DIR;
  const centroid = localGroundCentroid(scene, localIds);
  if (!centroid.hasPenguin) return FALLBACK_WIND_DIR;
  const gx = centroid.x - scene.layout.igloo.x;
  const gy = centroid.y - scene.layout.igloo.y;
  if (Math.hypot(gx, gy) < WIND_MIN_DISTANCE) return FALLBACK_WIND_DIR;
  const screen = groundToScreen(gx, gy);
  const len = Math.hypot(screen.x, screen.y);
  if (!(len > 1e-9)) return FALLBACK_WIND_DIR;
  return { x: screen.x / len, y: screen.y / len };
}

/** Particle budget / motion parameters for a storm level, phase and motion preference. */
export function weatherParams(
  storm: number,
  phase: RunPhase,
  reducedMotion = false,
  windDir: WindDirection = FALLBACK_WIND_DIR,
): WeatherParams {
  const raw = clamp(storm, 0, 1);
  // Interiors stay calm and results are toned down no matter what storm value is passed.
  const s =
    phase === "igloo_interior"
      ? Math.min(raw, 0.05)
      : phase === "results"
        ? Math.min(raw, 0.45)
        : raw;
  let snowCount = Math.round(lerp(44, MAX_SNOWFLAKES, s));
  let streakCount = Math.round(clamp((s - 0.08) / 0.92, 0, 1) * MAX_STREAKS);
  let snowSpeed = lerp(46, 160, s);
  // Wind magnitude grows with the storm; the interior is always calm (zero wind).
  let windMag = phase === "igloo_interior" ? 0 : WIND_CALM_SPEED + WIND_STORM_SPEED * s * s;
  let streakSpeed = lerp(190, 720, s);
  // The field ground is already night-graded (blue-hour multiply + tile tint), so the storm
  // overlay only adds a gentle extra darkening on top as the storm rises.
  let gradeAlpha = phase === "igloo_interior" ? 0.05 : 0.32 * s;
  if (phase === "collapse") gradeAlpha = Math.max(gradeAlpha, 0.24);
  if (phase === "results") gradeAlpha = Math.min(gradeAlpha, 0.12);

  // Interior is always cosy and calm regardless of the passed storm value.
  if (phase === "igloo_interior") {
    snowCount = Math.min(snowCount, 34);
    streakCount = 0;
  }

  if (reducedMotion) {
    snowCount = Math.round(snowCount * 0.3);
    streakCount = Math.round(streakCount * 0.25);
    snowSpeed *= 0.3;
    windMag *= 0.25;
    streakSpeed *= 0.3;
    gradeAlpha *= 0.8;
  }
  const dirLen = Math.hypot(windDir.x, windDir.y);
  const dirX = dirLen > 1e-9 ? windDir.x / dirLen : FALLBACK_WIND_DIR.x;
  const dirY = dirLen > 1e-9 ? windDir.y / dirLen : FALLBACK_WIND_DIR.y;
  const windX = dirX * windMag;
  const windY = dirY * windMag;

  let auroraAlpha: number;
  switch (phase) {
    case "igloo_interior":
      auroraAlpha = 0.24;
      break;
    case "results":
      auroraAlpha = 0.55;
      break;
    default:
      auroraAlpha = 0.62 - 0.26 * s;
      break;
  }
  if (reducedMotion) auroraAlpha *= 0.8;

  return {
    storm: s,
    snowCount: clamp(snowCount, 0, MAX_SNOWFLAKES),
    streakCount: clamp(streakCount, 0, MAX_STREAKS),
    snowSpeed,
    windX,
    windY,
    streakSpeed,
    gradeAlpha: clamp(gradeAlpha, 0, 0.6),
    gradeColor: GRADE_COLOR,
    auroraAlpha,
  };
}

/** Collapse animation progress 0..1 from the sim's remaining collapse timer. */
export function collapseProgress(collapseTimer: number, total = 2.2): number {
  if (!(total > 0)) return 1;
  return clamp(1 - collapseTimer / total, 0, 1);
}
