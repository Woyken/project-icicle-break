# Simulation audit — Project Icicle Break (M1/M2)

Reviewer: independent sim-reviewer
Scope: `src/sim/**` against `docs/spec.md` and `docs/requirements.md` (v1.1).
Method: read every sim file, ran `pnpm exec vp test run src/sim` (13 files / 266 tests, **all pass**), `pnpm exec tsc --noEmit` (**zero `src/sim` errors**; remaining errors are outside sim ownership: `src/app`, `src/state`, missing `src/audio/audio`), plus read-only scratch probes in the OS temp directory (no repo files modified).

## Overall verdict

**FAIL — conditional on two fixes.** The simulation core is in very good shape: heat/drain formulas, status semantics, all 18 items + 4 weapons + 3 sets, offers/swap, room/layout constraints, spawning, enemy AI and boss action mechanics match the spec to the number. However:

1. **Shelter (field) chests are generated in layout data but never instantiated as playable chests** — the 60 % per-leg field chest feature does not exist in any real run (High).
2. **The boss summon timer pauses during Blizzard Roar** (and intro), so summons are not "every 15 s" (up to 20 s cadence) — deliberate in code/tests but contrary to the spec text (Medium/Must-decide).
3. **The "full run" bot is heat-invincible via a test-only mutation** and wipes in leg 1 without it; it also never opens chests or runs the exit countdown. It is still a useful integration walk, but not a valid survival/full-feature test (High for test integrity).

Everything else reviewed passes, with small findings listed below.

---

## Pass/fail by audit area

| #   | Area                                                             | Verdict                  | Notes                                                                                                                                                                                                                             |
| --- | ---------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Heat math (§5.1)                                                 | **PASS**                 | Exact formula, leg steps, ramp, F(D) clamp, boss F=1, roar ×2, fire>shelter precedence, regenMult, clamp, frostbite 75.                                                                                                           |
| 2   | Downed/thaw/frozen/carry/faint/entry/exit/frostbite (§5.2, §5.4) | **PASS**                 | All rules match; minor issues: `drop` event missing when carrier is incapacitated; carried-arrival check relies on state invariant.                                                                                               |
| 3   | Items, weapons, sets (§5.3)                                      | **PASS**                 | All 18 effects, 4 weapons, 3 set bonuses verified against table numbers; Flurry/Deep Freeze/pierce/icicle rules correct.                                                                                                          |
| 4   | Offers/chest/swap (§5.4)                                         | **FAIL**                 | Offers/swap/interior chest pass; **field shelter chests never enter `state.chests`**.                                                                                                                                             |
| 5   | Leg/interior/boss layout (§3.2)                                  | **PASS (minor)**         | 3000-seed stress: 0 throws, 0 constraint violations, chest 0.606; boss arena layout still retains leg-3 obstacles.                                                                                                                |
| 6   | Spawning & ramp (§5.6)                                           | **PASS**                 | Timers, interval, ring 18, rejections/8 tries, weights incl. 15/40 boundaries, 300/270 hysteresis, 45 tiles/3 s despawn, adds exempt.                                                                                             |
| 7   | Enemies (§5.5)                                                   | **PASS (minor)**         | Flea/thief/shaman numbers, timers, ranges, flee/steal/mote, telegraph, band, avoidance, chill, targeting all correct.                                                                                                             |
| 8   | Boss (§5.5)                                                      | **FAIL (partial)**       | Intro/charge/slam/knockback immunity/arena clamps/fires/roars-once pass; summon cadence during roar deviates; roar cancels in-flight actions; chill does not affect boss cadence.                                                 |
| 9   | Full-run bot & event coverage                                    | **FAIL (test validity)** | 38/38 event types fired, but bot depends on a test-only heat cheat; without it wipes in leg 1; main run skips chest/exit-timer/frostbite paths.                                                                                   |
| 10  | Types/NaN/determinism/aliasing/ids/tsc                           | **PASS**                 | Sim `tsc --noEmit` clean; no nondeterminism (only `randomSeed` uses crypto/Math.random), no aliasing/NaN/id collision found in reachable states.                                                                                  |
| 11  | M2 exit criteria tests (§12)                                     | **PASS (gaps)**          | Strong unit coverage for items, sets, frostbite, thaw/carry, offers/swap, exit timer, events; field-chest integration untested; several runtime item effects only tested at stats level; audio SFX mapping test absent repo-wide. |

---

## Findings ordered by severity

### F1 — HIGH — Field shelter chests are never spawned into the run (missing feature)

- **Expected:** Spec §3.2 (shelters): one shelter has a chest with 60 % chance (max 1/leg). Spec §5.4: first interact within 1.0 tile opens it (once per leg), spawns 2 distinct free items 1.0 tile in front; swap rule applies; D19 "Sources: igloo offers + optional shelter chests."
- **Actual:** `generateFieldLeg` rolls and returns `layout.fieldChest` (`src/sim/legGen.ts:261-272`, returned at `:382`), and it is present in ~60 % of seeds (probe: 310/500 seeds; 0.606 over 3000). But nothing ever creates a `Chest` in `state.chests` for it:
  - `src/sim/createRun.ts:133` initialises `chests: []`.
  - `src/sim/phases.ts:67-73` `clearFieldEntities` empties `state.chests`.
  - `src/sim/phases.ts:245-278` `updateCollapse` generates the next leg layout but never adds `layout.fieldChest` to `state.chests`.
  - `src/sim/phases.ts:153-165` `enterIgloo` replaces `state.chests` with only the interior chest.
  - `grep fieldChest src/sim` shows references only in `types.ts`, `legGen.ts`, and tests; no consumer in `createRun`/`phases`.
  - Probe: `createRun({seed})` has `state.layout.fieldChest !== null` in 310/500 seeds and `state.chests.length === 0` in **500/500** seeds.
