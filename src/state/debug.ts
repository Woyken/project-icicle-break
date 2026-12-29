/**
 * Typed debug / e2e hook: `window.__ICICLE__`.
 *
 * Playwright and the visual reviewer use these methods to fast-forward a run
 * (teleport to doors/exits, hurt or finish the boss, wipe, change sim speed)
 * without waiting through a full 8–12 minute play session. Normal play never
 * calls them; every method is a safe no-op when no run is active.
 */

import { flush } from "solid-js";
import { isItemId, getItem } from "../sim/items";
import { clamp } from "../sim/math";
import { finishRun } from "../sim/phases";
import { rollChestItems } from "../sim/roomGen";
import { updateInteractions } from "../sim/systems/items";
import type { Equipment, GroundItem, Penguin, RunPhase, RunResult, RunState } from "../sim/types";
import {
  defaultMemberName,
  party,
  partyForRun,
  replaceParty,
  screen,
  setScreen,
  type PartyMember,
  type Screen,
} from "./appState";
import { finalizeName } from "./format";
import type { HudSnapshot } from "./hudModel";
import {
  getNetInfo,
  netLobby,
  netMode,
  resetNetState,
  type DebugNetInfo,
  type NetMode,
} from "./netState";
import { hud, paused, result, session, syncResultFromState } from "./session";

export interface DebugStartOptions {
  /** P1 name override. */
  name?: string;
  /** Explicit party: list of names, or player objects (control = wasd/arrows/pad0..3/touch). */
  players?: ReadonlyArray<string | { name?: string; colorIndex?: number; control?: string }>;
  /** Party size when `players` is omitted (uses the lobby party names, padded with defaults). */
  count?: number;
  /** Deterministic run seed. */
  seed?: number;
}

export interface DebugUi {
  screen: Screen;
  phase: RunPhase | null;
  leg: number | null;
  paused: boolean;
  speed: number;
  localIds: number[];
  localCount: number;
  seed: number | null;
  result: RunResult | null;
  igloosReached: number | null;
  bossHp: number | null;
  bossMaxHp: number | null;
  bossState: string | null;
  hud: HudSnapshot;
  party: PartyMember[];
  hasState: boolean;
  /** Online room membership: "local" outside rooms, "peer" inside a hostless room. */
  netRole: NetMode;
  /** Current simulation role for this device: local, temporary leader, or follower. */
  simRole: "local" | "leader" | "follower";
  roomId: string | null;
  leaderId: string | null;
  leaderEpoch: number;
  selfPeerId: string | null;
  /** Devices in the room incl. this one (1 when local / not in a room). */
  peerCount: number;
  /** Lobby roster while in a room (empty array outside rooms). */
  lobbyDevices: DebugUiLobbyDevice[];
  /** Lobby ready/start vote state (peer rooms only; defaults outside rooms). */
  gameInProgress: boolean;
  selfReady: boolean;
  readyCount: number;
  requiredReady: number;
  countdownRemainingMs: number | null;
}

export interface DebugUiLobbyDevice {
  peerId: string;
  label: string;
  isHost: boolean;
  connected: boolean;
  ready: boolean;
  penguins: { name: string; colorIndex: number; penguinId: number | null }[];
}

export interface IcicleDebugApi {
  startRun(opts?: DebugStartOptions): boolean;
  getState(): RunState | null;
  getUi(): DebugUi;
  /** Full room/lobby snapshot (link, status, roster) or null outside online rooms. */
  getNet(): DebugNetInfo | null;
  teleportToDoor(): boolean;
  teleportToExit(): boolean;
  skipCollapse(): boolean;
  addItem(id: string, penguinIndex?: number): boolean;
  grantAllItems(penguinIndex?: number): boolean;
  hurtBoss(n: number): boolean;
  killBoss(): boolean;
  wipe(): boolean;
  setSpeed(n: number): number;
  openChests(): number;
  interact(): boolean;
}

