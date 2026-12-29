import { describe, expect, it } from "vite-plus/test";
import { createRun } from "../sim/createRun";
import { ITEM_IDS } from "../sim/items";
import { createInterior } from "../sim/roomGen";
import type { SimEvent, SimEventType } from "../sim/types";
import {
  applyStaticAndSnapshot,
  buildStaticState,
  buildViewSnapshot,
  decodeInputs,
  decodeSnapshot,
  encodeInputs,
  encodeSnapshot,
  EVENT_TYPES,
  EVENT_TYPES_EXHAUSTIVE,
  interpolateState,
  parseRunStaticState,
  parseViewSnapshot,
  peerByPenguinMap,
  structuralSignature,
  type InputEntry,
  type SnapshotBoss,
  type SnapshotEnemy,
  type SnapshotPenguin,
  type SnapshotProjectile,
  type ViewSnapshot,
} from "./protocol";

const EPS = 1 / 64 + 1e-6;
const TIME_EPS = 1 / 256 + 1e-6;

function close(actual: number, expected: number, tol: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(tol, Math.abs(expected) * 1e-5));
}

function fullEquipment(filled = true) {
  return {
    head: filled ? ITEM_IDS[0]! : null,
    neck: filled ? ITEM_IDS[1]! : null,
    hands: filled ? ITEM_IDS[9]! : null,
    body: filled ? ITEM_IDS[4]! : null,
    feet: filled ? ITEM_IDS[5]! : null,
  };
}

function makePenguin(overrides: Partial<SnapshotPenguin> = {}): SnapshotPenguin {
  return {
    id: 1,
    x: 1.25,
    y: -2.5,
    facingX: 0.5,
    facingY: -0.25,
    state: "carrying",
    heat: 42.5,
    maxHeat: 75,
    frostbite: true,
    thawUsed: true,
    thawProgress: 0.75,
    carryingId: 2,
    carriedBy: null,
    equipped: fullEquipment(),
    basicCooldown: 0.25,
    icicleCooldown: 1.5,
    attackAnimTimer: 0.125,
    attackAnimKind: "frozen_fish",
    attackCount: 17,
    spawnTimer: 2.5,
    knockX: -1.25,
    knockY: 0.5,
    interactWasDown: false,
    interactPressed: false,
    ...overrides,
  };
}

function makeEnemy(i: number, overrides: Partial<SnapshotEnemy> = {}): SnapshotEnemy {
  return {
    id: 100 + i,
    type: i % 3 === 0 ? "flea" : i % 3 === 1 ? "thief" : "shaman",
    x: 3.25 + i * 0.5,
    y: -4.75 - i * 0.25,
    hp: 12.5,
    maxHp: 40,
    state: i % 2 === 0 ? "chase" : "flee",
    targetId: i % 2 === 0 ? 1 : null,
    attackTimer: 0.75,
    fleeTimer: 1.25,
    stealing: i % 2 === 1,
    telegraph: i % 3 === 2,
    chillFactor: 0.25,
    chillTimer: 0.5,
    isAdd: i % 5 === 0,
    knockX: 0.5,
    knockY: -0.25,
    farTimer: 3.5,
    ...overrides,
  };
}

function makeProjectile(
  i: number,
  overrides: Partial<SnapshotProjectile> = {},
): SnapshotProjectile {
  const kinds = ["snowball", "icicle", "shard", "slush", "fish", "frostball"] as const;
  const attackKinds = [
    "snowball",
    "hot_skillet",
    "frostbite_gauntlet",
    "frozen_fish",
    "slush_slinger",
    "icicle",
    "frostball",
  ] as const;
  return {
    id: 300 + i,
    kind: kinds[i % kinds.length]!,
    team: i % 2 === 0 ? "penguin" : "enemy",
    ownerId: i % 2 === 0 ? 1 : null,
    x: 5.5 + i,
    y: -3.25,
    vx: -4.5,
    vy: 2.25,
    speed: 9.5,
    radius: 0.375,
    damage: 12,
    knockback: 3.5,
    ttl: 1.75,
    maxTtl: 2.5,
    traveled: 8.25,
    maxRange: 35,
    pierceLeft: i % 3 === 0 ? Number.POSITIVE_INFINITY : 2,
    hitIds: i % 2 === 0 ? [101, 102] : [],
    fishPhase: i % 2 === 0 ? "back" : "out",
    attackKind: attackKinds[i % attackKinds.length]!,
    startX: 4.25,
    startY: -3.5,
    ...overrides,
  };
}

function makeBoss(overrides: Partial<SnapshotBoss> = {}): SnapshotBoss {
  return {
    x: -12.5,
    y: 8.25,
    hp: 350.5,
    maxHp: 600,
    state: "chargeTelegraph",
    stateTimer: 0.75,
    nextActionTimer: 4.5,
    summonTimer: 12.25,
    targetId: 2,
    actionDirX: -0.5,
    actionDirY: 0.25,
    chargeRemaining: 6.5,
    chargeHitIds: [1, 3, 5],
    roar66: true,
    roar33: false,
    chillFactor: 0.5,
    chillTimer: 1.25,
    ...overrides,
  };
}

function makeEvents(): SimEvent[] {
  const types: SimEventType[] = ["throw", "exit_timer", "enemy_hit", "boss_die", "drop"];
  return [
    { id: 1, type: "throw", x: 1.25, y: -2.5 },
    { id: 2, type: "exit_timer", x: -0.5, y: 3, a: 9 },
    { id: 3, type: "enemy_hit", x: 3.75, y: 4.25, a: 18, b: 0.5 },
    { id: 4, type: "boss_die", x: -12.5, y: 8.25 },
    { id: 5, type: "drop", x: 0.125, y: -0.125, b: 2.5 },
  ].map((event, index) => ({ ...event, type: types[index]! })) as SimEvent[];
}

