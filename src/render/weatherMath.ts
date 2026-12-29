/**
 * Pure weather / cold-stage helpers for the renderer. No Pixi or DOM imports so they can
 * be unit tested directly. Storm intensity is 0..1 and drives snow, wind and colour grade.
 */

import type {
  Boss,
  InteriorState,
  LegLayout,
  Penguin,
  PenguinState,
  PlayerInput,
  RunPhase,
} from "../sim/types";
import { groundToScreen } from "./iso";

export type ColdStage =
  | "calm"
  | "chilly"
  | "shiver"
  | "cold"
  | "freezing"
  | "critical"
  | "downed"
  | "frozen"
  | "disconnected";

/** Active (non-downed/frozen) cold tiers on heatFrac = heat / maxHeat. */
export type ColdTier = "calm" | "chilly" | "shiver" | "cold" | "freezing" | "critical";

/**
 * Six gradual cold tiers on heatFrac (upper bound exclusive):
 * calm > 0.80 ≥ chilly > 0.65 ≥ shiver > 0.45 ≥ cold > 0.30 ≥ freezing > 0.18 ≥ critical.
 */
export const COLD_CALM_THRESHOLD = 0.8;
export const COLD_CHILLY_THRESHOLD = 0.65;
export const COLD_SHIVER_THRESHOLD = 0.45;
export const COLD_COLD_THRESHOLD = 0.3;
export const COLD_FREEZING_THRESHOLD = 0.18;

/** Deepest blue body tint at critical cold. */
export const COLD_TINT_DEEP = 0x9cc6ff;
/** Maximum shiver amplitudes (world px) — deliberately gentle. */
export const COLD_SHIVER_AMP_MAX = 0.68;
export const COLD_SHIVER_SPEED_MIN = 28;
export const COLD_SHIVER_SPEED_MAX = 40;
/** Peak frost overlay alpha near 0 heat. */
export const COLD_FROST_ALPHA_MAX = 0.95;
/** Peak halo opacity around the feet in the critical tier. */
export const COLD_HALO_ALPHA_MAX = 0.7;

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

/** Active cold tier for a heat fraction (0..1): calm → chilly → shiver → cold → freezing → critical. */
export function coldTierForFraction(frac: number): ColdTier {
  const f = clamp(frac, 0, 1);
  if (f > COLD_CALM_THRESHOLD) return "calm";
  if (f > COLD_CHILLY_THRESHOLD) return "chilly";
  if (f > COLD_SHIVER_THRESHOLD) return "shiver";
  if (f > COLD_COLD_THRESHOLD) return "cold";
  if (f > COLD_FREEZING_THRESHOLD) return "freezing";
  return "critical";
}

/** Cold visual stage from penguin state + heat fraction. */
export function coldStageFor(state: PenguinState, heat: number, maxHeat: number): ColdStage {
  switch (state) {
    case "downed":
      return "downed";
    case "frozenSolid":
      return "frozen";
    case "disconnected":
      return "disconnected";
    default:
      return coldTierForFraction(coldHeatFraction(heat, maxHeat));
  }
}

export function coldStageOf(penguin: Pick<Penguin, "state" | "heat" | "maxHeat">): ColdStage {
  return coldStageFor(penguin.state, penguin.heat, penguin.maxHeat);
}

/** True for any active cold tier below calm (chilly .. critical). */
export function isColdStage(stage: ColdStage): boolean {
  return (
    stage === "chilly" ||
    stage === "shiver" ||
    stage === "cold" ||
    stage === "freezing" ||
    stage === "critical"
  );
}

