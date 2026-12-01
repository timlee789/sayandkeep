import type { MetadataRoute } from "next";

/** "홈 화면에 추가": the site opens like an app from the phone's first screen, straight to [이어서 하기]. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SayAndKeep — 말씀하시면, 영상으로 남겨 드려요",
    short_name: "SayAndKeep",
    start_url: "/",
    display: "standalone",
    background_color: "#faf7f2",
    theme_color: "#0f766e",
    lang: "ko",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
