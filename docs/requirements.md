# Project Icicle Break — Requirements

Status: **DRAFT — requirement gathering (round 3)**
Last updated: 2026-12-28

This document is the single place where agreed requirements live. Anything not
listed under "Settled decisions" is still open.

---

## 1. Settled decisions

### Project & delivery

| # | Decision | Notes |
|---|----------|-------|
| D1 | Browser game, co-op, working title **Project Icicle Break**. | |
| D2 | Repo is **public**: `github.com/Woyken/project-icicle-break`, default branch `main`. | Visibility flipped from private to public on owner's request. |
| D3 | Shipping is **GitHub Pages**, deployed by **GitHub Actions on merge to `main`**. | PR preview deployments wanted; mechanism TBD (R3-14). |
| D4 | **pnpm**, **latest Node**, **Vite**, TypeScript, **Solid 2.0** UI. | Local: Node 26.15, pnpm 12.31; npm registry: solid-js 2.0.6, @solidjs/vite-plugin 3.0.1, Vite 8.4.6. Earlier project (`find-me-home`) already uses Solid 2 + Vite 8 + TS 7 + oxlint/oxfmt + Vitest 5 + Playwright + Trystero. |
| D5 | **Mobile is a must** (touch input, responsive UI, performance). | Devices/browsers still open (R3-10). |
| D6 | **No game server.** Gameplay traffic is WebRTC peer-to-peer via **Trystero** (current 0.27.x). | Public relays only for signaling; no TURN for now — best effort, accepted. |
| D7 | One device is **match host** and runs the authoritative simulation. Host leaving ends the match. | Join is **lobby-only**; mid-run join not supported. |
| D8 | **Up to 6 players** per match; join via host-shared **link with join id** or its **QR code**. | Cap enforcement detail open. |
| D9 | Simulation is **in-house**, Cheetah-inspired, renderer-agnostic TypeScript. **For v0: simplest host-authoritative model, no prediction / no rollback.** | Confirm in R3-13. |

### Gameplay

| # | Decision | Notes |
|---|----------|-------|
| D10 | **Cooperative** survival auto-shooter ("survivor-like", Vampire Survivors movement and horde feel). | Shared win; no PvP. |
| D11 | **Run structure:** party searches an open world for a hidden **igloo** (no UI marker; only environmental clues such as heavier storm). Reaching it restores heat and gives upgrades. The harsh environment eventually breaks the igloo; party treks to the next one. **After igloo 3 a boss appears — that is the end of the prototype content.** | Exact count of igloos before/after boss and search mechanics in R3-1…R3-3. |
| D12 | **Cold is the only health bar**, one meter per penguin. | Heavier blizzard → faster heat loss. Outside always drains (rate context-dependent); igloo restores heat. |
| D13 | **Warmth sources:** stationary **campfires** that never burn out, plus **shelters**, plus igloos. Enemies avoid campfires. | Difference between shelters and igloos, regen rates, radii in R3-5. |
| D14 | **Enemies** only target penguins and **steal heat** when they hit. They start slow, in small numbers, and ramp up with progress. Prototype: **3 enemy types + boss**. Difficulty scaling with player count is postponed. | Types to define (R3-6); spawning rules with per-device cameras in R3-7. |
| D15 | **Attack:** auto-aim, auto-shoot, player only moves (VS-style). Starting weapon: snowball, with "bend → pack → throw" as animation only, no slowdown. | |
| D16 | **Upgrades are per penguin.** Items lie on the ground; walking over one enlarges it and shows its description; the player must press a button to pick it up. | Source & ownership rules in R3-8. |
| D17 | **Equipment slots:** head, neck, hands, body, feet. Items carry a set/type; wearing matching types grants **set bonuses** (e.g. warm scarf + warm sweater → cold resistance). | Set rules & first item list in R3-9. |
| D18 | **Downed:** at zero heat a penguin goes down and can be thawed (once per run). Next time they freeze solid and need to be **carried by a teammate**; otherwise the penguin respawns/restarts from the last igloo. | Details in R3-4. |
| D19 | **Camera:** isometric. Local penguins on one device share a camera near their centre; when they move apart the view **smoothly splits** and they can roam further. No leash wall for the prototype. Each remote player has their own camera; remote penguins are simply visible in-world when on screen and are not followed. | Split & indicator details in R3-10/R3-11. |
| D20 | **Disconnected guest:** their penguin goes downed; if they rejoin before the party leaves the next igloo, they respawn there; otherwise they are kicked. | Confirm in R3-4. |
| D21 | **Look:** 3D low-poly models with pixelated textures, no screen-space pixel filter; animation may be deliberately jagged/stepped. Cute but quirky, consistent. | Isometric view. Pipeline/assets in R3-12. |

## 2. Game vision (owner's brief, consolidated)

