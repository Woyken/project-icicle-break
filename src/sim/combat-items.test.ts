import { describe, expect, it } from "vite-plus/test";
import { BASE_MOVE_SPEED } from "./constants";
import {
  activeSets,
  basicInterval,
  computeStats,
  createEmptyEquipment,
  getBasicAttack,
  getFireRegen,
  getIcicleAttack,
  getMoveSpeed,
  getShelterRegen,
  icicleInterval,
  setCounts,
} from "./items";
import type { Equipment, ItemId, Slot } from "./types";

function equip(partial: Partial<Record<Slot, ItemId>>): Equipment {
  return { ...createEmptyEquipment(), ...partial };
}

function only(id: ItemId): Equipment {
  // Every item passes through a slot lookup so single-item tests never activate a set.
  const slot = (
    {
      bobble_beanie: "head",
      warm_scarf: "neck",
      wool_mittens: "hands",
      hot_skillet: "hands",
      chunky_sweater: "body",
      toasty_slippers: "feet",
      ice_crown: "head",
      icicle_necklace: "neck",
      frostbite_gauntlet: "hands",
      frozen_fish: "hands",
      glacier_vest: "body",
      ice_skates: "feet",
      trapper_cap: "head",
      snowflake_charm: "neck",
      pitching_glove: "hands",
      slush_slinger: "hands",
      snowmans_coat: "body",
      springy_snowshoes: "feet",
    } as const satisfies Record<ItemId, Slot>
  )[id];
  return equip({ [slot]: id });
}