- **Impact:** `openChest`/`handlePress` (`src/sim/systems/items.ts:105-126, 189-194`) can only ever open the interior chest. The M2 "shelter chests" feature is absent from actual play; `chest_open` in the coverage test comes only from the synthetic interior scenario.
- **Fix direction:** in `createRun` and `updateCollapse` (field leg setup), if `layout.fieldChest` is non-null, seed `state.chests = [{ id: \`field_chest:${leg}\`, x, y, spawnX, spawnY, opened:false, kind:"field" }]`; keep clearing on igloo entry. Ensure max 1 per leg (legGen already guarantees) and unique id per leg.
- **Test gap:** `legGen.test.ts:454-468` validates only layout data (and its "in shelter" check is weak: `distance(chest, shelter) <= SHELTER_LATERAL_MIN` i.e. ≤10, at `legGen.test.ts:462-465`, would pass even if the chest were 9 tiles off the shelter). No test asserts a real field leg exposes a chest via `createRun`/`updateCollapse` and that it can be opened through `step()`.

### F2 — MEDIUM/HIGH — Boss summon timer pauses during Blizzard Roar (and intro), breaking "every 15 s"

- **Expected:** Spec §5.5: "Summon every 15 s: 3 Snow Fleas + 1 Heat Thief inside the arena on a ring 4–9 tiles from boss." Roar is described only as "5 s during which the arena's heat-drain multiplier ×2".
- **Actual:** `src/sim/systems/boss.ts` returns early during intro (`:90-97`) and during roar (`:118-127`) **before** the summon timer tick at `:132-138`. A 5 s roar therefore delays any summon due in that window by 5 s.
- **Measured probe:** boss idle with a 5 s roar starting at t=5 s → `boss_summon` at **20.03 s, 35.03 s, 50.03 s** instead of 15/30/45 s. Each roar adds up to 5 s drift (up to 10 s over the fight). Intro (1.5 s) also delays the first summon to 16.5 s from boss-phase start (15 s after "fight" start, debatable).
- **Note:** `src/sim/systems/boss.ts:132` comment and `src/sim/systems/boss.test.ts:728-750` explicitly codify "does not tick or summon during intro or roar", and `docs/impl-contracts.md:168-172` says "pause actions" — so this is an intentional contract interpretation, but it contradicts the literal spec cadence. Owner must decide; if spec wins, move the summon timer block above the roar return (and decide whether intro counts).
- **Related roar findings (same block, `boss.ts:99-127`):**
  - Crossing 66 % during an active charge immediately overwrites `state` with `roar` and **cancels the dash** (probe: state `charge` → threshold tick → `roar`, events `boss_roar,storm_surge`). Spec does not say roars interrupt attacks; decide whether to let the current action finish or document.
  - If HP falls below both 66 % and 33 % in a single tick (possible with a 6-player burst; a single tick can exceed 198 damage), both flags are set and **only one 5 s roar** happens (`boss.ts:102-116`; codified in `boss.test.ts:809-824`). Spec "at 66 % and 33 % HP ... 5 s" could mean two roars.

### F3 — HIGH (test integrity) — Full-run bot is heat-invincible and skips chest/exit-timer/frostbite paths

- **Where:** `src/sim/fullRun.test.ts:113-119` (`testOnlyTopUpHeat`), called inside `RunBot.inputs` at `:153-154`. The bot mutates `p.heat = p.maxHeat` whenever an active penguin drops below 45 — it is a cheat, not a `PlayerInput`.
- **Probe with the repo's own `RunBot` (read-only copy in temp):**
  - `VICTORY_SEED=20261229`, top-up 45: **victory**, 5530 ticks, **184.3 s (3:04)**, 42 kills, 3 igloos; counts: `throw` 170, `pickup` 2, `swap` 1, `exit_fire` 3, `collapse` 3, `boss_charge` 2, `boss_slam` 2, `boss_summon` 2, `boss_roar` 2, `storm_surge` 2, `boss_die` 1, `victory` 1. **`chest_open` 0, `exit_timer` 0, `downed/frozen/thaw/carry/drop` 0.**
  - Same seed, top-up **disabled**: **wipes at 36.2 s in leg 1** (1087 ticks, 0 igloos, 10 kills, `downed` → `wipe`).
  - Seed 20261230, top-up disabled: wipes at 64.5 s in leg 2 (1 igloo).
- **Impact:** The main run genuinely exercises movement/obstacle steering, door entry, one offer pickup per leg (2 pickup + 1 swap → ends with Bobble Beanie + Warm Scarf, Warm set active), all 3 interiors/collapses, and the boss action loop (charge/slam/2 summons/2 roars/kill; boss dies before a third 15 s summon). But it does **not** prove a non-cheating run is survivable, and it never touches field chests, exit countdown, frostbite/faint, downed/thaw/carry, or wipe _through the bot path_ — those appear only in targeted scenarios that also inject heat top-ups or hand-built state (`weaponsScenario`, `thiefScenario`, `shamanScenario`, `thawCarryDropScenario` etc., `:402-689`).
- **Recommendation:** keep the deterministic cheat bot as a phase-coverage smoke, but rename/document it as such; add a non-cheating `step()`-only playthrough or at least a scenario that takes cold damage to a real downed/faint/frostbite through `step()`; have the bot open a chest and exercise the countdown (e.g., 3-penguin variant). Do not cite the cheated run as proof of M1 balance ("8–12 min human run" is still unverified; bot is 3:04 with cheat).

### F4 — MEDIUM — Boss "chill at half effect" only slows movement/charge speed, not attack/summon cadence

