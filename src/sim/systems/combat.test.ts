import { describe, expect, it } from "vite-plus/test";
import { MOTE_TTL } from "../constants";
import { createEmptyEquipment } from "../items";
import { createRng } from "../rng";
import type {
  Boss,
  Enemy,
  Equipment,
  ItemId,
  LegLayout,
  Penguin,
  Projectile,
  RunState,
  SimEvent,
  Slot,
  WeaponId,
} from "../types";
import { updateCombat } from "./combat";

const DT = 1 / 30;

function equip(partial: Partial<Record<Slot, ItemId>>): Equipment {
  return { ...createEmptyEquipment(), ...partial };
}

function makeLayout(): LegLayout {
  return {
    leg: 1,
    seed: 1,
    start: { x: 0, y: 0 },
    igloo: { x: 78, y: 0 },
    iglooDist: 78,
    door: { x: 75.4, y: 0 },
    fires: [],
    shelters: [],
    obstacles: [],
    decorations: [],
    fieldChest: null,
  };
}

function makePenguin(id = 1, overrides: Partial<Penguin> = {}): Penguin {
  return {
    id,
    name: `P${id}`,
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
    spawnTimer: 0,
    knockX: 0,
    knockY: 0,
    ...overrides,
  };
}

function makeEnemy(id: number, x: number, y: number, overrides: Partial<Enemy> = {}): Enemy {
  return {
    id,
    type: "flea",
    x,
    y,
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

function makeBoss(x: number, y: number, overrides: Partial<Boss> = {}): Boss {
  return {
    x,
    y,
    hp: 600,
    maxHp: 600,
    state: "idle",
    stateTimer: 0,
    nextActionTimer: 7,
    summonTimer: 15,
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

function makeProjectile(overrides: Partial<Projectile> = {}): Projectile {
  return {
    id: 500,
    kind: "snowball",
    team: "penguin",
    ownerId: 1,
    x: 0,
    y: 0,
    vx: 16,
    vy: 0,
    speed: 16,
    radius: 0.35,
    damage: 10,
    knockback: 2.5,
    ttl: 9 / 16,
    maxTtl: 9 / 16,
    traveled: 0,
    maxRange: 9,
    pierceLeft: 0,
    hitIds: [],
    fishPhase: "out",
    attackKind: "snowball",
    startX: 0,
    startY: 0,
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
    nextId: 1000,
    nextEventId: 1,
    result: null,
    inputs: {},
    ...overrides,
  };
}

function tick(state: RunState, events: SimEvent[]): { bossKilled: boolean } {
  return updateCombat(state, DT, events);
}

function run(state: RunState, events: SimEvent[], ticks: number): { bossKilled: boolean } {
  let result = { bossKilled: false };
  for (let i = 0; i < ticks; i++) {
    const r = tick(state, events);
    if (r.bossKilled) result = r;
  }
  return result;
}

function runUntil(
  state: RunState,
  events: SimEvent[],
  predicate: () => boolean,
  maxTicks = 300,
): { bossKilled: boolean; ticks: number } {
  let bossKilled = false;
  for (let i = 0; i < maxTicks; i++) {
    const r = tick(state, events);
    if (r.bossKilled) bossKilled = true;
    if (predicate()) return { bossKilled, ticks: i + 1 };
  }
  return { bossKilled, ticks: maxTicks };
}

function countEvents(events: SimEvent[], type: SimEvent["type"]): number {
  return events.filter((e) => e.type === type).length;
}

function deg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function projectileAngleDeg(p: Projectile): number {
  return deg(Math.atan2(p.vy, p.vx));
}

describe("snowball basic attack", () => {
  it("fires at 1.6/s with no modifiers (5 shots in 3 s at 30 Hz)", () => {
    const state = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(2, 3, 0, { hp: 100000, maxHp: 100000 })],
    });
    const events: SimEvent[] = [];
    run(state, events, 90);
    expect(countEvents(events, "throw")).toBe(5);
    expect(state.penguins[0]?.attackCount).toBe(5);
  });

  it("fires from the penguin with spec range/damage/radius/knockback and hits once", () => {
    const state = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(2, 5, 0, { hp: 100 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);

    expect(state.projectiles).toHaveLength(1);
    const proj = state.projectiles[0];
    expect(proj).toBeDefined();
    expect(proj?.kind).toBe("snowball");
    expect(proj?.team).toBe("penguin");
    expect(proj?.ownerId).toBe(1);
    expect(proj?.attackKind).toBe("snowball");
    expect(proj?.x).toBe(0);
    expect(proj?.y).toBe(0);
    expect(proj?.startX).toBe(0);
    expect(proj?.startY).toBe(0);
    expect(proj?.speed).toBe(16);
    expect(proj?.vx).toBeCloseTo(16, 10);
    expect(proj?.vy).toBeCloseTo(0, 10);
    expect(proj?.damage).toBe(10);
    expect(proj?.radius).toBe(0.35);
    expect(proj?.knockback).toBe(2.5);
    expect(proj?.pierceLeft).toBe(0);
    expect(proj?.maxRange).toBe(9);

    // Cast cue at penguin with base aim angle.
    const throws = events.filter((e) => e.type === "throw");
    expect(throws).toHaveLength(1);
    expect(throws[0]?.x).toBe(0);
    expect(throws[0]?.y).toBe(0);
    expect(throws[0]?.a).toBeCloseTo(0, 10);

    // Animation fields.
    expect(state.penguins[0]?.attackAnimTimer).toBeCloseTo(0.25, 10);
    expect(state.penguins[0]?.attackAnimKind).toBe("snowball");

    // Run until the projectile hits (before the next shot at 0.625 s).
    runUntil(state, events, () => state.enemies[0]!.hp < 100);
    expect(state.enemies[0]?.hp).toBe(90);
    expect(state.enemies[0]?.knockX).toBeCloseTo(2.5, 10);
    expect(state.enemies[0]?.knockY).toBeCloseTo(0, 10);
    expect(state.projectiles).toHaveLength(0);
    expect(countEvents(events, "snowball_hit")).toBe(1);
    const hits = events.filter((e) => e.type === "enemy_hit");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.a).toBe(10);
  });

  it("does not fire without a target in range (9 tiles)", () => {
    const far = makeState({
      penguins: [makePenguin(1, { facingX: 0, facingY: -1 })],
      enemies: [makeEnemy(2, 9.5, 0)],
    });
    const events: SimEvent[] = [];
    run(far, events, 60);
    expect(events).toHaveLength(0);
    expect(far.projectiles).toHaveLength(0);
    expect(far.penguins[0]?.attackCount).toBe(0);
    expect(far.penguins[0]?.basicCooldown).toBe(0);
    // Facing is left untouched when nothing fires.
    expect(far.penguins[0]?.facingX).toBe(0);
    expect(far.penguins[0]?.facingY).toBe(-1);

    const near = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(2, 8.5, 0)],
    });
    const nearEvents: SimEvent[] = [];
    tick(near, nearEvents);
    expect(countEvents(nearEvents, "throw")).toBe(1);
  });

  it("despawns after travelling its 9 tile range when nothing is hit", () => {
    const state = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(2, 8.5, 0)],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.projectiles).toHaveLength(1);
    state.enemies.length = 0; // remove target so the projectile misses

    // 16 ticks = 8.533 tiles travelled: still alive.
    run(state, events, 16);
    expect(state.projectiles).toHaveLength(1);
    // 17th tick reaches 9.067 tiles → removed by range/TTL.
    tick(state, events);
    expect(state.projectiles).toHaveLength(0);
    expect(countEvents(events, "snowball_hit")).toBe(0);
  });

  it("decays attackAnimTimer to zero", () => {
    const state = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(2, 3, 0, { hp: 100000, maxHp: 100000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.penguins[0]?.attackAnimTimer).toBeCloseTo(0.25, 10);
    run(state, events, 7);
    expect(state.penguins[0]?.attackAnimTimer).toBeGreaterThan(0);
    tick(state, events);
    expect(state.penguins[0]?.attackAnimTimer).toBe(0);
  });
});

