import { describe, expect, it } from "vite-plus/test";
import { PENGUIN_RADIUS } from "../constants";
import { createEmptyEquipment } from "../items";
import { createRng } from "../rng";
import type { Boss, LegLayout, Penguin, RunState, SimEvent } from "../types";
import { damagePenguin, updateHeat } from "./heat";

function makePenguin(id: number, overrides: Partial<Penguin> = {}): Penguin {
  return {
    id,
    name: `P${id}`,
    colorIndex: 0,
    x: 0,
    y: 0,
    facingX: 0,
    facingY: -1,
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
    spawnTimer: 0,
    knockX: 0,
    knockY: 0,
    ...overrides,
  };
}

function makeLayout(overrides: Partial<LegLayout> = {}): LegLayout {
  return {
    leg: 1,
    seed: 1,
    start: { x: 0, y: 0 },
    igloo: { x: 100, y: 0 },
    iglooDist: 100,
    door: { x: 97.4, y: 0 },
    fires: [],
    shelters: [],
    obstacles: [],
    decorations: [],
    fieldChest: null,
    ...overrides,
  };
}

function makeBoss(overrides: Partial<Boss> = {}): Boss {
  return {
    x: 0,
    y: 0,
    hp: 600,
    maxHp: 600,
    state: "idle",
    stateTimer: 0,
    nextActionTimer: 0,
    summonTimer: 0,
    targetId: null,
    actionDirX: 0,
    actionDirY: 0,
    chargeRemaining: 0,
    chargeHitIds: [],
    roar66: false,
    roar33: false,
    chillFactor: 0,
    chillTimer: 0,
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
    nextId: 1,
    nextEventId: 1,
    result: null,
    inputs: {},
    ...overrides,
  };
}

function typesOf(events: SimEvent[]): string[] {
  return events.map((event) => event.type);
}

describe("updateHeat field drain", () => {
  it("drains with the exact leg 1/2/3 step, ramp and distance factor", () => {
    const cases = [
      { leg: 1, legTime: 0, step: 1.0 },
      { leg: 2, legTime: 0, step: 1.15 },
      { leg: 3, legTime: 0, step: 1.3 },
      { leg: 2, legTime: 10, step: 1.15 },
    ];
    for (const c of cases) {
      const p = makePenguin(1);
      const state = makeState({
        leg: c.leg,
        legTime: c.legTime,
        layout: makeLayout({ igloo: { x: 100, y: 0 }, iglooDist: 100 }),
        penguins: [p],
      });
      const dt = 0.5;
      // D = 100, D_igloo = 100 => F = 0.75 + 0.75 = 1.5.
      const f = 1.5;
      const expected = 100 - 1.6 * c.step * (1 + 0.008 * c.legTime) * f * dt;
      updateHeat(state, dt, []);
      expect(p.heat).toBeCloseTo(expected, 9);
    }
  });

  it("clamps F(D) to [0.75, 3.0]", () => {
    const near = makePenguin(1, { x: 100, y: 0 });
    const nearState = makeState({
      layout: makeLayout({ igloo: { x: 100, y: 0 }, iglooDist: 100 }),
      penguins: [near],
    });
    updateHeat(nearState, 0.5, []);
    // D = 0 => F = 0.75; rate = 1.6 * 1 * 0.75 = 1.2/s.
    expect(near.heat).toBeCloseTo(100 - 1.2 * 0.5, 9);

    const far = makePenguin(1, { x: 0, y: 0 });
    const farState = makeState({
      layout: makeLayout({ igloo: { x: 400, y: 0 }, iglooDist: 100 }),
      penguins: [far],
    });
    updateHeat(farState, 0.5, []);
    // D / D_igloo = 4 => raw 3.75 => clamped 3.0; rate = 1.6 * 3 = 4.8/s.
    expect(far.heat).toBeCloseTo(100 - 4.8 * 0.5, 9);

    const mid = makePenguin(1, { x: 0, y: 0 });
    const midState = makeState({
      layout: makeLayout({ igloo: { x: 200, y: 0 }, iglooDist: 100 }),
      penguins: [mid],
    });
    updateHeat(midState, 0.5, []);
    // D / D_igloo = 2 => F = 0.75 + 1.5 = 2.25; rate = 1.6 * 2.25 = 3.6/s.
    expect(mid.heat).toBeCloseTo(100 - 3.6 * 0.5, 9);
  });

  it("applies item drain multipliers including the Warm set bonus", () => {
    const p = makePenguin(1);
    p.equipped.head = "bobble_beanie"; // 0.92
    p.equipped.neck = "warm_scarf"; // 0.90 + Warm set (0.80)
    const state = makeState({ penguins: [p], leg: 1, legTime: 0 });
    updateHeat(state, 1, []);
    const mult = 0.92 * 0.9 * 0.8;
    expect(p.heat).toBeCloseTo(100 - 1.6 * 1 * 1 * 1.5 * mult, 9);
  });

  it("drains carrying penguins as active", () => {
    const p = makePenguin(1, { state: "carrying" });
    const state = makeState({ penguins: [p], leg: 1, legTime: 0 });
    updateHeat(state, 0.5, []);
    expect(p.heat).toBeCloseTo(100 - 1.6 * 1.5 * 0.5, 9);
  });
});

