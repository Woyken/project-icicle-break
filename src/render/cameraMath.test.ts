import { describe, expect, it } from "vite-plus/test";
import type { PenguinState } from "../sim/types";
import {
  MIN_MULTI_ZOOM_FACTOR,
  MIN_MULTI_ZOOM_FLOOR,
  MULTI_FIT_FRACTION,
  baseZoom,
  desiredCamera,
  interiorTarget,
  interiorZoom,
  screenToWorld,
  selectLocals,
  smoothCamera,
  teammateIndicator,
  visibleGroundRect,
  worldToScreen,
  type CameraPose,
  type CameraScene,
} from "./cameraMath";
import { groundToScreen } from "./iso";

interface FakePenguin {
  id: number;
  x: number;
  y: number;
  state: PenguinState;
  carriedBy: number | null;
}

function penguin(
  id: number,
  x: number,
  y: number,
  extra: Partial<Pick<FakePenguin, "state" | "carriedBy">> = {},
): FakePenguin {
  return { id, x, y, state: "normal", carriedBy: null, ...extra };
}

function scene(overrides: Record<string, unknown> = {}): CameraScene {
  return {
    phase: "field",
    penguins: [penguin(1, 0, 0)],
    layout: {
      leg: 1,
      seed: 1,
      start: { x: 0, y: 0 },
      igloo: { x: 30, y: 30 },
      iglooDist: 42,
      door: { x: 28, y: 28 },
      fires: [],
      shelters: [],
      obstacles: [],
      decorations: [],
      fieldChest: null,
    },
    interior: null,
    boss: null,
    ...overrides,
  } as unknown as CameraScene;
}

const pose = (x: number, y: number, zoom: number): CameraPose => ({ x, y, zoom });

describe("baseZoom", () => {
  it("fits 1024x576 world px into the pane", () => {
    expect(baseZoom(1024, 576)).toBeCloseTo(1, 9);
    expect(baseZoom(1280, 720)).toBeCloseTo(1.25, 9);
    expect(baseZoom(844, 390)).toBeCloseTo(844 / 1024, 9);
  });

  it("caps at 2x and handles empty panes", () => {
    expect(baseZoom(4096, 2160)).toBe(2);
    expect(baseZoom(0, 0)).toBe(1);
  });
});

