# Project Icicle Break

A co-op browser game: up to six penguins search a procedural snowfield for hidden
igloos, huddle by campfires, throw snowballs at heat-stealing creatures, and try
not to freeze — played peer-to-peer over WebRTC, hosted on GitHub Pages.

**Live (M0 scaffold):** https://woyken.github.io/project-icicle-break/

Every pull request gets a preview at `https://woyken.github.io/project-icicle-break/pr-preview/pr-<number>/` (also posted as a comment on the PR). Previews are removed automatically when the PR closes.

> **Status:** M0 scaffold is live — landing page with a placeholder PixiJS scene,
> CI, Pages deploy and PR previews. The game itself starts in M1.

## Documents

- [`docs/requirements.md`](docs/requirements.md) — frozen requirements (decisions D1–D29, item catalog, enemy roster).
- [`docs/spec.md`](docs/spec.md) — implementation spec: numbers, rules, protocol, milestones.

## Development

Requires **Node 26** and **pnpm 12** (Vite+ `vp` is installed as a project dev dependency;
`pnpm exec vp …` works everywhere, and a global `vp` picks up the project toolchain).

```sh
pnpm install
pnpm dev              # Vite dev server
pnpm run check        # Vite+: format check, lint, type-check (vp check)
pnpm run test         # unit tests (vp test run)
pnpm run build        # production build to dist/ (vp build)
pnpm run e2e          # Playwright smoke tests against the built preview
```

### Stack

- **Toolchain:** Vite+ (`vite-plus` 1.12: Vite 8 + Rolldown, Vitest 5, Oxlint, Oxfmt)
- **UI:** Solid 2 (`solid-js`, `@solidjs/web`, `@solidjs/vite-plugin`)
- **Renderer:** PixiJS 8 (2D isometric sprites, placeholder scene for now)
- **Simulation:** in-house pure TypeScript, host-authoritative (v0: no prediction/rollback)
- **Networking (M3):** Trystero 0.27 over WebRTC data channels, no game server, up to 6 players,
  local controllers and mobile touch

### Layout

```
src/
  app/        Solid shell (Landing for now; lobby/HUD/results from M1–M3)
  render/     Pixel projection helpers, Pixi placeholder scene
  sim/        Shared simulation constants (pure TS, grows in M1)
  styles/     Design tokens (Blue-hour aurora palette) and app CSS
e2e/          Playwright smoke tests
docs/         Requirements and spec
```

### CI / CD

- `.github/workflows/ci.yml` — on PRs and `main`: `vp check`, `vp test run`, `vp build`, Playwright on Chromium (desktop + mobile-landscape).
- `.github/workflows/pages.yml` — on push to `main`: gates + deploy `dist/` to the root of `gh-pages` (keeps `pr-preview/`).
- `.github/workflows/pr-preview.yml` — same-repo PRs: build and publish to `gh-pages:pr-preview/pr-<N>/`, comment the URL, remove it when the PR closes.

The build uses a relative base (`base: "./"`), so the same output works at the Pages root, under a PR preview subpath, and locally.
