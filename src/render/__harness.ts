/**
 * Standalone dev/visual harness for `PixiStage` (not part of the app bundle).
 * Open `/src/render/__harness.html?seed=12345&players=1` with the Vite dev server.
 * Drives the real sim with a tiny auto-walker and exposes `window.__H` for Playwright.
 */

import { createRun } from "../sim/createRun";
import { getItem } from "../sim/items";
import { step } from "../sim/step";
import { emptyInput, type Equipment, type PlayerInput, type SimEvent } from "../sim/types";
import { createPixiStage } from "./PixiStage";

const params = new URLSearchParams(location.search);
const seed = Number(params.get("seed") ?? 12345);
const count = Math.max(1, Math.min(6, Number(params.get("players") ?? 1)));
const names = ["Pip", "Bo", "Coco", "Dew", "Echo", "Frost"];
const host = document.getElementById("host") as HTMLDivElement;

const stage = createPixiStage(host);
const state = createRun({
  seed,
  players: Array.from({ length: count }, (_, i) => ({
    name: names[i] ?? `P${i + 1}`,
    colorIndex: i,
  })),
});
const localCount = Math.max(1, Math.min(count, Number(params.get("local") ?? count)));
const localIds = state.penguins.slice(0, localCount).map((p) => p.id);
const inputs: Record<number, PlayerInput> = {};
for (const id of localIds) inputs[id] = emptyInput();

let seq = 0;
let autoWalk = params.get("walk") !== "0";
let autoToIgloo = true;
let speed = 1;
let events: SimEvent[] = [];
let acc = 0;
let last = performance.now();
const t0 = last;

function inputToward(id: number, px: number, py: number, tx: number, ty: number): void {
  const dx = tx - px;
  const dy = ty - py;
  const len = Math.hypot(dx, dy);
  if (len < 0.04) {
    inputs[id] = { seq: ++seq, moveX: 0, moveY: 0, interact: false };
    return;
  }
  const ddx = dx / len;
  const ddy = dy / len;
  let sx = 32 * (ddx - ddy);
  let sy = 16 * (ddx + ddy);
  const sl = Math.hypot(sx, sy) || 1;
  sx /= sl;
  sy /= sl;
  inputs[id] = { seq: ++seq, moveX: sx, moveY: sy, interact: false };
}

function driveInputs(): void {
  if (!autoWalk) return;
  if (state.phase === "field" && autoToIgloo) {
    const target = state.layout.door;
    for (const p of state.penguins) {
      if (p.state === "normal" || p.state === "carrying")
        inputToward(p.id, p.x, p.y, target.x, target.y);
      else inputs[p.id] = { seq: ++seq, moveX: 0, moveY: 0, interact: false };
    }
  } else if (state.phase === "igloo_interior") {
    for (const p of state.penguins) {
      inputs[p.id] = { seq: ++seq, moveX: 0, moveY: 0, interact: false };
    }
  } else {
    for (const p of state.penguins) {
      inputs[p.id] = { seq: ++seq, moveX: 0, moveY: 0, interact: false };
    }
  }
}

function tickMany(seconds: number): void {
  const steps = Math.ceil(seconds * 30);
  for (let i = 0; i < steps; i++) {
    driveInputs();
    events.push(...step(state, inputs));
  }
}

