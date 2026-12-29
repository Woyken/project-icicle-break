import { describe, expect, it } from "vite-plus/test";
import {
  ENTER_SNAPSHOT_CENTER_BIAS,
  ENTER_SNAPSHOT_DURATION,
  ENTER_DURATION,
  ENTER_GLITTER_WINDOW,
  ENTER_REVEAL_DURATION,
  EXIT_DURATION,
  EXIT_PAN_UP,
  EXIT_ZOOM_END,
  easeInCubic,
  easeInOutCubic,
  easeOutCubic,
  entryFocusWorld,
  exitFocusWorld,
  interiorEntryPose,
  roomFitPose,
  sampleEnterTransition,
  sampleExitTransition,
  snapshotSpritePose,
  type InteriorGeometry,
} from "./interiorTransitionMath";

const INTERIOR: InteriorGeometry = {
  width: 16,
  height: 11,
  entry: { x: 11.8, y: 9.3, radius: 1.6 },
  exit: { x: 1.5, y: 2.0, w: 2.4, h: 1.4 },
};

describe("interior geometry poses", () => {
  it("entry focus sits at the bottom of the iso room, exit focus at the top", () => {
    const entry = entryFocusWorld(INTERIOR);
    const exit = exitFocusWorld(INTERIOR);
    // bottom side → lower on screen than the top-side exit
    expect(entry.y).toBeGreaterThan(exit.y + 200);
    // entry sits near the bottom edge (room bottom vertex is at y=352, x=160)
    expect(entry.x).toBeCloseTo((11.8 - 9.3) * 32, 6);
    expect(entry.y).toBeCloseTo((11.8 + 9.3) * 16, 6);
    expect(exit.x).toBeCloseTo((2.7 - 2.7) * 32, 6);
    expect(exit.y).toBeCloseTo((2.7 + 2.7) * 16, 6);
  });

  it("entry pose is zoomed in on the bottom entry mat; room fit is the full-room pose", () => {
    const fit = roomFitPose(INTERIOR, 1280, 720);
    const entry = interiorEntryPose(INTERIOR, 1280, 720);
    expect(entry.zoom).toBeCloseTo(fit.zoom * 1.9, 6);
    expect(entry.zoom).toBeGreaterThan(fit.zoom * 1.8);
    expect(entry.zoom).toBeLessThanOrEqual(3.0);
    // entry camera is lower on screen (bottom entry) than the room centre
    expect(entry.y).toBeGreaterThan(fit.y + 110);
    expect(entry.x).toBeLessThan(fit.x);
    // entry mat sits near the bottom of the room screen bounds
    expect(entry.y).toBeGreaterThan(fit.y + 100);
    // clamped for tiny panes / capped at 3×
    const smallFit = roomFitPose(INTERIOR, 844, 390);
    const smallEntry = interiorEntryPose(INTERIOR, 844, 390);
    expect(smallEntry.zoom).toBeGreaterThan(smallFit.zoom);
    expect(smallEntry.zoom).toBeLessThanOrEqual(3.0);
  });
});

describe("easing helpers", () => {
  it("map [0,1] to [0,1], clamp out-of-range and keep monotonic order", () => {
    for (const ease of [easeOutCubic, easeInCubic, easeInOutCubic]) {
      expect(ease(-1)).toBe(0);
      expect(ease(0)).toBe(0);
      expect(ease(1)).toBe(1);
      expect(ease(2)).toBe(1);
      let prev = 0;
      for (let t = 0; t <= 1; t += 0.05) {
        const v = ease(t);
        expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(v).toBeLessThanOrEqual(1);
        prev = v;
      }
    }
    // ease-out starts fastest, ease-in starts slowest
    expect(easeOutCubic(0.25)).toBeGreaterThan(0.5);
    expect(easeInCubic(0.25)).toBeLessThan(0.05);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 9);
  });
});

