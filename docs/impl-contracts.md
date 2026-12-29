# M1/M2 implementation contracts (working notes for agents)

Source of truth for rules/numbers: `docs/spec.md`, `docs/requirements.md`, and the
foundation files `src/sim/{constants,types,items,rng,math,events}.ts`.

**Do not change files outside your assigned ownership.** If a contract needs to
change, report it to the orchestrator instead of editing shared files.

## Simulation modules

All systems mutate `RunState` in place, append events via `emitEvent(state, events, type, x, y, a?, b?)`
from `src/sim/events.ts`, and import nothing outside `src/sim/`. `step()` is the only
orchestrator and returns the events emitted during that tick.

### `src/sim/legGen.ts` + `src/sim/roomGen.ts` (generator)

```ts
// legGen.ts
export function iglooDoorPosition(igloo: Vec2, start: Vec2): Vec2;
export function generateFieldLeg(seed: number, leg: number, start: Vec2, rng?: Rng): LegLayout;
// Uses rng = createRng(hashSeed(seed, leg)) when omitted. Callers may pass a fresh rng and
// keep using it after generation for deterministic simulation randomness.
export function generateBossFires(center: Vec2, awayFrom: Vec2): Vec2[];

// roomGen.ts
export function createInterior(penguinIds: number[], rng?: Rng): InteriorState;
export function matPosition(index: number, partySize: number): Vec2;
export function isInExitZone(interior: InteriorState, x: number, y: number): boolean;
export function generateOffers(equipment: Equipment, rng: Rng): ItemId[];
export function rollChestItems(rng: Rng): [ItemId, ItemId];
export function spawnIntervalFor(legTime: number): number; // max(0.6, 2.2 - 0.025*t)
```

- `generateFieldLeg`: S→G distance 78 × U(0.9, 1.1), uniform angle; door = G + 2.6 tiles
  toward S; campfires 2–4 along S→G with the spec constraints; shelters 1–2; obstacles
  28–40; decorations 150–250; one chest spot in a shelter with 60% chance. Make layout
  robust for every seed (retry loops/fallbacks). Check every constraint in tests over many seeds.
- `createInterior`: mats in a row around the centre, `y = 5.8`, spacing `1.9` (single at
  x = 8); each penguin's 3 offer spots are `x-0.6, x, x+0.6` at `mat.y + 1.2`;
  exit rect is `ROOM_EXIT`; `exitTimer = 10`, `exitRunning = false`, `exitTickSound = -1`.
- `generateOffers`: 3 distinct items; at least one for an empty slot (when any empty slot
  exists); each later offer uses the empty-slot pool with probability 0.75 when it has an
  unused item, else the filled-slot pool (fall back to the other pool if exhausted).
- `rollChestItems`: 2 distinct random items from the 18-item pool.

### `src/sim/systems/movement.ts` (penguins)

```ts
export function updateMovement(state: RunState, dt: number): void;
```

- Penguins only (enemies/boss handled elsewhere). Uses `p.interactPressed` untouched.
- Ground direction from `screenInputToGround(input.moveX, input.moveY)`; speed from
  `getMoveSpeed(computeStats(p.equipped), p.state === "carrying")`; add decaying knockback
  (`KNOCKBACK_HALF_LIFE`); integrate; collide with obstacles, igloo dome in field, room walls
  in interior, arena clamp 11.5 in boss. Circular collision + slide. No bounds in field.
- Interior: clamp to `[PENGUIN_RADIUS, width - PENGUIN_RADIUS] × [PENGUIN_RADIUS, height - PENGUIN_RADIUS]`.
- Carried penguin (carriedBy != null) copies its carrier's position after movement.
- Only `normal`/`carrying` penguins move; update facing from movement input when not zero.

### `src/sim/systems/heat.ts` (penguins)

```ts
export function updateHeat(state: RunState, dt: number, events: SimEvent[]): void;
export function damagePenguin(
  state: RunState,
  penguin: Penguin,
  amount: number,
  events: SimEvent[],
): void;
```

