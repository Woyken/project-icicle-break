/**
 * Hostless online multiplayer state: Solid signals + actions wrapping the
 * peer-to-peer PeerNet session (src/net/peerSession.ts).
 *
 * Every device is an equal peer. Any peer can create/join a room, edit its
 * party, start a run, and return the room to the lobby after results. During a
 * run one peer temporarily drives the simulation as leader; if it leaves or
 * reloads, a remaining peer takes over automatically, and the reloaded page
 * rejoins the same room and resumes the run.
 */

import { createSignal } from "solid-js";
import { toDataURL as qrToDataURL } from "qrcode";
import {
  clearActivePeerSession,
  clearSavedPeerRun,
  createPeerNet,
  loadActivePeerSession,
  loadSavedPeerRun,
  type NetPeerLobby,
  type PeerNet,
  type PeerRejectReason,
  type PeerRunContext,
} from "../net/peerSession";
import type { NetRosterEntry } from "../net/protocol";
import { buildJoinUrl, parseRoomFromSearch, sanitizeRoomId } from "../net/room";
import { createRun } from "../sim/createRun";
import * as audioBridge from "./audioBridge";
import { ensureLocalSeat, partyForRun, replaceParty, screen, setScreen } from "./appState";
import {
  createFailedModal,
  generateQrDataUrl,
  joinCodeError,
  modalOkEffect,
  netStatusLine,
  normalizeJoinCode,
  rejectModal,
  type NetBusy,
  type SystemModalModel,
} from "./netHelpers";
import { session } from "./session";

export type NetMode = "local" | "peer";

export interface NetLobbyState {
  role: "peer";
  status: "connecting" | "connected" | "error";
  roomId: string;
  /** Shareable invite URL (origin + pathname + ?room=…). */
  link: string;
  /** PNG data URL for the invite link QR (null until generated / if generation failed). */
  qrDataUrl: string | null;
  devices: NetRosterEntry[];
  selfPeerId: string;
  /** Current temporary simulation leader inside a run (null in the lobby). */
  leaderId: string | null;
  leaderEpoch: number;
  error: string | null;
  /** True while another run is active and this peer is waiting in the lobby. */
  gameInProgress: boolean;
  selfReady: boolean;
  readyCount: number;
  requiredReady: number;
  countdownRemainingMs: number | null;
  countdownInitiatorId: string | null;
  totalPenguins: number;
}

export interface DebugNetInfo {
  mode: NetMode;
  roomId: string;
  link: string;
  status: NetLobbyState["status"];
  selfPeerId: string;
  leaderId: string | null;
  leaderEpoch: number;
  error: string | null;
  statusLine: string;
  totalPenguins: number;
  qrReady: boolean;
  devices: NetRosterEntry[];
  gameInProgress: boolean;
  selfReady: boolean;
  readyCount: number;
  requiredReady: number;
  countdownRemainingMs: number | null;
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

const [netMode, setNetMode] = createSignal<NetMode>("local");
const [netLobby, setNetLobby] = createSignal<NetLobbyState | null>(null);
const [netBusy, setNetBusy] = createSignal<NetBusy>("idle");
const [netJoinError, setNetJoinError] = createSignal<string | null>(null);
const [systemModal, setSystemModal] = createSignal<SystemModalModel | null>(null);
const [connectionIssue, setConnectionIssue] = createSignal<"reconnecting" | "lost" | null>(null);
const [lobbyRequested, setLobbyRequested] = createSignal(false);
const [qrDataUrl, setQrDataUrl] = createSignal<string | null>(null);

export { connectionIssue, lobbyRequested, netBusy, netJoinError, netLobby, netMode, systemModal };

// ---------------------------------------------------------------------------
// Non-reactive handles
// ---------------------------------------------------------------------------

let peerNet: PeerNet | null = null;
let netToken = 0;
let partySyncTimer: ReturnType<typeof setTimeout> | null = null;
let qrLink: string | null = null;
let qrToken = 0;
let pendingPeerRun: PeerRunContext | null = null;

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string") return error;
  return "";
}

