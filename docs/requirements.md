# Project Icicle Break — Requirements

Status: **DRAFT — requirement gathering (round 2)**
Last updated: 2026-12-28

This document is the single place where agreed requirements live. Anything not
listed under "Settled decisions" is still open.

---

## 1. Settled decisions

| # | Decision | Notes |
|---|----------|-------|
| D1 | The project is a **browser game**. | Working title: Project Icicle Break. |
| D2 | The GitHub repo is **private**. | `Woyken/project-icicle-break`. |
| D3 | Shipping is **GitHub Pages**, deployed by **GitHub Actions on merge to `main`**. | Manual dispatch may be added later. |
| D4 | UI is built with **Solid 2.0** (stable since Aug 2026). | Language: TypeScript. |
| D5 | **No game server.** Multiplayer traffic is **WebRTC peer-to-peer**. | Library: Trystero (owner's suggestion; confirm in N1). |
| D6 | One peer is the **match host** and runs the authoritative game logic. | Guests connect to the host. |
| D7 | The simulation is **Cheetah-like** (fixed-tick, deterministic, rollback-capable in spirit) but **written in-house**, not PurrNet Cheetah itself. | Exact sync model (rollback vs. host-authoritative) is still open — see N3. |
| D8 | **Up to 6 players** per match. | |
| D9 | Joining is via a **link with a join id** shared by the host, or a **QR code** of that link. | No account, no matchmaking list. |
| D10 | Free WebRTC stack, no paid backend. | Trystero uses public relays for signaling only; game traffic is direct P2P. |

## 2. Game vision (owner's brief, 2026-12-28)

- **Theme:** ice-cold, ice-themed. A penguin trying not to get too cold.
- **Genre:** survivor-like **auto-shooter** (Vampire Survivors family), with an
  extra survival pressure: the **cold meter** must not run out.
- **Fantasy / objective:** the penguin needs to find shelter — probably an
  **igloo**. Exact role of the igloo is still open (G1).
- **Threats:** enemies that spawn outside the screen; plus the cold itself.
  **Campfires** are placed around the world as warmth sources.
- **Base attack:** the penguin bends down, makes a snowball, and throws it.
  Plain penguin, no gear, to start.
- **Upgrades:** equipment items that change the penguin and its attacks — e.g.
  top hat, glove, an icicle-shooting necklace. Items should combine/synergise;
  the list is to be iterated on.
- **Togetherness rule:** players may not wander far apart. Each player is
  pushed against an invisible "wall" at the edge of a shared box; the player
  near the box edge is no longer in the middle of the screen. Box size may be
  fixed or scale with player count — to be play-tested.
- **Camera:** top-down, maybe isometric (not decided).
- **Style:** low-poly, pixelated, cute but quirky; consistent look across
  characters, items, effects and UI.
- **Players:** up to 6, drop-in via host-shared link/QR.

## 3. Working assumptions (to confirm)

- A1. TypeScript everywhere; Vite as bundler/dev server; static build output to Pages.
- A2. GitHub Pages project URL will be `https://woyken.github.io/project-icicle-break/`, so asset/base paths must be configurable.
- A3. Desktop browsers first (Chromium/Firefox/Safari); mobile/touch later or never.
- A4. No user accounts. Players are identified by a display name they type.
- A5. No persistent backend, database, or analytics in the prototype.
- A6. Package manager: npm (only because it ships with Node; pnpm is fine too).

## 4. Open questions

### Gameplay — match & objective

- **G1. Win condition and the igloo's role.** Pick the shape of a run:
  - (a) Survive fixed time/waves in an arena; then the igloo opens and everyone must get inside.
  - (b) Push through a map toward the igloo (group travels as a herd because of the leash).
  - (c) Build/repair the igloo by collecting snow/ice, then shelter in it.
  - (d) The igloo is a periodic safe zone (nightfall / blizzard) you return to between waves.
  - Follow-ups: is winning shared co-op ("all penguins survive") or competitive (best personal score)? Does the run end when the first penguin freezes, or when all do?
- **G2. Session structure and pacing.** Target length of one run (5 / 10 / 15 / 20 min?), wave/phase structure, difficulty curve, and what happens between runs (back to lobby? instant restart? rematch with same room?).
- **G3. Cold meter — the core mechanic.** How does it work second to second?
  - Drains always, or faster when moving / away from fires / during blizzard events?
  - Restored only by campfires (stand in radius) or also by pickups, killing enemies, entering igloo, or hugging another penguin?
  - Per-penguin meter or one shared team meter?
  - Do campfires burn out over time? Can they be refuelled (wood pickups)? Can enemies extinguish them? Can they be lit/relocated?
  - Does low cold affect stats (slower, weaker) before freezing, or is it binary?
- **G4. Failure and elimination.** When a penguin freezes: eliminated/spectating until the run ends, downed and revivable by a teammate standing near, respawn at a campfire/igloo after a delay, or run over? Is there a separate HP stat, or is cold the only health? What do enemies actually do to a penguin — damage, knockback, steal warmth, put out fires?

### Gameplay — enemies, attack, items

- **G5. Enemies and other threats.** Who are they (walruses, snowmen, polar bears, ice imps, angry seals…)? Which behaviours are needed: chasers, ranged attackers, fire-extinguishers, area-denial ice patches, elite/boss? Do they scale with player count? Is "enemies spawn outside the screen" always true if the shared camera zooms out for 6 players?
- **G6. Snowball attack and controls.** Is aiming fully automatic (player only moves, like Vampire Survivors), or manual aim/direction, or auto-aim with a manual target priority? The "bend, make a snowball, throw" sequence — is it pure flavour, or does it cost movement/time (wind-up, slower while bending)? Can players throw friendly fire at each other or at campfires (extinguish)? Starting weapon stats to tune around: throw rate, range, pierce, target count.
- **G7. Input scheme.** Keyboard only (WASD/arrows), keyboard + mouse, gamepad, touch later? Any second action besides movement (dash, interact, emote)? One button for everything or just move?

### Gameplay — upgrades & equipment

- **G8. How upgrades are earned and owned.**
  - Source: level-up choice screen, pickups dropped by enemies, campfire shop with coins, timed supply drops, plain stat increases?
  - Individual per penguin, or shared team upgrades, or both?
  - **Multiplayer timing problem:** if a player gets a "choose 1 of 3" card screen while the game is real-time, do others keep fighting (player is vulnerable), does the game slow/pause for everyone, or is it a quick pickup with no modal? Pick a rule.
- **G9. Equipment model.** Which slots exist (head / hands / neck / …)? Are items pure upgrades, trade-offs, or stacks (e.g. 3 gloves → better glove)? Passive powers only, or some active/on-cooldown abilities? How do combinations work — fixed recipes (glove + icicle necklace = ice barrage) or emergent tag synergies? Is there a drop/trade/steal between players?
- **G10. Item scope for the first playable.** Propose a concrete starting kit to validate the fun: e.g. 6–8 items, 1–2 evolutions, 4 enemy types, 2 fire types, 1 map. What is the minimum list you want to see first, and what are your "must-have signature items" (top hat, glove, icicle necklace, …)?

### Gameplay — togetherness, camera, style

- **G11. Leash rule, precisely.** Proposed reading: the camera and a world-space leash box follow the **centroid of all penguins**; a player hitting the box edge is clamped like a wall and visibly drifts off-centre on screen. Questions:
  - Is the box centred on the group centroid, or on the host, or on the camera?
  - Hard clamp, or soft push-back with a warning (frost wind, screen edge indicator)?
  - Is the box visible (e.g. blizzard wall at the edge)? What is the failure feel when someone is clamped — do they lose warmth because they are separated?
  - Fixed world size, or scale with player count? (Owner unsure — propose a default and play-test.) Start: fixed box roughly 1.5 screens wide for 2 players; grow sub-linearly with N.
  - Does the leash apply to the camera only, or also to snowballs/enemies? (Enemies "spawn outside the screen" — whose screen?)
- **G12. Camera & view.** One shared camera for all players (natural with the leash) vs per-player camera? Top-down or isometric — pick now. For 6 players: fixed zoom, zoom-out as group spreads, or fixed world view? What aspect ratio / minimum viewport should be the design target?
- **G13. Visual style and art pipeline.** "Low-poly pixelated" can mean: 3D low-poly rendered to a low-res pixelated buffer (e.g. Three.js) or 2D pixel sprites drawn from low-poly pre-renders, or hand-pixeled 2D. Which one? Who/what produces the art (hand-drawn, asset packs, generated, programmer art first)? Is there a written style guide (palette, pixel density, outline rules) to keep it consistent? Does the camera rotate (isometric 4-way or fixed 3/4 view)?

### Networking & runtime

- **N1. Trystero and connection resilience.**
  - Confirm **Trystero** (`trystero` npm package, current API: `joinRoom({appId, ...}, roomId)`, Nostr public relays by default; also MQTT / BitTorrent / ws-relay / Supabase / Firebase). Signaling relays only swap handshakes; gameplay stays direct P2P.
  - Trystero ships STUN but **no TURN**. ~10–15% of real-world networks (strict corporate/dorm/carrier NAT, some VPNs) cannot hole-punch and will fail with `peer-connect-failed` unless a TURN server is configured. For the prototype: accept best-effort no-TURN (document "doesn't work on some networks"), or allow adding a free-tier TURN later?
  - Relay fallback: try one strategy only, or add a second (e.g. Nostr default, manual retry with MQTT/Torrent) if no peers appear?
- **N2. Room access and host authority.**
  - Use Trystero `roles({selfAsAdmin: true})` on the host so only the host can write authoritative room state, `maxUsers: 6`, and an invite roomId in the link/QR.
  - Should the room have an optional password/PIN, or is "whoever has the link can join" fine?
  - Are player names free text (with moderation/unicity concerns) or auto-assigned with optional rename?
  - Cap enforcement: 7th joiner gets a "room full" screen (Trystero `maxUsers` helps).
- **N3. Simulation and sync model — must decide before coding.**
  - (a) **Pure host-authoritative**: host simulates everything; guests send inputs; host broadcasts snapshots (~15–20 Hz); guests interpolate. Own penguin feels RTT-delayed for guests.
  - (b) **Host-authoritative + local prediction** of the guest's own movement/attack, reconciled with host snapshots. Best balance of simplicity and feel; no global determinism needed.
  - (c) **Deterministic rollback** (Cheetah-style): every peer runs the same fixed-tick sim from inputs; mispredictions replay. Most responsive, most complex; determinism rules (fixed-point/randomness) required.
  - Recommendation for prototype: **(b)**; (a) acceptable for v0 if the game is slow enough. Pick one explicitly, plus target tick rate (30 / 60 Hz) and snapshot rate.
- **N4. Lifecycle edge cases.**
  - Host closes tab or crashes → match ends for everyone (acceptable for v0?) or host migration?
  - Guest leaves mid-run → their penguin is removed, becomes AI, or stays frozen? Can they rejoin the same run?
  - Mid-run joining allowed or lobby-only?
  - Pause: any pause in multiplayer? (Proposal: none; timeouts only in lobby.)
  - Host tab throttling: background tabs get timer/rAF throttling, which would slow the simulation for everyone; plan is a Web Worker for the host sim + "keep this tab visible" warning. OK?
- **N5. Persistence and meta.** Anything saved between sessions: unlocks, best times, settings, display name? Any leaderboard/seed sharing (would need a server or manual codes — probably out of scope)?

### Delivery & tooling

- **T1. Rendering stack.** Solid 2.0 owns menus/lobby/HUD. For the game field: 2D Canvas, PixiJS (WebGL 2D), or Three.js (3D, can do orthographic/isometric low-poly or pixelated render). Depends on G13.
- **T2. GitHub Pages on a private repo.** On GitHub Free, a Pages site built from a private repo is **publicly reachable** at its `github.io` URL even though source stays private. Acceptable? Custom domain or default `woyken.github.io/project-icicle-break`?
- **T3. CI gates.** Require green typecheck + lint + unit tests + build before merge to `main`? PR preview deployments are not natively supported on Pages — skip previews?
- **T4. Toolchain.** Vite + TypeScript + Vitest (+ Playwright for browser/e2e later?); npm or pnpm; Node LTS pin.
- **T5. Browser/device support.** Which browsers must work on day one (Chrome/Edge/Firefox/Safari desktop)? Mobile/touch in scope at all?

## 5. Research notes (for reference, not decisions)

### Trystero (current, v0.27+ API)
- Zero-backend WebRTC rooms: `joinRoom({appId, ...}, roomId)`; main package uses public **Nostr** relays by default (redundancy 5); interchangeable strategies: `@trystero-p2p/mqtt`, `/torrent`, `/ws-relay`, `/supabase`, `/firebase`.
- Features: `makeAction` (messages/RPC), `makeState`/`makeUserState` (synced state), `roles()` (verified host/admin permissions, self-certifying room ids `roomId~userId`), `password`, `maxUsers`, `room.ping(userId)`, `turnConfig`, `relayConfig`.
- STUN included (Google + Cloudflare); no TURN by default (~10–15% of networks need it).
- Testing gotcha: tabs in the same browser profile share the same `userId`; use a private window or `identity: 'none'`.
- `appId` must be unique to this game (e.g. `woyken/project-icicle-break`); generic ids risk colliding on public relays.
- Peers form a full mesh; with ≤6 players that is at most 15 connections, fine.

### PurrNet Cheetah (reference only)
- Deterministic fixed-tick match engine: every machine runs the same simulated code from exchanged inputs, with prediction and rollback; rendering/HUD/audio stay local. Three.js supported. Browser matches normally use PurrNet's relay/consensus service — one reason we are not using it directly.

## 6. Non-goals (provisional)

- No game server, database, or user accounts.
- No native/mobile apps.