describe("weapon basic attacks", () => {
  it("Frostbite Gauntlet fires 3 shards at -18°, 0°, +18° (speed 14, dmg 7)", () => {
    const state = makeState({
      penguins: [makePenguin(1, { equipped: equip({ hands: "frostbite_gauntlet" }) })],
      enemies: [makeEnemy(2, 3, 0, { hp: 100000, maxHp: 100000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);

    expect(countEvents(events, "shard_cast")).toBe(1);
    expect(events.find((e) => e.type === "shard_cast")?.a).toBeCloseTo(0, 10);
    expect(state.projectiles).toHaveLength(3);
    const angles: number[] = [];
    for (const proj of state.projectiles) {
      expect(proj.kind).toBe("shard");
      expect(proj.attackKind).toBe("frostbite_gauntlet");
      expect(proj.team).toBe("penguin");
      expect(proj.speed).toBe(14);
      expect(proj.damage).toBe(7);
      expect(proj.radius).toBe(0.25);
      expect(proj.pierceLeft).toBe(0);
      expect(proj.maxRange).toBe(5.5);
      expect(Math.hypot(proj.vx, proj.vy)).toBeCloseTo(14, 10);
      angles.push(projectileAngleDeg(proj));
    }
    angles.sort((a, b) => a - b);
    expect(angles[0]).toBeCloseTo(-18, 6);
    expect(angles[1]).toBeCloseTo(0, 6);
    expect(angles[2]).toBeCloseTo(18, 6);
    expect(state.penguins[0]?.attackAnimKind).toBe("frostbite_gauntlet");
  });

  it("Slush Slinger fires 3 pellets at -12°, 0°, +12° (speed 15, dmg 5)", () => {
    const state = makeState({
      penguins: [makePenguin(1, { equipped: equip({ hands: "slush_slinger" }) })],
      enemies: [makeEnemy(2, 3, 0, { hp: 100000, maxHp: 100000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);

    expect(countEvents(events, "slush_cast")).toBe(1);
    expect(state.projectiles).toHaveLength(3);
    const angles: number[] = [];
    for (const proj of state.projectiles) {
      expect(proj.kind).toBe("slush");
      expect(proj.attackKind).toBe("slush_slinger");
      expect(proj.speed).toBe(15);
      expect(proj.damage).toBe(5);
      expect(proj.radius).toBe(0.28);
      expect(proj.pierceLeft).toBe(0);
      expect(proj.maxRange).toBe(5);
      angles.push(projectileAngleDeg(proj));
    }
    angles.sort((a, b) => a - b);
    expect(angles[0]).toBeCloseTo(-12, 6);
    expect(angles[1]).toBeCloseTo(0, 6);
    expect(angles[2]).toBeCloseTo(12, 6);
    expect(state.penguins[0]?.attackAnimKind).toBe("slush_slinger");
  });

  it("Frozen Fish fires one infinite-pierce boomerang at speed 11", () => {
    const state = makeState({
      penguins: [makePenguin(1, { equipped: equip({ hands: "frozen_fish" }) })],
      enemies: [makeEnemy(2, 3, 0, { hp: 100000, maxHp: 100000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);

    expect(countEvents(events, "fish_throw")).toBe(1);
    expect(state.projectiles).toHaveLength(1);
    const proj = state.projectiles[0];
    expect(proj?.kind).toBe("fish");
    expect(proj?.attackKind).toBe("frozen_fish");
    expect(proj?.speed).toBe(11);
    expect(proj?.damage).toBe(12);
    expect(proj?.radius).toBe(0.45);
    expect(proj?.pierceLeft).toBe(Number.POSITIVE_INFINITY);
    expect(proj?.maxRange).toBe(7);
    expect(proj?.fishPhase).toBe("out");
    expect(state.penguins[0]?.attackAnimKind).toBe("frozen_fish");
  });

  it("Hot Skillet is an instant 180° arc that damages, knocks back and casts once", () => {
    const state = makeState({
      penguins: [makePenguin(1, { equipped: equip({ hands: "hot_skillet" }) })],
      enemies: [
        makeEnemy(10, 1, 0, { hp: 100 }), // nearest → aim +x
        makeEnemy(11, 1.5, 1.5, { hp: 100 }), // 45° in front
        makeEnemy(12, 2.65, 0, { hp: 100 }), // edge range: 2.3 + 0.4 = 2.7
        makeEnemy(13, 0, 2.6, { hp: 100 }), // exactly 90° (arc boundary)
        makeEnemy(14, -2, 0, { hp: 100 }), // behind
        makeEnemy(15, 2.8, 0, { hp: 100 }), // beyond edge range
      ],
    });
    const events: SimEvent[] = [];
    tick(state, events);

    expect(state.projectiles).toHaveLength(0);
    expect(countEvents(events, "skillet_swing")).toBe(1);
    expect(events.find((e) => e.type === "skillet_swing")?.a).toBeCloseTo(0, 10);
    expect(countEvents(events, "skillet_hit")).toBe(4);
    const hits = events.filter((e) => e.type === "enemy_hit");
    expect(hits).toHaveLength(4);
    for (const hit of hits) expect(hit.a).toBe(18);

    const byId = new Map(state.enemies.map((e) => [e.id, e]));
    expect(byId.size).toBe(6); // nobody died at 18 dmg vs 100 hp
    for (const id of [10, 11, 12, 13]) {
      expect(byId.get(id)?.hp).toBe(82);
    }
    expect(byId.get(14)?.hp).toBe(100);
    expect(byId.get(15)?.hp).toBe(100);
    // Knockback along penguin → target.
    expect(byId.get(10)?.knockX).toBeCloseTo(8, 10);
    expect(byId.get(10)?.knockY).toBeCloseTo(0, 10);
    expect(byId.get(13)?.knockX).toBeCloseTo(0, 10);
    expect(byId.get(13)?.knockY).toBeCloseTo(8, 10);
    expect(byId.get(11)?.knockX).toBeCloseTo(8 * Math.SQRT1_2, 10);
    expect(byId.get(11)?.knockY).toBeCloseTo(8 * Math.SQRT1_2, 10);
    // Behind/out-of-range targets had no knockback.
    expect(byId.get(14)?.knockX).toBe(0);
    expect(byId.get(15)?.knockX).toBe(0);
    expect(state.penguins[0]?.attackAnimKind).toBe("hot_skillet");
  });

  it("Hot Skillet reaches the boss with its 1.5 radius edge check and not beyond", () => {
    const hit = makeState({
      phase: "boss",
      penguins: [makePenguin(1, { equipped: equip({ hands: "hot_skillet" }) })],
      boss: makeBoss(3.7, 0, { hp: 100, maxHp: 100 }),
    });
    const hitEvents: SimEvent[] = [];
    const hitResult = tick(hit, hitEvents);
    expect(hitResult.bossKilled).toBe(false);
    expect(hit.boss?.hp).toBe(82);
    expect(countEvents(hitEvents, "skillet_swing")).toBe(1);
    expect(countEvents(hitEvents, "skillet_hit")).toBe(1);
    expect(countEvents(hitEvents, "enemy_hit")).toBe(1);

    const miss = makeState({
      phase: "boss",
      penguins: [makePenguin(1, { equipped: equip({ hands: "hot_skillet" }) })],
      boss: makeBoss(3.9, 0, { hp: 100, maxHp: 100 }),
    });
    const missEvents: SimEvent[] = [];
    tick(miss, missEvents);
    expect(miss.boss?.hp).toBe(100);
    expect(missEvents).toHaveLength(0);
    expect(miss.penguins[0]?.attackCount).toBe(0);
  });

  it("applies Snowflake Charm pierce through multiple enemies and stops after pierce + 1 hits", () => {
    const state = makeState({
      penguins: [makePenguin(1, { equipped: equip({ neck: "snowflake_charm" }) })],
      enemies: [
        makeEnemy(10, 2, 0, { hp: 100 }),
        makeEnemy(11, 3, 0, { hp: 100 }),
        makeEnemy(12, 4, 0, { hp: 100 }),
      ],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.projectiles[0]?.pierceLeft).toBe(1);

    runUntil(state, events, () => state.projectiles.length === 0);
    expect(state.enemies.find((e) => e.id === 10)?.hp).toBe(90);
    expect(state.enemies.find((e) => e.id === 11)?.hp).toBe(90);
    expect(state.enemies.find((e) => e.id === 12)?.hp).toBe(100);
    expect(countEvents(events, "snowball_hit")).toBe(2);
  });
});

describe("secondary icicle attack", () => {
  it("fires alongside the basic attack and pierces one extra enemy", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, {
          equipped: equip({ neck: "icicle_necklace" }),
          basicCooldown: 100, // isolate the icicle
        }),
      ],
      enemies: [
        makeEnemy(10, 3, 0, { hp: 100 }),
        makeEnemy(11, 4, 0, { hp: 100 }),
        makeEnemy(12, 5, 0, { hp: 100 }),
      ],
    });
    const events: SimEvent[] = [];
    tick(state, events);

    expect(countEvents(events, "icicle_cast")).toBe(1);
    expect(state.projectiles).toHaveLength(1);
    const icicle = state.projectiles[0];
    expect(icicle?.kind).toBe("icicle");
    expect(icicle?.attackKind).toBe("icicle");
    expect(icicle?.speed).toBe(18);
    expect(icicle?.damage).toBe(12);
    expect(icicle?.radius).toBe(0.3);
    expect(icicle?.pierceLeft).toBe(1);
    expect(icicle?.maxRange).toBe(10);

    runUntil(state, events, () => state.projectiles.length === 0);
    expect(state.enemies.find((e) => e.id === 10)?.hp).toBe(88);
    expect(state.enemies.find((e) => e.id === 11)?.hp).toBe(88);
    expect(state.enemies.find((e) => e.id === 12)?.hp).toBe(100);
    expect(countEvents(events, "icicle_hit")).toBe(2);
    const hits = events.filter((e) => e.type === "enemy_hit");
    expect(hits).toHaveLength(2);
    for (const hit of hits) expect(hit.a).toBe(12);
    expect(state.penguins[0]?.attackCount).toBe(0);
    expect(state.penguins[0]?.basicCooldown).toBeLessThan(100);
  });

  it("fires in the same tick as the basic attack", () => {
    const state = makeState({
      penguins: [makePenguin(1, { equipped: equip({ neck: "icicle_necklace" }) })],
      enemies: [makeEnemy(10, 3, 0, { hp: 100 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);

    expect(state.projectiles).toHaveLength(2);
    expect(state.projectiles.map((p) => p.kind).sort()).toEqual(["icicle", "snowball"]);
    expect(countEvents(events, "throw")).toBe(1);
    expect(countEvents(events, "icicle_cast")).toBe(1);
    expect(state.penguins[0]?.attackCount).toBe(1);

    runUntil(state, events, () => state.projectiles.length === 0);
    expect(state.enemies[0]?.hp).toBe(100 - 10 - 12);
  });

  it("fires at 1/1.5 s and 30% faster with Ice Crown", () => {
    const withoutCrown = makeState({
      penguins: [
        makePenguin(1, {
          equipped: equip({ neck: "icicle_necklace" }),
          basicCooldown: 1000,
        }),
      ],
      enemies: [makeEnemy(10, 3, 0, { hp: 100000, maxHp: 100000 })],
    });
    const eventsA: SimEvent[] = [];
    run(withoutCrown, eventsA, 180); // 6 s
    expect(countEvents(eventsA, "icicle_cast")).toBe(4);

    const withCrown = makeState({
      penguins: [
        makePenguin(1, {
          equipped: equip({ neck: "icicle_necklace", head: "ice_crown" }),
          basicCooldown: 1000,
        }),
      ],
      enemies: [makeEnemy(10, 3, 0, { hp: 100000, maxHp: 100000 })],
    });
    const eventsB: SimEvent[] = [];
    run(withCrown, eventsB, 180);
    expect(countEvents(eventsB, "icicle_cast")).toBe(6);
  });

  it("does not count as a basic attack for Blizzard Volley", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, {
          equipped: equip({
            neck: "icicle_necklace",
            head: "trapper_cap",
            feet: "springy_snowshoes",
          }),
        }),
      ],
      enemies: [makeEnemy(10, 9.5, 0, { hp: 100000, maxHp: 100000 })], // outside basic 9, inside icicle 10
    });
    const events: SimEvent[] = [];
    run(state, events, 180);
    expect(countEvents(events, "throw")).toBe(0);
    expect(countEvents(events, "icicle_cast")).toBeGreaterThan(0);
    expect(state.penguins[0]?.attackCount).toBe(0);
  });
});

describe("Frozen Fish boomerang", () => {
  it("flies out at 11 to range 7, returns at 13 and hits each enemy once per pass", () => {
    const state = makeState({
      penguins: [makePenguin(1, { equipped: equip({ hands: "frozen_fish" }) })],
      enemies: [
        makeEnemy(10, 3, 0, { hp: 1000, maxHp: 1000 }),
        makeEnemy(11, 4.5, 0, { hp: 1000, maxHp: 1000 }),
        makeEnemy(12, 3, 1.2, { hp: 1000, maxHp: 1000 }), // off the line
        makeEnemy(13, -4, 0, { hp: 1000, maxHp: 1000 }), // behind the owner, farther than #10
      ],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.projectiles).toHaveLength(1);
    // Keep this to a single fish so the boomerang pass is isolated.
    state.penguins[0]!.basicCooldown = 1000;

    let maxX = 0;
    let sawReturnSpeed = false;
    let sawBackPhase = false;
    for (let i = 0; i < 200 && state.projectiles.length > 0; i++) {
      tick(state, events);
      const proj = state.projectiles[0];
      if (!proj) break;
      maxX = Math.max(maxX, proj.x);
      if (proj.fishPhase === "back") {
        sawBackPhase = true;
        if (Math.abs(Math.hypot(proj.vx, proj.vy) - 13) < 1e-6) sawReturnSpeed = true;
      }
    }

    expect(sawBackPhase).toBe(true);
    expect(sawReturnSpeed).toBe(true);
    // Outbound range is 7 tiles (allow the last 11/30 tile step before turnaround).
    expect(maxX).toBeGreaterThanOrEqual(7 - 0.01);
    expect(maxX).toBeLessThanOrEqual(7 + 11 * DT + 1e-6);
    // Despawned near the owner.
    expect(state.projectiles).toHaveLength(0);
    expect(countEvents(events, "fish_hit")).toBe(4);
    expect(countEvents(events, "fish_throw")).toBe(1);
    expect(state.enemies.find((e) => e.id === 10)?.hp).toBe(1000 - 24);
    expect(state.enemies.find((e) => e.id === 11)?.hp).toBe(1000 - 24);
    expect(state.enemies.find((e) => e.id === 12)?.hp).toBe(1000);
    expect(state.enemies.find((e) => e.id === 13)?.hp).toBe(1000);
    // Fish knockback is 0.
    expect(state.enemies.find((e) => e.id === 10)?.knockX).toBe(0);
  });
});

describe("Blizzard Volley (Flurry 2-piece)", () => {
  it("every 5th basic attack adds two ±15° copies with one cast cue, then resets", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, {
          equipped: equip({ neck: "snowflake_charm", body: "snowmans_coat" }),
        }),
      ],
      enemies: [makeEnemy(10, 3, 0, { hp: 1000000, maxHp: 1000000 })],
    });

    const spawnedByAttack: {
      attackCount: number;
      count: number;
      angles: number[];
      casts: number;
    }[] = [];
    for (let i = 0; i < 200; i++) {
      const idsBefore = new Set(state.projectiles.map((p) => p.id));
      const events: SimEvent[] = [];
      tick(state, events);
      const attackCount = state.penguins[0]?.attackCount ?? 0;
      if (attackCount !== spawnedByAttack.length) {
        const fresh = state.projectiles.filter((p) => !idsBefore.has(p.id));
        spawnedByAttack.push({
          attackCount,
          count: fresh.length,
          angles: fresh.map(projectileAngleDeg).sort((a, b) => a - b),
          casts: countEvents(events, "throw"),
        });
      }
      if (attackCount >= 11) break;
    }

    expect(spawnedByAttack).toHaveLength(11);
    // Attack 5 and 10 are volleys: 3 projectiles, 1 throw cue each; all others are single.
    for (const entry of spawnedByAttack) {
      const isVolley = entry.attackCount % 5 === 0;
      expect(entry.casts).toBe(1);
      if (isVolley) {
        expect(entry.count).toBe(3);
        expect(entry.angles[0]).toBeCloseTo(-15, 6);
        expect(entry.angles[1]).toBeCloseTo(0, 6);
        expect(entry.angles[2]).toBeCloseTo(15, 6);
      } else {
        expect(entry.count).toBe(1);
        expect(entry.angles[0]).toBeCloseTo(0, 6);
      }
    }
    // 5th volley, 6th normal (reset), 10th volley again.
    expect(spawnedByAttack[4]?.count).toBe(3);
    expect(spawnedByAttack[5]?.count).toBe(1);
    expect(spawnedByAttack[9]?.count).toBe(3);
  });

  it("volleys multi-projectile weapons: gauntlet's 5th shot fires 9 shards with one cast cue", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, {
          equipped: equip({
            hands: "frostbite_gauntlet",
            neck: "snowflake_charm",
            body: "snowmans_coat",
          }),
        }),
      ],
      enemies: [makeEnemy(10, 3, 0, { hp: 1000000, maxHp: 1000000 })],
    });

    for (let i = 0; i < 150; i++) {
      const idsBefore = new Set(state.projectiles.map((p) => p.id));
      const events: SimEvent[] = [];
      tick(state, events);
      const attackCount = state.penguins[0]?.attackCount ?? 0;
      if (attackCount === 5) {
        const fresh = state.projectiles.filter((p) => !idsBefore.has(p.id));
        expect(fresh).toHaveLength(9);
        expect(countEvents(events, "shard_cast")).toBe(1);
        const angles = fresh.map(projectileAngleDeg).sort((a, b) => a - b);
        const expected = [-33, -18, -15, -3, 0, 3, 15, 18, 33];
        expected.forEach((angle, index) => {
          expect(angles[index]).toBeCloseTo(angle, 5);
        });
        expect(state.penguins[0]?.attackAnimKind).toBe("frostbite_gauntlet");
        break;
      }
    }
    expect(state.penguins[0]?.attackCount).toBe(5);
  });

  it("volleys melee weapons: 5th skillet swing strikes 3 times with one swing cue", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, {
          equipped: equip({
            hands: "hot_skillet",
            neck: "snowflake_charm",
            body: "snowmans_coat",
          }),
        }),
      ],
      enemies: [makeEnemy(10, 1.5, 0, { hp: 1000000, maxHp: 1000000 })],
    });
    const events: SimEvent[] = [];
    for (let i = 0; i < 160; i++) {
      const before = state.enemies[0]?.hp ?? 0;
      const tickEvents: SimEvent[] = [];
      tick(state, tickEvents);
      events.push(...tickEvents);
      if (state.penguins[0]?.attackCount === 5) {
        expect(countEvents(tickEvents, "skillet_swing")).toBe(1);
        expect(countEvents(tickEvents, "skillet_hit")).toBe(3);
        expect(countEvents(tickEvents, "enemy_hit")).toBe(3);
        expect(before - (state.enemies[0]?.hp ?? 0)).toBe(54);
        break;
      }
    }
    expect(state.penguins[0]?.attackCount).toBe(5);
    // 4 earlier swings hit once each.
    expect(countEvents(events, "skillet_swing")).toBe(5);
    expect(countEvents(events, "skillet_hit")).toBe(7);
  });
});

