import { describe, expect, it } from "vite-plus/test";
import {
  combineControls,
  createInteractLatch,
  gamepadsToSlots,
  keyboardControls,
  pressInteractLatch,
  readGamepad,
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

describe("keyboard mapping", () => {
  it("maps P1 to WASD + E / Space", () => {
    expect(resolveKey("KeyW", 1)).toEqual({ player: 0, action: "up" });
    expect(resolveKey("KeyA", 1)).toEqual({ player: 0, action: "left" });
    expect(resolveKey("KeyS", 1)).toEqual({ player: 0, action: "down" });
    expect(resolveKey("KeyD", 1)).toEqual({ player: 0, action: "right" });
    expect(resolveKey("KeyE", 1)).toEqual({ player: 0, action: "interact" });
    expect(resolveKey("Space", 1)).toEqual({ player: 0, action: "interact" });
  });

  it("lets arrows + Enter drive P1 when solo", () => {
    expect(resolveKey("ArrowUp", 1)).toEqual({ player: 0, action: "up" });
    expect(resolveKey("ArrowDown", 1)).toEqual({ player: 0, action: "down" });
    expect(resolveKey("ArrowLeft", 1)).toEqual({ player: 0, action: "left" });
    expect(resolveKey("ArrowRight", 1)).toEqual({ player: 0, action: "right" });
    expect(resolveKey("Enter", 1)).toEqual({ player: 0, action: "interact" });
    expect(resolveKey("NumpadEnter", 1)).toEqual({ player: 0, action: "interact" });
    expect(resolveKey("ShiftRight", 1)).toEqual({ player: 0, action: "interact" });
  });

  it("hands arrows + Enter / ShiftRight to P2 when there are 2+ local penguins", () => {
    expect(resolveKey("ArrowUp", 2)).toEqual({ player: 1, action: "up" });
    expect(resolveKey("ArrowLeft", 3)).toEqual({ player: 1, action: "left" });
    expect(resolveKey("Enter", 2)).toEqual({ player: 1, action: "interact" });
    expect(resolveKey("NumpadEnter", 2)).toEqual({ player: 1, action: "interact" });
    expect(resolveKey("ShiftRight", 2)).toEqual({ player: 1, action: "interact" });
    // P1 keeps WASD + E / Space.
    expect(resolveKey("KeyW", 2)).toEqual({ player: 0, action: "up" });
    expect(resolveKey("KeyE", 2)).toEqual({ player: 0, action: "interact" });
  });

  it("ignores unrelated keys", () => {
    expect(resolveKey("KeyQ", 1)).toBeNull();
    expect(resolveKey("Tab", 1)).toBeNull();
    expect(resolveKey("ShiftLeft", 2)).toBeNull();
  });

  it("builds normalized keyboard movement and held interact per slot", () => {
    const held = ["KeyW", "KeyD", "KeyE"];
    const p1 = keyboardControls(held, 0, 1);
    expect(p1).not.toBeNull();
    expect(p1!.moveX).toBeCloseTo(Math.SQRT1_2, 5);
    expect(p1!.moveY).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(p1!.interact).toBe(true);
    expect(keyboardControls(held, 1, 1)).toBeNull();

    // With two players, arrows belong to P2.
    const duo = keyboardControls(["ArrowLeft", "ArrowDown", "Enter", "KeyD"], 1, 2);
    expect(duo!.moveX).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(duo!.moveY).toBeCloseTo(Math.SQRT1_2, 5);
    expect(duo!.interact).toBe(true);
    const p1Duo = keyboardControls(["ArrowLeft", "ArrowDown", "Enter", "KeyD"], 0, 2);
    expect(p1Duo).toEqual({ moveX: 1, moveY: 0, interact: false });
  });

  it("opposite keys cancel out", () => {
    expect(keyboardControls(["KeyA", "KeyD"], 0, 1)).toEqual({
      moveX: 0,
      moveY: 0,
      interact: false,
    });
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

  it("maps pad index to the same local penguin slot", () => {
    const slots = gamepadsToSlots([null, pad(1, { pressed: [0] }), null, pad(3, { axes: [0, 1] })]);
    expect(slots[0]).toBeUndefined();
    expect(slots[1]?.interact).toBe(true);
    expect(slots[2]).toBeUndefined();
    expect(slots[3]?.moveY).toBe(1);
    // Pads beyond the six-penguin cap are ignored.
    expect(gamepadsToSlots([pad(6, { pressed: [0] })])[6]).toBeUndefined();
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
