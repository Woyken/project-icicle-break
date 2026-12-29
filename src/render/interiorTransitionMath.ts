/**
 * Pure timeline / easing / camera-pose helpers for the smooth igloo enter (field → interior)
 * and exit (interior → collapse) transitions. No Pixi/DOM imports so it is unit testable.
 *
 * Enter (~1.2 s): an exterior snapshot zooms into the igloo while an icy wash blooms in
 * (~0.42 s); underneath, the interior camera starts zoomed on the bottom entry mat and eases
 * back/up to the full-room fit pose while the wash fades (~0.78 s).
 * Exit (~0.55 s): the interior snapshot zooms/pans toward the top exit mat while the wash
 * blooms, then fades out to reveal the exterior collapse scene already ticking underneath.
 */

import { clamp, lerp } from "../sim/math";
import type { InteriorState } from "../sim/types";
import { interiorTarget, interiorZoom, type CameraPose } from "./cameraMath";
import { groundToScreen, type Point } from "./iso";

export type InteriorGeometry = Pick<InteriorState, "width" | "height" | "entry" | "exit">;

export const ENTER_SNAPSHOT_DURATION = 0.42;
export const ENTER_REVEAL_DURATION = 0.78;
export const ENTER_DURATION = ENTER_SNAPSHOT_DURATION + ENTER_REVEAL_DURATION;
export const ENTER_WASH_FADE_DURATION = 0.34;
export const ENTER_WASH_MAX = 0.92;
export const ENTER_SNAPSHOT_ZOOM_END = 1.55;
export const ENTER_SNAPSHOT_CENTER_BIAS = 0.24;
export const ENTER_BLOOM_WINDOW = 0.28;
export const ENTER_BLOOM_MAX = 0.85;
export const ENTER_GLITTER_WINDOW = 0.24;

/** Interior reveal starts at ~1.9× the room-fit zoom, focused on the bottom entry mat. */
export const ENTRY_ZOOM_MULT = 1.9;
export const ENTRY_MAX_ZOOM = 3.0;
export const ENTRY_LOOK_OFFSET_X = -10;
export const ENTRY_LOOK_OFFSET_Y = -26;

/**
 * Exit timeline (~0.82 s): the snapshot zoom toward the TOP exit mat is the star, with a
 * smooth ease-in-out and no white flash. Snapshot stays fully opaque until 0.48 s, then
 * crossfades over 0.32 s to the exterior collapse (whose camera settles from a slight push-in
 * back to its normal pose). Wash is only a soft tint (≤ 0.20) and the bloom a restrained glow.
 */
export const EXIT_DURATION = 0.82;
export const EXIT_ZOOM_DURATION = 0.54;
export const EXIT_ZOOM_END = 1.7;
export const EXIT_CENTER_BIAS = 0.3;
export const EXIT_PAN_UP = 20;
export const EXIT_FADE_START = 0.48;
export const EXIT_FADE_DURATION = 0.32;
export const EXIT_WASH_MAX = 0.2;
export const EXIT_WASH_HALF_WINDOW = 0.34;
export const EXIT_BLOOM_MAX = 0.42;
export const EXIT_BLOOM_HALF_WINDOW = 0.3;
export const EXIT_GLITTER_HALF_WINDOW = 0.26;
export const EXIT_EXTERIOR_ZOOM_START = 1.14;
export const EXIT_EXTERIOR_SETTLE_START = 0.28;

export function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

export function easeInCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x;
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Full-room fit pose (identical to `desiredCamera` during igloo_interior). */
export function roomFitPose(interior: InteriorGeometry, paneW: number, paneH: number): CameraPose {
  return {
    x: interiorTarget(interior as InteriorState).x,
    y: interiorTarget(interior as InteriorState).y,
    zoom: interiorZoom(interior as InteriorState, paneW, paneH),
  };
}

