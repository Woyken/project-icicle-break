/**
 * Colossus ("Big Frost") boss AI (docs/spec.md §5.5, docs/impl-contracts.md).
 * Mutates RunState in place; combat handles projectile damage and boss death,
 * core handles wipe/victory resolution.
 */
import {
  BOSS_ACTION_MAX,
  BOSS_ACTION_MIN,
  BOSS_CHARGE_DAMAGE,
  BOSS_CHARGE_DISTANCE,
  BOSS_CHARGE_KNOCKBACK,
  BOSS_CHARGE_SPEED,
  BOSS_CHARGE_TELEGRAPH,
  BOSS_CLAMP,
  BOSS_HP,
  BOSS_INTRO_TIME,
  BOSS_RADIUS,
  BOSS_ROAR_THRESHOLD_HIGH,
  BOSS_ROAR_THRESHOLD_LOW,
  BOSS_ROAR_TIME,
  BOSS_SLAM_DAMAGE,
  BOSS_SLAM_KNOCKBACK,
  BOSS_SLAM_RADIUS,
  BOSS_SLAM_RECOVER,
  BOSS_SLAM_TELEGRAPH,
  BOSS_SPEED,
  BOSS_SUMMON_INTERVAL,
  ENEMY_RADIUS,
  FIRE_RADIUS,
  FLEA_HP,
  PENGUIN_RADIUS,
  THIEF_HP,
} from "../constants";
import { emitEvent } from "../events";
import { distance, normalize, TAU, type Vec2 } from "../math";
import { nextRandom, randomRange, type Rng } from "../rng";
import type { Boss, Enemy, Penguin, RunState, SimEvent } from "../types";
import { damagePenguin } from "./heat";

/** Boss centres stay at least this far from each campfire centre. */
const FIRE_MIN_DIST = FIRE_RADIUS + BOSS_RADIUS;
/** Tiny safety margins so strict boundary checks hold after floating-point math. */
const ARENA_SAFE_CLAMP = BOSS_CLAMP - 1e-7;
const FIRE_SAFE_DIST = FIRE_MIN_DIST + 1e-7;
const ROAR_ACTION_FLOOR = 2.5;
/** Add placement: inside the arena radius, and on a ring 4..9 from the boss. */
const ADD_ARENA_RADIUS = 10.5;
const ADD_RING_MIN = 4;
const ADD_RING_MAX = 9;
const ADD_FIRE_CLEARANCE = FIRE_RADIUS + ENEMY_RADIUS + 0.2;
const ADD_SAMPLE_ATTEMPTS = 32;
const TIMER_EPS = 1e-9;

export function createBoss(center: Vec2, rng: Rng): Boss {
  return {
    x: center.x,
    y: center.y,
    hp: BOSS_HP,
    maxHp: BOSS_HP,
    state: "intro",
    stateTimer: BOSS_INTRO_TIME,
    nextActionTimer: randomRange(rng, BOSS_ACTION_MIN, BOSS_ACTION_MAX),
    summonTimer: BOSS_SUMMON_INTERVAL,
    targetId: null,
    actionDirX: 0,
    actionDirY: 0,
    chargeRemaining: 0,
    chargeHitIds: [],
    roar66: false,
    roar33: false,
    chillFactor: 0,
    chillTimer: 0,
  };
}

