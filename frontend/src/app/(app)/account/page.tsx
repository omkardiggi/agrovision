"use client";
import { useState, type FormEvent } from "react";
import { AadhaarStatus } from "@/components/aadhaar";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { ErrorNote, Loading, Notice, PageHead, Panel, PanelTitle } from "@/components/ui/misc";
import { api, ApiError, useApi } from "@/lib/api";
import { strong } from "@/components/auth-form";
import { useFarm } from "@/lib/farm";
import { LANGS, useI18n } from "@/lib/i18n";
import { setToken } from "@/lib/session";
import type { Models, Profile } from "@/lib/types";

type Config = { weather: string; market_prices: boolean };

export default function Page() {
  const { t } = useI18n();
  const { profile } = useFarm();
  return <><PageHead title={t("a.title")} /><div className="grid items-start gap-4 lg:grid-cols-2"><div className="grid gap-4">{profile ? <ProfileForm p={profile} /> : <Panel><Loading /></Panel>}<PasswordForm /></div><Services /></div></>;
}

function ProfileForm({ p }: { p: Profile }) {
  const { t, setLang } = useI18n();
  const { setProfile } = useFarm();
  const [v, setV] = useState({ full_name: p.full_name ?? "", phone: p.phone ?? "", preferred_language: p.preferred_language });
  const [state, setState] = useState<"" | "busy" | "saved">("");
  const [error, setError] = useState<ApiError | null>(null);
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => { setV({ ...v, [k]: e.target.value }); setState(""); };
  const save = async (e: FormEvent) => {
    e.preventDefault(); setState("busy"); setError(null);
    try { setProfile(await api<Profile>("/me", { method: "PUT", json: { full_name: v.full_name.trim() || null, phone: v.phone.trim() || null, preferred_language: v.preferred_language } })); setLang(v.preferred_language); setState("saved"); }
    catch (x) { setError(x as ApiError); setState(""); }
  };
  return (
    <Panel>
      {p.aadhaar?.verified && <div className="mb-4"><AadhaarStatus card={p.aadhaar} /></div>}
      <form onSubmit={save} className="grid gap-4">
        <Field label={t("auth.name")}>{(q) => <Input {...q} autoComplete="name" maxLength={120} value={v.full_name} onChange={on("full_name")} />}</Field>
        <Field label={t("a.phone")} optional={t("c.optional")}>{(q) => <Input {...q} type="tel" autoComplete="tel" pattern="\+?[0-9 \(\)\-]{6,20}" value={v.phone} onChange={on("phone")} />}</Field>
        <Field label={t("nav.language")}>{(q) => <Select {...q} value={v.preferred_language} onChange={on("preferred_language")}>{LANGS.map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.name}</option>)}</Select>}</Field>
        {error && <ErrorNote error={error} />}
        {state === "saved" && <Notice tone="ok"><span role="status">{t("c.saved")}</span></Notice>}
        <div><Button type="submit" busy={state === "busy"}>{t("c.save")}</Button></div>
      </form>
    </Panel>
  );
}

/** Signs out every other device; this one gets a new session. */
function PasswordForm() {
  const { t } = useI18n();
  const blank = { current: "", password: "", repeat: "" };
  const [v, setV] = useState(blank);
  const [state, setState] = useState<"" | "busy" | "saved">("");
  const [err, setErr] = useState<{ field?: "current" | "password" | "repeat"; text?: string; error?: ApiError } | null>(null);
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => { setV({ ...v, [k]: e.target.value }); setState(""); };
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    if (!strong(v.password)) return setErr({ field: "password", text: t("auth.weak") });
    if (v.password !== v.repeat) return setErr({ field: "repeat", text: t("auth.mismatch") });
    setState("busy");
    try {
      const s = await api<{ access_token: string }>("/auth/password", { method: "POST", json: { current_password: v.current, new_password: v.password } });
      setToken(s.access_token); setV(blank); setState("saved");
    } catch (x) {
      const a = x as ApiError;
      setErr(a.code === "wrong_password" ? { field: "current", text: t("a.wrong_current") } : { error: a }); setState("");
    }
  };
  const msg = (f: "current" | "password" | "repeat") => (err?.field === f ? err.text : null);
  return (
    <Panel>
      <PanelTitle>{t("a.change_password")}</PanelTitle>
      <form onSubmit={save} className="grid gap-4">
        <Field label={t("a.current_password")} error={msg("current")}>{(q) => <Input {...q} required type="password" maxLength={72} autoComplete="current-password" value={v.current} onChange={on("current")} />}</Field>
        <Field label={t("a.new_password")} hint={t("auth.rules")} error={msg("password")}>{(q) => <Input {...q} required type="password" maxLength={72} autoComplete="new-password" value={v.password} onChange={on("password")} />}</Field>
        <Field label={t("auth.repeat")} error={msg("repeat")}>{(q) => <Input {...q} required type="password" maxLength={72} autoComplete="new-password" value={v.repeat} onChange={on("repeat")} />}</Field>
        {err?.error && <ErrorNote error={err.error} />}
        {state === "saved" && <Notice tone="ok"><span role="status">{t("auth.password_changed")}</span></Notice>}
        <div><Button type="submit" busy={state === "busy"}>{t("a.change_password")}</Button></div>
      </form>
    </Panel>
  );
}

function Services() {
  const { t } = useI18n();
  const cfg = useApi<Config>("/config-status"), models = useApi<Models>("/models", { auth: false });
  const c = cfg.data, m = models.data;
  const rows: [string, boolean, string?][] = c ? [
    [t("a.sv.weather"), true, "Open-Meteo"], [t("a.sv.market"), c.market_prices, "data.gov.in"],
    ...(m ? (Object.keys(m) as (keyof Models)[]).map((k): [string, boolean, string?] => [t(`s.m.${k}`), ["available", "loaded"].includes(m[k].state), m[k].version]) : []),
  ] : [];
  return (
    <Panel>
      <PanelTitle>{t("a.services")}</PanelTitle>
      {cfg.error ? <ErrorNote error={cfg.error} retry={cfg.reload} /> : !c ? <Loading /> : <dl className="divide-y divide-line">{rows.map(([a, on, d]) => <div key={a} className="flex items-baseline justify-between gap-4 py-2.5"><dt>{a}{d && <span className="block text-sm text-muted">{d}</span>}</dt><dd className={on ? "font-medium text-emerald" : "font-medium text-warn"}>{t(on ? "a.on" : "a.off")}</dd></div>)}</dl>}
    </Panel>
  );
}
