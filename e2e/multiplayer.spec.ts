/**
 * M3 online multiplayer E2E (desktop only): two real, isolated browser contexts (host +
 * guest) talk through Trystero over an in-process Nostr signalling relay
 * (`helpers/nostrRelay.ts`, injected as `window.__ICICLE_RELAY_URLS__`) and WebRTC data
 * channels. No mocks: the real UI (Create room / invite link / join code / lobby roster /
 * Start run / results) and the real host-authoritative simulation are exercised.
 *
 * Timing: the host drives the authoritative simulation (debug hooks only work on the
 * host), guests follow via 15 Hz snapshots (+120 ms interpolation). Phase changes the
 * guest must observe (collapse, interior, leg N) are held on the host with in-page freeze
 * watchers so slow CI round-trips cannot skip them.
 */
import type { Browser, BrowserContext, Page } from "@playwright/test";
import {
  capture,
  expect,
  expectNoHorizontalOverflow,
  freezeOnPhase,
  getUi,
  joinControl,
  openApp,
  pressGamepadButton,
  setSpeed,
  skipCollapse,
  skipOnMobile,
  teleportToDoor,
  teleportToExit,
  test,
  useCompactViewport,
  waitForUi,
} from "./helpers/icicle";
import { installRelay, startNostrRelay, type RelayServer } from "./helpers/nostrRelay";

const PEERS_TIMEOUT = 30_000;
const SYNC_TIMEOUT = 25_000;

