"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { en, type Dict, type Key } from "./en";

export type Lang = "en" | "hi" | "kn";
export const LANGS: { id: Lang; name: string }[] = [{ id: "en", name: "English" }, { id: "hi", name: "हिन्दी" }, { id: "kn", name: "ಕನ್ನಡ" }];
export type T = (k: Key, v?: Record<string, string | number>) => string;

const load: Record<Exclude<Lang, "en">, () => Promise<Dict>> = { hi: () => import("./hi").then((m) => m.hi), kn: () => import("./kn").then((m) => m.kn) };
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: T }>({ lang: "en", setLang: () => {}, t: (k) => en[k] });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, set] = useState<Lang>("en");
  const [dict, setDict] = useState<Dict>(en);
  const setLang = useCallback((l: Lang) => {
    (l === "en" ? Promise.resolve(en as Dict) : load[l]()).then((d) => {
      setDict(d); set(l);
      document.documentElement.lang = l;
      try { localStorage.setItem("lang", l); } catch { /* private mode */ }
    });
  }, []);
  useEffect(() => {
    let l: string | null = null;
    try { l = localStorage.getItem("lang"); } catch { /* private mode */ }
    l ??= navigator.language.slice(0, 2);
    if (l === "hi" || l === "kn") setLang(l);
  }, [setLang]);
  const t = useCallback<T>((k, v) => {
    const s = dict[k] ?? en[k] ?? k;
    return v ? s.replace(/\{(\w+)\}/g, (_, n) => String(v[n] ?? "")) : s;
  }, [dict]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <Ctx value={value}>{children}</Ctx>;
}
export const useI18n = () => useContext(Ctx);

/** Text for a code from the API which may be newer than this website. */
export function tr(t: T, prefix: string, code: string, v?: Record<string, string | number>) {
  const k = `${prefix}${code}`;
  return k in en ? t(k as Key, v) : code.replace(/_+/g, " ");
}
export const cropName = (t: T, crop: string) => tr(t, "crop.", crop.toLowerCase().trim().replace(/[\s-]+/g, "_"));
