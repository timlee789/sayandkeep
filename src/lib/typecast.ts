import { voiceOf } from "./voices";

/**
 * Typecast text-to-speech (the narrator voices of src/lib/voices.ts). The key is read only from
 * TYPECAST_API_KEY in the worker's environment (.env.worker); it is never written anywhere.
 * Each call uses Typecast credits.
 */
export const typecastReady = () => Boolean(process.env.TYPECAST_API_KEY);

/** One narration as mp3. Throws on an API error; null without a key. */
export async function typecastSpeak(text: string, voiceKey: string | null): Promise<Buffer | null> {
  const key = process.env.TYPECAST_API_KEY;
  if (!key) return null;
  const v = voiceOf(voiceKey) ?? voiceOf("f05")!;
  const voiceId = v.typecast.split(" ").pop()!;
  const res = await fetch("https://api.typecast.ai/v1/text-to-speech", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-KEY": key },
    body: JSON.stringify({
      voice_id: voiceId,
      text,
      model: "ssfm-v30",
      language: "kor",
      prompt: { emotion_type: "preset", emotion_preset: "normal", emotion_intensity: 1 },
      output: { audio_format: "mp3", target_lufs: -16 },
    }),
  });
  if (!res.ok) throw new Error(`typecast ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return Buffer.from(await res.arrayBuffer());
}