describe("enter transition timeline", () => {
  const fit = roomFitPose(INTERIOR, 1280, 720);
  const entry = interiorEntryPose(INTERIOR, 1280, 720);

  it("durations are in the requested ranges", () => {
    expect(ENTER_SNAPSHOT_DURATION).toBeGreaterThanOrEqual(0.35);
    expect(ENTER_SNAPSHOT_DURATION).toBeLessThanOrEqual(0.45);
    expect(ENTER_REVEAL_DURATION).toBeGreaterThanOrEqual(0.75);
    expect(ENTER_REVEAL_DURATION).toBeLessThanOrEqual(0.85);
    expect(ENTER_DURATION).toBeGreaterThanOrEqual(1.1);
    expect(ENTER_DURATION).toBeLessThanOrEqual(1.25);
  });

  it("starts exactly at the entry pose with a full-opacity 1× snapshot (no jump)", () => {
    const s = sampleEnterTransition(0, fit, entry);
    expect(s.camera).toEqual(entry);
    expect(s.snapshotAlpha).toBe(1);
    expect(s.snapshotScale).toBe(1);
    expect(s.snapshotTowardCenter).toBe(0);
    expect(s.washAlpha).toBe(0);
    expect(s.bloomAlpha).toBe(0);
    expect(s.done).toBe(false);
  });

  it("snapshot zooms 1→1.55 while the wash blooms during the exterior phase; camera holds at entry", () => {
    let prevScale = 0;
    let prevWash = 0;
    for (let t = 0; t <= ENTER_SNAPSHOT_DURATION; t += 0.02) {
      const s = sampleEnterTransition(t, fit, entry);
      expect(s.snapshotAlpha).toBe(1);
      expect(s.camera).toEqual(entry);
      expect(s.snapshotScale).toBeGreaterThanOrEqual(prevScale - 1e-9);
      expect(s.washAlpha).toBeGreaterThanOrEqual(prevWash - 1e-9);
      expect(s.snapshotScale).toBeLessThanOrEqual(1.55 + 1e-9);
      prevScale = s.snapshotScale;
      prevWash = s.washAlpha;
    }
    const late = sampleEnterTransition(ENTER_SNAPSHOT_DURATION - 0.005, fit, entry);
    expect(late.snapshotScale).toBeGreaterThan(1.5);
    expect(late.washAlpha).toBeGreaterThan(0.8);
    expect(late.snapshotTowardCenter).toBeGreaterThan(0.15);
    expect(late.snapshotTowardCenter).toBeLessThanOrEqual(ENTER_SNAPSHOT_CENTER_BIAS + 1e-9);
  });

  it("glitter and bloom peak at the cut (t = snapshot duration)", () => {
    const before = sampleEnterTransition(
      ENTER_SNAPSHOT_DURATION - ENTER_GLITTER_WINDOW - 0.02,
      fit,
      entry,
    );
    const atCut = sampleEnterTransition(ENTER_SNAPSHOT_DURATION, fit, entry);
    const after = sampleEnterTransition(
      ENTER_SNAPSHOT_DURATION + ENTER_GLITTER_WINDOW + 0.02,
      fit,
      entry,
    );
    expect(before.glitter).toBe(0);
    expect(atCut.glitter).toBe(1);
    expect(after.glitter).toBe(0);
    expect(atCut.bloomAlpha).toBeGreaterThan(0.8);
    expect(after.bloomAlpha).toBe(0);
  });

  it("interior reveal eases out from the entry pose to the room fit pose (monotonic, no snap)", () => {
    const cut = sampleEnterTransition(ENTER_SNAPSHOT_DURATION, fit, entry);
    expect(cut.camera).toEqual(entry); // starts the reveal at the entry focus, not room centre
    expect(cut.snapshotAlpha).toBe(0);
    let prevY = cut.camera.y;
    let prevZoom = cut.camera.zoom;
    let prevWash = cut.washAlpha;
    for (let t = ENTER_SNAPSHOT_DURATION; t <= ENTER_DURATION; t += 0.02) {
      const s = sampleEnterTransition(t, fit, entry);
      // camera pulls back (zoom decreases) and up (y decreases) monotonically
      expect(s.camera.zoom).toBeLessThanOrEqual(prevZoom + 1e-9);
      expect(s.camera.zoom).toBeGreaterThanOrEqual(fit.zoom - 1e-9);
      expect(s.camera.y).toBeLessThanOrEqual(prevY + 1e-9);
      expect(s.camera.y).toBeGreaterThanOrEqual(fit.y - 1e-9);
      expect(s.washAlpha).toBeLessThanOrEqual(prevWash + 1e-9);
      expect(s.washAlpha).toBeGreaterThanOrEqual(-1e-12);
      prevY = s.camera.y;
      prevZoom = s.camera.zoom;
      prevWash = s.washAlpha;
    }
    // at the end the camera is exactly the room fit pose and the wash is gone
    const end = sampleEnterTransition(ENTER_DURATION, fit, entry);
    expect(end.camera.x).toBeCloseTo(fit.x, 9);
    expect(end.camera.y).toBeCloseTo(fit.y, 9);
    expect(end.camera.zoom).toBeCloseTo(fit.zoom, 9);
    expect(end.washAlpha).toBeCloseTo(0, 6);
    expect(end.bloomAlpha).toBe(0);
    expect(end.glitter).toBe(0);
    expect(end.done).toBe(true);
    // halfway through the reveal the camera is between entry and fit (eased out → past linear half)
    const mid = sampleEnterTransition(
      ENTER_SNAPSHOT_DURATION + ENTER_REVEAL_DURATION * 0.5,
      fit,
      entry,
    );
    expect(mid.camera.zoom).toBeLessThan((entry.zoom + fit.zoom) / 2); // ease-out → already closer to fit
    expect(mid.camera.zoom).toBeGreaterThan(fit.zoom);
    // already done after the total duration
    expect(sampleEnterTransition(ENTER_DURATION + 2, fit, entry).done).toBe(true);
  });
});

