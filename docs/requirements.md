# Project Icicle Break — Requirements

Status: **DRAFT — requirement gathering (round 5)**
Last updated: 2026-12-28

This document is the single place where agreed requirements live. Anything not
listed under "Settled decisions" is still open. Round 5 is the last planned
question round; after it we freeze `docs/spec.md` and scaffold.

---

## 1. Settled decisions

### Project & delivery

| # | Decision | Notes |
|---|----------|-------|
| D1 | Browser game, co-op, working title **Project Icicle Break**. | |
| D2 | Repo is **public**: `github.com/Woyken/project-icicle-break`, default branch `main`. | |
| D3 | **GitHub Pages**, deployed by GitHub Actions on merge to `main`. PR previews on the `gh-pages` branch under `/pr-preview/pr-<N>/`, removed when the PR closes. Required CI checks on `main`. URL `https://woyken.github.io/project-icicle-break/` (no custom domain for now). | |
| D4 | Toolchain is **Vite+** (global `vp` 1.12.0: Vite 8 + Rolldown, Vitest 5, Oxlint, Oxfmt, Vite Task) — `vp create / install / dev / check / test / build`; **Solid 2.0** via `@solidjs/vite-plugin` 3, TypeScript 7, pnpm 12, Node 26. One `vite.config.ts` configures dev, build, test, lint and format. Playwright is used separately for browser e2e. | Vite+ was installed globally by the owner. No separate oxlint/oxfmt/vitest configs needed. |
| D5 | **Mobile is a must**: landscape only, touch controls (left stick + interact). One local player per touch device. | |
| D6 | **No game server.** Gameplay traffic is **WebRTC P2P via Trystero 0.27.x**; public relays only for signaling; **no TURN**, best-effort. Open-to-link rooms (random join id, no PIN by default), `maxUsers: 6`, verified host via `roles({selfAsAdmin: true})`, unique `appId` `woyken/project-icicle-break`. | Add `turnConfig` later if real players hit strict NATs. |
| D7 | One **host** device runs the authoritative simulation. Host leaving ends the match. Join is **lobby-only**. | |
| D8 | **Up to 6 players total** per match; players may join from another device or on the same device. Join via **link with join id** or its **QR code**. | |
| D9 | **In-house**, renderer-agnostic TypeScript simulation. For v0: **pure host-authoritative**, no prediction, no rollback, main-thread sim. Guests send input; the host broadcasts the full world state; guests interpolate. Written fixed-timestep with seeded RNG and no rendering/network imports, but cross-machine bit-determinism is not required. | |

### Gameplay

