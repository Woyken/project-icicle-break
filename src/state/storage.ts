/** Safe localStorage helpers (private mode / disabled storage never throws). */

import { finalizeName } from "./format";

export const STORAGE_KEYS = {
  name: "icicle-break.name",
  muted: "icicle-break.muted",
} as const;

export function readStorage(key: string): string | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable — ignore.
  }
}

export function loadStoredName(): string {
  const raw = readStorage(STORAGE_KEYS.name);
  return raw === null ? "Pip" : finalizeName(raw, "Pip");
}

export function saveStoredName(name: string): void {
  writeStorage(STORAGE_KEYS.name, name);
}

export function loadStoredMuted(): boolean {
  return readStorage(STORAGE_KEYS.muted) === "1";
}

export function saveStoredMuted(muted: boolean): void {
  writeStorage(STORAGE_KEYS.muted, muted ? "1" : "0");
}
