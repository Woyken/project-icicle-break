import { For, Show } from "solid-js";
import { SET_COLORS } from "../sim/items";
import type { ContextPrompt, ItemCardModel } from "../state/hudModel";
import { hud } from "../state/session";
import Sprite, { itemIconPath } from "./Sprite";

const PROMPT_ICONS: Record<ContextPrompt["kind"], string> = {
  chest: "🎁",
  carry: "🧊",
  drop: "📦",
  thaw: "🔥",
};

function ItemCardView(props: { card: ItemCardModel }) {
  return (
    <section
      class="item-card pixel-panel"
      data-testid="item-card"
      data-set={props.card.set}
      data-item={props.card.itemId}
      data-owner={props.card.ownerIndex}
      aria-live="polite"
      style={{
        "--set-color": SET_COLORS[props.card.set],
        "--owner-color": props.card.ownerColor,
      }}
    >
      <div class="item-icon" aria-hidden="true">
        <Sprite path={itemIconPath(props.card.itemId)} fallback="🎁" class="item-icon-img" />
      </div>
      <div class="item-body">
        <div class="item-head">
          <h3 class="item-name">{props.card.name}</h3>
          <span class="set-chip">{props.card.chip}</span>
        </div>
        <p class="item-effect">{props.card.effect}</p>
        <p class={["item-compare", { swap: !props.card.isNew }]}>
          <span class="compare-tag" aria-hidden="true">
            {props.card.isNew ? "＋" : "⇄"}
          </span>
          <span class="compare-text">{props.card.comparison}</span>
        </p>
        <For each={props.card.setLines}>
          {(line) => (
            <p class={["item-setinfo", `setinfo-${line.kind}`]}>
              <span class="setinfo-icon" aria-hidden="true">
                {line.kind === "complete" ? "★" : "✖"}
              </span>
              <span>
                <strong>{line.title}</strong> {line.text}
              </span>
            </p>
          )}
        </For>
        <p class="item-flavor">“{props.card.flavor}”</p>
      </div>
      <div class="item-side">
        <span class="item-owner">
          <i class="owner-dot" aria-hidden="true" />
          {props.card.ownerName}
        </span>
        <span class="item-pick">
          Pick up <kbd class="keycap">[{props.card.promptKey}]</kbd>
        </span>
      </div>
    </section>
  );
}

function ItemCard() {
  return (
    <For each={hud().itemCard ? [hud().itemCard as ItemCardModel] : []} keyed={(card) => card.key}>
      {(card) => <ItemCardView card={card()} />}
    </For>
  );
}

function PromptPill(props: { prompt: ContextPrompt }) {
  return (
    <div
      class={["prompt-pill", `prompt-${props.prompt.kind}`]}
      data-testid="prompt"
      data-kind={props.prompt.kind}
      role="status"
      aria-live="polite"
      style={{ "--owner-color": props.prompt.ownerColor }}
    >
      <span class="prompt-icon" aria-hidden="true">
        {PROMPT_ICONS[props.prompt.kind]}
      </span>
      <span class="prompt-text">{props.prompt.text}</span>
    </div>
  );
}

function ContextPromptView() {
  return (
    <For
      each={hud().prompt ? [hud().prompt as ContextPrompt] : []}
      keyed={(prompt) => `${prompt.kind}:${prompt.ownerId}:${prompt.text}`}
    >
      {(prompt) => <PromptPill prompt={prompt()} />}
    </For>
  );
}

function ExitBannerView() {
  return (
    <Show when={hud().exitBanner}>
      {(banner) => (
        <div
          class={["exit-banner", `tone-${banner().tone}`]}
          data-testid="exit-banner"
          data-tone={banner().tone}
          role="status"
          aria-live="polite"
        >
          <div class="exit-banner-row">
            <Show when={banner().tone === "reset"}>
              <span class="exit-banner-icon" aria-hidden="true">
                ⚠
              </span>
            </Show>
            <Show when={banner().tone === "leaving"}>
              <span class="exit-banner-icon" aria-hidden="true">
                🚪
              </span>
            </Show>
            <Show when={banner().tone === "intro"}>
              <span class="exit-banner-icon" aria-hidden="true">
                🏠
              </span>
            </Show>
            <span class="exit-banner-title">{banner().title}</span>
          </div>
          <Show when={banner().detail}>
            <span class="exit-banner-detail">{banner().detail}</span>
          </Show>
          <Show when={banner().tone === "leaving" || banner().tone === "reset"}>
            <Show when={banner().progress !== null}>
              <div class="pixel-progress" aria-hidden="true">
                <span style={{ width: `${Math.round((banner().progress ?? 0) * 100)}%` }} />
              </div>
            </Show>
          </Show>
        </div>
      )}
    </Show>
  );
}