describe("the 18 equipment items", () => {
  describe("Warm items", () => {
    it("Bobble Beanie: heat drain × 0.92", () => {
      const stats = computeStats(only("bobble_beanie"));
      expect(stats.drainMult).toBeCloseTo(0.92, 10);
      expect(stats.sets).toEqual([]);
    });

    it("Warm Scarf: heat drain × 0.90", () => {
      const stats = computeStats(only("warm_scarf"));
      expect(stats.drainMult).toBeCloseTo(0.9, 10);
      expect(stats.sets).toEqual([]);
    });

    it("Wool Mittens: snowball radius × 1.30 and damage × 1.15", () => {
      const stats = computeStats(only("wool_mittens"));
      expect(stats.snowballRadiusMult).toBeCloseTo(1.3, 10);
      expect(stats.snowballDamageMult).toBeCloseTo(1.15, 10);
      const attack = getBasicAttack(stats);
      expect(attack.kind).toBe("snowball");
      expect(attack.radius).toBeCloseTo(0.35 * 1.3, 10);
      expect(attack.damage).toBeCloseTo(10 * 1.15, 10);
      expect(attack.knockback).toBeCloseTo(2.5, 10);
      // Other weapons are untouched by snowball-only multipliers.
      const gauntlet = computeStats(equip({ hands: "frostbite_gauntlet" }));
      expect(getBasicAttack(gauntlet).damage).toBe(7);
    });

    it("Hot Skillet: replaces the basic attack with a 180° melee arc", () => {
      const stats = computeStats(only("hot_skillet"));
      expect(stats.weapon).toBe("hot_skillet");
      const attack = getBasicAttack(stats);
      expect(attack.kind).toBe("melee");
      expect(attack.weapon).toBe("hot_skillet");
      expect(attack.range).toBe(2.3);
      expect(attack.rate).toBeCloseTo(0.9, 10);
      expect(attack.damage).toBe(18);
      expect(attack.knockback).toBe(8);
      expect(attack.meleeArc).toBeCloseTo(Math.PI, 10);
      expect(attack.pierce).toBe(0);
      expect(attack.count).toBe(1);
    });

    it("Chunky Sweater: heat recovery × 1.25", () => {
      const stats = computeStats(only("chunky_sweater"));
      expect(stats.regenMult).toBeCloseTo(1.25, 10);
      expect(getFireRegen(stats)).toBeCloseTo(8 * 1.25, 10);
      expect(getShelterRegen(stats)).toBeCloseTo(5 * 1.25, 10);
    });

    it("Toasty Slippers: heat recovery × 1.15", () => {
      const stats = computeStats(only("toasty_slippers"));
      expect(stats.regenMult).toBeCloseTo(1.15, 10);
      expect(getFireRegen(stats)).toBeCloseTo(9.2, 10);
      expect(getShelterRegen(stats)).toBeCloseTo(5.75, 10);
    });
  });

  describe("Frost items", () => {
    it("Ice Crown: icicle rate × 1.3 (with Icicle Necklace enabled)", () => {
      const stats = computeStats(only("ice_crown"));
      expect(stats.icicleRateMult).toBeCloseTo(1.3, 10);
      // Alone it does not enable the icicle.
      expect(getIcicleAttack(stats)).toBeNull();

      const withNecklace = computeStats(equip({ head: "ice_crown", neck: "icicle_necklace" }));
      const icicle = getIcicleAttack(withNecklace);
      expect(icicle).not.toBeNull();
      expect(icicle?.rate).toBeCloseTo((1 / 1.5) * 1.3, 10);
      expect(icicleInterval(withNecklace)).toBeCloseTo(1.5 / 1.3, 10);
    });

    it("Icicle Necklace: enables the piercing secondary icicle attack", () => {
      const stats = computeStats(only("icicle_necklace"));
      expect(stats.icicleEnabled).toBe(true);
      const icicle = getIcicleAttack(stats);
      expect(icicle).not.toBeNull();
      expect(icicle?.kind).toBe("icicle");
      expect(icicle?.weapon).toBe("icicle");
      expect(icicle?.range).toBe(10);
      expect(icicle?.rate).toBeCloseTo(1 / 1.5, 10);
      expect(icicle?.damage).toBe(12);
      expect(icicle?.speed).toBe(18);
      expect(icicle?.pierce).toBe(1);
      expect(icicle?.radius).toBe(0.3);
      expect(icicle?.count).toBe(1);
      // No necklace → no icicle.
      expect(getIcicleAttack(computeStats(createEmptyEquipment()))).toBeNull();
    });

    it("Frostbite Gauntlet: replaces basic with a 3-shard fan", () => {
      const stats = computeStats(only("frostbite_gauntlet"));
      expect(stats.weapon).toBe("frostbite_gauntlet");
      const attack = getBasicAttack(stats);
      expect(attack.kind).toBe("shard");
      expect(attack.weapon).toBe("frostbite_gauntlet");
      expect(attack.range).toBe(5.5);
      expect(attack.rate).toBeCloseTo(1.4, 10);
      expect(attack.damage).toBe(7);
      expect(attack.speed).toBe(14);
      expect(attack.radius).toBe(0.25);
      expect(attack.count).toBe(3);
      expect(attack.spreadDeg).toBe(36);
      expect(attack.pierce).toBe(0);
      expect(attack.boomerang).toBe(false);
    });

    it("Frozen Fish: replaces basic with an infinite-pierce boomerang", () => {
      const stats = computeStats(only("frozen_fish"));
      expect(stats.weapon).toBe("frozen_fish");
      const attack = getBasicAttack(stats);
      expect(attack.kind).toBe("fish");
      expect(attack.weapon).toBe("frozen_fish");
      expect(attack.range).toBe(7);
      expect(attack.rate).toBeCloseTo(1.0, 10);
      expect(attack.damage).toBe(12);
      expect(attack.speed).toBe(11);
      expect(attack.pierce).toBe(Number.POSITIVE_INFINITY);
      expect(attack.radius).toBe(0.45);
      expect(attack.knockback).toBe(0);
      expect(attack.count).toBe(1);
      expect(attack.boomerang).toBe(true);
    });

    it("Glacier Vest: attacks chill 20% for 1 s (without the Frost set)", () => {
      const stats = computeStats(only("glacier_vest"));
      expect(stats.sets).toEqual([]);
      expect(stats.chillFactor).toBeCloseTo(0.2, 10);
      expect(stats.chillDuration).toBeCloseTo(1.0, 10);
    });

    it("Ice Skates: movement speed × 1.15 (and × 0.6 while carrying)", () => {
      const stats = computeStats(only("ice_skates"));
      expect(stats.moveMult).toBeCloseTo(1.15, 10);
      expect(getMoveSpeed(stats, false)).toBeCloseTo(BASE_MOVE_SPEED * 1.15, 10);
      expect(getMoveSpeed(stats, true)).toBeCloseTo(BASE_MOVE_SPEED * 1.15 * 0.6, 10);
    });
  });

  describe("Flurry items", () => {
    it("Trapper Cap: attack rate × 1.15 for basic and icicle", () => {
      const stats = computeStats(equip({ head: "trapper_cap", neck: "icicle_necklace" }));
      expect(stats.attackRateMult).toBeCloseTo(1.15, 10);
      expect(getBasicAttack(stats).rate).toBeCloseTo(1.6 * 1.15, 10);
      expect(basicInterval(stats)).toBeCloseTo(1 / (1.6 * 1.15), 10);
      const icicle = getIcicleAttack(stats);
      expect(icicle?.rate).toBeCloseTo((1 / 1.5) * 1.15, 10);
    });

    it("Snowflake Charm: +1 pierce on every projectile attack, not melee", () => {
      const stats = computeStats(only("snowflake_charm"));
      expect(stats.pierceBonus).toBe(1);
      // Snowball: base 0 + 1.
      const snowball = computeStats(equip({ neck: "snowflake_charm" }));
      expect(getBasicAttack(snowball).pierce).toBe(1);
      // Gauntlet and slinger: base 0 + 1.
      expect(
        getBasicAttack(
          computeStats(equip({ neck: "snowflake_charm", hands: "frostbite_gauntlet" })),
        ).pierce,
      ).toBe(1);
      expect(
        getBasicAttack(computeStats(equip({ neck: "snowflake_charm", hands: "slush_slinger" })))
          .pierce,
      ).toBe(1);
      // Fish stays infinite.
      expect(
        getBasicAttack(computeStats(equip({ neck: "snowflake_charm", hands: "frozen_fish" })))
          .pierce,
      ).toBe(Number.POSITIVE_INFINITY);
      // Icicle: base 1 + 1. Snowflake Charm shares the neck slot with Icicle Necklace,
      // so verify the combined stats directly.
      const icicleStats = { ...stats, icicleEnabled: true };
      expect(getIcicleAttack(icicleStats)?.pierce).toBe(2);
      // Melee ignores pierce.
      expect(
        getBasicAttack(computeStats(equip({ neck: "snowflake_charm", hands: "hot_skillet" })))
          .pierce,
      ).toBe(0);
    });

    it("Pitching Glove: attack rate × 1.25 for basic and icicle", () => {
      const stats = computeStats(equip({ hands: "pitching_glove", neck: "icicle_necklace" }));
      expect(stats.attackRateMult).toBeCloseTo(1.25, 10);
      expect(getBasicAttack(stats).rate).toBeCloseTo(1.6 * 1.25, 10);
      expect(getIcicleAttack(stats)?.rate).toBeCloseTo((1 / 1.5) * 1.25, 10);
    });

    it("Slush Slinger: replaces basic with a fast 3-pellet cone", () => {
      const stats = computeStats(only("slush_slinger"));
      expect(stats.weapon).toBe("slush_slinger");
      const attack = getBasicAttack(stats);
      expect(attack.kind).toBe("slush");
      expect(attack.weapon).toBe("slush_slinger");
      expect(attack.range).toBe(5);
      expect(attack.rate).toBeCloseTo(2.8, 10);
      expect(attack.damage).toBe(5);
      expect(attack.speed).toBe(15);
      expect(attack.radius).toBe(0.28);
      expect(attack.count).toBe(3);
      expect(attack.spreadDeg).toBe(24);
      expect(attack.pierce).toBe(0);
    });

    it("Snowman's Coat: snowball damage and knockback × 1.25", () => {
      const stats = computeStats(only("snowmans_coat"));
      expect(stats.snowballDamageMult).toBeCloseTo(1.25, 10);
      expect(stats.snowballKnockbackMult).toBeCloseTo(1.25, 10);
      const attack = getBasicAttack(stats);
      expect(attack.damage).toBeCloseTo(12.5, 10);
      expect(attack.knockback).toBeCloseTo(3.125, 10);
      // Only snowballs are boosted.
      const gauntlet = computeStats(equip({ body: "snowmans_coat", hands: "frostbite_gauntlet" }));
      expect(getBasicAttack(gauntlet).damage).toBe(7);
    });

    it("Springy Snowshoes: movement speed × 1.10 (and × 0.6 while carrying)", () => {
      const stats = computeStats(only("springy_snowshoes"));
      expect(stats.moveMult).toBeCloseTo(1.1, 10);
      expect(getMoveSpeed(stats, false)).toBeCloseTo(BASE_MOVE_SPEED * 1.1, 10);
      expect(getMoveSpeed(stats, true)).toBeCloseTo(BASE_MOVE_SPEED * 1.1 * 0.6, 10);
    });
  });
});

