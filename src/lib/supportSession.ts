// Süper Admin → firma "Giriş Yap" (destek oturumu). Kullanıcı kararları
// (2026-12-01): en fazla 10 dakika; varsayılan salt okunur, girişte "düzenleme
// izni ver" seçilirse tam yetki; giriş/çıkış firmanın Aktivite Geçmişi'nde
// görünür. Oturum firmanın ana yöneticisi adına açılır (şifresine dokunulmaz);
// süper adminin kendi oturumu SUPPORT_RETURN_COOKIE'de saklanır ve "Süper
// Admin'e dön" ile geri yüklenir.

export const SUPPORT_SESSION_MINUTES = 10;
export const SUPPORT_RETURN_COOKIE = "support_return_token";

// Destek oturumunda HİÇBİR zaman yapılamayanlar (düzenleme izni olsa da) —
// 10 dakikalık oturumun kalıcı erişime dönüşmesini engeller (güvenlik
// incelemesi 2026-12-01): kullanıcı açma/şifre/kullanıcı adı/rol (kullanıcı adı
// şifre sıfırlama e-postasıdır), firma yöneticisinin hesap ayarları,
// abonelik ödemesi, bu tarayıcının bildirim kaydı, e-Fatura sağlayıcı
// bağlantısı (faturalar başka hesaba bağlanamasın).
const ALWAYS_BLOCKED = [
  "/api/users",
  "/api/auth/password",
  "/api/auth/username",
  "/api/auth/preferences",
  "/api/auth/onboarding-tour",
  "/api/billing/",
  "/api/push/",
  "/api/einvoice/connection",
];

// GET olduğu halde veri yazan uçlar — salt okunur kural yalnızca yazma
// metodlarını kestiği için bunlar her metodda kapalı.
const ALWAYS_BLOCKED_ANY_METHOD = ["/api/einvoice/connect", "/api/einvoice/callback"];

// Salt okunurken de izin verilen yazma istekleri: oturumu bitirme ve çıkış.
const READ_ONLY_ALLOWED = ["/api/auth/support-end", "/api/auth/logout"];

const isWrite = (method: string) => method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
const under = (pathname: string, prefix: string) =>
  prefix.endsWith("/") ? pathname.startsWith(prefix) : pathname === prefix || pathname.startsWith(`${prefix}/`);

export const SUPPORT_BLOCKED_MESSAGE = "Bu işlem destek oturumunda yapılamaz.";

export function supportBlockReason(pathname: string, method: string, readOnly: boolean): string | null {
  // Kodlanmış yol ("/api/%75sers") eşleşmeden kaçmasın; çözülemiyorsa reddet.
  let path: string;
  try { path = decodeURIComponent(pathname).toLowerCase(); } catch { return SUPPORT_BLOCKED_MESSAGE; }
  if (ALWAYS_BLOCKED_ANY_METHOD.some((p) => under(path, p))) return SUPPORT_BLOCKED_MESSAGE;
  if (!isWrite(method)) return null;
  if (ALWAYS_BLOCKED.some((p) => under(path, p))) return SUPPORT_BLOCKED_MESSAGE;
  if (readOnly && !READ_ONLY_ALLOWED.includes(path)) return "Destek oturumu salt okunur; değişiklik yapılamaz.";
  return null;
}

// Kritik uçların içinde ikinci kontrol (middleware'e ek): destek oturumunda 403.
export function supportForbidden(user: { support?: unknown } | null): Response | null {
  if (!user?.support) return null;
  return Response.json({ error: SUPPORT_BLOCKED_MESSAGE }, { status: 403 });
}

export const SUPPORT_REASON_MIN = 5;
