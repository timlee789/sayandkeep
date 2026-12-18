import Link from "next/link";
import { currentAccountOnce } from "@/lib/customer";
import { Icon } from "./Icons";

/**
 * Tim 2026-12-11: "내 영상" — the list of the customer's videos (/my) was hard to find. A logged-in customer sees
 * [내 영상] next to [홈] at the top of every screen. Read inside a Suspense (it reads the login cookie).
 */
export async function MyVideosLink({ className = "k-home" }: { className?: string }) {
  const a = await currentAccountOnce();
  if (!a) return null;
  return (
    <Link className={className} href="/my">
      <Icon name="film" /> 내 영상
    </Link>
  );
}

/** Tim 2026-12-13 (Home 시안 v10): on the first page [내 영상] is a big filled button, the first thing in the top bar.
 * Tim 2026-12-16: the only way to /my on this page (the 내 영상 보기 card under the title went). */
export async function MyVideosButton() {
  const a = await currentAccountOnce();
  if (!a) return null;
  return (
    <Link className="hv-mine" href="/my">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <rect x="3" y="6" width="18" height="14" rx="2.5" />
        <path d="M7 3h10" />
        <path d="M10.5 10.2v5.6l4.6-2.8z" fill="currentColor" stroke="none" />
      </svg>
      내 영상
    </Link>
  );
}
