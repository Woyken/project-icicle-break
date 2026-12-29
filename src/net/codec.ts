/**
 * Binary snapshot + input codec for the M3 multiplayer contract.
 *
 * Layout conventions:
 *  - 2-byte magic ("IC") + 1 version byte
 *  - little-endian DataView
 *  - world positions quantised to 1/64 tile as int32
 *  - strings are u16 byte length + UTF-8
 *  - ItemId is an index into ITEM_IDS (255 = null)
 *  - enums are one-byte lookup-table indices
 *  - optional values/fields use flag bits
 *
 * decodeSnapshot/decodeInputs never throw: corrupt/truncated buffers return
 * null/[] respectively.
 */

import { ITEM_IDS, SLOT_ORDER } from "../sim/items";
import type { Equipment, ItemId, SimEventType } from "../sim/types";
import type {
  InputEntry,
  SnapshotBoss,
  SnapshotEnemy,
  SnapshotPenguin,
  SnapshotProjectile,
  ViewSnapshot,
} from "./protocol";

export const SNAPSHOT_VERSION = 1;
export const INPUTS_VERSION = 1;

const MAGIC0 = 0x49; // "I"
const MAGIC1 = 0x43; // "C"
const POS_SCALE = 64;
const Q_TIME = 256; // fixed-point timer units per second (u16)

// ---------------------------------------------------------------------------
// Compile-time exhaustive SimEventType table
// ---------------------------------------------------------------------------

export const EVENT_TYPES = [
  "throw",
  "snowball_hit",
  "icicle_cast",
  "icicle_hit",
  "shard_cast",
  "skillet_swing",
  "skillet_hit",
  "fish_throw",
  "fish_hit",
  "slush_cast",
  "enemy_hit",
  "flea_die",
  "thief_steal",
  "thief_die",
  "shaman_cast",
  "frostball_hit",
  "shaman_die",
  "heat_mote",
  "boss_roar",
  "boss_charge",
  "boss_slam",
  "boss_summon",
  "storm_surge",
  "boss_die",
  "pickup",
  "swap",
  "chest_open",
  "exit_timer",
  "exit_fire",
  "collapse",
  "downed",
  "frozen",
  "thaw",
  "freeze_warning",
  "carry",
  "drop",
  "victory",
  "wipe",
] as const;

type MissingEventType = Exclude<SimEventType, (typeof EVENT_TYPES)[number]>;
type ExtraEventType = Exclude<(typeof EVENT_TYPES)[number], SimEventType>;
/** Fails to compile if EVENT_TYPES ever drifts from SimEventType. */
export const EVENT_TYPES_EXHAUSTIVE: [MissingEventType, ExtraEventType] extends [never, never]
  ? true
  : never = true;

// ---------------------------------------------------------------------------
// Errors & primitive helpers
// ---------------------------------------------------------------------------

export class CodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodecError";
  }
}

function finite(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  const i = Math.round(v);
  return i < min ? min : i > max ? max : i;
}

function encPos(v: unknown): number {
  return clampInt(finite(v) * POS_SCALE, -2147483648, 2147483647);
}

function decPos(v: number): number {
  return v / POS_SCALE;
}

function encQTime(v: unknown): number {
  const n = finite(v);
  if (n <= 0) return 0;
  return clampInt(n * Q_TIME, 0, 65535);
}

function decQTime(v: number): number {
  return v / Q_TIME;
}

