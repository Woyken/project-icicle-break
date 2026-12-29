/**
 * Pure helpers for the M3 online rooms (landing join codes, share link + QR
 * options, roster grouping, party caps, lobby status copy and system-modal
 * transitions). No DOM, no Solid, no src/net imports — unit-tested in
 * netHelpers.test.ts.
 */

/** Hard cap on penguins in one room (local + remote devices, docs/spec.md §6). */
export const MAX_ROOM_PENGUINS = 6;
export const JOIN_CODE_MIN = 4;
export const JOIN_CODE_MAX = 32;
/** Same shape as src/net/room.ts sanitizeRoomId: lowercase letters, digits, dashes. */
const JOIN_CODE_RE = /^[a-z0-9-]{4,32}$/;

export type NetRole = "local" | "host" | "guest";
export type NetBusy = "idle" | "creating" | "joining";

// ---------------------------------------------------------------------------
// Join codes, share link, QR
// ---------------------------------------------------------------------------

/** Trim / lowercase + validate a typed or pasted room code; null when invalid. */
export function normalizeJoinCode(raw: string): string | null {
  const cleaned = (raw ?? "").trim().toLowerCase();
  return JOIN_CODE_RE.test(cleaned) ? cleaned : null;
}

/** Empty string while valid, otherwise the short error hint shown on the landing. */
export function joinCodeError(raw: string): string | null {
  if (normalizeJoinCode(raw) !== null) return null;
  const trimmed = (raw ?? "").trim();
  if (trimmed.length === 0) return "Enter a room code to join, or create a new room.";
  return "That code doesn't look right — use the 4–32 letters, numbers or dashes from the invite link.";
}

/** Prefill for the landing join input: the raw `?room=` value, trimmed ("" when absent). */
export function initialJoinCodeFromSearch(search: string): string {
  try {
    const params = new URLSearchParams(search ?? "");
    const raw = params.get("room");
    return raw ? raw.trim().slice(0, JOIN_CODE_MAX) : "";
  } catch {
    return "";
  }
}

/** True when the URL carries a `?room=` invite (highlight/focus the Join field). */
export function hasJoinCodeInSearch(search: string): boolean {
  try {
    const params = new URLSearchParams(search ?? "");
    return params.has("room");
  } catch {
    return false;
  }
}

/** Shareable invite link: origin + pathname + `?room=<id>` (keeps PR-preview subpaths). */
export function roomShareLink(roomId: string, loc: { origin: string; pathname: string }): string {
  const path = loc.pathname && loc.pathname.length > 0 ? loc.pathname : "/";
  return `${loc.origin}${path}?room=${encodeURIComponent(roomId)}`;
}

export interface QrRenderOptions {
  margin: number;
  width: number;
  errorCorrectionLevel: "M";
  color: { dark: string; light: string };
}

export type QrRenderer = (text: string, options: QrRenderOptions) => Promise<string>;

export const QR_RENDER_OPTIONS: QrRenderOptions = {
  margin: 1,
  width: 220,
  errorCorrectionLevel: "M",
  color: { dark: "#0d1330", light: "#eaf3ff" },
};

