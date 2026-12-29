import { describe, expect, it } from "vite-plus/test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { audio, type AudioState, type MusicTrack, type SfxName } from "./audio";
import type { SimEventType } from "../sim/types";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..", "..");
const PUBLIC_AUDIO = join(REPO_ROOT, "public", "audio");
const MUSIC_DIR = join(PUBLIC_AUDIO, "music");
const SFX_DIR = join(PUBLIC_AUDIO, "sfx");
const AUDIO_SOURCE = join(HERE, "audio.ts");
const TYPES_SOURCE = join(REPO_ROOT, "src", "sim", "types.ts");

/** Strict budget from the brief: music + sfx payload (scripts/previews excluded). */
const BUDGET_BYTES = 1_500_000;
const MUSIC_TRACKS: MusicTrack[] = ["explore", "igloo", "boss", "victory", "wipe"];
const UI_SFX: SfxName[] = ["ui_move", "ui_confirm"];
const SFX_SAMPLE_RATE = 22_050;

/** Reads the SimEventType string-literal union straight from the sim type source. */
function readSimEventTypes(): string[] {
  const source = readFileSync(TYPES_SOURCE, "utf8");
  const match = /export\s+type\s+SimEventType\s*=([\s\S]*?);/.exec(source);
  if (!match) throw new Error("SimEventType union not found in src/sim/types.ts");
  return Array.from(match[1].matchAll(/"([a-z0-9_]+)"/g), (m) => m[1]);
}

/** Extracts `key: "path"` entries from a manifest object literal in audio.ts. */
function readManifest(constName: string): Map<string, string> {
  const source = readFileSync(AUDIO_SOURCE, "utf8");
  const block = new RegExp(`const\\s+${constName}\\b[^=]*=\\s*\\{([\\s\\S]*?)\\};`).exec(source);
  if (!block) throw new Error(`${constName} manifest not found in src/audio/audio.ts`);
  const entries = new Map<string, string>();
  for (const m of block[1].matchAll(/([a-z0-9_]+)\s*:\s*"([^"]+)"/g)) {
    entries.set(m[1], m[2]);
  }
  return entries;
}

interface WavInfo {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataBytes: number;
  duration: number;
  /** Linear peak amplitude in 0..1 (full-scale = 1.0). */
  peak: number;
  /** True if any 16-bit sample hits the rails. */
  clipped: boolean;
}

function parseWav(path: string): WavInfo {
  const buf = readFileSync(path);
  expect(buf.toString("ascii", 0, 4), `${path} RIFF magic`).toBe("RIFF");
  expect(buf.toString("ascii", 8, 12), `${path} WAVE magic`).toBe("WAVE");
  let offset = 12;
  let fmt: {
    audioFormat: number;
    channels: number;
    sampleRate: number;
    bitsPerSample: number;
  } | null = null;
  let dataStart = -1;
  let dataBytes = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      fmt = {
        audioFormat: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === "data") {
      dataStart = body;
      dataBytes = Math.min(size, buf.length - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (!fmt || dataStart < 0) throw new Error(`malformed WAV: ${path}`);
  let peakSample = 0;
  let clipped = false;
  for (let i = 0; i + 1 < dataBytes; i += 2) {
    const s = buf.readInt16LE(dataStart + i);
    const a = Math.abs(s);
    if (a > peakSample) peakSample = a;
    if (a >= 32767) clipped = true;
  }
  const bytesPerFrame = fmt.channels * (fmt.bitsPerSample / 8);
  return {
    ...fmt,
    dataBytes,
    duration: dataBytes / (fmt.sampleRate * bytesPerFrame),
    peak: peakSample / 32768,
    clipped,
  };
}

function toDb(linear: number): number {
  return 20 * Math.log10(Math.max(linear, 1e-9));
}

function listFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isFile())
    .sort();
}

function payloadFiles(): string[] {
  return [
    ...listFiles(MUSIC_DIR).map((n) => join(MUSIC_DIR, n)),
    ...listFiles(SFX_DIR).map((n) => join(SFX_DIR, n)),
  ];
}