describe("targeting, facing and active states", () => {
  it("faces the aim and reports the base aim angle in each cast event", () => {
    const state = makeState({
      penguins: [makePenguin(1, { facingX: 0, facingY: -1 })],
      enemies: [makeEnemy(10, 3, 4, { hp: 100000, maxHp: 100000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.penguins[0]?.facingX).toBeCloseTo(0.6, 10);
    expect(state.penguins[0]?.facingY).toBeCloseTo(0.8, 10);
    const throwEvent = events.find((e) => e.type === "throw");
    expect(throwEvent?.a).toBeCloseTo(Math.atan2(4, 3), 10);
    const proj = state.projectiles[0];
    expect(proj?.vx).toBeCloseTo(16 * 0.6, 10);
    expect(proj?.vy).toBeCloseTo(16 * 0.8, 10);
  });

  it("faces the icicle target when only the icicle fires", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, {
          equipped: equip({ neck: "icicle_necklace" }),
          basicCooldown: 100,
          facingX: -1,
          facingY: 0,
        }),
      ],
      enemies: [makeEnemy(10, 0, 5, { hp: 100000, maxHp: 100000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.penguins[0]?.facingX).toBeCloseTo(0, 10);
    expect(state.penguins[0]?.facingY).toBeCloseTo(1, 10);
    const cast = events.find((e) => e.type === "icicle_cast");
    expect(cast?.a).toBeCloseTo(Math.PI / 2, 10);
  });

  it("only active penguins (normal, carrying) attack", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, { state: "normal" }),
        makePenguin(2, { state: "downed" }),
        makePenguin(3, { state: "frozenSolid" }),
        makePenguin(4, { state: "disconnected" }),
        makePenguin(5, { state: "carrying" }),
      ],
      enemies: [makeEnemy(10, 3, 0, { hp: 100000, maxHp: 100000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.penguins[0]?.attackCount).toBe(1);
    expect(state.penguins[1]?.attackCount).toBe(0);
    expect(state.penguins[2]?.attackCount).toBe(0);
    expect(state.penguins[3]?.attackCount).toBe(0);
    expect(state.penguins[4]?.attackCount).toBe(1);
    expect(countEvents(events, "throw")).toBe(2);
  });

  it("targets the nearest of enemies or boss; ignores enemies beyond range", () => {
    const state = makeState({
      phase: "boss",
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(10, 5, 0, { hp: 100000, maxHp: 100000 })],
      boss: makeBoss(2, 0, { hp: 100000, maxHp: 100000 }),
    });
    const events: SimEvent[] = [];
    tick(state, events);
    const proj = state.projectiles[0];
    expect(proj?.vx).toBeGreaterThan(0);
    expect(Math.abs(proj?.vy ?? 1)).toBeLessThan(1e-9);
    expect(proj?.damage).toBe(10);
    // The nearest target is the boss; the projectile hits it, not the farther enemy.
    runUntil(state, events, () => state.projectiles.length === 0);
    expect(state.boss?.hp).toBe(100000 - 10);
    expect(state.enemies[0]?.hp).toBe(100000);
  });
});

describe("chill", () => {
  function hitWith(gear: Equipment, ticks = 12): { state: RunState; events: SimEvent[] } {
    const state = makeState({
      penguins: [makePenguin(1, { equipped: gear })],
      enemies: [makeEnemy(10, 3, 0, { hp: 1000, maxHp: 1000 })],
    });
    const events: SimEvent[] = [];
    run(state, events, ticks);
    return { state, events };
  }

  it("does not chill without chill gear", () => {
    const { state } = hitWith(createEmptyEquipment());
    expect(state.enemies[0]?.hp).toBe(990);
    expect(state.enemies[0]?.chillFactor).toBe(0);
    expect(state.enemies[0]?.chillTimer).toBe(0);
  });

  it("applies Glacier Vest chill 20% for 1 s", () => {
    const { state } = hitWith(equip({ body: "glacier_vest" }));
    expect(state.enemies[0]?.hp).toBe(990);
    expect(state.enemies[0]?.chillFactor).toBeCloseTo(0.2, 10);
    expect(state.enemies[0]?.chillTimer).toBeCloseTo(1.0, 10);
  });

  it("applies Deep Freeze chill 25% for 1.5 s (overrides Glacier Vest)", () => {
    const { state } = hitWith(equip({ body: "glacier_vest", feet: "ice_skates" }));
    expect(state.enemies[0]?.chillFactor).toBeCloseTo(0.25, 10);
    expect(state.enemies[0]?.chillTimer).toBeCloseTo(1.5, 10);
  });

  it("max-refreshes existing chill without weakening it or shortening its timer", () => {
    // Existing weaker/shorter chill gets upgraded and refreshed.
    const upgraded = makeState({
      penguins: [makePenguin(1, { equipped: equip({ body: "glacier_vest", feet: "ice_skates" }) })],
      enemies: [makeEnemy(10, 3, 0, { hp: 1000, maxHp: 1000, chillFactor: 0.2, chillTimer: 0.3 })],
    });
    const eventsA: SimEvent[] = [];
    run(upgraded, eventsA, 40);
    expect(upgraded.enemies[0]?.chillFactor).toBeCloseTo(0.25, 10);
    expect(upgraded.enemies[0]?.chillTimer).toBeCloseTo(1.5, 10);

    // Existing stronger/longer chill is kept (factor 0.3, timer 2.0 > 1.5).
    const kept = makeState({
      penguins: [makePenguin(1, { equipped: equip({ body: "glacier_vest", feet: "ice_skates" }) })],
      enemies: [makeEnemy(10, 3, 0, { hp: 1000, maxHp: 1000, chillFactor: 0.3, chillTimer: 2.0 })],
    });
    const eventsB: SimEvent[] = [];
    run(kept, eventsB, 40);
    expect(kept.enemies[0]?.chillFactor).toBeCloseTo(0.3, 10);
    expect(kept.enemies[0]?.chillTimer).toBeCloseTo(2.0, 10);

    // Weak Glacier Vest hit does not downgrade a Deep Freeze chill or shorten its timer.
    const preserved = makeState({
      penguins: [makePenguin(1, { equipped: equip({ body: "glacier_vest" }) })],
      enemies: [makeEnemy(10, 3, 0, { hp: 1000, maxHp: 1000, chillFactor: 0.25, chillTimer: 2.0 })],
    });
    const eventsC: SimEvent[] = [];
    run(preserved, eventsC, 40);
    expect(preserved.enemies[0]?.chillFactor).toBeCloseTo(0.25, 10);
    expect(preserved.enemies[0]?.chillTimer).toBeCloseTo(2.0, 10);
  });

  it("reads the owner's current stats at hit time", () => {
    const state = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(10, 6, 0, { hp: 1000, maxHp: 1000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events); // fire with no gear
    expect(state.projectiles).toHaveLength(1);
    state.penguins[0]!.equipped = equip({ body: "glacier_vest" });
    runUntil(state, events, () => state.enemies[0]!.hp < 1000);
    expect(state.enemies[0]?.chillFactor).toBeCloseTo(0.2, 10);
    expect(state.enemies[0]?.chillTimer).toBeCloseTo(1.0, 10);
  });

  it("chills enemies on melee hits", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, { equipped: equip({ hands: "hot_skillet", body: "glacier_vest" }) }),
      ],
      enemies: [makeEnemy(10, 1.5, 0, { hp: 1000, maxHp: 1000 })],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.enemies[0]?.hp).toBe(982);
    expect(state.enemies[0]?.chillFactor).toBeCloseTo(0.2, 10);
    expect(state.enemies[0]?.chillTimer).toBeCloseTo(1.0, 10);
  });

  it("applies half chill factor to the boss", () => {
    const state = makeState({
      phase: "boss",
      penguins: [makePenguin(1, { equipped: equip({ body: "glacier_vest", feet: "ice_skates" }) })],
      boss: makeBoss(3, 0, { hp: 1000, maxHp: 1000 }),
    });
    const events: SimEvent[] = [];
    runUntil(state, events, () => state.boss!.hp < 1000);
    expect(state.boss?.hp).toBe(990);
    expect(state.boss?.chillFactor).toBeCloseTo(0.125, 10);
    expect(state.boss?.chillTimer).toBeCloseTo(1.5, 10);
  });
});

