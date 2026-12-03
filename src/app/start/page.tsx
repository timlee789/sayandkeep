import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { GateDots, Shell } from "@/components/v9/Shell";
import { PhoneForm } from "@/components/v9/Forms";
import { currentAccount, smsTestMode } from "@/lib/customer";

/** G1 — phone number. From here on the site uses the database and AI (DEC-017). */
async function StartInner({ searchParams }: PageProps<"/start">) {
  const back = (await searchParams).back === "1";
  const a = await currentAccount();
  if (a) redirect(back ? "/my" : "/pay");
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
