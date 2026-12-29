/**
 * Guest networking session (docs/mp-contract.md).
 *
 * Joins a Trystero room, sends hello (with resume token), handles welcome /
 * party / phase / binary snapshot messages, buffers + interpolates host state
 * (120 ms delay, max 50 ms extrapolation) and sends binary inputs to the host.
 */

import type { MessageAction } from "trystero";
import type { RunState, SimEvent, SimEventType } from "../sim/types";
import {
  applyStaticAndSnapshot,
  decodeSnapshot,
  encodeInputs,
  EVENT_TYPES,
  finiteNumber,
  interpolateState,
  isRecord,
  makeResumeToken,
  normalizeBinary,
  parseRunStaticState,
  parseViewSnapshot,
  sanitizeLocalPenguins,
  sanitizeName,
  sanitizeRoster,
  type HelloMessage,
  type InputEntry,
  type NetPenguinSpec,
  type NetRosterEntry,
  type PartyMessage,
  type PhaseMessage,
  type RunStaticState,
  type RunStaticPartyMember,
  type ViewSnapshot,
  type WelcomeMessage,
} from "./protocol";
import { openRoom, sanitizeRoomId } from "./room";

export interface NetGuestLobby {
  role: "guest";
  roomId: string;
  hostPeerId: string | null;
  selfPeerId: string;
  status: "connecting" | "connected" | "error";
  devices: NetRosterEntry[];
  totalPenguins: number;
  error: string | null;
}

export type GuestRejectReason = "room-full" | "in-progress" | "bad-hello" | "timeout" | "error";

export interface GuestNetOptions {
  roomId: string;
  label: string;
  penguins: NetPenguinSpec[];
  resumeToken?: string;
  onLobbyChange?: (lobby: NetGuestLobby) => void;
  onRejected?: (reason: GuestRejectReason, detail?: string) => void;
  /** Welcome/run-start or phase run-start/update with snapshot arrived → guest enters game. */
  onRunStart?: (state: RunState) => void;
  onToLobby?: (roster: NetRosterEntry[]) => void;
  onHostLeft?: () => void;
  onConnectionIssue?: (status: "reconnecting" | "lost") => void;
  /** Default 12000; if no welcome by then → onRejected("timeout"). */
  welcomeTimeoutMs?: number;
}

export interface GuestNet {
  readonly roomId: string;
  readonly selfPeerId: string;
  hostPeerId: string | null;
  getLobby(): NetGuestLobby;
  getLocalIds(): number[];
  /** Lobby edits → send hello update to host. */
  setLocalParty(label: string, penguins: NetPenguinSpec[]): void;
  /** Binary to host peer. */
  sendInputs(entries: InputEntry[]): void;
  /** Interpolated state at nowMs - 120ms (max extrapolation 50ms), or null outside run. */
  sampleState(nowMs: number): RunState | null;
  /** New one-shot events from applied snapshots (dedupes ids; returns once). */
  drainEvents(): SimEvent[];
  leave(): Promise<void>;
  /** Asks host to return the room to lobby (after results). */
  requestLobby(): void;
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested without WebRTC)
// ---------------------------------------------------------------------------

export const INTERPOLATION_DELAY_SECONDS = 0.12;
export const MAX_EXTRAPOLATION_SECONDS = 0.05;
export const DEFAULT_WELCOME_TIMEOUT_MS = 12000;
/** While not yet welcomed, resend hello at this interval (plus on every peer join). */
export const HELLO_RETRY_INTERVAL_MS = 1200;

export interface TimedSnapshotState {
  /** Host simulation time (`snapshot.time`, seconds). */
  hostTime: number;
  /** Local arrival time (same clock as `nowMs`). */
  recvMs: number;
  state: RunState;
}

export function deriveLocalIds(roster: readonly NetRosterEntry[], selfPeerId: string): number[] {
  const ids: number[] = [];
  for (const entry of roster) {
    if (entry.peerId !== selfPeerId) continue;
    for (const penguin of entry.penguins) {
      const id = penguin.penguinId;
      if (typeof id === "number" && Number.isFinite(id) && id >= 1 && id <= 6 && !ids.includes(id))
        ids.push(id);
    }
    break;
  }
  return ids;
}

