# M3 multiplayer contract (working notes)

Scope: online co-op over Trystero 0.27 (Nostr signalling, WebRTC data channels), 1 host
authoritative simulation + up to 5 guest devices, 6 penguins total. Local/solo play stays
working unchanged. No split-view rewrite in this pass (local multi-penguin stays one fitted
camera). Deps installed: `trystero@0.27.0`, `qrcode@1.5.4` (+ `@types/qrcode`), dev `ws` +
`@types/ws` for the E2E local Nostr relay.

**Ownership:** `src/net/**` + `src/net/*.test.ts` → net-core agent. `src/app/**`, `src/state/**`,
`src/input/**`, `src/styles/**` → UI/state owner. `e2e/**`, `playwright.config.ts` → E2E owner.
Nobody edits `src/sim/**` or `src/render/**` unless the orchestrator asks.

## `src/net/room.ts`

```ts
export const APP_ID = "woyken/project-icicle-break";
export const MAX_ROOM_USERS = 6;
export function generateRoomId(): string; // 8 chars from readable lowercase alphabet (no 0/o/1/l)
export function sanitizeRoomId(raw: string): string | null; // trim/lowercase; /^[a-z0-9-]{4,32}$/
export function parseRoomFromSearch(search?: string): string | null; // URLSearchParams "room"
export function buildJoinUrl(roomId: string, loc?: Pick<Location, "origin" | "pathname">): string;
// origin + pathname + `?room=<roomId>` (strips existing query/hash; works under PR preview subpaths)
export function getSignalRelayUrls(): string[] | null;
// E2E/local-relay hook: if (window as any).__ICICLE_RELAY_URLS__ is an array of ws:// or wss:// strings, use it.
export async function openRoom(
  roomId: string,
  isHost: boolean,
): Promise<{ room: Room; self: SelfInfo }>;
// joinRoom({ appId: APP_ID, maxUsers: MAX_ROOM_USERS, use: [roles(isHost ? {selfAsAdmin:true} : undefined)],
//            identity: "local" (default), ...(relayUrls ? { relayConfig: { urls: relayUrls, redundancy: 1 } } : {}) }, roomId)
// awaits room.getSelf() (and room.ready if needed) and returns.
```

## `src/net/protocol.ts` + `src/net/codec.ts`

Plain-serialisable messages/actions (Trystero `makeAction` names):

- `hello` JSON (guest → host, and party updates in lobby): `{ t:"hello", name, penguins: {name,colorIndex}[], resumeToken? }`.
- `welcome` JSON (host → peer): `{ t:"welcome", ok:true, hostPeerId, you:{peerId, penguinIds:number[]}, roster: NetRosterEntry[], status }` or `{ t:"welcome", ok:false, reason:"room-full"|"in-progress"|"bad-hello" }`.
- `party` JSON (host → all): `{ t:"party", hostPeerId, roster: NetRosterEntry[], status }`.
- `phase` JSON (host → all): `{ t:"phase", kind:"run-start"|"update"|"to-lobby", static?: RunStaticState, snapshot?: ViewSnapshot, roster?: NetRosterEntry[] }`.
  `kind:"run-start"|"update"` carries `static` (and optionally a full `snapshot`); `to-lobby` carries `roster` and no run.
- `snapshot` **binary** (host → all, 15 Hz): `encodeSnapshot(ViewSnapshot) → Uint8Array` / `decodeSnapshot`.
- `input` **binary** (guest → host, 20 Hz + on change): `encodeInputs(InputEntry[]) → Uint8Array` / `decodeInputs`, `InputEntry { id:number; seq:number; moveX:number; moveY:number; interact:boolean }`.

