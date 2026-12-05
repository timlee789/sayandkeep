/**
 * DEC-042 D1 (Tim 2026-12-05): the service ends on YouTube. The customer uploads the video to
 * their own channel and pastes the link back; the family gets that link. This reads the link the
 * YouTube app's [공유 → 링크 복사] gives (or a watch / shorts / live address) and returns the short
 * form, or null when it is not a YouTube video link. Safe on the client and the server.
 */
const ID = /^[A-Za-z0-9_-]{11}$/;

export function youtubeLink(input: string): string | null {
  const raw = input.trim().match(/https?:\/\/\S+|(?:www\.|m\.)?youtu(?:\.be|be\.com)\/\S+/i)?.[0];
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const [, kind, v] = u.pathname.split("/");
      if (kind === "shorts" || kind === "live" || kind === "embed" || kind === "v") id = v ?? null;
    }
  }
  return id && ID.test(id) ? `https://youtu.be/${id}` : null;
}
