import {
  expect,
  freezeOnPhase,
  freezeWhen,
  getUi,
  hurtBoss,
  killBoss,
  openApp,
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
  wipeParty,
} from "./helpers/icicle";

test.describe("full run via debug hooks (desktop)", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    skipOnMobile(testInfo);
    // Gameplay/state assertions don't depend on the 1280×720 layout: see useCompactViewport.
    await useCompactViewport(page);
  });

  test("3 legs → boss (600 HP Big Frost) → two Blizzard Roars → Victory → Back to lobby keeps party", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 5150, players: ["Pip"] });
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 1 && ui.localCount === 1");

    // --- Three field → interior → collapse cycles.
    for (let leg = 1; leg <= 3; leg++) {
      await teleportToDoor(page);
      await waitForUi(
        page,
        `ui.phase === 'igloo_interior' && ui.leg === ${leg} && ui.igloosReached === ${leg}`,
      );
      if (leg === 1) {
        const offerCount = await page.evaluate(
          () =>
            window.__ICICLE__.getState()?.groundItems.filter((g) => g.kind === "offer").length ?? 0,
        );
        expect(offerCount).toBe(3);
      }

      // Freeze the collapse the instant it starts (in-page watcher); on leg 3 also freeze the
      // boss intro on arrival so the 1.5 s intro cannot expire while we react.
      await freezeWhen(
        page,
        `state !== null && state.phase === 'collapse' && state.leg === ${leg}`,
      );
      await teleportToExit(page);
      await waitForUi(
        page,
        `ui.phase === 'collapse' && ui.leg === ${leg} && ui.speed === 0 && state.collapseNext === '${
          leg === 3 ? "boss" : "field"
        }'`,
      );
      if (leg === 3) await freezeOnPhase(page, "boss");
      await skipCollapse(page);

      if (leg < 3) {
        await waitForUi(
          page,
          `ui.phase === 'field' && ui.leg === ${leg + 1} && ui.igloosReached === ${leg}`,
        );
      } else {
        await waitForUi(
          page,
          "ui.phase === 'boss' && ui.speed === 0 && ui.leg === 3 && ui.igloosReached === 3 && ui.bossHp === 600 && ui.bossMaxHp === 600",
        );
      }
    }

    // --- Boss phase: 600 HP "Big Frost" with the inline intro hint in the boss bar.
    // The in-page watcher froze the sim on the first boss frame (1.5 s intro, 600/600 HP),
    // so the bar and intro hint can be asserted deterministically at any render speed.
    const uiBoss = await getUi(page);
    expect(uiBoss.speed).toBe(0);
    expect(uiBoss.phase).toBe("boss");
    expect(uiBoss.bossHp).toBe(600);
    expect(uiBoss.bossMaxHp).toBe(600);
    expect(uiBoss.bossState).toBe("intro");
    expect(uiBoss.hud.boss?.intro).toBe(true);
    expect(uiBoss.hud.banner).toBeNull();

    const bossBar = page.getByTestId("boss-bar");
    await expect(bossBar).toBeVisible();
    await expect(bossBar).toContainText("Big Frost");
    await expect(page.getByTestId("boss-hp")).toHaveText("600 / 600");
    const progress = bossBar.getByRole("progressbar");
    await expect(progress).toHaveAttribute("aria-valuenow", "600");
    await expect(progress).toHaveAttribute("aria-valuemax", "600");
    // The intro lives inside the boss bar now: inline hint visible, no transition banner.
    const introHint = bossBar.getByTestId("boss-intro-hint");
    await expect(introHint).toBeVisible();
    await expect(introHint).toHaveText("Big Frost awakens!");
    const transition = page.getByTestId("transition-banner");
    await expect(transition).toHaveCount(0);

    // --- Intro is invulnerable + 1.5 s long; unfreeze until the first idle frame, which an
    // in-page watcher freezes immediately so the cleanup checks and the first hurtBoss
    // cannot drift while slow round-trips pass.
    await freezeWhen(page, "state !== null && state.boss !== null && state.boss.state === 'idle'");
    await setSpeed(page, 1);
    await waitForUi(
      page,
      "ui.bossState === 'idle' && ui.speed === 0 && ui.hud.boss?.intro === false",
      null,
      12000,
    );
    // Auto-attacks start chipping HP as soon as the intro ends; the full 600 was already
    // asserted above, so here we only require that the fight just began.
    expect((await getUi(page)).bossHp ?? 0).toBeGreaterThan(500);
    await expect(introHint).toHaveCount(0);
    await expect(transition).toHaveCount(0);

    // --- First Blizzard Roar when crossing 66 % HP (hurt while frozen, then resume to the
    // first roar frame, which an in-page watcher freezes so the roar HUD is held steady).
    await hurtBoss(page, 210); // 600 → 390 (auto-attacks may have chipped a few HP first)
    await freezeWhen(page, "state !== null && state.boss !== null && state.boss.state === 'roar'");
    await setSpeed(page, 1);
    await waitForUi(
      page,
      "ui.bossState === 'roar' && ui.speed === 0 && ui.bossHp !== null && ui.bossHp <= 396 && ui.hud.banner?.tone === 'roar'",
    );
    const roarUi = await getUi(page);
    expect(roarUi.speed).toBe(0);
    expect(roarUi.bossHp).not.toBeNull();
    expect(roarUi.bossHp ?? -1).toBeLessThanOrEqual(396);
    expect(roarUi.bossHp ?? -1).toBeGreaterThan(300);
    expect(roarUi.hud.boss?.roaring).toBe(true);

    await expect(transition).toBeVisible();
    await expect(transition).toHaveAttribute("data-tone", "roar");
    await expect(transition).toContainText("Blizzard Roar — heat drain ×2!");
    await expect(bossBar).toHaveClass(/roaring/);
    await expect(bossBar).toContainText("Roar · heat drain ×2");

    // Auto-attacks keep chipping the boss during the roar, so read the HP text and the
    // ARIA value together in one snapshot instead of expecting a fixed number.
    const hpDom = await page.evaluate(() => {
      const text = document.querySelector('[data-testid="boss-hp"]')?.textContent?.trim() ?? "";
      const bar = document.querySelector('[data-testid="boss-bar"] [role="progressbar"]');
      return {
        text,
        ariaNow: bar?.getAttribute("aria-valuenow") ?? "",
        ariaMax: bar?.getAttribute("aria-valuemax") ?? "",
      };
    });
    const hpMatch = /^(\d+) \/ (\d+)$/.exec(hpDom.text);
    expect(hpMatch, `boss HP text should be "n / 600", got "${hpDom.text}"`).not.toBeNull();
    const domHp = Number(hpMatch?.[1]);
    expect(domHp).toBeLessThanOrEqual(396);
    expect(domHp).toBeGreaterThan(198); // still above the 33 % second-roar threshold
    expect(Number(hpMatch?.[2])).toBe(600);
    expect(hpDom.ariaNow).toBe(String(domHp));
    expect(hpDom.ariaMax).toBe("600");
    expect(await page.evaluate(() => window.__ICICLE__.getState()?.boss?.state)).toBe("roar");

    // Let the 5 s roar pass (4× sim speed) → banner + roar tag clear. The in-page watcher
    // freezes the sim the moment the roar ends, so the cleanup checks and the 33 % HP read
    // cannot drift while auto-attacks keep chipping.
    await freezeWhen(
      page,
      "state !== null && state.boss !== null && state.boss.state !== 'roar' && state.boss.hp > 198",
    );
    await setSpeed(page, 4);
    await waitForUi(
      page,
      "ui.bossState !== 'roar' && ui.speed === 0 && ui.bossHp !== null && ui.bossHp > 198",
      null,
      12000,
    );
    await expect(transition).toHaveCount(0);
    await expect(bossBar).not.toHaveClass(/roaring/);
    await expect(bossBar.locator(".boss-roar-tag")).toHaveCount(0);
    await waitForUi(page, "ui.hud.boss?.roaring === false && ui.hud.banner === null");

    // --- Second Blizzard Roar when crossing 33 % HP (aim for ~150 HP, hurt while frozen,
    // then freeze on the first roar frame again so the banner checks are held steady).
    const hpBefore = (await getUi(page)).bossHp ?? 0;
    expect(hpBefore).toBeGreaterThan(198);
    expect(hpBefore).toBeLessThan(396);
    await hurtBoss(page, Math.max(1, hpBefore - 150));
    await freezeWhen(page, "state !== null && state.boss !== null && state.boss.state === 'roar'");
    await setSpeed(page, 1);
    await waitForUi(
      page,
      "ui.bossState === 'roar' && ui.speed === 0 && ui.bossHp !== null && ui.bossHp <= 198 && ui.hud.banner?.tone === 'roar'",
    );
    await expect(transition).toContainText("Blizzard Roar — heat drain ×2!");
    await expect(bossBar).toHaveClass(/roaring/);

    // --- Finish him → Victory results overlay with stats (killBoss works while frozen;
    // frames still render and update the HUD/overlay at speed 0).
    await killBoss(page);
    await waitForUi(
      page,
      "ui.phase === 'results' && ui.result?.victory === true && ui.result.igloosReached === 3 && ui.hud.phase === 'results'",
    );
    const results = page.getByTestId("results");
    await expect(results).toBeVisible();
    await expect(page.getByTestId("results-title")).toHaveText("Victory!");
    await expect(results.locator(".results-panel")).toHaveClass(/is-victory/);
    await expect(page.getByTestId("result-igloos")).toHaveText("3/3");
    const killsText = await page.getByTestId("result-kills").innerText();
    expect(Number(killsText)).toBeGreaterThanOrEqual(1);
    const timeText = await page.getByTestId("result-time").innerText();
    expect(timeText).toMatch(/^\d{2}:\d{2}$/);
    const [mm, ss] = timeText.split(":").map(Number);
    expect((mm ?? 0) * 60 + (ss ?? 0)).toBeGreaterThan(0);

    const final = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      return run
        ? {
            phase: run.phase,
            result: run.result,
            boss: run.boss ? { hp: run.boss.hp, state: run.boss.state } : null,
          }
        : null;
    });
    expect(final?.phase).toBe("results");
    expect(final?.result?.victory).toBe(true);
    expect(final?.result?.igloosReached).toBe(3);
    expect(final?.result?.kills ?? 0).toBeGreaterThanOrEqual(1);
    expect(final?.result?.runTime ?? 0).toBeGreaterThan(0);
    expect(final?.boss?.hp).toBe(0);

    // Results screen keeps only its own overlay (no boss bar / banners / pause button).
    const visibleIds = await visibleTestIds(page);
    expect(visibleIds).toEqual(
      [
        "back-to-lobby",
        "game-canvas",
        "mute-toggle",
        "play-again",
        "result-igloos",
        "result-kills",
        "result-time",
        "results",
        "results-title",
      ].sort(),
    );
    await expect(page.getByTestId("boss-bar")).toHaveCount(0);
    await expect(page.getByTestId("pause-button")).toHaveCount(0);
    await expect(page.getByTestId("transition-banner")).toHaveCount(0);

    // --- Back to lobby → same party, run state cleared.
    await page.getByTestId("back-to-lobby").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Pip");
    await expect(page.locator(".party-panel .chip")).toHaveText("1 / 6 penguins");
    await waitForUi(page, "ui.screen === 'lobby' && ui.hasState === false && ui.result === null");
    expect(await page.evaluate(() => window.__ICICLE__.getState())).toBeNull();
  });

  test("Play again starts a fresh run at leg 1 field and debug wipe() ends in Wiped; Back to lobby keeps the party", async ({
    page,
  }) => {
    await openApp(page);
    await startRun(page, { seed: 5151, players: ["Pip", "Pebble"] });
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 1 && ui.localCount === 2");

    // --- Wipe in the field: zero active penguins ends the run on the next step.
    await wipeParty(page);
    await waitForUi(
      page,
      "ui.phase === 'results' && ui.result?.victory === false && ui.result.igloosReached === 0 && ui.hud.phase === 'results'",
    );
    const results = page.getByTestId("results");
    await expect(results).toBeVisible();
    await expect(page.getByTestId("results-title")).toHaveText("Wiped");
    await expect(results.locator(".results-panel")).toHaveClass(/is-wipe/);
    await expect(results).toContainText("The cold wins this time.");
    await expect(page.getByTestId("result-igloos")).toHaveText("0/3");
    await expect(page.getByTestId("result-kills")).toHaveText("0");
    await expect(page.getByTestId("result-time")).toHaveText(/^\d{2}:\d{2}$/);
    const uiWiped = await getUi(page);
    expect(uiWiped.result).not.toBeNull();
    expect(uiWiped.result?.victory).toBe(false);
    expect(uiWiped.result?.igloosReached).toBe(0);
    expect(uiWiped.result?.kills).toBe(0);
    const wipedState = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      return run
        ? {
            phase: run.phase,
            penguins: run.penguins.map((p) => ({ state: p.state, heat: p.heat })),
          }
        : null;
    });
    expect(wipedState?.phase).toBe("results");
    for (const penguin of wipedState?.penguins ?? []) {
      expect(penguin.state).toBe("downed");
      expect(penguin.heat).toBe(0);
    }

    // --- Play again → fresh run at leg 1 field, same 2-penguin party, no stale stats.
    // Arm the freeze watcher BEFORE clicking: the old phase is results, so it fires on the
    // first field frame of the new run and holds it (tick ≈ 0) for deterministic assertions
    // instead of letting the fresh run race ahead during slow CI round-trips.
    await freezeOnPhase(page, "field");
    await page.getByTestId("play-again").click();
    await expect(page.getByTestId("results")).toHaveCount(0);
    await waitForUi(
      page,
      "ui.screen === 'game' && ui.phase === 'field' && ui.leg === 1 && ui.igloosReached === 0 && ui.result === null && ui.speed === 0",
    );
    const fresh = await page.evaluate(() => {
      const run = window.__ICICLE__.getState();
      if (!run) throw new Error("missing fresh run state");
      return {
        phase: run.phase,
        leg: run.leg,
        seed: run.seed,
        tick: run.tick,
        time: run.time,
        igloosReached: run.igloosReached,
        kills: run.kills,
        result: run.result,
        penguins: run.penguins.map((p) => ({
          name: p.name,
          state: p.state,
          heat: p.heat,
          equipped: p.equipped,
        })),
      };
    });
    expect(fresh.phase).toBe("field");
    expect(fresh.leg).toBe(1);
    expect(fresh.igloosReached).toBe(0);
    expect(fresh.kills).toBe(0);
    expect(fresh.result).toBeNull();
    // Frozen on its first frame(s): proves a genuinely fresh run, not the old one running on.
    expect(
      fresh.tick,
      "Play again should start a fresh run frozen at its first tick",
    ).toBeLessThanOrEqual(5);
    expect(fresh.time).toBeLessThanOrEqual(0.25);
    expect(fresh.penguins.map((p) => p.name)).toEqual(["Pip", "Pebble"]);
    for (const penguin of fresh.penguins) {
      expect(penguin.state).toBe("normal");
      expect(penguin.heat).toBeGreaterThan(99);
      expect(penguin.equipped).toEqual({
        head: null,
        neck: null,
        hands: null,
        body: null,
        feet: null,
      });
    }
    const uiFresh = await getUi(page);
    expect(uiFresh.speed).toBe(0);
    expect(uiFresh.localIds).toEqual([1, 2]);
    expect(uiFresh.bossHp).toBeNull();
    expect(uiFresh.hud.boss).toBeNull();
    // A fresh run re-arms the leg-1 wind tutorial on the field (held visible while frozen).
    const wind = page.getByTestId("wind-tutorial");
    await expect(wind).toBeVisible();
    await expect(wind).toHaveAttribute("data-leg", "1");
    await expect(wind).toContainText("Waddle INTO the wind");
    // Unfreeze: the fresh run must actually tick again before the second wipe.
    await setSpeed(page, 1);
    await waitForUi(page, `ui.phase === 'field' && state.tick > ${fresh.tick + 3}`);

    // --- Second wipe → results → Back to lobby with the same party.
    await wipeParty(page);
    await waitForUi(
      page,
      "ui.phase === 'results' && ui.result?.victory === false && ui.hud.phase === 'results'",
    );
    await expect(page.getByTestId("results-title")).toHaveText("Wiped");
    await page.getByTestId("back-to-lobby").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
    await expect(page.getByTestId("party-name-0")).toHaveValue("Pip");
    await expect(page.getByTestId("party-name-1")).toHaveValue("Pebble");
    await expect(page.locator(".party-panel .chip")).toHaveText("2 / 6 penguins");
    await waitForUi(page, "ui.screen === 'lobby' && ui.hasState === false && ui.result === null");
  });
});
