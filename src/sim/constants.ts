/** Core simulation and networking constants shared by host and guests (docs/spec.md §5). */

export const TICK_HZ = 30;
export const SNAPSHOT_HZ = 15;
export const INPUT_HZ = 20;

export const TICK_MS = 1000 / TICK_HZ;
/** Fixed simulation step in seconds. */
export const STEP_DT = 1 / TICK_HZ;
export const SNAPSHOT_EVERY_TICKS = TICK_HZ / SNAPSHOT_HZ;

export const MAX_PENGUINS = 6;
export const MAX_HEAT = 100;
export const FROSTBITE_MAX_HEAT = 75;

/** Legs of a run: three snowfield treks, then the boss. */
export const FIELD_LEGS = 3;
export const TOTAL_LEGS = FIELD_LEGS + 1;

// ---------------------------------------------------------------------------
// Penguin movement, heat, cold
// ---------------------------------------------------------------------------

export const PENGUIN_RADIUS = 0.45;
export const BASE_MOVE_SPEED = 2.6;
export const CARRY_SPEED_MULT = 0.6;

export const BASE_DRAIN = 1.6;
/** Heat drain step per field leg, indexed by leg (1..3). Boss uses 1.3 too. */
export const LEG_STEP = [0, 1.0, 1.15, 1.3] as const;
export const BOSS_LEG_STEP = 1.3;
export const RAMP_RATE = 0.008;
export const DIST_FACTOR_MIN = 0.75;
export const DIST_FACTOR_MAX = 3.0;
export const DIST_FACTOR_COEF = 0.75;

export const FIRE_RADIUS = 3.0;
export const FIRE_REGEN = 8;
export const SHELTER_RADIUS = 2.5;
export const SHELTER_REGEN = 5;

export const THAW_RANGE = 1.2;
export const THAW_TIME = 1.5;
export const THAW_HEAT_FRACTION = 0.3;

// ---------------------------------------------------------------------------
// Interaction ranges
// ---------------------------------------------------------------------------

export const ITEM_PICKUP_RANGE = 0.9;
export const CHEST_RANGE = 1.0;
export const FROZEN_PICKUP_RANGE = 1.0;
export const MOTE_PICKUP_RANGE = 0.8;
export const MOTE_HEAL = 10;
export const MOTE_TTL = 20;

// ---------------------------------------------------------------------------
// World generation
// ---------------------------------------------------------------------------

export const LEG_DISTANCE = 78;
export const LEG_DISTANCE_MIN = 0.9;
export const LEG_DISTANCE_MAX = 1.1;

export const IGLOO_RADIUS = 2.2;
/** Solid collision radius of the igloo dome during a field leg. */
export const IGLOO_COLLISION_RADIUS = 2.2;
export const DOOR_RADIUS = 1.6;
/** Distance from the igloo centre to the centre of the door zone, toward the leg start. */
export const DOOR_OFFSET = 2.6;

export const CAMPFIRE_MIN = 2;
export const CAMPFIRE_MAX = 4;
export const CAMPFIRE_T_JITTER = 0.35;
export const CAMPFIRE_LATERAL_MIN = 8;
export const CAMPFIRE_LATERAL_MAX = 18;
export const CAMPFIRE_SPACING = 10;
export const CAMPFIRE_EDGE_CLEARANCE = 9;

export const SHELTER_MIN = 1;
export const SHELTER_MAX = 2;
export const SHELTER_T_MIN = 0.3;
export const SHELTER_T_MAX = 0.7;
export const SHELTER_LATERAL_MIN = 10;
export const SHELTER_LATERAL_MAX = 20;
export const SHELTER_SPACING = 10;
export const SHELTER_EDGE_CLEARANCE = 9;
export const SHELTER_FIRE_CLEARANCE = 10;
export const CHEST_CHANCE = 0.6;

export const OBSTACLE_MIN = 28;
export const OBSTACLE_MAX = 40;
export const OBSTACLE_RADIUS_MIN = 0.7;
export const OBSTACLE_RADIUS_MAX = 1.4;
export const OBSTACLE_LATERAL = 28;
export const OBSTACLE_EDGE_CLEARANCE = 8;
export const OBSTACLE_POI_CLEARANCE = 6;
export const OBSTACLE_SPACING = 2.5;

export const DECORATION_MIN = 150;
export const DECORATION_MAX = 250;
export const DECORATION_LATERAL = 40;