- **Expected:** Spec §5.3: "Chill slows enemy movement and attack cadence by the factor." Spec §5.5: "Boss ... chill at half effect." Deep Freeze boss factor = 0.25 × 0.5 = 0.125 (12.5 %).
- **Actual:** `applyChillToBoss` (`src/sim/systems/combat.ts:149-162`) sets factor 0.125 / 1.5 s. `updateBoss` applies it only to idle speed (`boss.ts:211`) and charge dash speed (`boss.ts:378`). `nextActionTimer` (`boss.ts:222`), charge/slam telegraph timers (`:145,156`), slam recover (`:163`) and summonTimer (`:133`) are decremented by raw `dt`. Boss charges therefore repeat at the same 6–8 s cadence and telegraphs take the same 1.0/0.9 s while "chilled".
- **Tests:** `boss.test.ts:318-339, 495-507` and `combat.test.ts:967-980` codify movement/charge-only slowing and factor 0.125. Needs owner decision (either scale boss action/summon timers by `(1 - boss.chillFactor)` or clarify spec that boss half-chill is movement-only).

### F5 — LOW/MEDIUM — Boss arena layout retains leg-3 field obstacles (and fires/shelters data)

- **Expected:** Spec §3.2: "Boss arena: circle radius 12 tiles centred on the igloo-3 wreck; 2 campfires at opposite edges (9.5 tiles from centre); **no obstacles**."
- **Actual:** `beginBoss` (`src/sim/phases.ts:297-316`) reuses `state.layout` from leg 3 unchanged; only `state.bossFires` is new. Leg-3 obstacles are only constrained to be ≥8 tiles from the igloo (`src/sim/legGen.ts:279-289`), so some lie inside the 12-tile arena. Probe over 200 seeds: **avg 1.08, max 6** obstacles with centre within 12 of the arena centre.
- **Impact:** Sim gameplay ignores them in boss (`movement.ts:79-88`, `enemies.ts:124-133`, `heat.ts:142-151`, `items.ts:30-38`), so no collision bug; but the layout is part of `RunState` (future snapshot/render), and anything drawing `layout.obstacles` in boss would show obstacles the spec forbids. `layout.fires/shelters` also remain as leg-3 data (render already special-cases `bossFires` at `src/render/PixiStage.ts:800,1202`). Clear/replace `layout.obstacles` (and tag layout for boss) in `beginBoss` to be safe.

### F6 — LOW — `drop` event is not emitted when a carrier is incapacitated

- **Where:** `src/sim/systems/heat.ts:84-94` `dropCarriedPenguin` (called from `damagePenguin` at `:111` when a carrier goes down/frozen) drops the carried penguin at an adjacent spot but takes no events parameter and emits no `drop`; the interact drop in `src/sim/systems/items.ts:92-103` does emit `drop`. `docs/impl-contracts.md:73-75` does not require it, but any UI/audio "drop" cue is missed in this case. Nice-to-have.

### F7 — LOW — Carried-arrival check uses `carriedBy !== null` without checking `frozenSolid`

- **Where:** `src/sim/phases.ts:115`: `const arrived = isMobile(p) || p.carriedBy !== null;`. With consistent invariants only `frozenSolid` penguins have `carriedBy` (items.ts:177), so behavior is correct; but a stale link on a downed/disconnected penguin (defensive/imported state) would wrongly clear frostbite. Tighten to `p.state === "frozenSolid" && p.carriedBy !== null`. Low priority.

### F8 — LOW — `attackCount` (Blizzard Volley) never resets between legs/interior/boss

- **Where:** `src/sim/phases.ts:46-65` resets `thawUsed, thawProgress, carry links, cooldowns, anim, knock, spawnTimer` but not `attackCount`; `fireBasic` uses `penguin.attackCount % 5` (`combat.ts:527,599`). Spec says "each penguin counts basic attacks; every 5th launches 2 extra copies" with no per-leg reset, so persistence is defensible; flag for documentation/test (a volley charge can carry across an igloo). Not observed as a bug.

### F9 — LOW — Knockback overwrite rather than accumulation for enemy/frostball hits

- **Where:** `src/sim/systems/enemies.ts:81-85` `applyKnockbackAway` assigns `knockX/Y = dir * strength` (flea/thief), and `src/sim/systems/combat.ts:390-393` assigns for frostballs; boss charge/slam use additive `addKnockback` (`boss.ts:194-197`). Two enemies hitting the same penguin in the same tick replace rather than combine knockback. Cosmetic/negligible; note if tuning.

### F10 — LOW (repo-wide / outside sim ownership) — Audio SFX mapping/test absent

- `src/audio/**` does not exist in this checkout; `src/state/audioBridge.ts:8` imports missing `../audio/audio` (tsc error). The sim-side event coverage test (`fullRun.test.ts:781-819`) passes 38/38 `SimEventType`s, but there is no `src/audio/audio.test.ts` verifying every `SimEventType` maps to a bundled file (spec §12 M2 "every SFX trigger fires once (event test)"; impl-contracts audio section). Also the test's `ALL_EVENT_TYPES` array (`fullRun.test.ts:31-70`) is hand-maintained and checked only with `seen.size === 38`; adding a new `SimEventType` without adding it to the array would not fail compilation or test — use an exhaustive `Record<SimEventType, true>`.

---

## Detailed verification notes (what passed, with numbers)

### 1. Heat math — PASS

- `src/sim/systems/heat.ts:117-151`: field rate `-1.6 × LEG_STEP[leg] × (1 + 0.008·legTime) × clamp(0.75 + 0.75·D/D_igloo, 0.75, 3.0) × drainMult` (`LEG_STEP = [_,1.0,1.15,1.3]`, `constants.ts:30`); boss `-1.6 × 1.3 × (1+0.008·legTime) × 1 × drainMult × roar` (F=1, `roar = boss.state==="roar" ? 2 : 1`, `:148-150`).
- Regen: field fires checked before shelters and return `8 × regenMult` / `5 × regenMult`, replacing drain (`:120-130`); boss uses `state.bossFires` only, no shelters (`:143-147`). Clamp `[0, maxHeat]` (`:162`); downed/frozen/disconnected skipped (`:157`). Igloo entry sets `heat=maxHeat` (100 or 75, `phases.ts:117-125`). Frostbite sets maxHeat 75 for the next leg and clears on arrival (`phases.ts:117-125, 60-65`); in boss a carried frostbite lasts the whole fight (`beginBoss` `resetForSpawn` preserves `frostbite`, `phases.ts:330`).
- Unit tests `heat.test.ts:117-352, 481-524` verify these formulas, 75 clamp, 0.3×maxHeat thaw heat (30 / 22.5).