- Drain formula exactly per spec §5.1 (field: leg step from `LEG_STEP[leg]`; boss: `BOSS_LEG_STEP`,
  F = 1, roar ×2 while `boss.state === "roar"`). F(D) from distance to `layout.igloo` and
  `layout.iglooDist`. Fire regen (8 × regenMult) beats shelter regen (5 × regenMult) when
  both; regen replaces drain. Boss fires from `state.bossFires`, shelters only in field.
  Skip non-active penguins (downed/frozen/disconnected). Clamp heat.
- `damagePenguin`: subtract heat, clamp at 0; when heat reaches 0: first time this leg
  (`!thawUsed`) → `downed`, else → `frozenSolid`; drop carried penguin (state/links/position
  at free adjacent spot); emit `downed` or `frozen` plus `freeze_warning`; set `thawUsed = true`.
  A downed/frozen penguin with `heat = 0` must not take damage again.
- Thaw in `updateHeat` (field/boss): for each downed penguin, if at least one `normal`
  penguin (not carrying) is within 1.2 tiles, `thawProgress += dt` (never stacks), else reset
  to 0; at 1.5 s → `normal`, `heat = 0.3 * maxHeat`, `thawUsed = true`, emit `thaw`.
- `updateHeat` does nothing in `igloo_interior`/`collapse`/`results`.

### `src/sim/systems/items.ts` (interactions, motes)

```ts
export function updateInteractions(state: RunState, events: SimEvent[]): void;
export function updateMotes(state: RunState, dt: number, events: SimEvent[]): void;
```

- `updateInteractions` uses each penguin's `interactPressed` edge flag (already computed by
  `step`). Priority for a `normal` penguin press: pick up adjacent un-carried `frozenSolid`
  penguin (range 1.0, state → carrying, emit `carry`), open nearest closed chest (range 1.0,
  spawn 2 distinct chest items at the chest spot with `kind: "chest"`, same `groupId`,
  `chestId`, emit `chest_open`), pick nearest eligible ground item (range 0.9; offers only
  for their `ownerId`). Equip it; if the slot was filled drop the old item at the penguin's
  feet as `kind: "dropped"` and emit `swap`, else emit `pickup`. Picking an offer removes all
  offers with that `ownerId`; picking a chest item removes all items with that `groupId`;
  dropped item just removes itself. Carrying penguins who press drop the carried penguin at
  an adjacent free spot (range/collisions: keep inside room/arena, outside obstacles), state
  → normal, emit `drop`.
- `updateMotes`: decay `ttl`; active penguin within 0.8 picks up (+10 heat capped at maxHeat),
  remove, emit `heat_mote`. Expired motes are removed silently.

### `src/sim/systems/combat.ts` (attacks, projectiles, death drops)

```ts
export function updateCombat(
  state: RunState,
  dt: number,
  events: SimEvent[],
): { bossKilled: boolean };
```

- Cooldowns, auto-aim nearest target within range, facing, attack animation fields.
- Basic attack via `getBasicAttack(computeStats(p.equipped))`; icicle via `getIcicleAttack`.
  Blizzard Volley: every 5th basic attack (per penguin `attackCount`) fires two extra copies
  rotated ±15°, no extra cast sound.
- Cast events at the penguin: snowball `throw`, gauntlet `shard_cast`, fish `fish_throw`,
  slinger `slush_cast`, skillet `skillet_swing`, icicle `icicle_cast` (`a` = base angle radians).
- Melee: 180° arc, hits all (boss included), edge-range check; emits `skillet_swing` once and
  `skillet_hit` per victim (+ `enemy_hit`).
- Projectiles: move, range/TTL despawn, hit detection, pierce, per-pass fish hit list, fish
  return at 13 tiles/s to the owner (range 7 out at 11), frostballs hit active penguins
  (−10 heat, knockback 6, `frostball_hit`). Projectile hit emits the specific hit event
  (`snowball_hit` for snowball/slush, `icicle_hit` for icicle/shard, `fish_hit` for fish) +
  `enemy_hit`. Apply chill from the owner's current stats (boss factor × 0.5, max-refresh).
  Boss takes damage only when not `intro`/`dead`.
