/**
 * Live game session: owns the RunState, the fixed-30Hz accumulator loop, the
 * PixiJS stage, the input manager and all HUD-relevant signals.
 *
 * Flow: Start run (lobby / debug) → session.startRun(players, seed) creates the
 * run and requests explore music → GameScreen mounts and calls session.attach(host)
 * → requestAnimationFrame loop steps the sim, feeds audio + renderer → results →
 * "Back to lobby" (session.quit) or "Play again" (session.startRun again).
 */

import { createSignal } from "solid-js";
import { createPixiStage, type PixiStage } from "../render/PixiStage";
import type { CreateRunPlayer } from "../sim/createRun";
import { createRun } from "../sim/createRun";
import { EXIT_COUNTDOWN, STEP_DT } from "../sim/constants";
import { step } from "../sim/step";
import type { PlayerInput, RunPhase, RunResult, RunState, SimEvent } from "../sim/types";
import { InputManager } from "../input/inputManager";
import * as audioBridge from "./audioBridge";
import { touchMode } from "./inputMode";
import {
  ALL_IN_CELEBRATION_SECONDS,
  buildHudSnapshot,
  EMPTY_HUD,
  EXIT_RESET_FLASH_SECONDS,
  hudEquals,
  type HudSnapshot,
} from "./hudModel";

export const MAX_SIM_SPEED = 32;
export const MIN_SIM_SPEED = 0.05;
const MAX_EVENTS_PER_FRAME = 900;
const MAX_REAL_DT = 0.25;
const MAX_RENDER_DT = 0.05;

interface ExitRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Reactive HUD snapshot (updated at most once per rendered frame, only on change). */
const [hud, setHud] = createSignal<HudSnapshot>(EMPTY_HUD);
/** True while the pause modal is open (Esc/P or the HUD pause button). */
const [paused, setPausedSignal] = createSignal(false);
/** Set once the run reaches its results phase. */
const [result, setResultSignal] = createSignal<RunResult | null>(null);

export { hud, paused, result };

class GameSession {
  state: RunState | null = null;
  localIds: number[] = [];
  speed = 1;

  private host: HTMLElement | null = null;
  private stage: PixiStage | null = null;
  private input: InputManager | null = null;
  private raf = 0;
  private running = false;
  private lastFrameMs = 0;
  private acc = 0;
  private elapsed = 0;
  private pendingEvents: SimEvent[] = [];
  /** Synchronous mirror of the `paused` signal (signal reads lag until flush). */
  private pausedNow = false;

  // Per-run banner trackers (all times in state.time seconds).
  private interiorEnteredAt = -1;
  private exitResetUntil = -1;
  private allInUntil = -1;
  private exitRect: ExitRect | null = null;

  // ------------------------------------------------------------------ setup
  /** Creates a fresh run. Safe to call while attached (restarts the loop). */
  startRun(players: readonly CreateRunPlayer[], seed?: number): RunState {
    this.stopLoop();
    this.pendingEvents = [];
    this.acc = 0;
    this.lastFrameMs = 0;
    this.elapsed = 0;
    this.speed = 1;
    // A new run starts with no held keys, stick deflection or queued touch taps.
    this.input?.clearKeys();
    this.input?.resetTouch();

    const runPlayers = players.length > 0 ? players : [{ name: "Pip", colorIndex: 0 }];
    const state = createRun({ seed, players: runPlayers.slice() });
    this.state = state;
    this.localIds = state.penguins.map((p) => p.id);
    this.resetTrackers();
    this.exitRect = null;

    this.pausedNow = false;
    setPausedSignal(false);
    setResultSignal(null);
    setHud(EMPTY_HUD);
    audioBridge.playMusic("explore");
    this.updateHud(true);
    if (this.host) this.beginLoop();
    return state;
  }

  /** Builds the Pixi stage + input manager and starts the loop once a run exists. */
  attach(host: HTMLElement): void {
    if (this.host === host && this.stage) return;
    this.teardownRuntime();
    this.host = host;
    try {
      const stage = createPixiStage(host);
      this.stage = stage;
      void stage.ready.catch((err: unknown) => {
        console.warn("[icicle] Pixi stage failed to become ready", err);
      });
    } catch (err) {
      console.warn("[icicle] Could not create the Pixi stage", err);
      this.stage = null;
    }
    this.input = new InputManager({
      getLocalIds: () => this.localIds,
      isActive: () => this.isPlaying(),
      onPause: () => this.togglePause(),
    });
    this.input.attach();
    if (this.state) this.beginLoop();
  }

