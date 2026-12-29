import { describe, expect, it } from "vite-plus/test";
import {
  BOSS_FIRE_OFFSET,
  BOSS_PENGUIN_CLAMP,
  COLLAPSE_TIME,
  DOOR_OFFSET,
  DOOR_RADIUS,
  EXIT_COUNTDOWN,
  FIRE_RADIUS,
  FLEA_HP,
  FROSTBITE_MAX_HEAT,
  IGLOO_COLLISION_RADIUS,
  IGLOO_RADIUS,
  MAX_HEAT,
  PENGUIN_RADIUS,
  ROOM_CHEST,
  ROOM_CHEST_SPAWN,
  ROOM_EXIT,
} from "./constants";
import { createRun, fieldChestsFor } from "./createRun";
import { emitEvent } from "./events";
import { getItem } from "./items";
import { generateBossFires, generateFieldLeg } from "./legGen";
import { distance, normalize, type Vec2 } from "./math";
import {
  beginBoss,
  checkIglooEntry,
  enterIgloo,
  finishRun,
  startCollapse,
  updateCollapse,
  updateInteriorExit,
} from "./phases";
import { createRng, hashSeed } from "./rng";
import { isInExitZone } from "./roomGen";
import { step } from "./step";
import { createBoss } from "./systems/boss";
import { spawnIntervalFor } from "./systems/spawning";
import type {
  Enemy,
  LegLayout,
  PlayerInput,
  Projectile,
  RunState,
  SimEvent,
  SimEventType,
} from "./types";

const DT = 1 / 30;

function makeLayout(igloo: Vec2 = { x: 40, y: -30 }, start: Vec2 = { x: 0, y: 0 }): LegLayout {
  const dx = start.x - igloo.x;
  const dy = start.y - igloo.y;
  const len = Math.hypot(dx, dy) || 1;
  return {
    leg: 1,
    seed: 777,
    start: { ...start },
    igloo: { ...igloo },
    iglooDist: len,
    door: {
      x: igloo.x + (dx / len) * DOOR_OFFSET,
      y: igloo.y + (dy / len) * DOOR_OFFSET,
    },
    fires: [],
    shelters: [],
    obstacles: [],
    decorations: [],
    fieldChest: null,
  };
}

function makeState(n = 1, seed = 777): RunState {
  const state = createRun({
    seed,
    players: Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, colorIndex: i })),
  });
  state.layout = makeLayout();
  state.enemies = [];
  return state;
}

function place(state: RunState, index: number, x: number, y: number) {
  const p = state.penguins[index]!;
  p.x = x;
  p.y = y;
  return p;
}

function exitCenter(state: RunState): Vec2 {
  const exit = state.interior!.exit;
  return { x: exit.x + exit.w / 2, y: exit.y + exit.h / 2 };
}

/** Enter the interior with mobile penguins standing at the door. */
function enterRoom(n: number, seed = 777): { state: RunState; events: SimEvent[] } {
  const state = makeState(n, seed);
  const door = state.layout.door;
  state.penguins.forEach((p, i) => {
    p.x = door.x + i * 0.05;
    p.y = door.y;
  });
  const events: SimEvent[] = [];
  expect(checkIglooEntry(state)).toBe(true);
  enterIgloo(state, events);
  return { state, events };
}

function dummyEnemy(id = 99): Enemy {
  return {
    id,
    type: "flea",
    x: 1,
    y: 1,
    hp: FLEA_HP,
    maxHp: FLEA_HP,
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
  };
}

function dummyProjectile(id = 80): Projectile {
  return {
    id,
    kind: "snowball",
    team: "penguin",
    ownerId: 1,
    x: 1,
    y: 1,
    vx: 1,
    vy: 0,
    speed: 16,
    radius: 0.35,
    damage: 10,
    knockback: 2.5,
    ttl: 1,
    maxTtl: 1,
    traveled: 0,
    maxRange: 9,
    pierceLeft: 0,
    hitIds: [],
    fishPhase: "out",
    attackKind: "snowball",
    startX: 1,
    startY: 1,
  };
}

function types(events: readonly SimEvent[]): SimEventType[] {
  return events.map((e) => e.type);
}

describe("checkIglooEntry", () => {
  it("requires every mobile penguin to be inside the door zone (radius 1.6)", () => {
    const state = makeState(2);
    const door = state.layout.door;
    const p1 = place(state, 0, door.x, door.y);
    const p2 = place(state, 1, 0, 0);
    expect(checkIglooEntry(state)).toBe(false);

    p2.x = door.x + DOOR_RADIUS - 0.001;
    p2.y = door.y;
    expect(checkIglooEntry(state)).toBe(true);

    p2.x = door.x + DOOR_RADIUS + 0.001;
    p2.y = door.y;
    expect(checkIglooEntry(state)).toBe(false);

    // Carrying counts as mobile.
    p2.state = "carrying";
    p2.x = door.x - 0.5;
    p2.y = door.y;
    expect(checkIglooEntry(state)).toBe(true);
    p2.state = "normal";

    // Only evaluated during the field phase.
    state.phase = "igloo_interior";
    p2.x = door.x;
    expect(checkIglooEntry(state)).toBe(false);
    state.phase = "field";

    // Zero mobile penguins never triggers entry.
    p1.state = "downed";
    p2.state = "frozenSolid";
    expect(checkIglooEntry(state)).toBe(false);
  });

  it("ignores non-mobile penguins wherever they are", () => {
    const state = makeState(4);
    const door = state.layout.door;
    place(state, 0, door.x, door.y);
    place(state, 1, door.x, door.y).state = "downed";
    place(state, 2, 0, 0).state = "frozenSolid";
    place(state, 3, 5, 5).state = "disconnected";
    expect(checkIglooEntry(state)).toBe(true);
  });

  it("a thawed (normal) penguin becomes mobile and must enter too", () => {
    const state = makeState(2);
    const door = state.layout.door;
    const p1 = place(state, 0, door.x, door.y);
    const p2 = place(state, 1, 0, 0);
    p2.state = "downed";
    expect(checkIglooEntry(state)).toBe(true);
    // Thawed by a teammate: back to normal, still outside the igloo.
    p2.state = "normal";
    p2.heat = 30;
    expect(checkIglooEntry(state)).toBe(false);
    p2.x = door.x;
    p2.y = door.y;
    expect(checkIglooEntry(state)).toBe(true);
    expect(p1.state).toBe("normal");
  });
});

