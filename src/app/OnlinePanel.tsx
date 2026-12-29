import { Show, createSignal, onSettled } from "solid-js";
import { commitPlayerName } from "../state/appState";
import { playUiSfx } from "../state/audioBridge";
import { hasJoinCodeInSearch, initialJoinCodeFromSearch, joinCodeError } from "../state/netHelpers";
import { clearJoinError, createRoom, joinRoom, netBusy, netJoinError } from "../state/netState";

const SEARCH = typeof location !== "undefined" ? location.search : "";

/**
 * Landing "Play online" panel: create a room (host) or join with a room code.
 * `?room=<code>` prefills + highlights the Join field (invite links / QR).
 * The local "Play" button above stays the one-click single-device path.
 */
export default function OnlinePanel() {
  const [code, setCode] = createSignal(initialJoinCodeFromSearch(SEARCH));
  const [highlight] = createSignal(hasJoinCodeInSearch(SEARCH));
  let codeInput: HTMLInputElement | undefined;

  onSettled(() => {
    if (highlight() && codeInput) {
      codeInput.focus({ preventScroll: true });
      codeInput.select();
    }
  });

  const busy = () => netBusy() !== "idle";
  const create = () => {
    if (busy()) return;
    commitPlayerName();
    playUiSfx("ui_confirm");
    void createRoom();
  };
  const join = () => {
    if (busy()) return;
    commitPlayerName();
    const valid = joinCodeError(code()) === null;
    playUiSfx(valid ? "ui_confirm" : "ui_move");
    void joinRoom(code());
  };
  const hint = () =>
    netJoinError() ??
    (netBusy() === "creating"
      ? "Opening a room…"
      : netBusy() === "joining"
        ? "Joining room…"
        : null);

  return (
    <section
      class={["net-panel", "pixel-panel", { highlight: highlight() && !netJoinError() }]}
      aria-labelledby="net-title"
      data-testid="online-panel"
    >
      <header class="net-head">
        <h2 id="net-title" class="net-title">
          Play online
        </h2>
        <span class="net-tag">Peer-to-peer · no host · up to 6 penguins</span>
      </header>
      <div class="net-row">
        <button
          type="button"
          class="btn btn-net"
          data-testid="create-room"
          disabled={busy()}
          onClick={create}
        >
          <span class="btn-glyph" aria-hidden="true">
            ✦
          </span>
          Create room
        </button>
        <span class="net-or" aria-hidden="true">
          or
        </span>
        <form
          class="net-join"
          onSubmit={(event) => {
            event.preventDefault();
            join();
          }}
        >
          <label class="sr-only" for="join-code">
            Room code
          </label>
          <input
            id="join-code"
            ref={(el) => {
              codeInput = el;
            }}
            class={["field-input", "join-code", { highlight: highlight() }]}
            data-testid="join-code"
            type="text"
            name="room-code"
            placeholder="Room code"
            maxlength={32}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            aria-invalid={netJoinError() ? "true" : undefined}
            aria-describedby={hint() ? "net-join-status" : undefined}
            disabled={busy()}
            value={code()}
            onInput={(event) => {
              setCode(event.currentTarget.value);
              if (netJoinError()) clearJoinError();
            }}
          />
          <button
            type="submit"
            class="btn btn-net btn-join"
            data-testid="join-button"
            disabled={busy()}
          >
            Join
          </button>
        </form>
      </div>
      <Show when={hint()}>
        <p
          class={["net-hint", { error: !!netJoinError() }]}
          id="net-join-status"
          data-testid="net-join-status"
          role={netJoinError() ? "alert" : "status"}
        >
          {hint()}
        </p>
      </Show>
    </section>
  );
}
