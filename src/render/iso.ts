/**
 * 2:1 isometric projection helpers (docs/spec.md §3.1).
 * Ground coordinates are in tiles; screen coordinates are world pixels at zoom 1.
 */

export const TILE_WIDTH = 64;
export const TILE_HEIGHT = 32;

const HALF_TILE_WIDTH = TILE_WIDTH / 2;
const HALF_TILE_HEIGHT = TILE_HEIGHT / 2;

export interface Point {
  x: number;
  y: number;
}

/** Ground tile coordinates → isometric world pixels. */
export function groundToScreen(x: number, y: number): Point {
  return {
    x: (x - y) * HALF_TILE_WIDTH,
    y: (x + y) * HALF_TILE_HEIGHT,
  };
}

/** Isometric world pixels → ground tile coordinates. */
export function screenToGround(screenX: number, screenY: number): Point {
  return {
    x: screenX / TILE_WIDTH + screenY / TILE_HEIGHT,
    y: -screenX / TILE_WIDTH + screenY / TILE_HEIGHT,
  };
}

/**
 * Convert a screen-relative input direction (x right, y down, like a joystick)
 * into a ground-plane direction of length ≤ 1. Pressing "up" moves the penguin
 * visually up the screen.
 */
export function screenInputToGround(inputX: number, inputY: number): Point {
  const gx = inputX / TILE_WIDTH + inputY / TILE_HEIGHT;
  const gy = -inputX / TILE_WIDTH + inputY / TILE_HEIGHT;
  const length = Math.hypot(gx, gy);
  if (length <= 1e-9) return { x: 0, y: 0 };
  return {
    x: gx / length,
    y: gy / length,
  };
}