### 2. Statuses/entry/exit/frostbite — PASS

- `damagePenguin` (`heat.ts:96-114`): first zero (`!thawUsed`) → `downed`, else `frozenSolid`; sets `thawUsed=true`; drops carried at free adjacent spot; emits `downed`/`frozen` + `freeze_warning`. Thaw (`:166-189`): only `normal` thawers, range 1.2, continuous 1.5 s, resets out of range, non-stacking, result `normal` / `0.3·maxHeat` / `thawUsed=true` / `thaw` event; never thaws `frozenSolid`.
- Carry/drop (`items.ts:92-103, 164-204`): priority frozen teammate (range 1.0) > chest (1.0) > ground item (0.9); carrier state `carrying`, speed ×0.6 (`items.ts:366-368`), can attack (`combat.ts:42-44`), drop adjacent free spot, interact again drops (no other action same press).
- Entry (`phases.ts:86-96, 103-174`): only mobile (`normal`/`carrying`) must be inside door radius 1.6 centered 2.6 toward start; ≥1 mobile required; non-active (downed/frozenSolid not carried/disconnected) faint → `normal`, `frostbite=true`, max/heat 75; carried arrives via `carriedBy` (minor F7); all `thawUsed=false`; offers generated for all; entities/chests cleared; `igloosReached++`.
- Exit (`phases.ts:180-228`): all in → instant `exit_fire` (solo always instant); strict majority `inside > total/2` runs 10 s countdown emitting `exit_timer` 10…1; break → stops & resets to 10 and tick state reset; at 0 fire; collapse 2.2 s then next leg/boss; no faint/frostbite at exit (swept along); `enterIgloo` resets all state to normal.
- Run dead: `hasActivePenguin` = `normal`/`carrying` only (`createRun.ts:25-30`); wipe checked in field after entry check and in boss after actions (`step.ts:79-85, 104-113`); frozen/downed/disconnected do not keep run alive. Tests: `phases.test.ts`, `heat.test.ts`, `items.test.ts`; wipe test only covers all-downed (gap below).

### 3. Items/weapons/sets — PASS

- `items.ts:58-210` catalog: 18 items, 3 sets × 5 slots + hands alternates; stats effects at `:287-361` match spec table exactly (0.92, 0.90, 1.30/1.15, 1.25, 1.15, 1.3 icicle, 0.2/1.0 vest, 1.15, 1.15, +1 pierce, 1.25, 1.25/1.25, 1.10; Warm set ×0.80; Deep Freeze 0.25/1.5 replacing vest).
- `getBasicAttack` (`:379-464`): snowball 9 / 1.6 / 10 / 16 / pierce 0 / radius 0.35 / kb 2.5; skillet 2.3 / 0.9 / 18 / melee π arc / kb 8; gauntlet 5.5 / 1.4 / 7 / 14 / 3 shards 36° span (±18°); fish 7 / 1.0 / 12 / 11 out, 13 back / ∞ pierce / boomerang; slinger 5 / 2.8 / 5 / 15 / 3 pellets 24° span (±12°). All scale `rate × attackRateMult`; snowball-only multipliers do not leak to other weapons.
- `getIcicleAttack` (`:467-484`): only with necklace; 10 / 12 / 18 / pierce 1 + pierceBonus; rate `(1/1.5) × attackRateMult × icicleRateMult` (Ice Crown ×1.3).
- Combat (`combat.ts`): auto-aim nearest target in range (melee edge range +0.4 / boss +1.5), no firing at nothing, facing updates (`:574-619`); melee 180° hits all + boss, knockback 8 (`:411-466`); volley on `attackCount % 5 === 0` after increment, 3 copies at 0/±15°, one cast event, applies to melee and multi-shot (`:516-541`; tests `combat.test.ts:672-790`: 5th gauntlet = 9 shards, 5th skillet = 3 hits × 18); icicle never increments count (`combat.test.ts:602-621`); fish returns at 13 to owner, each enemy once per pass via cleared `hitIds` on turn (`combat.ts:291-324`; test hits each target twice, 24 dmg); pierce semantics `pierceLeft` hits pierce+1 targets (`:338-355`; snowball+charm hits 2, icicle hits 2, charm icicle 2).
- Chill: `applyChillToEnemy` max-refresh (`combat.ts:135-146`), boss ×0.5 (`:149-162`, 0.125 for Deep Freeze); applied from owner's current stats at hit time; slows enemy movement and attack/cast timers (`enemies.ts:247, 321, 332, 357`), not knockback. Runtime tests depth-rich (`combat.test.ts:870-981`).

### 4. Offers/chest/swap — FAIL only due to F1; rest PASS

- `roomGen.ts:81-105`: 3 distinct definitions via pooled splice; first always from empty pool when any slot empty; later each 0.75 empty / else filled with fallback when exhausted; no equipment mutation. `roomGen.test.ts` invariants over 120 random equipments × 10 seeds, 0.75 ratio ≈ within 0.72–0.78 over 4000 trials; `rollChestItems` 2 distinct from 18 (`roomGen.ts:108-119`).
- Offers placed 1.2 tiles in front of each mat at x±0.6 (`roomGen.ts:36-60`), bound via `ownerId` (`items.ts:197-200`), picking removes all owner offers (`:134-137`), picking chest removes all same `groupId` (`:138-141`), old item dropped at penguin feet as unique `dropped` item + `swap` (or `pickup` if slot empty) (`:128-162`); free items anyone can take; card comparison `comparePickup` computes replaces/completes/breaks (`items.ts:496-515`). Interior chest at north wall (8, 0.95), spawn at (8, 2.0) (`constants.ts:113-115`), created on every `enterIgloo` (`phases.ts:155-165`); opening once, emits `chest_open`, 2 items (`items.ts:105-126`).

