/**
 * Tim 2026-12-14: the login code by text, through Twilio Verify. Twilio makes the 6 digits, texts them and checks
 * them (Verify needs no A2P 10DLC registration of our own). Set on Vercel:
 *   SMS_PROVIDER=twilio · TWILIO_ACCOUNT_SID · TWILIO_AUTH_TOKEN · TWILIO_VERIFY_SERVICE_SID
 * Without SMS_PROVIDER the site stays in test mode (customer.ts smsTestMode): only invite links and Tim log in.
 */
const env = () => {
  const sid = process.env.TWILIO_ACCOUNT_SID ?? "";
  const token = process.env.TWILIO_AUTH_TOKEN ?? "";
  const service = process.env.TWILIO_VERIFY_SERVICE_SID ?? "";
  if (!sid || !token || !service) throw new Error("문자 보내기 설정이 아직 끝나지 않았어요.");
  return { sid, token, service };
};

async function verifyCall(path: string, body: Record<string, string>) {
  const { sid, token, service } = env();
  const res = await fetch(`https://verify.twilio.com/v2/Services/${service}/${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as { status?: string; message?: string; code?: number };
  return { ok: res.ok, status: res.status, json };
}

/** Text the code. Korean message (Twilio picks the language by `Locale`). */
export async function sendVerifyCode(phone: string) {
  const r = await verifyCall("Verifications", { To: phone, Channel: "sms", Locale: "ko" });
  if (!r.ok) {
    console.error("twilio verify send", r.status, r.json.code, r.json.message);
    if (r.json.code === 60200 || r.json.code === 21211) throw new Error("전화번호가 맞지 않아요. 다시 봐 주세요.");
    if (r.json.code === 60203) throw new Error("확인 번호를 너무 많이 받으셨어요. 잠시 뒤에 다시 해 주세요.");
    throw new Error("확인 번호를 보내지 못했어요. 잠시 뒤에 다시 해 주세요.");
  }
}

/** "approved" → right. A 404 means the code ran out (10 minutes) or was already used. */
export async function checkVerifyCode(phone: string, code: string): Promise<"ok" | "wrong" | "expired"> {
  const r = await verifyCall("VerificationCheck", { To: phone, Code: code });
  if (r.status === 404) return "expired";
  if (!r.ok) {
    console.error("twilio verify check", r.status, r.json.code, r.json.message);
    return r.json.code === 60202 ? "expired" : "wrong";
  }
  return r.json.status === "approved" ? "ok" : "wrong";
}
