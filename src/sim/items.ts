/**
 * The 18-item catalog, set bonuses and derived penguin stats (docs/spec.md §5.3,
 * docs/requirements.md §3.1). Pure data + pure functions.
 */

import { MAX_HEAT, SHELTER_REGEN, FIRE_REGEN, BASE_MOVE_SPEED } from "./constants";
import type {
  AttackSpec,
  Equipment,
  ItemComparison,
  ItemDef,
  ItemId,
  ItemSet,
  ItemStats,
  Slot,
  WeaponId,
} from "./types";

export const SLOT_ORDER: readonly Slot[] = ["head", "neck", "hands", "body", "feet"];

export const SLOT_LABELS: Record<Slot, string> = {
  head: "Head",
  neck: "Neck",
  hands: "Hands",
  body: "Body",
  feet: "Feet",
};

export const SET_NAMES: Record<ItemSet, string> = {
  warm: "Warm",
  frost: "Frost",
  flurry: "Flurry",
};

export const SET_BONUS_NAMES: Record<ItemSet, string> = {
  warm: "Toasty",
  frost: "Deep Freeze",
  flurry: "Blizzard Volley",
};

export const SET_BONUS_TEXT: Record<ItemSet, string> = {
  warm: "2 pieces: heat drain −20%",
  frost: "2 pieces: every attack chills (25% slower for 1.5 s; half on boss)",
  flurry: "2 pieces: every 5th basic attack launches 2 extra copies (±15°)",
};

export const SET_COLORS: Record<ItemSet, string> = {
  warm: "#ffb347",
  frost: "#7fd8ff",
  flurry: "#4be0c0",
};

export const ITEMS: readonly ItemDef[] = [
  // ------------------------------------------------------------------ Warm
  {
    id: "bobble_beanie",
    name: "Bobble Beanie",
    slot: "head",
    set: "warm",
    effect: "Heat drain −8%",
    flavor: "The pom-pom bobs with every waddle.",
  },
  {
    id: "warm_scarf",
    name: "Warm Scarf",
    slot: "neck",
    set: "warm",
    effect: "Heat drain −10%",
    flavor: "Knitted by a very patient grandma penguin.",
  },
  {
    id: "wool_mittens",
    name: "Wool Mittens",
    slot: "hands",
    set: "warm",
    effect: "Snowballs +30% size and +15% damage",
    flavor: "Perfect for packing the fluffiest snowball.",
  },
  {
    id: "hot_skillet",
    name: "Hot Skillet",
    slot: "hands",
    set: "warm",
    weapon: "hot_skillet",
    effect: "Weapon: heavy 180° bonk, 18 dmg, huge knockback",
    flavor: "Breakfast is served. Loudly.",
  },
  {
    id: "chunky_sweater",
    name: "Chunky Sweater",
    slot: "body",
    set: "warm",
    effect: "Heat recovery +25%",
    flavor: "So cosy it has its own microclimate.",
  },
  {
    id: "toasty_slippers",
    name: "Toasty Slippers",
    slot: "feet",
    set: "warm",
    effect: "Heat recovery +15%",
    flavor: "Little toasted marshmallows for your toes.",
  },
  // ----------------------------------------------------------------- Frost
  {
    id: "ice_crown",
    name: "Ice Crown",
    slot: "head",
    set: "frost",
    effect: "Icicle attacks +30% fire rate",
    flavor: "Heavy is the head that wears the icicles.",
  },
  {
    id: "icicle_necklace",
    name: "Icicle Necklace",
    slot: "neck",
    set: "frost",
    effect: "Auto-fires a piercing icicle every ~1.5 s",
    flavor: "A tasteful accessory. Slightly pointy.",
  },
  {
    id: "frostbite_gauntlet",
    name: "Frostbite Gauntlet",
    slot: "hands",
    set: "frost",
    weapon: "frostbite_gauntlet",
    effect: "Weapon: fan of 3 ice shards, 7 dmg each",
    flavor: "High five at your own risk.",
  },
  {
    id: "frozen_fish",
    name: "Frozen Fish",
    slot: "hands",
    set: "frost",
    weapon: "frozen_fish",
    effect: "Weapon: boomerang fish, 12 dmg, pierces everything",
    flavor: "Catch and release. Catch and release.",
  },
  {
    id: "glacier_vest",
    name: "Glacier Vest",
    slot: "body",
    set: "frost",
    effect: "Your attacks chill enemies 20% for 1 s",
    flavor: "Business casual, but freezing.",
  },
  {
    id: "ice_skates",
    name: "Ice Skates",
    slot: "feet",
    set: "frost",
    effect: "Movement speed +15%",
    flavor: "Glide past trouble with style.",
  },
  // ---------------------------------------------------------------- Flurry
  {
    id: "trapper_cap",
    name: "Trapper Cap",
    slot: "head",
    set: "flurry",
    effect: "Attack rate +15%",
    flavor: "Ear flaps flapping means business.",
  },
  {
    id: "snowflake_charm",
    name: "Snowflake Charm",
    slot: "neck",
    set: "flurry",
    effect: "All projectile attacks pierce +1 enemy",
    flavor: "A tiny snowflake with big ambitions.",
  },
  {
    id: "pitching_glove",
    name: "Pitching Glove",
    slot: "hands",
    set: "flurry",
    effect: "Attack rate +25%",
    flavor: "Wind-up, release, napkin.",
  },
  {
    id: "slush_slinger",
    name: "Slush Slinger",
    slot: "hands",
    set: "flurry",
    weapon: "slush_slinger",
    effect: "Weapon: fast 3-pellet cone, 5 dmg each",
    flavor: "Point in the general direction of trouble.",
  },
  {
    id: "snowmans_coat",
    name: "Snowman's Coat",
    slot: "body",
    set: "flurry",
    effect: "Snowballs +25% damage and knockback",
    flavor: "Borrowed from a snowman who won't miss it.",
  },
  {
    id: "springy_snowshoes",
    name: "Springy Snowshoes",
    slot: "feet",
    set: "flurry",
    effect: "Movement speed +10%",
    flavor: "Boing. Boing. Very efficient boing.",
  },
];

