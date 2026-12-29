/**
 * Combat: penguin auto-aim, basic + icicle attacks, melee, projectiles, frostballs,
 * enemy/boss damage and deaths (docs/spec.md §5.3, §5.5, docs/impl-contracts.md).
 * Pure simulation: mutates RunState in place and appends events.
 */

import { BOSS_CHILL_MULT, BOSS_RADIUS, ENEMY_RADIUS, MOTE_TTL, PENGUIN_RADIUS } from "../constants";
import { emitEvent } from "../events";
import { computeStats, getBasicAttack, getIcicleAttack } from "../items";
import { normalize, rotate } from "../math";
import type {
  AttackSpec,
  Boss,
  Enemy,
  ItemStats,
  Penguin,
  Projectile,
  ProjectileKind,
  RunState,
  SimEvent,
  SimEventType,
  WeaponId,
} from "../types";
import { BOSS_TARGET_ID } from "../types";
import { damagePenguin } from "./heat";

const ATTACK_ANIM_TIME = 0.25;
/** Blizzard Volley's two extra copies are rotated ±15° around the base aim. */
const VOLLEY_ROTATION = (15 * Math.PI) / 180;
/** Frozen Fish return leg. */
const FISH_RETURN_SPEED = 13;
const FISH_RETURN_TTL = 5;
const FISH_DESPAWN_DISTANCE = 0.5;
const TIME_EPS = 1e-9;

function isActivePenguin(p: Penguin): boolean {
  return p.state === "normal" || p.state === "carrying";
}

function isBossTargetable(boss: Boss | null): boss is Boss {
  return boss !== null && boss.state !== "intro" && boss.state !== "dead" && boss.hp > 0;
}

function aimDirection(p: Penguin, tx: number, ty: number): { x: number; y: number } {
  const dir = normalize(tx - p.x, ty - p.y);
  if (dir.x !== 0 || dir.y !== 0) return dir;
  const facing = normalize(p.facingX, p.facingY);
  if (facing.x !== 0 || facing.y !== 0) return facing;
  return { x: 1, y: 0 };
}

/** Nearest targetable enemy or boss within range (edge reach for melee). */
function findNearestTarget(
  state: RunState,
  x: number,
  y: number,
  range: number,
  edge: boolean,
): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  let bestDist = Infinity;
  for (const enemy of state.enemies) {
    if (enemy.hp <= 0) continue;
    const d = Math.hypot(enemy.x - x, enemy.y - y);
    const reach = edge ? range + ENEMY_RADIUS : range;
    if (d > reach) continue;
    if (d < bestDist) {
      bestDist = d;
      best = { x: enemy.x, y: enemy.y };
    }
  }
  const boss = state.boss;
  if (isBossTargetable(boss)) {
    const d = Math.hypot(boss.x - x, boss.y - y);
    const reach = edge ? range + BOSS_RADIUS : range;
    if (d <= reach && d < bestDist) {
      bestDist = d;
      best = { x: boss.x, y: boss.y };
    }
  }
  return best;
}

function castEventForWeapon(weapon: WeaponId | "icicle"): SimEventType {
  switch (weapon) {
    case "frostbite_gauntlet":
      return "shard_cast";
    case "frozen_fish":
      return "fish_throw";
    case "slush_slinger":
      return "slush_cast";
    case "hot_skillet":
      return "skillet_swing";
    case "icicle":
      return "icicle_cast";
    case "snowball":
    default:
      return "throw";
  }
}

function hitEventForProjectile(kind: ProjectileKind): SimEventType {
  switch (kind) {
    case "icicle":
    case "shard":
      return "icicle_hit";
    case "fish":
      return "fish_hit";
    case "snowball":
    case "slush":
    default:
      return "snowball_hit";
  }
}

function deathEventForEnemy(enemy: Enemy): SimEventType {
  switch (enemy.type) {
    case "thief":
      return "thief_die";
    case "shaman":
      return "shaman_die";
    case "flea":
    default:
      return "flea_die";
  }
}

/** Applies (or max-refreshes) the owner's current chill to an enemy. */
function applyChillToEnemy(enemy: Enemy, owner: Penguin | null): void {
  if (!owner) return;
  const stats = computeStats(owner.equipped);
  if (!(stats.chillFactor > 0) || !(stats.chillDuration > 0)) return;
  if (enemy.chillTimer <= 0) {
    enemy.chillFactor = stats.chillFactor;
    enemy.chillTimer = stats.chillDuration;
  } else {
    enemy.chillFactor = Math.max(enemy.chillFactor, stats.chillFactor);
    enemy.chillTimer = Math.max(enemy.chillTimer, stats.chillDuration);
  }
}

