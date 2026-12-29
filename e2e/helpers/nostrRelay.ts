/**
 * Minimal in-process NIP-01 Nostr relay for the multiplayer E2E tests, plus a
 * worker-scoped Playwright fixture that starts one relay per worker.
 *
 * Why: Trystero 0.27 signals over public Nostr relays. The app reads
 * `window.__ICICLE_RELAY_URLS__` (src/net/room.ts `getSignalRelayUrls`) at every
 * `openRoom` and passes `relayConfig: { urls, redundancy: 1 }`. `installRelay(context)`
 * injects this relay's ws:// URL into a browser context before any page script runs,
 * so host and guest signalling stays local, deterministic and offline.
 *
 * Supported client messages (JSON arrays over ws):
 *   ["EVENT", ev]            → validate lightly, store (bounded), reply ["OK", id, true, ""]
 *                              to the sender, broadcast ["EVENT", subId, ev] to every
 *                              active subscription whose filter matches
 *   ["REQ", subId, ...filter]→ register (replace) subscription, replay matching stored
 *                              events as ["EVENT", subId, ev], then ["EOSE", subId]
 *   ["CLOSE", subId]         → unsubscribe
 * Anything else is ignored silently; malformed frames never crash the relay.
 *
 * Usage from a spec (one relay per Playwright worker; every test creates its own room
 * with a random id, so tests never collide and parallel workers never share state):
 *
 *   let relay: RelayServer;
 *   test.beforeAll(async () => { relay = await startNostrRelay(); });
 *   test.afterAll(async () => { await relay.close(); });
 *   test.beforeEach(async ({ context }) => { await installRelay(context, relay.url); });
 */
import type { BrowserContext } from "@playwright/test";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

export interface NostrFilter {
  ids?: string[];
  authors?: string[];
  kinds?: number[];
  since?: number;
  until?: number;
  limit?: number;
  [key: string]: unknown;
}

export interface NostrEvent {
  id: string;
  pubkey?: string;
  created_at: number;
  kind: number;
  tags: unknown[];
  content: string;
  sig?: string;
}

export interface RelayStats {
  connections: number;
  eventsReceived: number;
  reqs: number;
  broadcasts: number;
}

export interface RelayServer {
  /** ws://127.0.0.1:<random port> */
  url: string;
  port: number;
  stats: RelayStats;
  /** Snapshot of the currently stored events (newest last). */
  events(): NostrEvent[];
  close(): Promise<void>;
}

/** True when a stored event satisfies a NIP-01 filter (kinds, #tags, since/until, authors, ids). */
export function eventMatchesFilter(ev: NostrEvent, filter: NostrFilter): boolean {
  if (!filter || typeof filter !== "object") return true;
  if (Array.isArray(filter.kinds) && !filter.kinds.includes(ev.kind)) return false;
  if (typeof filter.since === "number" && ev.created_at < filter.since) return false;
  if (typeof filter.until === "number" && ev.created_at > filter.until) return false;
  if (Array.isArray(filter.authors) && !filter.authors.includes(ev.pubkey ?? "")) return false;
  if (Array.isArray(filter.ids) && !filter.ids.includes(ev.id)) return false;
  for (const key of Object.keys(filter)) {
    if (!key.startsWith("#")) continue;
    const tagName = key.slice(1);
    const wanted = filter[key];
    if (!Array.isArray(wanted)) continue;
    const tags = Array.isArray(ev.tags) ? ev.tags : [];
    const has = tags.some(
      (tag) => Array.isArray(tag) && tag[0] === tagName && wanted.includes(tag[1]),
    );
    if (!has) return false;
  }
  return true;
}

function isValidEvent(value: unknown): value is NostrEvent {
  if (!value || typeof value !== "object") return false;
  const ev = value as Record<string, unknown>;
  return (
    typeof ev.id === "string" &&
    ev.id.length > 0 &&
    typeof ev.kind === "number" &&
    typeof ev.created_at === "number" &&
    Array.isArray(ev.tags) &&
    typeof ev.content === "string"
  );
}

interface RelayConn {
  socket: WebSocket;
  subs: Map<string, NostrFilter[]>;
}

