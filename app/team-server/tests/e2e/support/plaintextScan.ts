// The "server cannot read" scan of R106 and R215: every column of every row of
// every table, and every byte of every object in the bucket, searched for the
// test needles. A bytea column is searched as bytes, so no hex text hides a hit.
import { gzipSync } from "node:zlib";
import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import type { S3Settings } from "../../../src/storage/objectStore.ts";

export interface ScanHit {
  where: string;
  needle: string;
}

export interface BucketScan {
  hits: ScanHit[];
  objects: Array<{ key: string; sizeBytes: number; gzipRatio: number; gzipMagic: boolean }>;
}

function hitsIn(value: unknown, needles: string[], where: string): ScanHit[] {
  if (value === null || value === undefined) return [];
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === "string" ? value : JSON.stringify(value), "utf8");
  return needles.filter((needle) => bytes.includes(Buffer.from(needle, "utf8"))).map((needle) => ({ where, needle }));
}

export async function scanDatabase(db: pg.Pool, needles: string[]): Promise<{ hits: ScanHit[]; rows: number }> {
  const tables = await db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
  );
  const hits: ScanHit[] = [];
  let rows = 0;
  for (const { table_name: table } of tables.rows) {
    const result = await db.query<Record<string, unknown>>(`SELECT * FROM "${table.replaceAll('"', '""')}"`);
    rows += result.rows.length;
    for (const row of result.rows) {
      for (const [column, value] of Object.entries(row)) hits.push(...hitsIn(value, needles, `${table}.${column}`));
    }
  }
  return { hits, rows };
}

export async function scanBucket(s3: S3Settings, needles: string[]): Promise<BucketScan> {
  const client = new S3Client({
    endpoint: s3.endpoint,
    region: s3.region ?? "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey },
  });
  const scan: BucketScan = { hits: [], objects: [] };
  let token: string | undefined;
  try {
    do {
      const page = await client.send(new ListObjectsV2Command({ Bucket: s3.bucket, ContinuationToken: token }));
      for (const item of page.Contents ?? []) {
        const object = await client.send(new GetObjectCommand({ Bucket: s3.bucket, Key: item.Key! }));
        const bytes = Buffer.from(await object.Body!.transformToByteArray());
        scan.hits.push(...hitsIn(bytes, needles, `s3://${s3.bucket}/${item.Key}`));
        // Ciphertext does not compress; a plain or gzip-only archive does.
        scan.objects.push({
          key: item.Key!,
          sizeBytes: bytes.length,
          gzipRatio: bytes.length === 0 ? 1 : gzipSync(bytes).length / bytes.length,
          gzipMagic: bytes[0] === 0x1f && bytes[1] === 0x8b,
        });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  } finally {
    client.destroy();
  }
  return scan;
}
