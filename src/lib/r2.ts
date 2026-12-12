import { createWriteStream } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  S3Client,
  UploadPartCommand,
  type Part,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * DEC-050 ③ 영상 편집: the customer's original clips (up to 4 GB each, often 25 GB a trip) live in Cloudflare R2,
 * bucket sayandkeep-clips (private, no egress fees), not in Vercel Blob.
 *   R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY — a token scoped to that bucket (Object Read & Write). Never in files.
 *   R2_ENDPOINT (the account's S3 endpoint) · R2_BUCKET (default sayandkeep-clips)
 * The browser sends 8 MB parts straight to R2 with links signed here; the server finishes the upload by listing
 * the parts itself, so the browser never has to read ETags.
 * Keys are "r2_<projectId>/<file>" — storage.ts sends any key with that folder here.
 */
export const R2_PREFIX = "r2_";
export const isR2Key = (key: string) => key.startsWith(R2_PREFIX);
export const usesR2 = () => Boolean(process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_ENDPOINT);
const bucket = () => process.env.R2_BUCKET || "sayandkeep-clips";

let client: S3Client | null = null;
function s3() {
  if (!usesR2()) throw new Error("R2 is not set up");
  client ??= new S3Client({
    region: "auto",
    endpoint: process.env.R2_ENDPOINT,
    credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! },
    // Tim 2026-12-12 (아이폰에서 고른 영상이 안 올라감): this SDK version puts a checksum into every signed link by
    // default — for a part link it is the checksum of an EMPTY body (x-amz-checksum-crc32=AAAAAA==), so the real
    // 8 MB part the phone sends never matches and every part is refused. Checksums only when an operation needs one.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return client;
}

export async function r2Start(key: string, contentType: string) {
  const r = await s3().send(new CreateMultipartUploadCommand({ Bucket: bucket(), Key: key, ContentType: contentType }));
  if (!r.UploadId) throw new Error("R2 gave no upload id");
  return r.UploadId;
}

/** Parts already in R2 for an unfinished upload (to go on after a break), or null when the upload is gone. */
export async function r2Parts(key: string, uploadId: string): Promise<Part[] | null> {
  const parts: Part[] = [];
  let marker: string | undefined;
  try {
    for (;;) {
      const r = await s3().send(new ListPartsCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, PartNumberMarker: marker }));
      parts.push(...(r.Parts ?? []));
      if (!r.IsTruncated) break;
      marker = r.NextPartNumberMarker;
    }
    return parts;
  } catch (e) {
    if ((e as { name?: string }).name === "NoSuchUpload") return null;
    throw e;
  }
}

/** Links (2 hours) for the browser to PUT each part. */
export async function r2SignParts(key: string, uploadId: string, numbers: number[]) {
  return Promise.all(
    numbers.map(async (n) => ({ n, url: await getSignedUrl(s3(), new UploadPartCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, PartNumber: n }), { expiresIn: 7200 }) })),
  );
}

/** All parts there → one object. Returns its size. */
export async function r2Finish(key: string, uploadId: string, partCount: number) {
  const parts = ((await r2Parts(key, uploadId)) ?? []).filter((p) => p.PartNumber && p.PartNumber <= partCount).sort((a, b) => a.PartNumber! - b.PartNumber!);
  if (parts.length !== partCount || parts.some((p, i) => p.PartNumber !== i + 1)) return { ok: false as const, have: parts.length };
  await s3().send(
    new CompleteMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.PartNumber, ETag: p.ETag })) } }),
  );
  return { ok: true as const, size: (await r2Info(key))?.size ?? 0 };
}

export async function r2Abort(key: string, uploadId: string) {
  await s3().send(new AbortMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId })).catch(() => {});
}

export async function r2Info(key: string) {
  try {
    const h = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return { size: Number(h.ContentLength ?? 0), contentType: h.ContentType ?? "" };
  } catch {
    return null;
  }
}

export async function r2Load(key: string) {
  const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  return Buffer.from(await r.Body!.transformToByteArray());
}

/** Download to a file without holding it in memory (a 4 GB clip on the worker). */
export async function r2Download(key: string, to: string) {
  await mkdir(path.dirname(to), { recursive: true });
  const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  const part = `${to}.part`;
  await pipeline(r.Body as Readable, createWriteStream(part));
  await rename(part, to);
}

export async function r2Remove(key: string) {
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

export async function r2SignedGet(key: string, minutes = 60) {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: minutes * 60 });
}

/**
 * Tim 2026-12-12 (Google 포토에서 가져오기): copy a download straight into R2 without holding it in memory —
 * equal parts (R2 wants every part but the last the same size), up to 3 in flight. Returns the size.
 * Stops (and throws "too big") past maxBytes; any failure aborts the upload so nothing half-made is left.
 */
export async function r2PutStream(key: string, contentType: string, body: ReadableStream<Uint8Array>, partBytes: number, maxBytes: number) {
  const uploadId = await r2Start(key, contentType);
  const done: { PartNumber: number; ETag?: string }[] = [];
  const flying = new Set<Promise<void>>();
  let n = 0;
  let total = 0;
  let failed: unknown = null;
  const send = async (data: Buffer) => {
    const num = ++n;
    const p = s3()
      .send(new UploadPartCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, PartNumber: num, Body: data, ContentLength: data.length }))
      .then((r) => void done.push({ PartNumber: num, ETag: r.ETag }))
      .catch((e) => {
        failed ??= e;
      })
      .finally(() => flying.delete(p));
    flying.add(p);
    if (flying.size >= 3) await Promise.race(flying);
    if (failed) throw failed;
  };
  try {
    let buf: Buffer[] = [];
    let have = 0;
    const reader = body.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("too big");
      }
      buf.push(Buffer.from(value));
      have += value.length;
      while (have >= partBytes) {
        const all = Buffer.concat(buf);
        await send(all.subarray(0, partBytes));
        const rest = all.subarray(partBytes);
        buf = rest.length ? [rest] : [];
        have = rest.length;
      }
    }
    if (have > 0) await send(Buffer.concat(buf));
    await Promise.all(flying);
    if (failed) throw failed;
    if (!total) throw new Error("empty");
    if (done.length !== n) throw new Error("a part is missing");
    done.sort((a, b) => a.PartNumber - b.PartNumber);
    await s3().send(new CompleteMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, MultipartUpload: { Parts: done } }));
    return total;
  } catch (e) {
    await Promise.allSettled(flying);
    await r2Abort(key, uploadId);
    throw e;
  }
}