function TransitionBannerView() {
  return (
    <Show when={hud().banner}>
      {(banner) => (
        <div
          class={["transition-banner", `tone-${banner().tone}`, { celebrate: banner().celebrate }]}
          data-testid="transition-banner"
          data-tone={banner().tone}
          data-celebrate={banner().celebrate ? "true" : undefined}
          role="status"
          aria-live="polite"
        >
          <Show when={banner().celebrate}>
            <span class="transition-icon" aria-hidden="true">
              🎉
            </span>
          </Show>
          <span class="transition-title">{banner().title}</span>
          <Show when={banner().tone === "roar"}>
            <div class="roar-row">
              <div class="pixel-progress roar-progress" aria-hidden="true">
                <span style={{ width: `${Math.round((banner().progress ?? 0) * 100)}%` }} />
              </div>
              <span class="roar-seconds">{(banner().seconds ?? 0).toFixed(1)}s</span>
            </div>
          </Show>
          <Show when={banner().detail && banner().tone !== "roar"}>
            <span class="transition-detail">{banner().detail}</span>
          </Show>
        </div>
      )}
    </Show>
  );
}

function BossBarView() {
  return (
    <Show when={hud().boss}>
      {(boss) => (
        <section
          class={["boss-bar", "pixel-panel", { roaring: boss().roaring }]}
          data-testid="boss-bar"
          aria-label="Big Frost health"
        >
          <div class="boss-head">
            <span class="boss-name">
              <span class="boss-skull" aria-hidden="true">
                ❄
              </span>{" "}
              Big Frost
            </span>
            <Show when={boss().roaring}>
              <span class="boss-roar-tag">Roar · heat drain ×2</span>
            </Show>
            <span class="boss-hp-num" data-testid="boss-hp">
              {boss().hp} / {boss().maxHp}
            </span>
          </div>
          <div
            class="boss-track"
            role="progressbar"
            aria-label="Big Frost HP"
            aria-valuemin={0}
            aria-valuemax={boss().maxHp}
            aria-valuenow={boss().hp}
          >
            <div class="boss-fill" style={{ width: `${boss().pct}%` }} />
            <i class="boss-marker" style={{ left: "33%" }} aria-hidden="true" />
            <i class="boss-marker" style={{ left: "66%" }} aria-hidden="true" />
          </div>
          <Show when={boss().intro}>
            <p class="boss-intro-line" data-testid="boss-intro-hint">
              Big Frost awakens!
            </p>
          </Show>
        </section>
      )}
    </Show>
  );
}

/**
 * Leg-start wind tutorial: the wind is the compass. A chunky arrow points from
 * the local penguins toward the igloo in screen-projected space, while gust
 * streaks flow the opposite way (the blizzard blows OUT from the igloo).
 * Mounted only while the HUD model says it is visible (field, opening seconds,
 * > 9 tiles from the igloo, not paused) — no residual element once it expires.
 */
function WindTutorialView() {
  return (
    <Show when={hud().windTutorial}>
      {(wind) => {
        const degrees = () => (wind().angleRad * 180) / Math.PI;
        const arrowDeg = () => degrees().toFixed(2);
        const gustDeg = () => (degrees() + 180).toFixed(2);
        return (
          <aside
            class="wind-tutorial"
            data-testid="wind-tutorial"
            data-leg={wind().leg}
            data-angle={arrowDeg()}
            data-angle-rad={wind().angleRad.toFixed(4)}
            data-gust-angle={gustDeg()}
            role="status"
            aria-live="polite"
          >
            <div class="wind-compass" aria-hidden="true">
              <div class="wind-compass-ring" />
              <div class="wind-arrow" style={{ transform: `rotate(${arrowDeg()}deg)` }}>
                <svg viewBox="-16 -16 32 32" width="30" height="30" aria-hidden="true">
                  <path d="M-12 0 H6" stroke="#060a1c" stroke-width="8.5" stroke-linecap="square" />
                  <path d="M-12 0 H6" stroke="#ffe08a" stroke-width="4.5" stroke-linecap="square" />
                  <path
                    d="M3 -9.5 L15.5 0 L3 9.5 Z"
                    fill="#ffb347"
                    stroke="#060a1c"
                    stroke-width="2.6"
                    stroke-linejoin="miter"
                  />
                </svg>
              </div>
            </div>
            <div class="wind-copy">
              <div class="wind-title-row">
                <span class="wind-title">Waddle INTO the wind</span>
                <span
                  class="wind-gusts"
                  aria-hidden="true"
                  data-gust-deg={gustDeg()}
                  style={{ transform: `rotate(${gustDeg()}deg)` }}
                >
                  <i />
                  <i />
                  <i />
                </span>
                <span class="wind-legend">arrow = igloo</span>
              </div>
              <span class="wind-detail">
                The blizzard blows OUT from the igloo — waddle upwind, toward the arrow!
              </span>
            </div>
          </aside>
        );
      }}
    </Show>
  );
}

/** In-game DOM overlay layer: contextual HUD only (no cold bars, no inventory strip). */
export default function Hud() {
  return (
    <div class="hud-layer">
      <WindTutorialView />
      <BossBarView />
      <ExitBannerView />
      <TransitionBannerView />
      <div class="hud-bottom">
        <ItemCard />
        <ContextPromptView />
      </div>
    </div>
  );
}
