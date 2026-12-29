/**
 * Shared simulation data model for Project Icicle Break (docs/spec.md).
 * Pure TypeScript: no DOM, renderer, audio or network imports.
 */

import type { Rng } from "./rng";
import type { Vec2 } from "./math";

// ---------------------------------------------------------------------------
// Items & equipment
// ---------------------------------------------------------------------------

export type Slot = "head" | "neck" | "hands" | "body" | "feet";
export type ItemSet = "warm" | "frost" | "flurry";

export type ItemId =
  | "bobble_beanie"
  | "warm_scarf"
  | "wool_mittens"
  | "hot_skillet"
  | "chunky_sweater"
  | "toasty_slippers"
  | "ice_crown"
  | "icicle_necklace"
  | "frostbite_gauntlet"
  | "frozen_fish"
  | "glacier_vest"
  | "ice_skates"
  | "trapper_cap"
  | "snowflake_charm"
  | "pitching_glove"
  | "slush_slinger"
  | "snowmans_coat"
  | "springy_snowshoes";

export type Equipment = Record<Slot, ItemId | null>;

export type WeaponId =
  | "snowball"
  | "hot_skillet"
  | "frostbite_gauntlet"
  | "frozen_fish"
  | "slush_slinger";

export type ProjectileKind = "snowball" | "icicle" | "shard" | "slush" | "fish" | "frostball";

export interface ItemDef {
  id: ItemId;
  name: string;
  slot: Slot;
  set: ItemSet;
  /** Present when this hands item replaces the basic snowball attack. */
  weapon?: WeaponId;
  /** Short mechanical description shown on the ground-item card. */
  effect: string;
  /** A little flavour text for the card. */
  flavor: string;
}

export interface ItemStats {
  drainMult: number;
  regenMult: number;
  moveMult: number;
  attackRateMult: number;
  icicleRateMult: number;
  snowballRadiusMult: number;
  snowballDamageMult: number;
  snowballKnockbackMult: number;
  pierceBonus: number;
  icicleEnabled: boolean;
  weapon: WeaponId;
  /** Slow factor applied by attacks (0 = no chill); Deep Freeze overrides Glacier Vest. */
  chillFactor: number;
  chillDuration: number;
  /** Active 2-piece sets. */
  sets: ItemSet[];
}

export interface AttackSpec {
  /** `melee` is an instant arc; otherwise a projectile kind. */
  kind: ProjectileKind | "melee";
  weapon: WeaponId | "icicle";
  range: number;
  /** Effective attacks per second after attack-rate bonuses. */
  rate: number;
  damage: number;
  speed: number;
  pierce: number;
  radius: number;
  knockback: number;
  count: number;
  /** Total fan angle in degrees between outer copies (0 for a single shot). */
  spreadDeg: number;
  /** Melee arc in radians (0 for projectiles). */
  meleeArc: number;
  boomerang: boolean;
}