describe("exit transition timeline", () => {
  it("duration is in the requested 0.45–0.6 s range and ends clean", () => {
    expect(EXIT_DURATION).toBeGreaterThanOrEqual(0.45);
    expect(EXIT_DURATION).toBeLessThanOrEqual(0.6);
    const end = sampleExitTransition(EXIT_DURATION);
    expect(end.snapshotAlpha).toBe(0);
    expect(end.washAlpha).toBeCloseTo(0, 6);
    expect(end.bloomAlpha).toBe(0);
    expect(end.glitter).toBe(0);
    expect(end.done).toBe(true);
    expect(sampleExitTransition(EXIT_DURATION + 1).done).toBe(true);
  });

  it("starts as an exact copy of the previous frame (scale 1, alpha 1, no wash)", () => {
    const s = sampleExitTransition(0);
    expect(s.snapshotAlpha).toBe(1);
    expect(s.snapshotScale).toBe(1);
    expect(s.snapshotTowardCenter).toBe(0);
    expect(s.panUp).toBe(0);
    expect(s.washAlpha).toBe(0);
    expect(s.bloomAlpha).toBe(0);
    expect(s.done).toBe(false);
  });

  it("zooms up to 1.78 toward the top exit (pan upward), blooms then fades to the exterior", () => {
    let prevScale = 0;
    let prevPan = 0;
    let prevCenter = 0;
    for (let t = 0; t <= EXIT_DURATION; t += 0.01) {
      const s = sampleExitTransition(t);
      expect(s.snapshotScale).toBeGreaterThanOrEqual(prevScale - 1e-9);
      expect(s.snapshotScale).toBeLessThanOrEqual(EXIT_ZOOM_END + 1e-9);
      expect(s.panUp).toBeGreaterThanOrEqual(prevPan - 1e-9);
      expect(s.panUp).toBeLessThanOrEqual(EXIT_PAN_UP + 1e-9);
      expect(s.snapshotTowardCenter).toBeGreaterThanOrEqual(prevCenter - 1e-9);
      expect(s.snapshotAlpha).toBeGreaterThanOrEqual(0);
      expect(s.snapshotAlpha).toBeLessThanOrEqual(1);
      prevScale = s.snapshotScale;
      prevPan = s.panUp;
      prevCenter = s.snapshotTowardCenter;
    }
    const atZoomEnd = sampleExitTransition(0.34);
    expect(atZoomEnd.snapshotScale).toBeCloseTo(EXIT_ZOOM_END, 6);
    expect(atZoomEnd.panUp).toBeCloseTo(EXIT_PAN_UP, 6);
    // the snapshot holds full opacity until 0.24 s, then fades as the wash takes over
    expect(sampleExitTransition(0.24).snapshotAlpha).toBe(1);
    expect(atZoomEnd.snapshotAlpha).toBeGreaterThan(0.3);
    expect(atZoomEnd.snapshotAlpha).toBeLessThan(1);
    // wash peaks around the cut then fades out
    const washPeak = sampleExitTransition(EXIT_DURATION / 2);
    expect(washPeak.washAlpha).toBeGreaterThan(0.85);
    expect(sampleExitTransition(0.1).washAlpha).toBeLessThan(0.6);
    expect(sampleExitTransition(EXIT_DURATION - 0.05).washAlpha).toBeLessThan(0.32);
    expect(sampleExitTransition(EXIT_DURATION - 0.01).washAlpha).toBeLessThan(0.08);
    // snapshot starts fading after 0.24 s and is gone by 0.46 s
    expect(sampleExitTransition(0.2).snapshotAlpha).toBe(1);
    expect(sampleExitTransition(0.46).snapshotAlpha).toBeCloseTo(0, 6);
    // bloom/glitter peak around 0.3 s
    expect(sampleExitTransition(0.3).glitter).toBe(1);
    expect(sampleExitTransition(0.3).bloomAlpha).toBeGreaterThan(0.7);
  });
});

