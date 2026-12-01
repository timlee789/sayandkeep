import Link from "next/link";
import { Shell } from "@/components/v9/Shell";

/** H1 — the first page. Open to everyone: no login, no AI, no database (DEC-017). */
export default function Home() {
  return (
    <Shell
      who="SayAndKeep"
      foot={
        <>
          <Link className="k-btn k-primary" href="/start">
            시작하기
          </Link>
          <Link className="k-link" style={{ textAlign: "center" }} href="/start?back=1">
            이미 시작하셨나요? 이어서 하기
          </Link>
        </>
      }
    >
      <h1 className="k-hero">
        말씀하시면,
        <br />
        영상으로 남겨 드려요
      </h1>
      <p>살아오신 이야기, 하고 싶은 말을 말씀만 하시면 글로 다듬고 YouTube 영상으로 만들어 드려요.</p>
      <div className="k-stack" style={{ marginTop: 16 }}>
        <Link className="k-btn k-white" href="/demo">
          👆 견본으로 눌러 보기
        </Link>
        <Link className="k-btn k-white" href="/how">
          어떻게 만드나요?
        </Link>
        <Link className="k-btn k-white" href="/price">
          가격은요?
        </Link>
      </div>
    </Shell>
  );
}
