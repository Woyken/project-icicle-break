import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  APP_ID,
  DEFAULT_RELAY_URLS,
  MAX_ROOM_USERS,
  buildJoinUrl,
  generateRoomId,
  getSignalRelayUrls,
  parseRoomFromSearch,
  sanitizeRoomId,
} from "./room";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

describe("room constants", () => {
  it("matches the contract", () => {
    expect(APP_ID).toBe("woyken/project-icicle-break");
    expect(MAX_ROOM_USERS).toBe(6);
  });

  it("uses a curated list of healthy public signalling relays", () => {
    expect(DEFAULT_RELAY_URLS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(DEFAULT_RELAY_URLS).size).toBe(DEFAULT_RELAY_URLS.length);
    for (const url of DEFAULT_RELAY_URLS) expect(url).toMatch(/^wss:\/\/\S+$/);
    expect(DEFAULT_RELAY_URLS).toContain("wss://relay.primal.net");
    expect(DEFAULT_RELAY_URLS).toContain("wss://nos.lol");
  });
});

describe("generateRoomId", () => {
  it("makes 8-char readable lowercase ids without 0/o/1/l", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const id = generateRoomId();
      expect(id).toMatch(/^[a-z2-9]{8}$/);
      expect(id).not.toMatch(/[0o1l]/);
      expect(sanitizeRoomId(id)).toBe(id);
      seen.add(id);
    }
    // Extremely unlikely all 200 are identical.
    expect(seen.size).toBeGreaterThan(100);
  });
});

describe("sanitizeRoomId", () => {
  it("trims and lowercases valid plain room ids", () => {
    expect(sanitizeRoomId("  AbC-2345  ")).toBe("abc-2345");
    expect(sanitizeRoomId("wxyz")).toBe("wxyz");
    expect(sanitizeRoomId("a".repeat(32))).toBe("a".repeat(32));
  });

  it("rejects invalid room ids", () => {
    expect(sanitizeRoomId("")).toBeNull();
    expect(sanitizeRoomId("   ")).toBeNull();
    expect(sanitizeRoomId("abc")).toBeNull(); // too short
    expect(sanitizeRoomId("a".repeat(33))).toBeNull(); // too long
    expect(sanitizeRoomId("ab_cd")).toBeNull();
    expect(sanitizeRoomId("ab cd")).toBeNull();
    expect(sanitizeRoomId("abc~short")).toBeNull();
    expect(sanitizeRoomId("abc~" + "A".repeat(21))).toBeNull();
    expect(sanitizeRoomId(null as unknown as string)).toBeNull();
  });

  it("accepts Trystero 0.27 self-certifying host ids and preserves suffix case", () => {
    const suffix = "AbCdEfGhIjKlMnOpQrStUv"; // 22 base62 chars
    expect(suffix).toHaveLength(22);
    const id = `room2345~${suffix}`;
    expect(sanitizeRoomId(`  ROOM2345~${suffix}  `)).toBe(id);
    expect(sanitizeRoomId(id)).toBe(id);
    // Suffix case matters: lowercasing it would break Trystero's room matching.
    expect(sanitizeRoomId("room2345~" + suffix.toLowerCase())).toBe(
      "room2345~" + suffix.toLowerCase(),
    );
    expect(sanitizeRoomId(id)).not.toBe(id.toLowerCase());
  });
});

describe("parseRoomFromSearch", () => {
  it("reads and sanitises the room query param", () => {
    expect(parseRoomFromSearch("?room=AbC-2345")).toBe("abc-2345");
    expect(parseRoomFromSearch("foo=1&room=wxyz2345&bar=2")).toBe("wxyz2345");
    expect(parseRoomFromSearch("?room=room2345~" + "AbCdEfGhIjKlMnOpQrStUv")).toBe(
      "room2345~AbCdEfGhIjKlMnOpQrStUv",
    );
  });

  it("returns null when missing or invalid", () => {
    expect(parseRoomFromSearch("")).toBeNull();
    expect(parseRoomFromSearch("?foo=bar")).toBeNull();
    expect(parseRoomFromSearch("?room=")).toBeNull();
    expect(parseRoomFromSearch("?room=ab")).toBeNull();
    expect(parseRoomFromSearch("?room=bad%20code")).toBeNull();
  });

  it("falls back to window.location.search when omitted", () => {
    (globalThis as { window?: unknown }).window = { location: { search: "?room=Live-2345" } };
    expect(parseRoomFromSearch()).toBe("live-2345");
  });
});

describe("buildJoinUrl", () => {
  it("builds origin + pathname + ?room= for the root deploy", () => {
    expect(
      buildJoinUrl("abc23456", {
        origin: "https://woyken.github.io",
        pathname: "/project-icicle-break/",
      }),
    ).toBe("https://woyken.github.io/project-icicle-break/?room=abc23456");
  });

  it("works under PR-preview subpaths and strips query/hash naturally", () => {
    expect(
      buildJoinUrl("abc23456", {
        origin: "https://woyken.github.io",
        pathname: "/project-icicle-break/pr-preview/pr-42/",
      }),
    ).toBe("https://woyken.github.io/project-icicle-break/pr-preview/pr-42/?room=abc23456");
    expect(buildJoinUrl("abc23456", { origin: "http://localhost:5173", pathname: "/" })).toBe(
      "http://localhost:5173/?room=abc23456",
    );
  });

  it("encodes the room id and carries self-certifying ids", () => {
    const selfCert = "room2345~AbCdEfGhIjKlMnOpQrStUv";
    const url = buildJoinUrl(selfCert, { origin: "https://example.test", pathname: "/game/" });
    expect(url).toBe(`https://example.test/game/?room=${encodeURIComponent(selfCert)}`);
    const parsed = new URL(url);
    expect(parseRoomFromSearch(parsed.search)).toBe(selfCert);
  });

  it("uses window.location when loc is omitted", () => {
    (globalThis as { window?: unknown }).window = {
      location: { origin: "https://example.test", pathname: "/sub/", search: "?x=1", hash: "#h" },
    };
    expect(buildJoinUrl("wxyz-2345")).toBe("https://example.test/sub/?room=wxyz-2345");
  });
});

describe("getSignalRelayUrls", () => {
  it("returns null without the hook or with invalid values", () => {
    expect(getSignalRelayUrls()).toBeNull();
    (globalThis as { window?: unknown }).window = {};
    expect(getSignalRelayUrls()).toBeNull();
    (globalThis as { window?: unknown }).window = { __ICICLE_RELAY_URLS__: "ws://127.0.0.1:1234" };
    expect(getSignalRelayUrls()).toBeNull();
    (globalThis as { window?: unknown }).window = { __ICICLE_RELAY_URLS__: [] };
    expect(getSignalRelayUrls()).toBeNull();
    (globalThis as { window?: unknown }).window = {
      __ICICLE_RELAY_URLS__: ["https://relay", "ftp://x", 42, ""],
    };
    expect(getSignalRelayUrls()).toBeNull();
  });

  it("reads ws:// and wss:// entries and ignores invalid ones", () => {
    (globalThis as { window?: unknown }).window = {
      __ICICLE_RELAY_URLS__: ["ws://127.0.0.1:7777", " wss://relay.example ", "http://nope", 7],
    };
    expect(getSignalRelayUrls()).toEqual(["ws://127.0.0.1:7777", "wss://relay.example"]);
  });
});
