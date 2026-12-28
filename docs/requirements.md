# Project Icicle Break — Requirements

Status: **DRAFT — requirement gathering (round 4)**
Last updated: 2026-12-28

This document is the single place where agreed requirements live. Anything not
listed under "Settled decisions" is still open.

---

## 1. Settled decisions

### Project & delivery

| # | Decision | Notes |
|---|----------|-------|
| D1 | Browser game, co-op, working title **Project Icicle Break**. | |
| D2 | Repo is **public**: `github.com/Woyken/project-icicle-break`, default branch `main`. | |
| D3 | Shipping is **GitHub Pages**, deployed by **GitHub Actions on merge to `main`**. PR preview deployments wanted. | Preview mechanism proposed in R4-13. |
| D4 | **pnpm**, **latest Node**, **Vite 8** (+ its official tooling), TypeScript, **Solid 2.0** UI. | Tooling picked fresh for this project (not copied from `find-me-home`). See R4-13 proposal. |
| D5 | **Mobile is a must**: landscape only, touch controls (virtual stick + interact button). | |
| D6 | **No game server.** Gameplay traffic is **WebRTC P2P via Trystero 0.27.x**. Public relays only for signaling; **no TURN**, best-effort. | Add `turnConfig` later if real players hit strict NATs. |
| D7 | One **host** device runs the authoritative simulation. Host leaving ends the match. Join is **lobby-only**. | |
| D8 | **Up to 6 players total** per match; players may join from another device or on the same device. Join via **link with join id** or its **QR code**. | |
| D9 | **In-house**, renderer-agnostic TypeScript simulation. For v0: **pure host-authoritative**, no prediction, no rollback. Main-thread sim. Guests send input; host broadcasts full world state; guests interpolate. | |

### Gameplay

| # | Decision | Notes |
|---|----------|-------|
| D10 | **Cooperative** survivor-like auto-shooter. Vampire-Survivors-style movement: the player only steers; attacks auto-aim and auto-fire. | |
| D11 | **Run structure:** procedural snowfield. Party searches for the next hidden igloo (no UI marker). **Trek ≈ 30 s** for the prototype. The further the party gets from the next igloo, the harsher the storm — more heat loss and stronger visual cues (snow, wind, frost). If the party runs out of heat before reaching an igloo, the **run is dead**. | |
| D12 | **All penguins must reach the igloo.** Those who don't (frozen, left behind, disconnected) faint and respawn at the igloo **with a debuff for the next leg** (debuff mechanic TBD, options in R4-5). | |
| D13 | **Igloo interior:** all penguins are placed in a room; one penguin opens a chest; items appear **in front of each penguin**; each penguin may take **only 1 item**. No cold/enemies inside. When everyone is ready, all penguins stand at the exit to trigger it. | Confirm number of offers per penguin (R4-3). |
| D14 | **Leaving destroys the igloo:** heavy wind animation tears it down. After **igloo 3 is destroyed, the boss appears** (maybe it is what destroys it) — that boss fight is the end of the prototype. | Boss encounter details TBD (R4-7). |
| D15 | **Cold is the only health bar**, one meter per penguin. Outside, heat drains continuously. Blizzard intensity = **global ramp over time + step up each igloo + harsher the further from the next igloo**. | Numbers in R4-6. |
| D16 | **Warmth sources:** **campfires** (permanent, stationary; enemies never enter their radius; slow heat regen) and **shelters** (slow heat regen; enemies *can* come in). The igloo restores heat. | |
| D17 | **Enemies** only target penguins and **steal heat** on hit. They start slow, few, and ramp with **time + igloo stage**. Prototype roster: **3 types + boss** — Snow Flea, Heat Thief, Snowman/Ice Shaman (roster approved; strawman stats in §3). Spawn **at a fixed world radius around each penguin** (option b); **no cap** (safety ceiling proposed in R4-8). No player-count difficulty scaling in prototype. | |
| D18 | **Attack:** starting weapon is a snowball throw with a bend → pack → throw animation; it never slows movement. A **weapon in the hands slot replaces** the snowball attack; other attack items fire **alongside** the snowball. | |
| D19 | **Upgrades are per penguin.** Items lie on the ground; walking over one enlarges it and shows its description; the player presses **interact** to pick it up. Sources: igloo reward (one per penguin) + **optional chests that sometimes appear in shelters** (first come, first served). | |
| D20 | **Equipment:** slots **head, neck, hands, body, feet**; one item per slot; equipped items are visible on the penguin model. Items carry a **type**; wearing **2 items of the same type** grants that type's set bonus (2-piece only). Draft catalog in §2. | |
| D21 | **Freezing & carrying:** 0 heat → **downed**. A teammate can thaw a downed penguin — **once per igloo, per penguin** (count resets at every igloo). A second freeze in the same leg → **frozen solid**: cannot be thawed, must be **carried** by a teammate (one carrier at a time; carrier is slowed but can still attack). A carried penguin counts as properly reached, gets items and respawns normal. A penguin who does not reach the igloo (not thawed, not carried, disconnected) respawns there with the faint debuff. Disconnected penguins follow the same rules. | |
| D22 | **Camera:** isometric 2D view. Local penguins on the same device share a camera near their centre; when they move apart the view **smoothly splits** and they can roam freely. **No leash wall or distance limit** in the prototype. Remote players each have their own camera; remote penguins are only visible when on screen, not followed. | |
| D23 | **Awareness:** normally no off-screen indicators. When a teammate is frozen, a small frozen icon appears on the screen edge pointing toward them (small when far, larger when close). | Whether "frozen" includes downed (first freeze) — R4-11. |
| D24 | **Input:** up to 6 penguins total; keyboard **WASD** (one player per keyboard) + **gamepads** for additional local players; mobile touch (stick + interact). Landscape only. | |
| D25 | **Look:** 2D sprite-based isometric graphics whose sprites come from **low-poly models with pixelated textures**; no screen-space pixelation filters; deliberately jagged/stepped animation. Cute, quirky, consistent. | Renderer proposal (PixiJS 8) in R4-12. |
| D26 | **Audio is in scope:** simple low-bit tune and sound effects. | Format TBD (R4-12). |

