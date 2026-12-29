/**
 * Dynamic split-view layout for local co-op (docs/spec.md §4).
 *
 * Pure, renderer-agnostic helpers: project local penguins, decide when their on-screen span
 * needs more than one pane, partition them into clusters along the dominant axis at the
 * largest gap (hysteresis: split above 0.8 of the pane, merge when the combined group fits in
 * 0.6), assign pane rectangles with equal shares by leaf count, and animate pane/camera
 * transitions over 0.35 s (ease-out). Remote penguins never enter these inputs.
 */

import {
  baseZoom,
  clamp,
  lerp,
  smoothCamera,
  type CameraPose,
  type CameraState,
} from "./cameraMath";
import { groundToScreen } from "./iso";

export interface PaneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SplitViewPenguin {
  id: number;
  x: number;
  y: number;
  /**
   * False for downed / frozen-solid / disconnected locals. Defaults to true. Inactive locals
   * keep their camera for `INACTIVE_CAMERA_GRACE` seconds, then stop influencing the split
   * layout (their pane merges into the remaining active locals). Becoming active again
   * immediately restores normal split behavior.
   */
  active?: boolean;
}

export interface SplitPane {
  /** Stable identifier for the cluster (sorted local penguin ids joined by commas). */
  key: string;
  ids: number[];
  /** Current animated pane rectangle in CSS px relative to the full stage. */
  rect: PaneRect;
  /** Current smoothed camera for this pane. */
  cam: CameraState;
  /**
   * True for a previous pane kept behind the active panes while a merge tween expands
   * the surviving pane over it (smooth join-back, no pop).
   */
  closing?: boolean;
}

export const SPLIT_TRIGGER_FRACTION = 0.8;
export const SPLIT_FIT_FRACTION = 0.6;
export const SPLIT_TRANSITION_DURATION = 0.35;
/** Seconds an inactive local keeps its camera pane before merging into living teammates. */
export const INACTIVE_CAMERA_GRACE = 2.5;

interface LeafNode {
  kind: "leaf";
  ids: number[];
}

interface CutNode {
  kind: "cut";
  axis: "x" | "y";
  a: SplitNode;
  b: SplitNode;
}

type SplitNode = LeafNode | CutNode;

interface PaneRuntime {
  ids: number[];
  rect: PaneRect;
  fromRect: PaneRect;
  toRect: PaneRect;
  tweenElapsed: number;
  tweening: boolean;
  cam: CameraState;
}

/** Previous sibling pane drawn underneath the expanding survivor while merging. */
interface ClosingRuntime {
  key: string;
  ids: number[];
  rect: PaneRect;
  cam: CameraState;
  targetPose: CameraPose;
  elapsed: number;
}

export interface SplitViewState {
  tree: SplitNode | null;
  panes: Map<string, PaneRuntime>;
  closing: ClosingRuntime[];
  /** Seconds each currently-inactive local penguin has been inactive. */
  inactiveTimers: Map<number, number>;
}

type ScreenPositions = Map<number, { x: number; y: number }>;

export function createSplitViewState(): SplitViewState {
  return { tree: null, panes: new Map(), closing: [], inactiveTimers: new Map() };
}

export function resetSplitViewState(state: SplitViewState): void {
  state.tree = null;
  state.panes.clear();
  state.closing = [];
  state.inactiveTimers.clear();
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function sortedIds(ids: readonly number[]): number[] {
  return [...ids].sort((a, b) => a - b);
}

function keyOf(ids: readonly number[]): string {
  return ids.join(",");
}

function emitRectsEqual(a: PaneRect, b: PaneRect): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-4 &&
    Math.abs(a.y - b.y) < 1e-4 &&
    Math.abs(a.w - b.w) < 1e-4 &&
    Math.abs(a.h - b.h) < 1e-4
  );
}

function lerpRect(a: PaneRect, b: PaneRect, t: number): PaneRect {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    w: lerp(a.w, b.w, t),
    h: lerp(a.h, b.h, t),
  };
}

