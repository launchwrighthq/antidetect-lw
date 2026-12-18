// The errors an archive read raises (spec section 2.3). The core maps each code
// to a 422 answer with the same code.

export type ArchiveErrorCode = "not_a_profile_file" | "wrong_passphrase" | "archive_damaged";

export class ArchiveError extends Error {
  readonly code: ArchiveErrorCode;

  constructor(code: ArchiveErrorCode, message: string) {
    super(message);
    this.name = "ArchiveError";
    this.code = code;
  }
}

export function damaged(message: string): ArchiveError {
  return new ArchiveError("archive_damaged", message);
}

// zlib raises Z_* codes on a stream that is not gzip or ends early. Behind an
// authentic cipher that means a bad archive, never a fault of this machine.
export function asArchiveError(error: unknown): unknown {
  if (error instanceof ArchiveError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && code.startsWith("Z_")) {
    return damaged(`the compressed archive data is broken: ${(error as Error).message}`);
  }
  return error;
}