- Enemy death: remove from `state.enemies`, `state.kills++`, emit `flea_die` / `thief_die` /
  `shaman_die` at its position; if thief died while `stealing`, spawn a `HeatMote`
  (`ttl = MOTE_TTL`) at its position. Boss death: `boss.hp = 0`, `boss.state = "dead"`,
  `state.kills++`, emit `boss_die`, return `{ bossKilled: true }` (only once).
- Projectiles are spawned at penguin position. No obstacle collision for projectiles.

### `src/sim/systems/enemies.ts` (flea, thief, shaman) + `src/sim/systems/spawning.ts`

```ts
export function updateEnemies(state: RunState, dt: number, events: SimEvent[]): void;
export function updateSpawning(state: RunState, dt: number, events: SimEvent[]): void;
export function spawnIntervalFor(legTime: number): number;
```

- `updateEnemies` runs in field and boss (boss adds have `isAdd: true`). Full AI per spec
  §5.5: nearest active target, chill movement/cadence factor, knockback decay, obstacle +
  campfire avoidance (never enter fire radius: keep center distance ≥ FIRE_RADIUS + ENEMY_RADIUS),
  igloo dome collision in field, arena clamp 11.5 in boss, soft separation, far-despawn only
  in field for non-adds (>45 tiles from every penguin for 3 s). Flea contact 0.8 s cooldown
  (−6 heat, knockback 5); thief latch 2 s cooldown (−15 heat, knockback 4, `thief_steal`,
  flee 2.5 s, `stealing` true until flee ends; chilled while fleeing); shaman holds 6–8 tiles,
  cast timer 2.5 s, `telegraph` during last 0.5 s, fires frostball projectile
  (`kind: "frostball"`, team enemy, speed 8, TTL 2.5, range 20, dmg 10, knockback 6,
  radius 0.35) and emits `shaman_cast` at the shaman. Chilled cadence: advance attack/cast
  timers by `dt * (1 - chillFactor)`; flee timer by dt. Use `damagePenguin` for heat damage.
- `updateSpawning` only in field: per active penguin spawn timer, interval
  `max(0.6, 2.2 - 0.025 * t_leg)`, one enemy per event on ring 18 at random angle, retry
  up to 8 angles rejecting inside obstacle (radius + 0.5), campfire radius, or within 3 of
  the igloo; skip after 8. Type weights table §5.6. Hysteresis: `spawnBlocked` set at ≥300
  live field enemies, cleared below 270; while blocked, skip events. New enemy `attackTimer`
  0; `isAdd: false`; `farTimer: 0`; `spawnTimer` resets on every event regardless.

### `src/sim/systems/boss.ts`

```ts
export function createBoss(center: Vec2, rng: Rng): Boss;
export function updateBoss(state: RunState, dt: number, events: SimEvent[]): void;
```

- Boss AI per spec §5.5 / constants. Intro 1.5 s invulnerable; idle chase at 1.8 (fire
  avoidance, clamp 11). `nextActionTimer` counts down in idle; on expiry pick charge/slam
  (50/50 via state.rng). Charge telegraph 1.0 s locks `actionDir` toward target; on start of
  dash emit `boss_charge`; dash up to 8 tiles at 11 (chilled), clamp arena, first contact per
  penguin per charge (−20 heat, knockback 14 along dash dir, track `chargeHitIds`). Slam
  telegraph 0.9 s → hits active penguins within 3.5 (−12, knockback 9), emit `boss_slam`,
  recover 0.35 s. Reset `nextActionTimer = randomRange(rng, 6, 8)` after each action. Summon
  timer every 15 s: emit `boss_summon` and add 3 fleas + 1 thief inside arena, 4–9 tiles from
  boss, avoiding campfires, `isAdd: true`. Roars: when hp/maxHp crosses ≤0.66 / ≤0.33 once
  each, set state `"roar"` for 5 s, emit `boss_roar` + `storm_surge`, max with any active
  roar, pause actions; remaining roar time is `state.stateTimer` while `state.state === "roar"`.
  Boss chill: factor/duration applied by combat, timer ticks here, factor resets to 0 at expiry.
  Never act when state is `dead`; `updateBoss` does not finish the run.

