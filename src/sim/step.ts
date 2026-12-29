/**
 * Fixed-timestep simulation orchestrator (docs/spec.md §2, §5; docs/impl-contracts.md).
 *
 * Ordering per tick:
 *   1. If phase is already `results`, return [] without touching tick/time.
 *   2. Increment `tick`, add `dt` to `time`.
 *   3. Normalise inputs for every penguin (missing = neutral, move clamped to [-1, 1]),
 *      compute the interact press edge (`interact && !interactWasDown`), update
 *      `interactWasDown`, and store the normalised input in `state.inputs[id]`.
 *   4. Phase handling:
 *      - field: `legTime += dt`; movement → interactions → heat → motes → combat →
 *        enemies → spawning → igloo-entry check (if true, enterIgloo and return) →
 *        wipe check (zero active penguins → finishRun(false)).
 *      - igloo_interior: movement → interactions → interior exit timer/zone check.
 *      - collapse: collapse timer only.
 *      - boss: `legTime += dt`; movement → interactions → heat → motes → combat
 *        (if bossKilled → finishRun(true) immediately and return) → boss → enemies →
 *        wipe check (zero active penguins → finishRun(false)).
 * Time and tick keep advancing during interior and collapse phases.
 */

import { STEP_DT } from "./constants";
import { hasActivePenguin } from "./createRun";
import {
  checkIglooEntry,
  enterIgloo,
  finishRun,
  updateCollapse,
  updateInteriorExit,
} from "./phases";
import { updateBoss } from "./systems/boss";
import { updateCombat } from "./systems/combat";
import { updateEnemies } from "./systems/enemies";
import { updateHeat } from "./systems/heat";
import { updateInteractions, updateMotes } from "./systems/items";
import { updateMovement } from "./systems/movement";
import { updateSpawning } from "./systems/spawning";
import { clamp } from "./math";
import type { PlayerInput, RunState, SimEvent } from "./types";

function finiteOrZero(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizeInput(raw: PlayerInput | undefined): PlayerInput {
  if (!raw) return { seq: 0, moveX: 0, moveY: 0, interact: false };
  return {
    seq: finiteOrZero(raw.seq),
    moveX: clamp(finiteOrZero(raw.moveX), -1, 1),
    moveY: clamp(finiteOrZero(raw.moveY), -1, 1),
    interact: raw.interact === true,
  };
}

export function step(
  state: RunState,
  inputs: Record<number, PlayerInput>,
  dt: number = STEP_DT,
): SimEvent[] {
  if (state.phase === "results") return [];

  const events: SimEvent[] = [];
  state.tick += 1;
  state.time += dt;

  // Input normalisation + interact edge detection for every penguin.
  for (const p of state.penguins) {
    const normalized = normalizeInput(inputs[p.id]);
    p.interactPressed = normalized.interact && !p.interactWasDown;
    p.interactWasDown = normalized.interact;
    state.inputs[p.id] = normalized;
  }

  switch (state.phase) {
    case "field": {
      state.legTime += dt;
      updateMovement(state, dt);
      updateInteractions(state, events);
      updateHeat(state, dt, events);
      updateMotes(state, dt, events);
      updateCombat(state, dt, events);
      updateEnemies(state, dt, events);
      updateSpawning(state, dt, events);

      if (checkIglooEntry(state)) {
        enterIgloo(state, events);
        return events;
      }
      if (!hasActivePenguin(state)) {
        finishRun(state, false, events);
      }
      return events;
    }
    case "igloo_interior": {
      updateMovement(state, dt);
      updateInteractions(state, events);
      updateInteriorExit(state, dt, events);
      return events;
    }
    case "collapse": {
      updateCollapse(state, dt, events);
      return events;
    }
    case "boss": {
      state.legTime += dt;
      updateMovement(state, dt);
      updateInteractions(state, events);
      updateHeat(state, dt, events);
      updateMotes(state, dt, events);
      const { bossKilled } = updateCombat(state, dt, events);
      if (bossKilled) {
        finishRun(state, true, events);
        return events;
      }
      updateBoss(state, dt, events);
      updateEnemies(state, dt, events);
      if (!hasActivePenguin(state)) {
        finishRun(state, false, events);
      }
      return events;
    }
    default:
      return events;
  }
}
