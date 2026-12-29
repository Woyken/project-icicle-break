import {
  expect,
  freezeOnPhase,
  freezeWhen,
  getUi,
  openApp,
  penguins,
  placePenguin,
  setSpeed,
  skipCollapse,
  skipOnMobile,
  startRun,
  teleportToDoor,
  teleportToExit,
  test,
  useCompactViewport,
  visibleTestIds,
  waitForUi,
} from "./helpers/icicle";

const FORBIDDEN_HUD =
  /(cold|inventory|heat[-_]?(bar|meter|hud)|warmth|backpack|frost[-_]?(overlay|vignette|edge)|vignette)/i;

/** Visible DOM elements in the game whose class names smell like a forbidden HUD overlay. */
async function forbiddenHudElements(page: import("@playwright/test").Page): Promise<string[]> {
  return page
    .evaluate(() => {
      const out: string[] = [];
      for (const el of Array.from(
        document.querySelectorAll<HTMLElement>("[data-screen='game'] *, .top-controls *"),
      )) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const cls = typeof el.className === "string" ? el.className : "";
        const id = el.id;
        const testId = el.dataset.testid ?? "";
        out.push(`${el.tagName.toLowerCase()}|${id}|${cls}|${testId}`);
      }
      return out;
    })
    .then((entries) => entries.filter((entry) => FORBIDDEN_HUD.test(entry)));
}

/** Visible direct children of the HUD layer (should be empty when nothing is contextual). */
async function visibleHudChildren(page: import("@playwright/test").Page): Promise<number> {
  return page.evaluate(() => {
    const layer = document.querySelector<HTMLElement>(".hud-layer");
    if (!layer) return 0;
    let count = 0;
    for (const el of Array.from(layer.querySelectorAll<HTMLElement>("*"))) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) count += 1;
    }
    return count;
  });
}