### 5. Generators/layout — PASS (minor F5)

- `legGen.ts`: distance `78×U(0.9,1.1)` uniform angle, door 2.6 toward S; fires 2–4 with t spread ±0.35 jitter, lateral 8–18, ≥10 apart, ≥9 S/G, ≥10 fires/shelters; shelters 1–2, t 0.3–0.7, lateral 10–20, ≥10 from fires/shelters, ≥9 S/G; obstacles 28–40 radius 0.7–1.4, corridor ±28, ≥8 S/G, ≥6 POIs, ≥2.5 apart; decorations 150–250; field chest 0.6 chance in one shelter with spawn 1.0 toward start.
- Probe over 3000 seeds: **0 throws, 0 violations** of counts/clearances/spacings/chest position; field chest ratio **0.606**. Existing `legGen.test.ts` covers 200 seeds + 600-seed chest probability; determinism and stream consumption verified.
- Interior: 16×11 fixed, mats row at y 5.8 spacing 1.9 centered x=8 (single at 8), offer spots `(x-0.6, x, x+0.6)` at y+1.2, exit rect x 6.8 y 9.6 w 2.4 h 1.4 (south wall), clamped by penguin radius (`roomGen.ts:24-66`, `movement.ts:74-78`). Up to 6 mats fit in room.
- Boss fires: 2 opposite at 9.5 from centre, perpendicular to old door side (`legGen.ts:90-106`); arena radius 12, penguin clamp 11.5, boss clamp 11, adds ≤10.5.

### 6. Spawning — PASS

- `spawning.ts:51-75`: interval `max(0.6, 2.2−0.025·t)`; weights table exactly spec (leg 1: 100/0/0, 80/20/0, 65/20/15; leg 2: 85/15/0, 65/20/15, 50/25/25; leg 3: 70/15/15, 50/25/25, 50/25/25); buckets `<15`, `<40`, `≥40` (15 and 40 go to later bucket, documented and tested).
- `:135-166`: per-active-penguin timers (normal+carrying only; others paused), ring 18 around that penguin, reject obstacle radius+0.5 / fire radius 3 / igloo <3, 8 angles then skip, timer reset on every due event even when skipped/blocked; type rolled only after accepted position. Hysteresis `live ≥ 300` block / `< 270` resume, counts non-adds only, sets block immediately when a spawn reaches 300. `enemies.ts:398-424`: far despawn field non-add only when >45 from every penguin for 3 s; adds exempt. Tests `spawning.test.ts` and `enemies.test.ts:542-596` cover all, incl. boundary 270/269/299/300.

### 7. Enemies — PASS (minor F9)

- Numbers/constants (`constants.ts:121-147`) all exact: flea 20/1.56/contact cd 0.8/-6/kb 5; thief 40/3.25/latch cd 2/-15/kb 4/flee 2.5; shaman 80/1.30/band 6–8/cast 2.5/telegraph 0.5/frostball 8 speed/TTL 2.5/-10/kb 6/radius 0.35; contact distance 0.9; mote radius 0.8/+10 capped/20 s.
- Thief: flees directly away from nearest active target (`enemies.ts:261-264`), `stealing` true until flee end (`:333-339`), killed while stealing drops mote (`combat.ts:178-180`), attackTimer 2 s decremented with chill. Shaman telegraph set during `0 < timer ≤ 0.5` (`:393`), fires at ≤0, resets +2.5 preserving cadence, speed/TTL/damage/kb correct (`:355-395`). Enemies ignore downed/frozen/disconnected for targeting (`findNearestActive` `:50-68`), retarget each tick; avoid fires/obstacles/igloo/arena, soft separation 0.8, knockback half-life 0.12; chill factor `(1−chillFactor)` scales movement and attack/cast timers, not flee timer (`enemies.ts:247, 318, 334`; `docs/impl-contracts.md:146-147`). Tests match all specs incl. 2.5 s exact cast cadence and chilled timers.

### 8. Boss — partial (F2–F5); action mechanics PASS

- Intro 1.5 s invulnerable & untargetable (`combat.ts:46-48`, `boss.ts:89-97`; test `combat.test.ts:1170-1197`). Idle chase 1.8 (chilled), fire avoidance + clamp 11 (tested 600 ticks); action every random 6–8 s, 50/50 charge/slam via `state.rng`; charge telegraph 1.0 locks direction, dash 8 at 11, stops at wall/fire, hit radius 2.05, first contact per penguin 20 heat + kb 14, resets action timer; slam telegraph 0.9 → hits active within 3.5 for 12 + kb 9 at boss pos, recover 0.35 → idle; summons 3 fleas + 1 thief 4–9 from boss, inside arena ≤10.5, avoiding fires (`ADD_FIRE_CLEARANCE` 3.6), `isAdd:true`; roars at ≤66 % (396/600) and ≤33 % (198/600) once each, 5 s, events `boss_roar`+`storm_surge`, ×2 drain in `heatRate`; boss immune to knockback (no knock fields); chill ×0.5; adds don't block victory (`damageBoss` sets dead, step returns victory on `bossKilled`); boss dead count as 1 kill; arena fires 2 @ 9.5. Tests `boss.test.ts` cover these thoroughly. Deviations: F2 summon/roar/interrupt, F4 chill cadence, F5 layout obstacles.

### 9. Bot/events — see F3

- All 38 `SimEventType`s are emitted at least once by the combined tests and the coverage assertion passes (`fullRun.test.ts:781-819`); event meanings reviewed and correct (`pickup`/`swap`, `enemy_hit.a = damage`, `exit_timer.a = displayed second`, `freeze_warning` with downed/frozen, `storm_surge` with roar, `boss_die` once, `victory`/`wipe` once & step inert after results). Gaps: hand-maintained list not exhaustive (F10); carrier-incapacitation drop has no `drop` event (F6).

