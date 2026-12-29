import { describe, expect, it } from "vite-plus/test";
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
  THIEF_HP,
} from "../constants";
import { createRng, nextRandom } from "../rng";
import type { Boss, Penguin, RunState, SimEvent } from "../types";
import { createBoss, updateBoss } from "./boss";

const DT = 1 / 30;

function makeState(overrides: Partial<RunState> = {}): RunState {
  return {
    seed: 1,
    tick: 0,
    time: 0,
    phase: "boss",
    leg: 3,
    legTime: 0,
    rng: createRng(42),
    penguins: [],
    enemies: [],
    projectiles: [],
    groundItems: [],
    motes: [],
    chests: [],
    layout: {
      leg: 3,
      seed: 1,
      start: { x: 0, y: 0 },
      igloo: { x: 0, y: 0 },
      iglooDist: 10,
      door: { x: 0, y: 0 },
      fires: [],
      shelters: [],
      obstacles: [],
      decorations: [],
      fieldChest: null,
    },
    interior: null,
    boss: null,
    bossFires: [],
    wrecks: [],
    collapseTimer: 0,
    collapseNext: null,
    spawnBlocked: false,
    igloosReached: 3,
    kills: 0,
    nextId: 10,
    nextEventId: 1,
    result: null,
    inputs: {},
    ...overrides,
  };
}

function makePenguin(id: number, x: number, y: number, overrides: Partial<Penguin> = {}): Penguin {
  return {
    id,
    name: `P${id}`,
    colorIndex: id % 6,
    x,
    y,
    facingX: 0,
    facingY: 1,
    state: "normal",
    heat: 100,
    maxHeat: 100,
    frostbite: false,
    thawUsed: false,
    thawProgress: 0,
    carryingId: null,
    carriedBy: null,
    equipped: { head: null, neck: null, hands: null, body: null, feet: null },
    basicCooldown: 0,
    icicleCooldown: 0,
    attackCount: 0,
    attackAnimTimer: 0,
    attackAnimKind: null,
    interactWasDown: false,
    interactPressed: false,
    spawnTimer: 0,
    knockX: 0,
    knockY: 0,
    ...overrides,
  };
}

function makeBoss(center = { x: 0, y: 0 }): Boss {
  const boss = createBoss(center, createRng(777));
  boss.state = "idle";
  boss.stateTimer = 0;
  boss.nextActionTimer = 100;
  return boss;
}

function setup(overrides: Partial<RunState> = {}): RunState {
  const state = makeState(overrides);
  if (!state.boss) state.boss = makeBoss(state.layout.igloo);
  return state;
}

function tick(state: RunState, steps: number, dt = DT): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < steps; i++) updateBoss(state, dt, events);
  return events;
}

function findSeed(wantCharge: boolean): number {
  for (let seed = 1; seed < 1000; seed++) {
    const roll = nextRandom(createRng(seed));
    if (wantCharge ? roll < 0.5 : roll >= 0.5) return seed;
  }
  throw new Error("no seed found");
}

const CHARGE_SEED = findSeed(true);
const SLAM_SEED = findSeed(false);

function forceAction(state: RunState, kind: "charge" | "slam"): void {
  const boss = state.boss!;
  state.rng = createRng(kind === "charge" ? CHARGE_SEED : SLAM_SEED);
  boss.nextActionTimer = 0;
  const events: SimEvent[] = [];
  updateBoss(state, 0, events);
}

function types(events: SimEvent[]): string[] {
  return events.map((e) => e.type);
}

describe("createBoss", () => {
  it("initialises every boss field from constants and rng", () => {
    const rng = createRng(1234);
    const expectedTimer = 6 + 2 * nextRandom(createRng(1234));
    const boss = createBoss({ x: 3, y: -4 }, rng);
    expect(boss.x).toBe(3);
    expect(boss.y).toBe(-4);
    expect(boss.hp).toBe(BOSS_HP);
    expect(boss.maxHp).toBe(BOSS_HP);
    expect(BOSS_HP).toBe(600);
    expect(boss.state).toBe("intro");
    expect(boss.stateTimer).toBe(BOSS_INTRO_TIME);
    expect(BOSS_INTRO_TIME).toBe(1.5);
    expect(boss.nextActionTimer).toBeCloseTo(expectedTimer, 10);
    expect(boss.nextActionTimer).toBeGreaterThanOrEqual(BOSS_ACTION_MIN);
    expect(boss.nextActionTimer).toBeLessThan(BOSS_ACTION_MAX);
    expect(boss.summonTimer).toBe(15);
    expect(boss.summonTimer).toBe(BOSS_SUMMON_INTERVAL);
    expect(boss.targetId).toBeNull();
    expect(boss.actionDirX).toBe(0);
    expect(boss.actionDirY).toBe(0);
    expect(boss.chargeRemaining).toBe(0);
    expect(boss.chargeHitIds).toEqual([]);
    expect(boss.roar66).toBe(false);
    expect(boss.roar33).toBe(false);
    expect(boss.chillFactor).toBe(0);
    expect(boss.chillTimer).toBe(0);
  });

  it("rolls nextActionTimer in [6, 8) across seeds", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const boss = createBoss({ x: 0, y: 0 }, createRng(seed));
      expect(boss.nextActionTimer).toBeGreaterThanOrEqual(6);
      expect(boss.nextActionTimer).toBeLessThan(8);
    }
  });
});

