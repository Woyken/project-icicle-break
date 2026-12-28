# Project Icicle Break — Requirements

Status: **FROZEN v1.1 — requirement gathering complete (2026-12-29)**
Last updated: 2026-12-29

This document is the single place where agreed requirements live. The
implementation-level spec is in [`spec.md`](spec.md). All interpretation notes
are resolved (see §4).

---

## 1. Settled decisions

### Project & delivery

| # | Decision | Notes |
|---|----------|-------|
| D1 | Browser game, co-op, working title **Project Icicle Break**. | |
| D2 | Repo is **public**: `github.com/Woyken/project-icicle-break`, default branch `main`. | |
| D3 | **GitHub Pages**, deployed by GitHub Actions on merge to `main`. PR previews on the `gh-pages` branch under `/pr-preview/pr-<N>/`, removed when the PR closes. Required CI checks on `main`. URL `https://woyken.github.io/project-icicle-break/` (no custom domain for now). | |
| D4 | Toolchain is **Vite+** (global `vp` 1.12.0: Vite 8 + Rolldown, Vitest 5, Oxlint, Oxfmt, Vite Task) — `vp create / install / dev / check / test / build`; **Solid 2.0** via `@solidjs/vite-plugin` 3, TypeScript 7, pnpm 12, Node 26. One `vite.config.ts` configures dev, build, test, lint and format. Playwright is used separately for browser e2e. | Vite+ installed globally by the owner. |
| D5 | **Mobile is a must**: landscape only, touch controls (left stick + interact). One local player per touch device. | |
| D6 | **No game server.** Gameplay traffic is **WebRTC P2P via Trystero 0.27.x**; public relays only for signaling; **no TURN**, best-effort. Open-to-link rooms (random join id, no PIN by default), `maxUsers: 6`, verified host via `roles({selfAsAdmin: true})`, unique `appId` `woyken/project-icicle-break`. | Add `turnConfig` later if real players hit strict NATs. |
| D7 | One **host** device runs the authoritative simulation. Host leaving ends the match. Join is **lobby-only**. | |
| D8 | **Up to 6 players total** per match; players may join from another device or on the same device (any mix, e.g. 3 local + 3 remote). Join via **link with join id** or its **QR code**. | |
| D9 | **In-house**, renderer-agnostic TypeScript simulation. For v0: **pure host-authoritative**, no prediction, no rollback, main-thread sim. Guests send input; the host broadcasts the full world state; guests interpolate. Written fixed-timestep with seeded RNG and no rendering/network imports, but cross-machine bit-determinism is not required. | |

### Gameplay

