import { describe, expect, it } from "vite-plus/test";
import { baseZoom } from "./cameraMath";
import { groundToScreen } from "./iso";
import {
  INACTIVE_CAMERA_GRACE,
  createSplitViewState,
  resetSplitViewState,
  splitPaneCount,
  updateSplitView,
  type SplitPane,
  type SplitViewPenguin,
  type SplitViewState,
} from "./splitViewMath";

const W = 1280;
const H = 720;

/** Screens at world x = 64k, y = 0 for ground offset (k, -k). */
const alongX = (id: number, k: number): SplitViewPenguin => ({ id, x: k, y: -k });
/** Screens at world x = 0, y = 32k for ground offset (k, k). */
const alongY = (id: number, k: number): SplitViewPenguin => ({ id, x: k, y: k });

function frames(
  state: SplitViewState,
  penguins: SplitViewPenguin[],
  seconds: number,
  paneW = W,
  paneH = H,
): SplitPane[] {
  const dt = 1 / 60;
  const count = Math.max(1, Math.ceil(seconds / dt));
  let panes: SplitPane[] = [];
  for (let i = 0; i < count; i++) panes = updateSplitView(state, penguins, paneW, paneH, dt);
  return panes;
}

describe("split view layout (spec §4)", () => {
  it("keeps one pane at base zoom when local penguins are close", () => {
    const state = createSplitViewState();
    const panes = frames(state, [alongX(1, 0), alongX(2, 2)], 0.5);
    expect(panes).toHaveLength(1);
    expect(splitPaneCount(state)).toBe(1);
    expect(panes[0].ids).toEqual([1, 2]);
    expect(panes[0].rect).toEqual({ x: 0, y: 0, w: W, h: H });
    expect(panes[0].cam.zoom).toBeCloseTo(baseZoom(W, H), 6);
    const a = groundToScreen(0, 0);
    const b = groundToScreen(2, -2);
    expect(panes[0].cam.x).toBeCloseTo((a.x + b.x) / 2, 4);
    expect(panes[0].cam.y).toBeCloseTo((a.y + b.y) / 2, 4);
  });

  it("splits vertically when locals separate past 0.8 pane width; each pane keeps base zoom", () => {
    const state = createSplitViewState();
    // ground offset (14,-14) → 896 world px → 1120 px on screen at base zoom 1.25 (> 0.8×1280).
    const panes = frames(state, [alongX(1, 0), alongX(2, 14)], 1.0);
    expect(panes).toHaveLength(2);
    expect(splitPaneCount(state)).toBe(2);
    expect(panes[0].ids).toEqual([1]);
    expect(panes[1].ids).toEqual([2]);
    expect(panes[0].rect.x).toBeCloseTo(0, 3);
    expect(panes[0].rect.w).toBeCloseTo(W / 2, 3);
    expect(panes[0].rect.h).toBeCloseTo(H, 3);
    expect(panes[1].rect.x).toBeCloseTo(W / 2, 3);
    expect(panes[1].rect.w).toBeCloseTo(W / 2, 3);
    // Each pane camera follows its own penguin at the half-pane base zoom (no zoom-out).
    const paneZoom = baseZoom(W / 2, H);
    expect(panes[0].cam.zoom).toBeCloseTo(paneZoom, 4);
    expect(panes[1].cam.zoom).toBeCloseTo(paneZoom, 4);
    const p1 = groundToScreen(0, 0);
    const p2 = groundToScreen(14, -14);
    expect(panes[0].cam.x).toBeCloseTo(p1.x, 1);
    expect(panes[0].cam.y).toBeCloseTo(p1.y, 1);
    expect(panes[1].cam.x).toBeCloseTo(p2.x, 1);
    expect(panes[1].cam.y).toBeCloseTo(p2.y, 1);
  });

  it("splits horizontally when the dominant separation is vertical on screen", () => {
    const state = createSplitViewState();
    // screenY separation = 32 × 18 = 576 world px × 1.25 = 720 = 1.0 × paneH.
    const panes = frames(state, [alongY(1, 0), alongY(2, 18)], 1.0);
    expect(panes).toHaveLength(2);
    expect(panes[0].rect).toEqual({ x: 0, y: 0, w: W, h: H / 2 });
    expect(panes[1].rect.x).toBeCloseTo(0, 3);
    expect(panes[1].rect.y).toBeCloseTo(H / 2, 3);
    expect(panes[1].rect.w).toBeCloseTo(W, 3);
    expect(panes[1].rect.h).toBeCloseTo(H / 2, 3);
    expect(panes[0].ids).toEqual([1]);
    expect(panes[1].ids).toEqual([2]);
  });

  it("does not split between 0.6 and 0.8; merges only once the combined group fits 0.6", () => {
    const state = createSplitViewState();
    const close: SplitViewPenguin[] = [alongX(1, 0), alongX(2, 14)];
    const mid: SplitViewPenguin[] = [alongX(1, 0), alongX(2, 11)]; // 704*1.25=880 px (0.6875)
    const nearer: SplitViewPenguin[] = [alongX(1, 0), alongX(2, 8)]; // 512*1.25=640 px (0.5)

    // 0.6875 of the pane: below split trigger (0.8) → stays one pane.
    expect(frames(state, mid, 0.5)).toHaveLength(1);

    // Cross 0.8 → split.
    expect(frames(state, close, 1.0)).toHaveLength(2);

    // Back to 0.6875 (between 0.6 and 0.8): hysteresis keeps sibling panes split.
    expect(frames(state, mid, 1.0)).toHaveLength(2);

    // Below 0.6: sibling clusters merge back into one full pane.
    const merged = frames(state, nearer, 1.0);
    expect(merged).toHaveLength(1);
    expect(merged[0].ids).toEqual([1, 2]);
    expect(merged[0].rect.x).toBeCloseTo(0, 3);
    expect(merged[0].rect.y).toBeCloseTo(0, 3);
    expect(merged[0].rect.w).toBeCloseTo(W, 3);
    expect(merged[0].rect.h).toBeCloseTo(H, 3);
  });

  it("recursively splits 3+ locals and shares panes equally by leaf count", () => {
    const state = createSplitViewState();
    const penguins = [alongX(1, 0), alongX(2, 6), alongX(3, 20)];
    const panes = frames(state, penguins, 1.0);
    expect(panes).toHaveLength(3);
    expect(panes.map((p) => p.ids)).toEqual([[1], [2], [3]]);
    const share = W / 3;
    for (const pane of panes) {
      expect(pane.rect.w).toBeCloseTo(share, 3);
      expect(pane.rect.h).toBeCloseTo(H, 3);
    }
    expect(panes[0].rect.x).toBeCloseTo(0, 3);
    expect(panes[1].rect.x).toBeCloseTo(share, 3);
    expect(panes[2].rect.x).toBeCloseTo(2 * share, 3);
  });

  it("animates pane rectangles over 0.35 s ease-out (starts from full pane, ends at halves)", () => {
    const state = createSplitViewState();
    const penguins = [alongX(1, 0), alongX(2, 14)];
    const first = updateSplitView(state, penguins, W, H, 0);
    expect(first).toHaveLength(2);
    // At t=0 both children start from the full parent pane.
    for (const pane of first) {
      expect(pane.rect.x).toBeCloseTo(0, 6);
      expect(pane.rect.w).toBeCloseTo(W, 6);
    }
    const dt = 1 / 60;
    let panes = first;
    const halfFrames = Math.round(0.175 / dt);
    for (let i = 0; i < halfFrames; i++) panes = updateSplitView(state, penguins, W, H, dt);
    // ease-out cubic: progress = 1-(1-t)^3; at ~t=0.52 that is ~0.89 → width 1280→640.
    const t = (halfFrames * dt) / 0.35;
    const e = 1 - Math.pow(1 - t, 3);
    expect(panes[0].rect.w).toBeGreaterThan(W / 2);
    expect(panes[0].rect.w).toBeLessThan(W * 0.6);
    expect(panes[0].rect.w).toBeCloseTo(W - (W / 2) * e, 3);
    // Finish the transition.
    for (let i = 0; i < Math.ceil(0.2 / dt); i++)
      panes = updateSplitView(state, penguins, W, H, dt);
    expect(panes[0].rect.w).toBeCloseTo(W / 2, 3);
    expect(panes[1].rect.x).toBeCloseTo(W / 2, 3);
    expect(panes[1].rect.w).toBeCloseTo(W / 2, 3);
  });

  it("ignores remote penguins (only passed-in locals affect the split)", () => {
    const state = createSplitViewState();
    const panes = frames(state, [alongX(1, 0), alongX(2, 1)], 0.5);
    expect(panes).toHaveLength(1);
    expect(panes[0].ids).toEqual([1, 2]);
  });

  it("mobile landscape: half panes still fit their player at pane base zoom, never zoomed out", () => {
    const state = createSplitViewState();
    const panes = frames(state, [alongX(1, 0), alongX(2, 14)], 1.0, 844, 390);
    expect(panes).toHaveLength(2);
    const paneZoom = baseZoom(422, 390);
    for (const pane of panes) {
      expect(pane.cam.zoom).toBeCloseTo(paneZoom, 4);
      expect(pane.cam.zoom).toBeGreaterThan(0.6);
    }
  });

  it("join-back is smooth: survivor expands over a closing backdrop, then the backdrop drops", () => {
    const state = createSplitViewState();
    const far = [alongX(1, 0), alongX(2, 14)];
    const near = [alongX(1, 0), alongX(2, 8)];
    const split = frames(state, far, 1.0);
    expect(split).toHaveLength(2);
    const leftCamX = split[0].cam.x;
    const rightCamX = split[1].cam.x;

    // First merge frame: right pane becomes a closing backdrop behind the expanding left pane.
    const dt = 1 / 60;
    let panes = updateSplitView(state, near, W, H, dt);
    const closing = panes.filter((p) => p.closing);
    const active = panes.filter((p) => !p.closing);
    expect(closing).toHaveLength(1);
    expect(active).toHaveLength(1);
    expect(panes[0].closing).toBe(true); // closings render behind active panes
    expect(closing[0].rect).toEqual({ x: W / 2, y: 0, w: W / 2, h: H });
    expect(active[0].ids).toEqual([1, 2]);
    expect(active[0].rect.x).toBeCloseTo(0, 3);
    expect(active[0].rect.y).toBeCloseTo(0, 3);
    // Active pane starts near the left camera (no snap to the midpoint) and grows smoothly.
    expect(active[0].cam.x).toBeGreaterThan(leftCamX);
    expect(active[0].cam.x).toBeLessThan(rightCamX);
    expect(active[0].cam.x - leftCamX).toBeLessThan((rightCamX - leftCamX) * 0.1);
    expect(active[0].rect.w).toBeGreaterThan(W / 2);
    expect(active[0].rect.w).toBeLessThan(W);

    // Mid-transition: still painted as two layers, survivor covering more of the backdrop.
    for (let i = 0; i < 10; i++) panes = updateSplitView(state, near, W, H, dt);
    expect(panes.some((p) => p.closing)).toBe(true);
    const midActive = panes.find((p) => !p.closing)!;
    expect(midActive.rect.w).toBeGreaterThan(W * 0.7);
    expect(midActive.rect.w).toBeLessThan(W);
    expect(midActive.rect.h).toBeCloseTo(H, 3);

    // After 0.35 s the survivor exactly fills the stage and the backdrop is gone.
    for (let i = 0; i < 30; i++) panes = updateSplitView(state, near, W, H, dt);
    expect(panes).toHaveLength(1);
    expect(panes[0].closing).toBeUndefined();
    expect(panes[0].ids).toEqual([1, 2]);
    expect(panes[0].rect).toEqual({ x: 0, y: 0, w: W, h: H });
    expect(panes[0].cam.zoom).toBeCloseTo(baseZoom(W, H), 4);
  });

  it("downed/frozen local keeps its camera for the grace period, then merges into the alive pane", () => {
    const state = createSplitViewState();
    const p1 = alongX(1, 0);
    const p2 = alongX(2, 14);
    expect(frames(state, [p1, p2], 1.0)).toHaveLength(2);

    // Go down / freeze: still owns a pane during the grace period.
    const downed = [{ ...p1 }, { ...p2, active: false }];
    const duringGrace = frames(state, downed, INACTIVE_CAMERA_GRACE - 0.1);
    expect(duringGrace.filter((p) => !p.closing)).toHaveLength(2);
    expect(duringGrace.map((p) => p.ids)).toEqual([[1], [2]]);

    // Cross the grace threshold: the downed pane becomes a closing backdrop behind the
    // surviving alive pane, which expands smoothly over it.
    const dt = 0.1;
    const panes = updateSplitView(state, downed, W, H, dt);
    const closing = panes.filter((p) => p.closing);
    const active = panes.filter((p) => !p.closing);
    expect(active).toHaveLength(1);
    expect(active[0].ids).toEqual([1]);
    expect(closing).toHaveLength(1);
    expect(closing[0].ids).toEqual([2]);
    expect(panes[0].closing).toBe(true);
    expect(active[0].rect.x).toBeCloseTo(0, 3);
    expect(active[0].rect.w).toBeGreaterThan(W / 2);
    expect(active[0].rect.w).toBeLessThan(W);

    // After the merge transition only the alive player's full pane remains, centred on P1.
    const merged = frames(state, downed, 1.0);
    expect(merged).toHaveLength(1);
    expect(merged[0].closing).toBeUndefined();
    expect(merged[0].ids).toEqual([1]);
    expect(merged[0].rect).toEqual({ x: 0, y: 0, w: W, h: H });
    const p1World = groundToScreen(0, 0);
    expect(merged[0].cam.x).toBeCloseTo(p1World.x, 1);
    expect(merged[0].cam.y).toBeCloseTo(p1World.y, 1);
    expect(merged[0].cam.zoom).toBeCloseTo(baseZoom(W, H), 4);
  });

  it("revived local splits again like usual after its cam was retired", () => {
    const state = createSplitViewState();
    const p1 = alongX(1, 0);
    const p2 = alongX(2, 14);
    frames(state, [p1, p2], 1.0);
    frames(state, [p1, { ...p2, active: false }], INACTIVE_CAMERA_GRACE + 1.0);
    expect(splitPaneCount(state)).toBe(1);

    // Thawed / unfrozen: active again and still far → normal two-pane split returns.
    const revived = frames(state, [p1, { ...p2, active: true }], 1.5);
    expect(revived).toHaveLength(2);
    expect(revived.map((p) => p.ids)).toEqual([[1], [2]]);
    expect(revived[0].rect.w).toBeCloseTo(W / 2, 3);
    expect(revived[1].rect.w).toBeCloseTo(W / 2, 3);
    expect(revived[1].rect.x).toBeCloseTo(W / 2, 3);
    const p2World = groundToScreen(14, -14);
    expect(revived[0].cam.x).toBeCloseTo(groundToScreen(0, 0).x, 1);
    expect(revived[1].cam.x).toBeCloseTo(p2World.x, 1);

    // Revived while close: stays one pane with both locals.
    const closeState = createSplitViewState();
    frames(closeState, [p1, p2], 1.0);
    frames(closeState, [p1, { ...p2, active: false }], INACTIVE_CAMERA_GRACE + 1.0);
    const nearRevived = frames(closeState, [p1, alongX(2, 2)], 0.6);
    expect(nearRevived).toHaveLength(1);
    expect(nearRevived[0].ids).toEqual([1, 2]);
  });

  it("when every local is downed/frozen, keeps one spectator pane instead of one pane each", () => {
    const state = createSplitViewState();
    const p1 = alongX(1, 0);
    const p2 = alongX(2, 14);
    frames(state, [p1, p2], 1.0);
    const allDown = [
      { ...p1, active: false },
      { ...p2, active: false },
    ];
    const panes = frames(state, allDown, INACTIVE_CAMERA_GRACE + 1.0);
    expect(splitPaneCount(state)).toBe(1);
    expect(panes).toHaveLength(1);
    expect(panes[0].ids).toEqual([1, 2]);
    expect(panes[0].rect).toEqual({ x: 0, y: 0, w: W, h: H });
  });

  it("reset returns the view to a fresh single pane state", () => {
    const state = createSplitViewState();
    frames(state, [alongX(1, 0), alongX(2, 14)], 1.0);
    expect(splitPaneCount(state)).toBe(2);
    resetSplitViewState(state);
    expect(splitPaneCount(state)).toBe(0);
    const panes = updateSplitView(state, [alongX(1, 0)], W, H, 1 / 60);
    expect(panes).toHaveLength(1);
    expect(panes[0].rect).toEqual({ x: 0, y: 0, w: W, h: H });
  });
});
