import { setTestAccount } from "@/app/admin/actions";

/** Admin: what the account is now (손님 is counted in the morning report, 시험 is not), and the button to change it. */
export default function TestMark({ id, isTest }: { id: string; isTest: boolean }) {
  return (
    <form action={setTestAccount.bind(null, id, !isTest)} className="inline-flex items-center gap-2 whitespace-nowrap text-base">
      <b className={isTest ? "text-stone-500" : "text-teal-800"}>{isTest ? "시험" : "손님"}</b>
      <button className="rounded border px-2 py-0.5">{isTest ? "손님으로" : "시험으로"}</button>
    </form>
  );
}
