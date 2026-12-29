import { For, Show, onSettled } from "solid-js";
import {
  addLocalPenguin,
  commitPartyMemberName,
  defaultMemberName,
  MAX_PARTY,
  party,
  removeLocalPenguin,
  renamePartyMember,
  setScreen,
  type PartyMember,
} from "../state/appState";
import { playUiSfx } from "../state/audioBridge";
import { controlHintFor, NAME_MAX_LENGTH, playerTag } from "../state/format";
import { colorHex } from "../state/hudModel";
import { touchMode } from "../state/inputMode";
import { session } from "../state/session";
import AuroraBackdrop from "./AuroraBackdrop";
import Sprite from "./Sprite";

function PartyCard(props: { member: PartyMember; index: number }) {
  const inputId = () => `party-name-${props.index}`;
  const displayName = () => props.member.name.trim() || defaultMemberName(props.index);
  return (
    <li class="party-card" style={{ "--accent": colorHex(props.member.colorIndex) }}>
      <div class="party-portrait" aria-hidden="true">
        <span class="party-portrait-glow" />
        <Sprite path="sprites/penguin/penguin_idle_0.png" fallback="🐧" class="party-penguin" />
        <span class="party-tag">{playerTag(props.index)}</span>
      </div>
      <div class="party-info">
        <label class="field-label party-label" for={inputId()}>
          Penguin {props.index + 1}
        </label>
        <input
          id={inputId()}
          class="field-input party-name"
          data-testid={`party-name-${props.index}`}
          type="text"
          maxlength={NAME_MAX_LENGTH}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          placeholder={defaultMemberName(props.index)}
          value={props.member.name}
          onInput={(event) => renamePartyMember(props.index, event.currentTarget.value)}
          onBlur={() => commitPartyMemberName(props.index)}
        />
        <p class="party-controls">{controlHintFor(props.index, touchMode())}</p>
      </div>
      <Show when={props.index > 0}>
        <button
          type="button"
          class="btn btn-icon btn-remove"
          data-testid={`remove-penguin-${props.index}`}
          aria-label={`Remove ${displayName()} from the party`}
          title="Remove penguin"
          onClick={() => {
            removeLocalPenguin(props.index);
            playUiSfx("ui_move");
          }}
        >
          <span aria-hidden="true">✕</span>
        </button>
      </Show>
    </li>
  );
}