describe("intro", () => {
  it("stays invulnerable/an idle for 1.5 s, then transitions to idle keeping timers", () => {
    const state = setup({
      penguins: [makePenguin(1, 2, 0)],
      boss: {
        ...makeBoss(),
        state: "intro",
        stateTimer: BOSS_INTRO_TIME,
        nextActionTimer: 0.5,
        summonTimer: 0.5,
      },
    });
    const events: SimEvent[] = [];
    for (let i = 0; i < 44; i++) updateBoss(state, DT, events);
    const boss = state.boss!;
    expect(boss.state).toBe("intro");
    expect(boss.x).toBe(0);
    expect(boss.y).toBe(0);
    expect(boss.nextActionTimer).toBeCloseTo(0.5, 10);
    expect(boss.summonTimer).toBeCloseTo(0.5, 10);
    expect(boss.hp).toBe(BOSS_HP);
    expect(events).toHaveLength(0);

    updateBoss(state, DT, events); // 45 ticks = 1.5 s
    expect(boss.state).toBe("idle");
    expect(boss.stateTimer).toBe(0);
    expect(boss.nextActionTimer).toBeCloseTo(0.5, 10);
    expect(boss.summonTimer).toBeCloseTo(0.5, 10);
    expect(events).toHaveLength(0);

    // Idle resumes on the following tick.
    updateBoss(state, DT, events);
    expect(boss.nextActionTimer).toBeCloseTo(0.5 - DT, 10);
    expect(boss.summonTimer).toBeCloseTo(0.5 - DT, 10);
    expect(boss.x).toBeCloseTo(BOSS_SPEED * DT, 10);
  });

  it("does not trigger roars while in intro even below threshold HP", () => {
    const boss = createBoss({ x: 0, y: 0 }, createRng(5));
    boss.hp = 100;
    boss.nextActionTimer = 100;
    const state = setup({ boss });
    const events: SimEvent[] = [];
    for (let i = 0; i < 44; i++) updateBoss(state, DT, events);
    expect(boss.state).toBe("intro");
    expect(boss.roar66).toBe(false);
    expect(boss.roar33).toBe(false);
    expect(events).toHaveLength(0);
    updateBoss(state, DT, events); // intro ends
    expect(boss.state).toBe("idle");
    expect(events).toHaveLength(0);
    updateBoss(state, DT, events); // first post-intro tick triggers both roars once
    expect(boss.state).toBe("roar");
    expect(boss.roar66).toBe(true);
    expect(boss.roar33).toBe(true);
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);
  });
});

describe("idle chase", () => {
  it("chases the nearest active penguin at 1.8 tiles/s", () => {
    const state = setup({
      penguins: [
        makePenguin(1, 5, 0),
        makePenguin(2, -2, 0, { state: "downed" }),
        makePenguin(3, 6, 0, { state: "carrying" }),
      ],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 100 },
    });
    const events: SimEvent[] = [];
    updateBoss(state, 1, events);
    const boss = state.boss!;
    expect(boss.targetId).toBe(1);
    expect(boss.x).toBeCloseTo(BOSS_SPEED, 10);
    expect(boss.y).toBeCloseTo(0, 10);
    expect(boss.nextActionTimer).toBeCloseTo(99, 10);
    expect(events).toHaveLength(0);
  });

  it("ignores downed/frozen/disconnected penguins and never acts without an active target", () => {
    const state = setup({
      penguins: [
        makePenguin(1, 2, 0, { state: "downed" }),
        makePenguin(2, 2, 0, { state: "frozenSolid" }),
        makePenguin(3, 2, 0, { state: "disconnected" }),
      ],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 0 },
    });
    const rngBefore = { ...state.rng };
    const events = tick(state, 60);
    const boss = state.boss!;
    expect(boss.x).toBe(0);
    expect(boss.y).toBe(0);
    expect(boss.state).toBe("idle");
    expect(boss.targetId).toBeNull();
    expect(boss.nextActionTimer).toBe(0);
    // Summon timer is independent of targets: 2 s elapsed.
    expect(boss.summonTimer).toBeCloseTo(13, 10);
    // No action roll consumed.
    expect(state.rng).toEqual(rngBefore);
    expect(events.filter((e) => e.type !== "boss_summon")).toHaveLength(0);
  });

  it("clamps the boss centre to the arena radius 11", () => {
    const state = setup({
      penguins: [makePenguin(1, 30, 0)],
      boss: { ...makeBoss(), x: 10.8, y: 0, nextActionTimer: 100 },
    });
    tick(state, 30);
    const boss = state.boss!;
    expect(Math.hypot(boss.x, boss.y)).toBeLessThanOrEqual(BOSS_CLAMP + 1e-9);
    expect(Math.hypot(boss.x, boss.y)).toBeCloseTo(BOSS_CLAMP, 6);
    expect(boss.x).toBeGreaterThan(10.9);
  });

  it("does not enter fires while chasing and steers around them", () => {
    const fire = { x: 5, y: 0 };
    const microState = setup({
      bossFires: [fire],
      penguins: [makePenguin(1, 7, 5)],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 1000 },
    });
    const minDist = FIRE_RADIUS + BOSS_RADIUS; // 4.5
    for (let i = 0; i < 600; i++) {
      updateBoss(microState, DT, []);
      const boss = microState.boss!;
      expect(Math.hypot(boss.x - fire.x, boss.y - fire.y)).toBeGreaterThanOrEqual(minDist - 1e-6);
      expect(Math.hypot(boss.x, boss.y)).toBeLessThanOrEqual(BOSS_CLAMP + 1e-6);
    }
    const boss = microState.boss!;
    expect(Math.hypot(boss.x - 7, boss.y - 5)).toBeLessThan(0.6);
  });

  it("halves chase speed while chilled and clears chill when the timer expires", () => {
    const state = setup({
      penguins: [makePenguin(1, 10, 0)],
      boss: { ...makeBoss(), nextActionTimer: 100, chillFactor: 0.5, chillTimer: 0.6 },
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    for (let i = 0; i < 15; i++) updateBoss(state, DT, events);
    expect(boss.x).toBeCloseTo(BOSS_SPEED * 0.5 * 15 * DT, 6);
    expect(boss.x).toBeCloseTo(0.45, 6);
    expect(boss.chillFactor).toBe(0.5);
    expect(boss.chillTimer).toBeCloseTo(0.1, 8);
    for (let i = 0; i < 3; i++) updateBoss(state, DT, events);
    expect(boss.chillFactor).toBe(0);
    expect(boss.chillTimer).toBe(0);
    // Tick 16-17 were still chilled; tick 18 expired the chill before moving.
    expect(boss.x).toBeCloseTo(BOSS_SPEED * 0.5 * 17 * DT + BOSS_SPEED * DT, 6);
    // Next ticks run at full speed.
    const beforeX = boss.x;
    updateBoss(state, DT, events);
    expect(boss.x - beforeX).toBeCloseTo(BOSS_SPEED * DT, 6);
  });

  it("ticks the chill timer during intro and roar", () => {
    const state = setup({
      penguins: [makePenguin(1, 5, 0)],
      boss: {
        ...makeBoss(),
        state: "intro",
        stateTimer: 1.5,
        chillFactor: 0.25,
        chillTimer: 0.2,
        nextActionTimer: 100,
      },
    });
    tick(state, 10); // 0.333 s
    expect(state.boss!.chillFactor).toBe(0);
    expect(state.boss!.chillTimer).toBe(0);
  });
});