describe("multiplicative stacking", () => {
  it("stacks drain multipliers and then Toasty (× 0.80)", () => {
    const beanie = computeStats(only("bobble_beanie"));
    expect(beanie.drainMult).toBeCloseTo(0.92, 10);
    const scarf = computeStats(only("warm_scarf"));
    expect(scarf.drainMult).toBeCloseTo(0.9, 10);

    const both = computeStats(equip({ head: "bobble_beanie", neck: "warm_scarf" }));
    expect(both.drainMult).toBeCloseTo(0.92 * 0.9 * 0.8, 10);
    expect(both.sets).toContain("warm");
  });

  it("stacks regen multipliers and does not touch drain", () => {
    const both = computeStats(equip({ body: "chunky_sweater", feet: "toasty_slippers" }));
    expect(both.regenMult).toBeCloseTo(1.25 * 1.15, 10);
    expect(both.drainMult).toBeCloseTo(0.8, 10); // only the Toasty set bonus
    expect(getFireRegen(both)).toBeCloseTo(8 * 1.25 * 1.15, 10);
    expect(getShelterRegen(both)).toBeCloseTo(5 * 1.25 * 1.15, 10);
  });

  it("stacks attack-rate multipliers multiplicatively", () => {
    const both = computeStats(equip({ head: "trapper_cap", hands: "pitching_glove" }));
    expect(both.attackRateMult).toBeCloseTo(1.15 * 1.25, 10);
    expect(getBasicAttack(both).rate).toBeCloseTo(1.6 * 1.15 * 1.25, 10);
  });

  it("stacks snowball radius/damage/knockback multipliers separately", () => {
    const stats = computeStats(equip({ hands: "wool_mittens", body: "snowmans_coat" }));
    // One Warm + one Flurry piece → no set bonus.
    expect(stats.sets).toEqual([]);
    const attack = getBasicAttack(stats);
    expect(attack.radius).toBeCloseTo(0.35 * 1.3, 10);
    expect(attack.damage).toBeCloseTo(10 * 1.15 * 1.25, 10);
    expect(attack.knockback).toBeCloseTo(2.5 * 1.25, 10);
  });
});