describe("updateHeat fire and shelter regen", () => {
  it("regenerates +8/s inside a fire radius and replaces drain", () => {
    const p = makePenguin(1, { heat: 50 });
    const state = makeState({
      layout: makeLayout({ fires: [{ x: 3.0, y: 0 }] }),
      penguins: [p],
    });
    updateHeat(state, 0.5, []);
    expect(p.heat).toBeCloseTo(50 + 8 * 0.5, 9);

    const outside = makePenguin(1, { heat: 50 });
    const outsideState = makeState({
      layout: makeLayout({ fires: [{ x: 3.01, y: 0 }] }),
      penguins: [outside],
    });
    updateHeat(outsideState, 0.5, []);
    // Outside: normal leg 1 drain, F = 1.5 => 2.4/s.
    expect(outside.heat).toBeCloseTo(50 - 2.4 * 0.5, 9);
  });

  it("regenerates +5/s inside a shelter radius", () => {
    const p = makePenguin(1, { heat: 50 });
    const state = makeState({
      layout: makeLayout({ shelters: [{ x: 2.5, y: 0 }] }),
      penguins: [p],
    });
    updateHeat(state, 0.5, []);
    expect(p.heat).toBeCloseTo(50 + 5 * 0.5, 9);
  });

  it("uses fire regen over shelter regen when both apply (not additive)", () => {
    const p = makePenguin(1, { heat: 50 });
    const state = makeState({
      layout: makeLayout({
        fires: [{ x: 1, y: 0 }],
        shelters: [{ x: 2, y: 0 }],
      }),
      penguins: [p],
    });
    updateHeat(state, 0.5, []);
    expect(p.heat).toBeCloseTo(50 + 8 * 0.5, 9);
  });

  it("applies regenMult from items", () => {
    const p = makePenguin(1, { heat: 50 });
    p.equipped.body = "chunky_sweater"; // x1.25
    p.equipped.feet = "toasty_slippers"; // x1.15
    const state = makeState({
      layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
      penguins: [p],
    });
    updateHeat(state, 0.5, []);
    expect(p.heat).toBeCloseTo(50 + 8 * 1.25 * 1.15 * 0.5, 9);

    const shelterP = makePenguin(1, { heat: 50 });
    shelterP.equipped.body = "chunky_sweater";
    const shelterState = makeState({
      layout: makeLayout({ shelters: [{ x: 0, y: 0 }] }),
      penguins: [shelterP],
    });
    updateHeat(shelterState, 0.5, []);
    expect(shelterP.heat).toBeCloseTo(50 + 5 * 1.25 * 0.5, 9);
  });

  it("clamps regen at maxHeat (including Frostbite's 75)", () => {
    const p = makePenguin(1, { heat: 99, maxHeat: 100 });
    const state = makeState({
      layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
      penguins: [p],
    });
    updateHeat(state, 0.5, []);
    expect(p.heat).toBe(100);

    const frostbitten = makePenguin(2, { heat: 74.5, maxHeat: 75, frostbite: true });
    const state2 = makeState({
      layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
      penguins: [frostbitten],
    });
    updateHeat(state2, 0.5, []);
    expect(frostbitten.heat).toBe(75);
  });
});