export function deriveLocalIdsFromStaticParty(
  party: readonly RunStaticPartyMember[],
  selfPeerId: string,
): number[] {
  const ids: number[] = [];
  for (const member of party) {
    if (member.peerId !== selfPeerId) continue;
    if (
      typeof member.id === "number" &&
      Number.isFinite(member.id) &&
      member.id >= 1 &&
      member.id <= 6 &&
      !ids.includes(member.id)
    ) {
      ids.push(member.id);
    }
  }
  return ids;
}

export function parseWelcomeResponse(raw: unknown): WelcomeMessage | null {
  if (!isRecord(raw) || raw.t !== "welcome") return null;
  if (raw.ok === false) {
    const reason = raw.reason;
    if (reason === "room-full" || reason === "in-progress" || reason === "bad-hello") {
      return { t: "welcome", ok: false, reason };
    }
    return { t: "welcome", ok: false, reason: "bad-hello" };
  }
  if (raw.ok !== true) return null;
  const hostPeerId = typeof raw.hostPeerId === "string" ? raw.hostPeerId : "";
  const youRaw = isRecord(raw.you) ? raw.you : {};
  const idsRaw = Array.isArray(youRaw.penguinIds) ? youRaw.penguinIds : [];
  const penguinIds: number[] = [];
  for (const value of idsRaw) {
    if (typeof value === "number" && Number.isFinite(value)) {
      const id = Math.trunc(value);
      if (id >= 1 && id <= 6 && !penguinIds.includes(id)) penguinIds.push(id);
    }
  }
  const peerId = typeof youRaw.peerId === "string" ? youRaw.peerId : "";
  return {
    t: "welcome",
    ok: true,
    hostPeerId,
    you: { peerId, penguinIds },
    roster: sanitizeRoster(raw.roster),
    status: raw.status === "run" || raw.status === "results" ? raw.status : "lobby",
  };
}

/**
 * Samples the interpolation buffer at `nowMs`. Target host time is
 * `latestHostTime + elapsed - 120ms`, capped at `latestHostTime + 50ms`.
 */
export function sampleTimedStates(
  samples: readonly TimedSnapshotState[],
  nowMs: number,
): RunState | null {
  if (samples.length === 0) return null;
  if (samples.length === 1) return samples[0].state;
  const sorted = [...samples].sort((a, b) => a.hostTime - b.hostTime);
  const oldest = sorted[0];
  const latest = sorted[sorted.length - 1];
  const now = Number.isFinite(nowMs) ? nowMs : latest.recvMs;
  const elapsed = Math.max(0, (now - latest.recvMs) / 1000);
  const rawTarget = latest.hostTime + elapsed - INTERPOLATION_DELAY_SECONDS;
  const target = Math.min(latest.hostTime + MAX_EXTRAPOLATION_SECONDS, rawTarget);
  if (target <= oldest.hostTime) return oldest.state;
  if (target >= latest.hostTime) return latest.state;
  let a = oldest;
  let b = latest;
  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    if (current.hostTime >= target) {
      a = sorted[i - 1];
      b = current;
      break;
    }
  }
  const span = b.hostTime - a.hostTime;
  if (!(span > 0)) return b.state;
  const alpha = Math.max(0, Math.min(1, (target - a.hostTime) / span));
  return interpolateState(a.state, b.state, alpha);
}

const EVENT_TYPE_SET = new Set<string>(EVENT_TYPES);

const TOKEN_KEY_PREFIX = "icicle:resume-token:";

function storageKey(roomId: string): string {
  return `${TOKEN_KEY_PREFIX}${roomId}`;
}

function readStoredToken(roomId: string): string | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const value = sessionStorage.getItem(storageKey(roomId));
    if (typeof value === "string" && value.length > 0 && value.length <= 128) return value;
    return null;
  } catch {
    return null;
  }
}

function writeStoredToken(roomId: string, token: string): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(storageKey(roomId), token);
  } catch {
    // storage unavailable — keep the in-memory token
  }
}

function clearStoredToken(roomId: string): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(storageKey(roomId));
  } catch {
    // ignore
  }
}

function localNow(): number {
  try {
    if (typeof performance !== "undefined" && typeof performance.now === "function")
      return performance.now();
  } catch {
    // fall through
  }
  return Date.now();
}

