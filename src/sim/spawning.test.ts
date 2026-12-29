import { describe, expect, it } from "vite-plus/test";
import {
  FIRE_RADIUS,
  FLEA_HP,
  SHAMAN_CAST_INTERVAL,
  SHAMAN_HP,
  SPAWN_IGLOO_CLEARANCE,
  SPAWN_OBSTACLE_PAD,
  SPAWN_RING_RADIUS,
  THIEF_HP,
} from "./constants";
import { createRun } from "./createRun";
import { distance, TAU } from "./math";
import { createRng, nextRandom } from "./rng";
import {
  pickSpawnType,
  spawnIntervalFor,
  spawnWeightsFor,
  updateSpawning,
} from "./systems/spawning";
import type { Enemy, RunState } from "./types";

const DT = 1 / 30;

function makeState(players = 1, seed = 4242): RunState {
  const state = createRun({
    seed,
    players: Array.from({ length: players }, (_, i) => ({ name: `P${i + 1}` })),
  });
  // Fully controlled empty field: no obstacles, fires, or nearby igloo.
  state.layout = {
    leg: 1,
    seed,
    start: { x: 0, y: 0 },
    igloo: { x: 1000, y: 1000 },
    iglooDist: 1000,
    door: { x: 1000, y: 1000 },
    fires: [],
    shelters: [],
    obstacles: [],
    decorations: [],
    fieldChest: null,
  };
  state.enemies = [];
  state.legTime = 0;
  state.leg = 1;
  return state;
}

function ringPoint(px: number, py: number, angle: number): { x: number; y: number } {
  return {
    x: px + Math.cos(angle) * SPAWN_RING_RADIUS,
    y: py + Math.sin(angle) * SPAWN_RING_RADIUS,
  };
}

function makeEnemy(id: number, isAdd = false): Enemy {
  return {
    id,
    type: "flea",
    x: 1000 + id,
    y: 1000,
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
    isAdd,
  };
}

/** Find a seed whose first two rng draws satisfy a predicate (angles = draw * TAU). */
function findSeed(predicate: (r1: number, r2: number) => boolean, maxSeed = 400000): number {
  for (let s = 1; s <= maxSeed; s++) {
    const rng = createRng(s);
    const r1 = nextRandom(rng);
    const r2 = nextRandom(rng);
    if (predicate(r1, r2)) return s;
  }
  throw new Error("findSeed: no matching seed");
}

describe("spawnIntervalFor", () => {
  it("follows max(0.6, 2.2 - 0.025 * t_leg)", () => {
    expect(spawnIntervalFor(0)).toBeCloseTo(2.2, 10);
    expect(spawnIntervalFor(8)).toBeCloseTo(2.0, 10);
    expect(spawnIntervalFor(15)).toBeCloseTo(1.825, 10);
    expect(spawnIntervalFor(40)).toBeCloseTo(1.2, 10);
    expect(spawnIntervalFor(64)).toBeCloseTo(0.6, 10);
    expect(spawnIntervalFor(100)).toBe(0.6);
    expect(spawnIntervalFor(10000)).toBe(0.6);
  });
});

