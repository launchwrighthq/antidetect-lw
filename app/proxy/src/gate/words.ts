// The search words of the google probe (spec 2026-11-20-proxy-exit-gate 2.4).

export const PROBE_WORDS: readonly string[] = [
  "weather", "recipe", "music", "news", "travel", "garden", "coffee", "movie", "football", "history",
  "camera", "bicycle", "kitchen", "library", "mountain", "ocean", "pizza", "guitar", "holiday", "river",
  "museum", "forest", "chocolate", "airport", "hotel", "window", "candle", "planet", "island", "puzzle",
  "jacket", "pencil", "orange", "rabbit", "summer", "winter", "bridge", "castle", "doctor", "market",
  "flower", "basket", "dinner", "school", "village", "painting", "festival", "language", "battery", "sunset",
];

// random returns a number in [0, 1), as Math.random does.
export function pickProbeWord(random: () => number = Math.random): string {
  return PROBE_WORDS[Math.floor(random() * PROBE_WORDS.length)]!;
}
