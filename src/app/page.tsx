import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Opening } from "@/components/v9/Shell";
import { currentAccountOnce, homeFor } from "@/lib/customer";
import { Landing } from "@/components/v9/Landing";

/** H1 — the first page. Open to everyone: no login, no AI, no database (DEC-017). */
export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<Opening />}>
      <WithResume searchParams={searchParams} />
    </Suspense>
  );
}

/** Someone already logged in on this phone goes where they are needed (DEC-045 homeFor): the story waiting, or 영상 리스트. */
async function WithResume({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  // Tim 2026-12-11: the logo and [홈] (/?home=1) always show the service page, even when logged in
  if ((await searchParams).home) return <Plain />;
  const a = await currentAccountOnce();
  if (!a) return <Plain />;
  redirect(await homeFor(a.id));
}

function Plain() {
  return <Landing />;
}