describe("enemy frostballs", () => {
  function makeFrostball(x: number, y: number, overrides: Partial<Projectile> = {}): Projectile {
    return makeProjectile({
      id: 700,
      kind: "frostball",
      team: "enemy",
      ownerId: 99,
      x,
      y,
      vx: 8,
      vy: 0,
      speed: 8,
      radius: 0.35,
      damage: 10,
      knockback: 6,
      ttl: 2.5,
      maxTtl: 2.5,
      maxRange: 20,
      pierceLeft: 0,
      attackKind: "frostball",
      startX: x,
      startY: y,
      ...overrides,
    });
  }

  it("hits an active penguin for 10 heat damage, knocks back 6 along velocity, and removes", () => {
    const state = makeState({
      penguins: [makePenguin(1, { heat: 100 })],
      projectiles: [makeFrostball(-1, 0)],
    });
    const events: SimEvent[] = [];
    runUntil(state, events, () => state.projectiles.length === 0);
    expect(state.penguins[0]?.heat).toBe(90);
    expect(state.penguins[0]?.knockX).toBeCloseTo(6, 10);
    expect(state.penguins[0]?.knockY).toBeCloseTo(0, 10);
    const hits = events.filter((e) => e.type === "frostball_hit");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.x).toBe(0);
    expect(hits[0]?.y).toBe(0);
  });

  it("knockback follows diagonal velocity", () => {
    const state = makeState({
      penguins: [makePenguin(1, { heat: 100 })],
      // Projectile directly on the diagonal toward the penguin: dir (0.6, 0.8).
      projectiles: [makeFrostball(-0.6, -0.8, { vx: 4.8, vy: 6.4, speed: 8 })],
    });
    const events: SimEvent[] = [];
    runUntil(state, events, () => state.projectiles.length === 0);
    expect(state.penguins[0]?.heat).toBe(90);
    expect(state.penguins[0]?.knockX).toBeCloseTo(3.6, 6);
    expect(state.penguins[0]?.knockY).toBeCloseTo(4.8, 6);
  });

  it("hits carrying penguins and passes through downed / frozen / disconnected ones", () => {
    const state = makeState({
      penguins: [
        makePenguin(1, { state: "carrying", heat: 100, x: 0, y: 0 }),
        makePenguin(2, { state: "downed", heat: 50, x: -3, y: 0 }),
        makePenguin(3, { state: "frozenSolid", heat: 25, x: -3, y: 0 }),
        makePenguin(4, { state: "disconnected", heat: 40, x: -3, y: 0 }),
        makePenguin(5, { state: "normal", heat: 100, x: 6, y: 0 }),
      ],
      projectiles: [makeFrostball(-4, 0)],
    });
    const events: SimEvent[] = [];
    runUntil(state, events, () => state.projectiles.length === 0);
    expect(state.penguins[0]?.heat).toBe(90);
    expect(state.penguins[1]?.heat).toBe(50);
    expect(state.penguins[2]?.heat).toBe(25);
    expect(state.penguins[3]?.heat).toBe(40);
    // Frostball is removed after hitting penguin 1, so penguin 5 is untouched.
    expect(state.penguins[4]?.heat).toBe(100);
    expect(countEvents(events, "frostball_hit")).toBe(1);
  });

  it("expires at its TTL when it hits nothing", () => {
    const state = makeState({
      penguins: [makePenguin(1, { x: 100, y: 100 })],
      projectiles: [makeFrostball(0, 0)],
    });
    const events: SimEvent[] = [];
    run(state, events, 80);
    expect(state.projectiles).toHaveLength(0);
    expect(events).toHaveLength(0);
  });
});

