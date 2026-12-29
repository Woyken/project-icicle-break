/**
 * Authoritative host networking session (docs/mp-contract.md).
 *
 * Wraps a Trystero room (opened via room.ts) with the host-side protocol:
 * hello/welcome/party/phase JSON actions + binary snapshot/input actions.
 * All handlers are defensive: malformed messages are ignored or rejected and
 * no exception escapes into Trystero's emitter.
 */

import type { MessageAction } from "trystero";
import type { PlayerInput, RunState } from "../sim/types";
import {
  buildStaticState,
  buildViewSnapshot,
  decodeInputs,
  encodeSnapshot,
  normalizeBinary,
  parseHello,
  parsePenguinSpecs,
  sanitizeLocalPenguins,
  sanitizeName,
  type HelloMessage,
  type InputEntry,
  type NetPenguinSpec,
  type NetRosterEntry,
  type NetRunStatus,
  type PartyMessage,
  type PhaseMessage,
  type RunStaticState,
  type ViewSnapshot,
  type WelcomeMessage,
} from "./protocol";
import { generateRoomId, MAX_ROOM_USERS, openRoom, sanitizeRoomId } from "./room";

export interface HostNetOptions {
  /** Default generateRoomId(). */
  roomId?: string;
  /** Host device/player display name. */
  label: string;
  /** Host local penguins (>=1). */
  penguins: NetPenguinSpec[];
  onLobbyChange?: (lobby: NetLobbyView) => void;
  onPeerLeftDuringRun?: (peerId: string, penguinIds: number[]) => void;
  onPeerResumed?: (peerId: string, penguinIds: number[]) => void;
  /** Guest pressed Back to lobby after results. */
  onGuestRequestLobby?: () => void;
  onError?: (info: { code: string; message: string }) => void;
}

export interface NetLobbyView {
  role: "host";
  roomId: string;
  hostPeerId: string;
  selfPeerId: string;
  status: "connecting" | "hosting" | "connected" | "error";
  devices: NetRosterEntry[];
  totalPenguins: number;
  error: string | null;
}