describe("chill cadence", () => {
  it("slows the idle next-action countdown, roughly doubling the action interval at 50% chill", () => {
    const normal = setup({
      penguins: [makePenguin(1, 10, 0)],
      boss: { ...makeBoss(), nextActionTimer: 1 },
    });
    normal.rng = createRng(CHARGE_SEED);
    tick(normal, 30); // 1 s unchilled
    expect(normal.boss!.state).toBe("chargeTelegraph");

    const state = setup({
      penguins: [makePenguin(1, 10, 0)],
      boss: { ...makeBoss(), nextActionTimer: 1, chillFactor: 0.5, chillTimer: 100 },
    });
    state.rng = createRng(CHARGE_SEED);
    const boss = state.boss!;
    tick(state, 30); // 1 s real = 0.5 s cadence
    expect(boss.state).toBe("idle");
    expect(boss.nextActionTimer).toBeCloseTo(0.5, 8);
    tick(state, 29); // 59 ticks = 1.9667 s real = 0.9833 s cadence
    expect(boss.state).toBe("idle");
    expect(boss.nextActionTimer).toBeCloseTo(1 - 0.5 * 59 * DT, 8);
    tick(state, 1); // 60 ticks = 2 s real = 1 s cadence -> action
    expect(boss.state).toBe("chargeTelegraph");
    expect(boss.nextActionTimer).toBe(0);
  });

  it("slows chargeTelegraph, slamTelegraph and slamRecover timers by (1 - chillFactor)", () => {
    const charge = setup({
      boss: {
        ...makeBoss(),
        state: "chargeTelegraph",
        stateTimer: BOSS_CHARGE_TELEGRAPH,
        actionDirX: 1,
        actionDirY: 0,
        chargeRemaining: BOSS_CHARGE_DISTANCE,
        chillFactor: 0.5,
        chillTimer: 100,
      },
    });
    const chargeEvents: SimEvent[] = [];
    for (let i = 0; i < 59; i++) updateBoss(charge, DT, chargeEvents);
    expect(charge.boss!.state).toBe("chargeTelegraph");
    expect(charge.boss!.stateTimer).toBeCloseTo(BOSS_CHARGE_TELEGRAPH - 59 * 0.5 * DT, 8);
    updateBoss(charge, DT, chargeEvents); // 60 ticks = 2 s real = 1 s cadence
    expect(charge.boss!.state).toBe("charge");
    expect(types(chargeEvents)).toEqual(["boss_charge"]);

    const slam = setup({
      boss: {
        ...makeBoss(),
        state: "slamTelegraph",
        stateTimer: BOSS_SLAM_TELEGRAPH,
        chillFactor: 0.5,
        chillTimer: 100,
      },
    });
    const slamEvents: SimEvent[] = [];
    for (let i = 0; i < 53; i++) updateBoss(slam, DT, slamEvents);
    expect(slam.boss!.state).toBe("slamTelegraph");
    expect(slam.boss!.stateTimer).toBeCloseTo(BOSS_SLAM_TELEGRAPH - 53 * 0.5 * DT, 8);
    updateBoss(slam, DT, slamEvents); // 54 ticks = 1.8 s real = 0.9 s cadence
    expect(slam.boss!.state).toBe("slamRecover");
    expect(slam.boss!.stateTimer).toBe(BOSS_SLAM_RECOVER);
    expect(types(slamEvents)).toEqual(["boss_slam"]);
    for (let i = 0; i < 20; i++) updateBoss(slam, DT, slamEvents);
    expect(slam.boss!.state).toBe("slamRecover");
    expect(slam.boss!.stateTimer).toBeCloseTo(BOSS_SLAM_RECOVER - 20 * 0.5 * DT, 8);
    updateBoss(slam, DT, slamEvents); // 21 ticks = 0.7 s real = 0.35 s cadence
    expect(slam.boss!.state).toBe("idle");
    expect(slam.boss!.nextActionTimer).toBeGreaterThanOrEqual(BOSS_ACTION_MIN);
    expect(slam.boss!.nextActionTimer).toBeLessThan(BOSS_ACTION_MAX);
  });

  it("leaves the fixed 5 s roar and 15 s summon interval unaffected by chill", () => {
    const state = setup({
      penguins: [makePenguin(1, 5, 0)],
      boss: {
        ...makeBoss(),
        state: "roar",
        stateTimer: BOSS_ROAR_TIME,
        chillFactor: 0.5,
        chillTimer: 500,
        summonTimer: BOSS_SUMMON_INTERVAL,
      },
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    for (let i = 0; i < 149; i++) updateBoss(state, DT, events);
    expect(boss.state).toBe("roar");
    updateBoss(state, DT, events); // 150 ticks = 5 s real
    expect(boss.state).toBe("idle");
    expect(boss.stateTimer).toBe(0);
    // Summon ticks on raw dt even through the roar: total 15 s real from start.
    for (let i = 0; i < 299; i++) updateBoss(state, DT, events);
    expect(events.filter((e) => e.type === "boss_summon")).toHaveLength(0);
    updateBoss(state, DT, events); // 450 ticks from start = 15 s real
    expect(events.filter((e) => e.type === "boss_summon")).toHaveLength(1);
    expect(state.enemies).toHaveLength(4);
    expect(boss.chillFactor).toBe(0.5);
  });
});

describe("charge", () => {
  it("enters chargeTelegraph for exactly 1.0 s with a locked direction and distance 8", () => {
    const penguin = makePenguin(1, 5, 0);
    const state = setup({
      penguins: [penguin],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 0 },
    });
    forceAction(state, "charge");
    const boss = state.boss!;
    expect(boss.state).toBe("chargeTelegraph");
    expect(boss.stateTimer).toBe(BOSS_CHARGE_TELEGRAPH);
    expect(boss.stateTimer).toBe(1);
    expect(boss.actionDirX).toBeCloseTo(1, 10);
    expect(boss.actionDirY).toBeCloseTo(0, 10);
    expect(boss.chargeRemaining).toBe(BOSS_CHARGE_DISTANCE);
    expect(boss.chargeRemaining).toBe(8);
    expect(boss.chargeHitIds).toEqual([]);

    // Target moves during the telegraph; direction must stay locked and boss must not move.
    penguin.x = 0;
    penguin.y = -5;
    const events: SimEvent[] = [];
    for (let i = 0; i < 29; i++) updateBoss(state, DT, events);
    expect(boss.state).toBe("chargeTelegraph");
    expect(boss.x).toBe(0);
    expect(boss.y).toBe(0);
    expect(events).toHaveLength(0);

    updateBoss(state, DT, events); // 30th tick -> dash starts
    expect(boss.state).toBe("charge");
    expect(types(events)).toEqual(["boss_charge"]);
    expect(events[0]!.x).toBe(0);
    expect(events[0]!.y).toBe(0);
    expect(boss.actionDirX).toBeCloseTo(1, 10);
    expect(boss.actionDirY).toBeCloseTo(0, 10);
    expect(boss.x).toBe(0);

    // Dash moves 11 tiles/s along the locked direction (ignoring the moved target).
    updateBoss(state, DT, events);
    expect(boss.x).toBeCloseTo(BOSS_CHARGE_SPEED * DT, 10);
    expect(boss.y).toBeCloseTo(0, 10);
  });

  it("dashes up to 8 tiles at 11 tiles/s, hits each penguin once, then resets to 6-8 s", () => {
    const p1 = makePenguin(1, 3, 0);
    const p2 = makePenguin(2, 5, 0.5);
    const state = setup({
      penguins: [p1, p2],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 0 },
    });
    forceAction(state, "charge");
    const boss = state.boss!;
    const events: SimEvent[] = [];
    // Telegraph 1.0 s
    for (let i = 0; i < 30; i++) updateBoss(state, DT, events);
    expect(boss.state).toBe("charge");
    expect(boss.x).toBe(0);

    let ticksToEnd = 0;
    let chargeEvents = 0;
    let maxX = 0;
    while (boss.state === "charge" && ticksToEnd < 200) {
      const before = boss.x;
      updateBoss(state, DT, events);
      const dx = boss.x - before;
      expect(boss.y).toBeCloseTo(0, 10);
      if (boss.state === "charge") {
        expect(dx).toBeCloseTo(BOSS_CHARGE_SPEED * DT, 6);
        expect(dx).toBeLessThanOrEqual(BOSS_CHARGE_SPEED * DT + 1e-6);
      } else {
        expect(dx).toBeLessThanOrEqual(BOSS_CHARGE_SPEED * DT + 1e-6);
      }
      maxX = Math.max(maxX, boss.x);
      ticksToEnd++;
    }
    chargeEvents = events.filter((e) => e.type === "boss_charge").length;
    expect(chargeEvents).toBe(1);
    expect(boss.state).toBe("idle");
    expect(boss.chargeRemaining).toBe(0);
    // ~8 tiles at 11 tiles/s = 0.727 s -> 22 ticks; final step is fractional.
    expect(boss.x).toBeCloseTo(8, 1);
    expect(maxX).toBeCloseTo(8, 1);
    expect(ticksToEnd).toBeGreaterThanOrEqual(21);
    expect(ticksToEnd).toBeLessThanOrEqual(23);
    expect(boss.nextActionTimer).toBeGreaterThanOrEqual(BOSS_ACTION_MIN);
    expect(boss.nextActionTimer).toBeLessThan(BOSS_ACTION_MAX);

    // Both penguins hit exactly once (heat -20, knockback 14 along dash dir).
    expect(p1.heat).toBe(100 - BOSS_CHARGE_DAMAGE);
    expect(p1.heat).toBe(80);
    expect(p1.knockX).toBeCloseTo(BOSS_CHARGE_KNOCKBACK, 10);
    expect(p1.knockY).toBeCloseTo(0, 10);
    expect(p2.heat).toBe(100 - BOSS_CHARGE_DAMAGE);
    expect(p2.knockX).toBeCloseTo(BOSS_CHARGE_KNOCKBACK, 10);
    expect(p2.knockY).toBeCloseTo(0, 10);
    expect(boss.chargeHitIds).toEqual([1, 2]);
  });

  it("does not hit the same penguin twice in one charge", () => {
    const p = makePenguin(1, 2, 0);
    const state = setup({
      penguins: [p],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 0 },
    });
    forceAction(state, "charge");
    const boss = state.boss!;
    tick(state, 30); // telegraph
    expect(boss.state).toBe("charge");
    // The penguin sits still inside the boss's path for several ticks.
    let hitTicks = 0;
    for (let i = 0; i < 25 && boss.state === "charge"; i++) {
      const heatBefore = p.heat;
      updateBoss(state, DT, []);
      if (p.heat < heatBefore) hitTicks++;
    }
    expect(hitTicks).toBe(1);
    expect(p.heat).toBe(80);
    expect(boss.chargeHitIds).toEqual([1]);
  });

  it("stops at the arena wall and resets the action timer", () => {
    const state = setup({
      penguins: [makePenguin(1, 10.9, 0)],
      boss: { ...makeBoss(), x: 9, y: 0, nextActionTimer: 0 },
    });
    forceAction(state, "charge");
    const boss = state.boss!;
    expect(boss.actionDirX).toBeCloseTo(1, 10);
    const events: SimEvent[] = [];
    tick(state, 30); // telegraph; boss must stay put
    expect(boss.x).toBeCloseTo(9, 10);
    let guard = 0;
    while (boss.state === "charge" && guard++ < 60) {
      updateBoss(state, DT, events);
      expect(Math.hypot(boss.x, boss.y)).toBeLessThanOrEqual(BOSS_CLAMP + 1e-9);
    }
    expect(boss.state).toBe("idle");
    expect(boss.x).toBeCloseTo(BOSS_CLAMP, 6);
    expect(boss.chargeHitIds).toEqual([1]);
    expect(boss.nextActionTimer).toBeGreaterThanOrEqual(BOSS_ACTION_MIN);
    expect(boss.nextActionTimer).toBeLessThan(BOSS_ACTION_MAX);
  });

  it("slows the dash by 1 - chillFactor", () => {
    const state = setup({
      penguins: [makePenguin(1, 9, 0)],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 0, chillFactor: 0.5, chillTimer: 10 },
    });
    forceAction(state, "charge");
    const boss = state.boss!;
    const events: SimEvent[] = [];
    tick(state, 60); // 1 s telegraph slowed by 50% chill = 2 s
    expect(boss.state).toBe("charge");
    updateBoss(state, DT, events);
    expect(boss.x).toBeCloseTo(BOSS_CHARGE_SPEED * 0.5 * DT, 10);
  });

  it("never enters a fire during a charge and ends the dash when blocked", () => {
    const fire = { x: 4, y: 0 };
    const state = setup({
      bossFires: [fire],
      penguins: [makePenguin(1, 8, 0)],
      boss: { ...makeBoss(), x: -2, y: 0, nextActionTimer: 0 },
    });
    forceAction(state, "charge");
    const boss = state.boss!;
    const events: SimEvent[] = [];
    let guard = 0;
    while (boss.state !== "idle" && guard++ < 200) {
      updateBoss(state, DT, events);
      expect(Math.hypot(boss.x - fire.x, boss.y - fire.y)).toBeGreaterThanOrEqual(
        FIRE_RADIUS + BOSS_RADIUS - 1e-6,
      );
      expect(Math.hypot(boss.x, boss.y)).toBeLessThanOrEqual(BOSS_CLAMP + 1e-6);
    }
    expect(boss.state).toBe("idle");
    // Fire exclusion starts at x = 4 - 4.5 = -0.5, so the dash stops there.
    expect(boss.x).toBeCloseTo(-0.5, 3);
    expect(boss.nextActionTimer).toBeGreaterThanOrEqual(BOSS_ACTION_MIN);
    expect(boss.nextActionTimer).toBeLessThan(BOSS_ACTION_MAX);
  });

  it("never enters fires while idle-charging through a fire placed elsewhere", () => {
    const state = setup({
      bossFires: [{ x: 0, y: 9 }],
      penguins: [makePenguin(1, 9, 0)],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 0 },
    });
    forceAction(state, "charge");
    const boss = state.boss!;
    const events: SimEvent[] = [];
    for (let i = 0; i < 60; i++) {
      updateBoss(state, DT, events);
      for (const f of state.bossFires!) {
        expect(Math.hypot(boss.x - f.x, boss.y - f.y)).toBeGreaterThanOrEqual(
          FIRE_RADIUS + BOSS_RADIUS - 1e-6,
        );
      }
    }
    expect(boss.state).toBe("idle");
  });
});

