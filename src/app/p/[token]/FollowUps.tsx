import { db } from "@/lib/db";
import { NOT_SURE } from "@/lib/check";
import ReadAloud from "@/components/ReadAloud";
import { Waiting } from "./PlanStages";
import { answerFollowUp, setShowingUse } from "./actions";

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

/** Stage 4: at most three short requests, each answerable with one press. */
export async function FollowUps({ token, projectId }: { token: string; projectId: string }) {
  const [open, share] = await Promise.all([
    db.followUp.findMany({ where: { projectId, status: "open" }, orderBy: { createdAt: "asc" } }),
    db.scopeItem.findUnique({ where: { projectId_key: { projectId, key: "share" } } }),
  ]);
  if (!open.length) {
    return <Waiting title="살펴보고 있어요" body="빠진 것이 없는지 보고 있어요. 조금 뒤에 다시 열어 주세요." />;
  }
  const photoIds = open.filter((f) => f.kind === "usage").flatMap((f) => arr(f.showingIds));
  const allPhotos = photoIds.length
    ? await db.showing.findMany({ where: { id: { in: photoIds }, projectId }, orderBy: { createdAt: "asc" } })
    : [];
  const isPublic = Boolean(share?.value && /누구나|공개|유튜브|YouTube/i.test(share.value));
  const offersNotSure = open.some((f) => !["usage", "sensitive", "thin"].includes(f.kind));
  const intro =
    (open.length === 1 ? "만들기 전에 한 가지만 여쭐게요." : `만들기 전에 ${open.length}가지만 여쭐게요.`) +
    (offersNotSure ? " 모르시면 ‘잘 모르겠어요’를 누르셔도 괜찮아요." : "");

  return (
    <div className="space-y-5">
      <div className="card bg-teal-50 ring-teal-100">
        <p className="text-xl">{intro}</p>
        <ReadAloud text={intro} />
      </div>

      <ol className="space-y-4">
        {open.map((f, idx) => {
          const choices = arr(f.choices);
          const action = answerFollowUp.bind(null, token, f.id);
          if (f.kind === "usage") {
            const photos = allPhotos.filter((s) => arr(f.showingIds).includes(s.id));
            return (
              <li key={f.id} className="card">
                <p className="text-base font-semibold text-teal-800">{idx + 1}</p>
                <p className="text-xl font-semibold">{f.text}</p>
                <ReadAloud text={f.text} />
                <ul className="mt-4 space-y-5">
                  {photos.map((s) => {
                    const set = (use: "family" | "public" | "no") => setShowingUse.bind(null, token, f.id, s.id, use);
                    const chosen = s.familyOk === null ? null : !s.familyOk ? "no" : s.publicOk ? "public" : "family";
                    const btn = (use: "family" | "public" | "no", label: string) => (
                      <form action={set(use)}>
                        <button
                          aria-pressed={chosen === use}
                          className={`w-full min-h-14 rounded-2xl px-3 text-lg font-semibold ring-1 ${
                            chosen === use ? "bg-teal-700 text-white ring-teal-700" : "bg-white ring-stone-300"
                          }`}
                        >
                          {chosen === use ? "✓ " : ""}
                          {label}
                        </button>
                      </form>
                    );
                    return (
                      <li key={s.id} className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
                        {s.mime.startsWith("image/") ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/file/showing/${s.id}?t=${token}`}
                            alt={s.note ?? "보여주신 사진"}
                            className="max-h-72 w-full rounded-xl object-contain"
                          />
                        ) : (
                          <p className="text-lg">{s.mime.startsWith("video/") ? "보여주신 영상" : "보여주신 자료"}</p>
                        )}
                        {s.note && <p className="mt-2 text-lg text-stone-700">{s.note}</p>}
                        <div className={`mt-3 grid gap-2 ${isPublic ? "grid-cols-1" : "grid-cols-2"}`}>
                          {isPublic ? (
                            <>
                              {btn("public", "누구나 봐도 돼요")}
                              {btn("family", "가족에게만 보여 주세요")}
                            </>
                          ) : (
                            btn("family", "넣어도 돼요")
                          )}
                          {btn("no", "넣지 말아 주세요")}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          }
          return (
            <li key={f.id} className="card">
              <p className="text-base font-semibold text-teal-800">{idx + 1}</p>
              <p className="text-xl font-semibold">{f.text}</p>
              <ReadAloud text={f.text} />
              {f.kind === "photo_note" &&
                arr(f.showingIds).map((sid) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={sid}
                    src={`/api/file/showing/${sid}?t=${token}`}
                    alt="보여주신 사진"
                    className="mt-3 max-h-72 w-full rounded-xl object-contain"
                  />
                ))}
              {choices.length > 0 && (
                <div className="mt-4 space-y-2">
                  {choices.map((c) => (
                    <form key={c} action={action}>
                      <input type="hidden" name="choice" value={c} />
                      <button className="btn-secondary w-full">{c}</button>
                    </form>
                  ))}
                </div>
              )}
              {(f.kind !== "sensitive" && f.kind !== "thin") && (
                <form action={action} className="mt-4 space-y-3">
                  <textarea
                    name="text"
                    rows={2}
                    aria-label="답 적기"
                    className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
                    placeholder={choices.length ? "다르면 여기에 적어 주세요" : "짧게 적어 주세요"}
                  />
                  <button className="btn-primary w-full">보내기</button>
                </form>
              )}
              {f.kind !== "sensitive" && f.kind !== "thin" && (
                <form action={action} className="mt-2">
                  <input type="hidden" name="choice" value={NOT_SURE} />
                  <button className="w-full py-3 text-lg font-semibold text-stone-600 underline">{NOT_SURE}</button>
                </form>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