function makeFullSnapshot(): ViewSnapshot {
  return {
    tick: 12345,
    time: 456.5,
    phase: "boss",
    leg: 3,
    legTime: 78.25,
    collapseTimer: 1.75,
    collapseNext: "boss",
    igloosReached: 3,
    kills: 42,
    result: null,
    penguins: [
      makePenguin(),
      makePenguin({
        id: 6,
        x: 1_000_000.015625,
        y: -50_000.5,
        state: "frozenSolid",
        carryingId: null,
        carriedBy: 1,
        equipped: { head: null, neck: null, hands: null, body: null, feet: null },
        attackAnimKind: null,
        frostbite: false,
        thawUsed: false,
        attackCount: 0,
      }),
    ],
    enemies: [makeEnemy(0), makeEnemy(1), makeEnemy(2)],
    projectiles: [
      makeProjectile(0),
      makeProjectile(1, { pierceLeft: Number.POSITIVE_INFINITY, ownerId: 4 }),
      makeProjectile(2, { team: "enemy", ownerId: null, pierceLeft: 0 }),
    ],
    groundItems: [
      {
        id: 400,
        itemId: "frozen_fish",
        x: 2.25,
        y: 3.5,
        kind: "offer",
        ownerId: 1,
        groupId: "offer:1",
        chestId: null,
      },
      {
        id: 401,
        itemId: "hot_skillet",
        x: -2.5,
        y: -3.25,
        kind: "chest",
        ownerId: null,
        groupId: "chest:c1",
        chestId: "c1",
      },
      {
        id: 402,
        itemId: "ice_skates",
        x: 0,
        y: 0,
        kind: "dropped",
        ownerId: 3,
        groupId: "drop:1",
        chestId: null,
      },
    ],
    motes: [
      { id: 500, x: 6.25, y: -1.5, ttl: 4.5 },
      { id: 501, x: -6.75, y: 2.25, ttl: 2.25 },
    ],
    chests: [
      {
        id: "field-1",
        x: 10.25,
        y: -5.5,
        spawnX: 10.5,
        spawnY: -5.75,
        opened: true,
        kind: "field",
      },
      {
        id: "chest-0",
        x: 1.25,
        y: 2.5,
        spawnX: 1.5,
        spawnY: 2.75,
        opened: false,
        kind: "interior",
      },
    ],
    interiorDynamic: { exitTimer: 7.5, exitRunning: true, exitTickSound: 8 },
    boss: makeBoss(),
    events: makeEvents(),
  };
}

function quantizePositions(snapshot: ViewSnapshot): ViewSnapshot {
  const q = (v: number) => Math.round(v * 64) / 64;
  return {
    ...snapshot,
    penguins: snapshot.penguins.map((p) => ({ ...p, x: q(p.x), y: q(p.y) })),
    enemies: snapshot.enemies.map((e) => ({ ...e, x: q(e.x), y: q(e.y) })),
    projectiles: snapshot.projectiles.map((p) => ({
      ...p,
      x: q(p.x),
      y: q(p.y),
      startX: q(p.startX),
      startY: q(p.startY),
    })),
    groundItems: snapshot.groundItems.map((g) => ({ ...g, x: q(g.x), y: q(g.y) })),
    motes: snapshot.motes.map((m) => ({ ...m, x: q(m.x), y: q(m.y) })),
    chests: snapshot.chests.map((c) => ({
      ...c,
      x: q(c.x),
      y: q(c.y),
      spawnX: q(c.spawnX),
      spawnY: q(c.spawnY),
    })),
    boss: snapshot.boss ? { ...snapshot.boss, x: q(snapshot.boss.x), y: q(snapshot.boss.y) } : null,
    events: snapshot.events.map((e) => ({ ...e, x: q(e.x), y: q(e.y) })),
  };
}

