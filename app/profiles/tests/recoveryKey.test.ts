import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ArchiveError,
  backupKeyId,
  decodeRecoveryKey,
  encodeRecoveryKey,
  extractProfileArchive,
  writeProfileArchive,
} from "../src/index.ts";

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-recovery-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof ArchiveError ? error.code : "other";
  }
}

describe("recovery key (D3)", () => {
  it("round-trips random keys in groups of four Crockford characters", () => {
    for (let round = 0; round < 50; round += 1) {
      const key = randomBytes(32);
      const text = encodeRecoveryKey(key);
      expect(text).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){12}$/);
      expect(decodeRecoveryKey(text).equals(key)).toBe(true);
    }
  });

  it("encodes the all-zero and all-one keys", () => {
    expect(encodeRecoveryKey(Buffer.alloc(32))).toBe(Array(13).fill("0000").join("-"));
    expect(decodeRecoveryKey(encodeRecoveryKey(Buffer.alloc(32, 0xff))).equals(Buffer.alloc(32, 0xff))).toBe(true);
  });

  it("ignores case, spaces and hyphens and reads I, L and O per Crockford", () => {
    const key = randomBytes(32);
    const text = encodeRecoveryKey(key);
    expect(decodeRecoveryKey(text.toLowerCase().replace(/-/g, " ")).equals(key)).toBe(true);
    expect(decodeRecoveryKey(text.replace(/-/g, "")).equals(key)).toBe(true);
    const aliased = text.replace(/1/g, "l").replace(/0/g, "O");
    expect(decodeRecoveryKey(aliased).equals(key)).toBe(true);
    expect(decodeRecoveryKey(text.replace(/1/g, "I")).equals(key)).toBe(true);
  });

  it("refuses a bad length, a bad character and a bad last character with wrong_passphrase", () => {
    const text = encodeRecoveryKey(randomBytes(32));
    expect(codeOf(() => decodeRecoveryKey(text.slice(0, -1)))).toBe("wrong_passphrase");
    expect(codeOf(() => decodeRecoveryKey(`${text}0`))).toBe("wrong_passphrase");
    expect(codeOf(() => decodeRecoveryKey(`U${text.slice(1)}`))).toBe("wrong_passphrase");
    expect(codeOf(() => decodeRecoveryKey(`${text.slice(0, -1)}Z`))).toBe("wrong_passphrase");
  });

  it("derives the key id from SHA-256 of the backup key", () => {
    const key = randomBytes(32);
    expect(backupKeyId(key).equals(createHash("sha256").update(key).digest().subarray(0, 8))).toBe(true);
  });

  it("opens a backup with the key decoded from its recovery key", async () => {
    const key = randomBytes(32);
    const userData = join(tmp, "ud");
    await mkdir(userData);
    const dest = join(tmp, "b.adbackup");
    await writeProfileArchive({ manifest: { n: 1 }, secrets: null, cookies: [], userDataDir: userData }, { kind: "backup", key }, dest);
    const recovered = decodeRecoveryKey(encodeRecoveryKey(key));
    const result = await extractProfileArchive(createReadStream(dest), () => ({ kind: "backup", key: recovered }), join(tmp, "s"));
    expect(result.manifest).toEqual({ n: 1 });
  });
});