describe("snapshotSpritePose", () => {
  it("is the identity at scale 1 with no bias/pan", () => {
    const p = snapshotSpritePose(200, 100, 1280, 720, 1, 0, 0, 0);
    expect(p.x).toBe(640);
    expect(p.y).toBe(360);
    expect(p.scale).toBe(1);
  });

  it("keeps the focus point mapped where expected while zooming toward the pane centre", () => {
    const W = 1280;
    const H = 720;
    const fx = 900;
    const fy = 200;
    for (const [scale, k, panUp] of [
      [1.55, 0.24, 0],
      [1.78, 0.42, 26],
    ] as const) {
      const p = snapshotSpritePose(fx, fy, W, H, scale, k, 0, -panUp);
      // the sprite's drawn position of focus point = (p.x, p.y) + scale * (focus - centre)
      const mappedX = p.x + scale * (fx - W / 2);
      const mappedY = p.y + scale * (fy - panUp - H / 2);
      const expectedX = fx + (W / 2 - fx) * k;
      const expectedY = fy - panUp + (H / 2 - (fy - panUp)) * k;
      expect(mappedX).toBeCloseTo(expectedX, 6);
      expect(mappedY).toBeCloseTo(expectedY, 6);
    }
  });

  it("always covers the whole pane, even when the zoom focus is at a corner", () => {
    const W = 1280;
    const H = 720;
    for (const [fx, fy] of [
      [1270, 710],
      [10, 12],
      [1275, 20],
      [4, 700],
    ] as const) {
      for (const scale of [1, 1.2, 1.55, 1.78]) {
        const k = (0.42 * (scale - 1)) / 0.78;
        const p = snapshotSpritePose(fx, fy, W, H, scale, k, 0, scale > 1.6 ? -26 : 0);
        const halfW = (scale * W) / 2;
        const halfH = (scale * H) / 2;
        // sprite rect must contain the pane rect [0,W]×[0,H]
        expect(p.x - halfW).toBeLessThanOrEqual(1e-6);
        expect(p.x + halfW).toBeGreaterThanOrEqual(W - 1e-6);
        expect(p.y - halfH).toBeLessThanOrEqual(1e-6);
        expect(p.y + halfH).toBeGreaterThanOrEqual(H - 1e-6);
      }
    }
  });
});
