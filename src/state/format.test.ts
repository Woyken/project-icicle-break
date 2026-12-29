import { describe, expect, it } from "vite-plus/test";
import { comparePickup, createEmptyEquipment, SET_BONUS_TEXT } from "../sim/items";
import type { Equipment } from "../sim/types";
import {
  capitalizeFirst,
  cleanNameInput,
  comparisonText,
  controlHintFor,
  finalizeName,
  formatCountdown,
  formatRunTime,
  NAME_MAX_LENGTH,
  pickupComparisonText,
  playerTag,
  promptKeyFor,
  setBonusText,
  setInfoLines,
  TOUCH_INTERACT_LABEL,
} from "./format";

describe("run time formatting", () => {
  it("formats mm:ss with zero padding", () => {
    expect(formatRunTime(0)).toBe("00:00");
    expect(formatRunTime(9.99)).toBe("00:09");
    expect(formatRunTime(60)).toBe("01:00");
    expect(formatRunTime(125.7)).toBe("02:05");
    expect(formatRunTime(600.01)).toBe("10:00");
  });

  it("handles invalid and negative inputs safely", () => {
    expect(formatRunTime(-5)).toBe("00:00");
    expect(formatRunTime(Number.NaN)).toBe("00:00");
    expect(formatRunTime(Number.POSITIVE_INFINITY)).toBe("00:00");
  });

  it("never shows 0 for a still-running countdown", () => {
    expect(formatCountdown(10)).toBe(10);
    expect(formatCountdown(9.01)).toBe(10);
    expect(formatCountdown(9)).toBe(9);
    expect(formatCountdown(0.01)).toBe(1);
    expect(formatCountdown(0)).toBe(1);
  });
});

describe("name sanitising", () => {
  it("keeps live drafts (including a trailing space) up to 14 characters", () => {
    expect(cleanNameInput("Pip ")).toBe("Pip ");
    expect(cleanNameInput("Waddle\nWorth")).toBe("Waddle Worth");
    expect(cleanNameInput("   ")).toBe(" ");
    expect(cleanNameInput("abcdefghijklmnop")).toBe("abcdefghijklmn");
    expect(cleanNameInput("abcdefghijklmnop").length).toBe(NAME_MAX_LENGTH);
  });

  it("finalises blanks to the fallback", () => {
    expect(finalizeName("  Waddle  ")).toBe("Waddle");
    expect(finalizeName("   ")).toBe("Pip");
    expect(finalizeName("", "Pebble")).toBe("Pebble");
  });
});

describe("pickup comparison text", () => {
  it("describes an empty slot as new", () => {
    const text = pickupComparisonText(createEmptyEquipment(), "bobble_beanie");
    expect(text).toBe("New — fills empty Head slot");
    expect(pickupComparisonText(createEmptyEquipment(), "warm_scarf")).toBe(
      "New — fills empty Neck slot",
    );
    expect(pickupComparisonText(createEmptyEquipment(), "hot_skillet")).toBe(
      "New — fills empty Hands slot",
    );
  });

  it("describes an occupied slot as a swap", () => {
    const equipment: Equipment = { ...createEmptyEquipment(), head: "bobble_beanie" };
    expect(pickupComparisonText(equipment, "ice_crown")).toBe("Swap: replaces Bobble Beanie");
  });

  it("flags the second piece of a set as completing the bonus", () => {
    const equipment: Equipment = { ...createEmptyEquipment(), head: "bobble_beanie" };
    const comparison = comparePickup(equipment, "warm_scarf");
    const lines = setInfoLines(comparison);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.kind).toBe("complete");
    expect(lines[0]?.title).toBe("Completes Toasty set!");
    // Sentence-cased bonus description so "Completes Toasty set! Heat drain −20%." reads cleanly.
    expect(lines[0]?.text).toBe("Heat drain −20%.");
  });

  it("capitalizes every set-complete bonus description", () => {
    const lines = [
      setInfoLines(
        comparePickup({ ...createEmptyEquipment(), head: "trapper_cap" }, "snowflake_charm"),
      ),
      setInfoLines(
        comparePickup({ ...createEmptyEquipment(), head: "ice_crown" }, "icicle_necklace"),
      ),
      setInfoLines(
        comparePickup({ ...createEmptyEquipment(), head: "bobble_beanie" }, "warm_scarf"),
      ),
    ].flat();
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line.kind).toBe("complete");
      expect(line.text.charAt(0)).toBe(line.text.charAt(0).toUpperCase());
      expect(line.text.charAt(0)).not.toBe(line.text.charAt(0).toLowerCase());
      expect(line.text.endsWith(".")).toBe(true);
    }
    // Rendered line: "<title> <text>" → no lowercase word right after "!".
    const deepFreeze = lines[1]!;
    expect(`${deepFreeze.title} ${deepFreeze.text}`).toBe(
      "Completes Deep Freeze set! Every attack chills (25% slower for 1.5 s; half on boss).",
    );
  });

  it("flags replacing a set piece as breaking the bonus", () => {
    const equipment: Equipment = {
      ...createEmptyEquipment(),
      head: "bobble_beanie",
      neck: "warm_scarf",
    };
    const lines = setInfoLines(comparePickup(equipment, "ice_crown"));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.kind).toBe("break");
    expect(lines[0]?.title).toBe("Breaks Toasty set");
    expect(lines[0]?.text).toBe("— its 2-piece bonus is lost.");
    expect(`${lines[0]?.title} ${lines[0]?.text}`).toBe(
      "Breaks Toasty set — its 2-piece bonus is lost.",
    );
  });

  it("reports both a completed and a broken set at once", () => {
    const equipment: Equipment = {
      ...createEmptyEquipment(),
      head: "bobble_beanie",
      neck: "warm_scarf",
      feet: "ice_skates",
    };
    const comparison = comparePickup(equipment, "ice_crown");
    expect(comparison.completesSet).toBe("frost");
    expect(comparison.breaksSet).toBe("warm");
    const lines = setInfoLines(comparison);
    expect(lines.map((line) => line.kind)).toEqual(["complete", "break"]);
    expect(lines[0]?.title).toBe("Completes Deep Freeze set!");
    expect(lines[1]?.title).toBe("Breaks Toasty set");
  });

  it("strips the '2 pieces:' prefix from bonus descriptions", () => {
    for (const set of ["warm", "frost", "flurry"] as const) {
      expect(setBonusText(set)).not.toMatch(/^2 pieces/);
      expect(SET_BONUS_TEXT[set]).toContain("2 pieces:");
    }
  });

  it("has a comparison helper that agrees with comparePickup", () => {
    const equipment: Equipment = { ...createEmptyEquipment(), hands: "wool_mittens" };
    expect(comparisonText(comparePickup(equipment, "frozen_fish"))).toBe(
      "Swap: replaces Wool Mittens",
    );
  });
});

