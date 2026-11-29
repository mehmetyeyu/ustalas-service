// Kayıt ve "şifremi unuttum"da e-posta biçimi. Gevşek bir /.+@.+\..+/ kontrolü
// <script>…@a.co gibi gerçekte var olamayacak adresleri geçiriyordu — bunlara
// giden hoş geldin maili geri döner (bounce) ve gönderen alan adının
// itibarını düşürür. Yerel kısım ve alan adı için yaygın, güvenli alt küme.
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email);
}

// bcrypt yalnızca ilk 72 baytı kullanır; üst sınır anlamsız büyük gövdeleri keser.
export const PASSWORD_MAX_LENGTH = 128;