describe("enterIgloo", () => {
  it("arrives active penguins normally, clearing frostbite and healing to 100", () => {
    const { state } = enterRoom(2);
    const [p1, p2] = state.penguins as [RunState["penguins"][number], RunState["penguins"][number]];
    expect(state.phase).toBe("igloo_interior");
    expect(state.igloosReached).toBe(1);
    for (const p of [p1, p2]) {
      expect(p.state).toBe("normal");
      expect(p.frostbite).toBe(false);
      expect(p.maxHeat).toBe(MAX_HEAT);
      expect(p.heat).toBe(MAX_HEAT);
      expect(p.thawUsed).toBe(false);
      expect(p.thawProgress).toBe(0);
      expect(p.carryingId).toBeNull();
      expect(p.carriedBy).toBeNull();
      expect(p.basicCooldown).toBe(0);
      expect(p.icicleCooldown).toBe(0);
      expect(p.knockX).toBe(0);
      expect(p.knockY).toBe(0);
      // Arrives on the bottom entry spot and faces the room interior (its mat/offers).
      const spot = state.interior!.entrySpots[p.id]!;
      expect(spot).toBeDefined();
      expect(p.x).toBeCloseTo(spot.x, 10);
      expect(p.y).toBeCloseTo(spot.y, 10);
      const mat = state.interior!.mats[p.id]!;
      const facing = normalize(mat.x - spot.x, mat.y - spot.y);
      expect(p.facingX).toBeCloseTo(facing.x, 9);
      expect(p.facingY).toBeCloseTo(facing.y, 9);
      // Entry is on the bottom half, exit on the top half of the room.
      expect(spot.y).toBeGreaterThan(state.interior!.height / 2);
      expect(state.interior!.exit).toEqual({ ...ROOM_EXIT });
      expect(state.interior!.exit.y + state.interior!.exit.h).toBeLessThan(
        state.interior!.height / 2,
      );
    }
  });

  it("clears a pre-existing frostbite on arrival and resets timers/links", () => {
    const state = makeState(1);
    const door = state.layout.door;
    const p = place(state, 0, door.x, door.y);
    p.frostbite = true;
    p.maxHeat = FROSTBITE_MAX_HEAT;
    p.heat = 12;
    p.thawUsed = true;
    p.thawProgress = 0.9;
    p.basicCooldown = 0.5;
    p.icicleCooldown = 0.7;
    p.knockX = 3;
    p.knockY = -4;
    // Stale links should not survive entry.
    p.carryingId = 99;
    expect(checkIglooEntry(state)).toBe(true);
    enterIgloo(state, []);
    expect(p.state).toBe("normal");
    expect(p.frostbite).toBe(false);
    expect(p.maxHeat).toBe(MAX_HEAT);
    expect(p.heat).toBe(MAX_HEAT);
    expect(p.thawUsed).toBe(false);
    expect(p.thawProgress).toBe(0);
    expect(p.carryingId).toBeNull();
    expect(p.carriedBy).toBeNull();
    expect(p.basicCooldown).toBe(0);
    expect(p.icicleCooldown).toBe(0);
    expect(p.knockX).toBe(0);
    expect(p.knockY).toBe(0);
  });

  it("faints downed / frozenSolid / disconnected penguins with frostbite (75)", () => {
    const state = makeState(4);
    const door = state.layout.door;
    const p1 = place(state, 0, door.x, door.y);
    const p2 = place(state, 1, door.x, door.y);
    const p3 = place(state, 2, 0, 0);
    const p4 = place(state, 3, 4, 4);
    p1.heat = 20;
    p2.state = "downed";
    p2.heat = 0;
    p2.thawUsed = true;
    p3.state = "frozenSolid";
    p3.heat = 0;
    p4.state = "disconnected";
    p4.heat = 0;

    expect(checkIglooEntry(state)).toBe(true);
    enterIgloo(state, []);

    expect(p1.state).toBe("normal");
    expect(p1.frostbite).toBe(false);
    expect(p1.maxHeat).toBe(MAX_HEAT);
    expect(p1.heat).toBe(MAX_HEAT);
    for (const p of [p2, p3, p4]) {
      expect(p.state).toBe("normal");
      expect(p.frostbite).toBe(true);
      expect(p.maxHeat).toBe(FROSTBITE_MAX_HEAT);
      expect(p.maxHeat).toBe(75);
      expect(p.heat).toBe(75);
      expect(p.thawUsed).toBe(false);
      const spot = state.interior!.entrySpots[p.id]!;
      expect(p.x).toBeCloseTo(spot.x, 10);
      expect(p.y).toBeCloseTo(spot.y, 10);
    }
  });

  it("carried penguins arrive normally via their carrier even when frozenSolid", () => {
    const state = makeState(2);
    const door = state.layout.door;
    const carrier = place(state, 0, door.x, door.y);
    const carried = place(state, 1, 0, 0);
    carrier.state = "carrying";
    carrier.carryingId = carried.id;
    carried.state = "frozenSolid";
    carried.carriedBy = carrier.id;
    carried.heat = 0;
    carried.thawUsed = true;

    expect(checkIglooEntry(state)).toBe(true);
    enterIgloo(state, []);

    for (const p of [carrier, carried]) {
      expect(p.state).toBe("normal");
      expect(p.carryingId).toBeNull();
      expect(p.carriedBy).toBeNull();
      expect(p.frostbite).toBe(false);
      expect(p.maxHeat).toBe(MAX_HEAT);
      expect(p.heat).toBe(MAX_HEAT);
    }
  });

  it("creates the interior, 3 offers per penguin, one closed interior chest, and clears field entities", () => {
    const state = makeState(2);
    const door = state.layout.door;
    place(state, 0, door.x, door.y);
    place(state, 1, door.x + 0.05, door.y);
    // Field leftovers that must be cleared on entry.
    state.enemies = [dummyEnemy()];
    state.projectiles = [dummyProjectile()];
    state.motes = [{ id: 70, x: 1, y: 1, ttl: 5 }];
    state.groundItems = [
      {
        id: 71,
        itemId: "warm_scarf",
        x: 1,
        y: 1,
        kind: "dropped",
        ownerId: null,
        groupId: "g",
        chestId: null,
      },
    ];
    state.chests = [
      { id: "field", x: 0, y: 0, spawnX: 0, spawnY: 1, opened: false, kind: "field" },
    ];
    state.boss = createBoss({ x: 0, y: 0 }, createRng(1));
    state.bossFires = [{ x: 5, y: 5 }];

    enterIgloo(state, []);

    const interior = state.interior!;
    expect(interior).not.toBeNull();
    expect(state.phase).toBe("igloo_interior");
    expect(interior.exitTimer).toBe(EXIT_COUNTDOWN);
    expect(interior.exitRunning).toBe(false);
    expect(interior.exitTickSound).toBe(-1);
    expect(Object.keys(interior.mats).map(Number).sort()).toEqual([1, 2]);
    expect(Object.keys(interior.offerSpots).map(Number).sort()).toEqual([1, 2]);
    expect(state.enemies).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);
    expect(state.motes).toHaveLength(0);
    expect(state.boss).toBeNull();
    expect(state.bossFires).toBeNull();

    expect(state.chests).toHaveLength(1);
    const chest = state.chests[0]!;
    expect(chest.kind).toBe("interior");
    expect(chest.opened).toBe(false);
    expect(chest.x).toBe(ROOM_CHEST.x);
    expect(chest.y).toBe(ROOM_CHEST.y);
    expect(chest.spawnX).toBe(ROOM_CHEST_SPAWN.x);
    expect(chest.spawnY).toBe(ROOM_CHEST_SPAWN.y);

    expect(state.groundItems).toHaveLength(6);
    const ids = new Set<number>();
    const groupIds = new Set<string>();
    for (const p of state.penguins) {
      const mine = state.groundItems.filter((g) => g.ownerId === p.id);
      expect(mine).toHaveLength(3);
      expect(new Set(mine.map((g) => g.itemId)).size).toBe(3);
      const spots = interior.offerSpots[p.id]!;
      mine.forEach((g, i) => {
        expect(g.kind).toBe("offer");
        expect(g.chestId).toBeNull();
        expect(g.x).toBeCloseTo(spots[i]!.x, 10);
        expect(g.y).toBeCloseTo(spots[i]!.y, 10);
        expect(g.groupId).toBe(`offer:${p.id}`);
        ids.add(g.id);
        groupIds.add(g.groupId);
      });
    }
    expect(ids.size).toBe(6);
    expect(groupIds.size).toBe(2);
  });
});

