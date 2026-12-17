import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "PrivateChat — Chat gia đình E2E",
    short_name: "PrivateChat",
    description: "Chat gia đình mã hoá đầu-cuối — riêng tư, thân thiện",
    lang: "vi",
    dir: "ltr",
    start_url: "/chats",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#14121C",
    theme_color: "#14121C",
    categories: ["social", "family"],
    icons: [
      // SVG vector — modern browsers
      {
        src: "/icons/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      // Maskable — Android adaptive icon (safe zone 80%)
      {
        src: "/icons/icon-maskable-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    // TODO(A1/layout): iOS meta — apple-touch-icon link + splash screens
    // (apple-touch-icon.png đã có trong public/icons/, cần <link> trong
    // app/layout.tsx — file của A1, note trong report).
  };
}
