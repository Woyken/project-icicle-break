import { describe, expect, it } from "vite-plus/test";
import {
  BOSS_PENGUIN_CLAMP,
  ENEMY_RADIUS,
  FIRE_RADIUS,
  FLEA_CONTACT_COOLDOWN,
  FLEA_SPEED,
  IGLOO_COLLISION_RADIUS,
  SHAMAN_CAST_INTERVAL,
  SHAMAN_RANGE_MAX,
  SHAMAN_RANGE_MIN,
  SHAMAN_SPEED,
  SHAMAN_TELEGRAPH,
  STEP_DT,
  THIEF_FLEE_TIME,
  THIEF_SPEED,
} from "../constants";
import { createEmptyEquipment } from "../items";
import { distance } from "../math";
import { createRng } from "../rng";
import type { Enemy, LegLayout, Penguin, RunState, SimEvent } from "../types";
import { updateEnemies } from "./enemies";

function makePenguin(overrides: Partial<Penguin> = {}): Penguin {
  return {
    id: 1,
    name: "Pip",
    colorIndex: 0,
    x: 0,
    y: 0,
    facingX: 1,
    facingY: 0,
    state: "normal",
    heat: 100,
    maxHeat: 100,
    frostbite: false,
    thawUsed: false,
    thawProgress: 0,
    carryingId: null,
    carriedBy: null,
    equipped: createEmptyEquipment(),
    basicCooldown: 0,
    icicleCooldown: 0,
    attackCount: 0,
    attackAnimTimer: 0,
    attackAnimKind: null,
    interactWasDown: false,
    interactPressed: false,
    spawnTimer: 2.2,
    knockX: 0,
    knockY: 0,
    ...overrides,
  };
}

function makeEnemy(overrides: Partial<Enemy> = {}): Enemy {
  return {
    id: 2,
    type: "flea",
    x: 5,
    y: 0,
    hp: 20,
    maxHp: 20,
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
    isAdd: false,
    ...overrides,
  };
}

function makeLayout(overrides: Partial<LegLayout> = {}): LegLayout {
  return {
    leg: 1,
    seed: 1,
    start: { x: 0, y: 0 },
    igloo: { x: 100, y: 100 },
    iglooDist: 100,
    door: { x: 100, y: 100 },
    fires: [],
    shelters: [],
    obstacles: [],
    decorations: [],
    fieldChest: null,
    ...overrides,
  };
}

function makeState(overrides: Partial<RunState> = {}): RunState {
  return {
    seed: 1,
    tick: 0,
    time: 0,
    phase: "field",
    leg: 1,
    legTime: 0,
    rng: createRng(1),
    penguins: [],
    enemies: [],
    projectiles: [],
    groundItems: [],
    motes: [],
    chests: [],
    layout: makeLayout(),
    interior: null,
    boss: null,
    bossFires: null,
    wrecks: [],
    collapseTimer: 0,
    collapseNext: null,
    spawnBlocked: false,
    igloosReached: 0,
    kills: 0,
    nextId: 10,
    nextEventId: 1,
    result: null,
    inputs: {},
    ...overrides,
  };
}

function tick(state: RunState, events: SimEvent[] = [], count = 1): void {
  for (let i = 0; i < count; i++) updateEnemies(state, STEP_DT, events);
}

describe("updateEnemies — flea", () => {
  it("deals 6 heat damage, knocks back away from the flea and respects the 0.8 s cooldown", () => {
    const penguin = makePenguin({ x: 0, y: 0, heat: 100 });
    const flea = makeEnemy({ type: "flea", x: 0.5, y: 0, attackTimer: 0 });
    const state = makeState({ penguins: [penguin], enemies: [flea] });
    const events: SimEvent[] = [];

    tick(state, events);

    expect(penguin.heat).toBe(94);
    expect(penguin.knockX).toBeCloseTo(-5, 5);
    expect(penguin.knockY).toBeCloseTo(0, 5);
    expect(flea.attackTimer).toBeCloseTo(FLEA_CONTACT_COOLDOWN, 5);
    expect(events).toEqual([]);

    // Still in contact, but the cooldown blocks hits for 0.8 s (24 ticks).
    tick(state, events, 23);
    expect(penguin.heat).toBe(94);

    tick(state, events, 2);
    expect(penguin.heat).toBe(88);
  });

  it("does not hit when the target is outside contact range", () => {
    const penguin = makePenguin({ x: 0, y: 0, heat: 100 });
    const flea = makeEnemy({ type: "flea", x: 5, y: 0, attackTimer: 0 });
    const state = makeState({ penguins: [penguin], enemies: [flea] });

    tick(state, [], 10);

    expect(penguin.heat).toBe(100);
    expect(flea.attackTimer).toBe(0);
    expect(flea.x).toBeLessThan(5);
  });
});

