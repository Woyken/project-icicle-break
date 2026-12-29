import { Show } from "solid-js";
import { setScreen } from "../state/appState";
import { touchMode } from "../state/inputMode";
import { paused, session } from "../state/session";

/** Pause / quit system modal. Stepping stops, rendering + music keep going. */
export default function PauseModal() {
  const resume = () => {
    session.setPaused(false);
  };

  const quit = () => {
    session.quit();
    setScreen("lobby");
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
          <p class="modal-sub">The blizzard waits. Stretch your flippers.</p>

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
              Quit to lobby
            </button>
          </div>

          <Show
            when={touchMode()}
            fallback={
              <p class="modal-hint">
                <kbd>Esc</kbd> or <kbd>P</kbd> resumes · quitting ends this run
              </p>
            }
          >
            <p class="modal-hint">Tap Resume to continue · quitting ends this run</p>
          </Show>
        </div>
      </div>
    </Show>
  );
}
