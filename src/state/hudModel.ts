/**
 * Pure HUD model builders: turn a live RunState (+ a few session timers) into
 * small, immutable view models for the contextual overlays. No DOM, no Solid.
 *
 * HUD philosophy (docs/spec.md §7, §13): no cold bars, no inventory strip.
 * Only contextual overlays: ground-item card, interaction prompt, interior
 * exit banner, collapse/boss transition banners, boss HP bar.
 */

import {
  BOSS_ROAR_TIME,
  CHEST_RANGE,
  COLORS,
  EXIT_COUNTDOWN,
  FROZEN_PICKUP_RANGE,
  ITEM_PICKUP_RANGE,
  THAW_RANGE,
} from "../sim/constants";
import { defaultControlForIndex, type ControlId } from "../input/mapping";
import { comparePickup, SET_NAMES, SLOT_LABELS } from "../sim/items";
import { distance } from "../sim/math";
import type { GroundItem, ItemId, ItemSet, Penguin, RunPhase, RunState } from "../sim/types";
import {
  comparisonText,
  formatCountdown,
  promptKeyFor,
  setInfoLines,
  type SetInfoLine,
} from "./format";

export function colorHex(colorIndex: number): string {
  const color = COLORS[((colorIndex % COLORS.length) + COLORS.length) % COLORS.length] ?? COLORS[0];
  return `#${color.toString(16).padStart(6, "0")}`;
}

// ---------------------------------------------------------------------------
// Ground-item card
// ---------------------------------------------------------------------------

export interface ItemCardModel {
  /** Stable key so the panel can animate when the inspected item changes. */
  key: string;
  ownerId: number;
  ownerIndex: number;
  ownerName: string;
  ownerColor: string;
  promptKey: string;
  itemId: ItemId;
  name: string;
  set: ItemSet;
  setName: string;
  slotLabel: string;
  /** e.g. "Warm · Head" or "Frost · Hands · Weapon" */
  chip: string;
  effect: string;
  flavor: string;
  isNew: boolean;
  comparison: string;
  setLines: SetInfoLine[];
}

/**
 * Control assigned to a local slot. Explicit seats win; without them (legacy
 * callers/tests) P1 is touch on touch devices, otherwise classic index defaults.
 */
function controlForOwner(
  ownerIndex: number,
  touch: boolean,
  controls?: readonly ControlId[],
): ControlId {
  const explicit = controls?.[ownerIndex];
  if (explicit) return explicit;
  if (ownerIndex === 0 && touch) return "touch";
  return defaultControlForIndex(ownerIndex);
}

export function buildItemCard(
  penguin: Penguin,
  itemId: ItemId,
  ownerIndex: number,
  touch = false,
  control?: ControlId,
): ItemCardModel {
  const comparison = comparePickup(penguin.equipped, itemId);
  const item = comparison.item;
  return {
    key: `${penguin.id}:${itemId}`,
    ownerId: penguin.id,
    ownerIndex,
    ownerName: penguin.name,
    ownerColor: colorHex(penguin.colorIndex),
    // Keycap follows the seat's actual control (touch = "Use", arrows = "Enter"…).
    promptKey: control ? promptKeyFor(control) : promptKeyFor(ownerIndex, touch),
    itemId,
    name: item.name,
    set: item.set,
    setName: SET_NAMES[item.set],
    slotLabel: SLOT_LABELS[item.slot],
    chip: `${SET_NAMES[item.set]} · ${SLOT_LABELS[item.slot]}${item.weapon ? " · Weapon" : ""}`,
    effect: item.effect,
    flavor: item.flavor,
    isNew: comparison.slotEmpty,
    comparison: comparisonText(comparison),
    setLines: setInfoLines(comparison),
  };
}

/** True when `groundItem` may be picked up by `penguin` (offers are owner-bound). */
export function isItemEligibleFor(penguin: Penguin, groundItem: GroundItem): boolean {
  if (groundItem.kind === "offer") return groundItem.ownerId === penguin.id;
  return true;
}

/**
 * Nearest eligible ground item within ITEM_PICKUP_RANGE for any local penguin
 * (field / igloo interior only; normal penguins only). Ties prefer the earlier
 * local slot, then the lower ground-item id.
 */