describe("desiredCamera", () => {
  it("field: follows the local centroid at base zoom for one penguin", () => {
    const s = scene({ penguins: [penguin(1, 4, -2), penguin(2, 20, 20)] });
    const cam = desiredCamera(s, [1], 1280, 720);
    const expected = groundToScreen(4, -2);
    expect(cam.x).toBeCloseTo(expected.x, 9);
    expect(cam.y).toBeCloseTo(expected.y, 9);
    expect(cam.zoom).toBeCloseTo(baseZoom(1280, 720), 9);
  });

  it("field: remote penguins never affect the camera", () => {
    const a = scene({ penguins: [penguin(1, 1, 1), penguin(2, 50, 50)] });
    const b = scene({ penguins: [penguin(1, 1, 1)] });
    expect(desiredCamera(a, [1], 1280, 720)).toEqual(desiredCamera(b, [1], 1280, 720));
  });

  it("field: falls back to the first penguin when no local id matches", () => {
    const s = scene({ penguins: [penguin(1, 2, 3), penguin(2, 9, 9)] });
    const cam = desiredCamera(s, [], 1280, 720);
    const expected = groundToScreen(2, 3);
    expect(cam.x).toBeCloseTo(expected.x, 9);
    expect(cam.y).toBeCloseTo(expected.y, 9);
  });

  it("field: zooms out to keep two local penguins inside 80% of the pane; centroid stays centred", () => {
    const s = scene({ penguins: [penguin(1, 0, 0), penguin(2, 40, 0)] });
    const cam = desiredCamera(s, [1, 2], 1280, 720);
    const base = baseZoom(1280, 720);
    expect(cam.zoom).toBeLessThan(base);
    expect(cam.zoom).toBeGreaterThanOrEqual(
      Math.max(MIN_MULTI_ZOOM_FLOOR, base * MIN_MULTI_ZOOM_FACTOR) - 1e-9,
    );
    const a = groundToScreen(0, 0);
    const b = groundToScreen(40, 0);
    const span = Math.abs(b.x - a.x) * cam.zoom;
    expect(span).toBeLessThanOrEqual(1280 * MULTI_FIT_FRACTION + 1e-6);
    // centroid stays centred between them
    const mid = (a.x + b.x) / 2;
    expect(cam.x).toBeCloseTo(mid, 6);
  });

  it("field: keeps BOTH local penguins on screen at 42 tiles separation (regression: lost Penguins)", () => {
    const base = baseZoom(1280, 720);
    expect(base * MIN_MULTI_ZOOM_FACTOR).toBeGreaterThan(0.3); // floor is no longer 0.55x base
    for (const [dx, dy] of [
      [42, 0],
      [0, 42],
      [29.7, 29.7],
      [29.7, -29.7],
    ] as const) {
      const s = scene({ penguins: [penguin(1, 0, 0), penguin(2, dx, dy)] });
      const cam = desiredCamera(s, [1, 2], 1280, 720);
      for (const [gx, gy] of [
        [0, 0],
        [dx, dy],
      ] as const) {
        const w = groundToScreen(gx, gy);
        const scr = worldToScreen(w.x, w.y, cam, 1280, 720);
        expect(scr.x).toBeGreaterThan(40);
        expect(scr.x).toBeLessThan(1280 - 40);
        expect(scr.y).toBeGreaterThan(40);
        expect(scr.y).toBeLessThan(720 - 40);
      }
      // the projected span occupies at most 80% of the pane on both axes
      const wa = groundToScreen(0, 0);
      const wb = groundToScreen(dx, dy);
      const sa = worldToScreen(wa.x, wa.y, cam, 1280, 720);
      const sb = worldToScreen(wb.x, wb.y, cam, 1280, 720);
      expect(Math.abs(sb.x - sa.x)).toBeLessThanOrEqual(1280 * MULTI_FIT_FRACTION + 1e-6);
      expect(Math.abs(sb.y - sa.y)).toBeLessThanOrEqual(720 * MULTI_FIT_FRACTION + 1e-6);
    }
  });

  it("field: zoom-out clamps at the lowered floor (0.30x base, min 0.28) for extreme separation", () => {
    const s = scene({ penguins: [penguin(1, 0, 0), penguin(2, 400, 0)] });
    const cam = desiredCamera(s, [1, 2], 1280, 720);
    const base = baseZoom(1280, 720);
    expect(cam.zoom).toBeCloseTo(Math.max(MIN_MULTI_ZOOM_FLOOR, base * MIN_MULTI_ZOOM_FACTOR), 9);
    // mobile landscape: base 0.824 → 0.30*base would be 0.247, floored at 0.28
    const mobile = desiredCamera(s, [1, 2], 844, 390);
    const mobileBase = baseZoom(844, 390);
    expect(mobile.zoom).toBeCloseTo(
      Math.max(MIN_MULTI_ZOOM_FLOOR, mobileBase * MIN_MULTI_ZOOM_FACTOR),
      9,
    );
    expect(mobile.zoom).toBeGreaterThanOrEqual(MIN_MULTI_ZOOM_FLOOR - 1e-9);
  });

  it("interior: uses the static room centre and fits the room", () => {
    const interior = {
      width: 16,
      height: 11,
      mats: {},
      offerSpots: {},
      exit: { x: 6.8, y: 9.6, w: 2.4, h: 1.4 },
      exitTimer: 10,
      exitRunning: false,
      exitTickSound: -1,
    };
    const s = scene({ phase: "igloo_interior", interior, penguins: [penguin(1, 1, 1)] });
    const camA = desiredCamera(s, [1], 1280, 720);
    const camB = desiredCamera(
      scene({ phase: "igloo_interior", interior, penguins: [penguin(1, 13, 9)] }),
      [1],
      1280,
      720,
    );
    // fixed centre regardless of where the penguin stands
    expect(camA.x).toBeCloseTo(camB.x, 9);
    expect(camA.y).toBeCloseTo(camB.y, 9);
    expect(camA.x).toBeCloseTo(interiorTarget(interior as never).x, 9);
    expect(camA.zoom).toBeCloseTo(interiorZoom(interior as never, 1280, 720), 9);
    // the whole room projects inside the pane
    const corners = [
      groundToScreen(0, 0),
      groundToScreen(16, 0),
      groundToScreen(16, 11),
      groundToScreen(0, 11),
    ];
    for (const c of corners) {
      const scr = worldToScreen(c.x, c.y, camA, 1280, 720);
      expect(scr.x).toBeGreaterThanOrEqual(0);
      expect(scr.x).toBeLessThanOrEqual(1280);
      expect(scr.y).toBeGreaterThanOrEqual(0);
      expect(scr.y).toBeLessThanOrEqual(720);
    }
  });

  it("collapse: targets the collapsing igloo", () => {
    const s = scene({ phase: "collapse" });
    const cam = desiredCamera(s, [1], 1280, 720);
    const igloo = groundToScreen(30, 30);
    expect(cam.x).toBeCloseTo(igloo.x, 6);
    expect(Math.abs(cam.y - igloo.y)).toBeLessThan(80);
  });

  it("boss: biases 60% toward local penguins, zooms out a touch and keeps arena + player in frame", () => {
    // Local player out near the arena edge (radius ~11) on the right side.
    const s = scene({
      phase: "boss",
      layout: {
        ...scene().layout,
        igloo: { x: 0, y: 0 },
        door: { x: 0, y: 1 },
      },
      penguins: [penguin(1, 11, 0)],
      boss: { state: "idle" },
    });
    const cam = desiredCamera(s, [1], 1280, 720);
    const arena = groundToScreen(0, 0);
    const local = groundToScreen(11, 0);
    expect(arena.x).toBe(0);
    // Target stays between arena centre and player, clearly biased toward the player.
    expect(cam.x).toBeGreaterThan(0);
    expect(cam.x).toBeLessThan(local.x);
    // Blend: local offset clamped to 6 tiles → 0.6 * 6 = 3.6 tiles = 115.2 px.
    expect(cam.x).toBeCloseTo(3.6 * 32, 6);
    // Zoom: fit * 0.87 → min(1280*0.96/1120, 720*0.94/600) * 0.87 at 1280×720.
    const expectedZoom = Math.min((1280 * 0.96) / 1120, (720 * 0.94) / 600) * 0.87;
    expect(cam.zoom).toBeCloseTo(expectedZoom, 6);
    expect(cam.zoom).toBeLessThan(baseZoom(1280, 720));
    // Player and boss both inside the pane with comfortable margins.
    const playerScr = worldToScreen(local.x, local.y, cam, 1280, 720);
    const bossScr = worldToScreen(arena.x, arena.y, cam, 1280, 720);
    for (const p of [playerScr, bossScr]) {
      expect(p.x).toBeGreaterThan(120);
      expect(p.x).toBeLessThan(1280 - 120);
      expect(p.y).toBeGreaterThan(80);
      expect(p.y).toBeLessThan(720 - 80);
    }
    // Even the full radius-12 blizzard ring still fits horizontally at max bias.
    const halfWidth = 12 * Math.SQRT2 * 32 * cam.zoom;
    expect(Math.abs(arena.x - cam.x) + halfWidth).toBeLessThanOrEqual(1280 / 2 + 1e-6);
    // Mobile landscape: player and boss stay framed there too.
    const mobile = desiredCamera(s, [1], 844, 390);
    for (const w of [local, arena]) {
      const scr = worldToScreen(w.x, w.y, mobile, 844, 390);
      expect(scr.x).toBeGreaterThan(40);
      expect(scr.x).toBeLessThan(844 - 40);
      expect(scr.y).toBeGreaterThan(60);
      expect(scr.y).toBeLessThan(390 - 40);
    }
  });
});

