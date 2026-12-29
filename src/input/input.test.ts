import { describe, expect, it } from "vite-plus/test";
import {
  combineControls,
  controlLabel,
  createInteractLatch,
  gamepadsToControls,
  interactKeyLabel,
  isGameKey,
  keyboardControls,
  padControl,
  parsePadControl,
  pressInteractLatch,
  readGamepad,
  readPad,
  releaseInteractLatch,
  resetInteractLatch,
  resolveKey,
  sampleInteractLatch,
  type GamepadLike,
} from "./mapping";

function pad(index: number, opts: { axes?: number[]; pressed?: number[] } = {}): GamepadLike {
  const buttons = Array.from({ length: 17 }, (_, i) => ({
    pressed: opts.pressed?.includes(i) ?? false,
    value: opts.pressed?.includes(i) ? 1 : 0,
  }));
  return { index, connected: true, axes: opts.axes ?? [0, 0, 0, 0], buttons };
}

describe("keyboard mapping (explicit keyboard clusters)", () => {
  it("maps the WASD cluster to WASD + E / Space", () => {
    expect(resolveKey("KeyW", "wasd")).toEqual({ scheme: "wasd", action: "up" });
    expect(resolveKey("KeyA", "wasd")).toEqual({ scheme: "wasd", action: "left" });
    expect(resolveKey("KeyS", "wasd")).toEqual({ scheme: "wasd", action: "down" });
    expect(resolveKey("KeyD", "wasd")).toEqual({ scheme: "wasd", action: "right" });
    expect(resolveKey("KeyE", "wasd")).toEqual({ scheme: "wasd", action: "interact" });
    expect(resolveKey("Space", "wasd")).toEqual({ scheme: "wasd", action: "interact" });
    expect(resolveKey("ArrowUp", "wasd")).toBeNull();
    expect(resolveKey("Enter", "wasd")).toBeNull();
  });

  it("maps the Arrows cluster to arrows + Enter / NumpadEnter / Right Shift", () => {
    expect(resolveKey("ArrowUp", "arrows")).toEqual({ scheme: "arrows", action: "up" });
    expect(resolveKey("ArrowDown", "arrows")).toEqual({ scheme: "arrows", action: "down" });
    expect(resolveKey("ArrowLeft", "arrows")).toEqual({ scheme: "arrows", action: "left" });
    expect(resolveKey("ArrowRight", "arrows")).toEqual({ scheme: "arrows", action: "right" });
    expect(resolveKey("Enter", "arrows")).toEqual({ scheme: "arrows", action: "interact" });
    expect(resolveKey("NumpadEnter", "arrows")).toEqual({ scheme: "arrows", action: "interact" });
    expect(resolveKey("ShiftRight", "arrows")).toEqual({ scheme: "arrows", action: "interact" });
    expect(resolveKey("KeyW", "arrows")).toBeNull();
    expect(resolveKey("Space", "arrows")).toBeNull();
  });

  it("lets solo accept both keyboard clusters", () => {
    expect(resolveKey("ArrowUp", "solo")).toEqual({ scheme: "arrows", action: "up" });
    expect(resolveKey("KeyW", "solo")).toEqual({ scheme: "wasd", action: "up" });
    expect(resolveKey("Enter", "solo")).toEqual({ scheme: "arrows", action: "interact" });
    expect(resolveKey("Space", "solo")).toEqual({ scheme: "wasd", action: "interact" });
    expect(isGameKey("ShiftRight")).toBe(true);
    expect(isGameKey("KeyQ")).toBe(false);
  });

  it("ignores unrelated keys", () => {
    expect(resolveKey("KeyQ", "solo")).toBeNull();
    expect(resolveKey("Tab", "wasd")).toBeNull();
    expect(resolveKey("ShiftLeft", "arrows")).toBeNull();
  });

  it("builds normalized movement and held interact per keyboard seat", () => {
    const held = ["KeyW", "KeyD", "KeyE", "ArrowLeft", "ArrowDown", "Enter"];
    const wasd = keyboardControls(held, "wasd");
    expect(wasd).not.toBeNull();
    expect(wasd!.moveX).toBeCloseTo(Math.SQRT1_2, 5);
    expect(wasd!.moveY).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(wasd!.interact).toBe(true);

    // The same held keys give arrows their own independent seat.
    const arrows = keyboardControls(held, "arrows");
    expect(arrows!.moveX).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(arrows!.moveY).toBeCloseTo(Math.SQRT1_2, 5);
    expect(arrows!.interact).toBe(true);

    // Unpressed cluster returns null; "solo" unions both clusters.
    expect(keyboardControls(["KeyD"], "arrows")).toBeNull();
    const solo = keyboardControls(["KeyW", "ArrowRight"], "solo");
    expect(solo!.moveX).toBeCloseTo(Math.SQRT1_2, 5);
    expect(solo!.moveY).toBeCloseTo(-Math.SQRT1_2, 5);
  });

  it("opposite keys cancel out", () => {
    expect(keyboardControls(["KeyA", "KeyD"], "wasd")).toEqual({
      moveX: 0,
      moveY: 0,
      interact: false,
    });
  });
});

