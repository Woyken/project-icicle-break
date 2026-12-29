/**
 * Multiplayer protocol types, message shapes, validation helpers and the pure
 * state ↔ snapshot builders/mergers from docs/mp-contract.md.
 *
 * Pure TypeScript: no Trystero/browser dependency (except optional crypto for
 * random tokens), so it can be unit-tested in Node.
 */

import { COLORS } from "../sim/constants";
import type {
  Boss,
  BossState,
  Chest,
  CollapseNext,
  Enemy,
  EnemyState,
  EnemyType,
  Equipment,
  GroundItem,
  GroundItemKind,
  HeatMote,
  InteriorState,
  ItemId,
  LegLayout,
  Penguin,
  PenguinState,
  PlayerInput,
  Projectile,
  ProjectileKind,
  ProjectileTeam,
  RunPhase,
  RunResult,
  RunState,
  SimEvent,
  Slot,
  WeaponId,
} from "../sim/types";
import type { Vec2 } from "../sim/math";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const NET_NAME_MAX = 14;
export const MAX_NET_PENGUINS = 6;

// ---------------------------------------------------------------------------
// Lobby / roster
// ---------------------------------------------------------------------------

export interface NetPenguinSpec {
  name: string;
  colorIndex: number;
}

export interface NetRosterPenguin {
  name: string;
  colorIndex: number;
  penguinId: number | null;
  /** Ready-vote checkmark for this player (all local penguins on a device vote together). */
  ready?: boolean;
}

export interface NetRosterEntry {
  peerId: string;
  label: string;
  isHost: boolean;
  connected: boolean;
  penguins: NetRosterPenguin[];
  /** Lobby ready/start vote (checkmark on the device card). */
  ready?: boolean;
}

// ---------------------------------------------------------------------------
// Static run state (JSON-safe)
// ---------------------------------------------------------------------------

export interface RunStaticPartyMember {
  id: number;
  name: string;
  colorIndex: number;
  peerId: string;
}

export type RunStaticInterior = Omit<InteriorState, "exitTimer" | "exitRunning" | "exitTickSound">;

export interface RunStaticState {
  runId: number;
  seed: number;
  phase: RunPhase;
  leg: number;
  party: RunStaticPartyMember[];
  layout: LegLayout;
  interior: RunStaticInterior | null;
  bossFires: Vec2[] | null;
  wrecks: Vec2[];
}

// ---------------------------------------------------------------------------
// View snapshot (binary-encoded per 15 Hz)
// ---------------------------------------------------------------------------

export interface SnapshotPenguin {
  id: number;
  x: number;
  y: number;
  facingX: number;
  facingY: number;
  state: PenguinState;
  heat: number;
  maxHeat: number;
  frostbite: boolean;
  thawUsed: boolean;
  thawProgress: number;
  carryingId: number | null;
  carriedBy: number | null;
  equipped: Equipment;
  basicCooldown: number;
  icicleCooldown: number;
  attackAnimTimer: number;
  attackAnimKind: WeaponId | null;
  attackCount: number;
  spawnTimer: number;
  knockX: number;
  knockY: number;
  interactWasDown: boolean;
  interactPressed: boolean;
}

export interface SnapshotEnemy {
  id: number;
  type: EnemyType;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  targetId: number | null;
  attackTimer: number;
  fleeTimer: number;
  stealing: boolean;
  telegraph: boolean;
  chillFactor: number;
  chillTimer: number;
  isAdd: boolean;
  knockX: number;
  knockY: number;
  farTimer: number;
}

export type ProjectileAttackKind = WeaponId | "icicle" | "frostball";

export interface SnapshotProjectile {
  id: number;
  kind: ProjectileKind;
  team: ProjectileTeam;
  ownerId: number | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  radius: number;
  damage: number;
  knockback: number;
  ttl: number;
  maxTtl: number;
  traveled: number;
  maxRange: number;
  /** Extra enemies this projectile may still pierce (`Infinity` for the fish). */
  pierceLeft: number;
  hitIds: number[];
  fishPhase: "out" | "back";
  attackKind: ProjectileAttackKind;
  startX: number;
  startY: number;
}

export interface SnapshotInteriorDynamic {
  exitTimer: number;
  exitRunning: boolean;
  exitTickSound: number;
}

export interface SnapshotBoss {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  state: BossState;
  stateTimer: number;
  nextActionTimer: number;
  summonTimer: number;
  targetId: number | null;
  actionDirX: number;
  actionDirY: number;
  chargeRemaining: number;
  chargeHitIds: number[];
  roar66: boolean;
  roar33: boolean;
  chillFactor: number;
  chillTimer: number;
}

