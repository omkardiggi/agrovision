"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { tr, useI18n } from "@/lib/i18n";
import { setToken } from "@/lib/session";
import type { AadhaarCard } from "@/lib/types";
import { AadhaarCheck, AadhaarStatus } from "./aadhaar";
import { Button } from "./ui/button";
import { Field, Input } from "./ui/form";
import { Notice } from "./ui/misc";

export const strong = (p: string) => p.length >= 8 && p.length <= 72 && /\p{L}/u.test(p) && /\d/.test(p);
/** Only paths inside this site, so a crafted link cannot send people elsewhere after signing in. */
export const safeNext = (n: string | null) => (n && /^\/(?![/\\])/.test(n) ? n : "/dashboard");

type Session = { access_token: string };
type Mode = "login" | "register";
export function AuthForm({ mode }: { mode: Mode }) {
  return <Suspense><Form mode={mode} /></Suspense>;
}

function Form({ mode }: { mode: Mode }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [v, setV] = useState({ name: "", email: "", password: "", repeat: "" });
  const [err, setErr] = useState<{ field?: "password" | "repeat"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<AadhaarCard | null>(null);
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }));
  const title = mode === "login" ? t("auth.login") : t("auth.register");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (mode === "register") {
      if (!strong(v.password)) return setErr({ field: "password", text: t("auth.weak") });
      if (v.password !== v.repeat) return setErr({ field: "repeat", text: t("auth.mismatch") });
    }
    setBusy(true);
    try {
      const s = mode === "login"
        ? await api<Session>("/auth/login", { method: "POST", auth: false, json: { email: v.email, password: v.password } })
        : await api<Session>("/auth/register", { method: "POST", auth: false, json: { email: v.email, password: v.password, full_name: v.name.trim() || null, language: lang, aadhaar_token: card?.aadhaar_token } });
      setToken(s.access_token);
      router.replace(mode === "login" ? next : "/dashboard");
      router.refresh();
    } catch (x) {
      const a = x instanceof ApiError ? x : new ApiError(0, "offline", String(x));
      if (a.code === "aadhaar_expired" || a.code === "aadhaar_bad_ref" || a.code === "aadhaar_in_use") setCard(null);
      setErr({ text: { invalid_credentials: t("auth.wrong"), email_taken: t("auth.taken"), rate_limited: t("err.rate"), offline: t("err.offline"), weak_password: t("auth.weak") }[a.code] ?? (a.code.startsWith("aadhaar") ? tr(t, "ad.err.", a.code) : a.message) });
    } finally { setBusy(false); }
  }

  const footer = <p className="mt-6 text-muted">{mode === "register" ? t("auth.have_account") : t("auth.no_account")} <Link className="font-medium text-emerald underline underline-offset-4" href={mode === "register" ? "/login" : "/register"}>{mode === "register" ? t("auth.login") : t("auth.register")}</Link></p>;
  // sign-up, step 1: the Aadhaar check
  if (mode === "register" && !card) return (
    <div className="w-full max-w-sm">
      <p className="text-[15px] font-medium text-muted">{t("ad.step", { n: 1 })}</p>
      <h1 className="mb-6 text-3xl font-semibold">{t("ad.title")}</h1>
      {err && !err.field && <Notice tone="error" className="mb-4">{err.text}</Notice>}
      <AadhaarCheck done={(c) => { setCard(c); setErr(null); setV((p) => ({ ...p, name: p.name || c.name || "" })); }} />
      {footer}
    </div>
  );

  return (
    <div className="w-full max-w-sm">
      {mode === "register" && <p className="text-[15px] font-medium text-muted">{t("ad.step", { n: 2 })}</p>}
      <h1 className="mb-6 text-3xl font-semibold">{title}</h1>
      {card && <div className="mb-4"><AadhaarStatus card={card} /></div>}
      <form onSubmit={submit} className="grid gap-4">
        {err && !err.field && <Notice tone="error">{err.text}</Notice>}
        {mode === "register" && <Field label={t("auth.name")}>{(p) => <Input {...p} required maxLength={120} autoComplete="name" value={v.name} onChange={on("name")} />}</Field>}
        <Field label={t("auth.email")}>{(p) => <Input {...p} required type="email" maxLength={254} autoComplete="email" value={v.email} onChange={on("email")} />}</Field>
        <Field label={t("auth.password")} hint={mode === "register" ? t("auth.rules") : undefined} error={err?.field === "password" ? err.text : null}>{(p) => <Input {...p} required type="password" maxLength={72} autoComplete={mode === "register" ? "new-password" : "current-password"} value={v.password} onChange={on("password")} />}</Field>
        {mode === "register" && <Field label={t("auth.repeat")} error={err?.field === "repeat" ? err.text : null}>{(p) => <Input {...p} required type="password" maxLength={72} autoComplete="new-password" value={v.repeat} onChange={on("repeat")} />}</Field>}
        {mode === "login" && <p className="text-muted">{t("auth.forgot_help")}</p>}
        <Button type="submit" size="lg" busy={busy}>{title}</Button>
      </form>
      {footer}
    </div>
  );
}