| # | Decision | Notes |
|---|----------|-------|
| D10 | **Cooperative** survivor-like auto-shooter. Vampire-Survivors-style movement: the player only steers; attacks auto-aim and auto-fire. | |
| D11 | **Run structure:** procedural snowfield; party searches for the next hidden igloo (no UI marker). **Trek ≈ 30 s** for the prototype. The storm and heat loss grow **harsher the further the party is from the next igloo**, on top of a global time ramp and a per-igloo step-up; visual cues intensify with it. The party starts each leg at the wreck of the previous igloo. Next igloo is placed in a random direction ~30 s away; 2–4 campfires and 1–2 shelters (one may hold a chest) lie in between. | |
| D12 | **Entering the igloo — no timer.** The interior loads the moment **all alive (mobile) penguins** stand in the igloo entry — every penguin that is `normal` or `carrying`. Anyone immobilized at that moment — downed (un-thawed), frozen solid (un-carried) or disconnected — is considered **fainted**: they respawn at the igloo with the **Frostbite** debuff (D21) for the next leg. Carried penguins count as reached. A downed penguin that gets thawed before entry becomes mobile and must enter too. | |
| D13 | **Igloo interior:** a small safe walkable room in the same isometric view (no drain, no enemies). Any penguin opens the chest with interact. **3 personal item offers** appear in front of each penguin; each penguin picks **1**; picking makes the other two disappear; unpicked offers vanish when the exit fires; picking an item for an occupied slot drops the old item on the ground. **Exit rule:** all penguins at the exit → exit fires immediately. If **more than half** of all penguins stand at the exit, a **10 s countdown** starts; it runs only while that majority stays in the exit zone — if the majority breaks (someone steps away), the countdown **stops and resets to 10 s** for next time. Everyone arriving before it expires fires the exit immediately. **At 0 everyone exits to the next leg — nobody faints, nobody gets a debuff**; penguins not in the exit zone are simply swept along. Carried penguins count when their carrier stands in the exit zone. A penguin may take zero items. | |
| D14 | **Leaving destroys the igloo** (heavy-wind animation). After **igloo 3 is destroyed, the boss erupts from the wreck**; the boss fight is the end of the prototype. **Victory → results → lobby** (same room, new run). | |
| D15 | **Cold is the only health bar**, one per penguin, shown **purely visually — no bars or numbers, no inventory HUD** (option a): four penguin stages (fine → shivering + breath puffs → blue tint, strong shiver → heavy frost crust) plus **screen-edge frost**. Split view: a pane frosts if a local penguin in that pane is cold (intensity from the coldest one in the pane). Single shared view: the screen frosts if any local penguin is cold, at the intensity of the coldest one on that device. Equipped gear is shown only as visual add-ons on the penguin model; a description card appears only while inspecting a ground item. No items modify max heat for now (maybe later). Outside, heat drains continuously via global storm ramp × per-igloo intensity × distance-from-igloo factor. | |
| D16 | **Warmth sources:** **campfires** (permanent, stationary; enemies never enter their radius; slow heat regen) and **shelters** (slow heat regen; enemies *can* enter). The igloo restores heat. | |
| D17 | **Enemies** target penguins and **steal heat** on hit; hits also **knock back**; **no slow effects for now**. They avoid campfires. Prototype: **3 types + boss** (Snow Flea, Heat Thief, Snowman/Ice Shaman, Boss Colossus; see §3.2). Spawn on a **fixed world-space ring around each penguin** (not view-based; devices do not report view size). Design has **no enemy cap**; ramp keys off **time + igloo stage**. No player-count difficulty scaling in the prototype. | Technical safety ceiling (~300 live) + far-despawn as implementation safeguard. |
| D18 | **Attack:** starting weapon is a snowball throw with bend → pack → throw animation; never slows movement. **Weapons in the hands slot replace** the snowball attack; other attack items fire **alongside** it. **"Pierce" applies to every attack** (not snowball-only). Flurry 2-piece: every 5th attack launches two extra copies. | All three extra weapons included (D20). |
| D19 | **Upgrades are per penguin.** Items lie on the ground; walking over enlarges the item and shows its description; pressing **interact** picks it up. Sources: igloo offers + optional **shelter chests**. Igloo offers: 3 personal offers, **at least one always for an empty slot**, the others favour empty slots but may target a filled slot. Duplicates allowed. Picking into a filled slot drops the old item on the ground; the other offers disappear. **Shelter chests:** opening spawns **2 random free items** on the ground, first come first served; the first penguin to pick one takes it and the other option disappears; same swap rule (old item drops). Two set bonuses can be active at once (2+2+1). | |
| D20 | **Equipment:** slots **head, neck, hands, body, feet**; one item per slot; equipped items are visible on the penguin model. Items carry a **type**; wearing **2 items of the same type** grants that type's set bonus (2-piece only). Full 18-item catalog in §3.1 (all three extra weapons included). | |
| D21 | **Frostbite (faint debuff):** for the next leg the penguin's maximum heat is reduced by **25 %** — the top quarter is frozen/cracked and locked. Clears at the next igloo. Applies only to penguins immobilized when the party enters an igloo (D12), never from the exit countdown. | |
| D22 | **Freezing & carrying:** 0 heat → **downed**. A teammate thaws a downed penguin; **once per igloo per penguin** (counter resets at every igloo). Second freeze in the same leg → **frozen solid** (cannot be thawed). A frozen penguin must be **carried** to the igloo: one carrier at a time; carrier is slowed but can still attack. A carried penguin counts as properly reached, gets items and respawns normal. Disconnected penguins follow the same rules. | |
| D23 | **Camera:** isometric 2D. Each device has its own camera following the local penguins' centre; when local penguins move apart the view **smoothly splits** so each can move freely; **no leash wall or distance limit** in the prototype. Remote players have their own cameras; remote penguins are only visible in-world when on screen. | Split thresholds picked by agent in spec. |
| D24 | **Awareness:** no off-screen indicators normally. When a teammate is **downed** or **frozen solid**, an indicator of that **state** (two distinct icons/colours) appears at the screen edge pointing toward them; smaller when far, larger when close; per local viewport; hidden when the penguin is on screen or being carried. | |
| D25 | **Input:** keyboard **WASD** + interact (`E` or `Space`), one keyboard player; **gamepads** for local players (left stick / D-pad move, South/A button interact); **up to 6 local penguins on one device** via controllers, mixed freely with remote players up to 6 total; touch on mobile = one local player (stick + interact). Controllers/touch also navigate lobby UI. Extra local player joins the lobby by pressing a button on their controller (auto-named, renameable). | |
| D26 | **Look:** 2D sprites rendered from **low-poly models with pixelated textures**, isometric; no screen-space pixelation filter; stepped/jagged animation; cute, quirky, consistent. **Art direction: A — Blue-hour aurora.** Placeholder sprites first; real sprite sheets later via Blender (MCP available). | §3.3 |
| D27 | **Audio:** small bundled audio files (chiptune-style loops + SFX), concepts presented for pick-and-choose. | Track/SFX list in spec. |
| D28 | **Results screen:** "Victory!" or "Wiped" + run time + igloos reached + kills; button back to lobby. | |
| D29 | **Run dead:** when no penguin can act any more (all downed or frozen solid) or the boss wipes the party. One still-active penguin keeps the run alive. | |

