/**
 * Hostless peer-to-peer room session.
 *
 * Every device is an equal peer: there is no permanent host role and no
 * self-certifying host room id. Peers exchange their own lobby records, elect a
 * temporary simulation leader for a run, replicate the full authoritative
 * RunState to every peer, and automatically hand leadership to a remaining peer
 * if the current leader reloads, leaves, or freezes. Reloading any page rejoins
 * the same room with the same stable client id and resumes the run if it is
 * still active.
 */

import type { MessageAction } from "trystero";
import type { PlayerInput, RunState, SimEvent } from "../sim/types";
import {
  applyStaticAndSnapshot,
  buildStaticState,
  buildViewSnapshot,
  decodeInputs,
  decodeRunState,
  decodeSnapshot,
  encodeInputs,
  encodeRunState,
  encodeSnapshot,
  finiteNumber,
  interpolateState,
  isRecord,
  makeResumeToken,
  normalizeBinary,
  parseRunMeta,
  parseRunStaticState,
  parseViewSnapshot,
  sanitizeLocalPenguins,
  sanitizeName,
  type InputEntry,
  type NetPenguinSpec,
  type NetRosterEntry,
  type RunMeta,
  type RunStaticState,
  type ViewSnapshot,
} from "./protocol";
import { generateRoomId, MAX_ROOM_USERS, openRoom, sanitizeRoomId } from "./room";

// ---------------------------------------------------------------------------
// Constants & public types
// ---------------------------------------------------------------------------

export const INTERPOLATION_DELAY_SECONDS = 0.12;
export const MAX_EXTRAPOLATION_SECONDS = 0.05;
export const DEFAULT_JOIN_TIMEOUT_MS = 30000;
export const HELLO_INTERVAL_MS = 1000;
export const LEADER_SYNC_INTERVAL_MS = 350;
export const LEADER_TIMEOUT_MS = 4000;
export const MEMBER_TIMEOUT_MS = 9000;
export const RESUME_RESTORE_DELAY_MS = 900;
export const READY_COUNTDOWN_MS = 5000;

const COUNTDOWN_BROADCAST_INTERVAL_MS = 450;
const COUNTDOWN_TICK_MS = 100;
const COUNTDOWN_MISSED_GRACE_MS = 1600;

const ACTIVE_SESSION_KEY = "icicle:peer-active-room";
const CLIENT_ID_KEY = "icicle:peer-client-id";
const SAVED_RUN_META_PREFIX = "icicle:peer-run-meta:";
const SAVED_RUN_STATE_PREFIX = "icicle:peer-run-state:";

export interface ActivePeerSession {
  roomId: string;
  clientId: string;
  joinedAt: number;
  resumeToken: string;
  label: string;
  penguins: NetPenguinSpec[];
}

export interface SavedPeerRun {
  meta: RunMeta;
  state: RunState;
}

export type PeerRejectReason = "room-full" | "in-progress" | "bad-hello" | "timeout" | "error";

export interface NetPeerLobby {
  role: "peer";
  roomId: string;
  selfPeerId: string;
  hostPeerId: string | null;
  leaderId: string | null;
  leaderEpoch: number;
  status: "connecting" | "connected" | "error";
  devices: NetRosterEntry[];
  totalPenguins: number;
  error: string | null;
  /** True while a run is active and this device is waiting in the lobby for it to end. */
  gameInProgress: boolean;
  selfReady: boolean;
  readyCount: number;
  requiredReady: number;
  countdownRemainingMs: number | null;
  countdownInitiatorId: string | null;
}

export interface PeerRunContext {
  state: RunState;
  meta: RunMeta;
  staticState: RunStaticState;
  localIds: number[];
  /** True when this device is currently the temporary simulation leader. */
  isLeader: boolean;
}

export interface PeerNetOptions {
  roomId?: string;
  label: string;
  penguins: NetPenguinSpec[];
  /** create = generate/own a room, join = open an existing room, resume = reload own session. */
  mode: "create" | "join" | "resume";
  clientId?: string;
  joinedAt?: number;
  resumeToken?: string;
  /** Locally persisted run for a page reload (used only if no peer answers). */
  savedRun?: SavedPeerRun | null;
  joinTimeoutMs?: number;
  onLobbyChange?: (lobby: NetPeerLobby) => void;
  onRejected?: (reason: PeerRejectReason, detail?: string) => void;
  /** First time this device enters a run (follower or restored local leader). */
  onRunEnter?: (ctx: PeerRunContext) => void;
  /** Already in a run and leadership changed (takeover or demotion). */
  onLeaderChanged?: (ctx: PeerRunContext) => void;
  /** Leader only: a participant device dropped; its penguins should be marked disconnected. */
  onPeerLeftDuringRun?: (clientId: string, penguinIds: number[]) => void;
  /** Leader only: a device reconnected with its resume token. */
  onPeerResumed?: (clientId: string, penguinIds: number[]) => void;
  onToLobby?: (roster: NetRosterEntry[]) => void;
  /** Fired on the countdown initiator after 5 s when the ready threshold held. */
  onCountdownComplete?: () => void;
  onConnectionIssue?: (status: "reconnecting" | "lost") => void;
}

export interface PeerRunPlayersRow {
  id: number;
  peerId: string;
  name: string;
  colorIndex: number;
}

export interface PeerNet {
  readonly roomId: string;
  readonly selfPeerId: string;
  readonly resumeToken: string;
  getLobby(): NetPeerLobby;
  getLocalIds(): number[];
  getRunPlayers(): PeerRunPlayersRow[];
  getRunMeta(): RunMeta | null;
  isLeader(): boolean;
  setLocalParty(label: string, penguins: NetPenguinSpec[]): void;
  /** Lobby ready/start vote. Ignored while this peer is in a run or waiting for one. */
  setReady(ready: boolean): void;
  /** Starter: publishes a new run driven by this peer (becomes leader epoch 1). */
  startRun(state: RunState): RunMeta;
  /** Leader: structural (phase/leg/layout) update to followers. */
  syncStructure(state: RunState, snapshot?: ViewSnapshot): void;
  /** Leader: 15 Hz binary view snapshot broadcast. */
  sendSnapshot(state: RunState, snapshot: ViewSnapshot): void;
  /** Leader: latest validated inputs from remote peers. */
  getRemoteInputs(): Record<number, PlayerInput>;
  /** Follower: own input packet to the current leader. */
  sendInputs(entries: InputEntry[]): void;
  /** Follower: interpolated view (same 120 ms delay / 50 ms extrapolation as before). */
  sampleState(nowMs: number): RunState | null;
  drainEvents(): SimEvent[];
  /** Any peer, after results: ask the room to return to the lobby. */
  requestLobby(): void;
  leave(): Promise<void>;
}

interface MemberRecord {
  clientId: string;
  peerId: string | null;
  label: string;
  penguins: NetPenguinSpec[];
  rev: number;
  joinedAt: number;
  resumeToken: string;
  connected: boolean;
  lastSeen: number;
  ready: boolean;
}

interface HelloMsg {
  t: "hello";
  clientId: string;
  label: string;
  penguins: NetPenguinSpec[];
  rev: number;
  joinedAt: number;
  resumeToken: string;
  runKey: string | null;
  ready: boolean;
  /** Set on a directed admission acknowledgement: the clientId being accepted. */
  ack?: string;
}

interface CountdownMsg {
  t: "countdown";
  active: boolean;
  initiator: string;
  remainingMs: number;
}

interface DenyMsg {
  t: "deny";
  reason: "room-full" | "in-progress" | "bad-hello";
}

interface PhaseMsg {
  t: "phase";
  kind: "run-start" | "update" | "to-lobby";
  meta?: RunMeta;
  static?: RunStaticState;
  snapshot?: ViewSnapshot;
  roster?: NetRosterEntry[];
}

interface SyncMsg {
  t: "sync";
  kind: "periodic" | "claim" | "response";
  meta: RunMeta;
  static?: RunStaticState;
  state: string;
}

interface StateRequestMsg {
  t: "state-request";
}

interface TimedSnapshotState {
  hostTime: number;
  recvMs: number;
  state: RunState;
}

interface BufferedSnapshot extends TimedSnapshotState {
  snap: ViewSnapshot;
}

// ---------------------------------------------------------------------------
// Storage helpers (sessionStorage per tab survives reload)
// ---------------------------------------------------------------------------

function readSessionRaw(key: string): string | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionRaw(key: string, value: string): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(key, value);
  } catch {
    // storage unavailable / full — in-memory state still works
  }
}

function removeSessionRaw(key: string): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function getStableClientId(): string {
  const saved = readSessionRaw(CLIENT_ID_KEY);
  if (saved && /^[a-zA-Z0-9_-]{6,64}$/.test(saved)) return saved;
  const id = `c${makeResumeToken()
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 18)}`;
  writeSessionRaw(CLIENT_ID_KEY, id);
  return id;
}

