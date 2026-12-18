import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { GateDots, Shell } from "@/components/v9/Shell";
import { PhoneForm } from "@/components/v9/Forms";
import { currentAccountOnce, helpEmail, smsTestMode } from "@/lib/customer";
import { isAdmin } from "@/lib/access";

/** G1 — phone number. From here on the site uses the database and AI (DEC-017). */
async function StartInner({ searchParams }: PageProps<"/start">) {
  const back = (await searchParams).back === "1";
  const a = await currentAccountOnce();
  // logged in already: 내 이야기 (a new story starts from its button; payment comes at the end, Tim 2026-12-04)
  if (a) redirect("/my");
  // Tim 2026-12-12: until an SMS service is connected, pilot customers come in by their own link
  if (smsTestMode() && !(await isAdmin())) {
    const email = helpEmail();
    return (
      <Shell who="시작하기" back="/">
        <h1>받으신 문자의 링크를 눌러 주세요</h1>
        <p className="k-mute">지금은 시범 기간이라, 초대받으신 분께 보내 드린 링크로 들어오실 수 있어요. 한 번 누르시면 이 폰에서는 계속 들어가져요.</p>
        {/* 시니어 UI 1단계 (Tim 2026-12-18): a button to press, not a link inside a sentence */}
        {email && (
          <>
            <p className="k-mute" style={{ marginTop: 22 }}>링크가 없거나 열리지 않으시면 알려 주세요.</p>
            <a className="k-btn k-white" href={`mailto:${email}?subject=${encodeURIComponent("링크를 다시 받고 싶어요")}`}>
              링크를 다시 받고 싶어요
            </a>
          </>
        )}
      </Shell>
    );
  }
  return (
    <Shell who="시작하기" back="/">
      <GateDots n={0} back={back} />
      <h1>전화번호를 넣어 주세요</h1>
      <PhoneForm back={back} testMode={smsTestMode()} />
    </Shell>
  );
}

export default function Start(props: PageProps<"/start">) {
  return (
    <Suspense fallback={<Opening />}>
      <StartInner {...props} />
    </Suspense>
  );
}