describe("frostbite lifecycle", () => {
  it("persists through collapse into the next leg and clears at the next igloo", () => {
    const state = makeState(2, 31415);
    const door = state.layout.door;
    const p1 = place(state, 0, door.x, door.y);
    const p2 = place(state, 1, 0, 0);
    p2.state = "downed";
    p2.heat = 0;
    enterIgloo(state, []);
    expect(p2.frostbite).toBe(true);
    expect(p2.maxHeat).toBe(75);
    expect(p2.heat).toBe(75);
    expect(p1.frostbite).toBe(false);

    // Everyone exits (including the fainted penguin who is now safe in the room).
    const ec = exitCenter(state);
    for (const p of state.penguins) {
      p.x = ec.x;
      p.y = ec.y;
    }
    const exitEvents: SimEvent[] = [];
    updateInteriorExit(state, DT, exitEvents);
    expect(state.phase).toBe("collapse");
    updateCollapse(state, COLLAPSE_TIME + 0.01, []);
    expect(state.phase).toBe("field");
    expect(state.leg).toBe(2);

    // Next leg: fainted penguin keeps frostbite (max 75 / heat 75).
    expect(p2.frostbite).toBe(true);
    expect(p2.maxHeat).toBe(75);
    expect(p2.heat).toBe(75);
    expect(p2.state).toBe("normal");
    expect(p2.thawUsed).toBe(false);
    expect(p1.frostbite).toBe(false);
    expect(p1.maxHeat).toBe(100);
    expect(p1.heat).toBe(100);

    // Second arrival clears frostbite and restores full heat.
    const door2 = state.layout.door;
    p1.x = door2.x;
    p1.y = door2.y;
    p2.x = door2.x + 0.05;
    p2.y = door2.y;
    expect(checkIglooEntry(state)).toBe(true);
    enterIgloo(state, []);
    expect(state.igloosReached).toBe(2);
    expect(p2.frostbite).toBe(false);
    expect(p2.maxHeat).toBe(100);
    expect(p2.heat).toBe(100);
    expect(p1.frostbite).toBe(false);
    expect(p1.maxHeat).toBe(100);
    expect(p1.heat).toBe(100);
  });
});

