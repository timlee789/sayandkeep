/**
 * Tim 2026-12-04: the customer picks the narrator from about 12 Typecast samples at the last
 * check (A7), and hears the voice next in the finished video. Tim makes the narration in
 * Typecast with the voice picked here.
 *
 * To add a voice: make a short sample in Typecast (the same sentence for every voice), save it
 * as public/voices/<key>.mp3, and add a line below. `typecast` is the voice's name in Typecast,
 * for Tim. Until a list is here, A7 shows no choice and Tim uses his usual voice.
 */
export type Voice = { key: string; name: string; says: string; typecast: string; gender: "m" | "f" };

/**
 * Tim 2026-12-06: 남성 6 · 여성 6, shown in a popup at 3 대본 녹음 ([성우 목소리]).
 * Samples made with scripts/voice-samples.mjs (ssfm-v30, SAMPLE_LINE). `says` comes from
 * Typecast's own age / use labels for the voice.
 */
export const VOICES: Voice[] = [
  { key: "m01", name: "권일", says: "어르신 · 이야기 낭독", typecast: "Kwonil tc_675a73eb789ff3ea6cc80235", gender: "m" },
  { key: "m02", name: "중현", says: "어르신 · 또렷하게", typecast: "Joonghyun tc_61cd3cc126463f411925e8a6", gender: "m" },
  { key: "m03", name: "대진", says: "중년 · 이야기하듯", typecast: "Daejin tc_6a0e85a97f7750959b970d5d", gender: "m" },
  { key: "m04", name: "건석", says: "중년 · 차분하게", typecast: "Gunseok tc_6731b2e0855f351b98d30c48", gender: "m" },
  { key: "m05", name: "진섭", says: "중년 · 이야기 낭독", typecast: "Storyteller Jinsub tc_65571d1aa52fc0f2872045fa", gender: "m" },
  { key: "m06", name: "상현", says: "중년 · 대화하듯", typecast: "Sanghyun tc_69fc0cff784968297fb45daa", gender: "m" },
  { key: "f01", name: "경애", says: "어르신 · 이야기 낭독", typecast: "Kyungae tc_6a867e7a0e6ddfd2f2dd17b6", gender: "f" },
  { key: "f02", name: "순이", says: "어르신 · 대화하듯", typecast: "Sooni tc_60ad0841061ee28740ec2e1c", gender: "f" },
  { key: "f03", name: "정순", says: "어르신 · 이야기 낭독", typecast: "Jungsoon tc_5ebea242728f5b00075e6211", gender: "f" },
  { key: "f04", name: "지선", says: "중년 · 라디오처럼", typecast: "Jiseon tc_6a4f2130d153a5cac8e19996", gender: "f" },
  { key: "f05", name: "연화", says: "중년 · 이야기 낭독", typecast: "Yeonhwa tc_600697fd8a8ea9b977284703", gender: "f" },
  { key: "f06", name: "인화", says: "중년 · 차분하게", typecast: "Inhwa tc_6296a815b958a8ed9610b189", gender: "f" },
];

export const SAMPLE_LINE = "제 이야기를 들려 드릴게요. 그날 아침, 창밖으로 눈이 내리고 있었어요.";

export const voiceOf = (key: string | null | undefined) => VOICES.find((v) => v.key === key) ?? null;
export const voiceFile = (v: Voice) => `/voices/${v.key}.mp3`;