/** Starts an in-process Nostr relay on 127.0.0.1 with a random free port. */
export async function startNostrRelay(options: { maxEvents?: number } = {}): Promise<RelayServer> {
  const maxEvents = Math.max(1, options.maxEvents ?? 2000);
  const stored: NostrEvent[] = [];
  const stats: RelayStats = { connections: 0, eventsReceived: 0, reqs: 0, broadcasts: 0 };
  const conns = new Set<RelayConn>();

  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve, reject) => {
    wss.once("listening", () => resolve());
    wss.once("error", reject);
  });
  const port = (wss.address() as AddressInfo).port;
  const url = `ws://127.0.0.1:${port}`;
  // The relay must never keep a test process alive on its own.
  wss.on("error", () => {
    // ignore: client sockets can abort mid-handshake during teardown
  });

  const send = (socket: WebSocket, payload: unknown[]): void => {
    try {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(payload));
    } catch {
      // ignore broken pipe
    }
  };

  const broadcast = (ev: NostrEvent): void => {
    for (const conn of conns) {
      for (const [subId, filters] of conn.subs) {
        if (filters.length === 0 || filters.some((filter) => eventMatchesFilter(ev, filter))) {
          send(conn.socket, ["EVENT", subId, ev]);
          stats.broadcasts += 1;
        }
      }
    }
  };

  const handleMessage = (conn: RelayConn, raw: unknown): void => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(typeof raw === "string" ? raw : String(raw));
    } catch {
      return;
    }
    if (!Array.isArray(parsed) || parsed.length === 0) return;
    const type = parsed[0];
    const rest = parsed.slice(1) as unknown[];

    if (type === "EVENT") {
      const ev = rest[0];
      if (!isValidEvent(ev)) {
        const maybeId = (ev as { id?: unknown } | undefined)?.id;
        if (typeof maybeId === "string")
          send(conn.socket, ["OK", maybeId, false, "invalid: bad event"]);
        return;
      }
      send(conn.socket, ["OK", ev.id, true, ""]);
      stats.eventsReceived += 1;
      stored.push(ev);
      while (stored.length > maxEvents) stored.shift();
      broadcast(ev);
      return;
    }

    if (type === "REQ") {
      const subId = typeof rest[0] === "string" ? rest[0] : "";
      const filters: NostrFilter[] = [];
      for (const item of rest.slice(1)) {
        if (Array.isArray(item)) {
          for (const sub of item) {
            if (sub && typeof sub === "object") filters.push(sub as NostrFilter);
          }
        } else if (item && typeof item === "object") {
          filters.push(item as NostrFilter);
        }
      }
      conn.subs.set(subId, filters);
      stats.reqs += 1;
      // Replay matching stored events (once per event even if several filters match).
      for (const ev of stored) {
        if (filters.length === 0 || filters.some((filter) => eventMatchesFilter(ev, filter))) {
          send(conn.socket, ["EVENT", subId, ev]);
        }
      }
      send(conn.socket, ["EOSE", subId]);
      return;
    }

    if (type === "CLOSE") {
      const subId = typeof rest[0] === "string" ? rest[0] : "";
      conn.subs.delete(subId);
      return;
    }
    // Unknown / unsupported client messages are ignored silently.
  };

  wss.on("connection", (socket) => {
    const conn: RelayConn = { socket, subs: new Map() };
    conns.add(conn);
    stats.connections += 1;
    socket.on("message", (raw) => {
      try {
        handleMessage(conn, raw);
      } catch {
        // never let a malformed frame crash the relay or the test run
      }
    });
    socket.on("error", () => {
      // ignore client-side aborts
    });
    socket.on("close", () => {
      conns.delete(conn);
    });
  });

  return {
    url,
    port,
    stats,
    events: () => stored.slice(),
    close: () =>
      new Promise<void>((resolve) => {
        let done = false;
        const finish = (): void => {
          if (done) return;
          done = true;
          resolve();
        };
        for (const conn of conns) {
          try {
            conn.socket.terminate();
          } catch {
            // ignore
          }
        }
        conns.clear();
        try {
          wss.close(() => finish());
        } catch {
          finish();
        }
        // Safety net: never hang teardown if a socket refuses to close.
        const timer = setTimeout(finish, 750);
        timer.unref?.();
      }),
  };
}

/**
 * Injects `window.__ICICLE_RELAY_URLS__ = [url]` into a browser context before any page
 * script runs (also applies to pages created afterwards). Call before the first goto.
 */
export async function installRelay(context: BrowserContext, url: string): Promise<void> {
  await context.addInitScript((relayUrl: string) => {
    (window as unknown as { __ICICLE_RELAY_URLS__?: string[] }).__ICICLE_RELAY_URLS__ = [relayUrl];
  }, url);
}
export { expect } from "./icicle";
