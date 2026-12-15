import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { bookTitle, real } from "./rules";

/**
 * 말씀만 하세요 (keep): the transcript PDF of a kept story and the collected book. Pure — no DB, no storage.
 * A5 portrait, Noto Serif KR (OFL; converted to TrueType outlines as "SayAndKeep Serif KR") embedded as a subset so the file stays small and looks the same everywhere.
 */
/** owner: "" when there is no real name (nothing then prints a name). */
export type KeepStory = { owner: string; title: string; keptAt: Date; seconds: number; paragraphs: string[] };

const W = 419.53;
const H = 595.28;
const MX = 48;
const TOP = 56;
const BOTTOM = 62;
const BODY = 11.5;
const LEAD = 20;
const PARA_GAP = 8;
const INK = rgb(0.13, 0.12, 0.11);
const SOFT = rgb(0.45, 0.42, 0.38);

let fontBytes: Promise<Buffer> | null = null;
function loadFont() {
  fontBytes ??= readFile(path.join(process.cwd(), "assets/fonts/SayAndKeepSerifKR-Regular.ttf")).catch((e) => {
    fontBytes = null;
    throw e;
  });
  return fontBytes;
}

/** Break at spaces; only a word longer than the width is cut (by characters). Empty text gives []. */
export function wrapLines(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (measure(next) <= width) {
      cur = next;
      continue;
    }
    if (cur) lines.push(cur);
    cur = "";
    if (measure(word) <= width) {
      cur = word;
      continue;
    }
    let piece = "";
    for (const ch of Array.from(word)) {
      if (piece && measure(piece + ch) > width) {
        lines.push(piece);
        piece = "";
      }
      piece += ch;
    }
    cur = piece;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** "2026년 12월 14일" in New York time. */
function dateKo(d: Date): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}년 ${g("month")}월 ${g("day")}일`;
}

const minutes = (sec: number) => `${Math.max(1, Math.round(sec / 60))}분`;

type Ctx = { doc: PDFDocument; font: PDFFont };

async function newDoc(): Promise<Ctx> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await loadFont(), { subset: true });
  return { doc, font };
}

function footer({ font }: Ctx, page: PDFPage, s: KeepStory) {
  const t = `SayAndKeep에 간직한 이야기 · ${dateKo(s.keptAt)}`;
  const size = 8;
  page.drawText(t, { x: (W - font.widthOfTextAtSize(t, size)) / 2, y: 30, size, font, color: SOFT });
}

/** The line under the title. Without a real name: no name at all. */
export const metaLine = (s: Pick<KeepStory, "owner" | "keptAt" | "seconds">): string =>
  `${real(s.owner) ? `${real(s.owner)}님이 ` : ""}말씀하신 날 ${dateKo(s.keptAt)} · ${minutes(s.seconds)}`;

/** Draws one story from a new page; returns the index of its first page. */
function drawStory(ctx: Ctx, s: KeepStory): number {
  const { doc, font } = ctx;
  const first = doc.getPageCount();
  const width = W - 2 * MX;
  const measure = (t: string, size: number) => font.widthOfTextAtSize(t, size);
  let page = doc.addPage([W, H]);
  footer(ctx, page, s);
  let y = H - TOP;

  for (const line of wrapLines(s.title, width, (t) => measure(t, 18))) {
    y -= 26;
    page.drawText(line, { x: MX, y, size: 18, font, color: INK });
  }
  y -= 20;
  page.drawText(metaLine(s), { x: MX, y, size: 9, font, color: SOFT });
  y -= 14;
  page.drawLine({ start: { x: MX, y }, end: { x: W - MX, y }, thickness: 0.5, color: SOFT });
  y -= 10;

  for (const para of s.paragraphs) {
    for (const raw of para.split(/\n+/)) {
      const lines = wrapLines(raw, width, (t) => measure(t, BODY));
      for (const line of lines) {
        if (y - LEAD < BOTTOM) {
          page = doc.addPage([W, H]);
          footer(ctx, page, s);
          y = H - TOP + LEAD - 10;
        }
        y -= LEAD;
        page.drawText(line, { x: MX, y, size: BODY, font, color: INK });
      }
    }
    y -= PARA_GAP;
  }
  return first;
}

export async function makeStoryPdf(s: KeepStory): Promise<Uint8Array> {
  const ctx = await newDoc();
  ctx.doc.setTitle(s.title);
  drawStory(ctx, s);
  return ctx.doc.save();
}

const PER_TOC_PAGE = 20;

export async function makeBookPdf(b: { owner: string; family?: boolean; stories: KeepStory[]; /** how many titles (a title may have several parts); default: one per story */ titles?: number }): Promise<Uint8Array> {
  const ctx = await newDoc();
  const { doc, font } = ctx;
  const title = bookTitle(b.owner, !!b.family);
  doc.setTitle(title);

  const cover = doc.addPage([W, H]);
  const size = 26;
  cover.drawText(title, { x: Math.max(MX, (W - font.widthOfTextAtSize(title, size)) / 2), y: H / 2 + 20, size, font, color: INK });
  const sub = `이야기 ${b.titles ?? b.stories.length}편`;
  cover.drawText(sub, { x: (W - font.widthOfTextAtSize(sub, 10)) / 2, y: H / 2 - 12, size: 10, font, color: SOFT });

  const tocPages = Math.max(1, Math.ceil(b.stories.length / PER_TOC_PAGE));
  const toc: PDFPage[] = [];
  for (let i = 0; i < tocPages; i++) toc.push(doc.addPage([W, H]));

  const starts = b.stories.map((s) => drawStory(ctx, s) + 1);

  b.stories.forEach((s, i) => {
    const page = toc[Math.floor(i / PER_TOC_PAGE)];
    const row = i % PER_TOC_PAGE;
    if (row === 0) page.drawText("차례", { x: MX, y: H - TOP - 8, size: 16, font, color: INK });
    const y = H - TOP - 44 - row * 22;
    const num = String(starts[i]);
    const numW = font.widthOfTextAtSize(num, 10);
    let label = `${i + 1}. ${s.title}`;
    const max = W - 2 * MX - numW - 12;
    while (label.length > 1 && font.widthOfTextAtSize(label, 11) > max) label = label.slice(0, -1);
    if (label !== `${i + 1}. ${s.title}`) label = label.slice(0, -1) + "…";
    page.drawText(label, { x: MX, y, size: 11, font, color: INK });
    page.drawText(num, { x: W - MX - numW, y, size: 10, font, color: SOFT });
  });
  return doc.save();
}
