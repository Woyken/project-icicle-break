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
  pressGamepadButton,
  startRunFromLobby,
  test,
  useCompactViewport,
  waitForUi,
} from "./helpers/icicle";

const MAX_PARTY = 6;

test.describe("lobby", () => {
  test("one Join slot expands into a party rail: controls join only from their own input, remove frees, cap at 6", async ({
    page,
  }, testInfo) => {
    await openApp(page);
    await page.getByTestId("name-input").fill("Aurora");
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();

    const touch = isMobileProject(testInfo);

    // Fresh lobby: one centered Join slot, no cards, Start disabled.
    await expect(page.getByTestId("join-slot")).toBeVisible();
    await expect(page.getByTestId("party-rail")).toHaveClass(/single/);
    await expect(page.locator(".party-card")).toHaveCount(0);
    await expect(page.locator(".party-panel .chip")).toHaveText(`0 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("start-run")).toBeDisabled();
    await expect(page.locator(".controls-panel")).toHaveCount(0);

    // The Gamepad icon is only a hint — clicking it (or slot gaps/title) never adds a penguin.
    await expect(page.getByTestId("join-control-pad")).toHaveAttribute(
      "aria-label",
      "Press any button on a Gamepad to join",
    );
    await page.getByTestId("join-control-pad").click();
    await page.locator(".join-seat-title").click();
    await expect(page.locator(".party-card")).toHaveCount(0);

    if (touch) {
      // Touch-first devices don't advertise keyboard seats until a physical key shows up.
      await expect(page.getByTestId("join-control-wasd")).toHaveCount(0);
      await expect(page.getByTestId("join-control-arrows")).toHaveCount(0);
      await expect(page.getByTestId("join-control-pad")).toBeVisible();
      await expect(page.getByTestId("join-control-touch")).toBeVisible();
      await expect(page.getByTestId("join-control-touch").locator(".ctl-stick")).toBeVisible();
    } else {
      await expect(page.getByTestId("join-control-wasd")).toBeVisible();
      await expect(page.getByTestId("join-control-arrows")).toBeVisible();
      await expect(page.getByTestId("join-control-pad")).toBeVisible();
      await expect(page.getByTestId("join-control-touch")).toHaveCount(0);
      // Compact grouped keycaps are real buttons: W E top row (E highlighted), A S D below.
      const wasdKeys = page.getByTestId("join-control-wasd").locator(".ctl-key");
      await expect(wasdKeys).toHaveText(["·", "W", "E", "A", "S", "D"]);
      await expect(wasdKeys.nth(2)).toHaveClass(/ctl-key-use/);
      const arrowKeys = page.getByTestId("join-control-arrows").locator(".ctl-key");
      await expect(arrowKeys).toHaveText(["·", "↑", "↵", "←", "↓", "→"]);
      await expect(arrowKeys.nth(2)).toHaveClass(/ctl-key-use/);
      for (const testId of [
        "join-key-wasd-W",
        "join-key-wasd-E",
        "join-key-wasd-A",
        "join-key-wasd-S",
        "join-key-wasd-D",
        "join-key-arrows-enter",
      ]) {
        expect(await page.getByTestId(testId).evaluate((el) => el.tagName)).toBe("BUTTON");
      }
      await expect(page.getByTestId("join-control-pad").locator("svg.ctl-pad-svg")).toBeVisible();
    }

    // --- P1: desktop joins with an ARROWS key; touch joins via the Touch control.
    if (touch) {
      await joinControl(page, "touch");
      await expect(page.getByTestId("party-control-0")).toHaveAttribute("data-control", "touch");
    } else {
      await joinControl(page, "arrows");
      await expect(page.getByTestId("party-control-0")).toHaveAttribute("data-control", "arrows");
    }
    await expect(page.locator(".party-rail")).not.toHaveClass(/single/);
    await expect(page.locator(".party-panel .chip")).toHaveText(`1 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("party-name-0")).toHaveValue("Aurora");
    await expect(page.getByTestId("start-run")).toBeEnabled();
    await expect(page.locator(".launch-kicker")).toContainText("solo penguin");
    // The taken control disappears from the Join slot (kept only as a corner icon on the card).
    if (touch) {
      await expect(page.getByTestId("join-control-touch")).toHaveCount(0);
    } else {
      await expect(page.getByTestId("join-control-arrows")).toHaveCount(0);
    }
    await expect(page.locator(".party-card .party-controls")).toHaveCount(0);
    // Corner indicator is unboxed: no background / border, tiny icon only.
    const cornerStyle = await page.getByTestId("party-control-0").evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, border: s.borderTopWidth };
    });
    expect(cornerStyle).toEqual({ bg: "rgba(0, 0, 0, 0)", border: "0px" });

    if (touch) {
      // A physical key press reveals the keyboard seats (KeyQ joins nothing by itself).
      await page.keyboard.press("KeyQ");
      await expect(page.getByTestId("join-control-wasd")).toBeVisible();
      await expect(page.getByTestId("join-control-arrows")).toBeVisible();
    }

    // --- P2 joins with WASD (tap a WASD keycap).
    await joinControl(page, "wasd");
    await expect(page.locator(".party-card")).toHaveCount(2);
    await expect(page.getByTestId("party-name-1")).toHaveValue("Pebble");
    await expect(page.getByTestId("party-control-1")).toHaveAttribute("data-control", "wasd");
    await expect(page.getByTestId("join-control-wasd")).toHaveCount(0);
    await expect(page.locator(".launch-kicker")).toContainText("2 penguins");

    // --- P3 joins from a real gamepad button press — ANY button works (button 5 here).
    await pressGamepadButton(page, 0, 5);
    await expect(page.locator(".party-card")).toHaveCount(3);
    await expect(page.getByTestId("party-control-2")).toHaveAttribute("data-control", "pad0");
    await expect(page.getByTestId("join-control-pad")).toBeVisible();
    await expect(page.locator(".party-card").nth(2)).not.toContainText("Gamepad");

    if (isDesktopProject(testInfo)) {
      await capture(page, "lobby-3p");
    }
    await expectNoHorizontalOverflow(page, "lobby 3 penguins");

    // --- Remove P1: rail re-indexes and its control returns to the Join slot.
    await page.getByTestId("remove-penguin-0").click();
    await expect(page.locator(".party-card")).toHaveCount(2);
    await expect(page.getByTestId("party-name-0")).toHaveValue("Pebble");
    await expect(page.getByTestId("party-name-1")).toHaveValue("Waddle");
    await expect(page.getByTestId("party-control-0")).toHaveAttribute("data-control", "wasd");
    await expect(page.getByTestId("party-control-1")).toHaveAttribute("data-control", "pad0");
    await expect(
      page.getByTestId(touch ? "join-control-touch" : "join-control-arrows"),
    ).toBeVisible();

    // --- Re-join the freed control as P3, then fill the remaining pads from pad buttons 9 / 12 / 0.
    await joinControl(page, touch ? "touch" : "arrows");
    await expect(page.locator(".party-card")).toHaveCount(3);
    await expect(page.getByTestId("party-control-2")).toHaveAttribute(
      "data-control",
      touch ? "touch" : "arrows",
    );
    const remainingPads: Array<[number, number]> = [
      [1, 9],
      [2, 12],
      [3, 0],
    ];
    for (const [padIndex, buttonIndex] of remainingPads) {
      const before = await page.locator(".party-card").count();
      await pressGamepadButton(page, padIndex, buttonIndex);
      await expect(page.locator(".party-card")).toHaveCount(before + 1);
    }
    await expect(page.locator(".party-card")).toHaveCount(6);
    await expect(page.locator(".party-panel .chip")).toHaveText(`6 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("join-slot")).toHaveCount(0);
    await expect(page.getByTestId("join-full")).toBeVisible();
    await expect(page.getByTestId("join-full")).toContainText("Party full");
    await expect(page.locator(".join-option")).toHaveCount(0);
    await expectNoHorizontalOverflow(page, "lobby 6 penguins");

    // Remove P2 (pad0) → 5 penguins, the Join slot returns with the freed pad option.
    await page.getByTestId("remove-penguin-1").click();
    await expect(page.locator(".party-card")).toHaveCount(5);
    await expect(page.getByTestId("join-slot")).toBeVisible();
    await expect(page.getByTestId("join-control-pad")).toBeVisible();
    await expect(page.locator(".party-card").first().locator(".party-card-remove")).toHaveCount(1);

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
    expect(ui.party.map((member) => member.control)).toEqual(
      touch
        ? ["wasd", "touch", "pad1", "pad2", "pad3"]
        : ["wasd", "arrows", "pad1", "pad2", "pad3"],
    );
    await expectNoHorizontalOverflow(page, "game field 5 local penguins");
  });

  test("tapping WASD/Arrows keycaps or pressing keys claims the matching seat", async ({
    page,
  }, testInfo) => {
    test.skip(!isDesktopProject(testInfo), "desktop keyboard flow");
    await openApp(page);
    await page.getByTestId("name-input").fill("Aurora");
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();

    // Tapping an individual keycap inside the WASD join icon joins the WASD seat.
    for (const key of ["W", "A", "S", "D", "E"]) {
      await page.getByTestId(`join-key-wasd-${key}`).click();
      await expect(page.locator(".party-card")).toHaveCount(1);
      await expect(page.getByTestId("party-name-0")).toHaveValue("Aurora");
      await expect(page.getByTestId("party-control-0")).toHaveAttribute("data-control", "wasd");
      await expect(page.getByTestId("join-control-wasd")).toHaveCount(0);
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

    // Removing P2 frees Arrows: the cluster reappears in the Join slot and a key taps it in.
    await expect(page.getByTestId("join-control-arrows")).toHaveCount(0);
    await page.getByTestId("remove-penguin-1").click();
    await expect(page.getByTestId("join-control-arrows")).toBeVisible();
    await page.getByTestId("join-key-arrows-up").click();
    await expect(page.locator(".party-card")).toHaveCount(2);
    await expect(page.getByTestId("party-control-1")).toHaveAttribute("data-control", "arrows");
  });

  test("rename in lobby updates P1 and Back returns to landing with the name", async ({ page }) => {
    await openApp(page);
    await playToLobby(page, "Aurora");

    await page.getByTestId("party-name-0").fill("Nimbus");
    await pressGamepadButton(page, 0, 0);
    await expect(page.locator(".party-card")).toHaveCount(2);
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
