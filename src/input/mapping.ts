/**
 * Pure input mapping helpers (keyboard + gamepad → per-penguin controls).
 * DOM event wiring lives in inputManager.ts; everything here is unit-testable.
 *
 * Local slot 0 = P1, slot 1 = P2, slots 2..5 = gamepads 2..5.
 *   P1: WASD + E / Space.
 *   Solo (1 local penguin): arrows also move P1 and Enter / NumpadEnter / ShiftRight interact.
 *   P2+ (2+ local penguins): arrows move P2, Enter / NumpadEnter / ShiftRight interact.
 *   Gamepads: pad index → local slot index; left stick / D-pad + South (button 0).
 */

export const MAX_LOCAL_PENGUINS = 6;

export type MoveAction = "up" | "down" | "left" | "right";
export type ControlAction = MoveAction | "interact";

export interface KeyBinding {
  /** 0-based local penguin slot. */
  player: number;
  action: ControlAction;
}

export interface ControlState {
  moveX: number;
  moveY: number;
  interact: boolean;
}

export const PAUSE_KEYS: ReadonlySet<string> = new Set(["Escape", "KeyP"]);
export const GAMEPAD_DEADZONE = 0.25;
export const GAMEPAD_BUTTON_SOUTH = 0;
export const GAMEPAD_BUTTON_START = 9;
const GAMEPAD_DPAD_UP = 12;
const GAMEPAD_DPAD_DOWN = 13;
const GAMEPAD_DPAD_LEFT = 14;
const GAMEPAD_DPAD_RIGHT = 15;

export function emptyControl(): ControlState {
  return { moveX: 0, moveY: 0, interact: false };
}

/** Resolves a KeyboardEvent.code to a local penguin slot + action for the current party size. */
export function resolveKey(code: string, localCount: number): KeyBinding | null {
  const duo = localCount >= 2;
  switch (code) {
    case "KeyW":
      return { player: 0, action: "up" };
    case "KeyS":
      return { player: 0, action: "down" };
    case "KeyA":
      return { player: 0, action: "left" };
    case "KeyD":
      return { player: 0, action: "right" };
    case "KeyE":
    case "Space":
      return { player: 0, action: "interact" };
    case "ArrowUp":
      return { player: duo ? 1 : 0, action: "up" };
    case "ArrowDown":
      return { player: duo ? 1 : 0, action: "down" };
    case "ArrowLeft":
      return { player: duo ? 1 : 0, action: "left" };
    case "ArrowRight":
      return { player: duo ? 1 : 0, action: "right" };
    case "Enter":
    case "NumpadEnter":
    case "ShiftRight":
      return { player: duo ? 1 : 0, action: "interact" };
    default:
      return null;
  }
}

/** True when the code is any gameplay key (used to decide preventDefault). */
export function isGameKey(code: string): boolean {
  return resolveKey(code, 2) !== null;
}

function clampStick(x: number, y: number): { moveX: number; moveY: number } {
  const length = Math.hypot(x, y);
  if (!Number.isFinite(length) || length === 0) return { moveX: 0, moveY: 0 };
  if (length <= 1) return { moveX: x, moveY: y };
  return { moveX: x / length, moveY: y / length };
}

