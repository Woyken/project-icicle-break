#!/usr/bin/env python3
"""Project Icicle Break - offline audio generator (audio pass 1).

Synthesises all original chiptune music loops + SFX with Python 3 + numpy only,
writes temporary 16-bit WAVs, and encodes music to AAC (.m4a) with ffmpeg.

Outputs (all owned by the audio agent):
  public/audio/music/{explore,igloo,boss,victory,wipe}.m4a   (AAC-LC mono, 44.1 kHz)
  public/audio/sfx/{name}.wav                                (16-bit PCM mono, 22.05 kHz)
  tools/audio/preview/report.md                              (durations / peaks / sizes)
  tools/audio/preview/spectrogram_{music,sfx}.png            (optional, needs matplotlib)

Usage:
  python tools/audio/generate.py            # build everything
  python tools/audio/generate.py --no-preview
  python tools/audio/generate.py --only sfx|music

Deterministic: every random source is a seeded numpy Generator, so reruns are byte-identical
up to ffmpeg's AAC encoder (which is itself deterministic for a fixed version/inputs).
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
PUBLIC_AUDIO = ROOT / "public" / "audio"
MUSIC_DIR = PUBLIC_AUDIO / "music"
SFX_DIR = PUBLIC_AUDIO / "sfx"
PREVIEW_DIR = Path(__file__).resolve().parent / "preview"

MUSIC_SR = 44100
SFX_SR = 22050
TOTAL_PAYLOAD_BUDGET = 1_500_000  # bytes (test checks < 1.5 MB = 1_500_000 or 1.5*1024*1024)

# ---------------------------------------------------------------------------
# SFX catalogue (order is stable; also used for the preview report)
# ---------------------------------------------------------------------------
SFX_NAMES = [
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
    "ui_move",
    "ui_confirm",
]

MUSIC_SPECS = [
    # name, bpm, beats, loop, bitrate
    ("explore", 96.0, 64, True, "48k"),
    ("igloo", 80.0, 32, True, "48k"),
    ("boss", 120.0, 64, True, "48k"),
    ("victory", 120.0, 8, False, "48k"),
    ("wipe", 120.0, 8, False, "48k"),
]

# ---------------------------------------------------------------------------
# Small DSP toolkit
# ---------------------------------------------------------------------------
NOTE_BASE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
NOTE_ACC = {"": 0, "#": 1, "b": -1, "s": 1}


def N(name: str) -> int:
    """'A4' -> MIDI 69, 'Bb2' -> 46, 'C#5' -> 73."""
    letter = name[0].upper()
    rest = name[1:]
    acc = ""
    if rest and rest[0] in NOTE_ACC:
        acc, rest = rest[0], rest[1:]
    return 12 * (int(rest) + 1) + NOTE_BASE[letter] + NOTE_ACC[acc]


def mhz(name: str) -> float:
    return 440.0 * 2.0 ** ((N(name) - 69) / 12.0)


def mtof(m: float) -> float:
    return 440.0 * 2.0 ** ((m - 69) / 12.0)


def db_to_lin(db: float) -> float:
    return 10.0 ** (db / 20.0)


def lin_to_db(x: float) -> float:
    return 20.0 * math.log10(max(float(x), 1e-12))


def phase_of(freq, sr: float, phase0: float = 0.0):
    return 2.0 * np.pi * np.cumsum(freq) / sr + phase0


def osc(wave: str, ph, sr: float, duty: float = 0.5, fmax: float | None = None):
    """Band-limited additive oscillator evaluated at fundamental phase `ph` (radians)."""
    if wave == "sine":
        return np.sin(ph)
    if fmax is None:
        fmax = 440.0
    kmax = int(max(1, min(48, (sr * 0.45) / max(fmax, 1.0))))
    if wave == "triangle":
        sig = np.zeros_like(ph)
        sign = 1.0
        for k in range(1, kmax + 1, 2):
            sig += (sign / (k * k)) * np.sin(k * ph)
            sign = -sign
        return sig * (8.0 / (math.pi**2))
    if wave == "saw":
        sig = np.zeros_like(ph)
        sign = 1.0
        for k in range(1, kmax + 1):
            sig += (sign / k) * np.sin(k * ph)
            sign = -sign
        return sig * (2.0 / math.pi)
    if wave == "pulse":
        sig = np.zeros_like(ph)
        for k in range(1, kmax + 1):
            sig += (math.sin(math.pi * k * duty) / k) * np.sin(k * ph)
        return sig * (2.0 / math.pi)
    raise ValueError(f"unknown wave {wave}")


def adsr(n: int, sr: float, a: float = 0.005, d: float = 0.08, s: float = 0.65, r: float = 0.04):
    t = np.arange(n, dtype=np.float64) / sr
    dur = n / sr
    env = s + (1.0 - s) * np.exp(-np.clip(t - a, 0.0, None) / max(d, 1e-6))
    env = np.where(t < a, t / max(a, 1e-6), env)
    if r > 0.0:
        rel = np.clip((dur - t) / r, 0.0, 1.0)
        env = env * (0.5 - 0.5 * np.cos(np.pi * rel))  # smooth raised-cosine release
    return env


def exp_decay(n: int, sr: float, decay: float, attack: float = 0.002, curve: float = 1.0):
    t = np.arange(n, dtype=np.float64) / sr
    env = np.exp(-((t / max(decay, 1e-6)) ** curve))
    if attack > 0:
        env *= np.clip(t / attack, 0.0, 1.0)
    return env


def hump(n: int, sr: float, peak: float = 0.4, curve: float = 2.0):
    """Smooth bump envelope peaking at `peak` (fraction of total length)."""
    u = np.linspace(0.0, 1.0, n, endpoint=False)
    up = np.clip(u / max(peak, 1e-6), 0.0, 1.0)
    down = np.clip((1.0 - u) / max(1.0 - peak, 1e-6), 0.0, 1.0)
    return np.where(u < peak, up, down) ** curve


def fft_filter(x, sr: float, lo: float | None = None, hi: float | None = None, order: int = 2):
    """Zero-phase Butterworth-shaped magnitude filter via FFT (circular for periodic input)."""
    n = len(x)
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1.0 / sr)
    H = np.ones_like(f)
    if lo:
        H *= 1.0 / np.sqrt(1.0 + (lo / np.maximum(f, 1e-6)) ** (2 * order))
    if hi:
        H *= 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order))
    return np.fft.irfft(X * H, n)


def swept_noise(
    dur: float,
    sr: float,
    lo0: float,
    hi0: float,
    lo1: float | None = None,
    hi1: float | None = None,
    rng: np.random.Generator | None = None,
    layers: int = 4,
    width: float = 1.9,
):
    """Noise whose band centre glides from (lo0,hi0) to (lo1,hi1) by crossfading static bands."""
    if lo1 is None:
        lo1 = lo0
    if hi1 is None:
        hi1 = hi0
    if rng is None:
        rng = np.random.default_rng(1)
    n = max(2, int(round(dur * sr)))
    u = np.linspace(0.0, 1.0, n, endpoint=False)
    out = np.zeros(n)
    if layers == 1:
        return fft_filter(rng.standard_normal(n), sr, lo0 / math.sqrt(width), hi0 * math.sqrt(width))
    for i in range(layers):
        w = i / (layers - 1)
        lo = lo0 * (lo1 / lo0) ** w
        hi = hi0 * (hi1 / hi0) ** w
        layer = fft_filter(rng.standard_normal(n), sr, lo / math.sqrt(width), hi * math.sqrt(width))
        layer /= np.std(layer) + 1e-9
        weight = np.clip(1.0 - np.abs(u - w) / (1.0 / (layers - 1)), 0.0, 1.0)
        out += layer * weight
    return out


def normalize_peak(x, peak: float = 1.0):
    m = float(np.max(np.abs(x))) if len(x) else 0.0
    return x if m <= 1e-12 else x * (peak / m)


def place(buf, sig, t0: float, sr: float, gain: float = 1.0):
    start = int(round(t0 * sr))
    if start >= len(buf) or start + len(sig) <= 0:
        return
    s0 = max(0, -start)
    start = max(0, start)
    end = min(len(buf), start + len(sig) - s0)
    if end > start:
        buf[start:end] += gain * sig[s0 : s0 + (end - start)]


def write_wav(path: Path, samples, sr: int, bits: int = 16):
    path.parent.mkdir(parents=True, exist_ok=True)
    x = np.asarray(samples, dtype=np.float64)
    x = np.clip(x, -1.0, 1.0)
    if bits == 16:
        data = np.round(x * 32767.0).astype("<i2").tobytes()
    else:
        raise ValueError("only 16-bit output supported")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(bits // 8)
        w.setframerate(sr)
        w.writeframes(data)


# ---------------------------------------------------------------------------
# Instrument voices
# ---------------------------------------------------------------------------
def inst_pulse(
    freq: float,
    dur: float,
    sr: float = MUSIC_SR,
    duty: float = 0.25,
    a: float = 0.006,
    d: float = 0.12,
    s: float = 0.62,
    r: float = 0.05,
    vib: float = 0.0,
    vib_rate: float = 5.6,
    vib_delay: float = 0.12,
    f_end: float | None = None,
):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    f = np.full(n, float(freq))
    if f_end is not None:
        f = freq * (f_end / freq) ** (t / max(dur, 1e-9))
    if vib > 0.0:
        f = f * (1.0 + vib * np.sin(2 * np.pi * vib_rate * t) * np.clip(t / max(vib_delay, 1e-4), 0.0, 1.0))
    ph = phase_of(f, sr)
    sig = osc("pulse", ph, sr, duty=duty, fmax=max(freq, f_end or freq) * 1.01)
    return sig * adsr(n, sr, a, d, s, min(r, dur * 0.45))


def inst_tri(
    freq: float,
    dur: float,
    sr: float = MUSIC_SR,
    a: float = 0.005,
    d: float = 0.14,
    s: float = 0.6,
    r: float = 0.05,
    vib: float = 0.0,
    vib_rate: float = 5.6,
    f_end: float | None = None,
):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    f = np.full(n, float(freq))
    if f_end is not None:
        f = freq * (f_end / freq) ** (t / max(dur, 1e-9))
    if vib > 0.0:
        f = f * (1.0 + vib * np.sin(2 * np.pi * vib_rate * t) * np.clip(t / 0.12, 0.0, 1.0))
    ph = phase_of(f, sr)
    sig = osc("triangle", ph, sr, fmax=max(freq, f_end or freq) * 1.01)
    return sig * adsr(n, sr, a, d, s, min(r, dur * 0.45))


def inst_bass(freq: float, dur: float, sr: float = MUSIC_SR, d: float = 0.2, s: float = 0.55, pulse_mix: float = 0.25, a: float = 0.004):
    n = max(1, int(round(dur * sr)))
    ph = phase_of(np.full(n, float(freq)), sr)
    tri = osc("triangle", ph, sr, fmax=freq * 1.01)
    pls = osc("pulse", ph, sr, duty=0.5, fmax=freq * 1.01)
    env = adsr(n, sr, a, d, s, min(0.045, dur * 0.4))
    return (tri + pulse_mix * pls) * env


def inst_bell(
    freq: float,
    dur: float,
    sr: float = MUSIC_SR,
    ratio: float = 3.0,
    index: float = 1.0,
    idx_decay: float = 0.045,
    amp_decay: float = 0.3,
    a: float = 0.002,
    detune: float = 0.0,
):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    f = np.full(n, float(freq) * (1.0 + detune))
    ph = phase_of(f, sr)
    mod = index * np.exp(-t / max(idx_decay, 1e-4)) * np.sin(ratio * ph)
    sig = np.sin(ph + mod) * np.exp(-t / max(amp_decay, 1e-4))
    if detune:
        sig += 0.6 * np.sin(ph * 1.003 + mod * 0.8) * np.exp(-t / max(amp_decay * 0.8, 1e-4))
    sig *= np.clip(t / max(a, 1e-6), 0.0, 1.0)
    # tiny decay tail guard
    tail = int(min(n, 0.02 * sr))
    if tail > 1:
        sig[-tail:] *= np.linspace(1.0, 0.0, tail) ** 2
    return sig


def inst_pad(freqs, dur: float, sr: float = MUSIC_SR, a: float = 0.35, r: float = 0.5, detune: float = 0.004, wave_type: str = "triangle"):
    n = max(1, int(round(dur * sr)))
    out = np.zeros(n)
    for f in freqs:
        for sign, g in ((-1.0, 0.55), (1.0, 0.55), (0.0, 0.4)):
            ff = f * (1.0 + sign * detune)
            ph = phase_of(np.full(n, ff), sr, phase0=(f * 0.01 + sign))
            out += g * osc(wave_type, ph, sr, duty=0.4, fmax=ff * 1.01)
    env = adsr(n, sr, a, 0.5, 0.85, min(r, dur * 0.45))
    return out * env / max(1, len(freqs))


def inst_kick(sr: float = MUSIC_SR, f0: float = 150.0, f1: float = 46.0, dur: float = 0.24, decay: float = 0.075, click: float = 0.25, seed: int = 1):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    f = f1 + (f0 - f1) * np.exp(-t / 0.028)
    ph = phase_of(f, sr)
    sig = np.sin(ph) * np.exp(-t / decay)
    sig *= np.clip(t / 0.0015, 0.0, 1.0)
    if click > 0:
        rng = np.random.default_rng(seed)
        c = fft_filter(rng.standard_normal(n), sr, 1200, 4500, order=2)
        sig += click * normalize_peak(c) * np.exp(-t / 0.004)
    tail = int(min(n, 0.012 * sr))
    sig[-tail:] *= np.linspace(1.0, 0.0, tail) ** 2
    return sig


def inst_snare(sr: float = MUSIC_SR, dur: float = 0.17, lo: float = 1000.0, hi: float = 3200.0, decay: float = 0.05, tone: float = 185.0, seed: int = 2, bright: float = 1.0):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    rng = np.random.default_rng(seed)
    nz = fft_filter(rng.standard_normal(n), sr, lo, hi, order=2)
    nz = normalize_peak(nz) * np.exp(-t / decay)
    body = np.sin(2 * np.pi * (tone * (1.0 + 0.25 * np.exp(-t / 0.02))) * t) * np.exp(-t / 0.045)
    sig = bright * nz + 0.55 * body
    sig *= np.clip(t / 0.001, 0.0, 1.0)
    tail = int(min(n, 0.012 * sr))
    sig[-tail:] *= np.linspace(1.0, 0.0, tail) ** 2
    return sig


def inst_hat(sr: float = MUSIC_SR, dur: float = 0.07, hi: float = 4800.0, decay: float = 0.02, seed: int = 3, lo: float | None = None):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    rng = np.random.default_rng(seed)
    nz = fft_filter(rng.standard_normal(n), sr, lo if lo is not None else hi * 0.7, hi * 1.9, order=2)
    nz = normalize_peak(nz) * np.exp(-t / decay) * np.clip(t / 0.001, 0.0, 1.0)
    tail = int(min(n, 0.01 * sr))
    nz[-tail:] *= np.linspace(1.0, 0.0, tail) ** 2
    return nz


def inst_shaker(sr: float = MUSIC_SR, dur: float = 0.075, decay: float = 0.022, seed: int = 4, lo: float = 3600.0, hi: float = 8500.0):
    return inst_hat(sr, dur, hi=hi, decay=decay, seed=seed, lo=lo)


def inst_crash(sr: float = MUSIC_SR, dur: float = 1.1, decay: float = 0.32, seed: int = 5, lo: float = 2800.0, hi: float = 9000.0):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    rng = np.random.default_rng(seed)
    nz = fft_filter(rng.standard_normal(n), sr, lo, hi, order=2)
    nz = normalize_peak(nz) * np.exp(-t / decay) * np.clip(t / 0.003, 0.0, 1.0)
    tail = int(min(n, 0.05 * sr))
    nz[-tail:] *= np.linspace(1.0, 0.0, tail) ** 2
    return nz


def inst_tom(sr: float = MUSIC_SR, f0: float = 150.0, f1: float = 82.0, dur: float = 0.26, decay: float = 0.09, seed: int = 6):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    f = f1 + (f0 - f1) * np.exp(-t / 0.05)
    ph = phase_of(f, sr)
    sig = np.sin(ph) * np.exp(-t / decay) * np.clip(t / 0.002, 0.0, 1.0)
    rng = np.random.default_rng(seed)
    click = normalize_peak(fft_filter(rng.standard_normal(n), sr, 600, 2400, order=2)) * np.exp(-t / 0.012)
    sig += 0.2 * click
    tail = int(min(n, 0.015 * sr))
    sig[-tail:] *= np.linspace(1.0, 0.0, tail) ** 2
    return sig


def wind_bed(n: int, sr: float, seed: int, freqs=(420.0, 760.0, 1220.0), q: float = 2.2, cycles=(2, 3, 5), gain_shape=None):
    """Seamless looping wind: periodic band noise with periodic gusts (FFT = circular)."""
    rng = np.random.default_rng(seed)
    t = np.arange(n, dtype=np.float64) / sr
    length = n / sr
    out = np.zeros(n)
    for i, fc in enumerate(freqs):
        layer = fft_filter(rng.standard_normal(n), sr, fc / q, fc * q, order=2)
        layer /= np.std(layer) + 1e-9
        cyc = cycles[i % len(cycles)]
        lfo = 0.55 + 0.45 * np.sin(2 * np.pi * cyc * t / max(length, 1e-6) + rng.uniform(0.0, 2 * np.pi))
        gust = fft_filter(rng.standard_normal(n), sr, None, 0.4, order=2)
        gust /= np.std(gust) + 1e-9
        gust = np.clip(0.8 + 0.35 * gust, 0.25, 1.7)
        out += (0.75 + 0.18 * i) * layer * lfo * gust
    if gain_shape is not None:
        out *= gain_shape
    return out


# ---------------------------------------------------------------------------
# Song helper: named buses, wrap-around add for seamless loops, circular echo
# ---------------------------------------------------------------------------
class Song:
    def __init__(self, spb: float, beats: int, sr: int = MUSIC_SR, loop: bool = True):
        self.spb = spb
        self.beats = beats
        self.sr = sr
        self.loop = loop
        self.dur = beats * spb
        self.n = int(round(self.dur * sr))
        self.buses: dict[str, np.ndarray] = {}

    def bus(self, name: str) -> np.ndarray:
        if name not in self.buses:
            self.buses[name] = np.zeros(self.n, dtype=np.float64)
        return self.buses[name]

    def add(self, bus: str, sig, beat: float, gain: float = 1.0, sec: float | None = None):
        buf = self.bus(bus)
        at = self.spb * beat if sec is None else sec
        start = int(round(at * self.sr))
        if self.loop:
            start %= self.n
            first = min(len(sig), self.n - start)
            buf[start : start + first] += gain * sig[:first]
            rem = len(sig) - first
            pos = 0
            while rem > 0:
                chunk = min(rem, self.n)
                buf[pos : pos + chunk] += gain * sig[first + pos - pos : first + pos + chunk - pos]
                pos += chunk
                rem -= chunk
        else:
            if start >= self.n:
                return
            end = min(self.n, start + len(sig))
            if end > start:
                buf[start:end] += gain * sig[: end - start]

    def echo(self, src, delay_beats: float, gain: float = 0.28, taps: int = 3):
        d = int(round(self.spb * delay_beats * self.sr))
        out = src.copy()
        if d <= 0:
            return out
        for k in range(1, taps + 1):
            g = gain**k
            shift = k * d
            if self.loop:
                out += g * np.roll(src, shift % self.n)
            else:
                if shift < self.n:
                    out[shift:] += g * src[: self.n - shift]
        return out


def finish_music(x, sr: int, peak_db: float = -1.5, drive: float = 0.0, fade_ms: float = 5.0, loop: bool = False):
    x = np.asarray(x, dtype=np.float64)
    x = normalize_peak(x)
    if drive > 0:
        x = np.tanh(x * drive) / math.tanh(drive)
    fade = max(1, int(round(fade_ms * 1e-3 * sr)))
    if loop:
        ramp = np.sin(np.linspace(0.0, np.pi / 2.0, fade)) ** 2
        x[:fade] *= ramp
        x[-fade:] *= ramp[::-1]
    else:
        fi = int(round(0.004 * sr))
        r = np.sin(np.linspace(0.0, np.pi / 2.0, fi)) ** 2
        x[:fi] *= r
        # long-ish tail fade for jingles (the final chord has already decayed)
    x *= db_to_lin(peak_db) / max(float(np.max(np.abs(x))), 1e-12)
    return x


# ===========================================================================
# MUSIC
# ===========================================================================
def build_explore() -> np.ndarray:
    """~40 s seamless loop, 96 BPM, 16 bars: playful-but-cold aurora night journey in A minor."""
    spb = 60.0 / 96.0
    s = Song(spb, 64, loop=True)
    prog = ["Am", "F", "C", "G", "Am", "F", "C", "G", "Am", "F", "C", "G", "Dm", "Am", "F", "G"]
    chords = {
        "Am": dict(root="A2", fifth="E2", oct="A3", pad=["A3", "C4", "E4"], bells=["A4", "C5", "E5", "A5", "C6"]),
        "F": dict(root="F2", fifth="C3", oct="F3", pad=["A3", "C4", "F4"], bells=["F4", "A4", "C5", "F5", "A5"]),
        "C": dict(root="C3", fifth="G2", oct="C4", pad=["G3", "C4", "E4"], bells=["G4", "C5", "E5", "G5", "C6"]),
        "G": dict(root="G2", fifth="D3", oct="G3", pad=["G3", "B3", "D4"], bells=["G4", "B4", "D5", "G5", "B5"]),
        "Dm": dict(root="D3", fifth="A2", oct="D4", pad=["A3", "D4", "F4"], bells=["A4", "D5", "F5", "A5", "D6"]),
    }

    # --- melody (A minor pentatonic: A C D E G) : (beat in bar, dur beats, note)
    mel = {
        0: [(2.0, 1.0, "E5"), (3.0, 0.5, "G5"), (3.5, 0.5, "A5")],
        1: [(0.0, 1.0, "C6"), (1.0, 0.5, "A5"), (1.5, 0.5, "G5"), (2.0, 1.0, "A5"), (3.0, 0.5, "G5"), (3.5, 0.5, "E5")],
        2: [(0.0, 0.5, "G5"), (0.5, 0.5, "A5"), (1.0, 0.5, "C6"), (1.5, 1.0, "D6"), (2.5, 0.5, "C6"), (3.0, 0.5, "A5"), (3.5, 0.5, "G5")],
        3: [(0.0, 1.0, "D6"), (1.0, 0.5, "E6"), (1.5, 0.5, "D6"), (2.0, 0.5, "A5"), (2.5, 0.5, "G5"), (3.0, 0.5, "A5"), (3.5, 0.5, "G5")],
        4: [(0.0, 0.75, "A5"), (0.75, 0.25, "C6"), (1.0, 0.5, "E6"), (1.5, 0.5, "D6"), (2.0, 0.5, "C6"), (2.5, 0.5, "A5"), (3.0, 0.5, "C6"), (3.5, 0.5, "D6")],
        5: [(0.0, 1.0, "C6"), (1.0, 0.5, "A5"), (1.5, 0.5, "G5"), (2.0, 0.5, "A5"), (2.5, 0.5, "C6"), (3.0, 1.0, "A5")],
        6: [(0.0, 0.5, "G5"), (0.5, 0.5, "A5"), (1.0, 1.0, "C6"), (2.0, 0.5, "E6"), (2.5, 0.5, "D6"), (3.0, 0.5, "C6"), (3.5, 0.5, "D6")],
        7: [(0.0, 1.0, "D6"), (1.0, 0.5, "E6"), (1.5, 0.5, "D6"), (2.0, 0.5, "A5"), (2.5, 0.5, "G5"), (3.0, 1.0, "G5")],
        8: [(0.0, 0.5, "A5"), (0.5, 0.5, "C6"), (1.0, 0.5, "E6"), (1.5, 1.25, "D6"), (2.75, 0.25, "C6"), (3.0, 0.5, "D6"), (3.5, 0.5, "E6")],
        9: [(0.0, 0.75, "C6"), (0.75, 0.25, "A5"), (1.0, 0.5, "G5"), (1.5, 0.5, "A5"), (2.0, 0.5, "C6"), (2.5, 0.5, "D6"), (3.0, 0.5, "C6"), (3.5, 0.5, "A5")],
        10: [(0.0, 0.5, "G5"), (0.5, 0.5, "E5"), (1.0, 0.5, "G5"), (1.5, 0.5, "A5"), (2.0, 0.5, "C6"), (2.5, 0.5, "D6"), (3.0, 0.5, "E6"), (3.5, 0.5, "D6")],
        11: [(0.0, 1.0, "D6"), (1.0, 0.5, "G5"), (1.5, 0.5, "A5"), (2.0, 1.0, "C6"), (3.0, 0.5, "A5"), (3.5, 0.5, "G5")],
        12: [(0.0, 0.5, "D6"), (0.5, 0.5, "C6"), (1.0, 0.5, "A5"), (1.5, 0.5, "C6"), (2.0, 0.5, "D6"), (2.5, 0.5, "E6"), (3.0, 0.5, "D6"), (3.5, 0.5, "A5")],
        13: [(0.0, 0.5, "C6"), (0.5, 0.5, "A5"), (1.0, 1.0, "E6"), (2.0, 0.5, "D6"), (2.5, 0.5, "C6"), (3.0, 0.5, "A5"), (3.5, 0.5, "G5")],
        14: [(0.0, 0.5, "A5"), (0.5, 0.5, "C6"), (1.0, 0.5, "A5"), (1.5, 0.5, "G5"), (2.0, 0.5, "A5"), (2.5, 0.5, "C6"), (3.0, 1.0, "D6")],
        15: [(0.0, 0.5, "E6"), (0.5, 0.5, "D6"), (1.0, 0.5, "C6"), (1.5, 0.5, "A5"), (2.0, 1.5, "G5")],
    }

    for bar, chord in enumerate(prog):
        ch = chords[chord]
        b0 = bar * 4
        section_b = bar >= 8
        gain_lead = 1.0 if section_b else (0.82 if bar < 2 else 0.9)

        # melody: pulse lead + soft triangle sub-octave
        for beat, dur, name in mel.get(bar, []):
            f = mhz(name)
            ds = dur * spb * (0.86 if dur <= 0.5 else 0.92)
            vib = 0.0045 if dur >= 0.75 else 0.0
            s.add("lead", inst_pulse(f, ds, duty=0.25, d=0.11, s=0.62, vib=vib, r=0.045), b0 + beat, gain_lead)
            s.add("lead", inst_tri(f / 2.0, ds, d=0.14, s=0.6, vib=vib * 0.6, r=0.045), b0 + beat, 0.55 * gain_lead)

        # bass
        bass_pat = [(0.0, 0.45, "root"), (0.5, 0.45, "root"), (1.5, 0.45, "oct"), (2.0, 0.45, "root"), (3.0, 0.45, "fifth"), (3.5, 0.42, "oct")]
        for beat, dur, which in bass_pat:
            f = mhz(ch[which])
            if which == "oct" and chord in ("C", "Dm"):
                f = f / 2.0  # keep C3/D3 as the low octave bounce rather than jumping too high
            s.add("bass", inst_bass(f, dur * spb * 0.95, d=0.16, s=0.6, pulse_mix=0.22), b0 + beat, 1.0 if beat in (0.0, 2.0) else 0.84)

        # arp bells (16th grid, FM plucks)
        bells = [mhz(n) for n in ch["bells"]]
        if bar < 2:
            gate = [0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1]
            seq = [0, 1, 2, 3, 2, 1, 0, 2, 1, 2, 3, 4, 3, 2, 1, 2]
            ag = 0.8
        elif section_b:
            gate = [1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1]
            seq = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 4, 3, 2, 1, 2]
            ag = 1.0
        else:
            gate = [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0]
            seq = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 4, 3, 2, 1, 2]
            ag = 0.9
        for i in range(16):
            if not gate[i]:
                continue
            f = bells[seq[i] % len(bells)]
            accent = 1.0 if i % 4 == 0 else (0.82 if i % 2 == 0 else 0.68)
            sig = inst_bell(f, 0.36, ratio=3.0, index=0.95, idx_decay=0.035, amp_decay=0.15)
            s.add("arp", sig, b0 + i * 0.25, ag * accent * (1.0 if seq[i] != 4 else 0.7))

        # drums: soft kick, snare-ish rim, shaker
        s.add("drums", inst_kick(f0=140, f1=48, decay=0.07, click=0.12, seed=100 + bar), b0 + 0.0, 1.0)
        s.add("drums", inst_kick(f0=130, f1=46, decay=0.06, click=0.08, seed=200 + bar), b0 + 2.0, 0.88)
        if bar >= 4:
            s.add("drums", inst_kick(f0=120, f1=50, decay=0.045, click=0.0, seed=300 + bar), b0 + 2.75, 0.55)
        for beat in (1.0, 3.0):
            s.add("drums", inst_snare(dur=0.15, lo=1100, hi=3000, decay=0.045, tone=200, seed=400 + bar, bright=0.9), b0 + beat, 0.62)
        for i in range(8):
            beat = i * 0.5
            accent = 0.55 if i % 2 == 0 else 1.0
            if bar < 2 and i % 2 == 0:
                continue
            s.add("drums", inst_shaker(seed=500 + bar * 8 + i, decay=0.02 if i % 2 else 0.014), b0 + beat, accent * 0.5)
            if section_b and i < 7:
                s.add("drums", inst_shaker(seed=700 + bar * 8 + i, decay=0.012), b0 + beat + 0.25, 0.22)

        # soft pad (warmth), grows in section B
        pad_notes = [mhz(n) for n in ch["pad"]]
        pad_sig = fft_filter(inst_pad(pad_notes, 4.15 * spb, a=0.5, r=0.8, detune=0.004), s.sr, None, 1900, order=2)
        s.add("pad", pad_sig, b0, 0.0 if bar < 2 else (1.0 if section_b else 0.72))

    # aurora chimes in the wind
    for beat, name, g in [(12.0, "E6", 0.55), (30.0, "A6", 0.5), (45.5, "C7", 0.45), (54.0, "G6", 0.5), (60.25, "E6", 0.5)]:
        s.add("chime", inst_bell(mhz(name), 0.9, ratio=2.0, index=0.55, idx_decay=0.08, amp_decay=0.32), beat, g)

    # wind bed (seamless, periodic gusts)
    wind = wind_bed(s.n, s.sr, seed=9601, freqs=(380.0, 700.0, 1150.0), q=2.3, cycles=(2, 3, 5))
    wind = normalize_peak(wind)

    n = s.n
    lead = normalize_peak(s.echo(s.bus("lead"), 0.75, gain=0.22, taps=3))
    arp = normalize_peak(s.echo(s.bus("arp"), 0.75, gain=0.27, taps=3))
    bass = normalize_peak(s.bus("bass"))
    drums = normalize_peak(s.bus("drums"))
    pad = normalize_peak(s.bus("pad"))
    chime = normalize_peak(s.echo(s.bus("chime"), 0.75, gain=0.35, taps=3))

    mix = 0.56 * lead + 0.33 * arp + 0.36 * bass + 0.38 * drums + 0.16 * pad + 0.08 * wind + 0.065 * chime
    return finish_music(mix, s.sr, peak_db=-1.5, drive=1.1, fade_ms=5.0, loop=True)


def build_igloo() -> np.ndarray:
    """24 s seamless loop, 80 BPM, 8 bars: warm cosy igloo in F mixolydian, music-box bells."""
    spb = 60.0 / 80.0
    s = Song(spb, 32, loop=True)
    prog = ["F", "Dm", "Bb", "C", "F", "Dm", "Eb", "C"]
    chords = {
        "F": dict(root="F3", fifth="C3", oct="F4", pad=["F3", "A3", "C4", "E4"], keys=["A3", "C4", "F4"]),
        "Dm": dict(root="D3", fifth="A2", oct="D4", pad=["D3", "F3", "A3", "C4"], keys=["A3", "D4", "F4"]),
        "Bb": dict(root="Bb2", fifth="F3", oct="Bb3", pad=["Bb2", "D3", "F3", "A3"], keys=["Bb3", "D4", "F4"]),
        "C": dict(root="C3", fifth="G3", oct="C4", pad=["C3", "E3", "G3", "B3"], keys=["G3", "C4", "E4"]),
        "Eb": dict(root="Eb3", fifth="Bb2", oct="Eb4", pad=["Eb3", "G3", "Bb3", "D4"], keys=["Bb3", "Eb4", "G4"]),
    }
    mel = {
        0: [(0.0, 1.0, "A5"), (1.0, 0.5, "C6"), (1.5, 0.5, "A5"), (2.0, 1.0, "F5"), (3.0, 0.5, "G5"), (3.5, 0.5, "A5")],
        1: [(0.0, 1.0, "D6"), (1.0, 0.5, "C6"), (1.5, 0.5, "A5"), (2.0, 1.5, "F5"), (3.5, 0.5, "A5")],
        2: [(0.0, 1.0, "Bb5"), (1.0, 0.5, "D6"), (1.5, 0.5, "C6"), (2.0, 1.0, "Bb5"), (3.0, 0.5, "A5"), (3.5, 0.5, "G5")],
        3: [(0.0, 1.0, "G5"), (1.0, 0.5, "A5"), (1.5, 0.5, "G5"), (2.0, 0.5, "E5"), (2.5, 0.5, "G5"), (3.0, 1.0, "C6")],
        4: [(0.0, 1.0, "A5"), (1.0, 0.5, "C6"), (1.5, 0.5, "D6"), (2.0, 1.0, "C6"), (3.0, 0.5, "A5"), (3.5, 0.5, "G5")],
        5: [(0.0, 1.0, "F5"), (1.0, 0.5, "A5"), (1.5, 0.5, "C6"), (2.0, 1.5, "D6"), (3.5, 0.5, "C6")],
        6: [(0.0, 1.0, "Eb6"), (1.0, 0.5, "D6"), (1.5, 0.5, "Bb5"), (2.0, 1.0, "G5"), (3.0, 0.5, "Bb5"), (3.5, 0.5, "D6")],
        7: [(0.0, 1.0, "C6"), (1.0, 0.5, "A5"), (1.5, 0.5, "G5"), (2.0, 1.0, "E5"), (3.0, 0.5, "G5"), (3.5, 0.5, "C6")],
    }
    sparkle = {
        4: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
        5: [0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0],
        6: [0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0],
        7: [0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    }

    for bar, chord in enumerate(prog):
        ch = chords[chord]
        b0 = bar * 4

        # music-box melody (FM bell) + soft octave-below triangle
        for beat, dur, name in mel[bar]:
            f = mhz(name)
            ds = max(0.16, dur * spb * 0.95)
            s.add("bells", inst_bell(f, min(1.6, ds + 0.55), ratio=3.0, index=1.05, idx_decay=0.05, amp_decay=0.34), b0 + beat, 1.0)
            s.add("bells", inst_bell(f * 2.0, 0.35, ratio=2.0, index=0.45, idx_decay=0.03, amp_decay=0.1), b0 + beat, 0.16)
            s.add("bells", inst_tri(f / 2.0, ds, a=0.01, d=0.2, s=0.5, r=0.08), b0 + beat, 0.3)

        # warm triangle bass with gentle octave layer
        bass_pat = [(0.0, 1.4, "root"), (1.5, 0.85, "oct"), (2.5, 0.8, "root"), (3.5, 0.45, "fifth")]
        for beat, dur, which in bass_pat:
            f = mhz(ch[which])
            s.add("bass", inst_bass(f, dur * spb * 0.98, d=0.22, s=0.62, pulse_mix=0.08, a=0.012), b0 + beat, 1.0 if beat in (0.0, 2.5) else 0.8)
            if which in ("root", "oct"):
                s.add("bass", inst_tri(f * 2.0, dur * spb * 0.9, a=0.02, d=0.25, s=0.5, r=0.12), b0 + beat, 0.2)

        # cosy "rhodes" chord stabs on the off-beats
        for beat in (1.5, 3.5):
            for name in ch["keys"]:
                f = mhz(name)
                sig = inst_tri(f, 0.85 * spb, a=0.025, d=0.35, s=0.25, r=0.2)
                tine = inst_bell(f, 0.55 * spb, ratio=1.0, index=0.5, idx_decay=0.08, amp_decay=0.22)
                sig[: len(tine)] += 0.45 * tine
                s.add("keys", sig, b0 + beat, 0.85 if beat == 1.5 else 0.7)

        # sparkle arps (very soft, bars 4-7)
        if bar in sparkle:
            tones = [mhz(n) * 2.0 for n in ch["keys"]]
            for i, g in enumerate(sparkle[bar]):
                if g:
                    f = tones[(i // 3) % len(tones)]
                    s.add("sparkle", inst_bell(f, 0.5, ratio=2.0, index=0.5, idx_decay=0.03, amp_decay=0.16), b0 + i * 0.25, 0.9 if i % 4 == 0 else 0.6)

        # pad: lush sustained chord for the whole bar
        pad_sig = fft_filter(inst_pad([mhz(n) for n in ch["pad"]], 4.25 * spb, a=0.55, r=0.9, detune=0.0045), s.sr, None, 1700, order=2)
        s.add("pad", pad_sig, b0, 1.0)

        # soft heartbeat kick + brush + shaker
        s.add("drums", inst_kick(f0=110, f1=46, decay=0.085, click=0.0, seed=1100 + bar, dur=0.26), b0 + 0.0, 0.95)
        s.add("drums", inst_kick(f0=100, f1=44, decay=0.075, click=0.0, seed=1200 + bar, dur=0.24), b0 + 2.5, 0.72)
        for beat in (1.0, 3.0):
            s.add("drums", inst_snare(dur=0.2, lo=900, hi=2600, decay=0.07, tone=170, seed=1300 + bar, bright=0.7), b0 + beat, 0.42)
        for i in range(8):
            accent = 0.42 if i % 2 == 0 else 0.8
            s.add("drums", inst_shaker(seed=1400 + bar * 8 + i, decay=0.024 if i % 2 else 0.016, lo=3200, hi=7800), b0 + i * 0.5, accent * 0.42)

        # fireplace crackle: a few tiny seeded pops per bar
        rng = np.random.default_rng(8000 + bar)
        for _ in range(5):
            bt = float(rng.uniform(0.0, 3.9))
            pop = fft_filter(rng.standard_normal(int(0.03 * s.sr)), s.sr, 700, 3200, order=2)
            pop = normalize_peak(pop) * np.exp(-np.arange(len(pop)) / (0.004 * s.sr))
            s.add("crackle", pop, b0 + bt, float(rng.uniform(0.4, 1.0)))

    # gentle warm air bed
    air = wind_bed(s.n, s.sr, seed=8024, freqs=(300.0, 520.0, 820.0), q=2.2, cycles=(1, 2, 2))
    air = normalize_peak(air)

    lead = normalize_peak(s.echo(s.bus("bells"), 0.75, gain=0.2, taps=3))
    sparkle = normalize_peak(s.echo(s.bus("sparkle"), 0.75, gain=0.35, taps=3))
    bass = normalize_peak(s.bus("bass"))
    keys = normalize_peak(s.echo(s.bus("keys"), 0.5, gain=0.15, taps=2))
    pad = normalize_peak(s.bus("pad"))
    drums = normalize_peak(s.bus("drums"))
    crackle = normalize_peak(s.bus("crackle"))

    mix = (
        0.56 * lead
        + 0.18 * sparkle
        + 0.34 * bass
        + 0.27 * keys
        + 0.24 * pad
        + 0.28 * drums
        + 0.06 * air
        + 0.04 * crackle
    )
    return finish_music(mix, s.sr, peak_db=-2.0, drive=1.0, fade_ms=5.0, loop=True)


def build_boss() -> np.ndarray:
    """32 s seamless loop, 120 BPM, 16 bars: tense D-minor boss with 16th arps, driving bass, lead."""
    spb = 60.0 / 120.0
    s = Song(spb, 64, loop=True)
    prog = ["Dm", "Dm", "Bb", "A", "Dm", "Dm", "Gm", "A", "Dm", "C", "Bb", "A", "Dm", "Bb", "Gm", "A"]
    chords = {
        "Dm": dict(root="D3", tones=["D4", "F4", "A4", "D5", "F5"], pad=["D3", "A3", "D4", "F4"], lead_sub="D3"),
        "Bb": dict(root="Bb2", tones=["Bb3", "D4", "F4", "Bb4", "D5"], pad=["Bb2", "F3", "Bb3", "D4"], lead_sub="Bb2"),
        "Gm": dict(root="G2", tones=["G3", "Bb3", "D4", "G4", "Bb4"], pad=["G2", "D3", "G3", "Bb3"], lead_sub="G2"),
        "A": dict(root="A2", tones=["A3", "C#4", "E4", "A4", "C#5"], pad=["A2", "E3", "A3", "C#4"], lead_sub="A2"),
        "C": dict(root="C3", tones=["C4", "E4", "G4", "C5", "E5"], pad=["C3", "G3", "C4", "E4"], lead_sub="C3"),
    }
    mel = {
        0: [(0.0, 1.5, "D5"), (1.5, 0.5, "F5"), (2.0, 1.0, "A5"), (3.0, 0.5, "G5"), (3.5, 0.5, "F5")],
        1: [(0.0, 1.0, "E5"), (1.0, 0.5, "F5"), (1.5, 1.0, "D5"), (2.5, 0.5, "A4"), (3.0, 1.0, "D5")],
        2: [(0.0, 1.5, "F5"), (1.5, 0.5, "G5"), (2.0, 1.0, "Bb5"), (3.0, 0.5, "A5"), (3.5, 0.5, "G5")],
        3: [(0.0, 1.5, "A5"), (1.5, 0.5, "G5"), (2.0, 0.5, "F5"), (2.5, 0.5, "E5"), (3.0, 1.0, "C#5")],
        4: [(0.0, 1.5, "D5"), (1.5, 0.5, "F5"), (2.0, 1.0, "A5"), (3.0, 0.5, "C6"), (3.5, 0.5, "A5")],
        5: [(0.0, 1.5, "Bb5"), (1.5, 0.5, "A5"), (2.0, 1.0, "F5"), (3.0, 0.5, "E5"), (3.5, 0.5, "D5")],
        6: [(0.0, 1.0, "G5"), (1.0, 0.5, "A5"), (1.5, 0.5, "Bb5"), (2.0, 1.0, "D6"), (3.0, 0.5, "C6"), (3.5, 0.5, "Bb5")],
        7: [(0.0, 1.0, "A5"), (1.0, 0.5, "G5"), (1.5, 0.5, "F5"), (2.0, 0.5, "E5"), (2.5, 0.5, "D5"), (3.0, 1.0, "C#5")],
        8: [(0.0, 0.5, "D5"), (0.5, 0.5, "F5"), (1.0, 0.5, "A5"), (1.5, 0.5, "D6"), (2.0, 1.0, "C6"), (3.0, 0.5, "A5"), (3.5, 0.5, "G5")],
        9: [(0.0, 1.0, "G5"), (1.0, 0.5, "E5"), (1.5, 0.5, "G5"), (2.0, 1.0, "C6"), (3.0, 0.5, "Bb5"), (3.5, 0.5, "A5")],
        10: [(0.0, 1.5, "Bb5"), (1.5, 0.5, "A5"), (2.0, 1.0, "F5"), (3.0, 0.5, "G5"), (3.5, 0.5, "A5")],
        11: [(0.0, 1.0, "E5"), (1.0, 0.5, "A5"), (1.5, 0.5, "G5"), (2.0, 0.5, "F5"), (2.5, 0.5, "E5"), (3.0, 1.0, "C#5")],
        12: [(0.0, 1.0, "D5"), (1.0, 0.5, "F5"), (1.5, 0.5, "A5"), (2.0, 1.0, "D6"), (3.0, 0.5, "E6"), (3.5, 0.5, "D6")],
        13: [(0.0, 1.5, "Bb5"), (1.5, 0.5, "A5"), (2.0, 0.5, "G5"), (2.5, 0.5, "F5"), (3.0, 1.0, "D5")],
        14: [(0.0, 0.5, "G5"), (0.5, 0.5, "A5"), (1.0, 0.5, "Bb5"), (1.5, 0.5, "C6"), (2.0, 1.0, "D6"), (3.0, 0.5, "C6"), (3.5, 0.5, "Bb5")],
        15: [(0.0, 1.0, "A5"), (1.0, 0.5, "C#6"), (1.5, 0.5, "A5"), (2.0, 0.5, "G5"), (2.5, 0.5, "F5"), (3.0, 0.5, "E5"), (3.5, 0.5, "C#5")],
    }
    arp_seq = [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 3]
    bass_steps = [0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 12, 0, 0, 7, 12]

    for bar, chord in enumerate(prog):
        ch = chords[chord]
        b0 = bar * 4
        second_half = bar >= 8

        # lead: pulse with vibrato + soft triangle sub-octave
        for beat, dur, name in mel[bar]:
            f = mhz(name)
            ds = dur * spb * 0.9
            vib = 0.005 if dur >= 0.5 else 0.0
            g = 1.0 if second_half else 0.9
            s.add("lead", inst_pulse(f, ds, duty=0.25, a=0.005, d=0.1, s=0.66, vib=vib, r=0.045), b0 + beat, g)
            s.add("lead", inst_tri(f / 2.0, ds, d=0.12, s=0.6, r=0.045), b0 + beat, 0.42 * g)

        # driving 16th bass
        root = mhz(ch["root"])
        for step, semi in enumerate(bass_steps):
            f = root * 2.0 ** (semi / 12.0)
            accent = 1.0 if step % 4 == 0 else (0.86 if semi else 0.78)
            s.add("bass", inst_bass(f, 0.108, d=0.07, s=0.55, pulse_mix=0.32, a=0.003), b0 + step * 0.25, accent)

        # 16th arpeggio (thin pulse) + high shimmer octave in second half
        tones = [mhz(n) for n in ch["tones"]]
        for step, ti in enumerate(arp_seq):
            f = tones[ti]
            accent = 1.0 if step % 4 == 0 else 0.8
            s.add("arp", inst_pulse(f, 0.108, duty=0.125, a=0.002, d=0.045, s=0.4, r=0.02), b0 + step * 0.25, accent)
            if second_half and step % 2 == 0:
                s.add("arp", inst_pulse(f * 2.0, 0.085, duty=0.25, a=0.002, d=0.035, s=0.3, r=0.02), b0 + step * 0.25, 0.35)

        # dark pad (grows in the second half)
        pad_sig = fft_filter(inst_pad([mhz(n) for n in ch["pad"]], 4.1 * spb, a=0.12, r=0.25, detune=0.006, wave_type="saw"), s.sr, None, 1500, order=2)
        s.add("pad", pad_sig, b0, 1.0 if second_half else 0.72)

        # restrained noise percussion
        s.add("drums", inst_kick(f0=160, f1=46, decay=0.075, click=0.25, seed=2100 + bar), b0 + 0.0, 1.0)
        s.add("drums", inst_kick(f0=150, f1=45, decay=0.065, click=0.18, seed=2200 + bar), b0 + 2.0, 0.95)
        s.add("drums", inst_kick(f0=130, f1=48, decay=0.045, click=0.1, seed=2300 + bar), b0 + (1.5 if bar % 2 == 0 else 2.75), 0.62)
        for beat in (1.0, 3.0):
            s.add("drums", inst_snare(dur=0.17, lo=900, hi=3600, decay=0.055, tone=180, seed=2400 + bar), b0 + beat, 0.9)
        if second_half:
            s.add("drums", inst_snare(dur=0.1, lo=1200, hi=4000, decay=0.03, tone=200, seed=2500 + bar, bright=0.8), b0 + 3.75, 0.42)
        for i in range(8):
            accent = 0.5 if i % 2 == 0 else 0.95
            s.add("drums", inst_hat(seed=2600 + bar * 8 + i, decay=0.022 if i % 2 else 0.014, hi=5200), b0 + i * 0.5, accent * 0.62)
            if second_half:
                s.add("drums", inst_hat(seed=2800 + bar * 8 + i, decay=0.011, hi=6000), b0 + i * 0.5 + 0.25, 0.26)
        if bar % 4 == 3:
            s.add("drums", inst_tom(f0=150, f1=80, decay=0.085, seed=2900 + bar), b0 + 3.5, 0.85)
            s.add("drums", inst_tom(f0=120, f1=66, decay=0.08, seed=2950 + bar), b0 + 3.75, 0.7)

        # crashes and risers wrap circularly into the next loop/section
        if bar in (0, 8):
            s.add("fx", inst_crash(dur=1.0, decay=0.28, seed=3100 + bar), b0 + 0.0, 0.8)
        if bar in (7, 15):
            n_riser = int(round(2.0 * spb * s.sr))
            riser = swept_noise(2.0 * spb, s.sr, 380.0, 900.0, 1500.0, 3600.0, rng=np.random.default_rng(3200 + bar), layers=4)
            riser = normalize_peak(riser[:n_riser]) * (np.linspace(0.0, 1.0, n_riser) ** 1.6)
            s.add("fx", riser, b0 + 2.0, 0.55)

    lead = normalize_peak(s.echo(s.bus("lead"), 0.75, gain=0.22, taps=3))
    arp = normalize_peak(s.echo(s.bus("arp"), 0.75, gain=0.24, taps=3))
    bass = normalize_peak(s.bus("bass"))
    pad = normalize_peak(s.bus("pad"))
    drums = normalize_peak(s.bus("drums"))
    fx = normalize_peak(s.echo(s.bus("fx"), 0.75, gain=0.2, taps=2))

    mix = 0.56 * lead + 0.32 * arp + 0.40 * bass + 0.40 * drums + 0.16 * pad + 0.12 * fx
    return finish_music(mix, s.sr, peak_db=-1.5, drive=1.15, fade_ms=5.0, loop=True)


def build_victory() -> np.ndarray:
    """4.0 s bright rising C-major fanfare jingle (120 BPM, 8 beats)."""
    spb = 0.5
    s = Song(spb, 8, loop=False)
    # chords: C (0-2), F (2-3), G (3-4), C (4-7)
    pad_plan = [
        (0.0, 2.0, ["C3", "G3", "C4", "E4"]),
        (2.0, 1.0, ["F2", "C3", "F3", "A3"]),
        (3.0, 1.0, ["G2", "D3", "G3", "B3"]),
        (4.0, 2.6, ["C3", "G3", "C4", "E4", "G4"]),
    ]
    for beat, dur, names in pad_plan:
        sig = fft_filter(inst_pad([mhz(n) for n in names], dur * spb + 0.12, a=0.02, r=0.18, detune=0.003), s.sr, None, 2200, order=2)
        s.add("pad", sig, beat, 1.0)

    bass_plan = [(0.0, "C4"), (0.5, "G3"), (1.0, "C4"), (1.5, "G3"), (2.0, "F3"), (2.5, "C4"), (3.0, "G3"), (3.5, "D4"), (4.0, "C4"), (4.75, "C4"), (5.25, "G3")]
    for beat, name in bass_plan:
        dur = 0.62 if beat >= 4.0 else 0.34
        s.add("bass", inst_bass(mhz(name), dur, d=0.14, s=0.6, pulse_mix=0.28), beat, 1.0 if beat in (0.0, 1.0, 2.0, 3.0, 4.0) else 0.8)

    melody = [
        (0.0, 0.25, "C5"), (0.25, 0.25, "E5"), (0.5, 0.25, "G5"), (0.75, 0.25, "C6"),
        (1.0, 0.5, "E6"), (1.5, 0.5, "G6"),
        (2.0, 0.25, "A5"), (2.25, 0.25, "C6"), (2.5, 0.5, "F6"),
        (3.0, 0.5, "D6"), (3.5, 0.5, "G6"),
        (4.0, 0.5, "G6"), (4.5, 0.5, "E6"), (5.0, 1.2, "C6"),
    ]
    for beat, dur, name in melody:
        f = mhz(name)
        ds = dur * spb * 0.92
        s.add("lead", inst_pulse(f, ds, duty=0.25, d=0.09, s=0.66, vib=0.004 if dur >= 0.5 else 0.0, r=0.04), beat, 1.0)
        s.add("lead", inst_tri(f / 2.0, ds, d=0.1, s=0.6, r=0.04), beat, 0.5)
        if dur >= 0.5:
            s.add("bells", inst_bell(f * 2.0, ds + 0.3, ratio=3.0, index=0.7, idx_decay=0.04, amp_decay=0.22), beat, 0.5)

    # harmony thirds under the last phrase
    for beat, dur, name in [(4.0, 0.5, "C6"), (4.5, 0.5, "G5"), (5.0, 1.2, "G5")]:
        s.add("lead", inst_pulse(mhz(name), dur * spb * 0.9, duty=0.125, d=0.08, s=0.6, r=0.04), beat, 0.45)

    # closing bell sparkle run
    for i, name in enumerate(["C6", "E6", "G6", "C7"]):
        s.add("bells", inst_bell(mhz(name), 0.7, ratio=2.0, index=0.6, idx_decay=0.05, amp_decay=0.25), 5.0 + i * 0.25, 0.75 - i * 0.08)
    s.add("bells", inst_bell(mhz("C7"), 0.8, ratio=2.0, index=0.5, idx_decay=0.06, amp_decay=0.3), 6.0, 0.5)

    # percussion
    s.add("drums", inst_kick(f0=150, f1=46, decay=0.08, click=0.2, seed=4100), 0.0, 1.0)
    s.add("drums", inst_kick(f0=150, f1=46, decay=0.07, click=0.2, seed=4101), 2.0, 0.9)
    s.add("drums", inst_kick(f0=160, f1=44, decay=0.1, click=0.25, seed=4102), 4.0, 1.0)
    for beat in (1.0, 3.0):
        s.add("drums", inst_snare(dur=0.16, decay=0.05, seed=4200 + int(beat)), beat, 0.75)
    for i in range(8):
        s.add("drums", inst_shaker(seed=4300 + i, decay=0.02 if i % 2 else 0.013), i * 0.5, 0.5 if i % 2 == 0 else 0.9)
    for i in range(4):
        s.add("drums", inst_snare(dur=0.09, decay=0.028, seed=4400 + i, bright=0.9), 3.5 + i * 0.125, 0.3 + i * 0.12)
    s.add("drums", inst_crash(dur=1.4, decay=0.35, seed=4500), 4.0, 0.85)

    lead = normalize_peak(s.echo(s.bus("lead"), 0.5, gain=0.2, taps=2))
    bells = normalize_peak(s.echo(s.bus("bells"), 0.5, gain=0.25, taps=2))
    bass = normalize_peak(s.bus("bass"))
    pad = normalize_peak(s.bus("pad"))
    drums = normalize_peak(s.bus("drums"))
    mix = 0.48 * lead + 0.24 * bells + 0.40 * bass + 0.20 * pad + 0.34 * drums
    x = finish_music(mix, s.sr, peak_db=-1.5, drive=1.05, loop=False)
    # fade the tail (last 0.45 s) so the jingle rings out gently
    n = len(x)
    fo = int(0.45 * s.sr)
    x[-fo:] *= np.sin(np.linspace(np.pi / 2, 0.0, fo)) ** 2
    x *= db_to_lin(-1.5) / max(float(np.max(np.abs(x))), 1e-12)
    return x


def build_wipe() -> np.ndarray:
    """4.0 s gentle descending sad-cute A-minor music-box jingle."""
    spb = 0.5
    s = Song(spb, 8, loop=False)
    pad_plan = [
        (0.0, 1.6, ["A2", "E3", "A3", "C4"]),
        (1.5, 1.6, ["F2", "C3", "F3", "A3"]),
        (3.0, 1.6, ["C3", "G3", "C4", "E4"]),
        (4.5, 2.6, ["A2", "E3", "A3", "C4"]),
    ]
    for beat, dur, names in pad_plan:
        sig = fft_filter(inst_pad([mhz(n) for n in names], dur * spb + 0.25, a=0.25, r=0.5, detune=0.004), s.sr, None, 1500, order=2)
        s.add("pad", sig, beat, 1.0)

    for beat, dur, name in [(0.0, 1.4, "A2"), (1.5, 1.4, "F2"), (3.0, 1.4, "C3"), (4.5, 2.4, "A2"), (5.5, 1.2, "E2")]:
        s.add("bass", inst_bass(mhz(name), dur * spb, d=0.3, s=0.5, pulse_mix=0.06, a=0.03), beat, 0.9)
        s.add("bass", inst_tri(mhz(name) * 2.0, dur * spb * 0.9, a=0.04, d=0.3, s=0.45, r=0.2), beat, 0.3)

    melody = [
        (0.0, 0.45, "A5"), (0.5, 0.45, "G5"), (1.0, 0.7, "E5"), (1.75, 0.25, "D5"),
        (2.0, 0.45, "C5"), (2.5, 0.45, "D5"), (3.0, 0.45, "E5"), (3.5, 0.45, "C5"),
        (4.0, 0.95, "A4"), (5.0, 0.45, "C5"), (5.5, 0.45, "B4"), (6.0, 0.9, "A4"),
    ]
    for i, (beat, dur, name) in enumerate(melody):
        f = mhz(name)
        ds = dur * spb * 0.95
        s.add("bells", inst_bell(f, ds + 0.45, ratio=3.0, index=0.85, idx_decay=0.05, amp_decay=0.32), beat, 0.95 - 0.022 * i)
        s.add("bells", inst_tri(f / 2.0, ds, a=0.015, d=0.22, s=0.5, r=0.1), beat, 0.32)

    # soft closing chord notes (bells)
    for beat, name, g in [(5.0, "E4", 0.55), (5.5, "C5", 0.5), (6.0, "E5", 0.4), (6.5, "C6", 0.28)]:
        s.add("bells", inst_bell(mhz(name), 0.9, ratio=2.0, index=0.55, idx_decay=0.05, amp_decay=0.3), beat, g)

    # tiny soft wind shimmer
    shim = fft_filter(wind_bed(s.n, s.sr, seed=5150, freqs=(600.0, 1100.0), q=2.0, cycles=(1, 2)), s.sr, None, 2600, order=2)
    shim = normalize_peak(shim) * hump(s.n, s.sr, peak=0.35, curve=1.5)

    bells = normalize_peak(s.echo(s.bus("bells"), 0.5, gain=0.24, taps=3))
    bass = normalize_peak(s.bus("bass"))
    pad = normalize_peak(s.bus("pad"))
    mix = 0.58 * bells + 0.36 * bass + 0.24 * pad + 0.05 * shim
    x = finish_music(mix, s.sr, peak_db=-1.5, drive=0.0, loop=False)
    n = len(x)
    fo = int(0.4 * s.sr)
    x[-fo:] *= np.sin(np.linspace(np.pi / 2, 0.0, fo)) ** 2
    x *= db_to_lin(-1.5) / max(float(np.max(np.abs(x))), 1e-12)
    return x


# ===========================================================================
# SFX
# ===========================================================================
def _tone(dur, f0, f1=None, wave="pulse", duty=0.25, a=0.003, d=0.06, s=0.5, r=0.03, vib=0.0, vib_rate=16.0, sr=SFX_SR):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    if f1 is None:
        f = np.full(n, float(f0))
    else:
        f = f0 * (f1 / f0) ** (t / max(dur, 1e-9))
    if vib:
        f = f * (1.0 + vib * np.sin(2 * np.pi * vib_rate * t))
    ph = phase_of(f, sr)
    return osc(wave, ph, sr, duty=duty, fmax=max(f0, f1 or f0) * 1.02) * adsr(n, sr, a, d, s, r)


def _noise(dur, lo, hi, a=0.002, d=0.05, s=0.0, r=0.02, seed=1, sr=SFX_SR):
    n = max(1, int(round(dur * sr)))
    rng = np.random.default_rng(seed)
    x = fft_filter(rng.standard_normal(n), sr, lo, hi, order=2)
    x = normalize_peak(x)
    return x * adsr(n, sr, a, d, s, r)


def _sweep_noise(dur, lo0, hi0, lo1, hi1, seed=1, sr=SFX_SR, layers=4, env=None, a=0.002):
    n = max(1, int(round(dur * sr)))
    rng = np.random.default_rng(seed)
    x = swept_noise(dur, sr, lo0, hi0, lo1, hi1, rng=rng, layers=layers)
    x = normalize_peak(x)
    if env is None:
        e = np.clip(np.arange(n) / (a * sr), 0.0, 1.0)
    else:
        # tolerate off-by-one length differences from int() vs round() in callers
        e = np.interp(np.linspace(0.0, 1.0, n), np.linspace(0.0, 1.0, len(env)), env)
    return x * e


def _fm(dur, freq, ratio=3.0, index=1.0, idx_decay=0.04, amp_decay=0.12, f_end=None, vib=0.0, vib_rate=0.0, a=0.0015, sr=SFX_SR):
    n = max(1, int(round(dur * sr)))
    t = np.arange(n, dtype=np.float64) / sr
    if f_end is None:
        f = np.full(n, float(freq))
    else:
        f = freq * (f_end / freq) ** (t / max(dur, 1e-9))
    if vib:
        f = f * (1.0 + vib * np.sin(2 * np.pi * vib_rate * t))
    ph = phase_of(f, sr)
    mod = index * np.exp(-t / max(idx_decay, 1e-4)) * np.sin(ratio * ph)
    sig = np.sin(ph + mod) * np.exp(-t / max(amp_decay, 1e-4)) * np.clip(t / max(a, 1e-6), 0.0, 1.0)
    tail = min(n, int(0.006 * sr))
    if tail > 1:
        sig[-tail:] *= np.linspace(1.0, 0.0, tail)
    return sig


def _ping(freq, dur=0.12, amp_decay=0.08, index=0.9, ratio=3.0, detune=1.006):
    """Small metallic/crystalline FM ping."""
    n = int(round(dur * SFX_SR))
    a = _fm(dur, freq, ratio=ratio, index=index, idx_decay=0.025, amp_decay=amp_decay)
    b = _fm(dur, freq * detune, ratio=ratio * 1.5, index=index * 0.6, idx_decay=0.018, amp_decay=amp_decay * 0.7)
    out = np.zeros(n)
    out[: min(n, len(a))] += a[: min(n, len(a))]
    out[: min(n, len(b))] += 0.55 * b[: min(n, len(b))]
    return out


def _buf(dur):
    return np.zeros(int(round(dur * SFX_SR)), dtype=np.float64)


def _add(buf, sig, t0, gain=1.0):
    place(buf, sig, t0, SFX_SR, gain)


def _finalize(x, peak_db=-2.0, fade_in_ms=2.0, fade_out_ms=10.0, dur=None):
    x = np.asarray(x, dtype=np.float64)
    if dur is not None:
        n = int(round(dur * SFX_SR))
        if len(x) < n:
            x = np.pad(x, (0, n - len(x)))
        else:
            x = x[:n]
    n = len(x)
    fi = min(int(round(fade_in_ms * 1e-3 * SFX_SR)), n // 4)
    fo = min(int(round(fade_out_ms * 1e-3 * SFX_SR)), n // 3)
    if fi > 0:
        x[:fi] *= np.sin(np.linspace(0.0, np.pi / 2.0, fi)) ** 2
    if fo > 0:
        x[-fo:] *= np.sin(np.linspace(np.pi / 2.0, 0.0, fo)) ** 2
    x = normalize_peak(x, db_to_lin(peak_db))
    return x


def make_sfx(name: str) -> np.ndarray:
    """Return one finished, peak-normalised SFX waveform (mono, SFX_SR)."""
    if name == "throw":  # airy snowball whoosh
        n = int(0.22 * SFX_SR)
        b = _sweep_noise(0.22, 520, 900, 1400, 3000, seed=11, env=hump(n, SFX_SR, 0.36, 1.8))
        t = np.arange(n) / SFX_SR
        f = 250.0 + 380.0 * (t / 0.22)
        tone = np.sin(phase_of(f, SFX_SR)) * hump(n, SFX_SR, 0.35, 2.0)
        return _finalize(0.85 * b + 0.25 * tone, -2.0, dur=0.22)

    if name == "snowball_hit":  # soft puff
        b = _buf(0.20)
        _add(b, _noise(0.16, None, 750, a=0.003, d=0.045, s=0.0, seed=21), 0.0, 1.0)
        _add(b, _tone(0.16, 155, 65, wave="sine", a=0.003, d=0.05, s=0.0, r=0.02), 0.0, 0.95)
        _add(b, _noise(0.05, 1500, 3800, a=0.001, d=0.012, s=0.0, seed=22), 0.0, 0.22)
        return _finalize(b, -2.5, dur=0.20)

    if name == "icicle_cast":  # sparkle "shing-ling"
        b = _buf(0.28)
        _add(b, _ping(2637.0, 0.2, 0.09, 1.1, 3.0), 0.0, 0.85)
        _add(b, _ping(3951.0, 0.18, 0.075, 0.9, 3.5), 0.055, 0.7)
        _add(b, _ping(3136.0, 0.15, 0.06, 0.7, 2.5), 0.115, 0.42)
        _add(b, _noise(0.09, 5200, 9500, a=0.002, d=0.03, s=0.0, seed=31), 0.0, 0.35)
        return _finalize(b, -2.0, dur=0.28)

    if name == "icicle_hit":  # glass tick
        b = _buf(0.18)
        _add(b, _tone(0.06, 2950, 2800, wave="triangle", a=0.0008, d=0.02, s=0.0, r=0.01), 0.0, 0.9)
        _add(b, _ping(4250.0, 0.12, 0.03, 1.0, 4.0), 0.0, 0.6)
        _add(b, _noise(0.03, 3000, 7500, a=0.0008, d=0.008, s=0.0, seed=41), 0.0, 0.7)
        _add(b, _tone(0.09, 2100, 2050, wave="sine", a=0.001, d=0.035, s=0.0, r=0.01), 0.0, 0.4)
        return _finalize(b, -2.0, dur=0.18)

    if name == "shard_cast":  # three rising icy blips + sizzle
        b = _buf(0.20)
        for i, f in enumerate([988.0, 1319.0, 1568.0]):
            _add(b, _tone(0.06, f, wave="pulse", duty=0.25, a=0.001, d=0.025, s=0.25, r=0.02), 0.0 + i * 0.045, 0.85)
        siz = _sweep_noise(0.18, 2400, 4200, 4200, 7200, seed=51, env=hump(int(0.18 * SFX_SR), SFX_SR, 0.3, 1.5))
        _add(b, siz, 0.01, 0.4)
        return _finalize(b, -2.0, dur=0.20)

    if name == "skillet_swing":  # metal whoosh
        n = int(0.26 * SFX_SR)
        env = hump(n, SFX_SR, 0.42, 1.6)
        w = _sweep_noise(0.26, 650, 1300, 2400, 4600, seed=61, env=env)
        ring = 0.35 * _ping(1870.0, 0.26, 0.075, 0.7, 2.7) + 0.25 * _ping(2740.0, 0.26, 0.06, 0.5, 3.1)
        ring = ring[:n] * env[: min(n, len(ring))]
        return _finalize(0.9 * w + ring, -2.0, dur=0.26)

    if name == "skillet_hit":  # bonk / clang
        b = _buf(0.30)
        for f, dec, g in [(523.0, 0.11, 0.9), (811.0, 0.075, 0.8), (1189.0, 0.05, 0.6), (1637.0, 0.035, 0.45), (2270.0, 0.022, 0.3)]:
            _add(b, _tone(0.24, f, wave="sine", a=0.001, d=dec, s=0.0, r=0.02), 0.0, g)
        _add(b, _tone(0.16, 128, 68, wave="sine", a=0.001, d=0.055, s=0.0, r=0.02), 0.0, 1.1)
        _add(b, _noise(0.025, 1500, 6000, a=0.0005, d=0.006, s=0.0, seed=71), 0.0, 0.8)
        return _finalize(b, -1.8, dur=0.30)

    if name == "fish_throw":  # wobbly boing
        b = _buf(0.34)
        _add(b, _fm(0.32, 190.0, ratio=2.0, index=1.25, idx_decay=0.14, amp_decay=0.17, f_end=480.0, vib=0.085, vib_rate=11.0), 0.0, 0.9)
        _add(b, _tone(0.30, 180.0, 470.0, wave="triangle", a=0.004, d=0.2, s=0.35, r=0.08, vib=0.08, vib_rate=11.0), 0.0, 0.55)
        _add(b, _noise(0.07, 800, 2200, a=0.004, d=0.02, s=0.0, seed=81), 0.0, 0.3)
        return _finalize(b, -2.0, dur=0.34)

    if name == "fish_hit":  # wet slap + bloop
        b = _buf(0.28)
        _add(b, _noise(0.12, 350, 1500, a=0.001, d=0.028, s=0.0, seed=91), 0.0, 0.95)
        _add(b, _tone(0.22, 520, 140, wave="sine", a=0.002, d=0.055, s=0.0, r=0.03, vib=0.06, vib_rate=18.0), 0.0, 0.95)
        _add(b, _fm(0.2, 320.0, ratio=1.5, index=0.9, idx_decay=0.05, amp_decay=0.07, f_end=150.0, vib=0.09, vib_rate=22.0), 0.0, 0.5)
        return _finalize(b, -2.0, dur=0.28)

    if name == "slush_cast":  # squelchy downward splat burst
        n = int(0.2 * SFX_SR)
        t = np.arange(n) / SFX_SR
        flutter = 0.65 + 0.35 * np.sin(2 * np.pi * 58.0 * t)
        env = hump(n, SFX_SR, 0.18, 1.4)
        sw = _sweep_noise(0.2, 2300, 3800, 320, 680, seed=101, env=env * flutter)
        b = _buf(0.2)
        _add(b, sw, 0.0, 1.0)
        _add(b, _tone(0.14, 210, 105, wave="pulse", duty=0.35, a=0.002, d=0.045, s=0.0, r=0.02), 0.0, 0.55)
        return _finalize(b, -2.2, dur=0.20)

    if name == "enemy_hit":  # punchy arcade hit
        b = _buf(0.16)
        _add(b, _noise(0.08, 700, 3600, a=0.0008, d=0.02, s=0.0, seed=111), 0.0, 0.9)
        _add(b, _tone(0.12, 640, 250, wave="pulse", duty=0.125, a=0.001, d=0.04, s=0.12, r=0.025), 0.0, 0.85)
        _add(b, _tone(0.1, 150, 75, wave="sine", a=0.001, d=0.035, s=0.0, r=0.02), 0.0, 0.7)
        return _finalize(b, -2.0, dur=0.16)

    if name == "flea_die":  # cute squeak-pop
        b = _buf(0.26)
        _add(b, _tone(0.085, 880, 1620, wave="pulse", duty=0.2, a=0.002, d=0.05, s=0.3, r=0.02), 0.0, 0.75)
        _add(b, _noise(0.09, None, 900, a=0.001, d=0.03, s=0.0, seed=121), 0.095, 0.9)
        _add(b, _tone(0.11, 210, 85, wave="sine", a=0.001, d=0.04, s=0.0, r=0.02), 0.095, 0.9)
        _add(b, _ping(2350.0, 0.12, 0.05, 0.6, 2.5), 0.13, 0.32)
        return _finalize(b, -2.0, dur=0.26)

    if name == "thief_steal":  # sneaky two-note "nyeh-heh"
        b = _buf(0.34)
        _add(b, _tone(0.11, 760, 560, wave="pulse", duty=0.3, a=0.003, d=0.07, s=0.5, r=0.02, vib=0.03, vib_rate=16.0), 0.0, 0.8)
        _add(b, _tone(0.2, 600, 300, wave="pulse", duty=0.3, a=0.003, d=0.1, s=0.45, r=0.05, vib=0.035, vib_rate=14.0), 0.105, 0.85)
        _add(b, _noise(0.14, 2600, 5200, a=0.02, d=0.05, s=0.0, seed=131), 0.03, 0.2)
        return _finalize(b, -2.2, dur=0.34)

    if name == "thief_die":  # cartoon slide down + pop
        b = _buf(0.30)
        _add(b, _tone(0.24, 900, 150, wave="pulse", duty=0.25, a=0.003, d=0.14, s=0.4, r=0.04, vib=0.035, vib_rate=20.0), 0.0, 0.8)
        _add(b, _noise(0.07, None, 900, a=0.001, d=0.025, s=0.0, seed=141), 0.22, 0.75)
        _add(b, _tone(0.08, 170, 70, wave="sine", a=0.001, d=0.03, s=0.0, r=0.02), 0.22, 0.8)
        return _finalize(b, -2.2, dur=0.30)

    if name == "shaman_cast":  # warbly icy incantation
        b = _buf(0.45)
        _add(b, _tone(0.4, 165, 330, wave="sine", a=0.03, d=0.3, s=0.65, r=0.08, vib=0.065, vib_rate=6.5), 0.0, 0.85)
        _add(b, _tone(0.4, 330, 660, wave="triangle", a=0.03, d=0.25, s=0.5, r=0.08, vib=0.05, vib_rate=6.5), 0.0, 0.3)
        _add(b, _ping(1568.0, 0.25, 0.1, 0.8, 3.0), 0.1, 0.32)
        _add(b, _ping(2093.0, 0.22, 0.09, 0.7, 3.5), 0.2, 0.26)
        _add(b, _sweep_noise(0.38, 500, 1200, 900, 2000, seed=151, env=hump(int(0.38 * SFX_SR), SFX_SR, 0.55, 1.6)), 0.02, 0.2)
        return _finalize(b, -2.2, dur=0.45)

    if name == "frostball_hit":  # freezing splash + shatter
        b = _buf(0.30)
        _add(b, _noise(0.2, 1700, 7500, a=0.001, d=0.055, s=0.0, seed=161), 0.0, 0.95)
        _add(b, _tone(0.22, 1400, 280, wave="triangle", a=0.001, d=0.07, s=0.0, r=0.03), 0.0, 0.8)
        for i, (t0, f) in enumerate([(0.03, 2800.0), (0.085, 3600.0), (0.14, 2200.0)]):
            _add(b, _ping(f, 0.1, 0.035, 0.8, 3.0), t0, 0.34)
        return _finalize(b, -2.0, dur=0.30)

    if name == "shaman_die":  # crumbling snowman
        b = _buf(0.40)
        _add(b, _tone(0.32, 470, 85, wave="pulse", duty=0.4, a=0.004, d=0.16, s=0.35, r=0.06, vib=0.04, vib_rate=15.0), 0.0, 0.8)
        for i, f in enumerate([1976.0, 1480.0, 1109.0, 831.0]):
            _add(b, _ping(f, 0.16, 0.05, 0.9, 3.2), 0.02 + i * 0.06, 0.42 - i * 0.05)
        _add(b, _noise(0.3, 500, 2400, a=0.004, d=0.1, s=0.0, seed=171), 0.03, 0.5)
        return _finalize(b, -2.2, dur=0.40)

    if name == "heat_mote":  # warm rising sparkle
        b = _buf(0.35)
        for i, f in enumerate([1047.0, 1319.0, 1568.0, 2093.0]):
            _add(b, _fm(0.26, f, ratio=3.0, index=0.8, idx_decay=0.04, amp_decay=0.11), 0.0 + i * 0.055, 0.75 - i * 0.08)
        _add(b, _tone(0.3, 523.0, wave="sine", a=0.02, d=0.2, s=0.4, r=0.08), 0.0, 0.32)
        _add(b, _tone(0.3, 784.0, wave="sine", a=0.02, d=0.2, s=0.4, r=0.08), 0.0, 0.24)
        return _finalize(b, -2.0, dur=0.35)

    if name == "boss_roar":  # low growl / wobble
        n = int(0.85 * SFX_SR)
        t = np.arange(n) / SFX_SR
        b = _buf(0.85)
        f = 74.0 * (0.72) ** (t / 0.85) * (1.0 + 0.07 * np.sin(2 * np.pi * 13.0 * t))
        ph = phase_of(f, SFX_SR)
        growl = (osc("pulse", ph, SFX_SR, duty=0.45, fmax=80.0) + 0.6 * osc("saw", ph, SFX_SR, fmax=80.0))
        env = hump(n, SFX_SR, 0.22, 1.3) * (0.85 + 0.15 * np.sin(2 * np.pi * 26.0 * t))
        _add(b, growl * env, 0.0, 0.9)
        sub = np.sin(phase_of(48.0 * 0.78 ** (t / 0.85), SFX_SR)) * hump(n, SFX_SR, 0.2, 1.5)
        _add(b, sub, 0.0, 0.75)
        am = 0.6 + 0.4 * np.sin(2 * np.pi * 27.0 * t)
        low = _noise(0.82, 70, 320, a=0.005, d=0.6, s=0.0, seed=181)
        low = normalize_peak(np.pad(low, (0, n - len(low))) * am * hump(n, SFX_SR, 0.22, 1.0))
        _add(b, low, 0.0, 0.65)
        mid = _noise(0.7, 320, 950, a=0.03, d=0.25, s=0.2, seed=182)
        mid = normalize_peak(np.pad(mid, (0, n - len(mid))) * am * hump(n, SFX_SR, 0.25, 1.2))
        _add(b, mid, 0.03, 0.4)
        return _finalize(b, -1.6, dur=0.85)

    if name == "boss_charge":  # revving dash riser
        n = int(0.55 * SFX_SR)
        env = hump(n, SFX_SR, 0.72, 1.5)
        b = _buf(0.55)
        _add(b, _sweep_noise(0.55, 220, 550, 1700, 3400, seed=191, env=env), 0.0, 0.95)
        _add(b, _tone(0.5, 82, 330, wave="pulse", duty=0.45, a=0.04, d=0.5, s=0.75, r=0.05, vib=0.05, vib_rate=18.0), 0.0, 0.65)
        _add(b, _tone(0.5, 164, 660, wave="saw", a=0.04, d=0.5, s=0.6, r=0.05), 0.0, 0.25)
        return _finalize(b, -1.8, dur=0.55)

    if name == "boss_slam":  # heavy boom + clang
        b = _buf(0.65)
        _add(b, _tone(0.58, 125, 34, wave="sine", a=0.0015, d=0.17, s=0.0, r=0.08), 0.0, 1.15)
        _add(b, _noise(0.5, 35, 320, a=0.002, d=0.11, s=0.0, seed=201), 0.0, 0.95)
        for f, dec, g in [(345.0, 0.06, 0.35), (572.0, 0.045, 0.28), (914.0, 0.03, 0.2)]:
            _add(b, _tone(0.3, f, wave="sine", a=0.001, d=dec, s=0.0), 0.0, g)
        _add(b, _noise(0.6, 40, 140, a=0.03, d=0.25, s=0.0, seed=202), 0.03, 0.45)
        return _finalize(b, -1.5, dur=0.65)

    if name == "boss_summon":  # dark rising incantation
        b = _buf(0.60)
        for i, f in enumerate([293.7, 349.2, 440.0, 587.3]):
            _add(b, _tone(0.13, f, wave="pulse", duty=0.35, a=0.004, d=0.07, s=0.5, r=0.025, vib=0.03, vib_rate=17.0), 0.0 + i * 0.1, 0.78)
        _add(b, _noise(0.55, 70, 300, a=0.08, d=0.3, s=0.3, seed=211), 0.0, 0.5)
        _add(b, _fm(0.3, 587.3, ratio=2.0, index=1.0, idx_decay=0.06, amp_decay=0.13), 0.34, 0.55)
        _add(b, _tone(0.3, 146.8, 98.0, wave="saw", a=0.02, d=0.18, s=0.2, r=0.06), 0.0, 0.32)
        return _finalize(b, -1.8, dur=0.60)

    if name == "storm_surge":  # rising wind swell
        n = int(0.9 * SFX_SR)
        env = hump(n, SFX_SR, 0.62, 1.5)
        b = _buf(0.9)
        _add(b, _sweep_noise(0.9, 220, 480, 1300, 2600, seed=221, env=env, layers=5), 0.0, 0.95)
        t = np.arange(n) / SFX_SR
        fw = 430.0 * (2.3) ** (t / 0.9)
        whistle = (np.sin(phase_of(fw, SFX_SR)) + 0.3 * np.sin(2 * phase_of(fw, SFX_SR))) * env * (0.7 + 0.3 * np.sin(2 * np.pi * 5.5 * t))
        _add(b, whistle, 0.0, 0.26)
        _add(b, _sweep_noise(0.9, 55, 190, 90, 260, seed=222, env=env), 0.0, 0.5)
        return _finalize(b, -1.8, dur=0.90)

    if name == "boss_die":  # huge collapse + explosion
        b = _buf(0.90)
        _add(b, _tone(0.8, 260, 36, wave="saw", a=0.002, d=0.3, s=0.12, r=0.15), 0.0, 0.9)
        _add(b, _noise(0.85, 55, 1600, a=0.002, d=0.2, s=0.0, seed=231), 0.0, 1.0)
        _add(b, _tone(0.55, 95, 30, wave="sine", a=0.0015, d=0.18, s=0.0, r=0.1), 0.0, 1.0)
        for t0, f, g in [(0.06, 2300.0, 0.4), (0.14, 1750.0, 0.36), (0.23, 1350.0, 0.32), (0.33, 2900.0, 0.26)]:
            _add(b, _ping(f, 0.2, 0.06, 1.0, 3.5), t0, g)
        rng = np.random.default_rng(232)
        for t0 in (0.1, 0.2, 0.32, 0.46, 0.6):
            _add(b, _noise(0.16, 400, 2600, a=0.002, d=0.05, s=0.0, seed=int(rng.integers(1, 10**6))), t0, 0.42)
        _add(b, _noise(0.8, 35, 140, a=0.04, d=0.3, s=0.0, seed=233), 0.05, 0.5)
        return _finalize(b, -1.3, dur=0.90)

    if name == "pickup":  # bright two-note sparkle
        b = _buf(0.24)
        _add(b, _fm(0.2, 1318.5, ratio=3.0, index=0.8, idx_decay=0.035, amp_decay=0.09), 0.0, 0.8)
        _add(b, _fm(0.22, 1760.0, ratio=3.0, index=0.8, idx_decay=0.035, amp_decay=0.1), 0.065, 0.85)
        _add(b, _tone(0.08, 659.3, wave="triangle", a=0.002, d=0.04, s=0.3, r=0.02), 0.0, 0.45)
        _add(b, _tone(0.1, 880.0, wave="triangle", a=0.002, d=0.05, s=0.3, r=0.02), 0.065, 0.45)
        _add(b, _ping(2637.0, 0.1, 0.04, 0.5, 2.5), 0.13, 0.25)
        return _finalize(b, -1.8, dur=0.24)

    if name == "swap":  # bouncy two-step blip
        b = _buf(0.28)
        _add(b, _tone(0.1, 523.3, wave="triangle", a=0.002, d=0.05, s=0.4, r=0.025), 0.0, 0.9)
        _add(b, _tone(0.08, 523.3, wave="pulse", duty=0.25, a=0.002, d=0.04, s=0.3, r=0.02), 0.0, 0.35)
        _add(b, _tone(0.16, 784.0, wave="triangle", a=0.002, d=0.07, s=0.4, r=0.04), 0.085, 0.95)
        _add(b, _tone(0.14, 784.0, wave="pulse", duty=0.25, a=0.002, d=0.05, s=0.3, r=0.03), 0.085, 0.38)
        _add(b, _ping(2093.0, 0.1, 0.04, 0.5, 2.5), 0.17, 0.22)
        return _finalize(b, -2.0, dur=0.28)

    if name == "chest_open":  # creak + bright fanfare arpeggio
        b = _buf(0.55)
        _add(b, _tone(0.09, 130, 240, wave="pulse", duty=0.4, a=0.01, d=0.08, s=0.4, r=0.02, vib=0.04, vib_rate=24.0), 0.0, 0.38)
        for i, f in enumerate([523.3, 659.3, 784.0, 1046.5, 1318.5]):
            _add(b, _fm(0.3, f, ratio=3.0, index=0.85, idx_decay=0.04, amp_decay=0.12), 0.07 + i * 0.055, 0.72 - i * 0.05)
        for f, g in [(1046.5, 0.4), (1318.5, 0.32), (1568.0, 0.28)]:
            _add(b, _fm(0.28, f, ratio=2.0, index=0.6, idx_decay=0.06, amp_decay=0.14), 0.36, g)
        _add(b, _sweep_noise(0.4, 3500, 5500, 6000, 9000, seed=241, env=hump(int(0.4 * SFX_SR), SFX_SR, 0.45, 1.5)), 0.08, 0.22)
        return _finalize(b, -1.8, dur=0.55)

    if name == "exit_timer":  # clean single tick beep
        n = int(0.14 * SFX_SR)
        t = np.arange(n) / SFX_SR
        ph = 2 * np.pi * 1046.5 * t
        sig = np.sin(ph) + 0.22 * np.sin(3 * ph) + 0.12 * np.sin(2 * ph)
        env = np.clip(t / 0.004, 0.0, 1.0) * np.clip((0.118 - t) / 0.024, 0.0, 1.0)
        return _finalize(sig * env, -3.0, fade_in_ms=1.0, fade_out_ms=8.0, dur=0.14)

    if name == "exit_fire":  # rising "go!" run + whoosh
        b = _buf(0.40)
        for i, f in enumerate([523.3, 659.3, 784.0, 1046.5]):
            _add(b, _tone(0.12, f, wave="pulse", duty=0.25, a=0.002, d=0.05, s=0.45, r=0.03), 0.0 + i * 0.055, 0.82)
            _add(b, _tone(0.12, f / 2.0, wave="triangle", a=0.002, d=0.06, s=0.4, r=0.03), 0.0 + i * 0.055, 0.4)
        env = hump(int(0.36 * SFX_SR), SFX_SR, 0.72, 1.5)
        _add(b, _sweep_noise(0.36, 500, 1100, 2600, 4800, seed=251, env=env), 0.02, 0.5)
        _add(b, _ping(2093.0, 0.25, 0.09, 0.8, 3.0), 0.22, 0.4)
        return _finalize(b, -1.8, dur=0.40)

    if name == "collapse":  # rumbling avalanche
        n = int(0.9 * SFX_SR)
        env = hump(n, SFX_SR, 0.14, 1.1) * (0.75 + 0.25 * np.exp(-np.arange(n) / (0.45 * SFX_SR)))
        b = _buf(0.9)
        _add(b, _sweep_noise(0.9, 45, 260, 300, 1400, seed=261, env=env, layers=4), 0.0, 1.0)
        _add(b, _sweep_noise(0.9, 90, 400, 120, 500, seed=262, env=env), 0.0, 0.55)
        _add(b, _tone(0.75, 135, 38, wave="saw", a=0.004, d=0.32, s=0.2, r=0.1), 0.0, 0.62)
        rng = np.random.default_rng(263)
        for t0 in (0.06, 0.15, 0.26, 0.38, 0.52, 0.65):
            _add(b, _noise(0.18, 550, 2800, a=0.002, d=0.05, s=0.0, seed=int(rng.integers(1, 10**6))), t0, float(rng.uniform(0.28, 0.5)) * (1.0 - t0 * 0.7))
        _add(b, _noise(0.4, 800, 3400, a=0.005, d=0.18, s=0.0, seed=264), 0.0, 0.4)
        return _finalize(b, -1.6, dur=0.90)

    if name == "downed":  # sad descending three-note motif
        b = _buf(0.60)
        for t0, f0, f1, dec, g in [(0.0, 440.0, 430.0, 0.1, 0.8), (0.16, 349.2, 335.0, 0.1, 0.8), (0.32, 293.7, 262.0, 0.16, 0.85)]:
            _add(b, _tone(0.26, f0, f1, wave="triangle", a=0.006, d=dec, s=0.35, r=0.05, vib=0.012, vib_rate=7.0), t0, g)
            _add(b, _tone(0.24, f0, f1, wave="pulse", duty=0.35, a=0.008, d=dec, s=0.25, r=0.05, vib=0.018, vib_rate=6.0), t0, 0.28 * g)
        _add(b, _tone(0.24, 98, 55, wave="sine", a=0.004, d=0.08, s=0.0, r=0.04), 0.32, 0.5)
        return _finalize(b, -2.2, dur=0.60)

    if name == "frozen":  # descending icy glints + stiff ice-block thunk
        b = _buf(0.65)
        for i, f in enumerate([2637.0, 2349.3, 1975.5, 1568.0]):
            _add(b, _ping(f, 0.22, 0.085, 1.25, 3.7), 0.0 + i * 0.065, 0.62 - i * 0.06)
        _add(b, _noise(0.42, 4200, 9000, a=0.01, d=0.18, s=0.0, seed=271), 0.0, 0.34)
        _add(b, _tone(0.2, 196.0, 146.8, wave="pulse", duty=0.5, a=0.003, d=0.08, s=0.4, r=0.04), 0.27, 0.62)
        _add(b, _tone(0.2, 98.0, 73.4, wave="sine", a=0.003, d=0.1, s=0.0, r=0.04), 0.27, 0.7)
        return _finalize(b, -2.2, dur=0.65)

    if name == "thaw":  # bubbly rising drips + warm shimmer
        b = _buf(0.50)
        for i, (f0, f1) in enumerate([(300.0, 520.0), (420.0, 700.0), (560.0, 900.0), (700.0, 1100.0)]):
            _add(b, _tone(0.11, f0, f1, wave="sine", a=0.004, d=0.06, s=0.2, r=0.03, vib=0.02, vib_rate=30.0), 0.0 + i * 0.075, 0.72)
        for f, g in [(1046.5, 0.42), (1318.5, 0.36), (1568.0, 0.3)]:
            _add(b, _fm(0.26, f, ratio=2.0, index=0.6, idx_decay=0.05, amp_decay=0.12), 0.3, g)
        _add(b, _sweep_noise(0.3, 1800, 3400, 3800, 6500, seed=281, env=hump(int(0.3 * SFX_SR), SFX_SR, 0.5, 1.5)), 0.12, 0.2)
        return _finalize(b, -2.0, dur=0.50)

    if name == "freeze_warning":  # urgent pale-cyan double ping
        b = _buf(0.30)
        for t0, g in [(0.0, 0.9), (0.115, 0.8)]:
            _add(b, _fm(0.2, 1568.0, ratio=3.5, index=1.3, idx_decay=0.035, amp_decay=0.075), t0, g)
            _add(b, _tone(0.12, 3136.0, wave="sine", a=0.002, d=0.045, s=0.0, r=0.02), t0, 0.3)
            _add(b, _tone(0.12, 784.0, wave="triangle", a=0.002, d=0.05, s=0.0, r=0.02), t0, 0.35)
        return _finalize(b, -1.8, dur=0.30)

    if name == "carry":  # soft upward "hup" + rustle
        b = _buf(0.22)
        _add(b, _tone(0.13, 220.0, 392.0, wave="triangle", a=0.006, d=0.08, s=0.45, r=0.04), 0.0, 0.9)
        _add(b, _tone(0.12, 440.0, 784.0, wave="pulse", duty=0.25, a=0.006, d=0.07, s=0.3, r=0.04), 0.0, 0.32)
        _add(b, _noise(0.09, 1100, 3400, a=0.02, d=0.035, s=0.0, seed=291), 0.02, 0.28)
        return _finalize(b, -2.2, dur=0.22)

    if name == "drop":  # soft snow thud
        b = _buf(0.26)
        _add(b, _tone(0.16, 392.0, 196.0, wave="triangle", a=0.004, d=0.09, s=0.3, r=0.04), 0.0, 0.75)
        _add(b, _tone(0.16, 98.0, 55.0, wave="sine", a=0.002, d=0.055, s=0.0, r=0.03), 0.03, 0.95)
        _add(b, _noise(0.1, 280, 950, a=0.002, d=0.035, s=0.0, seed=301), 0.03, 0.5)
        return _finalize(b, -2.2, dur=0.26)

    if name == "victory":  # short bright C-major fanfare
        b = _buf(0.70)
        run = [(0.0, 523.3), (0.06, 659.3), (0.12, 784.0), (0.18, 1046.5), (0.26, 1318.5), (0.34, 1568.0), (0.40, 2093.0)]
        for t0, f in run:
            _add(b, _tone(0.13, f, wave="pulse", duty=0.25, a=0.002, d=0.055, s=0.5, r=0.03), t0, 0.85)
            _add(b, _tone(0.13, f / 2.0, wave="triangle", a=0.002, d=0.06, s=0.4, r=0.03), t0, 0.4)
            _add(b, _fm(0.24, f * 2.0, ratio=2.0, index=0.55, idx_decay=0.04, amp_decay=0.11), t0, 0.24)
        for f, g in [(1046.5, 0.5), (1318.5, 0.45), (1568.0, 0.42), (2093.0, 0.36)]:
            _add(b, _fm(0.34, f, ratio=3.0, index=0.8, idx_decay=0.06, amp_decay=0.16), 0.44, g)
        _add(b, _tone(0.28, 130.8, wave="triangle", a=0.004, d=0.2, s=0.4, r=0.08), 0.0, 0.5)
        _add(b, _tone(0.28, 196.0, wave="triangle", a=0.004, d=0.2, s=0.4, r=0.08), 0.22, 0.45)
        _add(b, _ping(4186.0, 0.2, 0.06, 0.5, 2.5), 0.46, 0.24)
        return _finalize(b, -1.6, dur=0.70)

    if name == "wipe":  # gentle descending sad-cute E-C-A-F-D
        b = _buf(0.70)
        for i, (t0, f, g) in enumerate([(0.0, 659.3, 0.82), (0.11, 523.3, 0.8), (0.22, 440.0, 0.78), (0.34, 349.2, 0.74), (0.47, 293.7, 0.7)]):
            _add(b, _fm(0.34, f, ratio=3.0, index=0.75, idx_decay=0.05, amp_decay=0.15), t0, g)
            _add(b, _tone(0.2, f / 2.0, wave="triangle", a=0.008, d=0.12, s=0.35, r=0.06), t0, 0.34)
        _add(b, _tone(0.62, 110.0, wave="triangle", a=0.03, d=0.4, s=0.3, r=0.2), 0.0, 0.4)
        return _finalize(b, -2.2, dur=0.70)

    if name == "ui_move":  # short crisp tick
        b = _buf(0.08)
        _add(b, _tone(0.055, 1568.0, wave="pulse", duty=0.25, a=0.001, d=0.022, s=0.25, r=0.015), 0.0, 0.85)
        _add(b, _tone(0.05, 3136.0, wave="triangle", a=0.001, d=0.016, s=0.2, r=0.012), 0.0, 0.5)
        _add(b, _noise(0.018, 3000, 7500, a=0.0005, d=0.006, s=0.0, seed=311), 0.0, 0.3)
        return _finalize(b, -2.0, dur=0.08, fade_out_ms=6.0)

    if name == "ui_confirm":  # two-note chirp up (C6 -> G6)
        b = _buf(0.22)
        _add(b, _fm(0.14, 1046.5, ratio=3.0, index=0.75, idx_decay=0.03, amp_decay=0.07), 0.0, 0.8)
        _add(b, _tone(0.07, 1046.5, wave="pulse", duty=0.25, a=0.002, d=0.03, s=0.4, r=0.015), 0.0, 0.42)
        _add(b, _fm(0.19, 1568.0, ratio=3.0, index=0.75, idx_decay=0.034, amp_decay=0.09), 0.07, 0.9)
        _add(b, _tone(0.11, 1568.0, wave="pulse", duty=0.25, a=0.002, d=0.045, s=0.4, r=0.03), 0.07, 0.45)
        return _finalize(b, -1.8, dur=0.22)

    raise ValueError(f"unknown sfx {name}")


# ===========================================================================
# Build pipeline
# ===========================================================================
def encode_m4a(wav_path: Path, out_path: Path, bitrate: str):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        str(wav_path),
        "-c:a",
        "aac",
        "-profile:a",
        "aac_low",
        "-b:a",
        bitrate,
        "-ac",
        "1",
        "-ar",
        str(MUSIC_SR),
        "-movflags",
        "+faststart",
        "-map_metadata",
        "-1",
        "-fflags",
        "+bitexact",
        "-flags:a",
        "+bitexact",
        str(out_path),
    ]
    subprocess.run(cmd, check=True)


def payload_bytes(music_dir: Path, sfx_dir: Path) -> int:
    total = 0
    for p in list(music_dir.glob("*.m4a")) + list(sfx_dir.glob("*.wav")):
        total += p.stat().st_size
    return total


def try_spectrograms(music: dict[str, np.ndarray], sfx: dict[str, np.ndarray]):
    try:
        import matplotlib

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except Exception as exc:  # pragma: no cover - optional dependency
        print(f"[preview] matplotlib unavailable, skipping spectrograms ({exc})")
        return
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    # music overview
    fig, axes = plt.subplots(len(music), 1, figsize=(16, 2.0 * len(music)), constrained_layout=True)
    for ax, (name, x) in zip(axes, music.items()):
        ax.specgram(x, NFFT=2048, Fs=MUSIC_SR, noverlap=1024, cmap="magma", vmin=-110, vmax=-20)
        ax.set_title(f"{name}  ({len(x) / MUSIC_SR:.1f} s)")
        ax.set_ylim(0, 6000)
        ax.set_ylabel("Hz")
    fig.savefig(PREVIEW_DIR / "spectrogram_music.png", dpi=80)
    plt.close(fig)
    # sfx contact sheet
    cols, rows = 4, math.ceil(len(sfx) / 4)
    fig, axes = plt.subplots(rows, cols, figsize=(16, 1.5 * rows), constrained_layout=True)
    for ax, (name, x) in zip(axes.flat, sfx.items()):
        ax.specgram(x, NFFT=512, Fs=SFX_SR, noverlap=384, cmap="magma", vmin=-110, vmax=-25)
        ax.set_title(f"{name} {len(x) / SFX_SR:.2f}s", fontsize=8)
        ax.set_ylim(0, 8000)
        ax.set_xticks([])
        ax.set_yticks([])
    for ax in list(axes.flat)[len(sfx) :]:
        ax.axis("off")
    fig.savefig(PREVIEW_DIR / "spectrogram_sfx.png", dpi=70)
    plt.close(fig)
    print(f"[preview] wrote {PREVIEW_DIR / 'spectrogram_music.png'} and spectrogram_sfx.png")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", choices=["music", "sfx"], default=None)
    parser.add_argument("--no-preview", action="store_true")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args(argv)

    builders = {
        "explore": build_explore,
        "igloo": build_igloo,
        "boss": build_boss,
        "victory": build_victory,
        "wipe": build_wipe,
    }
    report = {"music": [], "sfx": [], "total_bytes": 0}

    MUSIC_DIR.mkdir(parents=True, exist_ok=True)
    SFX_DIR.mkdir(parents=True, exist_ok=True)

    tmpdir = Path(tempfile.mkdtemp(prefix="icicle-audio-"))
    try:
        if args.only in (None, "music"):
            for name, bpm, beats, loop, bitrate in MUSIC_SPECS:
                x = builders[name]()
                assert len(x) == int(round(beats * 60.0 / bpm * MUSIC_SR)), (name, len(x))
                wav_path = tmpdir / f"{name}.wav"
                write_wav(wav_path, x, MUSIC_SR)
                out_path = MUSIC_DIR / f"{name}.m4a"
                encode_m4a(wav_path, out_path, bitrate)
                dur = len(x) / MUSIC_SR
                entry = dict(
                    name=name,
                    bpm=bpm,
                    bars=int(beats // 4),
                    loop=loop,
                    duration_s=round(dur, 4),
                    bitrate=bitrate,
                    peak_dbfs=round(lin_to_db(np.max(np.abs(x))), 2),
                    rms_dbfs=round(lin_to_db(np.sqrt(np.mean(x * x))), 2),
                    bytes=out_path.stat().st_size,
                )
                report["music"].append(entry)
                if not args.quiet:
                    print(f"[music] {name:8s} {dur:6.2f}s  {bpm:5.1f} BPM  peak {entry['peak_dbfs']:6.2f} dBFS  rms {entry['rms_dbfs']:6.2f}  {entry['bytes']:7d} B ({bitrate})")
        if args.only in (None, "sfx"):
            for name in SFX_NAMES:
                x = make_sfx(name)
                dur = len(x) / SFX_SR
                assert 0.08 - 1e-9 <= dur <= 0.9 + 1e-9, (name, dur)
                assert np.max(np.abs(x)) <= 1.0, name
                out_path = SFX_DIR / f"{name}.wav"
                write_wav(out_path, x, SFX_SR)
                entry = dict(
                    name=name,
                    duration_s=round(dur, 4),
                    peak_dbfs=round(lin_to_db(np.max(np.abs(x))), 2),
                    rms_dbfs=round(lin_to_db(np.sqrt(np.mean(x * x))), 2),
                    bytes=out_path.stat().st_size,
                )
                report["sfx"].append(entry)
                if not args.quiet:
                    print(f"[sfx]   {name:15s} {dur:5.3f}s  peak {entry['peak_dbfs']:6.2f} dBFS  rms {entry['rms_dbfs']:6.2f}  {entry['bytes']:6d} B")
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    total = payload_bytes(MUSIC_DIR, SFX_DIR)
    report["total_bytes"] = total
    report["budget_bytes"] = TOTAL_PAYLOAD_BUDGET
    if not args.quiet:
        print(f"[total] {total} bytes ({total / 1_000_000:.3f} MB) vs budget {TOTAL_PAYLOAD_BUDGET} bytes")
    if total >= TOTAL_PAYLOAD_BUDGET:
        print("[WARN] payload exceeds budget!", file=sys.stderr)

    # optional previews (outside public/, never shipped)
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    (PREVIEW_DIR / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    lines = ["# Audio pass 1 - generated asset report", "", f"Total payload: **{total} bytes** ({total / 1_000_000:.3f} MB) / budget {TOTAL_PAYLOAD_BUDGET} bytes", "", "## Music (AAC-LC mono 44.1 kHz, public/audio/music/*.m4a)", "", "| track | BPM | bars | loop | duration (s) | peak dBFS | RMS dBFS | bytes |", "|---|---|---|---|---|---|---|---|"]
    for m in report["music"]:
        lines.append(f"| {m['name']} | {m['bpm']:g} | {m['bars']} | {m['loop']} | {m['duration_s']:.2f} | {m['peak_dbfs']:.2f} | {m['rms_dbfs']:.2f} | {m['bytes']} |")
    lines += ["", "## SFX (16-bit mono 22.05 kHz WAV, public/audio/sfx/*.wav)", "", "| name | duration (s) | peak dBFS | RMS dBFS | bytes |", "|---|---|---|---|---|"]
    for e in report["sfx"]:
        lines.append(f"| {e['name']} | {e['duration_s']:.3f} | {e['peak_dbfs']:.2f} | {e['rms_dbfs']:.2f} | {e['bytes']} |")
    (PREVIEW_DIR / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    if not args.no_preview:
        try:
            music_preview = {name: builders[name]() for name, *_ in MUSIC_SPECS}
            sfx_preview = {name: make_sfx(name) for name in SFX_NAMES}
            try_spectrograms(music_preview, sfx_preview)
        except Exception as exc:  # optional, never fail the build
            print(f"[preview] skipped ({exc})")
    return 0 if total < TOTAL_PAYLOAD_BUDGET else 1


if __name__ == "__main__":
    sys.exit(main())
