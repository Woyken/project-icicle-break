/**
 * App-level navigation + party state for the single-device M1/M2 shell.
 * Screens: landing → lobby → game → (results overlay) → lobby.
 */

import { createSignal, createStore } from "solid-js";
import { cleanNameInput, DEFAULT_NAME, finalizeName } from "./format";
import { loadStoredName, saveStoredName } from "./storage";

export type Screen = "landing" | "lobby" | "game";

export interface PartyMember {
  name: string;
  colorIndex: number;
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
const [party, setPartyStore] = createStore<PartyMember[]>([{ name: initialName, colorIndex: 0 }]);

export { playerName, party, screen };

export function setScreen(next: Screen): void {
  setScreenSignal(next);
}

/** Live edit of P1's name (raw draft, may be empty while typing). */
export function updatePlayerName(raw: string): string {
  const cleaned = cleanNameInput(raw);
  setPlayerNameSignal(cleaned);
  setPartyStore((list) => {
    list[0].name = cleaned;
  });
  return cleaned;
}

/** Commit P1's name: trim, fall back to "Pip", persist to localStorage. */
export function commitPlayerName(): string {
  const committed = finalizeName(playerName(), DEFAULT_NAME);
  setPlayerNameSignal(committed);
  setPartyStore((list) => {
    list[0].name = committed;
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

/** Adds a local penguin (up to 6). Returns false when the party is full. */
export function addLocalPenguin(): boolean {
  if (party.length >= MAX_PARTY) return false;
  const index = party.length;
  const used = new Set(party.map((member) => member.name.trim().toLowerCase()));
  let name = defaultMemberName(index);
  if (used.has(name.toLowerCase())) {
    const free = EXTRA_NAMES.find((candidate) => !used.has(candidate.toLowerCase()));
    name = free ?? `Penguin ${index + 1}`;
  }
  setPartyStore((list) => {
    list.push({ name, colorIndex: index });
  });
  return true;
}

/** Removes an extra local penguin (P1 stays). */
export function removeLocalPenguin(index: number): boolean {
  if (index <= 0 || index >= party.length) return false;
  setPartyStore((list) => {
    list.splice(index, 1);
    list.forEach((member, i) => {
      member.colorIndex = i;
    });
  });
  return true;
}

/** Finalized party snapshot for starting a run (blanks filled, max 6 members). */
export function partyForRun(): PartyMember[] {
  return party.slice(0, MAX_PARTY).map((member, index) => ({
    name: finalizeName(member.name, defaultMemberName(index)),
    colorIndex: index,
  }));
}

/** Replaces the whole party (debug.startRun with explicit players; keeps P1 name in sync). */
export function replaceParty(
  players: readonly { name?: string; colorIndex?: number }[],
): PartyMember[] {
  const next: PartyMember[] = [];
  for (let i = 0; i < Math.min(players.length, MAX_PARTY); i++) {
    const raw = players[i];
    next.push({
      name: finalizeName(raw?.name ?? "", defaultMemberName(i)),
      colorIndex: typeof raw?.colorIndex === "number" ? raw.colorIndex : i,
    });
  }
  if (next.length === 0) next.push({ name: DEFAULT_NAME, colorIndex: 0 });
  // Mutate leaves in place so existing <For> rows (and focused inputs) survive the swap.
  setPartyStore((list) => {
    if (list.length > next.length) list.splice(next.length);
    next.forEach((member, i) => {
      const existing = list[i];
      if (existing) {
        existing.name = member.name;
        existing.colorIndex = member.colorIndex;
      } else {
        list.push({ name: member.name, colorIndex: member.colorIndex });
      }
    });
  });
  setPlayerNameSignal(next[0].name);
  saveStoredName(next[0].name);
  return next;
}