describe("updateEnemies — thief", () => {
  it("latches, steals, flees for 2.5 s holding stealing, then clears stealing and chases again", () => {
    const penguin = makePenguin({ x: 0, y: 0, heat: 100 });
    const thief = makeEnemy({
      id: 4,
      type: "thief",
      x: 0.5,
      y: 0,
      hp: 40,
      maxHp: 40,
      attackTimer: 0,
    });
    const state = makeState({ penguins: [penguin], enemies: [thief] });
    const events: SimEvent[] = [];

    tick(state, events);

    expect(penguin.heat).toBe(85);
    expect(penguin.knockX).toBeCloseTo(-4, 5);
    expect(penguin.knockY).toBeCloseTo(0, 5);
    expect(thief.state).toBe("flee");
    expect(thief.stealing).toBe(true);
    expect(thief.fleeTimer).toBeCloseTo(THIEF_FLEE_TIME, 5);
    expect(thief.attackTimer).toBeCloseTo(2.0, 5);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("thief_steal");
    expect(events[0]?.x).toBeCloseTo(thief.x, 6);
    expect(events[0]?.y).toBeCloseTo(thief.y, 6);

    const latchX = thief.x;
    // 74 ticks after the latch (2.466 s): still fleeing and still holding the stolen heat.
    tick(state, events, 74);
    expect(thief.state).toBe("flee");
    expect(thief.stealing).toBe(true);
    expect(thief.fleeTimer).toBeGreaterThan(0);
    expect(thief.x).toBeGreaterThan(latchX + 7);
    expect(thief.x).toBeGreaterThan(latchX); // moved directly away from the penguin
    expect(penguin.heat).toBe(85);
    expect(events).toHaveLength(1);

    // 75th tick after the latch = 2.5 s: flee ends and stealing clears.
    tick(state, events);
    expect(thief.state).toBe("chase");
    expect(thief.stealing).toBe(false);
    expect(thief.fleeTimer).toBe(0);
    expect(penguin.heat).toBe(85);
    expect(events).toHaveLength(1);
  });

  it("moves away from the nearest active penguin while fleeing", () => {
    const near = makePenguin({ id: 1, x: 0, y: 0 });
    const far = makePenguin({ id: 2, x: 20, y: 0 });
    const thief = makeEnemy({
      type: "thief",
      x: 3,
      y: 0,
      state: "flee",
      stealing: true,
      fleeTimer: 2,
      attackTimer: 1,
    });
    const state = makeState({ penguins: [near, far], enemies: [thief] });

    tick(state, [], 10);

    // Away from (0,0) means +x. Speed 3.25 tiles/s for 10 ticks ≈ +1.083.
    expect(thief.x).toBeCloseTo(3 + (10 * THIEF_SPEED) / 30, 4);
    expect(thief.y).toBeCloseTo(0, 6);
    expect(thief.stealing).toBe(true);
  });
});