describe("control ids / labels", () => {
  it("labels every control source and its interact key", () => {
    expect(controlLabel("wasd")).toBe("WASD");
    expect(controlLabel("arrows")).toBe("Arrows");
    expect(controlLabel("pad0")).toBe("Gamepad 1");
    expect(controlLabel("pad3")).toBe("Gamepad 4");
    expect(controlLabel("touch")).toBe("Touch");
    expect(interactKeyLabel("wasd")).toBe("E");
    expect(interactKeyLabel("arrows")).toBe("Enter");
    expect(interactKeyLabel("pad2")).toBe("A");
    expect(interactKeyLabel("touch")).toBe("Use");
  });

  it("round-trips gamepad control ids", () => {
    expect(padControl(0)).toBe("pad0");
    expect(padControl(3)).toBe("pad3");
    expect(padControl(99)).toBe("pad5");
    expect(parsePadControl("pad2")).toBe(2);
    expect(parsePadControl("wasd")).toBeNull();
    expect(parsePadControl("touch")).toBeNull();
  });
});

describe("gamepad mapping", () => {
  it("reads left stick with a radial deadzone", () => {
    expect(readGamepad(pad(0, { axes: [0.1, -0.1] }))).toEqual({
      moveX: 0,
      moveY: 0,
      interact: false,
    });
    const pushed = readGamepad(pad(0, { axes: [1, 0] }));
    expect(pushed.moveX).toBe(1);
    expect(pushed.moveY).toBe(0);
    const diag = readGamepad(pad(0, { axes: [0.8, 0.8] }));
    expect(Math.hypot(diag.moveX, diag.moveY)).toBeCloseTo(1, 4);
  });

  it("maps D-pad (12 up, 13 down, 14 left, 15 right) and South (0) interact", () => {
    expect(readGamepad(pad(0, { pressed: [12] }))).toEqual({
      moveX: 0,
      moveY: -1,
      interact: false,
    });
    expect(readGamepad(pad(0, { pressed: [13] })).moveY).toBe(1);
    expect(readGamepad(pad(0, { pressed: [14] })).moveX).toBe(-1);
    expect(readGamepad(pad(0, { pressed: [15] })).moveX).toBe(1);
    expect(readGamepad(pad(0, { pressed: [0] })).interact).toBe(true);
    expect(readGamepad(pad(0, { pressed: [1, 2, 3] })).interact).toBe(false);
  });

  it("returns neutral controls for missing pads", () => {
    expect(readGamepad(null)).toEqual({ moveX: 0, moveY: 0, interact: false });
    expect(readGamepad(undefined)).toEqual({ moveX: 0, moveY: 0, interact: false });
    expect(readGamepad({ index: 0, connected: false })).toEqual({
      moveX: 0,
      moveY: 0,
      interact: false,
    });
  });

  it("binds gamepads by pad index, independent of penguin slot", () => {
    const pads = [null, pad(1, { pressed: [0] }), null, pad(3, { axes: [0, 1] })];
    expect(readPad(pads, 0)).toEqual({ moveX: 0, moveY: 0, interact: false });
    expect(readPad(pads, 1)?.interact).toBe(true);
    expect(readPad(pads, 3)?.moveY).toBe(1);
    // Falls back to scanning by pad.index when array positions are sparse.
    expect(readPad([pad(2, { axes: [1, 0] })], 2)?.moveX).toBe(1);
    // A disconnected pad yields neutral controls.
    expect(readPad([{ index: 0, connected: false }], 0)).toEqual({
      moveX: 0,
      moveY: 0,
      interact: false,
    });

    const controls = gamepadsToControls([null, pad(1, { pressed: [0] }), pad(2, { axes: [0, 1] })]);
    expect(Object.keys(controls).sort()).toEqual(["pad1", "pad2"]);
    expect(controls.pad1?.interact).toBe(true);
    expect(controls.pad2?.moveY).toBe(1);
  });
});

