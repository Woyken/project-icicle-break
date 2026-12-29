import { Show } from "solid-js";
import { partyForRun, setScreen } from "../state/appState";
import { playUiSfx } from "../state/audioBridge";
import { formatRunTime } from "../state/format";
import { netMode, returnToLobby, startOnlineRun } from "../state/netState";
import { result, session } from "../state/session";
import Sprite from "./Sprite";

/**
 * Victory / wipe results overlay with stats, Back to lobby and Play again.
 * Local: Play again restarts locally. Online (peer-to-peer): any peer can start
 * a fresh run for the room or bring everyone back to the lobby.
 */
export default function ResultsOverlay() {
  const online = () => netMode() === "peer";

  const backToLobby = () => {
    playUiSfx("ui_confirm");
    if (online()) {
      returnToLobby();
      return;
    }
    session.quit();
    setScreen("lobby");
  };

  const playAgain = () => {
    playUiSfx("ui_confirm");
    if (online()) {
      void startOnlineRun();
      return;
    }
    session.startRun(partyForRun());
  };

  return (
    <Show when={result()}>
      {(res) => (
        <div
          class="results-backdrop"
          data-testid="results"
          role="dialog"
          aria-modal="true"
          aria-labelledby="results-title"
        >
          <div class={["results-panel", "pixel-panel", res().victory ? "is-victory" : "is-wipe"]}>
            <div class="results-art" aria-hidden="true">
              <span class="results-glow" />
              <Sprite
                path={`sprites/penguin/penguin_${res().victory ? "idle_0" : "downed"}.png`}
                fallback={res().victory ? "🐧" : "🧊"}
                class="results-penguin"
              />
              <Show when={res().victory}>
                <span class="results-crown">👑</span>
              </Show>
              <Show when={!res().victory}>
                <span class="results-snowcap">❄</span>
              </Show>
            </div>

            <p class="results-kicker">
              {res().victory ? "The storm breaks. Big Frost tumbles." : "The cold wins this time."}
            </p>
            <h2 class="results-title" id="results-title" data-testid="results-title">
              {res().victory ? "Victory!" : "Wiped"}
            </h2>
            <p class="results-sub">
              {res().victory
                ? "Three igloos, one very grumpy yeti — and one very cosy crew."
                : "Warm up by the fire and try again — the igloos aren't going anywhere."}
            </p>

            <dl class="results-stats">
              <div class="result-stat">
                <dt>Run time</dt>
                <dd data-testid="result-time">{formatRunTime(res().runTime)}</dd>
              </div>
              <div class="result-stat">
                <dt>Igloos reached</dt>
                <dd data-testid="result-igloos">{res().igloosReached}/3</dd>
              </div>
              <div class="result-stat">
                <dt>Kills</dt>
                <dd data-testid="result-kills">{res().kills}</dd>
              </div>
            </dl>

            <div class="results-actions">
              <button
                type="button"
                class="btn btn-primary"
                data-testid="play-again"
                onClick={(event) => {
                  event.currentTarget.blur();
                  playAgain();
                }}
              >
                <span class="btn-glyph" aria-hidden="true">
                  ↻
                </span>
                Play again
              </button>
              <button
                type="button"
                class="btn"
                data-testid="back-to-lobby"
                onClick={(event) => {
                  event.currentTarget.blur();
                  backToLobby();
                }}
              >
                Back to lobby
              </button>
            </div>

            <Show when={online()}>
              <p class="results-net-note">
                Play again starts a new online run for everyone in the room.
              </p>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}