declare global {
  interface Window {
    __ICICLE__: IcicleDebugApi;
  }
}

/** Showcase full sets for `grantAllItems`: P1 Warm, P2 Frost, P3 Flurry, repeating. */
const SHOWCASE_SETS: readonly Equipment[] = [
  {
    head: "bobble_beanie",
    neck: "warm_scarf",
    hands: "hot_skillet",
    body: "chunky_sweater",
    feet: "toasty_slippers",
  },
  {
    head: "ice_crown",
    neck: "icicle_necklace",
    hands: "frozen_fish",
    body: "glacier_vest",
    feet: "ice_skates",
  },
  {
    head: "trapper_cap",
    neck: "snowflake_charm",
    hands: "slush_slinger",
    body: "snowmans_coat",
    feet: "springy_snowshoes",
  },
];

type DebugPlayer = { name: string; colorIndex: number; control?: string };

function buildPlayers(opts: DebugStartOptions): DebugPlayer[] {
  const base = partyForRun();
  let players: DebugPlayer[];
  if (Array.isArray(opts.players) && opts.players.length > 0) {
    players = opts.players.slice(0, 6).map((entry, i) => {
      if (typeof entry === "string") {
        return { name: finalizeName(entry, defaultMemberName(i)), colorIndex: i };
      }
      return {
        name: finalizeName(entry?.name ?? "", defaultMemberName(i)),
        colorIndex: typeof entry?.colorIndex === "number" ? entry.colorIndex : i,
        ...(entry?.control ? { control: entry.control } : {}),
      };
    });
  } else {
    const count = clamp(Math.trunc(opts.count ?? base.length), 1, 6);
    players = [];
    for (let i = 0; i < count; i++) {
      players.push({
        name: base[i]?.name ?? defaultMemberName(i),
        colorIndex: i,
      });
    }
  }
  if (typeof opts.name === "string") {
    players[0] = {
      ...players[0],
      name: finalizeName(opts.name, defaultMemberName(0)),
      colorIndex: players[0]?.colorIndex ?? 0,
    };
  }
  return players;
}

function stateOrNull(): RunState | null {
  return session.state;
}

function localPenguins(state: RunState): Penguin[] {
  const local = new Set(session.localIds);
  return state.penguins.filter((p) => local.has(p.id));
}

function startRun(opts: DebugStartOptions = {}): boolean {
  const options = opts ?? {};
  const players = buildPlayers(options);
  // Debug runs are always local: leave any online room first (no modal, no net state).
  resetNetState();
  replaceParty(players);
  setScreen("game");
  session.startRun(players, options.seed);
  // Make sure the screen switch is visible to synchronous follow-up calls.
  flush();
  return true;
}

function getState(): RunState | null {
  return stateOrNull();
}

function getUi(): DebugUi {
  const state = session.state;
  const lobby = netLobby();
  const role = netMode();
  return {
    screen: screen(),
    phase: state?.phase ?? null,
    leg: state?.leg ?? null,
    paused: paused(),
    speed: session.speed,
    localIds: session.localIds.slice(),
    localCount: session.localIds.length,
    seed: state?.seed ?? null,
    result: result(),
    igloosReached: state?.igloosReached ?? null,
    bossHp: state?.boss ? state.boss.hp : null,
    bossMaxHp: state?.boss ? state.boss.maxHp : null,
    bossState: state?.boss ? state.boss.state : null,
    hud: hud(),
    party: party.map((member) => ({
      name: member.name,
      colorIndex: member.colorIndex,
      control: member.control,
    })),
    hasState: state !== null,
    netRole: role,
    simRole: session.netRole,
    roomId: lobby?.roomId ?? null,
    leaderId: lobby?.leaderId ?? null,
    leaderEpoch: lobby?.leaderEpoch ?? 0,
    selfPeerId: lobby?.selfPeerId ?? null,
    peerCount: lobby ? lobby.devices.length : 1,
    gameInProgress: lobby?.gameInProgress ?? false,
    selfReady: lobby?.selfReady ?? false,
    readyCount: lobby?.readyCount ?? 0,
    requiredReady: lobby?.requiredReady ?? 0,
    countdownRemainingMs: lobby?.countdownRemainingMs ?? null,
    lobbyDevices: lobby
      ? lobby.devices.map((device) => ({
          peerId: device.peerId,
          label: device.label,
          isHost: device.isHost,
          connected: device.connected,
          ready: device.ready === true,
          penguins: device.penguins.map((penguin) => ({
            name: penguin.name,
            colorIndex: penguin.colorIndex,
            penguinId: penguin.penguinId,
          })),
        }))
      : [],
  };
}