/** Boss takes chill at half effect (BOSS_CHILL_MULT). */
function applyChillToBoss(boss: Boss, owner: Penguin | null): void {
  if (!owner) return;
  const stats = computeStats(owner.equipped);
  if (!(stats.chillFactor > 0) || !(stats.chillDuration > 0)) return;
  const factor = stats.chillFactor * BOSS_CHILL_MULT;
  if (!(factor > 0)) return;
  if (boss.chillTimer <= 0) {
    boss.chillFactor = factor;
    boss.chillTimer = stats.chillDuration;
  } else {
    boss.chillFactor = Math.max(boss.chillFactor, factor);
    boss.chillTimer = Math.max(boss.chillTimer, stats.chillDuration);
  }
}

function applyEnemyKnockback(enemy: Enemy, dirX: number, dirY: number, strength: number): void {
  if (!(strength > 0)) return;
  const len = Math.hypot(dirX, dirY);
  if (len <= 1e-9) return;
  enemy.knockX = (dirX / len) * strength;
  enemy.knockY = (dirY / len) * strength;
}

/** Removes a dead enemy, counts the kill, emits its death event and maybe drops a mote. */
function killEnemy(state: RunState, enemy: Enemy, events: SimEvent[]): void {
  const index = state.enemies.indexOf(enemy);
  if (index >= 0) state.enemies.splice(index, 1);
  state.kills += 1;
  emitEvent(state, events, deathEventForEnemy(enemy), enemy.x, enemy.y);
  if (enemy.type === "thief" && enemy.stealing) {
    state.motes.push({ id: state.nextId++, x: enemy.x, y: enemy.y, ttl: MOTE_TTL });
  }
  // Defensive: keep the reference in sync in case killEnemy is ever called twice.
  if (enemy.hp > 0) enemy.hp = 0;
}

function damageEnemy(
  state: RunState,
  enemy: Enemy,
  amount: number,
  owner: Penguin | null,
  events: SimEvent[],
): void {
  if (enemy.hp <= 0) return;
  applyChillToEnemy(enemy, owner);
  enemy.hp -= amount;
  if (enemy.hp <= 0) {
    enemy.hp = 0;
    killEnemy(state, enemy, events);
  }
}

function damageBoss(
  state: RunState,
  boss: Boss,
  amount: number,
  owner: Penguin | null,
  events: SimEvent[],
): boolean {
  if (boss.state === "dead" || boss.hp <= 0) return false;
  applyChillToBoss(boss, owner);
  boss.hp -= amount;
  if (boss.hp > 0) return false;
  boss.hp = 0;
  boss.state = "dead";
  state.kills += 1;
  emitEvent(state, events, "boss_die", boss.x, boss.y);
  return true;
}

interface BossKillBox {
  value: boolean;
}

type HitTarget =
  | { type: "enemy"; enemy: Enemy; x: number; y: number; dist: number }
  | { type: "boss"; boss: Boss; x: number; y: number; dist: number };

function collectProjectileTargets(state: RunState, proj: Projectile): HitTarget[] {
  const targets: HitTarget[] = [];
  for (const enemy of state.enemies) {
    if (enemy.hp <= 0) continue;
    if (proj.hitIds.includes(enemy.id)) continue;
    const d = Math.hypot(enemy.x - proj.x, enemy.y - proj.y);
    if (d <= proj.radius + ENEMY_RADIUS) {
      targets.push({ type: "enemy", enemy, x: enemy.x, y: enemy.y, dist: d });
    }
  }
  const boss = state.boss;
  if (isBossTargetable(boss) && !proj.hitIds.includes(BOSS_TARGET_ID)) {
    const d = Math.hypot(boss.x - proj.x, boss.y - proj.y);
    if (d <= proj.radius + BOSS_RADIUS) {
      targets.push({ type: "boss", boss, x: boss.x, y: boss.y, dist: d });
    }
  }
  targets.sort((a, b) => a.dist - b.dist);
  return targets;
}

