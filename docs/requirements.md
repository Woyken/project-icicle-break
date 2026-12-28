# Project Icicle Break — Requirements

Status: **DRAFT — requirement gathering (round 1)**
Last updated: 2026-12-28

This document is the single place where agreed requirements live. Anything not
listed under "Settled decisions" is still open.

---

## 1. Settled decisions

| # | Decision | Notes |
|---|----------|-------|
| D1 | The project is a **browser game**. | Working title: Project Icicle Break. |
| D2 | The GitHub repo is **private**. | `Woyken/project-icicle-break`. |
| D3 | Shipping is **GitHub Pages**, deployed by **GitHub Actions on merge to `main`**. | Manual dispatch may be added later. |
| D4 | UI is built with **Solid 2.0** (stable since Aug 2026). | Language: TypeScript. |
| D5 | **No game server.** Multiplayer traffic is **WebRTC peer-to-peer**. | Signaling method TBD (see Q6). |
| D6 | One peer is the **match host** and runs the authoritative game logic. | Guests connect to the host. |
| D7 | The simulation is **Cheetah-like** (deterministic, fixed-tick, rollback-capable) but **written in-house**, not PurrNet Cheetah itself. | Scope of rollback vs. simpler host-authoritative sync TBD (see Q8). |

## 2. Working assumptions (to confirm)

- A1. TypeScript everywhere; Vite as bundler/dev server; static build output to Pages.
- A2. GitHub Pages project URL will be `https://woyken.github.io/project-icicle-break/`, so asset/base paths must be configurable.
- A3. Desktop browsers first (Chromium/Firefox/Safari).
- A4. No user accounts. Players are identified by a display name they type.
- A5. No persistent backend, database, or analytics in the prototype.
- A6. Package manager: npm (only because it ships with Node; pnpm is fine too).

## 3. Open questions

### Round 1 — product & scope

- **Q1. Game concept.** What is Project Icicle Break in one or two sentences? Genre, what the player does second-to-second, and how you win/lose. (e.g. players chip away a shared ice structure? avoid falling icicles? platformer with breakable ice?)
- **Q2. Player count & session.** How many players per match (1v1? 2–4? 2–8?), is it real-time action or turn-based, and how long is a round?
- **Q3. Prototype definition of done.** What is the smallest demo that would make you say "the prototype works"? Proposed: *two browsers on different machines join a match, play one complete round to a winner, and it is live on Pages after merging a PR.*
- **Q4. Out of scope for the prototype.** Pick what we explicitly do NOT build now: matchmaking, accounts, ranked/ELO, chat, voice, spectating, reconnects, host migration, mobile/touch, bots, sound, custom art.

### Round 1 — networking & logic

- **Q5. "No server" vs. signaling.** WebRTC cannot connect two peers without first exchanging an SDP offer/answer and ICE candidates. There are no free, reliable, truly serverless options. Which do you want?
  - (a) **Manual copy/paste** invite code: host pastes an offer blob, guest pastes back an answer blob. Zero infrastructure, clunky UX, ~2 round trips.
  - (b) **Free signaling channel** (e.g. a public WebSocket relay / Firebase free tier / a tiny Worker). Not a game server, just a handshake introducer.
  - (c) **Local-network only** for the prototype (same Wi-Fi, mDNS/host candidates).
  - Also: may we rely on **public STUN** servers for NAT traversal? With **no TURN**, some networks (symmetric NAT, strict corporate/mobile) will fail to connect. Is "works for most home networks" acceptable for the prototype?
- **Q6. Join flow.** How does a friend get into a match? Room code, share link with a room id, or paste an invite blob?
- **Q7. Host meaning & host leaving.** Is "host" simply the peer who created the room? If the host closes the tab, does the match end, or do we need host migration? (Recommendation: match ends in v0; host migration later if at all.)
- **Q8. Rollback or simpler sync?** "Cheetah-like" can mean:
  - (a) **Full deterministic rollback**: every peer runs the same simulation; peers exchange inputs; local input applies instantly; mispredictions are rolled back and replayed. Most responsive, most complex; needs a strictly deterministic sim and careful state.
  - (b) **Host-authoritative lockstep / input broadcast**: host runs the sim and broadcasts snapshots; guests render snapshots and send inputs. Much simpler; remote players feel input latency (RTT).
  - (c) **Hybrid**: host-authoritative, guests get only local prediction (e.g. own avatar) without full rollback.
  Which one fits the game's feel? (If it is turn-based or slow, (b) is plenty.)
- **Q9. Topology & max players.** Full mesh (every peer connects to every other) or star (every guest connects to host only)? Star is far simpler over WebRTC; mesh matters if rollout/broadcast is needed. What max player count should the architecture support?

### Round 1 — stack & delivery

- **Q10. Rendering.** Solid 2.0 for the UI shell (menus, lobby, HUD), but how is the game rendered? DOM/CSS, 2D Canvas, or WebGL (Three.js/PixiJS)? This decides whether we add a renderer dependency.
- **Q11. GitHub Pages on a private repo.** On GitHub Free, a Pages site from a private repo is **publicly reachable** at its `github.io` URL even though the repo is private. Is a public game page with private source acceptable? Custom domain, or `woyken.github.io/project-icicle-break`?
- **Q12. CI gates.** Should merging to `main` require green typecheck + lint + unit tests + build? PR preview deployments are not natively supported on Pages — skip previews for now or add an external preview service?
- **Q13. Toolchain.** Confirm Vite + TypeScript + Vitest. Package manager: npm or pnpm? Any Node LTS version pin you want?

## 4. Non-goals (provisional)

- No game server, database, or user accounts.
- No native/mobile apps.