describe("updateHeat boss phase", () => {
  it("drains with BOSS_LEG_STEP and F = 1 regardless of distance", () => {
    const p = makePenguin(1, { x: 50, y: 0 });
    const state = makeState({
      phase: "boss",
      leg: 3,
      legTime: 0,
      layout: makeLayout({ leg: 3, igloo: { x: 0, y: 0 }, iglooDist: 78 }),
      boss: makeBoss(),
      bossFires: [],
      penguins: [p],
    });
    updateHeat(state, 0.5, []);
    // rate = 1.6 * 1.3 * 1 * 1 = 2.08/s.
    expect(p.heat).toBeCloseTo(100 - 2.08 * 0.5, 9);
  });

  it("doubles drain during a boss roar and applies the time ramp", () => {
    const p = makePenguin(1);
    const roarState = makeState({
      phase: "boss",
      leg: 3,
      legTime: 0,
      layout: makeLayout({ leg: 3, igloo: { x: 0, y: 0 } }),
      boss: makeBoss({ state: "roar" }),
      bossFires: [],
      penguins: [p],
    });
    updateHeat(roarState, 0.5, []);
    expect(p.heat).toBeCloseTo(100 - 1.6 * 1.3 * 2 * 0.5, 9);

    const hi = makePenguin(1);
    const rampedState = makeState({
      phase: "boss",
      leg: 3,
      legTime: 10,
      layout: makeLayout({ leg: 3, igloo: { x: 0, y: 0 } }),
      boss: makeBoss({ state: "roar" }),
      bossFires: [],
      penguins: [hi],
    });
    updateHeat(rampedState, 0.5, []);
    expect(hi.heat).toBeCloseTo(100 - 1.6 * 1.3 * (1 + 0.008 * 10) * 2 * 0.5, 9);
  });

  it("uses bossFires for regen and ignores field fires and shelters", () => {
    const p = makePenguin(1, { heat: 50 });
    const state = makeState({
      phase: "boss",
      leg: 3,
      layout: makeLayout({
        leg: 3,
        igloo: { x: 0, y: 0 },
        fires: [{ x: 0, y: 0 }],
        shelters: [{ x: 0, y: 0 }],
      }),
      boss: makeBoss(),
      bossFires: [{ x: 2, y: 0 }],
      penguins: [p],
    });
    updateHeat(state, 0.5, []);
    expect(p.heat).toBeCloseTo(50 + 8 * 0.5, 9);

    const ignored = makePenguin(1, { heat: 50 });
    const ignoredState = makeState({
      phase: "boss",
      leg: 3,
      layout: makeLayout({
        leg: 3,
        igloo: { x: 0, y: 0 },
        fires: [{ x: 0, y: 0 }],
        shelters: [{ x: 0, y: 0 }],
      }),
      boss: makeBoss(),
      bossFires: [],
      penguins: [ignored],
    });
    updateHeat(ignoredState, 0.5, []);
    expect(ignored.heat).toBeCloseTo(50 - 2.08 * 0.5, 9);
  });
});

