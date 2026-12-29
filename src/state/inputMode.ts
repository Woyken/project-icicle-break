/**
 * Reactive "is this a touch-first session?" flag used for touch-aware copy
 * (Use keycaps, "Tap anywhere for sound", pause-modal hints, touch controls).
 *
 * Default: desktop (mouse + keyboard). Turns on when the primary pointer is
 * coarse, or as soon as the first real touch / pen event arrives (so hybrid
 * touchscreen laptops switch only once someone actually touches the screen).
 */

import { createSignal } from "solid-js";

function detectCoarsePointer(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (typeof window.matchMedia === "function") {
      return window.matchMedia("(pointer: coarse)").matches;
    }
  } catch {
    // fall through to maxTouchPoints
  }
  return typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0;
}

const [touchMode, setTouchModeSignal] = createSignal<boolean>(detectCoarsePointer());

export { touchMode };

/** Switches to touch copy/controls (idempotent). */
export function enableTouchMode(): void {
  if (!touchMode()) setTouchModeSignal(true);
}

/** Installs the first-touch detectors once (App startup). Returns a cleanup fn. */
export function initTouchMode(): () => void {
  if (typeof window === "undefined") return () => {};

  const onPointer = (event: PointerEvent): void => {
    if (event.pointerType === "touch" || event.pointerType === "pen") enableTouchMode();
  };
  const onTouch = (): void => {
    enableTouchMode();
  };

  window.addEventListener("pointerdown", onPointer, { capture: true, passive: true });
  window.addEventListener("touchstart", onTouch, { capture: true, passive: true });

  let media: MediaQueryList | null = null;
  const onMediaChange = (event: MediaQueryListEvent): void => {
    if (event.matches) enableTouchMode();
  };
  try {
    if (typeof window.matchMedia === "function") {
      media = window.matchMedia("(pointer: coarse)");
      if (media.matches) enableTouchMode();
      media.addEventListener?.("change", onMediaChange);
    }
  } catch {
    media = null;
  }

  return () => {
    window.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("touchstart", onTouch, true);
    try {
      media?.removeEventListener?.("change", onMediaChange);
    } catch {
      // ignore
    }
  };
}
