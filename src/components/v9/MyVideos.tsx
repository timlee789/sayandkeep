import Link from "next/link";
import { currentAccountOnce } from "@/lib/customer";
import { db } from "@/lib/db";
import { Icon } from "./Icons";

/**
 * Tim 2026-12-11: "내 영상" — the list of the customer's videos (/my) was hard to find. A logged-in customer sees
 * [내 영상] next to [홈] at the top of every screen. Read inside a Suspense (it reads the login cookie).
 */
export async function MyVideosLink() {
  const a = await currentAccountOnce();
  if (!a) return null;
  return (
    <Link className="k-home" href="/my">
      <Icon name="film" /> 내 영상
    </Link>
  );
}

/** Tim 2026-12-13 (Home 시안 v10): on the first page [내 영상] is a big filled button, the first thing in the top bar. */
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

/** The first page: a customer with a finished video gets a big way to it above the services. */
export async function MyVideosCard() {
  const a = await currentAccountOnce();
  if (!a) return null;
  const done = await db.project.count({ where: { accountId: a.id, status: { in: ["done", "delivered"] } } });
  if (!done) return null;
  return (
    <Link className="k-myv" href="/my">
      <Icon name="film" />
      <span>
        <b>내 영상 보기</b>
        <span>만든 영상 {done}편 · 언제든 보고 받으실 수 있어요</span>
      </span>
      <span aria-hidden>›</span>
    </Link>
  );
}
