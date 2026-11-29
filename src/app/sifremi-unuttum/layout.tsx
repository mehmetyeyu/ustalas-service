import type { Metadata, Viewport } from "next";
import AuthShell from "../elevire/AuthShell";

export const metadata: Metadata = { title: "Şifremi Unuttum — Elevire", robots: { index: false } };
export const viewport: Viewport = { themeColor: "#07080a" };

export default function ForgotPasswordLayout({ children }: { children: React.ReactNode }) {
  return <AuthShell active="giris">{children}</AuthShell>;
}
