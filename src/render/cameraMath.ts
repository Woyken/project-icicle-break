/**
 * Pure camera, culling and teammate-indicator math for the Pixi stage.
 * World coordinates are isometric world pixels (see `iso.ts`); camera `x/y` is the world
 * point shown at the centre of the pane and `zoom` is world px → CSS px.
 */

import { groundToScreen, screenToGround, type Point } from "./iso";
import type { Boss, InteriorState, LegLayout, Penguin, RunPhase } from "../sim/types";

export interface CameraPose {
  x: number;
  y: number;
  zoom: number;
}

export interface CameraState extends CameraPose {
  initialized: boolean;
}

/** Minimal slice of RunState the camera needs (RunState satisfies it structurally). */
export interface CameraScene {
  phase: RunPhase;
  penguins: readonly Penguin[];
  layout: LegLayout;
  interior: InteriorState | null;
  boss: Boss | null;
}

export const BASE_VIEW_W = 1024;
export const BASE_VIEW_H = 576;
/** Exponential smoothing time constant for the camera position (spec §4). */
export const CAMERA_TAU = 0.15;
export const ZOOM_TAU = 0.2;
/**
 * Multi-local zoom-out (no split panes until M3): fit the projected bounding box of ALL
 * local penguins inside 80% of the pane, zooming out to at most 0.30× base (never below an
 * absolute floor of 0.28) so one teammate cannot drag the view into empty snow.
 */
export const MIN_MULTI_ZOOM_FACTOR = 0.3;
export const MIN_MULTI_ZOOM_FLOOR = 0.28;
export const MULTI_FIT_FRACTION = 0.8;
/** Padding around the local penguin bounding box when fitting (world px). */
export const MULTI_FIT_PADDING = 96;
/** Headroom above the 16×11 room for walls / tall props. */
export const ROOM_HEADROOM = 104;

const DEFAULT_ROOM_W = 16;
const DEFAULT_ROOM_H = 11;
const ROOM_PAD_X = 26;
const ROOM_PAD_BOTTOM = 12;
const BOSS_FIT_W = 1120;
const BOSS_FIT_H = 600;
/** Slightly wider composition than the raw fit so arena edges + local player stay framed. */
const BOSS_FIT_SCALE = 0.87;
const BOSS_ZOOM_FLOOR_FACTOR = 0.5;
const BOSS_LOCAL_OFFSET_CLAMP = 6;
const BOSS_LOCAL_BLEND = 0.6;
const BOSS_LOCAL_OFFSET_Y = -18;
const COLLAPSE_ZOOM_MULT = 1.06;
const COLLAPSE_TARGET_Y = -44;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Base zoom: fit at least 1024×576 world px into the pane, capped at 2× (spec §4). */
export function baseZoom(paneW: number, paneH: number): number {
  if (!(paneW > 0) || !(paneH > 0)) return 1;
  return Math.min(Math.max(paneW / BASE_VIEW_W, paneH / BASE_VIEW_H), 2);
}

/** Local penguins in party order; falls back to the first penguin when none match. */
export function selectLocals(penguins: readonly Penguin[], localIds: readonly number[]): Penguin[] {
  const localSet = new Set(localIds);
  const locals = penguins.filter((p) => localSet.has(p.id));
  if (locals.length > 0) return locals;
  return penguins.length > 0 ? [penguins[0]] : [];
}

export function centroidOf(points: readonly { x: number; y: number }[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  return { x: x / points.length, y: y / points.length };
}

/** Static centre of the interior view: projected room centre including wall headroom. */
export function interiorTarget(interior: InteriorState | null): Point {
  const w = interior?.width ?? DEFAULT_ROOM_W;
  const h = interior?.height ?? DEFAULT_ROOM_H;
  const corners = [
    groundToScreen(0, 0),
    groundToScreen(w, 0),
    groundToScreen(w, h),
    groundToScreen(0, h),
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y);
    maxY = Math.max(maxY, c.y);
  }
  return {
    x: (minX + maxX) / 2,
    y: (minY - ROOM_HEADROOM + (maxY + ROOM_PAD_BOTTOM)) / 2,
  };
}

/** Zoom that fits the whole 16×11 room plus wall headroom inside the pane. */
export function interiorZoom(interior: InteriorState | null, paneW: number, paneH: number): number {
  if (!(paneW > 0) || !(paneH > 0)) return 1;
  const w = interior?.width ?? DEFAULT_ROOM_W;
  const h = interior?.height ?? DEFAULT_ROOM_H;
  const corners = [
    groundToScreen(0, 0),
    groundToScreen(w, 0),
    groundToScreen(w, h),
    groundToScreen(0, h),
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y);
    maxY = Math.max(maxY, c.y);
  }
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const fitX = (paneW * 0.94) / (spanX + ROOM_PAD_X * 2);
  const fitY = (paneH * 0.94) / (spanY + ROOM_HEADROOM + ROOM_PAD_BOTTOM + 12);
  return clamp(Math.min(fitX, fitY), 0.3, 2.2);
}

