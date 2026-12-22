"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, useApi, type Loaded } from "./api";
import { useI18n } from "./i18n";
import { onSignOut } from "./session";
import type { Farm, Profile } from "./types";

type Ctx = { farms: Loaded<Farm[]>; farm: Farm | null; select: (id: string) => void; profile: Profile | null; setProfile: (p: Profile) => void };
const C = createContext<Ctx | null>(null);

/** Farms and profile of the signed-in farmer, shared by all pages. The chosen farm survives page changes. */
export function FarmProvider({ children }: { children: ReactNode }) {
  const farms = useApi<Farm[]>("/farms");
  const me = useApi<Profile>("/me");
  const { lang, setLang } = useI18n();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search).get("farm");
    setId(q ?? sessionStorage.getItem("farm"));
  }, []);
  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem("lang"); } catch { /* private mode */ }
    if (!saved && me.data) setLang(me.data.preferred_language);
  }, [me.data, setLang]);
  useEffect(() => {  // a language chosen in the top bar becomes the saved preference
    const p = me.data;
    if (p && p.preferred_language !== lang && localStorage.getItem("lang") === lang)
      api<Profile>("/me", { method: "PUT", json: { full_name: p.full_name, phone: p.phone, preferred_language: lang } }).then(me.set).catch(() => {});
  }, [lang, me.data, me.set]);
  useEffect(() => {  // signing out in another tab ends the session here too
    return onSignOut(() => location.assign("/login"));
  }, []);
  const select = useCallback((x: string) => { setId(x); sessionStorage.setItem("farm", x); }, []);
  const farm = farms.data?.find((f) => f.id === id) ?? farms.data?.[0] ?? null;
  const value = useMemo(() => ({ farms, farm, select, profile: me.data, setProfile: me.set }), [farms, farm, select, me.data, me.set]);
  return <C value={value}>{children}</C>;
}
export function useFarm() {
  const c = useContext(C);
  if (!c) throw new Error("useFarm needs FarmProvider");
  return c;
}