/** True when the penguin shivers visibly and shows frost / breath (shiver .. critical). */
export function isShiveringStage(stage: ColdStage): boolean {
  return stage === "shiver" || stage === "cold" || stage === "freezing" || stage === "critical";
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/**
 * Penguin base frame key for a cold stage, movement flag and animation clock (seconds).
 * calm / chilly keep normal idle+walk frames; shiver / cold use the shiver pair;
 * freezing / critical use the strong-cold pair. Stepped 2 fps idle, 9.5 fps walk,
 * 10 fps shiver, 13 fps cold.
 */
export function pickPenguinFrameKey(stage: ColdStage, walking: boolean, clock: number): string {
  switch (stage) {
    case "downed":
    case "disconnected":
      return "penguin_downed";
    case "frozen":
      return "penguin_frozen";
    case "shiver":
    case "cold":
      return `penguin_shiver_${mod(Math.floor(clock * 10), 2)}`;
    case "freezing":
    case "critical":
      return `penguin_cold_${mod(Math.floor(clock * 13), 2)}`;
    case "calm":
    case "chilly":
    default:
      return walking
        ? `penguin_walk_${mod(Math.floor(clock * 9.5), 4)}`
        : `penguin_idle_${mod(Math.floor(clock * 2), 2)}`;
  }
}

export interface ColdVisual {
  /** Active tier for this heat fraction. */
  stage: ColdTier;
  /** Overall coldness 0..1 (smoothstep, 0 at ≥ 0.80 → 1 at 0). */
  coldness: number;
  /** Continuous body tint: white (warm) → deep cool blue (critical). */
  tint: number;
  /** Frost overlay alpha: 0 at ≥ 0.65 → ~0.95 near 0. */
  frostAlpha: number;
  /** Seconds between breath puffs; 0 = none (calm). */
  breathInterval: number;
  /** Peak horizontal shiver amplitude in px (0 in calm/chilly, ≤ 0.68). */
  shiverAmp: number;
  /** Primary horizontal shiver angular speed (rad/s). */
  shiverSpeed: number;
  /** Vertical shiver angular speed (rad/s); vertical amplitude is 0.35 × horizontal. */
  shiverSpeedY: number;
  /** Foot ice-crystal growth 0..1 (0 through cold, 0→1 across freezing, 1 in critical). */
  crystals: number;
  /** Pale-cyan halo opacity around the feet (critical tier only, ≤ 0.7). */
  haloAlpha: number;
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function mixRgb(a: number, b: number, t: number): number {
  const k = clamp(t, 0, 1);
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * k);
  const g = Math.round(ag + (bg - ag) * k);
  const bl = Math.round(ab + (bb - ab) * k);
  return (r << 16) | (g << 8) | bl;
}

/** Piecewise-linear breath cadence (seconds) anchored across the cold tiers. */
const BREATH_ANCHORS: readonly (readonly [number, number])[] = [
  [0.8, 2.9],
  [0.72, 2.6],
  [0.65, 2.0],
  [0.575, 1.7],
  [0.45, 1.5],
  [0.375, 1.25],
  [0.3, 1.08],
  [0.24, 0.95],
  [0.18, 0.84],
  [0.0, 0.68],
];

function breathIntervalFor(frac: number): number {
  if (frac > COLD_CALM_THRESHOLD) return 0;
  for (let i = 0; i < BREATH_ANCHORS.length - 1; i++) {
    const hi = BREATH_ANCHORS[i];
    const lo = BREATH_ANCHORS[i + 1];
    if (!hi || !lo) continue;
    if (frac <= hi[0] && frac >= lo[0]) {
      const span = hi[0] - lo[0];
      const u = span > 1e-9 ? (hi[0] - frac) / span : 0;
      return lerp(hi[1], lo[1], u);
    }
  }
  return 0.68;
}

/**
 * Continuous cold visuals for a heat fraction (0..1): every scalar interpolates smoothly
 * with heat so crossing a tier boundary never pops tint, frost, breath cadence, shiver
 * amplitude or foot crystals. Downed/frozen are separate states handled by the caller.
 */
export function coldVisualFor(heatFraction: number): ColdVisual {
  const frac = clamp(heatFraction, 0, 1);
  const stage = coldTierForFraction(frac);

  // Overall coldness: 0 from 0.80 up, easing to 1 at 0.
  const coldness = smoothstep(clamp((COLD_CALM_THRESHOLD - frac) / COLD_CALM_THRESHOLD, 0, 1));

  // Body tint: white until 0.80, reaching the deep blue around critical entry (~0.18).
  const tintMix = smoothstep(clamp((COLD_CALM_THRESHOLD - frac) / 0.62, 0, 1));
  const tint = mixRgb(0xffffff, COLD_TINT_DEEP, tintMix);

  // Frost overlay: 0 at ≥ 0.65, linear to ~0.95 near 0.
  const frostAlpha = COLD_FROST_ALPHA_MAX * clamp((COLD_CHILLY_THRESHOLD - frac) / 0.55, 0, 1);

  // Breath cadence: none while calm, then a smooth 2.9 s → 0.68 s ramp.
  const breathInterval = breathIntervalFor(frac);

  // Shiver: 0 in calm/chilly, smooth ramp with finite onset slope below 0.65 up to 0.68 px
  // (≈0.15 px at the top of the shiver tier, ≈0.45 px at the cold/freezing edge, 0.68 max).
  let shiverAmp = 0;
  let shiverSpeed = COLD_SHIVER_SPEED_MIN;
  if (frac < COLD_CHILLY_THRESHOLD) {
    const t = clamp((COLD_CHILLY_THRESHOLD - frac) / COLD_CHILLY_THRESHOLD, 0, 1);
    shiverAmp = COLD_SHIVER_AMP_MAX * (1 - Math.pow(1 - t, 2.05));
    shiverSpeed = lerp(COLD_SHIVER_SPEED_MIN, COLD_SHIVER_SPEED_MAX, Math.pow(t, 0.8));
  }
  const shiverSpeedY = shiverSpeed * 0.72;

  // Foot crystals: none through cold, growing 0→1 across freezing, full at critical.
  let crystals = 0;
  if (frac <= COLD_FREEZING_THRESHOLD) {
    crystals = 1;
  } else if (frac < COLD_COLD_THRESHOLD) {
    crystals = clamp(
      (COLD_COLD_THRESHOLD - frac) / (COLD_COLD_THRESHOLD - COLD_FREEZING_THRESHOLD),
      0,
      1,
    );
  }

  // Halo: critical tier only (frac ≤ 0.18), fading in smoothly toward 0.
  const haloAlpha =
    frac > COLD_FREEZING_THRESHOLD
      ? 0
      : COLD_HALO_ALPHA_MAX *
        smoothstep(clamp((COLD_FREEZING_THRESHOLD - frac) / COLD_FREEZING_THRESHOLD, 0, 1));

  return {
    stage,
    coldness,
    tint,
    frostAlpha,
    breathInterval,
    shiverAmp,
    shiverSpeed,
    shiverSpeedY,
    crystals,
    haloAlpha,
  };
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
  /** Live sim inputs (RunState.inputs) — used for directional approach feedback. */
  inputs?: Record<number, PlayerInput>;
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
/** Field wind magnitude (screen px/s) = CALM + STORM * storm^EXPONENT (interior = 0). */
export const WIND_CALM_SPEED = 55;
export const WIND_STORM_SPEED = 410;
export const WIND_STORM_EXPONENT = 0.9;
/** Snow gravity/downward speed range (px/s) — kept low so the wind vector dominates motion. */
export const SNOW_FALL_SPEED_MIN = 32;
export const SNOW_FALL_SPEED_MAX = 105;
/** Storm reduction at full approach (+1) / increase at full retreat (-1). */
export const APPROACH_STORM_DELTA = 0.18;
/** Exponential smoothing time constant for the approach bias (seconds). */
export const APPROACH_TAU = 0.25;
/** Minimum input magnitude for a penguin to count as walking (and steering the feedback). */
export const APPROACH_MIN_INPUT = 0.1;

/** Wind speed magnitude (px/s) for a storm level and phase. */
export function windMagnitude(storm: number, phase: RunPhase): number {
  if (phase === "igloo_interior") return 0;
  const s = clamp(storm, 0, 1);
  return WIND_CALM_SPEED + WIND_STORM_SPEED * Math.pow(s, WIND_STORM_EXPONENT);
}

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

/**
 * Directional approach feedback in [-1, 1]: +1 when local penguins walk straight toward the
 * igloo (into the wind), -1 when walking straight away from it, 0 when idle / off-field.
 * Screen-relative inputs are converted to ground directions (spec §3.1) and dotted with the
 * ground vector from each penguin to the igloo, averaged weighted by input magnitude.
 */
export function approachIntent(scene: WeatherScene, localIds: readonly number[]): number {
  if (scene.phase !== "field" || !scene.inputs) return 0;
  const localSet = new Set(localIds);
  let weighted = 0;
  let totalWeight = 0;
  for (const p of scene.penguins) {
    if (!localSet.has(p.id)) continue;
    const input = scene.inputs[p.id];
    if (!input) continue;
    const mx = Number.isFinite(input.moveX) ? input.moveX : 0;
    const my = Number.isFinite(input.moveY) ? input.moveY : 0;
    const mag = Math.hypot(mx, my);
    if (mag <= APPROACH_MIN_INPUT) continue;
    // Screen-relative stick → normalised ground direction (same mapping as the sim).
    let gx = mx / 64 + my / 32;
    let gy = -mx / 64 + my / 32;
    const glen = Math.hypot(gx, gy);
    if (glen <= 1e-9) continue;
    gx /= glen;
    gy /= glen;
    // Ground vector from the penguin toward the igloo.
    const tx = scene.layout.igloo.x - p.x;
    const ty = scene.layout.igloo.y - p.y;
    const tlen = Math.hypot(tx, ty);
    if (tlen <= 1e-6) continue;
    const dot = clamp((gx * tx + gy * ty) / tlen, -1, 1);
    const weight = Math.min(1, mag);
    weighted += dot * weight;
    totalWeight += weight;
  }
  if (totalWeight <= 1e-9) return 0;
  return clamp(weighted / totalWeight, -1, 1);
}

/** Storms calm down when approaching the igloo (+1) and intensify when retreating (-1). */
export function stormWithApproach(storm: number, approach: number): number {
  const a = clamp(approach, -1, 1);
  return clamp(storm - APPROACH_STORM_DELTA * a, 0.04, 1);
}

/** Exponential smoothing for the approach bias (tau = 0.25 s); dt ≤ 0 keeps the previous value. */
export function smoothApproach(
  previous: number,
  target: number,
  dt: number,
  tau: number = APPROACH_TAU,
): number {
  const prev = clamp(previous, -1, 1);
  const tgt = clamp(target, -1, 1);
  if (!(dt > 0)) return prev;
  const k = 1 - Math.exp(-dt / Math.max(1e-4, tau));
  return clamp(prev + (tgt - prev) * k, -1, 1);
}

/** Particle budget / motion parameters for a storm level, phase and motion preference. */
export function weatherParams(
  storm: number,
  phase: RunPhase,
  reducedMotion = false,
  windDir: WindDirection = FALLBACK_WIND_DIR,
  approach = 0,
): WeatherParams {
  // Optional directional feedback: approaching the igloo calms the storm, retreating worsens it.
  // With approach = 0 (default) the input storm is used unchanged.
  const raw = approach === 0 ? clamp(storm, 0, 1) : clamp(stormWithApproach(storm, approach), 0, 1);
  // Interiors stay calm and results are toned down no matter what storm value is passed.
  const s =
    phase === "igloo_interior"
      ? Math.min(raw, 0.05)
      : phase === "results"
        ? Math.min(raw, 0.45)
        : raw;
  let snowCount = Math.round(lerp(44, MAX_SNOWFLAKES, s));
  // Streaks ramp in early: ~40 at leg start (s ≈ 0.35), saturated by s ≈ 0.5, 0 near calm.
  let streakCount = Math.round(clamp((s - 0.02) / 0.48, 0, 1) * MAX_STREAKS);
  let snowSpeed = lerp(SNOW_FALL_SPEED_MIN, SNOW_FALL_SPEED_MAX, s);
  // Wind magnitude grows with the storm; the interior is always calm (zero wind).
  let windMag = windMagnitude(s, phase);
  let streakSpeed = lerp(220, 760, s);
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