## 2. Game vision (consolidated)

A co-op ice-themed survivor-like. Up to six cute, quirky penguins search a
procedural snowfield for hidden igloos. Heat is the only health: it drains
faster the harsher the blizzard and the further the party strays from the next
igloo, and enemies that touch a penguin steal heat and knock them back.
Campfires (which enemies refuse to enter), shelters and igloos restore warmth.
Penguins auto-aim and auto-throw snowballs while players only steer. The storm
itself is the compass: snow, wind and frost intensify the wrong way and ease
as you close in. Freeze once and a teammate can thaw you; freeze twice in one
leg and you are an ice block to be carried. Inside the igloo a chest opens,
everyone chooses one of three items laid out in front of them, and once most
of the party has stood at the exit for 10 unbroken seconds everyone is swept
onward as the wind tears the igloo apart. After the third igloo the boss arrives.
Win or wipe, it's back to the lobby for another run.

## 3. Catalogs & chosen art direction

### 3.1 Equipment catalog (v1 — confirmed; numbers tunable in playtest)

18 items: 3 sets × 5 slots + one extra weapon option per set. One item per
slot; hand items marked **weapon** replace the snowball.

**Set: Warm** — 2-piece **Toasty**: heat drain −20 %.

| Slot | Item | Effect |
|---|---|---|
| Head | Bobble Beanie | Heat drain −8 % |
| Neck | Warm Scarf | Heat drain −10 % |
| Hands | Wool Mittens | Snowballs +30 % size |
| Hands (alt) | **Hot Skillet** (weapon) | Heavy melee arc bonk around you, strong knockback, slower swing |
| Body | Chunky Sweater | Heat recovery +25 % |
| Feet | Toasty Slippers | Heat recovery +15 % |

**Set: Frost** — 2-piece **Deep Freeze**: all your attacks chill enemies (25 % slower for 1.5 s; half on boss).

