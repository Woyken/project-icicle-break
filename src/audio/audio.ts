/**
 * Audio playback engine for Project Icicle Break (audio pass 1).
 *
 * Web Audio based, dependency-free, and safe to import in non-browser environments
 * (SSR / Vitest): nothing throws before a user gesture, without an output device, or when
 * assets fail to load. Call `audio.unlock()` from the first pointer/key/touch gesture (the
 * module also installs passive one-shot gesture listeners that do this automatically).
 *
 * Contract: docs/impl-contracts.md section "Audio".
 * Assets:   public/audio/music/{explore,igloo,boss,victory,wipe}.m4a (AAC-LC)
 *           public/audio/sfx/{name}.wav (16-bit mono 22.05 kHz)
 */
import type { SimEvent, SimEventType } from "../sim/types";

export type MusicTrack = "explore" | "igloo" | "boss" | "victory" | "wipe";
export type SfxName = SimEventType | "ui_move" | "ui_confirm";

export interface AudioState {
  unlocked: boolean;
  muted: boolean;
  musicVolume: number;
  sfxVolume: number;
}

// ---------------------------------------------------------------------------
// Asset manifest (paths are relative to `<base>/audio/`). The Record<...> types make the
// compiler reject the build if a music track or SFX name is ever added without a file.
// ---------------------------------------------------------------------------
const MUSIC_FILES: Record<MusicTrack, string> = {
  explore: "music/explore.m4a",
  igloo: "music/igloo.m4a",
  boss: "music/boss.m4a",
  victory: "music/victory.m4a",
  wipe: "music/wipe.m4a",
};

const SFX_FILES: Record<SfxName, string> = {
  throw: "sfx/throw.wav",
  snowball_hit: "sfx/snowball_hit.wav",
  icicle_cast: "sfx/icicle_cast.wav",
  icicle_hit: "sfx/icicle_hit.wav",
  shard_cast: "sfx/shard_cast.wav",
  skillet_swing: "sfx/skillet_swing.wav",
  skillet_hit: "sfx/skillet_hit.wav",
  fish_throw: "sfx/fish_throw.wav",
  fish_hit: "sfx/fish_hit.wav",
  slush_cast: "sfx/slush_cast.wav",
  enemy_hit: "sfx/enemy_hit.wav",
  flea_die: "sfx/flea_die.wav",
  thief_steal: "sfx/thief_steal.wav",
  thief_die: "sfx/thief_die.wav",
  shaman_cast: "sfx/shaman_cast.wav",
  frostball_hit: "sfx/frostball_hit.wav",
  shaman_die: "sfx/shaman_die.wav",
  heat_mote: "sfx/heat_mote.wav",
  boss_roar: "sfx/boss_roar.wav",
  boss_charge: "sfx/boss_charge.wav",
  boss_slam: "sfx/boss_slam.wav",
  boss_summon: "sfx/boss_summon.wav",
  storm_surge: "sfx/storm_surge.wav",
  boss_die: "sfx/boss_die.wav",
  pickup: "sfx/pickup.wav",
  swap: "sfx/swap.wav",
  chest_open: "sfx/chest_open.wav",
  exit_timer: "sfx/exit_timer.wav",
  exit_fire: "sfx/exit_fire.wav",
  collapse: "sfx/collapse.wav",
  downed: "sfx/downed.wav",
  frozen: "sfx/frozen.wav",
  thaw: "sfx/thaw.wav",
  freeze_warning: "sfx/freeze_warning.wav",
  carry: "sfx/carry.wav",
  drop: "sfx/drop.wav",
  victory: "sfx/victory.wav",
  wipe: "sfx/wipe.wav",
  ui_move: "sfx/ui_move.wav",
  ui_confirm: "sfx/ui_confirm.wav",
};

const LOOPING_TRACKS: ReadonlySet<MusicTrack> = new Set<MusicTrack>(["explore", "igloo", "boss"]);

/** Per-SFX mix level, optional pitch jitter (fraction, ±) and polyphony cap. */
interface SfxTuning {
  /** Base linear gain applied on top of the sfx bus. */
  gain?: number;
  /** Playback-rate multiplier (1 = as recorded). */
  rate?: number;
  /** Random playback-rate spread, e.g. 0.08 = ±8 %. */
  jitter?: number;
  /** Max simultaneous voices of this sound (older ones are not cut, new ones are skipped). */
  max?: number;
}