```ts
export interface NetPenguinSpec {
  name: string;
  colorIndex: number;
}
export interface NetRosterEntry {
  peerId: string;
  label: string;
  isHost: boolean;
  connected: boolean;
  penguins: { name: string; colorIndex: number; penguinId: number | null }[];
}
export interface RunStaticState {
  // JSON-safe; changes at run start / phase / leg / layout changes
  runId: number;
  seed: number;
  phase: RunPhase;
  leg: number;
  party: { id: number; name: string; colorIndex: number; peerId: string }[];
  layout: LegLayout;
  interior: Omit<InteriorState, "exitTimer" | "exitRunning" | "exitTickSound"> | null;
  bossFires: Vec2[] | null;
  wrecks: Vec2[];
}
export interface ViewSnapshot {
  // binary encoded; everything the renderer/HUD/sim-view needs per 15Hz
  tick: number;
  time: number;
  phase: RunPhase;
  leg: number;
  legTime: number;
  collapseTimer: number;
  collapseNext: CollapseNext | null;
  igloosReached: number;
  kills: number;
  result: RunResult | null;
  penguins: SnapshotPenguin[]; // id,x,y,facingX,facingY,state,heat,maxHeat,frostbite,thawUsed,thawProgress,carryingId,carriedBy,
  // equipped (5 ItemId|null), basicCooldown,icicleCooldown,attackAnimTimer,attackAnimKind,attackCount,
  // spawnTimer,knockX,knockY, interactWasDown:false, interactPressed:false
  enemies: SnapshotEnemy[]; // id,type,x,y,hp,maxHp,state,targetId,attackTimer,fleeTimer,stealing,telegraph,chillFactor,chillTimer,isAdd,
  // knockX,knockY,farTimer
  projectiles: SnapshotProjectile[]; // id,kind,team,ownerId,x,y,vx,vy,speed,radius,damage,knockback,ttl,maxTtl,traveled,maxRange,
  // pierceLeft (use large finite sentinel or -1), hitIds, fishPhase, attackKind, startX,startY
  groundItems: GroundItem[];
  motes: HeatMote[];
  chests: Chest[];
  interiorDynamic: { exitTimer: number; exitRunning: boolean; exitTickSound: number } | null;
  boss: SnapshotBoss | null; // x,y,hp,maxHp,state,stateTimer,nextActionTimer,summonTimer,targetId,actionDirX,actionDirY,
  // chargeRemaining,chargeHitIds,roar66,roar33,chillFactor,chillTimer
  events: SimEvent[]; // one-shot events since previous snapshot (host keeps <= 64 newest if overflow); guest dedupes by id
}
export function buildStaticState(
  state: RunState,
  runId: number,
  peerByPenguinId: Record<number, string>,
): RunStaticState;
export function structuralSignature(state: RunState): string; // run identity + phase + leg + layout.igloo/start/seed + wrecks.length + bossFires presence + result presence
export function peerByPenguinMap(entries: { id: number; peerId: string }[]): Record<number, string>;
export function buildViewSnapshot(state: RunState, events: SimEvent[]): ViewSnapshot;
export function applyStaticAndSnapshot(
  prev: RunState | null,
  staticState: RunStaticState,
  snapshot: ViewSnapshot,
): RunState; // builds a full RunState-shaped guest view; fills sim-only fields with safe dummy values (rng:{a:0}, spawnBlocked:false,
// nextId:1, nextEventId:1, inputs:{}); preserves party names/colors from staticState.party; sets layout/interior/bossFires/wrecks;
// preserves events on result.
export function interpolateState(prev: RunState, next: RunState, alpha: number): RunState;
// Guest render state: lerp x/y (+vx/vy/facing/knock) for matching penguin/enemy/projectile ids and boss, plus
// projectile/boss positions; discrete fields (state/hp/heat/equipment/etc.), groundItems/motes/chests/interior/result from `next`.
// No allocation-free requirement; reuse is a bonus. Events are not interpolated.
```

Binary codec requirements: version byte + little-endian DataView; positions quantised to 1/64 tile int32
(spec §6); strings length-prefixed UTF-8; all fields round-trip; guard truncated/corrupt input by returning
null/[] or throwing a typed error caught by callers; `encodeInputs/decodeInputs` compact (1 byte count +
per entry 1+2+1+1+1 bytes). Write tests for codec round-trip, edge values, truncation, and snapshot/static
build+apply/interpolate helpers.

## `src/net/hostSession.ts`

