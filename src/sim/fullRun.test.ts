/**
 * End-to-end simulation tests: automated bots play real seeded runs through the public
 * `step()` API, plus targeted scenarios that together exercise every simulation SFX trigger.
 *
 * Two bots live here, with different integrity guarantees:
 *
 * 1. `LegitBot` (the REAL full-run test) NEVER mutates state. It only produces `PlayerInput`s:
 *    it steers around obstacles, detours to campfires to warm up when heat runs low, picks
 *    offers in the igloo, walks into the exit, and fights the boss while standing on a
 *    campfire. Survival and victory are entirely due to the simulation rules.
 *
 * 2. `RunBot` (the fast phase-coverage SMOKE bot) is intentionally non-representative: it
 *    uses a clearly labelled TEST-ONLY survival cheat (`testOnlyTopUpHeat`, a state
 *    mutation) to keep the deterministic coverage walk short and immune to balance swings.
 *    It must not be cited as evidence of survival balance. Targeted coverage scenarios
 *    also use test-only heat top-ups to keep their scripted event setups short.
 */

import { describe, expect, it } from "vite-plus/test";
import {
  CHEST_RANGE,
  COLLAPSE_TIME,
  FIRE_RADIUS,
  PENGUIN_RADIUS,
  SHAMAN_CAST_INTERVAL,
  SHELTER_RADIUS,
  STEP_DT,
} from "./constants";
import { createRun } from "./createRun";
import { computeStats, getBasicAttack } from "./items";
import { checkIglooEntry, enterIgloo, updateCollapse } from "./phases";
import { distance } from "./math";
import { step } from "./step";
import type {
  Enemy,
  EnemyType,
  Equipment,
  Penguin,
  PlayerInput,
  RunState,
  SimEvent,
  SimEventType,
} from "./types";

const DT = STEP_DT;
/** Seed for the fast smoke walk (test-only heat assist; see header). */
const SMOKE_SEED = 20261229;
/**
 * Seed for the legitimate, no-mutation full solo run (see header).
 * Measured result with LegitBot: 4857 ticks / 161.90 s sim, 23 kills, 3 igloos, victory
 * (equipped Snowflake Charm + Hot Skillet, so the melee boss-at-fire path is exercised too).
 */
const LEGIT_SEED = 20261229;

/**
 * Exhaustive event-type registry: `satisfies Record<SimEventType, true>` makes this fail
 * to compile if a new SimEventType is added without listing it here, so the coverage test
 * below can never silently miss a new event type.
 */
const ALL_EVENT_TYPES = {
  throw: true,
  snowball_hit: true,
  icicle_cast: true,
  icicle_hit: true,
  shard_cast: true,
  skillet_swing: true,
  skillet_hit: true,
  fish_throw: true,
  fish_hit: true,
  slush_cast: true,
  enemy_hit: true,
  flea_die: true,
  thief_steal: true,
  thief_die: true,
  shaman_cast: true,
  frostball_hit: true,
  shaman_die: true,
  heat_mote: true,
  boss_roar: true,
  boss_charge: true,
  boss_slam: true,
  boss_summon: true,
  storm_surge: true,
  boss_die: true,
  pickup: true,
  swap: true,
  chest_open: true,
  exit_timer: true,
  exit_fire: true,
  collapse: true,
  downed: true,
  frozen: true,
  thaw: true,
  freeze_warning: true,
  carry: true,
  drop: true,
  victory: true,
  wipe: true,
} satisfies Record<SimEventType, true>;

const ALL_EVENT_TYPE_LIST: readonly SimEventType[] = Object.keys(ALL_EVENT_TYPES) as SimEventType[];

// ---------------------------------------------------------------------------
// Input helpers
// ---------------------------------------------------------------------------

function neutralInput(): PlayerInput {
  return { seq: 0, moveX: 0, moveY: 0, interact: false };
}

function neutralAll(state: RunState): Record<number, PlayerInput> {
  const out: Record<number, PlayerInput> = {};
  for (const p of state.penguins) out[p.id] = neutralInput();
  return out;
}

/**
 * Convert a desired ground direction (dx, dy) into a screen-relative stick input
 * (inverse of `screenInputToGround`: sx = 32(ux - uy), sy = 16(ux + uy)).
 */
function groundDirInput(dx: number, dy: number, interact = false): PlayerInput {
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return { seq: 0, moveX: 0, moveY: 0, interact };
  const ux = dx / len;
  const uy = dy / len;
  let sx = 32 * (ux - uy);
  let sy = 16 * (ux + uy);
  const sl = Math.hypot(sx, sy);
  if (sl > 1) {
    sx /= sl;
    sy /= sl;
  }
  return { seq: 0, moveX: sx, moveY: sy, interact };
}

function pressInput(interact: boolean): PlayerInput {
  return { seq: 0, moveX: 0, moveY: 0, interact };
}

/**
 * Test-only survival helper: top active penguins' heat back up to maxHeat when below
 * `threshold`. Used by the automated bot/scenarios to keep long runs deterministic.
 */
function testOnlyTopUpHeat(state: RunState, threshold = 45): void {
  for (const p of state.penguins) {
    if ((p.state === "normal" || p.state === "carrying") && p.heat < threshold) {
      p.heat = p.maxHeat;
    }
  }
}

function collect(events: SimEvent[], into: SimEventType[] | Set<SimEventType>): void {
  for (const e of events) {
    if (into instanceof Set) into.add(e.type);
    else into.push(e.type);
  }
}

// ---------------------------------------------------------------------------
// Automated run bot
// ---------------------------------------------------------------------------

class RunBot {
  private mem = new Map<
    number,
    {
      bestDist: number;
      stallTime: number;
      detourTime: number;
      detourSign: number;
      prevInteract: boolean;
    }
  >();

  private readonly topUpThreshold: number;

  constructor(topUpThreshold = 45) {
    this.topUpThreshold = topUpThreshold;
  }

