/**
 * Thin, failure-tolerant bridge between the Solid UI and the audio module
 * (src/audio/audio.ts). Audio must never throw into the game loop, and every
 * call is safe before unlock / in headless tests.
 */

import { createSignal } from "solid-js";
import { audio, type MusicTrack, type SfxName } from "../audio/audio";
import { loadStoredMuted, saveStoredMuted } from "./storage";

export interface AudioUiState {
  unlocked: boolean;
  muted: boolean;
}

export type { MusicTrack, SfxName };

const [audioUi, setAudioUi] = createSignal<AudioUiState>({
  unlocked: false,
  muted: loadStoredMuted(),
});

export { audioUi };

let initialized = false;
let unlockPromise: Promise<void> | null = null;
let currentTrack: MusicTrack | null = null;

function syncFromAudio(): void {
  try {
    const state = audio.getState();
    if (!state) return;
    setAudioUi((prev) => {
      const unlocked = Boolean(state.unlocked) || prev.unlocked;
      const muted = typeof state.muted === "boolean" ? state.muted : prev.muted;
      return prev.unlocked === unlocked && prev.muted === muted ? prev : { unlocked, muted };
    });
  } catch {
    // Audio module unavailable — keep UI defaults.
  }
}

/** First user gesture unlocks the audio context (and starts pending music). */
export function unlockAudio(): Promise<void> {
  if (unlockPromise) return unlockPromise;
  unlockPromise = (async () => {
    try {
      await audio.unlock();
      setAudioUi((prev) => (prev.unlocked ? prev : { ...prev, unlocked: true }));
    } catch {
      unlockPromise = null;
    }
  })();
  return unlockPromise;
}

/**
 * App-level setup: apply stored mute, subscribe to audio state and install the
 * one-shot gesture unlock listeners. Returns a cleanup function.
 */
export function initAudioBridge(): () => void {
  if (initialized) return () => {};
  initialized = true;

  try {
    audio.setMuted(audioUi().muted);
  } catch {
    // ignore
  }
  syncFromAudio();

  let unsubscribe: (() => void) | null = null;
  try {
    unsubscribe = audio.subscribe(syncFromAudio);
  } catch {
    unsubscribe = null;
  }

  const onGesture = () => {
    void unlockAudio();
  };
  document.addEventListener("pointerdown", onGesture, { capture: true, passive: true });
  document.addEventListener("keydown", onGesture, { capture: true, passive: true });
  document.addEventListener("touchstart", onGesture, { capture: true, passive: true });

  return () => {
    initialized = false;
    document.removeEventListener("pointerdown", onGesture, true);
    document.removeEventListener("keydown", onGesture, true);
    document.removeEventListener("touchstart", onGesture, true);
    try {
      unsubscribe?.();
    } catch {
      // ignore
    }
  };
}

/** Requests a music track; duplicate requests are ignored. */
export function playMusic(track: MusicTrack): void {
  if (currentTrack === track) return;
  currentTrack = track;
  try {
    audio.playMusic(track);
  } catch {
    // ignore
  }
}

export function stopMusic(): void {
  currentTrack = null;
  try {
    audio.stopMusic();
  } catch {
    // ignore
  }
}

/** Forward a simulation event to the 1:1 SFX mapping. */
export function handleSimEvent(event: { type: string }): void {
  try {
    audio.handleEvent(event as Parameters<typeof audio.handleEvent>[0]);
  } catch {
    // ignore
  }
}

/** UI blips (only once unlocked so they never queue up before the first gesture). */
export function playUiSfx(name: SfxName): void {
  if (!audioUi().unlocked) return;
  try {
    audio.playSfx(name);
  } catch {
    // ignore
  }
}

export function toggleMute(): boolean {
  const next = !audioUi().muted;
  setAudioUi((prev) => ({ ...prev, muted: next }));
  saveStoredMuted(next);
  try {
    audio.setMuted(next);
  } catch {
    // ignore
  }
  if (!next) void unlockAudio();
  return next;
}
