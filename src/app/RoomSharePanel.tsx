import { Show, createSignal, onSettled } from "solid-js";
import { playUiSfx } from "../state/audioBridge";
import type { NetLobbyState } from "../state/netState";

interface RoomSharePanelProps {
  lobby: NetLobbyState;
  statusText: string;
}

/** Copy text with a fallback for browsers without the async clipboard API. */
async function copyText(text: string, fallbackInput?: HTMLInputElement | null): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission denied / insecure context — fall through to the legacy path.
  }
  try {
    if (fallbackInput) {
      fallbackInput.focus({ preventScroll: true });
      fallbackInput.select();
      const ok = typeof document.execCommand === "function" && document.execCommand("copy");
      return ok === true;
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * Online room share card: invite link, Copy, QR code and live room status.
 * Shown for host and guest in the net lobby.
 */
export default function RoomSharePanel(props: RoomSharePanelProps) {
  const [copied, setCopied] = createSignal(false);
  let resetTimer: ReturnType<typeof setTimeout> | null = null;
  let linkInput: HTMLInputElement | undefined;

  onSettled(() => () => {
    if (resetTimer !== null) clearTimeout(resetTimer);
  });

  const copyLink = async () => {
    const ok = await copyText(props.lobby.link, linkInput);
    setCopied(ok);
    playUiSfx(ok ? "ui_confirm" : "ui_move");
    if (resetTimer !== null) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      resetTimer = null;
      setCopied(false);
    }, 1600);
  };

  const isHost = () => props.lobby.role === "host";
  const statusIsError = () => props.lobby.status === "error" || !!props.lobby.error;

  return (
    <section class="pixel-panel room-panel" aria-labelledby="room-title" data-testid="room-panel">
      <header class="panel-head">
        <h2 id="room-title" class="panel-title">
          {isHost() ? "Your room" : "Room"}
        </h2>
        <span class={["chip", "room-role-chip", isHost() ? "host" : "guest"]}>
          {isHost() ? "Hosting" : "Joined"}
        </span>
      </header>

      <p
        class={["net-status", { error: statusIsError() }]}
        data-testid="net-status"
        role="status"
        aria-live="polite"
      >
        <span class="net-status-dot" aria-hidden="true" />
        {props.statusText}
      </p>

      <div class="room-share">
        <div class="room-qr">
          <Show
            when={props.lobby.qrDataUrl}
            fallback={
              <span class="room-qr-loading" data-testid="room-qr-loading" aria-hidden="true">
                QR…
              </span>
            }
          >
            {(src) => (
              <img
                class="room-qr-img"
                data-testid="room-qr"
                src={src()}
                alt={`QR code to join room ${props.lobby.roomId}`}
                width="124"
                height="124"
              />
            )}
          </Show>
        </div>
        <div class="room-share-fields">
          <label class="field-label" for="room-link">
            Invite link
          </label>
          <div class="room-link-row">
            <input
              id="room-link"
              ref={(el) => {
                linkInput = el;
              }}
              class="field-input room-link-input"
              data-testid="room-link"
              type="text"
              readonly
              value={props.lobby.link}
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              type="button"
              class="btn btn-copy"
              data-testid="copy-link"
              onClick={(event) => {
                event.currentTarget.blur();
                void copyLink();
              }}
            >
              {copied() ? "Copied!" : "Copy"}
            </button>
          </div>
          <p class="room-code-line">
            Code <code data-testid="room-code">{props.lobby.roomId}</code> · share the link or QR —
            whoever opens it joins this room.
          </p>
          <Show when={!isHost()}>
            <p class="room-note">
              Only the host can start the run. You can add local penguins here.
            </p>
          </Show>
        </div>
      </div>
    </section>
  );
}
