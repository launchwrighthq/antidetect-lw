// Identifier and noise-seed generation. A profile id and a group id are random
// UUIDs. A noise seed is 32 random hex characters. A new profile and a clone
// each get fresh seeds, so their canvas, audio and WebGL readback hashes differ.

import { randomUUID, randomBytes } from "node:crypto";
import type { NoiseSeeds } from "@antidetect/contracts";

export function newId(): string {
  return randomUUID();
}

export function newSeed(): string {
  return randomBytes(16).toString("hex");
}

export function newSeeds(): NoiseSeeds {
  return {
    canvas: newSeed(),
    audio: newSeed(),
    webgl: newSeed(),
    rects: newSeed(),
  };
}
