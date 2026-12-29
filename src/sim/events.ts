import type { RunState, SimEvent, SimEventType } from "./types";

/** Appends a one-shot simulation event with a monotonically increasing id. */
export function emitEvent(
  state: RunState,
  events: SimEvent[],
  type: SimEventType,
  x: number,
  y: number,
  a?: number,
  b?: number,
): SimEvent {
  const event: SimEvent = { id: state.nextEventId++, type, x, y };
  if (a !== undefined) event.a = a;
  if (b !== undefined) event.b = b;
  events.push(event);
  return event;
}
