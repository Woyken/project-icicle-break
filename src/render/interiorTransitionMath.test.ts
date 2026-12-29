import { describe, expect, it } from "vite-plus/test";
import {
  ADVANCE_BLOOM_MAX,
  ADVANCE_CENTER_BIAS,
  ADVANCE_DURATION,
  ADVANCE_EXTERIOR_ZOOM_START,
  ADVANCE_FADE_DURATION,
  ADVANCE_HOLD_END,
  ADVANCE_WASH_MAX,
  ADVANCE_ZOOM_END,
  sampleAdvanceTransition,
  ENTER_SNAPSHOT_CENTER_BIAS,
  ENTER_SNAPSHOT_DURATION,
  ENTER_DURATION,
  ENTER_GLITTER_WINDOW,
  ENTER_REVEAL_DURATION,
  EXIT_BLOOM_MAX,
  EXIT_CENTER_BIAS,
  EXIT_DURATION,
  EXIT_EXTERIOR_SETTLE_START,
  EXIT_EXTERIOR_ZOOM_START,
  EXIT_FADE_DURATION,
  EXIT_FADE_START,
  EXIT_PAN_UP,
  EXIT_WASH_MAX,
  EXIT_ZOOM_DURATION,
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

describe("exit transition timeline (reworked: visible zoom, no white flash)", () => {
  it("duration is ~0.80–0.85 s and everything ends clean before done", () => {
    expect(EXIT_DURATION).toBeGreaterThanOrEqual(0.78);
    expect(EXIT_DURATION).toBeLessThanOrEqual(0.86);
    expect(EXIT_DURATION).toBeGreaterThanOrEqual(0.8);
    expect(EXIT_DURATION).toBeLessThanOrEqual(0.85);
    const end = sampleExitTransition(EXIT_DURATION);
    expect(end.snapshotAlpha).toBe(0);
    expect(end.washAlpha).toBeCloseTo(0, 6);
    expect(end.bloomAlpha).toBe(0);
    expect(end.glitter).toBe(0);
    expect(end.exteriorSettle).toBe(1);
    expect(end.exteriorZoom).toBeCloseTo(1, 9);
    expect(end.done).toBe(true);
    expect(sampleExitTransition(EXIT_DURATION + 1).done).toBe(true);
    // fade completes before the transition ends (no pop when overlays are disposed)
    expect(EXIT_FADE_START + EXIT_FADE_DURATION).toBeLessThan(EXIT_DURATION);
    expect(sampleExitTransition(EXIT_FADE_START + EXIT_FADE_DURATION).snapshotAlpha).toBeCloseTo(
      0,
      6,
    );
  });

  it("timeline constants stay within the requested bounds", () => {
    expect(EXIT_ZOOM_END).toBeGreaterThanOrEqual(1.65);
    expect(EXIT_ZOOM_END).toBeLessThanOrEqual(1.75);
    expect(EXIT_ZOOM_DURATION).toBeGreaterThanOrEqual(0.5);
    expect(EXIT_ZOOM_DURATION).toBeLessThanOrEqual(0.54);
    expect(EXIT_FADE_START).toBeGreaterThanOrEqual(0.46);
    expect(EXIT_FADE_START).toBeLessThanOrEqual(0.5);
    expect(EXIT_FADE_DURATION).toBeGreaterThanOrEqual(0.3);
    expect(EXIT_FADE_DURATION).toBeLessThanOrEqual(0.34);
    expect(EXIT_CENTER_BIAS).toBeGreaterThanOrEqual(0.25);
    expect(EXIT_CENTER_BIAS).toBeLessThanOrEqual(0.35);
    expect(EXIT_PAN_UP).toBeGreaterThanOrEqual(16);
    expect(EXIT_PAN_UP).toBeLessThanOrEqual(24);
    expect(EXIT_WASH_MAX).toBeLessThanOrEqual(0.25);
    expect(EXIT_BLOOM_MAX).toBeLessThanOrEqual(0.45);
    expect(EXIT_EXTERIOR_ZOOM_START).toBeGreaterThanOrEqual(1.12);
    expect(EXIT_EXTERIOR_ZOOM_START).toBeLessThanOrEqual(1.18);
  });

  it("starts as an exact copy of the previous frame (scale 1, alpha 1, no wash/bloom)", () => {
    const s = sampleExitTransition(0);
    expect(s.snapshotAlpha).toBe(1);
    expect(s.snapshotScale).toBe(1);
    expect(s.snapshotTowardCenter).toBe(0);
    expect(s.panUp).toBe(0);
    expect(s.washAlpha).toBe(0);
    expect(s.bloomAlpha).toBe(0);
    expect(s.glitter).toBe(0);
    expect(s.exteriorZoom).toBeCloseTo(EXIT_EXTERIOR_ZOOM_START, 9);
    expect(s.done).toBe(false);
  });

  it("snapshot stays fully opaque (alpha 1) through at least 0.45 s, then crossfades over ~0.32 s", () => {
    for (const t of [0, 0.1, 0.2, 0.3, 0.4, 0.45, EXIT_FADE_START]) {
      expect(sampleExitTransition(t).snapshotAlpha).toBe(1);
    }
    // mid-fade is partial and monotonic (easeInOutCubic)
    expect(sampleExitTransition(0.6).snapshotAlpha).toBeGreaterThan(0.2);
    expect(sampleExitTransition(0.6).snapshotAlpha).toBeLessThan(0.8);
    expect(sampleExitTransition(0.55).snapshotAlpha).toBeGreaterThan(
      sampleExitTransition(0.6).snapshotAlpha,
    );
    expect(sampleExitTransition(0.72).snapshotAlpha).toBeGreaterThan(0);
    expect(sampleExitTransition(0.72).snapshotAlpha).toBeLessThan(0.3);
    expect(sampleExitTransition(EXIT_DURATION - 0.005).snapshotAlpha).toBeLessThan(0.02);
  });

  it("zoom toward the top exit is the star: easeInOutCubic 1 → 1.70 over 0.54 s", () => {
    expect(EXIT_ZOOM_DURATION).toBeGreaterThanOrEqual(0.5);
    expect(EXIT_ZOOM_DURATION).toBeLessThanOrEqual(0.54);
    let prevScale = 0;
    let prevPan = 0;
    let prevCenter = 0;
    let prevAlpha = 1;
    for (let t = 0; t <= EXIT_DURATION; t += 0.01) {
      const s = sampleExitTransition(t);
      expect(s.snapshotScale).toBeGreaterThanOrEqual(prevScale - 1e-9);
      expect(s.snapshotScale).toBeLessThanOrEqual(EXIT_ZOOM_END + 1e-9);
      expect(s.panUp).toBeGreaterThanOrEqual(prevPan - 1e-9);
      expect(s.panUp).toBeLessThanOrEqual(EXIT_PAN_UP + 1e-9);
      expect(s.snapshotTowardCenter).toBeGreaterThanOrEqual(prevCenter - 1e-9);
      expect(s.snapshotAlpha).toBeLessThanOrEqual(prevAlpha + 1e-9);
      prevScale = s.snapshotScale;
      prevPan = s.panUp;
      prevCenter = s.snapshotTowardCenter;
      prevAlpha = s.snapshotAlpha;
    }
    // gentle start (ease-in): almost no movement in the first 0.05 s
    const early = sampleExitTransition(0.05);
    expect(early.snapshotScale).toBeLessThan(1.01);
    expect(early.panUp).toBeLessThan(0.5);
    // meaningful progress by 0.25 s: 25–60% of the zoom journey (old easeInCubic was ~10%)
    const mid = sampleExitTransition(0.25);
    const progress = (mid.snapshotScale - 1) / (EXIT_ZOOM_END - 1);
    expect(progress).toBeGreaterThanOrEqual(0.25);
    expect(progress).toBeLessThanOrEqual(0.6);
    expect(progress).toBeCloseTo(easeInOutCubic(0.25 / EXIT_ZOOM_DURATION), 6);
    // simultaneous pan upward and drift toward centre
    expect(mid.panUp).toBeGreaterThan(3);
    expect(mid.snapshotTowardCenter).toBeGreaterThan(0.05);
    // zoom finishes at EXIT_ZOOM_DURATION while the snapshot is still fully opaque
    const zoomDone = sampleExitTransition(EXIT_ZOOM_DURATION);
    expect(zoomDone.snapshotScale).toBeCloseTo(EXIT_ZOOM_END, 6);
    expect(zoomDone.panUp).toBeCloseTo(EXIT_PAN_UP, 6);
    expect(zoomDone.snapshotTowardCenter).toBeCloseTo(EXIT_CENTER_BIAS, 6);
    // the fade has only just begun by zoom end, so the snapshot is still ~opaque (≥ 0.95)
    expect(zoomDone.snapshotAlpha).toBeGreaterThanOrEqual(0.95);
    // smooth finish: no scale overshoot after zoom end
    expect(sampleExitTransition(EXIT_ZOOM_DURATION + 0.1).snapshotScale).toBeCloseTo(
      EXIT_ZOOM_END,
      9,
    );
  });

  it("kills the white flash: wash stays ≤ 0.20 and peaks only around the crossfade", () => {
    let maxWash = 0;
    let maxWashT = 0;
    for (let t = 0; t <= EXIT_DURATION; t += 0.01) {
      const w = sampleExitTransition(t).washAlpha;
      if (w > maxWash) {
        maxWash = w;
        maxWashT = t;
      }
      expect(w).toBeLessThanOrEqual(EXIT_WASH_MAX + 1e-9);
      expect(w).toBeLessThanOrEqual(0.25);
    }
    expect(maxWash).toBeGreaterThan(0.1);
    expect(maxWashT).toBeGreaterThan(0.4);
    expect(maxWashT).toBeLessThan(0.58);
    expect(sampleExitTransition(0).washAlpha).toBe(0);
    expect(sampleExitTransition(0.1).washAlpha).toBe(0);
    expect(sampleExitTransition(0.14).washAlpha).toBeCloseTo(0, 6);
    expect(sampleExitTransition(0.3).washAlpha).toBeLessThan(0.11);
    expect(sampleExitTransition(EXIT_DURATION).washAlpha).toBeCloseTo(0, 6);
  });

  it("bloom & glitter are restrained, start at 0 and peak at the crossfade start (≈0.48 s)", () => {
    let maxBloom = 0;
    let maxBloomT = 0;
    for (let t = 0; t <= EXIT_DURATION; t += 0.01) {
      const s = sampleExitTransition(t);
      expect(s.bloomAlpha).toBeLessThanOrEqual(EXIT_BLOOM_MAX + 1e-9);
      expect(s.bloomAlpha).toBeLessThanOrEqual(0.45);
      if (s.bloomAlpha > maxBloom) {
        maxBloom = s.bloomAlpha;
        maxBloomT = t;
      }
    }
    expect(maxBloom).toBeGreaterThan(0.3);
    expect(maxBloomT).toBeGreaterThan(0.44);
    expect(maxBloomT).toBeLessThan(0.52);
    for (const t of [0, 0.05, 0.1, 0.15]) {
      expect(sampleExitTransition(t).bloomAlpha).toBe(0);
      expect(sampleExitTransition(t).glitter).toBe(0);
    }
    const atCross = sampleExitTransition(EXIT_FADE_START);
    expect(atCross.bloomAlpha).toBeCloseTo(EXIT_BLOOM_MAX, 6);
    expect(atCross.glitter).toBe(1);
    expect(sampleExitTransition(0.78).bloomAlpha).toBe(0);
    expect(sampleExitTransition(EXIT_DURATION).glitter).toBe(0);
  });

  it("underlying collapse camera settles from ×1.14 back to the exact normal pose", () => {
    let prevSettle = 0;
    let prevZoom = EXIT_EXTERIOR_ZOOM_START;
    for (let t = 0; t <= EXIT_DURATION; t += 0.01) {
      const s = sampleExitTransition(t);
      expect(s.exteriorSettle).toBeGreaterThanOrEqual(prevSettle - 1e-9);
      expect(s.exteriorSettle).toBeLessThanOrEqual(1);
      expect(s.exteriorZoom).toBeLessThanOrEqual(prevZoom + 1e-9);
      expect(s.exteriorZoom).toBeGreaterThanOrEqual(1);
      prevSettle = s.exteriorSettle;
      prevZoom = s.exteriorZoom;
    }
    expect(sampleExitTransition(0).exteriorZoom).toBeCloseTo(EXIT_EXTERIOR_ZOOM_START, 9);
    expect(sampleExitTransition(EXIT_EXTERIOR_SETTLE_START).exteriorZoom).toBeCloseTo(
      EXIT_EXTERIOR_ZOOM_START,
      9,
    );
    expect(sampleExitTransition(EXIT_DURATION).exteriorZoom).toBeCloseTo(1, 9);
    expect(sampleExitTransition(EXIT_DURATION + 2).exteriorZoom).toBe(1);
    // mid-settle is strictly between the pushed-in start and 1.0
    const mid = sampleExitTransition(0.6);
    expect(mid.exteriorZoom).toBeGreaterThan(1);
    expect(mid.exteriorZoom).toBeLessThan(EXIT_EXTERIOR_ZOOM_START);
  });
});

describe("advance transition timeline (collapse → field / boss)", () => {
  it("total 0.65–0.75 s, fade finishes before done, everything ends clean", () => {
    expect(ADVANCE_DURATION).toBeGreaterThanOrEqual(0.65);
    expect(ADVANCE_DURATION).toBeLessThanOrEqual(0.75);
    expect(ADVANCE_HOLD_END).toBeGreaterThanOrEqual(0.15);
    expect(ADVANCE_HOLD_END).toBeLessThanOrEqual(0.2);
    expect(ADVANCE_HOLD_END + ADVANCE_FADE_DURATION).toBeLessThan(ADVANCE_DURATION);
    const end = sampleAdvanceTransition(ADVANCE_DURATION);
    expect(end.snapshotAlpha).toBe(0);
    expect(end.washAlpha).toBeCloseTo(0, 6);
    expect(end.bloomAlpha).toBe(0);
    expect(end.glitter).toBe(0);
    expect(end.exteriorSettle).toBe(1);
    expect(end.exteriorZoom).toBe(1);
    expect(end.done).toBe(true);
    expect(sampleAdvanceTransition(ADVANCE_DURATION + 1).done).toBe(true);
  });

  it("starts as an exact copy of the last collapse frame (no cut) and holds briefly", () => {
    const s = sampleAdvanceTransition(0);
    expect(s.snapshotAlpha).toBe(1);
    expect(s.snapshotScale).toBe(1);
    expect(s.snapshotTowardCenter).toBe(0);
    expect(s.washAlpha).toBe(0);
    expect(s.bloomAlpha).toBe(0);
    expect(s.glitter).toBe(0);
    expect(s.exteriorZoom).toBeCloseTo(ADVANCE_EXTERIOR_ZOOM_START, 9);
    expect(s.exteriorSettle).toBe(0);
    expect(s.done).toBe(false);
    // fully opaque through the brief hold
    for (let t = 0; t <= ADVANCE_HOLD_END; t += 0.02) {
      expect(sampleAdvanceTransition(t).snapshotAlpha).toBe(1);
    }
  });

  it("fades smoothly to 0 before done (easeInOutCubic, monotonic)", () => {
    let prev = 1;
    for (let t = 0; t <= ADVANCE_DURATION; t += 0.01) {
      const a = sampleAdvanceTransition(t).snapshotAlpha;
      expect(a).toBeLessThanOrEqual(prev + 1e-9);
      expect(a).toBeGreaterThanOrEqual(0);
      prev = a;
    }
    const mid = sampleAdvanceTransition(ADVANCE_HOLD_END + ADVANCE_FADE_DURATION * 0.5);
    expect(mid.snapshotAlpha).toBeCloseTo(0.5, 6);
    expect(
      sampleAdvanceTransition(ADVANCE_HOLD_END + ADVANCE_FADE_DURATION).snapshotAlpha,
    ).toBeCloseTo(0, 6);
    expect(sampleAdvanceTransition(0.3).snapshotAlpha).toBeGreaterThan(0.85);
    expect(sampleAdvanceTransition(0.4).snapshotAlpha).toBeLessThan(0.65);
    expect(sampleAdvanceTransition(0.55).snapshotAlpha).toBeLessThan(0.1);
  });

  it("gentle drift/zoom only (1 → 1.04, bias ≤ 0.16) and restrained wash/bloom (no flash)", () => {
    expect(ADVANCE_ZOOM_END).toBeGreaterThan(1);
    expect(ADVANCE_ZOOM_END).toBeLessThanOrEqual(1.06);
    expect(ADVANCE_CENTER_BIAS).toBeLessThanOrEqual(0.2);
    expect(ADVANCE_WASH_MAX).toBeLessThanOrEqual(0.25);
    expect(ADVANCE_BLOOM_MAX).toBeLessThanOrEqual(0.3);
    let prevScale = 0;
    let maxWash = 0;
    let maxBloom = 0;
    for (let t = 0; t <= ADVANCE_DURATION; t += 0.01) {
      const s = sampleAdvanceTransition(t);
      expect(s.snapshotScale).toBeGreaterThanOrEqual(prevScale - 1e-9);
      expect(s.snapshotScale).toBeLessThanOrEqual(ADVANCE_ZOOM_END + 1e-9);
      expect(s.snapshotTowardCenter).toBeGreaterThanOrEqual(0);
      expect(s.snapshotTowardCenter).toBeLessThanOrEqual(ADVANCE_CENTER_BIAS + 1e-9);
      expect(s.washAlpha).toBeGreaterThanOrEqual(0);
      expect(s.washAlpha).toBeLessThanOrEqual(ADVANCE_WASH_MAX + 1e-9);
      expect(s.bloomAlpha).toBeGreaterThanOrEqual(0);
      expect(s.bloomAlpha).toBeLessThanOrEqual(ADVANCE_BLOOM_MAX + 1e-9);
      maxWash = Math.max(maxWash, s.washAlpha);
      maxBloom = Math.max(maxBloom, s.bloomAlpha);
      prevScale = s.snapshotScale;
    }
    const end = sampleAdvanceTransition(ADVANCE_DURATION);
    expect(end.snapshotScale).toBeCloseTo(ADVANCE_ZOOM_END, 6);
    expect(end.snapshotTowardCenter).toBeCloseTo(ADVANCE_CENTER_BIAS, 6);
    // wash/bloom peak mid-transition (around the crossfade) and are zero at both ends
    expect(maxWash).toBeGreaterThan(0.15);
    expect(maxBloom).toBeGreaterThan(0.2);
    expect(sampleAdvanceTransition(0).washAlpha).toBe(0);
    expect(sampleAdvanceTransition(0.05).bloomAlpha).toBeLessThanOrEqual(0.02);
    const peak = sampleAdvanceTransition(0.36);
    expect(peak.washAlpha).toBeCloseTo(ADVANCE_WASH_MAX, 6);
    expect(peak.bloomAlpha).toBeCloseTo(ADVANCE_BLOOM_MAX, 6);
  });

  it("new-scene camera settles from ×1.10 to exactly 1.0, monotonic and complete at done", () => {
    expect(ADVANCE_EXTERIOR_ZOOM_START).toBeGreaterThanOrEqual(1.08);
    expect(ADVANCE_EXTERIOR_ZOOM_START).toBeLessThanOrEqual(1.12);
    let prevZoom = ADVANCE_EXTERIOR_ZOOM_START;
    let prevSettle = 0;
    for (let t = 0; t <= ADVANCE_DURATION; t += 0.01) {
      const s = sampleAdvanceTransition(t);
      expect(s.exteriorSettle).toBeGreaterThanOrEqual(prevSettle - 1e-9);
      expect(s.exteriorSettle).toBeLessThanOrEqual(1);
      expect(s.exteriorZoom).toBeLessThanOrEqual(prevZoom + 1e-9);
      expect(s.exteriorZoom).toBeGreaterThanOrEqual(1);
      prevZoom = s.exteriorZoom;
      prevSettle = s.exteriorSettle;
    }
    expect(sampleAdvanceTransition(ADVANCE_DURATION).exteriorZoom).toBe(1);
    expect(sampleAdvanceTransition(ADVANCE_DURATION + 0.5).exteriorZoom).toBe(1);
    expect(sampleAdvanceTransition(ADVANCE_DURATION * 0.6).exteriorZoom).toBeGreaterThan(1);
    expect(sampleAdvanceTransition(ADVANCE_DURATION * 0.6).exteriorZoom).toBeLessThan(
      ADVANCE_EXTERIOR_ZOOM_START,
    );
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
