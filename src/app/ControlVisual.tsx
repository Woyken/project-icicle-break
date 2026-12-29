import { Show } from "solid-js";
import { controlLabel, parsePadControl, type ControlId } from "../input/mapping";
import { controlHintFor } from "../state/format";

/**
 * Pixel-styled control glyphs (keyboard clusters, gamepad, touch stick) shared
 * by the lobby join tiles, party cards, controls legend and pause modal.
 * Purely presentational — labels/hints live next to the glyph for a11y.
 */

function WasdGlyph() {
  return (
    <span class="ctl-glyph ctl-glyph-keys ctl-glyph-wasd" aria-hidden="true">
      <span class="ctl-cluster">
        <span class="ctl-row">
          <kbd class="ctl-key">W</kbd>
        </span>
        <span class="ctl-row">
          <kbd class="ctl-key">A</kbd>
          <kbd class="ctl-key">S</kbd>
          <kbd class="ctl-key">D</kbd>
        </span>
      </span>
      <span class="ctl-plus">+</span>
      <kbd class="ctl-key ctl-key-use">E</kbd>
    </span>
  );
}

function ArrowsGlyph() {
  return (
    <span class="ctl-glyph ctl-glyph-keys ctl-glyph-arrows" aria-hidden="true">
      <span class="ctl-cluster">
        <span class="ctl-row">
          <kbd class="ctl-key ctl-key-arrow">↑</kbd>
        </span>
        <span class="ctl-row">
          <kbd class="ctl-key ctl-key-arrow">←</kbd>
          <kbd class="ctl-key ctl-key-arrow">↓</kbd>
          <kbd class="ctl-key ctl-key-arrow">→</kbd>
        </span>
      </span>
      <span class="ctl-plus">+</span>
      <kbd class="ctl-key ctl-key-use ctl-key-wide">↵</kbd>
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

function TouchGlyph() {
  return (
    <span class="ctl-glyph ctl-glyph-touch" aria-hidden="true">
      <span class="ctl-stick">
        <span class="ctl-stick-knob" />
      </span>
      <kbd class="ctl-key ctl-key-use ctl-key-touch">USE</kbd>
    </span>
  );
}

/** Icon-only glyph for a control. */
export function ControlGlyph(props: { control: ControlId }) {
  return (
    <Show
      when={props.control === "wasd"}
      fallback={
        <Show
          when={props.control === "arrows"}
          fallback={
            <Show when={props.control === "touch"} fallback={<GamepadGlyph />}>
              <TouchGlyph />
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

/** Short "how to use it" copy next to the badge (the name is already shown above). */
function badgeHint(control: ControlId): string {
  if (parsePadControl(control) !== null) return "Left stick / D-pad · A interacts";
  if (control === "touch") return "Left stick · USE interacts";
  return controlHintFor(control);
}

/** Glyph + control name (+ optional interaction hint) for party cards & legends. */
export function ControlBadge(props: {
  control: ControlId;
  hint?: boolean;
  testId?: string;
  class?: string;
}) {
  return (
    <div
      class={["control-badge", props.class]}
      data-control={props.control}
      data-testid={props.testId}
    >
      <span class="control-badge-glyph">
        <ControlGlyph control={props.control} />
      </span>
      <span class="control-badge-copy">
        <span class="control-badge-name">{controlLabel(props.control)}</span>
        <Show when={props.hint !== false}>
          <span class="control-badge-hint">{badgeHint(props.control)}</span>
        </Show>
      </span>
    </div>
  );
}
