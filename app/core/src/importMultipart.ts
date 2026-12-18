// The multipart body of POST /api/profiles/import (profile-backup-transfer spec
// 2.13, D12). The key fields come before the file part, so the restore knows the
// key before the first archive byte, and the file streams with no copy on disk.

import { PassThrough, type Readable } from "node:stream";
import multipart, { type MultipartFile } from "@fastify/multipart";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { HttpError } from "./errors.ts";
import type { ClashChoice, ImportCredentials } from "./transfer/restoreTypes.ts";

// Far above the size of a profile that a person keeps (spec 1.3).
export const IMPORT_FILE_LIMIT_BYTES = 256 * 1024 ** 3;

export interface ImportUpload {
  key: ImportCredentials;
  preview: boolean;
  onClash: ClashChoice | null;
  file: Readable;
}

interface ImportFields {
  passphrase?: string;
  recoveryKey?: string;
  preview: boolean;
  onClash: ClashChoice | null;
}

function invalidUpload(message: string): HttpError {
  return new HttpError(400, message, { code: "invalid_upload" });
}

export function registerImportMultipart(scope: FastifyInstance): void {
  void scope.register(multipart, {
    limits: { fileSize: IMPORT_FILE_LIMIT_BYTES, files: 1, fields: 8, fieldSize: 4096 },
  });
}

function readField(fields: ImportFields, name: string, value: unknown): void {
  if (typeof value !== "string") throw invalidUpload(`the field ${name} is not text`);
  if (name === "passphrase") fields.passphrase = value;
  else if (name === "recoveryKey") fields.recoveryKey = value;
  else if (name === "preview") {
    if (value !== "true" && value !== "false") throw invalidUpload(`preview ${JSON.stringify(value)} is not "true" or "false"`);
    fields.preview = value === "true";
  } else if (name === "onClash") {
    if (value !== "replace" && value !== "copy") throw invalidUpload(`onClash ${JSON.stringify(value)} is not "replace" or "copy"`);
    fields.onClash = value;
  } else {
    throw invalidUpload(`the field ${name} is not an import field; send passphrase or recoveryKey, preview, onClash, then file`);
  }
}

function keyOf(fields: ImportFields): ImportCredentials {
  const { passphrase, recoveryKey } = fields;
  if (passphrase !== undefined && recoveryKey !== undefined) {
    throw invalidUpload("send passphrase or recoveryKey, not both");
  }
  if (passphrase !== undefined) return { passphrase };
  if (recoveryKey !== undefined) return { recoveryKey };
  throw invalidUpload("send the passphrase or recoveryKey field before the file part");
}

// Reads the rest of the file so the parser reaches the end of the body. A
// client sees a reset in place of the answer when the body stays unread.
async function drain(file: MultipartFile): Promise<void> {
  if (file.file.readableEnded || file.file.destroyed) return;
  file.file.resume();
  await new Promise<void>((resolve, reject) => {
    file.file.once("end", resolve);
    file.file.once("error", reject);
  });
}

// Runs handle on the upload while the file part streams. A file part before
// the key, a second file or a missing file answers 400 invalid_upload.
export async function withImportUpload<T>(
  request: FastifyRequest,
  handle: (upload: ImportUpload) => Promise<T>,
): Promise<T> {
  if (!request.isMultipart()) throw invalidUpload("the import body is not multipart/form-data");
  const fields: ImportFields = { preview: false, onClash: null };
  for await (const part of request.parts()) {
    if (part.type === "field") {
      readField(fields, part.fieldname, part.value);
      continue;
    }
    if (part.fieldname !== "file") throw invalidUpload(`the file part is named ${part.fieldname}; name it file`);
    const key = keyOf(fields);
    // The reader stops early for a preview or a bad key, and may destroy its
    // stream. It reads a pipe, so part.file stays whole for the drain below.
    const file = new PassThrough();
    part.file.once("error", (error) => file.destroy(error));
    part.file.pipe(file);
    let result: T;
    try {
      result = await handle({ key, preview: fields.preview, onClash: fields.onClash, file });
    } catch (error) {
      part.file.unpipe(file);
      await drain(part).catch((drainError: unknown) => {
        process.stderr.write(`import upload drain after ${String(error)} failed: ${String(drainError)}\n`);
      });
      throw error;
    }
    part.file.unpipe(file);
    await drain(part);
    return result;
  }
  throw invalidUpload("the import body holds no file part");
}
