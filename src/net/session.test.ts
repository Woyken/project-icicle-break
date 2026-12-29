import { describe, expect, it, vi } from "vite-plus/test";
import { createRun } from "../sim/createRun";
import type { RunState } from "../sim/types";
import {
  buildStaticState,
  buildViewSnapshot,
  parseHello,
  parseRunStaticState,
  parseViewSnapshot,
  sanitizeLocalPenguins,
  sanitizeName,
  type InputEntry,
  type NetRosterEntry,
  type NetPenguinSpec,
  type RunStaticState,
  type ViewSnapshot,
} from "./protocol";

// ---------------------------------------------------------------------------
// In-memory fake Trystero room network (no WebRTC)
// ---------------------------------------------------------------------------

const fakeNet = vi.hoisted(() => {
  type Handler = (
    data: unknown,
    ctx: { peerId: string; userId: string; roles: string[] },
  ) => unknown;

  class FakeAction {
    room: FakeRoom;
    name: string;
    handlers: Handler[] = [];
    constructor(room: FakeRoom, name: string) {
      this.room = room;
      this.name = name;
    }
    send(data: unknown, options?: { target?: string | string[] | null }): Promise<void> {
      const room = this.room;
      if (room.left) return Promise.resolve();
      const target = options?.target ?? null;
      room.net.sends.push({
        roomId: room.roomId,
        peerId: room.selfPeerId,
        action: this.name,
        data,
        target,
      });
      for (const peer of room.net.peersOf(room, target)) {
        let payload: unknown = data;
        if (room.binaryActions.has(this.name)) {
          if (data instanceof Uint8Array) payload = data.slice();
          else if (data instanceof ArrayBuffer) payload = new Uint8Array(data).slice();
        } else {
          payload = JSON.parse(JSON.stringify(data));
        }
        const targetAction = peer.action(this.name);
        const senderPeerId = room.selfPeerId;
        queueMicrotask(() => {
          if (peer.left) return;
          for (const handler of [...targetAction.handlers]) {
            try {
              handler(payload, { peerId: senderPeerId, userId: senderPeerId, roles: [] });
            } catch (err) {
              room.errors.push(err);
            }
          }
        });
      }
      return Promise.resolve();
    }
    onMessage(handler: Handler): () => void {
      this.handlers.push(handler);
      return () => {
        const index = this.handlers.indexOf(handler);
        if (index >= 0) this.handlers.splice(index, 1);
      };
    }
    onReceive(handler: unknown): () => void {
      void handler;
      return () => {};
    }
    onReceiveProgress(handler: unknown): () => void {
      void handler;
      return () => {};
    }
  }

  class FakeRoom {
    net: FakeNet;
    roomId: string;
    baseRoomId: string;
    selfPeerId: string;
    userId: string;
    isHost: boolean;
    left = false;
    actions = new Map<string, FakeAction>();
    binaryActions = new Set<string>(["snapshot", "input"]);
    peerJoinHandlers: ((ctx: { peerId: string; userId: string }) => unknown)[] = [];
    peerLeaveHandlers: ((ctx: { peerId: string; userId: string }) => unknown)[] = [];
    errorHandlers: ((error: { code?: string; message?: string }) => unknown)[] = [];
    errors: unknown[] = [];
    ready: Promise<void> = Promise.resolve();
    constructor(
      net: FakeNet,
      roomId: string,
      baseRoomId: string,
      selfPeerId: string,
      isHost: boolean,
    ) {
      this.net = net;
      this.roomId = roomId;
      this.baseRoomId = baseRoomId;
      this.selfPeerId = selfPeerId;
      this.userId = `${selfPeerId}user`;
      this.isHost = isHost;
    }
    makeAction(name: string): FakeAction {
      let action = this.actions.get(name);
      if (!action) {
        action = new FakeAction(this, name);
        this.actions.set(name, action);
      }
      return action;
    }
    action(name: string): FakeAction {
      return this.makeAction(name);
    }
    async getSelf(): Promise<Record<string, unknown>> {
      return {
        peerId: this.selfPeerId,
        userId: this.userId,
        identityPersistence: "local",
        roomId: this.roomId,
        baseRoomId: this.baseRoomId,
        isAdmin: this.isHost,
        roles: [],
      };
    }
    async leave(): Promise<void> {
      if (this.left) return;
      const remaining = this.net.peersOf(this, null);
      this.left = true;
      this.net.remove(this);
      for (const peer of remaining) {
        const leftPeerId = this.selfPeerId;
        const userId = this.userId;
        queueMicrotask(() => {
          if (peer.left) return;
          for (const handler of [...peer.peerLeaveHandlers]) {
            try {
              handler({ peerId: leftPeerId, userId });
            } catch (err) {
              peer.errors.push(err);
            }
          }
        });
      }
    }
    onPeerLeave(handler: (ctx: { peerId: string; userId: string }) => unknown): () => void {
      this.peerLeaveHandlers.push(handler);
      return () => {
        const index = this.peerLeaveHandlers.indexOf(handler);
        if (index >= 0) this.peerLeaveHandlers.splice(index, 1);
      };
    }
    onPeerJoin(handler: (ctx: { peerId: string; userId: string }) => unknown): () => void {
      this.peerJoinHandlers.push(handler);
      return () => {
        const index = this.peerJoinHandlers.indexOf(handler);
        if (index >= 0) this.peerJoinHandlers.splice(index, 1);
      };
    }
    onError(handler: (error: { code?: string; message?: string }) => unknown): () => void {
      this.errorHandlers.push(handler);
      return () => {
        const index = this.errorHandlers.indexOf(handler);
        if (index >= 0) this.errorHandlers.splice(index, 1);
      };
    }
    emitError(error: { code?: string; message?: string }): void {
      for (const handler of [...this.errorHandlers]) handler(error);
    }
  }

  class FakeNet {
    rooms = new Map<string, Set<FakeRoom>>();
    sends: { roomId: string; peerId: string; action: string; data: unknown; target: unknown }[] =
      [];
    peerCounter = 0;
    hostCounter = 0;
    async openRoom(
      roomId: string,
      isHost: boolean,
    ): Promise<{ room: FakeRoom; self: Record<string, unknown> }> {
      let effective = roomId;
      if (isHost && !roomId.includes("~")) {
        this.hostCounter += 1;
        const suffix = `HOSTUSER${String(this.hostCounter).padStart(14, "0")}`.slice(0, 22);
        effective = `${roomId}~${suffix}`;
      }
      this.peerCounter += 1;
      const selfPeerId = `peer-${this.peerCounter}`;
      const baseRoomId = roomId.split("~")[0] ?? roomId;
      const room = new FakeRoom(this, effective, baseRoomId, selfPeerId, isHost);
      const set = this.rooms.get(effective) ?? new Set<FakeRoom>();
      const existingPeers = [...set].filter((peer) => !peer.left);
      set.add(room);
      this.rooms.set(effective, set);
      // Trystero-style onPeerJoin: notify both sides shortly after the room opens
      // (macrotask so handlers/actions are wired first).
      for (const peer of existingPeers) {
        const newPeerId = selfPeerId;
        const newUserId = `${selfPeerId}user`;
        const existingPeerId = peer.selfPeerId;
        const existingUserId = peer.userId;
        setTimeout(() => {
          if (room.left || peer.left) return;
          for (const handler of [...peer.peerJoinHandlers]) {
            try {
              handler({ peerId: newPeerId, userId: newUserId });
            } catch (err) {
              peer.errors.push(err);
            }
          }
          for (const handler of [...room.peerJoinHandlers]) {
            try {
              handler({ peerId: existingPeerId, userId: existingUserId });
            } catch (err) {
              room.errors.push(err);
            }
          }
        }, 0);
      }
      const self = {
        peerId: selfPeerId,
        userId: `${selfPeerId}user`,
        identityPersistence: "local",
        roomId: effective,
        baseRoomId,
        isAdmin: isHost,
        roles: [],
      };
      return { room, self };
    }
    remove(room: FakeRoom): void {
      const set = this.rooms.get(room.roomId);
      if (!set) return;
      set.delete(room);
      if (set.size === 0) this.rooms.delete(room.roomId);
    }
    peersOf(room: FakeRoom, target: string | string[] | null): FakeRoom[] {
      if (room.left) return [];
      const set = this.rooms.get(room.roomId);
      if (!set) return [];
      const list = [...set].filter((peer) => peer !== room && !peer.left);
      if (target === null) return list;
      const targets = Array.isArray(target) ? target : [target];
      return list.filter((peer) => targets.includes(peer.selfPeerId));
    }
  }

  const net = new FakeNet();
  return { net, FakeNet };
});