function expectSnapshotsClose(actual: ViewSnapshot, expected: ViewSnapshot): void {
  expect(actual.tick).toBe(expected.tick);
  close(actual.time, expected.time, 1e-4);
  expect(actual.phase).toBe(expected.phase);
  expect(actual.leg).toBe(expected.leg);
  close(actual.legTime, expected.legTime, 1e-4);
  close(actual.collapseTimer, expected.collapseTimer, 1e-4);
  expect(actual.collapseNext).toBe(expected.collapseNext);
  expect(actual.igloosReached).toBe(expected.igloosReached);
  expect(actual.kills).toBe(expected.kills);
  expect(actual.result).toEqual(expected.result);
  expect(actual.interiorDynamic).toEqual(expected.interiorDynamic);

  expect(actual.penguins).toHaveLength(expected.penguins.length);
  expected.penguins.forEach((g, i) => {
    const p = actual.penguins[i]!;
    expect(p.id).toBe(g.id);
    close(p.x, g.x, EPS);
    close(p.y, g.y, EPS);
    close(p.facingX, g.facingX, 1e-5);
    close(p.facingY, g.facingY, 1e-5);
    expect(p.state).toBe(g.state);
    close(p.heat, g.heat, 1e-4);
    close(p.maxHeat, g.maxHeat, 1e-4);
    expect(p.frostbite).toBe(g.frostbite);
    expect(p.thawUsed).toBe(g.thawUsed);
    close(p.thawProgress, g.thawProgress, 1e-4);
    expect(p.carryingId).toBe(g.carryingId);
    expect(p.carriedBy).toBe(g.carriedBy);
    expect(p.equipped).toEqual(g.equipped);
    close(p.basicCooldown, g.basicCooldown, 1e-4);
    close(p.icicleCooldown, g.icicleCooldown, 1e-4);
    close(p.attackAnimTimer, g.attackAnimTimer, 1e-4);
    expect(p.attackAnimKind).toBe(g.attackAnimKind);
    expect(p.attackCount).toBe(g.attackCount);
    close(p.spawnTimer, g.spawnTimer, 1e-4);
    close(p.knockX, g.knockX, 1e-4);
    close(p.knockY, g.knockY, 1e-4);
    expect(p.interactWasDown).toBe(false);
    expect(p.interactPressed).toBe(false);
  });

  expect(actual.enemies).toHaveLength(expected.enemies.length);
  expected.enemies.forEach((g, i) => {
    const e = actual.enemies[i]!;
    expect(e.id).toBe(g.id);
    expect(e.type).toBe(g.type);
    close(e.x, g.x, EPS);
    close(e.y, g.y, EPS);
    close(e.hp, g.hp, 1e-4);
    close(e.maxHp, g.maxHp, 1e-4);
    expect(e.state).toBe(g.state);
    expect(e.targetId).toBe(g.targetId);
    close(e.attackTimer, g.attackTimer, TIME_EPS);
    close(e.fleeTimer, g.fleeTimer, TIME_EPS);
    expect(e.stealing).toBe(g.stealing);
    expect(e.telegraph).toBe(g.telegraph);
    close(e.chillFactor, g.chillFactor, 0.006);
    close(e.chillTimer, g.chillTimer, TIME_EPS);
    expect(e.isAdd).toBe(g.isAdd);
    close(e.knockX, g.knockX, 1e-4);
    close(e.knockY, g.knockY, 1e-4);
    close(e.farTimer, g.farTimer, TIME_EPS);
  });

  expect(actual.projectiles).toHaveLength(expected.projectiles.length);
  expected.projectiles.forEach((g, i) => {
    const p = actual.projectiles[i]!;
    expect(p.id).toBe(g.id);
    expect(p.kind).toBe(g.kind);
    expect(p.team).toBe(g.team);
    expect(p.ownerId).toBe(g.ownerId);
    close(p.x, g.x, EPS);
    close(p.y, g.y, EPS);
    close(p.vx, g.vx, 1e-4);
    close(p.vy, g.vy, 1e-4);
    close(p.speed, g.speed, 1e-4);
    close(p.radius, g.radius, 1e-4);
    close(p.damage, g.damage, 1e-4);
    close(p.knockback, g.knockback, 1e-4);
    close(p.ttl, g.ttl, 1e-4);
    close(p.maxTtl, g.maxTtl, 1e-4);
    close(p.traveled, g.traveled, 1e-4);
    close(p.maxRange, g.maxRange, 1e-4);
    if (Number.isFinite(g.pierceLeft)) close(p.pierceLeft, g.pierceLeft, 1e-4);
    else expect(p.pierceLeft).toBe(Number.POSITIVE_INFINITY);
    expect(p.hitIds).toEqual(g.hitIds);
    expect(p.fishPhase).toBe(g.fishPhase);
    expect(p.attackKind).toBe(g.attackKind);
    close(p.startX, g.startX, EPS);
    close(p.startY, g.startY, EPS);
  });

  expect(actual.groundItems).toEqual(
    expected.groundItems.map((g) => ({
      ...g,
      x: Math.round(g.x * 64) / 64,
      y: Math.round(g.y * 64) / 64,
    })),
  );
  expect(actual.motes).toEqual(
    expected.motes.map((m) => ({
      ...m,
      x: Math.round(m.x * 64) / 64,
      y: Math.round(m.y * 64) / 64,
    })),
  );
  expect(actual.chests).toEqual(
    expected.chests.map((c) => ({
      ...c,
      x: Math.round(c.x * 64) / 64,
      y: Math.round(c.y * 64) / 64,
      spawnX: Math.round(c.spawnX * 64) / 64,
      spawnY: Math.round(c.spawnY * 64) / 64,
    })),
  );

  if (expected.boss === null) {
    expect(actual.boss).toBeNull();
  } else {
    const g = expected.boss;
    const b = actual.boss!;
    close(b.x, g.x, EPS);
    close(b.y, g.y, EPS);
    close(b.hp, g.hp, 1e-4);
    close(b.maxHp, g.maxHp, 1e-4);
    expect(b.state).toBe(g.state);
    close(b.stateTimer, g.stateTimer, 1e-4);
    close(b.nextActionTimer, g.nextActionTimer, 1e-4);
    close(b.summonTimer, g.summonTimer, 1e-4);
    expect(b.targetId).toBe(g.targetId);
    close(b.actionDirX, g.actionDirX, 1e-4);
    close(b.actionDirY, g.actionDirY, 1e-4);
    close(b.chargeRemaining, g.chargeRemaining, 1e-4);
    expect(b.chargeHitIds).toEqual(g.chargeHitIds);
    expect(b.roar66).toBe(g.roar66);
    expect(b.roar33).toBe(g.roar33);
    close(b.chillFactor, g.chillFactor, 1e-4);
    close(b.chillTimer, g.chillTimer, 1e-4);
  }

  expect(actual.events).toHaveLength(expected.events.length);
  expected.events.forEach((g, i) => {
    const e = actual.events[i]!;
    expect(e.id).toBe(g.id);
    expect(e.type).toBe(g.type);
    close(e.x, g.x, EPS);
    close(e.y, g.y, EPS);
    if (g.a === undefined) expect(e.a).toBeUndefined();
    else close(e.a!, g.a, 1e-4);
    if (g.b === undefined) expect(e.b).toBeUndefined();
    else close(e.b!, g.b, 1e-4);
  });
}

describe("event type table", () => {
  it("is compile-time exhaustive and contains unique entries", () => {
    expect(EVENT_TYPES_EXHAUSTIVE).toBe(true);
    expect(new Set(EVENT_TYPES).size).toBe(EVENT_TYPES.length);
    expect(EVENT_TYPES.length).toBeGreaterThanOrEqual(38);
  });
});

