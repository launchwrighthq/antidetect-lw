// Replaces each known secret value with "[secret]" (spec 2.8, D9).

export const REDACTED = "[secret]";

export interface Redactor {
  add(values: Iterable<string>): void;
  values(): string[];
  redact(text: string): string;
}

export function createRedactor(): Redactor {
  const known = new Set<string>();
  return {
    add(values) {
      for (const value of values) if (value.length > 0) known.add(value);
    },
    values() {
      return [...known];
    },
    redact(text) {
      // The longest value goes first, so a secret that contains another secret is hidden whole.
      const ordered = [...known].sort((a, b) => b.length - a.length);
      return ordered.reduce((out, value) => out.split(value).join(REDACTED), text);
    },
  };
}
