import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { ServiceChooser } from "@/components/v9/Services";
import { currentAccount } from "@/lib/customer";

/** DEC-039: a new story starts with picking the service and the length (then the payment). */
async function NewInner() {
  const a = await currentAccount();
  if (!a) redirect("/#choose");
  return (
    <Shell who="새 이야기" back="/my">
      <div className="L" data-k style={{ background: "transparent" }}>
        <ServiceChooser />
      </div>
    </Shell>
  );
}

export default function NewStory() {
  return (
    <Suspense fallback={<Opening />}>
      <NewInner />
    </Suspense>
  );
}
