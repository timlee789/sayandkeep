/**
 * Compare speech-to-text services on real recordings before choosing one.
 *
 *   npm run stt:compare -- path/to/recording1.m4a path/to/recording2.webm
 *
 * Runs every service whose key is in .env (OPENAI_API_KEY, ELEVENLABS_API_KEY)
 * and writes the results side by side to stt-compare-<time>.md so Tim can
 * read them against the recording. Each run costs a little money per minute.
 */
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { STT_PROVIDERS, hasKey, transcribeBuffer } from "../src/lib/transcribe";

const MIME: Record<string, string> = {
  ".m4a": "audio/mp4",
  ".mp4": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".webm": "audio/webm",
  ".wav": "audio/wav",
};

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.log("사용법: npm run stt:compare -- 녹음파일1 녹음파일2 ...");
    process.exit(1);
  }
  const providers = STT_PROVIDERS.filter(hasKey);
  if (!providers.length) {
    console.log("비교할 서비스 키가 .env에 없습니다 (OPENAI_API_KEY, ELEVENLABS_API_KEY).");
    process.exit(1);
  }

  const lines: string[] = [`# 음성 → 글 비교 (${new Date().toISOString()})`, ""];
  for (const file of files) {
    const mime = MIME[path.extname(file).toLowerCase()] ?? "audio/webm";
    const audio = await readFile(file);
    lines.push(`## ${path.basename(file)}`, "");
    for (const p of providers) {
      const started = Date.now();
      try {
        const { text, model } = await transcribeBuffer(p, audio, mime);
        const sec = ((Date.now() - started) / 1000).toFixed(1);
        lines.push(`### ${p} (${model}) — ${sec}초`, "", text || "(빈 결과)", "");
        console.log(`${path.basename(file)} · ${p}: ${sec}초, ${text.length}자`);
      } catch (e) {
        lines.push(`### ${p} — 실패`, "", String(e instanceof Error ? e.message : e), "");
        console.log(`${path.basename(file)} · ${p}: 실패`);
      }
    }
  }
  const out = `stt-compare-${Date.now()}.md`;
  await writeFile(out, lines.join("\n"));
  console.log(`결과: ${out}`);
}

main();
