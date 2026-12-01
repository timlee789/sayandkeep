import { redirect } from "next/navigation";

/** "어떻게 만드나요?" is now the first page itself (Tim 2026-12-01). */
export default function How() {
  redirect("/#how");
}