### 10. Hygiene — PASS

- `src/sim` `tsc --noEmit` clean (errors only in app/state/audio outside ownership). No `Math.random`/`Date.now` in sim except `randomSeed` fallback (`rng.ts:50-57`). RNG streams per leg `hashSeed(seed, leg)` and boss `hashSeed(seed, 4)` deterministic; leg 1 rng reused for layout+sim (`createRun.ts:76-78`), leg 2/3 fresh in `updateCollapse` (`phases.ts:262-265`). No mutable aliasing across state (fresh equipment/layout/interior/offers/fires); `nextId` shared monotonically for all numeric entity ids (penguins 1..n, `nextId=n+1`), boss target sentinel `-1`; string ids `offer:<id>`, `chest:<id>`, `interior_chest`, `dropped:<id>` unique within lifetime. No NaN path in generated layouts (`iglooDist` ≥ 70.2; degenerates guarded). Sim imports only from sim.

### 11. M2 test coverage — mostly PASS, gaps

- Covered: every item stat effect (all 18), all 3 sets (stats + runtime Toasty/Deep Freeze/Blizzard Volley), frostbite lifecycle & heat 75, thaw/carry/drop incl. priorities & collision-safe drop, offers invariants/bias/binding, swap/drop, chest opening/2 distinct/option removal/once, exit timer all paths (strict majority, reset, ticks 10..1, all-in, sweep no debuff), spawning table/boundaries/hysteresis, enemy specs, boss specs, event coverage 38/38.
- Gaps: (a) **no integration test that a field leg's `layout.fieldChest` becomes a real chest** (would have caught F1); (b) `legGen.test.ts:462-465` shelter check uses ≤10 rather than exact shelter match; (c) runtime behavioural tests missing for Wool Mittens projectile size/damage, Snowman's Coat damage/knockback, Trapper Cap/Pitching Glove actual cooldown cadence, Springy Snowshoes actual movement speed (these are only verified in `computeStats`/`getBasicAttack`, though the same fields feed runtime); (d) wipe test only all-downed (not frozenSolid/disconnected-only, carrying-as-active via `step`); (e) no `step()`-level test of frostbite faint → next-leg maxHeat 75 → clear (unit phases tests only); (f) no test for boss summon cadence under roar against spec (test asserts pause); (g) no audio SFX mapping test in repo (outside sim).

---

## Must-fix vs nice-to-have

**Must-fix (before calling M2 sim done)**

1. **F1** — Instantiate field `layout.fieldChest` into `state.chests` on run start and each new field leg (unique id per leg, `kind:"field"`, spawn 1.0 tile, once per leg), with a `step()` integration test that opens it and picks one of the two items.
2. **F2** — Resolve summon cadence during Blizzard Roar with owner: either keep summon timer running through roars (15 s cadence) and fix test, or explicitly amend spec to "paused during roars". Also decide/document roar interrupting charge/slam and double-threshold single-roar behavior.
3. **F3** — Make the full-run test honest: keep the heat-cheat bot as a labelled phase-coverage smoke, but add a non-cheating `step()`-only full-run/scenario proof and exercise chest + countdown/frostbite paths; do not rely on the cheated 3:04 victory as M1/M2 balance evidence.
4. **F10/§12** — Ensure the audio owner lands `src/audio/audio.ts` + `audio.test.ts` mapping every `SimEventType` to a file so `tsc`/M2 SFX criterion is met repo-wide; make the sim event list compile-time exhaustive.

**Nice-to-have** 5. **F4** — Clarify or implement boss chill affecting attack/summon cadence. 6. **F5** — Clear/replace `layout.obstacles` (and leg POIs) in `beginBoss` so boss arena layout is obstacle-free. 7. **F6** — Emit `drop` when a carrier is incapacitated. 8. **F7** — Tighten carried-arrival predicate to `state === "frozenSolid" && carriedBy !== null`. 9. **F8** — Decide/document whether Blizzard Volley `attackCount` resets per leg. 10. **F9** — Consider additive knockback for simultaneous hits. 11. Test gaps (11c–e): runtime tests for mittens/coat/attack-rate/snowshoes, wipe with frozen/disconnected, step-level frostbite lifecycle; strengthen `legGen` shelter/chest assertion.

---

## Round 2 verification (after fixes)

Re-audited the fixes adversarially (code read + independent temp probes + test/tsc runs; no repo source/test edits). Original audit text above is preserved.

### Environment checks

- `pnpm exec vp test run src/sim`: **13 files / 277 tests pass** (was 13 / 266; +11 tests).
- `pnpm exec tsc --noEmit`: **clean, exit 0, zero diagnostics** (previously failed outside sim with missing audio module/app-state errors).
- `pnpm exec vp test run src/audio/audio.test.ts`: **1 file / 8 tests pass**.

### Verdict per must-fix

1. **F1 field shelter chests — FIXED / VERIFIED.**
   - `src/sim/createRun.ts:52-70` adds `fieldChestsFor(layout, leg)` returning 0 or 1 `Chest` (`id: "field:<leg>"`, `kind: "field"`, `opened: false`, position/spawn copied from `layout.fieldChest`); wired into `createRun` at `createRun.ts:153` and each new field leg in `updateCollapse` at `phases.ts:273-274` (after `clearFieldEntities`, so it is the only chest).
   - `enterIgloo` still replaces `state.chests` with the single `interior_chest` (`phases.ts:155-167`); `startCollapse`/`beginBoss` clear chests (`phases.ts:240, 311`); `beginBoss` also clears `layout.obstacles` (see F5).
   - Independent probe over **300 seeds** through legs 1→3→boss: `layout.fieldChest` present in 184 (61.3 %), `state.chests` present in 184, **0 mismatches**, 0 bad ids/opened flags, max 1 chest per leg; interior always exactly one interior chest, boss 0 chests.
   - Opening via real `step()` on seed 2: `chest_open` once, 2 distinct chest items (`hot_skillet, trapper_cap`) at the spot, `state.chests` stays 1 and cannot reopen; picking one with a pre-filled hands slot emitted `swap`, removed both chest items (sibling gone), dropped `wool_mittens` at feet, equipped `hot_skillet`.
   - New tests: `phases.test.ts:689-855` (createRun seed sweep incl. exact `fieldChestsFor` equality, step-level open/pick test, all-legs/interior/boss lifecycle over 40 seeds) — good, and stronger than the old gap.

