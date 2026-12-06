import type { MetadataRoute } from "next";

// Web uygulama tanımı (/manifest.webmanifest): masaüstüne/ana ekrana
// "Uygulamayı yükle" ile Elevire adı ve simgesiyle eklenir, ayrı pencerede
// açılır. Derlemede statik üretilir (sunucu yükü yok). Simgeler Elevire
// logosundaki sarı "e" işaretinden (src/app/elevire/Logo.tsx) üretildi:
// public/icons/*, src/app/icon.svg (sekme simgesi), src/app/apple-icon.png (iOS).
// Her firma alt alan adında aynı dosya sunulur; start_url göreli olduğundan
// kısayol eklendiği adreste açılır.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/admin",
    name: "Elevire",
    short_name: "Elevire",
    description: "Lastik servisi sipariş, depolama ve cari yönetimi",
    lang: "tr",
    start_url: "/admin",
    scope: "/",
    display: "standalone",
    background_color: "#0A0D12",
    theme_color: "#0A0D12",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