A co-op ice-themed survivor-like. A small party of cute, quirky penguins (up to
six) wanders a snowy open world looking for a hidden igloo. Everything outside
is cold: each penguin's heat drains faster as the blizzard intensifies, and
enemies that touch them steal heat. Stationary campfires, shelters and the
igloo itself restore warmth, and enemies refuse to enter campfires. The penguin
auto-aims and auto-throws snowballs (with a little bend-and-pack animation);
the player only steers. Equipment found along the way — top hat, warm scarf,
glove, icicle-shooting necklace — changes how the penguin fights and survives,
with set bonuses for wearing matching gear. When a penguin freezes it goes
down, can be thawed once, and later must be carried bodily to the next igloo.
Each igloo is a moment of safety, upgrades and recovery until the weather
breaks it and the search starts again. After the third igloo, a boss shows up.

## 3. Working assumptions (to confirm)

- A1. TypeScript everywhere; Vite; static build to Pages under `/project-icicle-break/`.
- A2. Rendering: **Three.js** (WebGL, orthographic isometric camera) fits D21; final call in R3-12.
- A3. Rendering-heavy game runs in a single canvas owned by a game scene, with Solid 2 for lobby/HUD/menus.
- A4. No user accounts; players type a display name. No backend, database or analytics.
- A5. Mobile: landscape orientation, touch joystick + one interact button, virtual controls only.
- A6. No meta-progression persistence in the prototype (localStorage settings/name only).

## 4. Open questions — round 3

### World, search & igloos

- **R3-1. World generation and scale.** Handcrafted map, seeded procedural generation, or one fixed map with three fixed igloo spots? Is it one continuous open world with three sequential igloos, or a fresh area per igloo? Roughly how big is the map and how long should the trek between igloos take (e.g. 60–120 s)?
- **R3-2. How do you find an igloo with no marker?** Which clues exist concretely — storm/snow intensity gradient, wind direction, snow particles, warm glow or smoke when close, campfires strung along the route as breadcrumbs, a compass-like UI? Should the storm get stronger the *wrong* way (guidance by discomfort), or is the igloo simply hidden and findable by sweeping? What is the safety net against a party wandering lost for 10 minutes?
- **R3-3. Igloo sequence.** What happens on arrival: trigger when the first penguin enters (whole party gets heat/upgrades), or must everyone enter? How are upgrades presented there — items lying on the ground inside/around the igloo, one choice each, random? What breaks the igloo and when — a timer after first arrival, a weather phase, or leaving it? What happens to penguins not at the igloo when the igloo breaks or the party moves on? Does the boss appear after igloo 3 is reached, after it breaks, at a fixed place? Does defeating it end the run with a victory screen?

### Cold, freezing & carrying

- **R3-4. Downed, thaw, carry, restart.**
  - Thaw: teammate stands near for X seconds? Does the thawer stop attacking / lose heat? Is "once per run" per penguin or per team?
  - Frozen solid (second freeze): one carrier at a time? Is the carrier slowed, and does carrying stop their attacks? Can the frozen penguin be dropped, thawed at a campfire, or only at the next igloo?
  - "Otherwise restart from last igloo": does the frozen penguin respawn at the last igloo with full heat while the rest of the party continues, or does the whole party fail/reset if nobody carries? What is the penalty (items? time?)?
  - Solo run: same rule?
  - Disconnected guests: is their downed body carried like any penguin, or do they simply wait to rejoin before the party leaves the next igloo (D20)?
- **R3-5. Warmth sources and weather.** Do campfires/shelters/igloos actively regenerate heat (how fast relative to drain) or only pause it? Radius around fires? "Enemies avoid campfires" — never enter the radius, or just not target penguins inside? What exactly is a **shelter** (cave, hut, windbreak) and how does it differ from a campfire and an igloo? How does blizzard intensity vary — global timer ramp, random squalls, stronger near igloos? Which numbers should gear modify: drain rate, max heat, recovery rate, warm radius?

### Enemies, spawns & items

- **R3-6. Enemy roster (propose for sign-off).** With one enemy type at the start, three types + boss by the end. Strawman:
  1. **Frost Mite / Snow Flea** — basic slow melee chaser in small packs, small heat steal.
  2. **Heat Thief (ember gremlin / hungry seal)** — fast, latches on and steals a big chunk of heat; maybe drops it back if killed quickly.
  3. **Snowman (or Ice Shaman)** — ranged frost lobber that slows movement / creates a cold patch, keeping distance.
  - **Boss after igloo 3:** big heat-stealing colossus (Yeti / walrus / snow golem) with a charge and add-summoning; final fight of the prototype.
  Do these mechanics sound right? Do you have your own fiction/names for the three and the boss, or should I finalize mechanics first and you theme them? What does a hit do besides stealing heat — knockback, stun, slow? Do enemies have HP that scales, or die to a fixed number of snowballs?
