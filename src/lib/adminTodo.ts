import { cache } from "react";
import { adminBoard, agoText, type BoardRow } from "./adminBoard";
import { MAC_DOWN_MIN } from "./notify";
import { dueTexts } from "./texts";
import { macState, type MacState } from "./workerBeat";

/**
 * Tim 2026-12-17 (DEC-060): the admin is one to-do page and five places. Every to-do belongs to exactly one place,
 * so the numbers beside the places add up to the one on the first page.
 */
export const AREAS = [
  { key: "customer", label: "고객", href: "/admin/customers" },
  { key: "make", label: "제작", href: "/admin/stories" },
  { key: "business", label: "사업", href: "/admin/business" },
  { key: "site", label: "사이트", href: "/admin/site" },
  { key: "marketing", label: "마케팅", href: "/admin/marketing" },
] as const;
export type Area = (typeof AREAS)[number]["key"];

export type MacTodo = { key: "worker" | "relay"; text: string; ago: string };

const quietOnly = (mac: MacState, now: Date) => !!mac.seenAt && now.getTime() - mac.seenAt.getTime() < MAC_DOWN_MIN * 60_000;

/** What Tim has to look after on the Mac. The worker: the same patience as the alert on his
 *  phone (lib/notify). The relay: one look only, nothing keeps since when, so its words ask him to look again. */
export function macTodos(mac: MacState, now = new Date()): MacTodo[] {
  if (mac.worker === null) return []; // this code runs on the Mac itself (development)
  if (!mac.worker) {
    if (quietOnly(mac, now)) return [];
    return [{ key: "worker", text: "Mac 일꾼이 멈췄어요. 손님 영상이 만들어지지 않아요", ago: mac.seenAt ? agoText(mac.seenAt, now.getTime()) : "" }];
  }
  return mac.relay ? [] : [{ key: "relay", text: "Mac의 그림 전달 프로그램에서 소식이 없어요. 2분 뒤 새로 고쳐도 그대로면 확인해 주세요", ago: "" }];
}

export type SiteRow = { name: string; state: "ok" | "down" | "unknown"; text: string };

/** The 사이트 page: what is known about the Mac. What cannot be known is said as such, never as "fine".
 *  The relay beats on the Mac without asking the picture PC, so it says nothing about the PC itself. */
export function siteRows(mac: MacState, now = new Date()): SiteRow[] {
  const ago = mac.seenAt ? agoText(mac.seenAt, now.getTime()) : "";
  const worker: Omit<SiteRow, "name"> =
    mac.worker === null
      ? { state: "unknown", text: "확인 안 됨. 이 화면이 Mac에서 열려 있어요" }
      : mac.worker
        ? { state: "ok", text: "일하고 있어요" }
        : quietOnly(mac, now)
          ? { state: "unknown", text: `확인 안 됨. ${ago} 소식이 없어요. ${MAC_DOWN_MIN}분이 되면 할 일에 나와요` }
          : { state: "down", text: mac.seenAt ? `멈췄어요 (${ago})` : "소식을 받은 적이 없어요" };
  const line: Omit<SiteRow, "name"> = mac.relay
    ? { state: "ok", text: "켜져 있어요" }
    : mac.worker === false
      ? { state: "unknown", text: "확인 안 됨. Mac 일꾼이 일해야 알 수 있어요" }
      : { state: "down", text: "소식이 없어요" };
  return [{ name: "Mac 일꾼", ...worker }, { name: "그림 전달 프로그램 (Mac)", ...line }];
}

/** stories: Tim's list from adminBoard. texts: how many texts wait to be sent. */
export function sortTodos(stories: BoardRow[], texts: number, mac: MacTodo[]) {
  const by = { customer: stories.filter((r) => r.area === "customer"), make: stories.filter((r) => r.area === "make") };
  const count: Record<Area, number> = { customer: by.customer.length + texts, make: by.make.length, business: 0, site: mac.length, marketing: 0 };
  return { stories: by, mac, count, total: Object.values(count).reduce((a, b) => a + b, 0) };
}

/** Read once per screen: the numbers on top and the lists below are the same ones. */
export const adminTodos = cache(async () => {
  const [{ rows, timTodo }, texts, mac] = await Promise.all([adminBoard(), dueTexts(), macState()]);
  return { rows, timTodo, texts, macState: mac, ...sortTodos(timTodo, texts.length, macTodos(mac)) };
});
export type Todos = Awaited<ReturnType<typeof adminTodos>>;
