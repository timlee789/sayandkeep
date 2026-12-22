import { Suspense } from "react";
import Link from "next/link";
import { Opening, Shell } from "@/components/v9/Shell";
import { MAKER } from "@/components/v9/Promise";
import { helpEmail } from "@/lib/customer";
import { KEEP_FILES_DAYS } from "@/lib/texts";
import { CLIP_KEEP_DAYS } from "@/lib/clips/common";
import { DRAFT_DAYS } from "@/lib/drafts";
import { PHOTO_KEEP_DAYS } from "@/lib/hours";

/**
 * Tim 2026-12-12: 개인정보 안내 — what we take, what for, who else sees it, how long we keep it, how to have it removed.
 * Open to everyone (not behind the pilot code: see src/proxy.ts). Plain words, like 우리의 약속.
 * Keep it true to the code: the numbers come from the same constants the site uses.
 * NOTE for Tim: this is a plain-words notice for the pilot, not a lawyer's text. Have it checked before paid service.
 */
const UPDATED = "2026년 12월 22일";

function sections(email: string): [string, string[]][] {
  const ask = email ? `${email}로 이메일을 보내 주세요` : "화면 위의 [도움]으로 알려 주세요";
  return [
    [
      "받는 것",
      [
        "전화번호 — 들어오실 때와 문자로 알려 드릴 때만 써요.",
        "말씀하신 녹음과, 그것을 옮긴 글",
        "보내 주신 사진·영상 — 주인공 모습, 배경, 편집할 영상",
        "고르신 것 — 서비스, 길이, 목소리, 고치기 요청",
      ],
    ],
    [
      "쓰는 곳",
      [
        "고객님의 영상을 만드는 데만 써요. 광고에 쓰거나 다른 사람에게 팔지 않아요.",
        "고객님 영상이나 사진을 저희 홍보에 쓰려면 먼저 여쭙고, 허락하실 때만 써요.",
        "완성된 영상을 SayAndKeep YouTube 채널에 올릴 때도 따로 여쭙고, 허락하실 때만 올려요. 내려 달라고 하시면 내려요.",
      ],
    ],
    [
      "함께 일하는 곳",
      [
        "영상을 만들려면 아래 회사의 서비스를 써요. 필요한 만큼만 보내요.",
        "들어오실 때 확인 번호 문자: Telnyx. 전화번호를 보내요.",
        "녹음을 글로 옮기기: OpenAI 또는 ElevenLabs",
        "이야기 글·장면 정리, 사진 보고 주인공 모습 적기: Anthropic (Claude)",
        "성우 목소리를 고르시면 대본 글: Typecast",
        "도움 이메일: Google (Gmail). 답장을 준비할 때 Anthropic (Claude)도 써요.",
        "장면 그림·움직이는 장면: 저희 컴퓨터, 또는 Atlas Cloud",
        "자료 보관과 사이트: Vercel, Neon, Cloudflare",
        "Google 포토에서 가져오기를 누르시면, 고르신 사진·영상만 Google에서 받아 와요.",
      ],
    ],
    [
      "보관 기간",
      [
        `완성된 영상: ${KEEP_FILES_DAYS >= 365 ? "1년" : `${KEEP_FILES_DAYS}일`} 동안 [내 영상]에서 받으실 수 있어요.`,
        `보내 주신 사진(얼굴·배경·영상에 넣은 사진): 완성 영상을 받으신 뒤 ${PHOTO_KEEP_DAYS}일이 지나면 저희 컴퓨터와 백업에 있는 사본까지 지워요. 완성된 영상에 들어간 장면은 영상에 그대로 남아요.`,
        `영상·사진 편집에 올리신 원본: 영상을 받으신 뒤 ${CLIP_KEEP_DAYS}일이 지나면 지워요.`,
        `쓰다 만 이야기: ${DRAFT_DAYS}일 동안 손대지 않으시면 치워 둬요.`,
        "녹음과 이야기 글: 이야기를 지우시면 사이트에서 바로 지우고, 저희 컴퓨터와 백업에 있는 사본도 이어서 지워요. 간직한 이야기로 만들어 결제하신 영상은 그대로 남고, [내 영상]에서 따로 지우실 수 있어요. 지운 것은 되살릴 수 없어요.",
        "서비스를 닫게 되면 미리 알려 드리고 파일을 받으실 시간을 드립니다.",
      ],
    ],
    [
      "다른 사람의 얼굴과 이야기",
      [
        "가족이나 다른 분의 사진·이야기를 넣으실 때는 그분께 먼저 물어봐 주세요.",
        "그분이 빼 달라고 하시면 빼 드려요.",
      ],
    ],
    [
      "지우기·고치기 요청",
      [
        `내 자료를 보거나, 고치거나, 모두 지우고 싶으시면 ${ask}. 일주일 안에 해 드리고 알려 드려요.`,
        "지우면 되살릴 수 없어요. 완성 영상을 먼저 받아 두세요.",
        "고객님이 YouTube 같은 곳에 직접 올리신 영상은 저희가 지울 수 없어요.",
      ],
    ],
  ];
}

async function PrivacyInner() {
  const email = helpEmail();
  return (
    <Shell who="SayAndKeep" back="/">
      <h1>개인정보 안내</h1>
      <p className="k-mute" style={{ margin: 0 }}>
        고객님의 목소리와 사진, 인생 이야기를 어떻게 다루는지 쉬운 말로 적었어요.
      </p>
      {sections(email).map(([title, lines]) => (
        <section key={title} style={{ marginTop: 18 }}>
          <h2 style={{ fontSize: "calc(var(--fs) * 1.1)", margin: "0 0 6px" }}>{title}</h2>
          <ul className="k-points">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>
      ))}
      <p className="k-mute k-small" style={{ textAlign: "center", margin: "18px 0 0" }}>
        만든 사람 · {MAKER.name} · SayAndKeep 시범 서비스
        <br />이 안내는 {UPDATED}에 정했어요. 바뀌면 이 페이지에 먼저 알려 드려요.
      </p>
      <Link className="k-link" href="/promise" style={{ display: "block", textAlign: "center", marginTop: 14 }}>
        우리의 약속 보기
      </Link>
    </Shell>
  );
}

export default function PrivacyPage() {
  return (
    <Suspense fallback={<Opening />}>
      <PrivacyInner />
    </Suspense>
  );
}
