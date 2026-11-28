import { SCOPE_KEYS, SCOPE_LABEL, type ScopePrompts } from "@/lib/scope";

type Guide = {
  opening: string;
  scopePrompts: unknown;
  cards: unknown;
  groupingHint: string;
  tone: string;
  showHint: string;
};

/** Shared form fields for a template and for one project's own copy. */
export default function GuideFields({ guide }: { guide: Guide }) {
  const prompts = guide.scopePrompts as ScopePrompts;
  const cards = (guide.cards as string[]) ?? [];
  return (
    <div className="space-y-5 text-base">
      <label className="block">
        <span className="font-semibold">여는 말</span>
        <span className="ml-2 text-stone-500">처음 한 번 보여 주는 말</span>
        <textarea name="opening" defaultValue={guide.opening} rows={3} required className="field mt-1" />
      </label>

      <fieldset>
        <legend className="font-semibold">범위 확인 문장 (다섯 개, 지울 수 없음)</legend>
        <p className="text-stone-500">
          “묻는 말”은 고객이 아직 말하지 않았을 때, “확인하는 말”은 이미 말했을 때 씁니다.{" "}
          <code>{"{value}"}</code> 자리에 고객이 한 말이 들어갑니다.
        </p>
        <div className="mt-2 space-y-3">
          {SCOPE_KEYS.map((key) => (
            <div key={key} className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
              <p className="font-semibold">{SCOPE_LABEL[key]}</p>
              <label className="mt-1 block">
                <span className="text-stone-500">묻는 말</span>
                <input name={`ask_${key}`} defaultValue={prompts[key]?.ask} required className="field mt-1" />
              </label>
              <label className="mt-2 block">
                <span className="text-stone-500">확인하는 말</span>
                <input name={`confirm_${key}`} defaultValue={prompts[key]?.confirm} required className="field mt-1" />
              </label>
            </div>
          ))}
        </div>
      </fieldset>

      <label className="block">
        <span className="font-semibold">도움 카드</span>
        <span className="ml-2 text-stone-500">
          한 줄에 하나. 고객이 “무슨 말을 할지 모르겠어요”를 누를 때만 한 장씩 보입니다.
        </span>
        <textarea name="cards" defaultValue={cards.join("\n")} rows={6} className="field mt-1" />
      </label>

      <label className="block">
        <span className="font-semibold">보여주기 안내</span>
        <span className="ml-2 text-stone-500">있으면 좋은 자료</span>
        <input name="showHint" defaultValue={guide.showHint} className="field mt-1" />
      </label>
      <label className="block">
        <span className="font-semibold">이야기 묶음 방향</span>
        <span className="ml-2 text-stone-500">기획서를 만들 때 참고 (2단계)</span>
        <input name="groupingHint" defaultValue={guide.groupingHint} className="field mt-1" />
      </label>
      <label className="block">
        <span className="font-semibold">말투</span>
        <input name="tone" defaultValue={guide.tone} className="field mt-1" />
      </label>
    </div>
  );
}
