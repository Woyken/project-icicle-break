import { Show } from "solid-js";
import type { ControlId } from "../input/mapping";

/**
 * Pixel-styled control glyphs (keyboard clusters, gamepad, touch stick) used
 * by the lobby Join slot, joined-penguin card corner icons and the pause modal.
 * Purely presentational — accessible labels live on the interactive elements.
 */

function WasdGlyph() {
  return (
    <span class="ctl-glyph ctl-glyph-keys ctl-glyph-wasd" aria-hidden="true">
      <span class="ctl-cluster">
        <span class="ctl-row">
          <kbd class="ctl-key ctl-key-ghost">·</kbd>
          <kbd class="ctl-key">W</kbd>
          <kbd class="ctl-key ctl-key-use">E</kbd>
        </span>
        <span class="ctl-row">
          <kbd class="ctl-key">A</kbd>
          <kbd class="ctl-key">S</kbd>
          <kbd class="ctl-key">D</kbd>
        </span>
      </span>
    </span>
  );
}

function ArrowsGlyph() {
  return (
    <span class="ctl-glyph ctl-glyph-keys ctl-glyph-arrows" aria-hidden="true">
      <span class="ctl-cluster">
        <span class="ctl-row">
          <kbd class="ctl-key ctl-key-ghost">·</kbd>
          <kbd class="ctl-key ctl-key-arrow">↑</kbd>
          <kbd class="ctl-key ctl-key-use ctl-key-wide">↵</kbd>
        </span>
        <span class="ctl-row">
          <kbd class="ctl-key ctl-key-arrow">←</kbd>
          <kbd class="ctl-key ctl-key-arrow">↓</kbd>
          <kbd class="ctl-key ctl-key-arrow">→</kbd>
        </span>
      </span>
    </span>
  );
}

function GamepadGlyph() {
  return (
    <span class="ctl-glyph ctl-glyph-pad" aria-hidden="true">
      <svg class="ctl-pad-svg" viewBox="0 0 52 32">
        <path
          d="M14 5 H38 C44 5 47.5 9 49 15 L50.5 22 C51.4 26.4 46.8 28.6 43.8 25.4 L38 19 H14 L8.2 25.4 C5.2 28.6 0.6 26.4 1.5 22 L3 15 C4.5 9 8 5 14 5 Z"
          fill="var(--pad-body, #2a3c8a)"
          stroke="var(--ink, #060a1c)"
          stroke-width="3"
          stroke-linejoin="round"
        />
        <rect x="9.5" y="13.3" width="13" height="3.4" rx="1" fill="#eaf3ff" />
        <rect x="14.3" y="8.8" width="3.4" height="12.4" rx="1" fill="#eaf3ff" />
        <circle cx="37" cy="10.2" r="2.4" fill="#ffd65c" />
        <circle cx="31.2" cy="15" r="2.4" fill="#7fd8ff" />
        <circle cx="42.8" cy="15" r="2.4" fill="#ff8a8a" />
        <circle
          cx="37"
          cy="19.8"
          r="3.6"
          fill="var(--aurora-teal, #4be0c0)"
          stroke="var(--ink, #060a1c)"
          stroke-width="1.5"
        />
        <text
          x="37"
          y="21.7"
          text-anchor="middle"
          font-size="5"
          font-weight="900"
          font-family="ui-monospace, monospace"
          fill="#04211d"
        >
          A
        </text>
      </svg>
    </span>
  );
}

function TouchGlyph(props: { corner?: boolean }) {
  return (
    <span class="ctl-glyph ctl-glyph-touch" aria-hidden="true">
      <span class="ctl-stick">
        <span class="ctl-stick-knob" />
      </span>
      <Show when={!props.corner}>
        <kbd class="ctl-key ctl-key-use ctl-key-touch">USE</kbd>
      </Show>
    </span>
  );
}

/** Icon-only glyph for a control. Corner mode shows just the touch stick. */
export function ControlGlyph(props: { control: ControlId; mode?: "full" | "corner" }) {
  return (
    <Show
      when={props.control === "wasd"}
      fallback={
        <Show
          when={props.control === "arrows"}
          fallback={
            <Show when={props.control === "touch"} fallback={<GamepadGlyph />}>
              <TouchGlyph corner={props.mode === "corner"} />
            </Show>
          }
        >
          <ArrowsGlyph />
        </Show>
      }
    >
      <WasdGlyph />
    </Show>
  );
}
