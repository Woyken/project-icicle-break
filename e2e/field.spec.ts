import {
  expect,
  getUi,
  openApp,
  penguins,
  skipOnMobile,
  snapshot,
  startRun,
  test,
  useCompactViewport,
  waitForUi,
} from "./helpers/icicle";

test.describe("field gameplay (desktop)", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    skipOnMobile(testInfo);
    // Gameplay/state assertions don't depend on the 1280×720 layout: see useCompactViewport.
    await useCompactViewport(page);
  });

  test("starts a deterministic seeded run with a live canvas and state", async ({ page }) => {
    const seed = 20261229;
    await openApp(page);
    await startRun(page, { seed, players: ["Pip"] });

    await waitForUi(
      page,
      `ui.screen === 'game' && ui.phase === 'field' && ui.leg === 1 && ui.seed === ${seed}`,
    );

    const ui = await getUi(page);
    expect(ui.hasState).toBe(true);
    expect(ui.paused).toBe(false);
    expect(ui.speed).toBe(1);
    expect(ui.result).toBeNull();
    expect(ui.localIds).toEqual([1]);
    expect(ui.localCount).toBe(1);
    expect(ui.igloosReached).toBe(0);
    expect(ui.bossHp).toBeNull();
    expect(ui.hud.phase).toBe("field");
    expect(ui.hud.itemCard).toBeNull();
    expect(ui.hud.prompt).toBeNull();
    expect(ui.hud.boss).toBeNull();

    const state = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      if (!run) throw new Error("missing run state");
      return {
        seed: run.seed,
        phase: run.phase,
        leg: run.leg,
        tick: run.tick,
        time: run.time,
        penguins: run.penguins.length,
        heat: run.penguins[0]?.heat,
        obstacles: run.layout.obstacles.length,
        fires: run.layout.fires.length,
        shelters: run.layout.shelters.length,
        iglooDist: run.layout.iglooDist,
      };
    });
    expect(state.seed).toBe(seed);
    expect(state.phase).toBe("field");
    expect(state.leg).toBe(1);
    expect(state.penguins).toBe(1);
    // The live loop may already have drained a little heat while we sample via debug.
    expect(state.heat).toBeGreaterThan(50);
    expect(state.heat).toBeLessThanOrEqual(100);
    expect(state.obstacles).toBeGreaterThanOrEqual(28);
    expect(state.obstacles).toBeLessThanOrEqual(40);
    expect(state.fires).toBeGreaterThanOrEqual(2);
    expect(state.fires).toBeLessThanOrEqual(4);
    expect(state.shelters).toBeGreaterThanOrEqual(1);
    expect(state.shelters).toBeLessThanOrEqual(2);
    expect(state.iglooDist).toBeGreaterThan(60);

    // The simulation clock is actually running.
    await waitForUi(page, `state.tick > ${state.tick + 3}`);

    // Pixi canvas fills the game wrapper and has a real backing store.
    const canvas = page.getByTestId("game-canvas").locator("canvas");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(Math.abs((box?.width ?? 0) - (viewport?.width ?? 0))).toBeLessThanOrEqual(2);
    expect(Math.abs((box?.height ?? 0) - (viewport?.height ?? 0))).toBeLessThanOrEqual(2);
    const backing = await canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      return { width: c.width, height: c.height };
    });
    expect(backing.width).toBeGreaterThan(200);
    expect(backing.height).toBeGreaterThan(120);
  });

  test("WASD and arrow keys move the penguin; heat drains over time", async ({ page }) => {
    await openApp(page);
    await startRun(page, { seed: 4242, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && state.tick > 2");

    // --- WASD: D (screen right) → ground (+x, -y) in the isometric projection.
    const start = (await penguins(page))[0]!;
    expect(start.heat).toBeLessThanOrEqual(100);
    await page.keyboard.down("KeyD");
    await waitForUi(
      page,
      "Math.hypot(state.penguins[0].x - arg.x, state.penguins[0].y - arg.y) > 0.6",
      { x: start.x, y: start.y },
      8000,
    );
    await page.keyboard.up("KeyD");
    const afterD = (await penguins(page))[0]!;
    const dx = afterD.x - start.x;
    const dy = afterD.y - start.y;
    expect(dx, "D should move the penguin to the right on screen (+x ground)").toBeGreaterThan(0.2);
    expect(dy, "D should move the penguin up-right on screen (-y ground)").toBeLessThan(-0.2);
    expect(afterD.x === start.x && afterD.y === start.y).toBe(false);
    expect(afterD.heat, "heat should drain while outside warmth").toBeLessThan(start.heat);

    // Releasing the key stops movement.
    const resting = (await penguins(page))[0]!;
    await page.waitForTimeout(250);
    const restingLater = (await penguins(page))[0]!;
    expect(Math.hypot(restingLater.x - resting.x, restingLater.y - resting.y)).toBeLessThan(0.25);

    // --- Arrow keys also drive P1 in a solo run: ArrowUp → ground (-x, -y).
    await page.keyboard.down("ArrowUp");
    await waitForUi(
      page,
      "Math.hypot(state.penguins[0].x - arg.x, state.penguins[0].y - arg.y) > 0.5",
      { x: afterD.x, y: afterD.y },
      8000,
    );
    await page.keyboard.up("ArrowUp");
    const afterUp = (await penguins(page))[0]!;
    expect(afterUp.x - afterD.x).toBeLessThan(-0.2);
    expect(afterUp.y - afterD.y).toBeLessThan(-0.2);

    // --- W and A also move (diagonal samples of the other two screen directions).
    const beforeWA = (await penguins(page))[0]!;
    await page.keyboard.down("KeyW");
    await waitForUi(
      page,
      "Math.hypot(state.penguins[0].x - arg.x, state.penguins[0].y - arg.y) > 0.4",
      { x: beforeWA.x, y: beforeWA.y },
      8000,
    );
    await page.keyboard.up("KeyW");
    const afterW = (await penguins(page))[0]!;
    expect(afterW.x - beforeWA.x).toBeLessThan(-0.15);
    expect(afterW.y - beforeWA.y).toBeLessThan(-0.15);

    await page.keyboard.down("KeyA");
    await waitForUi(
      page,
      "Math.hypot(state.penguins[0].x - arg.x, state.penguins[0].y - arg.y) > 0.4",
      { x: afterW.x, y: afterW.y },
      8000,
    );
    await page.keyboard.up("KeyA");
    const afterA = (await penguins(page))[0]!;
    expect(afterA.x - afterW.x).toBeLessThan(-0.15);
    expect(afterA.y - afterW.y).toBeGreaterThan(0.15);

    // --- Passive drain: standing still also cools the penguin down.
    const beforeIdle = (await penguins(page))[0]!;
    await waitForUi(
      page,
      "state.penguins[0].heat < arg.heat - 0.05",
      { heat: beforeIdle.heat },
      8000,
    );
    const afterIdle = (await penguins(page))[0]!;
    expect(afterIdle.heat).toBeLessThan(beforeIdle.heat);
  });

  test("two local penguins: WASD moves P1 and Arrow keys move P2 (local co-op controls)", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 4243, players: ["Pip", "Pebble"] });
    await waitForUi(page, "ui.phase === 'field' && ui.localCount === 2 && state.tick > 2");

    const [p1Start, p2Start] = await penguins(page);
    expect(p1Start!.name).toBe("Pip");
    expect(p2Start!.name).toBe("Pebble");

    // D moves only P1.
    await page.keyboard.down("KeyD");
    await waitForUi(
      page,
      "Math.hypot(state.penguins[0].x - arg.x, state.penguins[0].y - arg.y) > 0.5",
      { x: p1Start!.x, y: p1Start!.y },
      8000,
    );
    await page.keyboard.up("KeyD");
    const [p1AfterD, p2Idle] = await penguins(page);
    expect(Math.hypot(p1AfterD!.x - p1Start!.x, p1AfterD!.y - p1Start!.y)).toBeGreaterThan(0.5);
    expect(Math.hypot(p2Idle!.x - p2Start!.x, p2Idle!.y - p2Start!.y)).toBeLessThan(0.1);

    // ArrowRight moves only P2 (P1 stays put).
    await page.keyboard.down("ArrowRight");
    await waitForUi(
      page,
      "Math.hypot(state.penguins[1].x - arg.x, state.penguins[1].y - arg.y) > 0.5",
      { x: p2Idle!.x, y: p2Idle!.y },
      8000,
    );
    await page.keyboard.up("ArrowRight");
    const [p1Rest, p2AfterRight] = await penguins(page);
    expect(p2AfterRight!.x - p2Idle!.x).toBeGreaterThan(0.2);
    expect(p2AfterRight!.y - p2Idle!.y).toBeLessThan(-0.2);
    expect(Math.hypot(p1Rest!.x - p1AfterD!.x, p1Rest!.y - p1AfterD!.y)).toBeLessThan(0.1);
  });

  test("pause button and Esc freeze tick/time; Resume continues", async ({ page }) => {
    await openApp(page);
    await startRun(page, { seed: 99, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && state.tick > 3");

    // --- Pause via HUD button.
    const pauseButton = page.getByTestId("pause-button");
    await expect(pauseButton).toBeVisible();
    await pauseButton.click();
    await expect(page.getByTestId("pause-modal")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();
    await waitForUi(page, "ui.paused === true");

    const frozenA = await snapshot(page);
    await page.waitForTimeout(400);
    const frozenB = await snapshot(page);
    expect(frozenB.tick, "tick must not advance while paused").toBe(frozenA.tick);
    expect(frozenB.time, "sim time must not advance while paused").toBe(frozenA.time);
    expect(frozenB.legTime, "leg timer must not advance while paused").toBe(frozenA.legTime);

    // --- Resume via modal button.
    await page.getByTestId("resume-button").click();
    await expect(page.getByTestId("pause-modal")).toBeHidden();
    await waitForUi(page, "ui.paused === false");
    await waitForUi(page, `state.tick > ${frozenB.tick + 2}`);
    const resumed = await snapshot(page);
    expect(resumed.time).toBeGreaterThan(frozenB.time);

    // --- Pause via Esc, resume via Esc.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pause-modal")).toBeVisible();
    await waitForUi(page, "ui.paused === true");
    const escA = await snapshot(page);
    await page.waitForTimeout(400);
    const escB = await snapshot(page);
    expect(escB.tick).toBe(escA.tick);
    expect(escB.time).toBe(escA.time);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pause-modal")).toBeHidden();
    await waitForUi(page, "ui.paused === false");
    await waitForUi(page, `state.tick > ${escB.tick + 2}`);

    // --- P also pauses; Resume button brings it back.
    await page.keyboard.press("KeyP");
    await expect(page.getByTestId("pause-modal")).toBeVisible();
    await waitForUi(page, "ui.paused === true");
    await page.getByTestId("resume-button").click();
    await waitForUi(page, "ui.paused === false");
    await expect(page.getByTestId("pause-modal")).toBeHidden();
  });

  test("mute toggle flips aria-pressed, persists across reload, and is available in game", async ({
    page,
  }) => {
    await openApp(page);
    const mute = page.getByTestId("mute-toggle");
    await expect(mute).toBeVisible();
    await expect(mute).toHaveAttribute("aria-pressed", "false");
    await expect(mute).toHaveAttribute("aria-label", "Mute audio");

    await startRun(page, { seed: 7, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field'");

    await mute.click();
    await expect(mute).toHaveAttribute("aria-pressed", "true");
    await expect(mute).toHaveAttribute("aria-label", "Unmute audio");
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("icicle-break.muted")))
      .toBe("1");

    // Persisted after a full reload (fresh page → landing still shows muted state).
    await page.reload();
    await expect(page.locator('[data-screen="landing"]')).toBeVisible();
    await expect(page.getByTestId("mute-toggle")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("mute-toggle")).toHaveAttribute("aria-label", "Unmute audio");

    // And un-muting persists too.
    await page.getByTestId("mute-toggle").click();
    await expect(page.getByTestId("mute-toggle")).toHaveAttribute("aria-pressed", "false");
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("icicle-break.muted")))
      .toBe("0");
    await page.reload();
    await expect(page.getByTestId("mute-toggle")).toHaveAttribute("aria-pressed", "false");
  });
});
