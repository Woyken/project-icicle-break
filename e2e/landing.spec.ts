import {
  capture,
  expect,
  expectNoHorizontalOverflow,
  isDesktopProject,
  isMobileProject,
  openApp,
  test,
} from "./helpers/icicle";

test.describe("landing screen", () => {
  test("shows title, name input and Play → Lobby without overflow or audio errors", async ({
    page,
  }, testInfo) => {
    await openApp(page);

    await expect(page).toHaveTitle("Project Icicle Break");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Project Icicle Break");
    await expect(page.locator('[data-screen="landing"]')).toContainText("How to play");

    const nameInput = page.getByTestId("name-input");
    await expect(nameInput).toBeVisible();
    await expect(nameInput).toHaveValue("Pip");
    await expect(page.getByTestId("play-button")).toBeVisible();
    await expect(page.getByTestId("play-button")).toContainText("Play");
    // Honest M3 note instead of dead multiplayer controls.
    await expect(page.locator('[data-screen="landing"]')).toContainText(
      "This preview plays locally with up to six penguins on one device.",
    );
    // Audio hint and the "Steer" briefing adapt to touch vs keyboard/mouse sessions.
    const touch = isMobileProject(testInfo);
    await expect(
      page.getByText(touch ? "Tap anywhere for sound" : "Click anywhere for sound"),
    ).toBeVisible();
    const howCard = page.locator(".how-card");
    await expect(howCard.locator(".how-step", { hasText: "Steer" })).toContainText(
      touch
        ? "Left stick to move. Snowballs auto-aim and auto-throw."
        : "WASD or arrow keys. Snowballs auto-aim and auto-throw.",
    );
    // "Reach the igloo" keeps the original sentence and appends the wind-compass hint.
    await expect(howCard.locator(".how-step", { hasText: "Reach the igloo" })).toContainText(
      "The blizzard blows out from the hidden igloo — walk into the wind to its glowing door. Follow the slanting snow and your scarf.",
    );
    await expect(howCard.locator(".how-step", { hasText: "Pick 1 of 3" })).toContainText(
      "Choose an offer inside, then step onto the exit mat to leave.",
    );
    await expectNoHorizontalOverflow(page, "landing");

    if (isDesktopProject(testInfo)) {
      await capture(page, "landing");
    }

    // First gesture unlocks audio (pointerdown listener) and must not throw or log errors.
    await nameInput.click();
    await expect(page.getByText("Sound on — cozy up the volume")).toBeVisible({ timeout: 5000 });

    // Fill the name, press Enter (form submit) → Lobby shows the committed name.
    await nameInput.fill("Aurora");
    await nameInput.press("Enter");
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await expect(page.getByTestId("start-run")).toBeVisible();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Aurora");
    await expectNoHorizontalOverflow(page, "lobby after Play");
  });

  test("keeps the player name after a reload (localStorage persistence)", async ({ page }) => {
    await openApp(page);
    const nameInput = page.getByTestId("name-input");
    await nameInput.fill("Frosty");
    await nameInput.blur();
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("icicle-break.name")))
      .toBe("Frosty");

    await page.reload();
    await expect(page.locator('[data-screen="landing"]')).toBeVisible();
    await expect(page.getByTestId("name-input")).toHaveValue("Frosty");

    // Play uses the persisted name, and the lobby shows it as P1.
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Frosty");
    await expectNoHorizontalOverflow(page, "landing/lobby after reload");
  });

  test("blank name falls back to Pip and clears on Play", async ({ page }) => {
    await openApp(page);
    const nameInput = page.getByTestId("name-input");
    await nameInput.fill("   ");
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Pip");
  });
});
