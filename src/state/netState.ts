/**
 * Online multiplayer state for M3: Solid signals + actions wrapping the
 * src/net HostNet / GuestNet sessions (docs/mp-contract.md).
 *
 *  - Landing: createRoom() / joinRoom(code)
 *  - Lobby:   netLobby (room link, QR data URL, devices, status), syncLocalParty()
 *  - Host:    hostStartRun(), hostBackToLobby(), quitRunToLobby()
 *  - Guest:   onRunStart → session.enterGuest, onToLobby → lobby, requestLobbyFromGuest()
 *  - Modals:  host-left / room-full / join-failed via systemModal; connection banner
 *
 * Local play never touches this module (netMode stays "local").
 */

import { createSignal } from "solid-js";
import { toDataURL as qrToDataURL } from "qrcode";
import { joinGuestNet, type GuestNet, type NetGuestLobby } from "../net/guestSession";
import { createHostNet, type HostNet, type NetLobbyView } from "../net/hostSession";
import type { NetRosterEntry } from "../net/protocol";
import { buildJoinUrl, sanitizeRoomId } from "../net/room";
import { createRun } from "../sim/createRun";
import type { RunState } from "../sim/types";
import * as audioBridge from "./audioBridge";
import { partyForRun, screen, setScreen } from "./appState";
import {
  createFailedModal,
  generateQrDataUrl,
  hostLeftModal,
  joinCodeError,
  modalOkEffect,
  netStatusLine,
  normalizeJoinCode,
  rejectModal,
  type NetBusy,
  type NetRole,
  type RejectReason,
  type SystemModalModel,
} from "./netHelpers";
import { session } from "./session";

export type NetMode = NetRole;

export interface NetLobbyState {
  role: "host" | "guest";
  status: "connecting" | "hosting" | "connected" | "error";
  roomId: string;
  /** Shareable invite URL (origin + pathname + ?room=…). */
  link: string;
  /** PNG data URL for the invite link QR (null until generated / if generation failed). */
  qrDataUrl: string | null;
  devices: NetRosterEntry[];
  selfPeerId: string;
  hostPeerId: string | null;
  error: string | null;
}