describe("updateInteriorExit", () => {
  it("fires immediately when everyone is in the exit zone, emitting exit_fire at the exit centre", () => {
    const { state } = enterRoom(3);
    const ec = exitCenter(state);
    for (const p of state.penguins) {
      p.x = ec.x;
      p.y = ec.y;
      expect(isInExitZone(state.interior!, p.x, p.y)).toBe(true);
    }
    const events: SimEvent[] = [];
    updateInteriorExit(state, DT, events);
    expect(types(events)).toEqual(["exit_fire", "collapse"]);
    expect(events[0]!.x).toBeCloseTo(ec.x, 10);
    expect(events[0]!.y).toBeCloseTo(ec.y, 10);
    expect(state.phase).toBe("collapse");
    expect(state.collapseTimer).toBeCloseTo(COLLAPSE_TIME, 10);
    expect(state.collapseNext).toBe("field");
    expect(state.interior).toBeNull();
    expect(state.wrecks).toHaveLength(1);
    expect(state.wrecks[0]!.x).toBeCloseTo(state.layout.igloo.x, 10);
    expect(state.wrecks[0]!.y).toBeCloseTo(state.layout.igloo.y, 10);
  });

  it("chooses boss as collapse next on leg 3", () => {
    const { state } = enterRoom(1);
    state.leg = 3;
    const ec = exitCenter(state);
    for (const p of state.penguins) {
      p.x = ec.x;
      p.y = ec.y;
    }
    const events: SimEvent[] = [];
    updateInteriorExit(state, DT, events);
    expect(types(events)).toEqual(["exit_fire", "collapse"]);
    expect(state.collapseNext).toBe("boss");
  });

  it("runs a 10 s countdown under a strict majority and emits ticks 10..1 in order", () => {
    const { state } = enterRoom(3);
    const ec = exitCenter(state);
    const [p1, p2, p3] = state.penguins as [
      RunState["penguins"][number],
      RunState["penguins"][number],
      RunState["penguins"][number],
    ];
    p1.x = ec.x;
    p1.y = ec.y;
    p2.x = ec.x + 0.2;
    p2.y = ec.y;
    p3.x = 8;
    p3.y = 8;
    expect(isInExitZone(state.interior!, p3.x, p3.y)).toBe(false);
    expect(isInExitZone(state.interior!, p1.x, p1.y)).toBe(true);

    const firstEvents: SimEvent[] = [];
    updateInteriorExit(state, DT, firstEvents);
    expect(state.interior!.exitRunning).toBe(true);
    expect(state.interior!.exitTimer).toBeCloseTo(EXIT_COUNTDOWN - DT, 10);
    expect(state.interior!.exitTickSound).toBe(10);
    expect(types(firstEvents)).toEqual(["exit_timer"]);
    expect(firstEvents[0]!.a).toBe(10);
    expect(firstEvents[0]!.x).toBeCloseTo(ec.x, 10);
    expect(firstEvents[0]!.y).toBeCloseTo(ec.y, 10);

    const tickValues: number[] = [10];
    const tail: SimEventType[] = [];
    let firedAtTick = -1;
    for (let i = 1; i <= 400 && state.phase === "igloo_interior"; i++) {
      const events: SimEvent[] = [];
      updateInteriorExit(state, DT, events);
      for (const e of events) {
        if (e.type === "exit_timer") tickValues.push(e.a!);
        else tail.push(e.type);
      }
      if ((state.phase as string) === "collapse" && firedAtTick < 0) firedAtTick = i;
    }
    expect(tickValues).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(firedAtTick).toBeGreaterThanOrEqual(298);
    expect(firedAtTick).toBeLessThanOrEqual(302);
    expect(tail).toEqual(["exit_fire", "collapse"]);
    expect(state.phase).toBe("collapse");
    expect(state.collapseNext).toBe("field");
  });

  it("does not start at exactly half the party; a strict majority does", () => {
    const state = makeState(4);
    const door = state.layout.door;
    state.penguins.forEach((p, i) => {
      p.x = door.x + i * 0.05;
      p.y = door.y;
    });
    enterIgloo(state, []);
    const ec = exitCenter(state);
    const [p1, p2, p3, p4] = state.penguins as [
      RunState["penguins"][number],
      RunState["penguins"][number],
      RunState["penguins"][number],
      RunState["penguins"][number],
    ];
    p1.x = ec.x;
    p1.y = ec.y;
    p2.x = ec.x;
    p2.y = ec.y;
    p3.x = 8;
    p3.y = 8;
    p4.x = 8;
    p4.y = 8;

    for (let i = 0; i < 120; i++) {
      const events: SimEvent[] = [];
      updateInteriorExit(state, DT, events);
      expect(events).toHaveLength(0);
    }
    expect(state.interior!.exitRunning).toBe(false);
    expect(state.interior!.exitTimer).toBe(EXIT_COUNTDOWN);
    expect(state.phase).toBe("igloo_interior");

    p3.x = ec.x;
    p3.y = ec.y;
    const events: SimEvent[] = [];
    updateInteriorExit(state, DT, events);
    expect(state.interior!.exitRunning).toBe(true);
    expect(state.interior!.exitTimer).toBeCloseTo(EXIT_COUNTDOWN - DT, 10);
    expect(types(events)).toEqual(["exit_timer"]);
    expect(events[0]!.a).toBe(10);
  });

  it("stops and resets to 10 when the majority breaks, then restarts at 10", () => {
    const { state } = enterRoom(3);
    const ec = exitCenter(state);
    const [p1, p2, p3] = state.penguins as [
      RunState["penguins"][number],
      RunState["penguins"][number],
      RunState["penguins"][number],
    ];
    p1.x = ec.x;
    p1.y = ec.y;
    p2.x = ec.x;
    p2.y = ec.y;
    p3.x = 8;
    p3.y = 8;

    const before: SimEvent[] = [];
    for (let i = 0; i < 45; i++) updateInteriorExit(state, DT, before);
    expect(state.interior!.exitRunning).toBe(true);
    expect(state.interior!.exitTimer).toBeCloseTo(EXIT_COUNTDOWN - 45 * DT, 10);
    expect(before.filter((e) => e.type === "exit_timer").length).toBeGreaterThanOrEqual(1);
    const tickedBefore = before.filter((e) => e.type === "exit_timer").map((e) => e.a);
    expect(tickedBefore[0]).toBe(10);

    // One of the two leaves the exit zone: 1 of 3 is no longer a majority.
    p2.x = 8;
    p2.y = 8;
    const breakEvents: SimEvent[] = [];
    updateInteriorExit(state, DT, breakEvents);
    expect(breakEvents).toHaveLength(0);
    expect(state.interior!.exitRunning).toBe(false);
    expect(state.interior!.exitTimer).toBe(EXIT_COUNTDOWN);
    expect(state.interior!.exitTickSound).toBe(-1);
    expect(state.phase).toBe("igloo_interior");

    // Stays stopped while the majority is broken.
    for (let i = 0; i < 60; i++) {
      const events: SimEvent[] = [];
      updateInteriorExit(state, DT, events);
      expect(events).toHaveLength(0);
      expect(state.interior!.exitTimer).toBe(EXIT_COUNTDOWN);
    }

    // Majority restored: restarts from 10, emitting tick 10 again.
    p2.x = ec.x;
    p2.y = ec.y;
    const restartEvents: SimEvent[] = [];
    updateInteriorExit(state, DT, restartEvents);
    expect(state.interior!.exitRunning).toBe(true);
    expect(state.interior!.exitTimer).toBeCloseTo(EXIT_COUNTDOWN - DT, 10);
    expect(state.interior!.exitTickSound).toBe(10);
    expect(types(restartEvents)).toEqual(["exit_timer"]);
    expect(restartEvents[0]!.a).toBe(10);

    // And it really needs the full 10 s again (not the previous elapsed time).
    let firedAt = -1;
    for (let i = 1; i <= 400 && state.phase === "igloo_interior"; i++) {
      updateInteriorExit(state, DT, []);
      if ((state.phase as string) === "collapse") firedAt = i;
    }
    expect(firedAt).toBeGreaterThanOrEqual(298);
    expect(firedAt).toBeLessThanOrEqual(302);
  });

  it("fires immediately when the last penguin steps in during a running countdown", () => {
    const { state } = enterRoom(3);
    const ec = exitCenter(state);
    const [p1, p2, p3] = state.penguins as [
      RunState["penguins"][number],
      RunState["penguins"][number],
      RunState["penguins"][number],
    ];
    p1.x = ec.x;
    p1.y = ec.y;
    p2.x = ec.x;
    p2.y = ec.y;
    p3.x = 8;
    p3.y = 8;
    for (let i = 0; i < 60; i++) updateInteriorExit(state, DT, []);
    expect(state.interior!.exitRunning).toBe(true);
    expect(state.interior!.exitTimer).toBeLessThan(9.1);

    p3.x = ec.x;
    p3.y = ec.y;
    const events: SimEvent[] = [];
    updateInteriorExit(state, DT, events);
    expect(types(events)).toEqual(["exit_fire", "collapse"]);
    expect(state.phase).toBe("collapse");
  });

  it("sweeps penguins outside the exit zone to the next leg with no faint or debuff", () => {
    const { state } = enterRoom(3, 8080);
    const ec = exitCenter(state);
    const [p1, p2, p3] = state.penguins as [
      RunState["penguins"][number],
      RunState["penguins"][number],
      RunState["penguins"][number],
    ];
    p1.x = ec.x;
    p1.y = ec.y;
    p2.x = ec.x;
    p2.y = ec.y;
    p3.x = 8;
    p3.y = 8;
    p3.heat = 5;
    let guard = 0;
    while (state.phase === "igloo_interior" && guard++ < 400) updateInteriorExit(state, DT, []);
    expect(state.phase).toBe("collapse");
    updateCollapse(state, COLLAPSE_TIME, []);
    expect(state.phase).toBe("field");
    expect(state.leg).toBe(2);
    const dir = normalize(
      state.layout.door.x - state.layout.start.x,
      state.layout.door.y - state.layout.start.y,
    );
    const spawnCenter = {
      x: state.layout.start.x + dir.x * 3,
      y: state.layout.start.y + dir.y * 3,
    };
    for (const p of state.penguins) {
      expect(p.state).toBe("normal");
      expect(p.frostbite).toBe(false);
      expect(p.maxHeat).toBe(MAX_HEAT);
      expect(p.heat).toBe(MAX_HEAT);
      // Shifted ~3 tiles from the old igloo toward the new door, off the wreck footprint.
      expect(distance(p.x, p.y, state.layout.start.x, state.layout.start.y)).toBeGreaterThanOrEqual(
        2.4,
      );
      expect(distance(p.x, p.y, state.layout.start.x, state.layout.start.y)).toBeLessThanOrEqual(
        4.0,
      );
      expect(distance(p.x, p.y, spawnCenter.x, spawnCenter.y)).toBeCloseTo(0.55, 9);
    }
  });
});