describe("combining control sources", () => {
  it("ORs interact and clamps the summed move vector to unit length", () => {
    const combined = combineControls([
      { moveX: 1, moveY: 0, interact: false },
      { moveX: 1, moveY: 0, interact: true },
      null,
    ]);
    expect(combined).toEqual({ moveX: 1, moveY: 0, interact: true });

    const up = combineControls([
      { moveX: 0, moveY: -1, interact: false },
      { moveX: 1, moveY: 0, interact: false },
    ]);
    expect(up.moveX).toBeCloseTo(Math.SQRT1_2, 4);
    expect(up.moveY).toBeCloseTo(-Math.SQRT1_2, 4);
  });

  it("is neutral when nothing is pressed", () => {
    expect(combineControls([null, { moveX: 0, moveY: 0, interact: false }])).toEqual({
      moveX: 0,
      moveY: 0,
      interact: false,
    });
  });
});

describe("touch USE latch (one-shot pulse + held state)", () => {
  it("turns a quick tap that starts and ends between sim ticks into exactly one interact sample", () => {
    const latch = createInteractLatch();
    // pointerdown + pointerup both happen before the next 30 Hz sample.
    pressInteractLatch(latch);
    releaseInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(true);
    expect(sampleInteractLatch(latch)).toBe(false);
    expect(sampleInteractLatch(latch)).toBe(false);
  });

  it("keeps reporting interact while held, then drops cleanly on release", () => {
    const latch = createInteractLatch();
    pressInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(true); // press tick
    expect(sampleInteractLatch(latch)).toBe(true); // still held
    expect(sampleInteractLatch(latch)).toBe(true);
    releaseInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(false);
    expect(sampleInteractLatch(latch)).toBe(false);
  });

  it("does not double-fire a press that spans a tick and is then released", () => {
    const latch = createInteractLatch();
    pressInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(true);
    releaseInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(false);
  });

  it("gives every tap of a rapid tap-tap sequence its own pulse", () => {
    const latch = createInteractLatch();
    pressInteractLatch(latch);
    releaseInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(true); // first tap
    expect(sampleInteractLatch(latch)).toBe(false);
    pressInteractLatch(latch);
    releaseInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(true); // second tap
    expect(sampleInteractLatch(latch)).toBe(false);
  });

  it("collapses two presses within one tick into a single pulse (no burst)", () => {
    const latch = createInteractLatch();
    pressInteractLatch(latch);
    releaseInteractLatch(latch);
    pressInteractLatch(latch);
    releaseInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(true);
    expect(sampleInteractLatch(latch)).toBe(false);
  });

  it("a release without a press (cancel/leave on an idle button) is harmless", () => {
    const latch = createInteractLatch();
    releaseInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(false);
    // A tap whose pointercancel arrives before the sample still fires once.
    pressInteractLatch(latch);
    releaseInteractLatch(latch); // pointercancel / pointerleave
    expect(sampleInteractLatch(latch)).toBe(true);
    expect(sampleInteractLatch(latch)).toBe(false);
  });

  it("reset clears both the held state and an unconsumed tap (pause / new run)", () => {
    const latch = createInteractLatch();
    pressInteractLatch(latch);
    resetInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(false);

    pressInteractLatch(latch);
    expect(sampleInteractLatch(latch)).toBe(true);
    resetInteractLatch(latch); // e.g. pause while holding
    expect(sampleInteractLatch(latch)).toBe(false);
  });

  it("latches through the same combineControls path as keyboard and gamepad input", () => {
    const latch = createInteractLatch();
    pressInteractLatch(latch);
    releaseInteractLatch(latch);
    const pulseTick = combineControls([
      { moveX: 1, moveY: 0, interact: false },
      { moveX: 0, moveY: 0, interact: sampleInteractLatch(latch) },
    ]);
    expect(pulseTick).toEqual({ moveX: 1, moveY: 0, interact: true });
    const nextTick = combineControls([
      { moveX: 1, moveY: 0, interact: false },
      { moveX: 0, moveY: 0, interact: sampleInteractLatch(latch) },
    ]);
    expect(nextTick).toEqual({ moveX: 1, moveY: 0, interact: false });
  });
});