describe("slam", () => {
  it("telegraphs 0.9 s, hits active penguins within 3.5 for 12 + knockback 9, recovers 0.35 s", () => {
    const inside = makePenguin(1, BOSS_SLAM_RADIUS - 0.1, 0);
    const exactEdge = makePenguin(2, 0, BOSS_SLAM_RADIUS);
    const negativeSide = makePenguin(3, -3, 0);
    const outside = makePenguin(4, BOSS_SLAM_RADIUS + 0.1, 0);
    const downed = makePenguin(5, 1, 0, { state: "downed" });
    const carrying = makePenguin(6, 1, 1, { state: "carrying" });
    const state = setup({
      penguins: [inside, exactEdge, negativeSide, outside, downed, carrying],
      boss: { ...makeBoss(), x: 0, y: 0, nextActionTimer: 0 },
    });
    forceAction(state, "slam");
    const boss = state.boss!;
    expect(boss.state).toBe("slamTelegraph");
    expect(boss.stateTimer).toBe(BOSS_SLAM_TELEGRAPH);
    expect(boss.stateTimer).toBe(0.9);

    const events: SimEvent[] = [];
    for (let i = 0; i < 26; i++) updateBoss(state, DT, events);
    expect(boss.state).toBe("slamTelegraph");
    expect(boss.stateTimer).toBeGreaterThan(0);
    expect(inside.heat).toBe(100);
    expect(events).toHaveLength(0);

    updateBoss(state, DT, events); // 27th tick = 0.9 s
    expect(boss.state).toBe("slamRecover");
    expect(boss.stateTimer).toBe(BOSS_SLAM_RECOVER);
    expect(boss.stateTimer).toBe(0.35);
    const slamEvents = events.filter((e) => e.type === "boss_slam");
    expect(slamEvents).toHaveLength(1);
    expect(slamEvents[0]!.x).toBe(0);
    expect(slamEvents[0]!.y).toBe(0);

    // Inside: -12, knocked 9 away from the boss.
    expect(inside.heat).toBe(100 - BOSS_SLAM_DAMAGE);
    expect(inside.heat).toBe(88);
    expect(inside.knockX).toBeCloseTo(BOSS_SLAM_KNOCKBACK, 10);
    expect(inside.knockY).toBeCloseTo(0, 10);
    expect(exactEdge.heat).toBe(88);
    expect(negativeSide.heat).toBe(88);
    expect(negativeSide.knockX).toBeCloseTo(-BOSS_SLAM_KNOCKBACK, 10);
    expect(negativeSide.knockY).toBeCloseTo(0, 10);
    // Outside / inactive untouched.
    expect(outside.heat).toBe(100);
    expect(outside.knockX).toBe(0);
    expect(downed.heat).toBe(100);
    expect(downed.knockX).toBe(0);
    expect(carrying.heat).toBe(88);
    expect(Math.hypot(carrying.knockX, carrying.knockY)).toBeCloseTo(BOSS_SLAM_KNOCKBACK, 8);

    // Boss recovers stationary for 0.35 s.
    for (let i = 0; i < 10; i++) updateBoss(state, DT, events);
    expect(boss.state).toBe("slamRecover");
    expect(boss.x).toBe(0);
    expect(boss.y).toBe(0);
    updateBoss(state, DT, events); // 11th tick > 0.35 s
    expect(boss.state).toBe("idle");
    expect(boss.stateTimer).toBe(0);
    expect(boss.nextActionTimer).toBeGreaterThanOrEqual(BOSS_ACTION_MIN);
    expect(boss.nextActionTimer).toBeLessThan(BOSS_ACTION_MAX);
  });

  it("keeps the boss stationary and takes no action without an active target", () => {
    const state = setup({
      penguins: [makePenguin(1, 2, 0, { state: "frozenSolid" })],
      boss: { ...makeBoss(), nextActionTimer: 0 },
    });
    const events = tick(state, 1);
    expect(state.boss!.state).toBe("idle");
    expect(events).toHaveLength(0);
  });
});

