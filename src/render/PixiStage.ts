/**
 * Full game renderer for Project Icicle Break (docs/impl-contracts.md → Renderer).
 *
 * One PixiJS 8 Application per device renders the whole playfield: pooled snow/ice ground
 * tiles, an interior diorama, y-sorted props + penguins + enemies + boss, ground items and
 * motes, projectiles, pooled event FX, boss telegraphs/blizzard ring, aurora ribbons,
 * screen-space snow + wind weather, storm colour grade, and edge indicators for downed /
 * frozen local teammates. Camera / weather / cold-stage logic lives in pure helper modules
 * (`cameraMath.ts`, `weatherMath.ts`) so it can be unit tested.
 */

import {
  Application,
  Container,
  Graphics,
  Rectangle,
  RenderTexture,
  Sprite,
  Text,
  Texture,
} from "pixi.js";
import {
  BOSS_ARENA_RADIUS,
  BOSS_INTRO_TIME,
  BOSS_SLAM_RADIUS,
  BOSS_SLAM_RECOVER,
  BOSS_SLAM_TELEGRAPH,
  COLLAPSE_TIME,
  COLORS,
  ITEM_PICKUP_RANGE,
  THAW_TIME,
} from "../sim/constants";
import { ITEM_BY_ID } from "../sim/items";
import { clamp, lerp, TAU } from "../sim/math";
import type {
  BossState,
  Penguin,
  ProjectileKind,
  RunPhase,
  RunState,
  SimEvent,
} from "../sim/types";
import {
  FIRE_KEYS,
  ICE_ROCK_KEYS,
  ICE_TILE_KEYS,
  PINE_KEYS,
  ROCK_KEYS,
  ROOM_FLOOR_KEYS,
  ROOM_MAT_KEYS,
  SNOW_TILE_KEYS,
  SPRITE_BY_KEY,
} from "./assetManifest";
import {
  desiredCamera,
  screenToWorld,
  selectLocals,
  smoothCamera,
  teammateIndicator,
  visibleGroundRect,
  worldToScreen,
  type CameraPose,
  type CameraState,
} from "./cameraMath";
import {
  createSplitViewState,
  resetSplitViewState,
  updateSplitView,
  type PaneRect,
  type SplitPane,
} from "./splitViewMath";
import {
  easeOutCubic,
  exitFocusWorld,
  interiorEntryPose,
  roomFitPose,
  sampleAdvanceTransition,
  sampleEnterTransition,
  sampleExitTransition,
  snapshotSpritePose,
  type InteriorGeometry,
} from "./interiorTransitionMath";
import { groundToScreen } from "./iso";
import {
  mulberry32,
  ParticleSystem,
  RingSystem,
  WeatherSystem,
  hexColor,
  type ParticleEmit,
} from "./stageFx";
import { TextureStore } from "./stageTextures";
import {
  APPROACH_STORM_DELTA,
  approachIntent,
  collapseProgress,
  coldHeatFraction,
  coldStageOf,
  coldVisualFor,
  pickPenguinFrameKey,
  sceneStormFactor,
  smoothApproach,
  weatherParams,
  windDirection,
  type ColdStage,
  type WeatherParams,
} from "./weatherMath";
import { chargeLaneLength } from "./bossMath";

export interface RenderFrame {
  state: RunState;
  events: readonly SimEvent[];
  dt: number;
  time: number;
  localIds: number[];
}

export interface PixiStage {
  readonly ready: Promise<void>;
  render(frame: RenderFrame): void;
  destroy(): void;
}

type StageMode = "field" | "interior" | "collapse" | "boss" | "results";

interface StageTransition {
  kind: "enter" | "exit" | "advance";
  /** Real seconds elapsed since the phase change (independent of sim speed/pause). */
  elapsed: number;
  /** Snapshot focus point in pane CSS px (igloo dome for enter, top exit mat for exit). */
  focusX: number;
  focusY: number;
  /** Interior geometry captured at the phase change (survives interior → collapse). */
  geo: InteriorGeometry;
  hasSnapshot: boolean;
}

interface GlitterSeed {
  angle: number;
  dist: number;
  size: number;
  phase: number;
  spin: number;
  color: number;
}

const GEAR_ORDER = ["body", "feet", "hands", "neck", "head"] as const;
const SET_GLOW: Record<string, number> = {
  warm: 0xffb347,
  frost: 0x7fd8ff,
  flurry: 0x4be0c0,
};
const INK = 0x060a1c;
const ICE = 0x7fd8ff;
const TEAL = 0x4be0c0;
const VIOLET = 0x9b6bff;
const PINK = 0xff7ad9;
const GOLD = 0xffe08a;
const FIRE = 0xffb347;
const FIRE_DEEP = 0xff7a2f;
const SNOW_WHITE = 0xeaf3ff;
const SNOW_BLUE = 0xbfe4ff;

// Blue-hour night grading for the field/boss ground (the interior keeps its own cosy palette).
/** Fable palette: tiles already carry the blue-hour snow colours, so only a whisper of
 * cool grading is applied here (keeps the approved pastel periwinkle snowfield bright). */
const NIGHT_MULTIPLY_TINT = 0xf0f2ff;
/** Snow base under the tiles: colour-matched to the Fable snow tiles so any area
 * beyond the pooled tile budget (very wide multi-local zoom-out) reads as smooth snow. */
const FIELD_GROUND_BASE_TINT = 0xa2b5e6;
/** Per-variant tints kept almost neutral so the hand-authored tile variants do not checker. */
const SNOW_TILE_TINTS = [0xffffff, 0xfafbff, 0xffffff, 0xf7f9ff] as const;
/** Cool icy tints for tile_ice_0..1 (slightly brighter/cyan than the snow). */
const ICE_TILE_TINTS = [0xffffff, 0xf4fbff] as const;
const DECO_TINT = 0xffffff;
const DECO_TINT_FOOTPRINTS = 0x9fb2e4;

const ITEM_BASE_SCALE = 1.0;
const ITEM_PICKUP_SCALE = 0.45;
const ITEM_BOB_HEIGHT = 8;
/** Ground-x separation (tiles) between items spawned on the exact same spot (chest pairs). */
const ITEM_TWIN_SEPARATION_X = 1.125;
/** Pooled tile budget: covers the full pane down to ~0.55x zoom on 1280×720 (e.g. two local
 * penguins ~60 tiles apart). Beyond that the colour-matched snow base takes over. */
const MAX_FIELD_TILES = 4608;
const TILE_OVERLAP_SCALE = 1.08;
const WALK_MEMORY = 0.14;
/** Collapse progress (1 - timer/2.2) at which the intact igloo visibly shatters to wreck. */
const COLLAPSE_SHATTER_PROGRESS = 0.55;
const PROJ_TEXTURE: Record<ProjectileKind, string> = {
  snowball: "proj_snowball",
  icicle: "proj_icicle",
  shard: "proj_shard",
  slush: "proj_slush",
  fish: "proj_fish",
  frostball: "proj_frostball",
};
const PROJ_HEIGHT: Record<ProjectileKind, number> = {
  snowball: 10,
  icicle: 10,
  shard: 10,
  slush: 8,
  fish: 12,
  frostball: 14,
};
const PROJ_GLOW: Record<ProjectileKind, number> = {
  snowball: 0xbfe4ff,
  icicle: 0x7fd8ff,
  shard: 0x9fe8ff,
  slush: 0x4be0c0,
  fish: 0x9fe8ff,
  frostball: 0x7fd8ff,
};

interface AuroraCfg {
  color: number;
  y: number;
  amp: number;
  rot: number;
  thick: number;
  stretch: number;
  alpha: number;
  speed: number;
  phase: number;
}

const AURORA_CONFIGS: readonly AuroraCfg[] = [
  {
    color: 0x4be0c0,
    y: -0.23,
    amp: 0.08,
    rot: -0.13,
    thick: 1.3,
    stretch: 1.45,
    alpha: 0.52,
    speed: 0.07,
    phase: 0,
  },
  {
    color: 0x9b6bff,
    y: -0.04,
    amp: 0.09,
    rot: -0.08,
    thick: 1.55,
    stretch: 1.6,
    alpha: 0.48,
    speed: 0.055,
    phase: 2.1,
  },
  {
    color: 0xff7ad9,
    y: 0.17,
    amp: 0.075,
    rot: -0.04,
    thick: 1.2,
    stretch: 1.4,
    alpha: 0.34,
    speed: 0.08,
    phase: 4.2,
  },
  {
    color: 0x8ff7e4,
    y: -0.13,
    amp: 0.06,
    rot: -0.16,
    thick: 0.6,
    stretch: 1.05,
    alpha: 0.4,
    speed: 0.09,
    phase: 1.2,
  },
  {
    color: 0xd58cff,
    y: 0.07,
    amp: 0.07,
    rot: -0.05,
    thick: 0.55,
    stretch: 0.95,
    alpha: 0.36,
    speed: 0.075,
    phase: 3.4,
  },
];

// ---------------------------------------------------------------------------
// View record types
// ---------------------------------------------------------------------------

interface PenguinView {
  root: Container;
  /** Pale-cyan frost halo on the snow around critical penguins (critical tier only). */
  halo: Sprite;
  shadow: Sprite;
  ring: Sprite;
  /** Small ice-crystal cluster growing at the feet (freezing → critical). */
  crystals: Container;
  /** Wind-blown scarf tails streaming downwind from the neck (behind the body). */
  scarf: Graphics;
  rig: Container;
  body: Sprite;
  gear: Sprite[];
  gearKeys: (string | null)[];
  frost: Sprite;
  marker: Graphics;
  thaw: Graphics;
  label: Text;
  accent: number;
  flip: number;
  lastX: number;
  lastY: number;
  moving: number;
  breathTimer: number;
  windSprayTimer: number;
  frameKey: string;
}

interface EnemyView {
  root: Container;
  shadow: Sprite;
  glow: Sprite;
  body: Sprite;
  orb: Sprite;
  chill: Sprite;
  hp: Graphics;
  frameKey: string;
  lastX: number;
  lastY: number;
  flip: number;
  barKey: string;
  wasTelegraph: boolean;
  seen: number;
}

interface BossView {
  root: Container;
  shadow: Sprite;
  glow: Sprite;
  body: Sprite;
  chill: Sprite;
  frameKey: string;
  flip: number;
  lastX: number;
  lastY: number;
  barKey: string;
}

interface ProjectileView {
  root: Container;
  glow: Sprite;
  body: Sprite;
  frameKey: string;
  glowColor: number;
  seen: number;
}

interface ItemView {
  root: Container;
  glow: Sprite;
  ring: Sprite;
  body: Sprite;
  arrow: Graphics;
  frameKey: string;
  boost: number;
  seen: number;
}

interface MoteView {
  root: Container;
  glow: Sprite;
  ring: Sprite;
  body: Sprite;
  frameKey: string;
  seen: number;
}

interface ChestView {
  root: Container;
  shadow: Sprite;
  glow: Sprite;
  body: Sprite;
  frameKey: string;
  seen: number;
}

interface FireView {
  sprite: Sprite;
  glow: Sprite;
  phase: number;
}

interface FlickerGlow {
  sprite: Sprite;
  base: number;
  amp: number;
  speed: number;
  phase: number;
}

interface AuroraRibbon {
  sprite: Sprite;
  cfg: AuroraCfg;
}

interface IndicatorSlot {
  root: Container;
  g: Graphics;
}

interface PaneSlot {
  sprite: Sprite;
  rt: RenderTexture | null;
  rw: number;
  rh: number;
}

interface SceneObjects {
  world: Container;
  /** Split-view pane sprites (visible only with 2+ panes; each shows its own camera). */
  paneLayer: Container;
  paneSeams: Graphics;
  paneSlots: PaneSlot[];
  groundLayer: Container;
  groundBase: Sprite;
  /** Multiply-blend night overlay for field/boss snow tiles (hidden inside the igloo). */
  groundNight: Sprite;
  /** Pooled tile textures/tints: [snow_0..3, ice_0..1]. */
  fieldTileTextures: Texture[];
  fieldTileTints: number[];
  roomBase: Graphics;
  tileHolder: Container;
  roomFloor: Container;
  roomFloorSprites: Sprite[];
  auroraLayer: Container;
  auroraRibbons: AuroraRibbon[];
  decoLayer: Container;
  telegraphLayer: Container;
  telegraphGfx: Graphics;
  propsLayer: Container;
  projectileLayer: Container;
  fxLayer: Container;
  particles: ParticleSystem;
  rings: RingSystem;
  frontLayer: Container;
  blizzardGfx: Graphics;
  weather: WeatherSystem;
  /** Subtle warm additive glow pulse while the party walks toward the igloo. */
  warmGlow: Sprite;
  bgSprite: Sprite;
  gradeSprite: Sprite;
  flashSprite: Sprite;
  indicatorLayer: Container;
  indicatorSlots: IndicatorSlot[];
  /** Screen-space transition overlay (exterior/interior snapshot, wash, bloom, glitter). */
  transitionLayer: Container;
  snapSprite: Sprite;
  snapTexture: Texture | null;
  washSprite: Sprite;
  bloomSprite: Sprite;
  glitterSprites: Sprite[];
  glitterSeeds: GlitterSeed[];
  /** Interior mat glows animated in animateStatic (exit warm, entry teal + rose). */
  interiorExitGlow: Sprite | null;
  interiorExitGlowWarm: Sprite | null;
  interiorEntryGlow: Sprite | null;
  interiorEntryGlowRose: Sprite | null;
  entryMotesTimer: number;
  exitMotesTimer: number;
  fieldTiles: Sprite[];
  activeFieldTiles: number;
  tilesMode: "none" | "field" | "room";
  penguinViews: Map<number, PenguinView>;
  enemyViews: Map<number, EnemyView>;
  enemyFree: EnemyView[];
  itemViews: Map<number, ItemView>;
  itemFree: ItemView[];
  moteViews: Map<number, MoteView>;
  moteFree: MoteView[];
  chestViews: Map<string, ChestView>;
  chestFree: ChestView[];
  projectileViews: Map<number, ProjectileView>;
  projectileFree: ProjectileView[];
  bossView: BossView | null;
  staticProps: Container[];
  /** Layout-owned sprites added to the front overlay layer (entry ring + glow). */
  frontProps: Container[];
  fireViews: FireView[];
  flickerGlows: FlickerGlow[];
  entryRing: Sprite | null;
  entryGlow: Sprite | null;
  iglooRoot: Container | null;
  iglooBaseX: number;
  iglooBaseY: number;
  /** Intact igloo + door sprites inside iglooRoot (hidden once the igloo shatters). */
  iglooIntactParts: Sprite[];
  /** igloo_wreck sprite inside iglooRoot, revealed at the shatter moment. */
  iglooWreckSprite: Sprite | null;
  /** Collapse shatter state (wreck swap happens once per collapse). */
  shatterTriggered: boolean;
  shatterElapsed: number;
  frameToken: number;
  fireFxTimer: number;
  iglooTimer: number;
  bossChargeTimer: number;
  bossIntroTimer: number;
  collapseDebrisTimer: number;
  indicatorPulsePhase: number;
}

function toMode(phase: RunPhase): StageMode {
  return phase === "igloo_interior" ? "interior" : phase;
}

function hash2(x: number, y: number, seed: number): number {
  let h =
    Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Ground-plane angle → normalised screen-space direction. */
function castDir(angle: number): { x: number; y: number } {
  const gx = Math.cos(angle);
  const gy = Math.sin(angle);
  const sx = gx - gy;
  const sy = (gx + gy) * 0.5;
  const len = Math.hypot(sx, sy) || 1;
  return { x: sx / len, y: sy / len };
}

function mixColor(a: number, b: number, t: number): number {
  const k = clamp(t, 0, 1);
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * k);
  const g = Math.round(ag + (bg - ag) * k);
  const bl = Math.round(ab + (bb - ab) * k);
  return (r << 16) | (g << 8) | bl;
}

function bossFrameFor(state: BossState, time: number): string {
  switch (state) {
    case "intro":
      return Math.floor(time * 8) % 2 === 0 ? "boss_0" : "boss_1";
    case "roar":
      return "boss_roar";
    case "chargeTelegraph":
    case "charge":
      return "boss_charge";
    case "slamTelegraph":
    case "slamRecover":
      return "boss_slam";
    case "idle":
      return Math.floor(time * 1.8) % 2 === 0 ? "boss_0" : "boss_1";
    case "dead":
    default:
      return "boss_0";
  }
}

/** Draws the two off-screen teammate icons in a 44-unit box centred on (0, 0). */
function drawIndicatorIcon(g: Graphics, kind: "downed" | "frozen"): void {
  g.clear();
  if (kind === "downed") {
    // Pale-cyan snowflake with a tiny penguin in the middle.
    g.circle(0, 0, 27).fill({ color: 0x0a1638, alpha: 0.86 });
    g.circle(0, 0, 27).stroke({ width: 3, color: 0x9fe8ff, alpha: 0.95 });
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      const c = Math.cos(a);
      const s = Math.sin(a);
      g.moveTo(c * 9, s * 9).lineTo(c * 24, s * 24);
      for (const side of [-1, 1]) {
        const ba = a + side * 0.62;
        g.moveTo(c * 17, s * 17).lineTo(c * 17 + Math.cos(ba) * 6, s * 17 + Math.sin(ba) * 6);
      }
    }
    g.stroke({ width: 2.6, color: 0xcff6ff, alpha: 0.95 });
    g.ellipse(0, 2, 9, 11).fill({ color: 0x12204c });
    g.ellipse(0, 4, 5.5, 7).fill({ color: 0xeaf3ff });
    g.circle(-3.2, -1.5, 1.4).fill({ color: 0x0a1638 });
    g.circle(3.2, -1.5, 1.4).fill({ color: 0x0a1638 });
    g.poly([-2.2, 2.2, 2.2, 2.2, 0, 5]).fill({ color: 0xffb347 });
  } else {
    // Deep-blue ice block with a penguin trapped inside.
    g.circle(0, 0, 27).fill({ color: 0x07102c, alpha: 0.86 });
    g.circle(0, 0, 27).stroke({ width: 3, color: 0x7fb0ff, alpha: 0.95 });
    g.poly([-14, -16, 0, -24, 15, -16, 0, -8]).fill({ color: 0xa8e4ff });
    g.poly([-14, -16, 0, -8, 0, 20, -14, 12]).fill({ color: 0x3f7fe0 });
    g.poly([0, -8, 15, -16, 15, 12, 0, 20]).fill({ color: 0x2a58b8 });
    g.poly([-14, -16, 0, -24, 15, -16, 15, 12, 0, 20, -14, 12]).stroke({
      width: 1.4,
      color: 0xd6f4ff,
      alpha: 0.7,
    });
    g.ellipse(0, 5, 7, 9.5).fill({ color: 0x0c1840 });
    g.ellipse(0, 6.5, 4.2, 6).fill({ color: 0xeaf3ff });
    g.circle(-2.6, 1.8, 1.2).fill({ color: 0x0a1638 });
    g.circle(2.6, 1.8, 1.2).fill({ color: 0x0a1638 });
    g.poly([-1.6, 3.6, 1.6, 3.6, 0, 6]).fill({ color: 0xffb347 });
    g.rect(-4.6, 13, 3.4, 2.2).fill({ color: 0xffb347 });
    g.rect(1.2, 13, 3.4, 2.2).fill({ color: 0xffb347 });
    g.moveTo(-10, -12).lineTo(-4, -15).stroke({ width: 2, color: 0xffffff, alpha: 0.75 });
    g.circle(9, -10, 1.5).fill({ color: 0xffffff, alpha: 0.6 });
  }
}

// ---------------------------------------------------------------------------
// createPixiStage
// ---------------------------------------------------------------------------