```ts
export interface HostNetOptions {
  roomId?: string; // default generateRoomId()
  label: string; // host device/player display name
  penguins: NetPenguinSpec[]; // host local penguins (>=1)
  onLobbyChange?: (lobby: NetLobbyView) => void;
  onPeerLeftDuringRun?: (peerId: string, penguinIds: number[]) => void;
  onPeerResumed?: (peerId: string, penguinIds: number[]) => void;
  onGuestRequestLobby?: () => void; // guest pressed Back to lobby after results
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
  setLocalParty(label: string, penguins: NetPenguinSpec[]): void; // lobby edits / before run; updates roster & broadcasts party
  getRunPlayers(): { id: number; peerId: string; name: string; colorIndex: number }[]; // roster order (host first, guests in join order), ids 1..N
  getLocalPenguinIds(): number[];
  startRun(state: RunState): void; // runId++, freezes roster ids, stores mapping peer→ids, sends phase kind:"run-start" + snapshot (binary next ticks)
  syncStructure(state: RunState, snapshot?: ViewSnapshot): void; // called when structuralSignature changes / phase change: sends phase kind:"update" (+ snapshot if given)
  sendSnapshot(state: RunState, snapshot: ViewSnapshot, targetPeerId?: string): void; // binary action; default broadcast to all guests
  getRemoteInputs(): Record<number, PlayerInput>; // latest validated guest inputs (only ids owned by that peer); host merges with local inputs
  requestLobbyFromGuest(peerId: string): void; // handler for guest "to-lobby" request → calls onGuestRequestLobby
  expireDisconnected(peerId: string): void; // remove a still-disconnected guest device + free its penguin slots, broadcast party
  sendToLobby(state?: RunState): void; // end run, clear assignments, broadcast phase kind:"to-lobby" with current lobby roster, emit lobby
  leave(): Promise<void>;
}
export async function createHostNet(opts: HostNetOptions): Promise<HostNet>;
```

Behavior:

- On `hello` from a peer: validate penguins (1..6, names/colors sanitised/clamped), assign roster entry. If a live run
  exists: allow ONLY if `resumeToken` matches a disconnected device's reserved token; reattach peerId→same penguin ids,
  send welcome ok with `you.penguinIds` + current static/snapshot, call `onPeerResumed`; else send welcome
  `{ok:false, reason:"in-progress"}`. In lobby: if totalPenguins + newCount > 6 → send welcome
  `{ok:false, reason:"room-full"}`; else accept, assign fresh penguinIds sequentially in roster order (renumber ids for
  all roster entries consistently, broadcast updated welcome/party to all; existing guests keep their ids only if
  unchanged — simplest: recalc ids and send `welcome` only to the new peer with its ids, broadcast `party` to all; guest
  ids for existing peers don't matter in lobby until run start; at run start ids are assigned in roster order). Store
  resumeToken per peer; record host peerId. On `hello` with already-assigned peer (party update in lobby) update entry
  and broadcast `party`; during run ignore party updates (names locked).
- On peer leave: lobby → remove device, broadcast party; during run → mark device disconnected, call
  `onPeerLeftDuringRun(peerId, ids)` (reserve slot + resumeToken); do not free until expireDisconnected or rejoin.
- On `input`: decode, ignore entries not owned by that peer, store latest `PlayerInput` per id (accept seq; latest wins).
- Snapshot distribution at 15Hz is driven by host session (calls sendSnapshot every 2 ticks). `events` are passed inside
  the snapshot; HostNet does not need an event queue.
- `sendToLobby`: shutdown run state; broadcast; lobby stays alive.
- Room actions made once via room.makeAction: JSON actions default; binary actions `snapshot`, `input` typed as
  `Uint8Array` (normalise incoming ArrayBuffer/Uint8Array). Use `send(data, { target })` for directed messages. Validate
  shapes defensively; never throw out of handlers.
- `room.onError` → map `room-full` etc. to onError/lobby error; expose status "connecting" until joined peers/welcome.

## `src/net/guestSession.ts`

```ts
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
export interface GuestNetOptions {
  roomId: string;
  label: string;
  penguins: NetPenguinSpec[];
  resumeToken?: string;
  onLobbyChange?: (lobby: NetGuestLobby) => void;
  onRejected?: (
    reason: "room-full" | "in-progress" | "bad-hello" | "timeout" | "error",
    detail?: string,
  ) => void;
  onRunStart?: (state: RunState) => void; // welcome/run-start or phase run-start/update with snapshot arrived → guest enters game
  onToLobby?: (roster: NetRosterEntry[]) => void;
  onHostLeft?: () => void;
  onConnectionIssue?: (status: "reconnecting" | "lost") => void; // optional (peer leave host → onHostLeft)
  welcomeTimeoutMs?: number; // default 12000; if no welcome by then → onRejected("timeout")
}
export interface GuestNet {
  readonly roomId: string;
  readonly selfPeerId: string;
  hostPeerId: string | null;
  getLobby(): NetGuestLobby;
  getLocalIds(): number[];
  setLocalParty(label: string, penguins: NetPenguinSpec[]): void; // lobby edits → send hello update to host
  sendInputs(entries: InputEntry[]): void; // binary to host peer
  sampleState(nowMs: number): RunState | null; // interpolated state at nowMs - 120ms (max extrapolation 50ms), or null outside run
  drainEvents(): SimEvent[]; // new one-shot events from applied snapshots (dedupes ids; returns once)
  leave(): Promise<void>;
  requestLobby(): void; // asks host to return the room to lobby (after results)
}
export async function joinGuestNet(opts: GuestNetOptions): Promise<GuestNet>;
```

Behavior:

- Joins room, sends hello with resumeToken (guest generates a random token per join attempt and keeps it in
  sessionStorage for the room id so a reload/reconnect can resume; clear when to-lobby/leave), starts welcome timer.
- On `welcome ok`: store self peerId/hostPeerId/roster/localIds, status connected, emit lobby; clear timer. On
  `welcome {ok:false}`: call onRejected(reason) and leave room. On `party`: update roster/lobby. On `phase`: kind
  `run-start`/`update` updates static + (if present) snapshot → if first run-start, call onRunStart(state); kind
  `to-lobby` clears run/buffers, calls onToLobby(roster). On binary `snapshot`: decode; queue with receive timestamp and
  host tick; apply static (already received) to build states, interpolate buffer; queue new events (dedupe by event id).
- Host leave detection: Trystero `onPeerLeave` for hostPeerId during lobby/run → call onHostLeft() (after marking
  status error/clearing). `room.onError` similar → onConnectionIssue/error.
- Interpolation: buffer snapshots with host time `state.time` (seconds) & local arrival time. At `sampleState(nowMs)`:
  target host time = latestHostTime - 0.12 s (plus extrapolate up to 0.05 s using latest snapshot when beyond newest;
  if only one snapshot, return it; if target before oldest, return oldest; lerp between surrounding snapshots with
  `interpolateState(a,b,alpha)`). Return non-null only after a run has started. Events are delivered by
  `drainEvents()` independent of interpolation.
- `interpolateState` must preserve local view of phase/interior/result etc. from the newer snapshot; static merge
  happens when snapshots are decoded (applyStaticAndSnapshot(prevState, static, snap)) then buffered/interpolated.

## UI/state integration (UI/state owner)

- New `src/state/netState.ts` (Solid signals/actions) wrapping HostNet/GuestNet:
  `netMode: "local"|"host"|"guest"`, `netLobby: {roomId, link, qrDataUrl, devices, status, error, role} | null`,
  `netErrorModal` / `hostLeftModal`, actions: `createRoom()`, `joinRoom(code)`, `leaveRoomToLanding()`,
  `syncLocalParty()` (called on lobby name/add/remove edits), `hostStartRun()` (uses hostNet.getRunPlayers() →
  createRun players; session.startHostRun(state, hostNet) + setScreen("game")), guest callbacks wiring
  session.enterGuest(guestNet, state) + setScreen("game"), `backToLobbyFromResults()` (host: hostNet.sendToLobby +
  session.quit + setScreen lobby; guest: guestNet.requestLobby()), return-to-lobby broadcast handling.
- Session (`src/state/session.ts`): add host/guest modes while keeping local mode identical:
  - `startHostRun(state, hostNet)` (or extend startRun) stores hostNet/host role; localIds = hostNet.getLocalPenguinIds();
    calls hostNet.startRun(state).
  - Host `tickOnce`: local inputs = input.sample(); remote = hostNet.getRemoteInputs(); merged inputs (local wins on
    same id—ids disjoint). Step. Structural changes (`structuralSignature`) → hostNet.syncStructure(state, snapshot?) at
    phase/layout changes. Every 2 ticks or when phase changes: hostNet.sendSnapshot(state, buildViewSnapshot(state, eventsSinceLastSend)); accumulate events between sends and clear after. (Also send an immediate snapshot on run start / phase change.)
  - `enterGuest(guestNet, initialState)`: stores guest mode; each frame sample `guestNet.sampleState(nowMs)`,
    drainEvents → forward audio + pendingEvents + phase-change trackers (music/banners/results signal) by comparing
    prevPhase; state = sampled; send local inputs via guestNet at ~20Hz (every 50ms) while playing using input.sample()
    (InputManager.getLocalIds returns guest localIds). No step() in guest mode. Pause in guest mode is local-only
    (freeze overlay, stop sending inputs; game keeps moving underneath).
  - Host callbacks: onPeerLeftDuringRun → mark those penguins disconnected (drop carried like heat helper; keep heat);
    onPeerResumed → state normal, clear carried links, if interior heat=maxHeat; onGuestRequestLobby → same as host
    backToLobby results. On exit from interior (phase igloo_interior→collapse) expire still-disconnected devices /
    optionally remove disconnected penguins from state.penguins.
  - Debug hooks: `getUi()` adds `{ netRole, roomId, hostPeerId, selfPeerId, peerCount, lobbyDevices, screen }`
    (keep existing fields). Debug startRun/teleport/exit/etc. remain host/local only (host debug drives authoritative
    state; guest debug getUi/getState read-only view + `netRole:"guest"`). Guest `getState()` returns session.state.
- Landing: keep `name-input`, `play-button` ("Play" local flow unchanged), add **Create room** (`create-room`) and join
  code input (`join-code`, auto-filled from `?room=`) + **Join** (`join-button`) + error/modal for invalid code/room
  full/timeout. Multiplayer controls disabled while connecting with status text. `?room=` should scroll/focus/visually
  highlight Join.
- Lobby: if netLobby active:
  - show room link (`room-link`, read-only input or code), Copy (`copy-link`), QR `<img data-testid="room-qr">`
    generated with `qrcode.toDataURL(link)` (recreate when link changes), signalling/status line (`net-status`).
  - party list grouped by device: own device's penguins editable (existing `party-name-N`, `add-local-penguin`,
    `remove-penguin-N`), remote devices/penguins read-only cards (name + colour accent + "Host"/"Guest" badge,
    device label). Total count /6; Add disabled at cap (local or remote total). Existing local-mode Lobby must keep
    current UI/testids/behavior (all tests still pass).
  - Host: Start run (`start-run`) enabled ≥1 penguin; guest: no Start button / disabled note "Waiting for host…".
  - Back/title in multiplayer leaves room (host leave → guests get host-left modal; guest leave → removed from lobby).