/** Builds the QR data URL for the invite link; resolves null instead of throwing. */
export async function generateQrDataUrl(link: string, render: QrRenderer): Promise<string | null> {
  if (!link) return null;
  try {
    const url = await render(link, QR_RENDER_OPTIONS);
    return typeof url === "string" && url.startsWith("data:image/") ? url : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Roster grouping + party capacity
// ---------------------------------------------------------------------------

export interface RosterPenguinLike {
  name: string;
  colorIndex: number;
  penguinId?: number | null;
}

export interface RosterDeviceLike {
  peerId: string;
  label: string;
  isHost: boolean;
  connected: boolean;
  ready?: boolean;
  penguins: readonly RosterPenguinLike[];
}

export interface RosterGroups<D extends RosterDeviceLike = RosterDeviceLike> {
  /** This device's roster entry (null when the host hasn't listed us yet). */
  own: D | null;
  /** Every other device, in roster order. */
  remotes: D[];
  ownRosterPenguins: number;
  remotePenguins: number;
  totalPenguins: number;
}

/** Splits the lobby roster into "this device" and remote devices. */
export function groupRoster<D extends RosterDeviceLike>(
  devices: readonly D[],
  selfPeerId: string | null,
): RosterGroups<D> {
  let own: D | null = null;
  const remotes: D[] = [];
  for (const device of devices) {
    if (selfPeerId && device.peerId === selfPeerId) {
      own = device;
      continue;
    }
    remotes.push(device);
  }
  const remotePenguins = remotes.reduce((sum, device) => sum + device.penguins.length, 0);
  const ownRosterPenguins = own ? own.penguins.length : 0;
  return {
    own,
    remotes,
    ownRosterPenguins,
    remotePenguins,
    totalPenguins: remotePenguins + ownRosterPenguins,
  };
}

export interface PartyCapacity {
  /** Local penguins on this device + penguins on every remote device. */
  total: number;
  remaining: number;
  /** True while another local penguin can be added without exceeding the room cap. */
  canAddLocal: boolean;
}

/** Total-cap check used by the lobby's Add penguin button/gamepad hook. */
export function partyCapacity(
  localCount: number,
  remotePenguins: number,
  max: number = MAX_ROOM_PENGUINS,
): PartyCapacity {
  const local = Number.isFinite(localCount) ? Math.max(0, Math.trunc(localCount)) : 0;
  const remote = Number.isFinite(remotePenguins) ? Math.max(0, Math.trunc(remotePenguins)) : 0;
  const total = local + remote;
  return {
    total,
    remaining: Math.max(0, max - total),
    canAddLocal: total < max,
  };
}

// ---------------------------------------------------------------------------
// Lobby status copy
// ---------------------------------------------------------------------------

export interface NetStatusInput {
  role: "peer" | "host" | "guest";
  status: "connecting" | "hosting" | "connected" | "error";
  deviceCount: number;
  penguinCount: number;
  error?: string | null;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** One-line status for the lobby `net-status` element. */
export function netStatusLine(input: NetStatusInput): string {
  const devices = Math.max(0, Math.trunc(input.deviceCount));
  const penguins = Math.max(0, Math.trunc(input.penguinCount));
  const error = input.error?.trim() ?? "";
  if (input.role === "peer") {
    if (input.status === "error") return `Connection error${error ? `: ${error}` : ""}`;
    if (input.status === "connecting") return "Connecting… finding peers";
    if (devices > 1) {
      return `Connected · ${plural(devices, "device")} · ${plural(penguins, "penguin")} · peer-to-peer`;
    }
    return `Room open · ${plural(devices, "device")} · ${plural(penguins, "penguin")} · waiting for peers`;
  }
  if (input.role === "host") {
    if (input.status === "error") return `Hosting · connection error${error ? `: ${error}` : ""}`;
    if (input.status === "connecting") return "Connecting… opening the room";
    if (input.status === "connected" || devices > 1) {
      return `Hosting · ${plural(devices, "device")} · ${plural(penguins, "penguin")} · connected`;
    }
    return `Hosting · ${plural(devices, "device")} · waiting for guests`;
  }
  if (input.status === "error") return `Connection error${error ? `: ${error}` : ""}`;
  if (input.status === "connecting") return "Connecting… waiting for host";
  return `Connected · ${plural(devices, "device")} · ${plural(penguins, "penguin")}`;
}

/** Legacy helper kept for callers that still describe a waiting guest/lobby state. */
export function waitingHintForGuest(
  status: "connecting" | "hosting" | "connected" | "error" = "connected",
): string {
  return status === "connecting"
    ? "Connecting to the room…"
    : status === "error"
      ? "Connection trouble — reconnecting…"
      : "Waiting for the room to be ready…";
}

/** Any peer may start a run whenever the room has 1..6 penguins and is live. */
export function canHostStart(
  role: "peer" | "host" | "guest",
  totalPenguins: number,
  status: "connecting" | "hosting" | "connected" | "error" = "connected",
): boolean {
  return (
    (role === "peer" || role === "host") &&
    status !== "connecting" &&
    status !== "error" &&
    Number.isFinite(totalPenguins) &&
    totalPenguins >= 1 &&
    totalPenguins <= MAX_ROOM_PENGUINS
  );
}

// ---------------------------------------------------------------------------
// System modals + connection banner
// ---------------------------------------------------------------------------

export type SystemModalKind =
  | "host-left"
  | "room-full"
  | "in-progress"
  | "join-failed"
  | "create-failed"
  | "connection-lost";

export interface SystemModalModel {
  kind: SystemModalKind;
  title: string;
  message: string;
  okLabel: string;
  /** OK tears the room/game down and returns to the landing screen (false = just dismiss). */
  leavesToLanding: boolean;
}

export type RejectReason = "room-full" | "in-progress" | "bad-hello" | "timeout" | "error";

/** Maps a GuestNet welcome rejection / join failure to the blocking system modal. */
export function rejectModal(reason: RejectReason, detail?: string): SystemModalModel {
  const extra = detail?.trim() ?? "";
  switch (reason) {
    case "room-full":
      return {
        kind: "room-full",
        title: "Room is full",
        message: "Room is full (6 penguins)",
        okLabel: "Back to title",
        leavesToLanding: true,
      };
    case "in-progress":
      return {
        kind: "in-progress",
        title: "Run in progress",
        message: "That room is mid-expedition. Try again once the host is back in the lobby.",
        okLabel: "Back to title",
        leavesToLanding: true,
      };
    case "bad-hello":
      return {
        kind: "join-failed",
        title: "Could not join room",
        message: "The host couldn't read this device's hello message. Please try again.",
        okLabel: "OK",
        leavesToLanding: true,
      };
    case "timeout":
      return {
        kind: "join-failed",
        title: "Could not join room",
        message:
          "Couldn't reach anyone in that room in time. Check the room code, make sure someone still has the room open, then try again.",
        okLabel: "OK",
        leavesToLanding: true,
      };
    case "error":
    default:
      return {
        kind: "join-failed",
        title: "Could not join room",
        message: extra
          ? `Could not join room — ${extra}`
          : "Could not join room. Check the code and try again.",
        okLabel: "OK",
        leavesToLanding: true,
      };
  }
}

export function hostLeftModal(): SystemModalModel {
  return {
    kind: "host-left",
    title: "Host left the game",
    message: "The host closed the room. Create a new room or play locally on this device.",
    okLabel: "Back to title",
    leavesToLanding: true,
  };
}

export function createFailedModal(detail?: string): SystemModalModel {
  const extra = detail?.trim() ?? "";
  return {
    kind: "create-failed",
    title: "Could not create room",
    message: extra
      ? `Could not create room — ${extra}`
      : "Could not create room. Check your connection and try again.",
    okLabel: "OK",
    leavesToLanding: true,
  };
}

/** Action triggered when the player confirms the system modal. */
export function modalOkEffect(modal: SystemModalModel | null): "dismiss" | "to-landing" {
  return modal?.leavesToLanding ? "to-landing" : "dismiss";
}

/** Non-blocking banner text for connection trouble (null = nothing to show). */
export function connectionBannerText(issue: "reconnecting" | "lost" | null): string | null {
  if (issue === "reconnecting") return "Connection unstable — reconnecting…";
  if (issue === "lost") return "Connection lost — trying to recover…";
  return null;
}