  private memFor(id: number) {
    let m = this.mem.get(id);
    if (!m) {
      m = { bestDist: Infinity, stallTime: 0, detourTime: 0, detourSign: 1, prevInteract: false };
      this.mem.set(id, m);
    }
    return m;
  }

  inputs(state: RunState): Record<number, PlayerInput> {
    if (this.topUpThreshold > 0) testOnlyTopUpHeat(state, this.topUpThreshold);
    switch (state.phase) {
      case "field":
        return this.fieldInputs(state);
      case "igloo_interior":
        return this.interiorInputs(state);
      case "boss":
        return this.bossInputs(state);
      default:
        return neutralAll(state);
    }
  }

  /** Walk to the igloo door, steering around obstacles with repulsion + stall detours. */
  private fieldInputs(state: RunState): Record<number, PlayerInput> {
    const out = neutralAll(state);
    const door = state.layout.door;
    for (const p of state.penguins) {
      if (p.state !== "normal" && p.state !== "carrying") continue;
      const m = this.memFor(p.id);
      const d = Math.hypot(door.x - p.x, door.y - p.y);
      if (d <= 0.12) {
        m.bestDist = d;
        m.stallTime = 0;
        m.detourTime = 0;
        continue;
      }
      let dx = (door.x - p.x) / d;
      let dy = (door.y - p.y) / d;

      // Stall detour: rotate the desired direction while sliding around an obstacle.
      if (m.detourTime > 0) {
        m.detourTime -= DT;
        const a = m.detourSign * 1.2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const rx = dx * c - dy * s;
        const ry = dx * s + dy * c;
        dx = rx;
        dy = ry;
      }

      // Obstacle repulsion.
      let fx = dx;
      let fy = dy;
      let nearest: { x: number; y: number; d: number } | null = null;
      for (const o of state.layout.obstacles) {
        const ox = p.x - o.x;
        const oy = p.y - o.y;
        const od = Math.hypot(ox, oy);
        const clear = o.radius + 0.45;
        const range = clear + 1.8;
        if (od < range && (!nearest || od - clear < nearest.d)) {
          nearest = { x: o.x, y: o.y, d: od - clear };
        }
        if (od > range || od < 1e-9) continue;
        const nx = ox / od;
        const ny = oy / od;
        const w = Math.min(1, (range - od) / 1.8 + 0.15);
        const strength = 0.4 + w * 2.4;
        fx += nx * strength;
        fy += ny * strength;
      }

      // If the blended force cancels (head-on obstacle), slide tangentially around it.
      let fl = Math.hypot(fx, fy);
      if (fl < 0.3) {
        if (nearest && nearest.d < 2.0) {
          const ox = p.x - nearest.x;
          const oy = p.y - nearest.y;
          const ol = Math.hypot(ox, oy) || 1;
          const nx = ox / ol;
          const ny = oy / ol;
          let tx = -ny;
          let ty = nx;
          const along = dx * tx + dy * ty;
          if (along < -0.01 || (Math.abs(along) <= 0.01 && m.detourSign < 0)) {
            tx = -tx;
            ty = -ty;
          }
          fx = tx;
          fy = ty;
        } else {
          fx = dx;
          fy = dy;
        }
        fl = Math.hypot(fx, fy) || 1;
      }

      // Stall detection: if best distance has not improved for a while, detour.
      if (d < m.bestDist - 0.05) {
        m.bestDist = d;
        m.stallTime = 0;
      } else {
        m.stallTime += DT;
        if (m.stallTime > 0.4 && m.detourTime <= 0) {
          m.detourSign = m.detourSign === 1 ? -1 : 1;
          m.detourTime = 0.7;
          m.stallTime = 0;
          m.bestDist = d;
        }
      }

      out[p.id] = groundDirInput(fx / fl, fy / fl);
    }
    return out;
  }

  /** Pick one personal offer per penguin, then gather in the exit zone. */
  private interiorInputs(state: RunState): Record<number, PlayerInput> {
    const out = neutralAll(state);
    const interior = state.interior;
    if (!interior) return out;
    const ex = interior.exit.x + interior.exit.w / 2;
    const ey = interior.exit.y + interior.exit.h / 2;
    for (const p of state.penguins) {
      if (p.state !== "normal" && p.state !== "carrying") continue;
      const m = this.memFor(p.id);
      const offers = state.groundItems.filter((g) => g.kind === "offer" && g.ownerId === p.id);
      let target: { x: number; y: number } | null = null;
      let wantInteract = false;
      if (offers.length > 0) {
        let best = offers[0]!;
        let bestD = Math.hypot(best.x - p.x, best.y - p.y);
        for (const o of offers) {
          const d = Math.hypot(o.x - p.x, o.y - p.y);
          if (d < bestD) {
            best = o;
            bestD = d;
          }
        }
        if (bestD <= 0.8) wantInteract = true;
        else target = best;
      } else {
        const dExit = Math.hypot(ex - p.x, ey - p.y);
        if (dExit > 0.2) target = { x: ex, y: ey };
      }

      if (wantInteract) {
        const press = !m.prevInteract;
        m.prevInteract = press;
        out[p.id] = pressInput(press);
      } else if (target) {
        m.prevInteract = false;
        out[p.id] = groundDirInput(target.x - p.x, target.y - p.y);
      } else {
        m.prevInteract = false;
      }
    }
    return out;
  }

  /** Hold a campfire at the arena edge and let auto-aim shoot the boss. */
  private bossInputs(state: RunState): Record<number, PlayerInput> {
    return botBossInputs(state);
  }
}

interface RunResult {
  state: RunState;
  eventTypes: SimEventType[];
  events: SimEvent[];
  ticks: number;
}

/** Smoke run: uses the TEST-ONLY heat top-up assist in `RunBot` (not a balance proof). */
function runSmokeBot(seed: number, maxTicks = 30000): RunResult {
  const state = createRun({ seed, players: [{ name: "Bot", colorIndex: 0 }] });
  const bot = new RunBot(45);
  const events: SimEvent[] = [];
  const eventTypes: SimEventType[] = [];
  let ticks = 0;
  while (state.phase !== "results" && ticks < maxTicks) {
    const tickEvents = step(state, bot.inputs(state), DT);
    events.push(...tickEvents);
    collect(tickEvents, eventTypes);
    ticks++;
  }
  return { state, eventTypes, events, ticks };
}