2. **F2 boss summon cadence during roar — FIXED / VERIFIED.**
   - `boss.ts:102-109`: summon timer now ticks at raw `dt` in every post-intro state, **before** the roar return (`:130-139`) and before the action switch; interval stays fixed 15 s (`+ BOSS_SUMMON_INTERVAL`, unaffected by chill). Intro still pauses all timers (`:90-97`) — consistent with intro=1.5 s before "fight" and summon every 15 s of fight (first summon 16.5 s from phase entry / 15 s from fight start).
   - Independent probe with 66 % roar starting at t=5 s: summons at **15.00 s, 30.00 s, 45.00 s** (previously 20.03/35.03/50.03).
   - Tests: `boss.test.ts:832-840` (intro still no summon), `:842-906` (roar at 12 s, summons at 15/30/45 during roar with 4 valid adds each), `:908-945` (summon during roar does not disturb fixed 5 s roar timer; cadence accumulates from due moment), `:947-973` (ticks during chargeTelegraph/slamRecover).
   - Residual design notes (unchanged, tests codify): if HP crosses both 66 % and 33 % in one tick, both flags set and only one 5 s roar fires (`boss.ts:114-121`, `boss.test.ts:1033-1048`); a newly crossed threshold during charge/slam telegraph overwrites state to `roar` and cancels that action (`boss.ts:122-129` precedes switch at `:145`). Spec is silent on both; acceptable but should be documented/owner-confirmed.

3. **F4 boss chill cadence — FIXED / VERIFIED.**
   - `boss.ts:142-143` computes `cadenceDt = dt * max(0, 1 - boss.chillFactor)`; used for idle `nextActionTimer` (`:228`, passed as `cadenceDt` at `:147`), `chargeTelegraph` (`:150`), `slamTelegraph` (`:161`), `slamRecover` (`:168`). Movement and charge dash remain scaled by `1 - chillFactor` (`:217, 384`). Fixed timers stay raw `dt`: roar 5 s (`:133`), summon 15 s (`:104`).
   - Independent probe at 50 % chill with `nextActionTimer = 1`: first action at tick 60 = **2.00 s** real (unchilled would be 1.00 s); first summon at 15.00 s; 5 s roar duration remains 150 ticks (5.00 s).
   - Tests: `boss.test.ts:353-454` (idle interval doubling at 50 % chill, chargeTelegraph 1.0→2.0 s, slamTelegraph 0.9→1.8 s, slamRecover 0.35→0.7 s, roar 5 s and summon 15 s unaffected by chill) plus all pre-existing charge/slam/roar tests still pass. No regression found (zero-chill path uses `cadenceDt = dt`).

4. **F3 full-run test / LegitBot — FIXED / VERIFIED (with residual coverage note).**
   - `fullRun.test.ts:382-653`: `LegitBot` only reads state and returns `Record<number, PlayerInput>`; no heat/state writes anywhere (field steers with raycast fan, detours to fire when heat < 50 % and door > 6 tiles, warms to needFrac 55–88 %, interior picks one offer then exit, boss holds arena fire). Old `RunBot` retained only as clearly labelled smoke/coverage test (`describe("full run smoke — TEST-ONLY heat top-up assist (not a survival/balance proof)")`, `:1052-1138`) and header documents both bots.
   - Adversarial probe: wrapped `LegitBot.inputs(state)` with a full JSON snapshot before/after every tick on `LEGIT_SEED=20261229` → **0 mutated input ticks**; `step()`-only run yields **victory**, 4729 ticks / 157.63 s, 24 kills, 3 igloos, final gear Pitching Glove + Chunky Sweater (Warm set), `frostbite=false`, `state=normal`. Event counts: 126 throws, 2 pickup + 1 swap, 3 exit_fire/collapse, 2 boss_charge, 1 boss_slam, 2 boss_summon, 2 boss_roar/storm_surge, 1 boss_die, 1 victory, 0 wipe. Matches the test's documented numbers.
   - `ALL_EVENT_TYPES` is now an object literal with `satisfies Record<SimEventType, true>` (`fullRun.test.ts:58-97`) and coverage iterates `Object.keys` (`:99-101,1174-1177`): compile-time exhaustive if a `SimEventType` is added/removed. Coverage test's main run now uses `runLegitBot(LEGIT_SEED)` (`:1144-1147`).
   - Residual: victory is **seed-fragile / not robust across seeds** — probe of 5 seeds: 20261229 and 20261231 win (157.63 s / 142.03 s), 20261230 wipes at 122.4 s (leg 2→3), seed 1 wipes at 119.9 s (leg 2→3), seed 42 wipes at 80.2 s (leg 2) — all wipes show `downed → wipe`. That is a balance/robustness observation, not a test-integrity failure (the one asserted seed is an honest rules-only win). Still synthetic-only in the main victory run: no chest opened (`chest_open` 0), no `exit_timer` (solo all-in instant), no downed/frozen/frostbite/carry; those event paths remain covered by targeted scenarios (`interiorInteractionsScenario`, `exitTimerScenario`, `thawCarryDropScenario`, etc.).

