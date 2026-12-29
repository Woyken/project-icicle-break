import { defineConfig, devices } from "@playwright/test";

const HOST = "127.0.0.1";
const PORT = Number(process.env.E2E_PORT ?? 4173);

// Headless Chromium falls back to SwiftShader (software WebGL, ~8 fps at 1280x720),
// which makes every CDP round-trip slow when several game pages render at once.
// On a local Windows machine with a real GPU, ANGLE/D3D11 restores hardware rendering;
// CI (Linux, no GPU) and other platforms keep Chromium's default SwiftShader fallback.
const localGpuArgs =
  process.platform === "win32" && !process.env.CI && process.env.E2E_NO_GPU !== "1"
    ? ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
    : [];

export default defineConfig({
  testDir: "./e2e",
  // GitHub Actions' software-rendered runners are much slower than a local machine, so
  // CI gets generous per-test / per-expect headroom (the tests themselves are deterministic;
  // this only absorbs slow CDP round-trips and frame times). Locally we stay strict.
  timeout: process.env.CI ? 90_000 : 45_000,
  expect: { timeout: process.env.CI ? 15_000 : 10_000 },
  // The Pixi/WebGL game page is render-heavy. CI runners have no GPU (SwiftShader), so
  // run E2E serially there (memory + fairness); locally a few workers in parallel is plenty.
  workers: process.env.CI ? 1 : 4,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://${HOST}:${PORT}/`,
    trace: "retain-on-failure",
    launchOptions: { args: localGpuArgs },
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], launchOptions: { args: localGpuArgs } },
    },
    {
      name: "mobile-landscape",
      use: {
        browserName: "chromium",
        viewport: { width: 844, height: 390 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
        launchOptions: { args: localGpuArgs },
      },
    },
  ],
  webServer: {
    command: `pnpm exec vp preview --host ${HOST} --port ${PORT} --strictPort`,
    url: `http://${HOST}:${PORT}/`,
    // CI always starts its own preview after the build step. `E2E_REUSE_SERVER=1` is a
    // local-only escape hatch so a CI-mode test run (CI=true) can still reuse an already
    // running dev preview server on the same port.
    reuseExistingServer: process.env.E2E_REUSE_SERVER === "1" || !process.env.CI,
    timeout: 120_000,
  },
});