export function updateBoss(state: RunState, dt: number, events: SimEvent[]): void {
  const boss = state.boss;
  if (!boss || boss.state === "dead" || state.phase !== "boss") return;

  // Boss chill timer ticks even during intro / roar; factor clears at expiry.
  if (boss.chillTimer > 0) {
    boss.chillTimer -= dt;
    if (boss.chillTimer <= TIMER_EPS) {
      boss.chillTimer = 0;
      boss.chillFactor = 0;
    }
  }

  // Intro: invulnerable wind-up, no actions or timers besides the intro itself.
  if (boss.state === "intro") {
    boss.stateTimer -= dt;
    if (boss.stateTimer <= TIMER_EPS) {
      boss.stateTimer = 0;
      boss.state = "idle";
    }
    return;
  }

  const center = state.layout.igloo;
  const fires = state.bossFires ?? [];

  // Summon timer runs in every post-intro state, including Blizzard Roar and
  // charge/slam states. It is a fixed 15 s interval, unaffected by chill.
  boss.summonTimer -= dt;
  if (boss.summonTimer <= TIMER_EPS) {
    boss.summonTimer += BOSS_SUMMON_INTERVAL;
    emitEvent(state, events, "boss_summon", boss.x, boss.y);
    spawnSummons(state, boss, center, fires);
  }

  // Blizzard Roar at 66% / 33% HP, once each, checked after the intro.
  const hpFrac = boss.maxHp > 0 ? boss.hp / boss.maxHp : 0;
  let newlyRoared = false;
  if (!boss.roar66 && hpFrac <= BOSS_ROAR_THRESHOLD_HIGH) {
    boss.roar66 = true;
    newlyRoared = true;
  }
  if (!boss.roar33 && hpFrac <= BOSS_ROAR_THRESHOLD_LOW) {
    boss.roar33 = true;
    newlyRoared = true;
  }
  if (newlyRoared) {
    const previousRoar = boss.state === "roar" ? Math.max(0, boss.stateTimer) : 0;
    boss.state = "roar";
    boss.stateTimer = Math.max(previousRoar, BOSS_ROAR_TIME);
    boss.nextActionTimer = Math.max(boss.nextActionTimer, ROAR_ACTION_FLOOR);
    emitEvent(state, events, "boss_roar", boss.x, boss.y);
    emitEvent(state, events, "storm_surge", boss.x, boss.y);
  }
  if (boss.state === "roar") {
    if (!newlyRoared) {
      // Fixed 5 s roar duration: not slowed by chill.
      boss.stateTimer -= dt;
      if (boss.stateTimer <= TIMER_EPS) {
        boss.stateTimer = 0;
        boss.state = "idle";
      }
    }
    return;
  }

  // Attack cadence (next action and charge/slam timers) is slowed by chill.
  const cadenceDt = dt * Math.max(0, 1 - boss.chillFactor);

  switch (boss.state) {
    case "idle":
      updateIdle(state, boss, cadenceDt, dt, center, fires);
      break;
    case "chargeTelegraph":
      boss.stateTimer -= cadenceDt;
      if (boss.stateTimer <= TIMER_EPS) {
        boss.stateTimer = 0;
        boss.state = "charge";
        emitEvent(state, events, "boss_charge", boss.x, boss.y);
      }
      break;
    case "charge":
      updateCharge(state, boss, dt, events, center, fires);
      break;
    case "slamTelegraph":
      boss.stateTimer -= cadenceDt;
      if (boss.stateTimer <= TIMER_EPS) {
        boss.stateTimer = 0;
        resolveSlam(state, boss, events, center, fires);
      }
      break;
    case "slamRecover":
      boss.stateTimer -= cadenceDt;
      if (boss.stateTimer <= TIMER_EPS) {
        boss.stateTimer = 0;
        boss.state = "idle";
        boss.nextActionTimer = randomRange(state.rng, BOSS_ACTION_MIN, BOSS_ACTION_MAX);
      }
      break;
  }
}

function isActivePenguin(p: Penguin): boolean {
  return p.state === "normal" || p.state === "carrying";
}