function getNet(): DebugNetInfo | null {
  return getNetInfo();
}

/** Followers only hold a read-only interpolated view: mutating debug hooks need local/leader. */
function canDriveSim(): boolean {
  return session.netRole === "local" || session.netRole === "leader";
}

/** Moves every local penguin onto the current field leg's igloo door zone. */
function teleportToDoor(): boolean {
  const state = session.state;
  if (!canDriveSim() || !state || state.phase !== "field") return false;
  const door = state.layout.door;
  const count = state.penguins.length;
  state.penguins.forEach((p, i) => {
    const angle = (i / Math.max(1, count)) * Math.PI * 2;
    const radius = count > 1 ? 0.25 : 0;
    p.x = door.x + Math.cos(angle) * radius;
    p.y = door.y + Math.sin(angle) * radius;
    p.knockX = 0;
    p.knockY = 0;
  });
  return true;
}

/** Moves every local penguin into the interior exit zone (all-in → instant exit). */
function teleportToExit(): boolean {
  const state = session.state;
  if (!canDriveSim() || !state || state.phase !== "igloo_interior" || !state.interior) return false;
  const exit = state.interior.exit;
  const cx = exit.x + exit.w / 2;
  const cy = exit.y + exit.h / 2;
  state.penguins.forEach((p, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    p.x = cx + (col - 1) * 0.45;
    p.y = cy + (row === 0 ? -0.2 : 0.2);
    p.knockX = 0;
    p.knockY = 0;
  });
  return true;
}

/** Shortens the collapse animation to a couple of ticks. */
function skipCollapse(): boolean {
  const state = session.state;
  if (!canDriveSim() || !state || state.phase !== "collapse") return false;
  state.collapseTimer = Math.min(state.collapseTimer, 0.05);
  return true;
}

/** Equips an item directly on a penguin (replaces the item in that slot). */
function addItem(id: string, penguinIndex = 0): boolean {
  const state = session.state;
  if (!canDriveSim() || !state || !isItemId(id)) return false;
  if (state.penguins.length === 0) return false;
  const index = clamp(Math.trunc(penguinIndex), 0, state.penguins.length - 1);
  const penguin = state.penguins[index];
  if (!penguin) return false;
  penguin.equipped[getItem(id).slot] = id;
  return true;
}

/**
 * Grants full showcase sets: P1 gets Warm (Hot Skillet), P2 Frost (Frozen Fish),
 * P3 Flurry (Slush Slinger), repeating; every penguin when no index is given.
 */
function grantAllItems(penguinIndex?: number): boolean {
  const state = session.state;
  if (!canDriveSim() || !state || state.penguins.length === 0) return false;
  const indices =
    typeof penguinIndex === "number"
      ? [clamp(Math.trunc(penguinIndex), 0, state.penguins.length - 1)]
      : state.penguins.map((_, i) => i);
  for (const index of indices) {
    const penguin = state.penguins[index];
    if (!penguin) continue;
    const set = SHOWCASE_SETS[index % SHOWCASE_SETS.length];
    if (set) penguin.equipped = { ...set };
  }
  return true;
}

