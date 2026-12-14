import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { GateDots, Shell } from "@/components/v9/Shell";
import { SheetButton } from "@/components/v9/Client";
import { CodeForm } from "@/components/v9/Forms";
import { helpPhone, showPhone, smsTestMode } from "@/lib/customer";
import { resendCode } from "../actions";

/** G2 — the 6-digit code. */
async function CodeInner({ searchParams }: PageProps<"/start/code">) {
  const c = await cookies();
  const phone = c.get("sk_phone")?.value;
  if (!phone) redirect("/start");
  const back = c.get("sk_back")?.value === "1";
  const testCode = smsTestMode() ? c.get("sk_testcode")?.value : undefined;
  const againParam = (await searchParams).again;
  const again = againParam === "1";
  const failed = againParam === "fail";
  const help = helpPhone();
  return (
    <Shell who="시작하기" back={back ? "/start?back=1" : "/start"}>
      <GateDots n={1} back={back} />
      <h1>문자로 온 번호 6자리를 넣어 주세요</h1>
      <p className="k-mute" style={{ margin: 0 }}>{showPhone(phone)}(으)로 보냈어요{again ? " (다시 보냈어요)" : ""}.</p>
      {failed && <p className="k-warn">확인 번호를 다시 보내지 못했어요. 잠시 뒤에 다시 해 주세요.</p>}
      {testCode && (
        <p className="k-warn">
          시험 모드예요. 아직 문자를 보내지 않아요. 확인 번호: <b>{testCode}</b>
        </p>
      )}
      <CodeForm />
      <div style={{ marginTop: 12 }}>
        <SheetButton label="문자가 안 왔어요">
          <h3>문자가 안 왔나요?</h3>
          <form action={resendCode}>
            <button className="k-btn k-white">다시 보내기</button>
          </form>
          <a className="k-btn k-white" href="/start">전화번호 다시 넣기</a>
          {help && <a className="k-btn k-white" href={`tel:${help}`}>📞 담당자에게 전화하기</a>}
        </SheetButton>
      </div>
    </Shell>
  );
}

export default function Code(props: PageProps<"/start/code">) {
  return (
    <Suspense fallback={<Opening />}>
      <CodeInner {...props} />
    </Suspense>
  );
}
