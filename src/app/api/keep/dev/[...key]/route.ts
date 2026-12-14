import { NextResponse } from "next/server";
import { isKeepKey, keepInfo, keepLoad, keepPut } from "@/lib/keep/store";

/**
 * Development only: stands in for the R2 signed links when no R2_KEEP_* keys are set (files go to local disk).
 * Never on Vercel.
 */
export const runtime = "nodejs";

function keyOf(parts: string[]): string | null {
  if (process.env.VERCEL) return null;
  const key = parts.join("/");
  if (!isKeepKey(key) || key.includes("..") || key.includes("\\") || key.startsWith("/")) return null;
  return key;
}

const notFound = () => new NextResponse("Not found", { status: 404 });

export async function PUT(req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  const key = keyOf((await ctx.params).key);
  if (!key) return notFound();
  try {
    await keepPut(key, new Uint8Array(await req.arrayBuffer()), req.headers.get("content-type") || "application/octet-stream");
  } catch {
    return notFound();
  }
  return new NextResponse(null, { status: 200 });
}

export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  const key = keyOf((await ctx.params).key);
  if (!key) return notFound();
  try {
    const info = await keepInfo(key);
    if (!info) return notFound();
    const body = await keepLoad(key);
    return new NextResponse(new Uint8Array(body), { headers: { "content-type": info.contentType || "application/octet-stream", "cache-control": "private, no-store" } });
  } catch {
    return notFound();
  }
}
