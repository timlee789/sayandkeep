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
  // DEC-060: the admin pages that moved into 고객 and 사업 (kept for saved addresses; ?all=1 goes along)
  redirects: async () => [
    { source: "/admin/invites", destination: "/admin/customers", permanent: false },
    { source: "/admin/pilot", destination: "/admin/business", permanent: false },
  ],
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
