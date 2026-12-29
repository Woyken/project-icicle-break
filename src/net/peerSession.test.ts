import { describe, expect, it, vi } from "vite-plus/test";
import { createRun } from "../sim/createRun";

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
          for (const handler of targetAction.handlers) {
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
    onReceive(_handler: unknown): () => void {
      return () => {};
    }
    onReceiveProgress(_handler: unknown): () => void {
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
          for (const handler of peer.peerLeaveHandlers) {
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
      for (const handler of this.errorHandlers) handler(error);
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
          for (const handler of peer.peerJoinHandlers) {
            try {
              handler({ peerId: newPeerId, userId: newUserId });
            } catch (err) {
              peer.errors.push(err);
            }
          }
          for (const handler of room.peerJoinHandlers) {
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
// ---------------------------------------------------------------------------
// Hostless peerSession tests
// ---------------------------------------------------------------------------

import {
  admitLobbyMembers,
  buildLobbyRoster,
  clearActivePeerSession,
  clearSavedPeerRun,
  collectPeerRunPlayers,
  compareRunLeadership,
  createPeerNet,
  derivePeerLocalIds,
  loadActivePeerSession,
  loadSavedPeerRun,
  READY_COUNTDOWN_MS,
  requiredReadyCount,
  samplePeerSnapshotStates,
  sanitizePeerInputs,
  type NetPeerLobby,
  type PeerRunContext,
} from "./peerSession";
import {
  buildStaticState,
  buildViewSnapshot,
  decodeRunState,
  encodeRunState,
  parseRunMeta,
  parseRunStaticState,
  parseViewSnapshot,
  type NetRosterEntry,
  type RunMeta,
} from "./protocol";

async function wait(ms = 25): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe("peerSession pure helpers + full-state codec", () => {
  it("requires half the devices (rounded up) to be ready before starting", () => {
    expect(READY_COUNTDOWN_MS).toBe(5000);
    expect(requiredReadyCount(0)).toBe(1);
    expect(requiredReadyCount(1)).toBe(1);
    expect(requiredReadyCount(2)).toBe(1);
    expect(requiredReadyCount(3)).toBe(2);
    expect(requiredReadyCount(4)).toBe(2);
    expect(requiredReadyCount(5)).toBe(3);
    expect(requiredReadyCount(6)).toBe(3);
  });

  it("admits lobby members deterministically under the 6-penguin/6-device cap", () => {
    const members = [
      {
        clientId: "c",
        label: "C",
        penguins: [{ name: "C1", colorIndex: 0 }],
        joinedAt: 300,
        connected: true,
      },
      {
        clientId: "a",
        label: "A",
        penguins: [
          { name: "A1", colorIndex: 0 },
          { name: "A2", colorIndex: 1 },
        ],
        joinedAt: 100,
        connected: true,
      },
      {
        clientId: "off",
        label: "Off",
        penguins: [{ name: "O1", colorIndex: 0 }],
        joinedAt: 50,
        connected: false,
      },
      {
        clientId: "b",
        label: "B",
        penguins: [
          { name: "B1", colorIndex: 2 },
          { name: "B2", colorIndex: 3 },
        ],
        joinedAt: 200,
        connected: true,
      },
      {
        clientId: "d",
        label: "D",
        penguins: [{ name: "D1", colorIndex: 4 }],
        joinedAt: 400,
        connected: true,
      },
      {
        clientId: "e",
        label: "E",
        penguins: [{ name: "E1", colorIndex: 5 }],
        joinedAt: 500,
        connected: true,
      },
    ];
    const admitted = admitLobbyMembers(members);
    expect(admitted.map((m) => m.clientId)).toEqual(["a", "b", "c", "d"]);
    const roster = buildLobbyRoster(members);
    expect(roster.map((d) => d.peerId)).toEqual(["a", "b", "c", "d"]);
    expect(roster.flatMap((d) => d.penguins.map((p) => p.penguinId))).toEqual([1, 2, 3, 4, 5, 6]);
    const players = collectPeerRunPlayers(members);
    expect(players.map((p) => [p.id, p.peerId, p.name])).toEqual([
      [1, "a", "A1"],
      [2, "a", "A2"],
      [3, "b", "B1"],
      [4, "b", "B2"],
      [5, "c", "C1"],
      [6, "d", "D1"],
    ]);
  });

  it("derives local ids and filters/clamps remote inputs", () => {
    const roster: NetRosterEntry[] = [
      {
        peerId: "a",
        label: "A",
        isHost: true,
        connected: true,
        penguins: [{ name: "A", colorIndex: 0, penguinId: 1 }],
      },
      {
        peerId: "me",
        label: "B",
        isHost: false,
        connected: true,
        penguins: [{ name: "B", colorIndex: 1, penguinId: 3 }],
      },
    ];
    expect(
      derivePeerLocalIds(
        roster.flatMap((d) => d.penguins.map((p) => ({ id: p.penguinId ?? 0, peerId: d.peerId }))),
        "me",
      ),
    ).toEqual([3]);
    const out = sanitizePeerInputs(
      [
        { id: 3, seq: 9.9, moveX: 3, moveY: -3, interact: true },
        { id: 1, seq: 5, moveX: 0.5, moveY: 0.5, interact: false },
      ],
      [3],
    );
    expect(Object.keys(out)).toEqual(["3"]);
    expect(out[3]).toEqual({ seq: 9, moveX: 1, moveY: -1, interact: true });
  });

  it("interpolates follower snapshots with 120ms delay and 50ms extrapolation", () => {
    const a = createRun({ seed: 1 });
    const b = createRun({ seed: 1 });
    const c = createRun({ seed: 1 });
    a.penguins[0]!.x = 0;
    b.penguins[0]!.x = 10;
    c.penguins[0]!.x = 30;
    const samples = [
      { hostTime: 0, recvMs: 1000, state: a },
      { hostTime: 1, recvMs: 2000, state: b },
      { hostTime: 2, recvMs: 3000, state: c },
    ];
    expect(samplePeerSnapshotStates([], 0)).toBeNull();
    expect(samplePeerSnapshotStates([samples[0]!], 99999)).toBe(a);
    expect(samplePeerSnapshotStates(samples, 3000)!.penguins[0]!.x).toBeCloseTo(10 + 20 * 0.88, 6);
    expect(samplePeerSnapshotStates(samples, 9000)!.penguins[0]!.x).toBe(30);
  });

  it("orders run leadership by epoch then deterministic client id", () => {
    expect(compareRunLeadership({ epoch: 2, leaderId: "z" }, { epoch: 1, leaderId: "a" })).toBe(
      "newer",
    );
    expect(compareRunLeadership({ epoch: 1, leaderId: "b" }, { epoch: 1, leaderId: "a" })).toBe(
      "older",
    );
    expect(compareRunLeadership({ epoch: 1, leaderId: "a" }, { epoch: 1, leaderId: "b" })).toBe(
      "newer",
    );
    expect(compareRunLeadership({ epoch: 1, leaderId: "a" }, { epoch: 1, leaderId: "a" })).toBe(
      "same",
    );
    expect(compareRunLeadership({ epoch: 1, leaderId: "a" }, null)).toBe("newer");
  });

  it("round-trips full RunState including Infinity pierce and run metadata", () => {
    const state = createRun({ seed: 4242 });
    state.penguins[0]!.x = 12.5;
    state.enemies.push({
      id: 99,
      type: "flea",
      x: 1,
      y: 2,
      hp: 5,
      maxHp: 20,
      state: "chase",
      targetId: 1,
      attackTimer: 0,
      fleeTimer: 0,
      stealing: false,
      telegraph: false,
      knockX: 0,
      knockY: 0,
      chillFactor: 0,
      chillTimer: 0,
      farTimer: 0,
      isAdd: false,
    });
    state.projectiles.push({
      id: 5,
      kind: "fish",
      team: "penguin",
      ownerId: 1,
      x: 0,
      y: 0,
      vx: 1,
      vy: 0,
      speed: 11,
      radius: 0.4,
      damage: 12,
      knockback: 0,
      ttl: 1,
      maxTtl: 1,
      traveled: 0,
      maxRange: 7,
      pierceLeft: Number.POSITIVE_INFINITY,
      hitIds: [],
      fishPhase: "out",
      attackKind: "frozen_fish",
      startX: 0,
      startY: 0,
    });
    const text = encodeRunState(state);
    const decoded = decodeRunState(text);
    expect(decoded).not.toBeNull();
    expect(decoded!.seed).toBe(4242);
    expect(decoded!.penguins[0]!.x).toBe(12.5);
    expect(decoded!.projectiles[0]!.pierceLeft).toBe(Number.POSITIVE_INFINITY);
    expect(decoded!.enemies).toHaveLength(1);
    expect(decodeRunState("not json")).toBeNull();
    expect(decodeRunState(JSON.stringify({ seed: 1 }))).toBeNull();

    const meta: RunMeta = {
      runKey: "100-a",
      runId: 100,
      seed: 4242,
      startedAt: 100,
      leaderId: "a",
      epoch: 2,
      assignments: { a: [1], b: [2] },
      penguinPeer: { 1: "a", 2: "b" },
      tokens: { a: "t1", b: "t2" },
    };
    expect(parseRunMeta(meta)).toEqual(meta);
    expect(parseRunMeta({ ...meta, runKey: "" })).toBeNull();
    const staticState = buildStaticState(state, 100, { 1: "a" });
    const staticParsed = parseRunStaticState(JSON.parse(JSON.stringify(staticState)));
    expect(staticParsed?.layout.igloo).toEqual(state.layout.igloo);
    const snap = buildViewSnapshot(state, [{ id: 1, type: "throw", x: 1, y: 2 }]);
    expect(parseViewSnapshot(JSON.parse(JSON.stringify(snap)))?.penguins).toHaveLength(1);
  });

  it("persists active room and saved-run helpers safely when storage exists", () => {
    const map = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    });
    try {
      clearActivePeerSession();
      expect(loadActivePeerSession()).toBeNull();
      expect(loadSavedPeerRun("room1234")).toBeNull();
      clearSavedPeerRun("room1234");
      clearActivePeerSession();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("hostless peer rooms over fake WebRTC", () => {
  it("lets equal peers join, edit parties, start a run, exchange inputs/snapshots, and return to lobby", async () => {
    const aLobbies: NetPeerLobby[] = [];
    const bLobbies: NetPeerLobby[] = [];
    const bRejections: string[] = [];
    let bRun: PeerRunContext | null = null;
    let aToLobby = 0;
    let bToLobby = 0;
    const a = await createPeerNet({
      mode: "create",
      clientId: "client-1",
      roomId: "peer-room-1",
      label: "Aurora",
      penguins: [
        { name: "A1", colorIndex: 0 },
        { name: "A2", colorIndex: 1 },
      ],
      onLobbyChange: (l) => aLobbies.push(l),
      onToLobby: () => {
        aToLobby += 1;
      },
    });
    expect(a.roomId).toBe("peer-room-1");
    expect(a.getLobby().devices).toHaveLength(1);
    expect(a.getLobby().totalPenguins).toBe(2);

    const b = await createPeerNet({
      mode: "join",
      clientId: "client-2",
      roomId: "peer-room-1",
      label: "Nova",
      penguins: [
        { name: "B1", colorIndex: 2 },
        { name: "B2", colorIndex: 3 },
      ],
      onLobbyChange: (l) => bLobbies.push(l),
      onRejected: (r) => bRejections.push(r),
      onRunEnter: (ctx) => {
        bRun = ctx;
      },
      onToLobby: () => {
        bToLobby += 1;
      },
    });
    await wait(40);
    expect(bRejections).toEqual([]);
    expect(a.getLobby().devices).toHaveLength(2);
    expect(a.getLobby().totalPenguins).toBe(4);
    expect(b.getLobby().devices).toHaveLength(2);
    expect(b.getLobby().totalPenguins).toBe(4);
    expect(b.getLobby().status).toBe("connected");

    // Third device with 3 penguins is rejected room-full by existing members.
    const rejected: string[] = [];
    const c = await createPeerNet({
      mode: "join",
      clientId: "client-3",
      roomId: "peer-room-1",
      label: "Third",
      penguins: [
        { name: "C1", colorIndex: 4 },
        { name: "C2", colorIndex: 5 },
        { name: "C3", colorIndex: 0 },
      ],
      onRejected: (r) => rejected.push(r),
    });
    await wait(50);
    expect(rejected).toEqual(["room-full"]);
    expect(a.getLobby().devices).toHaveLength(2);
    await c.leave();

    // Party edits sync both ways.
    a.setLocalParty("Aurora X", [{ name: "A1x", colorIndex: 0 }]);
    b.setLocalParty("Nova X", [{ name: "B1x", colorIndex: 2 }]);
    await wait(40);
    expect(a.getLobby().totalPenguins).toBe(2);
    expect(b.getLobby().totalPenguins).toBe(2);
    expect(
      a
        .getLobby()
        .devices.map((d) => d.penguins[0]!.name)
        .sort(),
    ).toEqual(["A1x", "B1x"]);

    // Start run from peer A (temporary leader epoch 1).
    const players = a.getRunPlayers();
    expect(players.map((p) => p.id)).toEqual([1, 2]);
    const state = createRun({ seed: 99, players });
    const meta = a.startRun(state);
    expect(meta.leaderId).toBe(a.selfPeerId);
    expect(meta.epoch).toBe(1);
    await wait(50);
    expect(bRun).not.toBeNull();
    expect(bRun!.isLeader).toBe(false);
    expect(bRun!.localIds).toEqual([2]);
    expect(bRun!.meta.leaderId).toBe(a.selfPeerId);
    expect(b.sampleState(performance.now())).not.toBeNull();

    // Inputs are filtered to owned penguins and clamped.
    b.sendInputs([
      { id: 2, seq: 5, moveX: 2, moveY: -0.5, interact: true },
      { id: 1, seq: 9, moveX: 1, moveY: 1, interact: true },
    ]);
    await wait(30);
    const remote = a.getRemoteInputs();
    expect(Object.keys(remote)).toEqual(["2"]);
    expect(remote[2]!.seq).toBe(5);
    expect(remote[2]!.moveX).toBeCloseTo(1, 2);
    expect(remote[2]!.moveY).toBeCloseTo(-0.5, 2);
    expect(remote[2]!.interact).toBe(true);

    // Snapshot/event propagation + dedupe.
    state.penguins[1]!.x = 12.25;
    state.penguins[1]!.y = -4.5;
    const snapshot = buildViewSnapshot(state, [{ id: 1, type: "throw", x: 1, y: 2 }]);
    a.sendSnapshot(state, snapshot);
    await wait(30);
    const sampled = b.sampleState(performance.now());
    expect(sampled!.penguins.find((p) => p.id === 2)!.x).toBeCloseTo(12.25, 4);
    expect(b.drainEvents().map((e) => [e.id, e.type])).toEqual([[1, "throw"]]);
    a.sendSnapshot(state, snapshot);
    await wait(30);
    expect(b.drainEvents()).toEqual([]);

    // Any peer can return the room to the lobby; both reset and keep the roster.
    b.requestLobby();
    await wait(40);
    expect(aToLobby).toBe(1);
    expect(bToLobby).toBe(1);
    expect(a.getLobby().devices).toHaveLength(2);
    expect(b.getLobby().devices).toHaveLength(2);
    expect(a.isLeader()).toBe(false);

    // Second run works from either peer, now started by B.
    const secondState = createRun({ seed: 100, players: b.getRunPlayers() });
    const secondMeta = b.startRun(secondState);
    expect(secondMeta.leaderId).toBe(b.selfPeerId);
    await wait(50);
    expect(a.getRunMeta()?.leaderId).toBe(b.selfPeerId);
    expect(a.getLocalIds()).toEqual([1]);

    await a.leave();
    await b.leave();
  });

  it("lets a new joiner wait in the lobby while a run is active, then joins the lobby when it ends", async () => {
    const a = await createPeerNet({
      mode: "create",
      clientId: "client-4",
      roomId: "peer-room-2",
      label: "A",
      penguins: [{ name: "A", colorIndex: 0 }],
    });
    const b = await createPeerNet({
      mode: "join",
      clientId: "client-5",
      roomId: "peer-room-2",
      label: "B",
      penguins: [{ name: "B", colorIndex: 1 }],
    });
    await wait(40);
    a.startRun(createRun({ seed: 5, players: a.getRunPlayers() }));
    await wait(30);
    const rejected: string[] = [];
    let cEnteredRun = 0;
    let cToLobby = 0;
    const c = await createPeerNet({
      mode: "join",
      clientId: "client-6",
      roomId: "peer-room-2",
      label: "C",
      penguins: [{ name: "C", colorIndex: 2 }],
      onRejected: (r) => rejected.push(r),
      onRunEnter: () => {
        cEnteredRun += 1;
      },
      onToLobby: () => {
        cToLobby += 1;
      },
    });
    await wait(80);
    expect(rejected).toEqual([]);
    expect(cEnteredRun).toBe(0);
    expect(c.getRunMeta()).toBeNull();
    expect(c.getLobby().gameInProgress).toBe(true);
    expect(c.getLobby().devices).toHaveLength(3);
    // The existing players stay in their run; the waiter is not part of it.
    expect(a.getRunMeta()?.leaderId).toBe(a.selfPeerId);
    expect(b.getRunMeta()?.leaderId).toBe(a.selfPeerId);

    // Ending the run returns everyone (including the waiter) to the lobby.
    b.requestLobby();
    await wait(80);
    expect(cToLobby).toBe(1);
    expect(c.getLobby().gameInProgress).toBe(false);
    expect(c.getLobby().devices).toHaveLength(3);
    expect(c.getLobby().selfReady).toBe(false);
    expect(a.getLobby().devices).toHaveLength(3);
    expect(b.getLobby().devices).toHaveLength(3);
    await c.leave();
    await a.leave();
    await b.leave();
  });

  it("counts ready checkmarks per player/penguin, not per device", async () => {
    const a = await createPeerNet({
      mode: "create",
      clientId: "client-players-a",
      roomId: "peer-room-players",
      label: "A",
      penguins: [
        { name: "A1", colorIndex: 0 },
        { name: "A2", colorIndex: 1 },
        { name: "A3", colorIndex: 2 },
      ],
      joinedAt: 100,
    });
    const b = await createPeerNet({
      mode: "join",
      clientId: "client-players-b",
      roomId: "peer-room-players",
      label: "B",
      penguins: [{ name: "B1", colorIndex: 3 }],
      joinedAt: 200,
    });
    const c = await createPeerNet({
      mode: "join",
      clientId: "client-players-c",
      roomId: "peer-room-players",
      label: "C",
      penguins: [{ name: "C1", colorIndex: 4 }],
      joinedAt: 300,
    });
    const d = await createPeerNet({
      mode: "join",
      clientId: "client-players-d",
      roomId: "peer-room-players",
      label: "D",
      penguins: [{ name: "D1", colorIndex: 5 }],
      joinedAt: 400,
    });
    await wait(60);
    // 3 local players on A + 3 remote phone players = 6 players -> need 3 checkmarks.
    expect(a.getLobby().totalPenguins).toBe(6);
    expect(a.getLobby().requiredReady).toBe(3);
    expect(a.getLobby().readyCount).toBe(0);

    b.setReady(true);
    await wait(60);
    expect(a.getLobby().readyCount).toBe(1);
    expect(a.getLobby().countdownRemainingMs).toBeNull();
    c.setReady(true);
    await wait(60);
    expect(a.getLobby().readyCount).toBe(2);
    expect(a.getLobby().countdownRemainingMs).toBeNull();

    // Third remote phone checkmark reaches 3/6 players -> countdown starts.
    d.setReady(true);
    await wait(90);
    expect(a.getLobby().readyCount).toBe(3);
    expect(a.getLobby().countdownRemainingMs).not.toBeNull();
    expect(a.getLobby().countdownInitiatorId).toBe(b.selfPeerId);
    const roster = a.getLobby().devices;
    expect(roster.find((x) => x.peerId === a.selfPeerId)?.penguins.every((p) => !p.ready)).toBe(
      true,
    );
    expect(
      roster
        .filter((x) => x.peerId !== a.selfPeerId)
        .flatMap((x) => x.penguins)
        .every((p) => p.ready === true),
    ).toBe(true);

    // Dropping support cancels; the device with 3 local penguins adds 3 checkmarks at once.
    d.setReady(false);
    await wait(90);
    expect(a.getLobby().readyCount).toBe(2);
    expect(a.getLobby().countdownRemainingMs).toBeNull();
    a.setReady(true);
    await wait(90);
    expect(a.getLobby().readyCount).toBe(5);
    expect(a.getLobby().countdownRemainingMs).not.toBeNull();
    expect(a.getLobby().countdownInitiatorId).toBe(a.selfPeerId);
    const ownReadyPenguins =
      a.getLobby().devices.find((x) => x.peerId === a.selfPeerId)?.penguins ?? [];
    expect(ownReadyPenguins).toHaveLength(3);
    expect(ownReadyPenguins.every((p) => p.ready === true)).toBe(true);

    await a.leave();
    await b.leave();
    await c.leave();
    await d.leave();
  });

  it("starts a 5s countdown only when at least half the players are ready and cancels if support drops", async () => {
    const a = await createPeerNet({
      mode: "create",
      clientId: "client-ready-a",
      roomId: "peer-room-ready",
      label: "A",
      penguins: [{ name: "A", colorIndex: 0 }],
      joinedAt: 100,
    });
    const b = await createPeerNet({
      mode: "join",
      clientId: "client-ready-b",
      roomId: "peer-room-ready",
      label: "B",
      penguins: [{ name: "B", colorIndex: 1 }],
      joinedAt: 200,
    });
    const c = await createPeerNet({
      mode: "join",
      clientId: "client-ready-c",
      roomId: "peer-room-ready",
      label: "C",
      penguins: [{ name: "C", colorIndex: 2 }],
      joinedAt: 300,
    });
    await wait(50);
    expect(a.getLobby().requiredReady).toBe(2);
    expect(a.getLobby().readyCount).toBe(0);

    // 1 of 3 ready: less than half -> no countdown.
    a.setReady(true);
    await wait(50);
    expect(a.getLobby().readyCount).toBe(1);
    expect(a.getLobby().countdownRemainingMs).toBeNull();
    expect(b.getLobby().devices.find((d) => d.peerId === a.selfPeerId)?.ready).toBe(true);
    expect(c.getLobby().countdownRemainingMs).toBeNull();

    // 2 of 3 ready: threshold met -> earliest ready device initiates a 5s countdown.
    b.setReady(true);
    await wait(80);
    expect(a.getLobby().readyCount).toBe(2);
    expect(a.getLobby().countdownRemainingMs).not.toBeNull();
    expect(a.getLobby().countdownRemainingMs).toBeGreaterThan(0);
    expect(a.getLobby().countdownRemainingMs).toBeLessThanOrEqual(READY_COUNTDOWN_MS);
    expect(a.getLobby().countdownInitiatorId).toBe(a.selfPeerId);
    expect(b.getLobby().countdownRemainingMs).not.toBeNull();
    expect(c.getLobby().countdownRemainingMs).not.toBeNull();

    // Support drops below half -> countdown cancels.
    b.setReady(false);
    await wait(80);
    expect(a.getLobby().readyCount).toBe(1);
    expect(a.getLobby().countdownRemainingMs).toBeNull();
    expect(b.getLobby().countdownRemainingMs).toBeNull();
    expect(c.getLobby().countdownRemainingMs).toBeNull();

    await a.leave();
    await b.leave();
    await c.leave();
  });

  it("automatically hands leadership to a remaining peer and lets the reloaded peer resume its penguin", async () => {
    const a = await createPeerNet({
      mode: "create",
      clientId: "client-7",
      roomId: "peer-room-3",
      label: "A",
      penguins: [{ name: "A", colorIndex: 0 }],
    });
    const bLobbies: NetPeerLobby[] = [];
    let bRun: PeerRunContext | null = null;
    let bRun2: PeerRunContext | null = null;
    const leaderChanges: PeerRunContext[] = [];
    const resumedCalls: [string, number[]][] = [];
    const b = await createPeerNet({
      mode: "join",
      clientId: "client-8",
      roomId: "peer-room-3",
      label: "B",
      penguins: [{ name: "B", colorIndex: 1 }],
      onLobbyChange: (l) => bLobbies.push(l),
      onRunEnter: (ctx) => {
        if (!bRun) bRun = ctx;
        else bRun2 = ctx;
      },
      onLeaderChanged: (ctx) => leaderChanges.push(ctx),
      onPeerResumed: (clientId, ids) => resumedCalls.push([clientId, ids]),
    });
    await wait(40);
    const aId = a.selfPeerId;
    const aToken = a.resumeToken;
    a.startRun(createRun({ seed: 77, players: a.getRunPlayers() }));
    await wait(50);
    expect((bRun as PeerRunContext | null)?.isLeader).toBe(false);
    expect(b.isLeader()).toBe(false);

    // Leader A drops: B elects itself and continues from replicated full state.
    await a.leave();
    await wait(120);
    expect(b.isLeader()).toBe(true);
    expect(leaderChanges.at(-1)?.isLeader).toBe(true);
    expect(b.getRunMeta()?.leaderId).toBe(b.selfPeerId);
    expect(b.getRunMeta()?.epoch).toBe(2);
    const takeoverState = leaderChanges.at(-1)!.state;
    expect(takeoverState.penguins.find((p) => p.id === 1)?.state).toBe("disconnected");
    expect(takeoverState.penguins.find((p) => p.id === 2)?.state).toBe("normal");

    // A reloads in the same room with its stable client id + resume token.
    let aRun: PeerRunContext | null = null;
    const a2 = await createPeerNet({
      mode: "resume",
      clientId: aId,
      roomId: "peer-room-3",
      label: "A",
      penguins: [{ name: "A", colorIndex: 0 }],
      resumeToken: aToken,
      joinedAt: Date.now() - 1000,
      onRunEnter: (ctx) => {
        aRun = ctx;
      },
    });
    await wait(80);
    expect(aRun).not.toBeNull();
    expect(aRun!.isLeader).toBe(false);
    expect(aRun!.localIds).toEqual([1]);
    expect(resumedCalls).toEqual([[aId, [1]]]);
    expect(a2.getLocalIds()).toEqual([1]);
    expect(b.getLobby().devices).toHaveLength(2);
    expect(b.getLobby().devices.find((d) => d.peerId === aId)?.connected).toBe(true);
    expect(bRun2).toBeNull();
    expect(bLobbies.length).toBeGreaterThan(0);

    await a2.leave();
    await b.leave();
  });

  it("keeps the room alive when the creator leaves the lobby", async () => {
    const a = await createPeerNet({
      mode: "create",
      clientId: "client-10",
      roomId: "peer-room-4",
      label: "A",
      penguins: [{ name: "A", colorIndex: 0 }],
    });
    const b = await createPeerNet({
      mode: "join",
      clientId: "client-11",
      roomId: "peer-room-4",
      label: "B",
      penguins: [{ name: "B", colorIndex: 1 }],
    });
    await wait(40);
    expect(a.getLobby().devices).toHaveLength(2);
    await a.leave();
    await wait(40);
    expect(b.getLobby().devices).toHaveLength(1);
    expect(b.getLobby().devices[0]!.peerId).toBe(b.selfPeerId);
    const state = createRun({ seed: 1, players: b.getRunPlayers() });
    const meta = b.startRun(state);
    expect(meta.leaderId).toBe(b.selfPeerId);
    expect(b.isLeader()).toBe(true);
    await b.leave();
  });
});
