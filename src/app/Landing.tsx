import { For } from "solid-js";
import { commitPlayerName, playerName, setScreen, updatePlayerName } from "../state/appState";
import { audioUi, playUiSfx } from "../state/audioBridge";
import { NAME_MAX_LENGTH } from "../state/format";
import { touchMode } from "../state/inputMode";
import AuroraBackdrop from "./AuroraBackdrop";
import OnlinePanel from "./OnlinePanel";
import Sprite from "./Sprite";

interface HowStep {
  icon: string;
  tone: "teal" | "fire" | "violet" | "pink" | "ice";
  title: string;
  /** Copy can adapt to touch vs keyboard/mouse sessions. */
  text: (touch: boolean) => string;
}

const HOW_TO: readonly HowStep[] = [
  {
    icon: "🕹️",
    tone: "teal",
    title: "Steer",
    text: (touch) =>
      touch
        ? "Left stick to move. Snowballs auto-aim and auto-throw."
        : "WASD or arrow keys. Snowballs auto-aim and auto-throw.",
  },
  {
    icon: "🔥",
    tone: "fire",
    title: "Stay warm",
    text: () => "Campfires and shelters restore heat. The storm drains it.",
  },
  {
    icon: "🏠",
    tone: "violet",
    title: "Reach the igloo",
    text: () =>
      "The blizzard blows out from the hidden igloo — walk into the wind to its glowing door. Follow the slanting snow and your scarf.",
  },
  {
    icon: "🎁",
    tone: "pink",
    title: "Pick 1 of 3",
    text: () => "Choose an offer inside, then step onto the exit mat to leave.",
  },
  {
    icon: "🧊",
    tone: "ice",
    title: "Beat Big Frost",
    text: () => "Cross three snowfields and topple the boss to win.",
  },
];

/** Pixel night-scene diorama built from the real game sprites (with emoji fallbacks). */
function Diorama() {
  return (
    <div class="diorama" aria-hidden="true">
      <div class="diorama-sky" />
      <div class="diorama-aurora" />
      <Sprite
        path="sprites/world/pine_1.png"
        fallback="🌲"
        class="dio-sprite dio-pine dio-pine-back"
      />
      <Sprite
        path="sprites/world/pine_0.png"
        fallback="🌲"
        class="dio-sprite dio-pine dio-pine-left"
      />
      <Sprite
        path="sprites/world/pine_2.png"
        fallback="🌲"
        class="dio-sprite dio-pine dio-pine-right"
      />
      <div class="diorama-hill diorama-hill-back" />
      <Sprite path="sprites/world/igloo.png" fallback="🛖" class="dio-sprite dio-igloo" />
      <Sprite path="sprites/world/fire_0.png" fallback="🔥" class="dio-sprite dio-fire" />
      <Sprite
        path="sprites/penguin/penguin_idle_0.png"
        fallback="🐧"
        class="dio-sprite dio-penguin dio-penguin-violet"
      />
      <Sprite
        path="sprites/penguin/penguin_idle_1.png"
        fallback="🐧"
        class="dio-sprite dio-penguin dio-penguin-teal"
      />
      <Sprite
        path="sprites/penguin/penguin_idle_0.png"
        fallback="🐧"
        class="dio-sprite dio-penguin dio-penguin-pink"
      />
      <div class="diorama-hill diorama-hill-front" />
      <div class="diorama-caption">
        <span class="diorama-chip">Blue-hour aurora</span>
        <span class="diorama-chip">Leg 1 · Snowfield</span>
      </div>
    </div>
  );
}

function HowToPlay() {
  return (
    <section class="how-card pixel-panel" aria-labelledby="how-title">
      <header class="how-head">
        <h2 id="how-title" class="how-title">
          How to play
        </h2>
        <span class="how-tag">60-second briefing</span>
      </header>
      <ol class="how-list">
        <For each={HOW_TO}>
          {(step) => (
            <li class="how-step">
              <span class={`how-icon tone-${step.tone}`} aria-hidden="true">
                {step.icon}
              </span>
              <span class="how-copy">
                <strong>{step.title}</strong>
                <span>{step.text(touchMode())}</span>
              </span>
            </li>
          )}
        </For>
      </ol>
    </section>
  );
}

export default function Landing() {
  const play = () => {
    commitPlayerName();
    playUiSfx("ui_confirm");
    setScreen("lobby");
  };

  return (
    <main class="screen landing" data-screen="landing">
      <AuroraBackdrop />
      <div class="landing-inner">
        <section class="landing-hero" aria-labelledby="game-title">
          <p class="eyebrow">
            <span class="eyebrow-dot" aria-hidden="true" />
            Co-op snowfield survival · 1–6 penguins
          </p>
          <h1 class="title" id="game-title">
            <span class="title-top">Project</span>{" "}
            <span class="title-main">
              <span class="title-icicle">Icicle</span> <span class="title-break">Break</span>
            </span>
          </h1>
          <p class="tagline">
            Six penguins. One endless blizzard.
            <br />
            Find the igloo before the cold finds you.
          </p>

          <form
            class="play-form"
            onSubmit={(event) => {
              event.preventDefault();
              play();
            }}
          >
            <label class="field-label" for="player-name">
              Name your penguin
            </label>
            <div class="play-row">
              <input
                id="player-name"
                class="field-input name-input"
                data-testid="name-input"
                type="text"
                name="name"
                maxlength={NAME_MAX_LENGTH}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                placeholder="Pip"
                value={playerName()}
                onInput={(event) => updatePlayerName(event.currentTarget.value)}
                onBlur={() => commitPlayerName()}
              />
              <button type="submit" class="btn btn-primary btn-play" data-testid="play-button">
                <span class="btn-glyph" aria-hidden="true">
                  ▶
                </span>
                <span>Play</span>
              </button>
            </div>
          </form>

          <p class="audio-hint" role="note">
            <span class={["audio-hint-dot", { on: audioUi().unlocked }]} aria-hidden="true" />
            {audioUi().unlocked
              ? "Sound on — cozy up the volume"
              : touchMode()
                ? "Tap anywhere for sound"
                : "Click anywhere for sound"}
          </p>
        </section>

        <section class="landing-side" aria-label="Preview and how to play">
          <Diorama />
          <HowToPlay />
        </section>

        <OnlinePanel />
      </div>

      <footer class="landing-foot">
        <p class="m3-note">
          <span class="m3-tag">Online co-op · peer-to-peer</span>
          Create a room and share the link or QR — everyone connects as an equal peer, up to 6
          penguins across devices, or play locally with up to six penguins on one device.
        </p>
        <p class="build-note">Blue-hour aurora · M3 preview</p>
      </footer>
    </main>
  );
}