const DEFAULT_TUNING: Required<SfxTuning> = { gain: 0.85, rate: 1, jitter: 0, max: 4 };

const SFX_TUNING: Partial<Record<SfxName, SfxTuning>> = {
  // frequent combat chatter: small pitch/timing spread so repeats do not sound machine-gunned
  throw: { gain: 0.8, jitter: 0.07, max: 4 },
  snowball_hit: { gain: 0.9, jitter: 0.1, max: 5 },
  slush_cast: { gain: 0.8, jitter: 0.08, max: 4 },
  icicle_cast: { gain: 0.78, jitter: 0.05, max: 4 },
  icicle_hit: { gain: 0.8, jitter: 0.09, max: 5 },
  shard_cast: { gain: 0.78, jitter: 0.06, max: 4 },
  skillet_swing: { gain: 0.85, jitter: 0.06, max: 3 },
  skillet_hit: { gain: 0.95, jitter: 0.07, max: 4 },
  fish_throw: { gain: 0.85, jitter: 0.07, max: 3 },
  fish_hit: { gain: 0.9, jitter: 0.08, max: 4 },
  enemy_hit: { gain: 0.72, jitter: 0.1, max: 5 },
  flea_die: { gain: 0.75, jitter: 0.08, max: 6 },
  thief_steal: { gain: 0.85, max: 2 },
  thief_die: { gain: 0.8, jitter: 0.07, max: 3 },
  shaman_cast: { gain: 0.8, jitter: 0.04, max: 3 },
  frostball_hit: { gain: 0.75, jitter: 0.06, max: 4 },
  shaman_die: { gain: 0.8, jitter: 0.06, max: 3 },
  heat_mote: { gain: 0.85, max: 4 },
  boss_roar: { gain: 1.0, max: 1 },
  boss_charge: { gain: 0.95, max: 1 },
  boss_slam: { gain: 1.0, max: 1 },
  boss_summon: { gain: 0.9, max: 1 },
  storm_surge: { gain: 0.95, max: 1 },
  boss_die: { gain: 1.0, max: 1 },
  pickup: { gain: 0.85, max: 4 },
  swap: { gain: 0.85, max: 3 },
  chest_open: { gain: 0.9, max: 2 },
  exit_timer: { gain: 0.7, max: 1 },
  exit_fire: { gain: 0.9, max: 1 },
  collapse: { gain: 0.9, max: 1 },
  downed: { gain: 0.9, max: 2 },
  frozen: { gain: 0.9, max: 2 },
  thaw: { gain: 0.85, max: 2 },
  freeze_warning: { gain: 0.78, max: 3 },
  carry: { gain: 0.85, max: 2 },
  drop: { gain: 0.85, max: 2 },
  victory: { gain: 0.95, max: 1 },
  wipe: { gain: 0.95, max: 1 },
  ui_move: { gain: 0.7, max: 4 },
  ui_confirm: { gain: 0.85, max: 2 },
};

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------
const MUSIC_VOLUME = 0.7;
const SFX_VOLUME = 0.85;
const MUSIC_FADE_IN = 0.25;
const MUSIC_FADE_OUT = 0.22;
const SFX_PRELOAD_WORKERS = 6;

const hasWindow = typeof window !== "undefined";
const BASE_URL: string = import.meta.env?.BASE_URL ?? "/";

