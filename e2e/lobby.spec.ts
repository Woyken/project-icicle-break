import {
  capture,
  expect,
  expectNoHorizontalOverflow,
  getUi,
  isDesktopProject,
  isMobileProject,
  openApp,
  playToLobby,
  startRunFromLobby,
  test,
  useCompactViewport,
  waitForUi,
} from "./helpers/icicle";

const MAX_PARTY = 6;

test.describe("lobby", () => {
  test("party add/remove up to the cap, controls legend, and Start run", async ({
    page,
  }, testInfo) => {
    await openApp(page);
    await playToLobby(page, "Aurora");

    await expect(page.getByRole("heading", { level: 1 })).toContainText("Your expedition party");
    await expect(page.getByTestId("party-name-0")).toHaveValue("Aurora");
    await expect(page.locator(".party-card")).toHaveCount(1);
    await expect(page.locator(".party-panel .chip")).toHaveText(`1 / ${MAX_PARTY} penguins`);
    // P1's control hint is touch-aware: keyboard on desktop, left stick + USE on touch.
    const touch = isMobileProject(testInfo);
    await expect(page.locator(".party-controls").first()).toContainText(
      touch ? "Left stick to move · USE to interact" : "WASD to move · E or Space to interact",
    );
    await expect(page.locator("#add-penguin-note")).toContainText("Adds P2 on this keyboard");

    // The launch steps explain the wind compass (step 1 copy reworded).
    await expect(page.locator(".run-steps li").first()).toContainText(
      "Follow the slanting snow and your scarf — walk into the wind to find each igloo, warming up at campfires and shelters on the way.",
    );

    // Controls legend is complete.
    const controls = page.locator(".controls-panel");
    await expect(controls).toBeVisible();
    await expect(controls).toContainText("WASD");
    await expect(controls).toContainText("Arrow keys move · Enter interacts");
    await expect(controls).toContainText("Gamepad stick / D-pad moves");
    await expect(controls).toContainText("Left stick + USE button (play in landscape)");
    // The SOLO row (arrows double as P1 movement) only exists for a 1-penguin party.
    const soloRow = page.getByTestId("control-row-solo");
    await expect(soloRow).toBeVisible();
    await expect(soloRow).toContainText("Solo");
    await expect(soloRow).toContainText("Arrow keys also move P1");
    await expect(soloRow).toContainText("Enter interacts");
    await expect(controls).toContainText("Solo");
    await expectNoHorizontalOverflow(page, "lobby 1 penguin");

    // Add local penguin (P2).
    await page.getByTestId("add-local-penguin").click();
    await expect(page.locator(".party-card")).toHaveCount(2);
    await expect(page.locator(".party-panel .chip")).toHaveText(`2 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("party-name-1")).toHaveValue("Pebble");
    await expect(page.locator(".party-controls").nth(1)).toContainText(
      "Arrow keys to move · Enter to interact",
    );
    // SOLO row disappears once P2 joins (arrows now move P2): no "Solo" row or label remains.
    await expect(page.getByTestId("control-row-solo")).toHaveCount(0);
    await expect(controls).not.toContainText("Solo");
    await expect(controls.locator(".control-who")).toHaveText(["P1", "P2", "P3+", "Touch"]);
    await expect(page.getByTestId("remove-penguin-1")).toBeVisible();
    await expect(page.locator("#add-penguin-note")).toContainText(
      "Next penguin joins on gamepad 3, 4…",
    );
    await expect(page.locator(".launch-kicker")).toContainText("2 penguins");
    await expectNoHorizontalOverflow(page, "lobby 2 penguins");

    if (isDesktopProject(testInfo)) {
      await capture(page, "lobby-2p");
    }

    // Fill the party to the 6-penguin cap.
    for (let count = 3; count <= MAX_PARTY; count++) {
      await page.getByTestId("add-local-penguin").click();
      await expect(page.locator(".party-card")).toHaveCount(count);
    }
    await expect(page.locator(".party-panel .chip")).toHaveText(`6 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("add-local-penguin")).toBeDisabled();
    await expect(page.locator("#add-penguin-note")).toContainText("Party full");
    await expectNoHorizontalOverflow(page, "lobby 6 penguins");

    // Remove P2 → 5 penguins, add button enabled again.
    await page.getByTestId("remove-penguin-1").click();
    await expect(page.locator(".party-card")).toHaveCount(5);
    await expect(page.locator(".party-panel .chip")).toHaveText(`5 / ${MAX_PARTY} penguins`);
    await expect(page.getByTestId("add-local-penguin")).toBeEnabled();

    // P1 cannot be removed (no remove button on the first card).
    await expect(page.locator(".party-card").first().locator(".btn-remove")).toHaveCount(0);

    // Start the run from the lobby button → game screen with the 5-penguin party.
    // The game is a fixed full-viewport canvas; shrink the window here so the WebGL
    // scene stays light on software-rendered CI (lobby layout was checked at 1280×720).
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
      "Aurora",
      "Waddle",
      "Frosty",
      "Sprout",
      "Mochi",
    ]);
    await expectNoHorizontalOverflow(page, "game field 5 local penguins");
  });

  test("rename in lobby updates P1 and Back returns to landing with the name", async ({ page }) => {
    await openApp(page);
    await playToLobby(page, "Aurora");

    await page.getByTestId("party-name-0").fill("Nimbus");
    await page.getByTestId("add-local-penguin").click();
    await page.getByTestId("party-name-1").fill("Waddles");
    await useCompactViewport(page);
    await page.getByTestId("start-run").click();

    await waitForUi(page, "ui.screen === 'game' && ui.phase === 'field'");
    const ui = await getUi(page);
    expect(ui.party.map((member) => member.name)).toEqual(["Nimbus", "Waddles"]);
    await expectNoHorizontalOverflow(page, "game field after rename");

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
});
