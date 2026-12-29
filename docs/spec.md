# Project Icicle Break — First-Playable Spec

Version: **1.1 — clarifications resolved (2026-12-29); ready to build**
Requirements source of truth: [`requirements.md`](requirements.md)
Status: numbers below are first-pass tuning values; they live in `src/sim/constants.ts` and are
expected to move during playtests without changing this document's rules.

---

## 1. Scope and definition of done

A single playable slice, playable solo and co-op up to 6 penguins (mixed local + remote):

- 1 run = 3 snowfield legs (search → igloo) + boss fight + results → lobby.
- 18 equipment items in 3 sets (Warm, Frost, Flurry), all 5 slots, 2-piece set bonuses, 4 weapons.
- 3 enemy types (Snow Flea, Heat Thief, Snowman/Ice Shaman) + boss (Colossus).
- 2D isometric look, art direction **A. Blue-hour aurora**, placeholder sprites first.
- Bundled small audio files (3 loops + SFX).
- Hosted on GitHub Pages from `main`; PR previews; CI gates.

**Prototype done when:** a full run can be played start-to-finish by 1–6 players in browsers (at
least one on a phone, at least one over WebRTC from a second device) via the public link/QR;
results return to the lobby; deploy + PR preview pipelines work.

Out of scope: new mid-run joiners who were not in the run, prediction/rollback, matchmaking,
accounts, cross-run persistence, per-player-count difficulty scaling, item rarity/levels.

> **Revision (post playtest):** multiplayer is now **hostless peer-to-peer** — equal peers,
> temporary simulation leader with automatic failover, full-state replication and reload resume.
> Lobby start is a ready vote: at least half the players/penguins are ready (every local penguin
> counts and shows ✓), then a 5 s countdown starts the run and cancels if support drops. Joining or refreshing during an active
> run waits in the lobby with a “Game in progress” status until the run returns everyone to
> lobby. See [`mp-contract.md`](mp-contract.md) for the current protocol. “Host” below means the
> temporary simulation leader of the current run; any peer can start/return to lobby.

---

## 2. Run state machine (hostless P2P; temporary simulation leader)

```
BOOT → LANDING → LOBBY → [leg 1..3: FIELD → IGLOO_INTERIOR → (collapse) ] → BOSS → RESULTS → LOBBY
                                    └──────────── run dead ─────────────────────────────┘
```

| Phase            | Enter when                                                                         | Leave when                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `lobby`          | Room joined / after results                                                        | Any peer presses **Start run** (≥ 1 penguin, room ≤ 6)                                                                   |
| `field`          | Leg 1..3 starts: party placed at leg start (wreck / origin); leg generated         | All **mobile** penguins stand in the igloo door zone → `igloo_interior`                                                  |
| `igloo_interior` | All penguins placed in the room; fainted ones get `frostbite` for next leg         | Exit fires: all in exit zone (instant), or strict majority stays in the exit zone for 10 continuous seconds → next phase |
| `boss`           | After `igloo_interior` of leg 3 exits: igloo 3 collapses, boss erupts at the wreck | Boss HP ≤ 0 → `results(victory)`; no active penguin → `results(wiped)`                                                   |
| `results`        | Victory or wipe                                                                    | Any peer → back to `lobby` (same room, new run)                                                                          |

- During `field`, any tick with **zero active penguins** (all downed / frozen solid / disconnected)
  → `results(wiped)`.
- After each `igloo_interior` of legs 1–2: collapse animation (≈ 2.2 s), then `field` for leg+1 with
  the new leg start = that igloo's position. Next igloo is generated in a new random direction; the
  old igloo is removed (wreck remains as decoration).
- Solo run: identical rules (1 penguin, always the majority).

---

## 3. World, units, and procedural generation

### 3.1 Units and projection

- World ground coordinates in **tiles** `(x, y)` (floats).
- Isometric projection (2:1): `screenX = (x − y) × 32`, `screenY = (x + y) × 16` world px.
  Depth sort key = `x + y`.
- Movement input is screen-relative: stick/WASD direction `(vx, vy)` is converted to ground:
  `gx = vx/64 + vy/32`, `gy = −vx/64 + vy/32`, then normalised.

### 3.2 Generator (host, seeded)

Run seed: random uint32 at run start (shared to guests). Per-leg PRNG: `mulberry32(hash(seed, leg))`.