  /** Stops the loop and tears down the stage/input, keeping the run state. */
  detach(): void {
    this.stopLoop();
    this.teardownRuntime();
  }

  /** Leaves the run entirely (back to lobby): stops everything and clears state. */
  quit(): void {
    this.stopLoop();
    this.teardownRuntime();
    this.state = null;
    this.localIds = [];
    this.speed = 1;
    this.pendingEvents = [];
    this.resetTrackers();
    this.exitRect = null;
    this.pausedNow = false;
    setPausedSignal(false);
    setResultSignal(null);
    setHud(EMPTY_HUD);
    audioBridge.stopMusic();
  }

  private teardownRuntime(): void {
    if (this.input) {
      this.input.detach();
      this.input = null;
    }
    if (this.stage) {
      try {
        this.stage.destroy();
      } catch {
        // Renderer already gone — ignore.
      }
      this.stage = null;
    }
    this.host = null;
  }

  private resetTrackers(): void {
    this.interiorEnteredAt = -1;
    this.exitResetUntil = -1;
    this.allInUntil = -1;
  }

  // ------------------------------------------------------------ pause/speed
  isPlaying(): boolean {
    return this.state !== null && !this.pausedNow && this.state.phase !== "results";
  }

  setPaused(value: boolean): void {
    const state = this.state;
    const next = value && state !== null && state.phase !== "results";
    if (this.pausedNow === next) return;
    this.pausedNow = next;
    setPausedSignal(next);
    if (next) {
      this.input?.resetTouch();
      this.acc = 0;
    }
    audioBridge.playUiSfx(next ? "ui_move" : "ui_confirm");
  }

  togglePause(): void {
    this.setPaused(!this.pausedNow);
  }

  // ------------------------------------------------------------- touch (P1)
  setTouchAxis(x: number, y: number): void {
    this.input?.setTouchAxis(x, y);
  }

  setTouchInteract(down: boolean): void {
    this.input?.setTouchInteract(down);
  }

  /** Debug / test convenience: simulation speed multiplier (1 = normal, 0 = frozen). */
  setSpeed(multiplier: number): number {
    const numeric = typeof multiplier === "number" && Number.isFinite(multiplier) ? multiplier : 1;
    if (numeric <= 0) {
      this.speed = 0;
    } else {
      this.speed = Math.max(MIN_SIM_SPEED, Math.min(MAX_SIM_SPEED, numeric));
    }
    return this.speed;
  }