describe("updateEnemies — shaman", () => {
  it("backs off when closer than 6, approaches when farther than 8 and holds inside the band", () => {
    const away = makeState({
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [makeEnemy({ type: "shaman", hp: 80, maxHp: 80, x: 4, y: 0, attackTimer: 2.5 })],
    });
    tick(away);
    const awayShaman = away.enemies[0]!;
    expect(awayShaman.x).toBeCloseTo(4 + SHAMAN_SPEED * STEP_DT, 5);
    expect(distance(awayShaman.x, awayShaman.y, 0, 0)).toBeGreaterThan(4);

    const toward = makeState({
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [makeEnemy({ type: "shaman", hp: 80, maxHp: 80, x: 10, y: 0, attackTimer: 2.5 })],
    });
    tick(toward);
    const towardShaman = toward.enemies[0]!;
    expect(towardShaman.x).toBeCloseTo(10 - SHAMAN_SPEED * STEP_DT, 5);
    expect(distance(towardShaman.x, towardShaman.y, 0, 0)).toBeLessThan(10);

    for (const x of [SHAMAN_RANGE_MIN, 7, SHAMAN_RANGE_MAX]) {
      const hold = makeState({
        penguins: [makePenguin({ x: 0, y: 0 })],
        enemies: [makeEnemy({ type: "shaman", hp: 80, maxHp: 80, x, y: 0, attackTimer: 2.5 })],
      });
      tick(hold);
      expect(hold.enemies[0]!.x).toBeCloseTo(x, 6);
      expect(hold.enemies[0]!.y).toBeCloseTo(0, 6);
    }
  });

  it("telegraphs in the last 0.5 s and fires frostball every 2.5 s with the contracted parameters", () => {
    const penguin = makePenguin({ id: 1, x: 0, y: 0 });
    const shaman = makeEnemy({
      id: 7,
      type: "shaman",
      x: 7,
      y: 0,
      hp: 80,
      maxHp: 80,
      attackTimer: SHAMAN_CAST_INTERVAL,
    });
    const state = makeState({ penguins: [penguin], enemies: [shaman], nextId: 42 });
    const events: SimEvent[] = [];

    // 59 ticks = 1.967 s: not yet telegraphed.
    tick(state, events, 59);
    expect(shaman.telegraph).toBe(false);
    expect(shaman.attackTimer).toBeGreaterThan(SHAMAN_TELEGRAPH);
    expect(state.projectiles).toHaveLength(0);

    // Tick 60 = 2.0 s: attackTimer reaches 0.5 → telegraph on.
    tick(state, events);
    expect(shaman.attackTimer).toBeLessThanOrEqual(SHAMAN_TELEGRAPH);
    expect(shaman.attackTimer).toBeGreaterThan(0);
    expect(shaman.telegraph).toBe(true);

    // Through tick 74 (2.4667 s) telegraph stays on and nothing fires yet.
    for (let i = 0; i < 14; i++) {
      tick(state, events);
      expect(shaman.attackTimer).toBeGreaterThan(0);
      expect(shaman.telegraph).toBe(true);
    }
    expect(state.projectiles).toHaveLength(0);
    expect(events).toHaveLength(0);

    // Tick 75 = 2.5 s: cast.
    tick(state, events);
    expect(state.projectiles).toHaveLength(1);
    expect(state.projectiles[0]?.id).toBe(42);
    expect(state.nextId).toBe(43);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("shaman_cast");
    expect(events[0]?.x).toBeCloseTo(7, 6);
    expect(events[0]?.y).toBeCloseTo(0, 6);
    expect(events[0]?.a).toBeCloseTo(Math.PI, 6);
    expect(shaman.telegraph).toBe(false);
    expect(shaman.attackTimer).toBeCloseTo(SHAMAN_CAST_INTERVAL, 5);

    const proj = state.projectiles[0]!;
    expect(proj.kind).toBe("frostball");
    expect(proj.team).toBe("enemy");
    expect(proj.ownerId).toBe(7);
    expect(proj.x).toBeCloseTo(7, 6);
    expect(proj.y).toBeCloseTo(0, 6);
    expect(proj.startX).toBeCloseTo(7, 6);
    expect(proj.startY).toBeCloseTo(0, 6);
    expect(proj.vx).toBeCloseTo(-8, 5);
    expect(proj.vy).toBeCloseTo(0, 5);
    expect(proj.speed).toBe(8);
    expect(proj.ttl).toBe(2.5);
    expect(proj.maxTtl).toBe(2.5);
    expect(proj.traveled).toBe(0);
    expect(proj.maxRange).toBe(20);
    expect(proj.radius).toBe(0.35);
    expect(proj.damage).toBe(10);
    expect(proj.knockback).toBe(6);
    expect(proj.pierceLeft).toBe(0);
    expect(proj.hitIds).toEqual([]);
    expect(proj.fishPhase).toBe("out");
    expect(proj.attackKind).toBe("frostball");

    // Next cast exactly 75 ticks (2.5 s) later.
    tick(state, events, 74);
    expect(state.projectiles).toHaveLength(1);
    expect(events).toHaveLength(1);
    tick(state, events);
    expect(state.projectiles).toHaveLength(2);
    expect(events).toHaveLength(2);
    expect(state.projectiles[1]?.x).toBeCloseTo(7, 6);
    expect(state.projectiles[1]?.vx).toBeCloseTo(-8, 5);
    expect(events[1]?.type).toBe("shaman_cast");
  });
});

