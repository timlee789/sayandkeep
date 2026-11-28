/** The five things the guide settles. Nothing else is asked. (design: 이야기 안내 틀 v2 §3) */
export const SCOPE_KEYS = ["what", "who", "range", "form", "share"] as const;
export type ScopeKey = (typeof SCOPE_KEYS)[number];

export const SCOPE_LABEL: Record<ScopeKey, string> = {
  what: "무슨 이야기",
  who: "누구에게",
  range: "넣을 것 · 뺄 것",
  form: "어떤 모습으로",
  share: "어디에 보여 줄지",
};

/** Quick-answer buttons for the two items that are simple choices. */
export const SCOPE_CHOICES: Partial<Record<ScopeKey, string[]>> = {
  form: ["영상", "책", "영상과 책 둘 다", "아직 모르겠어요"],
  share: ["가족만", "누구나 봐도 돼요", "아직 모르겠어요"],
};

export type ScopePrompt = { ask: string; confirm: string };
export type ScopePrompts = Record<ScopeKey, ScopePrompt>;

export const DEFAULT_SCOPE_PROMPTS: ScopePrompts = {
  what: {
    ask: "어떤 이야기를 남기고 싶으신지 한마디로 말씀해 주시겠어요?",
    confirm: "“{value}” — 이런 이야기로 들었어요. 맞나요?",
  },
  who: {
    ask: "이 이야기를 누구에게 보여 주고 싶으세요?",
    confirm: "“{value}”에게 남기시려는 이야기로 들었어요. 맞나요?",
  },
  range: {
    ask: "여기에 꼭 넣고 싶은 것이나 빼고 싶은 것이 있으세요?",
    confirm: "“{value}” — 이렇게 들었어요. 맞나요?",
  },
  form: {
    ask: "영상으로 남길까요, 책으로 남길까요?",
    confirm: "남기실 모습은 “{value}” — 이렇게 들었어요. 맞나요?",
  },
  share: {
    ask: "가족만 볼까요, 누구나 봐도 될까요?",
    confirm: "“{value}” — 이렇게 들었어요. 맞나요?",
  },
};

export const DEFAULT_OPENING =
  "남기고 싶은 이야기를 편하게 들려주세요. 순서 없이, 생각나는 대로 말씀하시면 됩니다. 사진이나 영상이 있으면 보여 주셔도 좋아요.";

export const DEFAULT_CARDS = [
  "사진 한 장을 골라 그날 이야기부터 해 보세요.",
  "가족에게 아직 자세히 말하지 못한 일이 있나요?",
  "가장 또렷하게 기억나는 하루는 언제인가요?",
  "꼭 고맙다고 말하고 싶은 사람이 있나요?",
  "손주가 꼭 알았으면 하는 것이 있나요?",
];