interface ProjectedSpan {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function spanOf(ids: readonly number[], pos: ScreenPositions): ProjectedSpan {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const id of ids) {
    const p = pos.get(id);
    if (!p) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  return { minX, maxX, minY, maxY };
}

function centroidScreen(ids: readonly number[], pos: ScreenPositions): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let n = 0;
  for (const id of ids) {
    const p = pos.get(id);
    if (!p) continue;
    x += p.x;
    y += p.y;
    n++;
  }
  if (n === 0) return { x: 0, y: 0 };
  return { x: x / n, y: y / n };
}

/** True when the cluster's projected span fits inside `fraction` of the pane on both axes. */
function fitsInRect(
  ids: readonly number[],
  rect: PaneRect,
  fraction: number,
  pos: ScreenPositions,
): boolean {
  if (ids.length <= 1) return true;
  if (!(rect.w > 0) || !(rect.h > 0)) return true;
  const z = baseZoom(rect.w, rect.h);
  const span = spanOf(ids, pos);
  const spanX = (span.maxX - span.minX) * z;
  const spanY = (span.maxY - span.minY) * z;
  return spanX <= fraction * rect.w + 1e-6 && spanY <= fraction * rect.h + 1e-6;
}

function exceedsSplitTrigger(
  ids: readonly number[],
  rect: PaneRect,
  pos: ScreenPositions,
): boolean {
  if (ids.length < 2) return false;
  const z = baseZoom(rect.w, rect.h);
  const span = spanOf(ids, pos);
  const spanX = (span.maxX - span.minX) * z;
  const spanY = (span.maxY - span.minY) * z;
  return (
    spanX > SPLIT_TRIGGER_FRACTION * rect.w + 1e-6 || spanY > SPLIT_TRIGGER_FRACTION * rect.h + 1e-6
  );
}

function cutRects(rect: PaneRect, axis: "x" | "y", fraction: number): [PaneRect, PaneRect] {
  const f = clamp(fraction, 0.01, 0.99);
  if (axis === "x") {
    return [
      { x: rect.x, y: rect.y, w: rect.w * f, h: rect.h },
      { x: rect.x + rect.w * f, y: rect.y, w: rect.w * (1 - f), h: rect.h },
    ];
  }
  return [
    { x: rect.x, y: rect.y, w: rect.w, h: rect.h * f },
    { x: rect.x, y: rect.y + rect.h * f, w: rect.w, h: rect.h * (1 - f) },
  ];
}

function splitGroups(
  ids: readonly number[],
  rect: PaneRect,
  pos: ScreenPositions,
): { axis: "x" | "y"; a: number[]; b: number[] } {
  const span = spanOf(ids, pos);
  const z = baseZoom(rect.w, rect.h);
  const ratioX = ((span.maxX - span.minX) * z) / Math.max(1e-6, rect.w);
  const ratioY = ((span.maxY - span.minY) * z) / Math.max(1e-6, rect.h);
  const axis: "x" | "y" = ratioX >= ratioY ? "x" : "y";
  const coord = (id: number): number => {
    const p = pos.get(id);
    if (!p) return 0;
    return axis === "x" ? p.x : p.y;
  };
  const sorted = [...ids].sort((a, b) => coord(a) - coord(b) || a - b);
  const n = sorted.length;
  let bestGap = -Infinity;
  let bestIdx = Math.ceil(n / 2);
  for (let i = 1; i < n; i++) {
    const gap = coord(sorted[i]) - coord(sorted[i - 1]);
    const closerToHalf = Math.abs(i - n / 2) < Math.abs(bestIdx - n / 2);
    if (gap > bestGap + 1e-9 || (Math.abs(gap - bestGap) <= 1e-9 && closerToHalf)) {
      bestGap = gap;
      bestIdx = i;
    }
  }
  if (!(bestGap > 1e-6)) bestIdx = Math.ceil(n / 2);
  bestIdx = clamp(bestIdx, 1, n - 1);
  return { axis, a: sorted.slice(0, bestIdx), b: sorted.slice(bestIdx) };
}

