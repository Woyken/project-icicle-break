# Project Icicle Break

A co-op browser game: up to six penguins search a procedural snowfield for hidden igloos,
huddle by campfires, throw snowballs at heat-stealing creatures, and try not to freeze. Built
with Solid 2 + PixiJS 8 and Vite+; hosted on GitHub Pages.

**Live (production):** https://woyken.github.io/project-icicle-break/ — currently the M0
scaffold on `main`; this branch (`t3/m2-cute-playable-game`) delivers M1 + M2 + M3 online
multiplayer.

Every pull request gets a preview at `https://woyken.github.io/project-icicle-break/pr-preview/pr-<number>/`
(also posted as a comment on the PR). Previews are removed automatically when the PR closes.

> **Status — M1 + M2 + M3 online multiplayer complete on this branch:** a full run is playable
> solo, locally with up to 6 penguins on one device, or **online with up to 6 penguins across
> devices** — create a room, share its link/QR, and play together over WebRTC (Trystero/Nostr
> signalling, host-authoritative 30 Hz sim, 15 Hz binary snapshots, 20 Hz inputs, 120 ms
> interpolation). Includes 18 items, 4 weapons, 3 set bonuses, all enemies + Big Frost,
> freeze/thaw/carry/frostbite, weather/FX, and bundled chiptune music + 40 SFX.

## Screenshots

