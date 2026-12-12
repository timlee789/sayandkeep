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