describe("enemy deaths", () => {
  it("kills a Snow Flea, removes it, counts the kill and emits hit then flea_die", () => {
    const state = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(10, 3, 0, { type: "flea", hp: 10, maxHp: 20 })],
    });
    const events: SimEvent[] = [];
    runUntil(state, events, () => state.enemies.length === 0);
    expect(state.kills).toBe(1);
    const types = events.map((e) => e.type);
    expect(types).toContain("snowball_hit");
    expect(types).toContain("enemy_hit");
    expect(types.filter((t) => t === "flea_die")).toHaveLength(1);
    const die = events.find((e) => e.type === "flea_die");
    expect(die?.x).toBe(3);
    expect(die?.y).toBe(0);
    expect(types.indexOf("enemy_hit")).toBeLessThan(types.indexOf("flea_die"));
  });

  it("emits thief_die / shaman_die and only drops a Heat Mote for a stealing thief", () => {
    const thiefNoSteal = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(10, 3, 0, { type: "thief", hp: 10, maxHp: 40, stealing: false })],
    });
    const eventsA: SimEvent[] = [];
    runUntil(thiefNoSteal, eventsA, () => thiefNoSteal.enemies.length === 0);
    expect(countEvents(eventsA, "thief_die")).toBe(1);
    expect(thiefNoSteal.motes).toHaveLength(0);
    expect(thiefNoSteal.kills).toBe(1);

    const thiefSteal = makeState({
      penguins: [makePenguin(1)],
      enemies: [
        makeEnemy(10, 3, 1, { type: "thief", hp: 10, maxHp: 40, stealing: true, state: "flee" }),
      ],
    });
    const eventsB: SimEvent[] = [];
    tick(thiefSteal, eventsB); // fire the snowball (consumes one nextId)
    const expectedMoteId = thiefSteal.nextId;
    runUntil(thiefSteal, eventsB, () => thiefSteal.enemies.length === 0);
    expect(countEvents(eventsB, "thief_die")).toBe(1);
    expect(thiefSteal.motes).toHaveLength(1);
    expect(thiefSteal.motes[0]).toEqual({
      id: expectedMoteId,
      x: 3,
      y: 1,
      ttl: MOTE_TTL,
    });
    expect(thiefSteal.kills).toBe(1);

    const shaman = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(10, 3, 0, { type: "shaman", hp: 10, maxHp: 80 })],
    });
    const eventsC: SimEvent[] = [];
    runUntil(shaman, eventsC, () => shaman.enemies.length === 0);
    expect(countEvents(eventsC, "shaman_die")).toBe(1);
    expect(shaman.motes).toHaveLength(0);
    expect(shaman.kills).toBe(1);
  });

  it("does not double-hit or double-count an enemy killed by two projectiles in one tick", () => {
    const state = makeState({
      penguins: [],
      enemies: [makeEnemy(10, 3, 0, { hp: 10 })],
      projectiles: [
        makeProjectile({ id: 501, x: 3, y: 0, startX: 3, startY: 0 }),
        makeProjectile({ id: 502, x: 3, y: 0, startX: 3, startY: 0 }),
      ],
    });
    const events: SimEvent[] = [];
    tick(state, events);
    expect(state.enemies).toHaveLength(0);
    expect(state.kills).toBe(1);
    expect(countEvents(events, "flea_die")).toBe(1);
    expect(countEvents(events, "enemy_hit")).toBe(1);
    expect(countEvents(events, "snowball_hit")).toBe(1);
  });

  it("a dead enemy is no longer targeted or hit", () => {
    const state = makeState({
      penguins: [makePenguin(1)],
      enemies: [makeEnemy(10, 3, 0, { hp: 10 })],
    });
    const events: SimEvent[] = [];
    // First kill.
    runUntil(state, events, () => state.enemies.length === 0);
    const throwCountAfterKill = countEvents(events, "throw");
    expect(throwCountAfterKill).toBeGreaterThanOrEqual(1);
    // Keep going: no enemies left, so no more shots.
    run(state, events, 90);
    expect(countEvents(events, "throw")).toBe(throwCountAfterKill);
    expect(countEvents(events, "flea_die")).toBe(1);
    expect(state.kills).toBe(1);
  });
});

