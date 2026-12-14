"use client";

import Link from "next/link";

/**
 * Tim 2026-12-11: when a screen breaks (for example a page opened before a new version of the site went up, whose
 * button can no longer reach the server), the customer gets plain words and one button instead of an English error.
 */
export default function Error() {
  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: "80px 24px", textAlign: "center" }}>
      {/* A3 (Tim 2026-12-13): also shown when a button could not be done (its reason is hidden in production) */}
      <h1 style={{ fontSize: 26 }}>하시던 것을 마치지 못했어요</h1>
      <p style={{ fontSize: 19, lineHeight: 1.6 }}>잠깐 연결이 끊겼거나, 지금 단계에서는 할 수 없는 일이었어요. 아래 단추를 누르면 하시던 곳으로 돌아가요. 하신 것은 저장돼 있어요.</p>
      <p style={{ fontSize: 17, lineHeight: 1.6, color: "#57534e" }}>계속 안 되면 화면 위 [도움]을 눌러 알려 주세요.</p>
      <button type="button" className="k-btn k-primary" style={{ marginTop: 16 }} onClick={() => location.reload()}>화면 새로 열기</button>
      <p style={{ marginTop: 24 }}><Link href="/?home=1">홈으로</Link></p>
    </main>
  );
}
