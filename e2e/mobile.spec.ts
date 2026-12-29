import {
  capture,
  expect,
  expectFitsInViewport,
  expectNoHorizontalOverflow,
  fastForwardToBoss,
  freezeOnPhase,
  getUi,
  interior,
  killBoss,
  openApp,
  penguins,
  placePenguin,
  playToLobby,
  setSpeed,
  settleFrames,
  settleTransition,
  skipOnDesktop,
  startRun,
  startRunFromLobby,
  teleportToDoor,
  test,
  useLightMobileRendering,
  visibleTestIds,
  waitForUi,
} from "./helpers/icicle";

test.describe("mobile landscape (844×390, touch)", () => {
  test.beforeEach(({ browserName: _browserName }, testInfo) => {
    skipOnDesktop(testInfo);
  });

  // Split into two lean tests (UI flow/layout vs. stick drag): slower CI runners time out
  // when the whole landing → lobby → game → drag sequence runs in one test.
  test("landing/lobby/game fit the viewport; wind tutorial and touch controls show", async ({
    page,
  }) => {
    await useLightMobileRendering(page);
    await openApp(page);
    await expectNoHorizontalOverflow(page, "mobile landing");
    await capture(page, "mobile-landing");

    await playToLobby(page, "Pip");
    await expect(page.getByTestId("start-run")).toBeVisible();
    await expectNoHorizontalOverflow(page, "mobile lobby");

    await startRunFromLobby(page);
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 1 && state.tick > 2");
    // Freeze the sim on the held leg-start state: frames still render and update the HUD,
    // but the 10 s wind-tutorial window cannot expire while slow CI round-trips assert it.
    await setSpeed(page, 0);
    await expect(page.getByTestId("game-canvas").locator("canvas")).toBeVisible();
    await expectNoHorizontalOverflow(page, "mobile field");

    // Leg-start wind tutorial is visible on touch too and fits inside 844×390.
    const wind = page.getByTestId("wind-tutorial");
    await expect(wind).toBeVisible();
    await expect(wind).toHaveAttribute("data-leg", "1");
    await expect(wind).toContainText("Waddle INTO the wind");
    await expect(wind).toContainText("arrow = igloo");
    await expectFitsInViewport(page, '[data-testid="wind-tutorial"]', "wind tutorial");
    await expectNoHorizontalOverflow(page, "mobile field with wind tutorial");

    // Touch controls: virtual stick + interact button are visible in the field.
    const controls = page.getByTestId("touch-controls");
    const stick = page.getByTestId("touch-stick");
    const interact = page.getByTestId("touch-interact");
    await expect(controls).toBeVisible();
    await expect(stick).toBeVisible();
    await expect(interact).toBeVisible();
    await expect(interact).toHaveAttribute("aria-label", "Use");
    await expect(interact).toContainText("Use");
    await expect(stick).toHaveAttribute("aria-label", "Movement stick");
    await settleFrames(page, 3);
    await capture(page, "mobile-field");

    // Touch controls must fit inside the viewport.
    await expectFitsInViewport(page, '[data-testid="touch-stick"]', "touch stick");
    await expectFitsInViewport(page, '[data-testid="touch-interact"]', "touch interact");
  });

  test("virtual stick drag moves P1 and releasing the stick stops it", async ({ page }) => {
    await useLightMobileRendering(page);
    await openApp(page);
    // Start directly via the debug hook (the lobby start flow is covered above).
    await startRun(page, { seed: 8442, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 1 && state.tick > 2");
    await expect(page.getByTestId("touch-controls")).toBeVisible();

    const stickBox = await expectFitsInViewport(page, '[data-testid="touch-stick"]', "touch stick");

    // --- Drag the virtual stick to the right → P1 moves (+x, -y in the iso projection).
    const before = (await penguins(page))[0]!;
    const cx = stickBox.x + stickBox.width / 2;
    const cy = stickBox.y + stickBox.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + Math.min(40, stickBox.width / 2 - 10), cy, { steps: 4 });
    await waitForUi(
      page,
      "Math.hypot(state.penguins[0].x - arg.x, state.penguins[0].y - arg.y) > 0.5",
      { x: before.x, y: before.y },
      8000,
    );
    await page.mouse.up();
    const moved = (await penguins(page))[0]!;
    expect(moved.x - before.x, "stick right should move P1 toward +x").toBeGreaterThan(0.15);
    expect(moved.y - before.y, "stick right should move P1 toward -y").toBeLessThan(-0.15);

    // Releasing the stick stops P1.
    await page.waitForTimeout(250);
    const resting = (await penguins(page))[0]!;
    await page.waitForTimeout(250);
    const restingLater = (await penguins(page))[0]!;
    expect(
      Math.hypot(restingLater.x - resting.x, restingLater.y - resting.y),
      "P1 should stop after releasing the stick",
    ).toBeLessThan(0.35);
  });

  test("touch Use button: quick taps pick up an offer and open/pick from the chest", async ({
    page,
  }) => {
    await useLightMobileRendering(page);
    await openApp(page);
    await startRun(page, { seed: 8441, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && state.tick > 1");

    // The field-only wind tutorial is gone in the interior. The in-page watcher freezes the
    // sim on the first interior frame; we then wait in real time for the 1.2 s enter reveal
    // to settle so the captured interior is the fully revealed room (frames still render
    // while speed is 0, so the HUD/card still updates).
    await freezeOnPhase(page, "igloo_interior");
    await teleportToDoor(page);
    await waitForUi(page, "ui.phase === 'igloo_interior' && ui.leg === 1 && ui.speed === 0");
    await expect(page.getByTestId("wind-tutorial")).toHaveCount(0);
    expect((await getUi(page)).hud.windTutorial).toBeNull();
    await settleTransition(page, "enter");

    const room = await interior(page);
    const offer = room.groundItems.find((item) => item.kind === "offer" && item.ownerId === 1);
    expect(offer, "P1 should have a personal offer").toBeTruthy();
    if (!offer) throw new Error("missing offer");
    await placePenguin(page, 0, offer.x, offer.y);
    await waitForUi(page, "ui.hud.itemCard?.itemId === arg", offer.itemId);

    // Item card is showing: the touch keycap is "Use", never the keyboard "[E]".
    const card = page.getByTestId("item-card");
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("data-item", offer.itemId);
    await expect(card).toContainText("Pick up");
    await expect(card.locator(".item-pick")).toContainText("[Use]");
    await expect(card.locator(".item-pick")).not.toContainText("[E]");
    await expect(card).not.toContainText("[E]");
    expect((await getUi(page)).hud.itemCard?.promptKey).toBe("Use");
    await expect(page.getByTestId("touch-controls")).toBeVisible();
    await expect(page.getByTestId("touch-interact")).toHaveAttribute("aria-label", "Use");
    await settleFrames(page, 3);
    await capture(page, "mobile-touch");
    await expectNoHorizontalOverflow(page, "mobile interior with item card");

    // Unfreeze so the touch taps drive real sim ticks again.
    await setSpeed(page, 1);

    const centerOf = async (testId: string): Promise<{ x: number; y: number }> => {
      const box = await expectFitsInViewport(page, `[data-testid="${testId}"]`, testId);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const use = await centerOf("touch-interact");

    // --- Quick tap (no hold) on USE still fires once via the one-shot input latch.
    await page.touchscreen.tap(use.x, use.y);
    await waitForUi(
      page,
      "state.groundItems.every((g) => g.kind !== 'offer') && Object.values(state.penguins[0].equipped).includes(arg)",
      offer.itemId,
      8000,
    );
    const equipped = (await penguins(page))[0]!.equipped;
    expect(Object.values(equipped)).toContain(offer.itemId);
    await expect(page.getByTestId("item-card")).toHaveCount(0);

    // --- Chest prompt uses the touch keycap "Open chest [Use]" (not [E]); a quick tap opens it.
    const chest = room.chests[0]!;
    await placePenguin(page, 0, chest.x, chest.y + 0.25);
    await waitForUi(page, "ui.hud.prompt?.kind === 'chest'");
    const prompt = page.getByTestId("prompt");
    await expect(prompt).toBeVisible();
    await expect(prompt).toHaveAttribute("data-kind", "chest");
    await expect(prompt).toContainText("Open chest");
    await expect(prompt).toContainText("[Use]");
    await expect(prompt).not.toContainText("[E]");
    await page.touchscreen.tap(use.x, use.y);
    await waitForUi(
      page,
      "state.chests[0].opened === true && state.groundItems.filter((g) => g.kind === 'chest').length === 2",
    );

    // --- First chest item shows "Pick up [Use]"; another quick tap equips it and clears sibling.
    const chestItems = (await interior(page)).groundItems.filter((item) => item.kind === "chest");
    expect(chestItems).toHaveLength(2);
    const first = chestItems[0]!;
    await placePenguin(page, 0, first.x, first.y);
    await waitForUi(page, "ui.hud.itemCard?.itemId === arg", first.itemId);
    await expect(card).toBeVisible();
    await expect(card.locator(".item-pick")).toContainText("[Use]");
    await expect(card.locator(".item-pick")).not.toContainText("[E]");
    await expect(card).not.toContainText("[E]");
    await page.touchscreen.tap(use.x, use.y);
    await waitForUi(
      page,
      "state.groundItems.every((g) => g.kind !== 'chest') && Object.values(state.penguins[0].equipped).includes(arg)",
      first.itemId,
      8000,
    );
    const finalEquipped = (await penguins(page))[0]!.equipped;
    expect(Object.values(finalEquipped)).toContain(first.itemId);
    // If the chest item hit an occupied slot, the old item drops at P1's feet; no chest item remains.
    const leftover = (await interior(page)).groundItems;
    expect(leftover.every((item) => item.kind !== "chest")).toBe(true);

    // --- Touch-aware pause modal copy; touch controls hide while paused and return on resume.
    await page.getByTestId("pause-button").click();
    await expect(page.getByTestId("pause-modal")).toBeVisible();
    const touchHelp = page.getByTestId("pause-controls-touch");
    await expect(touchHelp).toBeVisible();
    await expect(touchHelp).toContainText("Left stick moves P1");
    await expect(touchHelp).toContainText("USE");
    await expect(page.getByTestId("pause-modal")).toContainText("Tap Resume to continue");
    await expect(page.getByTestId("pause-modal")).not.toContainText("Esc");
    await expect(page.getByTestId("touch-controls")).toHaveCount(0);
    await page.getByTestId("resume-button").click();
    await expect(page.getByTestId("pause-modal")).toBeHidden();
    await expect(page.getByTestId("touch-controls")).toBeVisible();
  });

  test("rotate guard appears in portrait (390×844) and disappears in landscape", async ({
    page,
  }) => {
    await openApp(page);
    const guard = page.getByTestId("rotate-guard");
    // Hidden in the configured landscape viewport.
    await expect(guard).toBeHidden();

    // Portrait phone viewport → guard covers the whole screen with the rotate message.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(guard).toBeVisible();
    await expect(guard).toHaveAttribute("role", "alertdialog");
    await expect(guard).toHaveAttribute("aria-label", "Rotate your device");
    await expect(guard).toContainText("Turn your device sideways");
    await expect(guard).toContainText("Project Icicle Break plays in landscape");
    const box = await guard.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.round(box?.x ?? -1)).toBe(0);
    expect(Math.round(box?.y ?? -1)).toBe(0);
    expect(Math.round(box?.width ?? 0)).toBe(390);
    expect(Math.round(box?.height ?? 0)).toBe(844);
    await capture(page, "portrait-guard");

    // Back to landscape → guard hides and the landing is interactive again.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(guard).toBeHidden();
    await expectNoHorizontalOverflow(page, "landing landscape after portrait");

    // Guard also covers an active game and recovers cleanly when rotated back.
    await playToLobby(page, "Pip");
    await page.getByTestId("start-run").click();
    await waitForUi(page, "ui.phase === 'field' && state.tick > 2");
    await expect(guard).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(guard).toBeVisible();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(guard).toBeHidden();
    await expect(page.getByTestId("touch-controls")).toBeVisible();
    await expectNoHorizontalOverflow(page, "game after rotating back to landscape");
  });

  test("results overlay fits the 844×390 viewport and Back to lobby works", async ({ page }) => {
    await useLightMobileRendering(page);
    await openApp(page);
    await startRun(page, { seed: 8440, players: ["Pip"] });
    // Freeze on the boss intro (in-page watcher) and finish the fight immediately.
    await fastForwardToBoss(page, { freezeBoss: true });

    await killBoss(page);
    await waitForUi(
      page,
      "ui.phase === 'results' && ui.result?.victory === true && ui.hud.phase === 'results'",
    );
    const results = page.getByTestId("results");
    await expect(results).toBeVisible();
    await expect(page.getByTestId("results-title")).toHaveText("Victory!");
    await expect(page.getByTestId("result-igloos")).toHaveText("3/3");
    await expect(page.getByTestId("result-time")).toHaveText(/^\d{2}:\d{2}$/);
    await expect(page.getByTestId("result-kills")).toHaveText(/\d+/);

    // The panel (and both action buttons) fit inside the landscape phone viewport.
    await expectFitsInViewport(
      page,
      '[data-testid="results"] .results-panel',
      "mobile results panel",
    );
    const again = await expectFitsInViewport(
      page,
      '[data-testid="play-again"]',
      "Play again button",
    );
    const back = await expectFitsInViewport(
      page,
      '[data-testid="back-to-lobby"]',
      "Back to lobby button",
    );
    expect(again.width).toBeGreaterThan(80);
    expect(back.width).toBeGreaterThan(80);
    await expectNoHorizontalOverflow(page, "mobile results");
    await settleFrames(page, 3);
    await capture(page, "mobile-victory");

    // Touch controls, boss bar and the field-only wind tutorial are gone on the results screen.
    const ids = await visibleTestIds(page);
    expect(ids).not.toContain("touch-controls");
    expect(ids).not.toContain("boss-bar");
    expect(ids).not.toContain("wind-tutorial");
    expect(ids).toContain("back-to-lobby");
    expect(ids).toContain("play-again");

    await page.getByTestId("back-to-lobby").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Pip");
    await expectNoHorizontalOverflow(page, "mobile lobby after results");
  });
});
