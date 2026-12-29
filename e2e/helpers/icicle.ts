/**
 * Shared Playwright helpers for the Project Icicle Break E2E suite.
 *
 * - `test` extends the base fixture with an automatic console/page-error guard:
 *   every spec fails if the page throws or logs a console error.
 * - Debug-hook helpers drive `window.__ICICLE__` (see src/state/debug.ts) and poll
 *   `getUi()` / `getState()` with `waitForFunction` instead of fixed sleeps.
 * - Screenshot helper writes review captures outside the repo (not committed).
 */
import { expect, test as base, type Page, type TestInfo } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DebugStartOptions, DebugUi } from "../../src/state/debug";
import type { Equipment, ItemId } from "../../src/sim/types";

export const SHOTS_DIR =
  process.env.ICICLE_SHOTS_DIR ??
  (process.platform === "win32"
    ? "C:/Users/karol/AppData/Local/Temp/opencode/icicle"
    : path.join(os.tmpdir(), "icicle-e2e"));

export interface ConsoleIssues {
  pageErrors: string[];
  consoleErrors: string[];
}

/**
 * Base test with automatic console cleanliness: collects pageerror and console.error
 * for the whole test (including navigation/reload) and asserts none at the end.
 */
export const test = base.extend<{ consoleIssues: ConsoleIssues }>({
  consoleIssues: [
    async ({ page }, use, testInfo) => {
      const issues: ConsoleIssues = { pageErrors: [], consoleErrors: [] };
      page.on("pageerror", (error) => {
        issues.pageErrors.push(error.stack || `${error.name}: ${error.message}`);
      });
      page.on("console", (message) => {
        if (message.type() === "error") issues.consoleErrors.push(message.text());
      });
      // Optional slow-machine stress simulation (local only): throttle the renderer CPU via
      // CDP so the software-rendered CI case can be reproduced even harsher
      // (e.g. E2E_CPU_THROTTLE=3).
      const throttle = Number(process.env.E2E_CPU_THROTTLE ?? "0");
      if (Number.isFinite(throttle) && throttle > 1) {
        const client = await page.context().newCDPSession(page);
        await client.send("Emulation.setCPUThrottlingRate", { rate: throttle });
      }
      await use(issues);
      expect(issues.pageErrors, `Uncaught page errors during "${testInfo.title}"`).toEqual([]);
      expect(issues.consoleErrors, `console.error output during "${testInfo.title}"`).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

// ---------------------------------------------------------------------------
// Project helpers
// ---------------------------------------------------------------------------

export function isDesktopProject(testInfo: TestInfo): boolean {
  return testInfo.project.name === "desktop-chromium";
}

export function isMobileProject(testInfo: TestInfo): boolean {
  return testInfo.project.name === "mobile-landscape";
}

/** Skips the current test unless it runs on desktop-chromium. */
export function skipOnMobile(testInfo: TestInfo): void {
  test.skip(!isDesktopProject(testInfo), "desktop-chromium only (keyboard/mouse flow)");
}

/** Skips the current test unless it runs on mobile-landscape. */
export function skipOnDesktop(testInfo: TestInfo): void {
  test.skip(testInfo.project.name !== "mobile-landscape", "mobile-landscape only (touch flow)");
}

/**
 * Shrinks the viewport for state-machine-heavy tests that do not assert layout.
 * Headless CI has no GPU (SwiftShader software WebGL), where frame cost scales with
 * pixel count and every CDP round-trip queues behind a frame. A smaller desktop canvas
 * keeps those tests comfortably inside the 30 s budget; layout and screenshot specs
 * keep the project's full 1280×720 / 844×390 viewports.
 */
export async function useCompactViewport(page: Page): Promise<void> {
  // Only needed under software rendering (CI or E2E_NO_GPU=1): hardware-accelerated local
  // runs keep the project's full 1280×720 viewport and full-resolution screenshots.
  if (!process.env.CI && process.env.E2E_NO_GPU !== "1") return;
  const size = page.viewportSize();
  if (size && size.width >= 1200) {
    await page.setViewportSize({ width: 800, height: 450 });
  }
}

/**
 * Under software WebGL (CI or `E2E_NO_GPU=1`) cap the emulated mobile pixel ratio at 1.
 * The mobile-landscape project emulates deviceScaleFactor 2 → a 1688×780 canvas backing
 * store for the same 844×390 CSS layout, which is 4× the software raster cost for no extra
 * layout/touch coverage. Device metrics stay 844×390, hasTouch stays on; only the canvas
 * backing resolution is lighter. Hardware-accelerated local runs keep full DPR 2.
 */
export async function useLightMobileRendering(page: Page): Promise<void> {
  if (!process.env.CI && process.env.E2E_NO_GPU !== "1") return;
  const viewport = page.viewportSize();
  if (!viewport) return;
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: true,
    screenOrientation: { type: "landscapePrimary", angle: 90 },
  });
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

/** Opens the app root, waits for the landing screen and the debug hook. */
export async function openApp(page: Page): Promise<void> {
  await page.goto("./");
  await expect(page.locator('[data-screen="landing"]')).toBeVisible();
  await page.waitForFunction(() => typeof window.__ICICLE__?.getUi === "function");
}

/** Fills the optional name, clicks Play and waits for the lobby. */
export async function playToLobby(page: Page, name?: string): Promise<void> {
  if (name !== undefined) {
    await page.getByTestId("name-input").fill(name);
  }
  await page.getByTestId("play-button").click();
  await expect(page.locator('[data-screen="lobby"]')).toBeVisible();
  await joinFirstPenguin(page);
}

/**
 * Seats the first local penguin from the single Join slot when the party rail is
 * empty: Touch on touch-first devices (the mobile flow), otherwise WASD.
 */
export async function joinFirstPenguin(page: Page): Promise<void> {
  if ((await page.locator(".party-card").count()) > 0) return;
  const touch = page.getByTestId("join-control-touch");
  if ((await touch.count()) > 0) await touch.click();
  else await page.getByTestId("join-key-wasd-E").click();
  await expect(page.locator(".party-card").first()).toBeVisible();
}

/**
 * Joins via an actual on-screen control: a keycap inside the WASD / Arrows
 * cluster, or the Touch join button. (Gamepads join only from a real gamepad
 * button press — use pressGamepadButton.)
 */
export async function joinControl(page: Page, control: "wasd" | "arrows" | "touch"): Promise<void> {
  if (control === "wasd") await page.getByTestId("join-key-wasd-E").click();
  else if (control === "arrows") await page.getByTestId("join-key-arrows-enter").click();
  else await page.getByTestId("join-control-touch").click();
}

async function writeFakePadState(page: Page, padIndex: number, buttonIndex: number): Promise<void> {
  await page.evaluate(
    ({ padIndex, buttonIndex }) => {
      const w = window as unknown as {
        __ICICLE_FAKE_PADS__?: Record<number, number>;
        __ICICLE_FAKE_PADS_READY__?: boolean;
      };
      if (!w.__ICICLE_FAKE_PADS__) w.__ICICLE_FAKE_PADS__ = {};
      if (!w.__ICICLE_FAKE_PADS_READY__) {
        w.__ICICLE_FAKE_PADS_READY__ = true;
        Object.defineProperty(navigator, "getGamepads", {
          configurable: true,
          value: () => {
            const states = w.__ICICLE_FAKE_PADS__ ?? {};
            return Object.keys(states).map((key) => {
              const index = Number(key);
              const pressed = states[index] ?? -1;
              return {
                id: `Fake Gamepad ${index + 1}`,
                index,
                connected: true,
                timestamp: performance.now(),
                mapping: "standard",
                axes: [0, 0, 0, 0],
                buttons: Array.from({ length: 17 }, (_, i) => ({
                  pressed: i === pressed,
                  touched: i === pressed,
                  value: i === pressed ? 1 : 0,
                })),
              };
            });
          },
        });
      }
      w.__ICICLE_FAKE_PADS__[padIndex] = buttonIndex;
    },
    { padIndex, buttonIndex },
  );
}

/** Presses (and releases) one button on a fake connected gamepad, leniently waiting for the lobby poll. */
export async function pressGamepadButton(page: Page, padIndex = 0, buttonIndex = 0): Promise<void> {
  await writeFakePadState(page, padIndex, buttonIndex);
  await page.waitForTimeout(320);
  await writeFakePadState(page, padIndex, -1);
  await page.waitForTimeout(160);
}

/** Clicks "Start run" in the lobby and waits for the game screen + canvas. */
export async function startRunFromLobby(page: Page): Promise<void> {
  await page.getByTestId("start-run").click();
  await expect(page.locator('[data-screen="game"]')).toBeVisible();
  await expect(page.getByTestId("game-canvas")).toBeVisible();
}

// ---------------------------------------------------------------------------
// Debug hook access
// ---------------------------------------------------------------------------

export async function getUi(page: Page): Promise<DebugUi> {
  return page.evaluate(() => window.__ICICLE__.getUi());
}

export async function startRun(page: Page, options: DebugStartOptions = {}): Promise<void> {
  const started = await page.evaluate((opts) => window.__ICICLE__.startRun(opts), options);
  expect(started, "debug.startRun() should return true").toBe(true);
  await expect(page.locator('[data-screen="game"]')).toBeVisible();
  await expect(page.getByTestId("game-canvas")).toBeVisible();
}

export async function teleportToDoor(page: Page): Promise<void> {
  const ok = await page.evaluate(() => window.__ICICLE__.teleportToDoor());
  expect(ok, "debug.teleportToDoor() should return true during a field leg").toBe(true);
}

export async function teleportToExit(page: Page): Promise<void> {
  const ok = await page.evaluate(() => window.__ICICLE__.teleportToExit());
  expect(ok, "debug.teleportToExit() should return true inside an igloo").toBe(true);
}

/**
 * Shortens the 2.2 s collapse to a couple of ticks. Tolerant by design: the caller
 * normally freezes the collapse in-page first (freezeOnPhase/freezeWhen), but if a very
 * slow round-trip let the collapse finish naturally and the run already reached the next
 * phase (field or boss), that counts as already skipped. Fails only in any other phase.
 * Any armed freeze watcher targeting the next phase is left armed.
 */
export async function skipCollapse(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const api = window.__ICICLE__;
    const phase = api.getState()?.phase ?? null;
    if (phase === "collapse") {
      api.setSpeed(0);
      const skipped = api.skipCollapse();
      api.setSpeed(1);
      return skipped ? "skipped" : "failed";
    }
    if (phase === "field" || phase === "boss") {
      api.setSpeed(1);
      return `already-past:${phase}`;
    }
    return `unexpected-phase:${phase}`;
  });
  expect(
    result === "skipped" || result.startsWith("already-past"),
    `debug.skipCollapse() expected the collapse phase (or the phase after it), got ${result}`,
  ).toBe(true);
}

/**
 * Runs inside the page (serialized by Playwright, so it must stay self-contained): installs
 * an in-page watcher that calls `setSpeed(0)` as soon as `expression` over `(ui, state)`
 * is truthy. The watcher checks from a 0 ms timer (between frames) and after each rAF, then
 * stops itself. Only one watcher is active per page; a new one replaces the previous.
 */
function installFreezeWatcherInPage(expression: string): void {
  const w = window as unknown as {
    __icicleFreeze?: { raf: number; timer: number; stop: () => void };
  };
  w.__icicleFreeze?.stop();
  const check = (): boolean => {
    const ui = window.__ICICLE__.getUi();
    const state = window.__ICICLE__.getState();
    // Expression is a test-author string evaluated in the page with (ui, state) in scope.
    // oxlint-disable-next-line typescript/no-implied-eval
    const fn = new Function("ui", "state", `return (${expression});`);
    if (fn(ui, state)) {
      window.__ICICLE__.setSpeed(0);
      return true;
    }
    return false;
  };
  const handle = {
    raf: 0,
    timer: 0,
    stop: () => {
      cancelAnimationFrame(handle.raf);
      clearInterval(handle.timer);
    },
  };
  handle.timer = window.setInterval(() => {
    if (check()) handle.stop();
  }, 0);
  const tick = () => {
    if (check()) {
      handle.stop();
      return;
    }
    handle.raf = requestAnimationFrame(tick);
  };
  handle.raf = requestAnimationFrame(tick);
  w.__icicleFreeze = handle;
}

/**
 * Arms an in-page freeze watcher for an arbitrary condition over `(ui, state)`. As soon as
 * the condition becomes truthy the helper sets sim speed 0 from inside the page, removing
 * the CDP round-trip race that otherwise lets short phases (2.2 s collapse, 1.5 s boss
 * intro, tutorial windows) advance or expire while the test reacts.
 */
export async function freezeWhen(page: Page, expression: string): Promise<void> {
  await page.evaluate(installFreezeWatcherInPage, expression);
}

/** Arms an in-page freeze watcher for the next time `phase` becomes active. */
export async function freezeOnPhase(page: Page, phase: string): Promise<void> {
  await freezeWhen(page, `state !== null && state.phase === ${JSON.stringify(phase)}`);
}

/** Stops/cancels the in-page freeze watcher (if any) without changing the sim speed. */
export async function clearFreezeWatcher(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __icicleFreeze?: { stop: () => void } };
    w.__icicleFreeze?.stop();
    w.__icicleFreeze = undefined;
  });
}

