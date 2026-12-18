// The file version of a Windows executable, from the VS_FIXEDFILEINFO block of its
// version resource. Chromium answers --version only on POSIX: on Windows the switch
// starts a browser and prints nothing, so the core reads this block instead.
// The block follows the UTF-16 key "VS_VERSION_INFO" at the next 4-byte boundary;
// the bare signature also occurs in machine code, so only a match after the key counts.

const KEY = Buffer.from("VS_VERSION_INFO\0", "utf16le");
const SIGNATURE = 0xfeef04bd;
const STRUCT_VERSION = 0x00010000;

export function peFileVersion(bytes: Buffer): string | null {
  for (let key = bytes.indexOf(KEY); key >= 0; key = bytes.indexOf(KEY, key + 1)) {
    const at = (key + KEY.length + 3) & ~3;
    if (at + 16 > bytes.length) continue;
    if (bytes.readUInt32LE(at) !== SIGNATURE || bytes.readUInt32LE(at + 4) !== STRUCT_VERSION) continue;
    const high = bytes.readUInt32LE(at + 8);
    const low = bytes.readUInt32LE(at + 12);
    return `${high >>> 16}.${high & 0xffff}.${low >>> 16}.${low & 0xffff}`;
  }
  return null;
}
