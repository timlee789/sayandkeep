import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { wrapLines, makeStoryPdf, makeBookPdf, metaLine } from "./pdf";

test("wrapLines packs words and keeps them whole", () => {
  assert.deepEqual(wrapLines("가나다 라마바사 아자차카타파하", 10, (s) => s.length), ["가나다 라마바사", "아자차카타파하"]);
});

test("wrapLines cuts only a word longer than the width", () => {
  assert.deepEqual(wrapLines("가".repeat(12), 10, (s) => s.length), ["가".repeat(10), "가가"]);
  assert.deepEqual(wrapLines("나 " + "가".repeat(12) + " 다", 10, (s) => s.length), ["나", "가".repeat(10), "가가 다"]);
});

const long = "말씀 그대로 적어 두는 긴 이야기입니다. ".repeat(80).slice(0, 3000);
const story = (title = "어머니의 부산 피난길") => ({
  owner: "김영희",
  title,
  keptAt: new Date("2026-12-14T15:00:00Z"),
  seconds: 480,
  paragraphs: [long, long, long, long, long],
});

test("makeStoryPdf: a real PDF, several pages, subset font keeps it small", async () => {
  const bytes = await makeStoryPdf(story());
  assert.equal(Buffer.from(bytes.slice(0, 4)).toString(), "%PDF");
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 2);
  assert.ok(bytes.length < 1_500_000, `size ${bytes.length}`);
});

test("makeBookPdf: cover and contents, then each story on a new page", async () => {
  const one = await PDFDocument.load(await makeStoryPdf(story("하나")));
  const book = await makeBookPdf({ owner: "김영희", stories: [story("하나"), story("둘")] });
  const doc = await PDFDocument.load(book);
  assert.ok(doc.getPageCount() >= 2 * one.getPageCount() + 1);
  assert.ok(book.length < 1_500_000);
});

test("metaLine and book title: with no name nothing prints 나님, 님의 or 가족님", async () => {
  const noName = { ...story(), owner: "" };
  const line = metaLine(noName);
  assert.ok(line.startsWith("말씀하신 날 2026년 12월 14일"), line);
  for (const bad of ["나님", "님의", "가족님", "님이"]) assert.ok(!line.includes(bad), `${bad} in ${line}`);
  assert.equal(metaLine({ ...noName, owner: "고객" }), line);
  assert.ok(metaLine(story()).startsWith("김영희님이 말씀하신 날"));
  // the PDFs are made from such input without trouble
  const one = await PDFDocument.load(await makeStoryPdf(noName));
  assert.ok(one.getPageCount() >= 2);
  const book = await PDFDocument.load(await makeBookPdf({ owner: "", stories: [noName] }));
  assert.equal(book.getTitle(), "간직한 이야기");
  const fam = await PDFDocument.load(await makeBookPdf({ owner: "", family: true, stories: [noName] }));
  assert.equal(fam.getTitle(), "가족의 이야기");
});