describe("smoothCamera", () => {
  it("snaps when uninitialised or dt is zero", () => {
    const target = pose(100, 50, 1.5);
    expect(smoothCamera(null, target, 0.016)).toEqual({ ...target, initialized: true });
    expect(smoothCamera({ x: 0, y: 0, zoom: 1, initialized: true }, target, 0)).toEqual({
      ...target,
      initialized: true,
    });
  });

  it("moves the fraction 1 - e^(-dt/tau) toward the target", () => {
    const prev = { x: 0, y: 0, zoom: 1, initialized: true };
    const next = smoothCamera(prev, pose(100, 0, 2), 0.15);
    expect(next.x).toBeCloseTo(100 * (1 - Math.exp(-1)), 6);
    expect(next.zoom).toBeGreaterThan(1);
    expect(next.zoom).toBeLessThan(2);
  });

  it("converges exponentially and is frame-rate independent over equal time", () => {
    let a = { x: 0, y: 0, zoom: 1, initialized: true };
    let b = { x: 0, y: 0, zoom: 1, initialized: true };
    const target = pose(200, -80, 1.2);
    for (let i = 0; i < 60; i++) a = smoothCamera(a, target, 1 / 60, 0.15);
    for (let i = 0; i < 30; i++) b = smoothCamera(b, target, 1 / 30, 0.15);
    expect(a.x).toBeCloseTo(b.x, 6);
    expect(a.y).toBeCloseTo(b.y, 6);
    expect(a.x).toBeGreaterThan(199.7);
  });
});

