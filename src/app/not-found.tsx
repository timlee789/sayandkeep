/** Tim 2026-12-11: a page that is not there says so in Korean, with the way back. */
import Link from "next/link";
export default function NotFound() {
  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: "80px 24px", textAlign: "center" }}>
      <h1 style={{ fontSize: 26 }}>찾는 화면이 없어요</h1>
      <p style={{ fontSize: 19, lineHeight: 1.6 }}>주소가 바뀌었을 수 있어요. 홈에서 [이어서 하기]를 눌러 주세요.</p>
      <Link className="k-btn k-primary" href="/?home=1" style={{ marginTop: 16 }}>홈으로</Link>
    </main>
  );
}