function clamp01(v: unknown): number {
  const n = finite(v);
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

// ---------------------------------------------------------------------------
// Enum lookup tables
// ---------------------------------------------------------------------------

interface EnumTable<T extends string> {
  code: Record<string, number>;
  values: readonly T[];
}

function makeEnumTable<T extends string>(values: readonly T[]): EnumTable<T> {
  const code: Record<string, number> = {};
  values.forEach((value, index) => {
    code[value] = index;
  });
  return { code, values };
}

const RUN_PHASE_TABLE = makeEnumTable([
  "field",
  "igloo_interior",
  "collapse",
  "boss",
  "results",
] as const);
const PENGUIN_STATE_TABLE = makeEnumTable([
  "normal",
  "carrying",
  "downed",
  "frozenSolid",
  "disconnected",
] as const);
const ENEMY_TYPE_TABLE = makeEnumTable(["flea", "thief", "shaman"] as const);
const ENEMY_STATE_TABLE = makeEnumTable(["chase", "flee"] as const);
const BOSS_STATE_TABLE = makeEnumTable([
  "intro",
  "idle",
  "chargeTelegraph",
  "charge",
  "slamTelegraph",
  "slamRecover",
  "roar",
  "dead",
] as const);
const PROJECTILE_KIND_TABLE = makeEnumTable([
  "snowball",
  "icicle",
  "shard",
  "slush",
  "fish",
  "frostball",
] as const);
const PROJECTILE_TEAM_TABLE = makeEnumTable(["penguin", "enemy"] as const);
const FISH_PHASE_TABLE = makeEnumTable(["out", "back"] as const);
const WEAPON_TABLE = makeEnumTable([
  "snowball",
  "hot_skillet",
  "frostbite_gauntlet",
  "frozen_fish",
  "slush_slinger",
] as const);
const ATTACK_KIND_TABLE = makeEnumTable([
  "snowball",
  "hot_skillet",
  "frostbite_gauntlet",
  "frozen_fish",
  "slush_slinger",
  "icicle",
  "frostball",
] as const);
const GROUND_ITEM_KIND_TABLE = makeEnumTable(["offer", "chest", "dropped"] as const);
const EVENT_TYPE_TABLE = makeEnumTable(EVENT_TYPES);

const ITEM_CODE: Record<string, number> = {};
ITEM_IDS.forEach((id, index) => {
  ITEM_CODE[id] = index;
});

function encEnum<T extends string>(
  w: ByteWriter,
  table: EnumTable<T>,
  value: T | null | undefined,
  fallback: T,
): void {
  const key = typeof value === "string" ? value : fallback;
  const code = table.code[key];
  w.u8(code === undefined ? (table.code[fallback] ?? 0) : code);
}

function decEnum<T extends string>(r: ByteReader, table: EnumTable<T>, label: string): T {
  const index = r.u8();
  const value = table.values[index];
  if (value === undefined) throw new CodecError(`invalid ${label} index ${index}`);
  return value;
}

function encItem(w: ByteWriter, item: ItemId | null | undefined): void {
  if (item === null || item === undefined) {
    w.u8(255);
    return;
  }
  const code = ITEM_CODE[item];
  w.u8(code === undefined ? 255 : code);
}

function decItem(r: ByteReader): ItemId | null {
  const code = r.u8();
  if (code === 255) return null;
  const item = ITEM_IDS[code];
  if (item === undefined) throw new CodecError(`invalid item index ${code}`);
  return item;
}

// ---------------------------------------------------------------------------
// Writer / Reader
// ---------------------------------------------------------------------------

class ByteWriter {
  private buf: Uint8Array;
  private view: DataView;
  private offset: number;

  constructor(initial = 1024) {
    this.buf = new Uint8Array(initial);
    this.view = new DataView(this.buf.buffer);
    this.offset = 0;
  }

  private ensure(n: number): void {
    const needed = this.offset + n;
    if (needed <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < needed) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.offset));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): void {
    this.ensure(1);
    this.view.setUint8(this.offset, clampInt(v, 0, 255));
    this.offset += 1;
  }

  i8(v: number): void {
    this.ensure(1);
    this.view.setInt8(this.offset, clampInt(v, -128, 127));
    this.offset += 1;
  }

  u16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.offset, clampInt(v, 0, 65535), true);
    this.offset += 2;
  }

  i16(v: number): void {
    this.ensure(2);
    this.view.setInt16(this.offset, clampInt(v, -32768, 32767), true);
    this.offset += 2;
  }

  u32(v: number): void {
    this.ensure(4);
    if (!Number.isFinite(v)) {
      this.view.setUint32(this.offset, 0, true);
    } else {
      this.view.setUint32(this.offset, Math.max(0, Math.min(4294967295, Math.round(v))), true);
    }
    this.offset += 4;
  }

  i32(v: number): void {
    this.ensure(4);
    this.view.setInt32(this.offset, clampInt(v, -2147483648, 2147483647), true);
    this.offset += 4;
  }

  f32(v: number): void {
    this.ensure(4);
    this.view.setFloat32(this.offset, finite(v), true);
    this.offset += 4;
  }

  pos(v: number): void {
    this.i32(encPos(v));
  }

  bool(v: boolean): void {
    this.u8(v ? 1 : 0);
  }

  raw(bytes: Uint8Array): void {
    this.ensure(bytes.length);
    this.buf.set(bytes, this.offset);
    this.offset += bytes.length;
  }

  str(value: string): void {
    const encoded = textEncoder.encode(typeof value === "string" ? value : String(value ?? ""));
    const length = Math.min(encoded.length, 65535);
    this.u16(length);
    if (length > 0) this.raw(encoded.subarray(0, length));
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.offset);
  }
}

