// Byte progress of the team archive put or get in flight (team-sharing spec 2.3,
// board home-tiles.svg "uploading 64%"). The transfer runs inside this core
// process and ends with it, so its progress lives in process memory.

export interface TransferProgress {
  report(profileId: string, bytesDone: number, bytesTotal: number): void;
  clear(profileId: string): void;
  // From 0 to 1, or null when no transfer of profileId runs.
  of(profileId: string): number | null;
}

export function createTransferProgress(): TransferProgress {
  const fractions = new Map<string, number>();
  return {
    report(profileId, bytesDone, bytesTotal) {
      fractions.set(profileId, bytesTotal > 0 ? Math.min(1, bytesDone / bytesTotal) : 0);
    },
    clear: (profileId) => void fractions.delete(profileId),
    of: (profileId) => fractions.get(profileId) ?? null,
  };
}
