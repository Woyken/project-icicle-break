import { Show } from "solid-js";
import { confirmSystemModal, systemModal } from "../state/netState";

/**
 * Global blocking notice for online rooms (host left, room full, could not
 * join/create). Rendered at the app root so it also appears over the game and
 * results screens. `system-modal-ok` dismisses it and returns to landing when
 * the room/game still needs cleaning up.
 */
export default function SystemModal() {
  return (
    <Show when={systemModal()}>
      {(modal) => (
        <div
          class={["modal-backdrop", "system-modal-backdrop"]}
          data-testid="system-modal"
          data-kind={modal().kind}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="system-modal-title"
          aria-describedby="system-modal-text"
        >
          <div class="modal-panel pixel-panel">
            <p class="eyebrow">
              <span class="eyebrow-dot" aria-hidden="true" />
              Expedition notice
            </p>
            <h2 class="modal-title" id="system-modal-title">
              {modal().title}
            </h2>
            <p class="modal-sub system-modal-text" id="system-modal-text">
              {modal().message}
            </p>
            <div class="modal-actions">
              <button
                type="button"
                class="btn btn-primary"
                data-testid="system-modal-ok"
                ref={(el) => {
                  queueMicrotask(() => {
                    if (el.isConnected) el.focus({ preventScroll: true });
                  });
                }}
                onClick={(event) => {
                  event.currentTarget.blur();
                  confirmSystemModal();
                }}
              >
                {modal().okLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </Show>
  );
}
