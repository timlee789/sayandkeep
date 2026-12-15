import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Local testing only: a second sign-in on 127.0.0.1 (cookies are per host) — the dev server serves its scripts there too.
  allowedDevOrigins: ["127.0.0.1"],
  // Native module (draws title cards and captions for the auto-edited video): load it from node_modules.
  serverExternalPackages: ["@resvg/resvg-js"],
  // Tim uploads AI pictures/clips and narration from the admin screen (stage 8).
  experimental: { serverActions: { bodySizeLimit: "200mb" } },
  partialPrefetching: true,
  // 말씀만 하세요 PDF: the Korean font is read from disk at runtime, so the functions that make PDFs must carry it.
  outputFileTracingIncludes: {
    "/api/keep/**": ["./assets/fonts/**"],
    "/p/[token]": ["./assets/fonts/**"],
    "/keep": ["./assets/fonts/**"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
