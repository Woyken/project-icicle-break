import { describe, expect, it } from "vite-plus/test";
import { groundToScreen, screenInputToGround, screenToGround } from "./iso";

describe("isometric projection", () => {
  it("projects the origin to the origin", () => {
    expect(groundToScreen(0, 0)).toEqual({ x: 0, y: 0 });
  });

  it("uses a 2:1 tile ratio", () => {
    expect(groundToScreen(1, 0)).toEqual({ x: 32, y: 16 });
    expect(groundToScreen(0, 1)).toEqual({ x: -32, y: 16 });
  });

  it("round-trips ground → screen → ground", () => {
    for (const [x, y] of [
      [0, 0],
      [3.25, -1.5],
      [-7.75, 4.125],
      [78, 12],
    ] as const) {
      const screen = groundToScreen(x, y);
      const ground = screenToGround(screen.x, screen.y);
      expect(ground.x).toBeCloseTo(x, 9);
      expect(ground.y).toBeCloseTo(y, 9);
    }
  });

  it("moves the penguin visually up the screen when the stick is pushed up", () => {
    const ground = screenInputToGround(0, -1);
    const screen = groundToScreen(ground.x, ground.y);
    expect(screen.x).toBeCloseTo(0, 9);
    expect(screen.y).toBeLessThan(0);
    expect(Math.hypot(ground.x, ground.y)).toBeCloseTo(1, 9);
  });

  it("moves right on screen when the stick is pushed right", () => {
    const ground = screenInputToGround(1, 0);
    const screen = groundToScreen(ground.x, ground.y);
    expect(screen.x).toBeGreaterThan(0);
    expect(screen.y).toBeCloseTo(0, 9);
  });

  it("returns zero for zero input and clamps diagonal magnitude to one", () => {
    expect(screenInputToGround(0, 0)).toEqual({ x: 0, y: 0 });
    const diagonal = screenInputToGround(1, 1);
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(1, 9);
  });
});
