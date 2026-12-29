/**
 * Visual-review evidence: stable desktop screenshots (1280×720, full page) saved to
 * C:/Users/karol/AppData/Local/Temp/opencode/icicle/e2e-<name>.png (not committed).
 * Landing + lobby-2p are captured by landing.spec.ts / lobby.spec.ts; the mobile
 * shots (mobile-field, mobile-touch, portrait-guard) by mobile.spec.ts.
 *
 * Smooth igloo transitions run in real time (enter 1.2 s, exit 0.55 s), so interior and
 * collapse captures freeze the sim and wait for the transition to settle first.
 */
import {
  capture,
  expect,
  fastForwardToBoss,
  freezeOnPhase,
  freezeWhen,
  hurtBoss,
  interior,
  killBoss,
  openApp,
  placePenguin,
  setSpeed,
  settleFrames,
  settleTransition,
  skipOnMobile,
  startRun,
  teleportToDoor,
  test,
  waitForUi,
  wipeParty,
} from "./helpers/icicle";

test.describe.configure({ mode: "serial" });

test.describe("visual review screenshots (desktop)", () => {
  test.beforeEach(({ browserName: _browserName }, testInfo) => {
    // Visual-review captures are local-only evidence: under the software-rendered CI
    // runner they are slow, flaky and not needed for any product check.
    test.skip(Boolean(process.env.CI), "review-only captures are skipped in CI");
    skipOnMobile(testInfo);
  });

  test("field-start (with wind tutorial) and field-igloo (tutorial hidden near igloo)", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 20261229, players: ["Pip"] });
    await waitForUi(
      page,
      "ui.phase === 'field' && ui.leg === 1 && state.tick > 20 && ui.hud.windTutorial?.visible === true",
    );
    // Leg-start wind compass tutorial is part of the field HUD.
    const wind = page.getByTestId("wind-tutorial");
    await expect(wind).toBeVisible();
    await expect(wind).toHaveAttribute("data-leg", "1");
    await settleFrames(page, 4);
    await capture(page, "field-start");

    // Stand a few tiles short of the igloo door (outside the 1.6-tile door zone) so the
    // camera settles on the igloo, dome, door ring and warm glow. Distance < 9 tiles hides
    // the wind tutorial.
    const spot = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      if (!run) throw new Error("missing run state");
      const { igloo, door } = run.layout;
      const dx = door.x - igloo.x;
      const dy = door.y - igloo.y;
      const len = Math.hypot(dx, dy) || 1;
      return { x: igloo.x + (dx / len) * 5.2, y: igloo.y + (dy / len) * 5.2 };
    });
    await placePenguin(page, 0, spot.x, spot.y);
    const tickNow = await page.evaluate(() => window.__ICICLE__.getState()?.tick ?? 0);
    await waitForUi(page, `state.tick > ${tickNow + 24}`);
    await settleFrames(page, 4);
    expect((await page.evaluate(() => window.__ICICLE__.getUi())).phase).toBe("field");
    await expect(wind).toHaveCount(0);
    await capture(page, "field-igloo");
  });

  test("interior (settled after the enter transition) and item-card", async ({ page }) => {
    await openApp(page);
    await startRun(page, { seed: 20261229, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 1 && state.tick > 1");

    // Interior at the bottom entry mat: intro banner + 3 offers mid-room + chest at the top.
    // The in-page watcher freezes the sim on the first interior frame so the HUD stays at
    // the intro banner, then we wait in real time for the 1.2 s exterior→interior reveal.
    await freezeOnPhase(page, "igloo_interior");
    await teleportToDoor(page);
    await waitForUi(page, "ui.phase === 'igloo_interior' && ui.leg === 1 && ui.speed === 0");
    await expect(page.getByTestId("exit-banner")).toBeVisible();
    await expect(page.getByTestId("wind-tutorial")).toHaveCount(0);
    await settleTransition(page, "enter");
    await settleFrames(page, 4);
    await capture(page, "interior");

    // Item card open on the first personal offer (HUD still updates while the sim is frozen).
    const offer = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      const item = run?.groundItems.find((g) => g.kind === "offer");
      if (!item) throw new Error("no offer found");
      return { x: item.x, y: item.y, itemId: item.itemId };
    });
    await placePenguin(page, 0, offer.x, offer.y);
    await waitForUi(page, "ui.hud.itemCard?.itemId === arg", offer.itemId);
    await expect(page.getByTestId("item-card")).toBeVisible();
    await settleFrames(page, 4);
    await capture(page, "item-card");
  });

  test("exit-countdown (3 penguins, majority on the top exit mat)", async ({ page }) => {
    await openApp(page);
    await startRun(page, { seed: 8080, players: ["Pip", "Pebble", "Waddle"] });
    await waitForUi(page, "ui.phase === 'field' && ui.localCount === 3 && state.tick > 1");
    await teleportToDoor(page);
    await waitForUi(page, "ui.phase === 'igloo_interior' && ui.party.length === 3");
    // Let the enter reveal settle before staging the countdown.
    await settleTransition(page, "enter");
    const room = await interior(page);
    const cx = room.exit.x + room.exit.w / 2;
    const cy = room.exit.y + room.exit.h / 2;
    // Freeze in-page once the running countdown reads 8.6 s ("Leaving in 9…") so the banner
    // text and progress bar are held at that exact state for the capture.
    await freezeWhen(
      page,
      "state !== null && state.interior !== null && state.interior.exitRunning === true && state.interior.exitTimer <= 8.6",
    );
    await placePenguin(page, 0, cx, cy);
    await placePenguin(page, 1, cx + 0.35, cy);
    await placePenguin(page, 2, 8, 4);
    await waitForUi(
      page,
      "ui.phase === 'igloo_interior' && state.interior !== null && state.interior.exitRunning === true && state.interior.exitTimer <= 8.6 && state.interior.exitTimer > 8.0 && ui.hud.exitBanner?.tone === 'leaving' && ui.speed === 0",
    );
    await expect(page.getByTestId("exit-banner")).toContainText(/Leaving in 9…/);
    await settleFrames(page, 4);
    await capture(page, "exit-countdown");
  });

  test("boss-roar and victory", async ({ page }) => {
    await openApp(page);
    await startRun(page, { seed: 6060, players: ["Pip"] });
    // Freeze the boss intro on arrival; the exit overlay still finishes in real time.
    await fastForwardToBoss(page, { freezeBoss: true });
    await settleTransition(page, "exit");
    await waitForUi(page, "ui.phase === 'boss' && ui.bossState === 'intro' && ui.speed === 0");
    await setSpeed(page, 1);
    await waitForUi(page, "ui.bossState === 'idle' && (ui.hud.boss?.hp ?? 0) >= 580", null, 12000);

    await hurtBoss(page, 210);
    await waitForUi(
      page,
      "ui.bossState === 'roar' && ui.hud.banner?.tone === 'roar' && ui.hud.boss?.roaring === true",
    );
    const roarTick = await page.evaluate(() => window.__ICICLE__.getState()?.tick ?? 0);
    await waitForUi(page, `state.tick > ${roarTick + 8}`);
    await setSpeed(page, 0); // freeze the roar FX so the screenshot is stable
    await settleFrames(page, 4);
    await capture(page, "boss-roar");

    await setSpeed(page, 1);
    await killBoss(page);
    await waitForUi(page, "ui.phase === 'results' && ui.result?.victory === true");
    await expect(page.getByTestId("results-title")).toHaveText("Victory!");
    await settleFrames(page, 6);
    await capture(page, "victory");
  });

  test("wipe results (2 penguins downed in the field)", async ({ page }) => {
    await openApp(page);
    await startRun(page, { seed: 9001, players: ["Pip", "Pebble"] });
    await waitForUi(
      page,
      "ui.phase === 'field' && ui.leg === 1 && state.tick > 18 && ui.hud.windTutorial?.visible === true",
    );
    await wipeParty(page);
    await waitForUi(
      page,
      "ui.phase === 'results' && ui.result?.victory === false && ui.hud.phase === 'results'",
    );
    await expect(page.getByTestId("results-title")).toHaveText("Wiped");
    // The field tutorial (and every other field overlay) unmounts on the results screen.
    await expect(page.getByTestId("wind-tutorial")).toHaveCount(0);
    await settleFrames(page, 6);
    await capture(page, "wipe");
  });
});