function clearPartySyncTimer(): void {
  if (partySyncTimer !== null) {
    clearTimeout(partySyncTimer);
    partySyncTimer = null;
  }
}

/** Mirror the active room into `?room=<id>` so reload/share keeps the same room. */
function syncRoomToUrl(roomId: string | null): void {
  try {
    if (typeof window === "undefined" || !window.history?.replaceState) return;
    const url = new URL(window.location.href);
    if (roomId) url.searchParams.set("room", roomId);
    else url.searchParams.delete("room");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // history/URL unavailable — keep going without touching the address bar
  }
}

function qrLinkFor(roomId: string): string {
  try {
    return buildJoinUrl(roomId);
  } catch {
    if (typeof location !== "undefined") {
      return `${location.origin}${location.pathname}?room=${encodeURIComponent(roomId)}`;
    }
    return `?room=${encodeURIComponent(roomId)}`;
  }
}

function ensureQr(link: string): void {
  if (qrLink === link) return;
  qrLink = link;
  const token = ++qrToken;
  setQrDataUrl(null);
  void generateQrDataUrl(link, (text, options) => qrToDataURL(text, options)).then((url) => {
    if (token !== qrToken) return;
    setQrDataUrl(url);
    setNetLobby((prev) => (prev && prev.link === link ? { ...prev, qrDataUrl: url } : prev));
  });
}

function applyLobby(next: Omit<NetLobbyState, "qrDataUrl">): void {
  ensureQr(next.link);
  const qr = qrLink === next.link ? qrDataUrl() : null;
  setNetLobby({ ...next, qrDataUrl: qr });
}

function applyPeerLobby(view: NetPeerLobby): void {
  const link = qrLinkFor(view.roomId);
  applyLobby({
    role: "peer",
    status: view.status,
    roomId: view.roomId,
    link,
    devices: view.devices ?? [],
    selfPeerId: view.selfPeerId,
    leaderId: view.leaderId ?? null,
    leaderEpoch: view.leaderEpoch ?? 0,
    error: view.error ?? null,
    gameInProgress: view.gameInProgress === true,
    selfReady: view.selfReady === true,
    readyCount: view.readyCount ?? 0,
    requiredReady: view.requiredReady ?? 1,
    countdownRemainingMs: view.countdownRemainingMs ?? null,
    countdownInitiatorId: view.countdownInitiatorId ?? null,
    totalPenguins:
      view.totalPenguins ?? (view.devices ?? []).reduce((sum, d) => sum + d.penguins.length, 0),
  });
}

// ---------------------------------------------------------------------------
// Peer callbacks
// ---------------------------------------------------------------------------

function enterPeerRun(ctx: PeerRunContext): void {
  const net = peerNet;
  if (!net) {
    pendingPeerRun = ctx;
    return;
  }
  setLobbyRequested(false);
  setConnectionIssue(null);
  if (ctx.isLeader) {
    session.enterLeaderRun(ctx.state, net);
  } else {
    session.enterFollower(net, ctx.state);
  }
  setScreen("game");
}

function handlePeerRejected(reason: PeerRejectReason, detail?: string): void {
  netToken += 1;
  pendingPeerRun = null;
  teardownPeerNet();
  setNetMode("local");
  setNetLobby(null);
  setNetBusy("idle");
  setConnectionIssue(null);
  setLobbyRequested(false);
  setScreen("landing");
  setSystemModal(rejectModal(reason, detail));
}

function handlePeerToLobby(): void {
  pendingPeerRun = null;
  setLobbyRequested(false);
  setConnectionIssue(null);
  session.quit();
  setScreen("lobby");
  if (peerNet) {
    try {
      applyPeerLobby(peerNet.getLobby());
    } catch {
      // ignore
    }
  }
}

function handleCountdownComplete(): void {
  if (netMode() !== "peer" || !peerNet) return;
  if (screen() !== "lobby") return;
  if (peerNet.getRunMeta()) return;
  void startOnlineRun();
}