describe("player prompt labels", () => {
  it("maps local slots to keycaps", () => {
    expect(promptKeyFor(0)).toBe("E");
    expect(promptKeyFor(1)).toBe("Enter");
    expect(promptKeyFor(2)).toBe("A");
    expect(promptKeyFor(5)).toBe("A");
  });

  it("swaps only P1's keycap to the touch USE label on touch devices", () => {
    expect(promptKeyFor(0, true)).toBe("Use");
    expect(promptKeyFor(0, false)).toBe("E");
    // P2 keeps its keyboard keycap even in a touch session; P3+ stay on gamepad A.
    expect(promptKeyFor(1, true)).toBe("Enter");
    expect(promptKeyFor(1, false)).toBe("Enter");
    expect(promptKeyFor(2, true)).toBe("A");
    expect(TOUCH_INTERACT_LABEL).toBe("Use");
  });

  it("tags players and describes controls", () => {
    expect(playerTag(0)).toBe("P1");
    expect(playerTag(3)).toBe("P4");
    expect(controlHintFor(0)).toContain("WASD");
    expect(controlHintFor(1)).toContain("Arrow keys");
    // Legacy index fallback: P3+ map to gamepads 1..4 in the new seat order.
    expect(controlHintFor(2)).toContain("Gamepad 1");
    // Explicit control ids work for any seat.
    expect(controlHintFor("wasd")).toBe("WASD to move · E or Space to interact");
    expect(controlHintFor("arrows")).toBe("Arrow keys to move · Enter to interact");
    expect(controlHintFor("pad2")).toBe("Gamepad 3 · left stick / D-pad · A to interact");
    expect(controlHintFor("touch")).toBe("Left stick to move · USE to interact");
    expect(promptKeyFor("wasd")).toBe("E");
    expect(promptKeyFor("arrows")).toBe("Enter");
    expect(promptKeyFor("pad0")).toBe("A");
    expect(promptKeyFor("touch")).toBe("Use");
  });

  it("describes touch controls for P1 without changing P2+ hints", () => {
    expect(controlHintFor(0, true)).toBe("Left stick to move · USE to interact");
    expect(controlHintFor(0, true)).not.toContain("WASD");
    expect(controlHintFor(1, true)).toBe("Arrow keys to move · Enter to interact");
    expect(controlHintFor(2, true)).toContain("Gamepad 1");
  });

  it("capitalizes only the first character of bonus text", () => {
    expect(capitalizeFirst("every attack chills")).toBe("Every attack chills");
    expect(capitalizeFirst("Heat drain −20%")).toBe("Heat drain −20%");
    expect(capitalizeFirst("")).toBe("");
  });
});