describe("snapshot codec", () => {
  it("round-trips a full snapshot with all sections, nulls, Infinity and large coordinates", () => {
    const snapshot = makeFullSnapshot();
    const bytes = encodeSnapshot(snapshot);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes[0]).toBe(0x49);
    expect(bytes[1]).toBe(0x43);
    expect(bytes[2]).toBe(1);
    const decoded = decodeSnapshot(bytes);
    expect(decoded).not.toBeNull();
    expectSnapshotsClose(decoded!, quantizePositions(snapshot));
    // Infinity pierce specifically preserved.
    expect(decoded!.projectiles[0]!.pierceLeft).toBe(Number.POSITIVE_INFINITY);
    expect(decoded!.projectiles[1]!.pierceLeft).toBe(Number.POSITIVE_INFINITY);
    expect(decoded!.projectiles[2]!.pierceLeft).toBe(0);
  });

  it("round-trips a snapshot with result and without boss/interior", () => {
    const snapshot: ViewSnapshot = {
      ...makeFullSnapshot(),
      phase: "results",
      collapseNext: null,
      result: { victory: true, runTime: 512.25, igloosReached: 3, kills: 77 },
      penguins: [],
      enemies: [],
      projectiles: [],
      groundItems: [],
      motes: [],
      chests: [],
      interiorDynamic: null,
      boss: null,
      events: [],
    };
    const decoded = decodeSnapshot(encodeSnapshot(snapshot));
    expect(decoded).not.toBeNull();
    expect(decoded!.phase).toBe("results");
    expect(decoded!.result).toEqual(snapshot.result);
    expect(decoded!.boss).toBeNull();
    expect(decoded!.interiorDynamic).toBeNull();
    expect(decoded!.penguins).toEqual([]);
    expect(decoded!.collapseNext).toBeNull();
  });

  it("round-trips a real createRun state via buildViewSnapshot", () => {
    const state = createRun({
      seed: 42,
      players: [
        { name: "Pip", colorIndex: 0 },
        { name: "Pebble", colorIndex: 1 },
      ],
    });
    state.penguins[0]!.x = 3.25;
    state.penguins[0]!.y = -4.5;
    state.penguins[0]!.equipped.head = "bobble_beanie";
    state.penguins[1]!.state = "downed";
    const events: SimEvent[] = [
      { id: 1, type: "throw", x: 1.25, y: 2.5, a: 0.5 },
      { id: 2, type: "pickup", x: 3.25, y: 4.5, b: 2 },
    ];
    const snapshot = buildViewSnapshot(state, events);
    const decoded = decodeSnapshot(encodeSnapshot(snapshot));
    expect(decoded).not.toBeNull();
    expect(decoded!.penguins).toHaveLength(2);
    expect(decoded!.penguins[0]!.state).toBe("normal");
    expect(decoded!.penguins[1]!.state).toBe("downed");
    expect(decoded!.phase).toBe("field");
    expect(decoded!.events).toHaveLength(2);
    expect(decoded!.chests.length).toBe(snapshot.chests.length);
    close(decoded!.penguins[0]!.x, 3.25, 1e-6);
    close(decoded!.penguins[0]!.y, -4.5, 1e-6);
    // Normal snapshot is compact (few KB).
    expect(encodeSnapshot(snapshot).length).toBeLessThan(2048);
  });

  it("keeps the worst-case 300-enemy snapshot under ~15 KB", () => {
    const enemies: SnapshotEnemy[] = [];
    for (let i = 0; i < 300; i++)
      enemies.push(makeEnemy(i, { x: -200 + i * 1.25, y: 120 - i * 0.5 }));
    const penguins = Array.from({ length: 6 }, (_, i) =>
      makePenguin({ id: i + 1, carryingId: null }),
    );
    const worstEvents: SimEvent[] = Array.from({ length: 64 }, (_, i) => ({
      id: i + 1,
      type: "enemy_hit",
      x: i - 32,
      y: 32 - i,
      a: 12,
      b: 0.5,
    }));
    const snapshot: ViewSnapshot = {
      ...makeFullSnapshot(),
      enemies,
      penguins,
      projectiles: [],
      groundItems: [],
      motes: [],
      chests: [],
      boss: null,
      interiorDynamic: null,
      events: worstEvents,
    };
    const bytes = encodeSnapshot(snapshot);
    expect(bytes.length).toBeLessThan(15 * 1024);
    const decoded = decodeSnapshot(bytes);
    expect(decoded).not.toBeNull();
    expect(decoded!.enemies).toHaveLength(300);
    expect(decoded!.enemies[299]!.id).toBe(100 + 299);
    expect(decoded!.events).toHaveLength(64);
  });

  it("returns null (never throws) for truncated/corrupt input", () => {
    const bytes = encodeSnapshot(makeFullSnapshot());
    // Every strict prefix is rejected safely.
    for (let len = 0; len < bytes.length; len++) {
      expect(decodeSnapshot(bytes.subarray(0, len))).toBeNull();
    }
    // Bad magic / version.
    const badMagic = bytes.slice();
    badMagic[0] ^= 0xff;
    expect(decodeSnapshot(badMagic)).toBeNull();
    const badVersion = bytes.slice();
    badVersion[2] = 99;
    expect(decodeSnapshot(badVersion)).toBeNull();
    // Trailing bytes rejected.
    const trailing = new Uint8Array(bytes.length + 1);
    trailing.set(bytes);
    expect(decodeSnapshot(trailing)).toBeNull();
    // Random bytes never throw.
    for (let i = 0; i < 50; i++) {
      const junk = new Uint8Array(64);
      for (let j = 0; j < junk.length; j++) junk[j] = (i * 37 + j * 91) & 0xff;
      expect(() => decodeSnapshot(junk)).not.toThrow();
      expect(() => decodeSnapshot(junk as unknown as ArrayBuffer)).not.toThrow();
      expect(decodeSnapshot(junk)).toBeNull();
    }
    // Wrong runtime types.
    expect(decodeSnapshot(null as unknown as Uint8Array)).toBeNull();
    expect(decodeSnapshot("nope" as unknown as Uint8Array)).toBeNull();
    // ArrayBuffer and DataView views are accepted.
    const fromArrayBuffer = decodeSnapshot(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );
    expect(fromArrayBuffer).not.toBeNull();
  });

  it("does not throw on arbitrary single-byte corruption", () => {
    const bytes = encodeSnapshot(makeFullSnapshot());
    for (let i = 0; i < bytes.length; i += 7) {
      const corrupted = bytes.slice();
      corrupted[i] = (corrupted[i]! ^ 0x5a) & 0xff;
      expect(() => decodeSnapshot(corrupted)).not.toThrow();
    }
  });
});

