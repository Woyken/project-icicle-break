/** Core simulation and networking constants shared by host and guests (docs/spec.md §5.1, §6). */

export const TICK_HZ = 30;
export const SNAPSHOT_HZ = 15;
export const INPUT_HZ = 20;

export const TICK_MS = 1000 / TICK_HZ;
export const SNAPSHOT_EVERY_TICKS = TICK_HZ / SNAPSHOT_HZ;

export const MAX_PENGUINS = 6;
export const MAX_HEAT = 100;
export const FROSTBITE_MAX_HEAT = 75;

/** Legs of a run: three snowfield treks, then the boss. */
export const FIELD_LEGS = 3;
export const TOTAL_LEGS = FIELD_LEGS + 1;