describe("projection helpers", () => {
  it("screenToWorld and worldToScreen round-trip", () => {
    const cam = pose(120, -40, 1.4);
    const w = screenToWorld(900, 200, cam, 1280, 720);
    const s = worldToScreen(w.x, w.y, cam, 1280, 720);
    expect(s.x).toBeCloseTo(900, 6);
    expect(s.y).toBeCloseTo(200, 6);
  });

  it("visibleGroundRect covers the pane corners", () => {
    const cam = pose(0, 0, 1);
    const rect = visibleGroundRect(cam, 1024, 576, 1);
    expect(rect.minX).toBeLessThanOrEqual(-17 - 1 + 1e-6);
    expect(rect.maxX).toBeGreaterThanOrEqual(17 + 1 - 1e-6);
    expect(rect.minY).toBeLessThanOrEqual(-17);
    expect(rect.maxY).toBeGreaterThanOrEqual(17);
  });
});

describe("selectLocals and teammateIndicator", () => {
  const cam = pose(0, 0, 1);

  it("selects local penguins in party order and falls back to the first", () => {
    const penguins = [penguin(1, 0, 0), penguin(2, 1, 1), penguin(3, 2, 2)];
    expect(selectLocals(penguins as never, [3, 1]).map((p) => p.id)).toEqual([1, 3]);
    expect(selectLocals(penguins as never, [99]).map((p) => p.id)).toEqual([1]);
    expect(selectLocals([], [1])).toEqual([]);
  });

  it("hides indicators for on-screen, moving, or carried penguins", () => {
    expect(teammateIndicator(penguin(1, 0, 0, { state: "downed" }), cam, 1280, 720).show).toBe(
      false,
    );
    expect(teammateIndicator(penguin(1, 10, 10, { state: "downed" }), cam, 1280, 720).show).toBe(
      false,
    );
    expect(teammateIndicator(penguin(1, 0, 0, { state: "normal" }), cam, 1280, 720).show).toBe(
      false,
    );
    expect(
      teammateIndicator(penguin(1, 80, 80, { state: "frozenSolid", carriedBy: 2 }), cam, 1280, 720)
        .show,
    ).toBe(false);
  });

  it("pins off-screen downed/frozen teammates inside the pane edge", () => {
    const off = penguin(1, 80, 80, { state: "downed" });
    const res = teammateIndicator(off, cam, 1280, 720);
    expect(res.show).toBe(true);
    expect(res.kind).toBe("downed");
    expect(res.x).toBeLessThanOrEqual(1280);
    expect(res.x).toBeGreaterThanOrEqual(0);
    expect(res.y).toBeLessThanOrEqual(720);
    expect(res.y).toBeGreaterThanOrEqual(0);
    // pinned near an edge (within the inset band)
    const inset = 48;
    expect(res.x <= inset || res.x >= 1280 - inset || res.y <= inset || res.y >= 720 - inset).toBe(
      true,
    );
    // groundToScreen(80,80) = (0, 2560): directly below the pane → bottom edge, centred
    expect(res.y).toBeCloseTo(720 - 40, 4);
    expect(res.x).toBeCloseTo(640, 4);

    const frozen = penguin(1, 80, 80, { state: "frozenSolid" });
    expect(teammateIndicator(frozen, cam, 1280, 720).kind).toBe("frozen");
  });

  it("sizes indicators 44 px (≤ 6 tiles) → 20 px (≥ 30 tiles)", () => {
    // A small pane so a teammate 5 tiles away is genuinely off-screen.
    const near = teammateIndicator(penguin(1, 5, 0, { state: "downed" }), cam, 200, 120);
    const far = teammateIndicator(penguin(1, 40, 0, { state: "downed" }), cam, 1280, 720);
    expect(near.show).toBe(true);
    expect(far.show).toBe(true);
    expect(near.size).toBeCloseTo(44, 6);
    expect(far.size).toBeCloseTo(20, 6);
    const mid = teammateIndicator(penguin(1, 13, 13, { state: "downed" }), cam, 1280, 720);
    expect(mid.show).toBe(true);
    expect(mid.size).toBeGreaterThan(30);
    expect(mid.size).toBeLessThan(33);
  });
});
