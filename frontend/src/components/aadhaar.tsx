"use client";
import { BadgeCheck, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { tr, useI18n } from "@/lib/i18n";
import type { AadhaarCard } from "@/lib/types";
import { Button } from "./ui/button";
import { Field, Input } from "./ui/form";
import { Notice } from "./ui/misc";

/** Shows 12 digits as 4-4-4, the way they are printed on the card. */
export const groups = (raw: string) => raw.replace(/\D/g, "").slice(0, 12).replace(/(\d{4})(?=\d)/g, "$1 ");

export function AadhaarStatus({ card }: { card: { last4: string | null; name: string | null } }) {
  const { t } = useI18n();
  return (
    <p className="flex items-center gap-2 rounded-field bg-emerald-soft px-4 py-3 text-forest">
      <BadgeCheck className="size-5 shrink-0" aria-hidden />
      <span><strong className="font-semibold">{t("ad.ok")}</strong> · <span className="tabular-nums">{t("ad.masked", { last4: card.last4 ?? "" })}</span>{card.name && <> · {card.name}</>}</span>
    </p>
  );
}

/** Aadhaar number, then a short check. Calls done() with the verified card and its token. */
export function AadhaarCheck({ done }: { done: (card: AadhaarCard) => void | Promise<void> }) {
  const { t } = useI18n();
  const [num, setNum] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function verify(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      // the check is quick; the short wait lets the farmer see that it is being checked
      const [card] = await Promise.all([api<AadhaarCard>("/auth/aadhaar/verify", { method: "POST", auth: false, json: { aadhaar: num } }), new Promise((r) => setTimeout(r, 2500))]);
      await done(card);
    } catch (x) {
      const a = x instanceof ApiError ? x : new ApiError(0, "offline", String(x));
      setErr(a.code.startsWith("aadhaar") ? tr(t, "ad.err.", a.code) : a.code === "rate_limited" ? t("err.rate") : a.code === "offline" ? t("err.offline") : a.message);
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={verify} className="grid gap-4">
      <p className="flex items-start gap-2 text-muted"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald" aria-hidden />{t("ad.why")}</p>
      {err && <Notice tone="error">{err}</Notice>}
      <Field label={t("ad.number")} hint={t("ad.number_hint")}>{(p) => <Input {...p} required inputMode="numeric" autoComplete="off" placeholder="XXXX XXXX XXXX" readOnly={busy} className="text-lg tracking-wider tabular-nums" value={num} onChange={(e) => setNum(groups(e.target.value))} />}</Field>
      <Button type="submit" size="lg" busy={busy} disabled={num.replace(/\D/g, "").length !== 12}>{busy ? t("ad.checking") : t("ad.verify")}</Button>
      {busy && <p role="status" className="sr-only">{t("ad.checking")}</p>}
    </form>
  );
}
