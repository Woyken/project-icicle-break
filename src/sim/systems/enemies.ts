/**
 * Enemy AI: Snow Flea, Heat Thief and Snowman / Ice Shaman (docs/spec.md §5.5,
 * docs/impl-contracts.md). Boss adds run through the same update with `isAdd: true`.
 * Pure simulation: mutates RunState in place and appends thief_steal / shaman_cast events.
 */

import {
  BOSS_PENGUIN_CLAMP,
  ENEMY_RADIUS,
  FIRE_RADIUS,
  FLEA_CONTACT_COOLDOWN,
  FLEA_DAMAGE,
  FLEA_KNOCKBACK,
  FLEA_SPEED,
  IGLOO_COLLISION_RADIUS,
  KNOCKBACK_HALF_LIFE,
  PENGUIN_RADIUS,
  SHAMAN_CAST_INTERVAL,
  SHAMAN_FROSTBALL_DAMAGE,
  SHAMAN_FROSTBALL_KNOCKBACK,
  SHAMAN_FROSTBALL_RADIUS,
  SHAMAN_FROSTBALL_SPEED,
  SHAMAN_FROSTBALL_TTL,
  SHAMAN_RANGE_MAX,
  SHAMAN_RANGE_MIN,
  SHAMAN_SPEED,
  SHAMAN_TELEGRAPH,
  SPAWN_FAR_DISTANCE,
  SPAWN_FAR_TIME,
  THIEF_DAMAGE,
  THIEF_FLEE_TIME,
  THIEF_KNOCKBACK,
  THIEF_LATCH_COOLDOWN,
  THIEF_SPEED,
} from "../constants";
import { emitEvent } from "../events";
import { clamp, distance, halfLifeDecay, normalize } from "../math";
import type { Enemy, Penguin, Projectile, RunState, SimEvent } from "../types";
import { damagePenguin } from "./heat";

const CONTACT_PAD = 0.05;
const CONTACT_DISTANCE = ENEMY_RADIUS + PENGUIN_RADIUS + CONTACT_PAD;
const FIRE_MIN_DISTANCE = FIRE_RADIUS + ENEMY_RADIUS;
const IGLOO_MIN_DISTANCE = IGLOO_COLLISION_RADIUS + ENEMY_RADIUS;
const SEPARATION_DISTANCE = 2 * ENEMY_RADIUS;
const SHAMAN_FROSTBALL_MAX_RANGE = 20;
/** Float tolerance so accumulated 1/30 s steps expire on the exact expected tick. */
const TIME_EPS = 1e-9;

function isActivePenguin(p: Penguin): boolean {
  return p.state === "normal" || p.state === "carrying";
}

function findNearestActive(state: RunState, x: number, y: number): Penguin | null {
  let best: Penguin | null = null;
  let bestDistSq = Infinity;
  for (const p of state.penguins) {
    if (!isActivePenguin(p)) continue;
    const dx = p.x - x;
    const dy = p.y - y;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = p;
    }
  }
  return best;
}

function resolveTarget(state: RunState, enemy: Enemy): Penguin | null {
  if (enemy.targetId !== null) {
    for (const p of state.penguins) {
      if (p.id === enemy.targetId && isActivePenguin(p)) return p;
    }
  }
  const target = findNearestActive(state, enemy.x, enemy.y);
  enemy.targetId = target ? target.id : null;
  return target;
}

function applyKnockbackAway(target: Penguin, fromX: number, fromY: number, strength: number): void {
  const dir = normalize(target.x - fromX, target.y - fromY);
  target.knockX = dir.x * strength;
  target.knockY = dir.y * strength;
}

/** Pushes (x, y) out of a circle to at least `radius` from its centre. */
function pushOutOfCircle(
  x: number,
  y: number,
  cx: number,
  cy: number,
  radius: number,
): { x: number; y: number } {
  const dx = x - cx;
  const dy = y - cy;
  const d = Math.hypot(dx, dy);
  if (d >= radius) return { x, y };
  if (d <= 1e-9) return { x: cx + radius, y: cy };
  const scale = radius / d;
  return { x: cx + dx * scale, y: cy + dy * scale };
}

/**
 * Keeps an enemy centre outside campfires, outside field obstacles / the igloo dome and
 * inside the boss arena. Fire projection runs last so separated or knocked enemies are
 * never left inside a campfire radius.
 */
