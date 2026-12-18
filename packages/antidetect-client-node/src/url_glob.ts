// The URL glob of the engine (contracts/src/engine-ipc.md, Network capture). "*" matches any run
// of characters, "/" included. Every other character is literal, "?" too. The glob matches the
// whole URL.

export function globMatches(glob: string, url: string): boolean {
  const pattern = glob
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}$`, "su").test(url);
}