// ---------------------------------------------------------------------------
// joinGuestNet
// ---------------------------------------------------------------------------

export async function joinGuestNet(opts: GuestNetOptions): Promise<GuestNet> {
  const requestedRoomId = sanitizeRoomId(opts.roomId);
  if (!requestedRoomId) throw new Error("Invalid room code");

  const initialLabel = sanitizeName(opts.label, "Guest");
  let localLabel = initialLabel;
  let localPenguins = sanitizeLocalPenguins(opts.penguins, initialLabel);

  const providedToken =
    typeof opts.resumeToken === "string" && opts.resumeToken.trim().length > 0
      ? opts.resumeToken.trim().slice(0, 128)
      : null;
  let resumeToken = providedToken ?? readStoredToken(requestedRoomId) ?? makeResumeToken();
  writeStoredToken(requestedRoomId, resumeToken);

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

  const selfPeerId = self.peerId;
  const effectiveRoomId = self.roomId || requestedRoomId;

  let left = false;
  let leavePromise: Promise<void> | null = null;
  let accepted = false;
  let rejected = false;
  let hostLeftHandled = false;
  let hostPeerId: string | null = null;
  let lobbyStatus: NetGuestLobby["status"] = "connecting";
  let lobbyError: string | null = null;
  let roster: NetRosterEntry[] = [];
  let localIds: number[] = [];
  let welcomeTimer: ReturnType<typeof setTimeout> | null = null;
  let helloRetryTimer: ReturnType<typeof setInterval> | null = null;

  // Run / interpolation state
  let currentStatic: RunStaticState | null = null;
  let latestApplied: RunState | null = null;
  let runActive = false;
  let awaitingStructuralSnapshot = false;
  let buffer: (TimedSnapshotState & { snap: ViewSnapshot })[] = [];
  let pendingEvents: SimEvent[] = [];
  let seenEventIds = new Set<number>();

  // ------------------------------------------------------------- actions
  const helloAction = room.makeAction<HelloMessage>("hello");
  const welcomeAction = room.makeAction<WelcomeMessage>("welcome");
  const partyAction = room.makeAction<PartyMessage>("party");
  const phaseAction = room.makeAction<PhaseMessage>("phase");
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

  function safe(fn: () => void): void {
    try {
      fn();
    } catch {
      // never throw out of a handler
    }
  }

  function rosterView(): NetRosterEntry[] {
    return roster.map((entry) => ({
      ...entry,
      penguins: entry.penguins.map((p) => ({ ...p })),
    }));
  }

  function totalRosterPenguins(): number {
    let total = 0;
    for (const entry of roster) total += entry.penguins.length;
    return total;
  }

  function getLobby(): NetGuestLobby {
    return {
      role: "guest",
      roomId: effectiveRoomId,
      hostPeerId,
      selfPeerId,
      status: lobbyStatus,
      devices: rosterView(),
      totalPenguins: totalRosterPenguins(),
      error: lobbyError,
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

  function clearWelcomeTimer(): void {
    if (welcomeTimer !== null) {
      clearTimeout(welcomeTimer);
      welcomeTimer = null;
    }
  }

  function clearHelloRetryTimer(): void {
    if (helloRetryTimer !== null) {
      clearInterval(helloRetryTimer);
      helloRetryTimer = null;
    }
  }

  function stopHandshakeTimers(): void {
    clearWelcomeTimer();
    clearHelloRetryTimer();
  }

  function startHelloRetryTimer(): void {
    clearHelloRetryTimer();
    helloRetryTimer = setInterval(() => {
      if (left || rejected || accepted || hostLeftHandled) {
        clearHelloRetryTimer();
        return;
      }
      sendHello();
    }, HELLO_RETRY_INTERVAL_MS);
  }

  function updateRoster(raw: unknown): void {
    roster = sanitizeRoster(raw);
    const ids = deriveLocalIds(roster, selfPeerId);
    if (ids.length > 0) localIds = ids;
  }

  function applyLocalIdsFromStatic(staticState: RunStaticState): void {
    const ids = deriveLocalIdsFromStaticParty(staticState.party, selfPeerId);
    if (ids.length > 0) localIds = ids;
  }

  function resetRunState(): void {
    currentStatic = null;
    latestApplied = null;
    runActive = false;
    awaitingStructuralSnapshot = false;
    buffer = [];
    pendingEvents = [];
    seenEventIds = new Set<number>();
  }

  function queueEvents(events: readonly SimEvent[]): void {
    if (!Array.isArray(events)) return;
    for (const raw of events) {
      if (!isRecord(raw)) continue;
      const idRaw = raw.id;
      if (typeof idRaw !== "number" || !Number.isFinite(idRaw)) continue;
      const id = Math.trunc(idRaw);
      if (seenEventIds.has(id)) continue;
      seenEventIds.add(id);
      if (seenEventIds.size > 4096) {
        const first = seenEventIds.values().next().value;
        if (first !== undefined) seenEventIds.delete(first);
      }
      const typeRaw = raw.type;
      if (typeof typeRaw !== "string" || !EVENT_TYPE_SET.has(typeRaw)) continue;
      const event: SimEvent = {
        id,
        type: typeRaw as SimEventType,
        x: finiteNumber(raw.x, 0),
        y: finiteNumber(raw.y, 0),
      };
      if (typeof raw.a === "number" && Number.isFinite(raw.a)) event.a = raw.a;
      if (typeof raw.b === "number" && Number.isFinite(raw.b)) event.b = raw.b;
      pendingEvents.push(event);
    }
  }

  function applySnapshot(snap: ViewSnapshot, recvMs: number): void {
    if (!currentStatic) return;
    try {
      if (awaitingStructuralSnapshot) {
        buffer = [];
        awaitingStructuralSnapshot = false;
      }
      const state = applyStaticAndSnapshot(latestApplied, currentStatic, snap);
      const entry: TimedSnapshotState & { snap: ViewSnapshot } = {
        hostTime: snap.time,
        recvMs,
        state,
        snap,
      };
      if (buffer.length > 0 && buffer[buffer.length - 1].hostTime === snap.time) {
        buffer[buffer.length - 1] = entry;
      } else {
        buffer.push(entry);
        if (buffer.length > 1 && buffer[buffer.length - 2].hostTime > entry.hostTime) {
          buffer.sort((a, b) => a.hostTime - b.hostTime);
        }
      }
      const newestTime = buffer[buffer.length - 1].hostTime;
      if (buffer.length > 1 && buffer[0].hostTime < newestTime - 2) {
        buffer = buffer.filter((sample) => sample.hostTime >= newestTime - 2);
      }
      if (buffer.length > 90) buffer = buffer.slice(-90);
      latestApplied = buffer[buffer.length - 1]?.state ?? state;
      queueEvents(snap.events);
      if (!runActive) {
        runActive = true;
        try {
          opts.onRunStart?.(latestApplied ?? state);
        } catch {
          // ignore callback errors
        }
      }
    } catch {
      // never throw from a snapshot handler
    }
  }

  function rebuildBufferWithStatic(staticState: RunStaticState): void {
    if (buffer.length === 0) return;
    try {
      let prevState: RunState | null = null;
      const rebuilt: (TimedSnapshotState & { snap: ViewSnapshot })[] = [];
      for (const entry of buffer) {
        const nextState = applyStaticAndSnapshot(prevState, staticState, entry.snap);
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

  function reject(reason: GuestRejectReason, detail?: string): void {
    if (left || rejected) return;
    rejected = true;
    stopHandshakeTimers();
    lobbyStatus = "error";
    lobbyError = detail ?? reason;
    emitLobby();
    try {
      opts.onRejected?.(reason, detail);
    } catch {
      // ignore callback errors
    }
    void leave().catch(() => {});
  }

  function handleHostLeft(): void {
    if (left || hostLeftHandled) return;
    hostLeftHandled = true;
    stopHandshakeTimers();
    lobbyStatus = "error";
    lobbyError = "Host left the game";
    resetRunState();
    roster = roster.map((entry) => (entry.isHost ? { ...entry, connected: false } : entry));
    clearStoredToken(effectiveRoomId);
    emitLobby();
    try {
      opts.onHostLeft?.();
    } catch {
      // ignore callback errors
    }
  }

  function sendHello(): void {
    if (left) return;
    const message: HelloMessage = {
      t: "hello",
      name: localLabel,
      penguins: localPenguins,
      resumeToken,
    };
    safeSend(helloAction, message, hostPeerId ?? undefined);
  }

  // -------------------------------------------------------- message handlers
  function handleWelcome(raw: unknown, fromPeerId: string): void {
    if (left || rejected) return;
    if (hostPeerId && fromPeerId && fromPeerId !== hostPeerId) return;
    const parsed = parseWelcomeResponse(raw);
    if (!parsed) return;
    if (!parsed.ok) {
      reject(parsed.reason);
      return;
    }
    const hostId = parsed.hostPeerId || fromPeerId;
    if (!hostId) return;
    hostPeerId = hostId;
    accepted = true;
    lobbyStatus = "connected";
    lobbyError = null;
    stopHandshakeTimers();
    localIds =
      parsed.you.penguinIds.length > 0
        ? parsed.you.penguinIds
        : deriveLocalIds(parsed.roster, selfPeerId);
    roster = parsed.roster;
    if (localIds.length === 0) localIds = deriveLocalIds(roster, selfPeerId);
    emitLobby();
  }

  function handleParty(raw: unknown, fromPeerId: string): void {
    if (left || rejected) return;
    if (!isRecord(raw) || raw.t !== "party") return;
    if (!fromPeerId) return;
    if (hostPeerId && fromPeerId !== hostPeerId) return;
    if (!hostPeerId) hostPeerId = fromPeerId;
    updateRoster(raw.roster);
    emitLobby();
  }

  function handlePhase(raw: unknown, fromPeerId: string): void {
    if (left || rejected) return;
    if (!isRecord(raw) || raw.t !== "phase") return;
    if (!fromPeerId) return;
    if (hostPeerId && fromPeerId !== hostPeerId) return;
    if (!hostPeerId) hostPeerId = fromPeerId;
    const kind = raw.kind;

    if (kind === "run-start") {
      const staticState = parseRunStaticState(raw.static);
      if (!staticState) return;
      resetRunState();
      currentStatic = staticState;
      applyLocalIdsFromStatic(staticState);
      if (raw.roster !== undefined) updateRoster(raw.roster);
      const snap = raw.snapshot !== undefined ? parseViewSnapshot(raw.snapshot) : null;
      if (snap) applySnapshot(snap, localNow());
      emitLobby();
      return;
    }

    if (kind === "update") {
      if (raw.roster !== undefined) updateRoster(raw.roster);
      const staticState = raw.static !== undefined ? parseRunStaticState(raw.static) : null;
      const snap = raw.snapshot !== undefined ? parseViewSnapshot(raw.snapshot) : null;
      if (staticState) {
        currentStatic = staticState;
        applyLocalIdsFromStatic(staticState);
        awaitingStructuralSnapshot = true;
        if (!snap) rebuildBufferWithStatic(staticState);
      } else if (raw.static !== undefined) {
        // malformed static payload — ignore update
        return;
      }
      if (snap) {
        if (!currentStatic) return;
        applySnapshot(snap, localNow());
      }
      emitLobby();
      return;
    }

    if (kind === "to-lobby") {
      resetRunState();
      if (raw.roster !== undefined) updateRoster(raw.roster);
      // Fresh resume token for the next run; clear the old run's token first.
      clearStoredToken(effectiveRoomId);
      resumeToken = makeResumeToken();
      writeStoredToken(effectiveRoomId, resumeToken);
      const ids = deriveLocalIds(roster, selfPeerId);
      if (ids.length > 0) localIds = ids;
      emitLobby();
      try {
        opts.onToLobby?.(rosterView());
      } catch {
        // ignore callback errors
      }
      sendHello();
      return;
    }
  }

  // -------------------------------------------------------------- wire actions
  welcomeAction.onMessage((data, context) => {
    safe(() => handleWelcome(data, context?.peerId ?? ""));
  });

  partyAction.onMessage((data, context) => {
    safe(() => handleParty(data, context?.peerId ?? ""));
  });

  phaseAction.onMessage((data, context) => {
    safe(() => handlePhase(data, context?.peerId ?? ""));
  });

  snapshotAction.onMessage((data, context) => {
    safe(() => {
      if (left || rejected) return;
      const peerId = context?.peerId ?? "";
      if (!hostPeerId || peerId !== hostPeerId) return;
      if (!currentStatic) return;
      const bytes = normalizeBinary(data);
      if (!bytes || bytes.byteLength === 0) return;
      const snap = decodeSnapshot(bytes);
      if (!snap) return;
      applySnapshot(snap, localNow());
    });
  });

  room.onPeerJoin((context) => {
    safe(() => {
      if (left || rejected || hostLeftHandled) return;
      const peerId = context?.peerId ?? "";
      if (!peerId || peerId === selfPeerId) return;
      // Once welcomed in the lobby/run, other guests joining are none of our
      // business (the host already knows us); only a (re)joining host matters.
      if (accepted && hostPeerId && peerId !== hostPeerId) return;
      sendHello();
    });
  });

  room.onPeerLeave((context) => {
    safe(() => {
      if (left) return;
      const peerId = context?.peerId ?? "";
      if (!peerId) return;
      if (hostPeerId && peerId === hostPeerId) handleHostLeft();
    });
  });

  room.onError((error) => {
    safe(() => {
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
        try {
          opts.onConnectionIssue?.("reconnecting");
        } catch {
          // ignore
        }
        return;
      }
      if (
        code === "relay-failed" ||
        code === "peer-connect-failed" ||
        code === "handshake-failed" ||
        code === "decrypt-failed"
      ) {
        try {
          opts.onConnectionIssue?.("reconnecting");
        } catch {
          // ignore
        }
        return;
      }
      try {
        opts.onConnectionIssue?.("lost");
      } catch {
        // ignore
      }
    });
  });

  // ------------------------------------------------------------ public methods
  function getLocalIds(): number[] {
    return [...localIds];
  }

  function setLocalParty(label: string, penguins: NetPenguinSpec[]): void {
    if (left || rejected) return;
    localLabel = sanitizeName(label, localLabel);
    localPenguins = sanitizeLocalPenguins(penguins, localLabel);
    if (runActive) return; // names locked during run
    if (!accepted) return;
    sendHello();
  }

  function sendInputs(entries: InputEntry[]): void {
    if (left || rejected || !hostPeerId) return;
    try {
      const bytes = encodeInputs(entries);
      safeSend(inputAction, bytes, hostPeerId);
    } catch {
      // ignore
    }
  }

  function sampleState(nowMs: number): RunState | null {
    if (left || rejected || !runActive || buffer.length === 0) return null;
    try {
      return sampleTimedStates(buffer, nowMs);
    } catch {
      return latestApplied;
    }
  }

  function drainEvents(): SimEvent[] {
    if (pendingEvents.length === 0) return [];
    return pendingEvents.splice(0, pendingEvents.length);
  }

  function requestLobby(): void {
    if (left || rejected) return;
    const message: PhaseMessage = { t: "phase", kind: "to-lobby" };
    safeSend(phaseAction, message, hostPeerId ?? undefined);
  }

  function leave(): Promise<void> {
    if (leavePromise) return leavePromise;
    left = true;
    stopHandshakeTimers();
    clearStoredToken(effectiveRoomId);
    leavePromise = (async () => {
      try {
        await room.leave();
      } catch {
        // ignore
      }
    })();
    return leavePromise;
  }

  const timeoutRaw = opts.welcomeTimeoutMs;
  const timeoutMs =
    typeof timeoutRaw === "number" && Number.isFinite(timeoutRaw) && timeoutRaw > 0
      ? timeoutRaw
      : DEFAULT_WELCOME_TIMEOUT_MS;

  emitLobby();
  stopHandshakeTimers();
  welcomeTimer = setTimeout(() => {
    welcomeTimer = null;
    if (!accepted && !rejected && !left) reject("timeout");
  }, timeoutMs);
  sendHello();
  startHelloRetryTimer();

  const guestNet: GuestNet = {
    get roomId() {
      return effectiveRoomId;
    },
    get selfPeerId() {
      return selfPeerId;
    },
    get hostPeerId() {
      return hostPeerId;
    },
    set hostPeerId(value: string | null) {
      hostPeerId = value;
    },
    getLobby,
    getLocalIds,
    setLocalParty,
    sendInputs,
    sampleState,
    drainEvents,
    leave,
    requestLobby,
  };

  return guestNet;
}
