/**
 * Tim 2026-12-04: the customer picks the narrator from about 12 Typecast samples at the last
 * check (A7), and hears the voice next in the finished video. Tim makes the narration in
 * Typecast with the voice picked here.
 *
 * To add a voice: make a short sample in Typecast (the same sentence for every voice), save it
 * as public/voices/<key>.mp3, and add a line below. `typecast` is the voice's name in Typecast,
 * for Tim. Until a list is here, A7 shows no choice and Tim uses his usual voice.
 */
export type Voice = { key: string; name: string; says: string; typecast: string };

export const VOICES: Voice[] = [
  // { key: "v01", name: "민지", says: "차분한 여성 목소리", typecast: "(Typecast 이름)" },
];

export const SAMPLE_LINE = "제 이야기를 들려 드릴게요. 그날 아침, 창밖으로 눈이 내리고 있었어요.";

export const voiceOf = (key: string | null | undefined) => VOICES.find((v) => v.key === key) ?? null;
export const voiceFile = (v: Voice) => `/voices/${v.key}.mp3`;
