import {
  expect,
  interior,
  openApp,
  placePenguin,
  setSpeed,
  skipCollapse,
  skipOnMobile,
  startRun,
  teleportToDoor,
  test,
  useCompactViewport,
  visibleTestIds,
  waitForUi,
} from "./helpers/icicle";

test.describe("interior exit countdown + strict majority reset (desktop)", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    skipOnMobile(testInfo);
    // Gameplay/state assertions don't depend on the 1280×720 layout: see useCompactViewport.
    await useCompactViewport(page);
  });

  test("3 penguins: majority starts countdown, stepping away resets it, all-in exits instantly", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 8080, players: ["Pip", "Pebble", "Waddle"] });
    await waitForUi(page, "ui.phase === 'field' && ui.localCount === 3 && state.tick > 1");
    await teleportToDoor(page);
    await waitForUi(page, "ui.phase === 'igloo_interior' && ui.party.length === 3");

    const room = await interior(page);
    const cx = room.exit.x + room.exit.w / 2;
    const cy = room.exit.y + room.exit.h / 2;

    // P1 + P2 (2 of 3 = strict majority) inside the exit zone; P3 stays near the middle.
    await placePenguin(page, 0, cx, cy);
    await placePenguin(page, 1, cx + 0.3, cy);
    await placePenguin(page, 2, 8, 4);

    // Countdown starts at 10 s and visibly ticks down: "Leaving in N…".
    // Read the timer in the same evaluate that first sees the "leaving" banner so slow
    // software-rendered frames cannot skew the sample with extra round-trips.
    const t1 =
      (await waitForUi<number>(
        page,
        "ui.phase === 'igloo_interior' && state.interior?.exitRunning === true && ui.hud.exitBanner?.tone === 'leaving' ? state.interior.exitTimer : 0",
      )) ?? 0;
    expect(t1).toBeGreaterThan(1);
    expect(t1).toBeLessThanOrEqual(10);
    const banner = page.getByTestId("exit-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("data-tone", "leaving");
    await expect(banner).toContainText(/Leaving in \d+…/);
    await expect(banner).toContainText("Hold the exit mat as a majority to leave");

    await waitForUi(
      page,
      "state.interior !== null && state.interior.exitRunning === true && state.interior.exitTimer < arg - 0.3",
      t1,
    );
    const t2 = (await interior(page)).exitTimer;
    expect(t2).toBeLessThan(t1);

    // Let it count down well below 10 s, then break the majority (P1 walks off the mat).
    await waitForUi(
      page,
      "ui.phase === 'igloo_interior' && state.interior !== null && state.interior.exitRunning === true && state.interior.exitTimer < 8.4",
      null,
      4000,
    );
    await placePenguin(page, 0, 8, 4);

    // Majority broken → timer stops and snaps back to 10 s, reset flash appears.
    await waitForUi(
      page,
      "ui.phase === 'igloo_interior' && state.interior !== null && state.interior.exitRunning === false && state.interior.exitTimer === 10 && ui.hud.exitBanner?.tone === 'reset'",
    );
    await expect(banner).toHaveAttribute("data-tone", "reset");
    await expect(banner).toContainText("Timer reset — keep a majority on the door mat!");
    await expect(banner).toContainText("The countdown restarts at 10 s when a majority returns");
    await expect(banner).not.toContainText("Leaving in");

    // Timer stays stopped at 10 while only one penguin is on the mat.
    const stoppedA = await interior(page);
    await page.waitForTimeout(300);
    const stoppedB = await interior(page);
    expect(stoppedA.exitRunning).toBe(false);
    expect(stoppedA.exitTimer).toBe(10);
    expect(stoppedB.exitRunning).toBe(false);
    expect(stoppedB.exitTimer).toBe(10);

    // Reset flash clears to the idle instruction after ~1.8 s sim time.
    await waitForUi(page, "ui.hud.exitBanner?.tone === 'idle'", null, 5000);
    await expect(banner).toHaveAttribute("data-tone", "idle");
    await expect(banner).toContainText("Gather on the exit mat to leave");

    // Majority returns → countdown restarts from a full 10 s (not where it stopped).
    await placePenguin(page, 0, cx, cy);
    await waitForUi(
      page,
      "ui.phase === 'igloo_interior' && state.interior !== null && state.interior.exitRunning === true && state.interior.exitTimer > 9.5 && ui.hud.exitBanner?.tone === 'leaving'",
    );
    await expect(banner).toHaveAttribute("data-tone", "leaving");
    await expect(banner).toContainText(/Leaving in (9|10)…/);

    // Everyone steps onto the mat → instant exit/collapse (no waiting for 0).
    await placePenguin(page, 2, cx - 0.3, cy);
    await waitForUi(page, "ui.phase === 'collapse' && state.collapseNext === 'field'");
    // Freeze the collapse animation so the banner can be asserted at any render speed.
    await setSpeed(page, 0);
    const transition = page.getByTestId("transition-banner");
    await expect(transition).toBeVisible();
    await expect(transition).toHaveAttribute("data-tone", "collapse");
    await expect(transition).toContainText("Everyone's in — off we go!");
    await expect(transition).toHaveAttribute("data-celebrate", "true");
    await expect(page.getByTestId("exit-banner")).toHaveCount(0);
    expect(await visibleTestIds(page)).not.toContain("wind-tutorial");

    // Skip the collapse animation → leg 2 field with all 3 penguins.
    await setSpeed(page, 1);
    await skipCollapse(page);
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 2 && ui.igloosReached === 1");

    // Legs 2–3 use the shorter 5 s tutorial window: visible at leg start with data-leg="2",
    // then unmounted once legTime passes 5 s, leaving only the canvas + controls.
    const wind = page.getByTestId("wind-tutorial");
    await expect(wind).toBeVisible();
    await expect(wind).toHaveAttribute("data-leg", "2");
    await expect(wind).toContainText("Waddle INTO the wind");
    await setSpeed(page, 8);
    await waitForUi(page, "state.legTime > 5.2 && ui.hud.windTutorial === null", null, 8000);
    await setSpeed(page, 1);
    await expect(wind).toHaveCount(0);
    expect(await visibleTestIds(page)).toEqual(["game-canvas", "mute-toggle", "pause-button"]);
  });

  test("2 penguins: one on the mat is NOT a majority (no countdown); both in exits instantly", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 8081, players: ["Pip", "Pebble"] });
    await waitForUi(page, "ui.phase === 'field' && ui.localCount === 2 && state.tick > 1");
    await teleportToDoor(page);
    await waitForUi(page, "ui.phase === 'igloo_interior' && ui.party.length === 2");

    const room = await interior(page);
    const cx = room.exit.x + room.exit.w / 2;
    const cy = room.exit.y + room.exit.h / 2;

    // Only P1 in the exit zone → 1 of 2 is not > half, so no countdown and no exit.
    await placePenguin(page, 0, cx, cy);
    await placePenguin(page, 1, 8, 4);
    const tick0 = await page.evaluate(() => window.__ICICLE__.getState()?.tick ?? 0);
    await waitForUi(page, `state.tick > ${tick0 + 12}`);

    const waiting = await interior(page);
    expect(waiting.exitRunning).toBe(false);
    expect(waiting.exitTimer).toBe(10);
    const banner = page.getByTestId("exit-banner");
    await expect(banner).not.toContainText("Leaving in");
    await expect(banner).not.toHaveAttribute("data-tone", "leaving");

    // P2 joins P1 on the mat → all in → instant exit.
    await placePenguin(page, 1, cx + 0.3, cy);
    await waitForUi(page, "ui.phase === 'collapse' && state.collapseNext === 'field'", null, 3000);
    await setSpeed(page, 0);
    await expect(page.getByTestId("transition-banner")).toContainText("Everyone's in — off we go!");
  });

  test("countdown reaching 0 fires the exit with a majority while one stays behind (no faint)", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 8082, players: ["Pip", "Pebble", "Waddle"] });
    await waitForUi(page, "ui.phase === 'field' && ui.localCount === 3 && state.tick > 1");
    await teleportToDoor(page);
    await waitForUi(page, "ui.phase === 'igloo_interior' && ui.party.length === 3");

    const room = await interior(page);
    const cx = room.exit.x + room.exit.w / 2;
    const cy = room.exit.y + room.exit.h / 2;
    await placePenguin(page, 0, cx, cy);
    await placePenguin(page, 1, cx + 0.3, cy);
    await placePenguin(page, 2, 8, 4);

    await setSpeed(page, 3);
    await waitForUi(page, "ui.phase === 'igloo_interior' && state.interior?.exitRunning === true");
    // The countdown runs all the way down and fires the exit at 0.
    await waitForUi(
      page,
      "ui.phase === 'igloo_interior' && state.interior !== null && state.interior.exitTimer < 1",
      null,
      8000,
    );
    await waitForUi(page, "ui.phase === 'collapse' && state.collapseNext === 'field'", null, 4000);

    // Freeze the collapse so the non-celebratory banner can be inspected deterministically.
    await setSpeed(page, 0);
    const transition = page.getByTestId("transition-banner");
    await expect(transition).toBeVisible();
    await expect(transition).toHaveAttribute("data-tone", "collapse");
    await expect(transition).toContainText("The wind tears the igloo apart");
    await expect(transition).toContainText("Walk into the wind — the next igloo waits upwind.");
    await expect(transition).not.toContainText("Everyone's in");
    await expect(page.getByTestId("wind-tutorial")).toHaveCount(0);

    // Resume, skip collapse → leg 2 with everyone moved along, no faint/frostbite.
    await setSpeed(page, 1);
    await skipCollapse(page);
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 2");
    const after = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      if (!run) throw new Error("missing run state");
      return {
        leg: run.leg,
        igloosReached: run.igloosReached,
        penguins: run.penguins.map((p) => ({
          name: p.name,
          state: p.state,
          frostbite: p.frostbite,
          maxHeat: p.maxHeat,
        })),
      };
    });
    expect(after.leg).toBe(2);
    expect(after.igloosReached).toBe(1);
    expect(after.penguins).toHaveLength(3);
    for (const penguin of after.penguins) {
      expect(penguin.state).toBe("normal");
      expect(penguin.frostbite).toBe(false);
      expect(penguin.maxHeat).toBe(100);
    }
  });
});
