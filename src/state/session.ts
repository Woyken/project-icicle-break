/**
 * Live game session: owns the RunState, the fixed-30Hz accumulator loop, the
 * PixiJS stage, the input manager and all HUD-relevant signals.
 *
 * Three modes share the same rendering/HUD path (docs/mp-contract.md):
 *  - local: `startRun(players)` — single-device run, stepped at 30 Hz here.
 *  - host:  `startHostRun(state, hostNet)` — authoritative run; merges local +
 *           remote inputs, broadcasts binary snapshots at 15 Hz and phase /
 *           structural updates through HostNet.
 *  - guest: `enterGuest(guestNet, state)` — no simulation here; samples the
 *           interpolated view from GuestNet each frame, forwards one-shot
 *           events to audio + renderer and sends local inputs at ~20 Hz.
 *
 * Flow (local): Start run (lobby / debug) → session.startRun(players, seed) creates
 * the run and requests explore music → GameScreen mounts and calls session.attach(host)
 * → requestAnimationFrame loop steps the sim, feeds audio + renderer → results →
 * "Back to lobby" (session.quit) or "Play again" (session.startRun again).
 */

import { createSignal } from "solid-js";
import { createPixiStage, type PixiStage } from "../render/PixiStage";
import type { PeerNet, PeerRunContext } from "../net/peerSession";
import { buildViewSnapshot, structuralSignature } from "../net/protocol";
import type { CreateRunPlayer } from "../sim/createRun";
import { createRun } from "../sim/createRun";
import { EXIT_COUNTDOWN, STEP_DT } from "../sim/constants";
import { step } from "../sim/step";
import type { PlayerInput, RunPhase, RunResult, RunState, SimEvent } from "../sim/types";
import { InputManager } from "../input/inputManager";
import { localControls } from "./appState";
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
/** Host keeps at most this many un-sent events (2 ticks at 30 Hz is normally < 100). */
const MAX_HOST_EVENT_QUEUE = 256;
/** Follower input packets: ~20 Hz while playing, plus immediately on any input change. */
const FOLLOWER_INPUT_INTERVAL_MS = 50;

type MusicTrack = Parameters<typeof audioBridge.playMusic>[0];
type PeerInputEntry = Parameters<PeerNet["sendInputs"]>[0][number];

