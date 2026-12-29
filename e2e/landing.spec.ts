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
    // M3 online co-op is live: footer copy + the "Play online" panel (create / join).
    const landingFooter = page.locator(".landing-foot");
    await expect(landingFooter).toContainText("Online co-op · peer-to-peer");
    await expect(landingFooter).toContainText(
      "Create a room and share the link or QR — everyone connects as an equal peer, up to 6 penguins across devices, or play locally with up to six penguins on one device.",
    );
    await expect(page.locator(".build-note")).toHaveText("Blue-hour aurora · M3 preview");
    const onlinePanel = page.getByTestId("online-panel");
    await expect(onlinePanel).toBeVisible();
    await expect(page.getByTestId("create-room")).toBeVisible();
    await expect(page.getByTestId("join-code")).toBeVisible();
    await expect(page.getByTestId("join-button")).toBeVisible();
    // Opening the landing without ?room= leaves the join code empty.
    await expect(page.getByTestId("join-code")).toHaveValue("");
    // The old M0/M1 local-only placeholder note is gone.
    await expect(page.locator('[data-screen="landing"]')).not.toContainText(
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

    // Fill the name, press Enter (form submit) → Lobby starts empty until a control is clicked.
    await nameInput.fill("Aurora");
    await nameInput.press("Enter");
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await expect(page.getByTestId("party-empty")).toBeVisible();
    await expect(page.getByTestId("start-run")).toBeDisabled();
    await page.locator('[data-testid="join-panel"] .join-slot.is-default').click();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Aurora");
    await expect(page.getByTestId("start-run")).toBeEnabled();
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

    // Play uses the persisted name, and the first penguin to join gets it as P1.
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await page.locator('[data-testid="join-panel"] .join-slot.is-default').click();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Frosty");
    await expectNoHorizontalOverflow(page, "landing/lobby after reload");
  });

  test("blank name falls back to Pip and clears on Play", async ({ page }) => {
    await openApp(page);
    const nameInput = page.getByTestId("name-input");
    await nameInput.fill("   ");
    await page.getByTestId("play-button").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await page.getByTestId("join-control-wasd").click();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Pip");
  });

  test("online join validates the room code inline before contacting the network", async ({
    page,
  }) => {
    await openApp(page);
    const code = page.getByTestId("join-code");
    // Empty code → inline hint, no room join attempt, stays on the landing screen.
    await page.getByTestId("join-button").click();
    await expect(page.getByTestId("net-join-status")).toContainText(
      "Enter a room code to join, or create a new room.",
    );
    await expect(page.locator('[data-screen="landing"]')).toBeVisible();
    // Too-short / malformed code → inline hint; a `~` code with a bad suffix is rejected too.
    await code.fill("no");
    await page.getByTestId("join-button").click();
    await expect(page.getByTestId("net-join-status")).toContainText("That code doesn't look right");
    await code.fill("abcd~short");
    await page.getByTestId("join-button").click();
    await expect(page.getByTestId("net-join-status")).toContainText("That code doesn't look right");
    await expect(page.locator('[data-screen="landing"]')).toBeVisible();
    expect((await page.evaluate(() => window.__ICICLE__.getUi())).netRole).toBe("local");
  });
});
