# Project Icicle Break

A browser game played with friends over peer-to-peer WebRTC, hosted on GitHub Pages.

> **Status:** requirement gathering. Nothing is implemented yet; see
> [`docs/requirements.md`](docs/requirements.md) for what is settled and what is still open.

## Working constraints

- **Repo:** private; GitHub is the source of truth.
- **Hosting:** GitHub Pages, deployed by GitHub Actions on merge to `main`.
- **UI:** Solid 2.0 + TypeScript.
- **Game logic:** runs on the match host. We want a small deterministic,
  rollback-capable simulation in the spirit of PurrNet Cheetah, built in-house
  because match traffic goes over WebRTC data channels with no game server.
- **Networking:** WebRTC peer-to-peer, no always-on game server.
- **Game:** "icicle break" (exact fantasy, genre and rules still to be decided).

## Documents

- [`docs/requirements.md`](docs/requirements.md) — decisions, assumptions and open questions.