function resolvePosition(state: RunState, x: number, y: number): { x: number; y: number } {
  const field = state.phase === "field";
  const boss = state.phase === "boss";
  const fires = field ? state.layout.fires : boss ? (state.bossFires ?? []) : [];
  const obstacles = field ? state.layout.obstacles : [];
  const igloo = state.layout.igloo;

  let px = x;
  let py = y;

  for (let iter = 0; iter < 5; iter++) {
    if (field) {
      for (const ob of obstacles) {
        const r = pushOutOfCircle(px, py, ob.x, ob.y, ob.radius + ENEMY_RADIUS);
        px = r.x;
        py = r.y;
      }
      const r = pushOutOfCircle(px, py, igloo.x, igloo.y, IGLOO_MIN_DISTANCE);
      px = r.x;
      py = r.y;
    }
    if (boss) {
      const dx = px - igloo.x;
      const dy = py - igloo.y;
      const d = Math.hypot(dx, dy);
      if (d > BOSS_PENGUIN_CLAMP) {
        const scale = BOSS_PENGUIN_CLAMP / d;
        px = igloo.x + dx * scale;
        py = igloo.y + dy * scale;
      }
    }
    let fireViolated = false;
    for (const fire of fires) {
      const r = pushOutOfCircle(px, py, fire.x, fire.y, FIRE_MIN_DISTANCE);
      if (r.x !== px || r.y !== py) fireViolated = true;
      px = r.x;
      py = r.y;
    }
    if (!fireViolated) break;
  }

  const free = (fx: number, fy: number): boolean =>
    isPositionFree(fx, fy, fires, obstacles, igloo, field, boss);

  // A boss fire near the arena edge can have its radial push-out clamped straight back
  // into the fire. Slide around the nearest fire circle to a point satisfying everything.
  if (!free(px, py)) {
    for (const fire of fires) {
      if (Math.hypot(px - fire.x, py - fire.y) > FIRE_MIN_DISTANCE + 0.5) continue;
      const base = Math.atan2(py - fire.y, px - fire.x);
      let best: { x: number; y: number } | null = null;
      const stepRad = Math.PI / 72;
      for (let step = 1; step <= 72 && !best; step++) {
        for (const sign of [1, -1]) {
          const angle = base + sign * step * stepRad;
          const cx = fire.x + Math.cos(angle) * (FIRE_MIN_DISTANCE + 1e-4);
          const cy = fire.y + Math.sin(angle) * (FIRE_MIN_DISTANCE + 1e-4);
          if (free(cx, cy)) {
            best = { x: cx, y: cy };
            break;
          }
        }
      }
      if (best) {
        px = best.x;
        py = best.y;
        break;
      }
    }
    if (!free(px, py)) {
      // Last resort: at least honour the fire exclusion (radial push-out).
      for (const fire of fires) {
        const r = pushOutOfCircle(px, py, fire.x, fire.y, FIRE_MIN_DISTANCE);
        px = r.x;
        py = r.y;
      }
      if (boss) {
        const dx = px - igloo.x;
        const dy = py - igloo.y;
        const d = Math.hypot(dx, dy);
        if (d > BOSS_PENGUIN_CLAMP) {
          const scale = BOSS_PENGUIN_CLAMP / d;
          px = igloo.x + dx * scale;
          py = igloo.y + dy * scale;
        }
      }
    }
  }

  return { x: px, y: py };
}

function isPositionFree(
  x: number,
  y: number,
  fires: { x: number; y: number }[],
  obstacles: RunState["layout"]["obstacles"],
  igloo: { x: number; y: number },
  field: boolean,
  boss: boolean,
): boolean {
  if (field) {
    if (Math.hypot(x - igloo.x, y - igloo.y) < IGLOO_MIN_DISTANCE - 1e-6) return false;
    for (const ob of obstacles) {
      if (Math.hypot(x - ob.x, y - ob.y) < ob.radius + ENEMY_RADIUS - 1e-6) return false;
    }
  }
  if (boss && Math.hypot(x - igloo.x, y - igloo.y) > BOSS_PENGUIN_CLAMP + 1e-6) return false;
  for (const fire of fires) {
    if (Math.hypot(x - fire.x, y - fire.y) < FIRE_MIN_DISTANCE - 1e-6) return false;
  }
  return true;
}

