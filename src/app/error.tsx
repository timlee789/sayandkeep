"use client";

import Link from "next/link";

/**
 * Tim 2026-12-11: when a screen breaks (for example a page opened before a new version of the site went up, whose
 * button can no longer reach the server), the customer gets plain words and one button instead of an English error.
 */
export default function Error() {
  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: "80px 24px", textAlign: "center" }}>
      <h1 style={{ fontSize: 26 }}>화면을 새로 열어 주세요</h1>
      <p style={{ fontSize: 19, lineHeight: 1.6 }}>사이트가 방금 새로 바뀌었거나 잠깐 연결이 끊겼어요. 아래 단추를 누르면 하시던 곳으로 돌아가요.</p>
      <button type="button" className="k-btn k-primary" style={{ marginTop: 16 }} onClick={() => location.reload()}>화면 새로 열기</button>
      <p style={{ marginTop: 24 }}><Link href="/?home=1">홈으로</Link></p>
    </main>
  );
}