describe("summon", () => {
  const fires = [
    { x: 9.5, y: 0 },
    { x: -4.75, y: 8.227 },
    { x: -4.75, y: -8.227 },
  ];

  it("spawns 3 fleas + 1 thief every 15 s inside the arena, 4-9 from boss, avoiding fires", () => {
    const state = setup({
      bossFires: fires,
      boss: { ...makeBoss(), x: 2, y: -1, nextActionTimer: 1000 },
      nextId: 10,
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    // 14.966 s: not yet.
    for (let i = 0; i < 449; i++) updateBoss(state, DT, events);
    expect(events.filter((e) => e.type === "boss_summon")).toHaveLength(0);
    expect(state.enemies).toHaveLength(0);

    updateBoss(state, DT, events); // 15 s
    const summonEvents = events.filter((e) => e.type === "boss_summon");
    expect(summonEvents).toHaveLength(1);
    expect(summonEvents[0]!.x).toBe(2);
    expect(summonEvents[0]!.y).toBe(-1);
    expect(boss.summonTimer).toBeCloseTo(15, 4);
    expect(state.enemies).toHaveLength(4);
    expect(state.enemies.map((e) => e.type)).toEqual(["flea", "flea", "flea", "thief"]);
    expect(state.enemies.map((e) => e.id)).toEqual([10, 11, 12, 13]);
    expect(state.nextId).toBe(14);

    for (const enemy of state.enemies) {
      expect(enemy.isAdd).toBe(true);
      expect(enemy.state).toBe("chase");
      expect(enemy.targetId).toBeNull();
      expect(enemy.attackTimer).toBe(0);
      expect(enemy.fleeTimer).toBe(0);
      expect(enemy.stealing).toBe(false);
      expect(enemy.telegraph).toBe(false);
      expect(enemy.knockX).toBe(0);
      expect(enemy.knockY).toBe(0);
      expect(enemy.chillFactor).toBe(0);
      expect(enemy.chillTimer).toBe(0);
      expect(enemy.farTimer).toBe(0);
      if (enemy.type === "flea") {
        expect(enemy.hp).toBe(FLEA_HP);
        expect(enemy.maxHp).toBe(FLEA_HP);
        expect(enemy.maxHp).toBe(20);
      } else {
        expect(enemy.hp).toBe(THIEF_HP);
        expect(enemy.maxHp).toBe(THIEF_HP);
        expect(enemy.maxHp).toBe(40);
      }
      const fromCenter = Math.hypot(enemy.x - 0, enemy.y - 0);
      const fromBoss = Math.hypot(enemy.x - boss.x, enemy.y - boss.y);
      expect(fromCenter).toBeLessThanOrEqual(10.5 + 1e-9);
      expect(fromBoss).toBeGreaterThanOrEqual(4 - 1e-9);
      expect(fromBoss).toBeLessThanOrEqual(9 + 1e-9);
      for (const f of fires) {
        expect(Math.hypot(enemy.x - f.x, enemy.y - f.y)).toBeGreaterThanOrEqual(
          FIRE_RADIUS + ENEMY_RADIUS + 0.2 - 1e-9,
        );
      }
    }

    // Another 15 s -> another 4 adds.
    for (let i = 0; i < 450; i++) updateBoss(state, DT, events);
    expect(events.filter((e) => e.type === "boss_summon")).toHaveLength(2);
    expect(state.enemies).toHaveLength(8);
    expect(state.enemies.map((e) => e.id)).toEqual([10, 11, 12, 13, 14, 15, 16, 17]);
  });

  it("keeps add positions valid across many seeds and boss positions", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const bossX = (seed % 7) * 1.2 - 3.6;
      const bossY = ((seed * 3) % 5) * 1.1 - 2.2;
      const state = setup({
        bossFires: fires,
        rng: createRng(seed),
        boss: { ...makeBoss(), x: bossX, y: bossY, summonTimer: 0.001, nextActionTimer: 1000 },
      });
      const events: SimEvent[] = [];
      updateBoss(state, DT, events);
      expect(state.enemies).toHaveLength(4);
      for (const enemy of state.enemies) {
        const fromCenter = Math.hypot(enemy.x, enemy.y);
        const fromBoss = Math.hypot(enemy.x - bossX, enemy.y - bossY);
        expect(fromCenter).toBeLessThanOrEqual(10.5 + 1e-9);
        expect(fromBoss).toBeGreaterThanOrEqual(4 - 1e-9);
        expect(fromBoss).toBeLessThanOrEqual(9 + 1e-9);
        for (const f of fires) {
          expect(Math.hypot(enemy.x - f.x, enemy.y - f.y)).toBeGreaterThanOrEqual(
            FIRE_RADIUS + ENEMY_RADIUS + 0.2 - 1e-9,
          );
        }
      }
    }
  });

  it("does not tick or summon during intro", () => {
    const introState = setup({
      boss: { ...createBoss({ x: 0, y: 0 }, createRng(9)) },
    });
    introState.boss!.summonTimer = 0.1;
    tick(introState, 10);
    expect(introState.boss!.summonTimer).toBeCloseTo(0.1, 10);
    expect(introState.enemies).toHaveLength(0);
  });

  it("still summons every 15 s while a roar is active (3 fleas + 1 thief)", () => {
    const state = setup({
      bossFires: fires,
      boss: {
        ...makeBoss(),
        x: 2,
        y: -1,
        nextActionTimer: 1000,
        hp: BOSS_HP,
      },
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    const summonTimes: number[] = [];
    const addsPerSummon: number[] = [];
    let summonDuringRoar = false;
    let stateWasRoarAtSummon = false;

    // Trigger the 66% roar just after 12 s, so the 15 s summon lands mid-roar.
    for (let i = 1; i <= 46 * 30; i++) {
      if (i === 12 * 30 + 1) boss.hp = BOSS_ROAR_THRESHOLD_HIGH * BOSS_HP;
      const eventStart = events.length;
      const enemyStart = state.enemies.length;
      updateBoss(state, DT, events);
      for (let k = eventStart; k < events.length; k++) {
        if (events[k]!.type !== "boss_summon") continue;
        summonTimes.push(i * DT);
        const added = state.enemies.slice(enemyStart);
        addsPerSummon.push(added.length);
        expect(added.map((e) => e.type)).toEqual(["flea", "flea", "flea", "thief"]);
        expect(added.every((e) => e.isAdd)).toBe(true);
        for (const enemy of added) {
          expect(enemy.hp).toBe(enemy.type === "flea" ? FLEA_HP : THIEF_HP);
          expect(enemy.maxHp).toBe(enemy.type === "flea" ? FLEA_HP : THIEF_HP);
          expect(Math.hypot(enemy.x, enemy.y)).toBeLessThanOrEqual(10.5 + 1e-9);
          const fromBoss = Math.hypot(enemy.x - boss.x, enemy.y - boss.y);
          expect(fromBoss).toBeGreaterThanOrEqual(4 - 1e-9);
          expect(fromBoss).toBeLessThanOrEqual(9 + 1e-9);
          for (const f of fires) {
            expect(Math.hypot(enemy.x - f.x, enemy.y - f.y)).toBeGreaterThanOrEqual(
              FIRE_RADIUS + ENEMY_RADIUS + 0.2 - 1e-9,
            );
          }
        }
        if (boss.state === "roar") {
          stateWasRoarAtSummon = true;
          summonDuringRoar = true;
        }
      }
      // At the 15 s summon tick the boss must still be roaring.
      if (i === 15 * 30) {
        expect(boss.state).toBe("roar");
        expect(stateWasRoarAtSummon).toBe(true);
      }
    }
    expect(summonDuringRoar).toBe(true);
    expect(summonTimes).toHaveLength(3);
    expect(addsPerSummon).toEqual([4, 4, 4]);
    expect(summonTimes[0]).toBeCloseTo(15, 2);
    expect(summonTimes[1]).toBeCloseTo(30, 2);
    expect(summonTimes[2]).toBeCloseTo(45, 2);
    expect(state.enemies).toHaveLength(12);
    // Adds from the first two summons have not been moved/removed by updateBoss.
    expect(events.filter((e) => e.type === "boss_summon")).toHaveLength(3);
  });

  it("ticks the fixed 15 s summon timer during roar without disturbing the roar timer", () => {
    const state = setup({
      bossFires: fires,
      boss: {
        ...makeBoss(),
        x: 1,
        y: 1,
        state: "roar",
        stateTimer: BOSS_ROAR_TIME,
        summonTimer: 0.02,
        nextActionTimer: 100,
      },
      penguins: [makePenguin(1, 5, 0)],
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    updateBoss(state, DT, events);
    expect(types(events)).toEqual(["boss_summon"]);
    expect(state.enemies).toHaveLength(4);
    expect(state.enemies.map((e) => e.type)).toEqual(["flea", "flea", "flea", "thief"]);
    expect(boss.state).toBe("roar");
    // Roar is a fixed 5 s timer: raw dt, not chill-scaled or paused.
    expect(boss.stateTimer).toBeCloseTo(BOSS_ROAR_TIME - DT, 10);
    // Summon cadence keeps accumulating from the exact due moment (+15 s).
    expect(boss.summonTimer).toBeCloseTo(BOSS_SUMMON_INTERVAL + 0.02 - DT, 8);
    for (const enemy of state.enemies) {
      expect(enemy.isAdd).toBe(true);
      expect(Math.hypot(enemy.x, enemy.y)).toBeLessThanOrEqual(10.5 + 1e-9);
      const fromBoss = Math.hypot(enemy.x - boss.x, enemy.y - boss.y);
      expect(fromBoss).toBeGreaterThanOrEqual(4 - 1e-9);
      expect(fromBoss).toBeLessThanOrEqual(9 + 1e-9);
      for (const f of fires) {
        expect(Math.hypot(enemy.x - f.x, enemy.y - f.y)).toBeGreaterThanOrEqual(
          FIRE_RADIUS + ENEMY_RADIUS + 0.2 - 1e-9,
        );
      }
    }
  });

  it("ticks the summon timer during charge and slam states too", () => {
    const chargeState = setup({
      boss: {
        ...makeBoss(),
        state: "chargeTelegraph",
        stateTimer: BOSS_CHARGE_TELEGRAPH,
        summonTimer: 0.02,
        nextActionTimer: 100,
      },
      penguins: [makePenguin(1, 5, 0)],
    });
    updateBoss(chargeState, DT, []);
    expect(chargeState.enemies).toHaveLength(4);

    const slamState = setup({
      boss: {
        ...makeBoss(),
        state: "slamRecover",
        stateTimer: BOSS_SLAM_RECOVER,
        summonTimer: 0.02,
        nextActionTimer: 100,
      },
      penguins: [makePenguin(1, 5, 0)],
    });
    updateBoss(slamState, DT, []);
    expect(slamState.enemies).toHaveLength(4);
  });
});

describe("roars", () => {
  it("triggers at 66% and 33% HP once each, lasts 5 s, emits both events at the boss", () => {
    const state = setup({
      penguins: [makePenguin(1, 5, 0)],
      boss: { ...makeBoss(), x: 1, y: 2, nextActionTimer: 100, hp: 396 },
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    updateBoss(state, DT, events);
    expect(boss.roar66).toBe(true);
    expect(boss.roar33).toBe(false);
    expect(boss.state).toBe("roar");
    expect(boss.stateTimer).toBeCloseTo(BOSS_ROAR_TIME, 10);
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);
    expect(events[0]!.x).toBe(1);
    expect(events[0]!.y).toBe(2);
    expect(events[1]!.x).toBe(1);
    expect(events[1]!.y).toBe(2);

    // 149 ticks (4.9667 s) still roaring, stationary, timer decrements each tick.
    for (let i = 0; i < 149; i++) updateBoss(state, DT, events);
    expect(boss.state).toBe("roar");
    expect(boss.stateTimer).toBeCloseTo(BOSS_ROAR_TIME - 149 * DT, 8);
    expect(boss.x).toBe(1);
    expect(boss.y).toBe(2);
    expect(boss.nextActionTimer).toBe(100);
    // Summon timer keeps ticking at raw dt during the roar (150 updates so far).
    expect(boss.summonTimer).toBeCloseTo(BOSS_SUMMON_INTERVAL - 150 * DT, 8);
    // No re-trigger while still 66% flag set.
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);

    updateBoss(state, DT, events); // 150th tick -> idle
    expect(boss.state).toBe("idle");
    expect(boss.stateTimer).toBe(0);
    expect(boss.x).toBe(1);
    expect(boss.y).toBe(2);
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);

    // Second threshold.
    boss.hp = 198;
    events.length = 0;
    updateBoss(state, DT, events);
    expect(boss.roar66).toBe(true);
    expect(boss.roar33).toBe(true);
    expect(boss.state).toBe("roar");
    expect(boss.stateTimer).toBeCloseTo(BOSS_ROAR_TIME, 10);
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);

    for (let i = 0; i < 150; i++) updateBoss(state, DT, events);
    expect(boss.state).toBe("idle");
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);
    // Does not retrigger afterwards at the same HP.
    tick(state, 30, DT);
    expect(boss.state).toBe("idle");
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);
  });

  it("sets both flags in one tick when HP drops below both thresholds (no double roar)", () => {
    const state = setup({
      penguins: [makePenguin(1, 5, 0)],
      boss: { ...makeBoss(), hp: 100, nextActionTimer: 100 },
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    updateBoss(state, DT, events);
    expect(boss.roar66).toBe(true);
    expect(boss.roar33).toBe(true);
    expect(boss.state).toBe("roar");
    expect(boss.stateTimer).toBeCloseTo(5, 10);
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);
    tick(state, 10);
    expect(types(events)).toEqual(["boss_roar", "storm_surge"]);
  });

  it("max-extends an active roar to 5 s rather than stacking, and sets nextActionTimer floor 2.5", () => {
    const state = setup({
      penguins: [makePenguin(1, 5, 0)],
      boss: { ...makeBoss(), hp: 396, nextActionTimer: 1 },
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    updateBoss(state, DT, events);
    expect(boss.state).toBe("roar");
    expect(boss.stateTimer).toBeCloseTo(5, 10);
    expect(boss.nextActionTimer).toBeCloseTo(2.5, 10);

    // 2 s into the roar, timer is ~3.
    tick(state, 60);
    expect(boss.stateTimer).toBeCloseTo(3, 8);
    expect(boss.nextActionTimer).toBeCloseTo(2.5, 10);

    boss.hp = 150;
    updateBoss(state, DT, events);
    expect(boss.roar33).toBe(true);
    expect(boss.state).toBe("roar");
    // Extended back to 5, not 3 + 5.
    expect(boss.stateTimer).toBeCloseTo(5, 10);
    expect(boss.nextActionTimer).toBeCloseTo(2.5, 10);
    expect(types(events)).toEqual(["boss_roar", "storm_surge", "boss_roar", "storm_surge"]);

    tick(state, 149);
    expect(boss.state).toBe("roar");
    tick(state, 1);
    expect(boss.state).toBe("idle");
    expect(boss.nextActionTimer).toBeCloseTo(2.5, 10);
  });

  it("keeps a larger nextActionTimer during roar and pauses actions/movement", () => {
    const state = setup({
      penguins: [makePenguin(1, 0.5, 0)],
      boss: { ...makeBoss(), hp: 396, nextActionTimer: 7 },
    });
    const boss = state.boss!;
    const events: SimEvent[] = [];
    updateBoss(state, DT, events);
    expect(boss.state).toBe("roar");
    expect(boss.nextActionTimer).toBeCloseTo(7, 10);
    tick(state, 60);
    expect(boss.state).toBe("roar");
    expect(boss.x).toBe(0);
    expect(boss.y).toBe(0);
    expect(boss.nextActionTimer).toBeCloseTo(7, 10);
    // After the roar, nextActionTimer resumes counting down from 7.
    tick(state, 90);
    expect(boss.state).toBe("idle");
    updateBoss(state, DT, events);
    expect(boss.nextActionTimer).toBeCloseTo(7 - DT, 8);
  });
});

describe("guards", () => {
  it("does nothing when dead, in the wrong phase, or when there is no boss", () => {
    const penguin = makePenguin(1, 5, 0);
    const state = setup({
      penguins: [penguin],
      boss: { ...makeBoss(), state: "dead", nextActionTimer: 0, summonTimer: 0 },
    });
    const before = { ...state.boss! };
    const events: SimEvent[] = [];
    for (let i = 0; i < 60; i++) updateBoss(state, DT, events);
    expect(events).toHaveLength(0);
    expect(state.boss).toEqual(before);

    const fieldState = setup({
      phase: "field",
      penguins: [penguin],
      boss: { ...makeBoss(), nextActionTimer: 0, summonTimer: 0 },
    });
    const fieldBefore = { ...fieldState.boss! };
    for (let i = 0; i < 30; i++) updateBoss(fieldState, DT, events);
    expect(fieldState.boss).toEqual(fieldBefore);
    expect(events).toHaveLength(0);

    const empty = makeState();
    expect(() => updateBoss(empty, DT, events)).not.toThrow();
    expect(events).toHaveLength(0);
  });
});