export interface ViewSnapshot {
  tick: number;
  time: number;
  phase: RunPhase;
  leg: number;
  legTime: number;
  collapseTimer: number;
  collapseNext: CollapseNext | null;
  igloosReached: number;
  kills: number;
  result: RunResult | null;
  penguins: SnapshotPenguin[];
  enemies: SnapshotEnemy[];
  projectiles: SnapshotProjectile[];
  groundItems: GroundItem[];
  motes: HeatMote[];
  chests: Chest[];
  interiorDynamic: SnapshotInteriorDynamic | null;
  boss: SnapshotBoss | null;
  events: SimEvent[];
}

export interface InputEntry {
  id: number;
  seq: number;
  moveX: number;
  moveY: number;
  interact: boolean;
}

// ---------------------------------------------------------------------------
// Hostless peer-to-peer run metadata + full-state replication
// ---------------------------------------------------------------------------

/**
 * Shared metadata for a run. Every peer stores the same value; when the
 * simulation leader disappears, a remaining peer increments `epoch`, takes
 * `leaderId`, and broadcasts a fresh `run-sync` with its full replicated state.
 */
export interface RunMeta {
  runKey: string;
  runId: number;
  seed: number;
  startedAt: number;
  leaderId: string;
  epoch: number;
  /** Stable client id -> owned penguin ids. */
  assignments: Record<string, number[]>;
  /** Penguin id -> stable client id. */
  penguinPeer: Record<number, string>;
  /** Stable client id -> resume token (lets a reloaded peer reclaim its seats). */
  tokens: Record<string, string>;
}

/**
 * Encodes a complete authoritative RunState (including RNG state and spawn
 * timers) for periodic replication / failover persistence. JSON cannot carry
 * Infinity (Frozen Fish pierce) so a sentinel round-trips it exactly.
 */
export function encodeRunState(state: RunState): string {
  return JSON.stringify(state, (_key, value: unknown) => {
    if (value === Number.POSITIVE_INFINITY) return "__ICICLE_INF__";
    if (value === Number.NEGATIVE_INFINITY) return "__ICICLE_NINF__";
    if (typeof value === "number" && Number.isNaN(value)) return 0;
    return value;
  });
}

export function decodeRunState(raw: unknown): RunState | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw, (_key, value: unknown) => {
      if (value === "__ICICLE_INF__") return Number.POSITIVE_INFINITY;
      if (value === "__ICICLE_NINF__") return Number.NEGATIVE_INFINITY;
      return value;
    });
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (typeof parsed.seed !== "number" || !Number.isFinite(parsed.seed)) return null;
  if (typeof parsed.tick !== "number" || !Number.isFinite(parsed.tick)) return null;
  if (typeof parsed.time !== "number" || !Number.isFinite(parsed.time)) return null;
  if (!isRunPhase(parsed.phase)) return null;
  if (typeof parsed.leg !== "number" || !Number.isFinite(parsed.leg)) return null;
  if (!Array.isArray(parsed.penguins) || !isRecord(parsed.layout)) return null;
  if (!Array.isArray(parsed.enemies) || !Array.isArray(parsed.projectiles)) return null;
  if (!Array.isArray(parsed.groundItems) || !Array.isArray(parsed.motes)) return null;
  if (!Array.isArray(parsed.chests)) return null;
  if (!isRecord(parsed.rng) || typeof parsed.rng.a !== "number") return null;
  return parsed as unknown as RunState;
}

export function parseRunMeta(raw: unknown): RunMeta | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.runKey !== "string" || raw.runKey.length === 0) return null;
  if (typeof raw.runId !== "number" || !Number.isFinite(raw.runId)) return null;
  if (typeof raw.seed !== "number" || !Number.isFinite(raw.seed)) return null;
  if (typeof raw.startedAt !== "number" || !Number.isFinite(raw.startedAt)) return null;
  if (typeof raw.leaderId !== "string" || raw.leaderId.length === 0) return null;
  if (typeof raw.epoch !== "number" || !Number.isFinite(raw.epoch)) return null;
  const assignments: Record<string, number[]> = {};
  if (isRecord(raw.assignments)) {
    for (const [clientId, idsRaw] of Object.entries(raw.assignments)) {
      if (!Array.isArray(idsRaw)) continue;
      const ids: number[] = [];
      for (const id of idsRaw) {
        if (typeof id === "number" && Number.isFinite(id)) ids.push(Math.trunc(id));
      }
      assignments[clientId] = ids;
    }
  }
  const penguinPeer: Record<number, string> = {};
  if (isRecord(raw.penguinPeer)) {
    for (const [idKey, clientId] of Object.entries(raw.penguinPeer)) {
      const id = Number(idKey);
      if (Number.isFinite(id) && typeof clientId === "string") penguinPeer[id] = clientId;
    }
  }
  const tokens: Record<string, string> = {};
  if (isRecord(raw.tokens)) {
    for (const [clientId, token] of Object.entries(raw.tokens)) {
      if (typeof token === "string" && token.length > 0) tokens[clientId] = token;
    }
  }
  return {
    runKey: raw.runKey,
    runId: raw.runId,
    seed: raw.seed,
    startedAt: raw.startedAt,
    leaderId: raw.leaderId,
    epoch: Math.trunc(raw.epoch),
    assignments,
    penguinPeer,
    tokens,
  };
}

