import { audioUi, toggleMute } from "../state/audioBridge";

function SpeakerIcon(props: { off: boolean }) {
  return (
    <svg class="speaker-svg" viewBox="0 0 16 14" width="16" height="14" aria-hidden="true">
      <path d="M1 5h3l4-3v10l-4-3H1z" fill="currentColor" />
      {props.off ? (
        <path
          d="M10 4.5l4 5M14 4.5l-4 5"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="square"
        />
      ) : (
        <>
          <path
            d="M10.5 4.5c1.2 1.2 1.2 3.8 0 5"
            stroke="currentColor"
            stroke-width="1.6"
            fill="none"
          />
          <path
            d="M12.5 2.8c2.2 2.2 2.2 6.2 0 8.4"
            stroke="currentColor"
            stroke-width="1.6"
            fill="none"
          />
        </>
      )}
    </svg>
  );
}

/** Fixed top-right mute toggle, persisted in localStorage and subscribed to audio state. */
export default function MuteToggle() {
  const label = () => (audioUi().muted ? "Unmute audio" : "Mute audio");
  return (
    <button
      type="button"
      class={["mute-toggle", { muted: audioUi().muted }]}
      data-testid="mute-toggle"
      aria-pressed={audioUi().muted ? "true" : "false"}
      aria-label={label()}
      title={`${label()} — saved for next time`}
      onClick={(event) => {
        event.currentTarget.blur();
        toggleMute();
      }}
    >
      <SpeakerIcon off={audioUi().muted} />
      <span class="mute-label">{audioUi().muted ? "Muted" : "Sound"}</span>
    </button>
  );
}