| Item           | Rule                                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start `S`      | Leg 1: origin `(0,0)`. Legs 2–3: previous igloo position.                                                                                                                                                                 |
| Next igloo `G` | Random angle `θ ∈ [0, 2π)`, `D_igloo = 78 × U(0.9, 1.1)` tiles (≈ 30 s at base speed). Igloo radius 2.2 tiles; **door zone** = circle radius 1.6 tiles at the front of the igloo (facing `S`).                            |
| Campfires      | 2–4; `t_i` spread along `S→G` with jitter ±0.35, lateral offset 8–18 tiles, min 10 tiles apart, ≥ 9 tiles from `S`, `G` and shelters. Radius 3.0 tiles. Permanent.                                                        |
| Shelters       | 1–2; `t` in 0.3–0.7, lateral 10–20 tiles, ≥ 10 from fires/shelters, ≥ 9 from `S`/`G`. Radius 2.5 tiles. One shelter has a chest with 60 % chance (max 1 chest per leg).                                                   |
| Obstacles      | 28–40 solid circles, radius 0.7–1.4 tiles, scattered in the corridor `S→G` ±28 tiles laterally; keep ≥ 8 tiles from `S`/`G`, ≥ 6 from fires/shelters, ≥ 2.5 apart. Block penguins and enemies (circle collision + slide). |
| Decorations    | 150–250 seeded non-solid props (drifts, twigs, footprints, ice shards), purely visual.                                                                                                                                    |
| World bounds   | None. Coordinates unbounded; far-from-igloo storm is the lethal limit.                                                                                                                                                    |

`igloo_interior` room: fixed rectangle 16 × 11 tiles, walls block movement, no obstacles.
Chest at the north wall; up to 6 spawn mats around the centre; exit zone = door mat at the south
wall (2.4 × 1.4 tiles). Each penguin's 3 offer items sit 1.2 tiles in front of its mat.

Boss arena: circle radius **12 tiles** centred on the igloo-3 wreck; 2 campfires at opposite edges
(9.5 tiles from centre); no obstacles. Blizzard wall clamps penguins to radius 11.5; boss stays
within 11.

---

## 4. Camera and split view (per device)

- Each device gets one or more **panes**. Base view: fit at least `1024 × 576` world px into the
  pane (scale = `max(paneW/1024, paneH/576)`), capped by device pixel ratio 2.
- **Single pane:** camera centre = centroid of local penguins, exponential smoothing `τ = 0.15 s`.
- **Split trigger:** with ≥ 2 local penguins, if the screen-projected span of local penguins exceeds
  `0.8 × paneW` (X) or `0.8 × paneH` (Y), partition into clusters: recursively split along the
  dominant axis at the largest gap until every cluster fits inside `0.6 ×` its allocated pane.
  Each binary cut assigns two rectangles (vertical cut for X-separated clusters, horizontal cut for
  Y-separated clusters; equal shares by leaf count).
- **Merge:** sibling clusters merge when the combined group fits within `0.6 ×` the combined pane
  on both axes (hysteresis).
- Animated transitions over `0.35 s` (ease-out); each pane has its own camera following its cluster
  centroid, own teammate indicators, own edge clipping.
- Remote penguins never affect a device's camera or pane layout. They are simply rendered when they
  fall inside a pane's view.

---

## 5. Simulation rules and tuning

Sim fixed step: **30 Hz** (`dt = 1/30 s`). Host only. All timers in seconds unless noted.

### 5.1 Penguin movement and heat

| Constant               | Value                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Base move speed        | 2.6 tiles/s (ground), acceleration snap (instant), max 2.6                                                             |
| Collision radius       | 0.45 tiles (vs obstacles, walls, arena ring)                                                                           |
| `MAX_HEAT`             | 100 (75 while Frostbite is active)                                                                                     |
| `BASE_DRAIN`           | 1.6 heat/s                                                                                                             |
| `LEG_STEP`             | leg 1: 1.0 · leg 2: 1.15 · leg 3: 1.3 · boss: 1.3                                                                      |
| `RAMP_RATE`            | +0.8 %/s of leg elapsed time → `1 + 0.008 × t_leg`                                                                     |
| Distance factor `F(D)` | `clamp(0.75 + 0.75 × D / D_igloo, 0.75, 3.0)`, `D` = ground distance to current igloo goal; boss: `F = 1.0`            |
| Outside drain          | `BASE_DRAIN × LEG_STEP × (1 + 0.008 t_leg) × F(D)` heat/s                                                              |
| Campfire regen         | `+8` heat/s while inside any campfire radius (3.0 tiles); drain replaced by regen                                      |
| Shelter regen          | `+5` heat/s while inside any shelter radius (2.5 tiles); drain replaced by regen                                       |
| Overlap                | Highest applicable regen wins (not additive)                                                                           |
| Igloo arrival          | `heat = maxHeat` for everyone                                                                                          |
| Max heat changes       | Frostbite sets `maxHeat = 75` for the next leg; clears on arriving at the next igloo; heat set to `maxHeat` on arrival |