function leafCount(node: SplitNode): number {
  return node.kind === "leaf" ? 1 : leafCount(node.a) + leafCount(node.b);
}

function collectIds(node: SplitNode): number[] {
  if (node.kind === "leaf") return node.ids;
  return [...collectIds(node.a), ...collectIds(node.b)];
}

/**
 * Recursively partitions a cluster until every leaf fits inside 0.6 of its allocated pane.
 * Child rectangles are shared equally by leaf count (fixed-point iteration on leaf counts).
 */
function buildPartition(ids: readonly number[], rect: PaneRect, pos: ScreenPositions): SplitNode {
  const sorted = sortedIds(ids);
  if (sorted.length <= 1 || fitsInRect(sorted, rect, SPLIT_FIT_FRACTION, pos)) {
    return { kind: "leaf", ids: sorted };
  }
  const { axis, a, b } = splitGroups(sorted, rect, pos);
  const [halfA, halfB] = cutRects(rect, axis, 0.5);
  let treeA = buildPartition(a, halfA, pos);
  let treeB = buildPartition(b, halfB, pos);
  let na = leafCount(treeA);
  let nb = leafCount(treeB);
  for (let iter = 0; iter < 6; iter++) {
    const f = na / (na + nb);
    const [rectA, rectB] = cutRects(rect, axis, f);
    const nextA = buildPartition(a, rectA, pos);
    const nextB = buildPartition(b, rectB, pos);
    const nextNa = leafCount(nextA);
    const nextNb = leafCount(nextB);
    treeA = nextA;
    treeB = nextB;
    if (nextNa === na && nextNb === nb) break;
    na = nextNa;
    nb = nextNb;
  }
  return { kind: "cut", axis, a: treeA, b: treeB };
}

/** Bottom-up hysteresis merge: sibling clusters merge when the combined group fits 0.6. */
function mergeTree(node: SplitNode, rect: PaneRect, pos: ScreenPositions): SplitNode {
  if (node.kind === "leaf") return node;
  const na = leafCount(node.a);
  const nb = leafCount(node.b);
  const [rectA, rectB] = cutRects(rect, node.axis, na / (na + nb));
  const a = mergeTree(node.a, rectA, pos);
  const b = mergeTree(node.b, rectB, pos);
  const ids = sortedIds([...collectIds(a), ...collectIds(b)]);
  if (fitsInRect(ids, rect, SPLIT_FIT_FRACTION, pos)) {
    return { kind: "leaf", ids };
  }
  return { kind: "cut", axis: node.axis, a, b };
}

/** Top-down split pass: root leaf uses the 0.8 trigger; nested leaves use the 0.6 fit. */
function splitTree(
  node: SplitNode,
  rect: PaneRect,
  pos: ScreenPositions,
  isRoot: boolean,
): SplitNode {
  if (node.kind === "leaf") {
    const ids = node.ids;
    if (ids.length <= 1) return node;
    if (isRoot) {
      if (!exceedsSplitTrigger(ids, rect, pos)) return node;
      return buildPartition(ids, rect, pos);
    }
    if (fitsInRect(ids, rect, SPLIT_FIT_FRACTION, pos)) return node;
    return buildPartition(ids, rect, pos);
  }
  const na = leafCount(node.a);
  const nb = leafCount(node.b);
  const [rectA, rectB] = cutRects(rect, node.axis, na / (na + nb));
  return {
    kind: "cut",
    axis: node.axis,
    a: splitTree(node.a, rectA, pos, false),
    b: splitTree(node.b, rectB, pos, false),
  };
}

function layoutLeaves(
  node: SplitNode,
  rect: PaneRect,
  out: { ids: number[]; rect: PaneRect }[],
): void {
  if (node.kind === "leaf") {
    out.push({ ids: node.ids, rect });
    return;
  }
  const na = leafCount(node.a);
  const nb = leafCount(node.b);
  const [rectA, rectB] = cutRects(rect, node.axis, na / (na + nb));
  layoutLeaves(node.a, rectA, out);
  layoutLeaves(node.b, rectB, out);
}

