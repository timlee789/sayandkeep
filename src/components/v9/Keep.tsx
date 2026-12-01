"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

/**
 * A textarea that keeps what was typed on this phone until it is sent,
 * so stopping in the middle and coming back later loses nothing.
 */
export function KeepText({ k, name = "text", placeholder, defaultValue }: { k: string; name?: string; placeholder?: string; defaultValue?: string }) {
  const key = `sk_text:${k}`;
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const saved = localStorage.getItem(key);
    if (saved && !el.value) el.value = saved;
    const form = el.form;
    const clear = () => setTimeout(() => localStorage.removeItem(key), 0);
    form?.addEventListener("submit", clear);
    return () => form?.removeEventListener("submit", clear);
  }, [key]);
  return (
    <textarea
      ref={ref}
      className="k-input"
      name={name}
      placeholder={placeholder}
      defaultValue={defaultValue}
      required
      onChange={(e) => (e.target.value ? localStorage.setItem(key, e.target.value) : localStorage.removeItem(key))}
    />
  );
}

/** Same for a controlled textarea (the "말로 하기 / 글로 쓰기" sheets). */
export function useKeptText(k: string) {
  const key = `sk_text:${k}`;
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    const saved = localStorage.getItem(key);
    if (saved) setValue(saved); // eslint-disable-line react-hooks/set-state-in-effect -- read once from this phone
  }, [key]);
  const set = (v: string | null) => {
    setValue(v);
    if (v) localStorage.setItem(key, v);
    else localStorage.removeItem(key);
  };
  return [value, set] as const;
}

/** Scene pages (?s=3): coming back opens the scene the customer was on. */
export function RememberScene({ token, pid, at }: { token: string; pid: string; at: number | null }) {
  const router = useRouter();
  const sp = useSearchParams();
  useEffect(() => {
    const key = `sk_scene:${pid}`;
    if (at !== null) {
      localStorage.setItem(key, String(at));
      return;
    }
    const saved = Number(localStorage.getItem(key));
    if (saved > 0 && !sp.has("s")) router.replace(`/p/${token}?s=${saved}`);
  }, [token, pid, at, router, sp]);
  return null;
}