export function saveActivePeerSession(session: ActivePeerSession): void {
  try {
    writeSessionRaw(ACTIVE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function loadActivePeerSession(): ActivePeerSession | null {
  const raw = readSessionRaw(ACTIVE_SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (typeof parsed.roomId !== "string") return null;
    const roomId = sanitizeRoomId(parsed.roomId);
    if (!roomId) return null;
    const clientId =
      typeof parsed.clientId === "string" && parsed.clientId.length >= 6
        ? parsed.clientId
        : getStableClientId();
    const joinedAt = finiteNumber(parsed.joinedAt, Date.now());
    const resumeToken =
      typeof parsed.resumeToken === "string" && parsed.resumeToken.length > 0
        ? parsed.resumeToken
        : makeResumeToken();
    const label = sanitizeName(parsed.label, "Penguin");
    const penguins = sanitizeLocalPenguins(parsed.penguins, label);
    return { roomId, clientId, joinedAt, resumeToken, label, penguins };
  } catch {
    return null;
  }
}

export function clearActivePeerSession(): void {
  removeSessionRaw(ACTIVE_SESSION_KEY);
}

function saveRunForResume(roomId: string, meta: RunMeta, state: RunState): void {
  try {
    writeSessionRaw(`${SAVED_RUN_META_PREFIX}${roomId}`, JSON.stringify(meta));
    writeSessionRaw(`${SAVED_RUN_STATE_PREFIX}${roomId}`, encodeRunState(state));
  } catch {
    // ignore quota/private mode errors
  }
}

export function loadSavedPeerRun(roomId: string): SavedPeerRun | null {
  const metaRaw = readSessionRaw(`${SAVED_RUN_META_PREFIX}${roomId}`);
  const stateRaw = readSessionRaw(`${SAVED_RUN_STATE_PREFIX}${roomId}`);
  if (!metaRaw || !stateRaw) return null;
  try {
    const meta = parseRunMeta(JSON.parse(metaRaw));
    const state = decodeRunState(stateRaw);
    if (!meta || !state) return null;
    return { meta, state };
  } catch {
    return null;
  }
}

export function clearSavedPeerRun(roomId: string): void {
  removeSessionRaw(`${SAVED_RUN_META_PREFIX}${roomId}`);
  removeSessionRaw(`${SAVED_RUN_STATE_PREFIX}${roomId}`);
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested without WebRTC)
// ---------------------------------------------------------------------------

export interface PeerLobbyMember {
  clientId: string;
  label: string;
  penguins: NetPenguinSpec[];
  joinedAt: number;
  connected: boolean;
  ready?: boolean;
}

/**
 * At least half of all players/penguins in the lobby must be ready: ceil(players / 2).
 * A device's Start/Ready button marks all of its local penguins ready, so e.g. 3 local
 * players + 3 remote phone players = 6 players -> 3 checkmarks needed.
 */
export function requiredReadyCount(playerCount: number): number {
  const count = Number.isFinite(playerCount) ? Math.max(0, Math.trunc(playerCount)) : 0;
  if (count <= 1) return 1;
  return Math.ceil(count / 2);
}

/** Number of individual players/penguins ready across the admitted devices. */
export function readyPlayerCount(members: readonly PeerLobbyMember[]): number {
  let ready = 0;
  for (const member of members) {
    if (member.ready === true) ready += member.penguins.length;
  }
  return ready;
}

/** Total individual players/penguins across the admitted devices. */
export function totalPlayerCount(members: readonly PeerLobbyMember[]): number {
  let total = 0;
  for (const member of members) total += member.penguins.length;
  return total;
}

/** Sorts connected members deterministically and applies the 6-device / 6-penguin cap. */
export function admitLobbyMembers(members: readonly PeerLobbyMember[]): PeerLobbyMember[] {
  const sorted = [...members]
    .filter((member) => member.connected)
    .sort((a, b) => a.joinedAt - b.joinedAt || a.clientId.localeCompare(b.clientId));
  const admitted: PeerLobbyMember[] = [];
  let penguins = 0;
  for (const member of sorted) {
    if (admitted.length >= MAX_ROOM_USERS) continue;
    if (penguins + member.penguins.length > 6) continue;
    admitted.push(member);
    penguins += member.penguins.length;
  }
  return admitted;
}

export function buildLobbyRoster(
  members: readonly PeerLobbyMember[],
  leaderId: string | null = null,
): NetRosterEntry[] {
  let nextId = 1;
  return admitLobbyMembers(members).map((member) => ({
    peerId: member.clientId,
    label: member.label,
    isHost: leaderId !== null && member.clientId === leaderId,
    connected: member.connected,
    ready: member.ready === true,
    penguins: member.penguins.map((penguin) => ({
      name: penguin.name,
      colorIndex: penguin.colorIndex,
      penguinId: nextId++,
      ready: member.ready === true,
    })),
  }));
}

export function collectPeerRunPlayers(members: readonly PeerLobbyMember[]): PeerRunPlayersRow[] {
  const roster = buildLobbyRoster(members);
  const players: PeerRunPlayersRow[] = [];
  let nextId = 1;
  for (const device of roster) {
    for (const penguin of device.penguins) {
      if (nextId > 6) break;
      players.push({
        id: nextId,
        peerId: device.peerId,
        name: penguin.name,
        colorIndex: penguin.colorIndex,
      });
      nextId += 1;
    }
  }
  return players;
}

export function derivePeerLocalIds(
  party: readonly { id: number; peerId: string }[],
  selfId: string,
): number[] {
  const ids: number[] = [];
  for (const member of party) {
    if (member.peerId !== selfId) continue;
    if (!Number.isFinite(member.id)) continue;
    const id = Math.trunc(member.id);
    if (id >= 1 && id <= 6 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function sanitizePeerInputs(
  entries: readonly InputEntry[],
  ownedIds: readonly number[],
): Record<number, PlayerInput> {
  const owned = new Set(ownedIds);
  const out: Record<number, PlayerInput> = {};
  for (const entry of entries) {
    if (!entry || !owned.has(entry.id)) continue;
    const seq = Number.isFinite(entry.seq)
      ? Math.max(0, Math.min(65535, Math.trunc(entry.seq)))
      : 0;
    const moveX = Number.isFinite(entry.moveX) ? Math.max(-1, Math.min(1, entry.moveX)) : 0;
    const moveY = Number.isFinite(entry.moveY) ? Math.max(-1, Math.min(1, entry.moveY)) : 0;
    out[entry.id] = { seq, moveX, moveY, interact: entry.interact === true };
  }
  return out;
}

export function samplePeerSnapshotStates(
  samples: readonly TimedSnapshotState[],
  nowMs: number,
): RunState | null {
  if (samples.length === 0) return null;
  if (samples.length === 1) return samples[0]!.state;
  const sorted = [...samples].sort((a, b) => a.hostTime - b.hostTime);
  const oldest = sorted[0]!;
  const latest = sorted[sorted.length - 1]!;
  const now = Number.isFinite(nowMs) ? nowMs : latest.recvMs;
  const elapsed = Math.max(0, (now - latest.recvMs) / 1000);
  const rawTarget = latest.hostTime + elapsed - INTERPOLATION_DELAY_SECONDS;
  const target = Math.min(latest.hostTime + MAX_EXTRAPOLATION_SECONDS, rawTarget);
  if (target <= oldest.hostTime) return oldest.state;
  if (target >= latest.hostTime) return latest.state;
  let a = oldest;
  let b = latest;
  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]!;
    if (current.hostTime >= target) {
      a = sorted[i - 1]!;
      b = current;
      break;
    }
  }
  const span = b.hostTime - a.hostTime;
  if (!(span > 0)) return b.state;
  const alpha = Math.max(0, Math.min(1, (target - a.hostTime) / span));
  return interpolateState(a.state, b.state, alpha);
}

/**
 * Leadership comparison for the same run: higher epoch wins; within one epoch
 * the lexicographically smaller client id is the deterministic tie-breaker.
 */
export function compareRunLeadership(
  incoming: { epoch: number; leaderId: string },
  current: { epoch: number; leaderId: string } | null,
): "newer" | "same" | "older" {
  if (!current) return "newer";
  if (incoming.epoch !== current.epoch) return incoming.epoch > current.epoch ? "newer" : "older";
  if (incoming.leaderId === current.leaderId) return "same";
  return incoming.leaderId < current.leaderId ? "newer" : "older";
}

function localNow(): number {
  try {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now();
    }
  } catch {
    // fall through
  }
  return Date.now();
}

function parseHelloMsg(raw: unknown): HelloMsg | null {
  if (!isRecord(raw) || raw.t !== "hello") return null;
  if (typeof raw.clientId !== "string" || raw.clientId.length < 3 || raw.clientId.length > 64) {
    return null;
  }
  if (typeof raw.resumeToken !== "string" || raw.resumeToken.length === 0) return null;
  if (!Array.isArray(raw.penguins)) return null;
  const penguins: NetPenguinSpec[] = [];
  for (const entry of raw.penguins) {
    if (!isRecord(entry)) continue;
    penguins.push({
      name: sanitizeName(entry.name, `Penguin ${penguins.length + 1}`),
      colorIndex: finiteNumber(entry.colorIndex, penguins.length),
    });
  }
  if (penguins.length === 0 || penguins.length > 6) return null;
  return {
    t: "hello",
    clientId: raw.clientId,
    label: sanitizeName(raw.label, "Penguin"),
    penguins: sanitizeLocalPenguins(penguins, sanitizeName(raw.label, "Penguin")),
    rev: Math.max(0, Math.trunc(finiteNumber(raw.rev, 0))),
    joinedAt: finiteNumber(raw.joinedAt, Date.now()),
    resumeToken: raw.resumeToken.slice(0, 128),
    runKey: typeof raw.runKey === "string" && raw.runKey.length > 0 ? raw.runKey : null,
    ready: raw.ready === true,
    ...(typeof raw.ack === "string" && raw.ack.length > 0 ? { ack: raw.ack } : {}),
  };
}

// ---------------------------------------------------------------------------
// createPeerNet
// ---------------------------------------------------------------------------

export async function createPeerNet(opts: PeerNetOptions): Promise<PeerNet> {
  const initialLabel = sanitizeName(opts.label, "Penguin");
  const initialPenguins = sanitizeLocalPenguins(opts.penguins, initialLabel);
  const requestedRoomId =
    opts.mode === "create"
      ? (sanitizeRoomId(opts.roomId ?? "") ?? generateRoomId())
      : (sanitizeRoomId(opts.roomId ?? "") ?? (opts.mode === "join" ? "" : generateRoomId()));
  if (!requestedRoomId) throw new Error("Invalid room code");

  const selfId =
    typeof opts.clientId === "string" && opts.clientId.length >= 3
      ? opts.clientId
      : getStableClientId();
  const joinedAt = finiteNumber(opts.joinedAt, Date.now());
  let resumeToken =
    typeof opts.resumeToken === "string" && opts.resumeToken.length > 0
      ? opts.resumeToken.slice(0, 128)
      : makeResumeToken();
  let localLabel = initialLabel;
  let localPenguins = initialPenguins;
  let localRev = 1;
  let localReady = false;

  let opened: Awaited<ReturnType<typeof openRoom>>;
  try {
    opened = await openRoom(requestedRoomId, false);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    try {
      opts.onRejected?.("error", detail);
    } catch {
      // ignore
    }
    throw err;
  }
  const { room, self } = opened;
  const selfPeerIdRaw = self.peerId;
  const effectiveRoomId = self.roomId || requestedRoomId;

  let left = false;
  let leavePromise: Promise<void> | null = null;
  let rejected = false;
  let accepted = opts.mode !== "join";
  let admittedByPeers = false;
  let lobbyStatus: NetPeerLobby["status"] = accepted ? "connected" : "connecting";
  let lobbyError: string | null = null;

  // Roster / presence.
  const members = new Map<string, MemberRecord>();
  const peerToClient = new Map<string, string>();
  const firstHelloFromPeer = new Set<string>();
  members.set(selfId, {
    clientId: selfId,
    peerId: selfPeerIdRaw,
    label: localLabel,
    penguins: localPenguins,
    rev: localRev,
    joinedAt,
    resumeToken,
    connected: true,
    lastSeen: Date.now(),
    ready: false,
  });
  peerToClient.set(selfPeerIdRaw, selfId);

  // Run state: replicated full state + follower interpolation buffer.
  let currentMeta: RunMeta | null = null;
  let currentStatic: RunStaticState | null = null;
  let latestFull: { state: RunState; meta: RunMeta; staticState: RunStaticState } | null = null;
  let authoritativeState: RunState | null = null;
  let selfIsLeader = false;
  let leaderPeerId: string | null = null;
  let lastLeaderMsgAt = 0;
  let sessionEngaged = false;
  let localIds: number[] = [];
  /** Non-null while this peer is a lobby watcher during someone else's active run. */
  let waitingRunKey: string | null = null;
  const waitingParticipants = new Set<string>();
  let countdownInitiator: string | null = null;
  let countdownEndsAt = 0;
  let countdownTickTimer: ReturnType<typeof setInterval> | null = null;
  let lastCountdownBroadcastAt = 0;
  let countdownHoldUntil = 0;

  let buffer: BufferedSnapshot[] = [];
  let latestApplied: RunState | null = null;
  let runActive = false;
  let awaitingStructuralSnapshot = false;
  let pendingEvents: SimEvent[] = [];
  let seenEventIds = new Set<number>();

  let remoteInputs: Record<number, PlayerInput> = {};

  let helloInterval: ReturnType<typeof setInterval> | null = null;
  let leaderSyncInterval: ReturnType<typeof setInterval> | null = null;
  let electionTimer: ReturnType<typeof setTimeout> | null = null;
  let joinTimer: ReturnType<typeof setTimeout> | null = null;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingSavedRun: SavedPeerRun | null =
    opts.mode === "resume" ? (opts.savedRun ?? null) : null;
  let sawPeerLobbyHello = false;
  let lastSavedAt = 0;
  let lastStateRequestAt = 0;

  // ------------------------------------------------------------ action setup
  const helloAction = room.makeAction<HelloMsg>("hello");
  const denyAction = room.makeAction<DenyMsg>("deny");
  const phaseAction = room.makeAction<PhaseMsg>("phase");
  const syncAction = room.makeAction<SyncMsg>("sync");
  const stateRequestAction = room.makeAction<StateRequestMsg>("state-request");
  const countdownAction = room.makeAction<CountdownMsg>("countdown");
  const snapshotAction = room.makeAction<Uint8Array>("snapshot");
  const inputAction = room.makeAction<Uint8Array>("input");

  function safeSend<T>(action: MessageAction<T>, data: T, target?: string): void {
    if (left) return;
    try {
      const promise = target !== undefined ? action.send(data, { target }) : action.send(data);
      if (promise && typeof promise.catch === "function") void promise.catch(() => {});
    } catch {
      // ignore
    }
  }

  // --------------------------------------------------------------- persistence
  function currentActiveSession(): ActivePeerSession {
    return {
      roomId: effectiveRoomId,
      clientId: selfId,
      joinedAt,
      resumeToken,
      label: localLabel,
      penguins: localPenguins.map((p) => ({ ...p })),
    };
  }

  function persistActiveSession(): void {
    if (!accepted || rejected || left) return;
    saveActivePeerSession(currentActiveSession());
  }

  function persistRunNow(force = false): void {
    const full = latestFull;
    if (!full || rejected || left) return;
    const now = Date.now();
    if (!force && now - lastSavedAt < 500) return;
    lastSavedAt = now;
    saveRunForResume(effectiveRoomId, full.meta, full.state);
  }

  function schedulePersistRun(): void {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      persistRunNow(true);
    }, 250);
  }

  // ------------------------------------------------------------ roster/helpers
  function activeMembers(): PeerLobbyMember[] {
    const out: PeerLobbyMember[] = [];
    for (const member of members.values()) {
      out.push({
        clientId: member.clientId,
        label: member.label,
        penguins: member.penguins,
        joinedAt: member.joinedAt,
        connected: member.connected && !left,
        ready: member.ready === true,
      });
    }
    return out;
  }

  function buildRosterView(): NetRosterEntry[] {
    if (currentMeta) {
      const party = currentStatic?.party ?? latestFull?.staticState.party ?? [];
      const byClient = new Map<string, NetRosterEntry>();
      for (const p of party) {
        const clientId = p.peerId || "unknown";
        let entry = byClient.get(clientId);
        if (!entry) {
          const member = members.get(clientId);
          entry = {
            peerId: clientId,
            label: member?.label ?? clientId,
            isHost: clientId === currentMeta.leaderId,
            connected: member ? member.connected && !left : false,
            penguins: [],
          };
          byClient.set(clientId, entry);
        }
        entry.penguins.push({
          name: p.name,
          colorIndex: p.colorIndex,
          penguinId: p.id,
        });
      }
      const list = [...byClient.values()];
      list.sort((a, b) => {
        const ma = members.get(a.peerId);
        const mb = members.get(b.peerId);
        const ja = ma?.joinedAt ?? 0;
        const jb = mb?.joinedAt ?? 0;
        return ja - jb || a.peerId.localeCompare(b.peerId);
      });
      return list;
    }
    return buildLobbyRoster(activeMembers(), null);
  }

  function totalRosterPenguins(roster = buildRosterView()): number {
    let total = 0;
    for (const entry of roster) total += entry.penguins.length;
    return total;
  }

  function refreshLocalIds(): void {
    if (currentStatic) {
      const ids = derivePeerLocalIds(currentStatic.party, selfId);
      if (ids.length > 0 || currentMeta?.assignments[selfId]?.length === 0) localIds = ids;
      if (ids.length > 0) {
        localIds = ids;
        return;
      }
    }
    if (currentMeta) {
      const ids = currentMeta.assignments[selfId];
      if (Array.isArray(ids)) {
        localIds = ids.filter((id) => Number.isFinite(id));
        return;
      }
      const derived: number[] = [];
      for (const [idKey, clientId] of Object.entries(currentMeta.penguinPeer)) {
        if (clientId === selfId) derived.push(Number(idKey));
      }
      if (derived.length > 0) {
        localIds = derived.sort((a, b) => a - b);
        return;
      }
    }
    localIds = [];
  }

  function admittedLobbyMembers(): PeerLobbyMember[] {
    return admitLobbyMembers(activeMembers());
  }

  function getLobby(): NetPeerLobby {
    const devices = buildRosterView();
    const admitted = admittedLobbyMembers();
    const readyCount = readyPlayerCount(admitted);
    const requiredReady = requiredReadyCount(totalPlayerCount(admitted));
    const countdownActive = countdownInitiator !== null && countdownEndsAt > Date.now();
    return {
      role: "peer",
      roomId: effectiveRoomId,
      selfPeerId: selfId,
      hostPeerId: currentMeta?.leaderId ?? null,
      leaderId: currentMeta?.leaderId ?? null,
      leaderEpoch: currentMeta?.epoch ?? 0,
      status: lobbyStatus,
      devices,
      totalPenguins: totalRosterPenguins(devices),
      error: lobbyError,
      gameInProgress: currentMeta !== null || waitingRunKey !== null,
      selfReady: localReady && currentMeta === null && waitingRunKey === null,
      readyCount,
      requiredReady,
      countdownRemainingMs: countdownActive ? Math.max(0, countdownEndsAt - Date.now()) : null,
      countdownInitiatorId: countdownActive ? countdownInitiator : null,
    };
  }

  function emitLobby(): void {
    if (left) return;
    try {
      opts.onLobbyChange?.(getLobby());
    } catch {
      // ignore UI callback errors
    }
  }

  function currentHello(ack?: string): HelloMsg {
    return {
      t: "hello",
      clientId: selfId,
      label: localLabel,
      penguins: localPenguins.map((p) => ({ ...p })),
      rev: localRev,
      joinedAt,
      resumeToken,
      runKey: currentMeta?.runKey ?? null,
      ready: localReady,
      ...(ack ? { ack } : {}),
    };
  }

  function broadcastHello(): void {
    if (left) return;
    safeSend(helloAction, currentHello());
  }

  function sendHelloTo(peerId: string, ackFor?: string): void {
    if (left) return;
    safeSend(helloAction, currentHello(ackFor), peerId);
  }

  function sendDeny(peerId: string, reason: DenyMsg["reason"]): void {
    if (left) return;
    const msg: DenyMsg = { t: "deny", reason };
    safeSend(denyAction, msg, peerId);
  }

  function sendPhaseTo(peerId: string | undefined, msg: PhaseMsg): void {
    if (left) return;
    if (peerId) safeSend(phaseAction, msg, peerId);
    else safeSend(phaseAction, msg);
  }

  function sendSyncTo(peerId: string | undefined, msg: SyncMsg): void {
    if (left) return;
    if (peerId) safeSend(syncAction, msg, peerId);
    else safeSend(syncAction, msg);
  }

  function sendSnapshotBytes(snapshot: ViewSnapshot, targetPeerId?: string): void {
    try {
      const bytes = encodeSnapshot(snapshot);
      safeSend(snapshotAction, bytes, targetPeerId);
    } catch {
      // ignore codec errors
    }
  }

  // ------------------------------------------------------- ready/start countdown
  function stopCountdownTimer(): void {
    if (countdownTickTimer !== null) {
      clearInterval(countdownTickTimer);
      countdownTickTimer = null;
    }
  }

  function sendCountdown(active: boolean, remainingMs: number, initiatorId = selfId): void {
    if (left) return;
    const msg: CountdownMsg = {
      t: "countdown",
      active,
      initiator: initiatorId,
      remainingMs: Math.max(0, Math.round(remainingMs)),
    };
    safeSend(countdownAction, msg);
  }

  function clearCountdown(broadcast: boolean): void {
    const oldInitiator = countdownInitiator;
    if (oldInitiator === null) {
      stopCountdownTimer();
      return;
    }
    countdownInitiator = null;
    countdownEndsAt = 0;
    stopCountdownTimer();
    if (broadcast && oldInitiator === selfId) sendCountdown(false, 0, selfId);
    emitLobby();
  }

  function countdownThresholdMet(admitted: PeerLobbyMember[]): boolean {
    const totalPlayers = totalPlayerCount(admitted);
    return totalPlayers >= 1 && readyPlayerCount(admitted) >= requiredReadyCount(totalPlayers);
  }

  function ensureCountdownTimer(): void {
    if (countdownTickTimer !== null) return;
    countdownTickTimer = setInterval(() => {
      if (left || rejected || countdownInitiator === null) {
        stopCountdownTimer();
        return;
      }
      const now = Date.now();
      const remaining = countdownEndsAt - now;
      if (remaining <= 0) {
        if (countdownInitiator === selfId) {
          const admitted = admittedLobbyMembers();
          const selfMember = members.get(selfId);
          const stillValid =
            currentMeta === null &&
            waitingRunKey === null &&
            selfMember?.ready === true &&
            countdownThresholdMet(admitted);
          if (!stillValid) {
            clearCountdown(true);
            return;
          }
          countdownInitiator = null;
          countdownEndsAt = 0;
          stopCountdownTimer();
          countdownHoldUntil = Date.now() + 1200;
          emitLobby();
          try {
            opts.onCountdownComplete?.();
          } catch {
            // ignore callback errors
          }
          return;
        }
        if (remaining <= -COUNTDOWN_MISSED_GRACE_MS) {
          // The initiator disappeared or failed to start; recompute from the roster.
          clearCountdown(false);
          updateReadyCountdown();
          return;
        }
        emitLobby();
        return;
      }
      if (countdownInitiator === selfId) {
        if (now - lastCountdownBroadcastAt >= COUNTDOWN_BROADCAST_INTERVAL_MS) {
          lastCountdownBroadcastAt = now;
          sendCountdown(true, remaining, selfId);
        }
      }
      emitLobby();
    }, COUNTDOWN_TICK_MS);
  }

  function updateReadyCountdown(): void {
    if (left || rejected) return;
    if (currentMeta !== null || waitingRunKey !== null) {
      if (countdownInitiator !== null) clearCountdown(true);
      return;
    }
    const admitted = admittedLobbyMembers();
    const readyMembers = admitted.filter((member) => member.ready === true);
    if (!countdownThresholdMet(admitted)) {
      if (countdownInitiator !== null) clearCountdown(true);
      return;
    }
    if (countdownInitiator !== null) {
      const initiatorMember = members.get(countdownInitiator);
      if (initiatorMember && initiatorMember.connected && initiatorMember.ready) {
        return;
      }
      clearCountdown(countdownInitiator === selfId);
    }
    if (Date.now() < countdownHoldUntil) return;
    // Deterministic initiator: earliest-joined ready device in roster order.
    const initiator = readyMembers[0];
    if (!initiator || initiator.clientId !== selfId) return;
    countdownInitiator = selfId;
    countdownEndsAt = Date.now() + READY_COUNTDOWN_MS;
    lastCountdownBroadcastAt = Date.now();
    sendCountdown(true, READY_COUNTDOWN_MS, selfId);
    ensureCountdownTimer();
    emitLobby();
  }

  function resetReadyState(): void {
    localReady = false;
    countdownHoldUntil = 0;
    if (countdownInitiator !== null) clearCountdown(countdownInitiator === selfId);
    for (const member of members.values()) member.ready = false;
    const selfRecord = members.get(selfId);
    if (selfRecord) selfRecord.ready = false;
  }

  function setReady(ready: boolean): void {
    if (left || rejected || currentMeta !== null || waitingRunKey !== null) return;
    const next = ready === true;
    if (localReady === next) return;
    localReady = next;
    const selfRecord = members.get(selfId);
    if (selfRecord) {
      selfRecord.ready = next;
      selfRecord.lastSeen = Date.now();
    }
    broadcastHello();
    updateReadyCountdown();
    emitLobby();
  }

  function handleCountdownMsg(raw: unknown): void {
    if (left || rejected) return;
    if (!isRecord(raw) || raw.t !== "countdown") return;
    const initiator = typeof raw.initiator === "string" ? raw.initiator : "";
    if (!initiator) return;
    if (raw.active !== true) {
      if (countdownInitiator === initiator) clearCountdown(false);
      return;
    }
    if (currentMeta !== null || waitingRunKey !== null) return;
    const admitted = admittedLobbyMembers();
    const readyMembers = admitted.filter((member) => member.ready === true);
    if (!countdownThresholdMet(admitted)) return;
    const initiatorMember = members.get(initiator);
    if (!initiatorMember || !initiatorMember.connected || !initiatorMember.ready) return;
    if (readyMembers[0]?.clientId !== initiator) return;
    const remaining = Math.max(
      0,
      Math.min(READY_COUNTDOWN_MS, finiteNumber(raw.remainingMs, READY_COUNTDOWN_MS)),
    );
    countdownInitiator = initiator;
    countdownEndsAt = Date.now() + remaining;
    ensureCountdownTimer();
    emitLobby();
  }

  function clearRunBuffers(): void {
    buffer = [];
    latestApplied = null;
    runActive = false;
    awaitingStructuralSnapshot = false;
    pendingEvents = [];
    seenEventIds = new Set<number>();
    remoteInputs = {};
  }

  function resetRunState(): void {
    currentMeta = null;
    currentStatic = null;
    latestFull = null;
    authoritativeState = null;
    selfIsLeader = false;
    leaderPeerId = null;
    lastLeaderMsgAt = 0;
    sessionEngaged = false;
    localIds = [];
    clearRunBuffers();
    if (leaderSyncInterval !== null) {
      clearInterval(leaderSyncInterval);
      leaderSyncInterval = null;
    }
    if (electionTimer !== null) {
      clearTimeout(electionTimer);
      electionTimer = null;
    }
  }

  function stopLeaderSync(): void {
    if (leaderSyncInterval !== null) {
      clearInterval(leaderSyncInterval);
      leaderSyncInterval = null;
    }
  }

  function startLeaderSync(): void {
    stopLeaderSync();
    leaderSyncInterval = setInterval(() => {
      if (left || !selfIsLeader || !currentMeta || !authoritativeState) return;
      broadcastFullSync("periodic");
      persistRunNow();
    }, LEADER_SYNC_INTERVAL_MS);
  }

  function broadcastFullSync(kind: SyncMsg["kind"], targetPeerId?: string): void {
    if (!selfIsLeader || !currentMeta || !authoritativeState) return;
    const staticState =
      currentStatic ??
      buildStaticState(authoritativeState, currentMeta.runId, currentMeta.penguinPeer);
    const meta: RunMeta = {
      ...currentMeta,
      leaderId: selfId,
    };
    currentMeta = meta;
    latestFull = { state: authoritativeState, meta, staticState };
    let stateText = "";
    try {
      stateText = encodeRunState(authoritativeState);
    } catch {
      return;
    }
    sendSyncTo(targetPeerId, {
      t: "sync",
      kind,
      meta,
      static: staticState,
      state: stateText,
    });
    schedulePersistRun();
  }

  function markLeaderActivity(): void {
    lastLeaderMsgAt = Date.now();
  }

  function rememberLeaderPeer(senderPeerId: string, leaderId: string): void {
    leaderPeerId = senderPeerId;
    const existing = peerToClient.get(senderPeerId);
    if (!existing) {
      peerToClient.set(senderPeerId, leaderId);
      const member = members.get(leaderId);
      if (member) member.peerId = senderPeerId;
    }
  }

  function resolvePeerId(clientId: string): string | null {
    const member = members.get(clientId);
    if (member?.peerId && member.connected) return member.peerId;
    return null;
  }

  function runParticipantIds(clientId: string): number[] {
    if (!currentMeta) return [];
    const ids = currentMeta.assignments[clientId];
    if (Array.isArray(ids) && ids.length > 0) return [...ids];
    const out: number[] = [];
    for (const [idKey, owner] of Object.entries(currentMeta.penguinPeer)) {
      if (owner === clientId) out.push(Number(idKey));
    }
    return out.sort((a, b) => a - b);
  }

  function metaHasParticipant(meta: RunMeta, clientId: string): boolean {
    const ids = meta.assignments[clientId];
    if (Array.isArray(ids) && ids.length > 0) return true;
    for (const owner of Object.values(meta.penguinPeer)) {
      if (owner === clientId) return true;
    }
    return typeof meta.tokens[clientId] === "string" && meta.tokens[clientId]!.length > 0;
  }

  function isResumeParticipant(hello: HelloMsg): boolean {
    if (!currentMeta) return false;
    if (runParticipantIds(hello.clientId).length > 0) {
      const knownToken = currentMeta.tokens[hello.clientId];
      if (!knownToken || knownToken === hello.resumeToken) return true;
    }
    for (const [clientId, token] of Object.entries(currentMeta.tokens)) {
      if (token && token === hello.resumeToken && runParticipantIds(clientId).length > 0) {
        return true;
      }
    }
    return false;
  }

  // ---------------------------------------------------------- local party edit
  function setLocalParty(label: string, penguins: NetPenguinSpec[]): void {
    if (left || rejected || currentMeta) return;
    try {
      const nextLabel = sanitizeName(label, localLabel);
      const specs = sanitizeLocalPenguins(penguins, nextLabel);
      let othersTotal = 0;
      for (const member of members.values()) {
        if (member.clientId === selfId) continue;
        if (member.connected) othersTotal += member.penguins.length;
      }
      const allowed = Math.max(1, Math.min(6, 6 - othersTotal));
      const trimmed = specs.slice(0, allowed);
      const finalSpecs = trimmed.length > 0 ? trimmed : [specs[0]!];
      localLabel = nextLabel;
      localPenguins = finalSpecs;
      localRev += 1;
      const selfRecord = members.get(selfId);
      if (selfRecord) {
        selfRecord.label = localLabel;
        selfRecord.penguins = localPenguins;
        selfRecord.rev = localRev;
        selfRecord.lastSeen = Date.now();
      }
      persistActiveSession();
      broadcastHello();
      emitLobby();
    } catch {
      // ignore malformed party
    }
  }

  // ------------------------------------------------------------- run control
  function getRunPlayers(): PeerRunPlayersRow[] {
    return collectPeerRunPlayers(activeMembers());
  }

  function getLocalIds(): number[] {
    refreshLocalIds();
    return [...localIds];
  }

  function startRun(state: RunState): RunMeta {
    if (left || rejected) throw new Error("Room closed");
    // Starting from the results screen replaces the finished run.
    stopLeaderSync();
    cancelElection();
    clearRunBuffers();
    pendingSavedRun = null;
    cancelResumeTimer();
    waitingRunKey = null;
    waitingParticipants.clear();
    resetReadyState();
    const startedAt = Date.now();
    const runKey = `${startedAt}-${selfId}`;
    const players = collectPeerRunPlayers(activeMembers());
    const assignments: Record<string, number[]> = {};
    const penguinPeer: Record<number, string> = {};
    const tokens: Record<string, string> = {};
    for (const player of players) {
      if (!assignments[player.peerId]) assignments[player.peerId] = [];
      assignments[player.peerId]!.push(player.id);
      penguinPeer[player.id] = player.peerId;
      const member = members.get(player.peerId);
      if (member) tokens[player.peerId] = member.resumeToken;
    }
    const meta: RunMeta = {
      runKey,
      runId: startedAt,
      seed: state.seed,
      startedAt,
      leaderId: selfId,
      epoch: 1,
      assignments,
      penguinPeer,
      tokens,
    };
    currentMeta = meta;
    currentStatic = buildStaticState(state, meta.runId, meta.penguinPeer);
    latestFull = { state, meta, staticState: currentStatic };
    authoritativeState = state;
    selfIsLeader = true;
    leaderPeerId = selfPeerIdRaw;
    sessionEngaged = true;
    localIds = getLocalIds();
    cancelElection();
    startLeaderSync();
    const snapshot = buildViewSnapshot(state, []);
    const roster = buildRosterView();
    sendPhaseTo(undefined, {
      t: "phase",
      kind: "run-start",
      meta,
      static: currentStatic,
      snapshot,
      roster,
    });
    broadcastFullSync("claim");
    persistActiveSession();
    lastSavedAt = 0;
    persistRunNow(true);
    lobbyStatus = "connected";
    broadcastHello();
    emitLobby();
    return meta;
  }

  function syncStructure(state: RunState, snapshot?: ViewSnapshot): void {
    if (left || !selfIsLeader || !currentMeta) return;
    try {
      authoritativeState = state;
      currentStatic = buildStaticState(state, currentMeta.runId, currentMeta.penguinPeer);
      const meta: RunMeta = { ...currentMeta, leaderId: selfId };
      currentMeta = meta;
      latestFull = { state, meta, staticState: currentStatic };
      const msg: PhaseMsg = {
        t: "phase",
        kind: "update",
        meta,
        static: currentStatic,
        roster: buildRosterView(),
      };
      if (snapshot) msg.snapshot = snapshot;
      sendPhaseTo(undefined, msg);
      // Structural changes are a great moment to refresh the failover copy.
      broadcastFullSync("periodic");
    } catch {
      // ignore malformed state
    }
  }

  function sendSnapshot(state: RunState, snapshot: ViewSnapshot): void {
    if (left || !selfIsLeader) return;
    authoritativeState = state;
    sendSnapshotBytes(snapshot);
  }

  // ------------------------------------------------------ follower interpolation
  function queueEvents(events: readonly SimEvent[]): void {
    if (!Array.isArray(events)) return;
    for (const raw of events) {
      if (!isRecord(raw)) continue;
      if (typeof raw.id !== "number" || !Number.isFinite(raw.id)) continue;
      const id = Math.trunc(raw.id);
      if (seenEventIds.has(id)) continue;
      seenEventIds.add(id);
      if (seenEventIds.size > 4096) {
        const first = seenEventIds.values().next().value;
        if (first !== undefined) seenEventIds.delete(first);
      }
      if (typeof raw.type !== "string") continue;
      const event: SimEvent = {
        id,
        type: raw.type as SimEvent["type"],
        x: finiteNumber(raw.x, 0),
        y: finiteNumber(raw.y, 0),
      };
      if (typeof raw.a === "number" && Number.isFinite(raw.a)) event.a = raw.a;
      if (typeof raw.b === "number" && Number.isFinite(raw.b)) event.b = raw.b;
      pendingEvents.push(event);
    }
  }

  function applyFollowerSnapshot(snap: ViewSnapshot, recvMs: number): void {
    if (!currentStatic || !currentMeta) return;
    try {
      if (awaitingStructuralSnapshot) {
        buffer = [];
        awaitingStructuralSnapshot = false;
      }
      const state = applyStaticAndSnapshot(latestApplied, currentStatic, snap);
      const entry: BufferedSnapshot = {
        hostTime: snap.time,
        recvMs,
        state,
        snap,
      };
      if (buffer.length > 0 && buffer[buffer.length - 1]!.hostTime === snap.time) {
        buffer[buffer.length - 1] = entry;
      } else {
        buffer.push(entry);
        if (buffer.length > 1 && buffer[buffer.length - 2]!.hostTime > entry.hostTime) {
          buffer.sort((a, b) => a.hostTime - b.hostTime);
        }
      }
      const newestTime = buffer[buffer.length - 1]!.hostTime;
      if (buffer.length > 1 && buffer[0]!.hostTime < newestTime - 2) {
        buffer = buffer.filter((sample) => sample.hostTime >= newestTime - 2);
      }
      if (buffer.length > 90) buffer = buffer.slice(-90);
      latestApplied = buffer[buffer.length - 1]?.state ?? state;
      queueEvents(snap.events);
      if (!runActive) {
        runActive = true;
        if (!sessionEngaged) enteredRun(latestApplied ?? state, false);
      }
    } catch {
      // never throw from a snapshot handler
    }
  }

  function seedFollowerViewFromFull(
    state: RunState,
    _meta: RunMeta,
    _staticState: RunStaticState,
    recvMs = localNow(),
  ): void {
    buffer = [];
    latestApplied = null;
    awaitingStructuralSnapshot = false;
    const snap = buildViewSnapshot(state, []);
    applyFollowerSnapshot(snap, recvMs);
  }

  function enteredRun(state: RunState, isLeaderRestore: boolean): void {
    if (!currentMeta || !currentStatic) return;
    sessionEngaged = true;
    refreshLocalIds();
    if (isLeaderRestore || currentMeta.leaderId === selfId) {
      selfIsLeader = true;
      authoritativeState = state;
      latestFull = { state, meta: currentMeta, staticState: currentStatic };
      startLeaderSync();
    } else {
      selfIsLeader = false;
    }
    emitLobby();
    try {
      opts.onRunEnter?.({
        state,
        meta: currentMeta,
        staticState: currentStatic,
        localIds: [...localIds],
        isLeader: selfIsLeader,
      });
    } catch {
      // ignore callback errors
    }
  }

  function notifyLeaderChanged(state: RunState): void {
    if (!currentMeta || !currentStatic) return;
    refreshLocalIds();
    try {
      opts.onLeaderChanged?.({
        state,
        meta: currentMeta,
        staticState: currentStatic,
        localIds: [...localIds],
        isLeader: selfIsLeader,
      });
    } catch {
      // ignore callback errors
    }
  }

  function rebuildBufferWithStatic(): void {
    if (buffer.length === 0 || !currentStatic) return;
    try {
      let prevState: RunState | null = null;
      const rebuilt: BufferedSnapshot[] = [];
      for (const entry of buffer) {
        const nextState = applyStaticAndSnapshot(prevState, currentStatic, entry.snap);
        rebuilt.push({ ...entry, state: nextState });
        prevState = nextState;
      }
      buffer = rebuilt;
      latestApplied = buffer[buffer.length - 1]?.state ?? latestApplied;
    } catch {
      buffer = [];
      latestApplied = null;
    }
  }

  // --------------------------------------------------------------- leadership
  function cancelElection(): void {
    if (electionTimer !== null) {
      clearTimeout(electionTimer);
      electionTimer = null;
    }
  }

  function scheduleElection(delayOverride?: number): void {
    if (left || rejected || selfIsLeader || electionTimer !== null) return;
    if (!currentMeta || !latestFull) return;
    if (currentMeta.runKey !== latestFull.meta.runKey) return;
    // Candidates: connected run participants (including ourselves), deterministic order.
    const candidateIds = new Set<string>(Object.keys(currentMeta.assignments));
    for (const owner of Object.values(currentMeta.penguinPeer)) candidateIds.add(owner);
    const connected = [...candidateIds]
      .filter((id) => id === selfId || members.get(id)?.connected)
      .sort((a, b) => {
        const ma = members.get(a);
        const mb = members.get(b);
        const ja = ma?.joinedAt ?? 0;
        const jb = mb?.joinedAt ?? 0;
        return ja - jb || a.localeCompare(b);
      });
    const rank = connected.indexOf(selfId);
    if (rank < 0) return;
    const delay = delayOverride ?? 100 + rank * 140;
    electionTimer = setTimeout(
      () => {
        electionTimer = null;
        if (left || rejected || selfIsLeader || !currentMeta || !latestFull) return;
        if (currentMeta.epoch < latestFull.meta.epoch) return;
        claimLeadership();
      },
      Math.max(0, delay),
    );
  }

  function claimLeadership(): void {
    const full = latestFull;
    const meta = currentMeta;
    if (!full || !meta || left || rejected) return;
    // Never resurrect an obsolete run.
    if (full.meta.runKey !== meta.runKey) return;
    // A live remote leader may have appeared while our election timer waited.
    if (meta.leaderId !== selfId && !leaderConsideredLost()) return;
    const state = full.state;
    const knownOnline = new Set<string>([selfId]);
    for (const member of members.values()) {
      if (member.connected) knownOnline.add(member.clientId);
    }
    // Participants that are not currently online have their penguins disconnected
    // until they reconnect with their resume token.
    for (const penguin of state.penguins) {
      const owner = meta.penguinPeer[penguin.id];
      if (!owner || knownOnline.has(owner)) continue;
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
    const nextMeta: RunMeta = {
      ...meta,
      leaderId: selfId,
      epoch: meta.epoch + 1,
    };
    currentMeta = nextMeta;
    currentStatic = buildStaticState(state, nextMeta.runId, nextMeta.penguinPeer);
    latestFull = { state, meta: nextMeta, staticState: currentStatic };
    authoritativeState = state;
    selfIsLeader = true;
    leaderPeerId = selfPeerIdRaw;
    cancelElection();
    startLeaderSync();
    persistRunNow(true);
    const snapshot = buildViewSnapshot(state, []);
    // Claim first, then give followers a baseline view snapshot immediately.
    broadcastFullSync("claim");
    if (meta.leaderId !== selfId) {
      sendSnapshotBytes(snapshot);
    }
    if (sessionEngaged) notifyLeaderChanged(state);
    else enteredRun(state, true);
    emitLobby();
  }

  function leaderConsideredLost(): boolean {
    if (!currentMeta || selfIsLeader) return false;
    const leaderId = currentMeta.leaderId;
    if (leaderId === selfId) return false;
    const leaderMember = members.get(leaderId);
    if (!leaderMember || !leaderMember.connected) return true;
    if (leaderPeerId === null) return true;
    return Date.now() - lastLeaderMsgAt > LEADER_TIMEOUT_MS;
  }

  // -------------------------------------------------------------- phase/sync
  function decodeSnapshotSafe(bytes: Uint8Array): ViewSnapshot | null {
    try {
      return decodeSnapshot(bytes);
    } catch {
      return null;
    }
  }

  function adoptRunMeta(
    meta: RunMeta,
    staticState: RunStaticState,
    senderPeerId: string,
    stateForView: RunState | null,
  ): void {
    const previousLeader = currentMeta?.leaderId ?? null;
    const previousEpoch = currentMeta?.epoch ?? 0;
    const runChanged = !currentMeta || currentMeta.runKey !== meta.runKey;
    const leadershipChanged =
      runChanged || previousLeader !== meta.leaderId || previousEpoch !== meta.epoch;
    currentMeta = meta;
    currentStatic = staticState;
    rememberLeaderPeer(senderPeerId, meta.leaderId);
    markLeaderActivity();
    refreshLocalIds();
    if (leadershipChanged) {
      if (meta.leaderId === selfId) {
        selfIsLeader = true;
        leaderPeerId = selfPeerIdRaw;
        if (authoritativeState) {
          latestFull = { state: authoritativeState, meta, staticState };
          startLeaderSync();
        }
      } else {
        if (selfIsLeader) stopLeaderSync();
        selfIsLeader = false;
      }
    }
    if (leadershipChanged && sessionEngaged) {
      const viewState = stateForView ?? latestFull?.state ?? null;
      if (viewState) notifyLeaderChanged(viewState);
    }
  }

  function enterWaitingForRun(runKey: string, meta: RunMeta | null): void {
    if (currentMeta || left || rejected) return;
    if (waitingRunKey !== runKey) {
      waitingRunKey = runKey;
      waitingParticipants.clear();
      resetReadyState();
      localReady = false;
    }
    cancelResumeTimer();
    if (meta) {
      for (const clientId of Object.keys(meta.assignments)) waitingParticipants.add(clientId);
      for (const owner of Object.values(meta.penguinPeer)) waitingParticipants.add(owner);
      for (const clientId of Object.keys(meta.tokens)) waitingParticipants.add(clientId);
      // A waiting lobby peer should never resurrect a stale local run while
      // the real run is still active.
      pendingSavedRun = null;
    }
    emitLobby();
  }

  function applyToLobbyLocally(): void {
    const wasWaiting = waitingRunKey !== null;
    if (!currentMeta && !wasWaiting) return;
    resetRunState();
    waitingRunKey = null;
    waitingParticipants.clear();
    clearSavedPeerRun(effectiveRoomId);
    clearRunBuffers();
    resetReadyState();
    localReady = false;
    resumeToken = makeResumeToken();
    localRev += 1;
    const selfRecord = members.get(selfId);
    if (selfRecord) {
      selfRecord.resumeToken = resumeToken;
      selfRecord.rev = localRev;
      selfRecord.ready = false;
    }
    // Drop offline lobby devices when returning to camp.
    for (const [clientId, member] of members) {
      if (clientId !== selfId && !member.connected) members.delete(clientId);
    }
    persistActiveSession();
    broadcastHello();
    emitLobby();
    try {
      opts.onToLobby?.(buildRosterView());
    } catch {
      // ignore callback errors
    }
  }

  /** Concurrent starts: earlier-started run wins; after results only a newer run replaces it. */
  function shouldAdoptDifferentRun(meta: RunMeta, current: RunMeta): boolean {
    const currentPhase = currentStatic?.phase ?? latestFull?.state.phase ?? "field";
    if (meta.startedAt !== current.startedAt) {
      return currentPhase === "results"
        ? meta.startedAt > current.startedAt
        : meta.startedAt < current.startedAt;
    }
    return meta.runKey < current.runKey;
  }

  function handlePhase(raw: unknown, fromPeerId: string): void {
    if (left || rejected) return;
    if (!isRecord(raw) || raw.t !== "phase") return;
    const kind = raw.kind;
    if (!fromPeerId) return;

    if (kind === "to-lobby") {
      const senderClient = peerToClient.get(fromPeerId);
      if (!senderClient && !accepted) return;
      if (!currentMeta && waitingRunKey === null) return;
      applyToLobbyLocally();
      return;
    }

    if (kind !== "run-start" && kind !== "update") return;
    const meta = raw.meta !== undefined ? parseRunMeta(raw.meta) : null;
    if (!meta) return;
    const staticParsed = raw.static !== undefined ? parseRunStaticState(raw.static) : null;
    if (raw.static !== undefined && !staticParsed) return;
    const snapshot = raw.snapshot !== undefined ? parseViewSnapshot(raw.snapshot) : null;

    // A lobby watcher during someone else's run: never enter their game.
    if (!currentMeta && !metaHasParticipant(meta, selfId)) {
      enterWaitingForRun(meta.runKey, meta);
      return;
    }
    if (waitingRunKey !== null) {
      // We were waiting, but this run includes us (e.g. Play again from results).
      waitingRunKey = null;
      waitingParticipants.clear();
      resetReadyState();
    }
    if (currentMeta && currentMeta.runKey !== meta.runKey) {
      if (!shouldAdoptDifferentRun(meta, currentMeta)) return;
      cancelElection();
    }
    if (currentMeta && currentMeta.runKey === meta.runKey) {
      const order = compareRunLeadership(meta, currentMeta);
      if (order === "older") return;
      if (order === "same" && meta.leaderId === currentMeta.leaderId) {
        // Same leader update.
        cancelElection();
        rememberLeaderPeer(fromPeerId, meta.leaderId);
        markLeaderActivity();
        if (staticParsed) {
          currentStatic = staticParsed;
          if (kind === "update") awaitingStructuralSnapshot = true;
          if (!snapshot) rebuildBufferWithStatic();
        }
        if (snapshot) {
          if (!currentStatic) return;
          applyFollowerSnapshot(snapshot, localNow());
          emitLobby();
        }
        return;
      }
    }

    // New run or new leadership epoch.
    cancelElection();
    const runChanged = !currentMeta || currentMeta.runKey !== meta.runKey;
    let staticState = staticParsed;
    if (!staticState) {
      if (latestFull) {
        staticState = buildStaticState(latestFull.state, meta.runId, meta.penguinPeer);
      } else {
        return;
      }
    }
    if (runChanged) {
      clearRunBuffers();
      sessionEngaged = false;
      awaitingStructuralSnapshot = false;
      resetReadyState();
    } else {
      awaitingStructuralSnapshot = true;
    }
    adoptRunMeta(meta, staticState, fromPeerId, latestFull?.state ?? null);
    if (runChanged) {
      latestFull =
        latestFull && latestFull.meta.runKey === meta.runKey
          ? { ...latestFull, meta, staticState }
          : null;
    }
    if (snapshot) {
      applyFollowerSnapshot(snapshot, localNow());
    } else if (!runChanged) {
      rebuildBufferWithStatic();
    }
    emitLobby();
  }

  function handleSync(raw: unknown, fromPeerId: string): void {
    if (left || rejected) return;
    if (!isRecord(raw) || raw.t !== "sync") return;
    const meta = parseRunMeta(raw.meta);
    if (!meta) return;
    // A lobby watcher during someone else's run: track status without decoding state.
    if (!currentMeta && !metaHasParticipant(meta, selfId)) {
      enterWaitingForRun(meta.runKey, meta);
      return;
    }
    const state = decodeRunState(raw.state);
    if (!state) return;
    const staticParsed = raw.static !== undefined ? parseRunStaticState(raw.static) : null;
    const staticState = staticParsed ?? buildStaticState(state, meta.runId, meta.penguinPeer);

    if (pendingSavedRun && meta.runKey !== pendingSavedRun.meta.runKey) {
      // A different run is active; adopt the live room over stale local data.
      pendingSavedRun = null;
      cancelResumeTimer();
    } else if (pendingSavedRun && meta.runKey === pendingSavedRun.meta.runKey) {
      pendingSavedRun = null;
      cancelResumeTimer();
    }

    const current = currentMeta;
    const sameRun = current !== null && current.runKey === meta.runKey;
    if (current && !sameRun && !shouldAdoptDifferentRun(meta, current)) {
      return;
    }
    const order = current && sameRun ? compareRunLeadership(meta, current) : "newer";

    if (order === "older") return;

    if (
      order === "same" &&
      current &&
      current.runKey === meta.runKey &&
      meta.leaderId === current.leaderId
    ) {
      // Periodic copy from the current leader: store for failover, don't disturb view.
      cancelElection();
      if (
        !latestFull ||
        state.tick >= latestFull.state.tick ||
        state.phase !== latestFull.state.phase ||
        state.leg !== latestFull.state.leg
      ) {
        latestFull = { state, meta, staticState };
        schedulePersistRun();
      }
      rememberLeaderPeer(fromPeerId, meta.leaderId);
      markLeaderActivity();
      return;
    }

    if (order === "same" && current && meta.leaderId !== current.leaderId) {
      // compareRunLeadership returns "newer" only when lexicographically smaller
      // id arrives in the same epoch; this branch is defensive.
      return;
    }

    if (waitingRunKey !== null) {
      waitingRunKey = null;
      waitingParticipants.clear();
      resetReadyState();
    }

    // Newer epoch / first sync / onboarding.
    cancelElection();
    const runChanged = !current || current.runKey !== meta.runKey;
    currentMeta = meta;
    currentStatic = staticState;
    latestFull = { state, meta, staticState };
    rememberLeaderPeer(fromPeerId, meta.leaderId);
    markLeaderActivity();
    if (meta.leaderId === selfId) {
      selfIsLeader = true;
      leaderPeerId = selfPeerIdRaw;
      authoritativeState = state;
      startLeaderSync();
    } else {
      if (selfIsLeader) stopLeaderSync();
      selfIsLeader = false;
      authoritativeState = null;
    }
    refreshLocalIds();
    if (runChanged) {
      clearRunBuffers();
      sessionEngaged = false;
      resetReadyState();
    } else {
      // Leader changed mid-run: reset interpolation around the replicated snapshot.
      buffer = [];
      latestApplied = null;
      awaitingStructuralSnapshot = false;
    }
    persistRunNow(true);
    seedFollowerViewFromFull(state, meta, staticState);
    if (runChanged) {
      // applyFollowerSnapshot -> enteredRun already fired with isLeader false,
      // but if this peer restored authority, reflect leader status.
      if (selfIsLeader && sessionEngaged) {
        notifyLeaderChanged(state);
      }
    } else if (sessionEngaged) {
      notifyLeaderChanged(state);
    }
    emitLobby();
  }

  function handleStateRequest(fromPeerId: string): void {
    if (left || rejected) return;
    if (!currentMeta || !selfIsLeader || !authoritativeState) return;
    const staticState =
      currentStatic ??
      buildStaticState(authoritativeState, currentMeta.runId, currentMeta.penguinPeer);
    const snapshot = buildViewSnapshot(authoritativeState, []);
    const roster = buildRosterView();
    sendPhaseTo(fromPeerId, {
      t: "phase",
      kind: "run-start",
      meta: { ...currentMeta, leaderId: selfId },
      static: staticState,
      snapshot,
      roster,
    });
    sendSnapshotBytes(snapshot, fromPeerId);
    broadcastFullSync("response", fromPeerId);
  }

  // ------------------------------------------------------------ hello handling
  function upsertMemberFromHello(
    hello: HelloMsg,
    peerId: string,
    allowParty = currentMeta === null,
  ): MemberRecord {
    let record = members.get(hello.clientId);
    const isNew = !record;
    const ready = currentMeta !== null || waitingRunKey !== null ? false : hello.ready === true;
    if (!record) {
      record = {
        clientId: hello.clientId,
        peerId,
        label: hello.label,
        penguins: hello.penguins.map((p) => ({ ...p })),
        rev: hello.rev,
        joinedAt: hello.joinedAt,
        resumeToken: hello.resumeToken,
        connected: true,
        lastSeen: Date.now(),
        ready,
      };
      members.set(hello.clientId, record);
    } else {
      if (record.peerId && record.peerId !== peerId) {
        if (peerToClient.get(record.peerId) === hello.clientId) {
          peerToClient.delete(record.peerId);
        }
      }
      record.peerId = peerId;
      record.connected = true;
      record.lastSeen = Date.now();
      record.resumeToken = hello.resumeToken;
      record.ready = ready;
      if (hello.rev >= record.rev) {
        record.rev = hello.rev;
        record.label = hello.label;
        record.joinedAt = hello.joinedAt;
        if (allowParty) {
          record.penguins = hello.penguins.map((p) => ({ ...p }));
        }
      }
    }
    peerToClient.set(peerId, hello.clientId);
    if (currentMeta && hello.clientId === currentMeta.leaderId) {
      leaderPeerId = peerId;
    }
    if (isNew || hello.clientId !== selfId) firstHelloFromPeer.add(peerId);
    return record;
  }

  function handleHelloMsg(raw: unknown, peerId: string): void {
    if (left || rejected || !peerId || peerId === selfPeerIdRaw) return;
    const hello = parseHelloMsg(raw);
    if (!hello) {
      sendDeny(peerId, "bad-hello");
      return;
    }
    if (hello.clientId === selfId) return;

    const existing = members.get(hello.clientId);
    const wasConnected = existing?.connected === true && existing.peerId === peerId;
    const knownPeerConnection = firstHelloFromPeer.has(peerId);
    firstHelloFromPeer.add(peerId);

    // Run in progress: participants resume, everyone else waits in the lobby.
    if (currentMeta) {
      if (isResumeParticipant(hello)) {
        const record = upsertMemberFromHello(hello, peerId, false);
        record.ready = false;
        if (!wasConnected) {
          record.lastSeen = Date.now();
          const ids = runParticipantIds(hello.clientId);
          if (selfIsLeader && ids.length > 0 && currentMeta && hello.clientId !== selfId) {
            try {
              opts.onPeerResumed?.(hello.clientId, ids);
            } catch {
              // ignore callback errors
            }
            if (authoritativeState) {
              currentStatic = buildStaticState(
                authoritativeState,
                currentMeta.runId,
                currentMeta.penguinPeer,
              );
              latestFull = {
                state: authoritativeState,
                meta: currentMeta,
                staticState: currentStatic,
              };
              handleStateRequest(peerId);
              sendSnapshotBytes(buildViewSnapshot(authoritativeState, []), peerId);
              broadcastFullSync("periodic");
            }
          }
          notifyLeaderActivityIfLeader();
        }
        if (!knownPeerConnection) sendHelloTo(peerId, hello.clientId);
        if (hello.ack === selfId) admittedByPeers = true;
        emitLobby();
        return;
      }
      if (runParticipantIds(hello.clientId).length > 0) {
        // A participant client id with the wrong resume token is not admitted mid-run.
        sendDeny(peerId, "in-progress");
        return;
      }
      // Waiting lobby peer for the next run: accept admission and acknowledge,
      // but never send them the active run state.
      if (!existing) {
        const admitted = admitLobbyMembers(activeMembers());
        const currentTotal = admitted.reduce((sum, m) => sum + m.penguins.length, 0);
        if (admitted.length >= MAX_ROOM_USERS || currentTotal + hello.penguins.length > 6) {
          sendDeny(peerId, "room-full");
          return;
        }
      }
      const waitingRecord = upsertMemberFromHello(hello, peerId, true);
      waitingRecord.ready = false;
      if (!knownPeerConnection) sendHelloTo(peerId, hello.clientId);
      if (hello.ack === selfId) admittedByPeers = true;
      emitLobby();
      return;
    }

    // Lobby admission: existing admitted members decide deterministically.
    if (!existing) {
      const admitted = admitLobbyMembers(activeMembers());
      const currentTotal = admitted.reduce((sum, m) => sum + m.penguins.length, 0);
      if (admitted.length >= MAX_ROOM_USERS || currentTotal + hello.penguins.length > 6) {
        sendDeny(peerId, "room-full");
        return;
      }
    }
    upsertMemberFromHello(hello, peerId);
    if (!knownPeerConnection) sendHelloTo(peerId, hello.clientId);
    if (hello.ack === selfId) admittedByPeers = true;
    if (!accepted && hello.ack === selfId) {
      accepted = true;
      lobbyStatus = "connected";
      clearJoinTimer();
      persistActiveSession();
    }
    // A peer reporting an explicit lobby runKey=null tells a resuming page the
    // old run is over (e.g. it returned to camp while we were offline).
    if (pendingSavedRun && hello.runKey === null) {
      sawPeerLobbyHello = true;
      pendingSavedRun = null;
      cancelResumeTimer();
      clearSavedPeerRun(effectiveRoomId);
    }
    if (pendingSavedRun && hello.runKey !== null && hello.runKey !== pendingSavedRun.meta.runKey) {
      pendingSavedRun = null;
      cancelResumeTimer();
      clearSavedPeerRun(effectiveRoomId);
    }
    if (hello.runKey !== null) {
      if (waitingRunKey === null) enterWaitingForRun(hello.runKey, null);
      waitingParticipants.add(hello.clientId);
    } else if (waitingRunKey !== null && waitingParticipants.has(hello.clientId)) {
      // A participant reports the room is back in the lobby.
      applyToLobbyLocally();
      return;
    }
    if (pendingSavedRun && hello.runKey === pendingSavedRun.meta.runKey) {
      // Ask the live leader for the current run state (participant resume).
      const now = Date.now();
      if (now - lastStateRequestAt > 700) {
        lastStateRequestAt = now;
        safeSend(stateRequestAction, { t: "state-request" } as StateRequestMsg);
      }
    }
    if (waitingRunKey === null) updateReadyCountdown();
    emitLobby();
  }

  function notifyLeaderActivityIfLeader(): void {
    if (selfIsLeader && authoritativeState) {
      broadcastFullSync("response");
    }
  }

  function handleDeny(raw: unknown): void {
    if (left || rejected) return;
    if (!isRecord(raw) || raw.t !== "deny") return;
    const reason = raw.reason;
    if (reason !== "room-full" && reason !== "in-progress" && reason !== "bad-hello") return;
    // A peer that has already acknowledged/admitted us is not overridden by a
    // stale deny from another peer's older view.
    if (admittedByPeers) return;
    reject(reason);
  }

  function handleMemberOffline(clientId: string): void {
    const record = members.get(clientId);
    if (!record || !record.connected) return;
    if (record.peerId && peerToClient.get(record.peerId) === clientId) {
      peerToClient.delete(record.peerId);
    }
    record.peerId = null;
    record.connected = false;
    record.lastSeen = Date.now();

    if (!currentMeta) {
      members.delete(clientId);
      if (waitingRunKey !== null) {
        waitingParticipants.delete(clientId);
        const hasOnlineParticipant = [...waitingParticipants].some((id) => {
          const member = members.get(id);
          return member?.connected === true;
        });
        if (!hasOnlineParticipant) {
          applyToLobbyLocally();
          return;
        }
        emitLobby();
        return;
      }
      updateReadyCountdown();
      emitLobby();
      return;
    }

    const ids = runParticipantIds(clientId);
    if (selfIsLeader && ids.length > 0 && clientId !== selfId) {
      try {
        opts.onPeerLeftDuringRun?.(clientId, ids);
      } catch {
        // ignore callback errors
      }
      if (authoritativeState) {
        currentStatic = buildStaticState(
          authoritativeState,
          currentMeta.runId,
          currentMeta.penguinPeer,
        );
        latestFull = {
          state: authoritativeState,
          meta: currentMeta,
          staticState: currentStatic,
        };
        sendSnapshotBytes(buildViewSnapshot(authoritativeState, []));
        broadcastFullSync("periodic");
      }
    }
    if (currentMeta.leaderId === clientId && !selfIsLeader) {
      emitLobby();
      scheduleElection(0);
      return;
    }
    emitLobby();
  }

  function handlePeerLeft(peerId: string): void {
    if (left || !peerId) return;
    const clientId = peerToClient.get(peerId);
    if (!clientId) return;
    const record = members.get(clientId);
    if (!record || record.peerId !== peerId) return;
    handleMemberOffline(clientId);
  }

  // ------------------------------------------------------------ input handling
  function handleInput(raw: unknown, peerId: string): void {
    if (left || !selfIsLeader || !currentMeta) return;
    const clientId = peerToClient.get(peerId);
    if (!clientId) return;
    const owned = currentMeta.assignments[clientId] ?? runParticipantIds(clientId);
    if (!owned || owned.length === 0) return;
    const bytes = normalizeBinary(raw);
    if (!bytes || bytes.byteLength === 0) return;
    const entries = decodeInputs(bytes);
    if (entries.length === 0) return;
    const validated = sanitizePeerInputs(entries, owned);
    for (const key of Object.keys(validated)) {
      const id = Number(key);
      const input = validated[id];
      if (input) remoteInputs[id] = input;
    }
  }

  // -------------------------------------------------------------- wire actions
  const safeHandler = (fn: () => void): void => {
    try {
      fn();
    } catch {
      // ignore
    }
  };

  helloAction.onMessage((data, context) => {
    safeHandler(() => handleHelloMsg(data, context?.peerId ?? ""));
  });
  denyAction.onMessage((data) => {
    safeHandler(() => handleDeny(data));
  });
  phaseAction.onMessage((data, context) => {
    safeHandler(() => handlePhase(data, context?.peerId ?? ""));
  });
  syncAction.onMessage((data, context) => {
    safeHandler(() => handleSync(data, context?.peerId ?? ""));
  });
  stateRequestAction.onMessage((_data, context) => {
    safeHandler(() => handleStateRequest(context?.peerId ?? ""));
  });
  countdownAction.onMessage((data) => {
    safeHandler(() => handleCountdownMsg(data));
  });
  snapshotAction.onMessage((data, context) => {
    safeHandler(() => {
      if (left || rejected || !currentStatic || !currentMeta) return;
      const peerId = context?.peerId ?? "";
      if (!peerId || peerId !== leaderPeerId) return;
      if (peerId === selfPeerIdRaw) return;
      const bytes = normalizeBinary(data);
      if (!bytes || bytes.byteLength === 0) return;
      const snap = decodeSnapshotSafe(bytes);
      if (!snap) return;
      markLeaderActivity();
      applyFollowerSnapshot(snap, localNow());
    });
  });
  inputAction.onMessage((data, context) => {
    safeHandler(() => handleInput(data, context?.peerId ?? ""));
  });

  room.onPeerJoin((context) => {
    safeHandler(() => {
      if (left || rejected) return;
      const peerId = context?.peerId ?? "";
      if (!peerId || peerId === selfPeerIdRaw) return;
      sendHelloTo(peerId);
    });
  });

  room.onPeerLeave((context) => {
    safeHandler(() => {
      if (left) return;
      handlePeerLeft(context?.peerId ?? "");
    });
  });

  room.onError((error) => {
    safeHandler(() => {
      if (left) return;
      const code = typeof error?.code === "string" ? error.code : "error";
      const message =
        typeof error?.message === "string" && error.message.length > 0 ? error.message : code;
      if (!accepted) {
        if (code === "room-full") {
          reject("room-full", message);
          return;
        }
        if (code === "identity-failed" || code === "plugin-failed" || code === "banned") {
          reject("error", message);
          return;
        }
        // Transient relay/SDP failures are retried by Trystero while joining;
        // keep waiting (up to the join timeout) instead of flashing a warning.
        return;
      }
      if (code === "relay-failed") {
        try {
          opts.onConnectionIssue?.("reconnecting");
        } catch {
          // ignore
        }
        return;
      }
      if (
        code === "peer-connect-failed" ||
        code === "handshake-failed" ||
        code === "decrypt-failed"
      ) {
        // Per-peer connection attempts are retried automatically; don't claim
        // the whole room is unstable just because one attempt failed.
        return;
      }
      try {
        opts.onConnectionIssue?.("lost");
      } catch {
        // ignore
      }
    });
  });

  // -------------------------------------------------------------- timers/life
  function clearJoinTimer(): void {
    if (joinTimer !== null) {
      clearTimeout(joinTimer);
      joinTimer = null;
    }
  }

  function cancelResumeTimer(): void {
    if (resumeTimer !== null) {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  }

  function reject(reason: PeerRejectReason, detail?: string): void {
    if (left || rejected) return;
    rejected = true;
    stopTimers();
    lobbyStatus = "error";
    lobbyError = detail ?? reason;
    emitLobby();
    try {
      opts.onRejected?.(reason, detail);
    } catch {
      // ignore
    }
    clearActivePeerSession();
    clearSavedPeerRun(effectiveRoomId);
    void leaveInternal(false);
  }

  function stopTimers(): void {
    clearJoinTimer();
    cancelResumeTimer();
    cancelElection();
    stopLeaderSync();
    stopCountdownTimer();
    if (helloInterval !== null) {
      clearInterval(helloInterval);
      helloInterval = null;
    }
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  }

  function flushSaveOnHide(): void {
    if (rejected || left) return;
    if (selfIsLeader && authoritativeState && currentMeta) {
      saveRunForResume(effectiveRoomId, currentMeta, authoritativeState);
    } else if (latestFull) {
      saveRunForResume(effectiveRoomId, latestFull.meta, latestFull.state);
    }
  }

  function addLifecycleListeners(): void {
    if (typeof window === "undefined") return;
    try {
      window.addEventListener("pagehide", flushSaveOnHide);
      document.addEventListener("visibilitychange", onVisibility);
    } catch {
      // ignore
    }
  }

  function removeLifecycleListeners(): void {
    if (typeof window === "undefined") return;
    try {
      window.removeEventListener("pagehide", flushSaveOnHide);
      document.removeEventListener("visibilitychange", onVisibility);
    } catch {
      // ignore
    }
  }

  function onVisibility(): void {
    try {
      if (document.visibilityState === "hidden") flushSaveOnHide();
    } catch {
      // ignore
    }
  }

  function restoreLocalSavedRun(): void {
    const saved = pendingSavedRun;
    pendingSavedRun = null;
    if (!saved || left || rejected || currentMeta) return;
    const meta: RunMeta = {
      ...saved.meta,
      leaderId: selfId,
      epoch: saved.meta.epoch + 1,
    };
    const state = saved.state;
    currentMeta = meta;
    currentStatic = buildStaticState(state, meta.runId, meta.penguinPeer);
    latestFull = { state, meta, staticState: currentStatic };
    authoritativeState = state;
    selfIsLeader = true;
    leaderPeerId = selfPeerIdRaw;
    sessionEngaged = false;
    startLeaderSync();
    persistRunNow(true);
    // Assume sole survivor: announce claim so a peer that reconnects adopts it.
    broadcastFullSync("claim");
    sendPhaseTo(undefined, {
      t: "phase",
      kind: "run-start",
      meta,
      static: currentStatic,
      snapshot: buildViewSnapshot(state, []),
      roster: buildRosterView(),
    });
    emitLobby();
    // Seed the follower interpolation view without entering as a follower; the
    // restored device enters as the leader with the full authoritative state.
    sessionEngaged = true;
    seedFollowerViewFromFull(state, meta, currentStatic, localNow());
    enteredRun(state, true);
  }

  function leaveInternal(clearSession: boolean): Promise<void> {
    if (leavePromise) return leavePromise;
    left = true;
    stopTimers();
    removeLifecycleListeners();
    if (clearSession) {
      clearActivePeerSession();
      clearSavedPeerRun(effectiveRoomId);
    }
    leavePromise = (async () => {
      try {
        await room.leave();
      } catch {
        // ignore
      }
    })();
    return leavePromise;
  }

  // ------------------------------------------------------------------ startup
  addLifecycleListeners();
  if (accepted) persistActiveSession();

  // Heartbeat presence + dead-peer/leader detection.
  helloInterval = setInterval(() => {
    if (left || rejected) return;
    broadcastHello();
    const now = Date.now();
    for (const member of members.values()) {
      if (member.clientId === selfId || !member.connected) continue;
      if (now - member.lastSeen > MEMBER_TIMEOUT_MS) {
        handleMemberOffline(member.clientId);
      }
    }
    if (currentMeta && !selfIsLeader && leaderConsideredLost()) {
      scheduleElection();
    }
  }, HELLO_INTERVAL_MS);

  if (opts.mode === "join") {
    joinTimer = setTimeout(() => {
      joinTimer = null;
      if (!accepted && !rejected && !left) reject("timeout");
    }, opts.joinTimeoutMs ?? DEFAULT_JOIN_TIMEOUT_MS);
  }

  if (opts.mode === "resume" && pendingSavedRun) {
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      if (!left && !rejected && !currentMeta && pendingSavedRun) {
        if (!sawPeerLobbyHello) restoreLocalSavedRun();
        else {
          pendingSavedRun = null;
          clearSavedPeerRun(effectiveRoomId);
        }
      }
    }, RESUME_RESTORE_DELAY_MS);
  }

  emitLobby();
  broadcastHello();

  const peerNet: PeerNet = {
    get roomId() {
      return effectiveRoomId;
    },
    get selfPeerId() {
      return selfId;
    },
    get resumeToken() {
      return resumeToken;
    },
    getLobby,
    getLocalIds,
    getRunPlayers,
    getRunMeta() {
      return currentMeta ? { ...currentMeta } : null;
    },
    isLeader() {
      return selfIsLeader;
    },
    setLocalParty,
    setReady,
    startRun,
    syncStructure,
    sendSnapshot,
    getRemoteInputs() {
      const out: Record<number, PlayerInput> = {};
      for (const key of Object.keys(remoteInputs)) {
        const id = Number(key);
        const input = remoteInputs[id];
        if (input) out[id] = { ...input };
      }
      return out;
    },
    sendInputs(entries: InputEntry[]) {
      if (left || rejected || selfIsLeader || !currentMeta) return;
      const target = leaderPeerId ?? resolvePeerId(currentMeta.leaderId);
      if (!target) return;
      try {
        const bytes = encodeInputs(entries);
        safeSend(inputAction, bytes, target);
      } catch {
        // ignore
      }
    },
    sampleState(nowMs: number) {
      if (left || rejected || !runActive || buffer.length === 0) return null;
      try {
        return samplePeerSnapshotStates(buffer, nowMs);
      } catch {
        return latestApplied;
      }
    },
    drainEvents() {
      if (pendingEvents.length === 0) return [];
      return pendingEvents.splice(0, pendingEvents.length);
    },
    requestLobby() {
      if (left || rejected || !currentMeta) return;
      sendPhaseTo(undefined, { t: "phase", kind: "to-lobby" });
      applyToLobbyLocally();
    },
    leave() {
      return leaveInternal(true);
    },
  };

  return peerNet;
}