export default function Lobby() {
  const backToTitle = () => {
    playUiSfx("ui_move");
    setScreen("landing");
  };

  const addPenguin = () => {
    if (addLocalPenguin()) playUiSfx("ui_confirm");
    else playUiSfx("ui_move");
  };

  const startRun = () => {
    const players: PartyMember[] = [];
    for (let i = 0; i < party.length; i++) {
      players.push({ name: commitPartyMemberName(i), colorIndex: i });
    }
    playUiSfx("ui_confirm");
    session.startRun(players);
    setScreen("game");
  };

  // Optional: pressing South (A) on an unassigned gamepad adds a local penguin.
  onSettled(() => {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
      return;
    }
    const wasDown = new Map<number, boolean>();
    const timer = window.setInterval(() => {
      let pads: (Gamepad | null)[] = [];
      try {
        pads = navigator.getGamepads() ?? [];
      } catch {
        return;
      }
      for (const pad of pads) {
        if (!pad || pad.connected === false) continue;
        const pressed = Boolean(pad.buttons?.[0]?.pressed || (pad.buttons?.[0]?.value ?? 0) > 0.5);
        const before = wasDown.get(pad.index) ?? false;
        wasDown.set(pad.index, pressed);
        if (pressed && !before && pad.index >= party.length && party.length < MAX_PARTY) {
          addLocalPenguin();
          playUiSfx("ui_confirm");
        }
      }
    }, 120);
    return () => window.clearInterval(timer);
  });

  const addNote = () => {
    if (party.length >= MAX_PARTY) return "Party full — six is the limit!";
    if (party.length === 1) {
      return "Adds P2 on this keyboard: Arrow keys move · Enter interacts. P3+ use gamepads.";
    }
    return "Next penguin joins on gamepad 3, 4… or press A on a free controller in the lobby.";
  };

  return (
    <main class="screen lobby" data-screen="lobby">
      <AuroraBackdrop />
      <div class="lobby-inner">
        <header class="lobby-head">
          <div class="lobby-title-wrap">
            <p class="eyebrow">
              <span class="eyebrow-dot" aria-hidden="true" />
              Base Camp
            </p>
            <h1 class="screen-title">Your expedition party</h1>
          </div>
          <button
            type="button"
            class="btn btn-ghost btn-back"
            data-testid="back-to-landing"
            onClick={backToTitle}
          >
            <span aria-hidden="true">←</span> Title
          </button>
        </header>

        <div class="lobby-grid">
          <section class="pixel-panel party-panel" aria-labelledby="party-title">
            <header class="panel-head">
              <h2 id="party-title" class="panel-title">
                Party
              </h2>
              <span class="chip">
                {party.length} / {MAX_PARTY} penguins
              </span>
            </header>
            <ul class="party-list">
              <For each={party}>
                {(member, index) => <PartyCard member={member} index={index()} />}
              </For>
            </ul>
            <div class="party-add-row">
              <button
                type="button"
                class="btn btn-add"
                data-testid="add-local-penguin"
                aria-describedby="add-penguin-note"
                disabled={party.length >= MAX_PARTY}
                onClick={addPenguin}
              >
                <span class="btn-plus" aria-hidden="true">
                  ＋
                </span>
                Add penguin
              </button>
              <p class="party-add-note" id="add-penguin-note">
                {addNote()}
              </p>
            </div>
          </section>

          <div class="lobby-side">
            <section class="pixel-panel launch-panel" aria-labelledby="launch-title">
              <p class="launch-kicker">
                Next expedition · {party.length === 1 ? "solo penguin" : `${party.length} penguins`}
              </p>
              <h2 id="launch-title" class="launch-title">
                3 snowfields · 3 igloos · 1 Big Frost
              </h2>
              <ul class="run-steps">
                <li>
                  <span class="run-step-num" aria-hidden="true">
                    1
                  </span>
                  <span>
                    Follow the slanting snow and your scarf — walk into the wind to find each igloo,
                    warming up at campfires and shelters on the way.
                  </span>
                </li>
                <li>
                  <span class="run-step-num" aria-hidden="true">
                    2
                  </span>
                  <span>
                    Inside: open the chest, pick 1 of 3 offers, hold the exit mat to move on.
                  </span>
                </li>
                <li>
                  <span class="run-step-num" aria-hidden="true">
                    3
                  </span>
                  <span>After igloo 3, topple Big Frost to finish the run.</span>
                </li>
              </ul>
              <button
                type="button"
                class="btn btn-primary btn-start"
                data-testid="start-run"
                onClick={startRun}
              >
                <span class="btn-glyph" aria-hidden="true">
                  ▶
                </span>
                Start run
              </button>
              <p class="launch-note">
                <kbd>Esc</kbd> or <kbd>P</kbd> pauses mid-run · runs take about 8–12 minutes
              </p>
            </section>

            <section class="pixel-panel controls-panel" aria-labelledby="controls-title">
              <h2 id="controls-title" class="panel-title">
                Controls
              </h2>
              <ul class="controls-list">
                <li>
                  <span class="control-who">P1</span>
                  <span>
                    <kbd>W</kbd>
                    <kbd>A</kbd>
                    <kbd>S</kbd>
                    <kbd>D</kbd> move · <kbd>E</kbd> / <kbd>Space</kbd> interact
                  </span>
                </li>
                <Show when={party.length === 1}>
                  <li data-testid="control-row-solo">
                    <span class="control-who">Solo</span>
                    <span>
                      Arrow keys also move P1 · <kbd>Enter</kbd> interacts
                    </span>
                  </li>
                </Show>
                <li>
                  <span class="control-who">P2</span>
                  <span>
                    Arrow keys move · <kbd>Enter</kbd> interacts
                  </span>
                </li>
                <li>
                  <span class="control-who">P3+</span>
                  <span>
                    Gamepad stick / D-pad moves · <kbd>A</kbd> interacts
                  </span>
                </li>
                <li>
                  <span class="control-who">Touch</span>
                  <span>Left stick + USE button (play in landscape)</span>
                </li>
              </ul>
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