interface MusicVoice {
  track: MusicTrack;
  token: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

let ctx: AudioContext | null = null;
let contextFailed = false;
let masterGain: GainNode | null = null;
let musicBus: GainNode | null = null;
let sfxBus: GainNode | null = null;

let unlocked = false;
let muted = false;
const musicVolume = MUSIC_VOLUME;
const sfxVolume = SFX_VOLUME;

let desiredTrack: MusicTrack | null = null;
/** Incremented on every playMusic/stopMusic request; stale async loads are ignored. */
let requestedToken = 0;
/** Token of the request that has actually been handed to the loader/player (-1 = none). */
let startedToken = -1;
let currentMusic: MusicVoice | null = null;

const listeners = new Set<(state: AudioState) => void>();
const buffers = new Map<string, AudioBuffer>();
const pendingLoads = new Map<string, Promise<AudioBuffer | null>>();
const activeVoices = new Map<string, number>();
let preloadStarted = false;
let gestureListenerInstalled = false;

function urlFor(relPath: string): string {
  return `${BASE_URL}audio/${relPath}`;
}

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

function isMusicTrack(value: unknown): value is MusicTrack {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(MUSIC_FILES, value);
}

function isSfxName(value: unknown): value is SfxName {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SFX_FILES, value);
}

// ---------------------------------------------------------------------------
// AudioState notifications
// ---------------------------------------------------------------------------
function getState(): AudioState {
  return { unlocked, muted, musicVolume, sfxVolume };
}

function emit(): void {
  if (listeners.size === 0) return;
  const snapshot = getState();
  for (const listener of Array.from(listeners)) {
    try {
      listener(snapshot);
    } catch {
      // A misbehaving subscriber must never break audio (or other subscribers).
    }
  }
}

function subscribe(listener: (state: AudioState) => void): () => void {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// AudioContext bootstrap
// ---------------------------------------------------------------------------
function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function ensureContext(): AudioContext | null {
  if (ctx) return ctx;
  if (contextFailed) return null;
  const Ctor = getAudioContextCtor();
  if (!Ctor) {
    contextFailed = true;
    return null;
  }
  try {
    const created = new Ctor();
    const master = created.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(created.destination);

    const music = created.createGain();
    music.gain.value = musicVolume;
    music.connect(master);

    const sfx = created.createGain();
    sfx.gain.value = sfxVolume;
    sfx.connect(master);

    ctx = created;
    masterGain = master;
    musicBus = music;
    sfxBus = sfx;
    return created;
  } catch {
    contextFailed = true;
    return null;
  }
}

function kickResume(): void {
  const current = ctx;
  if (!current) return;
  if (current.state === "suspended") {
    try {
      void Promise.resolve(current.resume()).catch(() => {});
    } catch {
      // ignore: autoplay policy / no output device
    }
  }
}

function installGestureUnlock(): void {
  if (!hasWindow || gestureListenerInstalled) return;
  gestureListenerInstalled = true;
  const onGesture = (): void => {
    // Before unlock: perform the full unlock. After unlock: only nudge a suspended context.
    if (!unlocked || (ctx !== null && ctx.state === "suspended")) void unlock();
  };
  try {
    window.addEventListener("pointerdown", onGesture, { capture: true, passive: true });
    window.addEventListener("keydown", onGesture, { capture: true, passive: true });
    window.addEventListener("touchstart", onGesture, { capture: true, passive: true });
  } catch {
    // Some exotic environments disallow listener registration; ignore.
  }
}

// ---------------------------------------------------------------------------
// Decoding + caching
// ---------------------------------------------------------------------------
function decodeBuffer(context: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const ok = (buffer: AudioBuffer): void => {
      if (settled) return;
      settled = true;
      resolve(buffer);
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error("audio decode failed"));
    };
    try {
      const maybe: Promise<AudioBuffer> | undefined = context.decodeAudioData(data, ok, fail);
      if (maybe && typeof maybe.then === "function") {
        maybe.then(ok, fail);
      }
    } catch (error) {
      fail(error);
    }
  });
}

/** Fetches + decodes an asset once. Resolves null on any failure (never rejects). */
function loadBuffer(context: AudioContext, url: string): Promise<AudioBuffer | null> {
  const cached = buffers.get(url);
  if (cached) return Promise.resolve(cached);
  const inflight = pendingLoads.get(url);
  if (inflight) return inflight;
  const task = (async (): Promise<AudioBuffer | null> => {
    try {
      if (typeof fetch !== "function") return null;
      const response = await fetch(url);
      if (!response.ok) return null;
      const data = await response.arrayBuffer();
      if (!data || data.byteLength === 0) return null;
      const decoded = await decodeBuffer(context, data);
      buffers.set(url, decoded);
      return decoded;
    } catch {
      return null;
    } finally {
      pendingLoads.delete(url);
    }
  })();
  pendingLoads.set(url, task);
  return task;
}

