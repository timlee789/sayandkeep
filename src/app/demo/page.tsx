import { Suspense } from "react";
import { Demo } from "@/components/v9/Demo";
import { Opening } from "@/components/v9/Shell";

/** 견본으로 눌러 보기 (DEC-017): the real 4-step screens with a sample story. No login, no AI, no database. ?step=n starts at that step. */
export default function DemoPage() {
  return (
    <Suspense fallback={<Opening />}>
      <Demo />
    </Suspense>
  );
}