## 2. Game vision (owner's brief, consolidated)

A co-op ice-themed survivor-like. Up to six cute, quirky penguins wander a
procedural snowfield looking for a hidden igloo. Everything outside is cold:
heat drains faster the harsher the blizzard and the further the party strays
from the next igloo, and enemies that touch a penguin steal heat. Campfires
(which enemies refuse to enter), shelters and igloos restore warmth. Penguins
auto-aim and auto-throw snowballs while the player only steers. Ghost-white
snow, heavier wind and frost creeping over the screen point the way. When a
penguin freezes it goes down, can be thawed once per igloo, and the second time
freezes solid and must be carried to shelter. Inside the igloo one penguin
opens a chest, everyone picks one item from those laid out in front of them,
and when all stand at the exit the wind tears the igloo apart. After the third
igloo, the boss arrives.

## 3. Draft catalog & strawmen (for review — not final)

### 3.1 Equipment catalog (draft by agent, for the owner to edit)

Rules: 3 sets × 5 slots = 15 items for the first playable. One item per slot.
Hand items marked **weapon** replace the snowball attack; other attack items
fire alongside it. Numbers are first-pass placeholders. Every penguin can have
at most one 2-piece bonus per set; with 5 slots a penguin could hold two
2-piece bonuses plus one stray item (confirm in R4-9).

**Set: Warm** — "keep the cold out" (orange/red knitwear). 2-piece **Toasty**: heat drain −20 %.

| Slot | Item | Effect | On-model look |
|---|---|---|---|
| Head | Bobble Beanie | Heat drain −8 % | Orange knit hat with white bobble |
| Neck | Warm Scarf | Heat drain −10 % | Long red-striped scarf with a tail |
| Hands | Wool Mittens | Snowballs +30 % size | Chunky cream mittens |
| Body | Chunky Sweater | Heat recovery +25 % | Forest-green cable-knit sweater |
| Feet | Toasty Slippers | Heat recovery +15 % | Fluffy lined slippers |

**Set: Frost** — ice attacks (blue crystalline). 2-piece **Deep Freeze**: all your attacks chill enemies (25 % slower for 1.5 s; half effect on boss).

| Slot | Item | Effect | On-model look |
|---|---|---|---|
| Head | Ice Crown | Icicle attacks +30 % fire rate | Jagged blue ice tiara |
| Neck | Icicle Necklace | Auto-fires a piercing icicle at the nearest enemy every ~1.5 s alongside snowballs | Pendant of small icicles |
| Hands | Frostbite Gauntlet (**weapon**) | Replaces snowball with a fan of 3 short-range ice shards | Big crystal-knuckled glove |
| Body | Glacier Vest | Your attacks slow enemies 20 % for 1 s | Icy shoulder plates |
| Feet | Ice Skates | Movement speed +15 % | Little silver skates |

**Set: Flurry** — snowball throwing (cyan/white). 2-piece **Blizzard Volley**: every 5th throw is a fan of 3 snowballs.

| Slot | Item | Effect | On-model look |
|---|---|---|---|
| Head | Trapper Cap | Throw rate +15 % | Fur-lined ushanka |
| Neck | Snowflake Charm | Snowballs pierce +1 enemy | Silver snowflake pendant |
| Hands | Pitching Glove | Throw rate +25 % | Bright-red mitt |
| Body | Snowman's Coat | Snowballs +25 % damage and knockback | Puffy white coat |
| Feet | Springy Snowshoes | Movement speed +10 % | Racket-style snowshoes |