/** Removes no-longer-eligible ids from the tree, collapsing empty cuts. */
function pruneTree(node: SplitNode, keep: Set<number>): SplitNode | null {
  if (node.kind === "leaf") {
    const ids = node.ids.filter((id) => keep.has(id));
    return ids.length > 0 ? { kind: "leaf", ids } : null;
  }
  const a = pruneTree(node.a, keep);
  const b = pruneTree(node.b, keep);
  if (!a && !b) return null;
  if (!a) return b;
  if (!b) return a;
  return { kind: "cut", axis: node.axis, a, b };
}

/** Fresh layout for a new eligible set: split only once the 0.8 trigger is exceeded. */
function freshTree(ids: readonly number[], rect: PaneRect, pos: ScreenPositions): SplitNode {
  const sorted = sortedIds(ids);
  if (sorted.length <= 1) return { kind: "leaf", ids: sorted };
  if (!exceedsSplitTrigger(sorted, rect, pos)) return { kind: "leaf", ids: sorted };
  return buildPartition(sorted, rect, pos);
}

function overlapArea(a: PaneRect, b: PaneRect): number {
  const x0 = Math.max(a.x, b.x);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y0 = Math.max(a.y, b.y);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
}

/**
 * Advances the split view one frame and returns the panes to render (one pane when the local
 * penguins are close, two or more when they separate). State is mutated in place.
 */
