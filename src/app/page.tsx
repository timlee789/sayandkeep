import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Opening } from "@/components/v9/Shell";
import { currentAccount } from "@/lib/customer";
import { Landing } from "@/components/v9/Landing";

/** H1 — the first page. Open to everyone: no login, no AI, no database (DEC-017). */
export default function Home() {
  return (
    <Suspense fallback={<Opening />}>
      <WithResume />
    </Suspense>
  );
}

/** Someone already logged in on this phone goes to 내 이야기: every story with where it is (Tim 2026-12-04). */
async function WithResume() {
  const a = await currentAccount();
  if (!a) return <Plain />;
  redirect("/my");
}

function Plain() {
  return <Landing />;
}