describe("damagePenguin and transitions", () => {
  it("goes downed on first zero heat and emits downed + freeze_warning", () => {
    const p = makePenguin(1, { heat: 10 });
    const state = makeState({ penguins: [p] });
    const events: SimEvent[] = [];
    damagePenguin(state, p, 15, events);
    expect(p.heat).toBe(0);
    expect(p.state).toBe("downed");
    expect(p.thawUsed).toBe(true);
    expect(typesOf(events)).toEqual(["downed", "freeze_warning"]);
    expect(events[0].x).toBe(p.x);
    expect(events[0].y).toBe(p.y);
  });

  it("does not damage downed, frozen or disconnected penguins again", () => {
    const downed = makePenguin(1, { state: "downed", heat: 0, thawUsed: true });
    const frozen = makePenguin(2, { state: "frozenSolid", heat: 0, thawUsed: true });
    const offline = makePenguin(3, { state: "disconnected", heat: 40 });
    const state = makeState({ penguins: [downed, frozen, offline] });
    const events: SimEvent[] = [];
    damagePenguin(state, downed, 5, events);
    damagePenguin(state, frozen, 5, events);
    damagePenguin(state, offline, 5, events);
    expect(events).toEqual([]);
    expect([downed.state, frozen.state, offline.state]).toEqual([
      "downed",
      "frozenSolid",
      "disconnected",
    ]);
    expect([downed.heat, frozen.heat, offline.heat]).toEqual([0, 0, 40]);
  });

  it("goes frozenSolid on a second zero with thawUsed true", () => {
    const p = makePenguin(1, { heat: 5, thawUsed: true });
    const state = makeState({ penguins: [p] });
    const events: SimEvent[] = [];
    damagePenguin(state, p, 10, events);
    expect(p.heat).toBe(0);
    expect(p.state).toBe("frozenSolid");
    expect(p.thawUsed).toBe(true);
    expect(typesOf(events)).toEqual(["frozen", "freeze_warning"]);
  });

  it("clamps non-lethal damage at the remaining heat without transitioning", () => {
    const p = makePenguin(1, { heat: 10 });
    const state = makeState({ penguins: [p] });
    const events: SimEvent[] = [];
    damagePenguin(state, p, 4, events);
    expect(p.heat).toBe(6);
    expect(p.state).toBe("normal");
    expect(p.thawUsed).toBe(false);
    expect(events).toEqual([]);
  });

  it("drops a carried penguin at a free adjacent spot when the carrier is incapacitated", () => {
    const carrier = makePenguin(1, {
      x: 0,
      y: 0,
      state: "carrying",
      carryingId: 2,
      heat: 5,
    });
    const frozen = makePenguin(2, {
      x: 0,
      y: 0,
      state: "frozenSolid",
      carriedBy: 1,
      heat: 0,
    });
    const obstacle = {
      id: 1,
      x: 1,
      y: 0,
      radius: 0.7,
      kind: "rock" as const,
      variant: 0,
      rotation: 0,
    };
    const state = makeState({
      penguins: [carrier, frozen],
      layout: makeLayout({ obstacles: [obstacle] }),
    });
    const events: SimEvent[] = [];
    damagePenguin(state, carrier, 10, events);
    expect(carrier.state).toBe("downed");
    expect(carrier.carryingId).toBeNull();
    expect(frozen.carriedBy).toBeNull();
    expect(frozen.state).toBe("frozenSolid");
    expect(Math.hypot(frozen.x - carrier.x, frozen.y - carrier.y)).toBeCloseTo(1.0, 9);
    expect(Math.hypot(frozen.x - obstacle.x, frozen.y - obstacle.y)).toBeGreaterThanOrEqual(
      obstacle.radius + PENGUIN_RADIUS - 1e-9,
    );
    expect(typesOf(events)).toEqual(["drop", "downed", "freeze_warning"]);
  });

  it("emits drop when a carrying penguin hits zero heat and drops its frozen passenger", () => {
    const carrier = makePenguin(1, {
      x: 0,
      y: 0,
      state: "carrying",
      carryingId: 2,
      heat: 5,
    });
    const passenger = makePenguin(2, {
      x: 0,
      y: 0,
      state: "frozenSolid",
      carriedBy: 1,
      heat: 0,
    });
    const obstacle = {
      id: 1,
      x: 1,
      y: 0,
      radius: 0.7,
      kind: "rock" as const,
      variant: 0,
      rotation: 0,
    };
    const state = makeState({
      penguins: [carrier, passenger],
      layout: makeLayout({ obstacles: [obstacle] }),
    });
    const events: SimEvent[] = [];
    damagePenguin(state, carrier, 200, events);

    expect(carrier.heat).toBe(0);
    expect(carrier.state).toBe("downed");
    expect(carrier.carryingId).toBeNull();
    expect(passenger.carriedBy).toBeNull();
    expect(passenger.state).toBe("frozenSolid");
    expect(Math.hypot(passenger.x - carrier.x, passenger.y - carrier.y)).toBeCloseTo(1.0, 9);
    expect(Math.hypot(passenger.x - obstacle.x, passenger.y - obstacle.y)).toBeGreaterThanOrEqual(
      obstacle.radius + PENGUIN_RADIUS - 1e-9,
    );
    expect(typesOf(events)).toEqual(["drop", "downed", "freeze_warning"]);
    expect(events[0].x).toBe(passenger.x);
    expect(events[0].y).toBe(passenger.y);

    // Second zero heat this leg: frozenSolid carrier, still emits drop.
    const carrier2 = makePenguin(3, {
      x: 5,
      y: 5,
      state: "carrying",
      carryingId: 4,
      heat: 5,
      thawUsed: true,
    });
    const passenger2 = makePenguin(4, {
      x: 5,
      y: 5,
      state: "frozenSolid",
      carriedBy: 3,
      heat: 0,
    });
    const state2 = makeState({ penguins: [carrier2, passenger2] });
    const events2: SimEvent[] = [];
    damagePenguin(state2, carrier2, 200, events2);
    expect(carrier2.state).toBe("frozenSolid");
    expect(carrier2.carryingId).toBeNull();
    expect(passenger2.carriedBy).toBeNull();
    expect(passenger2.state).toBe("frozenSolid");
    expect(typesOf(events2)).toEqual(["drop", "frozen", "freeze_warning"]);
    expect(events2[0].x).toBe(passenger2.x);
    expect(events2[0].y).toBe(passenger2.y);
  });

  it("drops carried when a carrying penguin freezes solid", () => {
    const carrier = makePenguin(1, { state: "carrying", carryingId: 2 });
    const frozen = makePenguin(2, {
      state: "frozenSolid",
      carriedBy: 1,
      heat: 0,
    });
    carrier.thawUsed = true;
    carrier.heat = 5;
    const state = makeState({ penguins: [carrier, frozen] });
    const events: SimEvent[] = [];
    damagePenguin(state, carrier, 10, events);
    expect(carrier.state).toBe("frozenSolid");
    expect(carrier.carryingId).toBeNull();
    expect(frozen.carriedBy).toBeNull();
    expect(frozen.state).toBe("frozenSolid");
    expect(frozen.x !== carrier.x || frozen.y !== carrier.y).toBe(true);
    expect(typesOf(events)).toEqual(["drop", "frozen", "freeze_warning"]);
  });

  it("transitions to downed/frozen when natural drain reaches zero", () => {
    const p = makePenguin(1, { heat: 0.5 });
    const state = makeState({ penguins: [p] });
    const events: SimEvent[] = [];
    updateHeat(state, 0.25, events);
    expect(p.heat).toBe(0);
    expect(p.state).toBe("downed");
    expect(p.thawUsed).toBe(true);
    expect(typesOf(events)).toEqual(["downed", "freeze_warning"]);

    const second = makePenguin(2, { heat: 0.5, thawUsed: true });
    const state2 = makeState({ penguins: [second] });
    const events2: SimEvent[] = [];
    updateHeat(state2, 0.25, events2);
    expect(second.state).toBe("frozenSolid");
    expect(typesOf(events2)).toEqual(["frozen", "freeze_warning"]);
  });
});

