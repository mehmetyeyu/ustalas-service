// Çalışanlar ekranlarının küçük görünüm yardımcıları.

// "2026-11-30" → "30.11.2026" (DATE metni; saat dilimi dönüşümü yok).
export function fmtDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

// "Ahmet Yılmaz" → "AY"
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toLocaleUpperCase("tr-TR");
}

export const STATUS_LABELS = {
  overdue: { text: "Gecikmiş", cls: "bg-red-100 text-red-700" },
  payable: { text: "Ödenecek", cls: "bg-amber-100 text-amber-700" },
  advance: { text: "Avans", cls: "bg-blue-100 text-blue-700" },
  none: { text: "", cls: "" },
} as const;
