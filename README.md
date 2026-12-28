# Project Icicle Break

A co-op browser game: up to six penguins search a procedural snowfield for hidden
igloos, huddle by campfires, throw snowballs at heat-stealing creatures, and try
not to freeze — played peer-to-peer over WebRTC, hosted on GitHub Pages.

> **Status:** requirements frozen, first-playable spec awaiting sign-off.
> No game code yet.

## Documents

- [`docs/requirements.md`](docs/requirements.md) — frozen requirements (decisions D1–D29, item catalog, enemy roster).
- [`docs/spec.md`](docs/spec.md) — implementation spec: numbers, rules, protocol, milestones.

## Constraints at a glance

- **Repo:** public; GitHub Pages deployed by Actions on merge to `main`; PR previews.
- **UI:** Solid 2.0 + TypeScript on **Vite+** (`vp`), pnpm, Node 26.
- **Renderer:** PixiJS 8, 2D isometric sprites (art direction: Blue-hour aurora).
- **Simulation:** in-house, pure TypeScript, host-authoritative (v0: no prediction/rollback).
- **Networking:** Trystero 0.27 over WebRTC data channels; no game server; up to 6 players,
  local controllers and mobile touch supported.
- **Prototype:** 3 procedural igloo legs + boss, 18 items in 3 sets, 3 enemy types + boss.