export const ITEM_IDS: readonly ItemId[] = ITEMS.map((item) => item.id);

export const ITEM_BY_ID: Record<ItemId, ItemDef> = Object.fromEntries(
  ITEMS.map((item) => [item.id, item]),
) as Record<ItemId, ItemDef>;

export function getItem(id: ItemId): ItemDef {
  return ITEM_BY_ID[id];
}

export function isItemId(value: string): value is ItemId {
  return value in ITEM_BY_ID;
}

export function createEmptyEquipment(): Equipment {
  return { head: null, neck: null, hands: null, body: null, feet: null };
}

export function equippedItemIds(equipment: Equipment): ItemId[] {
  const ids: ItemId[] = [];
  for (const slot of SLOT_ORDER) {
    const id = equipment[slot];
    if (id) ids.push(id);
  }
  return ids;
}

export interface SetCount {
  set: ItemSet;
  count: number;
  active: boolean;
}

/** Counts equipped pieces per set, in deterministic Warm → Frost → Flurry order. */
export function setCounts(equipment: Equipment): SetCount[] {
  const counts: Record<ItemSet, number> = { warm: 0, frost: 0, flurry: 0 };
  for (const id of equippedItemIds(equipment)) {
    counts[getItem(id).set] += 1;
  }
  return (["warm", "frost", "flurry"] as const).map((set) => ({
    set,
    count: counts[set],
    active: counts[set] >= 2,
  }));
}

export function activeSets(equipment: Equipment): ItemSet[] {
  return setCounts(equipment)
    .filter((entry) => entry.active)
    .map((entry) => entry.set);
}

