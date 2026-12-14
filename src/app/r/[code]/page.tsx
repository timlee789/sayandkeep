import { redirect } from "next/navigation";

/**
 * Tim 2026-12-13: the family-link feature is gone. Old YouTube descriptions still carry /r/<code>,
 * so the link only opens the home page (nothing is counted).
 */
export default function OldFamilyLink() {
  redirect("/");
}