function findNearestActivePenguin(state: RunState, x: number, y: number): Penguin | null {
  let best: Penguin | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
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

/** Adds an impulse to the decaying knockback velocity (half-life decay lives in movement/enemies). */
function addKnockback(p: Penguin, dirX: number, dirY: number, force: number): void {
  p.knockX += dirX * force;
  p.knockY += dirY * force;
}

function updateIdle(
  state: RunState,
  boss: Boss,
  cadenceDt: number,
  dt: number,
  center: Vec2,
  fires: readonly Vec2[],
): void {
  const target = findNearestActivePenguin(state, boss.x, boss.y);
  boss.targetId = target ? target.id : null;
  // Never move or start an action without an active target.
  if (!target) return;

  const speed = BOSS_SPEED * (1 - boss.chillFactor);
  const step = Math.max(0, speed * dt);
  if (step > 0) {
    const dir = normalize(target.x - boss.x, target.y - boss.y);
    if (dir.x !== 0 || dir.y !== 0) {
      const next = moveIdle(boss.x, boss.y, dir.x, dir.y, step, center, fires);
      boss.x = next.x;
      boss.y = next.y;
    }
  }

  boss.nextActionTimer -= cadenceDt;
  if (boss.nextActionTimer <= TIMER_EPS) {
    boss.nextActionTimer = 0;
    const targetDir = normalize(target.x - boss.x, target.y - boss.y);
    const dirX = targetDir.x === 0 && targetDir.y === 0 ? 1 : targetDir.x;
    const dirY = targetDir.x === 0 && targetDir.y === 0 ? 0 : targetDir.y;
    if (nextRandom(state.rng) < 0.5) {
      boss.state = "chargeTelegraph";
      boss.stateTimer = BOSS_CHARGE_TELEGRAPH;
      boss.actionDirX = dirX;
      boss.actionDirY = dirY;
      boss.chargeHitIds = [];
      boss.chargeRemaining = BOSS_CHARGE_DISTANCE;
    } else {
      boss.state = "slamTelegraph";
      boss.stateTimer = BOSS_SLAM_TELEGRAPH;
    }
  }
}

/**
 * Moves the idle boss up to `step` toward (dirX, dirY), clamped to the arena and
 * kept out of campfire exclusion circles (slides tangentially when blocked).
 */
function moveIdle(
  fromX: number,
  fromY: number,
  dirX: number,
  dirY: number,
  step: number,
  center: Vec2,
  fires: readonly Vec2[],
): Vec2 {
  let cx = fromX;
  let cy = fromY;
  let dx = dirX;
  let dy = dirY;
  let remaining = step;

  for (let segment = 0; segment < 3 && remaining > TIMER_EPS; segment++) {
    // Nudge out of tiny numerical penetration so tangent sliding starts cleanly.
    for (const f of fires) {
      const fx = cx - f.x;
      const fy = cy - f.y;
      const fd = Math.hypot(fx, fy);
      if (fd < FIRE_MIN_DIST) {
        if (fd <= 1e-9) break;
        if (fd > FIRE_MIN_DIST - 1e-6) {
          cx = f.x + (fx / fd) * FIRE_SAFE_DIST;
          cy = f.y + (fy / fd) * FIRE_SAFE_DIST;
        }
      }
    }
    // Furthest distance along this straight segment before entering a fire circle.
    let allowed = remaining;
    let blockingFire: Vec2 | null = null;
    for (const f of fires) {
      const fx = cx - f.x;
      const fy = cy - f.y;
      const fc = fx * fx + fy * fy - FIRE_MIN_DIST * FIRE_MIN_DIST;
      if (fc < -1e-9) {
        allowed = 0;
        blockingFire = f;
        break;
      }
      const fb = fx * dx + fy * dy;
      if (fb >= -1e-12) continue;
      const disc = fb * fb - fc;
      if (disc < 0) continue;
      const entry = Math.max(0, -fb - Math.sqrt(disc));
      if (entry < allowed) {
        allowed = entry;
        blockingFire = f;
      }
    }

    let px = cx + dx * allowed;
    let py = cy + dy * allowed;

    // Arena clamp slides along the boundary.
    const rx = px - center.x;
    const ry = py - center.y;
    const rd = Math.hypot(rx, ry);
    const arenaClamped = rd > ARENA_SAFE_CLAMP;
    if (arenaClamped) {
      px = center.x + (rx / rd) * ARENA_SAFE_CLAMP;
      py = center.y + (ry / rd) * ARENA_SAFE_CLAMP;
    }

    // Nudge off fire boundaries so the >= separation invariant holds exactly.
    for (const f of fires) {
      const fx = px - f.x;
      const fy = py - f.y;
      const fd = Math.hypot(fx, fy);
      if (fd > 1e-9 && fd < FIRE_MIN_DIST) {
        const nx2 = f.x + (fx / fd) * FIRE_SAFE_DIST;
        const ny2 = f.y + (fy / fd) * FIRE_SAFE_DIST;
        if (Math.hypot(nx2 - center.x, ny2 - center.y) <= ARENA_SAFE_CLAMP) {
          px = nx2;
          py = ny2;
        }
      }
    }

    // Never finish a move inside a fire (e.g. arena clamp pushed us back into one).
    let insideFire = false;
    for (const f of fires) {
      if (distance(px, py, f.x, f.y) < FIRE_MIN_DIST - 1e-9) {
        insideFire = true;
        break;
      }
    }
    if (insideFire) break;

    cx = px;
    cy = py;
    remaining -= allowed;
    if (arenaClamped) remaining = Math.min(remaining, 0);

    if (blockingFire && remaining > TIMER_EPS) {
      // Slide around the blocking fire along the tangent on the target-facing side.
      let rx2 = cx - blockingFire.x;
      let ry2 = cy - blockingFire.y;
      const rLen = Math.hypot(rx2, ry2);
      if (rLen < 1e-9) break;
      rx2 /= rLen;
      ry2 /= rLen;
      let tx = -ry2;
      let ty = rx2;
      const toward = tx * dirX + ty * dirY;
      if (toward < -1e-9) {
        tx = -tx;
        ty = -ty;
      } else if (toward > -1e-9 && toward <= 1e-9) {
        // Head-on: keep a deterministic side.
        tx = -ry2;
        ty = rx2;
      }
      dx = tx;
      dy = ty;
      continue;
    }
    break;
  }

  return { x: cx, y: cy };
}

function updateCharge(
  state: RunState,
  boss: Boss,
  dt: number,
  events: SimEvent[],
  center: Vec2,
  fires: readonly Vec2[],
): void {
  const speed = BOSS_CHARGE_SPEED * (1 - boss.chillFactor);
  const step = Math.min(boss.chargeRemaining, Math.max(0, speed * dt));
  const oldX = boss.x;
  const oldY = boss.y;
  const dirX = boss.actionDirX;
  const dirY = boss.actionDirY;

  let nx = oldX + dirX * step;
  let ny = oldY + dirY * step;
  let stoppedByTerrain = false;

  // Arena wall stops the charge.
  const rx = nx - center.x;
  const ry = ny - center.y;
  const rd = Math.hypot(rx, ry);
  if (rd > ARENA_SAFE_CLAMP) {
    nx = center.x + (rx / rd) * ARENA_SAFE_CLAMP;
    ny = center.y + (ry / rd) * ARENA_SAFE_CLAMP;
    stoppedByTerrain = true;
  }

  // Campfires also stop the charge before it would enter one.
  const segDx = nx - oldX;
  const segDy = ny - oldY;
  const segLen = Math.hypot(segDx, segDy);
  if (segLen > TIMER_EPS) {
    const ux = segDx / segLen;
    const uy = segDy / segLen;
    let maxLen = segLen;
    for (const f of fires) {
      const fx = oldX - f.x;
      const fy = oldY - f.y;
      const fc = fx * fx + fy * fy - FIRE_MIN_DIST * FIRE_MIN_DIST;
      if (fc < -1e-9) {
        maxLen = 0;
        stoppedByTerrain = true;
        break;
      }
      const fb = fx * ux + fy * uy;
      if (fb >= -1e-12) continue;
      const disc = fb * fb - fc;
      if (disc < 0) continue;
      const entry = -fb - Math.sqrt(disc);
      if (entry < maxLen) {
        maxLen = Math.max(0, entry);
        stoppedByTerrain = true;
      }
    }
    if (maxLen < segLen - 1e-9) {
      nx = oldX + ux * maxLen;
      ny = oldY + uy * maxLen;
    }
  }

  // Nudge off fire boundaries so the >= separation invariant holds exactly.
  for (const f of fires) {
    const fx = nx - f.x;
    const fy = ny - f.y;
    const fd = Math.hypot(fx, fy);
    if (fd > 1e-9 && fd < FIRE_MIN_DIST) {
      nx = f.x + (fx / fd) * FIRE_SAFE_DIST;
      ny = f.y + (fy / fd) * FIRE_SAFE_DIST;
    }
  }

  // Final safety: if terrain resolution still leaves us inside a fire, hold position.
  let invalid = false;
  for (const f of fires) {
    if (distance(nx, ny, f.x, f.y) < FIRE_MIN_DIST - 1e-9) {
      invalid = true;
      break;
    }
  }
  if (!invalid && Math.hypot(nx - center.x, ny - center.y) > ARENA_SAFE_CLAMP) {
    const cx = nx - center.x;
    const cy = ny - center.y;
    const cd = Math.hypot(cx, cy);
    nx = center.x + (cx / cd) * ARENA_SAFE_CLAMP;
    ny = center.y + (cy / cd) * ARENA_SAFE_CLAMP;
    for (const f of fires) {
      if (distance(nx, ny, f.x, f.y) < FIRE_MIN_DIST - 1e-9) {
        invalid = true;
        break;
      }
    }
  }
  if (invalid) {
    nx = oldX;
    ny = oldY;
    stoppedByTerrain = true;
  }

  boss.x = nx;
  boss.y = ny;

  // First contact per penguin per charge: damage 20, knockback 14 along dash direction.
  const hitRadius = BOSS_RADIUS + PENGUIN_RADIUS + 0.1;
  for (const p of state.penguins) {
    if (!isActivePenguin(p)) continue;
    if (boss.chargeHitIds.includes(p.id)) continue;
    if (distance(p.x, p.y, nx, ny) > hitRadius) continue;
    damagePenguin(state, p, BOSS_CHARGE_DAMAGE, events);
    addKnockback(p, dirX, dirY, BOSS_CHARGE_KNOCKBACK);
    boss.chargeHitIds.push(p.id);
  }

  boss.chargeRemaining -= step;
  if (boss.chargeRemaining <= TIMER_EPS || stoppedByTerrain) {
    boss.chargeRemaining = 0;
    boss.state = "idle";
    boss.nextActionTimer = randomRange(state.rng, BOSS_ACTION_MIN, BOSS_ACTION_MAX);
  }
}

function resolveSlam(
  state: RunState,
  boss: Boss,
  events: SimEvent[],
  center: Vec2,
  fires: readonly Vec2[],
): void {
  void center;
  void fires;
  for (const p of state.penguins) {
    if (!isActivePenguin(p)) continue;
    if (distance(p.x, p.y, boss.x, boss.y) > BOSS_SLAM_RADIUS) continue;
    const away = normalize(p.x - boss.x, p.y - boss.y);
    const dx = away.x === 0 && away.y === 0 ? 1 : away.x;
    const dy = away.x === 0 && away.y === 0 ? 0 : away.y;
    damagePenguin(state, p, BOSS_SLAM_DAMAGE, events);
    addKnockback(p, dx, dy, BOSS_SLAM_KNOCKBACK);
  }
  emitEvent(state, events, "boss_slam", boss.x, boss.y);
  boss.state = "slamRecover";
  boss.stateTimer = BOSS_SLAM_RECOVER;
}

function spawnSummons(state: RunState, boss: Boss, center: Vec2, fires: readonly Vec2[]): void {
  const types: Array<"flea" | "thief"> = ["flea", "flea", "flea", "thief"];
  for (const type of types) {
    const pos = pickAddPosition(state, boss, center, fires);
    const hp = type === "flea" ? FLEA_HP : THIEF_HP;
    const enemy: Enemy = {
      id: state.nextId++,
      type,
      x: pos.x,
      y: pos.y,
      hp,
      maxHp: hp,
      state: "chase",
      targetId: null,
      attackTimer: 0,
      fleeTimer: 0,
      stealing: false,
      telegraph: false,
      knockX: 0,
      knockY: 0,
      chillFactor: 0,
      chillTimer: 0,
      farTimer: 0,
      isAdd: true,
    };
    state.enemies.push(enemy);
  }
}

function isAddSpotValid(
  x: number,
  y: number,
  boss: Boss,
  center: Vec2,
  fires: readonly Vec2[],
): boolean {
  if (distance(x, y, center.x, center.y) > ADD_ARENA_RADIUS + 1e-9) return false;
  const fromBoss = distance(x, y, boss.x, boss.y);
  if (fromBoss < ADD_RING_MIN - 1e-9 || fromBoss > ADD_RING_MAX + 1e-9) return false;
  for (const f of fires) {
    if (distance(x, y, f.x, f.y) < ADD_FIRE_CLEARANCE - 1e-9) return false;
  }
  return true;
}

function pickAddPosition(state: RunState, boss: Boss, center: Vec2, fires: readonly Vec2[]): Vec2 {
  for (let attempt = 0; attempt < ADD_SAMPLE_ATTEMPTS; attempt++) {
    const angle = nextRandom(state.rng) * TAU;
    const radius = randomRange(state.rng, ADD_RING_MIN, ADD_RING_MAX);
    const x = boss.x + Math.cos(angle) * radius;
    const y = boss.y + Math.sin(angle) * radius;
    if (isAddSpotValid(x, y, boss, center, fires)) return { x, y };
  }

  // Deterministic fallback: toward the arena centre at radius 4, clamped inside the arena.
  const baseAngle = Math.atan2(center.y - boss.y, center.x - boss.x);
  const fallbackX = boss.x + Math.cos(baseAngle) * ADD_RING_MIN;
  const fallbackY = boss.y + Math.sin(baseAngle) * ADD_RING_MIN;
  const clampToArena = (x: number, y: number): Vec2 => {
    const rx = x - center.x;
    const ry = y - center.y;
    const rd = Math.hypot(rx, ry);
    if (rd <= ADD_ARENA_RADIUS || rd <= 1e-9) return { x, y };
    return {
      x: center.x + (rx / rd) * ADD_ARENA_RADIUS,
      y: center.y + (ry / rd) * ADD_ARENA_RADIUS,
    };
  };
  if (!bossAtCentre(boss, center)) {
    const fallback = clampToArena(fallbackX, fallbackY);
    if (isAddSpotValid(fallback.x, fallback.y, boss, center, fires)) return fallback;
    // Search nearby angles at a few ring radii before giving up on strict validity.
    for (const radius of [ADD_RING_MIN, 6.5, ADD_RING_MAX]) {
      for (let i = 1; i < 32; i++) {
        const offset = Math.ceil(i / 2) * (TAU / 32) * (i % 2 === 0 ? 1 : -1);
        const x = boss.x + Math.cos(baseAngle + offset) * radius;
        const y = boss.y + Math.sin(baseAngle + offset) * radius;
        if (isAddSpotValid(x, y, boss, center, fires)) return { x, y };
      }
    }
    if (isAddSpotValid(fallback.x, fallback.y, boss, center, fires)) return fallback;
    // Last resort: never leave the arena ring even if fires make it impossible.
    return clampToArena(fallback.x, fallback.y);
  }
  // Boss exactly at the arena centre: pick a deterministic point at radius 4.
  for (let i = 0; i < 32; i++) {
    const angle = (i / 32) * TAU;
    const x = boss.x + Math.cos(angle) * ADD_RING_MIN;
    const y = boss.y + Math.sin(angle) * ADD_RING_MIN;
    if (isAddSpotValid(x, y, boss, center, fires)) return { x, y };
  }
  return clampToArena(fallbackX, fallbackY);
}

function bossAtCentre(boss: Boss, center: Vec2): boolean {
  return distance(boss.x, boss.y, center.x, center.y) < 1e-9;
}