### 3.2 Enemy strawman (first-pass)

| Enemy | Role | Behaviour (draft) |
|---|---|---|
| **Snow Flea** | Basic swarm | Slow melee chaser, packs of 3–5, dies in ~2 snowballs, contact steals a small amount of heat. |
| **Heat Thief** | Fast harasser | Faster than a penguin; latches on and steals a big chunk of heat, then flees briefly; if killed quickly the heat drops back as a pickup. |
| **Snowman / Ice Shaman** | Ranged area control | Slow, keeps distance, lobs frost projectiles that steal some heat and slow the target briefly. |
| **Boss: Colossus** (yeti / walrus / snow golem) | Finale after igloo 3 | Large heat pool; charges, ground-slam shockwave, summons adds, blizzard aura; stealing heat is its damage. Defeat = victory screen; party wipe = run dead. |

### 3.3 Faint debuff options (pick one in R4-5)

- **(a) Frostbite** — next leg your maximum heat is reduced by 25 % (top quarter of the meter is frozen/cracked and locked). Clears at the next igloo. *Recommended: visible on the HUD and easy to understand.*
- **(b) Numb Flipper** — one random equipped item's effect is disabled for the next leg (still worn, shown greyed out). Clears at the next igloo.
- **(c) Shaken** — next leg starts at 60 % heat and heat recovery is 30 % weaker until the next igloo.

## 4. Open questions — round 4