describe("field shelter chests", () => {
  it("createRun instantiates exactly the leg-1 layout.fieldChest (0 or 1) as a Chest with id field:1", () => {
    let withChest = 0;
    let withoutChest = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const state = createRun({ seed });
      const spot = state.layout.fieldChest;
      expect(state.chests.length).toBeLessThanOrEqual(1);
      if (spot) {
        withChest++;
        expect(state.chests).toHaveLength(1);
        expect(state.chests[0]).toEqual({
          id: "field:1",
          x: spot.x,
          y: spot.y,
          spawnX: spot.spawnX,
          spawnY: spot.spawnY,
          opened: false,
          kind: "field",
        });
        expect(state.chests).toEqual(fieldChestsFor(state.layout, 1));
      } else {
        withoutChest++;
        expect(state.chests).toEqual([]);
        expect(fieldChestsFor(state.layout, 1)).toEqual([]);
      }
    }
    // The generator's 60% chest chance should give us both branches in 60 seeds.
    expect(withChest).toBeGreaterThan(0);
    expect(withoutChest).toBeGreaterThan(0);
  });

  it("step(): opening a field chest spawns 2 distinct chest items, picking one removes its sibling", () => {
    let seed = -1;
    for (let s = 1; s < 500; s++) {
      if (createRun({ seed: s }).layout.fieldChest) {
        seed = s;
        break;
      }
    }
    expect(seed).toBeGreaterThan(0);
    const state = createRun({ seed, players: [{ name: "Solo" }] });
    const p = state.penguins[0]!;
    const chest = state.chests[0]!;
    expect(chest).toBeDefined();
    expect(state.chests).toHaveLength(1);
    expect(chest.kind).toBe("field");
    expect(chest.id).toBe("field:1");
    expect(chest.opened).toBe(false);

    // Isolate the chest interaction: no spawns (timer far away) and the penguin is on the chest.
    p.spawnTimer = 99999;
    p.heat = p.maxHeat;
    p.x = chest.x;
    p.y = chest.y;
    const inputs = (interact: boolean): Record<number, PlayerInput> => ({
      [p.id]: { seq: 0, moveX: 0, moveY: 0, interact },
    });

    // Press interact within range 1.0 → opens once, spawning 2 free items at spawnX/spawnY
    // ± 0.45 along the axis perpendicular to chest -> spawn (0.9 apart, both in pickup range).
    const openEvents = step(state, inputs(true), DT);
    expect(types(openEvents)).toContain("chest_open");
    expect(chest.opened).toBe(true);
    const chestItems = state.groundItems.filter((g) => g.kind === "chest");
    expect(chestItems).toHaveLength(2);
    const [itemA, itemB] = chestItems as [(typeof chestItems)[number], (typeof chestItems)[number]];
    expect(itemA.itemId).not.toBe(itemB.itemId);
    expect(itemA.groupId).toBe(itemB.groupId);
    expect(itemA.chestId).toBe("field:1");
    expect(itemB.chestId).toBe("field:1");
    const sdx = chest.spawnX - chest.x;
    const sdy = chest.spawnY - chest.y;
    const slen = Math.hypot(sdx, sdy) || 1;
    const perp = { x: -sdy / slen, y: sdx / slen };
    const expectedA = {
      x: chest.spawnX + perp.x * 0.45,
      y: chest.spawnY + perp.y * 0.45,
    };
    const expectedB = {
      x: chest.spawnX - perp.x * 0.45,
      y: chest.spawnY - perp.y * 0.45,
    };
    const at = (it: { x: number; y: number }, e: { x: number; y: number }) =>
      Math.abs(it.x - e.x) < 1e-9 && Math.abs(it.y - e.y) < 1e-9;
    expect(
      (at(itemA, expectedA) && at(itemB, expectedB)) ||
        (at(itemA, expectedB) && at(itemB, expectedA)),
    ).toBe(true);
    expect(distance(itemA.x, itemA.y, itemB.x, itemB.y)).toBeCloseTo(0.9, 9);
    // Both sit 0.45 from the spawn point, well inside the 0.9 pickup range from there.
    expect(distance(itemA.x, itemA.y, chest.spawnX, chest.spawnY)).toBeCloseTo(0.45, 9);
    expect(distance(itemB.x, itemB.y, chest.spawnX, chest.spawnY)).toBeCloseTo(0.45, 9);
    expect(itemA.id).not.toBe(itemB.id);
    // Still exactly one field chest entity for the leg (max 1) and it cannot be reopened.
    expect(state.chests).toHaveLength(1);

    // Release, then press again next to the open chest: no second chest_open, no new items.
    step(state, inputs(false), DT);
    const reopenEvents = step(state, inputs(true), DT);
    expect(types(reopenEvents)).not.toContain("chest_open");
    expect(state.groundItems.filter((g) => g.kind === "chest")).toHaveLength(2);
    expect(state.chests).toHaveLength(1);
    step(state, inputs(false), DT);

    // Walk onto a chest item and press interact: one is equipped, the sibling vanishes.
    p.x = itemA.x;
    p.y = itemA.y;
    p.heat = p.maxHeat;
    const pickEvents = step(state, inputs(true), DT);
    expect(pickEvents.some((e) => e.type === "pickup" || e.type === "swap")).toBe(true);
    expect(state.groundItems.filter((g) => g.kind === "chest")).toHaveLength(0);
    expect(state.groundItems.some((g) => g.id === itemA.id || g.id === itemB.id)).toBe(false);
    const picked = [itemA, itemB].find((it) => p.equipped[getItem(it.itemId).slot] === it.itemId);
    expect(picked).toBeDefined();
  });

  it("every leg exposes its layout.fieldChest as the only field chest; interiors replace it; boss clears it", () => {
    let sawChestLeg2 = false;
    let sawNoChestLeg2 = false;
    let sawChestLeg3 = false;
    for (let seed = 1; seed <= 40; seed++) {
      const state = createRun({ seed, players: [{ name: "Solo" }] });
      const p = state.penguins[0]!;

      for (let leg = 1; leg <= 3; leg++) {
        // On the field phase: chests === fieldChestsFor(layout, leg), 0 or 1, id field:<leg>.
        expect(state.chests).toEqual(fieldChestsFor(state.layout, leg));
        expect(state.chests.length).toBe(state.layout.fieldChest ? 1 : 0);
        expect(state.chests.length).toBeLessThanOrEqual(1);
        if (state.chests.length === 1) {
          expect(state.chests[0]!.id).toBe(`field:${leg}`);
          expect(state.chests[0]!.kind).toBe("field");
          expect(state.chests[0]!.opened).toBe(false);
        }
        if (leg === 1) {
          expect(state.chests).toEqual(fieldChestsFor(createRun({ seed }).layout, 1));
        }
        if (leg === 2 && state.layout.fieldChest) sawChestLeg2 = true;
        if (leg === 2 && !state.layout.fieldChest) sawNoChestLeg2 = true;
        if (leg === 3 && state.layout.fieldChest) sawChestLeg3 = true;

        // Enter the igloo: the field chest is replaced by the single interior chest.
        const door = state.layout.door;
        p.x = door.x;
        p.y = door.y;
        p.state = "normal";
        enterIgloo(state, []);
        expect(state.chests).toHaveLength(1);
        expect(state.chests[0]).toMatchObject({
          id: "interior_chest",
          kind: "interior",
          opened: false,
        });
        expect(state.chests.some((c) => c.kind === "field")).toBe(false);

        // Exit: collapse clears chests; the timer then starts the next leg / boss.
        const ec = exitCenter(state);
        p.x = ec.x;
        p.y = ec.y;
        updateInteriorExit(state, DT, []);
        expect(state.phase).toBe("collapse");
        expect(state.chests).toHaveLength(0);
        updateCollapse(state, COLLAPSE_TIME + 0.01, []);
        if (leg < 3) {
          expect(state.phase).toBe("field");
          expect(state.leg).toBe(leg + 1);
        } else {
          expect(state.phase).toBe("boss");
        }
      }

      expect(state.phase).toBe("boss");
      expect(state.chests).toHaveLength(0);
      expect(state.layout.obstacles).toHaveLength(0);
    }
    expect(sawChestLeg2).toBe(true);
    expect(sawNoChestLeg2).toBe(true);
    expect(sawChestLeg3).toBe(true);
  });
});