class ByteReader {
  private bytes: Uint8Array;
  private view: DataView;
  private offset: number;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = 0;
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  need(n: number): void {
    if (n < 0 || this.offset + n > this.bytes.length) throw new CodecError("truncated input");
  }

  u8(): number {
    this.need(1);
    const value = this.view.getUint8(this.offset);
    this.offset += 1;
    return value;
  }

  i8(): number {
    this.need(1);
    const value = this.view.getInt8(this.offset);
    this.offset += 1;
    return value;
  }

  u16(): number {
    this.need(2);
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }

  i16(): number {
    this.need(2);
    const value = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return value;
  }

  u32(): number {
    this.need(4);
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  i32(): number {
    this.need(4);
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }

  f32(): number {
    this.need(4);
    const value = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return value;
  }

  pos(): number {
    return decPos(this.i32());
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  str(): string {
    const length = this.u16();
    this.need(length);
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return textDecoder.decode(slice);
  }

  expectEnd(): void {
    if (this.offset !== this.bytes.length) throw new CodecError("trailing bytes");
  }
}

// ---------------------------------------------------------------------------
// Snapshot encoding
// ---------------------------------------------------------------------------

function encEquipment(w: ByteWriter, eq: Equipment | null | undefined): void {
  for (const slot of SLOT_ORDER) {
    encItem(w, eq ? eq[slot] : null);
  }
}

function decEquipment(r: ByteReader): Equipment {
  const eq: Equipment = { head: null, neck: null, hands: null, body: null, feet: null };
  for (const slot of SLOT_ORDER) {
    eq[slot] = decItem(r);
  }
  return eq;
}

function encPenguin(w: ByteWriter, p: SnapshotPenguin): void {
  w.u16(p.id);
  w.pos(p.x);
  w.pos(p.y);
  w.f32(p.facingX);
  w.f32(p.facingY);
  encEnum(w, PENGUIN_STATE_TABLE, p.state, "normal");
  let flags = 0;
  if (p.frostbite) flags |= 1;
  if (p.thawUsed) flags |= 2;
  if (p.carryingId !== null && p.carryingId !== undefined) flags |= 4;
  if (p.carriedBy !== null && p.carriedBy !== undefined) flags |= 8;
  if (p.attackAnimKind !== null && p.attackAnimKind !== undefined) flags |= 16;
  w.u8(flags);
  w.f32(p.heat);
  w.f32(p.maxHeat);
  w.f32(p.thawProgress);
  if (flags & 4) w.u16(p.carryingId ?? 0);
  if (flags & 8) w.u16(p.carriedBy ?? 0);
  encEquipment(w, p.equipped);
  w.f32(p.basicCooldown);
  w.f32(p.icicleCooldown);
  w.f32(p.attackAnimTimer);
  if (flags & 16) encEnum(w, WEAPON_TABLE, p.attackAnimKind, "snowball");
  w.u32(p.attackCount);
  w.f32(p.spawnTimer);
  w.f32(p.knockX);
  w.f32(p.knockY);
}

function decPenguin(r: ByteReader): SnapshotPenguin {
  const id = r.u16();
  const x = r.pos();
  const y = r.pos();
  const facingX = r.f32();
  const facingY = r.f32();
  const state = decEnum(r, PENGUIN_STATE_TABLE, "penguin state");
  const flags = r.u8();
  if ((flags & ~31) !== 0) throw new CodecError("invalid penguin flags");
  const heat = r.f32();
  const maxHeat = r.f32();
  const thawProgress = r.f32();
  const carryingId = flags & 4 ? r.u16() : null;
  const carriedBy = flags & 8 ? r.u16() : null;
  const equipped = decEquipment(r);
  const basicCooldown = r.f32();
  const icicleCooldown = r.f32();
  const attackAnimTimer = r.f32();
  const attackAnimKind = flags & 16 ? decEnum(r, WEAPON_TABLE, "weapon") : null;
  const attackCount = r.u32();
  const spawnTimer = r.f32();
  const knockX = r.f32();
  const knockY = r.f32();
  return {
    id,
    x,
    y,
    facingX,
    facingY,
    state,
    heat,
    maxHeat,
    frostbite: (flags & 1) !== 0,
    thawUsed: (flags & 2) !== 0,
    thawProgress,
    carryingId,
    carriedBy,
    equipped,
    basicCooldown,
    icicleCooldown,
    attackAnimTimer,
    attackAnimKind,
    attackCount,
    spawnTimer,
    knockX,
    knockY,
    interactWasDown: false,
    interactPressed: false,
  };
}

function encEnemy(w: ByteWriter, e: SnapshotEnemy): void {
  w.u16(e.id);
  encEnum(w, ENEMY_TYPE_TABLE, e.type, "flea");
  w.pos(e.x);
  w.pos(e.y);
  w.f32(e.hp);
  w.f32(e.maxHp);
  encEnum(w, ENEMY_STATE_TABLE, e.state, "chase");
  let flags = 0;
  if (e.stealing) flags |= 1;
  if (e.telegraph) flags |= 2;
  if (e.isAdd) flags |= 4;
  if (e.targetId !== null && e.targetId !== undefined) flags |= 8;
  w.u8(flags);
  if (flags & 8) w.u16(e.targetId ?? 0);
  w.u16(encQTime(e.attackTimer));
  w.u16(encQTime(e.fleeTimer));
  w.u8(clampInt(clamp01(e.chillFactor) * 100, 0, 100));
  w.u16(encQTime(e.chillTimer));
  w.f32(e.knockX);
  w.f32(e.knockY);
  w.u16(encQTime(e.farTimer));
}

function decEnemy(r: ByteReader): SnapshotEnemy {
  const id = r.u16();
  const type = decEnum(r, ENEMY_TYPE_TABLE, "enemy type");
  const x = r.pos();
  const y = r.pos();
  const hp = r.f32();
  const maxHp = r.f32();
  const state = decEnum(r, ENEMY_STATE_TABLE, "enemy state");
  const flags = r.u8();
  if ((flags & ~15) !== 0) throw new CodecError("invalid enemy flags");
  const targetId = flags & 8 ? r.u16() : null;
  const attackTimer = decQTime(r.u16());
  const fleeTimer = decQTime(r.u16());
  const chillFactor = r.u8() / 100;
  const chillTimer = decQTime(r.u16());
  const knockX = r.f32();
  const knockY = r.f32();
  const farTimer = decQTime(r.u16());
  return {
    id,
    type,
    x,
    y,
    hp,
    maxHp,
    state,
    targetId,
    attackTimer,
    fleeTimer,
    stealing: (flags & 1) !== 0,
    telegraph: (flags & 2) !== 0,
    chillFactor,
    chillTimer,
    isAdd: (flags & 4) !== 0,
    knockX,
    knockY,
    farTimer,
  };
}

function encProjectile(w: ByteWriter, p: SnapshotProjectile): void {
  w.u16(p.id);
  encEnum(w, PROJECTILE_KIND_TABLE, p.kind, "snowball");
  encEnum(w, PROJECTILE_TEAM_TABLE, p.team, "penguin");
  encEnum(w, FISH_PHASE_TABLE, p.fishPhase, "out");
  const infinitePierce = !Number.isFinite(p.pierceLeft) && p.pierceLeft > 0;
  let flags = 0;
  if (p.ownerId !== null && p.ownerId !== undefined) flags |= 1;
  if (infinitePierce) flags |= 2;
  w.u8(flags);
  if (flags & 1) w.u16(p.ownerId ?? 0);
  w.pos(p.x);
  w.pos(p.y);
  w.f32(p.vx);
  w.f32(p.vy);
  w.f32(p.speed);
  w.f32(p.radius);
  w.f32(p.damage);
  w.f32(p.knockback);
  w.f32(p.ttl);
  w.f32(p.maxTtl);
  w.f32(p.traveled);
  w.f32(p.maxRange);
  if (!infinitePierce) w.f32(p.pierceLeft);
  const hitIds = Array.isArray(p.hitIds) ? p.hitIds.slice(0, 255) : [];
  w.u8(hitIds.length);
  for (const id of hitIds) w.u16(id);
  encEnum(w, ATTACK_KIND_TABLE, p.attackKind, "snowball");
  w.pos(p.startX);
  w.pos(p.startY);
}

function decProjectile(r: ByteReader): SnapshotProjectile {
  const id = r.u16();
  const kind = decEnum(r, PROJECTILE_KIND_TABLE, "projectile kind");
  const team = decEnum(r, PROJECTILE_TEAM_TABLE, "projectile team");
  const fishPhase = decEnum(r, FISH_PHASE_TABLE, "fish phase");
  const flags = r.u8();
  if ((flags & ~3) !== 0) throw new CodecError("invalid projectile flags");
  const ownerId = flags & 1 ? r.u16() : null;
  const x = r.pos();
  const y = r.pos();
  const vx = r.f32();
  const vy = r.f32();
  const speed = r.f32();
  const radius = r.f32();
  const damage = r.f32();
  const knockback = r.f32();
  const ttl = r.f32();
  const maxTtl = r.f32();
  const traveled = r.f32();
  const maxRange = r.f32();
  const pierceLeft = flags & 2 ? Number.POSITIVE_INFINITY : r.f32();
  const hitCount = r.u8();
  const hitIds: number[] = [];
  for (let i = 0; i < hitCount; i++) hitIds.push(r.u16());
  const attackKind = decEnum(r, ATTACK_KIND_TABLE, "attack kind");
  const startX = r.pos();
  const startY = r.pos();
  return {
    id,
    kind,
    team,
    ownerId,
    x,
    y,
    vx,
    vy,
    speed,
    radius,
    damage,
    knockback,
    ttl,
    maxTtl,
    traveled,
    maxRange,
    pierceLeft,
    hitIds,
    fishPhase,
    attackKind,
    startX,
    startY,
  };
}

function encBoss(w: ByteWriter, b: SnapshotBoss): void {
  w.pos(b.x);
  w.pos(b.y);
  w.f32(b.hp);
  w.f32(b.maxHp);
  encEnum(w, BOSS_STATE_TABLE, b.state, "idle");
  w.f32(b.stateTimer);
  w.f32(b.nextActionTimer);
  w.f32(b.summonTimer);
  let flags = 0;
  if (b.targetId !== null && b.targetId !== undefined) flags |= 1;
  if (b.roar66) flags |= 2;
  if (b.roar33) flags |= 4;
  w.u8(flags);
  if (flags & 1) w.u16(b.targetId ?? 0);
  w.f32(b.actionDirX);
  w.f32(b.actionDirY);
  w.f32(b.chargeRemaining);
  const hitIds = Array.isArray(b.chargeHitIds) ? b.chargeHitIds.slice(0, 255) : [];
  w.u8(hitIds.length);
  for (const id of hitIds) w.u16(id);
  w.f32(b.chillFactor);
  w.f32(b.chillTimer);
}

function decBoss(r: ByteReader): SnapshotBoss {
  const x = r.pos();
  const y = r.pos();
  const hp = r.f32();
  const maxHp = r.f32();
  const state = decEnum(r, BOSS_STATE_TABLE, "boss state");
  const stateTimer = r.f32();
  const nextActionTimer = r.f32();
  const summonTimer = r.f32();
  const flags = r.u8();
  if ((flags & ~7) !== 0) throw new CodecError("invalid boss flags");
  const targetId = flags & 1 ? r.u16() : null;
  const actionDirX = r.f32();
  const actionDirY = r.f32();
  const chargeRemaining = r.f32();
  const hitCount = r.u8();
  const chargeHitIds: number[] = [];
  for (let i = 0; i < hitCount; i++) chargeHitIds.push(r.u16());
  const chillFactor = r.f32();
  const chillTimer = r.f32();
  return {
    x,
    y,
    hp,
    maxHp,
    state,
    stateTimer,
    nextActionTimer,
    summonTimer,
    targetId,
    actionDirX,
    actionDirY,
    chargeRemaining,
    chargeHitIds,
    roar66: (flags & 2) !== 0,
    roar33: (flags & 4) !== 0,
    chillFactor,
    chillTimer,
  };
}

export function encodeSnapshot(snapshot: ViewSnapshot): Uint8Array {
  const w = new ByteWriter(2048);
  w.u8(MAGIC0);
  w.u8(MAGIC1);
  w.u8(SNAPSHOT_VERSION);

  w.u32(snapshot.tick);
  w.f32(snapshot.time);
  encEnum(w, RUN_PHASE_TABLE, snapshot.phase, "field");
  w.u8(clampInt(finite(snapshot.leg), 0, 255));
  w.f32(snapshot.legTime);
  w.f32(snapshot.collapseTimer);
  if (snapshot.collapseNext === "field") w.u8(1);
  else if (snapshot.collapseNext === "boss") w.u8(2);
  else w.u8(0);
  w.u16(clampInt(finite(snapshot.igloosReached), 0, 65535));
  w.u32(snapshot.kills);
  if (snapshot.result) {
    w.u8(1);
    w.bool(snapshot.result.victory === true);
    w.f32(snapshot.result.runTime);
    w.u16(snapshot.result.igloosReached);
    w.u32(snapshot.result.kills);
  } else {
    w.u8(0);
  }

  const penguins = Array.isArray(snapshot.penguins) ? snapshot.penguins : [];
  w.u8(Math.min(penguins.length, 255));
  for (let i = 0; i < penguins.length && i < 255; i++) encPenguin(w, penguins[i]);

  const enemies = Array.isArray(snapshot.enemies) ? snapshot.enemies : [];
  w.u16(Math.min(enemies.length, 65535));
  for (let i = 0; i < enemies.length && i < 65535; i++) encEnemy(w, enemies[i]);

  const projectiles = Array.isArray(snapshot.projectiles) ? snapshot.projectiles : [];
  w.u16(Math.min(projectiles.length, 65535));
  for (let i = 0; i < projectiles.length && i < 65535; i++) encProjectile(w, projectiles[i]);

  const groundItems = Array.isArray(snapshot.groundItems) ? snapshot.groundItems : [];
  w.u16(Math.min(groundItems.length, 65535));
  for (let i = 0; i < groundItems.length && i < 65535; i++) {
    const g = groundItems[i];
    w.u16(g.id);
    encItem(w, g.itemId);
    w.pos(g.x);
    w.pos(g.y);
    encEnum(w, GROUND_ITEM_KIND_TABLE, g.kind, "offer");
    let flags = 0;
    if (g.ownerId !== null && g.ownerId !== undefined) flags |= 1;
    if (g.chestId !== null && g.chestId !== undefined) flags |= 2;
    w.u8(flags);
    if (flags & 1) w.u16(g.ownerId ?? 0);
    w.str(g.groupId);
    if (flags & 2) w.str(g.chestId ?? "");
  }

  const motes = Array.isArray(snapshot.motes) ? snapshot.motes : [];
  w.u16(Math.min(motes.length, 65535));
  for (let i = 0; i < motes.length && i < 65535; i++) {
    const m = motes[i];
    w.u16(m.id);
    w.pos(m.x);
    w.pos(m.y);
    w.f32(m.ttl);
  }

  const chests = Array.isArray(snapshot.chests) ? snapshot.chests : [];
  w.u16(Math.min(chests.length, 65535));
  for (let i = 0; i < chests.length && i < 65535; i++) {
    const c = chests[i];
    w.str(c.id);
    w.pos(c.x);
    w.pos(c.y);
    w.pos(c.spawnX);
    w.pos(c.spawnY);
    w.u8((c.opened ? 1 : 0) | (c.kind === "interior" ? 2 : 0));
  }

  if (snapshot.interiorDynamic) {
    w.u8(1);
    w.f32(snapshot.interiorDynamic.exitTimer);
    w.i16(clampInt(finite(snapshot.interiorDynamic.exitTickSound), -32768, 32767));
    w.bool(snapshot.interiorDynamic.exitRunning === true);
  } else {
    w.u8(0);
  }

  if (snapshot.boss) {
    w.u8(1);
    encBoss(w, snapshot.boss);
  } else {
    w.u8(0);
  }

  const events = Array.isArray(snapshot.events) ? snapshot.events : [];
  w.u16(Math.min(events.length, 65535));
  for (let i = 0; i < events.length && i < 65535; i++) {
    const e = events[i];
    w.u32(e.id);
    encEnum(w, EVENT_TYPE_TABLE, e.type, "throw");
    w.pos(e.x);
    w.pos(e.y);
    let flags = 0;
    if (e.a !== undefined) flags |= 1;
    if (e.b !== undefined) flags |= 2;
    w.u8(flags);
    if (flags & 1) w.f32(e.a ?? 0);
    if (flags & 2) w.f32(e.b ?? 0);
  }

  return w.finish();
}

export function decodeSnapshot(
  input: Uint8Array | ArrayBuffer | ArrayBufferView,
): ViewSnapshot | null {
  let bytes: Uint8Array;
  if (input instanceof Uint8Array) bytes = input;
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input))
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else return null;
  try {
    const r = new ByteReader(bytes);
    if (r.u8() !== MAGIC0 || r.u8() !== MAGIC1) return null;
    if (r.u8() !== SNAPSHOT_VERSION) return null;

    const tick = r.u32();
    const time = r.f32();
    const phase = decEnum(r, RUN_PHASE_TABLE, "run phase");
    const leg = r.u8();
    const legTime = r.f32();
    const collapseTimer = r.f32();
    const collapseCode = r.u8();
    let collapseNext: ViewSnapshot["collapseNext"];
    if (collapseCode === 0) collapseNext = null;
    else if (collapseCode === 1) collapseNext = "field";
    else if (collapseCode === 2) collapseNext = "boss";
    else throw new CodecError("invalid collapseNext");
    const igloosReached = r.u16();
    const kills = r.u32();
    const hasResult = r.u8();
    if (hasResult !== 0 && hasResult !== 1) throw new CodecError("invalid result flag");
    let result: ViewSnapshot["result"] = null;
    if (hasResult === 1) {
      const victory = r.u8() !== 0;
      const runTime = r.f32();
      const resultIgloos = r.u16();
      const resultKills = r.u32();
      result = { victory, runTime, igloosReached: resultIgloos, kills: resultKills };
    }

    const penguinCount = r.u8();
    if (penguinCount > 64) throw new CodecError("too many penguins");
    const penguins: SnapshotPenguin[] = [];
    for (let i = 0; i < penguinCount; i++) penguins.push(decPenguin(r));

    const enemyCount = r.u16();
    if (enemyCount > 4096) throw new CodecError("too many enemies");
    const enemies: SnapshotEnemy[] = [];
    for (let i = 0; i < enemyCount; i++) enemies.push(decEnemy(r));

    const projectileCount = r.u16();
    if (projectileCount > 4096) throw new CodecError("too many projectiles");
    const projectiles: SnapshotProjectile[] = [];
    for (let i = 0; i < projectileCount; i++) projectiles.push(decProjectile(r));

    const groundCount = r.u16();
    if (groundCount > 4096) throw new CodecError("too many ground items");
    const groundItems: ViewSnapshot["groundItems"] = [];
    for (let i = 0; i < groundCount; i++) {
      const id = r.u16();
      const itemId = decItem(r);
      if (itemId === null) throw new CodecError("ground item missing itemId");
      const x = r.pos();
      const y = r.pos();
      const kind = decEnum(r, GROUND_ITEM_KIND_TABLE, "ground item kind");
      const flags = r.u8();
      if ((flags & ~3) !== 0) throw new CodecError("invalid ground item flags");
      const ownerId = flags & 1 ? r.u16() : null;
      const groupId = r.str();
      const chestId = flags & 2 ? r.str() : null;
      groundItems.push({ id, itemId, x, y, kind, ownerId, groupId, chestId });
    }

    const moteCount = r.u16();
    if (moteCount > 4096) throw new CodecError("too many motes");
    const motes: ViewSnapshot["motes"] = [];
    for (let i = 0; i < moteCount; i++) {
      motes.push({ id: r.u16(), x: r.pos(), y: r.pos(), ttl: r.f32() });
    }

    const chestCount = r.u16();
    if (chestCount > 512) throw new CodecError("too many chests");
    const chests: ViewSnapshot["chests"] = [];
    for (let i = 0; i < chestCount; i++) {
      const id = r.str();
      const x = r.pos();
      const y = r.pos();
      const spawnX = r.pos();
      const spawnY = r.pos();
      const flags = r.u8();
      if ((flags & ~3) !== 0) throw new CodecError("invalid chest flags");
      chests.push({
        id,
        x,
        y,
        spawnX,
        spawnY,
        opened: (flags & 1) !== 0,
        kind: flags & 2 ? "interior" : "field",
      });
    }

    const hasInterior = r.u8();
    if (hasInterior !== 0 && hasInterior !== 1) throw new CodecError("invalid interior flag");
    let interiorDynamic: ViewSnapshot["interiorDynamic"] = null;
    if (hasInterior === 1) {
      const exitTimer = r.f32();
      const exitTickSound = r.i16();
      const exitRunning = r.u8() !== 0;
      interiorDynamic = { exitTimer, exitRunning, exitTickSound };
    }

    const hasBoss = r.u8();
    if (hasBoss !== 0 && hasBoss !== 1) throw new CodecError("invalid boss flag");
    const boss = hasBoss === 1 ? decBoss(r) : null;

    const eventCount = r.u16();
    if (eventCount > 1024) throw new CodecError("too many events");
    const events: ViewSnapshot["events"] = [];
    for (let i = 0; i < eventCount; i++) {
      const id = r.u32();
      const type = decEnum(r, EVENT_TYPE_TABLE, "event type");
      const x = r.pos();
      const y = r.pos();
      const flags = r.u8();
      if ((flags & ~3) !== 0) throw new CodecError("invalid event flags");
      const event: ViewSnapshot["events"][number] = { id, type, x, y };
      if (flags & 1) event.a = r.f32();
      if (flags & 2) event.b = r.f32();
      events.push(event);
    }

    r.expectEnd();

    return {
      tick,
      time,
      phase,
      leg,
      legTime,
      collapseTimer,
      collapseNext,
      igloosReached,
      kills,
      result,
      penguins,
      enemies,
      projectiles,
      groundItems,
      motes,
      chests,
      interiorDynamic,
      boss,
      events,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Inputs encoding: header + u8 count + per entry {id u8, seq u16, moveX i8,
// moveY i8, interact u8}
// ---------------------------------------------------------------------------

export function encodeInputs(entries: readonly InputEntry[]): Uint8Array {
  const list = Array.isArray(entries) ? entries : [];
  const count = Math.min(list.length, 255);
  const w = new ByteWriter(4 + count * 6);
  w.u8(MAGIC0);
  w.u8(MAGIC1);
  w.u8(INPUTS_VERSION);
  w.u8(count);
  for (let i = 0; i < count; i++) {
    const e = list[i];
    const id = clampInt(finite(e.id), 0, 255);
    const seq = clampInt(finite(e.seq), 0, 65535);
    const moveX = clampInt(clamp01Signed(e.moveX) * 127, -127, 127);
    const moveY = clampInt(clamp01Signed(e.moveY) * 127, -127, 127);
    w.u8(id);
    w.u16(seq);
    w.i8(moveX);
    w.i8(moveY);
    w.u8(e.interact ? 1 : 0);
  }
  return w.finish();
}

function clamp01Signed(v: unknown): number {
  const n = finite(v);
  return n < -1 ? -1 : n > 1 ? 1 : n;
}

export function decodeInputs(input: Uint8Array | ArrayBuffer | ArrayBufferView): InputEntry[] {
  let bytes: Uint8Array;
  if (input instanceof Uint8Array) bytes = input;
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input))
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else return [];
  try {
    const r = new ByteReader(bytes);
    if (r.u8() !== MAGIC0 || r.u8() !== MAGIC1) return [];
    if (r.u8() !== INPUTS_VERSION) return [];
    const count = r.u8();
    if (count > 64) return [];
    const out: InputEntry[] = [];
    for (let i = 0; i < count; i++) {
      const id = r.u8();
      const seq = r.u16();
      const moveX = r.i8() / 127;
      const moveY = r.i8() / 127;
      const interactByte = r.u8();
      if (interactByte !== 0 && interactByte !== 1) return [];
      out.push({ id, seq, moveX, moveY, interact: interactByte === 1 });
    }
    r.expectEnd();
    return out;
  } catch {
    return [];
  }
}
