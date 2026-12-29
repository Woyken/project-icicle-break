import { describe, expect, it } from "vite-plus/test";
import { createRun } from "../sim/createRun";
import { createInterior } from "../sim/roomGen";
import { createRng } from "../sim/rng";
import { createBoss } from "../sim/systems/boss";
import type { GroundItem, RunState } from "../sim/types";
import {
  buildBossBar,
  buildExitBanner,
  buildHudSnapshot,
  buildTransitionBanner,
  pickItemCard,
  pickPrompt,
} from "./hudModel";

function groundItem(
  overrides: Partial<GroundItem> & Pick<GroundItem, "id" | "itemId" | "x" | "y">,
): GroundItem {
  return {
    kind: "dropped",
    ownerId: null,
    groupId: `group:${overrides.id}`,
    chestId: null,
    ...overrides,
  };
}

function twoPenguinRun(): RunState {
  return createRun({
    seed: 7,
    players: [
      { name: "Pip", colorIndex: 0 },
      { name: "Pebble", colorIndex: 1 },
    ],
  });
}

const TRIGGER = { interiorEnteredAt: -1, exitResetUntil: -1, allInUntil: -1 };

describe("ground-item card model", () => {
  it("describes a nearby dropped item as a new pickup with owner + key", () => {
    const state = twoPenguinRun();
    const p1 = state.penguins[0]!;
    state.groundItems = [groundItem({ id: 900, itemId: "warm_scarf", x: p1.x + 0.3, y: p1.y })];
    const card = pickItemCard(state, [1, 2]);
    expect(card).not.toBeNull();
    expect(card!.name).toBe("Warm Scarf");
    expect(card!.chip).toBe("Warm · Neck");
    expect(card!.comparison).toBe("New — fills empty Neck slot");
    expect(card!.isNew).toBe(true);
    expect(card!.setLines).toEqual([]);
    expect(card!.promptKey).toBe("E");
    expect(card!.ownerName).toBe("Pip");
    expect(card!.itemId).toBe("warm_scarf");
  });

  it("binds offers to their owner and uses that penguin's slot key", () => {
    const state = twoPenguinRun();
    const p1 = state.penguins[0]!;
    const p2 = state.penguins[1]!;
    state.groundItems = [
      groundItem({
        id: 901,
        itemId: "ice_crown",
        x: p1.x + 0.2,
        y: p1.y,
        kind: "offer",
        ownerId: 2,
      }),
    ];
    expect(pickItemCard(state, [1])).toBeNull();
    expect(pickItemCard(state, [1, 2])).toBeNull();

    state.groundItems = [
      groundItem({
        id: 902,
        itemId: "ice_crown",
        x: p2.x + 0.2,
        y: p2.y,
        kind: "offer",
        ownerId: 2,
      }),
    ];
    const card = pickItemCard(state, [1, 2]);
    expect(card).not.toBeNull();
    expect(card!.ownerName).toBe("Pebble");
    expect(card!.promptKey).toBe("Enter");
    expect(card!.comparison).toBe("New — fills empty Head slot");
  });

  it("ignores items outside the pickup range and non-normal penguins", () => {
    const state = twoPenguinRun();
    const p1 = state.penguins[0]!;
    state.groundItems = [groundItem({ id: 903, itemId: "warm_scarf", x: p1.x + 1.2, y: p1.y })];
    expect(pickItemCard(state, [1, 2])).toBeNull();

    state.groundItems = [groundItem({ id: 904, itemId: "warm_scarf", x: p1.x + 0.2, y: p1.y })];
    p1.state = "carrying";
    expect(pickItemCard(state, [1, 2])).toBeNull();
  });

  it("picks the nearest item across local penguins and reports swaps + set completion", () => {
    const state = twoPenguinRun();
    const p1 = state.penguins[0]!;
    const p2 = state.penguins[1]!;
    p2.equipped.head = "bobble_beanie";
    state.groundItems = [
      groundItem({ id: 905, itemId: "ice_crown", x: p2.x, y: p2.y }),
      groundItem({ id: 906, itemId: "ice_crown", x: p1.x, y: p1.y }),
    ];
    // Both are in range at distance 0: the earlier local slot (P1) wins the tie.
    const card = pickItemCard(state, [1, 2]);
    expect(card!.ownerName).toBe("Pip");
    expect(card!.comparison).toBe("New — fills empty Head slot");

    // Now only P2's item is in range: swapping replaces P2's beanie and completes Frost.
    state.groundItems = [groundItem({ id: 907, itemId: "ice_crown", x: p2.x + 0.3, y: p2.y })];
    p2.equipped.neck = "warm_scarf";
    p2.equipped.feet = "ice_skates";
    const swapCard = pickItemCard(state, [1, 2]);
    expect(swapCard!.ownerName).toBe("Pebble");
    expect(swapCard!.isNew).toBe(false);
    expect(swapCard!.comparison).toBe("Swap: replaces Bobble Beanie");
    // Toasty was active (beanie + scarf) and breaks; Frost becomes 2 pieces (skates + crown).
    expect(swapCard!.setLines.map((line) => line.title)).toEqual([
      "Completes Deep Freeze set!",
      "Breaks Toasty set",
    ]);
  });
});