// ---------------------------------------------------------------------------
// Teardown / reset
// ---------------------------------------------------------------------------

function teardownPeerNet(): void {
  const net = peerNet;
  peerNet = null;
  if (!net) return;
  try {
    void Promise.resolve(net.leave()).catch(() => {});
  } catch {
    // ignore
  }
}

/** Tears down any room + net UI state without touching the current screen/session. */
export function resetNetState(): void {
  netToken += 1;
  pendingPeerRun = null;
  clearPartySyncTimer();
  teardownPeerNet();
  syncRoomToUrl(null);
  qrToken += 1;
  qrLink = null;
  setQrDataUrl(null);
  setNetMode("local");
  setNetLobby(null);
  setNetBusy("idle");
  setNetJoinError(null);
  setConnectionIssue(null);
  setLobbyRequested(false);
  setSystemModal(null);
}

/** Leaves the room (if any), cleans up the game session and returns to the landing screen. */
export function leaveRoomToLanding(): void {
  resetNetState();
  session.quit();
  setScreen("landing");
}

// ---------------------------------------------------------------------------
// Landing actions
// ---------------------------------------------------------------------------

function localPartySpec(explicit?: readonly { name: string; colorIndex: number }[]): {
  label: string;
  penguins: { name: string; colorIndex: number }[];
} {
  const source = explicit ?? partyForRun();
  const penguins = source.map((member) => ({
    name: member.name,
    colorIndex: member.colorIndex,
  }));
  return { label: penguins[0]?.name ?? "Penguin", penguins };
}

async function openPeerRoom(
  kind: "create" | "join" | "resume",
  roomId: string | undefined,
  resume?: {
    clientId: string;
    joinedAt: number;
    resumeToken: string;
    label: string;
    penguins: { name: string; colorIndex: number }[];
  },
): Promise<boolean> {
  if (netBusy() !== "idle" || netMode() !== "local") return false;
  setNetJoinError(null);
  setConnectionIssue(null);
  setSystemModal(null);
  setNetBusy(kind === "create" ? "creating" : "joining");
  const token = ++netToken;
  pendingPeerRun = null;

  // Opening/joining a room needs at least one local penguin; seat one on the
  // preferred control (gamepad → touch → WASD). Resume restores the saved party.
  const seated = kind !== "resume" ? ensureLocalSeat() : null;
  const local = localPartySpec(seated ? [seated] : undefined);
  const label = resume?.label ?? local.label;
  const penguins = resume?.penguins ?? local.penguins;
  if (resume) {
    // Restore the party that belonged to the room (including extra local penguins).
    replaceParty(resume.penguins);
  }

  try {
    const net = await createPeerNet({
      mode: kind,
      roomId,
      label,
      penguins,
      clientId: resume?.clientId,
      joinedAt: resume?.joinedAt,
      resumeToken: resume?.resumeToken,
      savedRun: kind === "resume" && roomId ? loadSavedPeerRun(roomId) : null,
      onLobbyChange: (view) => {
        if (token !== netToken) return;
        if (view.status === "connected") setConnectionIssue(null);
        applyPeerLobby(view);
      },
      onRejected: (reason, detail) => {
        if (token !== netToken) return;
        handlePeerRejected(reason, detail);
      },
      onRunEnter: (ctx) => {
        if (token !== netToken) return;
        enterPeerRun(ctx);
      },
      onLeaderChanged: (ctx) => {
        if (token !== netToken) return;
        if (peerNet) session.handleLeaderChanged(ctx);
      },
      onPeerLeftDuringRun: (clientId, penguinIds) => {
        if (token !== netToken) return;
        session.handlePeerLeftDuringRun(clientId, penguinIds);
      },
      onPeerResumed: (clientId, penguinIds) => {
        if (token !== netToken) return;
        session.handlePeerResumed(clientId, penguinIds);
      },
      onToLobby: () => {
        if (token !== netToken) return;
        handlePeerToLobby();
      },
      onCountdownComplete: () => {
        if (token !== netToken) return;
        handleCountdownComplete();
      },
      onConnectionIssue: (status) => {
        if (token === netToken) setConnectionIssue(status);
      },
    });
    if (token !== netToken) {
      try {
        void Promise.resolve(net.leave()).catch(() => {});
      } catch {
        // ignore
      }
      return false;
    }
    peerNet = net;
    setNetMode("peer");
    syncRoomToUrl(net.roomId);
    setNetBusy("idle");
    applyPeerLobby(net.getLobby());
    audioBridge.playUiSfx("ui_confirm");

    const pending = pendingPeerRun;
    pendingPeerRun = null;
    if (pending) {
      enterPeerRun(pending);
    } else {
      setScreen("lobby");
    }
    try {
      applyPeerLobby(net.getLobby());
    } catch {
      // ignore
    }
    return true;
  } catch (error) {
    if (token === netToken) {
      setNetBusy("idle");
      setNetMode("local");
      setNetLobby(null);
      setScreen("landing");
      setSystemModal(
        kind === "create"
          ? createFailedModal(errorMessage(error))
          : rejectModal("error", errorMessage(error)),
      );
    }
    return false;
  }
}