export async function killBoss(page: Page): Promise<void> {
  const ok = await page.evaluate(() => window.__ICICLE__.killBoss());
  expect(ok, "debug.killBoss() should return true during the boss phase").toBe(true);
}

export async function wipeParty(page: Page): Promise<void> {
  const ok = await page.evaluate(() => window.__ICICLE__.wipe());
  expect(ok, "debug.wipe() should return true during a live run").toBe(true);
}

export async function hurtBoss(page: Page, amount: number): Promise<void> {
  const ok = await page.evaluate((n) => window.__ICICLE__.hurtBoss(n), amount);
  expect(ok, "debug.hurtBoss() should return true during the boss phase").toBe(true);
}

export async function setSpeed(page: Page, speed: number): Promise<number> {
  return page.evaluate((n) => window.__ICICLE__.setSpeed(n), speed);
}

/**
 * Resolves after `frames` animation frames have elapsed (and at least `minMs`), so
 * callers can guarantee the game's rAF loop sampled live input even when frames are slow.
 */
export async function waitFrames(page: Page, frames = 2, minMs = 0): Promise<void> {
  await page.evaluate(
    ({ count, minimum }) =>
      new Promise<void>((resolve) => {
        const start = performance.now();
        let seen = 0;
        const step = () => {
          seen += 1;
          if (seen >= count && performance.now() - start >= minimum) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    { count: frames, minimum: minMs },
  );
}

/**
 * Presses and holds a gameplay key across at least two rendered frames (and `holdMs`),
 * so the held state is sampled by a 30 Hz sim tick even on a slow software-rendered CI
 * browser. A bare `keyboard.press` can keydown+keyup between two ticks and never register.
 */
export async function pressGameKey(page: Page, code: string, holdMs = 120): Promise<void> {
  await page.keyboard.down(code);
  await waitFrames(page, 2, holdMs);
  await page.keyboard.up(code);
}

export async function addItem(page: Page, itemId: ItemId, penguinIndex = 0): Promise<void> {
  const ok = await page.evaluate(({ id, index }) => window.__ICICLE__.addItem(id, index), {
    id: itemId,
    index: penguinIndex,
  });
  expect(ok, `debug.addItem(${itemId}) should return true`).toBe(true);
}

/**
 * Fast-forwards through all three legs (teleport to door → enter interior →
 * teleport to exit → collapse → skipCollapse) until the boss phase is active.
 * Every collapse is frozen in-page the moment it starts (no round-trip race).
 * With `freezeBoss` the boss intro is frozen on arrival too (speed is 0 on return;
 * call setSpeed(page, 1) to let the intro play out).
 */
export async function fastForwardToBoss(
  page: Page,
  options: { freezeBoss?: boolean } = {},
): Promise<void> {
  await waitForUi(page, "ui.phase === 'field' && ui.leg === 1");
  for (let leg = 1; leg <= 3; leg++) {
    await teleportToDoor(page);
    await waitForUi(page, `ui.phase === 'igloo_interior' && ui.leg === ${leg}`);
    await freezeWhen(page, `state !== null && state.phase === 'collapse' && state.leg === ${leg}`);
    await teleportToExit(page);
    await waitForUi(
      page,
      `ui.phase === 'collapse' && ui.leg === ${leg} && ui.speed === 0`,
      null,
      12000,
    );
    if (leg === 3 && options.freezeBoss) {
      // Arm the boss watcher in place of the spent collapse watcher, then skip the collapse.
      await freezeOnPhase(page, "boss");
    }
    await skipCollapse(page);
    await waitForUi(
      page,
      leg < 3
        ? `ui.phase === 'field' && ui.leg === ${leg + 1}`
        : options.freezeBoss
          ? "ui.phase === 'boss' && ui.speed === 0 && ui.bossHp === 600"
          : "ui.phase === 'boss' && ui.bossHp === 600",
      null,
      12000,
    );
  }
}

export interface Snapshot {
  tick: number;
  time: number;
  legTime: number;
  phase: string;
  leg: number;
}

/** Lightweight state snapshot (avoids serializing the whole RunState on every poll). */
export async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const state = window.__ICICLE__.getState();
    if (!state) throw new Error("No active run state");
    return {
      tick: state.tick,
      time: state.time,
      legTime: state.legTime,
      phase: state.phase,
      leg: state.leg,
    };
  });
}