describe("two-piece set bonuses", () => {
  it("Toasty: two Warm items multiply heat drain by 0.80", () => {
    const one = computeStats(only("bobble_beanie"));
    expect(one.sets).toEqual([]);
    const two = computeStats(equip({ head: "bobble_beanie", body: "chunky_sweater" }));
    expect(two.sets).toEqual(["warm"]);
    expect(two.drainMult).toBeCloseTo(0.92 * 0.8, 10);
    // Regen from the Sweater still applies.
    expect(two.regenMult).toBeCloseTo(1.25, 10);
  });

  it("Deep Freeze overrides Glacier Vest's 20% / 1 s with 25% / 1.5 s", () => {
    const vestOnly = computeStats(only("glacier_vest"));
    expect(vestOnly.chillFactor).toBeCloseTo(0.2, 10);
    expect(vestOnly.chillDuration).toBeCloseTo(1.0, 10);

    // Glacier Vest + any second Frost piece → Deep Freeze replaces its chill.
    const vestPlusSkates = computeStats(equip({ body: "glacier_vest", feet: "ice_skates" }));
    expect(vestPlusSkates.sets).toEqual(["frost"]);
    expect(vestPlusSkates.chillFactor).toBeCloseTo(0.25, 10);
    expect(vestPlusSkates.chillDuration).toBeCloseTo(1.5, 10);

    // Deep Freeze also works without the Vest.
    const crownPlusSkates = computeStats(equip({ head: "ice_crown", feet: "ice_skates" }));
    expect(crownPlusSkates.sets).toEqual(["frost"]);
    expect(crownPlusSkates.chillFactor).toBeCloseTo(0.25, 10);
    expect(crownPlusSkates.chillDuration).toBeCloseTo(1.5, 10);

    // A single Frost item is not enough for Deep Freeze.
    const crownOnly = computeStats(only("ice_crown"));
    expect(crownOnly.chillFactor).toBe(0);
    expect(crownOnly.chillDuration).toBe(0);
  });

  it("Blizzard Volley: two Flurry items activate the flurry set", () => {
    const one = computeStats(only("trapper_cap"));
    expect(one.sets).toEqual([]);
    const two = computeStats(equip({ head: "trapper_cap", feet: "springy_snowshoes" }));
    expect(two.sets).toContain("flurry");
    expect(activeSets(equip({ head: "trapper_cap", feet: "springy_snowshoes" }))).toEqual([
      "flurry",
    ]);
    const counts = setCounts(equip({ head: "trapper_cap", feet: "springy_snowshoes" }));
    expect(counts.find((c) => c.set === "flurry")).toEqual({
      set: "flurry",
      count: 2,
      active: true,
    });
  });

  it("allows two sets active at once (Warm + Frost) with both bonuses", () => {
    const gear = equip({
      head: "bobble_beanie",
      neck: "warm_scarf",
      body: "glacier_vest",
      feet: "ice_skates",
    });
    const stats = computeStats(gear);
    expect(stats.sets).toEqual(["warm", "frost"]);
    expect(stats.drainMult).toBeCloseTo(0.92 * 0.9 * 0.8, 10);
    expect(stats.chillFactor).toBeCloseTo(0.25, 10);
    expect(stats.chillDuration).toBeCloseTo(1.5, 10);
    expect(stats.moveMult).toBeCloseTo(1.15, 10);
  });
});

