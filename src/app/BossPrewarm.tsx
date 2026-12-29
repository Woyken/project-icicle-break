import { Show } from "solid-js";
import { hud } from "../state/session";

/**
 * Hidden warm-up twin of the boss HP bar.
 *
 * Mounted outside `.hud-layer` during the leg-3 collapse and the 1.5 s boss
 * intro (hud().prewarmBoss) so the browser has already resolved the styles,
 * fonts, layout and paint of `.boss-bar` + `.pixel-panel` paragraphs before
 * the real bar mounts on the first boss frame. This removes the ~100 ms
 * first-mount hitch at the Big Frost reveal without touching the live HUD.
 *
 * Deliberately carries NO `data-testid`, NO `role="progressbar"`, NO
 * `<progress>`/`<meter>` and `aria-hidden="true"`: visible-testid sets,
 * progressbar counts and HUD-layer assertions outside the boss phase are
 * unaffected. `.boss-prewarm` is non-interactive and visually hidden.
 */
export default function BossPrewarm() {
  return (
    <Show when={hud().prewarmBoss}>
      <div class="boss-prewarm" aria-hidden="true">
        <section class="boss-bar pixel-panel">
          <div class="boss-head">
            <span class="boss-name">
              <span class="boss-skull">❄</span> Big Frost
            </span>
            <span class="boss-hp-num">600 / 600</span>
          </div>
          <div class="boss-track">
            <div class="boss-fill" style={{ width: "100%" }} />
            <i class="boss-marker" style={{ left: "33%" }} />
            <i class="boss-marker" style={{ left: "66%" }} />
          </div>
          <p class="boss-intro-line">Big Frost awakens!</p>
        </section>
      </div>
    </Show>
  );
}