| # | Decision | Notes |
|---|----------|-------|
| D10 | **Cooperative** survivor-like auto-shooter. Vampire-Survivors-style movement: the player only steers; attacks auto-aim and auto-fire. | |
| D11 | **Run structure:** procedural snowfield; party searches for the next hidden igloo (no UI marker). **Trek ≈ 30 s** for the prototype. The storm and heat loss grow **harsher the further the party is from the next igloo**, on top of a global time ramp and a per-igloo step-up; visual cues intensify with it. The party starts each leg at the wreck of the previous igloo. Next igloo is placed in a random direction ~30 s away; 2–4 campfires and 1–2 shelters (one may hold a chest) lie in between. | |
| D12 | **All penguins must reach the igloo.** Those who don't (downed and un-thawed, frozen solid and un-carried, disconnected) **faint**: they respawn at the igloo with the **Frostbite** debuff (D21) for the next leg. | |
| D13 | **Igloo interior:** a small safe walkable room in the same isometric view (no drain, no enemies). Any penguin opens the chest with interact. **3 personal item offers** appear in front of each penguin; each penguin picks **1**; picking makes the other two disappear; unpicked offers vanish when the exit fires; picking an item for an occupied slot drops the old item on the ground. **Exit rule:** all penguins at the exit → exit fires immediately. If **more than half** of the penguins stand at the exit, a **10 s countdown** starts; all arriving before it expires fires the exit immediately; at 0 the exit fires with whoever is there, absentees faint with Frostbite. Carried penguins count when their carrier stands in the exit zone. | Timer cancel behaviour → R5-5. |
| D14 | **Leaving destroys the igloo** (heavy-wind animation). After **igloo 3 is destroyed, the boss appears at the wreck**; the boss fight is the end of the prototype. **Victory → results → lobby** (same room, new run). | Boss arena details → R5-7. |
| D15 | **Cold is the only health bar**, one meter per penguin, with **visual-first feedback** (shivering, icy tint, frost crust, breath, screen-edge frost) instead of heavy HUD. No items modify max heat for now (maybe later). Outside, heat drains continuously at a rate driven by global storm ramp × per-igloo intensity × distance-from-igloo factor. | Exact HUD readout → R5-1. |
| D16 | **Warmth sources:** **campfires** (permanent, stationary; enemies never enter their radius; slow heat regen) and **shelters** (slow heat regen; enemies *can* enter). The igloo restores heat. | |
| D17 | **Enemies** target penguins and **steal heat** on hit; hits also **knock back**; **no slow effects for now**. They avoid campfires. Prototype: **3 types + boss** (Snow Flea, Heat Thief, Snowman/Ice Shaman, Boss Colossus; see §3.2). Spawn on a **fixed world-space ring around each penguin** (not view-based, devices do not report view size). Design has **no enemy cap**; ramp keys off **time + igloo stage**. No player-count difficulty scaling in the prototype. | Technical safety ceiling/far-despawn assumed as implementation safeguard (R5 optional confirm). |
| D18 | **Attack:** starting weapon is a snowball throw with bend → pack → throw animation; never slows movement. **Weapons in the hands slot replace** the snowball attack; other attack items fire **alongside** it. **"Pierce" applies to every attack** (not snowball-only). The Flurry 2-piece is generalised to "every 5th attack launches two extra copies". | Extra weapons → R5-3. |
| D19 | **Upgrades are per penguin.** Items lie on the ground; walking over enlarges the item and shows its description; pressing **interact** picks it up. Sources: igloo offers + optional **shelter chests** (first come, first served). Igloo offers: 3 personal offers, **at least one always for an empty slot**, the others favour empty slots but may target a filled slot. Duplicates allowed. Picking into a filled slot drops the old item on the ground; other offers disappear. Two set bonuses can be active at once (2+2+1). | Chest contents → R5-4. |
| D20 | **Equipment:** slots **head, neck, hands, body, feet**; one item per slot; equipped items are visible on the penguin model. Items carry a **type**; wearing **2 items of the same type** grants that type's set bonus (2-piece only). Draft catalog in §3.1. | |
| D21 | **Frostbite (faint debuff):** for the next leg the penguin's maximum heat is reduced by **25 %** — the top quarter of the meter is frozen/cracked and locked. Clears at the next igloo. | |
| D22 | **Freezing & carrying:** 0 heat → **downed**. A teammate thaws a downed penguin; **once per igloo per penguin** (counter resets at every igloo). Second freeze in the same leg → **frozen solid** (cannot be thawed). A frozen penguin must be **carried** to the igloo: one carrier at a time; carrier is slowed but can still attack. A carried penguin counts as properly reached, gets items and respawns normal. Disconnected penguins follow the same rules. | |
| D23 | **Camera:** isometric 2D. Each device has its own camera following the local penguins' centre; when local penguins move apart the view **smoothly splits** so each can move freely; **no leash wall or distance limit** in the prototype. Remote players have their own cameras; remote penguins are only visible in-world when on screen. | Split thresholds picked by agent in spec. |
| D24 | **Awareness:** no off-screen indicators normally. When a teammate is **downed** or **frozen solid**, an indicator of that **state** (two distinct icons/colours) appears at the screen edge pointing toward them; smaller when far, larger when close; per local viewport; hidden when the penguin is on screen or being carried. | Icon art and exact sizing in spec. |
| D25 | **Input:** keyboard **WASD** + interact (`E` or `Space`), one keyboard player; **gamepads** for local players (left stick / D-pad move, South/A button interact); up to 6 local penguins on one device via controllers; touch on mobile = one local player (stick + interact). Controllers/touch also navigate lobby UI. | R5-8. |
| D26 | **Look:** 2D sprites rendered from **low-poly models with pixelated textures**, isometric; no screen-space pixelation filter; stepped/jagged animation; cute, quirky, consistent. Art direction is invented by the agent and selected by the owner from options. Placeholder sprites first; real sprite sheets later via Blender (MCP available). | Mood options → §3.3, R5-2. |
| D27 | **Audio:** small bundled audio files (chiptune-style loops + SFX), concepts presented for pick-and-choose. | Track/SFX list in spec. |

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
everyone chooses one of three items laid out in front of them, and when the
party gathers at the exit the wind tears the igloo apart. After the third
igloo the boss arrives. Win or wipe, it's back to the lobby for another run.