// ---------------------------------------------------------------------------
// Legitimate bot: inputs only, NO state mutation (no heat cheats)
// ---------------------------------------------------------------------------

interface BotMem {
  /** Side preference for rounding obstacles (+1 / -1); keeps steering from oscillating. */
  detourSign: number;
  prevInteract: boolean;
}

interface WarmSpot {
  x: number;
  y: number;
  radius: number;
}

function botMemFor(mem: Map<number, BotMem>, id: number): BotMem {
  let m = mem.get(id);
  if (!m) {
    m = { detourSign: 1, prevInteract: false };
    mem.set(id, m);
  }
  return m;
}

/** True if a straight walk of `length` from p in direction (ux, uy) would scrape an obstacle. */
function rayBlocked(state: RunState, p: Penguin, ux: number, uy: number, length: number): boolean {
  const pad = 0.12;
  for (const o of state.layout.obstacles) {
    const ox = o.x - p.x;
    const oy = o.y - p.y;
    const t = Math.max(0, Math.min(length, ox * ux + oy * uy));
    const cx = p.x + ux * t;
    const cy = p.y + uy * t;
    if (Math.hypot(o.x - cx, o.y - cy) < o.radius + PENGUIN_RADIUS + pad) return true;
  }
  return false;
}

/**
 * LegitBot steering: local raycast fan around the desired direction. If the direct path is
 * clear for a short lookahead, walk straight; otherwise pick the smallest angular deviation
 * on a consistently remembered side whose ray is clear (no jitter/oscillation). Returns null
 * once within `arrivalEps` of the target. Reads state only and returns a PlayerInput.
 */
function steerWithObstacles(
  state: RunState,
  p: Penguin,
  tx: number,
  ty: number,
  m: BotMem,
  arrivalEps: number,
): PlayerInput | null {
  const dx = tx - p.x;
  const dy = ty - p.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= arrivalEps) return null;
  const ux = dx / dist;
  const uy = dy / dist;
  const look = Math.min(2.8, dist);
  if (!rayBlocked(state, p, ux, uy, look)) {
    return groundDirInput(ux, uy);
  }

  const side = m.detourSign >= 0 ? 1 : -1;
  const offsets: number[] = [];
  for (let k = 1; k <= 9; k++) {
    offsets.push(side * k * 0.26);
    offsets.push(-side * k * 0.26);
  }
  for (const len of [look, Math.min(1.1, dist)]) {
    for (const a of offsets) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      const nx = ux * c - uy * s;
      const ny = ux * s + uy * c;
      if (!rayBlocked(state, p, nx, ny, len)) {
        // Keep rounding obstacles on the same side until the direct path is clear again.
        m.detourSign = a >= 0 ? side : -side;
        return groundDirInput(nx, ny);
      }
    }
  }
  return groundDirInput(ux, uy);
}

/** Interior inputs shared by both bots: one offer each, then the exit zone. */
function legitInteriorInputs(
  state: RunState,
  mem: Map<number, BotMem>,
): Record<number, PlayerInput> {
  const out = neutralAll(state);
  const interior = state.interior;
  if (!interior) return out;
  const ex = interior.exit.x + interior.exit.w / 2;
  const ey = interior.exit.y + interior.exit.h / 2;
  for (const p of state.penguins) {
    if (p.state !== "normal" && p.state !== "carrying") continue;
    const m = botMemFor(mem, p.id);
    const offers = state.groundItems.filter((g) => g.kind === "offer" && g.ownerId === p.id);
    let target: { x: number; y: number } | null = null;
    let wantInteract = false;
    if (offers.length > 0) {
      let best = offers[0]!;
      let bestD = Math.hypot(best.x - p.x, best.y - p.y);
      for (const o of offers) {
        const d = Math.hypot(o.x - p.x, o.y - p.y);
        if (d < bestD) {
          best = o;
          bestD = d;
        }
      }
      if (bestD <= 0.8) wantInteract = true;
      else target = best;
    } else {
      const dExit = Math.hypot(ex - p.x, ey - p.y);
      if (dExit > 0.2) target = { x: ex, y: ey };
    }
    if (wantInteract) {
      const press = !m.prevInteract;
      m.prevInteract = press;
      out[p.id] = pressInput(press);
    } else if (target) {
      m.prevInteract = false;
      out[p.id] = groundDirInput(target.x - p.x, target.y - p.y);
    } else {
      m.prevInteract = false;
    }
  }
  return out;
}

/** Boss inputs shared by both bots: hold the nearest arena campfire, shoot automatically. */
function botBossInputs(state: RunState): Record<number, PlayerInput> {
  const out = neutralAll(state);
  const fires = state.bossFires ?? [];
  if (fires.length === 0) return out;
  const boss = state.boss;
  for (const p of state.penguins) {
    if (p.state !== "normal" && p.state !== "carrying") continue;
    let best = fires[0]!;
    let bestD = Math.hypot(best.x - p.x, best.y - p.y);
    for (const f of fires) {
      const d = Math.hypot(f.x - p.x, f.y - p.y);
      if (d < bestD) {
        best = f;
        bestD = d;
      }
    }
    // Hold point: the fire centre for ranged loadouts (the boss stops at the fire edge,
    // inside every ranged attack's reach). For the melee Hot Skillet, hold 2.4 tiles from
    // the fire centre toward the boss — still inside the 3.0 fire radius for regen, and
    // close enough (~2.1 tiles) for the skillet's 2.3 + 1.5 edge reach to connect.
    let hx = best.x;
    let hy = best.y;
    const basic = getBasicAttack(computeStats(p.equipped));
    if (basic.kind === "melee" && boss && boss.hp > 0 && boss.state !== "dead") {
      const dx = boss.x - best.x;
      const dy = boss.y - best.y;
      const bl = Math.hypot(dx, dy);
      if (bl > 1e-9) {
        hx = best.x + (dx / bl) * 2.4;
        hy = best.y + (dy / bl) * 2.4;
      }
    }
    if (Math.hypot(hx - p.x, hy - p.y) > 0.35) {
      out[p.id] = groundDirInput(hx - p.x, hy - p.y);
    }
  }
  return out;
}