function round4(value: number): number {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Keyboard-only controls for one local slot given the set of currently held codes. */
export function keyboardControls(
  heldCodes: Iterable<string>,
  playerIndex: number,
  localCount: number,
): ControlState | null {
  let up = false;
  let down = false;
  let left = false;
  let right = false;
  let interact = false;
  let matched = false;
  for (const code of heldCodes) {
    const binding = resolveKey(code, localCount);
    if (!binding || binding.player !== playerIndex) continue;
    matched = true;
    switch (binding.action) {
      case "up":
        up = true;
        break;
      case "down":
        down = true;
        break;
      case "left":
        left = true;
        break;
      case "right":
        right = true;
        break;
      case "interact":
        interact = true;
        break;
    }
  }
  if (!matched) return null;
  const x = (right ? 1 : 0) - (left ? 1 : 0);
  const y = (down ? 1 : 0) - (up ? 1 : 0);
  const length = Math.hypot(x, y);
  return {
    moveX: length > 1 ? x / length : x,
    moveY: length > 1 ? y / length : y,
    interact,
  };
}

/** Minimal structural view of a standard-mapping gamepad (for tests and DOM polling). */
export interface GamepadLike {
  index: number;
  connected?: boolean;
  axes?: readonly number[];
  buttons?: readonly { pressed?: boolean; value?: number }[];
}

function buttonValue(gp: GamepadLike, index: number): number {
  const button = gp.buttons?.[index];
  if (!button) return 0;
  if (button.pressed) return 1;
  const value = button.value ?? 0;
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/** Left stick + D-pad + South button → screen-relative movement + interact (held). */
export function readGamepad(gp: GamepadLike | null | undefined): ControlState {
  if (!gp || gp.connected === false) return emptyControl();
  let x = gp.axes?.[0] ?? 0;
  let y = gp.axes?.[1] ?? 0;
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(y)) y = 0;
  if (Math.hypot(x, y) < GAMEPAD_DEADZONE) {
    x = 0;
    y = 0;
  }
  x += buttonValue(gp, GAMEPAD_DPAD_RIGHT) - buttonValue(gp, GAMEPAD_DPAD_LEFT);
  y += buttonValue(gp, GAMEPAD_DPAD_DOWN) - buttonValue(gp, GAMEPAD_DPAD_UP);
  const stick = clampStick(x, y);
  return {
    moveX: round4(stick.moveX),
    moveY: round4(stick.moveY),
    interact: buttonValue(gp, GAMEPAD_BUTTON_SOUTH) > 0.5,
  };
}

/** Union of several control sources (keyboard, gamepad, touch) with a unit-length move vector. */
export function combineControls(parts: readonly (ControlState | null | undefined)[]): ControlState {
  let x = 0;
  let y = 0;
  let interact = false;
  for (const part of parts) {
    if (!part) continue;
    if (Number.isFinite(part.moveX)) x += part.moveX;
    if (Number.isFinite(part.moveY)) y += part.moveY;
    if (part.interact) interact = true;
  }
  const stick = clampStick(x, y);
  return { moveX: round4(stick.moveX), moveY: round4(stick.moveY), interact };
}

// ---------------------------------------------------------------------------
// Touch interact latch (one-shot pulse + held state)
// ---------------------------------------------------------------------------

/**
 * State for the touch USE button. A tap shorter than one 30 Hz sim tick must
 * still fire exactly once, so pointerdown queues a pulse that the next sample
 * consumes; holding keeps reporting interact = true until release.
 */
export interface InteractLatch {
  /** Pointer is physically down on the Use button right now. */
  held: boolean;
  /** A press happened since the previous sample (one-shot). */
  queued: boolean;
}

export function createInteractLatch(): InteractLatch {
  return { held: false, queued: false };
}

/** pointerdown: physically held + queue a one-shot pulse. */
export function pressInteractLatch(latch: InteractLatch): void {
  latch.held = true;
  latch.queued = true;
}

/** pointerup / pointercancel / pointerleave: stop holding; a still-queued tap survives for one sample. */
export function releaseInteractLatch(latch: InteractLatch): void {
  latch.held = false;
}

/** Hard reset (pause / detach / modal): forget both the held state and any pending tap. */
export function resetInteractLatch(latch: InteractLatch): void {
  latch.held = false;
  latch.queued = false;
}

/**
 * sample(): returns interact for this tick and consumes the queued pulse.
 * - quick tap between ticks → one sample with interact = true
 * - press & hold → interact = true on every sample until released
 * - release (or cancel) → next sample is false, so the sim's edge detector sees a clean release
 */
export function sampleInteractLatch(latch: InteractLatch): boolean {
  const value = latch.held || latch.queued;
  latch.queued = false;
  return value;
}

/** Maps a list of connected gamepads to local slot controls keyed by pad index. */
export function gamepadsToSlots(
  pads: readonly (GamepadLike | null | undefined)[],
): (ControlState | null)[] {
  const slots: (ControlState | null)[] = [];
  for (const gp of pads) {
    if (!gp || gp.connected === false) continue;
    if (gp.index < 0 || gp.index >= MAX_LOCAL_PENGUINS) continue;
    slots[gp.index] = readGamepad(gp);
  }
  return slots;
}