export function pickItemCard(
  state: RunState,
  localIds: readonly number[],
  touch = false,
  controls?: readonly ControlId[],
): ItemCardModel | null {
  if (state.phase !== "field" && state.phase !== "igloo_interior") return null;
  let best: { penguin: Penguin; item: GroundItem; dist: number; ownerIndex: number } | null = null;
  for (let ownerIndex = 0; ownerIndex < localIds.length; ownerIndex++) {
    const penguin = state.penguins.find((p) => p.id === localIds[ownerIndex]);
    if (!penguin || penguin.state !== "normal") continue;
    for (const item of state.groundItems) {
      if (!isItemEligibleFor(penguin, item)) continue;
      const dist = distance(penguin.x, penguin.y, item.x, item.y);
      if (dist > ITEM_PICKUP_RANGE + 1e-9) continue;
      if (
        !best ||
        dist < best.dist - 1e-9 ||
        (Math.abs(dist - best.dist) <= 1e-9 &&
          (ownerIndex < best.ownerIndex ||
            (ownerIndex === best.ownerIndex && item.id < best.item.id)))
      ) {
        best = { penguin, item, dist, ownerIndex };
      }
    }
  }
  if (!best) return null;
  return buildItemCard(
    best.penguin,
    best.item.itemId,
    best.ownerIndex,
    touch,
    controlForOwner(best.ownerIndex, touch, controls),
  );
}

// ---------------------------------------------------------------------------
// Contextual interaction prompt
// ---------------------------------------------------------------------------

export type PromptKind = "drop" | "carry" | "chest" | "thaw";

export interface ContextPrompt {
  kind: PromptKind;
  /** Text without the keycap suffix, e.g. "Open chest" or "Stay close to thaw Pip!". */
  label: string;
  /** Keycap hint ("E" / "Use" on touch / "Enter" / "A"), or null for automatic actions. */
  key: string | null;
  /** Full display text, e.g. "Open chest [E]". */
  text: string;
  ownerId: number;
  ownerIndex: number;
  ownerName: string;
  ownerColor: string;
}

export function promptText(prompt: Pick<ContextPrompt, "label" | "key">): string {
  return prompt.key ? `${prompt.label} [${prompt.key}]` : prompt.label;
}

function nearestPenguin(
  state: RunState,
  from: Penguin,
  range: number,
  predicate: (other: Penguin) => boolean,
): Penguin | null {
  let best: Penguin | null = null;
  let bestDist = Infinity;
  for (const other of state.penguins) {
    if (other.id === from.id || !predicate(other)) continue;
    const dist = distance(from.x, from.y, other.x, other.y);
    if (dist <= range + 1e-9 && dist < bestDist) {
      best = other;
      bestDist = dist;
    }
  }
  return best;
}

function makePrompt(
  kind: PromptKind,
  label: string,
  key: string | null,
  penguin: Penguin,
  ownerIndex: number,
): ContextPrompt {
  return {
    kind,
    label,
    key,
    text: promptText({ label, key }),
    ownerId: penguin.id,
    ownerIndex,
    ownerName: penguin.name,
    ownerColor: colorHex(penguin.colorIndex),
  };
}

/**
 * Context prompt mirroring sim interaction priority (carry frozen > chest > item;
 * carrying → drop) plus the automatic thaw hint. The item card is rendered
 * separately and always wins visually over this prompt.
 */
