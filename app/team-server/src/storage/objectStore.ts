// Profile archives live in S3-compatible storage (spec 2.2, D1). Bytes move
// between the core and the store through presigned URLs; the server only signs,
// checks and deletes. Path-style addressing keeps MinIO working without DNS.
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const PRESIGN_SECONDS = 15 * 60;
const DELETE_BATCH = 1000;

export interface S3Settings {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
}

export interface ObjectHead {
  sizeBytes: number;
}

export interface ObjectStore {
  readonly bucket: string;
  ensureBucket(): Promise<void>;
  presignPut(key: string, sizeBytes: number): Promise<string>;
  presignGet(key: string): Promise<string>;
  head(key: string): Promise<ObjectHead | null>;
  delete(keys: string[]): Promise<void>;
}

function isNotFound(error: unknown): boolean {
  return error instanceof S3ServiceException && (error.$metadata.httpStatusCode === 404 || error.name === "NotFound");
}

export function createObjectStore(s3: S3Settings): ObjectStore {
  const client = new S3Client({
    endpoint: s3.endpoint,
    region: s3.region ?? "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey },
    // A default checksum would sign the checksum of an empty body into each
    // presigned PUT, and the real upload would then fail.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const Bucket = s3.bucket;

  return {
    bucket: Bucket,
    async ensureBucket() {
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
      } catch (error) {
        if (!isNotFound(error)) throw new Error(`object store: bucket ${Bucket} check failed`, { cause: error });
        await client.send(new CreateBucketCommand({ Bucket }));
      }
    },
    presignPut(key, sizeBytes) {
      return getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentLength: sizeBytes }), {
        expiresIn: PRESIGN_SECONDS,
      });
    },
    presignGet(key) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: PRESIGN_SECONDS });
    },
    async head(key) {
      try {
        const answer = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { sizeBytes: answer.ContentLength ?? 0 };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw new Error(`object store: head of ${key} failed`, { cause: error });
      }
    },
    async delete(keys) {
      for (let start = 0; start < keys.length; start += DELETE_BATCH) {
        const batch = keys.slice(start, start + DELETE_BATCH);
        const answer = await client.send(
          new DeleteObjectsCommand({ Bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
        );
        const failed = answer.Errors ?? [];
        if (failed.length > 0) {
          throw new Error(`object store: ${failed.length} deletes failed, first ${failed[0]?.Key}: ${failed[0]?.Code}`);
        }
      }
    },
  };
}