export function updateEnemies(state: RunState, dt: number, events: SimEvent[]): void {
  if (state.phase !== "field" && state.phase !== "boss") return;
  if (state.enemies.length === 0) return;

  // 1. Chill expiry and target selection. Without an active penguin the enemy is skipped.
  const acting: Enemy[] = [];
  for (const enemy of state.enemies) {
    if (enemy.hp <= 0) continue;
    if (enemy.chillTimer > 0) {
      enemy.chillTimer -= dt;
      if (enemy.chillTimer <= TIME_EPS) {
        enemy.chillTimer = 0;
        enemy.chillFactor = 0;
      }
    } else {
      enemy.chillTimer = 0;
      enemy.chillFactor = 0;
    }

    const target = findNearestActive(state, enemy.x, enemy.y);
    enemy.targetId = target ? target.id : null;
    if (!target) {
      if (enemy.type === "shaman") enemy.telegraph = false;
      continue;
    }
    acting.push(enemy);
  }

  // 2. Movement: AI step + decaying knockback, constrained by fires / obstacles / arena.
  for (const enemy of acting) {
    const eff = clamp(1 - enemy.chillFactor, 0, 1);
    const target = resolveTarget(state, enemy);
    let aiVx = 0;
    let aiVy = 0;

    if (target) {
      const dx = target.x - enemy.x;
      const dy = target.y - enemy.y;
      const d = Math.hypot(dx, dy);
      const dir = d > 1e-9 ? { x: dx / d, y: dy / d } : { x: 0, y: 0 };

      if (enemy.type === "flea") {
        aiVx = dir.x * FLEA_SPEED * eff;
        aiVy = dir.y * FLEA_SPEED * eff;
      } else if (enemy.type === "thief") {
        const sign = enemy.state === "flee" ? -1 : 1;
        aiVx = dir.x * THIEF_SPEED * eff * sign;
        aiVy = dir.y * THIEF_SPEED * eff * sign;
      } else {
        // Shaman: back away when too close, approach when too far, hold inside 6..8.
        let away = 0;
        if (d < SHAMAN_RANGE_MIN) away = 1;
        else if (d > SHAMAN_RANGE_MAX) away = -1;
        aiVx = -dir.x * SHAMAN_SPEED * eff * away;
        aiVy = -dir.y * SHAMAN_SPEED * eff * away;
      }
    }

    const nextX = enemy.x + (aiVx + enemy.knockX) * dt;
    const nextY = enemy.y + (aiVy + enemy.knockY) * dt;
    const resolved = resolvePosition(state, nextX, nextY);
    enemy.x = resolved.x;
    enemy.y = resolved.y;

    const decay = halfLifeDecay(KNOCKBACK_HALF_LIFE, dt);
    enemy.knockX *= decay;
    enemy.knockY *= decay;
    if (Math.abs(enemy.knockX) < 1e-6) enemy.knockX = 0;
    if (Math.abs(enemy.knockY) < 1e-6) enemy.knockY = 0;
  }

  // 3. Soft separation between acting enemies; constraints re-applied afterwards.
  for (let i = 0; i < acting.length; i++) {
    const a = acting[i];
    if (!a || a.hp <= 0) continue;
    for (let j = i + 1; j < acting.length; j++) {
      const b = acting[j];
      if (!b || b.hp <= 0) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d >= SEPARATION_DISTANCE) continue;
      const nx = d > 1e-9 ? dx / d : 1;
      const ny = d > 1e-9 ? dy / d : 0;
      const push = (SEPARATION_DISTANCE - d) / 2;
      a.x -= nx * push;
      a.y -= ny * push;
      b.x += nx * push;
      b.y += ny * push;
    }
  }
  for (const enemy of acting) {
    if (enemy.hp <= 0) continue;
    const resolved = resolvePosition(state, enemy.x, enemy.y);
    enemy.x = resolved.x;
    enemy.y = resolved.y;
  }

  // 4. Attacks, thief flee timer and shaman casting.
  for (const enemy of acting) {
    if (enemy.hp <= 0) continue;
    const eff = clamp(1 - enemy.chillFactor, 0, 1);

    if (enemy.type === "flea") {
      enemy.attackTimer = Math.max(0, enemy.attackTimer - dt * eff);
      const target = resolveTarget(state, enemy);
      if (target) {
        const d = distance(enemy.x, enemy.y, target.x, target.y);
        if (d <= CONTACT_DISTANCE && enemy.attackTimer <= 0) {
          damagePenguin(state, target, FLEA_DAMAGE, events);
          applyKnockbackAway(target, enemy.x, enemy.y, FLEA_KNOCKBACK);
          enemy.attackTimer = FLEA_CONTACT_COOLDOWN;
        }
      }
    } else if (enemy.type === "thief") {
      enemy.attackTimer = Math.max(0, enemy.attackTimer - dt * eff);
      if (enemy.state === "flee") {
        enemy.fleeTimer -= dt;
        if (enemy.fleeTimer <= TIME_EPS) {
          enemy.fleeTimer = 0;
          enemy.state = "chase";
          enemy.stealing = false;
        }
      } else {
        const target = resolveTarget(state, enemy);
        if (target) {
          const d = distance(enemy.x, enemy.y, target.x, target.y);
          if (d <= CONTACT_DISTANCE && enemy.attackTimer <= 0) {
            damagePenguin(state, target, THIEF_DAMAGE, events);
            applyKnockbackAway(target, enemy.x, enemy.y, THIEF_KNOCKBACK);
            emitEvent(state, events, "thief_steal", enemy.x, enemy.y);
            enemy.stealing = true;
            enemy.state = "flee";
            enemy.fleeTimer = THIEF_FLEE_TIME;
            enemy.attackTimer = THIEF_LATCH_COOLDOWN;
          }
        }
      }
    } else {
      const target = resolveTarget(state, enemy);
      enemy.attackTimer -= dt * eff;
      if (enemy.attackTimer <= 0 && target) {
        const dx = target.x - enemy.x;
        const dy = target.y - enemy.y;
        const angle = Math.atan2(dy, dx);
        const dir = normalize(dx, dy);
        const projectile: Projectile = {
          id: state.nextId++,
          kind: "frostball",
          team: "enemy",
          ownerId: enemy.id,
          x: enemy.x,
          y: enemy.y,
          vx: dir.x * SHAMAN_FROSTBALL_SPEED,
          vy: dir.y * SHAMAN_FROSTBALL_SPEED,
          speed: SHAMAN_FROSTBALL_SPEED,
          radius: SHAMAN_FROSTBALL_RADIUS,
          damage: SHAMAN_FROSTBALL_DAMAGE,
          knockback: SHAMAN_FROSTBALL_KNOCKBACK,
          ttl: SHAMAN_FROSTBALL_TTL,
          maxTtl: SHAMAN_FROSTBALL_TTL,
          traveled: 0,
          maxRange: SHAMAN_FROSTBALL_MAX_RANGE,
          pierceLeft: 0,
          hitIds: [],
          fishPhase: "out",
          attackKind: "frostball",
          startX: enemy.x,
          startY: enemy.y,
        };
        state.projectiles.push(projectile);
        emitEvent(state, events, "shaman_cast", enemy.x, enemy.y, angle);
        enemy.attackTimer += SHAMAN_CAST_INTERVAL;
        if (enemy.attackTimer <= 0) enemy.attackTimer = SHAMAN_CAST_INTERVAL;
        enemy.telegraph = false;
      } else {
        enemy.telegraph = enemy.attackTimer > 0 && enemy.attackTimer <= SHAMAN_TELEGRAPH;
      }
    }
  }

  // 5. Far despawn (field, non-adds only) and removal of dead entries.
  const field = state.phase === "field";
  for (let i = state.enemies.length - 1; i >= 0; i--) {
    const enemy = state.enemies[i];
    if (!enemy) continue;
    if (enemy.hp <= 0) {
      state.enemies.splice(i, 1);
      continue;
    }
    if (field && !enemy.isAdd) {
      let farFromEvery = true;
      for (const p of state.penguins) {
        if (distance(enemy.x, enemy.y, p.x, p.y) <= SPAWN_FAR_DISTANCE) {
          farFromEvery = false;
          break;
        }
      }
      if (farFromEvery) {
        enemy.farTimer += dt;
        if (enemy.farTimer >= SPAWN_FAR_TIME - TIME_EPS) {
          state.enemies.splice(i, 1);
        }
      } else {
        enemy.farTimer = 0;
      }
    }
  }
}