/** Result of comparing an inspected ground item with a penguin's current gear. */
export interface ItemComparison {
  item: ItemDef;
  replaces: ItemDef | null;
  slotEmpty: boolean;
  /** Set that would become active if this item is equipped, or null. */
  completesSet: ItemSet | null;
  /** Set that would stop being active if this item replaces a piece, or null. */
  breaksSet: ItemSet | null;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export interface PlayerInput {
  seq: number;
  /** Screen-relative movement, x right / y down, each -1..1. */
  moveX: number;
  moveY: number;
  /** Held state; the sim edge-detects presses. */
  interact: boolean;
}

export function emptyInput(): PlayerInput {
  return { seq: 0, moveX: 0, moveY: 0, interact: false };
}

// ---------------------------------------------------------------------------
// Penguins
// ---------------------------------------------------------------------------

export type PenguinState = "normal" | "carrying" | "downed" | "frozenSolid" | "disconnected";

export interface Penguin {
  id: number;
  name: string;
  /** Palette accent index 0..5 (see COLORS). */
  colorIndex: number;
  x: number;
  y: number;
  facingX: number;
  facingY: number;
  state: PenguinState;
  heat: number;
  maxHeat: number;
  /** Frostbite debuff: maxHeat is 75 for the next leg. */
  frostbite: boolean;
  /** True once the penguin has been downed once this leg. */
  thawUsed: boolean;
  /** Seconds accumulated toward a 1.5 s thaw while downed. */
  thawProgress: number;
  carryingId: number | null;
  carriedBy: number | null;
  equipped: Equipment;
  basicCooldown: number;
  icicleCooldown: number;
  /** Number of basic attacks fired (used for Blizzard Volley's every-5th rule). */
  attackCount: number;
  /** Seconds remaining on the attack animation. */
  attackAnimTimer: number;
  attackAnimKind: WeaponId | null;
  /** Edge-detection scratch state for the interact input. */
  interactWasDown: boolean;
  interactPressed: boolean;
  /** Seconds until this penguin's next field spawn event. */
  spawnTimer: number;
  knockX: number;
  knockY: number;
}

// ---------------------------------------------------------------------------
// Enemies, boss, projectiles, pickups
// ---------------------------------------------------------------------------

export type EnemyType = "flea" | "thief" | "shaman";
export type EnemyState = "chase" | "flee";

export interface Enemy {
  id: number;
  type: EnemyType;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  targetId: number | null;
  /** Flea contact cooldown / thief latch cooldown / shaman cast timer. */
  attackTimer: number;
  fleeTimer: number;
  /** Heat Thief holds stolen heat while fleeing. */
  stealing: boolean;
  /** Shaman is in the 0.5 s cast telegraph. */
  telegraph: boolean;
  knockX: number;
  knockY: number;
  /** Active chill slow and remaining duration. */
  chillFactor: number;
  chillTimer: number;
  /** Seconds this field enemy has been >45 tiles from every penguin. */
  farTimer: number;
  /** Boss adds are exempt from field despawn rules. */
  isAdd: boolean;
}

export type BossState =
  | "intro"
  | "idle"
  | "chargeTelegraph"
  | "charge"
  | "slamTelegraph"
  | "slamRecover"
  | "roar"
  | "dead";

export interface Boss {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  state: BossState;
  stateTimer: number;
  nextActionTimer: number;
  summonTimer: number;
  targetId: number | null;
  actionDirX: number;
  actionDirY: number;
  chargeRemaining: number;
  chargeHitIds: number[];
  roar66: boolean;
  roar33: boolean;
  chillFactor: number;
  chillTimer: number;
}

export type ProjectileTeam = "penguin" | "enemy";

export interface Projectile {
  id: number;
  kind: ProjectileKind;
  team: ProjectileTeam;
  /** Penguin id for penguin attacks; enemy id (or BOSS_TARGET_ID) for enemy attacks. */
  ownerId: number | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  radius: number;
  damage: number;
  knockback: number;
  ttl: number;
  maxTtl: number;
  traveled: number;
  maxRange: number;
  /** Extra enemies this projectile may still pierce (Infinity for the fish). */
  pierceLeft: number;
  /** Entities already hit on this pass; cleared when the fish turns around. */
  hitIds: number[];
  /** Frozen Fish: outbound then returning to the owner. */
  fishPhase: "out" | "back";
  /** Weapon/attack label used for SFX and hit FX. */
  attackKind: WeaponId | "icicle" | "frostball";
  startX: number;
  startY: number;
}

export type GroundItemKind = "offer" | "chest" | "dropped";

export interface GroundItem {
  id: number;
  itemId: ItemId;
  x: number;
  y: number;
  kind: GroundItemKind;
  /** For offers: the penguin this offer is bound to. Otherwise null. */
  ownerId: number | null;
  /** Offers: one group per penguin. Chest items: one group per chest. Dropped: unique. */
  groupId: string;
  chestId: string | null;
}

export interface HeatMote {
  id: number;
  x: number;
  y: number;
  ttl: number;
}

export interface Chest {
  id: string;
  x: number;
  y: number;
  spawnX: number;
  spawnY: number;
  opened: boolean;
  kind: "field" | "interior";
}

// ---------------------------------------------------------------------------
// World layouts
// ---------------------------------------------------------------------------

export type ObstacleKind = "pine" | "rock" | "ice";
export type DecorationKind = "drift" | "twig" | "footprints" | "shard";

export interface Obstacle {
  id: number;
  x: number;
  y: number;
  radius: number;
  kind: ObstacleKind;
  variant: number;
  rotation: number;
}

export interface Decoration {
  id: number;
  x: number;
  y: number;
  kind: DecorationKind;
  variant: number;
  rotation: number;
}

export interface ChestSpot {
  x: number;
  y: number;
  spawnX: number;
  spawnY: number;
}

export interface LegLayout {
  /** Field leg number 1..3. During the boss phase this is the leg-3 layout with igloo = arena centre. */
  leg: number;
  seed: number;
  start: Vec2;
  igloo: Vec2;
  iglooDist: number;
  /** Centre of the circular igloo entry zone (front of the dome, facing the start). */
  door: Vec2;
  fires: Vec2[];
  shelters: Vec2[];
  obstacles: Obstacle[];
  decorations: Decoration[];
  fieldChest: ChestSpot | null;
}

export interface InteriorState {
  width: number;
  height: number;
  /** Personal offer mats around the room centre. */
  mats: Record<number, Vec2>;
  offerSpots: Record<number, Vec2[]>;
  /** Where penguins arrive inside the igloo (bottom side of the room). */
  entry: { x: number; y: number; radius: number };
  /** Arrival position per penguin id, arranged around the bottom entry mat. */
  entrySpots: Record<number, Vec2>;
  /** Exit mat rectangle at the top side of the room. */
  exit: { x: number; y: number; w: number; h: number };
  /** Seconds left on the 10 s exit countdown while a strict majority is in the exit zone. */
  exitTimer: number;
  exitRunning: boolean;
  /** Last whole-second value announced with an exit_timer event (-1 = none yet). */
  exitTickSound: number;
}

// ---------------------------------------------------------------------------
// Run state, events, results
// ---------------------------------------------------------------------------

export type RunPhase = "field" | "igloo_interior" | "collapse" | "boss" | "results";
export type CollapseNext = "field" | "boss";

export interface RunResult {
  victory: boolean;
  /** Seconds from run start to the results screen. */
  runTime: number;
  igloosReached: number;
  kills: number;
}

export type SimEventType =
  | "throw"
  | "snowball_hit"
  | "icicle_cast"
  | "icicle_hit"
  | "shard_cast"
  | "skillet_swing"
  | "skillet_hit"
  | "fish_throw"
  | "fish_hit"
  | "slush_cast"
  | "enemy_hit"
  | "flea_die"
  | "thief_steal"
  | "thief_die"
  | "shaman_cast"
  | "frostball_hit"
  | "shaman_die"
  | "heat_mote"
  | "boss_roar"
  | "boss_charge"
  | "boss_slam"
  | "boss_summon"
  | "storm_surge"
  | "boss_die"
  | "pickup"
  | "swap"
  | "chest_open"
  | "exit_timer"
  | "exit_fire"
  | "collapse"
  | "downed"
  | "frozen"
  | "thaw"
  | "freeze_warning"
  | "carry"
  | "drop"
  | "victory"
  | "wipe";

export interface SimEvent {
  id: number;
  type: SimEventType;
  /** Ground world coordinates of the cue. */
  x: number;
  y: number;
  a?: number;
  b?: number;
}

export interface RunState {
  seed: number;
  tick: number;
  /** Total run time in seconds (stops at results). */
  time: number;
  phase: RunPhase;
  /** Field leg 1..3. Stays 3 during the boss fight. */
  leg: number;
  /** Seconds elapsed in the current field leg (or boss fight). */
  legTime: number;
  rng: Rng;
  penguins: Penguin[];
  enemies: Enemy[];
  projectiles: Projectile[];
  groundItems: GroundItem[];
  motes: HeatMote[];
  chests: Chest[];
  layout: LegLayout;
  interior: InteriorState | null;
  boss: Boss | null;
  bossFires: Vec2[] | null;
  /** Positions of igloos destroyed on previous legs (visual wreckage). */
  wrecks: Vec2[];
  collapseTimer: number;
  collapseNext: CollapseNext | null;
  /** Field spawn hysteresis: true while live field enemies >= 300. */
  spawnBlocked: boolean;
  igloosReached: number;
  kills: number;
  nextId: number;
  nextEventId: number;
  result: RunResult | null;
  inputs: Record<number, PlayerInput>;
}

// Special target id used when a projectile hits the boss.
export const BOSS_TARGET_ID = -1;