export type SessionMode = "local" | "leader" | "follower";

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

  private mode: SessionMode = "local";
  private peerNet: PeerNet | null = null;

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
  /** Phase the trackers were last synchronised with (detects debug-forced phase jumps too). */
  private phaseSeen: RunPhase = "field";

  // Leader-only networking state.
  private leaderEvents = new Map<number, SimEvent>();
  private leaderTicksSinceSnapshot = 0;
  private leaderStructureSig = "";
  private leaderPendingResync = false;

  // Follower-only networking state.
  private followerLastSendMs = -1;
  private followerLastSentKey = "";
  private followerInputSeq = 0;

  // ------------------------------------------------------------------ setup
  /** Creates a fresh local run. Safe to call while attached (restarts the loop). */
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
    this.clearNetState();

    const runPlayers = players.length > 0 ? players : [{ name: "Pip", colorIndex: 0 }];
    const state = createRun({ seed, players: runPlayers.slice() });
    this.state = state;
    this.localIds = state.penguins.map((p) => p.id);
    this.resetTrackers();
    this.exitRect = null;
    this.phaseSeen = state.phase;

    this.pausedNow = false;
    setPausedSignal(false);
    setResultSignal(null);
    setHud(EMPTY_HUD);
    audioBridge.playMusic("explore");
    this.updateHud(true);
    if (this.host) this.beginLoop();
    return state;
  }

  /**
   * Starts a new online run driven by this peer. Any peer may call this from
   * the lobby; it publishes the run through PeerNet and becomes the temporary
   * simulation leader (epoch 1).
   */
  startLeaderRun(state: RunState, peerNet: PeerNet): RunState {
    this.stopLoop();
    this.pendingEvents = [];
    this.acc = 0;
    this.lastFrameMs = 0;
    this.elapsed = 0;
    this.speed = 1;
    this.input?.clearKeys();
    this.input?.resetTouch();
    this.clearNetState();

    peerNet.startRun(state);
    return this.enterLeaderRun(state, peerNet);
  }

  /**
   * Restores/enters a run as leader after the full authoritative state was
   * replicated (e.g. this device reloaded and was the only survivor). Does not
   * announce a new run: PeerNet already holds the current run meta.
   */
  enterLeaderRun(state: RunState, peerNet: PeerNet): RunState {
    this.mode = "leader";
    this.peerNet = peerNet;
    this.state = state;
    let ids: number[] = [];
    try {
      ids = peerNet.getLocalIds().slice();
    } catch {
      ids = [];
    }
    this.localIds = ids;
    this.leaderStructureSig = safeSignature(state);
    this.leaderEvents.clear();
    this.leaderTicksSinceSnapshot = 0;
    this.leaderPendingResync = false;

    this.resetTrackers();
    this.exitRect = state.interior ? { ...state.interior.exit } : null;
    this.phaseSeen = state.phase;
    this.seedTrackersForPhase(state);
    this.pausedNow = false;
    setPausedSignal(false);
    setResultSignal(state.result ? { ...state.result } : null);
    setHud(EMPTY_HUD);
    audioBridge.playMusic(this.musicForPhase(state.phase, state.result?.victory === true));
    this.updateHud(true);
    if (this.host) this.beginLoop();
    return state;
  }

  /**
   * Joins a network run as a follower: no simulation locally — the loop
   * samples the interpolated view from PeerNet, plays its events and sends
   * local inputs to the temporary leader.
   */
  enterFollower(peerNet: PeerNet, initialState: RunState): RunState {
    this.stopLoop();
    this.pendingEvents = [];
    this.acc = 0;
    this.lastFrameMs = 0;
    this.elapsed = 0;
    this.speed = 1;
    this.input?.clearKeys();
    this.input?.resetTouch();
    this.clearNetState();

    this.mode = "follower";
    this.peerNet = peerNet;
    this.state = initialState;
    let ids: number[] = [];
    try {
      ids = peerNet.getLocalIds().slice();
    } catch {
      ids = [];
    }
    this.localIds = ids;
    this.resetTrackers();
    this.exitRect = initialState.interior ? { ...initialState.interior.exit } : null;
    this.phaseSeen = initialState.phase;
    this.seedTrackersForPhase(initialState);

    this.pausedNow = false;
    setPausedSignal(false);
    setResultSignal(initialState.result ? { ...initialState.result } : null);
    setHud(EMPTY_HUD);
    audioBridge.playMusic(
      this.musicForPhase(initialState.phase, initialState.result?.victory === true),
    );
    this.updateHud(true);
    if (this.host) this.beginLoop();
    return initialState;
  }

  /**
   * PeerNet: leadership changed mid-run (automatic takeover or demotion).
   * Switch between stepping the authoritative state and following snapshots.
   */
  handleLeaderChanged(ctx: PeerRunContext): void {
    if (this.mode === "local") return;
    const net = this.peerNet;
    if (!net) return;
    const prevMode = this.mode;
    this.localIds = [...ctx.localIds];
    this.state = ctx.state;

    if (ctx.isLeader) {
      this.mode = "leader";
      if (prevMode !== "leader") {
        this.leaderEvents.clear();
        this.leaderTicksSinceSnapshot = 0;
        this.leaderStructureSig = safeSignature(ctx.state);
        this.leaderPendingResync = false;
        this.pausedNow = false;
        setPausedSignal(false);
        this.acc = 0;
        this.lastFrameMs = 0;
        this.resetTrackers();
        this.exitRect = ctx.state.interior ? { ...ctx.state.interior.exit } : null;
        this.phaseSeen = ctx.state.phase;
        this.seedTrackersForPhase(ctx.state);
        setResultSignal(ctx.state.result ? { ...ctx.state.result } : null);
        audioBridge.playMusic(
          this.musicForPhase(ctx.state.phase, ctx.state.result?.victory === true),
        );
        this.updateHud(true);
      }
      return;
    }

    this.mode = "follower";
    if (prevMode !== "follower") {
      this.followerLastSendMs = -1;
      this.followerLastSentKey = "";
      this.followerInputSeq = 0;
      this.resetTrackers();
      this.exitRect = ctx.state.interior ? { ...ctx.state.interior.exit } : null;
      this.phaseSeen = ctx.state.phase;
      this.seedTrackersForPhase(ctx.state);
      setResultSignal(ctx.state.result ? { ...ctx.state.result } : null);
      audioBridge.playMusic(
        this.musicForPhase(ctx.state.phase, ctx.state.result?.victory === true),
      );
      this.updateHud(true);
    }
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
      getControls: () => localControls(),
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
    this.phaseSeen = "field";
    this.pausedNow = false;
    setPausedSignal(false);
    setResultSignal(null);
    setHud(EMPTY_HUD);
    this.clearNetState();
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

  private clearNetState(): void {
    this.mode = "local";
    this.peerNet = null;
    this.leaderEvents.clear();
    this.leaderTicksSinceSnapshot = 0;
    this.leaderStructureSig = "";
    this.leaderPendingResync = false;
    this.followerLastSendMs = -1;
    this.followerLastSentKey = "";
    this.followerInputSeq = 0;
  }

  private resetTrackers(): void {
    this.interiorEnteredAt = -1;
    this.exitResetUntil = -1;
    this.allInUntil = -1;
  }

  private seedTrackersForPhase(state: RunState): void {
    this.interiorEnteredAt = state.phase === "igloo_interior" ? state.time : -1;
    if (state.phase === "results") {
      setResultSignal(state.result ? { ...state.result } : null);
    }
  }

  private musicForPhase(phase: RunPhase, victory = false): MusicTrack {
    switch (phase) {
      case "igloo_interior":
        return "igloo";
      case "boss":
        return "boss";
      case "results":
        return victory ? "victory" : "wipe";
      case "collapse":
        return "igloo";
      case "field":
      default:
        return "explore";
    }
  }

  // ------------------------------------------------------------ net getters
  get netRole(): SessionMode {
    return this.mode;
  }

  // ------------------------------------------------------ net event handlers
  /**
   * Leader: a participant device dropped mid-run. Its penguins become
   * `disconnected` (immobile, ignored by enemies, kept at their current heat);
   * anything they were carrying or being carried by is unlinked safely.
   */
  handlePeerLeftDuringRun(_clientId: string, penguinIds: readonly number[]): void {
    if (this.mode !== "leader") return;
    const state = this.state;
    if (!state || state.phase === "results") return;
    const ids = new Set(penguinIds);
    for (const penguin of state.penguins) {
      if (!ids.has(penguin.id)) continue;
      if (penguin.carryingId !== null) {
        const carried = state.penguins.find((q) => q.id === penguin.carryingId);
        if (carried && carried.carriedBy === penguin.id) carried.carriedBy = null;
        penguin.carryingId = null;
      }
      if (penguin.carriedBy !== null) {
        const carrier = state.penguins.find((q) => q.id === penguin.carriedBy);
        if (carrier && carrier.carryingId === penguin.id) {
          carrier.carryingId = null;
          if (carrier.state === "carrying") carrier.state = "normal";
        }
        penguin.carriedBy = null;
      }
      penguin.state = "disconnected";
      penguin.interactPressed = false;
      penguin.interactWasDown = false;
    }
    this.leaderPendingResync = true;
  }

  /** Leader: a disconnected peer reconnected with its resume token. */
  handlePeerResumed(_clientId: string, penguinIds: readonly number[]): void {
    if (this.mode !== "leader") return;
    const state = this.state;
    if (!state || state.phase === "results") return;
    const ids = new Set(penguinIds);
    for (const penguin of state.penguins) {
      if (!ids.has(penguin.id)) continue;
      // Release any stale links pointing at the resumed penguin from other carriers.
      for (const other of state.penguins) {
        if (other.carryingId === penguin.id) {
          other.carryingId = null;
          if (other.state === "carrying") other.state = "normal";
        }
      }
      penguin.state = "normal";
      penguin.carryingId = null;
      penguin.carriedBy = null;
      if (state.phase === "igloo_interior") penguin.heat = penguin.maxHeat;
    }
    this.leaderPendingResync = true;
  }

  /**
   * Leader: immediately flush a structural sync + snapshot to every follower.
   * Covers state changes outside a step (debug killBoss/wipe call finishRun()
   * directly); harmless if the regular step sync already sent a snapshot.
   */
  flushPeerSync(events: SimEvent[] = []): boolean {
    const net = this.peerNet;
    const state = this.state;
    if (this.mode !== "leader" || !net || !state) return false;
    for (const event of events) this.leaderEvents.set(event.id, event);
    if (this.leaderEvents.size > MAX_HOST_EVENT_QUEUE) {
      const keep = [...this.leaderEvents.values()].slice(-MAX_HOST_EVENT_QUEUE);
      this.leaderEvents = new Map(keep.map((event) => [event.id, event]));
    }
    const pending = [...this.leaderEvents.values()];
    this.leaderEvents.clear();
    this.leaderTicksSinceSnapshot = 0;
    this.leaderStructureSig = safeSignature(state);
    this.phaseSeen = state.phase;
    try {
      const snapshot = buildViewSnapshot(state, pending);
      net.syncStructure(state, snapshot);
      net.sendSnapshot(state, snapshot);
      return true;
    } catch {
      // Net layer unavailable — keep the authoritative state locally.
      return false;
    }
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
      // Follower pause is a local overlay only: tell the leader our penguins stopped.
      if (this.mode === "follower") this.sendFollowerInputs(this.lastFrameMs || 0, "neutral");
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

    if (!this.state) return;

    let realDt = this.lastFrameMs === 0 ? 0 : (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    if (!Number.isFinite(realDt) || realDt < 0) realDt = 0;
    if (realDt > MAX_REAL_DT) realDt = MAX_REAL_DT;
    const renderDt = Math.min(realDt, MAX_RENDER_DT);
    this.elapsed += renderDt;

    if (this.mode === "follower") {
      this.followerFrame(nowMs, renderDt);
      return;
    }

    const state = this.state;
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

    // Safety net: a phase jump to `results` outside tickOnce (debug finishRun)
    // stops stepping, so tickOnce's sync would never run. Flush it from the
    // frame loop as soon as we notice the phase moved past what we synced.
    if (this.mode === "leader" && state.phase === "results" && this.phaseSeen !== "results") {
      this.flushPeerSync();
    }

    this.renderAndHud(renderDt);
  };

  /** Follower frame: sample interpolated view → events → send inputs → render. */
  private followerFrame(nowMs: number, renderDt: number): void {
    const net = this.peerNet;
    if (!net) return;

    let sampled: RunState | null = null;
    try {
      sampled = net.sampleState(nowMs);
    } catch {
      sampled = null;
    }
    if (sampled) this.applyFollowerView(sampled);

    let events: SimEvent[] = [];
    try {
      events = net.drainEvents();
    } catch {
      events = [];
    }
    for (const event of events) {
      this.pendingEvents.push(event);
      audioBridge.handleSimEvent(event);
    }
    if (this.pendingEvents.length > MAX_EVENTS_PER_FRAME) {
      this.pendingEvents.splice(0, this.pendingEvents.length - MAX_EVENTS_PER_FRAME);
    }

    this.sendFollowerInputs(nowMs, "auto");
    this.renderAndHud(renderDt);
  }

  /** Applies one freshly sampled follower view state; runs the same phase trackers as leader. */
  private applyFollowerView(next: RunState): void {
    const prevState = this.state;
    const prevPhase = this.phaseSeen;
    const prevInterior = prevState?.interior ?? null;
    const prevExitRunning = prevInterior?.exitRunning ?? false;
    if (prevInterior) this.exitRect = { ...prevInterior.exit };

    this.state = next;

    // Exit majority broke → timer snapped back to 10 s: flash the reset message.
    if (
      prevInterior &&
      next.phase === "igloo_interior" &&
      next.interior &&
      prevExitRunning &&
      !next.interior.exitRunning &&
      next.interior.exitTimer >= EXIT_COUNTDOWN - 1e-6
    ) {
      this.exitResetUntil = next.time + EXIT_RESET_FLASH_SECONDS;
    }

    if (next.phase !== prevPhase) {
      this.onPhaseChange(prevPhase, next);
      this.phaseSeen = next.phase;
    }
  }

  /** Follower → leader input packets: ~20 Hz while locally unpaused, plus on every change. */
  private sendFollowerInputs(nowMs: number, mode: "auto" | "neutral"): void {
    const net = this.peerNet;
    const state = this.state;
    if (!net) return;
    const neutral = mode === "neutral";
    if (!neutral && (this.pausedNow || !state || state.phase === "results")) return;
    const ids = this.localIds;
    if (ids.length === 0) return;

    const sampled = neutral || !this.input ? null : this.input.sample();
    const entries: PeerInputEntry[] = [];
    let key = "";
    for (const id of ids) {
      const input = (sampled && sampled[id]) || { moveX: 0, moveY: 0, interact: false };
      const moveX = Number.isFinite(input.moveX) ? input.moveX : 0;
      const moveY = Number.isFinite(input.moveY) ? input.moveY : 0;
      const interact = input.interact === true;
      entries.push({ id, seq: 0, moveX, moveY, interact } as PeerInputEntry);
      key += `${id}:${moveX.toFixed(3)},${moveY.toFixed(3)},${interact ? 1 : 0}|`;
    }
    const due =
      neutral ||
      this.followerLastSendMs < 0 ||
      nowMs - this.followerLastSendMs >= FOLLOWER_INPUT_INTERVAL_MS;
    const changed = key !== this.followerLastSentKey;
    if (!due && !changed) return;

    // Our own monotonic sequence number (shared by all local penguins of this device).
    this.followerInputSeq = (this.followerInputSeq + 1) & 0xffff;
    const seq = this.followerInputSeq;
    for (const entry of entries) (entry as { seq: number }).seq = seq;
    try {
      net.sendInputs(entries);
    } catch {
      // Net layer already gone — the next frames simply stop sending.
    }
    this.followerLastSendMs = nowMs;
    this.followerLastSentKey = key;
  }

  /** Render + HUD update shared by every mode. */
  private renderAndHud(renderDt: number): void {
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
  }

  /** Local + remote inputs for one fixed step (leader merges follower inputs). */
  private sampleInputsForTick(): Record<number, PlayerInput> {
    const local: Record<number, PlayerInput> = this.input ? this.input.sample() : {};
    if (this.mode !== "leader" || !this.peerNet) return local;
    let remote: Record<number, PlayerInput> = {};
    try {
      remote = this.peerNet.getRemoteInputs() ?? {};
    } catch {
      remote = {};
    }
    // Local ids and remote-owned ids are disjoint; local wins if anything overlaps.
    const merged: Record<number, PlayerInput> = { ...remote };
    for (const key of Object.keys(local)) {
      const id = Number(key);
      merged[id] = local[id] as PlayerInput;
    }
    return merged;
  }

  /** One fixed simulation step: sample inputs → step → audio → transition trackers. */
  private tickOnce(): void {
    const state = this.state;
    if (!state) return;

    const inputs = this.sampleInputsForTick();
    const prevPhase = this.phaseSeen;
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
      if (this.mode === "leader") this.leaderEvents.set(event.id, event);
    }
    if (this.pendingEvents.length > MAX_EVENTS_PER_FRAME) {
      this.pendingEvents.splice(0, this.pendingEvents.length - MAX_EVENTS_PER_FRAME);
    }
    if (this.mode === "leader" && this.leaderEvents.size > MAX_HOST_EVENT_QUEUE) {
      const keep = [...this.leaderEvents.values()].slice(-MAX_HOST_EVENT_QUEUE);
      this.leaderEvents = new Map(keep.map((event) => [event.id, event]));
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

    if (prevPhase !== state.phase) {
      this.onPhaseChange(prevPhase, state);
      this.phaseSeen = state.phase;
    }

    if (this.mode === "leader") this.syncLeaderNet(state, prevPhase);
  }

  /** Leader → followers: structural syncs on phase/layout changes + snapshots at 15 Hz. */
  private syncLeaderNet(state: RunState, prevPhase: RunPhase): void {
    const net = this.peerNet;
    if (!net) return;

    const sig = safeSignature(state);
    const structureChanged =
      state.phase !== prevPhase || sig !== this.leaderStructureSig || this.leaderPendingResync;
    this.leaderPendingResync = false;

    if (structureChanged) {
      this.leaderStructureSig = sig;
      const events = [...this.leaderEvents.values()];
      this.leaderEvents.clear();
      this.leaderTicksSinceSnapshot = 0;
      try {
        const snapshot = buildViewSnapshot(state, events);
        net.syncStructure(state, snapshot);
        net.sendSnapshot(state, snapshot);
      } catch {
        // Net layer unavailable — keep simulating locally.
      }
      return;
    }

    this.leaderTicksSinceSnapshot += 1;
    if (this.leaderTicksSinceSnapshot >= 2) {
      this.leaderTicksSinceSnapshot = 0;
      const events = [...this.leaderEvents.values()];
      this.leaderEvents.clear();
      try {
        net.sendSnapshot(state, buildViewSnapshot(state, events));
      } catch {
        // ignore
      }
    }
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
      controls: localControls(),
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

function safeSignature(state: RunState): string {
  try {
    return structuralSignature(state);
  } catch {
    return "";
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