/**
 * Legitimate full-run bot. It NEVER touches penguin heat/state: it only returns
 * PlayerInputs. Field behavior:
 *   - walk toward the igloo door;
 *   - whenever heat < 58 % of maxHeat, detour to the campfire (or shelter fallback) that
 *     minimizes `dist(me → warm spot) + dist(warm spot → door)`;
 *   - stand at that fire, letting regen (and auto-aim clearing enemies at the fire edge)
 *     restore heat to ≥ 92 %, then resume walking to the door;
 *   - interior: pick one offer, walk to the exit zone;
 *   - boss: stand on an arena campfire, which replaces drain with +8 heat/s and keeps
 *     enemies/boss outside fire contact range while snowballs kill the Colossus.
 */
class LegitBot {
  private mem = new Map<number, BotMem>();
  private warmTarget = new Map<number, WarmSpot | null>();

  inputs(state: RunState): Record<number, PlayerInput> {
    switch (state.phase) {
      case "field":
        return this.fieldInputs(state);
      case "igloo_interior":
        return legitInteriorInputs(state, this.mem);
      case "boss":
        return botBossInputs(state);
      default:
        return neutralAll(state);
    }
  }

  private pickWarmSpot(
    state: RunState,
    p: Penguin,
    door: { x: number; y: number },
  ): WarmSpot | null {
    let best: WarmSpot | null = null;
    let bestCost = Infinity;
    for (const f of state.layout.fires) {
      const cost = Math.hypot(f.x - p.x, f.y - p.y) + Math.hypot(door.x - f.x, door.y - f.y);
      if (cost < bestCost) {
        bestCost = cost;
        best = { x: f.x, y: f.y, radius: FIRE_RADIUS };
      }
    }
    if (!best) {
      for (const s of state.layout.shelters) {
        const cost = Math.hypot(s.x - p.x, s.y - p.y) + Math.hypot(door.x - s.x, door.y - s.y);
        if (cost < bestCost) {
          bestCost = cost;
          best = { x: s.x, y: s.y, radius: SHELTER_RADIUS };
        }
      }
    }
    return best;
  }

  private fieldInputs(state: RunState): Record<number, PlayerInput> {
    const out = neutralAll(state);
    const door = state.layout.door;
    for (const p of state.penguins) {
      if (p.state !== "normal" && p.state !== "carrying") continue;
      const m = botMemFor(this.mem, p.id);
      const dDoor = Math.hypot(door.x - p.x, door.y - p.y);
      let warm = this.warmTarget.get(p.id) ?? null;

      // Low heat → choose a warming detour. Hysteresis: start warming at < 50 % heat and
      // stay until the distance-based exit threshold (always > 50 %) is reached, so the
      // bot can never alternate between "leave fire" and "return to fire" in one place.
      // Never abort the final approach for a fire detour: within ~6 tiles just push on.
      if (!warm && p.heat < 0.5 * p.maxHeat && dDoor > 6) {
        warm = this.pickWarmSpot(state, p, door);
        this.warmTarget.set(p.id, warm);
      }

      if (warm) {
        const dWarm = Math.hypot(warm.x - p.x, warm.y - p.y);
        const insideRegen = dWarm <= warm.radius - 0.35;
        // Only warm enough to finish the remaining trek (drain scales with remaining
        // distance); waiting for 100 % lets late-leg enemies pile up at the fire edge.
        const needFrac = Math.min(0.88, Math.max(0.55, 0.28 + 0.013 * dDoor));
        if (insideRegen && p.heat >= needFrac * p.maxHeat) {
          // Warm enough: resume the trek to the door.
          this.warmTarget.set(p.id, null);
          warm = null;
        } else {
          if (dWarm <= 0.3) {
            // Stand on the fire centre (regen replaces drain; enemies stay outside).
            out[p.id] = neutralInput();
          } else {
            const inp = steerWithObstacles(state, p, warm.x, warm.y, m, 0.25);
            if (inp) out[p.id] = inp;
          }
          continue;
        }
      }

      const inp = steerWithObstacles(state, p, door.x, door.y, m, 0.12);
      if (inp) out[p.id] = inp;
    }
    return out;
  }
}

/** Legitimate run: only `step(state, LegitBot.inputs(state))`; zero state mutation. */
function runLegitBot(seed: number, maxTicks = 30000): RunResult {
  const state = createRun({ seed, players: [{ name: "Legit", colorIndex: 0 }] });
  const bot = new LegitBot();
  const events: SimEvent[] = [];
  const eventTypes: SimEventType[] = [];
  let ticks = 0;
  while (state.phase !== "results" && ticks < maxTicks) {
    const tickEvents = step(state, bot.inputs(state), DT);
    events.push(...tickEvents);
    collect(tickEvents, eventTypes);
    ticks++;
  }
  return { state, eventTypes, events, ticks };
}

// ---------------------------------------------------------------------------
// Targeted coverage scenarios
// ---------------------------------------------------------------------------

/** Controlled empty field far from the igloo, with spawning disabled per penguin. */
function controlledState(n: number, seed: number): RunState {
  const state = createRun({
    seed,
    players: Array.from({ length: n }, (_, i) => ({ name: `S${i + 1}`, colorIndex: i })),
  });
  state.layout = {
    leg: 1,
    seed,
    start: { x: 100, y: 2000 },
    igloo: { x: 100, y: 2000 },
    iglooDist: 100,
    door: { x: 100, y: 1997.4 },
    fires: [],
    shelters: [],
    obstacles: [],
    decorations: [],
    fieldChest: null,
  };
  state.enemies = [];
  state.projectiles = [];
  return state;
}

