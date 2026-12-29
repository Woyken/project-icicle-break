import { Show } from "solid-js";
import { touchMode } from "../state/inputMode";
import { leaveRoomToLanding, netMode, quitRunToLobby } from "../state/netState";
import { paused, session } from "../state/session";

/**
 * Pause / quit system modal. Stepping stops, rendering + music keep going.
 *  - local: "Quit to lobby" ends the local run.
 *  - host (online room): "Quit to lobby" returns the whole room to the lobby.
 *  - guest (online room): local overlay only; "Leave room" returns to landing
 *    (the host's run keeps going without this device's penguins).
 */
export default function PauseModal() {
  const role = () => netMode();
  const isGuest = () => role() === "guest";
  const isHost = () => role() === "host";

  const resume = () => {
    session.setPaused(false);
  };

  const quit = () => {
    if (isGuest()) {
      leaveRoomToLanding();
      return;
    }
    quitRunToLobby();
  };

  const quitLabel = () => (isGuest() ? "Leave room" : "Quit to lobby");

  const desktopHint = () => {
    if (isGuest()) {
      return (
        <>
          <kbd>Esc</kbd> or <kbd>P</kbd> resumes · leaving returns you to the title and the host's
          run keeps going
        </>
      );
    }
    if (isHost()) {
      return (
        <>
          <kbd>Esc</kbd> or <kbd>P</kbd> resumes · quitting to the lobby ends the run for everyone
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
    if (isGuest()) return "Tap Resume to continue · leaving keeps the host's run going";
    if (isHost()) return "Tap Resume to continue · quitting to the lobby ends the run for everyone";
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
            {isGuest()
              ? "Paused just for you — the storm keeps blowing for the rest of the party."
              : "The blizzard waits. Stretch your flippers."}
          </p>

          <Show
            when={touchMode()}
            fallback={
              <ul class="pause-controls">
                <li>
                  <kbd>W</kbd>
                  <kbd>A</kbd>
                  <kbd>S</kbd>
                  <kbd>D</kbd> move P1 · <kbd>E</kbd> / <kbd>Space</kbd> interact
                </li>
                <li>
                  P2: Arrow keys move · <kbd>Enter</kbd> interacts · P3+ gamepads
                </li>
                <li>Walk up to items, chests and frozen teammates, then interact.</li>
              </ul>
            }
          >
            <ul class="pause-controls" data-testid="pause-controls-touch">
              <li>
                Left stick moves P1 · tap <span class="touch-key">USE</span> to interact
              </li>
              <li>
                Walk up to items, chests and frozen teammates, then tap{" "}
                <span class="touch-key">USE</span>.
              </li>
              <li>
                P2 keyboard: Arrow keys + <kbd>Enter</kbd> · P3+ gamepads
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