## 3. Draft catalogs & options (for review)

### 3.1 Equipment catalog (v2 draft)

18 items: 3 sets × 5 slots + one extra weapon option per set. One item per
slot; hand items marked **weapon** replace the snowball. Numbers are first-pass.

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
| **Boss: Colossus ("Big Frost", yeti)** | Finale at igloo 3 wreck | Large health pool (tuned). Charge with 1 s telegraph (−20 heat + big knockback), ground-slam shockwave ring (−12 heat + knockback), summons 3 Snow Fleas + 1 Heat Thief every ~15 s, blizzard roar doubles heat drain for 5 s. Wipe = run dead; win = victory screen → lobby. |

### 3.3 Art direction options (pick one in R5-2; details can be mocked up later)

- **A. Blue-hour aurora** — deep indigo snow, teal/violet aurora ribbons, campfire pools of warm orange; mysterious, cosy, "night expedition".
- **B. Overcast polar noon** — pale icy blues and whites, soft grey-blue shadows, saturated red/orange accents on scarves and fire; bright, clean, toy-like.
- **C. Storybook dusk** — plum and pink snow, golden igloo windows, chunky silhouette shapes; whimsical fairytale mood.

All three keep low-poly forms, pixelated textures, stepped animation and the
cute-but-quirky tone. Placeholder sprites come first; the chosen direction
drives the Blender sprite-sheet pass.

## 4. Open questions — round 5 (final)

- **R5-1. Cold readability vs "less HUD".** Pick:
  - (a) **Pure visual**: 4 penguin stages (comfortable → shivering + breath puffs → blue tint, strong shiver → heavy frost crust) + frost creeping in from the screen edges for each local viewport. No bars anywhere.
  - (b) **Visual + fading meter**: same visuals, plus a tiny per-penguin cold bar that fades in only when heat drops below ~60 % and fades away when warm.
  - (c) Corner HUD bars as well.
  Also: inventory/set-bonus visibility — persistent small strip of the 5 slots + set pips, or only a tap/button overlay? (Default: small strip with set pips.)
- **R5-2. Art direction.** A, B or C from §3.3 (or "mix X+Y")?
- **R5-3. Extra weapons.** Add **Hot Skillet** (Warm), **Frozen Fish** (Frost), **Slush Slinger** (Flurry)? All three, a subset, or different fantasy (e.g. something else for one set)? Confirm the generalisations: pierce works for all attacks; Flurry 2-piece = every 5th attack fires two extra copies.
- **R5-4. Chest contents.** A shelter chest opens into how many items? Default: **2 random items** dropped on the ground, first-come-first-served, same pick-up/swap rule (old item drops). Or should a chest also give each penguin a personal choice?
- **R5-5. Exit countdown details.** Confirm: all at exit → instant; strict majority (> half) at exit starts the 10 s countdown; everyone arriving before 0 → instant; at 0 → exit with whoever is there; absentees faint (+Frostbite). Once started, does the countdown **keep running** even if penguins step off the exit, or pause/cancel? Default: keeps running. A penguin may choose zero items, correct?
- **R5-6. Run dead / wipe definition.** Run is dead when **no penguin can act any more** (every penguin is downed or frozen solid), or when the boss wipes the party → results screen ("Wiped") → lobby. A single still-active penguin keeps the run alive and can thaw/carry the rest. Confirm.
- **R5-7. Boss arena.** Default: when igloo 3 is destroyed the boss erupts from the wreck; the fight is confined to a circular arena (~1.5 screens across) ringed by a blizzard wall that neither penguins nor boss cross; **2 campfires** sit at opposite edges; adds spawn inside the arena. OK?
- **R5-8. Local co-op caps.** Up to 6 penguins on one device with controllers (dynamic recursive split, though 3+ panes get small); touch device = 1 local penguin; keyboard = 1 local penguin. Extra local player joins the lobby by pressing a button on their controller ("Penguin 2", renameable). OK?
- **R5-9. Results screen.** Minimal: "Victory!" or "Wiped" + run time + igloos reached + maybe kills; button back to lobby. OK, or more stats desired?

