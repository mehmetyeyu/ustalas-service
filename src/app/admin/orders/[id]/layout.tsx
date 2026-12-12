// Detay sayfası tamamen istemci tarafında ("use client", veri tarayıcıda
// /api'den çekilir); sunucuda kullanıcıya/firmaya özel hiçbir şey üretilmez.
// generateStaticParams olmadan rota "ƒ Dynamic" olur ve her ziyaret bir SSR
// fonksiyonu çalıştırır (/admin/orders/[id] açılış başına ~127 ms CPU ölçüldü).
// Boş liste: build'de hiçbir id üretilmez, her id ilk ziyarette bir kez
// üretilip CDN'den sunulur (randevu/[slug] ile aynı desen). Alt sayfalar
// (ekstre, edit) da bu segmentin altında kalır.
export function generateStaticParams() {
  return [];
}

export default function DetailLayout({ children }: { children: React.ReactNode }) {
  return children;
}