5. **F5 boss arena obstacles — FIXED / VERIFIED.**
   - `beginBoss` (`phases.ts:308-310`) replaces layout with `{ ...state.layout, obstacles: [] }` (new object, original not aliased). Tests assert `state.layout.obstacles` empty while fires/shelters/decorations/igloo/door/start are preserved (`phases.test.ts:1068-1076`) including direct-call degenerate case (`:1136-1150`). Probe over 300 seeds through leg 3→boss: `phase === "boss"`, `chests.length === 0`, `layout.obstacles.length === 0` for all. Residual (acceptable/documented): layout still retains leg-3 `fires/shelters/decorations/fieldChest` data as inert data; boss uses `bossFires` and render special-cases it.

6. **F6 `drop` event on carrier incapacitation — FIXED / VERIFIED.**
   - `heat.ts:84-95`: `dropCarriedPenguin` now takes `events`, emits `drop` at the dropped position (`:94`) only when `carrier.carryingId !== null`; `damagePenguin` calls it once (`:112`) before emitting `downed`/`frozen` + `freeze_warning`. Manual interact drop in `items.ts:92-103` unchanged; no path emits two drops.
   - Adversarial probe: carrier at heat 0.001 holding a frozen penguin, pressing interact the same tick it drains to 0 → events exactly `drop,downed,freeze_warning,wipe` (one `drop`; carrier `downed`, links cleared, passenger adjacent `frozenSolid`). Tests updated/added: `heat.test.ts:408-439` (expects `drop,downed,freeze_warning`), `:441-511` (explicit single-drop test for downed and frozenSolid carrier), `:513-531` (`drop,frozen,freeze_warning`).

7. **F7 carried-arrival predicate — FIXED / VERIFIED.**
   - `phases.ts:115-117`: `const arrived = isMobile(p) || (p.state === "frozenSolid" && p.carriedBy !== null);` with explanatory comment; stale `carriedBy` on downed/disconnected can no longer count as arrived. Existing enterIgloo tests (carried arrives normally; downed/frozenSolid/disconnected faint) still pass. (No dedicated stale-link-on-downed test; predicate verified by inspection.)

8. **F8 `attackCount` reset (Blizzard Volley) — STILL OPEN (residual, acceptable).**
   - `attackCount` is still only initialized at `createRun.ts:126`; `resetLegMotion`/`resetForSpawn`/`enterIgloo`/`updateCollapse`/`beginBoss` do not reset it (`phases.ts:46-65`), so the every-5th counter persists across interior/legs/boss (`combat.ts:520,592`). Spec does not require a reset ("each penguin counts basic attacks"), so acceptable; still recommend documenting or adding a test asserting cross-leg carry.

9. **F9 additive knockback on simultaneous hits — STILL OPEN (residual, acceptable).**
   - `enemies.ts:83-84` (flea/thief), `combat.ts:162-163` (projectile→enemy), `combat.ts:385-386` (frostball→penguin) still assign/overwrite `knockX/Y`; only `boss.ts:199-202` `addKnockback` (charge/slam) accumulates. Negligible tuning nuance; no spec violation.

10. **F10 / audio SFX criterion — FIXED / VERIFIED.**
    - `src/audio/audio.ts` and `src/audio/audio.test.ts` now exist. Audio test (8 tests pass) reads all **38 `SimEventType`** names from `src/sim/types.ts` plus 2 UI sounds (`ui_move`, `ui_confirm` → 40 SFX), asserts exact file list on disk (40 `.wav` + 5 `.m4a`), parses WAV headers/format/pitch/length/clipping/peak, total payload < 1.5 MB, 1:1 `SFX_FILES`/`MUSIC_FILES` manifest mapping to existing files, `handleEvent` accepts every event type without throwing, API/mute/subscriber contract. Combined with sim's compile-time-exhaustive `ALL_EVENT_TYPES`, M2 SFX event criterion is met repo-wide.

### Remaining residuals / test gaps (non-blocking)

- **F8/F9** as above (unchanged, acceptable).
- **Balance/robustness of LegitBot**: only the fixed seed is asserted; 3 of 5 probed seeds wipe in legs 2–3. Consider either accepting "at least one seed is winnable honestly" as the test's purpose or adding a multi-seed survival-rate test/telemetry if solo balance is expected to be broad. M1 "human completes run in 8–12 min" remains a human-playtest item (LegitBot wins in 2:38).
- **Coverage split**: chest-open, strict-majority `exit_timer`, downed/thaw/carry/frozen/frostbite/wipe scenarios remain synthetic/targeted (hand-built state and/or heat top-ups). A legitimate 3-penguin bot run exercising chest + countdown + a real cold downing/faint via inputs only would close this properly.
- **Minor test gaps still open**: runtime behavioural tests for Wool Mittens projectile size/damage, Snowman's Coat damage/knockback, Trapper Cap/Pitching Glove cooldown cadence, Springy Snowshoes movement speed remain stats-level only (`combat-items.test.ts`); wipe test covers all-downed only (not frozenSolid/disconnected-only or carrying-counts-as-active through `step()`); step-level frostbite lifecycle (faint → next-leg 75 → clear) remains phases-unit level; `legGen.test.ts:462-465` shelter/chest assertion still uses ≤10 tiles (mitigated by exact `fieldChestsFor` equality in phases tests).
- **Boss roar edge behaviors** (single roar if both thresholds crossed in one tick; roar cancels an in-flight charge/slam) remain as codified design choices; confirm with spec owner.

### Final verdict (Round 2)

**PASS** for the M1/M2 simulation audit. All must-fix items (F1 field chests, F2 summon cadence, F3 legitimate full-run test, F10 audio/event mapping) and the nice-to-have fixes F4 (boss chill cadence), F5 (boss arena obstacles), F6 (`drop` event), F7 (carried-arrival predicate) are **FIXED / VERIFIED with independent evidence**; 13 sim test files / 277 tests pass, audio 8 tests pass, `tsc --noEmit` clean. Residuals F8, F9, the seed-fragile LegitBot balance, synthetic-only chest/countdown/frostbite integration coverage, and minor runtime item/test gaps are non-blocking and recorded above.