| Slot | Item | Effect |
|---|---|---|
| Head | Ice Crown | Icicle attacks +30 % fire rate |
| Neck | Icicle Necklace | Auto-fires a piercing icicle at the nearest enemy every ~1.5 s alongside snowballs |
| Hands | **Frostbite Gauntlet** (weapon) | Replaces snowball with a short-range fan of 3 ice shards |
| Hands (alt) | **Frozen Fish** (weapon) | Thrown fish boomerang: flies out, pierces everything, returns to you |
| Body | Glacier Vest | Your attacks slow enemies 20 % for 1 s |
| Feet | Ice Skates | Movement speed +15 % |

**Set: Flurry** — 2-piece **Blizzard Volley**: every 5th attack launches two extra copies in a small fan.

| Slot | Item | Effect |
|---|---|---|
| Head | Trapper Cap | Attack rate +15 % |
| Neck | Snowflake Charm | **All** your attacks pierce +1 enemy |
| Hands | Pitching Glove | Attack rate +25 % |
| Hands (alt) | **Slush Slinger** (weapon) | Fast 3-pellet cone, shorter range |
| Body | Snowman's Coat | Snowballs +25 % damage and knockback |
| Feet | Springy Snowshoes | Movement speed +10 % |

### 3.2 Enemy strawman (agent-picked, tune in playtest)

| Enemy | Role | Draft behaviour |
|---|---|---|
| **Snow Flea** | Basic swarm | Slow chaser (~55 % penguin speed), packs of 3–5, ~2 snowballs to kill. Contact: −6 heat + small knockback. Appears from the start. |
| **Heat Thief** | Fast harasser | ~125 % penguin speed, ~4 snowballs. Latches on: steals 15 heat, then flees ~2.5 s; killed while fleeing → drops a Heat Mote that restores 10 heat when picked up. |
| **Snowman / Ice Shaman** | Ranged pressure | Slow (~50 %), ~8 snowballs, keeps 6–8 tiles away, lobs a frostball every ~2.5 s: −10 heat + knockback (no slow). |
| **Boss: Colossus ("Big Frost", yeti)** | Finale at igloo 3 wreck | Large health pool (tuned). Charge with telegraph (−20 heat + big knockback), ground-slam shockwave ring (−12 heat + knockback), summons adds, blizzard roar doubles heat drain briefly. Wipe = run dead; win = victory screen → lobby. |

### 3.3 Art direction — **A. Blue-hour aurora chosen** (options kept for reference)

- **A. Blue-hour aurora — CHOSEN** — deep indigo snow, teal/violet aurora ribbons, campfire pools of warm orange; mysterious, cosy "night expedition".
- B. Overcast polar noon — pale icy blues and whites, soft grey-blue shadows, saturated red/orange accents; bright, clean, toy-like.
- C. Storybook dusk — plum and pink snow, golden igloo windows, chunky shapes; whimsical fairytale mood.

All keep low-poly forms, pixelated textures, stepped animation and the
cute-but-quirky tone. Placeholder sprites come first; the chosen direction
drives the Blender sprite-sheet pass.

## 4. Round 5 answers (all resolved)

- **R5-1 Cold readability:** option **(a) pure visual** — no cold bars and **no inventory HUD**; equipped items appear only on the penguin model. Screen-edge frost rule as in D15.
- **R5-2 Art direction:** **A — Blue-hour aurora**.
- **R5-3 Weapons:** **all three** extra weapons included (Hot Skillet, Frozen Fish, Slush Slinger); pierce is universal; Flurry 2-piece launches two extra copies on every 5th attack.
- **R5-4 Chests:** **2 random items**, first come first served, same swap rule (old item drops), the other option disappears when one is picked.
- **R5-5 Entry & exit rules:** **Entry:** no timer — the interior loads when all alive/mobile penguins stand at the igloo entry; immobilized penguins (downed, frozen solid not carried, disconnected) faint + Frostbite. **Exit:** nobody faints; strict majority at the exit starts the 10 s timer; the timer runs only while that majority stays in the exit zone and **stops/resets** if someone steps away; at 0 everyone exits to the next leg (swept along). All at exit → instant.
- **R5-6 Run dead:** as D29.
- **R5-7 Boss arena:** as proposed — circular arena at the igloo-3 wreck ringed by a blizzard wall, 2 campfires at opposite edges, adds spawn inside.
- **R5-8 Local co-op:** 6 players max total; up to 6 per device via controllers; any mix of local and remote.
- **R5-9 Results:** as D28.

