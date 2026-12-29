/**
 * Pure formatting / text helpers shared by the app shell and HUD.
 * No DOM, no Solid, no renderer imports — unit-tested in format.test.ts.
 */

import {
  controlLabel,
  defaultControlForIndex,
  interactKeyLabel,
  type ControlId,
} from "../input/mapping";
import { SET_BONUS_NAMES, SET_BONUS_TEXT, SLOT_LABELS, comparePickup } from "../sim/items";
import type { Equipment, ItemComparison, ItemId, ItemSet } from "../sim/types";

export const DEFAULT_NAME = "Pip";
export const NAME_MAX_LENGTH = 14;

/** Live name-input cleaning: strips control chars, collapses whitespace, caps length. */
export function cleanNameInput(raw: string): string {
  const flattened = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/ {2,}/g, " ");
  return Array.from(flattened).slice(0, NAME_MAX_LENGTH).join("");
}

/** Committed name: cleaned, trimmed, and falling back to a default when blank. */
export function finalizeName(raw: string, fallback: string = DEFAULT_NAME): string {
  const cleaned = cleanNameInput(raw).trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

/** "mm:ss" run time (floored to whole seconds). */
export function formatRunTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds + 1e-6) : 0;
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** Countdown display seconds: never shows "0" while the timer is still running. */
export function formatCountdown(seconds: number): number {
  if (!Number.isFinite(seconds)) return 1;
  return Math.max(1, Math.ceil(seconds - 1e-9));
}

/** Bonus description without the "2 pieces: " prefix. */
export function setBonusText(set: ItemSet): string {
  return SET_BONUS_TEXT[set].replace(/^2 pieces:\s*/, "");
}

/** Upper-cases the first character (bonus descriptions start with a verb). */
export function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface SetInfoLine {
  kind: "complete" | "break";
  title: string;
  text: string;
}

/** Set-completion / set-breaking lines for a pickup comparison. */
export function setInfoLines(comparison: ItemComparison): SetInfoLine[] {
  const lines: SetInfoLine[] = [];
  if (comparison.completesSet) {
    lines.push({
      kind: "complete",
      title: `Completes ${SET_BONUS_NAMES[comparison.completesSet]} set!`,
      text: `${capitalizeFirst(setBonusText(comparison.completesSet))}.`,
    });
  }
  if (comparison.breaksSet) {
    lines.push({
      kind: "break",
      title: `Breaks ${SET_BONUS_NAMES[comparison.breaksSet]} set`,
      text: "— its 2-piece bonus is lost.",
    });
  }
  return lines;
}

/** "New — fills empty Head slot" or "Swap: replaces Warm Scarf". */
export function comparisonText(comparison: ItemComparison): string {
  if (comparison.slotEmpty || !comparison.replaces) {
    return `New — fills empty ${SLOT_LABELS[comparison.item.slot]} slot`;
  }
  return `Swap: replaces ${comparison.replaces.name}`;
}

/** Convenience: comparison text for equipping `itemId` with `equipment`. */
export function pickupComparisonText(equipment: Equipment, itemId: ItemId): string {
  return comparisonText(comparePickup(equipment, itemId));
}

/** Keycap shown for the touch USE button (phones / tablets). */
export const TOUCH_INTERACT_LABEL = "Use";

/**
 * Prompt keycap for a seat. Pass the seat's ControlId for explicit seats
 * (WASD → E, Arrows → Enter, gamepad → A, Touch → Use). Passing a numeric slot
 * keeps the legacy index-based hint (P1 is touch-aware on touch devices).
 */
export function promptKeyFor(control: ControlId, touch?: boolean): string;
export function promptKeyFor(localIndex: number, touch?: boolean): string;
export function promptKeyFor(controlOrIndex: ControlId | number, touch = false): string {
  if (typeof controlOrIndex === "number") {
    if (controlOrIndex === 0) return touch ? TOUCH_INTERACT_LABEL : "E";
    if (controlOrIndex === 1) return "Enter";
    return "A";
  }
  return interactKeyLabel(controlOrIndex);
}

/** Human hint for the control bound to a seat (accepts a ControlId or legacy slot index). */
export function controlHintFor(control: ControlId, touch?: boolean): string;
export function controlHintFor(localIndex: number, touch?: boolean): string;
export function controlHintFor(controlOrIndex: ControlId | number, touch = false): string {
  const control: ControlId =
    typeof controlOrIndex === "number"
      ? controlOrIndex === 0 && touch
        ? "touch"
        : defaultControlForIndex(controlOrIndex)
      : controlOrIndex;
  switch (control) {
    case "wasd":
      return "WASD to move · E or Space to interact";
    case "arrows":
      return "Arrow keys to move · Enter to interact";
    case "touch":
      return "Left stick to move · USE to interact";
    default: {
      const label = controlLabel(control);
      return `${label} · left stick / D-pad · A to interact`;
    }
  }
}

/** Short tag ("P1", "P2", …) for a local penguin slot. */
export function playerTag(localIndex: number): string {
  return `P${localIndex + 1}`;
}