describe("updateEnemies — chill", () => {
  it("slows flee movement by the chill factor and clears the factor when the timer expires", () => {
    const plain = makeState({
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: 5, y: 0 })],
    });
    const chilled = makeState({
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: 5, y: 0, chillFactor: 0.5, chillTimer: 10 })],
    });

    tick(plain, [], 30);
    tick(chilled, [], 30);

    expect(plain.enemies[0]!.x).toBeCloseTo(5 - 1.56, 4);
    expect(chilled.enemies[0]!.x).toBeCloseTo(5 - 1.56 * 0.5, 4);
    expect(chilled.enemies[0]!.chillFactor).toBe(0.5);
  });

  it("slows attack cadence and resumes full speed after chill expires", () => {
    // Expiry: 0.5 factor for 0.12 s (3 ticks), full for the remaining 27 ticks of 1 s.
    const expiring = makeState({
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: 5, y: 0, chillFactor: 0.5, chillTimer: 0.12 })],
    });
    tick(expiring, [], 30);
    const moved = 5 - expiring.enemies[0]!.x;
    expect(moved).toBeCloseTo(3 * STEP_DT * FLEA_SPEED * 0.5 + 27 * STEP_DT * FLEA_SPEED, 3);
    expect(expiring.enemies[0]!.chillFactor).toBe(0);
    expect(expiring.enemies[0]!.chillTimer).toBe(0);

    // Flea contact cooldown 0.8 s at 50 % chill becomes 1.6 s.
    const penguin = makePenguin({ x: 0, y: 0, heat: 100 });
    const flea = makeEnemy({
      type: "flea",
      x: 0.5,
      y: 0,
      attackTimer: 0,
      chillFactor: 0.5,
      chillTimer: 10,
    });
    const state = makeState({ penguins: [penguin], enemies: [flea] });
    tick(state);
    expect(penguin.heat).toBe(94);
    expect(flea.attackTimer).toBeCloseTo(FLEA_CONTACT_COOLDOWN, 5);

    let secondHitTick = -1;
    for (let i = 1; i <= 60; i++) {
      tick(state);
      if (penguin.heat < 94) {
        secondHitTick = i;
        break;
      }
    }
    expect(penguin.heat).toBe(88);
    expect(secondHitTick).toBeGreaterThanOrEqual(48);
    expect(secondHitTick).toBeLessThanOrEqual(49);
  });

  it("slows the shaman cast timer by the chill factor", () => {
    const state = makeState({
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [
        makeEnemy({
          type: "shaman",
          hp: 80,
          maxHp: 80,
          x: 7,
          y: 0,
          attackTimer: SHAMAN_CAST_INTERVAL,
          chillFactor: 0.5,
          chillTimer: 10,
        }),
      ],
    });

    tick(state, [], 149);
    expect(state.projectiles).toHaveLength(0);
    tick(state, [], 2);
    expect(state.projectiles).toHaveLength(1);
  });
});

