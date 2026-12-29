import { For, Show } from "solid-js";
import { interactKeyLabel, type ControlId } from "../input/mapping";
import { party } from "../state/appState";
import { touchMode } from "../state/inputMode";
import { leaveRoomToLanding, netMode, quitRunToLobby } from "../state/netState";
import { paused, session } from "../state/session";
import { ControlGlyph } from "./ControlVisual";

function pauseHintFor(control: ControlId): string {
  switch (control) {
    case "wasd":
      return "WASD moves";
    case "arrows":
      return "Arrows move";
    case "touch":
      return "Left stick moves P1 · USE interacts";
    default:
      return "Gamepad";
  }
}

/**
 * Pause / quit system modal. Stepping stops, rendering + music keep going.
 *  - local: "Quit to lobby" ends the local run.
 *  - online (peer-to-peer): pause is a local overlay only; "Leave room" returns
 *    you to the title and the rest of the party keeps playing without your
 *    penguins (rejoin via the room link to resume them if the run is active).
 */
export default function PauseModal() {
  const online = () => netMode() === "peer";

  const resume = () => {
    session.setPaused(false);
  };

  const quit = () => {
    if (online()) {
      leaveRoomToLanding();
      return;
    }
    quitRunToLobby();
  };

  const quitLabel = () => (online() ? "Leave room" : "Quit to lobby");

  const desktopHint = () => {
    if (online()) {
      return (
        <>
          <kbd>Esc</kbd> or <kbd>P</kbd> resumes · pausing is just for you; leaving lets the rest of
          the party keep playing
        </>
      );
    }
    return (
      <>
        <kbd>Esc</kbd> or <kbd>P</kbd> resumes · quitting ends this run
      </>
    );
  };

  const touchHint = () => {
    if (online()) {
      return "Tap Resume to continue · pausing is local; leaving keeps the party's run going";
    }
    return "Tap Resume to continue · quitting ends this run";
  };

  return (
    <Show when={paused()}>
      <div
        class="modal-backdrop"
        data-testid="pause-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-title"
      >
        <div class="modal-panel pixel-panel">
          <p class="eyebrow">
            <span class="eyebrow-dot" aria-hidden="true" />
            Expedition on hold
          </p>
          <h2 class="modal-title" id="pause-title">
            Paused
          </h2>
          <p class="modal-sub">
            {online()
              ? "Paused just for you — the storm keeps blowing for the rest of the party."
              : "The blizzard waits. Stretch your flippers."}
          </p>

          <Show
            when={touchMode()}
            fallback={
              <ul class="pause-controls">
                <For each={party}>
                  {(member, index) => (
                    <li class="pause-control-row">
                      <span class="pause-player">
                        <b>P{index() + 1}</b> {member.name.trim() || `Penguin ${index() + 1}`}
                      </span>
                      <span class="pause-player-control">
                        <ControlGlyph control={member.control} />
                        <span>
                          {pauseHintFor(member.control)}
                          <Show when={member.control !== "touch"}>
                            {" · "}
                            <kbd>{interactKeyLabel(member.control)}</kbd> interact
                          </Show>
                        </span>
                      </span>
                    </li>
                  )}
                </For>
                <li class="pause-tip">
                  Walk up to items, chests and frozen teammates, then interact.
                </li>
              </ul>
            }
          >
            <ul class="pause-controls" data-testid="pause-controls-touch">
              <For each={party}>
                {(member, index) => (
                  <li class="pause-control-row">
                    <span class="pause-player">
                      <b>P{index() + 1}</b> {member.name.trim() || `Penguin ${index() + 1}`}
                    </span>
                    <span class="pause-player-control">
                      <ControlGlyph control={member.control} />
                      <span>{pauseHintFor(member.control)}</span>
                    </span>
                  </li>
                )}
              </For>
              <li class="pause-tip">
                Walk up to items, chests and frozen teammates, then press{" "}
                <span class="touch-key">USE</span> (or your seat's interact key).
              </li>
            </ul>
          </Show>

          <div class="modal-actions">
            <button
              type="button"
              class="btn btn-primary"
              data-testid="resume-button"
              ref={(el) => {
                queueMicrotask(() => {
                  if (el.isConnected) el.focus({ preventScroll: true });
                });
              }}
              onClick={(event) => {
                event.currentTarget.blur();
                resume();
              }}
            >
              <span class="btn-glyph" aria-hidden="true">
                ▶
              </span>
              Resume
            </button>
            <button
              type="button"
              class="btn btn-danger"
              data-testid="quit-button"
              onClick={(event) => {
                event.currentTarget.blur();
                quit();
              }}
            >
              {quitLabel()}
            </button>
          </div>

          <Show when={touchMode()} fallback={<p class="modal-hint">{desktopHint()}</p>}>
            <p class="modal-hint">{touchHint()}</p>
          </Show>
        </div>
      </div>
    </Show>
  );
}