describe("audio assets", () => {
  const eventTypes = readSimEventTypes();
  const expectedSfx: SfxName[] = [...(eventTypes as SfxName[]), ...UI_SFX];

  it("reads all 38 SimEventType names from the sim contract", () => {
    expect(eventTypes.length).toBe(38);
    expect(new Set(eventTypes).size).toBe(38);
    expect(eventTypes).toContain("throw");
    expect(eventTypes).toContain("wipe");
    expect(expectedSfx.length).toBe(40);
    // Compile-time check: every SimEventType plus the two UI names is a valid SfxName.
    const typed: SfxName[] = [...(eventTypes as SimEventType[]), "ui_move", "ui_confirm"];
    expect(typed.length).toBe(40);
  });

  it("ships exactly the five music tracks as non-empty AAC .m4a files", () => {
    const files = listFiles(MUSIC_DIR);
    expect(files).toEqual(MUSIC_TRACKS.map((t) => `${t}.m4a`).sort());
    for (const track of MUSIC_TRACKS) {
      const path = join(MUSIC_DIR, `${track}.m4a`);
      expect(existsSync(path), path).toBe(true);
      const size = statSync(path).size;
      expect(size, `${track}.m4a should not be empty`).toBeGreaterThan(8_000);
      // ISO-BMFF 'ftyp' box at offset 4 (AAC in MP4 container).
      const head = readFileSync(path).subarray(0, 12);
      expect(head.toString("ascii", 4, 8), `${track}.m4a container`).toBe("ftyp");
    }
  });

  it("keeps the total music + SFX payload under 1.5 MB", () => {
    const files = payloadFiles();
    const total = files.reduce((sum, file) => sum + statSync(file).size, 0);
    expect(files.length).toBe(MUSIC_TRACKS.length + expectedSfx.length);
    expect(total).toBeGreaterThan(0);
    expect(
      total,
      `audio payload is ${total} bytes (${(total / 1_000_000).toFixed(3)} MB)`,
    ).toBeLessThan(BUDGET_BYTES);
  });

  it("ships every SimEventType + UI sound as a distinct 16-bit mono 22.05 kHz WAV in range", () => {
    const files = listFiles(SFX_DIR);
    expect(files).toEqual(expectedSfx.map((n) => `${n}.wav`).sort());
    expect(files.length).toBe(40);
    for (const name of expectedSfx) {
      const info = parseWav(join(SFX_DIR, `${name}.wav`));
      expect(info.audioFormat, `${name} PCM`).toBe(1);
      expect(info.channels, `${name} mono`).toBe(1);
      expect(info.sampleRate, `${name} sample rate`).toBe(SFX_SAMPLE_RATE);
      expect(info.bitsPerSample, `${name} bit depth`).toBe(16);
      expect(info.duration, `${name} duration`).toBeGreaterThanOrEqual(0.08);
      expect(info.duration, `${name} duration`).toBeLessThanOrEqual(0.9);
      expect(info.clipped, `${name} must not clip`).toBe(false);
      const peakDb = toDb(info.peak);
      expect(peakDb, `${name} peak ${peakDb.toFixed(2)} dBFS`).toBeGreaterThanOrEqual(-3.05);
      expect(peakDb, `${name} peak ${peakDb.toFixed(2)} dBFS`).toBeLessThanOrEqual(-0.95);
    }
  });
});