describe("updateEnemies — collisions and avoidance", () => {
  it("never enters a campfire radius while chasing straight across it", () => {
    const penguin = makePenguin({ x: -4, y: 0 });
    const flea = makeEnemy({ type: "flea", x: 4, y: 0, attackTimer: 0 });
    const state = makeState({
      penguins: [penguin],
      enemies: [flea],
      layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
    });
    const minDist = FIRE_RADIUS + ENEMY_RADIUS;

    for (let i = 0; i < 300; i++) {
      tick(state);
      expect(distance(flea.x, flea.y, 0, 0)).toBeGreaterThanOrEqual(minDist - 1e-6);
    }
    // The fire was directly between enemy and target, so it waits/slides at the edge.
    expect(distance(flea.x, flea.y, 0, 0)).toBeLessThan(minDist + 0.1);
  });

  it("projects out of a campfire to its edge when placed or knocked inside", () => {
    const minDist = FIRE_RADIUS + ENEMY_RADIUS;

    const inside = makeState({
      penguins: [makePenguin({ x: 10, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: 1, y: 0 })],
      layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
    });
    tick(inside);
    expect(distance(inside.enemies[0]!.x, inside.enemies[0]!.y, 0, 0)).toBeCloseTo(minDist, 5);

    const knockedIn = makeState({
      penguins: [makePenguin({ x: 10, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: minDist, y: 0, knockX: -6, knockY: 0 })],
      layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
    });
    for (let i = 0; i < 10; i++) {
      tick(knockedIn);
      expect(
        distance(knockedIn.enemies[0]!.x, knockedIn.enemies[0]!.y, 0, 0),
      ).toBeGreaterThanOrEqual(minDist - 1e-6);
    }
  });

  it("collides with field obstacles and the igloo dome without entering them", () => {
    const minObstacleDist = 1.0 + ENEMY_RADIUS;
    const obstacleState = makeState({
      penguins: [makePenguin({ x: 6, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: -2, y: 0 })],
      layout: makeLayout({
        obstacles: [{ id: 1, x: 2, y: 0, radius: 1.0, kind: "rock", variant: 0, rotation: 0 }],
      }),
    });
    for (let i = 0; i < 200; i++) {
      tick(obstacleState);
      const flea = obstacleState.enemies[0]!;
      expect(distance(flea.x, flea.y, 2, 0)).toBeGreaterThanOrEqual(minObstacleDist - 1e-6);
    }

    const minIglooDist = IGLOO_COLLISION_RADIUS + ENEMY_RADIUS;
    const iglooState = makeState({
      penguins: [makePenguin({ x: 6, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: -2, y: 0 })],
      layout: makeLayout({ igloo: { x: 2, y: 0 }, door: { x: 2, y: 0 }, iglooDist: 6 }),
    });
    for (let i = 0; i < 200; i++) {
      tick(iglooState);
      const flea = iglooState.enemies[0]!;
      expect(distance(flea.x, flea.y, 2, 0)).toBeGreaterThanOrEqual(minIglooDist - 1e-6);
    }
  });

  it("soft-separates overlapping enemies by pushing each half, without pushing into fires", () => {
    const a = makeEnemy({ id: 2, type: "flea", x: -0.1, y: 0 });
    const b = makeEnemy({ id: 3, type: "flea", x: 0.1, y: 0 });
    const state = makeState({
      penguins: [makePenguin({ x: 0, y: 10 })],
      enemies: [a, b],
    });

    tick(state);

    expect(distance(a.x, a.y, b.x, b.y)).toBeCloseTo(2 * ENEMY_RADIUS, 5);
    expect((a.x + b.x) / 2).toBeCloseTo(0, 3);
    expect((a.y + b.y) / 2).toBeGreaterThan(0);

    // Separation near a fire cannot leave either enemy inside the fire radius.
    const minDist = FIRE_RADIUS + ENEMY_RADIUS;
    const c = makeEnemy({ id: 4, type: "flea", x: 3.5, y: 0 });
    const d = makeEnemy({ id: 5, type: "flea", x: 3.55, y: 0.02 });
    const fireState = makeState({
      penguins: [makePenguin({ x: 10, y: 0 })],
      enemies: [c, d],
      layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
    });

    tick(fireState);

    expect(distance(c.x, c.y, 0, 0)).toBeGreaterThanOrEqual(minDist - 1e-6);
    expect(distance(d.x, d.y, 0, 0)).toBeGreaterThanOrEqual(minDist - 1e-6);
  });
});

