// The key model of team-sharing spec 2.6 (R106, R108): wraps open only on
// their machine, records and names only under their group key and place, and
// the recovery key only with its code.

import { describe, expect, it } from "vitest";
import {
  archiveKey,
  decryptName,
  decryptRecord,
  encryptName,
  encryptRecord,
  generateGroupKey,
  generateMachineKeyPair,
  generateRecoveryCode,
  keyFingerprint,
  openRecoveryKey,
  publicKeyOf,
  RECOVERY_CODE_LENGTH,
  sealRecoveryKey,
  TeamDecryptError,
  unwrapGroupKey,
  wrapGroupKey,
} from "../../src/team/teamCrypto.ts";

describe("group key wraps", () => {
  it("open on the machine they were made for", () => {
    const machine = generateMachineKeyPair();
    const key = generateGroupKey();
    const wrapped = wrapGroupKey(machine.publicKey, "g1", 3, "m1", key);
    expect(unwrapGroupKey(machine.privateKey, { groupId: "g1", version: 3, machineId: "m1", wrapped }, "m1").equals(key)).toBe(true);
    expect(publicKeyOf(machine.privateKey)).toBe(machine.publicKey);
  });

  it("do not open with another machine's key (R106)", () => {
    const machine = generateMachineKeyPair();
    const other = generateMachineKeyPair();
    const wrapped = wrapGroupKey(machine.publicKey, "g1", 1, "m1", generateGroupKey());
    expect(() => unwrapGroupKey(other.privateKey, { groupId: "g1", version: 1, machineId: "m1", wrapped }, "m1")).toThrow(TeamDecryptError);
  });

  it("bind the group, the version and the machine id", () => {
    const machine = generateMachineKeyPair();
    const wrapped = wrapGroupKey(machine.publicKey, "g1", 1, "m1", generateGroupKey());
    expect(() => unwrapGroupKey(machine.privateKey, { groupId: "g2", version: 1, machineId: "m1", wrapped }, "m1")).toThrow(TeamDecryptError);
    expect(() => unwrapGroupKey(machine.privateKey, { groupId: "g1", version: 2, machineId: "m1", wrapped }, "m1")).toThrow(TeamDecryptError);
    expect(() => unwrapGroupKey(machine.privateKey, { groupId: "g1", version: 1, machineId: "m1", wrapped }, "m2")).toThrow(TeamDecryptError);
  });
});

describe("records and names", () => {
  it("decrypt only with their key, profile and record version", () => {
    const key = generateGroupKey();
    const record = { name: "Shop account", proxy: { password: "hunter2" } };
    const ct = encryptRecord(key, "p1", 4, record);
    expect(ct).not.toContain("Shop account");
    expect(decryptRecord(key, "p1", 4, ct)).toEqual(record);
    expect(() => decryptRecord(key, "p2", 4, ct)).toThrow(TeamDecryptError);
    expect(() => decryptRecord(key, "p1", 5, ct)).toThrow(TeamDecryptError);
    expect(() => decryptRecord(generateGroupKey(), "p1", 4, ct)).toThrow(TeamDecryptError);
  });

  it("seal a group name to its group", () => {
    const key = generateGroupKey();
    const ct = encryptName(key, "g1", "Client A");
    expect(decryptName(key, "g1", ct)).toBe("Client A");
    expect(() => decryptName(key, "g2", ct)).toThrow(TeamDecryptError);
  });

  it("derive one archive key per profile and revision", () => {
    const key = generateGroupKey();
    expect(archiveKey(key, "p1", 1).equals(archiveKey(key, "p1", 1))).toBe(true);
    expect(archiveKey(key, "p1", 1).equals(archiveKey(key, "p1", 2))).toBe(false);
    expect(archiveKey(key, "p1", 1).equals(archiveKey(key, "p2", 1))).toBe(false);
    expect(archiveKey(key, "p1", 1)).toHaveLength(32);
  });
});

describe("fingerprint and recovery", () => {
  it("shows six groups of four for one public key", () => {
    const { publicKey } = generateMachineKeyPair();
    expect(keyFingerprint(publicKey)).toMatch(/^[0-9A-F]{4}( [0-9A-F]{4}){5}$/);
    expect(keyFingerprint(publicKey)).toBe(keyFingerprint(publicKey));
    expect(keyFingerprint(generateMachineKeyPair().publicKey)).not.toBe(keyFingerprint(publicKey));
  });

  it("makes a 26-character Crockford code", () => {
    const code = generateRecoveryCode();
    expect(code).toHaveLength(RECOVERY_CODE_LENGTH);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it("opens the recovery key with its code only (R108)", async () => {
    const recovery = generateMachineKeyPair();
    const code = generateRecoveryCode();
    const sealed = await sealRecoveryKey(code, recovery.privateKey);
    expect(sealed.kdf).toMatchObject({ n: 32768, r: 8, p: 1 });
    const spaced = `${code.slice(0, 13).toLowerCase()} ${code.slice(13)}`;
    expect(await openRecoveryKey(spaced, sealed)).toBe(recovery.privateKey);
    await expect(openRecoveryKey(generateRecoveryCode(), sealed)).rejects.toBeInstanceOf(TeamDecryptError);
  });
});