function dummyEnemy(id: number, type: EnemyType, x: number, y: number, hp: number): Enemy {
  return {
    id,
    type,
    x,
    y,
    hp,
    maxHp: Math.max(hp, type === "flea" ? 20 : type === "thief" ? 40 : 80),
    state: "chase",
    targetId: null,
    attackTimer: type === "shaman" ? SHAMAN_CAST_INTERVAL : 0,
    fleeTimer: 0,
    stealing: false,
    telegraph: false,
    knockX: 0,
    knockY: 0,
    chillFactor: 0,
    chillTimer: 0,
    farTimer: 0,
    isAdd: false,
  };
}

/** All five attack styles hit durable targets, producing every weapon cast/hit event. */
function weaponsScenario(seen: Set<SimEventType>): void {
  const state = controlledState(6, 2468);
  const loadouts: { item: string; dist: number }[] = [
    { item: "hot_skillet", dist: 1.4 },
    { item: "frostbite_gauntlet", dist: 4.0 },
    { item: "frozen_fish", dist: 5.0 },
    { item: "slush_slinger", dist: 3.0 },
    { item: "icicle_necklace", dist: 8.0 }, // necklace in neck, default snowball
    { item: "none", dist: 8.0 }, // plain snowball
  ];
  state.penguins.forEach((p, i) => {
    p.x = i * 60;
    p.y = 0;
    p.spawnTimer = 99999;
    p.heat = 100;
    const loadout = loadouts[i]!;
    if (loadout.item === "icicle_necklace") {
      p.equipped.neck = "icicle_necklace";
    } else if (loadout.item !== "none") {
      p.equipped.hands = loadout.item as Equipment["hands"];
    }
    state.enemies.push(dummyEnemy(1000 + i, "flea", p.x + loadout.dist, p.y, 1_000_000));
  });

  for (let t = 0; t < 300; t++) {
    testOnlyTopUpHeat(state, 50);
    // The durable flea targets approach on their own, so neutral inputs suffice.
    collect(step(state, neutralAll(state), DT), seen);
  }
}

/** A thief latches, is killed while carrying stolen heat (drops a mote), and the mote is collected. */
function thiefScenario(seen: Set<SimEventType>): void {
  const state = controlledState(1, 1357);
  const p = state.penguins[0]!;
  p.x = 0;
  p.y = 0;
  p.spawnTimer = 99999;
  p.heat = 100;
  // Thief starts inside latch contact range with reduced HP (14): it latches on tick 1,
  // survives the first 10-damage snowball, and dies to the second while still fleeing
  // with stolen heat (stealing = true) so a Heat Mote drops.
  state.enemies.push(dummyEnemy(501, "thief", 0.85, 0, 14));

  for (let t = 0; t < 600; t++) {
    testOnlyTopUpHeat(state, 40);
    let input = neutralInput();
    const target =
      state.motes.length > 0
        ? state.motes[0]!
        : (state.groundItems.find((g) => g.kind === "dropped") ?? null);
    if (target) {
      const d = distance(p.x, p.y, target.x, target.y);
      if (d > 0.3) input = groundDirInput(target.x - p.x, target.y - p.y);
    }
    const ev = step(state, { [p.id]: input }, DT);
    collect(ev, seen);
    if (seen.has("heat_mote") && seen.has("thief_die") && seen.has("thief_steal")) break;
  }
  expect(seen.has("thief_steal")).toBe(true);
  expect(seen.has("thief_die")).toBe(true);
  expect(seen.has("heat_mote")).toBe(true);
}

/** A shaman telegraphs and casts a frostball that hits a stationary penguin; the shaman dies. */
function shamanScenario(seen: Set<SimEventType>): void {
  const state = controlledState(1, 97531);
  const p = state.penguins[0]!;
  p.x = 0;
  p.y = 0;
  p.spawnTimer = 99999;
  p.heat = 100;
  state.enemies.push(dummyEnemy(601, "shaman", 7, 0, 80));

  for (let t = 0; t < 900; t++) {
    testOnlyTopUpHeat(state, 40);
    const shaman = state.enemies.find((e) => e.type === "shaman");
    let input = neutralInput();
    if (shaman) {
      const d = distance(p.x, p.y, shaman.x, shaman.y);
      // Stay in snowball range (9) while the shaman holds its 6–8 tile band.
      if (d > 7.2) input = groundDirInput(shaman.x - p.x, shaman.y - p.y);
    }
    const ev = step(state, { [p.id]: input }, DT);
    collect(ev, seen);
    if (seen.has("shaman_cast") && seen.has("frostball_hit") && seen.has("shaman_die")) break;
  }
  expect(seen.has("shaman_cast")).toBe(true);
  expect(seen.has("frostball_hit")).toBe(true);
  expect(seen.has("shaman_die")).toBe(true);
}

