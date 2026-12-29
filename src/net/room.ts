/**
 * Trystero room helpers (docs/mp-contract.md): room-id generation/sanitising,
 * join URL building, signalling relay override hook and room opening.
 */

import { joinRoom, type Room, type SelfInfo } from "trystero";

export const APP_ID = "woyken/project-icicle-break";
export const MAX_ROOM_USERS = 6;

/**
 * Curated signalling relays used when no E2E/local override is present.
 * Trystero's default pool deterministically picked several dead or heavily
 * rate-limited relays for this app id, which made joins slow or time out.
 * These relays are checked healthy and are kept in addition to the env hook.
 */
export const DEFAULT_RELAY_URLS: readonly string[] = [
  "wss://relay.primal.net",
  "wss://nos.lol",
  "wss://relay.snort.social",
  "wss://relay.ditto.pub",
  "wss://offchain.pub",
  "wss://relay.nostr.com",
  "wss://bucket.coracle.social",
  "wss://fanfares.nostr1.com",
];

/** Readable lowercase alphabet with 0/o/1/l removed. */
const ROOM_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const ROOM_ID_LENGTH = 8;

const BASE_ROOM_RE = /^[a-z0-9-]{4,32}$/;
const SELF_CERT_SUFFIX_RE = /^[0-9A-Za-z]{22}$/;

function randomIndex(max: number): number {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const buffer = new Uint32Array(1);
      crypto.getRandomValues(buffer);
      return (buffer[0] ?? 0) % max;
    }
  } catch {
    // fall through to Math.random
  }
  return Math.floor(Math.random() * max);
}

/** 8 chars from the readable lowercase alphabet (no 0/o/1/l). */
export function generateRoomId(): string {
  let out = "";
  for (let i = 0; i < ROOM_ID_LENGTH; i++) {
    out += ROOM_ALPHABET[randomIndex(ROOM_ALPHABET.length)] ?? "a";
  }
  return out;
}

/**
 * Sanitises user input / URL room codes.
 *
 * Plain room ids are trimmed, lowercased and must match /^[a-z0-9-]{4,32}$/.
 * Trystero 0.27's `roles({selfAsAdmin:true})` rewrites the host's effective
 * room id to `<base>~<22-char userId>` (see room.getSelf().roomId); guests must
 * join with that full id, so the self-certifying form is accepted too with the
 * base lowercased and the case-sensitive suffix preserved.
 */
export function sanitizeRoomId(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const tilde = trimmed.indexOf("~");
  if (tilde >= 0) {
    const base = trimmed.slice(0, tilde).toLowerCase();
    const suffix = trimmed.slice(tilde + 1);
    if (!BASE_ROOM_RE.test(base) || !SELF_CERT_SUFFIX_RE.test(suffix)) return null;
    return `${base}~${suffix}`;
  }
  const lower = trimmed.toLowerCase();
  return BASE_ROOM_RE.test(lower) ? lower : null;
}

/** Reads the `room` query parameter and sanitises it. */
export function parseRoomFromSearch(search?: string): string | null {
  let source = search;
  if (source === undefined) {
    try {
      source = typeof window !== "undefined" && window.location ? window.location.search : "";
    } catch {
      source = "";
    }
  }
  try {
    const params = new URLSearchParams(source);
    const raw = params.get("room");
    return raw ? sanitizeRoomId(raw) : null;
  } catch {
    return null;
  }
}

/**
 * origin + pathname + `?room=<roomId>` — strips any existing query/hash and
 * works under PR preview subpaths (e.g. /project-icicle-break/pr-preview/pr-42/).
 */
export function buildJoinUrl(roomId: string, loc?: Pick<Location, "origin" | "pathname">): string {
  let origin = "";
  let pathname = "/";
  if (loc) {
    origin = loc.origin;
    pathname = loc.pathname;
  } else {
    try {
      const fallbackLocation =
        typeof window !== "undefined" && window.location
          ? window.location
          : typeof location !== "undefined"
            ? location
            : null;
      if (fallbackLocation) {
        origin = fallbackLocation.origin;
        pathname = fallbackLocation.pathname;
      }
    } catch {
      // keep fallbacks
    }
  }
  return `${origin}${pathname}?room=${encodeURIComponent(roomId)}`;
}

/**
 * E2E/local-relay hook: `window.__ICICLE_RELAY_URLS__` (array of ws:// or
 * wss:// strings) overrides Trystero's default public Nostr relays.
 */
export function getSignalRelayUrls(): string[] | null {
  try {
    const hook =
      typeof window !== "undefined"
        ? (window as unknown as { __ICICLE_RELAY_URLS__?: unknown }).__ICICLE_RELAY_URLS__
        : undefined;
    if (!Array.isArray(hook)) return null;
    const urls: string[] = [];
    for (const item of hook) {
      if (typeof item !== "string") continue;
      const url = item.trim();
      if (/^wss?:\/\/\S+$/i.test(url)) urls.push(url);
    }
    return urls.length > 0 ? urls : null;
  } catch {
    return null;
  }
}

/**
 * Opens a plain Trystero Nostr room. Every device joins as an equal peer: no
 * `roles` plugin, no self-certifying host suffix, so a reloaded page can rejoin
 * exactly the same room id. (`_isHost` is accepted for call-site compatibility
 * and ignored.)
 */
export async function openRoom(
  roomId: string,
  _isHost = false,
): Promise<{ room: Room; self: SelfInfo }> {
  const overrideUrls = getSignalRelayUrls();
  const relayUrls = overrideUrls ?? [...DEFAULT_RELAY_URLS];
  const room = joinRoom(
    {
      appId: APP_ID,
      maxUsers: MAX_ROOM_USERS,
      identity: "local",
      relayConfig: { urls: relayUrls, redundancy: relayUrls.length, warnOnRelayFailure: false },
    },
    roomId,
  );
  await room.ready;
  const self = await room.getSelf();
  return { room, self };
}