describe("context prompts", () => {
  it("mirrors interaction priority: drop > carry > chest > thaw", () => {
    const state = twoPenguinRun();
    const p1 = state.penguins[0]!;
    const p2 = state.penguins[1]!;
    p2.x = p1.x + 0.5;
    p2.y = p1.y;
    state.chests = [
      {
        id: "c1",
        x: p1.x - 0.5,
        y: p1.y,
        spawnX: p1.x - 1.5,
        spawnY: p1.y,
        opened: false,
        kind: "field",
      },
    ];

    let prompt = pickPrompt(state, [1, 2]);
    expect(prompt?.kind).toBe("chest");
    expect(prompt?.text).toBe("Open chest [E]");

    p2.state = "frozenSolid";
    prompt = pickPrompt(state, [1, 2]);
    expect(prompt?.kind).toBe("carry");
    expect(prompt?.text).toBe("Carry Pebble [E]");

    p1.state = "carrying";
    p1.carryingId = p2.id;
    p2.carriedBy = p1.id;
    p2.state = "frozenSolid";
    prompt = pickPrompt(state, [1, 2]);
    expect(prompt?.kind).toBe("drop");
    expect(prompt?.text).toBe("Drop Pebble [E]");

    p1.state = "normal";
    p1.carryingId = null;
    p2.carriedBy = null;
    p2.state = "downed";
    state.chests = [];
    prompt = pickPrompt(state, [1, 2]);
    expect(prompt?.kind).toBe("thaw");
    expect(prompt?.key).toBeNull();
    expect(prompt?.text).toBe("Stay close to thaw Pebble!");
  });

  it("uses the Enter keycap for P2's prompts", () => {
    const state = twoPenguinRun();
    const p1 = state.penguins[0]!;
    const p2 = state.penguins[1]!;
    p2.x = p1.x + 0.5;
    p2.y = p1.y;
    // P1 is downed (cannot act); P2 can thaw P1.
    p1.state = "downed";
    const thawPrompt = pickPrompt(state, [1, 2]);
    expect(thawPrompt?.kind).toBe("thaw");
    expect(thawPrompt?.ownerName).toBe("Pebble");

    // P1 frozen solid at P2's feet: P2 gets the carry prompt with the Enter keycap.
    p1.state = "frozenSolid";
    const carryPrompt = pickPrompt(state, [1, 2]);
    expect(carryPrompt?.kind).toBe("carry");
    expect(carryPrompt?.ownerName).toBe("Pebble");
    expect(carryPrompt?.text).toBe("Carry Pip [Enter]");

    // P1 far away and immobile: P2 gets the chest prompt instead.
    p1.x = p2.x + 30;
    state.chests = [
      {
        id: "c2",
        x: p2.x + 0.2,
        y: p2.y,
        spawnX: p2.x + 1.2,
        spawnY: p2.y,
        opened: false,
        kind: "field",
      },
    ];
    const chestPrompt = pickPrompt(state, [1, 2]);
    expect(chestPrompt?.kind).toBe("chest");
    expect(chestPrompt?.ownerName).toBe("Pebble");
    expect(chestPrompt?.text).toBe("Open chest [Enter]");
  });

  it("shows a 'Use' keycap (no [E]) for P1 on touch devices, keeping Enter for P2", () => {
    const state = twoPenguinRun();
    const p1 = state.penguins[0]!;
    const p2 = state.penguins[1]!;

    // Touch item card for P1.
    state.groundItems = [groundItem({ id: 920, itemId: "warm_scarf", x: p1.x + 0.2, y: p1.y })];
    const touchCard = pickItemCard(state, [1, 2], true);
    expect(touchCard?.promptKey).toBe("Use");
    expect(touchCard?.ownerName).toBe("Pip");
    // Desktop keeps the keyboard keycap.
    expect(pickItemCard(state, [1, 2], false)?.promptKey).toBe("E");

    // Snapshot carries the touch flag through to the card model.
    const touchSnapshot = buildHudSnapshot({ state, localIds: [1, 2], ...TRIGGER, touch: true });
    expect(touchSnapshot.itemCard?.promptKey).toBe("Use");
    const desktopSnapshot = buildHudSnapshot({ state, localIds: [1, 2], ...TRIGGER });
    expect(desktopSnapshot.itemCard?.promptKey).toBe("E");

    // Chest prompt for P1 on touch → "Open chest [Use]".
    state.groundItems = [];
    p2.x = p1.x + 0.5;
    p2.y = p1.y;
    state.chests = [
      {
        id: "c9",
        x: p1.x - 0.4,
        y: p1.y,
        spawnX: p1.x - 1.4,
        spawnY: p1.y,
        opened: false,
        kind: "field",
      },
    ];
    const touchChest = pickPrompt(state, [1, 2], true);
    expect(touchChest?.text).toBe("Open chest [Use]");
    expect(touchChest?.text).not.toContain("[E]");
    // ... while P2 (keyboard) still gets Enter in the same touch session.
    p1.x = p2.x + 30; // park P1 far away so P2 answers
    const p2Chest = pickPrompt(state, [1, 2], true);
    expect(p2Chest?.ownerName).toBe("Pebble");
    expect(p2Chest?.text).toBe("Open chest [Enter]");

    // Carry + drop prompts for P1 on touch.
    p1.x = p2.x - 0.5;
    p1.y = p2.y;
    state.chests = [];
    p2.state = "frozenSolid";
    p2.carriedBy = null;
    const touchCarry = pickPrompt(state, [1, 2], true);
    expect(touchCarry?.text).toBe("Carry Pebble [Use]");
    p1.state = "carrying";
    p1.carryingId = p2.id;
    p2.carriedBy = p1.id;
    const touchDrop = pickPrompt(state, [1, 2], true);
    expect(touchDrop?.text).toBe("Drop Pebble [Use]");
    // Automatic thaw hint has no keycap either way.
    p1.state = "normal";
    p1.carryingId = null;
    p2.carriedBy = null;
    p2.state = "downed";
    expect(pickPrompt(state, [1, 2], true)?.text).toBe("Stay close to thaw Pebble!");
  });

  it("gives the item card visual precedence over prompts", () => {
    const state = twoPenguinRun();
    const p1 = state.penguins[0]!;
    state.groundItems = [groundItem({ id: 910, itemId: "warm_scarf", x: p1.x + 0.2, y: p1.y })];
    state.chests = [
      {
        id: "c3",
        x: p1.x - 0.4,
        y: p1.y,
        spawnX: p1.x - 1.4,
        spawnY: p1.y,
        opened: false,
        kind: "field",
      },
    ];
    const snapshot = buildHudSnapshot({ state, localIds: [1, 2], ...TRIGGER });
    expect(snapshot.itemCard?.name).toBe("Warm Scarf");
    expect(snapshot.prompt).toBeNull();
  });
});