export interface PenguinSnapshot {
  id: number;
  name: string;
  x: number;
  y: number;
  heat: number;
  maxHeat: number;
  state: string;
  facingX: number;
  facingY: number;
  equipped: Equipment;
  frostbite: boolean;
}

export async function penguins(page: Page): Promise<PenguinSnapshot[]> {
  return page.evaluate(() => {
    const state = window.__ICICLE__.getState();
    if (!state) throw new Error("No active run state");
    return state.penguins.map((p) => ({
      id: p.id,
      name: p.name,
      x: p.x,
      y: p.y,
      heat: p.heat,
      maxHeat: p.maxHeat,
      state: p.state,
      facingX: p.facingX,
      facingY: p.facingY,
      equipped: { ...p.equipped },
      frostbite: p.frostbite,
    }));
  });
}

export interface GroundItemSnapshot {
  id: number;
  itemId: ItemId;
  x: number;
  y: number;
  kind: string;
  ownerId: number | null;
  groupId: string;
  chestId: string | null;
}

export interface InteriorSnapshot {
  groundItems: GroundItemSnapshot[];
  chests: Array<{
    id: string;
    x: number;
    y: number;
    spawnX: number;
    spawnY: number;
    opened: boolean;
    kind: string;
  }>;
  width: number;
  height: number;
  entry: { x: number; y: number; radius: number };
  entrySpots: Record<string, { x: number; y: number }>;
  exit: { x: number; y: number; w: number; h: number };
  exitTimer: number;
  exitRunning: boolean;
  mats: Record<string, { x: number; y: number }>;
  offerSpots: Record<string, Array<{ x: number; y: number }>>;
}

