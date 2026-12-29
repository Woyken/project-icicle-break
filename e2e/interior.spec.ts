import { ITEM_IDS, SET_NAMES, SLOT_LABELS, getItem } from "../src/sim/items";
import type { ItemId, Slot } from "../src/sim/types";
import {
  addItem,
  expect,
  freezeOnPhase,
  freezeWhen,
  getUi,
  interior,
  openApp,
  penguins,
  placePenguin,
  pressGameKey,
  setSpeed,
  skipCollapse,
  skipOnMobile,
  startRun,
  teleportToDoor,
  test,
  useCompactViewport,
  visibleTestIds,
  waitForCanvasPainted,
  waitForUi,
} from "./helpers/icicle";

const SEED = 31337;

/** Finds another item definition that fits `slot` (used to set up a deterministic swap). */
function otherItemForSlot(slot: Slot, notId: ItemId): ItemId {
  const found = ITEM_IDS.find((id) => id !== notId && getItem(id).slot === slot);
  if (!found) throw new Error(`No alternative item for slot ${slot}`);
  return found;
}

test.describe("igloo interior: offers, item card, chest, swap, exit (desktop)", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    skipOnMobile(testInfo);
    // Gameplay/state assertions don't depend on the 1280×720 layout: see useCompactViewport.
    await useCompactViewport(page);
  });

  test("3 offers + banner → item card → E pick → chest → swap → exit collapse → leg 2", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: SEED, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && state.tick > 1");

    // --- Enter the igloo by stepping into the door zone (debug teleport + sim tick).
    // Freeze on the first interior frame via an in-page watcher: the 3.2 s intro banner would
    // otherwise expire into the idle banner while slow CI round-trips assert its copy.
    await freezeOnPhase(page, "igloo_interior");
    await teleportToDoor(page);
    await waitForUi(
      page,
      "ui.phase === 'igloo_interior' && ui.leg === 1 && ui.igloosReached === 1 && ui.speed === 0",
    );
    const uiIn = await getUi(page);
    expect(uiIn.party.map((m) => m.name)).toEqual(["Pip"]);
    expect(uiIn.localIds).toEqual([1]);
    // Field-only onboarding is gone in the interior, and the enter transition keeps the
    // canvas painted (snapshot → bloom → interior reveal, no blank frame; the transition
    // runs in real time even while the sim is frozen).
    await expect(page.getByTestId("wind-tutorial")).toHaveCount(0);
    expect(uiIn.hud.windTutorial).toBeNull();
    await waitForCanvasPainted(page);

    // Offer banner: "Igloo 1/3 found — pick ONE offer in front of you" — asserted while the
    // intro state is held frozen, so the copy is deterministic at any render speed.
    const exitBanner = page.getByTestId("exit-banner");
    await expect(exitBanner).toBeVisible();
    await expect(exitBanner).toHaveAttribute("data-tone", "intro");
    await expect(exitBanner).toContainText("Igloo 1/3 found");
    await expect(exitBanner).toContainText("pick ONE offer in front of you");
    // Solo copy uses the door mat, not majority/party wording.
    await expect(exitBanner).toContainText("step onto the door mat");
    await expect(exitBanner).not.toContainText(/majority/i);

    // --- Solo idle banner once the intro clears: no "majority" jargon for 1 penguin.
    // Fast-forward the held 3.2 s intro at 6× until the idle banner is active; the idle
    // banner then persists, so its DOM assertions cannot race an expiry.
    await setSpeed(page, 6);
    await waitForUi(page, "ui.hud.exitBanner?.tone === 'idle'", null, 12000);
    await setSpeed(page, 1);
    await expect(exitBanner).toHaveAttribute("data-tone", "idle");
    await expect(exitBanner).toContainText("Step onto the exit mat to leave");
    await expect(exitBanner).toContainText("Solo penguins leave the moment they stand on the mat");
    await expect(exitBanner).not.toContainText(/majority/i);
    expect((await exitBanner.innerText()).toLowerCase()).not.toContain("majority");

    // --- Three personal offers for the local penguin, at its offer spots.
    const room = await interior(page);
    const offers = room.groundItems.filter((item) => item.kind === "offer");
    expect(offers).toHaveLength(3);
    expect(new Set(offers.map((offer) => offer.itemId)).size).toBe(3);
    for (const offer of offers) {
      expect(offer.ownerId).toBe(1);
      expect(offer.groupId).toBe("offer:1");
      expect(offer.chestId).toBeNull();
    }
    const spots = room.offerSpots["1"] ?? [];
    expect(spots).toHaveLength(3);
    for (const spot of spots) {
      expect(
        offers.some((offer) => Math.hypot(offer.x - spot.x, offer.y - spot.y) < 1e-6),
        `offer should sit on spot (${spot.x}, ${spot.y})`,
      ).toBe(true);
    }
    // Solo mat sits at the room centre (8, 4.8); the three offers fan out in a
    // symmetric, south-facing arc around it (the middle offer is the farthest).
    const mat = room.mats["1"]!;
    expect(mat.x).toBeCloseTo(8, 6);
    expect(mat.y).toBeCloseTo(4.8, 6);
    const arcOffsets = spots
      .map((spot) => ({ dx: spot.x - mat.x, dy: spot.y - mat.y }))
      .sort((a, b) => a.dx - b.dx);
    const [left, middle, right] = arcOffsets as [
      { dx: number; dy: number },
      { dx: number; dy: number },
      { dx: number; dy: number },
    ];
    expect(middle.dx).toBeCloseTo(0, 6);
    expect(middle.dy).toBeCloseTo(1.2, 6); // OFFER_DISTANCE_FROM_MAT
    expect(left.dx).toBeLessThan(-0.5);
    expect(right.dx).toBeGreaterThan(0.5);
    expect(left.dx + right.dx).toBeCloseTo(0, 6); // mirrored around the mat
    expect(left.dy).toBeCloseTo(right.dy, 6);
    expect(left.dy).toBeGreaterThan(0.5); // south of the mat
    expect(left.dy).toBeLessThan(middle.dy); // middle offer leads the arc
    for (const spot of arcOffsets) {
      // Offers stay outside inspect range of a penguin standing on the mat (0.9 tiles).
      expect(Math.hypot(spot.dx, spot.dy)).toBeGreaterThan(0.9);
    }
    expect(room.chests).toHaveLength(1);
    const chest = room.chests[0]!;
    expect(chest.kind).toBe("interior");
    expect(chest.opened).toBe(false);
    expect(chest.x).toBeCloseTo(8, 6);
    expect(chest.y).toBeCloseTo(0.95, 6);

    // Room flow: entry mat on the bottom side (11.8, 9.3, r 1.6), exit rect at the top
    // (1.5, 2.0, 2.4×1.4 → centre 2.7, 2.7); the offer mats stay mid-room.
    expect(room.width).toBe(16);
    expect(room.height).toBe(11);
    expect(room.entry.x).toBeCloseTo(11.8, 6);
    expect(room.entry.y).toBeCloseTo(9.3, 6);
    expect(room.entry.radius).toBeCloseTo(1.6, 6);
    expect(room.entry.y).toBeGreaterThan(room.height / 2);
    const entrySpot = room.entrySpots["1"]!;
    expect(entrySpot.x).toBeCloseTo(room.entry.x, 6);
    expect(entrySpot.y).toBeCloseTo(room.entry.y, 6);
    expect(entrySpot.y).toBeGreaterThan(room.height / 2);
    expect(mat.y).toBeGreaterThan(room.height * 0.3);
    expect(mat.y).toBeLessThan(room.height * 0.6);
    expect(room.exit.x).toBeCloseTo(1.5, 6);
    expect(room.exit.y).toBeCloseTo(2.0, 6);
    expect(room.exit.w).toBeCloseTo(2.4, 6);
    expect(room.exit.h).toBeCloseTo(1.4, 6);
    expect(room.exit.y + room.exit.h).toBeLessThan(room.height / 2);
    expect(room.exit.x + room.exit.w / 2).toBeCloseTo(2.7, 6);
    expect(room.exit.y + room.exit.h / 2).toBeCloseTo(2.7, 6);

    // The penguin arrives on the bottom entry spot (not on its offer mat), facing mid-room.
    // No offer is in inspect range from there → no item card / prompt.
    const pipAtEntry = (await penguins(page))[0]!;
    expect(Math.hypot(pipAtEntry.x - entrySpot.x, pipAtEntry.y - entrySpot.y)).toBeLessThan(1e-6);
    expect(pipAtEntry.y).toBeGreaterThan(room.height / 2);
    expect(Math.hypot(pipAtEntry.x - mat.x, pipAtEntry.y - mat.y)).toBeGreaterThan(1);
    const toMatX = mat.x - entrySpot.x;
    const toMatY = mat.y - entrySpot.y;
    const toMatLen = Math.hypot(toMatX, toMatY);
    expect(
      pipAtEntry.facingX * (toMatX / toMatLen) + pipAtEntry.facingY * (toMatY / toMatLen),
      "penguin should face into the room toward its mat",
    ).toBeGreaterThan(0.99);
    expect(await visibleTestIds(page)).not.toContain("item-card");
    await expect(page.getByTestId("item-card")).toHaveCount(0);
    await expect(page.getByTestId("prompt")).toHaveCount(0);

    // --- Move onto the first offer → contextual item card shows name/set/effect/comparison.
    const offer = offers[0]!;
    const meta = getItem(offer.itemId);
    await placePenguin(page, 0, offer.x, offer.y);
    await waitForUi(page, "ui.hud.itemCard?.itemId === arg", offer.itemId);
    const card = page.getByTestId("item-card");
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("data-item", offer.itemId);
    await expect(card).toHaveAttribute("data-set", meta.set);
    await expect(card).toHaveAttribute("data-owner", "0");
    await expect(card.locator(".item-name")).toHaveText(meta.name);
    const expectedChip = `${SET_NAMES[meta.set]} · ${SLOT_LABELS[meta.slot]}${
      meta.weapon ? " · Weapon" : ""
    }`;
    await expect(card.locator(".set-chip")).toHaveText(expectedChip);
    await expect(card.locator(".item-effect")).toHaveText(meta.effect);
    await expect(card.locator(".item-compare")).toContainText(
      `New — fills empty ${SLOT_LABELS[meta.slot]} slot`,
    );
    await expect(card.locator(".item-owner")).toContainText("Pip");
    await expect(card.locator(".item-pick")).toContainText("Pick up");
    await expect(card.locator(".item-pick")).toContainText("[E]");
    await expect(card.locator(".item-flavor")).toContainText(meta.flavor);
    // The contextual prompt yields to the card while the card is showing.
    await expect(page.getByTestId("prompt")).toHaveCount(0);

    // Only contextual overlays exist in the interior (no inventory strip).
    const idsWithCard = await visibleTestIds(page);
    for (const id of idsWithCard) {
      expect(
        [
          "game-canvas",
          "pause-button",
          "mute-toggle",
          "item-card",
          "exit-banner",
          "transition-banner",
        ],
        `unexpected visible testid "${id}" with item card open`,
      ).toContain(id);
    }

    // --- Press E → equips the offer, other offers vanish, slot is filled.
    await pressGameKey(page, "KeyE");
    await waitForUi(
      page,
      "state.penguins[0].equipped[arg.slot] === arg.itemId && state.groundItems.length === 0",
      { slot: meta.slot, itemId: offer.itemId },
    );
    const afterOffer = await penguins(page);
    expect(afterOffer[0]!.equipped[meta.slot]).toBe(offer.itemId);
    for (const slot of ["head", "neck", "hands", "body", "feet"] as const) {
      if (slot !== meta.slot) expect(afterOffer[0]!.equipped[slot]).toBeNull();
    }
    await expect(page.getByTestId("item-card")).toHaveCount(0);
    await waitForUi(page, "ui.hud.itemCard === null");

    // --- Chest: walk up → "Open chest" prompt → E opens it and spawns 2 chest items.
    await placePenguin(page, 0, chest.x, chest.y + 0.25);
    await waitForUi(page, "ui.hud.prompt?.kind === 'chest'");
    const prompt = page.getByTestId("prompt");
    await expect(prompt).toBeVisible();
    await expect(prompt).toHaveAttribute("data-kind", "chest");
    await expect(prompt).toContainText("Open chest");
    await expect(prompt).toContainText("[E]");

    await pressGameKey(page, "KeyE");
    await waitForUi(
      page,
      "state.chests[0].opened === true && state.groundItems.filter((g) => g.kind === 'chest').length === 2",
    );
    const afterOpen = await interior(page);
    expect(afterOpen.chests[0]!.opened).toBe(true);
    const chestItems = afterOpen.groundItems.filter((item) => item.kind === "chest");
    expect(chestItems).toHaveLength(2);
    expect(chestItems[0]!.itemId).not.toBe(chestItems[1]!.itemId);
    expect(chestItems[1]!.id).toBeGreaterThan(chestItems[0]!.id);
    // Chest items spawn 0.45 tiles to either side of the spawn spot, perpendicular to
    // the chest → spawn direction (0.9 tiles apart so both stay readable on the ground).
    const fLen = Math.hypot(chest.spawnX - chest.x, chest.spawnY - chest.y);
    const ux = (chest.spawnX - chest.x) / fLen;
    const uy = (chest.spawnY - chest.y) / fLen;
    const sides: number[] = [];
    for (const item of chestItems) {
      expect(item.groupId).toBe(`chest:${chest.id}`);
      expect(item.chestId).toBe(chest.id);
      expect(item.ownerId).toBeNull();
      const dx = item.x - chest.spawnX;
      const dy = item.y - chest.spawnY;
      expect(Math.hypot(dx, dy)).toBeCloseTo(0.45, 6);
      expect(dx * ux + dy * uy).toBeCloseTo(0, 6);
      sides.push(dx * -uy + dy * ux); // signed side (cross product with forward)
    }
    expect(sides[0]! * sides[1]!).toBeLessThan(0);
    expect(
      Math.hypot(chestItems[0]!.x - chestItems[1]!.x, chestItems[0]!.y - chestItems[1]!.y),
    ).toBeCloseTo(0.9, 6);

    // Walking onto the first chest item shows its card (the sibling is 0.9 tiles away, so
    // being at the chest itself is no longer inside pickup range of either item).
    const first = chestItems[0]!;
    const firstMeta = getItem(first.itemId);
    await placePenguin(page, 0, first.x, first.y);
    await waitForUi(page, "ui.hud.itemCard?.itemId === arg", first.itemId);
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("data-item", first.itemId);

    // --- Force the first chest item's slot to be occupied by a different item → swap.
    const existing = (await penguins(page))[0]!.equipped[firstMeta.slot];
    const oldId = existing ?? otherItemForSlot(firstMeta.slot, first.itemId);
    if (existing === null) {
      await addItem(page, oldId, 0);
    }
    const oldMeta = getItem(oldId);
    await waitForUi(
      page,
      "ui.hud.itemCard?.comparison.startsWith('Swap: replaces') === true",
      null,
    );
    await expect(card.locator(".item-compare")).toContainText(`Swap: replaces ${oldMeta.name}`);
    await expect(card.locator(".item-compare")).toHaveClass(/swap/);

    // --- Press E → chest item equips; sibling chest item removed; old item drops at feet.
    await pressGameKey(page, "KeyE");
    await waitForUi(
      page,
      "state.penguins[0].equipped[arg.slot] === arg.itemId && state.groundItems.length === 1",
      { slot: firstMeta.slot, itemId: first.itemId },
    );
    const afterSwap = await penguins(page);
    expect(afterSwap[0]!.equipped[firstMeta.slot]).toBe(first.itemId);
    const dropped = (await interior(page)).groundItems;
    expect(dropped).toHaveLength(1);
    expect(dropped[0]!.kind).toBe("dropped");
    expect(dropped[0]!.itemId).toBe(oldId);
    expect(dropped[0]!.ownerId).toBeNull();
    expect(dropped[0]!.chestId).toBeNull();
    expect(
      Math.hypot(dropped[0]!.x - afterSwap[0]!.x, dropped[0]!.y - afterSwap[0]!.y),
    ).toBeLessThan(1e-6);
    // Sibling chest item is gone; the dropped old item is now the only ground item and
    // shows its own swap-back card under the penguin's feet.
    expect(dropped.some((item) => item.kind === "chest")).toBe(false);
    await waitForUi(page, "ui.hud.itemCard?.itemId === arg", oldId);
    await expect(card).toHaveAttribute("data-item", oldId);
    await expect(card.locator(".item-name")).toHaveText(oldMeta.name);
    await expect(card.locator(".item-compare")).toContainText(`Swap: replaces ${firstMeta.name}`);

    // --- Exit: single penguin stepping onto the exit zone fires the exit immediately.
    // The collapse watcher freezes the sim in-page the instant the exit fires, so the 2.2 s
    // collapse animation can never run out (or lose its banner) during slow round-trips.
    const leg1Igloo = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      if (!run) throw new Error("missing run state");
      return { x: run.layout.igloo.x, y: run.layout.igloo.y };
    });
    await freezeOnPhase(page, "collapse");
    await placePenguin(page, 0, room.exit.x + room.exit.w / 2, room.exit.y + room.exit.h / 2);
    await waitForUi(
      page,
      "ui.phase === 'collapse' && state.collapseNext === 'field' && ui.speed === 0",
    );
    const banner = page.getByTestId("transition-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("data-tone", "collapse");
    await expect(banner).toContainText("The wind tears the igloo apart");
    await expect(banner).toContainText("Everyone's in — off we go!");
    await expect(banner).toHaveAttribute("data-celebrate", "true");
    await expect(page.getByTestId("exit-banner")).toHaveCount(0);
    // Wind tutorial stays unmounted through the exit transition; the canvas keeps painting.
    await expect(page.getByTestId("wind-tutorial")).toHaveCount(0);
    expect((await getUi(page)).hud.windTutorial).toBeNull();
    await waitForCanvasPainted(page);

    // --- skipCollapse → field leg 2, gear preserved, heat refilled.
    // Let leg 2 start frozen so the 5 s tutorial window cannot expire during the assertions.
    await freezeWhen(page, "state !== null && state.phase === 'field' && state.leg === 2");
    await skipCollapse(page);
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 2 && ui.speed === 0");
    // Leg 2 opens with the later-leg wind tutorial (5 s window, data-leg="2").
    const wind = page.getByTestId("wind-tutorial");
    await expect(wind).toBeVisible();
    await expect(wind).toHaveAttribute("data-leg", "2");
    await setSpeed(page, 1);
    const ui2 = await getUi(page);
    expect(ui2.igloosReached).toBe(1);
    expect(ui2.leg).toBe(2);
    const state2 = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      if (!run) throw new Error("missing run state");
      return {
        phase: run.phase,
        leg: run.leg,
        groundItems: run.groundItems.length,
        start: run.layout.start,
        equipped: run.penguins[0]!.equipped,
        x: run.penguins[0]!.x,
        y: run.penguins[0]!.y,
        heat: run.penguins[0]!.heat,
        maxHeat: run.penguins[0]!.maxHeat,
        penguinState: run.penguins[0]!.state,
        frostbite: run.penguins[0]!.frostbite,
      };
    });
    expect(state2.phase).toBe("field");
    expect(state2.leg).toBe(2);
    expect(state2.groundItems).toBe(0);
    expect(state2.equipped[firstMeta.slot]).toBe(first.itemId);
    expect(state2.penguinState).toBe("normal");
    expect(state2.frostbite).toBe(false);
    // Heat is refilled to max on arrival; slow software-rendered frames may already have
    // drained a little in leg 2 (≈2.8 heat/s at the start), so allow a small margin.
    expect(state2.maxHeat).toBe(100);
    expect(state2.heat).toBeGreaterThan(state2.maxHeat - 10);
    expect(state2.heat).toBeLessThanOrEqual(state2.maxHeat);
    // Leg 2 starts from the previous igloo: layout.start is the old igloo centre and the
    // solo penguin spawns 3 tiles from it, toward the new leg's door.
    expect(state2.start.x).toBeCloseTo(leg1Igloo.x, 6);
    expect(state2.start.y).toBeCloseTo(leg1Igloo.y, 6);
    expect(Math.hypot(state2.x - state2.start.x, state2.y - state2.start.y)).toBeCloseTo(3, 1);
    // Transition banner is gone back in the field; no item card is lingering.
    await expect(banner).toHaveCount(0);
    await expect(card).toHaveCount(0);
    await waitForUi(
      page,
      "ui.hud.itemCard === null && ui.hud.exitBanner === null && ui.hud.banner === null",
    );
  });
});