describe("collapse", () => {
  it("startCollapse sets phase/timer/next, records the wreck, clears entities and emits collapse", () => {
    const { state } = enterRoom(2, 999);
    const igloo = { ...state.layout.igloo };
    state.wrecks = [{ ...igloo }]; // already present: must not duplicate
    state.enemies = [dummyEnemy()];
    state.projectiles = [dummyProjectile()];
    state.motes = [{ id: 5, x: 1, y: 1, ttl: 3 }];

    const events: SimEvent[] = [];
    startCollapse(state, "field", events);
    expect(state.phase).toBe("collapse");
    expect(state.collapseTimer).toBeCloseTo(COLLAPSE_TIME, 10);
    expect(state.collapseNext).toBe("field");
    expect(state.interior).toBeNull();
    expect(state.enemies).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);
    expect(state.groundItems).toHaveLength(0);
    expect(state.motes).toHaveLength(0);
    expect(state.chests).toHaveLength(0);
    expect(state.spawnBlocked).toBe(false);
    expect(state.wrecks).toHaveLength(1);
    expect(types(events)).toEqual(["collapse"]);
    expect(events[0]!.x).toBeCloseTo(igloo.x, 10);
    expect(events[0]!.y).toBeCloseTo(igloo.y, 10);
  });

  it("waits the full 2.2 s, then starts the next leg at the previous igloo with a fresh rng", () => {
    const state = makeState(3, 2026);
    const oldIgloo = { ...state.layout.igloo };
    const door = state.layout.door;
    state.penguins.forEach((p, i) => {
      p.x = door.x + i * 0.05;
      p.y = door.y;
    });
    enterIgloo(state, []);
    // Faint the last penguin so frostbite must persist, and dirty cooldown/knock fields.
    state.penguins[2]!.state = "downed";
    const p2 = state.penguins[2]!;
    // Re-run entry now that p2 is downed (fresh room so p2 faints).
    enterIgloo(state, []);
    expect(p2.frostbite).toBe(true);
    const p1 = state.penguins[0]!;
    p1.basicCooldown = 0.4;
    p1.icicleCooldown = 0.3;
    p1.knockX = 2;
    p1.knockY = -3;
    p1.thawUsed = true;

    startCollapse(state, "field", []);

    updateCollapse(state, 1.0, []);
    expect(state.phase).toBe("collapse");
    expect(state.collapseTimer).toBeCloseTo(1.2, 10);
    updateCollapse(state, 1.19, []);
    expect(state.phase).toBe("collapse");
    // Still collapse before the timer expires.
    updateCollapse(state, 0.009, []);
    expect(state.phase).toBe("collapse");
    updateCollapse(state, 0.02, []);
    expect(state.phase).toBe("field");

    expect(state.leg).toBe(2);
    expect(state.legTime).toBe(0);
    expect(state.spawnBlocked).toBe(false);
    expect(state.collapseNext).toBeNull();
    expect(state.collapseTimer).toBe(0);
    expect(state.interior).toBeNull();
    expect(state.boss).toBeNull();
    expect(state.bossFires).toBeNull();
    expect(state.enemies).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);
    expect(state.groundItems).toHaveLength(0);
    expect(state.motes).toHaveLength(0);
    // The new leg exposes its own shelter chest (0 or 1) matching the generated layout.
    expect(state.chests).toEqual(fieldChestsFor(state.layout, 2));
    expect(state.chests.length).toBe(state.layout.fieldChest ? 1 : 0);

    // New leg generated at the previous igloo with the per-leg seed stream.
    expect(state.layout.start.x).toBeCloseTo(oldIgloo.x, 10);
    expect(state.layout.start.y).toBeCloseTo(oldIgloo.y, 10);
    const expectedRng = createRng(hashSeed(state.seed, 2));
    const expectedLayout = generateFieldLeg(state.seed, 2, oldIgloo, expectedRng);
    expect(state.layout).toEqual(expectedLayout);
    expect(state.rng).toEqual(expectedRng);

    // Party reset on a small ring ~3 tiles from the old igloo toward the new door.
    const dir = normalize(state.layout.door.x - oldIgloo.x, state.layout.door.y - oldIgloo.y);
    const spawnCenter = { x: oldIgloo.x + dir.x * 3, y: oldIgloo.y + dir.y * 3 };
    for (const p of state.penguins) {
      expect(p.state).toBe("normal");
      expect(p.thawUsed).toBe(false);
      expect(p.thawProgress).toBe(0);
      expect(p.carryingId).toBeNull();
      expect(p.carriedBy).toBeNull();
      expect(p.basicCooldown).toBe(0);
      expect(p.icicleCooldown).toBe(0);
      expect(p.knockX).toBe(0);
      expect(p.knockY).toBe(0);
      expect(p.spawnTimer).toBeCloseTo(spawnIntervalFor(0), 10);
      expect(distance(p.x, p.y, spawnCenter.x, spawnCenter.y)).toBeCloseTo(0.55, 10);
      const dStart = distance(p.x, p.y, oldIgloo.x, oldIgloo.y);
      expect(dStart).toBeGreaterThanOrEqual(2.4);
      expect(dStart).toBeLessThanOrEqual(4.0);
      expect(dStart).toBeGreaterThan(IGLOO_RADIUS);
    }
    expect(p1.frostbite).toBe(false);
    expect(p1.maxHeat).toBe(100);
    expect(p1.heat).toBe(100);
    // Fainted penguin keeps frostbite: max/current heat 75.
    expect(p2.frostbite).toBe(true);
    expect(p2.maxHeat).toBe(75);
    expect(p2.heat).toBe(75);
  });

  it("places a solo penguin 3 tiles from the previous igloo toward the new door and generates leg 2 -> 3", () => {
    const state = makeState(1, 4321);
    const oldIgloo = { x: 11, y: -7 };
    state.layout = makeLayout(oldIgloo, { x: 0, y: 0 });
    state.leg = 2;
    state.layout.leg = 2;
    const p = state.penguins[0]!;
    p.x = state.layout.door.x;
    p.y = state.layout.door.y;
    enterIgloo(state, []);
    startCollapse(state, "field", []);
    updateCollapse(state, COLLAPSE_TIME + 0.01, []);
    expect(state.phase).toBe("field");
    expect(state.leg).toBe(3);
    expect(state.layout.start).toEqual(oldIgloo);
    // Generator start S is still the old igloo; the penguin spawns 3 tiles toward the new door.
    const dir = normalize(state.layout.door.x - oldIgloo.x, state.layout.door.y - oldIgloo.y);
    expect(p.x).toBeCloseTo(oldIgloo.x + dir.x * 3, 9);
    expect(p.y).toBeCloseTo(oldIgloo.y + dir.y * 3, 9);
    expect(distance(p.x, p.y, oldIgloo.x, oldIgloo.y)).toBeCloseTo(3, 9);
    expect(distance(p.x, p.y, oldIgloo.x, oldIgloo.y)).toBeGreaterThan(IGLOO_RADIUS);
    // New layout generated from S = old igloo with the leg-3 stream.
    const expectedRng = createRng(hashSeed(state.seed, 3));
    const expectedLayout = generateFieldLeg(state.seed, 3, oldIgloo, expectedRng);
    expect(state.layout).toEqual(expectedLayout);
    expect(state.rng).toEqual(expectedRng);
    // Spawn is outside every obstacle and the (new) igloo dome.
    for (const o of state.layout.obstacles) {
      expect(distance(p.x, p.y, o.x, o.y)).toBeGreaterThanOrEqual(o.radius + PENGUIN_RADIUS);
    }
    expect(distance(p.x, p.y, state.layout.igloo.x, state.layout.igloo.y)).toBeGreaterThanOrEqual(
      IGLOO_COLLISION_RADIUS + PENGUIN_RADIUS,
    );
    const facing = normalize(state.layout.door.x - p.x, state.layout.door.y - p.y);
    expect(p.facingX).toBeCloseTo(facing.x, 9);
    expect(p.facingY).toBeCloseTo(facing.y, 9);
  });

  it("leg 1 -> 2 transition spawns the whole party off the old wreck, clear of obstacles/igloo, facing the new door", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const state = createRun({
        seed,
        players: Array.from({ length: 4 }, (_, i) => ({ name: `P${i + 1}`, colorIndex: i })),
      });
      const oldIgloo = { ...state.layout.igloo };
      const door1 = state.layout.door;
      state.penguins.forEach((p, i) => {
        p.x = door1.x + i * 0.05;
        p.y = door1.y;
      });
      enterIgloo(state, []);
      const ec = exitCenter(state);
      for (const p of state.penguins) {
        p.x = ec.x;
        p.y = ec.y;
      }
      updateInteriorExit(state, DT, []);
      expect(state.phase).toBe("collapse");
      updateCollapse(state, COLLAPSE_TIME + 0.01, []);
      expect(state.phase).toBe("field");
      expect(state.leg).toBe(2);
      expect(state.layout.start).toEqual(oldIgloo);

      const dir = normalize(state.layout.door.x - oldIgloo.x, state.layout.door.y - oldIgloo.y);
      const spawnCenter = { x: oldIgloo.x + dir.x * 3, y: oldIgloo.y + dir.y * 3 };
      for (const p of state.penguins) {
        const dStart = distance(p.x, p.y, oldIgloo.x, oldIgloo.y);
        // At least 2.4 tiles from layout.start (old igloo centre) and within 4 tiles of it.
        expect(dStart).toBeGreaterThanOrEqual(2.4);
        expect(dStart).toBeLessThanOrEqual(4.0);
        // Not hidden behind the old igloo wreck sprite (radius 2.2).
        expect(dStart).toBeGreaterThan(IGLOO_RADIUS);
        expect(distance(p.x, p.y, spawnCenter.x, spawnCenter.y)).toBeCloseTo(0.55, 9);
        // Clear of the new leg's obstacles and igloo dome.
        for (const o of state.layout.obstacles) {
          expect(distance(p.x, p.y, o.x, o.y)).toBeGreaterThanOrEqual(o.radius + PENGUIN_RADIUS);
        }
        expect(
          distance(p.x, p.y, state.layout.igloo.x, state.layout.igloo.y),
        ).toBeGreaterThanOrEqual(IGLOO_COLLISION_RADIUS + PENGUIN_RADIUS);
        // Facing the new door.
        const facing = normalize(state.layout.door.x - p.x, state.layout.door.y - p.y);
        expect(p.facingX).toBeCloseTo(facing.x, 9);
        expect(p.facingY).toBeCloseTo(facing.y, 9);
      }
      // Party spread on distinct ring spots.
      const spots = new Set(state.penguins.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`));
      expect(spots.size).toBe(4);
    }
  });

  it("does nothing outside the collapse phase", () => {
    const state = makeState(1);
    state.phase = "field";
    const before = state.layout;
    updateCollapse(state, 5, []);
    expect(state.phase).toBe("field");
    expect(state.layout).toBe(before);
  });
});

describe("beginBoss", () => {
  it("starts the boss at the leg-3 wreck with arena fires, fresh rng and arc placement near the old door", () => {
    const seed = 12345;
    const state = makeState(6, seed);
    const center = { x: 60, y: 20 };
    state.layout = makeLayout(center, { x: 0, y: 0 });
    state.leg = 3;
    state.layout.leg = 3;
    // Leg-3 field POIs/obstacles: obstacles must be dropped for the obstacle-free boss arena,
    // while the other layout data is kept.
    state.layout.fires = [
      { x: 70, y: 20 },
      { x: 50, y: 20 },
    ];
    state.layout.shelters = [{ x: 55, y: 25 }];
    state.layout.decorations = [{ id: 1, x: 61, y: 21, kind: "drift", variant: 0, rotation: 0 }];
    state.layout.obstacles = [
      { id: 1, x: 60, y: 20, radius: 1.0, kind: "rock", variant: 1, rotation: 0 },
      { id: 2, x: 65, y: 22, radius: 1.2, kind: "ice", variant: 2, rotation: 0.5 },
    ];
    const oldDoor = { ...state.layout.door };
    const door = state.layout.door;
    const keptLayout = {
      fires: state.layout.fires,
      shelters: state.layout.shelters,
      decorations: state.layout.decorations,
      igloo: state.layout.igloo,
      door: state.layout.door,
      start: state.layout.start,
    };
    state.penguins.forEach((p, i) => {
      p.x = door.x + i * 0.05;
      p.y = door.y;
    });
    // Faint the last penguin so its frostbite must carry into the boss fight.
    const fainted = state.penguins[5]!;
    fainted.state = "downed";
    fainted.heat = 0;
    enterIgloo(state, []);
    expect(fainted.frostbite).toBe(true);

    // Exit leg-3 interior: next phase is boss via collapse.
    const ec = exitCenter(state);
    for (const p of state.penguins) {
      p.x = ec.x;
      p.y = ec.y;
    }
    const exitEvents: SimEvent[] = [];
    updateInteriorExit(state, DT, exitEvents);
    expect(types(exitEvents)).toEqual(["exit_fire", "collapse"]);
    expect(state.collapseNext).toBe("boss");
    expect(state.phase).toBe("collapse");

    const collapseEvents: SimEvent[] = [];
    updateCollapse(state, COLLAPSE_TIME + 0.01, collapseEvents);
    expect(state.phase).toBe("boss");
    expect(state.leg).toBe(3);
    expect(state.legTime).toBe(0);
    expect(state.collapseTimer).toBe(0);
    expect(state.collapseNext).toBeNull();
    expect(state.interior).toBeNull();
    expect(state.enemies).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);
    expect(state.groundItems).toHaveLength(0);
    expect(state.motes).toHaveLength(0);
    expect(state.chests).toHaveLength(0);

    // Boss arena layout has no obstacles; fires/shelters/decorations/igloo/door data remain.
    expect(state.layout.obstacles).toEqual([]);
    expect(state.layout.obstacles).toHaveLength(0);
    expect(state.layout.fires).toEqual(keptLayout.fires);
    expect(state.layout.shelters).toEqual(keptLayout.shelters);
    expect(state.layout.decorations).toEqual(keptLayout.decorations);
    expect(state.layout.igloo).toEqual(keptLayout.igloo);
    expect(state.layout.door).toEqual(keptLayout.door);
    expect(state.layout.start).toEqual(keptLayout.start);

    // Arena centre (leg-3 igloo) is in wrecks.
    expect(
      state.wrecks.some((w) => Math.abs(w.x - center.x) < 1e-9 && Math.abs(w.y - center.y) < 1e-9),
    ).toBe(true);

    // Deterministic fresh rng + boss + fires.
    const expectedRng = createRng(hashSeed(seed, 4));
    const expectedBoss = createBoss(center, expectedRng);
    expect(state.boss).not.toBeNull();
    expect(state.boss).toEqual(expectedBoss);
    expect(state.rng).toEqual(expectedRng);
    expect(state.bossFires).toEqual(generateBossFires(center, oldDoor));
    expect(state.bossFires).toHaveLength(2);
    for (const fire of state.bossFires!) {
      expect(distance(fire.x, fire.y, center.x, center.y)).toBeCloseTo(BOSS_FIRE_OFFSET, 9);
    }

    // Party placed on an arc near the old door side, ~5.5 tiles from centre, not on fires.
    const toDoor = { x: oldDoor.x - center.x, y: oldDoor.y - center.y };
    for (const p of state.penguins) {
      expect(p.state).toBe("normal");
      expect(p.thawUsed).toBe(false);
      expect(p.thawProgress).toBe(0);
      expect(p.carryingId).toBeNull();
      expect(p.carriedBy).toBeNull();
      expect(p.basicCooldown).toBe(0);
      expect(p.icicleCooldown).toBe(0);
      expect(p.knockX).toBe(0);
      expect(p.knockY).toBe(0);
      expect(p.spawnTimer).toBeCloseTo(spawnIntervalFor(0), 10);

      const dCenter = distance(p.x, p.y, center.x, center.y);
      expect(dCenter).toBeGreaterThanOrEqual(4.5);
      expect(dCenter).toBeLessThanOrEqual(6.5);
      expect(dCenter).toBeLessThan(BOSS_PENGUIN_CLAMP);
      for (const fire of state.bossFires!) {
        expect(distance(p.x, p.y, fire.x, fire.y)).toBeGreaterThan(FIRE_RADIUS);
      }
      // On the old-door side of the arena.
      expect((p.x - center.x) * toDoor.x + (p.y - center.y) * toDoor.y).toBeGreaterThan(0);
    }
    // Distinct spots.
    const spots = new Set(state.penguins.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`));
    expect(spots.size).toBe(6);

    // Frostbite preserved into the boss fight.
    expect(fainted.frostbite).toBe(true);
    expect(fainted.maxHeat).toBe(FROSTBITE_MAX_HEAT);
    expect(fainted.heat).toBe(FROSTBITE_MAX_HEAT);
    for (const p of state.penguins.slice(0, 5)) {
      expect(p.frostbite).toBe(false);
      expect(p.maxHeat).toBe(MAX_HEAT);
      expect(p.heat).toBe(MAX_HEAT);
    }
  });

  it("can be called directly and handles a degenerate old door at the arena centre", () => {
    const state = makeState(2, 55);
    state.layout = makeLayout({ x: 10, y: 10 }, { x: 10, y: 10 });
    state.layout.door = { x: 10, y: 10 };
    state.layout.obstacles = [
      { id: 3, x: 10, y: 10, radius: 1.0, kind: "pine", variant: 0, rotation: 0 },
    ];
    state.legTime = 12.3;
    state.groundItems = [
      {
        id: 40,
        itemId: "warm_scarf",
        x: 1,
        y: 1,
        kind: "dropped",
        ownerId: null,
        groupId: "g",
        chestId: null,
      },
    ];
    state.chests = [{ id: "c", x: 0, y: 0, spawnX: 0, spawnY: 1, opened: false, kind: "interior" }];
    const events: SimEvent[] = [];
    beginBoss(state, events);
    expect(state.phase).toBe("boss");
    expect(state.legTime).toBe(0);
    expect(state.groundItems).toHaveLength(0);
    expect(state.chests).toHaveLength(0);
    expect(state.layout.obstacles).toEqual([]);
    for (const p of state.penguins) {
      expect(p.state).toBe("normal");
      expect(distance(p.x, p.y, 10, 10)).toBeLessThanOrEqual(BOSS_PENGUIN_CLAMP);
      for (const fire of state.bossFires!) {
        expect(distance(p.x, p.y, fire.x, fire.y)).toBeGreaterThan(FIRE_RADIUS);
      }
    }
  });
});