### `src/sim/phases.ts`, `src/sim/step.ts`, `src/sim/createRun.ts` (core)

```ts
// createRun.ts
export interface CreateRunPlayer {
  name?: string;
  colorIndex?: number;
}
export interface CreateRunOptions {
  seed?: number;
  players?: CreateRunPlayer[];
}
export function createRun(options?: CreateRunOptions): RunState;
export function hasActivePenguin(state: RunState): boolean;

// phases.ts
export function checkIglooEntry(state: RunState): boolean;
export function enterIgloo(state: RunState, events: SimEvent[]): void;
export function updateInteriorExit(state: RunState, dt: number, events: SimEvent[]): void;
export function startCollapse(state: RunState, next: CollapseNext, events: SimEvent[]): void;
export function updateCollapse(state: RunState, dt: number, events: SimEvent[]): void;
export function beginBoss(state: RunState, events: SimEvent[]): void;
export function finishRun(state: RunState, victory: boolean, events: SimEvent[]): void;

// step.ts
export function step(state: RunState, inputs: Record<number, PlayerInput>, dt?: number): SimEvent[];
```

- `createRun`: seed defaults to `randomSeed()`, players default `[{ name: "Pip", colorIndex: 0 }]`
  (max 6); penguin ids 1..n, `nextId = n + 1`, `nextEventId = 1`; leg 1 rng =
  `createRng(hashSeed(seed, 1))` used for `generateFieldLeg` and then stored in `state.rng`;
  `spawnTimer = spawnIntervalFor(0)`; initial heat = maxHeat = 100, all equipment null.
- `step`: if phase results → return `[]` without advancing time. Increment tick/time, compute
  interact edge flags from `inputs` (missing input = neutral), then run systems in the order
  documented in the header comment you write. Field: legTime += dt; movement, interactions,
  heat, motes, combat, enemies, spawning, igloo-entry check / wipe. Interior: movement,
  interactions, interior exit. Collapse: timer. Boss: legTime += dt; movement, interactions,
  heat, motes, combat (if `bossKilled` → `finishRun(true)` immediately and return), boss,
  enemies, wipe. End of field/boss: zero active penguins → `finishRun(false)`.
- `finishRun`: set phase results, result `{ victory, runTime: time, igloosReached, kills }`,
  emit `victory` or `wipe`; idempotent (ignore if already results).
- `enterIgloo`: active penguins arrive normal, frostbite cleared, maxHeat 100, heat 100;
  non-active faint: normal, frostbite true, maxHeat 75, heat 75; everyone `thawUsed=false`,
  no carry links, `igloosReached++`, placement on `interior.mats[id]`, create interior state
  - offers (`generateOffers`), interior chest at `ROOM_CHEST`/`ROOM_CHEST_SPAWN`, clear field
    entities, phase `igloo_interior`.
- Exit: all in zone → emit `exit_fire`, `startCollapse(next)`. Else strict majority in zone:
  start/run countdown from 10; emit `exit_timer` (a = displayed second) when the ceil changes
  (10, 9 … 1); majority break → stop + reset to 10 (`exitTickSound = -1`); at 0 emit
  `exit_fire` and collapse. `next = leg >= 3 ? "boss" : "field"`.
- `startCollapse`: phase collapse, timer 2.2, push current igloo to `wrecks`, emit `collapse`
  at the igloo; clear interior/ground items/chests/enemies/projectiles/motes. In boss, wrecks
  includes the arena centre.
- `updateCollapse`: when timer expires, next field leg starts at previous igloo (fresh rng
  `hashSeed(seed, leg)`, `generateFieldLeg`, placement around start, heat = maxHeat, state
  normal, frostbite preserved, thawUsed false, cooldowns/knockback 0, clear entities,
  legTime 0, `spawnBlocked=false`); for boss call `beginBoss`.
- `beginBoss`: phase boss, leg 3, legTime 0, clear field entities/interior/projectiles/motes/
  chests; fresh rng `hashSeed(seed, 4)`; `bossFires = generateBossFires(center, oldDoor)` where
  center = leg-3 igloo; `boss = createBoss(center, rng)`; place penguins on a small arc near
  the old door side (radius ~5 from centre, inside clamp 11.5, not on fires), heat = maxHeat,
  normal, frostbite preserved, thawUsed false, cooldowns/knockback 0.