describe("spawn weights", () => {
  it("matches the leg × legTime table with boundaries in the later bucket", () => {
    const table: Record<number, [number, number, number][]> = {
      1: [
        [100, 0, 0],
        [80, 20, 0],
        [65, 20, 15],
      ],
      2: [
        [85, 15, 0],
        [65, 20, 15],
        [50, 25, 25],
      ],
      3: [
        [70, 15, 15],
        [50, 25, 25],
        [50, 25, 25],
      ],
    };
    for (const leg of [1, 2, 3]) {
      const rows = table[leg]!;
      const checks: [number, number][] = [
        [0, 0],
        [14.999, 0],
        [15, 1],
        [39.999, 1],
        [40, 2],
        [200, 2],
      ];
      for (const [t, bucket] of checks) {
        const w = spawnWeightsFor(leg, t);
        expect([w.flea, w.thief, w.shaman]).toEqual(rows[bucket]);
        expect(w.flea + w.thief + w.shaman).toBe(100);
      }
    }
    void pickSpawnType;
  });

  it("produces the expected seeded type distribution", () => {
    const rng = createRng(987654321);
    const counts = { flea: 0, thief: 0, shaman: 0 };
    const n = 24000;
    for (let i = 0; i < n; i++) counts[pickSpawnType(rng, 3, 20)]++;
    expect(counts.flea / n).toBeCloseTo(0.5, 1);
    expect(counts.thief / n).toBeCloseTo(0.25, 1);
    expect(counts.shaman / n).toBeCloseTo(0.25, 1);
    expect(Math.abs(counts.flea / n - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(counts.thief / n - 0.25)).toBeLessThan(0.02);
    expect(Math.abs(counts.shaman / n - 0.25)).toBeLessThan(0.02);

    // Leg 1, 0–15 s: always Snow Flea.
    const rng1 = createRng(13);
    for (let i = 0; i < 500; i++) expect(pickSpawnType(rng1, 1, 10)).toBe("flea");

    // Leg 1, 15–40 s: Flea 80 / Thief 20 / Shaman 0.
    const rng2 = createRng(14);
    const c2 = { flea: 0, thief: 0, shaman: 0 };
    for (let i = 0; i < 8000; i++) c2[pickSpawnType(rng2, 1, 15)]++;
    expect(c2.shaman).toBe(0);
    expect(c2.thief / 8000).toBeGreaterThan(0.17);
    expect(c2.thief / 8000).toBeLessThan(0.23);

    // Leg 3, 40 s+: Flea 50 / Thief 25 / Shaman 25.
    const rng3 = createRng(15);
    const c3 = { flea: 0, thief: 0, shaman: 0 };
    for (let i = 0; i < 8000; i++) c3[pickSpawnType(rng3, 3, 40)]++;
    expect(Math.abs(c3.flea / 8000 - 0.5)).toBeLessThan(0.025);
    expect(Math.abs(c3.thief / 8000 - 0.25)).toBeLessThan(0.02);
    expect(Math.abs(c3.shaman / 8000 - 0.25)).toBeLessThan(0.02);
  });
});

describe("updateSpawning", () => {
  it("spawns on the ring of radius 18 with full enemy fields and resets the timer", () => {
    const state = makeState(1);
    const p = state.penguins[0]!;
    p.x = 10;
    p.y = -5;
    p.spawnTimer = 0.01;
    state.legTime = 3;
    state.rng = createRng(2024);
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(1);
    const enemy = state.enemies[0]!;
    expect(distance(enemy.x, enemy.y, p.x, p.y)).toBeCloseTo(18, 9);
    expect(distance(enemy.x, enemy.y, p.x, p.y)).toBeCloseTo(SPAWN_RING_RADIUS, 9);
    expect(enemy.id).toBe(2);
    expect(state.nextId).toBe(3);
    // Leg 1, t = 3 → 100 % flea.
    expect(enemy.type).toBe("flea");
    expect(enemy.hp).toBe(FLEA_HP);
    expect(enemy.maxHp).toBe(FLEA_HP);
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
    expect(enemy.isAdd).toBe(false);
    expect(p.spawnTimer).toBeCloseTo(spawnIntervalFor(3), 10);
  });

  it("uses the current legTime for the reset timer including the 0.6 s floor", () => {
    const state = makeState(1);
    const p = state.penguins[0]!;
    state.legTime = 64;
    p.spawnTimer = 0.001;
    updateSpawning(state, DT, []);
    expect(p.spawnTimer).toBeCloseTo(0.6, 10);
    expect(state.enemies).toHaveLength(1);
    // Non-elapsed timers just tick down.
    state.legTime = 0;
    p.spawnTimer = 1.0;
    updateSpawning(state, DT, []);
    expect(p.spawnTimer).toBeCloseTo(1 - DT, 10);
  });

  it("rejects candidates inside an obstacle expanded by 0.5 and retries the next angle", () => {
    const a0 = 1.0;
    const px = 0;
    const py = 0;
    const center = ringPoint(px, py, a0);
    const state = makeState(1);
    const p = state.penguins[0]!;
    p.x = px;
    p.y = py;
    const obstacle = {
      id: 1,
      x: center.x,
      y: center.y,
      radius: 1.4,
      kind: "rock" as const,
      variant: 0,
      rotation: 0,
    };
    state.layout.obstacles = [obstacle];
    const minD = obstacle.radius + SPAWN_OBSTACLE_PAD; // 1.9

    // First candidate sits just inside the padded radius (1.86..1.89); second is clear.
    const rejectSeed = findSeed((r1, r2) => {
      const p1 = ringPoint(px, py, r1 * TAU);
      const p2 = ringPoint(px, py, r2 * TAU);
      const d1 = distance(p1.x, p1.y, center.x, center.y);
      const d2 = distance(p2.x, p2.y, center.x, center.y);
      return d1 > minD - 0.04 && d1 < minD - 0.005 && d2 > minD + 0.2;
    });
    state.rng = createRng(rejectSeed);
    p.spawnTimer = 0.01;
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(1);
    const r = createRng(rejectSeed);
    nextRandom(r); // rejected first angle
    const a2 = nextRandom(r) * TAU;
    const expected = ringPoint(px, py, a2);
    expect(state.enemies[0]!.x).toBeCloseTo(expected.x, 9);
    expect(state.enemies[0]!.y).toBeCloseTo(expected.y, 9);

    // First candidate just outside the padded radius (1.91..1.96) is accepted.
    const acceptSeed = findSeed((r1) => {
      const p1 = ringPoint(px, py, r1 * TAU);
      const d1 = distance(p1.x, p1.y, center.x, center.y);
      return d1 > minD + 0.01 && d1 < minD + 0.05;
    });
    state.enemies = [];
    state.rng = createRng(acceptSeed);
    p.spawnTimer = 0.01;
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(1);
    const a1 = nextRandom(createRng(acceptSeed)) * TAU;
    const exp1 = ringPoint(px, py, a1);
    expect(state.enemies[0]!.x).toBeCloseTo(exp1.x, 9);
    expect(state.enemies[0]!.y).toBeCloseTo(exp1.y, 9);
  });

  it("rejects candidates inside a campfire radius and retries", () => {
    const a0 = 2.0;
    const center = ringPoint(0, 0, a0);
    const state = makeState(1);
    const p = state.penguins[0]!;
    p.x = 0;
    p.y = 0;
    state.layout.fires = [center];
    const seed = findSeed((r1, r2) => {
      const p1 = ringPoint(0, 0, r1 * TAU);
      const p2 = ringPoint(0, 0, r2 * TAU);
      const d1 = distance(p1.x, p1.y, center.x, center.y);
      const d2 = distance(p2.x, p2.y, center.x, center.y);
      return d1 < FIRE_RADIUS - 0.05 && d2 > FIRE_RADIUS + 0.1;
    });
    state.rng = createRng(seed);
    p.spawnTimer = 0.01;
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(1);
    const r = createRng(seed);
    nextRandom(r);
    const a2 = nextRandom(r) * TAU;
    const expected = ringPoint(0, 0, a2);
    expect(state.enemies[0]!.x).toBeCloseTo(expected.x, 9);
    expect(state.enemies[0]!.y).toBeCloseTo(expected.y, 9);
  });

  it("rejects candidates within 3 tiles of the igloo and retries", () => {
    const a0 = -0.7;
    const center = ringPoint(0, 0, a0);
    const state = makeState(1);
    const p = state.penguins[0]!;
    p.x = 0;
    p.y = 0;
    state.layout.igloo = center;
    const seed = findSeed((r1, r2) => {
      const p1 = ringPoint(0, 0, r1 * TAU);
      const p2 = ringPoint(0, 0, r2 * TAU);
      const d1 = distance(p1.x, p1.y, center.x, center.y);
      const d2 = distance(p2.x, p2.y, center.x, center.y);
      return d1 < SPAWN_IGLOO_CLEARANCE - 0.05 && d2 > SPAWN_IGLOO_CLEARANCE + 0.1;
    });
    state.rng = createRng(seed);
    p.spawnTimer = 0.01;
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(1);
    const r = createRng(seed);
    nextRandom(r);
    const a2 = nextRandom(r) * TAU;
    const expected = ringPoint(0, 0, a2);
    expect(state.enemies[0]!.x).toBeCloseTo(expected.x, 9);
    expect(state.enemies[0]!.y).toBeCloseTo(expected.y, 9);
  });

  it("skips after 8 rejected angles, consuming exactly 8 rng draws and still resetting the timer", () => {
    const state = makeState(1);
    const p = state.penguins[0]!;
    p.x = 0;
    p.y = 0;
    state.legTime = 5;
    // An obstacle centred on the penguin with radius 18 rejects every point on the ring 18
    // (every candidate is at distance 18 < 18 + 0.5).
    state.layout.obstacles = [
      { id: 1, x: 0, y: 0, radius: SPAWN_RING_RADIUS, kind: "ice", variant: 0, rotation: 0 },
    ];
    state.rng = createRng(777);
    const reference = createRng(777);
    for (let i = 0; i < 8; i++) nextRandom(reference);
    p.spawnTimer = 0.001;
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(0);
    expect(state.rng.a).toBe(reference.a);
    expect(p.spawnTimer).toBeCloseTo(spawnIntervalFor(5), 10);
  });

  it("runs per-active-penguin timers: normal and carrying spawn, others are skipped", () => {
    const state = makeState(5);
    const [p1, p2, p3, p4, p5] = state.penguins as [
      (typeof state.penguins)[number],
      (typeof state.penguins)[number],
      (typeof state.penguins)[number],
      (typeof state.penguins)[number],
      (typeof state.penguins)[number],
    ];
    const positions: [number, number][] = [
      [-200, 0],
      [200, 0],
      [-200, 200],
      [200, 200],
      [0, 400],
    ];
    state.penguins.forEach((p, i) => {
      p.x = positions[i]![0];
      p.y = positions[i]![1];
      p.spawnTimer = 0.01;
    });
    p1.state = "normal";
    p2.state = "carrying";
    p3.state = "downed";
    p4.state = "frozenSolid";
    p5.state = "disconnected";
    state.rng = createRng(555);
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(2);
    const first = state.enemies[0]!;
    const second = state.enemies[1]!;
    expect(distance(first.x, first.y, p1.x, p1.y)).toBeCloseTo(18, 9);
    expect(distance(second.x, second.y, p2.x, p2.y)).toBeCloseTo(18, 9);
    expect(p1.spawnTimer).toBeCloseTo(spawnIntervalFor(0), 10);
    expect(p2.spawnTimer).toBeCloseTo(spawnIntervalFor(0), 10);
    expect(p3.spawnTimer).toBe(0.01);
    expect(p4.spawnTimer).toBe(0.01);
    expect(p5.spawnTimer).toBe(0.01);
  });

  it("gives shaman spawns attackTimer 2.5 and others 0, with type hp", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200 && seen.size < 3; seed++) {
      const state = makeState(1, seed);
      state.leg = 3;
      state.legTime = 1; // bucket 0: 70 / 15 / 15
      state.rng = createRng(seed * 7919);
      const p = state.penguins[0]!;
      p.spawnTimer = 0.001;
      updateSpawning(state, DT, []);
      expect(state.enemies).toHaveLength(1);
      const e = state.enemies[0]!;
      seen.add(e.type);
      if (e.type === "shaman") {
        expect(e.hp).toBe(SHAMAN_HP);
        expect(e.maxHp).toBe(SHAMAN_HP);
        expect(e.attackTimer).toBe(SHAMAN_CAST_INTERVAL);
        expect(e.attackTimer).toBe(2.5);
      } else if (e.type === "thief") {
        expect(e.hp).toBe(THIEF_HP);
        expect(e.attackTimer).toBe(0);
      } else {
        expect(e.hp).toBe(FLEA_HP);
        expect(e.attackTimer).toBe(0);
      }
      expect(e.state).toBe("chase");
      expect(e.isAdd).toBe(false);
      expect(e.telegraph).toBe(false);
    }
    expect(seen.has("flea")).toBe(true);
    expect(seen.has("thief")).toBe(true);
    expect(seen.has("shaman")).toBe(true);
  });

  it("does not spawn or touch timers outside the field phase", () => {
    for (const phase of ["igloo_interior", "collapse", "boss", "results"] as const) {
      const state = makeState(1);
      state.phase = phase;
      const p = state.penguins[0]!;
      p.spawnTimer = 0.01;
      updateSpawning(state, DT, []);
      expect(state.enemies).toHaveLength(0);
      expect(p.spawnTimer).toBe(0.01);
    }
  });
});