/** downed → thaw at 1.5 s → second freeze (frozenSolid) → carry → drop. */
function thawCarryDropScenario(seen: Set<SimEventType>): void {
  const state = controlledState(2, 86420);
  const [p1, p2] = state.penguins as [Penguin, Penguin];
  p1.x = 0;
  p1.y = 0;
  p2.x = 0.8;
  p2.y = 0;
  p1.spawnTimer = 99999;
  p2.spawnTimer = 99999;
  p1.heat = 0.5;
  p2.heat = 100;

  // Phase A: p1 downs, p2 is within 1.2 tiles so the thaw completes after 1.5 s.
  let thawed = false;
  for (let t = 0; t < 300 && !thawed; t++) {
    if (p2.heat < 40) p2.heat = p2.maxHeat;
    const ev = step(state, { [p1.id]: neutralInput(), [p2.id]: neutralInput() }, DT);
    collect(ev, seen);
    if (ev.some((e) => e.type === "thaw")) thawed = true;
  }
  expect(seen.has("downed")).toBe(true);
  expect(thawed).toBe(true);
  expect(p1.state).toBe("normal");
  expect(p1.thawUsed).toBe(true);
  expect(p1.heat).toBeCloseTo(0.3 * p1.maxHeat, 5);

  // Phase B: freeze a second time in the same leg → frozenSolid.
  p1.heat = 0.2;
  let frozen = false;
  for (let t = 0; t < 120 && !frozen; t++) {
    if (p2.heat < 40) p2.heat = p2.maxHeat;
    const ev = step(state, { [p1.id]: neutralInput(), [p2.id]: neutralInput() }, DT);
    collect(ev, seen);
    frozen = ev.some((e) => e.type === "frozen");
  }
  expect(frozen).toBe(true);
  expect(p1.state).toBe("frozenSolid");
  expect(p1.carriedBy).toBeNull();

  // Phase C: p2 presses interact to carry, releases, presses again to drop.
  p2.heat = 100;
  let ev = step(state, { [p1.id]: neutralInput(), [p2.id]: pressInput(true) }, DT);
  collect(ev, seen);
  expect(ev.some((e) => e.type === "carry")).toBe(true);
  expect(p2.state).toBe("carrying");
  expect(p1.carriedBy).toBe(p2.id);

  ev = step(state, { [p1.id]: neutralInput(), [p2.id]: pressInput(false) }, DT);
  collect(ev, seen);
  ev = step(state, { [p1.id]: neutralInput(), [p2.id]: pressInput(true) }, DT);
  collect(ev, seen);
  expect(ev.some((e) => e.type === "drop")).toBe(true);
  expect(p2.state).toBe("normal");
  expect(p1.carriedBy).toBeNull();
  expect(p1.state).toBe("frozenSolid");

  expect(seen.has("freeze_warning")).toBe(true);
}

/** Offers (New + Swap), interior chest open, chest item pickup and exit through the real step(). */
function interiorInteractionsScenario(seen: Set<SimEventType>): void {
  const state = createRun({
    seed: 6060,
    players: [
      { name: "Full", colorIndex: 0 },
      { name: "Empty", colorIndex: 1 },
    ],
  });
  const [p1, p2] = state.penguins as [Penguin, Penguin];
  // penguin 1 has every slot filled → any pickup is a swap; penguin 2 has empty slots → "New".
  p1.equipped = {
    head: "bobble_beanie",
    neck: "warm_scarf",
    hands: "wool_mittens",
    body: "chunky_sweater",
    feet: "toasty_slippers",
  };
  const door = state.layout.door;
  p1.x = door.x;
  p1.y = door.y;
  p2.x = door.x + 0.05;
  p2.y = door.y;
  expect(checkIglooEntry(state)).toBe(true);
  const entryEvents: SimEvent[] = [];
  enterIgloo(state, entryEvents);
  collect(entryEvents, seen);

  const prev = new Map<number, boolean>();
  const interactive = (id: number, out: Record<number, PlayerInput>) => {
    const press = !(prev.get(id) ?? false);
    prev.set(id, press);
    out[id] = pressInput(press);
  };

  let guard = 0;
  while (state.phase === "igloo_interior" && guard++ < 6000) {
    const out = neutralAll(state);
    const interior = state.interior!;
    const ex = interior.exit.x + interior.exit.w / 2;
    const ey = interior.exit.y + interior.exit.h / 2;
    const chest = state.chests.find((c) => c.kind === "interior")!;

    // Penguin 2: pick an offer (New), then go to the exit.
    const offers2 = state.groundItems.filter((g) => g.kind === "offer" && g.ownerId === p2.id);
    if (offers2.length > 0) {
      const best = offers2.reduce((a, b) =>
        distance(p2.x, p2.y, a.x, a.y) <= distance(p2.x, p2.y, b.x, b.y) ? a : b,
      );
      if (distance(p2.x, p2.y, best.x, best.y) <= 0.8) interactive(p2.id, out);
      else out[p2.id] = groundDirInput(best.x - p2.x, best.y - p2.y);
    } else {
      prev.set(p2.id, false);
      if (distance(p2.x, p2.y, ex, ey) > 0.2) out[p2.id] = groundDirInput(ex - p2.x, ey - p2.y);
    }

    // Penguin 1: pick an offer (Swap) → open chest → pick a chest item (Swap) → exit.
    const offers1 = state.groundItems.filter((g) => g.kind === "offer" && g.ownerId === p1.id);
    const chestItems = state.groundItems.filter((g) => g.kind === "chest");
    const dChest = distance(p1.x, p1.y, chest.x, chest.y);
    if (offers1.length > 0) {
      const best = offers1.reduce((a, b) =>
        distance(p1.x, p1.y, a.x, a.y) <= distance(p1.x, p1.y, b.x, b.y) ? a : b,
      );
      if (distance(p1.x, p1.y, best.x, best.y) <= 0.8) interactive(p1.id, out);
      else out[p1.id] = groundDirInput(best.x - p1.x, best.y - p1.y);
    } else if (!chest.opened) {
      if (dChest <= CHEST_RANGE - 0.05) interactive(p1.id, out);
      else out[p1.id] = groundDirInput(chest.x - p1.x, chest.y - 0.3 - p1.y);
    } else if (chestItems.length > 0) {
      const best = chestItems.reduce((a, b) =>
        distance(p1.x, p1.y, a.x, a.y) <= distance(p1.x, p1.y, b.x, b.y) ? a : b,
      );
      if (distance(p1.x, p1.y, best.x, best.y) <= 0.8) interactive(p1.id, out);
      else out[p1.id] = groundDirInput(best.x - p1.x, best.y - p1.y);
    } else {
      prev.set(p1.id, false);
      if (distance(p1.x, p1.y, ex, ey) > 0.2) out[p1.id] = groundDirInput(ex - p1.x, ey - p1.y);
    }

    const ev = step(state, out, DT);
    collect(ev, seen);
  }

  expect(seen.has("pickup")).toBe(true);
  expect(seen.has("swap")).toBe(true);
  expect(seen.has("chest_open")).toBe(true);
  expect(seen.has("exit_fire")).toBe(true);
  expect(state.phase).toBe("collapse");
  expect(
    p2.equipped.head !== null ||
      p2.equipped.body !== null ||
      p2.equipped.hands !== null ||
      p2.equipped.neck !== null ||
      p2.equipped.feet !== null,
  ).toBe(true);
  expect(Object.values(p1.equipped).every((v) => v !== null)).toBe(true);

  const collapseEvents: SimEvent[] = [];
  updateCollapse(state, COLLAPSE_TIME + 0.01, collapseEvents);
  collect(collapseEvents, seen);
  expect(state.phase).toBe("field");
  expect(state.leg).toBe(2);
}

