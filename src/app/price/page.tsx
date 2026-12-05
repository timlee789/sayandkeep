import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import Link from "next/link";
import { Shell } from "@/components/v9/Shell";
import { ServiceChooser } from "@/components/v9/Services";

/**
 * H3 — price. Open to everyone. DEC-038/039 (Tim 2026-12-04): two services × 3/6/9 minutes, paid first,
 * canceled for a full refund before the pictures start — the same table as the first screen.
 */
async function PriceInner() {
  return (
    <Shell who="SayAndKeep" back="/">
      <h1>가격</h1>
      <div className="L" data-k style={{ background: "transparent" }}>
        <ServiceChooser id="price" />
      </div>
      <Link className="k-link" href="/" style={{ display: "block", textAlign: "center", marginTop: 14 }}>
        처음으로
      </Link>
    </Shell>
  );
}

export default function Price() {
  return (
    <Suspense fallback={<Opening />}>
      <PriceInner />
    </Suspense>
  );
}
