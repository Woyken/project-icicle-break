import { describe, expect, it } from "vite-plus/test";
import { FIRE_RADIUS, PENGUIN_RADIUS } from "../constants";
import { createEmptyEquipment } from "../items";
import { createRng } from "../rng";
import { rollChestItems } from "../roomGen";
import type {
  Boss,
  Chest,
  GroundItem,
  HeatMote,
  InteriorState,
  ItemId,
  LegLayout,
  Penguin,
  RunState,
  SimEvent,
} from "../types";
import { updateInteractions, updateMotes } from "./items";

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

function makeInterior(): InteriorState {
  return {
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

function makeItem(id: number, itemId: ItemId, overrides: Partial<GroundItem> = {}): GroundItem {
  return {
    id,
    itemId,
    x: 0,
    y: 0,
    kind: "offer",
    ownerId: null,
    groupId: `g:${id}`,
    chestId: null,
    ...overrides,
  };
}

function makeChest(id: string, overrides: Partial<Chest> = {}): Chest {
  return {
    id,
    x: 0,
    y: 0,
    spawnX: 0,
    spawnY: 1,
    opened: false,
    kind: "field",
    ...overrides,
  };
}

function typesOf(events: SimEvent[]): string[] {
  return events.map((event) => event.type);
}

describe("updateInteractions ground items", () => {
  it("picks an offer into an empty slot and emits pickup without clearing interactPressed", () => {
    const p = makePenguin(1, { interactPressed: true });
    const offer = makeItem(10, "bobble_beanie", {
      x: 0.5,
      kind: "offer",
      ownerId: 1,
      groupId: "offer:1",
    });
    const state = makeState({ penguins: [p], groundItems: [offer], nextId: 50 });
    const events: SimEvent[] = [];
    updateInteractions(state, events);

    expect(p.equipped.head).toBe("bobble_beanie");
    expect(p.equipped.neck).toBeNull();
    expect(state.groundItems).toEqual([]);
    expect(typesOf(events)).toEqual(["pickup"]);
    expect(p.interactPressed).toBe(true);
  });

  it("swaps a filled slot and drops the old item at the penguin's feet", () => {
    const p = makePenguin(1, { x: 2, y: 3, interactPressed: true });
    p.equipped.head = "bobble_beanie";
    const crown = makeItem(10, "ice_crown", {
      x: 2.5,
      y: 3,
      kind: "dropped",
      groupId: "dropped:10",
    });
    const state = makeState({ penguins: [p], groundItems: [crown], nextId: 50 });
    const events: SimEvent[] = [];
    updateInteractions(state, events);

    expect(p.equipped.head).toBe("ice_crown");
    expect(state.groundItems).toHaveLength(1);
    const dropped = state.groundItems[0];
    expect(dropped.itemId).toBe("bobble_beanie");
    expect(dropped.kind).toBe("dropped");
    expect(dropped.x).toBe(2);
    expect(dropped.y).toBe(3);
    expect(dropped.ownerId).toBeNull();
    expect(dropped.chestId).toBeNull();
    expect(dropped.id).toBe(50);
    expect(dropped.groupId).not.toBe(crown.groupId);
    expect(typesOf(events)).toEqual(["swap"]);
  });

  it("removes all of the owner's offers when one is picked", () => {
    const p1 = makePenguin(1, { interactPressed: true });
    const p2 = makePenguin(2, { x: 100 });
    const items = [
      makeItem(1, "bobble_beanie", { x: 0.3, ownerId: 1, groupId: "offer:1" }),
      makeItem(2, "warm_scarf", { x: 0.5, ownerId: 1, groupId: "offer:1" }),
      makeItem(3, "ice_skates", { x: 0.7, ownerId: 1, groupId: "offer:1" }),
      makeItem(4, "wool_mittens", { x: 0.4, ownerId: 2, groupId: "offer:2" }),
    ];
    const state = makeState({ penguins: [p1, p2], groundItems: items });
    const events: SimEvent[] = [];
    updateInteractions(state, events);

    expect(p1.equipped.head).toBe("bobble_beanie");
    expect(state.groundItems).toHaveLength(1);
    expect(state.groundItems[0].id).toBe(4);
    expect(state.groundItems[0].ownerId).toBe(2);
    expect(typesOf(events)).toEqual(["pickup"]);
  });

  it("removes all chest-group items when one chest item is picked", () => {
    const p = makePenguin(1, { interactPressed: true });
    const items = [
      makeItem(1, "bobble_beanie", {
        x: 0.5,
        kind: "chest",
        groupId: "chest:c1",
        chestId: "c1",
      }),
      makeItem(2, "warm_scarf", {
        x: 0.5,
        kind: "chest",
        groupId: "chest:c1",
        chestId: "c1",
      }),
      makeItem(3, "glacier_vest", {
        x: 0.6,
        kind: "dropped",
        groupId: "dropped:3",
      }),
    ];
    const state = makeState({ penguins: [p], groundItems: items });
    const events: SimEvent[] = [];
    updateInteractions(state, events);

    expect(p.equipped.head).toBe("bobble_beanie");
    expect(state.groundItems.map((g) => g.id)).toEqual([3]);
    expect(typesOf(events)).toEqual(["pickup"]);
  });

  it("only lets the owner pick up an offer, but anyone may pick up free items", () => {
    const p = makePenguin(1, { interactPressed: true });
    const otherOffer = makeItem(1, "bobble_beanie", {
      x: 0.3,
      ownerId: 2,
      groupId: "offer:2",
    });
    const state = makeState({ penguins: [p], groundItems: [otherOffer] });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(p.equipped.head).toBeNull();
    expect(state.groundItems).toHaveLength(1);
    expect(events).toEqual([]);

    const dropped = makeItem(2, "ice_crown", {
      x: 0.4,
      kind: "dropped",
      groupId: "dropped:2",
    });
    state.groundItems.push(dropped);
    updateInteractions(state, events);
    expect(p.equipped.head).toBe("ice_crown");
    expect(state.groundItems.map((g) => g.id)).toEqual([1]);
    expect(typesOf(events)).toEqual(["pickup"]);
  });

  it("respects the 0.9 pickup range and picks the nearest eligible item", () => {
    const p = makePenguin(1, { interactPressed: true });
    const far = makeItem(1, "bobble_beanie", {
      x: 0.9001,
      kind: "dropped",
      groupId: "dropped:1",
    });
    const state = makeState({ penguins: [p], groundItems: [far] });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(p.equipped.head).toBeNull();
    expect(events).toEqual([]);

    far.x = 0.89;
    updateInteractions(state, events);
    expect(p.equipped.head).toBe("bobble_beanie");

    const nearP = makePenguin(1, { x: 0, y: 0, interactPressed: true });
    const items = [
      makeItem(2, "bobble_beanie", { x: 0.6, kind: "dropped", groupId: "dropped:2" }),
      makeItem(3, "ice_crown", { x: 0.2, kind: "dropped", groupId: "dropped:3" }),
    ];
    const state2 = makeState({ penguins: [nearP], groundItems: items });
    updateInteractions(state2, []);
    expect(nearP.equipped.head).toBe("ice_crown");
    expect(state2.groundItems.map((g) => g.id)).toEqual([2]);
  });

  it("ignores presses from inactive penguins and without interactPressed", () => {
    const downed = makePenguin(1, { state: "downed", interactPressed: true });
    const frozen = makePenguin(2, { state: "frozenSolid", x: 5, interactPressed: true });
    const offline = makePenguin(3, { state: "disconnected", x: 10, interactPressed: true });
    const idle = makePenguin(4, { x: 20, interactPressed: false });
    const items = [
      makeItem(1, "bobble_beanie", { x: 0.2, kind: "dropped" }),
      makeItem(2, "warm_scarf", { x: 5.2, kind: "dropped" }),
      makeItem(3, "ice_skates", { x: 10.2, kind: "dropped" }),
      makeItem(4, "glacier_vest", { x: 20.2, kind: "dropped" }),
    ];
    const state = makeState({
      penguins: [downed, frozen, offline, idle],
      groundItems: items,
    });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(state.groundItems).toHaveLength(4);
    expect(events).toEqual([]);
    expect(downed.equipped.head).toBeNull();
    expect(frozen.equipped.head).toBeNull();
  });
});

describe("updateInteractions chests", () => {
  it("opens a closed chest once, spawning two distinct items at the chest spot via rollChestItems", () => {
    const p = makePenguin(1, { x: 0.8, y: 0, interactPressed: true });
    const chest = makeChest("c1", { x: 0, y: 0, spawnX: 0, spawnY: 1 });
    const state = makeState({
      penguins: [p],
      chests: [chest],
      rng: createRng(123),
      nextId: 10,
    });
    const expected = rollChestItems(createRng(123));
    const events: SimEvent[] = [];
    updateInteractions(state, events);

    expect(chest.opened).toBe(true);
    expect(typesOf(events)).toEqual(["chest_open"]);
    expect(events[0].x).toBe(0);
    expect(events[0].y).toBe(0);
    expect(state.groundItems).toHaveLength(2);
    const [first, second] = state.groundItems;
    expect(first.itemId).toBe(expected[0]);
    expect(second.itemId).toBe(expected[1]);
    expect(first.itemId).not.toBe(second.itemId);
    for (const item of state.groundItems) {
      expect(item.kind).toBe("chest");
      expect(item.ownerId).toBeNull();
      expect(item.chestId).toBe("c1");
      expect(item.groupId).toBe(first.groupId);
    }
    // Chest at (0,0), spawn (0,1): forward (0,1), perpendicular (-1,0).
    expect(first.x).toBeCloseTo(-0.45, 9);
    expect(first.y).toBeCloseTo(1, 9);
    expect(second.x).toBeCloseTo(0.45, 9);
    expect(second.y).toBeCloseTo(1, 9);
    expect(Math.hypot(second.x - first.x, second.y - first.y)).toBeGreaterThanOrEqual(0.8);
    for (const item of state.groundItems) {
      expect(Math.hypot(item.x - chest.spawnX, item.y - chest.spawnY)).toBeLessThanOrEqual(0.9);
    }
    expect(new Set(state.groundItems.map((g) => g.id)).size).toBe(2);

    // Once open: no second roll, no second event.
    state.groundItems = [];
    const events2: SimEvent[] = [];
    updateInteractions(state, events2);
    expect(state.groundItems).toEqual([]);
    expect(events2).toEqual([]);
  });

  it("spawns interior chest items side by side around the spawn spot, both reachable and sibling-removing", () => {
    // Interior chest at (8, 0.95), spawn (8, 2).
    const opener = makePenguin(1, { x: 8, y: 1.8, interactPressed: true });
    const chest = makeChest("interior_chest", {
      x: 8,
      y: 0.95,
      spawnX: 8,
      spawnY: 2,
      kind: "interior",
    });
    const state = makeState({
      phase: "igloo_interior",
      interior: makeInterior(),
      penguins: [opener],
      chests: [chest],
      rng: createRng(7),
    });
    const events: SimEvent[] = [];
    updateInteractions(state, events);

    expect(chest.opened).toBe(true);
    expect(state.groundItems).toHaveLength(2);
    const left = state.groundItems.find((g) => g.x < 8);
    const right = state.groundItems.find((g) => g.x > 8);
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    if (!left || !right) return;
    expect(left.x).toBeCloseTo(7.55, 9);
    expect(left.y).toBeCloseTo(2, 9);
    expect(right.x).toBeCloseTo(8.45, 9);
    expect(right.y).toBeCloseTo(2, 9);
    expect(Math.hypot(right.x - left.x, right.y - left.y)).toBeCloseTo(0.9, 9);
    for (const item of [left, right]) {
      expect(item.kind).toBe("chest");
      expect(item.chestId).toBe("interior_chest");
      expect(item.groupId).toBe(left.groupId);
      expect(item.x).toBeGreaterThanOrEqual(PENGUIN_RADIUS);
      expect(item.x).toBeLessThanOrEqual(16 - PENGUIN_RADIUS);
      expect(item.y).toBeGreaterThanOrEqual(PENGUIN_RADIUS);
      expect(item.y).toBeLessThanOrEqual(11 - PENGUIN_RADIUS);
      expect(Math.hypot(item.x - chest.spawnX, item.y - chest.spawnY)).toBeLessThanOrEqual(0.9);
    }

    // Standing on the spawn spot reaches both; picking one removes the sibling.
    opener.x = chest.spawnX;
    opener.y = chest.spawnY;
    const pickupEvents: SimEvent[] = [];
    updateInteractions(state, pickupEvents);
    expect(state.groundItems).toEqual([]);
    expect(typesOf(pickupEvents)).toEqual(["pickup"]);
    const equippedIds = Object.values(state.penguins[0].equipped).filter(
      (id): id is ItemId => id !== null,
    );
    expect(equippedIds).toHaveLength(1);
    expect([left.itemId, right.itemId]).toContain(equippedIds[0]);
  });

  it("picks the nearer of the two chest items", () => {
    const opener = makePenguin(1, { x: 8, y: 1.8, interactPressed: true });
    const chest = makeChest("interior_chest", {
      x: 8,
      y: 0.95,
      spawnX: 8,
      spawnY: 2,
      kind: "interior",
    });
    const state = makeState({
      phase: "igloo_interior",
      interior: makeInterior(),
      penguins: [opener],
      chests: [chest],
      rng: createRng(9),
    });
    updateInteractions(state, []);
    const left = state.groundItems.find((g) => g.x < 8);
    const right = state.groundItems.find((g) => g.x > 8);
    expect(left && right).toBeTruthy();
    if (!left || !right) return;

    // (8.2, 2): 0.65 from left, 0.25 from right.
    opener.x = 8.2;
    opener.y = 2;
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(state.groundItems).toEqual([]);
    expect(typesOf(events)).toEqual(["pickup"]);
    expect(Object.values(opener.equipped)).toContain(right.itemId);
    expect(Object.values(opener.equipped)).not.toContain(left.itemId);
  });

  it("offsets field chest items perpendicular to chest->spawn and falls back to valid spots", () => {
    // Chest (10,10), spawn (10,11): perpendicular is the x axis.
    const opener = makePenguin(1, { x: 10, y: 10.8, interactPressed: true });
    const chest = makeChest("c1", { x: 10, y: 10, spawnX: 10, spawnY: 11 });
    const state = makeState({ penguins: [opener], chests: [chest], rng: createRng(11) });
    updateInteractions(state, []);

    expect(state.groundItems).toHaveLength(2);
    const [first, second] = state.groundItems;
    expect(first.x).toBeCloseTo(9.55, 9);
    expect(first.y).toBeCloseTo(11, 9);
    expect(second.x).toBeCloseTo(10.45, 9);
    expect(second.y).toBeCloseTo(11, 9);
    // Perpendicular to chest->spawn (0,1) => zero y component relative to spawn.
    for (const item of state.groundItems) {
      expect(item.y - chest.spawnY).toBeCloseTo(0, 9);
      expect(Math.hypot(item.x - chest.spawnX, item.y - chest.spawnY)).toBeCloseTo(0.45, 9);
    }
    expect(Math.hypot(second.x - first.x, second.y - first.y)).toBeCloseTo(0.9, 9);

    // Obstacle blocks the preferred (-0.45, 0) spot; fallback uses -p*0.35 on that side.
    const opener2 = makePenguin(1, { x: 10, y: 10.8, interactPressed: true });
    const chest2 = makeChest("c2", { x: 10, y: 10, spawnX: 10, spawnY: 11 });
    const obstacle = {
      id: 1,
      x: 8.45,
      y: 11,
      radius: 0.7,
      kind: "rock" as const,
      variant: 0,
      rotation: 0,
    };
    const state2 = makeState({
      penguins: [opener2],
      chests: [chest2],
      layout: makeLayout({ obstacles: [obstacle] }),
      rng: createRng(11),
    });
    updateInteractions(state2, []);
    expect(state2.groundItems).toHaveLength(2);
    const [a, b] = state2.groundItems;
    expect(a.x).toBeCloseTo(9.65, 9);
    expect(a.y).toBeCloseTo(11, 9);
    expect(b.x).toBeCloseTo(10.45, 9);
    expect(b.y).toBeCloseTo(11, 9);
    for (const item of state2.groundItems) {
      expect(Math.hypot(item.x - obstacle.x, item.y - obstacle.y)).toBeGreaterThanOrEqual(
        obstacle.radius + PENGUIN_RADIUS - 1e-9,
      );
      expect(Math.hypot(item.x - chest2.spawnX, item.y - chest2.spawnY)).toBeLessThanOrEqual(0.9);
    }
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThanOrEqual(0.8 - 1e-9);
  });

  it("opens the nearest closed chest in range", () => {
    const p = makePenguin(1, { x: 0, y: 0, interactPressed: true });
    const near = makeChest("near", { x: 0.5, y: 0, spawnX: 0.5, spawnY: 1 });
    const far = makeChest("far", { x: 0.95, y: 0, spawnX: 0.95, spawnY: 1 });
    const state = makeState({ penguins: [p], chests: [far, near] });
    updateInteractions(state, []);
    expect(near.opened).toBe(true);
    expect(far.opened).toBe(false);
  });

  it("prioritises a frozen teammate, then a chest, then a ground item", () => {
    const p = makePenguin(1, { x: 0, y: 0, interactPressed: true });
    const frozen = makePenguin(2, { x: 0.6, y: 0, state: "frozenSolid" });
    const chest = makeChest("c1", { x: 0.5, y: 0, spawnX: 0.5, spawnY: 1 });
    const offer = makeItem(1, "bobble_beanie", {
      x: 0.2,
      ownerId: 1,
      groupId: "offer:1",
    });
    const state = makeState({
      penguins: [p, frozen],
      chests: [chest],
      groundItems: [offer],
    });
    const events: SimEvent[] = [];
    updateInteractions(state, events);

    expect(p.state).toBe("carrying");
    expect(p.carryingId).toBe(2);
    expect(frozen.carriedBy).toBe(1);
    expect(chest.opened).toBe(false);
    expect(state.groundItems).toHaveLength(1);
    expect(typesOf(events)).toEqual(["carry"]);
  });

  it("opens a chest before picking up a ground item when no frozen teammate is near", () => {
    const p = makePenguin(1, { interactPressed: true });
    const chest = makeChest("c1", { x: 0.5, y: 0, spawnX: 0.5, spawnY: 1 });
    const offer = makeItem(1, "bobble_beanie", {
      x: 0.2,
      ownerId: 1,
      groupId: "offer:1",
    });
    const state = makeState({ penguins: [p], chests: [chest], groundItems: [offer] });
    const events: SimEvent[] = [];
    updateInteractions(state, events);

    expect(chest.opened).toBe(true);
    expect(p.equipped.head).toBeNull();
    expect(state.groundItems).toHaveLength(3); // offer + 2 chest items
    expect(typesOf(events)).toEqual(["chest_open"]);
  });

  it("only picks up un-carried frozen penguins within 1.0 tile", () => {
    const p = makePenguin(1, { interactPressed: true });
    const downed = makePenguin(2, { x: 0.4, y: 0, state: "downed" });
    const carried = makePenguin(3, { x: 0.5, y: 0, state: "frozenSolid", carriedBy: 9 });
    const edge = makePenguin(4, { x: 1.001, y: 0, state: "frozenSolid" });
    const state = makeState({ penguins: [p, downed, carried, edge] });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(p.state).toBe("normal");
    expect(p.carryingId).toBeNull();
    expect(events).toEqual([]);

    const near = makePenguin(5, { x: 0.4, y: 0, state: "frozenSolid" });
    state.penguins.push(near);
    updateInteractions(state, events);
    expect(p.state).toBe("carrying");
    expect(p.carryingId).toBe(5);
    expect(near.carriedBy).toBe(1);
    expect(near.state).toBe("frozenSolid");
    expect(typesOf(events)).toEqual(["carry"]);
  });
});

describe("updateInteractions carry and drop", () => {
  it("picks up a frozen teammate and drops it at a free adjacent spot", () => {
    const p = makePenguin(1, { x: 0, y: 0, interactPressed: true });
    const frozen = makePenguin(2, { x: 0.8, y: 0, state: "frozenSolid" });
    const state = makeState({ penguins: [p, frozen] });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(p.state).toBe("carrying");
    expect(p.carryingId).toBe(2);
    expect(frozen.carriedBy).toBe(1);
    expect(typesOf(events)).toEqual(["carry"]);

    updateInteractions(state, events);
    expect(p.state).toBe("normal");
    expect(p.carryingId).toBeNull();
    expect(frozen.carriedBy).toBeNull();
    expect(frozen.state).toBe("frozenSolid");
    expect(Math.hypot(frozen.x - p.x, frozen.y - p.y)).toBeCloseTo(1.0, 9);
    expect(typesOf(events)).toEqual(["carry", "drop"]);
  });

  it("drops a carried penguin first when a carrying penguin presses interact near a chest", () => {
    const carrier = makePenguin(1, {
      state: "carrying",
      carryingId: 2,
      interactPressed: true,
    });
    const frozen = makePenguin(2, {
      x: 0,
      y: 0,
      state: "frozenSolid",
      carriedBy: 1,
    });
    const chest = makeChest("c1", { x: 0.5, y: 0 });
    const offer = makeItem(1, "bobble_beanie", {
      x: 0.2,
      ownerId: 1,
      groupId: "offer:1",
    });
    const state = makeState({
      penguins: [carrier, frozen],
      chests: [chest],
      groundItems: [offer],
    });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(carrier.state).toBe("normal");
    expect(carrier.carryingId).toBeNull();
    expect(frozen.carriedBy).toBeNull();
    expect(chest.opened).toBe(false);
    expect(state.groundItems).toHaveLength(1);
    expect(typesOf(events)).toEqual(["drop"]);
  });

  it("keeps a dropped penguin inside the igloo interior room bounds", () => {
    const p = makePenguin(1, {
      x: 15.8,
      y: 10.8,
      state: "carrying",
      carryingId: 2,
      interactPressed: true,
    });
    const frozen = makePenguin(2, {
      x: 15.8,
      y: 10.8,
      state: "frozenSolid",
      carriedBy: 1,
    });
    const state = makeState({
      phase: "igloo_interior",
      interior: makeInterior(),
      penguins: [p, frozen],
    });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(frozen.x).toBeGreaterThanOrEqual(PENGUIN_RADIUS);
    expect(frozen.x).toBeLessThanOrEqual(16 - PENGUIN_RADIUS);
    expect(frozen.y).toBeGreaterThanOrEqual(PENGUIN_RADIUS);
    expect(frozen.y).toBeLessThanOrEqual(11 - PENGUIN_RADIUS);
    expect(typesOf(events)).toEqual(["drop"]);
  });

  it("keeps a dropped penguin outside field obstacles and fires", () => {
    const obstacle = {
      id: 1,
      x: 1,
      y: 0,
      radius: 0.7,
      kind: "rock" as const,
      variant: 0,
      rotation: 0,
    };
    const fire = { x: -2, y: 0 };
    const p = makePenguin(1, {
      state: "carrying",
      carryingId: 2,
      interactPressed: true,
    });
    const frozen = makePenguin(2, { state: "frozenSolid", carriedBy: 1 });
    const state = makeState({
      layout: makeLayout({ obstacles: [obstacle], fires: [fire] }),
      penguins: [p, frozen],
    });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(Math.hypot(frozen.x - obstacle.x, frozen.y - obstacle.y)).toBeGreaterThanOrEqual(
      obstacle.radius + PENGUIN_RADIUS - 1e-9,
    );
    expect(Math.hypot(frozen.x - fire.x, frozen.y - fire.y)).toBeGreaterThanOrEqual(
      FIRE_RADIUS + PENGUIN_RADIUS - 1e-9,
    );
    expect(typesOf(events)).toEqual(["drop"]);
  });

  it("keeps a dropped penguin inside the boss arena clamp and out of boss fires", () => {
    const arena = { x: 0, y: 0 };
    const fire = { x: 5, y: 0 };
    const p = makePenguin(1, {
      x: 11.4,
      y: 0,
      state: "carrying",
      carryingId: 2,
      interactPressed: true,
    });
    const frozen = makePenguin(2, {
      x: 11.4,
      y: 0,
      state: "frozenSolid",
      carriedBy: 1,
    });
    const state = makeState({
      phase: "boss",
      leg: 3,
      layout: makeLayout({ leg: 3, igloo: arena, iglooDist: 0 }),
      boss: makeBoss(),
      bossFires: [fire],
      penguins: [p, frozen],
    });
    const events: SimEvent[] = [];
    updateInteractions(state, events);
    expect(Math.hypot(frozen.x - arena.x, frozen.y - arena.y)).toBeLessThanOrEqual(11.5 + 1e-9);
    expect(Math.hypot(frozen.x - fire.x, frozen.y - fire.y)).toBeGreaterThanOrEqual(
      FIRE_RADIUS + PENGUIN_RADIUS - 1e-9,
    );
    expect(typesOf(events)).toEqual(["drop"]);
  });
});

describe("updateMotes", () => {
  it("heals active penguins by +10 and caps at maxHeat", () => {
    const p = makePenguin(1, { heat: 95 });
    const state = makeState({
      penguins: [p],
      motes: [{ id: 1, x: 0.5, y: 0, ttl: 20 }],
    });
    const events: SimEvent[] = [];
    updateMotes(state, 0.1, events);
    expect(p.heat).toBe(100);
    expect(state.motes).toEqual([]);
    expect(typesOf(events)).toEqual(["heat_mote"]);
    expect(events[0].x).toBe(0.5);
    expect(events[0].y).toBe(0);

    const low = makePenguin(1, { heat: 50 });
    const cap = makePenguin(2, { x: 10, heat: 70, maxHeat: 75 });
    const state2 = makeState({
      penguins: [low, cap],
      motes: [
        { id: 1, x: 0.5, y: 0, ttl: 20 },
        { id: 2, x: 10.5, y: 0, ttl: 20 },
      ],
    });
    const events2: SimEvent[] = [];
    updateMotes(state2, 0.2, events2);
    expect(low.heat).toBe(60);
    expect(cap.heat).toBe(75);
    expect(state2.motes).toEqual([]);
    expect(typesOf(events2)).toEqual(["heat_mote", "heat_mote"]);
  });

  it("lets carrying penguins collect motes but not downed, frozen or disconnected ones", () => {
    const carrier = makePenguin(1, { state: "carrying", heat: 40 });
    const downed = makePenguin(2, { x: 10, state: "downed", heat: 0 });
    const frozen = makePenguin(3, { x: 20, state: "frozenSolid", heat: 0 });
    const offline = makePenguin(4, { x: 30, state: "disconnected", heat: 50 });
    const motes: HeatMote[] = [
      { id: 1, x: 0.5, y: 0, ttl: 20 },
      { id: 2, x: 10.5, y: 0, ttl: 20 },
      { id: 3, x: 20.5, y: 0, ttl: 20 },
      { id: 4, x: 30.5, y: 0, ttl: 20 },
    ];
    const state = makeState({ penguins: [carrier, downed, frozen, offline], motes });
    const events: SimEvent[] = [];
    updateMotes(state, 0.5, events);
    expect(carrier.heat).toBe(50);
    expect(downed.heat).toBe(0);
    expect(frozen.heat).toBe(0);
    expect(offline.heat).toBe(50);
    expect(state.motes.map((m) => m.id)).toEqual([2, 3, 4]);
    for (const mote of state.motes) expect(mote.ttl).toBeCloseTo(19.5, 9);
    expect(typesOf(events)).toEqual(["heat_mote"]);
  });

  it("uses a 0.8 tile pickup radius", () => {
    const p = makePenguin(1);
    const state = makeState({
      penguins: [p],
      motes: [{ id: 1, x: 0.81, y: 0, ttl: 20 }],
    });
    const events: SimEvent[] = [];
    updateMotes(state, 0.1, events);
    expect(state.motes).toHaveLength(1);
    expect(state.motes[0].ttl).toBeCloseTo(19.9, 9);
    expect(events).toEqual([]);

    state.motes = [{ id: 2, x: 0.8, y: 0, ttl: 20 }];
    updateMotes(state, 0.1, events);
    expect(state.motes).toEqual([]);
    expect(p.heat).toBe(100);
    expect(typesOf(events)).toEqual(["heat_mote"]);
  });

  it("decays ttl and removes expired motes silently without healing", () => {
    const p = makePenguin(1, { heat: 50 });
    const state = makeState({
      penguins: [p],
      motes: [
        { id: 1, x: 0.5, y: 0, ttl: 0.05 }, // expires this tick even though in range
        { id: 2, x: 50, y: 0, ttl: 0.5 },
      ],
    });
    const events: SimEvent[] = [];
    updateMotes(state, 0.1, events);
    expect(p.heat).toBe(50);
    expect(state.motes.map((m) => m.id)).toEqual([2]);
    expect(state.motes[0].ttl).toBeCloseTo(0.4, 9);
    expect(events).toEqual([]);

    updateMotes(state, 0.4, events);
    expect(state.motes).toEqual([]);
    expect(events).toEqual([]);
  });
});