export function updateSplitView(
  state: SplitViewState,
  locals: readonly SplitViewPenguin[],
  paneW: number,
  paneH: number,
  dt: number,
): SplitPane[] {
  if (!(paneW > 0) || !(paneH > 0)) return [];
  const ids = locals.map((p) => p.id);
  if (ids.length === 0) {
    resetSplitViewState(state);
    return [];
  }
  const pos: ScreenPositions = new Map();
  for (const p of locals) {
    pos.set(p.id, groundToScreen(p.x, p.y));
  }
  const full: PaneRect = { x: 0, y: 0, w: paneW, h: paneH };
  const stepDt = dt > 0 ? dt : 0;

  // Inactive locals (downed / frozen solid / disconnected) keep their own pane for a short
  // grace period, then stop owning a camera so their pane merges into living teammates.
  const present = new Set(ids);
  for (const id of state.inactiveTimers.keys()) {
    if (!present.has(id)) state.inactiveTimers.delete(id);
  }
  const eligibleIds: number[] = [];
  let anyActive = false;
  for (const p of locals) {
    if (p.active !== false) {
      anyActive = true;
      state.inactiveTimers.delete(p.id);
      eligibleIds.push(p.id);
    } else {
      const elapsed = (state.inactiveTimers.get(p.id) ?? 0) + stepDt;
      state.inactiveTimers.set(p.id, elapsed);
      if (elapsed < INACTIVE_CAMERA_GRACE - 1e-9) eligibleIds.push(p.id);
    }
  }
  let forceSingle = false;
  if (!anyActive) {
    // Nobody alive on this device: keep a single spectator view on the downed party.
    eligibleIds.length = 0;
    eligibleIds.push(...ids);
    forceSingle = true;
  }
  const sortedEligible = sortedIds(eligibleIds);
  const oldIds = state.tree ? collectIds(state.tree) : [];
  const oldSet = new Set(oldIds);
  const newSet = new Set(sortedEligible);
  const added = sortedEligible.filter((id) => !oldSet.has(id));
  const removed = oldIds.filter((id) => !newSet.has(id));

  let tree: SplitNode;
  if (!state.tree) {
    tree = forceSingle
      ? { kind: "leaf", ids: sortedEligible }
      : freshTree(sortedEligible, full, pos);
  } else if (forceSingle) {
    tree = { kind: "leaf", ids: sortedEligible };
  } else if (added.length > 0) {
    // A revived / newly controlled local rejoins: split again like usual.
    tree = freshTree(sortedEligible, full, pos);
  } else if (removed.length > 0) {
    const pruned = pruneTree(state.tree, newSet) ?? { kind: "leaf", ids: sortedEligible };
    const merged = mergeTree(pruned, full, pos);
    tree = splitTree(merged, full, pos, merged.kind === "leaf");
  } else {
    const merged = mergeTree(state.tree, full, pos);
    tree = splitTree(merged, full, pos, merged.kind === "leaf");
  }
  state.tree = tree;

  const leaves: { ids: number[]; rect: PaneRect }[] = [];
  layoutLeaves(tree, full, leaves);
  const leafInfo = leaves.map((leaf) => {
    const centre = centroidScreen(leaf.ids, pos);
    const pose: CameraPose = {
      x: centre.x,
      y: centre.y,
      zoom: baseZoom(leaf.rect.w, leaf.rect.h),
    };
    return { ...leaf, key: keyOf(leaf.ids), pose };
  });

  const prev = new Map(state.panes);
  const next = new Map<string, PaneRuntime>();
  // Keep in-flight merge backdrops unless the layout is splitting again.
  const prevClosing = state.closing ?? [];
  const nextClosing: ClosingRuntime[] = [];
  if (leafInfo.length <= prev.size) {
    for (const c of prevClosing) {
      const elapsed = Math.min(SPLIT_TRANSITION_DURATION, c.elapsed + stepDt);
      if (elapsed >= SPLIT_TRANSITION_DURATION) continue;
      nextClosing.push({
        ...c,
        elapsed,
        cam: smoothCamera(c.cam, c.targetPose, stepDt),
      });
    }
  }
  const usedPrev = new Set<string>();
  const addClosing = (
    prevKey: string,
    pane: PaneRuntime,
    targetPose: CameraPose,
    elapsed: number,
  ): void => {
    if (elapsed >= SPLIT_TRANSITION_DURATION) return;
    nextClosing.push({
      key: `close:${prevKey}`,
      ids: [...pane.ids],
      rect: { ...pane.rect },
      cam: { ...pane.cam },
      targetPose: { ...targetPose },
      elapsed,
    });
  };

  for (const leaf of leafInfo) {
    const key = leaf.key;
    const targetRect = leaf.rect;
    const targetPose = leaf.pose;
    const existing = prev.get(key);
    if (existing) {
      usedPrev.add(key);
      let fromRect = existing.fromRect;
      let toRect = existing.toRect;
      let tweenElapsed = existing.tweenElapsed;
      let tweening = existing.tweening;
      let currentRect = existing.rect;
      if (!emitRectsEqual(toRect, targetRect)) {
        fromRect = { ...currentRect };
        toRect = { ...targetRect };
        tweenElapsed = 0;
        tweening = !emitRectsEqual(fromRect, toRect);
        currentRect = { ...fromRect };
      }
      let rect: PaneRect;
      if (tweening) {
        tweenElapsed = Math.min(SPLIT_TRANSITION_DURATION, tweenElapsed + stepDt);
        const t = clamp(tweenElapsed / SPLIT_TRANSITION_DURATION, 0, 1);
        rect = lerpRect(fromRect, toRect, easeOutCubic(t));
        if (t >= 1) {
          rect = { ...toRect };
          tweening = false;
        }
      } else {
        rect = { ...toRect };
      }
      const cam = smoothCamera(existing.cam, targetPose, stepDt);
      next.set(key, {
        ids: leaf.ids,
        rect,
        fromRect,
        toRect,
        tweenElapsed,
        tweening,
        cam,
      });
      continue;
    }

    // New pane: split children grow out of the parent pane; merged groups expand from
    // their first (left/top) previous pane, while the other previous panes stay behind as
    // opaque backdrops that get wiped away as the survivor covers the screen (no pop).
    const targetSet = new Set(leaf.ids);
    const sources = [...prev.entries()]
      .filter(([, p]) => p.ids.some((id) => targetSet.has(id)))
      .map(([k, p]) => ({ key: k, pane: p }));
    let fromRect: PaneRect;
    let fromCam: CameraState;
    if (sources.length === 0) {
      // These penguins had no pane (e.g. a revived local splitting out of the survivor's
      // pane): start from the previous pane that overlaps the new pane most.
      let surrogate: PaneRuntime | null = null;
      let bestArea = 0;
      for (const p of prev.values()) {
        const area = overlapArea(p.rect, targetRect);
        if (area > bestArea) {
          bestArea = area;
          surrogate = p;
        }
      }
      if (surrogate) {
        fromRect = { ...surrogate.rect };
        fromCam = { ...surrogate.cam };
      } else {
        fromRect = { ...full };
        fromCam = { ...targetPose, initialized: true };
      }
    } else if (sources.length === 1) {
      const s = sources[0];
      usedPrev.add(s.key);
      fromRect = { ...s.pane.rect };
      fromCam = { ...s.pane.cam };
    } else {
      const anchor = sources[0];
      usedPrev.add(anchor.key);
      fromRect = { ...anchor.pane.rect };
      fromCam = { ...anchor.pane.cam };
      const elapsed = Math.min(SPLIT_TRANSITION_DURATION, stepDt);
      for (let si = 1; si < sources.length; si++) {
        const s = sources[si];
        usedPrev.add(s.key);
        addClosing(s.key, s.pane, targetPose, elapsed);
      }
    }
    let tweening = !emitRectsEqual(fromRect, targetRect);
    let tweenElapsed = 0;
    let rect: PaneRect;
    if (tweening) {
      tweenElapsed = Math.min(SPLIT_TRANSITION_DURATION, stepDt);
      const t = clamp(tweenElapsed / SPLIT_TRANSITION_DURATION, 0, 1);
      rect = lerpRect(fromRect, targetRect, easeOutCubic(t));
      if (t >= 1) {
        rect = { ...targetRect };
        tweening = false;
      }
    } else {
      rect = { ...targetRect };
    }
    const cam = smoothCamera(fromCam, targetPose, stepDt);
    next.set(key, {
      ids: leaf.ids,
      rect,
      fromRect,
      toRect: { ...targetRect },
      tweenElapsed,
      tweening,
      cam,
    });
  }

  // Previous panes whose penguins no longer own a camera (downed local retired after the
  // grace period) stay behind as closing backdrops that the survivors wipe away smoothly.
  for (const [prevKey, pane] of prev) {
    if (usedPrev.has(prevKey)) continue;
    let nearestPose: CameraPose | null = null;
    let bestDist = Infinity;
    const pcx = pane.rect.x + pane.rect.w / 2;
    const pcy = pane.rect.y + pane.rect.h / 2;
    for (const leaf of leafInfo) {
      const lcx = leaf.rect.x + leaf.rect.w / 2;
      const lcy = leaf.rect.y + leaf.rect.h / 2;
      const d = (pcx - lcx) * (pcx - lcx) + (pcy - lcy) * (pcy - lcy);
      if (d < bestDist) {
        bestDist = d;
        nearestPose = leaf.pose;
      }
    }
    addClosing(
      prevKey,
      pane,
      nearestPose ?? { x: pane.cam.x, y: pane.cam.y, zoom: pane.cam.zoom },
      Math.min(SPLIT_TRANSITION_DURATION, stepDt),
    );
  }

  state.panes = next;
  state.closing = nextClosing;
  const result: SplitPane[] = [];
  for (const c of nextClosing) {
    result.push({
      key: c.key,
      ids: [...c.ids],
      rect: { ...c.rect },
      cam: c.cam,
      closing: true,
    });
  }
  for (const leaf of leafInfo) {
    const rt = next.get(leaf.key)!;
    result.push({ key: leaf.key, ids: [...rt.ids], rect: { ...rt.rect }, cam: rt.cam });
  }
  return result;
}

/** Number of panes the current split-view tree is showing (for tests / diagnostics). */
export function splitPaneCount(state: SplitViewState): number {
  return state.tree ? leafCount(state.tree) : 0;
}
