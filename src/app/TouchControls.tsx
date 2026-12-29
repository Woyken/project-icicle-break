import { Show, createSignal, onSettled } from "solid-js";
import { touchMode } from "../state/inputMode";
import { paused, result, session } from "../state/session";

/** Virtual stick for P1: drag anywhere in the bottom-left zone (own pointer capture, multi-touch safe). */
function TouchStick() {
  let zone: HTMLDivElement | undefined;
  const [knob, setKnob] = createSignal({ x: 0, y: 0 });
  let activePointer: number | null = null;
  let centerX = 0;
  let centerY = 0;
  let radius = 44;

  const applyPointer = (clientX: number, clientY: number) => {
    let dx = clientX - centerX;
    let dy = clientY - centerY;
    const length = Math.hypot(dx, dy);
    if (length > radius && length > 0) {
      dx = (dx / length) * radius;
      dy = (dy / length) * radius;
    }
    const nx = dx / radius;
    const ny = dy / radius;
    setKnob({ x: dx, y: dy });
    if (Math.hypot(nx, ny) < 0.16) session.setTouchAxis(0, 0);
    else session.setTouchAxis(nx, ny);
  };

  const start = (event: PointerEvent) => {
    if (!zone || activePointer !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    activePointer = event.pointerId;
    const rect = zone.getBoundingClientRect();
    centerX = rect.left + rect.width / 2;
    centerY = rect.top + rect.height / 2;
    radius = Math.max(30, rect.width / 2 - 20);
    try {
      zone.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture unsupported — dragging inside the zone still works
    }
    applyPointer(event.clientX, event.clientY);
  };

  const move = (event: PointerEvent) => {
    if (activePointer === null || event.pointerId !== activePointer) return;
    event.preventDefault();
    applyPointer(event.clientX, event.clientY);
  };

  const release = (event: PointerEvent) => {
    if (activePointer === null || event.pointerId !== activePointer) return;
    activePointer = null;
    setKnob({ x: 0, y: 0 });
    session.setTouchAxis(0, 0);
  };

  return (
    <div
      class="touch-stick"
      data-testid="touch-stick"
      ref={(el) => {
        zone = el;
      }}
      role="group"
      aria-label="Movement stick"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onPointerLeave={release}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div class="touch-stick-base" aria-hidden="true">
        <span class="stick-arrow stick-up">▲</span>
        <span class="stick-arrow stick-down">▼</span>
        <span class="stick-arrow stick-left">◀</span>
        <span class="stick-arrow stick-right">▶</span>
        <div
          class="touch-stick-knob"
          style={{ transform: `translate(${knob().x}px, ${knob().y}px)` }}
        />
      </div>
    </div>
  );
}

/**
 * Chunky hand button for interact (pick up / open chest / carry / drop).
 * Each pointerdown is latched in the input manager as a one-shot pulse, so even
 * a tap shorter than one 30 Hz tick fires exactly once; holding keeps working.
 * It tracks its own pointer id, so it can be held at the same time as the stick.
 */
function TouchInteract() {
  const [pressed, setPressed] = createSignal(false);
  let activePointer: number | null = null;

  const press = (event: PointerEvent) => {
    if (activePointer !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    activePointer = event.pointerId;
    setPressed(true);
    // Latch the press BEFORE pointer capture: if a browser fires pointerleave
    // synchronously while capturing, release() must be able to see and clear
    // the held state (the queued one-shot pulse still survives for one tick).
    session.setTouchInteract(true);
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
  };

  const release = (event: PointerEvent) => {
    if (activePointer === null || event.pointerId !== activePointer) return;
    activePointer = null;
    setPressed(false);
    session.setTouchInteract(false);
  };

  return (
    <button
      type="button"
      class={["touch-use", { pressed: pressed() }]}
      data-testid="touch-interact"
      aria-label="Use"
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onPointerLeave={release}
      onContextMenu={(event) => event.preventDefault()}
    >
      <span class="touch-use-icon" aria-hidden="true">
        ✋
      </span>
      <span class="touch-use-label">Use</span>
    </button>
  );
}

/**
 * Touch controls (P1 only): shown on touch-first sessions (coarse primary
 * pointer, or after the first real touch/pen input) while playing.
 */
export default function TouchControls() {
  onSettled(() => () => {
    session.setTouchAxis(0, 0);
    session.setTouchInteract(false);
  });

  const visible = () => touchMode() && !paused() && result() === null && session.state !== null;

  return (
    <Show when={visible()}>
      <div class="touch-controls" data-testid="touch-controls">
        <TouchStick />
        <TouchInteract />
      </div>
    </Show>
  );
}