describe("inputs codec", () => {
  const entries: InputEntry[] = [
    { id: 1, seq: 0, moveX: 0, moveY: 0, interact: false },
    { id: 3, seq: 65535, moveX: -1, moveY: 1, interact: true },
    { id: 6, seq: 1234, moveX: 0.5, moveY: -0.5, interact: false },
  ];

  it("round-trips and is compact (header + count + 6 bytes/entry)", () => {
    const bytes = encodeInputs(entries);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBe(4 + entries.length * 6);
    const decoded = decodeInputs(bytes);
    expect(decoded).toHaveLength(entries.length);
    for (let i = 0; i < entries.length; i++) {
      const expected = entries[i]!;
      const actual = decoded[i]!;
      expect(actual.id).toBe(expected.id);
      expect(actual.seq).toBe(expected.seq);
      expect(actual.interact).toBe(expected.interact);
      expect(Math.abs(actual.moveX - expected.moveX)).toBeLessThanOrEqual(1 / 127 + 1e-6);
      expect(Math.abs(actual.moveY - expected.moveY)).toBeLessThanOrEqual(1 / 127 + 1e-6);
    }
  });

  it("clamps out-of-range values and supports empty input", () => {
    const decoded = decodeInputs(
      encodeInputs([{ id: 2, seq: 999999, moveX: 5, moveY: -5, interact: true }]),
    );
    expect(decoded).toEqual([{ id: 2, seq: 65535, moveX: 1, moveY: -1, interact: true }]);
    expect(decodeInputs(encodeInputs([]))).toEqual([]);
    expect(encodeInputs([]).length).toBe(4);
  });

  it("fails safely on truncated/corrupt input", () => {
    const bytes = encodeInputs(entries);
    for (let len = 0; len < bytes.length; len++) {
      expect(decodeInputs(bytes.subarray(0, len))).toEqual([]);
    }
    const badVersion = bytes.slice();
    badVersion[2] = 9;
    expect(decodeInputs(badVersion)).toEqual([]);
    const badMagic = bytes.slice();
    badMagic[0] = 0;
    expect(decodeInputs(badMagic)).toEqual([]);
    const trailing = new Uint8Array(bytes.length + 1);
    trailing.set(bytes);
    expect(decodeInputs(trailing)).toEqual([]);
    expect(() => decodeInputs(new Uint8Array(128))).not.toThrow();
    expect(decodeInputs(new Uint8Array(128))).toEqual([]);
  });

  it("decodes from ArrayBuffer", () => {
    const bytes = encodeInputs(entries);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    expect(decodeInputs(buffer)).toHaveLength(entries.length);
  });
});

describe("buildStaticState / structuralSignature / peerByPenguinMap", () => {
  it("builds JSON-safe static state with party, layout, interior, bossFires, wrecks", () => {
    const state = createRun({
      seed: 7,
      players: [
        { name: "Pip", colorIndex: 0 },
        { name: "Pebble", colorIndex: 2 },
      ],
    });
    const peers = peerByPenguinMap([
      { id: 1, peerId: "host" },
      { id: 2, peerId: "guest-a" },
    ]);
    expect(peers).toEqual({ 1: "host", 2: "guest-a" });

    let staticState = buildStaticState(state, 3, peers);
    expect(staticState.runId).toBe(3);
    expect(staticState.seed).toBe(7);
    expect(staticState.phase).toBe("field");
    expect(staticState.leg).toBe(1);
    expect(staticState.party).toEqual([
      { id: 1, name: "Pip", colorIndex: 0, peerId: "host" },
      { id: 2, name: "Pebble", colorIndex: 2, peerId: "guest-a" },
    ]);
    expect(staticState.interior).toBeNull();
    expect(staticState.bossFires).toBeNull();
    expect(staticState.wrecks).toEqual([]);

    // Deep-cloned layout: mutating static must not mutate the live state.
    staticState.layout.igloo.x = 999999;
    expect(state.layout.igloo.x).not.toBe(999999);

    state.interior = createInterior([1, 2]);
    state.interior.exitTimer = 4.5;
    state.interior.exitTickSound = 5;
    state.bossFires = [{ x: 1.5, y: -2.5 }];
    state.wrecks = [{ x: 3, y: 4 }];
    staticState = buildStaticState(state, 4, peers);
    expect(staticState.interior).not.toBeNull();
    expect("exitTimer" in (staticState.interior as object)).toBe(false);
    expect("exitRunning" in (staticState.interior as object)).toBe(false);
    expect("exitTickSound" in (staticState.interior as object)).toBe(false);
    expect(staticState.interior!.width).toBe(state.interior.width);
    expect(staticState.interior!.mats[1]).toEqual(state.interior.mats[1]);
    expect(staticState.bossFires).toEqual([{ x: 1.5, y: -2.5 }]);
    expect(staticState.wrecks).toEqual([{ x: 3, y: 4 }]);

    // JSON / parse round-trip.
    const json = JSON.parse(JSON.stringify(staticState));
    const parsed = parseRunStaticState(json);
    expect(parsed).not.toBeNull();
    expect(parsed!.party).toEqual(staticState.party);
    expect(parsed!.interior!.mats[1]).toEqual(staticState.interior!.mats[1]);
    expect(parseRunStaticState({ ...json, layout: null })).toBeNull();
    expect(parseRunStaticState({ ...json, phase: "nope" })).toBeNull();
    expect(parseRunStaticState(null)).toBeNull();
  });

  it("structuralSignature changes with identity/phase/leg/layout/wrecks/bossFires/result only", () => {
    const state = createRun({ seed: 11, players: [{ name: "Pip", colorIndex: 0 }] });
    const base = structuralSignature(state);

    // Non-structural changes keep the signature stable.
    state.tick += 10;
    state.time += 1.5;
    state.penguins[0]!.x += 5;
    state.penguins[0]!.name = "Renamed";
    expect(structuralSignature(state)).toBe(base);

    // Phase change.
    state.phase = "igloo_interior";
    const phaseSig = structuralSignature(state);
    expect(phaseSig).not.toBe(base);

    // Leg change.
    state.leg = 2;
    const legSig = structuralSignature(state);
    expect(legSig).not.toBe(phaseSig);

    // Layout start / igloo changes.
    state.layout.start.x += 0.5;
    const startSig = structuralSignature(state);
    expect(startSig).not.toBe(legSig);
    state.layout.igloo.y -= 0.25;
    const iglooSig = structuralSignature(state);
    expect(iglooSig).not.toBe(startSig);
    state.layout.seed += 1;
    const layoutSeedSig = structuralSignature(state);
    expect(layoutSeedSig).not.toBe(iglooSig);

    // Wrecks length.
    state.wrecks.push({ x: 0, y: 0 });
    const wrecksSig = structuralSignature(state);
    expect(wrecksSig).not.toBe(layoutSeedSig);

    // bossFires presence.
    state.bossFires = [{ x: 1, y: 1 }];
    const firesSig = structuralSignature(state);
    expect(firesSig).not.toBe(wrecksSig);

    // Result presence.
    state.result = { victory: true, runTime: 10, igloosReached: 3, kills: 5 };
    const resultSig = structuralSignature(state);
    expect(resultSig).not.toBe(firesSig);

    // Seed identity.
    const other = createRun({ seed: 12, players: [{ name: "Pip", colorIndex: 0 }] });
    expect(structuralSignature(other)).not.toBe(structuralSignature(createRun({ seed: 11 })));

    // Wreck count not position, bossFires presence not content.
    const a = createRun({ seed: 5 });
    const b = createRun({ seed: 5 });
    a.wrecks.push({ x: 1, y: 2 });
    b.wrecks.push({ x: 99, y: -4 });
    expect(structuralSignature(a)).toBe(structuralSignature(b));
    a.bossFires = [{ x: 1, y: 1 }];
    b.bossFires = [{ x: 5, y: 6 }];
    expect(structuralSignature(a)).toBe(structuralSignature(b));
  });
});