describe("updateEnemies — despawn and arena", () => {
  it("despawns far field enemies after 3 s and resets the timer when a penguin is near", () => {
    const penguin = makePenguin({ x: 0, y: 0 });
    const enemy = makeEnemy({ type: "flea", x: 60, y: 0 });
    const state = makeState({ penguins: [penguin], enemies: [enemy] });

    tick(state, [], 89);
    expect(state.enemies).toHaveLength(1);
    expect(enemy.farTimer).toBeGreaterThan(2.9);

    tick(state, [], 1);
    expect(state.enemies).toHaveLength(0);

    // Timer reset when any penguin (even a downed one) is within 45 tiles.
    const downed = makePenguin({ id: 2, state: "downed", x: 25, y: 0, heat: 0 });
    const other = makePenguin({ id: 1, state: "normal", x: 0, y: 0 });
    const runner = makeEnemy({ type: "flea", x: 60, y: 0 });
    const resetState = makeState({ penguins: [other, downed], enemies: [runner] });

    tick(resetState, [], 60);
    expect(resetState.enemies).toHaveLength(1);
    expect(runner.farTimer).toBe(0);

    // Put every penguin far away again: the timer restarts from zero.
    other.x = 200;
    downed.x = 200;
    tick(resetState, [], 60);
    expect(resetState.enemies).toHaveLength(1);
    expect(runner.farTimer).toBeGreaterThan(1.9);
    tick(resetState, [], 30);
    expect(resetState.enemies).toHaveLength(0);
  });

  it("does not despawn boss adds in the field or any enemy in the boss phase", () => {
    const add = makeEnemy({ type: "flea", x: 60, y: 0, isAdd: true });
    const fieldState = makeState({
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [add],
    });
    tick(fieldState, [], 150);
    expect(fieldState.enemies).toHaveLength(1);
    expect(add.farTimer).toBe(0);

    const bossEnemy = makeEnemy({ type: "flea", x: 10, y: 0, isAdd: false });
    const bossState = makeState({
      phase: "boss",
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [bossEnemy],
      bossFires: [],
      layout: makeLayout({ igloo: { x: 0, y: 0 }, door: { x: 0, y: 0 }, iglooDist: 0 }),
    });
    tick(bossState, [], 150);
    expect(bossState.enemies).toHaveLength(1);
    expect(bossEnemy.farTimer).toBe(0);
  });

  it("clamps boss adds inside the 11.5 tile arena and keeps them out of boss fires", () => {
    const clamped = makeEnemy({ type: "flea", x: 14, y: 5 });
    const state = makeState({
      phase: "boss",
      penguins: [makePenguin({ x: 0, y: 0 })],
      enemies: [clamped],
      bossFires: [],
      layout: makeLayout({ igloo: { x: 0, y: 0 }, door: { x: 0, y: 0 }, iglooDist: 0 }),
    });
    tick(state);
    const d = Math.hypot(clamped.x, clamped.y);
    expect(d).toBeLessThanOrEqual(BOSS_PENGUIN_CLAMP + 1e-6);
    expect(d).toBeCloseTo(BOSS_PENGUIN_CLAMP, 5);

    // Boss fire avoidance, including a point pinned between the arena edge and the fire.
    const minFireDist = FIRE_RADIUS + ENEMY_RADIUS;
    const fireState = makeState({
      phase: "boss",
      penguins: [makePenguin({ x: -5, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: 5.5, y: 0 })],
      bossFires: [{ x: 5, y: 0 }],
      layout: makeLayout({ igloo: { x: 0, y: 0 }, door: { x: 0, y: 0 }, iglooDist: 0 }),
    });
    tick(fireState, [], 30);
    for (const enemy of fireState.enemies) {
      expect(distance(enemy.x, enemy.y, 5, 0)).toBeGreaterThanOrEqual(minFireDist - 1e-6);
      expect(Math.hypot(enemy.x, enemy.y)).toBeLessThanOrEqual(BOSS_PENGUIN_CLAMP + 1e-6);
    }

    const cornerState = makeState({
      phase: "boss",
      penguins: [makePenguin({ x: -5, y: 0 })],
      enemies: [makeEnemy({ type: "flea", x: 11.5, y: 0 })],
      bossFires: [{ x: 9.5, y: 0 }],
      layout: makeLayout({ igloo: { x: 0, y: 0 }, door: { x: 0, y: 0 }, iglooDist: 0 }),
    });
    tick(cornerState);
    const corner = cornerState.enemies[0]!;
    expect(distance(corner.x, corner.y, 9.5, 0)).toBeGreaterThanOrEqual(minFireDist - 1e-6);
    expect(Math.hypot(corner.x, corner.y)).toBeLessThanOrEqual(BOSS_PENGUIN_CLAMP + 1e-6);
  });
});