// ---------------------------------------------------------------------------
// Validation / sanitising helpers
// ---------------------------------------------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function clampNumber(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function sanitizeName(raw: unknown, fallback = "Penguin"): string {
  const text = typeof raw === "string" ? raw : "";
  const cleaned = text
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!cleaned) return fallback;
  return Array.from(cleaned).slice(0, NET_NAME_MAX).join("");
}

export function sanitizeColorIndex(raw: unknown, fallback = 0): number {
  const max = COLORS.length - 1;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return clampNumber(Math.trunc(fallback), 0, max);
  }
  return clampNumber(Math.trunc(raw), 0, max);
}

export function sanitizePenguinSpec(
  raw: unknown,
  fallbackName: string,
  fallbackColor = 0,
): NetPenguinSpec {
  if (!isRecord(raw))
    return {
      name: sanitizeName(fallbackName, "Penguin"),
      colorIndex: sanitizeColorIndex(fallbackColor),
    };
  return {
    name: sanitizeName(raw.name, fallbackName),
    colorIndex: sanitizeColorIndex(raw.colorIndex, fallbackColor),
  };
}

/**
 * Strict-ish parser for a hello/hello-update penguin list: exactly 1..6 entries,
 * each an object; names/colors are sanitised/clamped. Returns null when malformed.
 */
export function parsePenguinSpecs(raw: unknown): NetPenguinSpec[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length < 1 || raw.length > MAX_NET_PENGUINS) return null;
  const out: NetPenguinSpec[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isRecord(item)) return null;
    out.push(sanitizePenguinSpec(item, `Penguin ${i + 1}`, i));
  }
  return out;
}

/**
 * Lenient local party sanitiser: clamps to 1..6 entries and always returns at
 * least one penguin (used for host/guest local options and setLocalParty).
 */
export function sanitizeLocalPenguins(raw: unknown, fallbackName = "Pip"): NetPenguinSpec[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: NetPenguinSpec[] = [];
  for (let i = 0; i < list.length && out.length < MAX_NET_PENGUINS; i++) {
    const item = list[i];
    if (!isRecord(item)) continue;
    out.push(sanitizePenguinSpec(item, i === 0 ? fallbackName : `Penguin ${i + 1}`, i));
  }
  if (out.length === 0) out.push({ name: sanitizeName(fallbackName, "Pip"), colorIndex: 0 });
  return out;
}

export function isRunPhase(value: unknown): value is RunPhase {
  return (
    value === "field" ||
    value === "igloo_interior" ||
    value === "collapse" ||
    value === "boss" ||
    value === "results"
  );
}

function isVec2(value: unknown): value is Vec2 {
  return (
    isRecord(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y)
  );
}