/** World-pixel position of the bottom entry mat. */
export function entryFocusWorld(interior: InteriorGeometry): Point {
  return groundToScreen(interior.entry.x, interior.entry.y);
}

/** World-pixel position of the top exit mat centre. */
export function exitFocusWorld(interior: InteriorGeometry): Point {
  return groundToScreen(
    interior.exit.x + interior.exit.w / 2,
    interior.exit.y + interior.exit.h / 2,
  );
}

/** Zoomed-in interior camera pose focused on the bottom entry / arriving penguins. */
export function interiorEntryPose(
  interior: InteriorGeometry,
  paneW: number,
  paneH: number,
): CameraPose {
  const fit = roomFitPose(interior, paneW, paneH);
  const focus = entryFocusWorld(interior);
  const zoom = clamp(
    fit.zoom * ENTRY_ZOOM_MULT,
    Math.min(fit.zoom, ENTRY_MAX_ZOOM),
    ENTRY_MAX_ZOOM,
  );
  return {
    x: focus.x + ENTRY_LOOK_OFFSET_X,
    y: focus.y + ENTRY_LOOK_OFFSET_Y,
    zoom,
  };
}

export interface EnterSample {
  /** Interior camera pose at this instant (entry-focus → room fit). */
  camera: CameraPose;
  /** Exterior snapshot overlay opacity (1 during the zoom-over phase, 0 during the reveal). */
  snapshotAlpha: number;
  snapshotScale: number;
  snapshotTowardCenter: number;
  /** Icy wash/wipe opacity over the cut. */
  washAlpha: number;
  /** Additive ice bloom around the cut. */
  bloomAlpha: number;
  /** 0..1 sparkle burst intensity, peaking at the cut. */
  glitter: number;
  done: boolean;
}

export function sampleEnterTransition(
  elapsed: number,
  fit: CameraPose,
  entry: CameraPose,
): EnterSample {
  const t = Math.max(0, elapsed);
  const cut = ENTER_SNAPSHOT_DURATION;
  if (t < cut) {
    const p = clamp(t / cut, 0, 1);
    return {
      camera: { x: entry.x, y: entry.y, zoom: entry.zoom },
      snapshotAlpha: 1,
      snapshotScale: 1 + (ENTER_SNAPSHOT_ZOOM_END - 1) * Math.pow(p, 1.8),
      snapshotTowardCenter: ENTER_SNAPSHOT_CENTER_BIAS * Math.pow(p, 1.6),
      washAlpha: ENTER_WASH_MAX * Math.pow(clamp((p - 0.28) / 0.72, 0, 1), 1.5),
      bloomAlpha: ENTER_BLOOM_MAX * Math.pow(p, 2.4),
      glitter: clamp(1 - Math.abs(t - cut) / ENTER_GLITTER_WINDOW, 0, 1),
      done: false,
    };
  }
  const r = clamp((t - cut) / ENTER_REVEAL_DURATION, 0, 1);
  const e = easeOutCubic(r);
  const camera: CameraPose = {
    x: lerp(entry.x, fit.x, e),
    y: lerp(entry.y, fit.y, e),
    zoom: lerp(entry.zoom, fit.zoom, e),
  };
  const ft = t - cut;
  return {
    camera,
    snapshotAlpha: 0,
    snapshotScale: ENTER_SNAPSHOT_ZOOM_END,
    snapshotTowardCenter: ENTER_SNAPSHOT_CENTER_BIAS,
    washAlpha: ENTER_WASH_MAX * (1 - easeOutCubic(clamp(ft / ENTER_WASH_FADE_DURATION, 0, 1))),
    bloomAlpha: ENTER_BLOOM_MAX * Math.pow(clamp(1 - ft / ENTER_GLITTER_WINDOW, 0, 1), 1.6),
    glitter: clamp(1 - ft / ENTER_GLITTER_WINDOW, 0, 1),
    done: t >= ENTER_DURATION,
  };
}