describe("interior exit banner", () => {
  function interiorRun(): RunState {
    const state = twoPenguinRun();
    state.phase = "igloo_interior";
    state.interior = createInterior([1, 2]);
    state.igloosReached = 1;
    state.time = 20;
    return state;
  }

  it("shows the leaving countdown with ceil seconds and progress", () => {
    const state = interiorRun();
    state.interior!.exitRunning = true;
    state.interior!.exitTimer = 6.2;
    const banner = buildExitBanner(state, { ...TRIGGER, interiorEnteredAt: 14 });
    expect(banner?.tone).toBe("leaving");
    expect(banner?.title).toBe("Leaving in 7…");
    expect(banner?.remaining).toBe(7);
    expect(banner?.progress).toBeCloseTo(0.62, 5);
  });

  it("flashes the reset message when the majority breaks", () => {
    const state = interiorRun();
    state.interior!.exitRunning = false;
    state.interior!.exitTimer = 10;
    const banner = buildExitBanner(state, {
      interiorEnteredAt: 14,
      exitResetUntil: 21.5,
    });
    expect(banner?.tone).toBe("reset");
    expect(banner?.title).toBe("Timer reset — keep a majority on the door mat!");
  });

  it("shows the offer intro for the first seconds, then the idle hint", () => {
    const state = interiorRun();
    state.time = 15;
    const intro = buildExitBanner(state, { ...TRIGGER, interiorEnteredAt: 14 });
    expect(intro?.tone).toBe("intro");
    expect(intro?.title).toBe("Igloo 1/3 found — pick ONE offer in front of you");

    state.time = 19;
    const idle = buildExitBanner(state, { ...TRIGGER, interiorEnteredAt: 14 });
    expect(idle?.tone).toBe("idle");
    expect(idle?.title).toBe("Gather on the exit mat to leave");
    expect(idle?.detail).toBe("A majority holds it for 10 s · everyone at once leaves instantly");
  });

  it("uses solo copy (no majority jargon) when there is only one penguin", () => {
    const state = createRun({ seed: 3, players: [{ name: "Pip", colorIndex: 0 }] });
    state.phase = "igloo_interior";
    state.interior = createInterior([1]);
    state.igloosReached = 2;
    state.time = 30;

    state.time = 31; // inside the entry intro window
    const intro = buildExitBanner(state, { ...TRIGGER, interiorEnteredAt: 30 });
    expect(intro?.tone).toBe("intro");
    expect(intro?.detail).toBe("Grab a chest too, then step onto the door mat");
    expect(intro?.detail).not.toMatch(/majority/i);

    state.time = 35; // idle after the intro window
    const idle = buildExitBanner(state, { ...TRIGGER, interiorEnteredAt: 30 });
    expect(idle?.tone).toBe("idle");
    expect(idle?.title).toBe("Step onto the exit mat to leave");
    expect(idle?.detail).toBe("Solo penguins leave the moment they stand on the mat");
    expect(`${idle?.title} ${idle?.detail}`).not.toMatch(/majority/i);

    // Even the defensive countdown / reset copy stays free of "majority" for solo.
    state.interior!.exitRunning = true;
    state.interior!.exitTimer = 9.2;
    const leaving = buildExitBanner(state, { ...TRIGGER, interiorEnteredAt: 30 });
    expect(leaving?.tone).toBe("leaving");
    expect(leaving?.title).toBe("Leaving in 10…");
    expect(leaving?.detail).toBe("Stand on the exit mat to leave");

    state.interior!.exitRunning = false;
    state.interior!.exitTimer = 10;
    const reset = buildExitBanner(state, { interiorEnteredAt: 30, exitResetUntil: 36 });
    expect(reset?.tone).toBe("reset");
    expect(reset?.title).toBe("Timer reset — step back onto the door mat!");
    expect(reset?.title).not.toMatch(/majority/i);
  });

  it("shows only ONE banner during collapse — the exit banner is suppressed", () => {
    const state = twoPenguinRun();
    state.phase = "collapse";
    state.interior = null;
    state.collapseNext = "field";
    state.time = 30;
    const arriving = buildHudSnapshot({
      state,
      localIds: [1, 2],
      interiorEnteredAt: -1,
      exitResetUntil: -1,
      allInUntil: 31.5,
    });
    // The all-in celebration is folded into the collapse banner's detail line.
    expect(arriving.exitBanner).toBeNull();
    expect(arriving.banner?.tone).toBe("collapse");
    expect(arriving.banner?.title).toBe("The wind tears the igloo apart…");
    expect(arriving.banner?.detail).toBe("Everyone's in — off we go!");
    expect(arriving.banner?.celebrate).toBe(true);

    state.time = 32;
    const later = buildHudSnapshot({
      state,
      localIds: [1, 2],
      interiorEnteredAt: -1,
      exitResetUntil: -1,
      allInUntil: 31.5,
    });
    expect(later.exitBanner).toBeNull();
    expect(later.banner?.tone).toBe("collapse");
    expect(later.banner?.celebrate).toBe(false);
    // The blizzard blows out FROM the igloo, so the hint must send players into the wind.
    expect(later.banner?.detail).toBe("Walk into the wind — the next igloo waits upwind.");
    expect(later.banner?.detail).not.toMatch(/follow the storm/i);
  });

  it("keeps the exit banner exclusive to the interior and yields to any transition banner", () => {
    const state = twoPenguinRun();
    state.phase = "igloo_interior";
    state.interior = createInterior([1, 2]);
    state.igloosReached = 2;
    state.time = 40;
    state.interior.exitRunning = true;
    state.interior.exitTimer = 4.4;
    const inInterior = buildHudSnapshot({
      state,
      localIds: [1, 2],
      interiorEnteredAt: 30,
      exitResetUntil: -1,
      allInUntil: -1,
    });
    expect(inInterior.exitBanner?.tone).toBe("leaving");
    expect(inInterior.exitBanner?.title).toBe("Leaving in 5…");
    expect(inInterior.banner).toBeNull();
    expect(inInterior.boss).toBeNull();

    // Field / boss / results never carry an exit banner.
    state.phase = "field";
    state.interior = null;
    expect(buildExitBanner(state, { interiorEnteredAt: 30, exitResetUntil: -1 })).toBeNull();
    expect(buildTransitionBanner(state)).toBeNull();

    state.phase = "boss";
    state.boss = createBoss({ x: 0, y: 0 }, createRng(3));
    state.boss.state = "intro";
    const bossIntro = buildHudSnapshot({
      state,
      localIds: [1, 2],
      interiorEnteredAt: -1,
      exitResetUntil: -1,
      allInUntil: -1,
    });
    expect(bossIntro.exitBanner).toBeNull();
    expect(bossIntro.banner).toBeNull(); // no banner over Big Frost during the intro
    expect(bossIntro.boss?.intro).toBe(true);
    expect(bossIntro.boss?.roaring).toBe(false);
  });

  it("never emits the celebration during a collapse that leads into the boss", () => {
    const state = twoPenguinRun();
    state.phase = "collapse";
    state.interior = null;
    state.collapseNext = "boss";
    state.time = 50;
    const banner = buildTransitionBanner(state, 51);
    expect(banner?.tone).toBe("collapse");
    expect(banner?.detail).toBe("Everyone's in — off we go!");
    expect(banner?.celebrate).toBe(true);

    const plain = buildTransitionBanner(state, -1);
    expect(plain?.celebrate).toBe(false);
    expect(plain?.detail).toContain("Something enormous");
  });

  it("tells players to walk into the wind (never 'follow the storm') for the next leg", () => {
    const state = twoPenguinRun();
    state.phase = "collapse";
    state.interior = null;
    state.collapseNext = "field";
    state.time = 12;
    const banner = buildTransitionBanner(state, -1);
    expect(banner?.tone).toBe("collapse");
    expect(banner?.title).toBe("The wind tears the igloo apart…");
    expect(banner?.detail).toBe("Walk into the wind — the next igloo waits upwind.");
    expect(banner?.detail).not.toMatch(/follow the storm/i);
  });
});