describe("audio engine contract", () => {
  const eventTypes = readSimEventTypes();
  const expectedSfx: SfxName[] = [...(eventTypes as SfxName[]), ...UI_SFX];

  it("maps every SimEventType and UI sound 1:1 to an existing SFX file", () => {
    const sfxManifest = readManifest("SFX_FILES");
    expect(sfxManifest.size).toBe(expectedSfx.length);
    for (const name of expectedSfx) {
      expect(sfxManifest.get(name), `${name} in SFX_FILES`).toBe(`sfx/${name}.wav`);
      expect(existsSync(join(PUBLIC_AUDIO, "sfx", `${name}.wav`)), `${name}.wav on disk`).toBe(
        true,
      );
    }
    for (const key of sfxManifest.keys()) {
      expect(expectedSfx as string[], `unexpected SFX mapping ${key}`).toContain(key);
    }

    const musicManifest = readManifest("MUSIC_FILES");
    expect(Array.from(musicManifest.keys()).sort()).toEqual([...MUSIC_TRACKS].sort());
    for (const track of MUSIC_TRACKS) {
      expect(musicManifest.get(track)).toBe(`music/${track}.m4a`);
      expect(existsSync(join(PUBLIC_AUDIO, "music", `${track}.m4a`)), `${track}.m4a on disk`).toBe(
        true,
      );
    }
  });

  it("handleEvent accepts every SimEventType without throwing (no DOM / no unlock)", () => {
    for (const type of eventTypes) {
      expect(() => audio.handleEvent({ type: type as SimEventType })).not.toThrow();
    }
    // Tolerates malformed input from the network boundary as well.
    expect(() => audio.handleEvent({ type: "not_a_real_event" as SimEventType })).not.toThrow();
    expect(() => audio.handleEvent(undefined as unknown as { type: SimEventType })).not.toThrow();
  });

  it("exposes the full API, queues music before unlock and never throws", async () => {
    expect(typeof audio.unlock).toBe("function");
    expect(typeof audio.playMusic).toBe("function");
    expect(typeof audio.stopMusic).toBe("function");
    expect(typeof audio.playSfx).toBe("function");
    expect(typeof audio.handleEvent).toBe("function");
    expect(typeof audio.setMuted).toBe("function");
    expect(typeof audio.isMuted).toBe("function");
    expect(typeof audio.getState).toBe("function");
    expect(typeof audio.subscribe).toBe("function");

    const initial = audio.getState();
    expect(initial).toEqual({
      unlocked: expect.any(Boolean),
      muted: expect.any(Boolean),
      musicVolume: expect.any(Number),
      sfxVolume: expect.any(Number),
    });
    expect(initial.musicVolume).toBeGreaterThan(0);
    expect(initial.musicVolume).toBeLessThanOrEqual(1);
    expect(initial.sfxVolume).toBeGreaterThan(0);
    expect(initial.sfxVolume).toBeLessThanOrEqual(1);

    // Before unlock / without Web Audio everything is a safe no-op.
    expect(() => audio.playMusic("explore")).not.toThrow();
    expect(() => audio.playMusic("victory")).not.toThrow();
    expect(() => audio.stopMusic()).not.toThrow();
    expect(() => audio.playSfx("throw")).not.toThrow();
    expect(() => audio.playSfx("ui_move", { volume: 0.5, pan: -0.4 })).not.toThrow();
    expect(() => audio.playSfx("not_a_sound" as SfxName)).not.toThrow();
    expect(() => audio.playMusic("nope" as MusicTrack)).not.toThrow();

    await expect(audio.unlock()).resolves.toBeUndefined();
    await expect(audio.unlock()).resolves.toBeUndefined();
    expect(() => audio.playSfx("snowball_hit")).not.toThrow();
  });

  it("notifies subscribers on mute changes and stops after unsubscribe", () => {
    const seen: AudioState[] = [];
    const unsubscribe = audio.subscribe((state) => seen.push(state));
    const baseline = seen.length;

    audio.setMuted(true);
    expect(audio.isMuted()).toBe(true);
    expect(audio.getState().muted).toBe(true);
    expect(seen.length).toBe(baseline + 1);
    expect(seen[seen.length - 1]?.muted).toBe(true);

    // Setting the same value again does not emit a duplicate notification.
    audio.setMuted(true);
    expect(seen.length).toBe(baseline + 1);

    audio.setMuted(false);
    expect(audio.isMuted()).toBe(false);
    expect(seen.length).toBe(baseline + 2);
    expect(seen[seen.length - 1]?.muted).toBe(false);

    // Returned state objects are snapshots, not the engine's internal state.
    const snapshot = audio.getState();
    snapshot.muted = true;
    expect(audio.isMuted()).toBe(false);

    unsubscribe();
    audio.setMuted(true);
    audio.setMuted(false);
    expect(seen.length).toBe(baseline + 2);
    expect(audio.isMuted()).toBe(false);

    // A throwing subscriber is isolated and does not break other listeners or audio calls.
    const good: AudioState[] = [];
    const offBad = audio.subscribe(() => {
      throw new Error("subscriber boom");
    });
    const offGood = audio.subscribe((s) => good.push(s));
    expect(() => audio.setMuted(true)).not.toThrow();
    expect(good.length).toBe(1);
    expect(good[0]?.muted).toBe(true);
    offBad();
    offGood();
    audio.setMuted(false);
    expect(audio.isMuted()).toBe(false);
  });
});