/** Hurts Big Frost without killing him (hp never drops below 1); roars trigger on the next steps. */
function hurtBoss(n: number): boolean {
  const state = session.state;
  if (!canDriveSim() || !state || state.phase !== "boss" || !state.boss) return false;
  const boss = state.boss;
  if (boss.state === "dead") return false;
  const amount = typeof n === "number" && Number.isFinite(n) ? Math.abs(n) : 0;
  boss.hp = Math.max(1, boss.hp - amount);
  return true;
}

/** Ends the boss fight in victory. */
function killBoss(): boolean {
  const state = session.state;
  if (!canDriveSim() || !state || state.phase !== "boss" || !state.boss) return false;
  state.boss.hp = 0;
  state.boss.state = "dead";
  state.kills += 1;
  finishRun(state, true, []);
  syncResultFromState();
  session.flushPeerSync();
  return true;
}

/**
 * Downs the whole party so the run ends in a wipe: field/boss finish on the next
 * step's wipe check; interior finishes immediately (no wipe check there).
 */
function wipe(): boolean {
  const state = session.state;
  if (!canDriveSim() || !state || state.phase === "results") return false;
  session.setPaused(false);
  for (const p of state.penguins) {
    if (p.carryingId !== null) {
      const carried = state.penguins.find((q) => q.id === p.carryingId);
      if (carried) {
        carried.carriedBy = null;
        carried.state = "frozenSolid";
      }
    }
    p.carryingId = null;
    p.carriedBy = null;
    p.state = "downed";
    p.heat = 0;
    p.thawUsed = true;
    p.knockX = 0;
    p.knockY = 0;
  }
  if (state.phase === "field" || state.phase === "boss") return true;
  finishRun(state, false, []);
  syncResultFromState();
  session.flushPeerSync();
  return true;
}

/** Simulation speed multiplier (1 = normal, 0 = frozen, up to 32). */
function setSpeed(n: number): number {
  if (!canDriveSim()) return session.speed;
  return session.setSpeed(n);
}

/** Opens every closed chest and spawns its two free items (returns how many opened). */
function openChests(): number {
  const state = session.state;
  if (!canDriveSim() || !state) return 0;
  let opened = 0;
  for (const chest of state.chests) {
    if (chest.opened) continue;
    chest.opened = true;
    const [first, second] = rollChestItems(state.rng);
    const groupId = `chest:${chest.id}`;
    for (const itemId of [first, second]) {
      const item: GroundItem = {
        id: state.nextId++,
        itemId,
        x: chest.spawnX,
        y: chest.spawnY,
        kind: "chest",
        ownerId: null,
        groupId,
        chestId: chest.id,
      };
      state.groundItems.push(item);
    }
    opened += 1;
  }
  return opened;
}

/** Triggers the sim's own interact logic for local penguins (pickup / chest / carry / drop). */
function interact(): boolean {
  const state = session.state;
  if (!canDriveSim() || !state) return false;
  if (state.phase !== "field" && state.phase !== "igloo_interior" && state.phase !== "boss") {
    return false;
  }
  const targets = localPenguins(state).filter((p) => !p.interactPressed);
  if (targets.length === 0) return false;
  for (const p of targets) p.interactPressed = true;
  try {
    updateInteractions(state, []);
  } finally {
    for (const p of targets) p.interactPressed = false;
  }
  return true;
}

export const debugApi: IcicleDebugApi = {
  startRun,
  getState,
  getUi,
  getNet,
  teleportToDoor,
  teleportToExit,
  skipCollapse,
  addItem,
  grantAllItems,
  hurtBoss,
  killBoss,
  wipe,
  setSpeed,
  openChests,
  interact,
};

/** Installs `window.__ICICLE__` (idempotent). */
export function installDebugHook(): void {
  if (typeof window === "undefined") return;
  window.__ICICLE__ = debugApi;
}