test.describe("HUD invariants: no cold bars, no inventory strip, no screen frost (desktop)", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    skipOnMobile(testInfo);
    // Gameplay/state assertions don't depend on the 1280×720 layout: see useCompactViewport.
    await useCompactViewport(page);
  });

  test("field: wind tutorial is the only HUD card at leg start; hides when paused, near the igloo and after it expires", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 1001, players: ["Pip"] });
    await waitForUi(
      page,
      "ui.phase === 'field' && ui.hud.phase === 'field' && ui.hud.windTutorial?.visible === true && state.legTime < 6",
    );
    // Freeze the sim on the held tutorial state: frames still render and update the HUD, but
    // legTime stops, so the 10 s tutorial window cannot expire while slow CI round-trips
    // assert its copy, angle and DOM shape.
    await setSpeed(page, 0);
    expect((await getUi(page)).speed).toBe(0);

    // Leg-start HUD: canvas + pause + mute + the wind tutorial card, nothing else.
    const wind = page.getByTestId("wind-tutorial");
    await expect(wind).toBeVisible();
    expect(await visibleTestIds(page)).toEqual([
      "game-canvas",
      "mute-toggle",
      "pause-button",
      "wind-tutorial",
    ]);
    await expect(wind).toContainText("Waddle INTO the wind");
    await expect(wind).toContainText("arrow = igloo");
    await expect(wind).toContainText(
      "The blizzard blows OUT from the igloo — waddle upwind, toward the arrow!",
    );
    await expect(wind).toHaveAttribute("data-leg", "1");

    // Arrow angle matches the same 2:1 screen projection the renderer uses (local centroid →
    // igloo); the HUD model mirrors it, and the gust streaks point exactly the opposite way.
    const snap = await page.evaluate(() => {
      const ui = window.__ICICLE__.getUi();
      const state = window.__ICICLE__.getState();
      const el = document.querySelector<HTMLElement>('[data-testid="wind-tutorial"]');
      if (!state) throw new Error("missing run state");
      const local = state.penguins.filter((p) => ui.localIds.includes(p.id));
      const cx = local.reduce((sum, p) => sum + p.x, 0) / local.length;
      const cy = local.reduce((sum, p) => sum + p.y, 0) / local.length;
      const gx = state.layout.igloo.x - cx;
      const gy = state.layout.igloo.y - cy;
      const expectedRad = Math.atan2((gx + gy) * 16, (gx - gy) * 32);
      return {
        leg: state.leg,
        legTime: state.legTime,
        distance: Math.hypot(gx, gy),
        expectedRad,
        expectedDeg: (expectedRad * 180) / Math.PI,
        domAngle: el?.getAttribute("data-angle") ?? "",
        domAngleRad: el?.getAttribute("data-angle-rad") ?? "",
        domGustAngle: el?.getAttribute("data-gust-angle") ?? "",
        model: ui.hud.windTutorial,
      };
    });
    expect(snap.leg).toBe(1);
    expect(snap.distance).toBeGreaterThan(9);
    expect(snap.model).not.toBeNull();
    expect(snap.model?.visible).toBe(true);
    expect(snap.model?.leg).toBe(1);
    expect(snap.model?.angleRad).toBeCloseTo(snap.expectedRad, 6);
    expect(snap.model?.angleDeg).toBeCloseTo(snap.expectedDeg, 6);
    expect(snap.model?.distance).toBeCloseTo(snap.distance, 6);
    expect(snap.model?.secondsLeft ?? 0).toBeGreaterThan(0);
    expect(snap.model?.secondsLeft ?? 0).toBeLessThanOrEqual(10);
    expect(Math.abs(Number(snap.domAngleRad) - snap.expectedRad)).toBeLessThan(1e-3);
    expect(Math.abs(Number(snap.domAngle) - snap.expectedDeg)).toBeLessThan(0.02);
    const gustDiff = ((Number(snap.domGustAngle) - snap.expectedDeg + 540) % 360) - 180;
    expect(Math.abs(gustDiff), "gust streaks blow the opposite way of the arrow").toBeCloseTo(
      180,
      1,
    );
    // The arrow glyph itself is rotated to the displayed angle, and the card is compact.
    const arrowTransform = await wind
      .locator(".wind-arrow")
      .evaluate((el) => (el as HTMLElement).style.transform);
    expect(arrowTransform).toContain(`rotate(${snap.domAngle}deg)`);
    const windBox = await wind.boundingBox();
    expect(windBox).not.toBeNull();
    expect(windBox?.width ?? 0).toBeLessThanOrEqual(800);
    expect(windBox?.height ?? 0).toBeLessThanOrEqual(120);

    // No item card / prompt / banner / boss bar in the DOM at all when out in the open.
    await expect(page.getByTestId("item-card")).toHaveCount(0);
    await expect(page.getByTestId("prompt")).toHaveCount(0);
    await expect(page.getByTestId("exit-banner")).toHaveCount(0);
    await expect(page.getByTestId("transition-banner")).toHaveCount(0);
    await expect(page.getByTestId("boss-bar")).toHaveCount(0);

    // No progress bars / meters / <progress> / <meter> anywhere.
    expect(
      await page.locator("[role='progressbar'], [role='meter'], progress, meter").count(),
    ).toBe(0);

    // No DOM element with a cold / inventory / frost-overlay style class is rendered, and
    // the HUD layer holds only the tutorial copy.
    expect(await forbiddenHudElements(page)).toEqual([]);
    const text = await page.evaluate(() => document.body.innerText);
    expect(text).not.toMatch(/inventory|cold bar|heat bar|warmth|freezing meter/i);
    expect((await page.locator(".hud-layer").innerText()).trim()).toContain("Waddle INTO the wind");

    // The sim is frozen at the held opening window, so the pause / near-igloo hide checks
    // below cannot race the 10 s tutorial expiry (the HUD still updates every frame).

    // --- Pausing hides the transient tutorial behind the pause modal; resuming restores it.
    await page.getByTestId("pause-button").click();
    await expect(page.getByTestId("pause-modal")).toBeVisible();
    await waitForUi(page, "ui.paused === true && ui.hud.windTutorial === null");
    await expect(wind).toHaveCount(0);
    await page.getByTestId("resume-button").click();
    await expect(page.getByTestId("pause-modal")).toBeHidden();
    await waitForUi(
      page,
      "ui.paused === false && ui.hud.windTutorial?.visible === true && ui.hud.windTutorial.secondsLeft > 0",
    );
    await expect(wind).toBeVisible();

    // --- Near the igloo (local centroid within 9 tiles) the tutorial hides mid-window.
    const start = (await penguins(page))[0]!;
    const nearIgloo = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      if (!run) throw new Error("missing run state");
      const { igloo, door } = run.layout;
      const dx = door.x - igloo.x;
      const dy = door.y - igloo.y;
      const len = Math.hypot(dx, dy) || 1;
      return { x: igloo.x + (dx / len) * 5.5, y: igloo.y + (dy / len) * 5.5 };
    });
    await placePenguin(page, 0, nearIgloo.x, nearIgloo.y);
    await waitForUi(page, "ui.hud.windTutorial === null");
    await expect(wind).toHaveCount(0);
    // Walking back out of range brings it back while the opening window is still open.
    await placePenguin(page, 0, start.x, start.y);
    await waitForUi(page, "ui.hud.windTutorial?.visible === true");
    await expect(wind).toBeVisible();

    // --- Expiry: after the 10 s leg-1 window the card unmounts and the HUD layer is empty.
    // (Fast-forward from the frozen opening window; expiry is monotonic, no watcher needed.)
    await setSpeed(page, 8);
    await waitForUi(page, "state.legTime > 10.3 && ui.hud.windTutorial === null", null, 12000);
    await setSpeed(page, 1);
    await expect(wind).toHaveCount(0);
    expect(await visibleTestIds(page)).toEqual(["game-canvas", "mute-toggle", "pause-button"]);
    expect(await visibleHudChildren(page)).toBe(0);
    expect((await page.locator(".hud-layer").innerText()).trim()).toBe("");

    // The HUD state from the debug hook agrees: nothing contextual is active any more.
    const hud = (await page.evaluate(() => window.__ICICLE__.getUi())).hud;
    expect(hud.windTutorial).toBeNull();
    expect(hud.itemCard).toBeNull();
    expect(hud.prompt).toBeNull();
    expect(hud.exitBanner).toBeNull();
    expect(hud.banner).toBeNull();
    expect(hud.boss).toBeNull();
  });

  test("interior: the item card is the only overlay added near an offer (no inventory panel)", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 1002, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && state.tick > 1");
    await teleportToDoor(page);
    await waitForUi(page, "ui.phase === 'igloo_interior' && ui.hud.phase === 'igloo_interior'");

    // At the entry mat: canvas + controls + the single exit/intro banner, nothing else
    // (the field-only wind tutorial is gone in the interior).
    await expect(page.getByTestId("exit-banner")).toBeVisible();
    await expect(page.getByTestId("wind-tutorial")).toHaveCount(0);
    const atMat = await visibleTestIds(page);
    expect(atMat).toEqual(["exit-banner", "game-canvas", "mute-toggle", "pause-button"]);
    expect(await forbiddenHudElements(page)).toEqual([]);
    expect(
      await page.locator("[role='progressbar'], [role='meter'], progress, meter").count(),
    ).toBe(0);
    // Still no inventory strip: the HUD layer holds only the banner.
    expect((await page.locator(".hud-layer").innerText()).trim()).toMatch(
      /Igloo 1\/3 found|Gather on the exit mat|Step onto the exit mat/,
    );

    // Walk onto the first offer → item card is added; nothing else appears.
    const offer = await page.evaluate(() => {
      const state = window.__ICICLE__.getState();
      const item = state?.groundItems.find((g) => g.kind === "offer");
      if (!state || !item) throw new Error("no offer found");
      return { x: item.x, y: item.y, itemId: item.itemId };
    });
    await placePenguin(page, 0, offer.x, offer.y);
    await waitForUi(page, "ui.hud.itemCard?.itemId === arg", offer.itemId);
    await expect(page.getByTestId("item-card")).toBeVisible();
    expect(await visibleTestIds(page)).toEqual([
      "exit-banner",
      "game-canvas",
      "item-card",
      "mute-toggle",
      "pause-button",
    ]);
    expect(await forbiddenHudElements(page)).toEqual([]);
    const textWithCard = await page.evaluate(() => document.body.innerText);
    expect(textWithCard).toMatch(/pick up/i);
    expect(textWithCard).not.toMatch(/inventory|cold bar|heat bar|warmth/i);
  });

  test("boss: the boss HP bar is the only bar-like HUD element", async ({ page }) => {
    await openApp(page);
    await startRun(page, { seed: 1003, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && state.tick > 1");
    for (let leg = 1; leg <= 3; leg++) {
      await teleportToDoor(page);
      await waitForUi(page, `ui.phase === 'igloo_interior' && ui.leg === ${leg}`);
      // Freeze each collapse in-page the moment it starts; on leg 3 also freeze the boss
      // intro on arrival (the 1.5 s intro would otherwise expire during slow round-trips).
      await freezeWhen(
        page,
        `state !== null && state.phase === 'collapse' && state.leg === ${leg}`,
      );
      await teleportToExit(page);
      await waitForUi(page, `ui.phase === 'collapse' && ui.leg === ${leg} && ui.speed === 0`);
      if (leg === 3) await freezeOnPhase(page, "boss");
      await skipCollapse(page);
      await waitForUi(
        page,
        leg < 3
          ? `ui.phase === 'field' && ui.leg === ${leg + 1}`
          : "ui.phase === 'boss' && ui.bossHp === 600 && ui.speed === 0",
      );
    }
    // The boss watcher froze the 1.5 s intro on the first boss frame, so its HUD can be
    // asserted deterministically at any render speed.
    await waitForUi(
      page,
      "ui.phase === 'boss' && ui.hud.boss?.hp === 600 && ui.hud.boss?.intro === true && ui.hud.banner === null && ui.speed === 0",
    );

    // Intro: boss bar + inline "Big Frost awakens!" hint + canvas + controls ONLY.
    // There is no separate transition banner and no wind tutorial during the intro.
    await expect(page.getByTestId("transition-banner")).toHaveCount(0);
    await expect(page.getByTestId("wind-tutorial")).toHaveCount(0);
    const introHint = page.getByTestId("boss-bar").getByTestId("boss-intro-hint");
    await expect(introHint).toBeVisible();
    await expect(introHint).toHaveText("Big Frost awakens!");
    const bossBar = page.getByTestId("boss-bar");
    await expect(bossBar).toContainText("Big Frost");
    await expect(bossBar.locator(".boss-name")).toBeVisible();
    expect(await visibleTestIds(page)).toEqual([
      "boss-bar",
      "boss-hp",
      "boss-intro-hint",
      "game-canvas",
      "mute-toggle",
      "pause-button",
    ]);
    // Exactly one progressbar (Big Frost HP); no other meters/cold bars.
    expect(
      await page.locator("[role='progressbar'], [role='meter'], progress, meter").count(),
    ).toBe(1);
    expect(await forbiddenHudElements(page)).toEqual([]);

    // Once the intro clears, the inline hint disappears and the boss bar is all that remains;
    // no item card ever appears in the boss arena.
    await setSpeed(page, 1);
    await waitForUi(
      page,
      "ui.bossState === 'idle' && ui.hud.banner === null && ui.hud.boss?.intro === false",
    );
    // Freeze right at idle so the idle-HUD assertions can't race the boss's next action.
    await setSpeed(page, 0);
    await expect(page.getByTestId("boss-intro-hint")).toHaveCount(0);
    await expect(page.getByTestId("transition-banner")).toHaveCount(0);
    await expect(page.getByTestId("item-card")).toHaveCount(0);
    expect(await visibleTestIds(page)).toEqual([
      "boss-bar",
      "boss-hp",
      "game-canvas",
      "mute-toggle",
      "pause-button",
    ]);
  });
});
