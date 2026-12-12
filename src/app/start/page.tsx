import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { GateDots, Shell } from "@/components/v9/Shell";
import { PhoneForm } from "@/components/v9/Forms";
import { currentAccountOnce, smsTestMode } from "@/lib/customer";

/** G1 — phone number. From here on the site uses the database and AI (DEC-017). */
async function StartInner({ searchParams }: PageProps<"/start">) {
  const back = (await searchParams).back === "1";
  const a = await currentAccountOnce();
  // logged in already: 내 이야기 (a new story starts from its button; payment comes at the end, Tim 2026-12-04)
  if (a) redirect("/my");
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
