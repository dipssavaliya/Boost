import type { SoundName } from "./types";

/**
 * Soft sounds made in the browser (no audio files to download). Each one is short and quiet,
 * with slow fades so nothing is sharp or startling.
 */
export const SOUND_LABELS: Record<SoundName, string> = {
  none: "No sound",
  "soft-chime": "Soft chime",
  "gentle-bell": "Gentle bell",
  "wood-block": "Wood block",
  "two-notes": "Two notes",
  rising: "Rising tones",
};

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined" || !("AudioContext" in window)) return null;
  context ??= new AudioContext();
  if (context.state === "suspended") void context.resume();
  return context;
}

function tone(ctx: AudioContext, frequency: number, start: number, length: number, volume: number, type: OscillatorType = "sine") {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(volume, start + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

/** volume is 0–100, as in Settings → Sounds. */
export function playSound(name: SoundName, volume: number) {
  if (name === "none" || volume <= 0) return;
  const ctx = audio();
  if (!ctx) return;
  const v = Math.min(1, volume / 100) * 0.25;
  const t = ctx.currentTime + 0.02;
  switch (name) {
    case "soft-chime":
      tone(ctx, 880, t, 1.2, v);
      tone(ctx, 1320, t, 0.9, v * 0.4);
      break;
    case "gentle-bell":
      tone(ctx, 523.25, t, 2.2, v);
      tone(ctx, 1046.5, t, 1.6, v * 0.35);
      tone(ctx, 1568, t, 1.0, v * 0.15);
      break;
    case "wood-block":
      tone(ctx, 740, t, 0.18, v * 1.2, "triangle");
      break;
    case "two-notes":
      tone(ctx, 659.25, t, 0.6, v);
      tone(ctx, 880, t + 0.28, 0.9, v);
      break;
    case "rising":
      tone(ctx, 523.25, t, 0.5, v);
      tone(ctx, 659.25, t + 0.22, 0.5, v);
      tone(ctx, 783.99, t + 0.44, 0.9, v);
      break;
  }
}

export function volumeWord(volume: number): string {
  if (volume === 0) return "off";
  if (volume < 35) return "quiet";
  if (volume < 70) return "medium";
  return "loud";
}