describe("updateHeat thaw", () => {
  it("thaws after 1.5 s within 1.2 tiles with 0.3 * maxHeat", () => {
    const downed = makePenguin(1, {
      x: 10,
      y: 0,
      state: "downed",
      heat: 0,
      thawUsed: true,
      maxHeat: 100,
    });
    const thawer = makePenguin(2, { x: 11.2, y: 0 });
    const state = makeState({ penguins: [downed, thawer] });
    const events: SimEvent[] = [];

    updateHeat(state, 1.0, events);
    expect(downed.thawProgress).toBeCloseTo(1.0, 9);
    expect(downed.state).toBe("downed");
    expect(events).toEqual([]);

    updateHeat(state, 0.5, events);
    expect(downed.state).toBe("normal");
    expect(downed.heat).toBeCloseTo(30, 9);
    expect(downed.thawUsed).toBe(true);
    expect(downed.thawProgress).toBe(0);
    expect(typesOf(events)).toEqual(["thaw"]);
    expect(events[0].x).toBe(10);
    expect(events[0].y).toBe(0);
  });

  it("uses 0.3 * maxHeat when Frostbite lowers maxHeat", () => {
    const downed = makePenguin(1, {
      x: 10,
      y: 0,
      state: "downed",
      heat: 0,
      thawUsed: true,
      maxHeat: 75,
      frostbite: true,
    });
    const thawer = makePenguin(2, { x: 11.0, y: 0 });
    const state = makeState({ penguins: [downed, thawer] });
    updateHeat(state, 1.5, []);
    expect(downed.state).toBe("normal");
    expect(downed.heat).toBeCloseTo(22.5, 9);
  });

  it("resets thaw progress when the thawer leaves range and requires a full 1.5 s again", () => {
    const downed = makePenguin(1, {
      x: 10,
      y: 0,
      state: "downed",
      heat: 0,
      thawUsed: true,
    });
    const thawer = makePenguin(2, { x: 11.0, y: 0 });
    const state = makeState({ penguins: [downed, thawer] });

    updateHeat(state, 0.8, []);
    expect(downed.thawProgress).toBeCloseTo(0.8, 9);

    thawer.x = 13.0; // 3 tiles away
    updateHeat(state, 0.1, []);
    expect(downed.thawProgress).toBe(0);
    expect(downed.state).toBe("downed");

    thawer.x = 11.0;
    updateHeat(state, 1.4, []);
    expect(downed.state).toBe("downed");
    expect(downed.thawProgress).toBeCloseTo(1.4, 9);

    updateHeat(state, 0.1, []);
    expect(downed.state).toBe("normal");
  });

  it("does not stack multiple thawers", () => {
    const downed = makePenguin(1, {
      x: 10,
      y: 0,
      state: "downed",
      heat: 0,
      thawUsed: true,
    });
    const t1 = makePenguin(2, { x: 11, y: 0 });
    const t2 = makePenguin(3, { x: 9, y: 0 });
    const state = makeState({ penguins: [downed, t1, t2] });
    updateHeat(state, 0.5, []);
    expect(downed.thawProgress).toBeCloseTo(0.5, 9);
    expect(downed.state).toBe("downed");
  });

  it("only counts normal (non-carrying) penguins as thawers", () => {
    const downed = makePenguin(1, {
      x: 10,
      y: 0,
      state: "downed",
      heat: 0,
      thawUsed: true,
    });
    const carrier = makePenguin(2, { x: 11, y: 0, state: "carrying" });
    const state = makeState({ penguins: [downed, carrier] });
    updateHeat(state, 1.0, []);
    expect(downed.thawProgress).toBe(0);
    expect(downed.state).toBe("downed");

    const otherDowned = makePenguin(3, { x: 9, y: 0, state: "downed", heat: 0 });
    const state2 = makeState({ penguins: [downed, otherDowned] });
    updateHeat(state2, 1.0, []);
    expect(downed.thawProgress).toBe(0);
  });

  it("never thaws a frozenSolid penguin", () => {
    const frozen = makePenguin(1, {
      x: 10,
      y: 0,
      state: "frozenSolid",
      heat: 0,
      thawUsed: true,
    });
    const thawer = makePenguin(2, { x: 11, y: 0 });
    const state = makeState({ penguins: [frozen, thawer] });
    const events: SimEvent[] = [];
    updateHeat(state, 2.0, events);
    expect(frozen.state).toBe("frozenSolid");
    expect(frozen.heat).toBe(0);
    expect(frozen.thawProgress).toBe(0);
    expect(events).toEqual([]);
  });
});

