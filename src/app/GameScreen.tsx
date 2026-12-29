import { onSettled } from "solid-js";
import { session } from "../state/session";
import BossPrewarm from "./BossPrewarm";
import Hud from "./Hud";
import PauseModal from "./PauseModal";
import ResultsOverlay from "./ResultsOverlay";
import TouchControls from "./TouchControls";

/**
 * Full-viewport game screen: `game-canvas` hosts the PixiJS canvas, everything
 * else is a DOM overlay (pointer-events: none except interactive controls).
 */
export default function GameScreen() {
  let host: HTMLDivElement | undefined;

  onSettled(() => {
    if (!host) return;
    session.attach(host);
    return () => session.detach();
  });

  return (
    <div class="game-root" data-screen="game">
      <div
        class="game-canvas"
        data-testid="game-canvas"
        ref={(el) => {
          host = el;
        }}
      />
      <div class="game-overlays">
        <Hud />
        {/* Hidden off-HUD warm-up twin of the boss HP bar (leg-3 collapse + boss intro). */}
        <BossPrewarm />
        <TouchControls />
        <PauseModal />
        <ResultsOverlay />
      </div>
    </div>
  );
}
