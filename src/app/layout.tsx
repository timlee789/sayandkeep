import type { Metadata, Viewport } from "next";
import { Hahmlet, Nanum_Pen_Script, Noto_Serif_KR } from "next/font/google";
import { holdEarlyPress } from "@/lib/earlyPress";
import "./globals.css";

export const metadata: Metadata = {
  title: "SayAndKeep — 말하면, 남겨 드립니다",
  description: "당신의 이야기를 영상과 책으로 남겨 드립니다.",
  robots: { index: false },
};

/** UI 새 옷 (2026-12-05): serif titles on every phone (iPhones have no Korean serif of their own). */
const serif = Noto_Serif_KR({ weight: ["700"], display: "swap", variable: "--font-serif", preload: false });
/** Tim 2026-12-13 (Home 시안 v10): the first page's title (함렛) and the handwritten notes on the samples (나눔손글씨 펜). */
const hahm = Hahmlet({ weight: ["600"], display: "swap", variable: "--font-hahm", preload: false });
const pen = Nanum_Pen_Script({ weight: ["400"], display: "swap", variable: "--font-pen", preload: false });

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`h-full antialiased ${serif.variable} ${hahm.variable} ${pen.variable}`} suppressHydrationWarning>
      <head>
        {/* 큰 글씨: set before the first paint so the page does not jump from small to big letters. */}
        {/* A plain inline script runs at once (next/script's beforeInteractive waits for Next's own code). React prints a
            development-only warning about it; it is harmless. */}
        <script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem("sk_big")==="1")document.documentElement.classList.add("sk-big")}catch(e){}` }} />
        {/* a button pressed before the page is ready waits for it (lib/earlyPress.ts) */}
        <script dangerouslySetInnerHTML={{ __html: `(${holdEarlyPress.toString()})(document)` }} />
      </head>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
