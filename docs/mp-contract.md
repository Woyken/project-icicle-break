# M3 hostless peer-to-peer multiplayer contract

This supersedes the earlier host-authoritative working notes. Online co-op is now a **hostless
WebRTC mesh** (Trystero 0.27 + Nostr signalling, 6 devices / 6 penguins max, no game server):
every device is an equal peer, there is no permanent host and no `roles` plugin. Local/solo play
is unchanged.

## `src/net/room.ts`

- `APP_ID = "woyken/project-icicle-break"`, `MAX_ROOM_USERS = 6`.
- `generateRoomId()` (8 readable chars), `sanitizeRoomId()` (still accepts legacy `base~suffix`
  links for compatibility, but new rooms use plain lowercase ids), `parseRoomFromSearch`,
  `buildJoinUrl`, `getSignalRelayUrls` (E2E `window.__ICICLE_RELAY_URLS__` hook).
- `openRoom(roomId, _isHost?)` calls Trystero `joinRoom({ appId, maxUsers, identity: "local",
  relayConfig }, roomId)` — no `roles` plugin, no self-certifying host suffix. Signalling uses
  Trystero's default public Nostr relay pool selection unless the E2E/local
  `window.__ICICLE_RELAY_URLS__` hook is set; `warnOnRelayFailure: false` keeps per-relay
  rate-limit/offline console spam quiet while keeping the default relay behavior. Every peer
  opens the same plain room id, so a reloaded page rejoins the exact room. Join timeout is 30 s
  to allow Trystero's ICE/SDP retries; transient per-peer/relay errors while connecting do not
  flash the global connection warning.

## `src/net/protocol.ts`

Unchanged binary codec (`encodeSnapshot`/`decodeSnapshot`, `encodeInputs`/`decodeInputs`),
`buildStaticState`, `buildViewSnapshot`, `applyStaticAndSnapshot`, `interpolateState`,
`structuralSignature`, `parseRunStaticState`, `parseViewSnapshot`.

Added for full-state replication:

```ts
export interface RunMeta {
  runKey: string; // `${startedAt}-${starterClientId}` deterministic ordering
  runId: number;
  seed: number;
  startedAt: number;
  leaderId: string; // stable client id of the temporary simulation leader
  epoch: number; // increments on every leadership takeover
  assignments: Record<string, number[]>; // clientId -> penguin ids
  penguinPeer: Record<number, string>; // penguin id -> clientId
  tokens: Record<string, string>; // clientId -> resume token
}
export function encodeRunState(state: RunState): string; // JSON + Infinity sentinel
export function decodeRunState(raw: unknown): RunState | null; // validated full state
export function parseRunMeta(raw: unknown): RunMeta | null;
```

## `src/net/peerSession.ts`

One unified session class for every peer (`createPeerNet(opts): Promise<PeerNet>`, options
`mode: "create" | "join" | "resume"`). No host/guest classes.

### Identity & presence

- Stable `clientId` per browser tab stored in `sessionStorage` (`icicle:peer-client-id`); survives
  reload, distinct across devices/tabs. Trystero `peerId` is ephemeral and mapped to `clientId`.
- Actions: `hello` (JSON broadcast heartbeat + targeted admission acknowledgements), `deny`
  (room-full/in-progress), `phase` (run-start/update/to-lobby JSON), `sync` (full replicated
  `RunMeta` + `RunState` JSON), `state-request` (ask leader for current state), `snapshot`
  (binary 15 Hz), `input` (binary 20 Hz).
- Each peer owns its lobby record (`label`, `penguins`, monotonic `rev`, `joinedAt`,
  `resumeToken`, lobby `ready` vote); peers merge records and everyone computes the same
  deterministic roster sorted by `(joinedAt, clientId)`. Admission enforces <= 6 devices and
  <= 6 penguins: existing members reply with an ack only when admitted, otherwise send `deny`
  (`room-full`).
- **Joining during an active run:** a participant reconnecting with matching
  `clientId`/`resumeToken` resumes its seats. Any other new device is admitted as a **lobby
  waiting peer** (acked, counted for the room cap, but not in `RunMeta`/static party). It
  receives heartbeats/`to-lobby` but ignores the active run's `phase`/`sync`/snapshots; its
  lobby state exposes `gameInProgress: true` and the UI shows “Game in progress — waiting for it
  to end…”. When any participant broadcasts `to-lobby`, waiting peers transition back to normal
  lobby with everyone and join the next run. Their page refresh auto-rejoins and stays waiting.

### Lobby ready vote + 5 s start countdown

- Pure helpers `requiredReadyCount(playerCount) = max(1, ceil(players / 2))` and
  `readyPlayerCount(members)` sum **all local penguins** of ready devices. A device toggles
  `PeerNet.setReady(ready)`, which marks every one of its local penguins ready in `hello` and
  renders a ✓ badge on each of its penguin cards and on the Start run button. Example: 3 local
  players on one device + 3 remote phone players = 6 players -> need **3 checkmarks**.
- When at least the required number of admitted lobby players are ready and no run is active:
  the earliest-joined ready device becomes countdown initiator (deterministic; only it starts
  the timer). It broadcasts `countdown { active: true, initiator, remainingMs }` at start and
  every ~450 ms; peers show a synced `Starting in 5…` countdown. Any change that drops ready
  support below threshold, unreadies/removes the initiator, or adds an unready device cancels
  the countdown (`countdown { active: false }` or local roster recompute). After 5 s with the
  threshold still held, the initiator fires `onCountdownComplete` and starts the run normally
  (`startRun` → `phase run-start`), clearing all ready flags. Results “Play again” still starts
  immediately without a lobby countdown.