- **R3-7. Where do enemies spawn when each device has its own camera?** Options: (a) host spawns enemies just outside each penguin's current device view (devices report their view size), (b) spawn at a fixed world-space radius around each penguin regardless of screen, (c) around the host / group centre. Cap on live enemies? Despawn when far from all penguins? Does "ramp up as players go" key off elapsed time, current igloo stage, or team kills?
- **R3-8. Upgrade source and ownership.** Do upgrades come only as igloo rewards, or also enemy/boss drops and pickups in the world? Is each ground item first-come-first-served among nearby penguins, or instanced per penguin? What happens to unpicked items when the igloo breaks? Rarity tiers? Unique items, or duplicates that stack/level? Does the inventory UI pause or overlay on mobile without stopping the game?
- **R3-9. Item model and first kit.** One item per slot (5 equipped max)? Define "type": set tags like *Warm*, *Ice*, *Snowball*, plus hybrid items? Set bonuses at 2 pieces, bigger at 4? Can weapons (icicle necklace) auto-fire alongside the snowball? Are items visible on the penguin model when equipped (hat on head, scarf on neck)? Are you supplying the item list/fiction, or should I draft a first table of ~12 items + 4 sets + bonuses for your edit?

### Camera, local co-op, input

- **R3-10. Local same-device co-op.** Is it a real prototype feature or a nice-to-have? How many local penguins per device (2? up to 6?) and does each count toward the 6-player cap? Which devices/inputs: desktop keyboard (WASD for P1, arrows for P2?) plus gamepads, and can two people play split-screen on a phone? Confirm landscape-only on mobile and touch controls (left stick + interact button; any second action?).
- **R3-11. Split view and awareness.** Split axis (vertical/horizontal) and merge-back behaviour? When a remote teammate leaves your screen, do you get any off-screen indicator (arrow, distance, "teammate freezing" warning), or nothing at all? Confirm there is no distance limit or wall of any kind for the prototype.

### Look, sound, engineering

- **R3-12. Renderer, art and audio.** Confirm **Three.js** with an orthographic isometric camera and low-poly models with nearest-filtered pixel textures (no pixelation post-process). Who creates models, textures and animations — you (Blender?), generated, asset packs, or should I build code-placeholder primitives first? Any moodboard/reference? Fixed camera angle without rotation, true 2:1 isometric at 45°? Stepped (e.g. 8–12 fps) animation? Is **audio** (music, SFX) in the prototype scope or silent?
- **R3-13. Engineering defaults to confirm.**
  - Pure host-authoritative sync for v0: guests send movement input; host simulates and broadcasts snapshots (e.g. 15–20 Hz); guests interpolate and show their own movement only when the host confirms it. No prediction.
  - Simulation runs on the **main thread** (no Web Worker for v0), written as pure TypeScript decoupled from rendering so it can move later.
  - Host sends the full world state to every guest (nothing is hidden).
  - Room via Trystero: unique `appId` (e.g. `woyken/project-icicle-break`), random join id, `maxUsers: 6`, optional password/PIN or open-to-link?
- **R3-14. Delivery details.**
  - PR previews: since Pages has no native previews, plan is **gh-pages-branch deployments** (main at root, PR builds under `/pr-preview/pr-<n>/`, auto-removed when the PR closes), e.g. `rossjrw/pr-preview-action`. Acceptable, or do you prefer an external host (Cloudflare Pages) for previews?
  - Pages URL: default `https://woyken.github.io/project-icicle-break/` or custom domain?
  - CI before merge: typecheck + lint + unit tests + build (+ Playwright smoke on the built preview?). Required check on `main`?
  - Tooling baseline (matching your `find-me-home` setup): pnpm 12, Node 26 (`engines`/`.nvmrc`), Vite 8, solid-js 2.0.6, @solidjs/vite-plugin 3, TypeScript 7, oxlint + oxfmt, Vitest 5, Playwright, three, qrcode. Tailwind 4 or plain CSS? Any objection to these choices?

## 5. Research notes (for reference, not decisions)

### Trystero (0.27.x, current API)
- Zero-backend WebRTC rooms: `joinRoom({appId, ...}, roomId)`; main package uses public **Nostr** relays (redundancy 5); interchangeable strategies: `@trystero-p2p/mqtt`, `/torrent`, `/ws-relay`, `/supabase`, `/firebase`.
- Features: `makeAction` (messages/RPC), `makeState`/`makeUserState`, `roles()` (verified host/admin authority, self-certifying room ids), `password`, `maxUsers`, `room.ping(userId)`, `turnConfig`, `relayConfig`.
- STUN included (Google + Cloudflare); **no TURN by default**. Owner's earlier project (`find-me-home/src/households/trystero-room.ts`, Trystero 0.25 + password + actions) worked phone-to-phone across NATs, so hole-punching works often; the no-TURN caveat only affects the minority of strict networks. Decision: best effort, add `turnConfig` later if real users hit it.
- Testing gotcha: tabs in the same browser profile share one `userId`; use a private window or `identity: 'none'`.
- `appId` must be unique (e.g. `woyken/project-icicle-break`) to avoid collisions on public relays.
- Peers form a full mesh; ≤6 peers = at most 15 connections, fine.

### PurrNet Cheetah (reference only)
- Deterministic fixed-tick match engine with prediction/rollback; every machine runs the same sim from inputs. Browser matches normally use PurrNet's relay/consensus service — one reason we are not using it directly.

## 6. Non-goals (provisional)

- No game server, database, user accounts, or matchmaking list.
- No PvP, no character selection, no meta-progression persistence in the prototype.
- No per-player-count difficulty scaling in the prototype.
- No native/mobile app-store builds.