/** Landing "Create room": opens a new hostless P2P room and enters the lobby. */
export async function createRoom(): Promise<boolean> {
  return openPeerRoom("create", undefined);
}

/** Landing "Join": validates the code and joins the hostless P2P room. */
export async function joinRoom(rawCode: string): Promise<boolean> {
  if (netBusy() !== "idle" || netMode() !== "local") return false;
  const problem = joinCodeError(rawCode);
  const code = normalizeJoinCode(rawCode) ?? (sanitizeRoomIdSafe(rawCode) || null);
  if (!code) {
    setNetJoinError(problem);
    return false;
  }
  return openPeerRoom("join", code);
}

/** Boot hook: silently reconnect to the room this tab was in before a page reload. */
export async function resumeActiveRoom(): Promise<boolean> {
  if (netBusy() !== "idle" || netMode() !== "local") return false;
  if (screen() !== "landing") return false;
  const saved = loadActivePeerSession();
  if (!saved) return false;
  // A fresh invite link in the same mobile tab must win over leftover
  // sessionStorage from an older room (incognito/new tab has none, which hid this).
  const invitedRoom = parseRoomFromSearch();
  if (invitedRoom && invitedRoom !== saved.roomId) {
    clearActivePeerSession();
    clearSavedPeerRun(saved.roomId);
    return false;
  }
  return openPeerRoom("resume", saved.roomId, {
    clientId: saved.clientId,
    joinedAt: saved.joinedAt,
    resumeToken: saved.resumeToken,
    label: saved.label,
    penguins: saved.penguins,
  });
}