vi.mock("./room", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("./room");
  return {
    ...actual,
    openRoom: (roomId: string, isHost: boolean) =>
      fakeNet.net.openRoom(roomId, isHost) as unknown as ReturnType<typeof actual.openRoom>,
  };
});

import {
  createHostNet,
  freezeRunAssignments,
  normalizeHostParty,
  renumberLobbyPenguins,
  sanitizeRemoteInputs,
  collectRunPlayers,
  isPenguinOwnedBy,
  type NetLobbyView,
  type RosterDevice,
} from "./hostSession";
import {
  deriveLocalIds,
  deriveLocalIdsFromStaticParty,
  HELLO_RETRY_INTERVAL_MS,
  joinGuestNet,
  parseWelcomeResponse,
  sampleTimedStates,
  type NetGuestLobby,
  type TimedSnapshotState,
} from "./guestSession";

async function flush(times = 4): Promise<void> {
  for (let round = 0; round < times; round++) {
    for (let i = 0; i < 8; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function flushFakeTimers(times = 4): Promise<void> {
  for (let round = 0; round < times; round++) {
    for (let i = 0; i < 8; i++) await Promise.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
}

function helloCount(roomId: string, peerId: string): number {
  return fakeNet.net.sends.filter(
    (send) => send.roomId === roomId && send.peerId === peerId && send.action === "hello",
  ).length;
}

function joinable(roomId: string): void {
  expect(roomId).toMatch(/^[a-z0-9-]{4,32}~[0-9A-Za-z]{22}$/);
}

// ---------------------------------------------------------------------------
// Pure helper tests
// ---------------------------------------------------------------------------

describe("hello / party validation", () => {
  it("parses and sanitises valid hello messages", () => {
    const parsed = parseHello({
      t: "hello",
      name: "  Ben   the  Penguin  ",
      penguins: [
        { name: "Pip", colorIndex: 99 },
        { name: "", colorIndex: -4 },
      ],
      resumeToken: "  token-123  ",
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe("Ben the Pengui");
    expect(parsed!.penguins).toEqual([
      { name: "Pip", colorIndex: 5 },
      { name: "Penguin 2", colorIndex: 0 },
    ]);
    // Empty name falls back per-slot; token trimmed.
    expect(parsed!.resumeToken).toBe("token-123");
  });

  it("rejects malformed hello messages", () => {
    expect(parseHello(null)).toBeNull();
    expect(
      parseHello({ t: "nope", name: "A", penguins: [{ name: "P", colorIndex: 0 }] }),
    ).toBeNull();
    expect(parseHello({ t: "hello", name: "A", penguins: [] })).toBeNull();
    expect(parseHello({ t: "hello", name: "A", penguins: "nope" })).toBeNull();
    expect(
      parseHello({ t: "hello", name: "A", penguins: [{ name: "P", colorIndex: 0 }, 5] }),
    ).toBeNull();
    expect(
      parseHello({
        t: "hello",
        name: "A",
        penguins: Array.from({ length: 7 }, (_, i) => ({ name: `P${i}`, colorIndex: 0 })),
      }),
    ).toBeNull();
    expect(parseHello({ t: "hello", penguins: [{ name: "P", colorIndex: 0 }] })).toBeNull();
  });

  it("sanitises local parties to 1..6 entries", () => {
    expect(sanitizeLocalPenguins([], "Solo")).toEqual([{ name: "Solo", colorIndex: 0 }]);
    expect(sanitizeLocalPenguins("bad", "Solo")).toEqual([{ name: "Solo", colorIndex: 0 }]);
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `P${i}`, colorIndex: i }));
    expect(sanitizeLocalPenguins(many, "Solo")).toHaveLength(6);
    expect(sanitizeLocalPenguins([{ name: "", colorIndex: 99 }], "Solo")).toEqual([
      { name: "Solo", colorIndex: 5 },
    ]);
    expect(sanitizeName("  a   b  ", "Fallback")).toBe("a b");
  });

  it("normalises host options", () => {
    expect(normalizeHostParty("  ", [{ name: "A", colorIndex: 0 }])).toEqual({
      label: "Host",
      penguins: [{ name: "A", colorIndex: 0 }],
    });
    expect(normalizeHostParty("Hosty", [])).toEqual({
      label: "Hosty",
      penguins: [{ name: "Hosty", colorIndex: 0 }],
    });
  });

  it("parses welcome responses defensively", () => {
    expect(parseWelcomeResponse(null)).toBeNull();
    expect(parseWelcomeResponse({ t: "welcome", ok: false, reason: "room-full" })).toEqual({
      t: "welcome",
      ok: false,
      reason: "room-full",
    });
    expect(parseWelcomeResponse({ t: "welcome", ok: false, reason: "weird" })).toEqual({
      t: "welcome",
      ok: false,
      reason: "bad-hello",
    });
    const ok = parseWelcomeResponse({
      t: "welcome",
      ok: true,
      hostPeerId: "host-1",
      you: { peerId: "me", penguinIds: [2, 99, 2, 3] },
      roster: [
        {
          peerId: "host-1",
          label: "Host",
          isHost: true,
          connected: true,
          penguins: [{ name: "A", colorIndex: 0, penguinId: 1 }],
        },
        {
          peerId: "me",
          label: "Guest",
          isHost: false,
          connected: true,
          penguins: [{ name: "B", colorIndex: 1, penguinId: 2 }],
        },
      ],
      status: "lobby",
    });
    expect(ok).not.toBeNull();
    if (ok && ok.ok) {
      expect(ok.hostPeerId).toBe("host-1");
      expect(ok.you.penguinIds).toEqual([2, 3]);
      expect(ok.roster).toHaveLength(2);
    }
  });
});

describe("host roster/input helpers", () => {
  function device(overrides: Partial<RosterDevice>): RosterDevice {
    return {
      peerId: "p",
      label: "Dev",
      isHost: false,
      connected: true,
      penguins: [{ name: "A", colorIndex: 0, penguinId: null }],
      resumeToken: null,
      ...overrides,
    };
  }

  it("renumbers lobby penguins sequentially in roster order", () => {
    const devices = [
      device({
        peerId: "host",
        isHost: true,
        penguins: [
          { name: "H1", colorIndex: 0, penguinId: null },
          { name: "H2", colorIndex: 1, penguinId: null },
        ],
      }),
      device({ peerId: "g1", penguins: [{ name: "G1", colorIndex: 2, penguinId: null }] }),
      device({
        peerId: "g2",
        penguins: [
          { name: "G2", colorIndex: 3, penguinId: null },
          { name: "G3", colorIndex: 4, penguinId: null },
        ],
      }),
    ];
    renumberLobbyPenguins(devices);
    expect(devices[0]!.penguins.map((p) => p.penguinId)).toEqual([1, 2]);
    expect(devices[1]!.penguins.map((p) => p.penguinId)).toEqual([3]);
    expect(devices[2]!.penguins.map((p) => p.penguinId)).toEqual([4, 5]);
  });

  it("collects run players in roster order, skipping disconnected guests, capped at 6", () => {
    const devices = [
      device({
        peerId: "host",
        isHost: true,
        penguins: [
          { name: "H1", colorIndex: 0, penguinId: null },
          { name: "H2", colorIndex: 1, penguinId: null },
        ],
      }),
      device({
        peerId: "g1",
        connected: false,
        penguins: [{ name: "Gone", colorIndex: 2, penguinId: null }],
      }),
      device({
        peerId: "g2",
        connected: true,
        penguins: [
          { name: "G2", colorIndex: 3, penguinId: null },
          { name: "G3", colorIndex: 4, penguinId: null },
        ],
      }),
      device({
        peerId: "g3",
        connected: true,
        penguins: [
          { name: "G4", colorIndex: 5, penguinId: null },
          { name: "G5", colorIndex: 0, penguinId: null },
          { name: "G6", colorIndex: 1, penguinId: null },
        ],
      }),
    ];
    const players = collectRunPlayers(devices);
    expect(players).toHaveLength(6);
    expect(players.map((p) => [p.id, p.peerId, p.name])).toEqual([
      [1, "host", "H1"],
      [2, "host", "H2"],
      [3, "g2", "G2"],
      [4, "g2", "G3"],
      [5, "g3", "G4"],
      [6, "g3", "G5"],
    ]);
  });

  it("freezes run assignments with ids 1..N and correct ownership", () => {
    const devices = [
      device({
        peerId: "host",
        isHost: true,
        penguins: [{ name: "H1", colorIndex: 0, penguinId: 9 }],
      }),
      device({
        peerId: "g1",
        connected: true,
        penguins: [
          { name: "G1", colorIndex: 1, penguinId: 9 },
          { name: "G2", colorIndex: 2, penguinId: 9 },
        ],
      }),
      device({
        peerId: "gone",
        connected: false,
        penguins: [{ name: "X", colorIndex: 3, penguinId: 9 }],
      }),
    ];
    const { assignments, penguinPeer } = freezeRunAssignments(devices);
    expect(assignments).toEqual({ host: [1], g1: [2, 3] });
    expect(penguinPeer).toEqual({ 1: "host", 2: "g1", 3: "g1" });
    expect(devices[0]!.penguins[0]!.penguinId).toBe(1);
    expect(devices[1]!.penguins.map((p) => p.penguinId)).toEqual([2, 3]);
    expect(isPenguinOwnedBy(assignments, "g1", 2)).toBe(true);
    expect(isPenguinOwnedBy(assignments, "g1", 1)).toBe(false);
    expect(isPenguinOwnedBy(assignments, "nobody", 1)).toBe(false);
  });

  it("filters guest inputs to owned penguins and clamps ranges", () => {
    const entries: InputEntry[] = [
      { id: 2, seq: 99.9, moveX: 3, moveY: -3, interact: true },
      { id: 1, seq: 5, moveX: 0.5, moveY: 0.5, interact: false },
      { id: 3, seq: -4, moveX: Number.NaN, moveY: 0.25, interact: false },
    ];
    const out = sanitizeRemoteInputs(entries, [2, 3]);
    expect(out[1]).toBeUndefined();
    expect(out[2]).toEqual({ seq: 99, moveX: 1, moveY: -1, interact: true });
    expect(out[3]).toEqual({ seq: 0, moveX: 0, moveY: 0.25, interact: false });
  });
});

describe("guest pure helpers", () => {
  it("derives local ids from roster and static party", () => {
    const roster: NetRosterEntry[] = [
      {
        peerId: "host",
        label: "Host",
        isHost: true,
        connected: true,
        penguins: [{ name: "H", colorIndex: 0, penguinId: 1 }],
      },
      {
        peerId: "me",
        label: "Guest",
        isHost: false,
        connected: true,
        penguins: [
          { name: "A", colorIndex: 1, penguinId: 2 },
          { name: "B", colorIndex: 2, penguinId: 3 },
          { name: "C", colorIndex: 3, penguinId: null },
        ],
      },
    ];
    expect(deriveLocalIds(roster, "me")).toEqual([2, 3]);
    expect(deriveLocalIds(roster, "unknown")).toEqual([]);
    expect(
      deriveLocalIdsFromStaticParty(
        [
          { id: 1, name: "H", colorIndex: 0, peerId: "host" },
          { id: 4, name: "A", colorIndex: 1, peerId: "me" },
        ],
        "me",
      ),
    ).toEqual([4]);
  });

  it("samples the interpolation buffer with 120ms delay and 50ms extrapolation cap", () => {
    const a = createRun({ seed: 1 });
    const b = createRun({ seed: 1 });
    const c = createRun({ seed: 1 });
    a.penguins[0]!.x = 0;
    b.penguins[0]!.x = 10;
    c.penguins[0]!.x = 30;
    const samples: TimedSnapshotState[] = [
      { hostTime: 0, recvMs: 1000, state: a },
      { hostTime: 1, recvMs: 2000, state: b },
      { hostTime: 2, recvMs: 3000, state: c },
    ];
    // Single snapshot returns it as-is.
    expect(sampleTimedStates([samples[0]!], 99999)).toBe(a);
    expect(sampleTimedStates([], 0)).toBeNull();
    // At latest arrival: target = 2 - 0.12 = 1.88 → between b(10) and c(30).
    const atArrival = sampleTimedStates(samples, 3000)!;
    expect(atArrival.penguins[0]!.x).toBeCloseTo(10 + 20 * 0.88, 6);
    // 60ms later: target = 1.94.
    const later = sampleTimedStates(samples, 3060)!;
    expect(later.penguins[0]!.x).toBeCloseTo(10 + 20 * 0.94, 6);
    // 120ms later: target = 2.0 → latest.
    expect(sampleTimedStates(samples, 3120)!.penguins[0]!.x).toBe(30);
    // Way beyond newest: clamped to latest (extrapolation cap 50ms), never overshoots.
    expect(sampleTimedStates(samples, 9000)!.penguins[0]!.x).toBe(30);
    // Only two snapshots far apart at same arrival: target 0.88 → 8.8.
    const two = samples.slice(0, 2).map((s) => ({ ...s, recvMs: 5000 }));
    const twoResult = sampleTimedStates(two, 5000)!;
    expect(twoResult.penguins[0]!.x).toBeCloseTo(8.8, 6);
    // Target before oldest returns oldest.
    const closeSamples: TimedSnapshotState[] = [
      { hostTime: 5, recvMs: 1000, state: a },
      { hostTime: 5.1, recvMs: 1000, state: b },
    ];
    expect(sampleTimedStates(closeSamples, 1000)!.penguins[0]!.x).toBe(0);
  });

  it("parseViewSnapshot restores JSON Infinity pierceLeft and rejects malformed input", () => {
    const state = createRun({ seed: 1 });
    state.projectiles = [
      {
        id: 1,
        kind: "fish",
        team: "penguin",
        ownerId: 1,
        x: 1.25,
        y: 2.5,
        vx: 3,
        vy: 4,
        speed: 5,
        radius: 0.4,
        damage: 10,
        knockback: 2,
        ttl: 1,
        maxTtl: 2,
        traveled: 1,
        maxRange: 30,
        pierceLeft: Number.POSITIVE_INFINITY,
        hitIds: [],
        fishPhase: "out",
        attackKind: "frozen_fish",
        startX: 0,
        startY: 0,
      },
    ];
    const snap = buildViewSnapshot(state, []);
    const json = JSON.parse(JSON.stringify(snap)) as ViewSnapshot;
    expect(json.projectiles[0]!.pierceLeft).toBeNull();
    const parsed = parseViewSnapshot(json);
    expect(parsed).not.toBeNull();
    expect(parsed!.projectiles[0]!.pierceLeft).toBe(Number.POSITIVE_INFINITY);
    expect(parseViewSnapshot(null)).toBeNull();
    expect(parseViewSnapshot({ ...json, penguins: "bad" })).toBeNull();
    expect(parseViewSnapshot({ ...json, phase: "nope" })).toBeNull();
  });

  it("parseRunStaticState accepts JSON static round-trips and rejects bad input", () => {
    const state = createRun({
      seed: 3,
      players: [
        { name: "A", colorIndex: 0 },
        { name: "B", colorIndex: 1 },
      ],
    });
    const staticState: RunStaticState = buildStaticState(state, 2, { 1: "host", 2: "guest" });
    const parsed = parseRunStaticState(JSON.parse(JSON.stringify(staticState)));
    expect(parsed).not.toBeNull();
    expect(parsed!.party).toEqual(staticState.party);
    expect(parseRunStaticState({ ...staticState, layout: {} })).toBeNull();
    expect(parseRunStaticState({ ...staticState, party: "x" })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Host/guest integration over the fake room
// ---------------------------------------------------------------------------

describe("host + guest sessions over fake rooms", () => {
  it("handles lobby, party edits, run start, inputs, snapshots, events, lobby return and a second run", async () => {
    const hostLobbies: NetLobbyView[] = [];
    const peerLeftCalls: [string, number[]][] = [];
    let lobbyRequests = 0;
    const host = await createHostNet({
      roomId: "testrun1",
      label: "Host",
      penguins: [
        { name: "H1", colorIndex: 0 },
        { name: "H2", colorIndex: 1 },
      ],
      onLobbyChange: (lobby) => hostLobbies.push(lobby),
      onPeerLeftDuringRun: (peerId, ids) => peerLeftCalls.push([peerId, ids]),
      onGuestRequestLobby: () => {
        lobbyRequests += 1;
      },
    });
    joinable(host.roomId);
    expect(host.roomId.startsWith("testrun1~")).toBe(true);
    expect(host.getLobby().role).toBe("host");
    expect(host.getLobby().status).toBe("hosting");
    expect(host.getLobby().totalPenguins).toBe(2);
    expect(host.getLobby().devices).toHaveLength(1);
    expect(host.getLocalPenguinIds()).toEqual([1, 2]);
    expect(host.getRunPlayers().map((p) => p.id)).toEqual([1, 2]);

    let guestRunState: RunState | null = null;
    let runStarts = 0;
    let toLobbyRoster: NetRosterEntry[] | null = null;
    let hostLeftCount = 0;
    const rejections: string[] = [];
    const guestLobbies: NetGuestLobby[] = [];
    const guest = await joinGuestNet({
      roomId: host.roomId,
      label: "Guest",
      penguins: [
        { name: "G1", colorIndex: 2 },
        { name: "G2", colorIndex: 3 },
      ],
      onLobbyChange: (lobby) => guestLobbies.push(lobby),
      onRunStart: (state) => {
        guestRunState = state;
        runStarts += 1;
      },
      onToLobby: (roster) => {
        toLobbyRoster = roster;
      },
      onHostLeft: () => {
        hostLeftCount += 1;
      },
      onRejected: (reason) => rejections.push(reason),
    });
    await flush();

    expect(guest.getLobby().status).toBe("connected");
    expect(guest.hostPeerId).toBe(host.hostPeerId);
    expect(guest.getLobby().hostPeerId).toBe(host.hostPeerId);
    expect(guest.getLobby().selfPeerId).toBe(guest.selfPeerId);
    expect(guest.getLocalIds()).toEqual([3, 4]);
    expect(host.getLobby().status).toBe("connected");
    expect(host.getLobby().devices).toHaveLength(2);
    expect(host.getLobby().totalPenguins).toBe(4);
    expect(guest.getLobby().devices).toHaveLength(2);
    expect(rejections).toEqual([]);

    // 7th penguin on a third device → room-full.
    const extraRejections: string[] = [];
    let extraCalls = 0;
    const extra = await joinGuestNet({
      roomId: host.roomId,
      label: "Extra",
      penguins: [
        { name: "E1", colorIndex: 4 },
        { name: "E2", colorIndex: 5 },
        { name: "E3", colorIndex: 0 },
      ],
      onRejected: (reason) => {
        extraRejections.push(reason);
        extraCalls += 1;
      },
    });
    await flush();
    expect(extraRejections).toEqual(["room-full"]);
    expect(extraCalls).toBe(1);
    expect(host.getLobby().devices).toHaveLength(2);
    expect(host.getLobby().totalPenguins).toBe(4);
    await extra.leave();

    // Lobby party edits: host update + guest update via hello.
    host.setLocalParty("Hosty", [
      { name: "H1x", colorIndex: 0 },
      { name: "H2x", colorIndex: 1 },
    ]);
    await flush();
    expect(host.getLobby().devices[0]!.label).toBe("Hosty");
    expect(guest.getLobby().devices[0]!.label).toBe("Hosty");
    expect(guest.getLobby().devices[0]!.penguins.map((p) => p.name)).toEqual(["H1x", "H2x"]);

    guest.setLocalParty("G", [{ name: "G1x", colorIndex: 2 }]);
    await flush();
    expect(host.getLobby().devices[1]!.penguins).toHaveLength(1);
    expect(host.getLobby().devices[1]!.penguins[0]!.name).toBe("G1x");
    expect(host.getLobby().totalPenguins).toBe(3);
    expect(guest.getLocalIds()).toEqual([3]);
    expect(host.getRunPlayers()).toEqual([
      { id: 1, peerId: host.hostPeerId, name: "H1x", colorIndex: 0 },
      { id: 2, peerId: host.hostPeerId, name: "H2x", colorIndex: 1 },
      { id: 3, peerId: guest.selfPeerId, name: "G1x", colorIndex: 2 },
    ]);

    // Inputs before a run are ignored.
    guest.sendInputs([{ id: 3, seq: 1, moveX: 1, moveY: 0, interact: true }]);
    await flush();
    expect(host.getRemoteInputs()).toEqual({});

    // Start run.
    const state = createRun({ seed: 123, players: host.getRunPlayers() });
    host.startRun(state);
    await flush();
    expect(runStarts).toBe(1);
    expect(guestRunState).not.toBeNull();
    expect(guestRunState!.penguins.map((p) => p.name)).toEqual(["H1x", "H2x", "G1x"]);
    expect(guestRunState!.layout.igloo).toEqual(state.layout.igloo);
    expect(guest.getLocalIds()).toEqual([3]);
    expect(guest.sampleState(performance.now())).not.toBeNull();
    expect(host.getLocalPenguinIds()).toEqual([1, 2]);

    // Validated inputs: owned ids accepted, others ignored, values clamped.
    guest.sendInputs([
      { id: 3, seq: 5, moveX: 0.5, moveY: -0.5, interact: true },
      { id: 1, seq: 9, moveX: 1, moveY: 1, interact: true },
    ]);
    await flush();
    const remote = host.getRemoteInputs();
    expect(Object.keys(remote)).toEqual(["3"]);
    expect(remote[3]!.seq).toBe(5);
    expect(remote[3]!.moveX).toBeCloseTo(0.5, 1);
    expect(remote[3]!.moveY).toBeCloseTo(-0.5, 1);
    expect(remote[3]!.interact).toBe(true);

    // Binary snapshot broadcast + events dedupe.
    state.penguins[2]!.x = 12.25;
    state.penguins[2]!.y = -4.5;
    const snapshot = buildViewSnapshot(state, [{ id: 1, type: "throw", x: 1.25, y: 2.5 }]);
    host.sendSnapshot(state, snapshot);
    await flush();
    const sampled = guest.sampleState(performance.now());
    expect(sampled).not.toBeNull();
    expect(sampled!.penguins.map((p) => p.name)).toEqual(["H1x", "H2x", "G1x"]);
    expect(sampled!.penguins[2]!.x).toBeCloseTo(12.25, 5);
    expect(sampled!.penguins[2]!.y).toBeCloseTo(-4.5, 5);
    expect(guest.drainEvents().map((e) => [e.id, e.type])).toEqual([[1, "throw"]]);
    expect(guest.drainEvents()).toEqual([]);
    // Repeat snapshot: same event id is not replayed.
    host.sendSnapshot(state, snapshot);
    await flush();
    expect(guest.drainEvents()).toEqual([]);

    // Targeted snapshot to the guest still works.
    host.sendSnapshot(state, snapshot, guest.selfPeerId);
    await flush();

    // Guest lobby request reaches host callback.
    guest.requestLobby();
    await flush();
    expect(lobbyRequests).toBe(1);

    // Host returns the room to lobby.
    host.sendToLobby(state);
    await flush();
    expect(toLobbyRoster).not.toBeNull();
    expect(toLobbyRoster!.map((d) => d.peerId)).toEqual([host.hostPeerId, guest.selfPeerId]);
    expect(guest.sampleState(performance.now())).toBeNull();
    expect(host.getLobby().status).toBe("connected");
    expect(host.getLobby().totalPenguins).toBe(3);
    expect(host.getLobby().devices).toHaveLength(2);
    expect(guest.getLobby().status).toBe("connected");
    expect(guest.getLocalIds()).toEqual([3]);

    // Second run starts cleanly.
    const state2 = createRun({ seed: 456, players: host.getRunPlayers() });
    host.startRun(state2);
    await flush();
    expect(runStarts).toBe(2);
    expect(guest.getLocalIds()).toEqual([3]);

    // Guest disconnects during run → host marks disconnected + callback; expire frees slots.
    await guest.leave();
    await flush();
    expect(peerLeftCalls).toEqual([[guest.selfPeerId, [3]]]);
    const lobbyDuring = host.getLobby();
    expect(lobbyDuring.devices).toHaveLength(2);
    expect(lobbyDuring.devices[1]!.connected).toBe(false);
    expect(lobbyDuring.totalPenguins).toBe(3);
    host.expireDisconnected(guest.selfPeerId);
    expect(host.getLobby().devices).toHaveLength(1);
    expect(host.getLobby().totalPenguins).toBe(2);
    expect(hostLeftCount).toBe(0);

    host.sendToLobby();
    await flush();
    expect(host.getLobby().devices).toHaveLength(1);
    await host.leave();
    await host.leave(); // idempotent
  });

  it("rejects joins during a run unless a resumeToken matches a disconnected device", async () => {
    let resumed: [string, number[]] | null = null;
    const leftDuring: [string, number[]][] = [];
    const host = await createHostNet({
      roomId: "resumer1",
      label: "Host",
      penguins: [{ name: "HostPenguin", colorIndex: 0 }],
      onPeerLeftDuringRun: (peerId, ids) => leftDuring.push([peerId, ids]),
      onPeerResumed: (peerId, ids) => {
        resumed = [peerId, ids];
      },
    });

    let runStarts = 0;
    const guest = await joinGuestNet({
      roomId: host.roomId,
      label: "Guest",
      penguins: [
        { name: "G1", colorIndex: 1 },
        { name: "G2", colorIndex: 2 },
      ],
      resumeToken: "resume-token-abc",
      onRunStart: () => {
        runStarts += 1;
      },
    });
    await flush();
    expect(guest.getLocalIds()).toEqual([2, 3]);

    const state = createRun({ seed: 9, players: host.getRunPlayers() });
    host.startRun(state);
    await flush();
    expect(runStarts).toBe(1);
    expect(host.getLocalPenguinIds()).toEqual([1]);
    expect(guest.getLocalIds()).toEqual([2, 3]);

    // Guest drops mid-run.
    const oldPeerId = guest.selfPeerId;
    await guest.leave();
    await flush();
    expect(leftDuring).toEqual([[oldPeerId, [2, 3]]]);
    expect(host.getLobby().devices[1]!.connected).toBe(false);

    // Wrong token → in-progress rejection.
    const wrongReasons: string[] = [];
    const wrong = await joinGuestNet({
      roomId: host.roomId,
      label: "Intruder",
      penguins: [{ name: "X", colorIndex: 3 }],
      resumeToken: "wrong-token",
      onRejected: (reason) => wrongReasons.push(reason),
    });
    await flush();
    expect(wrongReasons).toEqual(["in-progress"]);
    await wrong.leave();
    expect(host.getLobby().devices).toHaveLength(2);

    // Matching token → reattached to same penguin ids, gets run-start + state.
    let resumedRunState: RunState | null = null;
    const guest2 = await joinGuestNet({
      roomId: host.roomId,
      label: "Guest2",
      penguins: [{ name: "Ignored", colorIndex: 4 }],
      resumeToken: "resume-token-abc",
      onRunStart: (s) => {
        resumedRunState = s;
      },
    });
    await flush();
    expect(resumed).not.toBeNull();
    expect(resumed![1]).toEqual([2, 3]);
    expect(resumed![0]).toBe(guest2.selfPeerId);
    expect(guest2.hostPeerId).toBe(host.hostPeerId);
    expect(guest2.getLocalIds()).toEqual([2, 3]);
    expect(resumedRunState).not.toBeNull();
    expect(resumedRunState!.penguins.map((p) => p.name)).toEqual(["HostPenguin", "G1", "G2"]);
    expect(guest2.sampleState(performance.now())).not.toBeNull();
    expect(host.getLobby().devices[1]!.peerId).toBe(guest2.selfPeerId);
    expect(host.getLobby().devices[1]!.connected).toBe(true);

    // Resumed guest owns its old ids; inputs from it are accepted.
    guest2.sendInputs([{ id: 2, seq: 7, moveX: 0, moveY: 1, interact: false }]);
    await flush();
    expect(host.getRemoteInputs()[2]?.seq).toBe(7);
    expect(host.getRemoteInputs()[1]).toBeUndefined();

    host.sendToLobby();
    await flush();
    await guest2.leave();
    await host.leave();
  });

  it("notifies the guest when the host leaves", async () => {
    const host = await createHostNet({
      roomId: "hostleft1",
      label: "Host",
      penguins: [{ name: "H", colorIndex: 0 }],
    });
    let hostLeftCalls = 0;
    const guest = await joinGuestNet({
      roomId: host.roomId,
      label: "Guest",
      penguins: [{ name: "G", colorIndex: 1 }],
      onHostLeft: () => {
        hostLeftCalls += 1;
      },
    });
    await flush();
    expect(guest.getLobby().status).toBe("connected");
    await host.leave();
    await flush();
    expect(hostLeftCalls).toBe(1);
    expect(guest.getLobby().status).toBe("error");
    expect(guest.getLobby().error).toBe("Host left the game");
    await guest.leave();
  });

  it("times out when no host answers", async () => {
    const reasons: string[] = [];
    const guest = await joinGuestNet({
      roomId: "nohost99",
      label: "Lonely",
      penguins: [{ name: "L", colorIndex: 0 }],
      welcomeTimeoutMs: 35,
      onRejected: (reason) => reasons.push(reason),
    });
    expect(guest.getLobby().status).toBe("connecting");
    await new Promise((resolve) => setTimeout(resolve, 110));
    await flush(1);
    expect(reasons).toEqual(["timeout"]);
    expect(guest.getLobby().status).toBe("error");
    await guest.leave();
  });

  it("sends hello when a peer joins after joinGuestNet (late host connects)", async () => {
    // Guest opens the room first; its initial hello has no peers. The host then
    // joins the same effective room id, so onPeerJoin must trigger a fresh hello.
    const suffix = `LATEHOST${"A".repeat(14)}`;
    expect(suffix).toHaveLength(22);
    const roomId = `lateroom~${suffix}`;
    let guestRunState: RunState | null = null;
    const guest = await joinGuestNet({
      roomId,
      label: "Early",
      penguins: [{ name: "EarlyPenguin", colorIndex: 0 }],
      welcomeTimeoutMs: 5000,
      onRunStart: (state) => {
        guestRunState = state;
      },
    });
    await flush();
    expect(guest.getLobby().status).toBe("connecting");
    expect(guest.hostPeerId).toBeNull();
    expect(helloCount(guest.roomId, guest.selfPeerId)).toBe(1);

    const host = await createHostNet({
      roomId,
      label: "LateHost",
      penguins: [{ name: "HostPenguin", colorIndex: 1 }],
    });
    await flush(6);

    expect(guest.getLobby().status).toBe("connected");
    expect(guest.hostPeerId).toBe(host.hostPeerId);
    expect(guest.getLocalIds()).toEqual([2]);
    expect(host.getLobby().devices).toHaveLength(2);
    expect(host.getLobby().totalPenguins).toBe(2);
    expect(helloCount(guest.roomId, guest.selfPeerId)).toBeGreaterThanOrEqual(2);

    // A run started after the late join still reaches the guest.
    const state = createRun({ seed: 77, players: host.getRunPlayers() });
    host.startRun(state);
    await flush();
    expect(guestRunState).not.toBeNull();
    expect(guestRunState!.penguins.map((p) => p.name)).toEqual(["HostPenguin", "EarlyPenguin"]);
    expect(guest.sampleState(performance.now())).not.toBeNull();

    await guest.leave();
    await host.leave();
  });

  it("retries hello periodically while un-welcomed and stops after leave", async () => {
    vi.useFakeTimers();
    try {
      const guest = await joinGuestNet({
        roomId: "retryrm1",
        label: "Retry",
        penguins: [{ name: "RetryPenguin", colorIndex: 0 }],
        welcomeTimeoutMs: 5000,
      });
      const count = () => helloCount(guest.roomId, guest.selfPeerId);
      expect(count()).toBe(1);
      await vi.advanceTimersByTimeAsync(HELLO_RETRY_INTERVAL_MS + 50);
      expect(count()).toBe(2);
      await vi.advanceTimersByTimeAsync(HELLO_RETRY_INTERVAL_MS);
      expect(count()).toBe(3);
      expect(guest.getLobby().status).toBe("connecting");
      await guest.leave();
      const afterLeave = count();
      await vi.advanceTimersByTimeAsync(HELLO_RETRY_INTERVAL_MS * 4);
      expect(count()).toBe(afterLeave);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops hello retries and the welcome timeout once welcomed", async () => {
    vi.useFakeTimers();
    try {
      const suffix = `RETRYHOST${"B".repeat(13)}`;
      expect(suffix).toHaveLength(22);
      const roomId = `retryrm2~${suffix}`;
      const guest = await joinGuestNet({
        roomId,
        label: "Guest",
        penguins: [{ name: "RetryPenguin", colorIndex: 0 }],
        welcomeTimeoutMs: 5000,
      });
      const count = () => helloCount(roomId, guest.selfPeerId);
      expect(count()).toBe(1);
      await vi.advanceTimersByTimeAsync(HELLO_RETRY_INTERVAL_MS + 10);
      expect(count()).toBe(2);

      const host = await createHostNet({
        roomId,
        label: "Host",
        penguins: [{ name: "HostPenguin", colorIndex: 1 }],
      });
      await flushFakeTimers(6);
      expect(guest.getLobby().status).toBe("connected");
      const afterWelcome = count();
      expect(afterWelcome).toBeGreaterThanOrEqual(3); // includes onPeerJoin hello

      // No more retries, and the 5s welcome timeout must not flip us to error.
      await vi.advanceTimersByTimeAsync(HELLO_RETRY_INTERVAL_MS * 5);
      expect(count()).toBe(afterWelcome);
      expect(guest.getLobby().status).toBe("connected");
      await guest.leave();
      await host.leave();
    } finally {
      vi.useRealTimers();
    }
  });

  it("errors on invalid room codes before opening a room", async () => {
    const reasons: string[] = [];
    await expect(
      joinGuestNet({
        roomId: "no",
        label: "G",
        penguins: [{ name: "G", colorIndex: 0 }],
        onRejected: (reason) => reasons.push(reason),
      }),
    ).rejects.toThrow();
    expect(reasons).toEqual([]);
  });
});

// Keep type imports referenced (used in annotations above) to satisfy noUnusedLocals.
export type { NetPenguinSpec, RunStaticState };
