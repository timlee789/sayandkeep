import Link from "next/link";
import TextTodos from "@/components/TextTodos";
import { agoText, type BoardRow } from "@/lib/adminBoard";
import { AREAS, type Area, type MacTodo, type Todos } from "@/lib/adminTodo";
import { Customer } from "./StoryTable";

const NAME = Object.fromEntries(AREAS.map((a) => [a.key, a.label])) as Record<Area, string>;
const CARD = "flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl p-4 ring-2";
const GO = "rounded-lg bg-teal-700 px-4 py-1.5 font-semibold text-white";

/** The place a to-do belongs to: shown on the first page only, where they are all together. */
const Place = ({ area }: { area: Area }) => <span className="min-w-12 font-semibold text-stone-600">{NAME[area]}</span>;

function StoryTodo({ r, place }: { r: BoardRow; place: boolean }) {
  return (
    <Link href={`/admin/projects/${r.id}`} className={`${CARD} hover:bg-amber-50 ${r.todo ? "bg-white ring-amber-300" : "bg-stone-50 ring-stone-300"}`}>
      {place && <Place area={r.area} />}
      <span className="w-full text-lg font-bold md:w-auto md:flex-1">
        {r.todo ?? `⚠️ AI 작업이 ${agoText(r.since).replace("째", "")} 넘게 그대로예요 — 열어서 확인`}
      </span>
      <span className="font-mono font-bold">{r.code}</span>
      <Customer r={r} />
      <span className="font-semibold text-amber-800">{agoText(r.since)}</span>
      <span className={GO}>열기</span>
      {r.note && <span className="w-full font-semibold text-stone-800">{r.note}</span>}
    </Link>
  );
}

function MacCard({ t, place }: { t: MacTodo; place: boolean }) {
  return (
    <div className={`${CARD} bg-white ring-amber-300`}>
      {place && <Place area="site" />}
      <span className="w-full text-lg font-bold md:w-auto md:flex-1">{t.text}</span>
      {t.ago && <span className="font-semibold text-amber-800">{t.ago}</span>}
      {place && (
        <Link href="/admin/site" className={GO}>
          보기
        </Link>
      )}
    </div>
  );
}

const None = ({ children }: { children: React.ReactNode }) => (
  <p className="rounded-2xl bg-emerald-50 p-4 text-lg font-semibold text-emerald-900 ring-1 ring-emerald-200">{children}</p>
);

function Cards({ mac, texts, stories, place = false }: { mac: MacTodo[]; texts: Todos["texts"]; stories: BoardRow[]; place?: boolean }) {
  return (
    <>
      {mac.map((t) => (
        <MacCard key={t.key} t={t} place={place} />
      ))}
      <TextTodos due={texts} />
      {stories.map((r) => (
        <StoryTodo key={r.id} r={r} place={place} />
      ))}
    </>
  );
}

/** The first page: every to-do of the five places, the same cards as on their own pages. */
export function AllTodos({ t }: { t: Todos }) {
  return (
    <section id="todo" className="space-y-3">
      <h1 className="text-2xl font-bold">지금 할 일{t.total ? ` ${t.total}개` : ""}</h1>
      {t.total === 0 && <None>지금은 할 일이 없어요</None>}
      <Cards mac={t.mac} texts={t.texts} stories={t.timTodo} place />
    </section>
  );
}

/** On top of a place: only its own to-dos. */
export function AreaTodos({ area, t }: { area: Area; t: Todos }) {
  const n = t.count[area];
  return (
    <section id="todo" className="space-y-3">
      <h1 className="text-2xl font-bold">{n ? `${NAME[area]}에서 할 일 ${n}개` : NAME[area]}</h1>
      {n === 0 && <None>{NAME[area]}에서 지금 할 일이 없어요</None>}
      <Cards
        mac={area === "site" ? t.mac : []}
        texts={area === "customer" ? t.texts : []}
        stories={area === "customer" || area === "make" ? t.stories[area] : []}
      />
    </section>
  );
}

/** What is not made yet: words, never buttons (DEC-060). */
export function Later({ items, note = "베타 뒤에 하나씩 만들어요." }: { items: string[]; note?: string }) {
  return (
    <section className="border-t border-dashed border-stone-400 pt-4 text-stone-600">
      <p>
        <b>아직 없어요.</b> {note}
      </p>
      {items.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {items.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export const FOLD = "rounded-2xl bg-white p-4 ring-1 ring-stone-200";
export const FOLD_NAME = "cursor-pointer font-semibold";