/** Aggregates all equipped item effects and 2-piece set bonuses (docs/spec.md §5.3). */
export function computeStats(equipment: Equipment): ItemStats {
  const stats: ItemStats = {
    drainMult: 1,
    regenMult: 1,
    moveMult: 1,
    attackRateMult: 1,
    icicleRateMult: 1,
    snowballRadiusMult: 1,
    snowballDamageMult: 1,
    snowballKnockbackMult: 1,
    pierceBonus: 0,
    icicleEnabled: false,
    weapon: "snowball",
    chillFactor: 0,
    chillDuration: 0,
    sets: [],
  };

  const sets = activeSets(equipment);
  stats.sets = sets;
  let hasGlacierVest = false;

  for (const id of equippedItemIds(equipment)) {
    const item = getItem(id);
    switch (id) {
      case "bobble_beanie":
        stats.drainMult *= 0.92;
        break;
      case "warm_scarf":
        stats.drainMult *= 0.9;
        break;
      case "wool_mittens":
        stats.snowballRadiusMult *= 1.3;
        stats.snowballDamageMult *= 1.15;
        break;
      case "hot_skillet":
        stats.weapon = "hot_skillet";
        break;
      case "chunky_sweater":
        stats.regenMult *= 1.25;
        break;
      case "toasty_slippers":
        stats.regenMult *= 1.15;
        break;
      case "ice_crown":
        stats.icicleRateMult *= 1.3;
        break;
      case "icicle_necklace":
        stats.icicleEnabled = true;
        break;
      case "frostbite_gauntlet":
        stats.weapon = "frostbite_gauntlet";
        break;
      case "frozen_fish":
        stats.weapon = "frozen_fish";
        break;
      case "glacier_vest":
        hasGlacierVest = true;
        break;
      case "ice_skates":
        stats.moveMult *= 1.15;
        break;
      case "trapper_cap":
        stats.attackRateMult *= 1.15;
        break;
      case "snowflake_charm":
        stats.pierceBonus += 1;
        break;
      case "pitching_glove":
        stats.attackRateMult *= 1.25;
        break;
      case "slush_slinger":
        stats.weapon = "slush_slinger";
        break;
      case "snowmans_coat":
        stats.snowballDamageMult *= 1.25;
        stats.snowballKnockbackMult *= 1.25;
        break;
      case "springy_snowshoes":
        stats.moveMult *= 1.1;
        break;
    }
    void item;
  }

  if (sets.includes("warm")) {
    stats.drainMult *= 0.8; // Toasty
  }
  if (hasGlacierVest) {
    stats.chillFactor = 0.2;
    stats.chillDuration = 1.0;
  }
  if (sets.includes("frost")) {
    // Deep Freeze replaces Glacier Vest's 20% / 1 s with 25% / 1.5 s.
    stats.chillFactor = 0.25;
    stats.chillDuration = 1.5;
  }

  return stats;
}

export function getMoveSpeed(stats: ItemStats, carrying: boolean): number {
  return BASE_MOVE_SPEED * stats.moveMult * (carrying ? 0.6 : 1);
}

export function getFireRegen(stats: ItemStats): number {
  return FIRE_REGEN * stats.regenMult;
}

export function getShelterRegen(stats: ItemStats): number {
  return SHELTER_REGEN * stats.regenMult;
}

