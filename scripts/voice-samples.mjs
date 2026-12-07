// Tim 2026-12-06: the 성우 popup on 3 대본 녹음 plays a short sample per Typecast voice.
// This makes those samples with the Typecast API. The key is read only from the
// TYPECAST_API_KEY environment variable; it is never written to a file or printed.
//
//   node scripts/voice-samples.mjs list <out.json> [model]   → Korean-capable voices (no key in the file)
//   node scripts/voice-samples.mjs make <picks.json>         → public/voices/<key>.mp3 (uses Typecast credits)
//
// picks.json: [{ "key": "m01", "voice_id": "tc_…", "model": "ssfm-v30" }, …]

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const API = "https://api.typecast.ai";
const SAMPLE_LINE = "제 이야기를 들려 드릴게요. 그날 아침, 창밖으로 눈이 내리고 있었어요.";
const KEY = process.env.TYPECAST_API_KEY;
if (!KEY) {
  console.error("TYPECAST_API_KEY is not set.");
  process.exit(1);
}

async function fail(res, what) {
  let body = "";
  try {
    body = await res.text();
  } catch {}
  throw new Error(`${what}: HTTP ${res.status} ${body.slice(0, 300)}`);
}

async function list(out, model = "ssfm-v30") {
  const res = await fetch(`${API}/v3/voices?model=${encodeURIComponent(model)}&voice_type=original`, { headers: { "X-API-KEY": KEY } });
  if (!res.ok) await fail(res, "list voices");
  const voices = await res.json();
  await writeFile(out, JSON.stringify(voices, null, 2));
  console.log(`${voices.length} voices (${model}) → ${out}`);
}

async function make(picksFile) {
  const picks = JSON.parse(await readFile(picksFile, "utf8"));
  const dir = path.join(process.cwd(), "public", "voices");
  await mkdir(dir, { recursive: true });
  for (const p of picks) {
    const res = await fetch(`${API}/v1/text-to-speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-KEY": KEY },
      body: JSON.stringify({
        voice_id: p.voice_id,
        text: SAMPLE_LINE,
        model: p.model ?? "ssfm-v30",
        language: "kor",
        prompt: { emotion_type: "preset", emotion_preset: "normal", emotion_intensity: 1 },
        output: { audio_format: "mp3", target_lufs: -16 },
      }),
    });
    if (!res.ok) await fail(res, `make ${p.key}`);
    const file = path.join(dir, `${p.key}.mp3`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    console.log(`${p.key} ← ${p.voice_id} → ${path.relative(process.cwd(), file)}`);
  }
}

const [mode, arg, extra] = process.argv.slice(2);
try {
  if (mode === "list" && arg) await list(arg, extra);
  else if (mode === "make" && arg) await make(arg);
  else {
    console.error("usage: list <out.json> [model] | make <picks.json>");
    process.exit(1);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