export interface ExitSample {
  snapshotAlpha: number;
  snapshotScale: number;
  snapshotTowardCenter: number;
  /** Upward screen pan (px) of the zoom focus, toward the top exit / wall. */
  panUp: number;
  /** Subtle soft tint over the crossfade (≤ 0.20 — never a white flash). */
  washAlpha: number;
  /** Restrained additive glow centred on the exit point, peaking at the crossfade start. */
  bloomAlpha: number;
  glitter: number;
  /** 0 → 1 ease of the underlying collapse camera settling from its slight push-in. */
  exteriorSettle: number;
  /** Multiplier applied to the normal collapse camera zoom (1.14 → 1.0, exactly 1 at done). */
  exteriorZoom: number;
  done: boolean;
}

export function sampleExitTransition(elapsed: number): ExitSample {
  const raw = Math.max(0, elapsed);
  const t = clamp(raw, 0, EXIT_DURATION);
  // Zoom: easeInOutCubic (gentle start, smooth finish), finishing before the fade completes.
  const zoomE = easeInOutCubic(clamp(t / EXIT_ZOOM_DURATION, 0, 1));
  const centerE = easeInOutCubic(clamp(t / EXIT_ZOOM_DURATION, 0, 1));
  const fade = easeInOutCubic(clamp((t - EXIT_FADE_START) / EXIT_FADE_DURATION, 0, 1));
  const sinceCross = Math.abs(t - EXIT_FADE_START);
  const settle = easeInOutCubic(
    clamp((t - EXIT_EXTERIOR_SETTLE_START) / (EXIT_DURATION - EXIT_EXTERIOR_SETTLE_START), 0, 1),
  );
  return {
    snapshotAlpha: 1 - fade,
    snapshotScale: 1 + (EXIT_ZOOM_END - 1) * zoomE,
    snapshotTowardCenter: EXIT_CENTER_BIAS * centerE,
    panUp: EXIT_PAN_UP * centerE,
    washAlpha: EXIT_WASH_MAX * clamp(1 - sinceCross / EXIT_WASH_HALF_WINDOW, 0, 1),
    bloomAlpha:
      EXIT_BLOOM_MAX * Math.pow(clamp(1 - sinceCross / EXIT_BLOOM_HALF_WINDOW, 0, 1), 1.6),
    glitter: clamp(1 - sinceCross / EXIT_GLITTER_HALF_WINDOW, 0, 1),
    exteriorSettle: settle,
    exteriorZoom: 1 + (EXIT_EXTERIOR_ZOOM_START - 1) * (1 - settle),
    done: raw >= EXIT_DURATION,
  };
}

/**
 * Advance timeline (~0.72 s): collapse → next field leg / boss arena. The departing collapse
 * frame holds briefly with a gentle continued drift/zoom toward the pane centre and a soft
 * snow-gust crossfade (very light tint, no white flash); underneath, the new scene's camera
 * settles from a slight push-in (×1.10) back to its exact normal pose.
 */
export const ADVANCE_DURATION = 0.72;
export const ADVANCE_HOLD_END = 0.18;
export const ADVANCE_FADE_DURATION = 0.42;
export const ADVANCE_ZOOM_DURATION = 0.54;
export const ADVANCE_ZOOM_END = 1.04;
export const ADVANCE_CENTER_BIAS = 0.16;
export const ADVANCE_WASH_MAX = 0.24;
export const ADVANCE_BLOOM_MAX = 0.3;
export const ADVANCE_BLOOM_HALF_WINDOW = 0.28;
export const ADVANCE_GLITTER_HALF_WINDOW = 0.22;
export const ADVANCE_EXTERIOR_ZOOM_START = 1.1;
export const ADVANCE_EXTERIOR_SETTLE_START = 0.08;

