import { db } from "./db";
import { loadFile } from "./storage";

/**
 * Speech-to-text. Claude reads text, images and PDFs but not audio, so a
 * separate service turns the customer's voice into text first; Claude then
 * listens to that text (guide.ts).
 *
 * The provider is chosen with STT_PROVIDER so services can be compared on
 * real recordings before one is picked (design v3 §4). Keys live only in .env.
 */
export type SttProvider = "openai" | "elevenlabs";

export const STT_PROVIDERS: SttProvider[] = ["openai", "elevenlabs"];

const DEFAULT_MODEL: Record<SttProvider, string> = {
  openai: "gpt-4o-transcribe",
  elevenlabs: "scribe_v1",
};

const KEY_ENV: Record<SttProvider, string> = {
  openai: "OPENAI_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
};

// Helps the service with names, places and the slow speech of older speakers.
const HINT = "어르신이 가족에게 남기고 싶은 자기 인생 이야기를 한국어로 편하게 말하는 녹음입니다.";

/** STT_PROVIDER if set; otherwise the only service that has a key. */
export function configuredProvider(): SttProvider | null {
  const p = (process.env.STT_PROVIDER ?? "").trim().toLowerCase() as SttProvider;
  if (STT_PROVIDERS.includes(p)) return process.env[KEY_ENV[p]] ? p : null;
  const withKey = STT_PROVIDERS.filter((x) => process.env[KEY_ENV[x]]);
  return withKey.length === 1 ? withKey[0] : null;
}

export function hasKey(p: SttProvider): boolean {
  return Boolean(process.env[KEY_ENV[p]]);
}

function extFor(mime: string): string {
  if (mime.includes("mp4") || mime.includes("m4a")) return "m4a";
  if (mime.includes("mpeg")) return "mp3";
  return "webm";
}

async function callProvider(p: SttProvider, audio: Buffer, mime: string): Promise<{ text: string; model: string; unsure?: Unsure[] }> {
  const model = process.env.STT_MODEL || DEFAULT_MODEL[p];
  const key = process.env[KEY_ENV[p]]!;
  const file = new Blob([new Uint8Array(audio)], { type: mime.split(";")[0] });
  const form = new FormData();
  form.append("file", file, `voice.${extFor(mime)}`);

  let res: Response;
  if (p === "openai") {
    form.append("model", model);
    form.append("language", "ko");
    form.append("prompt", HINT);
    form.append("response_format", "json");
    // v9 (DEC-014): ask how sure the service was about each piece, to find words it may have misheard.
    if (model.startsWith("gpt-4o")) form.append("include[]", "logprobs");
    res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
  } else {
    form.append("model_id", model);
    res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": key },
      body: form,
    });
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`${p} ${res.status}: ${body}`);
  }
  const json = (await res.json()) as { text?: string; logprobs?: { token: string; logprob: number }[] };
  const text = (json.text ?? "").trim();
  return { text, model, unsure: unsurePieces(text, json.logprobs) };
}

export type Unsure = { t: string; p: number; at: number }; // piece, probability, character position in the text

/** Pieces the service was not sure about (probability under 0.5), with where they are in the text. */
function unsurePieces(text: string, logprobs?: { token: string; logprob: number }[]): Unsure[] | undefined {
  if (!logprobs?.length) return undefined;
  const out: Unsure[] = [];
  let at = 0;
  for (const lp of logprobs) {
    const p = Math.exp(lp.logprob);
    const piece = lp.token.trim();
    const found = piece ? text.indexOf(piece, Math.max(0, at - 2)) : -1;
    if (found >= 0) at = found + piece.length;
    if (piece && /[\p{L}\p{N}]/u.test(piece) && p < 0.5) out.push({ t: piece, p: Math.round(p * 100) / 100, at: found >= 0 ? found : at });
  }
  return out;
}

/** Transcribe one stored file with one provider. Used by the comparison script too. */
export async function transcribeBuffer(p: SttProvider, audio: Buffer, mime: string) {
  return callProvider(p, audio, mime);
}

/**
 * Turn one voice telling into text. Never throws: on any failure the voice
 * stays saved, the customer is not blocked, and Tim sees it in the admin screen.
 */
export async function transcribeTelling(tellingId: string, provider = configuredProvider()): Promise<string | null> {
  const telling = await db.telling.findUnique({ where: { id: tellingId } });
  if (!telling?.audioPath) return null;
  const key = `transcribe:${tellingId}:${Date.now()}`;

  if (!provider) {
    await db.job.create({
      data: {
        projectId: telling.projectId,
        type: "transcribe",
        key,
        status: "fallback",
        error: "no speech-to-text service configured",
        audioSeconds: telling.durationSec,
      },
    });
    return null;
  }

  try {
    const audio = await loadFile(telling.audioPath);
    const { text, model, unsure } = await callProvider(provider, audio, telling.audioMime ?? "audio/webm");
    await db.job.create({
      data: {
        projectId: telling.projectId,
        type: "transcribe",
        key,
        status: text ? "done" : "failed",
        model: `${provider}:${model}`,
        audioSeconds: telling.durationSec,
        error: text ? null : "empty transcript",
      },
    });
    if (!text) return null;
    await db.telling.update({
      where: { id: tellingId },
      data: { text, transcribed: true, sttProvider: provider, ...(unsure ? { words: unsure } : {}) },
    });
    return text;
  } catch (error) {
    await db.job.create({
      data: {
        projectId: telling.projectId,
        type: "transcribe",
        key,
        status: "failed",
        model: provider,
        audioSeconds: telling.durationSec,
        error: error instanceof Error ? error.message.slice(0, 300) : "unknown error",
      },
    });
    return null;
  }
}

// --- DEC-042 D2: word times ------------------------------------------------------------

/** One heard word and when it was said (seconds from the start of the recording). */
export type Word = { w: string; s: number; e: number };

/**
 * The words of a recording with their times, to cut it per scene (the customer's first recording, or one
 * 30-second reading). OpenAI whisper-1 (verbose_json, word times; about $0.006 a minute) or, without an
 * OpenAI key, ElevenLabs scribe_v1 (word times by default). Null when no service has a key; throws on errors.
 */
export async function wordTimes(audio: Buffer, mime: string): Promise<{ text: string; words: Word[]; model: string } | null> {
  const p: SttProvider | null = hasKey("openai") ? "openai" : hasKey("elevenlabs") ? "elevenlabs" : null;
  if (!p) return null;
  const file = new Blob([new Uint8Array(audio)], { type: mime.split(";")[0] });
  const form = new FormData();
  form.append("file", file, `voice.${extFor(mime)}`);
  let res: Response;
  const model = p === "openai" ? "whisper-1" : "scribe_v1";
  if (p === "openai") {
    form.append("model", model);
    form.append("language", "ko");
    form.append("prompt", HINT);
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "word");
    res = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: form });
  } else {
    form.append("model_id", model);
    form.append("language_code", "ko");
    form.append("timestamps_granularity", "word");
    res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY! }, body: form });
  }
  if (!res.ok) throw new Error(`${p} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json()) as { text?: string; words?: { word?: string; text?: string; start: number; end: number; type?: string }[] };
  const words = (json.words ?? [])
    .filter((x) => !x.type || x.type === "word")
    .map((x) => ({ w: (x.word ?? x.text ?? "").trim(), s: Number(x.start), e: Number(x.end) }))
    .filter((x) => x.w && Number.isFinite(x.s) && Number.isFinite(x.e));
  return { text: (json.text ?? "").trim(), words, model: `${p}:${model}` };
}
