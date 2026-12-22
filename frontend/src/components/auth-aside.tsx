"use client";
import { useI18n } from "@/lib/i18n";
export function AuthAside() {
  const { t } = useI18n();
  return <p className="absolute inset-x-0 bottom-0 max-w-xl p-10 text-4xl leading-tight font-semibold text-balance text-ivory">{t("auth.welcome_side")}</p>;
}
