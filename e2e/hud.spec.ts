import {
  expect,
  openApp,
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

  test("field: only the canvas + pause + mute exist; no item card while nothing is nearby", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 1001, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && ui.hud.phase === 'field' && state.tick > 3");

    // Exactly three testids exist on the whole page in a fresh field.
    expect(await visibleTestIds(page)).toEqual(["game-canvas", "mute-toggle", "pause-button"]);

    // The contextual HUD layer is completely empty (no cold meter / inventory strip).
    expect(await visibleHudChildren(page)).toBe(0);
    expect((await page.locator(".hud-layer").innerText()).trim()).toBe("");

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

    // No DOM element with a cold / inventory / frost-overlay style class is rendered.
    expect(await forbiddenHudElements(page)).toEqual([]);

    // Visible text is limited to the mute label (no "cold", "heat", "inventory" labels).
    const text = await page.evaluate(() => document.body.innerText);
    expect(text).not.toMatch(/inventory|cold bar|heat bar|warmth|freezing meter/i);

    // The HUD state from the debug hook agrees: nothing contextual is active.
    const hud = (await page.evaluate(() => window.__ICICLE__.getUi())).hud;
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

    // At the spawn mat: canvas + controls + the single exit/intro banner, nothing else.
    await expect(page.getByTestId("exit-banner")).toBeVisible();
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
      await teleportToExit(page);
      await waitForUi(page, "ui.phase === 'collapse'");
      await skipCollapse(page);
      await waitForUi(
        page,
        leg < 3
          ? `ui.phase === 'field' && ui.leg === ${leg + 1}`
          : "ui.phase === 'boss' && ui.bossHp === 600",
      );
    }
    await waitForUi(page, "ui.phase === 'boss' && ui.hud.boss?.hp === 600");
    // Freeze the 1.5 s intro so its HUD can be asserted deterministically at any render speed.
    await setSpeed(page, 0);
    await waitForUi(page, "ui.hud.boss?.intro === true && ui.hud.banner === null");

    // Intro: boss bar + inline "Big Frost awakens!" hint + canvas + controls ONLY.
    // There is no separate transition banner during the intro any more.
    await expect(page.getByTestId("transition-banner")).toHaveCount(0);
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
