// Human key timing (spec section 2.7). Each key carries a dwell (how long it is
// held) and a flight (the gap before it), both varied, so a session recording
// shows a hand on a keyboard, not a paste.

import type { KeyModifier } from "@antidetect/contracts";
import type { KeyStroke } from "./types.ts";
import { round2 } from "./curve.ts";

export interface KeyTimingOptions {
  random?: () => number;
}

// Key held for 45 to 100 ms.
function dwellMs(random: () => number): number {
  return round2(45 + random() * 55);
}

// Gap before a key within a run: 55 to 175 ms.
function flightMs(random: () => number): number {
  return round2(55 + random() * 120);
}

export function planKeyTiming(text: string, options: KeyTimingOptions = {}): KeyStroke[] {
  const random = options.random ?? Math.random;
  return [...text].map((character, index) => ({
    key: character,
    dwellMs: dwellMs(random),
    // The first key starts at once; the rest wait a human flight time.
    flightMs: index === 0 ? round2(random() * 40) : flightMs(random),
  }));
}

export interface KeyPressPlanOptions extends KeyTimingOptions {
  modifiers?: KeyModifier[];
}

// An empty modifier list sends a plain stroke.
export function planKeyPress(key: string, options: KeyPressPlanOptions = {}): KeyStroke {
  const random = options.random ?? Math.random;
  const stroke: KeyStroke = { key, dwellMs: dwellMs(random), flightMs: round2(random() * 40) };
  if (options.modifiers !== undefined && options.modifiers.length > 0) stroke.modifiers = [...options.modifiers];
  return stroke;
}