export async function interior(page: Page): Promise<InteriorSnapshot> {
  return page.evaluate(() => {
    const state = window.__ICICLE__.getState();
    const room = state?.interior;
    if (!state || !room) throw new Error("No active igloo interior");
    return {
      groundItems: state.groundItems.map((item) => ({
        id: item.id,
        itemId: item.itemId,
        x: item.x,
        y: item.y,
        kind: item.kind,
        ownerId: item.ownerId,
        groupId: item.groupId,
        chestId: item.chestId,
      })),
      chests: state.chests.map((chest) => ({ ...chest })),
      width: room.width,
      height: room.height,
      entry: { ...room.entry },
      entrySpots: JSON.parse(JSON.stringify(room.entrySpots)) as Record<
        string,
        { x: number; y: number }
      >,
      exit: { ...room.exit },
      exitTimer: room.exitTimer,
      exitRunning: room.exitRunning,
      mats: JSON.parse(JSON.stringify(room.mats)) as Record<string, { x: number; y: number }>,
      offerSpots: JSON.parse(JSON.stringify(room.offerSpots)) as Record<
        string,
        Array<{ x: number; y: number }>
      >,
    };
  });
}

/** Moves one penguin (by index) to a ground position; the sim keeps ticking and picks it up. */
export async function placePenguin(page: Page, index: number, x: number, y: number): Promise<void> {
  const ok = await page.evaluate(
    ({ i, px, py }) => {
      const state = window.__ICICLE__.getState();
      const penguin = state?.penguins[i];
      if (!penguin) return false;
      penguin.x = px;
      penguin.y = py;
      penguin.knockX = 0;
      penguin.knockY = 0;
      return true;
    },
    { i: index, px: x, py: y },
  );
  expect(ok, `placePenguin(${index}) failed`).toBe(true);
}