export function pickPrompt(
  state: RunState,
  localIds: readonly number[],
  touch = false,
  controls?: readonly ControlId[],
): ContextPrompt | null {
  if (state.phase !== "field" && state.phase !== "igloo_interior" && state.phase !== "boss") {
    return null;
  }
  for (let ownerIndex = 0; ownerIndex < localIds.length; ownerIndex++) {
    const penguin = state.penguins.find((p) => p.id === localIds[ownerIndex]);
    if (!penguin) continue;
    const key = promptKeyFor(controlForOwner(ownerIndex, touch, controls));

    if (penguin.state === "carrying" && penguin.carryingId !== null) {
      const carried = state.penguins.find((p) => p.id === penguin.carryingId);
      return makePrompt("drop", `Drop ${carried?.name ?? "teammate"}`, key, penguin, ownerIndex);
    }
    if (penguin.state !== "normal") continue;

    const frozen = nearestPenguin(
      state,
      penguin,
      FROZEN_PICKUP_RANGE,
      (other) => other.state === "frozenSolid" && other.carriedBy === null,
    );
    if (frozen) return makePrompt("carry", `Carry ${frozen.name}`, key, penguin, ownerIndex);

    let chest: { x: number; y: number } | null = null;
    let chestDist = Infinity;
    for (const candidate of state.chests) {
      if (candidate.opened) continue;
      const dist = distance(penguin.x, penguin.y, candidate.x, candidate.y);
      if (dist <= CHEST_RANGE + 1e-9 && dist < chestDist) {
        chest = candidate;
        chestDist = dist;
      }
    }
    if (chest) return makePrompt("chest", "Open chest", key, penguin, ownerIndex);

    const downed = nearestPenguin(state, penguin, THAW_RANGE, (other) => other.state === "downed");
    if (downed) {
      return makePrompt("thaw", `Stay close to thaw ${downed.name}!`, null, penguin, ownerIndex);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Interior exit banner / transition banners / boss bar
// ---------------------------------------------------------------------------

export type ExitBannerTone = "reset" | "leaving" | "intro" | "idle";

export interface ExitBannerModel {
  tone: ExitBannerTone;
  title: string;
  detail: string | null;
  /** Countdown seconds remaining (leaving only). */
  remaining: number | null;
  /** 0..1 fill for the pixel progress bar (leaving / roar only). */
  progress: number | null;
}

export type TransitionTone = "collapse" | "roar";

export interface TransitionBannerModel {
  tone: TransitionTone;
  title: string;
  detail: string | null;
  /** True for the all-in collapse ("Everyone's in — off we go!") so the detail can glow. */
  celebrate: boolean;
  seconds: number | null;
  progress: number | null;
}

export interface BossBarModel {
  hp: number;
  maxHp: number;
  /** 0..100 */
  pct: number;
  /** True during the 1.5 s intro: the bar shows a small inline "Big Frost awakens!" hint instead of a banner. */
  intro: boolean;
  roaring: boolean;
  roarRemaining: number;
  roaringPct: number;
  state: string;
}

// ---------------------------------------------------------------------------
// Leg-start wind tutorial (the wind is the compass)
// ---------------------------------------------------------------------------

/** Leg 1 shows the pointer for the first 10 s, later legs for 5 s. */
export const WIND_TUTORIAL_LEG1_SECONDS = 10;
export const WIND_TUTORIAL_LATER_SECONDS = 5;
/** Hide automatically once the local party is this close (tiles) to the igloo. */
export const WIND_TUTORIAL_HIDE_DISTANCE = 9;

/** World px per ground tile along the two isometric screen axes (2:1 projection). */
const ISO_STEP_X = 32;
const ISO_STEP_Y = 16;

export interface WindTutorialModel {
  visible: true;
  /** Screen-projected direction from the local centroid toward the igloo, radians (0 = right, +π/2 = down). */
  angleRad: number;
  /** Same angle in degrees (-180..180), ready for CSS rotate(). */
  angleDeg: number;
  /** Seconds left before the card expires (leg 1: 10 s window, legs 2–3: 5 s window). */
  secondsLeft: number;
  leg: number;
  /** Ground distance in tiles from the local centroid to the igloo. */
  distance: number;
}

export function windTutorialWindow(leg: number): number {
  return leg <= 1 ? WIND_TUTORIAL_LEG1_SECONDS : WIND_TUTORIAL_LATER_SECONDS;
}

/** Centroid of the local penguins (falls back to the first penguin when localIds match none). */
export function localCentroid(
  state: RunState,
  localIds: readonly number[],
): { x: number; y: number; count: number } | null {
  let members = state.penguins.filter((p) => localIds.includes(p.id));
  if (members.length === 0) members = state.penguins.slice(0, 1);
  if (members.length === 0) return null;
  let x = 0;
  let y = 0;
  for (const penguin of members) {
    x += penguin.x;
    y += penguin.y;
  }
  return { x: x / members.length, y: y / members.length, count: members.length };
}

/**
 * Leg-start wind hint. Visible only in `field` during the opening seconds of a
 * leg (10 s on leg 1, 5 s on legs 2–3) while the local centroid is still more
 * than 9 tiles from the igloo. The arrow points from the local centroid toward
 * the igloo in screen-projected coordinates; the wind streaks (and the
 * renderer's wind) blow the exact opposite way.
 */
export function buildWindTutorial(
  state: RunState,
  localIds: readonly number[],
): WindTutorialModel | null {
  if (state.phase !== "field") return null;
  const windowSeconds = windTutorialWindow(state.leg);
  if (!(state.legTime >= 0) || state.legTime > windowSeconds) return null;
  const center = localCentroid(state, localIds);
  if (!center) return null;
  const igloo = state.layout.igloo;
  const gx = igloo.x - center.x;
  const gy = igloo.y - center.y;
  const distance = Math.hypot(gx, gy);
  if (!(distance > WIND_TUTORIAL_HIDE_DISTANCE)) return null;
  // Same 2:1 isometric projection as the renderer: screenX = (x - y) * 32, screenY = (x + y) * 16.
  const screenDx = (gx - gy) * ISO_STEP_X;
  const screenDy = (gx + gy) * ISO_STEP_Y;
  const angleRad = Math.atan2(screenDy, screenDx);
  return {
    visible: true,
    angleRad,
    angleDeg: (angleRad * 180) / Math.PI,
    secondsLeft: Math.max(0, windowSeconds - state.legTime),
    leg: state.leg,
    distance,
  };
}

export interface HudSnapshot {
  phase: RunPhase | null;
  itemCard: ItemCardModel | null;
  prompt: ContextPrompt | null;
  exitBanner: ExitBannerModel | null;
  banner: TransitionBannerModel | null;
  boss: BossBarModel | null;
  /** Leg-start wind tutorial (null = hidden / not mounted). */
  windTutorial: WindTutorialModel | null;
  /**
   * True while a hidden twin of the boss HP bar should be mounted off-HUD to warm
   * up its styles/fonts/layout before Big Frost arrives: the leg-3 collapse that
   * leads to the boss, plus the 1.5 s boss intro. Never affects visible HUD state.
   */
  prewarmBoss: boolean;
}

export const EMPTY_HUD: HudSnapshot = {
  phase: null,
  itemCard: null,
  prompt: null,
  exitBanner: null,
  banner: null,
  boss: null,
  windTutorial: null,
  prewarmBoss: false,
};

export interface HudInput {
  state: RunState | null;
  localIds: readonly number[];
  /** Control per local slot (aligned with localIds) for keycap hints. */
  controls?: readonly ControlId[];
  /** state.time when the party entered the current igloo interior (-1 = none). */
  interiorEnteredAt: number;
  /** state.time until which the "Timer reset" flash stays visible. */
  exitResetUntil: number;
  /** state.time until which the "Everyone's in" celebration stays visible (collapse). */
  allInUntil: number;
  /** Touch-first session: P1 prompts say "Use" instead of "[E]". */
  touch?: boolean;
  /** True while the pause modal is open: transient tutorial cards hide behind the modal. */
  paused?: boolean;
}

export const INTERIOR_INTRO_SECONDS = 3.2;
export const EXIT_RESET_FLASH_SECONDS = 1.8;
export const ALL_IN_CELEBRATION_SECONDS = 1.5;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function buildExitBanner(
  state: RunState,
  input: Pick<HudInput, "interiorEnteredAt" | "exitResetUntil">,
): ExitBannerModel | null {
  if (state.phase === "igloo_interior" && state.interior) {
    const interior = state.interior;
    const remaining = Math.max(0, interior.exitTimer);
    // A solo penguin is always the whole party: no "majority" jargon and no countdown.
    const solo = state.penguins.length === 1;
    if (state.time < input.exitResetUntil) {
      return {
        tone: "reset",
        title: solo
          ? "Timer reset — step back onto the door mat!"
          : "Timer reset — keep a majority on the door mat!",
        detail: interior.exitRunning
          ? `Leaving in ${formatCountdown(remaining)}…`
          : solo
            ? "Step back onto the exit mat to restart the countdown"
            : "The countdown restarts at 10 s when a majority returns",
        remaining: null,
        progress: null,
      };
    }
    if (interior.exitRunning) {
      const secs = formatCountdown(remaining);
      return {
        tone: "leaving",
        title: `Leaving in ${secs}…`,
        detail: solo
          ? "Stand on the exit mat to leave"
          : "Hold the exit mat as a majority to leave",
        remaining: secs,
        progress: clamp01(remaining / EXIT_COUNTDOWN),
      };
    }
    if (
      input.interiorEnteredAt >= 0 &&
      state.time - input.interiorEnteredAt < INTERIOR_INTRO_SECONDS
    ) {
      return {
        tone: "intro",
        title: `Igloo ${state.igloosReached}/3 found — pick ONE offer in front of you`,
        detail: solo
          ? "Grab a chest too, then step onto the door mat"
          : "Grab a chest too, then head to the door mat",
        remaining: null,
        progress: null,
      };
    }
    if (solo) {
      return {
        tone: "idle",
        title: "Step onto the exit mat to leave",
        detail: "Solo penguins leave the moment they stand on the mat",
        remaining: null,
        progress: null,
      };
    }
    return {
      tone: "idle",
      title: "Gather on the exit mat to leave",
      detail: "A majority holds it for 10 s · everyone at once leaves instantly",
      remaining: null,
      progress: null,
    };
  }
  return null;
}

/**
 * Single top-of-screen transition banner (collapse / boss intro / roar).
 * When the party left through the exit with everyone on the mat, the collapse
 * banner's detail doubles as the "Everyone's in — off we go!" celebration so
 * there is never a second banner stacked above it.
 */
export function buildTransitionBanner(
  state: RunState,
  allInUntil = -1,
): TransitionBannerModel | null {
  if (state.phase === "collapse") {
    const allIn = state.time < allInUntil;
    return {
      tone: "collapse",
      title: "The wind tears the igloo apart…",
      detail: allIn
        ? "Everyone's in — off we go!"
        : state.collapseNext === "boss"
          ? "Something enormous stirs in the wreck outside…"
          : "Walk into the wind — the next igloo waits upwind.",
      celebrate: allIn,
      seconds: null,
      progress: null,
    };
  }
  if (state.phase === "boss" && state.boss) {
    const boss = state.boss;
    // No banner during the 1.5 s intro: it would sit on top of Big Frost himself.
    // The boss HP bar carries a tiny inline "Big Frost awakens!" hint instead.
    if (boss.state === "roar") {
      const secs = Math.max(0, boss.stateTimer);
      return {
        tone: "roar",
        title: "Blizzard Roar — heat drain ×2!",
        detail: "Huddle by a campfire until the surge passes",
        celebrate: false,
        seconds: secs,
        progress: clamp01(secs / BOSS_ROAR_TIME),
      };
    }
  }
  return null;
}

export function buildBossBar(state: RunState): BossBarModel | null {
  if (state.phase !== "boss" || !state.boss) return null;
  const boss = state.boss;
  const maxHp = Math.max(1, boss.maxHp);
  const roarRemaining = boss.state === "roar" ? Math.max(0, boss.stateTimer) : 0;
  return {
    hp: Math.max(0, Math.ceil(boss.hp)),
    maxHp: boss.maxHp,
    pct: clamp01(boss.hp / maxHp) * 100,
    intro: boss.state === "intro",
    roaring: boss.state === "roar",
    roarRemaining,
    roaringPct: clamp01(roarRemaining / BOSS_ROAR_TIME) * 100,
    state: boss.state,
  };
}

export function buildHudSnapshot(input: HudInput): HudSnapshot {
  const { state, localIds } = input;
  if (!state) return EMPTY_HUD;
  const inPlay =
    state.phase === "field" || state.phase === "igloo_interior" || state.phase === "boss";
  const banner = buildTransitionBanner(state, input.allInUntil);
  // Field-only onboarding card: never while paused or outside the opening seconds of a leg.
  const windTutorial = input.paused === true ? null : buildWindTutorial(state, localIds);
  // Prewarm hidden twin of the boss HP bar: only on the collapse that leads to the boss
  // (collapseNext === "boss") and while the 1.5 s boss intro plays, so mounting the real
  // bar on the boss's first frame does no first-time style/layout/font/paint work.
  const collapseLeadsToBoss =
    state.phase === "collapse" &&
    (state.collapseNext === "boss" || (state.collapseNext === null && state.leg >= 3));
  const bossIntroShowing = state.phase === "boss" && state.boss?.state === "intro";
  const prewarmBoss = collapseLeadsToBoss || bossIntroShowing;
  if (!inPlay) {
    // Collapse keeps only the single transition banner; results keep nothing.
    return {
      phase: state.phase,
      itemCard: null,
      prompt: null,
      exitBanner: null,
      banner,
      boss: null,
      windTutorial: null,
      prewarmBoss,
    };
  }
  const touch = input.touch === true;
  const itemCard = pickItemCard(state, localIds, touch, input.controls);
  const prompt = itemCard ? null : pickPrompt(state, localIds, touch, input.controls);
  // Banners are mutually exclusive: the interior exit banner yields to any transition banner.
  const exitBanner = banner ? null : buildExitBanner(state, input);
  return {
    phase: state.phase,
    itemCard,
    prompt,
    exitBanner,
    banner,
    boss: buildBossBar(state),
    windTutorial,
    prewarmBoss,
  };
}

/** Cheap deep comparison for skipping redundant HUD signal writes. */
export function hudEquals(a: HudSnapshot, b: HudSnapshot): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