function preloadSfx(): void {
  const context = ctx;
  if (!context || preloadStarted) return;
  preloadStarted = true;
  const urls = Object.values(SFX_FILES).map(urlFor);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      if (!buffers.has(url)) await loadBuffer(context, url);
    }
  };
  void Promise.all(Array.from({ length: SFX_PRELOAD_WORKERS }, () => worker())).catch(() => {});
}

// ---------------------------------------------------------------------------
// Music playback
// ---------------------------------------------------------------------------
function fadeOutVoice(context: AudioContext, voice: MusicVoice, fade: number): void {
  const now = context.currentTime;
  try {
    const param = voice.gain.gain;
    if (typeof param.cancelAndHoldAtTime === "function") {
      param.cancelAndHoldAtTime(now);
    } else {
      const held = param.value;
      param.cancelScheduledValues(now);
      param.setValueAtTime(held, now);
    }
    param.linearRampToValueAtTime(0.0001, now + fade);
    voice.source.stop(now + fade + 0.03);
  } catch {
    try {
      voice.source.stop();
    } catch {
      // already stopped
    }
  }
}

function retireCurrentMusic(fade: number): void {
  const voice = currentMusic;
  currentMusic = null;
  if (voice && ctx) fadeOutVoice(ctx, voice, fade);
}

function startMusic(track: MusicTrack, token: number): void {
  const context = ensureContext();
  const bus = musicBus;
  if (!context || !bus) return;

  startedToken = token;
  retireCurrentMusic(MUSIC_FADE_OUT);
  kickResume();

  void (async () => {
    const buffer = await loadBuffer(context, urlFor(MUSIC_FILES[track]));
    if (token !== requestedToken || desiredTrack !== track) return; // superseded while loading
    if (!buffer) {
      // Let a later gesture / playMusic(track) retry after a transient network failure.
      if (startedToken === token) startedToken = -1;
      return;
    }
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const loop = LOOPING_TRACKS.has(track);
    source.loop = loop;
    if (loop) {
      source.loopStart = 0;
      source.loopEnd = buffer.duration;
    }
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1, now + MUSIC_FADE_IN);
    source.connect(gain);
    gain.connect(bus);
    source.onended = () => {
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        // ignore double-disconnect
      }
      if (currentMusic && currentMusic.source === source) currentMusic = null;
    };
    try {
      source.start(now);
    } catch {
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
      return;
    }
    currentMusic = { track, token, source, gain };
  })().catch(() => {
    // async cancellation / unexpected failures never escape the audio engine
  });
}

function playMusic(track: MusicTrack): void {
  if (!isMusicTrack(track)) return;
  // Already requested and playing/loading this exact track: nothing to do (do not restart loops).
  if (desiredTrack === track && startedToken === requestedToken) return;
  desiredTrack = track;
  requestedToken += 1;
  if (unlocked) startMusic(track, requestedToken);
}

function stopMusic(): void {
  desiredTrack = null;
  requestedToken += 1;
  startedToken = -1;
  retireCurrentMusic(MUSIC_FADE_OUT);
}

// ---------------------------------------------------------------------------
// SFX playback
// ---------------------------------------------------------------------------
function disposeNode(
  node: AudioNode | null,
  source: AudioBufferSourceNode | null,
  gain: GainNode | null,
): void {
  try {
    source?.disconnect();
  } catch {
    // ignore
  }
  try {
    gain?.disconnect();
  } catch {
    // ignore
  }
  if (node && node !== source && node !== gain) {
    try {
      node.disconnect();
    } catch {
      // ignore
    }
  }
}