export interface DebugNetInfo {
  mode: NetMode;
  roomId: string;
  link: string;
  status: NetLobbyState["status"];
  selfPeerId: string;
  hostPeerId: string | null;
  error: string | null;
  statusLine: string;
  totalPenguins: number;
  qrReady: boolean;
  devices: NetRosterEntry[];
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

let hostNet: HostNet | null = null;
let guestNet: GuestNet | null = null;
let hostToken = 0;
let guestToken = 0;
let partySyncTimer: ReturnType<typeof setTimeout> | null = null;
let qrLink: string | null = null;
let qrToken = 0;
let pendingGuestRun: RunState | null = null;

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

/** Generates the QR data URL once per invite link (cached across lobby updates). */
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

function applyHostLobby(view: NetLobbyView): void {
  const link = qrLinkFor(view.roomId);
  applyLobby({
    role: "host",
    status: view.status,
    roomId: view.roomId,
    link,
    devices: view.devices ?? [],
    selfPeerId: view.selfPeerId,
    hostPeerId: view.hostPeerId,
    error: view.error ?? null,
  });
}

function applyGuestLobby(view: NetGuestLobby): void {
  const link = qrLinkFor(view.roomId);
  applyLobby({
    role: "guest",
    status: view.status,
    roomId: view.roomId,
    link,
    devices: view.devices ?? [],
    selfPeerId: view.selfPeerId,
    hostPeerId: view.hostPeerId ?? null,
    error: view.error ?? null,
  });
}

// ---------------------------------------------------------------------------
// Host callbacks
// ---------------------------------------------------------------------------

function handleHostLobbyChange(view: NetLobbyView): void {
  if (netMode() !== "host" || !hostNet) return;
  applyHostLobby(view);
}

function handleHostPeerLeftDuringRun(peerId: string, penguinIds: number[]): void {
  session.handlePeerLeftDuringRun(peerId, penguinIds);
}

function handleHostPeerResumed(peerId: string, penguinIds: number[]): void {
  session.handlePeerResumed(peerId, penguinIds);
}

function handleHostError(info: { code: string; message: string }): void {
  if (netMode() !== "host") return;
  const existing = netLobby();
  if (existing) {
    setNetLobby({
      ...existing,
      status: "error",
      error: info.message || info.code,
    });
  }
  setConnectionIssue("reconnecting");
}

// ---------------------------------------------------------------------------
// Guest callbacks
// ---------------------------------------------------------------------------

function enterGuestRun(state: RunState): void {
  if (!guestNet) return;
  setLobbyRequested(false);
  setConnectionIssue(null);
  session.enterGuest(guestNet, state);
  setScreen("game");
}

function handleGuestLobbyChange(view: NetGuestLobby): void {
  // May fire while joinGuestNet() is still resolving — always apply it so the
  // lobby shows the fresh roster/status as soon as the screen switches.
  if (view.status === "connected") setConnectionIssue(null);
  applyGuestLobby(view);
}

function handleGuestRejected(reason: RejectReason, detail?: string): void {
  guestToken += 1;
  pendingGuestRun = null;
  teardownGuestNet();
  setNetMode("local");
  setNetLobby(null);
  setNetBusy("idle");
  setConnectionIssue(null);
  setLobbyRequested(false);
  setScreen("landing");
  setSystemModal(rejectModal(reason, detail));
}

function handleGuestRunStart(state: RunState): void {
  if (!guestNet) {
    pendingGuestRun = state;
    return;
  }
  enterGuestRun(state);
}

function handleGuestToLobby(_roster: NetRosterEntry[]): void {
  pendingGuestRun = null;
  setLobbyRequested(false);
  setConnectionIssue(null);
  session.quit();
  setScreen("lobby");
  if (guestNet) {
    try {
      applyGuestLobby(guestNet.getLobby());
    } catch {
      // ignore
    }
  }
}

function handleHostLeft(): void {
  guestToken += 1;
  pendingGuestRun = null;
  teardownGuestNet();
  setNetMode("local");
  setNetLobby(null);
  setNetBusy("idle");
  setConnectionIssue(null);
  setLobbyRequested(false);
  // Clean up the game loop/audio first, then show the modal over the landing screen.
  session.quit();
  setScreen("landing");
  setSystemModal(hostLeftModal());
}

function handleGuestConnectionIssue(status: "reconnecting" | "lost"): void {
  setConnectionIssue(status);
}

// ---------------------------------------------------------------------------
// Teardown
// ---------------------------------------------------------------------------

function teardownHostNet(): void {
  const net = hostNet;
  hostNet = null;
  if (!net) return;
  try {
    void Promise.resolve(net.leave()).catch(() => {});
  } catch {
    // ignore
  }
}

function teardownGuestNet(): void {
  const net = guestNet;
  guestNet = null;
  if (!net) return;
  try {
    void Promise.resolve(net.leave()).catch(() => {});
  } catch {
    // ignore
  }
}

/** Tears down any room + net UI state without touching the current screen/session. */
export function resetNetState(): void {
  hostToken += 1;
  guestToken += 1;
  pendingGuestRun = null;
  clearPartySyncTimer();
  teardownHostNet();
  teardownGuestNet();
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

function localPartySpec(): { label: string; penguins: { name: string; colorIndex: number }[] } {
  const penguins = partyForRun().map((member) => ({
    name: member.name,
    colorIndex: member.colorIndex,
  }));
  return { label: penguins[0]?.name ?? "Penguin", penguins };
}

/** Landing "Create room": opens a room as host and enters the net lobby. */
export async function createRoom(): Promise<boolean> {
  if (netBusy() !== "idle" || netMode() !== "local") return false;
  setNetJoinError(null);
  setConnectionIssue(null);
  setSystemModal(null);
  setNetBusy("creating");
  const token = ++hostToken;
  const { label, penguins } = localPartySpec();
  try {
    const net = await createHostNet({
      label,
      penguins,
      onLobbyChange: handleHostLobbyChange,
      onPeerLeftDuringRun: handleHostPeerLeftDuringRun,
      onPeerResumed: handleHostPeerResumed,
      onGuestRequestLobby: () => {
        handleGuestRequestedLobby();
      },
      onError: handleHostError,
    });
    if (token !== hostToken) {
      // Cancelled / reset while connecting.
      try {
        void Promise.resolve(net.leave()).catch(() => {});
      } catch {
        // ignore
      }
      return false;
    }
    hostNet = net;
    guestNet = null;
    setNetMode("host");
    setNetBusy("idle");
    applyHostLobby(net.getLobby());
    audioBridge.playUiSfx("ui_confirm");
    setScreen("lobby");
    return true;
  } catch (error) {
    if (token === hostToken) {
      setNetBusy("idle");
      setNetMode("local");
      setScreen("landing");
      setSystemModal(createFailedModal(errorMessage(error)));
    }
    return false;
  }
}

/** Landing "Join": validates the code, joins as guest and enters the net lobby. */
export async function joinRoom(rawCode: string): Promise<boolean> {
  if (netBusy() !== "idle" || netMode() !== "local") return false;
  const problem = joinCodeError(rawCode);
  const code = normalizeJoinCode(rawCode) ?? (sanitizeRoomIdSafe(rawCode) || null);
  if (!code) {
    setNetJoinError(problem);
    return false;
  }
  setNetJoinError(null);
  setConnectionIssue(null);
  setSystemModal(null);
  setNetBusy("joining");
  const token = ++guestToken;
  pendingGuestRun = null;
  const { label, penguins } = localPartySpec();
  try {
    const net = await joinGuestNet({
      roomId: code,
      label,
      penguins,
      onLobbyChange: (view) => {
        if (token !== guestToken) return;
        handleGuestLobbyChange(view);
      },
      onRejected: (reason, detail) => {
        if (token !== guestToken) return;
        handleGuestRejected(reason as RejectReason, detail);
      },
      onRunStart: (state) => {
        if (token !== guestToken) return;
        handleGuestRunStart(state);
      },
      onToLobby: (roster) => {
        if (token !== guestToken) return;
        handleGuestToLobby(roster);
      },
      onHostLeft: () => {
        if (token !== guestToken) return;
        handleHostLeft();
      },
      onConnectionIssue: (status) => {
        if (token === guestToken) handleGuestConnectionIssue(status);
      },
    });
    if (token !== guestToken) {
      // Rejected / host-left / reset while joining.
      try {
        void Promise.resolve(net.leave()).catch(() => {});
      } catch {
        // ignore
      }
      return false;
    }
    guestNet = net;
    hostNet = null;
    setNetMode("guest");
    setNetBusy("idle");
    setScreen("lobby");
    try {
      applyGuestLobby(net.getLobby());
    } catch {
      // Lobby updates will arrive through onLobbyChange.
    }
    audioBridge.playUiSfx("ui_confirm");
    const pending = pendingGuestRun;
    pendingGuestRun = null;
    if (pending) enterGuestRun(pending);
    return true;
  } catch (error) {
    if (token === guestToken) {
      setNetBusy("idle");
      setNetMode("local");
      setNetLobby(null);
      setScreen("landing");
      setSystemModal(rejectModal("error", errorMessage(error)));
    }
    return false;
  }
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

/** Pushes this device's (finalized) local party to the room; host or guest. */
function pushLocalPartyToNet(): void {
  if (!hostNet && !guestNet) return;
  const { label, penguins } = localPartySpec();
  try {
    if (hostNet) hostNet.setLocalParty(label, penguins);
    else if (guestNet) guestNet.setLocalParty(label, penguins);
  } catch {
    // Room already closed — nothing to sync.
  }
}

/**
 * Pushes this device's party (names + penguins) to the room. Solid store writes
 * (add/remove/rename) flush in a microtask, so the push is deferred one
 * microtask to read the settled party instead of the previous roster.
 */
export function syncLocalParty(): void {
  clearPartySyncTimer();
  queueMicrotask(pushLocalPartyToNet);
}

/** Debounced sync for live name typing; add/remove/blur call syncLocalParty() directly. */
export function schedulePartySync(): void {
  if (!hostNet && !guestNet) return;
  clearPartySyncTimer();
  partySyncTimer = setTimeout(() => {
    partySyncTimer = null;
    syncLocalParty();
  }, 220);
}

function handleGuestRequestedLobby(): void {
  if (!hostNet) return;
  if (screen() === "lobby") return;
  if (session.state?.phase === "results") hostBackToLobby();
}

/** Host: starts a run for every device in the room (also used by "Play again"). */
export async function hostStartRun(): Promise<boolean> {
  if (!hostNet || netMode() !== "host") return false;
  // Make sure the latest local names are in the roster before the ids are frozen.
  syncLocalParty();
  // Let the deferred party push (and Solid's store flush) land first.
  await Promise.resolve();
  await Promise.resolve();
  if (!hostNet || netMode() !== "host") return false;
  let runPlayers: { id: number; peerId: string; name: string; colorIndex: number }[] = [];
  try {
    runPlayers = hostNet.getRunPlayers();
  } catch {
    runPlayers = [];
  }
  if (runPlayers.length === 0) return false;
  const players = runPlayers.map((player) => ({
    name: player.name,
    colorIndex: player.colorIndex,
  }));
  const state = createRun({ players });
  session.startHostRun(state, hostNet);
  setLobbyRequested(false);
  audioBridge.playUiSfx("ui_confirm");
  setScreen("game");
  return true;
}

/** Host: ends the current run for everyone and returns the room to the lobby. */
export function hostBackToLobby(): void {
  const net = hostNet;
  if (!net) {
    session.quit();
    setScreen("lobby");
    return;
  }
  try {
    net.sendToLobby(session.state ?? undefined);
  } catch {
    // ignore
  }
  session.quit();
  setLobbyRequested(false);
  setScreen("lobby");
  try {
    applyHostLobby(net.getLobby());
  } catch {
    // ignore
  }
}

/** Local or host: "Quit to lobby" from the pause modal (host ends the run for all). */
export function quitRunToLobby(): void {
  if (netMode() === "host" && hostNet) {
    hostBackToLobby();
    return;
  }
  session.quit();
  setScreen("lobby");
}

/** Guest, from the results overlay: ask the host to bring the room back to the lobby. */
export function requestLobbyFromGuest(): void {
  if (!guestNet || netMode() !== "guest") return;
  setLobbyRequested(true);
  try {
    guestNet.requestLobby();
  } catch {
    // ignore
  }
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
    role: lobby.role,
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
    hostPeerId: lobby.hostPeerId,
    error: lobby.error,
    statusLine: netStatusText(lobby, own, remote),
    totalPenguins: lobby.devices.reduce((sum, device) => sum + device.penguins.length, 0),
    qrReady: lobby.qrDataUrl !== null,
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