describe("spawnBlocked hysteresis", () => {
  it("blocks at 300 live field enemies and unblocks below 270", () => {
    const state = makeState(1);
    const p = state.penguins[0]!;
    p.spawnTimer = 5; // do not fire during setup ticks

    state.enemies = Array.from({ length: 300 }, (_, i) => makeEnemy(i + 1));
    updateSpawning(state, DT, []);
    expect(state.spawnBlocked).toBe(true);

    state.enemies = Array.from({ length: 270 }, (_, i) => makeEnemy(i + 1));
    updateSpawning(state, DT, []);
    expect(state.spawnBlocked).toBe(true);

    state.enemies = Array.from({ length: 269 }, (_, i) => makeEnemy(i + 1));
    updateSpawning(state, DT, []);
    expect(state.spawnBlocked).toBe(false);

    // Below 300 again does not block.
    state.enemies = Array.from({ length: 299 }, (_, i) => makeEnemy(i + 1));
    updateSpawning(state, DT, []);
    expect(state.spawnBlocked).toBe(false);
  });

  it("skips due spawn events while blocked (and resets the timer) then resumes at < 270", () => {
    const state = makeState(1);
    const p = state.penguins[0]!;
    state.enemies = Array.from({ length: 300 }, (_, i) => makeEnemy(i + 1));
    state.spawnBlocked = true;
    state.legTime = 10;
    p.spawnTimer = 0.01;
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(300);
    expect(p.spawnTimer).toBeCloseTo(spawnIntervalFor(10), 10);
    expect(state.spawnBlocked).toBe(true);

    // Exactly 270 still blocked.
    state.enemies = Array.from({ length: 270 }, (_, i) => makeEnemy(i + 1));
    p.spawnTimer = 0.01;
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(270);
    expect(p.spawnTimer).toBeCloseTo(spawnIntervalFor(10), 10);
    expect(state.spawnBlocked).toBe(true);

    // 269 unblocks and the reset timer event spawns immediately.
    state.enemies = Array.from({ length: 269 }, (_, i) => makeEnemy(i + 1));
    p.spawnTimer = 0.01;
    updateSpawning(state, DT, []);
    expect(state.spawnBlocked).toBe(false);
    expect(state.enemies).toHaveLength(270);
    expect(p.spawnTimer).toBeCloseTo(spawnIntervalFor(10), 10);
  });

  it("blocks when a spawn event pushes live enemies to 300 and ignores boss adds", () => {
    const state = makeState(1);
    const p = state.penguins[0]!;
    state.enemies = Array.from({ length: 299 }, (_, i) => makeEnemy(i + 1));
    p.spawnTimer = 0.01;
    updateSpawning(state, DT, []);
    expect(state.enemies).toHaveLength(300);
    expect(state.spawnBlocked).toBe(true);

    const addState = makeState(1);
    addState.enemies = Array.from({ length: 305 }, (_, i) => makeEnemy(i + 1, true));
    const ap = addState.penguins[0]!;
    ap.spawnTimer = 0.01;
    updateSpawning(addState, DT, []);
    expect(addState.spawnBlocked).toBe(false);
    expect(addState.enemies).toHaveLength(306);
    expect(addState.enemies[305]!.isAdd).toBe(false);
  });
});