/** Applies one projectile hit to an enemy or the boss. Returns true if the boss died. */
function applyProjectileHit(
  state: RunState,
  proj: Projectile,
  target: HitTarget,
  dirX: number,
  dirY: number,
  events: SimEvent[],
): boolean {
  const owner =
    proj.ownerId !== null ? (state.penguins.find((p) => p.id === proj.ownerId) ?? null) : null;
  const hitType = hitEventForProjectile(proj.kind);

  if (target.type === "enemy") {
    const enemy = target.enemy;
    if (enemy.hp <= 0 || !state.enemies.includes(enemy)) return false;
    emitEvent(state, events, hitType, target.x, target.y);
    emitEvent(state, events, "enemy_hit", target.x, target.y, proj.damage);
    applyEnemyKnockback(enemy, dirX, dirY, proj.knockback);
    damageEnemy(state, enemy, proj.damage, owner, events);
    return false;
  }

  const boss = target.boss;
  if (boss.state === "dead" || boss.hp <= 0) return false;
  emitEvent(state, events, hitType, target.x, target.y);
  emitEvent(state, events, "enemy_hit", target.x, target.y, proj.damage);
  // Boss is immune to knockback.
  return damageBoss(state, boss, proj.damage, owner, events);
}

/** Advances one projectile. Returns true when it should be removed from state.projectiles. */
function updateProjectile(
  state: RunState,
  proj: Projectile,
  dt: number,
  events: SimEvent[],
  bossKilled: BossKillBox,
): boolean {
  if (proj.team === "enemy") {
    return updateFrostball(state, proj, dt, events);
  }

  if (proj.kind === "fish") {
    if (proj.fishPhase === "out") {
      proj.x += proj.vx * dt;
      proj.y += proj.vy * dt;
      proj.traveled += proj.speed * dt;
      proj.ttl -= dt;
      if (proj.traveled >= proj.maxRange || proj.ttl <= 0) {
        // Turn around: new pass, so hitIds is cleared.
        proj.fishPhase = "back";
        proj.hitIds = [];
        proj.traveled = 0;
        proj.ttl = FISH_RETURN_TTL;
        proj.maxTtl = FISH_RETURN_TTL;
        proj.speed = FISH_RETURN_SPEED;
        proj.maxRange = 0;
      }
    } else {
      const owner =
        proj.ownerId !== null ? state.penguins.find((p) => p.id === proj.ownerId) : undefined;
      if (!owner) return true;
      const dx = owner.x - proj.x;
      const dy = owner.y - proj.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= FISH_DESPAWN_DISTANCE) return true;
      const nx = dx / dist;
      const ny = dy / dist;
      proj.vx = nx * FISH_RETURN_SPEED;
      proj.vy = ny * FISH_RETURN_SPEED;
      proj.x += proj.vx * dt;
      proj.y += proj.vy * dt;
      proj.traveled += FISH_RETURN_SPEED * dt;
      proj.ttl -= dt;
      if (proj.ttl <= 0) return true;
    }
  } else {
    proj.x += proj.vx * dt;
    proj.y += proj.vy * dt;
    proj.traveled += proj.speed * dt;
    proj.ttl -= dt;
    if (proj.ttl <= 0 || proj.traveled >= proj.maxRange) return true;
  }

  const targets = collectProjectileTargets(state, proj);
  if (targets.length > 0) {
    const vlen = Math.hypot(proj.vx, proj.vy);
    const dirX = vlen > 1e-9 ? proj.vx / vlen : 0;
    const dirY = vlen > 1e-9 ? proj.vy / vlen : 0;
    for (const target of targets) {
      if (target.type === "enemy") {
        if (target.enemy.hp <= 0 || !state.enemies.includes(target.enemy)) continue;
        if (proj.hitIds.includes(target.enemy.id)) continue;
      } else {
        if (target.boss.state === "dead" || target.boss.hp <= 0) continue;
        if (proj.hitIds.includes(BOSS_TARGET_ID)) continue;
      }
      if (applyProjectileHit(state, proj, target, dirX, dirY, events)) {
        bossKilled.value = true;
      }
      proj.hitIds.push(target.type === "enemy" ? target.enemy.id : BOSS_TARGET_ID);
      if (proj.pierceLeft > 0) {
        proj.pierceLeft -= 1;
      } else {
        return true;
      }
    }
  }

  if (proj.kind === "fish" && proj.fishPhase === "back") {
    const owner =
      proj.ownerId !== null ? state.penguins.find((p) => p.id === proj.ownerId) : undefined;
    if (!owner) return true;
    if (Math.hypot(owner.x - proj.x, owner.y - proj.y) <= FISH_DESPAWN_DISTANCE) return true;
  }

  return false;
}

