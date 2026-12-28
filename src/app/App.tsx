import { For } from "solid-js";
import ScenePreview from "./ScenePreview";

const REPO_URL = "https://github.com/Woyken/project-icicle-break";
const FAVICON_URL = `${import.meta.env.BASE_URL}favicon.svg`;

const CHIPS = ["Solid 2.0", "PixiJS 8", "Trystero WebRTC", "Vite+", "Phone-friendly"];

const PILLARS = [
  {
    step: "01",
    title: "Chase the calm",
    text: "The storm bites harder the further you stray from the next igloo. Snow, wind and frost are your only compass.",
  },
  {
    step: "02",
    title: "Feed the fire",
    text: "Heat is health. Campfires push the cold back — and the creatures refuse to step inside their glow.",
  },
  {
    step: "03",
    title: "Dress the part",
    text: "Hats, scarves, gloves, coats and boots. Mix two pieces of a set and your penguin bends the cold to its will.",
  },
];

const MILESTONES = [
  {
    id: "M0",
    title: "Scaffold",
    state: "live",
    note: "Vite+ · Solid 2 · PixiJS · CI · Pages · PR previews",
  },
  {
    id: "M1",
    title: "Single-player run",
    state: "next",
    note: "Procedural legs, igloo rooms, boss",
  },
  {
    id: "M2",
    title: "Items & enemies",
    state: "later",
    note: "18 items, 3 sets, 3 foes + boss, audio",
  },
  {
    id: "M3",
    title: "Multiplayer",
    state: "later",
    note: "WebRTC rooms, split view, touch controls",
  },
  { id: "M4", title: "Balance", state: "later", note: "Playtests, performance, polish" },
  { id: "M5", title: "Art pass", state: "later", note: "Blender-rendered sprite sheets" },
];

export default function App() {
  return (
    <div class="page">
      <header class="topbar">
        <a class="brand" href="./" aria-label="Project Icicle Break home">
          <img src={FAVICON_URL} width="28" height="28" alt="" />
          <span class="brand-name">Project Icicle Break</span>
        </a>
        <nav class="topnav" aria-label="Project links">
          <a href={`${REPO_URL}/blob/main/docs/spec.md`}>Spec</a>
          <a href={`${REPO_URL}/blob/main/docs/requirements.md`}>Requirements</a>
          <a href={REPO_URL}>GitHub</a>
        </nav>
      </header>

      <main>
        <section class="hero" aria-labelledby="hero-title">
          <div class="hero-copy">
            <p class="eyebrow">Co-op snowfield survival · 1–6 penguins</p>
            <h1 id="hero-title">
              Project <span class="ice-text">Icicle</span> Break
            </h1>
            <p class="lede">
              Six penguins. One endless blizzard. Find the igloo before the cold finds you.
            </p>
            <p class="body">
              A co-op survivor-like for browsers. Steer your penguin, let the snowballs fly, huddle
              by campfires and dress for the frost — then pile into the igloo before the storm tears
              your shelter apart.
            </p>
            <ul class="chips" aria-label="Technology">
              <For each={CHIPS}>{(chip) => <li>{chip}</li>}</For>
            </ul>
            <p class="notice">
              <span class="notice-dot" aria-hidden="true" />
              <span>
                <strong>M0 · scaffold is live.</strong> The lobby, snowfield and boss arrive in the
                next milestones.
              </span>
            </p>
          </div>

          <div class="stage-card">
            <div class="scene-frame">
              <ScenePreview />
            </div>
            <div class="stage-caption">
              <span>Placeholder scene · Blue-hour aurora</span>
              <span class="mono">PIXIJS 8</span>
            </div>
          </div>
        </section>

        <section class="pillars" aria-label="What the game is about">
          <For each={PILLARS}>
            {(pillar) => (
              <article class="pillar">
                <span class="pillar-step mono">{pillar.step}</span>
                <h2>{pillar.title}</h2>
                <p>{pillar.text}</p>
              </article>
            )}
          </For>
        </section>

        <section class="roadmap" aria-labelledby="roadmap-title">
          <div class="section-head">
            <h2 id="roadmap-title">Road to the first playable</h2>
            <span class="mono section-note">docs/spec.md §12</span>
          </div>
          <ol class="roadmap-list">
            <For each={MILESTONES}>
              {(milestone) => (
                <li class={`milestone milestone-${milestone.state}`}>
                  <span class="milestone-id mono">
                    <span class="milestone-dot" aria-hidden="true" />
                    {milestone.id}
                  </span>
                  <strong>{milestone.title}</strong>
                  <span class="milestone-note">{milestone.note}</span>
                </li>
              )}
            </For>
          </ol>
        </section>
      </main>

      <footer class="footer">
        <p>Built with Vite+ · Solid 2 · PixiJS · deployed on GitHub Pages</p>
        <p class="footer-links">
          <a href={`${REPO_URL}/blob/main/docs/requirements.md`}>Requirements</a>
          <span aria-hidden="true">·</span>
          <a href={`${REPO_URL}/blob/main/docs/spec.md`}>Spec</a>
          <span aria-hidden="true">·</span>
          <a href={`${REPO_URL}/actions`}>Actions</a>
        </p>
      </footer>
    </div>
  );
}