describe("applyStaticAndSnapshot / interpolateState", () => {
  it("builds a full guest RunState view with static merge and safe dummy fields", () => {
    const host = createRun({
      seed: 99,
      players: [
        { name: "Hosty", colorIndex: 1 },
        { name: "Guesty", colorIndex: 4 },
      ],
    });
    host.phase = "igloo_interior";
    host.leg = 2;
    host.legTime = 12.5;
    host.igloosReached = 2;
    host.kills = 31;
    host.interior = createInterior([1, 2]);
    host.interior.exitTimer = 6.25;
    host.interior.exitRunning = true;
    host.interior.exitTickSound = 7;
    host.collapseTimer = 0.5;
    host.collapseNext = "boss";
    host.wrecks = [{ x: -3, y: 4 }];
    host.bossFires = null;
    host.boss = null;
    host.penguins[0]!.x = 4.25;
    host.penguins[0]!.y = -2.5;
    host.penguins[0]!.state = "carrying";
    host.penguins[0]!.carryingId = 2;
    host.penguins[0]!.equipped.hands = "hot_skillet";
    host.penguins[1]!.state = "frozenSolid";
    host.penguins[1]!.carriedBy = 1;
    host.penguins[1]!.heat = 12.5;
    host.enemies = [
      {
        id: 20,
        type: "thief",
        x: 1.25,
        y: 2.5,
        hp: 15,
        maxHp: 40,
        state: "flee",
        targetId: 1,
        attackTimer: 0.5,
        fleeTimer: 2,
        stealing: true,
        telegraph: false,
        knockX: 0,
        knockY: 0,
        chillFactor: 0.25,
        chillTimer: 1,
        farTimer: 10,
        isAdd: false,
      },
    ];
    host.projectiles = [
      {
        id: 30,
        kind: "fish",
        team: "penguin",
        ownerId: 1,
        x: 3,
        y: 4,
        vx: 5,
        vy: -2,
        speed: 9,
        radius: 0.4,
        damage: 10,
        knockback: 2,
        ttl: 1.5,
        maxTtl: 2,
        traveled: 5,
        maxRange: 30,
        pierceLeft: Number.POSITIVE_INFINITY,
        hitIds: [20],
        fishPhase: "out",
        attackKind: "frozen_fish",
        startX: 2,
        startY: 3,
      },
    ];
    host.groundItems = [
      {
        id: 40,
        itemId: "hot_skillet",
        x: 2,
        y: 3,
        kind: "offer",
        ownerId: 1,
        groupId: "offer:1",
        chestId: null,
      },
    ];
    host.motes = [{ id: 50, x: 3, y: 4, ttl: 5 }];
    host.chests = [
      { id: "chest-0", x: 1, y: 2, spawnX: 1.5, spawnY: 2.5, opened: false, kind: "interior" },
    ];

    const staticState = parseRunStaticState(
      JSON.parse(JSON.stringify(buildStaticState(host, 5, { 1: "host-peer", 2: "guest-peer" }))),
    )!;
    const snapshot = parseViewSnapshot(
      JSON.parse(JSON.stringify(buildViewSnapshot(host, [{ id: 1, type: "pickup", x: 1, y: 2 }]))),
    )!;

    const view = applyStaticAndSnapshot(null, staticState, snapshot);
    expect(view.seed).toBe(99);
    expect(view.tick).toBe(host.tick);
    expect(view.time).toBe(host.time);
    expect(view.phase).toBe("igloo_interior");
    expect(view.leg).toBe(2);
    expect(view.legTime).toBe(12.5);
    expect(view.collapseTimer).toBe(0.5);
    expect(view.collapseNext).toBe("boss");
    expect(view.igloosReached).toBe(2);
    expect(view.kills).toBe(31);
    expect(view.result).toBeNull();
    expect(view.rng).toEqual({ a: 0 });
    expect(view.spawnBlocked).toBe(false);
    expect(view.nextId).toBe(1);
    expect(view.nextEventId).toBe(1);
    expect(view.inputs).toEqual({});
    expect(view.layout.igloo).toEqual(host.layout.igloo);
    expect(view.wrecks).toEqual([{ x: -3, y: 4 }]);
    expect(view.bossFires).toBeNull();

    // Party names/colors/ids from static party.
    expect(
      view.penguins.map((p) => ({ id: p.id, name: p.name, colorIndex: p.colorIndex })),
    ).toEqual([
      { id: 1, name: "Hosty", colorIndex: 1 },
      { id: 2, name: "Guesty", colorIndex: 4 },
    ]);
    expect(view.penguins[0]!.equipped.hands).toBe("hot_skillet");
    expect(view.penguins[0]!.carryingId).toBe(2);
    expect(view.penguins[1]!.state).toBe("frozenSolid");
    expect(view.penguins[1]!.carriedBy).toBe(1);
    expect(view.penguins[1]!.heat).toBe(12.5);
    expect(view.enemies).toHaveLength(1);
    expect(view.enemies[0]!.type).toBe("thief");
    expect(view.enemies[0]!.stealing).toBe(true);
    expect(view.projectiles[0]!.pierceLeft).toBe(Number.POSITIVE_INFINITY);
    expect(view.projectiles[0]!.hitIds).toEqual([20]);
    expect(view.groundItems).toHaveLength(1);
    expect(view.motes).toHaveLength(1);
    expect(view.chests).toHaveLength(1);
    expect(view.interior).not.toBeNull();
    expect(view.interior!.exitTimer).toBe(6.25);
    expect(view.interior!.exitRunning).toBe(true);
    expect(view.interior!.exitTickSound).toBe(7);
    expect(view.interior!.width).toBe(host.interior.width);
    expect(view.interior!.mats[1]).toEqual(host.interior.mats[1]);

    // Interior dynamic updates on a subsequent snapshot.
    const snapshot2 = buildViewSnapshot(
      {
        ...host,
        interior: { ...host.interior, exitTimer: 2.5, exitRunning: false, exitTickSound: 3 },
      },
      [],
    );
    const view2 = applyStaticAndSnapshot(view, staticState, snapshot2);
    expect(view2.interior!.exitTimer).toBe(2.5);
    expect(view2.interior!.exitRunning).toBe(false);
    expect(view2.interior!.exitTickSound).toBe(3);
    // Returned view does not alias static internals.
    view2.layout.igloo.x = 123456;
    expect(staticState.layout.igloo.x).not.toBe(123456);

    // Null interior in both static + dynamic clears interior.
    const noInteriorSnapshot = buildViewSnapshot({ ...host, interior: null }, []);
    const noInteriorStatic = buildStaticState({ ...host, interior: null }, 5, {
      1: "host-peer",
      2: "guest-peer",
    });
    expect(applyStaticAndSnapshot(view, noInteriorStatic, noInteriorSnapshot).interior).toBeNull();
  });

  it("interpolates matching entities + boss and takes discrete fields from next", () => {
    const prev = createRun({
      seed: 3,
      players: [
        { name: "Pip", colorIndex: 0 },
        { name: "Pebble", colorIndex: 1 },
      ],
    });
    const next = createRun({
      seed: 3,
      players: [
        { name: "Pip", colorIndex: 0 },
        { name: "Pebble", colorIndex: 1 },
      ],
    });

    // Penguin 1 matches (prev has id 1,2; next has id 1,3): id 2 removed, id 3 added.
    prev.penguins[0]!.x = 0;
    prev.penguins[0]!.y = 10;
    prev.penguins[0]!.facingX = 1;
    prev.penguins[0]!.facingY = 0;
    prev.penguins[0]!.knockX = 0;
    prev.penguins[0]!.knockY = -4;
    prev.penguins[0]!.heat = 100;
    prev.penguins[0]!.state = "normal";
    next.penguins[0]!.x = 20;
    next.penguins[0]!.y = 0;
    next.penguins[0]!.facingX = 0;
    next.penguins[0]!.facingY = 1;
    next.penguins[0]!.knockX = 8;
    next.penguins[0]!.knockY = 4;
    next.penguins[0]!.heat = 40;
    next.penguins[0]!.state = "carrying";
    next.penguins[0]!.equipped.feet = "toasty_slippers";
    // Replace penguin 2 id with 3 in next.
    next.penguins[1]!.id = 3;
    next.penguins[1]!.x = 7;
    next.penguins[1]!.y = -7;

    // Enemies: id 10 matches, 11 only prev, 12 only next.
    const enemyBase = {
      id: 10,
      type: "flea" as const,
      x: 0,
      y: 0,
      hp: 20,
      maxHp: 20,
      state: "chase" as const,
      targetId: 1,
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
    };
    prev.enemies = [
      { ...enemyBase, x: 0, y: 0, knockX: 0, knockY: 0 },
      { ...enemyBase, id: 11, x: 1, y: 1 },
    ];
    next.enemies = [
      { ...enemyBase, x: 10, y: -10, knockX: 4, knockY: 8, hp: 5, state: "flee" },
      { ...enemyBase, id: 12, x: 99, y: 99 },
    ];

    // Projectiles: id 20 matches; id 21 only next.
    const projBase = {
      id: 20,
      kind: "snowball" as const,
      team: "penguin" as const,
      ownerId: 1,
      x: 0,
      y: 0,
      vx: 0,
      vy: 10,
      speed: 10,
      radius: 0.2,
      damage: 5,
      knockback: 1,
      ttl: 2,
      maxTtl: 2,
      traveled: 0,
      maxRange: 20,
      pierceLeft: 0,
      hitIds: [],
      fishPhase: "out" as const,
      attackKind: "snowball" as const,
      startX: 0,
      startY: 0,
    };
    prev.projectiles = [{ ...projBase }];
    next.projectiles = [
      { ...projBase, x: 6, y: 8, vx: 8, vy: -4, traveled: 10, hitIds: [10] },
      { ...projBase, id: 21, x: 50, y: 50 },
    ];

    // Boss: both have boss.
    const bossBase = {
      x: 0,
      y: 0,
      hp: 600,
      maxHp: 600,
      state: "idle" as const,
      stateTimer: 0,
      nextActionTimer: 5,
      summonTimer: 10,
      targetId: null,
      actionDirX: 0,
      actionDirY: 0,
      chargeRemaining: 0,
      chargeHitIds: [] as number[],
      roar66: false,
      roar33: false,
      chillFactor: 0,
      chillTimer: 0,
    };
    prev.boss = { ...bossBase };
    next.boss = { ...bossBase, x: 12, y: -4, hp: 500, state: "charge", chargeHitIds: [1] };

    // Discrete lists from next.
    next.groundItems = [
      {
        id: 1,
        itemId: "warm_scarf",
        x: 3,
        y: 4,
        kind: "dropped",
        ownerId: null,
        groupId: "g",
        chestId: null,
      },
    ];
    next.motes = [{ id: 2, x: 5, y: 6, ttl: 1 }];
    next.chests = [{ id: "c", x: 7, y: 8, spawnX: 7, spawnY: 8, opened: true, kind: "field" }];
    next.interior = createInterior([1, 3]);
    next.result = { victory: false, runTime: 12, igloosReached: 1, kills: 2 };

    const mid = interpolateState(prev, next, 0.25);
    expect(mid.penguins.map((p) => p.id)).toEqual([1, 3]);
    close(mid.penguins[0]!.x, 5, 1e-6);
    close(mid.penguins[0]!.y, 7.5, 1e-6);
    close(mid.penguins[0]!.facingX, 0.75, 1e-6);
    close(mid.penguins[0]!.facingY, 0.25, 1e-6);
    close(mid.penguins[0]!.knockX, 2, 1e-6);
    close(mid.penguins[0]!.knockY, -2, 1e-6);
    // Discrete fields from next.
    expect(mid.penguins[0]!.heat).toBe(40);
    expect(mid.penguins[0]!.state).toBe("carrying");
    expect(mid.penguins[0]!.equipped.feet).toBe("toasty_slippers");
    // Unmatched penguin 3 kept as next.
    expect(mid.penguins[1]!.x).toBe(7);
    expect(mid.penguins[1]!.y).toBe(-7);

    expect(mid.enemies.map((e) => e.id)).toEqual([10, 12]);
    close(mid.enemies[0]!.x, 2.5, 1e-6);
    close(mid.enemies[0]!.y, -2.5, 1e-6);
    close(mid.enemies[0]!.knockX, 1, 1e-6);
    close(mid.enemies[0]!.knockY, 2, 1e-6);
    expect(mid.enemies[0]!.hp).toBe(5);
    expect(mid.enemies[0]!.state).toBe("flee");
    expect(mid.enemies[1]!.x).toBe(99);

    expect(mid.projectiles.map((p) => p.id)).toEqual([20, 21]);
    close(mid.projectiles[0]!.x, 1.5, 1e-6);
    close(mid.projectiles[0]!.y, 2, 1e-6);
    close(mid.projectiles[0]!.vx, 2, 1e-6);
    close(mid.projectiles[0]!.vy, 6.5, 1e-6);
    expect(mid.projectiles[0]!.traveled).toBe(10);
    expect(mid.projectiles[0]!.hitIds).toEqual([10]);
    expect(mid.projectiles[1]!.x).toBe(50);

    expect(mid.boss).not.toBeNull();
    close(mid.boss!.x, 3, 1e-6);
    close(mid.boss!.y, -1, 1e-6);
    expect(mid.boss!.hp).toBe(500);
    expect(mid.boss!.state).toBe("charge");
    expect(mid.boss!.chargeHitIds).toEqual([1]);

    expect(mid.groundItems).toEqual(next.groundItems);
    expect(mid.motes).toEqual(next.motes);
    expect(mid.chests).toEqual(next.chests);
    expect(mid.interior).toEqual(next.interior);
    expect(mid.result).toEqual(next.result);
    expect(mid.phase).toBe(next.phase);

    // Alpha is clamped; endpoints equal prev/next values.
    const at0 = interpolateState(prev, next, 0);
    close(at0.penguins[0]!.x, 0, 1e-6);
    expect(at0.enemies.map((e) => e.id)).toEqual([10, 12]);
    const at1 = interpolateState(prev, next, 1);
    close(at1.penguins[0]!.x, 20, 1e-6);
    const outOfRange = interpolateState(prev, next, 5);
    close(outOfRange.penguins[0]!.x, 20, 1e-6);
    const negative = interpolateState(prev, next, -3);
    close(negative.penguins[0]!.x, 0, 1e-6);

    // No boss in prev → boss from next, unlerped.
    const withoutBoss = { ...prev, boss: null };
    const bossAppears = interpolateState(withoutBoss, next, 0.5);
    expect(bossAppears.boss!.x).toBe(12);

    // No mutation of inputs.
    expect(prev.penguins[0]!.x).toBe(0);
    expect(next.penguins[0]!.x).toBe(20);
  });

  it("handles empty/mismatched entity sets safely", () => {
    const a = createRun({ seed: 1 });
    const b = createRun({ seed: 1 });
    a.penguins = [];
    a.enemies = [
      {
        id: 1,
        type: "flea",
        x: 0,
        y: 0,
        hp: 1,
        maxHp: 1,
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
      },
    ];
    b.penguins = [];
    b.enemies = [];
    const result = interpolateState(a, b, 0.5);
    expect(result.penguins).toEqual([]);
    expect(result.enemies).toEqual([]);
  });
});