// ---------------------------------------------------------------------------
// Polling helpers (waitForFunction against the debug hook)
// ---------------------------------------------------------------------------

async function pollDebug<T>(
  page: Page,
  label: string,
  expression: string,
  arg: unknown,
  timeout: number,
): Promise<T | null> {
  try {
    // Predicate returns a plain boolean: no JSHandle.jsonValue() round-trip is needed
    // (saves one CDP round-trip per wait, which matters a lot on slow software CI).
    await page.waitForFunction(
      ({ expr, value }) => {
        const ui = window.__ICICLE__.getUi();
        const state = window.__ICICLE__.getState();
        // The expression is a test-author string evaluated inside the page with the debug
        // snapshot in scope (ui, state, arg); never built from page/user-controlled input.
        // oxlint-disable-next-line typescript/no-implied-eval
        const fn = new Function("ui", "state", "arg", `return (${expr});`);
        return Boolean(fn(ui, state, value));
      },
      { expr: expression, value: arg },
      { timeout, polling: 50 },
    );
    return true as T;
  } catch (error) {
    const last = await page
      .evaluate(() => {
        try {
          const ui = window.__ICICLE__.getUi();
          const state = window.__ICICLE__.getState();
          return JSON.stringify({
            screen: ui.screen,
            phase: ui.phase,
            leg: ui.leg,
            legTime: state?.legTime ?? null,
            time: state?.time ?? null,
            tick: state?.tick ?? null,
            paused: ui.paused,
            result: ui.result,
          });
        } catch {
          return "unavailable";
        }
      })
      .catch(() => "unavailable");
    throw new Error(
      `${label}: timed out after ${timeout}ms waiting for (${expression}). Last UI/state: ${last}. ${
        (error as Error).message
      }`,
    );
  }
}