  // -------------------------------------------------------------- loop core
  private beginLoop(): void {
    if (this.running || !this.host || !this.state) return;
    this.running = true;
    this.lastFrameMs = 0;
    this.acc = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  private stopLoop(): void {
    if (this.raf !== 0) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.running = false;
  }

  private frame = (nowMs: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);

    const state = this.state;
    if (!state) return;

    let realDt = this.lastFrameMs === 0 ? 0 : (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    if (!Number.isFinite(realDt) || realDt < 0) realDt = 0;
    if (realDt > MAX_REAL_DT) realDt = MAX_REAL_DT;
    const renderDt = Math.min(realDt, MAX_RENDER_DT);
    this.elapsed += renderDt;

    const playing = !this.pausedNow && this.speed > 0 && state.phase !== "results";
    if (playing) {
      this.acc += realDt * this.speed;
      const maxSteps = Math.max(4, Math.ceil(this.speed * 4));
      let steps = 0;
      while (this.acc >= STEP_DT && steps < maxSteps) {
        if (this.pausedNow || !this.state || this.state.phase === "results") break;
        this.acc -= STEP_DT;
        this.tickOnce();
        steps += 1;
      }
      // Never spiral after a long frame or while tabbed out.
      if (this.acc > STEP_DT) this.acc = STEP_DT;
      if (this.acc < 0) this.acc = 0;
      if (steps >= maxSteps) this.acc = Math.min(this.acc, STEP_DT * 0.5);
    } else {
      this.acc = 0;
    }

    const liveState = this.state;
    if (!liveState) return;
    const stage = this.stage;
    if (stage) {
      try {
        stage.render({
          state: liveState,
          events: this.pendingEvents,
          dt: renderDt,
          time: this.elapsed,
          localIds: this.localIds,
        });
      } catch {
        // Never let a renderer hiccup kill the simulation loop.
      }
    }
    this.pendingEvents = [];
    this.updateHud(false);
  };

  /** One fixed simulation step: sample inputs → step → audio → transition trackers. */
  private tickOnce(): void {
    const state = this.state;
    if (!state) return;

    const inputs: Record<number, PlayerInput> = this.input ? this.input.sample() : {};
    const prevPhase = state.phase;
    const prevInterior = state.interior;
    const prevExitRunning = prevInterior?.exitRunning ?? false;
    if (prevInterior) this.exitRect = { ...prevInterior.exit };

    let events: SimEvent[];
    try {
      events = step(state, inputs, STEP_DT);
    } catch (err) {
      console.error("[icicle] Simulation step failed — pausing the run", err);
      this.setPaused(true);
      return;
    }

    for (const event of events) {
      this.pendingEvents.push(event);
      audioBridge.handleSimEvent(event);
    }
    if (this.pendingEvents.length > MAX_EVENTS_PER_FRAME) {
      this.pendingEvents.splice(0, this.pendingEvents.length - MAX_EVENTS_PER_FRAME);
    }

    // Exit majority broke → timer snapped back to 10 s: flash the reset message.
    if (
      prevInterior &&
      state.phase === "igloo_interior" &&
      state.interior &&
      prevExitRunning &&
      !state.interior.exitRunning &&
      state.interior.exitTimer >= EXIT_COUNTDOWN - 1e-6
    ) {
      this.exitResetUntil = state.time + EXIT_RESET_FLASH_SECONDS;
    }

    if (prevPhase !== state.phase) this.onPhaseChange(prevPhase, state);
  }

  private onPhaseChange(prevPhase: RunPhase, state: RunState): void {
    switch (state.phase) {
      case "igloo_interior": {
        this.interiorEnteredAt = state.time;
        this.exitResetUntil = -1;
        this.allInUntil = -1;
        audioBridge.playMusic("igloo");
        break;
      }
      case "collapse": {
        // "Everyone's in — off we go!" when the exit fired because nobody was left off the mat.
        let allIn = false;
        if (prevPhase === "igloo_interior" && this.exitRect && state.penguins.length > 0) {
          const rect = this.exitRect;
          allIn = state.penguins.every(
            (p) =>
              p.x >= rect.x - 1e-6 &&
              p.x <= rect.x + rect.w + 1e-6 &&
              p.y >= rect.y - 1e-6 &&
              p.y <= rect.y + rect.h + 1e-6,
          );
        }
        this.allInUntil = allIn ? state.time + ALL_IN_CELEBRATION_SECONDS : -1;
        // Music keeps playing whatever was on before the collapse (igloo interior).
        break;
      }
      case "field": {
        this.exitRect = null;
        this.allInUntil = -1;
        this.exitResetUntil = -1;
        this.interiorEnteredAt = -1;
        audioBridge.playMusic("explore");
        break;
      }
      case "boss": {
        this.exitRect = null;
        this.allInUntil = -1;
        this.exitResetUntil = -1;
        this.interiorEnteredAt = -1;
        audioBridge.playMusic("boss");
        break;
      }
      case "results": {
        const victory = state.result?.victory === true;
        audioBridge.playMusic(victory ? "victory" : "wipe");
        this.acc = 0;
        setResultSignal(state.result ? { ...state.result } : null);
        break;
      }
    }
  }

  private updateHud(force: boolean): void {
    const next = buildHudSnapshot({
      state: this.state,
      localIds: this.localIds,
      interiorEnteredAt: this.interiorEnteredAt,
      exitResetUntil: this.exitResetUntil,
      allInUntil: this.allInUntil,
      touch: touchMode(),
      // Signal read: reflects the committed pause state by the next frame after Esc/P or the HUD button.
      paused: paused(),
    });
    if (force || !hudEquals(hud(), next)) setHud(next);
  }
}

/** Module singleton: the single live run on this device. */
export const session = new GameSession();

/** Re-enters the results overlay state after a debug-forced finish. */
export function syncResultFromState(): void {
  const state = session.state;
  if (!state || state.phase !== "results") return;
  if (result() === null && state.result) {
    setResultSignal({ ...state.result });
    audioBridge.playMusic(state.result.victory ? "victory" : "wipe");
    session.setPaused(false);
  }
}