/**
 * Field / results camera: follow the local centroid, zooming out (down to 0.55× base) so
 * multiple local penguins stay inside 72 % of the pane. Never split panes (M3).
 */
function fieldPose(locals: readonly Penguin[], paneW: number, paneH: number): CameraPose {
  const base = baseZoom(paneW, paneH);
  const centre = centroidOf(locals);
  const target = groundToScreen(centre.x, centre.y);
  let zoom = base;
  if (locals.length >= 2) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of locals) {
      const s = groundToScreen(p.x, p.y);
      minX = Math.min(minX, s.x);
      maxX = Math.max(maxX, s.x);
      minY = Math.min(minY, s.y);
      maxY = Math.max(maxY, s.y);
    }
    const spanW = maxX - minX + MULTI_FIT_PADDING;
    const spanH = maxY - minY + MULTI_FIT_PADDING;
    const fitX = (paneW * MULTI_FIT_FRACTION) / Math.max(1, spanW);
    const fitY = (paneH * MULTI_FIT_FRACTION) / Math.max(1, spanH);
    const floor = Math.min(base, Math.max(MIN_MULTI_ZOOM_FLOOR, base * MIN_MULTI_ZOOM_FACTOR));
    zoom = clamp(Math.min(base, fitX, fitY), floor, base);
  }
  return { x: target.x, y: target.y, zoom };
}

/** Boss camera: 60% local centroid + 40% arena centre, zoomed out a touch for the arena. */
function bossPose(
  scene: CameraScene,
  locals: readonly Penguin[],
  paneW: number,
  paneH: number,
): CameraPose {
  const base = baseZoom(paneW, paneH);
  const arena = scene.layout.igloo;
  const centre = locals.length > 0 ? centroidOf(locals) : arena;
  let ox = centre.x - arena.x;
  let oy = centre.y - arena.y;
  const offLen = Math.hypot(ox, oy);
  if (offLen > BOSS_LOCAL_OFFSET_CLAMP) {
    ox = (ox / offLen) * BOSS_LOCAL_OFFSET_CLAMP;
    oy = (oy / offLen) * BOSS_LOCAL_OFFSET_CLAMP;
  }
  const blendX = arena.x + ox * BOSS_LOCAL_BLEND;
  const blendY = arena.y + oy * BOSS_LOCAL_BLEND;
  const target = groundToScreen(blendX, blendY);
  target.y += BOSS_LOCAL_OFFSET_Y;
  const fit = Math.min((paneW * 0.96) / BOSS_FIT_W, (paneH * 0.94) / BOSS_FIT_H) * BOSS_FIT_SCALE;
  const zoom = clamp(Math.min(base, fit), Math.min(base, base * BOSS_ZOOM_FLOOR_FACTOR), base);
  return { x: target.x, y: target.y, zoom };
}

/** Desired (unsmoothed) camera pose for the current phase and pane size. */
export function desiredCamera(
  scene: CameraScene,
  localIds: readonly number[],
  paneW: number,
  paneH: number,
): CameraPose {
  const base = baseZoom(paneW, paneH);
  switch (scene.phase) {
    case "igloo_interior":
      return {
        ...interiorTarget(scene.interior),
        zoom: interiorZoom(scene.interior, paneW, paneH),
      };
    case "collapse": {
      const igloo = groundToScreen(scene.layout.igloo.x, scene.layout.igloo.y);
      return {
        x: igloo.x,
        y: igloo.y + COLLAPSE_TARGET_Y,
        zoom: Math.min(base * COLLAPSE_ZOOM_MULT, 2),
      };
    }
    case "boss":
      return bossPose(scene, selectLocals(scene.penguins, localIds), paneW, paneH);
    case "field":
    case "results":
    default: {
      const locals = selectLocals(scene.penguins, localIds);
      if (locals.length === 0) {
        const fallback = groundToScreen(scene.layout.igloo.x, scene.layout.igloo.y);
        return { x: fallback.x, y: fallback.y, zoom: base };
      }
      return fieldPose(locals, paneW, paneH);
    }
  }
}

/**
 * Exponential smoothing toward the desired pose with τ = 0.15 s on position (and a slightly
 * slower τ on zoom). With dt = 0 or an uninitialised state the camera snaps.
 */
export function smoothCamera(
  prev: CameraState | null,
  desired: CameraPose,
  dt: number,
  tau: number = CAMERA_TAU,
  zoomTau: number = ZOOM_TAU,
): CameraState {
  if (!prev || !prev.initialized || !(dt > 0)) {
    return { x: desired.x, y: desired.y, zoom: desired.zoom, initialized: true };
  }
  const k = 1 - Math.exp(-dt / Math.max(1e-4, tau));
  const kz = 1 - Math.exp(-dt / Math.max(1e-4, zoomTau));
  return {
    x: prev.x + (desired.x - prev.x) * k,
    y: prev.y + (desired.y - prev.y) * k,
    zoom: prev.zoom + (desired.zoom - prev.zoom) * kz,
    initialized: true,
  };
}

