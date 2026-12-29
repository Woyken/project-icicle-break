import { describe, expect, it } from "vite-plus/test";
import {
  BASE_MOVE_SPEED,
  BOSS_PENGUIN_CLAMP,
  KNOCKBACK_HALF_LIFE,
  PENGUIN_RADIUS,
} from "../constants";
import { createEmptyEquipment } from "../items";
import { createRng } from "../rng";
import type { Boss, LegLayout, Penguin, RunState } from "../types";
import { updateMovement } from "./movement";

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
    x: 5,
    y: 5,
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

/** Screen-space input that maps to the given ground direction. */
function groundInput(gx: number, gy: number): { moveX: number; moveY: number } {
  return { moveX: (gx - gy) * 32, moveY: (gx + gy) * 16 };
}

describe("updateMovement", () => {
  it("maps screen input to ground direction and sets facing", () => {
    const p = makePenguin(1);
    const state = makeState({
      penguins: [p],
      inputs: { 1: { seq: 0, moveX: 1, moveY: 0, interact: false } },
    });
    updateMovement(state, 0.5);
    const c = Math.SQRT1_2;
    expect(p.x).toBeCloseTo(BASE_MOVE_SPEED * c * 0.5, 9);
    expect(p.y).toBeCloseTo(-BASE_MOVE_SPEED * c * 0.5, 9);
    expect(p.facingX).toBeCloseTo(c, 9);
    expect(p.facingY).toBeCloseTo(-c, 9);
  });

  it("moves along +y ground when screen input is down", () => {
    const p = makePenguin(1);
    const state = makeState({
      penguins: [p],
      inputs: { 1: { seq: 0, moveX: 0, moveY: 1, interact: false } },
    });
    updateMovement(state, 0.5);
    const c = Math.SQRT1_2;
    expect(p.x).toBeCloseTo(BASE_MOVE_SPEED * c * 0.5, 9);
    expect(p.y).toBeCloseTo(BASE_MOVE_SPEED * c * 0.5, 9);
  });

  it("applies equipment and carrying speed multipliers", () => {
    const skater = makePenguin(1);
    skater.equipped.feet = "ice_skates"; // x1.15
    const carrier = makePenguin(2, { state: "carrying", x: 20 });
    const loaded = makePenguin(3, { state: "carrying", x: 60 });
    loaded.equipped.feet = "ice_skates";
    const state = makeState({
      penguins: [skater, carrier, loaded],
      inputs: {
        1: { seq: 0, ...groundInput(1, 0), interact: false },
        2: { seq: 0, ...groundInput(1, 0), interact: false },
        3: { seq: 0, ...groundInput(1, 0), interact: false },
      },
    });
    updateMovement(state, 1);
    expect(skater.x - 0).toBeCloseTo(BASE_MOVE_SPEED * 1.15, 9);
    expect(carrier.x - 20).toBeCloseTo(BASE_MOVE_SPEED * 0.6, 9);
    expect(loaded.x - 60).toBeCloseTo(BASE_MOVE_SPEED * 1.15 * 0.6, 9);
  });

  it("keeps facing unchanged with no movement input", () => {
    const p = makePenguin(1, { facingX: 0.6, facingY: 0.8 });
    const state = makeState({ penguins: [p] });
    updateMovement(state, 0.2);
    expect(p.facingX).toBe(0.6);
    expect(p.facingY).toBe(0.8);
    expect(p.x).toBe(0);
    expect(p.y).toBe(0);
  });

  it("slides around an obstacle circle instead of stopping", () => {
    const obstacle = {
      id: 1,
      x: 1.6,
      y: 0,
      radius: 0.7,
      kind: "rock" as const,
      variant: 0,
      rotation: 0,
    };
    const p = makePenguin(1, { x: 0.5, y: 0 });
    const state = makeState({
      penguins: [p],
      layout: makeLayout({ obstacles: [obstacle] }),
      inputs: { 1: { seq: 0, ...groundInput(1, 0.2), interact: false } },
    });
    const combined = obstacle.radius + PENGUIN_RADIUS;
    const dt = 1 / 30;
    // Free-movement position for comparison.
    const freeStep = BASE_MOVE_SPEED * dt;
    const freeLen = Math.hypot(1, 0.2);
    const freeX = 0.5 + (freeStep * 1) / freeLen;
    const freeY = (freeStep * 0.2) / freeLen;

    updateMovement(state, dt);
    expect(Math.hypot(p.x - 1.6, p.y)).toBeCloseTo(combined, 9);
    expect(p.x).toBeLessThan(freeX);
    expect(p.y).toBeGreaterThan(0);
    expect(p.y).toBeGreaterThan(freeY);

    // Sliding continues tangentially and never penetrates.
    const yAfterFirst = p.y;
    for (let i = 0; i < 10; i++) {
      updateMovement(state, dt);
      expect(Math.hypot(p.x - 1.6, p.y)).toBeGreaterThanOrEqual(combined - 1e-9);
    }
    expect(p.y).toBeGreaterThan(yAfterFirst);
  });

  it("blocks penetration into the igloo dome in the field", () => {
    const p = makePenguin(1, { x: 4.0, y: 0 });
    const igloo = { x: 2.2, y: 0 };
    const state = makeState({
      penguins: [p],
      layout: makeLayout({ igloo, iglooDist: 78 }),
      inputs: { 1: { seq: 0, ...groundInput(-1, 0), interact: false } },
    });
    updateMovement(state, 0.2);
    expect(Math.hypot(p.x - igloo.x, p.y - igloo.y)).toBeCloseTo(2.2 + PENGUIN_RADIUS, 9);
  });

  it("clamps penguins inside the room walls in igloo_interior", () => {
    const clamps: Array<{
      start: [number, number];
      move: [number, number];
      expected: [number, number];
    }> = [
      { start: [15.8, 10.4], move: [1, 0], expected: [16 - PENGUIN_RADIUS, 10.4] },
      { start: [15.8, 10.9], move: [1, 1], expected: [16 - PENGUIN_RADIUS, 11 - PENGUIN_RADIUS] },
      { start: [0.1, 0.1], move: [-1, -1], expected: [PENGUIN_RADIUS, PENGUIN_RADIUS] },
    ];
    for (const test of clamps) {
      const p = makePenguin(1, { x: test.start[0], y: test.start[1] });
      const state = makeState({
        phase: "igloo_interior",
        penguins: [p],
        interior: {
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
        },
        inputs: { 1: { seq: 0, ...groundInput(test.move[0], test.move[1]), interact: false } },
      });
      updateMovement(state, 1);
      expect(p.x).toBeCloseTo(test.expected[0], 9);
      expect(p.y).toBeCloseTo(test.expected[1], 9);
    }
  });

  it("clamps penguins to the boss arena radius 11.5 around the arena centre", () => {
    const centre = { x: 5, y: 5 };
    const p = makePenguin(1, { x: centre.x + 11.4, y: centre.y });
    const state = makeState({
      phase: "boss",
      leg: 3,
      layout: makeLayout({ leg: 3, igloo: centre, iglooDist: 0, door: centre }),
      boss: makeBoss({ x: centre.x, y: centre.y }),
      bossFires: [],
      penguins: [p],
      inputs: { 1: { seq: 0, ...groundInput(1, 0), interact: false } },
    });
    updateMovement(state, 1);
    expect(Math.hypot(p.x - centre.x, p.y - centre.y)).toBeCloseTo(BOSS_PENGUIN_CLAMP, 9);
    expect(p.x).toBeCloseTo(centre.x + BOSS_PENGUIN_CLAMP, 9);
    expect(p.y).toBeCloseTo(centre.y, 9);
  });

  it("decays knockback with the configured half-life", () => {
    const p = makePenguin(1, { knockX: 10, knockY: 0 });
    const state = makeState({ penguins: [p] });
    updateMovement(state, 0.12);
    expect(p.x).toBeCloseTo(10 * 0.12, 9);
    expect(p.knockX).toBeCloseTo(5, 9);
    expect(p.knockY).toBe(0);
    expect(p.facingX).toBe(0);
    expect(p.facingY).toBe(-1);

    updateMovement(state, 0.12);
    expect(p.x).toBeCloseTo(1.2 + 5 * 0.12, 9);
    expect(p.knockX).toBeCloseTo(2.5, 9);
    expect(2 ** (-0.12 / KNOCKBACK_HALF_LIFE)).toBeCloseTo(0.5, 9);
  });

  it("marks knockback as decaying after integration for partial half-life steps", () => {
    const p = makePenguin(1, { knockX: 8, knockY: 0 });
    const state = makeState({ penguins: [p] });
    updateMovement(state, 1 / 30);
    expect(p.x).toBeCloseTo(8 / 30, 9);
    expect(p.knockX).toBeCloseTo(8 * Math.pow(0.5, 1 / 30 / KNOCKBACK_HALF_LIFE), 9);
  });

  it("copies carrier position onto a carried penguin after movement", () => {
    const carrier = makePenguin(1, { x: 1, y: 2, state: "carrying", carryingId: 2 });
    const frozen = makePenguin(2, {
      x: 0,
      y: 0,
      state: "frozenSolid",
      carriedBy: 1,
    });
    const state = makeState({
      penguins: [frozen, carrier],
      inputs: {
        1: { seq: 0, ...groundInput(1, 0), interact: false },
        2: { seq: 0, ...groundInput(1, 1), interact: false },
      },
    });
    updateMovement(state, 0.5);
    expect(carrier.x).toBeCloseTo(1 + BASE_MOVE_SPEED * 0.6 * 0.5, 9);
    expect(carrier.y).toBeCloseTo(2, 9);
    expect(frozen.x).toBeCloseTo(carrier.x, 9);
    expect(frozen.y).toBeCloseTo(carrier.y, 9);
  });

  it("does not move downed, frozen or disconnected penguins on their own", () => {
    const downed = makePenguin(1, { state: "downed", x: 1, y: 1 });
    const frozen = makePenguin(2, { state: "frozenSolid", x: 2, y: 2 });
    const offline = makePenguin(3, { state: "disconnected", x: 3, y: 3 });
    const state = makeState({
      penguins: [downed, frozen, offline],
      inputs: {
        1: { seq: 0, ...groundInput(1, 0), interact: false },
        2: { seq: 0, ...groundInput(1, 0), interact: false },
        3: { seq: 0, ...groundInput(1, 0), interact: false },
      },
    });
    updateMovement(state, 1);
    expect([downed.x, downed.y]).toEqual([1, 1]);
    expect([frozen.x, frozen.y]).toEqual([2, 2]);
    expect([offline.x, offline.y]).toEqual([3, 3]);
  });

  it("leaves interactPressed untouched", () => {
    const p = makePenguin(1, { interactPressed: true });
    const state = makeState({ penguins: [p] });
    updateMovement(state, 0.1);
    expect(p.interactPressed).toBe(true);
  });
});
