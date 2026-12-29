/**
 * App-level navigation + party state for the single-device M1/M2 shell.
 * Screens: landing → lobby → game → (results overlay) → lobby.
 *
 * Single-device seats are claimable controls (WASD / Arrows / gamepad / touch):
 * players join the lobby by clicking a free control tile (or pressing A on a
 * gamepad), so the first penguin can be on any control — not always WASD.
 */

import { createSignal, createStore } from "solid-js";
import {
  CONTROL_PREFERENCE,
  DEFAULT_CONTROLS,
  GAMEPAD_SEAT_COUNT,
  isValidControlId,
  padControl,
  type ControlId,
} from "../input/mapping";
import { cleanNameInput, DEFAULT_NAME, finalizeName } from "./format";
import { touchMode } from "./inputMode";
import { loadStoredName, saveStoredName } from "./storage";

export type Screen = "landing" | "lobby" | "game";

export interface PartyMember {
  name: string;
  colorIndex: number;
  /** Control source bound to this penguin's local input slot. */
  control: ControlId;
}

export const MAX_PARTY = 6;

/** Cute default names for extra local penguins (P2..P6). */
export const EXTRA_NAMES = ["Pebble", "Waddle", "Frosty", "Sprout", "Mochi"] as const;

export function defaultMemberName(index: number): string {
  if (index <= 0) return DEFAULT_NAME;
  return EXTRA_NAMES[index - 1] ?? `Penguin ${index + 1}`;
}

const initialName = loadStoredName();

const [screen, setScreenSignal] = createSignal<Screen>("landing");
const [playerName, setPlayerNameSignal] = createSignal(initialName);
// A fresh visit starts with an empty party: the lobby asks which control to join with.
const [party, setPartyStore] = createStore<PartyMember[]>([]);

export { playerName, party, screen };

export function setScreen(next: Screen): void {
  setScreenSignal(next);
}

function sanitizeFallback(raw: string): string {
  return finalizeName(raw, DEFAULT_NAME);
}

/** Live edit of P1's name (raw draft, may be empty while typing). */
export function updatePlayerName(raw: string): string {
  const cleaned = cleanNameInput(raw);
  setPlayerNameSignal(cleaned);
  setPartyStore((list) => {
    if (list[0]) list[0].name = cleaned;
  });
  return cleaned;
}

/** Commit P1's name: trim, fall back to "Pip", persist to localStorage. */
export function commitPlayerName(): string {
  const committed = finalizeName(playerName(), DEFAULT_NAME);
  setPlayerNameSignal(committed);
  setPartyStore((list) => {
    if (list[0]) list[0].name = committed;
  });
  saveStoredName(committed);
  return committed;
}

/** Live edit of any party member's name (index 0 keeps the landing name in sync). */
export function renamePartyMember(index: number, raw: string): string {
  const cleaned = cleanNameInput(raw);
  if (index < 0 || index >= party.length) return "";
  if (index === 0) {
    setPlayerNameSignal(cleaned);
  }
  setPartyStore((list) => {
    if (list[index]) list[index].name = cleaned;
  });
  return cleaned;
}

/** Commit a party member's name on blur/start (fills blanks with a default). */
export function commitPartyMemberName(index: number): string {
  if (index < 0 || index >= party.length) return "";
  const fallbacks = Array.from({ length: party.length }, (_, i) => defaultMemberName(i));
  const committed = finalizeName(party[index]?.name ?? "", fallbacks[index] ?? DEFAULT_NAME);
  if (index === 0) {
    setPlayerNameSignal(committed);
    saveStoredName(committed);
  }
  setPartyStore((list) => {
    if (list[index]) list[index].name = committed;
  });
  return committed;
}

// ---------------------------------------------------------------------------
// Control seats
// ---------------------------------------------------------------------------

/** Gamepad tiles rendered in the lobby (1..4). */
export function gamepadControls(): ControlId[] {
  return Array.from({ length: GAMEPAD_SEAT_COUNT }, (_, i) => padControl(i));
}

/** True when some local penguin is already bound to this control. */
export function isControlTaken(control: ControlId): boolean {
  return party.some((member) => member.control === control);
}

/** Local slot + name currently holding a control, or null when it is free. */
export function controlOwner(control: ControlId): { index: number; name: string } | null {
  const index = party.findIndex((member) => member.control === control);
  if (index < 0) return null;
  return { index, name: party[index]!.name.trim() || defaultMemberName(index) };
}