### Run ownership & replication

- Any peer can start a run from the lobby or results (`PeerNet.startRun(state)`). It creates
  `RunMeta` with `leaderId = self`, `epoch = 1`, broadcasts `phase run-start` (meta + static +
  initial snapshot) and an immediate `sync`. Concurrent starts are resolved deterministically
  (after results the new run wins; otherwise earlier `startedAt`/`runKey` wins).
- The temporary leader runs the 30 Hz simulation in `session.ts` (`mode: "leader"`), sends
  binary snapshots every 2 ticks (15 Hz), structural `phase update` messages on phase/leg/layout
  changes, and **full `sync` messages every 350 ms**. Every peer keeps the latest full
  `RunState` (including RNG state, spawn timers, inputs) for failover and reload persistence.
- Followers (`mode: "follower"`) send binary inputs at 20 Hz (filtered to their owned ids) to the
  leader; they render from the existing 120 ms interpolation buffer (max 50 ms extrapolation) +
  deduped events. They do not run `step()`.
- **Failover:** if the leader leaves, heartbeats/leader messages stop for > 4 s, or the leader
  device goes offline, remaining peers elect the earliest-joined online participant
  deterministically (rank-based short delay). The winner increments `epoch`, sets `leaderId`,
  marks offline participants' penguins `disconnected`, broadcasts `sync kind=claim` + a baseline
  snapshot, and its session promotes from follower to leader continuing from the replicated
  full state. Leadership comparisons use `(epoch, then clientId)` so competing claims converge.
- **Disconnect/resume:** a leaving participant's penguins become `disconnected` on the leader
  (enemies ignore them; run ends only if no active penguin remains). A peer returning with its
  `clientId` + `resumeToken` is admitted mid-run, its penguins return to `normal`, and the
  leader sends it the current static/snapshot + sync. `to-lobby` may be requested by any peer
  after results; everyone resets the run, keeps the connected roster, rotates tokens, and stays
  in the same room. Pausing online is a local overlay only; leaving the room lets the others
  keep playing.

### Reload resume & storage

- `sessionStorage` keys: active room (`icicle:peer-active-room`: roomId, clientId, joinedAt,
  resumeToken, label, penguins), saved run meta/state (`icicle:peer-run-meta:<roomId>`,
  `icicle:peer-run-state:<roomId>`), and client id. Run state is flushed on every leader sync
  and on `pagehide`/visibility hidden.
- On app start `resumeActiveRoom()` silently opens the saved room (no Join click) only when the
  URL has no `?room=` invite or the invite matches the saved room; a different invite link in
  the same tab clears the stale active room/saved run first so the new link wins. It restores the
  saved party (including extra local penguins) and sends `hello` + `state-request`. If peers are
  still in a run, their leader sends `phase run-start`/`sync` and the page enters as a follower
  with its own seats. If the page was the leader and a remaining peer already took over, it
  adopts the newer epoch; if no peer answers within ~900 ms (e.g. solo room / all peers
  reloaded), it restores the locally saved full state, increments the epoch, becomes leader and
  continues the run. When a peer reports the room is back in the lobby, stale saved run data is
  discarded. Explicit Leave/reject clears active session + saved run.

### UI integration (`src/state/netState.ts`, `session.ts`, app)

- `netMode: "local" | "peer"`; `netLobby` has `role: "peer"`, room link/QR, devices, `leaderId`,
  `leaderEpoch`. Debug `ui.netRole` = `local|peer`; `ui.simRole` = `local|leader|follower`.
- Landing: **Create room** / **Join** unchanged; boot auto-resumes an active room. Creating or
  joining a room from the UI mirrors `?room=<id>` into the address bar via `history.replaceState`,
  and leaving the room clears that query param again.
- Lobby: every peer sees the same share panel (link/QR/code) and one flat **Players** list of
  separate penguins/players (no device/party grouping), editable local players and read-only
  remote players, per-player ✓ Ready checkmarks, **Start run/Ready** toggle for any peer, ready
  count + required count, and a synced “Starting in N…” 5-second countdown.
  While a run is active a waiting peer sees the disabled “Game in progress — waiting for it to
  end…” status instead of the start controls. Room-full rejections still use the system modal.
- Results: every peer has **Play again** (starts new run for the room) and **Back to lobby**
  (any peer returns everyone to Base Camp, same room). Pause modal: online pause is local;
  “Leave room” returns to title while the run continues for others (rejoin via link to resume).
- No “Host left the game” flow: the room survives the creator leaving.

## Tests

- Unit (`src/net/peerSession.test.ts`, `src/state/netHelpers.test.ts`): lobby admission cap,
  roster/id derivation, ready threshold + countdown start/cancel, waiting-peer mid-run join and
  to-lobby return, input filtering/clamping, interpolation, leadership ordering, full-state
  codec (`Infinity` pierce), fake-room lobby/run/input/snapshot/lobby-return/second-run,
  auto failover + reload resume by client id/token, creator-leaving-room.
- E2E (`e2e/multiplayer.spec.ts`): two/three isolated browser contexts + in-process local Nostr
  relay: create/join link+QR+roster sync, peer input moving penguin on both sides, full run
  phases → Victory, any-peer Back to lobby + second run, room-full rejection, creator leaves and
  remaining peer starts alone, debug finish mirroring, full `page.reload()` auto-rejoin during an
  active run across leader handover with seats/tick/controls preserved.
