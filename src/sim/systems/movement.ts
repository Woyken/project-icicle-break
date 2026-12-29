/**
 * Penguin movement (docs/spec.md §5.1, docs/impl-contracts.md).
 * Pure simulation: mutates state in place, never touches interact edge flags.
 */

import {
  BOSS_PENGUIN_CLAMP,
  IGLOO_COLLISION_RADIUS,
  KNOCKBACK_HALF_LIFE,
  PENGUIN_RADIUS,
} from "../constants";
import { computeStats, getMoveSpeed } from "../items";
import { clamp, distance, halfLifeDecay, screenInputToGround } from "../math";
import type { Penguin, RunState } from "../types";

/** Push a penguin out of a solid circle (minimal translation along the normal = slide). */
function collideCircle(p: Penguin, cx: number, cy: number, minDist: number): void {
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dist = Math.hypot(dx, dy);
  if (dist >= minDist) return;
  if (dist <= 1e-9) {
    // Degenerate: exactly at the centre — pick a deterministic exit direction.
    p.x = cx + minDist;
    p.y = cy;
    return;
  }
  const push = minDist - dist;
  p.x += (dx / dist) * push;
  p.y += (dy / dist) * push;
}

export function updateMovement(state: RunState, dt: number): void {
  const phase = state.phase;

  for (const p of state.penguins) {
    if (p.carriedBy !== null) continue;
    if (p.state !== "normal" && p.state !== "carrying") continue;

    const input = state.inputs[p.id];
    const moveX = input ? input.moveX : 0;
    const moveY = input ? input.moveY : 0;
    const dir = screenInputToGround(moveX, moveY);
    const hasInput = dir.x !== 0 || dir.y !== 0;

    const stats = computeStats(p.equipped);
    const speed = getMoveSpeed(stats, p.state === "carrying");

    if (hasInput) {
      p.facingX = dir.x;
      p.facingY = dir.y;
    }

    if (dt > 0) {
      p.x += (dir.x * speed + p.knockX) * dt;
      p.y += (dir.y * speed + p.knockY) * dt;
    }

    // Knockback decays with a half-life; velocity decays after it is integrated.
    const decay = halfLifeDecay(KNOCKBACK_HALF_LIFE, Math.max(0, dt));
    p.knockX *= decay;
    p.knockY *= decay;

    if (phase === "field") {
      for (const o of state.layout.obstacles) {
        collideCircle(p, o.x, o.y, o.radius + PENGUIN_RADIUS);
      }
      collideCircle(
        p,
        state.layout.igloo.x,
        state.layout.igloo.y,
        IGLOO_COLLISION_RADIUS + PENGUIN_RADIUS,
      );
    } else if (phase === "igloo_interior") {
      const width = state.interior?.width ?? 16;
      const height = state.interior?.height ?? 11;
      p.x = clamp(p.x, PENGUIN_RADIUS, width - PENGUIN_RADIUS);
      p.y = clamp(p.y, PENGUIN_RADIUS, height - PENGUIN_RADIUS);
    } else if (phase === "boss") {
      const cx = state.layout.igloo.x;
      const cy = state.layout.igloo.y;
      const dist = distance(p.x, p.y, cx, cy);
      if (dist > BOSS_PENGUIN_CLAMP && dist > 0) {
        const scale = BOSS_PENGUIN_CLAMP / dist;
        p.x = cx + (p.x - cx) * scale;
        p.y = cy + (p.y - cy) * scale;
      }
    }
  }

  // Carried penguins copy their carrier's position after movement.
  for (const p of state.penguins) {
    if (p.carriedBy === null) continue;
    const carrier = state.penguins.find((other) => other.id === p.carriedBy);
    if (!carrier) continue;
    p.x = carrier.x;
    p.y = carrier.y;
  }
}
