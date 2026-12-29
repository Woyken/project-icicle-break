import {
  capture,
  expect,
  expectNoHorizontalOverflow,
  getUi,
  isDesktopProject,
  isMobileProject,
  joinControl,
  openApp,
  playToLobby,
  startRunFromLobby,
  test,
  useCompactViewport,
  waitForUi,
} from "./helpers/icicle";

const MAX_PARTY = 6;

test.describe("lobby", () => {
  test("click-to-join seats: any control can be P1, grouped glyph legend, remove frees controls, cap at 6", async ({
    page,
  }, testInfo) => {
    await openApp(page);
    await page.getByTestId("name-input").fill("Aurora");
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();

    const touch = isMobileProject(testInfo);

    // Fresh lobby is empty: click-to-join is the only way in, and Start is disabled.
    await expect(page.getByTestId("party-empty")).toBeVisible();
    await expect(page.locator(".party-card")).toHaveCount(0);
    await expect(page.locator(".party-panel .chip")).toHaveText(`0 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("start-run")).toBeDisabled();
    await expect(page.locator("#add-penguin-note")).toContainText(
      "Click any control to join — WASD, Arrows, a gamepad or touch can be P1.",
    );

    // Join tiles: keyboard clusters + four gamepad seats (+ touch on touch-first devices).
    await expect(page.getByTestId("join-control-wasd")).toBeVisible();
    await expect(page.getByTestId("join-control-arrows")).toBeVisible();
    for (let i = 0; i < 4; i++) {
      await expect(page.getByTestId(`join-control-pad${i}`)).toBeVisible();
    }
    if (touch) {
      await expect(page.getByTestId("join-control-touch")).toBeVisible();
    } else {
      await expect(page.getByTestId("join-control-touch")).toHaveCount(0);
    }
    // The highlighted default control matches the session (touch on mobile, WASD on desktop).
    const defaultSlot = page.locator('[data-testid="join-panel"] .join-slot.is-default');
    await expect(defaultSlot).toHaveCount(1);
    await expect(defaultSlot).toHaveAttribute("data-control", touch ? "touch" : "wasd");
    // ...but nothing was auto-seated.
    await expect(page.locator(".party-card")).toHaveCount(0);

    // Controls legend renders grouped keycap glyphs (not bare emoji) + gamepad/touch icons.
    const controls = page.locator(".controls-panel");
    await expect(controls).toBeVisible();
    await expect(controls.locator(".control-who")).toHaveText(["WASD", "Arrows", "Pad", "Touch"]);
    const wasdRow = page.getByTestId("control-row-wasd");
    await expect(wasdRow.locator(".ctl-glyph-wasd")).toBeVisible();
    await expect(wasdRow.locator("kbd.ctl-key")).toHaveText(["W", "A", "S", "D", "E"]);
    const arrowsRow = page.getByTestId("control-row-arrows");
    await expect(arrowsRow.locator("kbd.ctl-key")).toHaveText(["↑", "←", "↓", "→", "↵"]);
    await expect(page.getByTestId("control-row-pad").locator("svg.ctl-pad-svg")).toBeVisible();
    await expect(page.getByTestId("control-row-touch").locator(".ctl-stick")).toBeVisible();
    await expect(controls).toContainText("Any control can be P1");

    // --- Join P1 with ARROWS (not WASD): main player can be on arrows.
    await joinControl(page, "arrows");
    await expect(page.locator(".party-card")).toHaveCount(1);
    await expect(page.locator(".party-panel .chip")).toHaveText(`1 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("party-name-0")).toHaveValue("Aurora");
    await expect(page.getByTestId("party-control-0")).toHaveAttribute("data-control", "arrows");
    await expect(page.getByTestId("party-control-0")).toContainText("Arrows");
    await expect(page.getByTestId("party-control-0")).toContainText(
      "Arrow keys to move · Enter to interact",
    );
    await expect(page.getByTestId("join-control-arrows")).toBeDisabled();
    await expect(page.getByTestId("join-control-arrows")).toContainText("P1 · Aurora");
    await expect(page.getByTestId("start-run")).toBeEnabled();
    await expect(page.locator(".launch-kicker")).toContainText("solo penguin");

    // --- P2 joins with WASD: order is independent of control.
    await joinControl(page, "wasd");
    await expect(page.locator(".party-card")).toHaveCount(2);
    await expect(page.getByTestId("party-name-1")).toHaveValue("Pebble");
    await expect(page.getByTestId("party-control-1")).toHaveAttribute("data-control", "wasd");
    await expect(page.getByTestId("party-control-1")).toContainText(
      "WASD to move · E or Space to interact",
    );
    await expect(page.getByTestId("join-control-wasd")).toBeDisabled();
    await expect(page.getByTestId("join-control-wasd")).toContainText("P2 · Pebble");
    await expect(controls).not.toContainText("Solo row");
    await expect(page.locator(".launch-kicker")).toContainText("2 penguins");

    // --- P3 joins with Gamepad 1.
    await joinControl(page, "pad0");
    await expect(page.locator(".party-card")).toHaveCount(3);
    await expect(page.getByTestId("party-control-2")).toHaveAttribute("data-control", "pad0");
    await expect(page.getByTestId("party-control-2")).toContainText("Gamepad 1");
    await expect(page.getByTestId("join-control-pad0")).toBeDisabled();
    await expect(page.getByTestId("join-control-pad0")).toContainText("P3 · Waddle");

    if (isDesktopProject(testInfo)) {
      await capture(page, "lobby-3p");
    }
    await expectNoHorizontalOverflow(page, "lobby 3 penguins");

    // --- Remove P1 (arrows): party re-indexes, arrows seat is free again.
    await page.getByTestId("remove-penguin-0").click();
    await expect(page.locator(".party-card")).toHaveCount(2);
    await expect(page.getByTestId("party-name-0")).toHaveValue("Pebble");
    await expect(page.getByTestId("party-name-1")).toHaveValue("Waddle");
    await expect(page.getByTestId("party-control-0")).toHaveAttribute("data-control", "wasd");
    await expect(page.getByTestId("party-control-1")).toHaveAttribute("data-control", "pad0");
    await expect(page.getByTestId("join-control-arrows")).toBeEnabled();
    await expect(page.getByTestId("join-control-arrows")).toContainText("＋ Join");

    // Re-join arrows as P3 (new name slot), then fill the remaining pads to the 6 cap.
    await joinControl(page, "arrows");
    await expect(page.locator(".party-card")).toHaveCount(3);
    await expect(page.getByTestId("party-control-2")).toHaveAttribute("data-control", "arrows");
    await joinControl(page, "pad1");
    await joinControl(page, "pad2");
    await joinControl(page, "pad3");
    await expect(page.locator(".party-card")).toHaveCount(6);
    await expect(page.locator(".party-panel .chip")).toHaveText(`6 / ${MAX_PARTY} penguins`);
    await expect(page.locator("#add-penguin-note")).toContainText("Party full");
    // Every seat is taken (or capacity is full): no enabled join tile remains.
    await expect(page.locator(".join-slot:not([disabled])")).toHaveCount(0);
    await expectNoHorizontalOverflow(page, "lobby 6 penguins");

    // Remove P2 (pad0) → 5 penguins, its seat is enabled again.
    await page.getByTestId("remove-penguin-1").click();
    await expect(page.locator(".party-card")).toHaveCount(5);
    await expect(page.locator(".party-panel .chip")).toHaveText(`5 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("join-control-pad0")).toBeEnabled();
    // Every card offers a remove button (P1 can leave its seat too).
    await expect(page.locator(".party-card").first().locator(".btn-remove")).toHaveCount(1);

    // Start the run → game uses the 5-penguin party with controls in join order.
    await useCompactViewport(page);
    await startRunFromLobby(page);
    await expect(page.getByTestId("game-canvas").locator("canvas")).toBeVisible();
    const box = await page.getByTestId("game-canvas").locator("canvas").boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(240);
    expect(box?.height ?? 0).toBeGreaterThan(150);

    await waitForUi(page, "ui.screen === 'game' && ui.phase === 'field' && ui.leg === 1");
    const ui = await getUi(page);
    expect(ui.seed).not.toBeNull();
    expect(ui.localIds).toEqual([1, 2, 3, 4, 5]);
    expect(ui.localCount).toBe(5);
    expect(ui.party.map((member) => member.name)).toEqual([
      "Pebble",
      "Frosty",
      "Sprout",
      "Mochi",
      "Penguin 6",
    ]);
    expect(ui.party.map((member) => member.control)).toEqual([
      "wasd",
      "arrows",
      "pad1",
      "pad2",
      "pad3",
    ]);
    await expectNoHorizontalOverflow(page, "game field 5 local penguins");
  });

  test("clicking W/A/S/D/E in the Controls legend or pressing keys joins the matching seat", async ({
    page,
  }) => {
    await openApp(page);
    await page.getByTestId("name-input").fill("Aurora");
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();

    // Clicking any individual keycap of the WASD cluster joins the WASD seat.
    const wasdRow = page.getByTestId("control-row-wasd");
    for (const key of ["W", "A", "S", "D", "E"]) {
      await wasdRow.locator("kbd.ctl-key", { hasText: new RegExp(`^${key}$`) }).click();
      await expect(page.locator(".party-card")).toHaveCount(1);
      await expect(page.getByTestId("party-name-0")).toHaveValue("Aurora");
      await expect(page.getByTestId("party-control-0")).toHaveAttribute("data-control", "wasd");
      await expect(wasdRow.locator("button.control-btn")).toBeDisabled();
      await expect(wasdRow.locator(".controls-status")).toHaveText("P1 · Aurora");
      await page.getByTestId("remove-penguin-0").click();
      await expect(page.locator(".party-card")).toHaveCount(0);
    }

    // Pressing a gameplay key with no input focused also claims its cluster.
    await page.keyboard.press("KeyW");
    await expect(page.locator(".party-card")).toHaveCount(1);
    await expect(page.getByTestId("party-control-0")).toHaveAttribute("data-control", "wasd");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".party-card")).toHaveCount(2);
    await expect(page.getByTestId("party-control-1")).toHaveAttribute("data-control", "arrows");
    // A taken cluster's key does nothing.
    await page.keyboard.press("KeyD");
    await expect(page.locator(".party-card")).toHaveCount(2);

    // Clicking the Arrows legend row is disabled while taken; removing frees it again.
    const arrowsRow = page.getByTestId("control-row-arrows");
    await expect(arrowsRow.locator("button.control-btn")).toBeDisabled();
    await page.getByTestId("remove-penguin-1").click();
    await expect(arrowsRow.locator("button.control-btn")).toBeEnabled();
    await arrowsRow.locator("button.control-btn").click();
    await expect(page.locator(".party-card")).toHaveCount(2);
    await expect(page.getByTestId("party-control-1")).toHaveAttribute("data-control", "arrows");
  });

  test("rename in lobby updates P1 and Back returns to landing with the name", async ({ page }) => {
    await openApp(page);
    await playToLobby(page, "Aurora");

    await page.getByTestId("party-name-0").fill("Nimbus");
    await joinControl(page, "arrows");
    await page.getByTestId("party-name-1").fill("Waddles");
    await useCompactViewport(page);
    await page.getByTestId("start-run").click();

    await waitForUi(page, "ui.screen === 'game' && ui.phase === 'field'");
    const ui = await getUi(page);
    expect(ui.party.map((member) => member.name)).toEqual(["Nimbus", "Waddles"]);

    // Quit via the pause modal's Quit to lobby → same party is kept in the lobby.
    await page.getByTestId("pause-button").click();
    await expect(page.getByTestId("pause-modal")).toBeVisible();
    await page.getByTestId("quit-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Nimbus");
    await expect(page.getByTestId("party-name-1")).toHaveValue("Waddles");

    // Back to title.
    await page.getByTestId("back-to-landing").click();
    await expect(page.locator('[data-screen="landing"]')).toBeVisible();
    await expect(page.getByTestId("name-input")).toHaveValue("Nimbus");
    await expectNoHorizontalOverflow(page, "landing after back");
  });

  test("P1 on Arrow keys and P2 on WASD both drive only their own penguin", async ({
    page,
  }, testInfo) => {
    test.skip(!isDesktopProject(testInfo), "desktop keyboard flow");
    await openApp(page);
    await page.getByTestId("name-input").fill("ArrowAce");
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await joinControl(page, "arrows");
    await joinControl(page, "wasd");
    await useCompactViewport(page);
    await startRunFromLobby(page);
    await waitForUi(page, "ui.screen === 'game' && ui.phase === 'field' && state.tick > 2");

    const before = await page.evaluate(() =>
      window.__ICICLE__.getState()!.penguins.map((p) => ({ x: p.x, y: p.y })),
    );

    // ArrowRight moves P1 (the arrows seat) and leaves P2 (WASD) alone.
    await page.keyboard.down("ArrowRight");
    await waitForUi(
      page,
      "Math.hypot(state.penguins[0].x - arg.x, state.penguins[0].y - arg.y) > 0.5",
      before[0]!,
      8000,
    );
    await page.keyboard.up("ArrowRight");
    const afterArrows = await page.evaluate(() =>
      window.__ICICLE__.getState()!.penguins.map((p) => ({ x: p.x, y: p.y })),
    );
    expect(afterArrows[0]!.x - before[0]!.x).toBeGreaterThan(0.2);
    expect(
      Math.hypot(afterArrows[1]!.x - before[1]!.x, afterArrows[1]!.y - before[1]!.y),
    ).toBeLessThan(0.1);

    // KeyD moves P2 (WASD) and leaves P1 alone.
    await page.keyboard.down("KeyD");
    await waitForUi(
      page,
      "Math.hypot(state.penguins[1].x - arg.x, state.penguins[1].y - arg.y) > 0.5",
      afterArrows[1]!,
      8000,
    );
    await page.keyboard.up("KeyD");
    const afterWasd = await page.evaluate(() =>
      window.__ICICLE__.getState()!.penguins.map((p) => ({ x: p.x, y: p.y })),
    );
    expect(afterWasd[1]!.x - afterArrows[1]!.x).toBeGreaterThan(0.2);
    expect(
      Math.hypot(afterWasd[0]!.x - afterArrows[0]!.x, afterWasd[0]!.y - afterArrows[0]!.y),
    ).toBeLessThan(0.1);
  });
});
