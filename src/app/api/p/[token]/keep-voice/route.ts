import { NextResponse } from "next/server";
import { resolveToken } from "@/lib/access";
import { transcribeTelling } from "@/lib/transcribe";
import { KEEP } from "@/lib/keep/rules";
import { keepKey, keepSignedPut } from "@/lib/keep/store";
import { registerKeepVoice } from "@/lib/keep/story";

// A 15-minute take is transcribed inside the POST.
export const maxDuration = 300;

const bad = (error: string, status: number) => NextResponse.json({ error }, { status });

/** The customer's own link, on a keep story that is still being told. */
async function theStory(token: string) {
  const found = await resolveToken(token);
  if (!found) return { error: bad("링크를 쓸 수 없습니다.", 404) };
  if (found.participant.role !== "subject") return { error: bad("이 링크로는 올릴 수 없습니다.", 403) };
  if (found.project.service !== KEEP || found.project.status !== "telling") return { error: bad("지금은 녹음을 받을 수 없어요. 화면을 새로 열어 주세요.", 409) };
  return { project: found.project, participant: found.participant };
}

/** GET ?type=<mime> → a link for the browser to PUT the recording straight into keep storage. */
export async function GET(request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const s = await theStory(token);
  if ("error" in s) return s.error;
  const type = new URL(request.url).searchParams.get("type") ?? "";
  if (!type.startsWith("audio/")) return bad("녹음 형식을 알 수 없어요.", 400);
  let key: string;
  try {
    key = keepKey(s.project.id, type);
  } catch {
    return bad("이 형식의 녹음은 받을 수 없어요.", 400);
  }
  try {
    return NextResponse.json({ url: await keepSignedPut(key, type.split(";")[0].trim()), key });
  } catch {
    return bad("녹음을 보관할 곳을 열지 못했어요. 잠시 뒤 다시 해 주세요.", 503);
  }
}

/** POST { key, duration, type } after the PUT → the Telling, then the words written down. */
export async function POST(request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const s = await theStory(token);
  if ("error" in s) return s.error;
  const body = (await request.json().catch(() => null)) as { key?: unknown; duration?: unknown; type?: unknown } | null;
  if (!body || typeof body.key !== "string" || typeof body.type !== "string") return bad("보내신 내용을 알 수 없어요.", 400);
  let r;
  try {
    r = await registerKeepVoice(s.project.id, s.participant.id, body.key, body.type, Number(body.duration ?? 0));
  } catch {
    return bad("녹음을 확인하지 못했어요. 한 번 더 눌러 주세요.", 503);
  }
  if ("error" in r) return bad(r.error, r.status);
  // The recording is kept whatever happens next; a failed or empty transcript is handled on the screen later.
  const text = await transcribeTelling(r.tellingId);
  return NextResponse.json({ ok: true, text: text ?? null });
}