function sanitizeRoomIdSafe(raw: string): string | null {
  try {
    return sanitizeRoomId(raw);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Lobby actions
// ---------------------------------------------------------------------------

function pushLocalPartyToNet(): void {
  if (!peerNet) return;
  const { label, penguins } = localPartySpec();
  try {
    peerNet.setLocalParty(label, penguins);
  } catch {
    // Room already closed — nothing to sync.
  }
}

/** Pushes this device's party (names + penguins) to the room. */
export function syncLocalParty(): void {
  clearPartySyncTimer();
  queueMicrotask(pushLocalPartyToNet);
}

/** Debounced sync for live name typing; add/remove/blur call syncLocalParty() directly. */
export function schedulePartySync(): void {
  if (!peerNet) return;
  clearPartySyncTimer();
  partySyncTimer = setTimeout(() => {
    partySyncTimer = null;
    syncLocalParty();
  }, 220);
}

/** Lobby ready/start vote toggle (checkmark on this device's card). */
export function setOnlineReady(ready: boolean): void {
  if (netMode() !== "peer" || !peerNet) return;
  try {
    peerNet.setReady(ready);
  } catch {
    // room gone
  }
}

/** Any peer: starts a run for everyone in the room (countdown completion / "Play again"). */
export async function startOnlineRun(): Promise<boolean> {
  if (!peerNet || netMode() !== "peer") return false;
  syncLocalParty();
  await Promise.resolve();
  await Promise.resolve();
  if (!peerNet || netMode() !== "peer") return false;
  let runPlayers: { id: number; peerId: string; name: string; colorIndex: number }[] = [];
  try {
    runPlayers = peerNet.getRunPlayers();
  } catch {
    runPlayers = [];
  }
  if (runPlayers.length === 0) return false;
  const players = runPlayers.map((player) => ({
    name: player.name,
    colorIndex: player.colorIndex,
  }));
  const state = createRun({ players });
  session.startLeaderRun(state, peerNet);
  setLobbyRequested(false);
  audioBridge.playUiSfx("ui_confirm");
  setScreen("game");
  return true;
}

/** Any peer, after results: ask the room to return to the lobby (same room). */
export function returnToLobby(): void {
  const net = peerNet;
  if (netMode() === "peer" && net && net.getRunMeta()) {
    net.requestLobby();
  }
  // Normally PeerNet's onToLobby callback already switched this page; the
  // fallback guarantees the local UI leaves the run even if the callback was missed.
  if (screen() !== "lobby") {
    handlePeerToLobby();
  }
}

/** Local mode: quit the run to the lobby. Online: leave the room to the title. */
export function quitRunToLobby(): void {
  if (netMode() === "peer") {
    leaveRoomToLanding();
    return;
  }
  session.quit();
  setScreen("lobby");
}

// ---------------------------------------------------------------------------
// System modal + debug helpers
// ---------------------------------------------------------------------------

/** OK on the global system modal: dismisses it and returns to landing when needed. */
export function confirmSystemModal(): void {
  const modal = systemModal();
  if (!modal) return;
  setSystemModal(null);
  if (modalOkEffect(modal) === "to-landing") {
    leaveRoomToLanding();
  }
}

export function netStatusText(
  lobby: NetLobbyState,
  localCount: number,
  remoteCount: number,
): string {
  return netStatusLine({
    role: "peer",
    status: lobby.status,
    deviceCount: lobby.devices.length,
    penguinCount: localCount + remoteCount,
    error: lobby.error,
  });
}

/** Read-only snapshot for `window.__ICICLE__.getNet()` / `getUi()` (null outside rooms). */
export function getNetInfo(): DebugNetInfo | null {
  const lobby = netLobby();
  if (!lobby) return null;
  const remote = lobby.devices
    .filter((device) => device.peerId !== lobby.selfPeerId)
    .reduce((sum, device) => sum + device.penguins.length, 0);
  const own = partyForRun().length;
  return {
    mode: netMode(),
    roomId: lobby.roomId,
    link: lobby.link,
    status: lobby.status,
    selfPeerId: lobby.selfPeerId,
    leaderId: lobby.leaderId,
    leaderEpoch: lobby.leaderEpoch,
    error: lobby.error,
    statusLine: netStatusText(lobby, own, remote),
    totalPenguins: lobby.devices.reduce((sum, device) => sum + device.penguins.length, 0),
    qrReady: lobby.qrDataUrl !== null,
    gameInProgress: lobby.gameInProgress,
    selfReady: lobby.selfReady,
    readyCount: lobby.readyCount,
    requiredReady: lobby.requiredReady,
    countdownRemainingMs: lobby.countdownRemainingMs,
    devices: lobby.devices.map((device) => ({
      ...device,
      penguins: device.penguins.map((penguin) => ({ ...penguin })),
    })),
  };
}

export function clearJoinError(): void {
  if (netJoinError() !== null) setNetJoinError(null);
}

/** Raw typed code validation helper for the landing input (shown inline). */
export function setJoinError(message: string | null): void {
  setNetJoinError(message);
}

// Re-exported so callers/tests can clear persisted resume data explicitly.
export { clearActivePeerSession, clearSavedPeerRun };