- Results: host shows Play again + Back to lobby (`back-to-lobby` calls hostNet.sendToLobby + session.quit + lobby);
  guests show Back to lobby (`back-to-lobby` requests host lobby) and no Play again. Lobby return keeps room/roster
  (same devices); host can start a new run.
- Modals: `host-left` ("Host left the game" + OK → landing + leave room), `room-full` ("Room is full (6 penguins)" + OK →
  landing), join timeout/error ("Could not join room" + OK), connection issues. data-testid `system-modal`,
  `system-modal-ok`. Guest "Back to lobby" request handled by host; if host is gone → host-left.
- Audio/renderer: unchanged; guest uses same stage/HUD via interpolated state.
- E2E relay hook: network room.ts reads `window.__ICICLE_RELAY_URLS__` (array of ws URLs) for local relay; E2E sets it
  via context.addInitScript before page loads. UI must not override it.

## E2E (E2E owner)

- Add `e2e/helpers/nostrRelay.ts` using devDependency `ws`: minimal in-process NIP-01 relay on 127.0.0.1 random port
  (supports ["EVENT", ev] store+broadcast+OK, ["REQ", subId, filter] replay matching stored events + EOSE, ["CLOSE", subId]);
  fixture starts once per test file/worker and injects `window.__ICICLE_RELAY_URLS__ = ["ws://127.0.0.1:<port>"]`.
- New multi-context tests: host creates room (landing create-room) → lobby shows link+QR; guest opens link in isolated
  context, code prefilled, joins → both lobbies show 2 devices; guest moves in game with keyboard and host sees guest
  penguin move; host debug teleports/finishes a leg/interior and guest sees phase sync; host killBoss → guest Victory
  results → guest Back to lobby returns both; 7th penguin / extra guest rejected "Room is full (6 penguins)"; host
  leaves → guest "Host left the game" modal; existing local tests updated for landing/lobby changes (play-button flow
  preserved). Keep CI-mode timings robust (skip review captures, helper freeze patterns).