/** Effective basic attack (default snowball or equipped weapon) for a penguin's stats. */
export function getBasicAttack(stats: ItemStats): AttackSpec {
  const rateMult = stats.attackRateMult;
  switch (stats.weapon) {
    case "hot_skillet":
      return {
        kind: "melee",
        weapon: "hot_skillet",
        range: 2.3,
        rate: 0.9 * rateMult,
        damage: 18,
        speed: 0,
        pierce: 0, // melee is unaffected by pierce
        radius: 0,
        knockback: 8,
        count: 1,
        spreadDeg: 0,
        meleeArc: Math.PI,
        boomerang: false,
      };
    case "frostbite_gauntlet":
      return {
        kind: "shard",
        weapon: "frostbite_gauntlet",
        range: 5.5,
        rate: 1.4 * rateMult,
        damage: 7,
        speed: 14,
        pierce: stats.pierceBonus,
        radius: 0.25,
        knockback: 0,
        count: 3,
        spreadDeg: 36,
        meleeArc: 0,
        boomerang: false,
      };
    case "frozen_fish":
      return {
        kind: "fish",
        weapon: "frozen_fish",
        range: 7,
        rate: 1.0 * rateMult,
        damage: 12,
        speed: 11,
        pierce: Number.POSITIVE_INFINITY,
        radius: 0.45,
        knockback: 0,
        count: 1,
        spreadDeg: 0,
        meleeArc: 0,
        boomerang: true,
      };
    case "slush_slinger":
      return {
        kind: "slush",
        weapon: "slush_slinger",
        range: 5,
        rate: 2.8 * rateMult,
        damage: 5,
        speed: 15,
        pierce: stats.pierceBonus,
        radius: 0.28,
        knockback: 0,
        count: 3,
        spreadDeg: 24,
        meleeArc: 0,
        boomerang: false,
      };
    case "snowball":
    default:
      return {
        kind: "snowball",
        weapon: "snowball",
        range: 9,
        rate: 1.6 * rateMult,
        damage: 10 * stats.snowballDamageMult,
        speed: 16,
        pierce: stats.pierceBonus,
        radius: 0.35 * stats.snowballRadiusMult,
        knockback: 2.5 * stats.snowballKnockbackMult,
        count: 1,
        spreadDeg: 0,
        meleeArc: 0,
        boomerang: false,
      };
  }
}

/** Secondary icicle attack, or null when Icicle Necklace is not equipped. */
export function getIcicleAttack(stats: ItemStats): AttackSpec | null {
  if (!stats.icicleEnabled) return null;
  return {
    kind: "icicle",
    weapon: "icicle",
    range: 10,
    rate: (1 / 1.5) * stats.attackRateMult * stats.icicleRateMult,
    damage: 12,
    speed: 18,
    pierce: 1 + stats.pierceBonus,
    radius: 0.3,
    knockback: 0,
    count: 1,
    spreadDeg: 0,
    meleeArc: 0,
    boomerang: false,
  };
}

export function icicleInterval(stats: ItemStats): number {
  const attack = getIcicleAttack(stats);
  return attack ? 1 / attack.rate : Number.POSITIVE_INFINITY;
}

export function basicInterval(stats: ItemStats): number {
  return 1 / getBasicAttack(stats).rate;
}

/** Card comparison data for inspecting a ground item (swap warning + set info). */
export function comparePickup(equipment: Equipment, itemId: ItemId): ItemComparison {
  const item = getItem(itemId);
  const replacedId = equipment[item.slot];
  const replaces = replacedId ? getItem(replacedId) : null;
  const before = activeSets(equipment);
  const next: Equipment = { ...equipment, [item.slot]: itemId };
  const after = activeSets(next);
  const completesSet = after.includes(item.set) && !before.includes(item.set) ? item.set : null;
  let breaksSet: ItemSet | null = null;
  if (
    replaces &&
    replaces.set !== item.set &&
    before.includes(replaces.set) &&
    !after.includes(replaces.set)
  ) {
    breaksSet = replaces.set;
  }
  return {
    item,
    replaces,
    slotEmpty: replacedId === null,
    completesSet,
    breaksSet,
  };
}

/** Item definitions whose slot is currently empty (for igloo offer generation). */
export function emptySlotPool(equipment: Equipment): ItemDef[] {
  return ITEMS.filter((item) => equipment[item.slot] === null);
}

export function filledSlotPool(equipment: Equipment): ItemDef[] {
  return ITEMS.filter((item) => equipment[item.slot] !== null);
}

/** The display name used on cards for the current weapon. */
export const WEAPON_NAMES: Record<WeaponId, string> = {
  snowball: "Snowball",
  hot_skillet: "Hot Skillet",
  frostbite_gauntlet: "Frostbite Gauntlet",
  frozen_fish: "Frozen Fish",
  slush_slinger: "Slush Slinger",
};

export const FROSTBITE_MAX = MAX_HEAT * 0.75;