/**
 * Polls `window.__ICICLE__.getUi()` / `getState()` until a JS expression over
 * `ui`, `state` and `arg` is truthy. Resolves (true) as soon as the condition holds;
 * throws a timeout error with the last UI/state summary otherwise. The expression's value
 * is not returned (no extra round-trip) — read state separately when a value is needed.
 */
export async function waitForUi<T = boolean>(
  page: Page,
  expression: string,
  arg: unknown = null,
  timeout = 12000,
): Promise<T | null> {
  return pollDebug<T>(page, "waitForUi", expression, arg, timeout);
}

// ---------------------------------------------------------------------------
// Layout assertions
// ---------------------------------------------------------------------------

export interface OverflowReport {
  innerWidth: number;
  innerHeight: number;
  docScrollWidth: number;
  bodyScrollWidth: number;
  docScrollHeight: number;
  bodyScrollHeight: number;
  offenders: string[];
}

export async function measureOverflow(page: Page): Promise<OverflowReport> {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const offenders: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (style.position === "fixed") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.right > vw + 1 || rect.left < -1) {
        const cls =
          typeof el.className === "string" && el.className.trim().length > 0
            ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}`
            : "";
        offenders.push(
          `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls} [${Math.round(
            rect.left,
          )}..${Math.round(rect.right)}]`,
        );
      }
      if (offenders.length >= 12) break;
    }
    return {
      innerWidth: vw,
      innerHeight: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      docScrollHeight: document.documentElement.scrollHeight,
      bodyScrollHeight: document.body.scrollHeight,
      offenders,
    };
  });
}

/** Asserts the page has no horizontal scroll overflow (waits briefly for layout to settle). */
export async function expectNoHorizontalOverflow(page: Page, context: string): Promise<void> {
  try {
    await page.waitForFunction(
      () => {
        const doc = document.documentElement;
        const body = document.body;
        return (
          doc.scrollWidth <= window.innerWidth + 1 && body.scrollWidth <= window.innerWidth + 1
        );
      },
      undefined,
      { timeout: 2500, polling: 100 },
    );
  } catch {
    // Fall through to the detailed assertion below.
  }
  const report = await measureOverflow(page);
  const ok =
    report.docScrollWidth <= report.innerWidth + 1 &&
    report.bodyScrollWidth <= report.innerWidth + 1;
  expect(
    ok,
    `${context}: horizontal overflow (viewport ${report.innerWidth}px, document ${report.docScrollWidth}px, body ${report.bodyScrollWidth}px). Off-screen elements: ${report.offenders.join(", ") || "none"}`,
  ).toBe(true);
}

/**
 * data-testids of every element that is currently rendered (non-zero box, not
 * display:none / visibility:hidden). Matches Playwright's own `toBeVisible`
 * semantics, so elements still fading in via CSS opacity animation count as visible.
 */
export async function visibleTestIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const ids: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-testid]"))) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      ids.push(el.dataset.testid ?? "");
    }
    return ids.sort();
  });
}

/** Asserts an element fits inside the current viewport and returns its box. */
export async function expectFitsInViewport(
  page: Page,
  selector: string,
  context: string,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `${context}: no bounding box for ${selector}`).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport, `${context}: viewport size unavailable`).not.toBeNull();
  const vp = viewport ?? { width: 0, height: 0 };
  const b = box ?? { x: 0, y: 0, width: 0, height: 0 };
  expect(
    b.width,
    `${context}: ${selector} width ${b.width} exceeds viewport ${vp.width}`,
  ).toBeLessThanOrEqual(vp.width + 1);
  expect(
    b.height,
    `${context}: ${selector} height ${b.height} exceeds viewport ${vp.height}`,
  ).toBeLessThanOrEqual(vp.height + 1);
  expect(b.x, `${context}: ${selector} starts left of viewport (${b.x})`).toBeGreaterThanOrEqual(
    -1,
  );
  expect(b.y, `${context}: ${selector} starts above viewport (${b.y})`).toBeGreaterThanOrEqual(-1);
  expect(b.x + b.width, `${context}: ${selector} overflows right edge`).toBeLessThanOrEqual(
    vp.width + 1,
  );
  expect(b.y + b.height, `${context}: ${selector} overflows bottom edge`).toBeLessThanOrEqual(
    vp.height + 1,
  );
  return b;
}

// ---------------------------------------------------------------------------
// Screenshot evidence (saved outside the repo)
// ---------------------------------------------------------------------------

/**
 * Probes whether the Pixi canvas currently holds a painted frame. Draws the WebGL canvas
 * into a tiny 2D canvas inside a rAF callback (right after the game's own rAF render) and
 * checks that the sampled luminance is not uniform. Returns null when no game canvas is
 * visible on screen (landing / lobby captures).
 */
async function gameCanvasPainted(page: Page): Promise<boolean | null> {
  return page.evaluate(
    () =>
      new Promise<boolean | null>((resolve) => {
        const canvas = document.querySelector<HTMLCanvasElement>(
          '[data-testid="game-canvas"] canvas',
        );
        if (!canvas || canvas.width === 0 || canvas.height === 0) {
          resolve(null);
          return;
        }
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          resolve(null);
          return;
        }
        requestAnimationFrame(() => {
          try {
            const probe = document.createElement("canvas");
            probe.width = 48;
            probe.height = 27;
            const ctx = probe.getContext("2d", { willReadFrequently: true });
            if (!ctx) {
              resolve(true);
              return;
            }
            ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
            const data = ctx.getImageData(0, 0, probe.width, probe.height).data;
            let min = 255;
            let max = 0;
            for (let i = 0; i < data.length; i += 4) {
              const lum = (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
              if (lum < min) min = lum;
              if (lum > max) max = lum;
            }
            resolve(max - min > 8);
          } catch {
            resolve(true);
          }
        });
      }),
  );
}

/**
 * Saves an `e2e-<name>.png` full-page screenshot to SHOTS_DIR (outside the repo).
 * Waits until the game canvas has actually painted a frame and retries if the capture
 * came out as an empty WebGL frame (textures still loading / buffer cleared between
 * compositor frames) — a blank full-viewport game capture compresses to a few KB.
 *
 * Review evidence is not collected on CI: PNG encoding + painted-canvas retries are pure
 * overhead/flake surface under the software renderer, so CI skips it entirely (override
 * with ICICLE_SHOTS_IN_CI=1). No product assertion depends on a capture.
 */
export async function capture(page: Page, name: string): Promise<string | null> {
  if (process.env.CI && process.env.ICICLE_SHOTS_IN_CI !== "1") return null;
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const file = path.join(SHOTS_DIR, `e2e-${name}.png`);
  let size = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    for (let frame = 0; frame < 15; frame++) {
      const painted = await gameCanvasPainted(page);
      if (painted === null || painted) break;
      await waitFrames(page, 1);
    }
    await waitFrames(page, 2);
    await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
    size = fs.statSync(file).size;
    const painted = await gameCanvasPainted(page);
    if (painted === null || size >= 100_000) return file;
  }
  // Landing/lobby captures never reach here; for a game screen a tiny PNG means the
  // canvas stayed empty across every retry, so surface it instead of saving bad evidence.
  if (size < 60_000) {
    throw new Error(
      `capture("${name}"): screenshot stayed tiny (${size} bytes) — game canvas looks blank`,
    );
  }
  return file;
}

/** Waits for a few animation frames so the canvas + HUD reflect the latest sim state. */
export async function settleFrames(page: Page, frames = 3): Promise<void> {
  await waitFrames(page, frames);
}

/**
 * Waits for the renderer's phase transition to finish. The smooth igloo transitions run
 * in real time (field→interior "enter" = 1.2 s, interior→collapse "exit" = 0.55 s) and
 * advance by the frame dt clamped to 0.05 s, independent of sim speed/pause. Requiring
 * enough animation frames guarantees completion on slow software-rendered CI frames;
 * the minimum wall time covers 60 fps hardware runs.
 */
export async function settleTransition(
  page: Page,
  kind: "enter" | "exit" = "enter",
): Promise<void> {
  if (kind === "exit") {
    // Exit is a 0.82 s real-time zoom + crossfade; allow the full dissolve before captures.
    await waitFrames(page, 22, 1050);
  } else {
    await waitFrames(page, 26, 1350);
  }
}

/** True while the Pixi canvas holds a painted (non-uniform) frame; null if no game canvas. */
export async function isGameCanvasPainted(page: Page): Promise<boolean | null> {
  return gameCanvasPainted(page);
}

/** Polls until the game canvas shows a painted frame (e.g. after a phase transition). */
export async function waitForCanvasPainted(page: Page, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const painted = await gameCanvasPainted(page);
    if (painted === true || painted === null) return;
    if (Date.now() > deadline) {
      throw new Error("waitForCanvasPainted: game canvas stayed blank/uniform");
    }
    await waitFrames(page, 2);
  }
}