/** Enemy frostball: hits the first active penguin it overlaps and is removed. */
function updateFrostball(
  state: RunState,
  proj: Projectile,
  dt: number,
  events: SimEvent[],
): boolean {
  proj.x += proj.vx * dt;
  proj.y += proj.vy * dt;
  proj.traveled += proj.speed * dt;
  proj.ttl -= dt;
  if (proj.ttl <= 0 || proj.traveled >= proj.maxRange) return true;

  const vlen = Math.hypot(proj.vx, proj.vy);
  const dirX = vlen > 1e-9 ? proj.vx / vlen : 0;
  const dirY = vlen > 1e-9 ? proj.vy / vlen : 0;
  const reach = proj.radius + PENGUIN_RADIUS;
  for (const penguin of state.penguins) {
    if (!isActivePenguin(penguin)) continue;
    const d = Math.hypot(penguin.x - proj.x, penguin.y - proj.y);
    if (d > reach) continue;
    damagePenguin(state, penguin, proj.damage, events);
    if (proj.knockback > 0) {
      penguin.knockX = dirX * proj.knockback;
      penguin.knockY = dirY * proj.knockback;
    }
    emitEvent(state, events, "frostball_hit", penguin.x, penguin.y);
    return true;
  }
  return false;
}

interface MeleeVictim {
  type: "enemy" | "boss";
  enemy?: Enemy;
  boss?: Boss;
  x: number;
  y: number;
  dirX: number;
  dirY: number;
}

/** Instant 180° arc melee swing, hitting every enemy/boss in front within edge range. */
function performMelee(
  state: RunState,
  penguin: Penguin,
  spec: AttackSpec,
  dirX: number,
  dirY: number,
  events: SimEvent[],
  bossKilled: BossKillBox,
): void {
  const halfArc = spec.meleeArc / 2;
  const minDot = Math.cos(halfArc) - 1e-9;
  const victims: MeleeVictim[] = [];

  const inArc = (dx: number, dy: number, d: number): boolean => {
    if (d <= 1e-9) return true;
    return (dx * dirX + dy * dirY) / d >= minDot;
  };

  for (const enemy of state.enemies) {
    if (enemy.hp <= 0) continue;
    const dx = enemy.x - penguin.x;
    const dy = enemy.y - penguin.y;
    const d = Math.hypot(dx, dy);
    if (d > spec.range + ENEMY_RADIUS) continue;
    if (!inArc(dx, dy, d)) continue;
    victims.push({ type: "enemy", enemy, x: enemy.x, y: enemy.y, dirX: dx, dirY: dy });
  }
  const boss = state.boss;
  if (isBossTargetable(boss)) {
    const dx = boss.x - penguin.x;
    const dy = boss.y - penguin.y;
    const d = Math.hypot(dx, dy);
    if (d <= spec.range + BOSS_RADIUS && inArc(dx, dy, d)) {
      victims.push({ type: "boss", boss, x: boss.x, y: boss.y, dirX: dx, dirY: dy });
    }
  }

  for (const victim of victims) {
    if (victim.type === "enemy") {
      const enemy = victim.enemy;
      if (!enemy || enemy.hp <= 0 || !state.enemies.includes(enemy)) continue;
      emitEvent(state, events, "skillet_hit", victim.x, victim.y);
      emitEvent(state, events, "enemy_hit", victim.x, victim.y, spec.damage);
      applyEnemyKnockback(enemy, victim.dirX, victim.dirY, spec.knockback);
      damageEnemy(state, enemy, spec.damage, penguin, events);
    } else {
      const target = victim.boss;
      if (!target || target.state === "dead" || target.hp <= 0) continue;
      emitEvent(state, events, "skillet_hit", victim.x, victim.y);
      emitEvent(state, events, "enemy_hit", victim.x, victim.y, spec.damage);
      if (damageBoss(state, target, spec.damage, penguin, events)) {
        bossKilled.value = true;
      }
    }
  }
}

/** Spawns the full fan of projectiles for one attack copy around (dirX, dirY). */
function spawnProjectileFan(
  state: RunState,
  penguin: Penguin,
  spec: AttackSpec,
  dirX: number,
  dirY: number,
): void {
  if (spec.kind === "melee") return;
  const baseAngle = Math.atan2(dirY, dirX);
  const count = Math.max(1, spec.count);
  for (let i = 0; i < count; i++) {
    const offsetDeg = count > 1 ? -spec.spreadDeg / 2 + (spec.spreadDeg * i) / (count - 1) : 0;
    const angle = baseAngle + (offsetDeg * Math.PI) / 180;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const maxRange = spec.range;
    const ttl = maxRange / spec.speed;
    const projectile: Projectile = {
      id: state.nextId++,
      kind: spec.kind,
      team: "penguin",
      ownerId: penguin.id,
      x: penguin.x,
      y: penguin.y,
      vx: dx * spec.speed,
      vy: dy * spec.speed,
      speed: spec.speed,
      radius: spec.radius,
      damage: spec.damage,
      knockback: spec.knockback,
      ttl,
      maxTtl: ttl,
      traveled: 0,
      maxRange,
      pierceLeft: spec.pierce,
      hitIds: [],
      fishPhase: "out",
      attackKind: spec.weapon,
      startX: penguin.x,
      startY: penguin.y,
    };
    state.projectiles.push(projectile);
  }
}