test.describe("online multiplayer (host + guest over local relay)", () => {
  // One in-process Nostr relay per Playwright worker (closed when the worker finishes).
  let relay: RelayServer;
  test.beforeAll(async () => {
    relay = await startNostrRelay();
  });
  test.afterAll(async () => {
    await relay.close();
  });
  test.beforeEach(async ({ context, page }, testInfo) => {
    skipOnMobile(testInfo);
    // Two software-rendered pages + WebRTC + relay round-trips: CI runners are much slower
    // than local hardware, so these tests get extra headroom (they still finish in seconds
    // on a GPU).
    test.setTimeout(180_000);
    // Two live game pages: under software rendering keep the host canvas compact (the
    // guest context does the same in openGuestContext); GPU runs stay at 1280×720.
    await useCompactViewport(page);
    await installRelay(context, relay.url);
  });

  async function openGuestContext(
    browser: Browser,
    relayUrl: string,
    inviteUrl: string,
    name: string,
  ): Promise<{ context: BrowserContext; page: Page }> {
    // Under software rendering (CI / E2E_NO_GPU=1) the second page uses the same compact
    // 800×450 viewport as the host's state-machine tests; layout/screenshot evidence is
    // captured from full-resolution GPU runs only.
    const compact = Boolean(process.env.CI) || process.env.E2E_NO_GPU === "1";
    const context = await browser.newContext(
      compact ? { viewport: { width: 800, height: 450 } } : {},
    );
    await installRelay(context, relayUrl);
    const page = await context.newPage();
    await page.goto(inviteUrl);
    await expect(page.locator('[data-screen="landing"]')).toBeVisible();
    await page.getByTestId("name-input").fill(name);
    return { context, page };
  }

  /** Host: landing → name → Create room → returns the invite link + effective room id. */
  async function hostCreatesRoom(host: Page, name = "Aurora"): Promise<string> {
    await openApp(host);
    await host.getByTestId("name-input").fill(name);
    await host.getByTestId("create-room").click();
    await expect(host.locator('[data-screen="lobby"]')).toBeVisible();
    const linkInput = host.getByTestId("room-link");
    await expect(linkInput).toBeVisible({ timeout: PEERS_TIMEOUT });
    const link = await linkInput.inputValue();
    expect(link, "invite link should carry ?room=<effective id>").toContain("?room=");
    return link;
  }

  /** Guest: invite link → Join → waits until BOTH sides list 2 connected devices. */
  async function joinGuest(
    browser: Browser,
    relayUrl: string,
    inviteUrl: string,
    name: string,
    host: Page,
  ): Promise<{ context: BrowserContext; page: Page }> {
    const guest = await openGuestContext(browser, relayUrl, inviteUrl, name);
    await expect(guest.page.getByTestId("join-code")).toHaveValue(/.+/);
    await guest.page.getByTestId("join-button").click();
    await expect(guest.page.locator('[data-screen="lobby"]')).toBeVisible({
      timeout: PEERS_TIMEOUT,
    });
    await waitForUi(
      guest.page,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      PEERS_TIMEOUT,
    );
    await waitForUi(
      host,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      PEERS_TIMEOUT,
    );
    return guest;
  }

  async function startRunAndWait(host: Page, guest: Page): Promise<void> {
    await expect(host.getByTestId("start-run")).toBeEnabled();
    await host.getByTestId("start-run").click();
    await waitForUi(
      host,
      "ui.screen === 'game' && ui.phase === 'field' && ui.leg === 1 && state.tick > 2",
      null,
      20_000,
    );
    await waitForUi(
      guest,
      "ui.screen === 'game' && ui.phase === 'field' && ui.leg === 1 && state !== null",
      null,
      SYNC_TIMEOUT,
    );
  }

  /**
   * Host-only leg traversal with in-page collapse/boss holds: door → interior → exit →
   * collapse (frozen so it cannot be skipped) → skip → next field leg (or frozen boss intro
   * after leg 3). `observeGuest` adds a guest wait for each phase (leg 1 asserts the guest
   * sees interior/collapse/leg 2; intermediate legs only need the final boss wait so the
   * software CI run stays fast).
   */
  async function hostLeg(
    host: Page,
    guest: Page,
    leg: number,
    observeGuest: boolean,
  ): Promise<void> {
    await teleportToDoor(host);
    await waitForUi(host, `ui.phase === 'igloo_interior' && ui.leg === ${leg}`);
    if (observeGuest) {
      await waitForUi(
        guest,
        `ui.phase === 'igloo_interior' && ui.leg === ${leg} && state !== null && state.interior !== null`,
        null,
        SYNC_TIMEOUT,
      );
    }
    await freezeOnPhase(host, "collapse");
    await teleportToExit(host);
    await waitForUi(host, `ui.phase === 'collapse' && ui.leg === ${leg} && ui.speed === 0`);
    if (observeGuest) {
      await waitForUi(guest, `ui.phase === 'collapse' && ui.leg === ${leg}`, null, SYNC_TIMEOUT);
    }
    if (leg === 3) await freezeOnPhase(host, "boss");
    await skipCollapse(host);
    if (leg < 3) {
      await waitForUi(host, `ui.phase === 'field' && ui.leg === ${leg + 1}`);
      if (observeGuest) {
        await waitForUi(guest, `ui.phase === 'field' && ui.leg === ${leg + 1}`, null, SYNC_TIMEOUT);
      }
    } else {
      await waitForUi(host, "ui.phase === 'boss' && ui.speed === 0 && ui.bossHp === 600");
      await waitForUi(guest, "ui.phase === 'boss' && ui.bossHp === 600", null, SYNC_TIMEOUT);
    }
  }

  test("host creates a room (link, QR, status); guest joins via the invite link; rosters and local party stay in sync", async ({
    page,
    browser,
  }, testInfo) => {
    const link = await hostCreatesRoom(page, "Aurora");

    // --- Create room → online lobby: share panel + QR + plain room id (no host suffix).
    const roomCode = (await page.getByTestId("room-code").innerText()).trim();
    expect(roomCode).toMatch(/^[a-z0-9-]{4,32}$/);
    expect(roomCode).toHaveLength(8);
    expect(link.endsWith(`?room=${encodeURIComponent(roomCode)}`)).toBe(true);
    await expect(page.getByTestId("room-link")).toHaveValue(link);
    await expect(page.getByTestId("copy-link")).toBeVisible();
    const qr = page.getByTestId("room-qr");
    await expect(qr).toBeVisible();
    expect(await qr.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    await expect
      .poll(() => qr.evaluate((img) => (img as HTMLImageElement).naturalWidth), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
    await expect(page.getByTestId("net-status")).toContainText("Room open");
    await expect(page.getByTestId("net-status")).toContainText("waiting for peers");
    await expect(page.getByTestId("start-run")).toBeEnabled();
    await expect(page.locator(".party-panel .chip")).toHaveText("1 / 6 penguins");
    await expect(page.locator(".net-lobby-grid")).toBeVisible();
    await expectNoHorizontalOverflow(page, "host online lobby");

    const hostUi = await getUi(page);
    expect(hostUi.netRole).toBe("peer");
    expect(hostUi.roomId).toBe(roomCode);
    expect(hostUi.peerCount).toBe(1);
    expect(hostUi.leaderId).toBeNull();
    const hostNet = await page.evaluate(() => window.__ICICLE__.getNet());
    expect(hostNet?.mode).toBe("peer");
    expect(hostNet?.roomId).toBe(roomCode);
    expect(hostNet?.link).toBe(link);
    expect(hostNet?.qrReady).toBe(true);
    expect(hostNet?.totalPenguins).toBe(1);

    // --- Guest opens the invite link: code prefilled with the plain room id.
    const guest = await openGuestContext(browser, relay.url, link, "Nova");
    const guestPage = guest.page;
    await expect(guestPage.getByTestId("join-code")).toHaveValue(roomCode);
    await expect(guestPage.getByTestId("join-button")).toBeEnabled();

    // --- Join → both lobbies show 2 devices / 2 penguins.
    await guestPage.getByTestId("join-button").click();
    await expect(guestPage.locator('[data-screen="lobby"]')).toBeVisible({
      timeout: PEERS_TIMEOUT,
    });
    await waitForUi(
      guestPage,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      PEERS_TIMEOUT,
    );
    await waitForUi(
      page,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      PEERS_TIMEOUT,
    );

    // Guest lobby: equal peer — Start button + share panel + connected status.
    await expect(guestPage.getByTestId("waiting-for-host")).toHaveCount(0);
    await expect(guestPage.getByTestId("start-run")).toBeEnabled();
    await expect(guestPage.getByTestId("room-link")).toHaveValue(link);
    await expect(guestPage.getByTestId("room-qr")).toBeVisible();
    await expect(guestPage.getByTestId("net-status")).toContainText(
      "Connected · 2 devices · 2 penguins · peer-to-peer",
    );
    await expect(guestPage.locator(".party-panel .panel-title")).toHaveText("Players");
    await expect(guestPage.getByTestId("player-card")).toHaveCount(2);
    await expect(guestPage.getByTestId("remote-penguin-name")).toHaveText(["Aurora"]);
    await expect(guestPage.getByTestId("party-name-0")).toHaveValue("Nova");
    await expect(guestPage.locator(".party-panel .chip")).toHaveText("2 / 6 penguins");
    await expectNoHorizontalOverflow(guestPage, "guest online lobby");

    // Host lobby: sees the guest player in the same flat list, start enabled, connected status.
    await expect(page.locator(".party-panel .panel-title")).toHaveText("Players");
    await expect(page.getByTestId("player-card")).toHaveCount(2);
    await expect(page.getByTestId("remote-penguin-name")).toHaveText(["Nova"]);
    await expect(page.getByTestId("party-name-0")).toHaveValue("Aurora");
    await expect(page.getByTestId("net-status")).toContainText(
      "Connected · 2 devices · 2 penguins · peer-to-peer",
    );
    await expect(page.locator(".party-panel .chip")).toHaveText("2 / 6 penguins");
    await expect(page.getByTestId("start-run")).toBeEnabled();

    const guestUi = await getUi(guestPage);
    expect(guestUi.netRole).toBe("peer");
    expect(guestUi.roomId).toBe(roomCode);
    expect(guestUi.peerCount).toBe(2);
    expect(guestUi.leaderId).toBeNull();
    expect(guestUi.selfPeerId).not.toBe(hostUi.selfPeerId);

    // Review evidence (local only; capture() is a no-op in CI).
    if (testInfo.project.name === "desktop-chromium") {
      await capture(page, "mp-host-lobby");
      await capture(guestPage, "mp-guest-lobby");
    }

    // --- Local party sync: guest adds a local penguin → host sees 3 total.
    const totalExpr = (n: number): string =>
      `ui.lobbyDevices.reduce((sum, d) => sum + d.penguins.length, 0) === ${n}`;
    // (Join tiles are per-control on each device: both devices seat P1 on WASD, so
    // the next free seat is Arrows on either side.)
    await joinControl(guestPage, "arrows");
    await waitForUi(page, totalExpr(3), null, SYNC_TIMEOUT);
    await expect(page.locator(".party-panel .chip")).toHaveText("3 / 6 penguins");
    await expect(page.getByTestId("remote-penguin-name")).toHaveText(["Nova", "Pebble"]);
    await expect(guestPage.locator(".party-panel .chip")).toHaveText("3 / 6 penguins");
    // Host adds a local penguin → guest sees 4 total and both remote names.
    await joinControl(page, "arrows");
    await waitForUi(guestPage, totalExpr(4), null, SYNC_TIMEOUT);
    await expect(guestPage.locator(".party-panel .chip")).toHaveText("4 / 6 penguins");
    await expect(guestPage.getByTestId("remote-penguin-name")).toHaveText(["Aurora", "Pebble"]);
    await expect(page.getByTestId("remote-penguin-name")).toHaveText(["Nova", "Pebble"]);
    // Remove one on each side → back to 2 total, names follow.
    await guestPage.getByTestId("remove-penguin-1").click();
    await waitForUi(page, totalExpr(3), null, SYNC_TIMEOUT);
    await page.getByTestId("remove-penguin-1").click();
    await waitForUi(guestPage, totalExpr(2), null, SYNC_TIMEOUT);
    await expect(page.locator(".party-panel .chip")).toHaveText("2 / 6 penguins");
    await expect(guestPage.locator(".party-panel .chip")).toHaveText("2 / 6 penguins");
    await expect(page.getByTestId("remote-penguin-name")).toHaveText(["Nova"]);
    await expect(guestPage.getByTestId("remote-penguin-name")).toHaveText(["Aurora"]);

    await guest.context.close();
  });

  test("online run: guest input moves its penguin on both peers, phases sync through igloos/legs, Victory returns both to the lobby, second run works", async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const guest = await joinGuest(browser, relay.url, link, "Nova", page);
    const guestPage = guest.page;

    // --- Host starts the online run → both enter the game.
    await startRunAndWait(page, guestPage);

    // Each device controls only its own penguin(s): host [1], guest [2].
    const hostIds = (await getUi(page)).localIds;
    const guestIds = (await getUi(guestPage)).localIds;
    expect(hostIds).toEqual([1]);
    expect(guestIds).toEqual([2]);
    expect((await getUi(page)).netRole).toBe("peer");
    expect((await getUi(page)).simRole).toBe("leader");
    expect((await getUi(guestPage)).netRole).toBe("peer");
    expect((await getUi(guestPage)).simRole).toBe("follower");
    const hostRun = await page.evaluate(() => {
      const s = window.__ICICLE__.getState();
      if (!s) throw new Error("host has no run state");
      return {
        phase: s.phase,
        leg: s.leg,
        tick: s.tick,
        penguins: s.penguins.map((p) => ({ id: p.id, name: p.name, x: p.x, y: p.y })),
        enemies: s.enemies.length,
      };
    });
    expect(hostRun.phase).toBe("field");
    expect(hostRun.leg).toBe(1);
    expect(hostRun.penguins.map((p) => p.id)).toEqual([1, 2]);
    expect(hostRun.penguins.map((p) => p.name)).toEqual(["Aurora", "Nova"]);
    // Guest view has both penguins + an advancing interpolated tick.
    const guestTick0 = await guestPage.evaluate(() => window.__ICICLE__.getState()?.tick ?? 0);
    await waitForUi(guestPage, `state.tick > ${guestTick0 + 3}`, null, SYNC_TIMEOUT);
    const guestNames = (await guestPage.evaluate(() => {
      const s = window.__ICICLE__.getState();
      return s ? s.penguins.map((p) => ({ id: p.id, name: p.name })) : [];
    })) as Array<{ id: number; name: string }>;
    expect(guestNames.map((p) => p.id).sort((a, b) => a - b)).toEqual([1, 2]);
    expect(guestNames.find((p) => p.id === 2)?.name).toBe("Nova");

    // --- Guest holds D: its penguin (id 2) moves on the host's authoritative state AND on
    // the guest's interpolated view; the host's own penguin (id 1) stays put.
    const hostPenguin = hostRun.penguins.find((p) => p.id === 1)!;
    const guestPenguin = hostRun.penguins.find((p) => p.id === 2)!;
    await guestPage.keyboard.down("KeyD");
    await waitForUi(
      page,
      `Math.hypot(state.penguins.find((p) => p.id === 2).x - ${guestPenguin.x}, state.penguins.find((p) => p.id === 2).y - ${guestPenguin.y}) > 0.5`,
      null,
      15_000,
    );
    const hostAfterMove = await page.evaluate(() => {
      const s = window.__ICICLE__.getState()!;
      return s.penguins.map((p) => ({ id: p.id, x: p.x, y: p.y }));
    });
    await waitForUi(
      guestPage,
      `Math.hypot(state.penguins.find((p) => p.id === 2).x - ${guestPenguin.x}, state.penguins.find((p) => p.id === 2).y - ${guestPenguin.y}) > 0.3`,
      null,
      15_000,
    );
    const guestAfterMove = await guestPage.evaluate(() => {
      const s = window.__ICICLE__.getState()!;
      return s.penguins.map((p) => ({ id: p.id, x: p.x, y: p.y }));
    });
    await guestPage.keyboard.up("KeyD");
    const movedGuestOnHost = hostAfterMove.find((p) => p.id === 2)!;
    const movedHostOnHost = hostAfterMove.find((p) => p.id === 1)!;
    const movedGuestOnGuest = guestAfterMove.find((p) => p.id === 2)!;
    expect(movedGuestOnHost.x - guestPenguin.x).toBeGreaterThan(0.3);
    expect(movedGuestOnHost.y - guestPenguin.y).toBeLessThan(-0.3);
    expect(
      Math.hypot(movedHostOnHost.x - hostPenguin.x, movedHostOnHost.y - hostPenguin.y),
    ).toBeLessThan(0.15);
    expect(movedGuestOnGuest.x - guestPenguin.x).toBeGreaterThan(0.15);
    expect(movedGuestOnGuest.y - guestPenguin.y).toBeLessThan(-0.15);

    // --- Leg 1: host teleports to the door → both see the igloo interior.
    await teleportToDoor(page);
    await waitForUi(
      page,
      "ui.phase === 'igloo_interior' && ui.leg === 1 && ui.igloosReached === 1",
    );
    await waitForUi(
      guestPage,
      "ui.phase === 'igloo_interior' && ui.leg === 1 && state !== null && state.interior !== null",
      null,
      SYNC_TIMEOUT,
    );
    const guestInterior = await guestPage.evaluate(() => {
      const s = window.__ICICLE__.getState()!;
      const offers = s.groundItems.filter((g) => g.kind === "offer");
      return {
        inter: s.interior,
        offersOwn: offers.filter((o) => o.ownerId === 2).length,
        offersHost: offers.filter((o) => o.ownerId === 1).length,
        chests: s.chests.length,
        guestY: s.penguins.find((p) => p.id === 2)?.y ?? 0,
        height: s.interior?.height ?? 0,
      };
    });
    expect(guestInterior.inter).not.toBeNull();
    // 3 personal offers for the guest penguin + 3 for the host penguin; room entry at bottom.
    expect(guestInterior.offersOwn).toBe(3);
    expect(guestInterior.offersHost).toBe(3);
    expect(guestInterior.chests).toBe(1);
    expect(guestInterior.guestY).toBeGreaterThan(guestInterior.height / 2);
    // Guest debug mutations are read-only (host-authoritative sim).
    expect(await guestPage.evaluate(() => window.__ICICLE__.teleportToExit())).toBe(false);
    expect(await guestPage.evaluate(() => window.__ICICLE__.setSpeed(0))).toBe(1);

    // Host exits → collapse is frozen in-page so the guest observes it too → skip → leg 2.
    await freezeOnPhase(page, "collapse");
    await teleportToExit(page);
    await waitForUi(page, "ui.phase === 'collapse' && ui.speed === 0 && ui.leg === 1");
    await waitForUi(guestPage, "ui.phase === 'collapse' && ui.leg === 1", null, SYNC_TIMEOUT);
    await skipCollapse(page);
    await waitForUi(page, "ui.phase === 'field' && ui.leg === 2 && ui.igloosReached === 1");
    await waitForUi(
      guestPage,
      "ui.phase === 'field' && ui.leg === 2 && ui.igloosReached === 1",
      null,
      SYNC_TIMEOUT,
    );

    // --- Legs 2 and 3 (host-driven; leg 3 waits until the guest sees the boss) → boss
    // phase on both peers.
    await hostLeg(page, guestPage, 2, false);
    await hostLeg(page, guestPage, 3, false);
    // Boss bar is visible on the guest too (frozen intro, 600/600).
    await expect(guestPage.getByTestId("boss-bar")).toBeVisible();
    await expect(guestPage.getByTestId("boss-bar")).toContainText("Big Frost");
    await expect(guestPage.getByTestId("boss-hp")).toHaveText("600 / 600");

    // --- Finish the boss through the real step loop: weaken Big Frost to 1 HP, let the
    // host penguin's auto-thrown snowball land the killing blow (results are then produced
    // inside a normal host tick and broadcast to the guest).
    await setSpeed(page, 1);
    await waitForUi(page, "ui.bossState === 'idle'", null, SYNC_TIMEOUT);
    const hurt = await page.evaluate(() => window.__ICICLE__.hurtBoss(599));
    expect(hurt).toBe(true);
    await waitForUi(
      page,
      "ui.phase === 'results' && ui.result?.victory === true && ui.result.igloosReached === 3 && ui.hud.phase === 'results'",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      guestPage,
      "ui.phase === 'results' && ui.result?.victory === true && ui.result.igloosReached === 3 && ui.hud.phase === 'results'",
      null,
      SYNC_TIMEOUT,
    );

    // Host results: Victory + stats + Play again + Back to lobby + online note.
    const results = page.getByTestId("results");
    await expect(results).toBeVisible();
    await expect(page.getByTestId("results-title")).toHaveText("Victory!");
    await expect(page.getByTestId("result-igloos")).toHaveText("3/3");
    await expect(page.getByTestId("play-again")).toBeVisible();
    await expect(page.getByTestId("back-to-lobby")).toBeEnabled();
    await expect(results.locator(".results-net-note")).toContainText(
      "Play again starts a new online run for everyone in the room.",
    );
    const hostFinal = await page.evaluate(() => {
      const s = window.__ICICLE__.getState();
      return s
        ? { phase: s.phase, victory: s.result?.victory, kills: s.kills, tick: s.tick }
        : null;
    });
    expect(hostFinal?.phase).toBe("results");
    expect(hostFinal?.victory).toBe(true);
    expect(hostFinal?.kills ?? 0).toBeGreaterThanOrEqual(1);
    expect(hostFinal?.tick ?? 0).toBeGreaterThan(0);
    // Guest results: Victory + stats, same Play again + Back to lobby as every peer.
    const guestResults = guestPage.getByTestId("results");
    await expect(guestResults).toBeVisible();
    await expect(guestPage.getByTestId("results-title")).toHaveText("Victory!");
    await expect(guestPage.getByTestId("result-igloos")).toHaveText("3/3");
    await expect(guestPage.getByTestId("play-again")).toBeVisible();
    await expect(guestPage.getByTestId("back-to-lobby")).toBeVisible();
    await expect(guestPage.getByTestId("back-to-lobby")).toBeEnabled();
    await expect(guestResults.locator(".results-net-note")).toContainText(
      "Play again starts a new online run for everyone in the room.",
    );

    // --- Guest clicks Back to lobby → BOTH pages return to the lobby, room still alive.
    await guestPage.getByTestId("back-to-lobby").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible({ timeout: SYNC_TIMEOUT });
    await expect(guestPage.locator('[data-screen="lobby"]')).toBeVisible({ timeout: SYNC_TIMEOUT });
    await waitForUi(
      page,
      "ui.screen === 'lobby' && ui.phase === null && ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      guestPage,
      "ui.screen === 'lobby' && ui.phase === null && ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      SYNC_TIMEOUT,
    );
    await expect(page.locator(".party-panel .chip")).toHaveText("2 / 6 penguins");
    await expect(guestPage.locator(".party-panel .chip")).toHaveText("2 / 6 penguins");
    await expect(guestPage.getByTestId("waiting-for-host")).toHaveCount(0);
    await expect(page.getByTestId("start-run")).toBeEnabled();
    await expect(guestPage.getByTestId("start-run")).toBeEnabled();

    // --- The room stays alive: host starts a second, fresh run for everyone.
    await startRunAndWait(page, guestPage);
    const secondHost = await getUi(page);
    expect(secondHost.leg).toBe(1);
    expect(secondHost.result).toBeNull();
    expect(secondHost.igloosReached).toBe(0);
    expect(secondHost.localIds).toEqual([1]);
    const secondGuest = await getUi(guestPage);
    expect(secondGuest.leg).toBe(1);
    expect(secondGuest.result).toBeNull();
    expect(secondGuest.localIds).toEqual([2]);

    await guest.context.close();
  });

  test('room cap: a third device is rejected with "Room is full (6 penguins)"; existing peers stay connected', async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const guest = await joinGuest(browser, relay.url, link, "Nova", page);
    const guestPage = guest.page;
    const roomCode = (await page.getByTestId("room-code").innerText()).trim();

    // Host adds 4 local penguins: an Arrows key tap + three gamepad buttons (host 5 + guest 1 = 6).
    await joinControl(page, "arrows");
    for (const [padIndex, buttonIndex] of [
      [0, 5],
      [1, 9],
      [2, 12],
    ] as const) {
      await pressGamepadButton(page, padIndex, buttonIndex);
    }
    await expect(page.locator(".party-panel .chip")).toHaveText("6 / 6 penguins");
    await waitForUi(
      guestPage,
      "ui.lobbyDevices.reduce((sum, d) => sum + d.penguins.length, 0) === 6",
      null,
      SYNC_TIMEOUT,
    );
    await expect(guestPage.locator(".party-panel .chip")).toHaveText("6 / 6 penguins");
    // Both devices swap the Join slot for the Party full state at the room cap.
    await expect(page.getByTestId("join-full")).toBeVisible();
    await expect(page.getByTestId("join-full")).toContainText("Party full");
    await expect(guestPage.getByTestId("join-full")).toBeVisible();
    await expect(guestPage.getByTestId("join-full")).toContainText("Party full");

    // Third device opens the invite link and tries to join.
    const third = await openGuestContext(browser, relay.url, link, "Third");
    await expect(third.page.getByTestId("join-code")).toHaveValue(roomCode);
    await third.page.getByTestId("join-button").click();
    const modal = third.page.getByTestId("system-modal");
    await expect(modal).toBeVisible({ timeout: PEERS_TIMEOUT });
    await expect(modal).toHaveAttribute("data-kind", "room-full");
    await expect(modal).toContainText("Room is full");
    await expect(modal).toContainText("Room is full (6 penguins)");
    await expect(third.page.getByTestId("system-modal-ok")).toHaveText("Back to title");
    await third.page.getByTestId("system-modal-ok").click();
    await expect(third.page.getByTestId("system-modal")).toHaveCount(0);
    await expect(third.page.locator('[data-screen="landing"]')).toBeVisible();
    await waitForUi(
      third.page,
      "ui.netRole === 'local' && ui.roomId === null && ui.lobbyDevices.length === 0",
    );
    // Rejected guest never enters the lobby.
    await expect(third.page.locator('[data-screen="lobby"]')).toHaveCount(0);
    await third.context.close();

    // Existing host + guest are unaffected and still fully connected / in sync.
    await waitForUi(
      page,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
    );
    await waitForUi(
      guestPage,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
    );
    await expect(page.locator(".party-panel .chip")).toHaveText("6 / 6 penguins");
    await expect(guestPage.getByTestId("waiting-for-host")).toHaveCount(0);
    await expect(page.getByTestId("start-run")).toBeEnabled();
    await expect(guestPage.getByTestId("start-run")).toBeEnabled();

    await guest.context.close();
  });

  test("creator leaves the lobby: the rest of the room stays alive as equal peers (no host-left)", async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const guest = await joinGuest(browser, relay.url, link, "Nova", page);
    const guestPage = guest.page;

    // The device that created the room leaves via Leave room.
    const leave = page.getByTestId("back-to-landing");
    await expect(leave).toContainText("Leave room");
    await leave.click();
    await expect(page.locator('[data-screen="landing"]')).toBeVisible();
    await waitForUi(
      page,
      "ui.netRole === 'local' && ui.roomId === null && ui.lobbyDevices.length === 0",
    );
    expect(await page.evaluate(() => window.__ICICLE__.getNet())).toBeNull();

    // No host-left modal: the guest is still in the room, now alone, and can start a run.
    await expect(guestPage.getByTestId("system-modal")).toHaveCount(0);
    await expect(guestPage.locator('[data-screen="lobby"]')).toBeVisible();
    await waitForUi(
      guestPage,
      "ui.netRole === 'peer' && ui.peerCount === 1 && ui.lobbyDevices.length === 1",
      null,
      SYNC_TIMEOUT,
    );
    await expect(guestPage.getByTestId("start-run")).toBeEnabled();
    await expect(guestPage.locator(".party-panel .chip")).toHaveText("1 / 6 penguins");

    await guestPage.getByTestId("start-run").click();
    await waitForUi(
      guestPage,
      "ui.screen === 'game' && ui.phase === 'field' && state !== null",
      null,
      SYNC_TIMEOUT,
    );
    expect((await getUi(guestPage)).simRole).toBe("leader");

    await guest.context.close();
  });

  // Host debug finishRun() calls (killBoss / interior wipe) happen outside a simulation tick;
  // session.flushHostSync() now pushes the results static + snapshot from inside the debug
  // hook (with a frame-loop safety net), so guests receive the results immediately even while
  // the host sim is frozen.
  test("debug killBoss() on the host is mirrored to the guest as Victory results (stats match, host frozen)", async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const guest = await joinGuest(browser, relay.url, link, "Nova", page);
    const guestPage = guest.page;
    await startRunAndWait(page, guestPage);
    await hostLeg(page, guestPage, 1, true);
    await hostLeg(page, guestPage, 2, false);
    await hostLeg(page, guestPage, 3, false);
    // hostLeg froze the host on the boss intro; killBoss() must sync out-of-band anyway.
    const hostFrozen = await getUi(page);
    expect(hostFrozen.phase).toBe("boss");
    expect(hostFrozen.speed).toBe(0);
    expect(await page.evaluate(() => window.__ICICLE__.killBoss())).toBe(true);
    await waitForUi(
      page,
      "ui.phase === 'results' && ui.result?.victory === true && ui.hud.phase === 'results'",
    );
    await waitForUi(
      guestPage,
      "ui.phase === 'results' && ui.result?.victory === true && ui.hud.phase === 'results'",
      null,
      SYNC_TIMEOUT,
    );

    // Both pages show Victory with matching stats and the same peer actions.
    await expect(page.getByTestId("results-title")).toHaveText("Victory!");
    await expect(guestPage.getByTestId("results-title")).toHaveText("Victory!");
    await expect(page.getByTestId("result-igloos")).toHaveText("3/3");
    await expect(guestPage.getByTestId("result-igloos")).toHaveText("3/3");
    const hostKills = Number(await page.getByTestId("result-kills").innerText());
    const guestKills = Number(await guestPage.getByTestId("result-kills").innerText());
    expect(hostKills).toBeGreaterThanOrEqual(1);
    expect(guestKills).toBe(hostKills);
    await expect(page.getByTestId("play-again")).toBeVisible();
    await expect(guestPage.getByTestId("play-again")).toBeVisible();
    await expect(guestPage.getByTestId("back-to-lobby")).toBeVisible();

    const hostResult = await page.evaluate(() => window.__ICICLE__.getState()?.result ?? null);
    const guestResult = await guestPage.evaluate(
      () => window.__ICICLE__.getState()?.result ?? null,
    );
    expect(hostResult).not.toBeNull();
    expect(guestResult).not.toBeNull();
    expect(guestResult?.victory).toBe(true);
    expect(guestResult?.igloosReached).toBe(hostResult?.igloosReached);
    expect(guestResult?.kills).toBe(hostResult?.kills);
    expect(guestResult?.runTime ?? 0).toBeGreaterThan(0);
    expect(guestResult?.runTime).toBeCloseTo(hostResult?.runTime ?? -1, 3);
    // The host is still frozen at speed 0 — results reached the guest out-of-band.
    expect((await getUi(page)).speed).toBe(0);

    await guest.context.close();
  });

  test("debug wipe() inside the igloo is mirrored to the guest as Wiped results; guest Back to lobby returns both", async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const guest = await joinGuest(browser, relay.url, link, "Nova", page);
    const guestPage = guest.page;
    await startRunAndWait(page, guestPage);

    // Host enters the igloo; both see the interior, then the host debug wipe() finishes the
    // run immediately (interior has no wipe check in step, so this is another out-of-band
    // finishRun path that must be flushed to the guest).
    await teleportToDoor(page);
    await waitForUi(page, "ui.phase === 'igloo_interior' && ui.leg === 1");
    await waitForUi(
      guestPage,
      "ui.phase === 'igloo_interior' && ui.leg === 1 && state !== null && state.interior !== null",
      null,
      SYNC_TIMEOUT,
    );
    expect(await page.evaluate(() => window.__ICICLE__.wipe())).toBe(true);
    await waitForUi(
      page,
      "ui.phase === 'results' && ui.result?.victory === false && ui.hud.phase === 'results'",
    );
    await waitForUi(
      guestPage,
      "ui.phase === 'results' && ui.result?.victory === false && ui.hud.phase === 'results'",
      null,
      SYNC_TIMEOUT,
    );
    await expect(page.getByTestId("results-title")).toHaveText("Wiped");
    await expect(guestPage.getByTestId("results-title")).toHaveText("Wiped");
    // The party reached igloo 1 before wiping inside it, so the stat is 1/3 on both pages.
    await expect(page.getByTestId("result-igloos")).toHaveText("1/3");
    await expect(guestPage.getByTestId("result-igloos")).toHaveText("1/3");
    await expect(page.getByTestId("result-kills")).toHaveText("0");
    await expect(guestPage.getByTestId("result-kills")).toHaveText("0");
    await expect(page.getByTestId("play-again")).toBeVisible();
    await expect(guestPage.getByTestId("play-again")).toBeVisible();
    const hostResult = await page.evaluate(() => window.__ICICLE__.getState()?.result ?? null);
    const guestResult = await guestPage.evaluate(
      () => window.__ICICLE__.getState()?.result ?? null,
    );
    expect(hostResult?.victory).toBe(false);
    expect(guestResult?.victory).toBe(false);
    expect(guestResult?.igloosReached).toBe(1);
    expect(guestResult?.igloosReached).toBe(hostResult?.igloosReached);
    expect(guestResult?.kills).toBe(hostResult?.kills);
    expect(guestResult?.runTime ?? 0).toBeGreaterThan(0);
    expect(guestResult?.runTime).toBeCloseTo(hostResult?.runTime ?? -1, 3);

    // Guest Back to lobby returns BOTH pages to the lobby with the room still alive.
    await guestPage.getByTestId("back-to-lobby").click();
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible({ timeout: SYNC_TIMEOUT });
    await expect(guestPage.locator('[data-screen="lobby"]')).toBeVisible({ timeout: SYNC_TIMEOUT });
    await waitForUi(
      page,
      "ui.screen === 'lobby' && ui.phase === null && ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      guestPage,
      "ui.screen === 'lobby' && ui.phase === null && ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      SYNC_TIMEOUT,
    );
    await expect(page.locator(".party-panel .chip")).toHaveText("2 / 6 penguins");
    await expect(guestPage.getByTestId("waiting-for-host")).toHaveCount(0);
    await expect(page.getByTestId("start-run")).toBeEnabled();
    await expect(guestPage.getByTestId("start-run")).toBeEnabled();

    await guest.context.close();
  });

  test("page reload rejoins the same room and an active run survives the simulation leader reloading", async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const guest = await joinGuest(browser, relay.url, link, "Nova", page);
    const guestPage = guest.page;
    const roomCode = (await page.getByTestId("room-code").innerText()).trim();

    await startRunAndWait(page, guestPage);
    const startedHost = await getUi(page);
    expect(startedHost.simRole).toBe("leader");
    expect(startedHost.localIds).toEqual([1]);
    const startedGuest = await getUi(guestPage);
    expect(startedGuest.simRole).toBe("follower");
    expect(startedGuest.localIds).toEqual([2]);

    // Reload the device that created the room and was driving the simulation.
    // (Same browser tab/sessionStorage, so it rejoins automatically with no Join click.)
    await page.reload();
    await waitForUi(
      page,
      "ui.screen === 'game' && state !== null && ui.phase === 'field' && ui.leg === 1",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      guestPage,
      "ui.screen === 'game' && state !== null && ui.phase === 'field' && ui.leg === 1",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      page,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.simRole === 'follower'",
      null,
      SYNC_TIMEOUT,
    );
    const resumedHost = await getUi(page);
    expect(resumedHost.roomId).toBe(roomCode);
    expect(resumedHost.localIds).toEqual([1]);
    const promotedGuest = await getUi(guestPage);
    expect(promotedGuest.simRole).toBe("leader");
    expect(promotedGuest.localIds).toEqual([2]);

    // The run keeps advancing and the reloaded device still controls its own penguin.
    const guestTick0 = await guestPage.evaluate(() => window.__ICICLE__.getState()?.tick ?? 0);
    await waitForUi(guestPage, `state.tick > ${guestTick0 + 5}`, null, SYNC_TIMEOUT);
    const hostTick0 = await page.evaluate(() => window.__ICICLE__.getState()?.tick ?? 0);
    await waitForUi(page, `state.tick > ${hostTick0 + 2}`, null, SYNC_TIMEOUT);
    await page.keyboard.down("KeyD");
    await waitForUi(guestPage, "state.penguins.find((p) => p.id === 1).x > 0.4", null, 15_000);
    await page.keyboard.up("KeyD");

    // Reloading the other peer promotes the first device and the same seats resume again.
    await guestPage.reload();
    await waitForUi(
      guestPage,
      "ui.screen === 'game' && state !== null && ui.phase === 'field' && ui.leg === 1",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      page,
      "ui.screen === 'game' && state !== null && ui.simRole === 'leader'",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      guestPage,
      "ui.screen === 'game' && state !== null && ui.simRole === 'follower' && ui.peerCount === 2",
      null,
      SYNC_TIMEOUT,
    );
    expect((await getUi(page)).localIds).toEqual([1]);
    expect((await getUi(guestPage)).localIds).toEqual([2]);
    const finalTick0 = await page.evaluate(() => window.__ICICLE__.getState()?.tick ?? 0);
    await waitForUi(page, `state.tick > ${finalTick0 + 4}`, null, SYNC_TIMEOUT);

    await guest.context.close();
  });

  test("a new invite link in the same tab overrides a stale saved room session", async ({
    page,
    browser,
  }) => {
    const oldLink = await hostCreatesRoom(page, "OldHost");
    const guest = await joinGuest(browser, relay.url, oldLink, "Phone", page);
    const guestPage = guest.page;

    // Second host in a separate context (the new room the phone wants to join).
    const compact = Boolean(process.env.CI) || process.env.E2E_NO_GPU === "1";
    const current = new URL(page.url());
    const host2Context = await browser.newContext({
      baseURL: `${current.origin}${current.pathname}`,
      ...(compact ? { viewport: { width: 800, height: 450 } } : {}),
    });
    await installRelay(host2Context, relay.url);
    const host2 = await host2Context.newPage();
    const newLink = await hostCreatesRoom(host2, "NewHost");
    const newCode = (await host2.getByTestId("room-code").innerText()).trim();

    // Navigate the phone's SAME tab from the old room to the new invite link:
    // sessionStorage still holds the old active room, but the invite must win.
    await guestPage.goto(newLink);
    await expect(guestPage.locator('[data-screen="landing"]')).toBeVisible();
    await expect(guestPage.getByTestId("join-code")).toHaveValue(newCode);
    await guestPage.getByTestId("join-button").click();
    await expect(guestPage.locator('[data-screen="lobby"]')).toBeVisible({
      timeout: PEERS_TIMEOUT,
    });
    await waitForUi(
      guestPage,
      `ui.netRole === 'peer' && ui.roomId === ${JSON.stringify(newCode)} && ui.peerCount === 2 && ui.lobbyDevices.length === 2`,
      null,
      PEERS_TIMEOUT,
    );
    await waitForUi(
      host2,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      PEERS_TIMEOUT,
    );
    await expect(host2.getByTestId("remote-penguin-name")).toHaveText(["Phone"]);

    await host2Context.close();
    await guest.context.close();
  });

  test("creating or joining from the UI mirrors the room code into the URL query", async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const roomCode = (await page.getByTestId("room-code").innerText()).trim();
    expect(new URL(page.url()).searchParams.get("room")).toBe(roomCode);
    expect(link).toContain(`?room=${encodeURIComponent(roomCode)}`);

    // Guest joins by typing the code on a clean landing URL (no ?room= param).
    const baseUrl = new URL(page.url());
    baseUrl.search = "";
    baseUrl.hash = "";
    const guest = await openGuestContext(browser, relay.url, baseUrl.href, "Nova");
    const guestPage = guest.page;
    expect(new URL(guestPage.url()).searchParams.get("room")).toBeNull();
    await guestPage.getByTestId("join-code").fill(roomCode);
    await guestPage.getByTestId("join-button").click();
    await expect(guestPage.locator('[data-screen="lobby"]')).toBeVisible({
      timeout: PEERS_TIMEOUT,
    });
    await waitForUi(
      guestPage,
      "ui.netRole === 'peer' && ui.peerCount === 2 && ui.lobbyDevices.length === 2",
      null,
      PEERS_TIMEOUT,
    );
    expect(new URL(guestPage.url()).searchParams.get("room")).toBe(roomCode);
    expect(guestPage.url()).toContain(`?room=${encodeURIComponent(roomCode)}`);

    // Leaving the room clears the query param again.
    await guestPage.getByTestId("back-to-landing").click();
    await expect(guestPage.locator('[data-screen="landing"]')).toBeVisible();
    expect(new URL(guestPage.url()).searchParams.get("room")).toBeNull();
    await guest.context.close();
  });

  test("solo room: page reload rejoins the lobby and restores an active run from saved state", async ({
    page,
  }) => {
    const link = await hostCreatesRoom(page, "Solo");
    const roomCode = (await page.getByTestId("room-code").innerText()).trim();
    expect(link).toContain(`?room=${encodeURIComponent(roomCode)}`);

    // Reload in the lobby: back into the same room without clicking Join.
    await page.reload();
    await waitForUi(
      page,
      `ui.screen === 'lobby' && ui.netRole === 'peer' && ui.roomId === ${JSON.stringify(roomCode)} && ui.peerCount === 1`,
      null,
      SYNC_TIMEOUT,
    );
    await expect(page.getByTestId("room-code")).toHaveText(roomCode);
    await expect(page.getByTestId("start-run")).toBeEnabled();

    // Start a run and reload mid-run with no other peers around: the saved state restores.
    await page.getByTestId("start-run").click();
    await waitForUi(
      page,
      "ui.screen === 'game' && state !== null && state.phase === 'field' && state.tick > 5",
      null,
      SYNC_TIMEOUT,
    );
    const before = await page.evaluate(() => window.__ICICLE__.getState()?.tick ?? 0);
    await page.reload();
    await waitForUi(
      page,
      "ui.screen === 'game' && state !== null && state.phase === 'field'",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      page,
      `ui.netRole === 'peer' && ui.simRole === 'leader' && ui.roomId === ${JSON.stringify(roomCode)} && state.tick > ${before + 3}`,
      null,
      SYNC_TIMEOUT,
    );
    expect((await getUi(page)).localIds).toEqual([1]);
    await expect(page.locator(".party-panel")).toHaveCount(0);
  });

  test("start vote: needs half the devices ready, shows checkmarks, runs a 5s countdown, and cancels if support drops", async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const guest = await joinGuest(browser, relay.url, link, "Nova", page);
    const guestPage = guest.page;

    // Third device joins the lobby too: 3 devices -> need 2 ready (ceil(3/2)).
    const third = await openGuestContext(browser, relay.url, link, "Pip");
    const thirdPage = third.page;
    await thirdPage.getByTestId("join-button").click();
    await expect(thirdPage.locator('[data-screen="lobby"]')).toBeVisible({
      timeout: PEERS_TIMEOUT,
    });
    await waitForUi(
      page,
      "ui.netRole === 'peer' && ui.peerCount === 3 && ui.lobbyDevices.length === 3",
      null,
      PEERS_TIMEOUT,
    );
    await expect(page.getByTestId("ready-status")).toContainText("0 / 3 ready");
    await expect(page.getByTestId("ready-status")).toContainText("need 2 to start");

    // 1 of 3 presses Start run: checkmark shows, but less than half -> no countdown/start.
    await page.getByTestId("start-run").click();
    await expect.poll(async () => (await getUi(page)).selfReady).toBe(true);
    await expect(page.getByTestId("ready-badge").first()).toBeVisible();
    await waitForUi(
      guestPage,
      "ui.readyCount === 1 && ui.requiredReady === 2 && ui.countdownRemainingMs === null",
      null,
      SYNC_TIMEOUT,
    );
    await expect(guestPage.getByTestId("ready-badge").first()).toBeVisible();
    await expect(guestPage.getByTestId("start-countdown")).toHaveCount(0);
    expect((await getUi(page)).countdownRemainingMs).toBeNull();

    // Second ready reaches the threshold: a 5s countdown starts everywhere.
    await guestPage.getByTestId("start-run").click();
    await waitForUi(
      page,
      "ui.readyCount === 2 && ui.requiredReady === 2 && ui.countdownRemainingMs !== null",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      thirdPage,
      "ui.readyCount === 2 && ui.countdownRemainingMs !== null",
      null,
      SYNC_TIMEOUT,
    );
    await expect(page.getByTestId("start-countdown")).toContainText("Starting in ");
    await expect(thirdPage.getByTestId("start-countdown")).toContainText("Starting in ");
    await expect(page.getByTestId("ready-status")).toContainText("2 / 3 ready");
    await expect(page.getByTestId("ready-badge")).toHaveCount(2);
    const remaining = (await getUi(page)).countdownRemainingMs ?? 0;
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThanOrEqual(5000);

    // Drop below half before 5s: countdown cancels, game does not start.
    await guestPage.getByTestId("start-run").click();
    await waitForUi(
      page,
      "ui.readyCount === 1 && ui.countdownRemainingMs === null",
      null,
      SYNC_TIMEOUT,
    );
    await expect(page.getByTestId("start-countdown")).toHaveCount(0);
    await expect(page.locator('[data-screen="lobby"]')).toBeVisible();

    // Ready up again and let the 5s timer finish -> all three enter the run.
    await guestPage.getByTestId("start-run").click();
    await waitForUi(
      page,
      "ui.readyCount === 2 && ui.countdownRemainingMs !== null",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      page,
      "ui.screen === 'game' && ui.phase === 'field' && state !== null",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      guestPage,
      "ui.screen === 'game' && ui.phase === 'field' && state !== null",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      thirdPage,
      "ui.screen === 'game' && ui.phase === 'field' && state !== null",
      null,
      SYNC_TIMEOUT,
    );

    await third.context.close();
    await guest.context.close();
  });

  test("joining during an ongoing game waits in the lobby (also after refresh) and joins when the game ends", async ({
    page,
    browser,
  }) => {
    const link = await hostCreatesRoom(page, "Aurora");
    const guest = await joinGuest(browser, relay.url, link, "Nova", page);
    const guestPage = guest.page;
    const roomCode = (await page.getByTestId("room-code").innerText()).trim();
    await startRunAndWait(page, guestPage);

    // A new player opens the invite link while the run is active.
    const third = await openGuestContext(browser, relay.url, link, "Pip");
    const thirdPage = third.page;
    await expect(thirdPage.getByTestId("join-code")).toHaveValue(roomCode);
    await thirdPage.getByTestId("join-button").click();
    await expect(thirdPage.locator('[data-screen="lobby"]')).toBeVisible({
      timeout: PEERS_TIMEOUT,
    });
    await expect(thirdPage.getByTestId("game-in-progress")).toBeVisible({
      timeout: PEERS_TIMEOUT,
    });
    await expect(thirdPage.getByTestId("game-in-progress")).toContainText("Game in progress");
    await expect(thirdPage.getByTestId("start-run")).toHaveCount(0);
    await expect(thirdPage.getByTestId("system-modal")).toHaveCount(0);
    await waitForUi(
      thirdPage,
      "ui.netRole === 'peer' && ui.gameInProgress === true && ui.screen === 'lobby'",
      null,
      SYNC_TIMEOUT,
    );
    expect((await getUi(thirdPage)).simRole).toBe("local");
    // Existing players stay in their game, unaffected.
    await waitForUi(
      page,
      "ui.screen === 'game' && state !== null && ui.phase === 'field'",
      null,
      SYNC_TIMEOUT,
    );
    await waitForUi(
      guestPage,
      "ui.screen === 'game' && state !== null && ui.phase === 'field'",
      null,
      SYNC_TIMEOUT,
    );

    // Refreshing the waiting lobby page auto-joins the same room and still shows waiting status.
    await thirdPage.reload();
    await waitForUi(
      thirdPage,
      `ui.screen === 'lobby' && ui.netRole === 'peer' && ui.roomId === ${JSON.stringify(roomCode)} && ui.gameInProgress === true`,
      null,
      SYNC_TIMEOUT,
    );
    await expect(thirdPage.getByTestId("game-in-progress")).toBeVisible();
    await expect(thirdPage.getByTestId("start-run")).toHaveCount(0);

    // End the current run and return everyone to the lobby.
    expect(await page.evaluate(() => window.__ICICLE__.wipe())).toBe(true);
    await waitForUi(
      page,
      "ui.screen === 'game' && ui.phase === 'results' && state !== null",
      null,
      SYNC_TIMEOUT,
    );
    await expect(page.getByTestId("back-to-lobby")).toBeVisible({ timeout: SYNC_TIMEOUT });
    await page.getByTestId("back-to-lobby").click();

    for (const p of [page, guestPage, thirdPage]) {
      await waitForUi(
        p,
        "ui.screen === 'lobby' && ui.gameInProgress === false && ui.peerCount === 3 && ui.lobbyDevices.length === 3",
        null,
        SYNC_TIMEOUT,
      );
      await expect(p.getByTestId("game-in-progress")).toHaveCount(0);
      await expect(p.getByTestId("start-run")).toBeEnabled();
      await expect(p.getByTestId("ready-status")).toContainText("0 / 3 ready");
      await expect(p.getByTestId("ready-status")).toContainText("need 2 to start");
    }

    await third.context.close();
    await guest.context.close();
  });
});
