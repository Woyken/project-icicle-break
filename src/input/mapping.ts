/**
 * Pure input mapping helpers (keyboard + gamepad + touch → per-penguin controls).
 * DOM event wiring lives in inputManager.ts; everything here is unit-testable.
 *
 * Single-device seats are explicit, claimable control sources ("controls"):
 *   - "wasd"   WASD + E / Space
 *   - "arrows" Arrows + Enter / NumpadEnter / Right Shift
 *   - "padN"   gamepad with navigator index N (left stick / D-pad + South/A)
 *   - "touch"  virtual stick + USE button
 * A penguin's local slot (P1..P6 = join order) is independent of its control, so
 * P1 can be on a gamepad, arrows, WASD or touch. A solo penguin additionally gets
 * the other keyboard cluster + touch as a convenience fallback.
 */

export const MAX_LOCAL_PENGUINS = 6;
/** Number of gamepad join tiles offered in the lobby (standard browser max is 4). */
export const GAMEPAD_SEAT_COUNT = 4;
export const MAX_PAD_INDEX = 5;

export type MoveAction = "up" | "down" | "left" | "right";
export type ControlAction = MoveAction | "interact";
export type KeyboardControl = "wasd" | "arrows";
export type ControlId = KeyboardControl | `pad${number}` | "touch";
export type KeyScheme = KeyboardControl | "solo";

export const KEYBOARD_CONTROLS: readonly KeyboardControl[] = ["wasd", "arrows"];
export const DEFAULT_CONTROLS: readonly ControlId[] = [
  "wasd",
  "arrows",
  "pad0",
  "pad1",
  "pad2",
  "pad3",
];
/** Fallback preference order when adding a seat without an explicit control. */
export const CONTROL_PREFERENCE: readonly ControlId[] = [
  "wasd",
  "arrows",
  "pad0",
  "pad1",
  "pad2",
  "pad3",
];

export function padControl(index: number): ControlId {
  return `pad${Math.max(0, Math.min(MAX_PAD_INDEX, Math.trunc(index)))}` as ControlId;
}

/** Returns the gamepad index for a "padN" control, else null. */
export function parsePadControl(control: ControlId): number | null {
  if (!control.startsWith("pad")) return null;
  const n = Number(control.slice(3));
  return Number.isInteger(n) && n >= 0 && n <= MAX_PAD_INDEX ? n : null;
}

export function isKeyboardControl(control: ControlId): control is KeyboardControl {
  return control === "wasd" || control === "arrows";
}

export function isValidControlId(value: unknown): value is ControlId {
  if (typeof value !== "string") return false;
  if (value === "wasd" || value === "arrows" || value === "touch") return true;
  return /^pad[0-5]$/.test(value);
}

/** Legacy index → control defaults (P1 WASD, P2 Arrows, P3+ pads 1..4). */
export function defaultControlForIndex(index: number): ControlId {
  return DEFAULT_CONTROLS[Math.max(0, index) % DEFAULT_CONTROLS.length]!;
}

/** Human label ("WASD", "Arrows", "Gamepad 2", "Touch"). */
export function controlLabel(control: ControlId): string {
  const pad = parsePadControl(control);
  if (pad !== null) return `Gamepad ${pad + 1}`;
  if (control === "wasd") return "WASD";
  if (control === "arrows") return "Arrows";
  return "Touch";
}

/** Compact interaction keycap for a control ("E", "Enter", "A", "Use"). */
export function interactKeyLabel(control: ControlId): string {
  if (parsePadControl(control) !== null) return "A";
  if (control === "wasd") return "E";
  if (control === "arrows") return "Enter";
  return "Use";
}

export interface KeyBinding {
  /** Which keyboard cluster the key belongs to. */
  scheme: KeyboardControl;
  action: ControlAction;
}

/** Resolves a KeyboardEvent.code against a keyboard cluster (or "solo" = both clusters). */
export function resolveKey(code: string, scheme: KeyScheme): KeyBinding | null {
  const wasd = scheme === "wasd" || scheme === "solo";
  const arrows = scheme === "arrows" || scheme === "solo";
  if (wasd) {
    switch (code) {
      case "KeyW":
        return { scheme: "wasd", action: "up" };
      case "KeyS":
        return { scheme: "wasd", action: "down" };
      case "KeyA":
        return { scheme: "wasd", action: "left" };
      case "KeyD":
        return { scheme: "wasd", action: "right" };
      case "KeyE":
      case "Space":
        return { scheme: "wasd", action: "interact" };
    }
  }
  if (arrows) {
    switch (code) {
      case "ArrowUp":
        return { scheme: "arrows", action: "up" };
      case "ArrowDown":
        return { scheme: "arrows", action: "down" };
      case "ArrowLeft":
        return { scheme: "arrows", action: "left" };
      case "ArrowRight":
        return { scheme: "arrows", action: "right" };
      case "Enter":
      case "NumpadEnter":
      case "ShiftRight":
        return { scheme: "arrows", action: "interact" };
    }
  }
  return null;
}

/** True when the code is any gameplay key (used to decide preventDefault). */
export function isGameKey(code: string): boolean {
  return resolveKey(code, "solo") !== null;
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

/** Keyboard-only controls for one seat given the set of currently held codes. */
export function keyboardControls(
  heldCodes: Iterable<string>,
  scheme: KeyScheme,
): ControlState | null {
  let up = false;
  let down = false;
  let left = false;
  let right = false;
  let interact = false;
  let matched = false;
  for (const code of heldCodes) {
    const binding = resolveKey(code, scheme);
    if (!binding) continue;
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

/**
 * Reads the gamepad bound to `padIndex` from a navigator.getGamepads()-like list.
 * Returns neutral controls when that pad is missing/disconnected.
 */
export function readPad(
  pads: readonly (GamepadLike | null | undefined)[],
  padIndex: number,
): ControlState {
  if (!Number.isFinite(padIndex) || padIndex < 0 || padIndex > MAX_PAD_INDEX) return emptyControl();
  const direct = pads[padIndex];
  if (direct && direct.connected !== false && direct.index === padIndex) return readGamepad(direct);
  for (const gp of pads) {
    if (gp && gp.connected !== false && gp.index === padIndex) return readGamepad(gp);
  }
  return emptyControl();
}

/** Maps a list of connected gamepads to controls keyed by pad index ("padN"). */
export function gamepadsToControls(
  pads: readonly (GamepadLike | null | undefined)[],
): Record<string, ControlState> {
  const out: Record<string, ControlState> = {};
  for (const gp of pads) {
    if (!gp || gp.connected === false) continue;
    if (!Number.isInteger(gp.index) || gp.index < 0 || gp.index > MAX_PAD_INDEX) continue;
    out[padControl(gp.index)] = readGamepad(gp);
  }
  return out;
}