/** Fires the basic attack (with Blizzard Volley extra copies on every 5th attack). */
function fireBasic(
  state: RunState,
  penguin: Penguin,
  spec: AttackSpec,
  stats: ItemStats,
  aimX: number,
  aimY: number,
  events: SimEvent[],
  bossKilled: BossKillBox,
): void {
  const baseAngle = Math.atan2(aimY, aimX);
  const volley = stats.sets.includes("flurry") && penguin.attackCount % 5 === 0;
  const rotations = volley ? [0, VOLLEY_ROTATION, -VOLLEY_ROTATION] : [0];

  // Cast cue fires once per attack; Blizzard Volley copies add no extra cast sound.
  emitEvent(state, events, castEventForWeapon(spec.weapon), penguin.x, penguin.y, baseAngle);

  for (const rotation of rotations) {
    const dir = rotate(aimX, aimY, rotation);
    if (spec.kind === "melee") {
      performMelee(state, penguin, spec, dir.x, dir.y, events, bossKilled);
    } else {
      spawnProjectileFan(state, penguin, spec, dir.x, dir.y);
    }
  }
}

/** Fires the secondary icicle attack. */
function fireIcicle(
  state: RunState,
  penguin: Penguin,
  spec: AttackSpec,
  aimX: number,
  aimY: number,
  events: SimEvent[],
): void {
  const baseAngle = Math.atan2(aimY, aimX);
  emitEvent(state, events, "icicle_cast", penguin.x, penguin.y, baseAngle);
  spawnProjectileFan(state, penguin, spec, aimX, aimY);
}

export function updateCombat(
  state: RunState,
  dt: number,
  events: SimEvent[],
): { bossKilled: boolean } {
  const bossKilled: BossKillBox = { value: false };

  // 1. Advance existing projectiles (projectiles spawned this tick start at the penguin).
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const proj = state.projectiles[i];
    if (!proj) continue;
    if (updateProjectile(state, proj, dt, events, bossKilled)) {
      state.projectiles.splice(i, 1);
    }
  }

  // 2. Penguins: cooldowns, auto-aim, firing.
  for (const penguin of state.penguins) {
    if (!isActivePenguin(penguin)) continue;

    penguin.basicCooldown = Math.max(0, penguin.basicCooldown - dt);
    penguin.icicleCooldown = Math.max(0, penguin.icicleCooldown - dt);
    penguin.attackAnimTimer = Math.max(0, penguin.attackAnimTimer - dt);

    const stats = computeStats(penguin.equipped);
    const basicSpec = getBasicAttack(stats);
    const icicleSpec = getIcicleAttack(stats);

    let firedBasic = false;
    if (penguin.basicCooldown <= TIME_EPS) {
      const target = findNearestTarget(
        state,
        penguin.x,
        penguin.y,
        basicSpec.range,
        basicSpec.kind === "melee",
      );
      if (target) {
        const aim = aimDirection(penguin, target.x, target.y);
        penguin.facingX = aim.x;
        penguin.facingY = aim.y;
        penguin.basicCooldown = 1 / basicSpec.rate;
        penguin.attackCount += 1;
        penguin.attackAnimTimer = ATTACK_ANIM_TIME;
        penguin.attackAnimKind = basicSpec.weapon as WeaponId;
        fireBasic(state, penguin, basicSpec, stats, aim.x, aim.y, events, bossKilled);
        firedBasic = true;
      }
    }

    if (icicleSpec && penguin.icicleCooldown <= TIME_EPS) {
      const target = findNearestTarget(state, penguin.x, penguin.y, icicleSpec.range, false);
      if (target) {
        const aim = aimDirection(penguin, target.x, target.y);
        if (!firedBasic) {
          penguin.facingX = aim.x;
          penguin.facingY = aim.y;
        }
        penguin.icicleCooldown = 1 / icicleSpec.rate;
        fireIcicle(state, penguin, icicleSpec, aim.x, aim.y, events);
      }
    }
  }

  return { bossKilled: bossKilled.value };
}
