// Web Audio API synthesizer for a Microsoft Teams–style incoming call ringtone.
// Produces a soft polyphonic marimba/bell chime cadence without external audio files.

type RingtoneStateListener = (state: {
  playing: boolean;
  muted: boolean;
  activeKeys: string[];
}) => void;

const CADENCE_MS = 3000;

interface AudioContextLike {
  state: string;
  currentTime: number;
  destination: unknown;
  resume: () => Promise<void>;
  close?: () => Promise<void>;
  createOscillator: () => {
    type: OscillatorType;
    frequency: { setValueAtTime: (value: number, startTime: number) => void };
    connect: (dest: unknown) => void;
    start: (when?: number) => void;
    stop: (when?: number) => void;
    disconnect: () => void;
  };
  createGain: () => {
    gain: {
      setValueAtTime: (value: number, startTime: number) => void;
      linearRampToValueAtTime: (value: number, endTime: number) => void;
      exponentialRampToValueAtTime: (value: number, endTime: number) => void;
    };
    connect: (dest: unknown) => void;
    disconnect: () => void;
  };
}

let audioCtx: AudioContextLike | null = null;
let loopTimer: number | null = null;
let muted = false;
let unlockInstalled = false;
const activeKeys = new Set<string>();
const listeners = new Set<RingtoneStateListener>();

function getAudioContextCtor(): (new () => AudioContextLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function getOrCreateContext(): AudioContextLike | null {
  if (audioCtx) return audioCtx;
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    audioCtx = new Ctor();
    return audioCtx;
  } catch {
    return null;
  }
}

function notifyListeners(): void {
  const snapshot = {
    playing: activeKeys.size > 0 && !muted,
    muted,
    activeKeys: Array.from(activeKeys),
  };
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      // ignore listener errors
    }
  }
}

function playNote(
  ctx: AudioContextLike,
  freqHz: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number,
): void {
  try {
    const start = ctx.currentTime + startOffsetSec;
    const stop = start + durationSec;

    // Warm sine + subtle harmonic overtone (Teams marimba/chime character)
    const oscPrimary = ctx.createOscillator();
    const oscHarmonic = ctx.createOscillator();
    const gain = ctx.createGain();
    const harmonicGain = ctx.createGain();

    oscPrimary.type = "sine";
    oscPrimary.frequency.setValueAtTime(freqHz, start);

    oscHarmonic.type = "triangle";
    oscHarmonic.frequency.setValueAtTime(freqHz * 2, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, stop);

    harmonicGain.gain.setValueAtTime(0.0001, start);
    harmonicGain.gain.linearRampToValueAtTime(peakGain * 0.2, start + 0.014);
    harmonicGain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec * 0.65);

    oscPrimary.connect(gain);
    oscHarmonic.connect(harmonicGain);
    harmonicGain.connect(gain);
    gain.connect(ctx.destination);

    oscPrimary.start(start);
    oscHarmonic.start(start);
    oscPrimary.stop(stop + 0.02);
    oscHarmonic.stop(stop + 0.02);
  } catch {
    // Audio playback can fail cleanly if blocked by browser policy or closed context.
  }
}

function playTeamsChimePhrase(): void {
  if (muted || activeKeys.size === 0) return;
  const ctx = getOrCreateContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => undefined);
  }
  // E major pentatonic/arpeggio chime pattern (~1.3s), echoing Teams' gentle melodic pulse
  const notes: Array<{ freq: number; offset: number; dur: number; gain: number }> = [
    { freq: 659.25, offset: 0.0, dur: 0.28, gain: 0.14 }, // E5
    { freq: 830.61, offset: 0.16, dur: 0.28, gain: 0.15 }, // G#5
    { freq: 987.77, offset: 0.32, dur: 0.32, gain: 0.16 }, // B5
    { freq: 1318.51, offset: 0.5, dur: 0.42, gain: 0.17 }, // E6
    { freq: 987.77, offset: 0.78, dur: 0.48, gain: 0.13 }, // B5 resolve
  ];
  for (const n of notes) {
    playNote(ctx, n.freq, n.offset, n.dur, n.gain);
  }
}