describe("finishRun", () => {
  it("sets the exact result fields, emits victory and is idempotent", () => {
    const state = makeState(2, 1212);
    state.time = 123.4;
    state.kills = 17;
    state.igloosReached = 3;
    const events: SimEvent[] = [];
    finishRun(state, true, events);
    expect(state.phase).toBe("results");
    expect(state.result).toEqual({
      victory: true,
      runTime: 123.4,
      igloosReached: 3,
      kills: 17,
    });
    expect(Object.keys(state.result!).sort()).toEqual([
      "igloosReached",
      "kills",
      "runTime",
      "victory",
    ]);
    expect(types(events)).toEqual(["victory"]);
    expect(events[0]!.id).toBe(1);
    expect(state.nextEventId).toBe(2);

    const again: SimEvent[] = [];
    finishRun(state, false, again);
    expect(again).toHaveLength(0);
    expect(state.result!.victory).toBe(true);
    expect(state.phase).toBe("results");
    expect(state.nextEventId).toBe(2);
  });

  it("emits wipe when the party is lost", () => {
    const state = makeState(1);
    state.time = 9.5;
    state.kills = 2;
    state.igloosReached = 0;
    const events: SimEvent[] = [];
    finishRun(state, false, events);
    expect(state.phase).toBe("results");
    expect(state.result).toEqual({
      victory: false,
      runTime: 9.5,
      igloosReached: 0,
      kills: 2,
    });
    expect(types(events)).toEqual(["wipe"]);
  });

  it("uses emitEvent ids consistently with other phase events", () => {
    const state = makeState(1);
    const events: SimEvent[] = [];
    emitEvent(state, events, "pickup", 1, 1);
    finishRun(state, true, events);
    expect(events.map((e) => e.id)).toEqual([1, 2]);
    expect(events.map((e) => e.type)).toEqual(["pickup", "victory"]);
  });
});