- Boss phase interactions are allowed (carry/drop frozen penguins); no chests/offers exist.

## Art assets (owned by art agents; manifest is `src/render/assetManifest.ts`)

- Every file in `SPRITE_SPECS` must exist under `public/sprites/` with the exact PNG dimensions
  (RGBA) and be authored around the manifest anchor. Pixel art is native-resolution (no
  smoothing, crisp readable silhouettes, chunky 2–4 px clusters). Palette: Blue-hour aurora
  (`src/styles/tokens.css`): night indigo `#0d1330/#18224f`, snow `#c7d6f5/#eaf3ff`, ice
  `#7fd8ff`, aurora teal `#4be0c0`, violet `#9b6bff`, pink `#ff7ad9`, fire `#ffb347/#ff7a2f`,
  warm glow `#ffe08a`, ink `#060a1c`. Cute, quirky, cosy night-expedition mood.
- Generator scripts live in `tools/art/` (Python 3 + Pillow), deterministic, plus contact-sheet
  previews under `tools/art/preview/` for review. Agents must inspect their own previews and
  iterate until the sprites read clearly and look cute.
- Penguins: base frames must keep the head/body aligned across idle/walk/shiver/cold so gear
  overlays (`gear_<itemId>.png`, same 72×84 canvas) line up when stacked. Renderer skips gear
  for downed/frozen frames.
- Do not edit the manifest or files outside your art ownership.

## Renderer (owns `src/render/**` except `assetManifest.ts`, `iso.ts`, `iso.test.ts`, `placeholderScene.ts`)

```ts
// src/render/PixiStage.ts
export interface RenderFrame {
  state: RunState; // live sim state, read-only
  events: readonly SimEvent[]; // one-shot events to turn into FX/sound-independent cues
  dt: number; // real seconds since previous frame (clamped <= 0.05)
  time: number; // seconds since stage creation
  localIds: number[]; // local penguin ids
}
export interface PixiStage {
  readonly ready: Promise<void>;
  render(frame: RenderFrame): void; // queue latest frame; ignore when destroyed
  destroy(): void;
}
export function createPixiStage(host: HTMLElement): PixiStage;
```

- One PixiJS 8 `Application`, WebGL preferred (Pixi falls back to Canvas), attached to `host`,
  `resolution = min(devicePixelRatio, 2)`, nearest-neighbour textures loaded from
  `spritePath(key)` + `import.meta.env.BASE_URL` (all `SPRITE_SPECS`). The renderer must not
  crash if a frame is rendered before textures finish loading (keep latest and draw as soon as ready).
- Camera: world pixels via `groundToScreen`; field/boss follows local centroid with exponential
  smoothing τ = 0.15 s; zoom `min(max(w/1024, h/576), 2)`. Field split view: with 2+ local
  penguins, once their screen-projected span exceeds 0.8 of the pane on either axis, partition
  recursively along the dominant axis at the largest gap until each cluster fits 0.6 of its
  allocated pane (equal shares by leaf count); sibling clusters merge when the combined group
  fits 0.6; pane rects/cameras animate over 0.35 s ease-out. Each pane renders the shared world
  with its own camera and indicators. Downed / frozen-solid locals keep their own pane for a
  2.5 s grace period, then merge smoothly into the living teammates' panes with an edge
  indicator; reviving restores normal split behavior. Interior: fit the 16×11 room, static centre. Collapse:
  look at the collapsing igloo. Boss: keep the arena readable, centred between arena centre and
  local centroid.
