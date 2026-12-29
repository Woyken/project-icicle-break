# Project Icicle Break

A co-op browser game: up to six penguins search a procedural snowfield for hidden igloos,
huddle by campfires, throw snowballs at heat-stealing creatures, and try not to freeze. Built
with Solid 2 + PixiJS 8 and Vite+; hosted on GitHub Pages.

**Live (production):** https://woyken.github.io/project-icicle-break/ — currently the M0
scaffold on `main`; this branch (`t3/m2-cute-playable-game`) delivers M1 + M2 + M3 online
multiplayer.

Every pull request gets a preview at `https://woyken.github.io/project-icicle-break/pr-preview/pr-<number>/`
(also posted as a comment on the PR). Previews are removed automatically when the PR closes.

> **Status — M1 + M2 + M3 hostless online multiplayer complete on this branch:** a full run is
> playable solo, locally with up to 6 penguins on one device, or **online with up to 6 penguins
> across devices** — create a room, share its link/QR, and play together as equal peers over
> WebRTC (Trystero/Nostr signalling, no permanent host, temporary simulation leader with
> automatic takeover, full-state replication for failover + reload resume, 15 Hz binary
> snapshots, 20 Hz inputs, 120 ms interpolation). Includes 18 items, 4 weapons, 3 set bonuses,
> all enemies + Big Frost, freeze/thaw/carry/frostbite, weather/FX, and bundled chiptune music +
> 40 SFX.

## Screenshots

