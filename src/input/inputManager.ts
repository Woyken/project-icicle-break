/**
 * DOM input manager for the local party (up to 6 penguins).
 *
 * Each local penguin seat has an explicit control assigned in the lobby
 * (WASD, Arrows, a gamepad, or touch), so P1 can be on any of them.
 *   - window keydown/keyup (both keyboard clusters, Esc/P pause)
 *   - polled gamepads, read by the seat's pad index
 *   - touch stick / interact fed by TouchControls (touch seat)
 * A solo penguin also accepts the other keyboard cluster + touch as a fallback.
 * Produces a fresh Record<penguinId, PlayerInput> on every sim tick sample.
 */

import type { PlayerInput } from "../sim/types";
import {
  combineControls,
  createInteractLatch,
  defaultControlForIndex,
  emptyControl,
  isKeyboardControl,
  keyboardControls,
  PAUSE_KEYS,
  parsePadControl,
  pressInteractLatch,
  readPad,
  releaseInteractLatch,
  resetInteractLatch,
  resolveKey,
  sampleInteractLatch,
  type ControlId,
  type ControlState,
  type GamepadLike,
  type InteractLatch,
  type KeyScheme,
} from "./mapping";

export interface InputManagerOptions {
  /** Live local penguin ids (1..n). Slot i maps to ids[i]. */
  getLocalIds: () => readonly number[];
  /** Control bound to each local slot, aligned with getLocalIds(). */
  getControls: () => readonly ControlId[];
  /** Gameplay input is only sampled while true (in game, not paused, not on results). */
  isActive: () => boolean;
  /** Esc / P pressed in game. */
  onPause?: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

export class InputManager {
  private readonly opts: InputManagerOptions;
  private readonly held = new Set<string>();
  private attached = false;
  private touch: ControlState = emptyControl();
  /** Touch USE press latch: quick taps queue a one-shot pulse for the next sampled tick. */
  private readonly interactLatch: InteractLatch = createInteractLatch();
  private seq = 0;

  constructor(opts: InputManagerOptions) {
    this.opts = opts;
  }

  attach(): void {
    if (this.attached || typeof window === "undefined") return;
    this.attached = true;
    window.addEventListener("keydown", this.onKeyDown, { passive: false });
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.held.clear();
    this.resetTouch();
  }

  /** Clears held keyboard keys (e.g. window lost focus). */
  clearKeys(): void {
    this.held.clear();
  }

  /** Live held-key count (diagnostics / tests). */
  get heldCount(): number {
    return this.held.size;
  }

  // ---------------------------------------------------------------- touch
  setTouchAxis(x: number, y: number): void {
    const cx = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
    const cy = Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0;
    this.touch = { moveX: cx, moveY: cy, interact: this.touch.interact };
  }

  /**
   * Touch USE button level: true on pointerdown, false on pointerup/cancel/leave.
   * A press is latched as a one-shot pulse so even a sub-frame tap triggers
   * exactly one sampled tick with interact = true; holding stays true until release.
   */
  setTouchInteract(down: boolean): void {
    if (down === true) pressInteractLatch(this.interactLatch);
    else releaseInteractLatch(this.interactLatch);
  }

  /** Clears the stick, the held USE state and any unconsumed tap pulse (pause / detach). */
  resetTouch(): void {
    this.touch = emptyControl();
    resetInteractLatch(this.interactLatch);
  }

  // --------------------------------------------------------------- sample
  /**
   * Samples all local penguins: one PlayerInput per local penguin id, with a
   * per-sample sequence number (held interact stays true while the key is down;
   * the sim edge-detects presses itself).
   */
  sample(): Record<number, PlayerInput> {
    const ids = this.opts.getLocalIds();
    const localCount = Math.max(0, Math.min(6, ids.length));
    const controls = this.opts.getControls();
    const active = this.opts.isActive();
    const pads = active ? this.readPads() : [];
    // Consume the touch USE pulse once per sample (only while gameplay input is live).
    const touchInteract = active ? sampleInteractLatch(this.interactLatch) : false;
    const touchPart: ControlState = {
      moveX: this.touch.moveX,
      moveY: this.touch.moveY,
      interact: touchInteract,
    };
    const out: Record<number, PlayerInput> = {};
    this.seq = (this.seq + 1) & 0xffff;
    const solo = localCount === 1;
    for (let i = 0; i < localCount; i++) {
      const id = ids[i];
      if (id === undefined) continue;
      const control = controls[i] ?? defaultControlForIndex(i);
      let controlsState = emptyControl();
      if (active) {
        const parts: (ControlState | null)[] = [];
        // Solo convenience: both keyboard clusters drive the only penguin.
        const keyboardScheme: KeyScheme | null = solo
          ? "solo"
          : isKeyboardControl(control)
            ? control
            : null;
        if (keyboardScheme) parts.push(keyboardControls(this.held, keyboardScheme));
        const padIndex = parsePadControl(control);
        if (padIndex !== null) parts.push(readPad(pads, padIndex));
        // Touch drives the touch seat; also the only local penguin (solo devices).
        if (control === "touch" || (solo && i === 0)) parts.push(touchPart);
        controlsState = combineControls(parts);
      }
      out[id] = {
        seq: this.seq,
        moveX: controlsState.moveX,
        moveY: controlsState.moveY,
        interact: controlsState.interact,
      };
    }
    return out;
  }

  private readPads(): (GamepadLike | null | undefined)[] {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return [];
    try {
      return (navigator.getGamepads() ?? []) as unknown as (GamepadLike | null | undefined)[];
    } catch {
      return [];
    }
  }

  // ------------------------------------------------------------- listeners
  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const code = event.code;
    if (PAUSE_KEYS.has(code)) {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      if (!event.repeat) this.opts.onPause?.();
      return;
    }
    if (!resolveKey(code, "solo")) return;
    // Game keys never scroll the page or activate stray focused buttons.
    event.preventDefault();
    if (event.repeat) return;
    if (!this.opts.isActive()) return;
    this.held.add(code);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (this.held.delete(event.code)) {
      // Swallow the matching default (e.g. Space activating a button) while playing.
      if (this.opts.isActive()) event.preventDefault();
    }
  };

  private onBlur = (): void => {
    this.clearKeys();
  };

  private onVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") this.clearKeys();
  };
}