Frostbite applies only to penguins immobilized when the party enters an igloo (D12/D21); the exit
countdown never applies it. In the boss phase (no next igloo) an active Frostbite lasts the whole
fight.

Cold feedback — **only on the penguin model**; no screen-edge, pane or vignette frost effects
anywhere: stage thresholds on `heatFrac = heat / maxHeat`: `> 0.6` calm · `0.3–0.6` shivering +
breath puffs · `0–0.3` strong shiver + blue tint + frost speckles · `downed` collapsed ·
`frozen solid` ice block. Each stage is a distinct sprite/animation state of that penguin.

### 5.2 Downed, thaw, frozen solid, carry, faint, disconnect

| Event                                       | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Heat reaches 0, first time this leg         | → `downed` (cannot move/attack; enemies ignore downed penguins and retarget)                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Thaw                                        | Any `normal` penguin within 1.2 tiles of a downed penguin continuously for **1.5 s**; progress resets if the thawer leaves range or is downed; multiple thawers don't stack. On thaw: `heat = 0.3 × maxHeat`, state `normal`, `thawUsed = true`.                                                                                                                                                                                                                                                               |
| Heat reaches 0 with `thawUsed = true`       | → `frozenSolid` (cannot act, cannot be thawed by hand)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Pick up frozen penguin                      | A `normal` penguin within 1.0 tile presses **interact** (not already carrying) → `carrying` (that penguin's state); frozen penguin rides at the carrier's position. Press interact again drops it at an adjacent free spot.                                                                                                                                                                                                                                                                                    |
| Carrier                                     | Speed × 0.6, can still attack, counts as **active**. If the carrier goes down/frozen, the carried penguin is dropped (still `frozenSolid`).                                                                                                                                                                                                                                                                                                                                                                    |
| Disconnect mid-leg                          | Host sets that guest's penguins to `disconnected`: immobile like downed, not thawable, enemies ignore them. They count as not reached on igloo arrival.                                                                                                                                                                                                                                                                                                                                                        |
| Igloo arrival (entry trigger, **no timer**) | Fires the moment **all alive mobile** penguins (`normal` or `carrying`) are inside the entry zone (≥ 1 penguin), evaluated on each tick. A `downed` penguin thawed before entry becomes mobile and must enter too. Penguins still `downed`, `frozenSolid` (not being carried) or `disconnected` at that moment **faint**: teleported into the room, state reset `normal`, `frostbite = true` for the next leg. Carried penguins arrive normally. All `thawUsed` counters reset. Offer generation runs for all. |
| Inside `igloo_interior`                     | No drain, no enemies, all states normal, heat = maxHeat (or 75 for fainted ones who carry Frostbite into the next leg).                                                                                                                                                                                                                                                                                                                                                                                        |
| Exit fires                                  | Everyone transitions to the next leg (or boss); penguins not in the exit zone are simply moved along; no faint, no debuff.                                                                                                                                                                                                                                                                                                                                                                                     |
| Run dead                                    | Zero **active** penguins (`normal` or `carrying`) → `results(wiped)`. Frozen/downed penguins do not keep the run alive.                                                                                                                                                                                                                                                                                                                                                                                        |
| Reconnect                                   | A disconnected guest rejoining the same room before the interior exit regains control of their penguins in the room (normal, full heat). Rejoining after exit while the run is live → not re-seated (may spectate); at exit their penguins are removed from the party and the slot is freed.                                                                                                                                                                                                                   |

### 5.3 Attacks and equipment effects

Auto-aim: each attack fires at the nearest enemy within its range when its cooldown is ready;
no manual aim, no firing at nothing. Facing = aim direction while firing, else movement direction.

| Attack             | Source                      | Range (tiles) | Rate                          | Damage | Speed            | Pierce | Notes                                         |
| ------------------ | --------------------------- | ------------- | ----------------------------- | ------ | ---------------- | ------ | --------------------------------------------- |
| Snowball           | default hands               | 9             | 1.6/s                         | 10     | 16               | 0      | radius 0.35, knockback 2.5                    |
| Frostbite Gauntlet | weapon                      | 5.5           | 1.4/s                         | 7      | 14               | 0      | 3 shards at −18°/0°/+18°                      |
| Hot Skillet        | weapon                      | 2.3           | 0.9/s                         | 18     | melee            | —      | 180° arc facing target, hits all, knockback 8 |
| Frozen Fish        | weapon                      | 7 out         | 1.0/s                         | 12     | 11 out / 13 back | ∞      | boomerang; each enemy once per pass           |
| Slush Slinger      | weapon                      | 5             | 2.8/s                         | 5      | 15               | 0      | 3 pellets at −12°/0°/+12°                     |
| Icicle             | Icicle Necklace (secondary) | 10            | 1/1.5 s (×1.3 with Ice Crown) | 12     | 18               | 1      | fires alongside the basic attack              |

Item effects (all `equipped` aggregated):

| Item               | Effect in code                                                |
| ------------------ | ------------------------------------------------------------- |
| Bobble Beanie      | `drainMult × 0.92`                                            |
| Warm Scarf         | `drainMult × 0.90`                                            |
| Chunky Sweater     | `regenMult × 1.25`                                            |
| Toasty Slippers    | `regenMult × 1.15`                                            |
| Wool Mittens       | snowball projectile radius × 1.30, damage × 1.15              |
| Hot Skillet        | replaces basic attack                                         |
| Ice Crown          | icicle rate × 1.3                                             |
| Icicle Necklace    | enables secondary icicle attack                               |
| Frostbite Gauntlet | replaces basic attack                                         |
| Frozen Fish        | replaces basic attack                                         |
| Glacier Vest       | attacks apply chill 20 % / 1 s                                |
| Ice Skates         | `moveMult × 1.15`                                             |
| Trapper Cap        | `attackRateMult × 1.15`                                       |
| Snowflake Charm    | `pierceBonus +1` on all projectile attacks (melee unaffected) |
| Pitching Glove     | `attackRateMult × 1.25`                                       |
| Slush Slinger      | replaces basic attack                                         |
| Snowman's Coat     | snowball damage × 1.25, knockback × 1.25                      |
| Springy Snowshoes  | `moveMult × 1.10`                                             |

Set bonuses (active while ≥ 2 equipped items of the type; two sets can be active at once):

| Set (2 pcs)                  | Bonus                                                                                           |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| Warm — **Toasty**            | `drainMult × 0.80`                                                                              |
| Frost — **Deep Freeze**      | every attack applies chill 25 % / 1.5 s (half effect on boss); replaces Glacier Vest's 20 %/1 s |
| Flurry — **Blizzard Volley** | each penguin counts basic attacks; every 5th launches 2 extra copies rotated ±15°               |

Chill slows enemy movement and attack cadence by the factor; does not affect knockback.
`attackRateMult` applies to the basic attack and the icicle.

### 5.4 Igloo interior: chest, offers, exit

- **Offers:** 3 personal offers per penguin, drawn at room entry from the 18-item pool.
  At least 1 offer targets an empty slot (if any empty slot exists). Each other offer picks from
  the empty-slot pool with probability 0.75 if that pool is non-empty, else from filled slots.
  No duplicate item definitions within one penguin's 3 offers. Offers are bound to the penguin.
- **Pick up:** walk over (range 0.9 tiles) → item enlarges + description card ("New" / "Swap:
  replaces X", with set info); press interact → equip. Other offers vanish. If the slot was
  filled, the old item drops at the penguin's feet as a **free** ground item (anyone may take it;
  picking a free ground item also swaps/drops the old one).
- **Chest:** first interact within 1.0 tile opens it (once per leg) → spawns **2 free items**
  from the pool 1.0 tile in front of the chest, first come first served; picking one removes the
  other option; swap rule applies (old item drops as free item). Chests exist only in shelters
  (field phase).
- **Exit:** all penguins inside the exit zone → fire immediately. Otherwise the **10 s countdown
  runs only while a strict majority** (`count > n/2`) of all party penguins stay inside the exit
  zone. If the majority breaks (someone steps away), the countdown **stops and resets to 10 s**;
  it restarts from 10 s when a majority is back. All in before 0 → fire immediately; reaching 0 →
  fire. On fire: all penguins move to the next phase, whatever their position; no faint, no
  debuff; unclaimed offers vanish.

### 5.5 Enemies

Common: circle collision radius 0.4 tiles; soft separation between enemies; knockback velocity
decays with half-life 0.12 s; enemies never enter a campfire radius (steer around the circle;
they may wait at its edge); enemies ignore downed/frozen/carried penguins and pick the nearest
active penguin as target; chill slows movement and cadence by the set factor.

| Enemy                    | HP  | Speed (tiles/s) | Behaviour                                                                                                                                                                                                                                        |
| ------------------------ | --- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Snow Flea**            | 20  | 1.56            | Chases target; on contact (cooldown 0.8 s each): −6 heat, knockback 5.                                                                                                                                                                           |
| **Heat Thief**           | 40  | 3.25            | Chases; latch (cooldown 2 s): −15 heat, knockback 4, then flees directly away from nearest penguin for 2.5 s. If killed while it holds stolen heat → drops a **Heat Mote** (pickup radius 0.8; +10 heat, capped at maxHeat; expires after 20 s). |
| **Snowman / Ice Shaman** | 80  | 1.30            | Maintains 6–8 tiles from target (backs off if closer, approaches if farther); every 2.5 s (0.5 s telegraph) lobs a frostball: speed 8, TTL 2.5 s, hit −10 heat, knockback 6.                                                                     |
| **Colossus (boss)**      | 600 | 1.8 (charge 11) | See below.                                                                                                                                                                                                                                       |

Boss (arena radius 12): immune to knockback; chill at half effect.

- **Charge** (every 6–8 s, chosen vs slam): 1.0 s telegraph line toward target, then dash up to 8
  tiles at 11 tiles/s; first contact per charge: −20 heat, knockback 14.
- **Ground Slam** (alternative): 0.9 s telegraph, then hits every penguin within 3.5 tiles:
  −12 heat, knockback 9.
- **Summon** every 15 s: 3 Snow Fleas + 1 Heat Thief inside the arena on a ring 4–9 tiles from boss.
- **Blizzard Roar** at 66 % and 33 % HP: 5 s during which the arena's heat-drain multiplier ×2
  (clients show the storm surge).
- Intro 1.5 s (invulnerable) → fight → HP 0 = victory. Adds do not block victory.
- Boss arena has no enemy spawn ring from §5.6.

### 5.6 Spawning and ramp (field legs)

- Each active penguin has its own spawn timer. Interval:
  `max(0.6, 2.2 − 0.025 × t_leg)` seconds. Each event spawns 1 enemy at a random angle on the fixed
  ring `R_SPAWN = 18` tiles around that penguin. Reject positions inside an obstacle (expanded by
  0.5), any campfire radius, or within 3 tiles of the igloo; retry up to 8 angles, then skip.
- Type weights by leg time `t_leg`:

| Leg | 0–15 s                         | 15–40 s                        | 40 s+                          |
| --- | ------------------------------ | ------------------------------ | ------------------------------ |
| 1   | Flea 100 %                     | Flea 80 / Thief 20 / Shaman 0  | Flea 65 / Thief 20 / Shaman 15 |
| 2   | Flea 85 / Thief 15 / Shaman 0  | Flea 65 / Thief 20 / Shaman 15 | Flea 50 / Thief 25 / Shaman 25 |
| 3   | Flea 70 / Thief 15 / Shaman 15 | Flea 50 / Thief 25 / Shaman 25 | Flea 50 / Thief 25 / Shaman 25 |

- No design cap. Safeguards: skip spawn events while live field enemies ≥ 300 (resume below 270);
  despawn a field enemy after it has been > 45 tiles from every penguin for 3 s (boss adds exempt).

---

## 6. Networking and protocol

> Current implementation is hostless P2P; full details live in [`mp-contract.md`](mp-contract.md).
> Summary: no `roles` plugin and no host suffix; every peer joins the same plain room id and
> shares roster records. A temporary
> simulation leader runs the 30 Hz sim and broadcasts 15 Hz snapshots; all peers replicate the
> full authoritative RunState (~350 ms) and the leader keeps followers' 20 Hz inputs + events.
> If the leader drops, a remaining peer increments the leadership epoch and takes over. Every
> page saves its active room/party/latest run so a reload rejoins automatically and resumes its
> penguins mid-run; leaving peer penguins become disconnected. Capacity/room-full and
> in-progress rules are unchanged. Any peer can start a run or return the room to lobby.

- **Transport:** Trystero 0.27 (`joinRoom({appId: 'woyken/project-icicle-break', maxUsers: 6}, roomId)`).
  Plain room id/invite (`/?room=<roomId>`), QR via `qrcode`, open rooms (no password).
- **Topology:** WebRTC mesh; gameplay traffic goes to/from the temporary simulation leader
  (input to leader, snapshots/replicated full state to all peers), while lobby presence/roster
  is peer-to-peer across all devices.
- **Rates:** sim 30 Hz; snapshots 15 Hz; follower inputs 20 Hz (and on change) with `seq`
  numbers; snapshot interpolation delay 120 ms (extrapolation max 50 ms); full-state `sync`
  every ~350 ms.
- **Actions:** `hello`/`deny`/`phase`/`sync`/`state-request` JSON and `snapshot`/`input`
  binary (exact shapes in `src/net/peerSession.ts` and `src/net/protocol.ts`).
- **Reliability:** Trystero data channels are ordered/reliable; snapshots keep the newest;
  events are id-ed so followers never replay a one-shot.
- **Edge cases:** leader leaves/reloads/freezes → automatic epoch takeover, run continues;
  reloaded peer rejoins/resumes; 7th penguin → `room-full` modal; new mid-run joiner →
  `in-progress` modal; any peer can return everyone to lobby after results.

---

## 7. UI screens and HUD (Solid 2)

| Screen             | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Landing**        | Title ("Project Icicle Break"), name field, **Create room**; join-code field auto-filled from `?room=`; **Join**; "rotate device" guard in portrait; audio unlock on first tap.                                                                                                                                                                                                                                                                                                                                                          |
| **Lobby**          | Room link + QR, list of devices and penguins (name, colour), **Add local penguin** (button or press any gamepad button), host-only **Start run**, peer/signalling status, rename.                                                                                                                                                                                                                                                                                                                                                        |
| **In-game HUD**    | **No cold bars, no inventory HUD** — equipped gear is shown only as visual add-ons on the penguin model. Ground-item card when a local penguin is in inspect range: name, set, effect, comparison (empty slot / swap warning / which set bonus picking it would complete), prompt "Pick up" (`E` / gamepad A / touch button). Touch controls: left virtual stick + interact button; context button shows hand icon. Exit/countdown banner ("Leaving in 10…", resets visibly when majority breaks), boss HP bar during boss, mute toggle. |
| **Igloo interior** | Same as in-game HUD (no inventory panel); offer cards on the ground; chest prompt; countdown banner while the timer runs.                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Results**        | **Victory!** or **Wiped**, run time, igloos reached, kills; **Back to lobby**.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **System modals**  | Room full, host left, connection lost/reconnecting, rotate-device overlay.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

All menus/navigation work with mouse/touch, keyboard (WASD/arrows + Enter/Esc) and gamepad
(D-pad/stick + A/B). Visual style: pixel-art UI kit in the Blue-hour aurora palette, crisp edges.

---

## 8. Rendering (PixiJS 8)

- One Pixi `Application` (WebGL preferred, fallback Canvas) created per device in `GameScreen`.
  Solid owns all DOM UI; Pixi owns the playfield canvas only.
- Layers: ground (seeded tile pattern, snow colour grade, aurora light), decals (footprints),
  shadows, ground items/offers, y-sorted entities (penguins, enemies, boss, fires, shelters, igloo,
  obstacles), projectiles/FX, weather particles, overlays (teammate indicators, arena blizzard
  wall).
- **Placeholder sprites** (M1–M3): generated procedurally at startup with Canvas 2D → Pixi textures:
  pixelated penguin (idle 2 frames, walk 4 frames, shiver frames, downed, ice block, holding
  skillet/fish/gauntlet/slinger overlays), enemies, items (18 icons), props. No binary assets needed.
- **Art pass (later, M5):** low-poly models in Blender (MCP) → orthographic isometric renders →
  sprite sheets (8 facings, stepped 8–10 fps animation) with nearest filtering.
- **Palette A — Blue-hour aurora (tokens):** night indigo `#0d1330` / `#18224f`, snow
  `#c7d6f5` / `#8ea6dc`, ice highlight `#eaf3ff`, aurora teal `#4be0c0`, aurora violet `#9b6bff`,
  aurora pink `#ff7ad9`, firelight `#ffb347` / `#ff7a2f`, warm glow `#ffe08a`, danger/frozen
  `#7fd8ff`, UI ink `#060a1c`.
- **Weather cues (client-side, from state multipliers):** as the local storm factor rises — more
  snow particles, faster wind streaks, darker/colder colour grade; near the
  igloo — calmer, subtle warm glow and visible smoke; aurora ribbons drift across the sky layer.
- **Indicators:** per pane, for each teammate in `downed` or `frozenSolid` not visible in that pane
  and not carried: icon pinned to pane edge along the direction, size 20 px (≥ 30 tiles) → 44 px
  (≤ 6 tiles), gentle 2 Hz pulse. Downed = snowflake-and-penguin icon (pale cyan), frozen solid =
  ice-block icon (deep blue). Hidden while on screen or carried.
- **Performance:** object pools, sprite batching, particle budget ~150 snowflakes + 60 streaks,
  resolution capped at 2×, target 60 fps guests / ≥ 30 fps host on mid phones.

---

## 9. Audio plan

Small bundled files in `public/audio/` (generated locally, low-bit chiptune feel; total target
< 1.5 MB; mobile-friendly formats such as `.ogg`/`.m4a` for loops and `.wav`/`.ogg` for SFX;
playback via Web Audio/HTMLAudio with an unlock on first gesture; separate Music/SFX volumes and
mute toggle). Audio is non-positional except a simple stereo pan/attenuation for off-screen cues.

- **Music loops:** `explore` (~40 s, 96–104 BPM, playful-but-cold chiptune with triangle lead and
  noise wind), `igloo` (~24 s, warm, slower, cosy pulse), `boss` (~32 s, tense, faster arps), plus
  short `victory` and `wipe` jingles.
- **SFX:** throw, snowball_hit, icicle_cast, icicle_hit, shard_cast, skillet_swing, skillet_hit,
  fish_throw, fish_hit, slush_cast, enemy_hit, flea_die, thief_steal, thief_die, shaman_cast,
  frostball_hit, heat_mote, boss_roar, boss_charge, boss_slam, boss_summon, storm_surge,
  pickup, swap, chest_open, exit_timer tick, exit_fire, collapse, downed, frozen, thaw, ui_move,
  ui_confirm, freeze_warning (downed/frozen indicator ping).

---

## 10. Architecture and repo layout

```
docs/requirements.md, docs/spec.md
public/audio/*, public/favicon.svg
src/
  main.tsx
  app/        Solid shell: App, Landing, Lobby, GameScreen, Results, TouchControls,
              ItemCard, OrientationGuard, modals
  sim/        pure TS (no DOM/Pixi/net): constants, types, rng, items, enemies, legGen,
              roomGen, createRun, step, systems/{movement,heat,combat,enemies,items,
              interior,spawning,boss}.ts, selectors.ts
  net/        room.ts (Trystero), protocol.ts, codec.ts, hostSession.ts, guestSession.ts
  render/     PixiStage.ts, iso.ts, cameras.ts (panes/split), sprites/placeholder.ts,
              weather.ts, indicators.ts, interpolation.ts, palette.ts
  input/      keyboard.ts, gamepads.ts, touch.ts, mapping.ts
  audio/      audio.ts, music.ts, sfx.ts
  state/      clientStore.ts (Solid signals bridging net/render → UI)
  styles/     tokens.css, app.css
tests/        sim unit tests (Vitest) + codec tests
e2e/          Playwright (2 browser contexts join & start run; mobile landscape smoke)
.github/workflows/ci.yml, pages.yml, pr-preview.yml
vite.config.ts, playwright.config.ts
```

Rules: `sim/` imports nothing from `app|net|render|input|audio`; rendering reads snapshots/state;
UI reads `state/clientStore`. Host wraps the sim; guests never run `step`. Tests target `sim/`
and `net/codec` (heavy coverage on heat, frostbite, thaw/carry, offers, exit timer, spawning).

---

## 11. Tooling, CI/CD, PR previews

- **Package manager:** pnpm 12; `packageManager` field; Node 26 (`.nvmrc`, `engines`).
- **Vite+:** add `vite-plus` as a devDependency so CI uses the project-pinned toolchain; scripts:
  `dev: vp dev`, `build: vp build`, `check: vp check`, `test: vp test`, `e2e: playwright test`.
  `vite.config.ts` has the Solid plugin, `base` from env, and Vite+ test/lint/format config.
- **Base path:** production `/project-icicle-break/`; PR preview
  `/project-icicle-break/pr-preview/pr-<N>/`; dev `/`.
- **CI (PR):** install → `vp check` → `vp test` → `vp build` (preview base) → Playwright smoke
  against the built preview (2 isolated contexts joining the same local room through a test
  signalling stub or real relays) → `rossjrw/pr-preview-action` publishes `dist/` to
  `gh-pages:pr-preview/pr-<N>/` and comments the URL; closing the PR removes it. Required checks
  on `main`.
- **Deploy (`main`):** same gates → `vp build` with production base → publish to the root of
  `gh-pages` while excluding `pr-preview/` → GitHub Pages serves from the `gh-pages` branch.
- Secrets: none for the game; Pages uses `GITHUB_TOKEN` with `pages: write`, `id-token: write`.

---

## 12. Milestones and exit checks

| #         | Deliverable                                                                                                                                                                                                                                                          | Exit check (numbers, not vibes)                                                                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M0** ✅ | Vite+ + Solid 2 scaffold, placeholder game canvas, CI, Pages deploy, PR preview workflow (done 2026-12-29; `vite-plus` is a project devDependency and `base: "./"` serves root, previews and local preview from one build)                                           | CI green on a PR; preview URL loads; production URL loads after merge; preview removed after close.                                                                     |
| **M1**    | Single-device run loop with placeholder art: procedural legs, movement, camera, snowball, Snow Fleas, heat drain + radial storm + cold stages, campfires/shelters, igloo interior (offers, chest, exit timer, collapse), 3 legs, boss, results, lobby start.         | Automated sim test plays a full run from seed to `results(victory)` without crashing; heat math unit tests match the formulas; a human completes a run in **8–12 min**. |
| **M2**    | Depth & juice: all 18 items + 4 weapons + 3 set bonuses, Heat Thief + Heat Motes, Shaman, chests, downed/thaw/carry/frostbite, indicators, whirl of weather/FX (aurora, snow, wind, collapse, roar), audio pass 1.                                                   | Unit tests for every item effect, set bonus, frostbite, thaw/carry, offers/swap, chest, exit timer; every SFX trigger fires once (event test).                          |
| **M3**    | Multiplayer + mobile: lobby, link + QR, Trystero hostless P2P with temporary leader + failover, full-state replication + reload resume, binary snapshots + interpolation, touch controls (landscape), room cap 6, disconnect/rejoin, Playwright multi-context smoke. | Browser contexts join and run a full run in CI; manual: 2 phones play; 7th joiner rejected; leader reload/drop resumes without losing the run.                          |
| **M4**    | Balance, performance, playtest fixes, docs; optional Blender sprite-sheet art pass if approved.                                                                                                                                                                      | 60 fps guest / ≥ 30 fps host on a mid phone; full run 8–12 min with 1 and with 4+ players; no console errors in e2e.                                                    |
| **M5**    | Art pass: Blender low-poly models → isometric sprite sheets (8 facings, stepped animation) replacing placeholders; final audio mix.                                                                                                                                  | Visual review by owner; no placeholder sprites left in the main path.                                                                                                   |

---

## 13. Resolved interpretations (owner, 2026-12-29)

1. **Cold visuals:** shown **only on the penguin model** (four stages + collapsed + ice block). There
   are no screen-edge, pane or vignette frost overlays anywhere; the camera panes simply show the
   shared weather (snow, wind, colour grade).
2. **Igloo entry:** no timer. The interior loads the moment all alive/mobile penguins stand at the
   entry. Anyone immobilized at that moment (downed, frozen solid not being carried, disconnected)
   counts as fainted and gets Frostbite for the next leg. A thawed penguin becomes mobile and must
   enter too.
3. **Exit countdown:** runs only while a strict majority stands in the exit zone. If someone
   steps away and the majority breaks, the countdown stops and resets to 10 s. All at the exit →
   instant. At 0 everyone exits to the next leg; nobody faints or gets a debuff at the exit.
4. **No HUD for inventory or cold:** no inventory strip, no cold bars. Gear is visible only as
   add-ons on the penguin model. Remaining overlays are contextual only: ground-item description
   card, touch controls, exit/countdown banner, boss HP bar, mute, system modals.