function syncLoopState(): void {
  const shouldPlay = activeKeys.size > 0 && !muted;
  if (!shouldPlay) {
    if (loopTimer !== null && typeof window !== "undefined") {
      window.clearInterval(loopTimer);
      loopTimer = null;
    }
    notifyListeners();
    return;
  }

  if (loopTimer === null && typeof window !== "undefined") {
    playTeamsChimePhrase();
    loopTimer = window.setInterval(() => {
      if (activeKeys.size === 0 || muted) {
        syncLoopState();
        return;
      }
      playTeamsChimePhrase();
    }, CADENCE_MS);
  }
  notifyListeners();
}

/**
 * Installs passive user-gesture listeners to unlock browser Web Audio early,
 * so incoming calls arriving via SSE can play the Teams chime immediately.
 */
export function installRingtoneGestureUnlock(): () => void {
  if (typeof window === "undefined" || unlockInstalled) return () => undefined;
  unlockInstalled = true;

  const unlock = () => {
    const ctx = getOrCreateContext();
    if (ctx && ctx.state === "suspended") {
      void ctx
        .resume()
        .then(() => {
          if (activeKeys.size > 0 && !muted) {
            playTeamsChimePhrase();
          }
        })
        .catch(() => undefined);
    }
  };

  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });
  window.addEventListener("touchstart", unlock, { passive: true });

  return () => {
    unlockInstalled = false;
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
    window.removeEventListener("touchstart", unlock);
  };
}

export function startTeamsRingtone(callKey: string): void {
  const key = callKey.trim();
  if (!key) return;
  const alreadyPresent = activeKeys.has(key);
  activeKeys.add(key);
  if (!alreadyPresent) {
    syncLoopState();
  }
}

export function stopTeamsRingtone(callKey?: string): void {
  if (callKey === undefined) {
    if (activeKeys.size === 0) return;
    activeKeys.clear();
    syncLoopState();
    return;
  }
  if (!activeKeys.delete(callKey.trim())) return;
  syncLoopState();
}

/**
 * Reconciles active ringing call keys cleanly so only currently ringing calls keep audio alive,
 * without restarting the chime loop when unrelated calls stay active.
 */
export function syncActiveRingtoneKeys(keys: Iterable<string>): void {
  const next = new Set(Array.from(keys, (k) => k.trim()).filter(Boolean));
  let changed = next.size !== activeKeys.size;
  if (!changed) {
    for (const k of next) {
      if (!activeKeys.has(k)) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) return;
  activeKeys.clear();
  for (const k of next) activeKeys.add(k);
  syncLoopState();
}

export function setRingtoneMuted(nextMuted: boolean): void {
  if (muted === nextMuted) return;
  muted = nextMuted;
  syncLoopState();
}

export function isRingtoneMuted(): boolean {
  return muted;
}

export function getRingtoneState(): { playing: boolean; muted: boolean; activeKeys: string[] } {
  return {
    playing: activeKeys.size > 0 && !muted,
    muted,
    activeKeys: Array.from(activeKeys),
  };
}

export function subscribeRingtoneState(listener: RingtoneStateListener): () => void {
  listeners.add(listener);
  listener(getRingtoneState());
  return () => {
    listeners.delete(listener);
  };
}

/** Test-only reset to restore clean state between Vitest cases. */
export function __resetRingtoneForTests(): void {
  if (loopTimer !== null && typeof window !== "undefined") {
    window.clearInterval(loopTimer);
    loopTimer = null;
  }
  activeKeys.clear();
  muted = false;
  if (audioCtx?.close) {
    void audioCtx.close().catch(() => undefined);
  }
  audioCtx = null;
  listeners.clear();
  unlockInstalled = false;
}