function frame(now: number): void {
  const realDt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  acc += realDt * speed;
  let guard = 0;
  while (acc >= 1 / 30 && guard++ < 12) {
    acc -= 1 / 30;
    driveInputs();
    events.push(...step(state, inputs));
  }
  if (acc > 1 / 30) acc = 0;
  stage.render({
    state,
    events,
    dt: Math.min(realDt, 0.05),
    time: (now - t0) / 1000,
    localIds,
  });
  events = [];
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function writeEquip(index: number, ids: string[]): void {
  const p = state.penguins[index];
  if (!p) return;
  const eq: Equipment = { head: null, neck: null, hands: null, body: null, feet: null };
  for (const id of ids) {
    const def = getItem(id as never);
    if (def) eq[def.slot] = def.id;
  }
  p.equipped = eq;
}

const H = {
  stage,
  state,
  inputs,
  place(gx: number, gy: number, spread = 0.8): void {
    state.penguins.forEach((p, i) => {
      const a = (i / Math.max(1, state.penguins.length)) * Math.PI * 2;
      const r = state.penguins.length === 1 ? 0 : spread;
      p.x = gx + Math.cos(a) * r;
      p.y = gy + Math.sin(a) * r;
    });
  },
  setInput(index: number, mx: number, my: number): void {
    const p = state.penguins[index];
    if (p) inputs[p.id] = { seq: ++seq, moveX: mx, moveY: my, interact: false };
  },
  setAutoWalk(on: boolean, toIgloo = true): void {
    autoWalk = on;
    autoToIgloo = toIgloo;
  },
  setSpeed(n: number): void {
    speed = n;
  },
  equip(index: number, ids: string[]): void {
    writeEquip(index, ids);
  },
  enterIgloo(): void {
    autoWalk = false;
    tickMany(0.05);
    const door = state.layout.door;
    state.penguins.forEach((p, i) => {
      p.x = door.x + (i - 1) * 0.12;
      p.y = door.y + (i % 2) * 0.1;
    });
    tickMany(0.05);
  },
  exitInterior(): void {
    autoWalk = false;
    const ex = state.interior?.exit;
    if (!ex) return;
    state.penguins.forEach((p, i) => {
      p.x = ex.x + ex.w / 2 + (i - 1.5) * 0.2;
      p.y = ex.y + ex.h / 2;
    });
    tickMany(0.05);
  },
  skipCollapse(): void {
    if (state.phase !== "collapse") return;
    tickMany(2.35);
  },
  hurtBoss(n: number): void {
    if (state.boss) state.boss.hp = Math.max(1, state.boss.hp - n);
  },
  forceBossAction(kind: "charge" | "slam"): void {
    const b = state.boss;
    const p = state.penguins[0];
    if (!b || !p) return;
    const dx = p.x - b.x;
    const dy = p.y - b.y;
    const len = Math.hypot(dx, dy) || 1;
    b.actionDirX = dx / len;
    b.actionDirY = dy / len;
    b.state = kind === "charge" ? "chargeTelegraph" : "slamTelegraph";
    b.stateTimer = kind === "charge" ? 1.0 : 0.9;
    b.chargeRemaining = 8;
    b.chargeHitIds = [];
  },
  freezeAll(): void {
    for (const p of state.penguins) {
      p.heat = 0;
    }
  },
  setHeat(frac: number): void {
    for (const p of state.penguins) p.heat = p.maxHeat * frac;
  },
  spawnEnemies(): void {
    const base = state.penguins[0];
    if (!base) return;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3;
      const r = 4.2 + (i % 3) * 1.5;
      state.enemies.push({
        id: state.nextId++,
        type: i % 3 === 0 ? "flea" : i % 3 === 1 ? "thief" : "shaman",
        x: base.x + Math.cos(a) * r,
        y: base.y + Math.sin(a) * r,
        hp: i % 3 === 0 ? 12 : i % 3 === 1 ? 28 : 58,
        maxHp: i % 3 === 0 ? 20 : i % 3 === 1 ? 40 : 80,
        state: "chase",
        targetId: base.id,
        attackTimer: 0.2 + i * 0.13,
        fleeTimer: 0,
        stealing: i % 3 === 1 && i < 4,
        telegraph: i % 3 === 2 && i < 4,
        knockX: 0,
        knockY: 0,
        chillFactor: i % 2 === 0 ? 0.25 : 0,
        chillTimer: i % 2 === 0 ? 1.5 : 0,
        farTimer: 0,
        isAdd: false,
      });
    }
  },
  paused: false,
};
(window as unknown as { __H: typeof H }).__H = H;