export interface HostNet {
  readonly roomId: string;
  readonly hostPeerId: string;
  getLobby(): NetLobbyView;
  /** Lobby edits / before run; updates roster & broadcasts party. */
  setLocalParty(label: string, penguins: NetPenguinSpec[]): void;
  /** Roster order (host first, guests in join order), ids 1..N. */
  getRunPlayers(): { id: number; peerId: string; name: string; colorIndex: number }[];
  getLocalPenguinIds(): number[];
  /** runId++, freezes roster ids, stores mapping peer→ids, sends phase run-start + snapshot. */
  startRun(state: RunState): void;
  /** Called when structuralSignature changes / phase change: sends phase kind:"update" (+ snapshot if given). */
  syncStructure(state: RunState, snapshot?: ViewSnapshot): void;
  /** Binary action; default broadcast to all guests. */
  sendSnapshot(state: RunState, snapshot: ViewSnapshot, targetPeerId?: string): void;
  /** Latest validated guest inputs (only ids owned by that peer); host merges with local inputs. */
  getRemoteInputs(): Record<number, PlayerInput>;
  /** Handler for guest "to-lobby" request → calls onGuestRequestLobby. */
  requestLobbyFromGuest(peerId: string): void;
  /** Remove a still-disconnected guest device + free its penguin slots, broadcast party. */
  expireDisconnected(peerId: string): void;
  /** End run, clear assignments, broadcast phase kind:"to-lobby" with current lobby roster, emit lobby. */
  sendToLobby(state?: RunState): void;
  leave(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Pure roster/input helpers (unit-tested without WebRTC)
// ---------------------------------------------------------------------------

export interface RosterDevice {
  peerId: string;
  label: string;
  isHost: boolean;
  connected: boolean;
  penguins: NetRosterEntry["penguins"];
  resumeToken: string | null;
}

export interface RunPlayerRow {
  id: number;
  peerId: string;
  name: string;
  colorIndex: number;
}

/** Renumbers penguinIds sequentially in roster order (lobby). Mutates in place. */
export function renumberLobbyPenguins(
  devices: readonly { penguins: { penguinId: number | null }[] }[],
): void {
  let nextId = 1;
  for (const device of devices) {
    for (const penguin of device.penguins) {
      penguin.penguinId = nextId;
      nextId += 1;
    }
  }
}

/** Roster order (host first, connected guests in join order), ids 1..N. */
export function collectRunPlayers(devices: readonly RosterDevice[]): RunPlayerRow[] {
  const players: RunPlayerRow[] = [];
  let nextId = 1;
  for (const device of devices) {
    if (!device.isHost && !device.connected) continue;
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

/** Freezes run ids 1..N onto roster penguins, returning peer→ids and id→peer maps. */
export function freezeRunAssignments(devices: RosterDevice[]): {
  assignments: Record<string, number[]>;
  penguinPeer: Record<number, string>;
} {
  const assignments: Record<string, number[]> = {};
  const penguinPeer: Record<number, string> = {};
  let nextId = 1;
  for (const device of devices) {
    if (!device.isHost && !device.connected) continue;
    const ids: number[] = [];
    for (const penguin of device.penguins) {
      if (nextId > 6) break;
      penguin.penguinId = nextId;
      ids.push(nextId);
      penguinPeer[nextId] = device.peerId;
      nextId += 1;
    }
    if (ids.length > 0) assignments[device.peerId] = ids;
  }
  return { assignments, penguinPeer };
}

export function isPenguinOwnedBy(
  assignments: Record<string, number[]>,
  peerId: string,
  penguinId: number,
): boolean {
  const ids = assignments[peerId];
  return Array.isArray(ids) && ids.includes(penguinId);
}

/** Filters decoded input entries to those owned by the peer and clamps values. */
export function sanitizeRemoteInputs(
  entries: readonly InputEntry[],
  ownedIds: readonly number[],
): Record<number, PlayerInput> {
  const out: Record<number, PlayerInput> = {};
  const owned = new Set(ownedIds);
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

/** Normalises host options into a always-valid local party. */
export function normalizeHostParty(
  label: string,
  penguins: NetPenguinSpec[],
): {
  label: string;
  penguins: NetPenguinSpec[];
} {
  const safeLabel = sanitizeName(label, "Host");
  const fallback = parsePenguinSpecs(penguins);
  return {
    label: safeLabel,
    penguins: fallback ?? sanitizeLocalPenguins(penguins, safeLabel),
  };
}

// ---------------------------------------------------------------------------
// createHostNet
// ---------------------------------------------------------------------------

export async function createHostNet(opts: HostNetOptions): Promise<HostNet> {
  const initial = normalizeHostParty(opts.label, opts.penguins);
  const requestedRoomId =
    typeof opts.roomId === "string" && opts.roomId.trim().length > 0
      ? (sanitizeRoomId(opts.roomId) ?? generateRoomId())
      : generateRoomId();

  const { room, self } = await openRoom(requestedRoomId, true);

  const selfPeerId = self.peerId;
  const effectiveRoomId = self.roomId || requestedRoomId;

  let left = false;
  let leavePromise: Promise<void> | null = null;
  let lobbyStatus: NetLobbyView["status"] = "connecting";
  let lobbyError: string | null = null;

  let devices: RosterDevice[] = [
    {
      peerId: selfPeerId,
      label: initial.label,
      isHost: true,
      connected: true,
      penguins: initial.penguins.map((p) => ({
        name: p.name,
        colorIndex: p.colorIndex,
        penguinId: null,
      })),
      resumeToken: null,
    },
  ];
  renumberLobbyPenguins(devices);

  let runActive = false;
  let runId = 0;
  let assignments: Record<string, number[]> = {};
  let penguinPeer: Record<number, string> = {};
  let lastState: RunState | null = null;
  let lastStatic: RunStaticState | null = null;
  let lastSnapshot: ViewSnapshot | null = null;
  let remoteInputs: Record<number, PlayerInput> = {};

  // ------------------------------------------------------------ action setup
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
      // Never let a send failure escape a handler.
    }
  }

  function rosterView(): NetRosterEntry[] {
    return devices.map((device) => ({
      peerId: device.peerId,
      label: device.label,
      isHost: device.isHost,
      connected: device.connected,
      penguins: device.penguins.map((p) => ({
        name: p.name,
        colorIndex: p.colorIndex,
        penguinId: p.penguinId,
      })),
    }));
  }

  function totalPenguins(): number {
    let total = 0;
    for (const device of devices) total += device.penguins.length;
    return total;
  }

  function currentRunStatus(): NetRunStatus {
    if (!runActive) return "lobby";
    return lastState?.phase === "results" ? "results" : "run";
  }

  function getLobby(): NetLobbyView {
    return {
      role: "host",
      roomId: effectiveRoomId,
      hostPeerId: selfPeerId,
      selfPeerId,
      status: lobbyStatus,
      devices: rosterView(),
      totalPenguins: totalPenguins(),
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

  function broadcastParty(): void {
    const message: PartyMessage = {
      t: "party",
      hostPeerId: selfPeerId,
      roster: rosterView(),
      status: currentRunStatus(),
    };
    safeSend(partyAction, message);
  }

  function broadcastPhase(message: PhaseMessage): void {
    safeSend(phaseAction, message);
  }

  function sendWelcome(peerId: string, message: WelcomeMessage): void {
    safeSend(welcomeAction, message, peerId);
  }

  function sendPhaseTo(peerId: string, message: PhaseMessage): void {
    safeSend(phaseAction, message, peerId);
  }

  function sendSnapshotBytes(snapshot: ViewSnapshot, targetPeerId?: string): void {
    try {
      const bytes = encodeSnapshot(snapshot);
      safeSend(snapshotAction, bytes, targetPeerId);
    } catch {
      // ignore codec errors
    }
  }

  function statusAfterPeers(): void {
    if (lobbyStatus === "error") return;
    lobbyStatus = devices.some((d) => !d.isHost && d.connected) ? "connected" : "hosting";
  }

  function removeDevice(device: RosterDevice): void {
    const index = devices.indexOf(device);
    if (index >= 0) devices.splice(index, 1);
    const ids = assignments[device.peerId];
    if (ids) {
      for (const id of ids) {
        delete penguinPeer[id];
        delete remoteInputs[id];
      }
      delete assignments[device.peerId];
    }
  }

  // ------------------------------------------------------------- run control
  function getRunPlayers(): RunPlayerRow[] {
    return collectRunPlayers(devices);
  }

  function getLocalPenguinIds(): number[] {
    const host = devices[0];
    if (!host) return [];
    const ids: number[] = [];
    for (const p of host.penguins) {
      if (typeof p.penguinId === "number" && Number.isFinite(p.penguinId)) ids.push(p.penguinId);
    }
    if (ids.length === host.penguins.length) return ids;
    // Fallback: host is first in roster order, so ids are 1..count.
    return host.penguins.map((_, index) => index + 1);
  }

  function startRun(state: RunState): void {
    if (left) return;
    try {
      // A fresh run does not carry over guests that vanished during the last run.
      devices = devices.filter((d) => d.isHost || d.connected);
      runId += 1;
      const frozen = freezeRunAssignments(devices);
      assignments = frozen.assignments;
      penguinPeer = frozen.penguinPeer;
      remoteInputs = {};
      runActive = true;
      lastState = state;
      const staticState = buildStaticState(state, runId, penguinPeer);
      const snapshot = buildViewSnapshot(state, []);
      lastStatic = staticState;
      lastSnapshot = snapshot;
      lobbyError = null;
      statusAfterPeers();
      broadcastParty();
      broadcastPhase({
        t: "phase",
        kind: "run-start",
        static: staticState,
        snapshot,
        roster: rosterView(),
      });
      emitLobby();
    } catch {
      // ignore malformed state
    }
  }

  function syncStructure(state: RunState, snapshot?: ViewSnapshot): void {
    if (left || !runActive) return;
    try {
      lastState = state;
      const staticState = buildStaticState(state, runId, penguinPeer);
      lastStatic = staticState;
      if (snapshot) lastSnapshot = snapshot;
      const message: PhaseMessage = {
        t: "phase",
        kind: "update",
        static: staticState,
        roster: rosterView(),
      };
      if (snapshot) message.snapshot = snapshot;
      broadcastPhase(message);
    } catch {
      // ignore
    }
  }

  function sendSnapshot(state: RunState, snapshot: ViewSnapshot, targetPeerId?: string): void {
    if (left) return;
    lastState = state;
    lastSnapshot = snapshot;
    sendSnapshotBytes(snapshot, targetPeerId);
  }

  function requestLobbyFromGuest(peerId: string): void {
    if (left || typeof peerId !== "string") return;
    const device = devices.find((d) => !d.isHost && d.peerId === peerId);
    if (!device || !device.connected) return;
    try {
      opts.onGuestRequestLobby?.();
    } catch {
      // ignore callback errors
    }
  }

  function expireDisconnected(peerId: string): void {
    if (left || typeof peerId !== "string") return;
    const device = devices.find((d) => !d.isHost && d.peerId === peerId);
    if (!device || device.connected) return;
    removeDevice(device);
    if (!runActive) renumberLobbyPenguins(devices);
    statusAfterPeers();
    broadcastParty();
    emitLobby();
  }

  function sendToLobby(state?: RunState): void {
    if (left) return;
    try {
      devices = devices.filter((d) => d.isHost || d.connected);
      runActive = false;
      assignments = {};
      penguinPeer = {};
      remoteInputs = {};
      lastState = state ?? null;
      lastStatic = null;
      lastSnapshot = null;
      renumberLobbyPenguins(devices);
      broadcastPhase({ t: "phase", kind: "to-lobby", roster: rosterView() });
      broadcastParty();
      statusAfterPeers();
      emitLobby();
    } catch {
      // ignore
    }
  }

  function setLocalParty(label: string, penguins: NetPenguinSpec[]): void {
    if (left || runActive) return;
    try {
      const host = devices[0];
      if (!host) return;
      const nextLabel = sanitizeName(label, host.label);
      const specs = sanitizeLocalPenguins(penguins, nextLabel);
      const others = totalPenguins() - host.penguins.length;
      const allowed = Math.max(1, Math.min(6, MAX_ROOM_USERS - Math.max(0, others)));
      const trimmed = specs.slice(0, allowed);
      const finalSpecs = trimmed.length > 0 ? trimmed : [specs[0]];
      host.label = nextLabel;
      host.penguins = finalSpecs.map((p) => ({
        name: p.name,
        colorIndex: p.colorIndex,
        penguinId: null,
      }));
      renumberLobbyPenguins(devices);
      lobbyError = null;
      windowStatusRefresh();
      broadcastParty();
      emitLobby();
    } catch {
      // ignore
    }
  }

  function windowStatusRefresh(): void {
    statusAfterPeers();
  }

  function resumeDevice(device: RosterDevice, newPeerId: string): void {
    const oldPeerId = device.peerId;
    const ids = assignments[oldPeerId] ?? [];
    if (oldPeerId !== newPeerId) {
      delete assignments[oldPeerId];
      assignments[newPeerId] = ids;
    }
    for (const id of ids) {
      penguinPeer[id] = newPeerId;
      delete remoteInputs[id];
    }
    device.peerId = newPeerId;
    device.connected = true;
    ids.forEach((id, index) => {
      const penguin = device.penguins[index];
      if (penguin) penguin.penguinId = id;
    });
    if (lastState && runActive) {
      try {
        lastStatic = buildStaticState(lastState, runId, penguinPeer);
      } catch {
        // keep previous static if rebuild fails
      }
    }
    statusAfterPeers();
    sendWelcome(newPeerId, {
      t: "welcome",
      ok: true,
      hostPeerId: selfPeerId,
      you: { peerId: newPeerId, penguinIds: [...ids] },
      roster: rosterView(),
      status: currentRunStatus(),
    });
    if (lastStatic) {
      sendPhaseTo(newPeerId, {
        t: "phase",
        kind: "run-start",
        static: lastStatic,
        ...(lastSnapshot ? { snapshot: lastSnapshot } : {}),
        roster: rosterView(),
      });
    }
    if (lastSnapshot) sendSnapshotBytes(lastSnapshot, newPeerId);
    broadcastParty();
    emitLobby();
    try {
      opts.onPeerResumed?.(newPeerId, [...ids]);
    } catch {
      // ignore callback errors
    }
  }

  // ------------------------------------------------------------- hello handler
  function handleHello(raw: unknown, peerId: string): void {
    if (left || !peerId || peerId === selfPeerId) return;
    const hello = parseHello(raw);
    if (!hello) {
      sendWelcome(peerId, { t: "welcome", ok: false, reason: "bad-hello" });
      return;
    }
    const existing = devices.find((d) => !d.isHost && d.peerId === peerId);

    if (runActive) {
      if (existing) {
        if (existing.connected) return; // party updates ignored while running
        if (
          hello.resumeToken &&
          existing.resumeToken &&
          hello.resumeToken === existing.resumeToken
        ) {
          resumeDevice(existing, peerId);
        } else {
          sendWelcome(peerId, { t: "welcome", ok: false, reason: "in-progress" });
        }
        return;
      }
      if (hello.resumeToken) {
        const resumable = devices.find(
          (d) =>
            !d.isHost &&
            !d.connected &&
            d.resumeToken !== null &&
            d.resumeToken === hello.resumeToken &&
            (assignments[d.peerId]?.length ?? 0) > 0,
        );
        if (resumable) {
          resumeDevice(resumable, peerId);
          return;
        }
      }
      sendWelcome(peerId, { t: "welcome", ok: false, reason: "in-progress" });
      return;
    }

    // Lobby
    if (existing) {
      // Party update from a connected guest: cap penguins to remaining room capacity.
      const others = totalPenguins() - existing.penguins.length;
      const allowed = Math.max(1, Math.min(6, MAX_ROOM_USERS - Math.max(0, others)));
      const nextSpecs = hello.penguins.slice(0, allowed);
      existing.label = hello.name;
      existing.penguins = nextSpecs.map((p) => ({
        name: p.name,
        colorIndex: p.colorIndex,
        penguinId: null,
      }));
      if (hello.resumeToken) existing.resumeToken = hello.resumeToken;
      renumberLobbyPenguins(devices);
      statusAfterPeers();
      broadcastParty();
      emitLobby();
      return;
    }

    const currentTotal = totalPenguins();
    if (devices.length >= MAX_ROOM_USERS || currentTotal + hello.penguins.length > 6) {
      sendWelcome(peerId, { t: "welcome", ok: false, reason: "room-full" });
      return;
    }

    const device: RosterDevice = {
      peerId,
      label: hello.name,
      isHost: false,
      connected: true,
      penguins: hello.penguins.map((p) => ({
        name: p.name,
        colorIndex: p.colorIndex,
        penguinId: null,
      })),
      resumeToken: hello.resumeToken ?? null,
    };
    devices.push(device);
    renumberLobbyPenguins(devices);
    const ids: number[] = [];
    for (const p of device.penguins) {
      if (typeof p.penguinId === "number") ids.push(p.penguinId);
    }
    lobbyError = null;
    statusAfterPeers();
    sendWelcome(peerId, {
      t: "welcome",
      ok: true,
      hostPeerId: selfPeerId,
      you: { peerId, penguinIds: ids },
      roster: rosterView(),
      status: currentRunStatus(),
    });
    broadcastParty();
    emitLobby();
  }

  // ------------------------------------------------------------ input handler
  function handleInput(raw: unknown, peerId: string): void {
    if (left || !peerId || peerId === selfPeerId) return;
    const owned = assignments[peerId];
    if (!owned || owned.length === 0) return;
    const bytes = normalizeBinary(raw);
    if (!bytes || bytes.byteLength === 0) return;
    const entries = decodeInputs(bytes);
    if (entries.length === 0) return;
    const validated = sanitizeRemoteInputs(entries, owned);
    for (const key of Object.keys(validated)) {
      const id = Number(key);
      const input = validated[id];
      if (input) remoteInputs[id] = input;
    }
  }

  // ------------------------------------------------------------ wire actions
  const safe = (fn: () => void): void => {
    try {
      fn();
    } catch {
      // Never throw out of a Trystero handler.
    }
  };

  helloAction.onMessage((data, context) => {
    safe(() => handleHello(data, context?.peerId ?? ""));
  });

  phaseAction.onMessage((data, context) => {
    safe(() => {
      const peerId = context?.peerId ?? "";
      if (left || !peerId || peerId === selfPeerId) return;
      if (!data || typeof data !== "object") return;
      const message = data as unknown as { t?: unknown; kind?: unknown };
      if (message.t !== "phase") return;
      if (message.kind === "to-lobby") requestLobbyFromGuest(peerId);
    });
  });

  inputAction.onMessage((data, context) => {
    safe(() => handleInput(data, context?.peerId ?? ""));
  });

  room.onPeerLeave((context) => {
    safe(() => {
      const peerId = context?.peerId ?? "";
      if (left || !peerId || peerId === selfPeerId) return;
      const device = devices.find((d) => !d.isHost && d.peerId === peerId);
      if (!device) return;
      if (runActive) {
        if (!device.connected) return;
        device.connected = false;
        const ids = assignments[peerId] ? [...assignments[peerId]] : [];
        for (const id of ids) delete remoteInputs[id];
        statusAfterPeers();
        broadcastParty();
        emitLobby();
        try {
          opts.onPeerLeftDuringRun?.(peerId, ids);
        } catch {
          // ignore callback errors
        }
      } else {
        removeDevice(device);
        renumberLobbyPenguins(devices);
        statusAfterPeers();
        broadcastParty();
        emitLobby();
      }
    });
  });

  room.onError((error) => {
    safe(() => {
      if (left) return;
      const code = typeof error?.code === "string" ? error.code : "error";
      const message =
        typeof error?.message === "string" && error.message.length > 0 ? error.message : code;
      lobbyError = message;
      if (code === "identity-failed" || code === "plugin-failed") {
        lobbyStatus = "error";
      }
      try {
        opts.onError?.({ code, message });
      } catch {
        // ignore callback errors
      }
      emitLobby();
    });
  });

  function leave(): Promise<void> {
    if (leavePromise) return leavePromise;
    left = true;
    leavePromise = (async () => {
      try {
        await room.leave();
      } catch {
        // ignore
      }
    })();
    return leavePromise;
  }

  // Room is open and actions are wired.
  lobbyStatus = "hosting";
  emitLobby();

  const hostNet: HostNet = {
    get roomId() {
      return effectiveRoomId;
    },
    get hostPeerId() {
      return selfPeerId;
    },
    getLobby,
    setLocalParty,
    getRunPlayers,
    getLocalPenguinIds,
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
    requestLobbyFromGuest,
    expireDisconnected,
    sendToLobby,
    leave,
  };

  return hostNet;
}