| Moonlit snowfield                                                                                      | Igloo interior & offers                                                                               |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| ![Glowing igloo on the blue-hour snowfield](docs/screenshots/field-igloo.png)                          | ![Igloo interior with three offers, chest and exit mat](docs/screenshots/igloo-interior.png)          |
| **Contextual item card**                                                                               | **Big Frost's Blizzard Roar**                                                                         |
| ![Ground-item card for Snowman's Coat](docs/screenshots/item-card.png)                                 | ![Big Frost roaring in the arena](docs/screenshots/boss-big-frost.png)                                |
| **Victory results**                                                                                    | **Phone landscape with touch controls**                                                               |
| ![Victory results screen](docs/screenshots/victory.png)                                                | ![Mobile landscape item card showing Pick up Use](docs/screenshots/mobile-touch.png)                  |
| **Peer lobby — link + QR + roster**                                                                    | **Joined peer lobby — equal party view**                                                              |
| ![Lobby with invite link, QR code, devices and Start run](docs/screenshots/multiplayer-host-lobby.png) | ![Joined lobby showing both peer devices and Start run](docs/screenshots/multiplayer-guest-lobby.png) |

## Play

### Solo or local co-op

1. Run `pnpm dev` (or open the live/PR-preview URL) and press **Play**.
2. In **Base Camp**, pick a control in the **Join in** slot to add a penguin (up to 6), then
   **Start run**.

### Online multiplayer (2–6 penguins across devices, peer-to-peer)

1. On the title screen enter your name and press **Create room**.
2. In **Base Camp** share the invite link, room code or **QR** — each other device opens the link
   (or enters the code) and presses **Join**. Every device is an equal peer: anyone can add
   local penguins, start a run, or bring the room back to Base Camp; the roster is capped at 6
   penguins total.
3. Press **Start run** to ready up (a ✓ badge appears on your device). Once at least half the
   **players/penguins** in the room are ready (rounded up: 1 of 2, 2 of 3, 3 of 6…; every local
   penguin counts and gets its own ✓, so 3 local + 3 remote players needs 3 checkmarks), a
   **5-second countdown** starts; if support drops below half, the countdown cancels. When it finishes, all devices
   enter the run. One peer temporarily drives the 30 Hz simulation while every peer keeps a
   full replicated copy; the others see the world through interpolated 15 Hz snapshots and steer
   their own penguins with the same controls.
4. Win or wipe: the results screen returns everyone to the same lobby for another run. There is
   no permanent host: if the peer running the simulation leaves or reloads, another peer takes
   over automatically, the run keeps going, and a reloaded page rejoins the same room and
   resumes its own penguins. Anyone opening the room link while a game is already running joins
   the lobby as a waiting peer and sees “Game in progress — waiting for it to end…”, then joins
   the next run; refreshing that page rejoins the wait automatically. A 7th penguin gets “Room
   is full (6 penguins)”.

### The run

1. Steer through the storm, let snowballs auto-aim, warm up at fires/shelters and find the igloo.
   The blizzard blows out from the hidden igloo, so walk **into the wind** (the storm eases as you
   get closer). Stand on its glowing entry ring together, then inside you arrive on the bottom
   entry mat: grab an offer, open the chest, and gather on the **top exit mat** to leave.
2. Survive three legs and topple **Big Frost** at the final wreck. Win or wipe, you return to
   the lobby for another run.

### Controls (single expanding Join slot)

Base Camp starts with **one `＋ Join in` slot** holding icon-only hints for the controls that
are currently available — WASD keys (`W E` / `A S D` with `E` highlighted), Arrows (`↑ ↵` /
`← ↓ →`), Gamepad and Touch. Joining only happens from the control you will actually use:
tapping/clicking a key inside the WASD or Arrows cluster, pressing a key on the keyboard,
pressing **any button** on a physical gamepad, or tapping the Touch control. The Gamepad icon
itself is a hint and does nothing when clicked. Seating a penguin adds a card to the party rail
with only a small control icon in its bottom-right corner and leaves a fresh Join slot at the
end; removing a penguin frees its control again.

- Touch-first devices hide the keyboard choices until a physical key is pressed; the Touch
  control is offered instead.
- Pressing `W`/`A`/`S`/`D`/`E` claims WASD, arrows/`Enter` claims Arrows, and any button on a
  free gamepad claims that pad.

| Seat      | Move                                   | Interact                                |
| --------- | -------------------------------------- | --------------------------------------- |
| `WASD`    | `W A S D`                              | `E` / `Space`                           |
| `Arrows`  | `↑ ← ↓ →`                              | `Enter` / `NumpadEnter` / `Right Shift` |
| `Gamepad` | Left stick / D-pad                     | South / `A`                             |
| `Touch`   | Virtual stick (landscape)              | `USE` button                            |
| Pause     | `Esc` or `P` (or the pause button)     |                                         |

A solo penguin also accepts both keyboard clusters and touch as a convenience fallback. Local
multi-penguin play shares one fitted camera; full dynamic split view remains a later pass.

## What's in M1–M3

### Online multiplayer (M3)

- **Trystero 0.27 P2P rooms:** `appId: woyken/project-icicle-break`, Nostr signalling,
  `maxUsers: 6`, open-to-link rooms, plain room ids, no game server, no permanent host role and
  no `roles` plugin — every device joins as an equal peer.
- **Lobby & invites:** room link (`?room=<id>`), copy button, QR code (rendered with `qrcode`),
  one flat shared list of separate players (no device/party grouping), editable local penguins,
  read-only remote penguins, connection/signalling status, Start run/Ready toggle with ✓ badges
  on every penguin/player,
  half-the-players ready threshold and a synced 5-second start countdown (cancels if readiness
  drops below half). Joining or refreshing while a run is active waits in the lobby with a
  “Game in progress” status until the run returns everyone to Base Camp.
- **Leaderless sync:** one peer is elected as a temporary simulation leader per run (epoch 1),
  runs the 30 Hz sim, broadcasts compact binary snapshots at 15 Hz with 120 ms interpolation
  (≤ 50 ms extrapolation), event ids so SFX/FX play once, and structural updates on phase/leg/
  layout changes. All peers receive the full authoritative RunState every ~350 ms for failover;
  when the leader drops, the remaining peers deterministically promote one of themselves with
  the next epoch and continue from the replicated state. Followers send binary inputs at 20 Hz
  (plus on change) to the current leader.
- **Live party management:** add/remove/rename local penguins while waiting in the lobby syncs
  live to every device; 6-penguin total cap; 7th joiner rejected with “Room is full (6 penguins)”;
  joining mid-run is allowed as a waiting lobby peer (not added to the current run) and joins
  the next run when the active game ends.
- **Reload & resume:** the active room, stable per-tab client id, party and latest replicated
  run are saved in sessionStorage; reloading a page rejoins the same room, resumes the run if
  it is still active, and reclaims that device's penguins via its resume token, whether it was
  the creator, the leader or a follower. If a peer leaves mid-run, its penguins are marked
  disconnected (enemies ignore them; run ends only if nobody can act). Any peer can send the
  room back to lobby from results (same room, new run) or start another run.
- **Still pending from the wider M3 wishlist:** dynamic split view (local multi-penguin still
  uses one fitted camera) and full gamepad-only lobby navigation.

- **Full run loop:** seeded procedural legs (~30 s treks), 3 legs + boss, collapse transitions,
  igloo interiors entered from the bottom mat and exited through the top mat (smooth zoom-over
  transition), 3 personal offers, a chest, 10 s majority exit countdown (stops and resets when
  the majority breaks), results screen, lobby return.
- **Readable wind compass:** snow, gust streaks, penguin scarf ribbons and breath all stream
  from the igloo toward you; walking into the wind visibly calms the storm and lights a warm
  glow, walking away intensifies it; a short arrow tutorial at each leg start shows the initial
  bearing upwind.
- **Heat is the only health:** exact drain formula (leg step × ramp × distance factor ×
  optional Blizzard Roar), fires +8/s and shelters +5/s, cold shown only on the penguin model
  through six gradual tiers (calm → chilly → shiver → cold → freezing → critical, with tint,
  frost crust, breath puffs, shiver and foot ice building smoothly) → downed / ice block. No
  cold bars, no inventory HUD and no screen-edge frost.
- **18 items, 4 weapons, 3 sets:** every item from the catalog; Hot Skillet, Frostbite Gauntlet,
  Frozen Fish (boomerang) and Slush Slinger; Toasty, Deep Freeze and Blizzard Volley. Gear is
  visible only as overlays on the penguin.
- **Enemies:** Snow Fleas, Heat Thieves (steal heat, flee, drop Heat Motes when killed while
  carrying stolen heat), Snowmen / Ice Shamans (frostballs), and boss **Colossus “Big Frost”**
  with charge + line telegraph, ground-slam ring, summons, and 66%/33% Blizzard Roars.
- **Freeze rules:** first zero heat → downed (thaw 1.5 s by a nearby teammate); second zero →
  frozen solid (carry at 60% speed); immobilised penguins faint at igloo entry and carry
  Frostbite (75 max heat) into the next leg; carried penguins arrive normally.
- **Juice & UI:** cute Fable-style pixel art (114 sprites at one 1× texel density: 32×32
  penguins + equip layers, 32×32 item icons, 1px ink, banded shading), Blue-hour aurora night snowfield, campfire
  pools, embers/smoke, snow + wind + storm darkening, aurora ribbons, boss telegraphs, collapse
  wind, hit/pickup/thaw FX, off-screen downed/frozen indicators, contextual item card,
  countdown/roar banners, boss HP bar, pause and mute.
- **Audio:** 5 bundled tracks (explore ~40 s, igloo ~24 s, boss ~32 s, victory/wipe jingles)
  and 40 SFX, synthesized offline as chiptune AAC/WAV (1.37 MB total), played through Web
  Audio with unlock-on-gesture, crossfades and mute.
- **Local co-op & touch:** up to 6 local penguins on one device join through a single expanding
  Join slot with icon-only control choices (WASD / Arrows keycap groups, Gamepad, Touch); joined
  penguins appear as party-rail cards with just a small control icon in the corner. Touch-first
  devices hide keyboard choices until a physical key is pressed and show the Touch control
  instead. Local penguins share one fitted camera; touch devices get a virtual stick + USE
  button in landscape, and the same online room UI works on phones (guest touch play + QR invite).

### Art & audio previews

- Art contact sheets: [`penguins_contact.png`](tools/art/preview/penguins_contact.png),
  [`items_contact.png`](tools/art/preview/items_contact.png),
  [`enemies_contact.png`](tools/art/preview/enemies_contact.png),
  [`world_contact.png`](tools/art/preview/world_contact.png)
- Review notes: [`docs/reviews/sim-audit.md`](docs/reviews/sim-audit.md)
- All sprites/audio are generated by reproducible scripts in `tools/art/` (Python + Pillow) and
  `tools/audio/` (Python + numpy → ffmpeg); no third-party art or audio is bundled.
- **Fable art style:** the whole sprite set (penguins/frames, 18 gear overlays, 18 item icons,
  enemies/boss/projectiles, tiles, world props, interior pieces) is authored at native 1× pixel
  density in `tools/art/fable/` — one 1px `#141937` ink outline, flat banded shading from the
  top-left, no anti-aliased edges, no baked gradients/blur; runtime light/shadow helper textures
  are hard-stepped nearest-neighbour pixel rings too. Rebuild with the four `tools/art/*.py`
  scripts above; the old high-density generator code was replaced, not mixed in.

## Documents

- [`docs/requirements.md`](docs/requirements.md) — frozen requirements (D1–D29, catalog, enemy roster).
- [`docs/spec.md`](docs/spec.md) — implementation spec: numbers, rules, protocol, milestones.
- [`docs/impl-contracts.md`](docs/impl-contracts.md) — module contracts used while building M1/M2.
- [`docs/mp-contract.md`](docs/mp-contract.md) — M3 hostless peer-to-peer networking contract
  (`PeerNet` rooms, replication/failover, reload resume and multiplayer test plan).

## Development

Requires **Node 26** and **pnpm 12** (Vite+ `vp` is installed as a project dev dependency;
`pnpm exec vp …` works everywhere, and a global `vp` picks up the project toolchain).

```sh
pnpm install
pnpm dev              # Vite dev server
pnpm run check        # Vite+: format check, lint, type-check (vp check)
pnpm run test         # unit tests (vp test run)
pnpm run build        # production build to dist/ (vp build)
pnpm run e2e          # Playwright E2E against the built preview
python tools/art/penguins.py   # regenerate penguin + gear sprites
python tools/art/items.py      # regenerate 18 item icons
python tools/art/enemies.py    # regenerate enemies, boss, projectiles, motes
python tools/art/world.py      # regenerate world props, tiles, interior pieces
python tools/audio/generate.py # regenerate music + SFX
```

### Stack

- **Toolchain:** Vite+ (`vite-plus` 1.12: Vite 8 + Rolldown, Vitest 5, Oxlint, Oxfmt)
- **UI:** Solid 2 (`solid-js`, `@solidjs/web`, `@solidjs/vite-plugin`)
- **Renderer:** PixiJS 8 (2D isometric pixel sprites, pooled tiles/particles, WebGL with Canvas fallback)
- **Simulation:** in-house pure TypeScript; 30 Hz fixed step, seeded per-leg RNG
- **Networking:** Trystero 0.27 (Nostr signalling + WebRTC data channels), hostless peer-to-peer
  mesh with temporary simulation leader + automatic failover, replicated full state, binary
  snapshots/inputs, up to 6 penguins across devices; `qrcode` for invite QRs

### Layout

```
src/
  app/        Solid shell: Landing (local + Create/Join room), Lobby (link/QR + device roster),
              GameScreen, HUD, item card, results, system modals, touch controls
  state/      session loop (fixed 30 Hz accumulator; local + leader/follower modes), netState,
              HUD view models, debug hooks, app state
  net/        Trystero rooms, binary snapshot/input codec, protocol helpers, hostless peer session
  input/      keyboard / gamepad mapping + DOM input manager
  render/     PixiStage (layers, camera, weather, aurora, FX, telegraphs, transitions, indicators)
  audio/      Web Audio engine + manifests/tests
  sim/        pure TS simulation: items, leg/room generation, createRun, step, phases, systems/*
  styles/     Blue-hour aurora design tokens and pixel-art UI CSS
public/
  sprites/    114 generated PNG sprites (penguins + gear overlays, items, enemies, boss, world, room)
  audio/      5 music .m4a + 40 SFX .wav
tools/
  art/        deterministic Pillow sprite generators + contact-sheet previews
  audio/      deterministic chiptune/SFX synthesizer and reports
e2e/          Playwright E2E suite (desktop + mobile-landscape + multi-context online tests
              against an in-process local Nostr relay)
docs/         requirements, spec, implementation + multiplayer contracts, reviews, screenshots
```

### Testing & CI/CD

- **522 unit/component tests across 26 files** cover heat math, thaw/carry/frostbite, all 18
  items and set bonuses, weapons + pierce + Flurry, enemy/boss AI, offers/chests/swap, exit
  timer, spawning, leg/room generation, audio mapping/payload budget, HUD models, input mapping,
  camera/boss/weather/transition math, the binary multiplayer codec + hostless peer session
  logic (fake-room integration tests: admission, failover, reload resume), plus a legitimate
  no-cheat `step()` full-run bot to victory and full SFX event coverage.
- **Playwright E2E** runs on Chromium desktop and mobile-landscape: landing/lobby/game flows,
  real keyboard movement, pause/mute, item card, chest/swap, majority countdown reset, full run
  to victory and wipe via debug hooks, touch controls (including quick-tap latch), boss intro
  framing and portrait guard. Multiplayer specs use two/three isolated browser contexts plus an
  in-process local Nostr relay: room creation with link/QR, peer join, live roster sync, peer
  input → leader state, online run through igloos/legs/boss to Victory, any-peer return to
  lobby, second run, 6-penguin cap / room-full rejection, room survival when the creator
  leaves, full page reload rejoining the room and resuming an active run across leader
  handover, and debug finish-result mirroring.
- `.github/workflows/ci.yml` — on PRs and `main`: `vp check`, `vp test run`, `vp build`,
  Playwright (desktop + mobile-landscape).
- `.github/workflows/pages.yml` — on push to `main`: gates + deploy `dist/` to the root of
  `gh-pages` (keeps `pr-preview/`).
- `.github/workflows/pr-preview.yml` — same-repo PRs: build and publish to
  `gh-pages:pr-preview/pr-<N>/`, comment the URL, remove it when the PR closes.

The build uses a relative base (`base: "./"`), so the same output works at the Pages root,
under a PR preview subpath, and locally.