describe("updateEnemies — targeting and phase gating", () => {
  it("skips enemies when no active penguin exists and ignores downed/frozen/disconnected penguins", () => {
    const downed = makePenguin({ id: 1, state: "downed", x: 0.5, y: 0, heat: 0 });
    const flea = makeEnemy({
      id: 3,
      type: "flea",
      x: 0,
      y: 0,
      attackTimer: 0,
      knockX: 4,
      targetId: 1,
    });
    const shaman = makeEnemy({
      id: 4,
      type: "shaman",
      x: 2,
      y: 0,
      attackTimer: 0,
      telegraph: true,
    });
    const state = makeState({
      penguins: [downed],
      enemies: [flea, shaman],
      nextId: 100,
    });
    const events: SimEvent[] = [];

    tick(state, events, 30);

    expect(flea.x).toBe(0);
    expect(flea.y).toBe(0);
    expect(flea.targetId).toBeNull();
    expect(flea.attackTimer).toBe(0);
    expect(flea.knockX).toBe(4);
    expect(shaman.x).toBe(2);
    expect(shaman.targetId).toBeNull();
    expect(shaman.telegraph).toBe(false);
    expect(shaman.attackTimer).toBe(0);
    expect(state.projectiles).toHaveLength(0);
    expect(events).toEqual([]);
    expect(downed.heat).toBe(0);
  });

  it("targets the nearest active penguin, counting carrying as active", () => {
    const downedCloser = makePenguin({ id: 1, state: "downed", x: 0.5, y: 0, heat: 0 });
    const carrying = makePenguin({ id: 2, state: "carrying", x: 3, y: 0 });
    const frozen = makePenguin({ id: 3, state: "frozenSolid", x: 1, y: 0, heat: 0 });
    const disconnected = makePenguin({ id: 4, state: "disconnected", x: 1.2, y: 0 });
    const farNormal = makePenguin({ id: 5, state: "normal", x: 6, y: 0 });
    const flea = makeEnemy({ type: "flea", x: 0, y: 3 });
    const state = makeState({
      penguins: [downedCloser, carrying, frozen, disconnected, farNormal],
      enemies: [flea],
    });

    tick(state);
    expect(flea.targetId).toBe(2);
  });

  it("does nothing outside field and boss phases", () => {
    for (const phase of ["igloo_interior", "collapse", "results"] as const) {
      const enemy = makeEnemy({ type: "flea", x: 0.5, y: 0, attackTimer: 0 });
      const state = makeState({
        phase,
        penguins: [makePenguin({ x: 0, y: 0, heat: 100 })],
        enemies: [enemy],
      });
      const events: SimEvent[] = [];
      tick(state, events, 5);
      expect(state.penguins[0]!.heat).toBe(100);
      expect(enemy.x).toBe(0.5);
      expect(enemy.targetId).toBeNull();
      expect(events).toEqual([]);
    }
  });

  it("does not let dead enemies act", () => {
    const dead = makeEnemy({ type: "flea", x: 0.5, y: 0, hp: 0, attackTimer: 0 });
    const state = makeState({
      penguins: [makePenguin({ x: 0, y: 0, heat: 100 })],
      enemies: [dead],
    });
    const events: SimEvent[] = [];
    tick(state, events, 5);
    expect(state.penguins[0]!.heat).toBe(100);
    expect(events).toEqual([]);
    expect(state.enemies).toHaveLength(0);
  });
});