describe("boss", () => {
  it("is immune and untargetable during intro, then takes damage once idle", () => {
    const state = makeState({
      phase: "boss",
      penguins: [makePenguin(1)],
      boss: makeBoss(3, 0, { state: "intro", hp: 600, maxHp: 600 }),
    });
    const events: SimEvent[] = [];
    run(state, events, 60);
    expect(events).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);
    expect(state.penguins[0]?.attackCount).toBe(0);
    expect(state.boss?.hp).toBe(600);

    state.boss!.state = "idle";
    tick(state, events);
    expect(countEvents(events, "throw")).toBe(1);
    expect(state.projectiles).toHaveLength(1);

    const result = runUntil(state, events, () => state.boss!.hp < 600);
    expect(result.bossKilled).toBe(false);
    expect(state.boss?.hp).toBe(590);
    expect(state.boss?.state).toBe("idle");
    expect(countEvents(events, "snowball_hit")).toBe(1);
    const hit = events.find((e) => e.type === "enemy_hit");
    expect(hit?.a).toBe(10);
    expect(hit?.x).toBe(3);
    expect(hit?.y).toBe(0);
  });

  it("kills the boss once, emits boss_die once and returns bossKilled once", () => {
    const state = makeState({
      phase: "boss",
      penguins: [makePenguin(1)],
      boss: makeBoss(3, 0, { state: "idle", hp: 5, maxHp: 600 }),
    });
    const events: SimEvent[] = [];
    tick(state, events); // fire
    const result = runUntil(state, events, () => state.boss!.state === "dead", 30);
    expect(result.bossKilled).toBe(true);
    expect(state.boss?.hp).toBe(0);
    expect(state.boss?.state).toBe("dead");
    expect(state.kills).toBe(1);
    expect(countEvents(events, "boss_die")).toBe(1);
    expect(countEvents(events, "boss_die")).toBe(1);
    const die = events.find((e) => e.type === "boss_die");
    expect(die?.x).toBe(3);
    expect(die?.y).toBe(0);

    // Further ticks never fire at or kill the dead boss again.
    const throwsBefore = countEvents(events, "throw");
    for (let i = 0; i < 90; i++) {
      const r = tick(state, events);
      expect(r.bossKilled).toBe(false);
    }
    expect(countEvents(events, "boss_die")).toBe(1);
    expect(state.kills).toBe(1);
    expect(state.projectiles).toHaveLength(0);
    // Only the original shot was fired (it may have fired once more before the hit landed).
    expect(countEvents(events, "throw")).toBe(throwsBefore);
  });

  it("does not double-kill when two projectiles hit the lethal boss in the same tick", () => {
    const state = makeState({
      phase: "boss",
      penguins: [],
      boss: makeBoss(3, 0, { state: "idle", hp: 5, maxHp: 600 }),
      projectiles: [
        makeProjectile({ id: 501, x: 3, y: 0, startX: 3, startY: 0 }),
        makeProjectile({ id: 502, x: 3, y: 0, startX: 3, startY: 0 }),
      ],
    });
    const events: SimEvent[] = [];
    const result = tick(state, events);
    expect(result.bossKilled).toBe(true);
    expect(state.boss?.hp).toBe(0);
    expect(state.boss?.state).toBe("dead");
    expect(state.kills).toBe(1);
    expect(countEvents(events, "boss_die")).toBe(1);
    expect(countEvents(events, "enemy_hit")).toBe(1);
  });

  it("ignores dead state for targeting and collisions", () => {
    const state = makeState({
      phase: "boss",
      penguins: [makePenguin(1)],
      boss: makeBoss(3, 0, { state: "dead", hp: 0, maxHp: 600 }),
    });
    const events: SimEvent[] = [];
    run(state, events, 60);
    expect(events).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);
    expect(state.kills).toBe(0);
  });

  it("does not apply knockback to the boss and only chills at half factor", () => {
    const state = makeState({
      phase: "boss",
      penguins: [makePenguin(1, { equipped: equip({ body: "glacier_vest", feet: "ice_skates" }) })],
      boss: makeBoss(3, 0, { state: "idle", hp: 600, maxHp: 600 }),
    });
    const events: SimEvent[] = [];
    runUntil(state, events, () => state.boss!.hp < 600);
    expect(state.boss?.x).toBe(3);
    expect(state.boss?.y).toBe(0);
    expect(state.boss?.hp).toBe(590);
    expect(state.boss?.chillFactor).toBeCloseTo(0.125, 10);
    expect(state.boss?.chillTimer).toBeCloseTo(1.5, 10);
    // No knock fields on Boss: type stays untouched by combat.
    expect("knockX" in (state.boss as object)).toBe(false);
  });
});

describe("weapon animation kind coverage", () => {
  it("sets attackAnimKind from the weapon spec for every basic weapon", () => {
    const cases: [Partial<Record<Slot, ItemId>>, WeaponId][] = [
      [{}, "snowball"],
      [{ hands: "hot_skillet" }, "hot_skillet"],
      [{ hands: "frostbite_gauntlet" }, "frostbite_gauntlet"],
      [{ hands: "frozen_fish" }, "frozen_fish"],
      [{ hands: "slush_slinger" }, "slush_slinger"],
    ];
    for (const [gear, weapon] of cases) {
      const state = makeState({
        penguins: [makePenguin(1, { equipped: equip(gear) })],
        enemies: [makeEnemy(10, 2, 0, { hp: 100000, maxHp: 100000 })],
      });
      const events: SimEvent[] = [];
      tick(state, events);
      expect(state.penguins[0]?.attackAnimKind).toBe(weapon);
      expect(state.penguins[0]?.attackAnimTimer).toBeCloseTo(0.25, 10);
    }
  });
});