export interface AdvanceSample {
  snapshotAlpha: number;
  snapshotScale: number;
  snapshotTowardCenter: number;
  /** Subtle soft tint during the gust crossfade (≤ 0.24). */
  washAlpha: number;
  /** Soft icy glow pulse centred on the pane (≤ 0.30). */
  bloomAlpha: number;
  glitter: number;
  /** 0 → 1 ease of the new scene's camera settling from its slight push-in. */
  exteriorSettle: number;
  /** Multiplier applied to the new scene's camera zoom (1.10 → 1.0, exactly 1 at done). */
  exteriorZoom: number;
  done: boolean;
}

export function sampleAdvanceTransition(elapsed: number): AdvanceSample {
  const raw = Math.max(0, elapsed);
  const t = clamp(raw, 0, ADVANCE_DURATION);
  // Gentle continued drift/zoom of the departing frame (starts at exactly 1.0 / 0 bias at t=0).
  const drift = easeInOutCubic(clamp(t / ADVANCE_ZOOM_DURATION, 0, 1));
  // Fully opaque hold, then an eased crossfade finishing at 0.60 s (before done at 0.72 s).
  const fade = easeInOutCubic(clamp((t - ADVANCE_HOLD_END) / ADVANCE_FADE_DURATION, 0, 1));
  const mid = 0.36;
  const sinceMid = Math.abs(t - mid);
  const settle = easeInOutCubic(
    clamp(
      (t - ADVANCE_EXTERIOR_SETTLE_START) / (ADVANCE_DURATION - ADVANCE_EXTERIOR_SETTLE_START),
      0,
      1,
    ),
  );
  return {
    snapshotAlpha: 1 - fade,
    snapshotScale: 1 + (ADVANCE_ZOOM_END - 1) * drift,
    snapshotTowardCenter: ADVANCE_CENTER_BIAS * drift,
    washAlpha: ADVANCE_WASH_MAX * clamp(1 - sinceMid / (ADVANCE_DURATION - mid), 0, 1),
    bloomAlpha:
      ADVANCE_BLOOM_MAX * Math.pow(clamp(1 - sinceMid / ADVANCE_BLOOM_HALF_WINDOW, 0, 1), 1.6),
    glitter: clamp(1 - sinceMid / ADVANCE_GLITTER_HALF_WINDOW, 0, 1),
    exteriorSettle: settle,
    exteriorZoom: 1 + (ADVANCE_EXTERIOR_ZOOM_START - 1) * (1 - settle),
    done: raw >= ADVANCE_DURATION,
  };
}

export interface SnapshotSpritePose {
  x: number;
  y: number;
  scale: number;
}

/**
 * Screen position/scale for the full-pane snapshot sprite so that the pane point `(focusX,
 * focusY)` zooms by `scale`, drifts toward the pane centre by `towardCenter` (0..1) and is
 * shifted by `(panX, panY)` px. At scale 1 / towardCenter 0 / pan 0 this is the identity
 * (sprite centred on the pane), so the first transition frame matches the previous frame.
 */
export function snapshotSpritePose(
  focusX: number,
  focusY: number,
  paneW: number,
  paneH: number,
  scale: number,
  towardCenter: number,
  panX = 0,
  panY = 0,
): SnapshotSpritePose {
  const cx = paneW / 2;
  const cy = paneH / 2;
  const fx = focusX + panX;
  const fy = focusY + panY;
  const k = clamp(towardCenter, 0, 1);
  const targetX = fx + (cx - fx) * k;
  const targetY = fy + (cy - fy) * k;
  // Clamp the sprite centre so the scaled snapshot always covers the whole pane (no gaps at
  // the edges when the zoom focus is near a corner). For scale ≥ 1 the centre must be within
  // [pane - scale·pane/2, scale·pane/2].
  const x = clamp(targetX - scale * (fx - cx), paneW - (scale * paneW) / 2, (scale * paneW) / 2);
  const y = clamp(targetY - scale * (fy - cy), paneH - (scale * paneH) / 2, (scale * paneH) / 2);
  return { x, y, scale };
}
