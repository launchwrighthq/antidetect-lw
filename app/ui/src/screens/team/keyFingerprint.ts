// The 6-group fingerprint of a machine public key (team-sharing spec 2.6 flow 2): SHA-256 of
// the raw key bytes (the base64 text decoded), the first 12 bytes as upper-case hex, in six
// groups of four, such as "7C1E 03BA F94D 22A0 6E8F B517". A core that sends its own
// fingerprint on the machine row wins over this one.

import type { TeamMachineView } from "../../api/types.ts";

export async function keyFingerprint(publicKeyBase64: string): Promise<string> {
  const raw = Uint8Array.from(atob(publicKeyBase64), (char) => char.charCodeAt(0));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const hex = Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  return hex.match(/.{4}/g)!.join(" ");
}

export async function machineFingerprint(machine: TeamMachineView): Promise<string> {
  return machine.fingerprint ?? keyFingerprint(machine.publicKey);
}