## 5. Resolved defaults picked by the agent (R4 "pick anything")

- **World (R4-1):** storm intensity is radial around the next igloo (calm close, harsh far in every direction) × global time ramp × per-igloo step. Snowfield is effectively endless with a lethal far zone; no hard map edge. Sparse solid circular obstacles (rocks, snow-laden pines, ice boulders) are placed by the generator, kept clear of the igloo, campfires and shelters.
- **Boss (R4-2):** appears at the wreck of igloo 3 in an arena; two edge campfires.
- **Shelter (R3-5):** a small windbreak hut / snow cave nook — regen like a slow campfire, but enemies may enter; one may contain a chest.
- **Inputs & split view (R4-10):** keyboard WASD + `E`/`Space`; gamepad left stick / D-pad + South/A; touch stick + interact. Dynamic split view: split starts when local penguins separate beyond ~0.8 view span, merges below ~0.6; axis = dominant separation direction; recursive binary split for 3+ local penguins; smooth animated transitions. Exact numbers in `spec.md`.
- **Spawning (R4-8):** fixed world-space spawn ring around each penguin; no design cap; emergency ceiling (~300 live) and despawn far from every penguin.
- **Audio (R4-12):** small audio files generated locally (chiptune-style loops: exploration, igloo interior, boss; SFX: snowball throw/hit, icicle, shards, melee bonk, fish, enemy hit/death, freeze, thaw, pickup, chest, exit wind, igloo collapse, boss roar, UI).
- **Art (R4-12):** placeholder sprites for the first playable; Blender (MCP) sprite sheets later.

## 6. Research notes (for reference, not decisions)

### Trystero (0.27.x)
- `joinRoom({appId, use: [roles({selfAsAdmin: true})], maxUsers: 6}, roomId)`; unique `appId`: `woyken/project-icicle-break`.
- Default signaling over public **Nostr** relays (redundancy 5); alternatives: MQTT, BitTorrent, ws-relay, Supabase, Firebase.
- `makeAction` for inputs/snapshots; `roles()` verifies host authority; `maxUsers` caps the room; `onError` codes include `room-full`, `peer-connect-failed`.
- STUN included (Google + Cloudflare), no TURN by default.
- Same browser profile tabs share one `userId`; test with private windows or `identity: 'none'`.

### Vite+ (global `vp` 1.12.0)
- `vp create / install / dev / check / test / build / run / env`; bundles Vite 8.4.5 + Rolldown 1.5.1, Vitest 5.1.2, Oxlint 1.99.0, Oxfmt 0.84.0, tsdown, tsrs 7.1.0.
- Built-in templates: `vite:application`, `vite:monorepo`, `vite:library`, `vite:generator`; Solid 2 is wired in manually (`solid-js` 2.0.6 + `@solidjs/vite-plugin` 3.0.1).

### Candidate libraries (npm, 2026-12-28)
- pixi.js 8.24.0 · solid-js 2.0.6 · @solidjs/vite-plugin 3.0.1 · vite 8.4.6 · trystero 0.27.0 · qrcode 1.5.4 · typescript 7.1.2 · vitest 5.1.2 · three 0.188.0 (not needed).

### PurrNet Cheetah (reference only)
- Deterministic fixed-tick engine with prediction/rollback; not used because its browser flow leans on PurrNet relay services. Our v0 uses plain host-authoritative sync instead.

## 7. Non-goals (provisional)

- No game server, database, user accounts, or matchmaking list.
- No PvP, no character selection, no meta-progression persistence in the prototype.
- No per-player-count difficulty scaling in the prototype.
- No native app-store builds.
- No client-side prediction / rollback in v0.
- No item rarity tiers, no item levelling in the prototype.
