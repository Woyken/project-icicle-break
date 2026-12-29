/** Pure math helpers for the simulation (no DOM, renderer or network imports). */

export interface Vec2 {
  x: number;
  y: number;
}

export const TAU = Math.PI * 2;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function distance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function distanceSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function normalize(x: number, y: number): Vec2 {
  const length = Math.hypot(x, y);
  if (length <= 1e-9) return { x: 0, y: 0 };
  return { x: x / length, y: y / length };
}

export function rotate(x: number, y: number, radians: number): Vec2 {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/**
 * Screen-relative stick direction → normalised ground-plane direction (docs/spec.md §3.1).
 * Works in raw pixel units because the projection ratios are all that matter.
 */
export function screenInputToGround(inputX: number, inputY: number): Vec2 {
  // Normalise the screen-space stick first so diagonal keyboard input is not faster.
  const screenLength = Math.hypot(inputX, inputY);
  let sx = inputX;
  let sy = inputY;
  if (screenLength > 1) {
    sx /= screenLength;
    sy /= screenLength;
  }
  const gx = sx / 64 + sy / 32;
  const gy = -sx / 64 + sy / 32;
  return normalize(gx, gy);
}

/** Exponential decay factor for a half-life. */
export function halfLifeDecay(halfLife: number, dt: number): number {
  return Math.pow(0.5, dt / halfLife);
}

/** Rotate `x,y` by `radians` and round to one of `count` evenly spaced axis handles. */
export function snapAngle(x: number, y: number, count: number): Vec2 {
  const angle = Math.round(Math.atan2(y, x) / (TAU / count)) * (TAU / count);
  return { x: Math.cos(angle), y: Math.sin(angle) };
}