/** 3-penguin party: strict-majority countdown emits exit_timer, then the last penguin joins. */
function exitTimerScenario(seen: Set<SimEventType>): void {
  const state = createRun({
    seed: 7070,
    players: [{ name: "A" }, { name: "B" }, { name: "C" }],
  });
  const door = state.layout.door;
  state.penguins.forEach((p, i) => {
    p.x = door.x + i * 0.05;
    p.y = door.y;
  });
  enterIgloo(state, []);
  const interior = state.interior!;
  const ex = interior.exit.x + interior.exit.w / 2;
  const ey = interior.exit.y + interior.exit.h / 2;
  const [p1, p2, p3] = state.penguins as [Penguin, Penguin, Penguin];
  p1.x = ex;
  p1.y = ey;
  p2.x = ex + 0.2;
  p2.y = ey;
  // Outside the top exit zone (near the bottom entry side).
  p3.x = 8;
  p3.y = 8;

  for (let t = 0; t < 40; t++) {
    const ev = step(state, neutralAll(state), DT);
    collect(ev, seen);
  }
  expect(state.phase).toBe("igloo_interior");
  expect(seen.has("exit_timer")).toBe(true);

  // Last penguin steps into the exit zone → instant exit_fire + collapse.
  p3.x = ex;
  p3.y = ey;
  const ev = step(state, neutralAll(state), DT);
  collect(ev, seen);
  expect(ev.some((e) => e.type === "exit_fire")).toBe(true);
  expect(ev.some((e) => e.type === "collapse")).toBe(true);
  expect(state.phase).toBe("collapse");
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("full run — legitimate bot (inputs only, no state mutation)", () => {
  it("survives solo from seed to results(victory) via campfires, offers, exit and boss-at-fire", () => {
    const { state, eventTypes, events, ticks } = runLegitBot(LEGIT_SEED);
    expect(state.phase).toBe("results");
    expect(state.result).not.toBeNull();
    expect(state.result!.victory).toBe(true);
    expect(state.result!.runTime).toBeCloseTo(state.time, 10);
    expect(state.result!.igloosReached).toBe(3);
    expect(state.result!.kills).toBe(state.kills);
    expect(state.result!.kills).toBeGreaterThan(0);
    expect(ticks).toBe(state.tick);
    expect(state.leg).toBe(3);
    expect(state.wrecks).toHaveLength(3);

    // All progress came from real inputs through step().
    expect(eventTypes.filter((t) => t === "victory")).toHaveLength(1);
    expect(eventTypes.filter((t) => t === "wipe")).toHaveLength(0);
    expect(eventTypes.filter((t) => t === "exit_fire").length).toBeGreaterThanOrEqual(3);
    expect(eventTypes.filter((t) => t === "collapse").length).toBeGreaterThanOrEqual(3);
    expect(eventTypes.filter((t) => t === "boss_die")).toHaveLength(1);
    expect(eventTypes.filter((t) => t === "boss_roar").length).toBeGreaterThanOrEqual(2);
    expect(eventTypes.filter((t) => t === "storm_surge").length).toBeGreaterThanOrEqual(2);
    expect(eventTypes.filter((t) => t === "boss_charge").length).toBeGreaterThanOrEqual(1);
    expect(eventTypes.filter((t) => t === "boss_slam").length).toBeGreaterThanOrEqual(1);
    expect(eventTypes.filter((t) => t === "boss_summon").length).toBeGreaterThanOrEqual(1);
    expect(eventTypes.filter((t) => t === "throw").length).toBeGreaterThan(10);
    expect(eventTypes.filter((t) => t === "snowball_hit").length).toBeGreaterThan(5);
    expect(eventTypes.filter((t) => t === "pickup" || t === "swap").length).toBeGreaterThanOrEqual(
      1,
    );

    const p = state.penguins[0]!;
    expect(p.state).toBe("normal");
    expect(p.frostbite).toBe(false);
    expect(
      p.equipped.head !== null ||
        p.equipped.neck !== null ||
        p.equipped.hands !== null ||
        p.equipped.body !== null ||
        p.equipped.feet !== null,
    ).toBe(true);

    // step() is inert once in results.
    const tickBefore = state.tick;
    const timeBefore = state.time;
    expect(step(state, {}, DT)).toEqual([]);
    expect(state.tick).toBe(tickBefore);
    expect(state.time).toBe(timeBefore);
    expect(events.at(-1)!.type).toBe("victory");
  });
});

describe("full run smoke — TEST-ONLY heat top-up assist (not a survival/balance proof)", () => {
  it("phase-coverage walk: leg 1→3 + boss to results(victory) with test-only heat top-up", () => {
    // NOTE: RunBot mutates heat via testOnlyTopUpHeat (a cheat). This test only proves the
    // phase loop / progression wiring; the legitimate bot test above proves survivability.
    const { state, eventTypes, events, ticks } = runSmokeBot(SMOKE_SEED);
    expect(state.phase).toBe("results");
    expect(state.result).not.toBeNull();
    expect(state.result!.victory).toBe(true);
    expect(state.result!.runTime).toBeCloseTo(state.time, 10);
    expect(state.result!.igloosReached).toBe(3);
    expect(state.result!.kills).toBe(state.kills);
    expect(state.result!.kills).toBeGreaterThan(0);
    expect(state.result!.runTime).toBeGreaterThan(60);
    expect(state.leg).toBe(3);
    expect(state.wrecks).toHaveLength(3);
    expect(ticks).toBe(state.tick);
    expect(state.tick).toBeGreaterThan(30 * 60);
    expect(state.time).toBeCloseTo(state.tick * DT, 6);

    // Walked the whole way with real inputs and picked offers.
    expect(eventTypes.filter((t) => t === "victory")).toHaveLength(1);
    expect(eventTypes.filter((t) => t === "exit_fire").length).toBeGreaterThanOrEqual(3);
    expect(eventTypes.filter((t) => t === "collapse").length).toBeGreaterThanOrEqual(3);
    expect(eventTypes.filter((t) => t === "boss_die")).toHaveLength(1);
    expect(eventTypes.filter((t) => t === "boss_roar").length).toBeGreaterThanOrEqual(2);
    expect(eventTypes.filter((t) => t === "storm_surge").length).toBeGreaterThanOrEqual(2);
    expect(eventTypes.includes("pickup") || eventTypes.includes("swap")).toBe(true);
    expect(eventTypes.filter((t) => t === "throw").length).toBeGreaterThan(10);
    expect(eventTypes.filter((t) => t === "snowball_hit").length).toBeGreaterThan(5);
    expect(eventTypes.filter((t) => t === "enemy_hit").length).toBeGreaterThan(5);
    expect(eventTypes.filter((t) => t === "flea_die").length).toBeGreaterThan(0);
    expect(eventTypes.filter((t) => t === "wipe")).toHaveLength(0);

    // Smoke walk only checks phase wiring here; boss action coverage (charge/slam/summon)
    // belongs to the legitimate run test above, which asserts them explicitly.

    // Walked the whole way with real inputs and picked offers.
    expect(eventTypes.filter((t) => t === "pickup" || t === "swap").length).toBeGreaterThanOrEqual(
      1,
    );

    const bot = state.penguins[0]!;
    expect(
      bot.equipped.head !== null ||
        bot.equipped.neck !== null ||
        bot.equipped.hands !== null ||
        bot.equipped.body !== null ||
        bot.equipped.feet !== null,
    ).toBe(true);
    expect(bot.frostbite).toBe(false);
    expect(bot.state).toBe("normal");

    // Once in results, step() is inert: returns [] and does not advance tick/time.
    const tickBefore = state.tick;
    const timeBefore = state.time;
    const after = step(state, {}, DT);
    expect(after).toEqual([]);
    expect(state.tick).toBe(tickBefore);
    expect(state.time).toBe(timeBefore);
    expect(state.result!.victory).toBe(true);
    expect(events.at(-1)!.type).toBe("victory");
  });

  it("ends in results(wiped) when all penguins are downed in the field", () => {
    const state = createRun({
      seed: 31337,
      players: [
        { name: "A", colorIndex: 0 },
        { name: "B", colorIndex: 1 },
      ],
    });
    for (const p of state.penguins) p.heat = 5;
    const events: SimEvent[] = [];
    let guard = 0;
    while (state.phase !== "results" && guard++ < 900) {
      events.push(...step(state, {}, DT));
    }
    expect(state.phase).toBe("results");
    expect(state.result).not.toBeNull();
    expect(state.result!.victory).toBe(false);
    expect(state.result!.runTime).toBeCloseTo(state.time, 10);
    expect(state.result!.igloosReached).toBe(0);
    expect(state.result!.kills).toBe(state.kills);
    expect(state.penguins.every((p) => p.state === "downed")).toBe(true);
    expect(events.some((e) => e.type === "wipe")).toBe(true);
    expect(events.filter((e) => e.type === "victory")).toHaveLength(0);
    expect(events.filter((e) => e.type === "downed")).toHaveLength(2);
    expect(events.at(-1)!.type).toBe("wipe");

    const tickBefore = state.tick;
    const timeBefore = state.time;
    expect(step(state, {}, DT)).toEqual([]);
    expect(state.tick).toBe(tickBefore);
    expect(state.time).toBe(timeBefore);
  });
});

describe("simulation SFX event coverage", () => {
  it("fires every SimEventType at least once across a full run and targeted scenarios", () => {
    const seen = new Set<SimEventType>();

    // 1. Main solo run (legit bot): victory + 3 legs + boss (throw, hits, deaths, roars...).
    const run = runLegitBot(LEGIT_SEED);
    expect(run.state.result?.victory).toBe(true);
    for (const t of run.eventTypes) seen.add(t);

    // 2. Wipe run (wipe, downed, freeze_warning).
    const wipeState = createRun({
      seed: 424242,
      players: [{ name: "A" }, { name: "B" }],
    });
    for (const p of wipeState.penguins) p.heat = 5;
    let wipeGuard = 0;
    while (wipeState.phase !== "results" && wipeGuard++ < 900) {
      collect(step(wipeState, {}, DT), seen);
    }
    expect(wipeState.result?.victory).toBe(false);

    // 3. Weapon showcase (all 4 weapons + default snowball + icicle necklace).
    weaponsScenario(seen);
    // 4. Heat Thief steal → kill while fleeing → heat mote pickup.
    thiefScenario(seen);
    // 5. Ice Shaman cast → frostball hit → shaman death.
    shamanScenario(seen);
    // 6. Downed → thaw → frozenSolid → carry → drop.
    thawCarryDropScenario(seen);
    // 7. Interior offers (New + Swap), chest open, chest item, exit.
    interiorInteractionsScenario(seen);
    // 8. Strict-majority exit countdown ticks.
    exitTimerScenario(seen);

    const missing = ALL_EVENT_TYPE_LIST.filter((t) => !seen.has(t));
    // If this fails, the listed event types are not emitted by any covered path.
    expect({ missing }).toEqual({ missing: [] });
    expect(seen.size).toBe(ALL_EVENT_TYPE_LIST.length);
  });
});