export const INTERIOR_WIDTH = 16;
export const INTERIOR_HEIGHT = 11;
export const EXIT_COUNTDOWN = 10;
export const COLLAPSE_TIME = 2.2;
export const OFFER_COUNT = 3;
export const OFFER_EMPTY_CHANCE = 0.75;
export const OFFER_DISTANCE_FROM_MAT = 1.2;
export const CHEST_ITEM_COUNT = 2;
export const CHEST_SPAWN_DISTANCE = 1.0;
export const ROOM_CHEST = { x: 8, y: 0.95 } as const;
export const ROOM_CHEST_SPAWN = { x: 8, y: 2.0 } as const;
/** Players enter the igloo interior from the bottom (south) side of the room... */
export const ROOM_ENTRY = { x: 11.8, y: 9.3, radius: 1.6 } as const;
/** ...and leave through the exit mat at the top (north) side. */
export const ROOM_EXIT = { x: 1.5, y: 2.0, w: 2.4, h: 1.4 } as const;

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------

export const ENEMY_RADIUS = 0.4;
export const KNOCKBACK_HALF_LIFE = 0.12;

export const FLEA_HP = 20;
export const FLEA_SPEED = 1.56;
export const FLEA_CONTACT_COOLDOWN = 0.8;
export const FLEA_DAMAGE = 6;
export const FLEA_KNOCKBACK = 5;

export const THIEF_HP = 40;
export const THIEF_SPEED = 3.25;
export const THIEF_LATCH_COOLDOWN = 2.0;
export const THIEF_DAMAGE = 15;
export const THIEF_KNOCKBACK = 4;
export const THIEF_FLEE_TIME = 2.5;

export const SHAMAN_HP = 80;
export const SHAMAN_SPEED = 1.3;
export const SHAMAN_RANGE_MIN = 6;
export const SHAMAN_RANGE_MAX = 8;
export const SHAMAN_CAST_INTERVAL = 2.5;
export const SHAMAN_TELEGRAPH = 0.5;
export const SHAMAN_FROSTBALL_SPEED = 8;
export const SHAMAN_FROSTBALL_TTL = 2.5;
export const SHAMAN_FROSTBALL_DAMAGE = 10;
export const SHAMAN_FROSTBALL_KNOCKBACK = 6;
export const SHAMAN_FROSTBALL_RADIUS = 0.35;

export const SPAWN_RING_RADIUS = 18;
export const SPAWN_MIN_INTERVAL = 0.6;
export const SPAWN_BASE_INTERVAL = 2.2;
export const SPAWN_INTERVAL_RAMP = 0.025;
export const SPAWN_OBSTACLE_PAD = 0.5;
export const SPAWN_IGLOO_CLEARANCE = 3;
export const SPAWN_ATTEMPTS = 8;
export const SPAWN_FAR_DISTANCE = 45;
export const SPAWN_FAR_TIME = 3;
export const LIVE_ENEMY_PAUSE = 300;
export const LIVE_ENEMY_RESUME = 270;

// ---------------------------------------------------------------------------
// Boss: Colossus ("Big Frost")
// ---------------------------------------------------------------------------

export const BOSS_HP = 600;
export const BOSS_SPEED = 1.8;
export const BOSS_RADIUS = 1.5;
export const BOSS_INTRO_TIME = 1.5;
export const BOSS_ARENA_RADIUS = 12;
export const BOSS_PENGUIN_CLAMP = 11.5;
export const BOSS_CLAMP = 11;
export const BOSS_FIRE_OFFSET = 9.5;
export const BOSS_ACTION_MIN = 6;
export const BOSS_ACTION_MAX = 8;
export const BOSS_CHARGE_TELEGRAPH = 1.0;
export const BOSS_CHARGE_SPEED = 11;
export const BOSS_CHARGE_DISTANCE = 8;
export const BOSS_CHARGE_DAMAGE = 20;
export const BOSS_CHARGE_KNOCKBACK = 14;
export const BOSS_SLAM_TELEGRAPH = 0.9;
export const BOSS_SLAM_RECOVER = 0.35;
export const BOSS_SLAM_RADIUS = 3.5;
export const BOSS_SLAM_DAMAGE = 12;
export const BOSS_SLAM_KNOCKBACK = 9;
export const BOSS_SUMMON_INTERVAL = 15;
export const BOSS_ROAR_TIME = 5;
export const BOSS_ROAR_THRESHOLD_HIGH = 0.66;
export const BOSS_ROAR_THRESHOLD_LOW = 0.33;
export const BOSS_CHILL_MULT = 0.5;

export const COLORS = [
  0xff7ad9, // aurora pink
  0x4be0c0, // aurora teal
  0xffb347, // firelight
  0x9b6bff, // aurora violet
  0x7fd8ff, // ice
  0xffe08a, // warm glow
] as const;
