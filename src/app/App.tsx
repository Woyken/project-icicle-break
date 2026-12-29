import { Show, createEffect, onSettled } from "solid-js";
import { screen } from "../state/appState";
import { initAudioBridge, stopMusic } from "../state/audioBridge";
import { initTouchMode } from "../state/inputMode";
import { resumeActiveRoom } from "../state/netState";
import { result, session } from "../state/session";
import GameScreen from "./GameScreen";
import Landing from "./Landing";
import Lobby from "./Lobby";
import MuteToggle from "./MuteToggle";
import NetBanner from "./NetBanner";
import RotateGuard from "./RotateGuard";
import SystemModal from "./SystemModal";

export default function App() {
  // Audio bridge lifecycle: stored mute, state subscription, first-gesture unlock.
  onSettled(() => initAudioBridge());
  // Touch detection: coarse primary pointer, or the first real touch / pen event.
  onSettled(() => initTouchMode());
  // Page reload inside a room: rejoin the same P2P room and resume the run if active.
  onSettled(() => {
    void resumeActiveRoom();
  });

  // Menu screens (landing / lobby) are silent; the session owns music while in game.
  createEffect(
    () => screen(),
    (current) => {
      if (current !== "game") stopMusic();
    },
  );

  const inGame = () => screen() === "game";
  const showPauseButton = () => inGame() && result() === null;

  return (
    <div class="app-root">
      <Show when={screen() === "landing"}>
        <Landing />
      </Show>
      <Show when={screen() === "lobby"}>
        <Lobby />
      </Show>
      <Show when={inGame()}>
        <GameScreen />
      </Show>

      <div class="top-controls">
        <Show when={showPauseButton()}>
          <button
            type="button"
            class="hud-btn pause-btn"
            data-testid="pause-button"
            aria-label="Pause game"
            title="Pause (Esc / P)"
            onClick={(event) => {
              event.currentTarget.blur();
              session.togglePause();
            }}
          >
            <span class="pause-glyph" aria-hidden="true">
              ❚❚
            </span>
          </button>
        </Show>
        <MuteToggle />
      </div>

      <NetBanner />
      <SystemModal />
      <RotateGuard />
    </div>
  );
}
