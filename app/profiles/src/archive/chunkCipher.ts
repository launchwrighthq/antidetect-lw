// Chunked AES-256-GCM (spec section 2.3). Each chunk holds at most 1 MiB of
// plaintext and its 16-byte tag. The nonce is the 7-byte prefix, a u32 BE chunk
// counter and a last flag. The header is the associated data of every chunk, so
// a reordered, spliced, truncated or extended stream fails a tag.

import { createCipheriv, createDecipheriv } from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";
import { ArchiveError, damaged } from "./archiveErrors.ts";
import type { HeaderFields } from "./header.ts";

export const CHUNK_PLAIN_BYTES = 1024 * 1024;
export const TAG_LENGTH = 16;
const SEALED_CHUNK_BYTES = CHUNK_PLAIN_BYTES + TAG_LENGTH;
const MAX_CHUNKS = 2 ** 32;

function nonceFor(prefix: Buffer, counter: number, last: boolean): Buffer {
  const nonce = Buffer.alloc(12);
  prefix.copy(nonce, 0);
  nonce.writeUInt32BE(counter, 7);
  nonce.writeUInt8(last ? 1 : 0, 11);
  return nonce;
}

// Collects incoming buffers and hands out exact slices without one big concat.
class ByteQueue {
  private parts: Buffer[] = [];
  length = 0;

  push(part: Buffer): void {
    this.parts.push(part);
    this.length += part.length;
  }

  take(count: number): Buffer {
    const out = Buffer.allocUnsafe(count);
    let filled = 0;
    while (filled < count) {
      const head = this.parts[0]!;
      const used = Math.min(head.length, count - filled);
      head.copy(out, filled, 0, used);
      filled += used;
      if (used === head.length) this.parts.shift();
      else this.parts[0] = head.subarray(used);
    }
    this.length -= count;
    return out;
  }
}

export class ChunkEncryptor extends Transform {
  private readonly queue = new ByteQueue();
  private counter = 0;
  private headerSent = false;
  private readonly header: HeaderFields;
  private readonly cipherKey: Buffer;

  constructor(header: HeaderFields, cipherKey: Buffer) {
    super();
    this.header = header;
    this.cipherKey = cipherKey;
  }

  override _transform(part: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.sendHeader();
    this.queue.push(part);
    // A full chunk goes out only when more data follows, so the last flag lands right.
    while (this.queue.length > CHUNK_PLAIN_BYTES) this.push(this.seal(this.queue.take(CHUNK_PLAIN_BYTES), false));
    done();
  }

  override _flush(done: TransformCallback): void {
    this.sendHeader();
    this.push(this.seal(this.queue.take(this.queue.length), true));
    done();
  }

  private sendHeader(): void {
    if (this.headerSent) return;
    this.headerSent = true;
    this.push(this.header.bytes);
  }

  private seal(plain: Buffer, last: boolean): Buffer {
    if (this.counter >= MAX_CHUNKS) throw new Error("the archive passed 2^32 chunks");
    const cipher = createCipheriv("aes-256-gcm", this.cipherKey, nonceFor(this.header.noncePrefix, this.counter, last));
    cipher.setAAD(this.header.bytes);
    const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    this.counter += 1;
    return body;
  }
}

export interface DecryptorOptions {
  // A preview reads a slice of the file: the stream may end with no last chunk.
  allowTruncated?: boolean;
}

export class ChunkDecryptor extends Transform {
  private readonly queue = new ByteQueue();
  private counter = 0;
  private readonly header: HeaderFields;
  private readonly cipherKey: Buffer;
  private readonly options: DecryptorOptions;

  constructor(header: HeaderFields, cipherKey: Buffer, options: DecryptorOptions = {}) {
    super();
    this.header = header;
    this.cipherKey = cipherKey;
    this.options = options;
  }

  override _transform(part: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    try {
      this.queue.push(part);
      // A whole chunk opens as a middle chunk only when more bytes follow it.
      while (this.queue.length > SEALED_CHUNK_BYTES) this.push(this.open(this.queue.take(SEALED_CHUNK_BYTES), false));
      done();
    } catch (error) {
      done(error as Error);
    }
  }

  override _flush(done: TransformCallback): void {
    try {
      const rest = this.queue.take(this.queue.length);
      if (this.options.allowTruncated) this.openTail(rest);
      else if (rest.length < TAG_LENGTH) throw damaged("the archive ends before its last chunk");
      else this.push(this.open(rest, true));
      done();
    } catch (error) {
      done(error as Error);
    }
  }

  // In a slice, the tail is the last chunk, a whole middle chunk, or a cut chunk to ignore.
  private openTail(rest: Buffer): void {
    if (rest.length < TAG_LENGTH) return;
    for (const last of [true, false]) {
      const plain = this.tryOpen(rest, last);
      if (plain !== null) {
        this.push(plain);
        return;
      }
    }
    // Chunk 0 is always whole in a preview slice, so a failure there is never the slice cut.
    if (this.counter === 0) throw this.failure();
  }

  private open(sealed: Buffer, last: boolean): Buffer {
    const plain = this.tryOpen(sealed, last);
    if (plain === null) throw this.failure();
    return plain;
  }

  private tryOpen(sealed: Buffer, last: boolean): Buffer | null {
    const decipher = createDecipheriv("aes-256-gcm", this.cipherKey, nonceFor(this.header.noncePrefix, this.counter, last));
    decipher.setAAD(this.header.bytes);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_LENGTH));
    const body = decipher.update(sealed.subarray(0, sealed.length - TAG_LENGTH));
    try {
      const plain = Buffer.concat([body, decipher.final()]);
      this.counter += 1;
      return plain;
    } catch {
      // final() throws only on a tag mismatch; the caller turns that into an ArchiveError.
      return null;
    }
  }

  // A header with a key check proved the key before chunk 0, so a failed tag is damage.
  private failure(): ArchiveError {
    if (this.counter === 0 && this.header.keyCheck === null) {
      return new ArchiveError("wrong_passphrase", "the passphrase or key does not open this archive");
    }
    return damaged(`chunk ${this.counter} of the archive fails its authentication tag`);
  }
}