describe("pierce and attack-rate application across weapons", () => {
  it("applies Snowflake Charm pierce to every projectile attack", () => {
    const base = computeStats(createEmptyEquipment());
    expect(getBasicAttack(base).pierce).toBe(0);
    expect(getBasicAttack(base).rate).toBeCloseTo(1.6, 10);

    const charm = { ...base, pierceBonus: 1 };
    expect(getBasicAttack(charm).pierce).toBe(1);
    expect(getBasicAttack({ ...charm, weapon: "frostbite_gauntlet" }).pierce).toBe(1);
    expect(getBasicAttack({ ...charm, weapon: "slush_slinger" }).pierce).toBe(1);
    expect(getBasicAttack({ ...charm, weapon: "frozen_fish" }).pierce).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(getBasicAttack({ ...charm, weapon: "hot_skillet" }).pierce).toBe(0);
    expect(getIcicleAttack({ ...charm, icicleEnabled: true })?.pierce).toBe(2);
  });

  it("applies attack rate to every basic weapon and to the icicle", () => {
    const rate = 1.15 * 1.25;
    const stats = {
      ...computeStats(createEmptyEquipment()),
      attackRateMult: rate,
      icicleEnabled: true,
    };
    expect(getBasicAttack(stats).rate).toBeCloseTo(1.6 * rate, 10);
    expect(getBasicAttack({ ...stats, weapon: "frostbite_gauntlet" }).rate).toBeCloseTo(
      1.4 * rate,
      10,
    );
    expect(getBasicAttack({ ...stats, weapon: "slush_slinger" }).rate).toBeCloseTo(2.8 * rate, 10);
    expect(getBasicAttack({ ...stats, weapon: "frozen_fish" }).rate).toBeCloseTo(1.0 * rate, 10);
    expect(getBasicAttack({ ...stats, weapon: "hot_skillet" }).rate).toBeCloseTo(0.9 * rate, 10);
    expect(getIcicleAttack(stats)?.rate).toBeCloseTo((1 / 1.5) * rate, 10);
  });

  it("Ice Crown multiplies icicle rate on top of attack rate", () => {
    const stats = {
      ...computeStats(createEmptyEquipment()),
      attackRateMult: 1.25,
      icicleRateMult: 1.3,
      icicleEnabled: true,
    };
    expect(getIcicleAttack(stats)?.rate).toBeCloseTo((1 / 1.5) * 1.25 * 1.3, 10);
    expect(basicInterval(stats)).toBeCloseTo(1 / (1.6 * 1.25), 10);
  });
});