/** Validates/minimally checks a RunStaticState received as JSON. */
export function parseRunStaticState(raw: unknown): RunStaticState | null {
  if (!isRecord(raw)) return null;
  const layoutRaw = raw.layout;
  if (!isRecord(layoutRaw)) return null;
  if (
    !isVec2(layoutRaw.start) ||
    !isVec2(layoutRaw.igloo) ||
    !isVec2(layoutRaw.door) ||
    !Array.isArray(layoutRaw.fires) ||
    !Array.isArray(layoutRaw.shelters) ||
    !Array.isArray(layoutRaw.obstacles) ||
    !Array.isArray(layoutRaw.decorations)
  ) {
    return null;
  }
  const phase = raw.phase;
  if (!isRunPhase(phase)) return null;
  if (typeof raw.seed !== "number" || !Number.isFinite(raw.seed)) return null;
  if (typeof raw.runId !== "number" || !Number.isFinite(raw.runId)) return null;
  if (typeof raw.leg !== "number" || !Number.isFinite(raw.leg)) return null;
  const partyRaw = Array.isArray(raw.party) ? raw.party : null;
  if (!partyRaw) return null;
  const party: RunStaticPartyMember[] = [];
  for (const p of partyRaw) {
    if (!isRecord(p)) continue;
    if (typeof p.id !== "number" || !Number.isFinite(p.id)) continue;
    party.push({
      id: Math.trunc(p.id),
      name: sanitizeName(p.name, `Penguin ${party.length + 1}`),
      colorIndex: sanitizeColorIndex(p.colorIndex, party.length),
      peerId: typeof p.peerId === "string" ? p.peerId : "",
    });
  }
  const interior =
    raw.interior === null || raw.interior === undefined
      ? null
      : (raw.interior as RunStaticInterior);
  if (interior !== null) {
    if (!isRecord(interior)) return null;
    if (!isVec2(interior.entry) || !isRecord(interior.exit)) return null;
    if (
      !isRecord(interior.mats) ||
      !isRecord(interior.offerSpots) ||
      !isRecord(interior.entrySpots)
    )
      return null;
  }
  const bossFiresRaw = raw.bossFires ?? null;
  let bossFires: Vec2[] | null = null;
  if (bossFiresRaw !== null) {
    if (!Array.isArray(bossFiresRaw)) return null;
    bossFires = bossFiresRaw.filter(isVec2).map((v) => ({ x: v.x, y: v.y }));
  }
  const wrecksRaw = Array.isArray(raw.wrecks) ? raw.wrecks : [];
  const wrecks = wrecksRaw.filter(isVec2).map((v) => ({ x: v.x, y: v.y }));
  const fieldChestRaw = layoutRaw.fieldChest;
  const fieldChest =
    fieldChestRaw === null || fieldChestRaw === undefined
      ? null
      : (fieldChestRaw as LegLayout["fieldChest"]);
  const layout: LegLayout = {
    leg: finiteNumber(layoutRaw.leg, 1),
    seed: finiteNumber(layoutRaw.seed, 0),
    start: { x: layoutRaw.start.x, y: layoutRaw.start.y },
    igloo: { x: layoutRaw.igloo.x, y: layoutRaw.igloo.y },
    iglooDist: finiteNumber(layoutRaw.iglooDist, 0),
    door: { x: layoutRaw.door.x, y: layoutRaw.door.y },
    fires: (layoutRaw.fires as unknown[]).filter(isVec2).map((v) => ({ x: v.x, y: v.y })),
    shelters: (layoutRaw.shelters as unknown[]).filter(isVec2).map((v) => ({ x: v.x, y: v.y })),
    obstacles: layoutRaw.obstacles as LegLayout["obstacles"],
    decorations: layoutRaw.decorations as LegLayout["decorations"],
    fieldChest,
  };
  return {
    runId: Math.trunc(raw.runId),
    seed: raw.seed,
    phase,
    leg: Math.trunc(raw.leg),
    party,
    layout,
    interior,
    bossFires,
    wrecks,
  };
}

/** Validates/minimally checks a ViewSnapshot received inside a JSON phase message. */
export function parseViewSnapshot(raw: unknown): ViewSnapshot | null {
  if (!isRecord(raw)) return null;
  if (!isRunPhase(raw.phase)) return null;
  if (
    typeof raw.tick !== "number" ||
    typeof raw.time !== "number" ||
    !Number.isFinite(raw.time) ||
    typeof raw.leg !== "number" ||
    typeof raw.legTime !== "number" ||
    typeof raw.collapseTimer !== "number" ||
    typeof raw.igloosReached !== "number" ||
    typeof raw.kills !== "number"
  ) {
    return null;
  }
  if (
    !Array.isArray(raw.penguins) ||
    !Array.isArray(raw.enemies) ||
    !Array.isArray(raw.projectiles) ||
    !Array.isArray(raw.groundItems) ||
    !Array.isArray(raw.motes) ||
    !Array.isArray(raw.chests) ||
    !Array.isArray(raw.events)
  ) {
    return null;
  }
  const collapseNext = raw.collapseNext;
  if (
    collapseNext !== null &&
    collapseNext !== undefined &&
    collapseNext !== "field" &&
    collapseNext !== "boss"
  )
    return null;
  const resultRaw = raw.result ?? null;
  if (resultRaw !== null) {
    if (!isRecord(resultRaw) || typeof resultRaw.victory !== "boolean") return null;
  }
  const interiorDynamicRaw = raw.interiorDynamic ?? null;
  if (interiorDynamicRaw !== null && !isRecord(interiorDynamicRaw)) return null;
  const bossRaw = raw.boss ?? null;
  if (bossRaw !== null && !isRecord(bossRaw)) return null;
  // JSON cannot represent Infinity; restore the fish pierce sentinel.
  const projectiles = (raw.projectiles as unknown[]).map((p) => {
    if (!isRecord(p)) return p;
    const pierce = p.pierceLeft;
    if (
      pierce === null ||
      pierce === undefined ||
      (typeof pierce === "number" && !Number.isFinite(pierce))
    ) {
      return { ...p, pierceLeft: Number.POSITIVE_INFINITY };
    }
    return p;
  }) as SnapshotProjectile[];
  return {
    tick: raw.tick,
    time: raw.time,
    phase: raw.phase,
    leg: raw.leg,
    legTime: raw.legTime,
    collapseTimer: raw.collapseTimer,
    collapseNext: (collapseNext ?? null) as CollapseNext | null,
    igloosReached: raw.igloosReached,
    kills: raw.kills,
    result: resultRaw === null ? null : (resultRaw as unknown as RunResult),
    penguins: raw.penguins as SnapshotPenguin[],
    enemies: raw.enemies as SnapshotEnemy[],
    projectiles,
    groundItems: raw.groundItems as GroundItem[],
    motes: raw.motes as HeatMote[],
    chests: raw.chests as Chest[],
    interiorDynamic:
      interiorDynamicRaw === null
        ? null
        : (interiorDynamicRaw as unknown as SnapshotInteriorDynamic),
    boss: bossRaw === null ? null : (bossRaw as unknown as SnapshotBoss),
    events: raw.events as SimEvent[],
  };
}