- Layers/requirements: snow ground tiles (visible pool), ground decals/decorations/entry ring,
  world props + y-sorted entities (penguins with equipment overlays + cold stages, enemies,
  boss, fires, shelter, igloo/door/chest/obstacles, wrecks, room walls/floor/mats/rug/chest),
  ground items/offers/motes, projectiles, FX, boss telegraphs (charge line, slam ring),
  collapse wind/igloo destruction, screen-space aurora ribbons + snow/wind particles + storm
  colour grade (never screen-edge/pane frost), and edge indicators for local teammates who are
  `downed`/`frozenSolid`, not carried and off-screen: pale-cyan snowflake-penguin icon for
  downed, deep-blue ice-block icon for frozen, size 20→44 px by distance, 2 Hz pulse.
- Cold is shown ONLY on the penguin model: >0.6 calm, 0.3–0.6 shiver + breath puffs, 0–0.3
  strong shiver + cold frames + frost overlay, downed collapsed sprite, frozen solid ice block.
  Gear is shown only as overlays on the model. No cold bars / inventory HUD / screen frost.
- Weather intensity: field storm grows with distance from igloo (use `layout.igloo` and
  `layout.iglooDist`, same F(D) shape) and boss `state === "roar"` (×2 surge). Aurora always
  drifts softly; near igloo calmer with warm glow/smoke. Respect `prefers-reduced-motion` by
  reducing particle motion. Performance: pool tiles/particles, cap snowflakes ~150, streaks ~60.
- Cue FX from events: hits (sparks), pickup/swap (sparkles), chest_open (burst), downed/frozen
  (ring + freeze ping), thaw (melt sparkles), heat_mote (warm hearts), boss_roar/storm_surge
  (screen surge/snow burst), boss_slam (shockwave), collapse, throws/casts (muzzle puffs), etc.

## Audio (owns `src/audio/**`, `public/audio/**`, `tools/audio/**`)

```ts
// src/audio/audio.ts
export type MusicTrack = "explore" | "igloo" | "boss" | "victory" | "wipe";
export type SfxName = SimEventType | "ui_move" | "ui_confirm";
export interface AudioState { unlocked: boolean; muted: boolean; musicVolume: number; sfxVolume: number; }
export const audio: {
  unlock(): Promise<void>;                 // first user gesture: resume AudioContext + start pending music
  playMusic(track: MusicTrack): void;      // crossfade; victory/wipe play once (no loop), others loop
  stopMusic(): void;
  playSfx(name: SfxName, opts?: { volume?: number; pan?: number }): void;
  handleEvent(event: Pick<SimEvent, "type">): void; // 1:1 map event.type → SFX
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  getState(): AudioState;
  subscribe(listener: (state: AudioState) => void): () => void;
};
```

- Files: `public/audio/music/{explore,igloo,boss,victory,wipe}.m4a` and
  `public/audio/sfx/{name}.wav` for every `SfxName` (all `SimEventType` + `ui_move`,
  `ui_confirm`). Generate offline with `tools/audio/` (Python numpy synth → wav → ffmpeg AAC
  m4a for music). Durations: explore ~40 s loop at 96–104 BPM (playful-but-cold, triangle lead,
  noise wind), igloo ~24 s warm/cosy pulse, boss ~32 s tense faster arps, victory/wipe jingles
  ~4 s. Total audio payload must be < 1.5 MB. All loops should loop cleanly (integer bars; fade
  tails so the wrap is not jarring). SFX ~0.08–0.8 s chiptune/arcade with clear identity, no
  clipping. Add `src/audio/audio.test.ts` verifying every file exists, total size, and that
  every `SimEventType` maps to a file.
- Playback via Web Audio/HTMLAudio with unlock on first gesture, separate music/sfx gain,
  mute toggle; no crashes before unlock (queue/ignore SFX gracefully). URL base:
  `import.meta.env.BASE_URL + "audio/..."`.

## App / UI / input (owns `src/app/**`, `src/state/**`, `src/input/**`, `src/styles/**`, `src/main.tsx`, `index.html`)

- M1/M2 single-device game: Landing → Lobby → Game (field → igloo interior → collapse ×3 → boss
  → results) → Back to lobby. Multiplayer/networking is M3: do NOT show fake dead "Join room"
  controls; Landing has name input (`data-testid="name-input"`) + primary "Play" button
  (`data-testid="play-button"`), clear controls instructions and honest "online co-op coming
  in M3" note. Lobby shows party/penguin, "Start run" (`data-testid="start-run"`), "Back",
  controls, optional add/remove local penguin button (`data-testid="add-local-penguin"`,
  max 6; also allows 2 keyboard players for testing thaw/carry in M2: P1 WASD + E/Space,
  P2 Arrows + Enter once 2 local penguins exist; solo arrows also move P1). Gamepad South in
  lobby may add a penguin (optional nice-to-have).