export function createPixiStage(host: HTMLElement): PixiStage {
  let destroyed = false;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const store = new TextureStore();
  const fxRng = mulberry32(0xbadc0de);
  const seenEvents = new Set<number>();

  let app: Application | null = null;
  let scene: SceneObjects | null = null;
  let latestFrame: RenderFrame | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let reducedMotionQuery: MediaQueryList | null = null;
  let motionListener: ((ev: MediaQueryListEvent) => void) | null = null;
  let reducedMotion = false;

  let paneW = 0;
  let paneH = 0;
  let syncedW = -1;
  let syncedH = -1;
  let animTime = 0;
  let lastPhase: RunPhase | null = null;
  let lastStateTime = Number.NaN;
  let cameraState: CameraState | null = null;
  const splitView = createSplitViewState();
  let layoutSig = "";
  let corridor: { cx: number; cy: number; nx: number; ny: number } | null = null;
  let shake = 0;
  let flash = 0;
  let flashColor = 0xcfe8ff;
  let surge = 0;
  /** Smoothed directional approach feedback (-1 retreating … +1 walking toward the igloo). */
  let approachBias = 0;
  /** Active enter/exit transition, or null. */
  let transition: StageTransition | null = null;
  /** Last known interior geometry (kept after interior → collapse clears state.interior). */
  let lastInteriorGeo: InteriorGeometry | null = null;
  /** World-pixel focus of the collapsing igloo (for the collapse → next-scene advance overlay). */
  let lastCollapseFocusWorld: { x: number; y: number } | null = null;
  let snapshotFallbackLogged = false;

  const tex = (key: string): Texture => store.get(key);

  function applyKey(sprite: Sprite, key: string): void {
    sprite.texture = tex(key);
    const spec = SPRITE_BY_KEY[key];
    if (spec) sprite.anchor.set(spec.anchorX, spec.anchorY);
  }

  // -------------------------------------------------------------------------
  // Scene construction
  // -------------------------------------------------------------------------

  function buildScene(application: Application): SceneObjects {
    const stage = application.stage;

    const bgSprite = new Sprite(store.white);
    bgSprite.tint = 0x0d1330;
    stage.addChild(bgSprite);

    const world = new Container();
    stage.addChild(world);

    // Split-view panes sit above the (hidden) world container and below weather / grade /
    // indicators / transitions, so each pane clips its own camera and overlay effects stay
    // shared across the device.
    const paneLayer = new Container();
    paneLayer.visible = false;
    stage.addChild(paneLayer);
    const paneSeams = new Graphics();
    paneSeams.visible = false;
    stage.addChild(paneSeams);

    const groundLayer = new Container();
    const groundBase = new Sprite(store.white);
    groundBase.tint = FIELD_GROUND_BASE_TINT;
    groundBase.anchor.set(0, 0);
    groundLayer.addChild(groundBase);

    const roomBase = new Graphics();
    {
      const corners = [
        groundToScreen(-0.42, -0.42),
        groundToScreen(16.42, -0.42),
        groundToScreen(16.42, 11.42),
        groundToScreen(-0.42, 11.42),
      ];
      const poly: number[] = [];
      for (const c of corners) poly.push(c.x, c.y);
      roomBase.poly(poly).fill({ color: 0x111b3e });
      roomBase.poly(poly).stroke({ width: 5, color: 0x3a569c, alpha: 0.9 });
      roomBase.visible = false;
    }
    groundLayer.addChild(roomBase);

    const tileHolder = new Container();
    groundLayer.addChild(tileHolder);

    const roomFloor = new Container();
    roomFloor.visible = false;
    groundLayer.addChild(roomFloor);
    const roomFloorSprites: Sprite[] = [];
    for (let gy = 0; gy < 11; gy++) {
      for (let gx = 0; gx < 16; gx++) {
        const key = hash2(gx, gy, 977) < 0.24 ? ROOM_FLOOR_KEYS[1] : ROOM_FLOOR_KEYS[0];
        const sp = new Sprite(tex(key));
        applyKey(sp, key);
        const p = groundToScreen(gx + 0.5, gy + 0.5);
        sp.position.set(p.x, p.y);
        sp.scale.set(1.07);
        roomFloor.addChild(sp);
        roomFloorSprites.push(sp);
      }
    }
    world.addChild(groundLayer);

    // Night multiply layer: sits directly above the snow tiles (below aurora, decorations,
    // props and entities) so only the ground is graded to moonlit blue-hour indigo.
    const groundNight = new Sprite(store.white);
    groundNight.anchor.set(0, 0);
    groundNight.tint = NIGHT_MULTIPLY_TINT;
    groundNight.blendMode = "multiply";
    world.addChild(groundNight);

    const auroraLayer = new Container();
    world.addChild(auroraLayer);
    const auroraRibbons: AuroraRibbon[] = [];
    for (const cfg of AURORA_CONFIGS) {
      const sprite = new Sprite(store.aurora);
      sprite.anchor.set(0.5, 0.5);
      sprite.tint = cfg.color;
      sprite.blendMode = "add";
      sprite.alpha = 0;
      auroraLayer.addChild(sprite);
      auroraRibbons.push({ sprite, cfg });
    }

    const decoLayer = new Container();
    world.addChild(decoLayer);

    const telegraphLayer = new Container();
    const telegraphGfx = new Graphics();
    telegraphLayer.addChild(telegraphGfx);
    world.addChild(telegraphLayer);

    const propsLayer = new Container();
    propsLayer.sortableChildren = true;
    world.addChild(propsLayer);

    const projectileLayer = new Container();
    world.addChild(projectileLayer);

    const fxLayer = new Container();
    const rings = new RingSystem();
    const particles = new ParticleSystem({
      dot: store.flake,
      flake: store.white,
      heart: store.heart,
      shard: store.shard,
      star: store.star,
      glow: store.glow,
    });
    fxLayer.addChild(rings.container, particles.container);
    world.addChild(fxLayer);

    const frontLayer = new Container();
    const blizzardGfx = new Graphics();
    frontLayer.addChild(blizzardGfx);
    world.addChild(frontLayer);

    // Very subtle warm additive pulse while walking toward the igloo (sits below weather so
    // snowflakes stay crisp); stays near-invisible at rest.
    const warmGlow = new Sprite(store.glow);
    warmGlow.anchor.set(0.5, 0.5);
    warmGlow.blendMode = "add";
    warmGlow.tint = 0xffc27a;
    warmGlow.alpha = 0;
    warmGlow.visible = false;
    stage.addChild(warmGlow);

    const weather = new WeatherSystem(store.flake, store.streak);
    stage.addChild(weather.container);

    const gradeSprite = new Sprite(store.white);
    gradeSprite.tint = 0x0a1538;
    gradeSprite.alpha = 0;
    stage.addChild(gradeSprite);

    const flashSprite = new Sprite(store.white);
    flashSprite.tint = 0xcfe8ff;
    flashSprite.alpha = 0;
    stage.addChild(flashSprite);

    const indicatorLayer = new Container();
    stage.addChild(indicatorLayer);
    const indicatorSlots: IndicatorSlot[] = [];
    for (let i = 0; i < 8; i++) {
      const root = new Container();
      root.visible = false;
      const g = new Graphics();
      root.addChild(g);
      indicatorLayer.addChild(root);
      indicatorSlots.push({ root, g });
    }

    // Screen-space transition overlay (topmost): snapshot → additive bloom → icy wash → glitter.
    const transitionLayer = new Container();
    transitionLayer.visible = false;
    stage.addChild(transitionLayer);
    const snapSprite = new Sprite(store.white);
    snapSprite.anchor.set(0.5, 0.5);
    snapSprite.visible = false;
    transitionLayer.addChild(snapSprite);
    const bloomSprite = new Sprite(store.glow);
    bloomSprite.anchor.set(0.5, 0.5);
    bloomSprite.blendMode = "add";
    bloomSprite.tint = 0xdff3ff;
    bloomSprite.visible = false;
    transitionLayer.addChild(bloomSprite);
    const washSprite = new Sprite(store.white);
    washSprite.anchor.set(0.5, 0.5);
    washSprite.tint = 0xe4f1ff;
    washSprite.visible = false;
    transitionLayer.addChild(washSprite);
    const glitterSprites: Sprite[] = [];
    const glitterSeeds: GlitterSeed[] = [];
    {
      const gr = mulberry32(0x9e3779b9);
      for (let i = 0; i < 18; i++) {
        const gs = new Sprite(store.star);
        gs.anchor.set(0.5, 0.5);
        gs.blendMode = "add";
        gs.visible = false;
        transitionLayer.addChild(gs);
        glitterSprites.push(gs);
        const roll = gr();
        glitterSeeds.push({
          angle: gr() * TAU,
          dist: 0.42 + gr() * 0.7,
          size: 0.5 + gr() * 0.7,
          phase: gr() * TAU,
          spin: (gr() * 2 - 1) * 3,
          color: roll < 0.5 ? 0xffffff : roll < 0.78 ? 0xcff4ff : 0xffe6b0,
        });
      }
    }

    const sc: SceneObjects = {
      world,
      paneLayer,
      paneSeams,
      paneSlots: [],
      groundLayer,
      groundBase,
      groundNight,
      fieldTileTextures: [...SNOW_TILE_KEYS, ...ICE_TILE_KEYS].map((k) => tex(k)),
      fieldTileTints: [...SNOW_TILE_TINTS, ...ICE_TILE_TINTS],
      roomBase,
      tileHolder,
      roomFloor,
      roomFloorSprites,
      auroraLayer,
      auroraRibbons,
      decoLayer,
      telegraphLayer,
      telegraphGfx,
      propsLayer,
      projectileLayer,
      fxLayer,
      particles,
      rings,
      frontLayer,
      blizzardGfx,
      weather,
      warmGlow,
      bgSprite,
      gradeSprite,
      flashSprite,
      indicatorLayer,
      indicatorSlots,
      transitionLayer,
      snapSprite,
      snapTexture: null,
      washSprite,
      bloomSprite,
      glitterSprites,
      glitterSeeds,
      interiorExitGlow: null,
      interiorExitGlowWarm: null,
      interiorEntryGlow: null,
      interiorEntryGlowRose: null,
      entryMotesTimer: 0.1,
      exitMotesTimer: 0.3,
      fieldTiles: [],
      activeFieldTiles: 0,
      tilesMode: "none",
      penguinViews: new Map(),
      enemyViews: new Map(),
      enemyFree: [],
      itemViews: new Map(),
      itemFree: [],
      moteViews: new Map(),
      moteFree: [],
      chestViews: new Map(),
      chestFree: [],
      projectileViews: new Map(),
      projectileFree: [],
      bossView: null,
      staticProps: [],
      frontProps: [],
      fireViews: [],
      flickerGlows: [],
      entryRing: null,
      entryGlow: null,
      iglooRoot: null,
      iglooBaseX: 0,
      iglooBaseY: 0,
      iglooIntactParts: [],
      iglooWreckSprite: null,
      shatterTriggered: false,
      shatterElapsed: 0,
      frameToken: 0,
      fireFxTimer: 0,
      iglooTimer: 0,
      bossChargeTimer: 0,
      bossIntroTimer: 0,
      collapseDebrisTimer: 0,
      indicatorPulsePhase: 0,
    };

    // Boss view (single, hidden until the boss appears).
    const bossRoot = new Container();
    bossRoot.visible = false;
    const bossShadow = new Sprite(store.shadow);
    bossShadow.anchor.set(0.5, 0.5);
    bossShadow.position.set(0, 3);
    bossShadow.scale.set(2.4, 1.1);
    const bossGlow = new Sprite(store.glow);
    bossGlow.anchor.set(0.5, 0.5);
    bossGlow.position.set(0, -32);
    bossGlow.scale.set(2.2, 1.25);
    bossGlow.blendMode = "add";
    bossGlow.tint = 0x7fd8ff;
    bossGlow.alpha = 0.24;
    const bossBody = new Sprite(tex("boss_0"));
    applyKey(bossBody, "boss_0");
    const bossChill = new Sprite(store.snowflake);
    bossChill.anchor.set(0.5, 0.5);
    bossChill.position.set(34, -82);
    bossChill.scale.set(0.95);
    bossChill.tint = 0x9fe8ff;
    bossChill.visible = false;
    bossRoot.addChild(bossShadow, bossGlow, bossBody, bossChill);
    propsLayer.addChild(bossRoot);
    sc.bossView = {
      root: bossRoot,
      shadow: bossShadow,
      glow: bossGlow,
      body: bossBody,
      chill: bossChill,
      frameKey: "boss_0",
      flip: 1,
      lastX: 0,
      lastY: 0,
      barKey: "",
    };

    return sc;
  }

  // -------------------------------------------------------------------------
  // Static / layout-driven props
  // -------------------------------------------------------------------------

  function clearStatic(sc: SceneObjects): void {
    for (const c of sc.staticProps) {
      c.parent?.removeChild(c);
      c.destroy({ children: true });
    }
    sc.staticProps.length = 0;
    for (const c of sc.frontProps) {
      c.parent?.removeChild(c);
      c.destroy({ children: true });
    }
    sc.frontProps.length = 0;
    sc.fireViews.length = 0;
    sc.flickerGlows.length = 0;
    sc.entryRing = null;
    sc.entryGlow = null;
    sc.iglooRoot = null;
    sc.iglooIntactParts = [];
    sc.iglooWreckSprite = null;
    sc.shatterTriggered = false;
    sc.shatterElapsed = 0;
    sc.interiorExitGlow = null;
    sc.interiorExitGlowWarm = null;
    sc.interiorEntryGlow = null;
    sc.interiorEntryGlowRose = null;
  }

  function clearDeco(sc: SceneObjects): void {
    const kids = sc.decoLayer.removeChildren();
    for (const c of kids) c.destroy({ children: true });
  }

  function addStaticProp(
    sc: SceneObjects,
    view: Container,
    gx: number,
    gy: number,
    dz = 0,
  ): Container {
    const p = groundToScreen(gx, gy);
    view.position.set(p.x, p.y);
    view.zIndex = gx + gy + dz;
    sc.propsLayer.addChild(view);
    sc.staticProps.push(view);
    return view;
  }

  function addFlickerGlow(
    sc: SceneObjects,
    parent: Container,
    color: number,
    base: number,
    amp: number,
    x: number,
    y: number,
    scaleX: number,
    scaleY: number,
    speed: number,
    phase: number,
  ): Sprite {
    const glow = new Sprite(store.glow);
    glow.anchor.set(0.5, 0.5);
    glow.blendMode = "add";
    glow.tint = color;
    glow.position.set(x, y);
    glow.scale.set(scaleX, scaleY);
    glow.alpha = base;
    parent.addChild(glow);
    sc.flickerGlows.push({ sprite: glow, base, amp, speed, phase });
    return glow;
  }

  function decoKey(kind: string, variant: number): string {
    switch (kind) {
      case "drift":
        return (variant & 1) === 0 ? "deco_drift_0" : "deco_drift_1";
      case "twig":
        return (variant & 1) === 0 ? "deco_twig_0" : "deco_twig_1";
      case "shard":
        return (variant & 1) === 0 ? "deco_shard_0" : "deco_shard_1";
      default:
        return "deco_footprints";
    }
  }

  function makeObstacleView(
    sc: SceneObjects,
    o: RunState["layout"]["obstacles"][number],
  ): Container {
    void sc;
    const c = new Container();
    const shadow = new Sprite(store.shadow);
    shadow.anchor.set(0.5, 0.5);
    shadow.position.set(0, 2);
    shadow.scale.set(o.radius * 1.15, o.radius * 0.68);
    shadow.alpha = 0.82;
    c.addChild(shadow);
    const key =
      o.kind === "pine"
        ? (PINE_KEYS[Math.abs(o.variant) % PINE_KEYS.length] ?? "pine_0")
        : o.kind === "rock"
          ? (ROCK_KEYS[Math.abs(o.variant) % ROCK_KEYS.length] ?? "rock_0")
          : (ICE_ROCK_KEYS[Math.abs(o.variant) % ICE_ROCK_KEYS.length] ?? "ice_0");
    const sp = new Sprite(tex(key));
    applyKey(sp, key);
    const scale = 0.82 + 0.3 * o.radius;
    sp.scale.set(scale);
    if (Math.cos(o.rotation) < 0) sp.scale.x = -scale;
    c.addChild(sp);
    return c;
  }

  function buildFieldStatic(sc: SceneObjects, state: RunState, mode: StageMode): void {
    const l = state.layout;

    // Ground decorations (all occluded by props/entities, kept in the deco layer).
    for (const d of l.decorations) {
      const key = decoKey(d.kind, d.variant);
      const sp = new Sprite(tex(key));
      applyKey(sp, key);
      const p = groundToScreen(d.x, d.y);
      sp.position.set(p.x, p.y);
      sp.rotation = d.kind === "footprints" ? d.rotation : d.rotation * 0.6;
      const varScale = 0.88 + hash2(d.id, d.variant, l.seed) * 0.28;
      sp.scale.set(varScale);
      sp.alpha = d.kind === "footprints" ? 0.55 : 0.92;
      // Cool moonlit tint for flat ground decorations (props, penguins, enemies stay vivid).
      sp.tint = d.kind === "footprints" ? DECO_TINT_FOOTPRINTS : DECO_TINT;
      sc.decoLayer.addChild(sp);
    }

    const firePositions = (mode === "boss" && state.bossFires ? state.bossFires : l.fires) ?? [];

    // Warm glow pools beneath fires, shelters and the igloo.
    firePositions.forEach((f, i) => {
      const p = groundToScreen(f.x, f.y);
      addFlickerGlow(
        sc,
        sc.decoLayer,
        0xffa64a,
        0.44,
        0.1,
        p.x,
        p.y,
        3.0,
        1.7,
        1.3 + (i % 3) * 0.17,
        i * 1.37,
      );
      const fire = makeFireView(sc, i);
      addStaticProp(sc, fire, f.x, f.y, 0.02);
    });
    for (const sh of l.shelters) {
      const p = groundToScreen(sh.x, sh.y);
      addFlickerGlow(sc, sc.decoLayer, 0xffd08a, 0.27, 0.06, p.x, p.y - 4, 1.6, 0.9, 0.8, sh.x);
    }
    {
      const ig = groundToScreen(l.igloo.x, l.igloo.y);
      addFlickerGlow(sc, sc.decoLayer, 0xffe0b0, 0.3, 0.05, ig.x, ig.y - 18, 2.2, 1.35, 0.9, 0.7);
    }

    // Entry ring at the igloo door (warm ↔ teal pulse) during field legs.
    if (state.phase === "field") {
      const dp = groundToScreen(l.door.x, l.door.y);
      const glow = new Sprite(store.glow);
      glow.anchor.set(0.5, 0.5);
      glow.blendMode = "add";
      glow.tint = TEAL;
      glow.position.set(dp.x, dp.y);
      glow.scale.set(1.7, 0.85);
      glow.alpha = 0.3;
      // Drawn above props so the doorway zone stays readable even when the igloo dome
      // overlaps it from this camera angle.
      sc.frontLayer.addChild(glow);
      sc.frontProps.push(glow);
      const ring = new Sprite(tex("entry_ring"));
      applyKey(ring, "entry_ring");
      ring.position.set(dp.x, dp.y);
      sc.frontLayer.addChild(ring);
      sc.frontProps.push(ring);
      sc.entryGlow = glow;
      sc.entryRing = ring;
    }

    // Solid obstacles, shelters, wrecks and the igloo share the y-sorted props layer.
    for (const o of l.obstacles) {
      addStaticProp(sc, makeObstacleView(sc, o), o.x, o.y);
    }
    for (const sh of l.shelters) {
      const c = new Container();
      const shadow = new Sprite(store.shadow);
      shadow.anchor.set(0.5, 0.5);
      shadow.position.set(0, 2);
      shadow.scale.set(2.3, 1.0);
      shadow.alpha = 0.8;
      c.addChild(shadow);
      const glow = new Sprite(store.glow);
      glow.anchor.set(0.5, 0.5);
      glow.blendMode = "add";
      glow.tint = 0xffd9a0;
      glow.position.set(0, -20);
      glow.scale.set(1.0, 0.65);
      glow.alpha = 0.2;
      c.addChild(glow);
      const sp = new Sprite(tex("shelter"));
      applyKey(sp, "shelter");
      c.addChild(sp);
      addStaticProp(sc, c, sh.x, sh.y);
    }

    const activeIgloo = state.phase === "field" || state.phase === "collapse";
    for (const w of state.wrecks) {
      if (activeIgloo && Math.abs(w.x - l.igloo.x) < 0.05 && Math.abs(w.y - l.igloo.y) < 0.05) {
        continue;
      }
      const c = new Container();
      const shadow = new Sprite(store.shadow);
      shadow.anchor.set(0.5, 0.5);
      shadow.position.set(0, 2);
      shadow.scale.set(2.8, 1.15);
      shadow.alpha = 0.7;
      c.addChild(shadow);
      const sp = new Sprite(tex("igloo_wreck"));
      applyKey(sp, "igloo_wreck");
      c.addChild(sp);
      addStaticProp(sc, c, w.x, w.y);
    }
    if (activeIgloo) {
      const c = new Container();
      const shadow = new Sprite(store.shadow);
      shadow.anchor.set(0.5, 0.5);
      shadow.position.set(0, 3);
      shadow.scale.set(3.2, 1.3);
      shadow.alpha = 0.85;
      c.addChild(shadow);
      const igloo = new Sprite(tex("igloo"));
      applyKey(igloo, "igloo");
      c.addChild(igloo);
      // The visible doorway sits on the camera-facing front of the dome; the gameplay entry
      // zone (layout.door) is marked separately by the pulsing entry ring.
      const door = new Sprite(tex("igloo_door"));
      applyKey(door, "igloo_door");
      door.position.set(0, 0);
      door.scale.set(1);
      c.addChild(door);
      // Wreck sprite (hidden until the collapse shatter): same sprite & anchor as the wreck
      // rendered from state.wrecks on the next field leg, so the hand-off is spatially exact.
      const wreck = new Sprite(tex("igloo_wreck"));
      applyKey(wreck, "igloo_wreck");
      wreck.visible = false;
      c.addChild(wreck);
      addStaticProp(sc, c, l.igloo.x, l.igloo.y);
      // Draw the igloo before penguins standing in the door zone so entry stays readable.
      c.zIndex = Math.min(l.igloo.x + l.igloo.y, l.door.x + l.door.y) - 0.05;
      sc.iglooRoot = c;
      sc.iglooBaseX = c.position.x;
      sc.iglooBaseY = c.position.y;
      sc.iglooIntactParts = [igloo, door];
      sc.iglooWreckSprite = wreck;
      sc.shatterTriggered = false;
      sc.shatterElapsed = 0;
    }
  }

  function makeFireView(sc: SceneObjects, index: number): Container {
    const c = new Container();
    const glow = new Sprite(store.glow);
    glow.anchor.set(0.5, 0.5);
    glow.blendMode = "add";
    glow.tint = 0xffa64a;
    glow.position.set(0, -10);
    glow.scale.set(1.05, 0.72);
    glow.alpha = 0.55;
    c.addChild(glow);
    const shadow = new Sprite(store.shadow);
    shadow.anchor.set(0.5, 0.5);
    shadow.position.set(0, 2);
    shadow.scale.set(0.9, 0.5);
    shadow.alpha = 0.75;
    c.addChild(shadow);
    const sp = new Sprite(tex(FIRE_KEYS[0] ?? "fire_0"));
    applyKey(sp, "fire_0");
    c.addChild(sp);
    sc.fireViews.push({ sprite: sp, glow, phase: index * 1.37 });
    return c;
  }

  function buildInteriorStatic(sc: SceneObjects, state: RunState): void {
    const interior = state.interior;
    if (!interior) return;
    const w = interior.width;
    const h = interior.height;

    // Rug sized/centred on the sim's mat layout (one row for 1–3 players, two rows for 4–6).
    {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let mats = 0;
      for (const p of state.penguins) {
        const mat = interior.mats[p.id];
        if (!mat) continue;
        const mp = groundToScreen(mat.x, mat.y + 0.22);
        minX = Math.min(minX, mp.x);
        maxX = Math.max(maxX, mp.x);
        minY = Math.min(minY, mp.y);
        maxY = Math.max(maxY, mp.y);
        mats++;
      }
      const rug = new Sprite(tex("room_rug"));
      applyKey(rug, "room_rug");
      if (mats > 0) {
        rug.position.set((minX + maxX) / 2, (minY + maxY) / 2 - 4);
        // room_rug is 140×70 px at scale 1: pad the mat bounds and stretch to cover them.
        const spanX = maxX - minX;
        const spanY = maxY - minY;
        rug.scale.set(Math.max(1.42, (spanX + 150) / 140), Math.max(1.3, (spanY + 104) / 70));
      } else {
        const p = groundToScreen(w / 2, 4.6);
        rug.position.set(p.x, p.y);
        rug.scale.set(1.42, 1.32);
      }
      sc.decoLayer.addChild(rug);
    }
    // Spawn mats in each penguin's accent colour.
    for (const p of state.penguins) {
      const mat = interior.mats[p.id];
      if (!mat) continue;
      const key =
        ROOM_MAT_KEYS[(p.colorIndex + ROOM_MAT_KEYS.length) % ROOM_MAT_KEYS.length] ?? "mat_0";
      const sp = new Sprite(tex(key));
      applyKey(sp, key);
      const mp = groundToScreen(mat.x, mat.y + 0.22);
      sp.position.set(mp.x, mp.y);
      sp.alpha = 0.96;
      sc.decoLayer.addChild(sp);
    }
    // TOP exit mat: warm gold/orange glow, rotated 180° so the arrow points up/out toward the
    // top wall. Its glow pulses harder while the party gathers / the countdown is running.
    {
      const exit = interior.exit;
      const p = groundToScreen(exit.x + exit.w / 2, exit.y + exit.h / 2);
      const halo = new Sprite(store.glow);
      halo.anchor.set(0.5, 0.5);
      halo.blendMode = "add";
      halo.tint = 0xffb347;
      halo.position.set(p.x, p.y - 2);
      halo.scale.set(2.05, 1.2);
      halo.alpha = 0.36;
      sc.decoLayer.addChild(halo);
      sc.interiorExitGlow = halo;
      const warm = new Sprite(store.glow);
      warm.anchor.set(0.5, 0.5);
      warm.blendMode = "add";
      warm.tint = 0xffe08a;
      warm.position.set(p.x, p.y - 2);
      warm.scale.set(1.0, 0.58);
      warm.alpha = 0.32;
      sc.decoLayer.addChild(warm);
      sc.interiorExitGlowWarm = warm;
      const dm = new Sprite(tex("door_mat"));
      applyKey(dm, "door_mat");
      dm.position.set(p.x, p.y);
      dm.rotation = Math.PI;
      dm.scale.set(1.22);
      dm.tint = 0xffe6b6;
      sc.decoLayer.addChild(dm);
    }
    // BOTTOM entry mat: friendly teal + rose glow, rotated 180° so the arrow points inward/up
    // into the room. Marks where the party came in.
    {
      const entry = interior.entry;
      const p = groundToScreen(entry.x, entry.y);
      const halo = new Sprite(store.glow);
      halo.anchor.set(0.5, 0.5);
      halo.blendMode = "add";
      halo.tint = 0x5fe8d8;
      halo.position.set(p.x, p.y - 2);
      halo.scale.set(2.3, 1.35);
      halo.alpha = 0.3;
      sc.decoLayer.addChild(halo);
      sc.interiorEntryGlow = halo;
      const rose = new Sprite(store.glow);
      rose.anchor.set(0.5, 0.5);
      rose.blendMode = "add";
      rose.tint = 0xff9ad6;
      rose.position.set(p.x, p.y - 2);
      rose.scale.set(1.15, 0.65);
      rose.alpha = 0.2;
      sc.decoLayer.addChild(rose);
      sc.interiorEntryGlowRose = rose;
      const dm = new Sprite(tex("door_mat"));
      applyKey(dm, "door_mat");
      dm.position.set(p.x, p.y);
      dm.rotation = Math.PI;
      dm.scale.set(1.22);
      dm.tint = 0xbef4ee;
      sc.decoLayer.addChild(dm);
    }
    // Back walls along the two far edges of the room (each panel spans 2 tiles).
    const addWall = (gx: number, gy: number): void => {
      const sp = new Sprite(tex("room_wall"));
      applyKey(sp, "room_wall");
      const p = groundToScreen(gx, gy);
      sp.position.set(p.x, p.y);
      sc.decoLayer.addChild(sp);
    };
    for (let x = 1; x < w; x += 2) addWall(x, -0.12);
    let lastY = 0;
    for (let y = 1; y < h - 1; y += 2) {
      addWall(-0.12, y);
      lastY = y;
    }
    if (lastY + 1 < h) addWall(-0.12, h - 0.5);

    // Cosy lanterns: corners, flanking the top exit mat (warm) and the bottom entry mat (cool).
    const lanternSpots: [number, number][] = [
      [0.85, 0.85],
      [w - 0.85, 0.85],
      [0.85, h - 0.85],
      [w - 0.85, h - 0.85],
      [1.0, 4.5],
      [3.95, 4.5],
      [9.85, 10.02],
      [13.8, 10.02],
    ];
    for (let i = 0; i < lanternSpots.length; i++) {
      const spot = lanternSpots[i];
      if (!spot) continue;
      const c = new Container();
      const shadow = new Sprite(store.shadow);
      shadow.anchor.set(0.5, 0.5);
      shadow.position.set(0, 1);
      shadow.scale.set(0.9, 0.5);
      shadow.alpha = 0.65;
      c.addChild(shadow);
      const glow = new Sprite(store.glow);
      glow.anchor.set(0.5, 0.5);
      glow.blendMode = "add";
      // The last two lanterns flank the bottom entry mat with a cooler teal-rose light.
      glow.tint = i >= 6 ? 0x9ff0e8 : 0xffc46b;
      glow.position.set(0, -30);
      glow.scale.set(0.95, 0.95);
      glow.alpha = 0.4;
      c.addChild(glow);
      sc.flickerGlows.push({
        sprite: glow,
        base: 0.36,
        amp: 0.08,
        speed: 4.6 + i * 0.7,
        phase: i * 1.9,
      });
      const sp = new Sprite(tex("lantern"));
      applyKey(sp, "lantern");
      c.addChild(sp);
      addStaticProp(sc, c, spot[0], spot[1], 0.01);
    }
  }

  function computeCorridor(
    state: RunState,
  ): { cx: number; cy: number; nx: number; ny: number } | null {
    const a = state.layout.start;
    const b = state.layout.igloo;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    return {
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
      nx: -dy / len,
      ny: dx / len,
    };
  }

  function r1(n: number): number {
    return Math.round(n * 10) / 10;
  }

  function layoutSignature(state: RunState, mode: StageMode): string {
    const l = state.layout;
    const fires = l.fires.map((f) => `${r1(f.x)},${r1(f.y)}`).join(";");
    const shelters = l.shelters.map((f) => `${r1(f.x)},${r1(f.y)}`).join(";");
    const bossFires = (state.bossFires ?? []).map((f) => `${r1(f.x)},${r1(f.y)}`).join(";");
    const fc = l.fieldChest ? `${r1(l.fieldChest.x)},${r1(l.fieldChest.y)}` : "-";
    return [
      mode,
      state.phase,
      state.leg,
      l.seed,
      r1(l.start.x),
      r1(l.start.y),
      r1(l.igloo.x),
      r1(l.igloo.y),
      r1(l.door.x),
      r1(l.door.y),
      fires,
      shelters,
      fc,
      bossFires,
      state.wrecks.length,
    ].join("|");
  }

  function rebuildLayout(sc: SceneObjects, state: RunState, mode: StageMode): void {
    layoutSig = layoutSignature(state, mode);
    clearStatic(sc);
    clearDeco(sc);
    corridor = computeCorridor(state);
    if (mode === "interior") {
      buildInteriorStatic(sc, state);
    } else {
      buildFieldStatic(sc, state, mode);
    }
  }

  // -------------------------------------------------------------------------
  // Ground tiles
  // -------------------------------------------------------------------------

  /**
   * Picks a pooled tile variant: 0..3 = tile_snow_0..3, 4..5 = tile_ice_0..1.
   * Ice shows up only as sparse tiles inside occasional 3×3 patches (a little more often
   * toward the corridor edges / far storm), never as a uniform field of cyan diamonds.
   */
  function pickFieldTileCode(gx: number, gy: number, seed: number): number {
    const hIce = hash2(gx, gy, seed ^ 0x5bd1e995);
    const hIdx = hash2(gx + 101, gy - 57, seed ^ 0x1b873593);
    let iceChance = 0.003;
    if (corridor) {
      const lat = Math.abs(
        (gx + 0.5 - corridor.cx) * corridor.nx + (gy + 0.5 - corridor.cy) * corridor.ny,
      );
      if (lat > 30) iceChance = 0.03;
      else if (lat > 22) iceChance = 0.012;
    }
    const patch = hash2(Math.floor(gx / 3), Math.floor(gy / 3), seed ^ 0x51ed270b);
    if (patch > 0.86) iceChance += 0.24;
    const snowCount = SNOW_TILE_KEYS.length;
    if (hIce < iceChance) {
      return snowCount + (Math.floor(hIdx * ICE_TILE_KEYS.length) % ICE_TILE_KEYS.length);
    }
    return Math.floor(hIdx * snowCount) % snowCount;
  }

  function updateGround(
    sc: SceneObjects,
    state: RunState,
    mode: StageMode,
    panes: readonly SplitPane[],
  ): void {
    // Snow base under the tiles covers cracks and every pane's view. Inside the igloo it
    // becomes a dark night-indigo surround so the cosy room pops.
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pane of panes) {
      const r = pane.rect;
      const cam = pane.cam;
      const corners = [
        screenToWorld(0, 0, cam, r.w, r.h),
        screenToWorld(r.w, 0, cam, r.w, r.h),
        screenToWorld(r.w, r.h, cam, r.w, r.h),
        screenToWorld(0, r.h, cam, r.w, r.h),
      ];
      for (const c of corners) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
      maxX = 1;
      minY = 0;
      maxY = 1;
    }
    minX -= 128;
    minY -= 128;
    maxX += 128;
    maxY += 128;
    sc.groundBase.position.set(minX, minY);
    sc.groundBase.scale.set(Math.max(1, maxX - minX) / 4, Math.max(1, maxY - minY) / 4);
    const isInterior = mode === "interior";
    sc.groundBase.tint = isInterior ? 0x18234f : FIELD_GROUND_BASE_TINT;
    // Moonlit multiply overlay over the snow tiles only (field / collapse / boss / results).
    sc.groundNight.visible = !isInterior;
    if (!isInterior) {
      sc.groundNight.position.set(minX, minY);
      sc.groundNight.scale.set(Math.max(1, maxX - minX) / 4, Math.max(1, maxY - minY) / 4);
    }

    if (mode === "interior") {
      if (sc.tilesMode !== "room") {
        for (let i = 0; i < sc.activeFieldTiles; i++) {
          const t = sc.fieldTiles[i];
          if (t) t.visible = false;
        }
        sc.activeFieldTiles = 0;
        sc.tileHolder.visible = false;
        sc.roomFloor.visible = true;
        sc.roomBase.visible = true;
        sc.tilesMode = "room";
      }
      return;
    }

    if (sc.tilesMode !== "field") {
      sc.roomFloor.visible = false;
      sc.roomBase.visible = false;
      sc.tileHolder.visible = true;
      sc.tilesMode = "field";
    }

    // Pool tiles over each pane's visible ground rect separately (deduplicated), so two
    // split panes far apart never waste the tile budget on the empty space between them.
    let minZoom = Infinity;
    for (const pane of panes) minZoom = Math.min(minZoom, pane.cam.zoom);
    if (!Number.isFinite(minZoom)) minZoom = 1;
    const coarse = minZoom < 0.72;
    const step = coarse ? 2 : 1;
    const tileScale = TILE_OVERLAP_SCALE * step;
    const seed = state.layout.seed ^ Math.imul(state.layout.leg, 0x9e3779b1);
    let count = 0;
    const seenTiles = new Set<string>();

    outer: for (const pane of panes) {
      const r = pane.rect;
      const rect = visibleGroundRect(pane.cam, r.w, r.h, 1);
      const x0 = Math.floor(Math.floor(rect.minX) / step) * step;
      const x1 = Math.ceil(rect.maxX);
      const y0 = Math.floor(Math.floor(rect.minY) / step) * step;
      const y1 = Math.ceil(rect.maxY);
      for (let gy = y0; gy <= y1; gy += step) {
        for (let gx = x0; gx <= x1; gx += step) {
          const tileKey = `${gx},${gy}`;
          if (seenTiles.has(tileKey)) continue;
          seenTiles.add(tileKey);
          if (count >= MAX_FIELD_TILES) break outer;
          let sprite = sc.fieldTiles[count];
          if (!sprite) {
            sprite = new Sprite(tex("tile_snow_0"));
            sprite.anchor.set(0.5, 0.5);
            sc.tileHolder.addChild(sprite);
            sc.fieldTiles.push(sprite);
          }
          if (sprite.scale.x !== tileScale) sprite.scale.set(tileScale);
          const code = pickFieldTileCode(
            coarse ? Math.floor(gx / step) : gx,
            coarse ? Math.floor(gy / step) : gy,
            seed,
          );
          const texture = sc.fieldTileTextures[code] ?? tex("tile_snow_0");
          if (sprite.texture !== texture) sprite.texture = texture;
          const tint = sc.fieldTileTints[code] ?? 0xffffff;
          if (sprite.tint !== tint) sprite.tint = tint;
          const p = groundToScreen(gx + step * 0.5, gy + step * 0.5);
          sprite.position.set(p.x, p.y);
          sprite.visible = true;
          count++;
        }
      }
    }
    for (let i = count; i < sc.activeFieldTiles; i++) {
      const t = sc.fieldTiles[i];
      if (t) t.visible = false;
    }
    sc.activeFieldTiles = count;
  }

  // -------------------------------------------------------------------------
  // Static prop animation + ambient FX
  // -------------------------------------------------------------------------

  function animateStatic(sc: SceneObjects, state: RunState, mode: StageMode, dt: number): void {
    for (const f of sc.fireViews) {
      const key = FIRE_KEYS[Math.floor(animTime * 8 + f.phase) % FIRE_KEYS.length] ?? "fire_0";
      if (f.sprite.texture !== tex(key)) applyKey(f.sprite, key);
      const pulse = 1 + Math.sin(animTime * 9 + f.phase) * 0.05;
      f.sprite.scale.set(1, 0.98 + 0.05 * pulse);
      f.glow.alpha =
        0.56 +
        0.13 * Math.sin(animTime * 11 + f.phase) +
        0.06 * Math.sin(animTime * 17 + f.phase * 2);
      f.glow.scale.set(1.0 + 0.06 * Math.sin(animTime * 8 + f.phase), 0.7);
    }
    for (const fl of sc.flickerGlows) {
      const wobble =
        0.6 * Math.sin(animTime * fl.speed + fl.phase) +
        0.4 * Math.sin(animTime * fl.speed * 1.73 + fl.phase * 2.3);
      fl.sprite.alpha = Math.max(0, fl.base + fl.amp * wobble);
    }

    // Interior mats: top exit mat glows warmer/stronger as penguins gather & the countdown
    // runs; bottom entry mat softly pulses teal/rose with rising sparkles.
    if (mode === "interior" && state.interior) {
      const interior = state.interior;
      const ex = interior.exit;
      let inExit = 0;
      for (const p of state.penguins) {
        if (p.x >= ex.x && p.x <= ex.x + ex.w && p.y >= ex.y && p.y <= ex.y + ex.h) inExit++;
      }
      const ratio = state.penguins.length > 0 ? inExit / state.penguins.length : 0;
      const running = interior.exitRunning ? 1 : 0;
      const boost = clamp(ratio + running * 0.6, 0, 1.6);
      const pulse = 0.5 + 0.5 * Math.sin(animTime * (3 + 2.5 * ratio));
      if (sc.interiorExitGlow) {
        sc.interiorExitGlow.alpha = clamp(0.3 + 0.22 * boost + 0.1 * pulse, 0, 0.92);
        sc.interiorExitGlow.scale.set(2.05 + 0.35 * boost + 0.12 * pulse, 1.2 + 0.22 * boost);
      }
      if (sc.interiorExitGlowWarm) {
        sc.interiorExitGlowWarm.alpha = clamp(0.28 + 0.3 * boost + 0.12 * pulse, 0, 0.95);
        sc.interiorExitGlowWarm.scale.set(1.0 + 0.2 * boost + 0.08 * pulse, 0.58 + 0.1 * boost);
      }
      if (sc.interiorEntryGlow) {
        const ep = 0.5 + 0.5 * Math.sin(animTime * 2.4 + 0.6);
        sc.interiorEntryGlow.alpha = 0.24 + 0.12 * ep;
        sc.interiorEntryGlow.scale.set(2.25 + 0.12 * ep, 1.32 + 0.08 * ep);
      }
      if (sc.interiorEntryGlowRose) {
        const rp = 0.5 + 0.5 * Math.sin(animTime * 2.0 + 2.1);
        sc.interiorEntryGlowRose.alpha = 0.16 + 0.12 * rp;
      }
      if (dt > 0) {
        sc.entryMotesTimer -= dt;
        let guard = 0;
        while (sc.entryMotesTimer <= 0 && guard++ < 4) {
          sc.entryMotesTimer += 0.17;
          const a = fxRng() * TAU;
          const r = Math.sqrt(fxRng()) * 1.15;
          const gp = groundToScreen(
            interior.entry.x + Math.cos(a) * r,
            interior.entry.y + Math.sin(a) * r * 0.8,
          );
          sc.particles.emit({
            x: gp.x,
            y: gp.y - 8,
            count: 1,
            colors: [0x8ff7e4, 0xffb8e6, 0xffffff],
            speedMin: 12,
            speedMax: 30,
            angle: -Math.PI / 2,
            spread: 0.5,
            lifeMin: 0.9,
            lifeMax: 1.6,
            sizeMin: 0.22,
            sizeMax: 0.42,
            gravity: -12,
            drag: 0.6,
            texture: "star",
            additive: true,
            alpha: 0.85,
            spin: 2.2,
          });
        }
        sc.exitMotesTimer -= dt;
        guard = 0;
        const interval = running ? 0.09 : 0.2;
        while (sc.exitMotesTimer <= 0 && guard++ < 5) {
          sc.exitMotesTimer += interval;
          const gp = groundToScreen(
            ex.x + ex.w * (0.18 + 0.64 * fxRng()),
            ex.y + ex.h * (0.28 + 0.5 * fxRng()),
          );
          sc.particles.emit({
            x: gp.x,
            y: gp.y - 4,
            count: 1,
            colors: [0xffe08a, 0xffb347, 0xffffff],
            speedMin: 14,
            speedMax: 34,
            angle: -Math.PI / 2,
            spread: 0.45,
            lifeMin: 0.8,
            lifeMax: 1.4,
            sizeMin: 0.22,
            sizeMax: 0.4,
            gravity: -10,
            drag: 0.6,
            texture: "dot",
            additive: true,
            alpha: 0.85,
            grow: 0.5,
          });
        }
      }
    }

    if (sc.entryRing && sc.entryGlow) {
      const pulse = 0.5 + 0.5 * Math.sin(animTime * 4.2);
      const tint = mixColor(FIRE, 0x7ff5e6, pulse);
      sc.entryRing.tint = tint;
      sc.entryRing.alpha = 0.72 + 0.22 * pulse;
      sc.entryRing.scale.set(0.96 + 0.05 * pulse, 0.94 + 0.05 * pulse);
      sc.entryGlow.tint = tint;
      sc.entryGlow.alpha = 0.22 + 0.2 * pulse;
      sc.entryGlow.scale.set(1.7 + 0.2 * pulse, 0.85 + 0.08 * pulse);
    }
    if (mode === "collapse" && sc.iglooRoot) {
      const k = collapseProgress(state.collapseTimer, COLLAPSE_TIME);
      if (!sc.shatterTriggered && k >= COLLAPSE_SHATTER_PROGRESS) {
        triggerIglooShatter(sc, state);
      }
      if (!sc.shatterTriggered) {
        // Intact igloo wobbles with steadily growing intensity before the break.
        const wob = clamp(k / COLLAPSE_SHATTER_PROGRESS, 0, 1);
        sc.iglooRoot.rotation = Math.sin(animTime * 46) * (0.007 + 0.028 * wob);
        sc.iglooRoot.position.x = sc.iglooBaseX + Math.sin(animTime * 63) * (0.6 + 2.6 * wob);
        sc.iglooRoot.position.y =
          sc.iglooBaseY + Math.abs(Math.sin(animTime * 38)) * (0.4 + 1.3 * wob);
      } else {
        // Wreck revealed: short cute pop/squash settle, damped wobble.
        sc.shatterElapsed += dt;
        const s = clamp(sc.shatterElapsed / 0.24, 0, 1);
        const settle = easeOutCubic(s);
        const bounce = Math.sin(Math.PI * clamp(sc.shatterElapsed / 0.28, 0, 1));
        if (sc.iglooWreckSprite) {
          sc.iglooWreckSprite.scale.set(
            0.9 + 0.1 * settle - 0.035 * bounce,
            0.9 + 0.1 * settle + 0.05 * bounce,
          );
        }
        const fade = 1 - settle;
        sc.iglooRoot.rotation = Math.sin(animTime * 52) * 0.028 * fade;
        sc.iglooRoot.position.x = sc.iglooBaseX + Math.sin(animTime * 70) * 2.0 * fade;
        sc.iglooRoot.position.y = sc.iglooBaseY + Math.abs(Math.sin(animTime * 44)) * 1.1 * fade;
      }
    }

    // Fire embers + occasional smoke.
    const fires =
      mode === "boss" && state.bossFires
        ? state.bossFires
        : mode === "interior"
          ? []
          : state.layout.fires;
    if (fires.length > 0 && dt > 0) {
      sc.fireFxTimer -= dt;
      let guard = 0;
      while (sc.fireFxTimer <= 0 && guard++ < 6) {
        sc.fireFxTimer += 0.075;
        const f = fires[Math.floor(fxRng() * fires.length)] ?? fires[0];
        if (!f) break;
        const p = groundToScreen(f.x, f.y);
        sc.particles.emit({
          x: p.x - 5 + fxRng() * 10,
          y: p.y - 14 - fxRng() * 7,
          count: 1,
          colors: [FIRE, FIRE_DEEP, GOLD],
          speedMin: 20,
          speedMax: 56,
          angle: -Math.PI / 2,
          spread: 0.7,
          lifeMin: 0.45,
          lifeMax: 0.95,
          sizeMin: 0.28,
          sizeMax: 0.5,
          gravity: -26,
          drag: 0.5,
          texture: "dot",
          additive: true,
          alpha: 0.95,
        });
        if (fxRng() < 0.38) {
          sc.particles.emit({
            x: p.x,
            y: p.y - 26,
            count: 1,
            colors: [0x8f9fc8, 0xa8b6dc],
            speedMin: 10,
            speedMax: 26,
            angle: -Math.PI / 2,
            spread: 0.45,
            lifeMin: 0.9,
            lifeMax: 1.6,
            sizeMin: 0.5,
            sizeMax: 0.9,
            gravity: -18,
            drag: 0.4,
            texture: "dot",
            alpha: 0.22,
            grow: 1.5,
          });
        }
      }
    }

    // Cosy igloo chimney smoke (calmer near-igloo cue).
    if ((mode === "field" || mode === "collapse" || mode === "results") && dt > 0) {
      sc.iglooTimer -= dt;
      if (sc.iglooTimer <= 0) {
        sc.iglooTimer = 0.42;
        const ig = groundToScreen(state.layout.igloo.x, state.layout.igloo.y);
        sc.particles.emit({
          x: ig.x + 10,
          y: ig.y - 74,
          count: 1,
          colors: [0xb8c6ea, 0xd2dcf5],
          speedMin: 10,
          speedMax: 24,
          angle: -Math.PI / 2 - 0.35,
          spread: 0.3,
          lifeMin: 1.1,
          lifeMax: 1.9,
          sizeMin: 0.5,
          sizeMax: 0.95,
          gravity: -14,
          drag: 0.35,
          texture: "dot",
          alpha: 0.2,
          grow: 1.7,
        });
      }
    }

    // Boss charge trail.
    if (mode === "boss" && state.boss && state.boss.state === "charge" && dt > 0) {
      sc.bossChargeTimer -= dt;
      while (sc.bossChargeTimer <= 0) {
        sc.bossChargeTimer += 0.035;
        const b = state.boss;
        const p = groundToScreen(b.x, b.y);
        const dir = castDir(Math.atan2(b.actionDirY, b.actionDirX) + Math.PI);
        sc.particles.emit({
          x: p.x + (fxRng() - 0.5) * 60,
          y: p.y - 20 - fxRng() * 60,
          count: 2,
          colors: [SNOW_WHITE, SNOW_BLUE, 0x8ea6dc],
          speedMin: 40,
          speedMax: 150,
          angle: Math.atan2(dir.y, dir.x),
          spread: 0.5,
          lifeMin: 0.3,
          lifeMax: 0.6,
          sizeMin: 0.5,
          sizeMax: 0.95,
          drag: 1.5,
          texture: "dot",
          alpha: 0.7,
          grow: 1.1,
        });
      }
    }
  }

  /** Mid-collapse break: swap the intact igloo + door for the wreck and burst ice/snow. */
  function triggerIglooShatter(sc: SceneObjects, state: RunState): void {
    sc.shatterTriggered = true;
    sc.shatterElapsed = 0;
    for (const part of sc.iglooIntactParts) part.visible = false;
    if (sc.iglooWreckSprite) {
      sc.iglooWreckSprite.visible = true;
      sc.iglooWreckSprite.scale.set(0.9, 0.9);
    }
    if (sc.iglooRoot) {
      // Match the depth at which the persistent wreck renders on the next field leg.
      sc.iglooRoot.zIndex = state.layout.igloo.x + state.layout.igloo.y;
    }
    const p = groundToScreen(state.layout.igloo.x, state.layout.igloo.y);
    flash = Math.max(flash, 0.16);
    flashColor = 0xe6f2ff;
    shake = Math.max(shake, 0.34);
    sc.rings.emit({
      x: p.x,
      y: p.y - 8,
      color: SNOW_WHITE,
      r0: 20,
      r1: 170,
      life: 0.6,
      width: 5,
      alpha: 0.85,
      fill: 0.08,
    });
    sc.rings.emit({
      x: p.x,
      y: p.y - 8,
      color: 0xbfefff,
      r0: 8,
      r1: 110,
      life: 0.45,
      width: 3,
      alpha: 0.8,
    });
    sc.particles.emit({
      x: p.x,
      y: p.y - 34,
      count: 30,
      colors: [SNOW_WHITE, SNOW_BLUE, 0x8ea6dc, ICE, 0xffffff],
      speedMin: 80,
      speedMax: 330,
      angle: -Math.PI / 2,
      spread: 1.35,
      lifeMin: 0.45,
      lifeMax: 0.95,
      sizeMin: 0.45,
      sizeMax: 1.0,
      gravity: 420,
      spin: 8,
      texture: "shard",
    });
    sc.particles.emit({
      x: p.x,
      y: p.y - 32,
      count: 20,
      colors: [SNOW_WHITE, 0xffffff, SNOW_BLUE],
      speedMin: 50,
      speedMax: 230,
      angle: 0,
      spread: Math.PI,
      lifeMin: 0.45,
      lifeMax: 0.95,
      sizeMin: 0.6,
      sizeMax: 1.35,
      drag: 1.2,
      texture: "dot",
      alpha: 0.55,
      grow: 1.5,
    });
    sc.particles.emit({
      x: p.x,
      y: p.y - 36,
      count: 10,
      colors: [0xffffff, 0xbfefff, GOLD],
      speedMin: 70,
      speedMax: 220,
      angle: 0,
      spread: Math.PI,
      lifeMin: 0.4,
      lifeMax: 0.8,
      sizeMin: 0.4,
      sizeMax: 0.8,
      drag: 1.4,
      texture: "star",
      spin: 5,
      alpha: 0.9,
    });
  }

  function collapseAmbient(sc: SceneObjects, state: RunState, dt: number, progress: number): void {
    const p = groundToScreen(state.layout.igloo.x, state.layout.igloo.y);
    sc.collapseDebrisTimer -= dt;
    let guard = 0;
    while (sc.collapseDebrisTimer <= 0 && guard++ < 5) {
      sc.collapseDebrisTimer += 0.07 - 0.03 * progress;
      const count = 1 + Math.floor(progress * 2.5);
      sc.particles.emit({
        x: p.x + (fxRng() - 0.5) * 78,
        y: p.y - 28 - fxRng() * 48,
        count,
        colors: [SNOW_WHITE, SNOW_BLUE, 0x8ea6dc, ICE],
        speedMin: 70,
        speedMax: 270,
        angle: -Math.PI / 2,
        spread: 1.3,
        lifeMin: 0.35,
        lifeMax: 0.8,
        sizeMin: 0.45,
        sizeMax: 0.95,
        gravity: 420,
        spin: 8,
        texture: "shard",
      });
      if (fxRng() < 0.6) {
        sc.particles.emit({
          x: p.x + (fxRng() - 0.5) * 84,
          y: p.y - 24 - fxRng() * 30,
          count: 2,
          colors: [SNOW_WHITE, 0xdbe7ff],
          speedMin: 40,
          speedMax: 180,
          angle: 0,
          spread: Math.PI,
          lifeMin: 0.45,
          lifeMax: 0.9,
          sizeMin: 0.6,
          sizeMax: 1.2,
          drag: 1.2,
          texture: "dot",
          alpha: 0.45,
          grow: 1.4,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Penguin views
  // -------------------------------------------------------------------------

  function createPenguinView(sc: SceneObjects, p: Penguin): PenguinView {
    const accent = COLORS[p.colorIndex] ?? COLORS[0];
    const root = new Container();
    // Frost halo on the snow around the penguin (only shown near critical cold).
    const halo = new Sprite(store.ring);
    halo.anchor.set(0.5, 0.5);
    halo.position.set(0, 2);
    halo.tint = 0x9fe8ff;
    halo.blendMode = "add";
    halo.scale.set(0.42, 0.38);
    halo.alpha = 0;
    halo.visible = false;
    const shadow = new Sprite(store.shadow);
    shadow.anchor.set(0.5, 0.5);
    shadow.position.set(0, 1);
    shadow.scale.set(0.62, 0.55);
    shadow.alpha = 0.85;
    const ring = new Sprite(store.ring);
    ring.anchor.set(0.5, 0.5);
    ring.position.set(0, 2);
    ring.tint = accent;
    ring.alpha = 0.55;
    ring.scale.set(0.38);

    // Ice crystals at the feet, drawn once and scaled/alpha'd continuously by cold tier.
    const crystals = new Container();
    {
      const cg = new Graphics();
      const shards: readonly (readonly [number, number, number, number, number])[] = [
        // x, y, width, height, lean (scaled to the 32px Fable penguin)
        [-13, 2, 4, 11, -2],
        [-9, 4, 3, 7, 1],
        [10, 2, 4, 12, 1],
        [14, 4, 3, 7, -1],
        [-5, 5, 3, 5, -1],
        [3, 5, 3, 5, 1],
        [-8, 6, 2, 4, -1],
        [7, 6, 2, 4, 1],
      ];
      for (const [x, y, w, h, lean] of shards) {
        cg.ellipse(x, y + 1, w * 2.0, 2.0).fill({ color: 0xcfe6ff, alpha: 0.34 });
        cg.poly([x - w / 2, y, x + lean, y - h, x + w / 2, y])
          .fill({ color: 0xaeeeff, alpha: 0.97 })
          .stroke({ width: 1.0, color: 0x153470, alpha: 0.9 });
        cg.moveTo(x + lean * 0.3, y - h * 0.2)
          .lineTo(x + lean * 0.85, y - h * 0.82)
          .stroke({ width: 1.0, color: 0xffffff, alpha: 0.92 });
      }
      crystals.addChild(cg);
    }
    crystals.visible = false;

    const rig = new Container();
    const body = new Sprite(tex("penguin_idle_0"));
    applyKey(body, "penguin_idle_0");
    rig.addChild(body);
    const gear: Sprite[] = [];
    for (let i = 0; i < GEAR_ORDER.length; i++) {
      const g = new Sprite(tex("gear_bobble_beanie"));
      g.visible = false;
      rig.addChild(g);
      gear.push(g);
    }
    const frost = new Sprite(tex("penguin_frost_overlay"));
    applyKey(frost, "penguin_frost_overlay");
    frost.visible = false;
    rig.addChild(frost);

    const marker = new Graphics();
    marker
      .poly([-3, -3, 3, -3, 0, 2])
      .fill({ color: accent })
      .stroke({ width: 1.4, color: INK, alpha: 0.9 });
    marker.position.set(0, -44);
    marker.visible = false;

    const thaw = new Graphics();
    thaw.visible = false;

    const label = new Text({
      text: (p.name || "Penguin").slice(0, 12),
      anchor: { x: 0.5, y: 1 },
      resolution: 2,
      style: {
        fontFamily: 'ui-monospace, "Cascadia Mono", Consolas, monospace',
        fontSize: 12,
        fontWeight: "bold",
        fill: hexColor(accent),
        stroke: { color: "#060a1c", width: 3 },
        letterSpacing: 0.4,
      },
    });
    label.position.set(0, -40);

    // Wind-blown scarf tails (redrawn each frame behind the body when wind is active).
    const scarf = new Graphics();
    scarf.visible = false;

    root.addChild(halo, shadow, ring, crystals, scarf, rig, marker, thaw, label);
    sc.propsLayer.addChild(root);

    return {
      root,
      halo,
      shadow,
      ring,
      crystals,
      scarf,
      rig,
      body,
      gear,
      gearKeys: GEAR_ORDER.map(() => null),
      frost,
      marker,
      thaw,
      label,
      accent,
      flip: 1,
      lastX: p.x,
      lastY: p.y,
      moving: 0,
      breathTimer: 0.25 + (p.id % 5) * 0.17,
      windSprayTimer: 0.04 + (p.id % 5) * 0.06,
      frameKey: "penguin_idle_0",
    };
  }

  function updatePenguins(
    sc: SceneObjects,
    state: RunState,
    cam: CameraPose,
    dt: number,
    localSet: Set<number>,
    mode: StageMode,
    wparams: WeatherParams,
  ): void {
    const seen = new Set<number>();
    const byId = new Map<number, Penguin>();
    for (const p of state.penguins) byId.set(p.id, p);
    const labelScale = 1 / Math.max(0.75, cam.zoom);
    // In the boss fight all penguins draw above the boss, adds and props so the local player
    // (accent ring + name) never disappears behind Big Frost.
    const zBoost = mode === "boss" ? 1000 : 0;
    // Wind tells (scarf tails, foot spray, breath) are active whenever the wind is non-zero
    // (interior wind = 0 → all off; field wind = igloo → players).
    const windMag = Math.hypot(wparams.windX, wparams.windY);
    const windActive = windMag >= 20;
    const windAngle = Math.atan2(wparams.windY, wparams.windX);
    const windUx = windActive ? wparams.windX / windMag : 0.894;
    const windUy = windActive ? wparams.windY / windMag : 0.447;
    const windNorm = clamp(windMag / 465, 0, 1);
    const storm01 = clamp(wparams.storm, 0, 1);
    for (const p of state.penguins) {
      seen.add(p.id);
      let v = sc.penguinViews.get(p.id);
      if (!v) {
        v = createPenguinView(sc, p);
        sc.penguinViews.set(p.id, v);
      }
      const view = v;
      const isLocal = localSet.has(p.id);
      const stage: ColdStage = coldStageOf(p);
      const carried = p.carriedBy !== null;
      const carrier = carried && p.carriedBy !== null ? byId.get(p.carriedBy) : undefined;
      const screen = groundToScreen(p.x, p.y);
      let px = screen.x;
      let py = screen.y;
      let depth = p.x + p.y;
      let scale = 1;
      if (carried) {
        // Carried frozen teammate: hoisted onto the carrier's back — offset up and to the
        // side away from the carrier's facing, and drawn BEHIND the carrier (lower zIndex)
        // so the carrier's face/torso and name stay fully readable.
        if (carrier) {
          const cs = groundToScreen(carrier.x, carrier.y);
          const carrierFace = carrier.facingX - carrier.facingY;
          const carrierFlip =
            carrierFace < -0.18
              ? -1
              : carrierFace > 0.18
                ? 1
                : (sc.penguinViews.get(carrier.id)?.flip ?? 1);
          px = cs.x - carrierFlip * 12;
          py = cs.y - 13;
          depth = carrier.x + carrier.y - 0.05;
          scale = 0.85;
        } else {
          py -= 10;
        }
      }
      view.root.visible = true;
      view.root.position.set(px, py);
      view.root.zIndex = depth + zBoost;
      view.root.scale.set(scale);

      // Walking detection: actual displacement between frames or a local move input.
      const moved = Math.hypot(p.x - view.lastX, p.y - view.lastY);
      const input = state.inputs?.[p.id];
      const inputMag = input ? Math.hypot(input.moveX, input.moveY) : 0;
      if (moved > 0.002 || inputMag > 0.15) view.moving = WALK_MEMORY;
      else view.moving = Math.max(0, view.moving - dt);
      view.lastX = p.x;
      view.lastY = p.y;

      // Facing flip from the projected facing vector.
      const faceScreenX = p.facingX - p.facingY;
      if (faceScreenX < -0.18) view.flip = -1;
      else if (faceScreenX > 0.18) view.flip = 1;

      const clock = animTime + p.id * 0.731;
      const activeCold = stage !== "downed" && stage !== "frozen" && stage !== "disconnected";
      const walking = view.moving > 0 && (stage === "calm" || stage === "chilly");
      const frameKey = pickPenguinFrameKey(stage, walking, clock);
      if (frameKey !== view.frameKey) {
        applyKey(view.body, frameKey);
        view.frameKey = frameKey;
      }

      // Continuous cold visuals (interpolated from the heat fraction — no pops at tier edges).
      const coldFrac = coldHeatFraction(p.heat, p.maxHeat);
      const coldVis = coldVisualFor(coldFrac);

      // Body tint + gentle shiver. Max horizontal amplitude 0.68 px (0.24 px vertical),
      // single low-frequency sine per axis; calm/chilly do not shiver at all.
      let tint = activeCold ? coldVis.tint : 0xffffff;
      let rootAlpha = 1;
      let bodyX = 0;
      let bodyY = 0;
      let bodyRot = 0;
      if (activeCold && coldVis.shiverAmp > 0) {
        bodyX = Math.sin(animTime * coldVis.shiverSpeed + p.id * 1.9) * coldVis.shiverAmp;
        bodyY = Math.sin(animTime * coldVis.shiverSpeedY + p.id * 1.3) * coldVis.shiverAmp * 0.35;
      }
      if (stage === "disconnected") {
        rootAlpha = 0.72;
        tint = 0x9aa6c8;
      }
      view.body.tint = tint;

      // Frost overlay fades in continuously from chilly → critical.
      const frostAlpha = activeCold ? coldVis.frostAlpha : 0;
      view.frost.visible = frostAlpha > 0.01;
      view.frost.alpha = frostAlpha * rootAlpha;

      // Attack lunge.
      const canAct = stage !== "downed" && stage !== "frozen" && stage !== "disconnected";
      if (canAct && p.attackAnimTimer > 0) {
        const k = clamp(p.attackAnimTimer / 0.25, 0, 1);
        const lunge = Math.sin((1 - k) * Math.PI);
        const dirX = faceScreenX;
        const dirY = (p.facingX + p.facingY) * 0.5;
        const len = Math.hypot(dirX, dirY) || 1;
        const isSkillet = p.attackAnimKind === "hot_skillet";
        bodyX += (dirX / len) * (isSkillet ? 9 : 5) * lunge;
        bodyY += (dirY / len) * (isSkillet ? 5 : 3) * lunge;
        if (isSkillet) bodyRot = Math.sin((1 - k) * Math.PI) * 0.3 * view.flip;
      }

      // Gear overlays (hidden for downed/frozen/disconnected).
      const showGear = canAct;
      for (let i = 0; i < GEAR_ORDER.length; i++) {
        const slot = GEAR_ORDER[i];
        const gs = view.gear[i];
        if (!gs || !slot) continue;
        const itemId = showGear ? p.equipped[slot] : null;
        const key = itemId ? `gear_${itemId}` : null;
        if (key !== view.gearKeys[i]) {
          view.gearKeys[i] = key;
          if (key) {
            applyKey(gs, key);
            gs.visible = true;
          } else {
            gs.visible = false;
          }
        }
      }

      view.rig.scale.x = view.flip;
      view.rig.position.set(bodyX, bodyY);
      view.rig.rotation = bodyRot;

      // Accent ring + shadow (hidden while carried — the carried penguin is not standing on
      // the snow, and its label/marker/indicator are suppressed so names never collide).
      view.ring.visible = !carried;
      view.shadow.visible = !carried;
      view.ring.tint = view.accent;
      view.ring.alpha = isLocal ? 0.82 : 0.4;
      view.ring.scale.set(isLocal ? 0.4 + 0.025 * Math.sin(animTime * 4 + p.id) : 0.34);
      view.shadow.alpha = 0.85;

      // Local player arrow marker.
      view.marker.visible = isLocal && !carried;
      if (isLocal && !carried)
        view.marker.position.set(0, -44 + Math.sin(animTime * 5 + p.id) * 1.2);

      // Thaw progress arc around downed penguins.
      if (stage === "downed" && p.thawProgress > 0.01) {
        const frac = clamp(p.thawProgress / THAW_TIME, 0, 1);
        const g = view.thaw;
        g.clear();
        g.visible = true;
        g.ellipse(0, -2, 31, 15).stroke({ width: 3.5, color: INK, alpha: 0.55 });
        const steps = Math.max(2, Math.ceil(frac * 40));
        for (let i = 0; i <= steps; i++) {
          const a = -Math.PI / 2 + (i / 40) * TAU;
          const x = Math.cos(a) * 31;
          const y = -2 + Math.sin(a) * 15;
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke({ width: 4, color: GOLD, alpha: 0.95 });
      } else if (view.thaw.visible) {
        view.thaw.visible = false;
        view.thaw.clear();
      }

      // Name label (suppressed while carried).
      view.label.visible = !carried;
      view.label.scale.set(labelScale);
      view.label.alpha = rootAlpha * (isLocal ? 1 : 0.88);

      // Root alpha applies to shadow/ring/rig/marker/thaw — set it on children instead.
      // Halo, crystals, scarf and label carry their own alpha and are handled separately.
      for (const child of view.root.children) {
        if (
          child === view.label ||
          child === view.halo ||
          child === view.crystals ||
          child === view.scarf
        ) {
          continue;
        }
        child.alpha = rootAlpha;
      }
      view.ring.alpha = (isLocal ? 0.82 : 0.4) * rootAlpha;
      view.shadow.alpha = 0.85 * rootAlpha;

      // Foot ice crystals: hidden through cold, grow 0→1 across freezing, full at critical.
      const crystalAmt = activeCold ? coldVis.crystals : 0;
      view.crystals.visible = crystalAmt > 0.01;
      if (view.crystals.visible) {
        view.crystals.alpha = clamp(crystalAmt * 1.15, 0, 1) * rootAlpha;
        view.crystals.scale.set(
          0.55 + 0.45 * crystalAmt,
          crystalAmt * (1 + 0.025 * Math.sin(animTime * 3.4 + p.id)),
        );
      }

      // Pale-cyan frost halo on the snow around the penguin — critical tier only.
      const haloAlpha = activeCold ? coldVis.haloAlpha : 0;
      view.halo.visible = haloAlpha > 0.01;
      if (view.halo.visible) {
        const pulse = 0.72 + 0.28 * Math.sin(animTime * 3.1 + p.id * 1.7);
        view.halo.alpha = haloAlpha * pulse * rootAlpha;
        const hs = 0.38 + 0.03 * Math.sin(animTime * 3.1 + p.id * 1.7);
        view.halo.scale.set(hs, hs * 0.86);
      }

      // --- Wind tells on the penguin model (only standing penguins, never when carried) ---
      const windTell = activeCold && !carried && windActive;
      if (windTell) {
        // 1) Wind-blown scarf ribbons: two thin accent tails streaming downwind from the
        //    neck/shoulder, drawn behind the body with a wavy, growing offset.
        const g = view.scarf;
        g.visible = true;
        g.alpha = clamp(0.55 + 0.25 * storm01, 0, 0.85) * rootAlpha;
        // Long enough to clear the body silhouette in every wind direction (incl. straight up).
        const tailLen = clamp(12 + windMag * 0.03, 12, 24);
        const neckX = view.flip * 4;
        const neckY = -19;
        const perpX = -windUy;
        const perpY = windUx;
        const ribbonColor = mixColor(view.accent, 0xf2f7ff, 0.45);
        const droopScale = 1.2 * (1 - clamp(-windUy, 0, 1) * 0.8);
        g.clear();
        for (let k = 0; k < 2; k++) {
          const startX = neckX + (k === 0 ? -1.5 : 2);
          const startY = neckY + (k === 0 ? 0 : -2);
          const segs = 7;
          const pts: number[] = [];
          for (let i = 0; i <= segs; i++) {
            const f = i / segs;
            const env = Math.sin(Math.min(1, f * 1.35) * Math.PI * 0.5);
            const wave =
              Math.sin(animTime * (7.5 + k * 1.6) + f * 5.4 - p.id * 1.3 + k * 1.1) *
              (0.6 + 1.8 * f) *
              env;
            pts.push(
              startX + windUx * tailLen * f + perpX * wave,
              startY + windUy * tailLen * f + perpY * wave + f * f * droopScale,
            );
          }
          g.poly(pts, false).stroke({
            width: 2.6,
            color: INK,
            alpha: 0.6,
            cap: "round",
            join: "round",
          });
          g.poly(pts, false).stroke({
            width: 1.8,
            color: ribbonColor,
            cap: "round",
            join: "round",
          });
          g.poly(pts, false).stroke({
            width: 0.8,
            color: 0xf7fbff,
            alpha: 0.85,
            cap: "round",
            join: "round",
          });
        }

        // 2) Snow spray kicked off the feet, carried along the wind vector.
        if (dt > 0) {
          view.windSprayTimer -= dt;
          if (view.windSprayTimer <= 0) {
            const interval = lerp(0.32, 0.2, storm01) * (0.85 + ((p.id * 7) % 5) * 0.07);
            view.windSprayTimer = interval;
            sc.particles.emit({
              x: px + (fxRng() - 0.5) * 16,
              y: py - 3 - fxRng() * 3,
              count: windMag > 240 ? 2 : 1,
              colors: [SNOW_WHITE, SNOW_BLUE, 0xffffff],
              speedMin: windMag * 0.4,
              speedMax: windMag * 0.85,
              angle: windAngle,
              spread: 0.32,
              lifeMin: 0.45,
              lifeMax: 0.8,
              sizeMin: 0.27,
              sizeMax: 0.56,
              drag: 0.8,
              texture: "dot",
              alpha: 0.62,
              grow: 0.9,
            });
          }
        }
      } else {
        if (view.scarf.visible) {
          view.scarf.visible = false;
          view.scarf.clear();
        }
        view.windSprayTimer = Math.min(view.windSprayTimer, 0.12);
      }

      // Breath puffs: cadence from the continuous cold model (none while calm);
      // puffs start tiny in chilly and grow/strengthen toward critical. With wind they are
      // carried downwind instead of rising straight up.
      if (activeCold && coldVis.breathInterval > 0 && dt > 0) {
        view.breathTimer -= dt;
        if (view.breathTimer <= 0) {
          const jitter = 0.92 + ((p.id % 3) * 0.06 + 0.04);
          view.breathTimer = coldVis.breathInterval * jitter;
          const c = coldVis.coldness;
          const dirX = faceScreenX;
          const dirY = (p.facingX + p.facingY) * 0.5;
          const len = Math.hypot(dirX, dirY) || 1;
          const bx = px + (dirX / len) * 10;
          const by = py - 22 + (dirY / len) * 4;
          const tiny = stage === "chilly" || stage === "shiver";
          const blow = windActive && !carried;
          const breathSpeedMin = blow ? 24 + 14 * windNorm : 6;
          const breathSpeedMax = blow ? 42 + 34 * windNorm : 14 + 6 * c;
          sc.particles.emit({
            x: bx,
            y: by,
            count: c > 0.55 ? 2 : 1,
            colors: c > 0.5 ? [0xdcf1ff, 0xffffff] : [0xe6f0ff],
            speedMin: breathSpeedMin,
            speedMax: breathSpeedMax,
            angle: blow
              ? windAngle + (fxRng() - 0.5) * 0.4
              : -Math.PI / 2 + (view.flip > 0 ? 0.25 : -0.25),
            spread: blow ? 0.22 : 0.4,
            lifeMin: 0.5,
            lifeMax: blow ? 0.75 : 0.85 + 0.2 * c,
            sizeMin: 0.24 + 0.2 * c,
            sizeMax: 0.42 + 0.4 * c,
            gravity: blow ? -2 : -10,
            drag: blow ? 0.7 : 1.2,
            texture: "dot",
            alpha: (tiny ? 0.38 : 0.48) + 0.3 * c,
            grow: 1.6,
          });
        }
      }
    }
    for (const [id, v] of sc.penguinViews) {
      if (!seen.has(id)) {
        v.root.visible = false;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Enemy views
  // -------------------------------------------------------------------------

  function createEnemyView(sc: SceneObjects): EnemyView {
    const root = new Container();
    root.visible = false;
    const shadow = new Sprite(store.shadow);
    shadow.anchor.set(0.5, 0.5);
    shadow.position.set(0, 1);
    shadow.scale.set(0.55, 0.38);
    shadow.alpha = 0.75;
    const glow = new Sprite(store.glow);
    glow.anchor.set(0.5, 0.5);
    glow.blendMode = "add";
    glow.position.set(0, -4);
    glow.scale.set(0.65, 0.45);
    glow.visible = false;
    const body = new Sprite(tex("flea_0"));
    applyKey(body, "flea_0");
    const orb = new Sprite(store.glow);
    orb.anchor.set(0.5, 0.5);
    orb.blendMode = "add";
    orb.tint = 0xbfefff;
    orb.position.set(0, -32);
    orb.scale.set(0.4);
    orb.visible = false;
    const chill = new Sprite(store.snowflake);
    chill.anchor.set(0.5, 0.5);
    chill.tint = 0x9fe8ff;
    chill.scale.set(0.55);
    chill.position.set(10, -20);
    chill.visible = false;
    const hp = new Graphics();
    root.addChild(shadow, glow, body, orb, chill, hp);
    sc.propsLayer.addChild(root);
    return {
      root,
      shadow,
      glow,
      body,
      orb,
      chill,
      hp,
      frameKey: "flea_0",
      lastX: 0,
      lastY: 0,
      flip: 1,
      barKey: "",
      wasTelegraph: false,
      seen: 0,
    };
  }

  function updateEnemies(sc: SceneObjects, state: RunState, dt: number): void {
    sc.frameToken++;
    const token = sc.frameToken;
    const penguinById = new Map<number, Penguin>();
    for (const p of state.penguins) penguinById.set(p.id, p);

    for (const e of state.enemies) {
      let v = sc.enemyViews.get(e.id);
      if (!v) {
        v = sc.enemyFree.pop() ?? createEnemyView(sc);
        sc.enemyViews.set(e.id, v);
      }
      v.seen = token;
      v.root.visible = true;
      const screen = groundToScreen(e.x, e.y);
      v.root.position.set(screen.x, screen.y);
      v.root.zIndex = e.x + e.y;

      // Facing: target direction when nearly stationary, else movement.
      const mvx = e.x - v.lastX;
      const mvy = e.y - v.lastY;
      const moving = Math.hypot(mvx, mvy) > 0.002;
      if (moving) {
        const sdx = mvx - mvy;
        if (sdx < -0.001) v.flip = -1;
        else if (sdx > 0.001) v.flip = 1;
      } else if (e.targetId !== null) {
        const target = penguinById.get(e.targetId);
        if (target) {
          const sdx = target.x - e.x - (target.y - e.y);
          if (sdx < -0.1) v.flip = -1;
          else if (sdx > 0.1) v.flip = 1;
        }
      }
      v.lastX = e.x;
      v.lastY = e.y;

      const clock = animTime + e.id * 0.41;
      let frameKey: string;
      let bobY = 0;
      let topY = -22;
      let hpY = -20;
      let flip = v.flip;
      let shadowW = 0.55;
      if (e.type === "flea") {
        frameKey = `flea_${Math.floor(clock * 7) % 2}`;
        bobY = -Math.abs(Math.sin(clock * 8.5)) * 3;
        topY = -18;
        hpY = -18;
        shadowW = 0.55;
      } else if (e.type === "thief") {
        const grab = e.stealing || e.state === "flee";
        frameKey = grab
          ? `thief_grab_${Math.floor(clock * 11) % 2}`
          : `thief_${Math.floor(clock * 9) % 2}`;
        topY = -30;
        hpY = -36;
        shadowW = 0.72;
      } else {
        frameKey = e.telegraph ? "shaman_cast" : `shaman_${Math.floor(clock * 2.5) % 2}`;
        bobY = Math.sin(animTime * 2.1 + e.id) * 1.3;
        topY = -44;
        hpY = -48;
        shadowW = 0.7;
      }
      if (frameKey !== v.frameKey) {
        applyKey(v.body, frameKey);
        v.frameKey = frameKey;
      }
      v.body.position.set(0, bobY);
      v.body.scale.x = flip;
      v.shadow.scale.set(shadowW, 0.38);

      const chilled = e.chillFactor > 0 && e.chillTimer > 0;
      v.body.tint = chilled ? 0xbfe4ff : 0xffffff;
      v.chill.visible = chilled;
      if (chilled) {
        v.chill.position.set(flip * 8, topY + 4);
        v.chill.rotation = animTime * 1.4 + e.id;
      }

      // Thief glow (orange while holding stolen heat) or chill aura.
      if (e.stealing) {
        v.glow.visible = true;
        v.glow.tint = FIRE;
        v.glow.alpha = 0.5 + 0.22 * Math.sin(animTime * 8 + e.id);
        v.glow.position.set(0, -4);
        v.glow.scale.set(0.85 + 0.06 * Math.sin(animTime * 6 + e.id), 0.58);
      } else if (chilled) {
        v.glow.visible = true;
        v.glow.tint = 0x7fd8ff;
        v.glow.alpha = 0.26;
        v.glow.position.set(0, -4);
        v.glow.scale.set(0.68, 0.45);
      } else if (v.glow.visible) {
        v.glow.visible = false;
      }

      // Shaman telegraph orb + cast ring.
      if (e.type === "shaman" && e.telegraph) {
        v.orb.visible = true;
        v.orb.position.set(flip * -7, topY + 11);
        const pulse = 0.5 + 0.5 * Math.sin(animTime * 18 + e.id);
        v.orb.alpha = 0.65 + 0.3 * pulse;
        v.orb.scale.set(0.3 + 0.1 * pulse);
        if (!v.wasTelegraph) {
          sc.rings.emit({
            x: screen.x,
            y: screen.y - 8,
            color: 0x9fe8ff,
            r0: 10,
            r1: 42,
            life: 0.5,
            width: 2.4,
            alpha: 0.8,
          });
        }
      } else if (v.orb.visible) {
        v.orb.visible = false;
      }
      v.wasTelegraph = e.telegraph;

      // Small HP bar only when damaged.
      const barKey = e.hp < e.maxHp ? `${Math.round(e.hp)}/${e.maxHp}` : "";
      if (barKey !== v.barKey) {
        v.barKey = barKey;
        const g = v.hp;
        g.clear();
        if (barKey) {
          const w = e.type === "flea" ? 22 : 28;
          const frac = clamp(e.maxHp > 0 ? e.hp / e.maxHp : 0, 0, 1);
          g.roundRect(-w / 2 - 1.5, -1.5, w + 3, 7, 1.5).fill({ color: INK, alpha: 0.85 });
          g.rect(-w / 2, 1, w * frac, 3).fill({ color: frac > 0.45 ? 0xff8fa6 : 0xff5c7f });
          g.rect(-w / 2, 1, w * frac, 1).fill({ color: 0xffffff, alpha: 0.35 });
        }
      }
      v.hp.position.set(0, hpY);
    }

    for (const [id, v] of sc.enemyViews) {
      if (v.seen === token) continue;
      v.root.visible = false;
      v.seen = 0;
      v.barKey = "";
      v.wasTelegraph = false;
      sc.enemyFree.push(v);
      sc.enemyViews.delete(id);
    }
    void dt;
  }

  // -------------------------------------------------------------------------
  // Boss
  // -------------------------------------------------------------------------

  function updateBoss(sc: SceneObjects, state: RunState, dt: number): void {
    const view = sc.bossView;
    if (!view) return;
    const b = state.boss;
    if (!b || state.phase !== "boss") {
      view.root.visible = false;
      return;
    }
    view.root.visible = true;
    const screen = groundToScreen(b.x, b.y);
    view.root.zIndex = b.x + b.y;

    const frameKey = bossFrameFor(b.state, animTime);
    if (frameKey !== view.frameKey) {
      applyKey(view.body, frameKey);
      view.frameKey = frameKey;
    }

    // Flip toward action direction while attacking, else toward movement / target.
    const mvx = b.x - view.lastX;
    const mvy = b.y - view.lastY;
    if (b.state === "chargeTelegraph" || b.state === "charge") {
      const sdx = b.actionDirX - b.actionDirY;
      if (sdx < -0.15) view.flip = -1;
      else if (sdx > 0.15) view.flip = 1;
    } else if (Math.hypot(mvx, mvy) > 0.002) {
      const sdx = mvx - mvy;
      if (sdx < -0.001) view.flip = -1;
      else if (sdx > 0.001) view.flip = 1;
    }
    view.lastX = b.x;
    view.lastY = b.y;

    let shakeX = 0;
    let shakeY = 0;
    let offsetY = 0;
    let scaleX = view.flip;
    let scaleY = 1;
    if (b.state === "roar" || b.state === "intro") {
      const amp = b.state === "roar" ? 1.7 : 0.9;
      shakeX = Math.sin(animTime * 36.3) * amp;
      shakeY = Math.sin(animTime * 27.1 + 1.3) * amp * 0.6;
    } else if (b.state === "slamTelegraph") {
      const k = clamp(1 - b.stateTimer / BOSS_SLAM_TELEGRAPH, 0, 1);
      offsetY = -6 * Math.sin(k * Math.PI);
      scaleY = 1 + 0.04 * Math.sin(k * Math.PI);
    } else if (b.state === "chargeTelegraph") {
      offsetY = 3;
      scaleX = view.flip * 1.04;
      scaleY = 0.97;
    } else if (b.state === "idle") {
      offsetY = Math.sin(animTime * 1.8) * 1.8;
    }
    view.root.position.set(screen.x + shakeX, screen.y + shakeY + offsetY);
    view.body.scale.set(scaleX, scaleY);

    const chilled = b.chillFactor > 0 && b.chillTimer > 0;
    view.body.tint = chilled ? 0xb4dcff : 0xffffff;
    view.chill.visible = chilled;
    if (chilled) {
      view.chill.position.set(view.flip * -36, -84);
      view.chill.rotation = animTime * 1.2;
    }

    const telegraphing =
      b.state === "chargeTelegraph" || b.state === "slamTelegraph" || b.state === "charge";
    if (b.state === "roar") {
      view.glow.tint = 0x9fe8ff;
      view.glow.alpha = 0.34 + 0.1 * Math.sin(animTime * 9);
      view.glow.scale.set(2.45, 1.38);
    } else if (telegraphing) {
      view.glow.tint = FIRE;
      view.glow.alpha = 0.28 + 0.1 * Math.sin(animTime * 20);
      view.glow.scale.set(2.2, 1.25);
    } else if (chilled) {
      view.glow.tint = 0x7fd8ff;
      view.glow.alpha = 0.3;
      view.glow.scale.set(2.2, 1.25);
    } else {
      view.glow.tint = 0x7fd8ff;
      view.glow.alpha = 0.2 + 0.04 * Math.sin(animTime * 2.2);
      view.glow.scale.set(2.2, 1.25);
    }

    // Soft intro dust while erupting.
    if (b.state === "intro" && dt > 0) {
      sc.bossIntroTimer -= dt;
      if (sc.bossIntroTimer <= 0) {
        sc.bossIntroTimer = 0.055;
        sc.particles.emit({
          x: screen.x + (fxRng() - 0.5) * 85,
          y: screen.y - fxRng() * 24,
          count: 2,
          colors: [SNOW_WHITE, SNOW_BLUE, 0x8ea6dc],
          speedMin: 60,
          speedMax: 220,
          angle: -Math.PI / 2,
          spread: 1.1,
          lifeMin: 0.4,
          lifeMax: 0.85,
          sizeMin: 0.5,
          sizeMax: 1.0,
          gravity: 260,
          drag: 0.8,
          texture: "dot",
          alpha: 0.6,
          grow: 1.1,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Ground items / motes / chests
  // -------------------------------------------------------------------------

  function createItemView(sc: SceneObjects): ItemView {
    const root = new Container();
    root.visible = false;
    const glow = new Sprite(store.glow);
    glow.anchor.set(0.5, 0.5);
    glow.blendMode = "add";
    glow.position.set(0, -2);
    glow.scale.set(0.52, 0.42);
    const ring = new Sprite(store.ring);
    ring.anchor.set(0.5, 0.5);
    ring.position.set(0, 0);
    const body = new Sprite(tex("item_bobble_beanie"));
    applyKey(body, "item_bobble_beanie");
    const arrow = new Graphics();
    arrow
      .poly([-7, -7, 7, -7, 0, 4])
      .fill({ color: GOLD, alpha: 0.95 })
      .stroke({ width: 2, color: INK, alpha: 0.9 });
    arrow.position.set(0, -30);
    arrow.visible = false;
    root.addChild(glow, ring, body, arrow);
    sc.propsLayer.addChild(root);
    return { root, glow, ring, body, arrow, frameKey: "", boost: 0, seen: 0 };
  }

  function createMoteView(sc: SceneObjects): MoteView {
    const root = new Container();
    root.visible = false;
    const glow = new Sprite(store.glow);
    glow.anchor.set(0.5, 0.5);
    glow.blendMode = "add";
    glow.tint = 0xffa64a;
    glow.position.set(0, -8);
    glow.scale.set(0.68, 0.55);
    const ring = new Sprite(store.ring);
    ring.anchor.set(0.5, 0.5);
    ring.tint = FIRE;
    ring.position.set(0, 0);
    ring.scale.set(0.26);
    ring.alpha = 0.5;
    const body = new Sprite(tex("mote_0"));
    applyKey(body, "mote_0");
    body.position.set(0, -10);
    root.addChild(glow, ring, body);
    sc.propsLayer.addChild(root);
    return { root, glow, ring, body, frameKey: "mote_0", seen: 0 };
  }

  function createChestView(sc: SceneObjects): ChestView {
    const root = new Container();
    root.visible = false;
    const shadow = new Sprite(store.shadow);
    shadow.anchor.set(0.5, 0.5);
    shadow.position.set(0, 2);
    shadow.scale.set(0.8, 0.45);
    shadow.alpha = 0.8;
    const glow = new Sprite(store.glow);
    glow.anchor.set(0.5, 0.5);
    glow.blendMode = "add";
    glow.tint = GOLD;
    glow.position.set(0, -10);
    glow.scale.set(0.86, 0.58);
    const body = new Sprite(tex("chest_closed"));
    applyKey(body, "chest_closed");
    root.addChild(shadow, glow, body);
    sc.propsLayer.addChild(root);
    return { root, shadow, glow, body, frameKey: "chest_closed", seen: 0 };
  }

  function updateGroundItems(
    sc: SceneObjects,
    state: RunState,
    localSet: Set<number>,
    dt: number,
  ): void {
    sc.frameToken++;
    const token = sc.frameToken;
    const localPenguins: Penguin[] = [];
    for (const p of state.penguins) {
      if (localSet.has(p.id) && p.state === "normal" && p.carriedBy === null) localPenguins.push(p);
    }
    const ownerById = new Map<number, Penguin>();
    for (const p of state.penguins) ownerById.set(p.id, p);

    // Sim positions are authoritative: roomGen lays offers out as a clean arc in front of
    // each mat and gives chest items distinct spots. Only if two items genuinely share the
    // same tile (fallback/legacy data) do we fan them apart horizontally so both stay visible.
    const items = state.groundItems;
    const dxByItem = new Map<number, number>();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      let twins = 0;
      let before = 0;
      for (let j = 0; j < items.length; j++) {
        const other = items[j];
        if (!other || other.id === it.id) continue;
        if (Math.hypot(other.x - it.x, other.y - it.y) < 0.22) {
          twins++;
          if (j < i) before++;
        }
      }
      if (twins > 0) dxByItem.set(it.id, (before - twins / 2) * ITEM_TWIN_SEPARATION_X * 32);
    }

    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (!item) continue;
      let v = sc.itemViews.get(item.id);
      if (!v) {
        v = sc.itemFree.pop() ?? createItemView(sc);
        sc.itemViews.set(item.id, v);
      }
      v.seen = token;
      v.root.visible = true;
      const screen = groundToScreen(item.x, item.y);
      const visualX = screen.x + (dxByItem.get(item.id) ?? 0);
      v.root.position.set(visualX, screen.y);
      v.root.zIndex = item.x + item.y + 0.05 + index * 0.001;

      const frameKey = `item_${item.itemId}`;
      if (frameKey !== v.frameKey) {
        applyKey(v.body, frameKey);
        v.frameKey = frameKey;
      }
      const owner = item.ownerId !== null ? ownerById.get(item.ownerId) : undefined;
      const ownerAccent = owner ? (COLORS[owner.colorIndex] ?? COLORS[0]) : TEAL;
      const isOffer = item.kind === "offer";
      const forLocal = isOffer && item.ownerId !== null && localSet.has(item.ownerId);
      const def = ITEM_BY_ID[item.itemId];
      const setGlow = (def ? SET_GLOW[def.set] : undefined) ?? TEAL;

      let glowColor: number;
      if (item.kind === "chest") glowColor = GOLD;
      else if (item.kind === "dropped") glowColor = 0x7fe8ff;
      else glowColor = forLocal ? mixColor(setGlow, ownerAccent, 0.45) : ownerAccent;

      let eligible = false;
      if (!isOffer || forLocal) {
        for (const p of localPenguins) {
          if (Math.hypot(p.x - item.x, p.y - item.y) <= ITEM_PICKUP_RANGE) {
            eligible = true;
            break;
          }
        }
      }
      const targetBoost = eligible ? 1 : 0;
      const k = dt > 0 ? 1 - Math.exp(-dt * 12) : targetBoost;
      v.boost += (targetBoost - v.boost) * k;

      const phase = animTime * 2.3 + item.id * 0.71;
      const bob = ITEM_BOB_HEIGHT + 3 * Math.sin(phase) + 5 * v.boost;
      v.body.position.set(0, -bob);
      const scale = ITEM_BASE_SCALE * (1 + ITEM_PICKUP_SCALE * v.boost);
      v.body.scale.set(scale);
      v.body.alpha = isOffer && !forLocal ? 0.62 : 1;

      const pulseSpeed = forLocal ? 5.2 : 2.4;
      const pulse = 0.5 + 0.5 * Math.sin(animTime * pulseSpeed + item.id);
      v.glow.tint = glowColor;
      v.glow.position.set(0, -3);
      v.glow.alpha = clamp(
        (forLocal ? 0.46 + 0.24 * pulse : 0.24 + 0.08 * pulse) + 0.25 * v.boost,
        0,
        1,
      );
      v.glow.scale.set(0.42 + 0.05 * pulse + 0.14 * v.boost, 0.32 + 0.04 * pulse + 0.1 * v.boost);

      v.ring.tint = eligible ? GOLD : forLocal ? ownerAccent : setGlow;
      v.ring.position.set(0, 0);
      v.ring.scale.set((forLocal ? 0.3 + 0.03 * pulse : 0.25) + 0.08 * v.boost);
      v.ring.alpha = clamp(
        (forLocal ? 0.5 + 0.3 * pulse : 0.22 + 0.06 * pulse) + 0.42 * v.boost,
        0,
        1,
      );

      v.arrow.visible = v.boost > 0.25;
      if (v.arrow.visible) {
        v.arrow.alpha = clamp((v.boost - 0.25) / 0.5, 0, 1);
        v.arrow.position.set(0, -28 - 2 * Math.sin(animTime * 6 + item.id));
      }
    }
    for (const [id, v] of sc.itemViews) {
      if (v.seen === token) continue;
      v.root.visible = false;
      sc.itemFree.push(v);
      sc.itemViews.delete(id);
    }
  }

  function updateMotes(sc: SceneObjects, state: RunState, dt: number): void {
    sc.frameToken++;
    const token = sc.frameToken;
    for (const m of state.motes) {
      let v = sc.moteViews.get(m.id);
      if (!v) {
        v = sc.moteFree.pop() ?? createMoteView(sc);
        sc.moteViews.set(m.id, v);
      }
      v.seen = token;
      v.root.visible = true;
      const screen = groundToScreen(m.x, m.y);
      v.root.position.set(screen.x, screen.y);
      v.root.zIndex = m.x + m.y + 0.04;
      const clock = animTime + m.id * 0.53;
      const frameKey = `mote_${Math.floor(clock * 7) % 2}`;
      if (frameKey !== v.frameKey) {
        applyKey(v.body, frameKey);
        v.frameKey = frameKey;
      }
      const bob = 3.5 * Math.sin(clock * 2.6);
      v.body.position.set(0, -10 + bob);
      v.glow.position.set(0, -8 + bob * 0.6);
      const pulse = 0.5 + 0.5 * Math.sin(animTime * 6 + m.id);
      v.glow.alpha = 0.5 + 0.22 * pulse;
      v.glow.scale.set(0.62 + 0.08 * pulse, 0.5 + 0.06 * pulse);
      v.body.scale.set(1 + 0.06 * Math.sin(clock * 3.1));
      v.ring.alpha = 0.35 + 0.2 * pulse;
      const fade = m.ttl < 2 ? 0.3 + 0.7 * clamp(m.ttl / 2, 0, 1) : 1;
      v.root.alpha = fade;
    }
    for (const [id, v] of sc.moteViews) {
      if (v.seen === token) continue;
      v.root.visible = false;
      sc.moteFree.push(v);
      sc.moteViews.delete(id);
    }
    void dt;
  }

  function updateChests(sc: SceneObjects, state: RunState, dt: number): void {
    sc.frameToken++;
    const token = sc.frameToken;
    interface ChestSpec {
      key: string;
      x: number;
      y: number;
      opened: boolean;
      kind: "field" | "interior";
    }
    const list: ChestSpec[] = [];
    for (const c of state.chests) {
      list.push({
        key: `sim:${c.id}:${r1(c.x)}:${r1(c.y)}`,
        x: c.x,
        y: c.y,
        opened: c.opened,
        kind: c.kind,
      });
    }
    // Field chest fallback: render the generator's chest spot even if the sim has not
    // materialised a Chest object for it yet (also survives snapshot-free M1 builds).
    if (state.phase === "field" && state.layout.fieldChest) {
      const fc = state.layout.fieldChest;
      const exists = state.chests.some((c) => Math.hypot(c.x - fc.x, c.y - fc.y) < 0.3);
      if (!exists) {
        list.push({
          key: `field:${r1(fc.x)}:${r1(fc.y)}`,
          x: fc.x,
          y: fc.y,
          opened: false,
          kind: "field",
        });
      }
    }
    const seenKeys = new Set<string>();
    for (let i = 0; i < list.length; i++) {
      const spec = list[i];
      if (!spec) continue;
      seenKeys.add(spec.key);
      let v = sc.chestViews.get(spec.key);
      if (!v) {
        v = sc.chestFree.pop() ?? createChestView(sc);
        sc.chestViews.set(spec.key, v);
      }
      v.seen = token;
      v.root.visible = true;
      const screen = groundToScreen(spec.x, spec.y);
      v.root.position.set(screen.x, screen.y);
      v.root.zIndex = spec.x + spec.y + 0.03;
      const frameKey = spec.opened ? "chest_open" : "chest_closed";
      if (frameKey !== v.frameKey) {
        applyKey(v.body, frameKey);
        v.frameKey = frameKey;
      }
      const pulse = 0.5 + 0.5 * Math.sin(animTime * 2.8 + spec.x);
      v.glow.alpha = spec.opened ? 0.34 + 0.12 * pulse : 0.2 + 0.08 * pulse;
      v.glow.scale.set(1.3 + 0.08 * pulse, 0.9 + 0.06 * pulse);
      v.body.position.y = spec.opened ? 0 : Math.sin(animTime * 1.7 + spec.y) * 0.6;
    }
    for (const [key, v] of sc.chestViews) {
      if (seenKeys.has(key)) continue;
      v.root.visible = false;
      sc.chestFree.push(v);
      sc.chestViews.delete(key);
    }
    void dt;
  }

  // -------------------------------------------------------------------------
  // Projectiles
  // -------------------------------------------------------------------------

  function createProjectileView(sc: SceneObjects): ProjectileView {
    const root = new Container();
    root.visible = false;
    const glow = new Sprite(store.glow);
    glow.anchor.set(0.5, 0.5);
    glow.blendMode = "add";
    glow.scale.set(0.5);
    glow.alpha = 0.45;
    const body = new Sprite(tex("proj_snowball"));
    applyKey(body, "proj_snowball");
    root.addChild(glow, body);
    sc.projectileLayer.addChild(root);
    return { root, glow, body, frameKey: "", glowColor: 0xffffff, seen: 0 };
  }

  function updateProjectiles(sc: SceneObjects, state: RunState, dt: number): void {
    sc.frameToken++;
    const token = sc.frameToken;
    for (const proj of state.projectiles) {
      let v = sc.projectileViews.get(proj.id);
      if (!v) {
        v = sc.projectileFree.pop() ?? createProjectileView(sc);
        sc.projectileViews.set(proj.id, v);
      }
      v.seen = token;
      v.root.visible = true;
      const kind = proj.kind;
      const key = PROJ_TEXTURE[kind] ?? "proj_snowball";
      if (key !== v.frameKey) {
        applyKey(v.body, key);
        v.frameKey = key;
        v.glowColor = PROJ_GLOW[kind] ?? SNOW_BLUE;
        v.glow.tint = v.glowColor;
      }
      const ground = groundToScreen(proj.x, proj.y);
      const height = PROJ_HEIGHT[kind] ?? 16;
      const bob = Math.sin(animTime * 9 + proj.id) * 1.6;
      v.root.position.set(ground.x, ground.y - height + bob);

      // Screen-space travel direction (ground velocity projected through groundToScreen).
      const screenAngle = Math.atan2((proj.vy + proj.vx) * 0.5, proj.vx - proj.vy);
      switch (kind) {
        case "icicle":
        case "shard":
          v.body.rotation = screenAngle;
          break;
        case "fish":
          v.body.rotation = animTime * (proj.fishPhase === "back" ? -13 : 13) + proj.id * 0.4;
          break;
        case "frostball":
          v.body.rotation = animTime * 3 + proj.id;
          break;
        case "snowball":
        case "slush":
        default:
          v.body.rotation = 0;
          break;
      }
      const pulse = 0.5 + 0.5 * Math.sin(animTime * 12 + proj.id);
      if (kind === "snowball" || kind === "slush") {
        v.glow.alpha = 0.28 + 0.08 * pulse;
        v.glow.scale.set(kind === "snowball" ? 0.5 : 0.42);
      } else if (kind === "frostball") {
        v.glow.alpha = 0.55 + 0.18 * pulse;
        v.glow.scale.set(0.75 + 0.1 * pulse);
      } else if (kind === "fish") {
        v.glow.alpha = 0.22 + 0.06 * pulse;
        v.glow.scale.set(0.62, 0.46);
      } else if (kind === "icicle") {
        v.glow.alpha = 0.16 + 0.05 * pulse;
        v.glow.scale.set(0.5, 0.34);
      } else {
        v.glow.alpha = 0.2 + 0.06 * pulse;
        v.glow.scale.set(0.4, 0.34);
      }
    }
    for (const [id, v] of sc.projectileViews) {
      if (v.seen === token) continue;
      v.root.visible = false;
      sc.projectileFree.push(v);
      sc.projectileViews.delete(id);
    }
    void dt;
  }

  // -------------------------------------------------------------------------
  // Boss telegraphs + blizzard wall ring
  // -------------------------------------------------------------------------

  function drawBossOverlays(sc: SceneObjects, state: RunState, mode: StageMode): void {
    const g = sc.telegraphGfx;
    const bz = sc.blizzardGfx;
    g.clear();
    bz.clear();
    if (mode !== "boss" || !state.boss) return;
    const b = state.boss;
    const bx = b.x;
    const by = b.y;
    const bossScreen = groundToScreen(bx, by);

    // Charge telegraph: translucent ground stripe + moving chevrons, clamped to the same
    // arena boundary (BOSS_CLAMP) and campfire exclusion circles the sim charge stops at.
    if (b.state === "chargeTelegraph" || b.state === "charge") {
      const len = Math.hypot(b.actionDirX, b.actionDirY) || 1;
      const dx = b.actionDirX / len;
      const dy = b.actionDirY / len;
      const px = -dy;
      const py = dx;
      const startD = 0.7;
      const charging = b.state === "charge";
      const terrainReach = chargeLaneLength(
        bx,
        by,
        dx,
        dy,
        state.layout.igloo,
        state.bossFires ?? [],
      );
      const laneEnd = charging
        ? Math.min(terrainReach, Math.max(0, b.chargeRemaining))
        : terrainReach;
      if (laneEnd > startD + 0.35) {
        const halfW = 0.95;
        const pulse = 0.5 + 0.5 * Math.sin(animTime * 16);
        const c0 = groundToScreen(bx + dx * startD + px * halfW, by + dy * startD + py * halfW);
        const c1 = groundToScreen(bx + dx * startD - px * halfW, by + dy * startD - py * halfW);
        const c2 = groundToScreen(bx + dx * laneEnd - px * halfW, by + dy * laneEnd - py * halfW);
        const c3 = groundToScreen(bx + dx * laneEnd + px * halfW, by + dy * laneEnd + py * halfW);
        // Wide translucent danger stripe + inner hot core along the charge lane.
        g.poly([c0.x, c0.y, c1.x, c1.y, c2.x, c2.y, c3.x, c3.y]).fill({
          color: charging ? 0xff6a2f : 0xff5a36,
          alpha: (charging ? 0.34 : 0.2) + 0.12 * pulse,
        });
        const coreW = 0.34;
        const k0 = groundToScreen(bx + dx * startD + px * coreW, by + dy * startD + py * coreW);
        const k1 = groundToScreen(bx + dx * startD - px * coreW, by + dy * startD - py * coreW);
        const k2 = groundToScreen(bx + dx * laneEnd - px * coreW, by + dy * laneEnd - py * coreW);
        const k3 = groundToScreen(bx + dx * laneEnd + px * coreW, by + dy * laneEnd + py * coreW);
        g.poly([k0.x, k0.y, k1.x, k1.y, k2.x, k2.y, k3.x, k3.y]).fill({
          color: 0xffb347,
          alpha: (charging ? 0.34 : 0.2) + 0.1 * pulse,
        });
        g.moveTo(c0.x, c0.y)
          .lineTo(c3.x, c3.y)
          .moveTo(c1.x, c1.y)
          .lineTo(c2.x, c2.y)
          .stroke({ width: 3.5, color: 0xffb347, alpha: 0.9 });
        // Bright leading edge (arrowhead bar at the clamped lane end).
        g.moveTo(c3.x, c3.y).lineTo(c2.x, c2.y).stroke({ width: 6, color: GOLD, alpha: 0.95 });
        const span = laneEnd - startD;
        const chevrons = Math.max(2, Math.min(5, Math.round(span / 1.4)));
        for (let i = 0; i < chevrons; i++) {
          const f = ((((i + animTime * 1.6) % chevrons) + chevrons) % chevrons) / chevrons;
          const cx = bx + dx * (startD + f * span);
          const cy = by + dy * (startD + f * span);
          const wl = groundToScreen(cx - dx * 0.5 + px * 0.72, cy - dy * 0.5 + py * 0.72);
          const ap = groundToScreen(cx + dx * 0.42, cy + dy * 0.42);
          const wr = groundToScreen(cx - dx * 0.5 - px * 0.72, cy - dy * 0.5 - py * 0.72);
          g.moveTo(wl.x, wl.y)
            .lineTo(ap.x, ap.y)
            .lineTo(wr.x, wr.y)
            .stroke({ width: 5, color: GOLD, alpha: 0.6 + 0.4 * (1 - f) });
        }
      }
    }

    // Slam telegraph: danger zone + growing inner fill.
    if (b.state === "slamTelegraph" || b.state === "slamRecover") {
      const isTele = b.state === "slamTelegraph";
      const progress = isTele ? clamp(1 - b.stateTimer / BOSS_SLAM_TELEGRAPH, 0, 1) : 1;
      const rx = BOSS_SLAM_RADIUS * Math.SQRT2 * 32;
      const ry = BOSS_SLAM_RADIUS * Math.SQRT2 * 16;
      const cx = bossScreen.x;
      const cy = bossScreen.y;
      const recoverFade = isTele ? 1 : clamp(b.stateTimer / BOSS_SLAM_RECOVER, 0, 1);
      g.ellipse(cx, cy, rx, ry).fill({
        color: 0xff4a3a,
        alpha: isTele ? 0.08 + 0.13 * progress : 0.2 * recoverFade,
      });
      if (isTele) {
        g.ellipse(cx, cy, rx * Math.max(0.02, progress), ry * Math.max(0.02, progress)).fill({
          color: 0xff8a3a,
          alpha: 0.12 + 0.1 * progress,
        });
      }
      g.ellipse(cx, cy, rx, ry).stroke({
        width: 3.5,
        color: FIRE,
        alpha: (0.72 + 0.22 * Math.sin(animTime * 18)) * recoverFade,
      });
      g.ellipse(cx, cy, rx + 6, ry + 3).stroke({
        width: 1.8,
        color: 0xff5a36,
        alpha: 0.5 * recoverFade,
      });
      if (isTele) {
        g.ellipse(cx, cy, Math.max(1, rx * progress), Math.max(0.5, ry * progress)).stroke({
          width: 2.5,
          color: GOLD,
          alpha: 0.85,
        });
      }
    }

    // Roar rings radiating from the boss.
    if (b.state === "roar") {
      for (let k = 0; k < 2; k++) {
        const p = (animTime * 0.72 + k * 0.5) % 1;
        const rr = 1.2 + p * 11.5;
        g.ellipse(bossScreen.x, bossScreen.y, rr * Math.SQRT2 * 32, rr * Math.SQRT2 * 16).stroke({
          width: 7 - 3.5 * p,
          color: 0xbfefff,
          alpha: 0.68 * (1 - p),
        });
      }
    }
    // Intro wind-up ring.
    if (b.state === "intro") {
      const p = 1 - clamp(b.stateTimer / BOSS_INTRO_TIME, 0, 1);
      const rr = 1 + p * 4.5;
      g.ellipse(bossScreen.x, bossScreen.y, rr * Math.SQRT2 * 32, rr * Math.SQRT2 * 16).stroke({
        width: 4,
        color: 0x9fe8ff,
        alpha: 0.35 + 0.35 * p,
      });
    }

    // Arena blizzard wall ring (always during the boss fight).
    if (b.state !== "dead" || state.phase === "boss") {
      const center = groundToScreen(state.layout.igloo.x, state.layout.igloo.y);
      const rx = BOSS_ARENA_RADIUS * Math.SQRT2 * 32;
      const ry = BOSS_ARENA_RADIUS * Math.SQRT2 * 16;
      const cx = center.x;
      const cy = center.y;
      const pulse = 0.5 + 0.5 * Math.sin(animTime * 2.1);
      const roarBoost = b.state === "roar" ? 1.35 : 1;
      // Soft frozen haze band, bright icy wall, crisp inner rim.
      bz.ellipse(cx, cy, rx, ry).stroke({ width: 48, color: 0x8fd4ff, alpha: 0.09 + 0.04 * pulse });
      bz.ellipse(cx, cy, rx, ry).stroke({
        width: 17,
        color: 0x9fe0ff,
        alpha: (0.3 + 0.12 * pulse) * roarBoost,
      });
      bz.ellipse(cx, cy, rx, ry).stroke({ width: 5.5, color: 0xe6f7ff, alpha: 0.62 * roarBoost });
      bz.ellipse(cx, cy, rx, ry).stroke({ width: 2.2, color: 0xffffff, alpha: 0.7 });
      bz.ellipse(cx, cy, rx * 0.972, ry * 0.972).stroke({
        width: 4,
        color: ICE,
        alpha: (0.26 + 0.08 * pulse) * roarBoost,
      });
      bz.ellipse(cx, cy, rx * 0.955, ry * 0.955).stroke({ width: 2, color: 0xbfefff, alpha: 0.2 });
      // Swirling ice motes riding the wall.
      const swirls = 34;
      for (let i = 0; i < swirls; i++) {
        const base = (i / swirls + animTime * 0.03) % 1;
        const a = base * TAU;
        const wobble = Math.sin(animTime * 2.4 + i * 1.7) * 5;
        const px = cx + Math.cos(a) * rx;
        const py = cy + Math.sin(a) * ry + wobble;
        const radius = 2.8 + (i % 3) * 1.4;
        const alpha = 0.55 + 0.35 * Math.sin(animTime * 3 + i * 1.7);
        bz.circle(px, py, radius).fill({ color: 0xffffff, alpha: clamp(alpha, 0.25, 0.92) });
        if (i % 4 === 0) {
          bz.circle(px, py, radius * 2.1).fill({ color: 0x9fe0ff, alpha: 0.2 });
        }
      }
      // Snow blowing inward off the wall.
      for (let i = 0; i < 16; i++) {
        const phase = (animTime * 0.35 + i * 0.0625) % 1;
        const a = i * 2.399 + animTime * 0.12;
        const r = 11.75 - 1.15 * phase;
        const px = cx + (Math.cos(a) * (rx * r)) / BOSS_ARENA_RADIUS;
        const py = cy + (Math.sin(a) * (ry * r)) / BOSS_ARENA_RADIUS;
        bz.circle(px, py, 2.2 + (i % 2) * 0.8).fill({ color: 0xffffff, alpha: 0.7 * (1 - phase) });
      }
      // Upward frost spikes pulsing along the perimeter.
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * TAU + animTime * 0.02;
        const lift = 10 + 14 * (0.5 + 0.5 * Math.sin(animTime * 3.1 + i * 2.3));
        const x0 = cx + Math.cos(a) * rx;
        const y0 = cy + Math.sin(a) * ry;
        bz.moveTo(x0, y0 - 2)
          .lineTo(x0 + Math.cos(a) * 6, y0 - lift)
          .stroke({
            width: 3,
            color: 0xdff5ff,
            alpha: 0.55,
          });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Auroras, weather, indicators
  // -------------------------------------------------------------------------

  function updateAurora(
    sc: SceneObjects,
    auroraAlpha: number,
    viewW: number = paneW,
    viewH: number = paneH,
  ): void {
    for (const ribbon of sc.auroraRibbons) {
      const cfg = ribbon.cfg;
      const sprite = ribbon.sprite;
      const t = animTime;
      sprite.position.set(
        Math.sin(t * cfg.speed + cfg.phase) * viewW * 0.07,
        cfg.y * viewH + Math.sin(t * cfg.speed * 1.6 + cfg.phase) * viewH * cfg.amp,
      );
      sprite.rotation = cfg.rot + Math.sin(t * cfg.speed * 0.9 + cfg.phase * 1.3) * 0.085;
      sprite.scale.set(((viewW + 520) / 256) * cfg.stretch, (viewH / 576) * cfg.thick);
      const breathe = 0.8 + 0.2 * Math.sin(t * cfg.speed * 2.3 + cfg.phase * 2);
      sprite.alpha = clamp(auroraAlpha * cfg.alpha * breathe, 0, 0.6);
    }
  }

  function updateWeatherAndGrade(sc: SceneObjects, params: WeatherParams, dt: number): void {
    sc.weather.resize(paneW, paneH);
    sc.weather.update(dt, animTime, params, surge);
    sc.gradeSprite.tint = params.gradeColor;
    sc.gradeSprite.alpha = params.gradeAlpha;
    sc.flashSprite.tint = flashColor;
    sc.flashSprite.alpha = Math.min(0.75, flash * 0.8);
  }

  function drawIndicators(
    sc: SceneObjects,
    state: RunState,
    panes: readonly SplitPane[],
    localSet: Set<number>,
  ): void {
    let used = 0;
    const pulse = 1 + 0.07 * Math.sin(animTime * TAU * 2);
    const activePanes = panes.filter((p) => !p.closing);
    const covered = new Set<number>();
    for (const pane of activePanes) for (const id of pane.ids) covered.add(id);
    // Downed / frozen locals whose camera was retired are not in any pane's cluster; pin
    // their edge indicator onto the nearest living teammate's pane instead.
    const homePane = new Map<number, string>();
    if (activePanes.length > 0) {
      for (const p of state.penguins) {
        if (!localSet.has(p.id) || covered.has(p.id)) continue;
        const world = groundToScreen(p.x, p.y);
        let bestKey = activePanes[0].key;
        let bestDist = Infinity;
        for (const pane of activePanes) {
          const dx = world.x - pane.cam.x;
          const dy = world.y - pane.cam.y;
          const d = dx * dx + dy * dy;
          if (d < bestDist) {
            bestDist = d;
            bestKey = pane.key;
          }
        }
        homePane.set(p.id, bestKey);
      }
    }
    // Each pane has its own camera and edge clipping for the local penguins it contains.
    for (const pane of activePanes) {
      const paneIds = new Set(pane.ids);
      for (const p of state.penguins) {
        if (!localSet.has(p.id)) continue;
        if (!paneIds.has(p.id) && homePane.get(p.id) !== pane.key) continue;
        const ind = teammateIndicator(p, pane.cam, pane.rect.w, pane.rect.h);
        if (!ind.show) continue;
        const slot = sc.indicatorSlots[used];
        if (!slot) break;
        used++;
        slot.root.visible = true;
        slot.root.position.set(ind.x + pane.rect.x, ind.y + pane.rect.y);
        slot.root.scale.set((ind.size / 44) * pulse);
        drawIndicatorIcon(slot.g, ind.kind);
      }
      if (used >= sc.indicatorSlots.length) break;
    }
    for (let i = used; i < sc.indicatorSlots.length; i++) {
      const slot = sc.indicatorSlots[i];
      if (slot) slot.root.visible = false;
    }
  }

  /**
   * Renders the shared world once per split pane into its own render texture (clipped to the
   * pane rectangle, own camera) and draws the pane sprites + subtle seam borders. The main
   * stage render that follows draws the screen-space overlays (weather, grade, indicators).
   */
  function renderSplitPanes(
    application: Application,
    sc: SceneObjects,
    panes: readonly SplitPane[],
    auroraAlpha: number,
    shx: number,
    shy: number,
  ): void {
    const res = Math.min(2, Math.max(1, application.renderer.resolution || 1));
    while (sc.paneSlots.length < panes.length) {
      const sprite = new Sprite(Texture.EMPTY);
      sprite.visible = false;
      sc.paneLayer.addChild(sprite);
      sc.paneSlots.push({ sprite, rt: null, rw: 0, rh: 0 });
    }
    for (let i = 0; i < sc.paneSlots.length; i++) {
      const slot = sc.paneSlots[i];
      if (slot) slot.sprite.visible = i < panes.length;
    }
    sc.paneLayer.visible = true;
    sc.paneSeams.visible = true;
    sc.world.visible = true;
    for (let i = 0; i < panes.length; i++) {
      const pane = panes[i];
      const slot = sc.paneSlots[i];
      if (!pane || !slot) continue;
      const rw = Math.max(1, Math.round(pane.rect.w * res));
      const rh = Math.max(1, Math.round(pane.rect.h * res));
      if (!slot.rt || slot.rw !== rw || slot.rh !== rh) {
        if (slot.rt) {
          slot.sprite.texture = Texture.EMPTY;
          slot.rt.destroy(true);
        }
        slot.rt = RenderTexture.create({
          width: rw,
          height: rh,
          resolution: 1,
          antialias: false,
        });
        slot.rw = rw;
        slot.rh = rh;
        slot.sprite.texture = slot.rt;
      }
      slot.sprite.visible = true;
      slot.sprite.position.set(pane.rect.x, pane.rect.y);
      slot.sprite.width = pane.rect.w;
      slot.sprite.height = pane.rect.h;
      const scaleX = rw / Math.max(1e-6, pane.rect.w);
      const scaleY = rh / Math.max(1e-6, pane.rect.h);
      const zoom = pane.cam.zoom;
      sc.world.scale.set(zoom * scaleX, zoom * scaleY);
      sc.world.position.set(
        (pane.rect.w / 2) * scaleX - pane.cam.x * zoom * scaleX + shx * scaleX,
        (pane.rect.h / 2) * scaleY - pane.cam.y * zoom * scaleY + shy * scaleY,
      );
      sc.auroraLayer.position.set(pane.cam.x, pane.cam.y);
      sc.auroraLayer.scale.set(1 / zoom);
      updateAurora(sc, auroraAlpha, pane.rect.w, pane.rect.h);
      application.renderer.render({
        container: sc.world,
        target: slot.rt,
        clear: true,
        clearColor: 0x0d1330,
      });
    }
    // Draw only the shared boundary between adjacent panes. During the 0.35 s split/merge
    // tween the animated rectangles overlap, so adjacency appears cleanly once they meet;
    // while a merge backdrop is being wiped, follow the active pane's leading edge instead.
    sc.paneSeams.clear();
    const seamV = (x: number, y0: number, y1: number): void => {
      if (y1 - y0 <= 1) return;
      sc.paneSeams.moveTo(x, y0).lineTo(x, y1).stroke({ width: 3, color: INK, alpha: 0.85 });
      sc.paneSeams.moveTo(x, y0).lineTo(x, y1).stroke({ width: 1, color: 0xbfe4ff, alpha: 0.4 });
    };
    const seamH = (x0: number, x1: number, y: number): void => {
      if (x1 - x0 <= 1) return;
      sc.paneSeams.moveTo(x0, y).lineTo(x1, y).stroke({ width: 3, color: INK, alpha: 0.85 });
      sc.paneSeams.moveTo(x0, y).lineTo(x1, y).stroke({ width: 1, color: 0xbfe4ff, alpha: 0.4 });
    };
    const touchTol = 1.5;
    for (let i = 0; i < panes.length; i++) {
      const a = panes[i];
      if (!a) continue;
      for (let j = i + 1; j < panes.length; j++) {
        const b = panes[j];
        if (!b) continue;
        const ra = a.rect;
        const rb = b.rect;
        const y0 = Math.max(ra.y, rb.y);
        const y1 = Math.min(ra.y + ra.h, rb.y + rb.h);
        if (y1 - y0 > 1) {
          // Vertical seam: right edge of one meets left edge of the other.
          let sx: number | null = null;
          if (Math.abs(ra.x + ra.w - rb.x) <= touchTol) sx = (ra.x + ra.w + rb.x) / 2;
          else if (Math.abs(rb.x + rb.w - ra.x) <= touchTol) sx = (rb.x + rb.w + ra.x) / 2;
          if (sx !== null) seamV(sx, y0, y1);
        }
        const x0 = Math.max(ra.x, rb.x);
        const x1 = Math.min(ra.x + ra.w, rb.x + rb.w);
        if (x1 - x0 > 1) {
          // Horizontal seam: bottom edge of one meets top edge of the other.
          let sy: number | null = null;
          if (Math.abs(ra.y + ra.h - rb.y) <= touchTol) sy = (ra.y + ra.h + rb.y) / 2;
          else if (Math.abs(rb.y + rb.h - ra.y) <= touchTol) sy = (rb.y + rb.h + ra.y) / 2;
          if (sy !== null) seamH(x0, x1, sy);
        }
      }
    }
    for (const active of panes) {
      if (active.closing) continue;
      const ra = active.rect;
      for (const back of panes) {
        if (!back.closing) continue;
        const rb = back.rect;
        const y0 = Math.max(ra.y, rb.y);
        const y1 = Math.min(ra.y + ra.h, rb.y + rb.h);
        if (y1 - y0 > 1) {
          for (const x of [ra.x, ra.x + ra.w]) {
            if (x > rb.x + 0.5 && x < rb.x + rb.w - 0.5) seamV(x, y0, y1);
          }
        }
        const x0 = Math.max(ra.x, rb.x);
        const x1 = Math.min(ra.x + ra.w, rb.x + rb.w);
        if (x1 - x0 > 1) {
          for (const y of [ra.y, ra.y + ra.h]) {
            if (y > rb.y + 0.5 && y < rb.y + rb.h - 0.5) seamH(x0, x1, y);
          }
        }
      }
    }
    sc.world.visible = false;
  }

  // -------------------------------------------------------------------------
  // Event → FX
  // -------------------------------------------------------------------------

  function emitBurst(
    sc: SceneObjects,
    gx: number,
    gy: number,
    lift: number,
    opts: Omit<ParticleEmit, "x" | "y">,
  ): void {
    const p = groundToScreen(gx, gy);
    sc.particles.emit({ ...opts, x: p.x, y: p.y - lift });
  }

  function emitRing(
    sc: SceneObjects,
    gx: number,
    gy: number,
    lift: number,
    opts: Omit<RingEmitLocal, "x" | "y">,
  ): void {
    const p = groundToScreen(gx, gy);
    sc.rings.emit({ ...opts, x: p.x, y: p.y - lift });
  }

  function handleEvent(sc: SceneObjects, ev: SimEvent, state: RunState): void {
    const x = ev.x;
    const y = ev.y;
    const ang = typeof ev.a === "number" && Number.isFinite(ev.a) ? ev.a : 0;
    const dir = castDir(ang);
    const dirAngle = Math.atan2(dir.y, dir.x);
    const castPos = (dist: number, lift: number): [number, number] => {
      const p = groundToScreen(x, y);
      return [p.x + dir.x * dist, p.y - lift + dir.y * dist];
    };
    const screen = groundToScreen(x, y);

    switch (ev.type) {
      case "throw": {
        const [px, py] = castPos(20, 34);
        sc.particles.emit({
          x: px,
          y: py,
          count: 5,
          colors: [SNOW_WHITE, 0xffffff, SNOW_BLUE],
          speedMin: 60,
          speedMax: 135,
          angle: dirAngle,
          spread: 0.5,
          lifeMin: 0.22,
          lifeMax: 0.4,
          sizeMin: 0.35,
          sizeMax: 0.65,
          drag: 4,
          texture: "dot",
          alpha: 0.85,
          grow: 0.8,
        });
        break;
      }
      case "slush_cast": {
        const [px, py] = castPos(20, 34);
        sc.particles.emit({
          x: px,
          y: py,
          count: 7,
          colors: [0x8ff2df, SNOW_WHITE, TEAL],
          speedMin: 70,
          speedMax: 150,
          angle: dirAngle,
          spread: 0.55,
          lifeMin: 0.22,
          lifeMax: 0.4,
          sizeMin: 0.32,
          sizeMax: 0.6,
          drag: 4,
          texture: "dot",
          alpha: 0.85,
          grow: 0.8,
        });
        break;
      }
      case "shard_cast": {
        const [px, py] = castPos(20, 34);
        sc.particles.emit({
          x: px,
          y: py,
          count: 4,
          colors: [SNOW_BLUE, 0xffffff, ICE],
          speedMin: 90,
          speedMax: 190,
          angle: dirAngle,
          spread: 0.45,
          lifeMin: 0.25,
          lifeMax: 0.45,
          sizeMin: 0.55,
          sizeMax: 0.9,
          drag: 2,
          texture: "shard",
          spin: 8,
          alpha: 0.9,
        });
        sc.particles.emit({
          x: px,
          y: py,
          count: 3,
          colors: [SNOW_BLUE, 0xffffff],
          speedMin: 40,
          speedMax: 100,
          angle: dirAngle,
          spread: 0.5,
          lifeMin: 0.2,
          lifeMax: 0.35,
          sizeMin: 0.35,
          sizeMax: 0.6,
          drag: 4,
          texture: "dot",
          alpha: 0.7,
          grow: 0.7,
        });
        break;
      }
      case "fish_throw": {
        const [px, py] = castPos(20, 36);
        sc.particles.emit({
          x: px,
          y: py,
          count: 5,
          colors: [SNOW_BLUE, 0x9fe8ff, 0xffffff],
          speedMin: 60,
          speedMax: 130,
          angle: dirAngle,
          spread: 0.6,
          lifeMin: 0.25,
          lifeMax: 0.45,
          sizeMin: 0.35,
          sizeMax: 0.6,
          drag: 3,
          texture: "dot",
          alpha: 0.8,
          grow: 0.7,
        });
        sc.particles.emit({
          x: px,
          y: py,
          count: 2,
          colors: [0x9fe8ff, 0xffffff],
          speedMin: 80,
          speedMax: 150,
          angle: dirAngle,
          spread: 0.8,
          lifeMin: 0.3,
          lifeMax: 0.5,
          sizeMin: 0.4,
          sizeMax: 0.7,
          texture: "star",
          spin: 5,
          alpha: 0.9,
        });
        break;
      }
      case "skillet_swing": {
        const [px, py] = castPos(26, 30);
        sc.particles.emit({
          x: px,
          y: py,
          count: 6,
          colors: [FIRE, GOLD, FIRE_DEEP],
          speedMin: 50,
          speedMax: 130,
          angle: dirAngle,
          spread: 0.95,
          lifeMin: 0.2,
          lifeMax: 0.38,
          sizeMin: 0.35,
          sizeMax: 0.65,
          drag: 3,
          texture: "dot",
          additive: true,
          alpha: 0.85,
          grow: 0.9,
        });
        break;
      }
      case "icicle_cast": {
        const [px, py] = castPos(20, 34);
        sc.particles.emit({
          x: px,
          y: py,
          count: 4,
          colors: [0xbfefff, 0xffffff, ICE],
          speedMin: 70,
          speedMax: 150,
          angle: dirAngle,
          spread: 0.4,
          lifeMin: 0.25,
          lifeMax: 0.45,
          sizeMin: 0.45,
          sizeMax: 0.8,
          drag: 2,
          texture: "star",
          spin: 6,
          alpha: 0.9,
        });
        sc.particles.emit({
          x: px,
          y: py,
          count: 3,
          colors: [0xbfefff, 0xffffff],
          speedMin: 40,
          speedMax: 100,
          angle: dirAngle,
          spread: 0.5,
          lifeMin: 0.2,
          lifeMax: 0.35,
          sizeMin: 0.3,
          sizeMax: 0.55,
          drag: 4,
          texture: "dot",
          alpha: 0.7,
          grow: 0.7,
        });
        break;
      }
      case "snowball_hit": {
        emitBurst(sc, x, y, 20, {
          count: 9,
          colors: [0xffffff, SNOW_WHITE, SNOW_BLUE],
          speedMin: 30,
          speedMax: 100,
          lifeMin: 0.28,
          lifeMax: 0.55,
          sizeMin: 0.4,
          sizeMax: 0.85,
          drag: 2.4,
          texture: "dot",
          alpha: 0.9,
          grow: 0.9,
        });
        emitRing(sc, x, y, 16, {
          color: SNOW_WHITE,
          r0: 6,
          r1: 36,
          life: 0.28,
          width: 3,
          alpha: 0.7,
        });
        break;
      }
      case "icicle_hit": {
        emitBurst(sc, x, y, 20, {
          count: 7,
          colors: [0xbfefff, 0xffffff, ICE],
          speedMin: 60,
          speedMax: 160,
          lifeMin: 0.32,
          lifeMax: 0.6,
          sizeMin: 0.45,
          sizeMax: 0.85,
          gravity: 220,
          spin: 6,
          texture: "shard",
        });
        emitBurst(sc, x, y, 20, {
          count: 5,
          colors: [0xbfefff, 0xffffff],
          speedMin: 30,
          speedMax: 90,
          lifeMin: 0.25,
          lifeMax: 0.45,
          sizeMin: 0.35,
          sizeMax: 0.65,
          drag: 2.5,
          texture: "dot",
          alpha: 0.8,
          grow: 0.7,
        });
        emitRing(sc, x, y, 16, { color: ICE, r0: 8, r1: 44, life: 0.3, width: 3, alpha: 0.75 });
        break;
      }
      case "fish_hit": {
        emitBurst(sc, x, y, 20, {
          count: 8,
          colors: [SNOW_BLUE, 0xffffff, 0x9fe8ff],
          speedMin: 40,
          speedMax: 130,
          lifeMin: 0.28,
          lifeMax: 0.5,
          sizeMin: 0.4,
          sizeMax: 0.8,
          drag: 2.4,
          texture: "dot",
          alpha: 0.9,
          grow: 0.8,
        });
        emitRing(sc, x, y, 16, {
          color: 0x9fe8ff,
          r0: 8,
          r1: 40,
          life: 0.28,
          width: 3,
          alpha: 0.7,
        });
        break;
      }
      case "skillet_hit": {
        emitBurst(sc, x, y, 22, {
          count: 8,
          colors: [FIRE, FIRE_DEEP, GOLD],
          speedMin: 60,
          speedMax: 170,
          lifeMin: 0.24,
          lifeMax: 0.45,
          sizeMin: 0.35,
          sizeMax: 0.7,
          gravity: 120,
          drag: 2,
          texture: "dot",
          additive: true,
          alpha: 0.95,
          grow: 0.6,
        });
        emitBurst(sc, x, y, 22, {
          count: 3,
          colors: [GOLD, 0xffffff],
          speedMin: 90,
          speedMax: 190,
          lifeMin: 0.2,
          lifeMax: 0.35,
          sizeMin: 0.4,
          sizeMax: 0.7,
          texture: "star",
          spin: 8,
          alpha: 0.95,
        });
        emitRing(sc, x, y, 16, { color: FIRE, r0: 8, r1: 46, life: 0.3, width: 4, alpha: 0.8 });
        break;
      }
      case "enemy_hit": {
        emitBurst(sc, x, y, 24, {
          count: 3,
          colors: [0xffffff, SNOW_WHITE],
          speedMin: 50,
          speedMax: 120,
          lifeMin: 0.18,
          lifeMax: 0.3,
          sizeMin: 0.25,
          sizeMax: 0.42,
          drag: 3,
          texture: "dot",
          alpha: 0.85,
        });
        break;
      }
      case "flea_die": {
        emitBurst(sc, x, y, 18, {
          count: 10,
          colors: [0xffffff, SNOW_WHITE, SNOW_BLUE],
          speedMin: 30,
          speedMax: 100,
          lifeMin: 0.35,
          lifeMax: 0.6,
          sizeMin: 0.4,
          sizeMax: 0.85,
          drag: 2.2,
          texture: "dot",
          alpha: 0.85,
          grow: 1.0,
        });
        emitBurst(sc, x, y, 18, {
          count: 3,
          colors: [GOLD, 0xffffff],
          speedMin: 60,
          speedMax: 130,
          lifeMin: 0.3,
          lifeMax: 0.5,
          sizeMin: 0.4,
          sizeMax: 0.65,
          texture: "star",
          spin: 5,
          alpha: 0.9,
        });
        break;
      }
      case "thief_die": {
        emitBurst(sc, x, y, 22, {
          count: 14,
          colors: [FIRE, FIRE_DEEP, 0x8ea6dc, 0xffffff],
          speedMin: 40,
          speedMax: 150,
          lifeMin: 0.35,
          lifeMax: 0.7,
          sizeMin: 0.4,
          sizeMax: 0.9,
          gravity: 140,
          drag: 1.8,
          texture: "dot",
          alpha: 0.9,
          grow: 0.8,
        });
        emitRing(sc, x, y, 16, { color: FIRE, r0: 10, r1: 56, life: 0.35, width: 4, alpha: 0.8 });
        break;
      }
      case "shaman_die": {
        emitBurst(sc, x, y, 28, {
          count: 16,
          colors: [0xbfe9ff, VIOLET, 0xffffff, ICE],
          speedMin: 40,
          speedMax: 170,
          lifeMin: 0.4,
          lifeMax: 0.8,
          sizeMin: 0.45,
          sizeMax: 0.95,
          gravity: 100,
          drag: 1.8,
          texture: "dot",
          alpha: 0.9,
          grow: 0.9,
        });
        emitBurst(sc, x, y, 28, {
          count: 8,
          colors: [0xbfefff, ICE, 0xffffff],
          speedMin: 80,
          speedMax: 220,
          lifeMin: 0.4,
          lifeMax: 0.75,
          sizeMin: 0.45,
          sizeMax: 0.85,
          gravity: 260,
          spin: 8,
          texture: "shard",
        });
        emitRing(sc, x, y, 20, {
          color: 0x9fe8ff,
          r0: 10,
          r1: 78,
          life: 0.45,
          width: 5,
          alpha: 0.85,
          fill: 0.1,
        });
        break;
      }
      case "thief_steal": {
        emitBurst(sc, x, y, 24, {
          count: 10,
          colors: [FIRE, FIRE_DEEP, GOLD],
          speedMin: 50,
          speedMax: 150,
          lifeMin: 0.28,
          lifeMax: 0.55,
          sizeMin: 0.35,
          sizeMax: 0.7,
          drag: 2.4,
          texture: "dot",
          additive: true,
          alpha: 0.95,
          grow: 0.6,
        });
        emitBurst(sc, x, y, 24, {
          count: 4,
          colors: [FIRE, GOLD],
          speedMin: 80,
          speedMax: 170,
          lifeMin: 0.3,
          lifeMax: 0.55,
          sizeMin: 0.4,
          sizeMax: 0.65,
          texture: "star",
          spin: 6,
          alpha: 0.95,
        });
        emitRing(sc, x, y, 16, { color: FIRE, r0: 10, r1: 52, life: 0.32, width: 4, alpha: 0.85 });
        break;
      }
      case "shaman_cast": {
        const [px, py] = castPos(14, 62);
        sc.particles.emit({
          x: px,
          y: py,
          count: 8,
          colors: [0xbfefff, ICE, 0xffffff],
          speedMin: 50,
          speedMax: 150,
          angle: dirAngle,
          spread: 0.7,
          lifeMin: 0.25,
          lifeMax: 0.5,
          sizeMin: 0.35,
          sizeMax: 0.7,
          drag: 2.5,
          texture: "dot",
          alpha: 0.85,
          grow: 0.8,
        });
        emitRing(sc, x, y, 30, {
          color: 0x9fe8ff,
          r0: 10,
          r1: 42,
          life: 0.3,
          width: 3,
          alpha: 0.8,
        });
        break;
      }
      case "frostball_hit": {
        emitBurst(sc, x, y, 22, {
          count: 12,
          colors: [ICE, 0xbfefff, 0xffffff],
          speedMin: 40,
          speedMax: 150,
          lifeMin: 0.3,
          lifeMax: 0.6,
          sizeMin: 0.4,
          sizeMax: 0.85,
          gravity: 140,
          drag: 2.2,
          texture: "dot",
          alpha: 0.9,
          grow: 0.8,
        });
        emitBurst(sc, x, y, 22, {
          count: 4,
          colors: [0xbfefff, 0xffffff],
          speedMin: 70,
          speedMax: 160,
          lifeMin: 0.3,
          lifeMax: 0.55,
          sizeMin: 0.45,
          sizeMax: 0.8,
          gravity: 220,
          spin: 7,
          texture: "shard",
        });
        emitRing(sc, x, y, 16, {
          color: 0x9fe8ff,
          r0: 10,
          r1: 58,
          life: 0.35,
          width: 4,
          alpha: 0.85,
        });
        break;
      }
      case "heat_mote": {
        emitBurst(sc, x, y, 20, {
          count: 6,
          colors: [PINK, FIRE, GOLD],
          speedMin: 30,
          speedMax: 75,
          angle: -Math.PI / 2,
          spread: 0.95,
          lifeMin: 0.7,
          lifeMax: 1.15,
          sizeMin: 0.5,
          sizeMax: 0.85,
          gravity: -30,
          drag: 1.4,
          texture: "heart",
          alpha: 0.95,
        });
        emitBurst(sc, x, y, 20, {
          count: 6,
          colors: [GOLD, FIRE, 0xffffff],
          speedMin: 30,
          speedMax: 100,
          lifeMin: 0.35,
          lifeMax: 0.6,
          sizeMin: 0.3,
          sizeMax: 0.55,
          drag: 2.5,
          texture: "dot",
          additive: true,
          alpha: 0.9,
          grow: 0.7,
        });
        emitRing(sc, x, y, 12, { color: FIRE, r0: 8, r1: 52, life: 0.4, width: 3.5, alpha: 0.8 });
        break;
      }
      case "boss_roar": {
        flash = Math.max(flash, 0.5);
        flashColor = 0xcfe8ff;
        surge = Math.max(surge, 1.6);
        shake = Math.max(shake, 0.3);
        emitRing(sc, x, y, 20, {
          color: 0xbfefff,
          r0: 30,
          r1: 540,
          life: 1.05,
          width: 8,
          alpha: 0.8,
        });
        emitRing(sc, x, y, 20, { color: ICE, r0: 10, r1: 340, life: 0.8, width: 5, alpha: 0.7 });
        emitBurst(sc, x, y, 50, {
          count: 26,
          colors: [0xbfefff, 0xffffff, ICE, SNOW_BLUE],
          speedMin: 90,
          speedMax: 360,
          lifeMin: 0.6,
          lifeMax: 1.15,
          sizeMin: 0.45,
          sizeMax: 1.05,
          drag: 1.4,
          texture: "dot",
          alpha: 0.8,
          grow: 0.9,
        });
        break;
      }
      case "storm_surge": {
        surge = Math.max(surge, 1.5);
        flash = Math.max(flash, 0.34);
        flashColor = 0xd8ecff;
        break;
      }
      case "boss_charge": {
        const b = state.boss;
        const chargeAngle = b ? Math.atan2(b.actionDirY, b.actionDirX) : ang;
        const cdir = castDir(chargeAngle);
        const cangle = Math.atan2(cdir.y, cdir.x);
        shake = Math.max(shake, 0.14);
        sc.particles.emit({
          x: screen.x,
          y: screen.y - 40,
          count: 16,
          colors: [SNOW_WHITE, SNOW_BLUE, 0x8ea6dc],
          speedMin: 80,
          speedMax: 300,
          angle: cangle + Math.PI,
          spread: 0.9,
          lifeMin: 0.3,
          lifeMax: 0.65,
          sizeMin: 0.5,
          sizeMax: 1.05,
          drag: 2,
          texture: "dot",
          alpha: 0.8,
          grow: 1.0,
        });
        emitRing(sc, x, y, 16, { color: FIRE, r0: 16, r1: 96, life: 0.35, width: 4, alpha: 0.75 });
        break;
      }
      case "boss_slam": {
        shake = Math.max(shake, 0.3);
        flash = Math.max(flash, 0.2);
        flashColor = 0xffd9b0;
        emitRing(sc, x, y, 8, {
          color: FIRE,
          r0: 24,
          r1: 340,
          life: 0.5,
          width: 10,
          alpha: 0.9,
          fill: 0.14,
        });
        emitRing(sc, x, y, 8, {
          color: 0xffffff,
          r0: 10,
          r1: 390,
          life: 0.65,
          width: 5,
          alpha: 0.75,
        });
        emitBurst(sc, x, y, 14, {
          count: 24,
          colors: [SNOW_WHITE, SNOW_BLUE, 0x8ea6dc, 0xffffff],
          speedMin: 90,
          speedMax: 360,
          lifeMin: 0.4,
          lifeMax: 0.85,
          sizeMin: 0.5,
          sizeMax: 1.0,
          gravity: 260,
          drag: 1.2,
          spin: 6,
          texture: "dot",
          alpha: 0.85,
          grow: 0.7,
        });
        break;
      }
      case "boss_summon": {
        emitRing(sc, x, y, 12, {
          color: VIOLET,
          r0: 20,
          r1: 250,
          life: 0.6,
          width: 6,
          alpha: 0.8,
          fill: 0.08,
        });
        emitRing(sc, x, y, 12, { color: PINK, r0: 10, r1: 185, life: 0.5, width: 4, alpha: 0.75 });
        emitBurst(sc, x, y, 44, {
          count: 18,
          colors: [VIOLET, PINK, 0xbfefff],
          speedMin: 60,
          speedMax: 220,
          lifeMin: 0.45,
          lifeMax: 0.8,
          sizeMin: 0.4,
          sizeMax: 0.85,
          drag: 1.6,
          texture: "star",
          spin: 5,
          alpha: 0.9,
        });
        break;
      }
      case "boss_die": {
        flash = Math.max(flash, 0.75);
        flashColor = 0xfff1cf;
        shake = Math.max(shake, 0.36);
        emitRing(sc, x, y, 30, {
          color: GOLD,
          r0: 20,
          r1: 480,
          life: 1.1,
          width: 9,
          alpha: 0.9,
          fill: 0.12,
        });
        emitRing(sc, x, y, 30, { color: TEAL, r0: 10, r1: 340, life: 0.9, width: 6, alpha: 0.85 });
        emitRing(sc, x, y, 30, { color: PINK, r0: 5, r1: 240, life: 0.7, width: 4, alpha: 0.8 });
        emitBurst(sc, x, y, 60, {
          count: 64,
          colors: [TEAL, VIOLET, PINK, GOLD, 0xffffff],
          speedMin: 80,
          speedMax: 470,
          lifeMin: 0.9,
          lifeMax: 1.9,
          sizeMin: 1.5,
          sizeMax: 3.1,
          gravity: 150,
          drag: 1.1,
          spin: 7,
          texture: "flake",
          stretchY: 1.7,
          alpha: 0.95,
        });
        emitBurst(sc, x, y, 60, {
          count: 30,
          colors: [GOLD, 0xffffff, 0xbfefff],
          speedMin: 40,
          speedMax: 260,
          lifeMin: 0.5,
          lifeMax: 1.0,
          sizeMin: 0.4,
          sizeMax: 0.9,
          drag: 1.3,
          texture: "star",
          spin: 5,
          alpha: 0.95,
        });
        break;
      }
      case "pickup": {
        emitBurst(sc, x, y, 22, {
          count: 7,
          colors: [TEAL, GOLD, 0xffffff],
          speedMin: 40,
          speedMax: 120,
          lifeMin: 0.4,
          lifeMax: 0.75,
          sizeMin: 0.4,
          sizeMax: 0.75,
          gravity: -40,
          drag: 1.6,
          texture: "star",
          spin: 6,
          alpha: 0.95,
        });
        emitBurst(sc, x, y, 22, {
          count: 4,
          colors: [TEAL, 0xffffff],
          speedMin: 30,
          speedMax: 90,
          lifeMin: 0.3,
          lifeMax: 0.5,
          sizeMin: 0.3,
          sizeMax: 0.55,
          drag: 2.5,
          texture: "dot",
          additive: true,
          alpha: 0.85,
          grow: 0.7,
        });
        emitRing(sc, x, y, 10, { color: TEAL, r0: 8, r1: 48, life: 0.35, width: 3, alpha: 0.8 });
        break;
      }
      case "swap": {
        emitBurst(sc, x, y, 22, {
          count: 8,
          colors: [FIRE, GOLD, TEAL],
          speedMin: 50,
          speedMax: 140,
          lifeMin: 0.4,
          lifeMax: 0.75,
          sizeMin: 0.4,
          sizeMax: 0.75,
          gravity: -30,
          drag: 1.6,
          texture: "star",
          spin: 7,
          alpha: 0.95,
        });
        emitBurst(sc, x, y, 22, {
          count: 6,
          colors: [GOLD, FIRE, TEAL],
          speedMin: 40,
          speedMax: 110,
          lifeMin: 0.3,
          lifeMax: 0.55,
          sizeMin: 0.3,
          sizeMax: 0.55,
          drag: 2.5,
          texture: "dot",
          additive: true,
          alpha: 0.9,
          grow: 0.7,
        });
        emitRing(sc, x, y, 10, { color: GOLD, r0: 8, r1: 56, life: 0.38, width: 3.5, alpha: 0.85 });
        break;
      }
      case "chest_open": {
        emitBurst(sc, x, y, 20, {
          count: 22,
          colors: [GOLD, FIRE, 0xffffff],
          speedMin: 60,
          speedMax: 230,
          angle: -Math.PI / 2,
          spread: 1.4,
          lifeMin: 0.5,
          lifeMax: 1.0,
          sizeMin: 0.35,
          sizeMax: 0.7,
          gravity: -50,
          drag: 1.8,
          texture: "dot",
          additive: true,
          alpha: 0.95,
          grow: 0.6,
        });
        emitBurst(sc, x, y, 20, {
          count: 10,
          colors: [GOLD, 0xffffff, FIRE],
          speedMin: 80,
          speedMax: 210,
          angle: -Math.PI / 2,
          spread: 1.2,
          lifeMin: 0.5,
          lifeMax: 0.95,
          sizeMin: 0.45,
          sizeMax: 0.85,
          gravity: -30,
          drag: 1.4,
          texture: "star",
          spin: 6,
          alpha: 0.95,
        });
        emitRing(sc, x, y, 10, {
          color: GOLD,
          r0: 10,
          r1: 118,
          life: 0.55,
          width: 5,
          alpha: 0.9,
          fill: 0.1,
        });
        emitRing(sc, x, y, 10, { color: FIRE, r0: 6, r1: 68, life: 0.4, width: 3, alpha: 0.8 });
        break;
      }
      case "downed": {
        emitRing(sc, x, y, 10, {
          color: 0x9fe8ff,
          r0: 12,
          r1: 82,
          life: 0.6,
          width: 4,
          alpha: 0.85,
          fill: 0.08,
        });
        emitBurst(sc, x, y, 24, {
          count: 10,
          colors: [SNOW_WHITE, 0x9fe8ff, SNOW_BLUE],
          speedMin: 30,
          speedMax: 95,
          lifeMin: 0.4,
          lifeMax: 0.7,
          sizeMin: 0.45,
          sizeMax: 0.85,
          gravity: 70,
          drag: 1.8,
          texture: "dot",
          alpha: 0.8,
          grow: 0.7,
        });
        break;
      }
      case "frozen": {
        flash = Math.max(flash, 0.14);
        flashColor = 0xbfe8ff;
        emitRing(sc, x, y, 10, {
          color: ICE,
          r0: 16,
          r1: 98,
          life: 0.7,
          width: 5,
          alpha: 0.9,
          fill: 0.18,
        });
        emitBurst(sc, x, y, 24, {
          count: 12,
          colors: [0xbfefff, ICE, 0xffffff],
          speedMin: 70,
          speedMax: 200,
          lifeMin: 0.4,
          lifeMax: 0.75,
          sizeMin: 0.45,
          sizeMax: 0.85,
          gravity: 230,
          spin: 7,
          texture: "shard",
        });
        emitBurst(sc, x, y, 24, {
          count: 8,
          colors: [0xbfefff, 0xffffff],
          speedMin: 30,
          speedMax: 100,
          lifeMin: 0.35,
          lifeMax: 0.65,
          sizeMin: 0.4,
          sizeMax: 0.8,
          drag: 2.2,
          texture: "dot",
          alpha: 0.75,
          grow: 0.8,
        });
        break;
      }
      case "freeze_warning": {
        emitRing(sc, x, y, 22, {
          color: 0xbfefff,
          r0: 28,
          r1: 54,
          life: 0.45,
          width: 3,
          alpha: 0.85,
        });
        break;
      }
      case "thaw": {
        emitBurst(sc, x, y, 22, {
          count: 5,
          colors: [PINK, FIRE, GOLD],
          speedMin: 30,
          speedMax: 75,
          angle: -Math.PI / 2,
          spread: 0.95,
          lifeMin: 0.7,
          lifeMax: 1.15,
          sizeMin: 0.5,
          sizeMax: 0.85,
          gravity: -30,
          drag: 1.4,
          texture: "heart",
          alpha: 0.95,
        });
        emitBurst(sc, x, y, 22, {
          count: 10,
          colors: [0x9fe8ff, SNOW_WHITE, GOLD],
          speedMin: 30,
          speedMax: 100,
          lifeMin: 0.35,
          lifeMax: 0.65,
          sizeMin: 0.3,
          sizeMax: 0.6,
          gravity: 60,
          drag: 2,
          texture: "dot",
          alpha: 0.85,
          grow: 0.7,
        });
        emitRing(sc, x, y, 12, { color: GOLD, r0: 14, r1: 76, life: 0.55, width: 4, alpha: 0.9 });
        break;
      }
      case "exit_fire": {
        flash = Math.max(flash, 0.18);
        flashColor = 0xfff0cc;
        emitRing(sc, x, y, 8, { color: GOLD, r0: 16, r1: 135, life: 0.5, width: 5, alpha: 0.85 });
        emitBurst(sc, x, y, 16, {
          count: 18,
          colors: [GOLD, TEAL, 0xffffff],
          speedMin: 80,
          speedMax: 270,
          angle: -Math.PI / 2,
          spread: 0.95,
          lifeMin: 0.5,
          lifeMax: 0.95,
          sizeMin: 0.45,
          sizeMax: 0.85,
          gravity: 60,
          drag: 1.2,
          texture: "star",
          spin: 6,
          alpha: 0.95,
        });
        emitBurst(sc, x, y, 16, {
          count: 10,
          colors: [SNOW_WHITE, 0xffffff, TEAL],
          speedMin: 60,
          speedMax: 200,
          angle: -Math.PI / 2,
          spread: 1.1,
          lifeMin: 0.35,
          lifeMax: 0.7,
          sizeMin: 0.5,
          sizeMax: 0.95,
          drag: 1.5,
          texture: "dot",
          alpha: 0.5,
          grow: 1.2,
        });
        break;
      }
      case "collapse": {
        flash = Math.max(flash, 0.22);
        flashColor = 0xd8ecff;
        shake = Math.max(shake, 0.55);
        emitRing(sc, x, y, 14, {
          color: SNOW_WHITE,
          r0: 20,
          r1: 420,
          life: 0.9,
          width: 7,
          alpha: 0.8,
          fill: 0.08,
        });
        emitBurst(sc, x, y, 40, {
          count: 34,
          colors: [SNOW_WHITE, SNOW_BLUE, 0x8ea6dc, ICE],
          speedMin: 80,
          speedMax: 340,
          angle: -Math.PI / 2,
          spread: 1.3,
          lifeMin: 0.4,
          lifeMax: 0.9,
          sizeMin: 0.5,
          sizeMax: 1.0,
          gravity: 400,
          spin: 8,
          texture: "shard",
        });
        emitBurst(sc, x, y, 40, {
          count: 18,
          colors: [SNOW_WHITE, 0xffffff],
          speedMin: 40,
          speedMax: 200,
          lifeMin: 0.5,
          lifeMax: 1.0,
          sizeMin: 0.65,
          sizeMax: 1.3,
          drag: 1.2,
          texture: "dot",
          alpha: 0.45,
          grow: 1.4,
        });
        break;
      }
      case "exit_timer": {
        emitRing(sc, x, y, 6, { color: GOLD, r0: 12, r1: 34, life: 0.32, width: 2.5, alpha: 0.6 });
        break;
      }
      case "carry":
      case "drop": {
        emitBurst(sc, x, y, 20, {
          count: 4,
          colors: [0xbfefff, 0xffffff],
          speedMin: 30,
          speedMax: 90,
          lifeMin: 0.25,
          lifeMax: 0.45,
          sizeMin: 0.3,
          sizeMax: 0.55,
          drag: 2.4,
          texture: "star",
          spin: 5,
          alpha: 0.85,
        });
        break;
      }
      case "victory": {
        flash = Math.max(flash, 0.45);
        flashColor = 0xfff1cf;
        emitRing(sc, x, y, 24, {
          color: GOLD,
          r0: 20,
          r1: 420,
          life: 1.1,
          width: 8,
          alpha: 0.9,
          fill: 0.1,
        });
        emitBurst(sc, x, y, 40, {
          count: 52,
          colors: [TEAL, VIOLET, PINK, GOLD, 0xffffff],
          speedMin: 80,
          speedMax: 420,
          lifeMin: 0.9,
          lifeMax: 1.8,
          sizeMin: 1.4,
          sizeMax: 2.8,
          gravity: 150,
          drag: 1.1,
          spin: 7,
          texture: "flake",
          stretchY: 1.7,
          alpha: 0.95,
        });
        break;
      }
      case "wipe": {
        flash = Math.max(flash, 0.34);
        flashColor = 0x9fb4e8;
        emitRing(sc, x, y, 20, {
          color: 0x7f96d8,
          r0: 30,
          r1: 320,
          life: 1.0,
          width: 6,
          alpha: 0.7,
        });
        emitBurst(sc, x, y, 30, {
          count: 20,
          colors: [0xbfd0f5, 0x8ea6dc, 0xffffff],
          speedMin: 30,
          speedMax: 140,
          lifeMin: 0.8,
          lifeMax: 1.6,
          sizeMin: 0.4,
          sizeMax: 0.85,
          gravity: 30,
          drag: 1.2,
          texture: "dot",
          alpha: 0.7,
          grow: 0.8,
        });
        break;
      }
      default:
        break;
    }
  }

  type RingEmitLocal = Parameters<RingSystem["emit"]>[0];

  // -------------------------------------------------------------------------
  // Igloo enter / exit transitions
  // -------------------------------------------------------------------------

  function disposeSnapshot(sc: SceneObjects): void {
    if (sc.snapTexture) {
      sc.snapSprite.texture = store.white;
      sc.snapTexture.destroy(true);
      sc.snapTexture = null;
    }
  }

  function hideTransitionOverlays(sc: SceneObjects): void {
    sc.snapSprite.visible = false;
    sc.washSprite.visible = false;
    sc.bloomSprite.visible = false;
    for (const g of sc.glitterSprites) g.visible = false;
    sc.transitionLayer.visible = false;
  }

  function endTransition(sc: SceneObjects): void {
    transition = null;
    disposeSnapshot(sc);
    hideTransitionOverlays(sc);
  }

  /** Grabs the currently displayed stage as a snapshot texture (null → bloom-only fallback). */
  function captureStageSnapshot(): Texture | null {
    const application = app;
    if (!application) return null;
    const w = Math.max(1, Math.round(paneW));
    const h = Math.max(1, Math.round(paneH));
    // 1) Preferred: GPU-only render-to-texture (no canvas readback / readPixels).
    try {
      const rt = RenderTexture.create({
        width: w,
        height: h,
        resolution: 1,
        antialias: false,
      });
      application.renderer.render({ container: application.stage, target: rt, clear: true });
      rt.source.scaleMode = "linear";
      return rt;
    } catch (err) {
      if (!snapshotFallbackLogged) {
        snapshotFallbackLogged = true;
        console.warn("[render] GPU snapshot failed, falling back to extract", err);
      }
    }
    // 2) Fallback: legacy canvas extraction (slower; may use readback).
    try {
      const extract = application.renderer.extract as unknown as {
        canvas?: (target: unknown) => HTMLCanvasElement | null;
      };
      if (!extract || typeof extract.canvas !== "function") return null;
      const frame = new Rectangle(0, 0, w, h);
      let src = extract.canvas({ target: application.stage, frame, resolution: 1 });
      if (!src || !(src.width > 0) || !(src.height > 0)) {
        src = extract.canvas(application.stage);
      }
      if (!src) return null;
      const sw = Math.max(0, Math.floor(src.width));
      const sh = Math.max(0, Math.floor(src.height));
      if (!(sw > 0 && sh > 0)) return null;
      const copy = document.createElement("canvas");
      copy.width = sw;
      copy.height = sh;
      const ctx = copy.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(src, 0, 0);
      const texture = Texture.from(copy);
      texture.source.scaleMode = "linear";
      return texture;
    } catch (err) {
      if (!snapshotFallbackLogged) {
        snapshotFallbackLogged = true;
        console.warn("[render] stage snapshot failed; using bloom-only transition", err);
      }
      return null;
    }
  }

  function beginEnterTransition(
    sc: SceneObjects,
    state: RunState,
    prevCam: CameraState | null,
  ): void {
    const interior = state.interior;
    if (!interior) return;
    endTransition(sc);
    const geo: InteriorGeometry = {
      width: interior.width,
      height: interior.height,
      entry: { ...interior.entry },
      exit: { ...interior.exit },
    };
    lastInteriorGeo = geo;
    // Focus the exterior zoom on the igloo dome as it was seen in the last field frame.
    let fx = paneW / 2;
    let fy = paneH * 0.55;
    if (prevCam) {
      const dome = groundToScreen(state.layout.igloo.x, state.layout.igloo.y);
      const s = worldToScreen(dome.x, dome.y - 34, prevCam, paneW, paneH);
      if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
        fx = clamp(s.x, 24, paneW - 24);
        fy = clamp(s.y, 24, paneH - 24);
      }
    }
    const snapshot = captureStageSnapshot();
    transition = { kind: "enter", elapsed: 0, focusX: fx, focusY: fy, geo, hasSnapshot: false };
    sc.snapTexture = snapshot;
    if (snapshot) {
      sc.snapSprite.texture = snapshot;
      transition.hasSnapshot = true;
    }
  }

  function beginExitTransition(sc: SceneObjects, prevCam: CameraState | null): void {
    const prevGeo = lastInteriorGeo;
    endTransition(sc);
    const geo: InteriorGeometry = prevGeo ?? {
      width: 16,
      height: 11,
      entry: { x: 11.8, y: 9.3, radius: 1.6 },
      exit: { x: 1.5, y: 2.0, w: 2.4, h: 1.4 },
    };
    // Focus on the TOP exit mat as it was seen in the last interior frame.
    let fx = paneW / 2;
    let fy = paneH * 0.3;
    if (prevCam) {
      const f = exitFocusWorld(geo);
      const s = worldToScreen(f.x, f.y, prevCam, paneW, paneH);
      if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
        fx = clamp(s.x, 24, paneW - 24);
        fy = clamp(s.y, 24, paneH - 24);
      }
    }
    const snapshot = captureStageSnapshot();
    transition = { kind: "exit", elapsed: 0, focusX: fx, focusY: fy, geo, hasSnapshot: false };
    sc.snapTexture = snapshot;
    if (snapshot) {
      sc.snapSprite.texture = snapshot;
      transition.hasSnapshot = true;
    }
  }

  function applySnapshotSprite(
    sc: SceneObjects,
    tt: StageTransition,
    scale: number,
    towardCenter: number,
    panUp = 0,
  ): void {
    const tex = sc.snapTexture;
    if (!tt.hasSnapshot || !tex) return;
    const pose = snapshotSpritePose(
      tt.focusX,
      tt.focusY,
      paneW,
      paneH,
      scale,
      towardCenter,
      0,
      -panUp,
    );
    const baseX = paneW / Math.max(1, tex.width);
    const baseY = paneH / Math.max(1, tex.height);
    sc.snapSprite.position.set(pose.x, pose.y);
    sc.snapSprite.scale.set(baseX * pose.scale, baseY * pose.scale);
  }

  function applyGlitter(
    sc: SceneObjects,
    amount: number,
    centerX: number,
    centerY: number,
    warm: boolean,
  ): void {
    const active = amount > 0.02;
    const travel = (1 - clamp(amount, 0, 1)) * 230 + 18;
    for (let i = 0; i < sc.glitterSprites.length; i++) {
      const sp = sc.glitterSprites[i];
      const seed = sc.glitterSeeds[i];
      if (!sp || !seed) continue;
      if (!active) {
        sp.visible = false;
        continue;
      }
      sp.visible = true;
      const r = seed.dist * travel;
      sp.position.set(
        centerX + Math.cos(seed.angle) * r,
        centerY + Math.sin(seed.angle) * r * 0.72,
      );
      sp.rotation = seed.phase + animTime * seed.spin;
      const twinkle = 0.65 + 0.35 * Math.sin(animTime * 9 + seed.phase * 3);
      sp.scale.set(seed.size * (0.55 + 0.65 * amount));
      sp.alpha = clamp(amount * twinkle * 0.95, 0, 0.95);
      sp.tint = warm && i % 3 === 0 ? 0xffe6b0 : seed.color;
    }
  }

  /** Advances/renders the enter overlay and sets cameraState; ends itself when done. */
  function showEnterOverlay(sc: SceneObjects, tt: StageTransition): void {
    const fit = roomFitPose(tt.geo, paneW, paneH);
    const entry = interiorEntryPose(tt.geo, paneW, paneH);
    const sample = sampleEnterTransition(tt.elapsed, fit, entry);
    cameraState = {
      x: sample.camera.x,
      y: sample.camera.y,
      zoom: sample.camera.zoom,
      initialized: true,
    };
    sc.transitionLayer.visible = true;
    sc.snapSprite.visible = tt.hasSnapshot && sample.snapshotAlpha > 0.01;
    if (sc.snapSprite.visible) {
      applySnapshotSprite(sc, tt, sample.snapshotScale, sample.snapshotTowardCenter);
      sc.snapSprite.alpha = sample.snapshotAlpha;
    }
    const cx = paneW / 2;
    const cy = paneH / 2;
    const fx = lerp(tt.focusX, cx, sample.snapshotTowardCenter);
    const fy = lerp(tt.focusY, cy, sample.snapshotTowardCenter);
    sc.washSprite.visible = sample.washAlpha > 0.004;
    if (sc.washSprite.visible) {
      sc.washSprite.position.set(cx, cy);
      sc.washSprite.scale.set((paneW / 4) * 1.03, (paneH / 4) * 1.03);
      sc.washSprite.tint = 0xe4f1ff;
      sc.washSprite.alpha = clamp(sample.washAlpha, 0, 1);
    }
    sc.bloomSprite.visible = sample.bloomAlpha > 0.004;
    if (sc.bloomSprite.visible) {
      sc.bloomSprite.position.set(fx, fy);
      sc.bloomSprite.scale.set((paneW / 128) * 2.3, (paneH / 128) * 2.0);
      sc.bloomSprite.tint = 0xdff3ff;
      sc.bloomSprite.alpha = clamp(sample.bloomAlpha * 0.85, 0, 0.9);
    }
    applyGlitter(sc, sample.glitter, fx, fy, false);
    if (sample.done) {
      cameraState = { x: fit.x, y: fit.y, zoom: fit.zoom, initialized: true };
      endTransition(sc);
    }
  }

  /**
   * Advances/renders the exit overlay over the exterior collapse scene. Returns the zoom
   * multiplier for the underlying collapse camera (slight push-in settling to 1.0).
   */
  function updateExitOverlay(sc: SceneObjects, tt: StageTransition): number {
    const sample = sampleExitTransition(tt.elapsed);
    sc.transitionLayer.visible = true;
    sc.snapSprite.visible = tt.hasSnapshot && sample.snapshotAlpha > 0.01;
    if (sc.snapSprite.visible) {
      applySnapshotSprite(sc, tt, sample.snapshotScale, sample.snapshotTowardCenter, sample.panUp);
      sc.snapSprite.alpha = sample.snapshotAlpha;
    }
    const cx = paneW / 2;
    const cy = paneH / 2;
    // Focus drifts toward the TOP exit mat and slightly up while zooming out of the room.
    const fx = lerp(tt.focusX, cx, sample.snapshotTowardCenter);
    const fy = lerp(tt.focusY - sample.panUp, cy, sample.snapshotTowardCenter);
    // Subtle soft tint only around the crossfade (≤ 0.20) — never a white flash.
    sc.washSprite.visible = sample.washAlpha > 0.004;
    if (sc.washSprite.visible) {
      sc.washSprite.position.set(cx, cy);
      sc.washSprite.scale.set((paneW / 4) * 1.03, (paneH / 4) * 1.03);
      sc.washSprite.tint = 0xeef4ff;
      sc.washSprite.alpha = clamp(sample.washAlpha, 0, 0.22);
    }
    // Restrained warm-ice bloom centred on the exit point, peaking at the crossfade start.
    sc.bloomSprite.visible = sample.bloomAlpha > 0.004;
    if (sc.bloomSprite.visible) {
      sc.bloomSprite.position.set(fx, fy);
      sc.bloomSprite.scale.set((paneW / 128) * 1.35, (paneH / 128) * 1.3);
      sc.bloomSprite.tint = 0xfff0d4;
      sc.bloomSprite.alpha = clamp(sample.bloomAlpha, 0, 0.45);
    }
    applyGlitter(sc, sample.glitter, fx, fy, true);
    if (sample.done) endTransition(sc);
    return sample.exteriorZoom;
  }

  /**
   * collapse → next field leg / boss arena: snapshot the last collapse frame (already taken
   * by the caller) and crossfade it over the new scene while its camera settles from a slight
   * push-in back to its normal pose.
   */
  function beginAdvanceTransition(
    sc: SceneObjects,
    prevCam: CameraState | null,
    paneWpx: number,
    paneHpx: number,
  ): void {
    endTransition(sc);
    let fx = paneWpx * 0.5;
    let fy = paneHpx * 0.52;
    if (prevCam && lastCollapseFocusWorld) {
      const s = worldToScreen(
        lastCollapseFocusWorld.x,
        lastCollapseFocusWorld.y,
        prevCam,
        paneWpx,
        paneHpx,
      );
      if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
        fx = clamp(s.x, 24, paneWpx - 24);
        fy = clamp(s.y, 24, paneHpx - 24);
      }
    }
    const snapshot = captureStageSnapshot();
    const geo: InteriorGeometry = lastInteriorGeo ?? {
      width: 16,
      height: 11,
      entry: { x: 11.8, y: 9.3, radius: 1.6 },
      exit: { x: 1.5, y: 2.0, w: 2.4, h: 1.4 },
    };
    transition = { kind: "advance", elapsed: 0, focusX: fx, focusY: fy, geo, hasSnapshot: false };
    sc.snapTexture = snapshot;
    if (snapshot) {
      sc.snapSprite.texture = snapshot;
      transition.hasSnapshot = true;
    }
  }

  /** Advances/renders the collapse → next-scene overlay; returns the new-scene zoom settle. */
  function updateAdvanceOverlay(sc: SceneObjects, tt: StageTransition): number {
    const sample = sampleAdvanceTransition(tt.elapsed);
    sc.transitionLayer.visible = true;
    sc.snapSprite.visible = tt.hasSnapshot && sample.snapshotAlpha > 0.01;
    if (sc.snapSprite.visible) {
      applySnapshotSprite(sc, tt, sample.snapshotScale, sample.snapshotTowardCenter);
      sc.snapSprite.alpha = sample.snapshotAlpha;
    }
    const cx = paneW / 2;
    const cy = paneH / 2;
    const fx = lerp(tt.focusX, cx, sample.snapshotTowardCenter);
    const fy = lerp(tt.focusY, cy, sample.snapshotTowardCenter);
    sc.washSprite.visible = sample.washAlpha > 0.004;
    if (sc.washSprite.visible) {
      sc.washSprite.position.set(cx, cy);
      sc.washSprite.scale.set((paneW / 4) * 1.03, (paneH / 4) * 1.03);
      sc.washSprite.tint = 0xe6f1ff;
      sc.washSprite.alpha = clamp(sample.washAlpha, 0, 0.25);
    }
    sc.bloomSprite.visible = sample.bloomAlpha > 0.004;
    if (sc.bloomSprite.visible) {
      sc.bloomSprite.position.set(cx, cy);
      sc.bloomSprite.scale.set((paneW / 128) * 1.6, (paneH / 128) * 1.4);
      sc.bloomSprite.tint = 0xdff3ff;
      sc.bloomSprite.alpha = clamp(sample.bloomAlpha, 0, 0.32);
    }
    applyGlitter(sc, sample.glitter * 0.85, fx, fy, false);
    if (sample.done) endTransition(sc);
    return sample.exteriorZoom;
  }

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------

  function syncScreen(application: Application): void {
    const w = application.screen.width;
    const h = application.screen.height;
    paneW = w;
    paneH = h;
    if (w === syncedW && h === syncedH) return;
    syncedW = w;
    syncedH = h;
    const sc = scene;
    if (!sc) return;
    const sx = Math.max(1, w) / 4;
    const sy = Math.max(1, h) / 4;
    sc.bgSprite.scale.set(sx, sy);
    sc.gradeSprite.scale.set(sx, sy);
    sc.flashSprite.scale.set(sx, sy);
    sc.weather.resize(w, h);
  }

  function drawFrame(frame: RenderFrame): void {
    const application = app;
    const sc = scene;
    if (!application || !sc || destroyed) return;
    const state = frame.state;
    if (!state || !state.layout || !Array.isArray(state.penguins)) return;

    let dt = Number.isFinite(frame.dt) ? frame.dt : 0;
    dt = clamp(dt, 0, 0.05);
    animTime += dt;

    syncScreen(application);
    if (paneW < 2 || paneH < 2) return;

    // New run? (the sim clock restarts) — clear per-run effect bookkeeping.
    if (!Number.isFinite(lastStateTime) || state.time < lastStateTime - 0.01) {
      seenEvents.clear();
      lastPhase = null;
      cameraState = null;
      resetSplitViewState(splitView);
      sc.rings.clear();
      sc.particles.clear();
      approachBias = 0;
      endTransition(sc);
      lastInteriorGeo = null;
      lastCollapseFocusWorld = null;
    }
    lastStateTime = state.time;

    const localSet = new Set(frame.localIds);
    if (frame.events && frame.events.length > 0) {
      for (const ev of frame.events) {
        if (seenEvents.has(ev.id)) continue;
        seenEvents.add(ev.id);
        handleEvent(sc, ev, state);
      }
      if (seenEvents.size > 4000) {
        const drop = seenEvents.size - 2000;
        let k = 0;
        for (const id of seenEvents) {
          seenEvents.delete(id);
          if (++k >= drop) break;
        }
      }
    }

    const mode = toMode(state.phase);

    // Cinematic igloo enter / exit detection MUST run before the layout rebuild or any scene
    // mutation, so the snapshot still shows the previously displayed exterior/interior frame.
    const prevPhase = lastPhase;
    if (prevPhase !== null && prevPhase !== state.phase) {
      const prevMode = toMode(prevPhase);
      if (state.phase === "igloo_interior" && prevMode === "field" && state.interior) {
        beginEnterTransition(sc, state, cameraState);
      } else if (state.phase === "collapse" && prevMode === "interior") {
        beginExitTransition(sc, cameraState);
      } else if ((state.phase === "field" || state.phase === "boss") && prevPhase === "collapse") {
        // collapse → next field leg / boss arena: crossfade from the last collapse frame.
        beginAdvanceTransition(sc, cameraState, paneW, paneH);
      } else {
        endTransition(sc);
      }
    }
    const sig = layoutSignature(state, mode);
    if (sig !== layoutSig) rebuildLayout(sc, state, mode);
    if (mode === "interior" && state.interior) {
      lastInteriorGeo = {
        width: state.interior.width,
        height: state.interior.height,
        entry: { ...state.interior.entry },
        exit: { ...state.interior.exit },
      };
    }
    if (mode === "collapse") {
      const ig = groundToScreen(state.layout.igloo.x, state.layout.igloo.y);
      lastCollapseFocusWorld = { x: ig.x, y: ig.y - 34 };
    }

    // Camera: snap on ordinary phase changes; the enter transition owns the interior camera
    // (entry-zoom → room fit) while the exit transition overlays a snapshot on the exterior.
    if (lastPhase !== state.phase) {
      cameraState = null;
      resetSplitViewState(splitView);
      lastPhase = state.phase;
    }
    const locals = selectLocals(state.penguins, frame.localIds);
    const localPaneIds = locals.map((p) => p.id);
    const fullRect: PaneRect = { x: 0, y: 0, w: paneW, h: paneH };
    // Dynamic split view (spec §4) applies on the open field (and results overlay); interior,
    // collapse, boss and the cinematic transitions stay single-pane.
    const splitEligible = !transition && (mode === "field" || mode === "results");
    let panes: SplitPane[];
    let cam: CameraPose;
    if (splitEligible) {
      // Only normal / carrying penguins own a camera. Downed and frozen-solid locals keep
      // theirs for a short grace period, then merge into the remaining alive panes.
      const splitLocals = locals.map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        active: p.state === "normal" || p.state === "carrying",
      }));
      panes = updateSplitView(splitView, splitLocals, paneW, paneH, dt);
      if (panes.length === 0) {
        const fallback = desiredCamera(state, frame.localIds, paneW, paneH);
        panes = [
          {
            key: localPaneIds.join(","),
            ids: localPaneIds,
            rect: fullRect,
            cam: { ...fallback, initialized: true },
          },
        ];
      }
      cameraState = { ...panes[0].cam, initialized: true };
      cam = panes[0].cam;
    } else {
      resetSplitViewState(splitView);
      const desired = desiredCamera(state, frame.localIds, paneW, paneH);
      let sceneZoomFactor = 1;
      if (transition) {
        transition.elapsed += dt;
        if (transition.kind === "enter") {
          // Sets cameraState each frame; on completion cameraState is already the room fit pose.
          showEnterOverlay(sc, transition);
        } else if (transition.kind === "exit") {
          sceneZoomFactor = updateExitOverlay(sc, transition);
          cameraState = smoothCamera(cameraState, desired, dt);
        } else {
          // collapse → field / boss: new scene camera settles from a slight push-in.
          sceneZoomFactor = updateAdvanceOverlay(sc, transition);
          cameraState = smoothCamera(cameraState, desired, dt);
        }
      } else {
        cameraState = smoothCamera(cameraState, desired, dt);
      }
      const baseCam: CameraPose = cameraState ?? desired;
      // Under the exit / advance crossfade the newly revealed scene's camera eases from a
      // slight push-in back to its exact normal pose (factor 1 at completion → no snap).
      cam =
        sceneZoomFactor !== 1
          ? { x: baseCam.x, y: baseCam.y, zoom: baseCam.zoom * sceneZoomFactor }
          : baseCam;
      panes = [
        {
          key: localPaneIds.join(","),
          ids: localPaneIds,
          rect: fullRect,
          cam: { ...cam, initialized: true },
        },
      ];
    }
    const multiPane = panes.length > 1;

    // Weather inputs. On field legs the wind blows from the igloo toward the local players
    // (walking into the wind leads to the next igloo). Walking toward the igloo calms the
    // storm by up to 0.18 (smoothed τ = 0.25 s); walking away intensifies it by the same.
    const storm = sceneStormFactor(state, frame.localIds);
    const approachTarget = approachIntent(state, frame.localIds);
    approachBias = smoothApproach(approachBias, approachTarget, dt);
    const approachDelta = mode === "field" ? APPROACH_STORM_DELTA * approachBias : 0;
    const stormEff = clamp(storm - approachDelta + surge * 0.45, 0.04, 1);
    const windDir = windDirection(state, frame.localIds);
    const wparams = weatherParams(stormEff, state.phase, reducedMotion, windDir);
    if (mode === "field") {
      // Approaching also brightens the aurora a touch (warm reward shimmer is added below).
      wparams.auroraAlpha = clamp(wparams.auroraAlpha + 0.1 * approachBias, 0, 1);
    }

    // Decaying screen effects + collapse rumble.
    // Screen shake is deliberately gentle: max world offset 4 px X / 2.5 px Y at shake = 1,
    // low frequencies (~50 / ~37.5 rad/s) and a quicker decay. Collapse drama comes from
    // wind, ice debris and the igloo breaking apart, not camera violence.
    shake = Math.max(0, shake - dt * 3.0);
    flash = Math.max(0, flash - dt * 2.6);
    surge = Math.max(0, surge - dt / 1.5);
    if (mode === "collapse") {
      const progress = collapseProgress(state.collapseTimer, COLLAPSE_TIME);
      shake = Math.max(shake, 0.08 + 0.22 * progress);
      collapseAmbient(sc, state, dt, progress);
    }

    // World transform + gentle screen shake (single-pane path; split panes set their own
    // transform per pane render below).
    const shakePower = shake * shake;
    const shx = Math.sin(animTime * 50) * 4 * shakePower;
    const shy = Math.cos(animTime * 37.5) * 2.5 * shakePower;
    if (!multiPane) {
      sc.world.visible = true;
      sc.world.scale.set(cam.zoom);
      sc.world.position.set(paneW / 2 - cam.x * cam.zoom + shx, paneH / 2 - cam.y * cam.zoom + shy);
      sc.paneLayer.visible = false;
      sc.paneSeams.visible = false;
      // Aurora screen-space ribbons inside the world, over the ground below props.
      sc.auroraLayer.position.set(cam.x, cam.y);
      sc.auroraLayer.scale.set(1 / cam.zoom);
      updateAurora(sc, wparams.auroraAlpha);
    }

    updateGround(sc, state, mode, panes);
    animateStatic(sc, state, mode, dt);

    updateChests(sc, state, dt);
    updateGroundItems(sc, state, localSet, dt);
    updateMotes(sc, state, dt);
    // Keep name labels readable in the smallest pane when split zooms differ.
    let labelZoom = cam.zoom;
    for (const pane of panes) labelZoom = Math.min(labelZoom, pane.cam.zoom);
    const labelCam: CameraPose = { x: cam.x, y: cam.y, zoom: labelZoom };
    updatePenguins(sc, state, labelCam, dt, localSet, mode, wparams);
    updateEnemies(sc, state, dt);
    updateBoss(sc, state, dt);
    updateProjectiles(sc, state, dt);
    drawBossOverlays(sc, state, mode);

    sc.particles.update(dt);
    sc.rings.update(dt);

    updateWeatherAndGrade(sc, wparams, dt);

    // Subtle warm additive glow pulse while approaching the igloo (never washes the scene).
    const warm = mode === "field" && approachBias > 0.02;
    sc.warmGlow.visible = warm;
    if (warm) {
      const pulse = 0.82 + 0.18 * Math.sin(animTime * 2.6);
      sc.warmGlow.position.set(paneW / 2, paneH * 0.56);
      sc.warmGlow.scale.set((paneW / 128) * 1.9, (paneH / 128) * 1.55);
      sc.warmGlow.alpha = Math.max(0, approachBias) * 0.075 * pulse;
    }

    drawIndicators(sc, state, panes, localSet);

    if (multiPane) {
      renderSplitPanes(application, sc, panes, wparams.auroraAlpha, shx, shy);
    }
  }

  // -------------------------------------------------------------------------
  // Boot / destroy
  // -------------------------------------------------------------------------

  let drawFailureLogged = false;

  function startTicker(application: Application): void {
    const onTick = (): void => {
      const frame = latestFrame;
      if (!frame || destroyed) return;
      try {
        drawFrame(frame);
      } catch (err) {
        if (!drawFailureLogged) {
          drawFailureLogged = true;
          console.error("[render] frame draw failed", err);
        }
      }
    };
    application.ticker.add(onTick);
    tickerCleanup = () => {
      application.ticker.remove(onTick);
    };
  }
  let tickerCleanup: (() => void) | null = null;

  async function initApplication(): Promise<Application> {
    const baseOptions = {
      resizeTo: host,
      background: 0x0d1330,
      antialias: false,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      powerPreference: "high-performance" as const,
    };
    try {
      const instance = new Application();
      await instance.init({ ...baseOptions, preference: "webgl" });
      return instance;
    } catch (webglError) {
      console.warn("[render] WebGL init failed, retrying with the canvas renderer", webglError);
      const fallback = new Application();
      await fallback.init({ ...baseOptions, preference: "canvas" });
      return fallback;
    }
  }

  async function boot(): Promise<void> {
    const baseUrl = (import.meta.env && import.meta.env.BASE_URL) || "/";
    const loadPromise = store.loadAll(baseUrl);
    reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion = reducedMotionQuery.matches;
    motionListener = (ev: MediaQueryListEvent): void => {
      reducedMotion = ev.matches;
    };
    if (typeof reducedMotionQuery.addEventListener === "function") {
      reducedMotionQuery.addEventListener("change", motionListener);
    } else if (typeof reducedMotionQuery.addListener === "function") {
      reducedMotionQuery.addListener(motionListener);
    }

    let instance: Application | null = null;
    try {
      instance = await initApplication();
    } catch (err) {
      console.error("[render] Could not initialise any Pixi renderer", err);
    }
    if (destroyed) {
      if (instance) {
        try {
          instance.destroy(true, { children: true });
        } catch {
          // ignore
        }
      }
      await loadPromise.catch(() => undefined);
      resolveReady();
      return;
    }
    if (!instance) {
      await loadPromise.catch(() => undefined);
      resolveReady();
      return;
    }
    app = instance;
    const canvas = instance.canvas;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.pointerEvents = "none";
    if (canvas.parentNode !== host) host.appendChild(canvas);

    scene = buildScene(instance);

    resizeObserver = new ResizeObserver(() => {
      if (!app || destroyed) return;
      try {
        app.resize();
      } catch {
        // resizeTo missing — the next frame still reads app.screen
      }
    });
    resizeObserver.observe(host);

    await loadPromise.catch(() => undefined);
    if (destroyed) {
      resolveReady();
      return;
    }
    syncScreen(instance);
    startTicker(instance);
    resolveReady();
  }

  void boot();

  return {
    ready,
    render(frame: RenderFrame): void {
      if (destroyed) return;
      latestFrame = frame;
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      latestFrame = null;
      tickerCleanup?.();
      tickerCleanup = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      if (reducedMotionQuery && motionListener) {
        try {
          reducedMotionQuery.removeEventListener("change", motionListener);
        } catch {
          // ignore
        }
      }
      motionListener = null;
      reducedMotionQuery = null;
      if (scene) endTransition(scene);
      const instance = app;
      app = null;
      scene = null;
      if (instance) {
        try {
          instance.destroy(true, { children: true });
        } catch (err) {
          console.warn("[render] Pixi destroy failed", err);
        }
      }
      store.destroy();
    },
  };
}