function playSfx(name: SfxName, opts?: { volume?: number; pan?: number }): void {
  if (!hasWindow) return;
  const context = ctx;
  const bus = sfxBus;
  if (!context || !bus || !unlocked || muted) return;
  if (!isSfxName(name)) return;

  const url = urlFor(SFX_FILES[name]);
  const buffer = buffers.get(url);
  if (!buffer) {
    // Lazy load; the very first trigger may be dropped while decoding, later ones play.
    void loadBuffer(context, url);
    return;
  }

  const tuning: Required<SfxTuning> = { ...DEFAULT_TUNING, ...SFX_TUNING[name] };
  const active = activeVoices.get(name) ?? 0;
  if (active >= tuning.max) return;

  const requestedVolume =
    typeof opts?.volume === "number" && Number.isFinite(opts.volume) ? opts.volume : 1;
  if (requestedVolume <= 0) return;
  const jitter = tuning.jitter;
  const gainValue =
    tuning.gain * clamp(requestedVolume, 0, 4) * (jitter > 0 ? 1 - 0.1 * Math.random() : 1);
  if (gainValue <= 0.0001) return;
  const playbackRate =
    jitter > 0 ? clamp(tuning.rate * (1 + (Math.random() * 2 - 1) * jitter), 0.5, 2) : tuning.rate;

  kickResume();

  let source: AudioBufferSourceNode | null = null;
  let gainNode: GainNode | null = null;
  let panner: StereoPannerNode | null = null;
  try {
    source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;

    gainNode = context.createGain();
    gainNode.gain.value = gainValue;
    source.connect(gainNode);

    let tail: AudioNode = gainNode;
    const pan = opts?.pan;
    if (
      typeof pan === "number" &&
      Number.isFinite(pan) &&
      pan !== 0 &&
      typeof context.createStereoPanner === "function"
    ) {
      panner = context.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      gainNode.connect(panner);
      tail = panner;
    }
    tail.connect(bus);

    const voiceName = name;
    const src = source;
    const gainRef = gainNode;
    const panRef = panner;
    activeVoices.set(voiceName, active + 1);
    src.onended = () => {
      activeVoices.set(voiceName, Math.max(0, (activeVoices.get(voiceName) ?? 1) - 1));
      disposeNode(panRef, src, gainRef);
    };
    source.start();
  } catch {
    if (source || gainNode) {
      activeVoices.set(name, active);
      disposeNode(panner, source, gainNode);
    }
  }
}

/** Maps a simulation event 1:1 to its SFX (event.type === SfxName). */
function handleEvent(event: Pick<SimEvent, "type">): void {
  if (!event || typeof event.type !== "string") return;
  playSfx(event.type);
}

// ---------------------------------------------------------------------------
// Unlock + mute
// ---------------------------------------------------------------------------
async function unlock(): Promise<void> {
  if (!hasWindow) return;
  installGestureUnlock();
  const context = ensureContext();
  // Mark unlocked and queue work *before* awaiting resume(): some browsers keep resume()
  // pending until the next user activation, and that must not stall state or music startup.
  if (!unlocked) {
    unlocked = true;
    emit();
  }
  if (context) preloadSfx();
  // Start whatever was queued before the first gesture. A finished one-shot jingle keeps
  // startedToken === requestedToken, so a repeated unlock() never replays it.
  if (desiredTrack !== null && startedToken !== requestedToken) {
    startMusic(desiredTrack, requestedToken);
  }
  if (context && context.state !== "running") {
    try {
      await Promise.resolve(context.resume()).catch(() => {});
    } catch {
      // No user activation yet / headless browser without an audio device: stay silent, no throw.
    }
  }
}

function setMuted(value: boolean): void {
  const next = Boolean(value);
  if (muted === next) return;
  muted = next;
  if (masterGain && ctx) {
    try {
      const now = ctx.currentTime;
      const param = masterGain.gain;
      param.cancelScheduledValues(now);
      if (muted) {
        param.setTargetAtTime(0, now, 0.005); // fades to exact silence within ~25 ms, no click
      } else {
        param.setValueAtTime(0, now);
        param.linearRampToValueAtTime(1, now + 0.04);
      }
    } catch {
      try {
        masterGain.gain.value = muted ? 0 : 1;
      } catch {
        // ignore
      }
    }
  }
  emit();
}

function isMuted(): boolean {
  return muted;
}

export const audio = {
  unlock,
  playMusic,
  stopMusic,
  playSfx,
  handleEvent,
  setMuted,
  isMuted,
  getState,
  subscribe,
};

// Auto-unlock on the first passive gesture in a browser (the app may also call unlock() itself).
if (hasWindow) installGestureUnlock();
