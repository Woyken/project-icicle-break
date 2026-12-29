import { Show } from "solid-js";
import { partyForRun, setScreen } from "../state/appState";
import { playUiSfx } from "../state/audioBridge";
import { formatRunTime } from "../state/format";
import {
  hostBackToLobby,
  hostStartRun,
  lobbyRequested,
  netMode,
  requestLobbyFromGuest,
} from "../state/netState";
import { result, session } from "../state/session";
import Sprite from "./Sprite";

/**
 * Victory / wipe results overlay with stats, Back to lobby and Play again.
 * Local: Play again restarts locally. Host (online room): Play again starts a
 * fresh run for the whole room; Back to lobby returns everyone to the lobby.
 * Guest: Back to lobby asks the host to return to the lobby (no Play again).
 */
export default function ResultsOverlay() {
  const mode = () => netMode();

  const backToLobby = () => {
    playUiSfx("ui_confirm");
    if (mode() === "guest") {
      if (!lobbyRequested()) requestLobbyFromGuest();
      return;
    }
    if (mode() === "host") {
      hostBackToLobby();
      return;
    }
    session.quit();
    setScreen("lobby");
  };

  const playAgain = () => {
    if (mode() === "guest") return;
    playUiSfx("ui_confirm");
    if (mode() === "host") {
      void hostStartRun();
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
              <Show when={mode() !== "guest"}>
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
              </Show>
              <button
                type="button"
                class={["btn", { "btn-primary": mode() === "guest" }]}
                data-testid="back-to-lobby"
                disabled={mode() === "guest" && lobbyRequested()}
                onClick={(event) => {
                  event.currentTarget.blur();
                  backToLobby();
                }}
              >
                Back to lobby
              </button>
            </div>

            <Show when={mode() === "guest" && lobbyRequested()}>
              <p class="results-waiting" data-testid="lobby-waiting" role="status">
                Returning to lobby…
              </p>
            </Show>
            <Show when={mode() === "host"}>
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
