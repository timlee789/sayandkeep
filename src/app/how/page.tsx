import Link from "next/link";
import { Shell } from "@/components/v9/Shell";

const HOW = [
  ["이야기", "주제를 말씀하시고 편하게 이야기하세요."],
  ["글 다듬기", "말씀이 글이 돼요. 그대로 쓰시거나 AI가 다듬어 드려요."],
  ["장면", "장면마다 사진이나 그림을 정해요."],
  ["영상", "영상을 보시고 YouTube에 올려요."],
];

/** H2 — how it works. Open to everyone. */
export default function How() {
  return (
    <Shell who="SayAndKeep" back="/" foot={<Link className="k-btn k-primary" href="/start">시작하기</Link>}>
      <h1>이렇게 만들어요</h1>
      {HOW.map(([t, b], i) => (
        <div key={t} className="k-howstep">
          <span className="n">{i + 1}</span>
          <div>
            <b>{t}</b>
            <p className="k-mute" style={{ margin: 0 }}>{b}</p>
          </div>
        </div>
      ))}
      <p className="k-mute" style={{ marginTop: 12 }}>몇 번에 나눠 하셔도 돼요. 멈췄다가 이어서 할 수 있어요.</p>
      <Link className="k-btn k-white" href="/demo" style={{ flexDirection: "column", gap: 0 }}>
        👆 견본으로 눌러 보기
        <span className="k-small" style={{ fontWeight: 600 }}>로그인 없이, 돈 들지 않아요</span>
      </Link>
      <Link className="k-link" href="/" style={{ display: "block", textAlign: "center", marginTop: 14 }}>처음으로</Link>
    </Shell>
  );
}