/** First connected gamepad index reported by the browser (0..3), or null. */
function firstConnectedPad(): number | null {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return null;
  try {
    const pads = navigator.getGamepads() ?? [];
    for (let i = 0; i < GAMEPAD_SEAT_COUNT; i++) {
      const pad = pads[i];
      if (pad && pad.connected !== false)
        return pad.index >= 0 && pad.index < GAMEPAD_SEAT_COUNT ? pad.index : i;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Control suggested for the next seat: first connected gamepad, else touch on
 * touch-first devices, else WASD. Used only as the highlighted default tile and
 * for automatic online seats.
 */
export function preferredLocalControl(): ControlId {
  const pad = firstConnectedPad();
  if (pad !== null) return padControl(pad);
  return touchMode() ? "touch" : "wasd";
}

/** First control from the preference list that is not taken (null when full). */
export function nextFreeControl(): ControlId | null {
  for (const control of CONTROL_PREFERENCE) {
    if (!isControlTaken(control)) return control;
  }
  return null;
}

/** Builds the next party member for a free control without mutating the store. */
function buildMemberFor(control: ControlId): PartyMember | null {
  if (!isValidControlId(control)) return null;
  if (party.length >= MAX_PARTY || isControlTaken(control)) return null;
  const index = party.length;
  let name: string;
  if (index === 0) {
    name = sanitizeFallback(playerName());
    setPlayerNameSignal(name);
    saveStoredName(name);
  } else {
    const used = new Set(party.map((member) => member.name.trim().toLowerCase()));
    name = defaultMemberName(index);
    if (used.has(name.toLowerCase())) {
      const free = EXTRA_NAMES.find((candidate) => !used.has(candidate.toLowerCase()));
      name = free ?? `Penguin ${index + 1}`;
    }
  }
  return { name, colorIndex: index, control };
}

/**
 * Joins the party using `control`. The first penguin gets the landing name
 * (already committed by Play/Create/Join); later penguins get cute defaults.
 * Returns false when the party is full, the control is invalid or already taken.
 */
export function joinWithControl(control: ControlId): boolean {
  const member = buildMemberFor(control);
  if (!member) return false;
  setPartyStore((list) => {
    list.push({ ...member });
  });
  return true;
}

/** Adds the next local penguin on the first free control (legacy/helper path). */
export function addLocalPenguin(control?: ControlId): boolean {
  const target = control ?? nextFreeControl();
  if (!target) return false;
  return joinWithControl(target);
}

/**
 * Ensures the party has at least one penguin (needed before opening an online
 * room). Returns the newly seated member (the store update is batched, so
 * callers that need the party synchronously in this tick use the return value).
 */
export function ensureLocalSeat(control?: ControlId): PartyMember | null {
  if (party.length > 0) return null;
  const preferred = control ?? preferredLocalControl();
  const target = isControlTaken(preferred) ? nextFreeControl() : preferred;
  if (!target) return null;
  const member = buildMemberFor(target);
  if (!member) return null;
  setPartyStore((list) => {
    list.push({ ...member });
  });
  return member;
}

/** Removes a local penguin; its control becomes free for someone else. */
export function removeLocalPenguin(index: number): boolean {
  if (index < 0 || index >= party.length) return false;
  setPartyStore((list) => {
    list.splice(index, 1);
    list.forEach((member, i) => {
      member.colorIndex = i;
    });
  });
  if (index === 0 && party.length > 0) {
    const nextName = sanitizeFallback(party[0]!.name);
    setPlayerNameSignal(nextName);
  }
  return true;
}

/** Control bound to each local slot, in party order (for the InputManager). */
export function localControls(): ControlId[] {
  return party.map((member) => member.control);
}

/** Finalized party snapshot for starting a run (blanks filled, max 6 members). */
export function partyForRun(): PartyMember[] {
  return party.slice(0, MAX_PARTY).map((member, index) => ({
    name: finalizeName(member.name, defaultMemberName(index)),
    colorIndex: index,
    control: member.control,
  }));
}

/**
 * Replaces the whole party (debug.startRun with explicit players, online resume).
 * Controls default to the classic order (WASD, Arrows, pads 1..4) unless given.
 */
export function replaceParty(
  players: readonly { name?: string; colorIndex?: number; control?: string }[],
): PartyMember[] {
  const next: PartyMember[] = [];
  const used = new Set<ControlId>();
  for (let i = 0; i < Math.min(players.length, MAX_PARTY); i++) {
    const raw = players[i];
    let control: ControlId | null =
      raw?.control && isValidControlId(raw.control) ? raw.control : null;
    if (control && used.has(control)) control = null;
    if (!control) {
      // Touch-first solo parties default P1 to the touch seat; otherwise classic order.
      const preferred =
        i === 0 && touchMode() ? ("touch" as ControlId) : (DEFAULT_CONTROLS[i] ?? null);
      control =
        preferred && !used.has(preferred)
          ? preferred
          : (CONTROL_PREFERENCE.find((candidate) => !used.has(candidate)) ??
            (touchMode() && !used.has("touch") ? "touch" : null));
    }
    if (!control) break;
    used.add(control);
    next.push({
      name: finalizeName(raw?.name ?? "", defaultMemberName(i)),
      colorIndex: typeof raw?.colorIndex === "number" ? raw.colorIndex : i,
      control,
    });
  }
  if (next.length === 0) {
    next.push({ name: DEFAULT_NAME, colorIndex: 0, control: "wasd" });
  }
  // Mutate leaves in place so existing <For> rows (and focused inputs) survive the swap.
  setPartyStore((list) => {
    if (list.length > next.length) list.splice(next.length);
    next.forEach((member, i) => {
      const existing = list[i];
      if (existing) {
        existing.name = member.name;
        existing.colorIndex = member.colorIndex;
        existing.control = member.control;
      } else {
        list.push({ name: member.name, colorIndex: member.colorIndex, control: member.control });
      }
    });
  });
  setPlayerNameSignal(next[0]!.name);
  saveStoredName(next[0]!.name);
  return next;
}