/** Screen (CSS px, origin top-left) → world px for a camera pose. */
export function screenToWorld(
  sx: number,
  sy: number,
  cam: CameraPose,
  paneW: number,
  paneH: number,
): Point {
  return {
    x: (sx - paneW / 2) / cam.zoom + cam.x,
    y: (sy - paneH / 2) / cam.zoom + cam.y,
  };
}

/** World px → screen (CSS px, origin top-left) for a camera pose. */
export function worldToScreen(
  wx: number,
  wy: number,
  cam: CameraPose,
  paneW: number,
  paneH: number,
): Point {
  return {
    x: (wx - cam.x) * cam.zoom + paneW / 2,
    y: (wy - cam.y) * cam.zoom + paneH / 2,
  };
}

export interface GroundRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Ground-tile AABB that covers the whole pane (plus `margin` tiles). */
export function visibleGroundRect(
  cam: CameraPose,
  paneW: number,
  paneH: number,
  margin = 0,
): GroundRect {
  const corners: Point[] = [
    screenToWorld(0, 0, cam, paneW, paneH),
    screenToWorld(paneW, 0, cam, paneW, paneH),
    screenToWorld(0, paneH, cam, paneW, paneH),
    screenToWorld(paneW, paneH, cam, paneW, paneH),
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const w of corners) {
    const g = screenToGround(w.x, w.y);
    minX = Math.min(minX, g.x);
    maxX = Math.max(maxX, g.x);
    minY = Math.min(minY, g.y);
    maxY = Math.max(maxY, g.y);
  }
  return {
    minX: minX - margin,
    maxX: maxX + margin,
    minY: minY - margin,
    maxY: maxY + margin,
  };
}

// ---------------------------------------------------------------------------
// Off-screen teammate indicators (downed / frozenSolid locals)
// ---------------------------------------------------------------------------

export type IndicatorKind = "downed" | "frozen";

export interface IndicatorResult {
  show: boolean;
  kind: IndicatorKind;
  /** Screen-space pin position (CSS px). */
  x: number;
  y: number;
  /** Ground distance from the camera centre in tiles. */
  dist: number;
  /** Icon size in CSS px (44 near → 20 far). */
  size: number;
}

export const INDICATOR_NEAR_TILES = 6;
export const INDICATOR_FAR_TILES = 30;
export const INDICATOR_SIZE_NEAR = 44;
export const INDICATOR_SIZE_FAR = 20;
/** Icon centre inset from the pane edge (CSS px). */
export const INDICATOR_EDGE_INSET = 40;
/** Hidden once the teammate is this far inside the viewport (CSS px margin). */
export const INDICATOR_ONSCREEN_MARGIN = 16;

/**
 * Edge-pinned indicator for a local teammate in `downed` or `frozenSolid` state.
 * Hidden when on screen, carried, or in any other state. Size lerps 44 px (≤ 6 tiles)
 * to 20 px (≥ 30 tiles) by ground distance from the camera centre.
 */
export function teammateIndicator(
  penguin: Pick<Penguin, "x" | "y" | "state" | "carriedBy">,
  cam: CameraPose,
  paneW: number,
  paneH: number,
  edgeInsetPx: number = INDICATOR_EDGE_INSET,
): IndicatorResult {
  const kind: IndicatorKind | null =
    penguin.state === "downed" ? "downed" : penguin.state === "frozenSolid" ? "frozen" : null;
  const centreGround = screenToGround(cam.x, cam.y);
  const dist = Math.hypot(penguin.x - centreGround.x, penguin.y - centreGround.y);
  const t = clamp(
    (dist - INDICATOR_NEAR_TILES) / (INDICATOR_FAR_TILES - INDICATOR_NEAR_TILES),
    0,
    1,
  );
  const size = lerp(INDICATOR_SIZE_NEAR, INDICATOR_SIZE_FAR, t);
  const hidden: IndicatorResult = { show: false, kind: kind ?? "downed", x: 0, y: 0, dist, size };
  if (!kind || penguin.carriedBy !== null) return hidden;

  const world = groundToScreen(penguin.x, penguin.y);
  world.y -= 22; // aim at the penguin body rather than its feet
  const scr = worldToScreen(world.x, world.y, cam, paneW, paneH);
  if (
    scr.x >= -INDICATOR_ONSCREEN_MARGIN &&
    scr.x <= paneW + INDICATOR_ONSCREEN_MARGIN &&
    scr.y >= -INDICATOR_ONSCREEN_MARGIN &&
    scr.y <= paneH + INDICATOR_ONSCREEN_MARGIN
  ) {
    return hidden;
  }

  const cx = paneW / 2;
  const cy = paneH / 2;
  const dx = scr.x - cx;
  const dy = scr.y - cy;
  const hx = Math.max(1, cx - edgeInsetPx);
  const hy = Math.max(1, cy - edgeInsetPx);
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  let scale = 1;
  if (adx > 1e-6) scale = Math.min(scale, hx / adx);
  if (ady > 1e-6) scale = Math.min(scale, hy / ady);
  return {
    show: true,
    kind,
    x: cx + dx * scale,
    y: cy + dy * scale,
    dist,
    size,
  };
}
