// How a person tells profiles apart: two initials and one color. The app tile,
// the browser window title and toolbar, and the dock icon all read these, so a
// window and its tile always match.

// A palette of distinct mid-tone colors that keep white initials readable. A
// profile with no chosen color gets one from its id, so it is stable per profile.
export const PROFILE_PALETTE: readonly string[] = [
  "#2563EB",
  "#DC2626",
  "#16A34A",
  "#9333EA",
  "#EA580C",
  "#0891B2",
  "#DB2777",
  "#4F46E5",
  "#CA8A04",
  "#0D9488",
  "#7C3AED",
  "#BE123C",
];

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// Two letters: the first letters of the first two words, or the first two
// letters of a single word. Separators are spaces, "-", "_" and ".".
export function profileInitials(name: string): string {
  const raw = name
    .trim()
    .split(/[\s\-_.]+/u)
    .filter((word) => word.length > 0);
  // Brackets and other marks are not initials: "ad (beta)" gives AB, not A(.
  // A name of marks or emoji only keeps its own characters.
  const lettered = raw.map((word) => word.replace(/[^\p{L}\p{N}]+/gu, "")).filter((word) => word.length > 0);
  const words = lettered.length > 0 ? lettered : raw;
  if (words.length === 0) return "?";
  const letters =
    words.length >= 2 ? [...words[0]!].slice(0, 1).concat([...words[1]!].slice(0, 1)) : [...words[0]!].slice(0, 2);
  return letters.join("").toUpperCase();
}

// The profile's chosen color when it is a #RRGGBB value, else a palette color
// picked by a hash of the id.
export function profileColor(id: string, chosen: string | null | undefined): string {
  if (chosen && HEX_COLOR.test(chosen)) return chosen.toUpperCase();
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PROFILE_PALETTE[hash % PROFILE_PALETTE.length]!;
}

export function hexToRgb(hex: string): [number, number, number] {
  if (!HEX_COLOR.test(hex)) throw new Error(`not a #RRGGBB color: ${hex}`);
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number];
}