- Input: P1 WASD (and arrows when solo) + E/Space interact; P2 Arrows + Enter/NumpadEnter;
  gamepads (left stick/D-pad + South) mapped to penguin slots when present; prevent page
  scroll on game keys; pause/quit modal on Esc/P with Resume + Quit to lobby (`data-testid`).
  Build `PlayerInput` per local penguin each tick (interact held state is fine; sim edge-detects).
- Game loop: fixed 30 Hz sim accumulator (`TICK_HZ`) stepping `createRun`/`step` from `src/sim`;
  RAF drives `createPixiStage(host).render({ state, events, dt, time, localIds })`; feed sim
  events to `audio.handleEvent`, drain accumulated events to FX each frame. Audio unlock on
  first pointer/key gesture; music: explore in field, igloo in interior, boss in boss, victory/
  wipe on results; stop/loop explore in lobby. `audio.setMuted` toggle button
  (`data-testid="mute-toggle"`), persisted in localStorage.
- HUD (DOM overlays over full-viewport canvas; no cold bars, no inventory HUD):
  - contextual ground-item card when a local penguin is in inspect range of an eligible ground
    item: icon `item_<id>.png`, name, set + slot, effect, comparison via `comparePickup`
    ("New — fills empty {slot}" vs "Swap: replaces {old}" + "Completes {set} set!" /
    "Breaks {set} set"), prompt "Pick up [E]" (or [Enter] for P2). Nearest item only.
  - contextual prompt for chest ("Open chest [E]"), frozen teammate ("Carry {name} [E]"), carrying
    ("Drop {name} [E]"), and thawing hint when near downed teammate (thaw is automatic within
    1.2 tiles; show "Keep close to thaw {name}!" + progress is in-world from renderer).
  - interior exit/countdown banner: "Leaving in N…" while timer runs, clearly flashes/resets
    when majority breaks; celebratory "Igloo n/3 found" / offer hint. Boss HP bar top-centre
    with name "Big Frost", hp/max, "Blizzard Roar — heat drain ×2!" during roar. Collapse/boss
    transitions can show short banners. Keep everything else out of the HUD.
  - rotate-device guard overlay in portrait on narrow/touch screens; pause/system modal.
- Results overlay (`data-testid="results"`): "Victory!" or "Wiped", run time mm:ss, igloos
  reached n/3, kills; "Back to lobby" (`data-testid="back-to-lobby"`), optional "Play again".
  Victory/wipe music. Back returns to Lobby with same party, new run state.
- Debug hook (always available, used by Playwright and visual review):
  `window.__ICICLE__ = { startRun(opts?), getState(): RunState|null, getUi(): {...}, teleportToDoor(), teleportToExit(), skipCollapse(), addItem(id), grantAllItems(), hurtBoss(n), killBoss(), wipe(), setSpeed(n), openChests(), interact() }`
  (at minimum: startRun, getState, teleportToDoor, teleportToExit, addItem, hurtBoss, killBoss, setSpeed, wipe). Debug methods mutate the host sim state where necessary; normal play never uses them.
- Visual style: pixel-art UI kit in Blue-hour aurora palette, crisp edges, cute chunky buttons,
  pixel inset borders, readable pixel-ish display font (can use CSS system/monospace + letterspacing;
  no external network fonts). Full-viewport game with canvas filling screen, overlays pointer-events
  none except interactive controls. Existing landing styles can be reworked; keep accessibility
  (labels, focus-visible, buttons, aria-live for banners/cards) and no horizontal overflow at
  1280×720 or 844×390. E2E-visible test ids as listed + `data-testid="game-canvas"` wrapper.
- `window.__ICICLE__` hook must stay typed (declare global in e.g. `src/state/debug.ts`).