export function normalizeBinary(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

export function sanitizeInputEntry(raw: unknown): InputEntry | null {
  if (!isRecord(raw)) return null;
  const idRaw = raw.id;
  const seqRaw = raw.seq;
  if (typeof idRaw !== "number" || !Number.isFinite(idRaw)) return null;
  const id = Math.trunc(idRaw);
  if (id < 0 || id > 65535) return null;
  const seq =
    typeof seqRaw === "number" && Number.isFinite(seqRaw)
      ? Math.max(0, Math.min(65535, Math.trunc(seqRaw)))
      : 0;
  const moveX = clampNumber(finiteNumber(raw.moveX, 0), -1, 1);
  const moveY = clampNumber(finiteNumber(raw.moveY, 0), -1, 1);
  const interact = raw.interact === true || raw.interact === 1;
  return { id, seq, moveX, moveY, interact };
}

export function makeResumeToken(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = new Uint8Array(20);
  try {
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += alphabet[(bytes[i] ?? 0) % alphabet.length];
  return out;
}

// ---------------------------------------------------------------------------
// Static/snapshot builders and merging
// ---------------------------------------------------------------------------

function cloneJson<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => cloneJson(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = cloneJson(item);
  }
  return out as T;
}

function cloneEquipment(eq: Equipment | null | undefined): Equipment {
  return {
    head: eq?.head ?? null,
    neck: eq?.neck ?? null,
    hands: eq?.hands ?? null,
    body: eq?.body ?? null,
    feet: eq?.feet ?? null,
  };
}

function cloneVec(v: Vec2): Vec2 {
  return { x: v.x, y: v.y };
}

export function buildStaticState(
  state: RunState,
  runId: number,
  peerByPenguinId: Record<number, string>,
): RunStaticState {
  let interior: RunStaticInterior | null = null;
  if (state.interior) {
    const {
      exitTimer: _exitTimer,
      exitRunning: _exitRunning,
      exitTickSound: _exitTickSound,
      ...rest
    } = state.interior;
    interior = cloneJson(rest);
  }
  return {
    runId,
    seed: state.seed,
    phase: state.phase,
    leg: state.leg,
    party: state.penguins.map((p) => ({
      id: p.id,
      name: p.name,
      colorIndex: p.colorIndex,
      peerId: peerByPenguinId[p.id] ?? "",
    })),
    layout: cloneJson(state.layout),
    interior,
    bossFires: state.bossFires ? state.bossFires.map(cloneVec) : null,
    wrecks: state.wrecks.map(cloneVec),
  };
}

function fmtSig(n: number): string {
  return Number.isFinite(n) ? n.toFixed(3) : "0";
}

/**
 * Run identity + phase + leg + layout.igloo/start/seed + wrecks.length +
 * bossFires presence + result presence.
 */
export function structuralSignature(state: RunState): string {
  return [
    "v1",
    state.seed,
    state.phase,
    state.leg,
    state.layout.seed,
    `${fmtSig(state.layout.start.x)},${fmtSig(state.layout.start.y)}`,
    `${fmtSig(state.layout.igloo.x)},${fmtSig(state.layout.igloo.y)}`,
    state.wrecks.length,
    state.bossFires ? 1 : 0,
    state.result ? 1 : 0,
  ].join("|");
}

export function peerByPenguinMap(
  entries: { id: number; peerId: string }[],
): Record<number, string> {
  const out: Record<number, string> = {};
  for (const entry of entries) {
    if (typeof entry?.id === "number" && Number.isFinite(entry.id)) {
      out[entry.id] = typeof entry.peerId === "string" ? entry.peerId : "";
    }
  }
  return out;
}

export function buildViewSnapshot(state: RunState, events: SimEvent[]): ViewSnapshot {
  const newestEvents = events.length > 64 ? events.slice(events.length - 64) : events;
  return {
    tick: state.tick,
    time: state.time,
    phase: state.phase,
    leg: state.leg,
    legTime: state.legTime,
    collapseTimer: state.collapseTimer,
    collapseNext: state.collapseNext,
    igloosReached: state.igloosReached,
    kills: state.kills,
    result: state.result ? { ...state.result } : null,
    penguins: state.penguins.map((p) => ({
      id: p.id,
      x: p.x,
      y: p.y,
      facingX: p.facingX,
      facingY: p.facingY,
      state: p.state,
      heat: p.heat,
      maxHeat: p.maxHeat,
      frostbite: p.frostbite === true,
      thawUsed: p.thawUsed === true,
      thawProgress: p.thawProgress,
      carryingId: p.carryingId,
      carriedBy: p.carriedBy,
      equipped: cloneEquipment(p.equipped),
      basicCooldown: p.basicCooldown,
      icicleCooldown: p.icicleCooldown,
      attackAnimTimer: p.attackAnimTimer,
      attackAnimKind: p.attackAnimKind,
      attackCount: p.attackCount,
      spawnTimer: p.spawnTimer,
      knockX: p.knockX,
      knockY: p.knockY,
      interactWasDown: false,
      interactPressed: false,
    })),
    enemies: state.enemies.map((e) => ({
      id: e.id,
      type: e.type,
      x: e.x,
      y: e.y,
      hp: e.hp,
      maxHp: e.maxHp,
      state: e.state,
      targetId: e.targetId,
      attackTimer: e.attackTimer,
      fleeTimer: e.fleeTimer,
      stealing: e.stealing === true,
      telegraph: e.telegraph === true,
      chillFactor: e.chillFactor,
      chillTimer: e.chillTimer,
      isAdd: e.isAdd === true,
      knockX: e.knockX,
      knockY: e.knockY,
      farTimer: e.farTimer,
    })),
    projectiles: state.projectiles.map((p) => ({
      id: p.id,
      kind: p.kind,
      team: p.team,
      ownerId: p.ownerId,
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      speed: p.speed,
      radius: p.radius,
      damage: p.damage,
      knockback: p.knockback,
      ttl: p.ttl,
      maxTtl: p.maxTtl,
      traveled: p.traveled,
      maxRange: p.maxRange,
      pierceLeft: p.pierceLeft,
      hitIds: [...p.hitIds],
      fishPhase: p.fishPhase,
      attackKind: p.attackKind,
      startX: p.startX,
      startY: p.startY,
    })),
    groundItems: state.groundItems.map((g) => ({ ...g })),
    motes: state.motes.map((m) => ({ ...m })),
    chests: state.chests.map((c) => ({ ...c })),
    interiorDynamic: state.interior
      ? {
          exitTimer: state.interior.exitTimer,
          exitRunning: state.interior.exitRunning,
          exitTickSound: state.interior.exitTickSound,
        }
      : null,
    boss: state.boss
      ? {
          x: state.boss.x,
          y: state.boss.y,
          hp: state.boss.hp,
          maxHp: state.boss.maxHp,
          state: state.boss.state,
          stateTimer: state.boss.stateTimer,
          nextActionTimer: state.boss.nextActionTimer,
          summonTimer: state.boss.summonTimer,
          targetId: state.boss.targetId,
          actionDirX: state.boss.actionDirX,
          actionDirY: state.boss.actionDirY,
          chargeRemaining: state.boss.chargeRemaining,
          chargeHitIds: [...state.boss.chargeHitIds],
          roar66: state.boss.roar66 === true,
          roar33: state.boss.roar33 === true,
          chillFactor: state.boss.chillFactor,
          chillTimer: state.boss.chillTimer,
        }
      : null,
    events: newestEvents.map((e) => {
      const out: SimEvent = { id: e.id, type: e.type, x: e.x, y: e.y };
      if (e.a !== undefined) out.a = e.a;
      if (e.b !== undefined) out.b = e.b;
      return out;
    }),
  };
}

/**
 * Builds a full RunState-shaped guest view from static data + a snapshot.
 * Sim-only fields get safe dummy values.
 */
export function applyStaticAndSnapshot(
  prev: RunState | null,
  staticState: RunStaticState,
  snapshot: ViewSnapshot,
): RunState {
  const partyById = new Map<number, RunStaticPartyMember>();
  if (Array.isArray(staticState.party)) {
    for (const member of staticState.party) partyById.set(member.id, member);
  }
  const prevPenguinById = new Map<number, Penguin>();
  if (prev) for (const p of prev.penguins) prevPenguinById.set(p.id, p);

  const penguins: Penguin[] = snapshot.penguins.map((sp) => {
    const party = partyById.get(sp.id);
    const old = prevPenguinById.get(sp.id);
    return {
      id: sp.id,
      name: party?.name ?? old?.name ?? `Penguin ${sp.id}`,
      colorIndex: party?.colorIndex ?? old?.colorIndex ?? 0,
      x: sp.x,
      y: sp.y,
      facingX: sp.facingX,
      facingY: sp.facingY,
      state: sp.state,
      heat: sp.heat,
      maxHeat: sp.maxHeat,
      frostbite: sp.frostbite === true,
      thawUsed: sp.thawUsed === true,
      thawProgress: sp.thawProgress,
      carryingId: sp.carryingId ?? null,
      carriedBy: sp.carriedBy ?? null,
      equipped: cloneEquipment(sp.equipped),
      basicCooldown: sp.basicCooldown,
      icicleCooldown: sp.icicleCooldown,
      attackCount: sp.attackCount,
      attackAnimTimer: sp.attackAnimTimer,
      attackAnimKind: sp.attackAnimKind ?? null,
      interactWasDown: sp.interactWasDown === true,
      interactPressed: sp.interactPressed === true,
      spawnTimer: sp.spawnTimer,
      knockX: sp.knockX,
      knockY: sp.knockY,
    };
  });

  const enemies: Enemy[] = snapshot.enemies.map((e) => ({ ...e }));
  const projectiles: Projectile[] = snapshot.projectiles.map((p) => ({
    ...p,
    hitIds: Array.isArray(p.hitIds) ? [...p.hitIds] : [],
  }));
  const groundItems: GroundItem[] = snapshot.groundItems.map((g) => ({ ...g }));
  const motes: HeatMote[] = snapshot.motes.map((m) => ({ ...m }));
  const chests: Chest[] = snapshot.chests.map((c) => ({ ...c }));

  let interior: InteriorState | null = null;
  const dynamic = snapshot.interiorDynamic;
  if (staticState.interior) {
    interior = {
      ...cloneJson(staticState.interior),
      exitTimer: dynamic?.exitTimer ?? 0,
      exitRunning: dynamic?.exitRunning === true,
      exitTickSound: dynamic?.exitTickSound ?? -1,
    };
  } else if (dynamic && prev?.interior) {
    interior = {
      ...cloneJson(prev.interior),
      exitTimer: dynamic.exitTimer,
      exitRunning: dynamic.exitRunning === true,
      exitTickSound: dynamic.exitTickSound,
    };
  }

  const boss: Boss | null = snapshot.boss
    ? {
        x: snapshot.boss.x,
        y: snapshot.boss.y,
        hp: snapshot.boss.hp,
        maxHp: snapshot.boss.maxHp,
        state: snapshot.boss.state,
        stateTimer: snapshot.boss.stateTimer,
        nextActionTimer: snapshot.boss.nextActionTimer,
        summonTimer: snapshot.boss.summonTimer,
        targetId: snapshot.boss.targetId ?? null,
        actionDirX: snapshot.boss.actionDirX,
        actionDirY: snapshot.boss.actionDirY,
        chargeRemaining: snapshot.boss.chargeRemaining,
        chargeHitIds: Array.isArray(snapshot.boss.chargeHitIds)
          ? [...snapshot.boss.chargeHitIds]
          : [],
        roar66: snapshot.boss.roar66 === true,
        roar33: snapshot.boss.roar33 === true,
        chillFactor: snapshot.boss.chillFactor,
        chillTimer: snapshot.boss.chillTimer,
      }
    : null;

  return {
    seed: staticState.seed,
    tick: snapshot.tick,
    time: snapshot.time,
    phase: snapshot.phase,
    leg: snapshot.leg,
    legTime: snapshot.legTime,
    rng: { a: 0 },
    penguins,
    enemies,
    projectiles,
    groundItems,
    motes,
    chests,
    layout: cloneJson(staticState.layout),
    interior,
    boss,
    bossFires: staticState.bossFires ? staticState.bossFires.map(cloneVec) : null,
    wrecks: staticState.wrecks.map(cloneVec),
    collapseTimer: snapshot.collapseTimer,
    collapseNext: snapshot.collapseNext,
    spawnBlocked: false,
    igloosReached: snapshot.igloosReached,
    kills: snapshot.kills,
    nextId: 1,
    nextEventId: 1,
    result: snapshot.result ? { ...snapshot.result } : null,
    inputs: {},
  };
}

function lerpNum(a: number, b: number, t: number): number {
  const av = Number.isFinite(a) ? a : 0;
  const bv = Number.isFinite(b) ? b : 0;
  return av + (bv - av) * t;
}

/**
 * Guest render state: lerps x/y (+vx/vy/facing/knock) for matching
 * penguin/enemy/projectile ids and the boss; discrete fields and world lists
 * come from `next` (the newer snapshot). Events are not interpolated.
 */
export function interpolateState(prev: RunState, next: RunState, alpha: number): RunState {
  const t = Number.isFinite(alpha) ? clampNumber(alpha, 0, 1) : 0;

  const prevPenguins = new Map<number, Penguin>();
  for (const p of prev.penguins) prevPenguins.set(p.id, p);
  const penguins: Penguin[] = next.penguins.map((p) => {
    const a = prevPenguins.get(p.id);
    const base: Penguin = { ...p, equipped: cloneEquipment(p.equipped) };
    if (!a) return base;
    return {
      ...base,
      x: lerpNum(a.x, p.x, t),
      y: lerpNum(a.y, p.y, t),
      facingX: lerpNum(a.facingX, p.facingX, t),
      facingY: lerpNum(a.facingY, p.facingY, t),
      knockX: lerpNum(a.knockX, p.knockX, t),
      knockY: lerpNum(a.knockY, p.knockY, t),
    };
  });

  const prevEnemies = new Map<number, Enemy>();
  for (const e of prev.enemies) prevEnemies.set(e.id, e);
  const enemies: Enemy[] = next.enemies.map((e) => {
    const a = prevEnemies.get(e.id);
    if (!a) return { ...e };
    return {
      ...e,
      x: lerpNum(a.x, e.x, t),
      y: lerpNum(a.y, e.y, t),
      knockX: lerpNum(a.knockX, e.knockX, t),
      knockY: lerpNum(a.knockY, e.knockY, t),
    };
  });

  const prevProjectiles = new Map<number, Projectile>();
  for (const p of prev.projectiles) prevProjectiles.set(p.id, p);
  const projectiles: Projectile[] = next.projectiles.map((p) => {
    const a = prevProjectiles.get(p.id);
    const base: Projectile = { ...p, hitIds: Array.isArray(p.hitIds) ? [...p.hitIds] : [] };
    if (!a) return base;
    return {
      ...base,
      x: lerpNum(a.x, p.x, t),
      y: lerpNum(a.y, p.y, t),
      vx: lerpNum(a.vx, p.vx, t),
      vy: lerpNum(a.vy, p.vy, t),
    };
  });

  let boss: Boss | null = null;
  if (next.boss) {
    boss = {
      ...next.boss,
      chargeHitIds: Array.isArray(next.boss.chargeHitIds) ? [...next.boss.chargeHitIds] : [],
    };
    const a = prev.boss;
    if (a) {
      boss.x = lerpNum(a.x, next.boss.x, t);
      boss.y = lerpNum(a.y, next.boss.y, t);
    }
  }

  return {
    ...next,
    rng: { a: next.rng?.a ?? 0 },
    penguins,
    enemies,
    projectiles,
    groundItems: next.groundItems.map((g) => ({ ...g })),
    motes: next.motes.map((m) => ({ ...m })),
    chests: next.chests.map((c) => ({ ...c })),
    interior: next.interior ? cloneJson(next.interior) : null,
    boss,
    bossFires: next.bossFires ? next.bossFires.map(cloneVec) : null,
    wrecks: next.wrecks.map(cloneVec),
    result: next.result ? { ...next.result } : null,
    inputs: { ...next.inputs },
  };
}

// ---------------------------------------------------------------------------
// Re-export the binary codec so callers can import everything from protocol.ts
// (codec.ts only imports types from this file → no runtime cycle).
// ---------------------------------------------------------------------------

export {
  encodeSnapshot,
  decodeSnapshot,
  encodeInputs,
  decodeInputs,
  CodecError,
  SNAPSHOT_VERSION,
  INPUTS_VERSION,
  EVENT_TYPES,
  EVENT_TYPES_EXHAUSTIVE,
} from "./codec";

// Keep type-only imports referenced for consumers that import types here.
export type { ItemId, Slot, PlayerInput, GroundItemKind, BossState, SimEvent };