- **R4-1. World geometry & storm gradient.** Is the storm intensity radial around the *next* igloo (closer = calmer, further = harsher in every direction), on top of the global time ramp and per-igloo step-up? Is the snowfield effectively endless with a lethal far zone, or a bounded map? "Run dead" = whole party fails, score/result screen, back to lobby — confirm. Any solid obstacles/collisions (rocks, trees, ice ponds, cliffs) or just flat snow with decoration?
- **R4-2. Procedural layout.** Proposal: party starts at the wreck of the previous igloo; the next igloo is placed in a random direction ~30 s walk away; 2–4 campfires and 1–2 shelters (one may hold a chest) are scattered in between; the world outside is open snowfield. Host generates the layout from a random seed. After igloo 3 is destroyed the boss appears on the spot (arena around the wreck?) — or does it chase the party? Are there campfires during the boss fight?
- **R4-3. Igloo interior & exit.** Confirm it is a small walkable, safe room (no drain, no enemies) rendered in the same isometric view. Who opens the chest — any penguin via interact? In front of each penguin: how many items to choose from (3?), and are they personal (only that penguin can take them)? What happens to unpicked items when the exit is triggered — vanish? Can a penguin leave before choosing? Exit triggers only when **every** penguin stands in the exit zone; carried penguins count; what about AFK players (timeout or host can start anyway)?
- **R4-4. Reaching vs fainting.** Confirm the condition: a penguin is counted as "not reached" when the rest enter while it is downed (not thawed), frozen solid (not carried), or disconnected. Mechanically: does each penguin walk into the igloo doorway, and the interior loads once no able penguin is left outside? Solo run: always reaches.
- **R4-5. Faint debuff** — pick (a) Frostbite, (b) Numb Flipper, (c) Shaken from §3.3, or describe another.
- **R4-6. Heat numbers direction.** Sanity check for first tuning: max heat 100; baseline outside drain ~2.5/s (40 s from full), rising with global storm ramp and per-igloo step; radial distance multiplier starts at 1 near the igloo and climbs sharply 30–40 s away; standing in a campfire radius regenerates ~8/s, in a shelter ~5/s; enemy contact steals 5–20 heat per hit. Are max-heat items allowed (currently only drain, recovery, attack, speed are modified)? Should the HUD show a thermometer/wind-strength cue beyond the visual storm?
- **R4-7. Enemy mechanics sign-off.** Review §3.2: are those HP/speed/behaviour roles right? Does a hit besides stealing heat also knock back or slow the penguin? Do enemies collide with penguins/each other? Is one hit from a Snow Flea meant to be a big deal or chip damage? Boss: arena, phases, adds, wipe = run dead, win = victory screen (and back to lobby). What fiction/names do you want for the boss and the Ice Shaman — or should I theme them and you veto?
- **R4-8. Spawning & performance.** "No cap" on enemies is noted; on a phone host simulating 6 players, unbounded enemies will eventually kill the tab. Proposal: the design has no cap, but an emergency ceiling (e.g. 300 live enemies) and despawn of enemies far from every penguin. The spawn radius must exceed the largest device view so enemies appear "outside the screen" — devices report their view size to the host. Acceptable?
- **R4-9. Item rules.** Igloo offers: 3 personal items per penguin, drawn from the 15-item pool, never offering a slot the penguin already filled? Unpicked items vanish on exit. Chests in shelters: one random item from the pool, first-come-first-served; picking it swaps out the item in that slot (old one drops on the ground) or is blocked if the slot is full? Can two set bonuses be active at once via 2+2+1? Should items be unique (no duplicates in the same slot across the party) or can duplicates appear?
- **R4-10. Inputs & split view.** Keyboard: WASD + interact key (E or Space) — one keyboard player only, correct? Gamepads: left stick/dpad move, A/South interact; up to 6 controllers; controller/touch also drives lobby UI? Split view: threshold in screen-widths, vertical or horizontal cut depending on relative positions, merges back smoothly; how should 3+ local penguins split (recursive splits like LEGO games)? Is there a practical maximum of local penguins per device (e.g. 2–4) or literally 6 on one TV?
- **R4-11. Frozen indicator details.** Show the edge icon only for **frozen solid** (second freeze) or also for **downed** (first freeze, needs thawing)? In split view, does each local viewport show its own edge icons? Does the icon disappear while the frozen penguin is being carried (i.e., picked up)? Any sound cue?
- **R4-12. Art & audio plan.** Confirm 2D sprite rendering with **PixiJS 8** (WebGL batched sprite renderer) instead of runtime 3D — sprites would normally be pre-rendered from low-poly models in Blender (one sheet per facing direction, 8 directions) with stepped frames. For the prototype, start with simple generated placeholder sprites so gameplay is not blocked, then swap in real sprite sheets in a later art iteration. OK? Do you have reference images/art direction, or should I invent the palette and look for sign-off? Audio: synthesized in-browser via Web Audio (chiptune, zero asset files) or small generated audio files? One exploration loop, one igloo-interior loop, one boss loop + SFX (snowball throw/hit, freeze, thaw, pickup, chest, wind, igloo break, boss roar, UI)? 
- **R4-13. Tooling & delivery proposal (object now or accept).** pnpm 12, Node 26 pinned (`.nvmrc` + `engines`), Vite 8 + `@solidjs/vite-plugin` 3, solid-js 2.0.6, TypeScript 7, **PixiJS 8** renderer, Trystero 0.27 + `qrcode`, plain CSS with design tokens (no Tailwind unless you want it); Vitest 5 for sim/unit tests, Playwright for browser/e2e, oxlint + oxfmt. GitHub Actions: on PR → typecheck, lint, unit tests, build, Playwright smoke, deploy preview to `gh-pages` under `/pr-preview/pr-<N>/` (rossjrw/pr-preview-action), remove preview on close; on merge to `main` → deploy production to root. Required status check on `main`. Default Pages URL `https://woyken.github.io/project-icicle-break/` (custom domain?). Open-to-link rooms with random join id (no PIN) unless you want one.
- **R4-14. Scope & run length check.** With 30 s treks, 3 igloo visits, and the boss, a full run is roughly 8–12 minutes. Is that the intended prototype length? Confirm solo play (1 penguin, host only) works under the same rules. After the boss: victory screen → back to lobby (same room) for a new run?

## 5. Research notes (for reference, not decisions)

### Trystero (0.27.x)
- `joinRoom({appId, use: [roles({selfAsAdmin: true})], maxUsers: 6, password?}, roomId)`; `appId` must be unique (use `woyken/project-icicle-break`).
- Default signaling over public **Nostr** relays (redundancy 5); alternatives: MQTT, BitTorrent, ws-relay, Supabase, Firebase.
- `makeAction` for inputs/snapshots; `roles()` gives the host a cryptographically verified admin identity; `maxUsers` caps the room; `onError` codes include `room-full`, `peer-connect-failed`.
- STUN included (Google + Cloudflare), no TURN by default; best-effort accepted.
- Same browser profile tabs share one `userId`; test with private windows or `identity: 'none'`.

### Candidate libraries (checked on npm, 2026-12-28)
- pixi.js 8.24.0 · solid-js 2.0.6 · @solidjs/vite-plugin 3.0.1 · vite 8.4.6 · trystero 0.27.0 · qrcode 1.5.4 · typescript 7.1.2 · vitest 5.1.2 · oxlint 1.100.0 · three 0.188.0.

### PurrNet Cheetah (reference only)
- Deterministic fixed-tick engine with prediction/rollback; not used because its browser flow leans on PurrNet relay services. Our v0 uses plain host-authoritative sync instead.

## 6. Non-goals (provisional)

- No game server, database, user accounts, or matchmaking list.
- No PvP, no character selection, no meta-progression persistence in the prototype.
- No per-player-count difficulty scaling in the prototype.
- No native app-store builds.