describe("updateHeat phase and inactive guards", () => {
  it("skips drain and regen for downed, frozen and disconnected penguins", () => {
    const downed = makePenguin(1, { state: "downed", heat: 0, thawUsed: true });
    const frozen = makePenguin(2, { state: "frozenSolid", heat: 0, thawUsed: true });
    const offline = makePenguin(3, { state: "disconnected", heat: 40 });
    const state = makeState({
      layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
      penguins: [downed, frozen, offline],
    });
    const events: SimEvent[] = [];
    updateHeat(state, 1, events);
    expect(downed.heat).toBe(0);
    expect(frozen.heat).toBe(0);
    expect(offline.heat).toBe(40);
    expect(events).toEqual([]);
  });

  it("is a complete no-op in igloo_interior, collapse and results", () => {
    for (const phase of ["igloo_interior", "collapse", "results"] as const) {
      const p = makePenguin(1, { heat: 50 });
      const downed = makePenguin(2, {
        x: 10,
        y: 0,
        state: "downed",
        heat: 0,
        thawUsed: true,
        thawProgress: 0.5,
      });
      const thawer = makePenguin(3, { x: 11, y: 0 });
      const state = makeState({
        phase,
        legTime: 50,
        layout: makeLayout({ fires: [{ x: 0, y: 0 }] }),
        penguins: [p, downed, thawer],
        interior:
          phase === "igloo_interior"
            ? {
                width: 16,
                height: 11,
                mats: {},
                offerSpots: {},
                entry: { x: 11.8, y: 9.3, radius: 1.6 },
                entrySpots: {},
                exit: { x: 1.5, y: 2.0, w: 2.4, h: 1.4 },
                exitTimer: 10,
                exitRunning: false,
                exitTickSound: -1,
              }
            : null,
      });
      const events: SimEvent[] = [];
      updateHeat(state, 1, events);
      expect(p.heat).toBe(50);
      expect(downed.heat).toBe(0);
      expect(downed.state).toBe("downed");
      expect(downed.thawProgress).toBe(0.5);
      expect(events).toEqual([]);
    }
  });
});
