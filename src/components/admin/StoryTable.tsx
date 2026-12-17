import Link from "next/link";
import { agoText, NEXT_LABEL, PHASES, type BoardRow, type Next } from "@/lib/adminBoard";

const NEXT_STYLE: Record<Next, string> = {
  tim: "bg-amber-100 text-amber-900 ring-amber-300",
  customer: "bg-sky-50 text-sky-900 ring-sky-200",
  ai: "bg-stone-100 text-stone-700 ring-stone-200",
  end: "bg-emerald-50 text-emerald-800 ring-emerald-200",
};

function NextChip({ next }: { next: Next }) {
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-base font-semibold ring-1 ${NEXT_STYLE[next]}`}>{NEXT_LABEL[next]}</span>;
}

/** The 7 steps as dots, the current one filled. */
function Steps({ phase }: { phase: number }) {
  return (
    <span className="flex items-center gap-1" aria-label={`${phase + 1}/7 단계`}>
      {PHASES.map((ph, i) => (
        <span
          key={ph.key}
          title={ph.label}
          className={`h-2 w-4 rounded-full ${i < phase ? "bg-teal-600" : i === phase ? "bg-teal-600 ring-2 ring-teal-200" : "bg-stone-200"}`}
        />
      ))}
    </span>
  );
}

const money = (c: number | null) => (c === null ? "결제 전" : c === 0 ? "결제함" : `$${(c / 100).toFixed(0)} 결제`);

export function Customer({ r }: { r: BoardRow }) {
  return (
    <span className="min-w-0">
      <span className="font-semibold">{r.who}</span>
      {r.phone && <span className="ml-2 whitespace-nowrap text-base text-stone-500">{r.phone}</span>}
    </span>
  );
}

export default function StoryTable({ list, showTodo = false }: { list: BoardRow[]; showTodo?: boolean }) {
  return (
    <ul className="divide-y divide-stone-200 rounded-2xl bg-white ring-1 ring-stone-200">
      {list.map((r) => (
        <li key={r.id}>
          <Link
            href={`/admin/projects/${r.id}`}
            className="grid items-center gap-x-4 gap-y-1 p-3 hover:bg-stone-50 md:grid-cols-[4.5rem_minmax(9rem,1fr)_minmax(10rem,1.4fr)_minmax(12rem,1.6fr)_auto_6rem]"
          >
            <span className="font-mono font-bold">{r.code}</span>
            <Customer r={r} />
            <span className="truncate text-stone-600" title={r.topic}>
              {r.topic || <i className="text-stone-400">주제 아직</i>}
            </span>
            <span className="text-base">
              {r.phase >= 0 && <Steps phase={r.phase} />}
              <span className="mt-1 block">{r.label}</span>
              {showTodo && r.todo && <span className="block font-semibold text-amber-800">→ {r.todo}</span>}
              {r.stuck && <span className="block font-semibold text-amber-800">⚠️ 오래 그대로예요</span>}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <NextChip next={r.next} />
              <span className="text-base text-stone-500">{money(r.paidCents)}</span>
            </span>
            <span className="text-base text-stone-500 md:text-right">{agoText(r.since)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