describe("boss banners and HP bar", () => {
  function bossRun(): RunState {
    const state = twoPenguinRun();
    state.phase = "boss";
    state.interior = null;
    state.boss = createBoss({ x: 0, y: 0 }, createRng(11));
    return state;
  }

  it("has NO transition banner during the boss intro (Big Frost stays visible); the HP bar carries a tiny inline hint", () => {
    const state = bossRun();
    expect(state.boss!.state).toBe("intro");
    expect(buildTransitionBanner(state)).toBeNull();
    const snapshot = buildHudSnapshot({
      state,
      localIds: [1, 2],
      interiorEnteredAt: -1,
      exitResetUntil: -1,
      allInUntil: -1,
    });
    expect(snapshot.banner).toBeNull();
    expect(snapshot.exitBanner).toBeNull();
    expect(snapshot.prompt).toBeNull();
    expect(snapshot.itemCard).toBeNull();
    expect(snapshot.boss?.intro).toBe(true);
    expect(snapshot.boss?.roaring).toBe(false);
    const bar = buildBossBar(state);
    expect(bar?.hp).toBe(600);
    expect(bar?.maxHp).toBe(600);
    expect(bar?.pct).toBe(100);
    // Once the intro finishes, the inline hint is gone and no banner replaces it.
    state.boss!.state = "idle";
    const fighting = buildHudSnapshot({
      state,
      localIds: [1, 2],
      interiorEnteredAt: -1,
      exitResetUntil: -1,
      allInUntil: -1,
    });
    expect(fighting.banner).toBeNull();
    expect(fighting.boss?.intro).toBe(false);
  });

  it("shows the roar banner with timer and roaring HP bar", () => {
    const state = bossRun();
    state.boss!.state = "roar";
    state.boss!.stateTimer = 2.5;
    state.boss!.hp = 198.2;
    const banner = buildTransitionBanner(state);
    expect(banner?.tone).toBe("roar");
    expect(banner?.title).toBe("Blizzard Roar — heat drain ×2!");
    expect(banner?.seconds).toBeCloseTo(2.5, 5);
    const bar = buildBossBar(state);
    expect(bar?.intro).toBe(false);
    expect(bar?.roaring).toBe(true);
    expect(bar?.hp).toBe(199);
    expect(bar?.pct).toBeCloseTo((198.2 / 600) * 100, 4);
  });

  it("hides all HUD models once the run reaches results", () => {
    const state = bossRun();
    state.phase = "results";
    state.result = { victory: true, runTime: 100, igloosReached: 3, kills: 42 };
    const snapshot = buildHudSnapshot({ state, localIds: [1, 2], ...TRIGGER });
    expect(snapshot.phase).toBe("results");
    expect(snapshot.itemCard).toBeNull();
    expect(snapshot.prompt).toBeNull();
    expect(snapshot.exitBanner).toBeNull();
    expect(snapshot.banner).toBeNull();
    expect(snapshot.boss).toBeNull();
  });
});