| Moonlit snowfield                                                                                           | Igloo interior & offers                                                                                        |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| ![Glowing igloo on the blue-hour snowfield](docs/screenshots/field-igloo.png)                               | ![Igloo interior with three offers, chest and exit mat](docs/screenshots/igloo-interior.png)                   |
| **Contextual item card**                                                                                    | **Big Frost's Blizzard Roar**                                                                                  |
| ![Ground-item card for Snowman's Coat](docs/screenshots/item-card.png)                                      | ![Big Frost roaring in the arena](docs/screenshots/boss-big-frost.png)                                         |
| **Victory results**                                                                                         | **Phone landscape with touch controls**                                                                        |
| ![Victory results screen](docs/screenshots/victory.png)                                                     | ![Mobile landscape item card showing Pick up Use](docs/screenshots/mobile-touch.png)                           |
| **Online host lobby — link + QR + roster**                                                                  | **Guest lobby — joined and waiting for host**                                                                  |
| ![Host lobby with invite link, QR code, devices and Start run](docs/screenshots/multiplayer-host-lobby.png) | ![Guest lobby showing host and guest penguins, waiting for host](docs/screenshots/multiplayer-guest-lobby.png) |

## Play

### Solo or local co-op

1. Run `pnpm dev` (or open the live/PR-preview URL) and press **Play**.
2. Optionally add local penguins in **Base Camp** (up to 6), then **Start run**.

### Online multiplayer (2–6 penguins across devices)

1. On the title screen enter your name and press **Create room**.
2. In **Base Camp** share the invite link, room code or **QR** — each other device opens the link
   (or enters the code) and presses **Join**. Guests can add local penguins too; the roster is
   capped at 6 penguins total.
3. The host presses **Start run**. The host runs the authoritative simulation; guests see the
   world through interpolated 15 Hz snapshots and steer their own penguins with the same
   controls.
4. Win or wipe: the results screen returns everyone to the same lobby for another run. If the
   host leaves, guests see “Host left the game”; a 7th penguin gets “Room is full (6 penguins)”.
   A disconnected guest can rejoin before the interior exit to resume their penguin.

### The run

1. Steer through the storm, let snowballs auto-aim, warm up at fires/shelters and find the igloo.
   The blizzard blows out from the hidden igloo, so walk **into the wind** (the storm eases as you
   get closer). Stand on its glowing entry ring together, then inside you arrive on the bottom
   entry mat: grab an offer, open the chest, and gather on the **top exit mat** to leave.
2. Survive three legs and topple **Big Frost** at the final wreck. Win or wipe, you return to
   the lobby for another run.

### Controls

| Player      | Move                                       | Interact                                |
| ----------- | ------------------------------------------ | --------------------------------------- |
| P1          | `WASD` (solo also arrow keys)              | `E` / `Space` (solo also `Enter`)       |
| P2 (local)  | Arrow keys                                 | `Enter` / `NumpadEnter` / `Right Shift` |
| P3+ (local) | Gamepad left stick / D-pad                 | Gamepad South / A                       |
| Pause       | `Esc` or `P` (or the pause button)         |                                         |
| Touch       | Virtual stick + Use button (single player) |                                         |

One keyboard player is supported by spec; P2's arrow-key fallback exists so local thaw, carry
and frostbite mechanics are playable on one machine. Local multi-penguin play shares one fitted
camera; full dynamic split view remains a later pass.

## What's in M1–M3

### Online multiplayer (M3)

- **Trystero 0.27 P2P rooms:** `appId: woyken/project-icicle-break`, Nostr signalling, verified
  host via the `roles` plugin, `maxUsers: 6`, open-to-link rooms, no game server.
- **Lobby & invites:** room link (`?room=<id>`), copy button, QR code (rendered with `qrcode`),
  device-grouped roster (host + guests), editable local penguins, read-only remote penguins,
  connection/signalling status, host-only Start run, guest “Waiting for host”.
- **Host-authoritative sync:** host runs the 30 Hz sim; guests send binary inputs at 20 Hz
  (plus on change) and receive compact binary snapshots at 15 Hz with 120 ms interpolation
  (≤ 50 ms extrapolation), event ids so SFX/FX play once, and JSON structural sync on phase/leg/
  layout changes. Guest view feeds the same renderer, HUD, audio and results overlay.
- **Live party management:** add/remove/rename local penguins while waiting in the lobby syncs
  live to every device; 6-penguin total cap; 7th joiner rejected with “Room is full (6 penguins)”;
  joining mid-run rejected with “Run in progress”.
- **Resilience:** guest disconnect marks their penguins disconnected (enemies ignore them; run
  ends if nobody can act); rejoining the same room before the interior exit restores control via
  a stored resume token; unrejoined seats are freed at the interior exit. Host leaving shows
  “Host left the game” and returns guests to the title. Any player can send the room back to
  lobby from results (same room, new run).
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
- **Local co-op & touch:** 2–6 local penguins on one device (P2 keyboard fallback, P3+ gamepads)
  share one fitted camera; touch devices get a virtual stick + Use button in landscape, and the
  same online room UI works on phones (guest touch play + QR invite).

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
- [`docs/mp-contract.md`](docs/mp-contract.md) — M3 networking protocol, host/guest session
  contracts and multiplayer test plan.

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
- **Simulation:** in-house pure TypeScript, host-authoritative; 30 Hz fixed step, seeded per-leg RNG
- **Networking:** Trystero 0.27 (Nostr signalling + WebRTC data channels), host-authoritative,
  binary snapshots/inputs, up to 6 penguins across devices; `qrcode` for invite QRs

### Layout

```
src/
  app/        Solid shell: Landing (local + Create/Join room), Lobby (link/QR + device roster),
              GameScreen, HUD, item card, results, system modals, touch controls
  state/      session loop (fixed 30 Hz accumulator; host + interpolated guest modes), netState,
              HUD view models, debug hooks, app state
  net/        Trystero rooms, binary snapshot/input codec, protocol helpers, host/guest sessions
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

- **530 unit/component tests across 26 files** cover heat math, thaw/carry/frostbite, all 18
  items and set bonuses, weapons + pierce + Flurry, enemy/boss AI, offers/chests/swap, exit
  timer, spawning, leg/room generation, audio mapping/payload budget, HUD models, input mapping,
  camera/boss/weather/transition math, the binary multiplayer codec + host/guest session logic
  (fake-room integration tests), plus a legitimate no-cheat `step()` full-run bot to victory and
  full SFX event coverage.
- **Playwright E2E** runs on Chromium desktop and mobile-landscape: landing/lobby/game flows,
  real keyboard movement, pause/mute, item card, chest/swap, majority countdown reset, full run
  to victory and wipe via debug hooks, touch controls (including quick-tap latch), boss intro
  framing and portrait guard. Multiplayer specs use two/three isolated browser contexts plus an
  in-process local Nostr relay: host room creation with link/QR, guest join, live roster sync,
  guest input → host state, online run through igloos/legs/boss to Victory, guest-requested
  return to lobby, second run, 6-penguin cap / room-full rejection, host-left modal, and debug
  finish-result mirroring. **42 passing tests** locally (30 project-inapplicable skips); **37
  active tests** in the CI-mode software run, all green. Production builds use Trystero's
  default public Nostr relays for signalling (no game server); some browser relay connection
  warnings can appear if an individual public relay is down, while others carry the room.
- `.github/workflows/ci.yml` — on PRs and `main`: `vp check`, `vp test run`, `vp build`,
  Playwright (desktop + mobile-landscape).
- `.github/workflows/pages.yml` — on push to `main`: gates + deploy `dist/` to the root of
  `gh-pages` (keeps `pr-preview/`).
- `.github/workflows/pr-preview.yml` — same-repo PRs: build and publish to
  `gh-pages:pr-preview/pr-<N>/`, comment the URL, remove it when the PR closes.

The build uses a relative base (`base: "./"`), so the same output works at the Pages root,
under a PR preview subpath, and locally.
