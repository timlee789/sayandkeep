import test from "node:test";
import assert from "node:assert/strict";
import { captionScreens, motion, sceneSeconds } from "./pictureVideo";

const C06_6 = "부모님은 조금 더 도움을 줘야 하지만 그래도 아내와 아이들과는 비교되지 않는다. 버는 돈을 누구의 눈치를 보지 않고 내가 나를 위해 사용할 수 있다.";
const C06_12 = "이건 노예 근성인가? 참 내가 한심하게 느껴진다. 이런 자유를 주어도 이런 풍요를 주어도 감사하기는커녕 이제 마음이 비었으니 채워달라고 떼를 쓰는 어린아이 같다.";

test("a scene with a voice lasts as long as the voice, not as long as it was planned", () => {
  // C06 scene 12: planned 20 s, 15.7 s of voice → 4.3 s of nothing at the end
  assert.ok(sceneSeconds({ planned: 20, voice: 15.7 }) <= 16);
  assert.ok(sceneSeconds({ planned: 5, voice: 15.7 }) >= 15.7);
  assert.equal(sceneSeconds({ planned: 10, voice: 0.8 }), 2.5); // never a flash
});

test("a scene without a voice is short", () => {
  assert.equal(sceneSeconds({ planned: 4, voice: 0, card: true }), 3);
  assert.equal(sceneSeconds({ planned: 12, voice: 0 }), 5);
});

test("the caption screens keep every word, at most 2 lines each, one after another over the voice", () => {
  for (const text of [C06_6, C06_12, "자유롭다.", "가".repeat(80)]) {
    const s = captionScreens(text, 16);
    assert.equal(s.flatMap((x) => x.lines).join("").replace(/\s/g, ""), text.replace(/\s/g, ""));
    assert.ok(s.every((x) => x.lines.length <= 2 && x.lines.every((l) => l.length <= 26)), JSON.stringify(s));
    assert.equal(s[0].from, 0);
    assert.equal(s[s.length - 1].to, 16);
    s.slice(1).forEach((x, k) => assert.equal(x.from, s[k].to));
  }
  assert.deepEqual(captionScreens("  ", 5), []);
});

/** zoom and place of the frame at time t, as ffmpeg reckons them */
const at = (m: ReturnType<typeof motion>, p: number) => {
  const f = (e: string) => Number(new Function("p", "sin", "PI", `return ${e}`)(p, Math.sin, Math.PI));
  return { z: f(m.z), x: f(m.x), y: f(m.y) };
};

test("every picture keeps moving to its end, inside the picture, and neighbours move differently", () => {
  for (const sec of [2.5, 6, 9, 15, 20])
    for (let i = 0; i < 4; i++) {
      const m = motion(i, sec);
      for (let k = 0; k < 10; k++) {
        const a = at(m, k / 10), b = at(m, (k + 1) / 10);
        for (const v of [a, b]) assert.ok(v.z >= 0.9999 && v.z <= 1.3 && v.x >= -1e-9 && v.x <= 1 + 1e-9 && v.y >= 0 && v.y <= 1, `${i} ${sec} ${JSON.stringify(v)}`);
        // how far the frame's left edge, right edge or size moves, in 1920 px, per second
        const edge = (v: typeof a) => [(1 - 1 / v.z) * v.x * 1920, ((1 - 1 / v.z) * v.x + 1 / v.z) * 1920];
        const [l0, r0] = edge(a), [l1, r1] = edge(b);
        assert.ok(Math.max(Math.abs(l1 - l0), Math.abs(r1 - r0)) / (sec / 10) > 5, `stands still: ${i} ${sec} at ${k}`);
      }
    }
  assert.notDeepEqual(motion(0, 8), motion(1, 8));
  assert.notDeepEqual(motion(1, 8), motion(2, 8));
});
