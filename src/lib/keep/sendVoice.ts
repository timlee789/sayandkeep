/**
 * Browser side of a keep recording: ask for a storage link, PUT the recording straight there (it never passes
 * through a Vercel function, so a long take is fine), then tell the server it is there.
 * Returns the last response (the POST's, or the failed step's), or null when the network failed.
 */
export async function postKeepVoice(token: string, audio: Blob, fields: { duration: string; part: string }): Promise<Response | null> {
  try {
    const type = (audio.type || "audio/webm").split(";")[0].trim();
    const base = `/api/p/${encodeURIComponent(token)}/keep-voice`;
    const first = await fetch(`${base}?type=${encodeURIComponent(type)}`);
    if (!first.ok) return first;
    const { url, key } = (await first.json()) as { url: string; key: string };
    const put = await fetch(url, { method: "PUT", body: audio, headers: { "Content-Type": type } });
    if (!put.ok) return put;
    return await fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, duration: Number(fields.duration), type, part: fields.part }),
    });
  } catch {
    return null;
  }
}