## 5. Resolved defaults picked by the agent (R4 "pick anything")

- **World (R4-1):** storm intensity is radial around the next igloo (calm close, harsh far in every direction) × global time ramp × per-igloo step. Snowfield is effectively endless with a lethal far zone; no hard map edge; "run dead" → results → lobby (D14/R5-6). Sparse solid circular obstacles (rocks, snow-laden pines, ice boulders) are placed by the generator, kept clear of the igloo, campfires and shelters.
- **Boss (R4-2):** appears at the wreck of igloo 3 in an arena (R5-7); two edge campfires.
- **Shelter (R3-5):** a small windbreak hut / snow cave nook — regen like a slow campfire, but enemies may enter; one may contain a chest.
- **Inputs & split view (R4-10):** keyboard WASD + `E`/`Space`; gamepad left stick / D-pad + South/A; touch stick + interact. Split view: each local penguin cluster gets a viewport; split starts when local penguins separate beyond ~0.8 of the view span along an axis, merges back below ~0.6; axis = the dominant separation direction; recursive binary split for 3+ local penguins; smooth animated transitions. Exact numbers frozen in `docs/spec.md`.
- **Spawning (R4-8):** fixed world-space spawn ring around each penguin; no design cap; implementation keeps an emergency ceiling (~300 live) and despawns enemies very far from every penguin.
- **Audio (R4-12):** small audio files generated/synthesised locally (chiptune-style loops: exploration, igloo interior, boss; SFX: snowball throw/hit, icicle, melee bonk, enemy hit/death, freeze, thaw, pickup, chest, exit wind, igloo collapse, boss roar, UI move/confirm).
- **Art (R4-12):** placeholder sprites for the first playable; Blender (MCP) sprite sheets in a later art pass.

## 6. Research notes (for reference, not decisions)

### Trystero (0.27.x)
- `joinRoom({appId, use: [roles({selfAsAdmin: true})], maxUsers: 6}, roomId)`; unique `appId`: `woyken/project-icicle-break`.
- Default signaling over public **Nostr** relays (redundancy 5); alternatives: MQTT, BitTorrent, ws-relay, Supabase, Firebase.
- `makeAction` for inputs/snapshots; `roles()` verifies host authority; `maxUsers` caps the room; `onError` codes include `room-full`, `peer-connect-failed`.
- STUN included (Google + Cloudflare), no TURN by default.
- Same browser profile tabs share one `userId`; test with private windows or `identity: 'none'`.

### Vite+ (global `vp` 1.12.0, installed 2026-12-24)
- One `vp` binary: `vp create`, `vp install`, `vp dev`, `vp check` (Oxfmt + Oxlint + type-check), `vp test` (Vitest 5), `vp build` (Vite 8 + Rolldown), `vp run`, `vp env`.
- Global toolchain: vite 8.4.5, rolldown 1.5.1, vitest 5.1.2, oxlint 1.99.0, oxfmt 0.84.0, tsdown 0.23.11, tsrs 7.1.0; global CLI delegates to project-local `vite-plus` if installed.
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
